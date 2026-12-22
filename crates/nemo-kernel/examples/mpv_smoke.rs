//! 内核 libmpv 冒烟（M1 验收用）：`NEMO_MPV_VO=null cargo run --example mpv_smoke -- <http url>`
//! 期望事件序列：Ready → Loaded → FirstFrame → TimePos… → Eof（或 LoadFailed）。
use std::sync::mpsc;
use std::time::{Duration, Instant};

use nemo_kernel::{KernelEvent, MediaSpec, MpvPlayer, PlayerConfig};

fn main() {
    let url = std::env::args()
        .nth(1)
        .unwrap_or_else(|| "http://127.0.0.1:8765/test.mp4".into());
    let (tx, rx) = mpsc::channel::<nemo_kernel::TaggedEvent>();
    let player = match MpvPlayer::new(PlayerConfig::default(), tx) {
        Ok(p) => p,
        Err(e) => {
            eprintln!("MPV INIT FAILED: {e}");
            std::process::exit(2);
        }
    };
    println!("libmpv = {:?}", MpvPlayer::lib_path());
    if let Ok(ms) = std::env::var("NEMO_SMOKE_DELAY_MS") {
        if let Ok(ms) = ms.parse::<u64>() {
            std::thread::sleep(std::time::Duration::from_millis(ms));
        }
    }
    let ytdl = std::env::var("NEMO_SMOKE_YTDL").map(|v| v == "1").unwrap_or(false);
    let proxy = std::env::var("NEMO_SMOKE_PROXY").unwrap_or_default();
    let mut spec = MediaSpec::new(url.clone(), ytdl);
    if ytdl && !proxy.is_empty() {
        spec.mpv_options = vec![
            ("http-proxy".into(), proxy.clone()),
            ("ytdl-raw-options".into(), format!("proxy={proxy}")),
            ("ytdl-format".into(), "bestvideo*[height<=?1080]+bestaudio/best[height<=?1080]".into()),
        ];
        assert!(spec.validate().is_ok(), "spec invalid: {:?}", spec.validate());
        assert!(spec.proxy_pairing_ok(), "proxy pairing red line");
    } else if !ytdl && !proxy.is_empty() {
        // direct 路线（`edl://` / HLS / muxed，`ytdl=false`）：只给 http-proxy（不配 ytdl-raw-options）
        spec.mpv_options = vec![("http-proxy".into(), proxy.clone())];
    }
    if let Ok(ua) = std::env::var("NEMO_SMOKE_UA") {
        // direct 路线：googlevideo 直链按 UA 签名（走 headers → http-header-fields）
        spec.headers.push(("User-Agent".into(), ua));
    }
    if !ytdl {
        assert!(spec.validate().is_ok(), "spec invalid: {:?}", spec.validate());
    }
    if let Err(e) = player.play(&spec) {
        eprintln!("PLAY FAILED: {e}");
        std::process::exit(3);
    }
    let start = Instant::now();
    loop {
        match rx.recv_timeout(Duration::from_secs(20)) {
            Ok(ev) => {
                println!(
                    "[{:>6}ms] epoch={} {:?}",
                    start.elapsed().as_millis(),
                    ev.epoch,
                    ev.event
                );
                match ev.event {
                    KernelEvent::Eof | KernelEvent::LoadFailed { .. } => break,
                    _ => {}
                }
            }
            Err(_) => {
                eprintln!("TIMEOUT waiting events");
                break;
            }
        }
        if start.elapsed() > Duration::from_secs(30) {
            break;
        }
    }
    player.stop();
    std::thread::sleep(Duration::from_millis(200));
}
