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

use crate::domain::{account, engine, ytapi};
use crate::error::{codes, AppError};
use crate::state::Core;
use crate::store;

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
// TVHTML5 卡片（`tileRenderer`）：登录态首页 / 订阅 / 历史 / 稍后看都是这个形态
// （对齐 MyDouyin `parse.go::parseTileRenderer`）
// ---------------------------------------------------------------------------

/// `tileRenderer` → FeedVideo（非视频卡：播放列表 / 电台 / 频道 → `None`）。
fn tile_item(r: &Value) -> Option<Value> {
    let ct = r.get("contentType").and_then(Value::as_str).unwrap_or("");
    if ct.contains("PLAYLIST") || ct.contains("RADIO") || ct.contains("CHANNEL") {
        return None;
    }
    let cmd = r.get("onSelectCommand");
    let mut vid = cmd
        .and_then(|c| c.pointer("/watchEndpoint/videoId"))
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_string();
    let mut live_reel = false;
    if vid.is_empty() {
        if let Some(v) = cmd
            .and_then(|c| c.pointer("/reelWatchEndpoint/videoId"))
            .and_then(Value::as_str)
        {
            vid = v.to_string();
            live_reel = true;
        }
    }
    if vid.is_empty() {
        if let Some(v) = r.get("contentId").and_then(Value::as_str) {
            if v.len() == 11 {
                vid = v.to_string();
            }
        }
    }
    let _ = live_reel;
    if !crate::domain::url::is_vid(&vid) {
        return None;
    }
    let md = r.pointer("/metadata/tileMetadataRenderer")?;
    let title = text_of(md.get("title").unwrap_or(&Value::Null));
    if title.trim().is_empty() {
        return None;
    }
    // 时长 / LIVE：缩略图角标
    let mut dur = 0i64;
    let mut live = false;
    if let Some(hdr) = r.pointer("/header/tileHeaderRenderer") {
        for s in collect(hdr, "thumbnailOverlayTimeStatusRenderer") {
            let style = s.get("style").and_then(Value::as_str).unwrap_or("");
            if style.eq_ignore_ascii_case("LIVE") {
                live = true;
            }
            let d = parse_len(&text_of(s.get("text").unwrap_or(&Value::Null)));
            if d > 0 {
                dur = d;
            }
        }
        if !live {
            for b in collect(hdr, "thumbnailOverlayBadgeViewModel") {
                let txt = text_of(b.get("thumbnailBadges").unwrap_or(&Value::Null));
                if txt.to_ascii_uppercase().contains("LIVE") {
                    live = true;
                }
            }
        }
    }
    // 文本行：第 1 条 = 频道，第 2 条 = 播放量，第 3 条 = 发布时间（"•" 是分隔符）
    let mut channel = String::new();
    let mut channel_id = String::new();
    let mut views_text = String::new();
    let mut published_text = String::new();
    let mut accepted = 0usize;
    if let Some(lines) = md.get("lines").and_then(Value::as_array) {
        for line in lines {
            let Some(items) = line.pointer("/lineRenderer/items").and_then(Value::as_array) else {
                continue;
            };
            for it in items {
                let tn = it.pointer("/lineItemRenderer/text").unwrap_or(&Value::Null);
                let t = text_of(tn);
                let tt = t.trim();
                if tt.is_empty() || tt == "•" {
                    continue;
                }
                if channel_id.is_empty() {
                    if let Some(bid) = tn
                        .pointer("/runs/0/navigationEndpoint/browseEndpoint/browseId")
                        .and_then(Value::as_str)
                    {
                        if bid.starts_with("UC") {
                            channel_id = bid.to_string();
                        }
                    }
                }
                match accepted {
                    0 => channel = tt.to_string(),
                    1 => views_text = tt.to_string(),
                    2 => published_text = tt.to_string(),
                    _ => {}
                }
                accepted += 1;
            }
        }
    }
    // 进度（观看记录卡里才有）：`thumbnailOverlayResumePlaybackRenderer.percentDurationWatched`
    let mut progress = 0i64;
    if let Some(hdr) = r.pointer("/header/tileHeaderRenderer") {
        for p in collect(hdr, "thumbnailOverlayResumePlaybackRenderer") {
            if let Some(n) = p.get("percentDurationWatched").and_then(Value::as_i64) {
                progress = n.clamp(0, 100);
            }
        }
    }

    // 播放量里带 "No views" 之类时也照样展示；发布时间优先取第 3 条
    if published_text.is_empty() && !views_text.is_empty() && views_text.contains("ago") {
        published_text = std::mem::take(&mut views_text);
    }
    Some(json!({
        "vid": vid,
        "title": title,
        "channel": channel,
        "channel_id": channel_id,
        "dur": dur,
        "live": live,
        "views_text": views_text,
        "published_text": published_text,
        "badge": "",
        "progress": progress,
    }))
}

/// 树里**最浅层**的第一个翻页 token（`continuationCommand.token` / `nextContinuationData.continuation`）；
/// 同层取先出现的。跳过评论区 / 聊天 / frameworkUpdates。
fn tv_cont(doc: &Value) -> Option<String> {
    fn walk(v: &Value, depth: usize, best: &mut Option<(usize, String)>) {
        match v {
            Value::Object(m) => {
                let cand = m
                    .get("continuationCommand")
                    .and_then(|c| c.get("token"))
                    .and_then(Value::as_str)
                    .or_else(|| {
                        m.get("nextContinuationData")
                            .and_then(|c| c.get("continuation"))
                            .and_then(Value::as_str)
                    });
                if let Some(t) = cand {
                    let t = t.trim();
                    if !t.is_empty() {
                        match best {
                            Some((d, _)) if *d <= depth => {}
                            _ => *best = Some((depth, t.to_string())),
                        }
                    }
                }
                for (k, val) in m {
                    if matches!(k.as_str(), "comments" | "liveChat" | "frameworkUpdates" | "engagementPanels") {
                        continue;
                    }
                    walk(val, depth + 1, best);
                }
            }
            Value::Array(a) => {
                for val in a {
                    walk(val, depth + 1, best);
                }
            }
            _ => {}
        }
    }
    let mut best: Option<(usize, String)> = None;
    walk(doc, 0, &mut best);
    best.map(|(_, t)| t)
}

