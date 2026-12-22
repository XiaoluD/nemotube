//! 内核事件桥 + op 分发（G3 ③ ④）。
//!
//! - `kernel:*` 桥事件（8 个）**只**在本文件消费，映射成 `yt-*` 域事件（7 个之一）发给前端；
//!   前端永不订阅 `kernel:*`。
//! - [`dispatch_op`] 是域层调内核 10 个 op 的唯一入口（`domain/player.rs` 用它）。

use std::panic::{catch_unwind, AssertUnwindSafe};
use std::sync::mpsc::Receiver;
use std::sync::Weak;
use std::time::{Duration, Instant};

use nemo_kernel::{Geometry, KernelError, KernelEvent, MediaSpec, MpvPlayer, TaggedEvent};
use serde_json::{json, Value};
use tauri::{AppHandle, Emitter};

use crate::domain::{history, library, player, ytdlp};
use crate::error::{codes, sanitize_detail, tail_chars, AppError, DETAIL_MAX_CHARS};
use crate::state::{lock, Core};

// ---------------------------------------------------------------------------
// 事件名
// ---------------------------------------------------------------------------

/// 8 个内核桥事件名（`kernel:*`，仅宿主内部消费）。
pub fn bridge_event_name(ev: &KernelEvent) -> &'static str {
    match ev {
        KernelEvent::Ready => "kernel:ready",
        KernelEvent::Loaded { .. } => "kernel:loaded",
        KernelEvent::FirstFrame { .. } => "kernel:first-frame",
        KernelEvent::TimePos { .. } => "kernel:time-pos",
        KernelEvent::Paused(_) => "kernel:paused",
        KernelEvent::Eof => "kernel:eof",
        KernelEvent::GeometryAck { .. } => "kernel:geometry-ack",
        KernelEvent::LoadFailed { .. } => "kernel:load-failed",
    }
}

/// 7 个域事件名（前端 `web/src/core/events.ts` 只订阅这些）。
pub const EV_PLAY_STATE: &str = "yt-play-state";
pub const EV_TIME_POS: &str = "yt-time-pos";
pub const EV_ERROR: &str = "yt-error";
pub const EV_SOURCE_UPDATED: &str = "yt-source-updated";
pub const EV_PROBE_CHANGED: &str = "yt-probe-changed";
/// `yt-skip`：片头/赞助段跳过后通知前端（M2 接入 SponsorBlock 实际跳转后 emit；M1 仅登记契约名）。
#[allow(dead_code)]
pub const EV_SKIP: &str = "yt-skip";
pub const EV_AUTH_CHANGED: &str = "yt-auth-changed";

fn emit(app: &AppHandle, event: &str, payload: Value) {
    if let Err(e) = app.emit(event, payload) {
        logline!("[yt] emit {event} failed: {e}");
    }
}

// ---------------------------------------------------------------------------
// 内核错误 → 域码（IPC.md §4.2 唯一映射表）
// ---------------------------------------------------------------------------

/// 内核 4 码 → 域码（纯函数；`MEDIA_LOAD_FAILED` 走 `classify_stderr`）。
pub fn map_kernel_error(ke: &KernelError, detail: &str, proxy_set: bool) -> (&'static str, String) {
    match ke {
        KernelError::Unavailable => (
            codes::MPV_UNAVAILABLE,
            if detail.trim().is_empty() {
                "libmpv unavailable".to_string()
            } else {
                detail.to_string()
            },
        ),
        KernelError::BadMedia => {
            // 域自己传错 spec 属 bug：先打日志再映射
            logline!("[yt] bug bad-spec detail={}", tail_chars(detail, DETAIL_MAX_CHARS));
            (codes::URL_INVALID, detail.to_string())
        }
        KernelError::NoFirstFrame => (codes::MPV_NO_FIRST_FRAME, detail.to_string()),
        KernelError::LoadFailed => (ytdlp::classify_stderr(detail, proxy_set), detail.to_string()),
    }
}

fn kernel_err_to_app(ke: &KernelError, detail: &str) -> AppError {
    let (code, d) = map_kernel_error(ke, detail, false);
    AppError::with_detail(code, d)
}

