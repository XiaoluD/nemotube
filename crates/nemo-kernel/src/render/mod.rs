//! 内嵌渲染层（macOS）：libmpv render API（`vo=libmpv`）+ OpenGL 离屏 FBO
//! （IOSurface 支撑）→ `CALayer.contents` 零拷贝上屏；视图按前端上报的
//! `.po-screen` 内缩量摆在 webview 上面。
//!
//! 非 macOS 平台没有原生视图/渲染上下文：`attach_window` 恒 false，
//! `pixel_dims()` 恒 (0,0)，内核退回旧的 `vo=gpu` 路径。

#[cfg(target_os = "macos")]
pub mod gl;
#[cfg(target_os = "macos")]
pub mod view;

#[cfg(not(target_os = "macos"))]
mod stub {
    pub fn attach_window(_ns_window: usize) -> bool {
        false
    }
    pub fn apply_geometry(_l: f32, _t: f32, _r: f32, _b: f32, _host_w: u32, _host_h: u32) {}
    pub fn deliver_frame(_surface: *mut std::os::raw::c_void) {}
    pub fn set_render_ready(_v: bool) {}
    pub fn pixel_dims() -> (usize, usize) {
        (0, 0)
    }
    pub fn attached() -> bool {
        false
    }
    pub fn is_visible() -> bool {
        false
    }
}

#[cfg(target_os = "macos")]
pub use view::{
    apply_geometry, attach_window, attached, deliver_frame, is_visible, pixel_dims,
    set_render_ready,
};

#[cfg(not(target_os = "macos"))]
pub use stub::{
    apply_geometry, attach_window, attached, deliver_frame, is_visible, pixel_dims,
    set_render_ready,
};
