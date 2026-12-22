# NemoTube 对齐小丑鱼 · 架构与可复用实现方案

| 项 | 内容 |
|---|---|
| 版本 | v1 · 2026-12-22 · 首席架构师 高见远 |
| 范围 | 只做「设计层」：tokens / 图标 / 壳层 DOM 与类名 / 闸门 / 同步链。**不动**后端、IPC 37 命令、数据模型、`tools/test/*.test.js` 契约面、小丑鱼仓库（只读） |
| 基准 | 小丑鱼 v2.1.4 `/Users/sean/Projects/KaiTai-Live`（`DESIGN.md` v1.2、`web-next/src/theme/theme.css` 7530 行、`web/js/00-core.js`、`tools/test/*`、`docs/ui-contract.md`） |
| 被对齐方 | NemoTube `/Users/sean/WorkBuddy/spaces/2026_12_18_11-00-07/nemotube`（`web/src/styles/*`、`components/Icon.tsx`、`web/index.html`、`scripts/verify.sh`） |
| 输入 | team-lead 任务书；上游 `DESIGN.md`/`theme.css`/`ui-contract.md`/闸门源码实读；NemoTube 样式与组件实读 + 实测统计（见各节「实测」） |
| 声明 | 未使用用户 IMA 知识库（本轮未提供知识库 ID，连接器未启用）；所有结论来自仓库实读与本机只读脚本统计 |

---

## 0. 结论先行

**一句话**：把「皮肤色板」和「图标路径」做成**从她仓（小丑鱼）单向生成的 vendored 产物 + 哈希头 + 闸门**（现在做），把「壳层类名/DOM」做成**两边共同遵守的文档契约**（现在写、分阶段改），合并时再把这三样装进同一个 workspace 包 `packages/nemo-ui`（那时做）。

| 卡片 | 结论 |
|---|---|
| 单一事实源 | **小丑鱼 `web-next/src/theme/theme.css` 的 token 区（1–366 行）+ `web/js/00-core.js` 的 `ICON_PATHS`**。NemoTube 只消费、不手改；`tokens.css` 与 `icon-paths.gen.ts` 是生成物，头部带上游 rev 与 sha256 |
| 本轮（M1.5）做到哪 | 同步脚本 + 生成物替换 + 3 条设计闸门移植并挂进 `scripts/verify.sh` + `docs/UI-CONTRACT.md`。**不改组件 DOM/类名**（那是阶段 2） |
| 合并时再做哪 | 抽 `packages/nemo-ui`（tokens / icons / contract 三件），两边用同一份；仓拓扑（子模块 or 单仓）是另一件事，与本方案正交 |
| 最大风险 | 两处「同名不同义」的类名（`.vbtn`、`.scrim`）与 `tokens.css` 换源后的视觉回归 —— 前者用契约在阶段 2 裁决，后者用快照 + 闸门棘轮兜住 |

**术语三行（必须落到决策）**

| 术语 | 人话 | 决定 | 改的代价 |
|---|---|---|---|
| 单一事实源（SSOT） | 色值和图标只在一个地方定义，别处都是它的复印件 | 小丑鱼 `theme.css` token 区 + `ICON_PATHS`；NemoTube 侧全部生成为 vendored 文件，`--check` 进 verify | 低：只是本仓文件位置；改上游才需要同步 |
| vendored 生成物 | 把别人的文件抄一份进自己仓库，但抄的是「自动生成的、带指纹的」 | 头部写 `source / upstream_rev / sha256`，`sync-*.mjs --check` 在 verify 里比对；手改即红 | 低：删生成物重跑脚本即可 |
| 壳层契约 | 两边页面骨架的「零件名册」：叫法一致、含义一致、结构一致 | 写进 `docs/UI-CONTRACT.md`，只锁**类名语义 + 抽屉骨架 + 按钮/分段变体词表**，不锁 CSS 实现 | **中**：改类名要动 JSX 与 CSS 两侧，选择器错一个就静默失效（所以分阶段 + 快照） |
| 别名层 | 老名字先留着，指向新名字，等调用方迁完再删 | 只对**图标名**用别名一版（`ALIASES`）；**类名不用别名层**（CSS 别名会让两套 DOM 长期并存） | 低（图标）/ 高（类名加别名的长期债） |

**能力缝三角（谁的活、缺了会怎样）**

| 能力 | 定义 | 实现 | 消费者 | 默认值 | 失败语义 |
|---|---|---|---|---|---|
| 皮肤令牌层 | `theme.css` token 区（10 块色板 + 尺度 + 动效 + z） | `tools/design/sync-tokens.mjs` → `web/src/styles/tokens.css` | 全部 `web/src/styles/*.css` 与组件内联 | 小丑鱼 default·light | 上游结构变了 → 同步脚本 exit 2 指名选择器；`--check` 在 verify 里红 |
| 图标表 | `00-core.js ICON_PATHS`（40 枚，24 网格/1.8/round/currentColor） | `tools/design/sync-icons.mjs` → `icon-paths.gen.ts`，由 `Icon.tsx` 消费 | 所有 `components/*.tsx` | 无默认 —— 未知图标名编译期报错（`IconName` 联合类型） | 生成器拒绝非白名单标签 → exit 2；`icons.lint` 抓字符/emoji 冒充 |
| 壳层类名契约 | `docs/UI-CONTRACT.md`（骨架选择器 + 抽屉骨架 + 变体词表 + 等价映射） | 两边各自的 CSS（不共享实现） | 前端开发 + 测试 | 缺省 `data-skin=default`、`data-theme` 由模/明暗解析 | 冲突类名由契约裁决；`gates/contract.lint` 抓「NemoTube 里出现契约保留但禁止的词义」 |
| 设计闸门 | 4 条静态闸门规则（tokens / 皮肤对比度 / 图标 / 壳层契约） | `tools/design/design-gates/*` | `scripts/verify.sh` 第 6 步 | 无默认（缺脚本 = verify 红） | 任一闸门非 0 → verify 红，不允许 `\|\| true` |

---

## 1. 现状盘点

### 1.1 两边的「设计层资产」各是什么

| 层 | 小丑鱼（基准） | NemoTube（被对齐方） | 归属 |
|---|---|---|---|
| 设计规范正文 | `DESIGN.md` v1.2（468 行，含 22 条对比度判据、闸门表、治理） | `docs/DESIGN.md` v1（207 行，自写「用法约定」） | 两边各一份，规则冲突已可读出（见 1.3） |
| 色板事实源 | `web-next/src/theme/theme.css` 的 `@theme` + 2 个 `:root` + 9 个皮肤/深色块（1–366 行） | `web/src/styles/tokens.css`（233 行，自称 v1.2 原样 vendor） | **事实源在小丑鱼**；NemoTube 侧是副本，已落后 |
| 本地补丁 | 无（色值只进 `theme.css`） | `web/src/styles/tokens-local.css`（23 行，10 个变量） | NemoTube 独有，上游没有对应物 |
| 组件样式 | `theme.css` 368–7530 行（**单文件**，含 reset/布局/响应式/组件/布局轴） | `app.css` 336 行 + `panels.css` 144 + `panels2.css` 287（手写类名） | 各自拥有实现，不跨仓复制 |
| 图标 | `web/js/00-core.js` `ICON_PATHS`（40 枚）+ `icon(name,size,title)` | `components/Icon.tsx`（42 枚，JSX 手写表，无 `title` 参数） | 何者为准 → §4 |
| 壳层 DOM | `web/index.html`（静态壳 + 5 个 `.settings-scrim` 抽屉外壳）+ `web-next/src/components/*.vue` | React JSX（`App.tsx` + 15 个组件），`web/index.html` 只有 `#root` | 结构不同（见 §5） |
| 主题切换 | `html[data-skin][data-theme][data-layout]`；`17-settings-ui.js applySettings()` 是唯一落点 | `html[data-skin][data-theme]`（`store.tsx:1052-1068`）；另有 `data-theme-mode`（NemoTube 独有，无冲突） | **NemoTube 不写 `data-layout`** → 差异 |
| 闸门 | `tools/test/{tokens.lint,b-visual.lint,icons.lint}.js` + `skin-palette.test.js`，`run.sh` 串起来 | **无任何设计闸门**；`web/test/playState.test.mjs` 只测状态机 | 空白 → §3.6 移植 |
| 规范审计站 | 本地工作区 `design-system/`（不随仓库分发） | 无 | 不作为依赖 |

### 1.2 实测：NemoTube 的 `tokens.css` 相对上游 token 区差了什么

用只读脚本比对 `theme.css` 1–366 行 与 `web/src/styles/tokens.css`：

| 类别 | 结果 |
|---|---|
| 变量总数 | 上游 token 区 **67** 个；NemoTube `tokens.css` **69** 个 |
| 上游有、NemoTube 缺（4） | `--color-ok-soft`、`--color-warn-soft`、`--color-danger-soft`（v1.2 新增的状态淡底，全在 `:root`）、`--radius-card-in` |
| NemoTube 有、上游 token 区没有（6） | `--font-mono`、`--font-rounded`、`--topbar-h`、`--nowbar-h`、`--focus-ring-w`、`--focus-ring-offset`（上游把前两个写在 `DESIGN.md §5`、尺寸写在 `§10`，未进 token 区） |
| 值不同（1） | `--vrail-w`：上游 token 区是 `0px`（`theme.css:39`），到行 6052 的 `@media (min-width:961px)` 里才设 `64px`（影院布局再回 0）；NemoTube 直接写死 `64px` |
| 色相皮肤 4 块（celadon/indigo） | 值一致（4 个键 + `on-brand` 两条） |

> 结论：NemoTube 的 `tokens.css` 是 **v1.2 之前**的抽取快照（缺 v1.2 才落的三个 soft token 与 `radius-card-in`）。`docs/DESIGN.md §7` 自己也承认「本地手改会被 build.py 冲掉」—— 事实证明已经在漂。

### 1.3 差异表（资产 | 小丑鱼 | NemoTube | 风险）

