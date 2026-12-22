//! 直连引擎（`settings.tube.engine = "direct"`，D-19）：**不经 yt-dlp** 取流。
//!
//! v0.2 路径（2026-12-22，零 crate 新增，出网复用 `ytapi::curl_json` 的 `/usr/bin/curl`）：
//! 1. `GET /`（YouTube 首页）→ 从 ytcfg 里取 `visitorData`（没有它 player 接口会回
//!    `LOGIN_REQUIRED: Sign in to confirm you're not a bot`）。
//!    **不再用 `/watch?v=`**：2026-12-22 实测代理出口被 YouTube 风控时 `/watch` 会 302 到
//!    `google.com/sorry`（429），而首页仍是 200、player 接口照常 `status=OK`；首页取不到再退回 watch；
//! 2. `POST /youtubei/v1/player`（**VISIONOS** 客户端，匿名；yt-dlp 同款）→
//! 3. `streamingData.adaptiveFormats` 里挑 **video(mp4/avc1 ≤ max_height) + audio(mp4/mp4a)** 两条
//!    直链，按 mpv 的 EDL 语法拼成 `edl://…!delay_open,media_type=video…;…;!delay_open,media_type=audio…`
//!    交给 mpv（`ytdl=false`，`http-proxy` 仍由域层下发）；
//!    没有成对 adaptive → 退回 `hlsManifestUrl`（v0.1 路线）；再没有 → `formats` 里 muxed 直链。
//!
//! 为什么是 EDL 而不是 HLS（2026-12-22 真机实测，见 `docs/ADR-002`）：
//! - VISIONOS 的 player 响应**没有 muxed `formats`**，HLS master 经本机代理起播 6–25s 波动，
//!   会撞内核 15s 首帧看门狗（`MPV_NO_FIRST_FRAME`）；
//! - 单独把 googlevideo adaptive 直链给 mpv 会 `HTTP 403`（VISIONOS 直链要求首个请求带有界
//!   `Range`，mpv 默认不带）；
//! - 同一条响应改用 EDL（mpv 内部并行拉两条流）实测首帧 0.9–1.5s；契约 r3 因此允许 `edl://`。
//!
//! 失败（非 OK / 网络 / 无流）只回 `NETWORK`，由域层 `player.rs` 按 D-19 **自动 fallback ytdlp 一次**；
//! 本模块不重试、不写盘、不碰 Keychain（token 不进这里，D-19 直连不依赖账号）。
//! 日志只打 kind / 状态 / 长度：**不打**任何 googlevideo query 与 visitorData。

use std::time::Duration;

use serde_json::{json, Value};

use crate::domain::ytapi;
use crate::error::{codes, AppError};

const HOME_URL: &str = "https://www.youtube.com/?hl=en&gl=US";
const WATCH_BASE: &str = "https://www.youtube.com/watch";
const PLAYER_URL: &str = "https://www.youtube.com/youtubei/v1/player?prettyPrint=false";
/// VISIONOS 客户端 UA（yt-dlp `visionos` 同款；web 系客户端现在都要 PO Token，这个不要）。
/// **取流也必须带同一个 UA**：googlevideo 直链按 UA 签名，mpv 默认 libmpv UA 会 403。
pub const DIRECT_UA: &str = "Mozilla/5.0 (Macintosh; Intel Mac OS X 15_7_3) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15";
const CLIENT_NAME_NUM: &str = "101";
const CLIENT_VERSION: &str = "1.02";
const DEVICE_MODEL: &str = "RealityDevice17,1";
const OS_VERSION: &str = "26.5.23O471";
const CONSENT_COOKIE: &str = "SOCS=CAI";
const TIMEOUT: Duration = Duration::from_secs(15);

