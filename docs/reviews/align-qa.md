# 对齐验收 · 独立 QA 实测报告（NemoTube ↔ 小丑鱼 v2.1.4）

- **验收人**：qa（独立 QA，不改业务代码）
- **被测仓**：`/Users/sean/WorkBuddy/spaces/2026_12_18_11-00-07/nemotube`（工作树，基线 HEAD `745f9de`，含本轮未提交改动）
- **被测产物**：`web/dist`（pipeline 15:47 构建 → 我复跑 `verify.sh` 16:05:39–16:05:45 重建，asset hash 不变：`index-6xtE5WjG.js` / `index-DjaH0pdl.css` / `window-CP4KC3dC.js`），经 `http://127.0.0.1:4173/` 预览（未杀、未重启该进程）
- **基准**：`http://127.0.0.1:8731/`（小丑鱼 / KaiTai-Live，只读；cookie `nemo-auth-ok=ok; path=/` + reload），实测 15:58–15:59
- **方法**：Playwright（`playwright-core` 取自 `/Users/sean/Projects/KaiTai-Live/node_modules/playwright-core`，Chrome 系统安装，headless）；**全部结论取 `page.evaluate` 计算值/rect/DOM 状态，不用截图判定**（截图仅存档于 `.workbuddy/align/shots/`）
- **实测时点**：2026-12-22 15:44 – 16:06；静态闸门 15:45–15:47（初跑）+ 16:04–16:06（终态复跑）；运行时 15:47–15:59
- **约定**：除 `docs/reviews/align-qa.md` 与 `.workbuddy/align/qa-*` 临时脚本外未写任何文件；未 commit / push；反向验证的探针均已还原（见 A16/A17）

---

## 1. 结论先行

**总判定：有条件通过 —— 对齐主体达标，但有 5 条 FAIL 必须处理（2 条本轮对齐范围、2 条既有业务/mock 缺陷、1 条与规格+基准都不符的样式回退）。**

- 实测断言 **119 项**：**PASS 111 · FAIL 5 · N/A（不可达/不可测）3**（另设 13 项基准并排对照，不做 PASS/FAIL，只标「一致/偏离」）。
- 静态闸门：`bash scripts/verify.sh` 我亲自复跑 **6/6 全绿（exit 0）**；6 条设计闸门逐条单跑全绿；反向验证 2 条（`tokens.lint`、`contract.lint`）均「改坏→变红→还原→变绿」，工作树与探针前逐行一致。
- 壳层/弹层/视觉对齐：**1280×800 与 960×620 的五区几何、三轴主题、选中态、按钮配方、弹层统一契约（常驻 6 scrim 全 hidden、同一时刻打开 ≤1、全流程 `aria-modal` 0、scrim `rgba(20,22,28,0.32)` 无 blur）、反馈层级（设置视图 toast 可见/命中、右下 20/20、z 90、时长 4219ms、`.c-copy` 就地反馈）全部与规格/基准吻合**。仍偏离基准的都是「按规格裁剪」或「皮肤纹理未做」类，已逐条列在 §7。

### 1.1 FAIL 汇总（5 条）

| # | 严重度 | 类别 | 一句话 | 实测证据 | 最小修复 |
|---|---|---|---|---|---|
| **Q-F1** | P1 | 契约（本轮） | **重命名对话框空名/超长校验走 toast 而非行内 `.form-err`**，违反 UI-CONTRACT §5③（L157）与 §8 冒烟 ⑦c（L241）；且 toast(z90) 在 scrim(z100) 之下，被 32% 遮罩压暗 | `qa-interact.out.json → renameEmptySubmit = {open:1, hasFormErr:false, toastCount:1, toastTexts:["名字不能为空"], toastZ:90, scrimZ:100}` | `RenameDialogView` 加 `err` state + `<div className="form-err" role="alert">`（照 `AddSourceDialog.tsx:92`）；`store.renameSource` 校验失败改为返回 `{ok:false,msg}` 不 toast（成功仍 toast「已重命名」）。`Dialogs.tsx:234-280`、`store.tsx:918/922` |
| **Q-F2** | P2 | 视觉（本轮） | **`.rail-foot` 第一行文案被 flex 压扁裁切**：`.foot-row` 行盒仅 10px 高（`clientH 10 / scrollH 18 / overflow:hidden`），字形盒 y 751→766（高 15），行底 760 → **底部 6px 被切掉**。原因：`.rail-foot{height:60px;padding:10px 12px;gap:6px}` 内容盒 40px，子项 18+6+24=48 | `qa-foot.out.json`：`row.rect=[76,750,276,10]`, `row.scrollH=18`, `overflow=hidden`, `textRect=[76,751,80.19,15]`, `chips.rect=[76,766,276,24]` | 二选一：① 保 60 高：`.rail-foot{gap:2px}` + footer 内 chip 高 20（18+2+20=40）；② `.rail-foot{height:auto;min-height:60px}`（绝对定位 bottom:0，自动向上长到 68，需同步期望值）。`.foot-row{flex:0 0 auto}` 可防压缩但不能单独用（会把 chips 挤出去）。`app.css:107-112` |
| **Q-F3** | P2 | 规格+基准（本轮） | **`.tb-chan.idle`「未播放」实测 14px / weight 500 / `rgb(107,107,112)`**；规格（`align-design.md:72,348`）与基准实测（8731：14px / **600** / `rgb(29,29,31)`）都是 14/600 ink | `qa-shell.out.json → idle1280.tbChan = {text:"未播放", cls:"tb-chan idle", fontSize:"14px", fontWeight:"500", color:"rgb(107,107,112)"}`；`qa-ref.out.json → 1280.tbChan = {fontWeight:"600", color:"rgb(29,29,31)"}` | 删 `app.css:124` 的 `.tb-chan.idle{color:var(--color-ink-3);font-weight:500}`（或改回 `font-weight:600;color:var(--color-ink)`）。若设计有意降调，请 designer 出裁决并改规格 |
| **Q-F4** | P1 | 既有业务缺陷（**HEAD 即存在，非本轮引入**） | **视图切换后行列表滞后一档（off-by-one）**：`selectView` 先 `dispatch({type:"view"})` 再同步 `loadStage()`，而 `loadStage` 里 `const cur = get()` 读到的 `stateRef.current` 要等 React 渲染后才更新 → 用的是**旧 view** 拉行。实测：首屏（inbox）24 行 → 点 rail「Linus Tech Tips」→ 标题变「Linus Tech Tips」但仍是 inbox 的 24 行；再点 vrail「全部更新」→ 标题「全部更新」却只有 4 行（Linus 的）；点行播放后触发 `loadStage` 才纠正 | `qa-shell.out.json → idle1280.inboxRows=4`（点 vrail 第一键后）；`qa-debug3/5/6.mjs` 全过程输出（transcript 15:48–15:50）；代码 `store.tsx:655-659`（selectView）+ `store.tsx:233-288`（loadStage 内 `const cur = get()`）；`git show HEAD:web/src/store/store.tsx` 同构 | `loadStage(next?: {view:string; srcId:string|null})`：`cur = next ? {...get(), ...next} : get()`，`selectView` 把新 `view/srcId` 传进去；或把拉取改成 `useEffect([state.view, state.srcId])`（渲染提交后执行） |
| **Q-F5** | P2 | 既有 mock 数据缺陷（仅非 Tauri 预览；HEAD 即存在） | **Linus Tech Tips 的 4 条种子视频 vid 是 12–13 位**（`ltt12screens`/`lttRpiCluster`/`lttWorstBuy1`/`lttServerRack`），过不了 `VID_RE=/^[A-Za-z0-9_-]{11}$/` → 点 LTT 任一行都进 **ErrorPanel「播放失败 · URL_INVALID … vid 必须是 11 位」** | `qa-debug8.mjs`（transcript 15:51:38）：ErrorPanel 文案含「详情：vid 必须是 11 位 目标：我给整间屋子装了 12 块屏幕，然后后悔了」；`mock.ts:204-207`、`mock.ts:265`、`yt_play` 校验处；`git show HEAD:web/src/core/mock.ts` 同样 | 把这 4 个 id 改成 11 位合法唯一串（纯 `[A-Za-z0-9_-]`、长度 11）。真 Rust 后端不受影响 |

### 1.2 最严重 3 条（给 team-lead 的一页摘要）