| 资产 | 小丑鱼 | NemoTube | 风险 |
|---|---|---|---|
| 状态色淡底 | `--color-{ok,warn,danger}-soft`（`color-mix` 12%，定义在 `:root`，**刻意不进 `@theme`**：Tailwind 会给 color-mix 预生成浅色 hex 兜底） | 三个 token **缺失**；改用 20 处 `color-mix(...)` 现算，并在 `docs/DESIGN.md §2` 自定一套「mix 到 surface 的不透明底」公式 | **中**：同语义两套口径；合并时组件换肤会不一致 |
| `danger` 文字色 | `#d93025`（10 组 × 22 条审计里过线）；皮肤块各自覆盖 | `tokens-local.css` 覆盖成 `#c5221f`（自称 5.80 on surface）；30 处 `var(--color-danger)` 消费 | **中**：单点覆盖只在 default 浅色成立；「改回上游」需设计师确认（都是 4.5+ 达标，见 §3.4） |
| 圆角档位 | 4 档：10/14/16/999（lint 硬卡）；`--radius-card-in` 已 token 化 | 额外加了 `--radius-xs:4px`（11 处用）、`--radius-sm:8px`（**实测 7 处用**） | **中**：越档；且 lint 只查 `border-radius:` 字面量，**看不见 var 里的 4/8**（闸门洞，见 1.4） |
| z 轴 | 9 级整数（1/5/20/30/60/100/940/950/10001） | 另立 `--z-overlay:6`、`--z-drawer:7`、`--z-error:8`（各 1 处用） | 低：三层叠放语义与上游 `--z-panel/--z-scrim` 不对齐，合并时抽屉层级要重排 |
| 间距 | 2px 网格 + 主档 `--sp-1..6`（4/8/12/16/20/28）+ 半步 2/6/10/14/18；lint 棘轮只卡奇数 ≥3 | 实测 **离网间距 0 条**（奇数 ≥3 一个没有）；但有 24×5、14×2、32×2、6×1 这些小丑鱼主档/半步之外、仍在 2px 网格上的值 | 低：闸门已过；余下由设计师决定是否归位 |
| 颜色值卫生 | 组件区裸 hex 0（lint 硬卡） | 组件 CSS 裸 hex **43 处**（`app.css` 40 / `panels.css` 2 / `panels2.css` 1）：`.g1-.g8` 缩略图渐变 24 个、`.a1-.a8` 头像 8 个、`#fff` 若干 | **中**：含 `#c7a6ff→#7a5cd6`（`.g5`）、`.a4 #7c3aed`、`.a7 #c026d3` 紫系 —— 触团队 P0 第 2 条「禁止紫→粉渐变方案」 |
| 字阶 | 8 档（11/12/13/14/15/17/18/22），lint 只认这 8 个 | 只用 var；**1 处档外裸值** `panels2.css:257` 的 `font-size:28px` | 低：1 处归位即可 |
| 动效 | 3 档时长 + 1 条曲线；lint 第 6 条 | 实测 `overDur` 0、`offCurve` 0（写法已合规） | 无 |
| 图标 | 40 枚 `ICON_PATHS`，单一出口 `icon()` | 42 枚 JSX 手写表；**16 个同名键的图形 0 个相同**；26 枚 NemoTube 独有；24 枚基准独有 | **高**（对齐主战场）：见 §4 |
| 图标 API | `icon(name, size, title)`，`title` 存在时 `aria-hidden=false` + `<title>` | `Icon({name,size})`，恒 `aria-hidden="true"`，**无 `title`** | 中：图标是唯一标签的按钮（`.iconbtn`）可访问名缺失 |
| 壳层字汇 | `.topbar`/`.rail`/`.stage`/`.nowbar`/`.screen`/`.layout`/`.settings-scrim>.settings`/`.scrim`/`.seg`/`.view-row`/`.vbtn`/`.iconbtn`/`.btn.ok/.btn.danger/.btn.on` | `.topbar`/`.rail`/`.stage`/`.nowbar`/`.vrail`/`.app`/`.main`/`.stage-wrap`/`.scrim`(居中容器)/`.sheet`/`.drawer`/`.palette`/`.dialog`/`.seg`/`.btn-brand/.btn-ghost/.btn-icon/.btn-sm/.btn.on` | **高**：3 个同名不同义（`.vbtn`、`.scrim`、`.rail-head`），合并时必炸 |
| 布局轴 | `data-layout` = `classic\|focus\|cinema\|tv`，写在 `html` 上 | `data-layout` 设置项存在（值 `native\|focus\|cinema`），但**从未写到 DOM**；`store.tsx` 只写 `skin/theme` | 中：合并时布局 CSS 选择器对不上 |
| 弹层写法 | **唯一写法** `.settings-scrim > .settings`，5 个抽屉纳入 `DRAWER_IDS`，关闭一律 `closeDrawer(id)`；外壳常驻 + 只翻 `hidden` | 4 种写法：`.scrim>.sheet`（设置）、`.drawer`（评论，常驻 + `hidden`）、`.scrim>.palette`（⌘K）、`.scrim>.dialog`（确认）+ `.menu-scrim>.ctx-menu` | 中：见 §5.4 |

### 1.4 两条已确认的「假绿」闸门洞（移植时必须补，不然闸门等于没装）

1. **`tokens.lint` 的 `rawHex` 只匹配 `: #hex` 声明**（`tokens.lint.js:88` 的正则 `:\s*(#…)`）—— NemoTube 的 43 处裸 hex 里只有 **18** 处会被它抓到，另外 24 处在 `linear-gradient(135deg,#a,#b,#c)`、1 处在 `rgba` 邻近。不补 `rawHexAnywhere`，移植后闸门首跑就是假绿。
2. **`border-radius` 检查只看字面量** —— `border-radius: var(--radius-xs)` 完全绕过，而 `--radius-xs: 4px` 定义在 `tokens-local.css` 里（该文件在扫描范围内，但 lint 不校验 `--radius-*` 的取值）。必须补 `radiusTokenScale`：`--radius-*` 的值（含 `calc()` 外的 px）∉ {0,10,14,16,999} 即红。

---

## 2. 统一原则（为后续合并铺路）

### 2.1 三条原则

| # | 原则 | 为什么 | 代价 |
|---|---|---|---|
| 01 | **数据单向流：小丑鱼 → NemoTube**。色板与图标是小丑鱼的生成物，NemoTube 只 vendored 消费 | 合并后只有一个上游，改一次两边都对；反向同步（NemoTube 改色板）会产生两个上游，必然二次分叉 | 中：NemoTube 想要新色值/新图标，要先改小丑鱼（本轮**只提案不执行**） |
| 02 | **实现不共享，契约共享**。CSS 不跨仓复用（Tailwind/native 语境不同），只共享「令牌 + 图标数据 + 类名契约」 | 小丑鱼是原生 JS + Vue + Tailwind v4 语境，NemoTube 是 React + 纯 CSS；组件移植是双倍维护 | 低：合并不需要迁技术栈 |
| 03 | **只锁语义，不锁样式值**。契约管「这个零件叫什么、结构长什么样、状态怎么表达」，具体 padding/字号由各仓 CSS 按自己的 token 写 | 两仓密度不同（小丑鱼是电视直播，NemoTube 是视频列表），硬锁数值会把两边都做坏 | 低 |

**明确不选的三条路（及理由）**

| 不选 | 为什么 | 如果硬做会怎样 |
|---|---|---|
| 不把小丑鱼的 Tailwind 类名搬来 NemoTube | 实测：`theme.css` 里**没有 `@apply`、没有 `theme()`、Vue 模板 0 个 Tailwind 工具类**（全部手写类名 + `var()`）；唯一 Tailwind 依赖是文件头 `@import "tailwindcss/utilities.css" layer(utilities)` 与 `@theme{}` 外壳。搬类名 = 引入一整套 Tailwind 构建，收益为 0 | NemoTube 需新增 Tailwind v4 + 改写全部 JSX 类名，回归成本远大于收益 |
| 不互相移植组件（Vue↔React） | 组件是「壳层 + 业务」混合体（小丑鱼组件带 `v-html` 拼 icon 字符串、`bus.on` 业务订阅） | 移过来也要重写，等于重写两遍 |
| 不各自维护副本 | 现状已证明会漂：NemoTube 的 `tokens.css` 已落后上游 4 个 token（§1.2） | 合并时两套色板 + 两套图标，对齐工作重做一次 |

### 2.2 三方案对比

| 维度 | A：vendored 生成物 + 哈希校验（本轮） | B：npm workspace 包 `packages/nemo-ui` | C：子模块 / 单仓合并 |
|---|---|---|---|
| 做法 | `tools/design/sync-*.mjs` 从上游路径读 → 生成 `tokens.css` / `icon-paths.gen.ts`，头部 rev+sha256；`verify.sh` 跑 `--check` | 新建 `packages/nemo-ui`（`tokens.css` + `icon-paths.ts` + `contract.md`），两边 `import` | 把小丑鱼 `web-next/src/theme` 作为 git submodule 或直接合仓 |
| 现在能不能做 | **能**，零基础设施 | 不能：两个仓库各自独立，没有 workspace | 不能：仓拓扑是项目级决策（合并还没定） |
| 漂移防护 | 强（哈希不一致即红） | 最强（物理同一份） | 最强 |
| 新建依赖 | 0 | 要 npm workspace / 包发布策略 | 要改两个仓库的 git 结构 |
| 合并当天的工作量 | 把生成物搬进包（半天） | — | — |
| 改的代价 | 低：删生成物重跑即可 | 中：要定包名/版本/发布 | **高**：git 历史与 CI 都要重排 |
| 结论 | **推荐（M1.5 落地）** | **合并时目标态（阶段 4）** | 与方案正交，合并时自然发生，不作为设计层机制 |

> C 不是「设计层」的方案：就算将来合仓，设计层仍然是「一份 token + 一份图标表 + 一份契约文档」——那就是方案 B 的形态。所以本方案选 **A → B**，C 留给项目级决策。

**「改的代价」一览（给用户的风险地图）**

| 决定 | 选了什么 | 一句话人话 | 改的代价 |
|---|---|---|---|
| 色板 | 小丑鱼 `theme.css` 为唯一上游 | 颜色只在「她」那边定一次，这边自动同步 | 低（现在）/ 中（NemoTube 想要新色要先改上游） |
| 图标 | `00-core.js` 路径表为唯一来源，40 枚全部继承 | 两边的图标从同一张图里长出来 | 低：改写的是生成文件 |
| 壳层类名 | 文档契约，各自改 DOM/类名 | 两边的页面骨架用同一套零件名 | 中：要动 10+ 处 JSX 与 CSS 选择器 |
| 现在不抽包 | vendored 生成物 | 先把「同一份」做实，等合并再住一个房子 | 低：合并当天搬一次 |

---

## 3. 令牌同步设计（可执行）

### 3.1 实测结论：`theme.css` 哪一段可移植，哪一段是 Tailwind 语境

只读扫描 `theme.css`（7530 行）后的结论：

