# NemoTube · 数据模型 v1（落盘字段表 · 冻结）

| 项 | 内容 |
|---|---|
| 版本 | **v1.2 · 2026-12-22**（v1 冻结；v1.1 追加 `tube.engine` + `tube.account` + Keychain 键约定，D-19；v1.2 仅口径：sidecar → 引擎模块，D-21） |
| 地位 | 所有落盘 JSON 的**字段表 + 规则**唯一来源；Rust `serde` struct 为权威，`web/src/core/types.ts` 为逐字镜像，`tools/test/fixtures/<域>.json` 为 golden fixture（已生成于 `docs/fixtures/`，M0 建仓后复制到 `tools/test/fixtures/`） |
| 通用规则 | 继承开发公约 §3.3：Rust 单一写者 · 原子写（tmp→fsync→rename）· 顶格 `schema_version` · 缺文件视为空并创建 · 未知字段原样保留 · 时间 UTC 秒整数 · 路径相对 `data_root` 且走 `safe_join` |
| 数据根（Phase A/B） | `~/Library/Application Support/top.wusi321.nemotube/` |
| 数据根（Phase C） | `~/Library/Application Support/top.wusi321.nemo/tube/`（settings 的 `tube` 段并入统一文件，见 §8） |

```
top.wusi321.nemotube/
├─ settings.json              # schema_version: 1 · { shell, tube } 分段
├─ library.json               # 订阅源 + 视频元数据
├─ history.json               # 观看历史（≤1000，LRU）
├─ favorites.json             # 收藏（≤2000，LRU）          ← 12-22 新增
├─ thumbs/<vid>.jpg           # 封面（≤200KB/张，LRU 500）
├─ thumbs/av_<source_id>.jpg  # 源头像（同上限额）
├─ cache/enhance/<vid>.json   # 增强层缓存（TTL 24h，LRU 2000）
└─ logs/app.log               # 5MB × 3 轮转
```

**写者矩阵（谁写哪个文件）**

| 文件 | 唯一写者（命令） | 启动时谁创建 |
|---|---|---|
| `settings.json` | `yt_settings_set`（另 `yt_set_app_icon` 写 `shell.app_icon`、`yt_set_volume` 写 `tube.volume`） | `store::init` |
| `library.json` | `yt_add_source` / `yt_refresh_source` / `yt_remove_source` / `yt_rename_source` / 起播置已读（`yt_play` 收到 `kernel:first-frame` 后） | `store::init` |
| `history.json` | `yt_history_add` / `yt_history_clear` | `store::init` |
| `favorites.json` | `yt_fav_add` / `yt_fav_remove` | `store::init` |
| `cache/enhance/` | `yt_enhance_get` | 按需 |
| `thumbs/` | 刷新 / 首次显示时下载 | 按需 |

---

## 1. 通用字段约定

| 约定 | 值 |
|---|---|
| 版本键 | 顶格 `"schema_version": 1`（**不用 `version`**；plan 样本里的 `version` 作废 · 2026-12-22 拍板） |
| 命名 | 全部 `snake_case`，TS 镜像同用 `snake_case`（不转 camel） |
| 主键 | `vid` = 11 位 YouTube ID；`source.id` = `src_` + 26 位 ULID（如 `src_01J9Z3K7QK8V2M4T6R8W0X2Y4Z`） |
| 时间 | Unix 秒整数（UTC）；缺失用 `0` 或 `null`（见各表） |
| 时长 | 整数秒（`dur`）；播放位置 `watched_s` / `pos` 为整数秒（写盘时 `floor`） |
| 布尔 | `true` / `false`，缺省按表内「默认」列 |
| 不存的东西 | 任何 googlevideo 直链 / 签名 URL / query；Cookie；AI key 明文 |

---

## 2. `settings.json` v1（分段：`shell` + `tube`；Phase C 才有 `live`）

```json
{
  "schema_version": 1,
  "shell": {
    "skin": "default",
    "theme": "system",
    "layout": "classic",
    "app_icon": "pipe-n"
  },
  "tube": {
    "proxy": "",
    "ytdlp_path": "",
    "max_height": 1080,
    "volume": 80,
    "autoplay_next": true,
    "auto_sub": false,
    "sub_lang": "zh-Hans,zh,en",
    "engine": "ytdlp",
    "account": {
      "account_id": "",
      "name": "",
      "avatar": "",
      "sync_subs": false,
      "sync_history": false
    },
    "ui": { "view_mode": "list" },
    "ai": { "base_url": "", "model": "", "api_key_ref": "keychain" },
    "enhance": {
      "sponsorblock": {
        "enabled": true,
        "privacy_hash": true,
        "categories": ["sponsor", "selfpromo", "interaction", "intro", "outro", "music_offtopic"]
      },
      "dearrow": { "enabled": true, "titles": true, "thumbs": true }
    }
  }
}
```