#[derive(Debug, Clone, PartialEq)]
pub struct Resolved {
    pub url: String,
    /// `"edl"` | `"hls"` | `"muxed"`（只用于日志 / 排查）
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

/// mpv EDL 的 URL 转义：`%<字节长度>%<原文>`（与内置 `ytdl_hook.lua::edl_escape` 一致）。
fn edl_escape(url: &str) -> String {
    format!("%{}%{}", url.len(), url)
}

fn video_codec(mime: &str) -> &'static str {
    if mime.contains("av01") {
        "av1"
    } else if mime.contains("vp9") || mime.contains("vp09") {
        "vp9"
    } else {
        "h264"
    }
}

fn audio_codec(mime: &str) -> &'static str {
    if mime.contains("opus") {
        "opus"
    } else {
        "aac"
    }
}

/// 挑视频轨：只认 `https://` 直链；优先 `video/mp4` + `avc1`，同优先级按 (height, bitrate) 取高；
/// `max_height > 0` 时过滤掉高于它的格式。
fn pick_video<'a>(adaptive: &'a [Value], max_height: i64) -> Option<&'a Value> {
    let mut best: Option<(u8, i64, i64, &'a Value)> = None;
    for f in adaptive {
        let mt = f.get("mimeType").and_then(Value::as_str).unwrap_or("");
        if !mt.starts_with("video/") {
            continue;
        }
        let Some(url) = f.get("url").and_then(Value::as_str) else {
            continue;
        };
        if !url.starts_with("https://") {
            continue;
        }
        let h = f.get("height").and_then(Value::as_i64).unwrap_or(0);
        if max_height > 0 && h > max_height {
            continue;
        }
        let br = f.get("bitrate").and_then(Value::as_i64).unwrap_or(0);
        let rank = if mt.starts_with("video/mp4") && mt.contains("avc1") {
            2
        } else if mt.starts_with("video/mp4") {
            1
        } else {
            0
        };
        let better = match &best {
            None => true,
            Some((r, bh, bb, _)) => (rank, h, br) > (*r, *bh, *bb),
        };
        if better {
            best = Some((rank, h, br, f));
        }
    }
    best.map(|(_, _, _, f)| f)
}

/// 挑音频轨：优先 `audio/mp4` + `mp4a.40.2`（AAC-LC），同优先级取 bitrate 最高。
fn pick_audio<'a>(adaptive: &'a [Value]) -> Option<&'a Value> {
    let mut best: Option<(u8, i64, &'a Value)> = None;
    for f in adaptive {
        let mt = f.get("mimeType").and_then(Value::as_str).unwrap_or("");
        if !mt.starts_with("audio/") {
            continue;
        }
        let Some(url) = f.get("url").and_then(Value::as_str) else {
            continue;
        };
        if !url.starts_with("https://") {
            continue;
        }
        let br = f.get("bitrate").and_then(Value::as_i64).unwrap_or(0);
        let rank = if mt.starts_with("audio/mp4") && mt.contains("mp4a.40.2") {
            2
        } else if mt.starts_with("audio/mp4") {
            1
        } else {
            0
        };
        let better = match &best {
            None => true,
            Some((r, bb, _)) => (rank, br) > (*r, *bb),
        };
        if better {
            best = Some((rank, br, f));
        }
    }
    best.map(|(_, _, f)| f)
}

/// 秒 → EDL `length=` 文本（整数不带小数点；小数保留 3 位）。
fn fmt_secs(d: f64) -> String {
    if (d.fract()).abs() < 1e-3 {
        format!("{:.0}", d)
    } else {
        format!("{:.3}", d)
    }
}

/// 时长：`videoDetails.lengthSeconds`（字符串/数字）优先，缺省回落视频轨 `approxDurationMs`。
fn duration_secs(doc: &Value, video: &Value) -> Option<f64> {
    let as_num = |v: &Value| -> Option<f64> {
        v.as_f64()
            .or_else(|| v.as_str().and_then(|s| s.trim().parse::<f64>().ok()))
    };
    if let Some(d) = doc
        .pointer("/videoDetails/lengthSeconds")
        .and_then(as_num)
        .filter(|d| d.is_finite() && *d > 0.0)
    {
        return Some(d);
    }
    video
        .get("approxDurationMs")
        .and_then(as_num)
        .filter(|m| m.is_finite() && *m > 0.0)
        .map(|m| m / 1000.0)
}

