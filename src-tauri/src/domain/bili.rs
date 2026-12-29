//! 哔哩哔哩（B 站）匿名接口客户端（IPC.md v1.7 · 对齐 MyDouyin `internal/bili`，Apache-2.0）。
//!
//! 零新增 crate：出网走 `/usr/bin/curl`（[`ytapi::curl_json`]），WBI 签名用 [`crate::domain::wbi`]。
//! 匿名可用：推荐流 / 热门 / 排行 / 搜索 / 详情（含标签、相关推荐、画质档）/ 取流（durl 单文件 mp4）/
//! 评论（匿名仅回少量热门评论，自动标 `limited`）/ 回复翻页 / 短链（b23.tv/BV… 本地解析）。
//!
//! 安全：`buvid3/buvid4`（设备指纹）存在 `<data_root>/bili-device.json`（0600），
//! **不进日志、不进错误 detail**；错误 detail 只带 HTTP 状态 / 业务 code / 截断后的 msg。

use std::sync::Mutex;
use std::time::Duration;

use serde_json::{json, Value};

use crate::domain::ytapi::curl_json;
use crate::domain::wbi;
use crate::domain::{plat_auth, qr};
use crate::domain::NetEnv;
use crate::error::{codes, AppError};
use crate::store;

/// 浏览器 UA（桌面 Chrome；B 站 Web 接口按它签 WBI / 下发改写后的封面与取流地址）。
pub const UA: &str = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
pub const VID_PREFIX: &str = "bili:";
const BASE: &str = "https://api.bilibili.com";
const REFER: &str = "https://www.bilibili.com/";
const SEARCH_REFER: &str = "https://search.bilibili.com/";
const TIMEOUT: Duration = Duration::from_secs(12);
const WBI_TTL_SECS: i64 = 12 * 3600;
const DEVICE_FILE: &str = "bili-device.json";

struct WbiCache {
    mixin: String,
    at: i64,
}

static WBI_CACHE: Mutex<Option<WbiCache>> = Mutex::new(None);
static DEVICE: Mutex<Option<(String, String)>> = Mutex::new(None);
/// bvid → aid 小缓存（评论 / 播放复用，最多 32 条）。
static AID_CACHE: Mutex<Vec<(String, i64)>> = Mutex::new(Vec::new());

fn now_secs() -> i64 {
    store::now_secs()
}

fn net(detail: impl Into<String>) -> AppError {
    AppError::with_detail(codes::NETWORK, detail)
}

fn invalid(detail: impl Into<String>) -> AppError {
    AppError::with_detail(codes::URL_INVALID, detail)
}

// ---------------------------------------------------------------------------
// 标识 / 纯函数工具
// ---------------------------------------------------------------------------

/// `BV` + 10 位字母数字（12 字符）。
pub fn is_bvid(s: &str) -> bool {
    s.len() == 12 && s.starts_with("BV") && s.as_bytes()[2..].iter().all(|b| b.is_ascii_alphanumeric())
}

/// 带前缀的 vid：`bili:BVxxxxxxxxxx`。
pub fn is_bili_vid(vid: &str) -> bool {
    vid.strip_prefix(VID_PREFIX).map(is_bvid).unwrap_or(false)
}

/// 从 `bili:BV…` 取 bvid；非法 → None。
pub fn bvid_of(vid: &str) -> Option<&str> {
    vid.strip_prefix(VID_PREFIX).filter(|b| is_bvid(b))
}

/// 接受 `bili:BV…` 或裸 `BV…`：命令层按前缀分派后传进来的是带前缀 vid，
/// 而 `detail` 等纯函数历史上只认裸 bvid（2026-12-23 真机报障：watch 页 URL_INVALID 的根因）。
pub fn bvid_any(vid: &str) -> Option<&str> {
    let v = vid.trim();
    bvid_of(v).or_else(|| is_bvid(v).then_some(v))
}

pub fn prefixed(bvid: &str) -> String {
    format!("{VID_PREFIX}{bvid}")
}

/// 去 HTML 标签 + 反转义实体 + 压空白（搜索结果标题带 `<em class="keyword">`）。
pub fn clean_html_text(input: &str) -> String {
    let mut stripped = String::with_capacity(input.len());
    let mut in_tag = false;
    for ch in input.chars() {
        match ch {
            '<' => in_tag = true,
            '>' => in_tag = false,
            _ if !in_tag => stripped.push(ch),
            _ => {}
        }
    }
    let decoded = unescape_html(&stripped);
    decoded.split_whitespace().collect::<Vec<_>>().join(" ")
}

fn unescape_html(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut rest = s;
    while let Some(i) = rest.find('&') {
        out.push_str(&rest[..i]);
        let tail = &rest[i..];
        let Some(semi) = tail.find(';') else {
            out.push_str(tail);
            return out;
        };
        if semi > 12 {
            out.push('&');
            rest = &tail[1..];
            continue;
        }
        let ent = &tail[1..semi];
        let rep: Option<String> = match ent {
            "amp" => Some("&".to_string()),
            "lt" => Some("<".to_string()),
            "gt" => Some(">".to_string()),
            "quot" => Some("\"".to_string()),
            "apos" | "#39" => Some("'".to_string()),
            "nbsp" => Some(" ".to_string()),
            _ if ent.starts_with("#x") || ent.starts_with("#X") => {
                u32::from_str_radix(&ent[2..], 16).ok().and_then(char::from_u32).map(|c| c.to_string())
            }
            _ if ent.starts_with('#') => ent[1..].parse::<u32>().ok().and_then(char::from_u32).map(|c| c.to_string()),
            _ => None,
        };
        if let Some(r) = rep {
            out.push_str(&r);
        } else {
            out.push('&');
            out.push_str(ent);
            out.push(';');
        }
        rest = &tail[semi + 1..];
    }
    out.push_str(rest);
    out
}

/// 封面 / 头像 URL 归一：`//…` → `https://…`；`http://…` → `https://…`；其余原样 trim。
pub fn normalize_img_url(raw: &str) -> String {
    let u = raw.trim();
    if let Some(rest) = u.strip_prefix("//") {
        format!("https://{rest}")
    } else if let Some(rest) = u.strip_prefix("http://") {
        format!("https://{rest}")
    } else {
        u.to_string()
    }
}

/// 中文计数：`12345` → `1.2万`；`123456789` → `1.2亿`。
pub fn fmt_count(n: i64) -> String {
    if n <= 0 {
        return "0".to_string();
    }
    let trim = |v: f64| -> String {
        let s = format!("{v:.1}");
        s.trim_end_matches(".0").to_string()
    };
    if n >= 100_000_000 {
        format!("{}亿", trim(n as f64 / 100_000_000.0))
    } else if n >= 10_000 {
        format!("{}万", trim(n as f64 / 10_000.0))
    } else {
        n.to_string()
    }
}

/// unix 秒 → `YYYY-MM-DD`（东八区）。
pub fn fmt_date(ts: i64) -> String {
    if ts <= 0 {
        return String::new();
    }
    let days = (ts + 8 * 3600).div_euclid(86400);
    // Howard Hinnant civil_from_days
    let z = days + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146_096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = if m <= 2 { y + 1 } else { y };
    format!("{y:04}-{m:02}-{d:02}")
}

/// 搜索结果的时长字符串（`"2398:14"` / `"9:3"`）→ 秒；非法 → 0。
pub fn parse_clock_duration(s: &str) -> i64 {
    let t = s.trim();
    if t.is_empty() {
        return 0;
    }
    let mut total: i64 = 0;
    let mut parts = 0;
    for seg in t.split(':') {
        let Ok(v) = seg.trim().parse::<i64>() else {
            return 0;
        };
        if v < 0 {
            return 0;
        }
        total = total * 60 + v;
        parts += 1;
        if parts > 3 {
            return 0;
        }
    }
    if parts == 0 {
        0
    } else {
        total
    }
}

/// B 站 qn（画质编号）→ 高度（px）。
pub fn qn_height(qn: i64) -> i64 {
    match qn {
        6 => 240,
        16 => 360,
        32 => 480,
        64 | 74 => 720,
        80 | 112 | 116 => 1080,
        120 | 125 | 126 => 2160,
        127 => 4320,
        _ => 0,
    }
}

/// 目标高度 → 请求 qn（0 = 自动 → 80，由服务端按匿名权限收敛到 720P）。
pub fn height_to_qn(height: i64) -> i64 {
    if height <= 0 {
        return 80;
    }
    if height >= 2160 {
        120
    } else if height >= 1080 {
        80
    } else if height >= 720 {
        64
    } else if height >= 480 {
        32
    } else if height >= 360 {
        16
    } else {
        6
    }
}

// ---------------------------------------------------------------------------
// 设备指纹（buvid3 / buvid4）与 WBI key 缓存
// ---------------------------------------------------------------------------

fn device_path(core: &dyn NetEnv) -> std::path::PathBuf {
    core.data_root().join(DEVICE_FILE)
}

fn load_device_file(core: &dyn NetEnv) -> Option<(String, String)> {
    let s = std::fs::read_to_string(device_path(core)).ok()?;
    let v: Value = serde_json::from_str(&s).ok()?;
    let b3 = v.get("buvid3").and_then(Value::as_str).unwrap_or("").trim().to_string();
    let b4 = v.get("buvid4").and_then(Value::as_str).unwrap_or("").trim().to_string();
    if b3.is_empty() || b4.is_empty() {
        None
    } else {
        Some((b3, b4))
    }
}

fn save_device_file(core: &dyn NetEnv, b3: &str, b4: &str) {
    let payload = json!({ "buvid3": b3, "buvid4": b4, "saved_at": now_secs() });
    let path = device_path(core);
    if let Err(e) = store::atomic_write(&path, store::pretty(&payload).as_bytes()) {
        logline!("[bili] save device failed: {e}");
        return;
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o600));
    }
}

fn raw_get(proxy: &str, url: &str, referer: &str, cookie: &str) -> Result<(u16, String), AppError> {
    let mut headers: Vec<(&str, String)> = vec![
        ("User-Agent", UA.to_string()),
        ("Accept", "application/json, text/plain, */*".to_string()),
        ("Accept-Language", "zh-CN,zh;q=0.9,en;q=0.8".to_string()),
    ];
    if !referer.is_empty() {
        headers.push(("Referer", referer.to_string()));
    }
    if !cookie.is_empty() {
        headers.push(("Cookie", cookie.to_string()));
    }
    let r = curl_json("GET", url, &headers, None, proxy, TIMEOUT)?;
    Ok((r.status, r.body))
}

/// 拉取 / 复用设备指纹；失败不致命（返回空串继续匿名请求）。
fn device_cookie(core: &dyn NetEnv, proxy: &str) -> String {
    if let Ok(g) = DEVICE.lock() {
        if let Some((b3, b4)) = g.as_ref() {
            return format!("buvid3={b3}; buvid4={b4}");
        }
    }
    if let Some((b3, b4)) = load_device_file(core) {
        if let Ok(mut g) = DEVICE.lock() {
            *g = Some((b3.clone(), b4.clone()));
        }
        return format!("buvid3={b3}; buvid4={b4}");
    }
    match raw_get(proxy, &format!("{BASE}/x/frontend/finger/spi"), REFER, "") {
        Ok((200, body)) => {
            let v: Value = serde_json::from_str(&body).unwrap_or(Value::Null);
            let b3 = v.pointer("/data/b_3").and_then(Value::as_str).unwrap_or("").trim().to_string();
            let b4 = v.pointer("/data/b_4").and_then(Value::as_str).unwrap_or("").trim().to_string();
            if b3.is_empty() || b4.is_empty() {
                logline!("[bili] spi: missing buvid fields");
                return String::new();
            }
            save_device_file(core, &b3, &b4);
            if let Ok(mut g) = DEVICE.lock() {
                *g = Some((b3.clone(), b4.clone()));
            }
            format!("buvid3={b3}; buvid4={b4}")
        }
        Ok((st, _)) => {
            logline!("[bili] spi: HTTP {st}");
            String::new()
        }
        Err(e) => {
            logline!("[bili] spi err code={} detail={}", e.code, e.detail.as_deref().unwrap_or(""));
            String::new()
        }
    }
}

