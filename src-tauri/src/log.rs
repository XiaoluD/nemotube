//! 文件日志：`<data_root>/logs/app.log` —— `web/src/core/errors.ts` 的「复制日志路径」指向它。
//!
//! 口径：
//! - 启动时 [`init`]（`Core::init` 调）建 `logs/` 并以追加方式写；之后每行**同时**写 stderr
//!   （`eprintln!` 的行为不变）与文件；
//! - 每行前缀 UTC 时间戳（`2026-12-22T14:03:11.482Z`）；
//! - 脱敏口径与 `error::sanitize_detail` 一致：`Cookie:` / `Authorization:` 行整行丢、URL `?`
//!   之后抹成 `?…`、单行化、单行 ≤ [`MAX_LINE_CHARS`] char；
//! - 单文件上限 [`MAX_BYTES`]（5MB），超过就轮转成 `app.log.1`（覆盖上一份）；
//! - **任何失败都不影响主流程**：写不进就只写 stderr（`[yt] log …` 也不打，避免递归）。
//!
//! 用法：把原来的 `eprintln!(…)` 换成 `logline!(…)`（`#[macro_use] mod log;`，见 `lib.rs`）。

use std::fmt::Arguments;
use std::fs::{File, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};
use std::time::{SystemTime, UNIX_EPOCH};

/// 写一行日志：stderr 照旧（`eprintln!` 行为不变）+ 追加到 `<data_root>/logs/app.log`。
///
/// 参数与 `eprintln!` 完全一致（`format_args!`）。`log.rs` 自己不用它（避免递归）。
macro_rules! logline {
    ($($arg:tt)*) => {
        $crate::log::log_line(format_args!($($arg)*))
    };
}

pub const LOG_DIR: &str = "logs";
pub const LOG_FILE: &str = "app.log";
/// 单文件上限：5MB，超过轮转成 `app.log.1`。
pub const MAX_BYTES: u64 = 5 * 1024 * 1024;
/// 单行上限（char）。
pub const MAX_LINE_CHARS: usize = 2000;

/// 日志落盘句柄（可单测：不依赖全局 `SINK`）。
struct Sink {
    path: PathBuf,
    max_bytes: u64,
    file: Option<File>,
}

impl Sink {
    fn new(path: PathBuf, max_bytes: u64) -> Self {
        Self {
            path,
            max_bytes,
            file: None,
        }
    }

    fn open(&mut self) -> Option<&mut File> {
        if self.file.is_none() {
            match OpenOptions::new().create(true).append(true).open(&self.path) {
                Ok(f) => self.file = Some(f),
                Err(_) => return None,
            }
        }
        self.file.as_mut()
    }

    fn size(&self) -> u64 {
        if let Some(f) = self.file.as_ref() {
            if let Ok(m) = f.metadata() {
                return m.len();
            }
        }
        std::fs::metadata(&self.path).map(|m| m.len()).unwrap_or(0)
    }

    /// 超过上限 → 关句柄、`app.log` 改名为 `app.log.1`（覆盖旧的 .1）。
    fn rotate_if_needed(&mut self) {
        if self.size() <= self.max_bytes {
            return;
        }
        self.file = None;
        let name = self
            .path
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or(LOG_FILE)
            .to_string();
        let mut bak = self.path.clone();
        bak.set_file_name(format!("{name}.1"));
        let _ = std::fs::rename(&self.path, &bak);
    }

    fn append(&mut self, line: &str) {
        self.rotate_if_needed();
        if let Some(f) = self.open() {
            let _ = writeln!(f, "{line}");
        }
    }
}

static SINK: OnceLock<Mutex<Sink>> = OnceLock::new();

/// 启动时调用（`Core::init`）：建 `logs/`，记下 `logs/app.log` 路径。失败只影响文件日志。
pub fn init(data_root: &Path) -> Option<PathBuf> {
    let dir = data_root.join(LOG_DIR);
    if let Err(e) = std::fs::create_dir_all(&dir) {
        eprintln!("[yt] log dir {} failed: {e}", dir.display());
        return None;
    }
    let path = dir.join(LOG_FILE);
    // 只在第一次 init 生效（重复 init 保留原句柄）
    let _ = SINK.set(Mutex::new(Sink::new(path.clone(), MAX_BYTES)));
    Some(path)
}

/// 写一行日志：stderr 照旧 + 追加到 `logs/app.log`（带时间戳、脱敏）。
pub fn log_line(args: Arguments<'_>) {
    let msg = args.to_string();
    eprintln!("{msg}");
    let Some(sink) = SINK.get() else {
        return; // 未 init（单测 / 极早期）：只走 stderr
    };
    let line = format_line(&msg);
    let mut guard = sink.lock().unwrap_or_else(|e| e.into_inner());
    guard.append(&line);
}

/// 一行日志的最终形态：`<UTC 时间戳> <脱敏正文>`。
pub fn format_line(msg: &str) -> String {
    format!("{} {}", utc_stamp(SystemTime::now()), sanitize_line(msg))
}

/// 脱敏（与 `error::sanitize_detail` 同一口径，见 `error.rs`）。
pub fn sanitize_line(msg: &str) -> String {
    crate::error::sanitize_detail(msg, MAX_LINE_CHARS)
}

