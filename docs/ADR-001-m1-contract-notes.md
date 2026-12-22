# ADR-001 · M1 契约注记三则（`MediaSpec.ytdl` / `panic=abort` / `device_code`）

| 项 | 内容 |
|---|---|
| 状态 | **Accepted**（2026-12-22，架构师裁决；契约 owner Sean 知悉后生效） |
| 决策人 | 高见远（首席架构师） |
| 来源 | `docs/reviews/architect-m1.md` §6 · P0-2 / P0-3 / P0-4（M1 架构复核，实跑复现） |
| 影响面 | `docs/KERNEL-CONTRACT.md`（只加注记，**不动 revision / 不动 `kernel-contract.json`**）· `docs/IPC.md`（#29 / #30 备注 + §8 注记，**不升 v1.3**）· `docs/ENGINE.md`（§4 第 4/5 行注记）· `src-tauri/src/commands.rs` 文件头注释 · 闸门 `tools/test/*.js` |
| 回退成本 | **低**：三则都是「把已发生的事实写成字」，不改字段名 / 不改枚举 / 不改语义；回退 = 删注记行 |

> 这三条不是「新设计」，是 M1 实现与冻结契约之间**已经存在的缝隙**：实现写了但没生效（或口径与发布 profile 不符）。本 ADR 的职责是把缝隙写成明文，让 M1.5 / M2.5 不再按旧字面理解去实现。

---

## ADR-001-A · `MediaSpec.ytdl`：M1 内核**不消费**该字段

### Status
Accepted · 语义**不变**（字段仍在、仍是 `MediaSpec` 必填字段、仍进契约枚举），只补一句「M1 谁在用」。

### Rationale（为什么必须裁决）
- 契约原文 `KERNEL-CONTRACT.md:45`：`pub ytdl: bool, // 单次 file-local：true 时 loadfile 走 ytdl_hook（每台默认 false）`。
- 实现 `crates/nemo-kernel/src/mpv.rs` 的 `apply_load_options()` **不读 `spec.ytdl`**，也不设 `ytdl` 属性 → mpv 的 `ytdl_hook.lua` 恒加载。
- 实测（2026-12-22，`mpv_smoke` 探针）：`MediaSpec{ url: "http://127.0.0.1:8123/…wav", ytdl: false }` 仍走 ytdl_hook，`load-failed` 的 `detail` 为 `[ytdl_hook] youtube-dl failed: unexpected error occurred`。
- 也就是说：字段 `ytdl` 在 M1 是**空转**的。不写清楚，M2.5 的 `direct` 引擎（`ytdl: false`，不走 yt-dlp）会以为「设 false 就不触发 ytdl_hook」——实际不会，于是本地回环流也会被 ytdl_hook 拦一道。

### Decision
1. **M1 内核不消费 `MediaSpec.ytdl`**：`ytdl_hook` 恒加载，`ytdl` 字段在 M1 仅作为**已冻结的必填字段**存在（保 schema / 闸门 / 序列化形状），内核不为它改变任何行为。
2. **`direct` 路线（不经 yt-dlp）由宿主承担**，不依赖内核读 `ytdl`：
   - M1 现状：`domain/player.rs` 只有 `ytdlp` 一条路线（`ytdl: true`），无冲突；
   - M2.5 `direct` 路线（`docs/ENGINE.md` v2）：由域层/引擎侧保证「不经 yt-dlp」——回环 HLS 流不进 ytdl_hook 的判定范围（非 `youtube.com` 域名时 ytdl_hook 不会介入）；若届时实测仍被拦截，最小改法是在内核 `apply_load_options` 真正读 `spec.ytdl`（见 §「将来要改的触发条件」），那是 **PATCH/MINOR 行为补齐，不是 MAJOR**——因为字段早已在契约里，只是行为从「空转」变「生效」。
3. **`ytdl_hook` 的可用性**：内核不检查 yt-dlp 是否存在（`ytdl-hook` 失败只进 `detail` 取样），缺失由域层预检报 `YTDLP_MISSING`（`IPC.md` #1 / §3 ②③）——两者职责不混。

