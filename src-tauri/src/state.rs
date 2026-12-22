//! 运行时状态：`Core`（`Arc` 共享；命令线程与内核事件桥线程共用）与 `AppState`（Tauri `manage`）。
//!
//! 锁纪律：所有状态都是 `Mutex`，中毒用 `into_inner()` 恢复；**不跨 `.await` 持锁**；
//! 不在一把锁里再去拿另一把锁（先 clone 出需要的数据、放锁，再调别的模块）。

use std::path::PathBuf;
use std::sync::mpsc::{self, Sender};
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::Instant;

use nemo_kernel::{MpvPlayer, PlayerConfig, TaggedEvent};
use serde_json::{json, Value};
use tauri::{AppHandle, Emitter, Manager};

use crate::bridge;
use crate::domain::account::AuthRuntime;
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
    /// 本次会话的 load 序号（= 内核 `load_seq` 的下一号，`yt_play` 在 dispatch 之前写入）。
    ///
    /// 内核给每条事件打上自己的 load 序号（`TaggedEvent.epoch`），bridge 只放行
    /// `epoch == session.epoch` 的事件 —— 旧 load 的迟到事件不会算到新会话头上（P1-1）。
    pub epoch: u64,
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
    /// 本次播放请求的画质上限（0 = best；direct 失败回退 ytdlp 时沿用，避免「选了 720p 回退成 1080p」）。
    pub max_height: i64,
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

/// 直连引擎会话级保底（D-19：连续 2 次失败 fallback → 本进程剩余时间不再尝试 direct，不改 settings.json）。
#[derive(Debug, Clone, Default)]
pub struct DirectGuard {
    /// 连续 fallback 次数（直连首帧成功即清零）。
    pub streak: u32,
    /// 连续 2 次 fallback 后置 true：后续 `yt_play` 直接走 ytdlp。
    pub off: bool,
}

impl DirectGuard {
    /// 记一次 direct 失败 fallback；返回 `true` 表示已触发「本会话切回 ytdlp」。
    pub fn note_fallback(&mut self) -> bool {
        self.streak = self.streak.saturating_add(1);
        if self.streak >= 2 {
            self.off = true;
        }
        self.off
    }

    /// 直连首帧成功：连续计数清零（不解除 off——本会话已切回就保持）。
    pub fn note_success(&mut self) {
        self.streak = 0;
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
    /// 内核事件通道的发送端：重建 mpv 实例时复用同一个通道（bridge 的 `rx` 不变）。
    kernel_tx: Mutex<Option<Sender<TaggedEvent>>>,
    /// 串行化 play / stop 序列（P1-4：连点两次 play 不得并发两个 load 序列；
    /// 也保证「归属先行」的 `next_load_epoch()` peek 与 `play()` 的递增之间不被插进 stop）。
    pub play_lock: Mutex<()>,
    pub session: Mutex<Session>,
    /// `yt_probe` 结果缓存（60s）。
    pub probe_cache: Mutex<Option<(Instant, Value)>>,
    /// 账号运行时（Keychain 凭据 + 等待授权的设备码流程）。
    pub auth: Mutex<AuthRuntime>,
    /// 直连引擎会话级保底状态（D-19）。
    pub direct_guard: Mutex<DirectGuard>,
}

impl Core {
    /// 建 data_root、加载/补建 4 个 JSON、尝试起 mpv、起内核事件桥线程。
    pub fn init(app: AppHandle) -> Arc<Core> {
        let data_root = store::data_root();
        store::ensure_dir(&data_root);
        // 文件日志（`<data_root>/logs/app.log`）：必须在第一条 `logline!` 之前 init
        crate::log::init(&data_root);
        logline!("[yt] data_root={}", data_root.display());

        let settings = store::load_or_create_settings(&data_root);
        // 登录态保持：凭据在 Keychain，启动即载回内存（不触网）
        let auth = crate::domain::account::load_runtime();
        let library = store::load_or_create_library(&data_root);
        let history = store::load_or_create_history(&data_root);
        let favorites = store::load_or_create_favorites(&data_root);

        // 内嵌渲染：把内核的原生视频视图挂进主窗口（必须在主线程、且在首次 play 之前）
        attach_render_view(&app);

        // 内核：libmpv 找不到不是致命（kernel=None → yt_play 回 MPV_UNAVAILABLE）
        let (tx, rx) = mpsc::channel::<TaggedEvent>();
        let (player, player_err) = match MpvPlayer::new(player_config(&settings), tx.clone()) {
            Ok(p) => (Some(Arc::new(p)), None),
            Err(e) => (None, Some(e.code())),
        };
        match &player_err {
            Some(code) => logline!("[mpv] unavailable code={code}（kernel=None；yt_play 将回 MPV_UNAVAILABLE）"),
            None => logline!("[mpv] kernel ready ({})", nemo_kernel::version()),
        }

        let core = Arc::new(Core {
            data_root,
            app,
            settings: Mutex::new(settings),
            library: Mutex::new(library),
            history: Mutex::new(history),
            favorites: Mutex::new(favorites),
            kernel: Mutex::new(player),
            kernel_tx: Mutex::new(Some(tx)),
            play_lock: Mutex::new(()),
            session: Mutex::new(Session::default()),
            probe_cache: Mutex::new(None),
            auth: Mutex::new(auth),
            direct_guard: Mutex::new(DirectGuard::default()),
        });

        // 日志首行：契约自述（排障先看它）
        logline!(
            "[yt] kernel version={} contract={} ops={} events={}",
            nemo_kernel::version(),
            nemo_kernel::contract_version(),
            nemo_kernel::contract::OPS.len(),
            nemo_kernel::contract::EVENTS.len()
        );

        // 内核事件桥（`kernel:*` 只在这里消费，映射成 `yt-*` 域事件；前端永不订阅 `kernel:*`）
        // 传 `Weak`：桥线程不得把 `Core` 钉死（P1-2：`MpvPlayer::drop` 要能执行）
        bridge::pump(core.app.clone(), rx, Arc::downgrade(&core));

        core
    }

