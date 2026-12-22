//! 域错误码（`docs/IPC.md` §4：12 条封闭集合）与统一返回信封。
//!
//! 所有 `#[tauri::command]` 都返回 `serde_json::Value`：
//! - 成功：`{"ok": true, "value": <出参>}`
//! - 失败：`{"ok": false, "error": {"code": "<12 码之一>", "detail"?: "…"}}`
//!
//! 文案与动作枚举一律由前端 `core/errors.ts` 按 `code` 生成，这里只回码与（可选）detail。

use serde_json::{json, Value};

/// 12 条封闭错误码（IPC.md §4.1）。
pub mod codes {
    pub const URL_INVALID: &str = "URL_INVALID";
    pub const YTDLP_MISSING: &str = "YTDLP_MISSING";
    pub const YTDLP_FAIL_BOT: &str = "YTDLP_FAIL_BOT";
    pub const YTDLP_FAIL_UNAVAILABLE: &str = "YTDLP_FAIL_UNAVAILABLE";
    pub const YTDLP_FAIL_UNKNOWN: &str = "YTDLP_FAIL_UNKNOWN";
    pub const PROXY_UNREACHABLE: &str = "PROXY_UNREACHABLE";
    pub const NETWORK: &str = "NETWORK";
    pub const MPV_NO_FIRST_FRAME: &str = "MPV_NO_FIRST_FRAME";
    pub const MPV_UNAVAILABLE: &str = "MPV_UNAVAILABLE";
    pub const AI_NOT_CONFIGURED: &str = "AI_NOT_CONFIGURED";
    pub const AUTH_REQUIRED: &str = "AUTH_REQUIRED";
    #[allow(dead_code)] // 契约码：M2.5 账号引擎接入后使用
    pub const AUTH_FAILED: &str = "AUTH_FAILED";
}

/// 12 码封闭集合（单测核对数量；顺序 = IPC.md §4.1 表）。
#[allow(dead_code)]
pub const ALL_CODES: [&str; 12] = [
    codes::URL_INVALID,
    codes::YTDLP_MISSING,
    codes::YTDLP_FAIL_BOT,
    codes::YTDLP_FAIL_UNAVAILABLE,
    codes::YTDLP_FAIL_UNKNOWN,
    codes::PROXY_UNREACHABLE,
    codes::NETWORK,
    codes::MPV_NO_FIRST_FRAME,
    codes::MPV_UNAVAILABLE,
    codes::AI_NOT_CONFIGURED,
    codes::AUTH_REQUIRED,
    codes::AUTH_FAILED,
];

/// `detail` 上限（与内核 `detail_max_chars` 同口径：300 char）。
pub const DETAIL_MAX_CHARS: usize = 300;

/// 域错误：`code` ∈ `ALL_CODES`；`detail` 可选（不得含 token / 完整 URL query）。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AppError {
    pub code: &'static str,
    pub detail: Option<String>,
}

impl AppError {
    #[allow(dead_code)]
    pub fn new(code: &'static str) -> Self {
        Self { code, detail: None }
    }

    pub fn with_detail(code: &'static str, detail: impl Into<String>) -> Self {
        let d = detail.into();
        let d = sanitize_detail(&d, DETAIL_MAX_CHARS);
        Self {
            code,
            detail: if d.is_empty() { None } else { Some(d) },
        }
    }

    /// `{"ok": false, "error": {"code": …, "detail"?: …}}`
    pub fn to_value(&self) -> Value {
        let mut e = serde_json::Map::new();
        e.insert("code".to_string(), json!(self.code));
        if let Some(d) = &self.detail {
            if !d.is_empty() {
                e.insert("detail".to_string(), json!(d));
            }
        }
        json!({ "ok": false, "error": Value::Object(e) })
    }
}

impl std::fmt::Display for AppError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match &self.detail {
            Some(d) => write!(f, "{} ({})", self.code, d),
            None => f.write_str(self.code),
        }
    }
}

impl std::error::Error for AppError {}

/// 成功信封：`{"ok": true, "value": …}`。
pub fn ok(value: Value) -> Value {
    json!({ "ok": true, "value": value })
}

/// 失败信封。
#[allow(dead_code)]
pub fn err(e: AppError) -> Value {
    e.to_value()
}

/// `Result<Value, AppError>` → 信封。
#[allow(dead_code)]
pub fn of(r: Result<Value, AppError>) -> Value {
    match r {
        Ok(v) => ok(v),
        Err(e) => e.to_value(),
    }
}

/// 取字符串**最后** `max` 个字符（按 char 切，不切坏 UTF-8）。
pub fn tail_chars(s: &str, max: usize) -> String {
    if max == 0 {
        return String::new();
    }
    let count = s.chars().count();
    if count <= max {
        return s.to_string();
    }
    s.chars().skip(count - max).collect()
}

/// 把 token 里 `?` 之后的 query 替换成 `?…`（只处理 http(s) 开头的 token）。
fn redact_urls(line: &str) -> String {
    let mut out: Vec<String> = Vec::new();
    for tok in line.split_whitespace() {
        let low = tok.to_ascii_lowercase();
        if (low.starts_with("http://") || low.starts_with("https://")) && tok.contains('?') {
            let cut = tok.find('?').unwrap_or(tok.len());
            out.push(format!("{}?…", &tok[..cut]));
        } else {
            out.push(tok.to_string());
        }
    }
    out.join(" ")
}

/// `detail` 清洗：丢敏感行（Cookie / Authorization）、去 URL query、单行化、截尾 ≤ `max` char。
pub fn sanitize_detail(s: &str, max: usize) -> String {
    let mut kept: Vec<String> = Vec::new();
    for line in s.lines() {
        let l = line.trim();
        if l.is_empty() {
            continue;
        }
        let low = l.to_ascii_lowercase();
        if low.contains("cookie:") || low.contains("authorization:") {
            continue;
        }
        kept.push(redact_urls(l));
    }
    let joined = kept.join(" ⏎ ");
    tail_chars(&joined, max)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn codes_are_twelve_unique() {
        assert_eq!(ALL_CODES.len(), 12);
        let mut v = ALL_CODES.to_vec();
        v.sort_unstable();
        v.dedup();
        assert_eq!(v.len(), 12);
    }

    #[test]
    fn envelopes_have_contract_shape() {
        let o = ok(json!({"started": true}));
        assert_eq!(o["ok"], json!(true));
        assert_eq!(o["value"]["started"], json!(true));

        let e = AppError::with_detail(codes::URL_INVALID, "bad").to_value();
        assert_eq!(e["ok"], json!(false));
        assert_eq!(e["error"]["code"], json!("URL_INVALID"));
        assert_eq!(e["error"]["detail"], json!("bad"));

        let e2 = AppError::new(codes::NETWORK).to_value();
        assert!(e2["error"].get("detail").is_none());
    }

    #[test]
    fn sanitize_detail_drops_secrets_and_query() {
        let raw = "ERROR: [youtube] abc\nCookie: SID=secret\nfailed https://example.com/x?token=1 ok\nAuthorization: Bearer zzz";
        let d = sanitize_detail(raw, 300);
        assert!(!d.contains("secret"));
        assert!(!d.contains("Bearer"));
        assert!(!d.contains("token=1"));
        assert!(d.contains("ERROR: [youtube] abc"));
        assert!(d.contains("https://example.com/x?…"));
        assert!(tail_chars("abcdef", 3) == "def");
    }
}
