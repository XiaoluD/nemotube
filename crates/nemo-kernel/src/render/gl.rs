//! macOS 端的 OpenGL 3.2 core **离屏**上下文（CGL）+ 只够 mpv render API 用的 GL 入口。
//!
//! 路线（对齐小丑鱼 2.1.4 已验证方案，`vo=libmpv`）：
//! libmpv render API 把画面渲进一块 **IOSurface 支撑的 FBO 颜色附件**，渲染线程只
//! `glFlush`，主线程把这块 IOSurface 直接赋给 `CALayer.contents`，由 WindowServer
//! 合成上屏 —— 全程不 glReadPixels，不依赖 Vulkan/MoltenVK，没有第二扇窗。
//!
//! 三条老坑（来自参考实现与实测）：
//!   1. **创建线程必须就是渲染线程**：GL render context 跨线程用会在 mpv 建内部纹理时
//!      报 `INVALID_FRAMEBUFFER_OPERATION`，所以本结构只在渲染线程里建/用；
//!   2. **3.2 core 强制要求 VAO**：没绑定 VAO 时任何 draw call 都 INVALID_OPERATION；
//!   3. **渲染完必须重新绑回自己的 FBO**（渲染过程中 mpv 会绑它自己的中间 FBO）。

use std::ffi::{c_char, c_void};

// ---------------- CGL ----------------

/// `kCGLPFAOpenGLProfile`。属性数组是「键值成对、0 结尾」。
const K_CGL_PFA_OPENGL_PROFILE: u32 = 99;
/// `kCGLOpenGLProfile3_2Core`（mpv 的 GPU renderer 最低要求）。
const K_CGL_OPENGL_PROFILE_3_2_CORE: u32 = 0x3200;

// GL 枚举（只列用到的）
const GL_TEXTURE_RECTANGLE: u32 = 0x84F5;
const GL_RGBA8: i32 = 0x8058;
const GL_BGRA: u32 = 0x80E1;
const GL_UNSIGNED_INT_8_8_8_8_REV: u32 = 0x8367;
const GL_FRAMEBUFFER: u32 = 0x8D40;
const GL_COLOR_ATTACHMENT0: u32 = 0x8CE0;
const GL_FRAMEBUFFER_COMPLETE: u32 = 0x8CD5;

/// 环形缓冲块数：3 块 = 至少 2 帧余量，避免覆盖 CA 正在合成的那块。
const RING: usize = 3;

type CGLPixelFormatObj = *mut c_void;
type CGLContextObj = *mut c_void;
type CFTypeRef = *mut c_void;
type IOSurfaceRef = *mut c_void;

#[link(name = "OpenGL", kind = "framework")]
extern "C" {
    fn CGLChoosePixelFormat(
        attribs: *const u32,
        pix: *mut CGLPixelFormatObj,
        npix: *mut i32,
    ) -> i32;
    fn CGLCreateContext(
        pix: CGLPixelFormatObj,
        share: CGLContextObj,
        ctx: *mut CGLContextObj,
    ) -> i32;
    fn CGLSetCurrentContext(ctx: CGLContextObj) -> i32;
    fn CGLDestroyPixelFormat(pix: CGLPixelFormatObj) -> i32;
    fn CGLDestroyContext(ctx: CGLContextObj) -> i32;
    /// 把一块 IOSurface 绑成 GL 纹理（零拷贝）。
    fn CGLTexImageIOSurface2D(
        ctx: CGLContextObj,
        target: u32,
        internal_format: u32,
        width: i32,
        height: i32,
        format: u32,
        ty: u32,
        io_surface: IOSurfaceRef,
        plane: u32,
    ) -> i32;

    fn glGenVertexArrays(n: i32, out: *mut u32);
    fn glBindVertexArray(id: u32);
    fn glGenFramebuffers(n: i32, out: *mut u32);
    fn glBindFramebuffer(target: u32, id: u32);
    fn glDeleteFramebuffers(n: i32, ids: *const u32);
    fn glGenTextures(n: i32, out: *mut u32);
    fn glBindTexture(target: u32, id: u32);
    fn glDeleteTextures(n: i32, ids: *const u32);
    fn glFramebufferTexture2D(target: u32, attachment: u32, textarget: u32, tex: u32, level: i32);
    fn glCheckFramebufferStatus(target: u32) -> u32;
    fn glFinish();
    fn glFlush();
}