fn fetch_wbi_mixin(proxy: &str, cookie: &str) -> Result<String, AppError> {
    // nav 未登录时 code=-101，但 data.wbi_img 仍给全，不能按 code!=0 拒绝
    let (st, body) = raw_get(proxy, &format!("{BASE}/x/web-interface/nav"), REFER, cookie)?;
    if st != 200 {
        return Err(net(format!("bilibili nav HTTP {st}")));
    }
    let v: Value = serde_json::from_str(&body).map_err(|_| net("bilibili nav: invalid json"))?;
    let img = v.pointer("/data/wbi_img/img_url").and_then(Value::as_str).unwrap_or("");
    let sub = v.pointer("/data/wbi_img/sub_url").and_then(Value::as_str).unwrap_or("");
    wbi::mixin_key(img, sub).ok_or_else(|| net("bilibili nav: wbi key unavailable"))
}

fn wbi_mixin(_core: &dyn NetEnv, proxy: &str, cookie: &str, force: bool) -> Result<String, AppError> {
    let now = now_secs();
    if !force {
        if let Ok(g) = WBI_CACHE.lock() {
            if let Some(c) = g.as_ref() {
                if now - c.at < WBI_TTL_SECS {
                    return Ok(c.mixin.clone());
                }
            }
        }
    }
    let mixin = fetch_wbi_mixin(proxy, cookie)?;
    if let Ok(mut g) = WBI_CACHE.lock() {
        *g = Some(WbiCache { mixin: mixin.clone(), at: now });
    }
    Ok(mixin)
}

// ---------------------------------------------------------------------------
// 通用 API 调用（WBI 签名 + 退避重试 + 风控挑战识别）
// ---------------------------------------------------------------------------

fn plain_query(params: &[(String, String)]) -> String {
    params
        .iter()
        .map(|(k, v)| format!("{}={}", wbi::escape(k), wbi::escape(v)))
        .collect::<Vec<_>>()
        .join("&")
}

fn api_err(code: i64, msg: &str) -> AppError {
    let m: String = msg.trim().chars().take(120).collect();
    match code {
        -412 => net("bilibili rate limited (-412)"),
        -352 => net("bilibili risk control (-352)"),
        -403 => net("bilibili access denied (-403)"),
        _ => net(format!("bilibili api code={code}: {m}")),
    }
}

fn is_voucher(data: &Value) -> bool {
    match data.as_object() {
        Some(m) if m.len() == 1 => m
            .get("v_voucher")
            .and_then(Value::as_str)
            .map(|s| !s.is_empty())
            .unwrap_or(false),
        _ => false,
    }
}

fn sleep_ms(ms: u64) {
    std::thread::sleep(Duration::from_millis(ms));
}

fn api_get(
    core: &dyn NetEnv,
    proxy: &str,
    path: &str,
    params: &[(String, String)],
    sign: bool,
    referer: &str,
    cookie: &str,
) -> Result<Value, AppError> {
    let mut refreshed = false;
    let mut attempt: u32 = 0;
    while attempt < 3 {
        let query = if sign {
            let mixin = wbi_mixin(core, proxy, cookie, refreshed && attempt > 0)?;
            wbi::sign_query(params, &mixin, now_secs())
        } else {
            plain_query(params)
        };
        let url = if query.is_empty() {
            format!("{BASE}{path}")
        } else {
            format!("{BASE}{path}?{query}")
        };
        let (status, body) = raw_get(proxy, &url, referer, cookie)?;
        if status == 412 {
            if attempt < 2 {
                sleep_ms(400 << attempt);
                attempt += 1;
                continue;
            }
            return Err(api_err(-412, ""));
        }
        if !(200..300).contains(&status) {
            return Err(net(format!("bilibili HTTP {status}")));
        }
        let trimmed = body.trim();
        if trimmed.starts_with('<') {
            if attempt < 2 && sign && !refreshed {
                refreshed = true;
                attempt += 1;
                continue;
            }
            return Err(api_err(-352, "verify page"));
        }
        let v: Value = serde_json::from_str(trimmed).map_err(|_| net("bilibili: invalid json"))?;
        let code = v.get("code").and_then(Value::as_i64).unwrap_or(-1);
        let msg = v
            .get("message")
            .and_then(Value::as_str)
            .filter(|s| !s.is_empty() && *s != "0")
            .or_else(|| v.get("msg").and_then(Value::as_str))
            .unwrap_or("");
        let data = v.get("data").cloned().unwrap_or(Value::Null);
        if code == 0 {
            if is_voucher(&data) {
                if attempt < 2 {
                    attempt += 1;
                    sleep_ms(300);
                    continue;
                }
                return Err(api_err(-352, "voucher"));
            }
            return Ok(data);
        }
        if code == -412 && attempt < 2 {
            sleep_ms(400 << attempt);
            attempt += 1;
            continue;
        }
        if sign && !refreshed && (code == -352 || code == -403 || code == -412) && attempt < 2 {
            refreshed = true;
            attempt += 1;
            continue;
        }
        return Err(api_err(code, msg));
    }
    Err(api_err(-412, "retry exhausted"))
}

fn signed_get(
    core: &dyn NetEnv,
    path: &str,
    params: &[(String, String)],
    referer: &str,
    cookie: &str,
) -> Result<Value, AppError> {
    let proxy = core.net_proxy();
    api_get(core, &proxy, path, params, true, referer, cookie)
}

fn unsigned_get(
    core: &dyn NetEnv,
    path: &str,
    params: &[(String, String)],
    referer: &str,
    cookie: &str,
) -> Result<Value, AppError> {
    let proxy = core.net_proxy();
    api_get(core, &proxy, path, params, false, referer, cookie)
}

// ---------------------------------------------------------------------------
// 条目映射（rawVideo / 搜索结果 → FeedVideo 形状 JSON）
// ---------------------------------------------------------------------------

fn as_i64_any(v: Option<&Value>) -> i64 {
    match v {
        Some(Value::Number(n)) => n.as_i64().unwrap_or_else(|| n.as_f64().unwrap_or(0.0) as i64),
        Some(Value::String(s)) => s.trim().parse::<i64>().unwrap_or(0),
        _ => 0,
    }
}

fn str_at<'a>(v: &'a Value, ptr: &str) -> &'a str {
    v.pointer(ptr).and_then(Value::as_str).unwrap_or("")
}

/// 把一条 rawVideo 类 JSON（rcmd / popular / ranking / related）映射成 FeedVideo 形状；不是视频 → None。
fn raw_video_item(raw: &Value) -> Option<Value> {
    if let Some(goto) = raw.get("goto").and_then(Value::as_str) {
        if !goto.is_empty() && goto != "av" {
            return None;
        }
    }
    let bvid = str_at(raw, "/bvid");
    if !is_bvid(bvid) {
        return None;
    }
    let title = clean_html_text(str_at(raw, "/title"));
    if title.is_empty() {
        return None;
    }
    let owner = raw.get("owner").cloned().unwrap_or(Value::Null);
    let channel = {
        let n = str_at(&owner, "/name");
        if n.trim().is_empty() {
            str_at(raw, "/author").trim().to_string()
        } else {
            n.trim().to_string()
        }
    };
    let pic = {
        let p = str_at(raw, "/pic");
        if p.trim().is_empty() {
            str_at(raw, "/cover")
        } else {
            p
        }
    };
    let dur = match raw.get("duration") {
        Some(Value::String(s)) => parse_clock_duration(s),
        other => as_i64_any(other),
    };
    let stat = raw.get("stat").cloned().unwrap_or(Value::Null);
    let view = {
        let v = as_i64_any(stat.get("view"));
        if v > 0 {
            v
        } else {
            as_i64_any(raw.get("play"))
        }
    };
    let pubdate = as_i64_any(raw.get("pubdate"));
    Some(json!({
        "vid": prefixed(bvid),
        "title": title,
        "channel": channel,
        "channel_id": "",
        "dur": dur,
        "live": false,
        "views_text": if view > 0 { format!("{} 播放", fmt_count(view)) } else { String::new() },
        "published_text": fmt_date(pubdate),
        "badge": "",
        "thumb": normalize_img_url(pic),
    }))
}

/// 搜索结果条目（字段平铺：title / author / pic / duration 字符串 / play / pubdate …）。
fn search_item(raw: &Value) -> Option<Value> {
    let bvid = str_at(raw, "/bvid");
    if !is_bvid(bvid) {
        return None;
    }
    let title = clean_html_text(str_at(raw, "/title"));
    if title.is_empty() {
        return None;
    }
    let dur = {
        let d = match raw.get("duration") {
            Some(Value::String(s)) => parse_clock_duration(s),
            other => as_i64_any(other),
        };
        d
    };
    let play = as_i64_any(raw.get("play"));
    let pubdate = as_i64_any(raw.get("pubdate"));
    let pic = {
        let p = str_at(raw, "/pic");
        if p.trim().is_empty() {
            str_at(raw, "/cover")
        } else {
            p
        }
    };
    Some(json!({
        "vid": prefixed(bvid),
        "title": title,
        "channel": str_at(raw, "/author").trim(),
        "channel_id": "",
        "dur": dur,
        "live": false,
        "views_text": if play > 0 { format!("{} 播放", fmt_count(play)) } else { String::new() },
        "published_text": fmt_date(pubdate),
        "badge": "",
        "thumb": normalize_img_url(pic),
    }))
}

// ---------------------------------------------------------------------------
// 列表接口：推荐 / 热门 / 排行 / 搜索
// ---------------------------------------------------------------------------

/// `yt_bili_feed{fresh_idx}` → `{items, next_fresh_idx}`（WBI 首页推荐流）。
pub fn recommend(core: &dyn NetEnv, fresh_idx: i64) -> Result<Value, AppError> {
    let idx = fresh_idx.max(1);
    let proxy = core.net_proxy();
    let cookie = auth_cookie(core, &proxy);
    let params: Vec<(String, String)> = vec![
        ("version".into(), "1".into()),
        ("feed_version".into(), "V8".into()),
        ("homepage_ver".into(), "1".into()),
        ("ps".into(), "20".into()),
        ("fresh_idx".into(), idx.to_string()),
        ("brush".into(), idx.to_string()),
        ("fresh_type".into(), "4".into()),
    ];
    let data = api_get(core, &proxy, "/x/web-interface/wbi/index/top/feed/rcmd", &params, true, REFER, &cookie)?;
    let mut items: Vec<Value> = Vec::new();
    if let Some(arr) = data.get("item").and_then(Value::as_array) {
        for raw in arr {
            if let Some(it) = raw_video_item(raw) {
                items.push(it);
            }
        }
    }
    Ok(json!({ "items": items, "next_fresh_idx": idx + 1 }))
}

