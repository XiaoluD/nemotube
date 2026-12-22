# 设计对齐审计 · NemoTube → 小丑鱼 v2.1.4

| 项 | 内容 |
|---|---|
| 版本 | v1 · 2026-12-22 · UI/UX 设计师 颜好看 |
| 任务 | Task #2 · 视觉/结构/组件/按钮位置与状态差距审计 + 对齐规格 |
| 基准 | 小丑鱼 v2.1.4（`/Users/sean/Projects/KaiTai-Live`，**只读**）· 规范 `DESIGN.md` v1.2 · 令牌真值 `web-next/src/theme/theme.css` · 图标真值 `web/js/00-core.js:35-137` |
| 被对齐 | NemoTube M1 · `/Users/sean/WorkBuddy/spaces/2026_12_18_11-00-07/nemotube/web/src` |
| 方法 | 无头 Chrome（本机 Chrome channel）1280×800 / 960×620 两档，`getComputedStyle` + `getBoundingClientRect` + 伪元素 `getComputedStyle(el,'::before')`；对比度按 hex 实算（WCAG 相对亮度 + alpha 合成）。**不用截图下结论**（截图只存证 `.workbuddy/align/shots/`） |
| 探针 | `.workbuddy/align/{probe.py, probe_outline.py, probe_xj_detail.py, probe_nt_states.py}` + `probe_*.json`（可直接复跑） |
| 范围 | 只读。`web/src`、小丑鱼仓库一行未改；规格以补丁片段写到 §6 |

> **证据时点提醒**：4173 预览的 `dist` 构建于 **15:00**，而 `web/src/styles/tokens.css` / `tokens-ext.css` 于 **15:18** 被重排（`tokens-local.css` 已删除）；`Icon.tsx` + `icon-paths.gen.ts` 于 **15:19–15:21** 由 `tools/design/sync-icons.mjs` 落地。因此「令牌/图标**是否声明**」以**源码**为准，「令牌在浏览器里算出来的值」以 15:00 的 dist 实测为准，两者冲突处已在文中标注（§3.1）；**§4 已按 15:21 后的图标现状重写**（14:40 首轮基线作历史证据保留在 §4.4）。壳层几何不受这几次改动影响。

---

## 0. 结论先行

**总判断：壳层尺寸对得上（64/300/52/60 全中），视觉语言没对上。** 小丑鱼 的识别度来自四样东西——**实色微染外壳（shell-wash）**、**纯图标 64px 左轨 + 品牌字标**、**舞台 12px 内缩 + 皮肤画框**、**「浮层只有一种」的 .settings 壳**。NemoTube 四样全无，且用了第三块底色 `--color-sidebar #eeeff2`，于是呈现「三块平涂 + 两套 scrim + 五套选中态」。

| 维度 | 一致 | 偏离 | 缺失 | 一句话 |
|---|---:|---:|---:|---|
| 壳层几何（五区 / 断点） | 6 | 3 | 1 | 宽度高度全对；960 下 vrail 该消失而没消失 |
| 背景层次 | 0 | 5 | 1 | 全是平涂；小丑鱼是「同源渐变 + 底纹 + 画框」 |
| 左双轨 | 2 | 5 | 3 | 轨道按钮 48×53 带文字（基准 50×46 纯图标）、底部多 2 个键 |
| 顶栏 | 2 | 3 | 0 | 基准顶栏 0 个控件，NemoTube 挂了搜索 + 主按钮 + meta |
| Nowbar | 2 | 4 | 0 | 左块 flex:1 抢 270px（基准 auto=53px）；有 border-top（基准无） |
| 浮层体系 | 1 | 6 | 1 | 3 种 scrim、4 种面板；基准全站 `.settings-scrim > .settings` |
| 令牌（源码层） | 60 | 6 | 5 组 | 67 vars 生成物已含语义 soft / card-in；剩余差 `--skin-*` 等 |
| 皮肤 × 明暗 5×2 | 10/10 生效 | 1 | 0 | 逐值比对与基准**逐字一致**，只 dark `--color-logo-bg` 被本地改掉 |
| 图标 | 40 同源 | **已修**（15:21 落 `sync-icons`） | 0 | 生成物 40 枚 + 本地 24 枚 + 别名 2；剩 3 条 P2（§4.2）+ 尺寸 12 档未收 |

**P0 共 9 条**（结构性 / 一眼可见），前 5 条一句话：

1. **左边两块底色要换成 shell-wash**：`.vrail`/`.rail` 现在 `#eeeff2` → 改 `linear-gradient(... color-mix(brand 7%, surface) ...)`；**顺带把选中态对比度从 4.38 修到 ≥4.53**（§2 行 8、§6 P0-1）。
2. **图标轨要变成小丑鱼那条**：`.domain` 48×53 带文字 + 底部 2 个快切键 → 改 `.rb` 50×46 纯图标、20px、无文字无角标、7 键 + 2 分隔线、起排线 `max(12px, 38.1966vh−158px)`、右缘 1px 渐隐线（§1.3、§6 P0-2）。
3. **顶栏回到「只有面包屑」**：删 `.search-pill`（去 rail 做 36 高 `.rail-search`）、删 `.btn-brand`「播放链接」、标题 15/700 改 `.tb-chan` 14/600 配 24px 圆形台标（§1.2、§6 P0-3）。
4. **设置从「模态窗」改成「内容区视图」**：`.sheet` 840×620 居中 → `body.settings-view` + `#settingsScrim` 停靠 `[364,52,916,748]`、无圆角无阴影、左导航 172、项高 32、**选中是品牌实底**、头 50 高含「返回播放」胶囊 + 360×32 搜索（§1.6、§6 P0-4）。
5. **舞台加 12px 内缩**：≥961 `.stage{padding:12px 12px 0}`、`.nowbar` 跟着内缩（基准 nowbar 892 宽 vs NemoTube 916），深色/浅色都给 `#screen` 一条 `--skin-frame-glow`（§1.4、§6 P0-5）。

**需要架构 / 产品配合的点**（已发给 team-lead）：

- **架构（契约 §2 的一条要修）**：契约写「禁止 brand-soft 9% 底 + brand 字（4.38 不达标）」——**4.38 只在 `#eeeff2`（sidebar）上成立**。实测：brand `#b8400a` on brand-soft 9% 叠 **surface = 4.98 ✓**、叠 **bg #f5f5f7 = 4.60 ✓**、叠 **shell-wash 顶 7% = 4.53 ✓**、叠 **sidebar #eeeff2 = 4.38 ✗**。所以不是「配方不能用」，是「**底色不许是 sidebar**」。P0-1 换 shell-wash 后该配方自动合规，前端不必另造选中色。
- **架构（D-3 搜索位置）**：**选 rail**。基准顶栏可见控件 0 个（1280 实测 `.topbar` 只有 `.brand`），搜索是 `.rail-search` 275×36 / 圆角 10 / 底色 `--color-bg` / 边框 line-strong / 输入 13px。NemoTube 的 ⌘K `.palette` 基准**没有对应物**（`grep` 无 ⌘K），保留为增量，但外观要向 `.settings` 靠（bg → `--color-bg`、radius 16、无 border 仅在 dark 给 border）。
- **架构（`--radius-xs/sm` 归位，已按终稿口径更正）**：给死值——`--radius-sm: 8px` **删**，消费归 `--radius-btn`(10)；`--radius-xs: 4px` **本轮保留原名**，只作 ≤20 高键帽/徽标，**阶段 3 改名 `--radius-key: 4px` 并回写上游**（改名须与消费点同 PR）。计数以 15:26 源码为准：`--radius-sm` **7 处**（app.css:76/245/298 · panels2.css:23/34/171/254；panels.css **0**）、`--radius-xs` **11 处**（app.css:151/158/171/185 · panels2.css:12/48/62/90/93/173/202）。⚠ 15:27–15:28 前端已把 panels.css / panels2.css 全部归位，实测剩 app.css `sm` 3 / `xs` 4。`16 处`、`9 处` 两个旧数是笔误/多算，作废。
- **架构（43 处裸 hex / 紫系）**：`#c7a6ff→#7a5cd6→#3d2c78`（`.g5`）、`#7c3aed`（`.a4`）、`#c026d3`（`.a7`）是 P0-2 红线（紫→粉）。**归位取值见 §6「占位色归位表」**：12 个占位色全部改成「不透明 12–28% 品牌混 surface-2」的 8 条**同色系**梯度，不再出现任何色相在紫区（hue 250–320）。
- **产品**：小丑鱼 **没有「音量条 / 缩略图 / 连播 / 跳过片头 / 命令面板 / 右键菜单」**——这些是 NemoTube 的功能增量，不进对齐范围，只在样式上走同一套令牌（§6「不建议照搬」）。
- **产品**：小丑鱼 classic 双轨下 **外观快切键是隐藏的**（`#themeToggle` 实测 rect `[0,0,0,0]`），NemoTube vrail 底部 2 个 `.vbtn` 要删或搬进设置 → 与 PM 的 A6 一致。

---

## 1. 壳层逐区差距（实测 1280×800 / 960×620）

### 1.1 背景层次（五块底色，只有 1 块对）

| 层 | 小丑鱼（实测 + 源） | NemoTube（实测 + 源） | 判定 |
|---|---|---|---|
| 整窗 `body` | `linear-gradient(135deg, color-mix(brand 7%, bg) 0%, bg 46%, color-mix(brand-to 5%, bg) 100%)`（theme.css:6732-6738，`html:not(.native)` 才上；实测 1280 已生效） | `#f5f5f7` 平涂（`--color-bg`，app.css:8-14） | ✗ 偏离 |
| 顶栏 `.topbar` | `linear-gradient(100deg, mix(brand 8%, surface) 0%, surface 42%, mix(brand-to 6%, surface) 100%)`（theme.css:6707-6714）；`border-bottom:0`（实测无底边） | `#ffffff` 平涂 + `border-bottom:1px solid #e3e5ea`（app.css:87-88） | ✗ 偏离 |
| 图标轨 `.rb-railbar` | `linear-gradient(180deg, mix(brand 8%, surface) 0%, surface 42%, mix(brand-to 6%, surface) 100%)`（theme.css:6725-6731） | **无此元素** | ✗ 缺失 |
| 库列 `.rail` | 同族 `180deg / 7% / surface 44% / 6%`（theme.css:6716-6723）；`border-right-color: transparent`（classic，theme.css:6299） | `#eeeff2`（`--color-sidebar`，app.css:52）+ `border-right:1px solid #e3e5ea` | ✗ 偏离 |
| 主列 `.main` / 舞台 | 透明（透 body 渐变）；舞台内 `#screen` 黑底 + 底纹 + 画框（§1.4） | `#f5f5f7` 平涂（app.css:86） | ✗ 偏离 |

**为什么这条排 P0**：三块平涂（`#eeeff2` / `#fff` / `#f5f5f7`）不是「差一点好看」，是**结构不同**——小丑鱼 的 L 形接缝是靠同一个渐变族抹平的（theme.css:449-450 注释明写「原来是 --color-sidebar（比顶栏灰一档）…那条横向色差就变成左上角一块突兀的 L 形接缝」，所以 `.rail` 底改走 `--color-surface` + 只在右缘留 1px 线）。且 NemoTube 的选中态 `brand on brand-soft` 叠在 `#eeeff2` 上正是 **4.38**（实测重算），换成 wash（≈4.53）或 surface（4.98）**同时解决对比度**。

### 1.2 顶栏（52 高，两边一致；内容完全相反）

