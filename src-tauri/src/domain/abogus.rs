//! 抖音 `a_bogus` 签名（纯 Rust，无外部 crate）。
//!
//! 从 MyDouyin `internal/sign`（Apache-2.0，源自 Evil0ctal/Douyin_TikTok_Download_API 的
//! `abogus.py` / bdms 1.0.1.19-fix.01）逐行移植：SM3（GB/T 32905-2016）×2 摘要 + 字段表 +
//! 噪声展开 + 自定义 RC4 + 自定义字母表 base64。单测内嵌浏览器生成样本做字段级对拍。

const SALT: &str = "dhzx";
const PAYLOAD_KEY: u8 = 0xD3;
const PAGE_ID: u32 = 6241;
const AID: u32 = 6383;
/// 2024-07-24T16:00:00Z（毫秒）；一个字段数自此经过的 14 天周期数。
const FORTNIGHT_EPOCH: i64 = 1_721_836_800_000;

pub const ALPHABET_S3: &str = "ckdp1h4ZKsUB80/Mfvw36XIgR25+WQAlEi7NLboqYTOPuzmFjJnryx9HVGDaStCe";
pub const ALPHABET_S4: &str = "Dkdpgh2ZmsQB80/MfvV36XI1R45-WUAlEixNLwoqYTOPuzKFjJnry79HbGcaStCe";
/// 可读的浏览器指纹字段：inner/outer/avail/screen 尺寸 + 平台。
pub const DEFAULT_BROWSER_INFO: &str = "1920|947|1920|1032|1920|1032|1920|1080|Win32";

const NOISE_MASKS: [u8; 3] = [0x91, 0x42, 0x2C];
const DATA_MASKS: [u8; 3] = [0x6E, 0xBD, 0xD3];
/// 50 个标量字段（`L<n>`）的输出顺序。
const FIELD_ORDER: [usize; 50] = [
    34, 44, 56, 61, 73, 29, 70, 45, 35, 49, 38, 66, 51, 68, 28, 48, 64, 47, 30, 71, 26, 55, 31, 69, 59, 40, 62, 63,
    27, 72, 41, 74, 57, 52, 42, 39, 33, 67, 53, 43, 65, 46, 36, 24, 60, 32, 79, 80, 84, 85,
];

/// 轻量 PRNG（SplitMix64）：只需 `next_u32() % n` 对齐 Go 的 `rand.IntN` 调用序列。
struct Rng(u64);

