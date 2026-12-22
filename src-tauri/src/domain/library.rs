//! 订阅库（`docs/DATA-MODEL.md` §3）：`yt_add_source` / `yt_refresh_source` / `yt_remove_source` /
//! `yt_rename_source` / `yt_list_videos`，以及起播置已读（`mark_played`）与时长回填（`backfill_duration`）。
//!
//! - 拉清单：`yt-dlp -J --flat-playlist -- <url>`，硬超时 60s（大频道 JSON 可达数 MB，20s 时会误杀）；
//!   非缺失类失败自动重试 1 次（并发下 YouTube 偶发 HTTP 400）；单源条目截断 ≤200；失败不动旧库；
//! - 源 id = `src_` + 26 位 ULID（Crockford base32：48 位毫秒时间戳 + 80 位随机，不引 crate）；
//! - diff 合并规则见 `merge_entries`（与 DATA-MODEL §3 表逐行对应）；
//! - `yt_list_videos` 纯本地 0 网络。

use std::collections::{BTreeMap, HashSet};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use serde_json::{json, Value};

use crate::bridge::EV_SOURCE_UPDATED;
use crate::domain::{page_bounds, probe, settings, sysproxy, url as urlmod, ytdlp};
use crate::error::{codes, AppError};
use crate::model::{Library, Source, Video};
use crate::state::{lock, Core};
use crate::store;

pub const SOURCES_LIMIT: usize = 200;
pub const VIDEOS_LIMIT: usize = 20000;
pub const SOURCE_ENTRIES_LIMIT: usize = 200;
pub const TITLE_MAX_CHARS: usize = 180;
pub const NAME_MAX_CHARS: usize = 80;
pub const FETCH_TIMEOUT: Duration = Duration::from_secs(60);

// ---------------------------------------------------------------------------
// 源 id：src_ + 26 位 ULID（自写，不引 crate）
// ---------------------------------------------------------------------------

const CROCKFORD: &[u8; 32] = b"0123456789ABCDEFGHJKMNPQRSTVWXYZ";

