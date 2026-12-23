//! URL 解析（**纯本地、不触网**）：`yt_parse_url`、`yt_play{url}` 的规范化、`yt_add_source{url}` 的 kind 判定。
//!
//! - 输入白名单 5 域：`youtube.com` / `www.youtube.com` / `m.youtube.com` / `youtu.be` / `music.youtube.com`
//!   （`googlevideo.com` 只作载流地址，不作输入）；
//! - 识别：`watch?v=<11位>`、`youtu.be/<11位>`、`shorts/<11位>`、`live/<11位>`、`channel/<id>`、
//!   `@handle`（含裸 `@handle`）、`playlist?list=`；
//! - v1.7：另识别 B 站（`bilibili.com` `/video/BV…` → `id = "bili:BV…"`）与抖音
//!   （`douyin.com` / `iesdouyin.com` `/video/<id>` / `modal_id=` → `id = "dy:<id>"`）；
//!   短链（b23.tv / v.douyin.com）与 B 站 `av` 号不本地猜 → `unknown`（由 `share::resolve_link` 触网解析）；
//! - `kind = "unknown"` 是正常返回，不是错误。

use serde_json::{json, Value};

use crate::domain::{bili, douyin};
use crate::error::{codes, AppError};

pub const ALLOWED_HOSTS: [&str; 5] = [
    "youtube.com",
    "www.youtube.com",
    "m.youtube.com",
    "youtu.be",
    "music.youtube.com",
];

/// B 站主站 / 移动站（`/video/BV…`）。
pub const BILI_HOSTS: [&str; 3] = ["bilibili.com", "www.bilibili.com", "m.bilibili.com"];
/// 抖音主站 / 移动站 / 分享页（`/video/<id>`、`modal_id=`）。
pub const DOUYIN_HOSTS: [&str; 6] = [
    "douyin.com",
    "www.douyin.com",
    "m.douyin.com",
    "v.douyin.com",
    "iesdouyin.com",
    "www.iesdouyin.com",
];

/// 任意可播放 vid：11 位 YouTube 或带前缀的 B 站 / 抖音 ID。
pub fn is_any_vid(s: &str) -> bool {
    is_vid(s) || bili::is_bili_vid(s) || douyin::is_dy_vid(s)
}

/// `yt_parse_url` 出参：`{ kind, id, url }`。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ParsedUrl {
    /// `video` | `shorts` | `live` | `channel` | `playlist` | `unknown`
    pub kind: &'static str,
    pub id: Option<String>,
    /// 规范化后的 URL（unknown → None）。
    pub url: Option<String>,
}

impl ParsedUrl {
    fn unknown() -> Self {
        ParsedUrl {
            kind: "unknown",
            id: None,
            url: None,
        }
    }

    /// 可播放：video / shorts / live 且 id 是 11 位 vid。
    pub fn is_playable(&self) -> bool {
        matches!(self.kind, "video" | "shorts" | "live") && self.id.is_some()
    }

    pub fn to_json(&self) -> Value {
        json!({ "kind": self.kind, "id": self.id, "url": self.url })
    }
}

/// 11 位 YouTube 视频 ID：`[A-Za-z0-9_-]{11}`。
pub fn is_vid(s: &str) -> bool {
    s.len() == 11 && s.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

fn is_channel_id(s: &str) -> bool {
    s.len() >= 10
        && s.len() <= 64
        && s.starts_with("UC")
        && s.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

fn is_handle(handle: &str) -> bool {
    !handle.is_empty()
        && handle.len() <= 100
        && handle
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'.' || b == b'-' || b == b'_')
}

fn is_list_id(s: &str) -> bool {
    !s.is_empty()
        && s.len() <= 128
        && s.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

fn channel_by_handle(handle: &str) -> ParsedUrl {
    if !is_handle(handle) {
        return ParsedUrl::unknown();
    }
    ParsedUrl {
        kind: "channel",
        id: Some(format!("@{handle}")),
        url: Some(format!("https://www.youtube.com/@{handle}")),
    }
}

fn playlist_by_id(list: &str) -> ParsedUrl {
    if !is_list_id(list) {
        return ParsedUrl::unknown();
    }
    ParsedUrl {
        kind: "playlist",
        id: Some(list.to_string()),
        url: Some(format!("https://www.youtube.com/playlist?list={list}")),
    }
}

fn video_by_id(kind: &'static str, id: &str, canonical: String) -> ParsedUrl {
    ParsedUrl {
        kind,
        id: Some(id.to_string()),
        url: Some(canonical),
    }
}

fn query_get<'a>(query: &'a str, key: &str) -> Option<&'a str> {
    for pair in query.split('&') {
        if let Some((k, v)) = pair.split_once('=') {
            if k == key && !v.is_empty() {
                return Some(v);
            }
        }
    }
    None
}