1. **Q-F4（P1，业务可用性，既有）**：切视图列表滞后一档 —— 点源/点 vrail 都会看到「标题换了、行是上一个视图的」，且回到 inbox 后点过期行可能直接报 URL_INVALID。不是本轮引入，但它是本轮回归实测里最伤用户的一条，建议本轮一并修（改动很小，见上）。
2. **Q-F1（P1，契约，本轮）**：UI-CONTRACT §8 冒烟 ⑦c 字面写了「打开重命名 / 添加源，提交空名 → 行内 `.form-err` 出现、`.toast` 节点数 = 0」，重命名对话框实测是 1 个 toast、0 个 `.form-err`，且 toast 被 z100 遮罩压暗在下面（用户几乎看不见）。要么修 `RenameDialogView`，要么改契约措辞——按现契约判 **FAIL**。
3. **Q-F2（P2，视觉，本轮）**：侧栏底部「7 源 · 5 有更新」整行被裁掉底部 6px（行盒 10px < 字形 15px），是 60px footer 塞 18+6+24 的 flex 挤压，肉眼可见的瑕疵。

> 其余 2 条：Q-F3（`.tb-chan.idle` 500/ink-3，与规格 600/ink 及基准都不符，改 1 行 CSS）；Q-F5（mock 里 LTT 4 条 vid 12–13 位导致预览点 LTT 必报 URL_INVALID，改 4 个字符串）。

---

## 2. 任务一 · 静态闸门

### 2.1 `bash scripts/verify.sh`（我亲自复跑，16:05:39 → 16:05:45，exit 0）

| 步 | 内容 | 结果 | 实测要点 |
|---|---|---|---|
| 1/6 | nemo-kernel 单测 | ✅ | `unittests src/lib.rs` 5 passed / 0 failed；`tests/contract.rs` 9 passed / 0 failed；Doc-tests 0 |
| 2/6 | G3 内核契约闸门（`kernel-contract.test.js`） | ✅ | 四方比对全 ok；ops unique (10)、events unique (8)、errors unique (4)、mpv_options_allowlist unique (4)、set_option_allowlist unique (4)；op 调用点 10 op × 22 文件；bridge.rs 8 事件齐；结果：绿（0 失败） |
| 3/6 | IPC 契约闸门（`ipc-contract.test.js`） | ✅ | 37 命令（IPC.md / commands.rs / lib.rs / ipc.ts 四处齐）、12 错误码、7 事件；`ipc.ts invoke 实参键名静态解析 37/37`；⑦.5：6 个真 emit + 白名单 `yt-skip`；结果：绿（0 失败） |
| 4/6 | 后端单测 `nemotube --lib` | ✅ | **74 passed** / 0 failed / 0 ignored（0.17s） |
| 5/6 | 前端 tsc + npm test + vite build | ✅ | `tsc --noEmit` OK；npm test **7 tests / 7 pass / 0 fail**；build ✓ 649ms：`index-DjaH0pdl.css 68.38 kB`、`window-CP4KC3dC.js 14.46 kB`、`index-6xtE5WjG.js 388.30 kB` |
| 6/6 | 设计闸门 6 项 | ✅ | sync-tokens ✅ / sync-icons ✅ / tokens.lint ✅ / skin-palette 24/24 ✅ / icons.lint ✅ / contract.lint ✅ |
| — | 汇总 | **✅ 全部通过** | `EXIT=0`（日志副本 `/tmp/qa-verify.log`） |

### 2.2 六条设计闸门逐条单跑（16:04–16:06 终态复跑）

| 编号 | 闸门 | 实测输出 | 判定 |
|---|---|---|---|
| A2 | `node tools/design/sync-tokens.mjs --check` | `SYNC-TOKENS: OK（sha256 dc2357038955636c · blocks 10 · vars 67）` rc=0 | PASS |
| A3 | `node tools/design/sync-icons.mjs --check` | `SYNC-ICONS: OK（sha256 617cc221f6118432 · count 40）` rc=0 | PASS |
| A4 | `node tools/design/design-gates/tokens.lint.js` | 未定义 var 0（基线 0）· 区外裸 hex 0 · 裸 hex 任意位置 0 · 档外 font-size 0 · 档外 border-radius 0 · **越档圆角 token 1（基线 1，即 `tokens-ext.css --radius-xs:4px`）** · 超限动效 0 · 过渡曲线/时长 0 · 离网间距 0 → `TOKENS-LINT: OK` rc=0 | PASS |
| A5 | `node tools/design/design-gates/icons.lint.js` | 扫描 38 个源文件；代码里的符号字形/emoji **0** → `ICONS-LINT: OK` | PASS |
| A6 | `node --test tools/design/design-gates/skin-palette.test.js` | `# tests 24 / # pass 24 / # fail 0`（10 组 × 22 条 = 220 判据） | PASS |
| A7 | `node tools/design/design-gates/contract.lint.js` | 最终版（15:47，19023 B）：扫描 38 前端 + 22 Rust；图标合法名 66（gen 40 ∪ LOCAL 24 ∪ ALIASES 2），`<Icon>` 字面量 78、动态 5；**规则 1/2/3/4/5 命中全 0** → `CONTRACT-LINT: OK（5 条规则全 0，硬卡）` rc=0 | PASS（见 §8 注意①） |

> 说明（A7）：我 15:45 首跑的是 pipeline 较早版本，当时规则 2 有 1 条 KNOWN 旧账 `Dialogs.tsx:87 menu-scrim`；15:46–15:47 pipeline 把 `menu-scrim` 加入规则 2 合法集合、清空 KNOWN。我独立复核 `Dialogs.tsx:87` 是右键气泡菜单的全屏点收层（实测 `.menu-scrim` z=30、bg `rgba(0,0,0,0)`，内部 `.ctx-menu` rect `[316,212,196,134.5]` 3 项：刷新这个源 / 重命名… / 删除订阅源…），与 UI-CONTRACT §4 登记例外 ①（气泡/右键菜单 `.ctx-menu`）一致 → **接受为合法例外**；但白名单是全局字符串，收敛建议见 §8①。

### 2.3 A1 `bash scripts/verify.sh` 见 §2.1。grep 对账

| 编号 | 项 | 期望 | 实测 | 判定 | 证据 |
|---|---|---|---|---|---|
| A8 | `aria-modal` | 代码 0 | `web/src`+`index.html`+`src-tauri/src` 全仓仅 1 处：`ShortcutsOverlay.tsx:16` 的**注释**（「不写 aria-modal」）；dist 0；contract.lint 规则 4 = 0 | PASS | grep；`qa-interact.out.json init.ariaModal=0` |
| A9 | `backdrop-filter` | 0 | `web/src` 0 处；运行时所有 scrim 计算值 `backdropFilter: none` | PASS | grep；qa-interact / qa-playing 各 scrim 快照 |
| A10 | `--color-sidebar` | 消费 0 | 仅 `tokens.css` 定义处 6 行，`web/src` 其它文件 0 处引用；`.rail` 计算背景不含 `rgb(238,239,242)`（`hasSidebarColor:false`） | PASS | grep；`qa-shell.out.json idle1280.rail` |
| A11 | `var(--radius-sm)` | 0 | 0 处（`tokens-ext.css` 已删该 token；tokens.lint「未定义 var」= 0） | PASS | grep；A4 |
| A12 | 各 CSS 裸 hex | 样式文件 0 | `app.css` **0**、`panels.css` **0**、`panels2.css` **0**、`tokens-ext.css` 5 处（3 行注释 L33–35/L61 + 1 处 token 值 `--color-danger:#c5221f` L36 + 注释内 `#1f2530` L61）、`tokens.css` 122 处（全部 `--*:` 定义行，非定义行 0） | PASS | grep 计数（见 §2.3 命令） |
| A13 | `.ic` / `.sheet-` / `vbtn` / `btn-brand\|btn-danger\|btn-icon` | 0（注释除外） | `.ic`（排除 `.ico`）0；`sheet-` 0；`vbtn` 仅 `Vrail.tsx:4` 注释 1 处，运行态 `.vrail` 只有 `button.iconbtn`（4 个）；`btn-brand\|btn-danger\|btn-icon` 0 | PASS | grep；`qa-shell.out.json vrailChildren` |
| A14 | `dataset.skin\|theme\|layout` 写点 | 只 `store.tsx` | 仅 `web/src/store/store.tsx:1165`（skin）、`1167`（layout）、`1172`（theme）；`1166` 为 `themeMode` | PASS | grep；contract.lint 规则 5 |
| A15 | `native` 残留 | 只许迁移读取 | `web/src`：仅迁移读取（`mock.ts:1135-1136` 代码 + `types.ts:51`、`state.ts:57,58,99,100,485,489` 注释）+ `nativeEvent`；`src-tauri`：`domain/settings.rs:21-22,131,137-145`（`migrate_legacy_layout`）与测试 `1015-1056`、`store.rs:186,402-422`（测试断言磁盘写回后不含 `"native"`）；dist 仅 `nativeEvent` ×10 与迁移字符串 ×2 | PASS | grep |

