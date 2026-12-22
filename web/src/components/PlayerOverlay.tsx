// PlayerOverlay：播放覆盖态 —— 绝对定位盖在 .stage-wrap 上（Stage 不卸载 → 返回列表时滚动位置保留）。
// 2026-12-23 对齐小丑鱼播放界面：全幅 .screen（无圆角 / 无标题块；原生视频视图垫在 webview 之下）+
// 画面内 .playbar（悬停浮现 · 2.6s 空闲淡出 · 顶缘红线兼可拖进度）+ 中央 .play-state 暂停徽标 +
// .screen-ov 状态浮层（连接中 / 播放已结束）；标题 / 频道信息 / 收藏星改由 Nowbar 承载。
// 状态机严格按 P01 §02：phase 只由 yt-play-state / yt-time-pos / yt-error 推进，本组件只读 state.play，不猜。
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { Icon } from "./Icon";
import { useStore } from "../store/store";
import { fmtPos } from "../core/format";
import * as api from "../core/ipc";

/** 控制条空闲淡出时长（ms）：基准 pbWake 的 2600ms（52-fs.js） */
const PB_IDLE_MS = 2600;

export function PlayerOverlay() {
  const { state, actions } = useStore();
  const { play, ui, settings } = state;
  const vid = play.vid ?? "";
  const phase = play.phase;
  const tube = settings.tube;

  /* ── M1.5 内嵌画面几何：rAF 量 .screen 的 getBoundingClientRect()，按「四边内缩量」上报内核 ──
     .screen 是全幅透明洞（原生壳里视频视图正垫在它下面，由内核按物理像素落位）；
     只在整数值变化时发 IPC（窗口缩放 / 全屏 / 布局切换都能跟上）。卸载时发 0 → 隐藏原生视图。 */
  const screenRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const el = screenRef.current;
    if (!el || !vid) return;
    let raf = 0;
    let last = "";
    let epoch = 0;
    const tick = (): void => {
      const r = el.getBoundingClientRect();
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const l = Math.max(0, Math.round(r.left));
      const t = Math.max(0, Math.round(r.top));
      const rr = Math.max(0, Math.round(vw - r.right));
      const b = Math.max(0, Math.round(vh - r.bottom));
      const key = `${l},${t},${rr},${b},${vw},${vh}`;
      if (key !== last) {
        last = key;
        epoch += 1;
        void api.ytPlayerGeometry(l, t, rr, b, vw, vh, epoch);
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(raf);
      epoch += 1;
      // host_w/host_h = 0：画面区不存在 → 内核隐藏原生视频视图（覆盖态关闭后不能浮在列表上）
      void api.ytPlayerGeometry(0, 0, 0, 0, 0, 0, epoch);
    };
  }, [vid]);

  /* ── 画面内控制条自动隐藏（基准 pbWake / pbCanHide）：鼠标 / 按键一有动作就浮现，2.6s 无操作淡出；
     只有「正在播」且没有抽屉 / 弹层时才允许隐藏；焦点在控制条内（键盘 Tab）时长驻。 ── */
  const [idle, setIdle] = useState(false);
  const idleRef = useRef(false);
  const idleTimer = useRef<number | null>(null);
  const playbarRef = useRef<HTMLDivElement | null>(null);
  const canHideRef = useRef(false);
  const drawerOpen =
    ui.commentOpen ||
    ui.settingsTab !== null ||
    !!state.dialog ||
    !!state.menu ||
    ui.paletteOpen ||
    ui.addOpen ||
    ui.shortcutsOpen;
  canHideRef.current = phase === "playing" && !drawerOpen;

  const wake = useCallback((): void => {
    if (idleTimer.current !== null) window.clearTimeout(idleTimer.current);
    if (idleRef.current) {
      idleRef.current = false;
      setIdle(false);
    }
    idleTimer.current = window.setTimeout(() => {
      idleTimer.current = null;
      if (!canHideRef.current) return;
      const active = document.activeElement;
      if (active instanceof HTMLElement && playbarRef.current?.contains(active)) return;
      idleRef.current = true;
      setIdle(true);
    }, PB_IDLE_MS);
  }, []);

  useEffect(() => {
    wake();
    const onAct = (): void => wake();
    window.addEventListener("pointermove", onAct);
    window.addEventListener("pointerdown", onAct);
    window.addEventListener("keydown", onAct);
    return () => {
      window.removeEventListener("pointermove", onAct);
      window.removeEventListener("pointerdown", onAct);
      window.removeEventListener("keydown", onAct);
      if (idleTimer.current !== null) {
        window.clearTimeout(idleTimer.current);
        idleTimer.current = null;
      }
    };
  }, [wake, phase, vid, drawerOpen]);

  /* ── 音量：拖动中先改状态，松手（pointerup / keyup / blur）才落盘 yt_set_volume ── */
  const [volDraft, setVolDraft] = useState<number | null>(null);
  const lastVolRef = useRef<number>(tube.volume > 0 ? tube.volume : 80);
  const shownVol = volDraft ?? tube.volume;
  const commitVolume = (v: number): void => {
    setVolDraft(null);
    if (v > 0) lastVolRef.current = v;
    actions.setVolume(v, true);
  };
  const onVolKey = (e: ReactKeyboardEvent<HTMLInputElement>): void => {
    if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
      e.preventDefault();
      e.stopPropagation();
    }
  };

  /* 进度拖动（顶缘红线）：scrubbing 期间 store 丢弃 4Hz time-pos，松手才 yt_seek */
  const [scrubbing, setScrubbing] = useState(false);
  const scrubRef = useRef(false);
  const seekRef = useRef<HTMLDivElement | null>(null);

  if (!vid) return null;

  /* ── 进度（顶缘红线）：拖动期间乐观更新 + store 的 scrubbing 标记丢弃 4Hz time-pos；松手才 yt_seek ── */
  const dur = play.duration > 0 ? play.duration : play.durHint;
  const pos = Math.min(play.pos, dur > 0 ? dur : play.pos);
  const pct = dur > 0 ? Math.min(100, Math.max(0, (pos / dur) * 100)) : 0;
  const resolving = phase === "resolving";
  const playing = phase === "playing";
  const stopped = phase === "stopped";
  const canSeek = (playing || phase === "paused") && play.duration > 0;
  const autoplayPending = !!state.autoplay;

  const posFromEvent = (clientX: number): number => {
    const el = seekRef.current;
    if (!el) return 0;
    const r = el.getBoundingClientRect();
    const ratio = r.width > 0 ? Math.min(1, Math.max(0, (clientX - r.left) / r.width)) : 0;
    return ratio * dur;
  };
  const onSeekDown = (e: ReactPointerEvent<HTMLDivElement>): void => {
    if (!canSeek) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    scrubRef.current = true;
    setScrubbing(true);
    actions.beginScrub();
    actions.scrubTo(posFromEvent(e.clientX));
  };
  const onSeekMove = (e: ReactPointerEvent<HTMLDivElement>): void => {
    if (!scrubRef.current) return;
    actions.scrubTo(posFromEvent(e.clientX));
  };
  const onSeekUp = (e: ReactPointerEvent<HTMLDivElement>): void => {
    if (!scrubRef.current) return;
    scrubRef.current = false;
    setScrubbing(false);
    actions.endScrub(posFromEvent(e.clientX));
  };
  const onSeekCancel = (): void => {
    if (!scrubRef.current) return;
    scrubRef.current = false;
    setScrubbing(false);
    actions.endScrub(pos);
  };
  const onSeekKey = (e: ReactKeyboardEvent<HTMLDivElement>): void => {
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

  /* ── 画面点击 / 主按钮：正在播 ↔ 暂停；已结束 → 从头重播（连接中不响应） ── */
  const mainPlay = (): void => {
    if (resolving) return;
    if (stopped) {
      void actions.replay();
      return;
    }
    void actions.togglePause();
  };
  const onScreenClick = (): void => {
    if (resolving) return;
    if (stopped) {
      void actions.replay();
      return;
    }
    void actions.togglePause();
  };

  const playTitle = resolving ? "正在连接" : playing ? "暂停（空格）" : stopped ? "重新播放（空格）" : "继续播放（空格）";
  const playAria = resolving ? "正在连接" : playing ? "暂停" : stopped ? "重新播放" : "继续播放";

  return (
    <div className={`player-overlay${idle ? " pb-idle" : ""}`} role="region" aria-label="播放画面">
      <div ref={screenRef} className="screen" onClick={onScreenClick}>
        {resolving && (
          <div className="screen-ov">
            <span className="spinner lg" />
            <div className="ov-title">正在连接…</div>
            <div className="ov-sub">正在通过{tube.engine === "direct" ? " 直连引擎 " : " yt-dlp "}解析视频直链</div>
          </div>
        )}
        {stopped && (
          <div className="screen-ov">
            <div className="ov-title">播放已结束</div>
            <div className="ov-sub">
              {autoplayPending
                ? "即将自动播放下一条…"
                : `看到 ${fmtPos(play.pos)}${dur > 0 ? ` / ${fmtPos(dur)}` : ""} · 点画面或按空格重新播放`}
            </div>
          </div>
        )}
        <div className={`play-state${phase === "paused" ? " show" : ""}`} aria-hidden="true">
          <span className="badge">
            <Icon name="pause" size={30} />
          </span>
        </div>

        <div ref={playbarRef} className="playbar" role="group" aria-label="播放控制" onClick={(e) => e.stopPropagation()}>
          <div
            ref={seekRef}
            className={`pb-seek${scrubbing ? " scrubbing" : ""}${canSeek ? "" : " disabled"}`}
            role="slider"
            tabIndex={canSeek ? 0 : -1}
            aria-label="播放进度"
            aria-valuemin={0}
            aria-valuemax={Math.round(dur)}
            aria-valuenow={Math.round(pos)}
            aria-valuetext={`${fmtPos(pos)} / ${dur > 0 ? fmtPos(dur) : "--:--"}`}
            aria-disabled={!canSeek}
            onPointerDown={onSeekDown}
            onPointerMove={onSeekMove}
            onPointerUp={onSeekUp}
            onPointerCancel={onSeekCancel}
            onKeyDown={onSeekKey}
          >
            <span className="pb-seek-fill" style={{ width: `${pct}%` }} />
          </div>

          <button
            type="button"
            className="ctl"
            onClick={mainPlay}
            disabled={resolving}
            title={playTitle}
            aria-label={playAria}
            aria-busy={resolving}
          >
            {resolving ? <span className="spinner sm" /> : <Icon name={playing ? "pause" : "play"} size={24} />}
          </button>
          <button
            type="button"
            className="ctl"
            onClick={() => void actions.replay()}
            disabled={resolving}
            title="重试（重新加载当前视频）"
            aria-label="重试"
          >
            <Icon name="retry" size={24} />
          </button>
          <div className={`volwrap${shownVol > 0 ? "" : " muted"}`}>
            <button
              type="button"
              className="volico"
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
              <Icon name={shownVol > 0 ? "volume" : "volumeX"} size={24} />
            </button>
            <input
              type="range"
              className="vol"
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
          <span className="pb-flex" />
          <button
            type="button"
            className="ctl"
            onClick={() => void actions.toggleFullscreen()}
            title={ui.fullscreen ? "退出全屏（F）" : "全屏（F）"}
            aria-label={ui.fullscreen ? "退出全屏" : "全屏"}
            aria-pressed={ui.fullscreen}
          >
            <Icon name={ui.fullscreen ? "shrink" : "fullscreen"} size={24} />
          </button>
        </div>
      </div>
    </div>
  );
}
