//! InnerTube 内容客户端：**首页推荐 / 搜索 / 播放详情 / 相关推荐 / 频道 / 字幕 / 评论**。
//!
//! 与 `engine.rs`（取流）同一个 **VISIONOS** 匿名客户端（同一 UA / 客户端参数；零 crate 新增，
//! 出网走 `ytapi::curl_json` 的 `/usr/bin/curl`，带 `tube.proxy`）：
//! - `POST /youtubei/v1/browse` `browseId=FEwhat_to_watch` → 首页推荐 `compactVideoRenderer`；
//! - `POST /youtubei/v1/search` `{query, params}` → 搜索结果（`params` = 上传时间/类型/排序的
//!   protobuf，见 [`search_params`]）；
//! - `POST /youtubei/v1/next` `{videoId}` → `singleColumnWatchNextResults`：标题 / 观看数 / 日期 /
//!   点赞 / 频道（头像 / 频道 ID / 订阅数）/ 简介 / 相关推荐 / 评论面板（`comment-item-section`，
//!   面板头里的排序菜单自带 continuation token）；
//! - `POST /youtubei/v1/browse` `browseId=UC…` → 频道页（`c4TabbedHeaderRenderer` + 视频网格）。
//!
//! 解析一律用「按键名递归收集」[`collect`]：YouTube 的响应层级多变（单列 / 双列 / 新
//! `ViewModel`），但渲染器键名稳定；宁可少解析一个字段也不因层级变化整体失败。
//! 失败只回 `NETWORK`（上层页面内联重试 / 降级 yt-dlp），不写盘、不碰 Keychain。

use std::sync::Mutex;
use std::time::{Duration, Instant};

use serde_json::{json, Value};

use crate::domain::{engine, ytapi};
use crate::error::{codes, AppError};

const HOME_URL: &str = "https://www.youtube.com/?hl=en&gl=US";
const API_BASE: &str = "https://www.youtube.com/youtubei/v1/";
const CLIENT_NAME_NUM: &str = "101";
const CLIENT_VERSION: &str = "1.02";
const DEVICE_MODEL: &str = "RealityDevice17,1";
const OS_VERSION: &str = "26.5.23O471";
const CONSENT_COOKIE: &str = "SOCS=CAI";
const TIMEOUT: Duration = Duration::from_secs(15);
const VISITOR_TTL: Duration = Duration::from_secs(1800);

/// 频道页「视频」标签的固定 params（`EgZ2aWRlb3PyBgQKAjoA` = tab videos / sort latest）。
const CHANNEL_VIDEOS_PARAMS: &str = "EgZ2aWRlb3PyBgQKAjoA";

static VISITOR: Mutex<Option<(String, Instant)>> = Mutex::new(None);

fn net(detail: impl Into<String>) -> AppError {
    AppError::with_detail(codes::NETWORK, detail)
}

fn client_json(visitor: &str) -> Value {
    let mut c = json!({
        "clientName": "VISIONOS",
        "clientVersion": CLIENT_VERSION,
        "deviceMake": "Apple",
        "deviceModel": DEVICE_MODEL,
        "osName": "visionOS",
        "osVersion": OS_VERSION,
        "userAgent": engine::DIRECT_UA,
        "hl": "en",
        "gl": "US",
    });
    if !visitor.is_empty() {
        c["visitorData"] = json!(visitor);
    }
    c
}

/// 取 `visitorData`（30 分钟内存缓存）：没有它 InnerTube 会回 `LOGIN_REQUIRED: Sign in to confirm…`。
fn visitor(proxy: &str) -> Result<String, AppError> {
    if let Ok(g) = VISITOR.lock() {
        if let Some((v, t)) = g.as_ref() {
            if !v.is_empty() && t.elapsed() < VISITOR_TTL {
                return Ok(v.clone());
            }
        }
    }
    let hdrs = [
        ("User-Agent", engine::DIRECT_UA.to_string()),
        ("Cookie", CONSENT_COOKIE.to_string()),
    ];
    let r = ytapi::curl_json("GET", HOME_URL, &hdrs, None, proxy, TIMEOUT)?;
    if r.status != 200 {
        return Err(net(format!("yt home HTTP {}", r.status)));
    }
    match engine::extract_visitor_data(&r.body) {
        Some(v) => {
            if let Ok(mut g) = VISITOR.lock() {
                *g = Some((v.clone(), Instant::now()));
            }
            Ok(v)
        }
        None => Ok(String::new()),
    }
}

