// Nowbar（60px）：当前播放条 —— 缩略图/标题/状态 · 上一段 / 播放暂停 / 跳过片头 · 时间/进度条/总时长 · 连播 · 音量 · 全屏
// 无播放（idle / error）时整体隐藏（由 App 决定是否渲染）。
// 按钮体系（契约 §5）：图标键 = .iconbtn（nowbar 内 30×30，::before 扩到 44 可点）；主播放键 .iconbtn.main-play（34 圆）；
// 带文字开关（连播）用 .btn.autonext。进度条：拖动期间乐观更新 + store 的 scrubbing 标记丢弃 4Hz time-pos；松手才 yt_seek。
import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from "react";
import { Icon } from "./Icon";
import { useStore } from "../store/store";
import { fmtPos, gradientClass } from "../core/format";
import * as api from "../core/ipc";
import type { SkipSegment } from "../core/types";

export function Nowbar() {
  const { state, actions } = useStore();
  const { play, settings } = state;
  const tube = settings.tube;

  /* 进度条拖动（乐观） */
  const dur = play.duration > 0 ? play.duration : play.durHint > 0 ? play.durHint : 0;
  const canSeek = (play.phase === "playing" || play.phase === "paused") && play.duration > 0;
  const [scrubbing, setScrubbing] = useState(false);
  const scrubRef = useRef(false);
  const trackRef = useRef<HTMLDivElement | null>(null);

  /* 音量：拖动中先改本地/状态，松手才落盘 yt_set_volume */
  const [volDraft, setVolDraft] = useState<number | null>(null);
  const lastVolRef = useRef<number>(tube.volume > 0 ? tube.volume : 80);
  const shownVol = volDraft ?? tube.volume;

  /* 音量条 / 进度条键盘微调 */
  const onVolKey = (e: ReactKeyboardEvent<HTMLInputElement>): void => {
    if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
      e.preventDefault();
      e.stopPropagation();
    }
  };

  /* 跳段数据（yt_enhance_get 的 sb 段：片头 + 赞助）：只用于「上一段 / 跳过片头」两个按钮 */
  const [segs, setSegs] = useState<SkipSegment[]>([]);
  const vid = play.vid;
  useEffect(() => {
    setSegs([]);
    if (!vid) return;
    let alive = true;
    void api.ytEnhanceGet(vid, ["sb"]).then((r) => {
      if (!alive || !r.ok) return;
      setSegs(r.value.sb.filter((s) => s.e > s.s));
    });
    return () => {
      alive = false;
    };
  }, [vid]);

  if (!vid || play.phase === "idle" || play.phase === "error") return null;

  const pos = Math.min(play.pos, dur > 0 ? dur : play.pos);
  const pct = dur > 0 ? Math.min(100, Math.max(0, (pos / dur) * 100)) : 0;
  const intro = segs.find((s) => s.category === "intro" && s.e > s.s) ?? null;
  const canSkipIntro = canSeek && !!intro && pos < intro.e - 0.5;
  const bounds: number[] = [0, ...segs.filter((s) => s.e > 0 && (dur <= 0 || s.e < dur)).map((s) => s.e)].sort((a, b) => a - b);
  const prevTarget = bounds.filter((b) => b < pos - 1).pop() ?? 0;
  const hasProxy = tube.proxy.trim() !== "";

  /* ── 副标题：由 phase 决定（前端不猜，全部来自事件推进后的 state） ── */
  let sub: string;
  if (play.phase === "resolving") sub = "解析中…";
  else if (play.phase === "playing") {
    const res = play.media ? `${play.media.height}p` : tube.max_height > 0 ? `最高 ${tube.max_height}p` : "自动画质";
    sub = `${play.channel ?? "YouTube"} · ${res} · ${hasProxy ? "代理" : "直连"}`;
  } else if (play.phase === "paused") sub = `已暂停${play.channel ? ` · ${play.channel}` : ""}`;
  else sub = `已停止 · 看到 ${fmtPos(play.pos)}${play.channel ? ` · ${play.channel}` : ""}`;

  /* ── 进度条指针 ── */
  const posFromEvent = (clientX: number): number => {
    const el = trackRef.current;
    if (!el) return 0;
    const r = el.getBoundingClientRect();
    const ratio = r.width > 0 ? Math.min(1, Math.max(0, (clientX - r.left) / r.width)) : 0;
    return ratio * dur;
  };
  const onTrackDown = (e: ReactPointerEvent<HTMLDivElement>): void => {
    if (!canSeek) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    scrubRef.current = true;
    setScrubbing(true);
    actions.beginScrub();
    actions.scrubTo(posFromEvent(e.clientX));
  };
  const onTrackMove = (e: ReactPointerEvent<HTMLDivElement>): void => {
    if (!scrubRef.current) return;
    actions.scrubTo(posFromEvent(e.clientX));
  };
  const finishScrub = (e: ReactPointerEvent<HTMLDivElement>): void => {
    if (!scrubRef.current) return;
    scrubRef.current = false;
    setScrubbing(false);
    actions.endScrub(posFromEvent(e.clientX));
  };
  const onTrackCancel = (): void => {
    if (!scrubRef.current) return;
    scrubRef.current = false;
    setScrubbing(false);
    actions.endScrub(pos);
  };
  const onTrackKey = (e: ReactKeyboardEvent<HTMLDivElement>): void => {
    if (e.key === "ArrowLeft") {
      e.preventDefault();
      e.stopPropagation();
      void actions.seekBy(-10);
    } else if (e.key === "ArrowRight") {
      e.preventDefault();
      e.stopPropagation();
      void actions.seekBy(10);
    } else if (e.key === "Home") {
      e.preventDefault();
      e.stopPropagation();
      void actions.seekAbs(0);
    } else if (e.key === "End") {
      e.preventDefault();
      e.stopPropagation();
      void actions.seekAbs(dur);
    }
  };

  /* ── 播放按钮 ── */
  const resolving = play.phase === "resolving";
  const playing = play.phase === "playing";
  const playLabel = resolving ? "正在解析" : playing ? "暂停（空格）" : play.phase === "paused" ? "继续播放（空格）" : "重新播放（空格）";
  const playIcon = playing ? "pause" : "play";

  const onMainPlay = (): void => {
    if (resolving) return;
    if (play.phase === "stopped") {
      void actions.playVideo({ vid, title: play.title, channel: play.channel, dur: play.durHint });
      return;
    }
    void actions.togglePause();
  };

  const onAutoNext = (): void => {
    const next = !tube.autoplay_next;
    void actions.patchTube({ autoplay_next: next }).then((ok) => {
      if (ok) actions.toast(`播完自动下一条：${next ? "开" : "关"}`);
    });
  };

  const onSkipIntro = (): void => {
    if (!intro) return;
    void actions.seekAbs(intro.e);
    actions.toast(`已跳过片头 ${Math.round(intro.e - intro.s)}s`);
  };

  const commitVolume = (v: number): void => {
    setVolDraft(null);
    if (v > 0) lastVolRef.current = v;
    actions.setVolume(v, true);
  };

  return (
    <footer className="nowbar" aria-label="正在播放">
      <button
        type="button"
        className="now-main"
        onClick={actions.focusPlayer}
        title={play.overlay ? "全屏窗口（F）" : "展开播放面"}
        aria-label={`${play.overlay ? "全屏窗口" : "展开播放面"}：${play.title ?? "正在播放"}`}
      >
        <span className={`now-thumb ${gradientClass(vid)}`} aria-hidden="true">
          {resolving ? <span className="spinner sm" /> : <Icon name={playing ? "play" : "playOutline"} size={18} />}
        </span>
        <span className="now-meta">
          <span className="now-t">{play.title ?? vid}</span>
          <span className="now-s">{sub}</span>
        </span>
      </button>

      <div className="now-ctl">
        <button
          type="button"
          className="iconbtn"
          onClick={() => void actions.seekAbs(prevTarget)}
          disabled={!canSeek}
          title="上一段"
          aria-label="上一段"
        >
          <Icon name="skip" size={14} style={{ transform: "scaleX(-1)" }} />
        </button>

        <button
          type="button"
          className="iconbtn main-play"
          onClick={onMainPlay}
          disabled={resolving}
          title={playLabel}
          aria-label={playLabel}
          aria-busy={resolving}
        >
          {resolving ? <span className="spinner sm" /> : <Icon name={playIcon} size={18} />}
        </button>

        <button
          type="button"
          className="iconbtn"
          onClick={onSkipIntro}
          disabled={!canSkipIntro}
          title={intro ? (canSkipIntro ? `跳过片头 ${Math.round(intro.s)}–${Math.round(intro.e)}s` : "片头已过") : "没有片头段（yt_enhance_get）"}
          aria-label="跳过片头"
        >
          <Icon name="skipIntro" size={16} />
        </button>
      </div>

      <span className="time now-cur" aria-label={`当前 ${fmtPos(pos)}`}>
        {fmtPos(pos)}
      </span>
      <div
        ref={trackRef}
        className={`track${scrubbing ? " scrubbing" : ""}${resolving ? " indeterminate" : ""}${canSeek || resolving ? "" : " disabled"}`}
        role="slider"
        tabIndex={canSeek ? 0 : -1}
        aria-label="播放进度"
        aria-valuemin={0}
        aria-valuemax={Math.round(dur)}
        aria-valuenow={Math.round(pos)}
        aria-valuetext={`${fmtPos(pos)} / ${fmtPos(dur)}`}
        aria-disabled={!canSeek}
        onPointerDown={onTrackDown}
        onPointerMove={onTrackMove}
        onPointerUp={finishScrub}
        onPointerCancel={onTrackCancel}
        onKeyDown={onTrackKey}
      >
        <span className="track-fill" style={{ width: `${pct}%` }} />
        {canSeek && <span className="track-knob" style={{ left: `${pct}%` }} />}
      </div>
      <span className="time" aria-label={`总时长 ${dur > 0 ? fmtPos(dur) : "未知"}`}>
        {dur > 0 ? fmtPos(dur) : "--:--"}
      </span>

      <div className="now-ctl">
        <button
          type="button"
          className={`btn autonext${tube.autoplay_next ? " on" : ""}`}
          aria-pressed={tube.autoplay_next}
          onClick={onAutoNext}
          title="播完自动播下一条（点此快速开关）"
          aria-label={`播完自动下一条：${tube.autoplay_next ? "开" : "关"}`}
        >
          <Icon name="list" size={14} />
          <span>连播 {tube.autoplay_next ? "开" : "关"}</span>
        </button>
      </div>

      <div className="vol">
        <button
          type="button"
          className="iconbtn"
          onClick={() => {
            if (shownVol > 0) {
              lastVolRef.current = shownVol;
              commitVolume(0);
            } else {
              commitVolume(lastVolRef.current);
            }
          }}
          title={shownVol > 0 ? `音量 ${shownVol}%（点击静音）` : "已静音（点击恢复）"}
          aria-label={shownVol > 0 ? `音量 ${shownVol}%，点击静音` : "已静音，点击恢复音量"}
        >
          <Icon name={shownVol > 0 ? "volume" : "volumeX"} size={16} />
        </button>
        <input
          type="range"
          className="vol-range"
          min={0}
          max={100}
          step={1}
          value={shownVol}
          onChange={(e) => {
            const v = Number(e.target.value);
            setVolDraft(v);
            actions.setVolume(v, false);
          }}
          onPointerUp={(e) => commitVolume(Number(e.currentTarget.value))}
          onKeyUp={(e) => commitVolume(Number(e.currentTarget.value))}
          onBlur={(e) => {
            if (volDraft != null) commitVolume(Number(e.currentTarget.value));
          }}
          onKeyDown={onVolKey}
          aria-label="音量"
          aria-valuetext={`${shownVol}%`}
          title={`音量 ${shownVol}%`}
        />
      </div>

      <button
        type="button"
        className="iconbtn"
        onClick={() => void actions.toggleFullscreen()}
        title={state.ui.fullscreen ? "退出全屏窗口（F）" : "全屏窗口（F）"}
        aria-label={state.ui.fullscreen ? "退出全屏窗口" : "全屏窗口"}
        aria-pressed={state.ui.fullscreen}
      >
        <Icon name={state.ui.fullscreen ? "shrink" : "fullscreen"} size={16} />
      </button>
    </footer>
  );
}
