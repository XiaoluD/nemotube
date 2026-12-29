//! 下载（IPC v1.9 · `yt_download_start` / `yt_download_list`）。
//!
//! - 落盘目录：`<data_root>/downloads/`（自动创建；文件名 = 标题 + `[id]`，非法字符替换为 `_`）；
//! - 后台线程跑子进程，任务表在进程内（`TASKS`，最多保留 50 条）；前端每 1.5s 轮询 `yt_download_list` 看进度；
//! - 引擎：
//!   · YouTube / B 站 → `yt-dlp`（`-f bv*[height<=1080]+ba/b`，`--merge-output-format mp4`）：
//!     B 站带登录 Cookie + Referer（实测 yt-dlp 可直接解析 BV 号）；
//!   · 抖音 → `curl` 直下播放直链（yt-dlp 的 Douyin 提取器需要"新鲜 Cookie"，实测 403；播放直链已在
//!     `douyin::stream_info` 里取到，带 UA / Referer / Cookie / 代理用 `curl -L` 写文件）。
//! - 并发上限 2（超过 → `YTDLP_FAIL_UNKNOWN` + detail "too many downloads"）；进度从子进程输出解析（不分大小写）。
//! - 安全：Cookie 只作为子进程参数传入，**不进日志、不进任务表、不进错误 detail**。

use std::io::{BufRead, BufReader, Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Mutex, OnceLock};

use serde_json::{json, Value};

use crate::domain::{bili, douyin, plat_auth, probe, settings};
use crate::domain::ytdlp::classify_stderr;
use crate::error::{codes, sanitize_detail, AppError};
use crate::state::Core;

/// 任务表（按开始时间顺序；`list` 返回时最新的在前）。
static TASKS: OnceLock<Mutex<Vec<Task>>> = OnceLock::new();
static SEQ: AtomicU64 = AtomicU64::new(1);

const MAX_TASKS: usize = 50;
const MAX_RUNNING: usize = 2;

#[derive(Clone)]
struct Task {
    id: String,
    vid: String,
    platform: String,
    title: String,
    /// running / done / error
    status: String,
    /// 0–100；-1 = 未知（未拿到总大小）
    percent: i32,
    speed: String,
    file: String,
    error_code: String,
    error: String,
}

fn tasks() -> &'static Mutex<Vec<Task>> {
    TASKS.get_or_init(|| Mutex::new(Vec::new()))
}

fn lock_tasks() -> std::sync::MutexGuard<'static, Vec<Task>> {
    tasks().lock().unwrap_or_else(|e| e.into_inner())
}

fn task_json(t: &Task) -> Value {
    json!({
        "id": t.id,
        "vid": t.vid,
        "platform": t.platform,
        "title": t.title,
        "status": t.status,
        "percent": t.percent,
        "speed": t.speed,
        "file": t.file,
        "error": if t.error_code.is_empty() { Value::Null } else { json!({ "code": t.error_code, "detail": t.error }) },
    })
}

fn update<F: FnOnce(&mut Task)>(id: &str, f: F) {
    let mut g = lock_tasks();
    if let Some(t) = g.iter_mut().find(|t| t.id == id) {
        f(t);
    }
}

/// 下载落盘目录 `<data_root>/downloads/`。
pub fn downloads_dir(core: &Core) -> PathBuf {
    core.data_root.join("downloads")
}

/// `yt_download_list{}` → `{ dir, items: [{id, vid, platform, title, status, percent, speed, file, error}] }`
pub fn list(core: &Core) -> Value {
    let items: Vec<Value> = lock_tasks().iter().rev().map(task_json).collect();
    json!({ "dir": downloads_dir(core).to_string_lossy().to_string(), "items": items })
}

fn platform_of(vid: &str) -> &'static str {
    if vid.starts_with("bili:") {
        "bili"
    } else if vid.starts_with("dy:") {
        "douyin"
    } else {
        "youtube"
    }
}

