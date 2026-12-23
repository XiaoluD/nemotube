//! 纯 Rust QR 码编码器（byte 模式 · ECC L · 版本 1–10 自动选版 · 8 种掩码按惩罚分取最优）。
//!
//! 用途：B 站扫码登录的二维码渲染（`yt_bili_login_qr` 出参 `svg`）。
//! 为什么不引 crate：仓库公约「不新增 crate」；二维码算法是封闭标准（ISO/IEC 18004），
//! 这里只实现所需子集（byte mode + ECC L + v1–v10，字节上限 271），与 Python `qrcode` 逐模块对照过。
//!
//! 输出一律是**成品矩形矩阵**（含 quiet zone 4 模块的 SVG 由 [`to_svg`] 负责）。

// ---------------------------------------------------------------------------
// GF(256)（本原多项式 0x11d）与 Reed-Solomon
// ---------------------------------------------------------------------------

fn gf_tables() -> ([u8; 256], [u8; 256]) {
    let mut exp = [0u8; 256];
    let mut log = [0u8; 256];
    let mut x: u16 = 1;
    for i in 0..255 {
        exp[i] = x as u8;
        log[x as usize] = i as u8;
        x <<= 1;
        if x & 0x100 != 0 {
            x ^= 0x11d;
        }
    }
    (exp, log)
}

fn gf_mul(a: u8, b: u8) -> u8 {
    if a == 0 || b == 0 {
        return 0;
    }
    let (exp, log) = gf_tables();
    exp[((log[a as usize] as u16 + log[b as usize] as u16) % 255) as usize]
}

/// RS 生成多项式 ∏(x − α^i)，i=0..n-1（系数从最高次到常数）。
fn rs_generator(n: usize) -> Vec<u8> {
    let mut poly: Vec<u8> = vec![1];
    let (exp, _log) = gf_tables();
    for i in 0..n {
        let root = exp[i % 255];
        let mut next = vec![0u8; poly.len() + 1];
        for (j, &c) in poly.iter().enumerate() {
            next[j] ^= c;
            next[j + 1] ^= gf_mul(c, root);
        }
        poly = next;
    }
    poly
}

/// 对一个数据块求 n 个纠错码字（多项式余式）。
fn rs_encode(data: &[u8], n: usize) -> Vec<u8> {
    let gen = rs_generator(n);
    let mut rem = vec![0u8; n];
    for &b in data {
        let factor = b ^ rem[0];
        rem.remove(0);
        rem.push(0);
        for i in 0..n {
            rem[i] ^= gf_mul(gen[i + 1], factor);
        }
    }
    rem
}

// ---------------------------------------------------------------------------
// 版本表（ECC L）
// ---------------------------------------------------------------------------

/// `(块数, 每块数据码字, 每块纠错码字, 第 2 组块数, 第 2 组每块数据码字, 对齐图形行位)`
struct VersionSpec {
    blocks1: usize,
    data1: usize,
    ecc: usize,
    blocks2: usize,
    data2: usize,
    align: &'static [usize],
}

fn spec(ver: usize) -> Option<VersionSpec> {
    let s = match ver {
        1 => VersionSpec { blocks1: 1, data1: 19, ecc: 7, blocks2: 0, data2: 0, align: &[] },
        2 => VersionSpec { blocks1: 1, data1: 34, ecc: 10, blocks2: 0, data2: 0, align: &[6, 18] },
        3 => VersionSpec { blocks1: 1, data1: 55, ecc: 15, blocks2: 0, data2: 0, align: &[6, 22] },
        4 => VersionSpec { blocks1: 1, data1: 80, ecc: 20, blocks2: 0, data2: 0, align: &[6, 26] },
        5 => VersionSpec { blocks1: 1, data1: 108, ecc: 26, blocks2: 0, data2: 0, align: &[6, 30] },
        6 => VersionSpec { blocks1: 2, data1: 68, ecc: 18, blocks2: 0, data2: 0, align: &[6, 34] },
        7 => VersionSpec { blocks1: 2, data1: 78, ecc: 20, blocks2: 0, data2: 0, align: &[6, 22, 38] },
        8 => VersionSpec { blocks1: 2, data1: 97, ecc: 24, blocks2: 0, data2: 0, align: &[6, 24, 42] },
        9 => VersionSpec { blocks1: 2, data1: 116, ecc: 30, blocks2: 0, data2: 0, align: &[6, 26, 46] },
        10 => VersionSpec { blocks1: 2, data1: 68, ecc: 18, blocks2: 2, data2: 69, align: &[6, 28, 50] },
        _ => return None,
    };
    Some(s)
}

