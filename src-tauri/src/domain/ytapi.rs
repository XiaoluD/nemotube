//! YouTube 账号协议层（TV OAuth 设备码 + InnerTube 账号/订阅读取）—— 零 crate 新增，出网走 `/usr/bin/curl`。
//!
//! 协议对齐 MyDouyin（Apache-2.0，`margbug01/MyDouyin` @`0571090`，`internal/yt/oauth.go` / `client.go`）：
//! - 设备码：`POST https://www.youtube.com/o/oauth2/device/code`（TV 客户端凭据 + Cobalt UA）；
//! - 轮询：`POST https://www.youtube.com/o/oauth2/token`（`grant_type=http://oauth.net/grant_type/device/1.0`）；
//! - 刷新：同端点 `grant_type=refresh_token`；`invalid_grant` = 被撤销；
//! - 账号资料：InnerTube `account/accounts_list`（回落 `account/account_menu`），TVHTML5 context + Bearer；
//! - 订阅频道：InnerTube `browse` `browseId=FEsubscriptions`，读 `tabRenderer`（每个频道一个 tab，
//!   `endpoint.browseEndpoint.params` 的 base64 里带 `UC…`）；有 continuation 就翻页，最多 25 页。
//!
//! ⚠️ 凭据是 YouTube TV 客户端的内置凭据（不是我们的）；哪天被收紧 → 登录回 `NETWORK`，
//! 手动加源 / 播放 / 搜索全部不受影响（D-19 降级路径）。
//! 安全：access/refresh token 不进日志、不进错误 detail；detail 只保留 curl 退出码 / HTTP 状态。

use std::collections::HashSet;
use std::io::Write;
use std::process::{Command, Stdio};
use std::sync::Mutex;
use std::time::Duration;

use serde_json::{json, Value};

use crate::domain::b64;
use crate::error::{codes, AppError};

const CURL: &str = "/usr/bin/curl";
const BASE: &str = "https://www.youtube.com";
pub const TV_CLIENT_ID: &str = "861556708454-d6dlm3lh05idd8npek18k6be8ba3oc68.apps.googleusercontent.com";
pub const TV_CLIENT_SECRET: &str = "SboVhoG9s0rNafixCSGGKXAT";
pub const TV_CLIENT_VERSION: &str = "7.20261125.00.00";
const TV_UA: &str = "Mozilla/5.0 (Cobalt/24.lts.1.1030645-gold) Cobalt/24";
const TV_SCOPE: &str = "http://gdata.youtube.com https://www.googleapis.com/auth/youtube-paid-content";
const CONSENT_COOKIE: &str = "SOCS=CAI";
const DEVICE_MODEL: &str = "ytlr::";
const MAX_SUB_PAGES: usize = 25;

/// TVHTML5 会话里最近一次响应给的 `visitorData`（后续请求带上更稳；空 = 还没拿到）。
static TV_VISITOR: Mutex<Option<String>> = Mutex::new(None);

/// 记下响应里的 visitorData（只在还没拿到时写）。
fn remember_visitor(body: &str) {
    if let Ok(v) = serde_json::from_str::<Value>(body) {
        if let Some(vis) = v.pointer("/responseContext/visitorData").and_then(Value::as_str) {
            if !vis.is_empty() {
                if let Ok(mut g) = TV_VISITOR.lock() {
                    if g.is_none() {
                        *g = Some(vis.to_string());
                    }
                }
            }
        }
    }
}

fn net(detail: impl Into<String>) -> AppError {
    AppError::with_detail(codes::NETWORK, detail)
}

// ---------------------------------------------------------------------------
// curl 子进程（HTTPS 由系统 curl / 系统 TLS 承担；参数一律数组，不拼 shell）
// ---------------------------------------------------------------------------

#[derive(Debug)]
pub struct HttpResp {
    pub status: u16,
    pub body: String,
}