/// 文件名安全化：保留中英文 / 数字 / 常见符号，路径分隔符与控制符替换为 `_`；最多 60 字符。
fn safe_name(s: &str) -> String {
    let cleaned: String = s
        .chars()
        .map(|c| match c {
            '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|' | '\n' | '\r' | '\t' => '_',
            c if c.is_control() => '_',
            c => c,
        })
        .collect();
    let t = cleaned.trim().trim_matches('.').trim();
    let short: String = t.chars().take(60).collect();
    if short.trim().is_empty() {
        "video".to_string()
    } else {
        short.trim().to_string()
    }
}

/// `yt_download_start{vid, platform?}` → `{id, status:"running", title, platform, dir}`
pub fn start(core: &Core, vid: &str, platform: Option<&str>) -> Result<Value, AppError> {
    let v = vid.trim();
    if v.is_empty() {
        return Err(AppError::with_detail(codes::URL_INVALID, "vid is empty"));
    }
    let plat = platform
        .map(|s| s.trim().to_ascii_lowercase())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| platform_of(v).to_string());
    if plat != "youtube" && plat != "bili" && plat != "douyin" {
        return Err(AppError::with_detail(codes::URL_INVALID, "platform must be youtube / bili / douyin"));
    }

    // 同一 vid 正在下载 → 复用该任务（不重复起进程）
    if let Some(t) = lock_tasks().iter().find(|t| t.vid == v && t.status == "running") {
        return Ok(json!({ "id": t.id, "status": t.status, "title": t.title, "platform": t.platform, "dir": downloads_dir(core).to_string_lossy() }));
    }
    if lock_tasks().iter().filter(|t| t.status == "running").count() >= MAX_RUNNING {
        return Err(AppError::with_detail(codes::YTDLP_FAIL_UNKNOWN, "too many downloads in progress"));
    }

    let dir = downloads_dir(core);
    std::fs::create_dir_all(&dir)
        .map_err(|e| AppError::with_detail(codes::YTDLP_FAIL_UNKNOWN, format!("create download dir failed: {e}")))?;

    let snap = core.settings_snapshot();
    let proxy = crate::domain::effective_proxy(core);
    let proxy_set = !proxy.trim().is_empty();

    let seq = SEQ.fetch_add(1, Ordering::SeqCst);
    let id = format!("dl-{}-{seq}", std::process::id());

    // 各平台准备：目标 URL / 标题 / 额外头（Cookie 只在子进程参数里）
    let (url, title, headers): (String, String, Vec<(String, String)>) = match plat.as_str() {
        "bili" => {
            let bvid = bili::bvid_of(v)
                .or_else(|| bili::bvid_any(v))
                .ok_or_else(|| AppError::with_detail(codes::URL_INVALID, "bvid is required"))?
                .to_string();
            let title = bili::view_data(core, &bvid)
                .ok()
                .map(|d| d.get("title").and_then(Value::as_str).unwrap_or("").trim().to_string())
                .filter(|s| !s.is_empty())
                .unwrap_or_else(|| bvid.clone());
            let mut h: Vec<(String, String)> = Vec::new();
            h.push(("Referer".into(), "https://www.bilibili.com/".into()));
            if let Some(ck) = plat_auth::cookie_header(core, plat_auth::BILI_FILE) {
                h.push(("Cookie".into(), ck));
            }
            (format!("https://www.bilibili.com/video/{bvid}"), title, h)
        }
        "douyin" => {
            let st = douyin::stream_info(core, v, 0)?;
            let mut h: Vec<(String, String)> = Vec::new();
            h.push(("User-Agent".into(), douyin::UA.to_string()));
            h.push(("Referer".into(), "https://www.douyin.com/".into()));
            if let Some(ck) = plat_auth::cookie_header(core, plat_auth::DY_FILE) {
                h.push(("Cookie".into(), ck));
            }
            (st.url, st.title, h)
        }
        _ => (format!("https://www.youtube.com/watch?v={v}"), format!("youtube-{v}"), Vec::new()),
    };

    let base = format!("{} [{}]", safe_name(&title), safe_name(v.trim_start_matches("bili:").trim_start_matches("dy:")));
    let task = Task {
        id: id.clone(),
        vid: v.to_string(),
        platform: plat.clone(),
        title: title.clone(),
        status: "running".into(),
        percent: 0,
        speed: String::new(),
        file: String::new(),
        error_code: String::new(),
        error: String::new(),
    };
    {
        let mut g = lock_tasks();
        g.push(task);
        if g.len() > MAX_TASKS {
            // 只裁剪已结束的最旧任务（保留所有 running）
            let mut excess = g.len() - MAX_TASKS;
            g.retain(|t| {
                if excess > 0 && t.status != "running" {
                    excess -= 1;
                    false
                } else {
                    true
                }
            });
        }
    }

    let tid = id.clone();
    let dir2 = dir.clone();
    let base2 = base.clone();
    let plat2 = plat.clone();
    let spawn = std::thread::Builder::new().name("yt-download".into()).spawn(move || {
        if plat2 == "douyin" {
            run_curl_download(tid, &url, &headers, &dir2, &base2, &proxy);
        } else {
            run_ytdlp_download(tid, &url, &headers, &dir2, &base2, &proxy, proxy_set, &snap);
        }
    });
    if let Err(e) = spawn {
        update(&id, |t| {
            t.status = "error".into();
            t.error_code = codes::YTDLP_FAIL_UNKNOWN.into();
            t.error = sanitize_detail(&format!("spawn download thread failed: {e}"), 200);
        });
        return Err(AppError::with_detail(codes::YTDLP_FAIL_UNKNOWN, "spawn download thread failed"));
    }

    Ok(json!({ "id": id, "status": "running", "title": title, "platform": plat, "dir": dir.to_string_lossy() }))
}

