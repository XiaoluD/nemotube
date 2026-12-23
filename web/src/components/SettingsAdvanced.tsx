// SettingsAdvanced：设置视图的后三个分区（外壳/导航/搜索在 SettingsSheet.tsx）
//  网络与引擎 network：四灯（环境探测）· 代理 · yt-dlp 路径 · 重新检测 · 复制命令
//  账号 account：yt_auth_status；登录（yt_auth_login_start → 轮询 yt_auth_login_poll，user_code 原样填 device_code）· 导入订阅 · 断开账号
//  关于 about：版本 · yt_kernel_info · schema_version · 数据目录
import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { Icon } from "./Icon";
import { useStore } from "../store/store";
import { ACTION_LABEL, ACTION_PAYLOAD, errorToastText } from "../core/errors";
import { avatarClass, fmtCount, fmtDate, initialOf } from "../core/format";
import * as api from "../core/ipc";
import type { AuthLoginStartResult, BiliQrResult, BiliQrState, KernelInfo } from "../core/types";

/* ══════════════ 网络与引擎 ══════════════ */

interface Lamp {
  key: string;
  name: string;
  state: "ok" | "bad" | "unknown";
  value: string;
  note: string;
}

export function NetworkTab() {
  const { state, actions } = useStore();
  const probe = state.probe;
  const tube = state.settings.tube;
  const hasProxy = tube.proxy.trim() !== "";

  const [proxy, setProxy] = useState(tube.proxy);
  const [ytdlp, setYtdlp] = useState(tube.ytdlp_path);
  const [pErr, setPErr] = useState<string | null>(null);
  const [testing, setTesting] = useState(false);

  // 设置被别处改动（yt-probe-changed / refreshSettings）时同步草稿
  useEffect(() => setProxy(tube.proxy), [tube.proxy]);
  useEffect(() => setYtdlp(tube.ytdlp_path), [tube.ytdlp_path]);

  const commitProxy = (): void => {
    const v = proxy.trim();
    if (v !== "" && !/^https?:\/\/\S+$/i.test(v)) {
      setPErr("代理地址需以 http:// 或 https:// 开头；留空表示直连");
      return;
    }
    setPErr(null);
    if (v === tube.proxy) return;
    void actions.patchTube({ proxy: v }).then((ok) => {
      if (ok) actions.toast(v ? "已保存代理设置" : "已关闭代理（直连）", { kind: "ok" });
    });
  };

  const commitYtdlp = (): void => {
    const v = ytdlp.trim();
    if (v === tube.ytdlp_path) return;
    void actions.patchTube({ ytdlp_path: v }).then((ok) => {
      if (ok) actions.toast(v ? "已保存 yt-dlp 路径" : "已恢复自动查找 yt-dlp", { kind: "ok" });
    });
  };

  const onEnter = (e: ReactKeyboardEvent<HTMLInputElement>, fn: () => void): void => {
    if (e.key === "Enter") {
      e.preventDefault();
      fn();
    }
  };

  const lamps: Lamp[] = [
    {
      key: "ytdlp",
      name: "yt-dlp",
      state: !probe ? "unknown" : probe.ytdlp.ok ? "ok" : "bad",
      value: !probe ? "检测中…" : probe.ytdlp.ok ? `v${probe.ytdlp.version || "ok"}` : "未找到",
      note: !probe ? "" : probe.ytdlp.ok ? probe.ytdlp.path : "可复制下面的安装命令",
    },
    {
      key: "mpv",
      name: "mpv / libmpv",
      state: !probe ? "unknown" : probe.mpv.ok ? "ok" : "bad",
      value: !probe ? "检测中…" : probe.mpv.ok ? "可用" : "不可用",
      note: "播放内核（独立窗口输出画面）",
    },
    {
      key: "kernel",
      name: "内核 kernel",
      state: !probe ? "unknown" : "ok",
      value: !probe ? "检测中…" : `v${probe.kernel.version} · 协议 ${probe.kernel.contract}`,
      note: "宿主桥协议版本",
    },
    {
      key: "proxy",
      name: "代理 preflight",
      state: !probe ? "unknown" : probe.proxy.ok ? "ok" : "bad",
      value: !probe
        ? "检测中…"
        : !hasProxy
          ? probe.proxy.ok
            ? "直连 · 可达"
            : "直连失败"
          : probe.proxy.ok
            ? `连通 · ${probe.proxy.ms}ms`
            : "代理不通",
      note: hasProxy ? tube.proxy : "未配置代理（直连）",
    },
  ];

  const onRetest = async (): Promise<void> => {
    setTesting(true);
    await actions.reprobe();
    setTesting(false);
  };

  const copyKeys: ("copy_install_cmd" | "copy_upgrade_cmd" | "copy_log_path")[] = ["copy_install_cmd", "copy_upgrade_cmd", "copy_log_path"];

  return (
    <>
      <section className="settings-section">
        <h3 className="section-label">环境四灯</h3>
        <div className="row row-col">
          <p className="set-p">yt-dlp / mpv / 内核 / 代理的探测结果。改代理或 yt-dlp 路径后会自动刷新。</p>
          <div className="lamps" role="list" aria-label="环境检测结果">
            {lamps.map((l) => (
              <div className={`lamp lamp-${l.state}`} role="listitem" key={l.key} title={l.note ? `${l.name}：${l.value}\n${l.note}` : `${l.name}：${l.value}`}>
                <span className="lamp-dot" aria-hidden="true" />
                <div className="lamp-main">
                  <span className="lamp-name">{l.name}</span>
                  <b className="lamp-val">{l.value}</b>
                  {l.note && <span className="lamp-note">{l.note}</span>}
                </div>
                <span className="sr-only">{l.state === "ok" ? "正常" : l.state === "bad" ? "异常" : "检测中"}</span>
              </div>
            ))}
          </div>
          <div className="row-btns">
            <button type="button" className="btn" onClick={() => void onRetest()} disabled={testing} aria-busy={testing}>
              {testing ? <span className="spinner sm" aria-hidden="true" /> : <Icon name="refresh" size={14} />}
              {testing ? "检测中…" : "重新检测"}
            </button>
          </div>
        </div>
      </section>

      <section className="settings-section">
        <h3 className="section-label">代理</h3>
        <div className="row row-col">
          <label className="field">
            <span className="field-label">代理地址</span>
            <input
              className="input"
              value={proxy}
              onChange={(e) => {
                setProxy(e.target.value);
                if (pErr) setPErr(null);
              }}
              onBlur={commitProxy}
              onKeyDown={(e) => onEnter(e, commitProxy)}
              placeholder="http://127.0.0.1:7890（留空 = 直连）"
              aria-label="代理地址"
              aria-invalid={!!pErr}
              aria-describedby={pErr ? "proxy-err" : "proxy-hint"}
              autoComplete="off"
              autoCorrect="off"
              autoCapitalize="off"
              spellCheck={false}
            />
          </label>
          {pErr && (
            <div className="form-err" id="proxy-err" role="alert">
              <Icon name="alert" size={14} />
              <span>{pErr}</span>
            </div>
          )}
          <p className="set-p" id="proxy-hint">
            仅支持 http:// 或 https:// 代理；留空表示直连。改完失焦或回车即保存。
          </p>
        </div>
      </section>

      <section className="settings-section">
        <h3 className="section-label">yt-dlp 路径</h3>
        <div className="row row-col">
          <label className="field">
            <span className="field-label">可执行文件路径</span>
            <input
              className="input mono"
              value={ytdlp}
              onChange={(e) => setYtdlp(e.target.value)}
              onBlur={commitYtdlp}
              onKeyDown={(e) => onEnter(e, commitYtdlp)}
              placeholder="留空 = 自动在 PATH 里查找"
              aria-label="yt-dlp 路径"
              aria-describedby="ytdlp-hint"
              autoComplete="off"
              autoCorrect="off"
              autoCapitalize="off"
              spellCheck={false}
            />
          </label>
          <p className="set-p" id="ytdlp-hint">
            例如 /opt/homebrew/bin/yt-dlp。找不到 yt-dlp 时会提示缺失，可用下面的命令安装。
          </p>
        </div>
      </section>

      <section className="settings-section">
        <h3 className="section-label">快捷命令</h3>
        <div className="row row-col">
          <div className="cmd-list">
            {copyKeys.map((k) => (
              <div className="cmd-row" key={k}>
                <code className="cmd-code">{ACTION_PAYLOAD[k]?.text ?? ""}</code>
                <button type="button" className="btn btn-sm" onClick={() => actions.handleAction(k)} title={ACTION_PAYLOAD[k]?.toast}>
                  <Icon name="copy" size={12} />
                  {ACTION_LABEL[k]}
                </button>
              </div>
            ))}
          </div>
        </div>
      </section>
    </>
  );
}

