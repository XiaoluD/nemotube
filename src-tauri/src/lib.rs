//! NemoTube 后端（Tauri 2 + Rust + `nemo-kernel`(libmpv) + yt-dlp 子进程）。
//!
//! - 37 条 `yt_*` 命令（`commands.rs`，IPC.md §2 逐一对应）；7 个 `yt-*` 域事件由 `bridge.rs` / domain 发出；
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
mod state;
mod store;

use commands::*;
use state::AppState;
use tauri::Manager;

pub fn run() {
    tauri::Builder::default()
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
            // B · URL 与播放（7）
            yt_parse_url,
            yt_play,
            yt_play_from_clipboard,
            yt_stop,
            yt_set_paused,
            yt_seek,
            yt_set_volume,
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
            yt_comments_replies
        ])
        .run(tauri::generate_context!())
        .expect("error while running NemoTube");
}