| 项 | 小丑鱼 1280 | NemoTube 1280 | 判定 |
|---|---|---|---|
| 位置 / 尺寸 | `[364, 0, 916, 52]`，在主列内（不是全宽），`position:relative` | `[364, 0, 916, 52]` | ✓ 一致 |
| 内边距 / 间距 | `padding: 0 18px; gap: 16px` | `padding: 0 16px; gap: 12px` | ✗ 偏离（16→18 / 12→16） |
| 内容（实测子节点） | 只有 `.brand`：`.tb-logo` 24×24 圆形台标（`box-shadow: 0 0 0 2px brand 26%` 环）+ `.tb-chan` **14/600**（「未播放」/当前频道）。**右侧 0 个控件** | `.topbar-title` 15/700「视频」+ `.topbar-meta` 12/400「7 源 · 5 有更新」+ `.search-pill` `[738,9,420,34]` + `.btn-brand` `[1170,10,94,32]` + `.kbd` 23×18 | ✗ 偏离（多 3 类元素） |
| 搜索 | 无（搜索在 `.rail-search`，§1.3） | 胶囊 34 高 × 420 / 圆角 999 / 底 `#f0f0f3` / 13px | ✗ 位置错（见 §6 P0-3） |
| 标题 | 不是「标题」，是**当前频道名** `.tb-chan` 14/600 无色（ink） | 视图名 15/700 | ✗ 语义 + 字号都偏 |
| 深色 / 960 | 960 下 `[236,0,724,52]` 同构 | 960 下 `[328,0,632,52]`，多出 vrail 64（基准无） | ✗（见 §1.3） |

### 1.3 左侧双轨（vrail 64 + rail 300）

**图标轨**

| 项 | 小丑鱼（classic/focus ≥961） | NemoTube | 判定 |
|---|---|---|---|
| 容器 | `.rb-railbar` fixed `[0,0,64,800]`，z **12**，`padding-top: 147.57px`（= `max(12px, 38.1966vh−158px)`，`body.mac` 另有 `max(58px,…)`），`gap:2px`，底 shell-wash | 无（`.vrail` 是 flex 列，z auto，`padding:12px 0`，`gap:8px`，底 `#eeeff2`） | ✗ |
| 键 | `.rb` **50×46**，圆角 10，**纯图标 20px，无文字、无角标**（`.rb-lb{display:none}`，theme.css:6112）；共 7 键：频道库/收藏/最近 + 分隔 + 指南/一起看/提醒 + 设置（`margin-top:auto` 沉底，图标 16px、描边 2.25） | `.domain` **48×52.5**，圆角 10，**图标 + 11/600 文字**（「视频/直播/订阅」），无角标 | ✗ 形态不同（基准无文字） |
| 分隔线 | `.rb-div` 26×1，`--color-line`，共 2 条（实测 y=202 / y=313） | 无 | ✗ 缺失 |
| 起排线 | 实测第一个键 y=**147.6**（跟着窗口高度算，垂直居中偏上） | y=**64**（固定 padding 12 + mark 36 + gap 8） | ✗ |
| 顶部 mark | 基准**没有** mark（品牌在 rail 头） | `.vrail .mark` 36×36 圆角 10 底 `#101216` + shadow-card，实测 `[14,12,36,36]` | ✗ 位置错（品牌应进 rail-head 字标） |
| 选中态 | `.rb.on`：底 `brand-soft`、字 brand；`::before` 光条 **3×22，left −7，top/bottom 12，radius `0 999 999 0`**，色 brand（实测 bg rgb(184,64,10)）；无 `::before` 的位移 | `.domain.on`：底 **`#ffffff`（surface）**、字 brand；`::before` 3px，**left −8，top/bottom 8**，radius 999（实测 h=36.5） | ⚠ 半一致：光条位置/高度/圆角都不同，且底色配方不同 |
| 悬停 | `.rb:hover` bg `surface-2`，字 ink | `.domain:hover` 只改字 ink-2（无底） | ✗ |
| 右缘线 | `::after` 1px 渐隐线（`left:63`，top/bottom 14，透明→line-strong→透明，实测 bg 透明 = 渐变），theme.css:6288 | 容器 `border-right: 1px solid #e3e5ea` 实线 | ✗ |
| 底部快切 | classic 下 **不显示**（`#themeToggle` 实测 `[0,0,0,0]`） | 2 个 `.vbtn` 36×36（y=664/…，切皮肤 / 切明暗） | ✗ 应删（PM A6 / 契约 §5） |
| ≤960 | 轨 **消失**（`width:0`，实测 `[0,0,0,0]`），rail 顶到最左 `x=0` 宽 **236** | 轨仍 64 宽，rail 在 `x=64` 宽 **264** | ✗ 骨架不同 |

**库列（rail）**

| 项 | 小丑鱼 1280 | NemoTube 1280 | 判定 |
|---|---|---|---|
| 容器 | `.rail` fixed `[64,0,300,800]` z **6**，`padding: 0 12px 60px`，底 wash；`--rail-w` 可拖；`.rail-resizer` `[355,0,9,800]` + 渐隐线 | `.rail` 静态 flex `[64,0,300,800]`，`padding:0`，底 `#eeeff2`，`border-right` 1px line，无 resizer | ✗ |
| 头 | `.rail-head` `[76,52,275,38]`（y=52 才开始，给 branded 区留位）：`.rail-head-title` = **「小丑鱼」14/600 + `·` + 「Nemo」15/700 brand + `.rht-ver`「v2.1.4」胶囊 11/600 / padding 1px 7px / radius 999 / bg surface-2 / border 1px line**（实测 `[76,72,53,17]`）；右侧 `#railToggle` iconbtn 36 `.on`（bg brand-soft / 字 brand）；theme/notify 两键在 classic 隐藏 | `.rail-head` `[64,0,299,50]`，`padding:14px 14px 8px 16px; gap:8`：`.rail-title` 15/700「视频」+ `.rail-sub` 11/600 ink-3「7 源 · 5 有更新」+ `.rail-add` 28×28 | ✗ **品牌字标缺失**（§5） |
| 搜索 | `.rail-search-row` `[76,102,275,36]`：`.rail-search` 高 **36** / 圆角 **10** / bg `--color-bg` #f5f5f7 / border 1px `#d2d5dc` / padding `0 10` / gap 8，`.rail-search-input` **13px**；`:focus-within` 边框 brand、bg surface-2、图标 brand（theme.css:594-627） | 无（在顶栏 `.search-pill` 34 / 999 / `#f0f0f3`） | ✗ 缺 rail 搜索 |
| 分类行 | `.cat-row` `[76,150,275,36]`：`.cat-sel` 201×36（bg surface / border 1px line / 圆角 10 / 13/500 / padding `0 26 0 10`）+ `.view-row` **66×36**（bg surface / border 1px line / 圆角 10 / padding 2 / 内部 `.vbtn` 30×30，选中 brand-soft+brand，圆角 `10 0 0 10`） | 无（NemoTube 的视图切换在 `.stage-tools .seg`，62×30） | ✗ 形态 + 位置都不同 |
| 列表 | `.chans` `[76,194,275,546]`，`padding:2px 2px 10px`，`gap:8`；`.chan` 高 **54** / 圆角 **14** / border 1px `--chan-edge`（line 55% 混色）/ bg `--chan-bg`（surface）/ padding `6px 10px` / gap 10；`.nm` 13/500、`.meta` 11 ink-3；hover **只改边框 brand 40%**（实测 `borderColor: brand/0.4`，`transform:none`、`boxShadow:none`）；`.on` 微染 + 边框 brand 55% + `.nm` 600（theme.css:1006-1011）；`.prog` 2px + 填充 brand，`transition: width 180ms linear` | `.rail-body` `padding:4px 8px 12px`；`.rail-item` 高 **32** / 圆角 10 / 13px / gap 8；`.rail-item.on` 底 `#ffffff` 字 brand 600；hover bg surface-2；无边框；`.cnt` 18 高 pill 11/700 底 brand 字 on-brand | ⚠ 尺寸体系不同（基准行 54 卡状，NemoTube 32 行状）——**列表行样式**见 §2 行 8 |
| 分组头 / 底 | `.grp-hd` sticky，12/700 ink-2，含 3×10 品牌竖条；`.rail-foot` absolute bottom，60 高（`[76,740,275,60]`） | `.rail-grp` 11/700 ls .06em padding `12px 8px 4px`；`.rail-foot` 41 高（`[64,759,299,41]`）border-top | ✗ 字号/高度偏离 |
| 960 | rail `x=0, w=236`，`padding: 0 12px 12px`，`.rail-head` `[12,0,211,52]`（标题隐藏） | rail `x=64, w=264`，`padding: 0`，`.rail-head` `[64,0,263,50]` 标题仍显示 | ✗ |

### 1.4 舞台（小丑鱼有 12px 内缩 + 画框，NemoTube 是满幅）

| 项 | 小丑鱼 1280 | NemoTube 1280 | 判定 |
|---|---|---|---|
| `.stage` | `[364,52,916,748]`，`padding: 12px 12px 0`（≥961，theme.css:6544 段） | `[364,52,916,748]`，`padding: 0`（app.css:98-99） | ✗ 缺 12px 内缩 |
| 画面区 | `#screen` `[376,64,892,676]`，圆角 0，黑底，`box-shadow: 0 0 16px rgba(184,64,10,.36)`（`--skin-frame-glow` 默认皮肤值）；`::before` 按皮肤画 f4 渐变描边 / f2 双线 / f3 底托（theme.css:6440-6615，`--skin-art-bg` 6448 / `--skin-frame-glow` 6458） | 列表流（无画面区，播放走 `.player-overlay` 全覆） | ✗ 缺画框层 |
| 底纹 | `.stage::before`（mask 只画三条 12px 卡纸条）+ `.nowbar` 自带同一底纹（实测 nowbar `backgroundImage: radial-gradient(95% 115% at 8% -14%, rgb(255,233,210) 0% …)`） | 无（`.stage` / `.nowbar` 纯色） | ✗ 缺失 |
| 960 | 内缩/画框/底纹 **全不套**（`padding:0`，`#screen` 无 glow，nowbar 无底纹） | 无（同构） | ✓ 一致（都是 0） |
| 内容列宽 | 无「max-width 容器」概念（舞台 = 画面） | `.stage-inner` `max-width:940; padding:4px 16px 28px` | — 基准无对应物，保留 |
| 列表首行 | — | `.stage-h` sticky 49 高（bg `#f5f5f7`、`z-index:5`、`h2` 22/700）；首屏 7 行，行高 101.5 | — 保留 |

### 1.5 Nowbar（60 高一致；左右内缩、左块宽度、边框三处不一致）

| 项 | 小丑鱼 1280（未播放实测；播放态见 §1.4 playbar） | NemoTube（播放中实测） | 判定 |
|---|---|---|---|
| 容器 | `.nowbar` `[376,740,892,60]`，`padding: 14px 20px 12px; gap:16px`，**无 border-top**，bg = 皮肤底纹 | `.nowbar` `[364,740,916,60]`，`padding: 0 12px; gap:8px`，`bg:#fff`，`border-top:1px solid #e3e5ea` | ✗ 内缩 / 间距 / 边框 |
| 左块 | `.now-main` **auto**（`min-width:0`，实测 53×34 = 只有 `.now` 标题）：`.now` **18/700，letter-spacing −0.18px**（`--text-brand`），`#nowFav` 28×28 pill 隐藏 | `.now-main` **`flex: 1 1 250px; min-width:180px`**（实测 **270×44**，padding `4px 8px 4px 4px`，radius 10，hover surface-2）：`now-thumb` 64×36 + `now-meta`(13/600 + 11 ink-3) | ✗ **左块宽度策略相反** |
| 中间 | `.now-prog` **`flex:1 1 auto`**（实测 707 宽）：`.prog-ico` 24×24（节目单）+ `.prog-text` 12 ink-3 | 无节目名区；`.track` `flex:1 1 160; min-width:120`（高 4，圆角 pill；覆盖态里 `.po-progress .track` 高 5）+ `.now-cur` 38 | ✗ 结构不同（NemoTube 的标题在左块、进度在右） |
| 传输键 | 覆盖态 `.playbar`（画面内底部，892×84，padding `30px 14px 12px`）：`.ctl` **40×40 pill**，`primary` 34×34；nowbar 右侧 `.controls` 只有 kbd-help 等 `.ctl` | `.now-ctl`：`nowbar .btn` **30×30**（`::before inset:-7px 0` → 可点 **44**）；`.main-play` **34×34** pill bg ink 字 bg（`::before inset:-5px 0` → 可点 44） | ⚠ 视觉尺寸基准 40（画面条）/34，NemoTube 30/34；**44 可点扩圈是 NemoTube 自有的好做法，保留** |
| 进度条 | `.prog` 高 **2**，填充 brand，`180ms linear` | `.track` 高 **4**（覆盖态 5），`.track-knob` 12×12（opacity 0→1），`:focus-visible` outline 2px offset 4 | ✗ 高度 4 vs 2 |
| 音量 | 基准无（音量在外链播放器 / 系统） | `.vol` 116 宽：`.vol-range` 84×20 `accent-color: brand`；≤1180 隐藏 | — 增量，保留（`不建议照搬`） |
| 全屏 | 覆盖态 `.ctl` 里有 fullscreen（icon 14） | `.now-ctl` 里 btn-icon；`.po-ctl` 也有 | ✓ 语义一致，尺寸按上面统一 |
| 960 | nowbar `[236,560,724,60]` 同构 | `[328,560,632,60]`；≤1180 已隐藏 `now-thumb`/`vol-range`/`autonext span` | ⚠ 基准 960 不隐藏任何东西（因为它没有这些） |

