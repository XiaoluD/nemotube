//! 播放域主链路（`docs/IPC.md` §3）：`yt_play` / `yt_stop` / `yt_set_paused` / `yt_seek` /
//! `yt_set_volume` / `yt_play_from_clipboard`。
//!
//! `yt_play{vid?|url?}` 步骤：
//! ① 规范化 + 白名单；② 代理 preflight ≤1s（缓存 60s）→ `PROXY_UNREACHABLE`；
//! ③ yt-dlp 缺失 → `YTDLP_MISSING`；④ kernel 无 → `MPV_UNAVAILABLE`；
//! ⑤ 组装 `MediaSpec`（`ytdl=true`、`start_at` 续播、`mpv_options` 红线见 [`build_mpv_options`]）；
//! ⑥ `kernel.stop()` → session → emit `yt-play-state{resolving}` → `kernel.play(&spec)`。
//!
//! `settings.tube.engine == "direct"`：走 [`engine::resolve`]（VISIONOS InnerTube → HLS / muxed 直链，
//! `ytdl=false` 交 mpv）；失败按 D-19 **本次 fallback 到 ytdlp 主链路**并写日志，不改 `settings.json`。

use std::process::{Command, Stdio};

use nemo_kernel::MediaSpec;
use serde_json::{json, Value};

use crate::bridge::{self, EV_ERROR, EV_PLAY_STATE};
use crate::domain::{bili, douyin, engine, history, probe, settings, share, sysproxy, url as urlmod};
use crate::error::{codes, AppError};
use crate::state::{lock, Core, Session};

/// 续播下限：`watched_s > 5s` 才续播。
pub const RESUME_MIN_SECS: f64 = 5.0;
/// 续播尾部余量：`watched_s < dur - 10s` 才续播（快看完的不续播）。
pub const RESUME_TAIL_MARGIN_SECS: f64 = 10.0;

/// `ytdl-format`（KERNEL-CONTRACT §4）：
/// `max_height = 0` → `bestvideo*+bestaudio/best`；否则 `bestvideo*[height<=?H]+bestaudio/best[height<=?H]`。
pub fn ytdl_format(max_height: i64) -> String {
    if max_height > 0 {
        format!("bestvideo*[height<=?{max_height}]+bestaudio/best[height<=?{max_height}]")
    } else {
        "bestvideo*+bestaudio/best".to_string()
    }
}

/// 组装 `MediaSpec.mpv_options`（有序）：
/// - 有代理：**必须同时**给 `http-proxy=<proxy>` 与 `ytdl-raw-options=proxy=<proxy>`（IPC.md §3 硬项 1 红线）；
/// - 恒给 `ytdl-format`；
/// - 无代理：不给 `http-proxy` / `ytdl-raw-options`。
pub fn build_mpv_options(proxy: &str, max_height: i64) -> Vec<(String, String)> {
    let p = proxy.trim();
    let mut opts: Vec<(String, String)> = Vec::new();
    if !p.is_empty() {
        opts.push(("http-proxy".to_string(), p.to_string()));
        // mpv `ytdl-raw-options` 语法：逗号分隔多个 k=v；M1 只用 proxy=（extractor-args 按需再加）
        opts.push(("ytdl-raw-options".to_string(), format!("proxy={p}")));
    }
    opts.push(("ytdl-format".to_string(), ytdl_format(max_height)));
    opts
}

/// 组装一次 `yt_play` 的 `MediaSpec`（ytdlp 路线）。
pub fn build_spec(
    vid: &str,
    start_at: Option<f64>,
    title: Option<String>,
    proxy: &str,
    max_height: i64,
) -> MediaSpec {
    let mut spec = MediaSpec::new(format!("https://www.youtube.com/watch?v={vid}"), true);
    spec.start_at = start_at;
    spec.title = title;
    spec.mpv_options = build_mpv_options(proxy, max_height);
    spec
}

/// 组装一次 `yt_play` 的 `MediaSpec`（direct 路线）：`ytdl=false`，url = HLS master / muxed 直链；
/// mpv 自己出网取流，有代理时只给 `http-proxy`（不经 ytdl_hook → 不配 `ytdl-raw-options` / `ytdl-format`）。
pub fn build_direct_spec(
    url: &str,
    start_at: Option<f64>,
    title: Option<String>,
    proxy: &str,
) -> MediaSpec {
    let mut spec = MediaSpec::new(url.to_string(), false);
    spec.start_at = start_at;
    spec.title = title;
    // VISIONOS 的 googlevideo 直链按 UA 签名：mpv 默认 libmpv UA 会 403（2026-12-22 实测
    // 无 UA 时 0.25s 就 `[curl] HTTP error 403` → `no audio or video data played`）。
    // 走 `headers`（内核合并进 `http-header-fields`），不动 `mpv_options` 白名单。
    spec.headers
        .push(("User-Agent".to_string(), engine::DIRECT_UA.to_string()));
    let p = proxy.trim();
    if !p.is_empty() {
        spec.mpv_options.push(("http-proxy".to_string(), p.to_string()));
    }
    spec
}

