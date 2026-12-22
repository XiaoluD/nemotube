//! 搜索 / 字幕（IPC.md #17 #18）：
//! - `yt_search{q}`：`yt-dlp "ytsearch20:<q>" --flat-playlist -J`（单 arg、不拼 shell），硬超时 8s → `NETWORK`；不落盘；
//! - `yt_fetch_subs{vid}`：`--write-auto-subs --skip-download --sub-format vtt --sub-langs …`，硬超时 20s；vtt → 纯文本。

use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use serde_json::{json, Value};

use crate::domain::library::truncate_chars;
use crate::domain::{probe, settings, sysproxy, url as urlmod, ytdlp};
use crate::error::{codes, AppError};
use crate::model::Video;
use crate::state::Core;
use crate::store;

pub const SEARCH_TIMEOUT: Duration = Duration::from_secs(8);
pub const SEARCH_LIMIT: usize = 20;
pub const SUBS_TIMEOUT: Duration = Duration::from_secs(20);
pub const SUBS_LANGS_DEFAULT: &str = "zh-Hans,zh,en";

fn as_int_loose(v: &Value) -> Option<i64> {
    v.as_i64().or_else(|| v.as_f64().filter(|f| f.is_finite()).map(|f| f as i64))
}

/// `yt_search{q}` → `{items: Video[]}`（≤20，不落盘）。
pub fn search(core: &Core, q: &str) -> Result<Value, AppError> {
    let q = q.trim();
    if q.is_empty() {
        return Ok(json!({ "items": [] }));
    }
    let s = core.settings_snapshot();
    let proxy = sysproxy::effective_proxy(&settings::tube_str(&s, "proxy"));
    let ytdlp_path = settings::tube_str(&s, "ytdlp_path");
    let Some(bin) = probe::find_ytdlp(&ytdlp_path) else {
        logline!("[yt] err code={} detail=yt-dlp not found (search)", codes::YTDLP_MISSING);
        return Err(AppError::with_detail(codes::YTDLP_MISSING, "yt-dlp not found"));
    };

    // `ytsearch20:<q>` 作为**单个 arg** 传给 Command（经 `--` 分隔，不拼 shell）
    let target = format!("ytsearch{SEARCH_LIMIT}:{q}");
    logline!("[yt] search start timeout={}s", SEARCH_TIMEOUT.as_secs());
    let info = ytdlp::info_json(&bin, &target, &proxy, SEARCH_TIMEOUT)?;

    let empty: Vec<Value> = Vec::new();
    let entries = info.get("entries").and_then(|v| v.as_array()).unwrap_or(&empty);
    let mut items: Vec<Video> = Vec::new();
    for e in entries {
        if items.len() >= SEARCH_LIMIT {
            break;
        }
        let Some(id) = e.get("id").and_then(|v| v.as_str()) else {
            continue;
        };
        if !urlmod::is_vid(id) {
            continue;
        }
        let title = e.get("title").and_then(|v| v.as_str()).unwrap_or("").trim();
        let channel = e
            .get("channel")
            .or_else(|| e.get("uploader"))
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .trim();
        let dur = e.get("duration").and_then(as_int_loose).unwrap_or(0).max(0);
        let published = e
            .get("timestamp")
            .and_then(as_int_loose)
            .or_else(|| e.get("release_timestamp").and_then(as_int_loose))
            .unwrap_or(0)
            .max(0);
        let view_count = e.get("view_count").and_then(as_int_loose).filter(|n| *n >= 0);
        let live = matches!(
            e.get("live_status").and_then(|v| v.as_str()),
            Some("is_live") | Some("is_upcoming")
        );
        items.push(Video {
            vid: id.to_string(),
            src: String::new(),
            title: truncate_chars(title, 180),
            channel: truncate_chars(channel, 180),
            dur,
            published,
            thumb: None,
            live,
            index: items.len() as i64,
            view_count,
            // 搜索结果不是库内条目：不计未读、不算 gone
            unread: false,
            gone: false,
            extra: Default::default(),
        });
    }
    logline!("[yt] search done items={}", items.len());
    Ok(json!({ "items": items }))
}

/// 把 WebVTT 字幕转成纯文本：去头部（`WEBVTT` / `Kind:` / `Language:` / `NOTE`）、去时间轴行、去 cue 序号、
/// 去内联标签（`<c>` / `<00:00:01.500>` 等）、解常见实体、相邻重复行去重（自动字幕滚动重复）。
pub fn vtt_to_text(vtt: &str) -> String {
    let mut out: Vec<String> = Vec::new();
    let mut in_note = false;
    for raw in vtt.lines() {
        let line = raw.trim();
        if line.is_empty() {
            in_note = false;
            continue;
        }
        if line.starts_with("WEBVTT") || line.starts_with("Kind:") || line.starts_with("Language:") {
            continue;
        }
        if line.starts_with("NOTE") {
            in_note = true;
            continue;
        }
        if in_note {
            continue;
        }
        if line.contains("-->") {
            continue;
        }
        if line.bytes().all(|b| b.is_ascii_digit()) {
            continue; // cue 序号
        }
        let text = strip_tags(line);
        let text = text.trim();
        if text.is_empty() {
            continue;
        }
        if out.last().map(|l| l == text).unwrap_or(false) {
            continue; // 滚动字幕相邻重复
        }
        out.push(text.to_string());
    }
    out.join("\n")
}

