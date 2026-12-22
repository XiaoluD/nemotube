# 借鉴清单：MyDouyin → NemoTube

> 评估日期 2026-12-22 · 对象 `margbug01/MyDouyin` @ `0571090`（Desktop v0.3.32 / Mobile v0.4.11，2026-12-22 发版）· Apache-2.0 · Go 1.27.3 + MyGo（自研 UI 框架）
> 一句话：**代码不能复制粘贴（栈不同），但「YouTube 协议层」整块可以白拿（Go 侧车 / 移植）；产品点子和工程规范零成本照抄。**
> **状态：重要参考对象（2026-12-22，DECISIONS D-18）· Phase A 保持独立：不改栈、不并入代码、不改契约；路线 O0。**
> **2026-12-22 13:3x 更新（D-21）**：O1（Go sidecar）**不采纳**——直连引擎改为 **Rust 重写**（进程内 `crates/nemo-yt`，无 Go、无 sidecar；结论与评估见 `DECISIONS.md` §11、模块契约见 `docs/ENGINE.md`）。本文 §0–§10 的参考清单仍有效，凡涉及「Go 侧车 / O1 / 4–6 周」的段落作历史留存；O2 的工期与「要改内核契约」两条已被 D-21 更正。

> **2026-12-23 更新（D-22）**：界面层已整体对齐 MyDouyin（Dock + 顶栏大搜索 + 推荐网格 + 观看页 HUD + 迷你条）；本文 §0「不做的：五大入口」等旧口径仅作历史留存，以 `DECISIONS.md` §18 为准。

## 0. 先纠一个预期：「省代码」不是它的价值

NemoTube 现方案里，YouTube 取流本来就是外包给 `yt-dlp` 的，我们从零写的只有「起子进程 + 解析输出 + 错误分类」约 400 行 Rust。
所以 MyDouyin 真正给的不是"少写几千行"，而是**换掉一个外部依赖**：

| 你以为要自己写的 | NemoTube 现方案 | MyDouyin 能替代吗 | 判断 |
|---|---|---|---|
| YouTube 取流（签名 / BOT 验证 / 分片） | `yt-dlp` 子进程 | ✅ 纯 Go SABR + TV 客户端，零 yt-dlp / Node / FFmpeg | **最大价值；但它是 Go** |
| 订阅 / 搜索 / 评论 / 章节 / 字幕 / 直播聊天 | yt-dlp + YouTube RSS，够 v1 | ⚠️ 有现成 Go 实现（`internal/yt`） | v1 用不上；做「完整客户端」才需要 |
| 播放（硬解 / 音轨 / 缩放裁切） | `libmpv` | ❌ 人家用 AVFoundation / Media Foundation，不是 mpv | 用不上 |
| UI 五区壳 / 皮肤 / tokens | Tauri + 自写 React | ❌ MyGo 自研 UI 框架（`mygo.json` 驱动） | 用不上 |
| 数据层（历史 / 收藏 / 订阅 / 设置） | 已冻结 `DATA-MODEL.md` | ❌ 结构不同（`youtube-session.json` 0600、多账号） | 只能参考 |
| 产品功能清单（章节抽屉、双语字幕、多音轨、TV OAuth…） | P01 只有播放页骨架 | ✅ 列表见 §3 | 零成本抄 |
| 工程规范（不变量测试、实测基准、一模式一指南） | 公约只写了 G1–G5 | ✅ 见 §4 | 零成本抄 |

## 1. 代码可复用盘点（按"能不能拿来用"排序）