/// 发一次 JSON/表单请求。`proxy` 空 = 直连。非零退出 → `NETWORK`（代理连接类 → `PROXY_UNREACHABLE`）。
pub fn curl_json(
    method: &str,
    url: &str,
    headers: &[(&str, String)],
    body: Option<&str>,
    proxy: &str,
    timeout: Duration,
) -> Result<HttpResp, AppError> {
    let mut cmd = Command::new(CURL);
    cmd.arg("-sS")
        .arg("-X")
        .arg(method)
        .arg("--max-time")
        .arg(timeout.as_secs().max(1).to_string())
        .arg("--connect-timeout")
        .arg("8")
        .arg("-w")
        .arg("\n%{http_code}");
    let p = proxy.trim();
    if !p.is_empty() {
        cmd.arg("--proxy").arg(p);
    }
    for (k, v) in headers {
        cmd.arg("-H").arg(format!("{k}: {v}"));
    }
    if body.is_some() {
        cmd.arg("--data-binary").arg("@-");
    }
    cmd.arg(url)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    let mut child = cmd.spawn().map_err(|e| net(format!("curl spawn failed: {e}")))?;
    if let Some(b) = body {
        if let Some(mut sin) = child.stdin.take() {
            let _ = sin.write_all(b.as_bytes());
        }
    }
    let out = child.wait_with_output().map_err(|e| net(format!("curl wait failed: {e}")))?;
    if !out.status.success() {
        let code = out.status.code().unwrap_or(-1);
        let se = String::from_utf8_lossy(&out.stderr);
        let se = se.trim().chars().take(160).collect::<String>();
        let detail = format!("curl exit {code}: {se}");
        // 5 = 代理 DNS 失败；7 = 连不上（带代理时归 PROXY_UNREACHABLE）
        if (code == 5 || code == 7) && !p.is_empty() {
            return Err(AppError::with_detail(codes::PROXY_UNREACHABLE, detail));
        }
        return Err(net(detail));
    }
    let text = String::from_utf8_lossy(&out.stdout);
    let (body_part, code_part) = text.rsplit_once('\n').unwrap_or(("", text.as_ref()));
    let status: u16 = code_part.trim().parse().unwrap_or(0);
    if status == 0 {
        return Err(net("curl returned no HTTP status"));
    }
    Ok(HttpResp {
        status,
        body: body_part.to_string(),
    })
}

fn parse_json(body: &str, what: &str) -> Result<Value, AppError> {
    serde_json::from_str(body).map_err(|e| net(format!("{what}: invalid json ({e})")))
}

// ---------------------------------------------------------------------------
// 随机 id（/dev/urandom；不引 uuid crate）
// ---------------------------------------------------------------------------

fn random_bytes(n: usize) -> Vec<u8> {
    use std::io::Read;
    let mut buf = vec![0u8; n];
    if let Ok(mut f) = std::fs::File::open("/dev/urandom") {
        if f.read_exact(&mut buf).is_ok() {
            return buf;
        }
    }
    // 兜底：时间 + pid 混合（只在 /dev/urandom 不可用时）
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos() as u64)
        .unwrap_or(0x1234);
    let mut x = nanos ^ ((std::process::id() as u64) << 32);
    for b in buf.iter_mut() {
        x = x.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407);
        *b = (x >> 33) as u8;
    }
    buf
}

pub fn random_uuid_v4() -> String {
    let mut b = random_bytes(16);
    b[6] = (b[6] & 0x0f) | 0x40;
    b[8] = (b[8] & 0x3f) | 0x80;
    format!(
        "{:02x}{:02x}{:02x}{:02x}-{:02x}{:02x}-{:02x}{:02x}-{:02x}{:02x}-{:02x}{:02x}{:02x}{:02x}{:02x}{:02x}",
        b[0], b[1], b[2], b[3], b[4], b[5], b[6], b[7], b[8], b[9], b[10], b[11], b[12], b[13], b[14], b[15]
    )
}

// ---------------------------------------------------------------------------
// 设备码登录（TV OAuth，RFC 8628）
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, PartialEq)]
pub struct DeviceStart {
    pub device_code: String,
    pub user_code: String,
    pub verification_url: String,
    pub expires_in: i64,
    pub interval: i64,
}

/// `POST /o/oauth2/device/code`（请求 + 解析）。
pub fn device_start(proxy: &str, device_id: &str) -> Result<DeviceStart, AppError> {
    let payload = json!({
        "client_id": TV_CLIENT_ID,
        "scope": TV_SCOPE,
        "device_id": device_id,
        "device_model": DEVICE_MODEL,
    })
    .to_string();
    let headers = [
        ("Content-Type", "application/json".to_string()),
        ("User-Agent", TV_UA.to_string()),
    ];
    let r = curl_json(
        "POST",
        &format!("{BASE}/o/oauth2/device/code"),
        &headers,
        Some(&payload),
        proxy,
        Duration::from_secs(10),
    )?;
    if !(200..300).contains(&r.status) {
        return Err(net(format!("oauth device/code HTTP {}", r.status)));
    }
    let v = parse_json(&r.body, "device/code")?;
    parse_device_start(&v).ok_or_else(|| net("oauth device/code: missing device_code / user_code"))
}

