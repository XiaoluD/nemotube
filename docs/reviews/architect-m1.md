# NemoTube · M1 架构复核（契约 / 线程 / 安全面 / M1.5 与 M2.5 预判）

| 项 | 内容 |
|---|---|
| 复核对象 | `bc29ef6`（M1 落地：`src-tauri/` 21 文件 · `crates/nemo-kernel/src/mpv.rs` · `web/`） |
| 复核人 | 高见远（首席架构师）· 任务 #4 |
| 基线（本次实跑，非引用他人结论） | `cargo test -p nemo-kernel` **9 passed** · `cargo test -p nemotube --lib` **59 passed** · `node tools/test/ipc-contract.test.js` **绿** · `node tools/test/kernel-contract.test.js` **绿** |
| 实测环境 | libmpv 用仓内 `target/Frameworks/libmpv.2.dylib`（与 app 同源），`NEMO_MPV_VO=null`，媒体 = 本地 http 上的 320x240/5s mp4 与 30s wav；复现工程在 `/tmp`（已删），仓内业务代码与契约文档**零改动** |
| 未验证到的 | 无真窗口点击级联调（承接 DECISIONS §12.4）；`vo=gpu` 下关闭 mpv 窗口后的行为为**代码路径推断**，未实机点过（见 P1-2） |

---

## 0. 结论（先行）

**M1 守住了契约与架构红线的「结构面」，有一处契约机制和两处契约字段是「写了没生效」，另有 4 条必须在 M1.5 开工前关门。**

守住的（逐条有证据）：

| 契约/红线 | 结论 | 证据 |
|---|---|---|
| 37 命令 / 12 码 / 7 域事件 / 10 op / 8 桥事件 / 4 内核码，一个不多一个不少 | 守住 | 两闸门实跑绿；`crates/nemo-kernel/src/contract.rs:10-64`；`src-tauri/src/error.rs:12-43` |
| 命令入出参键名（`vid`/`section`/`patch`/`limit`…）、`snake_case` | 守住 | `commands.rs:55-393` 每条命令签名对着 `IPC.md §2` 逐项核过；`rename_all = "snake_case"`（`commands.rs:55` 等 37 处） |
| 事件载荷键名（`yt-play-state{phase,vid,title?,first_frame_ms?,pos?,media?}` / `yt-time-pos{vid,pos,duration}`） | 守住 | `bridge.rs:276-285 / 328-333 / 355-367 / 397-401 / 420-430` 与 `IPC.md:242-248` 逐键一致 |
| 内核 4 码 → 域码唯一映射表（IPC §4.2） | 守住 | `bridge.rs:59-77`；`MEDIA_LOAD_FAILED` 走同一个 `classify_stderr`（`ytdlp.rs:155-203`），无第二份分类器 |
| 代理红线：`http-proxy` 与 `ytdl-raw-options=proxy=` 同进同出 | 守住（双保险） | 构造 `player.rs:42-52` + 自检 `player.rs:177-183` + `spec.rs:109-116`；单测 `player.rs:387-441` |
| 子进程：数组传参、`--` 分隔、不拼 shell、硬超时 kill | 守住 | `ytdlp.rs:46-110`（超时 kill 单测 `ytdlp.rs:349-357`）；`--` 在 `ytdlp.rs:256-257`、`search.rs:233-234`；读线程防管道满（`ytdlp.rs:58-77`） |
| `detail` 取样与脱敏（≤300 char、去 query、丢 Cookie/Authorization 行、单行化） | 守住（**实测**） | `detail.rs:35-72`；实测输出见 §1.4 |
| 写盘：tmp → fsync → rename、单写者、损坏文件隔离 | 守住 | `store.rs:90-112 / 164-173`；4 个 JSON 共用 |
| 锁纪律：不跨 `.await`、不嵌套加锁 | 守住（逐条核过，**无死锁面**，见 §2.1） | `bridge.rs:221-232`（先放 session 锁再调 library）、`history.rs:34-46`、`settings.rs:518-540` |
| 越权（E09） | 不适用：单用户本机、无账号数据落盘；`yt_remove_source` 不动 `history.json`/`favorites.json` 有据 | `library.rs:456-481` |

没守住的（详见 §6）：

- **P0-2**：`MediaSpec.ytdl` 是死字段 —— 契约它唯一的意思是「true 才走 ytdl_hook」，实现从不设它，**实测 `ytdl=false` 的 load 仍然触发 `[ytdl_hook]`**。
- **P0-1 / P0-3 / P0-4**：日志不落盘但错误面板给用户「复制日志路径」（假路径）／`panic="abort"` 让「不 panic + catch_unwind」在 release 是假话／`yt_auth_login_poll{device_code}` 无来源（IPC 自身缺口，M2.5 开工即撞）。
- **P1-1**：契约点名的 `load_seq` 机制只用在看门狗线程，**事件循环完全没有序号**，靠一个 `active: AtomicBool` 顶（实测 12+ 次切行未复现，窗口约 1–10ms，见 §2.2）。

---

## 1. 契约一致性

### 1.1 核过的清单（无发现）

