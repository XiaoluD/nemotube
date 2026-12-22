//! libmpv 实例层（M1）：dlopen 加载 libmpv → 创建实例 → 10 个 op → 8 个桥事件。
//!
//! 与契约（`docs/KERNEL-CONTRACT.md` r2 / `docs/kernel-contract.json`）的对应：
//! - op：`play / stop / pause / seek / set_volume / set_option / get_option / media / geometry / pip`
//! - 事件：`Ready / Loaded / FirstFrame / TimePos / Paused / Eof / LoadFailed / GeometryAck`
//! - 错误码：`Unavailable / LoadFailed / NoFirstFrame / BadMedia`
//!
//! 实现口径（M1）：
//! - **输出**：默认 `vo=gpu`（libmpv 自建播放窗口，M1 先让画面/声音真实可用）；可用环境变量
//!   `NEMO_MPV_VO` 覆盖（如测试时 `NEMO_MPV_VO=null`）。M1.5 再换 `mpv_render_context` 嵌进
//!   宿主窗口（`gl.rs / view.rs`），本文件 API 不变。
//! - **首帧**：`docs/SPIKE-2026-12-22.md` ⑤ 实测第 1 帧是黑帧。M1 口径：`FILE_LOADED` 之后
//!   第 2 次 `time-pos` 回调才判 `FirstFrame`（≈ 跳过黑帧），`ms` 从 `play()` 起算。
//! - **15s 无首帧**：`play()` 起独立计时线程；超时 → `stop` + `LoadFailed{NoFirstFrame, detail}`
//!   并递增 epoch（等价 `load_seq`：旧 load 的迟到事件全部作废）。
//! - **单次 load 的选项**：`MediaSpec.mpv_options` 在 `play()` 前写成 mpv 选项、`stop()` / 下次
//!   `play()` 先清回默认（`ytdl_hook.lua` 只读全局 options，`file-local-options/*` 对它不可见
//!   ——M1 实测；语义与契约 §4「只对本次 load 生效、stop 清空」一致）。
//! - **日志环形缓冲**：接 `log-message` 回调（`request_log_messages("v")`），保留 64 行，
//!   `play()` 时清空；`detail` 取样交给 `detail::collect_detail`（§6.1）。
//!
//! 硬约束 H2：不含任何域逻辑，不读设置文件。

use std::ffi::{CStr, CString};
use std::os::raw::{c_char, c_int, c_void};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::mpsc::Sender;
use std::sync::{Arc, Mutex};
use std::time::Instant;

use libloading::Library;
use serde::{Deserialize, Serialize};

use crate::contract::LIMITS;
use crate::detail::{collect_detail, LogRing};
use crate::events::{KernelError, KernelEvent};
use crate::spec::{validate_set_option, MediaSpec, PlayerConfig};

type MpvHandle = *mut c_void;

// ---- mpv 常量（值与 ~/.nemo/mpv/opt/mpv/include/mpv/client.h 对齐）----
const MPV_EVENT_NONE: c_int = 0;
const MPV_EVENT_SHUTDOWN: c_int = 1;
const MPV_EVENT_LOG_MESSAGE: c_int = 2;
const MPV_EVENT_END_FILE: c_int = 7;
const MPV_EVENT_FILE_LOADED: c_int = 8;
const MPV_EVENT_PROPERTY_CHANGE: c_int = 22;

const MPV_FORMAT_FLAG: c_int = 3;
const MPV_FORMAT_DOUBLE: c_int = 5;

const END_FILE_EOF: c_int = 0;
const END_FILE_ERROR: c_int = 4;

// ---- mpv 事件结构（repr(C)，字段顺序 = client.h）----
#[repr(C)]
struct MpvEventProperty {
    name: *const c_char,
    format: c_int,
    data: *mut c_void,
}

#[repr(C)]
struct MpvEventLogMessage {
    prefix: *const c_char,
    level: *const c_char,
    text: *const c_char,
    log_level: c_int,
}

