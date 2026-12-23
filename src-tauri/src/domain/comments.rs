//! 评论（IPC.md §2 H · 只读）—— **InnerTube 直连真实现**（VISIONOS `next` + 评论面板 continuation）。
//!
//! 链路（实测 2026-12-23）：
//! 1. `POST /youtubei/v1/next {videoId}` → `engagementPanels[]` 里 `panelIdentifier ==
//!    "comment-item-section"` 的面板：头部 `contextualInfo` = 评论总数；`menu.sortFilterSubMenuRenderer
//!    .subMenuItems[]`（Top / Newest first）各自带 `continuation.reloadContinuationData.continuation`
//!    —— 排序 token 直接当第一页 cursor 用；
//! 2. `POST /youtubei/v1/next {continuation: token}` → `continuationContents.sectionListContinuation`
//!    → `itemSectionRenderer(sectionIdentifier=comment-item-section).contents[]` 的
//!    `commentThreadRenderer.comment.commentRenderer`（每页约 16 条；末尾 `continuationItemRenderer`
//!    给下一页 token，没有 = 没有更多）。
//!
//! 评论是**旁路**：任何失败都**不得** `yt-error`、不得进 ErrorPanel、不得阻塞播放、不写 history；
//! 错误码只随命令返回值给抽屉内联显示（「评论加载失败 · 重试」）。`vid` 非 11 位 → `URL_INVALID`。
//! 回复：多数视频由 VISIONOS 只给「查看全部回复」面板参数，拿不到 continuation token；
//! 拿不到就回空列表（前端隐藏「展开回复」），拿得到（经典 `replies.commentRepliesRenderer` 形态）就正常翻页。

use serde_json::{json, Value};

use crate::domain::{bili, douyin, feed, settings, sysproxy, url};
use crate::error::{codes, AppError};
use crate::state::Core;

fn check_vid(vid: &str) -> Result<(), AppError> {
    if url::is_vid(vid.trim()) {
        Ok(())
    } else {
        Err(AppError::with_detail(codes::URL_INVALID, "vid must be 11 chars [A-Za-z0-9_-]"))
    }
}

fn proxy_of(core: &Core) -> String {
    let snap = core.settings_snapshot();
    sysproxy::effective_proxy(&settings::tube_str(&snap, "proxy"))
}

/// 相对时间（"5 years ago" / "3 months ago" / "just now"）→ UTC 秒（近似）。
pub fn parse_ago(text: &str) -> i64 {
    let t = text.trim().to_ascii_lowercase();
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0);
    let num: i64 = t
        .split_whitespace()
        .find_map(|w| w.parse::<i64>().ok())
        .unwrap_or(0);
    if num <= 0 {
        return now;
    }
    let unit_secs: i64 = if t.contains("second") {
        1
    } else if t.contains("minute") {
        60
    } else if t.contains("hour") {
        3600
    } else if t.contains("day") {
        86400
    } else if t.contains("week") {
        7 * 86400
    } else if t.contains("month") {
        30 * 86400
    } else if t.contains("year") {
        365 * 86400
    } else {
        return now;
    };
    (now - num * unit_secs).max(0)
}

fn comment_json(cr: &Value, thread: &Value) -> Value {
    let cid = cr
        .get("commentId")
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_string();
    let author = feed::ptr_text(cr, "/authorText").trim().to_string();
    let author_id = cr
        .pointer("/authorEndpoint/browseEndpoint/browseId")
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_string();
    let avatar = cr
        .pointer("/authorThumbnail/thumbnails")
        .and_then(Value::as_array)
        .and_then(|a| a.last())
        .and_then(|t| t.get("url"))
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_string();
    let text = feed::ptr_text(cr, "/contentText");
    let likes = feed::ptr_text(cr, "/voteCount")
        .replace(',', "")
        .trim()
        .parse::<i64>()
        .unwrap_or(0);
    let pinned = cr.get("pinnedCommentBadge").is_some();
    let hearted = cr
        .get("actionButtons")
        .and_then(|a| a.get("commentActionButtonsRenderer"))
        .map(|a| a.get("creatorHeart").is_some())
        .unwrap_or(false);
    let published_at = parse_ago(&feed::ptr_text(cr, "/publishedTimeText"));

    let mut replies_preview: Vec<Value> = Vec::new();
    if let Some(rep) = thread.get("replies") {
        for r in feed::collect(rep, "commentRenderer").into_iter().take(3) {
            replies_preview.push(comment_json(r, &Value::Null));
        }
    }

    json!({
        "cid": cid,
        "author": author,
        "author_id": author_id,
        "avatar": avatar,
        "text": text,
        "likes": likes,
        "pinned": pinned,
        "hearted": hearted,
        "published_at": published_at,
        "replies_preview": replies_preview,
    })
}

