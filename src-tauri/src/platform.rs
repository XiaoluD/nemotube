//! 平台差异最小分派（macOS 主平台 / Windows 兼容）。
//!
//! 只集中放「外部命令名 / 文件名 / 目录」这类单点差异；业务逻辑仍在 `domain/`。
//! 约定：macOS 分支行为与原实现逐字一致（各项单测断言不变），Windows 分支只在
//! `#[cfg(target_os = "windows")]` 下生效。

/// curl 可执行文件：macOS 用系统自带 `/usr/bin/curl`；Windows 10 1803+ 自带
/// `curl.exe`（System32，在 PATH 上，`Command::new("curl")` 直接可起）。
#[cfg(target_os = "windows")]
pub const CURL: &str = "curl";
#[cfg(not(target_os = "windows"))]
pub const CURL: &str = "/usr/bin/curl";

/// yt-dlp 可执行文件名（Windows 是 `yt-dlp.exe`）。
#[cfg(target_os = "windows")]
pub const YTDLP_NAME: &str = "yt-dlp.exe";
#[cfg(not(target_os = "windows"))]
pub const YTDLP_NAME: &str = "yt-dlp";

/// 安装包/便携包里随应用分发的依赖文件名（Windows 与 exe 同目录）。
#[cfg(target_os = "windows")]
pub const MPV_LIB_NAMES: &[&str] = &["libmpv-2.dll", "libmpv.dll"];
#[cfg(not(target_os = "windows"))]
pub const MPV_LIB_NAMES: &[&str] = &["libmpv.2.dylib", "libmpv.dylib"];
