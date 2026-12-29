//! 抖音（MyDouyin）匿名 Web 接口客户端（IPC.md v1.7 · 对齐 MyDouyin `internal/dy` / `internal/sign`，Apache-2.0）。
//!
//! 零新增 crate：出网走 `/usr/bin/curl`，`a_bogus` 签名用 [`crate::domain::abogus`]。
//! 匿名可用：推荐流（tab/feed）/ 相关推荐 / 热榜 / 搜索建议 / 评论第一页（cursor 翻页）——
//! **视频详情与搜索需登录**（detail 403、search 2483），因此：列表响应里的 aweme JSON
//! 进内存 + 磁盘缓存（`<data_root>/douyin-aweme-cache.json`），观看页详情与播放地址都从缓存拼装。
//! 播放地址取 `www.douyin.com/aweme/v1/play/?…`（302 到 CDN，由播放层解析终点）。
//!
//! 安全：`ttwid`（访客 Cookie）存 `<data_root>/douyin-device.json`（0600），**不进日志、不进错误 detail**。

use std::io::Write;
use std::process::{Command, Stdio};
use std::sync::Mutex;
use std::time::Duration;

use serde_json::{json, Value};

use crate::domain::bili::{fmt_count, fmt_date, normalize_img_url};
use crate::domain::ytapi::curl_json;
use crate::domain::{abogus, plat_auth, wbi, NetEnv};
use crate::error::{codes, AppError};
use crate::store;

/// 与 `BASE_QUERY` 指纹字段一致的桌面 Chrome UA（Windows / 1920×1080 / Chrome 130）。
pub const UA: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36";
pub const VID_PREFIX: &str = "dy:";
const BASE: &str = "https://www.douyin.com";
const REFER: &str = "https://www.douyin.com/";
const TIMEOUT: Duration = Duration::from_secs(15);
const DEVICE_FILE: &str = "douyin-device.json";
const AWEME_CACHE_FILE: &str = "douyin-aweme-cache.json";
const TTWID_TTL_SECS: i64 = 7 * 86400;
const CACHE_MAX: usize = 80;
const CACHE_SAVE_MAX: usize = 60;

/// Web 端固定指纹查询串（对齐 MyDouyin / 浏览器抓包的 `device_platform=webapp…` 前缀）。
const BASE_QUERY: &str = "device_platform=webapp&aid=6383&channel=channel_pc_web&pc_client_type=1&version_code=190500&version_name=19.5.0&cookie_enabled=true&screen_width=1920&screen_height=1080&browser_language=zh-CN&browser_platform=Win32&browser_name=Chrome&browser_version=130.0.0.0&browser_online=true&engine_name=Blink&engine_version=130.0.0.0&os_name=Windows&os_version=10&cpu_core_num=8&device_memory=8&platform=PC";
const TTWID_URL: &str = "https://ttwid.bytedance.com/ttwid/union/register/";
const TTWID_BODY: &str = r#"{"region":"cn","aid":1768,"needFid":false,"service":"www.ixigua.com","migrate_info":{"ticket":"","source":"node"},"cbUrlProtocol":"https","union":true}"#;
const RAND_ALPHABET: &[u8] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

static DEVICE: Mutex<Option<String>> = Mutex::new(None);
static CACHE: Mutex<Vec<(String, Value)>> = Mutex::new(Vec::new());
static RNG_STATE: Mutex<u64> = Mutex::new(0);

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
// 标识 / 随机 / 纯函数工具
// ---------------------------------------------------------------------------

/// 纯数字 aweme_id（19 位；容忍 10–22 位历史 ID）。
pub fn is_aweme_id(s: &str) -> bool {
    (10..=22).contains(&s.len()) && s.bytes().all(|b| b.is_ascii_digit())
}

/// `dy:<aweme_id>`。
pub fn is_dy_vid(vid: &str) -> bool {
    vid.strip_prefix(VID_PREFIX).map(is_aweme_id).unwrap_or(false)
}

/// 接受 `dy:<id>` 或裸 `<id>`，取 aweme_id。
pub fn aweme_id_of(vid: &str) -> Option<&str> {
    let t = vid.trim();
    let raw = t.strip_prefix(VID_PREFIX).unwrap_or(t);
    if is_aweme_id(raw) {
        Some(raw)
    } else {
        None
    }
}

pub fn prefixed(aweme_id: &str) -> String {
    format!("{VID_PREFIX}{aweme_id}")
}

fn rand_u64() -> u64 {
    if let Ok(mut g) = RNG_STATE.lock() {
        let mut s = *g;
        if s == 0 {
            let nanos = std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|d| d.as_nanos() as u64)
                .unwrap_or(0x9E37_79B9_7F4A_7C15);
            s = nanos ^ ((std::process::id() as u64) << 21) ^ 0xA076_1D64_78BD_642F;
        }
        s = s.wrapping_add(0x9E37_79B9_7F4A_7C15);
        let mut z = s;
        z = (z ^ (z >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
        z ^= z >> 31;
        *g = s;
        z
    } else {
        0x1234_5678_9ABC_DEF0
    }
}

fn rand_chars(n: usize) -> String {
    let mut out = String::with_capacity(n);
    for _ in 0..n {
        let idx = (rand_u64() % RAND_ALPHABET.len() as u64) as usize;
        out.push(RAND_ALPHABET[idx] as char);
    }
    out
}

/// 浏览器指纹串（`verify_` + 8 位随机；探针实测足以通过匿名风控）。
pub fn gen_verify_fp() -> String {
    format!("verify_{}", rand_chars(8))
}

pub fn gen_ms_token() -> String {
    rand_chars(107)
}

/// `q = baseQuery + &verifyFp=&fp= [+ &extra] + &msToken=`（与 MyDouyin `sign` 的签名输入一致：
/// 签名时不含 `a_bogus`，签名后再把 `&a_bogus=` 追加到 URL 上）。
pub fn build_query(extra: &str, fp: &str, ms_token: &str) -> String {
    let mut q = String::with_capacity(BASE_QUERY.len() + extra.len() + 160);
    q.push_str(BASE_QUERY);
    q.push_str("&verifyFp=");
    q.push_str(&wbi::escape(fp));
    q.push_str("&fp=");
    q.push_str(&wbi::escape(fp));
    if !extra.is_empty() {
        q.push('&');
        q.push_str(extra);
    }
    q.push_str("&msToken=");
    q.push_str(&wbi::escape(ms_token));
    q
}

/// 拼完整带签名的 URL（单测可直接验证：`a_bogus` 在最后且已 URL 编码）。
pub fn build_signed_url(path: &str, query: &str) -> String {
    let a_bogus = abogus::sign(query, "", UA, abogus::DEFAULT_BROWSER_INFO);
    format!("{BASE}{path}?{query}&a_bogus={}", wbi::escape(&a_bogus))
}

fn as_i64_any(v: Option<&Value>) -> i64 {
    match v {
        Some(Value::Number(n)) => n.as_i64().or_else(|| n.as_f64().map(|f| f as i64)).unwrap_or(0),
        Some(Value::String(s)) => s.trim().parse::<i64>().unwrap_or(0),
        // 抖音多个列表接口的 has_more 是 JSON Bool（following / watchlater / history 实测为 true/false），
        // 不认 Bool 会把「还有下一页」判成 0 → 前端只拿到第一页（关注永远 20 条）
        Some(Value::Bool(b)) => i64::from(*b),
        _ => 0,
    }
}

/// 列表响应的 `has_more`（Number 1/0、String "1"、Bool true/false 都认）。
fn more_flag(v: &Value) -> bool {
    as_i64_any(v.get("has_more")) != 0
}

fn str_or_num(v: Option<&Value>) -> String {
    match v {
        Some(Value::String(s)) => s.trim().to_string(),
        Some(Value::Number(n)) => n.to_string(),
        _ => String::new(),
        Some(Value::Bool(b)) => b.to_string(),
        _ => String::new(),
    }
}

fn collapsed(s: &str) -> String {
    s.split_whitespace().collect::<Vec<_>>().join(" ")
}

/// `url_list` 里第一条非空 URL（归一为 https）。
fn pick_url(list: Option<&Value>) -> String {
    list.and_then(Value::as_array)
        .and_then(|a| a.iter().filter_map(Value::as_str).map(str::trim).find(|s| !s.is_empty()))
        .map(normalize_img_url)
        .unwrap_or_default()
}

// ---------------------------------------------------------------------------
// 设备 Cookie（ttwid，匿名访客 ID）——落盘文件，读取复用
// ---------------------------------------------------------------------------

fn device_path(core: &dyn NetEnv) -> std::path::PathBuf {
    core.data_root().join(DEVICE_FILE)
}

fn load_device_file(core: &dyn NetEnv) -> Option<String> {
    let s = std::fs::read_to_string(device_path(core)).ok()?;
    let v: Value = serde_json::from_str(&s).ok()?;
    let ttwid = v.get("ttwid").and_then(Value::as_str)?.trim().to_string();
    let saved_at = as_i64_any(v.get("saved_at"));
    if ttwid.is_empty() || now_secs() - saved_at > TTWID_TTL_SECS {
        return None;
    }
    Some(ttwid)
}

fn save_device_file(core: &dyn NetEnv, ttwid: &str) {
    let payload = json!({ "ttwid": ttwid, "saved_at": now_secs() });
    let path = device_path(core);
    if let Err(e) = store::atomic_write(&path, store::pretty(&payload).as_bytes()) {
        logline!("[dy] save device failed: {e}");
        return;
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o600));
    }
}

