# NemoTube · 直连引擎模块契约（ENGINE.md）

| 项 | 内容 |
|---|---|
| 版本 | **v2 · 2026-12-22**（D-21：Go sidecar 取消，改为进程内 Rust 模块；取代 SIDECAR.md v1，v1 见 git 历史 `341c0c8`） |
| 地位 | 宿主域层（`src-tauri`）↔ 直连引擎模块 `crates/nemo-yt` 的**唯一模块契约**；模块内部怎么调 InnerTube / SABR 不在本文范围 |
| 制品 | **无独立二进制**：`crates/nemo-yt` 编译进主 app，随 Tauri 二进制一起签名 / 公证 |
| 为什么有它 | D-19 全套：TV OAuth device flow + InnerTube 读写 + SABR 直连 + 评论只读，全部由进程内模块承担；**不改 `KERNEL-CONTRACT`**（direct 仍产出 `MediaSpec.url = http://127.0.0.1:<port>/s/<token>/stream.m3u8`） |
| 语言决定 | **Rust 重写，不保留 Go**（D-21；评估见 `DECISIONS.md` §11） |

---

> **实装状态（2026-12-22，v0.2）**：直连引擎落 `src-tauri/src/domain/engine.rs`（未新建 `crates/nemo-yt`、无 loopback HLS）：
> `watch` 页取 `visitorData` → InnerTube `player`（VISIONOS 客户端，匿名）→ `streamingData.adaptiveFormats`
> 挑 video(mp4/avc1 ≤ max_height) + audio(mp4/mp4a.40.2) → 拼 mpv **EDL**（`edl://…!delay_open…`）直接交 mpv
> （`ytdl=false` + `http-proxy`）；没有成对 adaptive 时回落 `hlsManifestUrl` / `formats` muxed。
> 契约 **r3** 因此允许 `MediaSpec.url` 为 `edl://`（`docs/ADR-002`）；运行时失败由 `player.rs` 自动 fallback ytdlp 保底。
> 账号/订阅/评论等 `nemo-yt` 能力仍走 `domain/ytapi.rs` / `domain/account.rs`（curl 子进程）。本文其余为完整形态目标。

---

## 1. 角色与边界

```
Tauri 主进程（Rust，单一进程）                       crates/nemo-yt（同进程，线程 / 任务）
 ├─ commands.rs（37 条 IPC）── 调用 ───────────────▶ Engine::{resolve, auth_*, account_*, comments_*}
 ├─ 域层 set_session() / set_config() ─────────────▶ 热更新 token / proxy / max_height
 ├─ libmpv loadfile http://127.0.0.1:<port>/s/<token>/stream.m3u8
 └─ 引擎内 loopback HLS 服务（tokio TcpListener）◀── mpv 拉 m3u8 / 分片（仅 127.0.0.1）
```

- 模块**不写任何落盘 JSON**（`settings.json` / `library.json` / `history.json` / `favorites.json` 的唯一写者是域层，公约 §3.3）；只允许写 `cache_dir`（JSON 缓存 / `base.js` / token 刷新暂存，可随时删）。
- 模块**不读 Keychain**；token 由域层从 Keychain 取出后经 `Engine::set_session()` 内存传入，模块内只在内存持有，**不落盘、不进日志、不进错误 detail**。
- 不做重试风暴：对 YouTube 的单次请求失败即回 `EngineError`（重试由域层按 IPC 错误码决定）。
- 不探测系统代理（NG5）：出网代理一律取 `EngineConfig.proxy`（来自 `settings.tube.proxy`）。
- **无子进程、无 stdin 握手、无 `healthz`、无 Bearer**——`Engine::new` 返回 `Ok` 即就绪；`Engine` 是 Tauri managed state 里的单例 `Arc<Engine>`。

---

## 2. 配置（Rust 侧入口）

```rust
pub struct EngineConfig {
    pub proxy: Option<String>,     // None/空 = 直连；http:// / https:// / socks5://
    pub max_height: u32,           // direct 选流上限，0 = 最佳；默认 1080
    pub cache_dir: PathBuf,        // data_root/engine-cache（可随时删）
}
pub struct Tokens { pub access_token: String, pub refresh_token: String, pub expires_at: i64 }

impl Engine {
    pub fn new(cfg: EngineConfig) -> Result<Self, EngineError>;       // 构造即就绪
    pub fn set_config(&self, proxy: Option<String>, max_height: u32); // 由 yt_settings_set("tube", …) 触发
    pub fn set_session(&self, tokens: Option<Tokens>);                // None = 清空回匿名（登 / 退 / refresh 后推）
}
```