- 命令数与签名：`commands.rs` 37 个 `yt_*` 与 `IPC.md §2` 的 #1–#37 逐一对应，无增无减；`lib.rs:26-72` 注册 37 条。
- 出参形状（抽查全部有结构体的）：`yt_probe` 4 项含 `kernel{version,contract}`（`probe.rs:181-186`）、`yt_kernel_info` 恒 `ops:10/events:8`（`lib.rs:32-39`）、`yt_parse_url{kind,id,url}`（`url.rs:45-48`）、`yt_settings_set{section,rejected}`（`settings.rs:542`）、`yt_list_videos{total,items}`（`library.rs:575`）、`yt_history_list{total,items}`（`history.rs:103`）、`yt_enhance_get{sb,da}`（`enhance.rs:107`）。
- 落盘字段与 `DATA-MODEL`：`Video.pub` 的 serde 重命名（`model.rs:68-70`）、`#[serde(flatten)] extra` 全结构体（防未知键丢失）、fixture 往返单测（`model.rs` `fixtures_roundtrip`）。
- 限额常量与文档一致：源 200 / videos 20000 / 单源 200 / 标题 180 / 名称 80（`library.rs:22-27` ↔ `DATA-MODEL.md:221`）、history 1000（`history.rs:14`）、favorites 2000（`favorites.rs:14`）。
- 分页：`limit` 缺省 50、上限 200、`offset` 负值按 0（`mod.rs:28-36` + 单测 `mod.rs:42-50`）。
- 超时口径：20s（`library.rs:26`、`search.rs:17`）、8s（`search.rs:15`）、1s preflight（`probe.rs:19`）、15s 首帧（`contract.rs:75-81`）与 `IPC.md §7` 一致。

### 1.2 发现：`MediaSpec.ytdl` 字段空转（P0-2）

契约（`KERNEL-CONTRACT.md:45`）：「`ytdl: bool` —— 单次 file-local：true 时 loadfile 走 ytdl_hook」。
实现：`mpv.rs:416-450`（`apply_load_options`）只写 `http-proxy` / `ytdl-raw-options` / `ytdl-format` / `http-header-fields` / `start`，**从头到尾不读 `spec.ytdl`**；`mpv.rs:283-286` 的注释写「是否走 ytdl 由每次 load 前 `apply_load_options` 的全局 `ytdl` 决定」，而该函数里并没有 `ytdl`。全局停在 mpv 默认值 `yes`。

**实测**（`/tmp` 复现工程，`NEMO_MPV_VO=null`）：

```
spec.ytdl = false, url = http://127.0.0.1:8123/nemo-arch-probe-a.wav（本地 wav，不是 youtube）
→ LoadFailed detail = "…[ytdl_hook] youtube-dl failed: unexpected error occurred⏎end-file reason=error -13 loading failed"
```

即 `ytdl=false` 仍然过了 ytdl_hook（每次起播白起一个 yt-dlp 子进程，失败还要等 0.5–0.9s，且失败行进入 `detail`，会参与 `classify_stderr` 的五级判定）。M1 主链路 `ytdl=true` 不受影响；但 **M2.5 `direct` 引擎（`IPC.md §3.1`：`ytdl:false` + `http://127.0.0.1:<port>/s/<token>/stream.m3u8`）落地时会稳定命中**：每次起播多一次 yt-dlp 尝试，`detail` 被 ytdl 行污染后 `classify_stderr` 可能把 direct 失败判成 `YTDLP_FAIL_BOT`/`UNAVAILABLE`。

裁决（二选一，我建议 (a)）：
- (a) 写进 `KERNEL-CONTRACT §4` 的说明：内核用「载流 URL 是否命中 ytdl_hook 白名单」自行判定，`ytdl` 字段降级为「域侧声明」，并在 `ADR` 里记；M2.5 的 direct 路线由内核在 `play()` 时对该 URL 关钩子（`mpv.rs` 内改 `ytdl` 为 `no` 在 load 前一次性设，需先验证 SPIKE 说的钩子拆除副作用）。
- (b) 保留字段语义，改实现：不可行——`DECISIONS §12.2-3` 与 `SPIKE` 已实测「loadfile 前设 `ytdl=no` 会拆掉 on_load 钩子」。→ 所以必须走 (a)。

### 1.3 两套闸门覆盖了什么、没覆盖什么（**实测**）

覆盖到的（都是「名字层」）：命令名四处齐（IPC.md ↔ commands.rs ↔ lib.rs ↔ ipc.ts）、错误码 12 个在 3 处出现、7 事件名在 errors/events/Rust 源码里出现、`events.ts` 不含 `kernel:`、kernel 契约 JSON ↔ crate 常量 ↔ `limits` ↔ 每条 op 至少被引用一次。

没覆盖的：**全部结构面**。我把仓拷到 `/tmp/nemo-gateprobe*` 做了 5 处破坏，两闸门**依旧全绿**：

| 破坏 | 位置 | 闸门结果 |
|---|---|---|
| 前端 invoke 键 `vid` → `video_id`（线上协议真断） | `ipc.ts:118` | 绿 |
| 事件载荷键 `pos` → `position` | `bridge.rs:331` | 绿 |
| 错误码映射写错（`NoFirstFrame` → `MPV_UNAVAILABLE`） | `bridge.rs:74` | 绿 |
| 成功信封 `ok:true` → `success:true`（前端 `ipc.ts:72` 判 `ok`，全盘崩） | `error.rs:96` | 绿 |
| `dispatch_op` 的 `"play"` 分支改名（op 分发真的没了；闸门 ③ 只看 `"play"` 子串，`player.rs:223` 还留着） | `bridge.rs:96` | 绿 |

另外闸门自己的断言有一条是错的：`ipc-contract.test.js:162` 打印「7 事件均被 emit」，但 `yt-skip` 只有常量定义（`bridge.rs:43-45` `#[allow(dead_code)]`），**全仓没有任何 emit**（M1 没有 SponsorBlock，符合排期，但闸门的措辞不该这样写）。

建议（P1-10，低成本高收益，可放 M1.5 顺手做）：
1. 闸门加「键名级」比对：从 `IPC.md §2` 的入参/出参列抽出键名集合，与 `commands.rs` 的形参名、`ipc.ts` 的实参对象键做集合比对；事件载荷键同理（对 `bridge.rs` 的 `json!({...})` 键做集合比对）。
2. 闸门 ③ 改成「`bridge.rs` 的 `match op` 分支逐条出现」，而不是全仓子串。
3. 把「7 事件均被 emit」改成「7 事件名在源码出现；未实现者须带 `TODO(Mx)` 标记」（`yt-skip` 符合）。
4. 增加一条 `error.rs` 信封形状断言（现在只有 Rust 单测，闸门侧无）。

