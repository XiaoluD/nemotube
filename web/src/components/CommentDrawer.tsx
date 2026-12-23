// CommentDrawer：播放覆盖态右侧 360px 的只读评论抽屉（P01-COMMENTS.md）
//  • 打开时 yt_comments_list({vid, sort})；回复 yt_comments_replies({vid, cid})
//  • 失败只在抽屉内联「评论加载失败 · 重试」：不弹 ErrorPanel、不发 yt-error、不 toast、不影响播放
//  • 评论正文纯文本渲染（绝不 dangerouslySetInnerHTML），换行保留，超长折叠
//  • 并发：列表请求按 (vid, sort, seq) 丢弃旧响应；抽屉内同一时刻只允许 1 个列表/回复请求在飞
//  • App 以 key={vid} 常挂载（有 vid 即挂）：关闭抽屉只是 hidden（保留已加载页）；切视频 = key 变化重建（清空 + 迟到响应落到旧实例上自然作废）
import { useEffect, useRef, useState, type MouseEvent as ReactMouseEvent } from "react";
import { Icon } from "./Icon";
import { useStore } from "../store/store";
import { errorToastText } from "../core/errors";
import { avatarClass, fmtCommentTime, fmtCount, initialOf } from "../core/format";
import * as api from "../core/ipc";
import type { Comment, CommentSort } from "../core/types";

interface ReplyState {
  open: boolean;
  items: Comment[];
  cursor: string | null;
  loading: boolean;
  loadingMore: boolean;
  err: string | null;
}

function mergeUnique(base: Comment[], add: Comment[]): Comment[] {
  if (base.length === 0) return add;
  const seen = new Set(base.map((c) => c.cid));
  const out = [...base];
  for (const c of add) {
    if (!seen.has(c.cid)) {
      seen.add(c.cid);
      out.push(c);
    }
  }
  return out;
}

/** 粗略判断「超过 12 行」：字多或换行多 → 折叠，给「展开」。 */
function isLong(text: string): boolean {
  if (text.length > 220) return true;
  let lines = 1;
  for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) === 10) lines += 1;
  return lines > 8;
}