fn data_codewords(s: &VersionSpec) -> usize {
    s.blocks1 * s.data1 + s.blocks2 * s.data2
}

// ---------------------------------------------------------------------------
// 位流
// ---------------------------------------------------------------------------

struct BitBuf {
    bits: Vec<u8>,
}

impl BitBuf {
    fn new() -> Self {
        BitBuf { bits: Vec::new() }
    }
    fn push(&mut self, val: u32, n: usize) {
        for i in (0..n).rev() {
            self.bits.push(((val >> i) & 1) as u8);
        }
    }
}

fn pick_version(len: usize) -> Option<usize> {
    for v in 1..=10usize {
        let s = spec(v)?;
        let cc_bits = if v <= 9 { 8 } else { 16 };
        let need_bits = 4 + cc_bits + 8 * len;
        if (need_bits + 7) / 8 <= data_codewords(&s) {
            return Some(v);
        }
    }
    None
}

// ---------------------------------------------------------------------------
// 矩阵构建
// ---------------------------------------------------------------------------

fn place_finder(m: &mut [Vec<u8>], r0: usize, c0: usize) {
    let n = m.len();
    for dr in -1i32..=7 {
        for dc in -1i32..=7 {
            let r = r0 as i32 + dr;
            let c = c0 as i32 + dc;
            if r < 0 || c < 0 || r >= n as i32 || c >= n as i32 {
                continue;
            }
            let inside = (0..7).contains(&dr) && (0..7).contains(&dc);
            let dark = inside
                && (dr == 0
                    || dr == 6
                    || dc == 0
                    || dc == 6
                    || ((2..=4).contains(&dr) && (2..=4).contains(&dc)));
            m[r as usize][c as usize] = if dark { 1 } else { 0 };
        }
    }
}

fn place_alignment(m: &mut [Vec<u8>], centers: &[usize]) {
    let n = m.len();
    for &r in centers {
        for &c in centers {
            // 跳过与三个定位图形重叠的角（含分隔符 1 格）
            if (r < 8 && c < 8) || (r < 8 && c >= n - 8) || (r >= n - 8 && c < 8) {
                continue;
            }
            for dr in -2i32..=2 {
                for dc in -2i32..=2 {
                    let dark = dr.abs() == 2 || dc.abs() == 2 || (dr == 0 && dc == 0);
                    m[(r as i32 + dr) as usize][(c as i32 + dc) as usize] = u8::from(dark);
                }
            }
        }
    }
}

/// 15 位格式信息（ECC L = 01）：BCH(15,5) + 掩码 0x5412。
fn format_bits(mask: usize) -> u32 {
    let data: u32 = (0b01 << 3) | (mask as u32 & 0b111);
    let mut rem = data << 10;
    for i in (10..15).rev() {
        if (rem >> i) & 1 == 1 {
            rem ^= 0b101_0011_0111 << (i - 10);
        }
    }
    ((data << 10) | rem) ^ 0x5412
}

/// 18 位版本信息（v ≥ 7）：BCH(18,6)。
fn version_bits(ver: usize) -> u32 {
    let mut rem: u32 = (ver as u32) << 12;
    for i in (12..18).rev() {
        if (rem >> i) & 1 == 1 {
            rem ^= 0b1_1111_0010_0101 << (i - 12);
        }
    }
    ((ver as u32) << 12) | rem
}