/// 仅 ttwid 注册用：`curl -sS -i` 取响应头 + body（`curl_json` 不返回响应头）。
fn curl_text(
    method: &str,
    url: &str,
    headers: &[(&str, String)],
    body: Option<&str>,
    proxy: &str,
    timeout: Duration,
) -> Result<String, AppError> {
    let mut args: Vec<String> = vec![
        "-sS".into(),
        "-i".into(),
        "-X".into(),
        method.into(),
        "--max-time".into(),
        timeout.as_secs().max(1).to_string(),
        "--connect-timeout".into(),
        "8".into(),
    ];
    if !proxy.is_empty() {
        args.push("--proxy".into());
        args.push(proxy.to_string());
    }
    for (k, v) in headers {
        args.push("-H".into());
        args.push(format!("{k}: {v}"));
    }
    if body.is_some() {
        args.push("--data-binary".into());
        args.push("@-".into());
    }
    args.push(url.to_string());
    let mut child = Command::new(crate::platform::CURL)
        .args(&args)
        .stdin(if body.is_some() { Stdio::piped() } else { Stdio::null() })
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| net(format!("curl spawn failed: {e}")))?;
    if let Some(b) = body {
        if let Some(mut si) = child.stdin.take() {
            let _ = si.write_all(b.as_bytes());
        }
    }
    let out = child.wait_with_output().map_err(|e| net(format!("curl wait failed: {e}")))?;
    if !out.status.success() {
        let code = out.status.code().unwrap_or(-1);
        if (code == 5 || code == 7) && !proxy.is_empty() {
            return Err(AppError::with_detail(codes::PROXY_UNREACHABLE, format!("curl exit {code}")));
        }
        return Err(net(format!("curl exit {code}")));
    }
    Ok(String::from_utf8_lossy(&out.stdout).to_string())
}

/// 从 `-i` 输出里抓 `set-cookie: ttwid=…`。
/// 走代理时 curl 会先打印 `HTTP/1.1 200 Connection Established` 头块，所以不能只看第一块，
/// 逐行扫全部响应头（body 是 JSON，不会出现 `set-cookie:` 行首）。
pub fn parse_ttwid(resp: &str) -> Option<String> {
    for line in resp.lines() {
        let l = line.trim();
        let Some(tag) = l.get(..11) else { continue };
        if !tag.eq_ignore_ascii_case("set-cookie:") {
            continue;
        }
        for part in l[11..].split(';') {
            if let Some(v) = part.trim().strip_prefix("ttwid=") {
                let v = v.trim();
                if !v.is_empty() {
                    return Some(v.to_string());
                }
            }
        }
    }
    None
}

fn register_ttwid(proxy: &str) -> Result<String, AppError> {
    let headers: Vec<(&str, String)> = vec![
        ("User-Agent", UA.to_string()),
        ("Content-Type", "application/json".to_string()),
    ];
    let resp = curl_text("POST", TTWID_URL, &headers, Some(TTWID_BODY), proxy, Duration::from_secs(12))?;
    parse_ttwid(&resp).ok_or_else(|| net("douyin ttwid: set-cookie missing"))
}

/// 取 / 复用访客 ttwid；失败返回空串（不带 Cookie 继续匿名请求）。
fn ttwid_cookie(core: &dyn NetEnv, proxy: &str) -> String {
    if let Ok(g) = DEVICE.lock() {
        if let Some(t) = g.as_ref() {
            return format!("ttwid={t}");
        }
    }
    if let Some(t) = load_device_file(core) {
        if let Ok(mut g) = DEVICE.lock() {
            *g = Some(t.clone());
        }
        return format!("ttwid={t}");
    }
    match register_ttwid(proxy) {
        Ok(t) => {
            save_device_file(core, &t);
            if let Ok(mut g) = DEVICE.lock() {
                *g = Some(t.clone());
            }
            format!("ttwid={t}")
        }
        Err(e) => {
            logline!("[dy] ttwid register failed code={} detail={}", e.code, e.detail.as_deref().unwrap_or(""));
            String::new()
        }
    }
}

// ---------------------------------------------------------------------------
// 签名 GET（a_bogus）
// ---------------------------------------------------------------------------

/// 请求上下文：账户 cookie（`douyin-cookies.json`）优先；缺 ttwid 时补访客 ttwid；
/// `verifyFp` 取 cookie `s_v_web_id`（没有则随机）；`msToken` 取 cookie（没有则随机）；
/// `uifid` 取 cookie `UIFID` / `UIFID_TEMP`（Argus 网关请求头用，空 = 匿名访客）。
fn dy_ctx(core: &dyn NetEnv, proxy: &str) -> (String, String, String, String) {
    let mut pairs: Vec<(String, String)> = Vec::new();
    if let Some(v) = plat_auth::load(core, plat_auth::DY_FILE) {
        for (k, val) in plat_auth::cookies_of(&v) {
            pairs.push((k, val));
        }
    }
    let has = |ps: &Vec<(String, String)>, k: &str| ps.iter().any(|(ek, ev)| ek == k && !ev.is_empty());
    if !has(&pairs, "ttwid") {
        let t = ttwid_cookie(core, proxy);
        if let Some((k, v)) = t.split_once('=') {
            if !k.is_empty() && !v.is_empty() {
                pairs.push((k.to_string(), v.to_string()));
            }
        }
    }
    let pick = |ps: &Vec<(String, String)>, k: &str| -> String {
        ps.iter()
            .find(|(ek, ev)| ek == k && !ev.is_empty())
            .map(|(_, v)| v.clone())
            .unwrap_or_default()
    };
    let fp = {
        let f = pick(&pairs, "s_v_web_id");
        if f.is_empty() { gen_verify_fp() } else { f }
    };
    let ms = {
        let m = pick(&pairs, "msToken");
        if m.is_empty() { gen_ms_token() } else { m }
    };
    let uifid = {
        let u = pick(&pairs, "UIFID");
        if u.is_empty() { pick(&pairs, "UIFID_TEMP") } else { u }
    };
    (plat_auth::join_pairs(&pairs), fp, ms, uifid)
}

/// 响应收尾：HTTP 200 / 非空 / JSON / `status_code == 0`（2483 → 需登录；8 → 未登录 → AUTH_REQUIRED）。
fn dy_finish(r: crate::domain::ytapi::HttpResp) -> Result<Value, AppError> {
    if r.status != 200 {
        return Err(net(format!("douyin HTTP {}", r.status)));
    }
    if r.body.trim().is_empty() {
        return Err(net("douyin: empty response"));
    }
    let v: Value = serde_json::from_str(&r.body).map_err(|_| net("douyin: invalid json"))?;
    let sc = v.get("status_code").map(|x| as_i64_any(Some(x))).unwrap_or(0);
    if sc != 0 {
        let msg: String = v
            .get("status_msg")
            .and_then(Value::as_str)
            .unwrap_or("")
            .chars()
            .take(120)
            .collect();
        if sc == 2483 {
            return Err(net("douyin requires login (status_code=2483)"));
        }
        if sc == 8 {
            return Err(AppError::with_detail(codes::AUTH_REQUIRED, "douyin: not logged in"));
        }
        return Err(net(format!("douyin api status_code={sc}: {msg}")));
    }
    Ok(v)
}

/// 抖音 Argus 风控网关（2026 起）：`aweme/listcollection` 等接口要求请求头
/// `x-tt-argus: 1` + `uifid`（cookie 里的 `UIFID` / `UIFID_TEMP`，实测登录后都下发）；
/// 缺了就是 403「Blocked by ArgusSecurityPlugin Uifid Not Found」/「Signature Not Found」。
/// 只有拿到 uifid 时才加（匿名访客没有，行为与之前一致）。
fn argus_headers(has_body: bool) -> Vec<(&'static str, String)> {
    let mut h: Vec<(&'static str, String)> = vec![
        ("User-Agent", UA.to_string()),
        ("Accept", "application/json, text/plain, */*".to_string()),
        ("Accept-Language", "zh-CN,zh;q=0.9,en;q=0.8".to_string()),
        ("Referer", REFER.to_string()),
    ];
    if has_body {
        h.push(("Content-Type", "application/x-www-form-urlencoded; charset=UTF-8".to_string()));
    }
    h
}

fn dy_get(core: &dyn NetEnv, path: &str, extra: &str) -> Result<Value, AppError> {
    let proxy = core.net_proxy();
    let (cookie, fp, ms, uifid) = dy_ctx(core, &proxy);
    let q = build_query(extra, &fp, &ms);
    let url = build_signed_url(path, &q);
    let mut headers = argus_headers(false);
    if !cookie.is_empty() {
        headers.push(("Cookie", cookie));
    }
    if !uifid.is_empty() {
        headers.push(("x-tt-argus", "1".to_string()));
        headers.push(("uifid", uifid));
    }
    let r = curl_json("GET", &url, &headers, None, &proxy, TIMEOUT)?;
    dy_finish(r)
}

/// 签名 POST（`a_bogus` 同时签 query 与 body；收藏列表 `aweme/listcollection` 用）。
fn dy_post(core: &dyn NetEnv, path: &str, extra: &str, body: &str) -> Result<Value, AppError> {
    let proxy = core.net_proxy();
    let (cookie, fp, ms, uifid) = dy_ctx(core, &proxy);
    let q = build_query(extra, &fp, &ms);
    let a_bogus = abogus::sign(&q, body, UA, abogus::DEFAULT_BROWSER_INFO);
    let url = format!("{BASE}{path}?{q}&a_bogus={}", wbi::escape(&a_bogus));
    let mut headers = argus_headers(true);
    if !cookie.is_empty() {
        headers.push(("Cookie", cookie));
    }
    if !uifid.is_empty() {
        headers.push(("x-tt-argus", "1".to_string()));
        headers.push(("uifid", uifid));
    }
    let r = curl_json("POST", &url, &headers, Some(body), &proxy, TIMEOUT)?;
    dy_finish(r)
}

// ---------------------------------------------------------------------------
// aweme 缓存（内存 + 磁盘）：列表响应内嵌数据供详情 / 播放复用
// ---------------------------------------------------------------------------

