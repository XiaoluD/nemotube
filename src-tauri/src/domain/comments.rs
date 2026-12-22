//! 评论（IPC.md §2 H · v1.1 · 只读）——**M1 占位**（M3.6 接 `crates/nemo-yt` 的 `comments_*`）。
//!
//! 评论是**旁路**：任何失败都**不得** `yt-error`、不得进 ErrorPanel、不得阻塞播放、不写 history；
//! 错误码只随命令返回值给抽屉内联显示（「评论加载失败 · 重试」）。
//! M1：`vid` 非 11 位 → `URL_INVALID`；否则 → `NETWORK`（"nemo-yt engine not implemented in M1 (M2.5)"）。

use serde_json::Value;

use crate::domain::url;
use crate::error::{codes, AppError};

/// 占位 detail（评论引擎 M3.6 才接；与旧 `account::M1_ENGINE_DETAIL` 同文案，单测按 "not implemented in M1" 断言）。
const M1_ENGINE_DETAIL: &str = "nemo-yt engine not implemented in M1 (M2.5)";

fn check_vid(vid: &str) -> Result<(), AppError> {
    if url::is_vid(vid.trim()) {
        Ok(())
    } else {
        Err(AppError::with_detail(codes::URL_INVALID, "vid must be 11 chars [A-Za-z0-9_-]"))
    }
}

/// `yt_comments_list{vid, cursor?, sort?}` → 出参 `{items: Comment[], cursor: string|null, total?}`（M3.6）。
pub fn list(vid: &str, _cursor: Option<&str>, _sort: Option<&str>) -> Result<Value, AppError> {
    check_vid(vid)?;
    // TODO(M3.6): engine.comments_list（≤20 条/页；replies_preview ≤3；硬超时 8s；匿名可读）
    logline!("[yt] comments_list unavailable: {M1_ENGINE_DETAIL}");
    Err(AppError::with_detail(codes::NETWORK, M1_ENGINE_DETAIL))
}

/// `yt_comments_replies{vid, cid, cursor?}` → 出参 `{items: Comment[], cursor: string|null}`（M3.6）。
pub fn replies(vid: &str, _cid: &str, _cursor: Option<&str>) -> Result<Value, AppError> {
    check_vid(vid)?;
    // TODO(M3.6): engine.comments_replies（≤20 条/页；返回项 replies_preview 恒 []；硬超时 8s）
    logline!("[yt] comments_replies unavailable: {M1_ENGINE_DETAIL}");
    Err(AppError::with_detail(codes::NETWORK, M1_ENGINE_DETAIL))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn invalid_vid_is_url_invalid_else_network() {
        let e = list("short", None, None).unwrap_err();
        assert_eq!(e.code, codes::URL_INVALID);
        let e = list("dQw4w9WgXcQ", None, Some("top")).unwrap_err();
        assert_eq!(e.code, codes::NETWORK);
        assert!(e.detail.unwrap_or_default().contains("not implemented in M1"));
        let e = replies("dQw4w9WgXcQ", "Ugx123", None).unwrap_err();
        assert_eq!(e.code, codes::NETWORK);
        let e = replies("", "Ugx123", None).unwrap_err();
        assert_eq!(e.code, codes::URL_INVALID);
    }
}