/// 格式信息写入（两份副本 + 暗模块）。
fn place_format(m: &mut [Vec<u8>], mask: usize) {
    let n = m.len();
    let bits = format_bits(mask);
    let b = |i: u32| -> u8 { ((bits >> i) & 1) as u8 };
    // 第一份：bit14..0
    // 左上：行 8 列 0..5,7,8 与 列 8 行 7,5..0
    let coords1: [(usize, usize); 15] = [
        (8, 0), (8, 1), (8, 2), (8, 3), (8, 4), (8, 5), (8, 7), (8, 8),
        (7, 8), (5, 8), (4, 8), (3, 8), (2, 8), (1, 8), (0, 8),
    ];
    for (i, &(r, c)) in coords1.iter().enumerate() {
        // coords1[0] 对应 bit14（最高位）
        m[r][c] = b(14 - i as u32);
    }
    // 第二份：列 8 行 n-1..n-7（bit14..8），行 8 列 n-8..n-1（bit7..0）
    for i in 0..7 {
        m[n - 1 - i][8] = b(14 - i as u32);
    }
    for i in 0..8 {
        m[8][n - 8 + i] = b(7 - i as u32);
    }
    // 暗模块
    m[n - 8][8] = 1;
}

fn place_version(m: &mut [Vec<u8>], ver: usize) {
    if ver < 7 {
        return;
    }
    let n = m.len();
    let bits = version_bits(ver);
    for i in 0..18 {
        let bit = ((bits >> i) & 1) as u8;
        let a = n - 11 + i % 3;
        let b = i / 3;
        // 左下 6×3（行 a，列 b）与右上 3×6（行 b，列 a）
        m[a][b] = bit;
        m[b][a] = bit;
    }
}

fn build_matrix(ver: usize, codewords: &[u8]) -> Vec<Vec<u8>> {
    let n = 17 + 4 * ver;
    let mut m = vec![vec![0u8; n]; n];
    let mut reserved = vec![vec![false; n]; n];

    // 定位图形 + 分隔符
    place_finder(&mut m, 0, 0);
    place_finder(&mut m, 0, n - 7);
    place_finder(&mut m, n - 7, 0);
    for r in 0..8 {
        for c in 0..8 {
            reserved[r][c] = true;
            reserved[r][n - 1 - c] = true;
            reserved[n - 1 - r][c] = true;
        }
    }
    // 时序图形
    for i in 0..n {
        if !reserved[6][i] {
            m[6][i] = u8::from(i % 2 == 0);
            reserved[6][i] = true;
        }
        if !reserved[i][6] {
            m[i][6] = u8::from(i % 2 == 0);
            reserved[i][6] = true;
        }
    }
    // 对齐图形
    if let Some(s) = spec(ver) {
        place_alignment(&mut m, s.align);
        if !s.align.is_empty() {
            for &r in s.align {
                for &c in s.align {
                    if (r < 8 && c < 8) || (r < 8 && c >= n - 8) || (r >= n - 8 && c < 8) {
                        continue;
                    }
                    for dr in -2i32..=2 {
                        for dc in -2i32..=2 {
                            reserved[(r as i32 + dr) as usize][(c as i32 + dc) as usize] = true;
                        }
                    }
                }
            }
        }
    }
    // 格式信息区 + 暗模块
    for i in 0..9 {
        reserved[8][i] = true;
        reserved[i][8] = true;
    }
    for i in 0..8 {
        reserved[8][n - 1 - i] = true;
    }
    for i in 0..7 {
        reserved[n - 1 - i][8] = true;
    }
    reserved[n - 8][8] = true;
    // 版本信息区（v ≥ 7）
    if ver >= 7 {
        for i in 0..18 {
            let a = n - 11 + i % 3;
            let b = i / 3;
            reserved[a][b] = true;
            reserved[b][a] = true;
        }
    }

    // 数据位流（codewords → bits，高位先）
    let mut bits: Vec<u8> = Vec::with_capacity(codewords.len() * 8);
    for &cw in codewords {
        for i in (0..8).rev() {
            bits.push((cw >> i) & 1);
        }
    }

    // 之字形放置
    let mut bi = 0usize;
    let mut col = n as i32 - 1;
    let mut up = true;
    while col > 0 {
        if col == 6 {
            col -= 1;
        }
        for i in 0..n {
            let row = if up { n - 1 - i } else { i };
            for c in 0..2 {
                let cc = (col - c) as usize;
                if !reserved[row][cc] {
                    let bit = if bi < bits.len() { bits[bi] } else { 0 };
                    m[row][cc] = bit;
                    bi += 1;
                }
            }
        }
        col -= 2;
        up = !up;
    }
    m
}