| 模块 | 体量（行） | 外部依赖 | 复用难度 | 对 NemoTube 的用处 |
|---|---|---|---|---|
| `internal/media/sabr.go` `sabr_wire.go` `sabr_download.go` | 2,795 | **仅 Go stdlib**（无内部包） | 🟢 最低 | SABR(UMP) 协议解析、ad-break 处理、muxed fMP4 / MPEG-TS 输出、断点续下。**可以整块抽成独立 sidecar** |
| `internal/yt/`（20 个生产文件） | 6,666（另有 24 个测试文件 3,581 行 / 89 个 Test） | stdlib + `x/net` + 内部 `media` / `netproxy` / `tiktok`（5 处小工具：WebVTT 解析、中文判定、翻译回包） | 🟡 中 | InnerTube 全量：首页 / 订阅 / 搜索联想 / 频道 / 播放列表 / 评论 / 章节 / 字幕 / 翻译 / 直播 / 账号 / **TV OAuth2 设备流** / SponsorBlock |
| `internal/core/mode_youtube.go` `mode_youtube_sign.go` | 1,332 + 485 | `moejs`（fork 的 JS 运行时）+ 隐藏 WebView | 🔴 最高 | BotGuard PoToken + `n` 签名。整个方案最脆的一块（TV 端要靠桌面伴侣代签） |
| `internal/app/yt_*.go`（24 文件） | — | MyGo UI 框架 | ❌ 不可搬 | 只有 UI 逻辑参考价值 |
| `internal/media/dash*.go`（DASH / fMP4 / ripper） | — | stdlib | 🟡 | DASH 兜底路径参考（SABR 不可用时） |

**耦合结论**：`internal/media/sabr*` 零耦合；`internal/yt` 只差 3 个小包的胶水就能独立成包。许可 Apache-2.0（保留版权声明 + NOTICE 即可，专利授权也带上了）。

## 2. 前景路线：三条路（含成本与影响面）

| 方案 | 做什么 | 工作量（估） | 动到哪些已冻结契约 | 风险 |
|---|---|---|---|---|
| **O0 · 只抄点子**（默认） | 不碰代码；v1 维持 yt-dlp + mpv | 0 | 无 | 无（yt-dlp BOT 墙照旧） |
| **O1 · Go 侧车** | 保留 Tauri / libmpv；sidecar（`yt` + `sabr`）解析后本地 HTTP 输出 muxed fMP4 / TS 喂 mpv；yt-dlp 降级为兜底 | 5–8 人日 + sidecar 二进制（约 10–20 MB，arm64+amd64 两份） | **KERNEL-CONTRACT 不改**（`MediaSpec.url` 填 `http://127.0.0.1:PORT/…` 即可）；IPC 不改；错误码复用 `MEDIA_LOAD_FAILED`；要新增 `docs/SIDECAR.md` | ① BotGuard 要在 Tauri 的 WKWebView 里跑（隐藏窗口 + 注入），最不确定 ② mpv 拖进度要 sidecar 支持 Range（需重新规划 SABR plan） ③ 长期跟 YouTube 对抗（人家日更发版） |
| **O2 · 重写成 Rust** | 把 sabr / yt 逻辑译成 Rust | 4–6 周 + 持续维护 | 内核契约要改（新增 stream 产出层） | 不推荐：等于重写一遍协议逆向 |
| **O3 · 换栈 fork MyDouyin** | 直接 fork，删掉其余九个模式，UI 按 P01 重做 | 重来 | 全部契约作废（Tauri / libmpv / IPC / DATA-MODEL / P01） | 不推荐：MyGo 自研 UI 不熟、2,486 文件/8 端负担重 |

> **D-21 更正（2026-12-22）**：O1 不采纳；O2 改为采纳——但口径变了：① 有现成 Go 实现 + 149 个测试当 oracle，是**移植**不是从零逆向，估 **8–12 人日**（不是 4–6 周）；② 不需要改 `KERNEL-CONTRACT`（spike 已证 `MediaSpec.url` 填 `http://127.0.0.1:<port>/…m3u8` 即可）。

**注意一个已证伪的念头**：想「让 yt-dlp 也走它的 TV OAuth 登录」——不行。yt-dlp 的 OAuth 登录已被 YouTube 封（2026-08 起报 `Login with OAuth is no longer supported`），cookie 是 yt-dlp 唯一的账号路径。TV OAuth 只有走 O1 才拿得到。

## 3. 产品清单：直接进 NemoTube 的 v1.5 / backlog（零成本）