### 1.4 `detail` 取样（契约 §6.1）—— 实测通过，附带一处口径缺口

实测（不存在的 URL，`NEMO_MPV_VO=null`）：

```
LoadFailed { code: LoadFailed, detail: "d to establish a new connection: [Errno 61] Connection refused …⏎[ytdl_hook] youtube-dl failed: unexpected error occurred⏎end-file reason=error -13 loading failed" }
```

- 长度 304（`detail_max_chars=300` + 前缀/拼接边界，域再 `sanitize_detail(…,300)` 截一次，`bridge.rs:417`）→ 最终 ≤300；
- 含 `ERROR:`/`[ytdl_hook]` 行、单行化 `⏎`、无 `?` 后明文（`KERNEL-CONTRACT §6.1` 达成）；
- 缺口 1：截尾是「取最后 300 char」，会把开头切在半词（上面 `"d to establish"`）——契约允许（「取最后 ≤300 char」），但排障可读性差，建议 M1.5 顺手改成「保留首个 ERROR: 行 + 尾部」。
- 缺口 2（**P1-6**）：契约 §6.1 明写「验收用例（M1 必须有一条真机/注入用例）：喂一个不存在的视频 → detail 含 `ERROR:` 且 ≤300、无 `https://…?` 明文 → 域分类为 `YTDLP_FAIL_UNAVAILABLE`」。仓里**没有这条用例**：`crates/nemo-kernel/tests/contract.rs:150-180` 只测纯函数 `collect_detail`，没有「喂不存在视频 → 分类」的端到端；`DECISIONS §12.4` 也自认没有点击级联调。这条用例是 M1 的契约自带验收项，缺位要补。

---

## 2. 并发与线程

### 2.1 线程清单与锁纪律（结论：**无死锁面**）

| 线程 | 谁起 | 生命周期 | 备注 |
|---|---|---|---|
| `nemo-mpv-events` | `mpv.rs:335-340` | 直到 `MPV_EVENT_SHUTDOWN` | 唯一的 `mpv_wait_event` 消费者 |
| `nemo-mpv-ff-timeout` | `mpv.rs:392-394`（每次 play 一条） | 首帧到达 / epoch 变更 / 15s | 100ms 轮询 |
| `nemo-bridge` | `bridge.rs:181-192`（`state.rs:156` 调） | **永不退出**（见 P1-2） | 内核事件 → 域事件，含写盘 |
| Tauri `spawn_blocking` | `commands.rs:25` 每条命令 | 单次命令 | 37 条命令全走它 |
| `ytdlp-stdout/stderr` | `ytdlp.rs:60-77` | 子进程结束 | 防管道写满 |
| `proxy-preflight-dns` | `probe.rs:93-101` | 一次 DNS | 不 join（P2-2） |

锁序核对（逐条读过，**没有一处「持 A 锁再取 B 锁」**）：

- `bridge.rs` 每个事件先 `lock(&core.session)`、把要用的值 clone 出来、`}` 放锁后再调 `library::*` / `history::upsert`（`bridge.rs:221-232`、`245-265`、`295-319`、`338-351`、`372-385`、`406-414`）。
- `history::upsert` → `resolve_dur` 先 session（`history.rs:36`，独立块）、再 library（`history.rs:44`）、最后 history 锁内只做写盘（`history.rs:60-74`）。`history::list` / `favorites::list` 同形（先 clone 放锁，再取 library）。
- `settings::set` 在 `settings.rs:518-529` 的块内放掉 settings 锁后才调 `probe::probe_now`（`settings.rs:535-540`）。
- 结论：**没有「bridge 持锁回调 library/history 再重入同一把锁」的情况**；`lock()` 用 `into_inner()` 恢复中毒（`state.rs:21-23`），不会因中毒二次 panic。

### 2.2 `load_seq` / epoch 与旧事件归属（P1-1，**实测未复现**，机制缺口仍在）

契约（`KERNEL-CONTRACT.md:80`、`:136`）明写：「每次 `play` 递增 `load_seq`，旧 load 的迟到事件按序号丢弃」「15s 由内核 `load_seq` 机制计时」。
实现事实（grep 全文件）：`epoch` 只在三处被读/写——`mpv.rs:363`（play 递增）、`mpv.rs:403`（stop 递增）、`mpv.rs:558/573`（**看门狗**）。`event_loop`（`mpv.rs:588-734`）**一次都不读 epoch**，所有事件只由 `shared.active: AtomicBool`（`mpv.rs:191`）把关：`FILE_LOADED`（:617）、`time-pos`（:649）、`END_FILE`（:698）。

所以「旧事件不污染新 load」靠的是「`active` 在 `stop`→`play` 之间为 false」这个时序假设，不是序号。

我写了个最小复现（`/tmp/nemo-arch-probe`，读线程从 t0 起连续收事件）：A = 必失败的 http URL（失败发生在 511–639ms），B = 本地可播文件，A 之后延迟 300–1000ms 切 B，共 12 次：

- **没有一次**把 A 的 `LoadFailed` 误记到 B（A 的 END_FILE 要么在 B 之前落地，要么被 `loadfile replace` 变成 `reason=stop` 走 `_ => {}` 忽略，`mpv.rs:728`）；
- **没有一次**在 B 之后收到 A 的 `TimePos`（实测 `TimePos` 间隔 265–280ms，≈3.6–3.8Hz，切换后第一条就是 B 的 `pos=0.00`）。

诚实的判读：窗口只有「mpv 决定 A 失败」到「事件线程读到该 END_FILE」之间的几毫秒（对每次切换约 1%–2% 命中率，量级估计，不是实测），复现需要撞运气。**但这条仍是 P1 而不是「无风险」**：只要 `event_loop` 里加一行 epoch 比较（在 `Shared` 里存 `current_epoch`，或把 `active` 换成 `AtomicU64` 的 current epoch），窗口就闭合，代价 10 行以内；不加，则 `KERNEL-CONTRACT.md:80` 的措辞与实现不符。若保留现状，必须改契约措辞（我不建议）。
另：`mpv.rs:683-687` 的 `pause_primed` 只在进程内跳过一次初始属性回调，新 load 重置 `pause` 属性时会发一个假 `Paused(false)`（P2-4），同属「事件没有 load 归属」这一族，一起修。