### 2.4 反向验证（2 条闸门，改坏 → 变红 → 还原 → 变绿）

| 编号 | 闸门 | 改坏方式 | 变红实测 | 还原后 | 判定 |
|---|---|---|---|---|---|
| A16 | `tokens.lint.js` | 向 `web/src/styles/app.css` 末尾追加 `.qa-probe { color: #123456; }`（先备份到 `/tmp`，事后 `cp` 回） | `FAIL 区外裸 hex（: #hex 形态）: 1（基线 0）`；`FAIL 裸 hex 任意位置（补洞…）: 1（基线 0）`；`TOKENS-LINT: FAIL`；**rc=1** | `TOKENS-LINT: OK` rc=0；app.css sha256 前 `aa327758…f73` = 后 `aa327758…f73`，`cmp` 逐字节一致 | PASS |
| A17 | `contract.lint.js` | 新建 `web/src/__qa_probe.tsx`：`export const QaProbe = () => <div aria-modal="true" />;` | 扫描数 38→**39**；`FAIL 规则 4 全仓代码 aria-modal = 0: 命中 1`，`[新增] web/src/__qa_probe.tsx:1: aria-modal`；`CONTRACT-LINT: FAIL`；**rc=1** | 删除探针后 `CONTRACT-LINT: OK（5 条规则全 0，硬卡）` rc=0；`git status --porcelain` 探针前 45 行 = 探针后 45 行，逐行 diff 无差异；两个探针文件均不存在 | PASS |

> 附注：我第一个 `tokens.lint` 探针放在新文件 `web/src/styles/__qa_probe.css` 时闸门仍绿 —— 不是闸门失效，而是 `tokens.lint.js:25-31` 的 `FILES` 是**固定 5 个 CSS 白名单**（tokens/tokens-ext/app/panels/panels2），新文件根本不在扫描范围（`contract.lint` 则是动态 `walk(web/src)`，能扫到新文件）。属覆盖缺口，见 §8②。

---

## 3. 任务二 · 运行时几何 / 样式（计算值）

> 所有数值来自 `qa-shell.out.json`（idle 1280/960 + 选中态）、`qa-playing.out.json`（fresh load 点首行播放后 1280/960）、`qa-interact2.out.json`（对话框按钮/抽屉）。`rect` 记作 `[x,y,w,h]`。
> 说明：`qa-shell.mjs` 里「playing1280」段为空（`nowbar:null`）—— 那是探针在切视图/切网格后再点首行，命中了 Q-F4/Q-F5 的复合路径（过期行 + LTT 非法 vid），**该段作废**，播放态一律以 fresh load 点首行（影视飓风《我拆了一台 1998 年的服务器机房》，vid `mSrvRm9zQ1a` 11 位）的 `qa-playing.out.json` 为准。

### 3.1 1280×800 · 未播放（idle）

| 编号 | 项 | 期望 | 实测 | 判定 |
|---|---|---|---|---|
| B1 | `.vrail` rect / 背景 / z / gap | `[0,0,64,800]`；渐变底；z 12；gap 2 | `[0,0,64,800]`；`linear-gradient(color(srgb 0.98051 0.947569 0.932745) 0%, rgb(255,255,255) 44%, color(srgb 1 0.958353 0.965176) 100%)`；backgroundColor 透明、borderRight 0；z 12；paddingTop `147.573px`、paddingBottom 0；gap 2 | PASS |
| B2 | `.vrail` 键 | 4 个 `button.iconbtn`，50×46，纯图标无文字，1 分隔；无皮肤/主题循环键 | 4 键：`[7,147.6,50,46]`（全部更新, on）、`[7,206.6,50,46]`（收藏）、`[7,254.6,50,46]`（历史）、`[7,754,50,46]`（设置）；textNodes `""`、svg 1；`iconRect` 20×20（设置键 16×16）；顺序 `iconbtn on · .vrail-div · iconbtn · iconbtn · .spacer · iconbtn`；无多余按钮 | PASS |
| B3 | 设置键沉底 | y ≈ 800−46−padding | y=754，底 800（vrail padding-bottom 0） | PASS |
| B4 | `.vrail-div` | 26×1 | `[19,199.6,26,1]`，bg `rgb(227,229,234)` | PASS |
| B5 | `.vrail .iconbtn.on::before` 选中指示条 | 宽 3 / 高 22 / left −7 / top 12 / bottom 12 / radius `0 999 999 0` / bg 品牌色 | `content:""`, position absolute, left `-7px`, top `12px`, bottom `12px`, width `3px`, height `22px`, borderRadius `0px 999px 999px 0px`, backgroundColor `rgb(184,64,10)`, transform none | PASS |
| B6 | `.vrail::after` 右缘 1px 渐隐线 | left 63 / w 1 / 上下淡出渐变 | left `63px`、width `1px`、top 14 / bottom 14、`linear-gradient(rgba(0,0,0,0), rgb(210,213,220) 24%, rgb(210,213,220) 76%, rgba(0,0,0,0))` | PASS |
| B7 | vrail 选中态配方 | brand-soft 底 + brand 字 | bg `rgba(232,89,12,0.09)`、color `rgb(184,64,10)` | PASS |
| B8 | `.rail` rect / 渐变 / 无 sidebar 灰 / borderRight | `[64,0,300,800]`；渐变；无 `rgb(238,239,242)`；无实线右边 | `[64,0,300,800]`；渐变同上（44% 白）；hasSidebarColor false；borderRightWidth `0px`；padding `52px 12px 0px` | PASS |
| B9 | `.rail-head` | `[76,52,276,38]` | `[76,52,276,38]`；4 子项：`.rht`[76,63.5,75.5,15]、`.rht-ver`[218.4,61,53.6,20]、`.rail-add`[276,53,36,36]、`.rail-toggle`[316,53,36,36] | PASS |
| B10 | 字标 / 版本 / 无 rail-title·rail-sub | `Nemo`+`Tube` 双色；`v0.1.0`；`.rail-title`/`.rail-sub` 0 个 | `.rht` html `<span class="rht-en">Nemo</span><span class="rht-cn">Tube</span>`；`v0.1.0` 11px/600 圆角 999 bg `rgb(240,240,243)` borderTop 1px；`railTitleCount 0`、`railSubCount 0` | PASS |
| B11 | `.rail-add` / `.rail-toggle` | iconbtn 36×36 圆角 10 | 均 `[·,53,36,36]`、36×36、radius 10px | PASS |
| B12 | `.rail-search` | `[76,102,≈275,36]`、radius 10、bg `#f5f5f7`、1px line-strong、父级 `role=search` | `[76,102,**276**,36]`；radius 10px；bg `rgb(245,245,247)`；border `1px rgb(210,213,220)`；h 36；`#q` 在 `.rail-search-row[role=search]` 内（`searchRoleParent:true`）；input 13px、type search | PASS（宽 276，比基准 275 多 1px，见 §7⑤） |
| B13 | `.rail-foot` 容器 | `[64,740,300,60]`、无 borderTop、透明 | `[64,740,300,60]`；bg none；borderTopWidth 0；内联 padding `10px 12px`、gap 6、column flex | PASS |
| B14 | `.foot-row` 文案行 | 单行 nowrap、tabular-nums、完整可见 | rect `[76,750,276,**10**]`；whiteSpace nowrap ✓ tabular-nums ✓ 12px ✓ `rgb(107,107,112)` ✓；**但 clientH 10 / scrollH 18 / overflow hidden，字形盒 y 751→766，行底 760 → 底部 6px 被裁** | **FAIL（Q-F2）** |
| B15 | `.foot-chips` | 2 chip，不溢出 footer 内容宽（276） | 2 个：`chip-ok`「直连」`[76,766,58,24]` right 134；「yt-dlp 2026.08.19」`[142,766,124.4,24]` right 266.4 ≤ 352；flex nowrap、无溢出 | PASS |
| B16 | `.topbar` | `[364,0,916,52]`、padding `0 18px`、gap 16、无 border-bottom、右侧 0 控件 | 全部吻合：`[364,0,916,52]`、padding `0px 18px`、gap `16px`、borderBottomWidth `0px`、仅 `.brand` 一个子项、控件 0 | PASS |
| B17 | `.tb-logo` | 24×24 圆形 + 2px 品牌环 | `[382,14,24,24]`；radius `999px`；boxShadow `color(srgb 0.721569 0.25098 0.0392157 / 0.26) 0px 0px 0px 2px`；色 `rgb(184,64,10)` | PASS |
| B18 | `.tb-chan`（未播放） | 14px / 600 / ink（「未播放」） | 14px / **500** / **`rgb(107,107,112)`**，cls `tb-chan idle` | **FAIL（Q-F3）** |
| B19 | `.stage` / `.main` / `html` | padding `12px 12px 0`；main 透明无底图 | stage `[364,52,916,748]`、padding `12px 12px 0px`、bg 透明；main `[364,0,916,800]` bg 透明 bgImage none；html bgImage none；首行 `[392,117,860,103.5]` | PASS |
| B20 | 壳层底渐变 | body / vrail / rail / topbar 都有渐变，body 同基准 | body `linear-gradient(135deg, color(srgb 0.944039 0.911098 0.903569) 0%, rgb(245,245,247) 46%, color(srgb 0.962745 0.928039 0.941176) 100%)`（与基准逐段相同）；vrail/rail 44%；topbar `linear-gradient(100deg, … 42%, …)` | PASS |
| B21 | 首屏数据 | 有行 | 24 行、0 卡片；rail 源项 7 | PASS |

