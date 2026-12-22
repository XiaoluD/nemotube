# 设计评审 · P01 五区壳（M1）

| 项 | 内容 |
|---|---|
| 版本 | v1 · 2026-12-22 · 设计师 颜好看 |
| 评审对象 | `web/`（38 文件 ≈9.0k 行）· P01 五区壳 · 完整 P01 页 + 补屏（评论抽屉）· `tokens.css` 小丑鱼 v1.2 |
| 基准 | `web/src/styles/tokens.css`（小丑鱼 v1.2）· `docs/P01-COMMENTS.md` · `docs/IPC.md` · `DECISIONS.md` §12 |
| 方法 | **不读截图**（本机无 OCR）。全部结论来自：无头 Chrome 1280×800 / 960×620 / 2560×1440 的 DOM 几何 + `getComputedStyle`；对比度按 `tokens.css` 的 hex 重算（WCAG 相对亮度）；交互态用 `elementFromPoint` 命中测试；焦点环用真实 `Tab` 键事件；空态用 `dist` 里的真 CSS 复刻首启 DOM 实测。脚本命令见 §9。 |
| 范围 | 只读评审。`web/src`、`src-tauri`、`crates` 一行未改。改法以补丁片段写到本文，交前端落地。 |
| 产出 | 本文 + `docs/DESIGN.md`（tokens 之外的用法约定：刻度 / 语义色四件套 / z 阶 / 断点 / 禁用清单） |

---

## 0. 总评与分项分

**总评：7.3 / 10（B+）—— M1 可放行，改完 §2 三条 + §4 的 4 条对比度可到 A-。**

这套壳的**结构**是好的：五区职责清楚（域轨道 / 订阅轨 / 顶栏 / Stage / 播放条），信息架构没有废话，状态覆盖（空 / 载 / 错 / 无权限 / 超限）比我见过的多数 M1 前端完整，焦点环、`prefers-reduced-motion`、`aria-*` 都真做了，token 卡也在。扣分全部集中在**"刻度没有钉死"**和**"角落状态没实测过"**：46% 的间距值不在声明的刻度上、12 处字号硬编码绕过 token、z-index 8 个值只有 2 个走变量、最小窗口下播放条塌掉、评论抽屉盖住自己的开关。这些不是审美分歧，是可测的定义缺口。

| 维度 | 权重 | 分 | 依据（数值） |
|---|:--:|:--:|---|
| UX 信息架构（五区 / 入口≤5 / 视图模型） | 15% | **9.0** | 一级入口 3（全部更新/历史/收藏）+ 源列表；视图 5 种；五区实测精确落在 64/300/52/弹性/60 |
| UX 状态覆盖（空/载/错/无权限/超限） | 10% | **8.0** | 空态 6 分叉、骨架 3 处、ErrorPanel 自动聚焦主按钮；扣分：首启空态内容单薄（§2 改-2） |
| UI 层级与密度 | 15% | **7.5** | 首屏 7 行（行高 101.5）、标题 13px；主角是 Stage 不是 Nowbar（60px 条，无强色）；扣分：强调色同屏 14 处文字 + 2 处实底，层级被"新"标记稀释 |
| UI 色彩与对比 | 15% | **7.0** | 19 组文字/底色对，4 组 < 4.5（danger 4.38、chip-danger 3.98、选中态 brand 4.38、播放行 meta 4.39）；brand 5.56 ✓ |
| UI 排版（中文 / 字号档） | 10% | **6.5** | 6 档字号但 11px 用了 71 处、10px 8 处、9px 1 处；6 处负字距打在中文标题上；行高 1.4/1.62 尚可 |
| UE 反馈与恢复 | 10% | **8.0** | 每动作有回执：进度条拖动乐观更新 + 松手才 seek、toast 3 类、ErrorPanel 给码 + 动作；扣分：退场无动效（瞬断） |
| UE 热区与键盘焦点 | 10% | **6.5** | 53 个交互体 < 44px（最小 24×24 更多按钮、4px 高进度条、30px 传输键）；焦点环 8 连 Tab 全部 2px 实心描边 ✓ |
| 设计契约与 token 一致性 | 15% | **6.0** | 间距脱板 160/349（46%）；字号硬编码 12 处；圆角 16 种值；z-index 6/7/8/140 硬编码；语义色缺 info |
| **加权** | 100% | **7.3** | 1.35+0.80+1.125+1.05+0.65+0.80+0.65+0.90 = 7.33 |

