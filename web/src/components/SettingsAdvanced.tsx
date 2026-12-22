// SettingsAdvanced：设置弹层的后三个分区
//  网络与引擎 network：四灯（来自 yt_probe）· 代理 · yt-dlp 路径 · 重新检测 · 复制命令
//  账号 account：yt_auth_status；登录（yt_auth_login_start → 轮询 yt_auth_login_poll，user_code 原样填 device_code）· 导入订阅 · 断开账号
//  关于 about：yt_kernel_info · schema_version · 快捷键 · 数据目录
import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { Icon } from "./Icon";
import { useStore } from "../store/store";
import { ACTION_LABEL, ACTION_PAYLOAD, errorToastText } from "../core/errors";
import { avatarClass, fmtDate, initialOf } from "../core/format";
import * as api from "../core/ipc";
import type { AuthLoginStartResult, KernelInfo } from "../core/types";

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
      value: !probe ? "检测中…" : `v${probe.kernel.version} · ${probe.kernel.contract}`,
      note: "宿主桥契约",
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
      <h3 className="set-h">环境四灯</h3>
      <p className="set-p">来自 yt_probe：yt-dlp / mpv / 内核 / 代理。改代理或 yt-dlp 路径后后端会发 yt-probe-changed 自动刷新。</p>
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
          {testing ? "检测中…" : "重新检测（yt_probe）"}
        </button>
      </div>

      <h3 className="set-h">代理</h3>
      <label className="field">
        <span className="field-label">代理地址（tube.proxy）</span>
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
        仅支持 http:// 或 https:// 代理；留空表示直连。改完失焦或回车即保存（yt_settings_set &quot;tube&quot;）。
      </p>

      <h3 className="set-h">yt-dlp 路径</h3>
      <label className="field">
        <span className="field-label">可执行文件路径（tube.ytdlp_path）</span>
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
        例如 /opt/homebrew/bin/yt-dlp。找不到 yt-dlp 时会回 YTDLP_MISSING，可用下面的命令安装。
      </p>

      <h3 className="set-h">快捷命令</h3>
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
          await actions.refreshAuth();
          actions.toast(`已登录：${name}`, { kind: "ok" });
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
          setErr("登录码已过期（expired），请重新获取");
          return;
        case "failed":
        default:
          setLogin(null);
          setPhase("error");
          setErr("YouTube 没有确认这次授权（failed / AUTH_FAILED），请重试");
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
      <>
        <h3 className="set-h">
          YouTube 账号 <span className="tag-std">标准档</span>
        </h3>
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
            className="btn btn-brand"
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
                导入订阅频道（最多 50 个）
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
        <p className="set-note">断开账号 = yt_auth_logout：清掉本机保存的凭据，不删除任何订阅数据。</p>
      </>
    );
  }

  /* ── 未登录 ── */
  return (
    <>
      <h3 className="set-h">
        YouTube 账号 <span className="tag-std">标准档</span>
      </h3>
      <p className="set-p">
        登录后可：导入你订阅的频道（yt_account_import_subs）、点赞（yt_account_set_like）、加入稍后观看（yt_account_add_watch_later）。订阅更新、播放、评论都不需要登录。
      </p>

      {phase === "idle" && (
        <div className="acct-login">
          <button type="button" className="btn btn-brand" onClick={() => void startLogin()}>
            <Icon name="user" size={14} />
            登录 YouTube 账号
          </button>
          <span className="hint">设备码流程（TV OAuth）：点登录后显示 8 位码，再到浏览器打开验证地址输入。</span>
        </div>
      )}

      {phase === "starting" && (
        <div className="acct-login" role="status">
          <span className="spinner sm" aria-hidden="true" />
          正在获取登录码…（yt_auth_login_start）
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
            等待授权…（每 {Math.max(1, login.interval)}s 轮询 yt_auth_login_poll，{Math.max(1, Math.round(login.expires_in / 60))} 分钟内有效）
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
        <p className="set-note">M1 说明：账号登录的宿主后端目前是占位实现（M2.5 再接真引擎），点登录后可能直接返回失败（failed）；失败原因会按错误码显示在这里，不影响播放、订阅与评论。</p>
      )}
    </>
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
      <h3 className="set-h">NemoTube</h3>
      <p className="set-p">macOS 上的 YouTube 客户端：订阅聚合 · 无广告播放（mpv / libmpv）· 只读评论。M1 = P01 五区壳 + 占位后端。</p>
      <div className="kv-table">
        <div>
          <span>内核版本</span>
          <b>{k?.version ?? "—"}</b>
        </div>
        <div>
          <span>IPC 契约</span>
          <b>{k?.contract ?? "—"}</b>
        </div>
        <div>
          <span>命令数 / 事件数</span>
          <b>{k ? `${k.ops} / ${k.events}` : "—"}</b>
        </div>
        <div>
          <span>设置 schema</span>
          <b>v{state.settings.schema_version}</b>
        </div>
        <div>
          <span>数据目录</span>
          <b className="mono">~/Library/Application Support/top.wusi321.nemotube/</b>
        </div>
      </div>
      <h3 className="set-h">快捷操作</h3>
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
      <p className="set-note">
        快捷键：⌘K 搜索 · 空格 播放/暂停 · ←/→ ±10 秒 · F 全屏窗口（M1.5 起为全屏画面）· Esc 关闭 / 退出覆盖态 · ⌘⇧V 粘贴播放。所有数据只保存在本机；M1 的账号登录与部分后端命令为占位实现。
      </p>
    </>
  );
}