/// 发一次 InnerTube API 调用（自动补 `context.client` 与请求头）。
pub fn innertube(proxy: &str, path: &str, mut body: Value) -> Result<Value, AppError> {
    let visitor = visitor(proxy)?;
    body["context"] = json!({ "client": client_json(&visitor) });
    let hdrs = [
        ("Content-Type", "application/json".to_string()),
        ("User-Agent", engine::DIRECT_UA.to_string()),
        ("X-YouTube-Client-Name", CLIENT_NAME_NUM.to_string()),
        ("X-YouTube-Client-Version", CLIENT_VERSION.to_string()),
        ("X-Goog-Visitor-Id", visitor),
        ("Cookie", CONSENT_COOKIE.to_string()),
    ];
    let url = format!("{API_BASE}{path}?prettyPrint=false");
    let r = ytapi::curl_json("POST", &url, &hdrs, Some(&body.to_string()), proxy, TIMEOUT)?;
    if r.status != 200 {
        return Err(net(format!("youtubei {path} HTTP {}", r.status)));
    }
    serde_json::from_str(&r.body).map_err(|e| net(format!("youtubei {path}: invalid json ({e})")))
}

// ---------------------------------------------------------------------------
// 递归解析小工具
// ---------------------------------------------------------------------------

/// 按键名递归收集所有值（深度优先、保持出现顺序）。
pub fn collect<'a>(v: &'a Value, key: &str) -> Vec<&'a Value> {
    let mut out = Vec::new();
    collect_into(v, key, &mut out);
    out
}

fn collect_into<'a>(v: &'a Value, key: &str, out: &mut Vec<&'a Value>) {
    match v {
        Value::Object(map) => {
            for (k, val) in map {
                if k == key {
                    out.push(val);
                }
                collect_into(val, key, out);
            }
        }
        Value::Array(arr) => {
            for val in arr {
                collect_into(val, key, out);
            }
        }
        _ => {}
    }
}

/// YouTube 文本节点 → 纯文本：`string` / `{ simpleText }` / `{ runs:[{text}] }` / `{ content }`。
pub fn text_of(v: &Value) -> String {
    match v {
        Value::String(s) => s.clone(),
        Value::Object(o) => {
            if let Some(s) = o.get("simpleText").and_then(Value::as_str) {
                return s.to_string();
            }
            if let Some(runs) = o.get("runs").and_then(Value::as_array) {
                return runs
                    .iter()
                    .filter_map(|r| r.get("text").and_then(Value::as_str))
                    .collect::<String>();
            }
            if let Some(s) = o.get("content").and_then(Value::as_str) {
                return s.to_string();
            }
            String::new()
        }
        _ => String::new(),
    }
}

pub fn ptr_text(v: &Value, pointer: &str) -> String {
    v.pointer(pointer).map(text_of).unwrap_or_default()
}

/// 时长文本 → 秒：`1:02:03` / `12:34` / `0:07`；解析不出 → 0。
pub fn parse_len(s: &str) -> i64 {
    let t = s.trim();
    if t.is_empty() || !t.contains(':') {
        return 0;
    }
    let mut total: i64 = 0;
    for part in t.split(':') {
        let n: i64 = part.trim().parse().unwrap_or(-1);
        if n < 0 {
            return 0;
        }
        total = total * 60 + n;
    }
    total
}

fn length_info(r: &Value) -> (i64, bool) {
    let len = ptr_text(r, "/lengthText");
    let dur = parse_len(&len);
    if dur > 0 {
        return (dur, false);
    }
    // LIVE：badge 或缩略图角标
    for b in collect(r, "metadataBadgeRenderer") {
        let label = b.get("label").and_then(Value::as_str).unwrap_or("");
        if label.to_ascii_uppercase().contains("LIVE") {
            return (0, true);
        }
    }
    for s in collect(r, "thumbnailOverlayTimeStatusRenderer") {
        if s.get("style").and_then(Value::as_str) == Some("LIVE") {
            return (0, true);
        }
    }
    (0, false)
}

fn badge_of(r: &Value) -> String {
    for b in collect(r, "metadataBadgeRenderer") {
        let label = b.get("label").and_then(Value::as_str).unwrap_or("");
        if !label.is_empty() && !label.eq_ignore_ascii_case("new") {
            return label.to_string();
        }
    }
    String::new()
}