| 规则 | 说明 |
|---|---|
| 默认值 | `proxy=None`、`max_height=1080`、匿名（`set_session(None)`） |
| 热更新 | `set_config` / `set_session` 立即对后续请求生效；进行中的请求不打断 |
| 失效自愈 | access 过期（`expires_at` 已过）→ 模块内用 refresh_token 刷一次（单飞，并发请求共用）；refresh 被撤销 → `AuthFailed`，域层收到 `AUTH_FAILED` 后清 Keychain + `settings.tube.account` 并 emit `yt-auth-changed{logged_in:false}` |

---

## 3. loopback HLS（唯一仍保留的本地 HTTP）

| 项 | 规则 |
|---|---|
| 监听 | 仅 `127.0.0.1`，端口由 OS 分配（`TcpListener::bind("127.0.0.1:0")`），**禁止 `0.0.0.0` / 局域网** |
| 协议 | 手写 HTTP/1.1（tokio `TcpListener`；只支持 `GET` / `HEAD` + `Range`）；**不引 web 框架** |
| 路径 | 只暴露 `/s/<token>/stream.m3u8`、`/s/<token>/seg?...` 与其他 `/s/<token>/*`；其余一律 404 |
| 流 token | 32 位 hex CSPRNG，**一个 token 绑定一次 `resolve` 的 `vid`**，TTL 30 分钟（过期 → 404，mpv 侧 `load-failed` → 域层归 `NETWORK`）；**不要求请求头**（mpv 不带自定义头） |
| 日志 | 完整流 token 只打前 6 位（`s/3f9c…`）；**不打印**任何 `googlevideo` 直链 query；不打印 access_token |
| 生命周期 | 引擎 `Drop` / app 退出时 listener 随之释放；再次 `resolve` 即旧流自然过期（无需显式 stop） |

---

## 4. 模块 API（旧 sidecar 路由的 Rust 对应）

> 返回类型省略 `Result<_, EngineError>`；`Comment` / `Source` / `SubChannel` 等结构体与 `docs/IPC.md` §2 的 JSON 形状一一对应（serde 序列化后即可回前端）。

| # | 旧 sidecar 路由（v1） | Rust 方法（v2） | 入参 → 出参 | 说明 |
|---|---|---|---|---|
| 1 | `GET /healthz` | —（取消） | — | 进程内无健康检查；`Engine::new` 成功即就绪 |
| 2 | `POST /resolve` | `resolve(&self, req: ResolveReq)` | `{vid?, url?, start_at?}` → `ResolvedStream{url, title?, duration?, expires_at?}` | 只做 `engine=direct`：`Watch` → 解 `n` → 建 SABR 源 → 起 HLS → 回 `http://127.0.0.1:<port>/s/<token>/stream.m3u8` |
| 3 | `GET /s/<token>/*` | 内部（loopback） | — | §3 规则；不暴露成对外方法 |
| 4 | `POST /auth/device/start` | `auth_device_start(&self)` | `()` → `DeviceLogin{device_code, user_code, verification_url, expires_in, interval}` | TV OAuth device flow（`TVHTML5`）；`device_code` 只回域层，不进日志、**不进 IPC**（`IPC.md` #29 出参只有 4 字段：域层把 `device_code` 存进内存 pending flow，见 `docs/ADR-001-C`） |
| 5 | `POST /auth/device/poll` | `auth_device_poll(&self, device_code)` | → `DevicePoll{state, tokens?, account?}` | `state ∈ pending\|slow_down\|success\|expired\|failed`；`success` 时 token 存内存并回给域层写 Keychain；入参 `device_code` 由域层从 pending flow 取出（`IPC.md` #30 的入参值 = #29 的 `user_code`，域层拿它查 pending flow） |
| 6 | `POST /session` | `set_session(&self, tokens)` | `Option<Tokens>` → `()` | 热更新登录态 |
| 7 | `POST /config` | `set_config(&self, proxy, max_height)` | → `()` | 热更新出网 / 选流 |
| 8 | `POST /account/like` | `account_like(&self, vid, liked)` | → `liked: bool` | 写账号动作；未登录 → `AuthRequired`；401/403 → `AuthFailed` |
| 9 | `POST /account/watch_later` | `account_watch_later(&self, vid)` | → `()` | 幂等（已在列表也成功） |
| 10 | `GET /account/subs` | `account_subs(&self, limit, cursor)` | → `SubsPage{items, next?}` | InnerTube browse 分页 |
| 11 | （v1 未列，域层内部用） | `account_feed(&self, feed: WatchLater\|Liked\|History, cursor?)` | → `FeedPage{items, next?}` | 稍后看当源 / 历史可选同步用；一律走账号态，不读本机 profile |
| 12 | `GET /comments` | `comments_list(&self, vid, cursor, sort)` | → `CommentPage{items, cursor, total?}` | ≤20 条/页；`replies_preview ≤3` |
| 13 | `GET /comments/replies` | `comments_replies(&self, vid, cid, cursor)` | → `CommentPage{items, cursor}` | ≤20 条/页 |
| 14 | `POST /shutdown` | —（取消） | — | 随进程退出 |
| 15 | （v1 未列，可选） | `search(&self, query, cursor?)` | → `SearchPage{items, next?}` | 仅作 `yt_search` 的兜底；默认仍走 yt-dlp |

