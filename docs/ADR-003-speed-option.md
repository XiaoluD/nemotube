# ADR-003 · 内核 `set_option` 白名单增加 `speed`（r4）

| 项 | 内容 |
|---|---|
| 日期 | 2026-12-23 |
| 状态 | 已采纳（r4） |
| 影响面 | `nemo-kernel` 契约 r3 → **r4**：`set_option_allowlist` 4 → 5（+ `speed`）；op / 事件 / 错误码不变 |

## 背景

观看页需要倍速播放（MyDouyin / YouTube 网页标配：0.25×–2×）。内核 10 个 op 里只有 `set_option`
能把 mpv 运行时属性写进实例，但白名单锁定 `hwdec / vf / ytdl-format / cache-secs`，写其他 key
一律 `BadMedia`。

## 决定

`SET_OPTION_ALLOWLIST` 追加 **`speed`**（`mpv_set_property_string("speed", "1.50")`，mpv 即时生效）。
域层新增 `yt_set_speed{speed}`（0.25–4.0，clamp 后写入；`speed` 是实例级属性，新一次 `yt_play`
起播时由 `player.rs` 重置为 `1.00`）。`get_option("speed")` 同白名单可读。

## 为什么不是改 `MediaSpec.mpv_options`

`speed` 是**运行期**变化（用户随时切倍速），`mpv_options` 只在 loadfile 时 file-local 下发，
每次切倍速重载会丢进度。`set_option` 本来就是运行期属性通道。

## 不做

- 不改 `MediaSpec` / `PlayerConfig` / 事件 / 错误码；
- 不放开白名单为「任意 key」（防注入 mpv 危险属性如 `script-opts` / `input-conf`）。