### 2.3 其它线程/状态机发现

**P1-2：mpv core 关掉后不可恢复 + Core 与 bridge 线程构成引用环**

- `mpv.rs:600`：`MPV_EVENT_SHUTDOWN => break` → 事件线程结束；`shared.active` 可能停在 `true`；
- `state.rs:141`：`kernel: Mutex<Option<Arc<MpvPlayer>>>` **只在 `Core::init` 建一次**，全仓没有第二处 `MpvPlayer::new`，也没有「重新初始化」路径；
- 后果：M1 的默认形态是 `vo=gpu` 独立窗口 + `force-window=yes`（`mpv.rs:272`、`:294-296`）。用户点一下 mpv 自己那个窗口的关闭按钮（或在 Mission Control 里关掉它），mpv 默认行为是 quit → core shutdown → 事件线程退出。之后 `yt_play` 仍会 `dispatch_op("play")`（对已 shutdown 的句柄），没有任何事件回来 → 每次都要等 **15s** 才拿到 `MPV_NO_FIRST_FRAME`，日志里也没有「mpv 实例已退出」这句。**该路径我未实机点过**（无 GUI），是从代码路径 + mpv 默认行为推断；建议 QA 用 1 分钟真机确认（打开 app → 播一条 → 点 mpv 窗口关闭 → 再点一条，看是否 15s 超时）。
- 同时：`bridge::pump(core.app.clone(), rx, core.clone())`（`state.rs:156`）把 `Arc<Core>` move 进永不退出的线程，而 `rx` 要等所有 `tx` drop 才关、`tx` 存在 `MpvPlayer` 里（`mpv.rs:207`），`MpvPlayer` 又在 `Core` 里 → **环**。所以进程退出时 `MpvPlayer::drop`（`mpv.rs:539-543`，`mpv_terminate_destroy`）**不会执行**；事件线程也还在 `mpv_wait_event` 里，此时库已随进程退出被回收。
- 修法（最小）：`Core` 改持 `Weak<Core>` 给 bridge 线程（或 pump 用一个 `Arc<RwLock<Option<Arc<Core>>>>` 弱引用），shutdown 时先停事件线程再 `terminate_destroy`；`play` 前检查事件线程存活标志（`shared.alive: AtomicBool`），dead 就回 `KERNEL_UNAVAILABLE`（契约已有内置码，不需要新码）并打日志；再给 `yt_probe.mpv.ok` 反映「实例可用」而不只是「能 dlopen」。

**P1-3：泵线程无 panic 兜底、无存活检测**。`bridge.rs:183-187` 是裸 `while let Ok(ev) = rx.recv()`，没有 `catch_unwind`；一旦某条事件处理 panic（例如将来自定义 serde 反序列化出错、将来 engine 接入后 `unwrap`），debug 下线程死、通道里的 `tx` 还在、**没有任何日志**，7 个域事件从此静默丢失（前端卡在 `resolving`；`history` 不再写）。建议：事件处理体包 `catch_unwind` + 死前打 `[yt] bug bridge panic …`，并让 `on_time_pos` 之类的热点路径有 `last_event_at` 供 `yt_probe` 自检。

**P1-4：`yt_play` 无串行化**。`player.rs:189-242` 的 stop → 建 session → emit resolving → 置 active → `dispatch_op("play")` 是一串分段的锁，两个并发的 `yt_play`（快速点两行；剪贴板连按 ⌘⇧V）会交叉执行：两次 `stop`、两次 `loadfile`、`session.vid` 被后写的覆盖，而 mpv 实际在播后一个 loadfile。结果：事件被记到错的 vid、`history` 写错 vid、`yt-time-pos.vid` 与画面不一致。修法：给 `Core` 加一个 `play_lock: Mutex<()>`（或 `tokio::sync::Mutex`），整个 `play()` 序列持有；与 §2.2 的 epoch 修复一起做。

**P1-5：子进程并发 ≤3 / 线程池 N=4 只在契约和前端**。`IPC.md §7` 与 `:280` 写的「子进程并发 ≤3、线程池 N=4」在服务端没有任何约束：全仓无信号量（grep `Semaphore` 零命中），`yt_refresh_source` / `yt_add_source` / `yt_search` / `yt_fetch_subs` 各自 `spawn_blocking` 直接起 `yt-dlp`。前端聚合不是保证（首次启动静默刷新 + 用户手动点刷新就 ≥4）。修法：`ytdlp.rs` 里放一个 `static SEM: OnceLock<Semaphore>`（3 permits），拿不到就等（最外层已有 20s 硬超时）。

**其它已核无问题**：`spawn_blocking` + `catch_unwind` 的**debug** 行为正确（`commands.rs:25-40`，`JoinError` 也折信封）；`yt_seek` / `yt_set_paused` 在无 active load 时按契约 no-op（`player.rs:284-315`）；`watchdog` 的 epoch 比较与 `stop()` 的 `first_frame_done=true`（`mpv.rs:402`）互配，没有「幽灵 15s 超时」。

---

## 3. 安全面

