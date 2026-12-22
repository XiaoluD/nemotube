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
//! - **load 身份（load_seq 落地）**：每条事件都带 `TaggedEvent.epoch`；此外 mpv 给每个
//!   playlist entry 一个递增 id（`START_FILE` / `END_FILE` 都带 `playlist_entry_id`），
//!   事件循环按它判定「这条 END_FILE 属于哪次 load」——旧 load 迟到的 `END_FILE(ERROR)`
//!   不会算到新 load 头上（真机复现见 `docs/reviews/qa-m1.md` §3.5）。
//!
//! 硬约束 H2：不含任何域逻辑，不读设置文件。

use std::ffi::{CStr, CString};
use std::os::raw::{c_char, c_int, c_void};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::mpsc::Sender;
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::Instant;

use libloading::Library;
use serde::{Deserialize, Serialize};

use crate::contract::LIMITS;
use crate::detail::{collect_detail, LogRing};
use crate::events::{KernelError, KernelEvent, TaggedEvent};
use crate::spec::{validate_set_option, MediaSpec, PlayerConfig};

type MpvHandle = *mut c_void;

// ---- mpv 常量（值与 ~/.nemo/mpv/opt/mpv/include/mpv/client.h 对齐）----
const MPV_EVENT_NONE: c_int = 0;
const MPV_EVENT_SHUTDOWN: c_int = 1;
const MPV_EVENT_LOG_MESSAGE: c_int = 2;
const MPV_EVENT_START_FILE: c_int = 6;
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
struct MpvEventStartFile {
    playlist_entry_id: i64,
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

/// 当前 load 的身份：`epoch`（= 契约的 load_seq）+ 这次 load 在 mpv 里的 playlist entry id。
///
/// 为什么光有 `epoch` 不够：`epoch` 只区分「`play()` 的先后」，区分不了「这条 mpv 事件属于哪次
/// load」——旧 load 的 `END_FILE(ERROR)` 可能在新 `play()` 之后才从 mpv 事件队列里出来
/// （真机复现：`docs/reviews/qa-m1.md` §3.5，A 解析中点 B，A 的错误 11s 后落地打死 B）。
/// mpv 给每个 playlist entry 分配递增 id 并在 `START_FILE` / `END_FILE` 里带上它，事件循环
/// 用它在事件侧做归属判定。
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
struct LoadState {
    /// 当前 load 的序号；`0` = 当前没有 load（stop / 尚未 play / 已结算）。
    epoch: u64,
    /// 当前 load 的 playlist entry id（`START_FILE` 绑上来）；`None` = 尚未绑定。
    entry: Option<i64>,
    /// `false` = 这个 mpv 不给 playlist_entry_id（旧版 / 异常路径）→ 退回「当前 load 就认」。
    ids_ok: bool,
}

impl Default for LoadState {
    fn default() -> Self {
        Self { epoch: 0, entry: None, ids_ok: true }
    }
}

impl LoadState {
    /// 新 load 下发（`play()`）：换序号、清旧绑定。
    fn start(&mut self, epoch: u64) {
        self.epoch = epoch;
        self.entry = None;
    }

    /// `stop()` / 结算：当前没有 load。
    fn clear(&mut self) {
        self.epoch = 0;
        self.entry = None;
    }

    /// `START_FILE`：把这次 load 绑到 mpv 的 entry 上。epoch 为 0（无 load）时不动。
    fn bind_start(&mut self, entry_id: i64) {
        if self.epoch == 0 {
            return;
        }
        if entry_id > 0 {
            self.entry = Some(entry_id);
        } else {
            // 这个 libmpv 没有 entry id：退回旧行为（只按 epoch 判）
            self.entry = None;
            self.ids_ok = false;
        }
    }

    /// 「当前有一次进行中的 load」：`FILE_LOADED` / `time-pos` / `paused` 的闸门。
    fn is_active(&self) -> bool {
        self.epoch > 0 && (self.entry.is_some() || !self.ids_ok)
    }

