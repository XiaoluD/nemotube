# NemoTube · IPC 清单（唯一真值）

| 项 | 内容 |
|---|---|
| 版本 | **v1.8 · 2026-12-23**（v1.0 冻结；v1.1 追加账号域 + 评论；v1.2 = D-21 口径变更；v1.3 = 内嵌画面几何；v1.4 = 内容发现域 I；v1.5 = 登录态内容流；v1.6 = 域 J 账号媒体库 / 订阅管理 / 推荐屏蔽；**v1.7 = 域 K 哔哩哔哩 / 抖音**：+10 命令（#52–#61）+ vid 前缀 `bili:` / `dy:` 贯通播放 / 详情 / 评论 / 历史收藏；**v1.8 = 域 L B 站 / 抖音账号**：+20 命令（#62–#81）：扫码 / 内置登录窗 / Cookie 登录 + 关注 · 收藏 · 稍后看 · 历史；**v1.9 = 域 M 喜欢 / 抖音投稿 / 稍后看清空 / 下载**：+5 命令（#82–#86）） |
| 地位 | 命令名 / 入参 / 出参 / 事件 / 错误码的**唯一清单**。开发公约 §3.2 指向本文；plan §3.8、设计报告 v2 §8.3、P01 §05 与本文冲突的，**以本文为准** |
| 来源 | plan §3.8 + 报告 v2 §8.3 + P01 定稿 v0.2（22 控件）+ 2026-12-22 拍板（见 `DECISIONS.md` D-01…D-17）；v1.1 追加 = D-19（账号域 + 双引擎 + 评论，`DECISIONS.md` §8） |
| 适用范围 | Phase A（bundle `top.wusi321.nemotube`）；Phase C 并入 Nemo 时**命令名不变**，只并入同一 builder |
| 维护 | owner：Sean。加/改命令 = 改本文 + `web/src/core/ipc.ts` + `src-tauri/src/commands.rs` + `tools/test/ipc-contract.test.js`，四处缺一不可 |

**规模：86 条命令（全 `yt_` 前缀）· 7 个域事件（`yt-` 前缀）· 12 条错误码。** 内核桥事件 `kernel:*` 只在 Rust 内部消费，前端永远不订阅（见 `KERNEL-CONTRACT.md`）。

| 域 | 命令数 | 版本 |
|---|---|---|
| A 探活与设置 | 4 | v1.0 |
| B URL 与播放 | 7 | v1.0 |
| C 订阅库 | 5 | v1.0 |
| D 搜索 / 字幕 / 摘要 | 3 | v1.0 |
| E 历史与收藏 | 6 | v1.0 |
| F 增强层与图标 | 2 | v1.0 |
| **G 账号（TV OAuth · 标准档）** | **8** | **v1.1** |
| **H 评论（只读）** | **2** | **v1.1** |
| **I 内容发现（直连 InnerTube）** | **7** | **v1.4** |
| **J 账号媒体库 / 订阅管理 / 推荐屏蔽** | **5** | **v1.6** |
| **K 哔哩哔哩 / 抖音** | **10** | **v1.7** |
| **L B 站 / 抖音账号** | **20** | **v1.8** |
| **M 喜欢 / 抖音投稿 / 稍后看清空 / 下载** | **5** | **v1.9** |

---

## 1. 通用约定

| 项 | 约定 |
|---|---|
| 命令命名 | `yt_` + snake_case 动词短语 |
| 事件命名 | `yt-` + kebab-case（内核桥是 `kernel:` 前缀，两套不混） |
| 入参 | JSON 对象；字段 snake_case；可选项在表里写 `?` |
| 返回 | `Result<T> = { ok: true, value: T } \| { ok: false, error: AppError }`，**不 throw** |
| `AppError` | `{ code: ErrorCode; detail?: string }` —— 对公约 §3.2 的**收窄**：`message` / `hint` 不再由 Rust 填，中文文案一律由 `core/errors.ts` 按 `code` 生成（§4 表即唯一文案源） |
| 错误码 | 12 条封闭集合（§4）；未知/未归类一律 `YTDLP_FAIL_UNKNOWN` |
| 时间与单位 | 时间戳 UTC 秒整数；时长秒（`f64` 仅播放位置）；音量 0–100 |
| URL 校验 | YouTube 输入白名单 5 域：`youtube.com` / `www.youtube.com` / `m.youtube.com` / `youtu.be` / `music.youtube.com`；`googlevideo.com` 只作载流地址，**不作输入**。v1.7 增：B 站 `bilibili.com`（`/video/BV…`）、抖音 `douyin.com` / `iesdouyin.com`（`/video/<id>`、`modal_id=`）；短链（`b23.tv` / `v.douyin.com`）与 B 站 `av` 号由 `yt_resolve_link` 触网解析（域名白名单内跟随重定向） |
| 路径 | 一切落盘路径走 `safe_join(data_root, …)`；不把用户路径拼进日志之外任何地方 |
| 子进程 | 参数一律 `--` 分隔、数组传参不拼 shell；yt-dlp 永不在主线程；并发 ≤3（线程池 N=4） |
| 日志锚点 | `[yt] probe …` / `[mpv] loadfile <host>?…` / `[mpv] 首帧 1920x1080 loadfile 后 <ms>ms` / `[yt] err code=<CODE> stderr_tail="…"`（≤300 字） |
| 超时 | 见 §7；超时一律回对应错误码，不挂死 |

---

## 2. 命令全表（86）

> 「控件」列 = P01 定稿 §05 的编号（`#n`）；「—」= 设置页 / 壳层 / 菜单触发。

### A · 探活与设置（4）

| # | 命令 | 入参 | 出参 | 控件 | 备注 |
|---|---|---|---|---|---|
| 1 | `yt_probe` | `{}` | `{ ytdlp:{ok,path,version}, mpv:{ok}, kernel:{version,contract}, proxy:{ok,ms} }` | #3 #10 #11 | 设置页打开 / 启动时调用；代理 preflight ≤1s，结果缓存 60s；**4 项出参**（含 kernel、proxy） |
| 2 | `yt_kernel_info` | `{}` | `{ version, contract, ops: 10, events: 8 }` | — | 只读；设置页「引擎」行与日志首行打它；排障先看它 |
| 3 | `yt_settings_get` | `{}` | `{ schema_version, shell:{…}, tube:{…} }` | 启动水合 | Phase A 没有 `live` 段（Phase C 才出现）；未知键原样返回 |
| 4 | `yt_settings_set` | `{ section: "shell" \| "tube", patch: object }` | `{ section: object, rejected: string[] }` | #3 #14 #21 + 设置页全字段 | `patch` **浅合并**一层；未知 / 非法字段**不写**，键名列进 `rejected`（不报错、不崩溃、日志 `[settings] reject <key>`）；写盘后若改了 `proxy` / `ytdlp_path` → 自动复测并 emit `yt-probe-changed`。`section` 仅 `shell` / `tube`（`live` 在 Phase A 回 `rejected:["live"]`） |

**`shell` 段字段（壳层所有，由 `yt_settings_set("shell", …)` 写）**：`skin`（`default|graphite|paper|celadon|indigo`）· `theme`（`light|dark|system`）· `layout`（`classic|focus|cinema`；旧档 `"native"` 读时归一为 `classic`，新写入不再接受）· `app_icon`（`pipe-n|fast-forward|collide|bookmark`）。

**`tube` 段字段**：见 `DATA-MODEL.md` §2（`settings.json`）。

### B · URL 与播放（7）

| # | 命令 | 入参 | 出参 | 控件 | 备注 |
|---|---|---|---|---|---|
| 5 | `yt_parse_url` | `{ text: string }` | `{ kind: "video"\|"shorts"\|"live"\|"channel"\|"playlist"\|"unknown", id: string\|null, url: string\|null }` | #12 #13 | 纯本地正则，**不触网**；`unknown` 是正常返回，不是错误 |
| 6 | `yt_play` | `{ vid?: string, url?: string }` **二选一必填** | `{ started: true }` | #13 #15 | `vid` = 列表已有 11 位 ID，内部拼 `watch?v=` 不再 parse；`url` = 剪贴板/输入框来，先走 `url.rs` 规范化；**两者都缺或都给 → `URL_INVALID`**。主链路见 §3 |
| 7 | `yt_play_from_clipboard` | `{}` | `{ started: true }` | 菜单 `tube.paste-and-play`（⌘⇧V） | 读剪贴板 → `parse_url` → 命中才播；未命中回 `URL_INVALID`（前端 toast「剪贴板里没有可播放的链接」，不弹 ErrorPanel） |
| 8 | `yt_stop` | `{}` | `{}` | #17 / 切行前 | `kernel.stop()` + 历史最终写 + `yt-play-state{phase:"stopped"}` |
| 9 | `yt_set_paused` | `{ paused: boolean }` | `{}` | #17 | 当前无 active load → `ok`（no-op，不报错） |
| 10 | `yt_seek` | `{ pos: number }`（秒） | `{ applied: boolean }` | #17 跳过片头 / #18 拖动松手 | clamp 到 `[0, duration]`；无 active load → `applied:false`；拖动过程只改前端本地 pos（乐观），松手才发 |
| 11 | `yt_set_volume` | `{ volume: number }`（0–100） | `{}` | #19 | 写 `tube.volume`（松手时写一次，不随拖动写盘） |

### C · 订阅库（5）

