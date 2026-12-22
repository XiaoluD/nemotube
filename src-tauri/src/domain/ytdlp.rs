//! yt-dlp 子进程封装（`docs/IPC.md` §1 / §7）。
//!
//! - 参数一律数组传参、`--` 分隔目标 URL，**绝不拼 shell**；
//! - stdout / stderr 各用一个读线程收（防管道写满死锁）；主线程轮询 `try_wait` 到 deadline 后 `kill()`；
//! - 有代理时统一加 `--proxy <proxy>`；
//! - [`classify_stderr`] 是 `MEDIA_LOAD_FAILED` / 刷新 / 搜索 / 字幕共用的唯一分类器（IPC.md §4.2 五级优先级）。

use std::io::Read;
use std::path::Path;
use std::process::{Command, Stdio};
use std::sync::{Arc, Condvar, Mutex, OnceLock};
use std::time::{Duration, Instant};

use serde_json::Value;

use crate::error::{codes, sanitize_detail, AppError};

/// `yt-dlp` 子进程并发上限（IPC.md:280「同时最多 3 个 yt-dlp 进程」的服务端约束，P1-5）。
pub const MAX_CONCURRENT_YTDLP: usize = 3;

/// 计数信号量（std-only）：同一时刻最多 `max` 个持有者，其余在 `Condvar` 上排队。
struct Gate {
    used: Mutex<usize>,
    cv: Condvar,
    max: usize,
}

/// 名额凭证：drop 时归还一个名额并唤醒一个等待者（含 panic 展开路径）。
struct GatePermit(Arc<Gate>);

impl Gate {
    fn new(max: usize) -> Arc<Gate> {
        Arc::new(Gate {
            used: Mutex::new(0),
            cv: Condvar::new(),
            max,
        })
    }

    fn acquire(self: &Arc<Self>) -> GatePermit {
        let mut n = self.used.lock().unwrap_or_else(|e| e.into_inner());
        while *n >= self.max {
            n = self.cv.wait(n).unwrap_or_else(|e| e.into_inner());
        }
        *n += 1;
        GatePermit(self.clone())
    }
}

impl Drop for GatePermit {
    fn drop(&mut self) {
        let mut n = self.0.used.lock().unwrap_or_else(|e| e.into_inner());
        *n = n.saturating_sub(1);
        self.0.cv.notify_one();
    }
}

fn gate() -> &'static Arc<Gate> {
    static GATE: OnceLock<Arc<Gate>> = OnceLock::new();
    GATE.get_or_init(|| Gate::new(MAX_CONCURRENT_YTDLP))
}

/// 子进程输出。
#[derive(Debug, Clone)]
pub struct CmdOutput {
    pub code: i32,
    pub stdout: Vec<u8>,
    pub stderr: Vec<u8>,
}