fn splitmix64(state: &mut u64) -> u64 {
    *state = state.wrapping_add(0x9E37_79B9_7F4A_7C15);
    let mut z = *state;
    z = (z ^ (z >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
    z = (z ^ (z >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
    z ^ (z >> 31)
}

/// 80 位随机：优先 `/dev/urandom`；失败退化为时间戳 + pid + 计数器的 splitmix64。
fn random_10_bytes() -> [u8; 10] {
    let mut out = [0u8; 10];
    if let Ok(mut f) = std::fs::File::open("/dev/urandom") {
        use std::io::Read;
        if f.read_exact(&mut out).is_ok() {
            return out;
        }
    }
    static CTR: AtomicU64 = AtomicU64::new(0);
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos() as u64)
        .unwrap_or(0x1234_5678);
    let mut seed = nanos
        ^ ((std::process::id() as u64) << 32)
        ^ CTR.fetch_add(1, Ordering::Relaxed).wrapping_mul(0x9E37_79B9_7F4A_7C15);
    for chunk in out.chunks_mut(8) {
        let v = splitmix64(&mut seed).to_be_bytes();
        chunk.copy_from_slice(&v[..chunk.len()]);
    }
    out
}

/// 生成 `src_<26 位 ULID>`（Crockford base32：48 位 ms 时间戳 + 80 位随机 = 128 位 → 26 字符）。
pub fn new_source_id() -> String {
    let ms = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
        & ((1u64 << 48) - 1);
    let rnd = random_10_bytes();
    let mut buf = [0u8; 16];
    buf[6..].copy_from_slice(&rnd);
    let v: u128 = ((ms as u128) << 80) | u128::from_be_bytes(buf);
    let mut out = [0u8; 26];
    let mut x = v;
    for i in (0..26).rev() {
        out[i] = CROCKFORD[(x & 0x1F) as usize];
        x >>= 5;
    }
    format!("src_{}", String::from_utf8_lossy(&out))
}

// ---------------------------------------------------------------------------
// 清单条目解析（yt-dlp -J 输出）
// ---------------------------------------------------------------------------

/// 清单里的一条视频（已清洗）。
#[derive(Debug, Clone, PartialEq)]
pub struct Entry {
    pub vid: String,
    pub title: String,
    pub channel: String,
    pub dur: i64,
    pub published: i64,
    pub live: bool,
    pub view_count: Option<i64>,
    pub index: i64,
}

pub fn truncate_chars(s: &str, max: usize) -> String {
    if max == 0 {
        return String::new();
    }
    if s.chars().count() <= max {
        s.to_string()
    } else {
        s.chars().take(max).collect()
    }
}

fn as_int_loose(v: &Value) -> Option<i64> {
    if let Some(i) = v.as_i64() {
        return Some(i);
    }
    v.as_f64().filter(|f| f.is_finite()).map(|f| f as i64)
}

fn entry_str<'a>(e: &'a Value, key: &str) -> Option<&'a str> {
    e.get(key)
        .and_then(|v| v.as_str())
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
}

fn parse_one_entry(e: &Value, source_name: &str, kind: &str, index: i64) -> Option<Entry> {
    let id = entry_str(e, "id")?;
    if !urlmod::is_vid(id) {
        return None;
    }
    let title = entry_str(e, "title").unwrap_or("");
    let channel = entry_str(e, "channel")
        .or_else(|| entry_str(e, "uploader"))
        .or_else(|| entry_str(e, "playlist_uploader"))
        .unwrap_or(source_name);
    let dur = e.get("duration").and_then(as_int_loose).unwrap_or(0).max(0);
    let published = e
        .get("timestamp")
        .and_then(as_int_loose)
        .or_else(|| e.get("release_timestamp").and_then(as_int_loose))
        .unwrap_or(0)
        .max(0);
    let live = matches!(
        entry_str(e, "live_status"),
        Some("is_live") | Some("is_upcoming") | Some("was_live")
    );
    let view_count = e.get("view_count").and_then(as_int_loose).filter(|n| *n >= 0);
    Some(Entry {
        vid: id.to_string(),
        title: truncate_chars(title, TITLE_MAX_CHARS),
        channel: truncate_chars(channel, TITLE_MAX_CHARS),
        dur,
        published,
        live,
        view_count,
        index: if kind == "playlist" { index } else { 0 },
    })
}

/// 从 yt-dlp `-J` 输出抽条目：`entries[]`（频道 / 播放列表）；恰好单视频结果（无 `entries`）时取自身。
/// 截断 ≤ [`SOURCE_ENTRIES_LIMIT`]。
pub fn parse_entries(info: &Value, source_name: &str, kind: &str) -> Vec<Entry> {
    let mut out: Vec<Entry> = Vec::new();
    match info.get("entries").and_then(|v| v.as_array()) {
        Some(arr) => {
            for e in arr {
                if out.len() >= SOURCE_ENTRIES_LIMIT {
                    break;
                }
                let idx = out.len() as i64;
                if let Some(en) = parse_one_entry(e, source_name, kind, idx) {
                    out.push(en);
                }
            }
        }
        None => {
            if let Some(en) = parse_one_entry(info, source_name, kind, 0) {
                out.push(en);
            }
        }
    }
    out
}

fn fallback_source_name(canonical: &str) -> String {
    let p = urlmod::parse_url(canonical);
    match p.kind {
        "channel" => p.id.unwrap_or_else(|| "channel".to_string()),
        "playlist" => "playlist".to_string(),
        _ => "YouTube".to_string(),
    }
}

/// 调 yt-dlp 拉清单 → `(条目, 源名)`。失败回错误码（`YTDLP_MISSING` / `NETWORK` / `YTDLP_FAIL_*`）。
fn fetch_entries(core: &Core, kind: &str, canonical: &str) -> Result<(Vec<Entry>, String), AppError> {
    let s = core.settings_snapshot();
    // 设置优先，空则回落 macOS 系统代理（否则本机网络下 yt-dlp 会一直挂到 20s 超时）
    let proxy = sysproxy::effective_proxy(&settings::tube_str(&s, "proxy"));
    let ytdlp_path = settings::tube_str(&s, "ytdlp_path");
    let Some(bin) = probe::find_ytdlp(&ytdlp_path) else {
        logline!("[yt] err code={} detail=yt-dlp not found", codes::YTDLP_MISSING);
        return Err(AppError::with_detail(codes::YTDLP_MISSING, "yt-dlp not found"));
    };
    logline!("[yt] fetch source kind={kind} url={canonical}");
    // 并发抓多个频道时 YouTube 偶发 400 / 瞬时失败：非「yt-dlp 缺失」类错误重试一次
    let info = match ytdlp::info_json(&bin, canonical, &proxy, FETCH_TIMEOUT) {
        Ok(v) => v,
        Err(e) if e.code != codes::YTDLP_MISSING => {
            logline!(
                "[yt] retry source url={canonical} after code={} detail={}",
                e.code,
                e.detail.as_deref().unwrap_or("")
            );
            std::thread::sleep(Duration::from_millis(1500));
            ytdlp::info_json(&bin, canonical, &proxy, FETCH_TIMEOUT)?
        }
        Err(e) => return Err(e),
    };
    let source_name = info
        .get("title")
        .and_then(|v| v.as_str())
        .or_else(|| info.get("channel").and_then(|v| v.as_str()))
        .or_else(|| info.get("uploader").and_then(|v| v.as_str()))
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| fallback_source_name(canonical));
    let entries = parse_entries(&info, &source_name, kind);
    Ok((entries, source_name))
}