#[repr(C)]
struct MpvEventEndFile {
    reason: c_int,
    error: c_int,
    playlist_entry_id: i64,
    playlist_insert_id: i64,
    playlist_insert_num_entries: c_int,
}

#[repr(C)]
struct MpvEvent {
    event_id: c_int,
    error: c_int,
    reply_userdata: u64,
    data: *mut c_void,
}

// ---- 函数表（dlopen 后一次性取出）----
struct Api {
    _lib: Library,
    create: unsafe extern "C" fn() -> MpvHandle,
    initialize: unsafe extern "C" fn(MpvHandle) -> c_int,
    terminate_destroy: unsafe extern "C" fn(MpvHandle),
    set_option_string: unsafe extern "C" fn(MpvHandle, *const c_char, *const c_char) -> c_int,
    set_property_string: unsafe extern "C" fn(MpvHandle, *const c_char, *const c_char) -> c_int,
    get_property_string: unsafe extern "C" fn(MpvHandle, *const c_char) -> *mut c_char,
    free: unsafe extern "C" fn(*mut c_void),
    observe_property: unsafe extern "C" fn(MpvHandle, u64, *const c_char, c_int) -> c_int,
    request_log_messages: unsafe extern "C" fn(MpvHandle, *const c_char) -> c_int,
    wait_event: unsafe extern "C" fn(MpvHandle, f64) -> *mut MpvEvent,
    command: unsafe extern "C" fn(MpvHandle, *const *const c_char) -> c_int,
    error_string: unsafe extern "C" fn(c_int) -> *const c_char,
}

unsafe impl Send for Api {}
unsafe impl Sync for Api {}

impl Api {
    /// 用 `ffi::probe()` 找到的路径懒加载整张函数表；缺任一符号 = 不可用。
    fn load(path: &std::path::Path) -> Result<Api, KernelError> {
        unsafe {
            let lib = Library::new(path).map_err(|_| KernelError::Unavailable)?;
            macro_rules! sym {
                ($name:literal, $ty:ty) => {{
                    let s: libloading::Symbol<$ty> =
                        lib.get(concat!($name, "\0").as_bytes()).map_err(|_| KernelError::Unavailable)?;
                    *s
                }};
            }
            let api = Api {
                create: sym!("mpv_create", unsafe extern "C" fn() -> MpvHandle),
                initialize: sym!("mpv_initialize", unsafe extern "C" fn(MpvHandle) -> c_int),
                terminate_destroy: sym!("mpv_terminate_destroy", unsafe extern "C" fn(MpvHandle)),
                set_option_string: sym!(
                    "mpv_set_option_string",
                    unsafe extern "C" fn(MpvHandle, *const c_char, *const c_char) -> c_int
                ),
                set_property_string: sym!(
                    "mpv_set_property_string",
                    unsafe extern "C" fn(MpvHandle, *const c_char, *const c_char) -> c_int
                ),
                get_property_string: sym!(
                    "mpv_get_property_string",
                    unsafe extern "C" fn(MpvHandle, *const c_char) -> *mut c_char
                ),
                free: sym!("mpv_free", unsafe extern "C" fn(*mut c_void)),
                observe_property: sym!(
                    "mpv_observe_property",
                    unsafe extern "C" fn(MpvHandle, u64, *const c_char, c_int) -> c_int
                ),
                request_log_messages: sym!(
                    "mpv_request_log_messages",
                    unsafe extern "C" fn(MpvHandle, *const c_char) -> c_int
                ),
                wait_event: sym!(
                    "mpv_wait_event",
                    unsafe extern "C" fn(MpvHandle, f64) -> *mut MpvEvent
                ),
                command: sym!(
                    "mpv_command",
                    unsafe extern "C" fn(MpvHandle, *const *const c_char) -> c_int
                ),
                error_string: sym!("mpv_error_string", unsafe extern "C" fn(c_int) -> *const c_char),
                _lib: lib,
            };
            Ok(api)
        }
    }
}

/// `media` op 的快照（`MediaSnapshot`）。
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct MediaSnapshot {
    pub duration: f64,
    pub width: u32,
    pub height: u32,
    pub vcodec: String,
    pub acodec: String,
    pub pos: f64,
    pub paused: bool,
}

