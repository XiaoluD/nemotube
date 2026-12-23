//! 86 条 Tauri 命令（`docs/IPC.md` §2 逐一对应；命令名 / 入参字段名 = IPC 清单）。
//!
//! 统一返回 `serde_json::Value` 信封：`{"ok":true,"value":…}` / `{"ok":false,"error":{"code","detail"?}}`；
//! **不 throw**：域逻辑全部进 `spawn_blocking`（不阻塞主线程）；**dev（unwind）下 `catch_unwind` 兜底，
//! release（`Cargo.toml` `panic = "abort"`）下 panic 即进程退出**——release 的「不 panic」靠代码不 panic，不靠兜底（`docs/ADR-001-B`）。
//! `#[tauri::command(rename_all = "snake_case")]`：前端 `invoke('yt_settings_set', {section, patch})` 用 snake_case 键。

use serde_json::Value;
use tauri::{Manager, State};

use crate::bridge;
use crate::domain;
use crate::error::{self, codes, AppError};
use crate::state::AppState;

/// 把域闭包丢进阻塞线程池执行；域 panic / JoinError 一律折成 `YTDLP_FAIL_UNKNOWN` 信封，绝不外抛。
/// （仅 dev/unwind 生效：release 是 `panic = "abort"`，panic 直接终止进程，见 `docs/ADR-001-B`。）
///
/// 为什么签名是 `Result<Value, Value>`：命令带 `State<'_, AppState>` 引用入参时，Tauri 的
/// `#[tauri::command]` 宏要求 async 命令返回 `Result`（`AsyncCommandMustReturnResult`）。
/// 这里**永远只返回 `Ok(信封)`**——`Ok(v)` 由 Tauri 直接序列化成 `v` 本身（不包 `Ok`），
/// 前端拿到的仍是 `{"ok":true,"value":…}` / `{"ok":false,"error":{…}}`；`Err` 分支永不触达，
/// 因此 invoke 的 Promise 永不 reject（「不 throw」契约）。
async fn run<F>(f: F) -> Result<Value, Value>
where
    F: FnOnce() -> Result<Value, AppError> + Send + 'static,
{
    let joined = tauri::async_runtime::spawn_blocking(move || {
        match std::panic::catch_unwind(std::panic::AssertUnwindSafe(f)) {
            Ok(Ok(v)) => error::ok(v),
            Ok(Err(e)) => e.to_value(),
            Err(_) => {
                logline!("[yt] err code={} detail=domain panic", codes::YTDLP_FAIL_UNKNOWN);
                AppError::with_detail(codes::YTDLP_FAIL_UNKNOWN, "internal error: domain panic").to_value()
            }
        }
    })
    .await;
    let envelope = match joined {
        Ok(v) => v,
        Err(e) => AppError::with_detail(codes::YTDLP_FAIL_UNKNOWN, format!("task join error: {e}")).to_value(),
    };
    Ok(envelope)
}

fn as_i64_opt(v: Option<f64>, default: i64) -> i64 {
    match v {
        Some(x) if x.is_finite() => x as i64,
        _ => default,
    }
}

// ---------------------------------------------------------------------------
// A · 探活与设置（4）
// ---------------------------------------------------------------------------

/// #1 `yt_probe{}` → `{ytdlp:{ok,path,version}, mpv:{ok}, kernel:{version,contract}, proxy:{ok,ms}}`
#[tauri::command(rename_all = "snake_case")]
pub async fn yt_probe(state: State<'_, AppState>) -> Result<Value, Value> {
    let core = state.core.clone();
    run(move || Ok(domain::probe::probe(&core))).await
}

/// #2 `yt_kernel_info{}` → `{version, contract, ops:10, events:8}`
#[tauri::command(rename_all = "snake_case")]
pub async fn yt_kernel_info(_state: State<'_, AppState>) -> Result<Value, Value> {
    run(move || Ok(domain::probe::kernel_info())).await
}

/// #3 `yt_settings_get{}` → `{schema_version, shell, tube}`
#[tauri::command(rename_all = "snake_case")]
pub async fn yt_settings_get(state: State<'_, AppState>) -> Result<Value, Value> {
    let core = state.core.clone();
    run(move || Ok(domain::settings::get(&core))).await
}

/// #4 `yt_settings_set{section, patch}` → `{section, rejected}`
#[tauri::command(rename_all = "snake_case")]
pub async fn yt_settings_set(
    state: State<'_, AppState>,
    section: String,
    patch: Option<Value>,
) -> Result<Value, Value> {
    let core = state.core.clone();
    run(move || domain::settings::set(&core, &section, patch.unwrap_or(Value::Null))).await
}

// ---------------------------------------------------------------------------
// B · URL 与播放（7）
// ---------------------------------------------------------------------------

/// #5 `yt_parse_url{text}` → `{kind, id, url}`（纯本地）
#[tauri::command(rename_all = "snake_case")]
pub async fn yt_parse_url(text: String) -> Result<Value, Value> {
    run(move || Ok(domain::url::parse_url_value(&text))).await
}

/// #6 `yt_play{vid?, url?}` → `{started: true}`
#[tauri::command(rename_all = "snake_case")]
pub async fn yt_play(state: State<'_, AppState>, vid: Option<String>, url: Option<String>) -> Result<Value, Value> {
    let core = state.core.clone();
    run(move || domain::player::play(&core, vid, url)).await
}

/// #7 `yt_play_from_clipboard{}` → `{started: true}`
#[tauri::command(rename_all = "snake_case")]
pub async fn yt_play_from_clipboard(state: State<'_, AppState>) -> Result<Value, Value> {
    let core = state.core.clone();
    run(move || domain::player::play_from_clipboard(&core)).await
}

