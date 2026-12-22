# NemoTube · M1 质量门验收（QA-REPORT）

| 项 | 内容 |
|---|---|
| 验收对象 | `bc29ef6`（M1：`crates/nemo-kernel/src/mpv.rs` · `src-tauri/src/**` 21 文件 · `web/src/**` 38 文件） |
| 验收人 | 严过关（测试工程师）· 任务 #1 |
| 基线（**我本人实跑**，非引用 README/lead 结论） | `bash scripts/verify.sh` → `EXIT=0`（详见 §1）· 全量单测 68 个 = 内核 9 + 后端 59 · 前端 **0** |
| 实测手段 | ① `verify.sh` 复跑；② 假 `cargo` 注入失败证伪闸门；③ 真 libmpv（`target/Frameworks`，`NEMO_MPV_VO=null`）本地 mp4 / 挂死 HTTP / **真 YouTube** 三路；④ 把 `bridge.rs`+`state.rs`+`domain/*` **只读引用**编进 `/tmp` 测试壳（mock/Wry 无窗口 App），驱动**真实事件状态机**；⑤ 无头 Chrome + Playwright 跑 mock 五态/a11y/键盘；⑥ 全部临时物在 `/tmp`，已删；**仓内业务代码与契约文档零改动** |
| 未验证到的（如实） | 见 §7「四态覆盖」——**目视截图未检查**（本会话无法读图、本机无 OCR，只做了 DOM + computed style 数值抽检）· `vo=gpu` 真窗口渲染未验（全程 `vo=null`）· 真实 Tauri 窗口内前端 ↔ 后端 invoke 联调未验（前端走 mock、后端走测试壳，两端各自实证）· 覆盖率数字未测（无 tarpaulin/grcov） |

---

## 0. 裁决（先行）

| 口径 | 裁决 | 一句话理由 |
|---|---|---|
| **内部 M1 里程碑**（「有没有一个跑得起来的 app」） | **可收（附条件）** | 真播放链路这次被自动化打通了：真 YouTube 首帧 6078ms、15s 看门狗、mock 五态、a11y 抽检均成立（§3 §4 §5）。条件：① `verify.sh` 两行必须改成 `check`（10 分钟，否则下次验收不可信）；② P1-1（切行竞态，真机 3 次复现 1 次）登记为 M1.5 **第一个**修复项；③ 前端测试框架立项（P1-3）。 |
| **可发布给真实用户** | **No-Go** | ① 37 命令里账号 8 条/评论 2 条/搜索增强 AI 是**占位回错误码**（§2.2）；② P1-1 在慢网下会从「1/3」变常态；③ 前端 0 自动化测试 + 闸门会掩盖失败；④ 画面是**独立 mpv 窗口**不是嵌进 Stage；⑤ 无缩略图 / 不换 Dock 图标 / 无安装包验证（devops 在做）。 |

**按我角色手册的评级规则（从 findings 推导，不手写结论）**：P0 = 0，**P1 = 3** → 判「**需返工**」。所以两句话必须连着读：*交付物成立（可运行的 app 是真的），质量门是开的（3 项 P1 未清）*。若团队规则是「P1≥3 不得结项」，那 M1 结项也应判 No-Go —— 但其中两项是小时级（P1-2 两行代码，P1-1 需要内核事件带 load id），不构成重做。

---

## 1. `bash scripts/verify.sh` 亲自复跑（`bc29ef6`，2026-12-22 14:0x）

```
== 1/5 nemo-kernel 单测 ==          running 0 tests / 0 passed   ← 见 P1-2：tail -4 只截到 Doc-tests 块
== 2/5 G3 内核契约闸门 ==            ✅（10 op 均有调用点 · 8 事件全在 bridge.rs · 0 失败）
== 3/5 IPC 契约闸门 ==               ✅（37/37/37/37 · 12/12/12 · 7/7/7 · events.ts 无 kernel: · 7 事件均被 emit）
== 4/5 后端单测（nemotube --lib） ==  test result: ok. 59 passed; 0 failed; 0 ignored
== 5/5 前端构建 ==                   ✅ tsc + vite build（64 modules，js 371.21 kB / css 56.46 kB，593ms）
✅ 全部通过                              EXIT=0
```

**但我复跑完单独核了第 1 步的真实数量**（`cargo test --offline -p nemo-kernel`）：

```
Running unittests src/lib.rs   → running 0 tests / 0 passed
Running tests/contract.rs      → running 9 tests / 9 passed        ← 9 是真数
Doc-tests nemo_kernel          → running 0 tests / 0 passed        ← verify.sh 的 tail -4 只显示这一块
```