/// `geometry` op 入参（M1：只记录 + ack；嵌入渲染在 M1.5 接入 gl/view）。
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
pub struct Geometry {
    pub l: f32,
    pub t: f32,
    pub r: f32,
    pub b: f32,
    pub host_w: u32,
    pub host_h: u32,
    pub epoch: u64,
}

/// 事件线程与命令线程共享的负载状态。
struct Shared {
    ring: Mutex<LogRing>,
    /// load_seq 等价物：play/stop/超时都会 +1；迟到事件按 epoch 丢弃。
    epoch: AtomicU64,
    /// 当前有一次 load 正在进行（play 置 true；eof / 失败 / stop 置 false）。
    active: AtomicBool,
    /// 首帧已出（timeout 线程与事件线程都看它）。
    first_frame_done: AtomicBool,
    /// play() 起始时刻（ms 计时基准）。
    started: Mutex<Option<Instant>>,
    /// FILE_LOADED 之后的 time-pos 回调计数（黑帧不计：第 2 次才判首帧）。
    frame_ticks: AtomicU64,
    /// FILE_LOADED 已到达。
    loaded: AtomicBool,
}

/// libmpv 播放器实例（一个进程一个；`AppState` 持有）。
pub struct MpvPlayer {
    api: Arc<Api>,
    ctx: usize, // *mut c_void；mpv 的 handle 跨线程安全（client API 线程安全）
    shared: Arc<Shared>,
    tx: Sender<KernelEvent>,
}

unsafe impl Send for MpvPlayer {}
unsafe impl Sync for MpvPlayer {}

// ---- 小工具 ----
fn cs(s: &str) -> Option<CString> {
    CString::new(s).ok()
}

fn set_opt(api: &Api, ctx: MpvHandle, name: &str, value: &str) -> c_int {
    let (Some(n), Some(v)) = (cs(name), cs(value)) else {
        return -1;
    };
    unsafe { (api.set_option_string)(ctx, n.as_ptr(), v.as_ptr()) }
}

fn set_prop(api: &Api, ctx: MpvHandle, name: &str, value: &str) -> c_int {
    let (Some(n), Some(v)) = (cs(name), cs(value)) else {
        return -1;
    };
    unsafe { (api.set_property_string)(ctx, n.as_ptr(), v.as_ptr()) }
}

fn get_prop(api: &Api, ctx: MpvHandle, name: &str) -> Option<String> {
    let n = cs(name)?;
    let p = unsafe { (api.get_property_string)(ctx, n.as_ptr()) };
    if p.is_null() {
        return None;
    }
    let s = unsafe { CStr::from_ptr(p) }.to_string_lossy().into_owned();
    unsafe { (api.free)(p as *mut c_void) };
    Some(s)
}

fn cmd(api: &Api, ctx: MpvHandle, args: &[&str]) -> c_int {
    let cs_args: Vec<CString> = args.iter().filter_map(|a| cs(a)).collect();
    if cs_args.len() != args.len() {
        return -1;
    }
    let mut ptrs: Vec<*const c_char> = cs_args.iter().map(|c| c.as_ptr()).collect();
    ptrs.push(std::ptr::null());
    unsafe { (api.command)(ctx, ptrs.as_ptr()) }
}

fn parse_f(s: Option<String>) -> f64 {
    s.and_then(|v| v.trim().parse::<f64>().ok()).filter(|v| v.is_finite()).unwrap_or(0.0)
}

fn parse_u(s: Option<String>) -> u32 {
    s.and_then(|v| v.trim().parse::<f64>().ok()).unwrap_or(0.0).max(0.0) as u32
}

