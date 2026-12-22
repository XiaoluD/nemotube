# NemoTube · 对齐小丑鱼：模块 / 交互 对照与范围建议

| 项 | 内容 |
|---|---|
| 版本 | v1 · 2026-12-22 · PM 许清楚（团队 nemotube-align · Task #1） |
| 基准 | 小丑鱼 v2.1.4（`/Users/sean/Projects/KaiTai-Live`，只读）· 规范 `DESIGN.md` v1.2 · `docs/ui-contract.md` v2.0 |
| 被对齐 | NemoTube M1 验收态（`nemotube/web/src`） |
| 取证 | 源码行号 + 1440×900 无头实测（`.workbuddy/align/pm-probe.mjs` → `pm-clown.json` / `pm-nemo.json`；两页 pageerror 均为 0） |
| 与既有文档的关系 | **不替代** `docs/reviews/pm-m15.md`（那是 M1.5 功能 PRD，W1–W6）；本文只管「壳层 / 组件 / 交互该长成什么样、做到哪一档」 |
| 不做 | 字阶 / 间距 / 色值（设计师 T2）；Rust / IPC / 渲染层（架构师 T3） |
| 外部数据 | 未使用用户 IMA 知识库（本会话无 ima 连接器）；不含竞品数据 |

---

## 0. 结论先行

**一句话：五区骨架与四个数（64 / 300 / 52 / 60）已经一致，差的是「每格装什么、谁承担入口」。**

小丑鱼把 64px 轨当**应用导航**、顶栏清成一条在播面包屑、设置做成**内容区整页视图**、搜索住在**列表正上方**；NemoTube 把 64px 轨当**域切换**、顶栏背标题 + 搜索胶囊 + 主按钮、设置是 840×620 模态、搜索是 ⌘K 面板。**这四条是用户一眼能看出的分歧，也是 A 档的主体。**

| # | 判断 | 证据 |
|---|---|---|
| 1 | 尺寸一致：vrail 64 / rail 300 / topbar 52 / nowbar 60，两边实测逐值相同 | 小丑鱼 `[0,0,64,900]` `[64,0,300,900]` `[364,0,1076,52]` `[376,840,1052,60]`；NemoTube `[0,0,64,900]` `[64,0,300,900]` `[364,0,1076,52]`（nowbar 未播放不渲染） |
| 2 | **64px 轨语义完全相反**：基准是 7 键应用导航 + 设置沉底；NemoTube 是「视频/直播(置灰)」域切换 + 3 个工具键 | `19-railbar.js:37-108` vs `Vrail.tsx:15-58`；实测基准 7 键（rb-list…rb-settings，50×46，设置 y=842），NemoTube 2 域 + 3 vbtn（36×36） |
| 3 | **顶栏**：基准只有 1 个子节点、0 个可见控件（在播面包屑）；NemoTube 有标题 + 副标 + 420×34 搜索胶囊 + 94×32「播放链接」 | `ui-contract.md` §3 判据「`kids.length===1`、可见控件 0」；实测 `topbar` 子节点 1 个 `div.brand` vs NemoTube 5 个 |
| 4 | **设置**：基准是内容区整页视图（实测 1076×848，吞掉 nowbar 位）；NemoTube 是居中模态 840×620 | 实测基准 `.settings` `[364,52,1076,848]` + `body.settings-view`；NemoTube `.sheet` `[300,140,840,620]` + `.sheet-scrim` |
| 5 | **搜索**：基准是列表上方的 inline 过滤框（275×36）+ ⌘F；NemoTube 是 ⌘K 模态（640×238） | `Sidebar.vue:373-390`；`App.tsx:42-48`；实测 `.palette` `[400,99,640,238]` |
| 6 | 基准的 4 布局 / 5 抽同构 / `?` 浮层 / 更新三步，NemoTube **一条都没有**；`layout` 字段写了但从未生效 | `dataset` 实测：基准 `{layout,theme,skin}`，NemoTube `{skin,theme,themeMode}`——无 `layout`；`store/state.ts:55` 存了 `layout:"native"`，全仓无读取处；已与架构师定：**保留字段、值域改 `classic`、写 `data-layout` 到 html**（`align-architect.md` §9，零视觉变化） |

---

## 1. 功能模块对照表

判定四档：**一致** / **形似神不似**（同位置不同职责）/ **缺失**（基准有，NemoTube 没有）/ **多出**（NemoTube 独有）。