fn bad_spec(detail: String) -> AppError {
    logline!("[yt] bug bad-spec detail={}", tail_chars(&detail, DETAIL_MAX_CHARS));
    AppError::with_detail(codes::URL_INVALID, detail)
}

// ---------------------------------------------------------------------------
// op 分发（10 个 op；G3 ③ 核对调用点）
// ---------------------------------------------------------------------------

/// 把一次 op 调用分发给 `MpvPlayer`。`arg` 是该 op 的入参 JSON（无入参给 `Value::Null`）。
pub fn dispatch_op(player: &MpvPlayer, op: &str, arg: Value) -> Result<Value, AppError> {
    match op {
        "play" => {
            let spec: MediaSpec = serde_json::from_value(arg)
                .map_err(|e| bad_spec(format!("decode MediaSpec: {e}")))?;
            player.play(&spec).map_err(|e| kernel_err_to_app(&e, ""))?;
            Ok(json!({ "started": true }))
        }
        "stop" => {
            player.stop();
            Ok(Value::Null)
        }
        "pause" => {
            let paused = arg
                .as_bool()
                .or_else(|| arg.get("paused").and_then(|v| v.as_bool()))
                .unwrap_or(false);
            player.pause(paused);
            Ok(Value::Null)
        }
        "seek" => {
            let pos = arg
                .as_f64()
                .or_else(|| arg.get("pos").and_then(|v| v.as_f64()))
                .unwrap_or(0.0);
            player.seek(pos);
            Ok(Value::Null)
        }
        "set_volume" => {
            let volume = arg
                .as_f64()
                .or_else(|| arg.get("volume").and_then(|v| v.as_f64()))
                .unwrap_or(0.0);
            player.set_volume(volume);
            Ok(Value::Null)
        }
        "set_option" => {
            let key = arg
                .get("key")
                .and_then(|v| v.as_str())
                .ok_or_else(|| AppError::with_detail(codes::YTDLP_FAIL_UNKNOWN, "set_option: missing key"))?;
            let value = arg.get("value").and_then(|v| v.as_str()).unwrap_or("");
            player
                .set_option(key, value)
                .map_err(|e| kernel_err_to_app(&e, ""))?;
            Ok(Value::Null)
        }
        "get_option" => {
            let key = arg
                .get("key")
                .and_then(|v| v.as_str())
                .or_else(|| arg.as_str())
                .unwrap_or("");
            Ok(match player.get_option(key) {
                Some(v) => json!(v),
                None => Value::Null,
            })
        }
        "media" => serde_json::to_value(player.media())
            .map_err(|e| AppError::with_detail(codes::YTDLP_FAIL_UNKNOWN, e.to_string())),
        "geometry" => {
            let g: Geometry = serde_json::from_value(arg)
                .map_err(|e| bad_spec(format!("decode Geometry: {e}")))?;
            player.geometry(g).map_err(|e| kernel_err_to_app(&e, ""))?;
            Ok(Value::Null)
        }
        "pip" => {
            let on = arg
                .as_bool()
                .or_else(|| arg.get("on").and_then(|v| v.as_bool()))
                .unwrap_or(false);
            player.pip(on);
            Ok(Value::Null)
        }
        other => Err(AppError::with_detail(
            codes::YTDLP_FAIL_UNKNOWN,
            format!("unknown kernel op: {other}"),
        )),
    }
}

// ---------------------------------------------------------------------------
// 内核事件 → 域事件
// ---------------------------------------------------------------------------

/// 内核事件泵线程：`Receiver<TaggedEvent>` → 域事件。
///
/// - 持 `Weak<Core>`：桥线程不再把 `Core` 钉死（P1-2：以前 `Arc<Core>` 让 `Core` 永不 drop →
///   `MpvPlayer::drop` 永不执行）；
/// - 单条事件 panic 不打断事件流（`catch_unwind`，P1-3）；
/// - `weak.upgrade()` 失败（`Core` 已 drop）→ 打日志退出；
/// - 事件通道关闭（内核 drop 且未重建）→ 打日志退出。
pub fn pump(app: AppHandle, rx: Receiver<TaggedEvent>, core: Weak<Core>) {
    let res = std::thread::Builder::new()
        .name("nemo-bridge".into())
        .spawn(move || {
            while let Ok(ev) = rx.recv() {
                let Some(core) = core.upgrade() else {
                    logline!("[mpv] bridge: core dropped, thread exit");
                    break;
                };
                let r = catch_unwind(AssertUnwindSafe(|| handle_event(&app, &core, ev)));
                if let Err(p) = r {
                    logline!("[yt] bug bridge panic name=nemo-bridge detail={}", panic_msg(&*p));
                }
            }
            logline!("[mpv] bridge: kernel event channel closed");
        });
    if let Err(e) = res {
        logline!("[yt] bridge thread spawn failed: {e}");
    }
}

