use nemo_kernel::contract::{self, LIMITS};
use nemo_kernel::detail::{collect_detail, tail_chars, LogRing};
use nemo_kernel::events::{KernelError, KernelEvent};
use nemo_kernel::ffi;
use nemo_kernel::spec::{validate_set_option, MediaSpec, PlayerConfig};

#[test]
fn contract_cardinalities_match_r4() {
    assert_eq!(contract::SCHEMA, "nemo-kernel-contract/1");
    assert_eq!(contract::CONTRACT_VERSION, "1.0");
    assert_eq!(contract::REVISION, 4);
    assert_eq!(contract::OPS.len(), 10);
    assert_eq!(contract::EVENTS.len(), 8);
    assert_eq!(contract::ERRORS.len(), 4);
    assert_eq!(contract::MPV_OPTIONS_ALLOWLIST.len(), 4);
    assert_eq!(contract::SET_OPTION_ALLOWLIST.len(), 5);
    assert_eq!(contract::TOMBSTONES.len(), 4);
    assert_eq!(LIMITS.first_frame_timeout_ms, 15_000);
    assert_eq!(LIMITS.time_pos_hz, 4);
    assert_eq!(LIMITS.detail_max_chars, 300);
    assert_eq!(LIMITS.mpv_option_value_max_chars, 2048);
    assert_eq!(LIMITS.mpv_log_ring_lines, 64);
    // 错误码枚举 ↔ 契约数组逐项一致
    for (e, s) in KernelError::ALL.iter().zip(contract::ERRORS.iter()) {
        assert_eq!(e.code(), *s);
        assert_eq!(KernelError::from_code(s), Some(*e));
    }
    // 事件名全部在契约数组里且不重复
    for name in contract::EVENTS {
        assert!(contract::is_event(name), "{name}");
    }
    assert_eq!(nemo_kernel::version(), "1.0.0");
    assert_eq!(nemo_kernel::kernel_info()["ops"], 10);
    assert_eq!(nemo_kernel::kernel_info()["events"], 8);
}

