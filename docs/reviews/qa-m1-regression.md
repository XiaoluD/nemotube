# NemoTube · M1 修复版回归验收（QA-REGRESSION）

| 项 | 内容 |
|---|---|
| 验收对象 | `bc29ef6` + **未提交工作区修复**：41 文件 `+1976 / −376`（+ 9 个新文件：`log.rs` / `playGuards.ts` / `tokens-local.css` / `web/test/` / `bundle-app.sh` / `ids_probe.rs` / 3 篇文档） |
| 验收人 | 严过关（测试工程师）· 任务 #9（回归验收） |
| 上轮结论 | `docs/reviews/qa-m1.md`：内部 M1「可收（附条件）」/ 可发布「No-Go」/ P0=0 **P1=3** |
| 本轮实测手段 | ① `bash scripts/verify.sh` 亲跑；② 假 `cargo` 注入（2 个场景）；③ 重建 `/tmp/qa-harness`（`#[path]` **只读**引入仓内真实 `error/model/store/state/bridge/domain/*` + nemo-kernel path 依赖，Wry 无窗口 App 捕获 `yt-*` 事件）→ **真 libmpv + 真 yt-dlp（代理 7890）** 重跑上轮 P1-1 原样本 **11 次**；④ `cd web && npm test`；⑤ 闸门 **3 个变异**（`/tmp` 副本，仓内未动）；⑥ 启动路径 `logs/app.log` 核验 |
| 仓内纪律 | 业务代码 / 契约文档 **零改动**；未 commit；变异只在 `/tmp/qa-mutate` 副本；`/tmp` 临时物已删 |

---

## 0. 裁决（先行）

| 口径 | 上轮 | 本轮 | 一句话理由 |
|---|---|---|---|
| **内部 M1 里程碑** | 可收（附条件） | **可收（GO，附条件已清）** | 上轮 3 条附条件逐条实证关闭（§2/§3/§4）；verify 全绿且数字变真；P0=0、**P1=0**（§7） |
| **可发布给真实用户** | No-Go | **仍 No-Go（但质量门已绿）** | 上轮 5 条理由中 **②P1-1 慢网、③前端 0 测试 + 闸门掩盖** 已清，**①占位命令（账号/评论/M 系列未接 nemo-yt）、④画面仍是独立 mpv 窗口、⑤无缩略图/打包产物未由 QA 实机验收** 仍在——都是 **M1 范围**决定，不是质量缺陷 |

**上轮附条件清理表**

| 附条件（qa-m1.md §0） | 状态 | 证据 |
|---|---|---|
| ① `verify.sh` 两行 `\| tail` 必须改 `check` | ✅ 已清 | §3：真跑 `EXIT=0` 且显示真实 `5 passed`/`9 passed`/`72 passed`；假 cargo 两个场景都变红 exit 1 |
| ② P1-1（切行竞态）登记为 M1.5 第一修复项 | ✅ 已清（**本轮就修了**） | §2：真机原样本 11/11 无串台；内核 entry-id 归属 + bridge epoch 二次过滤 + `play_lock` 三层 |
| ③ 前端测试框架立项 | ✅ 已清 | §4：`npm test` → 7 pass / 0 fail；测试断言取自 Spec 行为（`web/test/playState.test.mjs` 169 行，非空断言） |

**评级（按我手册从 findings 推导）**：P0 = 0，**P1 = 0** → 「**可用**」。新增 P2×1、P3×3（§8），均不阻断。

---

## 1. `bash scripts/verify.sh` 亲自复跑（修复后工作区，2026-12-22 14:52）

