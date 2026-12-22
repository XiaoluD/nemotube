# NemoTube · UI 契约 v1（壳层 / 弹层 / 状态 / 主题）

| 项 | 内容 |
|---|---|
| 版本 | v1 · 2026-12-22 · 首席架构师 高见远 |
| 定位 | **两仓共用的壳层契约**：类名语义、DOM 骨架、弹层写法、状态词表、主题三轴。**不管** CSS 数值（见 `docs/DESIGN.md`）与色值（见 `web/src/styles/tokens.css`，上游生成物，勿手改） |
| 基准 | 小丑鱼 v2.1.4 的 `docs/ui-contract.md`、`web-next/src/theme/theme.css`、`web/js/00-core.js`（只读，不改） |
| 推导与依据 | `docs/reviews/align-architect.md` §5（映射与冲突裁决）、§9（PM 补记：`layout` 口径 / 弹层口径） |
| 硬约定 | 写不出依据的类名不要造；要造先改本文件（§8 变更流程） |
| 时点标记 | `本轮` = M1.5 · `阶段2` = 壳层类名/DOM 迁移 · `合并时` = 两仓合并/直播域接入 |

---

## 1. 契约管什么、不管什么

| 管（可被测试/评审查） | 不管（各自 CSS 决定） |
|---|---|
| 骨架类名与**语义**：哪个类 = 哪个区域 | 具体 padding / 字号 / 圆角值 |
| 弹层唯一骨架 `.settings-scrim > .settings`、`role`/`aria`、唯一关闭出口 | 面板在屏幕什么位置、宽高多少（实测共用尺寸见 §2.3） |
| 变体词表：按钮 `.btn` + `.ok/.danger/.on`、图标键 `.iconbtn`、分段 `.seg > button` | 按钮高 32 还是 28、图标 16 还是 18 |
| 主题三轴属性名与值域：`data-skin` / `data-theme` / `data-layout` | 皮肤色值（在 token 层） |
| 名称冲突裁决（C-1/C-2/C-3）与等价映射 | 动效曲线、阴影、z 值 |

**三条原则**：① 只锁语义不锁数值；② 实现不共享、契约共享（CSS 不跨仓复用）；③ 数据单向流（小丑鱼 → NemoTube）。

---

## 2. 壳层骨架与映射表

### 2.1 目标骨架树（NemoTube，React 写出此 DOM 结果）

```
<div class="app">
  <nav class="vrail" aria-label="域切换">            ← --vrail-w：≥961px 为 64，否则 0
    <button class="iconbtn domain on">…</button>     ← 域块，on = 当前域
    <button class="iconbtn">…</button>               ← 外观 / 设置键
  </nav>
  <aside class="rail" aria-label="…">                ← --rail-w：300（≤960 为 236）
    <div class="rail-head">…</div>                   ← 第一行：标题 / 工具
    <div class="rail-search-row">                    ← 搜索落位：rail（D-3 定稿）
      <label class="rail-search"><input class="rail-search-input" type="search" /></label>
    </div>
    <div class="rail-body">…</div>                   ← 可滚动列表
    <div class="rail-foot">…</div>
  </aside>
  <div class="main">                                 ← 内容列（纵向）
    <header class="topbar">…</header>                ← 52
    <div class="stage-wrap">                         ← 相对定位容器（弹层都挂这一层）
      <section class="stage">…</section>             ← 滚动内容区
      <div class="player-overlay">                   ← 覆盖态（body.po-on）：.screen 全幅透明洞（原生视频垫在 webview 下）
        <div class="screen">                         ←   .screen-ov 状态浮层 / .play-state 暂停徽标 / .playbar 画面内控制条
          <div class="playbar">…</div>               ←   .pb-seek 顶缘红线兼进度 · .ctl 40 圆键 · .volwrap 音量 · .pb-flex
        </div>
      </div>
    </div>
    <footer class="nowbar" aria-label="正在播放">     ← 60
      <div class="now-main">…</div><div class="now-prog">…</div><div class="controls">…</div>
    </footer>
  </div>
</div>
```

说明：基准是 `.layout > .rail + .stage`（rail 与 stage 横排、nowbar 在 `.stage` 内）；NemoTube 是 `.app > .vrail + .rail + .main`。**契约按 NemoTube 结构**，基准 `.layout` 登记为等价体（不改基准）。

### 2.2 映射表（小丑鱼 → NemoTube 现有 → 目标）