    /// 这条 `END_FILE`（eof / error）是不是当前 load 的。
    fn owns_end_file(&self, entry_id: i64) -> bool {
        if self.epoch == 0 {
            return false;
        }
        if !self.ids_ok {
            return true; // 没有 entry id 可用 → 退回「当前 load 就认」
        }
        match (self.entry, entry_id) {
            // 两个 id 都在：严格比对（迟到的旧 entry 一律丢）
            (Some(cur), id) if id > 0 => cur == id,
            // 当前 load 已绑定、事件不带 id：无法证明是旧的 → 按当前 load 处理（不误杀真错误）
            (Some(_), _) => true,
            // 当前 load 还没绑上 entry，而事件带 id：一定是旧 load 的迟到事件
            (None, id) if id > 0 => false,
            // 两边都没有 id：退回「当前 load 就认」
            (None, _) => true,
        }
    }
}

/// 事件线程与命令线程共享的负载状态。
struct Shared {
    ring: Mutex<LogRing>,
    /// load_seq 计数器（只增；每次 `play` / `stop` 各消耗一个号）。
    epoch: AtomicU64,
    /// 当前 load 的身份（epoch + mpv entry id），事件归属判定看它。
    load: Mutex<LoadState>,
    /// 事件线程还活着（mpv core 一 shutdown 就置 false；宿主据此重建实例）。
    alive: AtomicBool,
    /// 首帧已出（timeout 线程与事件线程都看它）。
    first_frame_done: AtomicBool,
    /// play() 起始时刻（ms 计时基准）。
    started: Mutex<Option<Instant>>,
    /// FILE_LOADED 之后的 time-pos 回调计数（黑帧不计：第 2 次才判首帧）。
    frame_ticks: AtomicU64,
    /// FILE_LOADED 已到达。
    loaded: AtomicBool,
}

/// `Shared.load` 加锁（中毒用 `into_inner()` 恢复）。
fn load_state(shared: &Shared) -> MutexGuard<'_, LoadState> {
    shared.load.lock().unwrap_or_else(|e| e.into_inner())
}