/// `catch_unwind` 的 panic 载荷 → 一行可读文本。
fn panic_msg(p: &(dyn std::any::Any + Send)) -> String {
    if let Some(s) = p.downcast_ref::<&str>() {
        (*s).to_string()
    } else if let Some(s) = p.downcast_ref::<String>() {
        s.clone()
    } else {
        "unknown panic payload".to_string()
    }
}

/// load 归属判定（纯函数）：带 load 身份的事件（`Loaded`/`FirstFrame`/`TimePos`/`Paused`/`Eof`/
/// `LoadFailed`）必须同时满足：
/// - 会话 `active`（已 stop / eof / 失败收尾的会话不再接受事件）；
/// - 事件 `epoch` == 会话 `epoch`，且会话 `epoch != 0`（`epoch` = 内核 `load_seq`）。
///
/// 旧 load 的迟到事件（epoch 与当前会话不符）在这里被丢掉 —— QA §3.5 的
/// 「A 解析中切 B，A 迟到 END_FILE(ERROR) 打死 B」在桥层的第二道防线（第一道在内核
/// `LoadState::owns_end_file`，按 mpv playlist entry id 归属）。
fn epoch_allows(session_epoch: u64, active: bool, ev_epoch: u64) -> bool {
    active && session_epoch != 0 && session_epoch == ev_epoch
}

/// 事件是否按 load 归属过滤（`Ready` / `GeometryAck` 无 load 身份，`epoch == 0`，不参与过滤）。
fn is_load_scoped(ev: &KernelEvent) -> bool {
    matches!(
        ev,
        KernelEvent::Loaded { .. }
            | KernelEvent::FirstFrame { .. }
            | KernelEvent::TimePos { .. }
            | KernelEvent::Paused(_)
            | KernelEvent::Eof
            | KernelEvent::LoadFailed { .. }
    )
}

fn handle_event(app: &AppHandle, core: &Core, tev: TaggedEvent) {
    let TaggedEvent { epoch, event } = tev;
    let name = bridge_event_name(&event);
    if is_load_scoped(&event) {
        let (s_epoch, s_active) = {
            let s = lock(&core.session);
            (s.epoch, s.active)
        };
        if !epoch_allows(s_epoch, s_active, epoch) {
            // 旧 load 的迟到事件：丢掉，不产生任何 yt-* 事件（不能把新 load 的会话打死）
            match &event {
                KernelEvent::LoadFailed { code, .. } => logline!(
                    "[mpv] load-failed ignored (stale epoch={epoch} session_epoch={s_epoch} active={s_active} code={})",
                    code.code()
                ),
                _ => logline!(
                    "[mpv] stale {name} dropped (epoch={epoch} session_epoch={s_epoch} active={s_active})"
                ),
            }
            return;
        }
    }
    match event {
        KernelEvent::Ready => {
            logline!("[mpv] ready ({name})");
        }
        KernelEvent::GeometryAck { epoch } => {
            // 嵌入渲染（M1.5）才用得上；M1 只记日志
            logline!("[mpv] geometry-ack epoch={epoch} ({name})");
        }
        KernelEvent::Loaded {
            duration,
            width,
            height,
            vcodec,
            acodec,
        } => on_loaded(core, duration, width, height, vcodec, acodec),
        KernelEvent::FirstFrame { ms } => on_first_frame(app, core, ms),
        KernelEvent::TimePos { pos } => on_time_pos(app, core, pos),
        KernelEvent::Paused(paused) => on_paused(app, core, paused),
        KernelEvent::Eof => on_eof(app, core),
        KernelEvent::LoadFailed { code, detail } => on_load_failed(app, core, code, &detail),
    }
}