### 1.6 浮层 / 抽屉（基准只有一种写法）

| 面 | 小丑鱼（实测 / 源） | NemoTube（实测 / 源） | 判定 |
|---|---|---|---|
| **设置** | **是视图不是窗口**：`body.settings-view`；`#settingsScrim` 变成停靠内容区 `[364,52,916,748]`，bg `#f5f5f7`，z **60**；`.settings-tabbed` 同尺寸，**无圆角、无阴影、无边框**；`.settings-head` 高 **50**（「返回播放」`.btn` 胶囊 102×32 radius 999 + 标题 18/700 + `.set-search input` 360×32 pill bg `#f0f0f3` border line-strong fs 12 + `.settings-view-hint` 12 ink-3）；`.set-nav` **172** 宽 p `6px 8px 12px` gap 2，项高 **32** 13/500，**`.on` 底 brand 字 on-brand 600**（实测 bg rgb(184,64,10)）；`.settings-section` bg `#fff` border 1px `#d2d5dc` radius 14；`.row` p `14px 16px` gap 16；`.section-label` 11/600 uppercase ls .66px padding `10px 16px 2px` | 模态 `.sheet` `[220,90,840,620]` bg `#fff` border 1px line radius 16 shadow-overlay（+ scrim `rgba(8,10,14,.44)` blur 3，z 100）；`.sheet-nav` **190** 宽 bg `#eeeff2` border-right；tab 高 **34** 13/600，`.on` bg **brand-soft** 字 brand；无头（只有右上 `.sheet-close` 32）；内容 `.set-h` 15/700 / `.set-p` 12 ink-3 | ✗ **六处结构性偏离**（形态/尺寸/圆角/阴影/导航宽/选中配方），见 §6 P0-4 |
| 其他抽屉 | 全站统一 `.settings-scrim > .settings`：scrim `fixed inset 0` bg `rgba(20,22,28,.32)` **无 blur** z 100 grid 居中；`.settings` 宽 520 max-height 78vh bg `--color-bg` radius 16 shadow-overlay；**浅色无边框**，dark 下 bg surface + 1px line（theme.css:1606-1700）。通知抽屉 400×600 同一壳 | `.drawer`：`position:absolute; top:0; right:0; bottom:0; width:min(360px,94%)`，z **7**（`--z-drawer`），bg surface，**border-left 1px line 同时 shadow-overlay**（=「1px 描边 + 大阴影」幽灵卡片，禁物 #9），`drawer-in 180ms`；`.c-head` 47 高 p `8 8 8 16`，`.c-title` 15/700 | ✗ 定位/圆角/边框规则都不同 |
| 命令面板 | **基准无**（`grep` 无 ⌘K / metaKey-K） | `.palette-scrim` fixed z 100 bg `rgba(8,10,14,.44)` blur 3 padding-top 11vh；`.palette` 640 / radius 16 / bg surface / border 1px line / `.pal-input` 28 高 15px；`.pal-foot` 11 ink-3 | — 增量；**scrim 要与 `.settings-scrim` 统一** |
| 对话框 | 基准用同一 `.settings` 壳承载表单 | `.scrim`（同 palette-scrim）> `.dialog` 420 / radius 16 / bg surface / border 1px line / padding 20 | ⚠ 壳统一后自然对齐 |
| 右键菜单 | 基准无（用行头 `.rail-more` 菜单） | `.ctx-menu` min 196 fixed z 30 bg surface border 1px line radius 14 shadow-overlay；`.ctx-item` **30** 高 radius-sm(8 越档) 13/600 | ⚠ 只做 token 归位 |
| Toast | 右下 **20/20**：`[1148,741,112,40]`，p `10px 14px`，radius 10，bg `rgba(24,26,32,.94)`，字 `#fff` 13/**400**，shadow-overlay，z **90**，`opacity 0/translateY(8px) → .on`，`180ms cubic-bezier(.2,0,0,1)`（theme.css:3213-3231） | 底部 **居中 74px**：`.toast-stack` fixed left 50% bottom 74 translateX(-50%) z 940；`.toast` p `8 12` radius 10 bg **ink** 字 **bg** 12/**600**；`.toast-ok` bg ok / `.toast-error` bg danger（换底色） | ✗ 位置 / 字重 / 变色策略 |
| 空态 | `.empty-block` 居中：`.empty-ico` ink-3 opacity .55 margin-bottom 10；`.empty-title` **13/600 ink-2 lh 1.5**；`.empty-desc` 12 ink-3 **lh 1.7** mt 4（theme.css:2116-2122）。画面区空态在 `#playState` 覆盖层（4 键位行：1 2 3 / ↑↓ / E / R） | `.empty` min-height `min(560px,62vh)` gap 8 p `28 16`；`.ic` opacity .55；`b` **15/700 ink-2**；`span` 12 lh **1.6** max-width 400；`.empty-steps` 首启三步 | ⚠ 字阶偏离（15/700→13/600，1.6→1.7） |
| scrim 家族 | 全站 1 种：`rgba(20,22,28,.32)` 无 blur | 2 种：`rgba(8,10,14,.44)` + blur 3（`.scrim`/`.palette-scrim`/`.menu-scrim` 不带 blur？）+ 抽屉不遮罩 | ✗ 收成 1 种 |

---

## 2. 组件样式对照表（含按钮位置与全部状态）

> 基准列的「源」= 小丑鱼 `theme.css` 实际值（不是 DESIGN.md 的话术；两处不一致见行 1、行 12 的注）。

| # | 组件 | 小丑鱼值（源） | NemoTube 现值（源 / 实测） | 结论 | 目标值 |
|---:|---|---|---|---|---|
| 1 | 按钮 `.btn` | h **32** / p `0 14` / border **1px line-strong** / radius-btn 10 / bg **surface** / ink / **12/600** / `shadow-card`；`:hover` border-brand + color-brand（**无位移、无阴影变化**）；`:disabled` opacity **.4**（theme.css:2673-2687）。⚠ DESIGN.md §9 写「14/600 + hover translateY(-1px)+shadow-card-hover」与 CSS 不符，**以 CSS 为准** | h 32 / p `0 12` / **无边框** / radius 10 / bg **surface-2** / ink-2 / 13/600；`:hover` bg line + ink；`:active` `scale(.98)`；`:disabled` `.45`（app.css:109-115） | 偏离 | 一律改基准：**描边式**（bg surface + 1px line-strong + 12/600 + shadow-card），hover 只换边/字色；删 `:active scale(.98)` |
| 2 | 主按钮 | 形是 `.btn.ok`：bg brand / on-brand / border-color brand（theme.css:2680 附近） | `.btn-brand`：bg brand / on-brand；hover `filter: brightness(1.07)`（app.css:116-117，实测 filter 生效） | 偏离（命名 + hover 手段） | 类名 `.btn.ok`；删 brightness 滤镜（基准靠底色不靠滤镜；深色下 on-brand 已 6.64:1） |
| 3 | 危险按钮 | `.danger-zone .btn.danger`：危险色**描边**（基准没有通栏红按钮） | `.btn-danger`：bg danger / on-danger 实底（app.css:118-119） | 偏离 | `.btn.danger`（描边）；只有「确认删除」这类模态终态允许实底 |
| 4 | 图标键 | `.iconbtn` **32×32** radius-btn 透明 ink-2 / hover bg surface-2 ink；`.rail .iconbtn` 36×36（实测 `#railToggle` 36 在 on 态 bg brand-soft 字 brand） | `.btn-icon` 32×32 ✓；但 `.rail-add` 28 / `.c-close` 28 / `.sheet-close` 32 / `.rail-more` 24 —— 四档并存 | 部分一致 | 统一 `.iconbtn` 32（rail 头 36）；`rail-more` 24 保留但圆角归 10 |
| 5 | 焦点环 | `:where(:focus-visible){outline:2px solid brand; outline-offset:2px}`（theme.css:3567）；`.chans` 内 `outline-offset:-2px`（3574） | `:where(button,a,[tabindex],input,select):focus-visible{outline:var(--focus-ring-w) solid brand; offset:var(--focus-ring-offset)}`（app.css:22）= 2px / 2px | ✓ **一致** | 保持；`.track` 的 offset 4 保留（滑块可读性） |
| 6 | 输入框 | `.cat-sel` 36 高 / radius 10 / bg **surface** / border 1px **line**；`.set-search input` 32 pill / bg surface-2 / border line-strong / fs 12；`:focus` **border-brand + bg surface**（无光晕） | `.input` 36 高 / radius 10 / border 1px line-strong / bg **`--color-bg`** / 13px；`:focus` border brand **+ `box-shadow 0 0 0 3px brand-soft`**（panels.css:80-83） | 偏离 | 删 3px 光晕（基准唯一焦点表现是 outline 2px）；bg → `--color-surface`；13px 保留 |
| 7 | 胶囊徽标 | `.now-fav` 28×28 pill；`.dot-badge`；无「chip」组件 | `.chip` 24 高 pill 12/600 bg surface-2；`.chip-ok` = `color-mix(ok 12%)`、`-warn 14%`、`-danger 6%`（app.css:128-136） | 偏离（不走 token） | 底改 `var(--color-ok-soft/warn-soft/danger-soft)`（tokens.css:61-63 已声明，12%）；`–danger` 6% 需保留 6% 就给 token 补 6% 档（见 §3.2 U-04） |
| 8 | 列表行 / 卡 | `.chan` 高 54 / radius 14 / **border 1px**（line 55% 混色）/ bg surface / p `6 10` / gap 10；hover **只变边**（brand 40%）；`.on` 微染 + 边 brand 55% + 600 | `.vrow` 高 101.5 / radius 14 / **无边框** / p 8 / gap 12；hover bg surface-2；`.on` bg brand-soft（无边框、无 600） | 偏离 | 行的形态可保留（有缩略图）；**状态配方**按基准：hover 边 brand 40%（不再整块染色）、`.on` 边 brand 55% + `.t` 600 + 微染 |
| 9 | 台标 / 头像 | `.chan img` 高 40 / `img.wide` 60×30 / **无垫底框**；无头像位 | `.av` 28×28 圆 / `#fff` 字 / 12/700 / bg ink-2；`.a1–.a8` **8 个裸 hex**（含 `#7c3aed`、`#c026d3` = 紫/洋红） | 偏离（P0-2 红线） | 头像色板改「同色系派生」，见 §6 占位色归位表 |
| 10 | 分段 | 库列 `.view-row` 66×36 白底 radius 10 p 2 + `.vbtn` 30×30（选中 brand-soft+brand，圆角 `10 0 0 10`）；设置内 `.seg` **193×30** bg surface-2 p 2，按钮高 26-28，`.on` bg surface + color brand + shadow-card（实测 30 高，选中项 28） | `.seg` 62×30 ✓ bg surface-2 p 2 gap 2 radius 10；`.seg .btn` 26 高 12px；`.seg .btn-icon` 28；`.on` bg surface + brand + shadow-card | ✓ 基本一致 | 保持；`.seg > button`（契约类名） |
| 11 | 设置导航 | `.set-nav` 172 / item **32** 高 / 13/500 / `.on` **bg brand, 字 on-brand, 600** | `.sheet-tab` **34** 高 / 13/600（非选中也 600）/ `.on` bg **brand-soft** 字 brand | 偏离 | 高 32 / 字重 500（`.on` 600）/ `.on` 用品牌实底 |
| 12 | Toast | 见 §1.6（右下 20/20、40 高、13/400、圆角 10、`rgba(24,26,32,.94)`、z 90、180ms）。⚠ DESIGN.md §9「高 36 pill」与 CSS 不符，**以 CSS 为准** | 见 §1.6（底中 74、p 8 12、12/600、bg ink、按类型换底） | 偏离 | 位置改 `right:20; bottom:20`；13/400；保留 `.toast-act` 与 `.toast-autonext`，**不再按 ok/danger 改底色** |
| 13 | 空态 | 13/600 ink-2 lh 1.5 + 12 ink-3 lh 1.7 | `b` 15/700；`span` lh 1.6 | 偏离 | 字阶回 13/600；行高 1.7 |
| 14 | 抽屉头 | `.settings-head` 50 高（返回胶囊 + 18/700 标题） | `.c-head` 47 高 / 15/700 标题 | 偏离 | 统一 `.settings` 壳后由 `.settings-head` 接管 |
| 15 | 搜索框 | `.rail-search` 36 / radius 10 / bg bg / border line-strong / input 13 | `.search-pill` 34 / 999 / bg surface-2 / 13；`.pal-input` 28 / 15 | 偏离 | 移 rail；pal-input 保留（面板内） |
| 16 | 行内键 ↑ | `.kbd` 11 mono ink-3 lh 16 border 1px line-strong radius-**xs(本仓 4)** padding `0 4` | 同（app.css:157）；实测 23×18 radius 4 | ⚠ 越档圆角 | 圆角归 `4px` 保留（见 §6 越档归位表：小块必须 4 的，回写上游而不是删） |
| 17 | 右键菜单 | 无 | `.ctx-item` 30 高 radius **8（越档）**；hover bg surface-2 outline none | ⚠ | 圆角 10；`outline:none` 只在 `:focus-visible` 用视觉高亮替代（现已 bg surface-2，可接受） |
| 18 | 开关 | 基准设置用 `.seg` / 复选（无 iOS 开关） | `.switch` 40×24 pill bg line-strong，`i` 20×20 `#fff` 圆，`.on` bg brand `translateX(16px)` 150ms | — 增量 | 反向圆角用 pill 合规；`#fff` 允许（红线豁免 `#fff/#000`） |
| 19 | 进度条 | `.prog` 2px 圆角 0 | `.track` 4px pill + knob 12；`.po-progress .track` 5px | 偏离 | nowbar 4 → **2px**（按基准）；覆盖态 5 保留（播放器内可读性） |
| 20 | 骨架屏 | 基准无骨架（有 `#boot` 启动动画） | `.vrow-skel` + `.sk` shimmer 1.4s | — 增量 | 保留；shimmer 加 `prefers-reduced-motion` 降级（现状 tokens.css:231-233 已压 1ms ✓） |

**按钮位置（实测坐标，1280×800）**

| 按钮 | 小丑鱼 | NemoTube | 判定 |
|---|---|---|---|
| 设置入口 | 图标轨第 7 键 `#rb-settings` `[7,742,50,46]`（沉底） | `.vbtn` 轮转键 `[14,664,36,36]`；设置入口在 rail-head `.rail-add` `[321,14,28,28]`（右上） | ✗ 位置错 |
| 收藏切换 | `#nowFav` 28×28 在 `.now-main` 内（未播放隐藏） | `.fav` 30×30 在行尾 `[1226,113,30,30]`，hover/选中才显示 | ⚠ 各自合理（基准在画面/nowbar，NemoTube 在行） |
| 主操作 | 顶栏无 | 顶栏 `.btn-brand` `[1170,10,94,32]` | ✗ 应删（搬 rail-foot 或 stage-h） |
| 播放/暂停 | 覆盖态 `.po-play` 42 / `.playbar .ctl` 40 | nowbar `.main-play` 34（可点 44）+ 覆盖态 `.po-play` 42（可点 44） | ✓ 覆盖态一致 |

---

## 3. 设计令牌与皮肤系统

### 3.1 `tokens.css` 是否 = 小丑鱼 `theme.css` 全量

`tokens.css` 头注释自报 `blocks: 10 · vars: 67 · design: v1.2 · upstream_rev dirty:db6f65c`。与小丑鱼 token 区逐项对账：

| 类别 | 状态 | 证据 |
|---|---|---|
| 色板 28 个（bg/surface/surface-2/line/line-strong/ink/ink-2/ink-3/brand/on-brand/brand-soft/brand-from/brand-to/ok/danger/warn/ink-inv/on-danger/bg-deep/on-media/media-backdrop/danger-weak-*…） | ✓ **逐值一致** | tokens.css:4-32 vs theme.css:1-130；实测 12 组 getComputedStyle 值与基准 diff=0（§3.3） |
| 字阶 7 token（11/12/13/14/15/18/22）+ 间距 6 + 圆角 4 + 阴影 4 + z 9 + 动效 3 + 唯一曲线 + 字体 | ✓ 一致 | tokens.css:33-60；theme.css:95-235 |
| `--color-ok-soft / warn-soft / danger-soft` | ✓ 源码有（12%，color-mix） | tokens.css:61-63（⚠ **15:00 的 dist 里为空串**——预览过期，需 `npm run build` 后复验） |
| `--radius-card-in` | ✓ 源码有 | tokens.css:41（dist 里同样为空） |
| `--skin-art-bg` / `--skin-frame-*` / `--skin-frame-glow` / `--shell-wash-a/b` | ✗ **缺 6 组**（5 皮肤 × art/frame 全部） | theme.css:6440-6615 / 6703-6705 有；tokens.css 无 |
| 业务派生 `--chan-*`（8）/ `--epg-*` / `--grp-hd-bg` | ✗ 缺（不移植合理，NemoTube 无频道/EPG） | theme.css:948-1015 |
| 4 布局轴系数 `--tv-u` / `--tv-fs-*` / cinema 值 | ✗ 缺（NemoTube 无布局轴，合理） | theme.css:6768+ |
| 深色块覆盖完整性 | ✓ 8 个皮肤块全带深色；但 `html[data-theme='dark']` 缺 `--color-logo-bg`（由 tokens-ext 补） | tokens.css:77-200；tokens-ext.css:40-42 |

### 3.2 `tokens-ext.css`（原 `tokens-local.css` 已删，15:18 重排）

| 变量 | 值 | 性质 | 判定 / 归位建议 |
|---|---|---|---|
| `--font-rounded` / `--font-mono` | ui-rounded 栈 / ui-monospace 栈 | 补基准 DESIGN.md 有、theme.css 无 | ✓ 合理（基准品牌字标 "Nemo" 用 rounded） |
| `--topbar-h: 52px` / `--nowbar-h: 60px` | 52 / 60 | 基准有值无 token | ✓ 合理，建议上游回写 |
| `--focus-ring-w/-offset: 2px` | 2 / 2 | 同上 | ✓ |
| `--drawer-inset: 368px` | 368 | 纯本仓布局数 | ✓ 阶段 3 随抽屉壳改造重估 |
| `--z-overlay:6 / --z-drawer:7 / --z-error:8` | 6/7/8 | 基准 9 级无这三档 | ✗ 越档：设计对齐后 `.player-overlay` 在 stage 内可用 `--z-raised`/`--z-sticky`；`.drawer` 改 `.settings` 壳用 **60**（`--z-pip`）/100；`.error-panel` 用 `--z-sticky`。三条可删 |
| `--vrail-w: 64px` | 覆写上游 0px | 因为 NemoTube 恒双轨 | ✗ **应当删**：布局轴对齐时把 64 挪到 `@media (min-width:961px)` 并在 ≤960 归 0（基准实测 960 下 vrail=0） |
| `--color-danger: #c5221f` | 浅色覆写 | 对比度 | ✓ **保留**（实测 #d93025 on bg = **4.38 ✗**；#c5221f on bg = **5.32 ✓**，on surface 5.80 ✓）→ 已复核，回归上游会掉线，建议回写上游 default 浅色 |
| `--radius-xs: 4px` / `--radius-sm: 8px` | 4 / 8 | 越档（基准 4 档 10/14/16/999） | ✗ 归位方案见 §6「越档圆角归位表」，归位后删两行 |
| `html[data-theme='dark'] --color-logo-bg: #1f2530` | 深色台标底 | 基准 dark 未覆写（继承 #101216） | ⚠ 偏离基准：基准 dark 实测 `--color-logo-bg` = `#101216`（未变）。**按基准删掉**；若 dark 下 36×36 徽章发黑难辨，改为用 `--color-surface-2` 作底 + 1px line 边（不改基准 token） |

### 3.3 5 皮肤 × light/dark 是否真生效（逐个 `data-skin × data-theme` 实测）

10/10 全部生效，且与基准**逐值一致**（下表为 `getComputedStyle(html).getPropertyValue` 实测；小丑鱼值同法取得）：

| 组合 | bg | surface | ink | brand | on-brand | brand-soft | 与基准 |
|---|---|---|---|---|---|---|---|
| light/default | `#f5f5f7` | `#ffffff` | `#1d1d1f` | `#b8400a` | `#fff` | `rgba(232,89,12,.09)` | 同 |
| light/graphite | `#E4E9F1` | `#FFFFFF` | `#0E1218` | `#3F5B86` | `#FFFFFF` | `rgba(63,91,134,.1)` | 同 |
| light/paper | `#FAF3E4` | `#FFFDF8` | `#1B170F` | `#9A3412` | `#FFFFFF` | `rgba(154,52,18,.1)` | 同 |
| light/celadon | `#f5f5f7` | `#ffffff` | `#1d1d1f` | `#0d786f` | `#fff` | `#0d786f17` | 同（色相皮肤只换品牌四件套 ✓） |
| light/indigo | `#f5f5f7` | `#ffffff` | `#1d1d1f` | `#3b4fd8` | `#fff` | `#3b4fd817` | 同 |
| dark/default | `#0e1014` | `#171b22` | `#e9ecf0` | `#ff7a54` | `#0e1014` | `rgba(255,122,84,.15)` | 同 |
| dark/graphite | `#1A1D22` | `#242830` | `#F0F3F7` | `#93B4E0` | `#1A1D22` | `rgba(147,180,224,.15)` | 同 |
| dark/paper | `#221A0D` | `#2B2114` | `#F5EFE2` | `#E8834A` | `#221A0D` | `rgba(232,131,74,.15)` | 同 |
| dark/celadon | `#0e1014` | `#171b22` | `#e9ecf0` | `#37d6c6` | `#04211e` | `#37d6c626` | 同 |
| dark/indigo | `#0e1014` | `#171b22` | `#e9ecf0` | `#7f96ff` | `#0b1130` | `#7f96ff26` | 同 |

**深色块覆盖完整性**：10 组里 9 组完全覆盖；`dark/default` 的 `--color-logo-bg` 被 tokens-ext 改成 `#1f2530`（基准 `#101216`）→ 唯一偏离。`--skin-art-bg`（5 皮肤 × 2 明暗 = 10 条底纹，含 paper 的 SVG 纸纹、celadon 的波纹、graphite 的斜纹）**全部缺失** → 皮肤切换现在只换颜色，不换「材质」；这是 §6 P0-6。

### 3.4 明暗「跟随系统」

✓ **已实现且实测生效**：`store.tsx:1049-1067` 写 `root.dataset.themeMode/theme/skin` + `root.style.colorScheme`；无存档时 `defaultShell()` = `{skin:'default', theme:'system', layout:'native'}`（state.ts:30-43, 55）。实测 `color_scheme=dark` 首开 → `dataset.theme=dark`、`body.backgroundColor=rgb(14,16,20)`、`colorScheme=dark`；`color_scheme=light` → 反之。与基准「三态 浅色/深色/跟随系统」一致。

### 3.5 四布局轴（classic / focus / cinema / tv）

| | 小丑鱼 | NemoTube |
|---|---|---|
| DOM | `html[data-layout=classic|focus|cinema|tv]`（实测 classic） | **`data-layout` 根本不存在**（`document.documentElement.dataset.layout === undefined`；`grep -rn "dataset.layout\|data-layout"` 0 命中；`state.ts:55` 的 `layout:'native'` 是死字段） |
| 设置里的切换 | `#setLayout .seg` 四按钮「原生 / 深色 / 影院 / TV」（实测在设置→外观） | 无 |
| 结论 | 0/4 | 阶段 2 再做（架构已排期）；本轮只锁 classic |

### 3.6 刻度合规率（脚本扫 `app.css` / `panels.css` / `panels2.css`）

| 维度 | 声明数 | 合规 | 违规明细 | 合规率 |
|---|---:|---:|---|---:|
| 字号 | 130 | 128 | 2：`.94em`（.av? 头像）、`28px`（`.device-code`） | **98.5%** |
| 圆角 | 全部 | 全部 | 4 档 token 之外**只有 15 处 `50%`**（圆形，合法）；但 `var(--radius-xs\|sm)` 消费 **20 处**= 越档 | 圆角值 100% / 档位 86% |
| 过渡时长 | 22 条 `transition` | 22 | 0（全部 `var(--dur-fast)`，25 处；`--dur-base/slow` 0 处消费 —— 只有一档在用） | 100%（但**只用了 1/3 档**） |
| 循环动画 | 16 条 `animation` | 16 | 11 条走 token；5 条为无限循环（`spin .9s/.8s`、`eqb .9s`、`shimmer 1.4s`、`indet 1.15s`）—— 循环时长不受 120/150/180 约束，**合法** | 100% |
| z-index | 19 条 | 16 | 3 条字面量 `1`（`z-index:1` 3 处）、`2`（2 处）未走 `--z-*` | 84% |
| 间距（2px 网格） | — | — | `--sp-*` 消费偏少，大量 `padding:8px 12px` 等字面量但都落 2px/4px 网格上 | 网格 100% |
| 颜色 | 3 文件 | — | **43 处 hex 字面量**（app.css 40 / panels.css 2 / panels2.css 1）：`#fff`×9、`#000`×1（红线豁免）、**33 处占位色**（`.g1–.g8` 24 + `.a1–.a8` 8 + `#ffd166` 收藏金 1） | 占位色归位后 → 豁免外 0 |
| **阴影 + 边框叠加（幽灵卡片）** | — | — | 3 处：`.drawer`（border-left 1px + shadow-overlay）、`.sheet`（border 1px + shadow-overlay）、`.palette`（border 1px + shadow-overlay） | 禁物 #9 |

---

## 4. 图标对照

> **状态更新（重要）**：我 14:40 的基线是「`Icon.tsx` 自建 42 枚，仅 `grid`/`pause` 与基准同路径」。**15:19–15:21 架构已落 `tools/design/sync-icons.mjs`**：生成 `components/icon-paths.gen.ts`（`source: KaiTai-Live/web/js/00-core.js` · `count: 40` · `sha256: 617cc221f6118432`），`Icon.tsx` 改为「生成物 40 枚 + `LOCAL_ICONS` 24 枚 + `ALIASES` 2 条（`alert→warn`、`settings→gear`）」。**该方案与我 §4 的结论一致（把基准 40 枚整体搬过来，独有图标留在本地），我复核后无异议**；以下按 15:21 后的现状重写，旧基线保留作「为什么必须换」的证据。

### 4.1 现状（复核 15:21 源码）

| 项 | 实测/源 | 判定 |
|---|---|---|
| 基准造型 | 24 网格 / `stroke-width 1.8` / round / `fill none` / `currentColor` / `aria-hidden` / `focusable=false`（`00-core.js:35-137`，40 枚） | — |
| NemoTube 容器属性 | `viewBox 0 0 24 24` / `strokeWidth 1.8` / `strokeLinecap\|Linejoin round` / `fill="none"` / `aria-hidden` / `focusable=false`；默认 `size=20`；新增 `title` → `aria-hidden=false + role=img + <title>`（与基准 `icon(name,size,title)` 同形） | ✓ 一致 |
| 上游 40 枚 | 全量在 `icon-paths.gen.ts`，逐字来自 `ICON_PATHS`（`menu…info`，含 `play/pause/stop/starFill` 的实心例外） | ✓ **已同源** |
| 同名 16 枚（check/clock/close/fullscreen/grid/heart/info/link/list/moon/pause/play/refresh/search/star/sun） | 改用生成物几何（`Icon.tsx:129` 注释明写「按基准优先直接用生成物图形」）→ 原「13 枚几何不同」**全部解决** | ✓ 已修 |
| 本地 24 枚（`LOCAL_ICONS`） | tube, live, palette, contrast, plus, more, arrowLeft, chevronRight, chevronDown, copy, dot, inbox, playOutline, skip, skipIntro, volume, volumeX, shrink, comment, thumbsUp, bookmark, user, logout, film —— **与上游 40 枚无重名**（脚本核对 `set(local) ∩ set(gen) = ∅`） | ✓ 无冲突 |
| 别名 2 条 | `alert = warn`、`settings = gear`（一版过渡，阶段 3 清空） | ✓ 合理 |
| 禁用项 | emoji 当图标 **0**；字符字形当图标 **0**（`device-code` 28px 等宽数字是验证码内容；`sheet-ver` mono 字符串是内容）；`LOCAL_ICONS` 里 `dot` 是实心圆 `r=4`（作圆点合理） | ✓ |

### 4.2 还开着的 3 条（P2 级，不影响本轮 P0）

| # | 问题 | 证据 | 处置 |
|---:|---|---|---|
| 1 | **语义重复**：`chevronDown`（本地）与上游 `chevD` 是同一图形；`chevronRight`/`arrowLeft` 与上游 `collapse`/`expand` 语义邻近 | 上游 `chevD: M6.75 9.75 12 15l5.25-5.25`；本地 `chevronDown: M6 9.5l6 6 6-6` | `chevronDown` 加别名 → `chevD` 并删本地；`chevronRight`/`arrowLeft` 保留（是方向箭头不是折叠/展开语义） |
| 2 | **同语义两族**：`playOutline`（描边三角，本地）与上游 `play`（实心三角，基准 2026-12-12 定稿「传输键必须实心」）并存 | 上游 `play` = `M8.4 5.4 19 12 8.4 18.6z` + fill 1.4；本地 `playOutline` = `M8.6 5.6v12.8l10.4-6.4z` 描边 | `playOutline` 只许用于「行内/列表入口」；**传输键位置一律 `play`**（`Nowbar .main-play`、`PlayerOverlay .po-play` 现在用的就是 `pause/play`，符合 ✓） |
| 3 | **实心件混入 1.8 描边族**：`palette` 内 3 个 `circle r1.05 fill=currentColor stroke=none`、`contrast` 是半圆实心 `fill=currentColor`；基准实心例外只有 `play/pause/stop/starFill/ai 小星` | `Icon.tsx:32-48` | `palette` 三圆改描边（删 `fill`/`stroke="none"`）；`contrast` 改纯描边圆 + 半弧（不填），或直接用上游 `sun`/`moon` 组合——本仓 `contrast` 只作「外观」入口，可用 `sun`/`moon` 取代 |

### 4.3 图标尺寸（仍未收）

`grep "size={N}"` 实测 **12 档**：`10`×1、`12`×14、`14`×25、`15`×1、`16`×21、`18`×9、`20`×4、`22`×3、`24`×1、`28`×3、`30`×1、`40`×2。

- 基准只有 3 档：**16（行内）/ 20（轨内）/ 24（独立）**，特殊件（`.rb-ico` 20、设置键 16、`.ctl` 内 13-14）按组件定。
- 目标：正文行内 16（替 14/15/12）；轨内 20；独立 24；**`28/30/40` 只允许出现在头像/空态插图**（`.av` 是文字不用 svg；`.empty` 图标 24）。收敛后 12 档 → 4 档（16/20/24 + 组件内置 14）。
- 验收：`grep -rho "size={[0-9]*}" | sort -u` 只剩 `{16},{20},{24}`。

### 4.4 改前基线（14:40 实测，留作对照）

42 枚自建图标里与基准**完全同路径**的只有 `grid`、`pause`；15 个同名键中 13 个几何不同（`play` 是描边三角而非实心、`list` 用 `h.01` 画点成毛刺、`heart`/`moon`/`refresh`/`search`/`star`/`sun`/`close`/`check`/`clock`/`fullscreen`/`link` 均自绘）；缺基准 24 枚（`menu/stop/mic/cam/screen/monitor/collapse/expand/cast/retry/sparkle/pin/history/calGrid/chevD/panel/gear/bot/ai/bell/starFill/users/lock/warn`）；NemoTube 独有 27 枚。**这组数字是 15:21 前的事实，现已由 `sync-icons.mjs` 解决。**

## 5. 文案与品牌对照

| 项 | 小丑鱼（实测文本） | NemoTube（实测文本） | 判定 |
|---|---|---|---|
| 文档标题 | `小丑鱼 · 网络电视` | `NemoTube` | 偏离（基准带「· 品类」） |
| 品牌字标 | 在 **rail-head**：`.rht-cn`「小丑鱼」**14/600** + `.rht-dot`「·」+ `.rht-en`「Nemo」**15/700 / 颜色 brand / 字体 `--font-rounded`** + `.rht-ver`「v2.1.4」胶囊（11/600、padding 1px 7px、radius 999、bg surface-2、border 1px line、字 ink-3）。实测整块 `[76,53,94,37]` | **无字标**：`.rail-title` 15/700「视频」（视图名）+ `.rail-sub` 11/600「7 源 · 5 有更新」 | ✗ **品牌识别 0**：遮住 logo 读不出这是谁家的产品 |
| 顶栏主文案 | 当前频道名（「未播放」/「CCTV1综合」）14/600 + 24 圆台标 | 视图名「视频」15/700 + 「7 源 · 5 有更新」12 | ✗ 语义应换 |
| 关于 / 版本 | `.rht-ver` 胶囊；`sheet-ver` 类同物基准是「关于」页里 | `.sheet-ver`「contract r2 · v1.0.0」mono 11 ink-3 ✓ 形式一致 | ✓ |
| 空态 | 「选一个频道开始 / 左侧挑选频道 · 视频流由本机直连源站」+ 4 组键位提示（`1 2 3` 数字跳台、`↑ ↓` 换台、`E` 节目单、`R` 重试） | 「还没有订阅任何频道」类 + `.empty-steps` 三步清单 + `yt-dlp 2026.08.19` 版本号 | ⚠ 基准**没有列表空态**（空态在画面区）；NemoTube 保留列表空态，但**内部词要清**：`yt-dlp 2026.08.19`、`直连`（基准也写「直连源站」所以「直连」OK）、`contract r2` |
| 错误用语 | 基准错误面板：标题 18/700 + `.err-code` 码 + 一句人话 + 重试 | NemoTube `.err-*` 同构 ✓；`.err-code` 有 yt-dlp 原始报错（`.err-detail` 折叠） ✓ | ✓ |
| 术语扫描 | 基准界面无「令牌/同步中/403」 | NemoTube 界面出现：`yt-dlp 2026.08.19`（版本号，可接受）、`contract r2`（**内部术语，要改**：改「协议版本」或删）、`直连`（基准也这么写，保留）、`轨道/域`（`.domain` aria）→ 改「视频/直播/订阅」可读名 | ⚠ 2 处要改 |
| 按钮用语 | 「返回播放」「全部更新」「收藏」「节目单」 | 「播放链接」→ 删按钮；「全部更新」✓；「只看未读」✓ | ⚠ |
| 提示语 | `.settings-view-hint`「点齿轮或按 ⌘, 进来，Esc 回播放 · 改动即时生效并保存」12 ink-3 | 无对应物 | 补（设置视图头右侧） |
| 键盘提示 | `.kbd-help` 4 组键位行 | `.kbd` + `.pal-foot` 提示 ✓ | ✓ |

---

## 6. 对齐规格（前端可直接照做）

> 每条：**改哪 → 改成什么 → 验收断言**。坐标/值为 1280×800 实测基准。优先级：P0 结构性/一眼可见 → P1 组件状态/细节 → P2 打磨。

### P0（9 条）

**P0-1｜左双轨底色 → shell-wash（3 个选择器）**

- 改 `tokens.css`（回写上游）/ 新增 `tokens-ext.css` 段：

```css
:root { --shell-wash-a: var(--color-brand); --shell-wash-b: var(--color-brand-to); }
.topbar { background: linear-gradient(100deg, color-mix(in srgb, var(--shell-wash-a) 8%, var(--color-surface)) 0%, var(--color-surface) 42%, color-mix(in srgb, var(--shell-wash-b) 6%, var(--color-surface)) 100%); border-bottom: 0; }
.rail, .rb-railbar { background: linear-gradient(180deg, color-mix(in srgb, var(--shell-wash-a) 7%, var(--color-surface)) 0%, var(--color-surface) 44%, color-mix(in srgb, var(--shell-wash-b) 6%, var(--color-surface)) 100%); }
body { background: linear-gradient(135deg, color-mix(in srgb, var(--shell-wash-a) 7%, var(--color-bg)) 0%, var(--color-bg) 46%, color-mix(in srgb, var(--shell-wash-b) 5%, var(--color-bg)) 100%); }
.main { background: transparent; }
```
- 删 `app.css:20 / :52` 的 `background: var(--color-sidebar)`；`border-right` 改 `transparent`（见 P0-2）。
- 验收：`getComputedStyle(.rail).backgroundImage` 含 `linear-gradient`；`.rail` 不再出现 `rgb(238, 239, 242)`；`.rail-item.on`（brand 字）对比度 ≥ 4.5（脚本：`brand on brand-soft` 叠 `.rail` 背景采样 ≥ 4.53）。
- 收益：选中态对比度 4.38 → ≥4.53（见 §0）。

**P0-2｜图标轨重做（`.vrail` → `.rb-railbar` 语义）**

- 改 `Vrail.tsx` + `app.css:33-49`：
  - 删 `.vrail .mark`（品牌字标搬到 rail-head，见 P0-3）；删底部 2 个 `.vbtn`（快切键）。
  - `.domain` → `.rb`：`width:50px; height:46px; border-radius:10px; gap:2px`；**删掉 span 文字**（`display:none` 或干脆不渲染）；图标 `size=20`；图标键 `.rb` 共 7 个：视频/直播/订阅 + 分隔 + 历史/收藏(heart) + 设置（`margin-top:auto`，icon 16 stroke 2.25）。
  - 容器：`position:fixed; left:0; top:0; bottom:0; width:64px; z-index:12; padding-top:max(12px, calc(38.1966vh - 158px)); gap:2px`（mac 态 `max(58px, …)`）。
  - 分隔：`<div class="rb-div">` `26×1` bg `var(--color-line)`，2 条。
  - 选中：`.rb.on{background:var(--color-brand-soft);color:var(--color-brand)}` + `::before{content:"";position:absolute;left:-7px;top:12px;bottom:12px;width:3px;border-radius:0 999px 999px 0;background:var(--color-brand)}`。
  - 右缘：`.rb-railbar::after{content:"";position:absolute;top:14px;right:-1px;bottom:14px;width:1px;background:linear-gradient(180deg, transparent, var(--color-line-strong) 24%, var(--color-line-strong) 76%, transparent)}`（theme.css:6288-6296，容器 `border-right-color:transparent`）。
  - `@media (max-width:960px){ .rb-railbar{display:none} }`（同时 `--vrail-w:0px`，删 tokens-ext 的 64 覆写，改 `@media (min-width:961px){:root{--vrail-w:64px}}`）。
- 验收：`.rb` 无子文本节点、尺寸 50×46；`.rb.on::before` 3×22 `left:-7px`；960 下 `.rb-railbar` 宽 0、`.rail` `x=0 w=236`。

**P0-3｜顶栏回归「只有面包屑」+ 搜索下沉 rail**

- `Topbar.tsx`：删 `<input class="search-pill">`、删「播放链接」`.btn-brand`、删 `.topbar-meta`；标题改 `<span class="tb-chan">` **14/600** 前置 24×24 圆形台标 `.tb-logo`（`border-radius:999px; box-shadow:0 0 0 2px color-mix(in srgb, var(--color-brand) 26%, transparent)`，内部 `currentColor` 品牌）。
- `app.css:87-97`：`padding: 0 18px; gap:16px; border-bottom:0`（P0-1 已删边框）。
- `Rail.tsx`：`<div class="rail-search-row"><div class="rail-search">` 高 36 / radius 10 / bg `var(--color-bg)` / border 1px `var(--color-line-strong)` / padding `0 10` / gap 8，输入 13px；`:focus-within{border-color:var(--color-brand);background:var(--color-surface-2)}`。位置：rail-head 之下，`y=102`。
- 验收：`.topbar` 可见控件数 = 0（除面包屑）；`.rail-search` 实测 275×36 `borderRadius 10px`；`y=102`。

**P0-4｜设置改「内容区视图」**

- 结构：`<div id="settingsScrim" class="settings-scrim"><div class="settings settings-tabbed"> … </div></div>`；打开时 `document.body.classList.add('settings-view')`。
- CSS（照 theme.css:5438-5487）：
```css
body.settings-view .settings-scrim{position:static;background:var(--color-bg);display:block;z-index:60;}
body.settings-view .settings-tabbed{width:100%;height:100%;border-radius:0;box-shadow:none;border:0;display:flex;flex-direction:column;overflow:hidden;}
.set-nav{width:172px;flex:0 0 172px;padding:6px 8px 12px;display:flex;flex-direction:column;gap:2px;border-right:1px solid var(--color-line);}
.set-nav>button{height:32px;padding:0 10px;border-radius:var(--radius-btn);font-size:13px;font-weight:500;}
.set-nav>button.on{background:var(--color-brand);color:var(--color-on-brand);font-weight:600;}
.settings-head{height:50px;display:flex;align-items:center;gap:12px;padding:0 20px;}
.settings-back{height:32px;border-radius:var(--radius-pill);} /* 返回播放 */
.set-search input{width:360px;height:32px;border-radius:var(--radius-pill);background:var(--color-surface-2);border:1px solid var(--color-line-strong);font-size:12px;padding:0 30px 0 32px;}
.settings-section{background:var(--color-surface);border:1px solid var(--color-line-strong);border-radius:var(--radius-card);}
.row{padding:14px 16px;gap:16px;}
.section-label{font-size:11px;font-weight:600;letter-spacing:.06em;text-transform:uppercase;color:var(--color-ink-3);padding:10px 16px 2px;}
```
- 删 `.sheet` 的 `min(840px,100%) / min(620px,100%) / radius 16 / shadow-overlay`；`.sheet-close` 改为 head 右端的返回键。
- 验收：打开设置后 `#settingsScrim` rect === `[364,52,916,748]`、`borderRadius 0px`、`boxShadow none`、`zIndex 60`；`.set-nav` width 172、`.set-nav>button` height 32、`.on` computed `backgroundColor === rgb(184,64,10)`；`.settings-head` height 50；`.set-search input` 360×32 radius 999。