/// libmpv 播放器实例（一个进程一个；`AppState` 持有）。
pub struct MpvPlayer {
    api: Arc<Api>,
    ctx: usize, // *mut c_void；mpv 的 handle 跨线程安全（client API 线程安全）
    shared: Arc<Shared>,
    tx: Sender<TaggedEvent>,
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
    pub fn new(cfg: PlayerConfig, tx: Sender<TaggedEvent>) -> Result<Self, KernelError> {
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
            load: Mutex::new(LoadState::default()),
            alive: AtomicBool::new(true),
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

        let _ = tx.send(TaggedEvent::new(0, KernelEvent::Ready));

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

    /// 内核实例还活着吗（`MPV_EVENT_SHUTDOWN` 之后为 `false`）。
    ///
    /// 宿主（`Core::kernel`）看到 `false` 就重建实例；`play()` 对已退出的实例**立刻**回
    /// `Unavailable`，不让调用方白等 15s 看门狗。
    pub fn is_alive(&self) -> bool {
        self.shared.alive.load(Ordering::SeqCst)
    }

    /// 当前 load 序号（= 最近一次 `play`/`stop` 消耗的那一号）。
    pub fn load_epoch(&self) -> u64 {
        self.shared.epoch.load(Ordering::SeqCst)
    }

    /// 下一次 `play()` 将使用的 load 序号（不消耗）。
    ///
    /// 宿主用它做「归属先行」：先把这个号写进 session、再下发 `play`，这样即便内核事件在
    /// `dispatch_op(play)` 返回之前就到了桥线程，也已有正确的归属。宿主必须串行化自己的
    /// play/stop 序列（`Core.play_lock`），否则 peek 与 `play` 之间可能被插进一次 stop。
    pub fn next_load_epoch(&self) -> u64 {
        self.shared.epoch.load(Ordering::SeqCst) + 1
    }

    /// `play(MediaSpec)`：校验 → 清环形缓冲/epoch → 下发 file-local 选项 → loadfile。
    pub fn play(&self, spec: &MediaSpec) -> Result<(), KernelError> {
        spec.validate().map_err(|_| KernelError::BadMedia)?;
        if !self.is_alive() {
            // mpv core 已退出（例如用户关掉了 mpv 那个独立窗口）：事件线程没了，再 loadfile
            // 只会等 15s 看门狗。这里直接失败，宿主映射 `MPV_UNAVAILABLE` 并重建实例。
            return Err(KernelError::Unavailable);
        }

        // 新 load_seq：旧 load 的迟到事件全部作废（事件侧另按 mpv entry id 判定归属）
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
        load_state(&self.shared).start(epoch);

        let ctx = self.ctx as MpvHandle;
        // 本次 load 的选项（见 apply_load_options 注释：ytdl_hook 是 Lua 脚本读全局 options，
        // file-local-options 对脚本不可见，故 play 前写全局、stop/下次 play 先清空）。
        self.apply_load_options(spec);

        let rc = cmd(&self.api, ctx, &["loadfile", spec.url.as_str(), "replace"]);
        if rc < 0 {
            load_state(&self.shared).clear();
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

    /// `stop`：停播 + 清 load_seq（epoch+1）+ 停首帧计时。旧 load 的迟到事件随之全部作废。
    pub fn stop(&self) {
        self.shared.first_frame_done.store(true, Ordering::SeqCst);
        self.shared.epoch.fetch_add(1, Ordering::SeqCst);
        load_state(&self.shared).clear();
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
        // 非 load 事件：信封 epoch 恒 0（宿主不做 load 归属过滤；geo 的 epoch 在载荷里）
        let _ = self.tx.send(TaggedEvent::new(0, KernelEvent::GeometryAck { epoch: g.epoch }));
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
    tx: Sender<TaggedEvent>,
    epoch: u64,
) {
    let start = Instant::now();
    let timeout = std::time::Duration::from_millis(LIMITS.first_frame_timeout_ms as u64);
    loop {
        std::thread::sleep(std::time::Duration::from_millis(100));
        if load_state(&shared).epoch != epoch {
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
            // 作废本次 load 的后续事件：entry 清掉 → 迟到的 END_FILE / time-pos 不再属于任何 load
            load_state(&shared).clear();
            shared.first_frame_done.store(true, Ordering::SeqCst);
            let ctx = ctx_addr as MpvHandle;
            let _ = cmd(&api, ctx, &["stop"]);
            // epoch 用本次 load 自己的号：宿主 session.epoch 与它相等，事件才归属得上
            let _ = tx.send(TaggedEvent::new(
                epoch,
                KernelEvent::LoadFailed {
                    code: KernelError::NoFirstFrame,
                    detail,
                },
            ));
            return;
        }
    }
}

/// 事件线程：`mpv_wait_event` → `TaggedEvent { epoch, event }`。
///
/// 归属判定（`KERNEL-CONTRACT.md` §3 op play：「每次 play 递增 load_seq，旧 load 的迟到事件
/// 按序号丢弃」）：
/// - `START_FILE` 把当前 load 绑到 mpv 的 playlist entry id 上（`LoadState::bind_start`）；
/// - `FILE_LOADED` / `time-pos` / `pause` 只在当前 load 有效（`LoadState::is_active`）；
/// - `END_FILE`（eof / error）按 entry id 归属（`LoadState::owns_end_file`）—— 旧 load 迟到的
///   `END_FILE(ERROR)` 在这里就被丢掉，不会变成新 load 的 `LoadFailed`（qa-m1.md §3.5）。
fn event_loop(api: &Arc<Api>, ctx: MpvHandle, shared: &Arc<Shared>, tx: &Sender<TaggedEvent>) {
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
            MPV_EVENT_SHUTDOWN => {
                // mpv core 退出（用户关掉独立窗口 / quit）：事件线程到此为止。
                // alive=false → `play()` 立刻回 Unavailable（不白等 15s）；宿主重建实例。
                shared.alive.store(false, Ordering::SeqCst);
                load_state(shared).clear();
                break;
            }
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
            MPV_EVENT_START_FILE => {
                // mpv 给每个 playlist entry 一个递增 id（client.h：since API 1.108）
                if ev.data.is_null() {
                    continue;
                }
                let entry_id =
                    unsafe { (*(ev.data as *const MpvEventStartFile)).playlist_entry_id };
                load_state(shared).bind_start(entry_id);
            }
            MPV_EVENT_FILE_LOADED => {
                let epoch = {
                    let l = load_state(shared);
                    if !l.is_active() {
                        continue;
                    }
                    l.epoch
                };
                shared.loaded.store(true, Ordering::SeqCst);
                let duration = parse_f(get_prop(api, ctx, "duration"));
                let width = parse_u(get_prop(api, ctx, "width"));
                let height = parse_u(get_prop(api, ctx, "height"));
                let vcodec = get_prop(api, ctx, "video-codec").unwrap_or_default();
                let acodec = get_prop(api, ctx, "audio-codec").unwrap_or_default();
                let _ = tx.send(TaggedEvent::new(
                    epoch,
                    KernelEvent::Loaded {
                        duration,
                        width,
                        height,
                        vcodec,
                        acodec,
                    },
                ));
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
                        let epoch = {
                            let l = load_state(shared);
                            if !l.is_active() {
                                continue;
                            }
                            l.epoch
                        };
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
                                let _ = tx.send(TaggedEvent::new(
                                    epoch,
                                    KernelEvent::FirstFrame { ms },
                                ));
                            }
                        }
                        let now = Instant::now();
                        let due = last_tp
                            .map(|t| now.duration_since(t) >= std::time::Duration::from_millis(250))
                            .unwrap_or(true);
                        if due {
                            last_tp = Some(now);
                            let _ = tx.send(TaggedEvent::new(epoch, KernelEvent::TimePos { pos }));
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
                        let epoch = load_state(shared).epoch;
                        let _ = tx.send(TaggedEvent::new(epoch, KernelEvent::Paused(v)));
                    }
                    _ => {}
                }
            }
            MPV_EVENT_END_FILE => {
                if ev.data.is_null() {
                    continue;
                }
                let e = unsafe { &*(ev.data as *const MpvEventEndFile) };
                // 只有 eof / error 是「本次 load 的终点」；stop / redirect / quit 不是
                if e.reason != END_FILE_EOF && e.reason != END_FILE_ERROR {
                    continue;
                }
                let epoch = {
                    let mut l = load_state(shared);
                    if !l.owns_end_file(e.playlist_entry_id) {
                        // 旧 load 的迟到事件（qa-m1.md §3.5 的 A 迟到 END_FILE(ERROR) 走这条）
                        continue;
                    }
                    l.entry = None; // 本次 load 结算（之后的 time-pos / END_FILE 都不再认）
                    l.epoch
                };
                // 本次 load 已结束：不会有首帧了，停掉 15s 看门狗
                // （否则 15s 后还会多一条 NoFirstFrame，日志里就是 QA 看到的
                //  "load-failed ignored (no active session) code=MPV_NO_FIRST_FRAME"）
                shared.first_frame_done.store(true, Ordering::SeqCst);
                if e.reason == END_FILE_EOF {
                    let _ = tx.send(TaggedEvent::new(epoch, KernelEvent::Eof));
                } else {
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
                    let _ = tx.send(TaggedEvent::new(
                        epoch,
                        KernelEvent::LoadFailed {
                            code: KernelError::LoadFailed,
                            detail,
                        },
                    ));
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

#[cfg(test)]
mod tests {
    use super::*;

    /// 复现 `docs/reviews/qa-m1.md` §3.5：A 还在解析时切 B，A 的 `END_FILE(ERROR)` 迟到。
    /// 归属判定必须把 A 的迟到事件丢掉，B 的 load 不受影响。
    #[test]
    fn stale_end_file_from_previous_load_is_dropped() {
        let mut l = LoadState::default();
        // play(A) → START_FILE(entry 101)
        l.start(1);
        l.bind_start(101);
        assert!(l.is_active(), "A 的 load 进行中");
        assert!(l.owns_end_file(101), "A 自己的 END_FILE 必须认");

        // 用户在 A 解析期间点 B：play(B) → START_FILE(entry 102)
        l.start(2);
        assert!(!l.is_active(), "B 还没 START_FILE：不认任何文件事件");
        assert!(!l.owns_end_file(101), "B 绑定前，A 迟到的 END_FILE 必须丢");
        l.bind_start(102);
        assert!(l.is_active());
        assert!(!l.owns_end_file(101), "A 迟到的 END_FILE(ERROR) 必须丢（不能打死 B）");
        assert!(l.owns_end_file(102), "B 自己的 END_FILE 必须认");
        assert_eq!(l.epoch, 2, "B 的事件带 epoch=2");
    }

    /// 同一 load 的 `END_FILE(ERROR)` 正常上报（不误杀）。
    #[test]
    fn own_end_file_is_reported() {
        let mut l = LoadState::default();
        assert!(!l.owns_end_file(55), "没有 load 时任何 END_FILE 都不认");
        l.start(7);
        l.bind_start(55);
        assert!(l.owns_end_file(55), "本次 load 的 END_FILE(ERROR) 必须认（不误杀）");
        // 结算：entry 清掉，后面的重复 END_FILE 不再认，且不再 active
        l.entry = None;
        assert!(!l.owns_end_file(55));
        assert!(!l.is_active());
    }

    /// `stop()` 之后旧 load 的迟到事件全部作废。
    #[test]
    fn stop_invalidates_in_flight_load() {
        let mut l = LoadState::default();
        l.start(1);
        l.bind_start(11);
        l.clear(); // stop()
        assert!(!l.is_active(), "stop 后没有任何进行中的 load");
        assert!(!l.owns_end_file(11), "旧 load 的 END_FILE 必须丢");
        // 下一次 play 拿新号（stop 消耗一个号）：旧 entry 依然不认
        l.start(3);
        assert!(!l.owns_end_file(11));
        l.bind_start(12);
        assert!(l.owns_end_file(12));
        assert!(!l.owns_end_file(11));
    }

    /// 旧版 / 异常 libmpv 不给 `playlist_entry_id`（<=0）时退回「当前 load 就认」，不误杀真错误。
    #[test]
    fn missing_entry_ids_fall_back_to_epoch_only() {
        let mut l = LoadState::default();
        l.start(1);
        l.bind_start(0); // START_FILE 没带 id
        assert!(!l.ids_ok);
        assert!(l.is_active(), "退回模式：没有 entry 也算 active");
        assert!(l.owns_end_file(0));
        assert!(l.owns_end_file(123));
        // 退回模式跨 load 保留（同一个 mpv 实例不会突然又有 id）
        l.start(2);
        assert!(!l.ids_ok);
        assert!(l.owns_end_file(999));
    }

    /// `epoch` 为 0（stop 后）时 START_FILE 不该绑上 entry。
    #[test]
    fn start_file_without_load_is_ignored() {
        let mut l = LoadState::default();
        l.bind_start(42);
        assert_eq!(l.entry, None);
        assert!(!l.is_active());
        assert!(!l.owns_end_file(42));
    }
}