**`shell` 段**（壳层所有；`yt_settings_set("shell", patch)` 写）

| 字段 | 类型 | 默认 | 合法值 | 说明 |
|---|---|---|---|---|
| `skin` | string | `"default"` | `default` / `graphite` / `paper` / `celadon` / `indigo` | Day Glass 5 皮肤（`data-skin`）；值域以 tokens.css 为准（Y1：原样 vendor） |
| `theme` | string | `"system"` | `light` / `dark` / `system` | `system` 只切 `data-theme`，不动皮肤 |
| `layout` | string | `"classic"` | `classic` / `focus` / `cinema` | 视频域支持的三档；`tv` 不开放（manifest `layouts` 决定）。canonical 值域按 UI-CONTRACT §6（上游 `native` 改名 `classic`）；旧档 `"native"` 读时归一为 `"classic"` 并写回 canonical，新写入不再接受 `native` |
| `app_icon` | string | `"pipe-n"` | `pipe-n` / `fast-forward` / `collide` / `bookmark` | 只改 Dock / ⌘Tab；包图标固定 `pipe-n`（ADR-14） |

**`tube` 段**（视频域所有）

| 字段 | 类型 | 默认 | 说明 / 边界 |
|---|---|---|---|
| `proxy` | string | `""` | 空 = 直连；非空须 `http://` 或 `https://` 开头；同时喂 yt-dlp、mpv、ureq（§3 红线） |
| `ytdlp_path` | string | `""` | 空 = 自动探测（PATH → 常见目录）；非空须存在且可执行 |
| `max_height` | int | `1080` | `0` = 最佳（不限）；否则 ∈ {480, 720, 1080, 1440, 2160} → 拼 `ytdl-format` |
| `volume` | int | `80` | 0–100；上次音量（拖完松手写一次） |
| `autoplay_next` | bool | `true` | 连播（#21 药丸 + 设置页第二入口，同一字段） |
| `auto_sub` | bool | `false` | 是否自动加载字幕（v1.5） |
| `sub_lang` | string | `"zh-Hans,zh,en"` | 逗号分隔，透传 `--sub-langs` |
| `engine` | string | `"ytdlp"` | `ytdlp` / `direct`（实验）；`direct` 起播失败自动 fallback 一次，连续 2 次本次会话切回 `ytdlp` 且**不改盘**（IPC §3.1） |
| `account.account_id` | string | `""` | YouTube 频道 ID（`UC…`）；`""` = 未登录；`yt_auth_login_poll` 成功 / `yt_auth_logout` 写 |
| `account.name` | string | `""` | 显示名（`@handle` 或频道名） |
| `account.avatar` | string | `""` | 头像 URL（仅展示，不缓存；空 = 首字占位） |
| `account.sync_subs` | bool | `false` | 启动时是否自动拉订阅（默认关；手动「导入订阅」不受此开关限制） |
| `account.sync_history` | bool | `false` | 是否把本地观看历史回写 YouTube（默认关；写账号动作必须用户显式开） |
| `ui.view_mode` | string | `"list"` | `list` / `grid`（#14）；同一数据换渲染，保留滚动位置 |
| `ai.base_url` | string | `""` | BYOK 网关；`""` → `AI_NOT_CONFIGURED` |
| `ai.model` | string | `""` | 同上 |
| `ai.api_key_ref` | string | `"keychain"` | **只放引用**；key 本体在 Keychain（公约 §3.4） |
| `enhance.sponsorblock.enabled` | bool | `true` | 总开关；关 → `yt_enhance_get` 不请求 `sb` |
| `enhance.sponsorblock.privacy_hash` | bool | `true` | 只发 `sha256(vid)` 前 4 位；关才发完整 ID |
| `enhance.sponsorblock.categories` | string[] | 6 类 | `sponsor/selfpromo/interaction/intro/outro/music_offtopic` |
| `enhance.dearrow.enabled` | bool | `true` | – |
| `enhance.dearrow.titles` | bool | `true` | 替换标题 |
| `enhance.dearrow.thumbs` | bool | `true` | 替换封面 |