```
== 1/5 nemo-kernel 单测 ==
  Running unittests src/lib.rs      test result: ok.  5 passed; 0 failed
  Running tests/contract.rs         test result: ok.  9 passed; 0 failed
  Doc-tests nemo_kernel             test result: ok.  0 passed; 0 failed
  ✅ nemo-kernel 单测
== 2/5 G3 内核契约闸门 ==   绿（0 失败）· 含 ⑤.1 bridge_event_name（8）/ ⑤.2 dispatch_op（10）/ ⑤.3 KernelError::code（4）
  ✅ kernel-contract.test.js
== 3/5 IPC 契约闸门 ==      绿（0 失败）· 含 ⑦.1（37/37 双静态）/ ⑦.2（9 处 emit，覆盖 5/7）/ ⑦.3（4 分支）/ ⑦.4（信封）/ ⑦.5（6 个真 emit + 白名单 yt-skip）
  ✅ ipc-contract.test.js
== 4/5 后端单测 ==           test result: ok. 72 passed; 0 failed; 0 ignored （上轮 59 → +13）
  ✅ nemotube --lib 单测
== 5/5 前端构建 ==           css 59.64 kB · js 373.50 kB · ✓ built in 463ms
  ✅ web build
✅ 全部通过     EXIT=0
```

- 与上轮对比：第 1 步不再显示「0 passed」的假象；**每一步的数字都是真数**（内核 5 单测 + 9 契约 = 14，后端 72，前端构建真跑）。
- 测试增量（`--list` 逐模块计数）：内核单测 **0 → 5**（`LoadState` 归属：`stale_end_file_from_previous_load_is_dropped` / `own_end_file_is_reported` / `stop_invalidates_in_flight_load` / `missing_entry_ids_fall_back_to_epoch_only` / `start_file_without_load_is_ignored`）；后端 59 → 72 = `log` +4、`settings` 7→11（+4）、`bridge` 0→3、`ytdlp` 7→8（+信号量上限 3 断言）、`search` 3→4。
- 总测试数：内核 14 + 后端 72 + 前端 7 = **93**（上轮 68 + 前端 0）。

---

## 2. P1-1 原样本复验（A 解析中切 B · delay=1200ms · 真 yt-dlp + 真 libmpv）

**样本与上轮完全相同**：`play(dQw4w9WgXcQ)` → 1200ms 后 `play(jNQXAC9IVRw)`；代理 `http://127.0.0.1:7890`；`NEMO_MPV_VO=null`；每轮全新 `NEMOTUBE_DATA_ROOT`。harness 用 `tauri::Builder` 起无窗口 App，`app.listen` 收 `yt-play-state` / `yt-time-pos` / `yt-error`，直接调仓内真实 `domain::player::play`。

### 2.1 结果：**11 / 11 PASS，0 次串台**

| 运行 | delay | `B_REACHED_PLAYING` | `yt-error`（B 之后） | `stopped vid=B` | B 之后 time-pos 的 vid 集合 | 结论 |
|---|---|---|---|---|---|---|
| 1–5（原样本） | 1200ms | true ×5 | 0 ×5 | 0 ×5 | `{"jNQXAC9IVRw"}` ×5 | PASS |
| 6–8（同参，重跑） | 1200ms | true ×3 | 0 ×3 | 0 ×3 | `{"jNQXAC9IVRw"}` ×3 | PASS |
| 9–10（连点/近同时） | 50ms | true ×2 | 0 ×2 | 0 ×2 | `{"jNQXAC9IVRw"}` ×2 | PASS |
| 11（A 已快起播时切） | 3000ms | true | 0 | 0 | `{"jNQXAC9IVRw"}` | PASS |

> 上轮同一原样本 3 次跑出 **1 次**串台（`yt-error{YTDLP_FAIL_UNKNOWN}` 落到 B、`phase=stopped vid=B`、B 再没 playing）。本轮 **0/11**。

### 2.2 关键时间线（run 1，1200ms）

```
[+   58ms] yt-play-state resolving vid=dQw4w9WgXcQ
[+ 1260ms] >>> play(B)
[+ 1262ms] yt-play-state resolving vid=jNQXAC9IVRw          ← B 接手
[+ 2871ms] yt-time-pos vid=jNQXAC9IVRw pos=0.0 duration=19.0 ← B 的时长已到（A 的 213.0 没漏进来）
[+ 3832ms] yt-play-state playing vid=jNQXAC9IVRw first_frame_ms=2565
           media={"duration":19.0,"width":320,"height":240,"vcodec":"Alliance for Open Media AV1","acodec":"Opus …"}   ← 省略号=原文截断；Loaded 被正确归属
[+ 4100…5202ms] yt-time-pos vid=jNQXAC9IVRw ×6
RESULT: PASS (no cross-talk)
```