// ---------------------------------------------------------------------------
// diff 合并（DATA-MODEL §3 唯一算法）
// ---------------------------------------------------------------------------

fn evict_one_gone(lib: &mut Library) {
    let victim = lib
        .videos
        .values()
        .filter(|v| v.gone)
        .min_by(|a, b| a.published.cmp(&b.published).then_with(|| a.vid.cmp(&b.vid)))
        .map(|v| v.vid.clone());
    if let Some(id) = victim {
        lib.videos.remove(&id);
        logline!("[yt] limit videos<={} evict gone vid={}", VIDEOS_LIMIT, id);
    }
}

/// 把 `entries` 合并进 `lib`（源 `source`）。返回新增的 vid 数。
///
/// | 情况 | 动作 |
/// |---|---|
/// | 新 `vid` | 插入：`unread = (kind != "playlist")`、`gone=false`；总 videos 满 20000 先丢最老 gone，再无位只更新不新增 |
/// | 已有 `vid` | 只更新 `title` / `view_count` / `dur`（清单有值时）；**不动 `unread`**（`src` 也不动：跨源去重留先入的）；`gone=false` |
/// | 清单里消失且 `src == source.id` | 只标 `gone=true`，不删 |
pub fn merge_entries(lib: &mut Library, source: &Source, entries: &[Entry]) -> usize {
    let mut present: HashSet<&str> = HashSet::with_capacity(entries.len());
    let mut added = 0usize;

    for e in entries {
        present.insert(e.vid.as_str());
        if let Some(existing) = lib.videos.get_mut(&e.vid) {
            if !e.title.is_empty() {
                existing.title = e.title.clone();
            }
            if let Some(vc) = e.view_count {
                existing.view_count = Some(vc);
            }
            // thumb：M1 不下载封面（清单里的远端 thumb URL 不落盘，DATA-MODEL 只存本地相对路径）→ 不动
            if e.dur > 0 {
                existing.dur = e.dur;
            }
            existing.gone = false;
        } else {
            if lib.videos.len() >= VIDEOS_LIMIT {
                evict_one_gone(lib);
            }
            if lib.videos.len() >= VIDEOS_LIMIT {
                logline!("[yt] limit videos<={}", VIDEOS_LIMIT);
                continue;
            }
            let mut v = Video::from_entry(&e.vid, &source.id, &source.kind);
            v.title = e.title.clone();
            v.channel = if e.channel.is_empty() {
                source.name.clone()
            } else {
                e.channel.clone()
            };
            v.dur = e.dur;
            v.published = e.published;
            v.live = e.live;
            v.index = e.index;
            v.view_count = e.view_count;
            v.thumb = None;
            v.gone = false;
            lib.videos.insert(e.vid.clone(), v);
            added += 1;
        }
    }

    // 清单里消失的 vid（且 src 属于本次刷新源）→ 只标 gone=true，不删
    for v in lib.videos.values_mut() {
        if v.src == source.id && !present.contains(v.vid.as_str()) && !v.gone {
            v.gone = true;
        }
    }
    added
}

// ---------------------------------------------------------------------------
// 命令实现
// ---------------------------------------------------------------------------