#[link(name = "IOSurface", kind = "framework")]
extern "C" {
    fn IOSurfaceCreate(properties: *const c_void) -> IOSurfaceRef;
    static kIOSurfaceWidth: *const c_void;
    static kIOSurfaceHeight: *const c_void;
    static kIOSurfaceBytesPerElement: *const c_void;
    static kIOSurfaceBytesPerRow: *const c_void;
    static kIOSurfacePixelFormat: *const c_void;
    static kIOSurfaceColorSpace: *const c_void;
}

#[link(name = "CoreFoundation", kind = "framework")]
extern "C" {
    fn CFDictionaryCreate(
        allocator: *const c_void,
        keys: *const *const c_void,
        values: *const *const c_void,
        num_values: isize,
        key_callbacks: *const c_void,
        value_callbacks: *const c_void,
    ) -> *mut c_void;
    fn CFNumberCreate(allocator: *const c_void, the_type: i32, value: *const c_void) -> CFTypeRef;
    fn CFRelease(cf: *mut c_void);
}

#[link(name = "CoreGraphics", kind = "framework")]
extern "C" {
    static kCGColorSpaceSRGB: *const c_void;
}

extern "C" {
    fn dlsym(handle: *mut c_void, symbol: *const c_char) -> *mut c_void;
    fn dlopen(filename: *const c_char, flag: i32) -> *mut c_void;
}
/// `RTLD_DEFAULT`：在进程全局符号表里找。macOS 上是 `(void*)-2`。
const RTLD_DEFAULT: *mut c_void = -2isize as *mut c_void;
/// `RTLD_LAZY | RTLD_LOCAL`（Darwin 值）。
const RTLD_LAZY: i32 = 1;

/// mpv 问我们要 GL 函数地址时走这个口子：必须能返回**所有** GL 入口（mpv 内部会去拿
/// 我们没直接调用的那些），所以只能 dlsym，不能手写一张表。
pub extern "C" fn get_proc_address(_ctx: *mut c_void, name: *const c_char) -> *mut c_void {
    if name.is_null() {
        return std::ptr::null_mut();
    }
    unsafe {
        let p = dlsym(RTLD_DEFAULT, name);
        if !p.is_null() {
            return p;
        }
        // 兜底：显式 dlopen OpenGL.framework 后按句柄取（两级命名空间下 RTLD_DEFAULT 可能看不到）
        static HANDLE: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);
        let mut h = HANDLE.load(std::sync::atomic::Ordering::SeqCst) as usize as *mut c_void;
        if h.is_null() {
            let path = b"/System/Library/Frameworks/OpenGL.framework/OpenGL\0";
            h = dlopen(path.as_ptr() as *const c_char, RTLD_LAZY);
            HANDLE.store(h as usize, std::sync::atomic::Ordering::SeqCst);
        }
        if h.is_null() {
            return std::ptr::null_mut();
        }
        dlsym(h, name)
    }
}

unsafe fn cf_number_i32(v: i32) -> CFTypeRef {
    // kCFNumberSInt32Type = 3
    CFNumberCreate(std::ptr::null(), 3, &v as *const i32 as *const c_void)
}

