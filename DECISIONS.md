# NemoTube · 开工决策台账（DECISIONS）

| 项 | 内容 |
|---|---|
| 版本 | **v1.3 · 2026-12-22**（v1.0 冻结；12:1x 追加 D-18、D-19；**12:18 D-19 修订 1 = 加评论**；**12:40 D-19 修订 2 = spike 三条全绿**；**13:07 mpv 首帧补验（黑帧发现，SPIKE ⑤）**；**13:11 追加 D-20 = libmpv 交付形态对齐小丑鱼**；**13:2x D-19 修订 3 = 契约正文 v1.1 落字**（§10）；**13:3x 追加 D-21 = 直连引擎改 Rust 重写、Go sidecar 取消**（§11）） |
| 拍板人 | **Sean**（2026-12-22，原话：「按建议全定」）—— 对象 = `nemotube-pre-coding-decisions.md` 的 7 条 P0 + 9 条 P1 + 5 条旧账 + 6 条勘误 |
| 效力 | 本文 + `docs/IPC.md` + `docs/KERNEL-CONTRACT.md` + `docs/DATA-MODEL.md` 四份 = **M0 开工的契约包**；与旧文档冲突以这四份为准 |
| 落地 | 新建契约包：本文 + `docs/` 4 份契约（IPC / KERNEL-CONTRACT / kernel-contract.json / DATA-MODEL）+ 5 份 fixture；回改 4 份基线文档（§5 清单）；备份在 `.backup/2026-12-22/` |
| 变更 | 之后改任何一条：加一行「D-xx 修订」+ 版本 +1，并同步落点文件 |

---

## 0. 融合路线（回答「全新 app 还是现在就并进小丑鱼」）

**都不是二选一——既定三阶段（设计报告 v2 A1/A2，本次确认不改）：**

| 阶段 | 时间 | 做什么 | 小丑鱼仓库 |
|---|---|---|---|
| **A · 独立成型**（现在 → M0–M4） | 12-22 → 约 3.5 周 | 新建独立仓 `XiaoluD/nemotube`：`crates/nemo-kernel` 1.0 + 契约 + 视频域壳。bundle id `top.wusi321.nemotube`，数据根 `top.wusi321.nemotube/` | **一行不改** |
| **B · 契约对照验收** | 2027-02 上旬（D3 窗口），1–2 人日 | 小丑鱼把 `src-tauri/src/mpv/*` 换成依赖 `nemo-kernel`；跑现有 181 项闸门 + 真机探针；全绿 = 契约 1.0 等价；可回退到旧 mpv 目录 | 只替换 mpv 模块 |
| **C · 单壳挂域**（发 Nemo 3.0） | +3–5 人日 | 小丑鱼外壳加域轨道「视频 / 直播」；`yt_*` 并入同一 builder；`tube/` 迁入 `top.wusi321.nemo/tube/`；feature flag 可隐藏视频域 | 加域，不改现有 |

**为什么现在不并进去**：小丑鱼是 52.5k 行 / 181 道闸门 / 月 359 commit 的活产品，三套前端栈、bus factor=1；今天往里塞第二个域，等于把「上线中」和「从 0 到 1」两件事绑同一个发布节奏，任何一边出事两边停。Phase A 只共享两样东西（Day Glass tokens 只读拷贝 + 内核契约），把耦合压到 Phase B/C 两个可停可回退的小窗口里。**Phase C 的形态已锁**：一个 Nemo、一个 `.app`、一个 bundle id（`top.wusi321.nemo`）、一个进程、两个域——所以 Phase A 的每个命名（`yt_` / `tube.*` / `tube/`）都是按「要搬进 Nemo」设计的，不会返工。

---

## 1. P0 · 契约阻断项（7 条，已落字）

| 决策 | 决定 | 落点 |
|---|---|---|
| **D-01**（R1）内核事件数 | 定 **8 事件**，补 `kernel:load-failed { code, detail }`；所有「7 事件」作废 | `KERNEL-CONTRACT.md` §5、`kernel-contract.json` `events`(8)、报告 v2 全文 4 处已改 |
| **D-02**（R2）代理 / ytdl 参数进内核 | `MediaSpec` 增 `mpv_options: Vec<(String,String)>`，白名单锁 4 个 key（`http-proxy` / `ytdl-raw-options` / `ytdl-format` / `http-header-fields`），**只对本次 load 生效**，`stop` 清；`set_option` 白名单独立（`hwdec` / `vf` / `ytdl-format` / `cache-secs`） | `KERNEL-CONTRACT.md` §2 §4、报告 §3.2/§3.3 已改、`IPC.md` §3 给了完整 MediaSpec 样例 |
| **D-03**（R3）错误码 10 条 + 映射 + detail | 新增第 10 条 **`MPV_UNAVAILABLE`**（对应 `KERNEL_UNAVAILABLE`；**v1 不做外部播放器降级**）；`MEDIA_BAD_SPEC → URL_INVALID`；`MEDIA_LOAD_FAILED → classify_stderr(detail)`；`MPV_NO_FIRST_FRAME` 透传；**detail = 内核从 mpv 日志环形缓冲取 `[ytdl_hook]` / `ERROR:` / `end-file` 行尾 ≤300 字、脱敏、换行换 ⏎** | `IPC.md` §4.1 §4.2、`KERNEL-CONTRACT.md` §6、公约 §4.1、P01 §07、报告 §3.4 均已改 |
| **D-04**（R4）`yt_play` 入参 | `yt_play { vid?: string, url?: string }` **二选一必填**（都缺 / 都给 → `URL_INVALID`）；`vid` 直接拼 `watch?v=`，`url` 走 `url.rs` 规范化 | `IPC.md` 命令 #6、报告 §8.4 已改 |
| **D-05**（R5）IPC 唯一清单 | 新建 `docs/IPC.md` v1.0 冻结为唯一真值：**27 命令 / 6 域事件 / 10 错误码**；公约 §3.2 改指向它；plan §3.8 标注「已被取代」；`yt_probe` 出参定 **4 项**（含 `kernel`、`proxy`）；补 `yt_kernel_info` / `yt_seek` / `yt_fav_add|remove|list` / `yt_history_list` / `yt_play_from_clipboard` / 事件 `yt-time-pos`；**`yt_search` 硬超时 8s**（前端 3s 只切 UI 态、不取消） | `docs/IPC.md`、公约 §3.2、plan §3.8 |
| **D-06**（R6）数据模型 | ① 新增独立 **`favorites.json`**（`vid` + `added_at`，LRU 2000，登记进公约 §3.5）；② `library.json` 字段冻结：Video 补 `unread` / `gone` / `view_count` / `index` / `live`，Source 补 `last_error`，未读**不落盘**由 videos 聚合；③ settings Phase A 就写 **`{schema_version, shell, tube}`** 分段（`live` 段 Phase C 才出现）；④ **`yt_settings_set { section, patch }`**（浅合并，未知字段进 `rejected[]` 不报错），`shell.skin/theme/layout/app_icon` 走它；`yt_set_app_icon` 保留为「写偏好 + 立即应用 Dock 图标」的命令 | `docs/DATA-MODEL.md`、`docs/fixtures/*.json`（5 份）、公约 §3.1 §3.5、IPC.md #3 #4 #27 |
| **D-07**（R7）M1 的壳 | M1 **直接搭 P01 五区壳**（vrail 直播域置灰 / rail 空态 / topbar / stage 输入框+播放覆盖态 / nowbar 60px），M2 只往里填数据，不重写布局与 store | `DECISIONS` 本文；M1 退出条件补一句「壳 = P01 五区」 |

---

## 2. P1 · 开工前顺手定（9 条，已落字）

| 决策 | 决定 | 落点 |
|---|---|---|
| **D-08**（Y1）皮肤口径 | **原样 vendor** 小丑鱼 Day Glass v1.2 tokens：5 皮肤（default / graphite / paper / celadon / indigo）× 2 明暗 + vrail 肤/亮按钮；**不重设品牌色**（要自有品牌色另立设计任务）；P09 当验收页 | `DATA-MODEL.md` §2 `shell.skin`；报告 §7 口径为准（交接 §6「取体系重设值」一句作废） |
| **D-09**（Y2）视图集合 | 以 P01 rail 为准：`manifest.views = ["inbox","history","favorites","search","settings"]`；频道 / 播放列表是 inbox 的过滤态（`yt_list_videos.view=channel\|playlist`）不单列视图；**订阅墙（P02）与「按天分组」→ backlog** | 报告 §5 收件箱一条已改为 backlog；manifest 示例待 M1 按此写 |
| **D-10**（Y3）其余 6 视图逻辑 | M2 开工前补一份同规格《P01 之外 6 视图页面逻辑》（历史 / 收藏 / 频道 / 播放列表 / 搜索 / 设置，每视图 1 页）；**M1 不做这 6 个视图**，不受阻 | 待办（M1 期间产出） |
| **D-11**（Y4）P01 的 7 处「推断」 | **全部按默认接受**：① 无播放时 nowbar 保留最后一条（显示「看到 mm:ss」）② 历史落盘 = 起播即写 + 每 5s 覆盖 + 停播/切行最终写 ③ 播放列表源不计未读（`unread` 恒 false）④ 网格 = 同一行数据卡片化（`ui.view_mode=grid`）⑤ 上一段 = `seek(pos−10)` ⑥ 未读 = first-frame 才置已读 ⑦ `view_count` 缺失整段隐藏不显示假数 | `DATA-MODEL.md` §3 §4；`IPC.md` §6；`DECISIONS` 本文 |
| **D-12**（Y5）FR-12 / FR-13 | 直播视频（`watch?v=` 的 live）走 yt-dlp 天然能播，不算新需求；**`.m3u8` 直链 + `nemotube://` 深链 → backlog，v1 不做**（剪贴板识别已进 P01 #13 保留） | backlog |
| **D-13**（Y6）并发口径 | 统一 **≤3**（刷新 / 添加子进程并发）；`yt_search` 硬超时 8s、其余子进程 20s；G2「单源刷新 ≤8s」按 P50 目标理解（硬超时仍 20s） | `IPC.md` §7；plan R-07「≤2」作废 |
| **D-14**（Y7）首启向导三问 | **保留**（语言 / 代理(占位) / 画质上限 1080p）；排期放 M1 设置页做完之后顺手做（设置页已有同字段，向导只写同一批 key：`tube.max_height` / `tube.proxy`），M1 若超时则挪 M2 第一件，不砍 | M1 待办 |
| **D-15**（Y8）悬停预解析 spike | **默认不做**；进 v1 的门槛预先写死：实测首帧 **P50 ≤ 2.5s** 才进，否则记 backlog；M2 起用小丑鱼真机探针只读试跑一次（R-02 既有缓解） | backlog + M2 测点 |
| **D-16**（Y9）快捷键 | 锁 **7 项**（6 个键位：「←→」算一项）：`⌘K` 搜索 · `Esc` 退出覆盖/关面板 · `Space` 暂停 · `← / →` seek ∓10s · `F` 全屏 · `⌘⇧V` 粘贴并播（菜单 id 前缀 `tube.`） | `IPC.md` §6 |

**边界补一条（D-17）**：`yt_add_source` 源数达上限 200 时回 `YTDLP_FAIL_UNKNOWN` + `detail:"limit: sources<=200"`，前端 `errors.ts` 对 `limit:` 前缀特判文案；**10 条封闭码表不动**（真有人撞上再走 ADR 加 `LIMIT_EXCEEDED`）。videos 达 20000 时先丢最老 `gone`，无空位则只更新不新增（日志 `[yt] limit videos<=20000`）。

---

## 3. 旧账确认（5 条）

| 项 | 结论 |
|---|---|
| 公约 §8 Q1 错误码 | **10 条**（9 + `MPV_UNAVAILABLE`）；`YtdlpUnknown` 定名 `YTDLP_FAIL_UNKNOWN`；plan ADR-08「7 个」作废已改 |
| 公约 §8 Q2 版本字段 | **`schema_version`**（`version` 作废） |
| 公约 §8 Q3 命名 | JSON 与 TS 镜像同用 **snake_case** |
| 公约 §8 Q4 类型对齐 | v1 **手写 TS 镜像 + 5 份 golden fixture + 双向断言**；`tauri-specta` 留 v1.1 |
| 交接 §7 P2 tokens | **沿用 v1.2 原样 vendor**（配合 D-08） |

**另补 3 项**（交接 §7 剩项 + 报告空缺）：① 主骨架 **P01 不换**；② 内核契约最小交付 = **`nemo-kernel/1.0`**（M1 产出并冻结，r2 已备好）；③ **契约 owner = Sean**，契约变更走 ADR（已写进 `KERNEL-CONTRACT.md` 头部）。

---

## 4. 文档勘误（6 条已回改）

| # | 文档 | 改了什么 | 状态 |
|---|---|---|---|
| E1 | `P01-页面逻辑与YouTube交互.html` | 「19 个控件」→ **22**（左目录 + §05 标题）；§07 标题 / KPI / 目录「9 码」→ **10 码**，表内补 `MPV_UNAVAILABLE` 一行 | ✅ |
| E2 | `youtube-app-project-plan.md` §3.7 | 数据目录 `top.wusi321.tubefish` → **`top.wusi321.nemotube`**（并注 Phase C 迁 `top.wusi321.nemo/tube/`） | ✅ |
| E3 | 同上 §NFR 安全行 + §6.4.4 | 输入白名单统一 **5 域**（youtube.com / www / m / youtu.be / music.youtube.com），`googlevideo.com` 只作载流不作输入（§6.4.1 代码骨架本来就对，未动）；错误码表补 `YTDLP_FAIL_UNKNOWN` / `MPV_UNAVAILABLE` / `AI_NOT_CONFIGURED` 三行 | ✅ |
| E4 | 同上 ADR-08 + §3.8 | ADR-08 改「**10 个**」；§3.8 头部加警告：**已被 `docs/IPC.md` 取代**（表留存档）；文档版本升 v1.2.1 记勘误 | ✅ |
| E5 | `NemoTube-整体设计报告-v2.html` §9 G5 | `b-vendor-fresh`（小丑鱼 web-next 机制）→ **`tokens-source.test.js`（tokens.css 来源 hash）+ `kernel-contract.test.js`（JSON ↔ crate 常量）** | ✅ |
| E6 | 同上 §5 收件箱 | 「按天分组（可关）」删去 → 标 backlog（Y2） | ✅ |
| E7（附带） | 报告 v2 全文 | 「7 事件 / events 7」→ **8**（4 处）；「4 错误码」表内 `KERNEL_UNAVAILABLE` 说明、`MEDIA_BAD_SPEC`、`MEDIA_LOAD_FAILED` 行按 D-03 改；`MediaSpec` 代码块加 `mpv_options`；`yt_play` 行、错误码 9→10、M1 退出条件「9 个错误码」→10、§8.3 标签改「唯一清单见 docs/IPC.md」、§3.3 play 行注 `mpv_options` | ✅ |
| E8（附带） | `nemotube-dev-contract.md` | §3.1 数据文件加 `favorites.json`；§3.2 指向 `docs/IPC.md`；§3.3 版本字段拍板；§3.5 登记 `favorites.json`；§4.1 加 `MPV_UNAVAILABLE` + 注释改 10 条；§8 表尾注「已全部拍板」 | ✅ |

---

## 5. 本次落地清单（文件级）

**新建（契约包，M0 建仓后原样进 `docs/`）**

```
nemotube/DECISIONS.md                ← 本文
nemotube/docs/IPC.md                 ← 27 命令 / 6 事件 / 10 码（唯一真值）
nemotube/docs/KERNEL-CONTRACT.md     ← 内核契约 r2（10 op / 8 事件 / 4 码 / mpv_options / detail 规则）
nemotube/docs/kernel-contract.json   ← 机器真值（G3 四方比对的 JSON 一侧）
nemotube/docs/DATA-MODEL.md          ← 落盘字段表（settings / library / history / favorites / enhance）
nemotube/docs/fixtures/{settings,library,history,favorites,enhance}.json  ← golden fixture
```

**回改（已先备份到 `.backup/2026-12-22/`）**

| 文件 | 原路径 |
|---|---|
| `NemoTube-整体设计报告-v2.html` | `/Users/sean/WorkBuddy/2026-12-21-18-19-18/` |
| `P01-页面逻辑与YouTube交互.html` | `/Users/sean/WorkBuddy/2026-12-21-18-19-18/` |
| `youtube-app-project-plan.md` | `/Users/sean/WorkBuddy/spaces/2026_12_16_00-29-36/` |
| `nemotube-dev-contract.md` | 本工作区根 |

**一键回退**（把 4 个基线文件还原到 12-22 11:17 之前）：

```bash
B=/Users/sean/WorkBuddy/spaces/2026_12_18_11-00-07/.backup/2026-12-22
cp "$B/NemoTube-整体设计报告-v2.html" "/Users/sean/WorkBuddy/2026-12-21-18-19-18/"
cp "$B/P01-页面逻辑与YouTube交互.html" "/Users/sean/WorkBuddy/2026-12-21-18-19-18/"
cp "$B/youtube-app-project-plan.md" "/Users/sean/WorkBuddy/spaces/2026_12_16_00-29-36/"
cp "$B/nemotube-dev-contract.md" "/Users/sean/WorkBuddy/spaces/2026_12_18_11-00-07/"
# 新建的 nemotube/ 契约包可直接删：rm -rf /Users/sean/WorkBuddy/spaces/2026_12_18_11-00-07/nemotube
```

---

## 6. 留给后面的事（不是未决，是排期）

| 事项 | 时点 | 说明 |
|---|---|---|
| M0 发令（12 步第 0 天清单，见报告 §12） | 拍板后即可 | 先 `cargo check -p nemo-kernel` 绿 + G3 会红 + 真机首帧日志三条 |
| P01 之外 6 视图页面逻辑 | M2 开工前（D-10） | 历史 / 收藏 / 频道 / 播放列表 / 搜索 / 设置 |
| 首启向导三问 | M1 设置页完成后（D-14） | 写同一批 key |
| backlog | — | 按天分组 · P02 订阅墙 · `.m3u8` 直链 · `nemotube://` 深链 · 悬停预解析（门槛 P50 ≤2.5s）· tauri-specta · `LIMIT_EXCEEDED` 码 · 自有品牌色 |

---

## 7. 参考对象：MyDouyin（2026-12-22 追加 · D-18）

| 项 | 决定 |
|---|---|
| **D-18** | `margbug01/MyDouyin` @`0571090`（Apache-2.0）列为 NemoTube 的**重要参考对象**；**Phase A 保持独立性**：技术栈不动（Tauri + React + libmpv + yt-dlp）、不并入其代码、不改任何冻结契约。路线维持 O0（只抄点子 / 工程治理 / 协议知识），**O1 Go 侧车不进主线**（要动 `KERNEL-CONTRACT` 才另开 ADR + spike）。评估与可抄清单见 `docs/BORROW-MYDOUYIN.md` |

**「参考」的边界（能用 / 不能用）**

| 维度 | 怎么用 |
|---|---|
| 可拿 | 产品点子（章节抽屉 / 多音轨 / 双语字幕 / `?` 快捷键 / CLI 控播 / 响度均衡 → v1.5 或 backlog）；工程治理（`DESIGN_INVARIANTS` 硬规则、`diff-guard` 式门禁、回归测试编号、实测基准、一模式一指南）；协议知识（SABR / InnerTube / BotGuard / TV OAuth 端点与常量，若将来做 O1 时省掉逆向） |
| 不可拿 | 代码（Go + MyGo + AVFoundation/MF ≠ Rust + Tauri + libmpv，且它无 `schema_version`）；数据模型（已冻结 `DATA-MODEL.md`）；账号体系（v1 仍按 NG2 不做） |
| 触发重评的条件 | 若将来 v1.5+ 要「登录 / 点赞 / 稍后看 / 订阅同步」→ 先按 `BORROW-MYDOUYIN.md` §5 的 0.5 天 spike 验 O1（Go 侧车直连 Today）是否成立，再提 ADR 改 `KERNEL-CONTRACT`；此前不预写任何 O1 代码 |

---

## 8. 范围变更：账户体系 + 双引擎对比（2026-12-22 12:1x · D-19）

> 触发：Sean 12:03「肯定还是要账户体系的，这样子体验不会拉跨」→ 12:1x「2 和 3 都做一套，我对比看一下」→ **12:18「做 B 吧」**（全套边界 = 取流 + 评论）。**NG2「账号登录」解禁**；排期定在 **v1 内、M2.5**。
> 修订：**D-19 修订 1（12:18）** —— 全套边界由「仅取流」扩为「取流 + 评论（只读）」；直播聊天 / 直播直连 / 写评论仍不做。

| 项 | 决定 |
|---|---|
| **D-19** | v1 内交付 **账号域（标准档：读写）** + **双引擎对比（全套的取流部分）**；以**同一个 App 的引擎开关**交付：`settings.tube.engine: "ytdlp" \| "direct"`（默认 `ytdlp`，direct 标「实验」）。**不写两个 App**——对比要公平只能同 UI / 同库 / 同 data 根 |
| 档位口径 | **标准档** = TV OAuth device flow + InnerTube 读写（订阅列表导入 / 稍后观看当源 / 点赞读写 / 加稍后看 / 观看历史可选同步，默认关）；播放仍 yt-dlp + mpv。**全套** = 标准档 + 直连取流（SABR → 本地 HTTP → mpv）+ **评论面板（只读：顶层评论 + 回复展开 / 分页 / 按热度或最新，可复制；不点赞不回复不写）**；**直播聊天 / 直播直连播放不做**（v1.5 / backlog） |
| spike 门槛（0.5d，先跑） | ① device flow 今天能拿 token 且能刷新；② token 能读订阅列表 / 稍后观看 / 点赞；③ SABR 直连能拿流并让 mpv 出首帧（经 7890）。①② 通 → M2.5 开工；③ 通 → M3.5 开工；③ 红 → 全套不做，只交标准档 |
| 排期 | M2.5 账号域（0.5d spike + 4–5d）→ M3.5 直连引擎（3–4d）→ **M3.6 评论面板（1.5–2d：sidecar 调 `Comments()` + 2 条 IPC + 播放页右侧评论抽屉，复用 P07 右栏位）** → M4 发布。**总工期 16.5 → ~26 人日（3.5 周 → ~5.5 周含缓冲）** |
| 对比指标（写进 `docs/ENGINE-AB.md`） | 首帧 P50 / P90、起播失败率（同一批 20 条视频）、可选档位（1080p / avc1 / opus）、seek 松手到画面 ms、被 bot 拦次数 / 24h、内存常驻、CPU 峰值、安装包增量；结论按数据判，不按体感 |
| 契约增量（v1.0 → **v1.1**，spike 绿后落字） | `IPC.md`：+账号域命令约 7–8 条（`yt_auth_*` / `yt_account_*`）+ **评论 2 条（① `yt_comments_list { vid, cursor? }` → `{ items, cursor? }` 顶层评论，游标分页 ≤20/页、每条内嵌 `replies_preview ≤3`；② `yt_comments_replies { vid, cid, cursor? }` → `{ items, cursor? }` 展开回复）** + 错误码 10 → **12**（`AUTH_REQUIRED`、`AUTH_FAILED`）+ 1 事件 `yt-auth-changed`；`DATA-MODEL.md`：settings.tube 增 `engine` / `account`（`account_id` / `name` / `avatar` / `sync_subs` / `sync_history`），token 只进 Keychain 不落盘；新增 `docs/SIDECAR.md`（进程契约：启动/端口/健康/退出）；**`KERNEL-CONTRACT.md` 不改**（direct 引擎 = `MediaSpec.url` 填 `http://127.0.0.1:<port>/…`，已符合 http(s)） |
| 回改基线的时间点 | **不现在改**：报告 v2 / P01 / plan 的 NG2、里程碑、工期在 spike 绿（或红）后再一次性回改，避免改两遍。**P01 需补一屏**：评论抽屉（只读）页面逻辑，随 v1.1 一并出；抽屉形态复用 P07 右栏（播放中覆盖 stage 右侧，不打断播放） |
| 降级路径（必须保留） | 账号域是可选增强：TV 凭据哪天收紧 → 断开账号即退回「手动加源」现状；direct 引擎起播失败 → 自动 fallback yt-dlp 重试一次，连续 2 次则本次会话切回 ytdlp 并 toast。**v1 无账号路径必须一直可跑** |
| **spike 结果（12:40，三条全绿）** | ① device flow：8 位码 → 登录成功（`Sean Wu` / `@seanwu3543`）；清空 access 后再读仍成功（refresh 生效，新 `expiresAt` 次日）。② 读：订阅 **205 个频道** / 稍后看 15 / 点赞 15 / 历史 15。③ SABR：`Watch` 0.7–1.2s、HLS 代理 0.35–1.6s 就绪、ffmpeg 解 1920×1080 首帧 0.19s、4/4 视频 1080p、84MB 全量 14.5s。附加：评论 20 条/页 871ms、回复展开 152ms。**详见 `docs/SPIKE-2026-12-22.md`** |
| **spike 带来的 3 个改动** | ① **不用隐藏 WebView**：解 `n` 用纯 Go `moejs`，poToken 今日**不需要**（不签名直接 403 → 只解 `n` 就通）→ R-09 降级为「YouTube 哪天强制 poToken 才启用」；② **匿名也能直连**（全新 profile 无登录同样 1080p），登录只影响账号数据不影响取流；③ **mpv 未实测**（本机没装，未擅自装），用 ffmpeg 解首帧代替；`MediaSpec.url` 直接填 `http://127.0.0.1:<port>/s/<token>/stream.m3u8`，**`KERNEL-CONTRACT` 仍不改** |

