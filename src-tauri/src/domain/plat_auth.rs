//! B 站 / 抖音账号的**本机凭据文件**（`<data_root>/bili-cookies.json` / `douyin-cookies.json`，0600）。
//!
//! 职责边界：只做「读 / 写 / 删 + cookie 串解析 / 拼头」这类纯存储与文本工具；
//! 协议交互（扫码、WebView 登录、拉账号资料）留在 `bili.rs` / `douyin.rs`。
//!
//! 安全口径：
//! - 凭据只落本机盘（0600），**不进日志、不进错误 detail、不进事件载荷**；
//! - 登出 = 删文件（内存里不留副本，每次读盘 → 登出即生效）；
//! - 任何对外出参只给 `account{...}` 摘要，绝不回传 cookie 值。

use std::path::Path;

use serde_json::{json, Value};

use crate::domain::NetEnv;
use crate::store;

/// 账号域：B 站（SESSDATA + bili_jct + DedeUserID）。
pub const BILI_FILE: &str = "bili-cookies.json";
/// 账号域：抖音（webview 登录后 douyin.com 域下的全部 cookie）。
pub const DY_FILE: &str = "douyin-cookies.json";

/// B 站：登录后出网必带的字段（其余如 buvid3/4 仍走 `bili-device.json`）。
pub const BILI_AUTH_KEYS: [&str; 5] = ["SESSDATA", "bili_jct", "DedeUserID", "DedeUserID__ckMd5", "sid"];

fn path_of(env: &dyn NetEnv, file: &str) -> std::path::PathBuf {
    env.data_root().join(file)
}

/// 读账号文件（不存在 / 损坏 → None）。
pub fn load(env: &dyn NetEnv, file: &str) -> Option<Value> {
    let s = std::fs::read_to_string(path_of(env, file)).ok()?;
    let v: Value = serde_json::from_str(&s).ok()?;
    if v.get("cookies").and_then(Value::as_object).map(|m| m.is_empty()).unwrap_or(true) {
        return None;
    }
    Some(v)
}

/// 原子写入（0600）。
pub fn save(env: &dyn NetEnv, file: &str, payload: &Value) {
    let p = path_of(env, file);
    if let Err(e) = store::atomic_write(&p, store::pretty(payload).as_bytes()) {
        logline!("[auth] save {file} failed: {e}");
        return;
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = std::fs::set_permissions(&p, std::fs::Permissions::from_mode(0o600));
    }
}

/// 删除账号文件（登出；幂等）。
pub fn remove(env: &dyn NetEnv, file: &str) {
    let _ = std::fs::remove_file(path_of(env, file));
}

/// 是否已登录（文件里有 cookies 且有 account 摘要）。
pub fn logged_in(env: &dyn NetEnv, file: &str) -> bool {
    load(env, file)
        .map(|v| v.get("account").map(|a| !a.is_null()).unwrap_or(false))
        .unwrap_or(false)
}

/// 账号摘要（`{account}` 或 null）。
pub fn account_of(env: &dyn NetEnv, file: &str) -> Value {
    load(env, file)
        .and_then(|v| v.get("account").cloned())
        .filter(|a| !a.is_null())
        .unwrap_or(Value::Null)
}

/// `{logged_in, account}`（纯本地，不触网）。
pub fn status(env: &dyn NetEnv, file: &str) -> Value {
    match load(env, file) {
        Some(v) if v.get("account").map(|a| !a.is_null()).unwrap_or(false) => {
            json!({ "logged_in": true, "account": v.get("account").cloned().unwrap_or(Value::Null) })
        }
        _ => json!({ "logged_in": false, "account": null }),
    }
}

/// 文件里的 cookies → 有序键值对。
pub fn cookies_of(v: &Value) -> Vec<(String, String)> {
    let mut out: Vec<(String, String)> = Vec::new();
    if let Some(m) = v.get("cookies").and_then(Value::as_object) {
        for (k, val) in m {
            let s = val.as_str().unwrap_or("").trim();
            if !k.is_empty() && !s.is_empty() {
                out.push((k.clone(), s.to_string()));
            }
        }
    }
    out
}

/// 登录 cookie 串（`bili_auth_cookie` / `douyin` 用）；未登录 → None。
pub fn cookie_header(env: &dyn NetEnv, file: &str) -> Option<String> {
    let v = load(env, file)?;
    let pairs = cookies_of(&v);
    if pairs.is_empty() {
        return None;
    }
    Some(join_pairs(&pairs))
}

pub fn join_pairs(pairs: &[(String, String)]) -> String {
    pairs
        .iter()
        .map(|(k, v)| format!("{k}={v}"))
        .collect::<Vec<_>>()
        .join("; ")
}

/// 单个 cookie 值（如 `bili_jct` / `sec_uid` 之类的业务字段）。
pub fn cookie_value(v: &Value, key: &str) -> String {
    v.get("cookies")
        .and_then(|c| c.get(key))
        .and_then(Value::as_str)
        .unwrap_or("")
        .trim()
        .to_string()
}

