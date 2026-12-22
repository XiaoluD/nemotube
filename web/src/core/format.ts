// ─────────────────────────────────────────────────────────────────────────────
// NemoTube · core/format.ts —— 时间 / 计数 / 占位色的纯函数（无副作用，可单测）
// 文案口径见 P01 §06「时间与字段文案」与 docs/P01-COMMENTS.md §2。
// ─────────────────────────────────────────────────────────────────────────────

export function nowSec(): number {
  return Math.floor(Date.now() / 1000);
}

const pad2 = (n: number): string => (n < 10 ? `0${n}` : `${n}`);

/** 时长角标：`18:42` / `1:02:03`；未知（0 或非法）= `--:--`（P01 §06）。 */
export function fmtDur(sec: number): string {
  if (!Number.isFinite(sec) || sec <= 0) return "--:--";
  const s = Math.floor(sec);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  return h > 0 ? `${h}:${pad2(m)}:${pad2(r)}` : `${m}:${pad2(r)}`;
}

/** 播放位置 / 时间轴：`0:00` / `06:58` 风格（0 显示 0:00，不显示 --:--）。 */
export function fmtPos(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return "0:00";
  const s = Math.floor(sec);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  return h > 0 ? `${h}:${pad2(m)}:${pad2(r)}` : `${pad2(m)}:${pad2(r)}`;
}

/** 相对时间：<1h 分钟；<24h 小时；<48h 昨天；7 天内 N 天前；之后转日期。pub=0 → ""。 */
export function fmtRelative(ts: number, now: number = nowSec()): string {
  if (!ts) return "";
  const d = now - ts;
  if (d < 0) return "刚刚";
  if (d < 60) return "刚刚";
  if (d < 3600) return `${Math.floor(d / 60)} 分钟前`;
  if (d < 86400) return `${Math.floor(d / 3600)} 小时前`;
  if (d < 172800) return "昨天";
  if (d < 7 * 86400) return `${Math.floor(d / 86400)} 天前`;
  return fmtDate(ts);
}

/** 绝对日期 YYYY-MM-DD（本地时区）。 */
export function fmtDate(ts: number): string {
  const dt = new Date(ts * 1000);
  return `${dt.getFullYear()}-${pad2(dt.getMonth() + 1)}-${pad2(dt.getDate())}`;
}

/** 评论时间：7 天内相对时间，之后绝对日期；0 → ""（不显示时间）。 */
export function fmtCommentTime(ts: number, now: number = nowSec()): string {
  if (!ts) return "";
  const d = now - ts;
  if (d < 7 * 86400) return fmtRelative(ts, now);
  return fmtDate(ts);
}

/** 观看次数：`12.4 万次观看`；<1 万显示原数；null → null（整段隐藏，不显示假数）。 */
export function fmtViews(n: number | null | undefined): string | null {
  if (n == null || !Number.isFinite(n) || n < 0) return null;
  if (n < 10000) return `${n.toLocaleString("zh-CN")} 次观看`;
  if (n < 100000000) {
    const w = n / 10000;
    return `${w >= 100 ? Math.round(w) : w.toFixed(1).replace(/\.0$/, "")} 万次观看`;
  }
  const y = n / 100000000;
  return `${y.toFixed(1).replace(/\.0$/, "")} 亿次观看`;
}

/** 赞数 / 计数：`1.2万` / `3.4万` / `12万`；0 → ""（不显示）。 */
export function fmtCount(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return "";
  if (n < 10000) return n.toLocaleString("zh-CN");
  if (n < 100000000) {
    const w = n / 10000;
    return `${w >= 100 ? Math.round(w) : w.toFixed(1).replace(/\.0$/, "")}万`;
  }
  return `${(n / 100000000).toFixed(1).replace(/\.0$/, "")}亿`;
}

/** 播放列表 / 频道源在列表里的次级文案：`2 小时前 · 12.4 万次观看`。 */
export function fmtMetaLine(opts: {
  pub: number;
  view_count: number | null;
  live?: boolean;
  unread?: boolean;
  now?: number;
}): { text: string; unread: boolean } {
  const parts: string[] = [];
  if (opts.live) parts.push("直播");
  const rel = fmtRelative(opts.pub, opts.now);
  if (rel) parts.push(rel);
  const views = fmtViews(opts.view_count);
  if (views) parts.push(views);
  return { text: parts.join(" · "), unread: !!opts.unread };
}

/** 稳定哈希（FNV-1a 32 位）：占位渐变色 / 头像色 / mock 生成都用它。 */
export function hash32(seed: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** 封面占位渐变类名 g1…g8（原型 proto.css 的 8 组）。 */
export function gradientClass(seed: string): string {
  return `g${(hash32(seed) % 8) + 1}`;
}

/** 头像占位色类 a1…a8。 */
export function avatarClass(seed: string): string {
  return `a${(hash32(seed) % 8) + 1}`;
}

/** 取名字首字（中文取首字，英文取首字母大写）。 */
export function initialOf(name: string): string {
  const t = name.trim();
  if (!t) return "?";
  const ch = Array.from(t)[0] ?? "?";
  return /[a-z]/.test(ch) ? ch.toUpperCase() : ch;
}

export function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** 远程头像 / 频道图 → ntimg:// 协议地址（URL-safe base64 无填充；Rust domain/imgcache.rs 宽松解码 + 主机白名单）。
 *  空 / 非法 URL 返回 null（调用方回落到首字头像）。 */
export function imgSrc(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const b64 = btoa(url).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    return `ntimg://localhost/g/${b64}`;
  } catch {
    return null;
  }
}

/* ── YouTube 英文统计文案 → 中文（"1,234 views" → "1,234 次播放"；"2 days ago" → "2 天前"） ── */

const AGO_UNITS: Record<string, string> = {
  second: "秒",
  minute: "分钟",
  hour: "小时",
  day: "天",
  week: "周",
  month: "个月",
  year: "年",
};

export function localViews(s: string): string {
  const t = (s || "").trim();
  if (!t) return "";
  const m = t.match(/^([\d.,]+\s*[KMB]?)\s+views?$/i);
  if (m) return `${m[1].replace(/\s+/g, "")} 次播放`;
  if (/^no views$/i.test(t)) return "0 次播放";
  const w = t.match(/^([\d.,]+\s*[KMB]?)\s+watching$/i);
  if (w) return `${w[1].replace(/\s+/g, "")} 人正在看`;
  return t;
}

export function localAgo(s: string): string {
  const t = (s || "").trim();
  if (!t) return "";
  const m = t.match(/^(\d+)\s+(second|minute|hour|day|week|month|year)s?\s+ago$/i);
  if (!m) return t;
  const unit = AGO_UNITS[m[2].toLowerCase()] ?? "";
  return unit ? `${m[1]} ${unit}前` : t;
}