| 小丑鱼（基准） | NemoTube 现有 | 目标（契约） | 时点 |
|---|---|---|---|
| `header.topbar` / `#topbar.topbar` | `header.topbar` | `.topbar` | 已一致（`#topbar` 是基准挂载点 id，不搬） |
| `.layout`（rail+stage 横排） | `.app` > `.vrail` + `.rail` + `.main` | 按 NemoTube 结构；`.layout` 登记等价 | 已一致 |
| `.rb-railbar` > `.rb`（44×44，`.on` = 当前） | `.vrail` > `.vbtn`（36×36） | `.vrail` > `.iconbtn`（`.on` = 当前）；`.rb-railbar/.rb` 登记等价 | 阶段2（C-1） |
| `.rail`（300，`--rail-w`） | `.rail` | `.rail` | 已一致 |
| `.rail-head`（收起+外观键，右对齐） | `.rail-head`（标题「订阅」+ 添加键） | 只锁「`.rail` 第一行 = `.rail-head`」，内部子节点各自定 | 登记（C-3） |
| `.rail-search-row` > `.rail-search` > `.rail-search-input` | 无（顶栏 `.search-pill`） | **D-3 定稿：搜索落 rail inline、`⌘F` 聚焦**；顶栏 `.search-pill` 移出并删；实测基准 `.rail-search` 275×36 / `--radius-btn`(10) / bg `--color-bg` / border `--color-line-strong` / input 13px / `:focus-within` 边框 `--color-brand` | **本轮**（`Topbar.tsx` 去 pill、`Rail.tsx` 加行 + `⌘F` 绑定） |
| `.stage` | `.stage` | `.stage`（原生壳覆盖态 `html.native body.po-on` 下 `visibility:hidden`：webview 透明让位给垫底的视频视图，列表不能从透明画面里透出来；滚动位置保留） | 已一致（2026-12-23 补透明洞） |
| `.screen`（mpv 矩形来源，永久节点） | `.player-overlay .po-screen`（820 圆角卡片） | **已对齐（2026-12-23）**：覆盖态 `PlayerOverlay` 的 `.screen` 全幅（`inset:0` / 圆角 0 / `--color-bg-deep`）；原生壳 `html.native body.po-on` 下透明（视频垫在 webview 下，`render/view.rs` Below + 底板）；`.po-screen` 退役 | 已落地 |
| `.nowbar` | `.nowbar` | `.nowbar` | 已一致（2026-12-23：对齐基准通栏平铺，去掉 ≥961 的 `margin:0 12px`——播放态 body 透明时两侧 12px 会成透窗缝） |
| `.now-main` / `.now-fav` / `.now-prog` / `.controls` | `.now-main` / `.now-ctl` / `.track` | **已对齐（2026-12-23）**：三段骨架 `.now-main`（`.now` 标题 + `.now-fav` 星）· `.now-prog`（`.prog-ico` + `.prog-text`）· `.controls`（`.ctl` / `.volwrap`，基准 theme.css:1515/1557）；`.now-ctl` / `.track` / `.autonext` / `.now-thumb` 退役，进度上移到 `.playbar .pb-seek` | 已落地 |
| `.playbar` / `.playbar .ctl` / `.playbar .volwrap` / `.play-state` / `.overlay`（→`.screen-ov`） | 无（`.po-ctl` / `.po-progress` / `.po-info`） | **新增对齐（2026-12-23）**：`.playbar`（absolute bottom / 30px 14px 12px / 底部渐变 / z 由 DOM 序）· 裸图标 40 圆键 `.playbar .ctl` · 音量 `.playbar .volwrap` · `.pb-seek` 顶缘红线兼可拖进度 · `.screen-ov`+`.ov-title`/`.ov-sub` · `.play-state .badge`；`.po-*` 退役 | 已落地 |
| `.settings-scrim` > `.settings` > `.settings-head` > `.settings-title` + `.iconbtn` + `.settings-body` | 15:28 已改：`.settings-scrim` > `.settings.settings-tabbed` > `.settings-head`（`.settings-back` + `.settings-title`）+ `.settings-body` | `.settings-scrim` > `.settings`（含 `.settings-head/.settings-title/.settings-body`）；**评论抽屉 = `.settings-scrim > .settings.drawer`**（保留右侧停靠）。NemoTube 自有修饰/内部类登记：`.settings-tabbed`（tab 布局）、`.settings-scroll` | **已一致**（外壳 + head 结构已会合） |
| 设置视图内部件：`.set-nav` / `.nav-cap` / `.set-search` / `.settings-back` / `.settings-view-hint` / `.settings-section` / `.section-label` / `.row` | 15:28 已用上 `.settings-back` / `.settings-view-hint` / `.settings-section`；`.sheet-nav` / `.sheet-main` 已去 | **登记为基准名**（剩余 `.set-nav/.nav-cap/.set-search/.section-label/.row` 按基准名补） | 已部分落地 / 余项阶段2 |
| `.scrim`（纯遮罩，无面板，如 `#railScrim`） | `.scrim`（居中容器 `padding:24px`） | `.scrim` = **纯遮罩**；带面板一律 `.settings-scrim` | 阶段2（C-2） |
| 无（基准无 ⌘K 面板） | `.palette`（居中卡） | 保留为 **NemoTube 增量**，壳走 `.settings.palette`：bg `--color-bg`、radius 16；**浅色无 border，dark 才给 1px `--color-line`** | 阶段2 |
| 顶层 `?` 浮层：`.kbd-help-scrim` > `.kbd-help` | 无（NemoTube 暂无快捷键面板） | **独立类**（不进 `.settings` 骨架、**不进 `DRAWER_IDS`**）：`ui.shortcutsOpen`；Esc 链位在**所有 drawer 之后、`play.overlay` 之前** | 本轮/阶段2（按 M1.5 快捷键清单落地与否） |
| `.seg` > `button`（`.on` 选中）；`.seg.icon-seg` | `.seg` > `.btn` | `.seg` > `button`（段项是裸 button） | 阶段2 |
| `.view-row` > `.vbtn`（联体分段） | 无（视图切换现用 `.seg`） | `.view-row/.vbtn` 归「联体分段」语义（基准）；NemoTube 暂不建 | 合并时 |
| `.iconbtn`（32；`.rail .iconbtn` 36） | `.btn.btn-icon.btn-ghost` | `.iconbtn`（rail 内 36、全局 32） | 阶段2 |
| `.btn` / `.btn.ok`（主）/ `.btn.danger` / `.btn.on` / `.btn.armed` | `.btn` / `.btn-brand` / `.btn-danger` / `.btn-ghost` / `.btn.on` | `.btn` + `.ok`（主）/ `.danger` / `.on`；`.ghost` 待上游提案（U-04） | 阶段2（`-brand→.ok`、`-danger→.danger`） |
| `.ico`（icon() 的 svg 类） | `.ic`（Icon.tsx 的 svg 类；`.ic-sm` 无 CSS 规则） | `.ico`（统一基准名；删 `.ic-sm`） | 阶段2（1 组件 + app.css 7 条选择器） |
| `.chan`（频道行，`.on` 选中） | 无（NemoTube 是 `.vrow/.vcard` 视频） | `.chan` 属直播域；`.vrow/.vcard` 是 NemoTube 自有内容类，不进契约核心 | 合并时 |
| `.epg` / `.rec-empty.empty-block` | 无 | 合并时 | 合并时 |
| `.tag` / `.dot-badge` | `.chip` / `.cnt` | 不硬合：`.chip/.cnt` 保留 NemoTube 自有（语义不同） | 登记 |
| `.kbd` | `.kbd` | `.kbd` | 已一致 |

