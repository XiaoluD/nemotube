// ─────────────────────────────────────────────────────────────────────────────
// NemoTube · store/playGuards.ts —— 播放事件的状态机守卫（纯函数，无副作用、无 DOM）
// store.tsx 的 yt-* handler 与 playVideo 用它们做「收 / 丢」判定；
// test/*.test.mjs 直接锁这些不变量（旧 vid 迟到事件 / switching / eof / scrubbing）。
// ─────────────────────────────────────────────────────────────────────────────

import type { PlayPhase, PlayStateEvent, TimePosEvent } from "../core/types";
import type { PlayInfo } from "./state";

/** 事件 vid 是否已不是当前 vid（切行竞态 → 迟到事件）。 */
export function isStaleVid(evVid: string | null | undefined, curVid: string | null): boolean {
  return (evVid ?? "") !== (curVid ?? "");
}

/**
 * yt-play-state(stopped) 是否丢弃：
 *  - switching：切行前前端主动 yt_stop 引发的清理 → 丢弃
 *  - 旧 vid：切行竞态里迟到的 stopped → 丢弃
 */
export function shouldDropStopped(ev: PlayStateEvent, curVid: string | null, switching: boolean): boolean {
  if (ev.phase !== "stopped") return false;
  return switching || isStaleVid(ev.vid, curVid);
}

/** eof 判定：前端从不主动 stop（除切行前）→ playing 中收到 stopped 即 eof。 */
export function isEofStopped(curPhase: PlayPhase | PlayInfo["phase"]): boolean {
  return curPhase === "playing";
}

/** scrubbing 期间丢弃在途的 yt-time-pos（松手后才 yt_seek）。 */
export function shouldDropTimePos(scrubbing: boolean): boolean {
  return scrubbing;
}

/** yt-time-pos 只接受当前 vid（切行后旧流的 4Hz 回写不能污染新进度条）。 */
export function isTimePosForCurrent(ev: TimePosEvent, curVid: string | null): boolean {
  return ev.vid === curVid;
}

/** 点列表里的一行该做什么。 */
export type RowClickIntent = "reopen-overlay" | "toggle-pause" | "ignore" | "start";

/**
 * 点正在播的那一行：
 *  - 同 vid 且播放面已关（「返回列表」之后 overlay=false）→ 先重开播放面，不再误触暂停（QA P2-1）
 *  - 同 vid 且播放面开着 → 暂停 / 继续（P01 §02 踩点②）
 *  - resolving → 忽略；其余（换行 / stopped 重播）→ startPlay
 */
export function rowClickIntent(cur: Pick<PlayInfo, "vid" | "phase" | "overlay">, vid: string): RowClickIntent {
  if (cur.vid !== vid) return "start";
  if (cur.phase === "resolving") return "ignore";
  if (cur.phase === "playing" || cur.phase === "paused") {
    return cur.overlay ? "toggle-pause" : "reopen-overlay";
  }
  return "start";
}