---

## 1. 证据基线（实测快照，不改动时的值）

### 1.1 五区几何（1280×800，未播放 / 播放中）

| 区域 | 未播放 | 播放中 | 设计值 | 判定 |
|---|---|---|---|---|
| `.vrail` | 64×800 | 同 | `--vrail-w: 64` | ✓ |
| `.rail` | 300×800 | 同 | `--rail-w: 300` | ✓ |
| `.topbar` | 916×52 | 同 | `--topbar-h: 52` | ✓ |
| `.stage` | 916×748 | 916×**688** | 弹性 | ⚠ 起播时 Stage 高度 −60px（布局位移） |
| `.nowbar` | 不渲染 | 916×60 | `--nowbar-h: 60` | ✓ |
| 文档横向溢出 | 0（`scrollWidth == clientWidth == 1280`） | 0 | – | ✓ 三档窗口均无横向滚动 |

### 1.2 三档窗口（同一份 mock 数据）

| 档 | 主区宽 | 行高 / 缩略图 | 侧栏留白 | 其它 |
|---|---|---|---|---|
| 2560×1440 | 2196 | 102 / 152 | **左 628 · 右 628**（`.stage-inner max-width:940`） | 行宽 908 = 主区 41%；顶栏控件在 x 2016–2544，与内容列脱节 |
| 1280×800 | 916 | 102 / 152 | 左 16 · 右 16 | 首屏 7 行 |
| 960×620（`minWidth`） | 596 | 88 / 128 | 左 12 · 右 12 | 首屏 6.4 行；**Nowbar 塌陷**（§2 改-3） |

### 1.3 字号直方图（1280，未播放）

`10px×2 · 11px×71 · 12px×36 · 13px×36 · 15px×2 · 22px×1`（元素数，含值文本）。
声明面（3 个 css 文件）：`var(--text-micro)×45 · --text-meta×32 · --text-page×22 · 10px×8 · --text-now×6 · --text-body×4 · --text-title×2 · --text-brand×2 · 15px×1 · 9px×1 · 28px×1 · clamp(18px,2.4vw,26px)×1 · .94em×1` → **12 处绕开 token**。

### 1.4 对比度重算（对 `tokens.css` 原值，非目测）

| 组合 | light | dark | 判定 |
|---|:--:|:--:|---|
| ink on bg / on surface | 15.46 / 16.83 | 16.07 / 14.57 | ✓ |
| ink-2 on bg / on surface / on sidebar | 7.11 / 7.74 / 6.73 | 8.23 / 7.46 / 7.90 | ✓ |
| **ink-3 on bg / surface / sidebar** | **4.87 / 5.30 / 4.61** | 5.84 / 5.30 / 5.61 | ✓（余量 2–8%，见 §4-5） |
| **brand on bg / surface / sidebar** | **5.11 / 5.56 / 4.84** | 7.40 / 6.71 / 7.11 | ✓ |
| on-brand on brand | 5.56 | 7.40 | ✓ |
| ok / warn on surface | 5.95 / 5.93 | 9.20 / 8.01 | ✓ |
| **danger on bg** | **4.38** | 6.29 | ✗ |
| **danger 文字 on 12% danger 底（chip-danger / pal-err / form-err）** | **3.98** | 4.91 | ✗ |
| **toast-error：bg 色文字 on danger** | **4.38** | 6.29 | ✗ |
| **`.rail-item.on`：brand on brand-soft 叠 sidebar** | **4.38** | 5.69 | ✗ |
| **`.vrow.on .m`：ink-3 on brand-soft 叠 bg** | **4.39** | 4.73 | ✗ |
| `--color-line` on bg（非文字边界 3:1） | 1.16 | 1.40 | ✗（装饰线可接受；`.input` 边框 line-strong 1.35 → 输入框边界不足 3:1，P2） |

### 1.5 交互态实测（1280×800）

