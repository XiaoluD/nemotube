//! 直连引擎（`settings.tube.engine = "direct"`，D-19）：**不经 yt-dlp** 取流。
//!
//! v0.1 路径（2026-12-22，零 crate 新增，出网复用 `ytapi::curl_json` 的 `/usr/bin/curl`）：
//! 1. `GET /watch?v=<vid>` → 从 ytcfg 里取 `visitorData`（没有它 player 接口会回
//!    `LOGIN_REQUIRED: Sign in to confirm you're not a bot`）；
//! 2. `POST /youtubei/v1/player`（**VISIONOS** 客户端，匿名；yt-dlp 同款）→
//! 3. `streamingData.hlsManifestUrl` 直接交给 mpv（`ytdl=false`，HLS master 自带 1080p 档 + 独立音轨）；
//!    没有 HLS 的老视频 → 回落 `streamingData.formats` 里 muxed（视频+音频）直链，按 `max_height` 取最高。
//!
//! 失败（非 OK / 网络 / 无流）只回 `NETWORK`，由域层 `player.rs` 按 D-19 **自动 fallback ytdlp 一次**；
//! 本模块不重试、不写盘、不碰 Keychain（token 不进这里，D-19 直连不依赖账号）。
//! 日志只打 kind / 状态 / 长度：**不打**任何 googlevideo query 与 visitorData。

use std::time::Duration;

use serde_json::{json, Value};

use crate::domain::ytapi;
use crate::error::{codes, AppError};

const WATCH_BASE: &str = "https://www.youtube.com/watch";
const PLAYER_URL: &str = "https://www.youtube.com/youtubei/v1/player?prettyPrint=false";
/// VISIONOS 客户端 UA（yt-dlp `visionos` 同款；web 系客户端现在都要 PO Token，这个不要）。
const UA: &str = "Mozilla/5.0 (Macintosh; Intel Mac OS X 15_7_3) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15";
const CLIENT_NAME_NUM: &str = "101";
const CLIENT_VERSION: &str = "1.02";
const DEVICE_MODEL: &str = "RealityDevice17,1";
const OS_VERSION: &str = "26.5.23O471";
const CONSENT_COOKIE: &str = "SOCS=CAI";
const TIMEOUT: Duration = Duration::from_secs(15);

#[derive(Debug, Clone, PartialEq)]
pub struct Resolved {
    pub url: String,
    /// `"hls"` | `"muxed"`（只用于日志 / 排查）
    pub kind: &'static str,
}

fn net(detail: impl Into<String>) -> AppError {
    AppError::with_detail(codes::NETWORK, detail)
}

fn trunc(s: &str, max: usize) -> String {
    if s.chars().count() <= max {
        s.to_string()
    } else {
        s.chars().take(max).collect::<String>() + "…"
    }
}

/// 从 watch 页 HTML 里取 `"visitorData":"…"`（ytcfg 内嵌 JSON）。
pub fn extract_visitor_data(html: &str) -> Option<String> {
    let key = "\"visitorData\":\"";
    let start = html.find(key)? + key.len();
    let rest = &html[start..];
    let end = rest.find('"')?;
    let v = &rest[..end];
    if v.is_empty() || v.len() > 512 {
        return None;
    }
    Some(v.to_string())
}