### 3.2 1280×800 · 播放态（fresh load 点首行）

| 编号 | 项 | 期望 | 实测 | 判定 |
|---|---|---|---|---|
| B22 | `.nowbar` | `[376,740,892,60]`、无 borderTop、gap 16、padding `0 20px` | `[376,740,892,60]`；borderTopWidth `0px`；gap `16px`；padding `0px 20px`；8 个子项按 `now-main · now-ctl · time · track · time · now-ctl · vol · iconbtn` 排布 | PASS |
| B23 | `.now-main` | 不拉伸（auto 宽） | `[396,752,220.7,36]`；`flex: 0 1 auto`（grow 0 / shrink 1 / basis auto）；minWidth 0；padding 0 | PASS |
| B24 | 进度轨 `.track` | 高 2px | `[800.7,769,132.3,2]`，height `2px`，flex `1 1 160px` | PASS |
| B25 | `.player-overlay` + `.po-top` | 覆盖 stage 区；返回列表 / 评论按钮 | overlay `[364,52,916,688]`（kid `player-overlay`）；`.po-top` 2 个 `.btn.btn-ghost`：「返回列表」`[380,64,100,32]`、「评论」（aria-label 打开评论抽屉）`[660,64,76,32]`；`.po-play.btn.ok` `[438.8,650,42,42]` 圆 999 bg `rgb(184,64,10)` 白字 | PASS |
| B26 | `.tb-chan`（播放态）+ `.tb-pct` | 14/600 ink + 频道名 + 进度 | `我拆了一台 1998 年的服务器机房`，cls `tb-chan`，14px / **600** / `rgb(29,29,31)`；`.tb-sep`+`.tb-pct`「已播 0%」；topbar 文本「我拆了一台 1998 年的服务器机房 · 已播 0%」 | PASS |
| B27 | nowbar 控件 | 图标键 30×30、主播放键 34×34、音量键带文案、全屏键 | 上一段 30×30、`.main-play` 34×34（aria-label「暂停（空格）」）、跳过片头 30×30；`.btn.autonext.on` 72×28 aria-pressed true（「播完自动下一条：开」）；音量键 30×30 aria-label「音量 80%，点击静音」title「音量 80%（点击静音）」；全屏键 30×30 aria-pressed false；volRange `[1118,760,84,20]` | PASS |

### 3.3 960×620

| 编号 | 项 | 期望 | 实测 | 判定 |
|---|---|---|---|---|
| B28 | `.vrail` | 隐藏 | `display:none`，rect `[0,0,0,0]`，nav 键可见数 0（全 4 个仍在 DOM） | PASS |
| B29 | `.rail` | `[0,0,236,620]` | `[0,0,236,620]`；`--vrail-w:0px`、`--rail-w:236px`；rail-head `[12,52,212,38]`；rail-search `[12,102,212,36]`；rail-foot `[0,560,236,60]` | PASS |
| B30 | `.topbar` | `[236,0,724,52]` | `[236,0,724,52]`（idle 与 playing 同） | PASS |
| B31 | `.nowbar`（播放态） | `[236,560,724,60]` | `[236,560,724,60]`；now-main `[256,572,170.8,36]`；track `[610.8,589,140.1,2]`；volRange 隐藏（0×0，display none） | PASS |
| B32 | `.stage` | padding 0 | `[236,52,724,568]`（idle）/ `[236,52,724,508]`（playing，叠 overlay `[236,52,724,508]`）；padding `0px` | PASS |
| B33 | 横向溢出 | 无 | `documentElement.scrollWidth = 960 = clientWidth`（idle/playing 均） | PASS |

### 3.4 组件配方（按钮 / 图标键 / kbd / 选中态）

| 编号 | 项 | 期望 | 实测 | 判定 |
|---|---|---|---|---|
| B34 | `.btn`（重命名对话框「取消」） | border 1px line-strong、12/600、白 surface、双层阴影、h32、radius 10、padding 0 14 | `[714,440.7,54,32]`；bg `rgb(255,255,255)`；color `rgb(29,29,31)`；border `1px rgb(210,213,220)`；12px/600；boxShadow `rgba(0,0,0,0.05) 0 1px 2px 0, rgba(0,0,0,0.05) 0 4px 14px 0`；radius 10px；padding `0px 14px`；transition 0.12s | PASS |
| B35 | `.btn:hover` | 边框与字变品牌色、**不位移**、底不变 | before `{bg 255,255,255, color 29,29,31, borderTop rgb(210,213,220), transform none, filter none}` → after `{bg 255,255,255, color rgb(184,64,10), borderTopColor rgb(184,64,10), transform none, boxShadow 不变, filter none}` | PASS |
| B36 | `.btn.ok`（保存 / po-play） | 品牌实底白字 | 「保存」`[776,440.7,54,32]`：bg `rgb(184,64,10)`、color `rgb(255,255,255)`、border 同色、12/600、阴影同 `.btn`；`.po-play` bg `rgb(184,64,10)` 白字 radius 999 | PASS |
| B37 | `.btn-ghost` + hover | 透明底；hover 显形 | before 透明/无边框/无阴影/12-600/10px/32 高；hover：bg `rgb(240,240,243)`、borderTopColor `rgb(210,213,220)`、transform none | PASS |
| B38 | `.btn.po-jump`（−10s/+10s） | 白底、1px line-strong、等宽体、h34 | bg `rgb(255,255,255)`、border `1px rgb(210,213,220)`、h34、padding `0 12px`、radius 10、**fontWeight 700**（局部覆盖，见 §8④） | PASS |
| B39 | `.iconbtn` 尺寸 | vrail 50×46；rail-head 36×36；全局 32×32；radius 10 | vrail 4 键 50×46；rail-add / rail-toggle 36×36；`.refresh` 32×32；均 radius 10px | PASS |
| B40 | `.kbd` | 高 20 | ⌘K 面板：count 11，`[914.2,104,33.8,20]`（esc）20px、11px 字、radius 4；快捷键 tab：17 个，高 20 | PASS |
| B41 | `.rail-item.on` | brand-soft 底 + brand 字 + 600 + `aria-current=page` | 「L Linus Tech Tips 4」：bg `rgba(232,89,12,0.09)`、color `rgb(184,64,10)`、weight 600、aria-current `page`、cls `rail-item rail-src on`；未选中 32 高、radius 10、13px | PASS |
| B42 | `.seg > button.on` | 白底 + brand 字 + 浮起阴影 + aria-pressed | on：bg `rgb(255,255,255)`、color `rgb(184,64,10)`、boxShadow `rgba(0,0,0,0.05) 0 1px 2px 0, rgba(0,0,0,0.05) 0 4px 14px 0`、aria-pressed `true`；off 透明/`rgb(82,82,90)`/无阴影；`.seg` 容器 62×30 bg `rgb(240,240,243)`；切到网格后 on 跟随 | PASS |
| B43 | `.c-heart` | 白底 + danger 字 | bg `rgb(255,255,255)`、color `rgb(197,34,31)`、borderTop 1px | PASS |

### 3.5 主题三轴 / 占位色