/// #8 `yt_stop{}` → `{}`
#[tauri::command(rename_all = "snake_case")]
pub async fn yt_stop(state: State<'_, AppState>) -> Result<Value, Value> {
    let core = state.core.clone();
    run(move || domain::player::stop(&core)).await
}

/// #9 `yt_set_paused{paused}` → `{}`
#[tauri::command(rename_all = "snake_case")]
pub async fn yt_set_paused(state: State<'_, AppState>, paused: bool) -> Result<Value, Value> {
    let core = state.core.clone();
    run(move || domain::player::set_paused(&core, paused)).await
}

/// #10 `yt_seek{pos}` → `{applied}`
#[tauri::command(rename_all = "snake_case")]
pub async fn yt_seek(state: State<'_, AppState>, pos: f64) -> Result<Value, Value> {
    let core = state.core.clone();
    run(move || domain::player::seek(&core, pos)).await
}

/// #11 `yt_set_volume{volume}` → `{}`
#[tauri::command(rename_all = "snake_case")]
pub async fn yt_set_volume(state: State<'_, AppState>, volume: f64) -> Result<Value, Value> {
    let core = state.core.clone();
    run(move || domain::player::set_volume(&core, volume)).await
}

/// #38 `yt_player_geometry{l,t,r,b,host_w,host_h,epoch}` → `{}`
///
/// 前端量好 `.po-screen` 的 `getBoundingClientRect()` 后下发（内缩量，CSS px；左上原点）；
/// `host_w == 0 || host_h == 0` = 画面区不存在（覆盖态关闭）→ 隐藏原生画面视图。
/// 只做「登记 + 交给内核 geometry op」，不阻塞；`kernel` 不可用 / 参数异常一律吞掉回 `{}`
///（几何同步是 best-effort，不能因为一条布局消息给用户弹错）。
#[tauri::command(rename_all = "snake_case")]
pub async fn yt_player_geometry(
    state: State<'_, AppState>,
    l: f64,
    t: f64,
    r: f64,
    b: f64,
    host_w: f64,
    host_h: f64,
    epoch: u64,
) -> Result<Value, Value> {
    let core = state.core.clone();
    run(move || {
        if let Some(kernel) = core.kernel() {
            let clean = |v: f64| if v.is_finite() && v >= 0.0 { v as f32 } else { 0.0 };
            let g = nemo_kernel::Geometry {
                l: clean(l),
                t: clean(t),
                r: clean(r),
                b: clean(b),
                host_w: if host_w.is_finite() && host_w > 0.0 { host_w as u32 } else { 0 },
                host_h: if host_h.is_finite() && host_h > 0.0 { host_h as u32 } else { 0 },
                epoch,
            };
            if let Ok(arg) = serde_json::to_value(g) {
                let _ = bridge::dispatch_op(&kernel, "geometry", arg);
            }
        }
        Ok(Value::Null)
    })
    .await
}

// ---------------------------------------------------------------------------
// C · 订阅库（5）
// ---------------------------------------------------------------------------

/// #12 `yt_add_source{url}` → `{source, added}`
#[tauri::command(rename_all = "snake_case")]
pub async fn yt_add_source(state: State<'_, AppState>, url: String) -> Result<Value, Value> {
    let core = state.core.clone();
    run(move || domain::library::add_source(&core, &url)).await
}

/// #13 `yt_refresh_source{id}` → `{source, new_count}`
#[tauri::command(rename_all = "snake_case")]
pub async fn yt_refresh_source(state: State<'_, AppState>, id: String) -> Result<Value, Value> {
    let core = state.core.clone();
    run(move || domain::library::refresh_source(&core, &id)).await
}

/// #14 `yt_remove_source{id}` → `{}`
#[tauri::command(rename_all = "snake_case")]
pub async fn yt_remove_source(state: State<'_, AppState>, id: String) -> Result<Value, Value> {
    let core = state.core.clone();
    run(move || domain::library::remove_source(&core, &id)).await
}

/// #15 `yt_rename_source{id, name}` → `{source}`
#[tauri::command(rename_all = "snake_case")]
pub async fn yt_rename_source(state: State<'_, AppState>, id: String, name: String) -> Result<Value, Value> {
    let core = state.core.clone();
    run(move || domain::library::rename_source(&core, &id, &name)).await
}

/// #16 `yt_list_videos{view, src?, query?, filter?, offset?, limit?}` → `{total, items}`（纯本地）
#[tauri::command(rename_all = "snake_case")]
pub async fn yt_list_videos(
    state: State<'_, AppState>,
    view: String,
    src: Option<String>,
    query: Option<String>,
    filter: Option<String>,
    offset: Option<f64>,
    limit: Option<f64>,
) -> Result<Value, Value> {
    let core = state.core.clone();
    let off = as_i64_opt(offset, 0);
    let lim = as_i64_opt(limit, 0);
    run(move || {
        Ok(domain::library::list_videos(
            &core,
            &view,
            src.as_deref(),
            query.as_deref(),
            filter.as_deref(),
            off,
            lim,
        ))
    })
    .await
}

// ---------------------------------------------------------------------------
// D · 搜索 / 字幕 / 摘要（3）
// ---------------------------------------------------------------------------

/// #17 `yt_search{q}` → `{items: Video[]}`（≤20，不落盘）
#[tauri::command(rename_all = "snake_case")]
pub async fn yt_search(state: State<'_, AppState>, q: String) -> Result<Value, Value> {
    let core = state.core.clone();
    run(move || domain::search::search(&core, &q)).await
}