/// 订阅页「最相关」货架（有 header 又不是 Shorts 货架）排在最新几排上面会把新视频压下去 → 摘掉
/// （对齐 MyDouyin `client.go::dropRankedShelves`）。
fn drop_ranked_shelves(v: &mut Value) {
    match v {
        Value::Object(m) => {
            let drop_it = m
                .get("shelfRenderer")
                .map(|sh| sh.get("headerRenderer").is_some() && sh.get("tvhtml5ShelfRendererType").is_none())
                .unwrap_or(false);
            if drop_it {
                m.remove("shelfRenderer");
            }
            for (_, val) in m.iter_mut() {
                drop_ranked_shelves(val);
            }
        }
        Value::Array(a) => {
            for x in a.iter_mut() {
                drop_ranked_shelves(x);
            }
        }
        _ => {}
    }
}

fn hexval(b: u8) -> Option<u8> {
    match b {
        b'0'..=b'9' => Some(b - b'0'),
        b'a'..=b'f' => Some(b - b'a' + 10),
        b'A'..=b'F' => Some(b - b'A' + 10),
        _ => None,
    }
}

fn percent_decode(s: &str) -> Vec<u8> {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' && i + 2 < b.len() {
            if let (Some(h), Some(l)) = (hexval(b[i + 1]), hexval(b[i + 2])) {
                out.push(h * 16 + l);
                i += 3;
                continue;
            }
        }
        out.push(b[i]);
        i += 1;
    }
    out
}

fn find_channel_id(bytes: &[u8]) -> Option<String> {
    let ok = |c: u8| c.is_ascii_alphanumeric() || c == b'_' || c == b'-';
    if bytes.len() < 24 {
        return None;
    }
    for i in 0..=bytes.len() - 24 {
        if bytes[i] == b'U' && bytes[i + 1] == b'C' && bytes[i + 2..i + 24].iter().all(|&c| ok(c)) {
            return Some(String::from_utf8_lossy(&bytes[i..i + 24]).into_owned());
        }
    }
    None
}