**新增风险（入 plan 风险表）**：R-08 TV 客户端凭据被 YouTube 收紧（中 / 高）→ 缓解：账号域完全可断开 + 数据全落本地 library；R-09 隐藏 WebView 跑 BotGuard 在 Tauri 侧需额外窗口生命周期（中 / 中）→ spike 里验；R-10 双引擎并存增加包体与测试面（10–20MB sidecar + 两套集成用例）→ 引擎开关只在设置页，默认 ytdlp；R-11 评论接口需登录态或触发 Google sorry wall（中 / 中）→ 走 sidecar 时匿名/登录各验一次，失败回 `NETWORK` + 面板内联「评论加载失败 · 重试」，不阻塞播放（评论是旁路，永不进 ErrorPanel）。

---

## 9. 播放内核交付形态：对齐小丑鱼（2026-12-22 13:1x · D-20）

> 触发：13:06「那就选 A」→ 13:07 借小丑鱼 app 内嵌 libmpv 实测首帧（`docs/SPIKE-2026-12-22.md` ⑤）→ 13:11「那就按这个来，尽量匹配小丑鱼」。

| 项 | 决定 |
|---|---|
| **D-20** | NemoTube 的 libmpv **交付/加载形态照抄小丑鱼 2.1.4**：app 自带 `Contents/Frameworks/libmpv.2.dylib` + 49 个依赖 dylib（64 MB；FFmpeg 8 系 `libavcodec 63.24.100` / libass / libplacebo / luajit / mujs / dav1d…，依赖写成 `@executable_path/../Frameworks/<name>.dylib`）；Rust 内核 `dlopen`，不静态链接；**开发机不装 brew mpv** |
| 探测顺序（内核 `ffi.rs`） | 与 Nemo 一致（strings 实证）：app 内 `lib/libmpv.dylib` → `Frameworks/libmpv.dylib` → `Frameworks/libmpv.2.dylib` → `~/.nemo/mpv/` → `/opt/homebrew/lib/libmpv.dylib` → `/usr/local/lib/libmpv.dylib`；全找不到 → `KERNEL_UNAVAILABLE`（域映射 `MPV_UNAVAILABLE`）。Phase A 内核从 Nemo `mpv/` 原样移植 → 候选路径照抄（`~/.nemo/mpv` 保留作 fallback），Phase C 归位 |
| 版本钉死 | 以 Nemo 2.1.4 打包的为准：**client api 2.6**（`libmpv.2.dylib`）；13:07 实测 dlopen / initialize / loadfile 全通。打包时固定同版本，不跟 brew 漂移 |
| **首帧口径（新增硬点）** | 实测第 1 帧是**纯黑帧**（YMIN=YAVG=YMAX=16，`vo=image` 落 PNG 21.5KB 全黑），第 2 帧才有画面（YAVG 94.6）→ `kernel:first-frame { ms }` 必须「黑帧不计」：**不能拿 `time-pos` 首现（17–34ms）当首帧**，要等首个非黑帧（实测 `vo=null --frames=2` END_FILE **125–274ms**） |
| 开发期取证 | 不装任何东西：探针已进仓 `nemotube/spikes/libmpv-probe/probe.c`（100 行 C：dlopen → mpv_create → loadfile → 等事件）；运行需 `/tmp/libmpv-probe/{MacOS/probe, Frameworks/}` 目录同构（`@executable_path` 解析），步骤见 SPIKE ⑤ 复现命令 |
| 留给 M1 | 渲染上屏（`mpv_render_context_create` + OpenGL/Metal，同小丑鱼 `gl.rs / view.rs` 路径）、hwdec、seek、暂停恢复；第二例视频因 429 未补 |

**`KERNEL-CONTRACT.md` 不动**（接口 10 op / 8 事件 / 4 错误码 / `MediaSpec` 6 字段不变；D-20 是内核实现与打包侧的形态约束，不改契约面）。

---

## 10. 契约 v1.1 落字（2026-12-22 13:2x · D-19 修订 3）

> 触发：13:15「你直接做吧，最后再来和我确定不确定项目。开始干活吧。」—— D-19 决议的「v1.1 待落字」直接执行，不再另问。

| 项 | 落字结果 | 落点 |
|---|---|---|
| IPC 规模 | **37 命令**（v1.0 的 27 + G 账号 8 条 #28–#35 + H 评论 2 条 #36–#37）· **7 域事件**（+ `yt-auth-changed`）· **12 错误码**（+ `AUTH_REQUIRED` / `AUTH_FAILED`）· 动作枚举 + `login` | `docs/IPC.md` v1.1 |
| 账号域 8 命令 | `yt_auth_status` / `yt_auth_login_start` / `yt_auth_login_poll{device_code}` / `yt_auth_cancel` / `yt_auth_logout` / `yt_account_import_subs` / `yt_account_set_like` / `yt_account_add_watch_later` | `docs/IPC.md` §2 G |
| 评论 2 命令 | `yt_comments_list{vid,cursor?,sort?}` → `{items,cursor,total?}`；`yt_comments_replies{vid,cid,cursor?}`；`Comment` 结构 9 字段（含 `replies_preview ≤3`）；**旁路：失败不发 `yt-error`** | `docs/IPC.md` §2 H、`docs/P01-COMMENTS.md` |
| 双引擎 | `settings.tube.engine: "ytdlp" \| "direct"`（默认 ytdlp）；`direct` = `/resolve` → `MediaSpec{url: 127.0.0.1 m3u8, ytdl:false}`，失败自动 fallback 一次、连续 2 次本会话切回（不改盘） | `docs/IPC.md` §3.1 |
| 数据模型 | `settings.tube` + `engine` + `account{account_id,name,avatar,sync_subs,sync_history}`；**Keychain 键约定**（service `top.wusi321.nemotube.youtube` / account `oauth`）；fixture settings.json 同步 | `docs/DATA-MODEL.md` v1.1、`docs/fixtures/settings.json` |
| Sidecar 契约 | 新建：stdin 首行配置（`auth`/`proxy`/`max_height`/`tokens`）· stdout 首行 `{port,version,contract}` · 仅 `127.0.0.1` · 13 条路由 · 错误映射 · 生命周期（崩溃重拉 ≤3 次/5min）。**→ D-21 起作废**（§11；由 `docs/ENGINE.md` v2 取代） | `docs/SIDECAR.md` v1（历史；现名 `docs/ENGINE.md`） |
| 不改 | `docs/KERNEL-CONTRACT.md` / `kernel-contract.json` **零改动**（direct 仍符合 `MediaSpec.url` http(s)） | — |
| 口径修正 | D-18 表里「账号体系（v1 仍按 NG2 不做）」**以 D-19 为准**（NG2 已解禁） | 本文 §7 那张表作历史留存 |

---


## 11. 语言决定：直连引擎改 Rust 重写，Go sidecar 取消（2026-12-22 13:3x · D-21）

> 触发：13:24「关于原先的 Go 实现，请先确认是否建议改用我们的 Rust 重写，并结合『小丑鱼』相关架构评估继续用 Go 是否必要、改为 Rust 是否更合适，然后给出明确结论。暂不执行测试，只需确保功能完整。依赖尽量保持干净、最小化。其余未明确事项按你的判断处理。最后清理本次探讨产生的相关目录。」

| 项 | 决定 |
|---|---|
| **D-21** | **改用 Rust 重写**：进程内 crate `crates/nemo-yt`（workspace member），**不保留 Go、不做 sidecar**；`docs/SIDECAR.md` v1 作废，由 `docs/ENGINE.md` v2 取代；MyDouyin 只作**只读参照 + 测试 oracle**（不 vendor / 不上传 / 不进 CI） |
| 口径变更范围 | **仅实现指向**：`IPC.md` v1.2（37 命令 / 7 事件 / 12 错误码 / 入参出参**零改动**，只把 `sidecar /…` 换成引擎方法名）· `DATA-MODEL.md` v1.2（仅 Keychain 禁忌行措辞）· `ENGINE.md` v2 · `BORROW-MYDOUYIN.md` 顶部更新；`KERNEL-CONTRACT` / `kernel-contract.json` / fixtures **零改动** |

### 11.1 事实底座（13:2x 实测，非印象）

| 事实 | 数据 | 来源 |
|---|---|---|
| 小丑鱼的技术构成 | **纯 Rust**：Tauri 壳（`src/bridge.rs` / `mpv/{ffi,gl,view,mod}.rs` / `relay/*` / `recording.rs` / `remux.rs` / `static_server.rs` / `updater.rs` / `hotkeys.rs` / `dock.rs` / `ai.rs`）+ app 内嵌 libmpv（D-20）+ yt-dlp 外部子进程；二进制 11.6 MB，**无 Go 符号 / 无 Go 运行时 / 无 sidecar** | `strings /Applications/小丑鱼.app/Contents/MacOS/nemo`、`ls -la` 13:2x |
| MyDouyin 为什么是 Go | 它**整个 app 是 Go**（UI 框架 MyGo + 十个平台模式）；YouTube 只是其中一个模块。Go 对它必要，对 NemoTube 不必要 | `go.mod`（15 个 direct 依赖：`moejs` / `purego` / `mygo` / `brotli` / `websocket` / `opus` / `h265` …） |
| 可「白拿」的 Go 代码真实规模 | `internal/yt` 非测试 **6,666 行（纯 stdlib）**；`internal/media` 的 SABR 子集（`sabr.go` 1,769 + `sabr_wire.go` 904 + `sabr_download.go` 122 + `hls_split.go` 633）**3,428 行（纯 stdlib）**；`internal/core/mode_youtube_sign.go` **485 行**（moejs + WebView）；其余 ~55k 行 media 是抖音 / tiktok / AVFoundation / 响度 / 播放层，与 NemoTube 无关；测试 **89（yt）+ 60（SABR/代理）** | `wc -l` 13:2x |
| Go 侧的**隐藏**依赖 | n-sig 解算依赖第三方 Go JS 引擎 **`moejs`（19 MB module、626 个 `.go`）**；BotGuard 依赖隐藏 WebView（`ytSigner` / `ytLocalSigner`）；`go 1.27.3` + MyGo 工具链生态。所以「Go = stdlib 零依赖」只对 yt / sabr 核心成立，对整个引擎**不成立** | `go.mod`、`~/go/pkg/mod/.../moejs@v0.1.1` |
| 保留 Go 的边界代价 | 第二工具链（Go 1.27.3，本地 + CI）· externalBin 单独签名 / 公证 · 子进程生命周期 + 崩溃重拉 · stdin 握手 · 127.0.0.1 端口 + Bearer · 错误映射 HTTP ↔ IPC · 双运行时内存 · **Phase C 合并时小丑鱼被迫永久带一个 Go 进程** | `SIDECAR.md` v1（已作废） |

### 11.2 对齐小丑鱼架构的评估表

| 维度 | 保留 Go sidecar | **Rust 重写（进程内）** |
|---|---|---|
| 与小丑鱼同构 | ❌ 小丑鱼零 Go；Phase C 要往里塞第二个运行时（§0 锁的是「一个 Nemo、一个进程」） | ✅ 同栈：Rust + libmpv + yt-dlp（默认兜底） |
| 工具链 | 2 套（cargo + go 1.27.3） | **1 套（cargo）** |
| 打包 / 签名 | sidecar 另需签名 + 公证 + `externalBin` 三元组命名 | 无额外制品，随主二进制 |
| 进程边界 | spawn / 握手 / 健康 / 重拉 / 退出 / 孤儿 | **无** |
| 攻击面 | 本机 HTTP 端口 + Bearer（外加无论如何都要的 loopback HLS 端口） | 只剩 loopback HLS 端口（mpv 要 HTTP，与语言无关；手写 HTTP/1.1） |
| 依赖面 | 原样复用：moejs 19 MB + purego + Go brotli…；只抄算法自写 Go：仍多 1 套工具链 | 新增仅 `reqwest` + `rquickjs`；tokio / serde 已在树内（`nemo-kernel` lock 15 包） |
| 代码复用 | ✅ 现成（≈0 行新写） | 移植 ≈9,000 行 Rust（有 Go 源码 + 149 测试当 oracle） |
| 工期（M2.5 + M3.5 + M3.6） | 26 人日（D-19） | **~31 人日**（M2.5 5–6d / M3.5 7–9d / M3.6 1.5–2d；+5d 净增，已扣掉省下的 sidecar 基建 2–3d） |
| 长期维护 | YouTube 协议一变，Go 与 Rust 两侧契约都要跟；Phase C 还债 | 一处改 |
| 风险 | 中低（代码现成）；但 Phase C 债务是确定性的 | 中（SABR 移植、QuickJS 跑 `base.js`）→ 缓解见 §11.4 |

### 11.3 明确结论

**Go 不是必要依赖，只是「原样复用 MyDouyin 代码」这一条捷径的成本；改成 Rust 更合适。** 三条判词：

1. **小丑鱼架构里没有 Go 的位置。** 小丑鱼是纯 Rust（+ 内嵌 libmpv + yt-dlp 子进程），Phase C 锁死「一个 Nemo、一个 `.app`、一个进程」。Go sidecar 省下约 5 人日移植，换来的是每次发布都要维护第二工具链、签名、进程管理与启动握手，而且这笔债在 Phase C 还要再还一次。
2. **Go 在 MyDouyin 里是「因为它整个 app 是 Go」，不是 SABR / InnerTube 需要 Go。** 协议核心（`internal/yt` 6.7k + SABR 子集 3.4k）就是 HTTP + JSON + 二进制解析，纯 stdlib，Rust 侧 `reqwest` / `serde` / 手写 HTTP 没有短板。真正只有 Go 才有的东西是 `moejs`（跑 `base.js` 解 `n`），而 Rust 侧 `rquickjs`（QuickJS）是成熟等价物（yt-dlp 生态同样靠 JS 引擎），体积与依赖都远小于 moejs。
3. **边界成本已经算清：** 保留 Go = 2 套工具链 + externalBin 签名 + 进程生命周期 + 本地端口鉴权 + Phase C 永久双运行时；移植 = **+5 人日净增**，风险集中在 SABR 移植，而它有 Go 源码 + 149 个测试可对照，且 direct 是「实验」引擎、起播失败自动 fallback yt-dlp——**最坏情况也伤不到主链路**（ytdlp 引擎 100% 可用）。

**→ 决定：Rust 重写，不 vendor Go，无 sidecar。**

### 11.4 落地约束（M2.5 / M3.5 的验收条件）

| 约束 | 内容 |
|---|---|
| 模块 / 位置 | `crates/nemo-yt`（workspace member），对外只暴露 `Engine`（`docs/ENGINE.md` §2 / §4）；`nemo-kernel` 不动 |
| 依赖预算 | `ENGINE.md` §7：新增仅 `reqwest`（系统 TLS）+ `rquickjs`；tokio / serde 已在树内；**不引 keyring / axum / hyper / openssl / ring / 任何 Go**；Keychain 走 `security -i`（stdin 传值，不进 argv） |
| 移植顺序 | ① auth（device flow + refresh）→ ② account_subs / account_feed / like / watch_later → ③ comments → ④ resolve（`Watch` → 解 `n` → SABR → loopback HLS）→ ⑤ 可选 search |
| 第一个任务（M3.5，1h 门槛） | `rquickjs` 跑 `base.js` 解 `n` 通不通；不通 → 退 `boa_engine`；再不通 → direct 引擎只走 ytdlp（D-19「标准档」仍完整） |
| 测试 | 不拷 Go 测试进仓；Rust 侧按同名清单重写（yt 89 + SABR/代理 60 → 目标 ≥120 个 `nemo-yt` 用例）；`cargo test -p nemo-yt` |
| 降级不变 | direct 起播失败 → fallback ytdlp 一次；连续 2 次 → 本会话切回 ytdlp（`IPC.md` §3.1 不动） |
| 风险表改写 | R-10「双引擎 + sidecar 包体」→ 「Rust 移植 +5 人日 / QuickJS 验证」（中 / 中，M3.5 首个任务即消）；R-09 不变（poToken 哪天强制 → 用 Tauri 自己的 WKWebView 跑 BotGuard，比 sidecar 藏 WebView 更自然）；R-12 新增：Rust port 与 Go 行为偏差（低 / 低，149 测试 + 对比同一视频结果兜底） |
| 仓库 / 许可 | 新建 GitHub `XiaoluD/nemotube`（**private 起步**，转 public 一条命令）；`LICENSE` = Apache-2.0，`NOTICE` 署名 MyDouyin（Apache-2.0，`margbug01/MyDouyin` @`0571090`）为参考实现来源；首次 push = M0 commit + 本次决策 commit |

---

*本文随 2026-12-22 拍板生效；M0 建仓时与 `docs/*` 一起提交，作为第一批 commit。*

## 12. M1 实施记录：可运行的 app（2026-12-22 14:0x）

**范围**：`src-tauri/`（Tauri 2 壳 + 37 命令 + 内核事件桥）· `crates/nemo-kernel/src/mpv.rs`（真实 libmpv 实例层）· `web/`（P01 五区壳，React 19 + TS + Vite）· 开发形态 libmpv 装载脚本。`docs/IPC.md` / `KERNEL-CONTRACT` / `DATA-MODEL` 契约面**零改动**（实现对齐契约，不改契约）。

### 12.1 落盘清单

| 区域 | 内容 |
|---|---|
| `crates/nemo-kernel/src/mpv.rs` | `MpvPlayer`：dlopen → 函数表 → 初始化选项 → `play/stop/pause/seek/set_volume/set_option/get_option/media/geometry/pip` + `observe_property`（time-pos / pause）+ 事件循环线程 + 15s 首帧看门狗 + `LogRing`(64 行) `collect_detail` 取样 |
| `crates/nemo-kernel/src/ffi.rs` | `probe()` 增补：`NEMO_LIBMPV_PATH` → `<exe_dir>/../Frameworks/libmpv.2.dylib` → 原 D-20 四级顺序（`candidate_paths` 未改，单测仍绿） |
| `crates/nemo-kernel/examples/mpv_smoke.rs` | 内核层冒烟示例（`NEMO_MPV_VO` / `NEMO_SMOKE_YTDL` / `NEMO_SMOKE_PROXY`），本地 mp4 与 YouTube ytdl 两路实测通过 |
| `src-tauri/src/`（21 文件 ≈6.3k 行） | `lib.rs`（setup→AppState::init→manage→37 命令）· `commands.rs`（37 个 `yt_*`，#4/#5/#8/#9 等逐条对应 IPC §2）· `domain/{probe,settings,library,player,history,favorites,search,enhance,account,comments,url,ytdlp}.rs` · `bridge.rs`（8 个 `kernel:*` 消费 → 7 个 `yt-*` 事件；`dispatch_op` 10 op）· `store.rs`（4 JSON 原子写 + `.corrupt` 挪移）· `state.rs`（`Core`/`Session`/`AppState::init`）· `error.rs`（12 码封闭集合 + `sanitize_detail`）· `model.rs`（`#[serde(flatten)] extra`） |
| `web/`（38 文件 ≈9.0k 行） | `core/{ipc,events,errors,types,format,mock}.ts` · `store/{state,selectors,store.tsx}` · `components/`（Vrail/Rail/Topbar/Stage/VideoRow/VideoCard/Nowbar/PlayerOverlay/ErrorPanel/CommentDrawer/SearchPalette/AddSourceDialog/SettingsSheet/SettingsAdvanced/Dialogs/Toast/Icon）· `styles/{tokens,app,panels,panels2}.css`。deps 仅 react/react-dom + `@tauri-apps/api`；无 UI 库 / 状态库 / CSS 框架 |
| 脚本 | `scripts/dev-mpv.sh`（把小丑鱼 app 内 50 个 dylib 同步到 `target/Frameworks/` 并建 `target/debug/Frameworks` 软链）· `scripts/verify.sh`（5 步一键验收）· `tools/test/ipc-contract.test.js`（IPC 闸门：37 命令 / 12 码 / 7 事件四方比对） |

### 12.2 实现口径（与契约不冲突、契约没写死的，按此为准）

1. **libmpv 开发形态**：workspace target 在 `nemotube/target/`，dev 二进制在 `target/debug/` → `../Frameworks` 命中 `target/Frameworks`（`dev-mpv.sh` 同步 + 软链）。bundle 形态仍走 `NemoTube.app/Contents/Frameworks`（D-20 不变）。
2. **`NEMO_MPV_VO`**（测试用）：默认 `gpu`（mpv 自建独立窗口）；`=null` 时无视频窗口（冒烟 / CI / 无头验证）。
3. **mpv 选项一律在 `play()` 前写全局键**（`ytdl`、`http-proxy`、`ytdl-raw-options`、`ytdl-format`、`start`、`http-header-fields`），`stop()`/下次 `play()` 只清代理/raw-options/format/headers/start；**永不写全局 `ytdl=no`**（`file-local-options/*` 对 ytdl_hook.lua 不可见；先设 `ytdl=no` 会把 `on_load` 钩子拆掉）。详见 `docs/SPIKE-2026-12-22.md` 与 `mpv.rs` 注释。
4. **首帧 = `FILE_LOADED` 后第 2 次 `time-pos` 回调**（第 1 帧纯黑不计，SPIKE ⑤）；`first_frame_ms` 从 `play()` 起算；`TimePos` 内核层 250ms 节流（4Hz），bridge 再 200ms 兜底。
5. **命令签名 `Result<Value, Value>`**：Tauri 2.13 对带 `State<'_, _>` 引用的 async 命令强制要求 `Result`；`run()` 恒返回 `Ok(信封)`，`Err` 永不触达 → 前端 invoke 不 reject，信封形状不变。
6. **前端 IPC 切换**：`IS_TAURI = "__TAURI_INTERNALS__" in window`；Tauri 内走 `invoke`，浏览器 `npm run dev` 自动走 `core/mock.ts`（可完整点通，仅预览用）。
7. **无「列源」命令**：源列表用 `yt_list_videos({view:"inbox",limit:200})` 按 `video.src` 分组 + add/refresh/rename 返回与 `yt-source-updated` 覆盖（不改契约加命令）。
8. **覆盖态与画面**：M1 mpv 走独立 `gpu` 窗口，前端覆盖态显示渐变封面 + 元信息 + 控制条并注明「画面由 mpv 独立窗口输出」；嵌入渲染（`mpv_render_context` / `vo=libmpv`）是 M1.5。
9. **缩略图 / 头像**：M1 按 vid 哈希渐变占位（不下载封面）。
10. **占位/降级（均留 TODO，不假成功）**：direct 引擎 M1 记日志后降级 ytdlp；账号 8 命令中需引擎的 4 条回 `NETWORK "nemo-yt engine not implemented in M1 (M2.5)"`，`auth_status` 只读 `settings.tube.account`，`login_poll` 恒 `failed`；评论 2 条占位（合法 vid→`NETWORK` 同文案，非法→`URL_INVALID`，不发 `yt-error`）；`enhance_get` 只读 `cache/enhance/{vid}.json`；`ai_summarize` 未配置→`AI_NOT_CONFIGURED`，已配置→`NETWORK`；`set_app_icon` 只落设置不真换 Dock 图标。

