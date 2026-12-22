# NemoTube · DESIGN.md —— tokens 之外的用法约定

| 项 | 内容 |
|---|---|
| 版本 | v1 · 2026-12-22 · 设计师 颜好看（随 `docs/reviews/design-m1.md` v1 出） |
| 定位 | `web/src/styles/tokens.css` 是**唯一色源**（小丑鱼 v1.2，自动生成，勿手改）。本文件只写"**怎么用**"：刻度、语义色四件套、z 阶、断点、动效、禁用清单。 |
| 硬约定 | 前端拿到本文件后不需要再问"这里该多少 px"。写不出值的，就是本文件缺了 —— 找设计师补，不要就地拍一个。 |
| 现状 | 本文的值为**目标值**。当前 `app.css/panels*.css` 有 46% 间距、12 处字号、16 种圆角值脱板（见评审 §7），按本文归一。 |

---

## 1. 四组刻度（前端只准用这些值）

### 1.1 间距 —— `4 / 8 / 12 / 16 / 20 / 28`（token `--sp-1…--sp-6`）+ 一个例外 `2`

| 值 | 用在哪 | 例子 |
|---|---|---|
| 2 | 只用于**贴边的细缝**：图标与文字、行与行之间的紧贴（不是布局间距） | `.titleText { gap: 2px }`、`.list-wrap{gap:2px}` |
| 4 | 同组控件内、badge 与文字 | 卡内行距 |
| 8 | 控件之间、列表行内 padding | `.rail-body{padding: 4px 8px}` |
| 12 | 区块内分组、按钮水平 padding | 顶栏 gap |
| 16 | 容器左右安全边、顶栏水平 padding | `.stage-inner{padding-inline:16px}` |
| 20 | 浮层内边距、设置分区 | `.err-card{padding:20px}` |
| 28 | 弹层底部/大留白 | `.stage-inner{padding-bottom:28px}` |

**不合法**：`5 / 6 / 7 / 9 / 10 / 11 / 14 / 18 / 22 / 24 / 26 / 38`。现状里 10px（44 处）、6px（30 处）、14px（17 处）要归到最近刻度（10→8/12，6→4/8，14→12/16）。

### 1.2 字号 —— 7 档，一档一个用途（`font-size` 只准引用变量）

| token | px | 字重 | 行高 | 只准用在这 |
|---|:--:|:--:|:--:|---|
| `--text-title` | 22 | 700 | 1.4 | 页面/视图主标题、覆盖态视频标题（`.stage-h h2`、`.po-title`） |
| `--text-brand` | 18 | 700 | 1.4 | 弹层标题（对话框、错误卡） |
| `--text-now` | 15 | 700 | 1.4 | 顶栏标题、抽屉标题、空态标题、搜索输入 |
| `--text-body` | 14 | 400 | 1.65 | **长中文正文**（错误说明、表单说明、评论正文按 14 起） |
| `--text-page` | 13 | 600/400 | 1.4（标题）/1.6（正文） | 列表行标题、rail 项、按钮、表单、表项 |
| `--text-meta` | 12 | 600/400 | 1.5 | 副标、来源名、时间、元信息行（**信息型文字的默认下限**） |
| `--text-micro` | 11 | 700 | 1.4 | 只给**短标签**：角标数字、kbd、时长、徽标（≤4 个字） |

**不合法**：`9 / 10px`（当前 9 处硬编码）、`28px`（用 `.kv` 类 + 变量或在组件内联时说明用途）、`clamp()` 直写（放回组件注释并标为一次性）。
**中文字距一律 `0`**；负字距只准加在拉丁/数字容器上（`.mono`、`.kbd`）。禁止给中文标题负字距（当前 6 处，实测 −0.33px @22px）。
**行高**：中文正文 1.6–1.8；标题 1.35–1.4；不得低于 1.3。

### 1.3 圆角 —— 4 / 8 / 10 / 14 / 16 / 999（6 个，按角色）

