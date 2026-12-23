// web/test/playState.test.mjs —— 锁住播放状态机不变量（纯函数，无 DOM / 无 React）
// 依赖 test/run.mjs 先用 esbuild 把 src/store/state.ts + playGuards.ts 打到 node_modules/.cache/nt-test/*.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { initialState, reducer } from "../node_modules/.cache/nt-test/store/state.mjs";
import {
  isEofStopped,
  isStaleVid,
  isTimePosForCurrent,
  rowClickIntent,
  shouldDropStopped,
  shouldDropTimePos,
} from "../node_modules/.cache/nt-test/store/playGuards.mjs";

const MEDIA = { duration: 100, width: 1920, height: 1080, vcodec: "h264", acodec: "aac" };

/** 构造一个「正在播放 v1」的状态（走真实 reducer：prepare → playing 事件）。 */
function playing(vid = "v1", pos = 10, duration = 100, overlay = true) {
  let s = initialState();
  s = reducer(s, { type: "play/prepare", vid, title: "标题", channel: "频道", dur: duration });
  s = reducer(s, {
    type: "play/state",
    ev: { phase: "playing", vid, pos, media: { ...MEDIA, duration } },
  });
  if (!overlay) s = { ...s, play: { ...s.play, overlay: false } };
  return s;
}

test("旧 vid 的迟到 stopped / paused / time-pos 一律丢弃（reducer 返回同一个 state 引用）", () => {
  const s = playing("v1");

  // 迟到 stopped（切行竞态）
  assert.equal(isStaleVid("v0", "v1"), true);
  assert.equal(isStaleVid("v1", "v1"), false);
  const staleStopped = { phase: "stopped", vid: "v0", pos: 55 };
  assert.equal(shouldDropStopped(staleStopped, "v1", false), true);
  assert.equal(reducer(s, { type: "play/state", ev: staleStopped, ended: true }), s);

  // 迟到 paused（applyPlayState：ev.vid && p.vid && ev.vid !== p.vid → state）
  assert.equal(reducer(s, { type: "play/state", ev: { phase: "paused", vid: "v0", pos: 55 } }), s);

  // 迟到 time-pos
  const stalePos = { vid: "v0", pos: 77, duration: 100 };
  assert.equal(isTimePosForCurrent(stalePos, "v1"), false);
  assert.equal(reducer(s, { type: "play/timepos", ev: stalePos }), s);
});

test("切行 switching 标记：停止清理事件丢弃，正常事件不受影响", () => {
  const stoppedSameVid = { phase: "stopped", vid: "v1" };
  // 切行前 yt_stop 引发的 stopped（vid 仍是当前 vid）→ 丢弃
  assert.equal(shouldDropStopped(stoppedSameVid, "v1", true), true);
  // 不在切行 → 正常接收
  assert.equal(shouldDropStopped(stoppedSameVid, "v1", false), false);
  // 非 stopped 事件不被 switching 吞掉
  assert.equal(shouldDropStopped({ phase: "playing", vid: "v1" }, "v1", true), false);
  assert.equal(shouldDropStopped({ phase: "resolving", vid: "v2" }, "v1", true), false);
});

test("eof 判定：playing 中收 stopped = eof（overlay 保留、pos 推到结尾）；非 playing = 主动停止（overlay=false）", () => {
  assert.equal(isEofStopped("playing"), true);
  assert.equal(isEofStopped("paused"), false);
  assert.equal(isEofStopped("resolving"), false);
  assert.equal(isEofStopped("stopped"), false);

  // eof：playing 中收 stopped
  const s = playing("v1", 99, 100, true);
  const eofEv = { phase: "stopped", vid: "v1", pos: 99, media: MEDIA };
  assert.equal(shouldDropStopped(eofEv, "v1", false), false);
  const ended = reducer(s, { type: "play/state", ev: eofEv, ended: true });
  assert.equal(ended.play.phase, "stopped");
  assert.equal(ended.play.pos, 100); // max(rawPos 99, duration 100)
  assert.equal(ended.play.duration, 100);
  assert.equal(ended.play.overlay, true); // eof 保留覆盖态（连播 toast 接管 / 用户手动返回）

  // 主动停止：非 eof
  const stopEv = { phase: "stopped", vid: "v1", pos: 42 };
  const stopped = reducer(s, { type: "play/state", ev: stopEv, ended: false });
  assert.equal(stopped.play.phase, "stopped");
  assert.equal(stopped.play.pos, 42);
  assert.equal(stopped.play.overlay, false); // 主动停止 → 回列表
});

test("scrubbing 期间丢弃在途 yt-time-pos；非 scrubbing 只更新 pos/duration，不改 phase", () => {
  assert.equal(shouldDropTimePos(true), true);
  assert.equal(shouldDropTimePos(false), false);

  const s = playing("v1", 10, 100, true);
  const ev = { vid: "v1", pos: 30, duration: 100 };
  assert.equal(isTimePosForCurrent(ev, "v1"), true);

  const next = reducer(s, { type: "play/timepos", ev });
  assert.equal(next.play.pos, 30);
  assert.equal(next.play.phase, "playing"); // 不猜状态，phase 仍由 play/state 推进
  assert.equal(next.play.duration, 100);

  // 超出 duration 的 pos 被 clamp
  const clamped = reducer(s, { type: "play/timepos", ev: { vid: "v1", pos: 250, duration: 100 } });
  assert.equal(clamped.play.pos, 100);

  // pos / duration 都没变 → 返回同一引用（避免无谓重渲染）
  assert.equal(reducer(next, { type: "play/timepos", ev: { vid: "v1", pos: 30, duration: 100 } }), next);
});