### 12.3 验收（`scripts/verify.sh`，14:0x 实跑）

| 步骤 | 结果 |
|---|---|
| `cargo test --offline -p nemo-kernel` | 9 passed |
| G3 闸门 `node tools/test/kernel-contract.test.js` | **绿**（③ 10 op 均有调用点 · ④ 8 事件全在 bridge.rs） |
| IPC 闸门 `node tools/test/ipc-contract.test.js` | 绿（37/37/37/37 · 12/12/12 · 7/7/7） |
| `cargo test --offline -p nemotube --lib` | 59 passed（0 warning） |
| `web`: `tsc --noEmit` + `vite build` | 绿（64 modules；js 371 KB / css 56 KB） |
| `cargo build --offline -p nemotube` | 绿（35 MB debug 二进制） |
| 真机启动 `NEMO_MPV_VO=null npm run tauri dev` | 日志：`[mpv] kernel ready (1.0.0)` → `[mpv] ready` → `[yt] probe ytdlp=true proxy=true (0ms)`；data_root 4 个 JSON 首建成功；无 panic |
| 前端渲染（无头 Chrome 拉 :1420） | DOM 24 条视频行、五区/侧栏/列表/时长/来源齐全（mock 数据） |

### 12.4 M1 未做 / 已知风险（如实）

- **未在真窗口里点播过一次**（无人手点 UI）：`yt_play → 内核 → yt-play-state/yt-time-pos` 的整链只在「内核层 `mpv_smoke` 实测」+「后端单测」+「真实进程启动」三层分别验证，缺一次点击级联调；建议下一步人工点一条真实 YouTube 视频，看日志锚点 `[mpv] loadfile …` / `[mpv] 首帧 …`。
- `gpu` 窗口是独立窗口，不是嵌入 Stage；`geometry` / `pip` / `gl.rs` / `view.rs` 留 M1.5。
- 缩略图、真图标切换、真实账号/评论/增强层留 M2 / M2.5 / M3.5 / M3.6。
- 浏览器 mock 模式下 `yt_auth_login_poll` 按约定传 `user_code` 到 `device_code`（契约 v1.2 无 device_code 出参）。

## 13. M1 评审—修复闭环（2026-12-22 14:1x–15:0x；全队档）

用户质疑「只有交付经理在干活」→ 承认上一轮只用了两个通用编码代理、7 个专家角色没有真正进场；本轮按专家团 SOP 重开：**TeamCreate → 逐人派单 → 回传 → 修复 → 回归**。所有评审原文在 `docs/reviews/`。

### 13.1 角色与产出

| 成员 | 任务 | 产出 | 结论 |
|---|---|---|---|
| 严过关 QA | #1 验收 M1 | `docs/reviews/qa-m1.md`（325 行） | 内部「可收附条件」/ 对外 No-Go；P1=3（切行竞态真机 3 次复现 1 次、verify.sh 吞失败、前端 0 测试） |
| 卜宕机 DevOps | #2 打包就绪 | `docs/reviews/devops-m1.md` + `scripts/bundle-app.sh` + `tauri.conf.json`/`dev-mpv.sh`/`package.json` 改动 | **打包版原先无 `Contents/Frameworks` → 必 `MPV_UNAVAILABLE`**；修后 69MB / 50 dylib / codesign valid / 冒烟绿；内部自用 ✅，发 alpha ❌ |
| 颜好看 Designer | #3 设计评审 | `docs/reviews/design-m1.md`（302 行）+ `docs/DESIGN.md`（207 行） | 7.3/10（B+）可放行；必改 3 条（抽屉遮挡、空态文案/布局、960 Nowbar 塌陷+死断点）+ 对比度/字号硬编码 |
| 高见远 Architect | #4 架构复核 | `docs/reviews/architect-m1.md`（276 行） | fail：结构面守住；P0×4（假日志路径、`ytdl` 空转、`abort` 与 `catch_unwind` 口径、`device_code` 无来源）+ P1×10；**M1.5 嵌入渲染不动 KERNEL-CONTRACT** |
| 许清楚 PM | #5 M1.5 范围 | `docs/reviews/pm-m15.md`（121 行） | 6 工作项（W1 点击级联调=0 号任务）+ 8 条不做 + 3 条待拍板 |
| 贝洛奇 后端 | #6 修复 | `src-tauri/src/**`、`crates/nemo-kernel/src/**`、`scripts/verify.sh` | R1–R8 全修；kernel 14 / backend 72 单测 |
| 贾思敏 前端 | #7 修复 | `web/**`（`tokens-local.css`、`playGuards.ts`、`web/test/` 等） | 设计必改 + 对比度 + 前端测试 7 例；实测 A1 10/10+9/9、A3 22 PASS、B1/B2 逐条 ≥4.5 |
| 高见远 Architect | #8 ADR+闸门 | `docs/ADR-001-m1-contract-notes.md`、`docs/{KERNEL-CONTRACT,IPC,ENGINE}.md` 注记、`tools/test/*.js` | 三则 ADR（语义零改动）；闸门 ⑤.1–3 / ⑦.1–5 共 15 条新断言，6/6 破坏性自测按预期红 |
| 严过关 QA | #9 回归 | `docs/reviews/qa-m1-regression.md`（260 行） | **内部 GO（P0=0 / P1=0）**；对外仍 No-Go（剩余为 M1 范围项）；测试 68→93 |
| 卜宕机 DevOps | #10 重打包 | `docs/reviews/devops-m1.md` §9 | 最终代码重打包全绿；`logs/app.log` 冒烟与 `open -n -a` 均落盘（关掉「双击失明」）；dmg 被沙箱 grep shim 阻塞未验 |

### 13.2 本轮修复落字（实现口径变更，覆盖 §12.2 对应条）

1. **事件带 load 身份（R1）**：`crates/nemo-kernel/src/events.rs` 增内部 `TaggedEvent{epoch,event}`（对外 `KernelEvent` 8 事件名/字段/序列化面**不变**）；`mpv.rs` 以 `epoch + mpv playlist_entry_id` 判 START_FILE/END_FILE 归属；`player.rs` 在 dispatch play 成功后置 `active=true`、`play_lock` 串行 `yt_play`、`stop` 同锁；`bridge.rs` pump 改 `Weak<Core>` 并按 epoch 过滤（旧 epoch 只打日志不出事件）。满足 KERNEL-CONTRACT「load_seq 丢弃迟到事件」。→ 回归 11/11 无串台。
2. **shutdown 可重建**：`MpvPlayer::is_alive()`；`Core::kernel()` 发现 dead/None 用保存的 `kernel_tx` 重建（bridge rx 不变）；instance 不再被 bridge 线程永久 `Arc` 钉死（pump 持 `Weak<Core>`）。真机 SHUTDOWN 触发仍未验。
3. **日志文件（P0-1/R7）**：新增 `src-tauri/src/log.rs`：`logline!` = stderr（照旧）+ `<data_root>/logs/app.log`（UTC 毫秒时间戳、`sanitize_detail` 脱敏、单行 ≤2000 char、5MB 轮转 `.1`、失败静默）；`Core::init` 建 `logs/`。前端 `copy_log_path` 指向的路径现在真实存在。
4. **`verify.sh` 重写**：`run_cargo_test` 捕获输出 + 真实退出码 + 显示真实 `test result: ok. N passed`（不再 0 passed）；第 5 步 = `tsc --noEmit` + **`npm test`（7 例）** + `vite build`，全部按真实退出码判红；假 cargo 恒 101 自测变红 exit 1。
5. **yt-dlp 并发 ≤3 服务端约束**（`ytdlp.rs` std-only Gate(Condvar)+RAII Permit）；**settings 清洗**（`with_defaults` → `sanitize_known`，非法旧值回默认、未知键保留）；**`ytdlp_path` 收紧**（须可执行且 basename 含 yt-dlp/ytdlp 或 `--version` 像 yt-dlp，`/bin/sh` 被拒）；**`fetch_subs`** 临时目录改 `<data_root>/cache/subs/<pid>-<nonce>`（走 `safe_join`）。
6. **前端**：`tokens.css` 还原为上游原样 vendor；本地 8 处手改挪进 `web/src/styles/tokens-local.css`（`main.tsx` 在 tokens 之后 import；danger `#c5221f`、暗色补 5 变量、`--radius-xs/sm`、`--z-overlay/drawer/error`、`--drawer-inset: 368px`）。**待办**：回写小丑鱼 `tokens.json`/`extract_theme.py`（`DESIGN.md` §7）；`.empty-step-warn` 改不透明 `color-mix(danger 8%, surface)`；new token 值不得只靠「tokens 已改」验收，只认真窗口实测值。
7. **拖窗**：`Topbar` `.grow` 加 `data-tauri-drag-region`，`capabilities/default.json` 加 `core:window:allow-start-dragging`。
8. **ADR-001**（`docs/ADR-001-m1-contract-notes.md`）：A = M1 内核不消费 `MediaSpec.ytdl`（ytdl_hook 恒加载）；B = `panic="abort"` 保留，`catch_unwind` 只是 dev 兜底、release abort；C = `device_code` 不进 IPC、pending flow 以 `user_code` 为键。契约文档只加注记（`kernel-contract.json` 未改、revision 仍 2）。
9. **闸门加固**：`ipc-contract.test.js` 增 ⑦.1 入参键名（37/37 双静态）、⑦.2 载荷键名（9 处 emit 站点，覆盖 5/7；`yt-probe-changed` 变量载荷 note、`yt-skip` 白名单）、⑦.3 内核 4 码映射、⑦.4 信封形状（锚定 `json!(`）、⑦.5 emit 核查；`kernel-contract.test.js` 增 ⑤.1 `bridge_event_name` 8 值 / ⑤.2 `dispatch_op` 10 分支 / ⑤.3 `KernelError::code` 4 值。

### 13.3 当前验收数字（lead 复跑 + QA 回归，15:0x）

| 检查 | 结果 |
|---|---|
| `bash scripts/verify.sh` | ✅ exit 0：内核 5+9 passed · G3 绿（含 ⑤.1–3）· IPC 绿（含 ⑦.1–5）· 后端 72 passed · 前端 tsc 0 / npm test 7 pass / vite build 绿 |
| QA 回归 `docs/reviews/qa-m1-regression.md` | 内部 M1 **GO**（P0=0 / P1=0）；对外 No-Go（剩余为范围项：账号/评论占位、独立 mpv 窗口、无缩略图、打包 .app 未由 QA 实机验收） |
| 测试总数 | 68 → **93**（内核 14 + 后端 72 + 前端 7） |
| 打包 `.app`（`npm run build:app`，DevOps） | 68.92 MiB / `Contents/Frameworks` 50 dylib / `codesign --verify --deep --strict` valid（ad-hoc 未公证）/ 冒烟 `[mpv] kernel ready (1.0.0)` + `probe ytdlp=true mpv=true proxy=true` / `logs/app.log` 落盘（含 `open -n -a`） |
| 仍 ❌ / 未验 | 真点播仍无人手联调（QA 真机自动化链 11/11 已通，但 vo=gpu 真窗口出画未验）· SHUTDOWN 真机触发未验 · dmg 未验（沙箱 grep shim 挡 hdiutil；干净终端跑 `NEMO_BUNDLE_TARGETS=dmg bash scripts/bundle-app.sh`）· 未签名未公证 / 无 updater / 数据无自动备份 / yt-dlp 外部依赖 / arm64 only / 交付说明书六节未写 |

### 13.4 待用户拍板（挂着）

1. **GPL 许可**（DevOps R1）：小丑鱼 libmpv 为 GPL-2.0-or-later 构建（含启用 GPL 部分的 FFmpeg）；NemoTube 现为 Apache-2.0，`.app` 里无 GPL 原文/THIRD-PARTY/NOTICE。自用风险低；**发 alpha 前**需定：是否把许可证文件塞进 bundle Resources、是否改仓库 LICENSE/NOTICE（成本低做法已写进 devops-m1 §6 R1，DevOps 未擅改）。
2. **M1.5 三条决策**（PM，`pm-m15.md`）：① 嵌入失败要不要给「我用独立窗口」设置项（推荐 A 不加：默认嵌入 + 失败自动退回 + toast）；② PiP 进不进 M1.5（推荐 A 不进，M2 做）；③ 工时不够先砍 W5 Dock 图标还是 W6 空库引导（推荐 A 砍 W5 转 M2，保留 W6）。
3. **M1.5 开工前**：R3 的 0.5 人日 spike（`mpv_render_context` / `vo=libmpv` 嵌 NSView）先过；W1「点击级联调」当 0 号任务。

---

## 14. 以小丑鱼为基准的 UI / 交互对齐（2026-12-22 15:0x–16:2x；全队档）

**目标**：NemoTube（M1 已验收 `745f9de`）以 小丑鱼 v2.1.4 为基准，对齐功能模块 / 交互逻辑 / 界面展示 / 页面结构 / 组件样式 / 按钮位置与状态，并为两仓合并留可复用契约。基准仓（`/Users/sean/Projects/KaiTai-Live`）**只读，一行未改**。

**交付物**
- 四份评审：`docs/reviews/align-pm.md`（A/B/C 分档）· `align-design.md`（P0 9 / P1 12 / P2 5 + 实测）· `align-architect.md`（架构与同步方案）· `align-qa.md`（119 项断言）
- 契约：`docs/UI-CONTRACT.md`（245 行 v1：骨架与映射表 / C-1..C-3 冲突裁决 / 弹层唯一写法 + 2 登记例外 `.menu-scrim` `.kbd-help-scrim` / 状态词表 + 淡底约束 + 反馈层级 / 主题三轴 + token 口径 / 治理 5 规则 + 7 条冒烟清单）
- 设计资产管道：`tools/design/{upstream.json,sync-tokens.mjs,sync-icons.mjs}` → `web/src/styles/tokens.css`（生成物 sha256 `dc2357038955636c` · 10 blocks · 67 vars）、`web/src/components/icon-paths.gen.ts`（40 枚）、`web/src/styles/tokens-ext.css`（本仓扩展）；`tokens-local.css` 删除
- 设计闸门（`scripts/verify.sh` 第 6 步，6 项）：`tools/design/design-gates/{tokens.lint.js,skin-palette.test.js,icons.lint.js,contract.lint.js}` + `sync-tokens --check` / `sync-icons --check`

**已定决策**
- D-1 layout：`native→classic`（值域 classic|focus|cinema；Rust `LAYOUTS` 同步 + 旧档读时归一写回；`data-layout` 写 `<html>`；本轮不开放 UI 开关）
- D-2 danger：保留 `#c5221f`（浅色 on bg 5.32 ✓；上游 `#d93025` 仅 4.38）→ 提案 U-05 回写上游 default
- D-3 搜索：顶栏 0 控件；搜索下沉 rail `.rail-search` 275×36、`⌘F` 聚焦；`⌘K` 面板保留为增量（壳改 `.settings.palette`）
- 64px 轨语义：应用导航（全部更新｜收藏·历史｜设置沉底），删皮肤/明暗轮转键与直播域键（PM A1）
- 布局范围：只 classic；皮肤底纹 10 条（`--skin-art-bg`）、`--radius-xs→--radius-key` 改名、图标 size 收 3 档 → 阶段 3
- Toast：层级 90（契约唯一 z 字面量例外；设置视图 scrim=`--z-pip` 60 故仍可见，⌘K/评论/弹窗 100 在上）；时长 4000ms；右下 20/20；13/400；不按类型换底
- 反馈层级：动作级就地（`.c-copy`→「已复制」1.5s）；弹窗内校验走行内 `.form-err`（重命名 / 添加源）；全局 toast 仅页面级事件

**做了什么（PM A 档 12 条全落 + 设计师 P0 9 / P1 12 主体）**
- 壳层：shell-wash 四段渐变（body/topbar/rail/vrail）；64 轨 50×46 纯图标 + 3×22 光条 + 右缘渐隐线（≤960 隐藏）；顶栏只留面包屑（`.tb-logo` 24 + `.tb-chan` 14/600 + 已播%）；侧栏品牌字标 Nemo·Tube + v0.1.0 胶囊 + 添加/图钉(收起) + `.rail-search` + 只读读数页脚 + chips 副行；舞台 ≥961 12px 内缩（nowbar 892 / 960 → 724）；nowbar 无边框、进度 2px、左块不抢宽；`.btn` 描边式 + `.btn.ok/.btn.danger`；`.iconbtn`；`.seg>button`；`.ico` 统一；选中态收敛（brand-soft 配方 + seg 例外）；空态 4 键位行；`?` 浮层 + 设置›快捷键 17 条；皮肤命名 默认/宣纸；占位色全 `color-mix` 无紫系；8+1 条对比度修正
- 弹层：5 弹层统一 `.settings-scrim > .settings` 常驻挂载 + `hidden` 开合 + `closeDrawer(id)` 单出口 + `DRAWER_IDS` 即 Esc 序；全仓 `aria-modal` 归 0；scrim 统一 `rgba(20,22,28,.32)` 无 blur；设置改内容区整页视图（`[364,52,916,688]` 让位 nowbar；head 50：返回播放/标题/360×32 搜索/hint；nav 172 两组 6 tab、选中品牌实底）；评论抽屉右停靠 520
- 后端：`settings.rs` LAYOUTS + `migrate_legacy_layout` + `store.rs` load 写回 + 2 单测（`nemotube --lib` 74 passed）；DATA-MODEL / IPC / fixture 同步

**验收**
- `bash scripts/verify.sh` **6/6 全绿**（kernel 5+9 · kernel-contract · ipc-contract · nemotube --lib 74 · tsc + npm test 7/7 + vite build · 6 闸门）
- 闸门终点：tokens.lint `rawHex 0 / rawHexAnywhere 0 / offScaleFont 0 / radiusTokenScale 1(--radius-xs) / 其余 0`；skin-palette 24/24；icons.lint 0（KNOWN 清空）；contract.lint 5 规则全 0 硬卡；反向验证各做一次（故意改坏→红→还原）
- QA `docs/reviews/align-qa.md`：119 断言 **111 PASS / 5 FAIL / 3 N/A** → 5 FAIL 全修并复验：Q-F4 `loadStage` override 修切视图滞后；Q-F1 重命名空名改行内 `.form-err`；Q-F2 `.rail-foot` 裁字；Q-F3 `.tb-chan.idle` 回 600/ink；Q-F5 LTT 种子 vid 改 11 位
- lead 复跑 verify + playwright 实测：inbox 24 行 → 点 Linus 4 行 → 全部更新 24 行；点行起播无错；`.foot-row` 18/18；设置 `[364,52,1280,740]` z60、Esc 后 body 类摘除；`aria-modal` 0；控制台 0 错
- 仍偏离基准（非缺陷，已记录）：nowbar 无底纹；960 保留品牌头（搜索 y102）；vrail 4 键 vs 7 键（产品裁剪）；topbar border-bottom 0（按设计规格）；rail-search 宽 276 vs 275

**留给阶段 3 / 后续**：皮肤底纹 `--skin-art-bg` 10 条（sync-tokens 扩块 → 上游 proposal）· `--radius-xs→--radius-key` + U-01 · 图标 size 收 16/20/24 与 palette/contrast 去实心 · nowbar 四槽信息条 / 画面 playbar（B 档依赖 M1.5 W3/W4）· focus/cinema 布局（B3/B4）· tokens.lint 改 walk 新 CSS · GPL 与 M1.5 三决策仍挂（§13.4）

## 15. YouTube 账号登录 + 直连引擎 v0.1（2026-12-22 16:5x–17:2x）

| 项 | 决定 | 落点 |
|---|---|---|
| 账号登录（D-19 增量） | TV OAuth 设备码（`domain/ytapi.rs`，curl 子进程）+ Keychain（`domain/keychain.rs`，`security -i` stdin）+ 启动回载 + 过期自动 refresh；登录成功后订阅库为空自动导入一次 | `domain/account.rs` `/ keychain.rs` `/ sysproxy.rs`（代理空值回落系统代理） |
| 订阅导入上限 | `yt_account_import_subs` 默认 50 → **200**（= `SOURCES_LIMIT`）：旧值下再点一次只重复取前 50（`added=0 skipped=50`），>50 的订阅永久导不进 | `commands.rs` / `store.tsx` / `SettingsAdvanced.tsx` / IPC.md #33 |
| 拉取超时 | `FETCH_TIMEOUT` 20s → **60s** + 非缺失类失败**重试 1 次**（大频道 JSON 数 MB，并发 3 下 20s 常被误杀；并发触发 YouTube 偶发 400） | `domain/library.rs` / IPC.md §7 |
| mpv 找不到 yt-dlp | Finder 启动 PATH 无 `/opt/homebrew/bin` → `ytdl_hook.lua` 报 `youtube-dl failed: not found`；`run()` 启动时把 homebrew / usr-local / `~/.local/bin` 补进进程 PATH | `lib.rs::ensure_tool_path` |
| 直连引擎 v0.1 | `engine=direct` 真正生效：`watch` 页取 `visitorData` → InnerTube `player`（**VISIONOS** 客户端，匿名）→ `streamingData.hlsManifestUrl`（老视频回落 `formats` muxed）→ `MediaSpec{ytdl:false, http-proxy}` 交 mpv；失败本次 fallback ytdlp。**不建 `crates/nemo-yt`、无 loopback HLS、SABR 未做**；`max_height` 只在 muxed 回落生效 | `domain/engine.rs` / `player.rs::build_direct_spec` / IPC.md §3.1 / ENGINE.md 顶部备注 |
| 直连验证 | 单测 91 passed；真联网 `live_direct` resolve=HLS（1.2s）；libmpv（ctypes）带 `http-proxy` 播 HLS 直链：`duration=313.08`、`time-pos` 前进 ✓ | — |
| 直连引擎 v0.2（首帧超时修复） | v0.1 的 HLS 经代理起播 6–25s 波动，真机 15s 后 `MPV_NO_FIRST_FRAME`；VISIONOS 无 muxed、单给 mpv adaptive 直链 403（要求有界 Range），改用 **EDL**（`!delay_open` 音视频两条直链合流）实测首帧 0.9–1.5s（start=18 1.5s）→ 契约 **r3**：`MediaSpec.url` 允许 `edl://`（`docs/ADR-002`，revision 2→3，`spec.rs` / `kernel-contract.json` / `KERNEL-CONTRACT.md` / tests 同步）；`pick_stream` 优先 EDL，回落 HLS/muxed | `crates/nemo-kernel/src/{contract.rs,spec.rs}` / `src-tauri/src/domain/engine.rs` |
| 直连运行时保底 | `engine=direct` 的 `kernel:load-failed`（403 / `MPV_NO_FIRST_FRAME`）→ `bridge::on_load_failed` 调 `player::play_fallback_ytdlp(vid)` 自动重播 ytdlp（不弹错误）；`Core.direct_guard` 连续 2 次 fallback → 本进程后续不再尝试 direct（不改 settings.json）；直连首帧成功清零 streak。UI toast 未加（只写日志） | `bridge.rs` / `player.rs` / `state.rs::DirectGuard` |
| 直连 resolve 抗风控 | 真机复现：代理出口被 YouTube 风控时 `/watch` 302→`google.com/sorry`(429)，而首页仍 200、player 仍 `status=OK` → `fetch_visitor_data` 改从首页取 visitorData，`/watch` 仅作回落（2026-12-22，637de8e） | `domain/engine.rs` |
| 直连取流必须带 VISIONOS UA | 真机 `end-file error -16 no audio or video data played`；ctypes 复现：不带 UA 时 googlevideo 0.25s 返回 `[curl] HTTP error 403`，带 VISIONOS UA（或 `http-header-fields: User-Agent: …`）首帧 2.0s → `build_direct_spec` 走 `MediaSpec.headers` 下发 `User-Agent`（不动 mpv_options 白名单、不改契约） | `domain/player.rs` / `domain/engine.rs::DIRECT_UA` |
| 直连 v0.2 验证 | `cargo test`：nemo-kernel 14 passed、nemotube 93 passed（+DirectGuard/EDL 单测）；`scripts/verify.sh` 全绿；`live_direct` kind=edl（1.09s）；`mpv_smoke`（内核同参数）播 EDL：`Loaded dur=225` → `FirstFrame 1385ms`；ctypes 连续 EDL 首帧 1.1–1.5s（约 1/5 次 403 由 fallback 兜底） | — |

