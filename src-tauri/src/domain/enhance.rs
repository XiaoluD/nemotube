//! 增强层（IPC.md #26 / DATA-MODEL §6）：`yt_enhance_get` **永不报错**。
//!
//! M1 口径：只读 `cache/enhance/<vid>.json`（TTL 24h 内有效；再按 `settings.tube.enhance` 的开关 / 分类过滤）；
//! 缓存缺失 / 过期 / 损坏 → 返回空结构 `{sb:[], da:{titles:[],thumbs:[]}}`，**不触网**。
//!
//! M2（2026-12-23）：SponsorBlock 真拉取 —— `/api/skipSegments/<prefix>`（`privacy_hash` 默认只发
//! `sha256(vid)` 前 4 位十六进制前缀，关闭才发完整 ID）+ `categories` / `actionTypes`，走 `tube.proxy`，
//! 总超时 4s、不重试；成功后写 `cache/enhance/<vid>.json`（24h TTL），过期拉取失败回旧值。
//! DeArrow 仍未接（设置沿用，返回空）。

use std::time::Duration;

use serde_json::{json, Value};

use crate::domain::{effective_proxy, ytapi};
use crate::error::{codes, AppError};
use crate::model::{DeArrow, EnhanceCache, SkipSegment};
use crate::state::Core;
use crate::store;

/// TTL：24h（`now - fetched_at > 86400` 秒 → 过期）。
pub const ENHANCE_TTL_SECS: i64 = 86_400;
/// SponsorBlock 默认服务器（对齐 MyDouyin `DefaultSponsorBlockURL`）。
const SB_BASE: &str = "https://sponsor.ajay.app";
/// 请求的分类（MyDouyin `sponsorCategories` 同款；`settings` 的 categories 为空时用它）。
const SB_DEFAULT_CATEGORIES: &[&str] = &[
    "sponsor",
    "selfpromo",
    "interaction",
    "intro",
    "outro",
    "preview",
    "padding",
    "music_offtopic",
    "poi_highlight",
    "filler",
    "exclusive_access",
    "jumpscare",
];
const SB_ACTION_TYPES: &str = r#"["skip","mute","poi","full"]"#;