- 起播：点行 → `.vrow.on` 高亮 + 缩略图内 "解析中/播放" 状态层；Nowbar 出现（250px 主块 / 控制 98 / 时间 38 / 轨道 201 / 连播 72 / 音量 116 / 全屏 30）。
- 覆盖态：`PlayerOverlay` 916×688，`scrollHeight == clientHeight`（无滚动）；`.po-screen` 820×461；`.po-ctl` 820×44，9 个子项。
- 评论抽屉：x 920→1280（360 宽，z-index 7），首屏 12 条，正文 13px/1.62，作者 12px，元信息 11px。
- 设置弹层：840×620，导航 190，5 个 tab（各 34 高），5 张皮肤卡，`scrollHeight == clientHeight`。
- ⌘K：640×239，输入 15px，结果行 51 高（缩略图 64×36）。
- 添加订阅：500×363，输入 36 高，hint 块完整。
- 网格：4 列（`auto-fill minmax(210px,1fr)`），卡 212×215，缩略图 196×110。
- 焦点环：连续 8 次 `Tab` → 全部 `outline: 2px solid rgb(184,64,10)` + `outline-offset: 2px`（含 vrail 36px 圆钮、rail 28px ＋、rail-item 32px）。✓
- 空态（首启复刻）：`.empty` 232 高，位于 y 109–341 → **下方 459px（61%）空白**；CTA 89×32；rail 空态 103 高；`yt-dlp 未找到` chip 12px / 24 高 / 对比度 3.98 / y≈755。
- 深色：`data-theme=dark` → bg `#0e1014`、ink-3 `#868f9f`、brand `#ff7a54`、rail `#12151b`，`.rail-item.on` = `rgb(255,122,84)` on `rgba(255,122,84,.15)`（5.69 ✓）。

---

## 2. 三条要改（按影响排序）

### 改-1 ｜重｜评论抽屉打开后盖住「评论」开关与覆盖态的「返回列表」→ P01 写明的关闭路径是死的

**现象**：覆盖态右下/右上的两个按钮被抽屉压住，点不到；用户能用的只剩抽屉右上 ✕ 和 Esc。

**证据**（1280×800，`elementFromPoint` 命中测试）：

| 目标 | 矩形 | 中心点命中 | 结果 |
|---|---|---|---|
| `.po-top` 的「评论」按钮 | x 1190–1262, y 62–94 | (1226,78) → `BUTTON.btn btn-sm`（抽屉内的 ✕） | **covered** |
| `.po-ctl` 末尾「返回列表」 | 中心 (1183,705) → `DIV.c-text` | **covered** |
| 抽屉本身 | x 920–1280（360 宽），`z-index: 7`（`panels2.css:67`） | – | 叠在 `z-index: 6` 的覆盖态之上（`panels.css:6`） |

`docs/P01-COMMENTS.md` §1 写的关闭路径是「再点图标 / 点播放画面 / Esc」——第一条在 1280 与更窄窗口都点不到；面板打开后 Escape 只关抽屉（实测 `drawer:false, overlay:true` ✓，这条没问题）。M1 真机里评论两条命令是占位、返回 `NETWORK`，所以**真实路径是：点开评论 → 抽屉里一行红字「评论加载失败 · 重试」→ 挡住自己 → 只能靠 Esc**。

**改法**（纯 CSS，不动 JSX；`:has()` 在 WKWebView 16+/Chrome 105+ 可用）——抽屉打开时让覆盖态的控件列让位 368px：

```css
/* panels.css 末尾 */
.stage-wrap:has(.drawer) .po-top   { padding-right: 368px; }   /* 评论开关回到可见区 */
.stage-wrap:has(.drawer) .po-info  { padding-right: 368px; }   /* 返回列表 / 点赞 / 稍后看 让位 */
.stage-wrap:has(.drawer) .po-screen-wrap { padding-right: 360px; }
```
备选（更省事但会损失「画面与抽屉并排」的观感）：抽屉改 `top: 56px` 并给 `.po-top` 加 `position: relative; z-index: 8`，只保证开关可点。
**验收**：1280/960 两档，抽屉打开时 `elementFromPoint` 命中「评论」开关与「返回列表」均为自身；关抽屉后几何回到基线。

---

### 改-2 ｜重｜首启空态（真实 `data_root` 空库）：两处引导文案互相矛盾、出现内部词、yt-dlp 前置缺失、空态贴顶留 61% 空白

**现象**：Tauri 首次打开是空库（mock 里看不到这个状态）。首屏只有一块 232px 的说明，下方 459px 空白；同一个 ＋ 按钮，两处文案一个说"左上角"一个说"右上角"；还有"rail 头"这种用户看不懂的词。而新 Mac 没装 yt-dlp 时，第一次「添加订阅源」**必然**失败。

