//! 分享链接解析（触网）：把 B 站 / 抖音的分享短链与 `av` 号解析成可播放规范链接。
//!
//! `yt_resolve_link{text}` 入参可以是整段分享文案（含「【标题】 https://b23.tv/xxxx」之类）或裸链接：
//! 1. 抽出第一个 `http(s)://…`（没有 scheme 的裸域名如 `b23.tv/abc` 自动补 `https://`）；
//! 2. 主机必须在已知分享 / 主站域内（防 SSRF / 当任意重定向器用）；
//! 3. 本地 `url::parse_url` 已能识别（规范链接）直接返回；
//! 4. 否则 `/usr/bin/curl -L -r 0-0 -w %{url_effective}` 跟随重定向（≤5 跳）拿终点 → 再 `parse_url`；
//! 5. B 站 `av<aid>` → `bili::bvid_by_aid` 转 `BV…`。
//!
//! 任何失败回 `URL_INVALID`（detail 只带稳定短句，不带原始 URL 的 query）。

use std::process::{Command, Stdio};

use serde_json::{json, Value};

use crate::domain::{bili, douyin, url as urlmod, NetEnv};
use crate::error::{codes, AppError};

const SHARE_HOSTS: [&str; 11] = [
    "b23.tv",
    "bili2233.cn",
    "bilibili.com",
    "www.bilibili.com",
    "m.bilibili.com",
    "v.douyin.com",
    "douyin.com",
    "www.douyin.com",
    "m.douyin.com",
    "iesdouyin.com",
    "www.iesdouyin.com",
];

fn invalid(detail: impl Into<String>) -> AppError {
    AppError::with_detail(codes::URL_INVALID, detail)
}

/// 从分享文案里抽第一个 http(s) URL（截到空白；去尾部中文/英文标点）。
pub fn extract_url(text: &str) -> Option<String> {
    let t = text.trim();
    if t.is_empty() {
        return None;
    }
    // 在原文里找 "http://" / "https://" 起点
    let lower = t.to_ascii_lowercase();
    let start = lower.find("http://").or_else(|| lower.find("https://"));
    if let Some(i) = start {
        let tail = &t[i..];
        let end = tail
            .char_indices()
            .find(|(_, c)| c.is_whitespace() || c.is_control() || "，。！？、；：（）【】「」\"'<>“”".contains(*c))
            .map(|(idx, _)| idx)
            .unwrap_or(tail.len());
        let u = tail[..end].trim_end_matches(['.', ',', ')', ']', ';', '!']);
        if u.len() > 8 {
            return Some(u.to_string());
        }
    }
    // 裸域名（第一个 token 含 '.' 且像 host）
    let token = t.split_whitespace().next().unwrap_or("");
    let host = token.split('/').next().unwrap_or("").split(':').next().unwrap_or("").to_ascii_lowercase();
    if !host.is_empty() && host.contains('.') && SHARE_HOSTS.contains(&host.as_str()) {
        return Some(format!("https://{token}"));
    }
    None
}

fn host_of(url: &str) -> String {
    let rest = match url.find("://") {
        Some(i) => &url[i + 3..],
        None => url,
    };
    rest.split(['/', '?']).next().unwrap_or("").split(':').next().unwrap_or("").to_ascii_lowercase()
}

fn is_bili_host(host: &str) -> bool {
    host == "b23.tv" || host == "bili2233.cn" || host.ends_with("bilibili.com")
}

/// 跟随重定向取终点 URL（只读 1 字节；`curl -L`）。
fn follow_redirects(proxy: &str, url: &str, host: &str) -> Result<String, AppError> {
    let ua = if is_bili_host(host) { bili::UA } else { douyin::UA };
    let referer = if is_bili_host(host) {
        "https://www.bilibili.com/"
    } else {
        "https://www.douyin.com/"
    };
    let mut args: Vec<String> = vec![
        "-sS".into(),
        "-L".into(),
        "--max-redirs".into(),
        "5".into(),
        "--max-time".into(),
        "12".into(),
        "--connect-timeout".into(),
        "8".into(),
        "-r".into(),
        "0-0".into(),
        "-o".into(),
        "/dev/null".into(),
        "-w".into(),
        "%{url_effective}".into(),
        "-A".into(),
        ua.to_string(),
        "-e".into(),
        referer.to_string(),
    ];
    let p = proxy.trim();
    if !p.is_empty() {
        args.push("--proxy".into());
        args.push(p.to_string());
    }
    args.push(url.to_string());
    let out = Command::new(crate::platform::CURL)
        .args(&args)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .output()
        .map_err(|_| AppError::with_detail(codes::NETWORK, "share resolve: curl spawn failed"))?;
    if !out.status.success() {
        let code = out.status.code().unwrap_or(-1);
        if (code == 5 || code == 7) && !p.is_empty() {
            return Err(AppError::with_detail(codes::PROXY_UNREACHABLE, format!("curl exit {code}")));
        }
        return Err(AppError::with_detail(codes::NETWORK, format!("share resolve curl exit {code}")));
    }
    let eff = String::from_utf8_lossy(&out.stdout).trim().to_string();
    if eff.starts_with("http://") || eff.starts_with("https://") {
        Ok(eff)
    } else {
        Err(AppError::with_detail(codes::NETWORK, "share resolve: empty redirect target"))
    }
}

