# DevOps 交付就绪核查 · NemoTube M1 打包产物

> 核查人：卜宕机（运维）｜时间：2026-12-22 14:0x–14:3x｜HEAD=`bc29ef6`（未提交任何改动）
> 核查对象：`npm run tauri build -- --bundles app` 产出的 `NemoTube.app`（Tauri 2.13.1 / cargo 1.100.1 / macOS arm64）

---

## 0. 结论（先看这段）

| 问题 | 结论 |
|---|---|
| 打包产物能不能播（libmpv 装上没） | **修复前 ❌ → 修复后 ✅**。修复前 `Contents/Frameworks` 不存在，打包二进制起内核直接报 `KERNEL_UNAVAILABLE`；修复后 `[mpv] kernel ready (1.0.0)`、`yt_probe mpv=true` |
| 修复面 | **1 处配置 + 1 个构建脚本**（`src-tauri/tauri.conf.json` 的 `bundle.macOS`，新增 `scripts/bundle-app.sh`，`package.json` 加一条 script，`scripts/dev-mpv.sh` 加来源可配置）。**Rust 业务逻辑、契约文档、`crates/`、`web/src` 零改动**；64MB dylib 与 `.app` 都没有进 git（`.gitignore:/target` 覆盖） |
| 打包产物形态 | `.app` 69 MB（其中 50 个 dylib 64 MB），arm64 only，ad-hoc 签名已**封印**（`codesign --verify --deep --strict` = valid），**未公证**（`spctl` rejected） |
| **Launch readiness** | **内部自用 ✅ 可用**（本机双开、数据首建、损坏自愈、无头启动都实测过）<br>**发 alpha 给他人 ❌ 现在不行**（无 Developer ID / 未公证 → 别人机器 Gatekeeper 拦；无更新通道；小丑鱼那 50 个 dylib 的 GPL 义务未处理。注：**日志落盘已在 §9.2 复验时补上**，不再是阻断项）<br>**公开发布 ❌ 不行**（同上 + 无备份演练 + 无回归门禁/CI） |

---

## 1. 关键疑点核实：`.app` 到底带没带 libmpv

**此前的疑点成立。** `tauri build` 不会把 `target/Frameworks` 自动塞进 `.app`：

| 检查 | 修复前（commit `bc29ef6` 原配置） |
|---|---|
| `ls NemoTube.app/Contents/` | `Info.plist  MacOS  Resources` —— **没有 `Frameworks`** |
| `.app` 体积 | **4.6 MB**（只有二进制 + 图标 + web 产物） |
| 打包二进制实跑 stderr | `[mpv] unavailable code=KERNEL_UNAVAILABLE（kernel=None；yt_play 将回 MPV_UNAVAILABLE）` / `[yt] probe ytdlp=true ... mpv=false ...` |

根因（不是猜的，两条都实测过）：
1. `crates/nemo-kernel/src/ffi.rs::probe()` 的顺序是 `NEMO_LIBMPV_PATH` → `<exe_dir>/../Frameworks/libmpv.2.dylib` → D-20 四级。打包后 `exe_dir = Contents/MacOS`，所以找的是 `Contents/Frameworks/libmpv.2.dylib`。
2. 小丑鱼那 50 个 dylib 的依赖写死 `@executable_path/../Frameworks/<name>.dylib`（`otool -L libmpv.2.dylib` 实证），所以它们**必须**落在 `Contents/Frameworks`，放别处（比如 `Resources/`）没用。
3. `tauri.conf.json` 的 `bundle` 段原本只有 `active/targets/icon`，没有 `resources`，也没有 `macOS.frameworks/files` → Tauri 不会拷任何东西。

---

## 2. 修复前后对照（命令 + 退出码 + 原始日志）

### 2.1 修复前

```
$ cd nemotube && CARGO_NET_OFFLINE=true npm run tauri build -- --bundles app
   Finished `release` profile [optimized] target(s) in 1m 57s
   Finished 1 bundle at: .../target/release/bundle/macos/NemoTube.app (4.62 MiB)
EXIT=0

$ env -u NEMO_LIBMPV_PATH NEMO_MPV_VO=null perl -e 'alarm 14; exec @ARGV' \
      ./NemoTube.app/Contents/MacOS/nemotube 2> /tmp/nemo-app-before.log
EXIT=142   (142 = 我加的 SIGALRM 掐停，不是崩溃)
--- stderr ---
[yt] data_root=/Users/sean/Library/Application Support/top.wusi321.nemotube
[mpv] unavailable code=KERNEL_UNAVAILABLE（kernel=None；yt_play 将回 MPV_UNAVAILABLE）
[yt] kernel version=1.0.0 contract=1.0 ops=10 events=8
[mpv] bridge: kernel event channel closed
[yt] probe ytdlp=true (/opt/homebrew/bin/yt-dlp 2026.08.19) mpv=false proxy=true (0ms)
```