/// `kernel:loaded`：记入 session（duration/width/height/vcodec/acodec），并回填 library 的 `dur`。
fn on_loaded(core: &Core, duration: f64, width: u32, height: u32, vcodec: String, acodec: String) {
    let vid = {
        let mut s = lock(&core.session);
        if !s.active {
            return;
        }
        s.duration = if duration.is_finite() && duration > 0.0 { duration } else { 0.0 };
        s.width = width;
        s.height = height;
        s.vcodec = vcodec.clone();
        s.acodec = acodec.clone();
        s.vid.clone()
    };
    logline!(
        "[mpv] loaded {}x{} dur={:.1}s vcodec={} acodec={}",
        width, height, duration, vcodec, acodec
    );
    if let Some(vid) = vid {
        // 起播后以 kernel:loaded.duration 回填 library.videos[vid].dur（有变化才写盘）
        library::backfill_duration(core, &vid, duration);
    }
}

/// `kernel:first-frame`：起播成功 → library 置已读 + 起播即写 history + `yt-play-state{playing}`。
fn on_first_frame(app: &AppHandle, core: &Core, ms: u32) {
    // 内嵌渲染（vo=libmpv）下 `kernel:loaded` 时 mpv 的 width/height 还是 0（首帧解码后才有）：
    // 到首帧这里回填一次，否则 `yt-play-state` / `play.media` 永远显示 0×0。
    {
        let need_dims = {
            let s = lock(&core.session);
            s.active && (s.width == 0 || s.height == 0)
        };
        if need_dims {
            if let Some(k) = core.kernel() {
                let m = k.media();
                let mut s = lock(&core.session);
                if s.active && (m.width > 0 || m.height > 0) {
                    if s.width == 0 {
                        s.width = m.width;
                    }
                    if s.height == 0 {
                        s.height = m.height;
                    }
                }
            }
        }
    }
    let snap = {
        let mut s = lock(&core.session);
        if !s.active {
            return;
        }
        let Some(vid) = s.vid.clone() else {
            return;
        };
        s.first_frame_seen = true;
        s.first_frame_ms = Some(ms);
        s.last_history_write = Some(Instant::now());
        (
            vid,
            s.title.clone(),
            s.media_json(),
            s.width,
            s.height,
            s.watched_secs(),
            s.dur_secs(),
        )
    };
    let (vid, title, media, w, h, watched, dur) = snap;
    // 直连首帧成功 → 连续 fallback 计数清零（D-19；不解除已触发的会话级 off）
    let is_direct = { lock(&core.session).engine == "direct" };
    if is_direct {
        lock(&core.direct_guard).note_success();
    }
    logline!("[mpv] 首帧 {}x{} loadfile 后 {}ms", w, h, ms);

    // 只有 first-frame 才置已读（解析失败不算看过）
    library::mark_played(core, &vid, dur);
    let dur_opt = if dur > 0 { Some(dur) } else { None };
    if let Err(e) = history::upsert(core, &vid, watched as f64, dur_opt) {
        logline!("[yt] err code={} detail=history write at first-frame failed: {}", e.code, e.detail.unwrap_or_default());
    }

    let mut payload = json!({
        "phase": "playing",
        "vid": vid,
        "first_frame_ms": ms,
        "media": media,
    });
    if let Some(t) = title {
        payload["title"] = json!(t);
    }
    emit(app, EV_PLAY_STATE, payload);
}