`<data_root>/logs/app.log` 同时给出每次 load 的 epoch（见 §6）：

```
[mpv] loadfile youtube.com/watch vid=dQw4w9WgXcQ … epoch=2
[mpv] loadfile youtube.com/watch vid=jNQXAC9IVRw … epoch=4      ← stop 消耗了 3，play 用 4（next_load_epoch 对齐）
[mpv] 首帧 320x240 loadfile 后 2565ms
```

**run 11（3000ms）是更狠的边界**：A 在 2971ms 已经拿到 `duration=213.0`（`FILE_LOADED` 已发生、只差首帧），3057ms 切 B——B 仍 0 error、正常 playing（`first_frame_ms=3388`）。说明「A 的 Loaded 已进 session 后切 B」也不留残渣。

### 2.3 代码级复核（三层防线，缺一不可）

| 层 | 位置 | 做了什么 |
|---|---|---|
| ① 内核归属（第一道） | `crates/nemo-kernel/src/mpv.rs:755-762`（`START_FILE` → `bind_start(playlist_entry_id)`）、`:856-873`（`END_FILE` 只有 `owns_end_file(entry_id)` 才认，否则丢）、`:925-940` 单测 | A 迟到的 `END_FILE(ERROR)` 在核内就被丢，**不再变成 B 的 `LoadFailed`** |
| ② 桥层 epoch 过滤（第二道） | `src-tauri/src/bridge.rs:227-229` `epoch_allows`、`:244-265` 丢旧事件只 log（`stale {name} dropped` / `load-failed ignored (stale epoch=…)`） | 即使内核漏网，`epoch != session.epoch` 也进不了 `yt-*` |
| ③ 归属先行 + 序列化 | `src-tauri/src/domain/player.rs:194-203`（stop → `next_load_epoch()` → 写 `session.epoch`）、`:124`/`:259` `play_lock` 串行 play/stop | epoch 在 dispatch **之前**写进 session；`play`/`stop` 不交错 |

### 2.4 贝洛奇自陈风险 1 ：「`active=true` 在 dispatch 之后」——判 **P3（理论窗口，可接受）**

- 事实：`player.rs:198-203` 先写 `session.epoch`（`active=false`），`:224-233` `dispatch_op("play")` **返回 Ok 后**才置 `active=true`；而 `bridge.rs:228` 的 `epoch_allows` 要求 `active && epoch==`。
- 窗口宽度：`kernel.play()`（`mpv.rs:475-518`）里 `loadfile` 入队后只剩「spawn 看门狗线程 + 返回 + 一次 session 锁」，量级 **~10–100µs**。mpv 侧最早会被桥看到的事件是 `FILE_LOADED`→`Loaded` 或 `END_FILE`→`LoadFailed`，二者都要求 mpv 已跑完命令、打开输入流并解出首包：YouTube 链路实测 **2.5–6s**，本地文件也 ≥ 数 ms。**差 2–4 个数量级**。
- 就算命中：被丢的最早只是 `Loaded`（丢 duration/宽高）；`FirstFrame` 在其后 ≥2 个 time-pos tick（≥ms 级）才到，届时 `active` 早已为 true → 仍会 `playing`，只是 `media` 尺寸为 0（**不致死**）。若那一次 load 直接失败，15s 看门狗会补发 `NoFirstFrame`（同 epoch + active=true）→ 仍会走 error，不会永久卡 resolving。
- 实证：11 次实跑 `playing` 载荷的 `duration/width/height/vcodec/acodec` **全齐**（19.0 / 320×240 / av1 / opus；run 11 的 A 是 213.0）→ `Loaded` 11/11 被正常放行。
- 结论：**P3 观察项，不阻断**。M1.5 若想彻底消掉，可把「active 与 epoch 同时前移 + dispatch Err 时回滚」或让 `epoch_allows` 在 `resolving` 阶段只认 epoch 不认 active（需同步改 `bridge::tests` 4 条断言）。

