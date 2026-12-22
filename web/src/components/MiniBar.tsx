// MiniBar：观看页收起后仍在小窗里播（play.overlay === false 且未停/未错）——底部浮动胶囊
// 点击左侧文字/缩略图 → 回到观看页（focusPlayer：未覆盖态展开覆盖态）；播放键 → 暂停/继续。
import { Icon } from "./Icon";
import { useStore } from "../store/store";
import { Thumb } from "./FeedGrid";

export function MiniBar() {
  const { state, actions } = useStore();
  const p = state.play;
  const d = state.watch.detail && state.watch.detail.vid === p.vid ? state.watch.detail : null;
  if (!p.vid || p.overlay || p.phase === "idle" || p.phase === "error") return null;
  const playing = p.phase === "playing";
  const title = d?.title || p.title || p.vid;
  const channel = d?.channel || p.channel || "";
  return (
    <div className="minibar" role="region" aria-label="迷你播放条">
      <button type="button" className="mb-open" onClick={() => actions.focusPlayer()} title="回到观看页">
        <span className="mb-thumb">
          <Thumb vid={p.vid} dur={p.durHint || d?.duration || 0} />
        </span>
        <span className="mb-txt">
          <span className="mb-t">{title}</span>
          <span className="mb-c">{channel}</span>
        </span>
      </button>
      <button
        type="button"
        className="iconbtn mb-play"
        onClick={() => void actions.togglePause()}
        aria-label={playing ? "暂停" : "继续播放"}
        title={playing ? "暂停（空格）" : "继续播放（空格）"}
      >
        <Icon name={playing ? "pause" : "play"} size={18} />
      </button>
    </div>
  );
}