/// #18 `yt_fetch_subs{vid}` → `{text, lang}`
#[tauri::command(rename_all = "snake_case")]
pub async fn yt_fetch_subs(state: State<'_, AppState>, vid: String) -> Result<Value, Value> {
    let core = state.core.clone();
    run(move || domain::search::fetch_subs(&core, &vid)).await
}

/// #19 `yt_ai_summarize{vid}` → `{text}`
#[tauri::command(rename_all = "snake_case")]
pub async fn yt_ai_summarize(state: State<'_, AppState>, vid: String) -> Result<Value, Value> {
    let core = state.core.clone();
    run(move || domain::account::ai_summarize(&core, &vid)).await
}

// ---------------------------------------------------------------------------
// E · 历史与收藏（6）
// ---------------------------------------------------------------------------

/// #20 `yt_history_add{vid, watched_s, dur?}` → `{}`
#[tauri::command(rename_all = "snake_case")]
pub async fn yt_history_add(
    state: State<'_, AppState>,
    vid: String,
    watched_s: f64,
    dur: Option<f64>,
) -> Result<Value, Value> {
    let core = state.core.clone();
    run(move || domain::history::add(&core, &vid, watched_s, dur)).await
}

/// #21 `yt_history_list{offset?, limit?}` → `{total, items}`
#[tauri::command(rename_all = "snake_case")]
pub async fn yt_history_list(
    state: State<'_, AppState>,
    offset: Option<f64>,
    limit: Option<f64>,
) -> Result<Value, Value> {
    let core = state.core.clone();
    let off = as_i64_opt(offset, 0);
    let lim = as_i64_opt(limit, 0);
    run(move || Ok(domain::history::list(&core, off, lim))).await
}

/// #22 `yt_history_clear{scope?}` → `{}`（`scope` = "youtube" | "bili" | "douyin" 只清该平台；"" / 缺省清全部）
#[tauri::command(rename_all = "snake_case")]
pub async fn yt_history_clear(state: State<'_, AppState>, scope: Option<String>) -> Result<Value, Value> {
    let core = state.core.clone();
    run(move || domain::history::clear(&core, scope.as_deref())).await
}

/// #23 `yt_fav_add{vid}` → `{added: true}`
#[tauri::command(rename_all = "snake_case")]
pub async fn yt_fav_add(state: State<'_, AppState>, vid: String) -> Result<Value, Value> {
    let core = state.core.clone();
    run(move || domain::favorites::add(&core, &vid)).await
}

/// #24 `yt_fav_remove{vid}` → `{removed}`
#[tauri::command(rename_all = "snake_case")]
pub async fn yt_fav_remove(state: State<'_, AppState>, vid: String) -> Result<Value, Value> {
    let core = state.core.clone();
    run(move || domain::favorites::remove(&core, &vid)).await
}

/// #25 `yt_fav_list{offset?, limit?}` → `{total, items}`
#[tauri::command(rename_all = "snake_case")]
pub async fn yt_fav_list(
    state: State<'_, AppState>,
    offset: Option<f64>,
    limit: Option<f64>,
) -> Result<Value, Value> {
    let core = state.core.clone();
    let off = as_i64_opt(offset, 0);
    let lim = as_i64_opt(limit, 0);
    run(move || Ok(domain::favorites::list(&core, off, lim))).await
}

// ---------------------------------------------------------------------------
// F · 增强层与图标（2）
// ---------------------------------------------------------------------------

/// #26 `yt_enhance_get{vid, need?}` → `{sb, da}`（**永不报错**）
#[tauri::command(rename_all = "snake_case")]
pub async fn yt_enhance_get(
    state: State<'_, AppState>,
    vid: String,
    need: Option<Vec<String>>,
) -> Result<Value, Value> {
    let core = state.core.clone();
    run(move || Ok(domain::enhance::get(&core, &vid, need))).await
}

/// #27 `yt_set_app_icon{id}` → `{ok, applied}`
#[tauri::command(rename_all = "snake_case")]
pub async fn yt_set_app_icon(state: State<'_, AppState>, id: String) -> Result<Value, Value> {
    let core = state.core.clone();
    run(move || Ok(domain::settings::set_app_icon(&core, &id))).await
}

// ---------------------------------------------------------------------------
// G · 账号（8）
// ---------------------------------------------------------------------------

/// #28 `yt_auth_status{}` → `{logged_in, account|null}`（纯本地）
#[tauri::command(rename_all = "snake_case")]
pub async fn yt_auth_status(state: State<'_, AppState>) -> Result<Value, Value> {
    let core = state.core.clone();
    run(move || Ok(domain::account::auth_status(&core))).await
}

/// #29 `yt_auth_login_start{}` → `{user_code, verification_url, expires_in, interval}`
#[tauri::command(rename_all = "snake_case")]
pub async fn yt_auth_login_start(state: State<'_, AppState>) -> Result<Value, Value> {
    let core = state.core.clone();
    run(move || domain::account::login_start(&core)).await
}

/// #30 `yt_auth_login_poll{device_code}` → `{state, account?}`
#[tauri::command(rename_all = "snake_case")]
pub async fn yt_auth_login_poll(
    state: State<'_, AppState>,
    device_code: Option<String>,
) -> Result<Value, Value> {
    let core = state.core.clone();
    let code = device_code.unwrap_or_default();
    run(move || domain::account::login_poll(&core, &code)).await
}

/// #31 `yt_auth_cancel{}` → `{}`
#[tauri::command(rename_all = "snake_case")]
pub async fn yt_auth_cancel(state: State<'_, AppState>) -> Result<Value, Value> {
    let core = state.core.clone();
    run(move || domain::account::cancel(&core)).await
}

/// #32 `yt_auth_logout{}` → `{}`
#[tauri::command(rename_all = "snake_case")]
pub async fn yt_auth_logout(state: State<'_, AppState>) -> Result<Value, Value> {
    let core = state.core.clone();
    run(move || domain::account::logout(&core)).await
}

