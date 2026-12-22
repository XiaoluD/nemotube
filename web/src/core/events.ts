// ─────────────────────────────────────────────────────────────────────────────
// NemoTube · core/events.ts —— 7 个 yt-* 域事件的唯一订阅入口（IPC.md §5）
//
// 规则：
//  • 事件只在这里订阅；组件一律经 store 读状态（IPC.md §5「规则」）；
//  • Tauri 里走 @tauri-apps/api/event 的 listen；浏览器预览走 mock 事件总线；
//  • 宿主内部桥事件（另一套前缀）只在 Rust 内部消费，前端永不订阅、本文件也不提它。
// ─────────────────────────────────────────────────────────────────────────────

import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { IS_TAURI } from "./ipc";
import { mockListen } from "./mock";
import type {
  AuthChangedEvent,
  PlayStateEvent,
  ProbeResult,
  SkipEvent,
  SourceUpdatedEvent,
  TimePosEvent,
  YtErrorEvent,
} from "./types";

/** 7 个域事件 → 载荷类型。 */
export interface YtEventMap {
  "yt-play-state": PlayStateEvent;
  "yt-time-pos": TimePosEvent;
  "yt-error": YtErrorEvent;
  "yt-source-updated": SourceUpdatedEvent;
  "yt-probe-changed": ProbeResult;
  "yt-skip": SkipEvent;
  "yt-auth-changed": AuthChangedEvent;
}

export type YtEventName = keyof YtEventMap;

/** IPC.md §5 的 7 个事件名（顺序即清单顺序）。 */
export const YT_EVENT_NAMES: readonly YtEventName[] = [
  "yt-play-state",
  "yt-time-pos",
  "yt-error",
  "yt-source-updated",
  "yt-probe-changed",
  "yt-skip",
  "yt-auth-changed",
] as const;

export type YtEventHandlers = {
  [K in YtEventName]?: (payload: YtEventMap[K]) => void;
};

/**
 * 订阅全部 7 个域事件；返回一个取消订阅函数。
 * 单个事件订阅失败（例如后端尚未注册该事件）只影响该事件，不影响其它事件。
 */
export function subscribeEvents(handlers: YtEventHandlers): () => void {
  const offs: Array<() => void> = [];
  let disposed = false;

  for (const name of YT_EVENT_NAMES) {
    const deliver = (payload: unknown): void => {
      if (disposed) return;
      const cb = handlers[name];
      if (!cb) return;
      try {
        (cb as (p: unknown) => void)(payload);
      } catch (e) {
        // 消费方异常不能拖垮事件通道（也不弹 ErrorPanel —— 那是 yt-error 事件的职责）
        console.error(`[events] handler for ${name} threw`, e);
      }
    };

    if (IS_TAURI) {
      let un: UnlistenFn | null = null;
      listen<unknown>(name, (ev) => deliver(ev.payload))
        .then((f) => {
          if (disposed) f();
          else un = f;
        })
        .catch((e) => {
          console.error(`[events] listen ${name} failed`, e);
        });
      offs.push(() => {
        if (un) un();
        un = null;
      });
    } else {
      offs.push(mockListen(name, deliver));
    }
  }

  return () => {
    if (disposed) return;
    disposed = true;
    for (const off of offs) {
      try {
        off();
      } catch {
        /* ignore */
      }
    }
  };
}
