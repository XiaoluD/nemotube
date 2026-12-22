# NemoTube · Sidecar 进程契约（SIDECAR.md）

| 项 | 内容 |
|---|---|
| 版本 | **v1 · 2026-12-22**（随 `IPC.md` v1.1 / `DECISIONS.md` D-19 落字） |
| 地位 | 宿主（Tauri Rust 进程）↔ sidecar 进程的**唯一进程契约**；sidecar 内部怎么调 InnerTube / SABR 不在本文范围 |
| 制品 | `nemotube-sidecar`（Go 单文件二进制，`Contents/MacOS/nemotube-sidecar`，Tauri `externalBin` 打包；目标体积 10–20 MB） |
| 为什么有它 | D-19 全套：TV OAuth device flow + InnerTube 读写 + SABR 直连 + 评论，全部由 sidecar 承担；**Rust 进程不直连 YouTube**，`KERNEL-CONTRACT` 不改 |

---

## 1. 角色与边界

```
Tauri 主进程 (Rust)                       nemotube-sidecar (Go)
 ├─ 启动：spawn + stdin 首行配置 ─────────▶ 读配置 → 起 HTTP 127.0.0.1:<port> → stdout 首行 {"port":…}
 ├─ 健康：GET /healthz（免鉴权）◀──────────▶ {"ok":true,"version":"…"}
 ├─ 业务调用：Bearer auth ────────────────▶ /resolve /auth/* /account/* /comments*
 ├─ 播放：mpv loadfile http://127.0.0.1:<port>/s/<token>/stream.m3u8
 └─ 退出：POST /shutdown 或关 stdin ───────▶ 进程退出（≤500ms）
```

- sidecar **不写任何落盘 JSON**（`settings.json` / `library.json` / `history.json` / `favorites.json` 的唯一写者是 Rust，公约 §3.3）；`--data-dir` 下只允许存在 `sidecar/cache/`（HTTP 缓存 / 临时分片，可随时删）。
- sidecar **不读 Keychain**；token 只由 Rust 经 stdin 首行内存传入（§2）。
- sidecar 不做重试风暴：对 YouTube 的单次请求失败即回错误码（重试由域层按 IPC 错误码决定）。

---

## 2. 启动与配置（stdin 首行）

```
nemotube-sidecar --port 0 --data-dir "/Users/<u>/Library/Application Support/top.wusi321.nemotube"
```

stdin **首行**一个 JSON（≤4KB，一次读完，之后 stdin 只用于「EOF = 退出」信号）：

```json
{
  "auth": "3f9c…（32 字节随机 hex，宿主生成）",
  "proxy": "http://127.0.0.1:7890",
  "max_height": 1080,
  "tokens": { "access_token": "…", "refresh_token": "…", "expires_at": 1734590000 }
}
```

| 字段 | 必填 | 说明 |
|---|---|---|
| `auth` | 是 | 本机回环 Bearer token；宿主每次启动重新生成；空 / 缺 → sidecar 退出码 2 |
| `proxy` | 否 | 空串 = 直连；非空 `http://` / `https://` / `socks5://`；sidecar 所有出网走它（含 `/s/<token>/*` 的上游拉流）；**不探测系统代理**（NG5） |
| `max_height` | 否 | `direct` 引擎选流上限（`0` = 最佳）；默认 1080 |
| `tokens` | 否 | 登录态（`DATA-MODEL.md` Keychain 值原样）；缺 / `null` = 匿名 |

**就绪握手**：stdout **只输出一行** `{"port":57737,"version":"0.1.0","contract":"1"}`，随即 flush（此后 stdout 不再写任何东西；日志一律 stderr）。宿主读这行超时 **5s** → 判 sidecar 不可用。

**热更新**（免重启）：`POST /session`（`{tokens}`，登 / 退 / refresh 后推）· `POST /config`（`{proxy?,max_height?}`，`yt_settings_set` 后推）。