| 编号 | 项 | 实测 | 判定 |
|---|---|---|---|
| B44 | 初始三轴 | `dataset = {skin:"default", theme:"light", layout:"classic", themeMode:"system"}`；`--color-brand #b8400a`、`--color-bg #f5f5f7`、`--color-surface #ffffff`；bodyBgImage 渐变（同上）；colorScheme light；皮肤卡 5 张（默认[on]/石墨/宣纸/青瓷/靛蓝）；明暗卡 3 张（浅色/深色/跟随系统[on]） | PASS |
| B45 | 深色 | `{skin:"default", theme:"dark", layout:"classic", themeMode:"dark"}`；brand `#ff7a54`、bg `#0e1014`、surface `#171b22`；body 渐变中段 `rgb(14,16,20)`；colorScheme dark；「深色」卡 on | PASS |
| B46 | 深色 + 第 2 皮肤（石墨） | `{skin:"graphite", theme:"dark"}`；brand `#93B4E0`（`#ff7a54→#93B4E0`）、bg `#1A1D22`、surface `#242830`；「石墨」卡 on | PASS |
| B47 | 非法 skin 值 | 写入 bogus 后仍正常：`dataset.skin` 保持合法（default），点皮肤卡 0 即回 default，无崩溃、无 error | PASS |
| B48 | 回浅色 | `{skin:"default", theme:"light", themeMode:"light"}`；brand `#b8400a`、bg `#f5f5f7`、surface `#ffffff`；「浅色」卡 on | PASS |
| B49 | `web/index.html` 首屏轴 | `<html lang="zh-CN" data-skin="default" data-theme="light" data-layout="classic">` | PASS |
| B50 | 占位色 g1–g8（缩略图 `.thumb.gN`） | 首屏 24 行覆盖 g1–g8 全部 8 类（g5,g6,g1,g2,g3,g8,g4,g7 均出现）；backgroundImage/bgColor **不含 `#` hex**；55 个取色点色相范围 **13°–348°**，落在 250–320°（紫系）的 **0 个**（g6/g5/g8 的灰阶为 hue 240°、sat 0.01–0.02 的中性灰，非紫系；g3 为 144°/154° 绿；g1/g7 为 343–348° 玫红；其余 13–38° 暖橙） | PASS |
| B51 | 头像 `.av.aN` | 实测出现 a4/a5/a7/a8（a4 16°、a5 17°、a7 149°、a8 37°），bgColor 为 `color(srgb …)` 无 hex、无紫系；文字色 `rgb(29,29,31)` | PASS |

---

## 4. 任务三 · 交互与流程（`qa-interact.out.json` / `qa-interact2.out.json` / `qa-playing.out.json`）

### 4.1 弹层统一契约（§4）与设置视图