fn strip_tags(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut in_tag = false;
    for c in s.chars() {
        match c {
            '<' => in_tag = true,
            '>' => in_tag = false,
            _ if !in_tag => out.push(c),
            _ => {}
        }
    }
    out.replace("&amp;", "&")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&nbsp;", " ")
        .replace("&#39;", "'")
        .replace("&quot;", "\"")
}

/// 在字幕目录里挑文件：`<vid>.<lang>.vtt`；按 `sub_lang` 偏好顺序取第一个命中的，否则任取一个。
fn pick_vtt(dir: &std::path::Path, vid: &str, sub_lang: &str) -> Option<(String, std::path::PathBuf)> {
    let mut found: Vec<(String, std::path::PathBuf)> = Vec::new();
    let entries = std::fs::read_dir(dir).ok()?;
    let prefix = format!("{vid}.");
    for ent in entries.flatten() {
        let path = ent.path();
        let name = ent.file_name().to_string_lossy().to_string();
        if !name.ends_with(".vtt") {
            continue;
        }
        let Some(lang) = name
            .strip_prefix(&prefix)
            .and_then(|s| s.strip_suffix(".vtt"))
        else {
            continue; // 不是 <vid>.<lang>.vtt（如其他视频/缩略图）→ 跳过
        };
        found.push((lang.to_string(), path));
    }
    if found.is_empty() {
        return None;
    }
    for want in sub_lang.split(',') {
        let want = want.trim();
        if want.is_empty() {
            continue;
        }
        if let Some(hit) = found.iter().find(|(lang, _)| lang == want) {
            return Some(hit.clone());
        }
    }
    found.sort_by(|a, b| a.0.cmp(&b.0));
    found.into_iter().next()
}

/// `yt_fetch_subs` 的临时目录：`<data_root>/cache/subs/<pid>-<nonce>/`。
///
/// P1-9：不再用 `env::temp_dir()`（世界可写目录、符号链接竞态）—— 放 data_root 下的受控目录，
/// 路径经 `store::safe_join`（只允许相对路径、拒 `..` / 绝对路径 / NUL）。
fn subs_dir(data_root: &Path, pid: u32, nonce: u128) -> Option<PathBuf> {
    store::safe_join(data_root, &format!("cache/subs/{pid}-{nonce}"))
}