即 `verify.sh` 的输出**恒显示「0 passed」**，与 README 写的「9 passed」不一致 —— 数字是被 `tail -4` 截出来的假象，不是测试退化。这条不影响正确性，但验收报告里的数字必须是可核的。

---

## 2. 测试清点：68 个单测到底测了什么

### 2.1 分布（`grep -c '#\[test\]'`，逐文件）

| 层 | 文件 | 用例 | 性质 |
|---|---|---|---|
| 内核 | `crates/nemo-kernel/tests/contract.rs` | 9 | 契约卡数（10 op/8 事件/4 码）、`MediaSpec` 校验/往返、detail 脱敏、ffi 候选顺序、**纯函数** |
| 后端 | `domain/url.rs` 8 · `domain/ytdlp.rs` 7 · `domain/settings.rs` 7 · `domain/library.rs` 7 · `store.rs` 5 · `domain/player.rs` 5 · `domain/probe.rs` 4 · `error.rs` 3 · `domain/search.rs` 3 · `model.rs` 2 · `domain/enhance.rs` 2 · `domain/account.rs` 2 · `domain/{mod,history,favorites,comments}.rs` 各 1 | 59 | **都是纯函数 / 落盘 / 映射表 / 解析** |
| **前端** | `web/package.json` 无 `test` 脚本，无 devDependencies 测试框架 | **0** | —— |

### 2.2 风险对照：哪些高风险路径**一行测试都没有**（我逐条核过）

| 高风险路径 | 有测试吗 | 证据 | 我的弥补 |
|---|---|---|---|
| `yt_play → 内核 → yt-play-state/yt-time-pos/yt-error` 整链 | **没有**（`player::play` 只测了 4 个纯函数：ytdl_format / proxy 红线 / resume / resolve_vid） | `domain/player.rs:364-500` 只有 5 个 `#[test]`，`play()`（121-243 行）零断言 | ✅ §3.3 真 YouTube 跑通 |
| `bridge.rs` 事件状态机（431 行：loaded/first-frame/time-pos/paused/eof/load-failed + 节流 + 5s 写 history） | **没有**（`bridge.rs` 全文 0 个 `#[test]`；`handle_event` 等 6 个函数是私有的、参数是 `&AppHandle` → 仓库内不可测） | `grep -c '#\[test\]' src-tauri/src/bridge.rs` = 0 | ✅ §3.4 用 /tmp 壳驱动真 `bridge.rs` |
| 切行/切源竞态（`yt_stop` 与在途事件、旧 load 迟到事件） | **没有** | 内核 `epoch` 只在看门狗里被读：`grep -n epoch crates/nemo-kernel/src/mpv.rs` → 仅 `558` 行；`event_loop`（588-733）**从未读 epoch** | ✅ §3.5 **真机复现**，见 P1-1 |
| 15s 无首帧看门狗 | **没有** | `first_frame_watchdog`（`mpv.rs:547-585`）0 测试 | ✅ §3.2 挂死 HTTP 实测 |
| 12 错误码的实际触发面 | 只有 `classify_stderr` 的 4 个桶有测（`ytdlp.rs:266-330`） | 见下表 | ✅ §3.4 覆盖 3 个运行时映射 |
| `settings` patch 校验 | **有**（7 个用例覆盖 section 白名单 / account 禁写 / 枚举 / 数值区间 / 不可执行路径 / 未变更不落盘） | `settings.rs:504-543` + `apply_patch` 白名单（406-470） | 抽检通过，无发现 |
| 评论旁路不污染播放状态机 | **有**（`comments.rs:42-52`） | `comments::list/replies` 只回 `Result`，无 `emit`（全文无 `EV_` 引用） | 通过 |
| cookie/token 脱敏与日志不打敏感值 | **有**（`error.rs:188-197`） | 实测见 §3.4 S6：Cookie/Authorization 行整行丢弃，URL 去 query | 通过；但见 P2-6（detail 直接进 UI） |
| 路径穿越（`safe_join`） | **有**（`store.rs:329-338`，7 组输入）；唯一调用点在 `enhance.rs:33` 且 vid 先过白名单 | `grep -rn safe_join` → 仅 1 处调用 | 通过 |
| 命令 panic 兜底 | **没有**（`commands.rs:21-41` `run()` 的 `catch_unwind` 零测试；`spawn_blocking` + `JoinError` 两支都没触发过） | `commands.rs` 0 个 `#[test\]` | ⚠️ 仍未验证（见 §7） |
| 37 条命令的入参契约 | 只有「名字在不在」的闸门（`tools/test/ipc-contract.test.js` 数 37/12/7）；**不校验参数名/类型/出参形状** | 该脚本 167 行，逐条 `includes()` | 见 P2-4 |

### 2.3 12 个错误码的 M1 真实触发面（`grep -rn "codes::<X>"`，排除 `error.rs` 与测试）

