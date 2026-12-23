// App：四栏壳（§26）—— 左轨 64（Rail4）+ 第二栏清单 220–460 可拖（ListCol）+ 中栏（Mhead4 + 内容页 / 观看页）
//   + 右栏小助手 280 / 收起 44（Assistant）；观看覆盖态（play.overlay）保留左轨与第二栏清单，仅右栏让位，
//   观看页只铺满中栏（§28：不遮盖第二栏）
//   + 评论抽屉（真 InnerTube 评论）+ 错误面板 + 迷你播放条 + 各类弹层
// 全局快捷键（展示表 = components/shortcuts.ts 的 SHORTCUT_GROUPS，两边必须一致）：
//   ⌘K 搜索面板 · ⌘F 回首页聚焦首页搜索框 · ⌘⇧V 粘贴播放 · ⌘, 设置(开关) · Esc 关闭/返回 · ? 快捷键浮层
//   裸键（输入框/可编辑元素聚焦时不触发）：Space 播放暂停 · ←/→ ∓10s · F 全屏 · M 静音 · R 刷新当前页
import { useEffect, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from "react";
import { useStore } from "./store/store";
import { Rail4 } from "./components/Rail4";
import { ListCol } from "./components/ListCol";
import { Mhead4 } from "./components/Mhead4";
import { Assistant } from "./components/Assistant";
import { HomePage, SearchPage, ChannelPage } from "./components/ContentPages";
import { DyLikesPage, DownloadsPage, PlaylistPage } from "./components/ExtraPages";
import { ListPage } from "./components/ListPage";
import { WatchPage } from "./components/WatchPage";
import { MiniBar } from "./components/MiniBar";
import { ErrorPanel } from "./components/ErrorPanel";
import { CommentDrawer } from "./components/CommentDrawer";
import { SettingsSheet } from "./components/SettingsSheet";
import { SearchPalette } from "./components/SearchPalette";
import { AddSourceDialog } from "./components/AddSourceDialog";
import { ShortcutsOverlay } from "./components/ShortcutsOverlay";
import { OverlayHost } from "./components/Dialogs";
import { ToastLayer } from "./components/Toast";

/* 第二栏清单列宽（§26 拍板：与小丑鱼同口径 220–460，默认 300；双击复位 300，拖动柄上 ←/→ ±10） */
const LCOL_MIN = 220;
const LCOL_MAX = 460;
const LCOL_DEF = 300;
const clampLcol = (w: number): number => Math.max(LCOL_MIN, Math.min(LCOL_MAX, Math.round(w)));

/* 右栏小助手列宽（需求 3：宽度与动作和第二栏同规则 220–460，默认 300；双击复位，拖动/键盘 ±10） */
const RCOL_MIN = 220;
const RCOL_MAX = 460;
const RCOL_DEF = 300;
const clampRcol = (w: number): number => Math.max(RCOL_MIN, Math.min(RCOL_MAX, Math.round(w)));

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

  /* 第二栏 / 右栏列宽：指针拖动（window move/up）/ 双击复位 / 键盘 ±10（两栏同规则，方向按各自拖动柄镜像） */
  const [lcolW, setLcolW] = useState(LCOL_DEF);
  const [rcolW, setRcolW] = useState(RCOL_DEF);
  const dragRef = useRef<{ x: number; w: number } | null>(null);
  const rdragRef = useRef<{ x: number; w: number } | null>(null);
  const onResizeStart = (e: ReactPointerEvent<HTMLElement>): void => {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    e.preventDefault();
    dragRef.current = { x: e.clientX, w: lcolW };
    document.body.classList.add("col-resizing");
  };
  const onRcolResizeStart = (e: ReactPointerEvent<HTMLElement>): void => {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    e.preventDefault();
    rdragRef.current = { x: e.clientX, w: rcolW };
    document.body.classList.add("col-resizing");
  };
  useEffect(() => {
    const onMove = (e: PointerEvent): void => {
      if (dragRef.current) setLcolW(clampLcol(dragRef.current.w + (e.clientX - dragRef.current.x)));
      if (rdragRef.current) setRcolW(clampRcol(rdragRef.current.w - (e.clientX - rdragRef.current.x)));
    };
    const onUp = (): void => {
      if (dragRef.current) dragRef.current = null;
      if (rdragRef.current) rdragRef.current = null;
      document.body.classList.remove("col-resizing");
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      document.body.classList.remove("col-resizing");
    };
  }, []);
  const onLcolReset = (): void => setLcolW(LCOL_DEF);
  const onLcolBy = (d: number): void => setLcolW((w) => clampLcol(w + d));
  const onRcolReset = (): void => setRcolW(RCOL_DEF);
  const onRcolBy = (d: number): void => setRcolW((w) => clampRcol(w + d));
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
      // ⌘F / Ctrl+F：回首页并聚焦首页搜索框（压掉浏览器自带「页内查找」）
      if (mod && !e.altKey && !e.shiftKey && key === "f") {
        e.preventDefault();
        if (!e.repeat) actions.openSearch();
        return;
      }
      // ⌘, / Ctrl+,：设置开关
      if (mod && !e.altKey && !e.shiftKey && e.key === ",") {
        if (hasDialog) return;
        e.preventDefault();
        if (e.repeat) return;
        if (settingsOpen) actions.closeDrawer("settings");
        else actions.openSettings("appearance");
        return;
      }
      // Esc：按 store 的优先级逐层关闭（DRAWER_IDS → ? 浮层 → 覆盖态 → 页面返回 → 错误；输入框里也生效）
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

      // 弹层打开时只响应 Esc / ⌘K / ?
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
      // R：刷新当前页（首页 → 当前平台首页重载；列表 → 订阅源/历史收藏/稍后看；搜索 → 按当前平台关键词重搜）
      if (key === "r") {
        e.preventDefault();
        if (e.repeat) return;
        if (ui.page === "home") actions.refreshHome();
        else if (ui.page === "search" && state.searches[ui.platform].q) void actions.runSearch(state.searches[ui.platform].q);
        else if (ui.page === "ytchannel" && state.ytchannel.cid) actions.openChannel(state.ytchannel.cid);
        else void actions.refreshCurrent();
        return;
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [actions, hasDialog, hasMenu, settingsOpen, ui.paletteOpen, ui.addOpen, ui.shortcutsOpen, ui.page, ui.platform, state.searches, state.ytchannel.cid]);

  const hasPlay = !!play.vid && play.phase !== "idle" && play.phase !== "error";
  const showOverlay = hasPlay && play.overlay;
  const showError = play.phase === "error" && !!play.error && !play.overlay;

  // 原生壳透明洞：观看页给 <body> 挂 po-on（CSS 让出 body 洗色 → .screen 露出垫在 webview 下的视频视图）
  useEffect(() => {
    document.body.classList.toggle("po-on", showOverlay);
    return () => {
      document.body.classList.remove("po-on");
    };
  }, [showOverlay]);

  // 全屏（观看页 + 窗口全屏）：藏壳层（Dock / 顶栏），画面铺满整窗
  useEffect(() => {
    const on = showOverlay && ui.fullscreen;
    document.body.classList.toggle("fs-on", on);
    return () => {
      document.body.classList.remove("fs-on");
    };
  }, [showOverlay, ui.fullscreen]);

  return (
    <div
      className={"app shell4" + (showOverlay ? " w-on" : "")}
      style={{ "--lcol-w": `${lcolW}px`, "--rbar-w": `${rcolW}px` } as CSSProperties}
    >
      <Rail4 />
      <ListCol
        width={lcolW}
        min={LCOL_MIN}
        max={LCOL_MAX}
        onResizeStart={onResizeStart}
        onReset={onLcolReset}
        onResizeBy={onLcolBy}
      />
      <div className="main4">
        <Mhead4 />
        <div className="stage-wrap">
          {/* 内容页常驻挂载：观看页只盖在它上面 → 返回时滚动位置保留 */}
          <div className="page" hidden={showError}>
            {ui.page === "home" ? (
              <HomePage />
            ) : ui.page === "search" ? (
              <SearchPage />
            ) : ui.page === "ytchannel" ? (
              <ChannelPage />
            ) : ui.page === "likes" ? (
              <DyLikesPage />
            ) : ui.page === "downloads" ? (
              <DownloadsPage />
            ) : ui.page === "playlist" ? (
              <PlaylistPage />
            ) : (
              <ListPage />
            )}
          </div>
          {showError && <ErrorPanel />}
          {showOverlay && <WatchPage />}
          {/* 契约 §4：评论抽屉常驻挂载、开合只翻 hidden（CommentDrawer 内部读 open → hidden） */}
          <CommentDrawer key={play.vid ?? ""} vid={play.vid ?? ""} open={ui.commentOpen && showOverlay} />
          {!showOverlay && <MiniBar />}
        </div>
      </div>
      <Assistant
        width={rcolW}
        min={RCOL_MIN}
        max={RCOL_MAX}
        onResizeStart={onRcolResizeStart}
        onReset={onRcolReset}
        onResizeBy={onRcolBy}
      />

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