/// 建一块 BGRA8 的 IOSurface（sRGB 标签：CA 合成时不做多余换算）。
unsafe fn make_surface(w: i32, h: i32) -> IOSurfaceRef {
    // 行距按 64 字节对齐：CGLTexImageIOSurface2D 对行距对齐有要求。
    let bpr = (w * 4 + 63) & !63;
    let nums = [w, h, 4, bpr, 0x42475241i32]; // 'BGRA'
    let n0 = cf_number_i32(nums[0]);
    let n1 = cf_number_i32(nums[1]);
    let n2 = cf_number_i32(nums[2]);
    let n3 = cf_number_i32(nums[3]);
    let n4 = cf_number_i32(nums[4]);
    let keys: [*const c_void; 6] = [
        kIOSurfaceWidth,
        kIOSurfaceHeight,
        kIOSurfaceBytesPerElement,
        kIOSurfaceBytesPerRow,
        kIOSurfacePixelFormat,
        kIOSurfaceColorSpace,
    ];
    let vals: [*const c_void; 6] = [
        n0 as *const c_void,
        n1 as *const c_void,
        n2 as *const c_void,
        n3 as *const c_void,
        n4 as *const c_void,
        kCGColorSpaceSRGB,
    ];
    let dict = CFDictionaryCreate(
        std::ptr::null(),
        keys.as_ptr(),
        vals.as_ptr(),
        6,
        std::ptr::null(),
        std::ptr::null(),
    );
    let surf = if dict.is_null() {
        std::ptr::null_mut()
    } else {
        IOSurfaceCreate(dict)
    };
    if !dict.is_null() {
        CFRelease(dict);
    }
    for n in [n0, n1, n2, n3, n4] {
        if !n.is_null() {
            CFRelease(n);
        }
    }
    surf
}

/// 环形缓冲里的一块：IOSurface + 绑在它上面的 GL 纹理 + 以它为颜色附件的 FBO。
struct SurfaceSlot {
    ios: IOSurfaceRef,
    tex: u32,
    fbo: u32,
}

/// 离屏 GL 上下文 + 一组 IOSurface 支撑的 FBO（环形复用）。
pub struct GlCtx {
    ctx: CGLContextObj,
    pf: CGLPixelFormatObj,
    vao: u32,
    slots: Vec<SurfaceSlot>,
    /// 刚渲染完（已 flush）的那一块。
    cur: usize,
    w: i32,
    h: i32,
}

impl GlCtx {
    /// 建 3.2 core 离屏上下文并置为 current；失败返回 None 并打日志。
    pub fn new() -> Option<GlCtx> {
        let attrs: [u32; 3] = [K_CGL_PFA_OPENGL_PROFILE, K_CGL_OPENGL_PROFILE_3_2_CORE, 0];
        let mut pf: CGLPixelFormatObj = std::ptr::null_mut();
        let mut npix: i32 = 0;
        let rc = unsafe { CGLChoosePixelFormat(attrs.as_ptr(), &mut pf, &mut npix) };
        if rc != 0 || pf.is_null() {
            eprintln!("[mpv] GPU: CGLChoosePixelFormat 失败 rc={rc}");
            return None;
        }
        let mut ctx: CGLContextObj = std::ptr::null_mut();
        let rc = unsafe { CGLCreateContext(pf, std::ptr::null_mut(), &mut ctx) };
        if rc != 0 || ctx.is_null() {
            eprintln!("[mpv] GPU: CGLCreateContext 失败 rc={rc}");
            unsafe { CGLDestroyPixelFormat(pf) };
            return None;
        }
        unsafe { CGLSetCurrentContext(ctx) };
        // 3.2 core 下没有 VAO 就什么都不能画
        let mut vao: u32 = 0;
        unsafe {
            glGenVertexArrays(1, &mut vao);
            glBindVertexArray(vao);
        }
        Some(GlCtx { ctx, pf, vao, slots: Vec::new(), cur: 0, w: 0, h: 0 })
    }

    /// 上下文置为 current（mpv 渲染前后都要）。
    pub fn make_current(&self) {
        unsafe { CGLSetCurrentContext(self.ctx) };
    }

    /// 销毁现有环形缓冲（尺寸变了 / Drop）。
    fn destroy_slots(&mut self) {
        self.make_current();
        for s in self.slots.drain(..) {
            unsafe {
                if s.fbo != 0 {
                    let f = s.fbo;
                    glDeleteFramebuffers(1, &f);
                }
                if s.tex != 0 {
                    let t = s.tex;
                    glDeleteTextures(1, &t);
                }
                if !s.ios.is_null() {
                    CFRelease(s.ios);
                }
            }
        }
    }