| 码 | 生产点 | M1 可达？ | 备注 |
|---|---|---|---|
| `URL_INVALID` | 8 个文件 22 处 | ✅ | `resolve_vid`/`parse_url`/评论/收藏等 |
| `YTDLP_MISSING` | `ytdlp/probe/player/search` | ✅ | yt-dlp 不在 PATH 时 |
| `YTDLP_FAIL_BOT` | `ytdlp::classify_stderr` | ✅ | **私密视频的 yt-dlp 文案含 "sign in" → 被判成 BOT**（`ytdlp.rs:266-282` 有测试**故意锁定**此优先级，称按 IPC §4.2）→ 用户看到的文案是「被 bot 拦截」，不是「私密视频」（P2-5） |
| `YTDLP_FAIL_UNAVAILABLE` | `classify_stderr` | ✅ | |
| `YTDLP_FAIL_UNKNOWN` | 33 处 | ✅ | 也是 panic/JoinError/写盘失败的兜底码 |
| `PROXY_UNREACHABLE` | `ytdlp/player` | ✅ | preflight ≤1s（缓存 60s） |
| `NETWORK` | `ytdlp/account/comments/search` | ✅ | M1 大量是「占位」的载体 |
| `MPV_NO_FIRST_FRAME` | **只在 `bridge.rs` 1 处** | ✅ | 契约冻结的 15s 看门狗码；§3.2/§3.4 S3 实测触发 |
| `MPV_UNAVAILABLE` | `bridge/player` | ✅ | libmpv 缺失 |
| `AI_NOT_CONFIGURED` | `account.rs` | ✅ | 未配置 → 直接回，不触网（有据） |
| `AUTH_REQUIRED` | `account.rs` | ✅ | 未登录时 3 条 account 命令 |
| `AUTH_FAILED` | **0 处引用**（`error.rs:24-25` `#[allow(dead_code)]`） | ❌ **M1 不可能产生** | 契约闸门只数「12 个常量在不在」，不查有没有生产点 → 闸门绿灯≠可达（P2-4） |

---

## 3. 实证（这节是我这次的主要产出）

### 3.1 内核层：本地 mp4 真播（`NEMO_MPV_VO=null`，320x240/4s）

`cargo run --offline -q --example mpv_smoke -p nemo-kernel -- http://127.0.0.1:8765/test.mp4` → **EXIT=0**

```
[    0ms] Ready
[  228ms] Loaded { duration: 4.0, width: 320, height: 240, vcodec: "H.264...", acodec: "AAC..." }
[  228ms] TimePos { pos: 0.0 }
[  285ms] FirstFrame { ms: 285 }            ← FILE_LOADED 后第 2 次 time-pos（黑帧跳过）成立
[  486ms] TimePos { pos: 0.267 } …（250ms 节流，4Hz 成立）
[ 4157ms] Eof
```

### 3.2 内核层：15s 无首帧看门狗（本地挂死 HTTP：收下请求永不回响应）

```
[ 15044ms] LoadFailed { code: NoFirstFrame, detail: "no-first-frame after 15000ms; [ytdl_hook] playlist hook" }
```

对应 `mpv.rs:547-585`。**结论：看门狗真实生效**，超时 15000ms + 44ms；detail 带前缀且过 `collect_detail`。

### 3.3 全链路：真 YouTube（`yt_play` → 内核 ytdl → bridge → 前端事件），**本次首次自动化跑通**

手段：`/tmp` 测试壳编进**真实** `bridge.rs` / `state.rs` / `domain/*` / `store.rs` / `model.rs`（`#[path]` 只读引用，一行不改），配真 `MpvPlayer` + 真 `domain::player::play`，代理 127.0.0.1:7890，`max_height=480`。

```
[mpv] ready (kernel:ready)
[mpv] loadfile youtube.com/watch vid=dQw4w9WgXcQ ytdlp=1 start_at=None proxy=true max_height=480
yt_play → ok {"started":true}
[  503ms] yt-play-state {"phase":"resolving","vid":"dQw4w9WgXcQ"}
[mpv] loaded 854x480 dur=213.0s vcodec=Alliance for Open Media AV1 acodec=Opus
[ 6539ms] yt-play-state {"first_frame_ms":6078,"media":{...},"phase":"playing","vid":"dQw4w9WgXcQ"}
[ 6539ms] yt-time-pos {"duration":213.0,"pos":0.04,…}   → 之后 4Hz
--- stop ---
history.json = { "items": [ { "vid": "dQw4w9WgXcQ", "watched_s": 6, "dur": 213, "at": … } ] }
```

