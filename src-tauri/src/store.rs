//! 落盘层：`data_root` / `safe_join` / 原子写（tmp → fsync → rename）/ 四个 JSON 的 ensure + load + save。
//!
//! - 数据根：`~/Library/Application Support/top.wusi321.nemotube`（macOS）/`%APPDATA%\top.wusi321.nemotube`（Windows），可用环境变量 `NEMOTUBE_DATA_ROOT` 覆盖（测试用）。
//! - 单写者（Rust）；所有写盘走 [`atomic_write`]；缺文件按默认值创建；损坏文件挪到 `<name>.corrupt` 后重建，不 panic。
//! - 未知字段原样保留（见 `model.rs` 的 `extra`）。

use std::io::Write;
use std::path::{Component, Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use serde::Serialize;
use serde_json::Value;

use crate::domain::settings;
use crate::error::{codes, AppError};
use crate::model::{FavoritesFile, HistoryFile, Library};

pub const APP_IDENTIFIER: &str = "top.wusi321.nemotube";
pub const ENV_DATA_ROOT: &str = "NEMOTUBE_DATA_ROOT";

pub const SETTINGS_FILE: &str = "settings.json";
pub const LIBRARY_FILE: &str = "library.json";
pub const HISTORY_FILE: &str = "history.json";
pub const FAVORITES_FILE: &str = "favorites.json";

/// 当前 UTC 秒。
pub fn now_secs() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

/// 纯函数：由（可选）环境变量覆盖值与 `$HOME` 算数据根。
pub fn data_root_from(override_val: Option<&str>, home: Option<&str>) -> PathBuf {
    if let Some(v) = override_val {
        let v = v.trim();
        if !v.is_empty() {
            return PathBuf::from(v);
        }
    }
    let home = home.filter(|h| !h.is_empty()).unwrap_or(".");
    PathBuf::from(home)
        .join("Library")
        .join("Application Support")
        .join(APP_IDENTIFIER)
}

/// 数据根（`NEMOTUBE_DATA_ROOT` 优先；macOS = `~/Library/Application Support/<id>`）。
#[cfg(not(target_os = "windows"))]
pub fn data_root() -> PathBuf {
    let ov = std::env::var(ENV_DATA_ROOT).ok();
    let home = std::env::var("HOME").ok();
    data_root_from(ov.as_deref(), home.as_deref())
}

/// Windows 数据根：`%APPDATA%\<id>`（`NEMOTUBE_DATA_ROOT` 优先）。
#[cfg(target_os = "windows")]
pub fn data_root_from_win(override_val: Option<&str>, appdata: Option<&str>) -> PathBuf {
    if let Some(v) = override_val {
        let v = v.trim();
        if !v.is_empty() {
            return PathBuf::from(v);
        }
    }
    let base = appdata.filter(|h| !h.is_empty()).unwrap_or(".");
    PathBuf::from(base).join(APP_IDENTIFIER)
}

/// 数据根（Windows 版；macOS 见另一 cfg 分支的 `data_root`）。
#[cfg(target_os = "windows")]
pub fn data_root() -> PathBuf {
    let ov = std::env::var(ENV_DATA_ROOT).ok();
    let appdata = std::env::var("APPDATA").ok();
    data_root_from_win(ov.as_deref(), appdata.as_deref())
}

/// `safe_join(root, rel)`：只允许相对路径、不允许 `..` / 根 / 前缀 / NUL（IPC.md §1）。
pub fn safe_join(root: &Path, rel: &str) -> Option<PathBuf> {
    if rel.is_empty() || rel.contains('\0') {
        return None;
    }
    let p = Path::new(rel);
    if p.is_absolute() {
        return None;
    }
    let mut out = root.to_path_buf();
    let mut pushed = 0usize;
    for c in p.components() {
        match c {
            Component::Normal(s) => {
                out.push(s);
                pushed += 1;
            }
            Component::CurDir => {}
            _ => return None,
        }
    }
    if pushed == 0 {
        return None;
    }
    Some(out)
}

pub fn ensure_dir(dir: &Path) {
    if let Err(e) = std::fs::create_dir_all(dir) {
        logline!("[yt] store mkdir {} failed: {e}", dir.display());
    }
}

/// 原子写：同目录 `<name>.tmp` → `write_all` → `sync_all` → `rename`。失败清掉 tmp 并回 Err。
pub fn atomic_write(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    let parent = path.parent().unwrap_or_else(|| Path::new("."));
    std::fs::create_dir_all(parent)?;
    let name = path
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("nemotube.json");
    let tmp = parent.join(format!("{name}.tmp"));
    let write_res = (|| -> std::io::Result<()> {
        let mut f = std::fs::File::create(&tmp)?;
        f.write_all(bytes)?;
        f.sync_all()
    })();
    if let Err(e) = write_res {
        let _ = std::fs::remove_file(&tmp);
        return Err(e);
    }
    if let Err(e) = std::fs::rename(&tmp, path) {
        let _ = std::fs::remove_file(&tmp);
        return Err(e);
    }
    Ok(())
}

/// 落盘 JSON 一律 pretty + 末尾换行（diff 友好、可读）。
pub fn pretty<T: Serialize>(v: &T) -> String {
    let mut s = serde_json::to_string_pretty(v).unwrap_or_else(|_| "null".to_string());
    s.push('\n');
    s
}

/// 可执行文件判定（Unix：普通文件 + 任一 x 位）。
pub fn is_executable(path: &Path) -> bool {
    let Ok(meta) = std::fs::metadata(path) else {
        return false;
    };
    if !meta.is_file() {
        return false;
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        meta.permissions().mode() & 0o111 != 0
    }
    #[cfg(not(unix))]
    {
        true
    }
}

fn file_label(path: &Path) -> String {
    path.file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("?")
        .to_string()
}

/// 读 JSON：`Ok(None)` = 不存在或空文件；`Err(msg)` = 读/解析失败（不含敏感内容）。
fn read_json(path: &Path) -> Result<Option<Value>, String> {
    match std::fs::read_to_string(path) {
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(format!("read {}: {e}", file_label(path))),
        Ok(s) => {
            if s.trim().is_empty() {
                return Ok(None);
            }
            serde_json::from_str::<Value>(&s)
                .map(Some)
                .map_err(|e| format!("parse {}: {e}", file_label(path)))
        }
    }
}

/// 损坏文件挪到同目录 `<name>.corrupt`（保留现场，不直接删）。
fn quarantine(path: &Path, why: &str) {
    let name = file_label(path);
    let bak = path.with_file_name(format!("{name}.corrupt"));
    let moved = std::fs::rename(path, &bak).is_ok();
    logline!(
        "[yt] store corrupt {name}: {} (→ {})",
        crate::error::tail_chars(why, 160),
        if moved { format!("{name}.corrupt") } else { "kept".to_string() }
    );
}

fn write_default<T: Serialize>(path: &Path, value: &T) {
    if let Err(e) = atomic_write(path, pretty(value).as_bytes()) {
        logline!("[yt] store create {} failed: {e}", file_label(path));
    }
}

// ---------------------------------------------------------------------------
// 四个 JSON：load / save
// ---------------------------------------------------------------------------

/// `settings.json`：缺失/损坏 → 按默认创建；存在 → 与默认深合并（缺键补默认，未知键保留）。
/// 旧档 `shell.layout: "native"`（小丑鱼旧名）读时归一为 canonical `"classic"`，并顺手写回磁盘；
/// 写回失败不阻断加载（内存里的值已是 canonical）。其余字段原样，不丢未知键。
pub fn load_or_create_settings(root: &Path) -> Value {
    let path = root.join(SETTINGS_FILE);
    let default = settings::default_settings();
    match read_json(&path) {
        Ok(Some(mut v)) if v.is_object() => {
            let migrated = settings::migrate_legacy_layout(&mut v);
            let merged = settings::with_defaults(v);
            if migrated {
                let _ = save_settings(root, &merged);
            }
            merged
        }
        Ok(Some(_)) => {
            quarantine(&path, "settings.json is not a JSON object");
            write_default(&path, &default);
            default
        }
        Ok(None) => {
            write_default(&path, &default);
            default
        }
        Err(msg) => {
            quarantine(&path, &msg);
            write_default(&path, &default);
            default
        }
    }
}

pub fn save_settings(root: &Path, settings: &Value) -> Result<(), AppError> {
    atomic_write(&root.join(SETTINGS_FILE), pretty(settings).as_bytes())
        .map_err(|e| AppError::with_detail(codes::YTDLP_FAIL_UNKNOWN, format!("write settings.json: {e}")))
}

/// `library.json`。
pub fn load_or_create_library(root: &Path) -> Library {
    let path = root.join(LIBRARY_FILE);
    let default = Library::default();
    match read_json(&path) {
        Ok(Some(v)) => match serde_json::from_value::<Library>(v) {
            Ok(mut lib) => {
                lib.normalize();
                lib
            }
            Err(e) => {
                quarantine(&path, &format!("library.json shape: {e}"));
                write_default(&path, &default);
                default
            }
        },
        Ok(None) => {
            write_default(&path, &default);
            default
        }
        Err(msg) => {
            quarantine(&path, &msg);
            write_default(&path, &default);
            default
        }
    }
}

pub fn save_library(root: &Path, lib: &Library) -> Result<(), AppError> {
    atomic_write(&root.join(LIBRARY_FILE), pretty(lib).as_bytes())
        .map_err(|e| AppError::with_detail(codes::YTDLP_FAIL_UNKNOWN, format!("write library.json: {e}")))
}

/// `history.json`。
pub fn load_or_create_history(root: &Path) -> HistoryFile {
    let path = root.join(HISTORY_FILE);
    let default = HistoryFile::default();
    match read_json(&path) {
        Ok(Some(v)) => match serde_json::from_value::<HistoryFile>(v) {
            Ok(mut h) => {
                h.schema_version = crate::model::SCHEMA_VERSION;
                h
            }
            Err(e) => {
                quarantine(&path, &format!("history.json shape: {e}"));
                write_default(&path, &default);
                default
            }
        },
        Ok(None) => {
            write_default(&path, &default);
            default
        }
        Err(msg) => {
            quarantine(&path, &msg);
            write_default(&path, &default);
            default
        }
    }
}

pub fn save_history(root: &Path, h: &HistoryFile) -> Result<(), AppError> {
    atomic_write(&root.join(HISTORY_FILE), pretty(h).as_bytes())
        .map_err(|e| AppError::with_detail(codes::YTDLP_FAIL_UNKNOWN, format!("write history.json: {e}")))
}

/// `favorites.json`。
pub fn load_or_create_favorites(root: &Path) -> FavoritesFile {
    let path = root.join(FAVORITES_FILE);
    let default = FavoritesFile::default();
    match read_json(&path) {
        Ok(Some(v)) => match serde_json::from_value::<FavoritesFile>(v) {
            Ok(mut f) => {
                f.schema_version = crate::model::SCHEMA_VERSION;
                f
            }
            Err(e) => {
                quarantine(&path, &format!("favorites.json shape: {e}"));
                write_default(&path, &default);
                default
            }
        },
        Ok(None) => {
            write_default(&path, &default);
            default
        }
        Err(msg) => {
            quarantine(&path, &msg);
            write_default(&path, &default);
            default
        }
    }
}

pub fn save_favorites(root: &Path, f: &FavoritesFile) -> Result<(), AppError> {
    atomic_write(&root.join(FAVORITES_FILE), pretty(f).as_bytes())
        .map_err(|e| AppError::with_detail(codes::YTDLP_FAIL_UNKNOWN, format!("write favorites.json: {e}")))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tmp_dir(tag: &str) -> PathBuf {
        let mut p = std::env::temp_dir();
        p.push(format!(
            "nemotube-store-test-{tag}-{}-{}",
            std::process::id(),
            now_secs()
        ));
        let _ = std::fs::remove_dir_all(&p);
        std::fs::create_dir_all(&p).unwrap();
        p
    }

    #[test]
    fn safe_join_rejects_escape() {
        let root = Path::new("/tmp/root");
        assert_eq!(safe_join(root, "thumbs/a.jpg"), Some(PathBuf::from("/tmp/root/thumbs/a.jpg")));
        assert_eq!(safe_join(root, "cache/enhance/abc.json"), Some(PathBuf::from("/tmp/root/cache/enhance/abc.json")));
        assert!(safe_join(root, "../etc/passwd").is_none());
        assert!(safe_join(root, "a/../../b").is_none());
        assert!(safe_join(root, "/etc/passwd").is_none());
        assert!(safe_join(root, "").is_none());
        assert!(safe_join(root, "./").is_none());
    }

    #[test]
    fn data_root_env_override() {
        assert_eq!(
            data_root_from(Some("/tmp/x"), Some("/Users/a")),
            PathBuf::from("/tmp/x")
        );
        assert_eq!(
            data_root_from(Some("  "), Some("/Users/a")),
            PathBuf::from("/Users/a/Library/Application Support/top.wusi321.nemotube")
        );
        assert_eq!(
            data_root_from(None, Some("/Users/a")),
            PathBuf::from("/Users/a/Library/Application Support/top.wusi321.nemotube")
        );
    }

    #[test]
    #[cfg(target_os = "windows")]
    fn data_root_win_env_override() {
        assert_eq!(
            data_root_from_win(Some("C:\\tmp\\x"), Some("C:\\Users\\a\\AppData\\Roaming")),
            PathBuf::from("C:\\tmp\\x")
        );
        assert_eq!(
            data_root_from_win(None, Some("C:\\Users\\a\\AppData\\Roaming")),
            PathBuf::from("C:\\Users\\a\\AppData\\Roaming").join(APP_IDENTIFIER)
        );
    }

    #[test]
    fn atomic_write_creates_replaces_and_leaves_no_tmp() {
        let dir = tmp_dir("atomic");
        let path = dir.join("sub").join("a.json");
        atomic_write(&path, b"{\"a\":1}\n").unwrap();
        assert_eq!(std::fs::read_to_string(&path).unwrap(), "{\"a\":1}\n");
        atomic_write(&path, b"{\"a\":2}\n").unwrap();
        assert_eq!(std::fs::read_to_string(&path).unwrap(), "{\"a\":2}\n");
        assert!(!dir.join("sub").join("a.json.tmp").exists());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn create_missing_files_and_reload() {
        let root = tmp_dir("crud");
        let s = load_or_create_settings(&root);
        assert_eq!(s["schema_version"], 1);
        assert!(root.join(SETTINGS_FILE).exists());
        let lib = load_or_create_library(&root);
        assert!(lib.sources.is_empty());
        let hist = load_or_create_history(&root);
        assert!(hist.items.is_empty());
        let fav = load_or_create_favorites(&root);
        assert!(fav.items.is_empty());
        assert!(root.join(LIBRARY_FILE).exists());
        assert!(root.join(HISTORY_FILE).exists());
        assert!(root.join(FAVORITES_FILE).exists());

        // 写坏一个文件 → 重载不 panic，挪到 .corrupt 并重建
        std::fs::write(root.join(LIBRARY_FILE), "{not json").unwrap();
        let lib2 = load_or_create_library(&root);
        assert!(lib2.sources.is_empty());
        assert!(root.join("library.json.corrupt").exists());
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn load_settings_migrates_legacy_layout_native_to_classic() {
        let root = tmp_dir("legacy-layout");
        // 旧存档：shell.layout = "native"（小丑鱼旧名）+ 未知键；tube 自定义值不能丢
        let legacy = r#"{"schema_version":1,"shell":{"skin":"paper","theme":"dark","layout":"native","app_icon":"collide","keep_me":7},"tube":{"volume":55,"unknown_tube":{"nested":true}}}"#;
        std::fs::write(root.join(SETTINGS_FILE), legacy).unwrap();

        let s = load_or_create_settings(&root);
        // 读时归一：内存里已是 canonical
        assert_eq!(s["shell"]["layout"], "classic");
        // 旧存档其余设置不丢：合法值保留、未知键保留
        assert_eq!(s["shell"]["skin"], "paper");
        assert_eq!(s["shell"]["theme"], "dark");
        assert_eq!(s["shell"]["app_icon"], "collide");
        assert_eq!(s["shell"]["keep_me"], 7);
        assert_eq!(s["tube"]["volume"], 55);
        assert_eq!(s["tube"]["unknown_tube"]["nested"], true);

        // 写回 canonical：磁盘上已是 "classic"，不再有 "native"
        let disk = std::fs::read_to_string(root.join(SETTINGS_FILE)).unwrap();
        assert!(disk.contains("\"layout\": \"classic\""));
        assert!(!disk.contains("\"native\""));

        // 再次加载幂等（不会反复改写）
        let s2 = load_or_create_settings(&root);
        assert_eq!(s2["shell"]["layout"], "classic");
        assert_eq!(s2, s);
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn is_executable_checks_x_bit() {
        assert!(is_executable(Path::new("/bin/sh")));
        assert!(!is_executable(Path::new("/etc/hosts")));
        assert!(!is_executable(Path::new("/nonexistent/nope")));
    }
}