| 编号 | 项 | 期望 | 实测 | 判定 |
|---|---|---|---|---|
| C1 | 初始 DOM | 常驻 scrim ≥5 且全 hidden；`aria-modal` 0；无 `body` 视图类 | `scrimsTotal 6 / scrimsHidden 6`；`ariaModal 0`；bodyClass `""`；dataset 三轴正常；rail 源项 7、行 24 | PASS |
| C2 | ⌘, 打开设置 | `#settingsScrim` 显示；`body.settings-view`；scrim `[364,52,916,688]`、z 60、bg `rgb(245,245,247)`、radius 0、shadow none、无 blur | 全部吻合：rect `[364,52,916,688]`（right 1280 / bottom 740）、radius `0px`、shadow `none`、z `60`、bg `rgb(245,245,247)`、position fixed、backdrop `none`；bodyClass `settings-view` | PASS |
| C3 | 设置头 | `.settings-head` 高 50、border-bottom 1px；返回键 78×32 圆 999；`.set-search` 360×32 圆 999；标题「设置」18/700；hint 可见 | head `[364,52,916,50]`、padding `0px 20px 0px 12px`、gap 12、border-bottom 1px；`.settings-back`（`.btn` 配方）`[376,60.5,78,32]` radius 999 bg 白 border 1px line-strong 12/600 有阴影；标题「设置」`[466,63,36,27]` 18px/700；`.set-search` `[514,60.5,360,32]` radius 999；input `[547,61.5,314,30]` 12px 无边框；hint `[964.8,67.5,295.2,18]` 12px「点齿轮或按 ⌘, 进来，Esc 回播放 · 改动即时生效并保存」 | PASS（左 padding 实测 12，见 §8⑤） |
| C4 | `.settings.settings-tabbed` 与滚动 | 与 scrim 同 rect；无横向溢出 | tabbed `[364,52,916,688]`，display flex，z auto，无边框无阴影；`.settings-scroll` scrollW 744 = clientW 744、scrollH 640 / clientH 638；doc 1280 = 1280 | PASS |
| C5 | `.set-nav` 6 tab + 2 分组 | 偏好/系统；6 个 32 高；on 态 brand 底白字 600 + `aria-current=page` | nav `[364,102,172,638]`、padding `6px 8px 12px`、gap 2、borderRight 1px `rgb(227,229,234)`、无滚动；caps `["偏好","系统"]`；6 键 155×32 radius 10 13px：外观(on) 播放 快捷键 网络与引擎 账号 关于；on：bg `rgb(184,64,10)`、color `rgb(255,255,255)`、600、aria-current page；off：透明/`rgb(82,82,90)`/500 | PASS |
| C6 | 逐 tab 切换 | 每次 on 跟随；各 tab 有小节；快捷键 tab `.kbd` ≥10 且高 20 | 6/6 切换成功且 on 均 brand 白字 + aria-current page；小节：外观=皮肤/明暗/应用图标；播放=最大分辨率/默认音量/播完自动下一条/播放引擎；快捷键=`h3`「键盘快捷键」+ 播放/导航/界面 + **17 kbd（h20）**；网络与引擎=环境四灯/代理/yt-dlp 路径/快捷命令；账号=`YOUTUBE 账号 标准档`；关于=NemoTube/维护（版本 v0.1.0 内核 1.0.0 协议 r2 命令/事件 10/8）；每 tab scrollW 744=clientW、doc 1280=1280 | PASS |
| C7 | 设置搜索「网络」 | 只留命中 tab、分组随之 | navBtns `["网络与引擎"]`；caps `["系统"]`；empty 无 | PASS |
| C8 | 设置搜索「zzzz」 | 空态文案 | navBtns `[]`、caps `[]`、empty「没有匹配的设置」 | PASS |
| C9 | 清空搜索 | 恢复 6 tab + 2 分组 | navBtns 6 个、caps `["偏好","系统"]`、empty 无 | PASS |
| C10 | Esc 关设置 | hidden、body 类清空、display none | `{hidden:true, bodyClass:"", display:"none", scrimsOpen:0}` | PASS |
| C11 | ⌘, 再开 / 再关 | 切换 | 再开：`{hidden:false, bodyClass:"settings-view"}`；再按：`{hidden:true, bodyClass:""}` | PASS |
| C12 | 点「返回播放」 | 关设置 | `{hidden:true, bodyClass:""}` | PASS |
| C13 | 设置视图点 scrim 空白关闭 | 关 | **不可达**：1280×800 下 `.settings-tabbed` 面板 rect = scrim 全 rect（`[364,52,916,688]`），真实鼠标点 (1100,700) 命中 `DIV.settings-scroll`；对 `#settingsScrim` 直接派发冒泡 `mousedown` → `{hidden:true, bodyClass:""}`（处理器存在） | N/A |
| C14 | 主题三轴交互（点卡片） | 即时生效并保存、dataset 变、不崩 | 点「深色」→ theme dark / themeMode dark（B45）；点「石墨」→ skin graphite（B46）；bogus 后点「默认」→ 回 default 不崩（B47）；点「浅色」→ 回 light（B48）；数据见 B44–B48 | PASS |
| C15 | ⌘F | 聚焦过滤框 | activeElement `INPUT#q`，tag INPUT，selStart 0 | PASS |
| C16 | 过滤「xx」 | 源项与行减少、出空态 | before：railItems 7 / rows 24 → 输入 xx：railItems **0**、rows **0**；rail 空态「没有匹配「xx」的订阅源 换个关键词，或在下方清空过滤框 清空过滤」；stage 空态「没有匹配「xx」的视频 换个关键词；或在左侧过滤框里按 Esc / 清空按钮去掉过滤（⌘F 回到过滤框）」 | PASS |
| C17 | 清空过滤 | 恢复 | q `""`；railItems 7；rows 24 | PASS |
| C18 | ⌘K 面板 | 打开，1 个 scrim、统一 scrim 值、面板 640 宽圆 16 居中上、role dialog、输入聚焦 | scrimCount 1；scrimBg `rgba(20,22,28,0.32)`；backdrop none；z 100；palette `[320,88,640,240.7]` radius 16、border 0、bg `rgb(245,245,247)`、shadow `rgba(0,0,0,0.26) 0 12px 34px 0, rgba(0,0,0,0.1) 0 2px 8px 0`；role dialog；aria-label「搜索或粘贴链接」；activeElement `INPUT#` | PASS |
| C19 | ⌘K Esc | 关 | open 0 | PASS |
| C20 | ⌘K 点遮罩 | 关 | open 0（重开后再点遮罩） | PASS |
| C21 | `?` 快捷键浮层 | 登记例外 `.kbd-help-scrim`；17 kbd、3 组、焦点在关闭键 | `{hidden:false, display:"grid"}`；scrim `[0,0,1280,800]`；panel `[380,133,520,534]`；kbds 17；groups 播放/导航/界面；11 行条目文案齐全（含「⌘ ,」「?」）；activeElement aria-label「关闭快捷键浮层」 | PASS |
| C22 | `?` 再按 ? 或 Esc | 关 | hidden true | PASS |
| C23 | 添加源打开 | `.settings.dialog.add-dialog`、500 宽圆 16、role dialog、scrim 统一、输入聚焦 | cls `settings dialog add-dialog`；role dialog；rect `[390,226.8,500,346.4]` radius 16；同 scrim `rgba(20,22,28,0.32)` 无 blur；inputValue `""`；activeElement input；submitDisabled true；openCount 1 | PASS |
| C24 | 添加源 Esc | 关 | open 0 | PASS |
| C25 | 添加源点遮罩 | 关 | 重开后点遮罩 open 0 | PASS |
| C26 | 添加源「空提交」 | 行内错误、无 toast | **不可达**：url 为空时提交键 `disabled`（点击不触发，open 1 / err none / toast 0）；契约 ⑦c 的「提交空名」在添加源上由 disabled 代替 | N/A |
| C27 | 添加源非法链接提交（替身用例） | 行内 `.form-err`、toast 0、对话框不关 | open 1；`.form-err` = 「链接无效：只支持 YouTube 视频、频道或播放列表链接」、可见、`aria-invalid true`；toastCount **0**；随后正常关闭 open 0 | PASS |
| C28 | 右键菜单 | 走登记例外 `.ctx-menu`（`.menu-scrim`）、3 项 | `.menu-scrim` z 30、bg `rgba(0,0,0,0)`；菜单 `[316,212,196,134.5]`；items `["刷新这个源","重命名…","删除订阅源…"]` | PASS |
| C29 | 重命名对话框打开 | 420 宽圆 16、head 50、无外框、scrim 统一、输入预填、取消/保存 | cls `settings dialog`；role dialog；aria-label「重命名订阅源」；rect `[430,307.3,420,185.4]` radius 16；headH 50；border 0；scrim `rgba(20,22,28,0.32)` 无 blur z 100；inputValue「Linus Tech Tips」；openCount 1；buttons `["取消","保存"]`（54×32：`.btn` / `.btn.ok`） | PASS |
| C30 | 重命名 Esc / 点遮罩 | 关 | Esc → open 0；重开后点遮罩 → open 0 | PASS |
| C31 | **重命名空名提交** | **行内 `.form-err` 出现、`.toast` 节点数 = 0**（§5③ L157 / §8 ⑦c L241） | open 1；**hasFormErr `false`**；**toastCount `1`**、toastTexts `["名字不能为空"]`；toastZ **90** < scrimZ **100**（被遮罩压暗） | **FAIL（Q-F1）** |
| C32 | 重命名保存 | 对话框关、rail 文案变、成功 toast | open 0；rail 第一项文案「Linus 改」；toastTexts `["名字不能为空","已重命名"]` | PASS（沿用 is-valid 路径） |
| C33 | 确认删除打开 | `.settings.dialog[role=alertdialog]`、420 宽、标题含源名、取消/删除 | cls `settings dialog`；role alertdialog；aria-label「删除订阅源「Linus 改」？」；rect `[430,331.3,420,137.4]` radius 16、headH 50、border 0；scrim 同统一值 z 100；buttons `["取消","删除"]`；openCount 1 | PASS |
| C34 | 确认 Esc / 点遮罩 | 关且不删 | Esc → open 0、railItems 7；重开点遮罩 → open 0、railItems 7 | PASS |
| C35 | 点行进入播放态 | overlay 开、nowbar 出现、状态文案 | overlay true、nowbar true；tb「我拆了一台 1998 年的服务器机房」；`.po-state`「正在播放」；`.vrow.on` 1 个 | PASS |
| C36 | 评论按钮 → 抽屉 | 打开抽屉 | 评论按钮 `[660,64,76,32]`（aria-label「打开评论抽屉」）；点后开启（drawer 快照见 C37） | PASS |
| C37 | 抽屉几何 | 520 宽满高右贴、左上圆 16、head 50、无左边框、bg 同设置、阴影同弹层、声明的 role dialog 无 aria-modal | rect `[760,0,520,800]`；width 520；radius `16px 0 0 16px`；borderLeft 0；head `[760,0,520,50]`、padding `0 12px 0 16px`、kids：`H2.settings-title`[776,11,36,27] / `.c-total`[820,16.3,66.7,16.5] / `.seg.c-sort`[1150,9.5,78,30]（热门/最新）/ 关闭 `.iconbtn`[1236,8.5,32,32]；bg `rgb(245,245,247)`；shadow 同弹层；role dialog；ariaModal none；overlay 仍在；openScrims 1；bodyClass `""` | PASS |
| C38 | 抽屉 Esc | 只关抽屉，播放态保留 | openScrims 0；overlay true；nowbar true；bodyClass `""` | PASS |
| C39 | 抽屉点遮罩 | 关 | 重开后点遮罩：openScrims 0、overlay true | PASS |
| C40 | 抽屉内容与滚动 | 评论渲染、body 可滚 | items 12、copies 12、`.c-total`「4,256 条评论」；body `[760,50,520,750]` overflowY auto、scrollH 1931 / clientH 750、padding `4px 8px 24px`；首项 `[772,62,496,67.5]` | PASS |
| C41 | `.c-copy` 就地反馈 | 点击 → 自身「已复制」约 1.5–1.6s、aria-label 同步、无 toast | before「复制」/「复制评论文字」；+80ms「已复制」/ label「已复制」/ cls `c-copy on` / color `rgb(39,111,56)` / focus 仍在按钮 / toasts **0** / toastStack 子节点 0；+580ms 仍「已复制」/ toasts 0；+1830ms 回「复制」/「复制评论文字」/ toasts 0 / focus 仍保留（代码 `CommentDrawer.tsx:342-345` 1500ms） | PASS |
| C42 | 全流程弹层互斥 | 任一时刻打开的 `.settings-scrim` ≤1；全流程 DOM `aria-modal` 0 | 设置 1 / ⌘K 1 / 添加源 1 / 重命名 1 / 确认 1 / 抽屉 1（菜单走 `.menu-scrim` 不计入）；`aria-modal` 全流程 0（各快照 ariaModal none/0；palette 快照 allScrims 6、hiddenScrims 5、ariaModalCount 0） | PASS |
| C43 | M 静音 | aria-label 切换 | before「音量 80%，点击静音」/ title「音量 80%（点击静音）」→ 按 M →「已静音，点击恢复音量」/「已静音（点击恢复）」→ 再按 M →「音量 80%，点击静音」（aria-pressed 均为 none，靠文案） | PASS |
| C44 | F 全屏 | 生效、无报错 | `docFullscreen true`；newErrs `[]`；toasts `[]` | PASS |
| C45 | 设置视图内 toast 可见（⑦a） | 进设置触发 toast → 右下 20/20、高≈40、weight 400、13px、bg `rgba(24,26,32,0.94)`、z 90、中心 `elementFromPoint` 命中 toast | 点第 2 个图标卡 → toast「应用图标：快进」；rect `[1117,741.2,143,38.8]` → right **1260**（1280−20）、bottom **780**（800−20）；height 38.8；fontWeight **400**、fontSize **13px**；bg `rgba(24,26,32,0.94)`、color `rgb(255,255,255)`、radius 10、padding `10px 14px`、opacity 1、transform none；`.toast-stack` z **90**、position fixed；bodyClass `settings-view`、scrimZ 60；中心命中 `SPAN.toast-text`（`hitIsToast:true`）；toastCount 1；图标卡状态 `[false,true,false,false]` | PASS（高 38.8 见 §8⑥） |
| C46 | toast 时长 | ≈4000ms（允许 3800–4600） | 从点击到 `.toast` 消失 **4219ms**（代码 `toast()` 默认 ttl 4000 + 轮询粒度） | PASS |
| C47 | 控制台错误 | error 列表为空 | 全流程 `errs: []`、pageerror 0；唯一 console error 是浏览器默认请求 `http://127.0.0.1:4173/favicon.ico` 的 404（`qa-404b.mjs` 定位；index.html 无 favicon link，非应用 JS 报错） | PASS（见 §8③） |
| C48 | **业务回归：切换视图后列表刷新** | 点源/点 vrail 后标题与行一致 | **不一致**：fresh inbox 24 行 → 点 rail「Linus Tech Tips」→ h2=「Linus Tech Tips」而行仍为 inbox 的 24 行；点 vrail「全部更新」→ h2=「全部更新」而行仅 4 行（Linus 的）；播放后触发 loadStage 才纠偏 | **FAIL（Q-F4）** |
| C49 | **业务回归：点 LTT 行播放** | 进入播放态 | 点 LTT 源下任一行（4 条 vid 均 12–13 位）→ ErrorPanel「播放失败 · URL_INVALID … vid 必须是 11 位」；非 LTT 行（如首行 `mSrvRm9zQ1a`）正常（C35） | **FAIL（Q-F5）** |
| C50 | ⑦b 抽屉可遮挡反向断言 | 抽屉开时 toast 中心命中不是 toast | **未测**：抽屉打开期间没有可靠的 UI 入口触发 toast（toast 来自后台事件/设置动作）；以数值替代：toast-stack z 90 < 抽屉 scrim z 100，且抽屉 rect 覆盖右下 toast 区域 `[1117,741.2,143,38.8]` | N/A |
| C51 | 首屏业务数据 | 有行、有源 | rail 7 源项；stage 24 行、0 卡片；首行「18:42 我拆了一台 1998 年的服务器机房 影视飓风 · 2 小时前 · 12.4 万次观看 · 新」 | PASS |