**结论**：`yt_play → 内核 → yt-play-state{resolving→playing, first_frame_ms} → yt-time-pos → yt_stop 写 history` 整链**成立**（DECISIONS §12.4 那条「缺一次点击级联调」的技术风险，在**后端+内核侧**已被我消掉；剩的是真实 Tauri 窗口里前端收事件这一段，见 §7）。顺带确认：`yt-time-pos` 在首帧之前就会发（pos 0.0），前端 `play/timepos` 只更新 pos/duration 不动 phase（`state.ts:500-507`），不会误报「正在播放」。

### 3.4 bridge 状态机（真 `bridge.rs` 代码，注入合成 `KernelEvent`）

| 场景 | 注入 | 实测 emit 序列 | 判定 |
|---|---|---|---|
| S1 正常整链 | Loaded → FirstFrame(285) → TimePos(12.5) → TimePos(13.0) → Eof | `yt-play-state{playing,first_frame_ms:285,media{...}}` → `yt-time-pos{pos:12.5}` → `yt-play-state{stopped}`；history.json `watched_s:1122, dur:1122`（eof 记到片尾）；第二个 TimePos 被 200ms 节流吃掉 | ✅ |
| S3 看门狗 | LoadFailed{NoFirstFrame,"no-first-frame after 15000ms…"} | `yt-error{code:"MPV_NO_FIRST_FRAME"}` + `yt-play-state{stopped}` | ✅ 12 码映射正确（仓库内无测试） |
| S4 Eof 之后迟到事件 | TimePos(99) / FirstFrame(1) | **空** | ✅ |
| S5 无 active 的 LoadFailed | LoadFailed{LoadFailed} | **空** | ✅ |
| S6 detail 脱敏 | `Cookie: SID=… Authorization: Bearer …` + 带 query 的 googlevideo URL + `http error 403` | `yt-error{code:"YTDLP_FAIL_BOT", detail:"http error 403"}`（**整行含 cookie 的都被丢弃**，无 token、无 query） | ✅ |
| **S2 旧 load 迟到 LoadFailed** | session 已是 B/active，注入 A 的失败 | `yt-error{code:"YTDLP_FAIL_BOT",detail:…,vid 是 B 的 title}` + `yt-play-state{stopped, vid:"BBBBBBBBBBB"}`，**`session.active` 被置 false**；随后 B 的 FirstFrame/TimePos **全部被丢弃（空）** | ❌ **P1-1** |

### 3.5 真机复现 P1-1：A 还在解析时点 B → B 被 A 的迟到错误打死

同一个 `/tmp` 壳，真 mpv + 真 yt-dlp + 真 YouTube。A=`dQw4w9WgXcQ`，`delay` ms 后点 B=`jNQXAC9IVRw`：

```
=== delay=1200（失败）===
[ 1208ms] play B=…（A 仍在解析期内切换）
[ 1715ms] yt-play-state {"phase":"resolving","vid":"dQw4w9WgXcQ"}
[ 1715ms] yt-play-state {"phase":"resolving","vid":"jNQXAC9IVRw"}
[11273ms] yt-error {"code":"YTDLP_FAIL_UNKNOWN","detail":"…youtube-dl failed: unexpected error occurred… end-file reason=error -17 unrecognized file format"}
[11273ms] yt-play-state {"phase":"stopped","vid":"jNQXAC9IVRw"}      ← 打死的是 B
[mpv] load-failed ignored (no active session) code=MPV_NO_FIRST_FRAME ← B 的看门狗报错又被丢掉
RESULT: B reached playing = false; session.active=false

=== delay=300 / delay=2500（两次都成功）===
RESULT: B reached playing = true; first_frame_ms=2245 / 2568
```

**3 次复现 1 次**。失败形态与 S2 同源：`mpv` 的 `END_FILE(reason=error)` 属于 A 的 load，但内核事件**不带 load 身份**（`event_loop` 不读 `epoch`），`bridge::on_load_failed` 只看 `session.active`（`bridge.rs:405-414`）→ 误判成 B 失败 → 把 B 的 session 关掉 → B 的视频就算在 mpv 里继续加载/播放，前端也**再也收不到 playing/time-pos**（进度条冻结、无「正在播放」），还弹一张 B 的错误面板。

**这条同时是契约违规**：`docs/KERNEL-CONTRACT.md:80` 明写「每次 `play` 递增 `load_seq`，旧 load 的迟到事件按序号丢弃」；`mpv.rs:188-189` 的注释也这么写，但 `grep -n epoch crates/nemo-kernel/src/mpv.rs` 只有看门狗（558 行）在读 → **事件侧没实现**。

---

## 4. 前端（mock 模式，无头 Chrome + Playwright，1440×900）

### 4.1 五态（`web/src/core/mock.ts`，`?fail=` 钩子注入错误）