**证据**：
- `Stage.tsx:172` — `"点左上角 ＋（或 rail 头的 ＋）粘贴频道、@handle 或播放列表链接"`
- `Rail.tsx:84` — `"点右上角 ＋ 粘贴频道、@handle 或播放列表链接"`
  同屏两说；`rail` 是组件名不是用户词；实测 ＋ 在 rail 头右侧 (x≈322, y≈14)，既非"左上角"也非"右上角"。
- 实测：`.empty` 232 高（y 109–341），`.stage` 748 高 → 空白 459px（61%）；`.empty-act` = 89×32（主按钮还没 stage 头里的图标按钮大）。
- 硬前置：`src-tauri/src/domain/library.rs:198-207` `fetch_entries()` 找不到 yt-dlp 直接 `YTDLP_MISSING` → 首启"添加源"必失败；`web/src/core/errors.ts:25-28` 文案与动作是好的（复制 `brew install yt-dlp`，`:86`），但**要等用户撞上才出现**。首启屏唯一的信号是 rail 底部 12px 的 `yt-dlp 未找到` chip：实测对比度 **3.98:1**、y≈755、距底 16px。
- 另：`Stage.tsx:189` "点 ☆ 收藏" 指的是 `Icon name="star"` 的 SVG，不是 ☆ 字形；`CommentDrawer.tsx:339` 用文字 `♥ 作者`，而 `Icon.tsx:159` 已有 `heart`。

**改法**（`EmptyStage` 的 `!hasSources` 分支，约 20 行）：
1. 文案统一成一句、去掉内部词：`"点左侧「订阅」栏右上角的 ＋，粘贴频道、@handle 或播放列表链接"`；`Rail.tsx:84` 改成同一句。
2. `hasSources === false` 时把空态写成**三步清单**（`<ol>` 真列表，不用编号字面量）：
   - 装 yt-dlp（仅当 `probe?.ytdlp.ok === false` 才显示并置顶）→ 次按钮「复制安装命令」，复用 `errors.ts:86` 的 payload；
   - 添加订阅源 → 主按钮（现有）；`rail-empty` 里也放一颗同样的按钮，两条入口都给按钮，不只给文字；
   - 或用 ⌘K 搜一条直接播（纯文字，接搜索胶囊）。
3. 几何：`.empty{min-height: min(560px, 62vh); justify-content:center}`（`app.css:255`），让空态在 Stage 里有重心；`.empty-act{height:40px;padding:0 18px}`。
4. 若 `probe.ytdlp.ok === false`，把 rail-foot 的 `yt-dlp 未找到` 换成可点击的引导条（`--color-danger` 换色见 §4-4）。

**验收**：清空 `library.json` + 无 yt-dlp 冷启 → 首屏能一眼看出"要先装 yt-dlp"；三处文案对 ＋ 位置说法一致；空态块垂直重心在 Stage 中线 ±60px。

> 与 PM 的 `docs/reviews/pm-m15.md` W6「空库首启引导」是同一件事——W6 的验收标准里建议直接引用本条。

---

### 改-3 ｜中高｜最小窗口 960×620：Nowbar 塌陷（标题 0 宽、进度条 60px）+ 进度条热区只有 4px

**现象**：`minWidth: 960`（`tauri.conf.json:19`）下，播放条把"正在播什么"和"播到哪"都挤没了；全项目两条 `@media (max-width: 900px)` 永远不会命中（窗口最小 960）→ 是死代码。

**证据**（同一视频，三档宽度实测）：

| 宽 | `.now-main` | `.now-meta`（标题区） | `.track` | `.vol-range` |
|---|---|---|---|---|
| 1280 | 250 | 158（占满） | 201 | block |
| 1100 | 184 | 98（需 195，已截断） | 87 | block |
| **960** | **71** | **0**（`scrollWidth 195 / clientWidth 0`） | **60** | **仍然 block** |

- `app.css:268` `.now-main{flex:0 1 250px}` → 可缩到 0；`app.css:283` `.nowbar .track{flex:1 1 120px;min-width:60px}` → 60px 是设计允许的下限。
- `panels2.css:274-279` 的 `@media (max-width:900px)`（隐藏 `.vol-range`、rail 236px、sheet-nav 150px）在 minWidth 960 下不可达。
- 热区：`.track{height:4px}`（`app.css:293`，hover 6px）——拖一条 4px 高的进度条；`.nowbar .btn{height:30px}`（`app.css:266`）、主播放键 34px（`:279`）。