/// 解析 `--progress-template "download:NTDL <pct>% <speed>"` 输出行。
fn parse_progress_line(line: &str) -> Option<(i32, String)> {
    let rest = line.trim().strip_prefix("NTDL ")?;
    let mut parts = rest.split_whitespace();
    let p = parts.next()?;
    let pct_s = p.trim_end_matches('%').trim();
    let pct = pct_s.parse::<f64>().ok()?;
    let speed = parts.collect::<Vec<_>>().join(" ");
    Some((pct.floor().clamp(0.0, 100.0) as i32, speed))
}

/// 找到目录下以 `base` 开头的成品文件（yt-dlp 会加扩展名）。
fn find_output(dir: &Path, base: &str) -> Option<PathBuf> {
    let rd = std::fs::read_dir(dir).ok()?;
    let mut best: Option<PathBuf> = None;
    for e in rd.flatten() {
        let name = e.file_name().to_string_lossy().to_string();
        if name.starts_with(base) && !name.ends_with(".part") && !name.ends_with(".ytdl") {
            best = Some(e.path());
        }
    }
    best
}

/// yt-dlp 下载（YouTube / B 站）。
#[allow(clippy::too_many_arguments)]
fn run_ytdlp_download(
    id: String,
    url: &str,
    headers: &[(String, String)],
    dir: &Path,
    base: &str,
    proxy: &str,
    proxy_set: bool,
    snap: &Value,
) {
    let Some(ytdlp) = probe::find_ytdlp(&settings::tube_str(snap, "ytdlp_path")) else {
        update(&id, |t| {
            t.status = "error".into();
            t.error_code = codes::YTDLP_MISSING.into();
            t.error = "yt-dlp not found".into();
        });
        return;
    };
    let mut args: Vec<String> = vec![
        "--no-playlist".into(),
        "--newline".into(),
        "--no-warnings".into(),
        "--ignore-config".into(),
        "--no-mtime".into(),
        "-f".into(),
        "bv*[height<=1080]+ba/b[height<=1080]/b".into(),
        "--merge-output-format".into(),
        "mp4".into(),
        "--progress-template".into(),
        "download:NTDL %(progress._percent_str)s %(progress._speed_str)s".into(),
        "-o".into(),
        format!("{}/{}", dir.display(), format!("{base}.%(ext)s")),
    ];
    args.extend(crate::domain::ytdlp::proxy_args(proxy));
    for (k, v) in headers {
        args.push("--add-headers".into());
        args.push(format!("{k}: {v}"));
    }
    args.push("--".into());
    args.push(url.to_string());

    let mut cmd = Command::new(&ytdlp);
    cmd.args(&args)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    let mut child = match cmd.spawn() {
        Ok(c) => c,
        Err(e) => {
            update(&id, |t| {
                t.status = "error".into();
                t.error_code = codes::YTDLP_MISSING.into();
                t.error = sanitize_detail(&format!("yt-dlp spawn failed: {e}"), 200);
            });
            return;
        }
    };
    let out_pipe = child.stdout.take();
    let err_pipe = child.stderr.take();
    let id_out = id.clone();
    let t_out = std::thread::spawn(move || -> String {
        let mut tail = String::new();
        if let Some(p) = out_pipe {
            for line in BufReader::new(p).lines().map_while(Result::ok) {
                if let Some((pct, speed)) = parse_progress_line(&line) {
                    update(&id_out, |t| {
                        t.percent = pct;
                        t.speed = speed;
                    });
                }
                tail = line;
            }
        }
        tail
    });
    let err_buf = std::thread::spawn(move || -> Vec<u8> {
        let mut buf = Vec::new();
        if let Some(mut p) = err_pipe {
            let _ = p.read_to_end(&mut buf);
        }
        buf
    });
    let code = child.wait().map(|s| s.code().unwrap_or(-1)).unwrap_or(-1);
    let _ = t_out.join();
    let stderr = err_buf.join().map(|b| String::from_utf8_lossy(&b).into_owned()).unwrap_or_default();

    if code == 0 {
        let file = find_output(dir, base).map(|p| p.to_string_lossy().to_string()).unwrap_or_default();
        update(&id, |t| {
            t.status = "done".into();
            t.percent = 100;
            t.speed.clear();
            t.file = file;
        });
    } else {
        let ec = classify_stderr(&stderr, proxy_set);
        let detail = {
            let d = sanitize_detail(&stderr, 300);
            if d.trim().is_empty() {
                format!("yt-dlp exited with code {code}")
            } else {
                d
            }
        };
        update(&id, |t| {
            t.status = "error".into();
            t.speed.clear();
            t.error_code = ec.into();
            t.error = detail;
        });
    }
}