| 态 | 触发 | 实测 DOM/文案 | 判定 |
|---|---|---|---|
| 空/列表态 | 冷启动 | 24 条 `.vrow`；空态文案带下一步 CTA（`Stage.tsx:161-208`：无源→「添加订阅源」按钮 / 无未读→「看全部」） | ✅ |
| 解析中 | 粘贴链接起播 | overlay `解析中… 正在通过 yt-dlp 解析视频直链` + `.nowbar` 同时出现 | ✅ |
| 播放中 | 等 ~1.4s | `正在播放 … 1920×1080 · h264/aac · 首帧 760ms · 直连 · 00:01 / 12:36` | ✅ |
| 暂停 | Space | `已暂停 / 按空格继续播放`；再 Space 回到 playing | ✅ |
| 错误 | 剪贴板 `…&fail=noframe` | `.err-card` role=alertdialog：`播放失败 / MPV_NO_FIRST_FRAME / 15 秒内没有拿到第一帧画面：请重试，或检查代理 / 网络 / 详情：… / 目标：… / 重试 · 复制日志路径 · 关闭`；**焦点自动落到「重试」** | ✅ |
| 结束/返回 | Esc | overlay 消失、列表 24 行、滚动位置保留（Stage 常驻） | ✅ |
| 键盘 | ←/→ | `00:01 → 00:12`（±10s） | ✅ |

### 4.2 无障碍抽检（数值，不是形容词）

| 项 | 实测 | 判定 |
|---|---|---|
| 可聚焦元素命名 | 79 个可聚焦元素，**0 个无名**；48 个 `<button>` 全有 aria-label 或文本 | ✅ |
| 图标 | 72 个 `<svg>` **全部**带 `aria-hidden`（图标库 `Icon.tsx` 是内联 SVG，**无 emoji 图标**） | ✅ |
| 焦点可见（Tab 前 6 跳） | 全部 `outline: solid 2px rgb(184,64,10)`（品牌色 2px 外框） | ✅ |
| 文档语义 | `lang="zh-CN"`、`title="NemoTube"`、4 个 landmark、2 个 `<h2>` | ✅ |
| 对比度（light，computed style 实算） | 标题 15.46 / 副标 7.11 / 元信息 **4.87** / vrail 14.64；字号 13/12/11px | ✅（4.5 以上）；11px 元信息偏小 → P2-8 |
| 对比度（dark，跟随系统） | 16.07 / 8.23 / **5.84** / 15.43 | ✅ |
| 设置面板 | `role=dialog aria-modal=true aria-label=设置` | ✅ |
| tab 顺序 | vrail 域 → 皮肤 → 明暗 → 设置 → …（合理） | ✅ |
| 全局快捷键不打字 | `isTypingTarget` + `isInteractiveTarget` 双保险（`App.tsx:19-71`） | ✅ |
| 搜索框焦点指示 | **computed `outline: none 0px`，`box-shadow: none`** → 聚焦无可见变化 | ⚠️ P2-2 |
| `aria-live` 区域 | 只在 toast 内（`Toast.tsx:31/50/69`），**播放状态切换本身不播报**（`.player-overlay` 是 role=region） | ⚠️ P2-7 |
| 错误面板焦点 | `role=alertdialog` 但**无 `aria-modal`、无焦点陷阱**，Tab 可跑出面板 | ⚠️ P2-3 |
| 行内交互嵌套 | `VideoRow` 是 `role=button` 的 `<article>`，内部嵌 `<button>`（收藏）——ARIA 不允许 button 嵌套交互元素 | ⚠️ P2-3 |

### 4.3 P0 团队级规则扫描（`grep` 过）

| 规则 | 结果 |
|---|---|
| 禁止 emoji 作为功能图标 | **无违规**。emoji/dingbat 块扫描 117 命中中 **115 是注释**、2 处是**文案里的字符**（`Stage.tsx:189` 空态提示「点 ☆ 收藏」、`CommentDrawer.tsx:339` 徽标「♥ 作者」）→ 不是控件图标，判 P3（文案与真实 SVG 图标不一致） |
| 禁止紫→粉渐变 | 无。唯一 `#7c3aed` 在 `app.css:251` 的 `.a4{background:…}`（头像纯色，非渐变） |
| 禁止 AI 模板味 | `Welcome to` / `Lorem ipsum` / `Sign up today` / `Get started` **0 命中**；空态/错误文案是具体的中文句子（如「15 秒内没有拿到第一帧画面：请重试，或检查代理 / 网络」） |

### 4.4 响应式 / 溢出（只量文档级）

`scrollWidth == clientWidth` 于 1440 / 1024 / 960 / 375 全部成立（无文档级横向滚动）。**内部裁切/重叠未目视**（见 §7）。

---