| 问题 | 实测答案 | 依据 |
|---|---|---|
| `@theme` 块能不能直接放进 React/Vite 纯 CSS？ | **不能**。浏览器不认 `@theme` 这个 at-rule，整块会被丢弃 → default 浅色 token 全没了（只剩皮肤块） | `theme.css:26` 的 `@theme {` 是 Tailwind v4 语法 |
| 去掉外壳只留声明行吗？ | **可以，且等价**。`@theme` 里的命名空间只是给 Tailwind 生成工具类用；对 `var(--x)` 消费者而言，`@theme` 块里的声明与 `:root` 里的声明没有区别（Tailwind 输出也是把它们放进 `:root`） | 块内 0 个 `@apply`/`theme()`；Vue 模板 0 个工具类（实测） |
| 皮肤块依赖 utility 类吗？ | **不依赖**。9 个皮肤/深色块（`html[data-theme='dark']` 到 `html[data-skin=indigo][data-theme=dark]`）**全是纯自定义属性声明**，没有选择器和属性引用 Tailwind 工具名 | `theme.css:201-366` 通读 |
| 顺序/特异性会不会变？ | 不会。`@theme`→`:root` 都是 (0,1,0)，仍被 `html[data-theme='dark']`(0,1,1) 与 `html[data-skin='x']`(0,1,1) 压过；皮肤浅块与默认深块同权重靠源序赢，深色皮肤块 (0,2,1) 再压 —— 与小丑鱼一致 | `theme.css:248-253` 的注释亦如此说明 |
| 少了 Tailwind 会丢东西吗？ | 只丢「`--color-*` 生成 `bg-surface` 这类工具类」。小丑鱼自己的组件 CSS 也不用它们（0 处），NemoTube 更不用 | 见 1.1/2.1 实测 |
| `color-mix` 派生 token | 留在 `:root`，与上游同位置、同样**不进 `@theme`**（上游注释明确警告：Tailwind 会给它预生成浅色 hex 兜底） | `theme.css:182-198` |

> 结论：**token 区（1–366 行）可以整段移植，唯一改写是 `@theme {` → 第一个 `:root {`**，其余逐字节保留（含注释？不 —— 生成物里只保留声明行与块注释头，去冗长注释，见 3.2）。

### 3.2 同步脚本规格

**文件**：`nemotube/tools/design/upstream.json`

```json
{
  "repo": "/Users/sean/Projects/KaiTai-Live",
  "theme": "web-next/src/theme/theme.css",
  "icons": "web/js/00-core.js",
  "expectDesignVersion": "1.2"
}
```

**文件**：`nemotube/tools/design/sync-tokens.mjs`（Node ≥ 20，零依赖，不装 npm 包）

| 项 | 规格 |
|---|---|
| 输入 | `upstream.json` → `theme.css`。按**选择器白名单**取块，不靠行号：`@theme`（→ 输出为 `:root`）、`@theme` 之后的两个 `:root` 块、`html[data-theme='dark']`、`html[data-skin='graphite']`、`html[data-skin='graphite'][data-theme='dark']`、`html[data-skin='paper']`、`html[data-skin='paper'][data-theme='dark']`、`html[data-skin=celadon]`、`html[data-skin=celadon][data-theme=dark]`、`html[data-skin=indigo]`、`html[data-skin=indigo][data-theme=dark]`（共 11 块 → 10 组） |
| 抽取规则 | 每块内只保留 `--x: value;` 声明行；剥注释；值做空白归一（`\s+`→单空格）；块内同名后者覆盖前者；3 个 `:root` 来源合并成一个 `:root`（源序拼） |
| 输出 | `web/src/styles/tokens.css`（整文件覆盖），固定块序：`:root` → `html[data-theme='dark']` → graphite.light → graphite.dark → paper.light → paper.dark → celadon.light → celadon.dark → indigo.light → indigo.dark，末尾附 `@media (prefers-reduced-motion: reduce)` 降级段（与上游 `tokens.css` 末尾同写法） |
| 头部（哈希头） | `/* GENERATED 勿手改 · source: KaiTai-Live/web-next/src/theme/theme.css · design: v1.2 · upstream_rev: <git rev-parse --short HEAD>（若工作区脏则 `dirty:<短 sha>`） · sha256: <对「输出正文」的 sha256 前 16 位> · blocks: 10 · vars: N */` |
| 幂等 | 同一输入两次运行输出**逐字节相同**（固定块序 + 固定行格式 `  --k: v;` + LF + 末尾单换行）；sha256 对正文计算（不含头部），所以头部随上游 rev 变化不会导致「内容没变却报漂移」——`--check` 只比正文 sha256 |
| CLI | `node tools/design/sync-tokens.mjs`（写）；`node tools/design/sync-tokens.mjs --check`（只比，不一致 exit 1 并打印「first diff 行」）；`--upstream <path>` 覆盖 repo 路径 |
| 失败语义（大声失败） | 白名单里任一选择器缺失 → exit 2，信息含选择器名；块内声明数为 0 → exit 2；`@theme` 缺失 → exit 2；抽出的变量数 < 60 → exit 2（防上游重构把块名改了却悄悄产出一个空文件）；发现 `@apply`/`theme(` → exit 2 |
| 不做的事 | 不读上游 `DESIGN.md`、不写上游、不做格式化以外的任何改写、不碰 `tokens-ext.css` |

**NemoTube 自有变量**：不进生成物。新建手写文件 `web/src/styles/tokens-ext.css`（在 `main.tsx` 里排在 `tokens.css` 之后）：

```css
/* NemoTube 自有扩展（非上游派生）。这里每条都要写「为什么上游没有」与「回写提案编号」。
   规则：只放「上游没有且不该有」的：布局数、字体补充、本仓层级。 */
:root {
  --font-round: ui-rounded, "SF Pro Rounded", ...;   /* 上游 DESIGN.md §5 有、theme.css 无 */
  --font-mono: ui-monospace, "SF Mono", ...;          /* 同上 */
  --topbar-h: 52px; --nowbar-h: 60px;                  /* 上游 DESIGN.md §10 有、theme.css 无 */
  --focus-ring-w: 2px; --focus-ring-offset: 2px;       /* 上游 DESIGN.md §9 有、theme.css 无 */
  --drawer-inset: 368px;                               /* NemoTube 评论抽屉让位（360+8） */
  --z-overlay: 6; --z-drawer:7; --z-error:8;           /* 层级；提案 U-03：与上游 9 级对齐 */
}
```

> `--font-rounded` 与上游 `DESIGN.md §5` 同名（`--font-rounded`），别起新名 `--font-round` —— 保持与规范**同名同义**，只是值由本仓维护。写成 `--font-rounded`。

### 3.3 `tokens-local.css` 逐项处置

| 项 | 现值 | 判定 | 处置 | 依据 |
|---|---|---|---|---|
| `--color-danger: #c5221f` | 覆盖上游 `#d93025` | 与上游冲突，且只覆盖 default 浅色（皮肤块仍走自己的值） | **删除（回上游值 `#d93025`）**；30 处 `var(--color-danger)` 不变 | 上游 10 组 × 22 条已用 `#d93025` 全过（`DESIGN.md §4`）；`#d93025` 白底 4.83:1 亦过 AA。**待设计师复核（决策点 D-2）** |
| `--radius-xs: 4px`（11 处用）+ `--radius-sm: 8px`（**实测 7 处用**：`app.css:76,245,298` · `panels2.css:23,34,171,254`） | 越档圆角 | 违反「圆角 4 档」；且绕过 lint | **定稿（设计师 T2 + lead 时点）**：`--radius-sm` **本轮删**，7 处消费全归 `--radius-btn`(10)；`--radius-xs` **本轮保留原名**（仅 ≤20 高键帽/徽标），改名 `--radius-key: 4px` 并回写上游（提案 U-01）**放阶段 3**（与 11 处消费点同 PR） | `DESIGN.md §6` 圆角 4 档 + `tokens.lint.js:47` + `align-design.md §6` |
| `--z-overlay:6` / `--z-drawer:7` / `--z-error:8` | 自造 3 档 | 上游 9 级里没有 6/7/8；语义与 `--z-panel:30` / `--z-scrim:100` 重叠 | **保留并迁入 `tokens-ext.css`**，注明提案 U-03；**设计师 T2**：设计对齐后这 3 档**拟删**（抽屉改走 `.settings` 壳，用 `--z-pip:60` / `--z-scrim:100`）；另 5 处 `z-index` 字面量归 `--z-raised`。阶段 3 执行 | 上游 `DESIGN.md §6` z 轴 9 级；实测各只用 1 处，改动面极小 |
| `--drawer-inset: 368px` | NemoTube 评论抽屉让位 | 上游没有对应物（小丑鱼的让位是 `--rail-w` 等） | **保留在 `tokens-ext.css`**，纯本仓布局数 | 只 2 处用 |
| `html[data-theme='dark']` 补 `--color-logo-bg/-from` | `#1f2530`/`#2c3442` | 上游深色块确实没给（`theme.css:201-236` 无 logo-bg），深色下会继承浅色 `#101216` | **保留 2 条**（迁 `tokens-ext.css`），注明「深色 logo 底，提案 U-02 回写上游」；`logo-bg-from` 实测 0 消费 → **删** | 实测用量 2 / 0 |
| `--color-media-backdrop: #05070a`（dark） | 覆盖 | 上游 `:root` 有 `--color-media-backdrop: #0c0e12`（媒体色「不随主题」，上游明确说任何皮肤/明暗都不覆盖） | **删除**（尊重上游「媒体色不随主题」的规则）；实测 0 消费 | 上游 `DESIGN.md §3.1` 明文 + 实测 0 用 |
| `--color-danger-weak-from/to`（dark） | 覆盖 | 上游明确标注「已退役、无消费方」 | **删除**；实测 0 消费 | `theme.css:90-93` 注释 |
| 文件本身 | 23 行 | 全部处置完后为空 | **删除 `tokens-local.css`**，从 `main.tsx` 去掉 import | — |

**结论：`tokens-local.css` 清空删除，净效果是 NemoTube 的本地补丁从 10 项降到 6 项（且 6 项全是「上游没有而非上游相反」的），进入 `tokens-ext.css`。**

### 3.4 主题初始化（`data-skin` / `data-theme` / 跟随系统 / `data-layout`）

| 项 | 小丑鱼 | NemoTube 现状 | 目标 |
|---|---|---|---|
| 落点 | `17-settings-ui.js applySettings()` 是唯一写 `dataset.theme/skin/layout` 的地方 | `store.tsx:1052-1068` 唯一写 `dataset.skin/theme`；`data-theme-mode` 额外写 | 保留 NemoTube 现状；**补写 `data-layout`** |
| 默认值 | `data-theme=light`、`data-skin=default`、`data-layout=classic` | `index.html` 写死 `data-skin="default" data-theme="light"`（有静态首帧值，好）；`layout` 缺 | 补 `data-layout="classic"` 静态初值（`index.html`），并由 `store.tsx` 同步 |
| 跟随系统 | `theme==='system'` → `matchMedia('(prefers-color-scheme: dark)')`，只切 `data-theme`（+ 唤醒后重算，防 change 事件丢） | 已实现（`mq.addEventListener('change', apply)`；无唤醒重算） | 对齐「唤醒后重算」一条（低优先，记 TODO） |
| 值域 | `classic\|focus\|cinema\|tv` | 设置项 `native\|focus\|cinema` | **决策点 D-1**：`native` 改名 `classic`（与上游选择器 `html[data-layout=classic]` 对齐）；否则将来合并要写一层映射 |
| 非法值 | 兜底到 `classic`/`default`（写一个没有 CSS 块匹配的值 = 点了没反应） | 无归一（`root.dataset.skin = skin` 直接写，脏数据会静默失配） | 加一个 `resolveTheme({skin,theme,layout})` 纯函数：出界值兜到默认并返回 `{skin,theme,mode,layout}`，`store` 只消费已解析结果（默认值显式 resolve，不藏在渲染里）；单测进 `web/test` |