/// `yt_bili_popular{page}` → `{items, has_more, page}`（热门）。
pub fn popular(core: &dyn NetEnv, page: i64) -> Result<Value, AppError> {
    let p = page.max(1);
    let proxy = core.net_proxy();
    let cookie = auth_cookie(core, &proxy);
    let params: Vec<(String, String)> = vec![("pn".into(), p.to_string()), ("ps".into(), "20".into())];
    let data = api_get(core, &proxy, "/x/web-interface/popular", &params, false, REFER, &cookie)?;
    let mut items: Vec<Value> = Vec::new();
    if let Some(arr) = data.get("list").and_then(Value::as_array) {
        for raw in arr {
            if let Some(it) = raw_video_item(raw) {
                items.push(it);
            }
        }
    }
    let no_more = data.get("no_more").and_then(Value::as_bool).unwrap_or(false);
    let has_more = !no_more && !items.is_empty();
    Ok(json!({ "items": items, "has_more": has_more, "page": p }))
}

/// `yt_bili_ranking{rid}` → `{items}`（排行；rid=0 全站）。
pub fn ranking(core: &dyn NetEnv, rid: i64) -> Result<Value, AppError> {
    let proxy = core.net_proxy();
    let cookie = auth_cookie(core, &proxy);
    let params: Vec<(String, String)> = vec![
        ("rid".into(), rid.max(0).to_string()),
        ("type".into(), "all".into()),
    ];
    let data = api_get(core, &proxy, "/x/web-interface/ranking/v2", &params, true, REFER, &cookie)?;
    let mut items: Vec<Value> = Vec::new();
    if let Some(arr) = data.get("list").and_then(Value::as_array) {
        for raw in arr {
            if let Some(it) = raw_video_item(raw) {
                items.push(it);
            }
        }
    }
    Ok(json!({ "items": items }))
}

/// `yt_bili_search{keyword, page?, order?}` → `{items, has_more, page}`（综合搜索；order：空/click/pubdate/totalrank）。
pub fn search(core: &dyn NetEnv, keyword: &str, page: i64, order: &str) -> Result<Value, AppError> {
    let kw = keyword.trim();
    let p = page.max(1);
    if kw.is_empty() {
        return Ok(json!({ "items": [], "has_more": false, "page": p }));
    }
    let proxy = core.net_proxy();
    let cookie = auth_cookie(core, &proxy);
    let order_clean = match order.trim() {
        "click" | "pubdate" | "totalrank" | "dm" | "stow" | "scores" => order.trim(),
        _ => "",
    };
    let mut params: Vec<(String, String)> = vec![
        ("search_type".into(), "video".into()),
        ("keyword".into(), kw.to_string()),
        ("page".into(), p.to_string()),
    ];
    if !order_clean.is_empty() {
        params.push(("order".into(), order_clean.to_string()));
    }
    let call = |ck: &str| -> Result<Value, AppError> {
        api_get(core, &proxy, "/x/web-interface/wbi/search/type", &params, true, SEARCH_REFER, ck)
    };
    // 风控挑战（voucher）时 MyDouyin 会再试一次无 cookie；我们统一：带设备 cookie 失败 → 匿名重试一次
    let data = match call(&cookie) {
        Ok(d) => d,
        Err(_) if !cookie.is_empty() => call("")?,
        Err(e) => return Err(e),
    };
    let mut items: Vec<Value> = Vec::new();
    if let Some(arr) = data.get("result").and_then(Value::as_array) {
        for raw in arr {
            if let Some(it) = search_item(raw) {
                items.push(it);
            }
        }
    }
    let num_pages = as_i64_any(data.get("numPages"));
    let has_more = !items.is_empty() && (num_pages == 0 || p < num_pages);
    Ok(json!({ "items": items, "has_more": has_more, "page": p }))
}

// ---------------------------------------------------------------------------
// 详情（view + related + tags + 取流画质档）
// ---------------------------------------------------------------------------

fn video_ref(bvid: &str) -> String {
    format!("https://www.bilibili.com/video/{bvid}/")
}

/// 取 `wbi/view` 原始 data。
pub fn view_data(core: &dyn NetEnv, bvid: &str) -> Result<Value, AppError> {
    if !is_bvid(bvid) {
        return Err(invalid("bvid must be 12 chars starting with BV"));
    }
    let proxy = core.net_proxy();
    let cookie = auth_cookie(core, &proxy);
    let params: Vec<(String, String)> = vec![("bvid".into(), bvid.to_string())];
    api_get(
        core,
        &proxy,
        "/x/web-interface/wbi/view",
        &params,
        true,
        &video_ref(bvid),
        &cookie,
    )
}

fn remember_aid(bvid: &str, aid: i64) {
    if aid <= 0 {
        return;
    }
    if let Ok(mut g) = AID_CACHE.lock() {
        g.retain(|(b, _)| b != bvid);
        g.push((bvid.to_string(), aid));
        if g.len() > 32 {
            let drop = g.len() - 32;
            g.drain(0..drop);
        }
    }
}

fn cached_aid(bvid: &str) -> Option<i64> {
    AID_CACHE.lock().ok().and_then(|g| g.iter().find(|(b, _)| b == bvid).map(|(_, a)| *a))
}

/// 取 aid（先查缓存，没有就 wbi/view）。
pub fn aid_of(core: &dyn NetEnv, bvid: &str) -> Result<i64, AppError> {
    if let Some(a) = cached_aid(bvid) {
        return Ok(a);
    }
    let d = view_data(core, bvid)?;
    let aid = as_i64_any(d.get("aid"));
    remember_aid(bvid, aid);
    Ok(aid)
}

fn tags_of(core: &dyn NetEnv, bvid: &str, cookie: &str) -> Vec<String> {
    let proxy = core.net_proxy();
    let params: Vec<(String, String)> = vec![("bvid".into(), bvid.to_string())];
    let Ok(data) = api_get(
        core,
        &proxy,
        "/x/web-interface/view/detail/tag",
        &params,
        false,
        &video_ref(bvid),
        cookie,
    ) else {
        return Vec::new();
    };
    let mut out: Vec<String> = Vec::new();
    if let Some(arr) = data.as_array() {
        for t in arr {
            let name = str_at(t, "/tag_name").trim();
            if !name.is_empty() && !out.iter().any(|x| x == name) {
                out.push(name.to_string());
                if out.len() >= 12 {
                    break;
                }
            }
        }
    }
    out
}

fn related_of(core: &dyn NetEnv, bvid: &str, cookie: &str) -> Vec<Value> {
    let proxy = core.net_proxy();
    let params: Vec<(String, String)> = vec![("bvid".into(), bvid.to_string())];
    let Ok(data) = api_get(
        core,
        &proxy,
        "/x/web-interface/archive/related",
        &params,
        false,
        &video_ref(bvid),
        cookie,
    ) else {
        return Vec::new();
    };
    let mut out: Vec<Value> = Vec::new();
    if let Some(arr) = data.as_array() {
        for raw in arr {
            if let Some(it) = raw_video_item(raw) {
                out.push(it);
            }
        }
    }
    out
}

/// 取流结果（durl 单文件 mp4；匿名最高 720P）。
#[derive(Debug, Clone)]
pub struct StreamInfo {
    pub url: String,
    pub backup: Vec<String>,
    pub quality: i64,
    pub heights: Vec<i64>,
    pub format: String,
}

fn parse_stream(data: &Value) -> Option<StreamInfo> {
    let durl = data.get("durl").and_then(Value::as_array)?;
    let first = durl.first()?;
    let url = str_at(first, "/url").trim().to_string();
    if url.is_empty() {
        return None;
    }
    let backup: Vec<String> = first
        .get("backup_url")
        .and_then(Value::as_array)
        .map(|a| {
            a.iter()
                .filter_map(|x| x.as_str())
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty())
                .collect()
        })
        .unwrap_or_default();
    let quality = as_i64_any(data.get("quality"));
    let mut heights: Vec<i64> = Vec::new();
    if let Some(aq) = data.get("accept_quality").and_then(Value::as_array) {
        for q in aq {
            let h = qn_height(as_i64_any(Some(q)));
            if h > 0 && !heights.contains(&h) {
                heights.push(h);
            }
        }
    }
    let hq = qn_height(quality);
    if hq > 0 && !heights.contains(&hq) {
        heights.push(hq);
    }
    heights.sort_unstable();
    Some(StreamInfo {
        url,
        backup,
        quality,
        heights,
        format: data.get("format").and_then(Value::as_str).unwrap_or("").to_string(),
    })
}

/// 取流：匿名 durl 单文件 mp4（`/x/player/playurl`，qn 超权限时服务端自动收敛）；
/// 失败再走 WBI `/x/player/wbi/playurl`。
pub fn stream_info(core: &dyn NetEnv, bvid: &str, cid: i64, height: i64) -> Result<StreamInfo, AppError> {
    if !is_bvid(bvid) {
        return Err(invalid("bvid must be 12 chars starting with BV"));
    }
    if cid <= 0 {
        return Err(invalid("cid must be positive"));
    }
    let proxy = core.net_proxy();
    let cookie = auth_cookie(core, &proxy);
    let qn = height_to_qn(height);
    let params: Vec<(String, String)> = vec![
        ("bvid".into(), bvid.to_string()),
        ("cid".into(), cid.to_string()),
        ("qn".into(), qn.to_string()),
        ("fnval".into(), "1".into()),
        ("fnver".into(), "0".into()),
        ("fourk".into(), "0".into()),
        ("try_look".into(), "1".into()),
    ];
    if let Ok(data) = api_get(
        core,
        &proxy,
        "/x/player/playurl",
        &params,
        false,
        &video_ref(bvid),
        &cookie,
    ) {
        if let Some(info) = parse_stream(&data) {
            return Ok(info);
        }
    }
    // 回落：WBI playurl（fnval=1，durl）
    let params2: Vec<(String, String)> = vec![
        ("bvid".into(), bvid.to_string()),
        ("cid".into(), cid.to_string()),
        ("qn".into(), qn.to_string()),
        ("fnval".into(), "1".into()),
        ("fnver".into(), "0".into()),
        ("fourk".into(), "0".into()),
    ];
    let data = api_get(
        core,
        &proxy,
        "/x/player/wbi/playurl",
        &params2,
        true,
        &video_ref(bvid),
        &cookie,
    )?;
    parse_stream(&data).ok_or_else(|| net("bilibili playurl: no durl stream"))
}

/// `yt_bili_detail{bvid}` → WatchDetail 形状 JSON（含 related / tags / heights）。
/// 搜索建议（`s.search.bilibili.com/main/suggest`，不签）→ `{items:[word]}`。
pub fn suggest(core: &dyn NetEnv, keyword: &str) -> Result<Value, AppError> {
    let kw = keyword.trim();
    if kw.is_empty() {
        return Ok(json!({ "items": [] }));
    }
    let proxy = core.net_proxy();
    let url = format!(
        "https://s.search.bilibili.com/main/suggest?term={}&main_ver=v1",
        wbi::escape(kw)
    );
    let headers: Vec<(&str, String)> = vec![
        ("User-Agent", UA.to_string()),
        ("Referer", SEARCH_REFER.to_string()),
        ("Accept", "application/json, text/plain, */*".to_string()),
        ("Accept-Language", "zh-CN,zh;q=0.9,en;q=0.8".to_string()),
    ];
    let r = curl_json("GET", &url, &headers, None, &proxy, TIMEOUT)?;
    if r.status != 200 {
        return Err(net(format!("bilibili suggest HTTP {}", r.status)));
    }
    let v: Value = serde_json::from_str(&r.body).map_err(|_| net("bilibili suggest: invalid json"))?;
    let mut items: Vec<String> = Vec::new();
    if let Some(tags) = v.pointer("/result/tag").and_then(Value::as_array) {
        for t in tags {
            let s = t.get("value").and_then(Value::as_str).unwrap_or("").trim().to_string();
            if !s.is_empty() && !items.contains(&s) {
                items.push(s);
            }
        }
    }
    Ok(json!({ "items": items }))
}

