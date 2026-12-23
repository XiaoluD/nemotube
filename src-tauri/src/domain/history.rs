//! 观看历史（`docs/DATA-MODEL.md` §4）：一 vid 一条、`at` desc、LRU 1000。
//!
//! 写盘节奏（由 `bridge.rs` / `player.rs` 驱动）：起播即写 1 次 → 每 5s 覆盖 → 停播 / 切行 / EOF 最终写。
//! 读盘：`yt_history_list` 从 library 关联 `video`（gone 也返回；library 没有该 vid 时缺省）。

use serde_json::{json, Value};

use crate::domain::{page_bounds, url};
use crate::error::{codes, AppError};
use crate::model::HistoryItem;
use crate::state::{lock, Core};
use crate::store;

pub const HISTORY_LIMIT: usize = 1000;

fn sort_desc(items: &mut [HistoryItem]) {
    items.sort_by(|a, b| b.at.cmp(&a.at));
}

fn clamp_watched(watched_s: f64, dur: i64) -> i64 {
    let w = if watched_s.is_finite() {
        watched_s.max(0.0).floor() as i64
    } else {
        0
    };
    if dur > 0 {
        w.clamp(0, dur)
    } else {
        w.max(0)
    }
}

/// `dur` 缺省：`kernel:loaded.duration`（session 同 vid 且已知）→ library 的 `dur` → 0。
fn resolve_dur(core: &Core, vid: &str) -> i64 {
    {
        let s = lock(&core.session);
        if s.vid.as_deref() == Some(vid) {
            let d = s.dur_secs();
            if d > 0 {
                return d;
            }
        }
    }
    let lib = lock(&core.library);
    lib.videos.get(vid).map(|v| v.dur).filter(|d| *d > 0).unwrap_or(0)
}

/// 内部 upsert：同 vid 覆盖（`at` = 当前 UTC 秒），按 `at` desc 排，截断 ≤1000，写盘。
pub fn upsert(core: &Core, vid: &str, watched_s: f64, dur: Option<i64>) -> Result<(), AppError> {
    if vid.is_empty() {
        return Ok(());
    }
    let dur_v = match dur {
        Some(d) if d > 0 => d,
        _ => resolve_dur(core, vid),
    };
    let watched = clamp_watched(watched_s, dur_v);
    let at = store::now_secs();

    let mut guard = lock(&core.history);
    let mut next = guard.clone();
    next.items.retain(|it| it.vid != vid);
    next.items.push(HistoryItem {
        vid: vid.to_string(),
        watched_s: watched,
        dur: dur_v,
        at,
        video: None,
        extra: Default::default(),
    });
    sort_desc(&mut next.items);
    next.items.truncate(HISTORY_LIMIT);
    store::save_history(&core.data_root, &next)?;
    *guard = next;
    Ok(())
}

/// `yt_history_add{vid, watched_s, dur?}` → `{}`。
pub fn add(core: &Core, vid: &str, watched_s: f64, dur: Option<f64>) -> Result<Value, AppError> {
    let vid = vid.trim();
    if !url::is_any_vid(vid) {
        return Err(AppError::with_detail(codes::URL_INVALID, "vid must be 11 chars [A-Za-z0-9_-]"));
    }
    let dur_i = dur.filter(|d| d.is_finite()).map(|d| d.max(0.0).floor() as i64);
    upsert(core, vid, watched_s, dur_i)?;
    Ok(json!({}))
}

/// `yt_history_list{offset?, limit?}` → `{total, items}`（按 `at` desc；关联 library 的 `video`）。
pub fn list(core: &Core, offset: i64, limit: i64) -> Value {
    let mut items = { lock(&core.history).items.clone() };
    sort_desc(&mut items);
    let total = items.len();
    let (off, lim) = page_bounds(offset, limit, 50, 1000);
    let mut page: Vec<HistoryItem> = items.into_iter().skip(off).take(lim).collect();
    {
        let lib = lock(&core.library);
        for it in page.iter_mut() {
            // video 在 library 里缺失 → 保持 None（用 dur 显示「共 mm:ss」）；gone 也返回
            it.video = lib.videos.get(&it.vid).cloned();
        }
    }
    json!({ "total": total, "items": page })
}

/// 该 vid 是否属于 `scope` 指定的平台（按 vid 前缀：`bili:` / `dy:` / 其余 = YouTube 11 位）。
fn in_scope(vid: &str, scope: &str) -> bool {
    match scope {
        "bili" => vid.starts_with("bili:"),
        "douyin" => vid.starts_with("dy:"),
        "youtube" => !vid.starts_with("bili:") && !vid.starts_with("dy:"),
        _ => true,
    }
}

/// `yt_history_clear{scope?}` → `{}`：`scope` = "youtube" | "bili" | "douyin" 只清该平台；`""` / 缺省 / 未知值清全部。
pub fn clear(core: &Core, scope: Option<&str>) -> Result<Value, AppError> {
    let scope = scope.map(str::trim).unwrap_or("");
    let mut guard = lock(&core.history);
    let mut next = guard.clone();
    if scope.is_empty() || !matches!(scope, "youtube" | "bili" | "douyin") {
        next.items.clear();
    } else {
        next.items.retain(|it| !in_scope(&it.vid, scope));
    }
    store::save_history(&core.data_root, &next)?;
    *guard = next;
    logline!("[yt] history cleared (scope={})", if scope.is_empty() { "all" } else { scope });
    Ok(json!({}))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn clamp_and_sort() {
        assert_eq!(clamp_watched(418.9, 1122), 418);
        assert_eq!(clamp_watched(-3.0, 1122), 0);
        assert_eq!(clamp_watched(5000.0, 1122), 1122);
        assert_eq!(clamp_watched(5000.0, 0), 5000, "dur=0 不 clamp");
        assert_eq!(clamp_watched(f64::NAN, 0), 0);

        let mut items = vec![
            HistoryItem { vid: "a".into(), at: 10, ..Default::default() },
            HistoryItem { vid: "b".into(), at: 30, ..Default::default() },
            HistoryItem { vid: "c".into(), at: 20, ..Default::default() },
        ];
        sort_desc(&mut items);
        let order: Vec<&str> = items.iter().map(|i| i.vid.as_str()).collect();
        assert_eq!(order, vec!["b", "c", "a"]);
    }

    #[test]
    fn scope_matches_by_vid_prefix() {
        assert!(in_scope("dQw4w9WgXcQ", "youtube"));
        assert!(!in_scope("bili:BV1xx411c7mD", "youtube"));
        assert!(in_scope("bili:BV1xx411c7mD", "bili"));
        assert!(!in_scope("dy:7300000000000000001", "bili"));
        assert!(in_scope("dy:7300000000000000001", "douyin"));
        assert!(!in_scope("dQw4w9WgXcQ", "douyin"));
    }
}
