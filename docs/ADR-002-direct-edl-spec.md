# ADR-002 · 契约 r3：`MediaSpec.url` 允许 `edl://`（直连引擎音视频分离直链合成）

| 项 | 内容 |
|---|---|
| 状态 | **Accepted**（2026-12-22，直连引擎 v0.2 真机排障后落地） |
| 契约变更 | `docs/KERNEL-CONTRACT.md` / `docs/kernel-contract.json`：`revision 2 → 3`；`spec.rs::validate` 的 `url` 方案校验多加 `edl://` |
| 影响面 | `crates/nemo-kernel/src/{contract.rs,spec.rs}` · `crates/nemo-kernel/tests/contract.rs` · `docs/kernel-contract.json` · `docs/KERNEL-CONTRACT.md` · `src-tauri/src/domain/{engine.rs,player.rs}` · `docs/IPC.md` §3.1 · `docs/ENGINE.md` · `DECISIONS.md` §15 |
| 回退成本 | **低**：回退 = `validate` 去掉 `edl://`、revision 改回 2、直连引擎恢复 v0.1 的 HLS 路线（已知 15s 看门狗下不可靠） |

## 背景（为什么必须改契约）

直连引擎 v0.1（`d8d9d95`）把 VISIONOS `streamingData.hlsManifestUrl` 直接交给 mpv（`ytdl=false`）。真机实测：

1. **HLS 经代理起播 6–25s 波动**（本地代理 ~360 KB/s，master + variant playlist + 首个分片 + 独立音轨分片），而内核 `LIMITS.first_frame_timeout_ms = 15_000` 是冻结契约 → 真实 app 里出现 `MPV_NO_FIRST_FRAME`（09:13:50 `kind=hls` → 15s 后 `err code=MPV_NO_FIRST_FRAME`）。
2. VISIONOS 的 player 响应**没有 muxed `formats`**，只有 `adaptiveFormats`（视频-only + 音频-only 两条 googlevideo 直链）。直接把其中一条直链给 mpv 会 `[curl] HTTP error 403`：VISIONOS 直链要求首个请求带**有界 Range**（`Range: bytes=0-1023` 才有 206），mpv 默认（无 Range / `bytes=0-`）会被拒。
3. mpv 自带的 `ytdl_hook.lua` 正是用 **EDL**（`edl://!new_stream;!delay_open,media_type=video,…;%<len>%<url>,length=…`）把音视频两条流合成一个虚拟文件，mpv 内部用两条流各自的 HTTP 读取并行拉流。实测同一条 VISIONOS 响应：EDL 首帧 **0.9–1.5s**（`start=18` 1.5s、`start=100` 2.3s），远低于 15s 看门狗，也快于 ytdlp 路线（2.8–3.3s，含 yt-dlp 进程）。
4. 但 `MediaSpec.validate()`（r2）只认 `http://` / `https://`；EDL 是 mpv 的虚拟 URL，无法用 http 表达。

## 决策

1. `spec.rs::validate` 的 `url` 方案白名单：`http://` / `https://` / `edl://`；其余规则（非空、无空白/控制字符、长度等）不变。
2. `edl://` **只由域层拼装**（`domain/engine.rs::build_edl`），来源是 InnerTube player 响应里的两条 `https://` URL（经 `%<len>%` 长度前缀转义）；用户输入仍只走 `url::parse_playable`（拒绝非 YouTube 链接），到不了 `MediaSpec`。
3. `MediaSpec.ytdl` 仍不消费（ADR-001-A 不变）；直连 EDL 传 `ytdl=false`、`mpv_options` 仅 `http-proxy`（不配 `ytdl-raw-options`，不触发 ytdl_hook 的白名单 URL）。
4. 契约版本保持 `1.0`，`revision` 升到 **3**（schema 不变、crate 版本仍 `1.0.0`、`kernel-contract.json` 与 `contract.rs::REVISION` 同步）。
5. 直连引擎 v0.2 选流规则：`adaptiveFormats` 里优先 `video/mp4` + `avc1` 且 `height ≤ max_height`（同高取 bitrate 最高）→ 音频优先 `audio/mp4` + `mp4a.40.2`（取 bitrate 最高）→ 合成 EDL；没有成对 adaptive 时退回 `hlsManifestUrl`，再退回 muxed `formats`。
6. 运行时保底（D-19）：`engine=direct` 的 load 失败（`MEDIA_LOAD_FAILED` / `MPV_NO_FIRST_FRAME`）→ 自动用 ytdlp 重试本次播放（`player::play_fallback_ytdlp`，不弹错误）；连续 2 次失败 fallback → 本进程后续播放不再尝试 direct（不改 `settings.json`；成功直连首帧则计数清零）。

## 后果

- ✅ 直连引擎在真实 app 内可在 1–3s 出首帧，不再撞 15s 看门狗；`MediaSpec` 形状不变（仍是 6 字段），前端无感。
- ⚠️ `edl://` 依赖 mpv 的 EDL 语法；若将来禁掉 EDL，可回退 HLS 或改用 `audio-files`（需另加白名单 key，另一种契约变更）。
- ⚠️ 直连仍受本机代理出口 IP 影响：player 响应里签名的 `ip=` 与取流出口不一致时 googlevideo 会 403（实测约 1/5 次波动）→ 由第 6 条 fallback 兜住。
- 闸门：`tools/test/kernel-contract.test.js` 按 JSON↔crate 比对 revision，无需新增结构项。