/// #33 `yt_account_import_subs{limit?}` → `{total, added, skipped}`
#[tauri::command(rename_all = "snake_case")]
pub async fn yt_account_import_subs(state: State<'_, AppState>, limit: Option<f64>) -> Result<Value, Value> {
    let core = state.core.clone();
    let lim = as_i64_opt(limit, 200).clamp(1, 200);
    run(move || domain::account::account_import_subs(&core, lim)).await
}

/// #34 `yt_account_set_like{vid, liked}` → `{liked}`
#[tauri::command(rename_all = "snake_case")]
pub async fn yt_account_set_like(state: State<'_, AppState>, vid: String, liked: bool) -> Result<Value, Value> {
    let core = state.core.clone();
    run(move || domain::account::account_set_like(&core, &vid, liked)).await
}

/// #35 `yt_account_add_watch_later{vid}` → `{added: true}`
#[tauri::command(rename_all = "snake_case")]
pub async fn yt_account_add_watch_later(state: State<'_, AppState>, vid: String) -> Result<Value, Value> {
    let core = state.core.clone();
    run(move || domain::account::account_add_watch_later(&core, &vid)).await
}

// ---------------------------------------------------------------------------
// H · 评论（2）
// ---------------------------------------------------------------------------

/// #36 `yt_comments_list{vid, cursor?, sort?}` → `{items, cursor, total?}`
#[tauri::command(rename_all = "snake_case")]
pub async fn yt_comments_list(
    state: State<'_, AppState>,
    vid: String,
    cursor: Option<String>,
    sort: Option<String>,
) -> Result<Value, Value> {
    let core = state.core.clone();
    run(move || domain::comments::list(&core, &vid, cursor.as_deref(), sort.as_deref())).await
}

/// #37 `yt_comments_replies{vid, cid, cursor?}` → `{items, cursor}`
#[tauri::command(rename_all = "snake_case")]
pub async fn yt_comments_replies(
    state: State<'_, AppState>,
    vid: String,
    cid: String,
    cursor: Option<String>,
) -> Result<Value, Value> {
    let core = state.core.clone();
    run(move || domain::comments::replies(&core, &vid, &cid, cursor.as_deref())).await
}

// ---------------------------------------------------------------------------
// I · 内容发现（7 · InnerTube 直连：首页 / 搜索 / 详情 / 频道 / 字幕 / 倍速 / 画质）
// ---------------------------------------------------------------------------

/// #39 `yt_home_feed{cursor?}` → `{items, cursor, source}`（登录 = TVHTML5 账号个性化推荐；匿名 = 主题墙）
#[tauri::command(rename_all = "snake_case")]
pub async fn yt_home_feed(state: State<'_, AppState>, cursor: Option<String>) -> Result<Value, Value> {
    let core = state.core.clone();
    run(move || domain::feed::home_feed(&core, cursor.as_deref())).await
}

/// #46 `yt_subs_feed{cursor?, params?}` → `{items, cursor, channels}`（账号订阅动态 FEsubscriptions）
#[tauri::command(rename_all = "snake_case")]
pub async fn yt_subs_feed(
    state: State<'_, AppState>,
    cursor: Option<String>,
    params: Option<String>,
) -> Result<Value, Value> {
    let core = state.core.clone();
    run(move || domain::feed::subs_feed(&core, cursor.as_deref(), params.as_deref())).await
}

/// #40 `yt_search_page{q, sort?, upload?, kind?, cursor?}` → `{items, cursor}`
#[tauri::command(rename_all = "snake_case")]
pub async fn yt_search_page(
    state: State<'_, AppState>,
    q: String,
    sort: Option<String>,
    upload: Option<String>,
    kind: Option<String>,
    cursor: Option<String>,
) -> Result<Value, Value> {
    let core = state.core.clone();
    run(move || {
        domain::feed::search_page(
            &domain::effective_proxy(&core),
            &q,
            sort.as_deref(),
            upload.as_deref(),
            kind.as_deref(),
            cursor.as_deref(),
        )
    })
    .await
}

/// #41 `yt_watch_detail{vid}` → watch 页详情（标题 / 频道 / 简介 / 点赞 / 相关推荐 / 画质档 / 字幕轨）
#[tauri::command(rename_all = "snake_case")]
pub async fn yt_watch_detail(state: State<'_, AppState>, vid: String) -> Result<Value, Value> {
    let core = state.core.clone();
    run(move || {
        let t = vid.trim();
        // v1.7：B 站 / 抖音详情按 vid 前缀分派（出参同形 WatchDetail + source/web_url 等）
        if domain::bili::is_bili_vid(t) {
            return domain::bili::detail(&*core, t);
        }
        if domain::douyin::is_dy_vid(t) {
            return domain::douyin::detail(&*core, t);
        }
        let proxy = domain::effective_proxy(&core);
        let tok = domain::account::try_token(&core).map(|(t, _)| t);
        domain::feed::watch_detail(&proxy, &vid, tok.as_deref())
    })
    .await
}

/// #42 `yt_channel_page{cid, cursor?}` → 频道页（头部 + 视频网格）
#[tauri::command(rename_all = "snake_case")]
pub async fn yt_channel_page(
    state: State<'_, AppState>,
    cid: String,
    cursor: Option<String>,
) -> Result<Value, Value> {
    let core = state.core.clone();
    run(move || {
        let proxy = domain::effective_proxy(&core);
        let tok = domain::account::try_token(&core).map(|(t, _)| t);
        domain::feed::channel_page(&proxy, &cid, cursor.as_deref(), tok.as_deref())
    })
    .await
}