**P0-5｜舞台 12px 内缩 + 画框**

- `app.css:98-100` 加 `@media (min-width:961px){ .stage{padding:12px 12px 0} .nowbar{margin:0 12px} .stage-h{left:12px} }`（或给 `.main` 加内缩容器）。
- `#screen` 层（NemoTube 的 `.player-overlay` 是 stage 全覆盖，基准的 `#screen` 是 stage 内缩后的一块）：至少给 `.player-overlay` 加 `border-radius: 0` 保持，并给 `.po-screen`（已在播放器内）加 `box-shadow: var(--shadow-player), 0 0 16px var(--skin-frame-glow)`，`--skin-frame-glow: color-mix(in srgb, var(--color-brand) 36%, transparent)`。
- 验收：`.nowbar` width 892（1280）/ 724（960 不内缩）；`.stage` `padding: 12px 12px 0`；`.po-screen` `boxShadow` 含 `16px`。

**P0-6｜皮肤底纹（5 × 2 = 10 条）回写**

- 把 theme.css:6440-6615 的 `--skin-art-bg` 10 条 + `--skin-frame-color` 等抄进 tokens（生成器补一个 block）；NemoTube 用到的地方：`body`（或 `.main::before`）铺 `--skin-art-bg` 的低透明度版本 + 舞台内 12px 卡片条。
- 验收：切 5 皮肤 × 2 明暗，`getComputedStyle(document.documentElement).getPropertyValue('--skin-art-bg')` 非空且随皮肤变；default/graphite/celadon/indigo 为 `linear-gradient`/`radial-gradient`，paper 含 `data:image/svg+xml`。