| 它的功能 | 人家做法 | 我们要不要 | 落点 |
|---|---|---|---|
| 章节抽屉 + 进度条刻点 | watch 返回 chapters，右侧抽屉跳转 | ✅ v1.5 | 播放页（M2 之后） |
| 原声音轨优先 + 音轨切换 | 多语言音轨默认选原始语言；控制栏切换 | ✅ v1.5 | mpv `aid` / 音轨选择器 |
| 中英双语字幕 | 自动拉多语言字幕 + 翻译，三档显示 | ✅ 我们 M4 已有字幕，双语可进 v1.5 | 设置 `tube.auto_sub` 已留位 |
| 章节 / 评论 / 相关推荐 右侧抽屉合一 | 一个抽屉三标签 | ✅ 抽屉布局可抄 | M2 重写时 |
| 代理「留空 = 自动识别系统代理」 | `netproxy`：显式 > 系统 > 环境变量 | ✅ 抄约定 | `tube.proxy` 空串语义（现文档未定） |
| 快捷键 `?` 总表 + 自定义 | 应用内按 `?` 弹表 | ✅ 抄 `?` 面板 | v1 已定 7 项，面板 v1.5 |
| CLI 控播 `toggle / pause / next / mux` | 无焦点后台控播 | 🟡 v1.5 | 配合全局热键 |
| 响度均衡 / 倍速 | 内置跨流响度均衡 | 🟡 v1.5 | mpv 滤镜 |
| SponsorBlock 原生（87 行） | 直接拉 API 拿区间 | 🟡 参考 | 我们 M4 已计划 |
| 多账号切换 / 隐身 / 隐藏推荐 | session 0600 多账号 | ❌ 不做 | 超出 NemoTube 定位 |
| 首页 / 探索 / 直播 / 搜索五大入口 | 内容探索型客户端 | ❌ 不做 | NemoTube 是「收件箱 + 本地库」，别膨胀 |

## 4. 工程实践：照搬 6 条

1. `repo_invariants_test.go`：仓库级不变量测试（品牌 / 许可 / 无硬编码）→ 对应我们 G3 契约对照 + `tokens-source.test.js`。
2. 测试文件按 issue 号命名（`*_1071_test.go`）→ 每个 bug 修复自带回归测试。
3. `PERFORMANCE.md` 实测数字（1080p 65MB、零写盘）→ 我们记「起播时延 / 常驻内存 / 磁盘写入」三指标。
4. `guides/` 一模式一份 + `guides/en/` 双语 → 我们 `docs/` 可照此分「用户指南 / 契约」两层。
5. `ROADMAP.md` + `CONTRIBUTING.md` 公开 → M0 建仓时一并放。
6. 包按协议层拆（`sabr_wire.go` 只管线格式）→ 我们 `nemo-kernel` 里 `ump.rs` / `plan.rs` 同样拆。

## 5. 不能照抄的坑

- ⚠️ **别抄 `oauth.go` 里硬编码的 TV client id / secret**：那是它的凭据，随它被封；要走 O1 就自己注册或明确接受"跟着上游走"。
- ⚠️ **BotGuard 隐藏 WebView 属 YouTube ToS 灰色区**；自用与分发的风险不同，出 dmg 前要评估。
- ⚠️ **别把「零 yt-dlp」当免费**：人家 12-22 还在发版修协议；我们 1 个人，必须保留 yt-dlp 兜底回退（O1 的 yt-dlp 降级路径不能删）。
- ⚠️ **别顺带引进范围**：它 10 个模式、8 个端、2,486 个文件；我们只要 YouTube 那一块。

## 6. 建议动作（等 Sean 点头）