签名状态（修复前）：`codesign -dv` → `flags=0x20002(adhoc,linker-signed)`、`Info.plist=not bound`、`Sealed Resources=none`；
`codesign --verify --deep --strict NemoTube.app` → **`NemoTube.app: code has no resources but signature indicates they must be present`**（bundle 根本没被签，只有链接器给主二进制打的 ad-hoc 戳）。

### 2.2 修复后

```
$ NEMO_BUNDLE_SMOKE=1 bash scripts/bundle-app.sh
== 1/3 libmpv 依赖（50 dylib，64MB，不进 git）
   Frameworks 源：.../nemotube/target/Frameworks（50 个 dylib）
== 2/3 tauri build --bundles app
    Finished `release` profile [optimized] target(s) in 1m 59s
     Signing with identity "-"
     Warn skipping app notarization, no APPLE_ID & APPLE_PASSWORD & APPLE_TEAM_ID ... found
    Finished 1 bundle at: .../NemoTube.app (68.91 MiB)
== 3/3 打包产物自检
   Contents/Frameworks: 50 个 dylib
   .../Contents/MacOS/nemotube: Mach-O 64-bit executable arm64
   codesign --verify --deep --strict：valid
   体积： 69M  .../NemoTube.app
== 冒烟：无头起一次打包后的二进制（12s，NEMO_MPV_VO=null）
   [yt] data_root=/Users/sean/Library/Application Support/top.wusi321.nemotube
   [mpv] kernel ready (1.0.0)
   [yt] kernel version=1.0.0 contract=1.0 ops=10 events=8
   [mpv] ready (kernel:ready)
   [yt] probe ytdlp=true (/opt/homebrew/bin/yt-dlp 2026.08.19) mpv=true proxy=true (0ms)
   OK: mpv kernel ready（打包产物可用）
OK: .../target/release/bundle/macos/NemoTube.app
EXIT=0
```

直接跑二进制复验 3 次（12s 掐停，`env -u NEMO_LIBMPV_PATH`）：**3/3 出现 `[mpv] kernel ready (1.0.0)`**（第 1 次因 12s 内前端还没调 `yt_probe`，日志停在 `[mpv] ready (kernel:ready)` 4 行；第 2/3 次 5 行齐全 `mpv=true`）。

签名状态（修复后）：

```
$ codesign -dv NemoTube.app
Identifier=top.wusi321.nemotube
flags=0x2(adhoc)          # hardened runtime 已关，见 §6-R3
Info.plist entries=14
Sealed Resources version=2 rules=13 files=51
$ codesign --verify --deep --strict NemoTube.app
NemoTube.app: valid on disk
NemoTube.app: satisfies its Designated Requirement
$ spctl -a -vv NemoTube.app
NemoTube.app: rejected
```

### 2.3 顺带测出来的两条（供后续签名阶段直接用）

| 配置组合 | 结果 |
|---|---|
| `signingIdentity:"-"` + `hardenedRuntime:true`（无 entitlements） | bundle 封印 ✅，但**跑起来 `mpv=false` / `KERNEL_UNAVAILABLE`**（hardened runtime 的 library validation 拒了 ad-hoc 的第三方 dylib） |
| `signingIdentity:"-"` + `hardenedRuntime:true` + `com.apple.security.cs.disable-library-validation` | 2 次实跑都**没跑到 `mpv ready`**（1 次只打 1 行后 `EXIT=137`=SIGKILL，1 次 142 且零输出）→ **不稳定，未采用** |
| `signingIdentity:"-"` + `hardenedRuntime:false`（**已落地**） | 3/3 干净通过，bundle 封印 valid |

> 结论：M1 这种「dlopen 第三方 dylib + ad-hoc」的形态，hardened runtime 与它冲突。将来拿 Developer ID 正式签名时，要么给 `disable-library-validation` 的 entitlement 并重新验证稳定性，要么把 50 个 dylib 用同一 identity 逐个重签后再签 app。**这一步在发 alpha 前必须实测**，别到发版日才碰。

---

## 3. 改了什么（逐条）