## 5. 安全基线（M1 面很窄，逐条抽检）

| 项 | 实测 | 判定 |
|---|---|---|
| 命令注入 | `yt-dlp` 走 `Command::new` + 数组参数（`ytdlp.rs:51`），目标前有 `--`（`ytdlp.rs:256-257`），全仓无 `sh -c`（`grep '"sh"\|/bin/sh'` 只命中测试） | ✅ |
| 前端注入 | `grep dangerouslySetInnerHTML\|innerHTML\|eval(\|new Function web/src` → 0 命中（唯一一行是注释承诺）；评论正文纯文本渲染 | ✅ |
| CSP | `tauri.conf.json:26` `"csp": null` —— 无远程内容、无 innerHTML 的情况下风险低，但等于把唯一一道保险关了 | ⚠️ P2-9（建议：给一条 `default-src 'self'` 起步的 CSP） |
| Tauri 权限面 | `capabilities/default.json`：只有 `core:default` + fullscreen 两条；**无 shell / fs / http 插件** | ✅ 权限面极小 |
| 凭据/日志 | M1 不落 token（`account.rs:41`）；`sanitize_detail` 丢 Cookie/Authorization 行、去 query（实测 §3.4 S6） | ✅ |
| 路径穿越 | `safe_join` 唯一调用点 + vid 白名单（§2.2） | ✅ |
| 越权 | 不适用（单机单用户、无账号数据） | —— |
| 依赖高危 | 未跑 `npm audit`（前端只 3 个运行时依赖，未联网前不臆断） | ⚠️ 见 §7 |

---

## 6. 缺陷清单（P0 = 0）

### P1（3 条 → 「需返工」）

**P1-1 切行竞态：A 还在解析时点 B，B 会被 A 的迟到 `load-failed` 打死（真机可复现，3 次里 1 次）**
- 复现：`/tmp` 壳（已删）真 mpv + 真 yt-dlp：`play(A)` → 等 1200ms → `play(B)` → 约 11s 后 `yt-error{YTDLP_FAIL_UNKNOWN}` + `yt-play-state{stopped, vid:B}`，`session.active=false`，B 的 `FirstFrame`/`TimePos` 全被丢；连看门狗都打印 `load-failed ignored (no active session) code=MPV_NO_FIRST_FRAME`。
- 根因：`crates/nemo-kernel/src/mpv.rs:588-733` `event_loop` **不读 `epoch`**（`grep -n epoch mpv.rs` 只命中 558 行看门狗），事件不带 load 身份；`src-tauri/src/bridge.rs:405-414` `on_load_failed` 只判 `session.active`，而 `domain/player.rs:205-211` 在 `dispatch_op("play")` **之前**就把新 session 置 active=true（把窗口拉到最大）。
- 违反：`docs/KERNEL-CONTRACT.md:80`「每次 play 递增 load_seq，旧 load 的迟到事件按序号丢弃」。
- 建议修法（两条一起）：`KernelEvent` 带 `seq/epoch`（或 `Event{seq, kind}`），`bridge` 比对 `session.seq`；`player.rs` 把 `active=true` 挪到 `kernel.play()` 成功之后（并让 `on_load_failed` 校验 seq）。

**P1-2 `verify.sh` 第 1、4 步不校验退出码 → 单测全挂仍打印「✅ 全部通过」且 exit 0**
- 实证（假 `cargo` 恒 exit 101 复刻 `verify.sh:17` 原文）：

```
== 1/1 nemo-kernel tests (verify.sh line 17 verbatim) ==
fake cargo failing: test --offline -p nemo-kernel
全部通过 (MASKED: cargo exited 101)
SCRIPT_EXIT=0
```
- 根因：`scripts/verify.sh:17` 与 `:26` 是 `cargo test … | tail -N`，**既不用 `check` 也不看 `$?`**；`fail=1` 只在 `check()` 里设（`:10-14`）。只有 2/3/5 步会被抓住。
- 修复：两行改成 `check "cargo test -p nemo-kernel" cargo test --offline -p nemo-kernel`（输出另存变量再打印末尾 N 行）；顺带把第 1 步的 `tail -4` 改成 `grep "test result"`，否则日志恒显示 0 passed（§1）。

**P1-3 前端 0 自动化测试，而它握着 1.6k 行状态机**
- `web/package.json:6` scripts 只有 `dev/build/preview/typecheck`，无测试框架；`web/src/store/state.ts` 568 行（reducer：`applyPlayState` / `play/timepos` / `play/error` / `autoplay`）+ `store.tsx` 1088 行（actions + 7 个事件订阅）零断言。
- 这次我是用 Playwright 手跑覆盖了五态（§4.1），但这不可回归、不在门禁里。建议最低配：`vitest` 只测 `state.ts` 的 reducer 纯函数（起播/重连/错误/停止/连播）+ 一条 `store` 的 mock 事件驱动用例。