### 2.5 「关 mpv 窗口（shutdown）后再 play 是否还白等 15s」→ 代码链已核，**未真机触发**

| 环节 | 证据 |
|---|---|
| shutdown 置死 | `mpv.rs:733-739`：`MPV_EVENT_SHUTDOWN` → `alive=false` + `load_state.clear()` + break |
| 死实例立刻拒 play（不白等 15s） | `mpv.rs:456-459`（`is_alive`）、`:477-482`（`play()` 先 `is_alive()` → `Err(Unavailable)`） |
| 宿主重建 | `state.rs:188-218`：`Core::kernel()` 见 `!is_alive()` → log `kernel instance is dead (shutdown) -> rebuild` → 用保存的 `kernel_tx`（`:112`, `:154`）建新实例，**同一事件通道**，bridge 的 `rx` 不用换；并发重建有二次检查（`:204-208`） |
| 所有调用点都走 `Core::kernel()` | `grep '\.kernel()'` → 6 处全在 `domain/player.rs`（:153/:260/:302/:323/:333）+ `domain/probe.rs:185`；**无任何地方直接读 `core.kernel` 字段** |
| 实测局限 | 本机无 mpv CLI、`vo=null` 无窗口可关，`MpvPlayer` 未暴露 quit op → **无法在 harness 触发真实 SHUTDOWN**。已验的只有：`Core::kernel()` 连调两次返回**同一 Arc**（`SAME_INSTANCE=true`，不无故重建） |

---

## 3. P1-2 复验：假 `cargo`（注入失败）→ `verify.sh` 必须变红

方法：临时 `HOME=/tmp/qa-fakehome`，把假 `cargo` 放进 `$HOME/.cargo/bin/cargo`（`verify.sh:8` 会把 `$HOME/.cargo/bin` 前置，所以命中假货），`env -i` 干净环境跑 `bash scripts/verify.sh`。

| 场景 | 假 cargo 行为 | verify 输出（关键行） | 退出码 |
|---|---|---|---|
| **A：测试真失败** | 打印 `test result: FAILED. 4 passed; 1 failed`，**exit 101** | `❌ nemo-kernel 单测 (exit 101)` + `test result: FAILED. 4 passed; 1 failed`（第 1 步**显示真实数**）；`❌ nemotube --lib 单测 (exit 101)`；两闸门/前端构建照常 ✅（不误伤）；末尾 `❌ 有失败项` | **1** |
| **B：输出写 ok 但进程失败** | 打印 `test result: ok. 5 passed; 0 failed`，**exit 101**（如后续 target 编译失败） | `❌ nemo-kernel 单测 (exit 101)`；`❌ nemotube --lib 单测 (exit 101)`；末尾 `❌ 有失败项` | **1** |

- 上轮 bug（`cargo test … \| tail -N` 吞 `$?`）复现条件已消失：退出码被 `out="$(cargo "$@" 2>&1)"; rc=$?` 捕获，判定条件是 `rc == 0 && grep 'test result: ok'`（`verify.sh:24-33`）——**两个条件同时成立才给 ✅**，B 场景证明不是只看 grep。
- 对照：上轮同一假 cargo 下旧脚本打印 `✅ 全部通过` 且 `SCRIPT_EXIT=0`，本轮 **exit 1**。

---

## 4. P1-3 复验：`cd web && npm test`

```
> node test/run.mjs
✔ 旧 vid 的迟到 stopped / paused / time-pos 一律丢弃（reducer 返回同一个 state 引用）
✔ 切行 switching 标记：停止清理事件丢弃，正常事件不受影响
✔ eof 判定：playing 中收 stopped = eof（overlay 保留、pos 推到结尾）；非 playing = 主动停止（overlay=false）
✔ scrubbing 期间丢弃在途 yt-time-pos；非 scrubbing 只更新 pos/duration，不改 phase
✔ 暂停 / 继续：paused 只接受当前 vid；playing 恢复不重开覆盖态；新 vid 才重开
✔ 点正在播的行（QA P2-1）：播放面已关 → 先重开播放面；开着 → 暂停/继续；换行 / stopped → 起播
✔ play/error → error 且 overlay=false；play/clearError 回 idle；escape 优先级（抽屉 → 覆盖态 → error）
ℹ tests 7   ℹ pass 7   ℹ fail 0   ⏱ 76ms          NPM_TEST_EXIT=0
```

