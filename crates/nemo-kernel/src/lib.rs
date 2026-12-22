//! `nemo-kernel` · NemoTube 播放内核（契约 1.0 / r2）。
//!
//! 本 crate 的**契约面**只暴露 10 个 op / 8 个桥事件 / 4 个错误码 / 白名单
//! （见 `docs/KERNEL-CONTRACT.md` 与 `docs/kernel-contract.json`）。
//! 本文件所在层先落「契约常量 + 入参校验 + libmpv 探测 + detail 取样」；
//! mpv 实例 / 渲染 / 事件循环在 M1 后续提交里补齐（`mpv.rs` / `gl.rs` / `view.rs`，同小丑鱼路径）。
//!
//! 硬约束 H2：内核不带域逻辑——不引用 ytdlp / library / 设置文件，不读 `settings.json`。

pub mod contract;
pub mod detail;
pub mod events;
pub mod ffi;
pub mod mpv;
pub mod render;
pub mod spec;

pub use events::{KernelError, KernelEvent, TaggedEvent};
pub use mpv::{Geometry, MediaSnapshot, MpvPlayer};
pub use render::attach_window;
pub use spec::{MediaSpec, PlayerConfig};

/// 内核版本（= Cargo.toml version，`yt_kernel_info.kernel.version`）。
pub fn version() -> &'static str {
    env!("CARGO_PKG_VERSION")
}

/// 契约版本（`yt_kernel_info.kernel.contract`）。
pub fn contract_version() -> &'static str {
    contract::CONTRACT_VERSION
}

/// 契约自述负载：`yt_kernel_info` / `yt_probe` 的 `kernel` 字段。
pub fn kernel_info() -> serde_json::Value {
    serde_json::json!({
        "version": version(),
        "contract": contract_version(),
        "ops": contract::OPS.len(),
        "events": contract::EVENTS.len(),
    })
}