---

## 5. 任务四 · 基准对照（127.0.0.1:8731，1280×800 / 960×620）

> 基准数据：`qa-ref.out.json`（rect / 计算样式 / body 背景）、`qa-ref2.mjs` stdout（border 颜色与 `.toast` CSS 规则）。基准仓只读，未写入。

| 编号 | 项 | 小丑鱼 v2.1.4（基准实测） | NemoTube（实测） | 对照 |
|---|---|---|---|---|
| D1 | topbar rect（1280 / 960） | `[364,0,916,52]` / `[236,0,724,52]`；padding `0 18px`、gap 16、控件 0 | `[364,0,916,52]` / `[236,0,724,52]`；padding `0 18px`、gap 16、控件 0 | 一致 |
| D2 | rail rect / 渐变 / borderRight | `[64,0,300,800]` / `[0,0,236,620]`；`linear-gradient(…, rgb(255,255,255) 44%, …)`；borderRight `1px rgba(0,0,0,0)` | 同 rect、同渐变；borderRight `0px` | 一致（视觉等价） |
| D3 | `.rail-search`（1280） | `[76,102,275,36]`；radius 10、bg `rgb(245,245,247)`、border `1px rgb(210,213,220)`、h 36 | `[76,102,276,36]`；同 radius/bg/border/h | 宽差 1px（见 §7⑤） |
| D4 | `.rail-head`（1280） | `[76,52,275,38]`：`.rail-head-title`（小丑鱼·Nemo v2.1.4）+ pin/theme/notify 3 个 36×36 | `[76,52,276,38]`：`.rht`（Nemo+Tube）+ `v0.1.0` + rail-add + rail-toggle 2 个 36×36 | 宽差 1px；内容按产品口径（见 §7） |
| D5 | `.rail-foot`（1280） | `[76,740,275,60]`，文本「显示 30 / 61 个频道」 | `[64,740,300,60]`（撑满 rail 宽），脚内文本行 + 2 chip；首行被裁（Q-F2） | 结构不同 + Q-F2 |
| D6 | `.nowbar`（1280 / 960） | `[376,740,892,60]` / `[236,560,724,60]`；borderTop 0、gap 16、padding `14px 20px 12px`、now-main `flex:0 1 auto` | `[376,740,892,60]` / `[236,560,724,60]`；borderTop 0、gap 16、padding `0 20px`、now-main `0 1 auto` | rect/padding 一致；竖直 padding 归控件自身（见 D11） |
| D7 | body backgroundImage | `linear-gradient(135deg, color(srgb 0.944039 0.911098 0.903569) 0%, rgb(245,245,247) 46%, color(srgb 0.962745 0.928039 0.941176) 100%)` | 逐段相同 | 一致 |
| D8 | `.rb`（基准侧栏键）尺寸与选中配方 | `.rb` 50×46 radius 10；on：bg `rgba(232,89,12,0.09)`、color `rgb(184,64,10)`、`::before` 3×22 left −7 top 12 radius `0 999 999 0` bg `rgb(184,64,10)`；分隔 26×1 | `.vrail .iconbtn` 50×46 radius 10；on 与 `::before` 数值逐项相同；`.vrail-div` 26×1 | 一致 |
| D9 | `.tb-chan` | 14px / 600 / `rgb(29,29,31)`，文案「未播放」 | 未播放：14 / **500** / `rgb(107,107,112)`；播放态：14 / 600 / ink | **偏离**（= Q-F3） |
| D10 | topbar border-bottom | **1px solid `rgb(227,229,234)`** | `0px` | 偏离（基准仍画线；本轮规格要求「无 border-bottom」，以规格为准 → 建议 designer 确认口径） |
| D11 | nowbar 背景纹理 | `radial-gradient(95% 115% at 8% -14%, rgb(255,233,210) 0%, rgba(184,64,10,0.1) 34%, transparent 66%), radial-gradient(60% 70% at 104% 108%, rgba(138,143,156,0.16) 0%, transparent 70%)` | `backgroundImage: none` | 偏离（皮肤纹理未做） |
| D12 | 960 档 rail 头部与搜索 | 标题/品牌隐藏（`.rail-head` 高 52 仅 1 个 pin 36×36 在 `[107,8]`）；`.rail-search` `[12,52,211,36]` | 保留品牌头 `[12,52,212,38]`（NemoTube / v0.1.0 / ＋ / toggle）；`.rail-search` `[12,102,212,36]`（低 50px） | 偏离（960 断点行为不同） |
| D13 | 960 档 rail-foot | `[12,559,211,49]`（在 rail padding 内，高 49） | `[0,560,236,60]` | 偏离 |

---

## 6. 未测 / 不可达清单

| # | 项 | 原因 | 替代证据 |
|---|---|---|---|
| 1 | 设置视图「点 scrim 空白关闭」（C13） | 1280×800 下 tabbed 面板铺满 scrim 全 rect，没有空白可点；真实点击命中 `.settings-scroll` | 对 `#settingsScrim` 派发冒泡 `mousedown` → 能关（处理器在）。视图态本就不靠点空白关闭 |
| 2 | 添加源「空提交」（C26） | url 为空时提交键 `disabled`，无法触发 | 用非法链接「not a url」提交 → 行内 `.form-err`、toast 0（C27） |
| 3 | 契约 ⑦b 抽屉可遮挡反向断言（C50） | 抽屉打开时无可靠 UI 入口触发 toast | 数值替代：toast z 90 < 抽屉 scrim z 100，抽屉 rect 覆盖 toast 区域 |
| 4 | 960×620 下的弹层（设置/面板/对话框/抽屉） | 任务只要求 960 量壳层；弹层仅在 1280×800 量 | — |
| 5 | 真 Tauri 壳（原生窗口 / 真 mpv / 真 Rust 后端） | 4173 预览走 web + `mockInvoke`；未起 Tauri | Rust 侧只经 `verify.sh` 单测（74+5+9）与 grep 对账 |
| 6 | 过渡/动效中间帧（0.12s hover、toast 淡入） | 只取 hover 终态（250ms 后）与 toast 稳定态 | — |
| 7 | 深色/其它皮肤下全部壳层对比度 | 只测 default light/dark 与 graphite dark 的三轴关键变量 | B44–B48；对比度由 `skin-palette.test.js` 24/24 守 |
| 8 | 基准 8731 的 toast 现场触发 | 基准无 `#toast` 常驻节点（动态生成），未在基准上制造 toast | 用基准 CSS 规则推算：13px × line-height 1.5 + 上下 10 = 39.5 高，右下 20/20、radius 10、bg `rgba(24,26,32,0.94)`（与 NemoTube 38.8 高差 0.7px） |
| 9 | 基准 nowbar 播放态 | 基准当前为「未播放」空态，无播放现场 | nowbar rect/高度在未播放态已与 NemoTube 播放态逐项一致（D6） |
| 10 | 其余 4 条闸门的「改坏→变红」 | 任务只要求 2 条 | A16 / A17 |
| 11 | `.foot-row` 裁切的像素级确认 | 按要求不看截图定论 | 几何 + overflow 推断：字形盒 751→766、行盒 750→760、overflow hidden（`qa-foot.out.json`） |
| 12 | 视口 < 960（如 780 窄屏） | 任务未要求 | — |