| 区 | 小丑鱼（基准） | NemoTube 现状 | 判定 | 证据 |
|---|---|---|---|---|
| 64px 轨 | 应用导航图标轨：频道库 ∨ 收藏 · 最近 ∨ 指南 · 一起看 · 提醒，设置沉底；纯图标无文字；选中 left 3px 光条 | 域轨：品牌圆徽 + 视频(选中) / 直播(禁用) + 间隔 + 皮肤循环 / 明暗循环 / 设置 | **形似神不似** | `19-railbar.js:37-108`、`theme.css:6052-6190` vs `Vrail.tsx:15-58` |
| 顶栏 52 | 只在播面包屑：圆徽 + 台名 › 节目名 + 已播% 胶囊；未播显示「未播放」；**0 个按钮** | 视图标题 + 副标 + 搜索胶囊 + 「播放链接」主按钮 | **缺失 + 多出** | `TopBar.vue:52-66`、`ui-contract.md` §3 vs 实测 `topbarKids` 5 项 |
| 顶栏/舞台双标题 | 无重复标题（标题只在侧栏 / nowbar） | `topbar-title`「全部更新」与 `.stage-h h2`「全部更新」**同一文本出现两次**；两处副标也不同（「12 个新视频」/「按发布时间 · 5 个源有新视频」） | **多出** | 实测 `topbarKids[0]` 与 `stageHead[0]` |
| 侧栏头 | 「小丑鱼 · Nemo」字标 + 版本胶囊 v2.1.4 + 图钉（钉住频道库）；外观/提醒在双轨下隐藏 | 「订阅」+「7 源 · 5 有更新」+ ＋ | **形似神不似** | `Sidebar.vue:337-370`；实测基准 `themeToggle`/`notifyBtn` rect 均 `[0,0,0,0]`（`theme.css:6181-6184`） |
| 侧栏搜索 | inline 过滤框 `#q`，275×36，占位「搜索频道或节目」，在分类行正上方，⌘F 聚焦，自带焦点态 | 无（入口在顶栏胶囊 → ⌘K 面板） | **缺失** | `Sidebar.vue:386-392` vs `Topbar.tsx:23-35` |
| 分类区 | 快捷图标行（收藏/最近/指南）+ 分类下拉（选项带条数：央视频 · 30）+ 列表/网格联体分段 66×36 | rail-item 三行（全部更新/历史/收藏，283×32）+「频道」「播放列表」分组标；视图切换在 stage 头 | **形似神不似** | 实测基准 `catRow` `[76,150,201,36]`+`[285,150,66,36]` vs `Rail.tsx:31-88`、`Stage.tsx:73-95` |
| 队列本体 | `.chan` 卡：台标 + 台名 + 来源 + 进度条 + Live 角标 + 收藏星；分组吸顶；**正在播置顶卡 now-card** | `VideoRow`（缩略图 152 宽 + 标题 + meta + 时长）/ `VideoCard` 网格 | **形似神不似**（业务不同，归 C；长相归设计师） | `Sidebar.vue:462-530` vs `VideoRow.tsx`；无 now-card 等价物 |
| 侧栏页脚 | 只读读数「显示 30 / 61 个频道」，`tabular-nums` + `nowrap`；foot-btns 双轨下隐藏 | 2 枚可点状态 chip：直连 58×24、yt-dlp v… 124×24 | **形似神不似** | 实测 `railFoot` `[76,860,275,20]` vs NemoTube `[76,868,58,24]`+`[142,868,124,24]` |
| 舞台 | `#screen` 视频区（16:9 满铺）+ 空态覆盖层（图标 + 标题 + 副标 + 4 键位 + 「更多快捷键：点底栏 ? 或按 ?」） | 滚动列表（`.stage-inner` max-width 940）+ 空态（icon + 标题 + 说明 + 三步清单/CTA）+ 5 行骨架 | **形似神不似**（空态载体不同：基准在画面区，NemoTube 在列表区） | `Screen.vue:47-61` vs `Stage.tsx:162-200` |
| 播放控制 | 画面内 `#playbar`：暂停 / 重试 / 音量 / 画质 / PIP / 全屏，36×36 裸图标 20px 图形，5s 隐身 | 无画面控件（M1 画面在独立 mpv 窗），控制在 nowbar | **缺失**（依赖嵌入） | `Screen.vue:82-99`、`ui-contract.md` §3「画面内控制条」 |
| Nowbar 60 | **信息条**四槽：台名 + 收藏星 ｜ 节目单图标 + 滚动节目名 ｜ 源切换 ｜ 外部播放器 | **控制条**：缩略图 + 标题 + 副标 ｜ 上一段/播放/跳片头 ｜ 当前时间 ｜ 进度条 ｜ 总时长 ｜ 连播 ｜ 音量 ｜ 全屏 | **形似神不似** | `NowBar.vue:36-69` vs `Nowbar.tsx:168-300` |
| 抽屉同构 | 5 个同一 `.settings-scrim` 外壳（settings / notify / ai / epgGrid / watch），单一 `closeDrawer`/`DRAWER_IDS`；打开后是内容区整页视图 | 0 个同构抽屉；改为 5 种不同形态：右贴 360 抽屉、居中模态、palette、对话框、右键菜单 | **缺失 + 多出** | `index.html:182-186`、`00-core.js:244-280` vs `panels2.css:68`、`SettingsSheet.tsx` |
| 设置 | 整页视图，7 分类（外观 / 播放与频道 / 录制与预约 / 智能 / 快捷键 / 数据与更新 / 关于）+ 头部搜索框 + 每行 ↺ 默认 + 危险区 | 模态 840×620，5 tab（外观 / 播放 / 网络与引擎 / 账号 / 关于）+ 品牌块 + 版本脚注；无搜索、无重置、无危险区分区 | **形似神不似** | `SettingsDrawer.vue:58-92`、实测 `.set-nav` 7 键 + `nav-cap` 两组 vs `SettingsSheet.tsx:12-18` 实测 5 键 |
| 快捷键说明 | `?` 浮层（420×359，三组 12 条）+ 设置 › 快捷键页 + 空态 4 键 + 控件 `title` 里带键名 | 无浮层、无键位页；键位只散落在 `title` 里 | **缺失** | `19z-cinema-help.js:29-60`、`SettingsDrawer.vue:439-480`；实测 `#kbdHelpDlg.open=true` 420×359 |
| 皮肤 / 明暗 | 三轴：`data-skin`(5，UI 只露 3：默认/石墨/宣纸) × `data-theme`(light/dark/system) × `data-layout`(4) | `data-skin`(5，UI 露 5 张卡) × `data-theme`(3)；`data-layout` **未落地** | **部分一致** | `SettingsDrawer.vue:112-130`、`theme.css` §2 vs `state.ts:34-43`、实测 dataset 无 layout |
| 布局 | 4 档：原生 / 深色(focus) / 影院(cinema) / TV(tv)；实测影院下 screen 铺满 `[0,0,1440,852]`、nowbar 48 高；tv 下 screen 居中 `[568,86,815,742]` | 无（`LayoutMode = "native"\|"focus"\|"cinema"` 三值且未应用；**值域词表错了**：上游是 `classic`，合并时 `html[data-layout=classic]` 会全不匹配） | **缺失** | `01-settings.js:99`、`17-settings-ui.js:735` vs `types.ts:51`；口径见 `align-architect.md` §9 |
| 自更新 | 顶栏下 2px `#updStrip` + `#updDlg` 三段步骤（检查/下载/安装），无遮罩、无取消、可后台 | 无（关于页只读 kernel 信息） | **缺失** | `index.html:81,90-104` vs `SettingsAdvanced.tsx:461-500` |
| 首启引导 | 无全局向导；影院首启一次性卡（4 键 + 「知道了 / 别再提示」，8s 自隐）+ 空态键位行 | 空库三步清单（装 yt-dlp / 加订阅源 / 或直接搜）+ rail-empty | **形似神不似**（保留 NemoTube 版） | `19z-cinema-help.js:163-220` vs `Stage.tsx:162-200` |