### 2.3 实测共用尺寸（非契约硬约束，供设计师/回归比对）

vrail 64 / rail 300 / topbar 52 **两边一致**（1440×900 实测）；nowbar 60 一致。差异：基准设置视图 1076×848，NemoTube 设置模态 840×620 —— 尺寸归 `docs/DESIGN.md` 与设计师 T2，不进本契约。

---

## 3. 冲突裁决（同名不同义，3 条）

| # | 冲突 | 事实 | 裁决 | 代价 |
|---|---|---|---|---|
| C-1 | `.vbtn` | 基准 = `.view-row` 的视图切换段项（`theme.css:777`）；NemoTube = `.vrail` 的 36×36 图标键（`app.css:47`） | **基准词义优先**：`.vbtn` 留给视图切换；`.vrail` 里的图标键改 `.iconbtn` | 低（`Vrail.tsx` 3 处 + `app.css` 3 条） |
| C-2 | `.scrim` | 基准 = 无面板纯遮罩（`#railScrim`）；NemoTube = 居中容器（`flex; padding:24px`） | **分开**：`.scrim` 只做纯遮罩（`position:fixed; inset:0; z-index:var(--z-scrim)`）；带面板一律 `.settings-scrim` | 中（4 个弹层 JSX + `panels.css:73`）；改漏症状：面板不居中 / 遮罩不铺满 |
| C-3 | `.rail-head` | 基准 = 收起+外观两键那一排；NemoTube = 标题行 + 添加键 | **不裁决**：契约只说「`.rail` 第一行是 `.rail-head`」，内部子节点各自定 | 无 |

---

## 4. 弹层唯一写法（`.settings-scrim > .settings`）

**全站只有一种弹层写法**，设置 / 评论 / 搜索面板 / 确认框 / 添加源全部收进来；变体只作为 `.settings` 的修饰类（`.settings.palette` / `.settings.dialog` / `.settings.drawer`）。评论抽屉**不是**例外：走 `.settings-scrim > .settings.drawer`（保留右侧停靠）。

**两个登记例外**（写明即许可）：① `气泡 / 右键菜单`：`.menu-scrim > .ctx-menu` —— `.menu-scrim` 是只有点击命中区的纯遮罩（`.ctx-menu` 自 `position:fixed`，不由它排版，`Dialogs.tsx:87` / `panels.css:99`）；② 顶层 `?` 快捷键浮层 `.kbd-help-scrim > .kbd-help` —— 独立类、不进 `DRAWER_IDS`、`ui.shortcutsOpen`、Esc 链在所有 drawer 之后 / `play.overlay` 之前。