1. **不改 Phase A 计划**，M0 照发。
2. 先做 **0.5 天 spike**：`/tmp` clone → Go 1.27.3 编译 `internal/yt` + `internal/media` → 写 20 行 `cmd/ytprobe` 拿一条视频的 formats + SABR 首段 → 看今天（12-22）还能不能直连（本机代理 7890）。
3. spike 通了 → 再花半天评估 O1 的 BotGuard 接入（Tauri 隐藏 WebView）→ 通就开 ADR-15 把 sidecar 加进 v1.1；不通 → O0，只抄 §3/§4。
4. 若走 O1：契约改动清单 = 新增 `docs/SIDECAR.md`（端口、协议、生命周期、错误映射）+ `KERNEL-CONTRACT.md` 加一句「url 可以是本地 http」+ `DECISIONS.md` D-18。

### 验证记录（本次实机）

- 仓库可浅克隆（2,486 文件）；`internal/yt` 89 个 Test 全在；Apache-2.0 已在 `LICENSE` 确认。
- 本机 `go 1.27.0`，仓库要求 `1.27.3`（`mygo` 依赖 `>= 1.27.3`）；经 `goproxy.cn` + `GOTOOLCHAIN=go1.27.3` 拉到工具链后实测：
  - ✅ `go build ./internal/media/` 通过（SABR 三文件所在包，含全部 dash/sabr 代码，stdlib-only）
  - ✅ `go build ./internal/netproxy/` 通过
  - ❌ `go build ./internal/tiktok/` / `./internal/yt/` 失败：`yt` → `tiktok`（5 个纯解析函数：`ParseWebVTT` / `IsMostlyChinese` / 三个翻译回包解析）→ `tiktok` → `dy` → `atomicfile` … 一条深链。**要复用 `yt` 必须先把那 5 个函数抄成本地 helper 或整段 vendor 进来**（预计半天）
  - 结论：**SABR 包今天即可独立编译**（O1 的技术地基成立）；`yt` 包多一层解耦工作量

---

# 附：整体评分 · 四个「为什么」· AI 开发判定（2026-12-22 11:50 追加）

## 7. 整体评分（快照）

仓库数据：2026-11-15 建仓 → 36 天；**2,202 commits**（近三周 579 / 589 / 805）、**5,833★ / 580 fork / 1,190 issues / 135 PR / 58 open**；语言 Go 68.1% / Kotlin 15.1% / Swift 10.4% / TS 3.0%；`internal/media` 167 文件 **61,889 行**（非测试 38,294 + 测试 23,595）；`internal/app` 846 文件；`internal/yt` 6,666 + 3,581（89 Test）。

| 维度 | 分 | 依据 |
|---|---|---|
| 功能广度 / 完成度 | 9.5 | 10 模式 × 8 端 + 插件市场 + Docker Web + 客厅伴侣；dmg/msi/deb/rpm + 签名增量更新 + 公证流程（未做官方公证，README 给了 `xattr` 绕行） |
| 架构 / 代码组织 | 9.0 | 协议层独立（`internal/media` 纯 stdlib、`internal/yt` 纯 Go）；Go 核心跨桌面/移动/TV 共享；`core` 契约 fixture 自动同步 |
| 工程质量（测试 / 门禁） | 9.5 | `DESIGN_INVARIANTS.md` 硬规则 + `diff-guard.sh`（禁止改旧测试 / 限制高风险路径 / 超大 diff 拦截）+ `repo_invariants_test.go` + 89 个 yt Test + `PERFORMANCE.md` 实测 |
| 交付 / 发布工程 | 9.0 | 桌面/移动双版本线；R2 加速 + 签名增量更新（Sparkle 式）；发布脚本 `build-release.sh` / `publish-release.sh` |
| 可维护性 / 长期风险 | 6.0 | 全靠跟平台协议对抗（YouTube 签名 + BotGuard、抖音签名、小红书 web signing）；bus factor ≈ 1（`marg` 一人 2,070 commits）；**fork 了 UI 框架 mygo** 自维护；TV OAuth client id 硬编码 |
| 合规 / 许可 | 7.5 | Apache-2.0 + 563 行 NOTICE 逐个上游署名（比你见过的多数项目认真）；但隐藏 WebView 跑 BotGuard、复用 TV 客户端凭据、未公证分发属灰色 |
| 研发效率 | 10 | 36 天 2,202 commits；12-21 单日 8 小时 17 分 100 个 commit；同日发桌面 + 移动两版 |
| **总评** | **8.7 / 10** | 5 周龄项目，长期分取决于「协议对抗 + 单人 + fork 框架」三件事撑不撑得住 |
| → 对 NemoTube **直接码头复用度** | **3 / 10** | 栈不同（Go+MyGo+AVFoundation ≠ Rust+Tauri+libmpv） |
| → 对 NemoTube **借鉴价值** | **8 / 10** | 协议层知识 + 测试 spec + 产品清单 + 工程治理 |