| 值 | 角色 | 组件 |
|---|---|---|
| 4 | 微标 | `.kbd`、`.badge-gone`、`.c-pin`、`.c-heart`、`.dur`、`.tag-exp` |
| 8 | 小控件（≤30px） | `.ctx-item`、`.rail-more`、`.now-thumb`、`.pal-thumb`、`.err-detail` |
| 10 `--radius-btn` | 按钮 / 输入 / 列表项 / rail 项 | `.btn`、`.input`、`.rail-item`、`.domain`、`.vrow .thumb` |
| 14 `--radius-card` | 卡片 / 行 / 小浮层 | `.vrow`、`.vcard`、`.ctx-menu`、`.skin-card`、`.thumb` |
| 16 `--radius-player` | 弹层 / 播放面 | `.dialog`、`.sheet`、`.palette`、`.err-card`、`.po-screen`（`.drawer` 贴边不留圆角） |
| 999 `--radius-pill` | 药丸 | `.chip`、`.cnt`、`.search-pill`、`.track`、`.switch` |

**不合法**：`1/2/3/6/7/9/12` 之类孤立值（当前 16 种取值）；`50%` 只给圆形（头像、圆点、spinner、switch knob）。

### 1.4 容器宽 —— 全站一个主列 **940px**，例外只有表里这 4 个

| 区 | 宽 | 说明 |
|---|---|---|
| `.stage-inner` | **940**（居中，左右 16 安全边） | 列表/网格/空态/骨架全部在这条线上 |
| 顶栏 / Nowbar | 全宽（不设 max-width） | 例外：两端贴窗口 |
| 覆盖态内容 | `min(100%, 820)` 居中 | `.po-screen` / `.po-info` |
| 抽屉 | `min(360px, 94%)` | 贴右；打开时覆盖态让位 `--drawer-inset: 368px`（360 + 8 间隙） |
| 覆盖态 · 全屏态 | 占满 stage-wrap，**底边让 nowbar 60px** | 全屏只有这一种语义：放大 `.po-screen` 矩形（不再整壳全屏）；退出路径必须留在 GUI 里（nowbar 的「退出全屏」＋ Esc） |
| 设置弹层 | `min(840px, 100%)` × `min(620px, 100%)`，左导航 190 | – |

**宽屏（≥1600px）**：主列放宽到 **1120**，且顶栏内容包进同宽容器（现状 2560 下主列左右各 628px 空白、顶栏控件与内容列脱节）。
**最小窗口 960×620**：任何一区都不许出现"内容宽 0"；Nowbar 塌陷阈值见 §5。

---

## 2. 语义色四件套（背景 12% + 文字用本色；缺一件就会被自创色顶替）

| 语义 | 文字色 | 底（**不透明，mix 到 `--color-surface`**） | 对比度 light（tint / plain） | 用在哪 |
|---|---|---|---|---|
| **info** | `--color-brand` #b8400a（**由品牌色兼任**，不引入第四色） | `color-mix(in srgb, var(--color-brand) 9%, var(--color-surface))` | 4.88 / 5.11 | 提示条、解析中、品牌软底 |
| **success** | `--color-ok` #137333 | `color-mix(in srgb, var(--color-ok) 12%, var(--color-surface))` | 5.00 / 5.47 | 直连正常、已保存 |
| **warning** | `--color-warn` #8a5a00 | `color-mix(in srgb, var(--color-warn) 14%, var(--color-surface))` | 4.86 / 5.44 | 延迟高、未配置、实验档 |
| **danger** | `--color-danger` **#c5221f**（#d93025 不达标 → 评审 §4-4；暗色 `#ff5c5c` 不动，12% tint 全过 4.91–5.51） | `color-mix(in srgb, var(--color-danger) 12%, var(--color-surface))` | 4.75 / 5.32 | 失败、删除、代理不通、yt-dlp 缺失 |

**为什么底写成「mix 到 surface」而不是 `N% transparent`：透明底的对比度随基底变，alpha 却是按 surface 定的。** 实测 `danger #c5221f` 12% **透明**底：surface 4.75 ✓ / bg 4.40 ✗ / sidebar 4.16 ✗。所以带 tint 的底一律不透明地 mix 到 `--color-surface`（4.75–5.00，摆在哪都成立）；只有确认底就是 surface 的卡内元素（`.err-ic`、`.c-heart`、`.pal-err`、`.form-err`）才可用透明 alpha。
透明 alpha 的基底上限（文字=本色，底=`color-mix(同色 N%, transparent)` 叠在该基底，**实测最大 N**）：

| 语义（字色） | on surface | on bg #f5f5f7 | on sidebar #eeeff2 |
|---|:--:|:--:|:--:|
| brand #b8400a | 14% | 9%（4.51，已到顶） | 5%（brand-soft 5% = 4.56 ✓） |
| ok #137333 | 18% | 13% | 10% |
| warn #8a5a00 | 19% | 13% | 10% |
| danger #c5221f | 15% | 10% | 7%（实用取 6% = 4.61 ✓） |