/// `kernel:time-pos`（内核 4Hz）：节流后发 `yt-time-pos{vid,pos,duration}`；每 5s 覆盖写一次 history。
fn on_time_pos(app: &AppHandle, core: &Core, pos: f64) {
    if !pos.is_finite() {
        return;
    }
    let pos = pos.max(0.0);
    let now = Instant::now();
    let (vid, duration, emit_now, write_history, watched, dur_secs) = {
        let mut s = lock(&core.session);
        if !s.active {
            return;
        }
        let Some(vid) = s.vid.clone() else {
            return;
        };
        s.pos = pos;
        let emit_now = match s.last_time_emit {
            Some(t) => now.duration_since(t) >= Duration::from_millis(200),
            None => true,
        };
        if emit_now {
            s.last_time_emit = Some(now);
        }
        let write_history = s.first_frame_seen
            && s.last_history_write
                .map(|t| now.duration_since(t) >= Duration::from_secs(5))
                .unwrap_or(false);
        if write_history {
            s.last_history_write = Some(now);
        }
        (vid, s.duration, emit_now, write_history, s.watched_secs(), s.dur_secs())
    };

    if write_history {
        let dur_opt = if dur_secs > 0 { Some(dur_secs) } else { None };
        if let Err(e) = history::upsert(core, &vid, watched as f64, dur_opt) {
            logline!("[yt] err code={} detail=history 5s write failed: {}", e.code, e.detail.unwrap_or_default());
        }
    }
    if emit_now {
        emit(
            app,
            EV_TIME_POS,
            json!({ "vid": vid, "pos": pos, "duration": duration }),
        );
    }
}

/// `kernel:paused` → `yt-play-state{phase: paused|playing, pos, media, …}`。
fn on_paused(app: &AppHandle, core: &Core, paused: bool) {
    let snap = {
        let mut s = lock(&core.session);
        if !s.active {
            return;
        }
        s.paused = paused;
        (
            s.vid.clone(),
            s.title.clone(),
            s.first_frame_ms,
            s.pos,
            s.media_json(),
        )
    };
    let (Some(vid), title, ff_ms, pos, media) = snap else {
        return;
    };
    let mut payload = json!({
        "phase": if paused { "paused" } else { "playing" },
        "vid": vid,
        "pos": pos,
        "media": media,
    });
    if let Some(t) = title {
        payload["title"] = json!(t);
    }
    if let Some(ms) = ff_ms {
        payload["first_frame_ms"] = json!(ms);
    }
    emit(app, EV_PLAY_STATE, payload);
}

/// `kernel:eof`：最终写 history + `yt-play-state{phase:"stopped"}` + 清 active。
fn on_eof(app: &AppHandle, core: &Core) {
    let snap = {
        let mut s = lock(&core.session);
        if !s.active {
            return;
        }
        s.active = false;
        (
            s.vid.clone(),
            s.title.clone(),
            s.first_frame_seen,
            s.watched_secs(),
            s.dur_secs(),
        )
    };
    let (Some(vid), title, seen, watched, dur) = snap else {
        return;
    };
    if seen {
        // 自然播完：watched_s 记到片尾（duration 已知时）
        let final_watched = if dur > 0 { dur } else { watched };
        let dur_opt = if dur > 0 { Some(dur) } else { None };
        if let Err(e) = history::upsert(core, &vid, final_watched as f64, dur_opt) {
            logline!("[yt] err code={} detail=history write at eof failed: {}", e.code, e.detail.unwrap_or_default());
        }
    }
    let mut payload = json!({ "phase": "stopped", "vid": vid });
    if let Some(t) = title {
        payload["title"] = json!(t);
    }
    emit(app, EV_PLAY_STATE, payload);
}

