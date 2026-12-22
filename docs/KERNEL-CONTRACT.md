# nemo-kernel · 内核契约 1.0（KERNEL-CONTRACT）

| 项 | 内容 |
|---|---|
| 版本 | 契约 **r3 · 2026-12-22**（= 契约 1.0 的修订稿；M1 结束冻结 1.0.0，之后只走 MINOR/PATCH） |
| owner | **Sean**；契约变更走 ADR（写清 改了什么 / 为什么 / 回退成本） |
| 唯一真值（机器读） | `docs/kernel-contract.json`（`schema: "nemo-kernel-contract/1"`） |
| 本文件（人读） | 字段语义、时序、错误码与 `detail` 取样、为什么 |
| 闸门 | `tools/test/kernel-contract.test.js`：**四方比对** JSON ↔ crate 常量 ↔ 调用点 ↔ 宿主分发，任一方多/少一个 op 或事件即红 |
| 来源 | 设计报告 v2 §3（r1）+ 2026-12-22 拍板 D-01/D-02/D-03（r2） |

**r3 相对 r2 的一处修订**：`MediaSpec.url` 允许 `edl://`（`docs/ADR-002`）——直连引擎 v0.2 把 `adaptiveFormats` 的视频/音频两条直链拼成 mpv EDL（`!delay_open` 音视频分离流），作为单个 `MediaSpec` 下发（`ytdl=false`）。`http(s)` 规则、`mpv_options` 白名单、事件与错误码均不变；仅 `spec.rs::validate` 开头多认一个 `edl://`，且 `edl://` 只由域层拼装（用户输入永远到不了这里）。

**r2 相对 r1 的三处修订**（原报告 §0/§3 写的「7 事件」全部作废）

| # | r1 | r2（本文） | 为什么 |
|---|---|---|---|
| 1 | 文档写「7 事件」，枚举实际 8 个，缺 `kernel:load-failed` | **8 事件**，补 `kernel:load-failed { code, detail }` | 枚举本来就 8 个；`play` 返回值 / `LoadFailed` 都要靠它；G3 靠这个数判红 |
| 2 | 代理 / `ytdl-raw-options` / `ytdl-format` / headers 在 `MediaSpec` / `PlayerConfig` / `set_option` 三处都无落点 | `MediaSpec` 增 **`mpv_options: Vec<(String, String)>`**，白名单 4 个 key，file-local 下发 | 红线要求代理同时喂 yt-dlp 与 mpv；不放 MediaSpec 就写不出「列表能刷、点开 15s 超时」以外的结果 |
| 3 | `KERNEL_UNAVAILABLE` 无对应域码；`detail` 谁填未定 | 域侧新增 `MPV_UNAVAILABLE`（见 IPC.md §4）；**`detail` 取样规则写死**（本文 §6） | 播放期 yt-dlp 是 `ytdl_hook` 子进程，Rust 拿不到 stderr，必须由内核从 mpv 日志取样 |

---

## 1. 制品与位置

| 制品 | 说明 |
|---|---|
| `src-tauri/crates/nemo-kernel/` | crate 本体（`ffi.rs / gl.rs / view.rs / mod.rs`，从 Nemo `mpv/` 移植）；`Cargo.toml version = "1.0.0"` 起步、`package.metadata.kernel.contract = "1.0"` |
| `docs/kernel-contract.json` | 机器真值：ops 10 · events 8 · errors 4 · 版本 · 兼容窗口 |
| `docs/KERNEL-CONTRACT.md` | 本文件 |
| `tools/test/kernel-contract.test.js` | 四方比对闸门 |

**不进契约**（Nemo 里已是墓碑或旧兼容）：`render` / `fullscreen` / `logo`（返回 Err 的墓碑）、`rect`（旧版几何兼容分支）。
**生命周期方法**（进程内 Rust API，不过桥）：`available() / init(PlayerConfig) / reattach(host) / shutdown()`。
**硬约束 H2**：内核不带域逻辑——不引用 `ytdlp / library / epg / recording`，不读写 `settings.json`；配置（含代理）全部由宿主通过 `PlayerConfig` / `MediaSpec` 注入。

---

## 2. 类型（Rust 侧，契约正文）

