# NemoTube

macOS 上的 YouTube 订阅客户端：Tauri 2 + React + Rust + libmpv（app 内嵌）+ yt-dlp。
D-19 的全套能力（账号域 TV OAuth / InnerTube、直连取流 SABR、评论只读）由**进程内 Rust 引擎模块 `crates/nemo-yt`** 提供（D-21：Rust 重写，**无 sidecar、无 Go**）。

> **状态（2026-12-22 13:3x）**：M0 契约与内核契约层就绪。决策台账 v1.3（D-01…D-21）、
> `docs/`：IPC v1.2（37 命令 / 7 事件 / 12 错误码）、KERNEL-CONTRACT r2、DATA-MODEL v1.2、ENGINE v2；
> `crates/nemo-kernel` 契约层（9 项单测此前已绿）；G3 闸门 `tools/test/kernel-contract.test.js`（①② 绿 · ③④ pending = 按设计红）。
> **还没有可运行的 app**：`src-tauri/`、`web/`、`crates/nemo-yt/` 是 M1 / M2.5 / M3.5 的活。

## 目录

```
nemotube/
├─ DECISIONS.md                   # 决策台账 v1.3（D-01…D-21；D-21 = 直连引擎改 Rust 重写、Go sidecar 取消）
├─ Cargo.toml                     # workspace（members: crates/nemo-kernel；nemo-yt 于 M2.5 加入）
├─ crates/nemo-kernel/            # 播放内核 crate（契约 1.0 / r2）
│   ├─ src/contract.rs            # 10 op · 8 事件 · 4 码 · 白名单 · limits（与 docs/kernel-contract.json 双向对齐）
│   ├─ src/spec.rs                # MediaSpec / PlayerConfig / 白名单校验 / 代理红线自检
│   ├─ src/events.rs              # KernelError · KernelEvent（桥事件名 + 载荷）
│   ├─ src/detail.rs              # detail 取样：环形缓冲 / 脱敏 / 300 char 截尾（KERNEL-CONTRACT §6.1）
│   ├─ src/ffi.rs                 # libmpv dlopen 探测（D-20 顺序：app 内 → ~/.nemo → homebrew → /usr/local）
│   └─ tests/contract.rs          # 9 项单测
├─ docs/
│   ├─ IPC.md                     # v1.2 唯一真值：37 命令 / 7 域事件 / 12 错误码
│   ├─ KERNEL-CONTRACT.md         # 内核契约 r2（零改动）
│   ├─ kernel-contract.json       # 机器真值
│   ├─ DATA-MODEL.md              # v1.2 落盘字段表 + Keychain 键约定
│   ├─ ENGINE.md                  # v2 直连引擎模块契约（进程内 crates/nemo-yt；12 方法 / 依赖预算 / 移植对照）
│   ├─ P01-COMMENTS.md            # 评论抽屉（只读）页面逻辑
│   ├─ BORROW-MYDOUYIN.md         # 参考对象评估（D-18；顶部注 D-21 更新）
│   ├─ SPIKE-2026-12-22.md        # 三条门槛 + libmpv 首帧补验（黑帧发现）
│   └─ fixtures/                  # 5 份 golden fixture
├─ spikes/libmpv-probe/probe.c    # 借小丑鱼 libmpv 测首帧的 100 行探针
├─ tools/test/kernel-contract.test.js   # G3 四方比对（①② 绿 / ③④ pending → 红）
├─ LICENSE                        # Apache-2.0
├─ NOTICE                         # 参考实现署名（MyDouyin，Apache-2.0）
└─ README.md
```

## 本地命令

```bash
export PATH="$HOME/.cargo/bin:$PATH"      # 本机 cargo 不在默认 PATH
cargo test --offline -p nemo-kernel       # 9 passed
node tools/test/kernel-contract.test.js   # 期望红：③④ 待 M1 落 src-tauri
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
- 明确不引入：Go 工具链 / Go 模块（`moejs` / `purego` / `mygo`）、`keyring`（走 `security` CLI）、web 框架（loopback HLS 手写 HTTP/1.1）、数据库、`openssl` / `ring`

## 下一步

1. **M1**：`src-tauri/`（Tauri 2 壳 + `bridge.rs` + 37 命令骨架）· 内核补齐 `mpv.rs` / `gl.rs` / `view.rs` · `web/` P01 五区壳 · 真机首帧日志（黑帧不计）
2. **M2.5**：`crates/nemo-yt` 第一步 = auth（device flow + refresh）+ account 读写 + comments；`rquickjs` 跑 `base.js` 解 `n` 的 1h 门槛
3. **M3.5**：`resolve`（Watch → 解 `n` → SABR → loopback HLS）· **M3.6**：评论抽屉接入