> 不在本表的键：**原样保留不删**（前向兼容）；`yt_settings_set` 收到未登记键 → 不写、回 `rejected`（IPC.md 命令 #4）。`live` 段 Phase A 不写（Phase C 由 Nemo 侧写入）。**`account` 段只由账号域命令写**（`yt_auth_login_poll` / `yt_auth_logout`）；`yt_settings_set("tube", …)` 可写 `engine`，但 patch 里出现 `account` 一律不写、回 `rejected:["account"]`（防手改 JSON 冒充登录态）。

**Keychain 键约定（v1.1 · token 唯一落点，D-19）**

| 项 | 值 |
|---|---|
| 类型 | macOS 通用密码（generic password） |
| service | `top.wusi321.nemotube.youtube` |
| account | `oauth` |
| value | UTF-8 JSON：`{"access_token":"…","refresh_token":"…","expires_at":1734590000}`（`expires_at` UTC 秒） |
| 写者 | `yt_auth_login_poll`（`success` 时）· `yt_auth_refresh` 成功后（access 轮换） |
| 删除 | `yt_auth_logout`；refresh 被撤销（`AUTH_FAILED`）时自动删 |
| 禁忌 | **任何 JSON 文件 / 日志 / 事件载荷 / 错误 detail 都不得出现 token**；文档与测试样例只用假值 `"fake-access-token"`；引擎模块 `nemo-yt` 只经内存接收（`Engine::set_session`，`docs/ENGINE.md` §2；D-21 起无 sidecar） |

---

## 3. `library.json` v1

```json
{
  "schema_version": 1,
  "updated_at": 1734503600,
  "sources": [
    {
      "id": "src_01J9Z3K7QK8V2M4T6R8W0X2Y4Z",
      "kind": "channel",
      "url": "https://www.youtube.com/@veritasium",
      "name": "Veritasium",
      "avatar": "thumbs/av_src_01J9Z3K7QK8V2M4T6R8W0X2Y4Z.jpg",
      "added_at": 1734500000,
      "last_refresh": 1734503600,
      "last_error": null
    }
  ],
  "videos": {
    "dQw4w9WgXcQ": {
      "vid": "dQw4w9WgXcQ",
      "src": "src_01J9Z3K7QK8V2M4T6R8W0X2Y4Z",
      "title": "为什么光纤能装下整个互联网",
      "channel": "Veritasium",
      "dur": 756,
      "pub": 1734400000,
      "thumb": "thumbs/dQw4w9WgXcQ.jpg",
      "live": false,
      "index": 0,
      "view_count": 81000,
      "unread": true,
      "gone": false
    }
  }
}
```

**Source**（`sources[]`，≤200 条）

| 字段 | 类型 | 可空 | 说明 |
|---|---|---|---|
| `id` | string | 否 | 主键 `src_<ULID>`；改名不变 |
| `kind` | string | 否 | `channel` / `playlist`；`yt_add_source` 只接这两类（单条 `watch?v=` 不进库，走 `yt_play`） |
| `url` | string | 否 | 规范化后的频道 / 列表 URL（5 域白名单内） |
| `name` | string | 否 | 频道名 / 列表名；`yt_rename_source` 可改（≤80 字符） |
| `avatar` | string\|null | 是 | `thumbs/av_<source_id>.jpg`；下载失败 → null（前端首字占位） |
| `added_at` | int | 否 | 添加时间 |
| `last_refresh` | int\|null | 是 | 上次成功刷新；null = 从未成功（启动静默刷新判定用：`now - last_refresh > 1800s`） |
| `last_error` | string\|null | 是 | 最近一次刷新失败的**错误码**（如 `"YTDLP_FAIL_BOT"`）；成功即清 null；前端黄点 / tooltip 取它 |

> **未读数不落盘**：源未读 = `videos` 里 `src==id && unread && !gone` 的条数（rail 角标、头「M 有更新」都是聚合值，单一真相）。

**Video**（`videos` 对象，键 = `vid`，≤20000 条）