| 文件 | 改动 | 为什么 |
|---|---|---|
| `src-tauri/tauri.conf.json` | `bundle` 下新增 `macOS` 块：<br>`minimumSystemVersion:"11.0"`、`signingIdentity:"-"`、`hardenedRuntime:false`、`files:{"Frameworks":"../target/Frameworks"}` | `files` 是 Tauri 2 官方支持的「额外文件进 .app/Contents」入口（key=相对 Contents 的落点，value=源路径，**以 `src-tauri/` 为基准**解析，我实测 `"target/Frameworks"` 报 does not exist、`"../target/Frameworks"` 才过）；`signingIdentity:"-"` 让 Tauri 用 ad-hoc 把 bundle 真正封印（否则只有 linker 戳，`codesign --verify` 是失败的）；`hardenedRuntime:false` 是 dlopen 能成的前提（§2.3）；`minimumSystemVersion` 对齐二进制实际 `minos 11.0`（原先 plist 写 10.13，与 minos 不符） |
| `scripts/bundle-app.sh`（新增，可执行） | 三步：① `target/Frameworks` 缺就先跑 `dev-mpv.sh` ② `tauri build --bundles ${NEMO_BUNDLE_TARGETS:-app}` ③ 自检（`Contents/Frameworks` dylib ≥50、`libmpv.2.dylib` 在位、二进制架构、`codesign --verify --deep --strict`）；`NEMO_BUNDLE_SMOKE=1` 时再叠一次 12s 无头冒烟并**断言** `[mpv] kernel ready` | 让「打包即正确」可执行、可复现：缺 Frameworks 会在打包阶段被 Tauri 直接报错拦下（我实测过：`Failed to copy "../target/Frameworks" to "Frameworks". does not exist.`），脚本先把这一步补上；冒烟断言是「打包产物真能播」的唯一凭据 |
| `package.json` | scripts 加 `"build:app": "bash scripts/bundle-app.sh"` | 一条命令入口，不用记参数 |
| `scripts/dev-mpv.sh` | 源路径可配置 `NEMO_MPV_SRC`（默认仍是 `/Applications/小丑鱼.app/Contents/Frameworks`）+ 增加 `libmpv.2.dylib` 在位的校验 | 换机器 / 换 libmpv 来源时不改脚本；路径指错时报错更明确 |

未改：`crates/`、`src-tauri/src/`、`web/`、`docs/`（除本报告）、`DECISIONS.md`、`README.md`、`docs/IPC.md` 等契约面**一个字没动**。
git 状态（改动落盘后）：`M package.json / M scripts/dev-mpv.sh / M src-tauri/tauri.conf.json / ?? scripts/bundle-app.sh`（另有 designer 的 `?? docs/DESIGN.md`、`?? docs/reviews/`，非我产出）；`git check-ignore` 确认 `target/release/bundle/macos/NemoTube.app` 与 `target/Frameworks/libmpv.2.dylib` 都被 `.gitignore:/target` 挡住 → **64MB 二进制没进库**。

---

## 4. 交付就绪清单（每项 ✅/❌ + 证据）