/// 纯解析（可单测）：缺省值同 MyDouyin（interval 5、expires_in 1800、google.com/device）。
pub fn parse_device_start(v: &Value) -> Option<DeviceStart> {
    let device_code = v.get("device_code").and_then(Value::as_str)?.trim().to_string();
    let user_code = v.get("user_code").and_then(Value::as_str)?.trim().to_string();
    if device_code.is_empty() || user_code.is_empty() {
        return None;
    }
    let expires_in = v.get("expires_in").and_then(Value::as_i64).filter(|n| *n > 0).unwrap_or(1800);
    let interval = v.get("interval").and_then(Value::as_i64).filter(|n| *n > 0).unwrap_or(5);
    let verification_url = v
        .get("verification_url")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("https://www.google.com/device")
        .to_string();
    Some(DeviceStart {
        device_code,
        user_code,
        verification_url,
        expires_in,
        interval,
    })
}

#[derive(Debug, Clone, PartialEq)]
pub enum PollOutcome {
    Pending,
    SlowDown,
    Expired,
    Denied,
    Success {
        access_token: String,
        refresh_token: String,
        expires_in: i64,
    },
    /// 其它错误（文案已截断，不含 token）。
    Other(String),
}

/// 纯解析（可单测）：`error` 字段优先；无错且有 access_token → 成功。
pub fn parse_poll(v: &Value) -> PollOutcome {
    let err = v.get("error").and_then(Value::as_str).unwrap_or("").trim();
    match err {
        "authorization_pending" => return PollOutcome::Pending,
        "slow_down" => return PollOutcome::SlowDown,
        "expired_token" => return PollOutcome::Expired,
        "access_denied" => return PollOutcome::Denied,
        "" => {}
        other => return PollOutcome::Other(format!("oauth error: {other}")),
    }
    let access_token = v.get("access_token").and_then(Value::as_str).unwrap_or("").trim().to_string();
    if access_token.is_empty() {
        return PollOutcome::Pending;
    }
    let refresh_token = v.get("refresh_token").and_then(Value::as_str).unwrap_or("").trim().to_string();
    let expires_in = v.get("expires_in").and_then(Value::as_i64).filter(|n| *n > 0).unwrap_or(3600);
    PollOutcome::Success {
        access_token,
        refresh_token,
        expires_in,
    }
}

/// `POST /o/oauth2/token`（一轮设备码轮询，不阻塞）。
pub fn device_poll(proxy: &str, device_code: &str) -> Result<PollOutcome, AppError> {
    let payload = json!({
        "client_id": TV_CLIENT_ID,
        "client_secret": TV_CLIENT_SECRET,
        "code": device_code,
        "grant_type": "http://oauth.net/grant_type/device/1.0",
    })
    .to_string();
    let headers = [
        ("Content-Type", "application/json".to_string()),
        ("User-Agent", TV_UA.to_string()),
    ];
    let r = curl_json(
        "POST",
        &format!("{BASE}/o/oauth2/token"),
        &headers,
        Some(&payload),
        proxy,
        Duration::from_secs(10),
    )?;
    // 待授权时 Google 回 200 + error 字段（实测）；异常状态码兜底成 Other
    if r.status >= 500 {
        return Err(net(format!("oauth token HTTP {}", r.status)));
    }
    let v = parse_json(&r.body, "oauth token")?;
    Ok(parse_poll(&v))
}

#[derive(Debug, Clone, PartialEq)]
pub enum RefreshOutcome {
    Ok { access_token: String, expires_in: i64 },
    /// `invalid_grant`：refresh token 已被撤销 → 该清凭据重新登录。
    InvalidGrant,
    Failed(String),
}

/// 纯解析（可单测）。
pub fn parse_refresh(status: u16, v: &Value) -> RefreshOutcome {
    let err = v.get("error").and_then(Value::as_str).unwrap_or("").trim();
    if err == "invalid_grant" || (status == 400 && err == "invalid_grant") {
        return RefreshOutcome::InvalidGrant;
    }
    let access_token = v.get("access_token").and_then(Value::as_str).unwrap_or("").trim().to_string();
    if !access_token.is_empty() {
        let expires_in = v.get("expires_in").and_then(Value::as_i64).filter(|n| *n > 0).unwrap_or(3600);
        return RefreshOutcome::Ok { access_token, expires_in };
    }
    let msg = if err.is_empty() {
        format!("oauth refresh HTTP {status}")
    } else {
        format!("oauth refresh error: {err}")
    };
    RefreshOutcome::Failed(msg)
}