/// 解析用户输入（URL / 裸 `@handle` / 裸域名）→ `ParsedUrl`。**不触网**。
pub fn parse_url(text: &str) -> ParsedUrl {
    let t = text.trim();
    if t.is_empty() || t.len() > 2048 || t.chars().any(|c| c.is_whitespace() || c.is_control()) {
        return ParsedUrl::unknown();
    }
    // 裸 `@handle`
    if let Some(handle) = t.strip_prefix('@') {
        return channel_by_handle(handle);
    }
    // 裸白名单域名（无 scheme）→ 补 https://；其它一律 unknown
    let owned: String;
    let with_scheme: &str = if t.contains("://") {
        t
    } else {
        let head = t.split('/').next().unwrap_or("");
        let host = head.split(':').next().unwrap_or("").to_ascii_lowercase();
        if ALLOWED_HOSTS.contains(&host.as_str())
            || BILI_HOSTS.contains(&host.as_str())
            || DOUYIN_HOSTS.contains(&host.as_str())
        {
            owned = format!("https://{t}");
            &owned
        } else {
            return ParsedUrl::unknown();
        }
    };

    let Some(scheme_end) = with_scheme.find("://") else {
        return ParsedUrl::unknown();
    };
    let scheme = with_scheme[..scheme_end].to_ascii_lowercase();
    if scheme != "http" && scheme != "https" {
        return ParsedUrl::unknown();
    }
    let rest = &with_scheme[scheme_end + 3..];
    let rest = rest.split('#').next().unwrap_or("");
    let (authority, tail) = match rest.find(['/', '?']) {
        Some(i) => (&rest[..i], &rest[i..]),
        None => (rest, ""),
    };
    if authority.contains('@') {
        return ParsedUrl::unknown();
    }
    let host = authority.to_ascii_lowercase();
    let (path, query) = match tail.find('?') {
        Some(i) => (&tail[..i], &tail[i + 1..]),
        None => (tail, ""),
    };
    let segs: Vec<&str> = path.split('/').filter(|s| !s.is_empty()).collect();

    // v1.7：B 站 / 抖音
    if BILI_HOSTS.contains(&host.as_str()) {
        if let Some(bv) = segs.get(1).copied().filter(|s| bili::is_bvid(s)) {
            if segs.first().copied() == Some("video") {
                return video_by_id(
                    "video",
                    &bili::prefixed(bv),
                    format!("https://www.bilibili.com/video/{bv}"),
                );
            }
        }
        return ParsedUrl::unknown();
    }
    if DOUYIN_HOSTS.contains(&host.as_str()) {
        let seg0 = segs.first().copied().unwrap_or("");
        let vid = match seg0 {
            "video" => segs.get(1).copied(),
            "share" if segs.get(1).copied() == Some("video") => segs.get(2).copied(),
            _ => None,
        };
        if let Some(id) = vid.filter(|s| douyin::is_aweme_id(s)) {
            return video_by_id(
                "video",
                &douyin::prefixed(id),
                format!("https://www.douyin.com/video/{id}"),
            );
        }
        if host != "v.douyin.com" {
            if let Some(mid) = query_get(query, "modal_id").filter(|s| douyin::is_aweme_id(s)) {
                return video_by_id(
                    "video",
                    &douyin::prefixed(mid),
                    format!("https://www.douyin.com/video/{mid}"),
                );
            }
        }
        return ParsedUrl::unknown();
    }
    if !ALLOWED_HOSTS.contains(&host.as_str()) {
        return ParsedUrl::unknown();
    }

    // youtu.be/<11位>
    if host == "youtu.be" {
        if segs.len() == 1 && is_vid(segs[0]) {
            let id = segs[0];
            return video_by_id(
                "video",
                id,
                format!("https://www.youtube.com/watch?v={id}"),
            );
        }
        return ParsedUrl::unknown();
    }

    match segs.first().copied() {
        Some("watch") => {
            if let Some(v) = query_get(query, "v") {
                if is_vid(v) {
                    return video_by_id(
                        "video",
                        v,
                        format!("https://www.youtube.com/watch?v={v}"),
                    );
                }
                return ParsedUrl::unknown();
            }
            if let Some(list) = query_get(query, "list") {
                return playlist_by_id(list);
            }
            ParsedUrl::unknown()
        }
        Some("shorts") => match segs.get(1).copied().filter(|s| is_vid(s)) {
            Some(id) => video_by_id("shorts", id, format!("https://www.youtube.com/shorts/{id}")),
            None => ParsedUrl::unknown(),
        },
        Some("live") => match segs.get(1).copied().filter(|s| is_vid(s)) {
            Some(id) => video_by_id("live", id, format!("https://www.youtube.com/live/{id}")),
            None => ParsedUrl::unknown(),
        },
        Some("channel") => match segs.get(1).copied().filter(|s| is_channel_id(s)) {
            Some(id) => video_by_id(
                "channel",
                id,
                format!("https://www.youtube.com/channel/{id}"),
            ),
            None => ParsedUrl::unknown(),
        },
        Some(seg) if seg.starts_with('@') => channel_by_handle(&seg[1..]),
        Some("playlist") => match query_get(query, "list") {
            Some(list) => playlist_by_id(list),
            None => ParsedUrl::unknown(),
        },
        _ => ParsedUrl::unknown(),
    }
}

