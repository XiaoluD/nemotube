//! B 站 WBI 签名工具（无外部 crate：自带 MD5 / URL 编码 / WBI mixin）。
//!
//! 对齐 MyDouyin `internal/bili/wbi.go`（Apache-2.0）：
//! - `wbi_img.img_url` + `sub_url` 取文件名主干拼 64 字符 → 按 `MIXIN_TAB` 重排取前 32 位；
//! - 参数 key 升序，key / value 都过 `filter`（去 `!'()*`）再百分号编码（空格 `%20`）；
//! - `w_rid = md5(query + "&wts=" + unix_secs + mixin)`（小写 hex），返回 query 串里带 `wts` 与 `w_rid`。

/// 32 位置换表（B 站 `wbi` mixin）。
pub const MIXIN_TAB: [usize; 32] = [
    46, 47, 18, 2, 53, 8, 23, 32, 15, 50, 10, 31, 58, 3, 45, 35, 27, 43, 5, 49, 33, 9, 42, 19, 29, 28, 14, 39,
    12, 38, 41, 13,
];

/// MD5（RFC 1321）→ 16 字节。
pub fn md5(input: &[u8]) -> [u8; 16] {
    const S: [u32; 64] = [
        7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9,
        14, 20, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10,
        15, 21, 6, 10, 15, 21,
    ];
    const K: [u32; 64] = [
        0xd76aa478, 0xe8c7b756, 0x242070db, 0xc1bdceee, 0xf57c0faf, 0x4787c62a, 0xa8304613, 0xfd469501, 0x698098d8,
        0x8b44f7af, 0xffff5bb1, 0x895cd7be, 0x6b901122, 0xfd987193, 0xa679438e, 0x49b40821, 0xf61e2562, 0xc040b340,
        0x265e5a51, 0xe9b6c7aa, 0xd62f105d, 0x02441453, 0xd8a1e681, 0xe7d3fbc8, 0x21e1cde6, 0xc33707d6, 0xf4d50d87,
        0x455a14ed, 0xa9e3e905, 0xfcefa3f8, 0x676f02d9, 0x8d2a4c8a, 0xfffa3942, 0x8771f681, 0x6d9d6122, 0xfde5380c,
        0xa4beea44, 0x4bdecfa9, 0xf6bb4b60, 0xbebfbc70, 0x289b7ec6, 0xeaa127fa, 0xd4ef3085, 0x04881d05, 0xd9d4d039,
        0xe6db99e5, 0x1fa27cf8, 0xc4ac5665, 0xf4292244, 0x432aff97, 0xab9423a7, 0xfc93a039, 0x655b59c3, 0x8f0ccc92,
        0xffeff47d, 0x85845dd1, 0x6fa87e4f, 0xfe2ce6e0, 0xa3014314, 0x4e0811a1, 0xf7537e82, 0xbd3af235, 0x2ad7d2bb,
        0xeb86d391,
    ];
    let mut msg = input.to_vec();
    let bit_len = (input.len() as u64).wrapping_mul(8);
    msg.push(0x80);
    while msg.len() % 64 != 56 {
        msg.push(0);
    }
    msg.extend_from_slice(&bit_len.to_le_bytes());

    let mut a0: u32 = 0x67452301;
    let mut b0: u32 = 0xefcdab89;
    let mut c0: u32 = 0x98badcfe;
    let mut d0: u32 = 0x10325476;
    for chunk in msg.chunks(64) {
        let mut m = [0u32; 16];
        for (i, w) in m.iter_mut().enumerate() {
            *w = u32::from_le_bytes([chunk[i * 4], chunk[i * 4 + 1], chunk[i * 4 + 2], chunk[i * 4 + 3]]);
        }
        let (mut a, mut b, mut c, mut d) = (a0, b0, c0, d0);
        for i in 0..64 {
            let (f, g) = match i {
                0..=15 => ((b & c) | (!b & d), i),
                16..=31 => ((d & b) | (!d & c), (5 * i + 1) % 16),
                32..=47 => (b ^ c ^ d, (3 * i + 5) % 16),
                _ => (c ^ (b | !d), (7 * i) % 16),
            };
            let tmp = d;
            d = c;
            c = b;
            let sum = a.wrapping_add(f).wrapping_add(K[i]).wrapping_add(m[g]);
            b = b.wrapping_add(sum.rotate_left(S[i]));
            a = tmp;
        }
        a0 = a0.wrapping_add(a);
        b0 = b0.wrapping_add(b);
        c0 = c0.wrapping_add(c);
        d0 = d0.wrapping_add(d);
    }
    let mut out = [0u8; 16];
    out[0..4].copy_from_slice(&a0.to_le_bytes());
    out[4..8].copy_from_slice(&b0.to_le_bytes());
    out[8..12].copy_from_slice(&c0.to_le_bytes());
    out[12..16].copy_from_slice(&d0.to_le_bytes());
    out
}

/// 小写 hex。
pub fn hex_lower(bytes: &[u8]) -> String {
    const H: &[u8; 16] = b"0123456789abcdef";
    let mut s = String::with_capacity(bytes.len() * 2);
    for b in bytes {
        s.push(H[(b >> 4) as usize] as char);
        s.push(H[(b & 0x0f) as usize] as char);
    }
    s
}

