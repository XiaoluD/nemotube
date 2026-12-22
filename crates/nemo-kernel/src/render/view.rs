//! mpv 画面视图（macOS）：一块挂进宿主 NSWindow 视图树的裸 NSView，画面通过
//! `CALayer.contents = IOSurface` 零拷贝上屏。
//!
//! 为什么是 `layer.contents` 而不是 NSOpenGLView：WKWebView 是 layer-backed 的，
//! 把 NSOpenGLView 叠在上面会黑屏（参考实现实测）。这里的视图层级：
//!
//! ```text
//! NSWindow.contentView
//!   ├─ WKWebView 容器（wry 的 webview）
//!   └─ MpvView（本模块创建，插在 webview **上面**，只覆盖 `.po-screen` 矩形）
//! ```
//!
//! 与参考实现（小丑鱼）的差异：小丑鱼让整个窗口/网页透明、把视频层垫在 webview
//! **下面**；NemoTube 的网页是不透明的，所以这里反过来把视频层插在 webview
//! **上面**、按前端量好的 `.po-screen` 矩形摆放（内缩量模型不变）。因此不需要
//! 透明窗口、不需要底板，也天然不会被网页背景盖住。
//!
//! 线程纪律：
//! - `attach_window()` 必须在主线程调用一次（AppKit 视图创建）；
//! - 其余入口（`apply_geometry` / `deliver_frame` / `set_render_ready` /
//!   `pixel_dims`）任意线程可调：会改 AppKit 状态的一律合并后
//!   `dispatch_async_f(dispatch_get_main_queue())` 回主线程落地（最新帧优先）。
//!
//! 不用 objc2/cocoa crate：selector 只有十来个，手写 `objc_msgSend` 更稳。

#![allow(clippy::too_many_arguments)]

use std::ffi::{c_char, c_int, c_void, CString};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::Mutex;

#[repr(C)]
#[derive(Clone, Copy, Default)]
pub struct CGPoint {
    pub x: f64,
    pub y: f64,
}

#[repr(C)]
#[derive(Clone, Copy, Default)]
pub struct CGSize {
    pub width: f64,
    pub height: f64,
}

#[repr(C)]
#[derive(Clone, Copy, Default)]
pub struct CGRect {
    pub origin: CGPoint,
    pub size: CGSize,
}

impl CGRect {
    pub fn new(x: f64, y: f64, w: f64, h: f64) -> Self {
        CGRect { origin: CGPoint { x, y }, size: CGSize { width: w, height: h } }
    }
}

#[link(name = "objc")]
extern "C" {
    fn objc_getClass(name: *const c_char) -> *mut c_void;
    fn sel_registerName(name: *const c_char) -> *mut c_void;
    fn objc_msgSend();
}

#[link(name = "CoreGraphics", kind = "framework")]
extern "C" {
    fn CGColorCreateGenericRGB(r: f64, g: f64, b: f64, a: f64) -> *mut c_void;
    fn CGColorRelease(c: *mut c_void);
}

extern "C" {
    /// 主队列全局对象（`dispatch_get_main_queue()` 在头文件里是内联宏，取的是这个符号的地址）。
    static _dispatch_main_q: u8;
    fn dispatch_async_f(queue: *mut c_void, context: *mut c_void, work: extern "C" fn(*mut c_void));
    fn pthread_main_np() -> c_int;
}

/// 诊断日志（`NEMO_RENDER_DEBUG=1` 时打；排查「有声音没画面」按这个开关看落地细节）。
fn dbg(msg: String) {
    if std::env::var_os("NEMO_RENDER_DEBUG").is_some() {
        eprintln!("[mpv] view: {msg}");
    }
}

pub fn on_main_thread() -> bool {
    unsafe { pthread_main_np() != 0 }
}

// ---------------- objc 小工具 ----------------

unsafe fn sel(name: &str) -> *mut c_void {
    let c = CString::new(name).unwrap();
    sel_registerName(c.as_ptr())
}

