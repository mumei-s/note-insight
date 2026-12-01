(function () {
'use strict';
if (location.hostname !== 'note.com' || globalThis.__mumeiOutgoingCommentReaderV1) return;
globalThis.__mumeiOutgoingCommentReaderV1 = true;
const API = globalThis.__mumeiOutgoingCommentCaptureV1;
if (!API) return;
const BASE = 'https://xxhaerjvrgmnadxjqetz.supabase.co/functions/v1/';
const TOKEN = 'mumei_insight_notification_sync_token_v2:';
const PERMISSION = 'mumei_insight_own_comment_enabled_v1:';
const DEVICE_USED = 'mumei_insight_own_comment_device_used_v1';
const LAST_ACK = 'mumei_insight_own_comment_last_ack_v1:';
const modern = () => typeof GM !== 'undefined' && Boolean(GM);
const get = async (k, fallback) => modern() && typeof GM.getValue === 'function' ? GM.getValue(k, fallback) : typeof GM_getValue === 'function' ? GM_getValue(k, fallback) : fallback;
const set = async (k, value) => {
  if (modern() && typeof GM.setValue === 'function') return GM.setValue(k, value);
  if (typeof GM_setValue === 'function') return GM_setValue(k, value);
  throw new Error('連携設定を保存できません');
};
const watch = modern() && typeof GM.addValueChangeListener === 'function' ? GM.addValueChangeListener.bind(GM) :
  typeof GM_addValueChangeListener === 'function' ? GM_addValueChangeListener : null;
const store = API.indexedStore(globalThis.indexedDB);
let session = null, starting = null, wakeAgain = false;
function request(token, endpoint, body) {
  return new Promise((resolve, reject) => {
    const owner = modern() && typeof GM.xmlHttpRequest === 'function' ? GM : null;
    const fn = owner ? owner.xmlHttpRequest : typeof GM_xmlhttpRequest === 'function' ? GM_xmlhttpRequest : null;
    if (!fn || !token) return reject(new Error('本人通知の連携を先に設定してください'));
    let settled = false, handle;
    const finish = (error, result) => { if (settled) return; settled = true; clearTimeout(timer); error ? reject(error) : resolve(result); };
    const timer = setTimeout(() => { finish(new Error('保存確認が時間切れです。未保存分は端末に保持しています')); try { handle?.abort?.(); } catch {} }, 20000);
    try {
      const receive = r => {
        if (settled) return;
        let data; try { data = JSON.parse(r.responseText || '{}'); } catch { return finish(new Error('保存先の応答を確認できません')); }
        if (r.status < 200 || r.status >= 300 || data.ok !== true) return finish(Object.assign(new Error(data.error || '保存を確認できません'), { status: r.status, retryable: ![400, 409, 413, 422].includes(r.status) }));
        finish(null, data);
      };
      handle = fn.call(owner, { method: 'POST', url: BASE + endpoint, headers: { 'Content-Type': 'application/json', 'X-Ingest-Token': token }, data: JSON.stringify(body), timeout: 20000,
        onload: receive, onerror: () => finish(new Error('通信できません。未保存分は端末に保持しています')), ontimeout: () => finish(new Error('保存確認が時間切れです')) });
      if (handle && typeof handle.then === 'function') handle.then(r => { if (r && typeof r.status === 'number') receive(r); }, error => finish(error));
    } catch (e) { finish(e); }
  });
}
async function currentAccount() {
  const response = await fetch('/api/v2/current_user', { credentials: 'include', cache: 'no-store' });
  if (!response.ok) return '';
  const json = await response.json(), data = json.data ?? json, user = data.user ?? data;
  return String(user.urlname || user.url_name || user.username || '').toLowerCase();
}
async function start() {
  if (await get(DEVICE_USED, false) !== true) return;
  const account = await currentAccount();
  const token = /^[a-z0-9_-]+$/.test(account) ? String(await get(TOKEN + account, '')) : '';
  if (session?.account === account && session.token === token) { await session.refresh(); return; }
  if (session) { session.dispose(); session = null; }
  if (!token) return;
  let enabled = false, checking = false, disposed = false, installed = false, latestChange = 0;
  const key = PERMISSION + account;
  const allowed = async () => {
    const value = await get(key, null);
    return !disposed && enabled && value?.enabled === true && value.pendingDisable !== true;
  };
  const drain = async () => {
    if (disposed || !enabled || checking) return;
    try { await controller.drain(); } catch { /* Unacknowledged records stay pending for the next trigger. */ }
  };
  const captureStore = {
    ...store,
    async put(row) {
      if (!await allowed()) return;
      await store.put(row);
      void Promise.resolve().then(drain);
    },
    async ack(id) {
      await store.ack(id);
      try { await set(LAST_ACK + account, Date.now()); } catch { /* Already archived. */ }
    }
  };
  const page = typeof unsafeWindow !== 'undefined' ? unsafeWindow : window;
  const controller = API.create({ page, account: () => account, enabled: () => !disposed && enabled, store: captureStore,
    send: async record => {
      if (!await allowed()) throw new Error('自動保存は停止中です');
      const result = await request(token, 'insight-outgoing-comment-ingest', { records: [record] });
      return result.acks?.find(ack => ack.id === record.id);
    }
  });
  async function refresh() {
    const observed = latestChange;
    const value = await get(key, null);
    if (disposed || observed !== latestChange) return;
    if (value?.enabled !== true || value.pendingDisable === true) { ++latestChange; enabled = false; checking = false; return; }
    if (enabled) { void drain(); return; }
    const version = ++latestChange;
    if (!installed) installed = controller.install();
    if (!installed) return;
    enabled = true; checking = true;
    try {
      // Start staging immediately, even if initial scope verification is slow.
      // Existing opted-in devices can still retain their new posts offline.
      const result = await request(token, 'insight-notification-import-token', { action: 'own-comment-scope-status', account });
      if (!disposed && version === latestChange && (result.enabled !== true || result.account !== account)) {
        enabled = false; await set(key, { enabled: false, pendingDisable: false });
      }
    } catch (error) {
      if (!disposed && version === latestChange && (error?.status === 401 || error?.status === 403)) {
        enabled = false; await set(key, { enabled: false, pendingDisable: false });
      }
    } finally {
      if (!disposed && version === latestChange) { checking = false; void drain(); }
    }
  }
  session = { account, token, refresh, drain, dispose() { disposed = true; enabled = false; controller.uninstall?.(); } };
  if (watch) watch(key, (_key, _old, value) => {
    if (disposed) return;
    if (value?.enabled !== true || value?.pendingDisable === true) { ++latestChange; enabled = false; checking = false; }
    else if (!enabled) void wake();
  });
  await refresh();
}
function wake() {
  if (starting) { wakeAgain = true; return starting; }
  starting = start().catch(() => {}).finally(() => {
    starting = null;
    if (wakeAgain) { wakeAgain = false; void wake(); }
  });
  return starting;
}
if (watch) watch(DEVICE_USED, (_key, _old, used) => { if (used === true) void wake(); });
window.addEventListener('online', () => void (session ? session.drain() : wake()));
window.addEventListener('pageshow', event => { if (event.persisted) void wake(); });
// Some managers do not support change listeners. Recheck the stored toggle
// when returning to note, and before each write/upload in opted-in tabs.
document.addEventListener('visibilitychange', () => { if (!document.hidden) void (session ? session.refresh().catch(() => {}) : wake()); });
void wake();
})();
