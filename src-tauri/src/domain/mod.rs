//! 域层：`docs/IPC.md` 37 条命令的纯实现（不依赖 Tauri 命令宏，便于单测）。
//!
//! | 域 | 模块 | 命令 |
//! |---|---|---|
//! | A 探活与设置 | `probe` / `settings` | `yt_probe` `yt_kernel_info` `yt_settings_get` `yt_settings_set`（+ `yt_set_app_icon` 在 `settings`） |
//! | B URL 与播放 | `url` / `player` | `yt_parse_url` `yt_play` `yt_play_from_clipboard` `yt_stop` `yt_set_paused` `yt_seek` `yt_set_volume` |
//! | C 订阅库 | `library` | `yt_add_source` `yt_refresh_source` `yt_remove_source` `yt_rename_source` `yt_list_videos` |
//! | D 搜索 / 字幕 / 摘要 | `search` / `account` | `yt_search` `yt_fetch_subs` `yt_ai_summarize` |
//! | E 历史与收藏 | `history` / `favorites` | `yt_history_add` `yt_history_list` `yt_history_clear` `yt_fav_add` `yt_fav_remove` `yt_fav_list` |
//! | F 增强层与图标 | `enhance` / `settings` | `yt_enhance_get` `yt_set_app_icon` |
//! | G 账号 | `account` | `yt_auth_status` `yt_auth_login_start` `yt_auth_login_poll` `yt_auth_cancel` `yt_auth_logout` `yt_account_import_subs` `yt_account_set_like` `yt_account_add_watch_later` |
//! | H 评论 | `comments` | `yt_comments_list` `yt_comments_replies` |
//! | K 哔哩哔哩 / 抖音 | `bili` / `douyin` | v1.7 新增（见 `docs/IPC.md` K 节） |

pub mod abogus;
pub mod account;
pub mod b64;
pub mod bili;
pub mod comments;
pub mod douyin;
pub mod download;
pub mod engine;
pub mod enhance;
pub mod feed;
pub mod favorites;
pub mod history;
pub mod imgcache;
pub mod keychain;
pub mod library;
pub mod plat_auth;
pub mod player;
pub mod probe;
pub mod qr;
pub mod search;
pub mod settings;
pub mod share;
pub mod sysproxy;
pub mod url;
pub mod wbi;
pub mod ytapi;
pub mod ytdlp;

/// 当前生效的 YouTube 出网代理（`tube.proxy` 为空 → 系统代理；`scutil` 解析）。
pub fn effective_proxy(core: &crate::state::Core) -> String {
    let snap = core.settings_snapshot();
    sysproxy::effective_proxy(&settings::tube_str(&snap, "proxy"))
}

/// B 站 / 抖音客户端只依赖「数据目录 + 代理」，抽出 trait 便于单测（含真网 ignored 测试）构造环境。
pub trait NetEnv {
    fn data_root(&self) -> &std::path::Path;
    fn net_proxy(&self) -> String;
}

impl NetEnv for crate::state::Core {
    fn data_root(&self) -> &std::path::Path {
        &self.data_root
    }
    fn net_proxy(&self) -> String {
        effective_proxy(self)
    }
}

/// 分页边界：`offset` 负值按 0；`limit` ≤0 用默认值、超过上限截到上限。
pub fn page_bounds(offset: i64, limit: i64, default_limit: usize, max_limit: usize) -> (usize, usize) {
    let off = offset.max(0) as usize;
    let lim = if limit <= 0 {
        default_limit
    } else {
        (limit as usize).min(max_limit)
    };
    (off, lim.max(1))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn page_bounds_defaults_and_caps() {
        assert_eq!(page_bounds(0, 50, 50, 200), (0, 50));
        assert_eq!(page_bounds(-5, 0, 50, 200), (0, 50), "负 offset 按 0；limit=0 用默认");
        assert_eq!(page_bounds(10, -1, 50, 200), (10, 50));
        assert_eq!(page_bounds(0, 999, 50, 200), (0, 200), "limit 上限 200");
        assert_eq!(page_bounds(0, 1, 50, 200), (0, 1));
        assert_eq!(page_bounds(100, 20, 50, 1000), (100, 20));
    }
}