### 3.5 闸门移植与 5×2 完整性校验

**目录**：`nemotube/tools/design/design-gates/`（上游 `tools/test/` 的 3 条抄来，改路径与基线；**不是**原样复制 —— 必须按下面改）

| 闸门 | 上游文件 | 移植改动 | 首次基线（实测 2026-12-22） |
|---|---|---|---|
| `tokens.lint.js` | `tools/test/tokens.lint.js` | FILES → `web/src/styles/{tokens.css,tokens-ext.css,app.css,panels.css,panels2.css}`；新增 `rawHexAnywhere`（扫所有 `#hex`，不限 `: #hex`）；新增 `radiusTokenScale`（`--radius-*` 值 ∉ {0,10,14,16,999} 即记） | `undefinedVar 0` · `rawHex 18`（棘轮）· `rawHexAnywhere 43`（棘轮）· `offScaleFont 1`（`panels2.css:257` 28px）· `offScaleRadius 0` · `radiusTokenScale 2`（`--radius-xs/sm`）· `overlongDur 0` · `offCurve 0` · `offGridSpace 0`。**首日即绿**：基线只许降不许升 |
| `skin-palette.test.js` | `tools/test/skin-palette.test.js` | CSS 路径 → `web/src/styles/tokens.css`；`block('@theme')` → `block(':root')`（其余 10 块选择器逐字相同，可直接匹配）；其余 22 条判据 + ΔE + 结构 C **一字不改** | 10 组 × 22 条 = 220 次判定，预期 220 通过（依赖 3.2 生成物含 `--color-*-soft`）；**首次接入必须实跑确认（待实测）** |
| `icons.lint.js` | `tools/test/icons.lint.js` | DIRS → `web/src`（扩 `.ts/.tsx/.css` 后缀，剥 `//` 与 `/* */`，JSX 注释 `{/* */}`）；FILES → `web/index.html`；`GLYPHS`/`EMOJI_RANGES`/`WHITELIST` 原样 | 预期 0（NemoTube 现用 SVG）；**首跑实测定基线（待实测）**。注意 `Topbar.tsx` 的 `⌘K` 在 `WHITELIST`（⌘）内，不会误伤 |
| `contract.lint.js`（新写，非上游） | — | 扫 `web/src/components/*.tsx`：断言不出现契约保留词义的反向用法（见 §5.4 的 3 条裁决），断言 `Icon` 的 `name` 全部来自 `icon-paths.gen.ts` ∪ `LOCAL_ICONS` 白名单 | 首跑实测定基线（待实测） |

**挂载**：`scripts/verify.sh` 新增第 6 步（在现有 5 步之后，不改前 5 步）：

```
step "6/6 设计闸门（tokens / 皮肤对比度 / 图标 / 壳层契约）+ 生成物新鲜度"
check "sync-tokens --check" node tools/design/sync-tokens.mjs --check
check "sync-icons --check"  node tools/design/sync-icons.mjs --check
check "tokens.lint"         node tools/design/design-gates/tokens.lint.js
check "skin-palette"        node --test tools/design/design-gates/skin-palette.test.js
check "icons.lint"          node tools/design/design-gates/icons.lint.js
check "contract.lint"       node tools/design/design-gates/contract.lint.js
```

**影响面（现有契约闸门是否受影响）**：实测 `tools/test/{ipc-contract,kernel-contract}.test.js` 与 `web/test/playState.test.mjs` **0 处**引用 CSS、类名、`data-skin`、`data-theme`（grep 确认）。所以：tokens 换源、类名重命名（阶段 2）**不会**让现有 5 步里的任何一条变红；唯一可能被触碰的是 `docs/DATA-MODEL.md:95-97` 的注释（skin 值域「以 tokens.css 为准」——换源后仍成立）。

---

## 4. 图标单一来源

### 4.1 实测现状

| 指标 | 数 |
|---|---|
| 基准 `ICON_PATHS` | 40 枚（键名：`menu close check play pause stop mic cam screen monitor link fullscreen collapse expand cast retry sparkle star heart pin history calGrid clock list grid chevD panel sun moon gear bot ai bell refresh search starFill users lock warn info`） |
| NemoTube `Icon.tsx` | 42 枚（键名：`tube live palette sun moon contrast settings plus close check search more arrowLeft chevronRight chevronDown refresh link copy alert info dot inbox clock star list grid play playOutline pause skip skipIntro volume volumeX fullscreen shrink comment heart thumbsUp bookmark user logout film`） |
| 同名键 | 16：`check clock close fullscreen grid heart info link list moon pause play refresh search star sun` |
| 同名且图形相同 | **0**（全部 16 枚图形都不同：`close` 是 6→18 vs 6.5→17.5；`search` r6.4 vs r7；`play` 圆角三角 vs 直边三角；`star` 内径比不同；`heart` 两版不同…） |
| NemoTube 独有 | 26 枚（`tube live palette contrast settings plus more arrowLeft chevronRight copy alert dot inbox playOutline skip skipIntro volume volumeX shrink comment thumbsUp bookmark user logout film`） |
| 基准独有 | 24 枚（`ai bell bot calGrid cam cast chevD collapse expand gear history lock menu mic monitor panel pin retry screen sparkle starFill stop users warn`） |
| API 差 | 基准 `icon(name,size,title)` 支持 `title`；NemoTube `Icon({name,size})` **无 `title`**，恒 `aria-hidden=true`；且默认 size 16 vs 20 |

### 4.2 生成方案

**文件**：`nemotube/tools/design/sync-icons.mjs`

| 项 | 规格 |
|---|---|
| 输入 | `upstream.json` → `web/js/00-core.js`，解析 `const ICON_PATHS = { … };`（剥块注释，键=标识符，值=单引号字符串） |
| 输出 1 | `web/src/components/icon-paths.gen.ts`（生成物，勿手改）：`export const ICON_PATHS = { "close": "<path .../>", … } as const;` + `export const ICON_META = { source, rev, sha256, count }` |
| 输出 2 | 头部哈希与 `--check` 同上（见 3.2） |
| 安全校验（大声失败） | 每个路径串**必须**只包含白名单标签 `<path <circle <rect <line <polyline <polygon <g`（正则 `^<(path|circle|rect|line|polyline|polygon|g)\b` 逐段断言）+ 属性白名单（`d x y x1 y1 x2 y2 cx cy r rx ry width height fill stroke stroke-width stroke-linejoin stroke-linecap opacity transform`）；出现 `<script`/`on*=`/`javascript:` → exit 2。原因：消费端用 `dangerouslySetInnerHTML` |
| 消费端 `Icon.tsx` | 保留现有 API：`name`（类型 `IconName = keyof typeof ICON_PATHS \| LocalIconName`）、`size`（默认 20，不改）；**新增** `title?: string`。渲染：`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden={title ? undefined : true} role={title ? "img" : undefined} focusable="false"><title>{title}</title><g dangerouslySetInnerHTML={{__html: ICON_PATHS[name]}} /></g></svg>`——与基准 `icon()` 的输出形态一致（`currentColor` + 1.8 + round + 24 网格） |
| 命名映射 | **canonical = 基准键名**。16 个同名键一律改用基准图形（如 `close` 用 `M6.5 6.5l11 11M17.5 6.5l-11 11`）。NemoTube 独有 26 枚不进基准、进 `LOCAL_ICONS`（手写在 `Icon.tsx` 里或 `icon-paths.local.ts`），并各写一行理由 |
| 别名（一版过渡） | `ALIASES: Record<string,string>`：`gear→settings`、`warn→alert`、`chevD→chevronDown` 不再反着来（NemoTube 侧旧名保留）：`settings` 保留为 local，`alert` 保留 local；**只有两处需要别名**：NemoTube `alert` 语义 = 基准 `warn`（同一枚三角警示），NemoTube `settings` = 基准 `gear`（同一枚齿轮）→ 别名表 `{ alert: "warn", settings: "gear" }`（`ALIASES` 只增不减，阶段 3 清空）。`Icon.tsx` 的 `name` 仍接受旧名 |
| 缺失图标怎么办 | 只补小丑鱼**已有**的；需要新图标时：① 先查 `ICON_PATHS` 40 枚有没有语义接近的；② 没有 → 进 `LOCAL_ICONS`，必须同规格（24 网格 / 1.8 描边 / round / `currentColor` / fill=none，只允许 `starFill`/`stop` 这类实心例外）；③ 若将来规模大到要引第三方，**锁一个供给源**：Lucide（ISC 许可，24 网格、stroke 2 但可降 1.8、round 端点），路径经同一生成器进 `ICON_PATHS` 形态 —— **不混用第二个图标包**（团队 P0 第 1 条） |
| 图标库选型结论（团队 P0 第 1 条要求锁定） | **图标库 = 小丑鱼 `ICON_PATHS`（自绘 40 枚）为唯一来源，不引入第三方 npm 图标包**；扩展供给源候选 = Lucide（仅作路径来源，须经本生成器归一为 24/1.8/round/currentColor） |

### 4.3 影响面

| 影响 | 说明 |
|---|---|
| 16 枚同名图标换图形 | 视觉回归：`search` r6.4→7、`close` 端点微移、`play` 换直边三角 —— 用快照（`playwright` 或人工对 3 个关键页）比对；尺寸属性不变（`size` 由调用方传） |
| 26 枚 local 图标不动 | 阶段 1 不碰 |
| `title` 新增 | 现有调用方不传 `title` → 输出 `aria-hidden="true"`，行为不变；可顺手给 `.iconbtn` 补 `title`（阶段 3，属设计师/前端清单） |

---

## 5. 壳层 DOM / 类名契约

### 5.1 契约管什么、不管什么