pub fn md5_hex(input: &[u8]) -> String {
    hex_lower(&md5(input))
}

/// URL 文件名主干：去 `?` 后取最后一个 `/` 后、截到第一个 `.` 前。
pub fn url_stem(url: &str) -> &str {
    let u = url.split('?').next().unwrap_or("");
    let name = u.rsplit('/').next().unwrap_or("");
    name.split('.').next().unwrap_or("")
}

/// 由 `wbi_img` 的两条 url 算 32 位 mixin key（长度不足 32 → None）。
pub fn mixin_key(img_url: &str, sub_url: &str) -> Option<String> {
    let raw = format!("{}{}", url_stem(img_url), url_stem(sub_url));
    let chars: Vec<char> = raw.chars().collect();
    if chars.len() < 32 {
        return None;
    }
    let mut out = String::with_capacity(32);
    for idx in MIXIN_TAB {
        if let Some(c) = chars.get(idx) {
            out.push(*c);
        }
    }
    if out.chars().count() < 32 {
        return None;
    }
    Some(out)
}

/// WBI 值清洗：去 `!'()*`。
pub fn filter_value(s: &str) -> String {
    s.chars().filter(|c| !matches!(c, '!' | '\'' | '(' | ')' | '*')).collect()
}

/// 百分号编码（RFC 3986 unreserved 保留：字母数字 `-_.~`；空格 → `%20`）。
pub fn escape(s: &str) -> String {
    let mut out = String::with_capacity(s.len() * 3);
    for b in s.as_bytes() {
        let c = *b;
        if c.is_ascii_alphanumeric() || matches!(c, b'-' | b'_' | b'.' | b'~') {
            out.push(c as char);
        } else {
            out.push('%');
            out.push_str(&format!("{c:02X}"));
        }
    }
    out
}

/// 参数排序 + 清洗 + 编码（不含 `wts` / `w_rid`）。
pub fn encode_query(params: &[(String, String)]) -> String {
    let mut ps: Vec<(String, String)> = params
        .iter()
        .map(|(k, v)| (k.clone(), filter_value(v)))
        .collect();
    ps.sort_by(|a, b| a.0.cmp(&b.0));
    ps.iter()
        .map(|(k, v)| format!("{}={}", escape(k), escape(v)))
        .collect::<Vec<_>>()
        .join("&")
}

/// 生成带 `wts` 与 `w_rid` 的完整 query（key 升序 → 追加 wts / w_rid）。
pub fn sign_query(params: &[(String, String)], mixin: &str, wts: i64) -> String {
    let base = encode_query(params);
    let with_wts = if base.is_empty() {
        format!("wts={wts}")
    } else {
        format!("{base}&wts={wts}")
    };
    let w_rid = md5_hex(format!("{with_wts}{mixin}").as_bytes());
    format!("{with_wts}&w_rid={w_rid}")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn md5_vectors() {
        assert_eq!(md5_hex(b""), "d41d8cd98f00b204e9800998ecf8427e");
        assert_eq!(md5_hex(b"abc"), "900150983cd24fb0d6963f7d28e17f72");
        assert_eq!(md5_hex(b"message digest"), "f96b697d7cb7938d525a2f31aaf161d0");
    }

    #[test]
    fn escape_matches_query_escape_plus_space() {
        assert_eq!(escape("a b"), "a%20b");
        assert_eq!(escape("中文"), "%E4%B8%AD%E6%96%87");
        assert_eq!(escape("a-b_c.d~e"), "a-b_c.d~e");
        assert_eq!(escape("/:?&="), "%2F%3A%3F%26%3D");
    }

    #[test]
    fn mixin_key_takes_32_of_permuted_64() {
        let img = "https://i0.hdslb.com/bfs/wbi/7cd084941338484aae1ad9425b84077c.png";
        let sub = "https://i0.hdslb.com/bfs/wbi/4932caff0ff746eab6f01bf08b70ac45.png";
        let key = mixin_key(img, sub).unwrap();
        assert_eq!(key.len(), 32);
        let raw = format!("{}{}", url_stem(img), url_stem(sub));
        let want: String = MIXIN_TAB.iter().map(|i| raw.as_bytes()[*i] as char).collect();
        assert_eq!(key, want);
        assert!(mixin_key("https://x/a.png", "https://x/b.png").is_none());
    }

    #[test]
    fn sign_query_sorts_filters_and_signs() {
        let params = vec![
            ("b".to_string(), "x!y".to_string()),
            ("a".to_string(), "1 2".to_string()),
        ];
        let q = sign_query(&params, "MIXIN0123456789MIXIN0123456789", 1700000000);
        let parts: Vec<&str> = q.split('&').collect();
        assert_eq!(parts[0], "a=1%202");
        assert_eq!(parts[1], "b=xy");
        assert_eq!(parts[2], "wts=1700000000");
        assert_eq!(parts.len(), 4);
        let want = md5_hex(format!("a=1%202&b=xy&wts=1700000000MIXIN0123456789MIXIN0123456789").as_bytes());
        assert_eq!(parts[3], format!("w_rid={want}"));
    }
}