impl MpvPlayer {
    /// 探测 libmpv → 建实例 → init → 观察属性 → 起事件线程 → 发 `kernel:ready`。
    pub fn new(cfg: PlayerConfig, tx: Sender<KernelEvent>) -> Result<Self, KernelError> {
        let probed = crate::ffi::probe()?;
        let api = Arc::new(Api::load(&probed.path)?);
        let ctx = unsafe { (api.create)() };
        if ctx.is_null() {
            return Err(KernelError::Unavailable);
        }

        // 初始化前选项（调优与无副作用）
        let vo = std::env::var("NEMO_MPV_VO").unwrap_or_else(|_| "gpu".into());
        let mut opts: Vec<(&str, String)> = vec![
            ("config", "no".into()),
            ("terminal", "no".into()),
            ("input-default-bindings", "no".into()),
            ("input-vo-keyboard", "no".into()),
            ("osc", "no".into()),
            ("osd-level", "0".into()),
            ("msg-level", "all=v".into()),
            ("idle", "yes".into()),
            ("keep-open", "no".into()),
            // 注意：不要在 init 时设全局 `ytdl=no` —— ytdl_hook.lua 在脚本加载时按该选项决定
            // 是否注册 on_load 钩子；全局关掉后 file-local 的 ytdl=yes 也不会再触发钩子。
            // 是否走 ytdl 由每次 load 前 `apply_load_options` 的全局 `ytdl` 决定，stop 后清回 no。
            ("really-quiet", "no".into()),
            ("title", "NemoTube".into()),
            ("vo", vo.clone()),
            ("hwdec", cfg.hwdec.clone()),
            ("volume", format!("{:.1}", cfg.volume)),
            ("cache", "yes".into()),
            ("cache-secs", cfg.cache_secs.to_string()),
        ];
        if vo != "null" {
            opts.push(("force-window", "yes".into()));
        }
        for (k, v) in &opts {
            // 单选项设失败不算致命（例如版本差异下 vo=gpu 的别名）；继续 init。
            let _ = set_opt(&api, ctx, k, v);
        }

        let rc = unsafe { (api.initialize)(ctx) };
        if rc < 0 {
            unsafe { (api.terminate_destroy)(ctx) };
            return Err(KernelError::Unavailable);
        }

        // 接日志 + 观察属性（time-pos / pause）
        if let Some(level) = cs("v") {
            unsafe { (api.request_log_messages)(ctx, level.as_ptr()) };
        }
        if let Some(name) = cs("time-pos") {
            unsafe { (api.observe_property)(ctx, 1, name.as_ptr(), MPV_FORMAT_DOUBLE) };
        }
        if let Some(name) = cs("pause") {
            unsafe { (api.observe_property)(ctx, 2, name.as_ptr(), MPV_FORMAT_FLAG) };
        }

        let shared = Arc::new(Shared {
            ring: Mutex::new(LogRing::new()),
            epoch: AtomicU64::new(0),
            active: AtomicBool::new(false),
            first_frame_done: AtomicBool::new(false),
            started: Mutex::new(None),
            frame_ticks: AtomicU64::new(0),
            loaded: AtomicBool::new(false),
        });

        // 事件线程：mpv_wait_event → KernelEvent（只由宿主 bridge 消费）
        {
            let api = api.clone();
            let shared = shared.clone();
            let tx = tx.clone();
            let ctx_addr = ctx as usize;
            std::thread::Builder::new()
                .name("nemo-mpv-events".into())
                .spawn(move || {
                    event_loop(&api, ctx_addr as MpvHandle, &shared, &tx);
                })
                .map_err(|_| KernelError::Unavailable)?;
        }

        let _ = tx.send(KernelEvent::Ready);

        Ok(Self {
            api,
            ctx: ctx as usize,
            shared,
            tx,
        })
    }

    /// 探测到的 libmpv 路径（`yt_kernel_info`/日志用）。
    pub fn lib_path() -> Option<std::path::PathBuf> {
        crate::ffi::probe().ok().map(|p| p.path)
    }

