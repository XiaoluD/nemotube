//! 契约常量（机器真值见 `docs/kernel-contract.json`；闸门 `tools/test/kernel-contract.test.js` 逐项比对）。
//!
//! 改这里任何一项 = 改契约：先写 ADR 再改。

pub const SCHEMA: &str = "nemo-kernel-contract/1";
pub const CONTRACT_VERSION: &str = "1.0";
pub const REVISION: u32 = 4;

/// 10 个 op（全现役；墓碑 op 见 `TOMBSTONES`）。
pub const OPS: [&str; 10] = [
    "play",
    "stop",
    "pause",
    "seek",
    "set_volume",
    "set_option",
    "get_option",
    "media",
    "geometry",
    "pip",
];

/// 8 个桥事件名（`kernel:*`，只由宿主 `bridge.rs` 消费）。
pub const EVENTS: [&str; 8] = [
    "kernel:ready",
    "kernel:loaded",
    "kernel:first-frame",
    "kernel:time-pos",
    "kernel:paused",
    "kernel:eof",
    "kernel:geometry-ack",
    "kernel:load-failed",
];

/// 4 个内核错误码（封闭集合）。
pub const ERRORS: [&str; 4] = [
    "KERNEL_UNAVAILABLE",
    "MEDIA_BAD_SPEC",
    "MEDIA_LOAD_FAILED",
    "MPV_NO_FIRST_FRAME",
];

/// `MediaSpec` 必填字段。
pub const MEDIA_SPEC_REQUIRED: [&str; 2] = ["url", "ytdl"];

/// `MediaSpec` 可选字段。
pub const MEDIA_SPEC_OPTIONAL: [&str; 4] = ["headers", "mpv_options", "start_at", "title"];

/// `PlayerConfig` 字段。
pub const PLAYER_CONFIG: [&str; 4] = ["hwdec", "max_height", "volume", "cache_secs"];

/// `MediaSpec.mpv_options` 白名单（file-local，只此 4 个 key）。
pub const MPV_OPTIONS_ALLOWLIST: [&str; 4] = [
    "http-proxy",
    "ytdl-raw-options",
    "ytdl-format",
    "http-header-fields",
];

/// `set_option` / `get_option` 白名单（与 `mpv_options` 互不通用）。
pub const SET_OPTION_ALLOWLIST: [&str; 5] = ["hwdec", "vf", "ytdl-format", "cache-secs", "speed"];

/// 墓碑 op（Nemo 兼容残留，不进契约；调用一律 Err）。
pub const TOMBSTONES: [&str; 4] = ["render", "fullscreen", "logo", "rect"];

/// 数值上限（与 JSON `limits` 逐项对齐）。
pub struct Limits {
    pub first_frame_timeout_ms: u32,
    pub time_pos_hz: u32,
    pub detail_max_chars: usize,
    pub mpv_option_value_max_chars: usize,
    pub mpv_log_ring_lines: usize,
}

pub const LIMITS: Limits = Limits {
    first_frame_timeout_ms: 15_000,
    time_pos_hz: 4,
    detail_max_chars: 300,
    mpv_option_value_max_chars: 2048,
    mpv_log_ring_lines: 64,
};

/// 兼容窗口（`compat`）。
pub const COMPAT_CONSUMER_RANGE: &str = "^1.0";
pub const COMPAT_MAJOR_PARALLEL_RELEASES: u32 = 1;

pub fn is_op(name: &str) -> bool {
    OPS.contains(&name)
}

pub fn is_event(name: &str) -> bool {
    EVENTS.contains(&name)
}

pub fn is_error(name: &str) -> bool {
    ERRORS.contains(&name)
}

pub fn is_tombstone(name: &str) -> bool {
    TOMBSTONES.contains(&name)
}