/// 纯 Rust SHA-256（零 crate 新增）；只用来算 SponsorBlock 的 4 位前缀。
fn sha256(data: &[u8]) -> [u8; 32] {
    const K: [u32; 64] = [
        0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
        0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
        0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
        0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
        0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
        0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
        0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
        0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
    ];
    let mut h: [u32; 8] = [
        0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
    ];
    let bit_len = (data.len() as u64) * 8;
    let mut msg = data.to_vec();
    msg.push(0x80);
    while msg.len() % 64 != 56 {
        msg.push(0);
    }
    msg.extend_from_slice(&bit_len.to_be_bytes());
    for chunk in msg.chunks(64) {
        let mut w = [0u32; 64];
        for i in 0..16 {
            w[i] = u32::from_be_bytes([chunk[i * 4], chunk[i * 4 + 1], chunk[i * 4 + 2], chunk[i * 4 + 3]]);
        }
        for i in 16..64 {
            let s0 = w[i - 15].rotate_right(7) ^ w[i - 15].rotate_right(18) ^ (w[i - 15] >> 3);
            let s1 = w[i - 2].rotate_right(17) ^ w[i - 2].rotate_right(19) ^ (w[i - 2] >> 10);
            w[i] = w[i - 16].wrapping_add(s0).wrapping_add(w[i - 7]).wrapping_add(s1);
        }
        let (mut a, mut b, mut c, mut d, mut e, mut f, mut g, mut hh) = (h[0], h[1], h[2], h[3], h[4], h[5], h[6], h[7]);
        for i in 0..64 {
            let s1 = e.rotate_right(6) ^ e.rotate_right(11) ^ e.rotate_right(25);
            let ch = (e & f) ^ (!e & g);
            let t1 = hh.wrapping_add(s1).wrapping_add(ch).wrapping_add(K[i]).wrapping_add(w[i]);
            let s0 = a.rotate_right(2) ^ a.rotate_right(13) ^ a.rotate_right(22);
            let maj = (a & b) ^ (a & c) ^ (b & c);
            let t2 = s0.wrapping_add(maj);
            hh = g;
            g = f;
            f = e;
            e = d.wrapping_add(t1);
            d = c;
            c = b;
            b = a;
            a = t1.wrapping_add(t2);
        }
        h[0] = h[0].wrapping_add(a);
        h[1] = h[1].wrapping_add(b);
        h[2] = h[2].wrapping_add(c);
        h[3] = h[3].wrapping_add(d);
        h[4] = h[4].wrapping_add(e);
        h[5] = h[5].wrapping_add(f);
        h[6] = h[6].wrapping_add(g);
        h[7] = h[7].wrapping_add(hh);
    }
    let mut out = [0u8; 32];
    for (i, v) in h.iter().enumerate() {
        out[i * 4..i * 4 + 4].copy_from_slice(&v.to_be_bytes());
    }
    out
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

/// SponsorBlock 查询键：`privacy_hash=true` → `sha256(vid)` 前 4 位十六进制；否则完整 vid。
fn sb_query_key(vid: &str, privacy_hash: bool) -> String {
    if privacy_hash {
        hex(&sha256(vid.as_bytes())[..2])
    } else {
        vid.to_string()
    }
}

/// 解析 `/api/skipSegments` 回包 → 该 vid 的片段（按起点排序；形状不对的丢弃）。
fn parse_sb(body: &str, vid: &str) -> Option<Vec<SkipSegment>> {
    let v: Value = serde_json::from_str(body).ok()?;
    let arr = v.as_array()?;
    let mut out: Vec<SkipSegment> = Vec::new();
    for video in arr {
        if video.get("videoID").and_then(Value::as_str) != Some(vid) {
            continue;
        }
        let Some(segs) = video.get("segments").and_then(Value::as_array) else {
            continue;
        };
        for s in segs {
            let Some(seg) = s.get("segment").and_then(Value::as_array) else {
                continue;
            };
            if seg.len() != 2 {
                continue;
            }
            let (Some(a), Some(b)) = (seg[0].as_f64(), seg[1].as_f64()) else {
                continue;
            };
            if !a.is_finite() || !b.is_finite() || a < 0.0 || b < a {
                continue;
            }
            let category = s.get("category").and_then(Value::as_str).unwrap_or("").to_string();
            let action = s
                .get("actionType")
                .and_then(Value::as_str)
                .filter(|x| !x.is_empty())
                .unwrap_or("skip")
                .to_string();
            out.push(SkipSegment {
                category,
                s: a,
                e: b,
                uuid: s.get("UUID").and_then(Value::as_str).unwrap_or("").to_string(),
                action,
                extra: Default::default(),
            });
        }
    }
    out.sort_by(|x, y| x.s.partial_cmp(&y.s).unwrap_or(std::cmp::Ordering::Equal));
    Some(out)
}

fn sb_categories(core: &Core) -> Vec<String> {
    let cats = enabled_categories(core);
    if cats.is_empty() {
        SB_DEFAULT_CATEGORIES.iter().map(|s| s.to_string()).collect()
    } else {
        cats
    }
}

/// 拉 SponsorBlock：200 → 片段（可能为空）；404 → 空（该前缀下没片段）；其余 / 网络错 → `None`。
fn fetch_sb(core: &Core, vid: &str) -> Option<Vec<SkipSegment>> {
    let privacy = setting_bool(core, "/tube/enhance/sponsorblock/privacy_hash", true);
    let key = sb_query_key(vid, privacy);
    let cats = serde_json::to_string(&sb_categories(core)).ok()?;
    let url = format!(
        "{}/api/skipSegments/{}?categories={}&actionTypes={}",
        SB_BASE,
        key,
        crate::domain::feed::form_encode(&cats),
        crate::domain::feed::form_encode(SB_ACTION_TYPES)
    );
    let proxy = effective_proxy(core);
    let hdrs = [
        ("Accept", "application/json".to_string()),
        ("User-Agent", crate::domain::engine::DIRECT_UA.to_string()),
    ];
    let r = match ytapi::curl_json("GET", &url, &hdrs, None, &proxy, Duration::from_secs(4)) {
        Ok(r) => r,
        Err(e) => {
            logline!("[yt] sponsorblock fetch failed vid={vid} code={} detail={}", e.code, e.detail.as_deref().unwrap_or(""));
            return None;
        }
    };
    match r.status {
        200 => match parse_sb(&r.body, vid) {
            Some(segs) => {
                logline!("[yt] sponsorblock vid={vid} segments={}", segs.len());
                Some(segs)
            }
            None => {
                logline!("[yt] sponsorblock vid={vid} bad json");
                None
            }
        },
        404 => Some(Vec::new()),
        s => {
            logline!("[yt] sponsorblock vid={vid} HTTP {s}");
            None
        }
    }
}

fn write_cache(core: &Core, vid: &str, cache: &EnhanceCache) -> Result<(), AppError> {
    let Some(path) = store::safe_join(&core.data_root, &format!("cache/enhance/{vid}.json")) else {
        return Err(AppError::with_detail(codes::YTDLP_FAIL_UNKNOWN, "enhance cache path invalid"));
    };
    if let Some(dir) = path.parent() {
        let _ = std::fs::create_dir_all(dir);
    }
    let text = serde_json::to_string(cache)
        .map_err(|e| AppError::with_detail(codes::YTDLP_FAIL_UNKNOWN, format!("encode enhance cache: {e}")))?;
    std::fs::write(&path, text)
        .map_err(|e| AppError::with_detail(codes::YTDLP_FAIL_UNKNOWN, format!("write enhance cache: {e}")))
}

fn is_safe_vid(vid: &str) -> bool {
    !vid.is_empty()
        && vid.len() <= 40
        && vid
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

fn empty_payload() -> Value {
    json!({ "sb": [], "da": { "titles": [], "thumbs": [] } })
}

fn read_cache(core: &Core, vid: &str) -> Option<EnhanceCache> {
    // 一切落盘路径走 safe_join（vid 已过字符白名单，双保险）
    let path = store::safe_join(&core.data_root, &format!("cache/enhance/{vid}.json"))?;
    let raw = std::fs::read_to_string(path).ok()?;
    serde_json::from_str::<EnhanceCache>(&raw).ok()
}

fn setting_bool(core: &Core, pointer: &str, default: bool) -> bool {
    {
        let s = crate::state::settings_lock(core);
        s.pointer(pointer).and_then(|v| v.as_bool()).unwrap_or(default)
    }
}

fn enabled_categories(core: &Core) -> Vec<String> {
    let s = crate::state::settings_lock(core);
    s.pointer("/tube/enhance/sponsorblock/categories")
        .and_then(|v| v.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|c| c.as_str().map(|x| x.to_string()))
                .collect()
        })
        .unwrap_or_default()
}