// ---------------------------------------------------------------------------
// 列表（首页 / 搜索 / 相关推荐 / 频道视频）
// ---------------------------------------------------------------------------

/// 从任意响应里收集视频条目（`compactVideoRenderer` / `videoRenderer` / `gridVideoRenderer`），
/// 按 vid 去重（保留首次出现）。
pub fn feed_items(doc: &Value) -> Vec<Value> {
    let mut out: Vec<Value> = Vec::new();
    let mut seen: Vec<String> = Vec::new();
    for key in ["compactVideoRenderer", "videoRenderer", "gridVideoRenderer"] {
        for r in collect(doc, key) {
            let Some(vid) = r.get("videoId").and_then(Value::as_str) else {
                continue;
            };
            if vid.len() != 11 || !vid.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_') {
                continue;
            }
            if seen.iter().any(|s| s == vid) {
                continue;
            }
            let title = text_of(r.get("title").unwrap_or(&Value::Null));
            if title.trim().is_empty() {
                continue;
            }
            let byline = r
                .get("longBylineText")
                .or_else(|| r.get("shortBylineText"))
                .or_else(|| r.get("ownerText"));
            let channel = byline.map(text_of).unwrap_or_default();
            let channel_id = byline
                .and_then(|b| b.pointer("/runs/0/navigationEndpoint/browseEndpoint/browseId"))
                .and_then(Value::as_str)
                .unwrap_or("")
                .to_string();
            let (dur, live) = length_info(r);
            let views_text = ptr_text(r, "/viewCountText");
            let views_text = if views_text.is_empty() {
                ptr_text(r, "/shortViewCountText")
            } else {
                views_text
            };
            let published_text = ptr_text(r, "/publishedTimeText");
            seen.push(vid.to_string());
            out.push(json!({
                "vid": vid,
                "title": title,
                "channel": channel,
                "channel_id": channel_id,
                "dur": dur,
                "live": live,
                "views_text": views_text,
                "published_text": published_text,
                "badge": badge_of(r),
            }));
        }
    }
    out
}

/// 翻页 token：最后一个 `continuationCommand.token`。
fn next_token(doc: &Value) -> Option<String> {
    let cmds = collect(doc, "continuationCommand");
    let last = cmds.last()?;
    last.get("token").and_then(Value::as_str).map(str::to_string)
}

/// 首页推荐（`browse FEwhat_to_watch`）→ `{ items }`。
pub fn home_feed(proxy: &str) -> Result<Value, AppError> {
    let doc = innertube(proxy, "browse", json!({ "browseId": "FEwhat_to_watch" }))?;
    let items = feed_items(&doc);
    if items.is_empty() {
        return Err(net("home feed: no items in response"));
    }
    Ok(json!({ "items": items }))
}

// ---------------------------------------------------------------------------
// 搜索（含上传时间 / 类型 / 排序 的 protobuf params）
// ---------------------------------------------------------------------------

fn varint(mut n: u64) -> Vec<u8> {
    let mut out = Vec::new();
    loop {
        let b = (n & 0x7f) as u8;
        n >>= 7;
        if n != 0 {
            out.push(b | 0x80);
        } else {
            out.push(b);
            break;
        }
    }
    out
}

fn pb_varint(field: u32, value: u64) -> Vec<u8> {
    let mut out = varint(((field as u64) << 3) | 0);
    out.extend(varint(value));
    out
}

fn pb_bytes(field: u32, payload: &[u8]) -> Vec<u8> {
    let mut out = varint(((field as u64) << 3) | 2);
    out.extend(varint(payload.len() as u64));
    out.extend_from_slice(payload);
    out
}

