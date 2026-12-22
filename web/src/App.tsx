// App：P01 五区壳 —— vrail 64 · rail 300 · topbar 52 · stage 弹性（+ 覆盖态 / ErrorPanel / 评论抽屉）· nowbar 60
// 全局快捷键：⌘K 搜索 · Esc 关闭 / 退出覆盖态 · Space 播放暂停 · ←/→ ±10s · F 全屏 · ⌘⇧V 粘贴播放
import { useEffect } from "react";
import { useStore } from "./store/store";
import { Vrail } from "./components/Vrail";
import { Rail } from "./components/Rail";
import { Topbar } from "./components/Topbar";
import { Stage } from "./components/Stage";
import { Nowbar } from "./components/Nowbar";
import { PlayerOverlay } from "./components/PlayerOverlay";
import { ErrorPanel } from "./components/ErrorPanel";
import { CommentDrawer } from "./components/CommentDrawer";
import { SettingsSheet } from "./components/SettingsSheet";
import { SearchPalette } from "./components/SearchPalette";
import { AddSourceDialog } from "./components/AddSourceDialog";
import { OverlayHost } from "./components/Dialogs";
import { ToastLayer } from "./components/Toast";

function isTypingTarget(t: EventTarget | null): boolean {
  if (!(t instanceof HTMLElement)) return false;
  const tag = t.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || t.isContentEditable;
}

function isInteractiveTarget(t: EventTarget | null): boolean {
  if (!(t instanceof HTMLElement)) return false;
  return !!t.closest("button, a, [role='button'], [role='switch'], [role='slider'], [role='tab'], [role='option'], summary");
}

export function App() {
  const { state, actions } = useStore();
  const { play, ui } = state;
  const hasDialog = !!state.dialog;
  const hasMenu = !!state.menu;

  /* ── 全局键盘 ── */
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      const mod = e.metaKey || e.ctrlKey;
      const key = e.key.toLowerCase();

      // ⌘K：搜索面板（对话框 / 设置打开时不抢）
      if (mod && !e.altKey && key === "k") {
        if (hasDialog || ui.settingsTab) return;
        e.preventDefault();
        if (!e.repeat) actions.togglePalette();
        return;
      }
      // ⌘⇧V：粘贴播放
      if (mod && e.shiftKey && !e.altKey && key === "v") {
        if (hasDialog || ui.settingsTab) return;
        e.preventDefault();
        void actions.playFromClipboard();
        return;
      }
      // Esc：按 store 的优先级逐层关闭（输入框里也生效）
      if (e.key === "Escape") {
        actions.escape();
        return;
      }
      if (mod || e.altKey || e.ctrlKey) return;
      if (isTypingTarget(e.target)) return;
      // 弹层打开时只响应 Esc / ⌘K
      if (hasDialog || hasMenu || ui.paletteOpen || ui.addOpen || ui.settingsTab) return;

      // Space：播放 / 暂停（焦点在按钮 / 视频行上时交给它自己处理，避免双触发）
      if (e.key === " " || e.code === "Space") {
        if (isInteractiveTarget(e.target)) return;
        if (actions.handleSpace()) e.preventDefault();
        return;
      }
      // ← / →：∓10 秒
      if (e.key === "ArrowLeft") {
        if (actions.seekByKey(-10)) e.preventDefault();
        return;
      }
      if (e.key === "ArrowRight") {
        if (actions.seekByKey(10)) e.preventDefault();
        return;
      }
      // F：全屏
      if (key === "f") {
        e.preventDefault();
        if (!e.repeat) void actions.toggleFullscreen();
        return;
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [actions, hasDialog, hasMenu, ui.paletteOpen, ui.addOpen, ui.settingsTab]);

  const hasPlay = !!play.vid && play.phase !== "idle" && play.phase !== "error";
  const showNowbar = hasPlay;
  const showOverlay = hasPlay && play.overlay;
  const showError = play.phase === "error" && !!play.error && !play.overlay;

  return (
    <div className="app">
      <Vrail />
      <Rail />
      <div className="main">
        <Topbar />
        <div className="stage-wrap">
          {/* Stage 始终挂载：覆盖态 / 错误面板 / 评论抽屉都只是盖在它上面 → 返回列表时滚动位置保留 */}
          <Stage />
          {showError && <ErrorPanel />}
          {showOverlay && <PlayerOverlay />}
          {hasPlay && <CommentDrawer key={play.vid ?? ""} vid={play.vid ?? ""} open={ui.commentOpen && showOverlay} />}
        </div>
        {showNowbar && <Nowbar />}
      </div>

      {ui.paletteOpen && <SearchPalette />}
      {ui.addOpen && <AddSourceDialog />}
      {ui.settingsTab && <SettingsSheet />}
      <OverlayHost />
      <ToastLayer />
    </div>
  );
}