- 反作弊抽查：`web/test/run.mjs` 用 esbuild 把 `src/store/state.ts` + `playGuards.ts` 打成 ESM 后交 `node --test`，`process.exit(r.status ?? 1)`（失败会红）；`playState.test.mjs` 全部断言是 Spec 行为（`pos` clamp、同引用、overlay 语义、eof vs 主动停止、Esc 优先级），**不是**断言实现自产的输出；无 skip/only。
- **新发现（→ §8 P2-1）**：`verify.sh` 第 5 步只跑 `tsc --noEmit && npm run build`（`verify.sh:47-53`），**没有跑 `npm test`** → 这 7 条前端回归用例不在「一键验收」里，将来 reducer 改坏时 `verify.sh` 仍会绿。

---

## 5. 闸门抽验：绿 + 能红（变异测试，`/tmp/qa-mutate` 副本）

| 步骤 | 改动（副本内） | G3 闸门 | IPC 闸门 | 关键 FAIL 行 |
|---|---|---|---|---|
| 基线 | 无 | exit 0 | exit 0 | — |
| **M1** | `bridge.rs:401` `"pos": pos` → `"position": pos` | — | **exit 1** | `FAIL ⑦.2 yt-time-pos 载荷缺必填键: pos` · `FAIL ⑦.2 … 未声明的键: position` |
| **M2** | `error.rs:96` `{"ok": true, "value": …}` → `"success": true` | — | **exit 1** | `FAIL ⑦.4 error.rs 找不到 {"ok":true,"value":…} 成功信封` · `FAIL ⑦.4 … 出现 "success" 键` |
| **M3** | `bridge.rs:29` `"kernel:first-frame"` → `"kernel:first_frame"` | **exit 1** | exit 0（G3 的事归 G3） | `FAIL ⑤.1 bridge_event_name 缺事件名: kernel:first-frame` |
| 还原 | 拷回原文件 | exit 0 | exit 0 | — |

- 结论：⑤.1–⑤.3 / ⑦.1–⑦.5 **不是摆设**，改坏会被抓；⑦.2 抓的是载荷键（M1 实测），⑤.1 抓的是事件名映射（M3 实测），⑦.4 抓的是信封（M2 实测）。
- 已知盲区（非缺陷，见 §8 P3-2）：⑦.2 `note 载荷为变量、未能静态核查: yt-probe-changed, yt-skip`（不判红；`yt-probe-changed` 实际在 `settings.rs:707` 以变量 `p` emit）；⑦.5 `yt-skip` 在白名单（M1 无跳段实现，有理由）。

---

## 6. `logs/app.log` 核验（启动路径，真代码）

用 harness `startup` 直接调 `Core::init`（= `src-tauri/src/lib.rs:28` 的 setup 做的事），`NEMOTUBE_DATA_ROOT=/tmp/qa-logs-data`：

```
DATA_ROOT=/tmp/qa-logs-data    LOG_EXISTS=true    KERNEL_READY=true    SAME_INSTANCE=true
--- app.log (4 lines) ---
2026-12-22T06:56:13.597Z [yt] data_root=/tmp/qa-logs-data
2026-12-22T06:56:13.757Z [mpv] kernel ready (1.0.0)
2026-12-22T06:56:13.757Z [yt] kernel version=1.0.0 contract=1.0 ops=10 events=8
2026-12-22T06:56:13.758Z [mpv] ready (kernel:ready)
```