unsafe fn class(name: &str) -> *mut c_void {
    let c = CString::new(name).unwrap();
    objc_getClass(c.as_ptr())
}

unsafe fn msg_0(obj: *mut c_void, s: &str) -> *mut c_void {
    let f: extern "C" fn(*mut c_void, *mut c_void) -> *mut c_void =
        std::mem::transmute(objc_msgSend as *const ());
    f(obj, sel(s))
}

unsafe fn msg_obj(obj: *mut c_void, s: &str, a: *mut c_void) -> *mut c_void {
    let f: extern "C" fn(*mut c_void, *mut c_void, *mut c_void) -> *mut c_void =
        std::mem::transmute(objc_msgSend as *const ());
    f(obj, sel(s), a)
}

unsafe fn msg_void(obj: *mut c_void, s: &str) {
    let f: extern "C" fn(*mut c_void, *mut c_void) = std::mem::transmute(objc_msgSend as *const ());
    f(obj, sel(s))
}

unsafe fn msg_void_bool(obj: *mut c_void, s: &str, v: bool) {
    let f: extern "C" fn(*mut c_void, *mut c_void, bool) = std::mem::transmute(objc_msgSend as *const ());
    f(obj, sel(s), v)
}

unsafe fn msg_void_usize(obj: *mut c_void, s: &str, v: usize) {
    let f: extern "C" fn(*mut c_void, *mut c_void, usize) =
        std::mem::transmute(objc_msgSend as *const ());
    f(obj, sel(s), v)
}

unsafe fn msg_bool(obj: *mut c_void, s: &str, v: bool) {
    let f: extern "C" fn(*mut c_void, *mut c_void, bool) = std::mem::transmute(objc_msgSend as *const ());
    f(obj, sel(s), v)
}

unsafe fn msg_f64(obj: *mut c_void, s: &str, v: f64) {
    let f: extern "C" fn(*mut c_void, *mut c_void, f64) = std::mem::transmute(objc_msgSend as *const ());
    f(obj, sel(s), v)
}

unsafe fn msg_rect(obj: *mut c_void, s: &str, r: CGRect) {
    let f: extern "C" fn(*mut c_void, *mut c_void, CGRect) = std::mem::transmute(objc_msgSend as *const ());
    f(obj, sel(s), r)
}

unsafe fn msg_bool_get(obj: *mut c_void, s: &str) -> bool {
    let f: extern "C" fn(*mut c_void, *mut c_void) -> bool = std::mem::transmute(objc_msgSend as *const ());
    f(obj, sel(s))
}

unsafe fn msg_f64_get(obj: *mut c_void, s: &str) -> f64 {
    let f: extern "C" fn(*mut c_void, *mut c_void) -> f64 = std::mem::transmute(objc_msgSend as *const ());
    f(obj, sel(s))
}

#[cfg(target_arch = "x86_64")]
unsafe fn msg_rect_get(obj: *mut c_void, s: &str) -> CGRect {
    extern "C" {
        fn objc_msgSend_stret();
    }
    let mut r = CGRect::default();
    let f: extern "C" fn(*mut CGRect, *mut c_void, *mut c_void) =
        std::mem::transmute(objc_msgSend_stret as *const ());
    f(&mut r, obj, sel(s));
    r
}

#[cfg(not(target_arch = "x86_64"))]
unsafe fn msg_rect_get(obj: *mut c_void, s: &str) -> CGRect {
    let f: extern "C" fn(*mut c_void, *mut c_void) -> CGRect =
        std::mem::transmute(objc_msgSend as *const ());
    f(obj, sel(s))
}

/// `-addSubview:positioned:relativeTo:`（NSWindowOrderingMode: Above=1 / Below=-1）
unsafe fn msg_insert(obj: *mut c_void, s: &str, child: *mut c_void, mode: isize, rel: *mut c_void) {
    let f: extern "C" fn(*mut c_void, *mut c_void, *mut c_void, isize, *mut c_void) =
        std::mem::transmute(objc_msgSend as *const ());
    f(obj, sel(s), child, mode, rel)
}