## 16. M1.5 W1–W3：内嵌画面（libmpv render API + 原生视图）+ 播放器列宽修复（2026-12-22 18:xx）

**症状**：点播放后 UI 显示「正在播放 / 已播 N%」、进度条在走、有声音，但**看不到任何视频画面**（用户截图报障）。

**根因（两条叠加）**：
1. 内核默认 `vo=gpu` 需要 Vulkan/MoltenVK，本机打包 Frameworks 只有 `libvulkan/libplacebo` 没有 ICD → mpv 报 `Error opening/initializing the selected video_out` → `Video: no video`（只有音频）；2. 即便 vo 可用，M1 走的是 mpv **独立窗口**（`force-window=yes`），网页里的 `.po-screen` 只是占位。

**决策**：按小丑鱼（参考实现）路线改用 libmpv **render API** 内嵌上屏（不改契约的 op/事件集合；`docs/IPC.md` 升 v1.3 仅加 1 条几何命令）：

| 项 | 决定 | 落点 |
|---|---|---|
| 输出模式 | macOS 默认 `vo=libmpv`（`idle=yes`、不再 `force-window`）；`NEMO_MPV_VO` 非空 = 强制旧路径（`null` 无头测试 / `gpu` 等），其它平台仍 `gpu` | `crates/nemo-kernel/src/mpv.rs`（`render_active`） |
| 渲染上下文 | 专用线程 `nemo-mpv-render` 内建 **OpenGL 3.2 core CGL 离屏上下文**（CGLChoosePixelFormat + `CGLSetCurrentContext`）→ `mpv_render_context_create(opengl)`；「创建线程 == 渲染线程」是硬要求 | `render/gl.rs` / `mpv.rs::render_loop` |
| 帧缓冲 | IOSurface 三缓冲环形 FBO（BGRA8、行距 64 对齐、`CGLTexImageIOSurface2D` → `GL_TEXTURE_RECTANGLE` + FBO）；渲染目标 = 视图物理像素（×backingScaleFactor，4K 封顶，<16 退回源分辨率）；`glFlush` 不 `glFinish`/不 `glReadPixels` | `render/gl.rs` |
| 上屏 | 裸 `NSView`（手写 `objc_msgSend`，不引 objc2）挂进 Tauri 主窗口 `contentView`，插在 webview **上面**（`addSubview:positioned:relativeTo:` Above）、圆角 16 对齐 `--radius-player`、`wantsLayer` + 黑底；`layer.contents = IOSurface`（一个 `CATransaction` + `setDisableActions:true`，避免 CALayer 隐式动画把画面冻住） | `render/view.rs` |
| 视图几何 | 前端 rAF 量 `.po-screen` 的 `getBoundingClientRect()` → 内缩量 `{l,t,r,b,host_w,host_h,epoch}` 经新 IPC #38 `yt_player_geometry` → 内核 `geometry` op → `render::apply_geometry`（`GeometryAck` 回执）；卸载时发全 0 → 隐藏。落主线程合并派发（`DISPATCHED` 原子量 + `dispatch_async_f(main_q)`，最新帧/最新几何优先） | `commands.rs` / `bridge.rs` / `mpv.rs::geometry` / `render/view.rs` |
| 线程安全 | 渲染线程只写原子量（`PIXEL_W/H`、`RENDER_READY`、`PENDING_SURFACE`、`PENDING_GEOM`），AppKit 调用一律回主线程；`Drop` 先 `alive=false` + 等 25ms 再 `mpv_terminate_destroy`；`render_context_create` 握手（`mpsc` 等 3s）确保 `loadfile` 不早于 render ctx | `mpv.rs` / `view.rs` |
| 首帧语义 | 内嵌路径下 `kernel:first-frame` 需「load 后第 2 次 time-pos」且 `video_ok=true`（渲染线程渲染出第一帧后置位）；`play/stop/END_FILE/SHUTDOWN` 清 `video_ok` + `set_render_ready(false)` | `mpv.rs` |
| 首帧宽高回填 | `vo=libmpv` 下 `FILE_LOADED` 时 mpv `width/height` 还是 0；`bridge::on_first_frame` 用 `kernel.media()` 回填 session 的 width/height（`[mpv] 首帧 1920x1080`、`po-meta` 不再 `0×0`） | `src-tauri/src/bridge.rs` |
| 隐藏时不再逐帧上屏 | 视图不可见（返回列表后 nowbar 只放音频）时渲染线程仍渲染但不 `deliver_frame`；覆盖态重新打开后下一帧恢复 | `mpv.rs::render_loop` |
| 顺带修的布局 bug | `panels.css` 评论抽屉让位规则写成 `body:has(.settings.drawer:not([hidden]))`——`hidden` 挂在 `.settings-scrim` 上、抽屉自身没有 `hidden` → 规则**恒真**：抽屉一挂载播放器列就永久让位 528px，1280 窗里 `.po-screen` 被挤成 **356×200**（标题/元信息也窄列换行）。改成 `body:has(.settings-scrim:not([hidden]) .settings.drawer)` → 画面区恢复 820×462 | `web/src/styles/panels.css` |
| 调试 | `NEMO_RENDER_DEBUG=1` 打印 `[mpv] view: …`（attached / geom / setHidden / setContents / ui_callback / flush skipped） | `render/view.rs::dbg` |

**验证（2026-12-22 18:xx–19:xx，macOS arm64，打包产物 69M）**：
- 单测：nemo-kernel 6 lib + 9 contract（含 `geometry_flip_math`）通过；nemotube `--lib` 93 passed / 2 ignored；web `tsc --noEmit`、`npm test` 7/7、`npm run build`；`ipc-contract.test.js` 绿（38 命令）；`scripts/verify.sh` 全绿（含设计闸门）。
- `mpv_smoke`（真实 EDL，经代理 + VISIONOS UA）：`[mpv] render: ready (vo=libmpv / OpenGL CGL offscreen / IOSurface)` → `[mpv] render: first video frame 1920x1080` → `FirstFrame{ms:1804}`。
- 真机 `NEMO_RENDER_DEBUG=1` 跑打包 `.app` 点首条视频：`[mpv] view: attached view=… host=… webview=…` → `[yt] engine=direct resolved kind=edl`（本次直连 -16 后自动 fallback ytdlp 成功）→ `[mpv] loaded 1920x1080 … AV1/Opus` → `[mpv] render: first video frame 1640x924 (src 1920x1080)` → `[mpv] view: geom l=412 t=116 r=48 b=222 base=(0,0 1280x800) flipped=false -> frame=(412,222 820x462) px=1640x924` → `[mpv] view: setHidden=false (render_ready=true geom_ready=true)` → `[mpv] view: setContents surface=0x… layer_null=false` 持续 ~30fps → `[mpv] 首帧 1920x1080 loadfile 后 …`；窗口截图像素测量：视频区恰为 CSS x 412..1231、y 116..577（820×462，16:9，画面内容 2.36:1 自带黑边），占位文案「正在播放 / 画面由内嵌 mpv 输出」不再出现于画面区；点「返回列表」→ `setHidden=true (geom_ready=false)`，列表正常无残留黑块。

## 17. 播放界面对齐小丑鱼：透明壳 + 视频垫底 + 全幅画面内 playbar + 三段式 nowbar（2026-12-23）

**症状**（用户报障）：「这播放界面怎么和小丑鱼太不像了，你要保证体验一致啊」——旧播放态是一张 820×462 圆角卡片（顶栏标题 + 进度 + 一排 `.po-ctl` 按钮），nowbar 是缩略图 + 进度条 + 跳过片头的长条；小丑鱼是「画面铺满 + 画面内底部 playbar（悬停浮现、顶缘红线、裸图标圆键）+ 三段式 nowbar（标题星 / 居中副信息 / 控件）」。

**决策：照搬小丑鱼的透明壳层级**（取代 §16 的「视频视图 Above webview + 圆角 16」）：

| 项 | 决定 | 落点 |
|---|---|---|
| 透明窗口 | Tauri `transparent: true` + `macOSPrivateApi: true`；`src-tauri/Cargo.toml` 的 `tauri` features 必须同步加 `macos-private-api`（tauri-build 校验 conf 与 Cargo features 一致，缺了直接构建失败）；WKWebView `drawsBackground=false` | `src-tauri/tauri.conf.json` / `src-tauri/Cargo.toml` |
| 原生层级 | `contentView ├─ MpvView（Below webview -1，cornerRadius 0，全幅）├─ 底板 plate（1×1 纯色 CGImage #0c0e12，contentsGravity=resize，垫在视频下兜底）└─ WKWebView`；**插入顺序：先插视频（Below webview）、再插底板（Below 视频）**，否则底板盖住视频变成「全黑有声」；透明窗口下 `layer.backgroundColor` 不进像素合成，只有 `layer.contents` 才有画面（首帧未到 / letterbox 必须靠底板）；不碰 NSWindow backgroundColor | `crates/nemo-kernel/src/render/view.rs` |
| 网页透明洞 | `main.tsx` 在 IS_TAURI 首帧前给 `<html>` 加 `native`；`App.tsx` 覆盖态给 `<body>` 挂 `po-on`（仅覆盖态；列表态摘掉 → body 洗色仍不透明、桌面不透出）；`html.native body.po-on` 下 `.player-overlay` / `.screen` 透明（露出 webview 下的视频），**`.stage` 必须 `visibility:hidden`**（覆盖层与 Stage 同在 `.stage-wrap`，webview 透明 → 不藏列表就会从透明画面里透出 header / 缩略图 / 文字；基准里 `.screen` 是实底天然盖住列表），`.nowbar` 补实底 `--color-bg` 且去掉了 ≥961 的 `margin:0 12px`（否则两侧 12px 成为透窗缝） | `web/src/main.tsx` / `web/src/App.tsx` / `web/src/styles/{panels.css,app.css}` |
| 全屏 | `body.fs-on`（覆盖态 && `ui.fullscreen`）藏三区壳（`.vrail/.rail/.topbar/.nowbar`）画面铺满整窗（基准 `body.fs-mode`）；窗口全屏走 Tauri `setFullscreen`，`ui.fullscreen` 由 `isFullscreen()` 回读 | `web/src/App.tsx` / `web/src/styles/app.css` |
| 覆盖态（PlayerOverlay） | 全幅 `.player-overlay > .screen`（圆角 0 / 无标题块）；`.screen-ov` 状态浮层（正在连接… / 播放已结束，基准 `.overlay` 的 145° 台标底渐变 + `.ov-title/.ov-sub`）；`.play-state` 暂停徽标（76 圆 `rgba(16,18,22,.72)` + blur + 30px 暂停图形，暂停常显、恢复淡出）；`.playbar` 画面内控制条（`padding:30px 14px 12px`、底部渐变、40 圆键 `.ctl` 24px 图标、`.volwrap` 裸喇叭 + 74px 滑条、`.pb-flex` 弹性空档、右侧全屏键）；**`.pb-seek` = 基准 `border-top:2px solid danger` 改造成可拖进度**（已播 danger 红 / 未播半透明白；静 2px / hover·拖动 4px；热区 `inset:-8px 0`；←/→ 10s、Home/End）；重试键紧贴暂停右（基准 #retry 位置；语义 = 重载当前视频/重试，失败回退后也可手动重试）；**不搬画质 hqBtn / 画中画 pipBtn 死按钮** | `web/src/components/PlayerOverlay.tsx` / `web/src/styles/panels.css` |
| 自动隐藏（pbWake） | 全局 `pointermove/pointerdown/keydown` 唤醒；2600ms 无操作后若「正在播 && 无抽屉/弹层 && 焦点不在 playbar 内」则 `.pb-idle`（`opacity:0; pointer-events:none`，`:focus-within` 除外）；暂停 / 连接中 / 出错常显 | `PlayerOverlay.tsx` |
| nowbar 三段式 | `.now-main`（`.now` 大号标题 + `.now-fav` 收藏星 28 圆，`.on` 实心 + warn）· `.now-prog`（`.prog-ico` 24 + `.prog-text` 居中：正在连接 / `频道 · 720p · 代理|直连` / 已暂停 / 已停止…）· `.controls`（`.ctl.ctl-sq.primary` 播放键 + `.ctl` 连播 + `.volwrap` + `.ctl.ctl-sq` 全屏），基线高 34；移除缩略图 / 进度条 / 跳过片头 / 评论键（基准 NowBar 无）；窄窗 ≤1180 收掉滑条与「连播」字样 | `web/src/components/Nowbar.tsx` / `web/src/styles/app.css` / `web/src/styles/panels2.css` |
| store | 新增 `actions.replay()`：用最近一次 `startPlay` 目标（或当前 `play.vid`）重新 `startPlay`；从未播/已结束（watched ≥ dur−10 → `resume_start_at` 返回 None）即从头播，播放中重试按续播点重载 | `web/src/store/store.tsx` |
| 契约 | `docs/UI-CONTRACT.md` §2 骨架 / §2.2 映射表 / §5 变体词表同步（`.screen/.screen-ov/.play-state/.playbar/.pb-*`，`.po-*` 退役） | `docs/UI-CONTRACT.md` |

**验收记录（2026-12-23，macOS arm64，打包 69.07 MiB / 50 dylib / codesign valid）**：
- `scripts/verify.sh` 全绿：kernel 6+9、kernel-contract、ipc-contract 38 命令、nemotube `--lib` 93 passed / 2 ignored、tsc、npm test 7/7、vite build、sync-tokens/sync-icons、tokens.lint、skin-palette 24/24、icons.lint、contract.lint。
- 启动：`[mpv] view: attached view=0x… plate=0x… host=0x… webview=0x…` → `[mpv] render: ready (vo=libmpv / OpenGL CGL offscreen / IOSurface)`；点播（direct 首帧 4–5s，偶发 -16/NETWORK 时自动 fallback ytdlp 成功）后 `geom l=364 t=52 r=0 b=60 base=(0,0 1280x800) -> frame=(364,60 916x688) px=1832x1376`、`setHidden=false`、持续 `setContents`。
- 窗口截图（`screencapture -l`，2x）像素测量：画面区恰为 CSS `[364,52 → 1280,740]`（916×688，四角直角实色，无圆角）；**透明洞回归**：修复前窗口截图的画面区里能 OCR 出列表 header「全部更新 按发布时间」与卡片文字（Stage 从透明 `.screen` 透出）；修后画面区 OCR 只剩视频内字幕，`stage{visibility:hidden}` 生效；整窗仅 `.screen` 区域为视频，顶栏/vrail/rail/nowbar 全不透明（`nowbar` 通栏 `(245,245,247)` 到两侧边缘）；列表态 body 不透明。
- 悬停态：`.playbar` 顶缘红线 `y=658-659`（2px）：已播段 `(181,52,42)` 红到 x=1001（69.5%，与 155s/225s 吻合）、未播段 `rgba(255,255,255,.28)`；控件中心 y=708：暂停/重试/喇叭/滑条/全屏（40 圆键，24px 图标，亮 240）；底部渐变（悬停 vs 空闲同点亮度 131 vs 221）；3.2s 后自动淡出（红线消失、无压暗）。
- 交互：点画面 → 暂停（中央 76 圆徽标：行 y=396 深盘 + 双竖条字形，暂停键变播放三角）；再点恢复（徽标淡出、图标回暂停双竖条）；点 `.pb-seek` 75% → 红条止于 x=1050（75.0%）；静音 → `.volwrap.muted` 喇叭变 danger 红（红像素 100+）、再点恢复白色；全屏键 → 窗口 `1710×1073@(0,39)`、`geom l=0 t=0 r=0 b=0 … px=3420x2146`、整窗只有视频 + 底部 playbar（红线 y=991-992，控件在 14/62/110/1656 起）无壳层无列表；按 F 退出全屏 → 窗口回 `1280×800@(215,92)`、geom 回 916×688；播放失败回列表 → `setHidden=true (render_ready=false geom_ready=true)`、窗口显示列表无残留视频。
- 备注：无可用窗口管理器的自动化键盘注入（CGEvent key）时灵时不灵，实际以鼠标点击为主验证；快捷键路径由 web 单测（`playState.test.mjs` 7 例）与代码路径保证（F/Esc/Space/M/←→）。

## 18. 内容客户端重做（对齐 MyDouyin / MyYouTube 并超越）：Dock + 顶栏大搜索 + 推荐网格 + 观看页 + 迷你条（2026-12-23）

**症状**（用户报障）：「我本地下载了 mydouyin，你可以看看人家的。界面好看，功能完整，适用体验高。你要超越它啊。你现在做了一坨出来，真的我都不知道怎么用了。体验连 youtube 自身的网页都不如！」——旧界面是「收件箱三栏管理面」（vrail/rail/topbar/stage/nowbar），不是内容客户端；且阶段一重写时观看页 `.screen` 与 `panels.css` 旧 `.screen{position:absolute;inset:0}` 冲突导致信息区/相关推荐叠在画面上（画面被全盖）。

**决策：信息架构整体换成 MyDouyin 式内容客户端（保留透明壳机制与既有弹层/状态机）**：

| 项 | 决定 | 落点 |
|---|---|---|
| 外壳 | 左侧浮动 Dock（首页/订阅/搜索/历史/收藏 + 底部账号/设置；未读红点；`aria-current`）+ 顶栏 `.topbar.tb2`（返回 + 页面标题 + 居中大搜索框「搜索 YouTube 视频、频道或粘贴链接 / ID」+ 账号胶囊） | `components/SideDock.tsx` / `HeadBar.tsx` / `styles/content.css` |
| 页面状态 | `Page = home｜list｜search｜ytchannel`；观看页不是 Page，由 `play.overlay` 覆盖在内容页之上（返回即回原页，滚动保留）；`ui.backPage` 单层返回栈；`ui.searchTick` 聚焦搜索框；`list` 页由 `view`(inbox/channel/playlist/history/favorites) 区分 | `store/state.ts` / `store/store.tsx` |
| 数据切片 | `home / search / ytchannel / watch` 四个切片（loading/loaded/error/cursor…）+ `Actions`：`openHome/openSubs/openHistory/openFavorites/openSearch/goBack/leaveWatch/loadHome/submitSearch/runSearch/searchMore/setSearchFilter/openChannel/channelMore/loadWatchDetail/setWatchUi/setSpeed/setQuality/toggleLike/addWatchLater` | `store/state.ts` / `store/store.tsx` |
| 封面 | `ntimg://localhost/v/<vid>` 封面 + `ntimg://localhost/g/<b64url>` 任意图（Rust 直连 + 7 天磁盘缓存）；失败回落渐变占位，不显示破图；卡片封面 16:9 + 时长角标 + 标题 2 行 + 频道头像/名 + views·published | `components/FeedGrid.tsx` / `core/format.ts::imgSrc` / `src-tauri/src/domain/imgcache.rs` |
| 搜索 | 输入即判：11 位 ID→直接播；YouTube 链接→`ytParseUrl`（视频/频道）；否则搜索页（排序 相关/播放量/最新/评分 × 时间 × 类型 三行 pill + 加载更多） | `components/ContentPages.tsx` |
| 频道页 | banner + 头像 + 名/ handle / 订阅数 / 视频数 + 简介 + 复制频道链接 + 视频网格 + 加载更多 | 同上 |
| 订阅/历史/收藏 | 订阅 = 左源列表（筛选 + 右键/⋯ 菜单 + 添加源 + 刷新全部/导入订阅）+ 右「全部订阅」网格（全部/仅看未读）；历史带进度条 + 清空；收藏空态引导 | `components/ListPage.tsx` |
| 观看页 | 左侧 16:9 画面（824×463 @1280，`watch-screen` 独立类名，不再挂 `.screen`）+ 信息区（标题/元信息/频道行「查看频道」/操作胶囊 赞·收藏·稍后看·评论·复制链接·重试/可展开简介）+ 右侧 380px 相关推荐（自动连播开关、点击即换、骨架/错误/空态） | `components/WatchPage.tsx` |
| HUD | 倍速 0.5–2（`watch.speed` → `yt_set_speed`）+ 画质「自动」+ `yt_watch_detail.heights`（`yt_set_quality(h,pos,paused)` 保位重载）+ 字幕（`yt_captions` json3 cues → 当前句 `.cap-layer`，无字幕禁用）+ 音量/进度拖动/全屏；空闲 2.6s 自动隐藏，暂停显示居中大播放徽标；悬停/点击 HUD 矩形内常显（按 `hudRef` 实际矩形判定，不再用旧的 `window.innerHeight-112`） | `components/WatchPage.tsx` |
| 自动连播 | 优先 `watch.detail.related` 第一条非当前 vid，回退 `stage.rows` 下一行；3s 倒计时不变 | `store/store.tsx::handleEnded` |
| 迷你条 | 返回内容页但仍在播 → 左下 `.minibar`（缩略图 + 标题 + 暂停/继续），点击回观看页；Dock 切页/查看频道/顶栏搜索会 `leaveWatch()` 收起播放面（不暂停，走迷你条） | `components/MiniBar.tsx` / `store.tsx::leaveWatch` |
| 播放稳定性（本轮实测修复） | ① 暂停中切画质：渲染线程渲染出首帧即发 `FirstFrame`（不再只靠 time-pos，否则暂停态 15s 看门狗误杀 → 播放面被错误关掉）；② direct 失败回退 ytdlp 沿用 `session.max_height` 与当前 `session.pos`（不再「选 720p 回退成 1080p / 从头播」）；③ 同 vid 回退重发的 `resolving` 不把用户已收起的播放面重新顶开（`overlay: same ? p.overlay : true`）；④ `yt-error` 后宿主补发的 `stopped` 不再把 `phase=error` 冲掉（错误面板保留）；⑤ 启动窗口 `center: true`（避免窗口落到屏外） | `crates/nemo-kernel/src/mpv.rs` / `src-tauri/src/{state.rs,domain/player.rs,bridge.rs}` / `web/src/store/state.ts` / `src-tauri/tauri.conf.json` |
| 设计闸门 | `tokens.lint.js` FILES 纳入 `content.css`（undef/rawHex/offFont/offRadius/overlongDur/offCurve/offGridSpace 全 0）；`icons.lint` 图标 68 名；`contract.lint` 5 条全 0 | `tools/design/design-gates/tokens.lint.js` |
| 快捷键 | `⌘F` 聚焦顶栏搜索框；`R` 按页刷新（首页换一批/搜索重跑/频道重载/其它 refreshCurrent）；其余 ⌘K/⌘⇧V/⌘,/?/Space/←→/F/M/Esc 不变 | `App.tsx` / `components/shortcuts.ts` |