impl Rng {
    fn new(seed: u64) -> Self {
        Rng(seed | 1)
    }
    fn next_u64(&mut self) -> u64 {
        self.0 = self.0.wrapping_add(0x9E37_79B9_7F4A_7C15);
        let mut z = self.0;
        z = (z ^ (z >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
        z ^ (z >> 31)
    }
    fn int_n(&mut self, n: u32) -> u32 {
        if n == 0 {
            return 0;
        }
        ((self.next_u64() >> 32) as u32) % n
    }
}

/// SM3（GB/T 32905-2016）。
pub fn sm3(msg: &[u8]) -> [u8; 32] {
    let mut state: [u32; 8] = [
        0x7380_166F, 0x4914_B2B9, 0x1724_42D7, 0xDA8A_0600, 0xA96F_30BC, 0x1631_38AA, 0xE38D_EE4D, 0xB0FB_0E4E,
    ];
    let mut padded = msg.to_vec();
    padded.push(0x80);
    while padded.len() % 64 != 56 {
        padded.push(0);
    }
    padded.extend_from_slice(&((msg.len() as u64).wrapping_mul(8)).to_be_bytes());
    let p1 = |x: u32| x ^ x.rotate_left(15) ^ x.rotate_left(23);
    for chunk in padded.chunks(64) {
        let mut w = [0u32; 68];
        for i in 0..16 {
            w[i] = u32::from_be_bytes([chunk[4 * i], chunk[4 * i + 1], chunk[4 * i + 2], chunk[4 * i + 3]]);
        }
        for j in 16..68 {
            w[j] = p1(w[j - 16] ^ w[j - 9] ^ w[j - 3].rotate_left(15))
                ^ w[j - 13].rotate_left(7)
                ^ w[j - 6];
        }
        let (mut a, mut b, mut c, mut d, mut e, mut f, mut g, mut h) =
            (state[0], state[1], state[2], state[3], state[4], state[5], state[6], state[7]);
        for j in 0..64 {
            let (t, ff, gg): (u32, u32, u32) = if j < 16 {
                (0x79CC_4519, a ^ b ^ c, e ^ f ^ g)
            } else {
                (0x7A87_9D8A, (a & b) | (a & c) | (b & c), (e & f) | (!e & g))
            };
            let ss1 = a.rotate_left(12).wrapping_add(e).wrapping_add(t.rotate_left((j % 32) as u32)).rotate_left(7);
            let ss2 = ss1 ^ a.rotate_left(12);
            let tt1 = ff.wrapping_add(d).wrapping_add(ss2).wrapping_add(w[j] ^ w[j + 4]);
            let tt2 = gg.wrapping_add(h).wrapping_add(ss1).wrapping_add(w[j]);
            d = c;
            c = b.rotate_left(9);
            b = a;
            a = tt1;
            h = g;
            g = f.rotate_left(19);
            f = e;
            e = tt2 ^ tt2.rotate_left(9) ^ tt2.rotate_left(17);
        }
        let vs = [a, b, c, d, e, f, g, h];
        for i in 0..8 {
            state[i] ^= vs[i];
        }
    }
    let mut out = [0u8; 32];
    for i in 0..8 {
        out[4 * i..4 * i + 4].copy_from_slice(&state[i].to_be_bytes());
    }
    out
}

/// JS 字符串 → 字节：UTF-16 码元，< 0x100 一字节，否则两字节大端。
fn js_bytes(s: &str) -> Vec<u8> {
    let mut out = Vec::with_capacity(s.len() + 2);
    for u in s.encode_utf16() {
        if u & 0xFF00 != 0 {
            out.push((u >> 8) as u8);
        }
        out.push((u & 0xFF) as u8);
    }
    out
}

/// 自定义字母表 base64（`=` 补齐到 4 的倍数）。
fn b64_custom(data: &[u8], alphabet: &str) -> String {
    let abc = alphabet.as_bytes();
    let mut out: Vec<u8> = Vec::with_capacity(data.len() * 4 / 3 + 4);
    for chunk in data.chunks(3) {
        let mut blk = [0u8; 3];
        blk[..chunk.len()].copy_from_slice(chunk);
        let v = ((blk[0] as u32) << 16) | ((blk[1] as u32) << 8) | blk[2] as u32;
        for (i, sh) in [18u32, 12, 6, 0].iter().enumerate() {
            if i <= chunk.len() {
                out.push(abc[((v >> sh) & 0x3F) as usize]);
            }
        }
    }
    while out.len() % 4 != 0 {
        out.push(b'=');
    }
    String::from_utf8(out).unwrap_or_default()
}

/// SDK 变体 RC4：S 盒降序初始化 + 乘法密钥编排。
fn rc4(key: &[u8], data: &[u8]) -> Vec<u8> {
    let mut bx = [0usize; 256];
    for i in 0..256 {
        bx[255 - i] = i;
    }
    let mut j: usize = 0;
    for i in 0..256 {
        j = (j * bx[i] + j + key[i % key.len()] as usize) % 256;
        bx.swap(i, j);
    }
    let mut out = vec![0u8; data.len()];
    let (mut i, mut j) = (0usize, 0usize);
    for (n, c) in data.iter().enumerate() {
        i = (i + 1) % 256;
        j = (j + bx[i]) % 256;
        bx.swap(i, j);
        out[n] = c ^ (bx[(bx[i] + bx[j]) % 256] as u8);
    }
    out
}

fn digest_twice(text: &str) -> [u8; 32] {
    let mut with_salt = text.as_bytes().to_vec();
    with_salt.extend_from_slice(SALT.as_bytes());
    let d = sm3(&with_salt);
    sm3(&d)
}

fn canary_of(d: &[u8], sentinel: u8, offset: usize, fallback: u8) -> u8 {
    for b in d.iter().skip(offset) {
        if *b != sentinel {
            return *b;
        }
    }
    fallback
}

fn probe_noise(rng: &mut Rng) -> u8 {
    let mut v = rng.int_n(240);
    if v > 109 {
        v += v % 2 + 1;
    }
    v as u8
}

/// 两个字节展开成 4 字节（各一半来自噪声）；low/high 传 None 表示随机。
fn mask_pair(rng: &mut Rng, a: u8, b: u8, low: Option<u32>, high: Option<u32>) -> [u8; 4] {
    let noise = rng.int_n(65535);
    let l = low.unwrap_or(noise & 0xFF) as u8;
    let h = high.unwrap_or((noise >> 8) & 0xFF) as u8;
    [l & 0xAA | a & 0x55, l & 0x55 | a & 0xAA, h & 0xAA | b & 0x55, h & 0x55 | b & 0xAA]
}

fn expand_noise(rng: &mut Rng, body: &[u8]) -> Vec<u8> {
    let mut out = Vec::with_capacity(body.len() / 3 * 4 + 4);
    for g in body.chunks(3) {
        if g.len() < 3 {
            out.push(g[0]);
            if g.len() > 1 && g[1] != 0 {
                out.push(g[1]);
            }
            continue;
        }
        let noise = (rng.int_n(1000) & 0xFF) as u8;
        for i in 0..3 {
            out.push((noise & NOISE_MASKS[i]) | (g[i] & DATA_MASKS[i]));
        }
        out.push((g[0] & NOISE_MASKS[0]) | (g[1] & NOISE_MASKS[1]) | (g[2] & NOISE_MASKS[2]));
    }
    out
}

fn itoa(n: i64) -> String {
    n.to_string()
}

/// 50 个标量字段（按 L 号索引；未出现的为 0）。
fn compute_fields(query: &str, body: &str, ua: &str, browser_info: &str, now: i64) -> [u8; 96] {
    let mut f = [0u8; 96];
    let qd = digest_twice(query);
    let bd = digest_twice(body);
    let ud = {
        let enc = b64_custom(&rc4(&[0, 1, 14], &js_bytes(ua.trim())), ALPHABET_S3);
        sm3(enc.as_bytes())
    };
    f[24] = 41;
    f[26] = ((now - FORTNIGHT_EPOCH) / (1000 * 60 * 60 * 24 * 14)) as u8;
    f[27] = 6;
    f[28] = 3;
    f[35] = 1;
    f[36] = 0;
    f[38] = 0x21;
    f[39] = 0;
    f[66] = 3;
    let bi = js_bytes(browser_info);
    f[79] = (bi.len() & 0xFF) as u8;
    f[80] = ((bi.len() >> 8) & 0xFF) as u8;
    let tail = js_bytes(&format!("{},", itoa((now + 3) & 0xFF)));
    f[84] = (tail.len() & 0xFF) as u8;
    f[85] = ((tail.len() >> 8) & 0xFF) as u8;
    let le = |f: &mut [u8; 96], first: usize, v: i64, n: usize| {
        for i in 0..n {
            f[first + i] = ((v >> (8 * i)) & 0xFF) as u8;
        }
    };
    le(&mut f, 29, now, 6);
    le(&mut f, 44, 14, 4);
    le(&mut f, 40, 0, 4);
    le(&mut f, 60, now - 1, 6);
    le(&mut f, 67, PAGE_ID as i64, 4);
    le(&mut f, 71, AID as i64, 4);
    let mut chain = |d: &[u8; 32], slots: [usize; 3], i0: usize, i1: usize, canary: [u8; 3]| {
        f[slots[0]] = d[i0];
        f[slots[1]] = d[i1];
        f[slots[2]] = canary_of(d, canary[1], canary[0] as usize, canary[2]);
    };
    chain(&qd, [48, 49, 51], 9, 18, [3, 11, 12]);
    chain(&bd, [52, 53, 55], 10, 19, [4, 8, 9]);
    chain(&ud, [56, 57, 59], 11, 21, [5, 12, 13]);
    f
}

/// 用给定时间戳（毫秒）与随机源计算 `a_bogus`。
fn sign_with(query: &str, body: &str, ua: &str, browser_info: &str, now: i64, rng: &mut Rng) -> String {
    let f = compute_fields(query, body, ua, browser_info, now);
    let mut version: Vec<u8> = Vec::with_capacity(8);
    version.extend_from_slice(&mask_pair(rng, 1, 0, None, None));
    let pn = probe_noise(rng) as u32;
    let hi = rng.int_n(255) & 0x4D | 0xB2;
    version.extend_from_slice(&mask_pair(rng, 1, 0, Some(pn), Some(hi)));
    let mut checksum: u8 = 0;
    for b in &version {
        checksum ^= *b;
    }
    let mut plain: Vec<u8> = Vec::with_capacity(130);
    for n in FIELD_ORDER {
        checksum ^= f[n];
        plain.push(f[n]);
    }
    plain.extend_from_slice(&js_bytes(browser_info));
    plain.extend_from_slice(&js_bytes(&format!("{},", itoa((now + 3) & 0xFF))));
    plain.push(checksum);
    let header_hi = rng.int_n(40);
    let header = mask_pair(rng, 3, 82, None, Some(header_hi));
    let frame = expand_noise(rng, &plain);
    let mut sealed_input = version;
    sealed_input.extend_from_slice(&frame);
    let sealed = rc4(&[PAYLOAD_KEY], &sealed_input);
    let mut full = header.to_vec();
    full.extend_from_slice(&sealed);
    b64_custom(&full, ALPHABET_S4)
}

/// 当前时间（毫秒）签名入口（随机源取自系统时钟 + 进程 id 混合）。
pub fn sign(query: &str, body: &str, ua: &str, browser_info: &str) -> String {
    let now_ms = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0);
    let mut seed = (now_ms as u64) ^ ((std::process::id() as u64) << 32) ^ 0x9E37_79B9;
    seed ^= (&now_ms as *const i64 as u64).rotate_left(17);
    let mut rng = Rng::new(seed);
    sign_with(query, body, ua, browser_info, now_ms, &mut rng)
}

#[cfg(test)]
mod tests {
    use super::*;

