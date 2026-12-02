// First-party note fallback for an explicitly requested owner action. This file
// runs inside the installed userscript sandbox on both origins.
(() => {
  'use strict';
  const app = 'https://mumei-s.github.io';
  const note = 'https://note.com';
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
  const noteKey = /^n[0-9a-f]{12}$/;
  const magKey = /^m[0-9a-f]{12}$/;
  const handle = /^[a-z0-9_-]{1,80}$/i;
  const prefix = 'insight-owner-handoff:v1:';
  const lifetime = 3 * 60_000;
  const timeout = '接続の有効時間を過ぎました。元のINSIGHTで操作を開き直してください。';
  const interrupted = '元のINSIGHTとの接続を終了しました。';
  const keys = (id, part) => prefix + id + ':' + part;
  const normalError = error => error instanceof Error ? error.message : String(error || '接続できませんでした。');

  function storage() {
    const gm = typeof GM !== 'undefined' ? GM : {};
    const get = gm.getValue?.bind(gm) || (typeof GM_getValue === 'function' && GM_getValue);
    const set = gm.setValue?.bind(gm) || (typeof GM_setValue === 'function' && GM_setValue);
    const remove = gm.deleteValue?.bind(gm) || (typeof GM_deleteValue === 'function' && GM_deleteValue);
    const listen = gm.addValueChangeListener?.bind(gm) || (typeof GM_addValueChangeListener === 'function' && GM_addValueChangeListener);
    const unlisten = gm.removeValueChangeListener?.bind(gm) || (typeof GM_removeValueChangeListener === 'function' && GM_removeValueChangeListener);
    if (!get || !set || !remove) throw new Error('この拡張機能でnoteとの端末内連携を利用できません。専用ツールを更新してください。');
    return { get, set, remove, listen, unlisten };
  }

  // A GM change event works across origins and does not depend on a window
  // opener. Managers without listeners can still observe the same private keys.
  function waitValue(store, key, predicate, expires, signal) {
    return new Promise((resolve, reject) => {
      let ended = false, listener, reading = false, repeat = false;
      const removeListener = id => { if (id !== undefined && store.unlisten) Promise.resolve(store.unlisten(id)).catch(() => {}); };
      function end(value, error) {
        if (ended) return;
        ended = true; clearInterval(poll); clearTimeout(deadline); removeListener(listener);
        signal?.removeEventListener('abort', abort);
        if (error) reject(error); else resolve(value);
      }
      function abort() { end(null, new Error(interrupted)); }
      function observed(value) {
        if (Date.now() >= expires) end(null, new Error(timeout));
        else if (value && predicate(value)) end(value);
      }
      async function read() {
        if (ended) return;
        if (reading) { repeat = true; return; }
        reading = true;
        try { observed(await store.get(key, null)); } catch (e) { end(null, e); }
        finally { reading = false; if (repeat && !ended) { repeat = false; void read(); } }
      }
      const poll = setInterval(read, store.listen ? 1500 : 400);
      const deadline = setTimeout(() => end(null, new Error(timeout)), Math.max(0, expires - Date.now()));
      if (signal?.aborted) { abort(); return; }
      signal?.addEventListener('abort', abort, { once:true });
      if (store.listen && store.unlisten) Promise.resolve().then(() =>
        store.listen(key, (_name, _old, value) => observed(value))
      ).then(id => { if (ended) removeListener(id); else listener = id; }).catch(() => {});
      void read();
    });
  }

  function ticket(input) {
    if (input?.action === 'follow' && typeof input.creator === 'string' && handle.test(input.creator) && input.creator.toLowerCase() !== 'ss_yr')
      return { action:'follow', creator:input.creator.toLowerCase() };
    if ((input?.action === 'like' || input?.action === 'magazines') && noteKey.test(input.article || '')) {
      if (input.action === 'magazines' && input.magazine != null) {
        if (!magKey.test(input.magazine)) throw new Error('選択したマガジンを確認できません。');
        return { action:input.action, article:input.article, magazine:input.magazine };
      }
      return { action:input.action, article:input.article };
    }
    throw new Error('操作対象を確認できません。');
  }

  function attachSource(api, prefix) {
    const active = new Map(), used = new Map();
    window.addEventListener('pagehide', () => { for (const controller of active.values()) controller.abort(); });
    window.addEventListener('message', async event => {
      if (event.origin !== app || (event.source !== window && event.source !== window.self)) return;
      const message = event.data, id = message?.id;
      if (!uuid.test(id || '')) return;
      if (message.type === prefix + '-cancel') { active.get(id)?.abort(); return; }
      if (message.type !== prefix + '-start') return;
      for (const [previous, until] of used) if (Date.now() >= until) used.delete(previous);
      if (used.has(id) || active.has(id)) return;
      const controller = new AbortController(), {signal} = controller;
      used.set(id, Date.now() + lifetime);
      active.set(id, controller);
      const output = payload => window.postMessage({ type:prefix + '-result', id, ...payload }, app);
      let store;
      const scratch = [keys(id,'request'), keys(id,'event')];
      try {
        const request = ticket(message.request), token = api.localToken(), expires = Date.now() + lifetime;
        const current = () => {
          if (signal.aborted || Date.now() >= expires) throw new Error(interrupted);
          api.checkSession(token);
          if (request.action === 'follow') api.checkFollow();
        };
        store = storage(); current();
        output({ phase:'ready' });
        await api.checkInsightAccount(token); current();
        await store.set(scratch[0], { ...request, expires });
        let last, consumed = false;
        while (!signal.aborted) {
          const incoming = await waitValue(store, scratch[1], value => uuid.test(value.seq) && value.seq !== last, expires, signal);
          last = incoming.seq;
          if (incoming.type === 'result') {
            current();
            if (!incoming.ok) throw new Error(String(incoming.error || interrupted));
            if (!consumed && incoming.result?.already !== true) throw new Error('操作の完了を確認できませんでした。');
            output({ ok:true, result:{already:incoming.result?.already === true,pending:incoming.result?.pending === true,
              magazineTitle:typeof incoming.result?.magazineTitle === 'string' ? incoming.result.magazineTitle.slice(0,200) : undefined} });
            break;
          }
          if (incoming.type !== 'authorize') continue;
          const reply = keys(id,'permit:' + incoming.seq); scratch.push(reply);
          try {
            current();
            if (consumed) throw new Error('この操作は送信済みです。');
            await api.checkInsightAccount(token); current();
            // Each launch authorizes at most one outbound write, including when
            // the note tab is reloaded or the connection is slow.
            consumed = true;
            await store.set(reply, { ok:true, until:Date.now()+8000 });
          } catch (error) {
            await store.set(reply, { ok:false, error:normalError(error) });
            throw error;
          }
        }
      } catch (error) { output({ ok:false, error:normalError(error) }); }
      finally {
        active.delete(id);
        // The receiving tab removes its own permit after reading; allow an
        // authorization denial to be delivered before final cleanup.
        if (store) setTimeout(() => { void Promise.allSettled(scratch.map(key => Promise.resolve().then(() => store.remove(key)))); }, 2000);
      }
    });
  }

  function makePanel() {
    const host = document.createElement('div');
    host.style.cssText = 'position:fixed!important;inset:0!important;z-index:2147483647!important';
    document.body.append(host);
    const root = host.attachShadow({mode:'closed'});
    const style = document.createElement('style');
    style.textContent = ':host{color-scheme:dark}main{box-sizing:border-box;display:grid;align-content:center;justify-items:center;gap:12px;height:100%;background:#081821;color:#ecf8ff;font:16px/1.55 system-ui,sans-serif;padding:20px}section{box-sizing:border-box;width:min(100%,26rem);max-height:85dvh;overflow:auto;background:#102934;border:1px solid #507782;border-radius:14px;padding:18px;overflow-wrap:anywhere}h1{font-size:19px;margin:0}p{margin:10px 0}button,select{box-sizing:border-box;width:100%;padding:10px;margin:5px 0;border-radius:7px;border:1px solid #638a98;background:#183840;color:#effaff;font:inherit}button:disabled{opacity:.55}button[data-primary]{background:#1f5b55}a{color:#abe5fd}';
    const main = document.createElement('main'), section = document.createElement('section');
    const heading = document.createElement('h1'), status = document.createElement('p'), target = document.createElement('p');
    const controls = document.createElement('div'), back = document.createElement('button');
    heading.textContent = 'INSIGHT｜noteで本人確認';
    status.setAttribute('role','status'); status.textContent = 'INSIGHTからの操作を確認中…';
    back.type = 'button'; back.textContent = 'INSIGHTに戻る';
    section.append(heading,target,status,controls,back); main.append(section); root.append(style,main);
    return {heading,target,status,controls,back};
  }

  async function receiveOnNote(api, id) {
    if (!document.body) await new Promise(resolve => document.addEventListener('DOMContentLoaded',resolve,{once:true}));
    const ui = makePanel(), controller = new AbortController();
    let store, request, finished = false, writing = false;
    const send = payload => store.set(keys(id,'event'), { seq:crypto.randomUUID(), ...payload });
    const result = async (ok, other) => {
      if (finished) return;
      finished = true;
      if (store) await send({type:'result', ok, ...other});
    };
    window.addEventListener('pagehide', () => {
      controller.abort();
      if (request) void result(false, {error: writing ? 'noteのタブが閉じられました。反映結果をnoteで確認してください。' : 'noteでの操作を閉じました。'}).catch(() => {});
    }, {once:true});
    ui.back.onclick = async () => {
      if (writing) return;
      controller.abort();
      if (request && !finished) await result(false, {error:'noteでの操作を閉じました。'}).catch(() => {});
      window.close();
      ui.status.textContent = 'ブラウザのタブ一覧から、元のINSIGHTに戻れます。';
    };
    try {
      store = storage();
      request = await waitValue(store, keys(id,'request'), value => Number.isFinite(value.expires), Date.now()+18000, controller.signal);
      const action = ticket(request);
      const current = () => {
        if (controller.signal.aborted || Date.now() >= request.expires || request.expires > Date.now()+lifetime+1000) throw new Error(timeout);
      };
      current(); await api.checkNoteAccount(); current();
      const text = { like:'スキ', magazines:'マガジン追加', follow:'フォロー' }[action.action];
      ui.heading.textContent = 'INSIGHT｜' + text;
      if (action.action === 'follow') {
        ui.heading.textContent = '本当にフォローしますか？';
        ui.target.textContent = 'フォローする相手　@' + action.creator;
        ui.back.textContent = 'キャンセル';
      }
      else {
        const {article} = await api.articleDetail(action.article); current();
        const link = document.createElement('a'); link.href = note + '/n/' + action.article;
        link.target='_blank'; link.rel='noopener noreferrer'; link.textContent = String(article.name || article.title || action.article);
        ui.target.append(link);
      }
      let select;
      if (action.action === 'magazines') {
        const list = await api.act({...action}, null, current, async () => {throw new Error('読み込み中です。');}); current();
        select = document.createElement('select'); select.setAttribute('aria-label','追加先マガジン');
        select.add(new Option('追加先マガジンを選択', ''));
        for (const mag of list.magazines || []) {
          if (!magKey.test(mag.key || '')) continue;
          const option = new Option(String(mag.title)+(mag.added===true?'（追加済み）':''),mag.key);
          option.disabled = mag.added === true; select.add(option);
        }
        ui.controls.append(select);
        if (action.magazine) {
          const chosen = (list.magazines || []).find(mag => mag.key === action.magazine);
          if (!chosen) throw new Error('選択したマガジンをnoteの編集可能な一覧で確認できません。INSIGHTに戻って選び直してください。');
          select.value = chosen.key; select.disabled = true;
          if (chosen.added === true) {
            ui.status.textContent = chosen.title + 'に追加済みです。';
            await result(true, {result:{already:true,magazineTitle:chosen.title}});
            return;
          }
        }
        if (![...select.options].some(option => option.value && !option.disabled)) {
          const error = select.options.length > 1 ? '表示されたマガジンにはすべて追加済みです。' : '編集できるマガジンがありません。';
          ui.status.textContent = error;
          select.disabled = true;
          await result(false, {error});
          return;
        }
      }
      const submit = document.createElement('button');
      submit.type='button'; submit.dataset.primary=''; submit.textContent = action.action==='magazines'?'選んだマガジンに追加':text+'する';
      submit.disabled=!!select && !select.value; if(select && !action.magazine) select.onchange=()=>{submit.disabled=!select.value || writing;};
      ui.controls.append(submit); ui.status.textContent = 'noteログイン　@ss_yr';
      if (action.action === 'follow') ui.back.focus({preventScroll:true});
      submit.onclick = async () => {
        if (writing || finished || (select && !magKey.test(select.value))) return;
        writing = true; submit.disabled = true; ui.back.disabled = true;
        if(select) select.disabled=true;
        const body = select ? { ...action, action:'add', magazine:action.magazine || select.value } : action;
        const magazineTitle = select?.selectedOptions[0]?.textContent;
        try {
          current(); ui.status.textContent='INSIGHTのログインとnoteの反映を確認中…';
          const verified = await api.act(body, null, current, async () => {
            current();
            const seq = crypto.randomUUID(), permit = keys(id,'permit:'+seq);
            await store.set(keys(id,'event'), {type:'authorize',seq});
            const response = await waitValue(store,permit,value=>typeof value.ok==='boolean',Math.min(request.expires,Date.now()+16000),controller.signal);
            await store.remove(permit);
            if (!response.ok || !Number.isFinite(response.until) || Date.now() >= response.until) throw new Error(response.error || timeout);
            current();
          });
          const pending = verified.verified === false;
          await result(true, {result:{already:verified.already===true,pending,magazineTitle}});
          ui.controls.replaceChildren();
          ui.status.textContent = pending ? '送信済みです。反映結果をnoteで確認してください。' :
            (verified.already ? text+'済みです。' : text+'を確認しました。');
        } catch(error) {
          ui.status.textContent=normalError(error);
          await result(false,{error:normalError(error)}).catch(()=>{});
        } finally { writing=false; ui.back.disabled=false; }
      };
    } catch(error) {
      ui.status.textContent=normalError(error);
      if (request) await result(false,{error:normalError(error)}).catch(()=>{});
    }
  }

  function install(api, channel = 'standalone') {
    const bundled = channel === 'notification';
    if (window.top !== window.self) return;
    if (location.origin === app && ['/note-insight/','/note-insight/index.html'].includes(location.pathname)) attachSource(api, bundled ? 'insight-owner-bundled-handoff' : 'insight-owner-handoff');
    else if (location.origin === note && location.pathname === '/' && !location.hash) {
      const pattern = bundled ? /^\?insight_owner_handoff=([\w-]+)&source=notification$/ : /^\?insight_owner_handoff=([\w-]+)$/;
      const match = pattern.exec(location.search);
      if (match && uuid.test(match[1])) void receiveOnNote(api,match[1]);
    }
  }
  globalThis.InsightOwnerHandoff = Object.freeze({ install });
})();
