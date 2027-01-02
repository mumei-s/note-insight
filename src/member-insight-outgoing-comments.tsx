import { OwnerNoteActions } from "./owner-note-actions";
import { HistoryPager } from "./insight-history-pager";
import { useEffect, useRef, useState } from "react";
import { INSIGHT_TOKEN_KEY } from "./insight-account-store";
import { notificationInstallerHref } from "./insight-update-return";
import { readSavedInsightView, removeSavedInsightView, writeSavedInsightView } from "./insight-saved-view";
import { fetchInsightResource } from "./insight-view-lifecycle";
import "./member-insight-outgoing-comments.css";

const API = "https://xxhaerjvrgmnadxjqetz.supabase.co/functions/v1/";
const PAGE_SIZE = 20;
const MAX_PAGE = 1000; // Bound enforced by insight_own_comment_history_page.
const SAVED_KIND = "outgoing-comments";
const id = (value: unknown): value is string => typeof value === "string" && /^[a-zA-Z0-9_-]{1,128}$/.test(value);
const record = (value: unknown): value is Record<string, any> => Boolean(value && typeof value === "object" && !Array.isArray(value));
const date = (value: string | null) => {
  const time = value ? new Date(value) : null;
  return time && Number.isFinite(time.getTime()) ? time.toLocaleString("ja-JP", { timeZone: "Asia/Tokyo" }) : "日時未確認";
};

type ArchiveRow = {
  id: string; articleKey: string; commentKey: string; parentKey: string | null;
  bodyPreview: string; body?: string; occurredAt: string | null;
  authorUrl: string | null; articleUrl: string | null; commentUrl: string | null;
};
type Message = { commentKey: string; parentKey: string | null; body: string; author: string | null; authorUrl?: string | null; occurredAt: string | null; isSelf: boolean };
type Detail = { row: ArchiveRow; messages: Message[] };
type Snapshot = { rows: ArchiveRow[]; details: Record<string, Detail>; hasMore: boolean };
type Permission = { enabled: boolean; activeDeviceCount: number };
const rowKey = (row: Pick<ArchiveRow, "articleKey" | "commentKey">) => `${row.articleKey}:${row.commentKey}`;