/// `yt_fetch_subs{vid}` → `{text, lang}`。
pub fn fetch_subs(core: &Core, vid: &str) -> Result<Value, AppError> {
    let vid = vid.trim();
    if !urlmod::is_vid(vid) {
        return Err(AppError::with_detail(codes::URL_INVALID, "vid must be 11 chars [A-Za-z0-9_-]"));
    }
    let s = core.settings_snapshot();
    let proxy = sysproxy::effective_proxy(&settings::tube_str(&s, "proxy"));
    let ytdlp_path = settings::tube_str(&s, "ytdlp_path");
    let sub_lang = {
        let v = settings::tube_str(&s, "sub_lang");
        if v.trim().is_empty() {
            SUBS_LANGS_DEFAULT.to_string()
        } else {
            v
        }
    };
    let Some(bin) = probe::find_ytdlp(&ytdlp_path) else {
        return Err(AppError::with_detail(codes::YTDLP_MISSING, "yt-dlp not found"));
    };

    // 临时目录：<data_root>/cache/subs/<pid>-<nanos>/（受控目录，用完删；见 `subs_dir`）
    let nonce = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let dir = subs_dir(&core.data_root, std::process::id(), nonce).ok_or_else(|| {
        AppError::with_detail(codes::YTDLP_FAIL_UNKNOWN, "subs temp dir: invalid data_root")
    })?;
    std::fs::create_dir_all(&dir)
        .map_err(|e| AppError::with_detail(codes::YTDLP_FAIL_UNKNOWN, format!("subs temp dir: {e}")))?;

    let mut args: Vec<String> = vec![
        "--write-auto-subs".to_string(),
        "--skip-download".to_string(),
        "--sub-format".to_string(),
        "vtt".to_string(),
        "--sub-langs".to_string(),
        sub_lang.clone(),
        "--no-warnings".to_string(),
        "--ignore-config".to_string(),
    ];
    args.extend(ytdlp::proxy_args(&proxy));
    args.push("-o".to_string());
    args.push(dir.join("%(id)s.%(ext)s").to_string_lossy().to_string());
    args.push("--".to_string());
    args.push(format!("https://www.youtube.com/watch?v={vid}"));

    logline!("[yt] fetch_subs vid={} lang={} timeout={}s", vid, sub_lang, SUBS_TIMEOUT.as_secs());
    let run = ytdlp::run_with_timeout(&bin, &args, SUBS_TIMEOUT);
    let result = (|| -> Result<Value, AppError> {
        match &run {
            Err(ytdlp::RunError::Timeout) => {
                return Err(AppError::with_detail(
                    codes::NETWORK,
                    format!("yt-dlp timed out after {}s (subs)", SUBS_TIMEOUT.as_secs()),
                ));
            }
            Err(ytdlp::RunError::Spawn(e)) => {
                return Err(AppError::with_detail(codes::YTDLP_MISSING, format!("yt-dlp spawn failed: {e}")));
            }
            Ok(_) => {}
        }
        // 不论退出码，先看有没有落下来的 .vtt（部分视频只出了一部分语言也会退出 0/1）
        if let Some((lang, path)) = pick_vtt(&dir, vid, &sub_lang) {
            let raw = std::fs::read_to_string(&path)
                .map_err(|e| AppError::with_detail(codes::YTDLP_FAIL_UNKNOWN, format!("read subs: {e}")))?;
            let text = vtt_to_text(&raw);
            if !text.trim().is_empty() {
                return Ok(json!({ "text": text, "lang": lang }));
            }
        }
        // 没有字幕文件：按 stderr 分类
        if let Ok(out) = &run {
            if !out.ok() {
                let stderr = out.stderr_str();
                let code = ytdlp::classify_stderr(&stderr, !proxy.trim().is_empty());
                let detail = crate::error::sanitize_detail(&stderr, 300);
                logline!("[yt] err code={} detail={:?}", code, detail);
                return Err(AppError::with_detail(
                    code,
                    if detail.is_empty() { format!("yt-dlp exited with code {}", out.code) } else { detail },
                ));
            }
        }
        let detail = format!("no subtitles found for {vid} (langs={sub_lang})");
        logline!("[yt] err code={} detail={}", codes::YTDLP_FAIL_UNKNOWN, detail);
        Err(AppError::with_detail(codes::YTDLP_FAIL_UNKNOWN, detail))
    })();

    let _ = std::fs::remove_dir_all(&dir);
    result
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn vtt_strips_timeline_tags_and_duplicates() {
        let vtt = "WEBVTT\nKind: captions\nLanguage: en\n\nNOTE comment line\n\n\
1\n00:00:00.000 --> 00:00:02.000 align:start position:0%\nHello <00:00:00.500><c>world</c>\n\n\
00:00:02.000 --> 00:00:03.000\nHello world\n\n\
2\n00:00:03.000 --> 00:00:05.000\nA &amp; B\nsecond line\n";
        let text = vtt_to_text(vtt);
        assert_eq!(text, "Hello world\nA & B\nsecond line");
        assert!(!text.contains("-->"));
        assert!(!text.contains("WEBVTT"));
        assert!(!text.contains("<c>"));
    }

    #[test]
    fn vtt_empty_or_garbage_is_empty() {
        assert_eq!(vtt_to_text(""), "");
        assert_eq!(vtt_to_text("WEBVTT\n\n"), "");
    }

    #[test]
    fn pick_vtt_prefers_sub_lang_order() {
        let dir = std::env::temp_dir().join(format!("nemotube-subs-pick-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let vid = "dQw4w9WgXcQ";
        std::fs::write(dir.join(format!("{vid}.en.vtt")), "WEBVTT").unwrap();
        std::fs::write(dir.join(format!("{vid}.zh-Hans.vtt")), "WEBVTT").unwrap();
        std::fs::write(dir.join(format!("{vid}.zh.vtt")), "WEBVTT").unwrap();
        std::fs::write(dir.join("other.en.vtt"), "WEBVTT").unwrap();

        let (lang, _) = pick_vtt(&dir, vid, "zh-Hans,zh,en").unwrap();
        assert_eq!(lang, "zh-Hans");
        let (lang, _) = pick_vtt(&dir, vid, "ja,en").unwrap();
        assert_eq!(lang, "en");
        let (lang, _) = pick_vtt(&dir, vid, "ja,ko").unwrap();
        assert_eq!(lang, "en", "偏好都没命中 → 任取（字典序）");
        assert!(pick_vtt(&dir, "zzzzzzzzzzz", "en").is_none());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn subs_dir_lives_under_data_root() {
        // P1-9：字幕临时目录必须在 data_root 下（不再用 env::temp_dir()）
        let root = Path::new("/tmp/nemotube-data-root-test");
        let d = subs_dir(root, 42, 1234).unwrap();
        assert_eq!(d, root.join("cache").join("subs").join("42-1234"));
        assert!(d.starts_with(root));
        // safe_join 拒绝绝对路径 / `..`：pid/nonce 拼出的相对串恒合法（这里只锁语义）
        assert!(store::safe_join(root, "/etc/passwd").is_none());
        assert!(store::safe_join(root, "cache/../../etc/passwd").is_none());
    }
}