/// `av<aid>` → bvid（`/x/web-interface/view?aid=`，匿名可用；分享短链解析用）。
pub fn bvid_by_aid(core: &dyn NetEnv, aid: i64) -> Result<String, AppError> {
    if aid <= 0 {
        return Err(invalid("aid must be positive"));
    }
    let proxy = core.net_proxy();
    let cookie = auth_cookie(core, &proxy);
    let data = api_get(
        core,
        &proxy,
        "/x/web-interface/view",
        &[("aid".to_string(), aid.to_string())],
        false,
        REFER,
        &cookie,
    )?;
    let bvid = data.get("bvid").and_then(Value::as_str).unwrap_or("").trim().to_string();
    if !is_bvid(&bvid) {
        return Err(net("bilibili view: bvid missing"));
    }
    Ok(bvid)
}

pub fn detail(core: &dyn NetEnv, bvid: &str) -> Result<Value, AppError> {
    let bvid = bvid_any(bvid).ok_or_else(|| invalid("bvid must be 12 chars starting with BV (bare or bili: prefixed)"))?;
    let view = view_data(core, bvid)?;
    let proxy = core.net_proxy();
    let cookie = auth_cookie(core, &proxy);
    let aid = as_i64_any(view.get("aid"));
    remember_aid(bvid, aid);
    let mut cid = as_i64_any(view.get("cid"));
    if cid <= 0 {
        cid = view
            .pointer("/pages/0/cid")
            .and_then(Value::as_i64)
            .unwrap_or(0);
    }
    let title = clean_html_text(str_at(&view, "/title"));
    let desc_raw = str_at(&view, "/desc").trim();
    let desc = if desc_raw == "-" {
        String::new()
    } else {
        desc_raw.to_string()
    };
    let owner = view.get("owner").cloned().unwrap_or(Value::Null);
    let channel = str_at(&owner, "/name").trim().to_string();
    let avatar = normalize_img_url(str_at(&owner, "/face"));
    let stat = view.get("stat").cloned().unwrap_or(Value::Null);
    let view_cnt = as_i64_any(stat.get("view"));
    let like_cnt = as_i64_any(stat.get("like"));
    let pubdate = as_i64_any(view.get("pubdate"));
    let duration = as_i64_any(view.get("duration"));
    let tname = {
        let a = str_at(&view, "/tname").trim();
        if a.is_empty() {
            str_at(&view, "/tname_v2").trim().to_string()
        } else {
            a.to_string()
        }
    };
    let tags = tags_of(core, bvid, &cookie);
    let related = related_of(core, bvid, &cookie);
    let heights = if cid > 0 {
        stream_info(core, bvid, cid, 0).map(|s| s.heights).unwrap_or_default()
    } else {
        Vec::new()
    };
    let mut description = desc;
    if description.is_empty() {
        let dyn_txt = str_at(&view, "/dynamic").trim();
        if !dyn_txt.is_empty() {
            description = dyn_txt.to_string();
        }
    }
    Ok(json!({
        "vid": prefixed(bvid),
        "title": if title.is_empty() { bvid.to_string() } else { title },
        "channel": channel,
        "channel_id": "",
        "handle": "",
        "subs_text": if tname.is_empty() { String::new() } else { format!("分区 · {tname}") },
        "avatar": avatar,
        "views_text": if view_cnt > 0 { format!("{} 播放", fmt_count(view_cnt)) } else { String::new() },
        "published_text": fmt_date(pubdate),
        "description": description,
        "likes": like_cnt,
        "likes_text": if like_cnt > 0 { fmt_count(like_cnt) } else { String::new() },
        "duration": duration,
        "heights": heights,
        "captions": [],
        "related": related,
        "subscribed": false,
        "liked": false,
        "source": "bili",
        "web_url": format!("https://www.bilibili.com/video/{bvid}"),
        "bvid": bvid,
        "aid": aid,
        "cid": cid,
        "tags": tags,
    }))
}

// ---------------------------------------------------------------------------
// 评论（wbi/main + 回复翻页）
// ---------------------------------------------------------------------------

fn reply_item(raw: &Value, pinned: bool) -> Value {
    let member = raw.get("member").cloned().unwrap_or(Value::Null);
    let content = raw.get("content").cloned().unwrap_or(Value::Null);
    let rpid = raw
        .get("rpid")
        .map(|v| match v {
            Value::String(s) => s.clone(),
            other => other.to_string(),
        })
        .unwrap_or_default();
    let author = str_at(&member, "/uname").trim().to_string();
    let author_id = match member.get("mid") {
        Some(Value::String(s)) => s.clone(),
        Some(other) => other.to_string(),
        None => String::new(),
    };
    let avatar = normalize_img_url(str_at(&member, "/avatar"));
    let text = str_at(&content, "/message").to_string();
    let likes = as_i64_any(raw.get("like"));
    let published_at = as_i64_any(raw.get("ctime"));
    let mut preview: Vec<Value> = Vec::new();
    if let Some(arr) = raw.get("replies").and_then(Value::as_array) {
        for r in arr.iter().take(3) {
            let it = reply_item(r, false);
            if it.get("cid").and_then(Value::as_str).map(|s| !s.is_empty()).unwrap_or(false) {
                preview.push(it);
            }
        }
    }
    json!({
        "cid": rpid,
        "author": author,
        "author_id": author_id,
        "avatar": avatar,
        "text": text,
        "likes": likes,
        "pinned": pinned,
        "hearted": false,
        "published_at": published_at,
        "replies_preview": preview,
    })
}

/// `yt_comments_list{vid:"bili:BV…"}` → `{items, cursor, total?, limited?}`。
pub fn comments_list(core: &dyn NetEnv, vid: &str, cursor: Option<&str>, sort: Option<&str>) -> Result<Value, AppError> {
    let bvid = bvid_of(vid.trim()).ok_or_else(|| invalid("vid must be bili:BVxxxxxxxxxx"))?;
    let aid = aid_of(core, bvid)?;
    if aid <= 0 {
        return Err(net("bilibili: aid unavailable"));
    }
    let offset = cursor.unwrap_or("").trim().to_string();
    let mode = if sort.map(|s| s.eq_ignore_ascii_case("new")).unwrap_or(false) { "2" } else { "3" };
    let pagination = serde_json::to_string(&json!({ "offset": offset })).unwrap_or_else(|_| "{\"offset\":\"\"}".to_string());
    let params: Vec<(String, String)> = vec![
        ("type".into(), "1".into()),
        ("oid".into(), aid.to_string()),
        ("mode".into(), mode.into()),
        ("pagination_str".into(), pagination),
        ("plat".into(), "1".into()),
        ("web_location".into(), "1315875".into()),
    ];
    let proxy = core.net_proxy();
    let cookie = auth_cookie(core, &proxy);
    let data = api_get(core, &proxy, "/x/v2/reply/wbi/main", &params, true, REFER, &cookie)?;
    let cur = data.get("cursor").cloned().unwrap_or(Value::Null);
    let all_count = as_i64_any(cur.get("all_count"));
    let is_end = cur.get("is_end").and_then(Value::as_bool).unwrap_or(true);
    let next_off = str_at(&cur, "/pagination_reply/next_offset").trim().to_string();
    let mut items: Vec<Value> = Vec::new();
    let mut seen: Vec<String> = Vec::new();
    if offset.is_empty() {
        if let Some(arr) = data.get("top_replies").and_then(Value::as_array) {
            for raw in arr {
                let it = reply_item(raw, true);
                let cid = it.get("cid").and_then(Value::as_str).unwrap_or("").to_string();
                if !cid.is_empty() && !seen.contains(&cid) {
                    seen.push(cid);
                    items.push(it);
                }
            }
        }
    }
    if let Some(arr) = data.get("replies").and_then(Value::as_array) {
        for raw in arr {
            let it = reply_item(raw, false);
            let cid = it.get("cid").and_then(Value::as_str).unwrap_or("").to_string();
            if !cid.is_empty() && !seen.contains(&cid) {
                seen.push(cid);
                items.push(it);
            }
        }
    }
    let has_more = !is_end && !next_off.is_empty() && next_off != offset;
    let limited = !has_more && all_count > items.len() as i64;
    let mut out = json!({
        "items": items,
        "cursor": if has_more { Value::String(next_off) } else { Value::Null },
    });
    if all_count > 0 {
        out["total"] = json!(format!("{} 条评论", fmt_count(all_count)));
    }
    if limited {
        out["limited"] = json!(true);
    }
    Ok(out)
}

/// `yt_comments_replies{vid:"bili:BV…", cid, cursor?}` → `{items, cursor}`。
pub fn comments_replies(core: &dyn NetEnv, vid: &str, cid: &str, cursor: Option<&str>) -> Result<Value, AppError> {
    let bvid = bvid_of(vid.trim()).ok_or_else(|| invalid("vid must be bili:BVxxxxxxxxxx"))?;
    let root: i64 = cid.trim().parse().map_err(|_| invalid("cid must be numeric reply id"))?;
    if root <= 0 {
        return Err(invalid("cid must be numeric reply id"));
    }
    let aid = aid_of(core, bvid)?;
    let page: i64 = cursor
        .and_then(|c| c.trim().parse::<i64>().ok())
        .filter(|p| *p >= 1)
        .unwrap_or(1);
    let params: Vec<(String, String)> = vec![
        ("type".into(), "1".into()),
        ("oid".into(), aid.to_string()),
        ("root".into(), root.to_string()),
        ("pn".into(), page.to_string()),
        ("ps".into(), "20".into()),
    ];
    let proxy = core.net_proxy();
    let cookie = auth_cookie(core, &proxy);
    let data = api_get(core, &proxy, "/x/v2/reply/reply", &params, false, REFER, &cookie)?;
    let mut items: Vec<Value> = Vec::new();
    if let Some(arr) = data.get("replies").and_then(Value::as_array) {
        for raw in arr {
            let it = reply_item(raw, false);
            if it.get("cid").and_then(Value::as_str).map(|s| !s.is_empty()).unwrap_or(false) {
                items.push(it);
            }
        }
    }
    let size = as_i64_any(data.pointer("/page/size")).max(1);
    let count = as_i64_any(data.pointer("/page/count"));
    let has_more = page * size < count && !items.is_empty();
    Ok(json!({
        "items": items,
        "cursor": if has_more { Value::String((page + 1).to_string()) } else { Value::Null },
    }))
}

// ---------------------------------------------------------------------------
// 账号（§27 P4）：扫码 / Cookie 登录 · 关注 · 收藏夹 · 稍后看 · 历史 · 空间视频
// ---------------------------------------------------------------------------

const PASSPORT: &str = "https://passport.bilibili.com";

/// 设备 cookie（`buvid3/4`）+ 登录 cookie（`bili-cookies.json`）合并；同名以登录 cookie 为准。
fn auth_cookie(core: &dyn NetEnv, proxy: &str) -> String {
    let dev = device_cookie(core, proxy);
    let mut pairs: Vec<(String, String)> = Vec::new();
    for seg in dev.split(';') {
        if let Some((k, v)) = seg.trim().split_once('=') {
            if !k.is_empty() && !v.is_empty() {
                pairs.push((k.to_string(), v.to_string()));
            }
        }
    }
    if let Some(v) = plat_auth::load(core, plat_auth::BILI_FILE) {
        for (k, val) in plat_auth::cookies_of(&v) {
            if let Some(slot) = pairs.iter_mut().find(|(ek, _)| *ek == k) {
                slot.1 = val;
            } else {
                pairs.push((k, val));
            }
        }
    }
    plat_auth::join_pairs(&pairs)
}