**验收记录（2026-12-23，macOS arm64，打包 69M / codesign valid）**：
- `scripts/verify.sh` 全绿：kernel 6+9 + contract、ipc-contract、nemotube `--lib` 105 passed / 2 ignored、tsc、web npm test 8/8、vite build、sync-tokens/sync-icons、tokens.lint、skin-palette 24/24、icons.lint、contract.lint。
- 真机（pid 50102/52777/55990 多轮）：首页 4 列真封面网格 + `imgcache` 34 张落地；观看页 `geom l=76 t=60 r=380 b=278 -> frame=(76,278 824x463)` 视画面/信息区/相关推荐三块不重叠；点画面暂停（中心徽标像素验证）→ 时间停住，空格同效；倍速菜单 7 档、画质菜单 8 档（选 720p 后 `max_height=720 start_at=Some(...)`）；字幕加载出真实中文 cue；评论抽屉真数据（5 条、热门/最新、没有更多了）；相关推荐点击切换；顶栏返回/Esc 回首页 + 迷你条（点击重开）；全屏 F：`geom 0,0,0,0 frame=(0,0 1710x1073)`、壳层隐藏、退出恢复 1280×801；顶栏搜索「jazz piano」→ 20 条结果 + 三行筛选 + 空态引导；频道页头部 + 复制频道链接 + 网格；订阅页 10 源/1580 条/193 新；历史 13 条带进度；收藏空态；设置面板外观页；Dock 切页自动收起观看层。
- 已知限制：直连引擎（EDL）部分视频 15s 无首帧或 `end-file -16` → 自动回退 ytdlp（同会话 2 次后停用 direct），个别长视频起播 10–25s；失败时保留错误面板可重试。

## 19. 账号内容流（对齐 MyDouyin 的「订阅 207 频道 / 个性化推荐」）：TVHTML5 认证 InnerTube（2026-12-22）

**症状**（用户报障）：「还是和 mydouyin 差很多……比如订阅数不够，推荐质量也很差」。
根因（对着本地 MyDouyin 源码 `internal/yt/client.go` 逐条对照）：
1. **首页推荐走匿名 VISIONOS `FEwhat_to_watch`**（无账号上下文、只拿第一页），换一批还是同一批；
2. **订阅 = 本地源模型**：`yt_account_import_subs` 上限 50、每频道单独 `yt-dlp` 刷新（50 源里多数 `YTDLP_FAIL_UNKNOWN/NETWORK`），订阅页只剩十来条能看；而账号实际有 **198 个订阅频道**；
3. `yt_account_set_like` / `yt_account_add_watch_later` 还是「未实现」占位，点「赞 / 稍后看」必报错。

**决策**：
- `ytapi::tv_json`：TVHTML5 + Bearer 的统一入口，自动补 `context`（TVHTML5 7.20261125 / hl=zh-CN / gl=US / visitorData 自动记下后续携带）；401/403 → `AUTH_FAILED`，其余非 2xx → `NETWORK`；
- `account::try_token` / `access_token` 暴露给内容域；`account_set_like` → `like/like` | `like/removelike`；`account_add_watch_later` → `browse/edit_playlist` `WL` + `ACTION_ADD_VIDEO`（与 MyDouyin `client.go::SetLiked`、`playlists.go::AddToWatchLater` 同协议）；
- **首页 `yt_home_feed{cursor?}`**：登录态 = TVHTML5 `browse FEwhat_to_watch`（`tileRenderer` 解析：标题 / 频道 / 频道 ID / 时长 / LIVE / 播放量 / 发布时间）；刷新时过滤最近 400 条已展示 + 记住最远翻页点（frontier），不够一屏继续往后读（最多 3 页）；`cursor` 翻页；匿名 = 音乐 / 新闻 / 课程 / 体育 4 主题频道交错（对齐 `topicWall`），不再是匿名通用流；
- **订阅 `yt_subs_feed{cursor?, params?}`（新命令 #46）**：登录态 = TVHTML5 `browse FEsubscriptions`，摘掉「最相关」货架（`shelfRenderer` 有 header 且无 `tvhtml5ShelfRendererType`）后按最新混排**所有已订阅频道**；`channels` = 页内 `tabRenderer`（params 解码出 `UC…`，一次拿到 198 个频道，每个带 `params` 传回即只看该频道）；`cursor` 翻页；未登录 → `AUTH_REQUIRED`，前端仍走本地源旧视图；
- **前端**：`HomeSlice` 加 `cursor / loadingMore / source`、新增 `SubsSlice`（items/cursor/channels/params/channelId）；首页下滑自动加载 + 「加载更多」+ 来源说明；订阅页登录态 = `AccountSubs`（顶部频道 chips 横向滚动 + 混排网格 + 无限加载 + 刷新），未登录保留本地源布局；`views_text` / `published_text` 本地化（`localViews` / `localAgo`：「14万 · 5天前」）；登录态变化时首页与订阅切片自动清空重拉；
- 契约：`docs/IPC.md` v1.5（46 命令；#39 入参/出参扩展、#46 新增），`ipc-contract.test.js` 45→46，`web/src/core/{ipc,types}.ts` 同步。

**验收（2026-12-22 真机，账号 @seanwu3543）**：
- `scripts/verify.sh` 全绿（Rust 106 passed、web 8/8、IPC 46/46、tokens/contract/icons/skin 全 0）；
- 首页：「按你的账号观看兴趣推荐」个性化流（如「车贩子亏麻了？17:42」「2027款海豹06EV 14:26」）；点「换一批」换出另一批（东北实测 / DeepSeek V5…）；`cargo` 单测 `tv_tiles_and_continuation` 锁定 tileRenderer / 摘货架 / 频道 params 解析；
- 订阅页：「198 个订阅频道 · 最新上传按时间混排 · 已加载 30 条」，频道 chips（全部 / 新官场 / 大刘科普 / 鲁社长直播简报…）；点「大刘科普」→「该频道的最新上传 · 已加载 19 条」；
- 点赞 → 日志 `[yt] set_like ok`；稍后看 → `[yt] add_watch_later ok` + toast「已加入「稍后观看」」；
- 直连验证：TVHTML5 `FEwhat_to_watch` 首页 20 tiles / 5 continuation，下一页 20 tiles；`FEsubscriptions` 首屏 45 tiles + 207 tabs，下一页 15 tiles。

## 20. 账号内容功能补齐（对齐 MyDouyin 的剩余功能）：媒体库 / 订阅管理 / 本地屏蔽 / SponsorBlock / 字幕翻译 / 直播（2026-12-23）

**背景**：§19 交付账号内容流后，对照 MyDouyin 仍缺 7 项；本轮全部补齐。

**决策**：
- **后端（`forge.rs / account.rs / enhance.rs / commands.rs / lib.rs`，IPC v1.6，域 J 新增 5 命令）**：
  - `yt_library_feed{kind, cursor?}`（#47）：TVHTML5 browse `VLWL`（稍后观看）/ `VLLL`（赞过的视频）/ `FEhistory`（观看记录），解析 `tileRenderer`（含 history 的 `thumbnailOverlayResumePlaybackRenderer.percentDurationWatched` → `progress` 0–100），支持 `nextContinuationData` 翻页；未登录 → `AUTH_REQUIRED`；
  - `yt_account_remove_watch_later{vid}`（#48）：`browse/edit_playlist` `playlistId:"WL"` + `ACTION_REMOVE_VIDEO_BY_VIDEO_ID`；
  - `yt_set_subscribed{cid, subscribed}`（#49）：`subscription/subscribe|unsubscribe {channelIds:[cid]}`；
  - `yt_watch_detail` / `yt_channel_page` 出参补 `subscribed` / `liked`（读 TVHTML5 的 `subscribeButtonRenderer.subscribed` / `likeButtonRenderer.likeStatus`）；
  - `yt_hide_video{vid, hide}`（#50）/ `yt_hide_channel{cid, name?, hide}`（#51）：本地屏蔽落 `youtube-hidden.json`（`{videos:[vid], channels:[{id,name}]}`，视频上限 1000）；`home_feed` / `subs_feed` / 搜索返回前 `filter_hidden`。**TVHTML5 `tileRenderer` 只有频道名没有 `browseId`（`channel_id=""`）**，故 `hide_channel` 允许 `cid` 传空串按 `name` 兜底（存 `{id:"", name}`），`filter_hidden` 按 id 或频道名匹配；
  - **SponsorBlock**（`yt_enhance_get`）：`GET https://sponsor.ajay.app/api/skipSegments/<sha256(vid)[0..4] 或 vid>?categories=[sponsor,selfpromo,interaction,intro,outro,preview,filler,poi_highlight,music_offtopic]&actionTypes=[skip,mute,poi,full,chapter]`，4s 超时、404 = 无片段、失败保留旧值；解析后缓存；
  - **字幕翻译**（`yt_captions{vid, lang?, translate?}`，#43 扩展）：`POST clients5.google.com/translate_a/t?client=dict-chrome-ex&sl=auto&tl=zh-CN`，每批 24 条合并；已是中文（`is_chinese`：含 CJK 且无假名/谚文为主）不翻，返回 `translated:boolean`；
  - **直播搜索**：`yt_search` / `search_params` 加 `kind="live"` → `params:"EgJAAQ=="`；`TOPIC_CHANNELS` 第 5 个「直播」（`UC4R8DWoMoI7CAwX8_LjQHig`）在首页主题墙展示；
- **前端**：
  - `types.ts` / `ipc.ts` 同步 51 命令（`ytLibraryFeed / ytAccountRemoveWatchLater / ytSetSubscribed / ytHideVideo / ytHideChannel`、`ytCaptions(..., translate)`）；
  - Dock 新增「稍后看」（`sideDock` + `ViewKind "watchlater"`）；`ListPage` 三个账号列表页（稍后观看 / 观看记录带进度 / 赞过的视频）复用新组件 `AccountLib`（滚动加载、刷新、网格、筛选与空态），本机历史 / 本机收藏页顶部加「账号观看记录 / 赞过的视频」切换；
  - `FeedGrid` 卡片右上 `⋯` 菜单（`vcardx-ops / vcardx-pop`）：稍后观看列表里「从稍后观看移除」；推荐 / 订阅 / 搜索 / 频道页 / 稍后看 / 赞过里「不感兴趣」「不看此频道：{频道名}」（tile 无 `channel_id` 时按名字屏蔽）；点击后从各列表移除 + toast 可「撤销」；
  - 观看页：频道行「已订阅 / 订阅」胶囊（`ytSetSubscribed`，与频道页/观看页三处状态同步）、「已稍后看 / 稍后看」态、赞态随详情；字幕 HUD 新增「译」键（`capTr`，自动开字幕）+ 字幕层「译为中文」徽标；
  - **SponsorBlock 前端**：`play-state` 进 `playing/resolving` 时 `ytEnhanceGet(vid,["sb"])` 取片段排序；`yt-time-pos` 命中 `[start,end)` 且未跳过的片段 → `dispatch({type:"skip", ev})` 出 toast（按 `category` 本地化：赞助/片头/片尾/字幕/互动提醒/自身推广/预览/填充/精彩/凑数/会员推广/惊吓…）+ 8s 内可「撤销」（回到原位置、记入 `sbDone` 不重复跳），`store` 内 `seekAbs(end)`；
  - `CSS`：`content.css` 追加卡片菜单与 `.cap-tr`（全 token，过 tokens.lint）；`Toast.tsx` 补全 SponsorBlock 类别中文名；
- 契约：`docs/IPC.md` v1.6（51 命令、域 J 说明、`FeedVideo.progress`、`WatchDetail.subscribed/liked`、`ChannelPageResult.subscribed`、`CaptionsResult.translated`），`ipc-contract.test.js` 46→51（⑦.5 白名单文案更新为「前端本地 dispatch」）。

**验收记录（2026-12-23，macOS arm64，打包 69M / codesign valid）**：
- `scripts/verify.sh` 全绿：kernel 6+9 + contract、ipc-contract（51/51）、nemotube `--lib` 113 passed / 2 ignored（新增 `hidden_channel_name_only_matches_nameless_tiles`、`hidden_filter_drops_videos_and_channels`、`live_search_and_library_bids`、`tv_account_state_fields`、`translate_reply_and_chinese_detection` 等）、tsc、web npm test 8/8、vite build、sync-tokens/sync-icons、tokens.lint、skin-palette 24/24、icons.lint、contract.lint。
- 真机（pid 3732 → 5229）：
  - Dock「稍后看」→「稍后观看 · 来自 YouTube 账号 · 已加载 15 条」，卡片 `⋯` →「从稍后观看移除」→ toast + 15→14 + `[yt] remove_watch_later ok`；
  - 首页卡片 `⋯` → 菜单出现「不感兴趣 / 不看此频道：xxx」（TVHTML5 tile 无 channel_id 按名兜底）：点「不看此频道」→ 卡片消失 + toast「已屏蔽「xxx」，以后不再推荐」+ `[yt] hide_channel cid= hide=true`，`youtube-hidden.json` 落盘；重启后该频道仍被过滤；点 toast「撤销」→ `hide=false` 落盘移除 + toast「已取消屏蔽频道」；「不感兴趣」同理（`[yt] hide_video vid=… hide=true/false`，文件 `videos` 增减）；
  - 观看页：频道行「已订阅」→ 点击切换「订阅 / 已订阅」+ toast + `[yt] set_subscribed ok`；「稍后看」胶囊变「已稍后看」+ `add_watch_later ok`；字幕「译」→ 英文 cue 变中文 + 「译为中文」徽标；
  - SponsorBlock：`[yt] sponsorblock vid=eTChBGvqBos segments=1` + toast「已跳过赞助 56s」+「撤销」→ 回原位置且 `sbDone` 不再重复跳；
  - 搜索「新闻」→ 19 条 → 类型选「直播」→ 20 条直播结果（卡片带「直播」角标、x,xxx 人正在看）；
  - Dock「历史」→「观看历史 · 来自 YouTube 账号的观看记录·卡片带观看进度·已加载 15 条」，「本机历史」可切回（共 18 条）；Dock「收藏」→「赞过的视频 · 来自 YouTube 账号 · 已加载 15 条」；
  - 已知限制：TTML 字幕翻译为逐条文本；SponsorBlock 按完整视频时长拉取片段；频道屏蔽按名兜底时同名频道会一并过滤。

## 21. 域 K 哔哩哔哩 / 抖音（对齐 MyDouyin 的 B 站 / 抖音匿名部分）：后端 10 命令 + 前端全链路接入（2026-12-23，IPC v1.7）

**背景**：§7 已把 MyDouyin 列为参考对象；§20 补齐账号侧功能后，用户要求「把 MyDouyin 的 B 站、抖音部分都搬过来」，并把前端一并接到成品（首页 / 搜索 / 观看页 / 评论 / 历史收藏贯通 + 真机验证）。

**决策 · 后端（`commands.rs` 61 命令 → `domain/{share,bili,douyin,abogus,wbi}.rs`）**：
- **范围 = 匿名可用部分**（MyDouyin 的 B 站 / 抖音登录态功能不搬）：B 站走 `api.bilibili.com`（自实现 WBI 签名 `wbi.rs`（MD5），设备指纹 `buvid3/buvid4` 落 `<data_root>/bili-device.json`）；抖音走 `www.douyin.com/aweme/v1/web/*`（自实现 `a_bogus` `abogus.rs`（SM3/RC4），`ttwid` 落 `douyin-device.json`，列表 aweme JSON 进 `douyin-aweme-cache.json` 供详情 / 播放地址 / 相关推荐拼装）。**不新增 crate / 依赖**，出网一律 `/usr/bin/curl`（B 站硬超时 12s、抖音 15s、短链解析 12s ≤5 跳）。
- **10 条新命令 #52–#61**（§2 域 K，`docs/IPC.md` 已同步 v1.7）：`yt_resolve_link`（分享文案 / 短链 / `av` 号 → 规范链接）、`yt_bili_feed`（推荐流 + `fresh_idx`）、`yt_bili_popular`（分页）、`yt_bili_ranking`（`rid` 分区）、`yt_bili_search`（`order` 排序 + 分页）、`yt_bili_suggest`、`yt_dy_feed`（`refresh_index`）、`yt_dy_related`、`yt_dy_hot`、`yt_dy_suggest`。失败一律 `NETWORK`（detail 不含 cookie / buvid / ttwid / msToken）；`yt_douyin` 热榜 `hot_value:0` 的置顶条 `hot_text` 为空串（对齐 MyDouyin `HotSearch` 只给 word+hot_value）。
- **vid 前缀贯通**：`bili:BVxxxxxxxxxx` / `dy:<10–22 位 aweme_id>`；`yt_play` / `yt_play_from_clipboard` / `yt_watch_detail` / `yt_comments_list` / `yt_comments_replies` / `yt_history_*` / `yt_fav_*` / `yt_set_quality` / `yt_captions` / `yt_enhance_get` 按前缀分派，YouTube 11 位语义不变。
  - 播放：B 站 `/x/player/playurl` durl 单文件 mp4；抖音 `www.douyin.com/aweme/v1/play/?…` 302 终点 CDN mp4 → 均 `MediaSpec{ytdl:false, headers:[UA, Referer]}` 直链，**不检查 yt-dlp、不走 direct→ytdlp 保底**（`session.engine = "stream"`）；`yt_set_quality` 对 B 站按新高度重取流、抖音忽略高度重播。
  - 详情：B 站 `subs_text = "分区 · tname"`、`channel_id:""`、`tags`/`heights`/`web_url`；抖音 `channel_id = sec_uid`、`subs_text` = 粉丝数、`heights:[]`、`stats_text = "N 评论 · N 收藏 · N 分享"`、`web_url`；`source` 字段区分 `youtube|bili|douyin`。
  - 评论：B 站匿名每页最多 3 条且无翻页 → `cursor:null`，`all_count > items.len()` 时出参 `limited:true`；抖音匿名回复接口空响应 → 恒 `{items:[],cursor:null}`（不报错），评论内嵌 `replies_preview` ≤1 条。
  - 账号动作（`yt_account_set_like` / `yt_account_add_watch_later` / `yt_set_subscribed`）仅 YouTube：非 11 位 vid 回 `URL_INVALID`。
  - 图片：`ntimg://localhost/g/<b64url>` 白名单增 `hdslb.com` / `biliimg.com` / `douyinpic.com` / `byteimg.com`（按域带 UA + Referer）；`/v/<vid>` 仍仅 11 位 YouTube vid。
- **`douyin.rs::parse_ttwid` 修复（真网冒烟暴露）**：原实现只截第一个 `\r\n\r\n` 前的头块，而走代理时 `curl -i` 会先输出 `HTTP/1.1 200 Connection Established` 头块 → 抓不到 `set-cookie: ttwid=…`。改为逐行扫全部响应头（`get(..11)` 防非 ASCII 边界），补单测 `via_proxy`。
- 契约：`docs/IPC.md` v1.7（61 命令 + 域 K 小节 + 交叉行为），`ipc-contract.test.js` 51→61（⑦.1 静态解析 61/61），`web/src/core/{types,ipc}.ts` 同步。

**决策 · 前端（`web/`，不新增依赖）**：
- **导航**（⚠️ 已被 §22 修订：平台升为顶层切换卡，非 Dock 导航键；搜索「来源」分段已删）：「B站」「抖音」两键（`tube` / `live` 图标，复用 LOCAL_ICONS）→ `ui.platform: "youtube" | "bili" | "douyin"`，三键共享 `page === "home"` 各自渲染 `YouTubeHome` / `BiliPage` / `DouyinPage`。
- **B 站页**（§22 起为上图区，内容同）：栏目 pill（推荐 / 热门 / 排行）+ 排行分区 pill（全站 / 动画 / 音乐 / 游戏 / 知识 / 科技 / 生活 / 美食 / 影视 / 鬼畜）；推荐 = 「换一批」递增 `freshIdx`（由后端 `next_fresh_idx` 回填）；热门滚动自动 + 底部「加载更多」分页；排行 30 条。
- **抖音页**：栏目 pill（推荐 / 热榜）；热榜 `<ol class="hot-list">`（排名前 3 高亮、`label` 映射 新/热/爆、`hot_text` 展示），点击热词 → 搜索联想页；推荐流「换一批」递增 `refreshIdx`；观看页相关推荐在 `isDy` 时增「换一批」→ `yt_dy_related` → `watch/related` 合并去重。
- **搜索**（§22 起改为三平台各一份搜索切片，不再有「来源」分段）：`submitSearch` 识别 11 位 vid / YouTube 链接 / B 站与抖音链接或分享文案（`bilibili.com|b23.tv|bili2233.cn|douyin.com|iesdouyin.com|BV…|av…`）→ `yt_resolve_link` 命中即播、失败 toast 不退回搜索；B 站按 `ui.platform` 走 `yt_bili_search`（排序 pill：综合/播放/最新/弹幕/收藏）+ 分页追加；抖音匿名只给 `yt_dy_suggest` 联想词 + 登录提示（接口 2483）。
- **顶栏搜索联想**：B 站 / 抖音下输入 ≥1 字防抖 220ms 拉 `yt_bili_suggest` / `yt_dy_suggest`（seq 防迟到），下拉开 `.tb2-sug-item`，点击即搜；外点关闭 / Esc 优先关联想。
- **观看页**：外部 vid 隐藏「订阅 / 查看频道 / 点赞 / 稍后看」与频道行操作，保留收藏（本机）、评论、复制链接（`web_url` 优先、缺省按前缀拼原站链接）、重试；B 站展示 `#tag` 标签（前 12）与画质菜单，抖音不展示画质菜单；meta 增 `stats_text`，抖音不再重复展示裸点赞数（`views_text` 已含「N 赞」）；resolving 文案区分「正在解析 B 站 / 抖音视频直链」。
- **评论抽屉**：B 站 `limited` 时顶部提示「B 站匿名接口每页最多 3 条评论 · 查看全部请复制链接到 B 站打开」且无底部分页；抖音回复区只展示内嵌 `replies_preview`（`noReplies` 不显示「展开 N 条回复」）。
- **封面**：`FeedGrid.thumbSrc(vid, thumb?)` 统一三类 —— 显式 `thumb`（`ntimg://localhost/g/<b64>`，`hdslb` / `douyinpic` 走白名单）→ 本机 `vidmeta` 缓存 → 11 位 YouTube `ntimg://localhost/v/<vid>` → 占位字形。
- **外部 vid 元数据本机缓存 `core/vidmeta.ts`**（补后端历史 / 收藏对外部 vid 不给 `video` 的缺口）：`rememberVid/rememberFeed/lookupVid`，localStorage key `nemotube.vidmeta.v1`，≤400 条按 `at` 淘汰，异常静默；`store.tsx::historyVideo` 对 `bili:` / `dy:` 优先 library 回填 → 否则 `vidmeta` 合成 → 否则 missing；列表页改用它还原卡片而非裸 vid。
- **状态**：`state.ts` 增 `bili` / `dy` 切片、`search.{platform,page,hasMore,suggest,suggestLoading,suggestErr}`、`ui.platform`、消息 `platform` / `search/start(+platform)` / `search/platform` / `search/suggest/*` / `bili/*` / `dy/*` / `watch/related`；迟到响应按 `q` / `vid` 丢弃（`search/suggest/ok`、`watch/related` 返回原 state 引用）。
- **样式**：`content.css` 追加 `.tb2-search-wrap/.tb2-sug/.hot-list/.watch-tags`，`panels2.css` 追加 `.c-limited`；全部走 token（无裸 hex / 档外字号 / 2px 网格外间距）。