| 字段 | 类型 | 可空 | 默认 | 说明 |
|---|---|---|---|---|
| `vid` | string | 否 | — | 11 位 ID，主键（跨源去重：同一 vid 只留先入的那条 `src`） |
| `src` | string | 否 | — | 所属源 id（外键） |
| `title` | string | 否 | — | 来自清单；`180` 字符截断 |
| `channel` | string | 否 | — | 频道名（清单有则用清单，否则取源 name） |
| `dur` | int | 否 | `0` | 时长秒；`0` = 未知（显示 `--:--`）；起播后以 `kernel:loaded.duration` 回填 |
| `pub` | int | 否 | `0` | 发布时间；`0` = 未知（列表沉底） |
| `thumb` | string\|null | 是 | `null` | `thumbs/<vid>.jpg`；未下载 / 失败 → null（占位） |
| `live` | bool | 否 | `false` | 清单条目是直播 / 首播 |
| `index` | int | 否 | `0` | 播放列表内序号（`kind=playlist` 排序用）；频道源恒 0 |
| `view_count` | int\|null | 是 | `null` | 观看数；`null` = 清单没给 → **整段隐藏，不显示假数**（P01 推断⑦，12-22 确认） |
| `unread` | bool | 否 | `true` | 入库后从未起播成功；`first-frame` 时置 `false`（**只有 first-frame 才置已读**，解析失败不算看过） |
| `gone` | bool | 否 | `false` | 刷新时清单里消失 → 置 `true` 不删除（历史 / 收藏仍引用）；再次出现 → 清 `false` |

**diff 合并规则（`yt_refresh_source` / `yt_add_source` 共用，唯一算法）**

| 情况 | 动作 |
|---|---|
| 新 `vid` | 插入：`unread=true`（**`kind==playlist` 的源恒 `false`**：播放列表不计未读 · 推断③ 已确认）、`gone=false` |
| 已有 `vid` | 只更新 `title` / `view_count` / `thumb` / `dur`（清单有值时）；**不动 `unread`**（防旧视频被反复标新）；`gone=false` |
| 清单里消失的 `vid`（且 `src` 属于本次刷新源） | 只标 `gone=true`，不删 |
| 本次刷新源返回 0 条 / 解析失败 | 不合并、不动旧数据；`last_error` 写错误码 |
| 容量 | 单源条目 ≤200（截断）；总 videos ≤20000：满后先丢「最老的 `gone=true`」，仍无空位则**只更新已入库 vid、不新增**（日志 `[yt] limit videos<=20000`）；源 ≤200：满后再 `yt_add_source` → `ok:false`，`code: "YTDLP_FAIL_UNKNOWN"` + `detail: "limit: sources<=200"`，前端 `errors.ts` 对 `detail` 以 `limit:` 开头特判为「订阅源已达上限 200，请先删除不用的源」（**10 条封闭码表不动**；真有人撞上再走 ADR 加 `LIMIT_EXCEEDED`） |

---

## 4. `history.json` v1

```json
{
  "schema_version": 1,
  "items": [
    { "vid": "dQw4w9WgXcQ", "watched_s": 418, "dur": 1122, "at": 1734503800 }
  ]
}
```

| 字段 | 类型 | 说明 |
|---|---|---|
| `vid` | string | 主键（**一 vid 一条**；再次观看覆盖） |
| `watched_s` | int | 观看位置秒（clamp 到 `[0, dur]`，`dur=0` 时不 clamp） |
| `dur` | int | 写这条时的时长（`kernel:loaded.duration` 或 video.dur）；`0` = 未知（列表显示「看到 mm:ss」，不显示「/ 共」） |
| `at` | int | 最近一次观看时间（UTC 秒） |

规则：数组按 `at` desc 存；上限 **1000** 条 LRU（超了删最旧）；`yt_history_clear` → `items: []`；写盘节奏 = 起播即写 1 次 → 每 5s 覆盖 → 停播 / 切行最终写（推断② 已确认）；`yt_remove_source` **不删**历史。

---

## 5. `favorites.json` v1（12-22 新增文件）

```json
{
  "schema_version": 1,
  "items": [
    { "vid": "dQw4w9WgXcQ", "added_at": 1734503000 }
  ]
}
```

| 字段 | 类型 | 说明 |
|---|---|---|
| `vid` | string | 主键（一 vid 一条；`yt_fav_add` 幂等） |
| `added_at` | int | 收藏时间；列表按它 desc |