/// B 站「未登录 / 登录失效」错误码（nav 或账号域接口回 -101）→ `AUTH_REQUIRED`。
fn map_auth(e: AppError) -> AppError {
    let d = e.detail.as_deref().unwrap_or("");
    if d.contains("code=-101") || d.contains("code=-111") {
        AppError::with_detail(codes::AUTH_REQUIRED, "bilibili: not logged in")
    } else {
        e
    }
}

fn require_account(core: &dyn NetEnv) -> Result<Value, AppError> {
    plat_auth::load(core, plat_auth::BILI_FILE)
        .and_then(|v| v.get("account").cloned())
        .filter(|a| !a.is_null())
        .ok_or_else(|| AppError::with_detail(codes::AUTH_REQUIRED, "bilibili: not logged in"))
}

fn require_mid(core: &dyn NetEnv) -> Result<String, AppError> {
    let acc = require_account(core)?;
    let id = acc.get("id").and_then(Value::as_str).unwrap_or("").trim().to_string();
    if id.is_empty() || id == "0" {
        return Err(AppError::with_detail(codes::AUTH_REQUIRED, "bilibili: account id missing"));
    }
    Ok(id)
}

/// 取响应头块里最后一个状态行（`HTTP/1.1 200 OK` / `HTTP/2 200`）的状态码。
/// 走代理时 `curl -i` 前面还有 `HTTP/1.1 200 Connection established`，所以从后往前找；
/// 版本号在 `HTTP/` 之后的第一段（`1.1` / `2`），状态码是**第二段**。
fn parse_status_line(head: &str) -> u16 {
    head.lines()
        .rev()
        .filter_map(|l| l.trim().strip_prefix("HTTP/"))
        .find_map(|r| r.split_whitespace().nth(1))
        .and_then(|s| s.parse::<u16>().ok())
        .unwrap_or(0)
}

/// 带响应头的 GET（`curl -i`）：返回 `(状态码, 所有 set-cookie 行, body)`。
/// 只在「需要拿 Set-Cookie」的登录流程用；普通接口仍走 [`raw_get`]（走 [`ytapi::curl_json`]）。
fn raw_get_i(proxy: &str, url: &str, referer: &str, cookie: &str) -> Result<(u16, Vec<String>, String), AppError> {
    use std::process::{Command, Stdio};
    let mut cmd = Command::new(crate::platform::CURL);
    cmd.arg("-sS")
        .arg("-i")
        .arg("-X")
        .arg("GET")
        .arg("--max-time")
        .arg(TIMEOUT.as_secs().max(1).to_string())
        .arg("--connect-timeout")
        .arg("8");
    let p = proxy.trim();
    if !p.is_empty() {
        cmd.arg("--proxy").arg(p);
    }
    cmd.arg("-H").arg(format!("User-Agent: {UA}"))
        .arg("-H")
        .arg("Accept: application/json, text/plain, */*")
        .arg("-H")
        .arg("Accept-Language: zh-CN,zh;q=0.9,en;q=0.8");
    if !referer.is_empty() {
        cmd.arg("-H").arg(format!("Referer: {referer}"));
    }
    if !cookie.is_empty() {
        cmd.arg("-H").arg(format!("Cookie: {cookie}"));
    }
    cmd.arg(url).stdout(Stdio::piped()).stderr(Stdio::piped());
    let out = cmd.output().map_err(|e| net(format!("curl spawn failed: {e}")))?;
    if !out.status.success() {
        let code = out.status.code().unwrap_or(-1);
        if (code == 5 || code == 7) && !p.is_empty() {
            return Err(AppError::with_detail(codes::PROXY_UNREACHABLE, format!("curl exit {code}")));
        }
        return Err(net(format!("curl exit {code}")));
    }
    let text = String::from_utf8_lossy(&out.stdout).to_string();
    // 取最后一个响应头块（走代理时前面还有 `HTTP/1.1 200 Connection Established`）
    let (head, body) = match text.rfind("\r\n\r\n") {
        Some(i) => (&text[..i], &text[i + 4..]),
        None => match text.find("\n\n") {
            Some(i) => (&text[..i], &text[i + 2..]),
            None => (text.as_str(), ""),
        },
    };
    let status = parse_status_line(head);
    let mut set_cookie: Vec<String> = Vec::new();
    for l in head.lines() {
        let l = l.trim();
        if l.len() > 11 && l[..11].eq_ignore_ascii_case("set-cookie:") {
            set_cookie.push(l[11..].trim().to_string());
        }
    }
    Ok((status, set_cookie, body.to_string()))
}

/// 登录成功后的凭证提取：优先 Set-Cookie 头，缺失项再从回调 URL 查询串补（单次 URL 解码）。
pub fn extract_login_cookies(set_cookie: &[String], data_url: &str) -> Vec<(String, String)> {
    fn wanted(k: &str) -> bool {
        matches!(
            k,
            "SESSDATA" | "bili_jct" | "DedeUserID" | "DedeUserID__ckMd5" | "sid" | "b_nut" | "ac_time_value" | "refresh_token"
        )
    }
    let mut out: Vec<(String, String)> = Vec::new();
    for line in set_cookie {
        let first = line.split(';').next().unwrap_or("");
        let Some((k, v)) = first.split_once('=') else { continue };
        let k = k.trim();
        let v = v.trim().trim_matches('"');
        if wanted(k) && !v.is_empty() && !out.iter().any(|(ek, _)| ek == k) {
            out.push((k.to_string(), v.to_string()));
        }
    }
    for (k, v) in plat_auth::parse_query(data_url) {
        if wanted(&k) && !v.is_empty() && !out.iter().any(|(ek, _)| ek == &k) {
            out.push((k, v));
        }
    }
    out
}

/// 用给定 cookie 调 nav：登录有效 → `Some(account)`；无效 → `None`。
fn fetch_nav_account(proxy: &str, cookie: &str) -> Result<Option<Value>, AppError> {
    let (st, body) = raw_get(proxy, &format!("{BASE}/x/web-interface/nav"), REFER, cookie)?;
    if st != 200 {
        return Err(net(format!("bilibili nav HTTP {st}")));
    }
    let v: Value = serde_json::from_str(body.trim()).map_err(|_| net("bilibili nav: invalid json"))?;
    let d = v.get("data").cloned().unwrap_or(Value::Null);
    let is_login = d.get("isLogin").and_then(Value::as_bool).unwrap_or(false);
    let mid = as_i64_any(d.get("mid"));
    if !is_login || mid <= 0 {
        return Ok(None);
    }
    let vip_status = as_i64_any(d.get("vipStatus"));
    let vip_type = as_i64_any(d.get("vipType"));
    let vip_label = {
        let a = str_at(&d, "/vip_label/text").trim();
        if a.is_empty() {
            str_at(&d, "/vip/label/text").trim().to_string()
        } else {
            a.to_string()
        }
    };
    Ok(Some(json!({
        "id": mid.to_string(),
        "name": str_at(&d, "/uname").trim(),
        "face": normalize_img_url(str_at(&d, "/face")),
        "level": as_i64_any(d.pointer("/level_info/current_level")),
        "vip_label": vip_label,
        "vip_status": vip_status,
        "vip_type": vip_type,
    })))
}

fn save_bili_account(core: &dyn NetEnv, pairs: &[(String, String)], account: &Value, refresh_token: &str) {
    let mut m = serde_json::Map::new();
    for (k, v) in pairs {
        m.insert(k.clone(), Value::String(v.clone()));
    }
    let payload = json!({
        "logged_in": true,
        "account": account,
        "cookies": Value::Object(m),
        "refresh_token": refresh_token,
        "saved_at": now_secs(),
    });
    plat_auth::save(core, plat_auth::BILI_FILE, &payload);
}

/// `yt_bili_auth_status{}` → `{logged_in, account}`（纯本地读盘，不触网）。
pub fn auth_status(core: &dyn NetEnv) -> Value {
    plat_auth::status(core, plat_auth::BILI_FILE)
}

/// `yt_bili_qr_generate{}` → `{qrcode_key, url, size, cells}`（`cells` = QR 模块矩阵行，'1'/'0'）。
pub fn qr_generate(core: &dyn NetEnv) -> Result<Value, AppError> {
    let proxy = core.net_proxy();
    let cookie = auth_cookie(core, &proxy);
    let url = format!(
        "{PASSPORT}/x/passport-login/web/qrcode/generate?source=main-fe-header&go_url={}",
        wbi::escape("https://www.bilibili.com/")
    );
    let (st, body) = raw_get(&proxy, &url, REFER, &cookie)?;
    if !(200..300).contains(&st) {
        return Err(net(format!("bilibili passport HTTP {st}")));
    }
    let v: Value = serde_json::from_str(body.trim()).map_err(|_| net("bilibili passport: invalid json"))?;
    let code = v.get("code").and_then(Value::as_i64).unwrap_or(-1);
    let msg = v.get("message").and_then(Value::as_str).unwrap_or("");
    if code != 0 {
        return Err(api_err(code, msg));
    }
    let data = v.get("data").cloned().unwrap_or(Value::Null);
    let qr_url = data.get("url").and_then(Value::as_str).unwrap_or("").trim().to_string();
    let key = data.get("qrcode_key").and_then(Value::as_str).unwrap_or("").trim().to_string();
    if qr_url.is_empty() || key.is_empty() {
        return Err(net("bilibili qr: empty url / key"));
    }
    let cells: Vec<String> = match qr::encode_matrix(&qr_url) {
        Some(m) => m.iter().map(|row| row.iter().map(|b| if *b == 1 { '1' } else { '0' }).collect()).collect(),
        None => Vec::new(),
    };
    Ok(json!({
        "qrcode_key": key,
        "url": qr_url,
        "size": cells.len(),
        "cells": cells,
    }))
}