    /// `play(MediaSpec)`：校验 → 清环形缓冲/epoch → 下发 file-local 选项 → loadfile。
    pub fn play(&self, spec: &MediaSpec) -> Result<(), KernelError> {
        spec.validate().map_err(|_| KernelError::BadMedia)?;

        // 新 load_seq：旧 load 的迟到事件全部作废
        let epoch = self.shared.epoch.fetch_add(1, Ordering::SeqCst) + 1;
        self.shared.first_frame_done.store(false, Ordering::SeqCst);
        self.shared.frame_ticks.store(0, Ordering::SeqCst);
        self.shared.loaded.store(false, Ordering::SeqCst);
        if let Ok(mut r) = self.shared.ring.lock() {
            r.clear();
        }
        if let Ok(mut s) = self.shared.started.lock() {
            *s = Some(Instant::now());
        }
        self.shared.active.store(true, Ordering::SeqCst);

        let ctx = self.ctx as MpvHandle;
        // 本次 load 的选项（见 apply_load_options 注释：ytdl_hook 是 Lua 脚本读全局 options，
        // file-local-options 对脚本不可见，故 play 前写全局、stop/下次 play 先清空）。
        self.apply_load_options(spec);

        let rc = cmd(&self.api, ctx, &["loadfile", spec.url.as_str(), "replace"]);
        if rc < 0 {
            self.shared.active.store(false, Ordering::SeqCst);
            return Err(KernelError::LoadFailed);
        }

        // 15s 无首帧计时线程
        {
            let api = self.api.clone();
            let shared = self.shared.clone();
            let tx = self.tx.clone();
            let ctx_addr = ctx as usize;
            let _ = std::thread::Builder::new()
                .name("nemo-mpv-ff-timeout".into())
                .spawn(move || first_frame_watchdog(api, ctx_addr, shared, tx, epoch));
        }
        Ok(())
    }

    /// `stop`：停播 + 清 load_seq（epoch+1）+ 停首帧计时。
    pub fn stop(&self) {
        self.shared.active.store(false, Ordering::SeqCst);
        self.shared.first_frame_done.store(true, Ordering::SeqCst);
        self.shared.epoch.fetch_add(1, Ordering::SeqCst);
        let ctx = self.ctx as MpvHandle;
        let _ = cmd(&self.api, ctx, &["stop"]);
        self.reset_load_options();
    }

    /// 把本次 load 的选项写为 mpv 全局选项（契约 §4 语义：只对本次 load 生效、stop 清空）。
    ///
    /// 为什么不是 `file-local-options/*`：M1 实测（2026-12-22，小丑鱼内嵌 libmpv 2.6）
    /// `mpv_set_property("file-local-options/ytdl-format", …)` 返回 0，但 `ytdl_hook.lua`
    /// 在 on_load 里读的是全局 `options/ytdl-*`，看不到 file-local 值（yt-dlp 仍按默认
    /// format 启动且没有 --proxy）。因此改为「play 前写全局 → stop / 下次 play 先清回默认」，
    /// 行为等价于 file-local（同一时刻只有一次 load，不并发）。
    fn apply_load_options(&self, spec: &MediaSpec) {
        let ctx = self.ctx as MpvHandle;
        // 先清上一次 load 的选项。**不要动全局 ytdl**（M1 实测：在 loadfile 前把 `ytdl`
        // 设成 no 会让 ytdl_hook 的 on_load 钩子被移除/不生效，哪怕随后再设回 yes）。
        // 非 ytdl 的 load（direct 引擎走 127.0.0.1）不会命中 ytdl_hook 的白名单 URL，本来就不会触发。
        let _ = set_prop(&self.api, ctx, "http-proxy", "");
        let _ = set_prop(&self.api, ctx, "ytdl-raw-options", "");
        let _ = set_prop(&self.api, ctx, "ytdl-format", "");
        let _ = set_prop(&self.api, ctx, "http-header-fields", "");
        let _ = set_prop(&self.api, ctx, "start", "none");
        if let Some(t) = spec.start_at {
            let _ = set_prop(&self.api, ctx, "start", &format!("{t:.3}"));
        }
        let mut headers: Option<String> = None;
        for (k, v) in &spec.mpv_options {
            let _ = set_prop(&self.api, ctx, k, v);
            if k == "http-header-fields" {
                headers = Some(v.clone());
            }
        }
        // headers 与 http-header-fields 合并（headers 追加在后，契约 §4）
        if !spec.headers.is_empty() {
            let extra = spec
                .headers
                .iter()
                .map(|(k, v)| format!("{k}: {v}"))
                .collect::<Vec<_>>()
                .join(",");
            let merged = match headers {
                Some(e) if !e.trim().is_empty() => format!("{e},{extra}"),
                _ => extra,
            };
            let _ = set_prop(&self.api, ctx, "http-header-fields", &merged);
        }
    }