/// `2026-12-22T14:03:11.482Z`（UTC；不引 chrono）。
pub fn utc_stamp(t: SystemTime) -> String {
    let d = t.duration_since(UNIX_EPOCH).unwrap_or_default();
    let (y, mo, da, h, mi, s) = civil_from_unix(d.as_secs());
    format!(
        "{y:04}-{mo:02}-{da:02}T{h:02}:{mi:02}:{s:02}.{:03}Z",
        d.subsec_millis()
    )
}

/// unix 秒 → (年, 月, 日, 时, 分, 秒) UTC（Howard Hinnant 的 civil_from_days）。
fn civil_from_unix(secs: u64) -> (i64, i64, i64, u32, u32, u32) {
    let days = (secs / 86_400) as i64;
    let rem = secs % 86_400;
    let h = (rem / 3_600) as u32;
    let mi = ((rem % 3_600) / 60) as u32;
    let s = (rem % 60) as u32;
    let z = days + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1_460 + doe / 36_524 - doe / 146_096) / 365;
    let mut y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    if m <= 2 {
        y += 1;
    }
    (y, m, d, h, mi, s)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Duration;

    fn tmp_dir(tag: &str) -> PathBuf {
        let mut p = std::env::temp_dir();
        p.push(format!(
            "nemotube-log-test-{tag}-{}-{}",
            std::process::id(),
            crate::store::now_secs()
        ));
        let _ = std::fs::remove_dir_all(&p);
        std::fs::create_dir_all(&p).unwrap();
        p
    }

    #[test]
    fn utc_stamp_formats_known_instant() {
        // 1_700_000_000 = 2023-11-14T22:13:20Z（UTC）
        let t = UNIX_EPOCH + Duration::from_secs(1_700_000_000);
        assert_eq!(utc_stamp(t), "2023-11-14T22:13:20.000Z");
        assert_eq!(utc_stamp(UNIX_EPOCH), "1970-01-01T00:00:00.000Z");
        let t = UNIX_EPOCH + Duration::from_millis(1_700_000_000_482);
        assert_eq!(utc_stamp(t), "2023-11-14T22:13:20.482Z");
    }

    #[test]
    fn lines_are_redacted_like_detail() {
        // Cookie / Authorization 整行丢
        assert_eq!(sanitize_line("Cookie: SID=secret"), "");
        assert_eq!(sanitize_line("Authorization: Bearer zzz"), "");
        // URL query 抹掉
        let l = sanitize_line("ERROR: failed https://example.com/x?token=1");
        assert!(l.contains("https://example.com/x?…"), "{l}");
        assert!(!l.contains("token=1"), "{l}");
        // 多行 → 单行
        let l = sanitize_line("line1\nline2");
        assert!(!l.contains('\n'));
        assert!(l.contains("line1") && l.contains("line2"));
        // 超长截尾到上限
        let l = sanitize_line(&"x".repeat(MAX_LINE_CHARS + 500));
        assert_eq!(l.chars().count(), MAX_LINE_CHARS);
    }

    /// `init(data_root)` → `logline!` 真的落到 `<data_root>/logs/app.log`（带时间戳、脱敏）。
    ///
    /// 副作用：`SINK` 是全局 `OnceLock`，本测试把它指到临时目录（只影响本 crate 的单测进程；
    /// 之后的 `logline!` 会写进这个临时文件，结束时删目录即可 —— `log_line` 失败静默不影响主流程）。
    #[test]
    fn init_then_log_line_writes_app_log() {
        let dir = tmp_dir("init");
        let path = init(&dir).expect("init must return the app.log path");
        assert_eq!(path, dir.join(LOG_DIR).join(LOG_FILE));
        assert!(dir.join(LOG_DIR).is_dir(), "init 必须建 logs/");

        log_line(format_args!("[yt] hello {}", 1));
        let content = std::fs::read_to_string(&path).unwrap();
        assert!(content.contains("Z [yt] hello 1"), "缺时间戳/正文: {content}");
        // 脱敏：敏感行不进文件
        log_line(format_args!("Cookie: SID=secret"));
        log_line(format_args!("[yt] url https://example.com/x?token=1"));
        let content = std::fs::read_to_string(&path).unwrap();
        assert!(!content.contains("secret"), "{content}");
        assert!(!content.contains("token=1"), "{content}");
        assert!(content.lines().count() >= 2);

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn sink_appends_with_timestamp_and_rotates() {
        let dir = tmp_dir("sink");
        let path = dir.join(LOG_DIR).join(LOG_FILE);
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();

        // 上限设小一点，方便测轮转
        let mut sink = Sink::new(path.clone(), 300);
        for i in 0..6 {
            sink.append(&format_line(&format!("[mpv] line {i} {}", "x".repeat(40))));
        }
        let cur = std::fs::read_to_string(&path).unwrap();
        let bak = dir.join(LOG_DIR).join("app.log.1");
        assert!(bak.exists(), "超过上限必须轮转到 app.log.1");
        // 当前文件里有时间戳 + 原始前缀
        assert!(cur.contains("Z [mpv] line 5"), "{cur}");
        assert!(std::fs::metadata(&path).unwrap().len() <= 300, "轮转后当前文件必须小");
        // 轮转后仍可继续写（句柄重开）
        sink.append(&format_line("[yt] after rotate"));
        let cur = std::fs::read_to_string(&path).unwrap();
        assert!(cur.contains("[yt] after rotate"), "{cur}");

        let _ = std::fs::remove_dir_all(&dir);
    }
}