/// `yt_bili_qr_poll{qrcode_key}` → `{state, message, account?}`；state ∈ waiting / scanned / confirmed / expired。
pub fn qr_poll(core: &dyn NetEnv, qrcode_key: &str) -> Result<Value, AppError> {
    let key = qrcode_key.trim();
    if key.is_empty() {
        return Err(invalid("qrcode_key is empty"));
    }
    let proxy = core.net_proxy();
    let cookie = auth_cookie(core, &proxy);
    let url = format!(
        "{PASSPORT}/x/passport-login/web/qrcode/poll?qrcode_key={}&source=main-fe-header",
        wbi::escape(key)
    );
    let (st, set_cookie, body) = raw_get_i(&proxy, &url, REFER, &cookie)?;
    if !(200..300).contains(&st) {
        return Err(net(format!("bilibili passport HTTP {st}")));
    }
    let v: Value = serde_json::from_str(body.trim()).map_err(|_| net("bilibili passport: invalid json"))?;
    let code = v.get("code").and_then(Value::as_i64).unwrap_or(-1);
    let msg = v.get("message").and_then(Value::as_str).unwrap_or("");
    if code != 0 {
        return Err(api_err(code, msg));
    }
    let data = v.get("data").cloned().unwrap_or(Value::Null);
    let sc = data.get("code").and_then(Value::as_i64).unwrap_or(-1);
    match sc {
        0 => {
            let data_url = data.get("url").and_then(Value::as_str).unwrap_or("");
            let pairs = extract_login_cookies(&set_cookie, data_url);
            let has = |k: &str| pairs.iter().any(|(ek, ev)| ek == k && !ev.is_empty());
            if !has("SESSDATA") || !has("bili_jct") {
                return Err(net("bilibili login: SESSDATA / bili_jct missing"));
            }
            let ck = plat_auth::join_pairs(&pairs);
            let account = fetch_nav_account(&proxy, &ck)?
                .ok_or_else(|| AppError::with_detail(codes::AUTH_FAILED, "bilibili: nav rejected new credentials"))?;
            let refresh_token = data.get("refresh_token").and_then(Value::as_str).unwrap_or("");
            save_bili_account(core, &pairs, &account, refresh_token);
            Ok(json!({ "state": "confirmed", "message": "登录成功", "account": account }))
        }
        86101 => Ok(json!({ "state": "waiting", "message": "请使用哔哩哔哩 App 扫码登录" })),
        86090 => Ok(json!({ "state": "scanned", "message": "已扫码，请在手机上点击确认" })),
        86038 => Ok(json!({ "state": "expired", "message": "二维码已过期，请点击刷新" })),
        other => {
            let m = data.get("message").and_then(Value::as_str).unwrap_or("").trim();
            let text = if m.is_empty() { format!("扫码状态 {other}") } else { m.to_string() };
            Ok(json!({ "state": "waiting", "message": text }))
        }
    }
}

/// `yt_bili_cookie_login{cookie}` → `{account}`（支持 `a=b; c=d` / 多行 / JSON 数组 / 带 `Cookie:` 前缀）。
pub fn cookie_login(core: &dyn NetEnv, cookie: &str) -> Result<Value, AppError> {
    let pairs = plat_auth::parse_cookie_text(cookie);
    let has = |k: &str| pairs.iter().any(|(ek, ev)| ek == k && !ev.is_empty());
    if !has("SESSDATA") || !has("bili_jct") {
        return Err(invalid("cookie must contain SESSDATA and bili_jct"));
    }
    let proxy = core.net_proxy();
    let ck = plat_auth::join_pairs(&pairs);
    let account = fetch_nav_account(&proxy, &ck)?
        .ok_or_else(|| AppError::with_detail(codes::AUTH_FAILED, "bilibili: cookie rejected by nav"))?;
    save_bili_account(core, &pairs, &account, "");
    Ok(json!({ "account": account, "logged_in": true }))
}

/// `yt_bili_logout{}` → `{logged_in:false, account:null}`（删本地凭据文件）。
pub fn logout(core: &dyn NetEnv) -> Value {
    plat_auth::remove(core, plat_auth::BILI_FILE);
    json!({ "logged_in": false, "account": null })
}

/// 关注列表（`yt_bili_followings{pn?}`）→ `{items:[{id,name,face,sign}], total, has_more, page}`。
pub fn followings(core: &dyn NetEnv, pn: i64) -> Result<Value, AppError> {
    let mid = require_mid(core)?;
    let p = pn.max(1);
    let proxy = core.net_proxy();
    let cookie = auth_cookie(core, &proxy);
    let params: Vec<(String, String)> = vec![
        ("vmid".into(), mid),
        ("pn".into(), p.to_string()),
        ("ps".into(), "20".into()),
        ("order".into(), "desc".into()),
        ("order_type".into(), "attention".into()),
    ];
    let data = signed_get(core, "/x/relation/followings", &params, REFER, &cookie).map_err(map_auth)?;
    let total = as_i64_any(data.get("total"));
    let mut items: Vec<Value> = Vec::new();
    if let Some(list) = data.get("list").and_then(Value::as_array) {
        for raw in list {
            let m = as_i64_any(raw.get("mid"));
            if m <= 0 {
                continue;
            }
            items.push(json!({
                "id": m.to_string(),
                "name": str_at(raw, "/uname").trim(),
                "face": normalize_img_url(str_at(raw, "/face")),
                "sign": str_at(raw, "/sign").trim(),
            }));
        }
    }
    // 每页 20（缺省页大小固定 20；末页可能不足 20 条）
    let has_more = !items.is_empty() && (p * 20) < total;
    Ok(json!({ "items": items, "total": total, "has_more": has_more, "page": p }))
}

/// 收藏夹列表（`yt_bili_fav_folders{}`）→ `{items:[{id,name,count}]}`。
pub fn fav_folders(core: &dyn NetEnv) -> Result<Value, AppError> {
    let mid = require_mid(core)?;
    let proxy = core.net_proxy();
    let cookie = auth_cookie(core, &proxy);
    let params: Vec<(String, String)> = vec![
        ("up_mid".into(), mid),
        ("platform".into(), "web".into()),
        ("web_location".into(), "333.1387".into()),
    ];
    let data = unsigned_get(core, "/x/v3/fav/folder/created/list-all", &params, REFER, &cookie).map_err(map_auth)?;
    let mut items: Vec<Value> = Vec::new();
    if let Some(list) = data.get("list").and_then(Value::as_array) {
        for raw in list {
            let id = as_i64_any(raw.get("id"));
            if id <= 0 {
                continue;
            }
            items.push(json!({
                "id": id.to_string(),
                "name": str_at(raw, "/title").trim(),
                "count": as_i64_any(raw.get("media_count")),
            }));
        }
    }
    Ok(json!({ "items": items }))
}

/// 收藏夹里的视频（`yt_bili_fav_videos{media_id, page?}`）→ `{items, has_more, page}`。
pub fn fav_videos(core: &dyn NetEnv, media_id: i64, page: i64) -> Result<Value, AppError> {
    if media_id <= 0 {
        return Err(invalid("media_id is required"));
    }
    let p = page.max(1);
    let proxy = core.net_proxy();
    let cookie = auth_cookie(core, &proxy);
    let params: Vec<(String, String)> = vec![
        ("media_id".into(), media_id.to_string()),
        ("pn".into(), p.to_string()),
        ("ps".into(), "20".into()),
        ("platform".into(), "web".into()),
        ("order".into(), "mtime".into()),
        ("type".into(), "0".into()),
        ("tid".into(), "0".into()),
    ];
    let data = unsigned_get(core, "/x/v3/fav/resource/list", &params, REFER, &cookie).map_err(map_auth)?;
    let mut items: Vec<Value> = Vec::new();
    if let Some(list) = data.get("medias").and_then(Value::as_array) {
        for m in list {
            if let Some(it) = fav_media_item(m) {
                items.push(it);
            }
        }
    }
    let more_flag = match data.get("has_more") {
        Some(Value::Bool(b)) => *b,
        Some(other) => as_i64_any(Some(other)) != 0,
        None => false,
    };
    let has_more = more_flag && !items.is_empty();
    Ok(json!({ "items": items, "has_more": has_more, "page": p }))
}

/// 收藏夹条目（`medias[]`）→ FeedVideo 形状；已失效视频返回 None。
fn fav_media_item(m: &Value) -> Option<Value> {
    let bvid = {
        let a = str_at(m, "/bvid");
        if a.is_empty() {
            str_at(m, "/bv_id")
        } else {
            a
        }
    };
    if !is_bvid(bvid) || as_i64_any(m.get("attr")) != 0 {
        return None;
    }
    let title = clean_html_text(str_at(m, "/title"));
    if title.is_empty() || title == "已失效视频" {
        return None;
    }
    let play = as_i64_any(m.pointer("/cnt_info/play"));
    let pubtime = as_i64_any(m.get("pubtime"));
    let um = as_i64_any(m.pointer("/upper/mid"));
    let upper_id = if um > 0 { um.to_string() } else { String::new() };
    Some(json!({
        "vid": prefixed(bvid),
        "title": title,
        "channel": str_at(m, "/upper/name").trim(),
        "channel_id": upper_id,
        "dur": as_i64_any(m.get("duration")),
        "live": false,
        "views_text": if play > 0 { format!("{} 播放", fmt_count(play)) } else { String::new() },
        "published_text": fmt_date(pubtime),
        "badge": "",
        "thumb": normalize_img_url(str_at(m, "/cover")),
    }))
}

/// 给 FeedVideo 形状补 `progress`（百分比 1–100）；`dur`/`progress`（秒）任一为 0 则不加。
fn attach_progress(it: &mut Value, dur: i64, prog: i64) {
    if dur > 0 && prog > 0 {
        let pct = ((prog.min(dur) as f64 / dur as f64) * 100.0).round() as i64;
        it["progress"] = json!(pct.clamp(1, 100));
    }
}

/// 稍后观看（`yt_bili_watch_later{}`）→ `{items}`（带 `progress`）。
pub fn watch_later(core: &dyn NetEnv) -> Result<Value, AppError> {
    let proxy = core.net_proxy();
    let cookie = auth_cookie(core, &proxy);
    let data = unsigned_get(core, "/x/v2/history/toview", &[], REFER, &cookie).map_err(map_auth)?;
    let mut items: Vec<Value> = Vec::new();
    if let Some(list) = data.get("list").and_then(Value::as_array) {
        for raw in list {
            if let Some(mut it) = raw_video_item(raw) {
                attach_progress(&mut it, as_i64_any(raw.get("duration")), as_i64_any(raw.get("progress")));
                items.push(it);
            }
        }
    }
    Ok(json!({ "items": items }))
}

/// 清空稍后观看（`yt_plat_watchlater_clear{platform:"bili"}`）→ `{cleared: true}`。
/// `POST /x/v2/history/toview/clear`，表单 `csrf=<bili_jct>`（写操作必须带 csrf；缺失 → AUTH_REQUIRED）。
pub fn clear_watch_later(core: &dyn NetEnv) -> Result<Value, AppError> {
    let proxy = core.net_proxy();
    let cookie = auth_cookie(core, &proxy);
    let jct = cookie
        .split(';')
        .filter_map(|seg| seg.trim().split_once('='))
        .find(|(k, _)| *k == "bili_jct")
        .map(|(_, v)| v.trim().to_string())
        .unwrap_or_default();
    if jct.is_empty() {
        return Err(AppError::with_detail(codes::AUTH_REQUIRED, "bilibili: csrf (bili_jct) missing"));
    }
    let body = format!("csrf={jct}");
    let headers: Vec<(&str, String)> = vec![
        ("User-Agent", UA.to_string()),
        ("Content-Type", "application/x-www-form-urlencoded".to_string()),
        ("Origin", "https://www.bilibili.com".to_string()),
        ("Referer", REFER.to_string()),
        ("Cookie", cookie),
    ];
    let url = format!("{BASE}/x/v2/history/toview/clear");
    let r = curl_json("POST", &url, &headers, Some(&body), &proxy, TIMEOUT)?;
    if !(200..300).contains(&r.status) {
        return Err(net(format!("bilibili HTTP {}", r.status)));
    }
    let v: Value = serde_json::from_str(r.body.trim()).map_err(|_| net("bilibili: invalid json"))?;
    let code = as_i64_any(v.get("code"));
    if code != 0 {
        let msg = v.get("message").and_then(Value::as_str).unwrap_or("");
        return Err(map_auth(api_err(code, msg)));
    }
    Ok(json!({ "cleared": true }))
}