const MASKS: [fn(usize, usize) -> bool; 8] = [
    |r, c| (r + c) % 2 == 0,
    |r, _c| r % 2 == 0,
    |_r, c| c % 3 == 0,
    |r, c| (r + c) % 3 == 0,
    |r, c| (r / 2 + c / 3) % 2 == 0,
    |r, c| (r * c) % 2 + (r * c) % 3 == 0,
    |r, c| ((r * c) % 2 + (r * c) % 3) % 2 == 0,
    |r, c| ((r + c) % 2 + (r * c) % 3) % 2 == 0,
];

/// 掩码只作用于**非功能区**（用 reserved 掩板判断）。
fn apply_mask(base: &[Vec<u8>], reserved: &[Vec<bool>], mask: usize) -> Vec<Vec<u8>> {
    let n = base.len();
    let mut m = base.to_vec();
    let f = MASKS[mask];
    for r in 0..n {
        for c in 0..n {
            if !reserved[r][c] && f(r, c) {
                m[r][c] ^= 1;
            }
        }
    }
    m
}

fn reserved_map(ver: usize) -> Vec<Vec<bool>> {
    // 借 build_matrix 的放置结果反推保留区不方便：独立算一遍。
    let n = 17 + 4 * ver;
    let mut reserved = vec![vec![false; n]; n];
    for r in 0..8 {
        for c in 0..8 {
            reserved[r][c] = true;
            reserved[r][n - 1 - c] = true;
            reserved[n - 1 - r][c] = true;
        }
    }
    for i in 0..n {
        reserved[6][i] = true;
        reserved[i][6] = true;
    }
    if let Some(s) = spec(ver) {
        for &r in s.align {
            for &c in s.align {
                if (r < 8 && c < 8) || (r < 8 && c >= n - 8) || (r >= n - 8 && c < 8) {
                    continue;
                }
                for dr in -2i32..=2 {
                    for dc in -2i32..=2 {
                        reserved[(r as i32 + dr) as usize][(c as i32 + dc) as usize] = true;
                    }
                }
            }
        }
    }
    for i in 0..9 {
        reserved[8][i] = true;
        reserved[i][8] = true;
    }
    for i in 0..8 {
        reserved[8][n - 1 - i] = true;
    }
    for i in 0..7 {
        reserved[n - 1 - i][8] = true;
    }
    reserved[n - 8][8] = true;
    if ver >= 7 {
        for i in 0..18 {
            let a = n - 11 + i % 3;
            let b = i / 3;
            reserved[a][b] = true;
            reserved[b][a] = true;
        }
    }
    reserved
}

fn penalty(m: &[Vec<u8>]) -> i32 {
    let n = m.len();
    let mut score = 0i32;
    // 规则 1：同色连续 ≥5 的行程
    for r in 0..n {
        let mut run = 1;
        for c in 1..n {
            if m[r][c] == m[r][c - 1] {
                run += 1;
            } else {
                if run >= 5 {
                    score += run - 2;
                }
                run = 1;
            }
        }
        if run >= 5 {
            score += run - 2;
        }
    }
    for c in 0..n {
        let mut run = 1;
        for r in 1..n {
            if m[r][c] == m[r - 1][c] {
                run += 1;
            } else {
                if run >= 5 {
                    score += run - 2;
                }
                run = 1;
            }
        }
        if run >= 5 {
            score += run - 2;
        }
    }
    // 规则 2：2×2 同色块
    for r in 0..n - 1 {
        for c in 0..n - 1 {
            let v = m[r][c];
            if v == m[r][c + 1] && v == m[r + 1][c] && v == m[r + 1][c + 1] {
                score += 3;
            }
        }
    }
    // 规则 3：1:1:3:1:1 类定位图形（前后含 4 浅色）
    let pat1 = [1u8, 0, 1, 1, 1, 0, 1, 0, 0, 0, 0];
    let pat2 = [0u8, 0, 0, 0, 1, 0, 1, 1, 1, 0, 1];
    for r in 0..n {
        for c in 0..n.saturating_sub(10) {
            let mut a = true;
            let mut b = true;
            for k in 0..11 {
                if m[r][c + k] != pat1[k] {
                    a = false;
                }
                if m[r][c + k] != pat2[k] {
                    b = false;
                }
            }
            if a {
                score += 40;
            }
            if b {
                score += 40;
            }
        }
    }
    for c in 0..n {
        for r in 0..n.saturating_sub(10) {
            let mut a = true;
            let mut b = true;
            for k in 0..11 {
                if m[r + k][c] != pat1[k] {
                    a = false;
                }
                if m[r + k][c] != pat2[k] {
                    b = false;
                }
            }
            if a {
                score += 40;
            }
            if b {
                score += 40;
            }
        }
    }
    // 规则 4：暗模块占比偏离 50%
    let dark: i32 = m.iter().flat_map(|row| row.iter()).map(|&v| v as i32).sum();
    let total = (n * n) as i32;
    let pct = dark * 100 / total;
    let k = (pct - 50).abs() / 5;
    score += k * 10;
    score
}