| 管（写进 `docs/UI-CONTRACT.md`，测试可查） | 不管（各自 CSS 决定） |
|---|---|
| 骨架类名与**语义**：哪个类 = 哪个区域 | 具体 padding / 字号 / 圆角值 |
| 弹层唯一骨架 `.settings-scrim > .settings` 与 `role/aria`、关闭路径 | 面板在什么位置（居中 / 贴右）、宽高 |
| 变体词表：按钮 `.btn` + `.ok/.danger/.on`、图标键 `.iconbtn`、分段 `.seg > button` | 按钮高度 32 vs 28、图标 16 vs 18 |
| 主题三轴属性名与值域：`data-skin` / `data-theme` / `data-layout` | 皮肤色值（在 token 层） |
| 名称冲突裁决表（谁改名、改成什么） | 动画曲线、阴影 | 

### 5.2 映射表（小丑鱼选择器 | NemoTube 现有 | 目标）

| 小丑鱼（基准） | NemoTube 现有 | 目标（契约） | 动作 |
|---|---|---|---|
| `header.topbar` / `#topbar` | `header.topbar`（`Topbar.tsx`） | `.topbar` | 已一致；`#topbar` 是基准的挂载点 id，NemoTube 不需要 |
| `.layout`（侧栏+舞台的横排容器） | `.app` > `.vrail` + `.rail` + `.main` | `.app`(壳) > `.vrail` + `.rail` + `.main`(顶栏+舞台+nowbar 的列) | **NemoTube 更清晰**：基准是 `.layout{rail+stage}`，`.screen` 在 `.stage` 内。契约按 NemoTube 结构写成「`.app > .vrail + .rail + .main`」，并登记基准的 `.layout` 为等价体（不强行改基准） |
| `.rail`（300，`--rail-w`） | `.rail`（300，`--rail-w`） | `.rail` | 已一致；内部 `.rail-head` 语义不同（见 5.3） |
| `.rail-head` + `.rail-head-title` | `.rail-head`（标题「订阅」+ 添加键） | 契约只锁「`.rail` 的第一行是 `.rail-head`」；内部子节点各自定 | 登记差异，阶段 2 由设计师定视觉 |
| `.rail-search-row` > `.rail-search` > `.rail-search-input` | 无（搜索在顶栏 `.search-pill`） | 搜索位置 = **产品/设计师决策**（基准搜索在侧栏，NemoTube 在顶栏） | 记入「待拍板 D-3（或由设计师 spec 定）」；契约只预留 `.rail-search-row` 名，不强制本轮用 |
| `.stage` | `.stage`（`<section>`） | `.stage` | 已一致 |
| `.screen`（mpv 层矩形来源，永久节点） | `.player-overlay` / `.po-screen`（同名语义不同：一个是被 mpv 覆盖的透明洞，一个是覆盖态容器） | 契约：`.stage` 内的「视频矩形」元素用 `.screen`；`.player-overlay`（NemoTube 独有覆盖态）保留 | 登记等价映射，不改名（两者职责不同） |
| `.nowbar` > `.now-main` / `.now-ctl` / `.now` / `.now-prog` | `.nowbar` > `.now-main` / `.now-ctl` / `.track` | `.nowbar` 骨架（三段：主块 / 控制 / 轨道） | 改的代价低（同名已对齐 3/4）；`.track` vs `.now-prog` 登记等价 |
| `.settings-scrim` > `.settings` > `.settings-head` > `.settings-title` + `.iconbtn(.close)` + `.settings-body` | `.scrim.sheet-scrim` > `.sheet` > `.sheet-nav` + `.sheet-main` + `.sheet-close`（15:28 已重构为 `.settings-head` + `.settings-back`，`.sheet-close` 已删） | **统一成 `.settings-scrim > .settings`**（`.settings-head/.settings-title/.settings-body`） | **阶段 2 主工作**（见 5.4） |
| `.scrim`（纯遮罩，如 `#railScrim`） | `.scrim`（居中容器 + `padding:24px`） | `.scrim` = **纯遮罩**；带面板的用 `.settings-scrim` | **冲突，必须裁决**（见 5.3） |
| `.seg` > `button`（`.seg.icon-seg` 图标变体） | `.seg` > `.btn` | `.seg > button`（段项是裸 button；`.on` 表选中）；`.seg` 容器不变 | 阶段 2 改（`Stage.tsx` 两个图标键、`CommentDrawer` 排序） |
| `.view-row` > `.vbtn`（视图切换联体分段） | `.vrail` > `.vbtn`（图标轨按钮） | **`.vbtn` 归基准语义**（视图切换段项）；NemoTube vrail 的 36×36 图标键改 `.iconbtn` | **冲突，必须裁决**（见 5.3） |
| `.iconbtn`（32；`.rail .iconbtn` 36） | `.btn.btn-icon.btn-ghost` | `.iconbtn`（36 in rail，32 全局） | 阶段 2：新增 `.iconbtn` 类，`.btn-icon` 保留为等价别名→阶段 3 删 |
| `.btn` / `.btn.ok`（主）/ `.btn.danger` / `.btn.on`（选中） | `.btn` / `.btn-brand` / `.btn-danger` / `.btn-ghost` / `.btn.on` | `.btn`；主 = `.btn.ok`；危险 = `.btn.danger`；选中 = `.on`；`幽灵` = `.btn.ghost`（基准没有 → 提案 U-04 给上游加，或登记两仓并存） | 阶段 2 改 `.btn-brand→.btn.ok`、`.btn-danger→.btn.danger`；`.btn-ghost` 登记 |
| `.rb-railbar`（64 图标轨，`--vrail-w`） | `.vrail` | `.vrail`（NemoTube 名）—— 与基准 `.rb-railbar` 登记为等价（不撞名、语义同） | 不改；契约里写「等价体」 |
| `#settingsScrim` 等 5 个 `DRAWER_IDS` 外壳 id | 无 id（React 条件渲染） | 契约要求：抽屉壳**常驻挂载 + 只翻 `hidden`**，并给稳定的 `id`（`settingsScrim` 等），供 `:has(...:not([hidden]))` 与测试用 | 阶段 2 |

### 5.3 冲突裁决（3 条）

| # | 冲突 | 事实 | 裁决 | 代价 |
|---|---|---|---|---|
| C-1 | `.vbtn` | 基准 = `.view-row` 里的视图切换段项（`theme.css:777`）；NemoTube = `.vrail` 里的 36×36 图标键（`app.css:47`） | **基准词义优先**：`.vbtn` 给视图切换；NemoTube vrail 图标键改 `.iconbtn`（36×36 已是基准 `.rail .iconbtn` 的尺寸约定，天然一致） | 低：`Vrail.tsx` 3 处 className + `app.css` 3 条规则 |
| C-2 | `.scrim` | 基准 = 无面板的纯遮罩（`#railScrim`，移动端侧栏）；NemoTube = 居中容器（`flex; padding:24px`） | **分开**：`.scrim` 只做纯遮罩（`position:fixed; inset:0; z-index:var(--z-scrim)`）；带面板的容器一律叫 `.settings-scrim` | 中：`SettingsSheet/SearchPalette/Dialogs/AddSourceDialog` 4 处 JSX + `panels.css:73` 规则；改错一个就会出现「面板不居中/遮罩不铺满」 |
| C-3 | `.rail-head` | 基准 = 收起+外观两键那一排；NemoTube = 标题行「订阅」+ 添加键 | **不裁决**，契约只说「`.rail` 第一行是 `.rail-head`」，内部子节点各自定 | 无（登记差异）；若设计师要求视觉统一，走阶段 3 |

### 5.4 抽屉统一成 `.settings-scrim > .settings`

**目标骨架（两份仓共用，React 用 JSX 写）**：

```tsx
<div className="settings-scrim" id="settingsScrim" hidden={!open} onMouseDown={onScrimDown}>
  <div className="settings" role="dialog" aria-label="设置">
    <div className="settings-head">
      <span className="settings-title">设置</span>
      <button type="button" className="iconbtn" aria-label="关闭" title="关闭（Esc）"
              onClick={close}><Icon name="close" size={16} /></button>
    </div>
    <div className="settings-body">…</div>
  </div>
</div>
```

硬约束（写进契约并由 `contract.lint` 检查能查的部分）：

| 约束 | 原因 |
|---|---|
| 外壳**常驻挂载**，开合只翻 `hidden` | 让位选择器写成 `:has(.settings-scrim:not([hidden]))` 才成立；写 `.settings-scrim` 会让让位在关掉后一直生效（NemoTube 现有 `.stage-wrap:has(.drawer:not([hidden]))` 已是这个写法，保留） |
| `display` 必须挂在 `:not([hidden])` 上（`.settings-scrim:not([hidden]){display:flex}`） | React/Vue 都是「有 `hidden` 属性」→ UA 的 `display:none` 会被 `.settings-scrim{display:flex}` 盖掉 → 抽屉关着却挡点击 |
| 关闭只走 `closeSettings()`/`closeDrawer(id)` 单一函数（并派 `ui:drawerClosed` 类似事件）；Esc / 点 scrim 走同一函数 | 基准契约 `ui-contract.md §1`；NemoTube 现有 `actions.escape()` 逐层关已具备，不改语义 |
| 抽屉 id 进一张 `DRAWER_IDS` 清单（React 侧常量），`hideAll`/`closeTop`/`anyOpen` 共用 | **漏加的症状**：到点切/换页后抽屉还挂着（基准的原话） |
| 新弹层只准用这个骨架，不引第二种 | 「全站唯一弹层写法」；NemoTube 现有 4 种写法收成 1 种 + 3 个内部变体（`.settings.palette` / `.settings.dialog` / `.settings.drawer`） |

**NemoTube 4 种弹层的收口对应**

| 现状 | 目标 | 备注 |
|---|---|---|
| `.scrim.sheet-scrim > .sheet`（`SettingsSheet`） | `.settings-scrim > .settings`（`id="settingsScrim"`），内部 `.sheet-nav` 可保留为 local | 主改 |
| `.drawer`（`CommentDrawer`，常驻+`hidden`） | `.settings-scrim > .settings.drawer` + `id="commentScrim"` | `.drawer` 的贴右布局成为 `.settings` 的修饰变体 |
| `.scrim.palette-scrim > .palette`（`SearchPalette`） | `.settings-scrim > .settings.palette` | ⌘K 是 NemoTube 独有（基准搜索在侧栏），只统一外壳 |
| `.scrim > .dialog`（`Dialogs` 确认框）+ `.menu-scrim > .ctx-menu` | `.settings-scrim > .settings.dialog`；右键菜单 `.ctx-menu` 不纳入（基准也把它们分开：`气泡/浮层` 是另一类） | `.ctx-menu` 保留，契约登记 |

### 5.5 React / Vue / 原生 JS 的兼容边界