/// 观看历史（`yt_bili_history{max?, view_at?}`）→ `{items, has_more, cursor:{max, view_at}}`
/// 每条额外带 `watched_at`（UTC 秒）与 `progress`；条目带 `history.bvid`（PG 番剧无 bvid 跳过）。
pub fn history(core: &dyn NetEnv, max: i64, view_at: i64) -> Result<Value, AppError> {
    let proxy = core.net_proxy();
    let cookie = auth_cookie(core, &proxy);
    let mut params: Vec<(String, String)> = vec![("ps".into(), "20".into()), ("business".into(), "archive".into())];
    if max > 0 {
        params.push(("max".into(), max.to_string()));
    }
    if view_at > 0 {
        params.push(("view_at".into(), view_at.to_string()));
    }
    let data = signed_get(core, "/x/web-interface/history/cursor", &params, REFER, &cookie).map_err(map_auth)?;
    let mut items: Vec<Value> = Vec::new();
    if let Some(list) = data.get("list").and_then(Value::as_array) {
        for raw in list {
            let bvid = str_at(raw, "/history/bvid");
            if !is_bvid(bvid) {
                continue;
            }
            let title = {
                let a = clean_html_text(str_at(raw, "/title"));
                if a.is_empty() { clean_html_text(str_at(raw, "/show_title")) } else { a }
            };
            if title.is_empty() {
                continue;
            }
            let dur = as_i64_any(raw.get("duration"));
            let prog = as_i64_any(raw.get("progress"));
            let at = as_i64_any(raw.get("view_at"));
            let am = as_i64_any(raw.get("author_mid"));
            let author_id = if am > 0 { am.to_string() } else { String::new() };
            let seen_at = json!(at);
            let mut it = json!({
                "vid": prefixed(bvid),
                "title": title,
                "channel": str_at(raw, "/author_name").trim(),
                "channel_id": author_id,
                "dur": dur,
                "live": false,
                "views_text": String::new(),
                "published_text": fmt_date(at),
                "badge": "",
                "thumb": normalize_img_url(str_at(raw, "/cover")),
                "watched_at": seen_at,
            });
            attach_progress(&mut it, dur, prog);
            items.push(it);
        }
    }
    let c = data.get("cursor").cloned().unwrap_or(Value::Null);
    let next_max = as_i64_any(c.get("max"));
    let next_va = as_i64_any(c.get("view_at"));
    let has_more = !items.is_empty() && next_max > 0 && next_va > 0;
    Ok(json!({
        "items": items,
        "has_more": has_more,
        "cursor": { "max": if has_more { next_max } else { 0 }, "view_at": if has_more { next_va } else { 0 } },
    }))
}

/// 空间投稿（`yt_bili_user_videos{mid, page?}`）→ `{items, has_more, page}`（关注频道点进去的视频清单）。
pub fn user_videos(core: &dyn NetEnv, mid: i64, page: i64) -> Result<Value, AppError> {
    if mid <= 0 {
        return Err(invalid("mid is required"));
    }
    let p = page.max(1);
    let proxy = core.net_proxy();
    let cookie = auth_cookie(core, &proxy);
    let params: Vec<(String, String)> = vec![
        ("mid".into(), mid.to_string()),
        ("ps".into(), "20".into()),
        ("pn".into(), p.to_string()),
        ("order".into(), "pubdate".into()),
        ("platform".into(), "web".into()),
        ("web_location".into(), "1550101".into()),
    ];
    let refer = format!("https://space.bilibili.com/{mid}/video");
    let data = signed_get(core, "/x/space/wbi/arc/search", &params, &refer, &cookie).map_err(map_auth)?;
    let mut items: Vec<Value> = Vec::new();
    if let Some(list) = data.pointer("/list/vlist").and_then(Value::as_array) {
        for raw in list {
            let bvid = str_at(raw, "/bvid");
            if !is_bvid(bvid) {
                continue;
            }
            let title = clean_html_text(str_at(raw, "/title"));
            if title.is_empty() {
                continue;
            }
            let play = as_i64_any(raw.get("play"));
            let length = match raw.get("length") {
                Some(Value::String(s)) => parse_clock_duration(s),
                other => as_i64_any(other),
            };
            items.push(json!({
                "vid": prefixed(bvid),
                "title": title,
                "channel": str_at(raw, "/author").trim(),
                "channel_id": mid.to_string(),
                "dur": length,
                "live": false,
                "views_text": if play > 0 { format!("{} 播放", fmt_count(play)) } else { String::new() },
                "published_text": fmt_date(as_i64_any(raw.get("created"))),
                "badge": "",
                "thumb": normalize_img_url(str_at(raw, "/pic")),
            }));
        }
    }
    let count = as_i64_any(data.pointer("/page/count"));
    let has_more = !items.is_empty() && (count <= 0 || p * 20 < count);
    Ok(json!({ "items": items, "has_more": has_more, "page": p }))
}


