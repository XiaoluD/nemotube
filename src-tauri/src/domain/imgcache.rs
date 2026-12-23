//! 缩略图 / 头像缓存（自定义协议 `ntimg://` 的后端）。
//!
//! 为什么不让 webview 直接 `<img src="https://i.ytimg.com/…">`：macOS 的 WKWebView 不走应用
//! `tube.proxy`，直连环境/代理环境下都会裂图；也不能保证 hotlink。这里统一由 Rust 走
//! `/usr/bin/curl`（带 `effective_proxy`）取图 → 落盘 `<data_root>/imgcache/`（7 天 TTL）→
//! 以 `ntimg://localhost/...` 返回。
//!
//! 路径约定（前端 `web/src/core/format.ts::imgSrc` 生成）：
//! - `/v/<vid>`   视频封面：先试 `maxresdefault.jpg`（1280×720），404/过小 → `mqdefault.jpg`（320×180）；
//! - `/g/<b64url>` 任意头像 / 频道图：`b64url` 是原 `https://` URL，主机必须命中白名单
//!   （`i.ytimg.com` / `yt3.ggpht.com` / `yt3.googleusercontent.com` / …），防止被当任意代理用。
//!
//! 失败（网络 / 404 / 非图片）→ `None`（协议回 404，前端 `<img>` onError 回落到首字/渐变占位）。

use std::path::PathBuf;
use std::process::Command;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{Duration, SystemTime};

use crate::domain::{b64, bili, douyin, engine, settings, sysproxy};
use crate::state::Core;

const CURL: &str = "/usr/bin/curl";
const TIMEOUT_SECS: &str = "12";
const MAX_AGE: Duration = Duration::from_secs(7 * 24 * 3600);
const MIN_BYTES: usize = 512;

static SEQ: AtomicU64 = AtomicU64::new(0);

fn fnv64(bytes: &[u8]) -> u64 {
    let mut h: u64 = 0xcbf2_9ce4_8422_2325;
    for b in bytes {
        h ^= *b as u64;
        h = h.wrapping_mul(0x0000_0100_0000_01b3);
    }
    h
}

fn allowed_host(host: &str) -> bool {
    let h = host.to_ascii_lowercase();
    const DOMAINS: [&str; 8] = [
        "ytimg.com",
        "ggpht.com",
        "googleusercontent.com",
        "youtube.com",
        // v1.7：B 站图床（i0/i1/i2.hdslb.com、archive.biliimg.com …）
        "hdslb.com",
        "biliimg.com",
        // v1.7：抖音图床（p3-pc.douyinpic.com 头像 / 封面、p26-sign.douyinpic.com 热榜封面 …）
        "douyinpic.com",
        "byteimg.com",
    ];
    DOMAINS
        .iter()
        .any(|d| h == *d || (h.len() > d.len() + 1 && h.ends_with(d) && h.as_bytes()[h.len() - d.len() - 1] == b'.'))
}

/// 图床按域选 UA / Referer（B 站封面校验 Referer；抖音图床带桌面 UA）。
fn fetch_origin_headers(url: &str) -> (&'static str, &'static str) {
    let rest = url.strip_prefix("https://").unwrap_or(url);
    let host = rest.split('/').next().unwrap_or("").split(':').next().unwrap_or("").to_ascii_lowercase();
    let ends = |d: &str| host == d || host.ends_with(&format!(".{d}"));
    if ends("hdslb.com") || ends("biliimg.com") {
        (bili::UA, "https://www.bilibili.com/")
    } else if ends("douyinpic.com") || ends("byteimg.com") {
        (douyin::UA, "https://www.douyin.com/")
    } else {
        (engine::DIRECT_UA, "https://www.youtube.com/")
    }
}

/// `b64url` → 允许抓取的 https URL（主机白名单）。
pub fn decode_target(arg: &str) -> Option<String> {
    let raw = b64::decode(arg)?;
    let url = String::from_utf8(raw).ok()?;
    if !url.starts_with("https://") || url.len() > 1024 {
        return None;
    }
    if url.chars().any(|c| c.is_whitespace() || c.is_control()) {
        return None;
    }
    let rest = &url["https://".len()..];
    let host = rest.split('/').next()?.split(':').next()?;
    if host.is_empty() || !allowed_host(host) {
        return None;
    }
    Some(url)
}

