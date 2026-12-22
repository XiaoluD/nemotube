//! 诊断小工具：打印 libmpv 的 `START_FILE` / `END_FILE(playlist_entry_id)` / `FILE_LOADED` 序列。
//!
//! 用途：内核的事件归属（`mpv.rs` 的 `LoadState`）依赖「mpv 在 `START_FILE` / `END_FILE` 里
//! 带 `playlist_entry_id`」这个事实。换 libmpv 版本、或怀疑切行竞态又回来时，跑它确认：
//!
//! ```text
//! cargo run --offline -q --example ids_probe -p nemo-kernel -- target/Frameworks/libmpv.2.dylib
//! ```
//!
//! 期望（第一个 URL 指向一个拒绝连接的端口，`http://127.0.0.1:9/nope.mp4`）：
//! ```text
//! START_FILE entry=1
//! END_FILE reason=4 error=-13 entry=1     ← 同一个 entry id
//! ```
//! 带第二个 URL 时，两条 load 的 entry id 必须不同（= 归属判定的前提）。
//! 只读诊断，**不参与** app 与 `verify.sh`。
use std::ffi::{CStr, CString};
use std::os::raw::{c_char, c_int, c_void};

use libloading::Library;

#[repr(C)]
struct MpvEventProperty {
    name: *const c_char,
    format: c_int,
    data: *mut c_void,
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
struct MpvEventStartFile {
    playlist_entry_id: i64,
}

#[repr(C)]
struct MpvEvent {
    event_id: c_int,
    error: c_int,
    reply_userdata: u64,
    data: *mut c_void,
}

fn main() {
    let path = match std::env::args().nth(1) {
        Some(p) => p,
        None => {
            eprintln!("usage: ids_probe <libmpv.dylib> [second-url]");
            std::process::exit(2);
        }
    };
    let url2 = std::env::args().nth(2);
    unsafe {
        let lib = match Library::new(&path) {
            Ok(l) => l,
            Err(e) => {
                eprintln!("dlopen {path} failed: {e}");
                std::process::exit(2);
            }
        };
        let create: unsafe extern "C" fn() -> *mut c_void = *lib.get(b"mpv_create\0").unwrap();
        let initialize: unsafe extern "C" fn(*mut c_void) -> c_int =
            *lib.get(b"mpv_initialize\0").unwrap();
        let set_opt: unsafe extern "C" fn(*mut c_void, *const c_char, *const c_char) -> c_int =
            *lib.get(b"mpv_set_option_string\0").unwrap();
        let command: unsafe extern "C" fn(*mut c_void, *const *const c_char) -> c_int =
            *lib.get(b"mpv_command\0").unwrap();
        let wait_event: unsafe extern "C" fn(*mut c_void, f64) -> *mut MpvEvent =
            *lib.get(b"mpv_wait_event\0").unwrap();

        let ctx = create();
        if ctx.is_null() {
            eprintln!("mpv_create failed");
            std::process::exit(2);
        }
        for (k, v) in [
            ("config", "no"),
            ("terminal", "no"),
            ("vo", "null"),
            ("idle", "yes"),
            ("keep-open", "no"),
            ("audio", "no"),
            ("msg-level", "all=no"),
        ] {
            let k = CString::new(k).unwrap();
            let v = CString::new(v).unwrap();
            set_opt(ctx, k.as_ptr(), v.as_ptr());
        }
        if initialize(ctx) < 0 {
            eprintln!("mpv_initialize failed");
            std::process::exit(2);
        }

        let load = |u: &str| {
            let a = CString::new("loadfile").unwrap();
            let b = CString::new(u).unwrap();
            let r = CString::new("replace").unwrap();
            let args = [a.as_ptr(), b.as_ptr(), r.as_ptr(), std::ptr::null()];
            command(ctx, args.as_ptr());
        };

        load("http://127.0.0.1:9/nope.mp4"); // discard 端口：连接被拒
        std::thread::sleep(std::time::Duration::from_millis(400));
        if let Some(u2) = &url2 {
            println!("--- second loadfile {u2} ---");
            load(u2);
        }
        let t0 = std::time::Instant::now();
        while t0.elapsed().as_millis() < 4000 {
            let ev = wait_event(ctx, 0.2);
            if ev.is_null() {
                continue;
            }
            let ev = &*ev;
            match ev.event_id {
                1 => {
                    println!("SHUTDOWN");
                    break;
                }
                5 => println!("COMMAND_REPLY userdata={}", ev.reply_userdata),
                6 => {
                    if ev.data.is_null() {
                        println!("START_FILE (no data)");
                    } else {
                        let d = &*(ev.data as *const MpvEventStartFile);
                        println!("START_FILE entry={}", d.playlist_entry_id);
                    }
                }
                7 => {
                    if ev.data.is_null() {
                        println!("END_FILE (no data)");
                    } else {
                        let d = &*(ev.data as *const MpvEventEndFile);
                        println!(
                            "END_FILE reason={} error={} entry={}",
                            d.reason, d.error, d.playlist_entry_id
                        );
                    }
                }
                8 => println!("FILE_LOADED"),
                22 => {
                    if ev.data.is_null() {
                        continue;
                    }
                    let d = &*(ev.data as *const MpvEventProperty);
                    if d.name.is_null() {
                        continue;
                    }
                    if CStr::from_ptr(d.name).to_string_lossy() == "time-pos" {
                        println!("time-pos");
                    }
                }
                other => println!("event {other}"),
            }
        }
        println!("done");
    }
}