| # | 面 | 结论 | 证据 |
|---|---|---|---|
| 3.1 | URL 白名单（5 域，`googlevideo` 不作输入） | 守住 | `url.rs:13-19 / 118-221`；`user@host`、`youtube.com.evil.com`、`javascript:`、`file://` 全被判 unknown（单测 `url.rs:361-392`） |
| 3.2 | `safe_join` | 守住，**但有一处绕过**（P1-9） | `store.rs:56-81`（拒 `..`/绝对/根/NUL，单测 `store.rs:328-338`）；绕过在 `search.rs:216-232`：字幕临时目录用 `std::env::temp_dir()`，而 `IPC.md §1` 写「一切落盘路径走 `safe_join(data_root, …)`」。风险低（`<tmp>/nemotube-subs-<pid>-<nanos>/`，`vid` 已 11 位校验，模板 `%(id)s.%(ext)s`），但要么改用 `data_root/cache/subs/`，要么在契约里写明这一条例外 |
| 3.3 | 子进程参数注入 | 守住 | 数组传参 + `--`（`ytdlp.rs:248-258`）；`search` 的 `ytsearch20:<q>` 是**单个** argv（`search.rs:39-41`），`q` 里带换行也只当一个 query；`--sub-langs` 同（`search.rs:225-226`，且 `set()` 里受限 `settings.rs:184-206`） |
| 3.4 | 代理字符串 | 守住（set 路径）/ 手改有折扣（P1-8） | `valid_proxy`（`settings.rs:144-166`）：只 `http(s)://`、禁空白/控制符/`,`/`;`/引号，且必须能解析 host:port；`preflight` 能挡住 DNS/连接（`probe.rs:82-118`）。**但** `load_or_create_settings` 走 `with_defaults`（`settings.rs:98-124`）**只补默认不校验**，手改 `settings.json` 的 `proxy` 里带换行会被 `MediaSpec::validate`（`spec.rs:78-80`）挡成 `URL_INVALID`（可接受），带**逗号**不被挡 → 能往 `ytdl-raw-options` 多塞一个 `k=v`（`player.rs:47-48`）。同权本机操作，评 P1 是「红线未落地」而非漏洞：建议 load 时按同一套键表归一，非法值回默认 + `[settings] reject` 日志（「自包含配置错误立刻大声失败」） |
| 3.5 | 日志脱敏 | 守住 | `error.rs:126-157`（丢 Cookie/Authorization 行、URL `?` 后换 `?…`、`tail_chars` 按 char）；`detail.rs:12-38` 同规则；`AppError::with_detail` 统一过一遍（`error.rs:61-68`），`bridge.rs:417` 再过一遍。全仓 `eprintln!` 里没有打 token/cookie 的地方（账号域 M1 无 token） |
| 3.6 | `csp: null` + `ytdlp_path` 任意可执行 = **P1-7** | 有组合面 | `tauri.conf.json:26` `"csp": null`（Tauri 不注入 CSP，webview 允许 inline/任意远程源）；`yt_settings_set("tube",{ytdlp_path})` 只要求 `is_executable`（`settings.rs:208-221`、`store.rs:122-138`），单测还断言 `/bin/sh` 合法（`probe.rs:281-289`）→ 之后 `yt_search` / `yt_add_source` 会以它起子进程（`probe.rs:122-127` 找路径，`ytdlp.rs:248-259` 传 argv）。单条都只是「同权本机操作」，叠加一条 XSS（评论/标题将来落到 DOM；`CommentDrawer.tsx:4` 承诺不 `dangerouslySetInnerHTML`，目前 `web/src` 无 `innerHTML`/`eval` 命中）就是 RCE。建议：① 上 CSP（`default-src 'self'; img-src 'self' data:; connect-src 'self' https://www.youtube.com https://*.googlevideo.com` 之类的最小集，M1 无远程资源可更严）；② `ytdlp_path` 收紧到「basename 以 `yt-dlp` 开头，或 `--version` 输出含 `yt-dlp`」 |
| 3.7 | Tauri capabilities | 收得够紧 | `capabilities/default.json:5-9` 只有 `core:default` + 两条 window fullscreen；没有 fs / shell / http / dialog 插件权限。37 条命令全部暴露给主 webview（Tauri 默认），与 3.6 的 CSP 是同一风险面，但命令面本身没有「任意读写文件 / 任意执行」的入口（除 3.6 的 `ytdlp_path`） |
| 3.8 | 环境变量在发布版的滥用面 | 低（同权前提），但建议门控（P2-5） | `NEMO_LIBMPV_PATH`（`ffi.rs:91-95`）能 dlopen 任意 dylib；`NEMO_MPV_VO`（`mpv.rs:272`）能切 `vo`；`NEMOTUBE_DATA_ROOT`（`store.rs:50-54`）能改数据根。三者在 release 也生效。建议 `cfg!(debug_assertions)`（或 `option_env!("NEMO_DEV_ENV")`）门控；M1.5 切 `vo=libmpv` 时 `NEMO_MPV_VO` 尤其要关，否则发布版能被环境变量切回独立窗口 |

补充：`openable` 的东西里没有 shell 调用；`yt_play_from_clipboard` 只读剪贴板文本并过 `parse_url`（`player.rs:329-346`），不解析为命令。

---

## 4. M1.5 嵌入渲染（`vo=libmpv` + `mpv_render_context`）接口预判

**结论：`KERNEL-CONTRACT` 零改动可容纳。10 op / 8 事件 / 4 错误码 / `MediaSpec` 6 字段 / 白名单 4+4 全部不动，不需要 r3，也不需要 1.1。**

依据与需要动的地方逐条：