**改法**：
```css
/* app.css */
.now-main{flex:1 1 250px;min-width:180px}              /* 不再缩到 0 */
.nowbar .track{flex:1 1 160px;min-width:120px}
.track::before{content:"";position:absolute;inset:-8px 0}   /* 视觉 4px，热区 20px（.track 已 position:relative） */
.nowbar .btn{height:34px} .nowbar .btn-icon{width:34px}
.nowbar .main-play{width:38px!important;height:38px!important}
/* panels2.css：把 900 断点重定到 minWidth 之上 */
@media (max-width:1180px){ .nowbar .vol-range{display:none} .nowbar .autonext span{display:none} }
@media (max-width:1040px){ .rail{width:264px;flex-basis:264px} .sheet-nav{width:160px;flex-basis:160px} }
```
**验收**：960 宽 + 播放中 → `.now-meta` ≥ 140px、`.track` ≥ 120px、音量条已隐藏；`.track` 的命中高度 ≥ 20px（`getBoundingClientRect` 用 `::before` 时用 `document.elementFromPoint(x, y±9)` 验）。

---

## 3. 两条风险

### 风险 1（高）｜mpv 独立窗口 ↔ 覆盖态：两层界面、三套控制、全屏语义错位

M1 的画面在**另一个窗口**（`DECISIONS.md` §12.2 第 8 条），而 `PlayerOverlay` 是 820×461 的渐变占位 + 一行小字 `视频画面由 mpv 独立窗口输出（libmpv）`（`PlayerOverlay.tsx:128`）+ 角标 `mpv 画面窗口`（`:149`）。后果：
1. **按 `F` 全屏的是壳，不是视频**：Tauri 分支 `w.setFullscreen(on)`（`store.tsx:529-534`）作用在主窗口；mpv 自己那个窗口不动 → 用户会看到"占位画面全屏了，视频还在小窗"。
2. **三套控制同时在**：mpv 内置键位 / 覆盖态 `.po-ctl` / Nowbar —— 同一个动作三个地方都能做，状态要三处同步；`Esc` 在覆盖态是"返回列表"（`App.tsx` + `actions.escape`），在 mpv 窗口里可能是退出全屏。
3. 列表被占位整块盖住（`position:absolute;inset:0`），用户看列表得先"返回列表"——而真实体验里视频在别处播，这个全幅遮挡就变成了纯阻力。

**处置**：M1 可接受（PM 的 W3/W4 已排 M1.5 嵌入）。**但必须在 M1.5 开工前定两条**：① 嵌入后 `.po-screen` 内不得有任何可点元素与提示文案（PM W4 已写）；② 全屏键只有一种语义——全屏 `.po-screen` 矩形（伴随 mpv 的 `geometry`），不再 `w.setFullscreen` 整个壳；在 M1.5 之前，把 `F` 的 title 从"全屏（F）"改成"全屏窗口（F）"，避免承诺做不到的事。

### 风险 2（中高，需真窗口 1 分钟确认）｜覆盖式标题栏下红绿灯压住 Logo，且全项目没有任何拖拽区

`tauri.conf.json:21-22`：`titleBarStyle: "Overlay"` + `hiddenTitle: true` → 内容画到窗口顶部，macOS 红绿灯按钮悬在左上角（常规占位约 x 10–68 / y 8–30）。而 `.vrail .mark` 实测在 **(13.5,12)–(49.5,48)**（`app.css:34-36`）——正好在红绿灯下面；`grep -rn "data-tauri-drag-region\|startDragging" web/src` **0 命中**，也就是说顶栏 52px 里没有任何元素声明可拖拽（Overlay 模式下原生标题栏区域是否仍可拖，取决于 Tauri 版本行为，我不做假设）。

**1 分钟确认法**：真窗口启动（不带 `NEMO_MPV_VO=null`），① 看左上角 Logo 是否被红绿灯压住；② 在顶栏空白处按住拖，窗口是否移动。
**若成立的最小改法**：`.vrail{padding-top:38px}`（或把 `.mark` 挪到 y≥40）给红绿灯让出 28px；顶栏加 `data-tauri-drag-region` 的空白块（`<div className="grow" data-tauri-drag-region />`，Topbar.tsx:19 已经是 `.grow`，加一个属性即可）。

---

## 4. 设计定义权内（必须改）vs M1 可接受临时态（记 TODO）

### 4.1 必须改（不涉及产品取舍，前端即可落）