/// 解析粘贴进来的 Cookie：支持
/// - `a=b; c=d`（浏览器 devtools 的 document.cookie 串）
/// - 多行 `a=b\nc=d`（编辑器的 Set-Cookie 片段）
/// - JSON 数组 `[{"name":"a","value":"b"}]`（Cookie-Editor 之类插件导出）
/// - 含 `Cookie:` 前缀的整行
///
/// 值为空的项丢弃；同名后者不覆盖前者（先出现的优先）。
pub fn parse_cookie_text(raw: &str) -> Vec<(String, String)> {
    let mut text = raw.trim().to_string();
    if text.is_empty() {
        return Vec::new();
    }
    // JSON 数组形式
    if text.starts_with('[') {
        if let Ok(arr) = serde_json::from_str::<Value>(&text) {
            let mut out: Vec<(String, String)> = Vec::new();
            for it in arr.as_array().into_iter().flatten() {
                let name = it.get("name").and_then(Value::as_str).unwrap_or("").trim().to_string();
                let val = it.get("value").and_then(Value::as_str).unwrap_or("").trim().to_string();
                if !name.is_empty() && !val.is_empty() && !out.iter().any(|(k, _)| *k == name) {
                    out.push((name, val));
                }
            }
            if !out.is_empty() {
                return out;
            }
        }
    }
    // 去掉整行 `Cookie:` 前缀 / 引号外壳
    if let Some(rest) = text.strip_prefix("Cookie:").or_else(|| text.strip_prefix("cookie:")) {
        text = rest.trim().to_string();
    }
    let text = text.trim_matches(|c| c == '"' || c == '\'').to_string();
    let mut out: Vec<(String, String)> = Vec::new();
    for seg in text.split(|c| c == ';' || c == '\n' || c == '\r') {
        let seg = seg.trim();
        if seg.is_empty() {
            continue;
        }
        let Some((k, v)) = seg.split_once('=') else { continue };
        let k = k.trim().trim_start_matches("$").to_string();
        let val = v.trim().trim_matches('"').to_string();
        if k.is_empty() || val.is_empty() {
            continue;
        }
        // 只接受「cookie 名」形态（避免把 `Cookie: xxx` / 说明文字误当 cookie）
        if !k.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-' || c == '.') {
            continue;
        }
        if !out.iter().any(|(ek, _)| *ek == k) {
            out.push((k, val));
        }
    }
    out
}

/// URL 百分号解码（B 站扫码回调 URL 里的 SESSDATA 等是编码过的）；非法序列原样保留。
pub fn url_decode(s: &str) -> String {
    let b = s.as_bytes();
    let mut out: Vec<u8> = Vec::with_capacity(b.len());
    let mut i = 0usize;
    let hex = |c: u8| -> Option<u8> {
        match c {
            b'0'..=b'9' => Some(c - b'0'),
            b'a'..=b'f' => Some(c - b'a' + 10),
            b'A'..=b'F' => Some(c - b'A' + 10),
            _ => None,
        }
    };
    while i < b.len() {
        if b[i] == b'%' && i + 2 < b.len() {
            if let (Some(h), Some(l)) = (hex(b[i + 1]), hex(b[i + 2])) {
                out.push(h * 16 + l);
                i += 3;
                continue;
            }
        }
        out.push(b[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

/// 解析 URL 查询串成键值对（值已 URL 解码）。
pub fn parse_query(url: &str) -> Vec<(String, String)> {
    let q = url.split_once('?').map(|(_, q)| q).unwrap_or("");
    let q = q.split('#').next().unwrap_or(q);
    q.split('&')
        .filter_map(|seg| {
            let (k, v) = seg.split_once('=')?;
            Some((url_decode(k), url_decode(v)))
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parse_cookie_text_variants() {
        let a = parse_cookie_text("SESSDATA=abc%2Cdef; bili_jct=xyz; DedeUserID=12345");
        assert_eq!(a.len(), 3);
        assert_eq!(a[0], ("SESSDATA".to_string(), "abc%2Cdef".to_string()));
        let b = parse_cookie_text("Cookie: SESSDATA=abc; bili_jct=xyz\n");
        assert_eq!(b.len(), 2);
        let c = parse_cookie_text(r#"[{"name":"SESSDATA","value":"abc"},{"name":"bili_jct","value":"xyz"}]"#);
        assert_eq!(c.len(), 2);
        assert_eq!(c[1], ("bili_jct".to_string(), "xyz".to_string()));
        let d = parse_cookie_text("garbage-line\nSESSDATA=1; SESSDATA=2");
        assert_eq!(d, vec![("SESSDATA".to_string(), "1".to_string())]);
        assert!(parse_cookie_text("").is_empty());
    }

    #[test]
    fn url_decode_and_query() {
        assert_eq!(url_decode("a%2Cb%20c"), "a,b c");
        assert_eq!(url_decode("100%zz"), "100%zz");
        let q = parse_query("https://x/y?DedeUserID=42&SESSDATA=abc%2C1%2Cxyz&bili_jct=kt&gourl=https%3A%2F%2Fwww.bilibili.com");
        let map: std::collections::HashMap<_, _> = q.into_iter().collect();
        assert_eq!(map.get("DedeUserID").map(String::as_str), Some("42"));
        assert_eq!(map.get("SESSDATA").map(String::as_str), Some("abc,1,xyz"));
        assert_eq!(map.get("bili_jct").map(String::as_str), Some("kt"));
    }
}