### 1.1 NemoTube 独有（业务不同，**不做**；但外观必须服从小丑鱼规范）

订阅源管理（＋ / 右键菜单 / 重命名 / 删除确认）· 评论抽屉 · 历史 / 收藏 / 未读 / 只看未读 · ⌘K 远程搜索 + 粘贴解析链接 · 12 码错误表 + ErrorPanel · 账号同步（M2）· 首启三步清单。

### 1.2 NemoTube 独有但**属壳层**（与基准冲突，建议移除或归位）

| 多出项 | 为什么冲突 | 建议 |
|---|---|---|
| vrail 底部「切换皮肤」「切换明暗」两键 | 基准 classic 双轨下外观快切是**隐藏**的（实测 `themeToggle` rect `[0,0,0,0]`，`theme.css:6181`），外观只在设置页切；且基准图标画「点下去会变成什么」，NemoTube 是逐档轮转、`title` 写当前值 | 挪进设置 › 外观（A1 顺手删键） |
| 顶栏「播放链接」主按钮 | 基准顶栏 0 控件（`ui-contract.md` §3 硬约束，原生拖动区每加一颗都是风险） | 搬进侧栏页脚或搜索面板首行动作（A3） |
| 顶栏标题 + 副标 | 与 stage 头同文本重复出现 | 随 A2 清空顶栏后只剩一份 |

---

## 2. 交互逻辑与状态对照表

格式：小丑鱼怎么做 → NemoTube 现在怎么做 → 差异。

### 2.1 选中态

| | 内容 |
|---|---|
| 基准 | **全局唯一配方**（`ui-contract.md` §2）：brand-soft 底 + brand 字；列表卡 `.chan.on` = 品牌 12%→7% 微染 + 边框品牌 55% + 字重 600（`theme.css:1006-1011`）；例外只有网格 2px 竖条与 vrail 3px 光条 |
| NemoTube | **同一屏并存 5 套**：`.domain.on`（surface 底 + 左 3px 条，`app.css:42-43`）· `.rail-item.on`（surface 底 + brand + 600，`:65`）· `.btn.on`/`.chip.on`（brand-soft，`:125,:133`）· `.seg .btn.on`（surface 底 + 卡片阴影，`:143`）· `.vrow.on`（brand-soft、**无边框**，`:206`） |
| 差异 | `.rail-item.on` 与小丑鱼「brand-soft 底」不一致（改成 surface 底）；`.vrow.on` 缺边框 → 与小丑鱼列表卡配方不同；5 套应收成 1 套（+ vrail 光条一种例外） |

### 2.2 悬停 / 聚焦 / 禁用

| 态 | 基准 | NemoTube | 差异 |
|---|---|---|---|
| 悬停 | 卡边框转品牌 40%（`theme.css:1003`）；按钮底 surface-2 | 大体一致（surface-2 底） | 一致 |
| 聚焦 | `outline: 2px brand; offset: 2`（全局）+ 输入框自带焦点态（不吃品牌环） | `:where(button,a,[tabindex],input,select):focus-visible{outline:var(--focus-ring-w) solid var(--color-brand)}`（`app.css:22`） | 一致 |
| 禁用 | 两种合法：**灰着**（诚实，如配置导入三键「不做成 hidden」）与**隐藏**（条件不成立，rect 0×0） | `.btn:disabled{opacity:.45}`、`.domain:disabled{opacity:.55}`、`button:disabled{cursor:default}`（`app.css:10,44,114`） | 一致（直播域用「灰着」，符合基准「灰着比消失更诚实」） |

### 2.3 弹层开合与 Esc

