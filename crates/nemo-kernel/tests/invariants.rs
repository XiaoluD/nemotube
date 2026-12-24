//! 行为级不变量（property-style）——「契约即义务」的轻量落地。
//!
//! 划分：
//! - **形状**（op 数、事件名、白名单条目、JSON ↔ crate 常量）由
//!   `tools/test/kernel-contract.test.js`（G3 闸门）守；
//! - **行为**（校验语义、截断/脱敏语义、环形缓冲语义）由本文件守：
//!   小域穷举 + 确定性伪随机输入（xorshift64*，失败时 seed 可复现），
//!   零外部依赖（不引 proptest / rand，D-21 依赖预算不动）。
//!
//! 新增纯函数契约（`spec.rs` / `detail.rs` / `contract.rs`）时：先在这里补一条不变量，
//! 再写实现。改契约（先 ADR）时：把对应不变量一起改。

use nemo_kernel::contract::{LIMITS, MPV_OPTIONS_ALLOWLIST, SET_OPTION_ALLOWLIST};
use nemo_kernel::detail::{collect_detail, tail_chars, LogRing};
use nemo_kernel::spec::{validate_set_option, MediaSpec};

/// 确定性伪随机源（xorshift64*）：同 seed 同序列，失败可原样重放。
struct Rng(u64);

impl Rng {
    fn new(seed: u64) -> Self {
        Rng(seed)
    }
    fn next(&mut self) -> u64 {
        let mut x = self.0;
        x ^= x >> 12;
        x ^= x << 25;
        x ^= x >> 27;
        self.0 = x;
        x.wrapping_mul(0x2545_F491_4F6C_DD1D)
    }
    fn below(&mut self, n: usize) -> usize {
        (self.next() % n as u64) as usize
    }
    fn pick<'a, T>(&mut self, xs: &'a [T]) -> &'a T {
        &xs[self.below(xs.len())]
    }
    fn string(&mut self, max_len: usize, alphabet: &[char]) -> String {
        let len = self.below(max_len + 1);
        (0..len).map(|_| *self.pick(alphabet)).collect()
    }
}

const MULTIBYTE: &[char] = &['a', '?', '中', '文', '⏎', '𠀀', 'h', 't', 'p', '/', ' ', 'x'];

/// `MediaSpec::validate` 的规格（KERNEL-CONTRACT §4）写成可执行 oracle：
/// 1) url trim 后非空且 http(s):// / edl:// 开头，且无空白/控制字符；
/// 2) mpv_options key ∈ 白名单、不重复、值 ≤ 上限字符且无 \n \r NUL；
/// 3) headers 名非空、无 `:` CR LF；值无 CR LF；
/// 4) start_at 有限且 ≥ 0。
fn oracle_ok(s: &MediaSpec) -> bool {
    let url = s.url.trim();
    if url.is_empty()
        || !(url.starts_with("http://") || url.starts_with("https://") || url.starts_with("edl://"))
        || url.chars().any(|c| c.is_whitespace() || c.is_control())
    {
        return false;
    }
    let mut seen: Vec<&str> = Vec::new();
    for (k, v) in &s.mpv_options {
        if !MPV_OPTIONS_ALLOWLIST.contains(&k.as_str()) || seen.contains(&k.as_str()) {
            return false;
        }
        seen.push(k.as_str());
        if v.chars().count() > LIMITS.mpv_option_value_max_chars
            || v.chars().any(|c| c == '\n' || c == '\r' || c == '\0')
        {
            return false;
        }
    }
    for (name, value) in &s.headers {
        if name.trim().is_empty()
            || name.contains(':')
            || name.chars().any(|c| c == '\r' || c == '\n')
            || value.chars().any(|c| c == '\r' || c == '\n')
        {
            return false;
        }
    }
    if let Some(t) = s.start_at {
        if !t.is_finite() || t < 0.0 {
            return false;
        }
    }
    true
}