    /// 清回默认：代理 / raw-options / format / headers 空、start=none（不动 `ytdl`，见上）。
    fn reset_load_options(&self) {
        let ctx = self.ctx as MpvHandle;
        let _ = set_prop(&self.api, ctx, "http-proxy", "");
        let _ = set_prop(&self.api, ctx, "ytdl-raw-options", "");
        let _ = set_prop(&self.api, ctx, "ytdl-format", "");
        let _ = set_prop(&self.api, ctx, "http-header-fields", "");
        let _ = set_prop(&self.api, ctx, "start", "none");
    }

    /// `pause(bool)` → 设 `pause` 属性；`Paused` 事件由属性观察回调发出（不重复发）。
    pub fn pause(&self, paused: bool) {
        let ctx = self.ctx as MpvHandle;
        let _ = set_prop(&self.api, ctx, "pause", if paused { "yes" } else { "no" });
    }

    /// `seek(f64)`：绝对秒；越界由 mpv clamp（内核不 clamp，按契约）。
    pub fn seek(&self, pos: f64) {
        if !pos.is_finite() {
            return;
        }
        let ctx = self.ctx as MpvHandle;
        let _ = cmd(&self.api, ctx, &["seek", &format!("{pos:.3}"), "absolute"]);
    }

    /// `set_volume(0–100)`。
    pub fn set_volume(&self, volume: f64) {
        if !volume.is_finite() {
            return;
        }
        let v = volume.clamp(0.0, 100.0);
        let ctx = self.ctx as MpvHandle;
        let _ = set_prop(&self.api, ctx, "volume", &format!("{v:.1}"));
    }

    /// `set_option(key, value)`（白名单 4 key：hwdec / vf / ytdl-format / cache-secs）。
    pub fn set_option(&self, key: &str, value: &str) -> Result<(), KernelError> {
        validate_set_option(key, value).map_err(|_| KernelError::BadMedia)?;
        let ctx = self.ctx as MpvHandle;
        let rc = set_prop(&self.api, ctx, key, value);
        if rc < 0 {
            Err(KernelError::BadMedia)
        } else {
            Ok(())
        }
    }

    /// `get_option(key)`：同 set_option 白名单；未知 key → None。
    pub fn get_option(&self, key: &str) -> Option<String> {
        if !crate::contract::SET_OPTION_ALLOWLIST.contains(&key) {
            return None;
        }
        let ctx = self.ctx as MpvHandle;
        get_prop(&self.api, ctx, key)
    }

    /// `media` 快照。
    pub fn media(&self) -> MediaSnapshot {
        let ctx = self.ctx as MpvHandle;
        let paused = get_prop(&self.api, ctx, "pause")
            .map(|v| v == "yes" || v == "true")
            .unwrap_or(false);
        MediaSnapshot {
            duration: parse_f(get_prop(&self.api, ctx, "duration")),
            width: parse_u(get_prop(&self.api, ctx, "width")),
            height: parse_u(get_prop(&self.api, ctx, "height")),
            vcodec: get_prop(&self.api, ctx, "video-codec").unwrap_or_default(),
            acodec: get_prop(&self.api, ctx, "audio-codec").unwrap_or_default(),
            pos: parse_f(get_prop(&self.api, ctx, "time-pos")),
            paused,
        }
    }