```tsx
<div className="settings-scrim" id="settingsScrim" hidden={!open} onMouseDown={onScrimDown}>
  <div className="settings" role="dialog" aria-label="设置">
    <div className="settings-head">
      <span className="settings-title">设置</span>
      <button type="button" className="iconbtn" aria-label="关闭" title="关闭（Esc）">
        <Icon name="close" size={16} />
      </button>
    </div>
    <div className="settings-body">…</div>
  </div>
</div>
```

| 硬约束 | 为什么 |
|---|---|
| 外壳**常驻挂载**，开合只翻 `hidden` 属性 | 让位选择器必须写 `:has(.settings-scrim:not([hidden]))`；写成 `:has(.settings-scrim)` 会让让位在关掉后一直生效 |
| 给容器写 `display:flex` 时必须挂 `:not([hidden])`（`.settings-scrim:not([hidden]){display:flex}`） | 否则作者样式压过 UA 的 `[hidden]{display:none}` → 抽屉关着仍挡点击（基准 `theme.css:2439` 同口径） |
| 关闭只走 `actions.closeDrawer(id)`（单一出口）；Esc / 点遮罩 / 关闭键全走它 | reducer 清 `ui` 字段；DOM 复位（`body.<x>-view`、`aria-pressed`、`dataset`）由 store 的投影 effect 按「drawerId → body 类」表同步；**组件里不许写 `classList`** |
| `DRAWER_IDS` 是编译期常量，**数组顺序 = Esc 关闭优先级**（首个命中即关） | `export const DRAWER_IDS = ['dialog','menu','palette','addSource','settings','comment'] as const`；配 `type DrawerId` 与 `openDrawers(state)` 选择器；`Esc` / `hideAll` / `anyOpen` 三个消费方共用，新增成员不补映射就 TS 报错 |
| `play.overlay` / `error` / 退全屏 留 Esc 链尾，**不进 `DRAWER_IDS`** | 基准同样排除（`50-bindings.js`：流信息 → 抽屉 → 退全屏） |
| **不用 `aria-modal`**（全仓 0 处）；保留 `role`（`dialog` / `alertdialog`）+ `aria-label` / `aria-labelledby` / `aria-describedby` + 关闭键 `aria-label` | 声明要与实现一致：现状 6 处既无背景 `inert` 也无焦点陷阱，`ErrorPanel` 还只盖 `.stage-wrap`（rail/topbar/nowbar 仍可操作）。真模态另立：`<dialog>.showModal()` 或焦点陷阱 + `inert` |
| **视图态**用 `body.<x>-view` 作 CSS 唯一开关（如 `body.settings-view`），同刻只允许一个 shell view，互斥由开方先关对方 | 基准同名（`17-settings-ui.js:225-262`）；合并时选择器可直接复用 |
| 视图态 nowbar 让位 **纯 CSS**，不在 JS 里隐藏 DOM；**让位 = 保持可见且可点**（不得 `display:none`、不得从 DOM 移除、不得被视图矩形覆盖），视图矩形底边让开 `--nowbar-h` | 避免「React 状态 + CSS」两处真相；nowbar 是全屏态唯一 GUI 出口（`docs/DESIGN.md §3` 边界 4）。对照：基准是改 scrim 自身定位（`body.settings-view #settingsScrim:not([hidden]){position:fixed;top:52px;left:calc(var(--vrail-w)+var(--rail-w));right:0;bottom:0;background:var(--color-bg);z-index:60}`，`theme.css:5445`），不藏 nowbar；NemoTube 因该边界，底边再让出 `--nowbar-h` |
| 同一时刻只允许**一个** shell view（设置 / 评论 / ⌘K 互斥），开方先关对方 | 与基准 `17-settings-ui.js:225-262` 的视图互斥同口径；`body.<x>-view` 是全局态，两个同时开会互相摘类 |

---

## 5. 变体词表与状态词表

**变体词表（动作类）**：`.btn` 基座 · `.btn.ok` 主按钮（一屏只出现一次）· `.btn.danger` 危险 · `.btn.on` 选中 · `.iconbtn` 图标键 · `.ctl` / `.ctl.ctl-sq` 底栏与面板上的 34 高按钮（基准 theme.css:1515；`.primary` 主键渐变）· `.volwrap` 音量壳（基准 theme.css:1557；`.playbar` 内归零成裸图标+滑条）· `.seg > button` 分段项。NemoTube 自有保留：`.btn-ghost`（待 U-04）、`.chip` / `.chip-ok` / `.chip-warn` / `.chip-danger`、`.cnt`、`.vrow` / `.vcard`、`.screen` / `.screen-ov` / `.play-state` / `.playbar` / `.pb-*`（覆盖态，基准名；2026-12-23 起 `.po-*` 退役）、`.err-*`（错误卡）、`.sheet-nav` / `.sheet-main`（设置内部）。