/// 组装 B 站 / 抖音直链播放的 `MediaSpec`（v1.7）：`ytdl=false`，直链 mp4（带 UA + Referer，
/// 两站 CDN 都会校验 Referer / UA；有代理只给 `http-proxy`，不经 ytdl_hook）。
pub fn build_stream_spec(
    url: &str,
    referer: &str,
    ua: &str,
    start_at: Option<f64>,
    title: Option<String>,
    proxy: &str,
) -> MediaSpec {
    let mut spec = MediaSpec::new(url.to_string(), false);
    spec.start_at = start_at;
    spec.title = title;
    if !ua.is_empty() {
        spec.headers.push(("User-Agent".to_string(), ua.to_string()));
    }
    if !referer.is_empty() {
        spec.headers.push(("Referer".to_string(), referer.to_string()));
    }
    let p = proxy.trim();
    if !p.is_empty() {
        spec.mpv_options.push(("http-proxy".to_string(), p.to_string()));
    }
    spec
}

/// 续播秒：`watched_s > 5` 且 `watched_s < dur - 10`（`dur` 取 history 的，缺省用 library 的；都未知 → 不续播）。
pub fn resume_start_at(watched_s: i64, hist_dur: i64, library_dur: i64) -> Option<f64> {
    let dur = if hist_dur > 0 { hist_dur } else { library_dur };
    if dur <= 0 {
        return None;
    }
    let w = watched_s as f64;
    if w > RESUME_MIN_SECS && w < (dur as f64) - RESUME_TAIL_MARGIN_SECS {
        Some(w)
    } else {
        None
    }
}

/// `yt_play` 入参二选一：`vid`（11 位）或 `url`（先规范化）；都缺 / 都给 → `URL_INVALID`。
pub fn resolve_vid(vid: Option<&str>, url: Option<&str>) -> Result<String, AppError> {
    let vid = vid.map(|s| s.trim()).filter(|s| !s.is_empty());
    let url = url.map(|s| s.trim()).filter(|s| !s.is_empty());
    match (vid, url) {
        (Some(v), None) => {
            if urlmod::is_any_vid(v) {
                Ok(v.to_string())
            } else {
                Err(AppError::with_detail(
                    codes::URL_INVALID,
                    "vid must be 11 chars [A-Za-z0-9_-]",
                ))
            }
        }
        (None, Some(u)) => urlmod::parse_playable(u),
        (Some(_), Some(_)) => Err(AppError::with_detail(
            codes::URL_INVALID,
            "vid and url are mutually exclusive; give exactly one",
        )),
        (None, None) => Err(AppError::with_detail(codes::URL_INVALID, "vid or url is required")),
    }
}

fn emit_error_and_stopped(core: &Core, code: &'static str, detail: &str, vid: &str, title: &Option<String>) {
    let mut err_payload = json!({ "code": code });
    if !detail.is_empty() {
        err_payload["detail"] = json!(detail);
    }
    core.emit(EV_ERROR, err_payload);
    let mut stopped = json!({ "phase": "stopped", "vid": vid });
    if let Some(t) = title {
        stopped["title"] = json!(t);
    }
    core.emit(EV_PLAY_STATE, stopped);
}

/// `play_inner` 的覆盖项（切画质重播 / 直连保底重播共用）。
#[derive(Debug, Clone, Copy)]
pub struct PlayOpts {
    /// 强制走 ytdlp 主链路（direct 失败后的保底重播）。
    pub fallback_ytdlp: bool,
    /// 覆盖 `settings.tube.max_height`（切画质）。
    pub max_height: Option<i64>,
    /// 覆盖续播位置（切画质保位 / 重播）。
    pub seek_to: Option<f64>,
    /// 起播后立即暂停（切画质时保持暂停态）。
    pub paused: bool,
}

impl Default for PlayOpts {
    fn default() -> Self {
        Self {
            fallback_ytdlp: false,
            max_height: None,
            seek_to: None,
            paused: false,
        }
    }
}

/// `yt_play{vid?, url?}` → `{started: true}`。
pub fn play(core: &Core, vid: Option<String>, url: Option<String>) -> Result<Value, AppError> {
    play_inner(core, vid, url, PlayOpts::default())
}

/// 直连失败后的保底重播（D-19）：同一个 vid 强制走 ytdlp 主链路一次（不弹错误、不改 settings.json）。
///
/// 由 `bridge::on_load_failed` 在 `session.engine == "direct"` 时调用；`play_inner` 会先
/// `kernel.stop()` 再建立新 session（`engine = "ytdlp"`），旧 load 的迟到事件按 epoch 丢弃。
pub fn play_fallback_ytdlp(
    core: &Core,
    vid: &str,
    max_height: i64,
    seek_to: Option<f64>,
) -> Result<Value, AppError> {
    play_inner(
        core,
        Some(vid.to_string()),
        None,
        PlayOpts {
            fallback_ytdlp: true,
            max_height: if max_height > 0 { Some(max_height) } else { None },
            seek_to,
            ..PlayOpts::default()
        },
    )
}