| 需要的通道 | 现在是否已有 | 说明 |
|---|---|---|
| 把宿主视图交给内核 | **有**，`KERNEL-CONTRACT.md:32`：生命周期方法「**不过桥**：`available() / init(PlayerConfig) / reattach(host) / shutdown()`」 | `reattach(host)` 就是为这件事留的。建议 crate 侧给具体类型：`reattach(&self, host: HostView) -> Result<(), KernelError>`，`HostView { ns_view: *mut c_void, ns_window: *mut c_void, scale: f64 }`（`Send`）。因为 §1 明写这些方法不过桥、且 `kernel-contract.json` 里没有 lifecycle 段、闸门也不比它 → **改 `KERNEL-CONTRACT.md §1` 两行澄清文字属于 PATCH 文案，不是 MINOR**。若要绝对严谨，记 `1.0.0 → 1.0.1`，闸门 `revision` 不动 |
| 画面内缩（几何） | **有**：`geometry{l,t,r,b,host_w,host_h,epoch}`（`KERNEL-CONTRACT.md:88`）+ `kernel:geometry-ack{epoch}`（`:122`） | M1 已 ack 未应用（`mpv.rs:526-530`），M1.5 把它接到 render 尺寸 |
| 「渲染就绪」事件 | **有**：`kernel:ready`（`:116`，语义就是「渲染线程与 mpv 就绪」） | 现在 `Ready` 在 `MpvPlayer::new` 末尾发出（`mpv.rs:343`）；M1.5 里「render context 建好」之前不该发，语义不变 |
| 窗口模式切换 | 实现细节，不进契约 | `vo` 从 `gpu` 改 `libmpv`、`mpv.rs:294-296` 的 `force-window=yes` 去掉；`pip` 在嵌入形态下改为宿主负责（`:123` 已写「窗口置顶由宿主负责」），内核侧 `pip()` 可保留为 no-op |
| 首帧口径 | 实现口径，不进契约 | 若改成 `render_context` 第 1 次 `report_swap`，契约字面（「首个有效视频帧，黑帧不计」）不变，写在 `DECISIONS` 即可 |

M1.5 真正的工作量在 crate 内部（**不触碰契约**）：

1. `Api` 函数表（`mpv.rs:89-159`）加 5–6 个符号：`mpv_render_context_create` / `set_update_callback` / `update` / `render` / `report_swap` / `free`（外加 `mpv_opengl_init_params.get_proc_address`）。`dlopen` 缺符号 → `KernelError::Unavailable`（已有码）。
2. 线程约束：`mpv_render_context` 必须在持有 GL 上下文的线程上创建并渲染。Tauri 的 NSView/NSWindow 在主线程 → update callback 要 `dispatch_async(dispatch_get_main_queue())`，或把渲染搬到宿主起的专用线程（NSOpenGLContext 不跨线程）。`geometry` 的 `epoch` 防乱序（`:122` 已写「epoch 不匹配的旧 ack 丢弃」）正好用来对齐「主线程应用尺寸」与「内核收到 ack」。
3. 关闭 `NEMO_MPV_VO` 的 release 通道（3.8），否则嵌入形态能被环境变量绕回独立窗口。
4. `kernel:loaded` 的 duration 在网络流上可能为 0：实测本地 http wav 在 `FILE_LOADED` 时刻 `duration=0`、1.5s 后 `media().duration=11.52`（视频 mp4 正常 5s/320x240）。M2.5 的 direct 引擎喂的是本地 **m3u8**，若播放列表无总时长就会稳定落进这个洞（`history.dur=0`、续播失效）。修法不改契约：`first-frame` 时若 `session.duration==0`，用 `media()` 再补一次（`bridge.rs:244-274` 里加 4 行）。

不建议在 M1.5 动的东西：不要为「画面已嵌入」加新事件、不要加 `render` op（契约 `TOMBSTONES` 里 `render` 是墓碑，`:31` 明写不进契约，别复活它）。

---

## 5. M2.5 衔接（`crates/nemo-yt` 进 workspace）

三条建议，按优先级：

1. **依赖面先单独过一关（离线会红）**。`ENGINE.md §7` 写「`reqwest`（default-tls + json + gzip + http2 + socks）新增 1 个」，但当前 `Cargo.lock` 里 `reqwest 0.13.5` 虽在（Tauri 带），**`tokio-socks` / `h2` / `native-tls` / `security-framework` 全都不在**，`rquickjs` 完全没有。开这些 feature 至少要拉 5–6 个新 crate → `cargo --offline`、`--locked` 必红。建议第一个 PR 只做「加 `crates/nemo-yt` 空 crate + 依赖 + `cargo fetch` 更新 lock」，单独合并；顺带按预算裁一次（socks 可先不要，`http2` 可先不要）。
2. **`ENGINE.md` 与 `IPC.md` 有一处不闭合，我先给裁决（P0-4）**。`ENGINE.md:78` 的 `DeviceLogin` 含 `device_code`，而 `IPC.md:117`（#29 出参）没有；`IPC.md:118`（#30）却要 `yt_auth_login_poll{device_code}` 传入 —— 前端根本拿不到它，`ipc.ts:246-252` 已经把 `user_code` 当 `device_code` 传（`DECISIONS §12.4` 也记了）。**裁决：`device_code` 不进 IPC**（它等价于一个短期 bearer，进了 renderer 就是泄漏面），改为「域层用 `user_code` 做键在内存里存 pending flow；`yt_auth_login_poll` 的入参名保持 `device_code` 不改（避免破坏性变更），但备注改成『本次登录会话句柄，v1.2 取 `user_code`』」。落地 = `IPC.md #30` 备注 + `ipc.ts:246-252` 注释 + `commands.rs:324-332` 注释 + 闸门，四处同步；`docs` 记一条 MINOR 文案。**这条不定，M2.5 第一个 agent 就会自己发明一套**。
3. **Engine 的并发形态别复制 `Core`**。`Core` 现在是 `Arc<Core>` + 6 把 `Mutex`（`state.rs:96-109`），且 `bridge` 线程永久持 `Arc<Core>`（§2.3）。加 `Engine` 时：`Engine` 用 `&self` 内部并发（`ENGINE.md §2` 的方法签名本来就是 `&self`），**不要**再用 `Mutex<Engine>` 外包一把锁，更**不要**在持 `Core.settings` / `Core.library` 锁的时候调 `Engine`（否则 `bridge` 泵线程 → 域锁 → Engine 锁 与 命令线程 → Engine → 域锁 会形成新的锁链）。另外 `set_config` / `set_session` 的触发点要进 M2.5 验收清单：`yt_settings_set` 的 `changed` 分支（现在只有 `probe::invalidate` + 复测，`settings.rs:535-540`）接 `engine.set_config`；`yt_auth_logout`（`account.rs:65-78`）接 `engine.set_session(None)`。