- 文件确实生成（`<data_root>/logs/app.log`，242B），**含 `[mpv]` 与 `[yt]` 行**，带 UTC 毫秒时间戳（`log.rs:135-142`）；stderr 同样 4 行（tee 行为不变）。
- race 实跑（§2）的每次 data_root 也生成了 app.log，含 `[mpv] loadfile … epoch=2/4`、`[mpv] 首帧 320x240 loadfile 后 2565ms` 等播放链路日志，且**无 cookie/query 泄露**（`vid=` 明文是规格，URL 只写 `youtube.com/watch`）。
- 单测覆盖：`log::tests::init_then_log_line_writes_app_log` / `lines_are_redacted_like_detail` / `sink_appends_with_timestamp_and_rotates` / `utc_stamp_formats_known_instant`（4 条，含 5MB 轮转 `app.log.1`）。
- 说明：真 `.app` 双击启动时也走同一 `Core::init`（我未启动打包后的 .app，见 §10）。

---

## 7. 上轮缺陷清单的状态

| 上轮 ID | 严重度 | 状态 | 本轮证据 |
|---|---|---|---|
| P1-1 切行竞态（A 迟到 END_FILE 打死 B） | P1 | **已修并复检** | §2：11/11 PASS（上轮 1/3 失败）；三层改动代码复核 |
| P1-2 `verify.sh` 吞退出码 + 恒显 0 passed | P1 | **已修并复检** | §1 真跑数字；§3 假 cargo A/B 双场景 exit 1 |
| P1-3 前端 0 自动化测试 | P1 | **已修并复检** | §4：7 pass / 0 fail；`web/test/` + `npm test` 脚本 |
| P2-1 点正在播的行（overlay 关着时误触暂停） | P2 | **已修（有单测）** | `playGuards.ts::rowClickIntent` + `playState.test.mjs:124-143` 覆盖 6 种组合；浏览器目视未复验 |
| 上轮 P2-2…P2-9、P3-1…P3-2 | P2/P3 | **未逐条复验**（本轮清单未含；非阻断） | 仍在 Backlog；建议 M1.5 逐条过 |

---

## 8. 本轮新发现

| ID | 级别 | 问题 | 证据 | 建议 |
|---|---|---|---|---|
| **N-P2-1** | **P2** | `verify.sh` 没跑 `web` 的 `npm test`（7 条前端回归用例游离在一键验收外） | `scripts/verify.sh:47-53` 仅 `npx tsc --noEmit && npm run build`；`web/package.json` 有 `"test": "node test/run.mjs"` | 第 5 步改为 `(cd web && npx tsc --noEmit && npm test && npm run build)`，或加独立 step |
| **N-P3-1** | P3 | 桥层 `active` 后置窗口（§2.4） | `player.rs:229-232` vs `bridge.rs:228` | M1.5 可消；保留时在 `bridge::tests` 加注释说明 |
| **N-P3-2** | P3 | IPC 闸门 ⑦.2 对 `yt-probe-changed` 的载荷只 `note` 不判红（变量 `p`，`settings.rs:707`）；`yt-skip` 白名单在案 | 闸门输出第 73/77 行 | 给 `probe-changed` 载荷加结构断言（或运行时契约测试）；白名单到期（M2 SponsorBlock）需回收 |
| **N-P3-3** | P3 | 「shutdown → `Core::kernel()` 重建」只有代码链，无自动化测试（`is_alive` 变 false 到重建这条路永远没跑过） | §2.5 | 内核暴露测试用 `quit`（cfg(test) / feature）或在 harness 直接对 `MpvPlayer` 调 `mpv_command("quit")` 写一条集成测试 |

---

## 9. 四态覆盖（按评审协议）