/// #43 `yt_captions{vid, lang?, translate?}` → `{lang, cues:[{t,d,text}], translated}`（timedtext json3，毫秒）
#[tauri::command(rename_all = "snake_case")]
pub async fn yt_captions(
    state: State<'_, AppState>,
    vid: String,
    lang: Option<String>,
    translate: Option<bool>,
) -> Result<Value, Value> {
    let core = state.core.clone();
    let tr = translate.unwrap_or(false);
    run(move || {
        // v1.7：B 站 / 抖音暂无字幕轨 → 正常返回空
        let t = vid.trim();
        if !domain::url::is_vid(t) && domain::url::is_any_vid(t) {
            return Ok(serde_json::json!({ "lang": "", "cues": [], "translated": false }));
        }
        domain::feed::captions(&domain::effective_proxy(&core), &vid, lang.as_deref(), tr)
    })
    .await
}

/// #44 `yt_set_speed{speed}` → `{speed}`（0.25–4.0）
#[tauri::command(rename_all = "snake_case")]
pub async fn yt_set_speed(state: State<'_, AppState>, speed: f64) -> Result<Value, Value> {
    let core = state.core.clone();
    run(move || domain::player::set_speed(&core, speed)).await
}

/// #45 `yt_set_quality{height, pos?, paused?}` → `{applied, height}`
#[tauri::command(rename_all = "snake_case")]
pub async fn yt_set_quality(
    state: State<'_, AppState>,
    height: f64,
    pos: Option<f64>,
    paused: Option<bool>,
) -> Result<Value, Value> {
    let core = state.core.clone();
    let h = if height.is_finite() { height as i64 } else { 0 };
    run(move || domain::player::set_quality(&core, h, pos, paused)).await
}

// ---------------------------------------------------------------------------
// J · 账号媒体库 / 订阅管理 / 推荐屏蔽（v1.6 · 对齐 MyDouyin 媒体库与「不感兴趣」）
// ---------------------------------------------------------------------------

/// #47 `yt_library_feed{kind, cursor?}` → `{items, cursor}`（账号稍后观看 VLWL / 赞过的视频 VLLL / 观看记录 FEhistory）
#[tauri::command(rename_all = "snake_case")]
pub async fn yt_library_feed(
    state: State<'_, AppState>,
    kind: String,
    cursor: Option<String>,
) -> Result<Value, Value> {
    let core = state.core.clone();
    run(move || domain::feed::library_feed(&core, &kind, cursor.as_deref())).await
}

/// #48 `yt_account_remove_watch_later{vid}` → `{removed: true}`（browse/edit_playlist WL ACTION_REMOVE_VIDEO_BY_VIDEO_ID）
#[tauri::command(rename_all = "snake_case")]
pub async fn yt_account_remove_watch_later(state: State<'_, AppState>, vid: String) -> Result<Value, Value> {
    let core = state.core.clone();
    run(move || domain::account::account_remove_watch_later(&core, &vid)).await
}

/// #49 `yt_set_subscribed{cid, subscribed}` → `{subscribed}`（subscription/subscribe | unsubscribe）
#[tauri::command(rename_all = "snake_case")]
pub async fn yt_set_subscribed(
    state: State<'_, AppState>,
    cid: String,
    subscribed: bool,
) -> Result<Value, Value> {
    let core = state.core.clone();
    run(move || domain::account::set_subscribed(&core, &cid, subscribed)).await
}

/// #50 `yt_hide_video{vid, hide}` → `{hidden: string[]}`（本地屏蔽，首页/订阅动态不再出现）
#[tauri::command(rename_all = "snake_case")]
pub async fn yt_hide_video(state: State<'_, AppState>, vid: String, hide: bool) -> Result<Value, Value> {
    let core = state.core.clone();
    run(move || domain::feed::hide_video(&core, &vid, hide)).await
}

/// #51 `yt_hide_channel{cid, name?, hide}` → `{channels: {id,name}[]}`（本地屏蔽整个频道）
#[tauri::command(rename_all = "snake_case")]
pub async fn yt_hide_channel(
    state: State<'_, AppState>,
    cid: String,
    name: Option<String>,
    hide: bool,
) -> Result<Value, Value> {
    let core = state.core.clone();
    run(move || domain::feed::hide_channel(&core, &cid, name.as_deref(), hide)).await
}

// ---------------------------------------------------------------------------
// K · 哔哩哔哩 / 抖音（v1.7 · 对齐 MyDouyin 的 B 站 / 抖音匿名接口）
// ---------------------------------------------------------------------------

/// #52 `yt_resolve_link{text}` → `{kind, id, url}`（分享文案 / 短链 / B 站 av 号 → 规范可播链接）
#[tauri::command(rename_all = "snake_case")]
pub async fn yt_resolve_link(state: State<'_, AppState>, text: String) -> Result<Value, Value> {
    let core = state.core.clone();
    run(move || domain::share::resolve_link(&*core, &text)).await
}

/// #53 `yt_bili_feed{fresh_idx?}` → `{items, next_fresh_idx}`（B 站匿名首页推荐流）
#[tauri::command(rename_all = "snake_case")]
pub async fn yt_bili_feed(state: State<'_, AppState>, fresh_idx: Option<f64>) -> Result<Value, Value> {
    let core = state.core.clone();
    let idx = as_i64_opt(fresh_idx, 1);
    run(move || domain::bili::recommend(&*core, idx)).await
}

/// #54 `yt_bili_popular{page?}` → `{items, has_more, page}`（B 站热门）
#[tauri::command(rename_all = "snake_case")]
pub async fn yt_bili_popular(state: State<'_, AppState>, page: Option<f64>) -> Result<Value, Value> {
    let core = state.core.clone();
    let p = as_i64_opt(page, 1);
    run(move || domain::bili::popular(&*core, p)).await
}