**P0-7｜scrim 家族收成 1 种 + 面板统一 `.settings-scrim > .settings`**

- `.scrim` / `.palette-scrim` / `.menu-scrim` → 全部 `background: rgba(20,22,28,.32); backdrop-filter: none`，删 blur(3px)。
- `.drawer`（评论）改壳：`position: fixed; inset:0` 的 scrim + 居右 520 宽 `.settings`？——**不建议**：评论是「贴着舞台右侧的侧栏」，基准没有；按契约「带面板一律 `.settings-scrim > .settings`」但**保留右侧停靠**，只统一外观：`width:min(520px,94%); background:var(--color-bg); border-radius:16px; box-shadow:var(--shadow-overlay); border:0`，dark 下 `background:var(--color-surface); border:1px solid var(--color-line)`；删 `border-left`+阴影叠加。
- 验收：`.drawer` `borderLeftWidth === 0px`、`borderRadius 16px`、bg `rgb(245,245,247)`（浅）/`rgb(23,27,34)`（深）；`.scrim` `backdropFilter === 'none'`。

**P0-8｜选中态收成 1 套**

- 统一配方：底 `var(--color-brand-soft)` + 字 `var(--color-brand)`（+ 需要时左 3px 光条，只有图标轨用）。
- 改：`.rail-item.on{background:var(--color-brand-soft)}`（现 surface）；`.domain.on` 随 P0-2 改；`.seg .btn.on` 保留 `bg surface + brand + shadow-card`（基准设置内 seg 就是这个，属**例外**，写进 DESIGN.md）；`.btn.on/.chip.on` 已对 ✓；`.vrow.on` ✓。
- 验收：`grep -c "surface);color:var(--color-brand)"` 仅 1 处（`.seg` 例外）；`.rail-item.on` 对比度 ≥4.5。