| # | 命令 | 入参 | 出参 | 控件 | 备注 |
|---|---|---|---|---|---|
| 12 | `yt_add_source` | `{ url: string }` | `{ source: Source, added: number }` | #4 | `kind` 判：`@handle` / `channel/UC…` / `playlist?list=` / `watch?v=`；非频道/列表 → `URL_INVALID`；单源条目截断 ≤200；硬超时 60s → `NETWORK`，失败自动重试 1 次（间隔 1.5s，并发下 YouTube 偶发 400）；失败不动旧库；成功 emit `yt-source-updated` |
| 13 | `yt_refresh_source` | `{ id: string }` | `{ source: Source, new_count: number }` | #8 右键 / #20 | 单源硬超时 60s、失败自动重试 1 次（间隔 1.5s）；失败回码（`YTDLP_FAIL_*` / `NETWORK`）**旧数据保留**；成功 emit `yt-source-updated`；并发由前端聚合 ≤3（`#20` 只刷 `last_refresh` > 30min 的源） |
| 14 | `yt_remove_source` | `{ id: string }` | `{}` | #8 右键 | 删源 + 该源 videos 条目；`history.json` / `favorites.json` 里的 vid **保留** |
| 15 | `yt_rename_source` | `{ id: string, name: string }` | `{ source: Source }` | #8 右键 | `name` trim 后 ≤80 字符；空串 → `URL_INVALID`（前端已禁空提交） |
| 16 | `yt_list_videos` | `{ view: "inbox"\|"channel"\|"playlist"\|"all", src?: string, query?: string, filter?: "all"\|"unread", offset?: number=0, limit?: number=50（≤200） }` | `{ total: number, items: Video[] }` | #5 #6 #8 #9 | **纯本地，0 网络**；`inbox` 按 `pub` desc；`playlist` 按 `index` asc；`query` 为本地标题/频道子串过滤；`filter=unread` 只给 `inbox` 用 |

### D · 搜索 / 字幕 / 摘要（3）

| # | 命令 | 入参 | 出参 | 控件 | 备注 |
|---|---|---|---|---|---|
| 17 | `yt_search` | `{ q: string }` | `{ items: Video[] }`（≤20） | #12 | 子进程 `yt-dlp "ytsearch20:<q>" --flat-playlist -J`；**硬超时 8s**（超时 → `NETWORK`）；**不落盘**（会话内）；前端 3s 未回只切「搜索中…」态并继续等，**不取消请求** |
| 18 | `yt_fetch_subs` | `{ vid: string }` | `{ text: string, lang: string }` | v1.5 摘要抽屉 | `--write-auto-subs --skip-download --sub-langs zh-Hans,zh,en`；硬超时 20s；vtt → 纯文本；v1 的 P01 没有入口 |
| 19 | `yt_ai_summarize` | `{ vid: string }` | `{ text: string }` | v1.5（P01 无入口） | 未配 `tube.ai.base_url` / `model` → **`AI_NOT_CONFIGURED` 且不发任何网络请求**；v1 非流式，流式事件留 v1.1 |

### E · 历史与收藏（6）

| # | 命令 | 入参 | 出参 | 控件 | 备注 |
|---|---|---|---|---|---|
| 20 | `yt_history_add` | `{ vid: string, watched_s: number, dur?: number }` | `{}` | 起播即写 + 每 5s + 停播/切行 | 同 `vid` 覆盖（`at` = 当前 UTC 秒）；LRU 1000；`dur` 缺省取 `kernel:loaded.duration` |
| 21 | `yt_history_list` | `{ offset?: number=0, limit?: number=50 }` | `{ total: number, items: HistoryItem[] }` | #6 | 按 `at` desc；`HistoryItem = { vid, watched_s, dur, at, video?: Video }`（`video` 从 library 关联，gone 也返回；`library` 没有该 vid 时 `video` 缺省，用 `dur` 显示「共 mm:ss」） |
| 22 | `yt_history_clear` | `{scope?}` | `{}` | 历史视图「清空」（按平台） | `scope` = `"youtube"` / `"bili"` / `"douyin"` 只清该平台的本机历史（按 vid 前缀）；`""` 或缺省 = 清全部；前端先图确认；清空后 `total=0` |
| 23 | `yt_fav_add` | `{ vid: string }` | `{ added: true }` | #22 | 幂等（已存在直接 ok）；LRU 2000；写失败前端回滚星标 |
| 24 | `yt_fav_remove` | `{ vid: string }` | `{ removed: boolean }` | #22 | 幂等（不存在回 `removed:false`，不报错） |
| 25 | `yt_fav_list` | `{ offset?: number=0, limit?: number=50 }` | `{ total: number, items: FavItem[] }` | #7 | 按 `added_at` desc；`FavItem = { vid, added_at, video?: Video }` |

### F · 增强层与图标（2）

| # | 命令 | 入参 | 出参 | 控件 | 备注 |
|---|---|---|---|---|---|
| 26 | `yt_enhance_get` | `{ vid: string, need?: ("sb"\|"da")[] }`（缺省两者都要） | `{ sb: SkipSegment[], da: { titles: DeArrowTitle[], thumbs: DeArrowThumb[] } }` | 起播旁路 / 「跳过片头」 | **永不报错给 UI**：查缓存 → 过期拉 API（`ureq` 走 `tube.proxy`，连接 2s / 总 4s，不重试）→ 失败回旧值或空；TTL 24h；LRU 2000；默认只发 `sha256(vid)` 前 4 位前缀（`privacy_hash` 关闭才发完整 ID） |
| 27 | `yt_set_app_icon` | `{ id: "pipe-n"\|"fast-forward"\|"collide"\|"bookmark" }` | `{ ok: boolean, applied: boolean }` | 设置·外观（图标 4 选 1） | 写 `shell.app_icon` → `NSApplication.setApplicationIconImage`；失败**回滚旧值**并 `applied:false`（`ok` 仍 true 表示已写入偏好）；包图标固定 `pipe-n`（ADR-14） |

### G · 账号（8 · v1.1 新增，D-19 标准档）

> 账号域是**可选增强**：所有命令在未登录时都要能走通「未登录」分支，不得让 v1 的无账号路径停摆（D-19 降级路径）。token 只进 Keychain（`DATA-MODEL.md` §2 Keychain 键约定），任何 JSON / 日志 / 事件载荷里都没有 token 明文。所有 YouTube 网络请求只经进程内引擎模块 `nemo-yt`（`docs/ENGINE.md`；D-21：Rust 重写，无 sidecar），Rust 域层以外的代码不得直连 YouTube。

| # | 命令 | 入参 | 出参 | 控件 | 备注 |
|---|---|---|---|---|---|
| 28 | `yt_auth_status` | `{}` | `{ logged_in: boolean, account: { account_id, name, avatar, expires_at } \| null }` | 设置·账号行 | **纯本地**（Keychain 有无 refresh token + `settings.tube.account`），**不触网**；`expires_at` = access token 到期 UTC 秒（refresh 成功后更新）；`logged_in=false` 时 `account:null` |
| 29 | `yt_auth_login_start` | `{}` | `{ user_code: string, verification_url: string, expires_in: number, interval: number }` | 设置·账号「登录」 | 引擎 `auth_device_start`（TV OAuth device flow）；`user_code` 8 位（如 `K4P-9QX2`，展示原样）；`verification_url` 固定 `https://www.google.com/device`；硬超时 10s → `NETWORK`；并发的第二次调用先取消上一次。**出参不含 `device_code`**（ADR-001-C）：引擎回的 `device_code` 只留在域层内存 pending flow，不进 IPC、不进日志、不进事件载荷 |
| 30 | `yt_auth_login_poll` | `{ device_code: string }` | `{ state: "pending"\|"slow_down"\|"success"\|"expired"\|"failed", account?: { account_id, name, avatar } }` | 登录弹层轮询 | 一次调用 = 一轮 `auth_device_poll`（**不阻塞**）；`pending`/`slow_down` 前端按 `interval`（`slow_down` 时 +5s）排下一次；`success` 时写 Keychain + `settings.tube.account` → `engine.set_session(tokens)` 热推引擎 → emit `yt-auth-changed{logged_in}`；`expired`/`failed` 不 emit；超时 10s → `NETWORK`。**入参 `device_code` 字段名沿用 v1.2，但值 = #29 的 `user_code`（原样传入）**（ADR-001-C）：后端以该值查内存 pending flow，取出真正的 `device_code` 再调引擎 `auth_device_poll`；改字段名属主版本变更，M1/M1.5 不做 |
| 31 | `yt_auth_cancel` | `{}` | `{}` | 弹层「取消」 | 丢弃等待中的 device code（内存）；不触网；重复调用 no-op |
| 32 | `yt_auth_logout` | `{}` | `{}` | 设置·账号「断开账号」 | 删 Keychain 条目 → 清 `settings.tube.account` 五字段 → `POST /session {tokens:null}` → emit `yt-auth-changed{state:"logged_out"}`；**`library.json` / `history.json` / `favorites.json` 一字节不动**；未登录调用也回 ok（幂等） |
| 33 | `yt_account_import_subs` | `{ limit?: number = 200 }`（1–200，默认拉全部；源库上限 200） | `{ total: number, added: number, skipped: number }` | 设置·账号「导入订阅」 | 引擎 `account_subs` 分页读订阅（最多 `limit` 个频道）→ 映射 `source.kind="channel"`，走 `yt_add_source` 同一合并路径；`added` = 新增源数，`skipped` = 已在库（按规范化 url 去重）；仍受源 ≤200 上限（超出的计入 skipped，不报错）；未登录 → `AUTH_REQUIRED`；超时 20s → `NETWORK` |
| 34 | `yt_account_set_like` | `{ vid: string, liked: boolean }` | `{ liked: boolean }` | 播放覆盖态「赞」按钮 | 引擎 `account_like`；`liked:true` = 点赞 / `false` = 取消；未登录 → `AUTH_REQUIRED`，YouTube 拒（401/403）→ `AUTH_FAILED`；**不动本地 `favorites.json`**（那是本地收藏，两套语义，UI 分开显示）；超时 10s |
| 35 | `yt_account_add_watch_later` | `{ vid: string }` | `{ added: true }` | 播放覆盖态「稍后看」 | 引擎 `account_watch_later`；幂等（已在列表也回 `added:true`）；未登录 → `AUTH_REQUIRED`；超时 10s |

### H · 评论（2 · v1.1 新增，D-19 全套 · 只读）

> 评论是**旁路**：任何评论失败**不得** `yt-error` 事件、不得进 ErrorPanel、不得阻塞播放；错误由抽屉内联显示（「评论加载失败 · 重试」）。匿名可读（不需登录，spike 已验 20 条 871ms）；匿名被 Google 拦时回 `NETWORK`。

