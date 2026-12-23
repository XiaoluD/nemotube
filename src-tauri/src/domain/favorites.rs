//! 本地收藏（`docs/DATA-MODEL.md` §5）：一 vid 一条、`added_at` desc、LRU 2000。
//!
//! 语义与账号域「赞」分开（IPC.md #34：`yt_account_set_like` 不动 `favorites.json`）。
//! `yt_remove_source` / 视频 `gone` 都不删收藏；列表项 `video` 从 library 关联（缺省不报错）。

use serde_json::{json, Value};

use crate::domain::{page_bounds, url};
use crate::error::{codes, AppError};
use crate::model::FavItem;
use crate::state::{lock, Core};
use crate::store;

pub const FAVORITES_LIMIT: usize = 2000;

fn sort_desc(items: &mut [FavItem]) {
    items.sort_by(|a, b| b.added_at.cmp(&a.added_at));
}

/// `yt_fav_add{vid}` → `{added: true}`（幂等：已存在直接 ok，不重复写盘）。
pub fn add(core: &Core, vid: &str) -> Result<Value, AppError> {
    let vid = vid.trim();
    if !url::is_any_vid(vid) {
        return Err(AppError::with_detail(codes::URL_INVALID, "vid must be 11 chars [A-Za-z0-9_-]"));
    }
    let mut guard = lock(&core.favorites);
    if guard.items.iter().any(|it| it.vid == vid) {
        return Ok(json!({ "added": true }));
    }
    let mut next = guard.clone();
    next.items.push(FavItem {
        vid: vid.to_string(),
        added_at: store::now_secs(),
        video: None,
        extra: Default::default(),
    });
    sort_desc(&mut next.items);
    next.items.truncate(FAVORITES_LIMIT);
    store::save_favorites(&core.data_root, &next)?;
    *guard = next;
    Ok(json!({ "added": true }))
}

/// `yt_fav_remove{vid}` → `{removed: bool}`（不存在 → `removed:false`，不报错）。
pub fn remove(core: &Core, vid: &str) -> Result<Value, AppError> {
    let vid = vid.trim();
    let mut guard = lock(&core.favorites);
    if !guard.items.iter().any(|it| it.vid == vid) {
        return Ok(json!({ "removed": false }));
    }
    let mut next = guard.clone();
    next.items.retain(|it| it.vid != vid);
    store::save_favorites(&core.data_root, &next)?;
    *guard = next;
    Ok(json!({ "removed": true }))
}

/// `yt_fav_list{offset?, limit?}` → `{total, items}`（按 `added_at` desc；关联 library 的 `video`）。
pub fn list(core: &Core, offset: i64, limit: i64) -> Value {
    let mut items = { lock(&core.favorites).items.clone() };
    sort_desc(&mut items);
    let total = items.len();
    let (off, lim) = page_bounds(offset, limit, 50, 2000);
    let mut page: Vec<FavItem> = items.into_iter().skip(off).take(lim).collect();
    {
        let lib = lock(&core.library);
        for it in page.iter_mut() {
            it.video = lib.videos.get(&it.vid).cloned();
        }
    }
    json!({ "total": total, "items": page })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sort_desc_by_added_at() {
        let mut items = vec![
            FavItem { vid: "a".into(), added_at: 1, ..Default::default() },
            FavItem { vid: "b".into(), added_at: 3, ..Default::default() },
            FavItem { vid: "c".into(), added_at: 2, ..Default::default() },
        ];
        sort_desc(&mut items);
        let order: Vec<&str> = items.iter().map(|i| i.vid.as_str()).collect();
        assert_eq!(order, vec!["b", "c", "a"]);
    }
}