/// 解析一页 next 响应 → `(items, 下一页 token)`。
fn parse_page(doc: &Value) -> (Vec<Value>, Option<String>) {
    let mut items: Vec<Value> = Vec::new();
    let mut seen: Vec<String> = Vec::new();
    for t in feed::collect(doc, "commentThreadRenderer") {
        if let Some(cr) = t.pointer("/comment/commentRenderer") {
            let item = comment_json(cr, t);
            let cid = item.get("cid").and_then(Value::as_str).unwrap_or("").to_string();
            if cid.is_empty() || seen.contains(&cid) {
                continue;
            }
            seen.push(cid);
            items.push(item);
        }
    }
    // 回复页：commentRenderer 直接挂在 continuationItems 下（没有 commentThreadRenderer 外壳）
    if items.is_empty() {
        for cr in feed::collect(doc, "commentRenderer") {
            let item = comment_json(cr, &Value::Null);
            let cid = item.get("cid").and_then(Value::as_str).unwrap_or("").to_string();
            if cid.is_empty() || seen.contains(&cid) {
                continue;
            }
            seen.push(cid);
            items.push(item);
        }
    }
    // 下一页 token：只看 continuationItemRenderer（避免误取按钮/面板里的命令）
    let mut cursor: Option<String> = None;
    for ci in feed::collect(doc, "continuationItemRenderer") {
        for cc in feed::collect(ci, "continuationCommand") {
            if let Some(tok) = cc.get("token").and_then(Value::as_str) {
                if !tok.is_empty() {
                    cursor = Some(tok.to_string());
                }
            }
        }
    }
    (items, cursor)
}

/// 评论面板头：`(总数文本, top token, new token)`。
fn panel_tokens(next: &Value) -> (String, String, String) {
    let mut total = String::new();
    let mut top = String::new();
    let mut new = String::new();
    let panels = feed::collect(next, "engagementPanelSectionListRenderer");
    let panel = panels
        .into_iter()
        .find(|p| p.get("panelIdentifier").and_then(Value::as_str) == Some("comment-item-section"));
    let Some(panel) = panel else {
        return (total, top, new);
    };
    let header = panel.pointer("/header/engagementPanelTitleHeaderRenderer");
    if let Some(h) = header {
        total = feed::ptr_text(h, "/contextualInfo");
        for menu in feed::collect(h, "sortFilterSubMenuRenderer") {
            if let Some(items) = menu.get("subMenuItems").and_then(Value::as_array) {
                for it in items {
                    let title = feed::text_of(it.get("title").unwrap_or(&Value::Null)).to_ascii_lowercase();
                    let tok = it
                        .pointer("/continuation/reloadContinuationData/continuation")
                        .and_then(Value::as_str)
                        .or_else(|| it.pointer("/continuation/continuationCommand/token").and_then(Value::as_str))
                        .unwrap_or("");
                    if tok.is_empty() {
                        continue;
                    }
                    if title.contains("new") {
                        new = tok.to_string();
                    } else if title.contains("top") || it.get("selected").and_then(Value::as_bool) == Some(true) {
                        if top.is_empty() || title.contains("top") {
                            top = tok.to_string();
                        }
                    }
                }
            }
        }
    }
    if top.is_empty() {
        // 面板内容区自身的 continuations（老形态）
        if let Some(c) = panel
            .pointer("/content/sectionListRenderer/continuations")
            .and_then(Value::as_array)
        {
            for cc in c {
                if let Some(tok) = cc
                    .pointer("/reloadContinuationData/continuation")
                    .or_else(|| cc.pointer("/nextContinuationData/continuation"))
                    .and_then(Value::as_str)
                {
                    top = tok.to_string();
                }
            }
        }
    }
    (total, top, new)
}

/// `yt_comments_list{vid, cursor?, sort?}` → `{items, cursor, total?}`。
pub fn list(core: &Core, vid: &str, cursor: Option<&str>, sort: Option<&str>) -> Result<Value, AppError> {
    // v1.7：B 站 / 抖音评论按 vid 前缀分派（YouTube 路径不变：仍要求 11 位 vid）
    let t = vid.trim();
    if bili::is_bili_vid(t) {
        return bili::comments_list(core, t, cursor, sort);
    }
    if douyin::is_dy_vid(t) {
        return douyin::comments_list(core, t, cursor, sort);
    }
    check_vid(vid)?;
    let vid = vid.trim();
    let proxy = proxy_of(core);
    let mut total = String::new();
    let token = match cursor.filter(|c| !c.is_empty()) {
        Some(c) => c.to_string(),
        None => {
            let next = feed::innertube(&proxy, "next", json!({ "videoId": vid }))?;
            let (t, top, new) = panel_tokens(&next);
            total = t;
            let want_new = sort.map(|s| s.eq_ignore_ascii_case("new")).unwrap_or(false);
            if want_new && !new.is_empty() {
                new
            } else {
                top
            }
        }
    };
    if token.is_empty() {
        let mut out = json!({ "items": [], "cursor": null });
        if !total.is_empty() {
            out["total"] = json!(total);
        }
        return Ok(out);
    }
    let doc = feed::innertube(&proxy, "next", json!({ "continuation": token }))?;
    let (items, next) = parse_page(&doc);
    let mut out = json!({ "items": items, "cursor": next });
    if !total.is_empty() {
        out["total"] = json!(total);
    }
    Ok(out)
}