| # | 命令 | 入参 | 出参 | 控件 | 备注 |
|---|---|---|---|---|---|
| 36 | `yt_comments_list` | `{ vid: string, cursor?: string, sort?: "top" \| "new" }`（缺省 `top`） | `{ items: Comment[], cursor: string \| null, total?: string }` | 评论抽屉（P01 补屏，见 `docs/P01-COMMENTS.md`） | 引擎 `comments_list`；**≤20 条/页**；`cursor:null` = 没有更多；每条内嵌 `replies_preview ≤3` 条；`total` = 原样字符串（如 `"2,464,084 条评论"`，可能缺省）；硬超时 8s → `NETWORK`；`vid` 非 11 位 → `URL_INVALID` |
| 37 | `yt_comments_replies` | `{ vid: string, cid: string, cursor?: string }` | `{ items: Comment[], cursor: string \| null }` | 抽屉·「展开 N 条回复」 | 引擎 `comments_replies`；`cid` = 顶层评论 `cid`；≤20 条/页；返回项 `replies_preview` 恒为 `[]`；超时 8s → `NETWORK` |

### I · 内嵌画面几何（1 · M1.5 新增，W3）

> 职责边界：**后端不算任何坐标**，只收前端量好的 `.po-screen` 内缩量（CSS px，左上原点）并落到原生视频视图（`render::apply_geometry`）；`host_w/host_h` 同时传视口尺寸作兜底。`host_w == 0 || host_h == 0` 约定为「画面区不存在」→ 隐藏原生视图（覆盖态关闭时发一次）。best-effort：内核不可用 / 参数异常一律回 `{}`，不弹错。

| # | 命令 | 入参 | 出参 | 控件 | 备注 |
|---|---|---|---|---|---|
| 38 | `yt_player_geometry` | `{ l: number, t: number, r: number, b: number, host_w: number, host_h: number, epoch: number }` | `{}` | `PlayerOverlay` rAF 量 `.po-screen`（仅变化时发） | 转内核 `geometry` op（`GeometryAck{epoch}` 内核事件仍只在桥内消费）；`epoch` 单调递增防乱序；`host_w/host_h = 0` → 隐藏原生视图；AppKit 落地在主线程合并派发（最新几何优先） |

**`Comment` 结构（snake_case，`web/src/core/types.ts` 镜像）**

```
{ cid: string, author: string, author_id?: string, avatar?: string,
  text: string,                      // 纯文本（不渲染 HTML；换行保留）
  likes: number, pinned: boolean, hearted: boolean,
  published_at: number,              // UTC 秒；解析不出给 0
  replies_preview: Comment[] }       // 顶层评论 ≤3 条；回复项恒 []
```

**账号域 / 评论域硬项**
1. **token 不进 JSON / 日志 / 事件**：`yt_auth_status` 出参无 token；日志只打 `[yt] auth logged_in name=…`；错误 detail 不得含 token。
2. **未登录一律 `AUTH_REQUIRED`（不是 `AUTH_FAILED`）**：`AUTH_FAILED` 只表示「有凭据但被拒」（401/403 / refresh 被撤销）。refresh 失败时自动清 Keychain + emit `yt-auth-changed{state:"expired"}`，本条命令回 `AUTH_FAILED`。
3. **评论不影响播放状态机**：抽屉开关 / 分页 / 失败重试都不发 `yt-play-state`、不写 `history.json`。


### I · 内容发现（7 · v1.4 新增 · InnerTube 直连，走 `tube.proxy` / 系统代理）

> 全部走 `domain/feed.rs`（VISIONOS 匿名客户端，同一 UA / 客户端参数，与 `engine::resolve` 同源）；
> **不落盘**（会话内）；失败一律 `NETWORK`（页面内联重试；搜索可由前端降级 `yt_search`）。
> 缩略图 / 头像不走这些命令：webview 用自定义协议 `ntimg://localhost/v/<vid>` / `ntimg://localhost/g/<b64url>`
> （Rust 侧 `/usr/bin/curl` + `<data_root>/imgcache` 7 天磁盘缓存，`domain/imgcache.rs`）。

| # | 命令 | 入参 | 出参 | 控件 | 备注 |
|---|---|---|---|---|---|
| 39 | `yt_home_feed` | `{ cursor?: string }` | `{ items: FeedVideo[], cursor: string, source: "account"\|"topic" }` | 首页推荐网格 | 已登录：TVHTML5 `browse FEwhat_to_watch`（Bearer）→ 个性化推荐（`tileRenderer` / `compactVideoRenderer` 都解析）+ 刷新去重（记住最近 400 条与最远翻页点，刷新给没看过的）+ `cursor` 接着翻；未登录：音乐 / 新闻 / 课程 / 体育 4 个主题频道交错；无条目 → `NETWORK` |
| 40 | `yt_search_page` | `{ q: string, sort?: "rating"\|"date"\|"views", upload?: "hour"\|"today"\|"week"\|"month"\|"year", kind?: "video"\|"channel"\|"playlist"\|"live", cursor?: string }` | `{ items: FeedVideo[], cursor: string \| null }` | 搜索页 + 筛选条 | `POST /search`；筛选编码进 `params`（protobuf，见 `feed::search_params`）；`kind:"live"` → `params:"EgJAAQ=="`（只搜直播）；`q` 空 → `URL_INVALID`；硬超时 15s |
| 41 | `yt_watch_detail` | `{ vid: string }` | `WatchDetail`（见下；v1.6 增 `subscribed` / `liked`） | watch 页（标题 / 频道 / 简介 / 点赞 / 相关推荐 / 画质档 / 字幕轨） | `next{videoId}` + `player{videoId}`（后者失败可缺省：heights/captions 回空数组）；`related` 为 `next` 里除当前 vid 外的全部视频条目；v1.6：登录态再用 TVHTML5 `next` 读 `subscribeButtonRenderer.subscribed` / `likeButtonRenderer.likeStatus`（未登录 / 失败恒 `false`） |
| 42 | `yt_channel_page` | `{ cid: string, cursor?: string }` | `{ id, name, handle, avatar, banner, subs_text, videos_text, description, items: FeedVideo[], cursor: string \| null, subscribed: boolean }` | 频道页 | `browse{browseId: cid, params: "EgZ2aWRlb3PyBgQKAjoA"}`（视频 tab，最新）；`cid` 为空 → `URL_INVALID`；v1.6：首屏且登录态再用 TVHTML5 `browse{browseId: cid}` 读 `subscribeButtonRenderer.subscribed`（匿名 / 续页缺省 `false`） |
| 43 | `yt_captions` | `{ vid: string, lang?: string, translate?: boolean }` | `{ lang: string, cues: { t: number, d: number, text: string }[], translated: boolean }` | watch 字幕浮层（HUD「译」键） | `player` 取 `captionTracks[].baseUrl` → `&fmt=json3` → `events[].segs`；`t`/`d` 毫秒；无字幕轨 → `{ lang: "", cues: [], translated: false }`（正常返回）；硬超时 12s；v1.6：`translate:true` 时把非中文句批量译成中文（`POST clients5.google.com/translate_a/t`，24 条/批、最多 8 批并发、失败保留原文），`translated` = 是否至少译出一句 |
| 44 | `yt_set_speed` | `{ speed: number }` | `{ speed: number }` | watch HUD 倍速菜单 | clamp 0.25–4.0（保留 2 位）；内核 `set_option key=speed`（内核契约 r4，见 `docs/ADR-003-speed-option.md`）；内核不可用 → `MPV_UNAVAILABLE`；新一次 `yt_play` 起播自动归 1.00 |
| 45 | `yt_set_quality` | `{ height: number, pos?: number, paused?: boolean }` | `{ applied: boolean, height: number }` | watch HUD 画质菜单 | 按 `height` 覆盖 `max_height` 重新取流 + 从 `pos`（缺省当前会话位置）续播；`paused:true` 起播即暂停；无当前会话 → `applied:false`；越界（>4320）→ `URL_INVALID` |
| 46 | `yt_subs_feed` | `{ cursor?: string, params?: string }` | `{ items: FeedVideo[], cursor: string, channels: { id: string, name: string, params: string }[] }` | 订阅页「全部订阅」 | 需登录（未登录 → `AUTH_REQUIRED`，前端退回本地源）；TVHTML5 `browse FEsubscriptions`：摘掉「最相关」货架后按最新混排所有已订阅频道；`channels` 只在第一页返回（每个频道一个 tab，`params` 原样传回 = 只看该频道）；`cursor` 翻页 |
| — | 错误分支（#36 #37） |  |  |  | v1.4：`yt_comments_list` / `yt_comments_replies` **改真实现**（入参 / 出参 / 错误码不变）；VISIONOS 只给「查看全部回复」面板参数时 `yt_comments_replies` 回 `{ items: [], cursor: null }`（不报错） |

**`FeedVideo` 结构（`web/src/core/types.ts` 镜像）**

```
{ vid: string, title: string, channel: string, channel_id: string,
  dur: number,              // 时长秒；0 = 直播或未知
  live: boolean,
  views_text: string,       // 原样英文（"1,234 views"），可空
  published_text: string,   // 原样英文（"2 days ago"），可空
  badge: string,            // 角标文本（"LIVE" / "New" …），可空
  progress: number,         // v1.6：0–100 观看进度（账号观看记录 FEhistory 的 tile 百分比；其它来源恒 0）
  thumb?: string }          // v1.7：封面 URL（B 站 / 抖音条目自带；YouTube 条目缺省，前端仍走 ntimg:// 协议）
```

**`WatchDetail` 结构**

```
{ vid, title, channel, channel_id, handle, subs_text, avatar,
  views_text, published_text, description,
  likes: number | null, likes_text: string,
  duration: number,          // 秒
  heights: number[],         // 可用视频高度（降序，如 [1080,720,480,360]）；空 = 只知默认
  captions: { lang, name }[],
  related: FeedVideo[],
  subscribed: boolean,       // v1.6：是否已订阅该频道
  liked: boolean,            // v1.6：是否已点赞
  source?: "youtube" | "bili" | "douyin", // v1.7：内容来源（缺省 = youtube）
  web_url?: string,          // v1.7：原站观看链接（复制链接用）
  stats_text?: string,       // v1.7：附加统计文案（抖音：N 评论 · N 收藏 · N 分享）
  tags?: string[] }          // v1.7：B 站标签
```