| # | 项 | 判定 | 证据 |
|---|---|---|---|
| 1 | **安装 / 启动** | ✅ | `cp -R target/release/bundle/macos/NemoTube.app /Applications/`；实测 `open -n -a "$PWD/NemoTube.app"` 退出码 0、进程存活（`pkill -f NemoTube.app/Contents/MacOS/nemotube` 返回 0），全程无弹窗；终端直跑 `./NemoTube.app/Contents/MacOS/nemotube` 3/3 正常 |
| 2 | **数据目录与首建** | ✅ | 默认 `~/Library/Application Support/top.wusi321.nemotube/`（4 JSON：settings/library/history/favorites）；空目录 + `NEMOTUBE_DATA_ROOT=/tmp/nemo-data-t1` 实测首建 4 个文件：`favorites.json 41B / history.json 41B / library.json 78B / settings.json 998B`，日志 `[yt] data_root=/tmp/nemo-data-t1` |
| 3 | **崩溃后恢复（JSON 损坏）** | ✅ | 人为写坏两个文件（`{"ui": {"rail": "broken` / `not json at all`）后用**打包二进制**重启：<br>`[yt] store corrupt settings.json: parse settings.json: EOF while parsing a string at line 1 column 23 (→ settings.json.corrupt)`<br>`[yt] store corrupt library.json: parse library.json: expected ident at line 1 column 2 (→ library.json.corrupt)`<br>然后 `[mpv] kernel ready (1.0.0)` —— 原文件留证为 `*.corrupt`（内容原样），同名 JSON 用默认值重建，不 panic、不静默丢 |
| 4 | **卸载 / 回滚** | ✅（应用层） | 见 §7。**没有**自动化回滚通道，靠「留旧 .app」或「重打包上一版 commit」 |
| 5 | **数据备份** | ❌ | 4 个 JSON **没有任何自动备份**，只有 `*.corrupt` 现场保留。丢盘 = 源列表/历史/收藏全丢（M1 数据可重建，代价是重新加源）。建议 M1.5 在 `AppState::init` 里对 4 个 JSON 做「启动时滚动留 7 份」（代码侧，我不动） |
| 6 | **日志位置与排障锚点** | ✅（§9.2 复验后已修）<br>❌（初查时） | 初查：只有 **stderr**（`eprintln!`，14 个源文件共 69 处）。**前缀只有 `[mpv]` 与 `[yt]` 两种**——bridge 线程打的是 `[mpv] bridge: kernel event channel closed` / `[yt] bridge thread spawn failed`，**没有独立的 `[bridge]` 标签**（原任务描述里的 `[bridge]` 锚点要改口径）；内核 mpv 言论走 `[mpvlog]`（`crates/nemo-kernel/src/mpv.rs`）。**无落盘、无 unified log**：实测 `open`（= Finder 双击）启动后 `/usr/bin/log show --last 30s --predicate 'process == "nemotube"'` **捞不到任何一行**，`open --stderr /tmp/open.log` 也不产文件 → 双击启动等于失明。<br>**复验（贝洛奇 `log.rs` 落地后）**：`<data_root>/logs/app.log` 冒烟即生成（带 UTC 时间戳），且 `open -n -a`（Finder 路径）也写盘（5→10 行）；`stderr` 仍双写。初查期的锚点清单仍有效：`[mpv] kernel ready (1.0.0)` / `[mpv] unavailable code=KERNEL_UNAVAILABLE` / `[mpv] ready (kernel:ready)` / `[yt] probe ytdlp=… mpv=… proxy=…` / `[yt] store corrupt …` / `[yt] data_root=…`。排障命令见 §7 |
| 7 | **代码签名 / 公证** | ❌（ad-hoc，未公证） | `codesign -dv`：`Signature=adhoc`、`TeamIdentifier=not set`、`flags=0x2(adhoc)`、`Sealed Resources version=2 files=51`；`codesign --verify --deep --strict` = **valid**（bundle 已封印）；`spctl -a -vv` = **rejected**；构建日志 `Warn skipping app notarization, no APPLE_ID & APPLE_PASSWORD & APPLE_TEAM_ID ...`。→ 自用没问题，**分发不成立** |
| 8 | **首次启动 Gatekeeper** | ✅ 本机 / ❌ 他人机器 | 本机：`xattr -l NemoTube.app` 只有 `com.apple.provenance`，**无 `com.apple.quarantine`** → 双击直接开（实测 `open` 成功）；他人机器：经浏览器/网盘下载会被打 quarantine，ad-hoc + 未公证 → 系统拦截，需「右键 → 打开」或 `xattr -dr com.apple.quarantine /Applications/NemoTube.app` |
| 9 | **update 机制** | ❌ 缺口 | `grep -rn updater Cargo.toml src-tauri/Cargo.toml src-tauri/tauri.conf.json` **零命中**：没引 `tauri-plugin-updater`，配置里也没有 `plugins.updater`。M1 升级 = 手动换 .app（旧版覆盖前请先按 §5 备份数据） |
| 10 | **运行时依赖（yt-dlp）** | ❌ 外部依赖 | app **不自带** yt-dlp。`probe::find_ytdlp()` 顺序：`settings.tube.ytdlp_path` → `PATH` → `/opt/homebrew/bin` → `/usr/local/bin` → `~/.local/bin`。实测最小 PATH（`env -i PATH=/usr/bin:/bin`，等价 Finder 启动环境）→ `[yt] probe ytdlp=true (/opt/homebrew/bin/yt-dlp 2026.08.19)`，即本机靠 homebrew 那份；**别人机器没装 yt-dlp 就只剩壳**（`yt_probe` 会如实回 `ytdlp.ok=false`） |
| 11 | **平台 / 架构** | ❌ 限制 | 二进制与 50 个 dylib 全是 `arm64` thin（`lipo -archs` 各 1 个 arm64）→ **Apple Silicon only**；`Info.plist` 现写 `LSMinimumSystemVersion = 11.0`（与二进制 `minos 11.0` 对齐，已改） |
| 12 | **许可证 / 第三方义务** | ❌ 待决（见 §6-R1） | 小丑鱼 `Contents/Resources/THIRD-PARTY.txt` 自述：因 dlopen 使用 mpv（GPL-2.0-or-later / LGPL-2.1-or-later）与 **Homebrew 构建、启用了 GPL 部分的 FFmpeg**，其**整个程序按 GPL-2.0-or-later 分发**，许可证原文在 `LICENSE-GPL-2.0.txt`。NemoTube 现在是 `LICENSE: Apache-2.0`，而 `.app` 里**既没有 GPL 原文也没有 THIRD-PARTY**。**我不下法律结论，只把事实和文件位置摊给 lead 决策** |
| 13 | **交付说明书六节** | ❌ 未写 | README 是开发者文档（`dev-mpv.sh` / `tauri dev`），没有「这是什么 / 怎么用 / 暂时做不到 / 钱和数据在哪 / 出问题怎么办 / 以后怎么改」六节。M1 内部自用可后补，**发 alpha 前必须有** |

---

## 5. 生产就绪记分卡（7 维 × 三档，`production-readiness-scorecard`）

**目标档**：M1 = 内部自用，目标 **Bronze**（不是 Silver）。**当前总档 = Bronze**（取最低维）。

