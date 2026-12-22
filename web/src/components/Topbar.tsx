// Topbar（52px）：视图标题 + 未读计数 · 搜索胶囊（⌘K）· 播放链接（读剪贴板 → yt_play_from_clipboard）
import { useMemo } from "react";
import { Icon } from "./Icon";
import { useStore } from "../store/store";
import { selectRail, selectViewMeta } from "../store/selectors";

export function Topbar() {
  const { state, actions } = useStore();
  const rail = useMemo(
    () => selectRail({ catalog: state.catalog, knownSources: state.knownSources, playlistTotals: state.playlistTotals }),
    [state.catalog, state.knownSources, state.playlistTotals],
  );
  const meta = selectViewMeta(state, rail);

  return (
    <header className="topbar">
      <h2 className="topbar-title">{meta.title}</h2>
      <span className="topbar-meta">{meta.meta}</span>
      {/* E（design-m1 风险 2）：顶栏空白块声明为 Tauri 拖拽区 —— 需 src-tauri/capabilities/default.json 含 core:window:allow-start-dragging */}
      <div className="grow" data-tauri-drag-region />

      <button
        type="button"
        className="search-pill"
        onClick={actions.openPalette}
        aria-label="搜索 YouTube，或粘贴链接直接播（⌘K）"
        title="搜索 YouTube，或粘贴链接直接播（⌘K）"
      >
        <Icon name="search" size={16} />
        <span className="search-ph">搜索 YouTube，或粘贴链接直接播</span>
        <span className="kbd">⌘K</span>
      </button>

      <button
        type="button"
        className="btn btn-brand"
        onClick={() => void actions.playFromClipboard()}
        title="读取剪贴板里的 YouTube 链接并播放（⌘⇧V）"
        aria-label="播放剪贴板里的链接"
      >
        <Icon name="play" size={14} />
        播放链接
      </button>
    </header>
  );
}
