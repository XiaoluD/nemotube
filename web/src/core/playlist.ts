// ─────────────────────────────────────────────────────────────────────────────
// NemoTube · core/playlist.ts —— 全局播放清单（本机 localStorage，跨平台通用）
//
//   · 存储：localStorage `nemotube.playlist.v1` → [{vid,title,channel,dur,thumb,at}]（最新在前，上限 200）
//   · 与「稍后看」不同：播放清单是用户主动排的播单，支持一键播放 / 连续播放（队列在 store.state.plQueue）
//   · 纯函数 + 异常静默；没有 localStorage（node 单测）时退化为进程内内存
// ─────────────────────────────────────────────────────────────────────────────

export interface PlEntry {
  vid: string;
  title: string;
  channel: string;
  dur: number;
  /** 远程封面 URL（B 站 / 抖音；YouTube 留空走 ntimg://localhost/v/<vid>） */
  thumb: string;
  /** 加入时间（Unix 秒） */
  at: number;
}

const KEY = "nemotube.playlist.v1";
const MAX = 200;

let mem: PlEntry[] = [];

function hasLS(): boolean {
  try {
    return typeof localStorage !== "undefined" && typeof localStorage.getItem === "function";
  } catch {
    return false;
  }
}

function read(): PlEntry[] {
  if (!hasLS()) return mem;
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return [];
    const v: unknown = JSON.parse(raw);
    if (!Array.isArray(v)) return [];
    return v
      .filter((x): x is Partial<PlEntry> => !!x && typeof x === "object" && typeof (x as PlEntry).vid === "string")
      .map((x) => ({
        vid: x.vid as string,
        title: typeof x.title === "string" ? x.title : "",
        channel: typeof x.channel === "string" ? x.channel : "",
        dur: typeof x.dur === "number" ? x.dur : 0,
        thumb: typeof x.thumb === "string" ? x.thumb : "",
        at: typeof x.at === "number" ? x.at : 0,
      }));
  } catch {
    return [];
  }
}

function write(list: PlEntry[]): void {
  mem = list;
  if (!hasLS()) return;
  try {
    localStorage.setItem(KEY, JSON.stringify(list));
  } catch {
    /* 配额满 / 隐私模式：静默降级为内存 */
  }
}

export function plList(): PlEntry[] {
  return read().slice();
}

export function plHas(vid: string): boolean {
  return read().some((e) => e.vid === vid);
}

/** 加入播放清单（同 vid 去重，最新在前）；返回写入后的整份清单 */
export function plAdd(e: Omit<PlEntry, "at"> & { at?: number }): PlEntry[] {
  if (!e.vid) return plList();
  const list = read().filter((x) => x.vid !== e.vid);
  list.unshift({
    vid: e.vid,
    title: e.title || "",
    channel: e.channel || "",
    dur: e.dur > 0 ? e.dur : 0,
    thumb: e.thumb || "",
    at: e.at ?? Math.floor(Date.now() / 1000),
  });
  if (list.length > MAX) list.length = MAX;
  write(list);
  return list.slice();
}

/** 从播放清单移除；返回写入后的整份清单 */
export function plRemove(vid: string): PlEntry[] {
  const cur = read();
  const next = cur.filter((x) => x.vid !== vid);
  if (next.length !== cur.length) write(next);
  return next.slice();
}

export function plClear(): void {
  write([]);
}

/** 单测复位（清内存 + 清 localStorage） */
export function resetPlaylist(): void {
  mem = [];
  if (hasLS()) {
    try {
      localStorage.removeItem(KEY);
    } catch {
      /* ignore */
    }
  }
}
