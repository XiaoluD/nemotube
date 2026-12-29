//! libmpv 的动态加载与探测（D-20：交付形态对齐小丑鱼 2.1.4）。
//!
//! 不静态链接、不依赖 brew mpv。探测顺序（与 Nemo 二进制 strings 实证一致）：
//! 1. `<exe_dir>/lib/libmpv.dylib`
//! 2. `<exe_dir>/Frameworks/libmpv.dylib`
//! 3. `<exe_dir>/Frameworks/libmpv.2.dylib`
//! 4. `~/.nemo/mpv/opt/mpv/lib/libmpv.2.dylib`（小丑鱼下载目录，fallback）
//! 5. `/opt/homebrew/lib/libmpv.dylib`
//! 6. `/usr/local/lib/libmpv.dylib`
//!
//! 说明：app 自带的 libmpv 依赖写成 `@executable_path/../Frameworks/*.dylib`，
//! 只有当调用方本身就是 app 里的二进制时 dlopen 才能解析；单测里 `probe()`
//! 找不到是正常结果（返回 `KERNEL_UNAVAILABLE` → 域映射 `MPV_UNAVAILABLE`），不是 panic。

use std::path::{Path, PathBuf};

use crate::events::KernelError;

/// 期望的 libmpv client api 版本（Nemo 2.1.4 打包：2.6）。
pub const EXPECTED_CLIENT_API: (u16, u16) = (2, 6);

/// 候选路径（纯函数，便于单测顺序）。
#[cfg(not(target_os = "windows"))]
pub fn candidate_paths(exe_dir: &Path, home: Option<&Path>) -> Vec<PathBuf> {
    let mut v = vec![
        exe_dir.join("lib").join("libmpv.dylib"),
        exe_dir.join("Frameworks").join("libmpv.dylib"),
        exe_dir.join("Frameworks").join("libmpv.2.dylib"),
    ];
    if let Some(h) = home {
        v.push(
            h.join(".nemo")
                .join("mpv")
                .join("opt")
                .join("mpv")
                .join("lib")
                .join("libmpv.2.dylib"),
        );
    }
    v.push(PathBuf::from("/opt/homebrew/lib/libmpv.dylib"));
    v.push(PathBuf::from("/usr/local/lib/libmpv.dylib"));
    v
}

/// 候选路径（Windows）：libmpv 以 `libmpv-2.dll`（shinchiro / sourceforge mpv-dev 构建）形式
/// 随安装包放在 exe 同目录（Tauri `bundle.resources` 平铺到可执行文件旁），或 `lib/`、`resources/` 子目录。
#[cfg(target_os = "windows")]
pub fn candidate_paths(exe_dir: &Path, home: Option<&Path>) -> Vec<PathBuf> {
    let mut v = vec![
        exe_dir.join("libmpv-2.dll"),
        exe_dir.join("libmpv.dll"),
        exe_dir.join("lib").join("libmpv-2.dll"),
        exe_dir.join("resources").join("libmpv-2.dll"),
    ];
    if let Some(parent) = exe_dir.parent() {
        v.push(parent.join("libmpv-2.dll"));
    }
    if let Some(h) = home {
        v.push(
            h.join("scoop")
                .join("apps")
                .join("mpv")
                .join("current")
                .join("libmpv-2.dll"),
        );
    }
    v
}

/// 探测结果。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct MpvLib {
    pub path: PathBuf,
    pub client_api: (u16, u16),
}

impl MpvLib {
    /// client api 是否等于钉死版本（2.6）。
    pub fn is_expected(&self) -> bool {
        self.client_api == EXPECTED_CLIENT_API
    }
}

impl std::fmt::Display for MpvLib {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(
            f,
            "{} (client api {}.{})",
            self.path.display(),
            self.client_api.0,
            self.client_api.1
        )
    }
}

/// 按候选列表逐个尝试 dlopen；全失败 → `KERNEL_UNAVAILABLE`。
pub fn probe_in(candidates: &[PathBuf]) -> Result<MpvLib, KernelError> {
    for p in candidates {
        if !p.exists() {
            continue;
        }
        if let Ok(lib) = unsafe { load_one(p) } {
            return Ok(lib);
        }
    }
    Err(KernelError::Unavailable)
}

/// 按默认顺序探测（app 内 → ~/.nemo → homebrew → /usr/local）。
///
/// M1 增补两处（不改 `candidate_paths` 的顺序断言）：
/// - **macOS app bundle 真实布局**：`Contents/MacOS/<exe>` 的依赖在 `Contents/Frameworks/`
///   （= `<exe_dir>/../Frameworks/libmpv.2.dylib`）；dev 二进制在 `src-tauri/target/debug/nemotube`
///   时同一相对路径解析到 `src-tauri/target/Frameworks/`（`scripts/dev-mpv.sh` 准备）。
/// - 开发/测试专用 `NEMO_LIBMPV_PATH` 环境变量（显式指定一个 libmpv 路径，最先尝试）。
pub fn probe() -> Result<MpvLib, KernelError> {
    if let Some(p) = std::env::var_os("NEMO_LIBMPV_PATH") {
        if let Ok(lib) = unsafe { load_one(Path::new(&p)) } {
            return Ok(lib);
        }
    }
    let exe = std::env::current_exe().ok();
    let exe_dir = exe
        .as_deref()
        .and_then(Path::parent)
        .map(Path::to_path_buf)
        .unwrap_or_else(|| PathBuf::from("."));
    if let Some(parent) = exe_dir.parent() {
        let p = parent.join("Frameworks").join("libmpv.2.dylib");
        if p.exists() {
            if let Ok(lib) = unsafe { load_one(&p) } {
                return Ok(lib);
            }
        }
    }
    let home = std::env::var_os("HOME")
        .or_else(|| std::env::var_os("USERPROFILE"))
        .map(PathBuf::from);
    probe_in(&candidate_paths(&exe_dir, home.as_deref()))
}

/// 只判断可用与否（`yt_probe.mpv.ok`）。
pub fn available() -> bool {
    probe().is_ok()
}

unsafe fn load_one(path: &Path) -> Result<MpvLib, String> {
    let lib = libloading::Library::new(path).map_err(|e| e.to_string())?;
    let f: libloading::Symbol<unsafe extern "C" fn() -> u64> = lib
        .get(b"mpv_client_api_version\0")
        .map_err(|e| e.to_string())?;
    let raw = f();
    let api = (((raw >> 16) & 0xFFFF) as u16, (raw & 0xFFFF) as u16);
    // 句柄交给调用方（内核实例持有直到进程结束）；这里只做探测，不重复 dlclose。
    std::mem::forget(lib);
    Ok(MpvLib {
        path: path.to_path_buf(),
        client_api: api,
    })
}