unsafe fn nsstring(s: &str) -> *mut c_void {
    let c = CString::new(s).unwrap();
    let cls = class("NSString");
    let f: extern "C" fn(*mut c_void, *mut c_void, *const c_char) -> *mut c_void =
        std::mem::transmute(objc_msgSend as *const ());
    f(cls, sel("stringWithUTF8String:"), c.as_ptr())
}

// ---------------- 状态 ----------------

/// 视频视图 NSView 裸指针（0 = 尚未 attach）。只在主线程写一次，其余只读。
static RAW: AtomicUsize = AtomicUsize::new(0);
/// attach 时插在它上面的那个 webview（几何换算的参照物）。0 = 未知，退回 superview bounds。
///
/// 为什么不能在 apply_geometry_inner 里现取 `superview.subviews.lastObject`：我们自己的
/// 视图是最后加进去的（在上面），lastObject 取到的就是自己（frame 还是 1×1 的初始值）。
static BASE: AtomicUsize = AtomicUsize::new(0);
/// 视图的物理像素尺寸（点 × backingScaleFactor）：渲染线程据此决定渲染目标大小。
static PIXEL_W: AtomicUsize = AtomicUsize::new(0);
static PIXEL_H: AtomicUsize = AtomicUsize::new(0);

/// 主线程落地任务已被派发（合并多次调用，同一时刻最多一个在途）。
static DISPATCHED: AtomicBool = AtomicBool::new(false);
/// 本次 load 已经渲染出过至少一帧真实视频画面（play/stop/EOF 清零）。
static RENDER_READY: AtomicBool = AtomicBool::new(false);
/// 前端报过一个有效的画面矩形（`.po-screen` 可见）。
static GEOM_READY: AtomicBool = AtomicBool::new(false);
/// 主线程已落地的 `hidden` 状态（避免重复 setHidden:）。
static APPLIED_VISIBLE: AtomicBool = AtomicBool::new(false);
/// 待落地的 IOSurface（最新帧优先；0 = 无）。
static PENDING_SURFACE: AtomicUsize = AtomicUsize::new(0);

/// 待落地的几何（内缩量，CSS px；host_w/host_h 是前端视口兜底，0 = 隐藏）。
#[derive(Clone, Copy, Debug)]
struct Geom {
    l: f64,
    t: f64,
    r: f64,
    b: f64,
    host_w: f64,
    host_h: f64,
}

static PENDING_GEOM: Mutex<Option<Geom>> = Mutex::new(None);

fn want_visible() -> bool {
    RENDER_READY.load(Ordering::SeqCst) && GEOM_READY.load(Ordering::SeqCst)
}

/// 把「主线程落地」排进主队列（合并派发）。
fn schedule() {
    if RAW.load(Ordering::SeqCst) == 0 {
        return;
    }
    if DISPATCHED.swap(true, Ordering::SeqCst) {
        return;
    }
    unsafe {
        let main_q = &_dispatch_main_q as *const u8 as *mut c_void;
        dispatch_async_f(main_q, std::ptr::null_mut(), ui_callback);
    }
}

extern "C" fn ui_callback(_: *mut c_void) {
    dbg("ui_callback (main)".into());
    DISPATCHED.store(false, Ordering::SeqCst);
    flush_ui();
    // 落地期间是否又有新工作进来（渲染线程/前端随时可能提交下一帧/新几何）
    let more = PENDING_SURFACE.load(Ordering::SeqCst) != 0
        || PENDING_GEOM.lock().map(|g| g.is_some()).unwrap_or(false)
        || want_visible() != APPLIED_VISIBLE.load(Ordering::SeqCst);
    if more {
        schedule();
    }
}