### P2（9 条，登记后可交付，但建议趁 M1.5 一起处理）

| # | 问题 | 证据 / 复现 | 建议 |
|---|---|---|---|
| P2-1 | 播放中点「正在播的那一行」= 暂停，**不会把已关闭的播放面打开** | `store.tsx:352-361`；复现：播放中 Esc → 点同一行 → 只暂停、无 overlay，必须点 nowbar 的「展开播放面」 | 若 overlay=false，同 vid 点击应先重开播放面 |
| P2-2 | 搜索面板输入框聚焦无可见指示 | Playwright computed：`outline: none 0px`, `boxShadow: none`；`SearchPalette` input 有 aria-label/aria-controls 但无 focus-visible 样式 | CSS 加 `:focus-visible` 描边 |
| P2-3 | 错误的 ARIA 语义：`role=alertdialog` 无 `aria-modal`、无焦点陷阱；`role=button` 的 `<article>` 内嵌 `<button>` | `ErrorPanel.tsx:29`、`VideoRow.tsx:66-126` | 要么加 `aria-modal`+焦点陷阱，要么改成 `role=region aria-live=assertive`；行改成 `role=listitem` + 内部显式按钮 |
| P2-4 | 契约闸门只数「个数」，不查「谁在产生/参数对不对」 | `tools/test/ipc-contract.test.js` 全篇 `includes()`；后果：`AUTH_FAILED` 0 生产点、参数名/出参形状写错都拦不住 | 闸门补：每个码至少 1 处生产点；每条命令的入参键与 IPC.md 对照 |
| P2-5 | 私密视频被判成 `YTDLP_FAIL_BOT`，用户文案会误导 | `ytdlp.rs:266-282`（有测试锁定）+ `ytdlp.rs:158-166`（"sign in" 先命中） | 契约层面确认；若不能改码，至少 `errors.ts` 的 BOT 文案要覆盖「私有/需登录」两种可能 |
| P2-6 | `yt-error.detail` 原样进 ErrorPanel（含 mpv/yt-dlp 日志碎片） | 实测 §3.5 的 detail 里是 `actors#exporting-youtube-cookies for tips…` 这类残句 | 可按 code 裁剪：只给「最后一行 + 去掉 `[ytdl_hook]` 前缀」 |
| P2-7 | 播放状态变化不被读屏播报 | 只有 toast 有 `aria-live`；`.player-overlay` 是 `role=region` | 加一个 `aria-live=polite` 的状态行（「正在解析 / 正在播放 / 已暂停」） |
| P2-8 | 元信息字号 11–12px | computed `fontSize: 11px / 12px`（`.vrow .m`、`.vrow .s`） | 桌面可接受，但 11px 建议提到 12px |
| P2-9 | `csp: null` | `src-tauri/tauri.conf.json:26` | 起一条 `default-src 'self'` 的 CSP |

### P3（登记）

- `Stage.tsx:176/180/189/193` 的空态提示用 `☆` / `↻` 字符，而真控件是 SVG 图标（`CommentDrawer.tsx:339` 的「♥ 作者」同）——一致性小瑕疵。
- `NEMO_MPV_DEBUG_LOG=0` 也会打开调试日志（`mpv.rs:609` 用 `is_some()` 判断）——测试期噪音。

---

## 7. 四态覆盖（每次评审必填）