/// `POST /o/oauth2/token`（refresh_token 换新 access token）。
pub fn refresh(proxy: &str, refresh_token: &str) -> Result<RefreshOutcome, AppError> {
    let payload = json!({
        "client_id": TV_CLIENT_ID,
        "client_secret": TV_CLIENT_SECRET,
        "refresh_token": refresh_token,
        "grant_type": "refresh_token",
    })
    .to_string();
    let headers = [
        ("Content-Type", "application/json".to_string()),
        ("User-Agent", TV_UA.to_string()),
    ];
    let r = curl_json(
        "POST",
        &format!("{BASE}/o/oauth2/token"),
        &headers,
        Some(&payload),
        proxy,
        Duration::from_secs(10),
    )?;
    if r.status >= 500 {
        return Err(net(format!("oauth refresh HTTP {}", r.status)));
    }
    let v = parse_json(&r.body, "oauth refresh")?;
    Ok(parse_refresh(r.status, &v))
}

// ---------------------------------------------------------------------------
// InnerTube（TVHTML5 + Bearer）
// ---------------------------------------------------------------------------

fn tv_context() -> Value {
    let vis = TV_VISITOR.lock().ok().and_then(|g| g.clone()).unwrap_or_default();
    let mut client = json!({
        "clientName": "TVHTML5",
        "clientVersion": TV_CLIENT_VERSION,
        "hl": "zh-CN",
        "gl": "US",
    });
    if !vis.is_empty() {
        client["visitorData"] = json!(vis);
    }
    json!({ "client": client })
}

fn innertube_post(proxy: &str, path: &str, access_token: &str, body: &Value, timeout: Duration) -> Result<HttpResp, AppError> {
    let url = format!("{BASE}/youtubei/v1/{}?prettyPrint=false", path.trim_start_matches('/'));
    let headers = [
        ("Content-Type", "application/json".to_string()),
        ("User-Agent", TV_UA.to_string()),
        ("Origin", BASE.to_string()),
        ("Referer", format!("{BASE}/tv")),
        ("Authorization", format!("Bearer {access_token}")),
        ("Cookie", CONSENT_COOKIE.to_string()),
    ];
    let r = curl_json("POST", &url, &headers, Some(&body.to_string()), proxy, timeout)?;
    if (200..300).contains(&r.status) {
        remember_visitor(&r.body);
    }
    Ok(r)
}

/// 带账号的 TVHTML5 InnerTube 调用（`browse` / `next` / `like/like` / `browse/edit_playlist`…）：
/// 返回解析后的 JSON；401/403 → `AUTH_FAILED`，其余非 2xx → `NETWORK`。
pub fn tv_json(
    proxy: &str,
    access_token: &str,
    path: &str,
    body: &Value,
    timeout: Duration,
) -> Result<Value, AppError> {
    let p = path.trim_start_matches('/');
    // 调用方只给业务参数（browseId / continuation / target…）；TVHTML5 的 context 在这里统一补
    let mut payload = body.clone();
    if let Value::Object(m) = &mut payload {
        if !m.contains_key("context") {
            m.insert("context".to_string(), tv_context());
        }
    }
    let r = innertube_post(proxy, p, access_token, &payload, timeout)?;
    if r.status == 401 || r.status == 403 {
        return Err(AppError::with_detail(codes::AUTH_FAILED, format!("{p} HTTP {}", r.status)));
    }
    if !(200..300).contains(&r.status) {
        let snip: String = r.body.chars().take(220).collect();
        return Err(net(format!("{p} HTTP {} body={}", r.status, snip.replace('\n', " "))));
    }
    serde_json::from_str(&r.body).map_err(|e| net(format!("{p}: invalid json ({e})")))
}

/// 取字符串：兼容 `"x"` / `{"simpleText":"x"}` / `{"runs":[{"text":"x"}…]}` / `{"content":"x"}`。
fn text_of(v: &Value) -> Option<String> {
    match v {
        Value::String(s) => {
            let t = s.trim();
            if t.is_empty() {
                None
            } else {
                Some(t.to_string())
            }
        }
        Value::Object(m) => {
            if let Some(s) = m.get("simpleText") {
                return text_of(s);
            }
            if let Some(Value::Array(runs)) = m.get("runs") {
                let joined: String = runs
                    .iter()
                    .filter_map(|r| r.get("text").and_then(Value::as_str))
                    .collect();
                let t = joined.trim();
                if !t.is_empty() {
                    return Some(t.to_string());
                }
            }
            if let Some(s) = m.get("content") {
                return text_of(s);
            }
            None
        }
        _ => None,
    }
}