/// TV 订阅页的频道 tab（每个频道一个 tab，`endpoint.browseEndpoint.params` 的 base64 里带 `UC…`）
/// → `[{id, name, params}]`；`params` 原样回传给订阅页做该频道筛选。
fn parse_tv_channels(doc: &Value) -> Vec<Value> {
    let mut out: Vec<Value> = Vec::new();
    let mut seen: Vec<String> = Vec::new();
    for tab in collect(doc, "tabRenderer") {
        let name = text_of(tab.get("title").unwrap_or(&Value::Null));
        let params = tab
            .pointer("/endpoint/browseEndpoint/params")
            .and_then(Value::as_str)
            .unwrap_or("")
            .trim()
            .to_string();
        if name.is_empty() || params.is_empty() {
            continue;
        }
        let raw = percent_decode(&params);
        let cleaned: String = String::from_utf8_lossy(&raw).chars().filter(|c| !c.is_whitespace()).collect();
        let Some(bytes) = crate::domain::b64::decode(&cleaned) else {
            continue;
        };
        let Some(id) = find_channel_id(&bytes) else {
            continue;
        };
        if seen.iter().any(|s| s == &id) {
            continue;
        }
        seen.push(id.clone());
        out.push(json!({ "id": id, "name": name, "params": params }));
    }
    out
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
                "progress": 0,
            }));
        }
    }
    for r in collect(doc, "tileRenderer") {
        if let Some(item) = tile_item(r) {
            let vid = item.get("vid").and_then(Value::as_str).unwrap_or("").to_string();
            if vid.is_empty() || seen.iter().any(|s| s == &vid) {
                continue;
            }
            seen.push(vid);
            out.push(item);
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

// ---------------------------------------------------------------------------
// 推荐屏蔽（不感兴趣 / 不看此频道）与账号媒体库（稍后观看 / 赞过的视频 / 观看记录）
// 对齐 MyDouyin `hidden.go` / `client.go::LibraryFeed`
// ---------------------------------------------------------------------------

/// 本地屏蔽列表（`<data_root>/youtube-hidden.json`）：首页推荐 / 订阅动态里过滤掉。
#[derive(Clone, Debug, Default)]
struct Hidden {
    videos: Vec<String>,
    channels: Vec<(String, String)>, // (id, name)
}

const HIDDEN_MAX_VIDEOS: usize = 1000;

fn hidden_path(core: &Core) -> Option<std::path::PathBuf> {
    store::safe_join(&core.data_root, "youtube-hidden.json")
}

fn load_hidden(core: &Core) -> Hidden {
    let Some(p) = hidden_path(core) else {
        return Hidden::default();
    };
    let Ok(raw) = std::fs::read_to_string(p) else {
        return Hidden::default();
    };
    let Ok(v) = serde_json::from_str::<Value>(&raw) else {
        return Hidden::default();
    };
    let videos = v
        .get("videos")
        .and_then(Value::as_array)
        .map(|a| a.iter().filter_map(Value::as_str).map(str::to_string).collect())
        .unwrap_or_default();
    let channels = v
        .get("channels")
        .and_then(Value::as_array)
        .map(|a| {
            a.iter()
                .filter_map(|c| {
                    let id = c.get("id").and_then(Value::as_str)?.to_string();
                    let name = c.get("name").and_then(Value::as_str).unwrap_or("").to_string();
                    Some((id, name))
                })
                .collect()
        })
        .unwrap_or_default();
    Hidden { videos, channels }
}

fn save_hidden(core: &Core, h: &Hidden) -> Result<(), AppError> {
    let Some(p) = hidden_path(core) else {
        return Err(AppError::with_detail(codes::YTDLP_FAIL_UNKNOWN, "hidden path invalid"));
    };
    if let Some(dir) = p.parent() {
        let _ = std::fs::create_dir_all(dir);
    }
    let channels: Vec<Value> = h
        .channels
        .iter()
        .map(|(id, name)| json!({ "id": id, "name": name }))
        .collect();
    let body = json!({ "videos": h.videos, "channels": channels });
    let text = serde_json::to_string_pretty(&body).unwrap_or_else(|_| "{}".to_string());
    std::fs::write(&p, text).map_err(|e| AppError::with_detail(codes::YTDLP_FAIL_UNKNOWN, format!("save hidden: {e}")))
}

/// 纯函数：按屏蔽列表过滤卡片（频道 ID 优先；没有 channel_id 时按频道名兜底）。
fn filter_hidden(h: &Hidden, items: Vec<Value>) -> Vec<Value> {
    if h.videos.is_empty() && h.channels.is_empty() {
        return items;
    }
    items
        .into_iter()
        .filter(|it| {
            let vid = it.get("vid").and_then(Value::as_str).unwrap_or("");
            if h.videos.iter().any(|v| v == vid) {
                return false;
            }
            let cid = it.get("channel_id").and_then(Value::as_str).unwrap_or("");
            let ch = it.get("channel").and_then(Value::as_str).unwrap_or("");
            !h.channels.iter().any(|(id, name)| {
                // 有 id 按 id 比；频道名也兜底（TVHTML5 tile 无 channel_id，按名屏蔽）
                (!id.is_empty() && id == cid) || (!name.is_empty() && name == ch)
            })
        })
        .collect()
}

fn hidden_values(h: &Hidden) -> Value {
    let channels: Vec<Value> = h
        .channels
        .iter()
        .map(|(id, name)| json!({ "id": id, "name": name }))
        .collect();
    json!({ "videos": h.videos, "channels": channels })
}

/// 把 `{items, …}` 响应里的 `items` 过一遍屏蔽列表（其它字段原样保留）。
fn filter_response(mut v: Value, h: &Hidden) -> Value {
    if h.videos.is_empty() && h.channels.is_empty() {
        return v;
    }
    if let Some(arr) = v.get("items").and_then(Value::as_array).cloned() {
        v["items"] = json!(filter_hidden(h, arr));
    }
    v
}

/// `yt_hide_video{vid, hide}` → `{hidden: string[]}`：本地屏蔽（hide=false 撤销）。
pub fn hide_video(core: &Core, vid: &str, hide: bool) -> Result<Value, AppError> {
    let v = vid.trim();
    if !crate::domain::url::is_vid(v) {
        return Err(AppError::with_detail(codes::URL_INVALID, "vid must be 11 chars [A-Za-z0-9_-]"));
    }
    let mut h = load_hidden(core);
    h.videos.retain(|x| x != v);
    if hide {
        h.videos.push(v.to_string());
        if h.videos.len() > HIDDEN_MAX_VIDEOS {
            let cut = h.videos.len() - HIDDEN_MAX_VIDEOS;
            h.videos.drain(0..cut);
        }
    }
    save_hidden(core, &h)?;
    logline!("[yt] hide_video vid={v} hide={hide} total={}", h.videos.len());
    Ok(hidden_values(&h))
}

/// `yt_hide_channel{cid, name?, hide}` → `{channels: {id,name}[]}`：本地屏蔽整个频道（hide=false 撤销）。
/// TVHTML5 卡片只给频道名、不给频道 ID → 允许 `cid` 为空、按 `name` 兜底屏蔽（存 `(id:"", name)`）。
pub fn hide_channel(core: &Core, cid: &str, name: Option<&str>, hide: bool) -> Result<Value, AppError> {
    let c = cid.trim();
    let nm = name.map(str::trim).unwrap_or("");
    if c.is_empty() {
        if nm.is_empty() {
            return Err(AppError::with_detail(codes::URL_INVALID, "cid or name is required"));
        }
    } else if !is_channel_id(c) {
        return Err(AppError::with_detail(codes::URL_INVALID, "cid must be UC + 22 chars"));
    }
    let mut h = load_hidden(core);
    let same = |id: &str, n: &str| (!c.is_empty() && id == c) || (!nm.is_empty() && n == nm);
    let old_name = h
        .channels
        .iter()
        .find(|(id, n)| same(id, n))
        .map(|(_, n)| n.clone())
        .unwrap_or_default();
    h.channels.retain(|(id, n)| !same(id, n));
    if hide {
        let n = if !nm.is_empty() { nm.to_string() } else { old_name };
        h.channels.push((c.to_string(), n));
    }
    save_hidden(core, &h)?;
    logline!("[yt] hide_channel cid={c} hide={hide} total={}", h.channels.len());
    let channels: Vec<Value> = h.channels.iter().map(|(id, name)| json!({ "id": id, "name": name })).collect();
    Ok(json!({ "channels": channels }))
}

fn is_channel_id(s: &str) -> bool {
    let b = s.as_bytes();
    b.len() == 24 && b.starts_with(b"UC") && b[2..].iter().all(|c| c.is_ascii_alphanumeric() || *c == b'_' || *c == b'-')
}

/// 账号媒体库的 browseId（对齐 MyDouyin `types.go` 常量）。
fn library_bid(kind: &str) -> Option<&'static str> {
    match kind {
        "watch_later" => Some("VLWL"),
        "liked" => Some("VLLL"),
        "history" => Some("FEhistory"),
        _ => None,
    }
}

/// `yt_library_feed{kind, cursor?}` → `{items, cursor}`：TVHTML5 读账号的
/// 稍后观看（`VLWL`）/ 赞过的视频（`VLLL`）/ 观看记录（`FEhistory`）；需登录。
/// 观看记录卡带 `progress`（0–100）。
pub fn library_feed(core: &Core, kind: &str, cursor: Option<&str>) -> Result<Value, AppError> {
    let Some(bid) = library_bid(kind.trim()) else {
        return Err(AppError::with_detail(codes::URL_INVALID, "kind must be watch_later|liked|history"));
    };
    let Some((token, proxy)) = account::try_token(core) else {
        return Err(AppError::with_detail(codes::AUTH_REQUIRED, "library needs login"));
    };
    let cur = cursor.unwrap_or("").trim();
    let body = if cur.is_empty() {
        json!({ "browseId": bid })
    } else {
        json!({ "continuation": cur })
    };
    let doc = ytapi::tv_json(&proxy, &token, "browse", &body, Duration::from_secs(20))?;
    let items = feed_items(&doc);
    let cont = tv_cont(&doc).unwrap_or_default();
    Ok(json!({ "items": items, "cursor": cont }))
}

/// TVHTML5 响应里该频道是否已订阅（`subscribeButtonRenderer{subscribed, channelId}`）。
fn tv_subscribed(doc: &Value, cid: &str) -> bool {
    if cid.is_empty() {
        return false;
    }
    for b in collect(doc, "subscribeButtonRenderer") {
        if b.get("channelId").and_then(Value::as_str) == Some(cid) {
            return b.get("subscribed").and_then(Value::as_bool).unwrap_or(false);
        }
    }
    false
}

/// TVHTML5 响应里该视频是否已点赞（`likeButtonRenderer{target.videoId, likeStatus}`）。
fn tv_liked(doc: &Value, vid: &str) -> bool {
    for b in collect(doc, "likeButtonRenderer") {
        if b.pointer("/target/videoId").and_then(Value::as_str) == Some(vid) {
            return b.get("likeStatus").and_then(Value::as_str) == Some("LIKE");
        }
    }
    false
}

/// 标量显示用的频道 ID 校验（`UC` + 22 位）。
pub fn is_uc(cid: &str) -> bool {
    is_channel_id(cid.trim())
}

// ---------------------------------------------------------------------------
// 首页推荐：登录态 = 账号个性化（TVHTML5 FEwhat_to_watch，分页 + 刷新去重）；
// 匿名 = 主题墙交错（音乐 / 新闻 / 课程 / 体育 / 直播），不再是通用匿名流
// ---------------------------------------------------------------------------

/// 匿名首页的主题频道（对齐 MyDouyin `ExploreChannels[:5]`；都是官方频道，匿名可读）。
const TOPIC_CHANNELS: [(&str, &str); 5] = [
    ("音乐", "UC-9-kyTW8ZkZNDHQJ6FgpwQ"),
    ("新闻", "UCYfdidRxbB8Qhf0Nx7ioOYw"),
    ("课程", "UCtFRv9O2AHqOZjjynzrv-xg"),
    ("体育", "UCEgdi0XIXXZ-qJOFPf4JSKw"),
    ("直播", "UC4R8DWoMoI7CAwX8_LjQHig"),
];

const HOME_KEEP_SEEN: usize = 400;
const HOME_MIN_NEW: usize = 12;
const HOME_MAX_TRIES: usize = 3;

/// 首页「最近给过什么」的记忆（刷新时避开这些，并记住翻到哪一页）。
struct HomeSeen {
    account: String,
    seen: std::collections::VecDeque<String>,
    frontier: String,
}

static HOME_SEEN: Mutex<Option<HomeSeen>> = Mutex::new(None);

fn home_seen_reset(account: &str) {
    if let Ok(mut g) = HOME_SEEN.lock() {
        let st = g.get_or_insert_with(|| HomeSeen {
            account: account.to_string(),
            seen: std::collections::VecDeque::new(),
            frontier: String::new(),
        });
        if st.account != account {
            st.account = account.to_string();
            st.seen.clear();
            st.frontier.clear();
        }
    }
}

fn home_frontier() -> String {
    HOME_SEEN
        .lock()
        .ok()
        .and_then(|g| g.as_ref().map(|s| s.frontier.clone()))
        .unwrap_or_default()
}

fn home_set_frontier(tok: &str) {
    if let Ok(mut g) = HOME_SEEN.lock() {
        if let Some(st) = g.as_mut() {
            st.frontier = tok.to_string();
        }
    }
}

/// 过滤掉最近已展示过的；剩下的标记为已展示。不传`mark` 时只看不记。
fn home_unseen(items: &[Value], mark: bool) -> Vec<Value> {
    let mut out = Vec::new();
    let Ok(mut g) = HOME_SEEN.lock() else {
        return items.to_vec();
    };
    let Some(st) = g.as_mut() else {
        return items.to_vec();
    };
    for it in items {
        let vid = it.get("vid").and_then(Value::as_str).unwrap_or("");
        if vid.is_empty() || st.seen.iter().any(|s| s == vid) {
            continue;
        }
        if mark {
            st.seen.push_back(vid.to_string());
            while st.seen.len() > HOME_KEEP_SEEN {
                st.seen.pop_front();
            }
        }
        out.push(it.clone());
    }
    out
}

fn tv_browse_home(token: &str, proxy: &str, continuation: &str) -> Result<Value, AppError> {
    let body = if continuation.is_empty() {
        json!({ "browseId": "FEwhat_to_watch" })
    } else {
        json!({ "continuation": continuation })
    };
    ytapi::tv_json(proxy, token, "browse", &body, Duration::from_secs(20))
}

fn account_home(token: &str, proxy: &str, cursor: &str) -> Result<Value, AppError> {
    if !cursor.is_empty() {
        let doc = tv_browse_home(token, proxy, cursor)?;
        let items = feed_items(&doc);
        let cont = tv_cont(&doc).unwrap_or_default();
        if !cont.is_empty() {
            home_set_frontier(&cont);
        }
        let unseen = home_unseen(&items, true);
        let out = if unseen.is_empty() { items } else { unseen };
        return Ok(json!({ "items": out, "cursor": cont, "source": "account" }));
    }
    // 刷新：先拿第一页，避开最近展示过的；不够一屏就从上次翻到的最远页继续读（最多 3 次）
    let doc = tv_browse_home(token, proxy, "")?;
    let first = feed_items(&doc);
    let mut cont = tv_cont(&doc).unwrap_or_default();
    let mut got = home_unseen(&first, true);
    let frontier = home_frontier();
    if !frontier.is_empty() && frontier != cont {
        if let Ok(d2) = tv_browse_home(token, proxy, &frontier) {
            let more = feed_items(&d2);
            got.extend(home_unseen(&more, true));
            if let Some(c2) = tv_cont(&d2) {
                cont = c2;
            }
        }
    }
    let mut tries = 0;
    while got.len() < HOME_MIN_NEW && !cont.is_empty() && tries < HOME_MAX_TRIES {
        let next_doc = match tv_browse_home(token, proxy, &cont) {
            Ok(d) => d,
            Err(_) => break,
        };
        let more = feed_items(&next_doc);
        let unseen = home_unseen(&more, true);
        got.extend(unseen);
        cont = tv_cont(&next_doc).unwrap_or_default();
        tries += 1;
    }
    if !cont.is_empty() {
        home_set_frontier(&cont);
    }
    let out = if got.is_empty() { first } else { got };
    if out.is_empty() {
        return Err(net("home feed: no items in response"));
    }
    Ok(json!({ "items": out, "cursor": cont, "source": "account" }))
}

/// 匿名首页：4 个主题频道各拿第一页，轮转交错去重（音乐 / 新闻 / 课程 / 体育混排）。
fn topic_wall(proxy: &str) -> Result<Value, AppError> {
    let lists: Vec<Vec<Value>> = std::thread::scope(|s| {
        let hs: Vec<_> = TOPIC_CHANNELS
            .iter()
            .map(|(_, id)| {
                s.spawn(move || {
                    innertube(proxy, "browse", json!({ "browseId": id }))
                        .map(|d| feed_items(&d))
                        .unwrap_or_default()
                })
            })
            .collect();
        hs.into_iter()
            .map(|h| h.join().unwrap_or_default())
            .collect()
    });
    let mut out: Vec<Value> = Vec::new();
    let mut seen: Vec<String> = Vec::new();
    let mut i = 0usize;
    loop {
        let mut more = false;
        for l in &lists {
            if i >= l.len() {
                continue;
            }
            more = true;
            let it = &l[i];
            let vid = it.get("vid").and_then(Value::as_str).unwrap_or("");
            if !vid.is_empty() && !seen.iter().any(|s| s == vid) {
                seen.push(vid.to_string());
                out.push(it.clone());
            }
        }
        if !more {
            break;
        }
        i += 1;
    }
    if out.is_empty() {
        // 主题墙拿不到 → 退回匿名 FEwhat_to_watch（VISIONOS）
        let doc = innertube(proxy, "browse", json!({ "browseId": "FEwhat_to_watch" }))?;
        out = feed_items(&doc);
    }
    if out.is_empty() {
        return Err(net("home feed: no items in response"));
    }
    Ok(json!({ "items": out, "cursor": "", "source": "topic" }))
}

/// 首页推荐 → `{ items, cursor, source }`。
/// - 已登录：账号个性化（TVHTML5 `FEwhat_to_watch`），`cursor` 为空 = 刷新（避开最近展示过的），
///   非空 = 接着翻；`source: "account"`；
/// - 未登录：主题墙交错，`cursor` 恒空；`source: "topic"`。
pub fn home_feed(core: &Core, cursor: Option<&str>) -> Result<Value, AppError> {
    let cur = cursor.unwrap_or("").trim().to_string();
    let acct = core
        .settings_snapshot()
        .pointer("/tube/account/account_id")
        .and_then(Value::as_str)
        .unwrap_or("anon")
        .to_string();
    home_seen_reset(&acct);
    let hidden = load_hidden(core);
    if let Some((token, proxy)) = account::try_token(core) {
        match account_home(&token, &proxy, &cur) {
            Ok(v) => return Ok(filter_response(v, &hidden)),
            Err(e) => {
                eprintln!("[yt] home account feed failed code={} detail={} -> fallback", e.code, e.detail.as_deref().unwrap_or(""));
            }
        }
    }
    if !cur.is_empty() {
        return Ok(json!({ "items": [], "cursor": "", "source": "topic" }));
    }
    let proxy = crate::domain::effective_proxy(core);
    Ok(filter_response(topic_wall(&proxy)?, &hidden))
}

/// 账号订阅动态：TVHTML5 `browse FEsubscriptions`（所有已订阅频道按时间倒序混排；最新在前）
/// → `{ items, cursor, channels }`；`channels` 只在第一页（`cursor` 为空）返回：
/// `[{id, name, params}]`，`params` 传回 `params` 参数即筛该频道。
/// 未登录 → `AUTH_REQUIRED`（前端退回本地源列表）。
pub fn subs_feed(core: &Core, cursor: Option<&str>, params: Option<&str>) -> Result<Value, AppError> {
    let Some((token, proxy)) = account::try_token(core) else {
        return Err(AppError::with_detail(codes::AUTH_REQUIRED, "subscriptions need login"));
    };
    let cur = cursor.unwrap_or("").trim();
    let mut body = if cur.is_empty() {
        json!({ "browseId": "FEsubscriptions" })
    } else {
        json!({ "continuation": cur })
    };
    if cur.is_empty() {
        if let Some(p) = params.map(str::trim).filter(|p| !p.is_empty()) {
            body["params"] = json!(p);
        }
    }
    let mut doc = ytapi::tv_json(&proxy, &token, "browse", &body, Duration::from_secs(20))?;
    let channels = if cur.is_empty() { parse_tv_channels(&doc) } else { Vec::new() };
    drop_ranked_shelves(&mut doc);
    let items = feed_items(&doc);
    let cont = tv_cont(&doc).unwrap_or_default();
    let hidden = load_hidden(core);
    let items = filter_hidden(&hidden, items);
    Ok(json!({ "items": items, "cursor": cont, "channels": channels }))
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
    // 「直播」筛选：YouTube 的固定 params（只留直播，不带别的筛选）；对齐 MyDouyin `SearchLive`
    if kind == Some("live") {
        return "EgJAAQ==".to_string();
    }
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
/// `token` 非空（已登录）：再走一次 TVHTML5 `next` 带账号态，补 `subscribed` / `liked`（可选增强，失败不报错）。
pub fn watch_detail(proxy: &str, vid: &str, token: Option<&str>) -> Result<Value, AppError> {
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

    // 登录态：TVHTML5 `next` 给账号态（已订阅 / 已点赞；可选增强，失败不报错）
    let mut subscribed = false;
    let mut liked = false;
    let mut tv_likes: Option<i64> = None;
    if let Some(tok) = token.filter(|t| !t.is_empty()) {
        if let Ok(tv) = ytapi::tv_json(proxy, tok, "next", &json!({ "videoId": vid }), Duration::from_secs(12)) {
            subscribed = tv_subscribed(&tv, &channel_id);
            liked = tv_liked(&tv, vid);
            for b in collect(&tv, "likeButtonRenderer") {
                if b.pointer("/target/videoId").and_then(Value::as_str) == Some(vid) {
                    if let Some(n) = b.get("likeCount").and_then(Value::as_i64) {
                        tv_likes = Some(n);
                    }
                }
            }
        }
    }
    if likes.is_none() {
        likes = tv_likes;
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
        "subscribed": subscribed,
        "liked": liked,
        "duration": duration,
        "heights": heights,
        "captions": captions,
        "related": related,
    }))
}

