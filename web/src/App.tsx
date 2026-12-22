// App：P01 五区壳 —— vrail 64（≥961）/ 0（≤960）· rail 300（≤960 为 236）· topbar 52 · stage 弹性
// （+ 覆盖态 / ErrorPanel / 评论抽屉）· nowbar 60
// 全局快捷键（展示表 = components/shortcuts.ts 的 SHORTCUT_GROUPS，两边必须一致）：
//   ⌘K 搜索面板 · ⌘F 过滤订阅源 · ⌘⇧V 粘贴播放 · ⌘, 设置(开关) · Esc 关闭/返回 · ? 快捷键浮层
//   裸键（输入框/可编辑元素聚焦时不触发）：Space 播放暂停 · ←/→ ∓10s · F 全屏 · M 静音 · R 刷新当前视图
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
import { ShortcutsOverlay } from "./components/ShortcutsOverlay";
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
  const settingsOpen = ui.settingsTab !== null;

  /* ── 全局键盘 ── */
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      const mod = e.metaKey || e.ctrlKey;
      const key = e.key.toLowerCase();

      // ⌘K：搜索面板（对话框 / 设置打开时不抢）
      if (mod && !e.altKey && !e.shiftKey && key === "k") {
        if (hasDialog || settingsOpen) return;
        e.preventDefault();
        if (!e.repeat) actions.togglePalette();
        return;
      }
      // ⌘⇧V：粘贴播放
      if (mod && e.shiftKey && !e.altKey && key === "v") {
        if (hasDialog || settingsOpen) return;
        e.preventDefault();
        void actions.playFromClipboard();
        return;
      }
      // ⌘F / Ctrl+F：聚焦侧栏过滤框（压掉浏览器自带「页内查找」）
      if (mod && !e.altKey && !e.shiftKey && key === "f") {
        e.preventDefault();
        if (!e.repeat) actions.focusRailSearch();
        return;
      }
      // ⌘, / Ctrl+,：设置开关（基准 ⌘, 进设置；再按一次回播放）
      if (mod && !e.altKey && !e.shiftKey && e.key === ",") {
        if (hasDialog) return;
        e.preventDefault();
        if (e.repeat) return;
        if (settingsOpen) actions.closeDrawer("settings");
        else actions.openSettings("appearance");
        return;
      }
      // Esc：按 store 的优先级逐层关闭（DRAWER_IDS → ? 浮层 → 覆盖态 → 错误；输入框里也生效）
      if (e.key === "Escape") {
        actions.escape();
        return;
      }
      if (mod || e.altKey || e.ctrlKey) return;
      if (isTypingTarget(e.target)) return;

      // ?：快捷键浮层开关（Shift+/；其它浮层开着时不抢）
      if (e.key === "?") {
        if (hasDialog || ui.paletteOpen || ui.addOpen || settingsOpen) return;
        e.preventDefault();
        if (e.repeat) return;
        if (ui.shortcutsOpen) actions.closeShortcuts();
        else actions.openShortcuts();
        return;
      }

      // 弹层打开时只响应 Esc / ⌘K / ?（关闭）
      if (hasDialog || hasMenu || ui.paletteOpen || ui.addOpen || settingsOpen || ui.shortcutsOpen) return;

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
      // M：静音 / 取消静音
      if (key === "m") {
        e.preventDefault();
        if (!e.repeat) actions.toggleMute();
        return;
      }
      // R：刷新当前视图（频道/播放列表 → 当前源；全部更新 → 全部；历史/收藏 → 重载）
      if (key === "r") {
        e.preventDefault();
        if (!e.repeat) void actions.refreshCurrent();
        return;
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [actions, hasDialog, hasMenu, settingsOpen, ui.paletteOpen, ui.addOpen, ui.shortcutsOpen]);

  const hasPlay = !!play.vid && play.phase !== "idle" && play.phase !== "error";
  const showNowbar = hasPlay;
  const showOverlay = hasPlay && play.overlay;
  const showError = play.phase === "error" && !!play.error && !play.overlay;

  // 原生壳透明洞：播放覆盖态给 <body> 挂 po-on（CSS 让出 body 洗色 → .screen 露出垫在
  // webview 下面的视频视图；列表态摘掉，body 照旧不透明、桌面不会透出来）。
  useEffect(() => {
    document.body.classList.toggle("po-on", showOverlay);
    return () => {
      document.body.classList.remove("po-on");
    };
  }, [showOverlay]);

  // 全屏（覆盖态 + 窗口全屏）：藏三区壳（双轨 / 顶栏 / 底栏），画面铺满整窗 —— 基准 body.fs-mode
  useEffect(() => {
    const on = showOverlay && ui.fullscreen;
    document.body.classList.toggle("fs-on", on);
    return () => {
      document.body.classList.remove("fs-on");
    };
  }, [showOverlay, ui.fullscreen]);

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
          {/* 契约 §4：弹层常驻挂载、开合只翻 hidden（CommentDrawer 内部读 open → hidden） */}
          <CommentDrawer key={play.vid ?? ""} vid={play.vid ?? ""} open={ui.commentOpen && showOverlay} />
        </div>
        {showNowbar && <Nowbar />}
      </div>

      {/* 契约 §4：搜索面板 / 添加源 / 设置 三壳常驻挂载（组件内部读 state 并 hidden={!open}），不按 open 条件挂载 */}
      <SearchPalette />
      <AddSourceDialog />
      <SettingsSheet />
      <OverlayHost />
      <ShortcutsOverlay />
      <ToastLayer />
    </div>
  );
}