    /// 发域事件给前端（失败只记日志）。
    pub fn emit(&self, event: &str, payload: Value) {
        if let Err(e) = self.app.emit(event, payload) {
            logline!("[yt] emit {event} failed: {e}");
        }
    }

    /// 当前 mpv 实例（`None` = libmpv 不可用）。
    ///
    /// P1-2：mpv 发过 `MPV_EVENT_SHUTDOWN`（用户关掉 mpv 那个独立窗口等）之后事件线程已退出，
    /// 旧实例 `is_alive() == false`。这里用保存的发送端**重建**实例（同一个事件通道，bridge 的
    /// `rx` 不用换），避免此后每次 `yt_play` 都白等 15s 看门狗。
    pub fn kernel(&self) -> Option<Arc<MpvPlayer>> {
        let cur = lock(&self.kernel).clone();
        if let Some(p) = &cur {
            if p.is_alive() {
                return Some(p.clone());
            }
            logline!("[mpv] kernel instance is dead (shutdown) -> rebuild");
        }
        // 先拿通道发送端与 settings 快照（各自放锁后再建实例，不嵌套锁）
        let tx = lock(&self.kernel_tx).clone()?;
        let snapshot = self.settings_snapshot();
        match MpvPlayer::new(player_config(&snapshot), tx) {
            Ok(p) => {
                let p = Arc::new(p);
                let mut g = lock(&self.kernel);
                // 并发重建：别人已经换上新实例就用它（多建的那个由 Arc 释放时 drop）
                if let Some(existing) = g.as_ref() {
                    if existing.is_alive() {
                        return Some(existing.clone());
                    }
                }
                *g = Some(p.clone());
                logline!("[mpv] kernel rebuilt ({})", nemo_kernel::version());
                Some(p)
            }
            Err(e) => {
                logline!("[mpv] kernel rebuild failed code={}", e.code());
                None
            }
        }
    }

    /// settings 快照（整份 clone，放锁后再用）。
    pub fn settings_snapshot(&self) -> Value {
        settings_lock(self).clone()
    }
}

/// 把内核的原生视频视图挂进主窗口（macOS 内嵌渲染的入口；其余平台 no-op）。
///
/// AppKit 视图创建必须在主线程，所以立刻路径直接调（`setup` 就在主线程）；
/// 若此刻主窗口还没建好，后台线程短轮询、借 `run_on_main_thread` 回主线程补挂。
/// 挂不上不致命：内核渲染线程照常出帧（只是不上屏），日志有 `[mpv] render view attach=…`。
#[cfg(target_os = "macos")]
fn attach_render_view(app: &AppHandle) {
    let try_once = |app: &AppHandle| -> Option<bool> {
        let w = app.get_webview_window("main")?;
        let ns = w.ns_window().ok()?;
        Some(nemo_kernel::attach_window(ns as usize))
    };
    if let Some(ok) = try_once(app) {
        logline!("[mpv] render view attach={ok}");
        return;
    }
    let app = app.clone();
    std::thread::Builder::new()
        .name("nemo-render-attach".into())
        .spawn(move || {
            for _ in 0..100 {
                std::thread::sleep(std::time::Duration::from_millis(100));
                let (tx, rx) = mpsc::channel::<Option<bool>>();
                let a = app.clone();
                let _ = app.run_on_main_thread(move || {
                    let r = a
                        .get_webview_window("main")
                        .and_then(|w| w.ns_window().ok())
                        .map(|ns| nemo_kernel::attach_window(ns as usize));
                    let _ = tx.send(r);
                });
                if let Ok(Some(ok)) = rx.recv_timeout(std::time::Duration::from_secs(1)) {
                    logline!("[mpv] render view attach={ok} (deferred)");
                    return;
                }
            }
            logline!("[mpv] render view attach failed: main window not available");
        })
        .ok();
}

#[cfg(not(target_os = "macos"))]
fn attach_render_view(_app: &AppHandle) {}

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

#[cfg(test)]
mod tests {
    use super::DirectGuard;

    #[test]
    fn direct_guard_trips_after_two_consecutive_fallbacks() {
        let mut g = DirectGuard::default();
        assert!(!g.note_fallback());
        assert_eq!(g.streak, 1);
        assert!(!g.off);
        // 中间直连成功一次 → 连续计数清零
        g.note_success();
        assert!(!g.note_fallback());
        assert!(!g.off, "一次成功即打断“连续”");
        // 连续两次 → 本会话切回 ytdlp
        assert!(g.note_fallback());
        assert!(g.off);
        // off 之后 note_success 不解除（只清计数）
        g.note_success();
        assert!(g.off);
    }
}