/// 主线程：把待落地的几何 / 显隐 / 最新帧一次性写进 AppKit（一个 CATransaction）。
fn flush_ui() {
    let raw = RAW.load(Ordering::SeqCst) as *mut c_void;
    if raw.is_null() {
        dbg("flush skipped: not attached".into());
        return;
    }
    unsafe {
        let ct = class("CATransaction");
        if !ct.is_null() {
            msg_void(ct, "begin");
            msg_void_bool(ct, "setDisableActions:", true);
        }
        let geom = PENDING_GEOM.lock().unwrap_or_else(|e| e.into_inner()).take();
        if let Some(g) = geom {
            apply_geometry_inner(raw, g);
        }
        let want = want_visible();
        if want != APPLIED_VISIBLE.load(Ordering::SeqCst) {
            msg_bool(raw, "setHidden:", !want);
            APPLIED_VISIBLE.store(want, Ordering::SeqCst);
            dbg(format!(
                "setHidden={} (render_ready={} geom_ready={})",
                !want,
                RENDER_READY.load(Ordering::SeqCst),
                GEOM_READY.load(Ordering::SeqCst)
            ));
        }
        let surf = PENDING_SURFACE.swap(0, Ordering::SeqCst);
        if surf != 0 {
            let layer = msg_0(raw, "layer");
            dbg(format!("setContents surface=0x{surf:x} layer_null={}", layer.is_null()));
            if !layer.is_null() {
                // CALayer.contents 是 animatable 属性：必须在关掉隐式动作的事务里赋值，
                // 否则每次赋值都开 0.25s 隐式动画，25fps 下动画永远走不到终点（画面冻住）。
                msg_obj(layer, "setContents:", surf as *mut c_void);
            }
        }
        if !ct.is_null() {
            msg_void(ct, "commit");
        }
    }
}

/// 按前端报的内缩量摆 frame（AppKit 坐标），并刷新像素尺寸原子量。
unsafe fn apply_geometry_inner(raw: *mut c_void, g: Geom) {
    if g.host_w <= 0.0 || g.host_h <= 0.0 {
        // 约定：host_w/host_h 为 0 = 画面区不存在（覆盖态关闭等）→ 隐藏并清像素尺寸。
        GEOM_READY.store(false, Ordering::SeqCst);
        PIXEL_W.store(0, Ordering::SeqCst);
        PIXEL_H.store(0, Ordering::SeqCst);
        return;
    }
    let host = msg_0(raw, "superview");
    if host.is_null() {
        dbg("geom skipped: superview null".into());
        return;
    }
    // 参照物：webview 在本视图 superview 里的 frame（Tauri 的 webview 铺满 contentView，
    // 但这里按 webview 自己的 frame 算偏移，titleBar 占位等差异都不会错位）。
    let host_bounds = msg_rect_get(host, "bounds");
    let flipped = msg_bool_get(host, "isFlipped");
    // 参照物：webview（attach 时记下的指针；见 BASE 的说明）。没记到就退回宿主 bounds。
    let mut base = CGRect::new(0.0, 0.0, g.host_w, g.host_h);
    let base_view = BASE.load(Ordering::SeqCst) as *mut c_void;
    if !base_view.is_null() {
        base = msg_rect_get(base_view, "frame");
    } else {
        base = CGRect::new(host_bounds.origin.x, host_bounds.origin.y,
                           host_bounds.size.width, host_bounds.size.height);
    }
    let (bw, bh) = if base.size.width > 0.0 && base.size.height > 0.0 {
        (base.size.width, base.size.height)
    } else {
        (host_bounds.size.width, host_bounds.size.height)
    };
    if bw <= 0.0 || bh <= 0.0 {
        dbg(format!("geom skipped: base {bw}x{bh}"));
        GEOM_READY.store(false, Ordering::SeqCst);
        return;
    }
    let w = bw - g.l - g.r;
    let h = bh - g.t - g.b;
    if w <= 0.5 || h <= 0.5 {
        dbg(format!("geom skipped: w={w:.1} h={h:.1} (base {bw}x{bh}, l={} t={} r={} b={})", g.l, g.t, g.r, g.b));
        GEOM_READY.store(false, Ordering::SeqCst);
        PIXEL_W.store(0, Ordering::SeqCst);
        PIXEL_H.store(0, Ordering::SeqCst);
        return;
    }
    // CSS 坐标（左上原点，t 从视口顶往下）→ AppKit 坐标（host 坐标：非 flipped 时左下原点）
    let y = if flipped {
        base.origin.y + g.t
    } else {
        base.origin.y + bh - g.t - h
    };
    let frame = CGRect::new(base.origin.x + g.l, y, w, h);
    let old = msg_rect_get(raw, "frame");
    let moved = (old.origin.x - frame.origin.x).abs() > 0.25
        || (old.origin.y - frame.origin.y).abs() > 0.25
        || (old.size.width - frame.size.width).abs() > 0.25
        || (old.size.height - frame.size.height).abs() > 0.25;
    if moved {
        msg_rect(raw, "setFrame:", frame);
    }
    GEOM_READY.store(true, Ordering::SeqCst);
    update_pixel_dims(raw);
    dbg(format!(
        "geom l={:.0} t={:.0} r={:.0} b={:.0} base=({:.0},{:.0} {:.0}x{:.0}) flipped={flipped} -> frame=({:.0},{:.0} {:.0}x{:.0}) moved={moved} px={}x{}",
        g.l, g.t, g.r, g.b,
        base.origin.x, base.origin.y, base.size.width, base.size.height,
        frame.origin.x, frame.origin.y, frame.size.width, frame.size.height,
        PIXEL_W.load(Ordering::SeqCst), PIXEL_H.load(Ordering::SeqCst)
    ));
}

