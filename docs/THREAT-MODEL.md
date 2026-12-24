# 威胁模型与不保证清单（THREAT-MODEL）

> 写法参照 `anthropics/rattle` 的 `THREAT_MODEL.md` / `CLAIM.md`：一份文件回答三个问题——
> **我们信任什么？假定了什么？明确不保证什么？**
> 目的不是背书「很安全」，而是让审计者（和未来的自己）一眼看到边界与已登记洞。
> **改到信任边界**（新增外部进程 / 网络出站 / 凭据落盘 / 新的 `unsafe`）→ 回来更新本文件。

## 1. 信任边界

| 组件 | 来源 / 进入方式 | 信任级别 | 隐含假设 | 破了会怎样 |
|---|---|---|---|---|
| libmpv（约 50 个 dylib） | 从小丑鱼.app 同步到 `target/Frameworks`，`dlopen`（`crates/nemo-kernel/src/ffi.rs` 按候选路径探测） | **完全信任**（原生代码跑在本进程内） | 上游构建未被篡改；版本行为与契约假定一致 | 任意代码执行（同进程） |
| yt-dlp 子进程 | `domain/ytdlp.rs`：`Command` 数组传参、`--` 分隔 URL、绝不拼 shell；并发 ≤3（信号量） | **半信任**：输出只当不可信文本解析 | PATH 上的 yt-dlp 是本机可信安装；`classify_stderr` 只读文本 | 影响分类/播放失败，不执行其输出 |
| 远端服务（YouTube / googlevideo / B站 / 抖音） | 域层经 `/usr/bin/curl`（`ytapi::curl_json` 等）；`direct` 引擎走 InnerTube + EDL | **不可信**：响应 JSON / 流都按不可信输入解析 | 系统 curl 的 TLS 校验、用户配置的代理 | 解析崩 / 播放失败 / 风控；协议漂移 = 功能失效（不是安全边界） |
| 代理 / 网络路径 | 用户配置（设置 · 代理） | 不可信中间人 | 走 curl TLS，未做证书 pinning | 元数据可见；不改 TLS 校验 |
| Tauri 2 壳 + WKWebView 前端 | 本仓 `src-tauri/` + `web/` 打进 .app | 本地受信代码 | React 默认转义，不渲染不可信 HTML | 前端 XSS ⇒ IPC 全权（全部 `yt_*` 命令） |
| 本机状态文件 | `~/Library/Application Support/top.wusi321.nemotube/`：JSON 原子写、损坏挪 `.corrupt`、日志 5MB 轮转 | **半信任**（同机进程可改） | 同权限用户态进程互信（无沙箱隔离） | 损坏 → 挪走重建；恶意改 → 伪造库/历史（非凭据） |
| B站 / 抖音 Cookie 文件 | `bili-cookies.json` / `douyin-cookies.json`，权限 `0600`（`domain/plat_auth.rs`） | 敏感、**未加密** | 只靠 0600 + 本机账户安全 | 同机同用户进程可读 → 会话泄露 |
| YouTube OAuth 凭据 | macOS Keychain（`security` CLI，密文经 stdin、不进 argv；`domain/keychain.rs`） | 信任系统 Keychain | 钥匙串未被攻破 | 同机可冒充账号 |
| 日志 | `logs/app.log`：脱敏口径与 `error::sanitize_detail` 一致（Cookie / Authorization 整行丢、URL `?` 后替换 `?…`） | 会落盘、可能被贴给他人 | 脱敏形态未穷举 | 凭据 / URL 进日志 |
| 媒体文件（远端返回） | 交给 libmpv 解析 | 不可信 | 解码器攻击面在 libmpv / 系统框架，不在本仓 | 解码器 0day ⇒ 本进程被攻破 |

## 2. 本仓「已验证」的只有这些（别外推）

- ✅ **契约形状**：G3 四方比对（`kernel-contract.json` ↔ `contract.rs` ↔ 调用点 ↔ `bridge.rs`）+ IPC 闸门（`docs/IPC.md` ↔ `commands.rs` ↔ `lib.rs` ↔ `ipc.ts` ↔ 错误码/事件）
- ✅ **内核纯函数行为**：`crates/nemo-kernel/tests/invariants.rs`（`MediaSpec::validate` oracle 对拍 2000 例、值长上限边界、白名单封闭与大小写敏感、proxy 配对充要、`set_option` oracle、`tail_chars` UTF-8 安全、`collect_detail` 限额/不泄密、`LogRing` 容量）
- ✅ **Rust 内存安全**（`unsafe` 仅限渲染 / FFI 模块，见 K4）
- ❌ 其余一切：上屏链路、并发时序、真网协议、前端交互——靠点状单测 + 真机冒烟 + 手检，**不是证明**

## 3. 明确不保证（out of scope）

1. **FFI / unsafe 正确性**：手写 `objc_msgSend`、CGL/IOSurface、CALayer 池与线程纪律（`render/{gl,view}.rs`）无形式化验证，只能真机手检 + 冒烟。理由与「形式化工具也覆盖不到这里」的评估见 2026-12-23 Rattle 评估结论（FFI 在证明边界外）。
2. **抗恶意媒体文件 / libmpv 0day**：解码在第三方二进制里。
3. **抗远端协议变更**：三平台签名算法（WBI / a_bogus / player 参数）随上游变更即失效。
4. **侧信道 / 时序 / 常时性**：没做，也没有威胁模型支撑。
5. **更新供应链**：当前无自更新器；`.app` 的签名 / 公证按发版流程，不在本文件承诺。
6. **多用户 / 沙箱**：假设单用户桌面、同用户进程互信。
7. **许可合规**（GPL，发 alpha 前必须定）：不是技术保证，见 `README.md`。

## 4. 已知洞 / 已知未覆盖（登记在案）

| # | 缺口 | 现状 | 触发 / 后果 |
|---|---|---|---|
| K1 | 闸门只查形状，不查行为 | 纯函数行为由 `tests/invariants.rs` 部分补；上屏 / 并发 / 真网无覆盖 | 语义漂移时闸门不一定报 |
| K2 | `detail` 脱敏假设「ring 行本身不含换行」 | `collect_detail` 整行过滤 + URL `?` 截断，不在函数内二次清洗行内 `\n` | 回调若传含换行的单行 → 输出多行（目前按行切分） |
| K3 | Cookie 文件明文 0600 | 未加密、非 Keychain | 同机同用户可读 |
| K4 | `unsafe` 区块未穷举审计 | 限于 `render/`、`ffi.rs`、`mpv.rs` 的 FFI 调用 | 靠手检 + 冒烟防回归 |
| K5 | 真机行为不可 CI | 透明洞 / 上屏 / 首帧靠 `NEMO_BUNDLE_SMOKE=1` + 手检 | 回归只能人工发现 |
| K6 | `#[ignore]` 真网测试 | 需网络 / 登录态，`-- --ignored` 才跑 | 发版前手动补跑（`README.md`） |

> 新增信任边界组件、或修掉上表任一条 → 改本表一行 + §1 对应行；本文件是活文档，不是一次性交付。