### Consequences
- ✅ M1.5 / M2.5 不再假设「`ytdl=false` ⇒ 无 ytdl_hook」；`direct` 路线的验收要单独测「回环流是否被 ytdl_hook 拦」。
- ⚠️ 契约字面与行为仍有一处不一致（字段声明「true 时走 ytdl_hook」，实际恒走）。**本轮不改字段语义**：M1 已冻结 1.0.0，改语义 = MAJOR；且 M2.5 `direct` 落地时正好可以顺势把行为补齐（触发条件见下）。
- **将来要改的触发条件**：`direct` 路线第一次真机实测发现回环流被 ytdl_hook 拦 → 内核 `apply_load_options` 读 `spec.ytdl`，`ytdl=false` 时设 `ytdl=no`；同 PR 更新 `KERNEL-CONTRACT.md` §4 的说明与 `kernel-contract.json` 的 `revision`（+1），闸门无需改结构。

### 契约落字（本次实际改动）
`docs/KERNEL-CONTRACT.md` §2 的 `MediaSpec.ytdl` 行 + §4 规则段：加「**M1 说明**：M1 内核不消费此字段（`apply_load_options` 不读 `ytdl`，ytdl_hook 恒加载）；`direct` 路线由宿主承担。语义不变，见 `docs/ADR-001`」。**不动 `revision`（仍 r2 / 2）**、不动 `kernel-contract.json`。

---

## ADR-001-B · `panic = "abort"` 保留；`catch_unwind` 口径改成「dev 兜底 / release abort」

### Status
Accepted · 口径修正（代码不改行为，只改承诺）

### Rationale
- `Cargo.toml:8`（workspace release profile）`panic = "abort"`：release 下 panic 直接 abort，**`std::panic::catch_unwind` 拿不到展开**。
- `src-tauri/src/commands.rs:4` 文件头写「**不 throw、不 panic**……并 `catch_unwind` 兜底」，`run()` 的注释也写「域 panic / JoinError 一律折成 `YTDLP_FAIL_UNKNOWN` 信封，绝不外抛」。
- 实际：**dev（默认 unwind）下成立；release 下 panic = 进程退出**，`catch_unwind` 分支与 `JoinError` 分支都是死代码。架构复核 P0-3 实测口径。
- 两个选项：
  - (a) 去掉 `panic = "abort"` → release 也 unwind → `catch_unwind` 生效。代价：二进制 +体积、panic 跨 `extern "C"`（libmpv 回调）本就 UB，且 abort 是我们想要的「fail fast」；
  - (b) **保留 abort**，把口径写诚实：release 下「不 panic」靠的是**代码不 panic（含 `Mutex` 中毒恢复、无 `unwrap` 于热路径）**，不靠 `catch_unwind`。

### Decision
**选 (b)**：
1. `Cargo.toml` release profile 的 `panic = "abort"` **保留**——unwind 不得跨 FFI 边界（libmpv 是 C 回调），abort 是正确语义。
2. 口径改为（写进 `commands.rs` 文件头 + 本 ADR）：
   > 统一返回 `serde_json::Value` 信封：`{"ok":true,"value":…}` / `{"ok":false,"error":{"code","detail"?}}`；**不 throw**：域逻辑全部进 `spawn_blocking`（不阻塞主线程），**dev（unwind）下 `catch_unwind` 兜底；release（`panic="abort"`）下 panic 即进程退出——不靠兜底，靠代码不 panic**。
3. 「不 panic」的**真正防线**（release 也必须成立，代码评审按此查）：
   - 锁中毒恢复：`state::lock()` 用 `into_inner()` 恢复，不 `unwrap` 锁；
   - 热路径不 `unwrap` 外部输入（`serde_json` 解析走 `map_err`；`as_f64` 走 `unwrap_or`）；
   - 跨 FFI（`nemo-kernel` 的 `extern "C"` 回调）内部不 panic（回调体只做 `Atomic*` / 无分配入队）；
   - `spawn_blocking` 的 `JoinError` 分支保留（它只覆盖「线程池任务被取消/abort」，不是 panic 兜底）。

### Consequences
- ✅ 不再对外（含 QA 验收单）承诺「release 下 panic 也会被包成 `YTDLP_FAIL_UNKNOWN`」——这是做不到的承诺；QA 的「无 panic」验收改为：**跑主链路 + 4 条边界后进程存活**。
- ⚠️ 若将来确实需要在 release 下兜住某段域逻辑 → 只能改该段代码不 panic，不得为此去掉 `panic="abort"`（去掉会破坏 FFI 安全）。
- 落字：`src-tauri/src/commands.rs` 顶部注释（1 行改写 + `run()` 注释 1 句）；`docs/` 内无其它处声称 release 兜底（`IPC.md` §1 只写「不 throw」，成立；`DECISIONS.md` §12.2 若写「不 panic」由 lead 决定是否加一句注脚——本 ADR 不改根目录文件）。