### J · 账号媒体库 / 订阅管理 / 推荐屏蔽（5 · v1.6 新增 · 对齐 MyDouyin 媒体库与「不感兴趣」）

> 账号类命令（#47–#49）需登录：`access_token` 走 TVHTML5 客户端，未登录 → `AUTH_REQUIRED`；
> 屏蔽类（#50 #51）纯本地：落 `<data_root>/youtube-hidden.json`（`{ videos: string[], channels: { id, name }[] }`），
> 首页推荐 / 订阅动态 / 搜索页返回前过滤（`videos` 上限 1000 条，超出挤掉最早的）。
> SponsorBlock（#26 `yt_enhance_get`）：v1.6 起不再只读缓存 —— 缓存缺失 / 过期且开关打开时真拉
> `GET https://sponsor.ajay.app/api/skipSegments/<key>`（`privacy_hash` 开 → `sha256(vid)` 前 4 位 hex，关 → 完整 vid），
> 404 = 无片段，网络失败保留旧缓存；返回前按 `tube.enhance.sponsorblock.categories` 过滤；出参 `{ sb, da }` 形状不变。

| # | 命令 | 入参 | 出参 | 控件 | 备注 |
|---|---|---|---|---|---|
| 47 | `yt_library_feed` | `{ kind: "watch_later"\|"liked"\|"history", cursor?: string }` | `{ items: FeedVideo[], cursor: string }` | 稍后观看 / 赞过的视频 / 观看历史（登录态） | TVHTML5 `browse`：`VLWL` 稍后观看 / `VLLL` 赞过的视频 / `FEhistory` 观看记录（tile 带 `progress` 0–100）；`cursor` 翻页；`kind` 非法 → `URL_INVALID` |
| 48 | `yt_account_remove_watch_later` | `{ vid: string }` | `{ removed: true }` | 稍后观看卡片菜单「从稍后观看移除」 | `browse/edit_playlist` `{ playlistId: "WL", actions: [{ removedVideoId, action: "ACTION_REMOVE_VIDEO_BY_VIDEO_ID" }] }` |
| 49 | `yt_set_subscribed` | `{ cid: string, subscribed: boolean }` | `{ subscribed: boolean }` | 频道页 / 观看页「订阅 / 已订阅」 | `subscription/subscribe` \| `unsubscribe` `{ channelIds: [cid] }`；`cid` 非 `UC` + 22 位 → `URL_INVALID` |
| 50 | `yt_hide_video` | `{ vid: string, hide: boolean }` | `{ videos: string[], channels: { id: string, name: string }[] }` | 推荐卡片「不感兴趣」 | 本地屏蔽 / 撤销（`hide:false`）；不触网；`vid` 非 11 位 → `URL_INVALID` |
| 51 | `yt_hide_channel` | `{ cid: string, name?: string, hide: boolean }` | `{ channels: { id: string, name: string }[] }` | 推荐卡片「不看此频道」 | 本地屏蔽整个频道（过滤按 `channel_id`，缺省按频道名）；TVHTML5 卡片只给频道名 → `cid` 可传空串、按 `name` 兜底（存 `{id:"", name}`）；`cid` 非空且非 `UC` + 22 位 → `URL_INVALID`；`hide:false` 撤销；不触网 |

### K · 哔哩哔哩 / 抖音（10 · v1.7 新增 · 对齐 MyDouyin 的 B 站 / 抖音匿名接口）

> 全部匿名（不登录）：B 站走 `api.bilibili.com`（WBI 签名自实现 `domain/wbi.rs`，设备指纹 `buvid3/buvid4` 落
> `<data_root>/bili-device.json`）；抖音走 `www.douyin.com/aweme/v1/web/*`（`a_bogus` 签名自实现 `domain/abogus.rs`，
> `ttwid` 落 `<data_root>/douyin-device.json`；列表响应的 aweme JSON 进 `<data_root>/douyin-aweme-cache.json`，
> 观看页详情 / 播放地址由缓存拼装 —— 匿名 `aweme/detail` 403、`search/item` 2483）。出网一律 `/usr/bin/curl`；
> 失败一律 `NETWORK`（错误 detail 不含 cookie / buvid / ttwid / msToken）。**不新增事件 / 错误码**。
>
> **vid 前缀约定**：B 站 `bili:BVxxxxxxxxxx`、抖音 `dy:<19 位 aweme_id>`；`yt_play` / `yt_watch_detail` /
> `yt_comments_list` / `yt_comments_replies` / `yt_history_*` / `yt_fav_*` 按前缀自动分派（YouTube 11 位 vid 语义不变）。
> 播放：B 站取 `/x/player/playurl` 的 durl 单文件 mp4 → `MediaSpec{ytdl:false, headers:[UA, Referer]}`；
> 抖音取 `www.douyin.com/aweme/v1/play/?…` 302 终点 CDN mp4 → 同法直链；`yt_set_quality` 对 B 站按新高度重取流，
> 抖音忽略高度（`applied:true` 重播）。`yt_captions` 对两站回 `{lang:"",cues:[],translated:false}`；`yt_enhance_get` 回空；
> 账号动作（`yt_account_set_like` / `yt_account_add_watch_later` / `yt_set_subscribed`）仅 YouTube → 非 11 位 vid 回 `URL_INVALID`。

| # | 命令 | 入参 | 出参 | 控件 | 备注 |
|---|---|---|---|---|---|
| 52 | `yt_resolve_link` | `{ text: string }` | `{ kind: string, id: string \| null, url: string \| null }` | 搜索框粘贴 / `yt_play_from_clipboard` | 分享文案 / 短链 → 规范可播链接；本地 `parse_url` 能识别直接返回；否则 `/usr/bin/curl -L -r 0-0` 跟随重定向（≤5 跳，主机限 `b23.tv` `bili2233.cn` `bilibili.com` `v.douyin.com` `douyin.com` `iesdouyin.com`）；B 站 `av<aid>` → `view?aid=` 转 BV；失败 `URL_INVALID` |
| 53 | `yt_bili_feed` | `{ fresh_idx?: number }` | `{ items: FeedVideo[], next_fresh_idx: number }` | B 站首页推荐（「换一批」递增 `fresh_idx`） | WBI `GET /x/web-interface/wbi/index/top/feed/rcmd`（`fresh_idx` / `brush` = 传入值，默认 1，`ps=20`）；过滤非 `goto:"av"`（广告）；`items` 带 `thumb`（封面 `http→https`）；`published_text` 东八区 `YYYY-MM-DD`，`views_text` = `N 播放`（中文计数 `1.2万`） |
| 54 | `yt_bili_popular` | `{ page?: number }` | `{ items: FeedVideo[], has_more: boolean, page: number }` | B 站首页「热门」 | `GET /x/web-interface/popular?pn=<page>&ps=20`（不签）；`has_more = !no_more && items 非空` |
| 55 | `yt_bili_ranking` | `{ rid?: number }` | `{ items: FeedVideo[] }` | B 站首页「排行」（rid=0 全站 / 1 动画 / 4 游戏 / 36 科技 …） | WBI `GET /x/web-interface/ranking/v2?rid=<rid>&type=all`（最多 100 条） |
| 56 | `yt_bili_search` | `{ keyword: string, page?: number, order?: string }` | `{ items: FeedVideo[], has_more: boolean, page: number }` | B 站搜索页（排序条） | WBI `GET /x/web-interface/wbi/search/type`（`search_type=video`，`order` ∈ `""`（综合）/ `click` 播放 / `pubdate` 最新 / `dm` 弹幕 / `stow` 收藏 / `totalrank` / `scores`，其它值忽略）；标题去 `<em>` 高亮；`page` 越界 / 空项自然截断；`keyword` 空 → `URL_INVALID` |
| 57 | `yt_bili_suggest` | `{ keyword: string }` | `{ items: string[] }` | B 站搜索建议下拉 | `GET https://s.search.bilibili.com/main/suggest?term=…&main_ver=v1`（不签）；`keyword` 空 → `{items:[]}` |
| 58 | `yt_dy_feed` | `{ refresh_index?: number }` | `{ items: FeedVideo[], next_refresh_index: number }` | 抖音首页推荐流（下拉刷新递增 `refresh_index`） | 签名 `GET /aweme/v1/web/tab/feed/`（`count=10&refresh_index=<n>&video_type_select=1&pull_type=0`，默认 1）；过滤广告 / 图文；`items` 带 `thumb`；每条内嵌 aweme 入缓存 |
| 59 | `yt_dy_related` | `{ aweme_id: string }` | `{ items: FeedVideo[] }` | 抖音观看页「相关推荐」/ 重新拉推荐 | 签名 `GET /aweme/v1/web/aweme/related/`（`aweme_id` 可带 `dy:` 前缀；剔除自身；结果入 aweme 缓存）；非法 id → `URL_INVALID` |
| 60 | `yt_dy_hot` | `{}` | `{ items: { rank: number, word: string, hot_value: number, hot_text: string, label: number, view_count: number, sentence_id: string }[] }` | 抖音「热榜」页 | 签名 `GET /aweme/v1/web/hot/search/list/`（`detail_list=1&source=6&main_billboard_count=5`）；`hot_text` 中文计数，置顶条 `hot_value:0` → 空串 |
| 61 | `yt_dy_suggest` | `{ keyword: string }` | `{ items: string[] }` | 抖音搜索建议 | 签名 `GET /aweme/v1/web/search/sug/`（`source=aweme_video_web&keyword=…`）；`keyword` 空 → `{items:[]}`；**抖音搜索本身需登录**（`search/item` 2483），前端只展示建议并提示 |

**K 组与既有命令的交叉行为（v1.7）**