/// 在对象子树里找第一处 `thumbnails` / `sources` 数组，取最后一个 url（= 最大尺寸）。
fn best_thumbnail(v: &Value) -> Option<String> {
    fn find(node: &Value) -> Option<String> {
        match node {
            Value::Object(m) => {
                for key in ["thumbnails", "sources"] {
                    if let Some(Value::Array(arr)) = m.get(key) {
                        if let Some(u) = arr.iter().rev().find_map(|t| t.get("url").and_then(Value::as_str)) {
                            let u = u.trim();
                            if !u.is_empty() {
                                return Some(if u.starts_with("//") {
                                    format!("https:{u}")
                                } else {
                                    u.to_string()
                                });
                            }
                        }
                    }
                }
                m.values().find_map(find)
            }
            Value::Array(a) => a.iter().find_map(find),
            _ => None,
        }
    }
    find(v)
}

#[derive(Debug, Clone, Default, PartialEq)]
pub struct AccountInfo {
    pub name: String,
    pub handle: String,
    pub avatar: String,
}

/// 纯解析（可单测）：`activeAccountHeaderRenderer` 优先；否则 `isSelected` 的 accountItem；否则第一个。
pub fn parse_account_doc(doc: &Value) -> Option<AccountInfo> {
    fn walk(node: &Value, header: &mut Option<AccountInfo>, selected: &mut Option<AccountInfo>, first: &mut Option<AccountInfo>) {
        match node {
            Value::Object(m) => {
                if let Some(hdr) = m.get("activeAccountHeaderRenderer") {
                    let a = AccountInfo {
                        name: text_of(hdr.get("accountName").unwrap_or(&Value::Null)).unwrap_or_default(),
                        handle: text_of(hdr.get("channelHandle").unwrap_or(&Value::Null)).unwrap_or_default(),
                        avatar: best_thumbnail(hdr).unwrap_or_default(),
                    };
                    if !a.name.is_empty() {
                        *header = Some(a);
                    }
                }
                for key in ["accountItem", "accountItemRenderer"] {
                    if let Some(item) = m.get(key) {
                        let mut c = AccountInfo {
                            name: text_of(item.get("accountName").unwrap_or(&Value::Null)).unwrap_or_default(),
                            handle: text_of(item.get("channelHandle").unwrap_or(&Value::Null)).unwrap_or_default(),
                            avatar: item
                                .get("accountPhoto")
                                .and_then(best_thumbnail)
                                .unwrap_or_default(),
                        };
                        if c.handle.is_empty() {
                            c.handle = text_of(item.get("accountByline").unwrap_or(&Value::Null)).unwrap_or_default();
                        }
                        if !c.name.is_empty() {
                            if first.is_none() {
                                *first = Some(c.clone());
                            }
                            if item.get("isSelected").and_then(Value::as_bool) == Some(true) && selected.is_none() {
                                *selected = Some(c);
                            }
                        }
                    }
                }
                for v in m.values() {
                    walk(v, header, selected, first);
                }
            }
            Value::Array(a) => {
                for v in a {
                    walk(v, header, selected, first);
                }
            }
            _ => {}
        }
    }
    let mut header = None;
    let mut selected = None;
    let mut first = None;
    walk(doc, &mut header, &mut selected, &mut first);
    header.or(selected).or(first)
}

/// 账号资料：`account/accounts_list` → 回落 `account/account_menu`。都拿不到 → `Ok(None)`。
pub fn fetch_account(proxy: &str, access_token: &str) -> Result<Option<AccountInfo>, AppError> {
    let timeout = Duration::from_secs(10);
    for (path, body) in [
        ("account/accounts_list", json!({ "context": tv_context() })),
        (
            "account/account_menu",
            json!({ "context": tv_context(), "deviceTheme": "DEVICE_THEME_SUPPORTED" }),
        ),
    ] {
        let r = innertube_post(proxy, path, access_token, &body, timeout)?;
        if r.status == 401 || r.status == 403 {
            return Err(AppError::with_detail(codes::AUTH_FAILED, format!("{path} HTTP {}", r.status)));
        }
        if !(200..300).contains(&r.status) {
            continue;
        }
        if let Ok(doc) = serde_json::from_str::<Value>(&r.body) {
            if let Some(a) = parse_account_doc(&doc) {
                return Ok(Some(a));
            }
        }
    }
    Ok(None)
}

