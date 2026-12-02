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
    const action = input?.action;
    if (['follow','unfollow'].includes(action) && typeof input.creator === 'string' &&
        handle.test(input.creator) && input.creator.toLowerCase() !== 'ss_yr')
      return { action, creator:input.creator.toLowerCase() };
    if (['like','unlike','magazines','magazine-list','remove'].includes(action) && typeof input.article === 'string' && noteKey.test(input.article)) {
      if (action === 'remove' || (action === 'magazines' && input.magazine != null)) {
        if (typeof input.magazine !== 'string' || !magKey.test(input.magazine)) throw new Error('選択したマガジンを確認できません。');
        return { action, article:input.article, magazine:input.magazine };
      }
      return { action, article:input.article };
    }
    throw new Error('操作対象を確認できません。');
  }

  function attachSource(api, prefix) {
    const active = new Map(), used = new Map();
    window.addEventListener('pagehide', () => { for (const controller of active.values()) controller.abort(); });
    async function receive(message, reply) {
      const id = message?.id;
      if (!uuid.test(id || '')) return;
      if (message.type === prefix + '-cancel') { active.get(id)?.abort(); return; }
      if (message.type !== prefix + '-start') return;
      for (const [previous, until] of used) if (Date.now() >= until) used.delete(previous);
      if (used.has(id) || active.has(id)) return;
      const controller = new AbortController(), {signal} = controller;
      used.set(id, Date.now() + lifetime);
      active.set(id, controller);
      const output = payload => reply({ type:prefix + '-result', id, ...payload });
      let store;
      const scratch = [keys(id,'request'), keys(id,'event')];
      try {
        const request = ticket(message.request), token = api.localToken(), expires = Date.now() + lifetime;
        const current = () => {
          if (signal.aborted || Date.now() >= expires) throw new Error(interrupted);
          api.checkSession(token);
          if (request.action === 'follow' || request.action === 'unfollow') api.checkFollow();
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
            if (request.action === 'magazine-list') {
              if (incoming.result?.article !== request.article) throw new Error('対象記事を確認できませんでした。');
              output({ok:true, result:{article:request.article, ...globalThis.InsightOwnerSession.magazineResult(incoming.result)}});
              break;
            }
            if (!consumed && incoming.result?.already !== true) throw new Error('操作の完了を確認できませんでした。');
            const magazine = incoming.result?.magazine;
            if (magazine !== undefined && (typeof magazine !== 'string' || !magKey.test(magazine) ||
                request.magazine && request.magazine !== magazine)) throw new Error('反映先のマガジンを確認できません。');
            output({ ok:true, result:{already:incoming.result?.already === true,pending:incoming.result?.pending === true,magazine,
              magazineTitle:typeof incoming.result?.magazineTitle === 'string' ? incoming.result.magazineTitle.slice(0,200) : undefined} });
            break;
          }
          if (incoming.type !== 'authorize') continue;
          const reply = keys(id,'permit:' + incoming.seq); scratch.push(reply);
          try {
            current();
            if (request.action === 'magazine-list') throw new Error('一覧の読み込み中は記事を変更できません。');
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
    }
    window.addEventListener('message', event => {
      const pageWindow = typeof unsafeWindow !== 'undefined' ? unsafeWindow : window;
      if (event.origin !== app || !event.source ||
          (event.source !== pageWindow && event.source !== window && event.source !== window.self)) return;
      void receive(event.data, data => window.postMessage(data, app));
    });
    // Use the wire selected by the app's read-only probe. String details also
    // cross isolated Firefox extension worlds without exposing their objects.
    const fromDocument = event => {
      if (event.target !== document || typeof event.detail !== 'string' || event.detail.length > 32768) return;
      let data;
      try { data = JSON.parse(event.detail); } catch { return; }
      if (!data || data.type !== event.type) return;
      void receive(data, value => document.dispatchEvent(new CustomEvent(prefix + '-result', {detail:JSON.stringify(value)})));
    };
    document.addEventListener(prefix + '-start', fromDocument);
    document.addEventListener(prefix + '-cancel', fromDocument);
  }

  function makePanel() {
    const host = document.createElement('div');
    host.style.cssText = 'position:fixed!important;inset:0!important;z-index:2147483647!important';
    document.body.append(host);
    const root = host.attachShadow({mode:'closed'});
    const style = document.createElement('style');
    style.textContent = ':host{color-scheme:dark}main{box-sizing:border-box;display:grid;align-content:center;justify-items:center;gap:12px;height:100%;background:#081821;color:#ecf8ff;font:16px/1.55 system-ui,sans-serif;padding:20px}section{box-sizing:border-box;width:min(100%,26rem);max-height:85dvh;overflow:auto;background:#102934;border:1px solid #507782;border-radius:14px;padding:18px;overflow-wrap:anywhere}h1{font-size:19px;margin:0}p{margin:10px 0}button{box-sizing:border-box;width:100%;padding:10px;margin:5px 0;border-radius:7px;border:1px solid #638a98;background:#183840;color:#effaff;font:inherit}button:disabled{opacity:.55}button[data-primary]{background:#1f5b55}a{color:#abe5fd}';
    style.textContent += `
      fieldset{margin:0;padding:0;border:0;min-width:0}legend{padding:0 0 6px;font-weight:650}
      .mag{display:grid;grid-template-columns:auto 66px minmax(0,1fr);align-items:center;gap:9px;min-height:48px;padding:7px 0;border-bottom:1px solid #34515e}
      .mag input{accent-color:#80e2c7}.mag img,.cover{width:66px;aspect-ratio:16/10;object-fit:cover;border-radius:5px;background:#264650}
      .cover{display:grid;place-items:center;font-weight:700;color:#c0e1dc}.name{display:block;line-height:1.35}
      .state{display:inline-flex;gap:5px;align-items:center;font-size:12px;color:#c1d8e0}
      .state::before{content:"";width:8px;height:8px;box-sizing:border-box;border-radius:50%;border:1px solid #96aab4}
      .state[data-state=on]::before{background:#76e8b8;border-color:#76e8b8;box-shadow:0 0 5px #6be1ad}
      .state[data-state=off]::before{background:#516774}`;
    const main = document.createElement('main'), section = document.createElement('section');
    const heading = document.createElement('h1'), status = document.createElement('p'), target = document.createElement('p');
    const controls = document.createElement('div'), back = document.createElement('button');
    heading.textContent = 'INSIGHT｜noteで本人確認';
    status.setAttribute('role','status'); status.textContent = 'INSIGHTからの操作を確認中…';
    back.type = 'button'; back.textContent = 'INSIGHTに戻る';
    section.append(heading,target,status,controls,back); main.append(section); root.append(style,main);
    return {heading,target,status,controls,back};
  }

  function renderMagazine(row, fieldset, locked, removing) {
    const label = document.createElement('label'), radio = document.createElement('input');
    const cover = document.createElement('span'), copy = document.createElement('span');
    const name = document.createElement('span'), state = document.createElement('span');
    label.className = 'mag'; radio.type = 'radio'; radio.name = 'magazine'; radio.value = row.key;
    radio.checked = locked; radio.disabled = locked || row.editable === false || (removing ? row.added !== true : row.added === true);
    cover.className = 'cover'; cover.textContent = Array.from(row.title)[0] || '本'; cover.setAttribute('aria-hidden','true');
    if (row.thumbnail) {
      const image = document.createElement('img');
      image.alt = ''; image.loading = 'lazy'; image.referrerPolicy = 'no-referrer';
      image.addEventListener('error', () => image.replaceWith(cover), {once:true});
      image.src = row.thumbnail; label.append(radio,image,copy);
    } else label.append(radio,cover,copy);
    name.className = 'name'; name.textContent = row.title;
    state.className = 'state'; state.dataset.state = row.added === true ? 'on' : row.added === false ? 'off' : 'unknown';
    state.textContent = row.added === true ? '追加済み' : row.added === false ? '未追加' : '状態未確認';
    if (row.editable === false) state.append('・閲覧のみ');
    copy.append(name,state); fieldset.append(label);
    return radio;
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
      if (action.action === 'magazine-list') {
        ui.heading.textContent = '追加先マガジン';
        ui.status.textContent = 'この記事の追加状況を確認中…';
        const catalog = await api.act({action:'magazines', article:action.article}, null, current,
          () => { throw new Error('一覧の読み込み中は記事を変更できません。'); });
        await api.checkNoteAccount(); current();
        await result(true,{result:{article:action.article,...globalThis.InsightOwnerSession.magazineResult(catalog)}});
        ui.status.textContent = 'INSIGHTにマガジン一覧を表示しました。';
        window.close();
        return;
      }
      const followAction = action.action === 'follow' || action.action === 'unfollow';
      const removing = action.action === 'remove';
      const text = {like:'スキ', unlike:'スキの解除', magazines:'マガジン追加', remove:'マガジンからの削除',
        follow:'フォロー', unfollow:'フォローの解除'}[action.action];
      ui.heading.textContent = 'INSIGHT｜' + text;
      if (followAction) {
        ui.heading.textContent = action.action === 'follow' ? '本当にフォローしますか？' : 'フォローを解除しますか？';
        ui.target.textContent = '@' + action.creator;
        ui.back.textContent = 'キャンセル';
      }
      else {
        const {article} = await api.articleDetail(action.article); current();
        const link = document.createElement('a'); link.href = note + '/n/' + action.article;
        link.target='_blank'; link.rel='noopener noreferrer'; link.textContent = String(article.name || article.title || action.article);
        ui.target.append(link);
      }
      let choices, selected;
      const magazineAction = action.action === 'magazines' || removing;
      const submit = document.createElement('button');
      submit.type='button'; submit.dataset.primary='';
      submit.textContent = {like:'スキする', unlike:'スキを解除する', follow:'フォローする', unfollow:'フォローを解除する',
        magazines:'選んだマガジンに追加', remove:'このマガジンから記事を削除'}[action.action];
      if (magazineAction) {
        const list = await api.act({action:'magazines', article:action.article}, null, current, () => {throw new Error('読み込み中です。');}); current();
        const rows = globalThis.InsightOwnerSession.magazineResult(list).magazines;
        selected = action.magazine ? rows.find(row => row.key === action.magazine) : null;
        if (action.magazine && !selected) throw new Error('選択したマガジンをnoteの一覧で確認できません。INSIGHTに戻って選び直してください。');
        choices = document.createElement('fieldset');
        const legend = document.createElement('legend'); legend.textContent = removing ? '削除するマガジン' : '追加先マガジン';
        choices.append(legend); ui.controls.append(choices);
        let available = false;
        for (const row of selected ? [selected] : rows) {
          const radio = renderMagazine(row,choices,Boolean(action.magazine),removing);
          if (!radio.disabled) available = true;
          radio.onchange = () => { if (radio.checked && !writing) { selected = row; submit.disabled = false; } };
        }
        if (selected) {
          if (selected.added === !removing) {
            ui.status.textContent = selected.title + (removing ? 'から削除済みです。' : 'に追加済みです。');
            await result(true, {result:{already:true,magazine:selected.key,magazineTitle:selected.title}});
            return;
          }
          if (selected.editable === false) throw new Error('選択したマガジンを編集できません。');
          if (removing && selected.added !== true) throw new Error('記事の登録状態を確認できませんでした。');
        } else if (!available) {
          const error = rows.length && rows.every(row => row.added === true) ? '表示されたマガジンにはすべて追加済みです。' : '追加できるマガジンがありません。';
          ui.status.textContent = error;
          await result(false, {error});
          return;
        }
        submit.disabled = !selected;
      }
      ui.controls.append(submit); ui.status.textContent = 'noteログイン　@ss_yr';
      if (followAction || removing || action.action === 'unlike') ui.back.focus({preventScroll:true});
      submit.onclick = async () => {
        if (writing || finished || (magazineAction && !selected)) return;
        writing = true; submit.disabled = true; ui.back.disabled = true;
        if (choices) choices.disabled=true;
        const body = selected ? { ...action, action:removing ? 'remove' : 'add', magazine:selected.key } : action;
        const magazineTitle = selected?.title;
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
          await result(true, {result:{already:verified.already===true,pending,magazine:body.magazine,magazineTitle}});
          ui.controls.replaceChildren();
          ui.status.textContent = pending ? '送信済みです。反映結果をnoteで確認してください。' :
            text+'を確認しました。';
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