| | 基准 | NemoTube |
|---|---|---|
| 打开 | `openDrawer(id)` → scrim `hidden=false`；设置额外写 `body.settings-view` | 各自组件条件渲染（`ui.settingsTab` / `ui.paletteOpen` / `ui.addOpen` / `ui.commentOpen`） |
| 关闭 | **一律** `closeDrawer(id)`（emit `ui:drawerClosed`，顺手摘 view 类与 aria-pressed），禁止手写 `hidden=true` | 各自 setState；设置靠 scrim `onMouseDown` 判 `e.target===e.currentTarget`（`SettingsSheet.tsx:34-37`） |
| Esc 顺序 | 流信息面板 → 抽屉（`DRAWER_IDS` 顺序，`00-core.js:411-419`）→ 退全屏 | dialog → 右键菜单 → ⌘K → 添加源 → 设置 → 评论抽屉 → 覆盖态 → ErrorPanel（`state.ts:552-563`）；全屏在 `store.tsx:994-1003` 先判 |
| 焦点 | 打开不强制移焦；Esc 后 `activeElement = BODY`（实测） | 打开把焦点移到 sheet tab / 关闭键（`SettingsSheet.tsx:27`）；Esc 后也是 `BODY`（实测） |
| 差异 | 基准「5 抽一个外壳、一个关法、一个顺序表」；NemoTube 每个弹层自己一套。**两边都没有焦点归还**（共同缺口，非差异，可不做） |
| 已对齐口径 | `export const DRAWER_IDS = ['dialog','menu','palette','addSource','settings','comment'] as const`（数组顺序 = Esc 优先级，编译期常量、不进 state）+ `type DrawerId` + `openDrawers(state)`；Esc / hideAll / anyOpen 三个消费方共用，新增成员靠 `Record<DrawerId, …>` 映射缺了 TS 报错。`play.overlay` / `error` / 退全屏 留在 Esc 链尾、不进清单（基准同样排除，`50-bindings.js:145-153`）。`aria-modal` **直接删**（基准实测 0 个，视图态不是模态）；nowbar 让位纯 CSS（`body.settings-view .nowbar{…}`），不在 JS 里隐藏 DOM——详见 `align-architect.md` §9 |

### 2.4 模态 vs 停靠（核心差异）

| | 基准 | NemoTube |
|---|---|---|
| 设置 | **内容区整页视图**：`body.settings-view`，面板 = 内容区原尺寸（实测 `[364,52,1076,848]`，nowbar 让位），无压暗 scrim，头部是「返回播放」胶囊而不是 ✕ | 居中模态 840×620 + 半透明 scrim + 右上 ✕（实测 `[300,140,840,620]`），`aria-modal="true"` |
| 提醒 / 指南 / 一起看 | 同构，同样是内容区整页视图 | 无对应业务（C） |
| 评论抽屉 | 基准无右侧滑出抽屉 | 右贴 360，`translateX(18px)` 入场（`panels2.css:68-70`），打开时画面让位 `--drawer-inset` |
| 差异 | 「改设置 = 切到另一页」vs「改设置 = 盖一个框」是产品语义差别，不是样式差别。NemoTube 的评论区可保留抽屉形态（业务独有），但设置应按基准改成视图 |

### 2.5 搜索入口

| | 基准 | NemoTube |
|---|---|---|
| 位置 | 侧栏顶部、分类下拉正上方：过滤框 275×36，输入即在当前列表**就地过滤** | 顶栏右侧 420×34 胶囊 → 打开 640×238 的 ⌘K 面板（远程 yt_search + 粘贴解析 + 首条立即播放/订阅） |
| 快捷键 | ⌘F（`50-bindings.js:155-161`）；设置视图内 ⌘F 转去聚焦设置搜索（`17-settings-ui.js:497-508`） | ⌘K（`App.tsx:42-48`）；⌘F 未绑 |
| 差异 | 基准没有模态搜索面板，也没有远程搜索；NemoTube 的 ⌘K 是**业务能力**（搜 YouTube / 粘链接），不能砍掉——两者分工并存，入口要各归其位 |

### 2.6 主题切换

| | 基准 | NemoTube |
|---|---|---|
| 入口 | 4 个：侧栏头顶键 / 设置 `seg('setTheme')` / 原生菜单 / 系统外观变化。双轨 classic 下侧栏那颗被 CSS 隐藏 → **可见入口只剩设置页**（实测） | vrail 两键逐档轮转（`Vrail.tsx:36-56`）+ 设置 5 卡皮肤 / 3 卡明暗 |
| 状态源 | 真相只有 `documentElement.dataset.theme`，用 MutationObserver 盯（`Sidebar.vue:166-172, 238-243`） | `store.tsx:1050-1060` 写 `dataset.skin` / `dataset.themeMode` / `dataset.theme`，多写了一个 `themeMode`（基准无此键） |
| 皮肤命名 | 默认 / 石墨 / 宣纸（UI 3 档；青瓷/靛蓝只在 `theme.css` 合法值里） | Day Glass / 石墨 / 纸张 / 青瓷 / 靛蓝（UI 5 张卡，`state.ts:34-41`） |
| 差异 | ① 轮转键与基准冲突（A1 删）；② UI 露 5 档 vs 基准 3 档（建议保留 5 档能力、把「Day Glass→默认」「纸张→宣纸」命名对齐，代价低）；③ `themeMode` 是 NemoTube 自造属性，基准无 |

### 2.7 布局切换