test("暂停 / 继续：paused 只接受当前 vid；playing 恢复不重开覆盖态；新 vid 才重开", () => {
  const s = playing("v1", 20, 100, true);

  const paused = reducer(s, { type: "play/state", ev: { phase: "paused", vid: "v1", pos: 25 } });
  assert.equal(paused.play.phase, "paused");
  assert.equal(paused.play.pos, 25);

  // 继续播放：同 vid 且原 phase 是 paused → overlay 保持原值（不被强行重开）
  const sNoOverlay = { ...paused, play: { ...paused.play, overlay: false } };
  const resumed = reducer(sNoOverlay, { type: "play/state", ev: { phase: "playing", vid: "v1", pos: 26 } });
  assert.equal(resumed.play.phase, "playing");
  assert.equal(resumed.play.pos, 26);
  assert.equal(resumed.play.overlay, false);

  // 新 vid 的 playing → 强制重开覆盖态
  const other = reducer(s, { type: "play/state", ev: { phase: "playing", vid: "v2", pos: 0, media: MEDIA } });
  assert.equal(other.play.vid, "v2");
  assert.equal(other.play.overlay, true);
});

test("点正在播的行（QA P2-1）：播放面已关 → 先重开播放面；开着 → 暂停/继续；换行 / stopped → 起播", () => {
  // 覆盖态开着 → 暂停/继续
  assert.equal(rowClickIntent({ vid: "v1", phase: "playing", overlay: true }, "v1"), "toggle-pause");
  assert.equal(rowClickIntent({ vid: "v1", phase: "paused", overlay: true }, "v1"), "toggle-pause");
  // 「返回列表」之后 overlay=false → 先重开播放面，不再误触暂停
  assert.equal(rowClickIntent({ vid: "v1", phase: "playing", overlay: false }, "v1"), "reopen-overlay");
  assert.equal(rowClickIntent({ vid: "v1", phase: "paused", overlay: false }, "v1"), "reopen-overlay");
  // resolving → 忽略
  assert.equal(rowClickIntent({ vid: "v1", phase: "resolving", overlay: true }, "v1"), "ignore");
  // stopped → 重新起播（原行为）
  assert.equal(rowClickIntent({ vid: "v1", phase: "stopped", overlay: true }, "v1"), "start");
  assert.equal(rowClickIntent({ vid: "v1", phase: "stopped", overlay: false }, "v1"), "start");
  // 点别的行 → 起播
  assert.equal(rowClickIntent({ vid: "v1", phase: "playing", overlay: false }, "v2"), "start");

  // reducer 侧：play/overlay 重开是纯状态切换
  const s = playing("v1", 10, 100, false);
  assert.equal(reducer(s, { type: "play/overlay", on: true }).play.overlay, true);
  assert.equal(reducer(s, { type: "play/overlay", on: true }).play.phase, "playing");
});

test("play/error → error 且 overlay=false；play/clearError 回 idle；escape 优先级（抽屉 → 覆盖态 → error）", () => {
  let s = playing("v1");
  s = reducer(s, { type: "ui", patch: { commentOpen: true } });

  // Esc：评论抽屉优先关，不退覆盖态
  const esc1 = reducer(s, { type: "escape" });
  assert.equal(esc1.ui.commentOpen, false);
  assert.equal(esc1.play.overlay, true);

  // 再 Esc：退覆盖态
  const esc2 = reducer(esc1, { type: "escape" });
  assert.equal(esc2.play.overlay, false);

  // play/error：phase=error、overlay=false、记下 target
  const err = reducer(esc2, { type: "play/error", error: { code: "YTDLP_FAIL_UNKNOWN", detail: "boom" } });
  assert.equal(err.play.phase, "error");
  assert.equal(err.play.overlay, false);
  assert.deepEqual(err.play.target, { vid: "v1" });

  // clearError → idlePlay
  const cleared = reducer(err, { type: "play/clearError" });
  assert.equal(cleared.play.phase, "idle");
  assert.equal(cleared.play.vid, null);
  assert.equal(cleared.play.error, null);
});

test("失败面板不被尾随的 stopped 冲掉；回退重发的 resolving 不重新顶开已收起的播放面", () => {
  // 起播失败：yt-error → phase=error overlay=false（ErrorPanel 条件）→ 宿主再补一条 stopped
  let s = initialState();
  s = reducer(s, { type: "play/prepare", vid: "v1", title: "标题", channel: "频道", dur: 100 });
  s = reducer(s, { type: "play/error", error: { code: "YTDLP_FAIL_UNKNOWN", detail: "x" } });
  assert.equal(s.play.phase, "error");
  assert.equal(s.play.overlay, false);
  const afterStopped = reducer(s, { type: "play/state", ev: { phase: "stopped", vid: "v1" } });
  assert.equal(afterStopped, s);

  // 用户已返回列表（overlay=false）时，同一 vid 的再次 resolving（direct→ytdlp 回退）不得顶开播放面
  let t = initialState();
  t = reducer(t, { type: "play/prepare", vid: "v2", title: "B", channel: null, dur: 10 });
  t = reducer(t, { type: "play/overlay", on: false });
  t = reducer(t, { type: "play/state", ev: { phase: "resolving", vid: "v2" } });
  assert.equal(t.play.overlay, false);
  // 换新 vid 的 resolving 仍然打开播放面
  let u = reducer(initialState(), { type: "play/state", ev: { phase: "resolving", vid: "v3" } });
  assert.equal(u.play.overlay, true);
  assert.equal(u.play.vid, "v3");
});