/// #55 `yt_bili_ranking{rid?}` → `{items}`（B 站排行；rid=0 全站，1 动画 …）
#[tauri::command(rename_all = "snake_case")]
pub async fn yt_bili_ranking(state: State<'_, AppState>, rid: Option<f64>) -> Result<Value, Value> {
    let core = state.core.clone();
    let r = as_i64_opt(rid, 0);
    run(move || domain::bili::ranking(&*core, r)).await
}

/// #56 `yt_bili_search{keyword, page?, order?}` → `{items, has_more, page}`（B 站搜索）
#[tauri::command(rename_all = "snake_case")]
pub async fn yt_bili_search(
    state: State<'_, AppState>,
    keyword: String,
    page: Option<f64>,
    order: Option<String>,
) -> Result<Value, Value> {
    let core = state.core.clone();
    let p = as_i64_opt(page, 1);
    run(move || domain::bili::search(&*core, &keyword, p, order.as_deref().unwrap_or(""))).await
}

/// #57 `yt_bili_suggest{keyword}` → `{items: string[]}`（B 站搜索建议）
#[tauri::command(rename_all = "snake_case")]
pub async fn yt_bili_suggest(state: State<'_, AppState>, keyword: String) -> Result<Value, Value> {
    let core = state.core.clone();
    run(move || domain::bili::suggest(&*core, &keyword)).await
}

/// #58 `yt_dy_feed{refresh_index?}` → `{items, next_refresh_index}`（抖音匿名推荐流）
#[tauri::command(rename_all = "snake_case")]
pub async fn yt_dy_feed(state: State<'_, AppState>, refresh_index: Option<f64>) -> Result<Value, Value> {
    let core = state.core.clone();
    let idx = as_i64_opt(refresh_index, 1);
    run(move || domain::douyin::feed(&*core, idx)).await
}

/// #59 `yt_dy_related{aweme_id}` → `{items}`（抖音相关推荐；`aweme_id` 可带 `dy:` 前缀）
#[tauri::command(rename_all = "snake_case")]
pub async fn yt_dy_related(state: State<'_, AppState>, aweme_id: String) -> Result<Value, Value> {
    let core = state.core.clone();
    run(move || domain::douyin::related(&*core, &aweme_id)).await
}

/// #60 `yt_dy_hot{}` → `{items}`（抖音热榜）
#[tauri::command(rename_all = "snake_case")]
pub async fn yt_dy_hot(state: State<'_, AppState>) -> Result<Value, Value> {
    let core = state.core.clone();
    run(move || domain::douyin::hot(&*core)).await
}

/// #61 `yt_dy_suggest{keyword}` → `{items: string[]}`（抖音搜索建议）
#[tauri::command(rename_all = "snake_case")]
pub async fn yt_dy_suggest(state: State<'_, AppState>, keyword: String) -> Result<Value, Value> {
    let core = state.core.clone();
    run(move || domain::douyin::suggest(&*core, &keyword)).await
}

// ---------------------------------------------------------------------------
// L · B 站 / 抖音 账号（v1.8 · P4 · 20 条：扫码 / 内置登录窗 / Cookie / 关注 · 收藏 · 稍后看 · 历史）
// ---------------------------------------------------------------------------

/// #62 `yt_bili_auth_status{}` → `{logged_in, account}`（纯本地读盘 `bili-cookies.json`）
#[tauri::command(rename_all = "snake_case")]
pub async fn yt_bili_auth_status(state: State<'_, AppState>) -> Result<Value, Value> {
    let core = state.core.clone();
    run(move || Ok(domain::bili::auth_status(&*core))).await
}

/// #63 `yt_bili_qr_generate{}` → `{qrcode_key, url, size, cells}`（`cells` = 二维码模块矩阵行，'1'/'0'）
#[tauri::command(rename_all = "snake_case")]
pub async fn yt_bili_qr_generate(state: State<'_, AppState>) -> Result<Value, Value> {
    let core = state.core.clone();
    run(move || domain::bili::qr_generate(&*core)).await
}

/// #64 `yt_bili_qr_poll{qrcode_key}` → `{state, message, account?}`（waiting / scanned / confirmed / expired）
#[tauri::command(rename_all = "snake_case")]
pub async fn yt_bili_qr_poll(state: State<'_, AppState>, qrcode_key: String) -> Result<Value, Value> {
    let core = state.core.clone();
    run(move || domain::bili::qr_poll(&*core, &qrcode_key)).await
}

/// #65 `yt_bili_cookie_login{cookie}` → `{logged_in, account}`（粘贴 Cookie；必须含 SESSDATA + bili_jct）
#[tauri::command(rename_all = "snake_case")]
pub async fn yt_bili_cookie_login(state: State<'_, AppState>, cookie: String) -> Result<Value, Value> {
    let core = state.core.clone();
    run(move || domain::bili::cookie_login(&*core, &cookie)).await
}

/// #66 `yt_bili_logout{}` → `{logged_in:false, account:null}`（删本地凭据文件）
#[tauri::command(rename_all = "snake_case")]
pub async fn yt_bili_logout(state: State<'_, AppState>) -> Result<Value, Value> {
    let core = state.core.clone();
    run(move || Ok(domain::bili::logout(&*core))).await
}

/// #67 `yt_bili_followings{pn?}` → `{items, total, has_more, page}`
#[tauri::command(rename_all = "snake_case")]
pub async fn yt_bili_followings(state: State<'_, AppState>, pn: Option<f64>) -> Result<Value, Value> {
    let core = state.core.clone();
    let p = as_i64_opt(pn, 1);
    run(move || domain::bili::followings(&*core, p)).await
}