/// `kernel:load-failed`：按 IPC §4.2 映射 → `yt-error{code, detail}`，再 `yt-play-state{phase:"stopped"}`。
fn on_load_failed(app: &AppHandle, core: &Core, code: KernelError, detail: &str) {
    let snap = {
        let mut s = lock(&core.session);
        if !s.active {
            logline!("[mpv] load-failed ignored (no active session) code={}", code.code());
            return;
        }
        s.active = false;
        (
            s.vid.clone(),
            s.title.clone(),
            s.proxy_set,
            s.engine.clone(),
            s.max_height,
            if s.pos > 1.0 || s.first_frame_seen { Some(s.pos) } else { None },
        )
    };
    let (vid, title, proxy_set, engine, max_height, resume_pos) = snap;
    // D-19 运行时保底：direct 失败（load-failed / 无首帧）→ 同一 vid 自动用 ytdlp 重播一次；
    // 连续 2 次 fallback → 本进程后续播放直接走 ytdlp（不改 settings.json）。
    if engine == "direct" {
        if let Some(v) = vid.as_deref() {
            let tripped = { lock(&core.direct_guard).note_fallback() };
            logline!(
                "[yt] engine=direct failed code={} detail={:?} → fallback ytdlp vid={}",
                code.code(),
                sanitize_detail(detail, DETAIL_MAX_CHARS),
                v
            );
            if tripped {
                logline!("[yt] direct engine disabled for this session (2 consecutive fallbacks)");
            }
            match player::play_fallback_ytdlp(core, v, max_height, resume_pos) {
                Ok(_) => return,
                Err(e) => {
                    let clean = sanitize_detail(&e.detail.clone().unwrap_or_default(), DETAIL_MAX_CHARS);
                    logline!("[yt] err code={} detail={:?} (direct fallback to ytdlp failed)", e.code, clean);
                    let mut err_payload = json!({ "code": e.code });
                    if !clean.is_empty() {
                        err_payload["detail"] = json!(clean);
                    }
                    emit(app, EV_ERROR, err_payload);
                    let mut stopped = json!({ "phase": "stopped", "vid": v });
                    if let Some(t) = title {
                        stopped["title"] = json!(t);
                    }
                    emit(app, EV_PLAY_STATE, stopped);
                    return;
                }
            }
        }
    }
    let (dcode, ddetail) = map_kernel_error(&code, detail, proxy_set);
    let clean = sanitize_detail(&ddetail, DETAIL_MAX_CHARS);
    logline!("[yt] err code={} detail={:?}", dcode, clean);

    let mut err_payload = json!({ "code": dcode });
    if !clean.is_empty() {
        err_payload["detail"] = json!(clean);
    }
    emit(app, EV_ERROR, err_payload);

    let mut stopped = json!({ "phase": "stopped", "vid": vid });
    if let Some(t) = title {
        stopped["title"] = json!(t);
    }
    emit(app, EV_PLAY_STATE, stopped);
}

#[cfg(test)]
mod tests {
    use super::*;

    /// QA §3.5 桥层样本：A（epoch=1）解析中切 B（epoch=2），A 的 `END_FILE(ERROR)` 迟到。
    #[test]
    fn late_error_from_previous_load_cannot_kill_new_session() {
        // 切到 B：session.epoch=2，active（B 的 resolving 阶段）
        let session_epoch = 2u64;
        let active = true;
        // A 迟到的 LoadFailed（epoch=1）→ 必须被丢
        assert!(!epoch_allows(session_epoch, active, 1));
        // B 自己的事件（epoch=2）→ 放行
        assert!(epoch_allows(session_epoch, active, 2));
        // 无归属事件（epoch=0）带 load 身份 → 丢
        assert!(!epoch_allows(session_epoch, active, 0));
        // 会话还没建立 epoch（0）→ 任何 load 事件都不认
        assert!(!epoch_allows(0, true, 0));
        assert!(!epoch_allows(0, true, 1));
        // stop / eof 之后（active=false）：同 epoch 的迟到 time-pos 也丢
        assert!(!epoch_allows(2, false, 2));
    }

    /// 同一 load 的错误事件必须照常放行（不误杀）。
    #[test]
    fn same_load_error_is_allowed() {
        assert!(epoch_allows(7, true, 7));
        assert!(is_load_scoped(&KernelEvent::LoadFailed {
            code: KernelError::LoadFailed,
            detail: String::new(),
        }));
    }

    /// `Ready` / `GeometryAck` 不带 load 身份，不参与 epoch 过滤。
    #[test]
    fn non_load_events_are_not_epoch_filtered() {
        assert!(!is_load_scoped(&KernelEvent::Ready));
        assert!(!is_load_scoped(&KernelEvent::GeometryAck { epoch: 3 }));
        for ev in [
            KernelEvent::Loaded {
                duration: 1.0,
                width: 1,
                height: 1,
                vcodec: String::new(),
                acodec: String::new(),
            },
            KernelEvent::FirstFrame { ms: 10 },
            KernelEvent::TimePos { pos: 1.0 },
            KernelEvent::Paused(true),
            KernelEvent::Eof,
        ] {
            assert!(is_load_scoped(&ev), "{ev:?} must be load scoped");
        }
    }
}