impl CmdOutput {
    pub fn ok(&self) -> bool {
        self.code == 0
    }
    pub fn stdout_str(&self) -> String {
        String::from_utf8_lossy(&self.stdout).into_owned()
    }
    pub fn stderr_str(&self) -> String {
        String::from_utf8_lossy(&self.stderr).into_owned()
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum RunError {
    /// 起不了进程（不存在 / 无权限）。
    Spawn(String),
    /// 硬超时（已 kill）。
    Timeout,
}

/// 跑子进程，带硬超时。同时最多 [`MAX_CONCURRENT_YTDLP`] 个（超出的在这里排队等名额）。
pub fn run_with_timeout(
    program: &Path,
    args: &[String],
    timeout: Duration,
) -> Result<CmdOutput, RunError> {
    // 服务端并发上限（P1-5）：IPC.md:280 以前只是前端承诺；这里拿不到名额就排队
    let wait_start = Instant::now();
    let _permit = gate().acquire();
    let waited_ms = wait_start.elapsed().as_millis();
    if waited_ms >= 250 {
        logline!("[yt] ytdlp slots busy (max={MAX_CONCURRENT_YTDLP}): waited {waited_ms}ms");
    }

    let mut cmd = Command::new(program);
    cmd.args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    let mut child = cmd.spawn().map_err(|e| RunError::Spawn(e.to_string()))?;

    let out_pipe = child.stdout.take();
    let err_pipe = child.stderr.take();
    let out_thread = std::thread::Builder::new()
        .name("ytdlp-stdout".into())
        .spawn(move || {
            let mut buf = Vec::new();
            if let Some(mut p) = out_pipe {
                let _ = p.read_to_end(&mut buf);
            }
            buf
        });
    let err_thread = std::thread::Builder::new()
        .name("ytdlp-stderr".into())
        .spawn(move || {
            let mut buf = Vec::new();
            if let Some(mut p) = err_pipe {
                let _ = p.read_to_end(&mut buf);
            }
            buf
        });

    let deadline = Instant::now() + timeout;
    let mut timed_out = false;
    let mut code: i32 = -1;
    loop {
        match child.try_wait() {
            Ok(Some(status)) => {
                code = status.code().unwrap_or(-1);
                break;
            }
            Ok(None) => {
                if Instant::now() >= deadline {
                    timed_out = true;
                    let _ = child.kill();
                    let _ = child.wait();
                    break;
                }
                std::thread::sleep(Duration::from_millis(20));
            }
            Err(_) => {
                let _ = child.kill();
                let _ = child.wait();
                break;
            }
        }
    }
    let stdout = out_thread.ok().and_then(|h| h.join().ok()).unwrap_or_default();
    let stderr = err_thread.ok().and_then(|h| h.join().ok()).unwrap_or_default();
    if timed_out {
        return Err(RunError::Timeout);
    }
    Ok(CmdOutput { code, stdout, stderr })
}

/// 有代理时给 yt-dlp 加 `--proxy <proxy>`。
pub fn proxy_args(proxy: &str) -> Vec<String> {
    let p = proxy.trim();
    if p.is_empty() {
        Vec::new()
    } else {
        vec!["--proxy".to_string(), p.to_string()]
    }
}

/// 词边界 token 匹配（避免 `bot` 命中 `both`、`age` 命中 `message`）。
fn has_token(lower: &str, tok: &str) -> bool {
    if tok.is_empty() {
        return false;
    }
    let bytes = lower.as_bytes();
    let tb = tok.as_bytes();
    let mut i = 0usize;
    while let Some(pos) = lower[i..].find(tok) {
        let start = i + pos;
        let end = start + tb.len();
        let before_ok = start == 0 || !bytes[start - 1].is_ascii_alphanumeric();
        let after_ok = end >= bytes.len() || !bytes[end].is_ascii_alphanumeric();
        if before_ok && after_ok {
            return true;
        }
        i = start + 1;
        if i >= lower.len() {
            break;
        }
    }
    false
}

/// `classify_stderr`（IPC.md §4.2，自上而下命中即停）：
///
/// 1. `bot` / `sign in` / `Sign in to confirm` / `HTTP Error 403` → `YTDLP_FAIL_BOT`
/// 2. `private` / `unavailable` / `removed` / `members-only` / `not available in your country` / `age` → `YTDLP_FAIL_UNAVAILABLE`
/// 3. 已配置代理 且 含 `proxy` / `Connection refused` / `Failed to connect` → `PROXY_UNREACHABLE`
/// 4. `timeout` / `timed out` / `Temporary failure in name resolution` / `Network is unreachable` → `NETWORK`
/// 5. 其余 → `YTDLP_FAIL_UNKNOWN`
///
/// 不区分大小写。`bot` / `403` / `age` 按词边界匹配（`both`、`message` 不误伤）。
pub fn classify_stderr(detail: &str, proxy_set: bool) -> &'static str {
    let l = detail.to_ascii_lowercase();

    // 1) bot / sign in / 403
    if has_token(&l, "bot")
        || l.contains("sign in")
        || l.contains("signin")
        || l.contains("http error 403")
        || has_token(&l, "403")
    {
        return codes::YTDLP_FAIL_BOT;
    }

    // 2) private / unavailable / removed / members-only / 地区 / 年龄
    if l.contains("private")
        || l.contains("unavailable")
        || l.contains("removed")
        || l.contains("members-only")
        || l.contains("members only")
        || l.contains("not available in your country")
        || l.contains("available in your country") // yt-dlp 实际文案：The uploader has not made this video available in your country
        || has_token(&l, "age")
        || l.contains("age-restricted")
        || l.contains("age restricted")
    {
        return codes::YTDLP_FAIL_UNAVAILABLE;
    }

    // 3) 已配置代理 且 代理连接类错误
    if proxy_set
        && (l.contains("proxy")
            || l.contains("connection refused")
            || l.contains("failed to connect"))
    {
        return codes::PROXY_UNREACHABLE;
    }

    // 4) 超时 / DNS / 网络不可达
    if l.contains("timeout")
        || l.contains("timed out")
        || l.contains("temporary failure in name resolution")
        || l.contains("network is unreachable")
    {
        return codes::NETWORK;
    }

    // 5) 兜底
    codes::YTDLP_FAIL_UNKNOWN
}

fn run_info_json(
    ytdlp: &Path,
    args: &[String],
    proxy: &str,
    timeout: Duration,
) -> Result<Value, AppError> {
    let proxy_set = !proxy.trim().is_empty();
    match run_with_timeout(ytdlp, args, timeout) {
        Err(RunError::Timeout) => {
            let detail = format!("yt-dlp timed out after {}s", timeout.as_secs());
            logline!("[yt] err code={} detail={}", codes::NETWORK, detail);
            Err(AppError::with_detail(codes::NETWORK, detail))
        }
        Err(RunError::Spawn(e)) => {
            let detail = format!("yt-dlp spawn failed: {e}");
            logline!("[yt] err code={} detail={}", codes::YTDLP_MISSING, detail);
            Err(AppError::with_detail(codes::YTDLP_MISSING, detail))
        }
        Ok(out) if !out.ok() => {
            let stderr = out.stderr_str();
            let code = classify_stderr(&stderr, proxy_set);
            let mut detail = sanitize_detail(&stderr, 300);
            if detail.trim().is_empty() {
                detail = format!("yt-dlp exited with code {}", out.code);
            }
            logline!("[yt] err code={} stderr_tail={:?}", code, detail);
            Err(AppError::with_detail(code, detail))
        }
        Ok(out) => {
            let text = out.stdout_str();
            let v: Value = serde_json::from_str(text.trim()).map_err(|e| {
                let detail = format!("yt-dlp returned invalid json: {e}");
                logline!("[yt] err code={} detail={}", codes::YTDLP_FAIL_UNKNOWN, detail);
                AppError::with_detail(codes::YTDLP_FAIL_UNKNOWN, detail)
            })?;
            Ok(v)
        }
    }
}

/// `yt-dlp -J --flat-playlist -- <target>`：频道 / 播放列表 / 搜索 / 单视频元数据（JSON）。
///
/// `target` 作为单个 arg 传给 `Command`（`ytsearch20:<q>` 也走这里）。
pub fn info_json(ytdlp: &Path, target: &str, proxy: &str, timeout: Duration) -> Result<Value, AppError> {
    let mut args: Vec<String> = vec![
        "-J".to_string(),
        "--flat-playlist".to_string(),
        "--no-warnings".to_string(),
        "--ignore-config".to_string(),
    ];
    args.extend(proxy_args(proxy));
    args.push("--".to_string());
    args.push(target.to_string());
    run_info_json(ytdlp, &args, proxy, timeout)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn priority_bot_beats_unavailable() {
        // 真实 yt-dlp 对私有视频的报错同时含 "sign in" 与 "private"：按 IPC §4.2 先命中 bot
        let d = "ERROR: [youtube] abcdefghijk: Private video. Sign in if you've been granted access to this video";
        assert_eq!(classify_stderr(d, false), codes::YTDLP_FAIL_BOT);
        assert_eq!(
            classify_stderr("ERROR: Sign in to confirm you're not a bot", false),
            codes::YTDLP_FAIL_BOT
        );
        assert_eq!(
            classify_stderr("ERROR: Unable to download webpage: HTTP Error 403: Forbidden", false),
            codes::YTDLP_FAIL_BOT
        );
        assert_eq!(
            classify_stderr("ERROR: [youtube] x: Sign in to confirm your age", false),
            codes::YTDLP_FAIL_BOT
        );
    }

    #[test]
    fn unavailable_bucket() {
        for d in [
            "ERROR: [youtube] x: Video unavailable",
            "ERROR: [youtube] x: Private video",
            "ERROR: [youtube] x: This video has been removed by the uploader",
            "ERROR: [youtube] x: Join this channel to get access to members-only content",
            "ERROR: [youtube] x: The uploader has not made this video available in your country",
            "ERROR: [youtube] x: Age-restricted video (based on Community Guidelines)",
            "ERROR: [youtube] x: Join this channel ... age gated content",
        ] {
            assert_eq!(classify_stderr(d, true), codes::YTDLP_FAIL_UNAVAILABLE, "detail: {d}");
        }
    }

    #[test]
    fn proxy_bucket_requires_proxy_set() {
        let d = "ERROR: Unable to download webpage: <urlopen error [Errno 61] Connection refused>";
        assert_eq!(classify_stderr(d, true), codes::PROXY_UNREACHABLE);
        assert_eq!(classify_stderr(d, false), codes::YTDLP_FAIL_UNKNOWN);
        assert_eq!(
            classify_stderr("ERROR: [youtube] x: Failed to connect to proxy", false),
            codes::YTDLP_FAIL_UNKNOWN,
            "代理未配置时不走 proxy 桶（无 proxy_set 时 proxy 规则不生效）",
        );
        assert_eq!(
            classify_stderr("ERROR: [youtube] x: Failed to connect to proxy", true),
            codes::PROXY_UNREACHABLE
        );
        assert_eq!(
            classify_stderr("ERROR: [youtube] x: Failed to connect to server", true),
            codes::PROXY_UNREACHABLE
        );
    }

    #[test]
    fn network_bucket_and_unknown() {
        assert_eq!(
            classify_stderr("ERROR: Unable to download webpage: <urlopen error timed out>", false),
            codes::NETWORK
        );
        assert_eq!(
            classify_stderr("ERROR: [Errno 8] nodename nor servname provided / Temporary failure in name resolution", false),
            codes::NETWORK
        );
        assert_eq!(
            classify_stderr("ERROR: Network is unreachable", false),
            codes::NETWORK
        );
        assert_eq!(
            classify_stderr("ERROR: [youtube] x: Requested format is not available", false),
            codes::YTDLP_FAIL_UNKNOWN
        );
        assert_eq!(classify_stderr("", false), codes::YTDLP_FAIL_UNKNOWN);
        // 词边界：both / message 不误伤
        assert_eq!(classify_stderr("both streams failed; message lost", false), codes::YTDLP_FAIL_UNKNOWN);
    }

    #[test]
    fn proxy_args_only_when_set() {
        assert!(proxy_args("").is_empty());
        assert!(proxy_args("   ").is_empty());
        assert_eq!(proxy_args("http://127.0.0.1:7890"), vec!["--proxy", "http://127.0.0.1:7890"]);
    }

    #[test]
    fn timeout_kills_child() {
        let out = run_with_timeout(
            Path::new("/bin/sh"),
            &["-c".to_string(), "sleep 5".to_string()],
            Duration::from_millis(150),
        );
        assert_eq!(out.unwrap_err(), RunError::Timeout);
    }

    #[test]
    fn captures_stdout_and_code() {
        let out = run_with_timeout(
            Path::new("/bin/sh"),
            &["-c".to_string(), "echo hi; echo oops >&2; exit 3".to_string()],
            Duration::from_secs(5),
        )
        .unwrap();
        assert_eq!(out.code, 3);
        assert_eq!(out.stdout_str().trim(), "hi");
        assert_eq!(out.stderr_str().trim(), "oops");
        assert!(!out.ok());
    }

    /// P1-5：服务端并发上限（≤3）。用独立的 `Gate` 验信号量本身（不占全局名额，避免干扰别的单测）。
    #[test]
    fn gate_caps_concurrent_ytdlp_at_three() {
        use std::sync::atomic::{AtomicUsize, Ordering};

        assert_eq!(MAX_CONCURRENT_YTDLP, 3, "IPC.md:280 上限 = 3");

        let g = Gate::new(MAX_CONCURRENT_YTDLP);
        assert_eq!(g.max, 3);
        let cur = Arc::new(AtomicUsize::new(0));
        let peak = Arc::new(AtomicUsize::new(0));
        let mut handles = Vec::new();
        for _ in 0..8 {
            let g = g.clone();
            let cur = cur.clone();
            let peak = peak.clone();
            handles.push(std::thread::spawn(move || {
                let _permit = g.acquire();
                let n = cur.fetch_add(1, Ordering::SeqCst) + 1;
                peak.fetch_max(n, Ordering::SeqCst);
                std::thread::sleep(Duration::from_millis(30));
                cur.fetch_sub(1, Ordering::SeqCst);
            }));
        }
        for h in handles {
            h.join().unwrap();
        }
        let p = peak.load(Ordering::SeqCst);
        assert!(p <= 3, "同时运行的子进程不得超过 3 个，实测峰值 {p}");
        assert!(p >= 2, "应能并发（不是完全串行），实测峰值 {p}");
        assert_eq!(*g.used.lock().unwrap(), 0, "全部名额归还");
    }
}