fn random_spec(rng: &mut Rng) -> MediaSpec {
    let prefixes = [
        "https://", "http://", "edl://", "ftp://", "", "HTTP://", "https://x",
    ];
    let bodies = ["", "a", "a b", "a\tb", "a\nb", "a\u{7f}b", "中文/路径", "a?x=1&y=2", "ok"];
    let mut s = MediaSpec::new(format!("{}{}", rng.pick(&prefixes), rng.pick(&bodies)), rng.next() & 1 == 0);

    // headers：0–3 条，偶发注入坏字符
    let hn = rng.below(4);
    for _ in 0..hn {
        let name = rng.string(6, &['A', 'b', ':', ' ', '\r', '\n', 'x']);
        let value = rng.string(6, &['v', ' ', '\r', '\n', '中']);
        s.headers.push((name, value));
    }
    // mpv_options：0–3 条，key 从白名单 + 杂键里抽
    let keys = [
        "http-proxy",
        "ytdl-raw-options",
        "ytdl-format",
        "http-header-fields",
        "HTTP-PROXY",
        "proxy",
        "vf",
    ];
    let on = rng.below(4);
    for _ in 0..on {
        let key = *rng.pick(&keys);
        let value = rng.string(8, &['v', 'a', 'l', '\n', '\r', '\0', '=', ',']);
        s.mpv_options.push((key.to_string(), value));
    }
    s.start_at = match rng.below(5) {
        0 => None,
        1 => Some(0.0),
        2 => Some(12.5),
        3 => Some(-0.001),
        _ => Some(f64::NAN),
    };
    s
}

#[test]
fn validate_matches_spec_oracle_on_random_specs() {
    let mut rng = Rng::new(0x9E37_79B9_7F4A_7C15);
    for i in 0..2000 {
        let spec = random_spec(&mut rng);
        let got = spec.validate().is_ok();
        assert_eq!(
            got,
            oracle_ok(&spec),
            "case #{i}: validate={got:?} spec={spec:?} err={:?}",
            spec.validate()
        );
    }
}

#[test]
fn validate_url_rules() {
    let ok = ["https://a.test/x", " http://a.test/x ", "edl://!delay_open,x;y"];
    for u in ok {
        assert!(MediaSpec::new(u, false).validate().is_ok(), "should accept {u:?}");
    }
    let bad = ["", "   ", "ftp://a.test", "file:///x", "https://a b", "https://a\tb", "edl://a\nb"];
    for u in bad {
        assert!(MediaSpec::new(u, false).validate().is_err(), "should reject {u:?}");
    }
}

#[test]
fn mpv_option_value_boundary_is_exact() {
    let max = LIMITS.mpv_option_value_max_chars;
    let at_limit = "x".repeat(max);
    let mut spec = MediaSpec::new("https://a.test/x", false);
    spec.mpv_options = vec![("http-proxy".into(), at_limit.clone())];
    assert!(spec.validate().is_ok(), "value == max must pass");

    spec.mpv_options = vec![("http-proxy".into(), format!("{at_limit}x"))];
    assert!(spec.validate().is_err(), "value == max+1 must fail");

    // 计数按 char 不按 byte：多字节字符恰好 max 个仍应通过
    let mb = "中".repeat(max);
    spec.mpv_options = vec![("http-proxy".into(), mb)];
    assert!(spec.validate().is_ok(), "multibyte value counted by chars");

    for ctl in ['\n', '\r', '\0'] {
        spec.mpv_options = vec![("http-proxy".into(), format!("a{ctl}b"))];
        assert!(spec.validate().is_err(), "control {ctl:?} must be rejected");
    }
}

#[test]
fn mpv_option_keys_are_closed_and_case_sensitive() {
    let mut spec = MediaSpec::new("https://a.test/x", false);
    for key in MPV_OPTIONS_ALLOWLIST {
        spec.mpv_options = vec![(key.to_string(), "v".into())];
        assert!(spec.validate().is_ok(), "allowlisted key {key} must pass");
    }
    let unknown = ["HTTP-PROXY", "Http-Proxy", "proxy", "volume", "vf", "", " http-proxy"];
    for key in unknown {
        spec.mpv_options = vec![(key.to_string(), "v".into())];
        assert!(spec.validate().is_err(), "unknown key {key:?} must be rejected");
    }
    // 同 key 重复（值都合法）必须拒
    spec.mpv_options = vec![("http-proxy".into(), "v1".into()), ("http-proxy".into(), "v2".into())];
    assert!(spec.validate().is_err(), "duplicate key must be rejected");
    assert_eq!(spec.mpv_options.len(), 2);
}