**验证**：
- `scripts/verify.sh` 全绿（2026-12-23）：kernel 6+9、ipc-contract **61/61**、nemotube `--lib` **147 passed / 4 ignored**、tsc、web `npm test` **20/20**（新增 `web/test/platform.test.mjs` 12 例：reducer 多平台 / vidmeta / mock 全命令；`run.mjs` 增打 `vidmeta.ts` + `mock.ts`，并清空缓存目录 + `outbase=src` 防旧产物）、vite build、sync-tokens / sync-icons、tokens.lint、skin-palette 24/24、icons.lint、contract.lint。
- **真网冒烟**（cargo `--ignored` live）：`domain::bili::tests::live` 与 `domain::douyin::tests::live` 通过（抖音实测 `7720606193575611648` → `www.douyin.com/aweme/v1/play/?…`）；`parse_ttwid` 增加代理 CONNECT 头块用例。
- **浏览器预览（mock 后端）无头冒烟**（Chrome headless + vite build 产物）：B 站 首页 20 卡 → 换一批 → 热门 20 + 加载更多 40 → 排行 30 + 科技分区 → 搜索联想 8 条 → 搜索「编程」20 条（标题前缀）+ 加载更多 40 → 观看页标题 / B 站标签 / 评论 limited 提示 → 抖音 推荐 10 卡 → 热榜 20 条 + 热门标签 → 点热词出 8 个相关词 → 抖音搜索联想 8 条 → 抖音观看页 meta「N 评论 · N 收藏 · N 分享」+ 相关推荐「换一批」内容变化 + 无画质按钮 + 评论无 limited 提示 → 搜索框粘贴 B 站 URL 直接起播 → 切回 YouTube 首页 12 卡；唯一控制台噪声是浏览器预览下 YouTube 封面 `ntimg://` 协议不被 Chrome 支持（既有现象）。
- **打包**：`scripts/bundle-app.sh`（含 `NEMO_BUNDLE_SMOKE=1`）重打 `NemoTube.app`（2026-12-23 02:47，**70M**，`Contents/Frameworks` 50 dylib，codesign --verify --deep --strict valid，smoke 出 `[mpv] kernel ready (1.0.0)`）。
- **已知限制**：抖音匿名详情 / 搜索需登录 → 详情依赖 aweme 缓存（缓存缺失时提示从推荐流重新打开）、搜索只给联想词；B 站评论匿名仅 3 条标 `limited`；抖音回复匿名恒空；后端历史 / 收藏对 `bili:` / `dy:` 条目无 `video` 对象（靠前端 `vidmeta` 本机缓存还原，清缓存后退回占位）；mock 模式封面为空占位（不触网）。

## 22. 平台升为顶层维度：Dock 切换卡 + 三平台独立用户体系（2026-12-23 11:0x–11:3x；修订 §21 导航/搜索口径）

**背景**：§21 落地后用户指出信息架构有误——「B 站和抖音肯定是和 YouTube 属于同一层级的，你应该做一个切换卡给我切换，都是有独立的用户体系。订阅、搜索、历史、收藏、稍后看等等都是独立的」。§21 把 B站/抖音塞在 Dock 导航键、搜索页用「来源」分段切换，等于把平台当成 YouTube 下面的子栏目 → 本轮整层重构。

**决策 · 平台即顶层维度（`ui.platform`）**：
- **Dock 顶部平台切换卡**（`SideDock.tsx`）：`role="tablist" aria-label="平台切换"`，3 个 `role="tab"` 按钮（YouTube `tube` / B站 `monitor` / 抖音 `live`，`aria-selected`、`aria-label="切换到 {平台}"`）；其下才是 6 个一级导航（首页 / 订阅 / 搜索 / 历史 / 收藏 / 稍后看），导航 `aria-label` 带平台前缀（如「B站 首页」）。
- **平台选择持久化**：`localStorage` key `nemotube.platform.v1`（`loadStoredPlatform` / `storePlatform`，异常静默回退 `"youtube"`）；刷新后停在原平台。
- **`switchPlatform(p)`**（`store.tsx`，替换原 `setPlatform`）：保留当前页，把整页数据换成该平台自己的——首页按 `loaded` 懒加载（YouTube `loadHome` / B站 `loadBili` / 抖音 `loadDyHot|loadDyFeed`）；历史 / 收藏 / 稍后看页调 `loadStage({view, platform})` 重拉；搜索页切过去直接显示该平台自己的切片（关键词 / 结果 / 分页 / 联想，互不串）；观看覆盖层被打断时先 `leaveWatch`。
- **三平台独立用户体系口径**：
  - **YouTube**：账号体系（登录 / 订阅动态 / 稍后观看 VLWL / 赞过 VLLL / 观看记录 FEhistory）原逻辑不变，仅 `platform === "youtube"` 时触发账号侧加载。
  - **B站 / 抖音**：匿名无账号 → **订阅**是独立提示页（`{平台} 订阅暂未接入`，说明匿名接口无关注列表，带「去 {平台} 首页」）；**账号面板**（`SettingsAdvanced.tsx::PlatformAccountTab`）展示「{平台} 账号 · 匿名 · 匿名浏览 无需登录」，带「切到 YouTube 账号」按钮；顶栏账号胶囊与 Dock 沉底键显示「B站 匿名 / 抖音 匿名」；**历史 / 收藏** 仍存本机库但按 `vid` 前缀过滤（`loadStage` 里 `vidInPlatform`，YouTube 历史页看不到 `bili:` / `dy:`，反之亦然）；**稍后看** 由新模块 `core/locallib.ts` 按平台独立存本机（`nemotube.watchlater.v1`，≤200 条，去重置顶，`wlHas/wlAdd/wlRemove/wlList`，无 localStorage 时退化模块内存供单测）；观看页「稍后看」对 B站 / 抖音 外部视频可用（文案「已在本机『稍后看』」）。
- **分平台搜索切片**：`AppState.search` → `searches: Record<Platform, SearchSlice>`（三份独立）；所有 `search/*` 消息带可选 `platform`（缺省 = `ui.platform`），`setSearch(state, p, fn)` 只改一份；`searchSeq` 改 `Record<Platform, number>`；迟到响应按 `state.searches[p].q` 丢弃；搜索页删掉「来源」分段（平台只由切换卡切）；顶栏搜索框与 R 键重试读 `searches[ui.platform]`；`feed/hide` 对三份切片同时 drop。
- **视频归属判定**：`platformOfVid(vid)`（`bili:` → bili、`dy:` → douyin、其余 → youtube）与 `vidInPlatform(vid, p)` 收口在 `state.ts`，前后端同一口径。
- **观看页外部视频 `addedWL` 初值**：`watch/start` 与 `play/prepare` 走 `wlHas(vid)` 决定是否已在本机稍后看。
- **`yt_history_clear` 增可选入参 `scope`**（契约四处同改：`docs/IPC.md` #22、`web/src/core/ipc.ts`（实参字面量 `{ scope: scope ?? "" }`，⑦.1 静态解析仍 61/61）、`src-tauri/src/commands.rs`、`domain/history.rs::clear(scope)`）：`"youtube" | "bili" | "douyin"` 只清该平台（`in_scope` 按 vid 前缀：`bili:` / `dy:` / 其余），`""` 或未知 = 清全部；前端 `clearHistory` 按当前平台传 `scope` 并在确认框标题/正文写明「三平台独立」；`mock.ts` 同步支持 `scope`。新增 Rust 单测 `scope_matches_by_vid_prefix`。
- **构建**：`web/test/run.mjs` 增打 `src/core/locallib.ts`，并给 esbuild 加 `splitting: true`（多入口共享同一份模块实例，避免 `state.ts` 与 `locallib.ts` 各自内联导致 `wlAdd` 写入的内存实例与 `wlHas` 读的不是同一份）。
- **样式**：`content.css` 追加 `.plat-switch / .plat-cap / .plat-btn(.on)`，走 `--color-surface-2 / --color-line / --color-brand-soft / --color-brand / --radius-card / --radius-btn / --text-micro / --dur-fast / --ease-out`；tokens.lint 通过。

**验证**：
- `scripts/verify.sh` 全绿（2026-12-23 11:2x）：kernel 6+9、ipc-contract **61/61**、nemotube `--lib` **148 passed / 4 ignored**（+1 `scope_matches_by_vid_prefix`）、tsc、web `npm test` **23/23**（+3：搜索分平台切片 / locallib 本机稍后看 / `yt_history_clear` scope）、vite build、sync-tokens / sync-icons、tokens.lint、skin-palette 24/24、icons.lint、contract.lint。
- **浏览器预览无头冒烟（mock）ALL OK**：切换卡 3 tab；默认 YouTube 首页 12 卡 → 切 B站 首页 20 卡（`aria-selected`、顶栏胶囊「B站 匿名」、沉底「匿名」）→ 换一批 / 热门 40 / 排行 30 + 科技分区 / 联想 8 → 搜索「编程」20→40 → 切 YouTube 搜索页输入为空 → 切回 B站 结果 40 且关键词保留；观看页标签 / 收藏 / 本机稍后看 / 评论 limited；历史 / 收藏 / 稍后看逐页切平台整页替换且不串（B站 历史 1 条 vs YouTube 5 条；B站 稍后看 1 条、抖音 0 条、YouTube 账号提示）；YouTube 订阅页 `.subs-layout`（全部订阅）→ 切 B站 / 抖音 各自独立「订阅暂未接入」提示页；抖音 首页 10 卡 / 热榜 20 / 热词→相关词 8；B站 账号面板匿名说明 +「切到 YouTube 账号」按钮真切平台并更新选中态；切回 YouTube 首页 12 卡；刷新后记住 B站（`aria-selected` = 切换到 B站 + 20 卡）；控制台过滤后 0 噪声。

**已知限制（如实）**：
- B站 / 抖音 匿名接口无关注列表 → 订阅只能提示；无登录态功能；收藏 / 历史 / 稍后看存本机（清 localStorage 或换机丢失）。
- 搜索切平台是「各留各的切片」（不共享输入框内容）；切平台不清空切片，只切换显示。
- 抖音观看页「换一批」仍沿用既有 `watch/related` 合并去重口径（追加式，非整页替换）。

---

## §23 B站观看页 URL_INVALID 修复 · 对齐小丑鱼的 10 个界面原型 · B站/抖音登录能力方案（2026-12-23 12:0x–12:4x）

**起因**：用户报障三件事——(1) B站 观看页报「链接无效：只支持 YouTube 视频、频道或播放列表链接（URL_INVALID）」；(2) B站/抖音 只有匿名，需要登录能力；(3) 界面和原生小丑鱼差距变大，先出 10 个原型、核对需求后再改。

**A. B站 观看页 URL_INVALID（已修）**
- **根因**：`commands.rs::yt_watch_detail` 按前缀分派时把带前缀 vid `bili:BVxxxxxxxxxx` 原样传给 `domain::bili::detail`，而 `detail` 只认裸 12 位 `BV…`（`is_bvid`）→ 返回 `invalid("bvid must be 12 chars starting with BV")` = `URL_INVALID`；前端 `errors.ts` 的通用文案又只提 YouTube，误导成「不支持 B站」。
- **修复**：`domain/bili.rs` 新增 `bvid_any(vid)`（`bvid_of` 去前缀 **或** 裸 `is_bvid` 直通），`detail` 改用它；新增单测 `bvid_any_accepts_prefixed_and_bare`（带前缀 / 裸 / 带空白 / 短 id / 空串）。其它路径已核对均兼容前缀：`history::add` / `favorites::add` / `player::resolve_vid` 走 `url::is_any_vid`，`comments::list/replies` 走 `is_bili_vid`，`douyin::detail` 走 `aweme_id_of`。
- **文案**：`web/src/core/errors.ts` `URL_INVALID` 改为「链接无效：支持 YouTube 视频 / 频道 / 播放列表，以及 B站、抖音的视频链接」（唯一文案源，IPC.md 不重复写文案）。

**B. 对齐小丑鱼的 10 个界面原型（`docs/proto/ui-align-10.html`，单文件、零外链、`file://` 直接打开）**
- 令牌与几何照抄小丑鱼 `theme.css` Day Glass（浅色）+ 深色变体：顶栏 52 / 侧栏 300(surface 底、1px 右描边、padding `0 12px 12px`) / nowbar 64 / 选中态 brand-soft+3px 左侧竖条 / 圆角 10·14·16·999 / 实时 `⌘F` 搜索、在播面包屑 `.tb-now`；壁纸容器按 `1440×900` 画布 JS `fit()` 等比缩放；tab / `←→` / `G` 总览 / `#pNN` hash。
- 10 个方向：01 原味复刻（★5）、02 平台置顶（顶栏三段胶囊，★4）、03 影院观看页（画面贴边 + 小丑鱼控制条，★5）、04 双轨（64 图标轨 + 300 频道墙，★5）、05 搜索中枢（无侧栏 · 顶栏大搜索，★2）、06 深色皮肤（★5）、07 订阅源墙（340 侧栏 + 列表流，★3）、08 首页大屏（Hero 284 + 两排横滑，★4）、09 紧凑顶栏（无侧栏 · 横向导航，★2）、10 账号中心（三平台独立登录取向，★4）。
- 无头校验（chrome headless，逐个 tab 切换后量测）：10 个 `.proto` 全部 `1440×900`、**scroll 裁切 0 / 越界 0 / 控制台错误 0**；交互（tab、`→`、总览 10 可见、回到单个、hash）通过。修掉两处真实溢出：08 Hero 300→284（主区省出 13px），09 缺 `.col` 包裹导致 nowbar 横向溢出 238px；05 搜索下拉是设计内浮层（topbar `overflow:visible`），不予裁剪。

**C. B站 / 抖音登录能力（方案，待用户核对后实施）**
- **B站**：App 扫码登录（passport `qrcode/generate` + `qrcode/poll`，后端约 2s 轮询、180s 过期，前端只做倒计时与状态）；Cookie 落盘 `<data_root>/bili-cookies.json` 权限 0600；可选 Cookie 粘贴登录；退出 = 删 Cookie 回匿名；Cookie 不进日志、不进 error detail。登录后解锁：关注 / 动态流 / 收藏夹同步 / 稍后再看 + 历史云同步 / 完整评论回复 / 点赞投币发评。
- **抖音**：扫码风控高 → 扫码 + 备用「内置网页登录」取 Cookie（`douyin-cookies.json`）；登录后解锁：关键词搜索（2483）/ 详情直取（不依赖缓存）/ 关注 / 点赞收藏评论 / 无水印直链。
- **契约**：沿用 §22 平台顶层口径，登录态属各平台独立用户体系；新增命令仍是 `yt_` 前缀 + 四处同改（IPC.md / ipc.ts / commands.rs / mock.ts），不动既有 61 条入参（除新增可选字段）；错误码 `AUTH_REQUIRED` / `AUTH_FAILED` 文案需去掉「YouTube」限定。原型 10（账号中心）即为此方案的可视化。

**验证**：`scripts/verify.sh` 全绿（2026-12-23 12:2x）：kernel 6+9、ipc-contract 61/61、nemotube `--lib` **149 passed / 0 failed / 4 ignored**（+1 `bvid_any_accepts_prefixed_and_bare`）、tsc + web test 23/23、vite build、tokens.lint、skin-palette 24/24、icons.lint、contract.lint。

**未做（等用户拍板）**：原型选型与需求核对清单（侧栏 vs 顶栏平台切换、搜索位置、观看页版式、是否做深色、登录方式与能力优先级）；登录后端命令与前端账号面板实现；B站 真机重打包复验（本轮只测 `--lib` + verify，尚未 bundle）。



---

## §24 二轮拍板：04 双轨为底 + 三栏分工（左轨 / 中栏操作 / 右栏小助手）· 5 个三栏原型（2026-12-23 12:28–12:5x）

**用户拍板**（原话要点）：
1. **整体布局**：优先 **04 双轨**，但「边栏、中栏、右边栏逻辑还需要整理」→ 针对三栏出 **5 个原型**，每个都尽量覆盖可展示功能。
2. **搜索框**：选中栏（「既然选 04，那搜索栏就可以放在中栏了，中栏操作，右边栏小战士」——「小战士」按「小助手」理解：右栏放辅助/上下文）。
3. **首页**：**继续观看置顶**（02 的写法）。
4. **观看页**：**不采用** 03 影院贴边（保留现窗口式）；深色顺延到浅色定稿后（第二阶段）。
5. **登录方式**：由助手推荐 → 按 §23 方案执行（B站 App 扫码优先 + 可选 Cookie；抖音 扫码 + 备用内置网页；Cookie 存 `<data_root>/*-cookies.json` 0600，不走 Keychain——Cookie 是多字段会话串不是单密钥，0600 文件与 yt-dlp cookies.txt 同思路，可读可换可迁移，退出即删）。
6. **登录后优先级**：**都做**（B站 关注/收藏夹/稍后再看/历史云同步 + 动态流/完整评论回复/点赞投币发评；抖音 搜索/详情直取/关注/点赞收藏评论/无水印直链）。

**产出 `docs/proto/ui-rail3-05.html`**（由 `ui-align-10.html` 切出公共令牌/数据/组件，追加三栏样式与组件：`rail3` 64 图标轨（平台×3 + 状态点 `.vdot2` + 5 导航 + 数字角标 `.vnum` + 设置/头像）、`mhead` 52 中栏搜索头（`.msearch` 36 / 聚焦 brand 描边 + `.sdrop2` 520 下拉 + `viewToggle` 网格/列表）、`mbody`、`rbar`（w284/300/320/340）+ `rhead` + `rbody`、`mplayer` 迷你播放器（cover + 进度 + 时间 + 4 工具）、`qRow` 队列行、`accMini` 账号卡、`dyRow` 抖音行卡（68×90 竖封）、`inspector` 详情件、`qrSVG` 复刻）：

| # | 名称 | 左 | 中 | 右 |
|---|---|---|---|---|
| 01 | 轨道三栏 | 64 轨 | 搜索聚焦 + 下拉 / 继续观看 4 竖卡 / 推荐 3 列×2 | 300 小助手：播放器 + 队列 5 + 热评 1 + 账号卡 |
| 02 | 展开左栏 | 300 频道墙（平台 seg + 2 列频道卡 8） | 搜索 / 继续观看横条 2×2 / 推荐 3 列×2 / 热门标签 6 | 284：播放器 + 快捷操作 7（收藏/稍后看/评论/分享/全屏/画质/倍速）+ 热评 + 账号卡 |
| 03 | 检视右栏 | 64 轨 | 搜索 / 继续观看 4 竖卡 / 推荐 3 列×2（1 张 `.sel` 选中） | 340 Inspector：封面 / 标题 / UP 主已关注 / 标签 4 / 操作 5（播放/收藏/稍后看/投币/分享）/ 评论 2 / 相关 2 |
| 04 | 抽屉右栏（抖音） | 64 轨（抖音高亮） | 搜索 / 继续观看竖封横条 2×2 / 抖音行卡 2 列×3 / 热词 6 | 320：播放器 + seg（队列 6 / 稍后看 3 / 账号 2）+ 队列 6 + 热评 |
| 05 | 账号枢纽 | 64 轨 | 搜索（粘贴链接）/ 继续观看 4 竖卡 / 推荐 3 列×2 | 320：三平台账号卡（YT 已登 / B站 QR 76 + 120s 倒计时 / 抖音 QR + 内置网页）+ 登录后解锁 5 + 账号设置 3 链接 + Cookie 说明 |

**推荐组合**：01 标准壳 + 03 检视右栏模式 + 04 已登录后抽屉 + 05 未登录时的右栏默认面板（右栏 = 可切换面板栈）；02 为可选左轨展开态。写入 `docs/proto/align-plan.md`（§1 已拍板表 / §2 五原型 / §3 组合 / §4 分期 / §5 登录方案 / §6 待确认小项）。

**验证**（chrome headless 逐个 tab 量测，`/tmp/check_rail3.py` + `/tmp/check_rail3_fn.py`）：5 个 `.proto` 全部 1440×900；裁切溢出 0、越界 0、横向滚动 0、控制台错误 0；`mid + rail + rbar == 1440` 逐一对账通过；右栏/中栏底部余量 9–81 / 18–149 px（无贴边溢出）；结构计数核对（`mpc/q-row/tool/cmt/dyrow/hot/pcard.sm/qrbox.sm/sel`）；tab、`→`、`G` 总览（5 可见 → 返回单个）、`#p03` hash、刷新保持全部通过。顺带给 `ui-align-10.html` 的图标字典补上 `user`（P10 曾引用但缺失 → 空 svg）。

**仍未做**：等用户从 5 个原型选定组合并回答 `align-plan.md` §6 的 4 个小项，再按 §4 的 P1 开工（三栏壳）；登录能力仍未写代码（等选型后与 P1/P4 一起排）。

---

## §25 三轮拍板：第二栏 = 小丑鱼式 list 清单（5 个原型）· 登录后能力全量接入（2026-12-23 14:32–14:5x）

**用户拍板**（原话要点）：
1. 「第二栏做成类似于小丑鱼的 list 清单（看小丑鱼 README 的界面）：点击订阅就显示订阅 list，点击收藏就显示收藏清单，最好是优先列表形式，再做 5 个原型」→ 三栏分工修订为 **左轨 64 / 第二栏清单 300 / 主区 796（或 1076）/ 右栏小助手 280（可收 44 竖条）**；导航点什么，第二栏就换成什么清单。
2. 「登录后 B站/抖音 能力全量接入——都做」→ 按 §24 的登录方案执行，能力不做优先级裁剪（B站 关注/收藏夹/稍后再看/历史云同步/动态流/完整评论回复/点赞投币发评；抖音 关键词搜索/详情直取/关注/点赞收藏评论/无水印直链）。

**产出 `docs/proto/ui-rail3-list5.html`**（由 `/tmp/build_list5.py` 从 `ui-rail3-05.html` 切出公共令牌/图标/数据/组件，追加清单样式与组件：`rail4`（三平台全绿点已登录）、`lcol` 300 清单列、`lhead/lsearch/lchips/lplayrow/llist/lgrp/lgrp-hd`（小丑鱼 `.grp-hd`：3px 品牌条 + 12/700 + 11 条数）、`lChan` 频道路（40 头像 + 名 + meta + Live 角标 + 星标）、`lVid` 视频行（64×36 或 48×64 竖封 + 两行标题 + meta + 2px 进度 + 声波 + 拖动柄 ≡）、`lfoot`、`mhead4/mheadT` 面包屑头、`rbar4` 280 右栏、`accAll` 三平台已登录账号卡、`playbar` 复用、`rstrip` 44 竖条、`.dystage/.dyplayer` 抖音竖屏 338×600、`.dmbox/.dm` 弹幕层、`.chap` 章节行）：

| # | 名称 | 左轨 | 第二栏清单（300） | 主区 | 右栏 280 / 44 竖条 |
|---|---|---|---|---|---|
| 01 | 订阅清单 | 订阅 | 10 个订阅频道，科技 4 / 知识 3 / 生活 3 吸顶；影视飓风 Live 角标；chips 全部 193 / 有更新 37 / 直播 2；页脚 已同步 12:41 | 频道页「林亦LYi」：64 头像 + 已订阅 + 5 标签 + 3 列 ×3 视频（9 卡） | 迷你播放器 + 接下来播放 4 + 账号卡 |
| 02 | 收藏清单 | 收藏 | 9 个收藏视频，收藏夹 3 组（5/2/2）；进度 2px（4 条）；在播声波 + 已看 38% | 窗口式观看页（748×421）：标题 + 已收藏/稍后看/分享/下载 + UP 行 + 简介 + 评论 2 | 接下来播放 6 + 章节 5 + 账号卡 |
| 03 | 继续观看 · 三栏 | 首页 | 8 个继续观看（今天 3 / 昨天 3 / 更早 2），8 条全带进度条 | 首页 1076：继续观看置顶 4 卡（已看 %）+ 为你推荐 2×4 卡 | 无（44px 竖条：展开 / 在播声波 / 队列 6 / 账号 / 设置） |
| 04 | B站 收藏夹 | B站 + 收藏 | 10 条 B站 收藏视频；chips = 3 个收藏夹；在播声波 + 已看 12% | B站 窗口播放页：弹幕 4 条 + 弹幕开 + 三连 4 按钮（点赞 2.4 万 / 投币 1.1 万 / 收藏 8,203 / 转发 4,512）+ UP 已关注 + 评论 2 | 合集 EP01–05（EP01 在播）+ 相关推荐 3 + 账号卡（B站 已登录） |
| 05 | 抖音 稍后看 | 抖音 + 稍后看 | 7 条（今天 2 / 本周 5）；▶ 播放全部 + 自动连播；48×64 竖封 + 拖动柄 ≡；在播声波 | 抖音竖屏播放页 338×600：@家常菜日记 + 进度 34% + 4 大操作块 + 无水印直链 / 云端同步胶囊 + 评论 3 | 接下来播放 7（竖封）+ 账号卡 |