fn trim_aweme(aweme: &Value) -> Option<Value> {
    let id = str_or_num(aweme.get("aweme_id"));
    if !is_aweme_id(&id) {
        return None;
    }
    let author = aweme.get("author").cloned().unwrap_or(Value::Null);
    let trim_author = json!({
        "uid": author.get("uid").cloned().unwrap_or(Value::Null),
        "sec_uid": author.get("sec_uid").cloned().unwrap_or(Value::Null),
        "nickname": author.get("nickname").cloned().unwrap_or(Value::Null),
        "unique_id": author.get("unique_id").cloned().unwrap_or(Value::Null),
        "follower_count": author.get("follower_count").cloned().unwrap_or(Value::Null),
        "avatar_thumb": {
            "url_list": [
                pick_url(author.pointer("/avatar_thumb/url_list"))
            ]
        }
    });
    let video = aweme.get("video").cloned().unwrap_or(Value::Null);
    let trim_addr = |addr: Option<&Value>| -> Value {
        let mut urls: Vec<String> = addr
            .and_then(|a| a.get("url_list"))
            .and_then(Value::as_array)
            .map(|a| a.iter().filter_map(Value::as_str).map(|s| s.trim().to_string()).filter(|s| !s.is_empty()).collect())
            .unwrap_or_default();
        urls.truncate(3);
        json!({ "url_list": urls })
    };
    let bit_rates: Vec<Value> = video
        .get("bit_rate")
        .and_then(Value::as_array)
        .map(|a| {
            a.iter()
                .map(|b| {
                    json!({
                        "gear_name": b.get("gear_name").cloned().unwrap_or(Value::Null),
                        "format": b.get("format").cloned().unwrap_or(Value::Null),
                        "bit_rate": b.get("bit_rate").cloned().unwrap_or(Value::Null),
                        "play_addr": trim_addr(b.get("play_addr")),
                    })
                })
                .collect()
        })
        .unwrap_or_default();
    let trim_video = json!({
        "duration": video.get("duration").cloned().unwrap_or(Value::Null),
        "width": video.get("width").cloned().unwrap_or(Value::Null),
        "height": video.get("height").cloned().unwrap_or(Value::Null),
        "cover": { "url_list": [pick_url(video.pointer("/cover/url_list"))] },
        "origin_cover": { "url_list": [pick_url(video.pointer("/origin_cover/url_list"))] },
        "play_addr": trim_addr(video.get("play_addr")),
        "bit_rate": bit_rates,
    });
    Some(json!({
        "aweme_id": id,
        "desc": aweme.get("desc").cloned().unwrap_or(Value::Null),
        "item_title": aweme.get("item_title").cloned().unwrap_or(Value::Null),
        "create_time": aweme.get("create_time").cloned().unwrap_or(Value::Null),
        "aweme_type": aweme.get("aweme_type").cloned().unwrap_or(Value::Null),
        "share_url": aweme.get("share_url").cloned().unwrap_or(Value::Null),
        "author": trim_author,
        "statistics": aweme.get("statistics").cloned().unwrap_or(Value::Null),
        "video": trim_video,
    }))
}

fn cache_save_disk(core: &dyn NetEnv) {
    let items: Vec<Value> = match CACHE.lock() {
        Ok(g) => g.iter().take(CACHE_SAVE_MAX).map(|(_, a)| a.clone()).collect(),
        Err(_) => return,
    };
    let payload = json!({ "saved_at": now_secs(), "items": items });
    let path = core.data_root().join(AWEME_CACHE_FILE);
    if let Err(e) = store::atomic_write(&path, store::pretty(&payload).as_bytes()) {
        logline!("[dy] save aweme cache failed: {e}");
    }
}

fn cache_load_disk(core: &dyn NetEnv) {
    let path = core.data_root().join(AWEME_CACHE_FILE);
    let Ok(s) = std::fs::read_to_string(&path) else {
        return;
    };
    let Ok(v) = serde_json::from_str::<Value>(&s) else {
        return;
    };
    let Some(items) = v.get("items").and_then(Value::as_array) else {
        return;
    };
    let Ok(mut g) = CACHE.lock() else {
        return;
    };
    for a in items.iter().rev() {
        let id = str_or_num(a.get("aweme_id"));
        if id.is_empty() || g.iter().any(|(k, _)| *k == id) {
            continue;
        }
        g.insert(0, (id, a.clone()));
    }
    if g.len() > CACHE_MAX {
        g.truncate(CACHE_MAX);
    }
}

/// 记一条 aweme（裁剪后入内存；返回 id）。
fn cache_put(core: &dyn NetEnv, aweme: &Value) -> Option<String> {
    if aweme.get("is_ads").and_then(Value::as_bool) == Some(true) {
        return None;
    }
    let trimmed = trim_aweme(aweme)?;
    let id = str_or_num(trimmed.get("aweme_id"));
    if let Ok(mut g) = CACHE.lock() {
        if let Some(pos) = g.iter().position(|(k, _)| *k == id) {
            g.remove(pos);
        }
        g.insert(0, (id.clone(), trimmed));
        if g.len() > CACHE_MAX {
            g.truncate(CACHE_MAX);
        }
    }
    Some(id)
}

fn cache_remember_list(core: &dyn NetEnv, list: &[Value]) {
    let mut changed = false;
    for a in list {
        if cache_put(core, a).is_some() {
            changed = true;
        }
    }
    if changed {
        cache_save_disk(core);
    }
}

fn cache_get(core: &dyn NetEnv, id: &str) -> Option<Value> {
    if let Ok(g) = CACHE.lock() {
        if let Some((_, a)) = g.iter().find(|(k, _)| k == id) {
            return Some(a.clone());
        }
    }
    cache_load_disk(core);
    if let Ok(g) = CACHE.lock() {
        if let Some((_, a)) = g.iter().find(|(k, _)| k == id) {
            return Some(a.clone());
        }
    }
    None
}

/// 测试用：清空内存缓存。
#[cfg(test)]
fn cache_clear() {
    if let Ok(mut g) = CACHE.lock() {
        g.clear();
    }
}

// ---------------------------------------------------------------------------
// aweme → FeedVideo / WatchDetail / 播放地址
// ---------------------------------------------------------------------------

fn video_title(aweme: &Value) -> String {
    let desc = aweme.get("desc").and_then(Value::as_str).unwrap_or("");
    let t = collapsed(desc);
    if !t.is_empty() {
        return t;
    }
    let item = aweme.get("item_title").and_then(Value::as_str).unwrap_or("");
    collapsed(item)
}

fn is_playable_aweme(aweme: &Value) -> bool {
    if aweme.get("is_ads").and_then(Value::as_bool) == Some(true) {
        return false;
    }
    let id = str_or_num(aweme.get("aweme_id"));
    if !is_aweme_id(&id) {
        return false;
    }
    // 图文（images 非空且没有视频流）不可播
    let has_images = aweme.get("images").and_then(Value::as_array).map(|a| !a.is_empty()).unwrap_or(false);
    let video = aweme.get("video");
    if video.map(|v| v.is_null()).unwrap_or(true) {
        return false;
    }
    if has_images {
        return false;
    }
    true
}

/// 单条 aweme → `FeedVideo`（`thumb` 为封面 URL）。
pub fn aweme_to_item(aweme: &Value) -> Option<Value> {
    if !is_playable_aweme(aweme) {
        return None;
    }
    let id = str_or_num(aweme.get("aweme_id"));
    let author = aweme.get("author").cloned().unwrap_or(Value::Null);
    let channel = author.get("nickname").and_then(Value::as_str).unwrap_or("").trim().to_string();
    let sec = author.get("sec_uid").and_then(Value::as_str).unwrap_or("").trim().to_string();
    let channel_id = if !sec.is_empty() { sec } else { str_or_num(author.get("uid")) };
    let video = aweme.get("video").cloned().unwrap_or(Value::Null);
    let dur_ms = as_i64_any(video.get("duration"));
    let dur = if dur_ms > 0 { dur_ms / 1000 } else { 0 };
    let cover = {
        let c = pick_url(video.pointer("/cover/url_list"));
        if !c.is_empty() {
            c
        } else {
            pick_url(video.pointer("/origin_cover/url_list"))
        }
    };
    let stat = aweme.get("statistics").cloned().unwrap_or(Value::Null);
    let digg = as_i64_any(stat.get("digg_count"));
    let play = as_i64_any(stat.get("play_count"));
    let views_text = if play > 0 {
        format!("{} 播放", fmt_count(play))
    } else if digg > 0 {
        format!("{} 赞", fmt_count(digg))
    } else {
        String::new()
    };
    Some(json!({
        "vid": prefixed(&id),
        "title": video_title(aweme),
        "channel": channel,
        "channel_id": channel_id,
        "dur": dur,
        "live": false,
        "views_text": views_text,
        "published_text": fmt_date(as_i64_any(aweme.get("create_time"))),
        "badge": "",
        "thumb": cover,
        "progress": 0,
    }))
}

/// 从 `url_list` 选一个可用播放地址：优先 `www.douyin.com/aweme/v1/play/…`（302 → CDN）。
fn pick_from_url_list(list: Option<&Value>) -> Option<String> {
    let arr = list.and_then(Value::as_array)?;
    let urls: Vec<&str> = arr.iter().filter_map(Value::as_str).map(str::trim).filter(|s| !s.is_empty()).collect();
    if let Some(u) = urls.iter().find(|u| u.contains("/aweme/v1/play/") && !u.contains("/aweme/v1/play/dash/")) {
        return Some((*u).to_string());
    }
    if let Some(u) = urls.iter().find(|u| u.contains("/aweme/v1/play/")) {
        return Some((*u).to_string());
    }
    urls.last().map(|u| (*u).to_string())
}

/// aweme → 播放 URL（mp4 直链，优先 `play_addr`，再按码率从高到低扫 `bit_rate` 的 mp4 档）。
pub fn pick_play_url(aweme: &Value) -> Option<String> {
    let video = aweme.get("video")?;
    if let Some(u) = pick_from_url_list(video.pointer("/play_addr/url_list")) {
        if u.contains("/aweme/v1/play/") {
            return Some(u);
        }
    }
    let mut brs: Vec<(i64, &Value)> = video
        .get("bit_rate")
        .and_then(Value::as_array)
        .map(|a| a.iter().map(|b| (as_i64_any(b.get("bit_rate")), b)).collect())
        .unwrap_or_default();
    brs.sort_by(|a, b| b.0.cmp(&a.0));
    for (_, b) in &brs {
        let fmt = b.get("format").and_then(Value::as_str).unwrap_or("");
        if !fmt.is_empty() && fmt != "mp4" {
            continue;
        }
        if let Some(u) = pick_from_url_list(b.pointer("/play_addr/url_list")) {
            if u.contains("/aweme/v1/play/") {
                return Some(u);
            }
        }
    }
    // 兜底：play_addr 的任意一条
    pick_from_url_list(video.pointer("/play_addr/url_list"))
}

/// 画质档高度（从 `bit_rate[].gear_name` 如 `normal_1080_0` 解析）。
pub fn heights_of(aweme: &Value) -> Vec<i64> {
    let mut hs: Vec<i64> = Vec::new();
    if let Some(a) = aweme.pointer("/video/bit_rate").and_then(Value::as_array) {
        for b in a {
            let gear = b.get("gear_name").and_then(Value::as_str).unwrap_or("");
            for part in gear.split('_') {
                if let Ok(h) = part.parse::<i64>() {
                    if (240..=4320).contains(&h) && !hs.contains(&h) {
                        hs.push(h);
                    }
                }
            }
        }
    }
    if hs.is_empty() {
        let h = as_i64_any(aweme.pointer("/video/height"));
        if h >= 240 && h <= 4320 {
            hs.push(h);
        }
    }
    hs.sort_unstable_by(|a, b| b.cmp(a));
    hs
}