| 状态 | 唯一表达 | 规则 |
|---|---|---|
| 选中 / 当前 | 类 `.on`，同时写 `aria-current="page"`（导航项）或 `aria-pressed="true"`（开关/段项） | 两者必须成对出现；**唯一选中配方**：底 `var(--color-brand-soft)` 或抬一级 `var(--color-surface)`，字 `var(--color-brand)`。实测 brand `#b8400a` on brand-soft 9%：叠 `--color-surface` **4.98** ✓ / 叠 `--color-bg` **4.60** ✓ / 叠 shell-wash 顶 7% **4.53** ✓ —— **配方可用，底色不许是 `--color-sidebar`**（#eeeff2 上只有 4.38 ✗）；左双轨（`.rail/.vrail`）改 shell-wash 后自动合规 |
| 悬停 | `:hover` 伪类 | 不建 `.hover` 类；深色不用黑影表达层次 |
| 聚焦 | `:focus-visible` + `outline: var(--focus-ring-w) solid var(--color-brand); outline-offset: var(--focus-ring-offset)` | 贴滚动边缘的行用内缩 -2px；不写 `outline:none` 除非同步给替代环 |
| 禁用 | 真 `disabled` / `[disabled]` | 不建 `.disabled` 类；`aria-disabled` 只用于非原生控件（`div` 按钮） |
| 隐藏 | `hidden` 属性 | 不建 `.hidden` 类；不用 `visibility:hidden` 代替 |
| 视图态 | `body.<x>-view`（见 §4） | 同刻一个；由 `closeDrawer` 统一摘 |
| 警告 / 危险 | `.warn`（点/边）· `.danger`（动作） | 不新造 `.error`（错误面板是 `.error-panel`） |

**状态色淡底**一律 `var(--color-{ok,warn,danger}-soft)`（12%，来自 token 层），不写百分比、不写死 alpha。**淡底的底色约束（设计师实测，WCAG）**：淡底**只叠 `--color-surface`**（浅色五皮肤 4.77–5.45 ✓，深色 default/paper ✓）；落在 `--color-bg` 上的 danger 徽标**改 surface 实底 + danger 字**（4.88–6.50 ✓）；`--color-surface-2` 上**不放淡底**；**淡底也不得叠在 shell-wash 渐变带上**（rail / topbar 底带 6% brand-to；浅色四皮肤 4.36–4.47 ✗、深色 graphite 3.87 / paper 4.34 ✗，叠旧 `--color-sidebar` 4.18 ✗）—— `rail-foot` 之类非纯 surface 背景上的状态徽标**一律自带 `--color-surface` 实底 + 状态色字**（4.88–9.20 全过）；graphite 深色 danger 淡底字改 `--color-ink`。注意 `--color-bg` 上 12% danger 实测 **4.40**（不是 4.70），估算时别用错。本轮命中一处：`.c-heart`（`panels2.css:111-114`）—— `.settings.drawer` 浅色底已是 `--color-bg`，12% 淡底叠 bg 只有 4.40 ✗（graphite 深色 4.20 ✗），**已按此改为 `background:var(--color-surface); color:var(--color-danger)`**（实测 4.88–6.50 ✓）；`.err-ic` 是 42px 图标，用 3:1 门槛，不动。

**反馈层级（与 z 层级配套，`视图 60 < toast 90 < 弹窗 100`）**：① 动作级反馈**就地**（动作按钮自身切文案 + `aria-label`，约 1.5s：如 `.c-copy` 点击后自身「已复制」）；② 全局 toast 用 `z-index: 90`（基准值，见 §5.1）；③ **弹窗 / 抽屉（scrim=100）内的校验与失败提示不走 toast**（会被 32% 遮罩压暗、或被右侧 520 面板直接压住）→ 走行内 `.form-err`；需要 toast 的，先 `closeDrawer(...)` 再发（如 `SearchPalette`）；④ 设置**视图**态的 scrim 降为 `--z-pip:60`，toast 仍在其上，**设置里改完照样看得见**，不必为此抬高 z。

### 5.1 token 词表变更（与设计师 T2 对齐；数值归 `docs/DESIGN.md`，此处只登记契约引用到的名字；布局/色值类口径见 §6「token 口径」）