function noteUrl(value: unknown, articleKey?: string, commentKey?: string): string | null {
  if (typeof value !== "string") return null;
  try {
    const url = new URL(value);
    if (url.origin !== "https://note.com" || url.username || url.password) return null;
    if (articleKey && !new RegExp(`^/[a-zA-Z0-9_-]+/n/${articleKey}/?$`).test(url.pathname)) return null;
    if (commentKey && url.searchParams.get("c") !== commentKey) return null;
    // Only the known article/comment locator is needed, never arbitrary query data.
    url.search = commentKey ? `?c=${encodeURIComponent(commentKey)}` : "";
    url.hash = "";
    return url.href;
  } catch { return null; }
}
function parseRow(value: unknown, full = false): ArchiveRow | null {
  if (!record(value) || typeof value.id !== "string" || !value.id || !id(value.articleKey) || !id(value.commentKey) || !(value.parentKey === null || id(value.parentKey))) return null;
  if (full ? typeof value.body !== "string" || !value.body.trim() : typeof value.bodyPreview !== "string") return null;
  return {
    id: value.id, articleKey: value.articleKey, commentKey: value.commentKey, parentKey: value.parentKey,
    bodyPreview: full ? value.body.slice(0, 180) : value.bodyPreview.slice(0, 180),
    ...(full ? { body: value.body } : {}), occurredAt: typeof value.occurredAt === "string" ? value.occurredAt : null,
    authorUrl: noteUrl(value.authorUrl), articleUrl: noteUrl(value.articleUrl, value.articleKey),
    commentUrl: noteUrl(value.commentUrl, value.articleKey, value.commentKey),
  };
}
function ownMessage(row: ArchiveRow): Message {
  return { commentKey: row.commentKey, parentKey: row.parentKey, body: row.body || row.bodyPreview, author: "自分", occurredAt: row.occurredAt, isSelf: true };
}
function savedConversation(value: unknown, row: ArchiveRow, account: string): Message[] {
  const fallback = [ownMessage(row)];
  if (!record(value) || value.articleKey !== row.articleKey || !id(value.threadKey) || !Array.isArray(value.messages) || value.messages.length > 500) return fallback;
  const seen = new Set<string>(), messages: Message[] = [];
  for (const message of value.messages) {
    if (!record(message) || /^(?:削除済み|このコメントは削除されました[。.]?|コメントは削除されました[。.]?|削除されたコメント|\[deleted\]|\[removed\])$/i.test(String(message.body || "").trim()) || !id(message.commentKey) || !(message.parentKey === null || id(message.parentKey)) || typeof message.body !== "string" || !message.body.trim() || seen.has(message.commentKey)) continue;
    seen.add(message.commentKey);
    messages.push({ commentKey: message.commentKey, parentKey: message.parentKey, body: message.body,
      author: typeof message.author === "string" ? message.author : null, authorUrl: noteUrl(message.authorUrl),
      occurredAt: typeof message.occurredAt === "string" ? message.occurredAt : null,
      isSelf: message.commentKey === row.commentKey || (message.isSelf === true && noteUrl(message.authorUrl) === `https://note.com/${account}`) });
  }
  const anchor = messages.find(message => message.commentKey === row.commentKey);
  const root = messages.find(message => message.commentKey === value.threadKey);
  if (!anchor || anchor.parentKey !== row.parentKey || (root && root.parentKey !== null)) return fallback;
  const linked = new Set<string>([value.threadKey]);
  for (let pass = 0; pass < messages.length; pass++) for (const message of messages) if (message.parentKey && linked.has(message.parentKey)) linked.add(message.commentKey);
  if (!linked.has(row.commentKey)) return fallback;
  return messages.filter(message => linked.has(message.commentKey)).map(message => message.commentKey === row.commentKey ? ownMessage(row) : message)
    .sort((a, b) => (Date.parse(a.occurredAt || "") || 0) - (Date.parse(b.occurredAt || "") || 0) || a.commentKey.localeCompare(b.commentKey));
}
function retainConversation(previous: Message[] | undefined, incoming: Message[], row: ArchiveRow) {
  // A deleted or temporarily absent reply must not erase its already verified
  // display copy. Never join messages with a conflicting exact parent identity.
  const merged = new Map((previous || []).map(message => [message.commentKey, message]));
  for (const message of incoming) {
    const saved = merged.get(message.commentKey);
    if (!saved || saved.parentKey === message.parentKey) merged.set(message.commentKey, message);
  }
  merged.set(row.commentKey, ownMessage(row));
  const order = (a: Message, b: Message) => (Date.parse(a.occurredAt || "") || 0) - (Date.parse(b.occurredAt || "") || 0) || a.commentKey.localeCompare(b.commentKey);
  const replies = [...merged.values()].filter(message => message.commentKey !== row.commentKey).sort(order).slice(-499);
  return [ownMessage(row), ...replies].sort(order);
}
function ownedRow(row: ArchiveRow, account: string) {
  return row.id === `${account}:${row.articleKey}:${row.commentKey}` && row.authorUrl === `https://note.com/${account}`;
}
function readSnapshot(account: string, token: string) {
  const saved = readSavedInsightView<Snapshot>(SAVED_KIND, { account, token }), value = saved?.value;
  if (!saved || !value || !Array.isArray(value.rows) || value.rows.length > PAGE_SIZE || typeof value.hasMore !== "boolean") return null;
  const rows = value.rows.map(row => parseRow(row));
  if (rows.some(row => !row || !ownedRow(row, account))) return null;
  const details: Record<string, Detail> = {};
  if (record(value.details)) for (const row of rows as ArchiveRow[]) {
    const item = value.details[rowKey(row)], full = item && parseRow(item.row, true);
    if (full && ownedRow(full, account) && rowKey(full) === rowKey(row) && full.parentKey === row.parentKey && Array.isArray(item.messages)) {
      // Revalidate persisted message links instead of trusting arbitrary cached bodies.
      const root = item.messages.find((message: Message) => message?.parentKey === null);
      const messages = savedConversation({ articleKey: row.articleKey, threadKey: root?.commentKey || row.parentKey || row.commentKey, messages: item.messages.map((message: Message) => ({ ...message, authorUrl: message.isSelf ? `https://note.com/${account}` : message.authorUrl })) }, full, account);
      details[rowKey(row)] = { row: full, messages };
    }
  }
  return { value: { rows: rows as ArchiveRow[], details, hasMore: value.hasMore }, savedAt: saved.savedAt };
}