    /// `geometry`：M1 只发 `GeometryAck`（嵌入渲染 M1.5 落地后接 `gl.rs/view.rs`）。
    pub fn geometry(&self, g: Geometry) -> Result<(), KernelError> {
        let _ = (g.l, g.t, g.r, g.b, g.host_w, g.host_h);
        let _ = self.tx.send(KernelEvent::GeometryAck { epoch: g.epoch });
        Ok(())
    }

    /// `pip(bool)`：M1 用 mpv `ontop` 近似（窗口置顶由宿主负责）。
    pub fn pip(&self, on: bool) {
        let ctx = self.ctx as MpvHandle;
        let _ = set_prop(&self.api, ctx, "ontop", if on { "yes" } else { "no" });
    }
}

impl Drop for MpvPlayer {
    fn drop(&mut self) {
        let ctx = self.ctx as MpvHandle;
        unsafe { (self.api.terminate_destroy)(ctx) };
    }
}

/// 15s 无首帧守门（契约 §6：超时后内核自行 stop 并发 `load-failed`）。
fn first_frame_watchdog(
    api: Arc<Api>,
    ctx_addr: usize,
    shared: Arc<Shared>,
    tx: Sender<KernelEvent>,
    epoch: u64,
) {
    let start = Instant::now();
    let timeout = std::time::Duration::from_millis(LIMITS.first_frame_timeout_ms as u64);
    loop {
        std::thread::sleep(std::time::Duration::from_millis(100));
        if shared.epoch.load(Ordering::SeqCst) != epoch {
            return; // 被 stop / 新 play 取代
        }
        if shared.first_frame_done.load(Ordering::SeqCst) {
            return;
        }
        if start.elapsed() >= timeout {
            let detail = {
                let ring = shared.ring.lock().unwrap_or_else(|e| e.into_inner());
                let p = format!(
                    "no-first-frame after {}ms; ",
                    LIMITS.first_frame_timeout_ms
                );
                collect_detail(ring.lines(), None, Some(&p))
            };
            shared.epoch.fetch_add(1, Ordering::SeqCst);
            shared.active.store(false, Ordering::SeqCst);
            shared.first_frame_done.store(true, Ordering::SeqCst);
            let ctx = ctx_addr as MpvHandle;
            let _ = cmd(&api, ctx, &["stop"]);
            let _ = tx.send(KernelEvent::LoadFailed {
                code: KernelError::NoFirstFrame,
                detail,
            });
            return;
        }
    }
}