| | 基准 | NemoTube |
|---|---|---|
| 入口 | 设置 › 外观里运行期注入的 `#setLayout` 四段（原生/深色/影院/TV）+ 注「窗口宽度需 ≥ 961px 才生效」+ 窄屏禁非 classic；`cmds.on('layout-*')` 供菜单调用（`17-settings-ui.js:723-790`） | 无入口；`settings.shell.layout` 存着但无人读（`state.ts:55`） |
| 值域 / 落地 | `html[data-layout]`，`LAYOUTS = ['classic','focus','cinema','tv']`，非法值归一成 `classic`（`01-settings.js:99-100`） | 词表是 `native`（**合并时选择器全不匹配**）；`<html>` 上无 `data-layout` |
| 差异 | 布局轴缺失（B 档）。但**词表与属性落地是 A 档**：即使 M1.5 不激活布局轴，也要把 `native→classic`（hydrate 一处归一 + 写回）、`<html data-layout="classic">`、`index.html` 静态初值做掉——M1.5 恒 classic，零视觉变化，否则阶段 2 / 合并要补一层映射（口径见 `align-architect.md` §9；对应本文 A12） |

**口径（与架构师已对齐）**：字段保留不删（删要动 `schema_version`）；**不补 `tv`**（基准 tv 背后是 `19b-tv-mode.js` 985 行十尺交互，NemoTube 无对应物，加进类型 = 假能力）；归一化只落 `parseSettings` hydrate 一处，state 里只留 canonical，不留运行时映射层。

### 2.8 快捷键全集

| 类别 | 小丑鱼（`51-keys.js:129-147` + `hotkeys.rs:56-74`） | NemoTube（`App.tsx:38-94`） | 冲突 / 缺失 |
|---|---|---|---|
| 裸键 | 空格 暂停 · ↑↓ 换台 · ←→ 音量±5 · M 静音 · F 全屏 · R 重试 · E 节目单 · 1-9(+)(=) 数字跳台 1.2s 缓冲 · Backspace/Delete 清缓冲 · ? 快捷键浮层 · Esc 逐层退 | 空格 播放/暂停 · ←→ ∓10s seek · F 全屏 · Esc 逐层关 | **←→ 语义相反**（音量 vs seek）；缺 ↑↓ / M / R / E / 1-9 / ? |
| ⌘ 系列（19 条） | ⌘P 暂停 · ⇧⌘P 画中画 · ⌘R 重载 · ⇧⌘R 重试 · ⇧⌘D 收藏 · ⌘= 音量+ · ⌘- 音量− · ⇧⌘C 复制直链 · ⌘F 搜索 · ⌘U 检查更新 · ⇧⌘U 更新清单 · ⌘, 设置 · ⇧⌘O 浏览器打开 · ⇧⌘T 录制任务 · ⇧⌘A AI 管家 · ⇧⌘B 预约 · ⇧⌘W 一起看 · ⇧⌘G 节目指南 · ⌃⌘F 全屏 | ⌘K 搜索面板 · ⌘⇧V 粘贴播放 | 缺 ⌘, / ⇧⌘D（收藏）/ ⌘P 等；⌘K 在基准无对应（基准是 ⌘F） |
| 口径 | `KT_SHORTCUTS`（`00-core.js:178-187`）是唯一展示源，与 `handleShortcut` 同步；空态只用其中 4 键（`KT_EMPTY_KEYS`）；输入框聚焦时裸键不生效（`sendEditingState`） | 键位只写在 `title` 与 `aria-label` 里（如「（⌘K）」「（⌘⇧V）」），无集中表 | NemoTube 缺「一份可展示的键位表」 |

### 2.9 Toast 口径

| | 基准 | NemoTube |
|---|---|---|
| 形态 | 单节点 `#toast`，后到覆盖前；4000ms（`00-core.js:158-170`） | 栈式 `.toast-stack` 底部居中 `bottom:74px`；`ttl` 3000 / 带动作 5000（`store.tsx:164-174`）；另有连播倒计时、跳段「撤销」两条专用 toast（`Toast.tsx:17-52`） |
| 口径 | 「成功/失败都报，失败必须带原因」（`ui-contract.md` §7） | `kind: info/ok/error` + 图标 + 可选动作按钮 | 
| 差异 | 单条覆盖 → 堆叠：基准不排队所以不存在「三条同时挂」的情形；NemoTube 的「撤销」「去登录」是独有能力，**建议保留堆叠**，只把基础时长对齐到 4000ms |

### 2.10 空 / 载入 / 错 三态

| 态 | 基准 | NemoTube |
|---|---|---|
| 空 | 覆盖层：图标 + 「选一个频道开始」+ 副标 + 4 键位 + 「更多快捷键：点底栏 ? 或按 ? 查看」（`Screen.vue:47-61`，实测 innerText 逐字一致） | `EmptyStage`：icon + 标题 + 说明；空库另有 `<ol>` 三步清单（`Stage.tsx:162-200`） |
| 载入 | 文本覆盖层 `setOverlay('正在连接…' / '正在重试…')` | 5 行骨架 `.vrow-skel` + `.spinner`（`Stage.tsx:112-124`） |
| 错 | 覆盖层 `bad=true`（红字）+ 可选链接，无错误码 | `ErrorPanel`：`role="alertdialog"` + 错误码 + 中文一句 + 动作按钮 + Tab 环 + 不可恢复提示（`ErrorPanel.tsx:46-97`） |
| 差异 | NemoTube 错误态更重（12 码表是业务），**保留**；空态按基准补 4 键位行（无对应键的项不写） |

### 2.11 设置结构