/// 搜索筛选 `params`（base64，标准字母表）：
/// 外层 `field 1 = sort`（1 评分 / 2 上传日期 / 3 播放量）、`field 2 = filter`；
/// filter 内 `field 1 = upload`（1 小时 2 今天 3 本周 4 本月 5 今年）、`field 2 = kind`（1 视频 2 频道 3 播放列表）、
/// `field 3 = duration`（1 短 2 长）。与 YouTube 网页的已知常量逐字节一致（见单测）。
pub fn search_params(sort: Option<&str>, upload: Option<&str>, kind: Option<&str>) -> String {
    let sort_v = match sort.unwrap_or("") {
        "rating" => 1,
        "date" => 2,
        "views" => 3,
        _ => 0,
    };
    let upload_v = match upload.unwrap_or("") {
        "hour" => 1,
        "today" => 2,
        "week" => 3,
        "month" => 4,
        "year" => 5,
        _ => 0,
    };
    let kind_v = match kind.unwrap_or("") {
        "video" => 1,
        "channel" => 2,
        "playlist" => 3,
        _ => 0,
    };
    let mut filter: Vec<u8> = Vec::new();
    if upload_v > 0 {
        filter.extend(pb_varint(1, upload_v));
    }
    if kind_v > 0 {
        filter.extend(pb_varint(2, kind_v));
    }
    let mut out: Vec<u8> = Vec::new();
    if sort_v > 0 {
        out.extend(pb_varint(1, sort_v));
    }
    if !filter.is_empty() {
        out.extend(pb_bytes(2, &filter));
    }
    if out.is_empty() {
        String::new()
    } else {
        crate::domain::b64::encode(&out)
    }
}

/// 搜索页（InnerTube `/search`）→ `{ items, cursor }`。
pub fn search_page(
    proxy: &str,
    q: &str,
    sort: Option<&str>,
    upload: Option<&str>,
    kind: Option<&str>,
    cursor: Option<&str>,
) -> Result<Value, AppError> {
    let query = q.trim();
    if query.is_empty() {
        return Err(AppError::with_detail(codes::URL_INVALID, "q is empty"));
    }
    let body = match cursor.filter(|c| !c.is_empty()) {
        Some(c) => json!({ "continuation": c }),
        None => {
            let p = search_params(sort, upload, kind);
            let mut b = json!({ "query": query });
            if !p.is_empty() {
                b["params"] = json!(p);
            }
            b
        }
    };
    let doc = innertube(proxy, "search", body)?;
    Ok(json!({ "items": feed_items(&doc), "cursor": next_token(&doc) }))
}

// ---------------------------------------------------------------------------
// 播放详情（watch 页：标题 / 频道 / 简介 / 点赞 / 相关推荐 / 画质档 / 字幕轨）
// ---------------------------------------------------------------------------

fn parse_player_meta(player: &Value) -> (i64, Vec<i64>, Vec<Value>) {
    let mut heights: Vec<i64> = Vec::new();
    let mut captions: Vec<Value> = Vec::new();
    let mut duration = 0i64;
    if let Some(fs) = player
        .pointer("/streamingData/adaptiveFormats")
        .and_then(Value::as_array)
    {
        for f in fs {
            let mt = f.get("mimeType").and_then(Value::as_str).unwrap_or("");
            if mt.starts_with("video/") {
                if let Some(h) = f.get("height").and_then(Value::as_i64) {
                    if h > 0 && !heights.contains(&h) {
                        heights.push(h);
                    }
                }
            }
        }
        heights.sort_unstable();
        heights.reverse();
    }
    if let Some(v) = player.pointer("/videoDetails/lengthSeconds") {
        duration = v
            .as_f64()
            .or_else(|| v.as_str().and_then(|s| s.trim().parse::<f64>().ok()))
            .unwrap_or(0.0)
            .round() as i64;
    }
    if let Some(ts) = player
        .pointer("/captions/playerCaptionsTracklistRenderer/captionTracks")
        .and_then(Value::as_array)
    {
        for t in ts {
            let lang = t
                .get("languageCode")
                .and_then(Value::as_str)
                .unwrap_or("")
                .to_string();
            if lang.is_empty() {
                continue;
            }
            let name = text_of(t.get("name").unwrap_or(&Value::Null));
            let name = if name.is_empty() { lang.clone() } else { name };
            captions.push(json!({ "lang": lang, "name": name }));
        }
    }
    (duration, heights, captions)
}

