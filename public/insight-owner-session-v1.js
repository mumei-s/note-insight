// Use an already-open note tab's login for an explicit INSIGHT action.
(() => {
  'use strict';
  const uuid = /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i;
  const article = /^n[\da-f]{12}$/, magazine = /^m[\da-f]{12}$/;
  const creator = /^[a-z\d_-]{1,80}$/i;
  // Older note tabs discard magazine covers and read-only memberships.
  const scope = 'insight-owner-session:v3:';
  const offerTime = 1500, maxTime = 85000;
  const unavailable = () => Object.assign(new Error('利用できるnoteタブがありません。noteで本人確認を続けてください。'), {code:'NOTE_FIRST_PARTY_REQUIRED'});
  const stopped = () => new Error('INSIGHTとの接続を終了しました。');
  const key = (id, kind) => scope + id + ':' + kind;
  function operation(input) {
    const action = input?.action;
    const hasCreator = typeof input?.creator === 'string' && creator.test(input.creator);
    if (action === 'status') {
      const keys = input.articles === undefined ? [] : input.articles;
      if ((input.creator !== undefined && !hasCreator) || !Array.isArray(keys) || keys.length > 12 ||
          !keys.every(key => typeof key === 'string' && article.test(key)) ||
          new Set(keys).size !== keys.length || (!hasCreator && !keys.length)) throw new Error('操作対象を確認できません。');
      const fields = input.fields;
      if (fields !== undefined && (!Array.isArray(fields) || !fields.length || fields.length > 2 ||
          new Set(fields).size !== fields.length || [...fields].some(field => field !== 'liked' && field !== 'added')))
        throw new Error('状態の取得項目を確認できません。');
      return {action, ...(hasCreator ? {creator:input.creator} : {}), articles:[...keys],
        ...(fields ? {fields:[...fields]} : {})};
    }
    if (action === 'follow' || action === 'unfollow') {
      if (!hasCreator || input.creator.toLowerCase() === 'ss_yr') throw new Error('操作対象を確認できません。');
      return {action, creator:input.creator};
    }
    if (typeof input?.article !== 'string' || !article.test(input.article)) throw new Error('記事を確認できません。');
    if (['magazines','like','unlike'].includes(action)) return {action, article:input.article};
    if (['add','remove'].includes(action) && typeof input.magazine === 'string' && magazine.test(input.magazine))
      return {action, article:input.article, magazine:input.magazine};
    throw new Error('操作を確認できません。');
  }
  function magazineResult(reply) {
    if (!Array.isArray(reply?.magazines)) throw new Error('マガジン一覧を確認できませんでした。');
    const rows = reply.magazines.filter(row => magazine.test(row?.key || '')).map(row => {
      let cover;
      if (typeof row.thumbnail === 'string' && row.thumbnail.startsWith('https://')) {
        try {
          const url = new URL(row.thumbnail);
          if (!url.username && !url.password) cover = url.href;
        } catch { /* This row can still be rendered without a cover. */ }
      }
      return {key:row.key, title:String(row.title || row.key), ...(cover ? {thumbnail:cover} : {}),
        ...(typeof row.added === 'boolean' ? {added:row.added} : {}),
        ...(row.editable === false ? {editable:false} : {})};
    });
    return {magazines:rows, ...(typeof reply.added === 'boolean' ? {added:reply.added} : {})};
  }
  function safeResult(request, reply) {
    const action = request.action;
    if (action === 'status') {
      const states = new Map();
      const fields = request.fields || ['liked','added'];
      const withCount = request.articles.length === 1 && fields.length === 1 && fields[0] === 'liked';
      if (reply?.states !== undefined && !Array.isArray(reply.states)) throw new Error('記事の状態を確認できません。');
      for (const row of reply?.states || []) {
        if (!request.articles.includes(row?.key)) continue;
        states.set(row.key, {key:row.key,
          ...(fields.includes('liked') && typeof row.liked === 'boolean' ? {liked:row.liked} : {}),
          ...(fields.includes('added') && typeof row.added === 'boolean' ? {added:row.added} : {}),
          ...(withCount && Number.isSafeInteger(row.likeCount) && row.likeCount >= 0 ? {likeCount:row.likeCount} : {})});
      }
      return {states:[...states.values()], ...(request.creator && typeof reply?.following === 'boolean' ? {following:reply.following} : {})};
    }
    if (action === 'magazines') return magazineResult(reply);
    if (typeof reply?.already !== 'boolean') throw new Error('noteの反映を確認できませんでした。');
    return {already:reply.already,...(reply.verified === false ? {verified:false} : {})};
  }
  function storage() {
    const gm = typeof GM !== 'undefined' ? GM : {};
    const get = gm.getValue?.bind(gm) || (typeof GM_getValue === 'function' && GM_getValue);
    const set = gm.setValue?.bind(gm) || (typeof GM_setValue === 'function' && GM_setValue);
    const remove = gm.deleteValue?.bind(gm) || (typeof GM_deleteValue === 'function' && GM_deleteValue);
    const listen = gm.addValueChangeListener?.bind(gm) || (typeof GM_addValueChangeListener === 'function' && GM_addValueChangeListener);
    const unlisten = gm.removeValueChangeListener?.bind(gm) || (typeof GM_removeValueChangeListener === 'function' && GM_removeValueChangeListener);
    return get && set && remove && listen && unlisten ? {get,set,remove,listen,unlisten} : null;
  }
  // Subscribe before reading: events can precede the first asynchronous GM read.
  function wait(store, slot, accept, expires, signal) {
    return new Promise((resolve,reject) => {
      let ended = false, listener;
      const detach = id => { if (id !== undefined) Promise.resolve(store.unlisten(id)).catch(() => {}); };
      function finish(value, error) {
        if (ended) return;
        ended = true; clearTimeout(timer); detach(listener); signal.removeEventListener('abort',abort);
        if (error) reject(error); else resolve(value);
      }
      function abort() { finish(null,stopped()); }
      function check(value) { if (!ended && Date.now() < expires && value && accept(value)) finish(value); }
      const timer = setTimeout(abort, Math.max(0,expires-Date.now()));
      if (signal.aborted) { abort(); return; }
      signal.addEventListener('abort',abort,{once:true});
      Promise.resolve().then(() => store.listen(slot,(_key,_old,value) => check(value))).then(id => {
        if (ended) { detach(id); return; }
        listener = id; return Promise.resolve(store.get(slot,null)).then(check);
      }).catch(error => finish(null,error));
    });
  }

  function listen(channel, api) {
    const store = storage();
    if (!store || location.origin !== 'https://note.com' || window.top !== window.self) return;
    const worker = crypto.randomUUID(), active = new Map();
    async function respond(ping) {
      if (!uuid.test(ping?.id || '') || !Number.isFinite(ping.until) ||
          ping.until <= Date.now() || ping.until > Date.now()+offerTime+1000 || active.has(ping.id)) return;
      const id = ping.id, lifetime = new AbortController();
      active.set(id,lifetime);
      const offer = key(id,'offer'), chosen = key(id,'request'), result = key(id,'event'), permit = key(id,'permit');
      let selected = false;
      try {
        await store.set(offer,{worker});
        const choice = await wait(store,chosen,value => uuid.test(value.worker || ''),ping.until+1500,lifetime.signal);
        if (choice.worker !== worker) return;
        selected = true;
        const action = operation(choice), until = Number(choice.until);
        async function current() {
          if (lifetime.signal.aborted || !Number.isFinite(until) || Date.now() >= until || until > Date.now()+maxTime+1000)
            throw stopped();
          const now = await store.get(chosen,null);
          if (now?.worker !== worker || now?.until !== until ||
              JSON.stringify(operation(now)) !== JSON.stringify(action)) throw stopped();
        }
        async function authorize() {
          await current();
          const seq = crypto.randomUUID();
          await store.set(result,{worker,kind:'authorize',seq});
          const grant = await wait(store,permit,value => value.worker === worker && value.seq === seq,until,lifetime.signal);
          if (grant.ok !== true || !Number.isFinite(grant.until) || Date.now() >= grant.until) throw stopped();
          await current();
        }
        await current();
        const answer = await api.act(action,null,current,authorize);
        await current();
        await store.set(result,{worker,kind:'done',ok:true,value:safeResult(action,answer)});
      } catch (error) {
        if (selected && (await store.get(chosen,null))?.worker === worker) await Promise.resolve(store.set(result,{worker,kind:'done',ok:false,
          ...(error?.code === 'NOTE_FIRST_PARTY_REQUIRED' ? {code:error.code} : {}),
          error:String(error?.message || 'noteとの通信に失敗しました。').slice(0,300)})).catch(()=>{});
      } finally { active.delete(id); }
    }
    const broadcast = scope + channel + ':find';
    // No polling, DOM, or note network request at normal page startup.
    void Promise.resolve(store.listen(broadcast,(_key,_old,value) => { if (value) void respond(value).catch(()=>{}); })).catch(()=>{});
    window.addEventListener('pagehide',() => { for (const controller of active.values()) controller.abort(); });
    // The manager removes the listener with the realm. Keep it for BFCache resumes.
  }

  async function run(channel, input, {current,authorize}, signal) {
    if (location.origin !== 'https://mumei-s.github.io' || window.top !== window.self) throw unavailable();
    const store = storage(), action = operation(input);
    const readOnly = action.action === 'status' || action.action === 'magazines';
    const followOperation = action.action === 'follow' || action.action === 'unfollow';
    if (!store) throw unavailable();
    const id = crypto.randomUUID(), until = Date.now()+maxTime, searchUntil = Date.now()+offerTime;
    const offer=key(id,'offer'), chosen=key(id,'request'), result=key(id,'event'), permit=key(id,'permit');
    let granted = false;
    function assertCurrent() { if (signal.aborted || Date.now() >= until) throw stopped(); current(); }
    try {
      assertCurrent();
      await store.set(scope+channel+':find',{id,until:searchUntil});
      let candidate;
      try { candidate = await wait(store,offer,v => uuid.test(v.worker || ''),searchUntil,signal); }
      catch { assertCurrent(); throw unavailable(); }
      const worker = candidate.worker;
      assertCurrent(); await store.set(chosen,{...action,worker,until});
      async function checkChoice() {
        const choice = await store.get(chosen,null);
        if (choice?.worker !== worker || choice?.until !== until ||
            JSON.stringify(operation(choice)) !== JSON.stringify(action)) throw stopped();
        assertCurrent();
      }
      let seen = '';
      for (;;) {
        const message = await wait(store,result,v => v.worker === worker && (v.kind === 'done' ||
          (v.kind === 'authorize' && uuid.test(v.seq || '') && v.seq !== seen)),until,signal);
        await checkChoice();
        if (message.kind === 'done') {
          if (!message.ok) {
            const error = new Error(String(message.error || 'noteの反映を確認できませんでした。'));
            if (!granted && message.code === 'NOTE_FIRST_PARTY_REQUIRED') error.code = message.code;
            throw error;
          }
          const value = safeResult(action,message.value);
          if (!readOnly && !granted && !value.already) throw stopped();
          return value;
        }
        if (granted || readOnly) throw stopped();
        seen = message.seq;
        await authorize(); await checkChoice();
        if (followOperation && sessionStorage.getItem('insight-owner-follow-enabled') !== '1')
          throw new Error('フォロー操作をONにしてください。');
        // Permission is specific to one address, one worker and one challenge.
        granted = true; await store.set(permit,{worker,seq:seen,ok:true,until:Math.min(until,Date.now()+8000)});
      }
    } catch (error) {
      // Once a POST may have taken place, a timeout must never offer replay
      // in a different note tab.
      if (granted) return {already:false,verified:false};
      throw error;
    } finally {
      await Promise.allSettled([offer,chosen,result,permit].map(slot => Promise.resolve().then(() => store.remove(slot))));
    }
  }
  globalThis.InsightOwnerSession = Object.freeze({listen,run,magazineResult});
})();