/// 把 video + audio 两条直链拼成 mpv EDL（`!delay_open` 音视频分离流，等价 ytdl_hook 对
/// yt-dlp `requested_formats` 的拼法）。url 不合法返回 `None`。
fn build_edl(video: &Value, audio: &Value, dur: Option<f64>) -> Option<String> {
    let vu = video.get("url").and_then(Value::as_str)?;
    let au = audio.get("url").and_then(Value::as_str)?;
    if !vu.starts_with("https://") || !au.starts_with("https://") {
        return None;
    }
    let vmt = video.get("mimeType").and_then(Value::as_str).unwrap_or("");
    let amt = audio.get("mimeType").and_then(Value::as_str).unwrap_or("");
    let len = dur.map(|d| format!(",length={}", fmt_secs(d))).unwrap_or_default();
    Some(format!(
        "edl://!new_stream;!no_clip;!no_chapters;!delay_open,media_type=video,codec={};{}{};!new_stream;!no_clip;!no_chapters;!delay_open,media_type=audio,codec={};{}{}",
        video_codec(vmt),
        edl_escape(vu),
        len,
        audio_codec(amt),
        edl_escape(au),
        len,
    ))
}

/// player 响应 → 可播地址。
/// 规则：`adaptiveFormats` 音视频成对 → EDL；否则 `hlsManifestUrl`；否则 `formats`（muxed）
/// 里 ≤ `max_height` 最高的那条；都没有 → 错。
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
    let sd = doc.get("streamingData");
    if let Some(ad) = sd
        .and_then(|s| s.get("adaptiveFormats"))
        .and_then(Value::as_array)
    {
        if let (Some(v), Some(a)) = (pick_video(ad, max_height), pick_audio(ad)) {
            let dur = duration_secs(doc, v);
            if let Some(edl) = build_edl(v, a, dur) {
                return Ok(Resolved {
                    url: edl,
                    kind: "edl",
                });
            }
        }
    }
    if let Some(u) = sd
        .and_then(|s| s.get("hlsManifestUrl"))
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
    if let Some(fs) = sd.and_then(|s| s.get("formats")).and_then(Value::as_array) {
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

/// 取 `visitorData`：先首页（风控时 `/watch` 会 302 到 sorry 页，首页不会），失败再试 watch 页。
fn fetch_visitor_data(vid: &str, proxy: &str) -> Result<String, AppError> {
    let hdrs = [
        ("User-Agent", DIRECT_UA.to_string()),
        ("Cookie", CONSENT_COOKIE.to_string()),
    ];
    let home = ytapi::curl_json("GET", HOME_URL, &hdrs, None, proxy, TIMEOUT)?;
    if home.status == 200 {
        if let Some(v) = extract_visitor_data(&home.body) {
            return Ok(v);
        }
    }
    let watch_url = format!("{WATCH_BASE}?v={vid}&hl=en&gl=US");
    let w = ytapi::curl_json("GET", &watch_url, &hdrs, None, proxy, TIMEOUT)?;
    if w.status == 200 {
        if let Some(v) = extract_visitor_data(&w.body) {
            return Ok(v);
        }
        return Ok(String::new());
    }
    Err(net(format!(
        "direct visitorData HTTP home={} watch={}",
        home.status, w.status
    )))
}

/// 直连取流：首页（拿 visitorData）→ VISIONOS player → 可播地址。失败一律 `NETWORK`（上层 fallback）。
pub fn resolve(vid: &str, proxy: &str, max_height: i64) -> Result<Resolved, AppError> {
    // ① 取 visitorData
    let visitor = fetch_visitor_data(vid, proxy)?;

    // ② player（VISIONOS，匿名）
    let mut client = json!({
        "clientName": "VISIONOS",
        "clientVersion": CLIENT_VERSION,
        "deviceMake": "Apple",
        "deviceModel": DEVICE_MODEL,
        "osName": "visionOS",
        "osVersion": OS_VERSION,
        "userAgent": DIRECT_UA,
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
        ("User-Agent", DIRECT_UA.to_string()),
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
    fn pick_stream_builds_edl_from_adaptive_pair() {
        let doc = json!({
            "playabilityStatus": {"status": "OK"},
            "videoDetails": {"lengthSeconds": "225"},
            "streamingData": {
                "hlsManifestUrl": "https://manifest.googlevideo.com/api/manifest/hls_variant/abc/index.m3u8",
                "adaptiveFormats": [
                    {"itag": 137, "mimeType": "video/mp4; codecs=\"avc1.640028\"", "height": 1080, "bitrate": 3722248, "url": "https://rr1.googlevideo.com/v137"},
                    {"itag": 399, "mimeType": "video/mp4; codecs=\"av01.0.08M.08\"", "height": 1080, "bitrate": 2880562, "url": "https://rr1.googlevideo.com/v399"},
                    {"itag": 136, "mimeType": "video/mp4; codecs=\"avc1.4d401f\"", "height": 720, "bitrate": 1028622, "url": "https://rr1.googlevideo.com/v136"},
                    {"itag": 140, "mimeType": "audio/mp4; codecs=\"mp4a.40.2\"", "bitrate": 130415, "url": "https://rr1.googlevideo.com/a140"},
                    {"itag": 251, "mimeType": "audio/webm; codecs=\"opus\"", "bitrate": 165195, "url": "https://rr1.googlevideo.com/a251"}
                ]
            }
        });
        let r = pick_stream(&doc, 1080).unwrap();
        assert_eq!(r.kind, "edl");
        assert!(r.url.starts_with("edl://"));
        assert!(r.url.contains("!delay_open,media_type=video,codec=h264;"));
        assert!(r.url.contains("!delay_open,media_type=audio,codec=aac;"));
        // 同 1080p 选 avc1（rank 高）；音轨选 mp4a.40.2；length 取 lengthSeconds
        assert!(r.url.contains(&edl_escape("https://rr1.googlevideo.com/v137")));
        assert!(r.url.contains(&edl_escape("https://rr1.googlevideo.com/a140")));
        assert!(r.url.contains(",length=225;"));
        assert!(!r.url.contains("v399"));
        assert!(!r.url.contains("a251"));
        // max_height 过滤
        let r720 = pick_stream(&doc, 720).unwrap();
        assert!(r720.url.contains(&edl_escape("https://rr1.googlevideo.com/v136")));
        assert!(!r720.url.contains("v137"));
    }

    #[test]
    fn pick_stream_falls_back_to_hls_without_adaptive_pair() {
        let doc = json!({
            "playabilityStatus": {"status": "OK"},
            "streamingData": {
                "hlsManifestUrl": "https://manifest.googlevideo.com/api/manifest/hls_variant/abc/index.m3u8",
                "adaptiveFormats": [
                    {"mimeType": "video/mp4; codecs=\"avc1.640028\"", "height": 1080, "url": "https://rr1.googlevideo.com/onlyvideo"}
                ]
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

    #[test]
    fn edl_escape_uses_byte_length_prefix() {
        let u = "https://rr1.googlevideo.com/v?x=1&y=%E4%B8%AD";
        let e = edl_escape(u);
        assert_eq!(e, format!("%{}%{}", u.len(), u));
    }

    /// 真联网手验（默认 ignored；本机有代理时手动跑）：
    /// `YT_PROBE_PROXY=http://127.0.0.1:7890 cargo test --offline -p nemotube live_direct -- --ignored --nocapture`
    #[test]
    #[ignore = "live network"]
    fn live_direct_resolve_returns_playable_url() {
        let proxy = std::env::var("YT_PROBE_PROXY").unwrap_or_default();
        let r = resolve("-HBuql3KSX4", &proxy, 1080).expect("direct resolve");
        println!("kind={} len={}", r.kind, r.url.len());
        assert!(r.kind == "edl" || r.kind == "hls" || r.kind == "muxed");
        assert!(r.url.starts_with("https://") || r.url.starts_with("edl://"));
    }
}
