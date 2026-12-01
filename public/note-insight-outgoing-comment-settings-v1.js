(function () {
  'use strict';
  const origin = 'https://mumei-s.github.io';
  if (location.origin !== origin || !/^\/note-insight\/(?:index\.html)?$/.test(location.pathname) || globalThis.__insightOwnCommentSettings) return;
  globalThis.__insightOwnCommentSettings = true;
  const deviceKey = 'mumei_insight_own_comment_device_used_v1';
  const permissionKey = 'mumei_insight_own_comment_enabled_v1:';
  const tokenKey = 'mumei_insight_notification_sync_token_v2:';
  const endpoint = 'https://xxhaerjvrgmnadxjqetz.supabase.co/functions/v1/insight-notification-import-token';
  const gm = typeof GM === 'undefined' ? null : GM;
  const get = gm?.getValue?.bind(gm) || (typeof GM_getValue === 'function' && GM_getValue);
  const set = gm?.setValue?.bind(gm) || (typeof GM_setValue === 'function' && GM_setValue);
  const xhr = gm?.xmlHttpRequest?.bind(gm) || (typeof GM_xmlhttpRequest === 'function' && GM_xmlhttpRequest);
  const work = new Map();
  function current(account, login) {
    const active = localStorage.getItem('mumei-insight-active-account-v3');
    return !!login && localStorage.getItem('mumei-insight-access-token') === login && (!active || active.toLowerCase() === account)
      && localStorage.getItem('mumei-insight-explicit-logout:' + account) !== '1';
  }
  function scope(token, body) {
    return new Promise((resolve, reject) => {
      function fail() { reject(new Error('保存先に接続できませんでした。')); }
      function receive(response) {
        let value;
        try { value = JSON.parse(response.responseText); } catch { fail(); return; }
        if (response.status >= 200 && response.status < 300 && value.ok === true && value.account === body.account) resolve(value);
        else reject(new Error('このブラウザの本人通知連携を確認してください。'));
      }
      const handle = xhr({method:'POST', url:endpoint, data:JSON.stringify(body), headers:{'Content-Type':'application/json','X-Ingest-Token':token},
        timeout:12000, onload:receive, onerror:fail, ontimeout:fail, onabort:fail});
      if (typeof handle?.then === 'function') handle.then(r => { if (r && typeof r.status === 'number') receive(r); }, fail);
    });
  }
  async function apply({action, account, code}, login) {
    if (!current(account, login)) throw new Error('アカウントが切り替わりました。');
    if (!get || !set || !xhr) throw new Error('本人通知ツールを有効にしてください。');
    const key = permissionKey + account, token = await get(tokenKey + account, '');
    const local = await get(key, null);
    const lastConfirmed = Number(await get('mumei_insight_own_comment_last_ack_v1:' + account, 0)) || 0;
    if (!token && action === 'enable') throw new Error('先にこのブラウザで本人通知を連携してください。');
    if (action === 'enable') {
      if (!/^[a-f0-9]{32}$/.test(code || '') || !current(account, login)) throw new Error('有効化をやり直してください。');
      const response = await scope(token, {action:'own-comment-scope-exchange',account,code});
      if (response.enabled !== true) throw new Error('保存先が有効化を確認できませんでした。');
      try {
        if (!current(account, login)) throw new Error('アカウントが切り替わりました。');
        await set(deviceKey,true); await set(key,{enabled:true,pendingDisable:false});
      } catch (error) {
        try { await set(key,{enabled:false,pendingDisable:true}); } catch {}
        try { await scope(token,{action:'own-comment-scope-disable',account}); await set(key,{enabled:false,pendingDisable:false}); } catch {}
        throw error;
      }
      return {enabled:true,paired:true,lastConfirmed};
    }
    if (action === 'disable') {
      await set(key, {enabled:false,pendingDisable:!!token});
      if (token) {
        try {
          const response = await scope(token, {action:'own-comment-scope-disable',account});
          if (response.enabled !== false) throw new Error();
          await set(key,{enabled:false,pendingDisable:false});
        } catch { return {enabled:false,pendingDisable:true,paired:true,lastConfirmed}; }
      }
      return {enabled:false,pendingDisable:false,paired:!!token,lastConfirmed};
    }
    return {enabled:!!token && local?.enabled === true && !local.pendingDisable, pendingDisable:local?.pendingDisable === true, paired:!!token,lastConfirmed};
  }
  window.addEventListener('message', event => {
    const data = event.data, login = localStorage.getItem('mumei-insight-access-token');
    if (event.source !== window || event.origin !== origin || data?.type !== 'insight-own-comment-settings'
        || typeof data.id !== 'string' || data.id.length > 128 || !/^[a-z0-9_-]{1,128}$/.test(data.account || '')
        || !['status','disable','enable'].includes(data.action) || !current(data.account, login)) return;
    const reply = result => window.postMessage({type:'insight-own-comment-settings-result',id:data.id,account:data.account,...result}, origin);
    const perform = () => apply(data, login);
    const previous = work.get(data.account) || Promise.resolve();
    const next = previous.catch(() => {}).then(() => typeof navigator !== 'undefined' && navigator.locks?.request
      ? navigator.locks.request('insight-own-comment-settings-' + data.account, perform) : perform());
    work.set(data.account, next);
    next.then(state => reply({ok:true,...state}), error => reply({ok:false,error:error.message || '設定を確認できませんでした。'}))
      .finally(() => { if (work.get(data.account) === next) work.delete(data.account); });
  });
})();