sidebar 上两处小 chip（`.chip-danger`、`.rail-src.warn .cnt`）已按 **6% 透明底** 落（4.61 ✓，余量 2.4%）——保留，别再切回 12%；想保留 12% 观感就换不透明 `12% mix surface`（4.75），不要为此加第二个 danger 文字色（5 皮肤 × 明暗 × 第二色 = 10 个值要维护）。

规则：**任何带色底 + 带色字**的组合，文字色必须是本色（不加深/不变浅），实测 ≥4.5:1；不达标就换基底/降 alpha，不许降透明度凑。
选中态（`rail-item.on` / `vrow.on`）：底不要用 `brand-soft` 9% 再叠 brand 字（4.38 ✗）——用 `--color-surface` 抬一级（5.56 ✓）或 brand-soft 降到 5%（4.56 ✓）。选中行里的元信息文字换 `--color-ink-2`（7.11 ✓，现状 4.39 ✗）。
强调色配额：**一屏 ≤2 处实底 + ≤3 处文字**（现状 14 处文字 / 2 处实底；「新」建议改为 `ink-2` + 4px 圆点，或由 rail 计数承担）。
`rgb(135,138,141)` 类中性色上，`--color-ink-3` 是**元信息下限**：只准叠在 bg/surface/sidebar 上，不得叠在 brand-soft/danger-soft 等 tint 底上。

---

## 3. 五区尺寸与 z 阶（写死，不许就近取值）

| 区 | 尺寸 | 变量 |
|---|---|---|
| 域轨道 `.vrail` | 64px 宽，图标钮 36×36，域块 48×51，域标签 11px | `--vrail-w` |
| 订阅轨 `.rail` | 300px（≤1040 → 264）；项 32 高；头 padding `14 14 8 16` | `--rail-w` |
| 顶栏 `.topbar` | 52 高，左右 16；搜索胶囊 34 高；主按钮 32 高 | `--topbar-h` |
| Stage | 弹性，主列 940 居中；行 101.5（= 缩略图 152×85.5 + padding 8）；≤1080 → 行 88（缩略图 128×72） | – |
| Nowbar | 60 高；主块 250；轨道 ≥120（960 下）；传输键**视觉** 30×30（主播放 34×34）＋ **可点高 44**（`.nowbar .btn{position:relative}`、`.nowbar .btn::before{inset:-7px 0}`、`.main-play::before{inset:-5px 0}`——只纵向扩，不横向扩，否则与邻键 gap 2 重叠互相抢点） | `--nowbar-h` |

**传输键不提到 34/38 视觉（frontend 反馈，接受）**：960 下 now-main 撑到 632，按钮长到 38 会把 `.track` 压到 <120（评审改-3 的下限）——改-3 要的是「轨道不被压没」而不是「按钮变大」。所以视觉维持 30/34，用 `::before` 把可点高做到 44（✅ WCAG 2.5.5 高度），34/38 视觉留作 ≥1180 的 P2（宽屏轨道有余量时再上）。

| 层 | z | 用 |
|---|:--:|---|
| 配合/贴近 | 1 | 缩略图内生元素（`.dur`、`.tag`） |
| 吸顶 | 5（`--z-sticky`） | `.stage-h` 用 4 → 归 5 |
| 播放覆盖态 | 6（`--z-float` 20 之下单独一档） | `.player-overlay` |
| 抽屉 | 7（覆盖态之上、错误之上） | `.drawer` |
| 错误面板 | 8 | `.error-panel` |
| 浮层/菜单 | 140 → 归 `--z-panel` 30 | `.ctx-menu` 与 `.menu-scrim` |
| 遮罩 | 100 `--z-scrim` | `.scrim` |
| Toast | 940 `--z-toast` | `.toast-stack` |
| 顶层 | 10001 `--z-max` | 开发调试 |

约束：抽屉打开时不得压住覆盖态的「评论」开关与「返回列表」（评审 改-1）；`.error-panel` 只盖 `.stage-wrap`，不遮 rail。

**抽屉让位 = 单一数字 `--drawer-inset: 368px`（两处同源，不许各写一份）**