/// #68 `yt_bili_fav_folders{}` → `{items:[{id,name,count}]}`
#[tauri::command(rename_all = "snake_case")]
pub async fn yt_bili_fav_folders(state: State<'_, AppState>) -> Result<Value, Value> {
    let core = state.core.clone();
    run(move || domain::bili::fav_folders(&*core)).await
}

/// #69 `yt_bili_fav_videos{media_id, page?}` → `{items, has_more, page}`
#[tauri::command(rename_all = "snake_case")]
pub async fn yt_bili_fav_videos(
    state: State<'_, AppState>,
    media_id: Option<f64>,
    page: Option<f64>,
) -> Result<Value, Value> {
    let core = state.core.clone();
    let id = as_i64_opt(media_id, 0);
    let p = as_i64_opt(page, 1);
    run(move || domain::bili::fav_videos(&*core, id, p)).await
}

/// #70 `yt_bili_watch_later{}` → `{items}`（稍后观看，带 `progress`）
#[tauri::command(rename_all = "snake_case")]
pub async fn yt_bili_watch_later(state: State<'_, AppState>) -> Result<Value, Value> {
    let core = state.core.clone();
    run(move || domain::bili::watch_later(&*core)).await
}

/// #71 `yt_bili_history{max?, view_at?}` → `{items, has_more, cursor:{max, view_at}}`
#[tauri::command(rename_all = "snake_case")]
pub async fn yt_bili_history(
    state: State<'_, AppState>,
    max: Option<f64>,
    view_at: Option<f64>,
) -> Result<Value, Value> {
    let core = state.core.clone();
    let m = as_i64_opt(max, 0);
    let va = as_i64_opt(view_at, 0);
    run(move || domain::bili::history(&*core, m, va)).await
}

/// #72 `yt_bili_user_videos{mid, page?}` → `{items, has_more, page}`（UP 主空间投稿 · 关注频道点进去）
#[tauri::command(rename_all = "snake_case")]
pub async fn yt_bili_user_videos(
    state: State<'_, AppState>,
    mid: Option<f64>,
    page: Option<f64>,
) -> Result<Value, Value> {
    let core = state.core.clone();
    let m = as_i64_opt(mid, 0);
    let p = as_i64_opt(page, 1);
    run(move || domain::bili::user_videos(&*core, m, p)).await
}

/// #73 `yt_dy_auth_status{}` → `{logged_in, account}`（纯本地读盘 `douyin-cookies.json`）
#[tauri::command(rename_all = "snake_case")]
pub async fn yt_dy_auth_status(state: State<'_, AppState>) -> Result<Value, Value> {
    let core = state.core.clone();
    run(move || Ok(domain::douyin::auth_status(&*core))).await
}

/// #74 `yt_dy_web_login_start{}` → `{opened:true}`（打开内置登录窗加载 douyin.com；登录后轮询自动取 cookie 并关窗）
#[tauri::command(rename_all = "snake_case")]
pub async fn yt_dy_web_login_start(state: State<'_, AppState>) -> Result<Value, Value> {
    let app = state.core.app.clone();
    let res = (|| -> Result<Value, AppError> {
        if let Some(w) = app.get_webview_window("dy-login") {
            let _ = w.set_focus();
            return Ok(serde_json::json!({ "opened": true }));
        }
        let url: tauri::Url = "https://www.douyin.com/"
            .parse()
            .map_err(|_| AppError::with_detail(codes::URL_INVALID, "bad douyin login url"))?;
        tauri::WebviewWindowBuilder::new(&app, "dy-login", tauri::WebviewUrl::External(url))
            .title("抖音登录（登录成功自动关闭）")
            .inner_size(480.0, 820.0)
            .center()
            .build()
            .map_err(|e| AppError::with_detail(codes::NETWORK, format!("login window: {e}")))?;
        Ok(serde_json::json!({ "opened": true }))
    })();
    Ok(match res {
        Ok(v) => error::ok(v),
        Err(e) => e.to_value(),
    })
}

/// #75 `yt_dy_login_poll{}` → `{state, message, account?}`（waiting / confirmed / closed）
#[tauri::command(rename_all = "snake_case")]
pub async fn yt_dy_login_poll(state: State<'_, AppState>) -> Result<Value, Value> {
    let core = state.core.clone();
    let app = core.app.clone();
    let Some(win) = app.get_webview_window("dy-login") else {
        return Ok(error::ok(serde_json::json!({ "state": "closed", "message": "登录窗口已关闭" })));
    };
    let cookies = win.cookies().unwrap_or_default();
    let mut pairs: Vec<(String, String)> = Vec::new();
    for c in cookies {
        let dom = c.domain().unwrap_or("").to_ascii_lowercase();
        if !dom.contains("douyin.com") {
            continue;
        }
        let name = c.name().to_string();
        let val = c.value().to_string();
        if name.is_empty() || val.is_empty() {
            continue;
        }
        if pairs.iter().any(|(k, _)| *k == name) {
            continue;
        }
        pairs.push((name, val));
    }
    let has_session = pairs.iter().any(|(k, _)| k == "sessionid" || k == "sessionid_ss");
    if !has_session {
        return Ok(error::ok(serde_json::json!({ "state": "waiting", "message": "请在弹出的窗口中登录抖音" })));
    }
    let joined = domain::plat_auth::join_pairs(&pairs);
    let res = tauri::async_runtime::spawn_blocking(move || domain::douyin::cookie_login(&*core, &joined)).await;
    match res {
        Ok(Ok(v)) => {
            let _ = win.close();
            Ok(error::ok(serde_json::json!({
                "state": "confirmed",
                "message": "登录成功",
                "account": v.get("account").cloned().unwrap_or(Value::Null),
            })))
        }
        Ok(Err(e)) if e.code == codes::AUTH_REQUIRED || e.code == codes::AUTH_FAILED => {
            Ok(error::ok(serde_json::json!({ "state": "waiting", "message": "正在确认登录状态…" })))
        }
        Ok(Err(e)) => Ok(e.to_value()),
        Err(e) => Ok(AppError::with_detail(codes::YTDLP_FAIL_UNKNOWN, format!("task join error: {e}")).to_value()),
    }
}

