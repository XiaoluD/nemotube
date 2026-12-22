# NemoTube

macOS 上的 YouTube 订阅客户端：Tauri 2 + React + Rust + libmpv（app 内嵌）+ yt-dlp。
D-19 的全套能力（账号域 TV OAuth / InnerTube、直连取流 SABR、评论只读）由**进程内 Rust 引擎模块 `crates/nemo-yt`** 提供（D-21：Rust 重写，**无 sidecar、无 Go**）。

> **状态（2026-12-22 14:0x）**：**M1 完成 —— 有可运行的 app 了**。
> `src-tauri/`（Tauri 2 壳 + 37 命令 + 内核事件桥）· `crates/nemo-kernel`（契约层 + 真实 libmpv 实例 `mpv.rs`）· `web/`（P01 五区壳，React 19 + TS + Vite，无 UI 库）。
> `scripts/verify.sh` 五步全绿：内核 9 单测 · G3 闸门绿 · IPC 闸门绿 · 后端 59 单测 · 前端 tsc+build。
> 真机启动已验（`NEMO_MPV_VO=null npm run tauri dev`：libmpv 就绪、yt-dlp 探活通过、data_root 首建、无 panic）。
> **M1 未做**：mpv 窗口嵌入 Stage（M1.5，现为独立窗口）· 缩略图（渐变占位）· 账号/评论/增强层真实现（M2 / M2.5 / M3.5）· 一次人手点击的真播放联调（见 `DECISIONS.md` §12.4）。

## 快速运行（开发形态）

```bash
export PATH="/opt/homebrew/bin:$HOME/.cargo/bin:$PATH"   # 本机 cargo / gh 不在默认 PATH
cd nemotube
bash scripts/dev-mpv.sh          # 1) 把小丑鱼 app 内嵌的 libmpv(50 dylib) 同步到 target/Frameworks/（只需一次）
npm install && (cd web && npm install)
npm run tauri dev                # 2) 起 vite(:1420) + cargo run 打开 NemoTube 窗口
# 无视频窗口的冒烟：NEMO_MPV_VO=null npm run tauri dev
# 纯浏览器预览（自动走 web/src/core/mock.ts，不连后端）：npm run dev → http://localhost:1420
```

## 目录

```
nemotube/
├─ DECISIONS.md                   # 决策台账 v1.3（D-01…D-21）+ §12 M1 实施记录（§12.2 实现口径 / §12.3 验收 / §12.4 风险）
├─ Cargo.toml                     # workspace（members: crates/nemo-kernel、src-tauri；nemo-yt 于 M2.5 加入）
├─ package.json                   # 根：仅 @tauri-apps/cli（scripts: dev / build / tauri）
├─ crates/nemo-kernel/            # 播放内核 crate（契约 1.0 / r2）
│   ├─ src/contract.rs            # 10 op · 8 事件 · 4 码 · 白名单 · limits（与 docs/kernel-contract.json 双向对齐）
│   ├─ src/spec.rs                # MediaSpec / PlayerConfig / 白名单校验 / 代理红线自检
│   ├─ src/events.rs              # KernelError · KernelEvent（桥事件名 + 载荷）
│   ├─ src/detail.rs              # detail 取样：环形缓冲 / 脱敏 / 300 char 截尾（KERNEL-CONTRACT §6.1）
│   ├─ src/ffi.rs                 # libmpv dlopen 探测（NEMO_LIBMPV_PATH → app 内 ../Frameworks → D-20 四级）
│   ├─ src/mpv.rs                 # MpvPlayer：真实 libmpv 实例（play/stop/pause/seek/volume/set_option/media/geometry/pip + 事件循环 + 15s 首帧看门狗）
│   ├─ examples/mpv_smoke.rs      # 内核层冒烟（本地 mp4 / YouTube ytdl 两路实测）
│   └─ tests/contract.rs          # 9 项单测
├─ src-tauri/                     # Tauri 2 壳（21 文件 ≈6.3k 行）
│   ├─ tauri.conf.json            # productName NemoTube · identifier top.wusi321.nemotube · devUrl :1420 · frontendDist ../web/dist
│   ├─ capabilities/default.json  # core:default + window 全屏两权限
│   └─ src/
│       ├─ lib.rs                 # setup → AppState::init → manage → generate_handler![37]
│       ├─ commands.rs            # 37 条 yt_* 命令（rename_all="snake_case"，统一 {ok,value}|{ok:false,error} 信封，永不 panic）
│       ├─ bridge.rs              # 8 个 kernel:* → 7 个 yt-* 域事件；dispatch_op 10 个 op 的唯一入口
│       ├─ state.rs / store.rs    # Core·Session·AppState；4 个 JSON 原子写 + 损坏挪 .corrupt
│       ├─ error.rs / model.rs    # 12 码封闭集合 + sanitize_detail；#[serde(flatten)] extra 保留未知字段
│       └─ domain/                # probe settings library player history favorites search enhance account comments url ytdlp
├─ web/                           # 前端 P01 五区壳（38 文件 ≈9.0k 行；deps 仅 react/react-dom/@tauri-apps/api）
│   ├─ src/core/                  # ipc.ts(37 封装) events.ts errors.ts types.ts format.ts mock.ts
│   ├─ src/store/                 # state.ts selectors.ts store.tsx
│   ├─ src/components/            # Vrail Rail Topbar Stage VideoRow VideoCard Nowbar PlayerOverlay ErrorPanel
│   │                             # CommentDrawer SearchPalette AddSourceDialog SettingsSheet SettingsAdvanced Dialogs Toast Icon
│   └─ src/styles/                # tokens.css（小丑鱼设计规范）+ app.css + panels.css + panels2.css
├─ scripts/
│   ├─ dev-mpv.sh                 # 开发形态 libmpv：同步 target/Frameworks + 软链 target/debug/Frameworks
│   └─ verify.sh                  # 一键验收：内核单测 → G3 → IPC 闸门 → 后端单测 → 前端构建
├─ tools/test/
│   ├─ kernel-contract.test.js    # G3 四方比对（现为绿）
│   └─ ipc-contract.test.js       # IPC 契约闸门：IPC.md ↔ commands.rs ↔ lib.rs ↔ web(ipc/errors/events).ts
├─ docs/                          # IPC v1.2 · KERNEL-CONTRACT r2 · DATA-MODEL v1.2 · ENGINE v2 · P01-COMMENTS · SPIKE · fixtures/
├─ spikes/libmpv-probe/probe.c    # 借小丑鱼 libmpv 测首帧的探针
├─ LICENSE (Apache-2.0) · NOTICE · README.md
```

## 本地命令

```bash
export PATH="/opt/homebrew/bin:$HOME/.cargo/bin:$PATH"
bash scripts/verify.sh                    # 全量验收（见上）
cargo test --offline -p nemo-kernel       # 9 passed
cargo test --offline -p nemotube --lib    # 59 passed
node tools/test/kernel-contract.test.js   # G3（绿）
node tools/test/ipc-contract.test.js      # IPC 闸门（绿）
(cd web && npx tsc --noEmit && npm run build)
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

1. **M1.5**：mpv 嵌入 Stage（`mpv_render_context` / `vo=libmpv`）· `geometry/pip/gl.rs/view.rs` · 真 Dock 图标切换 · 封面缩略图
2. **M2.5**：`crates/nemo-yt` 第一步 = auth（device flow + refresh）+ account 读写 + comments；`rquickjs` 跑 `base.js` 解 `n` 的 1h 门槛
3. **M3.5**：`resolve`（Watch → 解 `n` → SABR → loopback HLS）· **M3.6**：评论抽屉接入