/// `yt_add_source{url}` → `{source, added}`；emit `yt-source-updated{source, new_count}`。
pub fn add_source(core: &Core, url_text: &str) -> Result<Value, AppError> {
    let (kind, canonical) = urlmod::parse_source(url_text)?;

    // 预检：已存在（按规范化 url 去重）→ 走同一刷新合并路径（幂等，不建重复源）
    {
        let lib = lock(&core.library);
        if let Some(existing) = lib.find_source_by_url(&canonical) {
            let id = existing.id.clone();
            drop(lib);
            let out = refresh_source(core, &id)?;
            let source = out.get("source").cloned().unwrap_or(Value::Null);
            let added = out.get("new_count").cloned().unwrap_or(json!(0));
            return Ok(json!({ "source": source, "added": added }));
        }
        if lib.sources.len() >= SOURCES_LIMIT {
            let detail = format!("limit: sources<={SOURCES_LIMIT}");
            logline!("[yt] err code={} detail={}", codes::YTDLP_FAIL_UNKNOWN, detail);
            return Err(AppError::with_detail(codes::YTDLP_FAIL_UNKNOWN, detail));
        }
    }

    let (entries, source_name) = fetch_entries(core, kind, &canonical)?;
    if entries.is_empty() {
        let detail = "yt-dlp returned 0 entries for this source";
        logline!("[yt] err code={} detail={}", codes::YTDLP_FAIL_UNKNOWN, detail);
        return Err(AppError::with_detail(codes::YTDLP_FAIL_UNKNOWN, detail));
    }

    let now = store::now_secs();
    let mut guard = lock(&core.library);
    let mut next = guard.clone();

    // 二次检查（fetch 期间可能有并发 add）
    if let Some(existing) = next.find_source_by_url(&canonical).cloned() {
        let added = merge_entries(&mut next, &existing, &entries);
        if let Some(s) = next.sources.iter_mut().find(|s| s.id == existing.id) {
            s.last_refresh = Some(now);
            s.last_error = None;
        }
        next.updated_at = now;
        store::save_library(&core.data_root, &next)?;
        let src_out = next.find_source(&existing.id).cloned().unwrap_or(existing);
        *guard = next;
        drop(guard);
        core.emit(EV_SOURCE_UPDATED, json!({ "source": src_out, "new_count": added }));
        return Ok(json!({ "source": src_out, "added": added }));
    }
    if next.sources.len() >= SOURCES_LIMIT {
        let detail = format!("limit: sources<={SOURCES_LIMIT}");
        return Err(AppError::with_detail(codes::YTDLP_FAIL_UNKNOWN, detail));
    }

    let source = Source {
        id: new_source_id(),
        kind: kind.to_string(),
        url: canonical,
        name: truncate_chars(source_name.trim(), NAME_MAX_CHARS),
        avatar: None,
        added_at: now,
        last_refresh: Some(now),
        last_error: None,
        extra: Default::default(),
    };
    let added = merge_entries(&mut next, &source, &entries);
    next.sources.push(source.clone());
    next.updated_at = now;
    store::save_library(&core.data_root, &next)?;
    *guard = next;
    drop(guard);

    logline!(
        "[yt] source added id={} kind={} entries={} added={}",
        source.id,
        source.kind,
        entries.len(),
        added
    );
    core.emit(EV_SOURCE_UPDATED, json!({ "source": source, "new_count": added }));
    Ok(json!({ "source": source, "added": added }))
}

/// 账号导入专用：**不跑 yt-dlp**，只把频道登记成源（去重 + 源数上限），视频交给后台刷新拉。
/// 返回 `Ok(Some(source))` = 新建；`Ok(None)` = 已存在（按规范化 url）或已到 200 上限（计入 skipped）。
pub fn add_source_stub(core: &Core, kind: &str, url: &str, name: &str) -> Result<Option<Source>, AppError> {
    let kind = if kind == "playlist" { "playlist" } else { "channel" };
    let url = url.trim();
    if url.is_empty() {
        return Ok(None);
    }
    let mut guard = lock(&core.library);
    let mut next = guard.clone();
    if next.find_source_by_url(url).is_some() {
        return Ok(None);
    }
    if next.sources.len() >= SOURCES_LIMIT {
        return Ok(None);
    }
    let now = store::now_secs();
    let nm = if name.trim().is_empty() {
        url.to_string()
    } else {
        truncate_chars(name.trim(), NAME_MAX_CHARS)
    };
    let source = Source {
        id: new_source_id(),
        kind: kind.to_string(),
        url: url.to_string(),
        name: nm,
        avatar: None,
        added_at: now,
        // 还没拉过清单：等后台刷新成功后再写 last_refresh（失败时 last_error 记码）
        last_refresh: None,
        last_error: None,
        extra: Default::default(),
    };
    next.sources.push(source.clone());
    next.updated_at = now;
    store::save_library(&core.data_root, &next)?;
    *guard = next;
    drop(guard);
    logline!("[yt] source stub added id={} kind={} url={}", source.id, source.kind, source.url);
    core.emit(EV_SOURCE_UPDATED, json!({ "source": source, "new_count": 0 }));
    Ok(Some(source))
}

/// 后台 3 并发刷新一组源（`import_subs` 用）：每个源完成 / 失败都 emit `yt-source-updated`
/// （成功走 `refresh_source` 内部 emit；失败补一条 `yt-source-updated` 带 `last_error`，让前端收口）。
pub fn spawn_refresh_sources(core: &std::sync::Arc<Core>, ids: Vec<String>) {
    use std::sync::{Arc, Mutex};
    if ids.is_empty() {
        return;
    }
    let queue = Arc::new(Mutex::new(ids));
    for _ in 0..3 {
        let core = Arc::clone(core);
        let queue = Arc::clone(&queue);
        std::thread::spawn(move || loop {
            let id = {
                let mut q = queue.lock().unwrap_or_else(|e| e.into_inner());
                q.pop()
            };
            let Some(id) = id else { break };
            match refresh_source(&core, &id) {
                Ok(v) => logline!(
                    "[yt] auto-refresh source={} new={}",
                    id,
                    v.get("new_count").and_then(|x| x.as_i64()).unwrap_or(0)
                ),
                Err(e) => {
                    logline!("[yt] auto-refresh source={} failed code={}", id, e.code);
                    // 失败也让前端收口（refresh_source 失败分支不 emit）：把带 last_error 的源推出去
                    let src = { lock(&core.library).find_source(&id).cloned() };
                    if let Some(src) = src {
                        core.emit(EV_SOURCE_UPDATED, json!({ "source": src, "new_count": 0 }));
                    }
                }
            }
        });
    }
}