/// B 站 / 抖音直链播放（v1.7）：`vid = "bili:BV…"` / `"dy:<aweme_id>"`。
/// 取流（B 站 view + playurl durl；抖音 aweme 缓存 + play 302 终点）→ `MediaSpec{ytdl:false, headers:[UA, Referer]}`。
fn play_external(
    core: &Core,
    vid: &str,
    proxy: &str,
    proxy_set: bool,
    max_height: i64,
    opts: PlayOpts,
) -> Result<Value, AppError> {
    let Some(kernel) = core.kernel() else {
        logline!("[yt] err code={} detail=libmpv unavailable", codes::MPV_UNAVAILABLE);
        return Err(AppError::with_detail(codes::MPV_UNAVAILABLE, "libmpv unavailable"));
    };
    let t_resolve = std::time::Instant::now();
    let (stream_url, referer, ua, title): (String, String, &'static str, Option<String>) =
        if bili::is_bili_vid(vid) {
            let bvid = bili::bvid_of(vid)
                .ok_or_else(|| AppError::with_detail(codes::URL_INVALID, "invalid bilibili vid"))?;
            let view = bili::view_data(core, bvid)?;
            let cid = view.get("cid").and_then(Value::as_i64).unwrap_or(0);
            if cid <= 0 {
                return Err(AppError::with_detail(codes::NETWORK, "bilibili view: cid missing"));
            }
            let title = view
                .get("title")
                .and_then(Value::as_str)
                .map(|t| t.trim().to_string())
                .filter(|t| !t.is_empty());
            let si = bili::stream_info(core, bvid, cid, max_height)?;
            (
                si.url,
                format!("https://www.bilibili.com/video/{bvid}/"),
                bili::UA,
                title,
            )
        } else {
            let ds = douyin::stream_info(core, vid, max_height)?;
            let final_url = douyin::resolve_play_url(proxy, &ds.url);
            let title = Some(ds.title).filter(|t| !t.is_empty());
            (final_url, "https://www.douyin.com/".to_string(), douyin::UA, title)
        };

    let hist = {
        let h = lock(&core.history);
        h.items.iter().find(|it| it.vid == vid).cloned()
    };
    let start_at = opts
        .seek_to
        .or_else(|| hist.as_ref().and_then(|h| resume_start_at(h.watched_s, h.dur, 0)));
    let spec = build_stream_spec(&stream_url, &referer, ua, start_at, title.clone(), proxy);
    if let Err(detail) = spec.validate() {
        logline!("[yt] bug bad-spec detail={detail}");
        return Err(AppError::with_detail(codes::URL_INVALID, detail));
    }

    let _ = bridge::dispatch_op(&kernel, "stop", Value::Null);
    let epoch = kernel.next_load_epoch();
    {
        let mut sess = lock(&core.session);
        *sess = Session::begin(vid, title.clone(), "stream", proxy_set);
        sess.epoch = epoch;
        sess.max_height = max_height;
    }
    logline!(
        "[mpv] loadfile stream://external vid={} engine=stream ytdlp=0 start_at={:?} proxy={} max_height={} resolve_ms={} epoch={}",
        vid,
        start_at,
        proxy_set,
        max_height,
        t_resolve.elapsed().as_millis(),
        epoch
    );
    let mut resolving = json!({ "phase": "resolving", "vid": vid });
    if let Some(t) = &title {
        resolving["title"] = json!(t);
    }
    core.emit(EV_PLAY_STATE, resolving);

    let arg = match serde_json::to_value(&spec) {
        Ok(v) => v,
        Err(e) => {
            lock(&core.session).active = false;
            return Err(AppError::with_detail(
                codes::YTDLP_FAIL_UNKNOWN,
                format!("serialize MediaSpec: {e}"),
            ));
        }
    };
    match bridge::dispatch_op(&kernel, "play", arg) {
        Ok(_) => {
            {
                let mut sess = lock(&core.session);
                if sess.epoch == epoch && sess.vid.as_deref() == Some(vid) {
                    sess.active = true;
                    sess.paused = opts.paused;
                }
            }
            let _ = bridge::dispatch_op(&kernel, "set_option", json!({ "key": "speed", "value": "1.00" }));
            if opts.paused {
                let _ = bridge::dispatch_op(&kernel, "pause", json!({ "paused": true }));
            }
            Ok(json!({ "started": true }))
        }
        Err(e) => {
            {
                let mut sess = lock(&core.session);
                if sess.epoch == epoch {
                    sess.active = false;
                }
            }
            if e.code == codes::URL_INVALID {
                return Err(e);
            }
            let detail = e.detail.clone().unwrap_or_default();
            logline!("[yt] err code={} detail={:?} (kernel.play rejected)", e.code, detail);
            emit_error_and_stopped(core, e.code, &detail, vid, &title);
            Err(e)
        }
    }
}

fn play_inner(
    core: &Core,
    vid: Option<String>,
    url: Option<String>,
    opts: PlayOpts,
) -> Result<Value, AppError> {
    let fallback_ytdlp = opts.fallback_ytdlp;
    // 串行化 play / stop 序列（P1-4）：连点两次 play 不得并发两个 load 序列；
    // 也保证下面 `next_load_epoch()` 的 peek 与 `kernel.play()` 的递增之间不被插进一次 stop。
    let _play_guard = lock(&core.play_lock);

    // ① 规范化 + 白名单
    let vid11 = resolve_vid(vid.as_deref(), url.as_deref())?;

    let s = core.settings_snapshot();
    let proxy = sysproxy::effective_proxy(&settings::tube_str(&s, "proxy"));
    let proxy_set = !proxy.trim().is_empty();
    let ytdlp_path = settings::tube_str(&s, "ytdlp_path");
    let max_height = opts
        .max_height
        .unwrap_or_else(|| settings::tube_i64(&s, "max_height", 1080));
    let engine_cfg = settings::tube_str(&s, "engine");

    // ② 代理 preflight ≤1s（缓存 60s）→ 失败 PROXY_UNREACHABLE
    if proxy_set && !probe::proxy_ok(core, &proxy) {
        let target = probe::proxy_host_port(&proxy)
            .map(|(h, p)| format!("{h}:{p}"))
            .unwrap_or_else(|| "invalid proxy url".to_string());
        let detail = format!("proxy preflight failed: {target}");
        logline!("[yt] err code={} detail={}", codes::PROXY_UNREACHABLE, detail);
        return Err(AppError::with_detail(codes::PROXY_UNREACHABLE, detail));
    }

    // ②.5 v1.7：B 站 / 抖音（vid 带前缀）→ 直链 mp4 播放（不依赖 yt-dlp / direct 引擎）
    if !urlmod::is_vid(&vid11) && urlmod::is_any_vid(&vid11) {
        return play_external(core, &vid11, &proxy, proxy_set, max_height, opts);
    }

    // ③ kernel 无 → MPV_UNAVAILABLE
    let Some(kernel) = core.kernel() else {
        logline!("[yt] err code={} detail=libmpv unavailable", codes::MPV_UNAVAILABLE);
        return Err(AppError::with_detail(codes::MPV_UNAVAILABLE, "libmpv unavailable"));
    };

    // ④ 引擎选择：direct → 直连引擎 resolve（失败 fallback ytdlp，D-19；不改 settings.json）
    let mut engine: &'static str = "ytdlp";
    let mut direct: Option<engine::Resolved> = None;
    let direct_off = { lock(&core.direct_guard).off };
    if fallback_ytdlp {
        logline!("[yt] engine=direct fallback → replay with ytdlp vid={vid11}");
    } else if engine_cfg == "direct" && direct_off {
        logline!("[yt] engine=direct skipped (session fallback tripped) → ytdlp vid={vid11}");
    } else if engine_cfg == "direct" {
        match engine::resolve(&vid11, &proxy, max_height) {
            Ok(r) => {
                logline!("[yt] engine=direct resolved kind={} vid={}", r.kind, vid11);
                engine = "direct";
                direct = Some(r);
            }
            Err(e) => logline!(
                "[yt] engine=direct failed code={} detail={} → fallback ytdlp for this play",
                e.code,
                e.detail.as_deref().unwrap_or("")
            ),
        }
    }

    // ⑤ yt-dlp 缺失 → YTDLP_MISSING（只有走 ytdlp 路线才检查：direct 不依赖 yt-dlp）
    if direct.is_none() && probe::find_ytdlp(&ytdlp_path).is_none() {
        logline!("[yt] err code={} detail=yt-dlp not found", codes::YTDLP_MISSING);
        return Err(AppError::with_detail(codes::YTDLP_MISSING, "yt-dlp not found"));
    }

    // 标题 / 续播（library + history 各锁一次，不嵌套）
    let lib_video = { lock(&core.library).videos.get(&vid11).cloned() };
    let hist = {
        let h = lock(&core.history);
        h.items.iter().find(|it| it.vid == vid11).cloned()
    };
    let title = lib_video
        .as_ref()
        .map(|v| v.title.trim().to_string())
        .filter(|t| !t.is_empty());
    let lib_dur = lib_video.as_ref().map(|v| v.dur).unwrap_or(0);
    let start_at = opts.seek_to.or_else(|| {
        hist.as_ref()
            .and_then(|h| resume_start_at(h.watched_s, h.dur, lib_dur))
    });

    let spec = match &direct {
        Some(r) => build_direct_spec(&r.url, start_at, title.clone(), &proxy),
        None => build_spec(&vid11, start_at, title.clone(), &proxy, max_height),
    };
    // 红线自检：`ytdl=true` 且含 `http-proxy` ⇒ `ytdl-raw-options` 含 `proxy=`（不 ok 就是 bug）
    if !spec.proxy_pairing_ok() {
        logline!("[yt] bug bad-spec detail=proxy pairing broken (http-proxy without ytdl-raw-options=proxy=)");
        return Err(AppError::with_detail(
            codes::YTDLP_FAIL_UNKNOWN,
            "bug: proxy pairing broken",
        ));
    }
    if let Err(detail) = spec.validate() {
        logline!("[yt] bug bad-spec detail={detail}");
        return Err(AppError::with_detail(codes::URL_INVALID, detail));
    }

    // ⑥ 先 stop 清旧 load（否则旧 load 的迟到事件会污染新进度条）→ 更新 session → emit resolving → play
    let _ = bridge::dispatch_op(&kernel, "stop", Value::Null);
    // 归属先行（P1-1）：在 dispatch play **之前**把这次 load 的序号（= 内核 `load_seq` 的下一号）
    // 写进 session。内核每条事件都带 epoch（旧 load 的迟到 END_FILE 在核内就按 mpv playlist
    // entry id 丢掉了），bridge 再按 `session.epoch == ev.epoch && active` 做第二道过滤。
    let epoch = kernel.next_load_epoch();
    {
        let mut sess = lock(&core.session);
        *sess = Session::begin(&vid11, title.clone(), engine, proxy_set);
        sess.epoch = epoch;
        sess.max_height = max_height;
    }
    logline!(
        "[mpv] loadfile {} vid={} engine={} ytdlp={} start_at={:?} proxy={} max_height={} epoch={}",
        if spec.ytdl { "youtube.com/watch" } else { "direct://stream" },
        vid11,
        engine,
        if spec.ytdl { 1 } else { 0 },
        start_at,
        proxy_set,
        max_height,
        epoch
    );
    let mut resolving = json!({ "phase": "resolving", "vid": vid11 });
    if let Some(t) = &title {
        resolving["title"] = json!(t);
    }
    core.emit(EV_PLAY_STATE, resolving);

    let arg = match serde_json::to_value(&spec) {
        Ok(v) => v,
        Err(e) => {
            lock(&core.session).active = false;
            return Err(AppError::with_detail(
                codes::YTDLP_FAIL_UNKNOWN,
                format!("serialize MediaSpec: {e}"),
            ));
        }
    };
    match bridge::dispatch_op(&kernel, "play", arg) {
        Ok(_) => {
            // active 挪到 dispatch 成功之后（P1-1）：play 失败（BadMedia / Unavailable）不该让
            // 会话处于「活跃」态。epoch 已先行写入，事件归属靠 epoch 判定。
            {
                let mut sess = lock(&core.session);
                if sess.epoch == epoch && sess.vid.as_deref() == Some(vid11.as_str()) {
                    sess.active = true;
                    sess.paused = opts.paused;
                }
            }
            // 新一次播放：倍速归 1.0（mpv 的 speed 是实例级属性，不重置会带到下一个视频）；切画质带暂停态
            let _ = bridge::dispatch_op(&kernel, "set_option", json!({ "key": "speed", "value": "1.00" }));
            if opts.paused {
                let _ = bridge::dispatch_op(&kernel, "pause", json!({ "paused": true }));
            }
            Ok(json!({ "started": true }))
        }
        Err(e) => {
            {
                let mut sess = lock(&core.session);
                if sess.epoch == epoch {
                    sess.active = false;
                }
            }
            if e.code == codes::URL_INVALID {
                // 域自己传错 spec（bug）：dispatch_op 已打 `[yt] bug bad-spec`
                return Err(e);
            }
            // LoadFailed → YTDLP_FAIL_UNKNOWN：返回错误码并 emit yt-error
            let detail = e.detail.clone().unwrap_or_default();
            logline!("[yt] err code={} detail={:?} (kernel.play rejected)", e.code, detail);
            emit_error_and_stopped(core, e.code, &detail, &vid11, &title);
            Err(e)
        }
    }
}

/// `yt_stop` → `{}`：`kernel.stop()` + 最终写 history + emit `yt-play-state{phase:"stopped"}`。
pub fn stop(core: &Core) -> Result<Value, AppError> {
    // 与 `play()` 互斥（P1-4）：stop 不得插进 play 的「stop → epoch → dispatch」中间
    let _play_guard = lock(&core.play_lock);
    if let Some(kernel) = core.kernel() {
        let _ = bridge::dispatch_op(&kernel, "stop", Value::Null);
    }
    let snap = {
        let mut s = lock(&core.session);
        if !s.active {
            s.active = false;
            None
        } else {
            s.active = false;
            Some((
                s.vid.clone(),
                s.title.clone(),
                s.first_frame_seen,
                s.watched_secs(),
                s.dur_secs(),
            ))
        }
    };
    let Some((Some(vid), title, seen, watched, dur)) = snap else {
        return Ok(json!({}));
    };
    if seen {
        let dur_opt = if dur > 0 { Some(dur) } else { None };
        if let Err(e) = history::upsert(core, &vid, watched as f64, dur_opt) {
            logline!("[yt] err code={} detail=history final write failed", e.code);
        }
    }
    let mut payload = json!({ "phase": "stopped", "vid": vid });
    if let Some(t) = title {
        payload["title"] = json!(t);
    }
    core.emit(EV_PLAY_STATE, payload);
    Ok(json!({}))
}

/// `yt_set_paused{paused}` → `{}`：无 active load → ok（no-op，不报错）。
pub fn set_paused(core: &Core, paused: bool) -> Result<Value, AppError> {
    let active = { lock(&core.session).active };
    if !active {
        return Ok(json!({}));
    }
    let Some(kernel) = core.kernel() else {
        return Err(AppError::with_detail(codes::MPV_UNAVAILABLE, "libmpv unavailable"));
    };
    bridge::dispatch_op(&kernel, "pause", json!({ "paused": paused }))?;
    Ok(json!({}))
}

/// `yt_seek{pos}` → `{applied}`：clamp 到 `[0, duration]`；无 active load → `applied:false`。
pub fn seek(core: &Core, pos: f64) -> Result<Value, AppError> {
    let (active, duration) = {
        let s = lock(&core.session);
        (s.active, s.duration)
    };
    if !active || !pos.is_finite() {
        return Ok(json!({ "applied": false }));
    }
    let clamped = if duration.is_finite() && duration > 0.0 {
        pos.clamp(0.0, duration)
    } else {
        pos.max(0.0)
    };
    let Some(kernel) = core.kernel() else {
        return Ok(json!({ "applied": false }));
    };
    bridge::dispatch_op(&kernel, "seek", json!({ "pos": clamped }))?;
    Ok(json!({ "applied": true }))
}

/// `yt_set_speed{speed}` → `{speed}`：倍速 0.25–4.0（内核 `set_option key=speed`，mpv 属性即时生效）。
pub fn set_speed(core: &Core, speed: f64) -> Result<Value, AppError> {
    if !speed.is_finite() {
        return Err(AppError::with_detail(codes::URL_INVALID, "speed must be finite"));
    }
    let v = (speed.clamp(0.25, 4.0) * 100.0).round() / 100.0;
    let Some(kernel) = core.kernel() else {
        return Err(AppError::with_detail(codes::MPV_UNAVAILABLE, "libmpv unavailable"));
    };
    bridge::dispatch_op(&kernel, "set_option", json!({ "key": "speed", "value": format!("{v:.2}") }))?;
    Ok(json!({ "speed": v }))
}

/// `yt_set_quality{height, pos?, paused?}` → `{applied, height}`：按新高度上限重新取流并从
/// `pos` 续播（direct 走 EDL 选轨 / ytdlp 走 `ytdl-format`，两条路都吃 `max_height`）。
pub fn set_quality(
    core: &Core,
    height: i64,
    pos: Option<f64>,
    paused: Option<bool>,
) -> Result<Value, AppError> {
    if !(0..=4320).contains(&height) {
        return Err(AppError::with_detail(codes::URL_INVALID, "height out of range"));
    }
    let (vid, cur_pos, cur_dur) = {
        let s = lock(&core.session);
        (s.vid.clone(), s.pos, s.duration)
    };
    let Some(vid) = vid else {
        return Ok(json!({ "applied": false, "height": height }));
    };
    let at = pos
        .filter(|p| p.is_finite() && *p >= 0.0)
        .unwrap_or(cur_pos)
        .max(0.0);
    let at = if cur_dur > 0.0 { at.min(cur_dur) } else { at };
    play_inner(
        core,
        Some(vid),
        None,
        PlayOpts {
            max_height: Some(height),
            seek_to: Some(at),
            paused: paused.unwrap_or(false),
            ..PlayOpts::default()
        },
    )?;
    Ok(json!({ "applied": true, "height": height }))
}

/// `yt_set_volume{volume}` → `{}`：clamp 0–100 → `kernel.set_volume` → 写 `tube.volume`。
pub fn set_volume(core: &Core, volume: f64) -> Result<Value, AppError> {
    let v = if volume.is_finite() { volume.clamp(0.0, 100.0) } else { 0.0 };
    if let Some(kernel) = core.kernel() {
        let _ = bridge::dispatch_op(&kernel, "set_volume", json!({ "volume": v }));
    }
    let iv = v.round() as i64;
    settings::set_tube_value(core, "volume", json!(iv))?;
    Ok(json!({}))
}

/// `yt_play_from_clipboard` → 读 `pbpaste` → `parse_url` → 命中才播；否则 `URL_INVALID`。
pub fn play_from_clipboard(core: &Core) -> Result<Value, AppError> {
    let text = read_clipboard()
        .map_err(|e| AppError::with_detail(codes::URL_INVALID, format!("clipboard unavailable: {e}")))?;
    let parsed = urlmod::parse_url(&text);
    if parsed.is_playable() {
        if let Some(url) = parsed.url {
            return play(core, None, Some(url));
        }
    }
    // v1.7：剪贴板里是分享文案 / 短链（b23.tv / v.douyin.com）→ 触网解析后再播
    if let Ok(v) = share::resolve_link(core, &text) {
        let ok = v.get("kind").and_then(Value::as_str) == Some("video");
        if let Some(url) = v.get("url").and_then(Value::as_str) {
            if ok && !url.is_empty() {
                return play(core, None, Some(url.to_string()));
            }
        }
    }
    Err(AppError::with_detail(
        codes::URL_INVALID,
        "clipboard has no playable YouTube link",
    ))
}

#[cfg(not(target_os = "windows"))]
fn read_clipboard() -> Result<String, String> {
    let bin = if std::path::Path::new("/usr/bin/pbpaste").exists() {
        "/usr/bin/pbpaste"
    } else {
        "pbpaste"
    };
    let out = Command::new(bin)
        .stdin(Stdio::null())
        .output()
        .map_err(|e| e.to_string())?;
    if !out.status.success() {
        return Err(format!("pbpaste exited {}", out.status.code().unwrap_or(-1)));
    }
    Ok(String::from_utf8_lossy(&out.stdout).to_string())
}

/// Windows：`powershell Get-Clipboard -Raw`（Windows PowerShell 5.1 自带）。
#[cfg(target_os = "windows")]
fn read_clipboard() -> Result<String, String> {
    let out = Command::new("powershell.exe")
        .args(["-NoProfile", "-NonInteractive", "-Command", "Get-Clipboard -Raw"])
        .stdin(Stdio::null())
        .output()
        .map_err(|e| e.to_string())?;
    if !out.status.success() {
        return Err(format!(
            "powershell Get-Clipboard exited {}",
            out.status.code().unwrap_or(-1)
        ));
    }
    Ok(String::from_utf8_lossy(&out.stdout).to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ytdl_format_by_max_height() {
        assert_eq!(ytdl_format(0), "bestvideo*+bestaudio/best");
        assert_eq!(ytdl_format(-1), "bestvideo*+bestaudio/best");
        assert_eq!(
            ytdl_format(480),
            "bestvideo*[height<=?480]+bestaudio/best[height<=?480]"
        );
        assert_eq!(
            ytdl_format(1080),
            "bestvideo*[height<=?1080]+bestaudio/best[height<=?1080]"
        );
        assert_eq!(
            ytdl_format(2160),
            "bestvideo*[height<=?2160]+bestaudio/best[height<=?2160]"
        );
    }

    #[test]
    fn proxy_pairing_red_line() {
        for proxy in ["http://127.0.0.1:7890", "https://proxy.example.com:8443"] {
            let spec = build_spec("dQw4w9WgXcQ", None, None, proxy, 1080);
            assert!(spec.has_proxy_option());
            assert!(spec.proxy_pairing_ok(), "http-proxy 与 ytdl-raw-options=proxy= 必须同进同出");
            assert!(spec.validate().is_ok());
            let (_, raw) = spec
                .mpv_options
                .iter()
                .find(|(k, _)| k == "ytdl-raw-options")
                .expect("ytdl-raw-options must be present when http-proxy is set");
            assert!(
                raw.split(',').any(|p| p == format!("proxy={proxy}")),
                "ytdl-raw-options must contain proxy=<proxy>, got: {raw}"
            );
            let (_, hp) = spec.mpv_options.iter().find(|(k, _)| k == "http-proxy").unwrap();
            assert_eq!(hp, proxy);
            let (_, fmt) = spec.mpv_options.iter().find(|(k, _)| k == "ytdl-format").unwrap();
            assert_eq!(fmt, &ytdl_format(1080));
        }

        // 无代理：不给 http-proxy / ytdl-raw-options，只给 ytdl-format
        let spec = build_spec("dQw4w9WgXcQ", None, None, "  ", 0);
        assert!(!spec.has_proxy_option());
        assert!(spec.proxy_pairing_ok());
        assert!(spec.validate().is_ok());
        assert!(spec.mpv_options.iter().all(|(k, _)| k != "http-proxy" && k != "ytdl-raw-options"));
        assert_eq!(spec.mpv_options.len(), 1);
        assert_eq!(spec.url, "https://www.youtube.com/watch?v=dQw4w9WgXcQ");
        assert!(spec.ytdl);
        assert!(spec.headers.is_empty());

        // 反例：只给 http-proxy 不给 ytdl-raw-options → proxy_pairing_ok() == false
        let base = MediaSpec {
            url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ".into(),
            headers: vec![],
            ytdl: true,
            start_at: None,
            title: None,
            mpv_options: vec![("http-proxy".into(), "http://127.0.0.1:7890".into())],
        };
        assert!(!base.proxy_pairing_ok(), "漏 ytdl-raw-options 必须被自检抓到");
        // 反例：ytdl-raw-options 里没有 proxy=
        let bad_value = MediaSpec {
            mpv_options: vec![
                ("http-proxy".into(), "http://127.0.0.1:7890".into()),
                ("ytdl-raw-options".into(), "extractor-args=youtube:player_client=tv".into()),
            ],
            ..base.clone()
        };
        assert!(!bad_value.proxy_pairing_ok());
        // ytdl=false 的 direct 路线不受此红线约束
        let direct = MediaSpec { ytdl: false, ..base.clone() };
        assert!(direct.proxy_pairing_ok());
    }

    #[test]
    fn spec_carries_resume_and_title() {
        let spec = build_spec("dQw4w9WgXcQ", Some(418.0), Some("标题".into()), "", 720);
        assert_eq!(spec.start_at, Some(418.0));
        assert_eq!(spec.title.as_deref(), Some("标题"));
        let v = serde_json::to_value(&spec).unwrap();
        assert_eq!(v["url"], "https://www.youtube.com/watch?v=dQw4w9WgXcQ");
        assert_eq!(v["ytdl"], true);
        assert_eq!(v["start_at"], 418.0);
        // 能被 dispatch_op 反序列化回来
        let back: MediaSpec = serde_json::from_value(v).unwrap();
        assert_eq!(back, spec);
    }

    #[test]
    fn resume_rules() {
        assert_eq!(resume_start_at(418, 1122, 0), Some(418.0));
        assert_eq!(resume_start_at(418, 1122, 756), Some(418.0), "history 的 dur 优先");
        assert_eq!(resume_start_at(418, 0, 1122), Some(418.0), "dur 缺省回落到 library");
        assert_eq!(resume_start_at(5, 1122, 0), None, "5s 不续播");
        assert_eq!(resume_start_at(6, 1122, 0), Some(6.0));
        assert_eq!(resume_start_at(1112, 1122, 0), None, "距片尾 10s 内不续播");
        assert_eq!(resume_start_at(1111, 1122, 0), Some(1111.0));
        assert_eq!(resume_start_at(100, 0, 0), None, "时长未知不续播");
        assert_eq!(resume_start_at(0, 1122, 0), None);
        assert_eq!(resume_start_at(2000, 1122, 0), None);
    }

    #[test]
    fn play_argument_needs_exactly_one() {
        assert_eq!(resolve_vid(Some("dQw4w9WgXcQ"), None).unwrap(), "dQw4w9WgXcQ");
        assert_eq!(
            resolve_vid(None, Some("https://youtu.be/dQw4w9WgXcQ".into())).unwrap(),
            "dQw4w9WgXcQ"
        );
        assert_eq!(
            resolve_vid(None, Some("https://www.youtube.com/shorts/dQw4w9WgXcQ".into())).unwrap(),
            "dQw4w9WgXcQ"
        );
        for (v, u) in [
            (None, None),
            (Some("dQw4w9WgXcQ"), Some("https://youtu.be/dQw4w9WgXcQ")),
            (Some("short"), None),
            (Some(""), Some("  ")),
            (None, Some("https://vimeo.com/1")),
            (None, Some("https://www.youtube.com/playlist?list=PL123")),
            (Some(""), Some("https://www.youtube.com/watch?v=bad")),
        ] {
            let e = resolve_vid(v, u).unwrap_err();
            assert_eq!(e.code, codes::URL_INVALID, "vid={v:?} url={u:?}");
        }
        // 空串等价于缺省
        assert_eq!(
            resolve_vid(Some("  "), Some("https://youtu.be/dQw4w9WgXcQ")).unwrap(),
            "dQw4w9WgXcQ"
        );
        // v1.7：B 站 / 抖音 vid 与链接
        assert_eq!(resolve_vid(Some("bili:BV1VxU8zmEXE"), None).unwrap(), "bili:BV1VxU8zmEXE");
        assert_eq!(resolve_vid(Some("dy:7707257961332215091"), None).unwrap(), "dy:7707257961332215091");
        assert_eq!(
            resolve_vid(None, Some("https://www.bilibili.com/video/BV1VxU8zmEXE".into())).unwrap(),
            "bili:BV1VxU8zmEXE"
        );
        assert_eq!(
            resolve_vid(None, Some("https://www.douyin.com/video/7707257961332215091".into())).unwrap(),
            "dy:7707257961332215091"
        );
        assert_eq!(resolve_vid(Some("dy:123"), None).unwrap_err().code, codes::URL_INVALID);
        assert_eq!(resolve_vid(Some("bili:BVbad"), None).unwrap_err().code, codes::URL_INVALID);
    }

    #[test]
    fn stream_spec_carries_ua_referer_and_proxy() {
        let spec = build_stream_spec(
            "https://cdn.example/v.mp4",
            "https://www.bilibili.com/video/BV1VxU8zmEXE/",
            bili::UA,
            Some(12.0),
            Some("标题".into()),
            "http://127.0.0.1:7890",
        );
        assert!(!spec.ytdl);
        assert!(spec.proxy_pairing_ok());
        assert!(spec.validate().is_ok());
        assert_eq!(spec.start_at, Some(12.0));
        assert!(spec.headers.iter().any(|(k, v)| k == "User-Agent" && v == bili::UA));
        assert!(spec
            .headers
            .iter()
            .any(|(k, v)| k == "Referer" && v == "https://www.bilibili.com/video/BV1VxU8zmEXE/"));
        assert!(spec.mpv_options.iter().any(|(k, v)| k == "http-proxy" && v == "http://127.0.0.1:7890"));
        assert!(spec.mpv_options.iter().all(|(k, _)| k != "ytdl-format" && k != "ytdl-raw-options"));
        // 无代理：只带 UA/Referer，无 http-proxy
        let spec = build_stream_spec("https://cdn.example/v.mp4", "https://www.douyin.com/", douyin::UA, None, None, " ");
        assert!(!spec.has_proxy_option());
        assert_eq!(spec.headers.len(), 2);
        assert!(spec.validate().is_ok());
    }
}
