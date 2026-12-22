// Nowbar（60px）：当前播放条 —— 对齐小丑鱼 NowBar.vue 的三段式（2026-12-23）：
//   左 .now-main：标题（大号粗体，点它展开/全屏播放面）+ 收藏星 .now-fav；
//   中 .now-prog：状态图标 + 副信息（频道 · 画质 · 代理/直连 / 已暂停 / 已停止），整组居中、12px ink-3；
//   右 .controls：播放/暂停（主键 .ctl.primary）· 连播开关 · 音量 .volwrap · 全屏 —— 全是 .ctl 34 高方键/文字键。
// 画面内的暂停 / 重播 / 进度 / 音量 / 全屏在 PlayerOverlay 的 .playbar；底栏只留「信息 + 常驻控制」。
// 无播放（idle / error）时整体隐藏（由 App 决定是否渲染）。
import { useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { Icon } from "./Icon";
import { useStore } from "../store/store";
import { fmtPos } from "../core/format";

export function Nowbar() {
  const { state, actions } = useStore();
  const { play, settings, ui } = state;
  const tube = settings.tube;

  /* 音量：拖动中先改状态，松手（pointerup / keyup / blur）才落盘 yt_set_volume */
  const [volDraft, setVolDraft] = useState<number | null>(null);
  const lastVolRef = useRef<number>(tube.volume > 0 ? tube.volume : 80);
  const shownVol = volDraft ?? tube.volume;
  const onVolKey = (e: ReactKeyboardEvent<HTMLInputElement>): void => {
    if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
      e.preventDefault();
      e.stopPropagation();
    }
  };
  const commitVolume = (v: number): void => {
    setVolDraft(null);
    if (v > 0) lastVolRef.current = v;
    actions.setVolume(v, true);
  };

  const vid = play.vid;
  if (!vid || play.phase === "idle" || play.phase === "error") return null;

  const resolving = play.phase === "resolving";
  const playing = play.phase === "playing";
  const stopped = play.phase === "stopped";
  const fav = state.favIds.includes(vid);
  const hasProxy = tube.proxy.trim() !== "";

  /* ── 中间副信息：由 phase 决定（前端不猜，全部来自事件推进后的 state） ── */
  let sub: string;
  if (resolving) sub = "正在连接…";
  else if (playing) {
    const res = play.media ? `${play.media.height}p` : tube.max_height > 0 ? `最高 ${tube.max_height}p` : "自动画质";
    sub = `${play.channel ?? "YouTube"} · ${res} · ${hasProxy ? "代理" : "直连"}`;
  } else if (play.phase === "paused") sub = `已暂停${play.channel ? ` · ${play.channel}` : ""}`;
  else sub = `已停止 · 看到 ${fmtPos(play.pos)}${play.channel ? ` · ${play.channel}` : ""}`;

  const onMainPlay = (): void => {
    if (resolving) return;
    if (stopped) {
      void actions.replay();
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

  const playLabel = resolving ? "正在连接" : playing ? "暂停（空格）" : stopped ? "重新播放（空格）" : "继续播放（空格）";
  const playIcon = playing ? "pause" : "play";

  return (
    <footer className="nowbar" aria-label="正在播放">
      <div className="now-main">
        <button
          type="button"
          className="now"
          onClick={actions.focusPlayer}
          title={`${play.overlay ? "全屏窗口（F）" : "展开播放面"}：${play.title ?? vid}`}
          aria-label={`${play.overlay ? "全屏窗口" : "展开播放面"}：${play.title ?? "正在播放"}`}
        >
          {play.title ?? vid}
        </button>
        <button
          type="button"
          className={`now-fav${fav ? " on" : ""}`}
          onClick={() => void actions.toggleFav(vid)}
          aria-pressed={fav}
          title={fav ? "取消收藏" : "收藏"}
          aria-label={fav ? "取消收藏" : "收藏"}
        >
          <Icon name="star" size={18} />
        </button>
      </div>

      <div className="now-prog">
        <span className="prog-ico" aria-hidden="true">
          {resolving ? (
            <span className="spinner sm" />
          ) : (
            <Icon name={playing ? "play" : play.phase === "paused" ? "pause" : "film"} size={14} />
          )}
        </span>
        <span className="prog-text">{sub}</span>
      </div>

      <div className="controls">
        <button
          type="button"
          className="ctl ctl-sq primary"
          onClick={onMainPlay}
          disabled={resolving}
          title={playLabel}
          aria-label={playLabel}
          aria-busy={resolving}
        >
          {resolving ? <span className="spinner sm" /> : <Icon name={playIcon} size={14} />}
        </button>
        <button
          type="button"
          className={`ctl${tube.autoplay_next ? " on" : ""}`}
          aria-pressed={tube.autoplay_next}
          onClick={onAutoNext}
          title="播完自动播下一条（点此快速开关）"
          aria-label={`播完自动下一条：${tube.autoplay_next ? "开" : "关"}`}
        >
          <Icon name="list" size={14} />
          <span className="ctl-label">连播</span>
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
            <Icon name={shownVol > 0 ? "volume" : "volumeX"} size={16} />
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
        <button
          type="button"
          className="ctl ctl-sq"
          onClick={() => void actions.toggleFullscreen()}
          title={ui.fullscreen ? "退出全屏窗口（F）" : "全屏窗口（F）"}
          aria-label={ui.fullscreen ? "退出全屏窗口" : "全屏窗口"}
          aria-pressed={ui.fullscreen}
        >
          <Icon name={ui.fullscreen ? "shrink" : "fullscreen"} size={14} />
        </button>
      </div>
    </footer>
  );
}