/// `yt_parse_url{text}` 出参。
pub fn parse_url_value(text: &str) -> Value {
    parse_url(text).to_json()
}

/// `yt_play{url}` 用：必须是可播放链接 → 11 位 vid；否则 `URL_INVALID`。
pub fn parse_playable(text: &str) -> Result<String, AppError> {
    let p = parse_url(text);
    if p.is_playable() {
        if let Some(id) = p.id {
            if is_any_vid(&id) {
                return Ok(id);
            }
        }
    }
    Err(AppError::with_detail(
        codes::URL_INVALID,
        format!("not a playable video link (parsed kind={})", p.kind),
    ))
}

/// `yt_add_source{url}` 用：只接频道 / 播放列表 → `(kind, 规范化 url)`；其它 `URL_INVALID`。
pub fn parse_source(text: &str) -> Result<(&'static str, String), AppError> {
    let p = parse_url(text);
    match (p.kind, p.url) {
        ("channel", Some(u)) => Ok(("channel", u)),
        ("playlist", Some(u)) => Ok(("playlist", u)),
        _ => Err(AppError::with_detail(
            codes::URL_INVALID,
            format!("not a channel or playlist URL (parsed kind={})", p.kind),
        )),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn kind_of(s: &str) -> &'static str {
        parse_url(s).kind
    }

    #[test]
    fn watch_on_all_five_hosts() {
        let vid = "dQw4w9WgXcQ";
        for host in ["youtube.com", "www.youtube.com", "m.youtube.com", "music.youtube.com", "youtu.be"] {
            let input = if host == "youtu.be" {
                format!("https://youtu.be/{vid}")
            } else {
                format!("https://{host}/watch?v={vid}")
            };
            let p = parse_url(&input);
            assert_eq!(p.kind, "video", "{input}");
            assert_eq!(p.id.as_deref(), Some(vid), "{input}");
            assert_eq!(p.url.as_deref(), Some("https://www.youtube.com/watch?v=dQw4w9WgXcQ"), "{input}");
            assert!(p.is_playable());
        }
        // 大小写 host / scheme / 带 list 与 t
        let p = parse_url("HTTPS://WWW.YouTube.com/watch?v=dQw4w9WgXcQ&list=PL123&t=42s#frag");
        assert_eq!(p.kind, "video");
        assert_eq!(p.id.as_deref(), Some("dQw4w9WgXcQ"));
        // 裸域名
        let p = parse_url("youtube.com/watch?v=dQw4w9WgXcQ");
        assert_eq!(p.kind, "video");
        // 前后空白
        let p = parse_url("  https://youtu.be/dQw4w9WgXcQ?t=10  ");
        assert_eq!(p.kind, "video");
    }

    #[test]
    fn shorts_live_and_ids() {
        let p = parse_url("https://www.youtube.com/shorts/dQw4w9WgXcQ?feature=share");
        assert_eq!(p.kind, "shorts");
        assert_eq!(p.id.as_deref(), Some("dQw4w9WgXcQ"));
        assert_eq!(p.url.as_deref(), Some("https://www.youtube.com/shorts/dQw4w9WgXcQ"));

        let p = parse_url("https://m.youtube.com/live/dQw4w9WgXcQ");
        assert_eq!(p.kind, "live");
        assert_eq!(p.url.as_deref(), Some("https://www.youtube.com/live/dQw4w9WgXcQ"));

        // shorts / live 后非法 id
        assert_eq!(kind_of("https://www.youtube.com/shorts/short"), "unknown");
        assert_eq!(kind_of("https://www.youtube.com/live/"), "unknown");
        // 11 位但非法字符
        assert_eq!(kind_of("https://youtu.be/dQw4w9WgXc!"), "unknown");
    }

    #[test]
    fn channels() {
        let p = parse_url("https://www.youtube.com/@veritasium");
        assert_eq!(p.kind, "channel");
        assert_eq!(p.id.as_deref(), Some("@veritasium"));
        assert_eq!(p.url.as_deref(), Some("https://www.youtube.com/@veritasium"));

        let p = parse_url("https://www.youtube.com/@veritasium/videos");
        assert_eq!(p.kind, "channel");
        assert_eq!(p.url.as_deref(), Some("https://www.youtube.com/@veritasium"));

        let p = parse_url("@veritasium");
        assert_eq!(p.kind, "channel");
        assert_eq!(p.url.as_deref(), Some("https://www.youtube.com/@veritasium"));

        let p = parse_url("https://m.youtube.com/channel/UCuAXFkgsw1L7xaCfnd5JJOw");
        assert_eq!(p.kind, "channel");
        assert_eq!(p.id.as_deref(), Some("UCuAXFkgsw1L7xaCfnd5JJOw"));
        assert_eq!(p.url.as_deref(), Some("https://www.youtube.com/channel/UCuAXFkgsw1L7xaCfnd5JJOw"));

        // 旧式 /c/、/user/ 不认（unknown）
        assert_eq!(kind_of("https://www.youtube.com/c/Veritasium"), "unknown");
        assert_eq!(kind_of("https://www.youtube.com/user/veritasium"), "unknown");
        // channel 后不是 UC 开头
        assert_eq!(kind_of("https://www.youtube.com/channel/notachannel"), "unknown");
        // 非法 handle
        assert_eq!(kind_of("@bad handle"), "unknown");
        assert_eq!(kind_of("@"), "unknown");
    }

    #[test]
    fn playlists() {
        let p = parse_url("https://www.youtube.com/playlist?list=PLrAXtmErZgOeiKm4sgNOknGvNjby9efdf");
        assert_eq!(p.kind, "playlist");
        assert_eq!(p.id.as_deref(), Some("PLrAXtmErZgOeiKm4sgNOknGvNjby9efdf"));
        assert_eq!(
            p.url.as_deref(),
            Some("https://www.youtube.com/playlist?list=PLrAXtmErZgOeiKm4sgNOknGvNjby9efdf")
        );
        // watch 只有 list（无 v）→ playlist
        let p = parse_url("https://www.youtube.com/watch?list=PL123");
        assert_eq!(p.kind, "playlist");
        assert_eq!(p.url.as_deref(), Some("https://www.youtube.com/playlist?list=PL123"));
        // 空 list
        assert_eq!(kind_of("https://www.youtube.com/playlist?list="), "unknown");
        assert_eq!(kind_of("https://www.youtube.com/playlist"), "unknown");
        // list 带非法字符
        assert_eq!(kind_of("https://www.youtube.com/playlist?list=PL%20x"), "unknown");
    }

    #[test]
    fn unknown_is_a_normal_result() {
        for s in [
            "",
            "   ",
            "hello world",
            "https://vimeo.com/123456",
            "https://www.youtube.com.evil.com/watch?v=dQw4w9WgXcQ",
            "https://evil.com/youtu.be/dQw4w9WgXcQ",
            "https://www.youtube.com/watch?v=short",
            "https://www.youtube.com/watch?v=dQw4w9WgXcQ extra",
            "https://www.youtube.com/watch",
            "https://www.youtube.com/",
            "https://www.youtube.com/feed/subscriptions",
            "https://rr1---sn-abc.googlevideo.com/videoplayback?itag=22",
            "javascript:alert(1)",
            "file:///etc/passwd",
            "https://user@www.youtube.com/watch?v=dQw4w9WgXcQ",
            "youtube.com:443/watch?v=dQw4w9WgXcQ",
            "https://music.youtube.com/playlist?list=OLAK5uy_abc",
            "ftp://www.youtube.com/watch?v=dQw4w9WgXcQ",
        ] {
            let p = parse_url(s);
            let expect_ok = s.contains("OLAK5uy_abc");
            if expect_ok {
                assert_eq!(p.kind, "playlist", "{s}");
                assert_eq!(p.url.as_deref(), Some("https://www.youtube.com/playlist?list=OLAK5uy_abc"));
            } else {
                assert_eq!(p.kind, "unknown", "{s}");
                assert!(p.id.is_none() && p.url.is_none(), "{s}");
            }
        }
    }

    #[test]
    fn parse_url_json_shape() {
        let v = parse_url_value("nonsense");
        assert_eq!(v, json!({"kind": "unknown", "id": null, "url": null}));
        let v = parse_url_value("https://youtu.be/dQw4w9WgXcQ");
        assert_eq!(
            v,
            json!({"kind": "video", "id": "dQw4w9WgXcQ", "url": "https://www.youtube.com/watch?v=dQw4w9WgXcQ"})
        );
    }

    #[test]
    fn playable_and_source_helpers() {
        assert_eq!(parse_playable("https://youtu.be/dQw4w9WgXcQ").unwrap(), "dQw4w9WgXcQ");
        assert_eq!(parse_playable("https://www.youtube.com/shorts/dQw4w9WgXcQ").unwrap(), "dQw4w9WgXcQ");
        assert_eq!(
            parse_playable("https://www.youtube.com/playlist?list=PL123").unwrap_err().code,
            codes::URL_INVALID
        );
        assert_eq!(
            parse_source("https://www.youtube.com/@veritasium").unwrap(),
            ("channel", "https://www.youtube.com/@veritasium".to_string())
        );
        assert_eq!(
            parse_source("https://www.youtube.com/playlist?list=PL123").unwrap(),
            ("playlist", "https://www.youtube.com/playlist?list=PL123".to_string())
        );
        // 单条 watch 不进库
        assert_eq!(
            parse_source("https://www.youtube.com/watch?v=dQw4w9WgXcQ").unwrap_err().code,
            codes::URL_INVALID
        );
    }

    #[test]
    fn bili_and_douyin_links() {
        let p = parse_url("https://www.bilibili.com/video/BV1VxU8zmEXE?p=2&t=1");
        assert_eq!(p.kind, "video");
        assert_eq!(p.id.as_deref(), Some("bili:BV1VxU8zmEXE"));
        assert_eq!(p.url.as_deref(), Some("https://www.bilibili.com/video/BV1VxU8zmEXE"));
        assert!(p.is_playable());
        let p = parse_url("https://m.bilibili.com/video/BV1VxU8zmEXE");
        assert_eq!(p.id.as_deref(), Some("bili:BV1VxU8zmEXE"));
        let p = parse_url("bilibili.com/video/BV1VxU8zmEXE");
        assert_eq!(p.kind, "video");
        // av 号 / 短链不本地猜
        assert_eq!(kind_of("https://www.bilibili.com/video/av80433022"), "unknown");
        assert_eq!(kind_of("https://b23.tv/abcdefg"), "unknown");

        let p = parse_url("https://www.douyin.com/video/7707257961332215091?previous_page=app_code_link");
        assert_eq!(p.kind, "video");
        assert_eq!(p.id.as_deref(), Some("dy:7707257961332215091"));
        assert_eq!(p.url.as_deref(), Some("https://www.douyin.com/video/7707257961332215091"));
        assert!(p.is_playable());
        let p = parse_url("https://www.iesdouyin.com/share/video/7707257961332215091/?region=CN");
        assert_eq!(p.id.as_deref(), Some("dy:7707257961332215091"));
        let p = parse_url("https://www.douyin.com/discover?modal_id=7707257961332215091");
        assert_eq!(p.id.as_deref(), Some("dy:7707257961332215091"));
        let p = parse_url("https://www.douyin.com/user/abc?modal_id=7707257961332215091");
        assert_eq!(p.id.as_deref(), Some("dy:7707257961332215091"));
        // 短链 / 非法 id → unknown
        assert_eq!(kind_of("https://v.douyin.com/iRNBho6u/"), "unknown");
        assert_eq!(kind_of("https://www.douyin.com/video/123"), "unknown");

        assert_eq!(
            parse_playable("https://www.bilibili.com/video/BV1VxU8zmEXE").unwrap(),
            "bili:BV1VxU8zmEXE"
        );
        assert_eq!(
            parse_playable("https://www.douyin.com/video/7707257961332215091").unwrap(),
            "dy:7707257961332215091"
        );
        assert!(is_any_vid("dQw4w9WgXcQ"));
        assert!(is_any_vid("bili:BV1VxU8zmEXE"));
        assert!(is_any_vid("dy:7707257961332215091"));
        assert!(!is_any_vid("short"));
    }

    #[test]
    fn vid_validation() {
        assert!(is_vid("dQw4w9WgXcQ"));
        assert!(is_vid("a_b-C1234xy"));
        assert!(!is_vid("short"));
        assert!(!is_vid("dQw4w9WgXcQQ"));
        assert!(!is_vid("dQw4w9WgXcQ!"));
        assert!(!is_vid("dQw4w9WgXcé"));
    }
}