export function CommentDrawer({ vid, open }: { vid: string; open: boolean }) {
  const { state, actions } = useStore();
  const now = state.nowTick;

  const [sort, setSort] = useState<CommentSort>("top");
  const [items, setItems] = useState<Comment[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [total, setTotal] = useState<string | undefined>(undefined);
  /** B 站匿名每页最多 3 条且无翻页（IPC v1.7 `limited`） */
  const [limited, setLimited] = useState(false);
  const [phase, setPhase] = useState<"loading" | "ready" | "error">("loading");
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadMoreErr, setLoadMoreErr] = useState<string | null>(null);
  const [replies, setReplies] = useState<Record<string, ReplyState>>({});

  const seqRef = useRef(0);
  const listBusyRef = useRef(false);
  const replyBusyRef = useRef(false);
  const openedOnceRef = useRef(false);

  /* ────────────── 列表（首页 / 切排序 / 重试 / 加载更多） ────────────── */

  const fetchList = async (nextSort: CommentSort, mode: "replace" | "more", cursorArg?: string): Promise<void> => {
    // 同一时刻只允许 1 个在飞请求：加载更多时若有请求在飞（列表或回复）→ 忽略本次点击
    if (mode === "more" && (listBusyRef.current || replyBusyRef.current)) return;
    const seq = ++seqRef.current;
    listBusyRef.current = true;
    if (mode === "replace") {
      setPhase("loading");
      setItems([]);
      setCursor(null);
      setTotal(undefined);
      setLimited(false);
      setLoadingMore(false);
      setLoadMoreErr(null);
    } else {
      setLoadingMore(true);
      setLoadMoreErr(null);
    }
    const r = cursorArg ? await api.ytCommentsList({ vid, sort: nextSort, cursor: cursorArg }) : await api.ytCommentsList({ vid, sort: nextSort });
    if (seq !== seqRef.current) return; // 旧响应（切排序 / 重试 / 卸载）→ 丢弃
    listBusyRef.current = false;
    if (mode === "replace") {
      if (!r.ok) {
        setPhase("error");
        return;
      }
      setItems(r.value.items);
      setCursor(r.value.cursor);
      setTotal(r.value.total);
      setLimited(!!r.value.limited);
      setPhase("ready");
      return;
    }
    setLoadingMore(false);
    if (!r.ok) {
      setLoadMoreErr(errorToastText(r.error));
      return;
    }
    setItems((prev) => mergeUnique(prev, r.value.items));
    setCursor(r.value.cursor);
  };

  /* ────────────── 回复（展开 / 加载更多回复） ────────────── */

  const fetchReplies = async (cid: string, cursorArg?: string): Promise<void> => {
    if (replyBusyRef.current || listBusyRef.current) return;
    replyBusyRef.current = true;
    setReplies((prev) => {
      const cur: ReplyState = prev[cid] ?? { open: true, items: [], cursor: null, loading: false, loadingMore: false, err: null };
      return { ...prev, [cid]: { ...cur, open: true, loading: !cursorArg, loadingMore: !!cursorArg, err: null } };
    });
    const r = cursorArg ? await api.ytCommentsReplies({ vid, cid, cursor: cursorArg }) : await api.ytCommentsReplies({ vid, cid });
    replyBusyRef.current = false;
    if (!r.ok) {
      const msg = errorToastText(r.error);
      setReplies((prev) => {
        const cur = prev[cid];
        if (!cur) return prev;
        return { ...prev, [cid]: { ...cur, loading: false, loadingMore: false, err: msg } };
      });
      return;
    }
    setReplies((prev) => {
      const cur = prev[cid];
      if (!cur) return prev;
      return {
        ...prev,
        [cid]: {
          ...cur,
          items: cursorArg ? mergeUnique(cur.items, r.value.items) : r.value.items,
          cursor: r.value.cursor,
          loading: false,
          loadingMore: false,
          err: null,
        },
      };
    });
  };

  const collapseReplies = (cid: string): void => {
    setReplies((prev) => {
      const cur = prev[cid];
      if (!cur) return prev;
      return { ...prev, [cid]: { ...cur, open: false, err: null } };
    });
  };

  /* ────────────── 生命周期：首次打开才请求首页；关闭不卸载（保留已加载页）；切视频由 App 的 key 换新实例 ────────────── */

  useEffect(() => {
    if (open && !openedOnceRef.current) {
      openedOnceRef.current = true;
      void fetchList("top", "replace");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  useEffect(
    () => () => {
      // 卸载：作废所有在飞响应（迟到响应按 seq 丢弃），释放并发闸
      seqRef.current += 1;
      listBusyRef.current = false;
      replyBusyRef.current = false;
    },
    [],
  );

  const onSort = (next: CommentSort): void => {
    if (next === sort) return;
    setSort(next);
    // 清空 items + cursor（不碰 replies 缓存），重新请求第一页
    void fetchList(next, "replace");
  };

  // 契约 §5 反馈层级：抽屉（scrim 100）内的动作反馈就地做（.c-copy 自身切「已复制」约 1.5s），不走全局 toast（会被抽屉挡住）
  const copyComment = async (text: string): Promise<boolean> => {
    try {
      const p = navigator.clipboard?.writeText(text);
      if (!p) return false; // 非安全上下文 / 无权限：静默失败
      await p;
      return true;
    } catch {
      return false; // 写不进去：静默失败
    }
  };

  const onScrimDown = (e: ReactMouseEvent<HTMLDivElement>): void => {
    // 点遮罩（抽屉外侧）关闭；点抽屉内部不关 —— 关闭走 ✕ / Esc / 再点「评论」，统一走 closeDrawer("comment")
    if (e.target === e.currentTarget) actions.closeDrawer("comment");
  };

  return (
    <div className="settings-scrim" hidden={!open} onMouseDown={onScrimDown}>
      <aside className="settings drawer" role="dialog" aria-label="评论">
        <div className="settings-head">
          <h2 className="settings-title">评论</h2>
          <span className="c-total" title={total ?? "评论数未知"}>
            {total ?? "评论"}
          </span>
          <div className="seg c-sort" role="group" aria-label="评论排序">
            <button type="button" className={sort === "top" ? "on" : ""} aria-pressed={sort === "top"} onClick={() => onSort("top")} title="按热门排序">
              热门
            </button>
            <button type="button" className={sort === "new" ? "on" : ""} aria-pressed={sort === "new"} onClick={() => onSort("new")} title="按最新排序">
              最新
            </button>
          </div>
          <button
            type="button"
            className="iconbtn"
            onClick={() => actions.closeDrawer("comment")}
            aria-label="关闭评论"
            title="关闭（Esc）"
          >
            <Icon name="close" size={16} />
          </button>
        </div>

        <div className="settings-body c-body">
        {phase === "loading" && (
          <div className="c-skel" aria-busy="true" aria-label="评论加载中">
            {Array.from({ length: 5 }, (_, i) => (
              <div className="c-skel-row" key={i}>
                <span className="sk sk-av" />
                <span className="sk-lines">
                  <span className="sk sk-s" />
                  <span className="sk sk-t" />
                  <span className="sk sk-m" />
                </span>
              </div>
            ))}
          </div>
        )}

        {phase === "error" && (
          <div className="c-error" role="alert">
            <Icon name="alert" size={16} />
            <span>评论加载失败</span>
            <span className="dot-sep">·</span>
            <button type="button" className="btn btn-sm" onClick={() => void fetchList(sort, "replace")}>
              重试
            </button>
          </div>
        )}

        {phase === "ready" && (
          <>
            {limited ? (
              <div className="c-limited" role="note">
                <Icon name="info" size={14} />
                <span>B 站匿名接口每页最多 3 条评论 · 查看全部请复制链接到 B 站打开</span>
              </div>
            ) : null}
            {items.length === 0 ? (
              <div className="c-empty">
                <Icon name="comment" size={24} />
                <b>还没有评论</b>
                <span>这条视频暂时没有可显示的评论</span>
              </div>
            ) : (
              <ul className="c-list">
                {items.map((c) => (
                  <li key={c.cid}>
                    <CommentItem c={c} now={now} onCopy={copyComment} />
                    <RepliesSection
                      c={c}
                      rs={replies[c.cid]}
                      now={now}
                      noReplies={vid.startsWith("dy:")}
                      onExpand={() => void fetchReplies(c.cid)}
                      onMore={(cur) => void fetchReplies(c.cid, cur)}
                      onCollapse={() => collapseReplies(c.cid)}
                      onCopy={copyComment}
                    />
                  </li>
                ))}
              </ul>
            )}

            {items.length > 0 && (
              <div className="c-more">
                {cursor !== null ? (
                  <>
                    {loadMoreErr && (
                      <div className="c-inline-err" role="alert">
                        <span>加载更多失败：{loadMoreErr}</span>
                      </div>
                    )}
                    <button
                      type="button"
                      className="btn c-more-btn"
                      onClick={() => void fetchList(sort, "more", cursor)}
                      disabled={loadingMore}
                      aria-busy={loadingMore}
                    >
                      {loadingMore ? (
                        <>
                          <span className="spinner sm" aria-hidden="true" />
                          加载中…
                        </>
                      ) : loadMoreErr ? (
                        "重试加载更多"
                      ) : (
                        "加载更多"
                      )}
                    </button>
                  </>
                ) : limited ? null : (
                  <div className="c-end">没有更多了</div>
                )}
              </div>
            )}
          </>
        )}
        </div>
      </aside>
    </div>
  );
}

/* ══════════════ 单条评论 ══════════════ */

function CommentItem({ c, now, onCopy, small }: { c: Comment; now: number; onCopy: (text: string) => Promise<boolean>; small?: boolean }) {
  const [expanded, setExpanded] = useState(false);
  const [copied, setCopied] = useState(false);
  const copyTimerRef = useRef<number | null>(null);
  const long = !small && isLong(c.text);
  const time = c.published_at > 0 ? fmtCommentTime(c.published_at, now) : "";

  useEffect(
    () => () => {
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
    },
    [],
  );

  const onCtx = (e: ReactMouseEvent<HTMLElement>): void => {
    e.preventDefault();
    void onCopy(c.text);
  };

  // 就地反馈：复制成功 → 按钮自身切「已复制」约 1.5s 再还原（契约 §5：动作级反馈就地，不弹全局 toast）
  const onCopyClick = (): void => {
    void onCopy(c.text).then((ok) => {
      if (!ok) return; // 失败仍静默
      setCopied(true);
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = window.setTimeout(() => {
        setCopied(false);
        copyTimerRef.current = null;
      }, 1500);
    });
  };

  return (
    <article className={`c-item${small ? " c-reply" : ""}`} onContextMenu={onCtx} title="右键：复制评论文字">
      <span className={`av ${avatarClass(c.author)}${small ? " av-sm" : ""}`} aria-hidden="true">
        {initialOf(c.author)}
      </span>
      <div className="c-main">
        <div className="c-meta">
          {c.hearted && (
            <span className="c-heart" title="作者赞过">
              <Icon name="heart" size={12} />
              作者
            </span>
          )}
          <span className="c-author">{c.author}</span>
          {c.pinned && <span className="c-pin">置顶</span>}
          {time && (
            <>
              <span className="dot-sep">·</span>
              <span className="c-time">{time}</span>
            </>
          )}
          {c.likes > 0 && (
            <span className="c-likes" title={`${c.likes} 个赞`} aria-label={`${c.likes} 个赞`}>
              <Icon name="heart" size={12} />
              {fmtCount(c.likes)}
            </span>
          )}
        </div>
        <div className={`c-text${long && !expanded ? " clamp" : ""}`}>{c.text}</div>
        {long && (
          <button type="button" className="c-toggle" onClick={() => setExpanded((v) => !v)} aria-expanded={expanded}>
            {expanded ? "收起" : "展开"}
          </button>
        )}
        {!small && (
          <div className="c-acts">
            <button
              type="button"
              className={`c-copy${copied ? " on" : ""}`}
              onClick={onCopyClick}
              title={copied ? "已复制" : "复制评论文字"}
              aria-label={copied ? "已复制" : "复制评论文字"}
            >
              <Icon name={copied ? "check" : "copy"} size={12} />
              {copied ? "已复制" : "复制"}
            </button>
          </div>
        )}
      </div>
    </article>
  );
}

/* ══════════════ 回复区（预览 ≤3 条 → 展开 / 翻页 / 收起） ══════════════ */

function RepliesSection({
  c,
  rs,
  now,
  noReplies,
  onExpand,
  onMore,
  onCollapse,
  onCopy,
}: {
  c: Comment;
  rs: ReplyState | undefined;
  now: number;
  /** 抖音匿名回复接口为空响应 → 只展示内嵌预览，不给「展开 N 条回复」 */
  noReplies?: boolean;
  onExpand: () => void;
  onMore: (cursor: string) => void;
  onCollapse: () => void;
  onCopy: (text: string) => Promise<boolean>;
}) {
  const preview = c.replies_preview.slice(0, 3);
  if (preview.length === 0 && !rs) return null;
  const open = !!rs?.open;

  if (!open) {
    return (
      <div className="c-replies">
        {preview.map((r) => (
          <div className="c-preview" key={r.cid} title={r.text}>
            <span className={`av av-xs ${avatarClass(r.author)}`} aria-hidden="true">
              {initialOf(r.author)}
            </span>
            <span className="c-preview-a">{r.author}</span>
            <span className="c-preview-t">{r.text.replace(/\s+/g, " ")}</span>
          </div>
        ))}
        {!noReplies ? (
          <button type="button" className="c-expand" onClick={onExpand}>
            <Icon name="chevronDown" size={12} />
            展开 {preview.length} 条回复
          </button>
        ) : null}
      </div>
    );
  }

  return (
    <div className="c-replies c-replies-open">
      {rs && rs.items.length > 0 && (
        <div className="c-replies-list">
          {rs.items.map((r) => (
            <CommentItem key={r.cid} c={r} now={now} onCopy={onCopy} small />
          ))}
        </div>
      )}

      {rs?.loading && (
        <div className="c-rep-loading" role="status">
          <span className="spinner sm" aria-hidden="true" />
          加载回复…
        </div>
      )}

      {rs?.err && (
        <div className="c-inline-err" role="alert">
          <span>回复加载失败（{rs.err}）</span>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => {
              if (rs.items.length === 0) onExpand();
              else if (rs.cursor) onMore(rs.cursor);
            }}
          >
            重试
          </button>
        </div>
      )}

      {rs && !rs.loading && !rs.err && rs.items.length === 0 && <div className="c-rep-end">没有可显示的回复</div>}

      {rs && rs.items.length > 0 && !rs.err && (
        rs.cursor !== null ? (
          <button
            type="button"
            className="c-expand"
            onClick={() => {
              if (rs.cursor) onMore(rs.cursor);
            }}
            disabled={rs.loadingMore}
            aria-busy={rs.loadingMore}
          >
            {rs.loadingMore ? (
              <>
                <span className="spinner sm" aria-hidden="true" />
                加载中…
              </>
            ) : (
              "加载更多回复"
            )}
          </button>
        ) : (
          <div className="c-rep-end">没有更多回复</div>
        )
      )}

      <button type="button" className="c-expand c-collapse" onClick={onCollapse} aria-expanded={true}>
        <Icon name="chevronDown" size={12} style={{ transform: "rotate(180deg)" }} />
        收起回复
      </button>
    </div>
  );
}
