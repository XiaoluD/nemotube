//! NemoTube 后端（Tauri 2 + Rust + `nemo-kernel`(libmpv) + yt-dlp 子进程）。
//!
//! - 86 条 `yt_*` 命令（`commands.rs`，IPC.md §2 逐一对应）；7 个 `yt-*` 域事件由 `bridge.rs` / domain 发出；
//! - `setup`：`AppState::init`（建 data_root、加载/补建 4 个 JSON、尝试起 libmpv、起内核事件桥线程）→ `manage`；
//! - 内核桥事件 `kernel:*` 只在 `bridge.rs` 内部消费，前端永不订阅。

// `#[macro_use]` 必须在其它 mod 之前：`logline!` 宏（tee：stderr + `<data_root>/logs/app.log`）
// 供 bridge / state / domain 等模块直接使用。
#[macro_use]
mod log;
mod bridge;
mod commands;
mod domain;
mod error;
mod model;
mod platform;
mod state;
mod store;

use commands::*;
use state::AppState;
use tauri::Manager;

/// 从 Finder 启动时 PATH 只有 `/usr/bin:/bin:/usr/sbin:/sbin`：
/// - mpv 的 `ytdl_hook.lua` 靠 PATH 找 `yt-dlp`，找不到就报 `youtube-dl failed: not found`（播放全挂）；
/// - 这里把包管理器常见路径补到本进程 PATH 头部，libmpv 与所有子进程都继承这份环境。
fn ensure_tool_path() {
    let cur = std::env::var_os("PATH").unwrap_or_default();
    let mut extra: Vec<std::path::PathBuf> = Vec::new();
    #[cfg(target_os = "windows")]
    {
        // Windows 安装包把 yt-dlp.exe 放在 exe 同目录：补进 PATH，mpv 的 ytdl_hook
        // 与 `probe::find_ytdlp` 才找得到它（安装目录默认不在 PATH 上）。
        if let Ok(exe) = std::env::current_exe() {
            if let Some(dir) = exe.parent() {
                extra.push(dir.to_path_buf());
            }
        }
    }
    #[cfg(not(target_os = "windows"))]
    {
        extra.push(std::path::PathBuf::from("/opt/homebrew/bin"));
        extra.push(std::path::PathBuf::from("/usr/local/bin"));
        if let Some(home) = std::env::var_os("HOME") {
            extra.push(std::path::PathBuf::from(&home).join(".local").join("bin"));
        }
    }
    let existing: Vec<std::path::PathBuf> = std::env::split_paths(&cur).collect();
    let mut head: Vec<std::path::PathBuf> = extra
        .into_iter()
        .filter(|d| !existing.iter().any(|e| e == d) && d.is_dir())
        .collect();
    if head.is_empty() {
        return;
    }
    head.extend(existing);
    if let Ok(joined) = std::env::join_paths(&head) {
        std::env::set_var("PATH", joined);
    }
}

/// `ntimg://localhost/...` 缩略图 / 头像缓存协议（`domain::imgcache`）：200 + 图片字节 / 404。
fn ntimg_response(app: &tauri::AppHandle, path: &str) -> tauri::http::Response<Vec<u8>> {
    let got = app
        .try_state::<AppState>()
        .and_then(|st| domain::imgcache::handle(&st.core, path));
    match got {
        Some((bytes, mime)) => tauri::http::Response::builder()
            .status(200)
            .header("Content-Type", mime)
            .header("Cache-Control", "public, max-age=604800")
            .header("Access-Control-Allow-Origin", "*")
            .body(bytes)
            .unwrap_or_else(|_| tauri::http::Response::new(Vec::new())),
        None => tauri::http::Response::builder()
            .status(404)
            .header("Access-Control-Allow-Origin", "*")
            .body(Vec::new())
            .unwrap_or_else(|_| tauri::http::Response::new(Vec::new())),
    }
}

pub fn run() {
    ensure_tool_path();
    tauri::Builder::default()
        // 缩略图 / 头像：自定义协议走 Rust curl + 磁盘缓存（webview 直连不走 tube.proxy 会裂图）
        .register_asynchronous_uri_scheme_protocol("ntimg", |ctx, request, responder| {
            let app = ctx.app_handle().clone();
            let path = request.uri().path().to_string();
            std::thread::spawn(move || {
                responder.respond(ntimg_response(&app, &path));
            });
        })
        .setup(|app| {
            let state = AppState::init(app.handle().clone());
            app.manage(state);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            // A · 探活与设置（4）
            yt_probe,
            yt_kernel_info,
            yt_settings_get,
            yt_settings_set,
            // B · URL 与播放（8，含 M1.5 画面几何）
            yt_parse_url,
            yt_play,
            yt_play_from_clipboard,
            yt_stop,
            yt_set_paused,
            yt_seek,
            yt_set_volume,
            yt_player_geometry,
            // C · 订阅库（5）
            yt_add_source,
            yt_refresh_source,
            yt_remove_source,
            yt_rename_source,
            yt_list_videos,
            // D · 搜索 / 字幕 / 摘要（3）
            yt_search,
            yt_fetch_subs,
            yt_ai_summarize,
            // E · 历史与收藏（6）
            yt_history_add,
            yt_history_list,
            yt_history_clear,
            yt_fav_add,
            yt_fav_remove,
            yt_fav_list,
            // F · 增强层与图标（2）
            yt_enhance_get,
            yt_set_app_icon,
            // G · 账号（8）
            yt_auth_status,
            yt_auth_login_start,
            yt_auth_login_poll,
            yt_auth_cancel,
            yt_auth_logout,
            yt_account_import_subs,
            yt_account_set_like,
            yt_account_add_watch_later,
            // H · 评论（2）
            yt_comments_list,
            yt_comments_replies,
            // I · 内容发现（7）
            yt_home_feed,
            yt_subs_feed,
            yt_search_page,
            yt_watch_detail,
            yt_channel_page,
            yt_captions,
            yt_set_speed,
            yt_set_quality,
            // J · 账号媒体库 / 订阅管理 / 推荐屏蔽（v1.6）
            yt_library_feed,
            yt_account_remove_watch_later,
            yt_set_subscribed,
            yt_hide_video,
            yt_hide_channel,
            // K · 哔哩哔哩 / 抖音（v1.7 · 10）
            yt_resolve_link,
            yt_bili_feed,
            yt_bili_popular,
            yt_bili_ranking,
            yt_bili_search,
            yt_bili_suggest,
            yt_dy_feed,
            yt_dy_related,
            yt_dy_hot,
            yt_dy_suggest,
            // L · B 站 / 抖音 账号（v1.8 · P4 · 20）
            yt_bili_auth_status,
            yt_bili_qr_generate,
            yt_bili_qr_poll,
            yt_bili_cookie_login,
            yt_bili_logout,
            yt_bili_followings,
            yt_bili_fav_folders,
            yt_bili_fav_videos,
            yt_bili_watch_later,
            yt_bili_history,
            yt_bili_user_videos,
            yt_dy_auth_status,
            yt_dy_web_login_start,
            yt_dy_login_poll,
            yt_dy_cookie_login,
            yt_dy_logout,
            yt_dy_following,
            yt_dy_collections,
            yt_dy_watchlater,
            yt_dy_history,
            // M · 喜欢 / 抖音投稿 / 稍后看清空 / 下载（v1.9 · 5）
            yt_dy_likes,
            yt_dy_user_videos,
            yt_plat_watchlater_clear,
            yt_download_start,
            yt_download_list
        ])
        .run(tauri::generate_context!())
        .expect("error while running NemoTube");
}