    const SAMPLE_ABOGUS: &str = "QyUVhFWEmq5nFd/tmcJuHtnlDFgMNTSySTi2WjKPyOu8LheY58Pe/PGbaxLLshEybbBzho372xMAYEdcpUUhp9HpLmkkuBGSCGVc960Lhqw4G0kQLHb0euvzowMxUcGqaAV4ilU6gUrogfxAkHdm/dl9yKoK5bWBPZOWk/ucE9sg1MyAgpnePpbdOhPxUJOf";
    const SAMPLE_QUERY: &str = "device_platform=webapp&aid=6383&channel=channel_pc_web&aweme_id=7372484719365098803&pc_client_type=1&version_code=190500&version_name=19.5.0&cookie_enabled=true&screen_width=1920&screen_height=1080&browser_language=zh-CN&browser_platform=Win32&browser_name=Chrome&browser_version=130.0.0.0&browser_online=true&engine_name=Blink&engine_version=130.0.0.0&os_name=Windows&os_version=10&cpu_core_num=8&device_memory=8&platform=PC";
    const SAMPLE_UA: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/146.0.0.0 Safari/537.36";
    const SAMPLE_BI: &str = "1920|947|1920|1032|1920|1032|1920|1080|Win32";

    #[test]
    fn sm3_vector_abc() {
        let d = sm3(b"abc");
        let hex: String = d.iter().map(|b| format!("{b:02x}")).collect();
        assert_eq!(hex, "66c7f0f462eeedd9d1f2d46bdc10e4e24167c4875cf2f7a2297da02b8f4ba8e0");
    }