```rust
/// 一次播放请求：内核只认这个结构；域逻辑（yt-dlp 怎么跑）留在域里
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct MediaSpec {
    pub url: String,                       // 已由域规范化好的可播地址（不落盘；r3 起允许 edl://，见 §4 顶注）
    pub headers: Vec<(String, String)>,    // 透传头（Referer / User-Agent / Cookie 由域决定，内核不解释）
    pub ytdl: bool,                        // 单次 file-local：true 时 loadfile 走 ytdl_hook（每台默认 false）；M1 说明见 §4 注
    pub start_at: Option<f64>,             // 起播秒（续播）
    pub title: Option<String>,             // 仅日志用
    pub mpv_options: Vec<(String, String)>,// r2 新增：file-local 选项，白名单 4 个 key（见 §4）
}

pub struct PlayerConfig {
    pub hwdec: String,
    pub max_height: Option<u32>,
    pub volume: f64,
    pub cache_secs: u32,
}

pub enum KernelEvent {                     // 8 个变体 = 桥事件 8 个
    Ready,                                 // 渲染线程与 mpv 就绪
    Loaded { duration: f64, width: u32, height: u32, vcodec: String, acodec: String },
    FirstFrame { ms: u32 },                // 从 play() 到首个有效视频帧（黑帧不计）
    TimePos { pos: f64 },                  // 4Hz 采样
    Paused(bool),
    Eof,
    LoadFailed { code: KernelError, detail: String }, // detail ≤300 字；取样规则见 §6
    GeometryAck { epoch: u64 },
}

pub enum KernelError { Unavailable, LoadFailed, NoFirstFrame, BadMedia }   // 4 个封闭集合
```

序列化：结构体字段 `snake_case`；事件名走桥事件名（§5）。

---

## 3. op 清单（10 个，全部现役）

| op | 入参 | 返回 / 事件 | 备注 |
|---|---|---|---|
| `play` | `MediaSpec` | `FirstFrame` / `Loaded` / `LoadFailed` | r2：`MediaSpec.ytdl` + `MediaSpec.mpv_options`；每次 `play` 递增 `load_seq`，旧 load 的迟到事件按序号丢弃 |
| `stop` | – | – | 清 `load_seq`、停 `time-pos` 观察、**清掉本次 load 的 file-local 选项** |
| `pause` | `bool` | `Paused` | – |
| `seek` | `f64`（秒） | – | **r2 新增**：续播、赞助跳段、撤销回看都要它；越界由内核 clamp |
| `set_volume` | `f64 0–100` | – | – |
| `set_option` | `key, value` | – | 白名单 key：`hwdec` / `vf` / `ytdl-format` / `cache-secs` / `speed`（r4 新增，播放倍速 0.25–4.0，`mpv set_property speed` 即时生效）；未知 key → `BadMedia` |
| `get_option` | `key` | `Option<String>` | 验证选项是否生效（与 `set_option` 同白名单） |
| `media` | – | `MediaSnapshot{ duration, width, height, vcodec, acodec, pos, paused }` | 请求式快照（替代轮询属性） |
| `geometry` | `{ l, t, r, b, host_w, host_h, epoch }` | `GeometryAck{ epoch }` | 画面内缩唯一入口；epoch 防乱序（沿用 Nemo） |
| `pip` | `bool` | – | 画中画开关（窗口置顶由宿主负责） |

---

## 4. `mpv_options` 白名单（r2 新增 · 只此 4 个 key）

| key | 值示例 | 谁填 | 语义 |
|---|---|---|---|
| `http-proxy` | `http://127.0.0.1:7890` | `domain/player.rs`（`tube.proxy`） | mpv 取流代理（含 ytdl_hook 下发的 googlevideo 直链） |
| `ytdl-raw-options` | `proxy=http://127.0.0.1:7890,extractor-args=youtube:player_client=tv,mweb` | `domain/player.rs` | 透传给 ytdl_hook 起的 yt-dlp；**多个 `k=v` 用逗号分隔**（mpv 语法） |
| `ytdl-format` | 1080 档 / 最佳档两条表达式 | `domain/player.rs`（`tube.max_height`） | 选流格式（`bestvideo*[height<=?H]+bestaudio/best[height<=?H]`；`max_height=0` 用 `bestvideo*+bestaudio/best`） |
| `http-header-fields` | `K: V,K2: V2` | `domain/player.rs` | 仅当域需要附加头时；**与 `MediaSpec.headers` 合并**（内核把 `headers` 追加在后） |

规则（逐条可检查）：

1. **白名单锁定**：key 不在上表 → 整次 `play` 返回 `BadMedia`（不静默忽略）；`set_option` 的白名单（5 个 key，r4 起含 `speed`）与这 4 个无关，互不通用。
2. **只对本次 load 生效**：内核在 `loadfile` 前以 file-local 方式下发，`stop` / 下一次 `play` 时先清空；**不得**改全局属性。
3. **不做语义解析**：内核只校验「值 ≤ 2048 字符、不含 `\n` / `\r` / NUL」，原样下发（`ytdl-raw-options` 里怎么拼是域的事）。
4. **红线由域保证**：凡 `mpv_options` 出现 `http-proxy`，域必须同时给 `ytdl-raw-options` 含 `proxy=`（闸门：`tools/test/player-args.test.*` 断言两者同进同出）。
5. `PlayerConfig` 不加 `proxy` 字段：代理是**每次播放**的参数，不是启动配置（Phase C 直播域可以完全不带代理）。