/// player 响应 → 可播地址。
/// 规则：`hlsManifestUrl` 优先；否则 `formats`（muxed）里 ≤ `max_height` 最高的那条；都没有 → 错。
pub fn pick_stream(doc: &Value, max_height: i64) -> Result<Resolved, AppError> {
    let status = doc
        .pointer("/playabilityStatus/status")
        .and_then(Value::as_str)
        .unwrap_or("");
    if status != "OK" {
        let reason = doc
            .pointer("/playabilityStatus/reason")
            .and_then(Value::as_str)
            .unwrap_or("");
        let detail = if reason.is_empty() {
            format!("direct player status={status}")
        } else {
            format!("direct player status={status}: {reason}")
        };
        return Err(net(trunc(&detail, 160)));
    }
    if let Some(u) = doc
        .pointer("/streamingData/hlsManifestUrl")
        .and_then(Value::as_str)
    {
        if u.starts_with("https://") {
            return Ok(Resolved {
                url: u.to_string(),
                kind: "hls",
            });
        }
    }
    let mut best: Option<(i64, String)> = None;
    if let Some(fs) = doc.pointer("/streamingData/formats").and_then(Value::as_array) {
        for f in fs {
            let Some(u) = f.get("url").and_then(Value::as_str) else {
                continue;
            };
            if !u.starts_with("https://") {
                continue;
            }
            let mt = f.get("mimeType").and_then(Value::as_str).unwrap_or("");
            // muxed = 视频 + 音频同一条（mp4 容器且 codecs 同时含 avc1/av01 与 mp4a）
            if !mt.starts_with("video/") || !mt.contains("mp4a") {
                continue;
            }
            let h = f.get("height").and_then(Value::as_i64).unwrap_or(0);
            if max_height > 0 && h > max_height {
                continue;
            }
            if best.as_ref().map(|(bh, _)| h > *bh).unwrap_or(true) {
                best = Some((h, u.to_string()));
            }
        }
    }
    if let Some((_, u)) = best {
        return Ok(Resolved {
            url: u,
            kind: "muxed",
        });
    }
    Err(net("direct: no playable stream in player response"))
}