**推荐**：壳 = 01 标准四栏（64 + 300 + 796 + 280），小助手可收成 44 竖条 = 03 的三栏形态；行配方 = 频道行（订阅）/ 视频行（收藏、历史、稍后看）/ 竖封行（抖音）；04 证明清单组件跨平台复用（收藏夹 chips + 弹幕 + 三连），05 证明清单能承载操作（播放全部 / 自动连播 / 随机 / 拖动排序）。

**验证**（chrome headless，逐个 tab 切换后量测，`/tmp/check_list5.py`）：5 个 `.proto` 全部 1440×900；裁切溢出 0、越界 0、行内横向溢出 0、控制台错误 0；宽度对账 64+300+796+280=1440（01/02/04/05）与 64+300+1032+44=1440（03）；`free: .llist 82–110 / .mbody 54–236 / .rbody 148–180`；tab / `→` / `G` 总览（5 可见 → 返回单个）/ `#pN` hash / 刷新保持全部通过；结构计数：litem 10/9/8/10/7、lgrp 3/3/3/0/2、l-eq 1/1/1/1/1、l-live 1、l-prog 0/4/8/1/0、l-grip 7、wplayer 2、dm 4、act.b 4、chap 5、rstrip 1、dyplayer 1、dyact 4、acc-on 3×（除 03 无右栏）。修两处真实问题：L4 合集标题 → 「合集 · NAS 入门到入坑」并补相关推荐 3；`.rsec .q-row.on{margin:0;padding:5px 6px}` 消除在播队列行 −6px 负外边距造成的 6px 横向溢出。

**仍未做**：等用户从 5 个里选组合 + 回答 `align-plan.md §7` 的 4 个小项（四栏默认 + 03 收起态？行配方？清单列宽固定/可拖？P3 操作清单？），再进 P1 四栏壳；登录能力仍未写代码（P4，按 §24/§25 口径全量接入）。

---

## §26 四轮拍板（4 小项）+ P1 四栏壳落地（2026-12-23 15:0x–16:xx）

**用户拍板**（原话）：① 「默认用 01 标准四栏（右栏 280），03 只作『右栏收起』态——可以」；② 「行配方按上面三种（频道行 / 视频行 / 竖封行）统一，还是收藏也用频道式的『收藏夹行』——可以」；③ 「第二栏 300 固定，还是允许拖宽 260–340（小丑鱼是 220–460）？——和小丑鱼一致」；④ 「『播放全部 / 自动连播 / 随机 / 拖动排序』是否都进 P3——可以」。

**定稿几何**：`64 左轨 + 清单列 220–460 可拖（默认 300）+ 主区 + 右栏小助手 280 / 收起 44 竖条`（1440 → 主区 796，3 列；右栏收起 → 主区 1032，4 列；1120 → 主区 476，2 列；1280 → 636，2 列，实测 0 横向溢出）。主区网格下限 `minmax(200px,1fr)`，gap `20px 12px`，`.page-in` padding `16px 20px 32px`。

**P1 实现**（文件级）：

| 文件 | 改动 |
|---|---|
| `web/src/store/state.ts` | `UiState.asstCollapsed`；`ASST_KEY = "nemotube.assistant.v1"`；`loadStoredAssistant()` / `storeAssistant()`（无 localStorage 环境不抛错）；`initialState()` 读取持久化 |
| `web/src/store/store.tsx` | `Actions.toggleAssistant()`（写 localStorage + `ui` patch）；`refreshCounts()` 历史改 `{ limit: 100 }` 并回填 `historyItems`（喂「继续观看」清单） |
| `web/src/styles/shell.css`（新） | 四栏壳全部样式：`:root{--lcol-w/--rail4-w/--rbar-w/--rstrip-w/--mhead4-h/--rail4-btn/--l-av-c}`；`.app.shell4` + `.main4`；`.w-on` / `body.fs-on` 隐藏规则；左轨 `.rail4`（44 键 / 选中左缘 3px 光条 / 状态点 `.rl-dot.ok` / 数字角标 `.rl-num` / `.rl-user`）；清单列 `.lcol`（头 52 / 搜索 36 / 分组 `.lgrp` 3px 品牌条 / 频道行 `.l-av 40 + .l-live 贴角 + .l-cnt 胶囊` / 视频行 `.l-th 64×36` + `.l-eq` 声波 + `.l-prog` 2px / 页脚 36 / 拖动柄 `.lcol-resize` 8px 热区 + hover 2px 品牌线）；中栏头 `.mhead4`（`.mh-crumb` / `.mh-search` / `.mh-sug`）；右栏 `.rbar`（`.rhead` / `.rsec` / `.mpc` 迷你播放器 / `.q-row` 队列 / `.acc-row` 账号卡 / `.acc-note`）；竖条 `.rstrip`（`.rs-btn` / `.rs-eq` / `.rs-badge`）；`body.col-resizing`。已加入 `tools/design/design-gates/tokens.lint.js` FILES；tokens 闸门全 0 违规（只有 `--radius-xs` 既有 1 条基线） |
| `web/src/components/Rail4.tsx`（新） | 第一栏 64：品牌徽 + 平台 tab ×3（`role=tab` / `aria-selected` / `切换到 X` / 绿点=已登录）+ 导航 ×5（`aria-current="page"`，订阅带未读数）+ 设置（`aria-pressed`）+ 账号（`aria-label` 跟平台） |
| `web/src/components/ListCol.tsx`（新） | 第二栏清单：`mode ∈ continue / subs / history / favorites / watchlater / channel`；`continue` 取 `historyItems` 过滤本平台 + 进度 1–95%，`useEffect` 进模式即 `refreshCounts()`；`subs`：YouTube 已登 → 账号订阅频道（全部订阅 + 频道行，点击 `subsPick`），YouTube 未登 → `rail.sources` 订阅源 + 播放列表（点击 `selectView`），B站 / 抖音 → 匿名空态（「订阅待登录接入」+ 去账号）；历史按天分组（今天 / 昨天 / 更早）；收藏 / 稍后看走 `lib` 或 `stage`；频道页 → 该频道视频清单；本地筛选 `q`（Esc 清空 → 模糊）；页脚左提示 + 右口径；拖动柄 `role="separator"` + `aria-valuenow/min/max` + `onPointerDown` / `onDoubleClick` / 键盘 ←/→ ±10 |
| `web/src/components/Mhead4.tsx`（新） | 中栏头：返回键 + 面包屑（平台 › 当前页：首页 / 搜索：q / 频道 › 名 / 观看历史 / 收藏 / 稍后观看 / 订阅 › 源名 / 在播标题）+ 居中搜索（迁移 `HeadBar` 的 `submitSearch` / `ui.searchTick` 聚焦 / Esc 三级 / B站·抖音联想 220ms 防抖 / 点外收起）+ `.mh-right` 账号胶囊（复用 `.tb2-user`） |
| `web/src/components/Assistant.tsx`（新） | 右栏「小助手」：展开 `.rbar` 280 = `.rhead`（小助手 + 平台 + 折叠键 `chevronRight`）+ `.rbody` 三段（① 正在播放：`.mpc` 封面 / 标题 / 频道 · 时长 / 进度条 / `pos / dur` / 播放暂停 `togglePause` / 观看 `focusPlayer`；无在播 → `.mpc-empty` ② 接下来播放：`watch.detail.related` 优先，缺省回落当前平台列表流（`home.items` / `bili.items` / `dy.items`），剔除在播，最多 8 条，点击 `playVideo` ③ 账号：三平台 `.acc-row`（YouTube 真实登录态 / B站 抖音 匿名，点开设置账号页）+ `.acc-note` Cookie 说明）；收起 `.rstrip` 44 = 展开（`arrowLeft`）/ 在播声波 `.rs-eq` / 队列 `.rs-badge` 数 / 账号 / 留白 / 设置 |
| `web/src/App.tsx` | 壳层改 `app shell4` + `Rail4` + `ListCol` + `main4(Mhead4 + stage-wrap)` + `Assistant`；`showOverlay` → 加 `w-on`；列宽状态 `lcolW`（`LCOL_MIN 220 / LCOL_MAX 460 / LCOL_DEF 300`，`clampLcol`）、`--lcol-w` 行内 CSS 变量、window `pointermove/up/cancel` 驱动、`body.col-resizing`、双击复位、键盘 ±10；旧 `SideDock` / `HeadBar` 不再渲染（文件保留） |
| `web/src/main.tsx` | 加 `import "./styles/shell.css"` |
| `tools/design/design-gates/tokens.lint.js` | `FILES` 加 `shell` |
| `web/test/platform.test.mjs` | 新增单测「右栏小助手收起态：localStorage 持久化读写 + ui patch（§26 四栏壳）」（内存 localStorage 模拟 / 无 localStorage 环境不抛错 / `initialState` 读持久化 / `reducer ui patch`）；测试 23 → 24 条全过 |

**验证**：`npx tsc --noEmit` 0 错；`npm run build` 通过；`bash scripts/verify.sh` 全绿（含 tokens.lint / contract.lint / 24 tests）；无头冒烟 `/tmp/nt_smoke3.py`（Chrome 1440×900，mock 数据，所有断言通过）：几何 `64 + 300 + 796 + 280 = 1440`、`mhead4 = 52`；三平台 tab 标签 + 导航 5 键随平台切换口径；清单 继续观看（4 条）→ 订阅（7 个源，8 条）→ 历史（5）→ 收藏（5）→ 稍后看（空态）；抖音订阅匿名空态；列宽拖动 +80 → 380、极限 clamp 460、双击 300、键盘 → 310；右栏折叠 → 44 竖条 → 刷新仍收起（localStorage 持久化）→ 展开；中栏搜索提交 → 面包屑「YouTube › 搜索：测试关键词」、切 B站 输入框清空且面包屑「B站 › 搜索」；多视口（1440 / 1280 / 1120）布局审计 0 横向溢出、0 行内溢出、网格 3 / 2 / 2 列，收起右栏 4 / 3 / 3 列。冒烟里 `ERR_UNKNOWN_URL_SCHEME` 是浏览器预览下 mock 封面 `ntimg://` 的既有噪声（非本次引入）。

**已知边界**：窗口 <1280 不自动收起右栏（用户未拍板）；`HeadBar.tsx` / `SideDock.tsx` 暂留未引用；P2 清单 → 内容（频道页 / 窗口式观看页联动）、P3 首页与操作（播放全部 / 自动连播 / 随机 / 拖动排序 / 换一批 / 视图切换 / 抖音竖封行）、P4 登录能力全量接入（B站 扫码 + Cookie；抖音 扫码 + 内置网页）、P5 深色 均未开始。

---

## §27 B站 / 抖音账号登录 P4 落地（2026-12-23 16:xx）· IPC v1.8（81 命令）

**用户请求**：「你把 b 站和抖音的账号也搞定吧，我需要登录查看一下」→ 实施 P4 首批：**登录能力 + 登录态贯通 + 关注 / 收藏夹 / 稍后看 / 历史云列表**（B站 扫码优先 + Cookie 备选；抖音 内置网页登录窗 + Cookie 备选；Cookie 存本机 0600 文件，不走 Keychain）。

**后端（20 条 L 区命令 #62–#81 · `cargo test --lib` 158 passed / 4 ignored）**：

| 文件 | 内容 |
|---|---|
| `src-tauri/src/domain/qr.rs`（新） | 纯 Rust 二维码编码器（无新 crate）：字节模式 + 版本 1–10 + EC-M + Reed-Solomon + 掩码 8 选 1；`encode` → 矩阵；出参 `cells: string[]`（每行 `'1'`/`'0'`）供前端 SVG 绘制 |
| `src-tauri/src/domain/plat_auth.rs`（新） | B站 / 抖音凭据文件层：`<data_root>/bili-cookies.json`、`douyin-cookies.json`，写时 0600；存 Cookie 串 + 账号快照（`PlatAccount`）；登出即删；Cookie 不进日志、不进 error detail |
| `src-tauri/src/domain/bili.rs`（账号区） | 扫码 `qrcode/generate` + `qrcode/poll`（waiting→scanned→confirmed/expired）；`auth_status`（带 cookie 校验 nav）；`cookie_login`（需 `SESSDATA` + `bili_jct`）；`logout`；云列表：`followings`（关注，分页）、`fav_folders`（收藏夹）、`fav_videos`（夹内视频，分页）、`watch_later`（稍后观看，带 progress）、`history`（历史，带 watched_at/progress，游标 `{max, view_at}`）、`user_videos`（UP 主投稿，分页） |
| `src-tauri/src/domain/douyin.rs`（账号区） | 内置登录窗 `yt_dy_web_login_start`（Tauri webview 打开 douyin.com 登录，取 Cookie → `douyin-cookies.json`，出参 `{opened:true}`）；`login_poll`（waiting→confirmed/closed）；`auth_status` / `cookie_login`（需 `sessionid`）/ `logout`；云列表：`following`（关注，带 handle/fans，offset）、`collections`（收藏，cursor）、`watchlater`（稍后看，offset）、`history`（历史，带 progress，cursor） |
| `src-tauri/src/commands.rs` / `lib.rs` / `domain/mod.rs` | L 区 20 条 `yt_*` 注册（#62–#81）；非登录态列表命令回 `AUTH_REQUIRED` |
| `docs/IPC.md` | v1.8：81 命令；§2 域 L（#62–#81）入参/出参键名；`PlatAccount` 两平台形状（B站：id/name/face/level/vip_label/vip_status/vip_type；抖音：id/name/face/sign/handle/fans/following/works） |
| `tools/test/ipc-contract.test.js` | 61 → **81**（⑦.1 静态解析 81/81） |

**前端（`web/`，不新增依赖；`tsc --noEmit` 0 错，web `npm test` 24 → 28 pass）**：

| 文件 | 内容 |
|---|---|
| `web/src/core/types.ts` | 新增「平台账号（B 站 / 抖音 · P4）」段：`PlatAccount` / `PlatAuthStatus` / `PlatLoginResult` / `BiliQrResult` / `BiliQrState` / `BiliQrPollResult` / `BiliFollowingItem(s)` / `BiliFavFolderItem(s)` / `BiliVideoPageResult` / `BiliWatchLaterResult` / `BiliHistoryItem` / `BiliHistoryResult` / `DyWebLoginStartResult` / `DyLoginState` / `DyLoginPollResult` / `DyFollowingItem` / `DyFollowingResult` / `DyFeedPageResult` / `DyWatchLaterResult` |
| `web/src/core/ipc.ts` | L 区 20 个封装（`ytBiliAuthStatus / QrGenerate / QrPoll / CookieLogin / Logout / Followings / FavFolders / FavVideos / WatchLater / History / UserVideos`；`ytDyAuthStatus / WebLoginStart / LoginPoll / CookieLogin / Logout / Following / Collections / WatchLater / History`），实参写成对象字面量或 `{...}` 对应形参，键名照 IPC.md §2 |
| `web/src/core/mock.ts` | 平台账号 mock：`MOCK_BILI_ACC`（小丑鱼不吃鱼 · Lv5 · 年度大会员）/ `MOCK_DY_ACC`（江城的阿哲 · @azhe_daily），模块态登录人 + 二维码会话 + 内置窗会话；`mockQrCells(seed)` 25×25 伪二维码（三定位角）；B站扫码三步（poll 1 waiting → 2 scanned → 3 confirmed）；抖音开窗后 3 次 poll confirmed；Cookie 登录正则校验（B站 `SESSDATA` + `bili_jct`；抖音 `sessionid(_ss)`）；登出清账号；未登录列表 → `AUTH_REQUIRED`；B站 关注 18 / 收藏夹 4 / 夹内视频 20 每页 / 稍后看 8（部分带 progress）/ 历史 20 每页 + cursor / UP 主投稿 15 每页；抖音 关注 8 / 收藏 10 每页 / 稍后看 6 / 历史 10 每页带 progress |
| `web/src/store/state.ts` | `PlatAuthState` + `emptyPlatAuth()`；`PlatListKey`（10 个：`bili_followings / bili_fav_folders / bili_fav_videos / bili_watch_later / bili_history / bili_user_videos / dy_following / dy_collections / dy_watch_later / dy_history`）；`PlatChannel` / `PlatFolder` / `PlatListSlice`（items + channels + folders + folderId/folderName/mid/midName + page/max/viewAt/cursor + hasMore/loading/loadingMore/loaded/error）；`AppState.platAuth{bili,dy}` + `plist`；Msg：`plat/auth`、`plist/start`、`plist/ok`、`plist/err`、`plist/reset`；reducer：`plat/auth` 登出时清掉该平台 `plist`（不碰另一平台）；`plist/start` 仅同 key 且 append 才继承旧切片与 folder/mid 上下文；`plist/ok` append 用 `mergeFeed` 去重 |
| `web/src/store/store.tsx` | `refreshPlatAuth()`（boot 时并发拉两平台 `auth_status`）；`loadPlatList(key, append, over?)`（switch 10 个 key，`plistSeq` 防迟到；B站 页类用 `page`、历史用 `max/viewAt`、抖音用 `cursor/offset`）；`platListEnsure(view, force?)`（仅非 YouTube 且已登录；保留收藏夹→夹内视频 / 关注→UP 投稿子级不被覆盖）；`platListMore()` / `platPickFolder(id,name)` / `platPickUser(mid,name)` / `platBack()` |
| `web/src/components/SettingsAdvanced.tsx` | `PlatformAccountTab` 重写：B站 未登录 → 「扫码登录 B 站」→ `.plat-qr`（SVG `viewBox="0 0 size size"` + `<rect fill="#fff">` + `<path d={qrPath(qr)} fill="#000">`，`shapeRendering="crispEdges"`；任何主题可扫）每 2s `ytBiliQrPoll`，文案 waiting「请使用哔哩哔哩 App 扫码」/ scanned「已扫码，请在手机上确认」/ expired「二维码已过期」+ 刷新按钮；抖音 → 「打开抖音登录窗口」（已开会话变「重新聚焦登录窗口」）每 1.5s `ytDyLoginPoll`，closed 停止、confirmed 走 `afterLogin`；「改用 Cookie 登录（备选）」折叠 textarea + 「验证并登录」；已登录卡：头像 + 名 + `UID` / `抖音号 @handle` + B站 `Lv · 会员 · 第二栏已接入关注/收藏/稍后看/历史` 或 抖音 `粉丝 · 关注 · 作品` + `chip chip-ok 已登录` + 「重新读取登录态」/「退出登录」（`askConfirm` 危险确认）；底部注明凭据文件名 0600。空错误走 `.form-err.form-err-block`；① 按钮 busy spinner |
| `web/src/components/ListCol.tsx` | 平台云列表接入：`platLogged`（读 `platAuth`），effect 进 subs/favorites/watchlater/history 即 `platListEnsure(mode)`；`usePl = platLogged && plKeys.includes(plist.key)`；未登录空态「登录 X 后同步关注列表」+「去账号登录」；B站 订阅：关注频道行（点击 `platPickUser` → UP 投稿列表 + 首行「全部关注」返回 + 加载更多）；收藏：收藏夹行（badge count，点击 `platPickFolder` → 夹内视频 +「全部收藏夹」返回行 + 加载更多）；稍后看 / 历史（带进度，历史按天 `groupByDay`）；抖音：关注（meta `@handle · N 粉丝`，不可点行 `disabled` 保持常显）/ 收藏 / 稍后看 / 历史 + 加载更多；`chanRow` `onClick` 改可选 |
| `web/src/components/Rail4.tsx` | 平台 tab 绿点取 `platAuth` 真实登录态（`biliLogged / dyLogged`）；`.rl-user` 头像有账号名时显示 `Avatar`，否则 `user` 图标；`acctLabel/acctTitle` 按当前平台是否已登录变「账号 / 登录」 |
| `web/src/components/Assistant.tsx` | 三平台账号卡改读 `platAuth`（B站 / 抖音 已登 → 显示昵称 + ok；未登 → 「未登录 · 点此登录」） |
| `web/src/styles/panels2.css` | `.plat-qr / .plat-qr-svg / .plat-qr-off / .plat-qr-tx / .plat-qr-wait / .plat-cookie / .plat-ta`（全 token） |
| `web/src/styles/shell.css` | `.lmore`（加载更多居中按钮）、`.litem:disabled` 常显不可点 |
| `web/test/platform.test.mjs` | +4 条：`plat/auth` 三平台独立 + 登出清本平台云列表；`plist` start/append/folderName/midName/err；B站 扫码三步 → 云列表全量 → Cookie 校验 → 登出回 `AUTH_REQUIRED`；抖音 内置窗轮询 → 云列表 → Cookie → 登出 |

**验证（2026-12-23 16:0x，macOS arm64）**：
- `node tools/test/ipc-contract.test.js`：绿（0 失败，静态解析 81/81）。
- `bash scripts/verify.sh`：全绿 —— 契约闸门 · `cargo test --lib` 158 passed / 4 ignored · `tsc --noEmit` 0 错 · web `npm test` 28 pass · vite build · sync-tokens/sync-icons · tokens.lint（仅既有 `--radius-xs` 1 条基线）· skin-palette 24/24 · icons.lint · contract.lint 全 0。
- `NEMO_BUNDLE_SMOKE=1 bash scripts/bundle-app.sh`：release 构建通过（15 warning，含 `qr::to_svg` / `encode_svg` 未使用），`NemoTube.app` **69.96 MiB** / 50 dylib / codesign valid / 无头冒烟 `OK: mpv kernel ready`；`open -n` 重启（PID 22709）。
- 无头冒烟 `/tmp/nt_smoke4.py`（Chrome 1440×900，mock）→ **`P4 SMOKE OK`**：B站 未登录订阅空态「登录 B站 后同步关注列表」→ 账号页「扫码登录 B 站」→ `.plat-qr-svg` viewBox `0 0 25 25`、path 4219 字符、白底 rect → 文案 `请使用哔哩哔哩 App 扫码` → `已扫码，请在手机上确认` → 账号卡「小丑鱼不吃鱼 | UID 3546612345678901 | Lv5 · 年度大会员」+ 绿点亮；B站 订阅 18 关注 → 点「理工科阿哲」→ UP 投稿 16 行（含返回行）→ 返回；收藏 4 夹 → 默认收藏夹 21 行 → 加载更多 41 行；稍后看 8 条（进度条 3）；历史 20 条 2 个分组头、20 进度条 → 加载更多 40；退出登录（确认弹窗）→ 绿点灭 → 订阅回空态；抖音 开窗轮询 → 账号卡「江城的阿哲 | 抖音号 azhe_daily | 1.3万 粉丝 · 213 关注 · 87 作品」+ 绿点亮；关注 8（首行 disabled）、收藏 10 → 20、稍后看 6、历史 10 带 10 进度条；抖音登出 → Cookie（`sessionid=abc123; ttwid=xyz`）登录成功；小助手账号卡 `['YouTube 未登录 · 点此登录', 'B站 未登录 · 点此登录', '抖音 江城的阿哲']`；非 `ntimg://` 控制台错误 0。