| | 基准（`SettingsDrawer.vue` 实测） | NemoTube（`SettingsSheet.tsx` 实测） |
|---|---|---|
| 外壳 | `.settings.settings-tabbed`，内容区整页视图 | `.sheet` 840×620 模态，`aria-modal`（定：改视图后 `aria-modal` 删、留 `role="dialog"` + `aria-label`） |
| 导航 | 两组标题（日常 5 / 系统 2）+ 7 键（外观 / 播放与频道 / 录制与预约 / 智能 / 快捷键 / 数据与更新 / 关于），每键带 16px 图标 | 品牌块（tube 圆徽 + 「设置 / NemoTube」）+ 5 键（外观 / 播放 / 网络与引擎 / 账号 / 关于）+ 底部版本脚注 |
| 头部 | 「返回播放」胶囊 + 标题 + **设置搜索框**（`#setSearch`，⌘F 聚焦，Esc 清查询）+ 提示行 | 只有右上 ✕ |
| 页内 | 页头 `pane-title` + `pane-desc` + 影响范围 chips；`details.adv` 折叠高级项；危险区；每行 ↺ 恢复默认 + 「已改动 N 项」条 | `h3.set-h` + `p.set-p` 直陈；无 chips、无折叠、无重置 |
| 差异 | 分类数 7 vs 5（映射：`智能` ↔ `网络与引擎`+AI；`快捷键`/`数据与更新` 缺；`账号` 是 NemoTube 独有）；搜索/重置/chips/折叠整套缺 |

### 2.12 首启引导

基准无全局首启，只有「影院首次进入浮一张卡」+ 空态键位行；NemoTube 是空库三步清单。两者都是「空态即引导」，NemoTube 的版本信息量更大、**保留**，只补键位行。

---

## 3. 对齐范围建议（M1.5 对齐冲刺）

**原则**：A 档只动壳层与交互（用户可感知，不引新业务、不改 IPC）；凡依赖 M2 能力的一律 B；业务本就不同的进 C。

### A 档 · 必须现在对齐（12 条 · ≈ 4.6 人日）

| # | 做什么 | 为什么（用户可感知） | 证据 | 人日 |
|---|---|---|---|---|
| A1 | 64px 轨按基准重建：频道库 ｜（杠）收藏 · 历史 ｜ 设置沉底；按钮 50×46、图标 20px、圆角 10；**删掉皮肤/明暗循环两键**；直播域键随域轨一起退场 | 左边第一列现在是「域切换」，用户按基准的肌肉记忆点第二个键会点到「直播(灰)」 | `19-railbar.js:37-108`、`theme.css:6060-6190` | 0.5 |
| A2 | 顶栏清空成在播面包屑（圆徽 + 台名 › 节目名 + 已播%）；未播放显示「未播放」；可见控件 0 | 现在顶栏标题与 stage 标题重复，且搜索/播放链接挤在原生拖动区 | `TopBar.vue:52-66`、§3 判据 | 0.5 |
| A3 | 搜索去顶栏：侧栏加 inline 过滤框（`role=search`，275×36，输入即过滤）；⌘F 绑聚焦；⌘K 面板保留为「搜 YouTube / 粘链接」 | 「我在列表里找一条」不该弹一个盖住全屏的框 | `Sidebar.vue:373-392`、`50-bindings.js:155-161` | 0.5 |
| A4 | 侧栏头改「品牌字标 + 版本胶囊」+ 图钉（钉住=收起 rail）；「订阅 / N 源 · M 有更新」降到副行 | 基准头顶是「你是谁 + 钉住」，现在是一个会被忽略的小标题 | `Sidebar.vue:337-370`、实测 v2.1.4 | 0.25 |
| A5 | 侧栏页脚改只读读数行（`tabular-nums` + `nowrap`）；代理 / yt-dlp 两枚 chip 挪到副行 | 现状是两枚可点 chip，与基准「读数」不同义；截断会挤掉下面列表高度 | `theme.css:802`、实测 `[76,860,275,20]` | 0.25 |
| A6 | 设置从 840×620 模态 → 内容区整页视图：头部「返回播放」胶囊 + 设置搜索框；导航分两组；先落 5 个有内容的分类（外观 / 播放与频道 / 账号 / 关于 / 数据与更新） | 「改设置」基准是切页不是盖框；顺带解决现在设置里没有搜索 | `SettingsDrawer.vue:58-92`、实测 `[364,52,1076,848]` | 0.75 |
| A7 | 加 `?` 快捷键浮层 + 设置 › 快捷键 页（内容先只写 NemoTube 真实键位） | 基准有可查键位的地方，现在只能从 title 里猜 | `19z-cinema-help.js:29-60`、`SettingsDrawer.vue:439-480` | 0.5 |
| A8 | 选中态收敛成一套配方（`.rail-item.on` 改 brand-soft 底；`.vrow.on` 补品牌边；`.seg .btn.on` 与 `.btn.on` 合一） | 同一屏 5 种「选中」长相，像三个不同的应用拼起来 | `app.css:42,65,125,143,206` vs `theme.css:1006` | 0.25 |
| A9 | Toast 基础时长 3000 → 4000；堆叠保留 | 口径对齐，改动一行 | `00-core.js:169` vs `store.tsx:172` | 0.1 |
| A10 | 空态补 4 个 `kbd` 键位行（只写真实可用的键） | 基准空态第一屏就教怎么用 | `Screen.vue:47-61` | 0.25 |
| A11 | 弹层单一出口：`actions.closeDrawer(id)` → reducer；`DRAWER_IDS` 编译期常量（顺序即 Esc 优先级）+ `openDrawers()` 选择器；body 类（`settings-view` 等）在 store 投影 effect 里按「drawerId→body 类」表同步，组件不写 classList；`aria-modal` 删 | 现在 5 个弹层 5 套关法，后面再添一个必漏 | `00-core.js:244-280`、`state.ts:552`；分项见 `align-architect.md` §9 | 0.5 |
| A12 | 契约词表对齐（零视觉变化）：`LayoutMode` `native→classic`（不补 tv）+ hydrate 一处归一写回 + `<html data-layout="classic">`（与 skin/theme 同一个 effect）+ `index.html` 静态初值；**开关不上 UI** | 用户这版看不到差别，但不做的话合并时 `html[data-layout=classic]` 全部不匹配 | `01-settings.js:99-100`、`store/state.ts:91-104`、`align-architect.md` §9 | 0.25 |