/// `yt_refresh_source{id}` → `{source, new_count}`；失败回码、旧数据保留、`last_error` 写错误码。
pub fn refresh_source(core: &Core, id: &str) -> Result<Value, AppError> {
    let id = id.trim();
    let Some(src) = ({ lock(&core.library).find_source(id).cloned() }) else {
        return Err(AppError::with_detail(
            codes::YTDLP_FAIL_UNKNOWN,
            format!("unknown source: {id}"),
        ));
    };

    let fetched = match fetch_entries(core, &src.kind, &src.url) {
        Ok((entries, _name)) if entries.is_empty() => Err(AppError::with_detail(
            codes::YTDLP_FAIL_UNKNOWN,
            "yt-dlp returned 0 entries",
        )),
        Ok((entries, name)) => Ok((entries, name)),
        Err(e) => Err(e),
    };

    let now = store::now_secs();
    match fetched {
        Err(e) => {
            logline!(
                "[yt] err code={} detail={} refresh failed source={}",
                e.code,
                e.detail.as_deref().unwrap_or(""),
                id
            );
            // 失败：旧数据保留；只把错误码写进 last_error（写盘失败不覆盖原错误）
            let mut guard = lock(&core.library);
            let mut next = guard.clone();
            if let Some(s) = next.sources.iter_mut().find(|s| s.id == id) {
                s.last_error = Some(e.code.to_string());
            }
            if store::save_library(&core.data_root, &next).is_ok() {
                *guard = next;
            }
            Err(e)
        }
        Ok((entries, name)) => {
            let mut guard = lock(&core.library);
            let mut next = guard.clone();
            let Some(pos) = next.sources.iter().position(|s| s.id == id) else {
                return Err(AppError::with_detail(
                    codes::YTDLP_FAIL_UNKNOWN,
                    format!("source removed: {id}"),
                ));
            };
            // 用户改过名（非空）就不覆盖；空名才用清单里的标题
            if next.sources[pos].name.trim().is_empty() && !name.trim().is_empty() {
                next.sources[pos].name = truncate_chars(name.trim(), NAME_MAX_CHARS);
            }
            let source = next.sources[pos].clone();
            let new_count = merge_entries(&mut next, &source, &entries);
            let updated = {
                let s = &mut next.sources[pos];
                s.last_refresh = Some(now);
                s.last_error = None;
                s.clone()
            };
            next.updated_at = now;
            store::save_library(&core.data_root, &next)?;
            *guard = next;
            drop(guard);

            logline!(
                "[yt] source refreshed id={} entries={} new={}",
                id,
                entries.len(),
                new_count
            );
            core.emit(EV_SOURCE_UPDATED, json!({ "source": updated, "new_count": new_count }));
            Ok(json!({ "source": updated, "new_count": new_count }))
        }
    }
}

/// `yt_remove_source{id}` → `{}`：删源 + 该源 videos；`history.json` / `favorites.json` 一字节不动。
pub fn remove_source(core: &Core, id: &str) -> Result<Value, AppError> {
    let id = id.trim();
    let mut guard = lock(&core.library);
    let mut next = guard.clone();
    let before_sources = next.sources.len();
    next.sources.retain(|s| s.id != id);
    let victims: Vec<String> = next
        .videos
        .values()
        .filter(|v| v.src == id)
        .map(|v| v.vid.clone())
        .collect();
    let removed_videos = victims.len();
    for vid in victims {
        next.videos.remove(&vid);
    }
    if next.sources.len() != before_sources || removed_videos > 0 {
        next.updated_at = store::now_secs();
        store::save_library(&core.data_root, &next)?;
        *guard = next;
    }
    drop(guard);
    logline!("[yt] source removed id={} videos={}", id, removed_videos);
    Ok(json!({}))
}