#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn login_cookie_extract_prefers_set_cookie_then_url() {
        let sc = vec![
            "SESSDATA=abc%2C1%2Cxyz; Path=/; Domain=.bilibili.com; HttpOnly".to_string(),
            "bili_jct=kt; Path=/".to_string(),
            "buvid3=ignored; Path=/".to_string(),
        ];
        let url = "https://www.bilibili.com/h5/account-h5/auth/scan-web?qrcode_key=k&DedeUserID=42&DedeUserID__ckMd5=md5&SESSDATA=SHOULD_NOT_WIN&gourl=https%3A%2F%2Fwww.bilibili.com%2F";
        let pairs = extract_login_cookies(&sc, url);
        let map: std::collections::HashMap<_, _> = pairs.into_iter().collect();
        assert_eq!(map.get("SESSDATA").map(String::as_str), Some("abc%2C1%2Cxyz"));
        assert_eq!(map.get("bili_jct").map(String::as_str), Some("kt"));
        assert_eq!(map.get("DedeUserID").map(String::as_str), Some("42"));
        assert_eq!(map.get("DedeUserID__ckMd5").map(String::as_str), Some("md5"));
        assert!(!map.contains_key("buvid3"));
        assert!(!map.contains_key("gourl"));
        // 只有 URL（无 Set-Cookie 头）也能拿到凭证
        let only_url = extract_login_cookies(&[], url);
        let m2: std::collections::HashMap<_, _> = only_url.into_iter().collect();
        assert_eq!(m2.get("SESSDATA").map(String::as_str), Some("SHOULD_NOT_WIN"));
    }

    /// 回归：真机扫码二维码 2 秒后被「缩回去」——`raw_get_i` 把 `HTTP/2 200` 的版本号 `2`
    /// 当成状态码（HTTP/1.1 则是 0），poll 永远 HTTP 报错。状态码必须是版本号后面的那段。
    #[test]
    fn status_line_handles_http11_http2_and_proxy_connect() {
        assert_eq!(parse_status_line("HTTP/1.1 200 OK\r\nContent-Type: application/json\r\n"), 200);
        // curl -i 走代理：先 CONNECT 200，再真正的响应（HTTP/2 无 reason phrase）
        let via_proxy = "HTTP/1.1 200 Connection established\r\n\r\nHTTP/2 200 \r\ndate: Wed, 23 Dec 2026 08:17:25 GMT\r\ncontent-type: application/json\r\n";
        assert_eq!(parse_status_line(via_proxy), 200);
        assert_eq!(parse_status_line("HTTP/1.1 412 Precondition Failed\r\n\r\n"), 412);
        assert_eq!(parse_status_line("garbage\r\n"), 0);
        assert_eq!(parse_status_line(""), 0);
    }

    #[test]
    fn bvid_validation() {
        assert!(is_bvid("BV1GJ411x7h7"));
        assert!(is_bili_vid("bili:BV1GJ411x7h7"));
        assert!(!is_bili_vid("bili:BVshort"));
        assert!(!is_bili_vid("BV1GJ411x7h7"));
        assert_eq!(bvid_of("bili:BV1GJ411x7h7"), Some("BV1GJ411x7h7"));
        assert_eq!(prefixed("BV1GJ411x7h7"), "bili:BV1GJ411x7h7");
    }

    #[test]
    fn bvid_any_accepts_prefixed_and_bare() {
        // 真机 watch 页报 URL_INVALID 的回归：命令层传 "bili:BV…"，detail 必须认
        assert_eq!(bvid_any("bili:BV1GJ411x7h7"), Some("BV1GJ411x7h7"));
        assert_eq!(bvid_any("BV1GJ411x7h7"), Some("BV1GJ411x7h7"));
        assert_eq!(bvid_any("  bili:BV1GJ411x7h7  "), Some("BV1GJ411x7h7"));
        assert_eq!(bvid_any("bili:BVshort"), None);
        assert_eq!(bvid_any(""), None);
    }

    #[test]
    fn clean_html_strips_tags_and_unescapes() {
        assert_eq!(
            clean_html_text("黑马程序员匠心之作|C++教程<em class=\"keyword\">编程</em>,学习"),
            "黑马程序员匠心之作|C++教程编程,学习"
        );
        assert_eq!(clean_html_text("A &amp; B &lt;3 &quot;x&quot; &#39;y&#39;"), "A & B <3 \"x\" 'y'");
        assert_eq!(clean_html_text("  a\n\tb  "), "a b");
        assert_eq!(clean_html_text("1 &lt; 2 &gt; 0"), "1 < 2 > 0");
    }

    #[test]
    fn image_url_normalization() {
        assert_eq!(normalize_img_url("//i0.hdslb.com/a.jpg"), "https://i0.hdslb.com/a.jpg");
        assert_eq!(normalize_img_url("http://i1.hdslb.com/b.jpg"), "https://i1.hdslb.com/b.jpg");
        assert_eq!(normalize_img_url(" https://i2.hdslb.com/c.jpg "), "https://i2.hdslb.com/c.jpg");
        assert_eq!(normalize_img_url(""), "");
    }

    #[test]
    fn chinese_count_formatting() {
        assert_eq!(fmt_count(0), "0");
        assert_eq!(fmt_count(999), "999");
        assert_eq!(fmt_count(9999), "9999");
        assert_eq!(fmt_count(10_000), "1万");
        assert_eq!(fmt_count(12_345), "1.2万");
        assert_eq!(fmt_count(109_809_749), "1.1亿");
        assert_eq!(fmt_count(300_8933), "300.9万");
    }

    #[test]
    fn date_formatting_beijing() {
        assert_eq!(fmt_date(0), "");
        assert_eq!(fmt_date(1577835803), "2020-01-01");
        assert_eq!(fmt_date(1797566400), "2026-12-18");
        // 东八区跨日：UTC 16:00 = 次日 00:00
        assert_eq!(fmt_date(86400 * 10 + 16 * 3600), "1970-01-12");
    }

    #[test]
    fn clock_duration_parsing() {
        assert_eq!(parse_clock_duration("2398:14"), 2398 * 60 + 14);
        assert_eq!(parse_clock_duration("9:3"), 9 * 60 + 3);
        assert_eq!(parse_clock_duration("1:02:03"), 3723);
        assert_eq!(parse_clock_duration("213"), 213);
        assert_eq!(parse_clock_duration(""), 0);
        assert_eq!(parse_clock_duration("abc"), 0);
        assert_eq!(parse_clock_duration("1:2:3:4"), 0);
    }

    #[test]
    fn qn_height_mapping() {
        assert_eq!(qn_height(64), 720);
        assert_eq!(qn_height(80), 1080);
        assert_eq!(qn_height(16), 360);
        assert_eq!(height_to_qn(0), 80);
        assert_eq!(height_to_qn(1080), 80);
        assert_eq!(height_to_qn(720), 64);
        assert_eq!(height_to_qn(360), 16);
    }

    #[test]
    fn raw_video_and_search_item_mapping() {
        let raw = json!({
            "goto": "av", "bvid": "BV1VxU8zmEXE", "title": "标题 <em>高亮</em>", "duration": 719,
            "pic": "http://i0.hdslb.com/a.jpg", "pubdate": 1797566400,
            "owner": {"mid": 1, "name": "UP主"},
            "stat": {"view": 1338972, "like": 69146}
        });
        let it = raw_video_item(&raw).unwrap();
        assert_eq!(it["vid"], "bili:BV1VxU8zmEXE");
        assert_eq!(it["title"], "标题 高亮");
        assert_eq!(it["channel"], "UP主");
        assert_eq!(it["dur"], 719);
        assert_eq!(it["thumb"], "https://i0.hdslb.com/a.jpg");
        assert_eq!(it["views_text"], "133.9万 播放");
        assert_eq!(it["published_text"], "2026-12-18");
        assert_eq!(it["channel_id"], "");
        // 广告（goto=ad）与缺 bvid 的条目丢弃
        assert!(raw_video_item(&json!({"goto": "ad", "bvid": "BV1VxU8zmEXE", "title": "x"})).is_none());
        assert!(raw_video_item(&json!({"goto": "av", "bvid": "", "title": "x"})).is_none());
        // 搜索结果（duration 为字符串）
        let sr = json!({
            "bvid": "BV1rpWjevEip", "title": "<em class=\"keyword\">编程</em>入门", "author": "官方课程",
            "duration": "2398:14", "play": 22624826, "pubdate": 1724338758, "pic": "//i1.hdslb.com/b.jpg"
        });
        let it = search_item(&sr).unwrap();
        assert_eq!(it["vid"], "bili:BV1rpWjevEip");
        assert_eq!(it["title"], "编程入门");
        assert_eq!(it["dur"], 2398 * 60 + 14);
        assert_eq!(it["views_text"], "2262.5万 播放");
        assert_eq!(it["thumb"], "https://i1.hdslb.com/b.jpg");
        assert!(search_item(&json!({"bvid": "notbv", "title": "x"})).is_none());
    }

    #[test]
    fn reply_item_maps_fields_and_preview() {
        let raw = json!({
            "rpid": 3760801399i64, "like": 787744, "ctime": 1606652805, "rcount": 2351,
            "member": {"uname": "老咸鱼A", "avatar": "http://i1.hdslb.com/face.jpg", "mid": "320773657"},
            "content": {"message": "坏消息：被骗了\n好消息：真好听"},
            "replies": [
                {"rpid": 1, "like": 3, "ctime": 1606652900, "member": {"uname": "a", "avatar": "", "mid": "1"}, "content": {"message": "r1"}}
            ]
        });
        let it = reply_item(&raw, true);
        assert_eq!(it["cid"], "3760801399");
        assert_eq!(it["author"], "老咸鱼A");
        assert_eq!(it["author_id"], "320773657");
        assert_eq!(it["avatar"], "https://i1.hdslb.com/face.jpg");
        assert_eq!(it["likes"], 787744);
        assert_eq!(it["pinned"], true);
        assert_eq!(it["hearted"], false);
        assert_eq!(it["published_at"], 1606652805);
        assert_eq!(it["replies_preview"][0]["cid"], "1");
        assert_eq!(it["replies_preview"][0]["pinned"], false);
    }

    #[test]
    fn parse_stream_reads_durl_and_heights() {
        let data = json!({
            "quality": 64, "format": "mp4720",
            "durl": [{"url": "https://cdn.example/a.mp4", "backup_url": ["https://cdn2.example/a.mp4"]}],
            "accept_quality": [64, 16], "accept_description": ["高清 720P", "流畅 360P"]
        });
        let s = parse_stream(&data).unwrap();
        assert_eq!(s.url, "https://cdn.example/a.mp4");
        assert_eq!(s.backup, vec!["https://cdn2.example/a.mp4"]);
        assert_eq!(s.quality, 64);
        assert_eq!(s.heights, vec![360, 720]);
        assert!(parse_stream(&json!({"durl": []})).is_none());
        assert!(parse_stream(&json!({"durl": null})).is_none());
    }

    /// 真网冒烟（手动跑：`YT_PROBE_PROXY=http://127.0.0.1:7890 cargo test --offline -p nemotube --lib live_bili_qr -- --ignored --nocapture`）。
    /// 验证 `qr_generate` → 首个 `qr_poll` 走 `curl -i` 解析真实状态码（HTTP/2 200），返回 waiting 而不是报错。
    #[test]
    #[ignore]
    fn live_bili_qr_generate_then_poll_waiting() {
        struct TestEnv {
            root: std::path::PathBuf,
        }
        impl NetEnv for TestEnv {
            fn data_root(&self) -> &std::path::Path {
                &self.root
            }
            fn net_proxy(&self) -> String {
                std::env::var("YT_PROBE_PROXY").unwrap_or_default()
            }
        }
        let root = std::env::temp_dir().join(format!("nemotube-bili-qr-live-{}", std::process::id()));
        std::fs::create_dir_all(&root).unwrap();
        let core = TestEnv { root: root.clone() };
        let qr = qr_generate(&core).expect("qr_generate");
        let key = qr["qrcode_key"].as_str().unwrap().to_string();
        let size = qr["size"].as_u64().unwrap_or(0);
        let cells = qr["cells"].as_array().unwrap();
        assert!(!key.is_empty());
        assert_eq!(cells.len() as u64, size);
        assert!(size >= 21, "QR size {size}");
        assert!(cells[0].as_str().unwrap().contains('1'));
        let poll = qr_poll(&core, &key).expect("qr_poll");
        assert_eq!(poll["state"], "waiting", "poll={poll}");
        assert!(!poll["message"].as_str().unwrap_or("").is_empty());
        println!("live bili qr ok: size={size} state={}", poll["state"]);
        let _ = std::fs::remove_dir_all(&root);
    }

    /// 真网冒烟（需已登录：`NEMO_DATA_ROOT=<含 bili-cookies.json 的数据目录> YT_PROBE_PROXY=http://127.0.0.1:7890 cargo test --offline -p nemotube --lib live_bili_logged_in -- --ignored --nocapture`）。
    #[test]
    #[ignore]
    fn live_bili_logged_in_lists() {
        struct TestEnv {
            root: std::path::PathBuf,
        }
        impl NetEnv for TestEnv {
            fn data_root(&self) -> &std::path::Path {
                &self.root
            }
            fn net_proxy(&self) -> String {
                std::env::var("YT_PROBE_PROXY").unwrap_or_default()
            }
        }
        let root = std::path::PathBuf::from(std::env::var("NEMO_DATA_ROOT").expect("NEMO_DATA_ROOT"));
        let core = TestEnv { root };
        let brief = |tag: &str, r: Result<Value, AppError>| match r {
            Ok(v) => {
                let n = v["items"].as_array().map(|a| a.len()).unwrap_or(0);
                let names: Vec<String> = v["items"]
                    .as_array()
                    .map(|a| {
                        a.iter()
                            .take(3)
                            .map(|x| {
                                x["name"]
                                    .as_str()
                                    .or_else(|| x["title"].as_str())
                                    .unwrap_or("")
                                    .to_string()
                            })
                            .collect()
                    })
                    .unwrap_or_default();
                println!("[{tag}] ok items={n} total={} has_more={} page={} names3={names:?}", v["total"], v["has_more"], v["page"]);
            }
            Err(e) => println!("[{tag}] ERR code={} detail={}", e.code, e.detail.as_deref().unwrap_or("")),
        };
        println!("auth: {}", auth_status(&core)["logged_in"]);
        brief("follow p1", followings(&core, 1));
        brief("follow p2", followings(&core, 2));
        let ff = fav_folders(&core);
        brief("fav_folders", ff.clone());
        if let Ok(v) = &ff {
            if let Some(first) = v["items"].get(0) {
                let id = first["id"].as_str().unwrap_or("").parse::<i64>().unwrap_or(0);
                println!("folder0 id={id} count={}", first["count"]);
                brief("fav_videos p1", fav_videos(&core, id, 1));
                brief("fav_videos p2", fav_videos(&core, id, 2));
            }
        }
        brief("watch_later", watch_later(&core));
        brief("history p1", history(&core, 0, 0));
        // 取流探测：某视频的 qn / durl 段数 / 首段大小
        let bvid = std::env::var("NEMO_PROBE_BVID").unwrap_or_else(|_| "BV1F8E56RE6N".to_string());
        if let Ok(d) = detail(&core, &format!("bili:{bvid}")) {
            let cid = d["cid"].as_i64().unwrap_or(0);
            println!("detail {bvid} cid={cid} dur={}", d["dur"]);
            match stream_info(&core, &bvid, cid, 1080) {
                Ok(si) => {
                    println!("stream qn={} heights={:?} url_host={} url_len={} backup={}", si.quality, si.heights, si.url.split('/').nth(2).unwrap_or(""), si.url.len(), si.backup.len());
                    if std::env::var("NEMO_PRINT_URL").is_ok() {
                        println!("STREAM_URL {}", si.url);
                    }
                }
                Err(e) => println!("stream ERR code={} detail={}", e.code, e.detail.as_deref().unwrap_or("")),
            }
        }
    }

    /// 真网冒烟（手动跑：`cargo test --offline -p nemotube --lib domain::bili::tests::live -- --ignored --nocapture`）。
    /// 需要网络；不进 verify。
    #[test]
    #[ignore]
    fn live_bilibili_anonymous_endpoints() {
        struct TestEnv {
            root: std::path::PathBuf,
        }
        impl NetEnv for TestEnv {
            fn data_root(&self) -> &std::path::Path {
                &self.root
            }
            fn net_proxy(&self) -> String {
                std::env::var("YT_PROBE_PROXY").unwrap_or_default()
            }
        }
        let root = std::env::temp_dir().join(format!("nemotube-bili-live-{}", std::process::id()));
        std::fs::create_dir_all(&root).unwrap();
        let core = TestEnv { root: root.clone() };
        let rc = recommend(&core, 1).expect("recommend");
        let items = rc["items"].as_array().unwrap();
        assert!(!items.is_empty(), "recommend items");
        let first_vid = items[0]["vid"].as_str().unwrap().to_string();
        let bvid = bvid_of(&first_vid).unwrap().to_string();
        let pop = popular(&core, 1).expect("popular");
        assert!(!pop["items"].as_array().unwrap().is_empty());
        assert_eq!(pop["has_more"], true);
        let rank = ranking(&core, 0).expect("ranking");
        assert!(rank["items"].as_array().unwrap().len() > 10);
        let s = search(&core, "编程", 1, "").expect("search");
        assert!(!s["items"].as_array().unwrap().is_empty());
        assert_eq!(s["has_more"], true);
        let d = detail(&core, &bvid).expect("detail");
        assert_eq!(d["vid"], format!("bili:{bvid}"));
        assert!(d["duration"].as_i64().unwrap_or(0) > 0);
        assert!(!d["related"].as_array().unwrap().is_empty());
        let cid = d["cid"].as_i64().unwrap();
        let st = stream_info(&core, &bvid, cid, 64).expect("stream");
        assert!(st.url.starts_with("http"));
        assert!(!st.heights.is_empty());
        let sg = suggest(&core, "编程").expect("suggest");
        assert!(!sg["items"].as_array().unwrap().is_empty());
        let c = comments_list(&core, &format!("bili:{bvid}"), None, Some("top")).expect("comments");
        assert!(!c["items"].as_array().unwrap().is_empty());
        println!("live bili ok: {bvid} stream_q={} heights={:?}", st.quality, st.heights);
        let _ = std::fs::remove_dir_all(&root);
    }
}