**退出**：① `POST /shutdown` → 200 `{"ok":true}` 后 ≤500ms 退出；② stdin EOF（宿主关管道 / 宿主崩溃）→ ≤500ms 退出；③ sidecar 自身收到 SIGTERM → 同 ②。

---

## 3. 监听与鉴权

| 项 | 规则 |
|---|---|
| 绑定 | **仅 `127.0.0.1`**，`--port 0` 由内核分配端口；禁止 `0.0.0.0` / 局域网地址 |
| 免鉴权 | `GET /healthz` → `{"ok":true,"version":"0.1.0"}` |
| 鉴权 | 其余全部路由要求 `Authorization: Bearer <auth>`；缺 / 错 → `401 {"error":"unauthorized"}` |
| 免鉴权（流） | `GET /s/<token>/…` 用**路径里的流 token**（32 位 hex CSPRNG，一个 token 绑定一次 `/resolve` 的 vid，TTL 30 分钟），不要求 Bearer——因为 mpv 的请求不带自定义头；token 不对 → 404 |
| 日志 | 完整 `auth` 与流 token 都不进日志（流 token 只打前 6 位 `s/3f9c…`）；不打印任何 `googlevideo` 直链 query |

---

## 4. 路由表

> 所有响应 `Content-Type: application/json`（流路由除外）；错误体统一 `{"error":"<code>","detail":"…"}`，HTTP 状态码：400 入参 / 401 鉴权 / 403 被 YouTube 拒 / 404 / 409 状态冲突 / 502 上游失败 / 504 超时。

| 方法 · 路径 | 入参 | 出参 | 超时 | 说明 |
|---|---|---|---|---|
| `GET /healthz` | – | `{ok, version}` | – | 宿主启动轮询（每 100ms，≤3s）与失联探测 |
| `POST /resolve` | `{vid?: string, url?: string, engine: "direct"\|"ytdlp", start_at?: number}` | `{url: string, title?: string, duration?: number, expires_at?: number}` | 20s | `engine:"direct"` → 解 `n`、取 SABR 源、起 HLS 代理，回 `http://127.0.0.1:<port>/s/<token>/stream.m3u8`；`engine:"ytdlp"` → 回 `{"error":"not_supported"}`（ytdlp 路线不经 sidecar，保留此分支只为健康自检） |
| `GET /s/<token>/stream.m3u8` · `GET /s/<token>/seg?...` · 其他 `/s/<token>/*` | – | HLS（`application/vnd.apple.mpegurl` / 分片二进制） | – | 由 sidecar 向 googlevideo 拉流并转本地 HLS；`stream.m3u8` 首次访问才真正连上游（lazy，≤2s 内出主列表）；token 过期 → 404，mpv `end-file` → 域层 `NETWORK` |
| `POST /auth/device/start` | `{}` | `{device_code, user_code, verification_url, expires_in, interval}` | 10s | TV OAuth device flow（`TVHTML5`）；`device_code` 不透明串（sidecar 内存保存，不进 IPC 外泄面） |
| `POST /auth/device/poll` | `{device_code}` | `{state: "pending"\|"slow_down"\|"success"\|"expired"\|"failed", tokens?: {…}, account?: {account_id, name, avatar}}` | 10s | 一次调用一轮；`success` 时 `tokens` 只给宿主（写 Keychain），**不回给前端**；`failed` 时 `detail` 给一句原因 |
| `POST /session` | `{tokens: {…} \| null}` | `{ok: true}` | 5s | 热更新登录态；`null` = 清空回匿名 |
| `POST /config` | `{proxy?: string, max_height?: number}` | `{ok: true}` | 5s | 热更新出网 / 选流配置 |
| `POST /account/like` | `{vid, liked: boolean}` | `{liked: boolean}` | 10s | 写账号动作；未登录 → 409 `{"error":"auth_required"}`；401/403 → 502 `{"error":"auth_failed"}` |
| `POST /account/watch_later` | `{vid}` | `{added: true}` | 10s | 幂等 |
| `GET /account/subs?limit=50&cursor=` | – | `{items: [{channel_id, title, url, avatar}], next?: string}` | 10s | 订阅列表（InnerTube browse）；`url` 为 `https://www.youtube.com/channel/<id>` |
| `GET /comments?vid=&cursor=&sort=top\|new` | – | `{items: Comment[], cursor: string\|null, total?: string}` | 8s | 顶层评论 ≤20 / 页；`Comment` 见 `IPC.md` §2 H |
| `GET /comments/replies?vid=&cid=&cursor=` | – | `{items: Comment[], cursor: string\|null}` | 8s | 回复 ≤20 / 页 |
| `POST /shutdown` | `{}` | `{ok: true}` | – | 立即退出 |