---

## 7. 仍偏离基准清单（汇总，均非隐藏项）

1. **topbar border-bottom**：基准 1px `rgb(227,229,234)`，NemoTube 0（本轮规格如此；基准与规格口径不一致，建议 designer 拍板）。
2. **nowbar 双层 radial 纹理**：基准有，NemoTube `none`（皮肤纹理未做）。
3. **960 档 rail 头部**：基准隐藏标题、搜索在 y=52；NemoTube 保留品牌头（4 子项）、搜索在 y=102。
4. **960 档 rail-foot**：基准 `[12,559,211,49]`，NemoTube `[0,560,236,60]`。
5. **1px 宽差**：`.rail-search`/`.rail-head` 基准 275 vs NemoTube 276。
6. **vrail 设置键底距**：基准留 12px（底 788，`padding-bottom:12px`），NemoTube 沉底（底 800，padding 0）——按任务「沉底」口径为期望。
7. **vrail 键数量/顺序**：基准 7 键（列表/收藏/最近/节目指南/一起看/提醒+设置，3 个分隔）；NemoTube 4 键（全部更新/收藏/历史+设置，1 个分隔）——产品口径裁剪。
8. **`.tb-chan` 未播放态**：基准 14/600 ink，NemoTube 14/500 ink-3（= Q-F3，应修）。
9. **footer 内容**：基准「显示 30 / 61 个频道」单行；NemoTube「7 源 · 5 有更新」+ 2 个 chip（且首行被裁 = Q-F2）。
10. **rail border-right**：基准 `1px rgba(0,0,0,0)`（透明），NemoTube `0px`——视觉等价。

---

## 8. 注意项（非 FAIL，但建议处理或裁决）

① **contract.lint 规则 2 白名单偏宽**：把 `menu-scrim` 加进合法集合后，任意 className 含 `menu-scrim` 都能过规则 2（目前只有 `Dialogs.tsx:87` 一处，已复核为 ctx-menu 合法例外）。建议收窄为「仅 `Dialogs.tsx` 允许 `menu-scrim`」，或在 UI-CONTRACT §4 例外表把 `menu-scrim` 名字补登成文。
② **tokens.lint 只扫固定 5 个 CSS 文件**（`tokens.lint.js:25-31`）：新增 CSS 文件不在视野内（我放新文件的探针没变红，放 app.css 才变红）。建议 `FILES` 改为 walk `web/src/**/*.css`（排除生成物白名单逻辑保留）。
③ **`/favicon.ico` 404**：index.html 无 favicon link，浏览器默认请求在控制台留一条 404（非应用错误，pageerror 0）。建议加 `<link rel="icon" href="data:,">` 或放 favicon。
④ **`.btn.po-jump` 字重 700**：其余 `.btn` 均 600（`panels.css:46` 局部覆盖）。若非有意强调 ±10s 键，建议回 600。
⑤ **`.settings-head` 左 padding 实测 12px**（计算值 `0px 20px 0px 12px`；`panels2.css:16` 写 `0 20px`，被 `.settings-tabbed` 相关规则覆盖为左 12）；规格写 `0 20px`。差 8px，建议统一规则或改规格。
⑥ **toast 高 38.8**（基准推算 39.5，−0.7px）：可忽略；如需严格 40，可给 `.toast` 设 `line-height:20px`。
⑦ **`.btn:active` 未测**：只测了 pressed 瞬间 transform none。

---

## 9. 临时脚本、证据文件与复跑命令

目录：`/Users/sean/WorkBuddy/spaces/2026_12_18_11-00-07/.workbuddy/align/`

| 脚本 | 输出 | 用途 |
|---|---|---|
| `qa-shell.mjs` | `qa-shell.out.json` | 任务二：1280 idle、选中态、主题/占位色、960（其中 `playing1280` 段因 Q-F4/Q-F5 作废；`playing960`/`idle960` 有效） |
| `qa-playing.mjs` | `qa-playing.out.json` | 播放态：fresh load 点首行 → nowbar/overlay/按钮/hover/960/kbd/palette |
| `qa-interact.mjs` | `qa-interact.out.json` | 任务三：初始 DOM、设置全量、6 tab、搜索、快捷键、各弹层开关、主题切换、M/F、设置内 toast 与时长 |
| `qa-interact2.mjs` | `qa-interact2.out.json` | 设置头精确 rect、对话框 `.btn`/`.btn.ok` 与 `.btn` hover、评论抽屉（head/body/`.c-copy` 三时点、`.c-heart`） |
| `qa-foot.mjs` | `qa-foot.out.json`（stdout） | Q-F2 证据：`.rail-foot` 子项 rect / scrollH / 字形盒 |
| `qa-ref.mjs` | `qa-ref.out.json` | 任务四：基准 1280/960 壳层与 `.rb` |
| `qa-ref2.mjs` | stdout（transcript 15:59:25） | 基准 topbar/rail 边框色、`.toast` CSS 规则、`#rb-settings` 尺寸 |
| `qa-debug-play.mjs` / `qa-404.mjs` / `qa-404b.mjs` / `qa-debug2..8.mjs` | stdout | 排查记录：定位 favicon 404、复现 Q-F4（off-by-one）与 Q-F5（LTT vid 长度） |
| `shots/qa-*.png` | — | 截图存档（不用于结论） |

复跑（前置：`4173` 预览在跑且 `web/dist` 为最新构建；`8731` 基准在跑；每次新开 Chrome context，mock 状态不串）：

```bash
cd /Users/sean/WorkBuddy/spaces/2026_12_18_11-00-07/.workbuddy/align
node qa-shell.mjs      > qa-shell.out.json       2> qa-shell.err.txt
node qa-playing.mjs    > qa-playing.out.json     2> qa-playing.err.txt
node qa-interact.mjs   > qa-interact.out.json    2> qa-interact.err.txt      # ≈60s（含 4.2s toast 计时）
node qa-interact2.mjs  > qa-interact2.out.json   2> qa-interact2.err.txt
node qa-foot.mjs
node qa-ref.mjs        > qa-ref.out.json         2> qa-ref.err.txt
node qa-ref2.mjs
# 静态闸门
cd /Users/sean/WorkBuddy/spaces/2026_12_18_11-00-07/nemotube
bash scripts/verify.sh
node tools/design/sync-tokens.mjs --check
node tools/design/sync-icons.mjs --check
node tools/design/design-gates/tokens.lint.js
node --test tools/design/design-gates/skin-palette.test.js
node tools/design/design-gates/icons.lint.js
node tools/design/design-gates/contract.lint.js
```

**环境说明**：`4173` 预览与 `8731` 基准进程全程未杀、未重启、未占端口；`verify.sh` 复跑会重建 `web/dist`（16:05:39–45，asset hash 与 15:47 构建一致，不影响此前运行时结果）；基准仓只读；`git status --porcelain` 在探针前后均 45 行一致；除本报告与 `.workbuddy/align/` 临时脚本/截图外无其它写入；未 commit、未 push。

---

## 10. 修复建议优先级（给 frontend / pipeline 的最小改动）

1. **Q-F4（P1）** `store.tsx:655-659` + `233-288`：`loadStage(next?)` 接受新 `view/srcId`，或改为 `useEffect([state.view, state.srcId])` 拉取。
2. **Q-F1（P1）** `Dialogs.tsx:234-280` 重命名加 `err` state + `.form-err role="alert"`；`store.tsx:918/922` 校验失败不 toast、改为返回错误给对话框。
3. **Q-F2（P2）** `app.css:107-112`：`.rail-foot{gap:2px}` + footer 内 chip 高 20（或 footer `height:auto;min-height:60px` 并同步期望 rect）。
4. **Q-F3（P2）** `app.css:124`：删 `.tb-chan.idle` 或改 `font-weight:600;color:var(--color-ink)`。
5. **Q-F5（P2）** `mock.ts:204-207`：4 个 LTT vid 改 11 位。
6. 注意项 ④⑤（`po-jump` 700、`settings-head` 左 12）与 ①②③ 按排期处理；D10（topbar 底线）请 designer 裁决。
