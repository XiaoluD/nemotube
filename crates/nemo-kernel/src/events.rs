//! 内核错误码（4 个）与桥事件（8 个）。

use serde_json::{json, Value};

use crate::contract;

/// 4 个封闭错误码。`code()` 返回契约里的字符串（与 `ERRORS` 逐项一致）。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum KernelError {
    /// 找不到 / 初始化不了 libmpv。
    Unavailable,
    /// mpv end-file with error 或 load 过程失败。
    LoadFailed,
    /// 15s 无首帧。
    NoFirstFrame,
    /// url 空 / 非 http(s) / 选项非法。
    BadMedia,
}

impl KernelError {
    pub const ALL: [KernelError; 4] = [
        KernelError::Unavailable,
        KernelError::BadMedia,
        KernelError::LoadFailed,
        KernelError::NoFirstFrame,
    ];

    pub fn code(&self) -> &'static str {
        match self {
            KernelError::Unavailable => "KERNEL_UNAVAILABLE",
            KernelError::LoadFailed => "MEDIA_LOAD_FAILED",
            KernelError::NoFirstFrame => "MPV_NO_FIRST_FRAME",
            KernelError::BadMedia => "MEDIA_BAD_SPEC",
        }
    }

    /// 从契约字符串反解；未知返回 None（不该发生——`ERRORS` 是封闭集合）。
    pub fn from_code(code: &str) -> Option<Self> {
        Self::ALL.into_iter().find(|e| e.code() == code)
    }
}

impl std::fmt::Display for KernelError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(self.code())
    }
}

/// 内核 → 宿主（`bridge.rs`）事件通道的**内部信封**：给每条事件打上 load 身份（`epoch` = load_seq）。
///
/// 契约面不变 —— `KERNEL-CONTRACT.md` §5 的 8 个 `kernel:*` 事件名与载荷字段一个不动，`epoch`
/// 只在宿主内部用于丢弃旧 load 的迟到事件，**不进桥事件载荷**。它落地的是 `KERNEL-CONTRACT.md`
/// §3 op `play` 那句「每次 `play` 递增 `load_seq`，旧 load 的迟到事件按序号丢弃」。
#[derive(Debug, Clone, PartialEq)]
pub struct TaggedEvent {
    /// load 序号（`load_seq`）。`0` = 无 load 归属（`Ready` / `GeometryAck`）。
    pub epoch: u64,
    pub event: KernelEvent,
}

impl TaggedEvent {
    pub fn new(epoch: u64, event: KernelEvent) -> Self {
        Self { epoch, event }
    }
}

/// 8 个桥事件（`kernel:*`）；只由宿主 `bridge.rs` 消费，前端永不订阅。
#[derive(Debug, Clone, PartialEq)]
pub enum KernelEvent {
    Ready,
    Loaded {
        duration: f64,
        width: u32,
        height: u32,
        vcodec: String,
        acodec: String,
    },
    FirstFrame {
        ms: u32,
    },
    TimePos {
        pos: f64,
    },
    Paused(bool),
    Eof,
    LoadFailed {
        code: KernelError,
        detail: String,
    },
    GeometryAck {
        epoch: u64,
    },
}

impl KernelEvent {
    /// 桥事件名（`contract::EVENTS` 之一）。
    pub fn bridge_name(&self) -> &'static str {
        match self {
            KernelEvent::Ready => "kernel:ready",
            KernelEvent::Loaded { .. } => "kernel:loaded",
            KernelEvent::FirstFrame { .. } => "kernel:first-frame",
            KernelEvent::TimePos { .. } => "kernel:time-pos",
            KernelEvent::Paused(_) => "kernel:paused",
            KernelEvent::Eof => "kernel:eof",
            KernelEvent::LoadFailed { .. } => "kernel:load-failed",
            KernelEvent::GeometryAck { .. } => "kernel:geometry-ack",
        }
    }

    /// 载荷（无载荷事件 = `null`）。
    pub fn payload(&self) -> Value {
        match self {
            KernelEvent::Ready | KernelEvent::Eof => Value::Null,
            KernelEvent::Loaded {
                duration,
                width,
                height,
                vcodec,
                acodec,
            } => json!({
                "duration": duration,
                "width": width,
                "height": height,
                "vcodec": vcodec,
                "acodec": acodec,
            }),
            KernelEvent::FirstFrame { ms } => json!({ "ms": ms }),
            KernelEvent::TimePos { pos } => json!({ "pos": pos }),
            KernelEvent::Paused(p) => json!({ "paused": p }),
            KernelEvent::LoadFailed { code, detail } => {
                json!({ "code": code.code(), "detail": detail })
            }
            KernelEvent::GeometryAck { epoch } => json!({ "epoch": epoch }),
        }
    }

    /// 宿主发往前端的桥消息形状：`{"event":"kernel:…","payload":…}`。
    pub fn to_bridge(&self) -> Value {
        json!({ "event": self.bridge_name(), "payload": self.payload() })
    }
}

/// 所有桥事件名（顺序 = 契约枚举顺序；闸门用来核对"调用点全覆盖"）。
pub const EVENT_NAMES: [&str; 8] = contract::EVENTS;