/// 直连取流：watch 页（拿 visitorData）→ VISIONOS player → 可播地址。失败一律 `NETWORK`（上层 fallback）。
pub fn resolve(vid: &str, proxy: &str, max_height: i64) -> Result<Resolved, AppError> {
    // ① watch 页：只要 visitorData
    let watch_url = format!("{WATCH_BASE}?v={vid}&hl=en&gl=US");
    let watch_hdrs = [
        ("User-Agent", UA.to_string()),
        ("Cookie", CONSENT_COOKIE.to_string()),
    ];
    let w = ytapi::curl_json("GET", &watch_url, &watch_hdrs, None, proxy, TIMEOUT)?;
    if w.status != 200 {
        return Err(net(format!("direct watch HTTP {}", w.status)));
    }
    let visitor = extract_visitor_data(&w.body).unwrap_or_default();

    // ② player（VISIONOS，匿名）
    let mut client = json!({
        "clientName": "VISIONOS",
        "clientVersion": CLIENT_VERSION,
        "deviceMake": "Apple",
        "deviceModel": DEVICE_MODEL,
        "osName": "visionOS",
        "osVersion": OS_VERSION,
        "userAgent": UA,
        "hl": "en",
        "gl": "US",
    });
    if !visitor.is_empty() {
        client["visitorData"] = json!(visitor);
    }
    let body = json!({
        "context": { "client": client },
        "videoId": vid,
        "contentCheckOk": true,
        "racyCheckOk": true,
    });
    let hdrs = [
        ("Content-Type", "application/json".to_string()),
        ("User-Agent", UA.to_string()),
        ("X-YouTube-Client-Name", CLIENT_NAME_NUM.to_string()),
        ("X-YouTube-Client-Version", CLIENT_VERSION.to_string()),
        ("X-Goog-Visitor-Id", visitor),
        ("Cookie", CONSENT_COOKIE.to_string()),
    ];
    let r = ytapi::curl_json("POST", PLAYER_URL, &hdrs, Some(&body.to_string()), proxy, TIMEOUT)?;
    if r.status != 200 {
        return Err(net(format!("direct player HTTP {}", r.status)));
    }
    let doc: Value = serde_json::from_str(&r.body)
        .map_err(|e| net(format!("direct player: invalid json ({e})")))?;
    pick_stream(&doc, max_height)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn extract_visitor_data_reads_ytcfg_value() {
        let html = r#"<script>var ytcfg={"\x22x":1,"visitorData":"CgtYUEp6b3R4YWJj","INNERTUBE_API_KEY":"k"};</script>"#;
        assert_eq!(extract_visitor_data(html).as_deref(), Some("CgtYUEp6b3R4YWJj"));
        assert_eq!(extract_visitor_data("<html></html>"), None);
        assert_eq!(
            extract_visitor_data("\"visitorData\":\"\""),
            None,
            "空值当作没有"
        );
    }

    #[test]
    fn pick_stream_prefers_hls() {
        let doc = json!({
            "playabilityStatus": {"status": "OK"},
            "streamingData": {
                "hlsManifestUrl": "https://manifest.googlevideo.com/api/manifest/hls_variant/abc/index.m3u8",
                "formats": [{"mimeType": "video/mp4; codecs=\"avc1.4d401e, mp4a.40.2\"", "height": 360, "url": "https://rr1.googlevideo.com/v.mp4"}]
            }
        });
        let r = pick_stream(&doc, 1080).unwrap();
        assert_eq!(r.kind, "hls");
        assert!(r.url.contains("hls_variant"));
    }

    #[test]
    fn pick_stream_falls_back_to_best_muxed_under_max_height() {
        let doc = json!({
            "playabilityStatus": {"status": "OK"},
            "streamingData": {
                "formats": [
                    {"mimeType": "video/mp4; codecs=\"avc1.4d401e, mp4a.40.2\"", "height": 360, "url": "https://rr1.googlevideo.com/360.mp4"},
                    {"mimeType": "video/mp4; codecs=\"avc1.64001f, mp4a.40.2\"", "height": 720, "url": "https://rr1.googlevideo.com/720.mp4"},
                    {"mimeType": "video/mp4; codecs=\"avc1.640028, mp4a.40.2\"", "height": 1080, "url": "https://rr1.googlevideo.com/1080.mp4"},
                    {"mimeType": "video/webm; codecs=\"vp9\"", "height": 1440, "url": "https://rr1.googlevideo.com/noaudio.webm"}
                ]
            }
        });
        let r = pick_stream(&doc, 720).unwrap();
        assert_eq!(r.kind, "muxed");
        assert!(r.url.ends_with("/720.mp4"), "≤max_height 取最高；纯视频条目不选");
        let r2 = pick_stream(&doc, 0).unwrap();
        assert!(r2.url.ends_with("/1080.mp4"), "max_height=0 不限");
    }

    #[test]
    fn pick_stream_maps_non_ok_to_network_detail() {
        let doc = json!({"playabilityStatus": {"status": "LOGIN_REQUIRED", "reason": "Sign in to confirm you're not a bot"}});
        let e = pick_stream(&doc, 1080).unwrap_err();
        assert_eq!(e.code, codes::NETWORK);
        assert!(e.detail.as_deref().unwrap_or("").contains("LOGIN_REQUIRED"));
        assert!(e.detail.unwrap().contains("not a bot"));
        let empty = json!({"playabilityStatus": {"status": "OK"}, "streamingData": {}});
        assert_eq!(pick_stream(&empty, 1080).unwrap_err().code, codes::NETWORK);
    }

    /// 真联网手验（默认 ignored；本机有代理时手动跑）：
    /// `YT_PROBE_PROXY=http://127.0.0.1:7890 cargo test --offline -p nemotube live_direct -- --ignored --nocapture`
    #[test]
    #[ignore = "live network"]
    fn live_direct_resolve_returns_playable_url() {
        let proxy = std::env::var("YT_PROBE_PROXY").unwrap_or_default();
        let r = resolve("-HBuql3KSX4", &proxy, 1080).expect("direct resolve");
        println!("kind={} host={}", r.kind, r.url.split('/').nth(2).unwrap_or(""));
        assert!(r.kind == "hls" || r.kind == "muxed");
        assert!(r.url.starts_with("https://"));
    }
}