/// `yt_rename_source{id, name}` → `{source}`：`name` trim 后 ≤80 字符；空串 → `URL_INVALID`。
pub fn rename_source(core: &Core, id: &str, name: &str) -> Result<Value, AppError> {
    let id = id.trim();
    let trimmed = name.trim();
    if trimmed.is_empty() {
        return Err(AppError::with_detail(codes::URL_INVALID, "name is empty"));
    }
    let new_name = truncate_chars(trimmed, NAME_MAX_CHARS);

    let mut guard = lock(&core.library);
    let mut next = guard.clone();
    let Some(s) = next.sources.iter_mut().find(|s| s.id == id) else {
        return Err(AppError::with_detail(
            codes::YTDLP_FAIL_UNKNOWN,
            format!("unknown source: {id}"),
        ));
    };
    s.name = new_name;
    let source = s.clone();
    next.updated_at = store::now_secs();
    store::save_library(&core.data_root, &next)?;
    *guard = next;
    drop(guard);
    Ok(json!({ "source": source }))
}

/// `yt_list_videos`（纯本地，0 网络）：
/// - `inbox`：**所有源的非 gone 视频**（可按 `src` 收窄），`pub` desc；`filter:"unread"` 只留未读（只对 inbox 生效）；
/// - `channel`：`src` 源的非 gone 视频，`pub` desc；
/// - `playlist`：`src` 源的非 gone 视频，`index` asc；
/// - `all`：全部视频（含 gone），`pub` desc；
/// - `query`：标题 / 频道子串（不区分大小写）；`offset` 默认 0；`limit` 默认 50、≤200。
pub fn list_videos(
    core: &Core,
    view: &str,
    src: Option<&str>,
    query: Option<&str>,
    filter: Option<&str>,
    offset: i64,
    limit: i64,
) -> Value {
    let lib = lock(&core.library);
    let view = view.trim();
    let src = src.map(|s| s.trim()).filter(|s| !s.is_empty());
    let needle = query
        .map(|q| q.trim().to_lowercase())
        .filter(|q| !q.is_empty());
    let unread_only = view == "inbox" && filter.map(|f| f.trim()) == Some("unread");

    let mut items: Vec<&Video> = lib
        .videos
        .values()
        .filter(|v| {
            let view_ok = match view {
                "all" => true,
                _ => !v.gone,
            };
            if !view_ok {
                return false;
            }
            if let Some(s) = src {
                if v.src != s {
                    return false;
                }
            }
            if unread_only && !v.unread {
                return false;
            }
            if let Some(q) = &needle {
                let hit = v.title.to_lowercase().contains(q.as_str())
                    || v.channel.to_lowercase().contains(q.as_str());
                if !hit {
                    return false;
                }
            }
            true
        })
        .collect();

    match view {
        "playlist" => items.sort_by(|a, b| {
            a.index
                .cmp(&b.index)
                .then_with(|| b.published.cmp(&a.published))
                .then_with(|| a.vid.cmp(&b.vid))
        }),
        _ => items.sort_by(|a, b| b.published.cmp(&a.published).then_with(|| a.vid.cmp(&b.vid))),
    }

    let total = items.len();
    let (off, lim) = page_bounds(offset, limit, 50, 200);
    let page: Vec<Video> = items.into_iter().skip(off).take(lim).cloned().collect();
    json!({ "total": total, "items": page })
}

/// 起播成功（`kernel:first-frame`）：`unread=false`；`dur > 0` 且不同 → 回填。有变化才写盘。
pub fn mark_played(core: &Core, vid: &str, dur: i64) {
    {
        let lib = lock(&core.library);
        let Some(v) = lib.videos.get(vid) else {
            return;
        };
        if !v.unread && !(dur > 0 && v.dur != dur) {
            return;
        }
    }
    let mut guard = lock(&core.library);
    let mut next = guard.clone();
    let Some(v) = next.videos.get_mut(vid) else {
        return;
    };
    let mut changed = false;
    if v.unread {
        v.unread = false;
        changed = true;
    }
    if dur > 0 && v.dur != dur {
        v.dur = dur;
        changed = true;
    }
    if !changed {
        return;
    }
    next.updated_at = store::now_secs();
    match store::save_library(&core.data_root, &next) {
        Ok(()) => *guard = next,
        Err(e) => logline!("[yt] err code={} detail=mark_played save failed", e.code),
    }
}

/// `kernel:loaded.duration` 回填 `library.videos[vid].dur`（>0 且不同才写盘）。
pub fn backfill_duration(core: &Core, vid: &str, duration: f64) {
    if !duration.is_finite() || duration <= 0.0 {
        return;
    }
    let d = duration.floor() as i64;
    if d <= 0 {
        return;
    }
    {
        let lib = lock(&core.library);
        match lib.videos.get(vid) {
            Some(v) if v.dur != d => {}
            _ => return,
        }
    }
    let mut guard = lock(&core.library);
    let mut next = guard.clone();
    let Some(v) = next.videos.get_mut(vid) else {
        return;
    };
    if v.dur == d {
        return;
    }
    v.dur = d;
    next.updated_at = store::now_secs();
    match store::save_library(&core.data_root, &next) {
        Ok(()) => *guard = next,
        Err(e) => logline!("[yt] err code={} detail=backfill_duration save failed", e.code),
    }
}