---

## 6. 清单

### P0 · 阻断（M1.5 开工前必须关门；每条 ≤1 天）

| 编号 | 问题 | 证据 | 修法 |
|---|---|---|---|
| **P0-1** | 用户点「复制日志路径」拿到的是**不存在的文件**：`errors.ts` 写死 `~/Library/Application Support/top.wusi321.nemotube/logs/app.log`，但 `src-tauri` 全仓只有 `eprintln!`，没有任何文件日志（grep `File::create` 只有 `store.rs:99` 的 tmp） | `web/src/core/errors.ts:88-91`；`grep -rn "logs/\|app.log" src-tauri/src` 零命中；`IPC.md:40` 日志锚点、`KERNEL-CONTRACT.md:142`（`logs/mpv.log` 旁路）都假设有文件 | 启动时 `data_root/logs/app.log` 追加写（stderr 双写）+ mpv `log-message` 落 `logs/mpv.log`；或把 `errors.ts` 的文案改成真实存在的东西。前者顺带把排障链路补齐 |
| **P0-2** | `MediaSpec.ytdl` 空转（契约字段唯一语义未落地；实测 `ytdl=false` 仍触发 `[ytdl_hook]`） | `KERNEL-CONTRACT.md:45`；`mpv.rs:416-450`（不设 ytdl）、`mpv.rs:283-286`（注释与代码矛盾）；§1.2 实测 | 走 §1.2 的裁决 (a)：写 ADR + `KERNEL-CONTRACT §4` 补 2 行说明；M2.5 direct 路线另给「不吃钩子」的实现（先验证副作用） |
| **P0-3** | `panic = "abort"` 让「不 panic + `catch_unwind` 兜底」在发布版是假话（debug 才生效） | `Cargo.toml:8`；`commands.rs:4`、`commands.rs:26`（注释自述兜底）；`error.rs` 注释同 | 二选一：去掉 `panic = "abort"`（保兜底）；或保留 abort、把 `commands.rs:4`、`DECISIONS §12.2` 的口径改成「release 下 panic 即进程终止，兜底只覆盖 debug」。**我的建议：保留 abort（崩溃比带病继续更诚实）+ 改口径**，但必须一次改全 |
| **P0-4** | `yt_auth_login_poll{device_code}` 的 `device_code` 无来源（IPC 自相矛盾；M2.5 首个任务就卡） | `IPC.md:117`（#29 无 device_code）↔ `IPC.md:118`（#30 要它）；`ENGINE.md:78`（DeviceLogin 有它）；`ipc.ts:246-252`（已用 user_code 冒充）；`DECISIONS.md §12.4` | 按 §5-2 的裁决落字：`IPC.md #30` 备注 + 三处注释同步。**我来改 IPC.md 与闸门**（契约唯一签发人），M2.5 不动手 |

### P1 · 应改（M1.5 期间修，每条都有明确改点）

| 编号 | 问题 | 证据 | 修法 |
|---|---|---|---|
| P1-1 | `epoch/load_seq` 不进事件循环，旧事件归属只靠一个 `active: bool`（**实测 12 次未复现**，窗口 1–10ms） | `mpv.rs:189/363/403/558/573`（epoch 只给看门狗）；`mpv.rs:617/649/698`（只读 active）；`KERNEL-CONTRACT.md:80/136` | `Shared` 里存 `current_epoch: AtomicU64`，事件循环按 epoch 归属；`pause_primed` 同族（P2-4）一起改 |
| P1-2 | mpv core shutdown 后不可恢复（`vo=gpu` 下关掉 mpv 窗口 → 之后每次 15s 超时，无日志无提示）；`Core` 与 bridge 线程成环，`MpvPlayer::drop` 永不执行（**窗口关闭路径为推断，未实机**） | `mpv.rs:600`（break）、`state.rs:141`（只 init 一次）、`state.rs:156` + `bridge.rs:183-187` + `mpv.rs:207`（环）、`mpv.rs:539-543` | 事件线程存活标志 + `play` 前检查（dead → `KERNEL_UNAVAILABLE`，既有码）；shutdown 时按「停线程 → terminate_destroy」顺序；`Weak<Core>` 破环；`yt_probe.mpv.ok` 反映实例存活 |
| P1-3 | 泵线程无 `catch_unwind`、无存活检测 → 线程死则 7 事件静默停发 | `bridge.rs:183-187` | 包裹事件处理；死时打 `[yt] bug …`；`last_event_at` 供 probe |
| P1-4 | `yt_play` 无串行化（并发 play 交叉 stop/loadfile/session） | `player.rs:189-242`（两次分别加锁 `:192-194` / `:205-211`） | `Core.play_lock: Mutex<()>` 持整个序列 |
| P1-5 | 契约「子进程并发 ≤3 / 线程池 N=4」服务端无约束 | `IPC.md:280`；`ytdlp.rs` 全篇无信号量 | `static SEM(n=3)`，超时口径不变 |
| P1-6 | `KERNEL-CONTRACT §6.1` 的 M1 验收用例（喂不存在视频 → 分类 `YTDLP_FAIL_UNAVAILABLE`）不存在 | `KERNEL-CONTRACT.md:152`；`tests/contract.rs:150-180` 只有纯函数；`DECISIONS §12.4` | 加一条（内核层注入 + 域层分类串联），进 `scripts/verify.sh` |
| P1-7 | `csp: null` + `ytdlp_path` 任意可执行（叠加即 RCE） | `tauri.conf.json:26`；`settings.rs:208-221`；`probe.rs:122-127`、`probe.rs:281-289` | 上 CSP 最小集；`ytdlp_path` 收紧到 basename/`--version` 校验 |
| P1-8 | 手改 `settings.json` 不再校验（`with_defaults` 只补默认）；`proxy` 逗号直通 `ytdl-raw-options`（换行被 `spec.validate` 挡） | `settings.rs:98-124`、`player.rs:42-52`、`spec.rs:78-80` | load 时按 `apply_patch` 同套键表归一，非法回默认 + 日志 |
| P1-9 | `yt_fetch_subs` 用 `std::env::temp_dir()`，绕过 `IPC.md §1`「一切落盘路径走 `safe_join`」 | `search.rs:216-232`；`IPC.md:38` | 改用 `data_root/cache/subs/`；或在契约里写明例外 |
| P1-10 | 两套闸门只查「名字存在」，结构面零覆盖（4 处实测破坏仍全绿）；且断言之「7 事件均被 emit」对 `yt-skip` 不成立 | §1.3 五个破坏实验；`ipc-contract.test.js:162`；`bridge.rs:43-45` | 键名集合比对（入参/出参/事件载荷）+ `match op` 分支逐条 + 措辞改「事件名出现」 |