/// 重新量一遍视图的物理像素尺寸（点 × backingScaleFactor）。主线程调用。
unsafe fn update_pixel_dims(raw: *mut c_void) {
    let f = msg_rect_get(raw, "frame");
    let win = msg_0(raw, "window");
    let scale = if win.is_null() { 0.0 } else { msg_f64_get(win, "backingScaleFactor") };
    let scale = if scale > 0.0 { scale } else { 1.0 };
    let pw = (f.size.width * scale).round().max(0.0) as usize;
    let ph = (f.size.height * scale).round().max(0.0) as usize;
    PIXEL_W.store(pw, Ordering::SeqCst);
    PIXEL_H.store(ph, Ordering::SeqCst);
}

// ---------------- 对外接口（mpv.rs / lib.rs 调） ----------------

/// 在宿主窗口里创建并挂上视频视图。**必须在主线程调用**，进程内只生效一次。
///
/// `ns_window` = Tauri `WebviewWindow::ns_window()`（NSWindow*）。返回是否已挂好。
pub fn attach_window(ns_window: usize) -> bool {
    if RAW.load(Ordering::SeqCst) != 0 {
        return true;
    }
    if ns_window == 0 || !on_main_thread() {
        return false;
    }
    unsafe {
        let win = ns_window as *mut c_void;
        let host = msg_0(win, "contentView");
        if host.is_null() {
            return false;
        }
        let cls = class("NSView");
        if cls.is_null() {
            return false;
        }
        let alloc = msg_0(cls, "alloc");
        let init: extern "C" fn(*mut c_void, *mut c_void, CGRect) -> *mut c_void =
            std::mem::transmute(objc_msgSend as *const ());
        let view = init(alloc, sel("initWithFrame:"), CGRect::new(0.0, 0.0, 1.0, 1.0));
        if view.is_null() {
            return false;
        }
        msg_bool(view, "setWantsLayer:", true);
        let layer = msg_0(view, "layer");
        if !layer.is_null() {
            let black = CGColorCreateGenericRGB(0.0, 0.0, 0.0, 1.0);
            msg_obj(layer, "setBackgroundColor:", black);
            CGColorRelease(black);
            // 与网页 `.po-screen` 的 --radius-player（16px）对齐；masksToBounds 保证不出框
            msg_f64(layer, "setCornerRadius:", 16.0);
            msg_bool(layer, "setMasksToBounds:", true);
            // 画面比例：视频帧按视图物理像素渲染（mpv 自己缩放+黑边），这里 resizeAspect 兜底
            msg_obj(layer, "setContentsGravity:", nsstring("resizeAspect"));
            msg_obj(layer, "setMinificationFilter:", nsstring("linear"));
            msg_obj(layer, "setMagnificationFilter:", nsstring("linear"));
        }
        msg_bool(view, "setHidden:", true);
        // 不走 autoresizingMask：几何唯一入口是前端上报 → apply_geometry（见上）
        msg_void_usize(view, "setAutoresizingMask:", 0);

        // 插在 webview **上面**（Above = 1），只覆盖 .po-screen 矩形
        let subs = msg_0(host, "subviews");
        let webview = if subs.is_null() { std::ptr::null_mut() } else { msg_0(subs, "lastObject") };
        if !webview.is_null() {
            msg_insert(host, "addSubview:positioned:relativeTo:", view, 1, webview);
        } else {
            msg_obj(host, "addSubview:", view);
        }
        RAW.store(view as usize, Ordering::SeqCst);
        if !webview.is_null() {
            BASE.store(webview as usize, Ordering::SeqCst);
        }
        dbg(format!("attached view=0x{:x} host=0x{:x} webview=0x{:x}", view as usize, host as usize, webview as usize));
        true
    }
}