| 层 | 谁读这个数 | 落法 |
|---|---|---|
| WebView（CSS） | `.stage-wrap:has(.drawer:not([hidden])) .po-top/.po-info{padding-right:var(--drawer-inset)}`、`.po-screen-wrap{padding-right:var(--drawer-inset)}`（**别写 360**：抽屉 360 宽 + 8 间隙 = 368，写 360 视频右缘会贴住抽屉）；**抽屉是常挂载 + 关闭只加 `hidden` → 选择器必须是 `:has(.drawer:not([hidden]))`**，写 `:has(.drawer)` 会让让位在关抽屉后一直生效、几何回不到基线；`@media (max-width:1040px){ .stage-wrap:has(.drawer:not([hidden])) .po-state, .stage-wrap:has(.drawer:not([hidden])) .po-ctl{display:none} }` | 前端 |
| 原生画面矩形 | **rect = 前端量 `.po-screen` 的 `getBoundingClientRect` 后下发**（抽屉关：`.po-screen` 原位；抽屉开：CSS 已让它让位）。**不要用 `host_w − 368` 硬算**——1280 实测 `.po-screen` 右缘 902 而 `1280−368=912`，差 10px（来自 `.player-overlay` 右 padding 18 与 8px 间隙不等 + `max-width:820` 居中）。上界断言保留：`r ≤ host_w − 368 + 1px` | 架构师 W3 / `dispatch_op("geometry")` |

**≤1040（含 minWidth 960）为什么还要多藏两样**：960 下 stage-wrap=596，可用宽 = 596 − 36 − 368 = 192，而 `.po-top` 的最小内容宽是 98(返回列表)+8+77(状态胶囊)+72(评论)=255 → 实测只加 368 时：状态胶囊被压到 43、`.po-ctl` 9 个控件挤成 6 行 192 宽（h=120）、**「评论」键右缘 619 > 抽屉左缘 600（19px 压进抽屉，但中心点仍能命中 → 只看 elementFromPoint 会误判通过）**。藏掉 `.po-state` + `.po-ctl` 后实测 960：评论 502–574（距抽屉 26px）、返回列表（po-top 左）命中自身、overlay 508/508 不滚动、nowbar 仍在（播放/暂停/音量/全屏不丢）。各档实测：抽屉开时 `.po-screen` 1280→520×293、960→200×113（这是"画面让位"的预期代价；≤1040 若嫌小，可改为抽屉开时画面不显示并把 geometry 面积置 0）。
**验收断言要两条一起量**：① 整盒不重叠 `rect.right ≤ drawer.left`（抓压边）；② `elementFromPoint` 命中自身（抓被盖）。只做 ② 会漏 960 的 19px 压边。

时序：**原生矩形必须在抽屉动画的第 0 帧就到终值**（`drawer-in` 180ms ≤ W4 的 200ms 预算），不能等动画结束再缩——否则这 180ms 内视频像素会被抽屉盖住，比留缝更糟。CSS 侧的 368 与几何侧的内缩若不一致，以本节 368 为准并视为缺陷。

**全屏态（W4 边界 4）**：`F` 只放大 `.po-screen`（CSS 让它占满 stage-wrap、底边让 nowbar 60px；rect 同样由前端量 `.po-screen` 的 `getBoundingClientRect` 下发，**不写 `b = host_h − 60` 硬算**——`b ≤ host_h − 60 + 1px` 只作断言，nowbar 保留时量到的底边天然满足），**不得**再 `w.setFullscreen(true)` 整个壳（`store.tsx:529-534`）；全屏态必须有 GUI 退出路径 = nowbar 的「退出全屏（F）」按钮（nowbar 60px 在全屏态下不得隐藏）＋ `Esc`。M1 过渡期（mpv 仍在独立窗口、还没嵌入）把 `Nowbar.tsx:164,298` 的 title/aria 改成「全屏窗口（F）」/「全屏窗口」——承诺当下做得到的事，属设计定义权内，不占 W 编号。

---

## 4. 断点与状态

| 断点 | 生效 | 内容 |
|---|---|---|
| ≥1600 | 主列 1120 + 顶栏同宽 | 宽屏（现状缺，评审 §7） |
| 1080–1599 | 主列 940 | 默认 |
| ≤1180 | 隐藏音量条、隐藏「连播」文字（只留图标） | 现状 900 断点不可达（minWidth 960）→ 重定 |
| ≤1080 | 行 88（缩略图 128）、设置弹层皮肤 3 列 | 已有 |
| ≤1040 | rail 264、sheet-nav 160 | 重定自 900 |
| ≥960 | `minWidth: 960` / `minHeight: 620`（`tauri.conf.json:19`）——**所有断点必须大于它** | 硬约束 |

