// ─────────────────────────────────────────────────────────────────────────────
// NemoTube · core/locallib.ts —— 本机分平台用户数据（B 站 / 抖音 匿名模式无账号体系）
//
// 背景：YouTube 的「稍后看 / 赞过 / 观看记录」走账号（yt_library_feed）；B 站 / 抖音当前只接匿名接口，
// 没有账号可挂 → 这两个平台的「稍后看」落在本机，按平台各自独立存一份，互不影响。
//   · 存储：localStorage `nemotube.watchlater.v1` → { bili: [{vid, at}], douyin: [...] }
//   · 条目只存 vid + 加入时间（Unix 秒）；标题 / 频道 / 封面 / 时长由 core/vidmeta.ts 的缓存还原
//   · 纯函数 + 异常静默；没有 localStorage（node 单测）时退化为进程内内存
// ─────────────────────────────────────────────────────────────────────────────

export type LocalPlatform = "bili" | "douyin";

export interface WlEntry {
  vid: string;
  /** 加入时间（Unix 秒） */
  at: number;
}

const WL_KEY = "nemotube.watchlater.v1";
const WL_MAX = 200;

type WlStore = Partial<Record<LocalPlatform, WlEntry[]>>;

let mem: WlStore = {};

function hasLS(): boolean {
  try {
    return typeof localStorage !== "undefined" && typeof localStorage.getItem === "function";
  } catch {
    return false;
  }
}

function read(): WlStore {
  if (!hasLS()) return mem;
  try {
    const raw = localStorage.getItem(WL_KEY);
    if (!raw) return {};
    const v: unknown = JSON.parse(raw);
    if (!v || typeof v !== "object") return {};
    const out: WlStore = {};
    for (const p of ["bili", "douyin"] as const) {
      const arr = (v as Record<string, unknown>)[p];
      if (!Array.isArray(arr)) continue;
      out[p] = arr
        .filter((x): x is WlEntry => !!x && typeof x === "object" && typeof (x as WlEntry).vid === "string")
        .map((x) => ({ vid: x.vid, at: typeof x.at === "number" ? x.at : 0 }));
    }
    return out;
  } catch {
    return {};
  }
}

function write(s: WlStore): void {
  mem = s;
  if (!hasLS()) return;
  try {
    localStorage.setItem(WL_KEY, JSON.stringify(s));
  } catch {
    /* 配额满 / 隐私模式：静默降级为内存 */
  }
}

/** vid 前缀 → 所属外部平台（YouTube 11 位不入本机稍后看 → null） */
export function wlPlatformOf(vid: string): LocalPlatform | null {
  if (vid.startsWith("bili:")) return "bili";
  if (vid.startsWith("dy:")) return "douyin";
  return null;
}

/** 某平台的本机稍后看（按加入时间倒序） */
export function wlList(p: LocalPlatform): WlEntry[] {
  return (read()[p] ?? []).slice();
}

export function wlHas(vid: string): boolean {
  const p = wlPlatformOf(vid);
  if (!p) return false;
  return (read()[p] ?? []).some((e) => e.vid === vid);
}

export function wlAdd(p: LocalPlatform, vid: string, at: number = Math.floor(Date.now() / 1000)): void {
  if (!vid) return;
  const store = read();
  const list = (store[p] ?? []).filter((e) => e.vid !== vid);
  list.unshift({ vid, at });
  if (list.length > WL_MAX) list.length = WL_MAX;
  write({ ...store, [p]: list });
}

export function wlRemove(vid: string): void {
  const p = wlPlatformOf(vid);
  if (!p) return;
  const store = read();
  const list = store[p];
  if (!list) return;
  const next = list.filter((e) => e.vid !== vid);
  if (next.length === list.length) return;
  write({ ...store, [p]: next });
}

/** 清空某平台的本机稍后看（「全部清理」用）；返回清掉的条数 */
export function wlClear(p: LocalPlatform): number {
  const store = read();
  const n = (store[p] ?? []).length;
  if (n === 0) return 0;
  write({ ...store, [p]: [] });
  return n;
}

/** 单测复位（清内存 + 清 localStorage） */
export function resetLocalLib(): void {
  mem = {};
  if (hasLS()) {
    try {
      localStorage.removeItem(WL_KEY);
    } catch {
      /* ignore */
    }
  }
}