**已知边界 / 待做（如实）**：
- **真网登录未手测**：B站扫码需真实 App 扫；抖音内置窗加载 `douyin.com` 取 Cookie 受风控影响（失败可退 Cookie 粘贴）。冒烟为 mock 后端验证全链路 UI / store / reducer。
- 「登录后能力全量接入」本轮只完成认证 + 云列表读取（关注 / 收藏夹 / 稍后看 / 历史）；**其余仍留待后批**：B站 动态流、完整评论回复（登录后翻页）、点赞 / 投币 / 发评；抖音 关键词搜索（2483 解除）、详情直取（不依赖 aweme 缓存）、关注 / 点赞 / 收藏 / 评论写入、无水印直链；两平台「云稍后看 / 云收藏写入」也未接。
- 二维码编码器为纯 Rust 自实现（版本 1–10、EC-M、单块/多块交错）；B站返回的 URL 长度落在该范围（实测待真网确认，超版本 10 会报错而非降级）；`qr.rs::to_svg / encode_svg` 未用（后端以 `cells` 出参），留待清理。
- B站 历史 `findings`：`cursor {max, view_at}` 由后端直接透传；B站 收藏夹 `media_id` / UP 主 `mid` 在前端以字符串存 slice、调用时 `Number()` 转回；抖音 关注行不可点（无空间页）。
- 后续期：P2 清单 → 内容（频道页 / 窗口式观看页联动）、P3 首页与操作（播放全部 / 自动连播 / 随机 / 拖动排序 / 换一批 / 视图切换 / 抖音竖封行）、登录后其余能力、P5 深色；旧壳 `HeadBar.tsx` / `SideDock.tsx` 仍留未引用。

### §27.1 热修：B站 扫码二维码 2 秒后被收起（2026-12-23 16:2x，commit 511c7e2）

- **现象**（Sean 实测）：设置 › 账号 › B站「扫码登录 B 站」后二维码面板出现，约 2 秒后缩回按钮。
- **根因**：`domain/bili.rs::raw_get_i` 解析 `curl -i` 状态行时写成 `strip_prefix("HTTP/")` 后取**第一段**，`HTTP/2 200` 取到版本号 `2`（`HTTP/1.1 200` 取到 `1.1` 解析失败得 0）→ `status` 永远不在 200..300 → 每轮 `yt_bili_qr_poll` 返回 `NETWORK: bilibili passport HTTP 2`；前端首个 poll（2s 后）`!r.ok` 分支 `setQr(null)` 把面板收起。`raw_get_i` 只被 `qr_poll` 使用，故只影响扫码轮询（生成走 `ytapi::curl_json` 正常）。
- **修复**：新增纯函数 `parse_status_line(head)`（从后往前找最后一个 `HTTP/` 状态行，取**第二段**为状态码）+ 单测 `status_line_handles_http11_http2_and_proxy_connect`（HTTP/1.1、代理 CONNECT + HTTP/2、412、垃圾输入）；前端 `SettingsAdvanced.tsx` 轮询 `!r.ok` 改为「保留二维码面板 + 显示错误 + 2 秒后自动重试」，成功即清错（网络抖动不再杀二维码）。
- **真网验证**：新增 `#[ignore]` 冒烟 `live_bili_qr_generate_then_poll_waiting`（`YT_PROBE_PROXY=http://127.0.0.1:7890 cargo test --offline -p nemotube --lib live_bili_qr -- --ignored --nocapture`）→ **通过**：真实生成 `size=45`（v7）矩阵，首轮 poll 返回 `state="waiting"`；另用 macOS Vision `VNDetectBarcodesRequest` 解码自编码器渲染的 PNG，payload 与 B站 返回的扫码 URL **逐字符一致**（二维码本身可扫）。
- **验证**：`verify.sh` 全绿（Rust 159 passed / 5 ignored、web 28 pass、tsc 0、契约 81/81）；重打包 70M 冒烟 `OK: mpv kernel ready`；重启 PID 29495。
- **仍待手测**：手机 B站 App 实扫 → 手机确认 → 账号卡；抖音内置窗真网登录。

### §28 账号胶囊 / 原生出画 / 第二栏遮挡 / 抖音云列表四修（2026-12-23 16:5x，commit 7df2abb）· 仍为 IPC v1.8（81 命令）

Sean 实测四点反馈（登录后仍显示匿名；B站/抖音点开视频只有声音没图像或很慢；点开视频遮盖第二栏；抖音读不到收藏/稍后看、关注只有 20 条、B站关注只有 50 个）。

| # | 现象 | 根因 | 修复 |
|---|---|---|---|
| 1 | B站/抖音 登录后顶栏右上仍「XX 匿名」 | `Mhead4.tsx` 账号胶囊只认 YouTube（`ytOn && auth.logged_in`），未登分支写死「`${pLabel} 匿名`」；`platAuth` 根本没读 | 解构 `platAuth`，B站读 `platAuth.bili` / 抖音读 `platAuth.dy`；已登 → `Avatar` + `account.name`，`title/aria` =「`X 账号：名`」；未登 →「未登录」+「登录 X 账号」 |
| 2 | B站/抖音 有声音没画面（截图视频区为纸色；日志 `loaded` + `首帧` + `geometry-ack` 全正常） | P1 四栏壳给根节点 `.app.shell4` 加了 `background: var(--color-bg)`；原生壳透明洞只把 `body` / `.watch` / `.watch-screen` 设透明，根节点的纸色底仍把垫在 webview 下的 mpv 视图整块盖住（截图像素亮度 242.7 = 纸色） | `shell.css`：`html.native body.po-on .app.shell4 { background: transparent; }`（与 `content.css` 的 `.watch/.watch-screen` 透明规则成链）；`player.rs::play_external` 日志增 `resolve_ms`（取流耗时，排查起播慢） |
| 3 | 三平台点开视频都遮盖第二栏 | `shell.css` `.app.shell4.w-on .lcol, .rbar, .rstrip { display:none }` 把第二栏也藏了，`.watch` 铺满轨右全部宽度 | `.w-on` 只隐藏 `.rbar/.rstrip`；`.lcol` 保留；`.watch` 仍 `absolute inset:0` 于 `.stage-wrap`（只占中栏）；全屏 `body.fs-on` 仍隐藏壳层并铺满整窗 |
| 4a | 抖音收藏/稍后看列表为空 | ① 收藏 `aweme/listcollection` 被 Argus 网关 403（`Blocked by ArgusSecurityPlugin Uifid Not Found`）；② 稍后看列表键是 `items` 而非 `aweme_list`，翻页游标是响应 `offset` 大数 | `douyin.rs::dy_get/dy_post`：cookie 有 `UIFID`/`UIFID_TEMP` 时加请求头 `x-tt-argus: 1` + `uifid`（`dy_ctx` 返回 4 元组）；`watch_later` 取 `items` 键、下一页取响应 `offset`；`collections` `count=20` + 响应 `cursor` 游标 |
| 4b | 抖音关注只有 20 / B站只有 50 | ① 抖音 `following`/`watchlater`/`history` 的 `has_more` 是 JSON **Bool**，`as_i64_any` 不认 Bool → 恒 0 → `has_more=false`，无「加载更多」；② 前端 `state.ts::plist/ok` append 时 `channels` 整体替换（未合并）→ 加载更多第二页顶掉第一页，永远只有一页；③ 未回传 total | `as_i64_any` 认 Bool（`true→1`）+ 新 `more_flag`；`following` 回传 `total`、下一页 offset 按**原始数组长度**推进；`state.ts` append 时 channels 按 id 合并去重；`PlatListSlice.total` + `store.tsx` 透传 + `ListCol.tsx` 订阅头/页脚「已加载 N / 共 T 个关注」；`DyFollowingResult.total?` |

**真网实测（2026-12-23，cookie 账号，代理 127.0.0.1:7890）**：
- 抖音：`following(0)` p1=20、`following(20)` p2=20 不重复、`total=882`、`has_more=true`；`collections(0)` p1=20、`has_more=true`、`cursor=1797972638459236`；`watch_later(0)` p1=10、`has_more=true`、`offset=1797985998946538`；`history(0)` p1=20、`has_more=true`。
- B站：`followings p1/p2` 各 50、`total=514`、`has_more=true`（后端分页本来正确，问题在前端合并）；`fav_folders` 5 个、`fav_videos` p1=17 / p2=19、`watch_later` 21、`history` p1=19。
- 冒烟测试：`live_dy_logged_in_lists` 改为带断言（关注两页不重复 + total>一页 + 收藏/稍后看/历史非空且翻页不同）；`bili.rs` 新增 `#[ignore] live_bili_logged_in_lists`（关注 p1/p2、收藏夹/夹内视频、稍后看、历史、取流 qn/heights/host）。

**验证（2026-12-23 16:5x，macOS arm64）**：
- `bash scripts/verify.sh`：全绿 —— 契约闸门（81/81）· `cargo test --lib` 160 passed / 7 ignored（+1 单测 `more_flag_accepts_bool_and_number`）· `tsc --noEmit` 0 · web `npm test` 29 pass（+1 reducer channels 合并/total 单测；mock B站关注 18+12、抖音关注 8+4、均带 total/has_more 翻页）· vite build · tokens/icons/contract.lint 全 0。
- 无头 UI 冒烟 `/tmp/nt_smoke5.py`（`http.server` 起 dist，Chrome 1440×900，mock + 手动加 `html.native` 验证透明洞 CSS 链）→ **`P5 SMOKE OK`**：B站未登「未登录」→ 扫码登录后 Mhead4「小丑鱼不吃鱼」/tip「B站 账号：小丑鱼不吃鱼」；关注第 1 页 18「18 / 共 30 个关注」→ 点加载更多 30、前 18 行不变、页脚「已加载 30 / 共 30」、more 消失；收藏/稍后看/历史回归；抖音登录后 Mhead4「江城的阿哲」；关注 8→12 同理；观看态 `lcol=(64,0 300x900)`、`watch=(364,52 1076x848)`、`screen=(364,52 696x392)`、右栏隐藏、`watch.x ≥ lcol.right`、`.watch` 与 `.main4` 等宽、`mhead4` 仍在；背景色链 `shell/main/stage/watch/watchMain/screen/body` 全 `rgba(0,0,0,0)`；`fs-on` 下观看页 1440×900 且隐藏第二栏；非 `ntimg://` 控制台错误 0。
- 重打包：`NemoTube.app` **69.96 MiB** / 50 dylib / codesign valid；`open -n` 重启 **PID 39752**（08:50:57Z 启动日志 attach=true / kernel ready）。

**仍待手测**：原生壳下 B站 / 抖音 实际出画（透明链已在 Chromium 用同 class 组合断言，真机看 mpv 画面是否如期露出）；`resolve_ms` 日志观察两站起播取流耗时。

## §29 13 项反馈落地（2026-12-23 17:xx）· IPC v1.9（86 命令）

Sean 13 项需求（4 张截图）+ 本轮实现落定：

| # | 需求 | 落定 |
|---|---|---|
| 1 | 加载更多支持下拉自动加载，默认 20 | B站 `followings` / `user_videos`、抖音 `feed` 改 `ps=20` / `count=20`；前端 ListCol（`onListScroll` 距底 ≤140px → `platListMore` / `libMore` / `channelMore`）、ListPage 订阅频道视频（≤640px）、DyLikesPage、YouTube 栏目页均滚动自动加载；底部保留「加载更多」兜底按钮 |
| 2 | 抖音订阅 → 第三栏显示订阅频道视频 | 后端 `yt_dy_user_videos`（#83，`aweme/post` 换他人 `sec_uid` 已真网探测可用）；前端 `loadPlatList` 新 key `dy_user_videos` + `bili_user_videos`，`platPickUser` 按平台分流，`platBack` 回关注；ListPage 非 YouTube 订阅重写为 `PlatSubs`：已登录 = 关注频道卡片（头像）/ 点频道 = 频道投稿 `FeedGrid` + 自动加载 + 返回；未登录 = 登录引导（去掉「暂未接入」） |
| 3 | 小助手默认折叠 + 展开规则同第二栏 | `asstCollapsed` 默认 `true`（新键 `nemotube.assistant.v2`，旧 v1 作废）；`App.tsx` 增 `rcolW`（220–460 默认 300，`clampRcol`，左缘柄 `.rcol-resize` 拖动反向 `w - dx` / 双击复位 / ←→ ±10 反向），根 style `--rbar-w` 驱动 `.rbar` 宽；`Assistant` 接 props 并渲染拖动柄 |
| 4 | 第二栏支持锁定图标 | `.lhead` 末尾 `.lh-btn`（`Icon lock`，`aria-pressed`），`ui.lcolLocked` 持久化（`nemotube.lcol.lock.v1`）+ `ui.lcolPin{mode,platform,view,srcId}` 钉住当前清单；锁定时 ListCol 按 pin 渲染、隐藏栏目 chips；点第一栏不再换清单；解除恢复跟随 |
| 5 | 首页第二栏搜索框下栏目行 chips | 新增 `web/src/core/chips.ts`：`YT_CHIPS` 11 项（全部/播客/游戏/音乐/合辑/直播/旅游/足球/最近上传/已观看/发现新视频）、`BILI_CHIPS` 3 + `BILI_RIDS` 10 分区、`DY_CHIPS` 2；ListCol 在 `continue`+`page==="home"` 渲染（YouTube `setYtChip`，B站 `setBiliTab/biliRid`，抖音 `setDyTab`；B站排行出二级分区行 `.lchips-sub`）；第三栏：`ContentPages` 新增 `YouTubeFeed/YouTubeTopic/YouTubeRecent/YouTubeWatched` 按 `ui.ytChip` 分发（主题类走 `searches.youtube`、最近上传读 `subs`、已观看读 `lib history`），B站/抖音沿用既有首页页 |
| 6 | 所有订阅频道显示频道图标 | B站/抖音关注接口自带 `face`，`loadPlatList` 映射入 `PlatChannel.face`，ListCol `ChanAv`（`<img class="l-av-img">` + 失败回落首字色块）、`PlatSubs` 频道卡 `pl-chav` 同理；YouTube 订阅 tab 无头像 → `ensureYtFaces` 用 `ytChannelPage.avatar` 并发 2 补抓，缓存 `nemotube.ytface.v1`（`state.ytFaces`） |
| 7 | 观看列表不实时 + 加本机 list / 刷新 | `ui.localList` 开关（`showLocal`：历史/收藏/稍后看，YT 稍后看仅账号）+ 工具行 `.ltools`（本机 list chip + 刷新 `.lh-btn-sm`）；`yt-time-pos` 事件 6s 节流 `refreshCounts()` + 在列表页时重读 `loadStage`；ListCol effect 依赖 `play.vid / play.phase` 静默重拉（账号 `platListEnsure`，本机 `refreshStage`） |
| 8 | 收藏（）（原文为空） | **待 Sean 确认**；本轮按 7 的同款处理（收藏也加 本机 list + 刷新 + 实时刷新，未加臆造内容） |
| 9 | 第一栏抖音加「喜欢」 | 后端 `yt_dy_likes`（#82，`/aweme/v1/web/aweme/favorite/`，已真网探测）；前端 `Page "likes"` + `state.dyLikes` 切片 + `openDyLikes/loadDyLikes`（分页合并去重）+ `DyLikesPage`；Rail4 仅 `platform==="douyin"` 显示（`Icon heart`）；切离抖音回首页；登出清空 |
| 10 | 第一栏全平台 + 播放页下载 | 后端 `domain/download.rs`（新文件，`yt_download_start` #85 / `yt_download_list` #86）：B站/YouTube 走 yt-dlp（Referer / 裸 `--add-headers Cookie`），抖音走 `douyin::stream_info` 直链 + `curl` 流式；并发 ≤2、任务 ≤50、进度模板 `NTDL`、落盘 `data_root/downloads`；前端 `Page "downloads"` + `state.downloads` + `DownloadsPage`（1.5s 轮询进度/速度/状态/错误）+ `startDownload`（toast 带「查看」）+ 播放页「下载」胶囊 + Rail4「下载」键（全平台）；`Icon` 加 `download` 本地图形 |
| 11 | 稍后观看加 未看完 / 已看完 + 全部清理 | `ui.wlFilter`（all/unfinished/finished，判据上下载进度 ≥95）；ListCol 工具行 `.ltools` 加 全部/未看完/已看完 + `全部清理`（`.lchip-danger`）；本机：`locallib.wlClear(p)`（确认后按平台清）；YouTube 账号：逐条 `ytAccountRemoveWatchLater`；B站/抖音账号：`yt_plat_watchlater_clear`（#84：B站 `toview/clear`，抖音 `watchlater/list` 收集 + `watchlater/remove` 每 50 条，均需登录） |
| 12 | 全局播放清单（横线隔开 + 播放页加入 + 一键/连续播放） | 新 `core/playlist.ts`（localStorage `nemotube.playlist.v1`，`MAX=200`，去重更新）；`state.playlist/plQueue{vids,idx}`；Rail4 导航组后 `.rl-sep` + 独立组按钮（角标 = 条数）；播放页「加入播放清单 / 已加入清单」胶囊（已加入点开清单页）；`PlaylistPage`（一键播放 / 停止连续播放 / 清空 / 单条移除 / 当前在播高亮）；`handleEnded` 优先队列下一条（不受 `autoplay_next` 关闭影响）；`playVideo` 命中队列则对齐 `idx` 否则清队列 |
| 13 | 点第一栏保持播放任务，点第二栏才切换 | `openHome/openBili/openDouyin/switchPlatform/openSubs/openHistory/openFavorites/openWatchLater/openDyLikes/openDownloads/openPlaylist` 全部去掉 `leaveWatch()`（其中带 `selectView` 的用 `keepOverlay()/restoreOverlay()` 对抗 `view` 消息把 `play.overlay` 置 false）；第二栏点击（`playRow / platPickUser / platPickFolder / subsPick / setBiliTab / setDyTab / biliRid / setYtChip`）保留 `leaveWatch()` |

**新增命令（IPC v1.9 · 86 命令，事件仍 7、错误码仍 12）**：#82 `yt_dy_likes{max_cursor?}`、#83 `yt_dy_user_videos{sec_uid,max_cursor?}`、#84 `yt_plat_watchlater_clear{platform}`、#85 `yt_download_start{vid,platform?}`、#86 `yt_download_list{}`。契约四处同改（docs/IPC.md · ipc.ts · commands.rs · ipc-contract.test.js 81→86）。

**真网探测（本轮，代理 127.0.0.1:7890，本机 cookie）**：抖音 `aweme/favorite`（喜欢）带 `sec_user_id=<own>&type=5` 可返回；`aweme/post` 换他人 `sec_uid` 返回 8 条；抖音稍后看删除仅 `POST /aweme/v1/web/watchlater/remove/`（extra `list_type=0&operate_type=0`，body `item_ids=[...]`）非 404；yt-dlp 2026.08.19 带 `--add-headers Cookie:` + `Referer: https://www.bilibili.com/` 可下 B站 BV；抖音 yt-dlp 403 → 改直链 + curl。**未在真网执行清空写操作**（会清掉账号真实稍后看，留给用户自己点）。

**验证（2026-12-23，macOS arm64）**：
- `bash scripts/verify.sh`：全绿 —— IPC 契约 86/86；Rust `cargo test --lib` 164 passed / 8 ignored（含 download.rs 4 单测）；`tsc --noEmit` 0；web `npm test` **35 pass**（+6 v1.9 用例：listModeOf / wlClear / playlist 去重持久化 / reducer v1.9 / chips 定义 / mock v1.9）；vite build；tokens/icons/contract.lint 全 0；sync-tokens/sync-icons --check OK。
- 无头 UI 冒烟 `/tmp/nt_smoke6.py`（`http.server` 起 dist，Chrome 1500×920，mock）：小助手默认 `.rstrip` → 点开 `.rbar` 300 → 左拖 60 = 360 → 双击 300 → ←→ 310/290 → 上限 460；锁定图标点按切换 aria-label；YouTube chips 11 / B站 3 + 排行分区 10 / 抖音 2；点「播客」第三栏出「播客」页；Rail 按钮含抖音「喜欢」「下载」「全局播放清单」、分隔线 2 条、切 YouTube 后喜欢键消失；下载页 / 播放清单页空态；稍后看工具行 `['本机 list','全部','未看完','已看完','全部清理']` + 刷新按钮 + 全部清理确认层；B站订阅未登录为引导（无「暂未接入」）；首页卡片点开进观看覆盖态，`.watch-acts` 含「加入播放清单」「下载」，加入后清单角标出现、播放清单页 1 行含「一键播放」、下载页 1 个任务；点第一栏「历史」后 `.w-on` 仍在（保持播放任务）。
- 重打包 `NemoTube.app`（70.05 MiB / 50 dylib / codesign valid）；重启 **PID 74809**。

**仍待手测 / 已知边界**：B站 `toview/clear` 与抖音 `watchlater/remove` 真网清空未执行（只做 mock 链路）；抖音「喜欢」分页游标真网翻页未连续翻多页；YouTube 频道头像补抓依赖 `yt_channel_page` 的 avatar（真网首次进订阅会顺序补抓）；旧壳 `HeadBar.tsx` / `SideDock.tsx` 仍未引用；P5 深色未做。

## §30 平台台标 + 搜索框移到首页（2026-12-23 18:xx）

| # | 需求 | 落定 |
|---|---|---|
| 1 | 三个视频网站图标换成能一眼分辨的 | `Icon.tsx` `LOCAL_ICONS` 新增三枚台标：`yt`（实心圆角徽标 + evenodd 挖出播放三角）、`bili`（小电视圆角屏 + 双天线 + 双眼圆点）、`douyin`（音符：符头 + 符干 + 符尾弧）；`PLAT_ICON` 由 `{tube,monitor,live}` → `{yt,bili,douyin}`（`Rail4.tsx` / `Assistant.tsx` / `SideDock.tsx`）；登录设置按钮同换（B站 `bili` / 抖音 `douyin`）；24 网格实测包围盒 yt 2.6/5.4/18.8×13.2、bili 2.8/3.7/18.4×16.1、douyin 5.9/3.4/12.1×15.6 |
| 2 | 上边栏搜索框拿掉，功能放到首页搜索框 | `Mhead4.tsx` 去搜索框（只留面包屑 + 账号胶囊；`.mh-left` 去掉 `max-width:44%` 撑满，`.mh-right` 贴右）；新增 `components/HomeSearch.tsx`：原样承接 `submitSearch`（11 位 ID / YouTube 链接直播、频道链接进频道页、B站/抖音链接 `yt_resolve_link`、其余按平台进搜索页）+ B站/抖音联想（220ms 防抖，8 条）+ Esc 先关联想/清空/失焦 + 清空键 + `⌘F` 提示；`HomePage` 包 `.home4`（搜索条固定在上，内容进 `.home4-body` 内滚）；`openSearch()` 改为「回首页 + `searchTick+1`」（⌘F 不再跳搜索页，HomeSearch 只消费一次 tick）；文案「顶栏/顶部搜索框」统一改「首页搜索框」 |

**验证（2026-12-23）**：`bash scripts/verify.sh` 全绿（VERDICT: PASS；tokens 闸门新增样式 0 越档 / icons.lint 0 / contract.lint 5 条全 0；web 35 pass；Rust 164 passed / 8 ignored；契约 86 不变）。无头冒烟 `/tmp/nt_smoke7.py`：三平台台标 SVG 结构互不相同；`.mhead4 input` 0 个；首页 `.hsearch-input` 可见且 placeholder 随平台变（YouTube / B站 / 抖音）；搜索条 64px 高、滚动 260px 后位置不动；回车 → 面包屑「YouTube 搜索：cats」；⌘F 从搜索页 / 订阅列表页均回首页并聚焦 `.hsearch-input` 且带回上次关键词；Esc 先清空；B站联想 8 条下拉在搜索框下方、点第一条进搜索页；console 0 报错（过滤 ntimg 占位图协议错）。