## 8. 四个「为什么」：它 vs 我们

| 选择 | 它为什么（代码/文档证据） | 我们为什么不同 | 结论 |
|---|---|---|---|
| **TV OAuth2 设备流** | ① 它是**完整客户端**：要个性化首页、订阅更新、点赞、稍后观看、历史，必须登录 ② 普通 Google OAuth 要自己建 Cloud 项目 + 过审 + 吃 API 配额；cookie 导入在桌面端要读 Chrome 加密库（Keychain 弹窗）且易失效 ③ 复用 YouTube TV 客户端（`TVHTML5`，UA `Cobalt/24`）的 device code：`google.com/device` 输码 → `access_token` + `refresh_token`，本机 `youtube-session.json` 0600 ④ 运行时正则从 TV 页抓 `clientId`/`clientVersion`（`reTVOAuthPair`）以扛版本变化 | 我们 v1 **不做账号体系**：收件箱靠 RSS/库 + 匿名播放，账号动作（赞/订阅/稍后看）全在 v1 范围外；而且 yt-dlp 的 OAuth 已被 YouTube 封（2026-08 `Login with OAuth is no longer supported`），我们连「顺路要个 token」的接口都没有 | 若要账号动作 → 只有 O1 才拿得到；v1 维持匿名 |
| **MyGo 框架** | ① 它全仓 68% 是 Go（SABR/InnerTube/签名全在 Go），用 Tauri 就得 Rust+FFI 再写一遍桥 → 直接用 Go 写的「Tauri 替身」 ② 纯 Go 无 cgo，单二进制，一套代码出 macOS/Win/Linux + iOS/Android/TV 8 端 ③ 自带打包/公证流程/签名增量更新/托盘/全局快捷键/深链（`mygo.json` 23 行配完更新源和 delta） | 我们核心赌注是 **libmpv（C）+ yt-dlp（外部二进制）**，宿主语言是 Rust；只要 macOS 两端（无移动/TV 诉求）；Tauri 生态成熟（updater / 单实例 / 插件）；**它自己都 fork 了 mygo（`replace github.com/margbug01/mygo`）**，说明框架仍在高频补功能 | 不跟。我们的 Tauri 选择没错，错配的是核心语言 |
| **AVFoundation / Media Foundation** | `DESIGN_INVARIANTS.md §3` 写成硬规则：**Never commit FFmpeg executables or DLLs**（`TestNoBundledFFmpegBinaries` + `diff-guard`）→ 躲开 GPL/LGPL 分发合规、安装包体积、iOS 上架的 FFmpeg 限制；换来 1080p 65MB、零写盘（`AVURLAssetUsesNoPersistentCacheKey`） | 我们选 libmpv = 接受「捆绑 FFmpeg」，换「容器/编码/字幕/seek/hwdec 全免费」+ Rust 内核只写 ~10 个 op | 两边各付各的账：它为了「零 FFmpeg」自己写了 **`internal/media` 38,294 行非测试代码**（DASH / SABR UMP / fMP4 / TS / MKV / 混流 / ripper）；我们是省下这 3.8 万行，代价是 dmg 体积 + LGPL 合规（relink 说明） |
| **数据存储** | ① 多端多账号多模式：`hub.json` 全局历史 + 每平台独立 `*-session.json`（0600；Windows 用 DPAPI）② 插件有自己的 JSON（`weread-history.json`…）③ **全程无 `schema_version`**（全仓 0 个文件）：Go 的 JSON 零值容忍 + 本地单写者，靠「加字段、缺字段给默认」自然演进 | 我们**立项前就冻结契约**：`schema_version:1` + Rust serde 严格 + 5 份 golden fixture + 多 agent 并发（不写死版本号会漂） | 结构不抄；抄三条约定：① 密钥只进 Keychain/DPAPI，不进 `settings.json`（我们 `api_key_ref: keychain` 已对）② 全局历史独立 `hub.json` 而非塞进域文件 ③ session 文件 0600 |