---

## 5. 错误映射（sidecar → 域码，**唯一映射**）

| sidecar | 域码（`IPC.md` §4） | 说明 |
|---|---|---|
| HTTP 409 `auth_required` | `AUTH_REQUIRED` | 未登录 |
| HTTP 403 / 502 `auth_failed` | `AUTH_FAILED` | refresh 撤销 / 账号接口 401·403 |
| HTTP 504 / 连接被拒 / 超时 | `NETWORK` | 含 `proxy` 不通（域层 `classify_stderr` 仍适用） |
| HTTP 404（流 token 过期） | `NETWORK` | mpv 侧会先 `load-failed`，同样归 `NETWORK` |
| HTTP 400 | `URL_INVALID` | `vid` 非 11 位 / 入参缺 |
| sidecar 进程不可用（healthz 失败 / 端口没起来） | `NETWORK`（detail `sidecar: down`） | 域层对 `direct` 引擎自动 fallback `ytdlp`（IPC §3.1） |

---

## 6. 生命周期（宿主 `sidecar.rs`）

| 事件 | 动作 |
|---|---|
| 启动 | spawn → 写 stdin 首行（`auth` 新生成）→ 读 stdout 首行 ≤5s → `healthz` 确认 → 标 `ready`；失败标 `down` 并记日志 `[sidecar] start failed: …` |
| 失联 | 业务请求连接失败或 `healthz` 连续 3 次超时 → 标 `down`；`direct` 引擎自动 fallback（IPC §3.1） |
| 崩溃重拉 | 退出码非 0 → 重新 spawn，**≤3 次 / 5 分钟**；超限后本次会话不再拉起（直到用户重启 app / 手动重试） |
| 退出 | app `RunEvent::Exit` → `POST /shutdown` → 等 ≤1s → 未退则 kill；子进程 `kill_on_drop` 兜底 |
| 首次启动 | `yt_probe` 出参**不新增字段**（v1.1 不改它）；设置页「引擎」行显示 `engine` + sidecar `ready/down`（读宿主内存里的 sidecar 状态，不新开 IPC 命令） |

---

## 7. 版本与兼容

| 项 | 规则 |
|---|---|
| 版本自述 | stdout 首行 `version` + `contract:"1"`；`GET /healthz` 同 |
| 路由变更 | 加路由 = MINOR（宿主忽略即可）；改已有路由字段 / 语义 = MAJOR，须同步 `IPC.md` 版本 +1 |
| 与 IPC 的关系 | sidecar 路由是 IPC 命令的**下位实现**：`yt_auth_*` / `yt_account_*` / `yt_comments_*` 一一映射，**前端永远看不到 sidecar**（只有 Rust 调它） |
| 打包 | Phase A 从 `sidecar/`（Go module）`go build -trimpath -ldflags "-s -w" -o src-tauri/binaries/nemotube-sidecar-<triple>`；Tauri `bundle.externalBin` 声明 |

---

## 8. 变更记录

| 版本 | 日期 | 变更 |
|---|---|---|
| v1 | 2026-12-22 | 首版（D-19）：stdin 首行配置 / 127.0.0.1 + Bearer / 13 条路由 / 错误映射 / 生命周期 / 版本规则 |