#[test]
fn headers_reject_injection_shape() {
    let mut spec = MediaSpec::new("https://a.test/x", false);
    spec.headers = vec![("Referer".into(), "https://a.test/".into())];
    assert!(spec.validate().is_ok());

    let bad: [(&str, &str); 7] = [
        ("", "v"),
        ("  ", "v"),
        ("X:Y", "v"),
        ("X\r", "v"),
        ("X\n", "v"),
        ("Referer", "a\rb"),
        ("Referer", "a\nb"),
    ];
    for (n, v) in bad {
        spec.headers = vec![(n.into(), v.into())];
        assert!(spec.validate().is_err(), "header ({n:?},{v:?}) must be rejected");
    }
}

#[test]
fn start_at_is_finite_and_non_negative() {
    for (t, want_ok) in [
        (None, true),
        (Some(0.0), true),
        (Some(3600.5), true),
        (Some(-0.001), false),
        (Some(f64::NAN), false),
        (Some(f64::INFINITY), false),
        (Some(f64::NEG_INFINITY), false),
    ] {
        let mut spec = MediaSpec::new("https://a.test/x", false);
        spec.start_at = t;
        assert_eq!(spec.validate().is_ok(), want_ok, "start_at={t:?}");
    }
}

#[test]
fn proxy_pairing_rule_is_iff() {
    let mut spec = MediaSpec::new("https://a.test/x", true);
    // ytdl 但没给 http-proxy → 恒 ok
    assert!(spec.proxy_pairing_ok());
    assert!(!spec.has_proxy_option());

    // ytdl + http-proxy：是否 ok 完全由 ytdl-raw-options 里有没有 `proxy=` 段决定
    spec.mpv_options = vec![("http-proxy".into(), "http://127.0.0.1:7890".into())];
    assert!(spec.has_proxy_option());
    assert!(!spec.proxy_pairing_ok(), "proxy without ytdl proxy= must fail");

    spec.mpv_options.push(("ytdl-raw-options".into(), "xproxy=http://p".into()));
    assert!(!spec.proxy_pairing_ok(), "prefix must be exact segment start");

    spec.mpv_options[1] = ("ytdl-raw-options".into(), "cachedir=/tmp,proxy=http://p".into());
    assert!(spec.proxy_pairing_ok(), "proxy= as a comma segment counts");

    // 非 ytdl（直链 / EDL）与 proxy 无关 → 恒 ok
    spec.ytdl = false;
    spec.mpv_options = vec![("http-proxy".into(), "http://p".into())];
    assert!(spec.proxy_pairing_ok());
}

#[test]
fn set_option_matches_oracle() {
    let mut rng = Rng::new(0xD1B5_4A32_D192_ED03);
    let keys = ["hwdec", "vf", "ytdl-format", "cache-secs", "speed", "HWDEC", "volume", ""];
    let max = LIMITS.mpv_option_value_max_chars;
    for i in 0..500 {
        let key = *rng.pick(&keys);
        let value = rng.string(12, &['v', ' ', '\n', '\r', '\0', '中']);
        let oracle = SET_OPTION_ALLOWLIST.contains(&key)
            && value.chars().count() <= max
            && !value.chars().any(|c| c == '\n' || c == '\r' || c == '\0');
        assert_eq!(validate_set_option(key, &value).is_ok(), oracle, "case #{i}: {key:?} {value:?}");
    }
    assert!(validate_set_option("speed", &"9".repeat(2048)).is_ok());
    assert!(validate_set_option("speed", &"9".repeat(2049)).is_err());
}