| # | 项 | 证据 | 改法 | 量 |
|---|---|---|---|---|
| 1 | 评论抽屉遮挡开关与返回列表 | §2 改-1 | 3 行 CSS | S |
| 2 | 首启空态（文案/清单/居中） | §2 改-2 | `Stage.tsx` 一个分支 + 2 条 CSS | S |
| 3 | 960 塌陷 + 进度条热区 | §2 改-3 | 7 行 CSS + 断点重定 | S |
| 4 | **danger 达不到 4.5** | `#d93025`：on bg 4.38 / on 12% tint 3.98 / toast-error 4.38 | 换 `#c5221f`（on surface 5.80 / on bg 5.32 / on tint 4.75 / 白字 5.80）——改 `tokens.css` 需回小丑鱼源头，本地先在 `app.css` 覆一层 `--color-danger:#c5221f`（4 个 `color-mix` 用法会自动跟随） | XS |
| 5 | **选中态文字 4.38 / 播放行 meta 4.39** | `rail-item.on`（brand 叠 9% brand-soft 于 sidebar）；`.vrow.on .m`（ink-3 叠 9% 于 bg） | `.rail-item.on{background:var(--color-surface);}`（brand on white 5.56）或 brand-soft alpha 9%→5%（4.56）；`.vrow.on .m{color:var(--color-ink-2)}`（7.11） | XS |
| 6 | 字号 10/9px 绕过 token（8+1 处） | `app.css:40,150,249,250` · `panels2.css:89,91,175,200,202` | 全部改 `var(--text-micro)`（11px），`--text-micro` 仍是 11 已是下限；`.av-xs` 的 9px 改成 11px 或删掉这个尺寸（无调用点） | S |
| 7 | 中文标题负字距 6 处 | `app.css:87,101` · `panels.css:37,60,77` · `panels2.css:157`（实测 `.stage-h h2` = −0.33px @22px） | 中文标题 `letter-spacing: 0`；要收紧只加在拉丁/数字元素上（`.mono`/`.kbd`） | XS |
| 8 | 间距脱板 160/349（46%）；圆角 16 种值；z-index 6/7/8/140 硬编码 | §7 统计 | 按 `docs/DESIGN.md` §1 的刻度归一：间距只用 `4/8/12/16/20/28`（+ 允许 2px 细缝）；微圆角只用 `4/8`；z 用 `--z-*` 变量 | M |
| 9 | 语义色缺 `info` 第四件 | tokens 只有 ok/warn/danger | 在 `docs/DESIGN.md` §2 写死：`info` 由 `--color-brand` 兼任（品牌橙即提示色），四件背景统一 12% `color-mix`、文字用本色 | XS |

### 4.2 M1 可接受临时态（记 TODO，不阻塞 M1）

| 项 | 为什么可接受 | TODO 挂哪 |
|---|---|---|
| 8 色渐变缩略图占位（g1–g8，24 行里 8 色全出现） | 真封面在 M2；当前只有占位，不假成功 | M1.5 W2；建议顺手降饱和（`filter:saturate(.86)`） |
| 覆盖态 820×461 渐变 + 「mpv 画面窗口」标签 | M1.5 嵌入后整块删除 | W3/W4 |
| 头像首字占位（不下载头像） | P01-COMMENTS §2 已写 | M3.6 |
| 账号 4 条 / 评论 2 条 / enhance 的占位返回 | `DECISIONS` §12.2 第 10 条如实登记 | M2.5 / M3.6 |
| 浮层只有进场动效、没有退场（`fade-in` / `toast-in` / `drawer-in` 只有 from） | 退场在视觉上只差 150ms，优先级低于上面 9 条 | 统一在收尾做 |
| 起播时 Stage 高度 −60px（748→688，列表内容下移） | 只有第一次起播发生一次，且 Nowbar 出现是必要的 | 若要修：`.stage-wrap` 预留 60px 底部安全区，或在 Nowbar 上加 `animation: slide-up` 弱化跳变 |
| `.error-panel` / `.scrim` 的 backdrop-blur | 是功能性遮罩（宣告被阻断），不是装饰性玻璃拟态 | 保留 |
| 空态只有 28px 线性图标，无插图 | 与整套线性图标风格一致，不上插图更干净 | 不做 |
| 快捷键只在 ⌘K 面板页脚列（↑↓ / ↵ / esc / ⌘⇧V） | 有 `title` 兜底 | 可选：设置「关于」加一页键位表 |