| 项 | 结论 | 说明 |
|---|---|---|
| `hidden` 属性 | React 写法 `hidden={bool}` 输出/删除该 attribute，与基准 `el.hidden = bool` 等价 | 唯一坑：CSS `display:flex` 会压过 UA `[hidden]{display:none}` → 必须写 `:not([hidden])`（见 5.4） |
| `:has()` | 保留使用 | 需 WebKit ≥ 15.4（macOS 12.3+）；小丑鱼已在用，同一宿主 Tauri/WKWebView，风险同一水位 |
| `data-tauri-drag-region` | React 原样透传（`<div data-tauri-drag-region />` 已有） | **不移植**基准的「`.rail-head button` 矩形上报原生拖动条」（`sendHeaderControls`）——那是小丑鱼原生 `DragStripView` 的专属逻辑，NemoTube 没有这条原生视图。登记为「边界外」 |
| `dangerouslySetInnerHTML` | 仅用于 `Icon.tsx` 的 `<g>`，数据来自生成物 + 生成器白名单校验 | 不做运行时 DOMPurify（引入依赖、且数据本地受控）；校验放生成期 |
| CSS 变量写内联 | 两边都允许 `style={{ ["--x" as string]: v }}` | 基准用 `documentElement.style.setProperty`；两边都别手写 `--rail-w` 以外的全局变量（`--rail-w` 是拖拽写内联的唯一例外） |
| 组件边界 | 契约只到「类名 + DOM 骨架 + 属性」，不到 CSS 文件 | 合并后可共用一个 `contract.md` + 两组 CSS |

### 5.6 文档化与保护

- **文件**：`nemotube/docs/UI-CONTRACT.md`（新）。章节：§1 弹层唯一骨架（抄基准 `ui-contract.md §1` 的口径，用 React 写法）· §2 壳层骨架树（`.app > .vrail + .rail + .main > .topbar + .stage-wrap > .stage + 弹层 + .nowbar`）· §3 变体词表 · §4 冲突裁决表（C-1..C-3）· §5 等价映射表（`.rb-railbar`≈`.vrail`、`.screen`≠`.po-screen`、`.track`≈`.now-prog`）· §6 主题三轴属性与值域 · §7 React/Vue/原生边界。
- **保护**：`contract.lint.js` 能用正则查的才进闸门：① `className="vbtn"` 只许出现在 `.view-row` 内（或干脆断言 `components/Vrail.tsx` 不再含 `vbtn`）；② `className` 含 `scrim` 的声明必须同时是 `settings-scrim` 或单独 `scrim` 且不带子面板（启发式：`scrim` 后紧跟 `</div>`）；③ 所有 `<Icon name="X"` 的 X ∈ 生成物 ∪ LOCAL 白名单。其余（视觉/布局）交给快照，不硬凑断言。

---

## 6. 迁移步骤、验收与回滚

### 6.1 阶段表

| 阶段 | 做什么 | 改哪些文件 | 验收命令 | 回滚 |
|---|---|---|---|---|
| **0 冻结基准** | 写 `docs/reviews/align-architect.md`（本文件）+ `docs/UI-CONTRACT.md`；记上游 `rev`（`git -C KaiTai-Live rev-parse --short HEAD`）；建 `tools/design/upstream.json` | 新增 3 个文件 | `test -f docs/UI-CONTRACT.md && test -f tools/design/upstream.json` | 删文件（纯新增，无运行时影响） |
| **1 tokens + 图标统一** | 写 `sync-tokens.mjs` / `sync-icons.mjs`；生成新 `tokens.css`、`icon-paths.gen.ts`；建 `tokens-ext.css`；删 `tokens-local.css`（先按 3.3 逐项处置）；`Icon.tsx` 改读生成物 + 加 `title` + `ALIASES`；`main.tsx` 改 import | `web/src/styles/{tokens.css,tokens-ext.css}`（+删 `tokens-local.css`）、`web/src/components/{Icon.tsx,icon-paths.gen.ts}`、`web/src/main.tsx`、`tools/design/{upstream.json,sync-tokens.mjs,sync-icons.mjs}` | `node tools/design/sync-tokens.mjs --check && node tools/design/sync-icons.mjs --check`；`cd web && npx tsc --noEmit && npm run build`；截图对比 3 页（列表/覆盖态/设置）10 组皮肤 × 2 明暗抽查 4 组 | `git checkout -- web/src/styles web/src/components/Icon.tsx web/src/main.tsx && rm web/src/components/icon-paths.gen.ts` |
| **1b 闸门** | 移植 3 条闸门 + 新写 `contract.lint.js`；挂 `verify.sh` 第 6 步 | `tools/design/design-gates/*`、`scripts/verify.sh` | `bash scripts/verify.sh`（6/6 全绿，基线如 3.5 表） | 删 `design-gates/` 并回退 `verify.sh` 一行 |
| **2 壳层类名/DOM** | C-1 `.vbtn`→`.iconbtn`（`Vrail.tsx`）；C-2 `.scrim` 拆分（4 个弹层组件改 `.settings-scrim`）；弹层收成 `.settings-scrim > .settings`（含 `id`、`hidden` 常驻，6 处 `aria-modal` 全删，见 §9.2 #5）；`.seg > .btn`→`.seg > button`；`.btn-brand→.btn.ok`、`.btn-danger→.btn.danger`；`index.html` 加 `data-layout="classic"`、`store.tsx` 写 `dataset.layout` + `resolveTheme()` | `web/src/components/{Vrail,SettingsSheet,CommentDrawer,SearchPalette,Dialogs,AddSourceDialog,Stage,Topbar,Nowbar,Rail}.tsx`、`web/src/styles/{app,panels,panels2}.css`、`web/index.html`、`web/src/store/{store.tsx,state.ts}` | `bash scripts/verify.sh`；`node tools/design/design-gates/contract.lint.js`；冒烟：5 个弹层开/关/Esc/点遮罩/焦点回归；`web/test` 加 `resolveTheme` 用例 | 按文件 `git checkout`（阶段 2 建议一个 PR 只做 C-1+C-2，另一个 PR 做按钮词表） |
| **3 组件样式与状态** | 按设计师 spec（T2）对齐：按钮 hover `translateY(-1px)` + `--shadow-card-hover`、focus-visible 环、输入框 36 高、胶囊 18–20 高、分段 28 高、空态三层结构、Toast 36/`--z-toast`；归位 `--radius-xs/sm` 用法、28px 字号、43 处裸 hex（`.g1-.g8` 改由 token/`color-mix` 生成）、紫系（`.g5/.a4/.a7`）按 P0 第 2 条替换；`.iconbtn` 补 `title`；清空 `ALIASES` | `web/src/styles/*.css`、相关 `components/*.tsx` | `bash scripts/verify.sh`（`tokens.lint` 基线逐项下调） | 逐项 PR，按文件回滚 |
| **4 合并时抽包** | 建 `packages/nemo-ui`：`tokens.css` + `icon-paths.ts` + `contract.md`；两仓改为依赖该包；删除两边的副本 | 新包 + 两仓 `package.json`/import | 两边 `verify` 全绿 + `packages/nemo-ui` 自带 `sync` 与 `gates` | 把 import 指回本地生成物（1 个 commit） |

**为什么这样分**：阶段 1 不动 DOM → 零组件回归风险，先把「单一事实源」做实；阶段 2 才动 DOM，且有阶段 1 的闸门看着；阶段 3 纯样式值、靠棘轮逐条降；阶段 4 依赖「合并」这个项目级决策，不提前做。

### 6.2 风险清单

| # | 风险 | 概率 | 影响 | 对策 |
|---|---|---|---|---|
| R-1 | 换源 `tokens.css` 后视觉变化（新增 `--color-ok/warn/danger-soft` 未被用 → 无变化；但 `--radius-card-in` 也未被用 → 无变化；唯一值变化是删 `tokens-local.css` 的 `--color-danger` 覆盖） | 中 | 中：danger 文字色 `#c5221f→#d93025`（都过 AA，但肉眼可辨） | 先跑 10 组皮肤中 4 组的截图对比；危险色决策交设计师（D-2）；不满意就保留覆盖 → 那就要回写上游（提案 U-05） |
| R-2 | `skin-palette.test.js` 换 `block(':root')` 后首次跑出红 | 低 | 中 | 3.5 已列「首次必实跑」；若红，只可能是选择器字符串不匹配（上游带引号 / 不带引号两种写法已在测试里区分），改测试的映射表，不改判据 |
| R-3 | 16 枚图标换图形 → 某些位置视觉重心偏移（如 `play` 直边 vs 圆角） | 中 | 低 | 阶段 1 后做 1 次截图比对；`size` 不变，密度问题交给设计师 |
| R-4 | 阶段 2 类名批改影响选择器（改漏一处 → 某块样式失效，不报错） | 中 | 中-高 | 一次 PR 只改一族（C-1、C-2 分开）；`contract.lint` + 冒烟（开 5 个弹层 + 截图）；CSS 改动用 `grep -c` 前后计数对账 |
| R-5 | `tokens-local.css` 回写上游需改小丑鱼仓库 | 中 | 低（本轮不做） | **本轮只提案不执行**。提案编号：U-01 新增 `--radius-key: 4px`（原拟的 `--radius-sm: 8px` 作废，设计师 T2 定稿）· U-02 深色 `--color-logo-bg` · U-03 z 轴收纳 6/7/8 · U-04 `.btn.ghost` · U-05 `danger` 值（若 D-2 选保留 `#c5221f`） |
| R-6 | 生成物 `icon-paths.gen.ts` 用 `dangerouslySetInnerHTML` | 低 | 中（XSS 面） | 生成期白名单校验（4.2）+ 数据本地受控 + 闸门断言不允许 `<script`/`on*` |
| R-7 | 闸门自己假绿（1.4 两个洞） | 高（不补的话） | 高 | 移植时**必须**带 `rawHexAnywhere` 与 `radiusTokenScale` 两项；首跑基线写进脚本常量 |
| R-8 | `icons.lint` 扩到 `.tsx` 后误伤（JSX 文本里的 `→`、`⌘`、`Generate` 的类型断言等） | 低 | 低 | 白名单沿用上游（含 `⌘⇧⌥⌃↑↓←→①②③–—…·`）；误伤就按上游做法加白名单并写理由 |
| R-9 | 布局轴值域 `native` vs `classic`（D-1）不统一 | 中 | 中（合并时布局 CSS 全不匹配） | 建议现在改成 `classic`（阶段 2 顺手）；如暂不改，则写 `toCssLayout()` 映射并在契约登记 |

**性能/安全/合规（一句话各一条，本轮无新增面）**：首屏 CSS 增量 ≈ 0（`tokens.css` 7872B → 约 9KB，多 3 条 soft token 与 1 条 radius）；无新运行时依赖（脚本只在开发期跑）；不新增采集字段、不改存储区域、不动 IPC 契约（37 命令 / 7 事件）；无数据库变更，故 RPO/RTO 不适用（由既有 `docs/DATA-MODEL.md` 覆盖）。