**P0-9｜Toast 归位到右下**

- `panels.css` `.toast-stack{left:auto;right:20px;bottom:20px;transform:none;align-items:flex-end;}`；`.toast{padding:10px 14px;font-size:13px;font-weight:400;border-radius:10px;background:rgba(24,26,32,.94);color:#fff;}`；删 `.toast-ok/.toast-error` 换底（保留 `.toast-act` 与 `.toast-autonext`）。
- 验收：`.toast` rect 右缘 = 窗口宽 −20、下缘 = 窗口高 −20、高 40、`fontWeight 400`、`fontSize 13px`。
- **z 层级（15:36 定稿）**：`.toast-stack` 回 `z-index:90`（基准值，theme.css:3217），基准三层序 = 设置视图 scrim `60`（theme.css:5445-5455）＜ toast `90` ＜ 弹窗 scrim `100`（theme.css:1606-1610）；NemoTube 设置视图 `panels2.css:161` 已是 60 → 设置内 toast 照常可见。登记为唯一 z 字面量例外。**补偿**：评论抽屉（scrim 100 + 右侧 520 面板盖住右下 20/20）内 `CommentDrawer.tsx:181`「已复制评论文字」改 `.c-copy` 就地反馈（按钮文案 + `aria-label` 切「已复制」≈1.5s 还原，不弹 toast）；弹窗内校验走 `.form-err` 行内（`AddSourceDialog.tsx:92` 先例）。
- 冒烟断言（给 §8）：① `.c-copy` 点击后 100ms 内按钮含「已复制」/`aria-label` 切换，≈1.5s 还原，期间 `.toast` 节点数 0，焦点仍在 `.c-copy`；② `body.settings-view` 下触发一条 toast（如切皮肤）→ `elementFromPoint(toast 中心)` 命中 `.toast`（证明 90 > 60 未被视图盖）；③ 打开抽屉后 toast 不在抽屉面板上可见（预期，不是 bug）。

### P1（组件状态 / 细节，12 条）

