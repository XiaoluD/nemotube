# AGENTS.md · NemoTube AI 协作入口

> 任何 AI（或新会话的你）在本仓库动手前先读这一页；细节在 `docs/`，**别凭通用经验改这个仓库**。
> 本文件 = 仓库级 skill：一份自包含的操作规程，不依赖聊天上下文（2026-12-23 参照 `anthropics/rattle` 的 `skills/` 写法新增）。

## 这个仓库是什么

NemoTube — macOS / Windows 多平台视频客户端（Tauri 2 + React 19 + Rust + libmpv + yt-dlp）：

| 目录 | 内容 |
|---|---|
| `crates/nemo-kernel/` | 播放内核：契约 1.0（10 op · 8 事件 · 4 错误码 · 白名单）+ libmpv 实例 + IOSurface 上屏 |
| `src-tauri/` | Tauri 2 壳：IPC 命令（真值 `docs/IPC.md`）、`domain/` 域模块（三平台解析/签名/库/设置）、内核事件桥 |
| `web/` | 前端（React + TS + Vite，无 UI 库）；单测 `web/test/`，浏览器 mock `web/src/core/mock.ts` |
| `tools/test/`、`tools/design/` | 契约闸门 + 设计闸门（`scripts/verify.sh` 统一驱动） |

## 改动前必读（按改动类型路由）

| 你要改的东西 | 必读 | 关键禁令 |
|---|---|---|
| `crates/nemo-kernel/` | `docs/KERNEL-CONTRACT.md`、`docs/kernel-contract.json`、`crates/nemo-kernel/tests/invariants.rs` | **改契约先写 ADR 再改**；常量/白名单/限额只从 `contract.rs` 读，不散落魔数；内核不带域逻辑（H2）；纯函数语义改一处 → `invariants.rs` 同步补不变量 |
| `src-tauri/`（壳 / 命令 / 域） | `docs/IPC.md`（命令 × 入参 × 出参 × 错误码）、`docs/DATA-MODEL.md` | 加/改命令**四处同改**：`docs/IPC.md` + `commands.rs` + `lib.rs invoke_handler` + `web/src/core/ipc.ts`；写盘原子写、损坏挪 `.corrupt`；错误走 `error.rs` 封闭码集 |
| `web/`（前端） | `docs/IPC.md`、`docs/UI-CONTRACT.md`、`docs/DESIGN.md` | 只用 `core/ipc.ts` 封装调后端（不裸 `invoke`）；不引 UI 库/状态库/CSS 框架；`mock.ts` 与真命令一一对应 |
| 工程 / 依赖 / 出网 | `docs/ENGINE.md` §7、`README.md` | **D-21 依赖预算**：不新增 crate（现役 `libloading`/`serde`/`serde_json`；出网走 `/usr/bin/curl`；`objc_msgSend` 手写，不引 objc2/cocoa） |
| 闸门 / 验收脚本 | 本文件、`tools/test/*.test.js` 头注释、`scripts/verify.sh` 头注释 | 闸门与脚本**退出码是唯一判绿依据**；不许 `| grep` 吞退出码；GOALS 块只增不删 |

改动跨多文件 / 涉及契约或上屏链路：先在 `DECISIONS.md` 记一笔（决策 + 落点），再动手。

## 改动后必跑（闭环）

```bash
bash scripts/verify.sh     # 唯一验收入口：内核单测 → G3 → IPC 闸门 → 后端单测 → 前端 → 设计闸门
```

脚本末尾固定有**机器可读 GOALS 块**（给 AI 看的，不用通读日志）：

```bash
bash scripts/verify.sh 2>&1 | grep '^goal \|^VERDICT'
# goal 1 label="web npm test" cmd="cd web && npm test" hint="…"
# VERDICT: FAIL open=1
```

**闭环协议**（照 rattle `skills/SKILL.md` 的循环，别跳步）：

1. 先跑脚本，**只看 `goal` 行与 `VERDICT`**；不要从头通读几千行日志。
2. 每条 `goal` 给了 `label` / `cmd` / `hint`：先跑 `cmd` 单独复现（比整套快），按 `hint` 定位文档/源码；**一次只消一条**。
3. 修完重跑整套；goal 归零、`VERDICT: PASS`、退出码 0 才算完。
4. **不许为了变绿改闸门断言 / 删测试 / 加 `#[ignore]`**。确实是闸门过期 → 先说明理由，改了要在交付里明写「改了闸门」。
5. 交付四行：**改了什么 / 没动什么 / 怎么回退 / 没验什么**（最后一行对到 `docs/THREAT-MODEL.md`）。

只改文档也要跑一次 `bash scripts/verify.sh`：确认没把闸门的正则/形状比对碰坏。

## 没验什么（必须诚实）

- 闸门只守**形状** + **内核纯函数行为**；上屏链路（IOSurface→`CALayer.contents`、透明洞、红蓝通道）、libmpv / yt-dlp 真网行为**只能真机手检 + 冒烟**（`NEMO_BUNDLE_SMOKE=1 bash scripts/bundle-app.sh`）。
- 信任边界 / 假设 / 已知洞：`docs/THREAT-MODEL.md`（改到信任边界时同步更新）。

## 仓库地图

- 契约与设计：`docs/IPC.md` · `docs/KERNEL-CONTRACT.md` · `docs/kernel-contract.json` · `docs/DATA-MODEL.md` · `docs/UI-CONTRACT.md` · `docs/DESIGN.md` · `docs/ENGINE.md` · `docs/ADR-00*.md`
- 台账与现状：`DECISIONS.md`（D-01… + 逐日决策） · `README.md`（状态 / 运行 / 打包）
- 脚本：`scripts/verify.sh` 验收 · `scripts/bundle-app.sh` 出 .app · `scripts/dev-mpv.sh` 同步 libmpv 到 `target/Frameworks`
- 测试：`tools/test/`（G3 与 IPC 闸门） · `tools/design/design-gates/`（tokens/skin/icons/contract lint） · `web/test/`（node --test，经 `web/test/run.mjs` 打包）
- 跨平台：`src-tauri/src/platform.rs`（curl / yt-dlp 文件名等平台常量）· `src-tauri/tauri.windows.conf.json`（Windows 窗口与 NSIS/资源覆盖：`win-deps/` 下 libmpv-2.dll + yt-dlp.exe，CI 现取不进库）· `.github/workflows/windows-release.yml`（windows-latest 构建并上传 Release）。改平台差异只改 `platform.rs` 与各模块的 `#[cfg(target_os = "windows")]` 分支，**不许动 macOS 分支的既有行为**（单测断言保持不变）；Windows 上 `cargo check --target x86_64-pc-windows-msvc -p nemotube --lib` 可在 macOS 本地验证（`RC=<伪造 llvm-rc>` 绕开 tauri-winres）；Windows 单测不跑（部分测试含 unix-only 代码）。
