//! 运行时状态：`Core`（`Arc` 共享；命令线程与内核事件桥线程共用）与 `AppState`（Tauri `manage`）。
//!
//! 锁纪律：所有状态都是 `Mutex`，中毒用 `into_inner()` 恢复；**不跨 `.await` 持锁**；
//! 不在一把锁里再去拿另一把锁（先 clone 出需要的数据、放锁，再调别的模块）。

use std::path::PathBuf;
use std::sync::mpsc;
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::Instant;

use nemo_kernel::{KernelEvent, MpvPlayer, PlayerConfig};
use serde_json::{json, Value};
use tauri::{AppHandle, Emitter};

use crate::bridge;
use crate::domain::settings;
use crate::model::{FavoritesFile, HistoryFile, Library};
use crate::store;

/// 锁中毒恢复。
pub fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

pub fn settings_lock(core: &Core) -> MutexGuard<'_, Value> {
    lock(&core.settings)
}

/// 当前播放会话（`yt_play` 建立，到 stop / eof / 失败清 `active`）。
#[derive(Debug, Clone, Default)]
pub struct Session {
    pub vid: Option<String>,
    pub title: Option<String>,
    /// 有一次进行中的 load（`set_paused` / `seek` 判 no-op；bridge 只处理 active 的事件）。
    pub active: bool,
    #[allow(dead_code)] // 记录实际走的引擎（ytdlp / direct 降级）；供日志/排障
    pub engine: String,
    /// 本次播放是否配置了代理（`classify_stderr` 的第 3 级判定用）。
    pub proxy_set: bool,
    pub duration: f64,
    pub width: u32,
    pub height: u32,
    pub vcodec: String,
    pub acodec: String,
    pub pos: f64,
    pub paused: bool,
    /// 首帧已到（= 起播成功；history 已写）。
    pub first_frame_seen: bool,
    pub first_frame_ms: Option<u32>,
    pub last_time_emit: Option<Instant>,
    pub last_history_write: Option<Instant>,
}

impl Session {
    pub fn begin(vid: &str, title: Option<String>, engine: &str, proxy_set: bool) -> Self {
        Session {
            vid: Some(vid.to_string()),
            title,
            active: false,
            engine: engine.to_string(),
            proxy_set,
            ..Session::default()
        }
    }

    /// `yt-play-state.media` 载荷。
    pub fn media_json(&self) -> Value {
        json!({
            "duration": self.duration,
            "width": self.width,
            "height": self.height,
            "vcodec": self.vcodec,
            "acodec": self.acodec,
        })
    }

    /// 当前观看位置（整数秒，clamp 到 `[0, duration]`；duration 未知时不 clamp）。
    pub fn watched_secs(&self) -> i64 {
        let p = if self.pos.is_finite() { self.pos.max(0.0) } else { 0.0 };
        let d = if self.duration.is_finite() { self.duration.max(0.0) } else { 0.0 };
        let v = if d > 0.0 { p.min(d) } else { p };
        v.floor() as i64
    }

    /// 时长（整数秒；未知 = 0）。
    pub fn dur_secs(&self) -> i64 {
        if self.duration.is_finite() && self.duration > 0.0 {
            self.duration.floor() as i64
        } else {
            0
        }
    }
}

/// 进程级共享核心状态。
pub struct Core {
    pub data_root: PathBuf,
    pub app: AppHandle,
    /// `settings.json` 的内存镜像（`Value`：未知键原样保留；校验靠 `settings.rs` 的键表）。
    pub settings: Mutex<Value>,
    pub library: Mutex<Library>,
    pub history: Mutex<HistoryFile>,
    pub favorites: Mutex<FavoritesFile>,
    /// `None` = libmpv 不可用（不是致命；`yt_play` 回 `MPV_UNAVAILABLE`）。
    pub kernel: Mutex<Option<Arc<MpvPlayer>>>,
    pub session: Mutex<Session>,
    /// `yt_probe` 结果缓存（60s）。
    pub probe_cache: Mutex<Option<(Instant, Value)>>,
}

impl Core {
    /// 建 data_root、加载/补建 4 个 JSON、尝试起 mpv、起内核事件桥线程。
    pub fn init(app: AppHandle) -> Arc<Core> {
        let data_root = store::data_root();
        store::ensure_dir(&data_root);
        eprintln!("[yt] data_root={}", data_root.display());

        let settings = store::load_or_create_settings(&data_root);
        let library = store::load_or_create_library(&data_root);
        let history = store::load_or_create_history(&data_root);
        let favorites = store::load_or_create_favorites(&data_root);

        // 内核：libmpv 找不到不是致命（kernel=None → yt_play 回 MPV_UNAVAILABLE）
        let (tx, rx) = mpsc::channel::<KernelEvent>();
        let (player, player_err) = match MpvPlayer::new(player_config(&settings), tx) {
            Ok(p) => (Some(Arc::new(p)), None),
            Err(e) => (None, Some(e.code())),
        };
        match &player_err {
            Some(code) => eprintln!("[mpv] unavailable code={code}（kernel=None；yt_play 将回 MPV_UNAVAILABLE）"),
            None => eprintln!("[mpv] kernel ready ({})", nemo_kernel::version()),
        }

        let core = Arc::new(Core {
            data_root,
            app,
            settings: Mutex::new(settings),
            library: Mutex::new(library),
            history: Mutex::new(history),
            favorites: Mutex::new(favorites),
            kernel: Mutex::new(player),
            session: Mutex::new(Session::default()),
            probe_cache: Mutex::new(None),
        });

        // 日志首行：契约自述（排障先看它）
        eprintln!(
            "[yt] kernel version={} contract={} ops={} events={}",
            nemo_kernel::version(),
            nemo_kernel::contract_version(),
            nemo_kernel::contract::OPS.len(),
            nemo_kernel::contract::EVENTS.len()
        );

        // 内核事件桥（`kernel:*` 只在这里消费，映射成 `yt-*` 域事件；前端永不订阅 `kernel:*`）
        bridge::pump(core.app.clone(), rx, core.clone());

        core
    }

    /// 发域事件给前端（失败只记日志）。
    pub fn emit(&self, event: &str, payload: Value) {
        if let Err(e) = self.app.emit(event, payload) {
            eprintln!("[yt] emit {event} failed: {e}");
        }
    }

    /// 当前 mpv 实例（`None` = libmpv 不可用）。
    pub fn kernel(&self) -> Option<Arc<MpvPlayer>> {
        lock(&self.kernel).clone()
    }

    /// settings 快照（整份 clone，放锁后再用）。
    pub fn settings_snapshot(&self) -> Value {
        settings_lock(self).clone()
    }
}

fn player_config(settings: &Value) -> PlayerConfig {
    let volume = settings::tube_i64(settings, "volume", 80).clamp(0, 100) as f64;
    let max_height = settings::tube_i64(settings, "max_height", 1080);
    PlayerConfig {
        hwdec: "auto-safe".to_string(),
        max_height: if max_height > 0 {
            Some(max_height as u32)
        } else {
            None
        },
        volume,
        cache_secs: 10,
    }
}

/// Tauri managed state：一层 `Arc<Core>`（命令里 `state.core.clone()` move 进 `spawn_blocking`）。
pub struct AppState {
    pub core: Arc<Core>,
}

impl AppState {
    pub fn init(app: AppHandle) -> Self {
        AppState {
            core: Core::init(app),
        }
    }
}