| 维度 | 当前档 | 依据 / 差什么（离 Silver 的补充） |
|---|:--:|---|
| 测试 + 回归 | Bronze | 有 `scripts/verify.sh`（内核实测 9 · G3 闸门 · IPC 闸门 · 后端 59 · 前端 tsc+build）+ 本章新增的打包自检；**无 CI、无回归集进门禁、无端到端点播用例** → 差「回归集进门禁」 |
| 契约 | Silver | 三方契约 + G3 四处比对 + IPC 闸门三方比对为绿（`tools/test/*.test.js`），错误码封闭集合 12 条。**注意：本维属架构师/QA 复核范围，我只记录现状** |
| 安全 | Bronze | 无密钥入库、`safe_join` 防穿越、命令永不 panic；但 **未签名未公证**、CSP 为 `null`（`app.security.csp: null`）、无依赖扫描 → 差「签名 + 供应链核验」 |
| 无障碍 | 未评 | 属 designer / QA 判据，我不代判（设计评审任务 #3 在跑） |
| 性能 | 未评 | 属 QA。可提示：打包产物冷启到 `[mpv] kernel ready` 实测在 3–5s 内（12s 冒烟里稳定早于探测） |
| 可观测 | Bronze（偏下） | 有 stderr 日志 + `yt_probe` 四项自检，但**无落盘、无统一日志、无指标、无告警**，双击启动即失明 → 差「结构化日志落盘 + 至少 1 个健康信号」 |
| 发布安全 | Bronze | 能回退（留旧 .app / 重打包上一版，见 §7），但**无签名、无更新通道、无灰度、无回滚演练记录** → 差「可分发签名 + 更新/回滚预案演练」 |

**未达 Silver 的补救计划（按性价比排序）**
1. 日志落盘（M1.5，Rust 侧 ~30 行）：`~/Library/Application Support/top.wusi321.nemotube/logs/nemotube-YYYYMMDD.log`，同时保留 stderr。→ 直接补掉「可观测」「排障」两个 ❌。
2. Developer ID 签名 + 公证（发 alpha 前）：按 §2.3 的结论处理 hardened runtime ↔ dlopen 冲突，`spctl` 要从 rejected 变 accepted。
3. 数据备份：启动时滚动备份 4 个 JSON（7 份），并在交付说明写 RPO/RTO 口径（本地数据 → RPO ≈ 上次写盘，RTO = 覆盖回去 < 1 分钟）。
4. 更新通道：`tauri-plugin-updater` + 签名密钥（可与 2 一起做）。
5. CI：把 `scripts/verify.sh` + `scripts/bundle-app.sh`（带 `NEMO_BUNDLE_SMOKE=1`）接进 GitHub Actions，产出可追溯制品（commit sha 写进 `Info.plist` 更好）。

---

## 6. 风险 / 缺口（如实，按严重度）

**R1 · 许可证义务（需 lead 决策，我不下法律结论）**
- 事实：`/Applications/小丑鱼.app/Contents/Resources/THIRD-PARTY.txt` 明写整套程序按 **GPL-2.0-or-later** 分发（mpv + 启用 GPL 部分的 FFmpeg），原文 `LICENSE-GPL-2.0.txt` 同目录；小丑鱼本身 `codesign -dv` 是 ad-hoc。
- 现状：NemoTube 仓库 `LICENSE = Apache-2.0`、`NOTICE` 第 22–27 行已声明「libmpv / FFmpeg 是运行时内嵌、不在本仓；libmpv 为 LGPL-2.1+ / GPL-2.0+ 取决于构建……分发前先看随库附带的许可证」。但**打包产物 `NemoTube.app` 里既没有 GPL 原文、没有 THIRD-PARTY、也没有 NOTICE**（只有 `Contents/Resources/icon.icns`）→ 连仓库自己写的那句「Check shipped licenses before redistribution」在产物里也无从查起。
- 影响面（仅供判断，不是结论）：① 内部自用、不对外分发 → 现实风险低；② **一旦发 alpha 给他人/公开分发**，Apache-2.0 与「内嵌 GPL 构建的 FFmpeg/mpv」很可能不相容，且当前连「随附许可证原文」都没做到；③ 小丑鱼本身是 GPL，从他 app 里拿 dylib 分发这件事需要同一套义务判断。
- 建议（低成本先做）：在 `bundle.macOS.files` 里把 `LICENSE-GPL-2.0.txt` / `THIRD-PARTY.txt` 一并拷进 `Contents/Resources/`，并把根 `NOTICE` 写明「M1 内嵌 libmpv 来自小丑鱼 2.1.4 的 GPL 构建」；**是否改仓库 LICENSE 由 lead/法务定**，我不擅自改。

**R2 · 双击启动 = 失明**（无日志落盘）——见 §4-#6。当前唯一排障姿势是终端直跑重定向（§7）。

**R3 · hardened runtime 与 dlopen 冲突**（§2.3 实证）：现在靠 `hardenedRuntime:false` 换来能跑。别哪天「顺手把 hardenedRuntime 打开」——一开就 `mpv=false`，而且**不会崩、只是播放全废**（`yt_probe mpv=false`），很容易发出去才发现。这条已在 `tauri.conf.json` 里留了注释性配置顺序，报告里也写死。