// ---------------------------------------------------------------------------
// 频道页
// ---------------------------------------------------------------------------

/// 频道页 → `{ id, name, handle, avatar, banner, subs_text, videos_text, description, items, cursor, subscribed }`。
/// `token` 非空（已登录）且第一页：再走一次 TVHTML5 `browse{cid}` 读订阅状态（对齐 MyDouyin `Channel`）。
pub fn channel_page(proxy: &str, cid: &str, cursor: Option<&str>, token: Option<&str>) -> Result<Value, AppError> {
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
    let mut subscribed = false;
    if cursor.filter(|c| !c.is_empty()).is_none() {
        if let Some(tok) = token.filter(|t| !t.is_empty()) {
            if let Ok(tv) = ytapi::tv_json(proxy, tok, "browse", &json!({ "browseId": cid }), Duration::from_secs(15)) {
                subscribed = tv_subscribed(&tv, cid);
            }
        }
    }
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
        "subscribed": subscribed,
        "items": items,
        "cursor": next_token(&doc),
    }))
}

// ---------------------------------------------------------------------------
// 字幕（timedtext json3）+ 字幕翻译（对齐 MyDouyin `translate.go`：clients5 批量 POST）
// ---------------------------------------------------------------------------

/// 已是中文（大部分汉字、无假名/谚文）→ 不用翻。
fn is_chinese(s: &str) -> bool {
    let mut han = 0usize;
    let mut other = 0usize;
    for r in s.chars() {
        let c = r as u32;
        if (0x3040..=0x30ff).contains(&c) || (0xac00..=0xd7af).contains(&c) {
            return false; // 假名 / 谚文
        }
        if (0x4e00..=0x9fff).contains(&c) {
            han += 1;
        } else if r.is_alphanumeric() {
            other += 1;
        }
    }
    han > 0 && han * 2 >= han + other
}