### 契约落字（本次实际改动）
`src-tauri/src/commands.rs:4` 注释改写为「不 throw；dev 下 `catch_unwind` 兜底，release 下 abort」；`run()` 的 doc 补一句「release（`panic="abort"`）下不生效」。`docs/KERNEL-CONTRACT.md` 不涉及（内核 crate 不带 `catch_unwind`）。

---

## ADR-001-C · `device_code` 不进 IPC；pending flow 以 `user_code` 为键

### Status
Accepted · 口径澄清（**不改** #29 出参 / #30 入参的字段名，不升 v1.3）

### Rationale
- 三处对不上：
  - `docs/IPC.md:117`（#29 `yt_auth_login_start`）出参 = `{ user_code, verification_url, expires_in, interval }` —— **没有 `device_code`**；
  - `docs/IPC.md:118`（#30 `yt_auth_login_poll`）入参 = `{ device_code: string }` —— **要一个 #29 不产出的值**；
  - `docs/ENGINE.md:78` `DeviceLogin{device_code, user_code, …}` —— 引擎方法有，但它是**域层内部**的返回值（`ENGINE.md` §4 明写「前端永远看不到引擎模块」），域层完全可以把 `device_code` 留在内存里。
- `web/src/core/ipc.ts:246-252` 已经这么做了：注释写「前端把 `user_code` 原样填入 `device_code` 传给后端；后端按传入值查内存里的 pending flow」；`SettingsAdvanced.tsx:260-261` 传的是 `login.user_code`；`M1` 后端 `domain/account.rs::login_poll(&code)` 占位、直接回 `failed`。
- 结论不是「改字段名」，是**把这一现实写成明文**。

### Decision
1. **`device_code` 不进 IPC**：#29 出参维持 4 字段（不加 `device_code`）；#30 入参字段名维持 `device_code`（**字段名沿用 v1.2**，不改名 = 不改契约、不动前端类型）。
2. **语义（唯一写法，前后端据此实现）**：
   - #29 `yt_auth_login_start`：域层调引擎 `auth_device_start` → 引擎回 `DeviceLogin{device_code, user_code, …}` → **域层把 `device_code` 存进内存 pending flow**（不落盘、不进日志、不进事件），只把 `{user_code, verification_url, expires_in, interval}` 回前端；
   - #30 `yt_auth_login_poll{ device_code }`：**入参值 = #29 回的 `user_code`**（原样传入）。后端以该值为键查内存 pending flow，取出真正的 `device_code` 再调引擎 `auth_device_poll(device_code)`；
   - `yt_auth_cancel` 丢弃 pending flow（内存）；`success` 时 pending flow 连同 `device_code` 一并丢弃。
3. M2.5 落地 `crates/nemo-yt` 时**不要**为了「语义更顺」给 #29 加 `device_code`（那是 MAJOR：改 #29 出参形状 + 前端类型 + 闸门）。要改先改本 ADR 并升 `IPC.md` 主版本。

### Consequences
- ✅ 前后端现在就能对齐：前端已传 `user_code`，后端只需按 `user_code` 建索引（M2.5 `domain/account.rs` 实现时按此写）。
- ⚠️ 字段名 `device_code` 的语义与字面有落差（传的是 `user_code`）——已在 `IPC.md` #30 备注、`ENGINE.md` §4 第 4/5 行、`ipc.ts` 注释三处写明；后续若想彻底消除落差，走 MAJOR（`#30` 入参改名 `user_code`），不在 M1/M1.5 窗口内做。
- 安全：`device_code` 是凭据等价物（换 token 用），**只允许在域层内存**；不进 `settings.json`、不进 `history/library/favorites`、不进日志、不进 `yt-*` 事件载荷（`IPC.md` G 域硬项 1 已写「token 不进 JSON / 日志 / 事件」，`device_code` 同此口径）。

### 契约落字（本次实际改动）
- `docs/IPC.md` #29 备注加「出参不含 `device_code`（ADR-001-C）」；#30 备注加「入参 `device_code` 字段名沿用 v1.2；**值 = #29 的 `user_code`**（原样）；后端以 `user_code` 查内存 pending flow，真正的 `device_code` 只在域层内存」；
- `docs/IPC.md` §8 变更记录加一行「v1.2 注记（ADR-001）」，**不升 v1.3**；
- `docs/ENGINE.md` §4 第 4/5 行备注加「`device_code` 只回域层；不进 IPC（ADR-001-C）」；
- `web/src/core/ipc.ts:246-252` 注释**不改**（与裁决一致，已写明）；建议前端在注释里补一句「见 ADR-001-C」——留给贾思敏。