| # | 改哪 | 改成什么 | 验收断言 |
|---:|---|---|---|
| P1-1 | `.btn`（app.css:109-115） | 描边式：`bg surface; border:1px solid var(--color-line-strong); font-size:12px; font-weight:600; box-shadow:var(--shadow-card);` hover `border-color:var(--color-brand);color:var(--color-brand)`；删 `:active scale(.98)`；`:disabled{opacity:.4}` | computed `borderTopWidth 1px`、`fontSize 12px`、`:active` transform none |
| P1-2 | `.btn-brand` → `.btn.ok` | 改名 + 删 `filter:brightness(1.07)` | hover 前后 `filter === 'none'` |
| P1-3 | `.btn-danger` → `.btn.danger` | 描边危险色；确认删除模态里才给实底 | — |
| P1-4 | 图标键四档 | `.rail-add` 28→32、`.c-close` 28→32、`.sheet-close` 32 ✓、`.rail-more` 24 保留（圆角 10） | 全部 32×32（除 rail-more 24） |
| P1-5 | `.input`（panels.css:80-83） | 删 `box-shadow 0 0 0 3px brand-soft`；bg → `var(--color-surface)` | `:focus` `boxShadow === 'none'`、`borderColor === rgb(184,64,10)` |
| P1-6 | `.chip-ok/warn/danger`（app.css:134-136） | 底改 `var(--color-ok-soft)`（12%）/ `var(--color-warn-soft)`（12%）/ `var(--color-danger-soft)`；–danger 现 6% → 用 soft（12%）后 **需复算**：`#c5221f` on 12% danger over surface ≈ 4.77 ✓，**但仅当父底是 `--color-surface`**；叠 `--color-bg` = **4.40 ✗**、叠 `--color-surface-2` = **4.22 ✗** → 淡底徽标放在 bg / surface-2 上时改「自带 `--color-surface` 实底 + danger 字」（5.80 ✓），详见文末「回归确认」矩阵；`.c-heart`（panels2.css:92-94，12% danger）同理，若 `.settings.drawer` 浅色底改 `--color-bg` 会掉到 4.40 → 改 surface 实底（六组 ≥4.88 ✓） | computed `backgroundColor` 为 `color-mix(...)` 含 `var(--color-*-soft)` |
| P1-7 | `.vrow` 状态（app.css:203-208） | hover `border-color: color-mix(in srgb, var(--color-brand) 40%, var(--color-line))` 且 `background: transparent`；`.on` `border-color: color-mix(in srgb, var(--color-brand) 55%, var(--color-line)); background: color-mix(in srgb, var(--color-brand) 8%, var(--color-surface));` + `.t{font-weight:600}` | hover bg 仍透明、边框为 brand 混色；`.on` 字重 600 |
| P1-8 | `.nowbar`（app.css:287-313） | `padding:0 20px; gap:16px; border-top:0; background:transparent;` `.now-main{flex:0 1 auto;min-width:0;padding:0}` 删缩略图 hover 底；`.nowbar .track{height:2px}` | `.nowbar` `borderTopWidth 0`、`gap 16px`；`.now-main` width ≤ 240 且不 flex-grow；`.track` 高 2 |
| P1-9 | 空态字阶（app.css:267-268） | `b` 15/700 → **13/600 lh1.5**；`span` lh 1.6 → **1.7** | computed fontSize 13px / fontWeight 600 / lineHeight 1.7 |
| P1-10 | 设置导航（panels2.css:147-151） | 随 P0-4 改：34→32、600→500（`.on` 600）、`.on` bg brand-soft → **brand** | — |
| P1-11 | 顶栏/轨内边距 | topbar `0 16` → `0 18`、gap 12→16；rail-head `14 14 8 16` → 基准 `[76,52,275,38]` 的等价（`height:38;padding:0;gap:4`，右端 iconbtn 36） | `.topbar` padding `0px 18px`、gap `16px`；`.rail-head` height 38 |
| P1-12 | 分组头 `.rail-grp`（app.css:75） | 11/700 → **12/700 ink-2** + 3×10 品牌竖条（`.grp-bar`）；padding `12px 8px 4px` 保留 | fontSize 12px、color `rgb(82,82,90)` |

### P2（打磨，5 条）

| # | 项 | 做法 |
|---:|---|---|
| P2-1 | 字号 3 档收紧 | 13px 用 71 处 → 只留正文/元信息；`size` 只传 16/20/24（删 12/13/14/18） |
| P2-2 | 时长用满 3 档 | `--dur-fast` 25 处一档独大：hover 120、状态确认 150、进场 180（toast/drawer 已 180 ✓） |
| P2-3 | z 字面量 | 实测（15:35）全仓 `z-index:[0-9]` 只剩 **1 处**：`app.css:237` `.card-fav` = `2` → `var(--z-raised)`（回归已验）。另有 3 处 token 但错档/值须核对：`panels2.css:8` `.settings-scrim` = `100` → `var(--z-scrim)`（同值）；`panels2.css:161` `body.settings-view .settings-scrim` = `60` → `var(--z-pip)`（同值）；**`panels.css:114` `.toast-stack` = `var(--z-toast)`(=940) → 应回 `90`**（基准 `.toast` = `z-index:90`，theme.css:3217；基准层级是「设置视图 60（`body.settings-view #settingsScrim`，theme.css:5445-5455）＜ toast 90 ＜ 弹窗 `.settings-scrim` 100（theme.css:1606-1610）」——NemoTube 现在 940 会翻到弹窗遮罩之上，与基准相反）。回 90 后登记为唯一「与基准同值的 z 字面量例外」，阶段 3 增 `--z-toast-bar:90` 回写上游。⚠ 回 90 的连带：评论抽屉（`.settings.drawer`，scrim 100，右侧 520 不透明面板）打开时 toast 落在面板之下 → `CommentDrawer.tsx:181`「已复制评论文字」改 `.c-copy` 就地反馈（按钮态「已复制」）；设置视图（scrim 60）内 toast 全部可见 ✓；弹窗内校验 toast 会被 32% 遮罩压暗（基准同构），建议重命名等走 `.form-err` 行内（`.form-err` 已有，AddSourceDialog.tsx:92 先例）。`panels.css:30/36` 已换 `var(--z-raised)` ✓；`.sheet-close` 的 `--z-sticky` 裁决留档（该节点 15:28 已并入 `.settings-head`） |
| P2-4 | 幽灵卡片 | `.sheet/.palette/.drawer` border+shadow 二者留其一（见 P0-7）；`.skin-card` hover `translateY(-1px)` 基准无位移 → 删位移只换边色 |
| P2-5 | `--color-logo-bg` dark | 删 tokens-ext 覆写，按基准 `#101216`；徽章改为 `bg surface-2 + 1px line` 以保可见 |

### 回归确认（2026-12-22 晚，architect 提两问）

**① `z-index:2` 两处 → `--z-raised`(=1) 是否安全：安全，一处无条件、一处建议用 `--z-sticky`。**

| 位置 | 判定 | 依据（实测/源码） |
|---|---|---|
| `app.css:237` `.vcard .fav.card-fav` | ✅ 改 `var(--z-raised)` 不改堆叠结果 | `.thumb{…isolation:isolate}`（app.css:180）自建堆叠上下文；同层 z=1 的 `.glyph` / `.thumb-state` / `.tag` / `.dur` 全在 DOM 里排在 `.card-fav` 之前（VideoCard.tsx:36 开 `.thumb`，`fav card-fav` 按钮 71-78 行是最后一个子节点）→ 同级 z 下 DOM 后者胜，收藏键仍在最上、仍可点；`.thumb::after` 是 z:auto 的定位伪元素，画在 z=1 之下 |
| `panels2.css:156` `.sheet-close` | ⚠️ 改 `--z-raised` 当前也不变，但**裁决取 `--z-sticky`(5)**（architect 已落契约） | `.sheet-main` 无 z-index 不成上下文，兄弟 `.sheet-scroll` 是 static（overflow:auto 不建上下文）→ z=1 仍压过滚动内容。但 `.sheet-close` 在 DOM 里是**第一个**子节点（SettingsSheet.tsx:68，滚动区 71），将来给 `.settings-head`/行加任何 `position:sticky; z-index≥1` 就会被反超。语义上它是「钉在面板上的关闭键」，取 `--z-sticky` 与语义一致且不改基准。**现状（15:28）**：SettingsSheet 已改 `.settings-head` 结构（SettingsSheet.tsx:73-74，关闭键 `.settings-back` 在 head 内），`.sheet-close` 节点不复存在 → 该行裁决仅留档，无需落地 |

**② D-2 `#c5221f` 保留：同意保留，不需回归 `#d93025`；但「12% 淡底」有一条底色约束要写进契约。**

实测（WCAG 相对亮度，`--color-*-soft` = 12% `color-mix` 叠在父底上后与同色文字比）：

| 主题 | 字色 | 平底 surface / bg | 12% / **surface** | 12% / **bg** | 12% / **surface-2** |
|---|---|---|---|---|---|
| default·graphite·paper·celadon·indigo 浅色 | danger | 5.80–6.50 / 5.32–5.45 | **4.77–5.33 ✓**（paper 4.93） | 4.40–4.56（default 4.40 ✗） | 4.22–4.80（default 4.22 ✗） |
| 同上 | ok | 5.95–6.52 / 5.35–5.67 | 5.01–5.45 ✓ | 4.53–4.81 ✓ | 4.44（default ✗）/ 4.58 / 4.93 |
| 同上 | warn | 5.83–6.92 / 5.36–5.68 | 4.93–5.78 ✓ | 4.56–4.80 ✓ | 4.34（paper ✗）/ 4.43（default ✗）/ 5.22 |
| default·celadon·indigo 深色 | danger | 5.70 / 6.29 | 4.92 ✓ | 5.51 ✓ | **4.38 ✗** |
| graphite 深色 | danger | 4.88 / 5.58 | **4.20 ✗** | 4.80 ✓ | **3.74 ✗** |
| paper 深色 | danger | 5.65 / 6.15 | 4.71 ✓ | 5.16 ✓ | **4.14 ✗** |
| 深色 ok / warn（3 组） | — | 6.85–9.20 | 5.48–7.29 ✓ | 6.31–9.01 ✓ | 4.87–5.72 ✓ |

结论（给契约 §5 第 155 行补一句）：
- 淡底徽标（`--color-*-soft` 12% + 同色字）**只叠在 `--color-surface` 上**全过；叠 `--color-surface-2` 一律不过（浅色 default 三项全 ✗ / 深色 danger 全 ✗）；叠 `--color-bg` 时浅色 danger 4.40 ✗、ok/warn 4.62/4.62 ✓。
- **也不能叠在 shell-wash 渐变带上**（`.rail` / `.topbar` 底部 `color-mix(brand-to 6%, surface)`，逐皮肤取 `--color-brand-to`）：12% danger 叠该底 = default **4.47** / paper **4.46** / celadon **4.38** / indigo **4.34** / graphite 4.86（浅色）；深色 graphite **3.87** / paper **4.34**；ok 4.56–4.97 ✓；warn 除 paper 4.46 ✗ 外 4.55–5.28 ✓；叠现侧栏 `--color-sidebar #eeeff2` = danger 4.18 / ok 4.39 / warn 4.39 全 ✗。→ 落在 rail-foot / topbar 这类非纯 surface 背景上的状态徽标一律「`--color-surface` 实底 + 状态色字」（danger 4.88–6.50 · ok 5.45–9.20 · warn 4.93–9.20 全过）。本轮命中 `.rail-foot` 的 `.chip-ok/warn/danger`（app.css:134-136，已直发 frontend-core）。
- 深色 graphite 的 `--color-danger-soft` 叠 surface 也不够（4.20）→ 该皮肤淡底 danger 字改 `--color-ink` 或底改 surface 实底。
- 落地取值：凡「淡底 + danger 字」落在 bg / surface-2 上的 → 改 `background: var(--color-surface); color: var(--color-danger)`（六组 4.88–6.50 全过）；`.err-ic`（12% danger，图标非文字，4.20 ≥ 3:1）可不动。
- **本轮实际命中（15:28 源码实测，仍在线上）**：`.c-heart`（**panels2.css:111-113**，12% `color-mix` danger + danger 字；原 92-94 行已随省略号抽屉重构后移）——抽屉已是 `.settings.drawer`，浅色 `.settings` 底 = `--color-bg`（panels2.css:12-14 已落）→ 叠 bg **4.40 ✗**（default/celadon/indigo 浅色）、**graphite 深色 4.20 ✗**；纸色浅 4.56 ✓、paper 深 4.71 ✓、其余深色 4.92 ✓。**须改**：`background: var(--color-surface); color: var(--color-danger)`（外加 `border:1px solid var(--color-line)` 可选以在 bg 底上立住）→ 六组 4.88–6.50 ✓。已直发 frontend-overlay。**15:31 复核：已修**（panels2.css:111-115 现为 `background:var(--color-surface); color:var(--color-danger); border:1px solid var(--color-line)`，4.40/4.20 已消除）。
- `--color-danger: #c5221f` 本身：on surface 5.80 / on bg 5.32 / 白字 on danger 5.80 / `.toast-error`（bg 字 on danger）5.32、深色 6.29 / `.rail-src.warn.on .cnt` 5.80 ✓ —— 同意保留，回写上游 U-05。