/// watch 页详情 → 一个信封（前端一次请求够整页用）。
pub fn watch_detail(proxy: &str, vid: &str) -> Result<Value, AppError> {
    let next = innertube(proxy, "next", json!({ "videoId": vid }))?;
    let player = innertube(
        proxy,
        "player",
        json!({ "videoId": vid, "contentCheckOk": true, "racyCheckOk": true }),
    )
    .ok();

    let metas = collect(&next, "videoMetadataRenderer");
    let prims = collect(&next, "videoPrimaryInfoRenderer");
    let secs = collect(&next, "videoSecondaryInfoRenderer");
    let owners = collect(&next, "videoOwnerRenderer");

    let title = metas
        .first()
        .map(|m| ptr_text(m, "/title"))
        .filter(|s| !s.is_empty())
        .or_else(|| prims.first().map(|m| ptr_text(m, "/title")))
        .unwrap_or_default();
    let views_text = metas
        .first()
        .map(|m| ptr_text(m, "/viewCountText"))
        .filter(|s| !s.is_empty())
        .or_else(|| prims.first().map(|m| ptr_text(m, "/viewCountText")))
        .unwrap_or_default();
    let published_text = metas
        .first()
        .map(|m| ptr_text(m, "/dateText"))
        .filter(|s| !s.is_empty())
        .or_else(|| prims.first().map(|m| ptr_text(m, "/dateText")))
        .unwrap_or_default();
    let description = metas
        .first()
        .map(|m| ptr_text(m, "/description"))
        .filter(|s| !s.trim().is_empty())
        .or_else(|| {
            secs.first().map(|m| {
                let att = ptr_text(m, "/attributedDescription/content");
                if att.is_empty() {
                    ptr_text(m, "/description")
                } else {
                    att
                }
            })
        })
        .unwrap_or_default()
        .trim()
        .to_string();

    let owner = owners.first().copied().or_else(|| {
        secs.first()
            .and_then(|s| s.pointer("/owner/videoOwnerRenderer"))
    });
    let channel = owner.map(|o| ptr_text(o, "/title")).unwrap_or_default();
    let channel_id = owner
        .and_then(|o| o.pointer("/navigationEndpoint/browseEndpoint/browseId"))
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_string();
    let handle = owner
        .and_then(|o| o.pointer("/navigationEndpoint/browseEndpoint/canonicalBaseUrl"))
        .and_then(Value::as_str)
        .unwrap_or("")
        .trim_start_matches('/')
        .to_string();
    let subs_text = owner.map(|o| ptr_text(o, "/subscriberCountText")).unwrap_or_default();
    let avatar = owner
        .and_then(|o| o.pointer("/thumbnail/thumbnails"))
        .and_then(Value::as_array)
        .and_then(|a| a.last())
        .and_then(|t| t.get("url"))
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_string();

    // 点赞：VISIONOS `likeButtonRenderer.likeCountText`；网页版 `likeCount` 数字
    let like_btn = collect(&next, "likeButtonRenderer")
        .into_iter()
        .find(|b| b.get("target").is_some() || b.get("likeCountText").is_some());
    let mut likes: Option<i64> = None;
    let mut likes_text = String::new();
    if let Some(b) = like_btn {
        let t = ptr_text(b, "/likeCountText");
        if !t.is_empty() {
            likes_text = t;
        }
        likes = b
            .get("likeCount")
            .and_then(Value::as_i64)
            .or_else(|| likes_text.replace(',', "").parse::<i64>().ok());
    }

    let (mut duration, heights, captions) = match &player {
        Some(p) => parse_player_meta(p),
        None => (0, Vec::new(), Vec::new()),
    };

    let related: Vec<Value> = feed_items(&next)
        .into_iter()
        .filter(|it| it.get("vid").and_then(Value::as_str) != Some(vid))
        .collect();
    if duration <= 0 {
        duration = related
            .iter()
            .find(|it| it.get("vid").and_then(Value::as_str) == Some(vid))
            .and_then(|it| it.get("dur").and_then(Value::as_i64))
            .unwrap_or(0);
    }

    Ok(json!({
        "vid": vid,
        "title": title,
        "channel": channel,
        "channel_id": channel_id,
        "handle": handle,
        "subs_text": subs_text,
        "avatar": avatar,
        "views_text": views_text,
        "published_text": published_text,
        "description": description,
        "likes": likes,
        "likes_text": likes_text,
        "duration": duration,
        "heights": heights,
        "captions": captions,
        "related": related,
    }))
}

// ---------------------------------------------------------------------------
// 频道页
// ---------------------------------------------------------------------------

