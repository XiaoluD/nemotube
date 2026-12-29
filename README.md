# NemoTube

macOS / Windows 上的多平台视频客户端（YouTube · 哔哩哔哩 · 抖音）：Tauri 2 + React + Rust + libmpv + yt-dlp。
D-19 的全套能力（账号域 TV OAuth / InnerTube、直连取流 SABR、评论只读）由**进程内 Rust 引擎模块**提供（D-21：Rust 重写，**无 sidecar、无 Go**）。

## 下载（GitHub Releases）

到 [Releases](https://github.com/XiaoluD/nemotube/releases) 取对应平台的包：

| 平台 | 文件 | 说明 |
|---|---|---|
| macOS（Apple Silicon） | `NemoTube-<版本>-macos-arm64.zip` | 解压得 `NemoTube.app`，拖进「应用程序」。ad-hoc 签名，首次打开需右键 → 打开（或 `xattr -dr com.apple.quarantine NemoTube.app`） |
| Windows（x64） | `NemoTube-<版本>-win-x64-setup.exe` | NSIS 安装包（自带 libmpv-2.dll + yt-dlp.exe；WebView2 缺失时联网装） |
| Windows（x64）便携版 | `NemoTube-<版本>-win-x64-portable.zip` | 解压即用（`NemoTube.exe` 与两个依赖同目录） |

**Windows 版现状（第一版，能用但未在真机全量手检）**：界面与三平台内容 / 搜索 / 订阅 / 账号等走同一套前后端；视频画面由 libmpv 在**独立窗口**播放（Windows 尚未做嵌入渲染，macOS 才是内嵌）；YouTube 登录凭据用 DPAPI（当前用户）加密存在 `%APPDATA%\top.wusi321.nemotube\`；系统代理读注册表 Internet Settings（设置里手填的 `tube.proxy` 优先）。数据目录：`%APPDATA%\top.wusi321.nemotube\`。构建由 `.github/workflows/windows-release.yml` 在 `windows-latest` 上完成（`win-deps/` 里的 libmpv / yt-dlp 由 CI 现取，不进仓库）。

> **状态（2026-12-22 15:0x）**：**M1 完成 + 专家团评审—修复闭环（`DECISIONS.md` §13）**。内部 M1 质量门 **GO（P0=0 / P1=0）**，对外发布仍 No-Go（剩余为范围项：账号/评论占位、mpv 独立窗口、无缩略图）。
> 代码：`src-tauri/`（Tauri 2 壳 + 61 命令 + 内核事件桥 + `log.rs` 文件日志）· `crates/nemo-kernel`（契约层 + 真实 libmpv 实例 `mpv.rs`，事件带 load epoch）· `web/`（P01 五区壳，React 19 + TS + Vite，无 UI 库；`tokens-local.css` 覆盖上游 tokens）。
> `scripts/verify.sh` 五步全绿：内核 14（5+9）· G3 闸门绿 · IPC 闸门绿 · 后端 72 · 前端 tsc + `npm test` 7 + vite build —— 共 **93** 个测试。
> 打包：`npm run build:app` → `NemoTube.app` 68.92 MiB / `Contents/Frameworks` 50 dylib / ad-hoc 已封印 / 冒烟 `[mpv] kernel ready` + `probe mpv=true`；`logs/app.log` 在终端与 `open -n -a` 下都落盘（`DECISIONS.md` §13.1–13.3）。
> 评审原文：`docs/reviews/{qa-m1,qa-m1-regression,devops-m1,design-m1,architect-m1,pm-m15}.md`；`docs/ADR-001-m1-contract-notes.md`；`docs/DESIGN.md`。
> **M1 未做 / 待拍板**：mpv 嵌入 Stage（M1.5，先过 R3 0.5d spike、W1 点击联调=0 号任务）· 缩略图/图标/账号/评论（M1.5/M2.5/M3.5/M3.6）· GPL 许可（发 alpha 前必须定）· dmg 未验 · 真点播无人手联调（QA 自动化真机链 11/11 通过）· 见 `DECISIONS.md` §13.4。
> **当前版本（2026-12-23）**：IPC **v1.7（61 命令）**，在 YouTube 全功能之外接入**哔哩哔哩 / 抖音匿名内容**（域 K：`DECISIONS.md` §21 · `docs/IPC.md` §2 K）。**平台是顶层维度**（`DECISIONS.md` §22）：左侧 Dock 顶部有 **YouTube / B站 / 抖音 切换卡**（`role=tab`，记在 `localStorage`），三平台各自独立用户体系——首页 / 搜索（三份独立搜索切片）/ 订阅 / 历史 / 收藏 / 稍后看 / 账号面板 全部按当前平台分派、互不串数据；YouTube 走账号体系，B站 / 抖音 匿名（订阅为独立提示页、稍后看由本机 `core/locallib.ts` 按平台存、历史 / 收藏按 `bili:` / `dy:` 前缀隔离，`yt_history_clear{scope}` 按平台清）。契约与现状以 `docs/IPC.md`、`DECISIONS.md` §21–§22 为准（下文 M1 段落保留为历史记录）。

## 快速运行（开发形态）

```bash
export PATH="/opt/homebrew/bin:$HOME/.cargo/bin:$PATH"   # 本机 cargo / gh 不在默认 PATH
cd nemotube
bash scripts/dev-mpv.sh          # 1) 把小丑鱼 app 内嵌的 libmpv(50 dylib) 同步到 target/Frameworks/（只需一次）
npm install && (cd web && npm install)
npm run tauri dev                # 2) 起 vite(:1420) + cargo run 打开 NemoTube 窗口
# 无视频窗口的冒烟：NEMO_MPV_VO=null npm run tauri dev
# 纯浏览器预览（自动走 web/src/core/mock.ts，不连后端）：npm run dev → http://localhost:1420

# 出可独立运行的 .app（带 50 个 libmpv dylib + 自检 + 冒烟；依赖本机有 /Applications/小丑鱼.app 作 libmpv 来源）
npm run build:app                # = bash scripts/bundle-app.sh；产物 target/release/bundle/macos/NemoTube.app（约 69MB）
# NEMO_BUNDLE_SMOKE=1 npm run build:app 可加跑无头冒烟；NEMO_BUNDLE_TARGETS=dmg 出 dmg（沙箱里 hdiutil 会失败，需干净终端）
# 运行日志：~/Library/Application Support/top.wusi321.nemotube/logs/app.log（同时写 stderr）
```

## 目录

```
nemotube/
├─ DECISIONS.md                   # 决策台账（D-01…D-21）+ §12 M1 实施记录 + §13 评审—修复闭环（13.2 实现口径 / 13.3 验收数字 / 13.4 待拍板）
├─ Cargo.toml                     # workspace（members: crates/nemo-kernel、src-tauri；nemo-yt 于 M2.5 加入）
├─ package.json                   # 根：仅 @tauri-apps/cli（scripts: dev / build / tauri / build:app）
├─ crates/nemo-kernel/            # 播放内核 crate（契约 1.0 / r2）
│   ├─ src/contract.rs            # 10 op · 8 事件 · 4 码 · 白名单 · limits（与 docs/kernel-contract.json 双向对齐）
│   ├─ src/spec.rs                # MediaSpec / PlayerConfig / 白名单校验 / 代理红线自检
│   ├─ src/events.rs              # KernelError · KernelEvent（桥事件名 + 载荷）+ 内部 TaggedEvent{epoch,event}（事件带 load 身份）
│   ├─ src/detail.rs              # detail 取样：环形缓冲 / 脱敏 / 300 char 截尾（KERNEL-CONTRACT §6.1）
│   ├─ src/ffi.rs                 # libmpv dlopen 探测（NEMO_LIBMPV_PATH → app 内 ../Frameworks → D-20 四级）
│   ├─ src/mpv.rs                 # MpvPlayer：真实 libmpv 实例（play/stop/pause/seek/volume/set_option/media/geometry/pip + 事件循环按 epoch+entry_id 判归属 + 看门狗 + is_alive）
│   ├─ examples/mpv_smoke.rs      # 内核层冒烟（本地 mp4 / YouTube ytdl 两路实测）· ids_probe.rs 诊断 example
│   └─ tests/contract.rs          # 9 项契约单测（另有 5 项 mpv 单测在 src/mpv.rs）
├─ src-tauri/                     # Tauri 2 壳（22 文件 ≈7k 行）
│   ├─ tauri.conf.json            # productName NemoTube · identifier top.wusi321.nemotube · devUrl :1420 · frontendDist ../web/dist
│   ├─ capabilities/default.json  # core:default + window 全屏两权限 + core:window:allow-start-dragging
│   └─ src/
│       ├─ lib.rs                 # setup → AppState::init → manage → generate_handler![61]
│       ├─ commands.rs            # 61 条 yt_* 命令（IPC v1.7；rename_all="snake_case"，统一 {ok,value}|{ok:false,error} 信封，永不 panic）
│       ├─ bridge.rs              # 8 个 kernel:* → 7 个 yt-* 域事件（pump 持 Weak<Core>、按 epoch 过滤、catch_unwind）；dispatch_op 10 op
│       ├─ state.rs / store.rs    # Core·Session·AppState（kernel 死了可重建）；4 个 JSON 原子写 + 损坏挪 .corrupt
│       ├─ log.rs                 # logline! = stderr + <data_root>/logs/app.log（UTC 时间戳、脱敏、5MB 轮转）
│       ├─ error.rs / model.rs    # 12 码封闭集合 + sanitize_detail；#[serde(flatten)] extra 保留未知字段
│       └─ domain/                # probe settings library player history favorites search enhance account comments url ytdlp
├─ web/                           # 前端 P01 五区壳（38 文件 ≈9.0k 行；deps 仅 react/react-dom/@tauri-apps/api）
│   ├─ src/core/                  # ipc.ts(37 封装) events.ts errors.ts types.ts format.ts mock.ts
│   ├─ src/store/                 # state.ts selectors.ts store.tsx playGuards.ts（纯函数守卫，可单测）
│   ├─ src/components/            # Vrail Rail Topbar Stage VideoRow VideoCard Nowbar PlayerOverlay ErrorPanel
│   │                             # CommentDrawer SearchPalette AddSourceDialog SettingsSheet SettingsAdvanced Dialogs Toast Icon
│   ├─ src/styles/                # tokens.css（上游原样 vendor）+ tokens-local.css（本地覆盖：danger #c5221f / z / radius / --drawer-inset）+ app.css + panels.css + panels2.css
│   └─ test/                      # run.mjs（esbuild bundle + node --test）+ playState.test.mjs（7 例；npm test）
├─ scripts/
│   ├─ dev-mpv.sh                 # 开发形态 libmpv：同步 target/Frameworks + 软链 target/debug/Frameworks（NEMO_MPV_SRC 可换源）
│   ├─ bundle-app.sh              # 出 .app：Frameworks 自检 → tauri build → dylib/codesign 自检（+NEMO_BUNDLE_SMOKE=1 冒烟）
│   └─ verify.sh                  # 一键验收：内核单测 → G3 → IPC 闸门 → 后端单测 → 前端 tsc + npm test + build（全判真实退出码）
├─ tools/test/
│   ├─ kernel-contract.test.js    # G3 四方比对（现为绿）
│   └─ ipc-contract.test.js       # IPC 契约闸门 + ⑦.1–⑦.5 加固（入参键名 / 载荷键名 / 错误码映射 / 信封 / emit）
├─ docs/                          # IPC v1.2 · KERNEL-CONTRACT r2 · DATA-MODEL v1.2 · ENGINE v2 · ADR-001 · DESIGN.md · P01-COMMENTS · SPIKE · fixtures/
│   └─ reviews/                   # qa-m1 · qa-m1-regression · devops-m1 · design-m1 · architect-m1 · pm-m15（评审原文）
├─ spikes/libmpv-probe/probe.c    # 借小丑鱼 libmpv 测首帧的探针
├─ LICENSE (Apache-2.0) · NOTICE · README.md
```

## 本地命令

```bash
export PATH="/opt/homebrew/bin:$HOME/.cargo/bin:$PATH"
bash scripts/verify.sh                    # 全量验收（内核 14 · 两闸门 · 后端 72 · tsc + npm test 7 + build）
cargo test --offline -p nemo-kernel       # 5 + 9 passed
cargo test --offline -p nemotube --lib    # 72 passed
node tools/test/kernel-contract.test.js   # G3 + ⑤.1–⑤.3
node tools/test/ipc-contract.test.js      # IPC 闸门 + ⑦.1–⑦.5
(cd web && npx tsc --noEmit && npm test && npm run build)   # 7 pass
npm run build:app                         # 出 .app（约 69MB，含 50 dylib）
```

## 三阶段路线（不改）

| 阶段 | 内容 |
|---|---|
| A（现在） | 独立仓 `XiaoluD/nemotube`，bundle `top.wusi321.nemotube`，小丑鱼一行不改 |
| B（2027-02 上旬） | 小丑鱼 mpv 模块换 `nemo-kernel` 依赖，跑 181 项闸门 |
| C（Nemo 3.0） | 单壳挂域：`top.wusi321.nemo/tube/`（单进程，无 sidecar） |

## 依赖约束（D-21 硬约束，详见 `docs/ENGINE.md` §7）

- 播放内核：`libloading` + `serde` + `serde_json`（lock 15 包）
- 直连引擎（M2.5 起）：新增仅 `reqwest`（系统 TLS）+ `rquickjs`（解 `n`）；`tokio` / `serde` 已随 Tauri / 内核在树内
- 前端：`react` / `react-dom` / `@tauri-apps/api`（+ vite/typescript 工具链）；不引 UI 库 / 状态库 / CSS 框架
- 明确不引入：Go 工具链 / Go 模块、`keyring`（走 `security` CLI）、web 框架、数据库、`openssl` / `ring`

## 下一步

1. **M1.5**（范围见 `docs/reviews/pm-m15.md`；先过 R3 0.5d spike，**W1 点击级联调 = 0 号任务**）：mpv 嵌入 Stage（`mpv_render_context` / `vo=libmpv`，KERNEL-CONTRACT 零改动）· `geometry/pip` · 真 Dock 图标 · 封面缩略图 · 空库首启引导；三条待拍板见 `DECISIONS.md` §13.4
2. **M2.5**：`crates/nemo-yt` 第一步 = auth（device flow + refresh）+ account 读写 + comments；`rquickjs` 跑 `base.js` 解 `n` 的 1h 门槛
3. **M3.5**：`resolve`（Watch → 解 `n` → SABR → loopback HLS）· **M3.6**：评论抽屉接入