| 态 | 处理 | 落点 |
|---|---|---|
| 载入 | 列表骨架 5 行（只在 `rows==0 && loading`）；刷新用按钮旋转 + `aria-busy`；一页只有一种加载处理 | 不做整屏 spinner |
| 空 | 图标 28 + 一句标题 15/700 + 一句说明 12 + 主按钮；空块 `min-height:min(560px,62vh)` 垂直居中 | `Stage.tsx` 的 `EmptyStage` |
| 错 | 播放级 → ErrorPanel（`role=alertdialog`、自动聚焦主按钮、带错误码）；域级 → 就地内联（抽屉/搜索/表单）；瞬态 → toast | 错误文案只在 `core/errors.ts` |
| 无权限 | `AUTH_REQUIRED` → toast + 「去登录」→ 设置账号页 | 不做独立页 |
| 超限 | 200 源上限用独立文案，不靠 `detail` 前缀 | `errors.ts:108` |

反馈形态：**绑定表面的结果用就地状态**（保存中/已保存、表单校验），**离开表面的结果用全局 toast**（收藏、复制、开关），失败一律保留用户输入。
浮层清单：`.ctx-menu`（源更多操作，贴边翻转）、抽屉、设置、⌘K、AddSource、对话框 —— 全部可 Esc 关闭、有 scrim 时点 scrim 关闭、焦点进得去出得来（打开移到主控件，关闭回原触发点）。

---

## 5. 动效

| 场景 | 时长 | 变量 |
|---|---|---|
| 即时反馈（按压、开关） | 50–100ms | – |
| 状态确认（hover、选中） | 120ms | `--dur-fast` |
| 进入（toast、抽屉、覆盖态） | 150–180ms | `--dur-base` / `--dur-slow` |
| 退出 | 同进场 −20%（当前缺，记 TODO） | – |

缓动只用 `--ease-out`（`cubic-bezier(.2,0,0,1)`）；只动 `transform / opacity / background-color / height(≤6px 的 track)`，不动 `width/height` 布局属性。
`prefers-reduced-motion: reduce` 全局压到 1ms（`tokens.css:231` 已做，保留）。
禁止：装饰性循环动画（现有 `.eq` 播放律动、`.spinner`、`pulse` 是状态指示，保留）。

---

## 6. 禁用清单（命中即退回）

| 禁用 | 改用 |
|---|---|
| `9px / 10px` 字号 | `--text-micro`（11） |
| 中文标题负字距 | `letter-spacing: 0` |
| 间距 `5/6/7/9/10/14/18/22/24` | 归到 §1.1 的 7 档 |
| 圆角 `3/6/7/9/12` | 归到 §1.3 的 6 档 |
| z-index 字面量（6/7/8/140） | 走 §3 的层表 |
| 硬编码 hex（`#000`、`#fff` 除外） | 走 token 或 `color-mix` 自 token |
| `brand-soft` 底上放 brand 字（<4.5） | §2：surface 抬一级或 alpha 5% |
| 未读「新」靠品牌色刷屏（一屏 12 个） | `ink-2` + 4px 圆点，或交给 rail 计数 |
| 图标用 Unicode 字形（♥ ☆ ✕） | `Icon.tsx` 的 SVG（已有 `heart / star / close`） |
| `min-width:0` 允许被压成 0 宽的内容块（`.now-meta`） | 给 `min-width` |
| 4px 高的可点/可拖元素 | `::before{inset:-8px 0}` 撑热区 |
| 幽灵卡片（1px 边 + blur ≥16 阴影同时） | 二选一：阴影或发丝边 |
| backdrop-blur 装饰性玻璃 | 只允许功能性遮罩（scrim / error-panel） |
| `w.setFullscreen(true)` 整壳全屏当「F」 | 只放大 `.po-screen` 矩形（§3 全屏态）；全屏态留 nowbar 60px 作 GUI 退出路径 |

---

## 7. 交接

- 前端按本文件改 CSS；改完跑 `cd web && npx tsc --noEmit && npm run build`，并回一条"哪些值没在本文找到依据"的清单给设计师（那就是本文的缺口）。
- 本文件与 `docs/reviews/design-m1.md` 冲突时，以评审的实测数值为准；与 `tokens.css` 冲突时，**以 tokens.css 为准**（它是唯一色源，改动要回小丑鱼源头 `web-next/src/theme/theme.css`）。