| 现状 | 处置 | 契约影响 |
|---|---|---|
| `--radius-sm: 8px` | **本轮删**：消费全归 `--radius-btn`(10)；定义要等消费归零同 PR 删（删早了 undefined var）。**进度（15:40 实测）**：原 7 处（`app.css:76,245,298` · `panels2.css:23,34,171,254`）＋ `panels.css` 2 处（`.err-detail` / `.ctx-item`，早前已迁）→ **现剩 3 处，全在 `app.css:76,245,298`**；`panels.css` / `panels2.css` 已 0 | 归零后 `radiusTokenScale` 2 → 1 |
| `--radius-xs: 4px` | **本轮保留原名**（只作 ≤20 高键帽 / 徽标用）；改名 `--radius-key: 4px` 与回写上游（提案 U-01）**放阶段 3**（改名必须与消费点同 PR，否则 undefined var）。**进度（15:40 实测）**：原 11 处 → `panels2.css` 7 处已归 `--radius-btn`，**现剩 4 处（`app.css:151,158,171,185`）** | `.kbd` 的 4px 阶段 3 才有名字；本轮 lint 记 `radiusTokenScale` 1 |
| `--z-overlay/--z-drawer/--z-error`（6/7/8，各 1 处） | 设计对齐后**拟删**：抽屉走 `.settings` 壳（与基准 `--z-pip:60` / `--z-scrim:100` 对齐） | 阶段 2 落地 |
| `z-index` 字面量（**15:45 实测剩 1 处**） | `app.css:237 .card-fav`(2) → `--z-raised`(1)（回归已做：在 `.thumb{isolation:isolate}` 内、DOM 末子节点，不改结果）；已换 token 的 4 处：`panels.css:30 .po-screen-inner` / `:36 .po-screen-tag` → `--z-raised` ✓、`panels2.css:8 .settings-scrim` → `--z-scrim` ✓、`panels2.css:161 body.settings-view .settings-scrim` → `--z-pip` ✓ | **唯一 z 字面量例外（与基准同值，不许「修正」）**：`.toast-stack` = `z-index: 90` —— 基准 `.toast` 就是 90（`theme.css:3217`），toast 在遮罩（100）**之下**，`--z-toast: 940` 是给 `.upd-strip` / `#updDlg` 的；**换成 `--z-toast` 会把 toast 翻到 scrim 之上，与基准相反**。现状：`panels.css:114 .toast-stack` 归位前就是 `var(--z-toast)`（既有偏差，非本轮引入）→ **裁决：回到 `90` 字面量并登记为唯一例外**；阶段 3 增设 `--z-toast-bar: 90` 回写上游。**为什么 90 反而可见**：本仓设置视图态的 scrim 用 `--z-pip:60`（停靠视图，`panels2.css:161`），toast 90 仍在其上 → 设置视图里改完的「已保存」提示照样看得见；只有 ⌘K / 评论 / 其它抽屉（`.settings-scrim` z=100）盖住它，与基准同行为。**留档**：`.sheet-close`（原 `panels2.css:156`）已随 `SettingsSheet` 重构消失，当时裁的 `--z-sticky`(5) 无消费点、不执行 |
| 裸 hex 43 处 | 10 处豁免（`#fff`×9、`#000`×1）\+ 33 处占位色归位（`.g1–.g8` 24 · `.a1–.a8` 8 · `#ffd166`→`--color-warn`）→ 归位后 **43 → 10** | 紫系红线 3 处（`.g5` / `.a4` / `.a7`）**必改**；取值见 `docs/reviews/align-design.md §6` |

> lint 口径（pipeline 实测）：`rawHex` / `rawHexAnywhere` **豁免 token 定义行**（行内含 `--x:`），所以 `tokens-ext.css` 的 `--color-danger: #c5221f` 不计违规 —— 本轮基线仍是 `rawHex 18` / `rawHexAnywhere 43`，只在真的改消费点时逐项下调。
> 中途快照提醒：`panels.css:117 .toast` 的 `color:#fff` 曾把 `rawHex` 顶到 19 触红，**已改为 `var(--color-on-media)`（深色浮层上的字用 `--color-on-media`，普通反白用 `--color-ink-inv`）**——归位 PR 不得新增裸 hex；`offScaleFont` 已 1 → 0，可随收尾下调基线。实跑 `tokens.lint` 现状：`18 / 43 / 0 / 0 / 2` 全 OK。

---

## 6. 主题三轴

```
<html data-skin="default|graphite|paper|celadon|indigo"
      data-theme="light|dark"
      data-layout="classic|focus|cinema">
```

| 轴 | 值域 | 默认 | 规则 |
|---|---|---|---|
| `data-skin` | 5 档（缺省 `default`） | `default` | 非法值兜 `default`（写一个没 CSS 块匹配的值 = 点了没反应） |
| `data-theme` | 只写**解析后**的 `light` / `dark` | `light` | 用户选 `system` 时按 `prefers-color-scheme` 解析后再写；不要把 `system` 写进 `data-theme` |
| `data-layout` | `classic` / `focus` / `cinema`（`tv` 不进 NemoTube 值域） | `classic` | **`native` 已改名 `classic`**；归一化只落 `parseSettings` hydrate 一处（读旧值 `native` 写回 `classic`），产物 state 只含 canonical 值；M1.5 恒 `classic`、不开 UI 开关 |
| `data-theme-mode` | NemoTube 自有（记录 `light`/`dark`/`system`） | `system` | **不进契约核心**；仅本仓 store 读写 |