export function MemberInsightOutgoingComments({ noteId, revision = 0 }: { noteId: string; revision?: number }) {
  const [, changed] = useState(0);
  useEffect(() => {
    const refresh = () => changed(value => value + 1);
    window.addEventListener("storage", refresh);
    window.addEventListener("mumei-insight-accounts", refresh);
    return () => { window.removeEventListener("storage", refresh); window.removeEventListener("mumei-insight-accounts", refresh); };
  }, []);
  const account = String(noteId || "").trim().toLowerCase(), token = localStorage.getItem(INSIGHT_TOKEN_KEY) || "";
  return <OutgoingArchiveSession key={JSON.stringify([account, token])} account={account} token={token} revision={revision} />;
}

type DeviceSetting = { enabled: boolean; pendingDisable: boolean; paired?: boolean; lastConfirmed?: number };
type SwitchAction = "status" | "enable" | "disable";
const SETTINGS_REQUEST = "insight-own-comment-settings", SETTINGS_RESULT = "insight-own-comment-settings-result";
function readDeviceSetting(account: string, action: SwitchAction, signal: AbortSignal, code?: string) {
  return new Promise<DeviceSetting>((resolve, reject) => {
    if (signal.aborted) { reject(new Error("操作を中止しました")); return; }
    const id = window.crypto.randomUUID(), origin = window.location.origin;
    function finish() { clearTimeout(timer); window.removeEventListener("message", receive); signal.removeEventListener("abort", abort); }
    function abort() { finish(); reject(new Error("操作を中止しました")); }
    function receive(event: MessageEvent) {
      const data = event.data;
      if (event.source !== window || event.origin !== origin || data?.type !== SETTINGS_RESULT || data.id !== id || data.account !== account) return;
      finish();
      if (!data.ok || typeof data.enabled !== "boolean") {
        reject(new Error(typeof data.error === "string" ? data.error : "保存状態を確認できませんでした")); return;
      }
      resolve({ enabled: data.enabled, pendingDisable: data.pendingDisable === true, paired: data.paired, lastConfirmed: data.lastConfirmed });
    }
    const timer = setTimeout(() => {
      finish(); reject(new Error(action === "status" ? "このブラウザで最新版の本人通知ツールを有効にしてください。" : "保存状態を確認できませんでした。もう一度状態を確認してください。"));
    }, action === "status" ? 2500 : 65000);
    signal.addEventListener("abort", abort, { once: true }); window.addEventListener("message", receive);
    window.postMessage({ type: SETTINGS_REQUEST, id, account, action, ...(code && { code }) }, origin);
  });
}

function CommentSaveControl({ account, token }: { account: string; token: string }) {
  const [setting, setSetting] = useState<DeviceSetting | null>(null), [busy, setBusy] = useState(false), [error, setError] = useState("");
  const flight = useRef<AbortController | null>(null);
  const current = (controller: AbortController) => flight.current === controller && !controller.signal.aborted && localStorage.getItem(INSIGHT_TOKEN_KEY) === token;
  async function run(action: SwitchAction) {
    if (flight.current || localStorage.getItem(INSIGHT_TOKEN_KEY) !== token) return;
    const controller = new AbortController(); flight.current = controller;
    setBusy(true); setError("");
    try {
      let code: string | undefined;
      if (action === "enable") {
        // The member session authorizes exactly one upgrade. The installed tool
        // separately verifies the note identity and owns the per-device token.
        const response = await fetchInsightResource(API + "insight-notification-import-token", { method: "POST", headers: { "Content-Type": "application/json", "X-Insight-Token": token }, body: JSON.stringify({ action: "own-comment-consent-start", consent: true }), cache: "no-store", signal: controller.signal }, 30_000);
        const payload = await response.json(), expires = Date.parse(payload.expiresAt);
        if (!current(controller)) return;
        if (!response.ok || payload.ok !== true || payload.noteId !== account || !/^[a-f0-9]{32}$/.test(payload.pairingCode) || !Number.isFinite(expires) || expires <= Date.now()) throw new Error("保存の許可を確認できませんでした。INSIGHTのログイン状態を確認してください。");
        code = payload.pairingCode;
      }
      const next = await readDeviceSetting(account, action, controller.signal, code);
      if (current(controller)) setSetting(next);
    } catch (cause) {
      if (current(controller)) { setSetting(null); setError(cause instanceof Error ? cause.message : "保存設定を確認できませんでした"); }
    } finally { if (flight.current === controller) { flight.current = null; setBusy(false); } }
  }
  useEffect(() => {
    void run("status");
    const verify = () => { if (!document.hidden) void run("status"); };
    document.addEventListener("visibilitychange", verify);
    return () => { document.removeEventListener("visibilitychange", verify); flight.current?.abort(); flight.current = null; };
  }, [account, token]);
  const on = setting?.enabled === true;
  return <section className="mioc-setting" aria-label="自分のコメント保存">
    <div><b>自分のコメント保存</b><p>このブラウザでnoteに投稿した自分のコメント・返信を、本人専用の履歴に保存します。</p></div>
    <button type="button" role="switch" aria-label="自分のコメント保存" aria-checked={on} disabled={busy || setting?.paired === false}
      onClick={event => { if (event.isTrusted) void run(!setting ? "status" : on || setting.pendingDisable ? "disable" : "enable"); }}>
      {busy ? "確認中…" : !setting ? "状態を再確認" : setting.pendingDisable ? "OFF · 停止を再確認" : on ? "ON" : "OFF"}
    </button>
    {error && <p role="status">{error} <a href={notificationInstallerHref({ mode: "notifications", tab: "notifications", account })}>本人通知ツールを更新</a></p>}
    {setting?.paired === false && <p role="status">このブラウザで本人通知の連携を設定してください。</p>}
    {setting?.pendingDisable && <p role="status">端末の自動保存は停止中です。通信復帰後に停止を再確認してください。</p>}
    {Number(setting?.lastConfirmed) > 0 && <small>最終保存確認 {date(new Date(Number(setting?.lastConfirmed)).toISOString())}</small>}
  </section>;
}