---

## 附：本 ADR 的验证（2026-12-22 实跑）

> 本轮会话中途出现过一次终端故障（`zsh: operation not permitted: /dev/null`，exit 127），恢复后按下面全部实跑；
> 破坏性自测在 **/tmp 副本**（`rsync` 出的契约相关目录）里做，**没动仓内文件**，做完 `rm -rf` 清理。

| 项 | 命令 / 手法 | 结果（实跑） |
|---|---|---|
| kernel 闸门 | `node tools/test/kernel-contract.test.js` | **exit 0 绿**；新增 `⑤.1 bridge_event_name 返回名 = spec.events（8 个）` / `⑤.2 dispatch_op match op 10 个分支 = spec.ops` / `⑤.3 KernelError::code 返回码 = spec.errors（4 个）`；`revision` 仍 2（json 未改） |
| IPC 闸门 | `node tools/test/ipc-contract.test.js` | **exit 0 绿**；`⑦.1` 三条（commands.rs / ipc.ts 均 = IPC.md §2 入参键名，静态解析 **37/37**）；`⑦.2` 核查 **9 处 emit 站点、覆盖 5/7 事件**（note：`yt-probe-changed` 载荷是变量、`yt-skip` 无 emit，都不判红）；`⑦.3` 4 分支 = §4.2；`⑦.4` 信封 + ipc.ts 按 `ok` 判别；`⑦.5` **6 个真有 emit 调用** + 白名单 `yt-skip` |
| 破坏性 ①（invoke 键） | `ipc.ts` `{ vid: … }` → `{ video_id: … }` | **红（exit 1）**：`⑦.1 ipc.ts invoke 实参键名 ≠ IPC.md §2 入参键名` |
| 破坏性 ②（载荷键） | `bridge.rs` `"pos": pos` → `"position": pos` | **红（exit 1，3 项）**：`⑦.2 yt-time-pos 缺必填键: pos` + `未声明的键: position`（on_time_pos / on_paused） |
| 破坏性 ③（错误码映射） | `NoFirstFrame => (codes::MPV_NO_FIRST_FRAME` → `codes::MPV_UNAVAILABLE` | **红（exit 1）**：`⑦.3 内核码 → 域码映射 ≠ IPC.md §4.2` |
| 破坏性 ④（信封） | `error.rs` `"ok": true` → `"success": true` | **红（exit 1，2 项）**：`⑦.4 找不到 {"ok":true,"value":…}` + `出现 "success" 键` |
| 破坏性 ⑤（op 分支） | `bridge.rs` `"play" => {` → `"play_RENAMED" => {` | **红（exit 1）**：`⑤.2 dispatch_op 缺 match op 分支: play`（+ 非契约分支）—— 旧闸门此时是全绿的 |
| 破坏性 ⑥（emit 核查） | `EV_PROBE_CHANGED = "yt-probe-changed"` → `"yt-probe-changed-x"` | **红（exit 1，2 项）**：`src-tauri/src 未出现的事件名` + `⑦.5 无 emit 调用且不在白名单的事件: yt-probe-changed` |
| 还原基线 | 6 条全部改回后再跑两闸门 | 均 **绿（0 失败）** |
| Rust 单测 | `cargo test --offline -p nemo-kernel` | **绿**：unit 5 passed + `tests/contract.rs` 9 passed |
| Rust 单测 | `cargo test --offline -p nemotube --lib` | **当前不编译**（3 处 E0061/E0308，位于 `domain/settings.rs` / `state.rs` / `mpv.rs`）——是后端在改 M1 修复（任务 #6）过程中的中间态，与本次只改 `commands.rs` 注释无关 |

**已确认的事实**：`docs/kernel-contract.json` 未改；`docs/KERNEL-CONTRACT.md` 只加注记行（§2 `ytdl` 行注释 + §4 M1 说明块 + §8 一行）；`docs/IPC.md` 只改 #29 / #30 备注列 + §8 一行；`docs/ENGINE.md` 只改 §4 第 4/5 行备注；`src-tauri/src/commands.rs` 只改注释（文件头 4–5 行 + `run()` doc 一行）。字段名 / 枚举 / 出参形状零改动。