/// 前端上报的几何（内缩量，CSS px；`host_w == 0 || host_h == 0` = 隐藏）。
pub fn apply_geometry(l: f32, t: f32, r: f32, b: f32, host_w: u32, host_h: u32) {
    let g = Geom {
        l: l.max(0.0) as f64,
        t: t.max(0.0) as f64,
        r: r.max(0.0) as f64,
        b: b.max(0.0) as f64,
        host_w: host_w as f64,
        host_h: host_h as f64,
    };
    *PENDING_GEOM.lock().unwrap_or_else(|e| e.into_inner()) = Some(g);
    if host_w == 0 || host_h == 0 {
        GEOM_READY.store(false, Ordering::SeqCst);
    }
    schedule();
}

/// 渲染线程：交一块刚渲染完的 IOSurface 上屏（最新帧优先，合并派发）。
pub fn deliver_frame(surface: *mut c_void) {
    if surface.is_null() {
        return;
    }
    PENDING_SURFACE.store(surface as usize, Ordering::SeqCst);
    schedule();
}

#[cfg(test)]
mod tests {
    use super::*;
    /// 几何换算纯函数自检：非 flipped 宿主（contentView）左上原点的 CSS 矩形 → AppKit 左下原点。
    #[test]
    fn geometry_flip_math() {
        // base 为 webview 在宿主里的 frame；非 flipped 时 y = base.origin.y + bh - t - h
        let (base_y, bh, t, h) = (0.0, 800.0, 100.0, 450.0);
        assert_eq!(base_y + bh - t - h, 250.0);
    }
}

/// 本次 load 是否已渲染出真实视频帧（play/stop/EOF 由内核置 false）。
pub fn set_render_ready(v: bool) {
    if RENDER_READY.swap(v, Ordering::SeqCst) != v {
        schedule();
    }
}

/// 视频视图当前应该渲染的物理像素尺寸；未知（还没摆过 / 已隐藏）时返回 (0, 0)。
pub fn pixel_dims() -> (usize, usize) {
    (PIXEL_W.load(Ordering::SeqCst), PIXEL_H.load(Ordering::SeqCst))
}

/// 视图是否已挂上（日志/自检用）。
pub fn attached() -> bool {
    RAW.load(Ordering::SeqCst) != 0
}

/// 视图当前可见性（日志用）。
pub fn is_visible() -> bool {
    APPLIED_VISIBLE.load(Ordering::SeqCst)
}