/// 事件线程：`mpv_wait_event` → `KernelEvent`。
fn event_loop(api: &Arc<Api>, ctx: MpvHandle, shared: &Arc<Shared>, tx: &Sender<KernelEvent>) {
    let mut pause_primed = false;
    // 契约：kernel:time-pos 4Hz。mpv 的 time-pos 观察回调实测约 24–30Hz，这里节流到 250ms。
    let mut last_tp: Option<Instant> = None;
    loop {
        let ev_ptr = unsafe { (api.wait_event)(ctx, 0.2) };
        if ev_ptr.is_null() {
            continue;
        }
        let ev = unsafe { &*ev_ptr };
        match ev.event_id {
            MPV_EVENT_NONE => continue,
            MPV_EVENT_SHUTDOWN => break,
            MPV_EVENT_LOG_MESSAGE => {
                if ev.data.is_null() {
                    continue;
                }
                let m = unsafe { &*(ev.data as *const MpvEventLogMessage) };
                let prefix = unsafe { cstr_or_empty(m.prefix) };
                let text = unsafe { cstr_or_empty(m.text) };
                let line = format!("[{prefix}] {}", text.trim_end());
                if std::env::var_os("NEMO_MPV_DEBUG_LOG").is_some() {
                    eprintln!("[mpvlog] {line}");
                }
                if let Ok(mut ring) = shared.ring.lock() {
                    ring.push(line);
                }
            }
            MPV_EVENT_FILE_LOADED => {
                if !shared.active.load(Ordering::SeqCst) {
                    continue;
                }
                shared.loaded.store(true, Ordering::SeqCst);
                let duration = parse_f(get_prop(api, ctx, "duration"));
                let width = parse_u(get_prop(api, ctx, "width"));
                let height = parse_u(get_prop(api, ctx, "height"));
                let vcodec = get_prop(api, ctx, "video-codec").unwrap_or_default();
                let acodec = get_prop(api, ctx, "audio-codec").unwrap_or_default();
                let _ = tx.send(KernelEvent::Loaded {
                    duration,
                    width,
                    height,
                    vcodec,
                    acodec,
                });
            }
            MPV_EVENT_PROPERTY_CHANGE => {
                if ev.data.is_null() {
                    continue;
                }
                let p = unsafe { &*(ev.data as *const MpvEventProperty) };
                if p.name.is_null() {
                    continue;
                }
                let name = unsafe { CStr::from_ptr(p.name) }.to_string_lossy();
                match name.as_ref() {
                    "time-pos" => {
                        if p.format != MPV_FORMAT_DOUBLE || p.data.is_null() {
                            continue;
                        }
                        let pos = unsafe { *(p.data as *const f64) };
                        if !shared.active.load(Ordering::SeqCst) {
                            continue;
                        }
                        // 首帧：FILE_LOADED 之后第 2 次 time-pos（黑帧不计，SPIKE ⑤）
                        if shared.loaded.load(Ordering::SeqCst)
                            && !shared.first_frame_done.load(Ordering::SeqCst)
                        {
                            let n = shared.frame_ticks.fetch_add(1, Ordering::SeqCst) + 1;
                            if n >= 2 {
                                shared.first_frame_done.store(true, Ordering::SeqCst);
                                let ms = shared
                                    .started
                                    .lock()
                                    .ok()
                                    .and_then(|g| *g)
                                    .map(|s| s.elapsed().as_millis() as u32)
                                    .unwrap_or(0);
                                let _ = tx.send(KernelEvent::FirstFrame { ms });
                            }
                        }
                        let now = Instant::now();
                        let due = last_tp
                            .map(|t| now.duration_since(t) >= std::time::Duration::from_millis(250))
                            .unwrap_or(true);
                        if due {
                            last_tp = Some(now);
                            let _ = tx.send(KernelEvent::TimePos { pos });
                        }
                    }
                    "pause" => {
                        if p.format != MPV_FORMAT_FLAG || p.data.is_null() {
                            continue;
                        }
                        let v = unsafe { *(p.data as *const c_int) } != 0;
                        if !pause_primed {
                            // observe 注册时 mpv 会回一次当前值：丢弃，避免开场假事件
                            pause_primed = true;
                            continue;
                        }
                        let _ = tx.send(KernelEvent::Paused(v));
                    }
                    _ => {}
                }
            }
            MPV_EVENT_END_FILE => {
                if ev.data.is_null() {
                    continue;
                }
                let e = unsafe { &*(ev.data as *const MpvEventEndFile) };
                let active = shared.active.load(Ordering::SeqCst);
                match e.reason {
                    END_FILE_EOF => {
                        if active {
                            shared.active.store(false, Ordering::SeqCst);
                            let _ = tx.send(KernelEvent::Eof);
                        }
                    }
                    END_FILE_ERROR => {
                        if active {
                            shared.active.store(false, Ordering::SeqCst);
                            let es = unsafe {
                                let p = (api.error_string)(e.error);
                                if p.is_null() {
                                    String::new()
                                } else {
                                    CStr::from_ptr(p).to_string_lossy().into_owned()
                                }
                            };
                            let reason = format!("error {} {}", e.error, es).trim().to_string();
                            let detail = {
                                let ring = shared.ring.lock().unwrap_or_else(|e| e.into_inner());
                                collect_detail(ring.lines(), Some(&reason), None)
                            };
                            let _ = tx.send(KernelEvent::LoadFailed {
                                code: KernelError::LoadFailed,
                                detail,
                            });
                        }
                    }
                    _ => {}
                }
            }
            _ => {}
        }
    }
}

unsafe fn cstr_or_empty(p: *const c_char) -> String {
    if p.is_null() {
        String::new()
    } else {
        CStr::from_ptr(p).to_string_lossy().into_owned()
    }
}