    #[test]
    fn sm3_empty_vector() {
        let hex: String = sm3(b"").iter().map(|b| format!("{b:02x}")).collect();
        assert_eq!(hex, "1ab21d8355cfa17f8e61194831e81a8f22bec8c728fefb747ed035eb5082aa2b");
    }

    fn unmask_pair(c: &[u8]) -> (u8, u8) {
        (c[0] & 0x55 | c[1] & 0xAA, c[2] & 0x55 | c[3] & 0xAA)
    }

    fn unb64(s: &str, alphabet: &str) -> Vec<u8> {
        let body = s.trim_end_matches('=');
        let abc = alphabet.as_bytes();
        let mut out = Vec::new();
        let bytes = body.as_bytes();
        for chunk in bytes.chunks(4) {
            let mut blk: usize = 0;
            for c in chunk {
                let idx = abc.iter().position(|x| x == c).expect("alphabet digit");
                blk = (blk << 6) | idx;
            }
            blk <<= 6 * (4 - chunk.len());
            for sh in [16usize, 8, 0].iter().take(chunk.len() - 1) {
                out.push((blk >> sh) as u8);
            }
        }
        out
    }

    struct Decoded {
        fields: [u8; 96],
        browser_info: String,
        now_ms: i64,
    }

    fn decode(v: &str) -> Decoded {
        let p = unb64(v, ALPHABET_S4);
        let (a, b) = unmask_pair(&p[..4]);
        assert_eq!((a, b), (3, 82), "header magic");
        let plain = rc4(&[PAYLOAD_KEY], &p[4..]);
        let ver = &plain[..8];
        let frame = &plain[8..];
        let mut un = Vec::new();
        for g in frame.chunks_exact(4) {
            for i in 0..3 {
                un.push((g[i] & DATA_MASKS[i]) | (g[3] & NOISE_MASKS[i]));
            }
        }
        let mut fields = [0u8; 96];
        for (i, n) in FIELD_ORDER.iter().enumerate() {
            fields[*n] = un[i];
        }
        let info = fields[79] as usize | ((fields[80] as usize) << 8);
        let tail = fields[84] as usize | ((fields[85] as usize) << 8);
        let end = FIELD_ORDER.len() + info + tail;
        let mut sum: u8 = 0;
        for b in ver {
            sum ^= *b;
        }
        for n in FIELD_ORDER {
            sum ^= fields[n];
        }
        assert_eq!(un[end], sum, "checksum");
        let browser_info = String::from_utf8_lossy(&un[FIELD_ORDER.len()..FIELD_ORDER.len() + info]).to_string();
        let mut now_ms: i64 = 0;
        for i in 0..6 {
            now_ms |= (fields[29 + i] as i64) << (8 * i);
        }
        Decoded { fields, browser_info, now_ms }
    }