**A 档合计 ≈ 4.6 人日**（不含设计师 T2 的 token / 间距归一，也不含开发自测时间）。

### B 档 · 可延后（9 条 · ≈ 8.25 人日）

| # | 做什么 | 前提 | 人日 |
|---|---|---|---|
| B1 | 画面内 `#playbar`（暂停/重试/音量/画质/PIP/全屏 36×36 裸图标，5s 隐身，`pointer-events:none`） | M1.5 W3/W4 嵌入落地 | 1.0 |
| B2 | nowbar 从「控制条」改「信息条四槽」（台名 + 收藏星 / 节目名 / 源切换 / 外部播放器） | 同 B1（控制搬去画面里之后） | 0.5 |
| B3 | 布局 focus（频道库浮层抽屉） | `--vrail-w` / `--rail-w` 已就位之后 | 0.5 |
| B4 | 布局 cinema（64 轨黑渐变 + screen 满铺，nowbar 48） | 同 B3 | 0.5 |
| B5 | 布局 tv（十尺模式，遥控五键） | 无人用，放最后 | 2.0 |
| B6 | 侧栏宽度拖拽 220–460 + 双击复位 + 收起记忆（只拖预览、松手落盘） | 不影响 M1.5 验收 | 0.5 |
| B7 | 应用图标 4 → 8×2（浅/深各选各的） | 需要图标资产（设计） | 0.5 |
| B8 | 自更新：顶栏下 2px strip + 三段步骤框 | Tauri updater + 签名（M3） | 2.0 |
| B9 | 正在播置顶卡 now-card + 分组吸顶 `grp-hd` + 密度 标准/紧凑 | 列表已有分组概念后 | 0.75 |

### C 档 · 不做（业务不同 · 15 条）

直播线：EPG 九宫格、预约/录制（notify 视图）、AI 管家、一起看、直播源与央视频中继、源切换 `srcSwitch`、外部播放器（VLC/Infuse/IINA）、画质档位 `hqBtn`。
NemoTube 侧独有、同样不进对齐：订阅源管理、评论抽屉、历史/收藏/未读、⌘K 面板、12 码 ErrorPanel、账号同步、首启三步清单。

> C 档不变的只是「功能不做」，**外观必须服从小丑鱼规范**（字阶 / 间距 / 圆角 / 图标 40 枚同族 / 选中态 / 焦点环）——归设计师 T2，本文不重复。

---

## 4. 需要用户拍板的 3 条

### 决策 1 · 64px 轨的定位（最重的一条）

| 选项 | 内容 | 代价 |
|---|---|---|
| **A（推荐）** | 改成基准的「应用导航图标轨」：频道库 ｜ 收藏 · 历史 ｜ 设置沉底；域切换（视频/直播）退场 | 直播域入口这一版消失，Phase C 论域时以一枚轨键加回；频道库键的语义变成「开关侧栏」 |
| B | 保留现在的「域切换轨」，其余都照基准改 | 第一列结构跟基准不一样，「高度一致」只剩皮；合并时这列要重做一遍 |
| C | 两轨并存（域轨 64 + 导航轨 64 + 侧栏 300） | 窄窗被三列挤掉 128px；基准没有这个结构 |

### 决策 2 · 搜索入口怎么放

| 选项 | 内容 | 代价 |
|---|---|---|
| **A（推荐）** | 顶栏的胶囊撤掉；侧栏顶部加 inline 过滤框（⌘F），⌘K 面板保留，专管「搜 YouTube / 粘贴链接」 | 两个搜索入口，得靠占位文字与快捷键区分职责（侧栏=本地过滤，⌘K=远程+粘贴） |
| B | 只留侧栏过滤框，删掉 ⌘K 面板 | 失去远程搜索与粘贴即播；这是 M1 已验收的能力，等于回退 |
| C | 保留顶栏胶囊，只把 ⌘K 换到 ⌘F | 顶栏 0 控件的硬约束（原生拖动区）破；与基准相反 |

### 决策 3 · 布局做几档

| 选项 | 内容 | 代价 |
|---|---|---|
| **A（推荐）** | M1.5 只对齐 classic（原生），布局轴不上 UI；但词表 / `data-layout` 照 A12 先做（零视觉变化） | 设置里暂时没有「布局」那一行；用户要按基准切影院得等 B 档 |
| B | classic + focus + cinema | 多 1 人日，且两档都依赖 `--vrail-w` 联动，会拖 M1.5 主链（嵌入播放） |
| C | 4 档全做（含 TV 十尺） | 再 +2 人日；TV 模式是遥控器场景，Mac 上无人用 |

---

## 5. 代劳决定（我定的，不用用户看）