| 项 | 状态 | 证据 / 原因 |
|---|---|---|
| `verify.sh` 真跑数字与退出码 | 已修并复检 | §1 `EXIT=0`，5/9/0/72/463ms |
| P1-1 原样本复验 | 已修并复检 | §2 11/11 PASS |
| 内核归属 / 桥 epoch / play_lock 代码复核 | 检查过无问题 | §2.3 + 单测 5+3 条 |
| 贝洛奇风险 1（active 后置） | 检查过，判 P3 | §2.4 |
| shutdown → 重建 | **未检查（真机）** | §2.5 仅静态链路；本机无窗口/CLI 无法触发 SHUTDOWN |
| P1-2 假 cargo 注入（A/B） | 已修并复检 | §3 双场景 exit 1 |
| P1-3 `npm test` | 已修并复检 | §4 7/7 |
| 闸门 ⑤/⑦ 绿 + 变异红 | 检查过无问题 | §5 3 个变异全红、还原绿 |
| `logs/app.log` 生成与内容 | 检查过无问题 | §6（启动路径 + race 路径） |
| 前端 P0 规则（emoji 图标 / 紫粉渐变 / 模板味） | 检查过无问题 | 静态扫描 `web/src`：渐变 0、模板味 0；emoji 正则 2 命中**均在代码注释**（`CommentDrawer.tsx:192` 的 `✕`、`VideoRow.tsx:1` 的 `☆`），非 UI 功能图标 |
| 前端 tsc / build / 状态机单测 | 检查过无问题 | §1、§4 |
| 前端浏览器五态 / a11y / 键盘 / 对比度回归 | **未检查** | 本轮前端改了 12 文件（+313/−178）；只做了静态扫描 + 单测 + 构建，**没有重新起 vite + Playwright 复跑**（上轮数值见 qa-m1.md §4；本轮清单未列，且我无法目视截图） |
| 打包产物 `.app` 冷启动与真播放 | **未检查** | `scripts/bundle-app.sh` 为 devops 本轮新增；我未跑 `tauri build`/bundle（避免与 devops 构建互扰），也未双击启动 |
| 上轮 P2-2…P2-9 回归 | **未检查** | 非本轮清单；仍在 Backlog |
| 覆盖率数字（tarpaulin/grcov 按文件） | **未检查** | 本机无覆盖率工具；只给出测试数与清单（§1） |

---

## 10. 仍未验项（照实，按影响排序）

1. **前端视觉/交互回归未复跑**（改动 12 文件 313 行）：本轮只有 tsc + build + 7 条 reducer 单测 + 静态规则扫描。发布前建议重新走一遍五态 + 375/834/1440 断点（qa-m1.md §4 的脚本可复用）。
2. **打包产物 `.app` 未由 QA 实机验收**：`bundle-app.sh` 的自检（dylib 数、codesign、`[mpv] kernel ready` 冒烟）是 devops 自证，按验证权归位不算 QA 证据。
3. **`vo=gpu` 真窗口渲染**：全程 `vo=null`（上轮结论仍成立）。
4. **shutdown 重建无真机触发**（§2.5）。
5. 覆盖率、视觉目视（本会话不能读图）。

---

## 11. 回归集沉淀（建议，给 M1.5）

| 新增回归用例 | 对应缺陷 | 建议落点 |
|---|---|---|
| `stale_end_file_from_previous_load_is_dropped` 等 5 条 | P1-1 内核层 | 已有（`mpv.rs:916-989`）✅ |
| `late_error_from_previous_load_cannot_kill_new_session` 等 3 条 | P1-1 桥层 | 已有（`bridge.rs` 单测）✅ |
| 前端 7 条 | P1-3 / P2-1 | 已有（`web/test/`）✅ **但要进 verify.sh**（N-P2-1） |
| 假 cargo 注入脚本 | P1-2 | 建议做成 `tools/test/verify-injection.test.sh`（仓内留一份，手工/CI 可复跑） |
| 真机切行复跑（A→B 300ms/1200ms/3000ms） | P1-1 | 建议把本次 `/tmp` 壳收成 `tools/e2e/race.sh`（需网络+代理，标 `#[ignore]` 级别） |

---

## 12. 一句话给主理人

**上轮 3 条 P1 全部实证关闭（切行竞态 1/3 → 0/11，verify 不再吞失败，前端 7 条测试绿）；P0=0、P1=0，内部 M1 可收（附条件已清）。对外发布仍是 No-Go——但理由不再是质量门（门已绿），而是 M1 范围：占位命令、独立 mpv 窗口、打包产物/缩略图未验收。**