**写点唯一**：`index.html` 给静态首帧值（`data-skin="default" data-theme="light" data-layout="classic"`）；运行期由 `store.tsx` 的投影 effect 依据 `resolveTheme()` 的输出统一写 `dataset.skin/theme/layout`（+ `colorScheme`）。组件里禁止直接写 `dataset.*`。

**token 口径（回填自 `align-architect.md §9.3`，数值以 `tokens.css`/`tokens-ext.css` 为准）**

| 项 | 定稿口径 |
|---|---|
| `--color-danger` | **D-2 定稿：保留 NemoTube 的 `#c5221f`**（浅色 on `--color-bg` 5.32 ✓）；已建提案回写上游 `default` 块（U-05） |
| `--vrail-w` | `tokens-ext.css` **默认 `0px`，`@media (min-width:961px)` 才 `64px`**（对齐基准 `theme.css:6052`；NemoTube `minWidth:960`，960 宽下不占 64 列） |
| `--rail-w` | 上游 token 区给 `300px`；**≤960 为 `236px` 的分档进 `tokens-ext.css`** |

---

## 7. React / Vue / 原生 JS 兼容边界

| 项 | 口径 |
|---|---|
| `:has()` | 允许；需 WKWebView ≥ 15.4（基准与 NemoTube 同宿主，同水位）。只用于「容器状态影响子元素」的让位，且必须与 `:not([hidden])` 配对 |
| `hidden` | 三栈等价（React `hidden={bool}` / Vue `:hidden` / 原生 `el.hidden`）。CSS 作者样式不得压过 `[hidden]`（见 §4） |
| `data-tauri-drag-region` | React 原样透传；属 native 壳相关，**不进契约核心**。基准 `sendHeaderControls` 的矩形上报**不移植**（NemoTube 无对应原生拖动条） |
| `aria-*` | 只写实现得了的（不用 `aria-modal`）；`role` 各组件自定（`dialog` / `alertdialog` 不强制改） |
| 图标 svg | 类名统一 `.ico`，由 `Icon.tsx` 产出（`viewBox 0 0 24 24` / `stroke-width 1.8` / `round` / `currentColor`）；无 `title` 时 `aria-hidden="true"`，传 `title` 时 `<title>` + `role="img"` |
| 契约写法 | 只写 **DOM 结果**（标签、类名、属性、aria）；不写框架特有语法（`:class` / `v-if` / `key` / `dangerouslySetInnerHTML`） |

---

## 8. 治理与变更流程

**闸门 `tools/design/design-gates/contract.lint.js`（已落地并接入 `scripts/verify.sh` 第 6 步，`verify 6/6` 绿）**

| # | 规则 | 首跑实测（2026-12-22） |
|---|---|---|
| 1 | `Vrail.tsx` 不含 `vbtn`；`vbtn` 只允许出现在含 `view-row` 的上下文 | 0 ✓（C-1 已改） |
| 2 | 带 `scrim` 的 `className` 必须是 `settings-scrim`、**无子面板的**纯遮罩 `.scrim`、§4 例外 ① 的遮罩包装 `.menu-scrim`、或 §4 例外 ② 的 `.kbd-help-scrim` | 0 ✓（`Dialogs.tsx:87 .menu-scrim` 已登记白名单，KNOWN 清 0） |
| 3 | 所有 `<Icon name="X">` 的 `X` ∈ `icon-paths.gen.ts`(40) ∪ `LOCAL_ICONS`(24) ∪ `ALIASES`(2) = 66 名（字面量 78 处 + 纯动态 5 处） | 0 ✓ |
| 4 | 全仓 `aria-modal` 出现数 = 0（扫 `web/src` + `src-tauri/src`） | 0 ✓（原 6 处已删） |
| 5 | `dataset.skin` / `dataset.theme` / `dataset.layout` 只允许出现在 `store/store.tsx` | 0 ✓ |

**挂载**：`scripts/verify.sh` 第 6 步「设计闸门」（同一跑还含 icons / tokens / skin 三条 `--check`）；视觉/布局类约束不硬凑断言，交给快照与冒烟（清单见下）。

**冒烟清单（视觉/布局类约束靠它守，共 7 条）**：①–⑤ 五个弹层开 / 关 / Esc / 点遮罩 / 焦点回归；⑥⑦ 见下。