---

## 7. 本轮该做的最小集合（可直接派单）

> 只列「现在就能落、且不改业务行为」的 10 条。带 ★ 的是闸门/生成物，其余是文档与脚本。

| # | 事项 | 文件（新增 N / 修改 M / 删除 D） | 验收 |
|---|---|---|---|
| 1 | 本报告（已交） | `docs/reviews/align-architect.md` N | 文件存在 |
| 2 | 上游指针（含 `expectDesignVersion: "1.2"`） | `tools/design/upstream.json` N | `node tools/design/sync-tokens.mjs --check` 可读 |
| 3 | ★ 令牌同步脚本（白名单选择器、哈希头、`--check`、幂等、失败 exit 2） | `tools/design/sync-tokens.mjs` N | 连跑两次 `sha256` 相同 |
| 4 | ★ 生成 `tokens.css`（换源，补上 `--color-{ok,warn,danger}-soft` 与 `--radius-card-in`） | `web/src/styles/tokens.css` M | `--check` 0；`skin-palette.test.js` 220/220 |
| 5 | 清空 `tokens-local.css`：建 `tokens-ext.css`（`--font-rounded/--font-mono/--topbar-h/--nowbar-h/--focus-ring-*/--drawer-inset/--z-overlay/--z-drawer/--z-error` + dark `logo-bg` 2 条）；删 `tokens-local.css` 与 `main.tsx` 的 import | `web/src/styles/tokens-ext.css` N、`tokens-local.css` D、`web/src/main.tsx` M | `tokens.lint` `undefinedVar 0`；`--color-danger` 无本地覆盖（D-2 未定时先保留一行并标 TODO） |
| 6 | ★ 图标同步脚本（生成 + 白名单校验 + `--check`）→ `icon-paths.gen.ts`；`Icon.tsx` 改读生成物 + 加 `title` + `ALIASES`（`alert→warn`、`settings→gear`）+ `LOCAL_ICONS`（26 枚） | `tools/design/sync-icons.mjs` N、`web/src/components/icon-paths.gen.ts` N、`web/src/components/Icon.tsx` M | `--check` 0；`tsc --noEmit` 绿；`Icon name` 全类型通过 |
| 7 | ★ 3 条闸门移植（改路径 + 2 个新检查项 + 基线：`rawHex 18 / rawHexAnywhere 43 / offScaleFont 1 / radiusTokenScale 2 / offGridSpace 0`） | `tools/design/design-gates/{tokens.lint.js,skin-palette.test.js,icons.lint.js}` N | 三条各自 exit 0；故意改一个值能变红（反向验证各 1 次） |
| 8 | ★ `verify.sh` 第 6 步（2 个 `--check` + 3 条闸门 + 可后补 `contract.lint`） | `scripts/verify.sh` M | `bash scripts/verify.sh` 6/6 全绿 |
| 9 | 壳层契约文档（骨架树 + 弹层唯一写法 + 变体词表 + C-1/C-2/C-3 裁决 + 等价映射 + 主题三轴 + React/Vue 边界） | `docs/UI-CONTRACT.md` N | 前端能据此改阶段 2；`docs/DESIGN.md §7` 补一句指向本文 |
| 10 | `docs/DESIGN.md` 勘误（§7「本地手改会被冲掉」改为「已由 `tools/design/sync-tokens.mjs` 接管，`tokens.css` 勿手改」；§1.3 圆角 4/8 两档在处置前标「待归位」） | `docs/DESIGN.md` M | 两份文档不再互相矛盾 |

**不在本轮（阶段 2 起）**：改任何 `components/*.tsx` 的 DOM/类名（C-1/C-2 之外）、归位 `--radius-xs/sm` 用法、替换 43 处裸 hex / 紫系渐变、`.g1-.g8` 改 token 化、小丑鱼仓库任何写入。

---

## 8. 需要拍板的决策点（≤3，回 team-lead 发决策卡）

| # | 问题 | 选项与代价 | 我的推荐 |
|---|---|---|---|
| D-1 | 布局轴取值 `native` 要不要改叫 `classic`（与上游 `data-layout=classic` 对齐）？ | ① 改 `classic`：`state.ts` 默认值 + mock 校验 + `DATA-MODEL.md` 各 1 处，旧 settings 要兼容读 `native`（代价低，一次迁移）· ② 不改，写 `toCssLayout()` 映射（代价：永远多一层翻译，合并时必补） | **① 改**（阶段 2 顺手做，带兼容读） |
| D-2 | `danger` 文字色取上游 `#d93025` 还是保留 NemoTube 的 `#c5221f`？ | ① 回归上游（删本地覆盖；两值都过 AA，`#d93025` 白底 4.83:1）· ② 保留 `#c5221f` 并建提案 U-05 回写小丑鱼（代价：改上游要重算 10 组 × 22 条 + ΔE） | **① 回归上游**，除非设计师指出 NemoTube 的某处 tint 底上 `#d93025` 不达标 · **已定：② 保留 `#c5221f`（2026-12-22），U-05 回写上游 default** |
| D-3 | 搜索放哪：跟基准搬进侧栏（`.rail-search-row`）还是留在顶栏 `.search-pill`？ | ① 搬侧栏：与基准结构一致，顶栏腾出空间（代价：`Topbar.tsx`/`Rail.tsx` 各改一处，⌘K 面板保留）· ② 留顶栏：NemoTube 浏览器式布局更自然（代价：与基准结构不一致，合并时两种搜索入口并存） | **已定（设计师 T2）：① 搬侧栏**。基准顶栏 1280 实测只有 `.brand`（0 控件）；搜索是 `.rail-search` 275×36。⌘K `.palette` 基准无对应物，保留为增量但壳走 `.settings.palette`（见 §9.3） |

---

## 9. 补记（2026-12-22 · 回应 PM 的两点，契约口径）

> 触发：PM 实测 `settings.shell.layout` 是死字段（`state.ts:55` 写死 `"native"`，`<html>` dataset 只有 `skin/theme/themeMode`，全仓 0 读取），且设置要从 840×620 模态改成内容区整页视图；PM 提议收成单一 `closeDrawer()` + 一张 Esc 顺序常量表，问要不要预留 `drawerIds` 清单。
> 基准依据：`00-core.js:244-280`（`closeDrawer` 是纯 DOM 复位：摘 `body.settings-view` + `[aria-pressed]`）、`00-core.js:280`（`DRAWER_IDS` 5 项）、`00-core.js:409-428`（`anyDrawerOpen` / `closeTopDrawer` / `hideAllDrawers` 三个消费方）、`17-settings-ui.js:225-262`（`syncSettingsViewState`：视图互斥 + `body.settings-view` 唯一开关）、`50-bindings.js:143-155`（Esc：流信息 → 抽屉 → 退全屏）；实测基准全仓 **0 个 `aria-modal`**，抽屉模板只写 `role="dialog" aria-label`。

### 9.1 `settings.shell.layout` 的处置口径

| 决定 | 内容 | 理由 / 代价 |
|---|---|---|
| 字段**保留**，不删 | 它是 `settings.json` v1 的既有键（`DATA-MODEL.md:58`）。删键要动 `schema_version` 与迁移，比留着一个未激活的枚举贵 | 代价低 |
| **不补 `tv`** | 基准 `tv` 背后是 `19b-tv-mode.js` 985 行的十尺交互；NemoTube 没有对应物，把 `tv` 加进类型就是「声明了却没有消费者」的假能力（违反能力缝三角：有定义无实现无消费者） | `LayoutMode = "classic" \| "focus" \| "cinema"` |
| 值域**改词**：`native` → `classic` | 与上游 `01-settings.js:99` 的 `LAYOUTS = ['classic','focus','cinema','tv']` 对齐；否则合并时 `html[data-layout=classic]` 选择器全不匹配 | 见下「归一化落点」 |
| 归一化**只落一处**：`parseSettings` hydrate（`state.ts:91-104`） | 读旧值时 `native → classic` 并写回（与基准 `if (LAYOUTS.indexOf(settings.layout) < 0) settings.layout = 'classic'` 同一手法）；**产物 state 只含 canonical 值，不留运行时映射层**（对应纪律「默认值必须是显式 resolve」） | 改一处；不留翻译层 |
| 写 `data-layout` 到 `<html>` | 与 `skin/theme` 在同一个 effect 里输出（`resolveTheme()` 顺带返回 `layout`）。M1.5 NemoTube 只有 classic，故 `data-layout` 恒为 `classic` —— **零视觉变化**，但契约/选择器/测试从此有落点 | 零行为变更；与 D-1 推荐一致 |
| 时机 | 若项目决策「M1.5 不激活布局轴」：**只做后两件零变更的事**（hydrate 归一 + 写 `data-layout=classic` + `index.html` 静态初值），不在 UI 开任何布局开关 | 不做的话，阶段 2/合并时补一层映射，白付一次 |

### 9.2 设置视图化与 `closeDrawer` / `DRAWER_IDS` 口径