/// 从 B 站 URL 里取 `av<aid>`（`/video/av80433022`）。
pub fn av_aid_of(url: &str) -> Option<i64> {
    let lower = url.to_ascii_lowercase();
    let idx = lower.find("/video/av")?;
    let rest = &url[idx + "/video/av".len()..];
    let digits: String = rest.chars().take_while(|c| c.is_ascii_digit()).collect();
    if digits.is_empty() {
        return None;
    }
    digits.parse::<i64>().ok()
}

/// `yt_resolve_link{text}` → `{kind, id, url}`（解析成功必为 `kind:"video"` 且 `id` 可播）。
pub fn resolve_link(core: &dyn NetEnv, text: &str) -> Result<Value, AppError> {
    let raw = extract_url(text).ok_or_else(|| invalid("no link found in text"))?;
    let host = host_of(&raw);
    if !SHARE_HOSTS.contains(&host.as_str()) {
        return Err(invalid("unsupported share link host"));
    }
    // 1) 本地已识别（规范链接）
    let p = urlmod::parse_url(&raw);
    if p.is_playable() {
        return Ok(p.to_json());
    }
    // 2) 跟随重定向
    let proxy = core.net_proxy();
    let eff = follow_redirects(&proxy, &raw, &host)?;
    let p2 = urlmod::parse_url(&eff);
    if p2.is_playable() {
        return Ok(p2.to_json());
    }
    // 3) B 站 av 号 → bvid
    if let Some(aid) = av_aid_of(&eff).or_else(|| av_aid_of(&raw)) {
        let bvid = bili::bvid_by_aid(core, aid)?;
        return Ok(json!({
            "kind": "video",
            "id": bili::prefixed(&bvid),
            "url": format!("https://www.bilibili.com/video/{bvid}"),
        }));
    }
    Err(invalid("share link did not resolve to a playable video"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn extracts_first_url_from_share_text() {
        assert_eq!(
            extract_url("【标题】 https://b23.tv/abcdefg 看看这个"),
            Some("https://b23.tv/abcdefg".to_string())
        );
        assert_eq!(
            extract_url("复制打开抖音，看看【xx的作品】 https://v.douyin.com/iRNBho6u/ 很不错"),
            Some("https://v.douyin.com/iRNBho6u/".to_string())
        );
        assert_eq!(extract_url("b23.tv/abc123"), Some("https://b23.tv/abc123".to_string()));
        assert_eq!(extract_url("https://www.bilibili.com/video/BV1VxU8zmEXE?p=2。"), Some("https://www.bilibili.com/video/BV1VxU8zmEXE?p=2".to_string()));
        assert_eq!(extract_url("no link here"), None);
        assert_eq!(extract_url(""), None);
    }

    #[test]
    fn av_aid_extraction() {
        assert_eq!(av_aid_of("https://www.bilibili.com/video/av80433022/?p=1"), Some(80433022));
        assert_eq!(av_aid_of("https://www.bilibili.com/video/AV80433022"), Some(80433022));
        assert_eq!(av_aid_of("https://www.bilibili.com/video/BV1VxU8zmEXE"), None);
        assert_eq!(av_aid_of("https://www.bilibili.com/video/av"), None);
    }

    #[test]
    fn host_helpers() {
        assert_eq!(host_of("https://www.bilibili.com/video/BV1?x=1"), "www.bilibili.com");
        assert_eq!(host_of("https://b23.tv/abc"), "b23.tv");
        assert!(is_bili_host("b23.tv"));
        assert!(is_bili_host("m.bilibili.com"));
        assert!(!is_bili_host("v.douyin.com"));
    }
}
