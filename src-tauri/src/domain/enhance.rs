//! 增强层（IPC.md #26 / DATA-MODEL §6）：`yt_enhance_get` **永不报错**。
//!
//! M1 口径：只读 `cache/enhance/<vid>.json`（TTL 24h 内有效；再按 `settings.tube.enhance` 的开关 / 分类过滤）；
//! 缓存缺失 / 过期 / 损坏 → 返回空结构 `{sb:[], da:{titles:[],thumbs:[]}}`，**不触网**。
//!
//! TODO(M2)：SponsorBlock（`/api/skipSegments`）与 DeArrow 拉取（走 `tube.proxy`，连接 2s / 总 4s，不重试；
//! `privacy_hash` 默认只发 `sha256(vid)` 前 4 位前缀，关闭才发完整 ID）、过期先回旧值再异步刷新并落盘、
//! `cache/enhance/` LRU 2000 清理（本节 M1 只读不写）。

use serde_json::{json, Value};

use crate::model::{DeArrow, EnhanceCache};
use crate::state::Core;
use crate::store;

/// TTL：24h（`now - fetched_at > 86400` 秒 → 过期）。
pub const ENHANCE_TTL_SECS: i64 = 86_400;

fn is_safe_vid(vid: &str) -> bool {
    !vid.is_empty()
        && vid.len() <= 40
        && vid
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

fn empty_payload() -> Value {
    json!({ "sb": [], "da": { "titles": [], "thumbs": [] } })
}

fn read_cache(core: &Core, vid: &str) -> Option<EnhanceCache> {
    // 一切落盘路径走 safe_join（vid 已过字符白名单，双保险）
    let path = store::safe_join(&core.data_root, &format!("cache/enhance/{vid}.json"))?;
    let raw = std::fs::read_to_string(path).ok()?;
    serde_json::from_str::<EnhanceCache>(&raw).ok()
}

fn setting_bool(core: &Core, pointer: &str, default: bool) -> bool {
    {
        let s = crate::state::settings_lock(core);
        s.pointer(pointer).and_then(|v| v.as_bool()).unwrap_or(default)
    }
}

fn enabled_categories(core: &Core) -> Vec<String> {
    let s = crate::state::settings_lock(core);
    s.pointer("/tube/enhance/sponsorblock/categories")
        .and_then(|v| v.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|c| c.as_str().map(|x| x.to_string()))
                .collect()
        })
        .unwrap_or_default()
}

/// `yt_enhance_get{vid, need?}` → `{sb, da:{titles, thumbs}}`。**永不报错**（任何异常都退化为空结构）。
///
/// `need` 缺省 = 两者都要；`["sb"]` 只给 sb；`["da"]` 只给 da；`[]` 两者都空。
pub fn get(core: &Core, vid: &str, need: Option<Vec<String>>) -> Value {
    let vid = vid.trim();
    if !is_safe_vid(vid) {
        return empty_payload();
    }
    let want_sb = need.as_ref().map(|n| n.iter().any(|x| x == "sb")).unwrap_or(true);
    let want_da = need.as_ref().map(|n| n.iter().any(|x| x == "da")).unwrap_or(true);
    if !want_sb && !want_da {
        return empty_payload();
    }

    let Some(cache) = read_cache(core, vid) else {
        return empty_payload(); // M1：缓存缺失不触网
    };
    let now = store::now_secs();
    if now.saturating_sub(cache.fetched_at) > ENHANCE_TTL_SECS {
        // 过期：M1 不触网刷新（TODO(M2)：先回旧值再异步刷新）；这里严格按 TTL 交付空
        return empty_payload();
    }

    let sb_enabled = setting_bool(core, "/tube/enhance/sponsorblock/enabled", true);
    let da_enabled = setting_bool(core, "/tube/enhance/dearrow/enabled", true);
    let da_titles_on = setting_bool(core, "/tube/enhance/dearrow/titles", true);
    let da_thumbs_on = setting_bool(core, "/tube/enhance/dearrow/thumbs", true);
    let cats = enabled_categories(core);

    let sb = if want_sb && sb_enabled {
        cache
            .sb
            .into_iter()
            .filter(|seg| cats.is_empty() || cats.contains(&seg.category))
            .collect::<Vec<_>>()
    } else {
        Vec::new()
    };

    let da = if want_da && da_enabled {
        let DeArrow { titles, thumbs, extra } = cache.da;
        DeArrow {
            titles: if da_titles_on { titles } else { Vec::new() },
            thumbs: if da_thumbs_on { thumbs } else { Vec::new() },
            extra,
        }
    } else {
        DeArrow::default()
    };

    json!({ "sb": sb, "da": da })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn safe_vid_rejects_traversal() {
        assert!(is_safe_vid("dQw4w9WgXcQ"));
        assert!(is_safe_vid("enhance_demo"));
        assert!(!is_safe_vid(""));
        assert!(!is_safe_vid("../../settings"));
        assert!(!is_safe_vid("a/b"));
        assert!(!is_safe_vid("a.json"));
        assert!(!is_safe_vid(&"x".repeat(41)));
    }

    #[test]
    fn empty_payload_shape() {
        let v = empty_payload();
        assert_eq!(v, json!({"sb": [], "da": {"titles": [], "thumbs": []}}));
    }
}