fn aweme_to_watch_detail(core: &dyn NetEnv, aweme: &Value, id: &str) -> Value {
    let author = aweme.get("author").cloned().unwrap_or(Value::Null);
    let stat = aweme.get("statistics").cloned().unwrap_or(Value::Null);
    let video = aweme.get("video").cloned().unwrap_or(Value::Null);
    let digg = as_i64_any(stat.get("digg_count"));
    let play = as_i64_any(stat.get("play_count"));
    let comment_count = as_i64_any(stat.get("comment_count"));
    let collect = as_i64_any(stat.get("collect_count"));
    let share = as_i64_any(stat.get("share_count"));
    let desc_raw = aweme.get("desc").and_then(Value::as_str).unwrap_or("").trim().to_string();
    let desc = if desc_raw.is_empty() {
        aweme.get("item_title").and_then(Value::as_str).unwrap_or("").trim().to_string()
    } else {
        desc_raw
    };
    let nickname = author.get("nickname").and_then(Value::as_str).unwrap_or("").trim().to_string();
    let sec = author.get("sec_uid").and_then(Value::as_str).unwrap_or("").trim().to_string();
    let channel_id = if !sec.is_empty() { sec } else { str_or_num(author.get("uid")) };
    let unique_id = author.get("unique_id").and_then(Value::as_str).unwrap_or("").trim().to_string();
    let handle = if unique_id.is_empty() { String::new() } else { format!("@{unique_id}") };
    let followers = as_i64_any(author.get("follower_count"));
    let subs_text = if followers > 0 { format!("{} 粉丝", fmt_count(followers)) } else { String::new() };
    let avatar = pick_url(author.pointer("/avatar_thumb/url_list"));
    let views_text = if play > 0 {
        format!("{} 播放", fmt_count(play))
    } else if digg > 0 {
        format!("{} 赞", fmt_count(digg))
    } else {
        String::new()
    };

    // 相关推荐：现拉一次（失败不致命；顺带回填 aweme 缓存，但不再递归写盘）
    let mut related: Vec<Value> = Vec::new();
    if let Ok(v) = dy_get(core, "/aweme/v1/web/aweme/related/", &format!("aweme_id={id}&count=20&filterGids=&refer_aweme_ids=&forward=0")) {
        if let Some(list) = v.get("aweme_list").and_then(Value::as_array) {
            let mut fresh: Vec<Value> = Vec::new();
            for a in list {
                if str_or_num(a.get("aweme_id")) == id {
                    continue;
                }
                if is_playable_aweme(a) {
                    if let Some(it) = aweme_to_item(a) {
                        related.push(it);
                    }
                    fresh.push(a.clone());
                }
            }
            if !fresh.is_empty() {
                let changed = {
                    let mut any = false;
                    for a in &fresh {
                        if cache_put(core, a).is_some() {
                            any = true;
                        }
                    }
                    any
                };
                if changed {
                    cache_save_disk(core);
                }
            }
        }
    }

    let dur_ms = as_i64_any(video.get("duration"));
    let dur_secs = if dur_ms > 0 { dur_ms / 1000 } else { 0 };

    let mut extra_stats = String::new();
    if comment_count > 0 {
        extra_stats.push_str(&format!("{} 评论", fmt_count(comment_count)));
    }
    if collect > 0 {
        if !extra_stats.is_empty() {
            extra_stats.push_str(" · ");
        }
        extra_stats.push_str(&format!("{} 收藏", fmt_count(collect)));
    }
    if share > 0 {
        if !extra_stats.is_empty() {
            extra_stats.push_str(" · ");
        }
        extra_stats.push_str(&format!("{} 分享", fmt_count(share)));
    }

    json!({
        "vid": prefixed(id),
        "title": video_title(aweme),
        "channel": nickname,
        "channel_id": channel_id,
        "handle": handle,
        "subs_text": subs_text,
        "avatar": avatar,
        "views_text": views_text,
        "published_text": fmt_date(as_i64_any(aweme.get("create_time"))),
        "description": desc,
        "likes": digg,
        "likes_text": fmt_count(digg),
        "duration": dur_secs,
        "heights": heights_of(aweme),
        "captions": [],
        "related": related,
        "subscribed": false,
        "liked": false,
        "source": "douyin",
        "web_url": format!("https://www.douyin.com/video/{id}"),
        "stats_text": extra_stats,
    })
}

// ---------------------------------------------------------------------------
// 匿名接口
// ---------------------------------------------------------------------------

/// 推荐流：`yt_dy_feed{refresh_index?}` → `{items, next_refresh_index}`。
pub fn feed(core: &dyn NetEnv, refresh_index: i64) -> Result<Value, AppError> {
    let idx = refresh_index.clamp(1, 100_000);
    let extra = format!(
        "count=20&refresh_index={idx}&video_type_select=1&aweme_pc_rec_raw_data=%7B%7D&globalwid=&pull_type=0"
    );
    let v = dy_get(core, "/aweme/v1/web/tab/feed/", &extra)?;
    let raw = v.get("aweme_list").and_then(Value::as_array).cloned().unwrap_or_default();
    cache_remember_list(core, &raw);
    let items: Vec<Value> = raw.iter().filter_map(aweme_to_item).collect();
    Ok(json!({ "items": items, "next_refresh_index": idx + 1 }))
}

/// 相关推荐：`yt_dy_related{aweme_id}` → `{items}`。
pub fn related(core: &dyn NetEnv, vid: &str) -> Result<Value, AppError> {
    let id = aweme_id_of(vid).ok_or_else(|| invalid("aweme_id must be 10-22 digits (or dy:<id>)"))?;
    let extra = format!("aweme_id={id}&count=20&filterGids=&refer_aweme_ids=&forward=0");
    let v = dy_get(core, "/aweme/v1/web/aweme/related/", &extra)?;
    let raw = v.get("aweme_list").and_then(Value::as_array).cloned().unwrap_or_default();
    cache_remember_list(core, &raw);
    let items: Vec<Value> = raw
        .iter()
        .filter(|a| str_or_num(a.get("aweme_id")) != id)
        .filter_map(aweme_to_item)
        .collect();
    Ok(json!({ "items": items }))
}

/// 单条热榜词映射。
pub fn hot_item(raw: &Value, rank: i64) -> Value {
    let word = raw.get("word").and_then(Value::as_str).unwrap_or("").trim().to_string();
    let hot = as_i64_any(raw.get("hot_value"));
    let hot_text = if hot > 0 { fmt_count(hot) } else { String::new() };
    let label = as_i64_any(raw.get("label"));
    let view = as_i64_any(raw.get("view_count"));
    let sentence_id = raw.get("sentence_id").and_then(Value::as_str).unwrap_or("").to_string();
    json!({
        "rank": rank,
        "word": word,
        "hot_value": hot,
        "hot_text": hot_text,
        "label": label,
        "view_count": view,
        "sentence_id": sentence_id,
    })
}

/// 热榜：`yt_dy_hot` → `{items:[{rank, word, hot_value, hot_text, label, view_count, sentence_id}]}`。
pub fn hot(core: &dyn NetEnv) -> Result<Value, AppError> {
    let v = dy_get(core, "/aweme/v1/web/hot/search/list/", "detail_list=1&source=6&main_billboard_count=5")?;
    let list = v.pointer("/data/word_list").and_then(Value::as_array).cloned().unwrap_or_default();
    let mut items: Vec<Value> = Vec::new();
    let mut rank = 0i64;
    for w in &list {
        let word = w.get("word").and_then(Value::as_str).unwrap_or("").trim();
        if word.is_empty() {
            continue;
        }
        rank += 1;
        items.push(hot_item(w, rank));
    }
    Ok(json!({ "items": items }))
}

/// 搜索建议：`yt_dy_suggest{keyword}` → `{items:[word]}`。
pub fn suggest(core: &dyn NetEnv, keyword: &str) -> Result<Value, AppError> {
    let kw = keyword.trim();
    if kw.is_empty() {
        return Ok(json!({ "items": [] }));
    }
    let extra = format!("source=aweme_video_web&history_list=&keyword={}", wbi::escape(kw));
    let v = dy_get(core, "/aweme/v1/web/search/sug/", &extra)?;
    let mut items: Vec<String> = Vec::new();
    if let Some(list) = v.get("sug_list").and_then(Value::as_array) {
        for s in list {
            let c = s.get("content").and_then(Value::as_str).unwrap_or("").trim().to_string();
            if !c.is_empty() && !items.contains(&c) {
                items.push(c);
            }
        }
    }
    Ok(json!({ "items": items }))
}

/// 观看页详情：从 aweme 缓存拼装同形 `WatchDetail`（含相关推荐；缺缓存时拉一次推荐流碰运气）。
pub fn detail(core: &dyn NetEnv, vid: &str) -> Result<Value, AppError> {
    let id = aweme_id_of(vid).ok_or_else(|| invalid("aweme_id must be 10-22 digits (or dy:<id>)"))?;
    let mut aweme = cache_get(core, id);
    if aweme.is_none() {
        let _ = feed(core, 1);
        aweme = cache_get(core, id);
    }
    let Some(aweme) = aweme else {
        return Err(net("douyin video data unavailable (open it again from the feed)"));
    };
    Ok(aweme_to_watch_detail(core, &aweme, id))
}

/// 播放信息：从缓存取 aweme → 选播放 URL。
pub struct DyStream {
    pub url: String,
    pub title: String,
}

pub fn stream_info(core: &dyn NetEnv, vid: &str, _height: i64) -> Result<DyStream, AppError> {
    let id = aweme_id_of(vid).ok_or_else(|| invalid("aweme_id must be 10-22 digits (or dy:<id>)"))?;
    let mut aweme = cache_get(core, id);
    if aweme.is_none() {
        let _ = feed(core, 1);
        aweme = cache_get(core, id);
    }
    let Some(aweme) = aweme else {
        return Err(net("douyin video data unavailable (open it again from the feed)"));
    };
    let url = pick_play_url(&aweme).ok_or_else(|| net("douyin play url unavailable"))?;
    Ok(DyStream { url, title: video_title(&aweme) })
}