### 越档圆角归位表（给架构 U-01 的最终取值）

| 现用 `--radius-xs`(4) | 归位到 | 现用 `--radius-sm`(8) | 归位到 |
|---|---|---|---|
| `.kbd`（行内键帽） | **保留 4**（小丑鱼 DESIGN.md 明写键帽 4；建议上游新增 `--radius-key: 4px`，本仓先留 `--radius-xs` 并改名） | `.rail-more` 24×24 | `--radius-btn` 10 |
| `.tag-exp`、`.c-pin`、`.c-heart`、`.badge-gone`（≤20 高徽标） | `--radius-pill` 或 4（新增 `--radius-key`） | `.thumb .dur` 20 高 | `--radius-key` 4 |
| `.thumb .dur`、`.pal-input:focus-visible` | 同上 | `.now-thumb` 64×36 | `--radius-btn` 10 |
| | | `.err-detail`、`.skin-swatch`、`.opt-chip`、`.ctx-item`、`.chip` | `--radius-btn` 10（chip 用 pill） |
| | | `.av-*` 圆 | 50%（合法，不动） |

**结论**：4 个值（键帽/徽标）确实需要 4 → **回写上游新增 `--radius-key: 4px`**（本轮先留 `--radius-xs` 原名，阶段 3 改名）；`--radius-sm` **7 处**全归 `--radius-btn` 10（app.css:76 `.rail-more` / 245 `.sk` / 298 `.now-thumb`；panels2.css:23 `.pal-thumb` / 34 `.pal-sk-thumb` / 171 `.skin-swatch` / 254 `.device-url`；panels.css 0），归位后**删掉 `--radius-sm`**；`--radius-xs` 11 处逐条见上表 + app.css:151/158/171/185、panels2.css:12/48/62/90/93/173/202。
> **复核（15:28）**：前端已先落 panels.css / panels2.css 的归位（两文件 `sm/xs` 消费均为 0），现只剩 app.css `sm` 3 处（76/245/298）、`xs` 4 处（151/158/171/185）；`tokens-ext.css:44-45` 两行定义待 app.css 归完同 PR 删。上表为设计侧给出的归属，实际落点以归位后行号为准。

### 占位色归位表（43 处裸 hex 的处理）

| 分组 | 现值（裸 hex） | 归位取值 | 风险 |
|---|---|---|---|
| `.g1` 缩略图渐变 1 | `#ffb26b → #ff6a5e → #c2416b`（橙→红→玫） | `linear-gradient(135deg, color-mix(in srgb, var(--color-brand) 22%, var(--color-surface-2)), color-mix(in srgb, var(--color-brand-to) 30%, var(--color-surface-2)) 70%)` | — |
| `.g2` | `#7fb2ff → #5a63d8 → #3a2f7a`（**靛蓝，hue≈240）** | `linear-gradient(135deg, color-mix(in srgb, var(--color-brand) 12%, var(--color-surface-2)), color-mix(in srgb, var(--color-brand) 40%, var(--color-surface-2)))` | — |
| `.g5` | `#c7a6ff → #7a5cd6 → #3d2c78`（**紫，P0-2 红线）** | 删；改 `--color-brand-soft` 叠 `surface-2` 的 2 段（即 `linear-gradient(135deg, var(--color-surface-2), color-mix(in srgb, var(--color-brand) 18%, var(--color-surface-2)))`） | 必改 |
| `.a4` / `.a7` 头像 | `#7c3aed` / `#c026d3`（**紫/洋红，P0-2 红线）** | 删；8 个头像色改为「brand 0/12/22/32/42/52% 混 surface-2」+「ok/warn/danger 各 1」共 8 条 `color-mix` | 必改 |
| `.g3 .g4 .g6 .g7 .g8` | 青/金/灰蓝/粉/蓝 | 同 `.g1/.g2` 手法（同色系 `color-mix`），`filter:saturate(.86)` 删（基准不用滤镜） | — |
| `.fav.on` / `.card-fav.on` | `#ffd166` | `var(--color-warn)`（`#8a5a00` / dark `#e8a33d`） | 文案：收藏金→warn 色 |
| `#fff` ×9 / `#000` ×1 | — | 红线豁免，保留 | — |

归位后：3 文件 hex 字面量 **43 → 10（全是豁免的 #fff/#000）**；紫系清零。

### 不建议照搬（基准有，NemoTube 不该学）

| 项 | 为什么 |
|---|---|
| 音量条 / 静音切换 | 基准音频在外链播放器（mpv / VLC），无音量 UI；NemoTube 是内置引擎，必须有 |
| 跳过片头 / 上一段 / 连播（`.autonext`） | 基准是直播电视（无片头、无连播）；NemoTube 是点播，属功能增量 |
| 频道卡（54 高、台标 40/60×30、节目进度 2px） | 基准是直播频道行；NemoTube 是视频行（缩略图 16:9），只借「状态配方」不借「形态」 |
| 画面区空态 4 组键位行 | 基准按 1/2/3 跳台；NemoTube 无频道号 |
| `.density`（紧凑/宽松）、`.fs-mode`、cinema 底带 48 | 布局轴相关，等阶段 2 |
| DESIGN.md §9 里与 CSS 冲突的两条（按钮 14/600 + translateY(-1px)；toast 36 高 pill） | **以实测 CSS 为准**，已在行 1 / 行 12 注明；建议上游把 DESIGN.md 改成实测值 |

### 可复用建议（给架构 T3 汇总）

1. **同源令牌**：NemoTube 的 `tools/design/sync-tokens.mjs` 生成器已能跑；**缺 3 个 block**（skin-art / skin-frame / shell-wash，共 6 组 token）→ 补进生成器，`vars` 67 → 约 83。补完后 `tokens-ext.css` 只剩 4 条（font-rounded/mono、topbar-h、nowbar-h、drawer-inset）+ 建议都回写上游 → 最终 `tokens-ext.css` **可为空**。
2. **同源图标**：把小丑鱼 `ICON_PATHS`（40 枚）**整体搬进** `Icon.tsx`（覆盖现有同名 13 枚 + 补 24 枚），NemoTube 独有的 27 枚按 1.8 描边族重画（`palette`/`contrast` 去实心）；容器属性已一致，只换 `P` 表。
3. **同类名**：`.ic` → `.ico`、`.btn-brand` → `.btn.ok`、`.btn-danger` → `.btn.danger`、`.seg > .btn` → `.seg > button`、`.vbtn`（视图段项）归还基准语义、`.scrim` 纯遮罩、面板一律 `.settings-scrim > .settings`（契约阶段 2 已列，我这边无异议）。
4. **可一次改完不影响行为的 4 条**：scrim 家族统一（P0-7 前半）、toast 位置字重（P0-9）、`.input` 去光晕（P1-5）、chip 走 soft token（P1-6）。

---

## 7. 与 `docs/reviews/design-m1.md` 的关系

以**现状实测**为准（该评审打完之后的代码改动：`.rail-item.on` 改 surface 底、`tokens-local.css` → `tokens-ext.css`、`.rail-item.on .cnt` 品牌底、`.input` 加 focus 光晕等）：

| design-m1 条目 | 现状 | 证据 |
|---|---|---|
| §1.4 对比度 4 组不达标（danger 4.38、chip-danger 3.98、toast-error 4.38、选中态 brand 4.38、`.vrow.on .m` 4.39） | **部分已修**：danger 改 `#c5221f`（tokens-ext）→ on bg 5.32 ✓ / on surface 5.80 ✓；`.rail-item.on` 改 surface 底 → 实测 brand on surface 5.56 ✓；`.chip-danger` 仍 6% → on 6% tint ≈ 5.28（按 #c5221f）✓ 但走的是 `color-mix` 字面量；`.toast-error` 仍是「bg 色字 on danger」→ **仍开着**（P0-9 一并解决）；`.vrow.on .m` ink-3 on brand-soft 叠 bg = **4.39 → P1-7 改边框配方后消失** | 本报告 §0 / §2 行 7、12；`tokens-ext.css:36` |
| 改-1 评论抽屉盖住「评论」开关与「返回列表」 | **已修**：`panels.css` 有抽屉让位（`.stage-wrap:has(.drawer:not([hidden])) .po-top/.po-info{padding-right:var(--drawer-inset)}`）且 `.po-screen-wrap` 同；实测抽屉 `[920,52,360,688]`、覆盖态 `[364,52,916,688]` 右侧让位 368 | `panels.css` 尾部；实测 rect |
| 改-2 首启空态（内部词 / 空白 61%） | **部分**：`.empty-steps` 三步清单已加；`yt-dlp 2026.08.19` 仍在、`contract r2` 仍在 | §5 文案表 |
| 改-3 960 下 Nowbar 塌陷 / 进度条 4px 热区 | **已修**：`now-main{flex:1 1 250;min-width:180}`（实测 270 宽 @1280、960 下 632 内正常）；`.track::before{inset:-8px 0}`（可点 20px）；`.nowbar .btn/.main-play::before` 扩到 44 | app.css:295、:293、track 规则 |
| §字号 11px 71 处 / 10px 8 处 / 9px 1 处 | **仍开着**：11px 仍是主力（`--text-micro`）；本报告不单列，P2-1 |
| 6 处负字距打在中文标题上 | **已清**：`letter-spacing:0` 已写进 `.btn/.rail-title/.topbar-title/.set-h` 等（grep 无负字距中文） | `grep letter-spacing` 仅 mono/大写 用 |
| 圆角 16 种值 | **已收**：现仅 4 档 token + `50%` + 2 个越档（`--radius-xs/sm`）；见 §3.6 |
| z-index 6/7/8/140 硬编码 | **部分**：6/7/8 收进 `tokens-ext`（仍越档）；**140 已无**；剩 5 处字面量 `1`/`2` | §3.6 |
| 语义色缺 info | **仍缺**（基准 40 token 里也没有 `--color-info`，基准只有 ok/warn/danger 三色；NemoTube DESIGN.md §2 却写了四件套含 info）→ **以基准为准：不做 info**，改 DESIGN.md §2（架构已同意契约不强制 info） | theme.css:1-130 无 `--color-info` |
| 间距脱板 160/349（46%） | **改善**：现所有 padding/gap 落 2px/4px 网格（脚本核 0 越网格）；但 `--sp-*` 消费率仍低，P2 级 | §3.6 |

**新增、design-m1 未覆盖的问题（本次发现）**：
1. 三块平涂底 → 缺 shell-wash（P0-1）；
2. 图标轨形态/位置/快切键（P0-2 + PM A6）；
3. 顶栏多 3 类控件、缺 `.tb-logo`（P0-3）；
4. 设置是模态不是视图（P0-4）；
5. 舞台无 12px 内缩 / 无画框 / 无底纹（P0-5/6）；
6. ~~42 枚图标只有 2 枚与基准同源~~ → **15:21 已由 `sync-icons.mjs` 解决**（40 枚生成物），残余 3 条 P2 见 §4.2 + 尺寸 12 档未收见 §4.3；
7. 43 处裸 hex 中 3 组踩 P0-2 紫系红线（§6 归位表）；
8. `dark --color-logo-bg` 偏离基准（P2-5）。