/// 编码成矩阵（含 quiet zone 与否由调用方决定；本函数不含 quiet zone）。
pub fn encode_matrix(text: &str) -> Option<Vec<Vec<u8>>> {
    let bytes = text.as_bytes();
    let ver = pick_version(bytes.len())?;
    let s = spec(ver)?;

    // 位流：模式 0100 + 字符数 + 数据
    let mut bb = BitBuf::new();
    bb.push(0b0100, 4);
    if ver <= 9 {
        bb.push(bytes.len() as u32, 8);
    } else {
        bb.push(bytes.len() as u32, 16);
    }
    for &b in bytes {
        bb.push(b as u32, 8);
    }
    let total_data_bits = data_codewords(&s) * 8;
    // 终止符（最多 4 个 0，补到满字节）
    let term = (4usize).min(total_data_bits.saturating_sub(bb.bits.len()));
    for _ in 0..term {
        bb.bits.push(0);
    }
    while bb.bits.len() % 8 != 0 {
        bb.bits.push(0);
    }
    // 补齐码字 0xEC / 0x11
    let mut data: Vec<u8> = Vec::new();
    for chunk in bb.bits.chunks(8) {
        let mut v = 0u8;
        for &b in chunk {
            v = (v << 1) | b;
        }
        data.push(v);
    }
    let mut pad = [0xECu8, 0x11];
    let mut pi = 0;
    while data.len() < data_codewords(&s) {
        data.push(pad[pi % 2]);
        pi += 1;
    }

    // 分块 + 纠错
    let mut blocks: Vec<Vec<u8>> = Vec::new();
    let mut eccs: Vec<Vec<u8>> = Vec::new();
    let mut off = 0usize;
    for _ in 0..s.blocks1 {
        let d = data[off..off + s.data1].to_vec();
        eccs.push(rs_encode(&d, s.ecc));
        blocks.push(d);
        off += s.data1;
    }
    for _ in 0..s.blocks2 {
        let d = data[off..off + s.data2].to_vec();
        eccs.push(rs_encode(&d, s.ecc));
        blocks.push(d);
        off += s.data2;
    }

    // 交错
    let mut cws: Vec<u8> = Vec::new();
    let max_data = s.data1.max(if s.blocks2 > 0 { s.data2 } else { 0 });
    for i in 0..max_data {
        for blk in &blocks {
            if i < blk.len() {
                cws.push(blk[i]);
            }
        }
    }
    for i in 0..s.ecc {
        for e in &eccs {
            cws.push(e[i]);
        }
    }

    let base = build_matrix(ver, &cws);
    let reserved = reserved_map(ver);

    let mut best: Option<(i32, Vec<Vec<u8>>)> = None;
    for mask in 0..8 {
        let mut m = apply_mask(&base, &reserved, mask);
        place_format(&mut m, mask);
        place_version(&mut m, ver);
        let p = penalty(&m);
        if best.as_ref().map(|(bp, _)| p < *bp).unwrap_or(true) {
            best = Some((p, m));
        }
    }
    best.map(|(_, m)| m)
}