规则：上限 **2000** 条 LRU（超了删最旧）；`yt_fav_remove` 不存在 → `removed:false`；`yt_remove_source` / 视频 `gone` **不删**收藏；列表项的视频元数据从 `library.json` 关联（`video` 缺省时只显示 vid + 占位，不报错）；已登记进开发公约 §3.5 登记表。

---

## 6. `cache/enhance/<vid>.json` v1 与 `thumbs/`

```json
{
  "schema_version": 1,
  "vid": "dQw4w9WgXcQ",
  "fetched_at": 1734500000,
  "sb": [
    { "category": "sponsor", "s": 41.2, "e": 78.0, "uuid": "b1c2…", "action": "skip" }
  ],
  "da": {
    "titles": [{ "text": "…（DeArrow 标题）", "locked": false }],
    "thumbs": [{ "url": "https://dearrow-thumb.ajay.app/api/v1/getThumbnail?videoID=…&time=…", "orig": 0.0 }]
  }
}
```

| 项 | 规则 |
|---|---|
| TTL | 24h（`now - fetched_at > 86400` → 过期）；过期后**先回旧值**再异步刷新；离线 / 失败也用旧值 |
| 上限 | LRU 2000 个文件 |
| 失败 | 永不向 UI 报错（公约 §4.2 静默降级）；`yt_enhance_get` 失败时 `sb/da` 给上次缓存或空数组 |
| `thumbs/<vid>.jpg` | 单张 ≤200KB；LRU 500；失败 → 前端占位 |
| `thumbs/av_<source_id>.jpg` | 源头像，同限额，共用 500 配额（头像优先保留：清 LRU 时先清视频封面） |
| `logs/app.log` | 5MB × 3 轮转；锚点行见 IPC.md §1 |

---

## 7. Golden fixtures（`tools/test/fixtures/`，与本文样例逐字一致）

| 文件 | 内容 | 双向断言 |
|---|---|---|
| `settings.json` | 本文 §2 样例 | fixture → TS 类型编译 → Rust `Settings` 反序列化 → 再序列化 = 原文（键序忽略） |
| `library.json` | 本文 §3 样例 | 同上（`Library`） |
| `history.json` | 本文 §4 样例 | 同上（`History`） |
| `favorites.json` | 本文 §5 样例 | 同上（`Favorites`） |
| `enhance.json` | 本文 §6 样例（vid 改 `enhance_demo`） | 同上（`EnhanceCache`） |

断言还要覆盖**向后兼容**：删掉可选键（如 `ui` / `ai` / `last_error`）后仍能反序列化并取默认值；多一个未知键不丢。

---

## 8. Phase C 迁移（只写规矩，不改 Phase A 形状）

1. `top.wusi321.nemotube/` 下除 `settings.json` 外**整目录搬到** `top.wusi321.nemo/tube/`；
2. `settings.json` 的 `shell` / `tube` 两段并入 `top.wusi321.nemo/settings.json`（`{ schema_version, shell, tube, live }`），原文件留 `settings.json.bak-v1`；
3. 小丑鱼网页层现有 `localStorage` 设置 → 一次性 `migrate-shell-prefs`（读 → 写 `shell` 段，保留原键一周）；
4. Phase A 已经把 `shell` / `tube` 分段写对 → Phase C **零转换**（R6 拍板的理由）。

---

## 9. 变更记录

| 版本 | 日期 | 变更 |
|---|---|---|
| v1 | 2026-12-22 | 冻结：`settings.json` 分段（含 `shell` 4 字段 / `tube` 15 字段）；`library.json` 补 `unread` / `gone` / `view_count` / `index` / `live` / `last_error`；`history.json` 补 `dur`；新增 `favorites.json`；`enhance` 加 `schema_version`；`version` → `schema_version` |
| v1.1 | 2026-12-22 | D-19：`settings.tube` 增 `engine`（`ytdlp`\|`direct`）+ `account.{account_id,name,avatar,sync_subs,sync_history}`；新增「Keychain 键约定」段；`fixtures/settings.json` 同步 |
| v1.2 | 2026-12-22 | D-21 口径：Keychain 禁忌行 `sidecar stdin` → 引擎模块内存接收（无字段 / 结构变更） |
| v1.3 | 2026-12-22 | `shell.layout` canonical 值域 `native` → `classic`（UI-CONTRACT §6）：默认与 `fixtures/settings.json` 改 `"classic"`；旧档 `"native"` 读时归一写回 canonical（Rust `settings::migrate_legacy_layout`） |