> **r3 注（`MediaSpec.url` 允许 `edl://` · `docs/ADR-002`）**：`edl://` 只用于直连引擎（`settings.tube.engine="direct"`）把 VISIONOS `adaptiveFormats` 的视频轨 + 音频轨两条 googlevideo 直链合成一个 mpv EDL 虚拟流（`edl://!new_stream;!delay_open,media_type=video,codec=…;%<len>%<url>,length=…;…`），`MediaSpec.ytdl=false`、`mpv_options` 仍只给 `http-proxy`。实测 VISIONOS 的 googlevideo 直链在 mpv 默认请求下会被 403（无 `Range`），而 EDL（mpv 用 `!delay_open` 内置的并行 HTTP 读取）能正常起播（0.9–1.5s 首帧）；HLS master 经代理起播 6–25s 不稳定（15s 看门狗会误杀）。EDL 字符串由域层拼装（`domain/engine.rs`），不来自用户输入。

> **M1 说明（`MediaSpec.ytdl` · `docs/ADR-001-A`，语义不变、不动 revision）**：M1 的 `apply_load_options()` **不读 `spec.ytdl`**，也不设 mpv 的 `ytdl` 属性 → `ytdl_hook` **恒加载**（实测：`ytdl=false` 的本地 wav 仍出现 `[ytdl_hook]` 行）。字段仍是 `MediaSpec` 必填（保 schema / 闸门 / 序列化形状），**M1 内核对它不产生行为**；「不经 yt-dlp」的 `direct` 路线（`IPC.md` §3.1 / `ENGINE.md`）由**宿主**承担，别指望内核读 `ytdl`。将来若 `direct` 真机实测被 ytdl_hook 拦 → 内核补读 `spec.ytdl`（行为补齐，PATCH/MINOR）并升 `revision`。

---

## 5. 事件清单（8 个桥事件名 · 载荷）

| 桥事件名 | 载荷 | 何时 | 备注 |
|---|---|---|---|
| `kernel:ready` | – | 渲染线程与 mpv 就绪 | 启动一次 |
| `kernel:loaded` | `{ duration, width, height, vcodec, acodec }` | 取到流元数据后 | 时长以此为准（列表 `dur` 只是缓存） |
| `kernel:first-frame` | `{ ms }` | 首个有效视频帧（黑帧不计） | `ms` = 从 `play()` 起算；日志同步打 `[mpv] 首帧 WxH loadfile 后 <ms>ms` |
| `kernel:time-pos` | `{ pos }` | 播放中 **4Hz** | 暂停 / stop 后停发 |
| `kernel:paused` | `{ paused }` | `pause()` 生效后 | – |
| `kernel:eof` | – | 自然播完 | 之后内核回空闲；连播由域决定 |
| `kernel:geometry-ack` | `{ epoch }` | 几何生效 | epoch 不匹配的旧 ack 丢弃 |
| `kernel:load-failed` | `{ code, detail }` | **任何** load 失败（含 15s 无首帧） | **r2 补齐**；`detail` 规则见 §6；随后该次 load 结束（内核自行 stop） |

约束：事件载荷**只增不改**（新增字段 = MINOR，消费方忽略未知键）；`kernel:*` 只由宿主（`bridge.rs`）消费并映射成 `yt-*` 域事件，**前端不得订阅**（闸门：`events.ts` 不出现 `kernel:`）。

---

## 6. 错误码（4 个）与 `detail` 取样规则

| 内核码 | 含义 |
|---|---|
| `KERNEL_UNAVAILABLE` | 找不到 / 初始化不了 libmpv（域映射 `MPV_UNAVAILABLE`） |
| `MEDIA_BAD_SPEC` | `url` 空 / 非 `http(s)` 或 `edl://`（r3）/ `mpv_options` key 不在白名单 / 值非法（域映射 `URL_INVALID`，同打 `[yt] bug bad-spec`） |
| `MEDIA_LOAD_FAILED` | mpv `end-file` with error，或 load 过程失败（域用 `classify_stderr(detail)` 分类） |
| `MPV_NO_FIRST_FRAME` | 15s 无首帧（沿用 Nemo `load_seq` 机制；超时后内核自行 stop 并发 `load-failed{code:"MPV_NO_FIRST_FRAME"}`） |

