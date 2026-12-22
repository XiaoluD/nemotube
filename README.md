# NemoTube

macOS 上的 YouTube 订阅客户端：Tauri 2 + React + Rust + libmpv（app 内嵌）+ yt-dlp；
D-19 之后另有 Go sidecar 提供账号域（TV OAuth / InnerTube）、直连取流（SABR）与评论只读。

> **状态（2026-12-22 13:3x）**：M0 进行中。契约定稿 v1.1（`docs/`）、内核契约层 `crates/nemo-kernel`（9 项单测绿）、
> 四方比对闸门 `tools/test/kernel-contract.test.js`（①② 绿 · ③④ pending = 按设计红）。**还没有可运行的 app**。

## 目录

```
nemotube/
├─ DECISIONS.md                   # 决策台账 v1.2（D-01…D-20；D-19 修订 3 = v1.1 落字）
├─ Cargo.toml                     # workspace（members: crates/nemo-kernel）
├─ crates/nemo-kernel/            # 播放内核 crate（契约 1.0 / r2）
│   ├─ src/contract.rs            # 10 op · 8 事件 · 4 码 · 白名单 · limits（与 docs/kernel-contract.json 双向对齐）
│   ├─ src/spec.rs                # MediaSpec / PlayerConfig / 白名单校验 / 代理红线自检
│   ├─ src/events.rs              # KernelError · KernelEvent（桥事件名 + 载荷）
│   ├─ src/detail.rs              # detail 取样：环形缓冲 / 脱敏 / 300 char 截尾（KERNEL-CONTRACT §6.1）
│   ├─ src/ffi.rs                 # libmpv dlopen 探测（D-20 顺序：app 内 → ~/.nemo → homebrew → /usr/local）
│   └─ tests/contract.rs          # 9 项单测
├─ docs/
│   ├─ IPC.md                     # v1.1 唯一真值：37 命令 / 7 域事件 / 12 错误码
│   ├─ KERNEL-CONTRACT.md         # 内核契约 r2（零改动）
│   ├─ kernel-contract.json       # 机器真值
│   ├─ DATA-MODEL.md              # v1.1 落盘字段表 + Keychain 键约定
│   ├─ SIDECAR.md                 # v1 sidecar 进程契约（stdin 配置 / 127.0.0.1 / 13 路由）
│   ├─ P01-COMMENTS.md            # 评论抽屉（只读）页面逻辑
│   ├─ BORROW-MYDOUYIN.md         # 参考对象评估（D-18）
│   ├─ SPIKE-2026-12-22.md        # 三条门槛 + libmpv 首帧补验（黑帧发现）
│   └─ fixtures/                  # 5 份 golden fixture
├─ spikes/libmpv-probe/probe.c    # 借小丑鱼 libmpv 测首帧的 100 行探针
├─ tools/test/kernel-contract.test.js   # G3 四方比对（①② 绿 / ③④ pending → 红）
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
| C（Nemo 3.0） | 单壳挂域：`top.wusi321.nemo/tube/` |

## 下一步（M1）

1. `src-tauri/`：Tauri 2 壳 + `bridge.rs`（8 桥事件 → 域事件）+ `commands.rs`（37 命令骨架）
2. 内核补齐 `mpv.rs`（mpv_create / set_option / loadfile / 事件循环）+ 渲染（`gl.rs` / `view.rs`，同小丑鱼）
3. `web/`：P01 五区壳 + tokens vendor（Day Glass v1.2）
4. 真机首帧日志 `[mpv] 首帧 1920x1080 loadfile 后 <ms>ms`（黑帧不计）