**⑥ 复制评论 = 就地反馈（`.c-copy`，`CommentDrawer.tsx:366`，样式 `panels2.css:117-123`）**
步骤：打开评论抽屉 → 点第一条评论的 `.c-copy` → 100ms 内读按钮 → 等 1.6s 再读。断言：
(a) 100ms 内 `textContent` 含「已复制」且 `aria-label` = 「已复制」（不再等于「复制评论文字」）；
(b) 1.6s 后回到「复制」/ `aria-label`「复制评论文字」；
(c) 期间 `.toast` 节点数 = 0（出现即 FAIL：说明还走全局 toast，在抽屉面板下本就不可见）；
(d) 焦点仍在 `.c-copy`（`document.activeElement === 该按钮`）。
实现口径：只切文案 + `aria-label`，颜色建议 `--color-ok`（成功语义），**不改尺寸、不加动画**，1.5s 还原用 `setTimeout`（`prefers-reduced-motion` 无关，因为是文案切换不是动效）。

**⑦ 反馈层级（视图 60 < toast 90 < 弹窗 100）**
- ⑦a 设置视图可见：进设置（`body.settings-view`）→ 触发一条 toast（如切皮肤）→ 读 `.toast` rect，在其中心 `elementFromPoint` → 命中 `.toast`（证明 90 > 60，没被视图盖）。
- ⑦b 抽屉可遮挡（反向断言，防误报）：评论抽屉打开时同法触发 → `elementFromPoint(toast 中心)` **不是** `.toast`（这是预期，不是 bug）。
- ⑦c 弹窗内无 toast：打开重命名 / 添加源，提交空名 → 行内 `.form-err` 出现、`.toast` 节点数 = 0。

**变更流程**：① 先改本文件（并写一句为什么）；② 同 PR 改代码（JSX + CSS + 闸门白名单一起动，**先改契约再改码**）；③ 文件头升 `vN`；④ 改类名必须一次只动一族（C-1 与 C-2 分 PR），并做 `grep -c` 前后计数对账。

**边界（本契约不覆盖）**：后端口与 IPC 契约（`docs/IPC.md`、`docs/KERNEL-CONTRACT.md`）、数据模型（`docs/DATA-MODEL.md`）、色板与图标数据（`docs/reviews/align-architect.md` 的同步脚本与闸门）。

---

## 2026-12-23 增补 · 内容客户端重做（MyDouyin 对齐）

- 壳层：`.side-dock`（左侧 76px Dock）+ `.topbar.tb2`（顶栏：返回/标题/大搜索/账号）+ `.stage-wrap > .page`（内容页：`.page-scroll > .page-in`）+ `.watch` 覆盖层（`play.overlay` 驱动，不是 Page）。旧五区（vrail/rail/topbar-old/stage/nowbar）组件保留但不再挂载。
- 观看页：`.watch > .watch-main（.watch-screen + .watch-info）+ .watch-side`；画面区类名只看 `.watch-screen`（**不得**再挂 `.screen`：`panels.css` 的 `.screen{position:absolute;inset:0}` 会盖掉布局）。透明壳仍走 `html.native body.po-on`：`.page{visibility:hidden}`、`.watch/.watch-screen` 透明；全屏 `body.fs-on` 隐藏 `.side-dock/.topbar`，`.watch{position:fixed;inset:0}`、信息区与相关推荐 `display:none`。
- HUD：`.playbar.watch-hud`（`.hide` 或 `opacity:0`）+ `.pb-seek(-buf/-fill/-knob)` + `.hud-time(-sep)` + `.hud-txt-btn(.on)` + `.hud-menu-wrap > .hud-pop > .hud-pop-item(.on)` + `.hud-ico-btn.on` + `.cap-layer > .cap-text(.cap-hint)` + `.watch-top(.hide)` + `.play-state(.show) > .badge`。
- 网格/卡片：`.v-grid`（auto-fill minmax(248px,1fr)）> `.vcardx(-cover/-body/-title/-chan/-cname/-sub/-prog)`；封面 `.nt-thumb`（`ntimg://localhost/v/<vid>`，失败回落 `.nt-thumb-glyph`）+ `.nt-dur(.live)` + `.nt-badge`。
- 其余新增块：`.filters/.filter-row/.filter-lbl/.pill(.on)`；`.ch-banner/.ch-head/.ch-av/.ch-info/.ch-name/.ch-meta/.ch-desc`；`.subs-layout/.subs-side/.sub-list/.sub-src/.subs-main`；`.minibar/.mb-open/.mb-txt`；`.page-head/.page-err/.page-empty/.inline-err/.page-foot`。
- 设计闸门：`content.css` 纳入 tokens.lint FILES（圆角仅 `--radius-*` / `--radius-xs`，字号只许 `var(--text-*)` 或 11/12/13/14/15/17/18/22，间距 2px 网格，动效 ≤180ms + `--ease-out`）。