    /// 按目标尺寸建 RING 块「IOSurface 纹理 FBO」，尺寸变了才重建。
    fn ensure_slots(&mut self, w: i32, h: i32) {
        if !self.slots.is_empty() && self.w == w && self.h == h {
            return;
        }
        self.destroy_slots();
        self.make_current();
        let mut ok = 0usize;
        for _ in 0..RING {
            let ios = unsafe { make_surface(w, h) };
            if ios.is_null() {
                eprintln!("[mpv] GPU: IOSurfaceCreate 失败（{w}x{h}）");
                break;
            }
            let mut tex: u32 = 0;
            let mut fbo: u32 = 0;
            let mut good = false;
            unsafe {
                glGenTextures(1, &mut tex);
                glBindTexture(GL_TEXTURE_RECTANGLE, tex);
                let rc = CGLTexImageIOSurface2D(
                    self.ctx,
                    GL_TEXTURE_RECTANGLE,
                    GL_RGBA8 as u32,
                    w,
                    h,
                    GL_BGRA,
                    GL_UNSIGNED_INT_8_8_8_8_REV,
                    ios,
                    0,
                );
                if rc != 0 {
                    eprintln!("[mpv] GPU: CGLTexImageIOSurface2D 失败 rc={rc}");
                } else {
                    glGenFramebuffers(1, &mut fbo);
                    glBindFramebuffer(GL_FRAMEBUFFER, fbo);
                    glFramebufferTexture2D(
                        GL_FRAMEBUFFER,
                        GL_COLOR_ATTACHMENT0,
                        GL_TEXTURE_RECTANGLE,
                        tex,
                        0,
                    );
                    let status = glCheckFramebufferStatus(GL_FRAMEBUFFER);
                    if status != GL_FRAMEBUFFER_COMPLETE {
                        eprintln!("[mpv] GPU: IOSurface FBO 不完整 status=0x{status:X}");
                    } else {
                        good = true;
                    }
                }
            }
            if good {
                self.slots.push(SurfaceSlot { ios, tex, fbo });
                ok += 1;
            } else {
                unsafe {
                    if fbo != 0 {
                        glDeleteFramebuffers(1, &fbo);
                    }
                    if tex != 0 {
                        glDeleteTextures(1, &tex);
                    }
                    CFRelease(ios);
                }
                break;
            }
        }
        if ok == 0 {
            eprintln!("[mpv] GPU: IOSurface 环形缓冲一块都没建起来");
        }
        self.cur = RING - 1;
        self.w = w;
        self.h = h;
    }

    /// 取下一块环形缓冲的 FBO（给 mpv 的 `MPV_RENDER_PARAM_OPENGL_FBO`）。
    pub fn fbo_for(&mut self, w: i32, h: i32) -> (i32, i32, i32) {
        self.ensure_slots(w, h);
        if self.slots.is_empty() {
            return (0, w, h);
        }
        self.cur = (self.cur + 1) % self.slots.len();
        (self.slots[self.cur].fbo as i32, w, h)
    }

    /// 渲染完只 flush（把命令交给 GPU），**不** glFinish、不读回。
    /// CA 合成时通过 IOSurface 的隐式同步等 GPU 写完。
    pub fn flush(&self) {
        unsafe { glFlush() };
    }

    /// 刚渲染完的那块 IOSurface（交给 `layer.contents`）。
    pub fn surface(&self) -> *mut c_void {
        self.slots
            .get(self.cur)
            .map(|s| s.ios as *mut c_void)
            .unwrap_or(std::ptr::null_mut())
    }
}

impl Drop for GlCtx {
    fn drop(&mut self) {
        self.destroy_slots();
        self.make_current();
        unsafe {
            if self.vao != 0 {
                glBindVertexArray(0);
                // 释放 VAO 依赖扩展入口；进程退出/渲染线程结束时不强求，省一个符号依赖。
                let _ = glFinish();
            }
            CGLSetCurrentContext(std::ptr::null_mut());
            if !self.ctx.is_null() {
                CGLDestroyContext(self.ctx);
            }
            if !self.pf.is_null() {
                CGLDestroyPixelFormat(self.pf);
            }
        }
    }
}