| 检查面 | 状态 | 说明 |
|---|---|---|
| `verify.sh` 五步 + 单测清点 | **检查过，无问题**（数字核实后 9+59 与 README 一致） | §1 §2.1 |
| 内核真播放（本地 mp4）+ 首帧定义 + 4Hz 节流 | **检查过，无问题** | §3.1 |
| 15s 看门狗 | **检查过，无问题**（15044ms，码映射正确） | §3.2 §3.4 S3 |
| `yt_play → 内核 → 事件` 整链（真 YouTube） | **检查过，无问题** | §3.3 |
| bridge 状态机的 happy / eof / 无 active / 脱敏 | **检查过，无问题** | §3.4 S1/S4/S5/S6 |
| 切行竞态 | **发现未解决（P1-1）** | §3.5 |
| `verify.sh` 失败传播 | **发现未解决（P1-2）** | §6 |
| 前端状态机可回归性 | **发现未解决（P1-3）** | §6 |
| 前端五态 / 键盘 / 错误面板 | **检查过，无问题**（mock 驱动） | §4.1 |
| a11y 抽检（命名/焦点/对比度/语义） | **检查过，有 3 条 P2 未解决** | §4.2 |
| P0 团队规则（emoji / 紫粉渐变 / 模板味） | **检查过，无问题** | §4.3 |
| 安全基线（注入 / 权限面 / 脱敏 / 穿越） | **检查过，有 1 条 P2 未解决（CSP）** | §5 |
| **目视（截图）验收** | **未检查** | 本会话无法读图，本机无 OCR；只做了 DOM + computed style 数值抽检，**没有**按 375/834/1440 存档截图 → 视觉缺陷（裁切、重叠、留白、模板感）**不能凭我这份报告下结论**，需要有人看图（设计/主理人） |
| `vo=gpu` 真窗口渲染（黑屏/首帧） | **未检查** | 全程 `vo=null`。SPIKE 说 gpu 窗口首帧是黑帧 → `FirstFrame` 判在第 2 次 time-pos 正好绕开，但**窗口是否真的出画**没人验过 |
| 真实 Tauri 窗口内前端 ↔ 后端 invoke + 7 事件订阅 | **未检查** | 前端用 mock 验、后端用 `/tmp` 壳验；`subscribeEvents` 在 Tauri 里走 `listen()` 的那条路径未实跑 |
| 命令 panic 兜底（`catch_unwind` / `JoinError`） | **未检查** | 没有注入 panic 的手段（要改仓内代码，越界） |
| 覆盖率数字 | **未检查** | 无 tarpaulin/grcov，不编数字 |
| 拖拽进度条 / 音量滑块 / 全屏 F / 设置面板逐项 / 评论抽屉 | **未检查** | 时间盒内只跑了主流程（这 5 项是 mock 里可点、但我没逐项断言） |
| `npm audit` / 安装包（devops 在做） | **未检查** | 不在本次时间盒 |

---

## 8. 建议要改 Top5（按性价比）

1. **`verify.sh:17` / `:26` 改成 `check`（并去掉尾巴只截 4 行）** —— 2 行，10 分钟，恢复「验收可信」这个前提。顺手把第 1 步输出改成 `grep "test result"`，别让日志恒显示 0 passed。
2. **给 `KernelEvent` 加 load 身份（seq），`bridge` 按 seq 丢弃迟到事件；`player.rs` 把 `active=true` 挪到 `kernel.play()` 成功之后** —— 直接消掉 P1-1（切行 1/3 失败）并补上 KERNEL-CONTRACT §op play 那条「load_seq」契约。改完用我 §3.5 的时序当回归用例（delay=1200ms 必红→必绿）。
3. **`web` 加 `vitest`，先只测 `state.ts` 的 reducer（`applyPlayState` / `play/timepos` / `play/error`）** —— 5 个用例就能把「迟到的旧 vid 事件一律丢弃」这条关键守卫锁住（现在只有注释在守）。
4. **补一枚「12 码可达性」闸门** —— 在 `tools/test/ipc-contract.test.js` 里加：每个码除常量外至少有 1 处生产点（`AUTH_FAILED` 要么标注 M2.5 例外，要么删）。这能把「闸门绿灯但码不可达」这类假绿堵死。
5. **前端三条小修**：搜索框 `:focus-visible` 描边；`ErrorPanel` 补 `aria-modal` + 焦点陷阱（或降级成 `role=region aria-live`）；`playVideo` 在 `overlay=false` 且同 vid 时先重开播放面而不是直接暂停。

---

## 9. 回归集沉淀建议（进 `tests/regression/`，本轮我未落盘——边界只允许写本文件）

| 用例名 | 对应缺陷 | 形式 |
|---|---|---|
| `regression/m1-switch-load-seqs` | P1-1 | `/tmp` 壳里的 S2（桥层，确定性）+ §3.5 真机时序（集成，容差重试 8 次至少 6 次过） |
| `regression/m1-verify-gate-propagates` | P1-2 | shell：假 `cargo` 恒 101 跑 `verify.sh`，断言 exit≠0 |
| `regression/m1-play-state-reducer` | P1-3 | vitest：旧 vid 的 stopped / paused / timepos 一律不改变当前状态 |
| `regression/m1-watchdog-15s` | §3.2 | 挂死 HTTP 服务器（永不回响应）→ 断言 `LoadFailed{NoFirstFrame}` 且 elapsed ∈ [14900, 16500]ms |

---

## 10. 一句话给主理人

**「M1 交付的是真东西」有证据了**（真 YouTube 6.1s 首帧、15s 看门狗、mock 五态、a11y 抽检、脱敏、注入面干净）；**「M1 的质量门还开着」也有证据**（切行 3 次复现 1 次、verify.sh 会吞失败、前端 0 测试）。内部里程碑**可收**（先花 10 分钟修 verify.sh + 登记 P1-1/P1-3），**发布给真实用户 No-Go**（占位命令太多 + P1-1 在慢网会变常态 + 无安装包验证）。