- `yt_watch_detail{vid}`：`bili:BV…` → `bili::detail`（`/x/web-interface/wbi/view` + 标签 + 相关推荐 + 画质档；`subs_text` = `分区 · tname`；出参增 `source:"bili"` `web_url` `tags` `bvid` `aid` `cid`）；`dy:<id>` → 缓存 aweme 拼装（`related` 现拉一次 `/aweme/v1/web/aweme/related/`；缺缓存先拉一次推荐流碰运气，仍缺 → `NETWORK`「douyin video data unavailable (open it again from the feed)」；出参增 `source:"douyin"` `web_url` `stats_text`）。YouTube 路径不变。
- `yt_comments_list{vid}`：`bili:` → WBI `/x/v2/reply/wbi/main`（`mode=2` 最新 / `3` 热门；`top_replies` 置顶在前；**匿名每页最多 3 条且无翻页** → `cursor:null`，`total` 为全量 + 当 `all_count > items.len()` 出参增 `limited:true`）；`dy:` → 签名 `/aweme/v1/web/comment/list/`（`cursor` 页码字符串、`count=20`，`has_more!=0 && cursor 前进` 才给下一页；`total` = `N 条评论`；`pinned` = `stick_position>0`；`replies_preview` 取内嵌 `reply_comment` ≤1 条）。
- `yt_comments_replies{vid, cid}`：`bili:` → `GET /x/v2/reply/reply`（`root=<rpid>&pn=<cursor>`，`cursor` 为页码字符串，`ps=20`）；`dy:` → 匿名空响应 → 恒 `{items:[],cursor:null}`（不报错）。
- `yt_play{vid|url}` / `yt_play_from_clipboard` / `yt_resolve_link`：`bili:` / `dy:` 直链 mp4（`ytdl=false`，headers = `User-Agent` + `Referer`，有代理加 `http-proxy`）；不检查 yt-dlp；不走 direct→ytdlp 保底（session.engine = `"stream"`）。`yt_play_from_clipboard` 对分享文案 / 短链自动调 `share::resolve_link`。
- `yt_history_add` / `yt_fav_add`：`url::is_any_vid`（YouTube 11 位 ∪ `bili:` ∪ `dy:`）。
- 图片：`ntimg://localhost/g/<b64url>` 白名单增 `hdslb.com` / `biliimg.com` / `douyinpic.com` / `byteimg.com`（按域带对应 UA + Referer）；`/v/<vid>` 仍仅 11 位 YouTube vid。


### L · B 站 / 抖音账号（20 · v1.8 新增 · P4 登录能力）

> 凭据落本机：`<data_root>/bili-cookies.json`（`SESSDATA` / `bili_jct` / `DedeUserID` / `DedeUserID__ckMd5` / `sid` …
> + `account` 摘要 + `refresh_token`）与 `<data_root>/douyin-cookies.json`（douyin.com 域全部 cookie + `account` 摘要），
> 均 **0600**；**不进日志、不进错误 detail、不出现在任何事件载荷**，对外只回 `account` 摘要。登出 = 删文件。
> `PlatAccount = { id: string, name: string, face: string, sign?: string, handle?: string, level?: number, vip_label?: string, vip_status?: number, vip_type?: number, fans?: number, following?: number, works?: number }`
> （B 站：`id` = mid，`face` 归一 https，`level` / `vip_label` 来自 nav；抖音：`id` = sec_uid，`handle` = 抖音号 / short_id，`fans` / `following` / `works` 来自 `profile/self`）。
> 登录态贯通：B 站 `auth_cookie()` = 设备 `buvid3/4` + 登录 cookie（同名以登录为准），抖音 `dy_ctx()` = 登录 cookie 优先、缺 `ttwid` 再补访客 ttwid、`verifyFp` 取 `s_v_web_id`、`msToken` 取 cookie（没有则随机）—— 即登录后 #53–#61 与观看 / 评论自动带凭据（#58/#59/#60 等匿名接口拿到的内容也随之个性化）。
> 未登录调用账号域接口回 `AUTH_REQUIRED`；凭据被服务端拒绝（nav 非登录 / `status_code=8`）回 `AUTH_FAILED`。**不新增事件 / 错误码**。

| # | 命令 | 入参 | 出参 | 控件 | 备注 |
|---|---|---|---|---|---|
| 62 | `yt_bili_auth_status` | `{}` | `{ logged_in: boolean, account: PlatAccount \| null }` | 设置 › 账号 › B 站卡 / 左轨平台点 / 右栏账号卡 | 纯本地读盘，不触网 |
| 63 | `yt_bili_qr_generate` | `{}` | `{ qrcode_key: string, url: string, size: number, cells: string[] }` | 设置 › 账号 › B 站「扫码登录」 | `GET passport.bilibili.com/x/passport-login/web/qrcode/generate?source=main-fe-header&go_url=…`；`cells` = 二维码模块矩阵行（`'1'`/`'0'`，Version ≤ 10 / ECC L，纯 Rust `domain/qr.rs` 生成，前端直接画 SVG）；失败 `NETWORK` |
| 64 | `yt_bili_qr_poll` | `{ qrcode_key: string }` | `{ state: string, message: string, account?: PlatAccount }` | 同上（每 2s 轮询） | `GET …/web/qrcode/poll?qrcode_key=…`；`state` ∈ `waiting`（86101）/ `scanned`（86090，已扫码待确认）/ `expired`（86038）/ `confirmed`（0，已落盘 + 回 `account`）；凭证取 Set-Cookie 头（缺失项由回调 URL 查询串补，单次 URL 解码）；`qrcode_key` 空 → `URL_INVALID` |
| 65 | `yt_bili_cookie_login` | `{ cookie: string }` | `{ logged_in: boolean, account: PlatAccount }` | 设置 › 账号 › B 站「用 Cookie 登录」 | 支持 `a=b; c=d` / 多行 / JSON 数组 / `Cookie:` 前缀；必须含 `SESSDATA` + `bili_jct`（否则 `URL_INVALID`）；先 nav 校验再落盘，nav 非登录 → `AUTH_FAILED` |
| 66 | `yt_bili_logout` | `{}` | `{ logged_in: boolean, account: null }` | 设置 › 账号 › B 站「退出登录」 | 删 `bili-cookies.json`（幂等，不触网） |
| 67 | `yt_bili_followings` | `{ pn?: number }` | `{ items: { id: string, name: string, face: string, sign: string }[], total: number, has_more: boolean, page: number }` | 第二栏清单 › 订阅（B 站） | WBI `GET /x/relation/followings?vmid=<mid>&pn=<pn>&ps=20&order=desc&order_type=attention`；`id` = mid（v1.9：每页 20） |
| 68 | `yt_bili_fav_folders` | `{}` | `{ items: { id: string, name: string, count: number }[] }` | 第二栏清单 › 收藏（B 站顶层） | `GET /x/v3/fav/folder/created/list-all?up_mid=<mid>&platform=web&web_location=333.1387`；`count` = `media_count` |
| 69 | `yt_bili_fav_videos` | `{ media_id: number, page?: number }` | `{ items: FeedVideo[], has_more: boolean, page: number }` | 第二栏清单 › 收藏夹内 | `GET /x/v3/fav/resource/list?media_id=<id>&pn=<page>&ps=20&platform=web&order=mtime&type=0&tid=0`；过滤 `attr != 0` / 「已失效视频」；`media_id` 缺或 ≤0 → `URL_INVALID` |
| 70 | `yt_bili_watch_later` | `{}` | `{ items: FeedVideo[] }` | 第二栏清单 › 稍后看（B 站） | `GET /x/v2/history/toview`；带 `progress`（`progress/duration` 百分比，1–100） |
| 71 | `yt_bili_history` | `{ max?: number, view_at?: number }` | `{ items: FeedVideo[], has_more: boolean, cursor: { max: number, view_at: number } }` | 第二栏清单 › 历史（B 站） | WBI `GET /x/web-interface/history/cursor?ps=20&business=archive[&max=&view_at=]`；每条带 `progress` 与 `watched_at`（UTC 秒）；仅取有 `history.bvid` 的稿件（番剧 / 直播跳过）；首页不传 `max` / `view_at`，续页传上一页 `cursor` |
| 72 | `yt_bili_user_videos` | `{ mid: number, page?: number }` | `{ items: FeedVideo[], has_more: boolean, page: number }` | 第二栏清单 › 订阅 › 频道（B 站 UP 主） | WBI `GET /x/space/wbi/arc/search?mid=<mid>&pn=<page>&ps=30&order=pubdate&platform=web`（`Referer: space.bilibili.com/<mid>/video`）；`dur` 由 `length`（`mm:ss`）解析；`mid` 缺或 ≤0 → `URL_INVALID` |
| 73 | `yt_dy_auth_status` | `{}` | `{ logged_in: boolean, account: PlatAccount \| null }` | 设置 › 账号 › 抖音卡 / 左轨平台点 / 右栏账号卡 | 纯本地读盘，不触网 |
| 74 | `yt_dy_web_login_start` | `{}` | `{ opened: boolean }` | 设置 › 账号 › 抖音「打开登录窗口」 | 建 label `dy-login` 的内置 WebView 窗（480×820，加载 `https://www.douyin.com/`）；已存在则 `set_focus` 复用；建窗失败 → `NETWORK` |
| 75 | `yt_dy_login_poll` | `{}` | `{ state: string, message: string, account?: PlatAccount }` | 同上（每 1.5s 轮询） | 读 `dy-login` 窗 douyin.com 域 cookie：无 `sessionid`/`sessionid_ss` → `waiting`；有 → 调 `profile/self` 落盘并关窗 → `confirmed`（`account`）；校验暂未通过仍回 `waiting`；窗被关 → `closed` |
| 76 | `yt_dy_cookie_login` | `{ cookie: string }` | `{ logged_in: boolean, account: PlatAccount }` | 设置 › 账号 › 抖音「用 Cookie 登录」 | 必须含 `sessionid` / `sessionid_ss`（否则 `URL_INVALID`）；`profile/self` 校验通过才保留凭据，被拒 → `AUTH_FAILED` 且删文件 |
| 77 | `yt_dy_logout` | `{}` | `{ logged_in: boolean, account: null }` | 设置 › 账号 › 抖音「退出登录」 | 删 `douyin-cookies.json`（幂等，不触网） |
| 78 | `yt_dy_following` | `{ offset?: number }` | `{ items: { id: string, name: string, face: string, sign: string, handle: string, fans: number }[], has_more: boolean, offset: number }` | 第二栏清单 › 订阅（抖音） | 签名 `GET /aweme/v1/web/user/following/list/`（`sec_user_id=<自己的 sec_uid>&offset=<offset>&min_time=0&max_time=0&count=20&source_type=4`）；`id` = sec_uid |
| 79 | `yt_dy_collections` | `{ cursor?: number }` | `{ items: FeedVideo[], has_more: boolean, cursor: number }` | 第二栏清单 › 收藏（抖音） | 签名 **POST** `/aweme/v1/web/aweme/listcollection/`（query `publish_video_strategy_type=2`，body `count=10&cursor=<cursor>`，`a_bogus` 同签 query+body）；列表 aweme 入缓存（观看页可播） |
| 80 | `yt_dy_watchlater` | `{ offset?: number }` | `{ items: FeedVideo[], has_more: boolean, offset: number }` | 第二栏清单 › 稍后看（抖音） | 签名 `GET /aweme/v1/web/watchlater/list/?offset=<offset>&list_type=0&operate_type=0` |
| 81 | `yt_dy_history` | `{ cursor?: number }` | `{ items: FeedVideo[], has_more: boolean, cursor: number }` | 第二栏清单 › 历史（抖音） | 签名 `GET /aweme/v1/web/history/read/?max_cursor=<cursor>&count=20`；尽量带 `progress`（`video_progress/duration`） |
| 82 | `yt_dy_likes` | `{ max_cursor?: number }` | `{ items: FeedVideo[], has_more: boolean, cursor: number }` | 第一栏 › 喜欢（抖音）/ 第三栏喜欢网格 | 签名 `GET /aweme/v1/web/aweme/favorite/?sec_user_id=<自己>&max_cursor=<c>&min_cursor=0&count=20&type=5&whale_cut_token=&cut_version=1`；`max_cursor` 为时间游标（大数）；未登录 → `AUTH_REQUIRED` |
| 83 | `yt_dy_user_videos` | `{ sec_uid: string, max_cursor?: number }` | `{ items: FeedVideo[], has_more: boolean, cursor: number, sec_uid: string }` | 第二栏订阅 › 抖音频道 → 第三栏视频列表 | 签名 `GET /aweme/v1/web/aweme/post/?sec_user_id=<sec>&max_cursor=<c>&count=20&locate_query=false&show_live_replay_strategy=1&need_time_list=1&time_list_query=0&whale_cut_token=&cut_version=1&publish_video_strategy_type=2`；无公开作品 / 需登录时回空列表；`sec_uid` 空 → `URL_INVALID` |
| 84 | `yt_plat_watchlater_clear` | `{ platform: "bili" \| "douyin" }` | `{ cleared: boolean \| number }` | 第二栏稍后看 › 未看完 / 已看完 › 全部清理 | B 站：`POST /x/v2/history/toview/clear` 表单 `csrf=<bili_jct>`（缺 csrf → `AUTH_REQUIRED`）→ `{cleared:true}`；抖音：翻页收集全部 `aweme_id` → 每 50 条一批 `POST /aweme/v1/web/watchlater/remove/`（body `item_ids=<JSON 数组>`）→ `{cleared:n}`；其它 platform → `URL_INVALID` |
| 85 | `yt_download_start` | `{ vid: string, platform?: "youtube" \| "bili" \| "douyin" }` | `{ id: string, status: "running", title: string, platform: string, dir: string }` | 观看页「下载」胶囊 / 第一栏下载页 | 后台线程下载到 `<data_root>/downloads/`；YouTube / B 站走 `yt-dlp`（`-f bv*[height<=1080]+ba/b` + `--merge-output-format mp4`；B 站带登录 Cookie + Referer），抖音走 `curl` 直下播放直链（`stream_info` 的直链 + UA / Referer / Cookie）；同一 vid 正在下载则复用任务；并发上限 2（超出 → `YTDLP_FAIL_UNKNOWN`）；`yt-dlp` 缺失 → `YTDLP_MISSING` |
| 86 | `yt_download_list` | `{}` | `{ dir: string, items: { id: string, vid: string, platform: string, title: string, status: "running" \| "done" \| "error", percent: number, speed: string, file: string, error: AppError \| null }[] }` | 第一栏 › 下载页（轮询 1.5s） | 进程内任务表（最多 50 条，最新在前；`running` 不裁剪）；`percent` 0–100（抖音未知大小回 -1）；任务失败带 `error { code, detail }`（错误码仍为 12 条封闭集合内） |