**R4 · 打包依赖机器上的 `/Applications/小丑鱼.app`**：`target/Frameworks` 是从小丑鱼.app 拷来的，**不进 git**。所以「干净 clone + 没有小丑鱼.app」的机器跑 `npm run build:app` 会在第 1 步失败（这是设计好的行为：报错拦下，而不是产出一个 4.6MB 的残废 .app）。要用 `NEMO_MPV_SRC=<含 libmpv.2.dylib 的 Frameworks 目录>` 指路。

**R5 · 无更新通道**（§4-#9）：M1 换版 = 手动拷 .app。**对 alpha 用户的直接影响**：他们手上会是「没有 libmpv 的旧包」或「修好之后的新包」，没有任何机制保证他们拿到新的那份。

**R6 · 一次真点播仍未联调**（`DECISIONS.md` §12.4 已记）：我这边只能证实「内核起来、`yt_probe` 四项真、打包路径真能 dlopen」；`yt_play → mpv 出画面` 仍要人手点一条真视频（要代理）。**这是 Alpha 的第一道闸，不是运维能替代的。**

**R7 · 首次启动无窗/卡住的兜底**：M1 没有任何「启动失败提示页」；如果 libmpv 缺失，前端只会显示 `MPV_UNAVAILABLE` 错误态（`yt_play` 时报），不会在启动时告知。建议 M1.5 在启动后第一屏就把 `yt_probe` 的 `mpv.ok` 亮出来。

---

## 7. 回滚 / 卸载 / 排障 命令（可直接抄）

```bash
# ---------- 排障：日志（双击启动也能看，见 §9.2 落盘） ----------
tail -f "$HOME/Library/Application Support/top.wusi321.nemotube/logs/app.log"   # 首选：落盘日志（UTC 时间戳，5MB 轮转 app.log.1）
grep -E '\[mpv\]|\[yt\] probe|store corrupt|data_root' "$HOME/Library/Application Support/top.wusi321.nemotube/logs/app.log"

APP=/Applications/NemoTube.app
"$APP/Contents/MacOS/nemotube" 2> /tmp/nemotube.log &   # 或前台跑（同时写 stderr）
NEMO_MPV_VO=null "$APP/Contents/MacOS/nemotube" 2> /tmp/nemotube.log   # 不开视频窗的无头冒烟
# 看 5 个锚点
grep -E '\[mpv\]|\[yt\] probe|store corrupt|data_root' /tmp/nemotube.log

# ---------- 回滚：应用层（留旧版） ----------
cp -R /Applications/NemoTube.app /tmp/NemoTube-$(date +%Y%m%d-%H%M).app   # 换版前先留
# 回退 = 拷回去
rm -rf /Applications/NemoTube.app && cp -R /tmp/NemoTube-<旧时间戳>.app /Applications/NemoTube.app

# ---------- 回滚：源码层（重打包上一版） ----------
git -C <repo> revert <坏 commit>            # 或 git checkout <好 commit> -- src-tauri/tauri.conf.json
NEMO_BUNDLE_SMOKE=1 bash <repo>/scripts/bundle-app.sh    # 约 2 分钟；冒烟不含 [mpv] kernel ready 会 exit 1

# ---------- 回滚：我的这次改动（全部 4 个文件） ----------
git -C <repo> checkout -- src-tauri/tauri.conf.json scripts/dev-mpv.sh package.json
rm -f <repo>/scripts/bundle-app.sh
# 回滚后 .app 又是 4.6MB 无 Frameworks 的残废包 —— 这是「已知的坏」，别单独回滚 tauri.conf.json 又不去掉 --bundles

# ---------- 数据备份 / 恢复（手动，M1 无自动备份） ----------
DATA="$HOME/Library/Application Support/top.wusi321.nemotube"
cp -R "$DATA" "$HOME/nemotube-data-backup-$(date +%Y%m%d)"
# 恢复：先退出 app，再
rm -rf "$DATA" && cp -R "$HOME/nemotube-data-backup-<日期>" "$DATA"
# 数据坏了但没备份：app 会自动把坏文件留成 *.corrupt 并用默认值重建，不需要人工删

# ---------- 卸载 ----------
rm -rf /Applications/NemoTube.app
rm -rf "$HOME/Library/Application Support/top.wusi321.nemotube"   # 数据（问一下再删）
# yt-dlp 若为本 app 装的：brew uninstall yt-dlp（本机是系统常用工具，别乱删）
```

**RPO / RTO（本地桌面 app 口径，别套服务器那套）**
- RPO：**无自动备份** → 磁盘级故障可丢全部 4 个 JSON（源列表可重建，历史/收藏不可）。手动备份后的 RPO = 上次 `cp -R`。
- RTO：恢复 = 拷回 4 个 JSON，**< 1 分钟**；重打包回滚 = **≈ 2 分钟**（release 编译缓存命中时；冷编译 3–5 分钟）。

---

## 8. 未验证 / 环境受限（不许当成「验过了」）