/// #76 `yt_dy_cookie_login{cookie}` → `{logged_in, account}`（粘贴 Cookie；必须含 sessionid）
#[tauri::command(rename_all = "snake_case")]
pub async fn yt_dy_cookie_login(state: State<'_, AppState>, cookie: String) -> Result<Value, Value> {
    let core = state.core.clone();
    run(move || domain::douyin::cookie_login(&*core, &cookie)).await
}

/// #77 `yt_dy_logout{}` → `{logged_in:false, account:null}`
#[tauri::command(rename_all = "snake_case")]
pub async fn yt_dy_logout(state: State<'_, AppState>) -> Result<Value, Value> {
    let core = state.core.clone();
    run(move || Ok(domain::douyin::logout(&*core))).await
}

/// #78 `yt_dy_following{offset?}` → `{items, has_more, offset}`
#[tauri::command(rename_all = "snake_case")]
pub async fn yt_dy_following(state: State<'_, AppState>, offset: Option<f64>) -> Result<Value, Value> {
    let core = state.core.clone();
    let off = as_i64_opt(offset, 0);
    run(move || domain::douyin::following(&*core, off)).await
}

/// #79 `yt_dy_collections{cursor?}` → `{items, has_more, cursor}`（收藏）
#[tauri::command(rename_all = "snake_case")]
pub async fn yt_dy_collections(state: State<'_, AppState>, cursor: Option<f64>) -> Result<Value, Value> {
    let core = state.core.clone();
    let c = as_i64_opt(cursor, 0);
    run(move || domain::douyin::collections(&*core, c)).await
}

/// #80 `yt_dy_watchlater{offset?}` → `{items, has_more, offset}`（稍后看）
#[tauri::command(rename_all = "snake_case")]
pub async fn yt_dy_watchlater(state: State<'_, AppState>, offset: Option<f64>) -> Result<Value, Value> {
    let core = state.core.clone();
    let off = as_i64_opt(offset, 0);
    run(move || domain::douyin::watch_later(&*core, off)).await
}

/// #81 `yt_dy_history{cursor?}` → `{items, has_more, cursor}`（观看历史）
#[tauri::command(rename_all = "snake_case")]
pub async fn yt_dy_history(state: State<'_, AppState>, cursor: Option<f64>) -> Result<Value, Value> {
    let core = state.core.clone();
    let c = as_i64_opt(cursor, 0);
    run(move || domain::douyin::history(&*core, c)).await
}

// ---------------------------------------------------------------------------
// M · 喜欢 / 抖音投稿 / 稍后看清空 / 下载（v1.9 · 5）
// ---------------------------------------------------------------------------

/// #82 `yt_dy_likes{max_cursor?}` → `{items, has_more, cursor}`（抖音「喜欢」列表，账号同步）
#[tauri::command(rename_all = "snake_case")]
pub async fn yt_dy_likes(state: State<'_, AppState>, max_cursor: Option<f64>) -> Result<Value, Value> {
    let core = state.core.clone();
    let c = as_i64_opt(max_cursor, 0);
    run(move || domain::douyin::likes(&*core, c)).await
}

/// #83 `yt_dy_user_videos{sec_uid, max_cursor?}` → `{items, has_more, cursor, sec_uid}`（某抖音用户公开投稿）
#[tauri::command(rename_all = "snake_case")]
pub async fn yt_dy_user_videos(
    state: State<'_, AppState>,
    sec_uid: String,
    max_cursor: Option<f64>,
) -> Result<Value, Value> {
    let core = state.core.clone();
    let c = as_i64_opt(max_cursor, 0);
    run(move || domain::douyin::user_videos(&*core, &sec_uid, c)).await
}

/// #84 `yt_plat_watchlater_clear{platform}` → `{cleared}`（B 站 / 抖音账号稍后看全部清理）
#[tauri::command(rename_all = "snake_case")]
pub async fn yt_plat_watchlater_clear(state: State<'_, AppState>, platform: String) -> Result<Value, Value> {
    let core = state.core.clone();
    run(move || match platform.trim() {
        "bili" => domain::bili::clear_watch_later(&*core),
        "douyin" => domain::douyin::clear_watch_later(&*core),
        other => Err(AppError::with_detail(
            codes::URL_INVALID,
            format!("platform must be bili / douyin (got {other})"),
        )),
    })
    .await
}

/// #85 `yt_download_start{vid, platform?}` → `{id, status, title, platform, dir}`（后台下载到 `<data_root>/downloads/`）
#[tauri::command(rename_all = "snake_case")]
pub async fn yt_download_start(
    state: State<'_, AppState>,
    vid: String,
    platform: Option<String>,
) -> Result<Value, Value> {
    let core = state.core.clone();
    run(move || domain::download::start(&core, &vid, platform.as_deref())).await
}

/// #86 `yt_download_list{}` → `{dir, items: [{id, vid, platform, title, status, percent, speed, file, error}]}`
#[tauri::command(rename_all = "snake_case")]
pub async fn yt_download_list(state: State<'_, AppState>) -> Result<Value, Value> {
    let core = state.core.clone();
    run(move || Ok(domain::download::list(&core))).await
}