/// 协议路径 → `(缓存键, 候选 URL 列表)`。
pub fn resolve_target(path: &str) -> Option<(String, Vec<String>)> {
    let path = path.trim_start_matches('/');
    let (kind, arg) = path.split_once('/')?;
    match kind {
        "v" => {
            let vid = arg;
            if vid.len() != 11 || !vid.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_') {
                return None;
            }
            Some((
                format!("v_{vid}"),
                vec![
                    format!("https://i.ytimg.com/vi/{vid}/maxresdefault.jpg"),
                    format!("https://i.ytimg.com/vi/{vid}/mqdefault.jpg"),
                ],
            ))
        }
        "g" => {
            let url = decode_target(arg)?;
            Some((format!("g_{:016x}", fnv64(url.as_bytes())), vec![url]))
        }
        _ => None,
    }
}

fn sniff_mime(bytes: &[u8]) -> &'static str {
    if bytes.starts_with(&[0xff, 0xd8, 0xff]) {
        "image/jpeg"
    } else if bytes.starts_with(&[0x89, b'P', b'N', b'G']) {
        "image/png"
    } else if bytes.len() > 12 && &bytes[0..4] == b"RIFF" && &bytes[8..12] == b"WEBP" {
        "image/webp"
    } else {
        "application/octet-stream"
    }
}

fn cache_path(core: &Core, key: &str) -> PathBuf {
    core.data_root.join("imgcache").join(key)
}

fn read_fresh(p: &PathBuf) -> Option<Vec<u8>> {
    let meta = std::fs::metadata(p).ok()?;
    if meta.len() < MIN_BYTES as u64 {
        return None;
    }
    let modified = meta.modified().ok()?;
    let age = SystemTime::now().duration_since(modified).unwrap_or_default();
    if age > MAX_AGE {
        return None;
    }
    std::fs::read(p).ok()
}

fn fetch_bytes(url: &str, proxy: &str) -> Option<Vec<u8>> {
    let tmp = std::env::temp_dir().join(format!(
        "ntimg-{}-{}.bin",
        std::process::id(),
        SEQ.fetch_add(1, Ordering::Relaxed)
    ));
    let mut cmd = Command::new(CURL);
    cmd.args(["-sS", "-L", "--max-time", TIMEOUT_SECS, "-o"])
        .arg(&tmp)
        .arg("-w")
        .arg("%{http_code}");
    let p = proxy.trim();
    if !p.is_empty() {
        cmd.arg("--proxy").arg(p);
    }
    let (ua, referer) = fetch_origin_headers(url);
    cmd.arg("-A").arg(ua).arg("-H").arg(format!("Referer: {referer}"));
    cmd.arg(url);
    let out = cmd.output().ok()?;
    let code = String::from_utf8_lossy(&out.stdout).trim().to_string();
    let bytes = std::fs::read(&tmp).ok();
    let _ = std::fs::remove_file(&tmp);
    if code != "200" {
        return None;
    }
    let b = bytes?;
    if b.len() < MIN_BYTES {
        return None;
    }
    Some(b)
}