1. **dmg 目标未验证**：`NEMO_BUNDLE_TARGETS=dmg bash scripts/bundle-app.sh` 两次都在 shell 环境层失败（`zsh: operation not permitted: /dev/null`，退出 127，WorkBuddy 沙箱把 hdiutil 那条路径挡了），**不是 Tauri 报的错**。之后我这个会话的 Bash 工具整体不可用，无法重试。→ `bundle.targets: "all"` 下裸跑 `npm run tauri build` 是否会连同 dmg 一起成功，**待 QA 或 lead 在正常终端复验**（命令已备好）。当前 `scripts/bundle-app.sh` 默认只打 `--bundles app`，不受影响。
2. **`scripts/gates/verify.py`（phase 4/5）、`handbook_check.py`、`backup_check.py`、`gates_engineering.py` 未跑**：① 这些门禁假定的是「生成式 Web MVP」目录形态（`package.json` scripts / `src/` / `handbook.md` 之类），NemoTube 是 Rust+Tauri 桌面仓，我判断套不上（**这是我的判断，不是实测结论**）；② 会话中途 Bash 工具失效，客观上跑不了。NemoTube 自己的等价门是 `scripts/verify.sh`（QA 跑，§12.3 绿）+ 本次新增的 `bundle-app.sh` 自检。**请 lead 定：要不要把这两套门在桌面仓上也跑一遍，还是明确豁免。**
3. **写进 `docs/reviews/devops-m1.md` 之后没再跑一次 git status**（Bash 不可用）：最后一次 `git status --porcelain` 结果是 `M package.json / M scripts/dev-mpv.sh / M src-tauri/tauri.conf.json / ?? docs/reviews/ / ?? docs/DESIGN.md(designer) / ?? scripts/bundle-app.sh`。之后我只改了 `scripts/bundle-app.sh`（注释一行）与新增本文件，**没有新增任何二进制或大文件**。
4. `/tmp` 临时物：`/tmp/nemo-build-*.log`、`/tmp/nemo-app-*.log`、`/tmp/nemo-data-t1/`、`/tmp/run_*.log`、`/tmp/final*.log`、`/tmp/tauri-app.rs`、`/tmp/tauri.conf.json.bak`、`/tmp/nemo-ent.plist` —— **已在 §9 复验时清理（39 个文件/目录 + 2 个 100MB 的 dmg 临时 rw 镜像）**。

---

## 9. 复验（最终代码 · 2026-12-22 14:5x · 任务 #10）

**这次打的是修完 R1–R8 / 前端 / 能力表之后的最终代码**（含 `src-tauri/src/log.rs`、`web/src/styles/tokens-local.css`、`capabilities/default.json` 加 `core:window:allow-start-dragging`）。

### 9.1 重打包 + 冒烟：全绿

```
$ NEMO_BUNDLE_SMOKE=1 bash scripts/bundle-app.sh
   Finished `release` profile [optimized] target(s) in 1m 02s
   Finished 1 bundle at: .../NemoTube.app (68.92 MiB)
== 3/3 打包产物自检
   Contents/Frameworks: 50 个 dylib
   .../Contents/MacOS/nemotube: Mach-O 64-bit executable arm64
   codesign --verify --deep --strict：valid
   体积： 69M  .../NemoTube.app
== 冒烟（12s，NEMO_MPV_VO=null）
   [yt] data_root=/Users/sean/Library/Application Support/top.wusi321.nemotube
   [mpv] kernel ready (1.0.0)
   [yt] kernel version=1.0.0 contract=1.0 ops=10 events=8
   [mpv] ready (kernel:ready)
   [yt] probe ytdlp=true (/opt/homebrew/bin/yt-dlp 2026.08.19) mpv=true proxy=true (0ms)
   OK: mpv kernel ready（打包产物可用）
OK: .../NemoTube.app          EXIT=0
```

dmg 尝试之后又复验了一遍**留在磁盘上的那份 `.app`**（dmg 失败不影响 app）：`Contents/Frameworks` 50 dylib、69M、`codesign --verify --deep --strict` = valid、冒烟 5 行齐全 → 当前 `target/release/bundle/macos/NemoTube.app` **状态正常可直接用**。

### 9.2 §4-#6「双击失明」已修复（贝洛奇的 `log.rs` 生效）

`<data_root>/logs/app.log`（默认 `~/Library/Application Support/top.wusi321.nemotube/logs/app.log`）**冒烟后生成**，每行带 UTC 时间戳：

```
2026-12-22T06:53:21.937Z [yt] data_root=/Users/sean/Library/Application Support/top.wusi321.nemotube
2026-12-22T06:53:22.012Z [mpv] kernel ready (1.0.0)
2026-12-22T06:53:22.012Z [yt] kernel version=1.0.0 contract=1.0 ops=10 events=8
2026-12-22T06:53:22.013Z [mpv] ready (kernel:ready)
2026-12-22T06:53:22.692Z [yt] probe ytdlp=true (/opt/homebrew/bin/yt-dlp 2026.08.19) mpv=true proxy=true (0ms)
```