**映射原则**：前端永远看不到引擎模块（只有 `src-tauri` 的 commands 调它）；IPC 命令 #28–#37 与上表的映射在 `src-tauri/src/commands.rs` 里一一落字，本文只定「模块提供什么」。

---

## 5. 错误映射（`EngineError` → 域码，唯一映射）

| `EngineError` | 域码（`IPC.md` §4） | 触发条件 |
|---|---|---|
| `AuthRequired` | `AUTH_REQUIRED` | 未登录调账号 / 评论接口 |
| `AuthFailed` | `AUTH_FAILED` | refresh 被撤销 / 账号接口 401·403 |
| `Network(detail)` | `NETWORK` | 连接失败 / 超时 / 上游 5xx / 流 token 过期 |
| `Invalid(detail)` | `URL_INVALID` | `vid` 非 11 位 / 入参缺 / 未知 url |
| `Upstream(detail)` | `NETWORK` | YouTube 非 2xx 且非鉴权类（含 sorry wall）；detail 截 ≤300 字、脱敏 |
| `NoStream` | `NETWORK` | `Watch` 无可用格式 / SABR 建流失败（域层按 `IPC.md` §3.1 fallback ytdlp） |
| `Internal(detail)` | `YTDLP_FAIL_UNKNOWN` | 引擎内部不可归类错误（serde / JS 引擎初始化失败等） |

**detail 规则**（同 `KERNEL-CONTRACT` §6.1）：≤300 字符、脱敏（Cookie / Authorization / `googlevideo` query 去掉）、换行换 `⏎`；不得出现 token。

---

## 6. 超时（硬约束）

| 调用 | 超时 | 超时后 |
|---|---|---|
| `resolve`（direct 起播） | **20s** | `Network` → 域层 fallback ytdlp 一次（IPC §3.1） |
| `auth_device_start` / `auth_device_poll` | **10s** | `Network` |
| `account_like` / `account_watch_later` / `account_subs` / `account_feed` | **10s** | `Network` / `AuthFailed` 按 §5 |
| `comments_list` / `comments_replies` | **8s** | `Network`（抽屉内联失败，**不发 `yt-error`**，旁路） |
| `search` | **8s** | `Network` |

---

## 7. 依赖预算（最小化，D-21 硬约束）

| 依赖 | 用途 | 状态 |
|---|---|---|
| `tokio` | 异步运行时（rt / net / time / sync / io-util） | Tauri 2 已带，**不新增** |
| `serde` + `serde_json` | 结构体 / JSON | `nemo-kernel` 已有，**不新增** |
| `reqwest`（`default-tls` + `json` + `gzip` + `http2` + `socks`） | HTTPS 出网；系统 TLS = macOS Security.framework，**不引 OpenSSL / ring** | 新增 1 个（Tauri 生态同款） |
| `rquickjs`（QuickJS 绑定） | 跑 `base.js` 解 `n`（全项目只此一处） | 新增 1 个；M3.5 第一个任务验证，不通过退 `boa_engine` 或该链路降级 ytdlp |
| `security` CLI（`std::process::Command`，`security -i` 经 stdin 传值） | Keychain 读写（域层用；token 不进 argv） | **不引 `keyring`** |
| 本地 HLS 服务 | 手写 HTTP/1.1（tokio `TcpListener`） | **不引 `axum` / `hyper` / `tiny_http`** |
| 日志 | `log` / `tracing` 由 Tauri 侧提供 | 不新增 |