/// 把 `www.douyin.com/aweme/v1/play/?…` 的 302 终点解析成 CDN 直链（失败回原 URL，由 mpv 自行跟随）。
/// 用 `-r 0-0 -o /dev/null -w %{url_effective}` 只读 1 字节，避免整文件下载。
pub fn resolve_play_url(proxy: &str, url: &str) -> String {
    if !url.contains("/aweme/v1/play/") {
        return url.to_string();
    }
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
        UA.to_string(),
        "-e".into(),
        REFER.to_string(),
    ];
    let p = proxy.trim();
    if !p.is_empty() {
        args.push("--proxy".into());
        args.push(p.to_string());
    }
    args.push(url.to_string());
    match Command::new(crate::platform::CURL)
        .args(&args)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .output()
    {
        Ok(o) if o.status.success() => {
            let u = String::from_utf8_lossy(&o.stdout).trim().to_string();
            if u.starts_with("http://") || u.starts_with("https://") {
                u
            } else {
                url.to_string()
            }
        }
        _ => url.to_string(),
    }
}

// ---------------------------------------------------------------------------
// 评论（匿名第一页；回复接口匿名不可用）
// ---------------------------------------------------------------------------

fn comment_item_d(c: &Value, depth: usize) -> Value {
    let cid = str_or_num(c.get("cid"));
    let user = c.get("user").cloned().unwrap_or(Value::Null);
    let author = user.get("nickname").and_then(Value::as_str).unwrap_or("").trim().to_string();
    let author_id = {
        let sec = user.get("sec_uid").and_then(Value::as_str).unwrap_or("").trim().to_string();
        if sec.is_empty() { str_or_num(user.get("uid")) } else { sec }
    };
    let avatar = pick_url(user.pointer("/avatar_thumb/url_list"));
    let text = c.get("text").and_then(Value::as_str).unwrap_or("").to_string();
    let likes = as_i64_any(c.get("digg_count"));
    let pinned = as_i64_any(c.get("stick_position")) > 0;
    let published_at = as_i64_any(c.get("create_time"));
    let mut preview: Vec<Value> = Vec::new();
    if depth == 0 {
        if let Some(rc) = c.get("reply_comment").filter(|v| v.is_object()) {
            let it = comment_item_d(rc, depth + 1);
            if !str_or_num(it.get("cid")).is_empty() {
                preview.push(it);
            }
        }
    }
    json!({
        "cid": cid,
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

pub fn comment_item(c: &Value) -> Value {
    comment_item_d(c, 0)
}

/// 评论列表：`cursor` 为数字字符串（首页空 → 0）；`has_more != 0` 且 cursor 前进才给下一页。
pub fn comments_list(core: &dyn NetEnv, vid: &str, cursor: Option<&str>, _sort: Option<&str>) -> Result<Value, AppError> {
    let id = aweme_id_of(vid).ok_or_else(|| invalid("aweme_id must be 10-22 digits (or dy:<id>)"))?;
    let cur: i64 = cursor.map(|c| c.trim().parse::<i64>().unwrap_or(0)).unwrap_or(0).max(0);
    let extra = format!(
        "aweme_id={id}&cursor={cur}&count=20&item_type=0&insert_ids=&whale_cut_token=&cut_version=1&rcFT="
    );
    let v = dy_get(core, "/aweme/v1/web/comment/list/", &extra)?;
    let raw = v.get("comments").and_then(Value::as_array).cloned().unwrap_or_default();
    let items: Vec<Value> = raw.iter().map(comment_item).filter(|c| !str_or_num(c.get("cid")).is_empty()).collect();
    let next = as_i64_any(v.get("cursor"));
    let has_more = as_i64_any(v.get("has_more")) != 0;
    let cursor_out = if has_more && next > cur && !items.is_empty() {
        Some(next.to_string())
    } else {
        None
    };
    let total = as_i64_any(v.get("total"));
    let mut out = json!({ "items": items, "cursor": cursor_out });
    if total > 0 {
        out["total"] = json!(format!("{} 条评论", fmt_count(total)));
    }
    Ok(out)
}

/// 回复列表：匿名 `/comment/list/reply/` 返回空响应 → 恒回空（前端按 `replies_preview` 展示内嵌回复）。
pub fn comments_replies(core: &dyn NetEnv, vid: &str, cid: &str, _cursor: Option<&str>) -> Result<Value, AppError> {
    let id = aweme_id_of(vid).ok_or_else(|| invalid("aweme_id must be 10-22 digits (or dy:<id>)"))?;
    if cid.trim().is_empty() {
        return Err(invalid("cid is empty"));
    }
    let proxy = core.net_proxy();
    let _ = proxy;
    let _ = id;
    Ok(json!({ "items": [], "cursor": null }))
}

// ---------------------------------------------------------------------------
// 账号（§27 P4）：Cookie 登录 · 状态 · 登出 · 关注 · 收藏 · 稍后看 · 历史
// ---------------------------------------------------------------------------

fn account_path(core: &dyn NetEnv) -> std::path::PathBuf {
    core.data_root().join(plat_auth::DY_FILE)
}

/// 是否已登录（本地凭据文件里有 `sessionid` 且带 account 摘要）。
pub fn logged_in(core: &dyn NetEnv) -> bool {
    plat_auth::logged_in(core, plat_auth::DY_FILE)
}

fn require_account(core: &dyn NetEnv) -> Result<Value, AppError> {
    plat_auth::load(core, plat_auth::DY_FILE)
        .and_then(|v| v.get("account").cloned())
        .filter(|a| !a.is_null())
        .ok_or_else(|| AppError::with_detail(codes::AUTH_REQUIRED, "douyin: not logged in"))
}

/// `user`（profile/self 或 following 列表条目）→ 统一账号 / 频道摘要。
fn account_from_user(u: &Value) -> Value {
    let handle = {
        let a = u.get("unique_id").and_then(Value::as_str).unwrap_or("").trim();
        if a.is_empty() {
            str_or_num(u.get("short_id"))
        } else {
            a.to_string()
        }
    };
    let mut avatar = pick_url(u.pointer("/avatar_thumb/url_list"));
    if avatar.is_empty() {
        avatar = pick_url(u.pointer("/avatar_medium/url_list"));
    }
    json!({
        "id": u.get("sec_uid").and_then(Value::as_str).unwrap_or("").trim(),
        "name": u.get("nickname").and_then(Value::as_str).unwrap_or("").trim(),
        "face": avatar,
        "sign": u.get("signature").and_then(Value::as_str).unwrap_or("").trim(),
        "handle": handle,
        "fans": as_i64_any(u.get("follower_count")),
        "following": as_i64_any(u.get("following_count")),
        "works": as_i64_any(u.get("aweme_count")),
    })
}

/// `yt_dy_auth_status{}` → `{logged_in, account}`（纯本地读盘）。
pub fn auth_status(core: &dyn NetEnv) -> Value {
    plat_auth::status(core, plat_auth::DY_FILE)
}

/// 拉自己的资料（`user/profile/self`）；未登录 → AUTH_REQUIRED。
fn profile_self(core: &dyn NetEnv) -> Result<Value, AppError> {
    let v = dy_get(core, "/aweme/v1/web/user/profile/self/", "&source=channel_pc_web")?;
    let user = v.get("user").cloned().unwrap_or(Value::Null);
    let sec = user.get("sec_uid").and_then(Value::as_str).unwrap_or("").trim().to_string();
    if sec.is_empty() {
        return Err(AppError::with_detail(codes::AUTH_REQUIRED, "douyin: profile self empty"));
    }
    Ok(account_from_user(&user))
}

fn save_dy_account(core: &dyn NetEnv, pairs: &[(String, String)], account: &Value) {
    let mut m = serde_json::Map::new();
    for (k, v) in pairs {
        if !k.is_empty() && !v.is_empty() {
            m.insert(k.clone(), Value::String(v.clone()));
        }
    }
    let payload = json!({
        "logged_in": true,
        "account": account,
        "cookies": Value::Object(m),
        "saved_at": now_secs(),
    });
    plat_auth::save(core, plat_auth::DY_FILE, &payload);
}

/// `yt_dy_cookie_login{cookie}` → `{logged_in:true, account}`
///
/// 支持 `a=b; c=d` / 多行 / JSON 数组（Cookie-Editor）——必须含 `sessionid`；
/// 先落盘再校验（`profile/self`），校验失败立刻删文件并回 `AUTH_FAILED`。
pub fn cookie_login(core: &dyn NetEnv, cookie: &str) -> Result<Value, AppError> {
    let pairs = plat_auth::parse_cookie_text(cookie);
    let has = |k: &str| pairs.iter().any(|(ek, ev)| ek == k && !ev.is_empty());
    if !has("sessionid") && !has("sessionid_ss") {
        return Err(invalid("cookie must contain sessionid"));
    }
    // 先写盘（dy_ctx 读盘取 cookie），校验通过再补 account
    let mut m = serde_json::Map::new();
    for (k, v) in &pairs {
        m.insert(k.clone(), Value::String(v.clone()));
    }
    plat_auth::save(core, plat_auth::DY_FILE, &json!({ "logged_in": false, "cookies": Value::Object(m), "saved_at": now_secs() }));
    match profile_self(core) {
        Ok(account) => {
            save_dy_account(core, &pairs, &account);
            Ok(json!({ "logged_in": true, "account": account }))
        }
        Err(e) => {
            plat_auth::remove(core, plat_auth::DY_FILE);
            if e.code == codes::AUTH_REQUIRED {
                Err(AppError::with_detail(codes::AUTH_FAILED, "douyin: cookie rejected"))
            } else {
                Err(e)
            }
        }
    }
}

/// `yt_dy_logout{}` → `{logged_in:false, account:null}`（删本地凭据文件）。
pub fn logout(core: &dyn NetEnv) -> Value {
    plat_auth::remove(core, plat_auth::DY_FILE);
    json!({ "logged_in": false, "account": null })
}

/// 列表响应里的 aweme 数组 → 入缓存 + FeedVideo 形状（带 `progress` 时附上）。
fn items_of(core: &dyn NetEnv, v: &Value, key: &str, with_progress: bool) -> Vec<Value> {
    let raw = v.get(key).and_then(Value::as_array).cloned().unwrap_or_default();
    cache_remember_list(core, &raw);
    raw.iter()
        .filter_map(|a| {
            let mut it = aweme_to_item(a)?;
            if with_progress {
                let dur_ms = as_i64_any(a.pointer("/video/duration"));
                let dur = if dur_ms > 0 { dur_ms / 1000 } else { 0 };
                let prog = as_i64_any(a.get("video_progress")) / 1000;
                if dur > 0 && prog > 0 {
                    let pct = ((prog.min(dur) as f64 / dur as f64) * 100.0).round() as i64;
                    it["progress"] = json!(pct.clamp(1, 100));
                }
            }
            Some(it)
        })
        .collect()
}

/// `yt_dy_following{offset?}` → `{items:[{id,name,face,sign,handle,fans}], has_more, offset, total}`
/// 实测：`offset` 是偏移（0/20/40…有效），`has_more` 为 Bool，`total` = 关注总数。
pub fn following(core: &dyn NetEnv, offset: i64) -> Result<Value, AppError> {
    let acc = require_account(core)?;
    let sec = acc.get("id").and_then(Value::as_str).unwrap_or("").trim().to_string();
    if sec.is_empty() {
        return Err(AppError::with_detail(codes::AUTH_REQUIRED, "douyin: account sec_uid missing"));
    }
    let off = offset.max(0);
    let extra = format!(
        "user_id=&sec_user_id={}&offset={off}&min_time=0&max_time=0&count=20&source_type=4&gps_access=0&address_book_access=0",
        wbi::escape(&sec)
    );
    let v = dy_get(core, "/aweme/v1/web/user/following/list/", &extra)?;
    let mut items: Vec<Value> = Vec::new();
    let raw_len = v.get("followings").and_then(Value::as_array).map(|a| a.len()).unwrap_or(0);
    if let Some(list) = v.get("followings").and_then(Value::as_array) {
        for u in list {
            let a = account_from_user(u);
            if a.get("id").and_then(Value::as_str).unwrap_or("").is_empty() {
                continue;
            }
            items.push(json!({
                "id": a["id"], "name": a["name"], "face": a["face"], "sign": a["sign"],
                "handle": a["handle"], "fans": a["fans"],
            }));
        }
    }
    let has_more = more_flag(&v) && raw_len > 0;
    // 下一页偏移按接口实际返回的条数（原始数组长度）推进，不能按过滤后的 items.len()
    let next = off + raw_len as i64;
    let total = as_i64_any(v.get("total")).max(0);
    Ok(json!({ "items": items, "has_more": has_more, "offset": if has_more { next } else { 0 }, "total": total }))
}

/// `yt_dy_collections{cursor?}` → `{items, has_more, cursor}`（收藏；POST `aweme/listcollection`）
/// 实测：body `count=20&cursor=0`，响应 `cursor` 是时间游标（大数，不是偏移）→ 下一页必须原样回传。
pub fn collections(core: &dyn NetEnv, cursor: i64) -> Result<Value, AppError> {
    let c = cursor.max(0);
    let body = format!("count=20&cursor={c}");
    let v = dy_post(core, "/aweme/v1/web/aweme/listcollection/", "publish_video_strategy_type=2", &body)?;
    let items = items_of(core, &v, "aweme_list", false);
    let next = as_i64_any(v.get("cursor"));
    let more = more_flag(&v) && !items.is_empty() && next != c;
    Ok(json!({ "items": items, "has_more": more, "cursor": if more { next } else { 0 } }))
}

/// `yt_dy_watchlater{offset?}` → `{items, has_more, offset}`（稍后看）
/// 实测：列表键是 `items`（不是 `aweme_list`）；响应 `offset` 是时间游标 → 下一页原样回传。
pub fn watch_later(core: &dyn NetEnv, offset: i64) -> Result<Value, AppError> {
    let off = offset.max(0);
    let extra = format!("offset={off}&list_type=0&operate_type=0");
    let v = dy_get(core, "/aweme/v1/web/watchlater/list/", &extra)?;
    let items = items_of(core, &v, "items", false);
    let next = as_i64_any(v.get("offset"));
    let next = if next > 0 { next } else { off };
    let more = more_flag(&v) && !items.is_empty() && next != off;
    Ok(json!({ "items": items, "has_more": more, "offset": next }))
}

/// `yt_dy_history{cursor?}` → `{items, has_more, cursor}`（观看历史，最新在前）
pub fn history(core: &dyn NetEnv, cursor: i64) -> Result<Value, AppError> {
    let c = cursor.max(0);
    let extra = format!("max_cursor={c}&count=20");
    let v = dy_get(core, "/aweme/v1/web/history/read/", &extra)?;
    let items = items_of(core, &v, "aweme_list", true);
    let next = as_i64_any(v.get("max_cursor"));
    let more = more_flag(&v) && !items.is_empty() && next != c;
    Ok(json!({ "items": items, "has_more": more, "cursor": if more { next } else { 0 } }))
}

/// `yt_dy_likes{max_cursor?}` → `{items, has_more, cursor}`（「喜欢」列表：自己点赞的视频）
/// 实测：签名 `GET /aweme/v1/web/aweme/favorite/?sec_user_id=<own>&max_cursor=<c>&min_cursor=0&count=20&type=5`；
/// `max_cursor` 是时间游标（大数），下一页原样回传。
pub fn likes(core: &dyn NetEnv, max_cursor: i64) -> Result<Value, AppError> {
    let acc = require_account(core)?;
    let sec = acc.get("id").and_then(Value::as_str).unwrap_or("").trim().to_string();
    if sec.is_empty() {
        return Err(AppError::with_detail(codes::AUTH_REQUIRED, "douyin: account sec_uid missing"));
    }
    let c = max_cursor.max(0);
    let extra = format!(
        "sec_user_id={}&max_cursor={c}&min_cursor=0&count=20&type=5&whale_cut_token=&cut_version=1",
        wbi::escape(&sec)
    );
    let v = dy_get(core, "/aweme/v1/web/aweme/favorite/", &extra)?;
    let items = items_of(core, &v, "aweme_list", false);
    let next = as_i64_any(v.get("max_cursor"));
    let more = more_flag(&v) && !items.is_empty() && next > 0 && next != c;
    Ok(json!({ "items": items, "has_more": more, "cursor": if more { next } else { 0 } }))
}

/// `yt_dy_user_videos{sec_uid, max_cursor?}` → `{items, has_more, cursor, sec_uid}`（某用户公开投稿）
/// 实测：签名 `GET /aweme/v1/web/aweme/post/?sec_user_id=<sec>&max_cursor=<c>&count=20&…`；
/// `max_cursor` 时间游标；无公开作品时 `aweme_list` 为空、`has_more=0`。
pub fn user_videos(core: &dyn NetEnv, sec_uid: &str, max_cursor: i64) -> Result<Value, AppError> {
    let sec = sec_uid.trim();
    if sec.is_empty() {
        return Err(invalid("sec_uid is required"));
    }
    let c = max_cursor.max(0);
    let extra = format!(
        "sec_user_id={}&max_cursor={c}&count=20&locate_query=false&show_live_replay_strategy=1&need_time_list=1&time_list_query=0&whale_cut_token=&cut_version=1&publish_video_strategy_type=2",
        wbi::escape(sec)
    );
    let v = dy_get(core, "/aweme/v1/web/aweme/post/", &extra)?;
    let items = items_of(core, &v, "aweme_list", false);
    let next = as_i64_any(v.get("max_cursor"));
    let more = more_flag(&v) && !items.is_empty() && next > 0 && next != c;
    Ok(json!({ "items": items, "has_more": more, "cursor": if more { next } else { 0 }, "sec_uid": sec }))
}

/// 清空稍后看（`yt_plat_watchlater_clear{platform:"douyin"}`）→ `{cleared: n}`。
/// 抖音没有"清空全部"接口：先翻页收集全部 `aweme_id`，再 `POST /aweme/v1/web/watchlater/remove/`
/// （表单 `item_ids=<JSON 数组>`，实测路径有效；`/watchlater/delete/` 是 404）。
pub fn clear_watch_later(core: &dyn NetEnv) -> Result<Value, AppError> {
    let mut ids: Vec<String> = Vec::new();
    let mut off: i64 = 0;
    for _ in 0..20 {
        let extra = format!("offset={off}&list_type=0&operate_type=0");
        let v = dy_get(core, "/aweme/v1/web/watchlater/list/", &extra)?;
        let raw = v.get("items").and_then(Value::as_array).cloned().unwrap_or_default();
        if raw.is_empty() {
            break;
        }
        for a in &raw {
            let id = str_or_num(a.get("aweme_id"));
            if !id.is_empty() && !ids.contains(&id) {
                ids.push(id);
            }
        }
        let next = as_i64_any(v.get("offset"));
        if !more_flag(&v) || next <= 0 || next == off {
            break;
        }
        off = next;
    }
    if ids.is_empty() {
        return Ok(json!({ "cleared": 0 }));
    }
    // 分批（每批 50 条）避免请求体过大
    let mut removed = 0usize;
    for chunk in ids.chunks(50) {
        let part = format!("item_ids={}", wbi::escape(&remove_body(chunk)));
        let v = dy_post(core, "/aweme/v1/web/watchlater/remove/", "list_type=0&operate_type=0", &part)?;
        let sc = as_i64_any(v.get("status_code"));
        if sc != 0 {
            return Err(net(format!("douyin watchlater remove status {sc}")));
        }
        removed += chunk.len();
    }
    Ok(json!({ "cleared": removed }))
}

/// 稍后看删除表单里的 `item_ids` 值：`["id1","id2"]`（JSON 数组字符串；转义由调用方做 URL encode）
fn remove_body(ids: &[String]) -> String {
    let arr: Vec<String> = ids.iter().map(|s| format!("\"{}\"" , s.replace('\\', "").replace('"', ""))).collect();
    format!("[{}]", arr.join(","))
}


#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn account_from_user_maps_profile() {
        let u = json!({
            "sec_uid": "MS4wLjAB",
            "nickname": "我",
            "unique_id": "me_1",
            "avatar_thumb": { "url_list": ["http://p3.douyinpic.com/a.jpeg"] },
            "follower_count": 12,
            "following_count": 3,
            "aweme_count": 7,
            "signature": "签名"
        });
        let a = account_from_user(&u);
        assert_eq!(a["id"], "MS4wLjAB");
        assert_eq!(a["name"], "我");
        assert_eq!(a["handle"], "me_1");
        assert_eq!(a["face"], "https://p3.douyinpic.com/a.jpeg");
        assert_eq!(a["fans"], 12);
        assert_eq!(a["following"], 3);
        assert_eq!(a["works"], 7);
        // unique_id 空 → 回落 short_id；无头像 → 空串
        let b = account_from_user(&json!({ "sec_uid": "s", "short_id": "123", "avatar_medium": { "url_list": ["https://x/y.jpg"] } }));
        assert_eq!(b["handle"], "123");
        assert_eq!(b["face"], "https://x/y.jpg");
    }

    #[test]
    fn vid_and_aweme_id_validation() {
        assert!(is_aweme_id("7707257961332215091"));
        assert!(!is_aweme_id("770725796"));
        assert!(!is_aweme_id("770725796133221509a"));
        assert!(is_dy_vid("dy:7707257961332215091"));
        assert!(!is_dy_vid("7707257961332215091"));
        assert!(!is_dy_vid("dy:770725796"));
        assert_eq!(aweme_id_of("dy:7707257961332215091"), Some("7707257961332215091"));
        assert_eq!(aweme_id_of("7707257961332215091"), Some("7707257961332215091"));
        assert_eq!(aweme_id_of("BV1VxU8zmEXE"), None);
    }

    #[test]
    fn fp_and_ms_token_shapes() {
        let fp = gen_verify_fp();
        assert!(fp.starts_with("verify_"));
        assert_eq!(fp.len(), "verify_".len() + 8);
        assert!(fp["verify_".len()..].bytes().all(|b| RAND_ALPHABET.contains(&b)));
        let ms = gen_ms_token();
        assert_eq!(ms.len(), 107);
        assert!(ms.bytes().all(|b| RAND_ALPHABET.contains(&b)));
        assert_ne!(gen_verify_fp(), gen_verify_fp());
    }

    #[test]
    fn query_starts_with_base_and_appends_params_in_order() {
        let q = build_query("aweme_id=123&count=20", "verify_abcd1234", "MS");
        assert!(q.starts_with(BASE_QUERY));
        let tail = &q[BASE_QUERY.len()..];
        assert_eq!(tail, "&verifyFp=verify_abcd1234&fp=verify_abcd1234&aweme_id=123&count=20&msToken=MS");
        let q2 = build_query("", "verify_x", "M");
        assert_eq!(&q2[BASE_QUERY.len()..], "&verifyFp=verify_x&fp=verify_x&msToken=M");
    }

    #[test]
    fn signed_url_has_a_bogus_last() {
        let q = build_query("aweme_id=123", "verify_abcd1234", "MS");
        let url = build_signed_url("/aweme/v1/web/aweme/related/", &q);
        assert!(url.starts_with("https://www.douyin.com/aweme/v1/web/aweme/related/?device_platform=webapp&aid=6383"));
        let (_, ab) = url.rsplit_once("&a_bogus=").unwrap();
        assert!(!ab.is_empty());
        assert!(!ab.contains('&'));
        assert!(!ab.contains('/') && !ab.contains('+') && !ab.contains('='));
    }

    #[test]
    fn ttwid_is_parsed_from_set_cookie() {
        let resp = "HTTP/2 200\r\ncontent-type: application/json\r\nset-cookie: ttwid=1%7CabcDEF-123_xyz; Path=/; Domain=.bytedance.com; Max-Age=31536000; HttpOnly\r\n\r\n{}";
        assert_eq!(parse_ttwid(resp).as_deref(), Some("1%7CabcDEF-123_xyz"));
        assert!(parse_ttwid("HTTP/2 403\r\n\r\n{}").is_none());
        // 走代理时 curl -i 会先输出 CONNECT 隧道响应头块
        let via_proxy = "HTTP/1.1 200 Connection Established\r\n\r\nHTTP/2 200\r\nset-cookie: ttwid=1%7Cproxy-value; Path=/; HttpOnly\r\n\r\n{}";
        assert_eq!(parse_ttwid(via_proxy).as_deref(), Some("1%7Cproxy-value"));
    }

    fn sample_aweme() -> Value {
        json!({
            "aweme_id": "7707257961332215091",
            "desc": "深度解析周星驰电影《功夫》\n #周星驰",
            "item_title": "深度解析周星驰电影《功夫》",
            "create_time": 1797566400,
            "is_ads": false,
            "author": {
                "uid": "12345", "sec_uid": "MS4wLjABAAAAx", "nickname": "电影君", "unique_id": "dyj",
                "follower_count": 120_000,
                "avatar_thumb": { "url_list": ["https://p3-pc.douyinpic.com/a.jpeg"] }
            },
            "statistics": { "digg_count": 389800, "comment_count": 4355, "collect_count": 25813, "share_count": 16212, "play_count": 0 },
            "video": {
                "duration": 810820, "height": 1080, "width": 1920,
                "cover": { "url_list": ["https://p3-pc-sign.douyinpic.com/c.jpeg"] },
                "play_addr": { "url_list": [
                    "https://v11-web-prime.douyinvod.com/video/x",
                    "https://v26-web-prime.douyinvod.com/video/x",
                    "https://www.douyin.com/aweme/v1/play/?video_id=v0300&line=0&file_id=f&sign=s&is_play_url=1&aid=6383"
                ] },
                "bit_rate": [
                    { "gear_name": "normal_1080_0", "format": "mp4", "bit_rate": 1668677, "play_addr": { "url_list": ["https://v11/a", "https://www.douyin.com/aweme/v1/play/?video_id=v1080"] } },
                    { "gear_name": "normal_1080_0", "format": "dash", "bit_rate": 1613896, "play_addr": { "url_list": ["https://www.douyin.com/aweme/v1/play/dash/?video_id=vdash"] } },
                    { "gear_name": "normal_720_0", "format": "mp4", "bit_rate": 1453279, "play_addr": { "url_list": ["https://www.douyin.com/aweme/v1/play/?video_id=v720"] } }
                ]
            }
        })
    }

    #[test]
    fn aweme_maps_to_feed_item() {
        let it = aweme_to_item(&sample_aweme()).unwrap();
        assert_eq!(it["vid"], "dy:7707257961332215091");
        assert_eq!(it["title"], "深度解析周星驰电影《功夫》 #周星驰");
        assert_eq!(it["channel"], "电影君");
        assert_eq!(it["channel_id"], "MS4wLjABAAAAx");
        assert_eq!(it["dur"], 810);
        assert_eq!(it["views_text"], "39万 赞");
        assert_eq!(it["published_text"], "2026-12-18");
        assert_eq!(it["thumb"], "https://p3-pc-sign.douyinpic.com/c.jpeg");
        assert_eq!(it["live"], false);
        // 广告 / 图文 / 非法 id 过滤
        let mut ad = sample_aweme();
        ad["is_ads"] = json!(true);
        assert!(aweme_to_item(&ad).is_none());
        let mut img = sample_aweme();
        img["images"] = json!([{ "url_list": ["https://x/1.jpeg"] }]);
        assert!(aweme_to_item(&img).is_none());
        let mut bad = sample_aweme();
        bad["aweme_id"] = json!("abc");
        assert!(aweme_to_item(&bad).is_none());
    }

    #[test]
    fn play_url_prefers_aweme_play_endpoint() {
        let a = sample_aweme();
        let u = pick_play_url(&a).unwrap();
        assert!(u.starts_with("https://www.douyin.com/aweme/v1/play/?video_id=v0300"));
        // play_addr 没有 play 端点时，从 bit_rate 最高码率的 mp4 档取（跳过 dash）
        let mut b = sample_aweme();
        b["video"]["play_addr"]["url_list"] = json!(["https://v11-web-prime.douyinvod.com/x"]);
        let u = pick_play_url(&b).unwrap();
        assert_eq!(u, "https://www.douyin.com/aweme/v1/play/?video_id=v1080");
        // 全都没有 play 端点 → 兜底 play_addr 的任意一条
        let mut c = sample_aweme();
        c["video"]["play_addr"]["url_list"] = json!(["https://v11-web-prime.douyinvod.com/x"]);
        c["video"]["bit_rate"] = json!([]);
        let u = pick_play_url(&c).unwrap();
        assert_eq!(u, "https://v11-web-prime.douyinvod.com/x");
        let mut d = sample_aweme();
        d["video"] = json!({});
        assert!(pick_play_url(&d).is_none());
    }

    #[test]
    fn heights_are_parsed_from_gear_names() {
        assert_eq!(heights_of(&sample_aweme()), vec![1080, 720]);
        let mut a = sample_aweme();
        a["video"]["bit_rate"] = json!([]);
        assert_eq!(heights_of(&a), vec![1080]);
    }

    #[test]
    fn trim_aweme_keeps_play_fields_and_cache_roundtrip() {
        let trimmed = trim_aweme(&sample_aweme()).unwrap();
        assert_eq!(trimmed["aweme_id"], "7707257961332215091");
        assert_eq!(trimmed["video"]["bit_rate"].as_array().unwrap().len(), 3);
        let u = pick_play_url(&trimmed).unwrap();
        assert!(u.contains("/aweme/v1/play/?video_id=v0300"));
        // 缓存：内存命中 + 裁剪后可映射回 FeedVideo
        struct Env(std::path::PathBuf);
        impl NetEnv for Env {
            fn data_root(&self) -> &std::path::Path { &self.0 }
            fn net_proxy(&self) -> String { String::new() }
        }
        let root = std::env::temp_dir().join(format!("nemotube-dy-test-{}", std::process::id()));
        std::fs::create_dir_all(&root).unwrap();
        cache_clear();
        let env = Env(root.clone());
        let _ = std::fs::remove_file(root.join(AWEME_CACHE_FILE));
        let id = cache_put(&env, &sample_aweme()).unwrap();
        assert_eq!(id, "7707257961332215091");
        cache_save_disk(&env);
        assert!(root.join(AWEME_CACHE_FILE).exists());
        cache_clear();
        let got = cache_get(&env, &id).expect("disk cache hit");
        assert_eq!(got["author"]["nickname"], "电影君");
        assert!(got["video"]["bit_rate"].as_array().unwrap().len() >= 2);
        assert!(aweme_to_item(&got).is_some());
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn comment_maps_fields_and_pinned() {
        let c = json!({
            "cid": "7707966354415338266",
            "text": "好看\n第二行",
            "create_time": 1794650769,
            "digg_count": 116,
            "stick_position": 2,
            "user": { "uid": "93787715217", "sec_uid": "MS4wLjABAAAAy", "nickname": "观众", "avatar_thumb": { "url_list": ["https://p3-pc.douyinpic.com/av.jpeg"] } },
            "reply_comment": { "cid": "7707966354415338267", "text": "回复内容", "create_time": 1794650800, "digg_count": 3,
                "user": { "uid": "2", "nickname": "作者", "avatar_thumb": { "url_list": [] } } }
        });
        let it = comment_item(&c);
        assert_eq!(it["cid"], "7707966354415338266");
        assert_eq!(it["author"], "观众");
        assert_eq!(it["author_id"], "MS4wLjABAAAAy");
        assert_eq!(it["avatar"], "https://p3-pc.douyinpic.com/av.jpeg");
        assert_eq!(it["text"], "好看\n第二行");
        assert_eq!(it["likes"], 116);
        assert_eq!(it["pinned"], true);
        assert_eq!(it["hearted"], false);
        assert_eq!(it["published_at"], 1794650769);
        let prev = it["replies_preview"].as_array().unwrap();
        assert_eq!(prev.len(), 1);
        assert_eq!(prev[0]["cid"], "7707966354415338267");
        assert_eq!(prev[0]["replies_preview"].as_array().unwrap().len(), 0);
        let c2 = json!({ "cid": "1", "text": "x", "stick_position": 0, "user": { "nickname": "a" } });
        assert_eq!(comment_item(&c2)["pinned"], false);
    }

    #[test]
    fn hot_and_suggest_mapping() {
        let h = hot_item(&json!({ "word": "测试热点", "hot_value": 11401494, "label": 3, "view_count": 69439943, "sentence_id": "2827334" }), 2);
        assert_eq!(h["rank"], 2);
        assert_eq!(h["word"], "测试热点");
        assert_eq!(h["hot_text"], "1140.1万");
        assert_eq!(h["label"], 3);
        assert_eq!(h["hot_value"], 11401494i64);
        let h0 = hot_item(&json!({ "word": "置顶", "hot_value": 0 }), 1);
        assert_eq!(h0["hot_text"], "");
    }

    /// 抖音列表接口的 `has_more` 实测是 JSON Bool（following / watchlater）也可能是数字 —— 两种都要认。
    #[test]
    fn more_flag_accepts_bool_and_number() {
        assert!(more_flag(&json!({ "has_more": true })));
        assert!(!more_flag(&json!({ "has_more": false })));
        assert!(more_flag(&json!({ "has_more": 1 })));
        assert!(!more_flag(&json!({ "has_more": 0 })));
        assert!(more_flag(&json!({ "has_more": "1" })));
        assert!(!more_flag(&json!({})));
        assert_eq!(as_i64_any(Some(&json!(true))), 1);
        assert_eq!(as_i64_any(Some(&json!(false))), 0);
        assert_eq!(as_i64_any(Some(&json!(1797972638459236i64))), 1797972638459236);
    }

    /// 真网冒烟（手动跑：`cargo test --offline -p nemotube --lib domain::douyin::tests::live -- --ignored --nocapture`）。
    #[test]
    #[ignore]
    fn live_douyin_anonymous_endpoints() {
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
        let root = std::env::temp_dir().join(format!("nemotube-dy-live-{}", std::process::id()));
        std::fs::create_dir_all(&root).unwrap();
        cache_clear();
        let env = TestEnv { root: root.clone() };
        let _ = std::fs::remove_file(root.join(AWEME_CACHE_FILE));
        let f = feed(&env, 1).expect("feed");
        let items = f["items"].as_array().unwrap();
        assert!(!items.is_empty(), "feed items");
        let first_vid = items[0]["vid"].as_str().unwrap().to_string();
        let id = aweme_id_of(&first_vid).unwrap().to_string();
        let d = detail(&env, &first_vid).expect("detail");
        assert_eq!(d["source"], "douyin");
        assert!(d["duration"].as_i64().unwrap_or(0) > 0);
        let st = stream_info(&env, &first_vid, 0).expect("stream");
        assert!(st.url.starts_with("http"));
        let c = comments_list(&env, &first_vid, None, None).expect("comments");
        assert!(!c["items"].as_array().unwrap().is_empty());
        assert!(c["total"].as_str().is_some());
        let h = hot(&env).expect("hot");
        assert!(h["items"].as_array().unwrap().len() > 5);
        let s = suggest(&env, "编程").expect("suggest");
        assert!(!s["items"].as_array().unwrap().is_empty());
        let r = related(&env, &first_vid).expect("related");
        assert!(!r["items"].as_array().unwrap().is_empty());
        println!("live dy ok: {id} url={}", &st.url[..st.url.len().min(80)]);
        let _ = std::fs::remove_dir_all(&root);
    }
    /// 真网冒烟（需已登录）：喜欢 / 某用户投稿（取关注列表第一位）。
    /// `NEMO_DATA_ROOT=<数据目录> YT_PROBE_PROXY=http://127.0.0.1:7890 cargo test --offline -p nemotube --lib live_dy_logged_in_likes -- --ignored --nocapture`
    #[test]
    #[ignore]
    fn live_dy_logged_in_likes() {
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
        let root = std::path::PathBuf::from(
            std::env::var("NEMO_DATA_ROOT").expect("set NEMO_DATA_ROOT"),
        );
        let env = TestEnv { root };
        let l0 = likes(&env, 0).expect("likes page 1");
        let n = l0["items"].as_array().map(|a| a.len()).unwrap_or(0);
        assert!(n > 0, "likes page1 items");
        println!("likes: p1={n} has_more={} cursor={}", l0["has_more"], l0["cursor"]);
        if l0["has_more"] == true {
            let l1 = likes(&env, as_i64_any(l0.get("cursor"))).expect("likes page 2");
            assert!(!l1["items"].as_array().unwrap().is_empty(), "likes page2 items");
        }
        let f = following(&env, 0).expect("following");
        let sec = f["items"][0]["id"].as_str().unwrap_or("").to_string();
        assert!(!sec.is_empty());
        let u = user_videos(&env, &sec, 0).expect("user videos");
        let un = u["items"].as_array().map(|a| a.len()).unwrap_or(0);
        println!("user_videos({sec}): p1={un} has_more={} cursor={}", u["has_more"], u["cursor"]);
        assert!(un > 0, "user videos should not be empty for a followed creator");
    }

    /// 真网冒烟（需已登录：`NEMO_DATA_ROOT=<含 douyin-cookies.json 的数据目录> YT_PROBE_PROXY=http://127.0.0.1:7890 cargo test --offline -p nemotube --lib live_dy_logged_in -- --ignored --nocapture`）。
    /// 覆盖：关注（has_more Bool + offset 翻页两页不重复 + total）、收藏（Argus 头 + cursor 游标翻页）、稍后看（items 键 + offset 游标）、历史。
    #[test]
    #[ignore]
    fn live_dy_logged_in_lists() {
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
        let root = std::path::PathBuf::from(
            std::env::var("NEMO_DATA_ROOT").expect("set NEMO_DATA_ROOT to an app data dir with douyin-cookies.json"),
        );
        let env = TestEnv { root };
        let ids = |v: &Value| -> Vec<String> {
            v["items"]
                .as_array()
                .map(|a| {
                    a.iter()
                        .map(|x| {
                            x["vid"]
                                .as_str()
                                .or_else(|| x["id"].as_str())
                                .unwrap_or("")
                                .to_string()
                        })
                        .collect()
                })
                .unwrap_or_default()
        };
        let acc = auth_status(&env);
        assert_eq!(acc["logged_in"], true, "need a logged-in douyin account in NEMO_DATA_ROOT");
        // 关注：两页、不重复、total > 一页
        let f0 = following(&env, 0).expect("following page 1");
        let p0 = ids(&f0);
        assert!(!p0.is_empty(), "following page1 items");
        assert_eq!(f0["has_more"], true, "following has_more (Bool true must parse)");
        let total = as_i64_any(f0.get("total"));
        assert!(total > p0.len() as i64, "following total {total} should exceed one page");
        let off = as_i64_any(f0.get("offset"));
        assert_eq!(off, p0.len() as i64, "following next offset = page size");
        let f1 = following(&env, off).expect("following page 2");
        let p1 = ids(&f1);
        assert!(!p1.is_empty(), "following page2 items");
        assert_ne!(p0[0], p1[0], "following page2 must differ from page1");
        println!("following: p1={} p2={} total={total}", p0.len(), p1.len());
        // 收藏：首页 + cursor 翻页（Argus 头已在 dy_post 内）
        let c0 = collections(&env, 0).expect("collections page 1");
        let col0 = ids(&c0);
        println!("collections: p1={} has_more={} cursor={}", col0.len(), c0["has_more"], c0["cursor"]);
        assert!(!col0.is_empty(), "collections page1 items (needs x-tt-argus + uifid)");
        if c0["has_more"] == true {
            let c1 = collections(&env, as_i64_any(c0.get("cursor"))).expect("collections page 2");
            let col1 = ids(&c1);
            assert!(!col1.is_empty(), "collections page2 items");
            assert_ne!(col0[0], col1[0], "collections page2 must differ from page1");
        }
        // 稍后看：items 键 + 响应 offset 游标
        let w0 = watch_later(&env, 0).expect("watch_later page 1");
        let wl0 = ids(&w0);
        println!("watch_later: p1={} has_more={} offset={}", wl0.len(), w0["has_more"], w0["offset"]);
        assert!(!wl0.is_empty(), "watch_later page1 items (response key is `items`)");
        if w0["has_more"] == true {
            let w1 = watch_later(&env, as_i64_any(w0.get("offset"))).expect("watch_later page 2");
            let wl1 = ids(&w1);
            assert!(!wl1.is_empty(), "watch_later page2 items (offset cursor)");
            assert_ne!(wl0[0], wl1[0], "watch_later page2 must differ from page1");
        }
        // 历史
        let h0 = history(&env, 0).expect("history page 1");
        let hi0 = ids(&h0);
        println!("history: p1={} has_more={} cursor={}", hi0.len(), h0["has_more"], h0["cursor"]);
        assert!(!hi0.is_empty(), "history page1 items");
    }
}