/// 协议入口：`ntimg://localhost/<path>` 的 `<path>` → `(bytes, mime)`；`None` = 404。
pub fn handle(core: &Core, path: &str) -> Option<(Vec<u8>, &'static str)> {
    let (key, urls) = resolve_target(path)?;
    let file = cache_path(core, &key);
    if let Some(bytes) = read_fresh(&file) {
        let mime = sniff_mime(&bytes);
        return Some((bytes, mime));
    }
    let snap = core.settings_snapshot();
    let proxy = sysproxy::effective_proxy(&settings::tube_str(&snap, "proxy"));
    for url in urls {
        if let Some(bytes) = fetch_bytes(&url, &proxy) {
            let mime = sniff_mime(&bytes);
            if mime == "application/octet-stream" {
                continue;
            }
            if let Some(dir) = file.parent() {
                let _ = std::fs::create_dir_all(dir);
            }
            let tmp = file.with_extension(format!("tmp{}", SEQ.fetch_add(1, Ordering::Relaxed)));
            if std::fs::write(&tmp, &bytes).is_ok() {
                let _ = std::fs::rename(&tmp, &file);
            }
            return Some((bytes, mime));
        }
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn thumb_path_resolves_with_fallback_chain() {
        let (key, urls) = resolve_target("/v/dQw4w9WgXcQ").unwrap();
        assert_eq!(key, "v_dQw4w9WgXcQ");
        assert_eq!(urls.len(), 2);
        assert!(urls[0].ends_with("/maxresdefault.jpg"));
        assert!(urls[1].ends_with("/mqdefault.jpg"));
        assert!(resolve_target("/v/short").is_none());
        assert!(resolve_target("/x/abc").is_none());
        assert!(resolve_target("/v/dQw4w9WgXcQ/extra").is_none());
    }

    #[test]
    fn generic_url_requires_allowlisted_https_host() {
        let enc = |u: &str| b64::encode(u.as_bytes()).replace('+', "-").replace('/', "_").replace('=', "");
        let ok = resolve_target(&format!("/g/{}", enc("https://yt3.ggpht.com/a/abc=s88")));
        assert!(ok.is_some());
        let ok2 = resolve_target(&format!("/g/{}", enc("https://i.ytimg.com/vi/x/hq720.jpg")));
        assert!(ok2.is_some());
        let ok3 = resolve_target(&format!("/g/{}", enc("https://i0.hdslb.com/bfs/archive/a.jpg")));
        assert!(ok3.is_some());
        let ok4 = resolve_target(&format!("/g/{}", enc("https://p3-pc-sign.douyinpic.com/a.jpeg?x=1")));
        assert!(ok4.is_some());
        for bad in [
            "http://i.ytimg.com/a.jpg",
            "https://evil.example.com/a.jpg",
            "https://i.ytimg.com.evil.com/a.jpg",
            "https://notytimg.com/a.jpg",
            "file:///etc/passwd",
        ] {
            assert!(
                resolve_target(&format!("/g/{}", enc(bad))).is_none(),
                "must reject {bad}"
            );
        }
    }

    #[test]
    fn sniff_mime_reads_magic_bytes() {
        assert_eq!(sniff_mime(&[0xff, 0xd8, 0xff, 0xe0]), "image/jpeg");
        assert_eq!(sniff_mime(&[0x89, b'P', b'N', b'G', 1]), "image/png");
        assert_eq!(sniff_mime(b"RIFF____WEBPVP8 "), "image/webp");
        assert_eq!(sniff_mime(b"<html>"), "application/octet-stream");
    }

    #[test]
    fn allowed_host_matches_subdomains_only() {
        assert!(allowed_host("i.ytimg.com"));
        assert!(allowed_host("yt3.ggpht.com"));
        assert!(allowed_host("yt3.googleusercontent.com"));
        assert!(!allowed_host("evil.com"));
        assert!(!allowed_host("notytimg.com"));
        assert!(!allowed_host("i.ytimg.com.evil.com"));
        // v1.7：B 站 / 抖音图床
        assert!(allowed_host("i0.hdslb.com"));
        assert!(allowed_host("p3-pc-sign.douyinpic.com"));
        assert!(allowed_host("p3-pc.douyinpic.com"));
        assert!(!allowed_host("hdslb.com.evil.com"));
        assert!(!allowed_host("notdouyinpic.com"));
        assert_eq!(fetch_origin_headers("https://i0.hdslb.com/a.jpg").0, bili::UA);
        assert_eq!(fetch_origin_headers("https://p3-pc.douyinpic.com/a.jpeg").0, douyin::UA);
        assert_eq!(fetch_origin_headers("https://i.ytimg.com/vi/x/a.jpg").0, engine::DIRECT_UA);
    }
}