/// 频道页 → `{ id, name, handle, avatar, banner, subs_text, videos_text, description, items, cursor }`。
pub fn channel_page(proxy: &str, cid: &str, cursor: Option<&str>) -> Result<Value, AppError> {
    let cid = cid.trim();
    if cid.is_empty() {
        return Err(AppError::with_detail(codes::URL_INVALID, "cid is empty"));
    }
    let body = match cursor.filter(|c| !c.is_empty()) {
        Some(c) => json!({ "continuation": c }),
        None => json!({ "browseId": cid, "params": CHANNEL_VIDEOS_PARAMS }),
    };
    let doc = innertube(proxy, "browse", body)?;
    let hdr = collect(&doc, "c4TabbedHeaderRenderer").into_iter().next();
    let name = hdr.map(|h| text_of(h.get("title").unwrap_or(&Value::Null))).unwrap_or_default();
    let handle = hdr
        .and_then(|h| h.pointer("/navigationEndpoint/browseEndpoint/canonicalBaseUrl"))
        .and_then(Value::as_str)
        .unwrap_or("")
        .trim_start_matches('/')
        .to_string();
    let avatar = hdr
        .and_then(|h| h.pointer("/avatar/thumbnails"))
        .and_then(Value::as_array)
        .and_then(|a| a.last())
        .and_then(|t| t.get("url"))
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_string();
    let banner = hdr
        .and_then(|h| h.pointer("/banner/thumbnails"))
        .and_then(Value::as_array)
        .and_then(|a| a.last())
        .and_then(|t| t.get("url"))
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_string();
    let subs_text = hdr.map(|h| ptr_text(h, "/subscriberCountText")).unwrap_or_default();
    let videos_text = hdr.map(|h| ptr_text(h, "/videosCountText")).unwrap_or_default();
    let description = hdr.map(|h| ptr_text(h, "/description")).unwrap_or_default();
    let items = feed_items(&doc);
    Ok(json!({
        "id": cid,
        "name": name,
        "handle": handle,
        "avatar": avatar,
        "banner": banner,
        "subs_text": subs_text,
        "videos_text": videos_text,
        "description": description,
        "items": items,
        "cursor": next_token(&doc),
    }))
}

// ---------------------------------------------------------------------------
// 字幕（timedtext json3）
// ---------------------------------------------------------------------------