**L 组与既有命令的交叉行为（v1.8）**

- 登录后 B 站 #53–#61 与 `yt_watch_detail` / `yt_comments_list` / `yt_comments_replies` / `yt_play` 的取流请求一律带登录 cookie（`auth_cookie`）；抖音同理（`dy_ctx`）——无需改调用方。
- `yt_dy_feed` / `yt_dy_related` / `yt_dy_hot` / `yt_dy_suggest` 在登录后用 cookie 里的 `s_v_web_id`（`verifyFp`）与 `msToken` 签名。

### M · 喜欢 / 抖音投稿 / 稍后看清空 / 下载（5 · v1.9 新增）

- `yt_dy_likes`：抖音「喜欢」= 自己点赞的视频（账号页 `favorite?type=5`）；`max_cursor` 时间游标，下一页原样回传。
- `yt_dy_user_videos`：抖音某用户公开投稿（`aweme/post`）；关注列表第一位实测可返回作品列表（无公开作品回空，不报错）。
- `yt_plat_watchlater_clear`：B 站 `/x/v2/history/toview/clear`（写操作带 `csrf=bili_jct`）；抖音用 `watchlater/remove` 分批删（`/watchlater/delete/` 实测 404）。本机列表的清理由前端 `locallib` 完成，不走本命令。
- `yt_download_start` / `yt_download_list`：不新增事件（进度靠前端 1.5s 轮询 `yt_download_list`）；Cookie 只进子进程参数，不进日志 / 任务表 / 错误 detail；下载目录 `<data_root>/downloads/`（随 data_root，不新增配置项）。

---

## 3. 主链路：`yt_play`（域侧编排，报告 v2 §8.4 的落地写法）

```
前端                          commands.rs / domain::player              nemo-kernel
 │  yt_play{vid|url}  ───────▶  ① url.rs 规范化 + 白名单（5 域）
 │  (phase=resolving)          ② 预检：proxy ≤1s（缓存 60s）→ 失败 PROXY_UNREACHABLE
 │                             ③      yt-dlp 缺失        → YTDLP_MISSING
 │                             ④ kernel.play(MediaSpec{
 │                                  url, headers: [],
 │                                  ytdl: true,                 // 单次 file-local
 │                                  start_at: 续播秒 | null,
 │                                  title,
 │                                  mpv_options: [
 │                                    ("http-proxy",  "<proxy>"),
 │                                    ("ytdl-raw-options", "proxy=<proxy>"),         // + extractor-args 按需（防爬）
 │                                    ("ytdl-format", "<1080 档 | 最佳档，见 domain/player.rs>"),
 │                                  ]})
 │                                └▶ mpv loadfile（所有 mpv_options 只对本次 load 生效，stop 时清）
 │                                           │ kernel:loaded{duration,width,height,vcodec,acodec}
 │                                           │ kernel:first-frame{ms}（黑帧不计）
 │  yt-play-state{playing,       ◀──────────┘
 │    first_frame_ms, media}                   │ kernel:time-pos 4Hz
 │  yt-time-pos{vid,pos,duration}◀─────────────┘
 │                              ⑤ 旁路：yt_enhance_get（异步；失败只写日志）
 │                              ⑥ 历史：起播即写 → 每 5s 覆盖 → 停播/切行最终写
 │                             ⑦ 15s 无首帧 → kernel.stop() + yt-error{MPV_NO_FIRST_FRAME}
 │                             ⑧ kernel:load-failed → classify(detail) → yt-error{…}
```

**三条不可省的硬项**
1. `http-proxy` 与 `ytdl-raw-options=proxy=<proxy>` **必须同时给**（本机实测：googlevideo 直连 code=000、走代理 code=206；漏一个的症状 = 列表能刷、点开 15s 超时）。**仅 `ytdl=true` 时适用**——`direct` 引擎不经 ytdl_hook（见下），闸门写为「`ytdl=true` 且含 `http-proxy` ⇒ `ytdl-raw-options` 含 `proxy=`」。
2. `ytdl-raw-options` 的值用**逗号**分隔多个 `k=v`（mpv 语法），值里不允许换行；内核不做语义解析，只做长度/字符白名单校验。
3. 切行 / 停止 / 重播前必须先 `kernel.stop()`（清 `load_seq`），否则旧 load 的迟到事件会污染新进度条。

### 3.1 双引擎分支（v1.1 · D-19）

`settings.tube.engine` 决定 `yt_play` 走哪条路（默认 `ytdlp`，`direct` 标「实验」）：