**明确不引入**：任何 Go 工具链 / Go 模块（`moejs` / `purego` / `mygo` / Go 版 brotli）、`keyring`、web 框架、数据库、`openssl` / `ring`。

---

## 8. 移植对照（MyDouyin Go → `crates/nemo-yt`，只作参照，不进仓库）

| Go 源（`margbug01/MyDouyin` @`0571090`，Apache-2.0） | 非测试行数 | Rust 目标 | 说明 |
|---|---|---|---|
| `internal/yt/oauth.go` `auth.go` `accounts.go` | 770 | `src/auth.rs` | device flow + token 刷新 + 账号读写 |
| `internal/yt/client.go` `parse.go` `types.go` `search_filter.go` `playlists.go` | ~3,900 | `src/innertube.rs` `src/parse.rs` `src/types.rs` | InnerTube 客户端 / 解析 / 类型 |
| `internal/yt/client.go`（`Comments`）、`parse.go` 相关段 | ~250 | `src/comments.rs` | 顶层评论 + 回复 |
| `internal/core/mode_youtube_sign.go`（仅 `solveN` 部分） | ~120 | `src/sign.rs` | `rquickjs` 跑 `base.js`；BotGuard / poToken 今日不需要，留 trait hook |
| `internal/media/sabr.go` `sabr_wire.go` `sabr_download.go` `hls_split.go` | 3,428 | `src/sabr/` `src/hls.rs` | UMP / SABR 请求 / 分片 / HLS 播放列表切分 |
| `internal/media/loopback_proxy.go` 的 loopback 部分 | ~61 | `src/hls.rs` | 改写为 tokio 任务（§3） |
| **合计** | **≈ 8,500（不含测试）** | **≈ 9,000 行 Rust（预估）** | 不移植：live / translate / channel_tabs / hidden / 抖音 / tiktok / AVFoundation / 桌面 UI |

**验收 oracle**：MyDouyin 的 89 个 `internal/yt` 测试 + 60 个 SABR / 代理测试作为行为对照（**不拷进仓库**，只按同名清单在 Rust 侧重写对应用例）。Go 代码不 vendor、不上传、不进 CI；若某段算法为逐行等价移植，在对应文件头注明来源与 Apache-2.0（见仓库根 `NOTICE`）。

---

## 9. 版本与兼容

| 项 | 规则 |
|---|---|
| 版本 | 模块无独立版本号，随 app 发布；语义变更须同步 `docs/IPC.md` 版本 +1 |
| 与 IPC 的关系 | 模块是 IPC 命令的**下位实现**：`yt_auth_*` / `yt_account_*` / `yt_comments_*` / `yt_play(direct)` 一一映射；前端永远看不到模块 |
| 打包 | 无 externalBin、无 sidecar 配置；`cargo build --release` 即包含；`crates/nemo-yt` 仅作 workspace member |
| 与 Go 的关系 | **无**：CI 不装 Go；仓库不含 `.go`；`internal/yt` 只在开发期作参考（需要时按 commit `0571090` 重新克隆） |

---

## 10. 变更记录

| 版本 | 日期 | 变更 |
|---|---|---|
| v1 | 2026-12-22 | 首版（D-19）：Go sidecar 进程契约（stdin 配置 / 127.0.0.1 + Bearer / 13 路由 / 生命周期）。**已被 v2 取代** |
| **v2** | 2026-12-22 | **D-21**：Go sidecar 取消 → 进程内 Rust 模块 `crates/nemo-yt`；去掉 stdin 握手 / 端口协商 / Bearer / healthz / 崩溃重拉；保留并强化 loopback HLS 规则；API 由 13 路由变为 12 个 Rust 方法；新增 §7 依赖预算、§8 移植对照 |