### 7.1 设计资产管道（2026-12-22 · 对齐小丑鱼落地）

- **tokens 已由 `tools/design/sync-tokens.mjs` 托管**：`web/src/styles/tokens.css` 是**生成物，勿手改**（头部写 `source / design / upstream_rev / sha256 / blocks / vars`；由小丑鱼 `web-next/src/theme/theme.css` 的 token 区 11 块 → 固定 10 组抽取，`@theme` 输出为第一个 `:root`）。改色板请先改上游再重跑 `node tools/design/sync-tokens.mjs`；`--check` 不一致即红。上游指针在 `tools/design/upstream.json`。
- **自有扩展在 `web/src/styles/tokens-ext.css`（手写）**：只放「上游没有 / 本仓自有」的变量 —— `--font-rounded`、`--font-mono`、`--topbar-h`、`--nowbar-h`、`--focus-ring-w/-offset`、`--drawer-inset`、`--z-overlay/--z-drawer/--z-error`（阶段 3 删，抽屉改走 `.settings` 壳 60/100）。沟槽与圆角口径（2026-12-22 定稿）：`--vrail-w` 默认 `0px`、`@media (min-width:961px)` 才 64px（与基准同口径）；`--rail-w` 在 `@media (max-width:960px)` 为 236px；`--color-danger: #c5221f` 为 **D-2 定稿保留**（浅色 on bg 5.32 ✓，提案 U-05 回写上游）。圆角（2026-12-22 收尾实测）：`--radius-sm: 8px` **已删除**（消费点全部归位 `--radius-btn`，`radiusTokenScale` 基线 2 → 1）；`--radius-xs: 4px` **原名保留**，只作 ≤20 高键帽/徽标（现 4 处消费，均在 `app.css`），阶段 3 改名 `--radius-key` + 回写上游（提案 U-01）后 `radiusTokenScale` 到 0。dark `--color-logo-bg` 整块已删（收尾实测全仓 0 处 `var(--color-logo-bg)` 消费 → 清死 token）。原 `tokens-local.css` 已删除；`main.tsx` 加载顺序 `tokens.css → tokens-ext.css → app.css → panels.css → panels2.css`。D-2 与 `--radius-xs` 落定后 §1.3 / §2 一并统稿。
- **图标同源**：`tools/design/sync-icons.mjs` → `web/src/components/icon-paths.gen.ts`（生成物，小丑鱼 `00-core.js` 的 `ICON_PATHS` 40 枚，生成期白名单校验标签/属性）；`Icon.tsx` 保留 `LOCAL_ICONS`（NemoTube 独有 24 枚）与一版过渡 `ALIASES`（`alert→warn`、`settings→gear`），新增 `title`（传了 → `role="img"` + `<title>`）。
- **`tools/design/design-gates/` 闸门已进 `scripts/verify.sh` 第 6 步**：`sync-tokens --check`、`sync-icons --check`、`tokens.lint.js`、`skin-palette.test.js`（`node --test`，10 组 × 22 条 = 220 判据）、`icons.lint.js`、`contract.lint.js`（`docs/UI-CONTRACT.md` §8 五条规则：`vbtn` 仅限 `view-row` 上下文 / 带 `scrim` 的 className 白名单 / `<Icon name>` 名来源 / 全仓 `aria-modal`=0 / `dataset.skin|theme|layout` 只在 `store/store.tsx`）。静态闸门都是**棘轮**（只许降不许升）；**2026-12-22 收尾实测基线**：`tokens.lint` `rawHex 0 / rawHexAnywhere 0 / offScaleFont 0 / radiusTokenScale 1`（`tokens-ext.css:44 --radius-xs: 4px`，阶段 3 到 0；其余 0）；`icons.lint` 0 命中（`KNOWN` 空表 = 硬卡 0）；`contract.lint` 5 条规则全 0（硬卡 0，不设基线；规则 2 白名单 = `settings-scrim` / 无子内容纯 `.scrim` / `kbd-help-scrim` / `.ctx-menu` 专用 `menu-scrim`）。
- 设计资产管道（tokens / 图标 / 闸门）**未改**组件 DOM、类名与业务样式；壳层类名/DOM 对齐见 `docs/UI-CONTRACT.md`，推导与裁决见 `docs/reviews/align-architect.md`。