/// `yt_comments_replies{vid, cid, cursor?}` → `{items, cursor}`。
pub fn replies(core: &Core, vid: &str, cid: &str, cursor: Option<&str>) -> Result<Value, AppError> {
    let t = vid.trim();
    if bili::is_bili_vid(t) {
        return bili::comments_replies(core, t, cid, cursor);
    }
    if douyin::is_dy_vid(t) {
        return douyin::comments_replies(core, t, cid, cursor);
    }
    check_vid(vid)?;
    let cid = cid.trim();
    if cid.is_empty() {
        return Err(AppError::with_detail(codes::URL_INVALID, "cid is empty"));
    }
    let proxy = proxy_of(core);
    let token = match cursor.filter(|c| !c.is_empty()) {
        Some(c) => c.to_string(),
        None => {
            let next = feed::innertube(&proxy, "next", json!({ "videoId": vid.trim() }))?;
            let mut tok = String::new();
            for t in feed::collect(&next, "commentThreadRenderer") {
                let id = t
                    .pointer("/comment/commentRenderer/commentId")
                    .and_then(Value::as_str)
                    .unwrap_or("");
                if id != cid {
                    continue;
                }
                if let Some(rep) = t.get("replies") {
                    for cc in feed::collect(rep, "continuationCommand") {
                        if let Some(s) = cc.get("token").and_then(Value::as_str) {
                            if !s.is_empty() {
                                tok = s.to_string();
                                break;
                            }
                        }
                    }
                }
                break;
            }
            if tok.is_empty() {
                return Ok(json!({ "items": [], "cursor": null }));
            }
            tok
        }
    };
    let doc = feed::innertube(&proxy, "next", json!({ "continuation": token }))?;
    let (items, next) = parse_page(&doc);
    Ok(json!({ "items": items, "cursor": next }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn invalid_vid_is_url_invalid() {
        let e = check_vid("short").unwrap_err();
        assert_eq!(e.code, codes::URL_INVALID);
        assert_eq!(e.detail.as_deref(), Some("vid must be 11 chars [A-Za-z0-9_-]"));
        assert!(check_vid("dQw4w9WgXcQ").is_ok());
        assert!(check_vid("-HBuql3KSX4").is_ok());
    }

    #[test]
    fn parse_ago_reads_relative_text() {
        let now = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_secs() as i64)
            .unwrap_or(0);
        let five_years = parse_ago("5 years ago");
        assert!((now - five_years - 5 * 365 * 86400).abs() < 5, "5 years ago");
        let two_days = parse_ago("2 days ago");
        assert!((now - two_days - 2 * 86400).abs() < 5);
        assert_eq!(parse_ago("just now"), now);
        assert_eq!(parse_ago(""), now);
    }

    #[test]
    fn parse_page_reads_classic_comment_threads() {
        let doc = json!({
            "continuationContents": { "sectionListContinuation": { "contents": [
                { "itemSectionRenderer": { "sectionIdentifier": "comment-item-section", "contents": [
                    { "commentThreadRenderer": {
                        "comment": { "commentRenderer": {
                            "commentId": "Ugx1",
                            "authorText": { "runs": [{ "text": "@alice" }] },
                            "contentText": { "runs": [{ "text": "hello" }, { "text": " world" }] },
                            "voteCount": { "runs": [{ "text": "12" }] },
                            "publishedTimeText": { "runs": [{ "text": "2 days ago" }] },
                            "pinnedCommentBadge": { "pinnedCommentBadgeRenderer": {} }
                        } }
                    } },
                    { "continuationItemRenderer": { "continuationEndpoint": { "continuationCommand": { "token": "NEXTTOKEN" } } } }
                ] } }
            ] } }
        });
        let (items, cursor) = parse_page(&doc);
        assert_eq!(items.len(), 1);
        assert_eq!(items[0]["cid"], "Ugx1");
        assert_eq!(items[0]["author"], "@alice");
        assert_eq!(items[0]["text"], "hello world");
        assert_eq!(items[0]["likes"], 12);
        assert_eq!(items[0]["pinned"], true);
        assert_eq!(items[0]["hearted"], false);
        assert_eq!(cursor.as_deref(), Some("NEXTTOKEN"));
        assert!(items[0]["published_at"].as_i64().unwrap_or(0) > 0);
    }

    #[test]
    fn panel_tokens_reads_sort_menu() {
        let doc = json!({
            "engagementPanels": [ { "engagementPanelSectionListRenderer": {
                "panelIdentifier": "comment-item-section",
                "header": { "engagementPanelTitleHeaderRenderer": {
                    "contextualInfo": { "runs": [{ "text": "23" }] },
                    "menu": { "sortFilterSubMenuRenderer": { "subMenuItems": [
                        { "title": "Top", "selected": true, "continuation": { "reloadContinuationData": { "continuation": "TOPTOK" } } },
                        { "title": "Newest first", "selected": false, "continuation": { "reloadContinuationData": { "continuation": "NEWTOK" } } }
                    ] } }
                } }
            } } ]
        });
        let (total, top, new) = panel_tokens(&doc);
        assert_eq!(total, "23");
        assert_eq!(top, "TOPTOK");
        assert_eq!(new, "NEWTOK");
    }
}