## 9. 是不是 AI 开发的项目？——**是，人主导 + AI 代理集群写码**

证据（全部来自仓库自身）：

1. `docs/DESIGN_INVARIANTS.md` 开头：*"Hard engineering rules for **automated agents** and PR reviewers"*；§7 写 *"Automated maintenance workers run exclusively in worktrees under `/Users/marg/A/MyDouyin.bot`"*、*"Before auto-merging any **bot fix branch**, run `scripts/ops/diff-guard.sh`"*；issue 标签 `bot:working` / `fixed-in-main`，`.github/workflows/issue-triage.yml` 是自动分诊。
2. 分支名：`swarm-integrated-20261222`、`swarm-ios-low-ver-9f7ce9a1`、`swarm-read-images-1104-a2625766`、`swarm-bili-dm-summary-718b4bf8`；提交 `chore(app): scaffold P0-P2 browser tabs contracts for parallel swarm slices`、`Merge branch 'swarm/...' into ...` —— 并行 agent 切片 + 汇合。
3. `CONTRIBUTING.md`：*"用 AI Agent（Claude Code、Codex、Cursor 等）分析本仓库或写代码前，先安装 pstack 并加载 poteto-mode"*；仓库有 `AGENTS.md` + `CLAUDE.md`。
4. `PROGRESS.md`（814 行）= agent 工作日志口吻：「主人反馈」「开发版窗口当时主人在用」「去掉这个改动就失败」「这四处逐一改回旧代码都会让测试失败」。
5. 节奏与集中度：12-21 一天 100 个 commit（09:47–18:04 UTC，全部署名 `marg`），近三周 1,973 commits；contributors 里 `marg` 2,070、其余 20 人各 ≤32。
6. 质量门禁是给机器写的（diff-guard 拦「改旧测试」「高风险路径」「超大 diff」）——典型「人做方向/验收，agent 写码，bot 分诊/关单」。

无法从公开信息确认具体是哪家模型、AI 写的行数占比（**推断**：绝大部分代码由 coding agent 产出，人负责方向、验收与发版）。

## 10. 什么都不同，还剩什么可复用

1. **协议层的「知识 + 代码」**（Apache-2.0，保留 NOTICE）：SABR UMP part 类型表、InnerTube 端点/参数、`parse.go` 1,196 行的响应解析、BotGuard 铸造流程、TV OAuth 端点、SponsorBlock 区间、字幕翻译回包、章节解析 —— 即使将来用 Rust 重写，省掉的是**最难的那段逆向**。
2. **常量与参数**：TV client id / clientVersion 抓取正则、UA、`defaultClientVersion 2.20261125.00.00`、`umpPart*` 常量、赞助类目表 —— 抄的是「值」，不是「结构」。
3. **测试即 spec**：`internal/yt` 89 个 Test + `internal/media/sabr_test.go` 的线格式样例，可当我们若做 SABR 移植时的行为基准（fixture 来源）。
4. **产品清单**（§3）与**工程治理**（§4）：`DESIGN_INVARIANTS.md` 的「硬规则 + diff-guard + 标签流转」几乎可以逐条映射到我们的 G1–G5 与 `docs/DECISIONS.md`。
5. **负面前车之鉴**：零 FFmpeg = 自养 3.8 万行 media 代码；多端共享 = 框架都要 fork；对抗平台 = 日更修协议。这三条正好反向证明我们「mpv + 单端 + yt-dlp」的选型是合理的取舍。