/// library 里的视频（history / favorites 关联用；调用方自己持锁时直接用 `lib.videos.get`）。
#[allow(dead_code)]
pub fn snapshot_videos(core: &Core) -> BTreeMap<String, Video> {
    lock(&core.library).videos.clone()
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn entry(vid: &str, title: &str, dur: i64, published: i64) -> Entry {
        Entry {
            vid: vid.to_string(),
            title: title.to_string(),
            channel: "Chan".to_string(),
            dur,
            published,
            live: false,
            view_count: None,
            index: 0,
        }
    }

    fn source(id: &str, kind: &str) -> Source {
        Source {
            id: id.to_string(),
            kind: kind.to_string(),
            url: "https://www.youtube.com/@x".to_string(),
            name: "Chan".to_string(),
            ..Default::default()
        }
    }

    #[test]
    fn source_id_is_src_plus_26_ulid() {
        let a = new_source_id();
        let b = new_source_id();
        assert!(a.starts_with("src_"), "{a}");
        assert_eq!(a.len(), 4 + 26, "{a}");
        assert!(a[4..].bytes().all(|c| CROCKFORD.contains(&c)), "crockford alphabet only: {a}");
        assert!(CROCKFORD.contains(&a.as_bytes()[4]), "first char ≤ 7 (2-bit timestamp overflow)");
        assert!(a.as_bytes()[4] <= b'7', "ulid first char must be <= '7': {a}");
        assert_ne!(a, b, "random part must differ");
    }

    #[test]
    fn parse_entries_extracts_and_truncates() {
        let long_title = "标".repeat(300);
        let info = json!({
            "title": "Veritasium",
            "entries": [
                {"id": "dQw4w9WgXcQ", "title": long_title, "duration": 756.4, "view_count": 81000, "timestamp": 1734400000},
                {"id": "bad", "title": "skip me"},
                {"id": "abcdefghijk", "title": "Second", "uploader": "Uploader", "duration": 10, "live_status": "is_live"},
                "garbage",
                {"id": "zzzzzzzzzzz", "title": "Third", "duration": null, "view_count": null}
            ]
        });
        let entries = parse_entries(&info, "Veritasium", "channel");
        assert_eq!(entries.len(), 3);
        assert_eq!(entries[0].vid, "dQw4w9WgXcQ");
        assert_eq!(entries[0].title.chars().count(), TITLE_MAX_CHARS);
        assert_eq!(entries[0].dur, 756);
        assert_eq!(entries[0].published, 1734400000);
        assert_eq!(entries[0].view_count, Some(81000));
        assert_eq!(entries[0].channel, "Veritasium");
        assert_eq!(entries[0].index, 0, "channel 源 index 恒 0");
        assert_eq!(entries[0].title, "标".repeat(TITLE_MAX_CHARS), "180 字符截断（按 char）");
        assert_eq!(entries[1].index, 0, "channel 源 index 恒 0");
        assert!(entries[1].live);
        assert_eq!(entries[1].channel, "Uploader");
        assert_eq!(entries[2].view_count, None);
        assert_eq!(entries[2].dur, 0);
    }

    #[test]
    fn parse_entries_playlist_index_and_cap() {
        let many: Vec<Value> = (0..250)
            .map(|i| {
                let id = format!("vid{:08}", i); // 11 chars
                json!({"id": id, "title": format!("t{i}")})
            })
            .collect();
        let info = json!({"title": "PL", "entries": many});
        let entries = parse_entries(&info, "PL", "playlist");
        assert_eq!(entries.len(), SOURCE_ENTRIES_LIMIT);
        assert_eq!(entries[0].index, 0);
        assert_eq!(entries[199].index, 199, "playlist index 按原始顺序保留；超 200 条截断");
        // 单视频结果（无 entries）
        let single = json!({"id": "dQw4w9WgXcQ", "title": "Solo"});
        let e = parse_entries(&single, "x", "channel");
        assert_eq!(e.len(), 1);
        assert_eq!(e[0].vid, "dQw4w9WgXcQ");
        // 空
        assert!(parse_entries(&json!({"title": "Empty", "entries": []}), "x", "channel").is_empty());
    }

    #[test]
    fn merge_new_entries_and_unread_semantics() {
        let mut lib = Library::default();
        let ch = source("src_A", "channel");
        let pl = source("src_P", "playlist");

        let added = merge_entries(&mut lib, &ch, &[entry("aaaaaaaaaaa", "One", 100, 10), entry("bbbbbbbbbbb", "Two", 200, 20)]);
        assert_eq!(added, 2);
        assert!(lib.videos["aaaaaaaaaaa"].unread, "channel 新条目 unread=true");
        assert_eq!(lib.videos["aaaaaaaaaaa"].src, "src_A");
        assert!(!lib.videos["aaaaaaaaaaa"].gone);

        // playlist 新条目 unread=false
        let added = merge_entries(&mut lib, &pl, &[entry("ccccccccccc", "PL one", 5, 5)]);
        assert_eq!(added, 1);
        assert!(!lib.videos["ccccccccccc"].unread, "playlist 源恒不未读");

        // 已有 vid：用户已读 + 清单里标题变了 → 只更新 title/view_count/dur，不动 unread
        lib.videos.get_mut("aaaaaaaaaaa").unwrap().unread = false;
        let mut e = entry("aaaaaaaaaaa", "One (retitled)", 111, 10);
        e.view_count = Some(42);
        let added = merge_entries(&mut lib, &ch, &[e]);
        assert_eq!(added, 0);
        let v = &lib.videos["aaaaaaaaaaa"];
        assert_eq!(v.title, "One (retitled)");
        assert_eq!(v.dur, 111);
        assert_eq!(v.view_count, Some(42));
        assert!(!v.unread, "已有 vid 不动 unread");
        // 清单里消失的 bbbbbbbbbbb（属于 src_A）→ gone=true 不删
        assert!(lib.videos["bbbbbbbbbbb"].gone);
        assert_eq!(lib.videos.len(), 3);
        // 再次出现 → gone=false
        let added = merge_entries(&mut lib, &ch, &[entry("aaaaaaaaaaa", "One", 111, 10), entry("bbbbbbbbbbb", "Two", 200, 20)]);
        assert_eq!(added, 0);
        assert!(!lib.videos["bbbbbbbbbbb"].gone);
    }

    #[test]
    fn merge_keeps_first_source_on_cross_source_duplicate() {
        let mut lib = Library::default();
        let a = source("src_A", "channel");
        let b = source("src_B", "channel");
        merge_entries(&mut lib, &a, &[entry("dQw4w9WgXcQ", "Orig", 10, 1)]);
        let added = merge_entries(&mut lib, &b, &[entry("dQw4w9WgXcQ", "Same vid in B", 10, 1)]);
        assert_eq!(added, 0);
        assert_eq!(lib.videos["dQw4w9WgXcQ"].src, "src_A", "跨源去重：留先入的 src");
        // B 的清单里没有新条目也不能把 A 的条目标 gone（src 不属于 B）
        assert!(!lib.videos["dQw4w9WgXcQ"].gone);
    }

    #[test]
    fn merge_evicts_gone_when_full() {
        let mut lib = Library::default();
        let a = source("src_A", "channel");
        for i in 0..VIDEOS_LIMIT {
            let vid = format!("v{:010}", i);
            let mut v = Video::from_entry(&vid, "src_A", "channel");
            v.published = i as i64;
            v.gone = i < 3; // 最老的 3 条 gone
            lib.videos.insert(vid, v);
        }
        assert_eq!(lib.videos.len(), VIDEOS_LIMIT);
        let added = merge_entries(&mut lib, &a, &[entry("newnewnewne", "New", 1, 99999)]);
        assert_eq!(added, 1);
        assert_eq!(lib.videos.len(), VIDEOS_LIMIT);
        assert!(!lib.videos.contains_key("v0000000000"), "最老的 gone 被丢");
        assert!(lib.videos.contains_key("newnewnewne"));
    }

    #[test]
    fn merge_skips_new_when_full_of_live_videos() {
        let mut lib = Library::default();
        let a = source("src_A", "channel");
        for i in 0..VIDEOS_LIMIT {
            let vid = format!("v{:010}", i);
            // 别的源的条目：不会被本次 diff 标 gone
            lib.videos.insert(vid, Video::from_entry(&format!("v{:010}", i), "src_OTHER", "channel"));
        }
        let added = merge_entries(&mut lib, &a, &[entry("newnewnewne", "New", 1, 99999)]);
        assert_eq!(added, 0, "满且无 gone 可丢 → 不新增");
        assert_eq!(lib.videos.len(), VIDEOS_LIMIT);
        assert!(!lib.videos.contains_key("newnewnewne"));
        assert!(lib.videos.values().all(|v| !v.gone), "别的源条目不被误标 gone");
    }
}