// ---------------------------------------------------------------------------
// 订阅频道（FEsubscriptions → tabRenderer）
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, PartialEq)]
pub struct SubChannel {
    pub id: String,
    pub name: String,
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

/// 在任意字节里找 `UC` + 22 位 `[A-Za-z0-9_-]`（频道 ID）。
fn find_channel_id_in_bytes(b: &[u8]) -> Option<String> {
    let ok = |c: u8| c.is_ascii_alphanumeric() || c == b'_' || c == b'-';
    if b.len() < 24 {
        return None;
    }
    for i in 0..=b.len() - 24 {
        if b[i] == b'U' && b[i + 1] == b'C' && b[i + 2..i + 24].iter().all(|&c| ok(c)) {
            return Some(String::from_utf8_lossy(&b[i..i + 24]).into_owned());
        }
    }
    None
}

/// `tabRenderer` → 频道（无标题 / params 解不出 `UC…` → `None`，例如「全部」tab）。
fn parse_channel_tab(tab: &Value) -> Option<SubChannel> {
    let name = text_of(tab.get("title").unwrap_or(&Value::Null))?;
    let raw = tab
        .pointer("/endpoint/browseEndpoint/params")
        .and_then(Value::as_str)?
        .trim();
    if raw.is_empty() {
        return None;
    }
    let unescaped = percent_decode(raw);
    let text = String::from_utf8_lossy(&unescaped);
    let cleaned: String = text.chars().filter(|c| !c.is_whitespace()).collect();
    let bytes = b64::decode(&cleaned)?;
    let id = find_channel_id_in_bytes(&bytes)?;
    Some(SubChannel { id, name })
}

/// 纯解析（可单测）：收集本页 `tabRenderer` 频道 + tab 内容之外的 continuation token。
pub fn parse_subs_doc(doc: &Value) -> (Vec<SubChannel>, Vec<String>) {
    fn walk(node: &Value, out: &mut Vec<SubChannel>, conts: &mut Vec<String>) {
        match node {
            Value::Object(m) => {
                if let Some(tab) = m.get("tabRenderer") {
                    if let Some(ch) = parse_channel_tab(tab) {
                        out.push(ch);
                    }
                }
                for (k, v) in m {
                    if k == "tabRenderer" {
                        continue; // tab 内容（视频 feed）里的 continuation 不当作频道分页
                    }
                    if k == "continuationCommand" {
                        if let Some(t) = v.get("token").and_then(Value::as_str) {
                            let t = t.trim();
                            if !t.is_empty() {
                                conts.push(t.to_string());
                            }
                        }
                    }
                    walk(v, out, conts);
                }
            }
            Value::Array(a) => {
                for v in a {
                    walk(v, out, conts);
                }
            }
            _ => {}
        }
    }
    let mut out = Vec::new();
    let mut conts = Vec::new();
    walk(doc, &mut out, &mut conts);
    (out, conts)
}

/// 读订阅频道（最多 `limit` 个；翻页到够数 / 没有新频道 / 无 continuation 为止）。
pub fn fetch_sub_channels(proxy: &str, access_token: &str, limit: usize) -> Result<Vec<SubChannel>, AppError> {
    let limit = limit.max(1);
    let timeout = Duration::from_secs(10);
    let mut out: Vec<SubChannel> = Vec::new();
    let mut seen_ids: HashSet<String> = HashSet::new();
    let mut tried_conts: HashSet<String> = HashSet::new();
    let mut continuation: Option<String> = None;

    for page in 0..MAX_SUB_PAGES {
        let body = match &continuation {
            None => json!({ "context": tv_context(), "browseId": "FEsubscriptions" }),
            Some(c) => json!({ "context": tv_context(), "continuation": c }),
        };
        let r = innertube_post(proxy, "browse", access_token, &body, timeout)?;
        if r.status == 401 || r.status == 403 {
            return Err(AppError::with_detail(codes::AUTH_FAILED, format!("subs HTTP {}", r.status)));
        }
        if !(200..300).contains(&r.status) {
            return Err(net(format!("subs HTTP {}", r.status)));
        }
        let doc = parse_json(&r.body, "subs browse")?;
        let (chans, conts) = parse_subs_doc(&doc);
        for c in chans {
            if seen_ids.insert(c.id.clone()) {
                out.push(c);
                if out.len() >= limit {
                    return Ok(out);
                }
            }
        }
        let next = conts.into_iter().find(|t| tried_conts.insert(t.clone()));
        match next {
            Some(t) if page + 1 < MAX_SUB_PAGES => continuation = Some(t),
            _ => break,
        }
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn device_start_parse_defaults() {
        let v = json!({"device_code":"dc","user_code":"ZXW-JNR-GQSY","expires_in":1800,"interval":5,"verification_url":"https://www.google.com/device"});
        let d = parse_device_start(&v).unwrap();
        assert_eq!(d.user_code, "ZXW-JNR-GQSY");
        assert_eq!(d.interval, 5);
        assert_eq!(d.verification_url, "https://www.google.com/device");
        // 缺省值
        let d2 = parse_device_start(&json!({"device_code":"dc","user_code":"UC"})).unwrap();
        assert_eq!(d2.interval, 5);
        assert_eq!(d2.expires_in, 1800);
        assert_eq!(d2.verification_url, "https://www.google.com/device");
        assert!(parse_device_start(&json!({"user_code":"UC"})).is_none());
        assert!(parse_device_start(&json!({"device_code":"dc","user_code":"  "})).is_none());
    }

    #[test]
    fn poll_states() {
        assert_eq!(parse_poll(&json!({"error":"authorization_pending"})), PollOutcome::Pending);
        assert_eq!(parse_poll(&json!({"error":"slow_down"})), PollOutcome::SlowDown);
        assert_eq!(parse_poll(&json!({"error":"expired_token"})), PollOutcome::Expired);
        assert_eq!(parse_poll(&json!({"error":"access_denied"})), PollOutcome::Denied);
        assert_eq!(parse_poll(&json!({"error":"weird"})), PollOutcome::Other("oauth error: weird".into()));
        assert_eq!(parse_poll(&json!({})), PollOutcome::Pending, "没 error 也没 token = 还在等");
        assert_eq!(
            parse_poll(&json!({"access_token":"at","refresh_token":"rt","expires_in":3599})),
            PollOutcome::Success {
                access_token: "at".into(),
                refresh_token: "rt".into(),
                expires_in: 3599
            }
        );
    }

    #[test]
    fn refresh_states() {
        assert_eq!(
            parse_refresh(400, &json!({"error":"invalid_grant","error_description":"Token has been expired or revoked."})),
            RefreshOutcome::InvalidGrant
        );
        assert_eq!(
            parse_refresh(200, &json!({"access_token":"new","expires_in":3600})),
            RefreshOutcome::Ok { access_token: "new".into(), expires_in: 3600 }
        );
        assert_eq!(parse_refresh(500, &json!({})), RefreshOutcome::Failed("oauth refresh HTTP 500".into()));
        assert_eq!(parse_refresh(400, &json!({"error":"invalid_client"})), RefreshOutcome::Failed("oauth refresh error: invalid_client".into()));
    }

    #[test]
    fn account_doc_parses_header_and_items() {
        let doc = json!({
            "contents": {"tvBrowseRenderer": {"content": {"sectionListRenderer": {"contents": [
                {"accountItemRenderer": {"accountName": {"simpleText": "Other"}, "channelHandle": {"simpleText": "@other"}}},
            ]}}}},
            "header": {"activeAccountHeaderRenderer": {
                "accountName": {"runs": [{"text": "Sean "}, {"text": "Wu"}]},
                "channelHandle": {"simpleText": "@seanwu3543"},
                "accountPhoto": {"thumbnails": [{"url": "//yt3.googleusercontent.com/a=s88", "width": 88}, {"url": "https://yt3.googleusercontent.com/a=s176", "width": 176}]}
            }}
        });
        let a = parse_account_doc(&doc).unwrap();
        assert_eq!(a.name, "Sean Wu");
        assert_eq!(a.handle, "@seanwu3543");
        assert_eq!(a.avatar, "https://yt3.googleusercontent.com/a=s176", "取最大缩略并补 https:");

        // 没有 header 时取 isSelected 的 item
        let doc2 = json!({"a": [
            {"accountItem": {"accountName": {"simpleText": "First"}, "channelHandle": {"simpleText": "@first"}}},
            {"accountItem": {"accountName": {"simpleText": "Picked"}, "channelHandle": {"simpleText": "@picked"}, "isSelected": true}}
        ]});
        let b = parse_account_doc(&doc2).unwrap();
        assert_eq!(b.name, "Picked");
        assert_eq!(b.handle, "@picked");
        assert!(parse_account_doc(&json!({"x": 1})).is_none());
    }

    #[test]
    fn channel_id_from_bytes() {
        // protobuf 片段：字段头 + 0x18 长度 + "UC16niRr50-MSBwiO3YDb3RA" + 无意义尾字节
        let mut raw = vec![0x12, 0x0a, 0x18, 0x00, 0x00];
        raw.extend_from_slice(b"UC16niRr50-MSBwiO3YDb3RA");
        raw.extend_from_slice(&[0xff, 0x01]);
        assert_eq!(find_channel_id_in_bytes(&raw).as_deref(), Some("UC16niRr50-MSBwiO3YDb3RA"));
        // 少一位不匹配；26 位里取前 24 位也对（长度前缀会被跳过）
        assert_eq!(find_channel_id_in_bytes(b"UC123"), None);
    }

    /// params 编码：`\x12\x0a\x18\x40<channelId>` → base64 → 百分号转义（模拟 YouTube 的 `%3D` 结尾）。
    fn fake_params(channel_id: &str) -> String {
        let mut raw = vec![0x12, 0x0a, 0x18, 0x40];
        raw.extend_from_slice(channel_id.as_bytes());
        let enc = b64::encode(&raw);
        enc.replace('=', "%3D")
    }

    #[test]
    fn subs_doc_collects_tabs_and_skips_tab_inner_continuations() {
        let cid_a = "UC16niRr50-MSBwiO3YDb3RA";
        let cid_b = "UCuAXFkgsw1L7xaCfnd5JJOw";
        let inner_cont = json!({"continuationItemRenderer": {"continuationEndpoint": {"continuationCommand": {"token": "VIDEO_FEED_TOKEN"}}}});
        let tab_all = json!({"tabRenderer": {
            "title": "全部",
            "endpoint": {"browseEndpoint": {"browseId": "FEsubscriptions"}},
            "content": {"sectionListRenderer": {"contents": [inner_cont]}}
        }});
        let tab_a = json!({"tabRenderer": {
            "title": "BBC News",
            "endpoint": {"browseEndpoint": {"browseId": "FEsubscriptions", "params": fake_params(cid_a)}},
            "content": {"sectionListRenderer": {"contents": [inner_cont]}}
        }});
        let tab_b = json!({"tabRenderer": {
            "title": "Sean Wu",
            "endpoint": {"browseEndpoint": {"browseId": "FEsubscriptions", "params": fake_params(cid_b)}}
        }});
        let tab_bad = json!({"tabRenderer": {
            "title": "Bad",
            "endpoint": {"browseEndpoint": {"browseId": "FEsubscriptions", "params": "!!!notbase64"}}
        }});
        let doc = json!({
            "contents": {"tvBrowseRenderer": {"content": {"tvSecondaryNavRenderer": {"sections": [{
                "tvSecondaryNavSectionRenderer": {"tabs": [tab_all, tab_a, tab_b, tab_bad]}
            }]}}}}
        });
        let (chans, conts) = parse_subs_doc(&doc);
        let names: Vec<&str> = chans.iter().map(|c| c.name.as_str()).collect();
        assert_eq!(names, vec!["BBC News", "Sean Wu"], "全部 tab 与解不开的 tab 被跳过");
        assert_eq!(chans[0].id, cid_a);
        assert_eq!(chans[1].id, cid_b);
        // tab 内容里的 continuation（VIDEO_FEED_TOKEN）不应被当成频道分页
        assert!(!conts.iter().any(|t| t == "VIDEO_FEED_TOKEN"), "conts={conts:?}");
    }

    #[test]
    fn percent_decode_mixed() {
        assert_eq!(percent_decode("ab%2Fc%3D"), b"ab/c=".to_vec());
        assert_eq!(percent_decode("plain"), b"plain".to_vec());
        assert_eq!(percent_decode("bad%zz"), b"bad%zz".to_vec());
    }

    #[test]
    fn uuid_shape() {
        let u = random_uuid_v4();
        assert_eq!(u.len(), 36);
        assert_eq!(&u[14..15], "4", "version 4");
        assert!(matches!(&u[19..20], "8" | "9" | "a" | "b"), "variant bits");
        assert_ne!(u, random_uuid_v4());
    }

    // ── 以下两条是「真联网」手验（默认 ignored；本机有代理时手动跑）──
    //   cargo test --offline -p nemotube live_ -- --ignored --nocapture
    // 代理取环境变量 YT_PROBE_PROXY（如 http://127.0.0.1:7890），空 = 直连。

    fn live_proxy() -> String {
        std::env::var("YT_PROBE_PROXY").unwrap_or_default()
    }

    #[test]
    #[ignore = "live network"]
    fn live_device_start_returns_code() {
        let proxy = live_proxy();
        let d = device_start(&proxy, &random_uuid_v4()).expect("device_start");
        println!("user_code={} verification_url={} expires_in={} interval={}", d.user_code, d.verification_url, d.expires_in, d.interval);
        assert!(d.user_code.chars().filter(|c| *c != '-').count() >= 8);
        assert!(d.verification_url.starts_with("https://"));
        assert!(d.interval >= 1);
        // 一轮轮询应为 pending（没人去浏览器授权）
        let p = device_poll(&proxy, &d.device_code).expect("device_poll");
        println!("poll={p:?}");
        assert_eq!(p, PollOutcome::Pending);
    }
}