function OutgoingArchiveSession({ account, token, revision }: { account: string; token: string; revision: number }) {
  const historyPanel = useRef<HTMLDetailsElement>(null);
  const [initial] = useState(() => readSnapshot(account, token));
  const [snapshot, setSnapshot] = useState<Snapshot>(initial?.value || { rows: [], details: {}, hasMore: false });
  const snapshotRef = useRef(snapshot); snapshotRef.current = snapshot;
  const [open, setOpen] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState("");
  const [checked, setChecked] = useState(false), [permission, setPermission] = useState<Permission | null>(null);
  const rejected = useRef(false);
  const page = useRef(1), alive = useRef(true), listFlight = useRef<AbortController | null>(null);
  const [total, setTotal] = useState<number | null>(null), [draftPage, setDraftPage] = useState("1");
  const [draftQuery, setDraftQuery] = useState(""), appliedQuery = useRef("");
  const detailFlights = useRef(new Map<string, AbortController>()), attemptedDetails = useRef(new Set<string>());
  const [detailBusy, setDetailBusy] = useState<Record<string, boolean>>({}), [detailErrors, setDetailErrors] = useState<Record<string, string>>({});
  const priorRevision = useRef(revision);
  const currentRevision = useRef(revision), verifiedRevision = useRef<number | null>(null), isOpen = useRef(false);
  currentRevision.current = revision;
  const active = () => !rejected.current && alive.current && Boolean(token && id(account)) && localStorage.getItem(INSIGHT_TOKEN_KEY) === token;
  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; listFlight.current?.abort(); for (const controller of detailFlights.current.values()) controller.abort(); };
  }, []);
  useEffect(() => {
    if (priorRevision.current === revision) return;
    priorRevision.current = revision;
    if (open) void loadList(1);
  }, [revision]);

  function save(next: Snapshot) {
    snapshotRef.current = next; setSnapshot(next);
    if (page.current !== 1 || appliedQuery.current) return; // Only unfiltered first pages may replace the offline copy.
    const rows = next.rows.slice(0, PAGE_SIZE), keys = new Set(rows.map(rowKey));
    writeSavedInsightView(SAVED_KIND, { account, token }, { rows, details: Object.fromEntries(Object.entries(next.details).filter(([key]) => keys.has(key))), hasMore: next.hasMore || next.rows.length > PAGE_SIZE });
  }
  async function request(endpoint: string, body: Record<string, unknown>, signal?: AbortSignal) {
    if (!active()) throw new Error("INSIGHT_ACCOUNT_CHANGED");
    const response = await fetchInsightResource(API + endpoint, { method: "POST", headers: { "Content-Type": "application/json", "X-Insight-Token": token }, body: JSON.stringify(body), cache: "no-store", signal }, 30_000);
    const payload = await response.json();
    if (!active() || signal?.aborted) throw new Error("INSIGHT_ACCOUNT_CHANGED");
    if (!response.ok || payload?.ok !== true) throw Object.assign(new Error("ARCHIVE_READ_FAILED"), { status: response.status });
    if (payload.noteId !== account) throw new Error("INSIGHT_ACCOUNT_MISMATCH");
    return payload;
  }
  function failed(error: unknown) {
    if (record(error) && error.status === 400) return "検索語を絞ってください。半角の * は使えません。";
    if (record(error) && [401, 403].includes(error.status)) {
      rejected.current = true; listFlight.current?.abort(); for (const controller of detailFlights.current.values()) controller.abort();
      setBusy(false); setDetailBusy({}); setTotal(null);
      removeSavedInsightView(SAVED_KIND, { account, token });
      snapshotRef.current = { rows: [], details: {}, hasMore: false }; setSnapshot(snapshotRef.current); setPermission(null);
      const message = "ログイン状態を確認できませんでした。INSIGHTにログインし直してください。";
      setError(message); return message;
    }
    return "履歴を確認できませんでした。保存済みの内容は保持しています。";
  }
  async function loadList(nextPage: number, mode: "jump" | "append" | "last" = "jump", query = appliedQuery.current) {
    if (!active() || listFlight.current) return;
    const maxPage = query ? Math.floor(2147483647 / PAGE_SIZE) : MAX_PAGE;
    if (!Number.isSafeInteger(nextPage) || nextPage < 1 || nextPage > maxPage) return;
    const requestedRevision = currentRevision.current;
    const controller = new AbortController(); listFlight.current = controller; setBusy(true); setError("");
    try {
      const read = async (n: number) => {
        const result = await request("insight-outgoing-comment-history", { action: "list", page: n, pageSize: PAGE_SIZE, ...(query ? { query } : {}), ...(n === 1 ? { includeTotal: true } : {}) }, controller.signal);
        if (query && result.appliedQuery !== query) throw new Error("ARCHIVE_QUERY_MISMATCH");
        if (result.page !== n || result.pageSize !== PAGE_SIZE || typeof result.hasMore !== "boolean" || !Array.isArray(result.rows) || result.rows.length > PAGE_SIZE) throw new Error("ARCHIVE_RESPONSE_INVALID");
        return result;
      };
      let payload = await read(nextPage);
      // Old endpoints return only hasMore. Locate the last page by bounded probes
      // on an explicit tap only, retaining just the selected page's previews.
      if (mode === "last") {
        let low = page.current + 1, high = MAX_PAGE;
        while (payload.hasMore || !payload.rows.length) {
          if (payload.hasMore) low = nextPage + 1;
          else high = nextPage - 1;
          if (low > high) throw new Error("ARCHIVE_PAGE_RANGE");
          nextPage = payload.hasMore ? Math.min(high, nextPage * 2) : Math.floor((low + high) / 2);
          payload = await read(nextPage);
        }
      }
      if (listFlight.current !== controller) return;
      if (nextPage > 1 && !payload.rows.length) { setError("指定ページに履歴がありません。"); return; }
      if (!Array.isArray(payload.rows) || payload.rows.length > PAGE_SIZE || typeof payload.hasMore !== "boolean" || !record(payload.permission) || typeof payload.permission.enabled !== "boolean" || !Number.isSafeInteger(payload.permission.activeDeviceCount) || payload.permission.activeDeviceCount < 0) throw new Error("ARCHIVE_RESPONSE_INVALID");
      const rows = payload.rows.map((row: unknown) => parseRow(row));
      if (rows.some((row: ArchiveRow | null) => !row || !ownedRow(row, account))) throw new Error("ARCHIVE_ROW_INVALID");
      const merged = new Map((mode === "append" ? snapshotRef.current.rows : []).map(row => [rowKey(row), row]));
      for (const row of rows as ArchiveRow[]) merged.set(rowKey(row), row);
      const known = query || nextPage === 1 ? payload.total : total;
      const end = (nextPage - 1) * PAGE_SIZE + rows.length;
      const confirmed = Number.isSafeInteger(known) && known <= maxPage * PAGE_SIZE && (payload.hasMore ? known > end : known === end);
      if (query && !confirmed) throw new Error("ARCHIVE_COUNT_INVALID");
      setTotal(confirmed ? known : !payload.hasMore && mode !== "append" ? end : null);
      setDraftPage(String(nextPage));
      appliedQuery.current = query;
      page.current = nextPage; save({ rows: [...merged.values()], details: snapshotRef.current.details, hasMore: payload.hasMore });
      if (nextPage === 1) verifiedRevision.current = requestedRevision;
      setPermission(payload.permission); setChecked(true);
    } catch (error) { if (active() && !controller.signal.aborted) setError(failed(error)); }
    finally {
      if (listFlight.current === controller) {
        listFlight.current = null;
        if (active()) {
          setBusy(false);
          // A save completed after this read started. Confirm that revision
          // once, sharing the latest request instead of losing or polling it.
          if (isOpen.current && requestedRevision !== currentRevision.current) void loadList(1);
        }
      }
    }
  }
  async function loadDetail(row: ArchiveRow, explicit = false) {
    const key = rowKey(row);
    if (!active() || detailFlights.current.has(key) || (!explicit && attemptedDetails.current.has(key))) return;
    const controller = new AbortController(); detailFlights.current.set(key, controller); attemptedDetails.current.add(key);
    setDetailBusy(previous => ({ ...previous, [key]: true })); setDetailErrors(previous => ({ ...previous, [key]: "" }));
    try {
      const payload = await request("insight-outgoing-comment-history", { action: "detail", articleKey: row.articleKey, commentKey: row.commentKey }, controller.signal);
      if (detailFlights.current.get(key) !== controller) return;
      const full = parseRow(payload.row, true);
      if (!full || !ownedRow(full, account) || rowKey(full) !== key || full.parentKey !== row.parentKey) throw new Error("ARCHIVE_DETAIL_MISMATCH");
      const detail = { row: full, messages: retainConversation(snapshotRef.current.details[key]?.messages, savedConversation(payload.conversation, full, account), full) };
      save({ ...snapshotRef.current, details: { ...snapshotRef.current.details, [key]: detail } });
    } catch (error) { if (active() && !controller.signal.aborted) setDetailErrors(previous => ({ ...previous, [key]: failed(error) })); }
    finally { if (detailFlights.current.get(key) === controller) { detailFlights.current.delete(key); if (active()) setDetailBusy(previous => ({ ...previous, [key]: false })); } }
  }
  function toggle(next: boolean) {
    isOpen.current = next;
    setOpen(next);
    if (next) { if (!checked || verifiedRevision.current !== currentRevision.current) void loadList(1); }
    else {
      listFlight.current?.abort(); listFlight.current = null; setBusy(false);
      for (const [key, controller] of detailFlights.current) { controller.abort(); attemptedDetails.current.delete(key); }
      detailFlights.current.clear(); setDetailBusy({});
    }
  }
  return <>{token && id(account) && <CommentSaveControl account={account} token={token} />}
    <details ref={historyPanel} className="mioc" onToggle={event => { if (event.target === event.currentTarget) toggle(event.currentTarget.open); }}>
    <summary>自分のコメント履歴 <span>{snapshot.rows.length ? `${snapshot.rows.length}件を表示` : "送信した本文・会話"}</span></summary>
    <div className="mioc-content">
      <p>一度保存できた自分の本文は、noteで削除されても履歴として残ります。記事URLを毎回入力する必要はありません。</p>
      {!token || !id(account) ? <p role="status">INSIGHTにログインすると、本人の保存履歴を確認できます。</p> : <>
        {permission?.enabled && <small>連携済み端末あり（{permission.activeDeviceCount}台）</small>}
        <div className="mioc-toolbar"><button type="button" disabled={busy} onClick={() => void loadList(1)}>履歴を更新</button><small>{busy ? "保存先を確認中…" : checked ? "保存先を確認済み" : initial ? "前回保存分・最新未確認" : "保存先は未確認"}</small></div>
        <form className="mioc-toolbar" role="search" onSubmit={event => { event.preventDefault(); void loadList(1, "jump", draftQuery.trim()); }}>
          <input type="search" aria-label="自分のコメント履歴を検索" placeholder="本文・投稿先の名前・ID" maxLength={80} disabled={busy}
            value={draftQuery} onChange={event => setDraftQuery(event.target.value)} style={{ flex: "1 1 150px", minWidth: 0, fontSize: 16, padding: 8 }} />
          <button type="submit" disabled={busy}>検索</button>
          {appliedQuery.current && <button type="button" disabled={busy} onClick={() => { setDraftQuery(""); void loadList(1, "jump", ""); }}>解除</button>}
        </form>
        {appliedQuery.current && <small role="status">「{appliedQuery.current}」の検索結果 {total !== null ? total.toLocaleString("ja-JP") + "件" : ""}</small>}
        {error ? <p role="alert">{error}</p> : null}
        {snapshot.rows.length ? <div className="mioc-list">{snapshot.rows.map(row => {
          const key = rowKey(row), detail = snapshot.details[key], full = detail?.row || row, messages = detail?.messages || [ownMessage(row)];
          return <details key={key} className="mioc-entry" onToggle={event => { if (event.currentTarget.open) void loadDetail(row); }}>
            <summary><span>{row.bodyPreview || "保存したコメント"}</span><small>{date(row.occurredAt)} · <OwnerNoteActions article={full.articleUrl || full.articleKey}>{row.parentKey ? "返信" : "コメント"}</OwnerNoteActions></small></summary>
            <ol className="mioc-conversation" aria-label="保存したコメントの会話">{messages.map(message => <li className={`mioc-message ${message.isSelf ? "self" : "other"}`} key={message.commentKey}><small>{message.isSelf ? "自分" : <OwnerNoteActions creator={message.authorUrl} creatorName={message.author}>{message.author || "投稿者未確認"}</OwnerNoteActions>} · {date(message.occurredAt)}</small><p>{message.body}</p></li>)}</ol>
            {!detail ? <small>一覧のプレビューです。本文全体は保存先を確認して表示します。</small> : null}
            <p className="mioc-reply-state">返信の取得状況は未確認。表示は保存できた会話だけです。</p>
            {full.commentUrl ? <a href={full.commentUrl} target="_blank" rel="noopener noreferrer">このコメントをnoteで開く ↗</a> : full.articleUrl ? <OwnerNoteActions article={full.articleUrl} fallbackHref={full.articleUrl}>対象記事 ↗</OwnerNoteActions> : <small>記事のリンクは未確認です。</small>}
            <div className="mioc-entry-actions"><button type="button" disabled={Boolean(detailBusy[key])} onClick={() => void loadDetail(row, true)}>{detailBusy[key] ? "保存した会話を確認中…" : "保存した会話を更新"}</button></div>
            {detailErrors[key] ? <p role="alert">{detailErrors[key]}</p> : null}
          </details>;
        })}</div> : checked && !busy ? appliedQuery.current ? <p>一致するコメントはありません。</p> : <p>保存済みの自分のコメントはまだありません。保存されていない投稿や返信がないことを示すものではありません。</p> : busy ? <p role="status">自分のコメント履歴を確認中…</p> : null}
        {total !== null ? <HistoryPager page={page.current} pages={Math.ceil(total / PAGE_SIZE)} total={total} busy={busy} label="自分のコメント履歴のページ送り" onPage={p => void loadList(p)} />
          : (snapshot.hasMore || page.current > 1) && checked && !rejected.current ? <nav className="insight-history-pager" aria-label="自分のコメント履歴のページ送り">
            <button type="button" disabled={busy || page.current <= 1} onClick={() => void loadList(1)}>最初</button>
            <button type="button" disabled={busy || page.current <= 1} onClick={() => void loadList(page.current - 1)}>← 前</button>
            <form className="insight-history-jump" onSubmit={event => { event.preventDefault(); if (/^\d+$/.test(draftPage) && Number(draftPage) !== page.current) void loadList(Number(draftPage)); }}>
              <input type="text" inputMode="numeric" aria-label="ページ番号" value={draftPage} disabled={busy} onChange={e => setDraftPage(e.target.value)} />
              <button type="submit" disabled={busy || !/^\d+$/.test(draftPage) || Number(draftPage) < 1 || Number(draftPage) === page.current || Number(draftPage) > MAX_PAGE}>移動</button>
            </form>
            <button type="button" disabled={busy || !snapshot.hasMore || page.current >= MAX_PAGE} onClick={() => void loadList(page.current + 1, "append")}>続きの履歴を表示</button>
            <button type="button" disabled={busy || !snapshot.hasMore || page.current >= MAX_PAGE} onClick={() => void loadList(page.current + 1, "last")}>最後</button>
          </nav> : null}
      </>}
      <button type="button" onClick={() => { const panel = historyPanel.current; if (panel) { panel.open = false; panel.querySelector("summary")?.focus(); } }}>コメント履歴を閉じる</button>
    </div>
  </details></>;
}

