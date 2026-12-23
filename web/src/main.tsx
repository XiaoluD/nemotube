import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./styles/tokens.css"; // 生成物（小丑鱼 theme.css token 区，勿手改；tools/design/sync-tokens.mjs）
import "./styles/tokens-ext.css"; // NemoTube 自有扩展（手写）
import "./styles/app.css";
import "./styles/content.css"; /* MyDouyin 式内容客户端（Dock / 顶栏 / 网格 / 观看页 / HUD） */
import "./styles/panels.css";
import "./styles/panels2.css";
import "./styles/shell.css"; // 四栏壳（§26：左轨 64 / 清单列 220–460 / 中栏头 / 右栏小助手）
import { StoreProvider } from "./store/store";
import { App } from "./App";
import { IS_TAURI } from "./core/ipc";

// 原生壳标记（对齐小丑鱼 index.html 的 native 探针）：窗口 transparent + webview 透明，
// 视频视图垫在网页下面；样式层据此把播放覆盖态的 .screen 挖成透明洞（见 panels.css / app.css）。
// 越早越好：在首帧渲染前打上，避免列表态先闪一下透明底。
if (IS_TAURI) document.documentElement.classList.add("native");

const host = document.getElementById("root");
if (!host) throw new Error("找不到 #root 挂载点");

createRoot(host).render(
  <StrictMode>
    <StoreProvider>
      <App />
    </StoreProvider>
  </StrictMode>,
);