/// 取一条字幕轨的定时文本：优先 `lang`，否则 zh-Hans → zh → en → 第一条。
/// 返回 `{ lang, cues: [{ t, d, text }] }`（`t`/`d` 毫秒）。
pub fn captions(proxy: &str, vid: &str, lang: Option<&str>) -> Result<Value, AppError> {
    let player = innertube(
        proxy,
        "player",
        json!({ "videoId": vid, "contentCheckOk": true, "racyCheckOk": true }),
    )?;
    let tracks = player
        .pointer("/captions/playerCaptionsTracklistRenderer/captionTracks")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    if tracks.is_empty() {
        return Ok(json!({ "lang": "", "cues": [] }));
    }
    let pick = |want: &str| -> Option<usize> {
        tracks.iter().position(|t| {
            t.get("languageCode").and_then(Value::as_str) == Some(want)
                || t.get("vssId").and_then(Value::as_str).map(|v| v == format!(".{want}")).unwrap_or(false)
        })
    };
    let idx = lang
        .filter(|l| !l.is_empty())
        .and_then(pick)
        .or_else(|| pick("zh-Hans"))
        .or_else(|| pick("zh"))
        .or_else(|| pick("en"))
        .unwrap_or(0);
    let track = &tracks[idx];
    let base = track.get("baseUrl").and_then(Value::as_str).unwrap_or("");
    if base.is_empty() {
        return Err(net("caption track has no baseUrl"));
    }
    let picked_lang = track
        .get("languageCode")
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_string();
    let url = if base.contains("fmt=") {
        base.to_string()
    } else {
        format!("{base}&fmt=json3")
    };
    let hdrs = [
        ("User-Agent", engine::DIRECT_UA.to_string()),
        ("Cookie", CONSENT_COOKIE.to_string()),
    ];
    let r = ytapi::curl_json("GET", &url, &hdrs, None, proxy, Duration::from_secs(12))?;
    if r.status != 200 {
        return Err(net(format!("timedtext HTTP {}", r.status)));
    }
    let doc: Value = serde_json::from_str(&r.body).map_err(|e| net(format!("timedtext invalid json ({e})")))?;
    let mut cues: Vec<Value> = Vec::new();
    if let Some(events) = doc.get("events").and_then(Value::as_array) {
        for ev in events {
            let Some(segs) = ev.get("segs").and_then(Value::as_array) else {
                continue;
            };
            let text: String = segs
                .iter()
                .filter_map(|s| s.get("utf8").and_then(Value::as_str))
                .collect::<String>();
            let text = text.replace('\r', "").trim().to_string();
            if text.is_empty() {
                continue;
            }
            let t = ev.get("tStartMs").and_then(Value::as_i64).unwrap_or(0);
            let d = ev
                .get("dDurationMs")
                .and_then(Value::as_i64)
                .unwrap_or(3000);
            cues.push(json!({ "t": t, "d": d, "text": text }));
        }
    }
    Ok(json!({ "lang": picked_lang, "cues": cues }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn search_params_match_youtube_constants() {
        // 已知常量（YouTube 网页搜索筛选）：type=video / upload=today / sort=views+video
        assert_eq!(search_params(None, None, Some("video")), "EgIQAQ==");
        assert_eq!(search_params(None, Some("today"), None), "EgIIAg==");
        assert_eq!(search_params(Some("views"), None, Some("video")), "CAMSAhAB");
        assert_eq!(search_params(None, None, None), "");
        assert_eq!(search_params(Some("date"), None, None), "CAI=");
    }

    #[test]
    fn text_of_handles_all_node_shapes() {
        assert_eq!(text_of(&json!("abc")), "abc");
        assert_eq!(text_of(&json!({ "simpleText": "s" })), "s");
        assert_eq!(text_of(&json!({ "runs": [{ "text": "a" }, { "text": "b" }] })), "ab");
        assert_eq!(text_of(&json!({ "content": "c" })), "c");
        assert_eq!(text_of(&json!(null)), "");
        assert_eq!(text_of(&json!(1)), "");
    }

    #[test]
    fn parse_len_handles_hms() {
        assert_eq!(parse_len("12:34"), 754);
        assert_eq!(parse_len("1:02:03"), 3723);
        assert_eq!(parse_len("0:07"), 7);
        assert_eq!(parse_len("LIVE"), 0);
        assert_eq!(parse_len(""), 0);
        assert_eq!(parse_len("1:x"), 0);
    }

    #[test]
    fn feed_items_dedup_and_fields() {
        let doc = json!({
            "a": { "compactVideoRenderer": {
                "videoId": "dQw4w9WgXcQ",
                "title": { "runs": [{ "text": "T" }] },
                "longBylineText": { "runs": [{ "text": "Ch", "navigationEndpoint": { "browseEndpoint": { "browseId": "UC123" } } }] },
                "lengthText": { "simpleText": "3:33" },
                "viewCountText": { "runs": [{ "text": "1,234 views" }] },
                "publishedTimeText": { "simpleText": "2 days ago" }
            } },
            "b": { "compactVideoRenderer": {
                "videoId": "dQw4w9WgXcQ",
                "title": { "simpleText": "dup" }
            } },
            "c": { "compactVideoRenderer": {
                "videoId": "aaaaaaaaaaa",
                "title": { "simpleText": "LIVE NOW" },
                "thumbnailOverlays": [{ "thumbnailOverlayTimeStatusRenderer": { "style": "LIVE" } }]
            } }
        });
        let items = feed_items(&doc);
        assert_eq!(items.len(), 2, "同 vid 去重");
        assert_eq!(items[0]["vid"], "dQw4w9WgXcQ");
        assert_eq!(items[0]["title"], "T");
        assert_eq!(items[0]["channel"], "Ch");
        assert_eq!(items[0]["channel_id"], "UC123");
        assert_eq!(items[0]["dur"], 213);
        assert_eq!(items[0]["views_text"], "1,234 views");
        assert_eq!(items[0]["live"], false);
        assert_eq!(items[1]["live"], true);
        assert_eq!(items[1]["dur"], 0);
    }

    #[test]
    fn collect_finds_nested_keys() {
        let doc = json!({ "x": [{ "y": { "k": 1 } }, { "k": 2 }], "k": 3 });
        let got = collect(&doc, "k");
        assert_eq!(got.len(), 3);
        assert!(got.contains(&&json!(1)));
        assert!(got.contains(&&json!(2)));
        assert!(got.contains(&&json!(3)));
    }
}