/// `yt_enhance_get{vid, need?}` → `{sb, da:{titles, thumbs}}`。**永不报错**（任何异常都退化为空结构）。
///
/// `need` 缺省 = 两者都要；`["sb"]` 只给 sb；`["da"]` 只给 da；`[]` 两者都空。
pub fn get(core: &Core, vid: &str, need: Option<Vec<String>>) -> Value {
    let vid = vid.trim();
    if !is_safe_vid(vid) {
        return empty_payload();
    }
    let want_sb = need.as_ref().map(|n| n.iter().any(|x| x == "sb")).unwrap_or(true);
    let want_da = need.as_ref().map(|n| n.iter().any(|x| x == "da")).unwrap_or(true);
    if !want_sb && !want_da {
        return empty_payload();
    }

    let sb_enabled = setting_bool(core, "/tube/enhance/sponsorblock/enabled", true);
    let da_enabled = setting_bool(core, "/tube/enhance/dearrow/enabled", true);
    let da_titles_on = setting_bool(core, "/tube/enhance/dearrow/titles", true);
    let da_thumbs_on = setting_bool(core, "/tube/enhance/dearrow/thumbs", true);

    let now = store::now_secs();
    let mut cache = read_cache(core, vid);
    let fresh = cache
        .as_ref()
        .map(|c| now.saturating_sub(c.fetched_at) <= ENHANCE_TTL_SECS)
        .unwrap_or(false);
    if !fresh && want_sb && sb_enabled {
        // 过期 / 缺失：拉一次 SponsorBlock（失败保留旧值，没有旧值 → 空）
        if let Some(segs) = fetch_sb(core, vid) {
            let old_da = cache.take().map(|c| c.da).unwrap_or_default();
            let c = EnhanceCache {
                vid: vid.to_string(),
                fetched_at: now,
                sb: segs,
                da: old_da,
                ..Default::default()
            };
            if let Err(e) = write_cache(core, vid, &c) {
                logline!("[yt] enhance cache write failed code={} detail={}", e.code, e.detail.as_deref().unwrap_or(""));
            }
            cache = Some(c);
        }
    }
    let Some(cache) = cache else {
        return empty_payload();
    };
    let cats = enabled_categories(core);

    let sb = if want_sb && sb_enabled {
        cache
            .sb
            .into_iter()
            .filter(|seg| cats.is_empty() || cats.contains(&seg.category))
            .collect::<Vec<_>>()
    } else {
        Vec::new()
    };

    let da = if want_da && da_enabled {
        let DeArrow { titles, thumbs, extra } = cache.da;
        DeArrow {
            titles: if da_titles_on { titles } else { Vec::new() },
            thumbs: if da_thumbs_on { thumbs } else { Vec::new() },
            extra,
        }
    } else {
        DeArrow::default()
    };

    json!({ "sb": sb, "da": da })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn safe_vid_rejects_traversal() {
        assert!(is_safe_vid("dQw4w9WgXcQ"));
        assert!(is_safe_vid("enhance_demo"));
        assert!(!is_safe_vid(""));
        assert!(!is_safe_vid("../../settings"));
        assert!(!is_safe_vid("a/b"));
        assert!(!is_safe_vid("a.json"));
        assert!(!is_safe_vid(&"x".repeat(41)));
    }

    #[test]
    fn empty_payload_shape() {
        let v = empty_payload();
        assert_eq!(v, json!({"sb": [], "da": {"titles": [], "thumbs": []}}));
    }

    #[test]
    fn sha256_known_vectors() {
        assert_eq!(
            hex(&sha256(b"abc")),
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        );
        assert_eq!(
            hex(&sha256(b"")),
            "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"
        );
        // dQw4w9WgXcQ 的 4 位前缀（与 SponsorBlock 隐私查询一致）
        assert_eq!(sb_query_key("dQw4w9WgXcQ", true).len(), 4);
        assert_eq!(sb_query_key("dQw4w9WgXcQ", false), "dQw4w9WgXcQ");
    }

    #[test]
    fn parse_sponsorblock_reply() {
        let body = r#"[
          {"videoID":"aaaaaaaaaaa","segments":[{"UUID":"u1","category":"sponsor","actionType":"skip","segment":[10.5,25]}]},
          {"videoID":"dQw4w9WgXcQ","segments":[
            {"UUID":"b","category":"intro","segment":[0,5]},
            {"UUID":"a","category":"sponsor","actionType":"skip","segment":[30.2,45]},
            {"UUID":"bad","category":"sponsor","segment":[9,1]}
          ]}
        ]"#;
        let segs = parse_sb(body, "dQw4w9WgXcQ").expect("parse");
        assert_eq!(segs.len(), 2, "别的 vid 与非法片段丢弃");
        assert_eq!(segs[0].uuid, "b");
        assert_eq!(segs[0].action, "skip", "缺省 actionType = skip");
        assert_eq!(segs[0].s, 0.0);
        assert_eq!(segs[0].e, 5.0);
        assert_eq!(segs[1].category, "sponsor");
        assert_eq!(segs[1].s, 30.2);
    }
}