/// www-form-urlencoded 的值编码（unreserved 保留，其余 UTF-8 字节 %XX）。
pub(crate) fn form_encode(s: &str) -> String {
    let mut out = String::with_capacity(s.len() * 2);
    for &b in s.as_bytes() {
        match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => out.push(b as char),
            b' ' => out.push('+'),
            _ => out.push_str(&format!("%{b:02X}")),
        }
    }
    out
}

/// 解析 clients5 批量翻译回包：`[["你好","en"],["世界","en"]]` → `["你好","世界"]`。
/// 形状不符 / 条数对不上 → `None`（调用方保留原文）。
fn parse_clients5(body: &str, n: usize) -> Option<Vec<String>> {
    let v: Value = serde_json::from_str(body).ok()?;
    let arr = v.as_array()?;
    if arr.len() != n {
        return None;
    }
    let mut out = Vec::with_capacity(n);
    for it in arr {
        let s = match it {
            Value::Array(a) => a.first().and_then(Value::as_str).unwrap_or(""),
            Value::String(s) => s.as_str(),
            _ => "",
        };
        out.push(s.trim().to_string());
    }
    Some(out)
}

/// 批量把文本翻成中文（clients5 端点；每批 ≤24 条，最多 3 批并发；失败保留原文）。
fn translate_texts(proxy: &str, texts: &[String]) -> Vec<String> {
    let mut out: Vec<String> = texts.to_vec();
    const BATCH: usize = 24;
    const MAX_BATCHES: usize = 8;
    let url = "https://clients5.google.com/translate_a/t?client=dict-chrome-ex&sl=auto&tl=zh-CN";
    let batches: Vec<(usize, usize)> = (0..texts.len())
        .step_by(BATCH)
        .take(MAX_BATCHES)
        .map(|s| (s, (s + BATCH).min(texts.len())))
        .collect();
    let results: Vec<(usize, Option<Vec<String>>)> = std::thread::scope(|sc| {
        let mut hs = Vec::new();
        for (s, e) in batches {
            let chunk: Vec<&String> = texts[s..e].iter().collect();
            hs.push(sc.spawn(move || {
                let body = chunk.iter().map(|t| format!("q={}", form_encode(t))).collect::<Vec<_>>().join("&");
                let hdrs = [
                    ("Content-Type", "application/x-www-form-urlencoded; charset=UTF-8".to_string()),
                    ("User-Agent", engine::DIRECT_UA.to_string()),
                ];
                let res = ytapi::curl_json("POST", url, &hdrs, Some(&body), proxy, Duration::from_secs(12))
                    .ok()
                    .filter(|r| r.status == 200)
                    .and_then(|r| parse_clients5(&r.body, chunk.len()));
                (s, res)
            }));
        }
        hs.into_iter().map(|h| h.join().unwrap_or((0, None))).collect()
    });
    for (s, res) in results {
        if let Some(tr) = res {
            for (i, t) in tr.into_iter().enumerate() {
                if !t.is_empty() && s + i < out.len() {
                    out[s + i] = t;
                }
            }
        }
    }
    out
}