---

## 5. 五态覆盖核对（QA 可直接引用）

| 态 | 落点 | 实测/代码 | 判定 |
|---|---|---|---|
| 载入 | 列表骨架 5 行（`Stage.tsx:112-124`）；刷新按钮 `aria-busy` + 旋转；评论骨架 5 行；搜索 3s「搜索中…」（mock `slow`）；设置灯 `lamp-unknown` 脉动 | 骨架只在 `rows.length===0 && loading` 出现；刷新时列表不闪空 | ✓ |
| 空 | inbox 3 分叉（0 源 / 0 未读 / 全读完）+ 历史 / 收藏 / 频道 / 搜索无结果 / 评论空 / 抽屉空 | 文案 6 套齐全；几何见改-2 | ✓（首启分支见改-2） |
| 错误 | ErrorPanel（`role=alertdialog`，自动聚焦主按钮，`ErrorPanel.tsx:13-18`）+ 抽屉内联 + 搜索内联 + 表单内联 + toast 3 类 | 12 码 → 中文 + 动作的映射在 `errors.ts`，无裸 enum | ✓ |
| 无权限 | `AUTH_REQUIRED` → toast「需要先登录」+「去登录」→ 设置账号页（`PlayerOverlay.tsx:50-61`） | 本地 app 不做独立无权限页，合理 | ✓ |
| 超限 | 200 源上限文案（`errors.ts:108-110`） | ⚠ 依赖后端 `detail` 以 `limit:` 开头这一"暗号"，契约没写 → P2：改成独立错误码或在两处都写死注释 | ⚠ P2 |

---

## 6. 你问的四个假设，逐条核对（含两条被推翻的）

| 假设 | 实测 | 结论 |
|---|---|---|
| "brand `#b8400a` 在 `#fff` 上对比不够" | on surface **5.56** / on bg **5.11** / on sidebar **4.84** | **不成立**。brand 本身达标；破线的是它叠在 `brand-soft`（9%）上时 **4.38**（§4-5） |
| "`--color-ink-3 #6b6b70` 的对比" | on bg **4.87** / surface **5.30** / sidebar **4.61** | **都过 4.5**，但余量只有 2–8%；一旦换到 tint 底就掉到 4.39。不要给它换底，或换底时同步换墨色 |
| "深色模式下 tokens 是否只有浅色一套" | `tokens.css:77-228`：5 套皮肤 × 明暗全定义；`store.tsx:1042-1055` 写 `data-theme`；实测 dark 下 `--color-brand:#ff7a54`、bg `#0e1014`、ink-3 on bg 5.84 | **不成立**，深色是完整的。小瑕疵：dark 没覆写 `--color-logo-bg / --color-media-backdrop / --color-danger-weak-*`（都只在浅色出现，当前无可见影响） |
| "一屏主角是谁" | Stage：标题 22px/700、行 101.5、首屏 7 行；Nowbar：60px、surface 底、无强色（主播放键是 ink 底圆钮 34px，`app.css:279`）；全屏最强的品牌色块是顶栏 96×32 的「播放链接」 | **主角是 Stage，成立**。但**强调色被摊薄**：首屏 14 处 brand 文字（其中 12 处是 `新`）+ 2 处实底（`cnt` 27×18、CTA 96×32）+ 2 处 brand-soft → 「选中 / 新 / 主 CTA」三种语义共用一色，Cta 不再是唯一焦点。建议：`新` 改成 `ink-2` + 一个 4px 圆点（或干脆去掉——"未读"已由 rail 的计数和「只看未读」表达） |

---

## 7. P2 清单（可排后，但值一次扫）

**测量类**
- 宽屏 2560：`.stage-inner{max-width:940}` → 左右各 628px 空白，行宽只占主区 41%，顶栏控件贴到最右（x 2016–2544）与内容列脱节；网格也只有 4 列。改法：`≥1600px` 时把主列放宽到 1120 并让顶栏内容同宽（`.topbar > *` 包一层同宽容器），或 ≥1600 时改两列列表。
- 顶栏 `播放链接` 与 `搜索` 之间在 2560 下隔着 1476px 的 `.grow` → 视线横跨整个窗口。
- `.input` 边框 `line-strong` 对 bg = 1.35:1（非文字控件边界建议 3:1）；`.track` 槽 1.16:1。P2，可加 `box-shadow: inset 0 0 0 1px color-mix(...)` 或直接用 `--color-ink-3` 的 30%。
- 热区：`.rail-more` 24×24（且 `opacity:0` 到 hover 才显形）、`.rail-item` 32 高、`.chip` 24 高、`.btn-sm` 26 高、`.po-ctl` 的 3 个图标键 32。鼠标场景可接受，但 24×24 的"更多"建议 `padding` 撑到 32 有效热区（视觉仍 24）。
- 抽屉 `.c-close` 28×28；`.c-toggle`（展开/收起）行高仅 ~20 → 手感紧。