### 6.1 `detail` 取样规则（**播放期 yt-dlp stderr 的唯一来源**）

播放时 yt-dlp 是 mpv 的 `ytdl_hook`（lua）起的子进程，它的 stderr 进 mpv 日志，Rust 拿不到管道。所以内核必须：

1. 启动 mpv 时接 `log_message` 回调（或 `--log-file` 到 `logs/mpv.log` 旁路），**始终保留环形缓冲**（最近 64 行 / 16KB，`play()` 时清空）；
2. 触发 `MEDIA_LOAD_FAILED` 时，按以下顺序取样，拼成 `detail`：
   - a. 环形缓冲里以 `[ytdl_hook]` 开头的行的尾部；
   - b. 含 `ERROR:` 的行（yt-dlp 的 `ERROR: [youtube] …` 都在这）；
   - c. mpv 的 `end-file` 原因行（`reason` 字段值，如 `error` / `eof`）；
3. **截断**：取最后 ≤ **300 个 char**（按 UTF-8 字符边界截，不按字节切）；换行替换为 `⏎`（单行）；
4. **脱敏**：`detail` 内不得出现完整 URL query——把 `?…` 之后的串替换为 `?…`（复用 `infra/log.rs` 的 `redact()`）；不得出现 `Cookie:` / `Authorization:` 行（遇到整行丢弃）；
5. **`MPV_NO_FIRST_FRAME` 的 detail**：同规则取样，另外在**前面**追加 `no-first-frame after 15000ms; `；
6. `KERNEL_UNAVAILABLE` / `MEDIA_BAD_SPEC` 的 detail：人类可读一句（不含敏感信息），上限同样 300 字。

**验收用例（M1 必须有一条真机/注入用例）**：喂一个不存在的视频 → `kernel:load-failed` 的 `detail` 含 `ERROR:` 且 ≤300 字、无 `https://…?` 明文 → 域分类为 `YTDLP_FAIL_UNAVAILABLE`。

---

## 7. 版本规则与兼容承诺（沿用 r1，未改）

| 变更 | semver | 规则 |
|---|---|---|
| 删 / 改 op、改事件载荷语义、改错误码含义 | **MAJOR** | 消费方必须改代码；域 manifest 的 `kernelReq` 同步升 |
| 加 op / 加事件 / 加可选字段 / 加 `mpv_options` 白名单 key | **MINOR** | 旧消费方不改也照跑；事件新增字段消费方必须忽略未知键 |
| 行为修复、性能、不改契约的日志 | **PATCH** | 随任意发版 |

- **自述**：`yt_probe` / `yt_kernel_info` 返回 `kernel: { version, contract }`；设置页与日志首行都显示，排障先看它。
- **兼容窗口**：消费方声明 `^1.0` 时，内核 1.x 任何 PATCH/MINOR 都不得破坏它；MAJOR 必须并行提供旧版一个发版周期。
- **冻结时点**：M1 结束冻结 `1.0.0`（之后只走 MINOR/PATCH）；Phase B（2027-02 上旬）之前不再动字段名。
- **本文件 r2 的冻结范围**：10 op / 8 事件 / 4 错误码 / `MediaSpec` 6 字段（含 `mpv_options`）/ 4 个 `mpv_options` key / 4 个 `set_option` key / `detail` 取样规则。

---

## 8. 变更记录

| 日期 | 版本 | 变更 |
|---|---|---|
| 12-21 | r1 | 设计报告 v2 §3 初稿（10 op · 7 事件 · 4 错误码） |
| 12-23 | r4 | `set_option` 白名单 4→**5**（+ `speed`，播放倍速；`yt_set_speed` 用），其余不变；见 `docs/ADR-003-speed-option.md` |
| 12-22 | r2 | 事件 7→**8**（补 `kernel:load-failed`）；`MediaSpec` 增 `mpv_options`（白名单 4 key，file-local）；`set_option` 白名单写死 4 key；`detail` 取样规则（§6.1）；`stop` 清 file-local 选项；owner 补为 Sean；错误码映射移入 `IPC.md` §4.2（内核不映射） |
| 12-22 | r2 注记 | **只加注记、不改语义、不改 `kernel-contract.json`、不动 `revision`（仍 2）**：§2 `MediaSpec.ytdl` 行 + §4 加「M1 说明」——M1 内核不消费 `ytdl`（ytdl_hook 恒加载；`direct` 路线由宿主承担），见 `docs/ADR-001-m1-contract-notes.md`（ADR-001-A） |