/* ══════════════ 账号（标准档） ══════════════ */

type LoginPhase = "idle" | "starting" | "waiting" | "error";

export function AccountTab() {
  const { state, actions } = useStore();
  const { auth } = state;

  const [login, setLogin] = useState<AuthLoginStartResult | null>(null);
  const [phase, setPhase] = useState<LoginPhase>("idle");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState<"idle" | "import">("idle");

  // 卸载（关设置 / 切分区）时取消未完成的登录会话
  const phaseRef = useRef<LoginPhase>(phase);
  phaseRef.current = phase;
  const loginRef = useRef<AuthLoginStartResult | null>(login);
  loginRef.current = login;
  useEffect(
    () => () => {
      if (phaseRef.current === "waiting" && loginRef.current) void api.ytAuthCancel();
    },
    [],
  );

  const startLogin = async (): Promise<void> => {
    setErr("");
    setPhase("starting");
    const r = await api.ytAuthLoginStart();
    if (!r.ok) {
      setErr(errorToastText(r.error));
      setPhase("error");
      return;
    }
    setLogin(r.value);
    setPhase("waiting");
  };

  const cancelLogin = async (): Promise<void> => {
    setLogin(null);
    setPhase("idle");
    setErr("");
    await api.ytAuthCancel();
  };

  /* 弹层轮询：间隔取 start 返回的 interval；slow_down 每次 +5s；终态 success / expired / failed 或命令失败都停 */
  useEffect(() => {
    if (!login || phase !== "waiting") return;
    let cancelled = false;
    let timer = 0;
    let delay = Math.max(1, login.interval) * 1000;

    const tick = async (): Promise<void> => {
      // IPC 缺口兜底：yt_auth_login_poll 入参名为 device_code，但 start 只回 user_code → 原样传入（后端按原值处理）
      const r = await api.ytAuthLoginPoll(login.user_code);
      if (cancelled) return;
      if (!r.ok) {
        setLogin(null);
        setPhase("error");
        setErr(errorToastText(r.error));
        return;
      }
      switch (r.value.state) {
        case "success": {
          const name = r.value.account?.name ?? "YouTube 账号";
          setLogin(null);
          setPhase("idle");
          setErr("");
          await actions.afterLogin(name);
          return;
        }
        case "pending":
          timer = window.setTimeout(() => void tick(), delay);
          return;
        case "slow_down":
          delay += 5000;
          timer = window.setTimeout(() => void tick(), delay);
          return;
        case "expired":
          setLogin(null);
          setPhase("error");
          setErr("登录码已过期，请重新获取");
          return;
        case "failed":
        default:
          setLogin(null);
          setPhase("error");
          setErr("YouTube 没有确认这次授权，请重试");
          return;
      }
    };

    timer = window.setTimeout(() => void tick(), delay);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [login, phase, actions]);

  /* ── 已登录 ── */
  if (auth.logged_in && auth.account) {
    const a = auth.account;
    return (
      <section className="settings-section">
        <h3 className="section-label">
          YouTube 账号 <span className="tag-std">标准档</span>
        </h3>
        <div className="row row-col">
          <div className="acct-card">
            <span className={`av av-lg ${avatarClass(a.name)}`} aria-hidden="true">
              {initialOf(a.name)}
            </span>
            <div className="acct-meta">
              <b>{a.name}</b>
              <span className="mono">{a.account_id}</span>
              <span>{a.expires_at > 0 ? `凭据有效至 ${fmtDate(a.expires_at)}` : "凭据到期时间未知"}</span>
            </div>
            <span className="chip chip-ok">
              <Icon name="check" size={12} />
              已登录
            </span>
          </div>
          <p className="set-p">标准档功能：导入订阅频道、点赞、稍后观看。订阅更新、播放与评论不依赖账号。</p>
          <div className="row-btns">
            <button
              type="button"
              className="btn ok"
              disabled={busy !== "idle"}
              aria-busy={busy === "import"}
              onClick={() => {
                setBusy("import");
                void actions.importSubs().finally(() => setBusy("idle"));
              }}
            >
              {busy === "import" ? (
                <>
                  <span className="spinner sm" aria-hidden="true" />
                  导入中…
                </>
              ) : (
                <>
                  <Icon name="plus" size={14} />
                  导入订阅频道（最多 200 个）
                </>
              )}
            </button>
            <button
              type="button"
              className="btn"
              disabled={busy !== "idle"}
              onClick={() =>
                actions.askConfirm({
                  title: "断开 YouTube 账号？",
                  body: "断开后导入订阅、点赞、稍后观看不可用；订阅库、历史与收藏保留。",
                  confirmLabel: "断开账号",
                  danger: true,
                  onConfirm: () => {
                    void actions.logout();
                  },
                })
              }
            >
              <Icon name="logout" size={14} />
              断开账号
            </button>
          </div>
          <p className="set-note">断开账号会清掉本机保存的凭据，不删除任何订阅数据。</p>
        </div>
      </section>
    );
  }

  /* ── 未登录 ── */
  return (
    <section className="settings-section">
      <h3 className="section-label">
        YouTube 账号 <span className="tag-std">标准档</span>
      </h3>
      <div className="row row-col">
        <p className="set-p">登录后可：导入你订阅的频道、点赞、加入稍后观看。订阅更新、播放、评论都不需要登录。</p>

        {phase === "idle" && (
          <div className="acct-login">
            <button type="button" className="btn ok" onClick={() => void startLogin()}>
              <Icon name="user" size={14} />
              登录 YouTube 账号
            </button>
            <span className="hint">设备码流程：点登录后显示登录码，再到浏览器打开验证地址输入；登录一次后本机保持登录。</span>
          </div>
        )}

        {phase === "starting" && (
          <div className="acct-login" role="status">
            <span className="spinner sm" aria-hidden="true" />
            正在获取登录码…
          </div>
        )}

        {phase === "waiting" && login && (
          <div className="device-box" role="status" aria-live="polite">
            <div className="device-step">
              <span className="device-n">1</span>
              <span>
                在浏览器打开：<code className="device-url">{login.verification_url}</code>
              </span>
              <button type="button" className="btn btn-sm btn-ghost" onClick={() => void actions.copyText(login.verification_url, "已复制验证地址")}>
                <Icon name="copy" size={12} />
                复制
              </button>
            </div>
            <div className="device-step">
              <span className="device-n">2</span>
              <span>输入下面的登录码：</span>
            </div>
            <div className="device-code-row">
              <code className="device-code" aria-label={`登录码 ${login.user_code}`}>
                {login.user_code}
              </code>
              <button type="button" className="btn btn-sm" onClick={() => void actions.copyText(login.user_code, "已复制登录码")}>
                <Icon name="copy" size={12} />
                复制登录码
              </button>
            </div>
            <div className="device-wait">
              <span className="spinner sm" aria-hidden="true" />
              等待授权…（每 {Math.max(1, login.interval)}s 自动检查一次，{Math.max(1, Math.round(login.expires_in / 60))} 分钟内有效）
            </div>
            <div>
              <button type="button" className="btn btn-ghost" onClick={() => void cancelLogin()}>
                取消登录
              </button>
            </div>
          </div>
        )}

        {phase === "error" && (
          <div className="form-err form-err-block" role="alert">
            <Icon name="alert" size={14} />
            <span>登录失败：{err}</span>
            <button type="button" className="btn btn-sm" onClick={() => void startLogin()}>
              重新登录
            </button>
          </div>
        )}

        {phase !== "waiting" && phase !== "starting" && (
          <p className="set-note">账号登录的后端目前是占位实现，点登录后可能直接返回失败；失败原因会显示在这里，不影响播放、订阅与评论。</p>
        )}
      </div>
    </section>
  );
}

/* ══════════════ 关于 ══════════════ */

export function AboutTab() {
  const { state, actions } = useStore();
  const info = state.kernelInfo;
  const [local, setLocal] = useState<KernelInfo | null>(null);

  useEffect(() => {
    if (info) return;
    let alive = true;
    void api.ytKernelInfo().then((r) => {
      if (alive && r.ok) setLocal(r.value);
    });
    return () => {
      alive = false;
    };
  }, [info]);

  const k = info ?? local;

  return (
    <>
      <section className="settings-section">
        <h3 className="section-label">NemoTube</h3>
        <div className="row row-col">
          <p className="set-p">macOS 上的 YouTube 客户端：订阅聚合 · 无广告播放（mpv / libmpv）· 只读评论。</p>
          <div className="kv-table">
            <div>
              <span>版本</span>
              <b>v0.1.0</b>
            </div>
            <div>
              <span>内核版本</span>
              <b>{k?.version ?? "—"}</b>
            </div>
            <div>
              <span>协议版本</span>
              <b>{k?.contract ?? "—"}</b>
            </div>
            <div>
              <span>命令数 / 事件数</span>
              <b>{k ? `${k.ops} / ${k.events}` : "—"}</b>
            </div>
            <div>
              <span>设置格式版本</span>
              <b>v{state.settings.schema_version}</b>
            </div>
            <div>
              <span>数据目录</span>
              <b className="mono">~/Library/Application Support/top.wusi321.nemotube/</b>
            </div>
          </div>
        </div>
      </section>

      <section className="settings-section">
        <h3 className="section-label">维护</h3>
        <div className="row row-col">
          <div className="row-btns">
            <button
              type="button"
              className="btn"
              onClick={() => {
                void actions.refreshSettings();
              }}
            >
              <Icon name="refresh" size={14} />
              重新读取设置
            </button>
            <button type="button" className="btn" onClick={() => void actions.reprobe()}>
              <Icon name="link" size={14} />
              重新探测环境
            </button>
            <button type="button" className="btn" onClick={() => actions.handleAction("copy_log_path")}>
              <Icon name="copy" size={14} />
              复制日志路径
            </button>
          </div>
          <p className="set-note">所有数据只保存在本机。键盘快捷键一览见「快捷键」页，按 ? 也可随时查看。</p>
        </div>
      </section>
    </>
  );
}


/* ══════════════ 分平台账号（B站 / 抖音 · P4：扫码 + Cookie / 内置登录窗 + Cookie） ══════════════ */

const BILI_POLL_MS = 2000;
const DY_POLL_MS = 1500;

/** 二维码矩阵（cells 每行 '1'/'0'）→ 单条 SVG path（黑块白底，保证任何主题下都能扫）。 */
function qrPath(qr: BiliQrResult): string {
  let d = "";
  qr.cells.forEach((row, r) => {
    for (let c = 0; c < row.length; c++) {
      if (row[c] === "1") d += `M${c} ${r}h1v1h-1z`;
    }
  });
  return d;
}

/** 当前平台非 YouTube 时挂载：真实 B站 / 抖音 账号（扫码 / 内置登录窗 / Cookie 备选；凭据本机 0600） */
export function PlatformAccountTab({ platform }: { platform: "bili" | "douyin" }) {
  const { state, actions } = useStore();
  const label = platform === "bili" ? "B站" : "抖音";
  const auth = platform === "bili" ? state.platAuth.bili : state.platAuth.dy;

  const [qr, setQr] = useState<BiliQrResult | null>(null);
  const [qrState, setQrState] = useState<BiliQrState | "">("");
  const [qrMsg, setQrMsg] = useState("");
  const [qrBusy, setQrBusy] = useState(false);
  const [cookie, setCookie] = useState("");
  const [cookieBusy, setCookieBusy] = useState(false);
  const [err, setErr] = useState("");
  const [showCookie, setShowCookie] = useState(false);
  const [webBusy, setWebBusy] = useState(false);
  const [webWaiting, setWebWaiting] = useState(false);
  const [webMsg, setWebMsg] = useState("");

  /* 登录成功统一收口：刷本机登录态 → 清本地流程状态 → toast */
  const afterLogin = async (name: string): Promise<void> => {
    await actions.refreshPlatAuth();
    setQr(null);
    setQrState("");
    setQrMsg("");
    setWebWaiting(false);
    setWebMsg("");
    setCookie("");
    setErr("");
    actions.toast(`已登录 ${label}：${name}`, { kind: "ok" });
  };

  /* ── B 站：生成二维码（纯 Rust 编好的矩阵）→ 每 2s 轮询状态 ── */
  const startBiliQr = async (): Promise<void> => {
    setErr("");
    setQrBusy(true);
    const r = await api.ytBiliQrGenerate();
    setQrBusy(false);
    if (!r.ok) {
      setErr(errorToastText(r.error));
      return;
    }
    setQr(r.value);
    setQrState("waiting");
    setQrMsg("请使用哔哩哔哩 App 扫码登录");
  };

  const biliKey = qr?.qrcode_key ?? "";
  const biliPolling = platform === "bili" && !!biliKey && (qrState === "waiting" || qrState === "scanned");
  useEffect(() => {
    if (!biliPolling) return;
    let cancelled = false;
    let timer = 0;
    const tick = async (): Promise<void> => {
      const r = await api.ytBiliQrPoll(biliKey);
      if (cancelled) return;
      if (!r.ok) {
        // 轮询偶发出错（网络抖动 / 代理瞬断）不收起二维码：保留面板 + 显示原因 + 2 秒后自动重试
        setErr(errorToastText(r.error));
        timer = window.setTimeout(() => void tick(), BILI_POLL_MS);
        return;
      }
      setErr("");
      setQrMsg(r.value.message);
      if (r.value.state === "confirmed") {
        await afterLogin(r.value.account?.name ?? "B站账号");
        return;
      }
      setQrState(r.value.state);
      if (r.value.state === "expired") return;
      timer = window.setTimeout(() => void tick(), BILI_POLL_MS);
    };
    timer = window.setTimeout(() => void tick(), BILI_POLL_MS);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
    // afterLogin 只依赖稳定引用（actions / setState），不随渲染重建轮询
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [biliPolling, biliKey]);

  /* ── 抖音：内置登录窗（label dy-login）→ 每 1.5s 读窗内 cookie，成功后后端自动关窗 ── */
  const startDyWeb = async (): Promise<void> => {
    setErr("");
    setWebBusy(true);
    const r = await api.ytDyWebLoginStart();
    setWebBusy(false);
    if (!r.ok) {
      setErr(errorToastText(r.error));
      return;
    }
    setWebWaiting(true);
    setWebMsg("登录窗口已打开，请在弹出的窗口中登录抖音（登录成功自动关闭）");
  };

  useEffect(() => {
    if (platform !== "douyin" || !webWaiting) return;
    let cancelled = false;
    let timer = 0;
    const tick = async (): Promise<void> => {
      const r = await api.ytDyLoginPoll();
      if (cancelled) return;
      if (!r.ok) {
        setWebWaiting(false);
        setErr(errorToastText(r.error));
        return;
      }
      setWebMsg(r.value.message);
      if (r.value.state === "confirmed") {
        await afterLogin(r.value.account?.name ?? "抖音账号");
        return;
      }
      if (r.value.state === "closed") {
        setWebWaiting(false);
        return;
      }
      timer = window.setTimeout(() => void tick(), DY_POLL_MS);
    };
    timer = window.setTimeout(() => void tick(), DY_POLL_MS);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [platform, webWaiting]);

  const cookieLogin = async (): Promise<void> => {
    const text = cookie.trim();
    if (!text) {
      setErr("请先粘贴 Cookie 文本");
      return;
    }
    setErr("");
    setCookieBusy(true);
    const r = platform === "bili" ? await api.ytBiliCookieLogin(text) : await api.ytDyCookieLogin(text);
    setCookieBusy(false);
    if (!r.ok) {
      setErr(errorToastText(r.error));
      return;
    }
    await afterLogin(r.value.account?.name ?? `${label}账号`);
  };

  const doLogout = (): void => {
    actions.askConfirm({
      title: `退出 ${label} 账号？`,
      body: `退出后会删除本机保存的 ${label} 凭据（0600 文件）；第二栏的关注 / 收藏 / 稍后看 / 历史将回到匿名或本机模式，云端数据不受影响。`,
      confirmLabel: "退出登录",
      danger: true,
      onConfirm: () => {
        void (async () => {
          const r = platform === "bili" ? await api.ytBiliLogout() : await api.ytDyLogout();
          if (!r.ok) {
            actions.toast(errorToastText(r.error), { kind: "error" });
            return;
          }
          setQr(null);
          setQrState("");
          setQrMsg("");
          setWebWaiting(false);
          setWebMsg("");
          setCookie("");
          setErr("");
          await actions.refreshPlatAuth();
          actions.toast(`已退出 ${label} 账号`, { kind: "ok" });
        })();
      },
    });
  };

  /* ── 已登录 ── */
  if (auth.logged_in && auth.account) {
    const a = auth.account;
    const idLine = platform === "bili" ? `UID ${a.id}` : a.handle ? `抖音号 ${a.handle}` : `ID ${a.id}`;
    const subLine =
      platform === "bili"
        ? `Lv${a.level ?? 0}${a.vip_label ? ` · ${a.vip_label}` : ""} · 第二栏已接入关注 / 收藏 / 稍后看 / 历史`
        : `${fmtCount(a.fans ?? 0)} 粉丝 · ${fmtCount(a.following ?? 0)} 关注 · ${fmtCount(a.works ?? 0)} 作品`;
    return (
      <section className="settings-section">
        <h3 className="section-label">
          {label} 账号 <span className="tag-std">已接入</span>
        </h3>
        <div className="row row-col">
          <div className="acct-card">
            <span className={`av av-lg ${avatarClass(a.name)}`} aria-hidden="true">
              {initialOf(a.name)}
            </span>
            <div className="acct-meta">
              <b>{a.name}</b>
              <span className="mono">{idLine}</span>
              <span>{subLine}</span>
            </div>
            <span className="chip chip-ok">
              <Icon name="check" size={12} />
              已登录
            </span>
          </div>
          <p className="set-p">
            {platform === "bili"
              ? "第二栏清单：订阅 = 关注列表（点 UP 主看空间投稿）、收藏 = 收藏夹（点开看夹内视频）、稍后看、历史；观看页 / 评论等匿名接口也已带上登录态。"
              : "第二栏清单：订阅 = 关注列表、收藏 = 收藏视频、稍后看、历史（带观看进度）；推荐流 / 热榜 / 相关推荐同样带登录态请求。"}
          </p>
          <div className="row-btns">
            <button type="button" className="btn" onClick={() => void actions.refreshPlatAuth()}>
              <Icon name="refresh" size={14} />
              重新读取登录态
            </button>
            <button type="button" className="btn danger" onClick={doLogout}>
              <Icon name="logout" size={14} />
              退出登录
            </button>
          </div>
          <p className="set-note">凭据保存在本机数据目录的 {platform === "bili" ? "bili-cookies.json" : "douyin-cookies.json"}（权限 0600），不进日志、不回传，退出登录即删除。</p>
        </div>
      </section>
    );
  }

  /* ── 未登录 ── */
  return (
    <section className="settings-section">
      <h3 className="section-label">
        {label} 账号 <span className="tag-std">可登录</span>
      </h3>
      <div className="row row-col">
        <p className="set-p">
          {platform === "bili"
            ? "登录后可同步：关注列表（可点进 UP 空间投稿）、收藏夹、稍后观看、观看历史。推荐用 B 站 App 扫码；Cookie 作为备选。"
            : "登录后可同步：关注列表、收藏、稍后看、观看历史。推荐用内置登录窗口（扫码 / 手机号）；Cookie 作为备选。"}
        </p>

        {platform === "bili" ? (
          qr ? (
            <div className="plat-qr">
              <svg
                className={`plat-qr-svg${qrState === "expired" ? " plat-qr-off" : ""}`}
                viewBox={`0 0 ${qr.size || 1} ${qr.size || 1}`}
                role="img"
                aria-label="B站登录二维码"
                shapeRendering="crispEdges"
              >
                <rect width={qr.size} height={qr.size} fill="#fff" />
                <path d={qrPath(qr)} fill="#000" />
              </svg>
              <div className="plat-qr-tx" role="status" aria-live="polite">
                <b>{qrState === "expired" ? "二维码已过期" : qrState === "scanned" ? "已扫码，请在手机上确认" : "请使用哔哩哔哩 App 扫码"}</b>
                <span>{qrMsg || "打开 B 站 App → 右上角扫一扫"}</span>
                {qrState === "expired" ? (
                  <div className="row-btns">
                    <button type="button" className="btn ok" onClick={() => void startBiliQr()}>
                      <Icon name="refresh" size={14} />
                      刷新二维码
                    </button>
                  </div>
                ) : (
                  <span className="plat-qr-wait">
                    <span className="spinner sm" aria-hidden="true" />
                    每 2 秒自动检查 · 约 3 分钟内有效
                  </span>
                )}
              </div>
            </div>
          ) : (
            <div className="acct-login">
              <button type="button" className="btn ok" disabled={qrBusy} aria-busy={qrBusy} onClick={() => void startBiliQr()}>
                {qrBusy ? <span className="spinner sm" aria-hidden="true" /> : <Icon name="monitor" size={14} />}
                {qrBusy ? "正在生成二维码…" : "扫码登录 B 站"}
              </button>
              <span className="hint">推荐：用哔哩哔哩 App 扫码并在手机上确认，无需输入密码。</span>
            </div>
          )
        ) : (
          <>
            <div className="acct-login">
              <button type="button" className="btn ok" disabled={webBusy} aria-busy={webBusy} onClick={() => void startDyWeb()}>
                {webBusy ? <span className="spinner sm" aria-hidden="true" /> : <Icon name="live" size={14} />}
                {webWaiting ? "重新聚焦登录窗口" : "打开抖音登录窗口"}
              </button>
              <span className="hint">在 NemoTube 内置窗口里扫码 / 手机号登录抖音；检测到登录后自动保存凭据并关闭窗口。</span>
            </div>
            {webWaiting ? (
              <div className="device-wait" role="status" aria-live="polite">
                <span className="spinner sm" aria-hidden="true" />
                {webMsg || "请在弹出的窗口中登录抖音…（每 1.5 秒检查一次）"}
              </div>
            ) : null}
          </>
        )}

        <div className="row-btns">
          <button type="button" className="btn btn-ghost" aria-expanded={showCookie} onClick={() => setShowCookie((v) => !v)}>
            <Icon name="chevronDown" size={13} />
            {showCookie ? "收起 Cookie 登录" : "改用 Cookie 登录（备选）"}
          </button>
        </div>

        {showCookie ? (
          <div className="plat-cookie">
            <label className="field">
              <span className="field-label">
                {platform === "bili" ? "Cookie 文本（必须包含 SESSDATA 与 bili_jct）" : "Cookie 文本（必须包含 sessionid 或 sessionid_ss）"}
              </span>
              <textarea
                className="input plat-ta"
                rows={3}
                value={cookie}
                onChange={(e) => setCookie(e.target.value)}
                placeholder={platform === "bili" ? "SESSDATA=...; bili_jct=...; DedeUserID=..." : "sessionid=...; ttwid=...; ..."}
                spellCheck={false}
                autoComplete="off"
                autoCorrect="off"
                autoCapitalize="off"
                aria-label={`${label} Cookie`}
              />
            </label>
            <div className="row-btns">
              <button type="button" className="btn ok" disabled={cookieBusy || !cookie.trim()} aria-busy={cookieBusy} onClick={() => void cookieLogin()}>
                {cookieBusy ? (
                  <>
                    <span className="spinner sm" aria-hidden="true" />
                    验证中…
                  </>
                ) : (
                  <>
                    <Icon name="check" size={14} />
                    验证并登录
                  </>
                )}
              </button>
              <span className="set-note">支持 a=b; c=d、多行、Cookie-Editor 导出的 JSON 数组；后端先校验账号再落盘。</span>
            </div>
          </div>
        ) : null}

        {err ? (
          <div className="form-err form-err-block" role="alert">
            <Icon name="alert" size={14} />
            <span>{err}</span>
          </div>
        ) : null}

        <p className="set-note">
          三个平台用户体系互相独立：{label} 的关注 / 收藏 / 稍后看 / 历史登录后走账号云端；未登录时浏览与播放照常可用（匿名接口）。
        </p>
      </div>
    </section>
  );
}