| engine | `kernel.play(MediaSpec{…})` | 说明 |
|---|---|---|
| `ytdlp`（默认） | 上面 §3 主链路原样：`url = https://www.youtube.com/watch?v=<vid>`，`ytdl: true`，`mpv_options` 含 `http-proxy` + `ytdl-raw-options` + `ytdl-format` | 零变化，v1 无账号路径 |
| `direct`（实验 · **v0.2 实装 2026-12-22**） | `domain::engine::resolve(vid)`（`/usr/bin/curl`，15s×2）：`GET /`（首页；风控时 `/watch` 会 302 到 sorry 页，首页仍 200，`/watch` 仅作回落）取 `visitorData` → `POST /youtubei/v1/player`（**VISIONOS** 客户端，匿名）→ `streamingData.adaptiveFormats` 挑 video(mp4/avc1 ≤ `max_height`，同高取 bitrate 最高) + audio(mp4/mp4a.40.2 最高) → 拼 mpv **EDL**（`edl://!new_stream;!delay_open,media_type=video,…;%<len>%<url>,length=…;…`）→ `MediaSpec{url: edl://…, ytdl: false, headers: [User-Agent: VISIONOS UA], mpv_options: [http-proxy]}`（googlevideo 直链按 UA 签名，mpv 默认 UA 会 403）；没有成对 adaptive → 回落 `hlsManifestUrl`（v0.1 路线）→ 再回落 `formats` muxed | mpv 经 `http-proxy` 并行拉音视频两条 googlevideo 直链（**不经 ytdl_hook** → 无 `ytdl-raw-options` / `ytdl-format`）；不依赖登录态（token 不进 player 请求）；**契约 r3**：`MediaSpec.url` 允许 `edl://`（`docs/ADR-002`） |
| `direct` 起播失败 | ① resolve 失败（playability 非 OK / 网络 / 无流）→ **本次** 同一 `yt_play` 内 fallback ytdlp 主链路（写日志，不改 settings）；② 起播后 `kernel:load-failed`（403 / `MPV_NO_FIRST_FRAME`）→ `bridge::on_load_failed` 调 `player::play_fallback_ytdlp(vid)` 用 ytdlp 重播（不弹错误）；**连续 2 次** fallback → 本进程后续播放不再尝试 direct（`Core.direct_guard.off`，不改 settings.json；直连首帧成功则 streak 清零） | 未做：UI toast（只写日志）、loopback HLS、SABR、HLS 档位按 `max_height` 裁剪 |

`direct` 引擎不写 `ytdl-raw-options` / `ytdl-format`（不经 yt-dlp）；`max_height` 在 EDL（选 video 轨）与 muxed 回落路径生效，HLS 回落路径由 mpv 自选最高带宽档。VISIONOS 直链单给 mpv 会 403，故 v0.2 走 EDL（实测首帧 0.9–1.5s）；HLS 经代理 6–25s 会撞 15s 看门狗。不建 `crates/nemo-yt` / 不起 loopback 服务（`docs/ENGINE.md` 的完整形态留后续里程碑）。

---

## 4. 错误码（12 条封闭集合）与内核映射

### 4.1 域码表（`web/src/core/errors.ts` + Rust `enum AppError` 双写）

| # | 码 | 触发 | 内核 / 来源 | 类 | 动作枚举 |
|---|---|---|---|---|---|
| 1 | `URL_INVALID` | 非白名单域名 / 解析失败 / `yt_play` 入参缺失 | 预检；`MEDIA_BAD_SPEC` | 不可恢复 | — |
| 2 | `YTDLP_MISSING` | 探测不到 yt-dlp | 预检 | 可恢复 | `open_settings` · `copy_install_cmd` |
| 3 | `YTDLP_FAIL_BOT` | detail 含 bot / sign-in / 403 | `MEDIA_LOAD_FAILED` 分类；刷新/搜索 stderr | 可恢复 | `copy_upgrade_cmd` · `open_settings` |
| 4 | `YTDLP_FAIL_UNAVAILABLE` | 私有 / 地区 / 版权 / 已删 / 会员 | 同上 | 不可恢复 | `back` |
| 5 | `YTDLP_FAIL_UNKNOWN` | 其它（detail 尾 300 字进日志） | 同上 + 兜底 | 可恢复 | `copy_log_path` · `retry` |
| 6 | `PROXY_UNREACHABLE` | preflight ≤1s 失败；detail 命中代理连接错误 | 预检；`MEDIA_LOAD_FAILED` 分类 | 可恢复 | `open_settings` · `retry` |
| 7 | `NETWORK` | 超时 / DNS / 拒绝 / 子进程超时 | 子进程；`MEDIA_LOAD_FAILED` 分类 | 可恢复 | `retry` |
| 8 | `MPV_NO_FIRST_FRAME` | 15s 无首帧 | `MPV_NO_FIRST_FRAME`（透传） | 可恢复 | `retry` · `copy_log_path` |
| 9 | `MPV_UNAVAILABLE` | 找不到 libmpv（**12-22 新增**） | `KERNEL_UNAVAILABLE` | 不可恢复 | `copy_log_path` · `open_settings` |
| 10 | `AI_NOT_CONFIGURED` | 未配 BYOK | 域内 | 可恢复 | `open_settings` |
| 11 | `AUTH_REQUIRED` | 账号域命令被调用但当前未登录（含 refresh token 已不存在） | 域内（Keychain 无条目） | 可恢复 | `open_settings` · `login` |
| 12 | `AUTH_FAILED` | 有凭据但被拒：refresh 被撤销 / YouTube 账号接口 401·403 | 引擎 `auth_*` / `account_*` | 可恢复 | `login` · `retry` |

动作枚举：`open_settings` · `copy_install_cmd` · `copy_upgrade_cmd` · `copy_log_path` · `retry` · `back` · `login`（v1.1 新增：打开登录弹层）。Rust 只回 `{code, detail?}`，**不填文案、不填动作**——都由 `errors.ts` 的 `CODE → {text, actions}` 表生成。

### 4.2 内核 4 码 → 域码（**唯一映射表**，域代码里只能按此表写）

| 内核码（`KernelError`） | 域码 | 处理规则 |
|---|---|---|
| `KERNEL_UNAVAILABLE` | `MPV_UNAVAILABLE` | 直接映射；**v1 不做外部播放器降级**（报告 §3.4「降级为外部播放器」一句作废） |
| `MEDIA_BAD_SPEC` | `URL_INVALID` | 域自己传错 spec 属 bug：日志先打 `[yt] bug bad-spec detail=…` 再映射 |
| `MEDIA_LOAD_FAILED` | 用 `classify_stderr(detail)` 分类 → `YTDLP_FAIL_BOT` / `YTDLP_FAIL_UNAVAILABLE` / `PROXY_UNREACHABLE` / `NETWORK` / `YTDLP_FAIL_UNKNOWN` | 播放期 yt-dlp 是 mpv 的 `ytdl_hook` 子进程，Rust 拿不到它的 stderr；**detail 由内核从 mpv 日志取样**（`KERNEL-CONTRACT.md` §6），域用与刷新/搜索**同一个** `classify_stderr()` 分类 |
| `MPV_NO_FIRST_FRAME` | `MPV_NO_FIRST_FRAME` | 透传（15s 由内核 `load_seq` 机制计时） |

`classify_stderr(detail)` 判定优先级（自上而下，命中即停）：
1. `bot` / `sign in` / `Sign in to confirm` / `HTTP Error 403` → `YTDLP_FAIL_BOT`
2. `private` / `unavailable` / `removed` / `members-only` / `not available in your country` / `age` → `YTDLP_FAIL_UNAVAILABLE`
3. 已配置代理 且 含 `proxy` / `Connection refused` / `Failed to connect` → `PROXY_UNREACHABLE`
4. `timeout` / `timed out` / `Temporary failure in name resolution` / `Network is unreachable` → `NETWORK`
5. 其余 → `YTDLP_FAIL_UNKNOWN`

---

## 5. 事件（7 个域事件）

| 事件 | 载荷 | 时机 | 主要消费方 |
|---|---|---|---|
| `yt-play-state` | `{ phase: "resolving"\|"playing"\|"paused"\|"stopped", vid: string, title?: string, first_frame_ms?: number, pos?: number, media?: { duration, width, height, vcodec, acodec } }` | 状态机推进（时机见 P01 §02） | nowbar / 行高亮 / store |
| `yt-time-pos` | `{ vid: string, pos: number, duration: number }` | 播放中 4Hz（**12-22 补入清单**） | nowbar 进度、历史 5s 写 |
| `yt-error` | `{ code: ErrorCode, detail?: string, action?: Action }` | 任一失败（**评论失败不发**，§2 H） | ErrorPanel / toast；文案查 `errors.ts` |
| `yt-source-updated` | `{ source: Source, new_count: number }` | 添加 / 刷新完成 | rail 角标、stage 列表、toast |
| `yt-probe-changed` | `{ ytdlp:{…}, mpv:{ok}, kernel:{version,contract}, proxy:{ok,ms} }` | 设置变更 / 启动复测 | 设置页三灯、rail 底 chip |
| `yt-skip` | `{ vid: string, category: string, from: number, to: number }` | 刚跳过一段 | SkipToast「已跳过 赞助 12s · 撤销」 |
| `yt-auth-changed` | `{ state: "logged_out"\|"logged_in"\|"expired", account?: { account_id, name, avatar } }` | 登录成功 / 断开 / refresh 失效（v1.1 新增） | 设置·账号行、播放覆盖态点赞按钮、rail 底 chip |

规则：
- 事件**只在** `web/src/core/events.ts` 订阅，组件经 store 读状态；
- 事件载荷加字段 = MINOR，消费方必须忽略未知键；
- `kernel:*` 是宿主内部桥事件（8 个，见 `KERNEL-CONTRACT.md` §5），**不得**出现在 `events.ts`。

---

## 6. 快捷键与菜单（v1 锁定 7 项，Y9）

| 菜单 id | 键 | 动作 | 生效范围 |
|---|---|---|---|
| `tube.search` | `⌘K` | 聚焦搜索胶囊 / 打开 ⌘K 面板（P05） | 全局 |
| `tube.escape` | `Esc` | 退出全幅播放（回覆盖态）/ 关面板 / 收起 ⌘K | 全局 |
| `tube.play-pause` | `Space` | `yt_set_paused(!paused)` | 非输入框焦点，且当前有 active load |
| `tube.seek-back` | `←` | `yt_seek(pos − 10)`（= #17「上一段」） | 播放中 |
| `tube.seek-fwd` | `→` | `yt_seek(pos + 10)` | 播放中 |
| `tube.fullscreen` | `F` | 壳层窗口全屏切换（**不进内核契约**） | 全局 |
| `tube.paste-and-play` | `⌘⇧V` | `yt_play_from_clipboard` | 全局（菜单项声明于 manifest `menus`） |