/// 矩阵 → SVG（白色底 + 4 模块 quiet zone；尺寸 `size = (n + 8)` 单位坐标，`viewBox` 等比缩放）。
pub fn to_svg(m: &[Vec<u8>]) -> String {
    let n = m.len();
    let q = 4usize;
    let side = n + q * 2;
    let mut d = String::new();
    for (r, row) in m.iter().enumerate() {
        let mut c = 0usize;
        while c < n {
            if row[c] == 1 {
                let start = c;
                while c < n && row[c] == 1 {
                    c += 1;
                }
                // 相邻暗块合并成一条横向矩形（缩短 path）
                d.push_str(&format!("M{},{}h{}v1h-{}z", start + q, r + q, c - start, c - start));
            } else {
                c += 1;
            }
        }
    }
    format!(
        "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 {side} {side}\" shape-rendering=\"crispEdges\"><rect width=\"{side}\" height=\"{side}\" fill=\"#ffffff\"/><path d=\"{d}\" fill=\"#111111\"/></svg>"
    )
}

/// 一步到位：文本 → SVG。超长（>271 字节）返回 `None`。
pub fn encode_svg(text: &str) -> Option<String> {
    encode_matrix(text).map(|m| to_svg(&m))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn format_bits_known_vectors() {
        // ISO/IEC 18004 附录 C 例：ECC L + mask 0 → 111011111000100
        let f = format_bits(0);
        assert_eq!(format!( "{:015b}", f), "111011111000100");
        // ECC L + mask 7 → 1100011101011 ... 校验「已知表」：L+mask=7 → 1100011101011? 用标准表值验证：
        // 标准表：L 0=111011111000100, 1=111001011110011, 2=111110110101010, 3=111100010011101,
        //         4=110011000101111, 5=110001100011000, 6=110110001000001, 7=110100101110110
        let expect = [
            "111011111000100",
            "111001011110011",
            "111110110101010",
            "111100010011101",
            "110011000101111",
            "110001100011000",
            "110110001000001",
            "110100101110110",
        ];
        for (i, e) in expect.iter().enumerate() {
            assert_eq!(format!("{:015b}", format_bits(i)), *e, "mask {i}");
        }
    }

    #[test]
    fn version_bits_known_vector() {
        // v7 → 000111110010010100
        assert_eq!(format!("{:018b}", version_bits(7)), "000111110010010100");
    }

    #[test]
    fn rs_known_vector() {
        // 经典样例：16 字节数据 + 10 个纠错（L 档 v1 的 ECC 数量是 7，这里用 10 校验实现本身）
        let data = b"HELLO WORLD";
        let ecc = rs_encode(data, 7);
        assert_eq!(ecc.len(), 7);
        // 任何码字块代入生成多项式应为 0：验证 RS 性质（构造多项式求值）
        let gen = rs_generator(7);
        assert_eq!(gen.len(), 8);
        assert_eq!(gen[0], 1);
        let mut poly: Vec<u8> = data.to_vec();
        poly.extend_from_slice(&ecc);
        // 计算余式：poly 除以 gen 应为 0
        let mut work = poly.clone();
        for i in 0..work.len().saturating_sub(gen.len() - 1) {
            let factor = work[i];
            if factor != 0 {
                for j in 0..gen.len() {
                    work[i + j] ^= gf_mul(gen[j], factor);
                }
            }
        }
        assert!(work[work.len() - (gen.len() - 1)..].iter().all(|&v| v == 0), "RS 余式应为 0");
    }

    #[test]
    fn encode_bili_scan_url() {
        let url = "https://account.bilibili.com/h5/account-h5/auth/scan-web?navhide=1&callback=close&qrcode_key=3b8013e3e933822fbda9bb326ff908d0&from=";
        let m = encode_matrix(url).expect("encode");
        // 117 字节 → v6（L 容量 136）→ 41×41
        assert_eq!(m.len(), 41);
        let svg = encode_svg(url).unwrap();
        assert!(svg.starts_with("<svg"));
        assert!(svg.contains("viewBox=\"0 0 49 49\""));
        // 三个定位图形角上必为暗块
        assert_eq!(m[0][0], 1);
        assert_eq!(m[0][40], 1);
        assert_eq!(m[40][0], 1);
    }

    #[test]
    fn too_long_returns_none() {
        assert!(encode_matrix(&"a".repeat(280)).is_none());
        assert!(encode_matrix(&"a".repeat(271)).is_some());
    }
}