#[test]
fn media_spec_roundtrip_and_defaults() {
    let spec = MediaSpec {
        url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ".into(),
        headers: vec![("Referer".into(), "https://www.youtube.com/".into())],
        ytdl: true,
        start_at: Some(41.0),
        title: Some("demo".into()),
        mpv_options: vec![
            ("http-proxy".into(), "http://127.0.0.1:7890".into()),
            (
                "ytdl-raw-options".into(),
                "proxy=http://127.0.0.1:7890,extractor-args=youtube:player_client=tv".into(),
            ),
            ("ytdl-format".into(), "bestvideo*[height<=1080]+bestaudio/best".into()),
        ],
    };
    assert!(spec.validate().is_ok());
    assert!(spec.proxy_pairing_ok());
    let js = serde_json::to_string(&spec).unwrap();
    let back: MediaSpec = serde_json::from_str(&js).unwrap();
    assert_eq!(spec, back);

    // 缺省可选字段可反序列化（只有 url + ytdl）
    let min: MediaSpec = serde_json::from_str(r#"{"url":"http://127.0.0.1:1/x","ytdl":false}"#).unwrap();
    assert!(min.headers.is_empty());
    assert!(min.mpv_options.is_empty());
    assert!(min.start_at.is_none());
    assert!(min.validate().is_ok());

    // r3：edl://（direct 引擎音视频分离直链合成）通过校验；含空白仍拒
    let edl = MediaSpec::new(
        "edl://!new_stream;!no_clip;!delay_open,media_type=video,codec=h264;%12%https://x/v,length=10;!new_stream;!delay_open,media_type=audio,codec=aac;%12%https://x/a,length=10",
        false,
    );
    assert!(edl.validate().is_ok());
    let mut bad_edl = edl.clone();
    bad_edl.url = format!("{} x", edl.url);
    assert!(bad_edl.validate().unwrap_err().contains("whitespace"));
}

#[test]
fn media_spec_rejects_bad_inputs() {
    let mut s = MediaSpec::new("", false);
    assert!(s.validate().unwrap_err().contains("empty"));
    s.url = "ftp://x".into();
    assert!(s.validate().unwrap_err().contains("http"));
    // r3：edl:// 允许（direct 引擎音视频分离 EDL），其余非 http(s) 仍拒
    s.url = "file:///etc/passwd".into();
    assert!(s.validate().unwrap_err().contains("http"));
    s.url = "javascript:alert(1)".into();
    assert!(s.validate().is_err());
    s.url = "https://www.youtube.com/watch?v=a b".into();
    assert!(s.validate().unwrap_err().contains("whitespace"));

    let mut s = MediaSpec::new("https://www.youtube.com/watch?v=dQw4w9WgXcQ", true);
    s.mpv_options.push(("volume".into(), "50".into()));
    assert!(s.validate().unwrap_err().contains("not allowed"));

    s.mpv_options = vec![("ytdl-format".into(), "a\nb".into())];
    assert!(s.validate().unwrap_err().contains("control"));

    s.mpv_options = vec![("ytdl-format".into(), "x".repeat(2049))];
    assert!(s.validate().unwrap_err().contains("too long"));

    s.mpv_options = vec![("http-proxy".into(), "http://127.0.0.1:7890".into())];
    assert!(s.validate().is_ok());
    assert!(!s.proxy_pairing_ok(), "ytdl=true + http-proxy 缺 ytdl-raw-options 必须红");

    s.headers.push(("X Bad".into(), "ok".into()));
    s.mpv_options.clear();
    s.headers[0].0 = "X:Bad".into();
    assert!(s.validate().unwrap_err().contains("header"));
}

#[test]
fn set_option_allowlist_is_separate_from_mpv_options() {
    assert!(validate_set_option("hwdec", "videotoolbox").is_ok());
    assert!(validate_set_option("cache-secs", "15").is_ok());
    // mpv_options 的 key 不在 set_option 白名单
    assert!(validate_set_option("http-proxy", "http://127.0.0.1:7890").is_err());
    // set_option 的 key 不在 mpv_options 白名单
    let mut s = MediaSpec::new("https://www.youtube.com/watch?v=dQw4w9WgXcQ", true);
    s.mpv_options.push(("hwdec".into(), "auto".into()));
    assert!(s.validate().is_err());
}

#[test]
fn player_config_defaults() {
    let c = PlayerConfig::default();
    assert_eq!(c.hwdec, "auto-safe");
    assert_eq!(c.max_height, Some(1080));
    assert_eq!(c.volume, 80.0);
    assert_eq!(c.cache_secs, 10);
}

#[test]
fn bridge_events_names_and_payloads() {
    let ev = KernelEvent::FirstFrame { ms: 274 };
    assert_eq!(ev.bridge_name(), "kernel:first-frame");
    assert_eq!(ev.to_bridge()["payload"]["ms"], 274);

    let ev = KernelEvent::LoadFailed {
        code: KernelError::LoadFailed,
        detail: "ERROR: [youtube] x: Video unavailable".into(),
    };
    assert_eq!(ev.bridge_name(), "kernel:load-failed");
    assert_eq!(ev.to_bridge()["payload"]["code"], "MEDIA_LOAD_FAILED");

    let ev = KernelEvent::Loaded {
        duration: 212.0,
        width: 1920,
        height: 1080,
        vcodec: "h264".into(),
        acodec: "aac".into(),
    };
    let b = ev.to_bridge();
    assert_eq!(b["event"], "kernel:loaded");
    assert_eq!(b["payload"]["height"], 1080);

    assert_eq!(KernelEvent::Ready.bridge_name(), "kernel:ready");
    assert_eq!(KernelEvent::Eof.bridge_name(), "kernel:eof");
    assert_eq!(KernelEvent::Paused(true).payload()["paused"], true);
    assert_eq!(KernelEvent::TimePos { pos: 1.5 }.payload()["pos"], 1.5);
    assert_eq!(KernelEvent::GeometryAck { epoch: 7 }.payload()["epoch"], 7);
}

#[test]
fn detail_sampling_redacts_and_truncates() {
    let mut ring = LogRing::new();
    ring.push("[ytdl_hook] starting yt-dlp"); // 不以 ERROR: 但以 [ytdl_hook] 开头 → 被取
    ring.push("Cookie: SECRET=1");
    ring.push("Authorization: Bearer SECRET");
    ring.push("ERROR: [youtube] dQw4w9WgXcQ: Video unavailable https://www.youtube.com/watch?v=x&sig=abcd");
    ring.push("some unrelated noise");
    let d = collect_detail(ring.lines(), Some("error"), None);
    assert!(!d.contains("SECRET"), "敏感行必须丢弃: {d}");
    assert!(d.contains("ERROR: [youtube]"), "{d}");
    assert!(d.contains("?…"), "query 必须脱敏: {d}");
    assert!(!d.contains("sig=abcd"), "{d}");
    assert!(d.contains("end-file reason=error"), "{d}");
    assert!(!d.contains('\n'));
    assert!(d.chars().count() <= 300);

    // 截尾按字符边界（多字节）
    let long = format!("ERROR: {}", "错".repeat(400));
    let mut ring = LogRing::new();
    ring.push(long);
    let d = collect_detail(ring.lines(), None, None);
    assert_eq!(d.chars().count(), 300);
    assert!(d.chars().all(|c| c == '错'), "取最后 300 个 char：{d:.20}");

    // 前缀占用上限
    let d = collect_detail(&["ERROR: x".to_string()], None, Some("no-first-frame after 15000ms; "));
    assert!(d.starts_with("no-first-frame after 15000ms; "));
    assert!(d.chars().count() <= 300);

    // 空输入
    assert_eq!(collect_detail(&[], None, None), "");
    // 环形缓冲上限 64 行，丢最旧
    let mut r = LogRing::new();
    for i in 0..70 {
        r.push(format!("ERROR: line {i}"));
    }
    assert_eq!(r.lines().len(), 64);
    assert!(r.lines()[0].contains("line 6"));
}

#[test]
fn tail_chars_never_breaks_utf8() {
    assert_eq!(tail_chars("abcdef", 3), "def");
    assert_eq!(tail_chars("中文测试", 2), "测试");
    assert_eq!(tail_chars("abc", 10), "abc");
    assert_eq!(tail_chars("abc", 0), "");
}

#[test]
fn ffi_probe_order_matches_nemo() {
    use std::path::{Path, PathBuf};
    let exe = Path::new("/Applications/NemoTube.app/Contents/MacOS");
    let home = Path::new("/Users/u");
    let c = ffi::candidate_paths(exe, Some(home));
    let expect: Vec<PathBuf> = vec![
        "/Applications/NemoTube.app/Contents/MacOS/lib/libmpv.dylib".into(),
        "/Applications/NemoTube.app/Contents/MacOS/Frameworks/libmpv.dylib".into(),
        "/Applications/NemoTube.app/Contents/MacOS/Frameworks/libmpv.2.dylib".into(),
        "/Users/u/.nemo/mpv/opt/mpv/lib/libmpv.2.dylib".into(),
        "/opt/homebrew/lib/libmpv.dylib".into(),
        "/usr/local/lib/libmpv.dylib".into(),
    ];
    assert_eq!(c, expect);
    assert_eq!(ffi::EXPECTED_CLIENT_API, (2, 6));

    // 全不存在的候选 → KERNEL_UNAVAILABLE（不 panic）
    let missing = vec![PathBuf::from("/nonexistent/libmpv.dylib")];
    assert_eq!(ffi::probe_in(&missing).unwrap_err(), KernelError::Unavailable);
    assert_eq!(
        KernelError::Unavailable.code(),
        "KERNEL_UNAVAILABLE"
    );
}