---

## 7. 超时与并发（口径统一，Y6）

| 项 | 值 | 出处 |
|---|---|---|
| 代理 preflight | ≤1s；结果缓存 60s（60s 内命中 = 0ms） | P01 §04 |
| yt-dlp 子进程：`yt_add_source` / `yt_refresh_source` | 硬超时 **60s**（大频道 JSON 数 MB，20s 会误杀；失败重试 1 次） | v1.1 调整 |
| `yt_fetch_subs` | 硬超时 **20s** | 公约 §3.2 |
| yt-dlp 子进程：`yt_search` | 硬超时 **8s**；前端 3s 只切 UI 态，**不取消** | 本文（R5 收口） |
| 播放首帧 | **15s** → `MPV_NO_FIRST_FRAME` + `kernel.stop()` | 内核契约 §6 |
| 增强层 `yt_enhance_get` | 连接 2s / 总 4s，不重试 | plan §3.9 |
| 子进程并发 | 刷新 / 添加 **≤3** 源；线程池 N=4；yt-dlp 永不在主线程 | Y6（取代 plan R-07 的 ≤2） |
| 启动静默刷新 | 只刷 `last_refresh` > 30min 的源，并发 ≤3，不阻塞渲染 | P01-3 |
| 写盘 | tmp → fsync → rename 原子写；单写者 Rust | 公约 §3.3 |
| 引擎 `resolve`（direct 起播） | 每请求硬超时 **15s**（watch + player 各一次，≤30s；超时 → `NETWORK` → 触发 fallback ytdlp） | v1.1 |
| 引擎 `auth_*` · `account_*` | 硬超时 **10s** | v1.1 |
| 引擎 `comments_*` | 硬超时 **8s**（超时 → `NETWORK`，抽屉内联失败） | v1.1 |
| B 站匿名接口（#53–#57 / 详情 / 取流 / 评论） | `/usr/bin/curl` 硬超时 **12s**；WBI key 缓存 12h；412 / v_voucher 退避重试 ≤3 次 | v1.7 |
| 抖音匿名接口（#58–#61 / 评论） | `/usr/bin/curl` 硬超时 **15s**；`ttwid` 缓存 7 天；aweme 缓存 ≤80 条（磁盘 ≤60） | v1.7 |
| B 站 / 抖音账号（#62–#81） | `/usr/bin/curl` 硬超时 **12s**（B 站 `/ 15s` 抖音）；扫码轮询由前端驱动（B 站 2s / 抖音 1.5s），后端无定时器 | v1.8 |
| 短链解析（#52 `yt_resolve_link`） | 硬超时 **12s**，跟随重定向 ≤5 跳，只读 1 字节（`-r 0-0`） | v1.7 |

---

## 8. 变更记录

| 版本 | 日期 | 变更 |
|---|---|---|
| v1.0 | 2026-12-22 | 首版冻结（Sean 拍板「按建议全定」，`DECISIONS.md` D-01…D-17）：把 plan §3.8 + 报告 §8.3 + P01 §05 合成唯一清单；27 命令 / 6 事件 / 10 错误码；`yt_play{vid?\|url?}` 二选一；`yt_settings_set(section, patch)`；`yt_probe` 出参 4 项；补 `yt_kernel_info` / `yt_seek` / `yt_fav_*` / `yt_history_list` / `yt-play` 之外的事件 `yt-time-pos` / `yt_play_from_clipboard`；新增 `MPV_UNAVAILABLE`；搜索超时 8s |
| **v1.1** | 2026-12-22 | D-19 落字（账号域 + 双引擎 + 评论只读）：**+10 命令**（G 账号 8 条 #28–#35、H 评论 2 条 #36–#37）→ **37 命令**；**+1 事件** `yt-auth-changed` → **7 事件**；**+2 错误码** `AUTH_REQUIRED` / `AUTH_FAILED` → **12 码**；+动作枚举 `login`；§3.1 双引擎分支（`engine: ytdlp\|direct`）；§7 加引擎三条超时；配套 `docs/SIDECAR.md`（v2 起为 `docs/ENGINE.md`，D-21）、`docs/P01-COMMENTS.md`、`DATA-MODEL.md` settings.tube 增 `engine` + `account`。**`KERNEL-CONTRACT` 不改** |
| **v1.2** | 2026-12-22 | **D-21 口径变更（非功能变更）**：`sidecar` → 进程内引擎模块 `crates/nemo-yt`（`docs/ENGINE.md` v2 取代 `docs/SIDECAR.md` v1）；37 命令 / 7 事件 / 12 错误码 / 全部入参出参**不变**；仅 §2 G/H 说明列与 §3.1 §4 §7 的实现指向由 `sidecar /…` 改为引擎方法名 |
| **v1.3** | 2026-12-22 | **M1.5 W3 内嵌画面**：**+1 命令** `#38 yt_player_geometry`（前端上报 `.po-screen` 内缩量 → 内核 `geometry` op → 原生 mpv 视图）→ **38 命令**；7 事件 / 12 错误码 / 内核 10 op 8 事件**不变**；`docs/DESIGN.md` §6 画面矩形口径不变 |
| **v1.4** | 2026-12-23 | **内容发现域 I**：+7 命令（#39 `yt_home_feed` / #40 `yt_search_page` / #41 `yt_watch_detail` / #42 `yt_channel_page` / #43 `yt_captions` / #44 `yt_set_speed` / #45 `yt_set_quality`）→ **45 命令**；评论 #36/#37 由 M1 占位改真实现（形状不变）；7 事件 / 12 错误码不变；内核契约 r4（`set_option` + `speed`，ADR-003） |
| **v1.5** | 2026-12-22 | **登录态内容流**：+1 命令 `#46 yt_subs_feed`（账号订阅动态）→ **46 命令**；`#39 yt_home_feed` 入参加 `cursor?`、出参加 `cursor` / `source`（登录 = 账号个性化推荐，匿名 = 主题墙）；`yt_account_set_like` / `yt_account_add_watch_later` 由占位改真实现（形状不变） |
| **v1.6** | 2026-12-23 | **域 J 账号媒体库 / 订阅管理 / 推荐屏蔽**：+5 命令（#47 `yt_library_feed` / #48 `yt_account_remove_watch_later` / #49 `yt_set_subscribed` / #50 `yt_hide_video` / #51 `yt_hide_channel`）→ **51 命令**；#40 `yt_search_page` 的 `kind` 增 `"live"`（搜索「直播」）；#41 出参增 `subscribed` / `liked`；#42 出参增 `subscribed`；#43 `yt_captions` 入参增 `translate?`、出参增 `translated`（字幕中文翻译）；`FeedVideo` 增 `progress`（观看记录进度）；`yt_enhance_get` 由只读缓存改为真拉 SponsorBlock；7 事件 / 12 错误码不变 |
| **v1.7** | 2026-12-23 | **域 K 哔哩哔哩 / 抖音（对齐 MyDouyin 的 B 站 / 抖音匿名部分）**：+10 命令（#52 `yt_resolve_link` / #53 `yt_bili_feed` / #54 `yt_bili_popular` / #55 `yt_bili_ranking` / #56 `yt_bili_search` / #57 `yt_bili_suggest` / #58 `yt_dy_feed` / #59 `yt_dy_related` / #60 `yt_dy_hot` / #61 `yt_dy_suggest`）→ **61 命令**；vid 前缀 `bili:` / `dy:` 贯通 `yt_play` / `yt_watch_detail` / `yt_comments_list` / `yt_comments_replies` / `yt_history_*` / `yt_fav_*`；`FeedVideo` 增 `thumb?`，`WatchDetail` 增 `source?` / `web_url?` / `stats_text?` / `tags?`，`CommentsListResult` 增 `limited?`；`yt_parse_url` / `yt_play_from_clipboard` 识别 B 站 / 抖音链接；`ntimg://` 图床白名单增 `hdslb.com` / `biliimg.com` / `douyinpic.com` / `byteimg.com`；自实现 WBI（MD5）与 `a_bogus`（SM3/RC4），**无新增 crate**；7 事件 / 12 错误码不变；配套 `DECISIONS.md` §21 |
| **v1.8** | 2026-12-23 | **域 L B 站 / 抖音账号（P4）**：+20 命令（#62–#72 B 站 11 条：状态 / 扫码生成 / 扫码轮询 / Cookie 登录 / 登出 / 关注 / 收藏夹 / 收藏夹视频 / 稍后看 / 历史 / 空间投稿；#73–#81 抖音 9 条：状态 / 内置登录窗 / 登录轮询 / Cookie 登录 / 登出 / 关注 / 收藏 / 稍后看 / 历史）→ **81 命令**；纯 Rust 生成登录二维码矩阵（`domain/qr.rs`，无新增 crate）；凭据存 `bili-cookies.json` / `douyin-cookies.json`（0600）；登录态贯通既有 B 站 / 抖音匿名命令；7 事件 / 12 错误码不变；配套 `DECISIONS.md` §27 |
| **v1.9** | 2026-12-23 | **域 M 喜欢 / 抖音投稿 / 稍后看清空 / 下载**：+5 命令（#82 `yt_dy_likes`、#83 `yt_dy_user_videos`、#84 `yt_plat_watchlater_clear`、#85 `yt_download_start`、#86 `yt_download_list`）→ **86 命令**；B 站关注 / 空间投稿每页 20；新增 `domain/download.rs`（yt-dlp / curl 后台下载）；7 事件 / 12 错误码不变；配套 `DECISIONS.md` §29 |
| **v1.2 注记** | 2026-12-22 | **ADR-001-C（只加注记，不改字段名 / 不改出参形状，不升 v1.3）**：#29 备注写明「出参不含 `device_code`」；#30 备注写明「入参 `device_code` 字段名沿用 v1.2，值 = #29 的 `user_code`，后端以它查内存 pending flow」——见 `docs/ADR-001-m1-contract-notes.md`。闸门 `tools/test/ipc-contract.test.js` 增补契约面断言（入参键名 / 事件载荷键名 / 映射表 / 信封 / emit 核查） |