| 决定 | 我选了什么 | 为什么 | 改的代价 |
|---|---|---|---|
| ←→ 键语义 | 保留 NemoTube 的 ∓10s seek，不改回基准的「音量 ±5」 | 视频域有片长，seek 是主操作；音量已有 ⌘= / ⌘-（基准既有键） | 低：一条 keydown 分支 |
| ⌘K vs ⌘F | ⌘K 留给搜索面板；新增 ⌘F = 聚焦侧栏过滤框（与基准同名同义） | 两键不冲突，各自一个入口 | 低 |
| 皮肤 UI 露几档 | 保留 5 张卡，命名对齐成「默认 / 石墨 / 宣纸 / 青瓷 / 靛蓝」 | 基准 UI 只露 3 是历史取舍，能力 5 档都在 `theme.css`；删两张是能力倒退 | 低 |
| `themeMode` 属性 | 保留（基准无） | 基准用 `settings.theme` + 解析后的 `data-theme`；NemoTube 多存一份模式便于还原 system | 低 |
| 设置面板形态 | 改成整页视图，不是把数字从 840×620 调成 860×680 | 基准 v2.1.4 实测已是视图 `[364,52,1076,848]`；`ui-contract.md:101` 写的 860×680 是旧口径，**以实测为准** | 中：涉及 store 的 `settingsTab` 语义与 nowbar 让位 |
| Toast | 保留堆叠（撤销 / 去登录要用），只对齐基础时长 | 堆叠是超集，单条是它的子集 | 低 |
| 抽屉外壳 | 统一骨架 + 单一 `closeDrawer(id)` + `DRAWER_IDS` 编译期清单；评论抽屉保留右贴 360 形态 | 评论是业务独有，形态可不套基准；但关法必须一个出口 | 中：5 个组件都要接同一个出口 |
| 弹层/视图同体 | 不拆两套 DOM：`.settings-scrim > .settings` 常驻挂载只翻 `hidden`，视图态用基准同名 `body.settings-view` 当 CSS 唯一开关 | 小丑鱼就是「一个骨架两种态」（`index.html:182-186` + `00-core.js:244-280`）；拆两套合并时要合 | 低 |
| 布局值域 | `native → classic`，不补 `tv`，字段保留 | 上游 `LAYOUTS` 是 classic；tv 无对应物，加进类型是假能力 | 低：hydrate 一处 + 一个类型 |

---

## 6. 验收口径（A 档做完怎么判，1440×900 实测）

| # | 断言 | 目标值 | 现状 |
|---|---|---|---|
| 1 | `.topbar` 可见控件数 / 子节点数 | 0 / 1 | 2 / 5 |
| 2 | vrail 按钮几何 | 50×46，图标 20，设置键距底 12（y≈842） | 36×36（vbtn），设置 y=852；域键 48×53 |
| 3 | 侧栏过滤框 rect | ≈ 275×36，x = rail.left + 12 | 无此元素 |
| 4 | 设置打开后 `.settings` rect | = 内容区（1076×848）+ body 有 view 类，无 scrim 压暗 | 840×620 模态 |
| 5 | `?` 打开浮层、Esc 关 | open=true → false | 无浮层 |
| 6 | 选中态配方数（grep `.on` 底/边） | 1（vrail 光条为唯一例外） | 5 |
| 7 | 两页 pageerror | 0 | 0（实测） |
| 8 | `<html data-layout>` | `classic`（A12 后） | 无该属性 |
| 9 | 全仓 `aria-modal` 出现次数 | 0（基准 `web-next/src` + `web/js` 实测 0） | 6（SettingsSheet:38 / ErrorPanel:53 / AddSourceDialog:42 / SearchPalette:230 / Dialogs:156,210） |

> 第 9 条的口径（架构师 §9.2 #5 + `docs/UI-CONTRACT.md` §4 已成文）：**全仓归 0，ErrorPanel 不设例外**——判据是「声明必须与实现一致」：6 处都没有背景 inert、也没有焦点陷阱，`ErrorPanel` 只盖 `.stage-wrap`（rail / topbar / nowbar 仍可操作），写上 `aria-modal="true"` 会让读屏把可操作的区域藏掉，是假声明。保留各 `role`（`dialog` / `alertdialog` 都不动）+ `aria-labelledby/describedby` + 关闭键 `aria-label` + 打开移焦。真模态另立、不靠属性假装（原生 `<dialog>.showModal()` 或自建焦点陷阱 + 背景 inert）。

---

## 附录 · 复核方法

```bash
# 1) 起两个页面（若没起）
cd /Users/sean/Projects/KaiTai-Live/web && python3 -m http.server 8731 --bind 127.0.0.1   # 基准
cd /Users/sean/WorkBuddy/spaces/2026_12_18_11-00-07/nemotube/web && npx vite preview --port 4173 --strictPort --host 127.0.0.1

# 2) 重跑取证（1440×900，只取 DOM 几何 / 文本 / 属性，不看截图）
node /Users/sean/WorkBuddy/spaces/2026_12_18_11-00-07/.workbuddy/align/pm-probe.mjs \
  > /Users/sean/WorkBuddy/spaces/2026_12_18_11-00-07/.workbuddy/align/pm-probe.out.json

# 3) 分别读 CLOWN / NEMO 两段（pm-clown.json / pm-nemo.json 已拆好）
```

**已知偏差（诚实说明）**：`ui-contract.md:101` 写设置面板「860 宽 / 固定 680 高」，是 SET-VIEW（2026-12-16）之前的旧口径；v2.1.4 实测是内容区整页视图 1076×848。本文一律以实测为准；基准仓库只读，本次未在其中留任何注记或改动。

**取证边界**：① 只测了 1440×900 一档视口（960 / 1280 的响应式归设计师与架构师）；② 未看截图，结论全部来自 `getBoundingClientRect` / `innerText` / `dataset` / 源码行号；③ 未使用 IMA 知识库（连接器不可用）。