#[test]
fn tail_chars_is_bounded_and_utf8_safe() {
    let mut rng = Rng::new(0x1234_5678_9ABC_DEF1);
    for _ in 0..800 {
        let s = rng.string(24, MULTIBYTE);
        let max = rng.below(20);
        let out = tail_chars(&s, max);
        let n = s.chars().count();
        assert_eq!(out.chars().count(), n.min(max), "count bound for {s:?} max={max}");
        if n <= max {
            assert_eq!(out, s);
        } else {
            let want: String = s.chars().skip(n - max).collect();
            assert_eq!(out, want, "must be the exact suffix");
        }
    }
    assert_eq!(tail_chars("abc", 0), "");
    assert_eq!(tail_chars("", 0), "");
}

#[test]
fn collect_detail_never_exceeds_limit_and_never_leaks_secrets() {
    let mut rng = Rng::new(0x0BAD_C0DE_F00D_0001);
    let limit = LIMITS.detail_max_chars;
    let prefix = "no-first-frame after 15000ms; ";

    for i in 0..300 {
        let mut ring = LogRing::new();
        let n = rng.below(12);
        for _ in 0..n {
            match rng.below(5) {
                0 => ring.push(format!("Cookie: sid=SECRET{i}")),
                1 => ring.push(format!("authorization: Bearer SECRET{i}")),
                2 => ring.push(format!(
                    "[ytdl_hook] ERROR: GET https://x.test/v?token=SECRET{i} retry"
                )),
                3 => ring.push(rng.string(20, MULTIBYTE)),
                _ => {}
            }
        }
        let reason = if rng.next() & 1 == 0 {
            Some(format!("HTTP error 403 from https://x.test/v?key=SECRET{i}"))
        } else {
            None
        };
        let with_prefix = rng.next() & 1 == 0;

        let out = collect_detail(
            ring.lines(),
            reason.as_deref(),
            if with_prefix { Some(prefix) } else { None },
        );

        assert!(out.chars().count() <= limit, "case #{i}: len={} > {limit}", out.chars().count());
        if with_prefix {
            assert!(out.starts_with(prefix), "case #{i}: prefix must be kept");
        }
        assert!(!out.contains('\n') && !out.contains('\r'), "case #{i}: must be single line");
        let lower = out.to_ascii_lowercase();
        assert!(!lower.contains("cookie:"), "case #{i}: Cookie leaked: {out:?}");
        assert!(!lower.contains("authorization:"), "case #{i}: Authorization leaked: {out:?}");
        assert!(!out.contains("SECRET"), "case #{i}: secret leaked: {out:?}");
    }
}

#[test]
fn collect_detail_redacts_url_query_and_accepts_reason() {
    let ring = vec![
        "yt-dlp: not this prefix".to_string(),
        "[ytdl_hook] extracting https://www.youtube.com/watch?v=abc123&sig=zzz".to_string(),
        "ERROR: unable to download https://googlevideo.test/videoplayback?id=123&sig=zzz: 403"
            .to_string(),
    ];
    let plain = collect_detail(&ring, None, None);
    assert!(plain.contains("https://www.youtube.com/watch?…"), "query stripped: {plain:?}");
    assert!(plain.contains("https://googlevideo.test/videoplayback?…"), "query stripped: {plain:?}");
    assert!(!plain.contains("abc123") && !plain.contains("zzz"), "no secret token: {plain:?}");
    assert!(!plain.contains("not this prefix"), "other lines are not sampled");

    let with_reason = collect_detail(&ring, Some("end-file error"), None);
    assert!(with_reason.contains("end-file reason=end-file error"));

    let blank = collect_detail(&[], None, None);
    assert_eq!(blank, "");
}

#[test]
fn log_ring_keeps_only_the_tail() {
    let cap = LIMITS.mpv_log_ring_lines;
    let mut ring = LogRing::new();
    for i in 0..(cap * 2 + 3) {
        ring.push(format!("line-{i}"));
    }
    assert_eq!(ring.lines().len(), cap, "capacity = contract limit");
    assert_eq!(ring.lines()[0], format!("line-{}", cap + 3));
    assert_eq!(ring.lines()[cap - 1], format!("line-{}", cap * 2 + 2));

    ring.clear();
    assert!(ring.lines().is_empty());
    ring.push("a");
    assert_eq!(ring.lines(), &["a".to_string()]);
}