**一致性**
- 圆角 16 种值：`3/4/6/7/8/9/10/12` + 4 个 token；`app.css:75` `.rail-more{border-radius:6px}`、`:248` `.av`、`.kbd{border-radius:4px}`、`panels2.css:213`、`app.css:301` `.track-knob` 各自为政 → 见 `docs/DESIGN.md` §1.3 定死 4/8/10/14/16/999。
- 图标混用：`♥ 作者`（`CommentDrawer.tsx:339`，文字字形）vs `Icon.tsx:159 heart`（SVG）；`Stage.tsx:189` 文案里的 `☆` 指的是 SVG `star`。统一为 SVG。
- 强调色纪律：12 个 `新` 全屏铺开（见 §6）。
- `.badge-live` 用 `color-mix(danger 85%, #000)` + `#fff`（6.22 ✓）但 `#000` 是硬编码，与 tokens 的"不写裸 hex"约定冲突（唯一允许的是 `#fff/#000`，此处属擦边）。
- z-index：`6/7/8/140` 四个硬编码 + 9 个 `--z-*` 变量，`menu-scrim` 的 140 高于 `--z-scrim: 100` 的语义层 → 归到 `docs/DESIGN.md` §4 表内。
- 加载态位置：一页一种（列表骨架 / 评论骨架 / 刷新用按钮旋转）✓，但**没有"页面级居中 spinner"** 这种写法——是好事，保持。

**可访问性**
- `aria-live`：`.po-state` 有 `role=status`；toast 有 `role=status`；ErrorPanel 有 `alertdialog` ✓。抽屉打开时不抢焦点（(`CommentDrawer` 无 focus 管理）→ 键盘用户打开评论后焦点还在「评论」按钮，Tab 会往覆盖态下面走。P2：抽屉打开时 `focus()` 到 ✕，关闭时回「评论」。
- 面包屑/标题层级：`Stage` 用 `<h2>`，`PlayerOverlay` 用 `<h1>`，`Topbar` 用 `<h2>` → 同一页里 h1/h2 混用，建议 Stage 标题与 Topbar 标题同一级（h1 只给覆盖态或全页只一个 h1）。

---

## 8. 复现方式

```bash
# 1) 起预览（浏览器自动走 core/mock.ts；不连后端）
cd web && npx vite --port 1420 --strictPort
# 2) 无头 Chrome + CDP 实测（DOM 几何 / 计算样式 / focus 环 / elementFromPoint）
#    本次用的探针脚本已删除；等价最小做法：
"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" --headless=new --no-sandbox \
  --disable-gpu --remote-debugging-port=9333 --window-size=1280,800 about:blank
#    再连 http://127.0.0.1:9333/json 取 ws，Runtime.evaluate 里跑 §1 的取数表达式
# 3) 对比度：按 tokens.css 的 hex 用 WCAG 公式重算（本报告所有比值均为此法）
# 4) 首启空态：用 web/dist 的 CSS 复刻（Stage.tsx:161-207 + Rail.tsx:81-86 的 DOM），1280×800 量 .empty 的 y/高度
```

---

## 9. 签字

| 项 | 结论 |
|---|---|
| 总评 | **7.3 / 10（B+）· M1 可放行** |
| 阻塞 M1 的 | 无。建议把 §2 三条 + §4.1 的 4–5 条（都是 XS/S 量级，1–2 小时）在 M1 收尾一起落 |
| 需要产品决策的 | 无（三条改法都在设计定义权内；改-2 与 PM W6 重合，按 W6 验收即可） |
| 需要真窗口确认的 | 风险 2（红绿灯 / 拖拽区），1 分钟 |
| 设计 → 前端交接物 | `docs/DESIGN.md`（刻度 / 语义色四件套 / z 阶 / 断点 / 禁用清单），本文 §2 的补丁片段 |