**关键：`open -n -a NemoTube.app`（= Finder 双击那条 LaunchServices 路径）也写盘** —— 实测跑一次后 `app.log` 行数 5 → 10、新增 5 行齐全（含 `[mpv] kernel ready` 与 `[yt] probe … mpv=true`）。
→ **§4-#6 由 ❌ 改为 ✅（落盘部分）**；`stderr` 仍照旧输出（`logline!` 双写）。剩余未做的只有「指标 / 告警」这类，本地桌面 app 没有也无妨。
→ 记分卡「可观测」一维由此从 Bronze 偏下 → 可记 **Bronze 上沿**（Silver 仍差 SLI/SLO 之类，桌面 app 不强求）。

### 9.3 dmg 目标：**沙箱限制未验，原因已定位到沙箱**（不是 Tauri/仓库配置）

两次尝试（普通 PATH / 清过 PATH 各一次）都停在 Tauri 自带 `bundle_dmg.sh` 的中间步骤：

```
Bundling NemoTube_0.1.0_aarch64.dmg (...)
 Running bundle_dmg.sh
failed to bundle project: error running bundle_dmg.sh: `... Searching for mounted interstitial disk image using /dev/disk5s...
grep: bad regex '/dev/disk5s': brackets ([ ]) not balanced        (×9，对应脚本里 for i in {1..9} 那层)
ERROR: unable to proceed with final disk image creation because the interstitial disk image was not found.`
```

**根因（实证，不是猜）**：脚本里那句 `hdiutil info | grep -E --color=never "${dev_name}"` 用的 `grep` 在本会话里被 WorkBuddy 沙箱的 shim 截走 ——
`type -p grep` 即使在 `env PATH=/usr/bin:/bin:/usr/sbin:/sbin` 下**仍解析到**
`.../sandbox-center-runtime-kit/shim/brokered-bin/grep`（harness 的 `BASH_ENV` 会把 shim 目录重新插到 PATH 前面），该 shim 对 `-E` 模式报「brackets not balanced」；
同一条管道在隔离测试里用 `/usr/bin/grep` 或 shim 之外的 shell 是正常的（`hdiutil info | grep -E --color=never "/dev/disk"` → rc=0，输出正常）。
→ **结论：dmg 失败是沙箱的 grep 垫片导致，`bundle_dmg.sh` 本身与环境无关；在干净终端（无 WorkBuddy shim）里应当能出 dmg，但我没能在本会话证实，仍记「未验」。**
→ 请在普通终端跑一次：`NEMO_BUNDLE_TARGETS=dmg bash scripts/bundle-app.sh`。
→ 收尾：失败尝试留下的 2 个挂载卷 `/Volumes/dmg.*` 已 `hdiutil detach` 卸掉，2 个 100 MB 的 `rw.*.dmg` 临时镜像已删（省 203 MB）。

### 9.4 /tmp 与清理

- 删掉我自建的 39 项：`nemo-app-before/after[2,3].log|.out`、`nemo-build-1..6.log`、`nemo-build-dmg.log`、`nemo-build-final{,2,3}.log`、`nemo-corrupt.log`、`nemo-fresh.log`、`nemo-minpath.log`、`nemo-ent.plist`、`nemo-data-t1/`、`nemo-r10-{build,dmg,dmg2,final}.log`、`final{1,2,3}.log|.out`、`run_a.log|.out`、`run1.out`、`run2.out`、`tauri-app.rs`、`tauri.conf.json.bak`。
- **没动**别人/早期阶段的 `/tmp/nemo-*`（`nemo-2.1.3-app`、`nemo-213-new`、`nemo-a-run.log`、`nemo-b*`、`nemo-ci-*.txt`、`nemo-commit-map.txt`、`nemo-origin-before-rewrite.bundle`、`nemo-runweb*`、`nemo-rewrite`、截图等 46 项，均 12-18~12-21 的旧物）与 `/tmp/nt-*`。

### 9.5 复验后仍成立的 ❌（未因本轮修复而改变）

| 项 | 状态 | 备注 |
|---|---|---|
| 代码签名 / 公证 | ❌ 仍 ad-hoc、`spctl` rejected | 发 alpha 的硬门槛，未动 |
| 首次启动 Gatekeeper（他人机器） | ❌ | 同上 |
| update 机制 | ❌ 无 | 未动 |
| 数据自动备份 | ❌ 无（`logs/` 有了，备份还没有） | 建议仍在 M1.5 |
| yt-dlp 外部依赖 / arm64 only / 交付说明书六节 | ❌ | 未动 |
| GPL 许可义务（§6-R1） | ❌ 未决 | `.app` 里仍无 GPL 原文 / THIRD-PARTY / NOTICE；等 lead 拍 |
| 一次真点播人手联调（§6-R6） | ❌ 未做 | 需代理 + 人手点 |