/// curl 直链下载（抖音）：`-L -o -` 读 stdout 流式写文件，按 Content-Length 更新进度。
fn run_curl_download(id: String, url: &str, headers: &[(String, String)], dir: &Path, base: &str, proxy: &str) {
    let out_path = dir.join(format!("{base}.mp4"));
    let tmp_path = dir.join(format!("{base}.mp4.part"));

    // 先 HEAD 拿总大小（拿不到就按未知处理）
    let total: u64 = {
        let mut cmd = Command::new(crate::platform::CURL);
        cmd.arg("-sSI").arg("-L").arg("--max-time").arg("15");
        let p = proxy.trim();
        if !p.is_empty() {
            cmd.arg("--proxy").arg(p);
        }
        for (k, v) in headers {
            cmd.arg("-H").arg(format!("{k}: {v}"));
        }
        cmd.arg("--").arg(url);
        cmd.output()
            .ok()
            .map(|o| {
                let s = String::from_utf8_lossy(&o.stdout);
                s.lines()
                    .filter_map(|l| {
                        let (k, v) = l.split_once(':')?;
                        if k.trim().eq_ignore_ascii_case("content-length") {
                            v.trim().parse::<u64>().ok()
                        } else {
                            None
                        }
                    })
                    .next_back()
                    .unwrap_or(0)
            })
            .unwrap_or(0)
    };

    let mut cmd = Command::new(crate::platform::CURL);
    cmd.arg("-sS").arg("-L").arg("--max-time").arg("1800").arg("-o").arg("-");
    let p = proxy.trim();
    if !p.is_empty() {
        cmd.arg("--proxy").arg(p);
    }
    for (k, v) in headers {
        cmd.arg("-H").arg(format!("{k}: {v}"));
    }
    cmd.arg("--").arg(url);
    cmd.stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped());
    let mut child = match cmd.spawn() {
        Ok(c) => c,
        Err(e) => {
            update(&id, |t| {
                t.status = "error".into();
                t.error_code = codes::YTDLP_FAIL_UNKNOWN.into();
                t.error = sanitize_detail(&format!("curl spawn failed: {e}"), 200);
            });
            return;
        }
    };
    let mut stdout = match child.stdout.take() {
        Some(s) => s,
        None => {
            update(&id, |t| {
                t.status = "error".into();
                t.error_code = codes::YTDLP_FAIL_UNKNOWN.into();
                t.error = "curl stdout unavailable".into();
            });
            return;
        }
    };
    let err_pipe = child.stderr.take();
    let err_buf = std::thread::spawn(move || -> Vec<u8> {
        let mut buf = Vec::new();
        if let Some(mut p) = err_pipe {
            let _ = p.read_to_end(&mut buf);
        }
        buf
    });

    let mut file = match std::fs::File::create(&tmp_path) {
        Ok(f) => f,
        Err(e) => {
            let _ = child.kill();
            update(&id, |t| {
                t.status = "error".into();
                t.error_code = codes::YTDLP_FAIL_UNKNOWN.into();
                t.error = sanitize_detail(&format!("create file failed: {e}"), 200);
            });
            return;
        }
    };

    let mut got: u64 = 0;
    let mut buf = vec![0u8; 64 * 1024];
    let mut last_update = std::time::Instant::now();
    let mut io_err = false;
    loop {
        match stdout.read(&mut buf) {
            Ok(0) => break,
            Ok(n) => {
                if file.write_all(&buf[..n]).is_err() {
                    io_err = true;
                    break;
                }
                got += n as u64;
                if last_update.elapsed().as_millis() >= 400 {
                    last_update = std::time::Instant::now();
                    let pct = if total > 0 { ((got as f64 / total as f64) * 100.0).floor().clamp(0.0, 99.0) as i32 } else { -1 };
                    update(&id, |t| t.percent = pct);
                }
            }
            Err(_) => {
                io_err = true;
                break;
            }
        }
    }
    let _ = file.flush();
    drop(file);
    let code = child.wait().map(|s| s.code().unwrap_or(-1)).unwrap_or(-1);
    let stderr = err_buf.join().map(|b| String::from_utf8_lossy(&b).into_owned()).unwrap_or_default();

    if code == 0 && !io_err && got > 0 {
        let _ = std::fs::rename(&tmp_path, &out_path);
        update(&id, |t| {
            t.status = "done".into();
            t.percent = 100;
            t.speed.clear();
            t.file = out_path.to_string_lossy().to_string();
        });
    } else {
        let _ = std::fs::remove_file(&tmp_path);
        let detail = {
            let d = sanitize_detail(&stderr, 300);
            if d.trim().is_empty() {
                format!("curl exited with code {code}")
            } else {
                d
            }
        };
        update(&id, |t| {
            t.status = "error".into();
            t.speed.clear();
            t.error_code = codes::NETWORK.into();
            t.error = detail;
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn safe_name_strips_path_chars_and_truncates() {
        assert_eq!(safe_name("a/b:c*d?e"), "a_b_c_d_e");
        assert_eq!(safe_name("  ...  "), "video");
        assert_eq!(safe_name("中文标题 OK"), "中文标题 OK");
        let long: String = "x".repeat(120);
        assert_eq!(safe_name(&long).chars().count(), 60);
    }

    #[test]
    fn progress_line_parses_percent_and_speed() {
        assert_eq!(parse_progress_line("NTDL  12.3% 1.25MiB/s"), Some((12, "1.25MiB/s".to_string())));
        assert_eq!(parse_progress_line("NTDL 100.0% "), Some((100, String::new())));
        assert_eq!(parse_progress_line("[download] 12%"), None);
        assert_eq!(parse_progress_line("NTDL n/a"), None);
    }

    #[test]
    fn platform_is_derived_from_vid_prefix() {
        assert_eq!(platform_of("dQw4w9WgXcQ"), "youtube");
        assert_eq!(platform_of("bili:BV1xx411c7mD"), "bili");
        assert_eq!(platform_of("dy:7707257961332215091"), "douyin");
    }

    #[test]
    fn task_json_shape() {
        let t = Task {
            id: "dl-1".into(),
            vid: "bili:BV1xx411c7mD".into(),
            platform: "bili".into(),
            title: "标题".into(),
            status: "running".into(),
            percent: 42,
            speed: "1MiB/s".into(),
            file: String::new(),
            error_code: String::new(),
            error: String::new(),
        };
        let v = task_json(&t);
        assert_eq!(v["percent"], 42);
        assert!(v["error"].is_null());
    }
}