### P2 · 可延后（记着，不挡车）

| 编号 | 问题 | 证据 |
|---|---|---|
| P2-1 | 锁内做 fsync：`library`/`history`/`settings` 的 `save_*` 都在持锁期（`library.rs:343/369/440`、`history.rs:60-74`、`settings.rs:519-526`），bridge 泵线程也会在事件处理里落盘（`bridge.rs:239/270/272`）→ 事件延迟抖动（不构成死锁，已核无嵌套）| 同上 |
| P2-2 | 每次现测 preflight 起一个不 join 的 DNS 线程（`probe.rs:93-101`）；`proxy_ok` 命中缓存时不校验缓存是哪条 proxy（`probe.rs:216-232`，正常路径由 `invalidate` 兜住） | 同上 |
| P2-3 | `geometry` / `pip` 在 M1 是孤儿能力（只 ack / 只设 `ontop`），无消费者 | `mpv.rs:526-536`、`bridge.rs:200-203`；契约冻结不删，M1.5 才有消费方；前端在 M1.5 前不许接 |
| P2-4 | `pause_primed` 只跳过一次初始回调，新 load 可能发假 `Paused(false)` | `mpv.rs:683-687` |
| P2-5 | 三个环境变量在 release 也可用（换 dylib / 换 vo / 换数据根） | `ffi.rs:91-95`、`mpv.rs:272`、`store.rs:50-54` |
| P2-6 | `kernel:loaded` 的 duration 在网络流/无视频流上可能为 0（实测 wav 0→11.52；视频 mp4 正常）；M2.5 的 m3u8 要小心 | `mpv.rs:621`、`bridge.rs:226` |
| P2-7 | `kernel:first-frame` = 「`FILE_LOADED` 后第 2 次 time-pos」，不是真的视频帧：实测**纯音频 wav 也发 `FirstFrame(173)`**；契约措辞是「首个有效视频帧」 | `mpv.rs:652-667`；§7 实测 ⑤；DECISIONS §12.2-4 已登记为口径 → 建议 M1.5 改判 `video-params/w>0` |
| P2-8 | `yt-time-pos` 实测 265–280ms（≈3.6–3.8Hz），契约写 4Hz | 实测；`mpv.rs:669-676` 的 250ms 门 + 事件抖动。可接受，别当 bug 修 |
| P2-9 | mpv 在进程内，无隔离：mpv 段错误 = 整个 app 死（M0 若用子进程则无此面）；契约冻结下接受 | 架构取舍，记进风险表 |
| P2-10 | 缩略图 / 头像未做（渐变占位），`thumbs/` 目录与 LRU 500 未落地 | `DECISIONS §12.2-9`；`DATA-MODEL.md:17` |
| P2-11 | `yt_add_source` 撞上限回 `YTDLP_FAIL_UNKNOWN` + `detail:"limit: sources<=200"`（靠前端 `describeError` 特判）——口径已登记，但错误码语义是脏的；真有人撞上就上 `LIMIT_EXCEEDED`（走 ADR） | `library.rs:317-321`、`errors.ts:108-110`、`DATA-MODEL.md:221` |

---

## 7. 我跑过的命令（可复现）

```
cargo test --offline -p nemo-kernel              → 9 passed
cargo test --offline -p nemotube --lib           → 59 passed
node tools/test/ipc-contract.test.js             → 绿（0 失败）
node tools/test/kernel-contract.test.js          → 绿（0 失败）

# 闸门盲区：把 tools/ docs/ src-tauri/src/ crates/nemo-kernel/ web/src/core 拷到 /tmp 后做 5 处破坏
# （键名 / 载荷键 / 错误映射 / 信封字段 / dispatch 分支改名）→ 两闸门仍全绿（§1.3）

# 内核行为实测（/tmp 独立 crate 依赖路径 nemo-kernel；NEMO_MPV_VO=null；libmpv 用仓内 target/Frameworks）
# ① 失败 URL：LoadFailed detail 含 [ytdl_hook]/end-file reason=…，len=304（§1.4）
# ② spec.ytdl=false 的本地 wav：仍然出现 [ytdl_hook] youtube-dl failed（§1.2）
# ③ A 必失败 URL + B 可播文件，延迟 300–1000ms 切换 ×12：无旧 LoadFailed/TimePos 误归属（§2.2）
# ④ mp4（320x240/5s）：Loaded{duration:5,320x240}；wav：Loaded{duration:0,0x0}，1.5s 后 media().duration=11.52（P2-6）
# ⑤ wav（无视频流）：FirstFrame{ms:173} 照发（P2-7）
```

临时物已清（`/tmp/nemo-gateprobe*`、`/tmp/nemo-arch-probe`、`/tmp/nemo-arch-target*`、`/tmp/nemo-arch-probe-*.{wav,mp4}`、本地 8123 端口的临时 http 服务）。仓内改动只有本文件。