| # | 裁决 | 依据与代价 |
|---|---|---|
| 1 | **弹层与视图是同一个骨架的两种态**，不拆两套 DOM。外壳恒 `.settings-scrim > .settings`（常驻挂载 + 只翻 `hidden`）；「视图态」由**基准同名类 `body.settings-view`** 作为 CSS 唯一开关（不用自造的 `data-view`）；同一时刻只允许一个 shell view（设置 / 评论 / 搜索互斥，开一个先关另一个） | 合并时 CSS 选择器可直接复用；`body.<x>-view` 是全局态，必须由单一出口加/摘，否则残留 |
| 2 | **单一出口 `actions.closeDrawer(id)`**（同意 A11）。实现：`dispatch({type:'drawer/close', id})` → reducer 清对应 `ui` 字段；**`body.settings-view` / `dataset.*` 的写在 store 的同一个投影 effect 里按「`drawerId → body 类」表**统一同步（不在组件里各写一份 `classList`） | React 没有「DOM core」，所以「DOM 复位跟着 closeDrawer 走」这条基准纪律在 NemoTube 的等价物 = 「DOM 复位跟着 store 的投影 effect 走」。代价：多一个映射表（4 条，见 3） |
| 3 | **要预留清单，但它是编译期常量，不进 state**：`export const DRAWER_IDS = ['dialog','menu','palette','addSource','settings','comment'] as const;`（**数组顺序 = Esc 关闭优先级，与现 `escape` reducer 的 if 链一致**）；配 `type DrawerId = typeof DRAWER_IDS[number]` 与 `openDrawers(state): DrawerId[]` 选择器；`Esc`/`hideAll`/`anyOpen` 三个消费方共用 —— 与基准 `DRAWER_IDS` 的三个消费方（`closeTopDrawer`/`hideAllDrawers`/`anyDrawerOpen`）同构 | 防漏：用 `Record<DrawerId, (s)=>boolean>` 写映射，新增 `DrawerId` 不补映射就 **TS 编译报错**（比基准靠注释守着强）。不进 state 的原因：它不是数据，是可枚举的能力清单 |
| 4 | `play.overlay` / `error` / 退出全屏 留在 Esc 链尾，**不进 `DRAWER_IDS`** | 基准同样把它们排除在 `DRAWER_IDS` 之外（`50-bindings.js` 的 Esc = 流信息 → 抽屉 → 退全屏）；NemoTube 现有 escape 链尾逻辑保留 |
| 5 | `aria-modal` **全仓归 0（6 处全删，含 `ErrorPanel`，不设例外）**；保留各 `role`（`dialog` / `alertdialog`）+ `aria-labelledby/describedby/aria-label` + 关闭键 `aria-label`；焦点行为现状保留（打开移焦） | 实测基准 `web/js` + `web-next/src` **0 个 `aria-modal`、0 个 `alertdialog`**，且基准刻意避开模态（`19z-cinema-help.js:82`：从 `showModal()` 改 `show()`，因为模态会把文档其余部分置为 `inert`）。NemoTube 6 处清单：`SettingsSheet.tsx:38`、`SearchPalette.tsx:230`、`AddSourceDialog.tsx:42`、`Dialogs.tsx:156`（确认框，`alertdialog`）、`Dialogs.tsx:210`（改名框）、`ErrorPanel.tsx:53`（`alertdialog`）。**判据是「声明必须与实现一致」**：6 处都没有背景 `inert`、也没有焦点陷阱（`Dialogs.tsx:56-69` 的 Tab 循环只属于右键菜单 `ctx-menu`），而 `ErrorPanel` 只盖 `.stage-wrap`（`rail`/`topbar`/`nowbar` 仍可操作，`DESIGN.md §3` 明文），`aria-modal="true"` 会让读屏把**可操作**的其余区域藏掉 → 是假声明，6 处都必须删。**真模态另立**（不靠 aria 属性假装）：确需时用原生 `<dialog>.showModal()`（自带 `inert` + 焦点收束）或自建焦点陷阱 + 背景 `inert`，一次做完；验收口径与 PM 一致 = **全仓 `aria-modal` 0 处**，无例外 |
| 6 | nowbar 让位 **纯 CSS**：`body.settings-view .nowbar {...}`，**不在 JS 里隐藏 DOM** | 避免「React 状态 + CSS」两处真相；也让「视图态」只有一个开关 |
| 7 | 影响面：`state.ts`（escape reducer 改查表 + hydrate 归一 + `DRAWER_IDS` 常量）、`DATA-MODEL.md`（补 `DRAWER_IDS` 说明 + `layout` 值域勘误）、`docs/UI-CONTRACT.md` §2 增「shell view 开关表」；`web/test` 补 3 例（Esc 顺序 / closeDrawer 单出口复位 / `native→classic` 归一） | 现有 5 步 verify 的契约闸门不引用这些符号（实测 0 处），改动不扩面 |

**给 PM 的两句话结论**：`layout` 字段留着、值域改 `classic`、在 hydrate 一处归一、M1.5 只写 `data-layout=classic` 不激活任何开关；`DRAWER_IDS` 要建，是常量 + 联合类型 + 一个 `openDrawers()` 派生选择器（顺序即 Esc 优先级），三个消费方共用；`closeDrawer(id)` 单出口保留，DOM 复位统一在 store 投影 effect 里做；`aria-modal` 删掉。

### 9.3 设计师 T2 回填（2026-12-22 · 口径定稿，已同步 `docs/UI-CONTRACT.md`）

| # | 回填项 | 我采纳后写进契约的口径 | 需要谁动 |
|---|---|---|---|
| 1 | **4.38 口径纠正** | 原写「禁止 brand-soft 9% 底 + brand 字」**不准确**：实测 4.98(叠 surface) / 4.60(叠 bg) / 4.53(叠 shell-wash 顶) 均过 AA，**只有叠 `--color-sidebar` #eeeff2 = 4.38**。契约改为「**选中态禁止落在 `--color-sidebar` 上**」，P0-1 换 shell-wash 后配方自动合规 | 契约已改（§5 第 1 行）；设计侧 P0-1 |
| 2 | **D-3 定稿 = rail** | 契约 §2.1 骨架去掉「待 D-3」、§2.2 该行改「定稿 + 阶段2」并补基准实测规格（275×36 / `--radius-btn` / bg `--color-bg` / border `line-strong` / input 13px / `:focus-within` brand）；新增一行 `.settings.palette`（NemoTube 增量：bg `--color-bg`、radius 16、浅色无 border、dark 1px line） | 阶段 2：`Topbar.tsx` 去 `.search-pill`、`Rail.tsx` 加 `.rail-search-row` |
| 3 | **圆角 / 裸 hex / z 归位** | 契约新增 §5.1「token 词表变更」：`--radius-sm` **本轮删**（原 7 处 + `panels.css` 2 处已迁，**现剩 3 处**全在 `app.css:76,245,298`；定义等归零同 PR 删）、`--radius-xs` **本轮保留原名**（原 11 处 → `panels2` 7 处已迁，**现剩 4 处** `app.css:151,158,171,185`，仅 ≤20 高键帽/徽标）、改名 `--radius-key: 4px` 与回写上游（**U-01**）**放阶段 3**；`z-index` 字面量 5 处：`1`×3 + `.card-fav` → `--z-raised`，`.sheet-close` → `--z-sticky`(5)（设计师回归，见本表第 6 行）；`--z-overlay/drawer/error` 设计对齐后**拟删**（抽屉走 `.settings` 壳 60/100）；裸 hex 43 = 10 豁免 + 33 归位，紫系 `.g5/.a4/.a7` 必改 | 阶段 3：CSS 归位；U-01 编号已改（`align-architect.md` §3.3/§6.4 同步） |
| 4 | **`--vrail-w` 覆写方式** | 采纳：`tokens-ext.css` 的 `:root{--vrail-w:64px}` 应改 `@media (min-width:961px){:root{--vrail-w:64px}}`（基准 960 实测 vrail=0、rail x=0 w=236；NemoTube `tauri.conf.json:19-20` `minWidth:960` 已核实）。**该文件属 pipeline 产出，我只转达不动手** | pipeline |
| 5 | **图标 3 条 P2 + size 目标** | 采纳：`chevronDown` 别名到 `chevD`（同名不同形）；`playOutline` 仅行内入口、传输键一律实心 `play`；`palette` 3 个 `fill=currentColor` 圆 + `contrast` 半圆改描边（基准实心例外只有 play/pause/stop/starFill/ai 小星）；size 现状 12 档（10/12/14/15/16/18/20/22/24/28/30/40）→ 目标 **16/20/24** | pipeline（`sync-icons` 与 `Icon.tsx` 调用点） |
| 6 | **设计师回归两问（2026-12-22）** | ① `z-index:2 → 1`：`app.css:237 .card-fav` 安全（`.thumb{isolation:isolate}` 堆叠上下文内、DOM 末子节点）→ `--z-raised`；`panels2.css:156 .sheet-close` 是 DOM 首子节点、将来会被 sticky 后代反超 → 我裁决取 `--z-sticky`(5)；**但该节点已于 15:28 随 `SettingsSheet` 重构为 `.settings-head` + `.settings-back` 消失，裁决留档不执行**（现存 z 字面量以第 7 行为准）。② **D-2 `#c5221f` 保留且其它场景全过**（on surface 5.80 / on bg 5.32 / 白字 on danger 5.80 / toast 5.32 dark 6.29 / `.rail-src.warn.on .cnt` 5.80）→ U-05 回写上游无障碍；**新增淡底底色约束进契约 §5**：淡底只叠 `--color-surface`（4.77–5.45 ✓），`--color-bg` 上的 danger 改 surface 实底 + danger 字（4.88–6.50 ✓），`--color-surface-2` 不放淡底，graphite 深色 danger 淡底字改 `--color-ink`；本轮命中 `.c-heart`（已改：`panels2.css:111-114` surface 实底 + danger 字，原 4.40/4.20 已消除） | frontend-overlay（`.c-heart` + `.sheet-close` 取 `--z-sticky`）、frontend-core（chip 淡底 + `.card-fav`）；契约已更新 |
| 7 | **设计师补正（15:45）** | ① **`.toast-stack` 的 z 是唯一例外**：基准 `.toast` = `z-index:90`（`theme.css:3217`），toast 在遮罩（100）**之下**；`--z-toast:940` 是上游给 `.upd-strip`/`#updDlg` 的。NemoTube `panels.css:114` 归位前就用 `var(--z-toast)`（既有偏差，非本轮引入）→ **裁决回到 `90` 字面量 + 契约登记例外**（lead 已同意，overlay 撤 940）；阶段 3 增设 `--z-toast-bar: 90` 回写上游；禁止「顺手改成 `--z-toast`」。**支撑理由（设计师核过基准三层）**：基准层级序 = 视图 60（`theme.css:5445-5455`）＜ toast 90（`:3217`）＜ 弹窗 100（`:1606-1610`）；本仓设置视图 scrim 已降为 `--z-pip:60`，toast 90 仍可见。**唯一被挡场景**：评论抽屉（scrim 100 + 右侧 520 面板压住右下 toast）→ 命中 `CommentDrawer.tsx:181`「已复制评论文字」→ 改**就地反馈**（`.c-copy` 自身切「已复制」约 1.5s + `aria-label`）；弹窗内校验 toast 改行内 `.form-err`（`AddSourceDialog.tsx:92` 已有先例），`SearchPalette.tsx:174` 已在 toast 前 `closeDrawer("palette")` 无需改。已写入契约 §5「反馈层级」。② z 字面量 15:45 实测只剩 1 处（`app.css:237 .card-fav` 2 → `--z-raised`），另 4 处已换 token（`panels.css:30/36` → raised、`panels2.css:8` → scrim、`:161` → pip）。③ **淡底不叠 shell-wash**：叠 rail/topbar 的 6% brand-to 带实测 4.36–4.47 ✗（深色 graphite 3.87 / paper 4.34 ✗），叠旧 `--color-sidebar` 4.18 ✗ → `rail-foot` 等非纯 surface 背景上的状态徽标一律 `--color-surface` 实底 + 状态色字（4.88–9.20 ✓）；另纠正「over bg 4.70」的算法：12% danger 叠 `--color-bg` 实为 **4.40** | frontend-core / frontend-overlay（`.rail-foot` chip、`.toast-stack` z 回 90）；契约 §5 + §5.1 已更新 |