/// 取一条字幕轨的定时文本：优先 `lang`，否则 zh-Hans → zh → en → 第一条。
/// 返回 `{ lang, cues: [{ t, d, text }] }`（`t`/`d` 毫秒）。
/// `translate=true`：把非中文的字幕句批量翻成中文，替换 `text`（失败保留原文），`translated` 表示是否真的翻了。
pub fn captions(proxy: &str, vid: &str, lang: Option<&str>, translate: bool) -> Result<Value, AppError> {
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
    let mut translated = false;
    if translate && !cues.is_empty() {
        // 去重后批量翻（同一句重复出现只翻一次）
        let mut uniq: Vec<String> = Vec::new();
        let mut idx: Vec<usize> = Vec::with_capacity(cues.len());
        for c in &cues {
            let t = c.get("text").and_then(Value::as_str).unwrap_or("").trim().to_string();
            if t.is_empty() || is_chinese(&t) {
                idx.push(usize::MAX);
                continue;
            }
            match uniq.iter().position(|u| u == &t) {
                Some(p) => idx.push(p),
                None => {
                    uniq.push(t);
                    idx.push(uniq.len() - 1);
                }
            }
        }
        if !uniq.is_empty() {
            let tr = translate_texts(proxy, &uniq);
            for (i, c) in cues.iter_mut().enumerate() {
                let k = idx[i];
                if k != usize::MAX {
                    if let Some(t) = tr.get(k) {
                        if !t.is_empty() && t != &uniq[k] {
                            c["text"] = json!(t);
                            translated = true;
                        }
                    }
                }
            }
        }
    }
    Ok(json!({ "lang": picked_lang, "cues": cues, "translated": translated }))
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
    fn tv_tiles_and_continuation() {
        // 2026-12 的 TVHTML5 订阅页形态：最相关货架（有 headerRenderer）+ 几排最新 tileRenderer + 翻页 token
        let mut doc: Value = serde_json::from_str(r#"{
            "contents": {"tvBrowseRenderer": {"content": {"tvSecondaryNavRenderer": {"sections": [{"tvSecondaryNavSectionRenderer": {"tabs": [
                {"tabRenderer": {
                    "title": "全部",
                    "endpoint": {"browseEndpoint": {"browseId": "FEsubscriptions"}},
                    "content": {"tvSurfaceContentRenderer": {"content": {"sectionListRenderer": {"contents": [
                        {"shelfRenderer": {
                            "headerRenderer": {"shelfHeaderRenderer": {}},
                            "content": {"horizontalListRenderer": {"items": [
                                {"tileRenderer": {
                                    "contentType": "TILE_CONTENT_TYPE_VIDEO",
                                    "onSelectCommand": {"watchEndpoint": {"videoId": "oldoldold01"}},
                                    "metadata": {"tileMetadataRenderer": {"title": {"simpleText": "8 days old"}}}
                                }}
                            ]}}
                        }},
                        {"shelfRenderer": {
                            "tvhtml5Metadata": {"retainShelfIndex": true},
                            "content": {"horizontalListRenderer": {"items": [
                                {"tileRenderer": {
                                    "contentType": "TILE_CONTENT_TYPE_VIDEO",
                                    "onSelectCommand": {"watchEndpoint": {"videoId": "newnewnew01"}},
                                    "header": {"tileHeaderRenderer": {
                                        "thumbnail": {"thumbnails": [{"url": "https://i.ytimg.com/vi/newnewnew01/hq.jpg"}]},
                                        "thumbnailOverlays": [{"thumbnailOverlayTimeStatusRenderer": {"text": {"simpleText": "12:34"}, "style": "DEFAULT"}}]
                                    }},
                                    "metadata": {"tileMetadataRenderer": {
                                        "title": {"simpleText": "新视频"},
                                        "lines": [
                                            {"lineRenderer": {"items": [
                                                {"lineItemRenderer": {"text": {"runs": [{"text": "测试频道", "navigationEndpoint": {"browseEndpoint": {"browseId": "UC1234567890123456789012"}}}]}}}
                                            ]}},
                                            {"lineRenderer": {"items": [
                                                {"lineItemRenderer": {"text": {"simpleText": "1,234 views"}}},
                                                {"lineItemRenderer": {"text": {"simpleText": "•"}}},
                                                {"lineItemRenderer": {"text": {"simpleText": "2 hours ago"}}}
                                            ]}}
                                        ]
                                    }}
                                }},
                                {"tileRenderer": {
                                    "contentType": "TILE_CONTENT_TYPE_PLAYLIST",
                                    "contentId": "PLxyz",
                                    "metadata": {"tileMetadataRenderer": {"title": {"simpleText": "列表不要"}}}
                                }}
                            ]}}
                        }}
                    ], "continuations": [{"nextContinuationData": {"continuation": "older"}}]}}}}
                }},
                {"tabRenderer": {
                    "title": "KyleX",
                    "endpoint": {"browseEndpoint": {"params": "igMaChhVQ05zMGFWNWk3VFJ3UXpPeVVzZVNfd3c%3D"}}
                }}
            ]}}]}}}}
}"#).unwrap();
        drop_ranked_shelves(&mut doc);
        let items = feed_items(&doc);
        assert_eq!(items.len(), 1, "最相关货架与播放列表卡都摘掉");
        let it = &items[0];
        assert_eq!(it["vid"], "newnewnew01");
        assert_eq!(it["title"], "新视频");
        assert_eq!(it["channel"], "测试频道");
        assert_eq!(it["channel_id"], "UC1234567890123456789012");
        assert_eq!(it["dur"], 754);
        assert_eq!(it["views_text"], "1,234 views");
        assert_eq!(it["published_text"], "2 hours ago");
        assert_eq!(tv_cont(&doc).as_deref(), Some("older"));

        let chans = parse_tv_channels(&doc);
        assert_eq!(chans.len(), 1);
        assert_eq!(chans[0]["id"], "UCNs0aV5i7TRwQzOyUseS_ww");
        assert_eq!(chans[0]["name"], "KyleX");
        assert_eq!(chans[0]["params"], "igMaChhVQ05zMGFWNWk3VFJ3UXpPeVVzZVNfd3c%3D");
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

    #[test]
    fn live_search_and_library_bids() {
        assert_eq!(search_params(Some("views"), None, Some("live")), "EgJAAQ==");
        assert_eq!(library_bid("watch_later"), Some("VLWL"));
        assert_eq!(library_bid("liked"), Some("VLLL"));
        assert_eq!(library_bid("history"), Some("FEhistory"));
        assert_eq!(library_bid("nope"), None);
    }

    #[test]
    fn tv_account_state_fields() {
        let doc = json!({
            "a": {"subscribeButtonRenderer": {"channelId": "UC1234567890123456789012", "subscribed": true}},
            "b": {"likeButtonRenderer": {"target": {"videoId": "dQw4w9WgXcQ"}, "likeStatus": "LIKE"}},
            "c": {"likeButtonRenderer": {"target": {"videoId": "aaaaaaaaaaa"}, "likeStatus": "DISLIKE"}}
        });
        assert!(tv_subscribed(&doc, "UC1234567890123456789012"));
        assert!(!tv_subscribed(&doc, "UCother"));
        assert!(tv_liked(&doc, "dQw4w9WgXcQ"));
        assert!(!tv_liked(&doc, "aaaaaaaaaaa"));
        assert!(is_uc("UC1234567890123456789012"));
        assert!(!is_uc("VLWL"));
    }

    #[test]
    fn hidden_filter_drops_videos_and_channels() {
        let h = Hidden {
            videos: vec!["dQw4w9WgXcQ".to_string()],
            channels: vec![("UC1234567890123456789012".to_string(), "不看".to_string())],
        };
        let items = vec![
            json!({"vid": "dQw4w9WgXcQ", "channel_id": "UCaaa", "channel": "A"}),
            json!({"vid": "aaaaaaaaaaa", "channel_id": "UC1234567890123456789012", "channel": "不看"}),
            json!({"vid": "bbbbbbbbbbb", "channel_id": "", "channel": "不看"}),
            json!({"vid": "ccccccccccc", "channel_id": "UCccc", "channel": "C"}),
        ];
        let kept = filter_hidden(&h, items);
        assert_eq!(kept.len(), 1);
        assert_eq!(kept[0]["vid"], "ccccccccccc");
    }

    #[test]
    fn hidden_channel_name_only_matches_nameless_tiles() {
        let h = Hidden { videos: vec![], channels: vec![(String::new(), "某频道".to_string())] };
        let items = vec![
            json!({"vid": "aaaaaaaaaaa", "channel_id": "", "channel": "某频道"}),
            json!({"vid": "bbbbbbbbbbb", "channel_id": "", "channel": "别的"}),
        ];
        let kept = filter_hidden(&h, items);
        assert_eq!(kept.len(), 1);
        assert_eq!(kept[0]["vid"], "bbbbbbbbbbb");
        assert_eq!(hidden_values(&h)["channels"][0]["name"], "某频道");
    }

    #[test]
    fn translate_reply_and_chinese_detection() {
        assert!(is_chinese("你好世界"));
        assert!(!is_chinese("hello world"));
        assert!(!is_chinese("こんにちは世界"));
        let tr = parse_clients5(r#"[["你好世界","en"],["这是测试","en"]]"#, 2).unwrap();
        assert_eq!(tr, vec!["你好世界".to_string(), "这是测试".to_string()]);
        assert!(parse_clients5(r#"[["only one","en"]]"#, 2).is_none(), "条数对不上要拒");
        assert!(parse_clients5("not json", 1).is_none());
    }
}