    #[test]
    fn matches_browser_sample_fields() {
        let d = decode(SAMPLE_ABOGUS);
        assert_eq!(d.browser_info, SAMPLE_BI);
        let mine = compute_fields(SAMPLE_QUERY, "", SAMPLE_UA, SAMPLE_BI, d.now_ms);
        for n in FIELD_ORDER {
            if (60..=65).contains(&n) {
                continue; // 噪声相关字段（now-1）不比对
            }
            assert_eq!(mine[n], d.fields[n], "L{n}");
        }
        let mut rng = Rng::new(12345);
        let ours = sign_with(SAMPLE_QUERY, "", SAMPLE_UA, SAMPLE_BI, d.now_ms, &mut rng);
        let dd = decode(&ours);
        for n in FIELD_ORDER {
            assert_eq!(dd.fields[n], mine[n], "signed L{n}");
        }
        assert_eq!(dd.browser_info, SAMPLE_BI);
        assert_eq!(dd.now_ms, d.now_ms);
    }

    #[test]
    fn sign_is_url_query_safe_and_deterministic_length() {
        let mut rng = Rng::new(7);
        let s1 = sign_with(SAMPLE_QUERY, "", SAMPLE_UA, SAMPLE_BI, 1_789_010_742_000, &mut rng);
        let s2 = sign_with(SAMPLE_QUERY, "", SAMPLE_UA, SAMPLE_BI, 1_789_010_742_000, &mut rng);
        assert_ne!(s1, s2, "noise differs between calls");
        assert!(s1.chars().all(|c| c.is_ascii_alphanumeric() || c == '/' || c == '-' || c == '='));
        assert!(s1.len() > 100 && s1.len() % 4 == 0);
        // 含 body 与中文 query 也不 panic
        let s3 = sign_with("keyword=中文 测试", "{\"a\":1}", SAMPLE_UA, SAMPLE_BI, 1_789_010_742_000, &mut rng);
        assert!(s3.len() > 100);
    }
}
