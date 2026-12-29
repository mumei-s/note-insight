// The transport never receives note cookies. Only verified owner operations and their projections cross devices.
(() => {
  'use strict';
  const reads = new Set(['catalog','articles','status','magazines']);
  const writes = new Set(['add','remove','like','unlike','follow','unfollow','magazine-batch']);
  const articleKey = /^n[0-9a-f]{12}$/, magazineKey = /^m[0-9a-f]{12}$/;
  const iso = () => new Date().toISOString();
  function start(api) {
    let stopped = false, suspended = false, timer = 0, busy = false, warming = false, warmedAt = 0;
    let lastReady = 0, warmIdentity = '', wakeAgain = false, idle = 0, unlock, seeking = false, leader = false;
    const pendingReads = new Map(), recentReads = new Map(), retries = new Map(), pages = new Map();
    // A feed can shift a single article and change every six-key batch. Remember
    // only successfully published, complete rows, never the values or credentials.
    const hydrated = new Map(), freshness = 300000;
    let checkpointScope = '', hydrationEpoch = 0;
    const activeJobs = new Map(), controls = new Map(), receipts = new Map();
    let lifecycle = 0, receiptTimer=0, deferredClaim=false;
    // A writes-only claim cannot consume a queued status check. Keep the
    // wake until a full claim, even if the older lease saw an empty queue.
    function drainDeferred() {
      if (deferredClaim && !activeJobs.size && !warming) wake();
    }
    const paused = () => Object.assign(new Error('連携端末が休止しました。'),{code:'OWNER_DEVICE_PAUSED'});
    // A release is fenced by the original lease. It never creates a new job.
    async function release(token,claim) {
      try {
        await api.rpc(token,{op:'release',...claim});
        api.released?.(claim.id);
      } catch (error) {
        if (error?.status!==409) throw error;
      }
    }
    function retire(id,lease,drain=true) {
      if (activeJobs.get(id)===lease) {
        activeJobs.delete(id); controls.delete(id); if(drain) wake(); else drainDeferred();
      }
    }
    // A completed note response is never converted into an error receipt just
    // because the receipt transport failed. Retry the exact same fenced finish.
    async function flushReceipts(force=false) {
      if (!receipts.size || stopped || suspended) return;
      const token=await Promise.resolve(api.token()).catch(()=>'');
      for (const [id,entry] of receipts) {
        if (!token || token!==entry.token) { receipts.delete(id); continue; }
        if (entry.sending || !force && (entry.attempts>=2 || Date.now()<entry.nextAt)) continue;
        await entry.send();
        if (receipts.has(id)) break;
      }
      scheduleReceiptRetry();
    }
    function scheduleReceiptRetry() {
      clearTimeout(receiptTimer);
      if (stopped || suspended) return;
      const due=[...receipts.values()].filter(entry=>!entry.sending && entry.attempts<2).map(entry=>entry.nextAt);
      if (due.length) receiptTimer=setTimeout(()=>void flushReceipts(),Math.max(1,Math.min(...due)-Date.now()));
    }
    let signal, signalToken, retryAt = 0, writeGeneration = 0;
    let foregroundDrain = document.visibilityState === 'visible', fallbackAt = 0;
    // In production the wake channel and a bounded safety check replace continuous
    // gallery crawling. Explicit reads and result verification remain available.
    const reactive = api.reactive === true;
    const fallbackInterval = 60000;
    // Same-origin liveness hints carry no job data and never authorize work.
    // A separate lock elects at most one substitute. Never steal the reader's
    // lock, touch its checkpoint, or cancel an already leased mutation.
    let peers, standby=false, hinted=false, lastPeer=Date.now(), lastClaim=0, probe;
    const trace=event=>api.trace?.(event);
    function pulse() {
      try { peers?.postMessage('active'); } catch { /* optional local hint */ }
    }
    function openPeers() {
      if (!reactive || peers || typeof BroadcastChannel!=='function' ||
          typeof navigator==='undefined' || !navigator.locks) return;
      try {
        peers=new BroadcastChannel('insight-owner-receiver-v1');
        peers.onmessage=({data})=>{
          if (stopped || suspended) return;
          if (data==='check' && leader && !standby && Date.now()-lastClaim<120000) pulse();
          if (data!=='active' || leader && !standby) return;
          lastPeer=Date.now();
          probe?.(true);
          if (standby) {
            trace('primary-returned');
            disconnect(); unlock?.(); later(12500);
          }
        };
      } catch { peers=undefined; }
    }
    async function hold(backup) {
      foregroundDrain=false; hinted=false;
      leader=true; standby=backup; lastClaim=Date.now();
      if (backup) trace('standby-start');
      const released=new Promise(resolve=>{unlock=resolve;});
      void cycle(backup);
      await released;
      leader=false; standby=false; unlock=undefined;
    }
    async function checkPeer(locks) {
      const epoch=lifecycle;
      seeking=true; hinted=false;
      await locks.request('insight-owner-standby-v1',{ifAvailable:true},async lock=>{
        if (!lock || suspended || stopped || epoch!==lifecycle) {
          seeking=false; later(12500); return;
        }
        const alive=await new Promise(resolve=>{
          const deadline=setTimeout(()=>probe?.(false),1500);
          probe=value=>{clearTimeout(deadline);probe=undefined;resolve(value);};
          try { peers.postMessage('check'); } catch { probe(true); }
        });
        seeking=false;
        if (suspended || stopped || epoch!==lifecycle) return;
        if (document.visibilityState==='visible') { wakeAgain=false; wake(); return; }
        if (alive) { wakeAgain=false; later(12500); return; }
        await hold(true);
      });
    }
    function disconnect() { signal?.stop(); signal = undefined; signalToken = undefined; }
    const closed = () => { if (stopped) throw new Error('同期を終了しました。'); };
    const keyOf = r => r.action + ':' + (r.creator || '') + ':' + (r.page || '') + ':' +
      (r.article || '') + ':' + (r.articles || []).join(',') + ':' + (r.fields || []).join(',');
    const later = ms => { if (!stopped && !suspended) { clearTimeout(timer); timer = setTimeout(tick,ms); } };
    const autoStatus = r => r.action === 'status' && !r.fields && Array.isArray(r.articles);
    function fresh(at, now) { return Number.isSafeInteger(at) && at > 0 && at <= now && now-at < freshness; }
    function remaining(r,now) {
      const articles=r.articles.filter(key=>!fresh(hydrated.get(key),now));
      const creator=r.creator && !fresh(hydrated.get('@'+r.creator),now) ? r.creator : '';
      return articles.length || creator ? {action:'status',...(articles.length?{articles}:{}),...(creator?{creator}:{})} : null;
    }
    function rememberStatus(r,answer,at) {
      if (!fresh(at,Date.now())) return;
      if (r.creator && typeof answer?.following==='boolean') hydrated.set('@'+r.creator,at);
      if (Array.isArray(answer?.states)) for (const row of answer.states) {
        if (r.articles?.includes(row?.key) && typeof row.liked==='boolean' && typeof row.added==='boolean')
          hydrated.set(row.key,at);
      }
      while (hydrated.size > 1000) hydrated.delete(hydrated.keys().next().value);
    }
    function invalidate(r,save=false) {
      hydrationEpoch++;
      const before=hydrated.size;
      if (!r) hydrated.clear();
      else {
        if (r.creator) hydrated.delete('@'+r.creator);
        if (r.article) hydrated.delete(r.article);
        for (const key of r.articles || []) hydrated.delete(key);
      }
      // Only a worker holding a job should persist its queue here. A native
      // like or a remote completion can reach many inactive tabs at once.
      if (save && hydrated.size!==before) checkpoint();
    }
    function enqueue(request, force = false) {
      const k = keyOf(request);
      if (force && autoStatus(request)) invalidate(request);
      if (force || (!pendingReads.has(k) && (autoStatus(request) || (recentReads.get(k) || 0) < Date.now()-freshness))) pendingReads.set(k,{request});
    }
    function retryRead(k,task) {
      if (pendingReads.has(k)) return;
      const delay = Math.min((retries.get(k)?.delay || 15000)*2,1800000);
      retries.set(k,{next:Date.now()+delay,delay});
      pendingReads.set(k,task);
    }
    function deferMagazines(missing) {
      if (stopped) return;
      for (const {article,result,observedAt} of missing) {
        if (!articleKey.test(article)) continue;
        const request = {action:'magazines',article};
        const k = keyOf(request), previous = pendingReads.get(k);
        const task = {request,result,observedAt};
        if (previous?.result && result && observedAt > previous.observedAt) pendingReads.set(k,task);
        else retryRead(k,task);
      }
      checkpoint();
    }
    function checkpoint() {
      if (!api.saveCheckpoint || !warmIdentity) return;
      // A restored tab can still have its old queue in memory after losing the lock.
      if (!leader && typeof navigator !== 'undefined' && navigator.locks) return;
      // A missing first-page boundary makes a restart look like an entirely
      // new archive. Keep it even after browsing many other galleries.
      const selected = [...pages].filter(([creator])=>creator!=='ss_yr').slice(-16);
      if (pages.has('ss_yr')) selected.push(['ss_yr',pages.get('ss_yr')]);
      const chains = selected.map(([creator,chain])=>{
        const tail = [...chain].slice(-350);
        const head = [1,2].filter(n=>chain.has(n) && !tail.some(([page])=>page===n));
        return [creator,[...head.map(n=>[n,chain.get(n)]),...tail]];
      });
      // After a restart, refetch a queued picker. During this session keep the
      // actual read so a failed upload can retry without another call to note.
      const savedAt=Date.now();
      const rows=checkpointScope ? [...hydrated].filter(([,at])=>fresh(at,savedAt)) : [];
      void Promise.resolve(api.saveCheckpoint({at:warmedAt,savedAt,requests:[...pendingReads.values()].map(task=>task.request),chains,
        ...(checkpointScope?{scope:checkpointScope,rows}:{})})).catch(()=>{});
    }
    async function loadCheckpoint(token) {
      if (warmIdentity === token) return;
      const reset = !!warmIdentity;
      warmIdentity = token; warmedAt = 0; hydrated.clear();
      if (reset) { pendingReads.clear(); recentReads.clear(); retries.clear(); pages.clear(); }
      checkpointScope = await Promise.resolve(api.checkpointScope?.(token)).catch(()=>'') || '';
      const saved = await Promise.resolve(api.loadCheckpoint?.()).catch(()=>null);
      if (!saved || (saved.scope && saved.scope!==checkpointScope) || !Number.isFinite(saved.at) || (saved.savedAt ?? saved.at) < Date.now()-86400000) return;
      if (checkpointScope && saved.scope===checkpointScope && Array.isArray(saved.rows)) {
        for (const row of saved.rows.slice(-1000)) {
          if (Array.isArray(row) && typeof row[0]==='string' && (articleKey.test(row[0]) || /^@[a-z0-9_-]{1,80}$/i.test(row[0])) &&
              fresh(row[1],Date.now())) hydrated.set(row[0],row[1]);
        }
      }
      warmedAt = saved.at<=Date.now() ? saved.at : 0;
      for (const task of saved.requests || []) if (task && reads.has(task.action) && (!reactive || !['catalog','articles'].includes(task.action))) enqueue(task);
      for (const [creator,entries] of saved.chains || []) if (!pages.has(creator)) pages.set(creator,new Map(entries));
    }
    async function ownerToken(receiving=false) {
      closed();
      const token = await api.token(receiving);
      if (!token) throw new Error('連携端末の本人確認を待っています。');
      closed();
      return token;
    }
    async function ready() {
      if (!lastReady || Date.now()-lastReady > 45000) {
        await api.ready(); closed(); lastReady = Date.now();
      }
    }
    async function observe(input, result, observedAt = iso(), fixedToken, committed = false) {
      if (!reads.has(input.action) || !result || stopped) return;
      const request = {action:input.action};
      for (const key of ['creator','page','article','articles','fields']) if (input[key] !== undefined) request[key] = input[key];
      const token = fixedToken || await ownerToken();
      closed();
      if (!committed) await api.rpc(token,{op:'publish',request,result,observedAt});
      closed();
      if (request.action === 'magazines') {
        const k = keyOf(request), queued = pendingReads.get(k);
        if (queued?.result && queued.observedAt <= observedAt) { pendingReads.delete(k); retries.delete(k); }
      }
      // A fetched gallery page primes its row lamps and membership pickers, including pages after a sparse page.
      if (request.action === 'articles') {
        const creator = request.creator, page = request.page || 1;
        const keys = [...new Set((result.articles || []).map(row => row?.key).filter(k => articleKey.test(k)))];
        const signature = keys.join(',');
        const chain = pages.get(creator) || new Map();
        const previous = chain.get(page-1), unchanged = chain.get(page) === signature;
        chain.set(page,signature); pages.set(creator,chain);
        const checkFollowing = creator !== 'ss_yr' && page === 1;
        for (let i=0;i<keys.length;i+=6) enqueue({action:'status',articles:keys.slice(i,i+6),
          ...(i===0 && checkFollowing?{creator}:{})});
        if (!keys.length && checkFollowing) enqueue({action:'status',creator});
        if (!api.statusPublishesMagazines) for (const article of keys) enqueue({action:'magazines',article});
        // A server that ignores page= can return the same last page forever.
        const repeated = signature ? previous === signature : previous === '' && chain.get(page-2) === '';
        if (!reactive && result.hasMore && !repeated && (!unchanged || !chain.has(page+1))) enqueue({action:'articles',creator,page:page+1});
        checkpoint();
      }
    }
    function refreshAfter(request,result) {
      // INSIGHT reconciles uncertain batch items by article and magazine after finish.
      if (request.action === 'magazine-batch') return;
      if (['add','remove'].includes(request.action)) {
        const proved = result?.verified === true && !result.pending && result.added === (request.action === 'add');
        if (!proved) enqueue({action:'magazines',article:request.article},true);
      }
      else if (result?.pending || result?.verified === false || typeof result?.already !== 'boolean' && result?.verified !== true) {
        if (request.article) enqueue({action:'status',articles:[request.article],fields:['liked']},true);
        else if (request.creator) enqueue({action:'status',creator:request.creator},true);
      }
    }
    async function work(token, job, foregroundLeaseOnly) {
      const {id,lease,request} = job;
      if (writes.has(request?.action) || ['status','magazines'].includes(request?.action)) invalidate(request,true);
      const claim = {id,lease};
      let touched = Date.now(), active = true, lost = false, renewing, cancelled = false, authorized = false;
      let releasing, heartbeat;
      const releaseOnce = () => releasing ||= release(token,claim).catch(error=>{releasing=undefined;throw error;});
      function lostLease() {
        lost = true;
        retire(id,lease);
      }
      function ensureActive() {
        if (cancelled || suspended || stopped) throw paused();
        if (!active || lost || activeJobs.get(id)!==lease) throw new Error('連携端末の接続が変わりました。');
      }
      async function current() {
        ensureActive();
        if (token !== await ownerToken()) throw new Error('連携端末の接続が変わりました。');
        ensureActive();
        if (Date.now()-touched >= 20000) await renew();
        ensureActive();
      }
      async function renew() {
        ensureActive();
        // A callback delivered after Android resumes may describe an
        // already expired lease. Never date it from callback delivery.
        const sent=Date.now();
        if (!renewing) renewing = Promise.resolve(api.rpc(token,{op:'renew',...claim}))
          .then(() => {
            touched=sent;
            if (Date.now()-sent>=90000) throw paused();
          },error => { lostLease(); throw error; }).finally(() => { renewing = null; });
        return renewing;
      }
      async function authorize() {
        await current(); await renew(); ensureActive();
        authorized=true;
      }
      // Stop future writes synchronously. Before the first authorization it
      // is safe to release immediately, even if a read is still in flight.
      // After authorization, wait for act() to settle; another worker must
      // not take over while a note mutation can still be in flight.
      const tryRelease = () => {
        if (cancelled && !authorized && !lost && active) void releaseOnce().then(()=>retire(id,lease)).catch(()=>{});
      };
      controls.set(id,{cancel() {
        cancelled=true; clearInterval(heartbeat); tryRelease();
      },tryRelease});
      heartbeat = setInterval(() => { if (active && !cancelled) void renew().catch(()=>{}); },25000);
      async function finish(body) {
        const entry={token,sending:false,nextAt:0,attempts:0,confirmed:false,async send() {
          if(entry.sending) return;
          entry.sending=true; entry.attempts++;
          try {
            await api.rpc(token,body);
            if(receipts.get(id)===entry) receipts.delete(id); entry.confirmed=true;
            if (writes.has(request.action)) api.completed?.(id);
          } catch(error) {
            if(error?.status===409 || error?.status===401 || error?.status===403) { if(receipts.get(id)===entry) receipts.delete(id); }
            else entry.nextAt=Date.now()+15000;
            // Preserve the actual receipt for a later lifecycle/network wake.
          } finally { entry.sending=false; scheduleReceiptRetry(); }
        }};
        receipts.set(id,entry);
        await entry.send();
        return entry.confirmed;
      }
      const seenAt = iso();
      try {
        if (!reads.has(request?.action) && !writes.has(request?.action)) throw new Error('操作を確認できません。');
        if (['follow','unfollow'].includes(request.action) && request.confirmed !== true) throw new Error('フォロー操作の確認が必要です。');
        await current();
        let result;
        if (request.action === 'magazine-batch' && !api.batchMagazines) {
          const {article,changes} = request;
          if (!articleKey.test(article) || !Array.isArray(changes) || !changes.length ||
              changes.some(c => !magazineKey.test(c?.magazine) || typeof c.added !== 'boolean') ||
              new Set(changes.map(c=>c.magazine)).size !== changes.length) throw new Error('選択したマガジンを確認できません。');
          const applied = [];
          for (const c of changes) {
            await current();
            try {
              const r = await api.act({action:c.added?'add':'remove',article,magazine:c.magazine},current,authorize,undefined,job.reclaimed===true);
              applied.push({...c,verified:typeof r?.already === 'boolean' && r.verified !== false && !r.pending});
            } catch (err) {
              if (lost || cancelled || err?.code === 'OWNER_DEVICE_PAUSED' || err?.code === 'NOTE_FIRST_PARTY_REQUIRED' || err?.code === 'NOTE_ACCOUNT_CHANGED') throw err;
              applied.push({...c,verified:false,error:String(err?.message || '反映を確認できません。').slice(0,180)});
            }
          }
          result = {changes:applied};
        } else {
          result = await api.act(request,current,authorize,
            request.action==='magazine-batch' && Array.isArray(job.ownedMagazines) ? job.ownedMagazines : undefined,
            job.reclaimed===true);
        }
        // Only the server's validated result can establish a confirmation.
        // This sample is taken before the receipt RPC, not when the UI sees it.
        const noteResultAt = writes.has(request.action) ? iso() : undefined;
        // If act() returned a result, it is safe to send that exact receipt
        // even during pagehide/freeze. The server still checks lease and owner.
        if (lost) return;
        if (!stopped && token !== await api.token()) { await releaseOnce().catch(()=>{}); return; }
        if (!authorized && cancelled) { await releaseOnce().catch(()=>{}); return; }
        const confirmed=await finish({op:'finish',...claim,result,observedAt:seenAt,...(noteResultAt?{noteResultAt}:{})});
        if (!confirmed || cancelled || stopped || suspended) return;
        if (reads.has(request.action)) {
          if (!foregroundLeaseOnly && request.action === 'articles') await observe(request,result,seenAt,token,true);
        } else refreshAfter(request,result);
      } catch (error) {
        if (!active || lost) return;
        if (cancelled || error?.code==='OWNER_DEVICE_PAUSED') {
          // act has now settled: there is no further note request from this
          // lease. A reclaimed write must reconcile actual membership first.
          await releaseOnce().catch(()=>{});
          retire(id,lease);
        } else if (error?.code === 'NOTE_FIRST_PARTY_REQUIRED' || error?.code === 'NOTE_ACCOUNT_CHANGED') {
          lastReady = 0;
          retryAt = Date.now()+15000;
          await releaseOnce();
        } else {
          await finish({op:'finish',...claim,error:String(error?.message || '操作結果を確認できません。').slice(0,250)});
        }
      } finally { active = false; clearInterval(heartbeat); }
    }
    async function warm(token) {
      if (api.prefetch === false || warming || stopped) return;
      const now = Date.now();
      if (!reactive && now-warmedAt >= freshness) {
        warmedAt = now;
        // Recheck the feed on schedule. Individual successful status reads
        // keep their own five-minute clock, including delayed retries.
        if (api.catalog !== false) enqueue({action:'catalog'},true);
        enqueue({action:'articles',creator:'ss_yr',page:1},true);
      }
      let item, r, pruned=false;
      for (const [key,task] of pendingReads) {
        if ((retries.get(key)?.next || 0)>now) continue;
        r=autoStatus(task.request) && !retries.has(key) ? remaining(task.request,now) : task.request;
        if (r) { item=[key,task]; break; }
        pendingReads.delete(key); pruned=true;
      }
      if (!item) { if (pruned) checkpoint(); return; }
      const [k,task] = item;
      pendingReads.delete(k);
      warming = true;
      const seenAt = task.observedAt || iso();
      const generation = writeGeneration, epoch = hydrationEpoch;
      async function current() {
        closed(); if (token !== await ownerToken()) throw new Error('連携端末の接続が変わりました。');
        if (generation !== writeGeneration) throw Object.assign(new Error('操作を先に反映します。'),{code:'WARM_READ_PAUSED'});
      }
      try {
        await current();
        const answer = task.result || await api.act(r,current,async () => { throw new Error('読み込み専用です。'); });
        if (r.action === 'magazines') { task.result = answer; task.observedAt = seenAt; }
        await current(); await observe(r,answer,seenAt,token);
        retries.delete(k);
        if (autoStatus(task.request)) {
          if (epoch===hydrationEpoch && generation===writeGeneration && token===warmIdentity) rememberStatus(r,answer,now);
        } else recentReads.set(k,Date.now());
        if (recentReads.size > 1000) for (const [key,time] of recentReads) { if (time < Date.now()-freshness) recentReads.delete(key); }
      } catch(error) {
        // Keep a failed intermediate page or article queued, without blocking newer reads.
        if (!stopped) {
          if (error?.code==='WARM_READ_PAUSED') { if (!pendingReads.has(k)) pendingReads.set(k,{request:task.request}); }
          else retryRead(k,task);
        }
      } finally { warming = false; checkpoint(); drainDeferred(); }
    }
    // A frozen tab can retain the hydration lock indefinitely. On an explicit
    // foreground wake, handle only jobs leased by the server, including queued
    // status checks. The lock holder alone owns prefetch and its checkpoint.
    function tick() {
      const locks = typeof navigator !== 'undefined' && navigator.locks;
      if (stopped || suspended) return;
      if (seeking) { wakeAgain=true; return; }
      if (!locks || leader) { foregroundDrain=false; hinted=false; void cycle(standby); return; }
      openPeers();
      seeking = true;
      void ownerToken(true).then(()=>locks.request('insight-owner-cloud-device-v1',{ifAvailable:true},async lock => {
        seeking = false;
        if (stopped || suspended) return;
        if (!lock) {
          // An open note/INSIGHT tab must recover even when a frozen peer cannot
          // release its origin lock or the previous socket missed a wake.
          const visible = document.visibilityState==='visible';
          // Use existing lock checks, never an extra periodic poll. A queued
          // hint gets an immediate local challenge. A lost socket can also
          // recover after two minutes without a successful primary claim.
          if (!visible && peers && (hinted || Date.now()-lastPeer>=120000)) {
            await checkPeer(locks);
          } else if (visible && (foregroundDrain || reactive && Date.now()>=fallbackAt)) {
            foregroundDrain=false;
            fallbackAt=Date.now()+fallbackInterval;
            await cycle(true);
          } else {
            // Do not retain an extra WebSocket after a fallback tab is hidden.
            if (document.visibilityState==='hidden') disconnect();
            // No network calls while probing a held lock. A visible fallback
            // with no push receives at most one safety claim per minute.
            later(reactive && visible ? Math.max(1000, fallbackAt-Date.now()) : 12500);
          }
          return;
        }
        await hold(false);
      })).catch(()=>{seeking=false;later(12500);});
    }
    async function cycle(foregroundLeaseOnly=false) {
      const takingOver=standby;
      const relinquished=()=>takingOver && !standby;
      if (busy || stopped || suspended) return;
      busy = true; let delay = 6500; const epoch=lifecycle;
      try {
        if (activeJobs.size >= 2) { delay=reactive ? null : 1000; return; }
        if (Date.now()<retryAt) { delay=Math.max(1000,retryAt-Date.now()); return; }
        const token = await ownerToken(true);
        if (signalToken && signalToken !== token) disconnect();
        await api.admit?.();
        await flushReceipts();
        if (lifecycle!==epoch || suspended || stopped) return;
        await ready();
        if (!foregroundLeaseOnly && api.prefetch !== false) await loadCheckpoint(token);
        closed();
        if (suspended || lifecycle!==epoch || relinquished()) return;
        // The server prioritizes writes. Always reserve the second slot for them.
        const writesOnly=!!(activeJobs.size || warming);
        if (reactive) deferredClaim=writesOnly;
        const {job,wake:config} = await api.rpc(token,{op:'claim',...(writesOnly?{writesOnly:true}:{})});
        if (stopped || suspended || lifecycle!==epoch) {
          if (job) await release(token,{id:job.id,lease:job.lease}).catch(()=>{});
          return;
        }
        if (leader && !standby) { lastClaim=Date.now(); pulse(); }
        if (relinquished()) { if(job) await release(token,{id:job.id,lease:job.lease}); return; }
        if (config) {
          if (!signal) { signal=globalThis.InsightOwnerWake?.listen('queued',wake,wake); signalToken=token; }
          signal?.update(config);
        } else if (signal) disconnect();
        if (job && activeJobs.get(job.id)!==job.lease) {
          idle=0; activeJobs.set(job.id,job.lease);
          if (writes.has(job.request?.action)) writeGeneration++;
          void work(token,job,foregroundLeaseOnly).catch(()=>{}).finally(()=>{
            retire(job.id,job.lease,!reactive || job.queueEmpty!==true || pendingReads.size>0);
          });
          // Drain an available second slot directly when background timers may be suspended.
          if (job.queueEmpty!==true && (document.visibilityState==='hidden' || foregroundLeaseOnly) && activeJobs.size<2) wakeAgain=true;
          if (job.queueEmpty!==true && foregroundLeaseOnly && document.visibilityState==='visible') foregroundDrain=true;
          // The claim transaction already saw that no other job was pending.
          // A new queued broadcast still wakes immediately; don't issue an
          // empty trailing claim just to rediscover the same queue state.
          delay=reactive && job.queueEmpty===true
            ? (foregroundLeaseOnly && !takingOver ? fallbackInterval : signal?.connected?.() ? 90000 : 45000)
            : reactive && activeJobs.size>=2 ? null : 120;
        }
        else {
          idle++;
          if (!foregroundLeaseOnly && !activeJobs.size) void warm(token).catch(()=>{});
          // Only back off after a confirmed join and several empty checks.
          // An actual push, lost channel, foreground return or job completion
          // interrupts the safety timer. Never slow down background read work.
          const quiet = idle >= 4 && !activeJobs.size && !warming && !pendingReads.size;
          if (reactive && !activeJobs.size && (takingOver || !warming && !pendingReads.size)) {
            // Preserve immediate event-driven wake; idle safety checks are
            // less frequent than before, including before a channel joins.
            delay = foregroundLeaseOnly && !takingOver ? fallbackInterval : signal?.connected?.() ? 90000 : 45000;
          } else if (reactive && activeJobs.size) delay = null; // completion or a real wake releases the next slot
          else if (quiet && signal?.connected?.()) delay = 45000;
          else delay = document.visibilityState === 'hidden' ? Math.min(18000,5000+1000*idle) : Math.min(9500,1800+450*idle);
        }
      } catch (error) {
        if (error?.status === 401 && typeof api.onUnauthorized === 'function') await Promise.resolve(api.onUnauthorized()).catch(()=>{});
        disconnect(); unlock?.();
        lastReady = 0; delay = error?.code==='NOTE_RECEIVER_ACTIVE' ? fallbackInterval : 15000;
      } finally {
        busy = false;
        if (wakeAgain) { wakeAgain = false; wake(); }
        else if (delay!==null) later(delay);
      }
    }
    function wake() {
      if (stopped) return;
      if (suspended) {
        wakeAgain=true;
        if (document.visibilityState==='visible') resume();
        return;
      }
      idle=0;
      if (document.visibilityState==='visible') foregroundDrain=true;
      if (retryAt>Date.now()) { later(retryAt-Date.now()); return; }
      if (busy || seeking) { wakeAgain=true; return; }
      if (reactive && activeJobs.size>=2) { deferredClaim=true; return; }
      clearTimeout(timer);
      // A delivered push or job completion can start I/O even if a background
      // tab's timer queue is throttled. Locks and busy still serialize claims.
      tick();
    }
    function suspend() {
      if (!suspended) { suspended=true; lifecycle++; trace('suspend'); }
      probe?.(true); peers?.close(); peers=undefined; hinted=false;
      foregroundDrain=false; disconnect(); unlock?.(); clearTimeout(timer); clearTimeout(receiptTimer);
      for (const job of controls.values()) job.cancel();
    }
    function resume() {
      if (stopped) return;
      if (suspended) {
        suspended=false; lastReady=0; fallbackAt=0; trace('resume');
        for (const job of controls.values()) job.tryRelease();
        void flushReceipts(true);
      }
      wakeAgain=false; wake();
    }
    function visibility() {
      if (document.visibilityState==='visible') resume();
      else if (!reactive) wake();
    }
    function stop() {
      stopped = true; suspend();
      window.removeEventListener('online',resume); window.removeEventListener('pageshow',resume);
      window.removeEventListener('pagehide',suspend); document.removeEventListener('freeze',suspend); document.removeEventListener('resume',resume);
      window.removeEventListener('focus',resume); document.removeEventListener('visibilitychange',visibility);
    }
    window.addEventListener('online',resume); window.addEventListener('pageshow',resume); window.addEventListener('pagehide',suspend);
    window.addEventListener('focus',resume); document.addEventListener('visibilitychange',visibility);
    document.addEventListener('freeze',suspend); document.addEventListener('resume',resume); later(80);
    return {wake,hint(){hinted=true;wake();},stop,observe,deferMagazines,invalidate,canReceive:()=>!stopped && !suspended && Date.now()>=retryAt};
  }
  function install(api) {
    const gm = typeof GM !== 'undefined' ? GM : {};
    const get = gm.getValue?.bind(gm) || (typeof GM_getValue === 'function' && GM_getValue);
    const set = gm.setValue?.bind(gm) || (typeof GM_setValue === 'function' && GM_setValue);
    const listen = gm.addValueChangeListener?.bind(gm) || (typeof GM_addValueChangeListener === 'function' && GM_addValueChangeListener);
    const listValues = gm.listValues?.bind(gm) || (typeof GM_listValues === 'function' && GM_listValues);
    const deleteValue = gm.deleteValue?.bind(gm) || (typeof GM_deleteValue === 'function' && GM_deleteValue);
    const unlisten = gm.removeValueChangeListener?.bind(gm) || (typeof GM_removeValueChangeListener === 'function' && GM_removeValueChangeListener);
    const send = gm.xmlHttpRequest?.bind(gm) || (typeof GM_xmlhttpRequest === 'function' && GM_xmlhttpRequest);
    if (!get || !set || (!api.appPage && !send)) return;
    const endpoint = 'https://xxhaerjvrgmnadxjqetz.supabase.co/functions/v1/insight-owner-actions';
    const slot = 'insight-owner-device-v1', presence = slot+':note-active', bus=slot+':signal';
    const probeKey=slot+':receiver-probe', ackKey=slot+':receiver-ack';
    const tabId = String(Math.random()).slice(2);
    const jobId = /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i;
    let login = '', fingerprint = '', previous, stopped = false, verifiedHere = false;
    const sessionError = () => Object.assign(new Error('連携端末の本人確認を待っています。'),{code:'NOTE_ACCOUNT_CHANGED'});
    // Per-tab diagnostics, event names and time only. No URLs, identifiers,
    // credentials or remote telemetry. Storage failures cannot block work.
    function trace(event) {
      try {
        const key='insight-owner-events-v1';
        const rows=JSON.parse(sessionStorage.getItem(key)||'[]');
        sessionStorage.setItem(key,JSON.stringify([...rows.slice(-15),[Date.now(),event]]));
      } catch { /* optional */ }
    }
    function response(status,data) {
      if (status < 200 || status >= 300 || !data?.ok)
        throw Object.assign(new Error('INSIGHTの同期を確認できません（'+status+'）。'),{status});
      return data;
    }
    async function appRequest(headers,body) {
      const controller = new AbortController(), timeout = setTimeout(()=>controller.abort(),12000);
      try {
        const r = await fetch(endpoint,{method:'POST',headers:{'Content-Type':'application/json',...headers},body:JSON.stringify(body),
          signal:controller.signal,cache:'no-store',credentials:'omit',redirect:'error'});
        return response(r.status,await r.json());
      } finally { clearTimeout(timeout); }
    }
    // Bound only pre-claim manager calls. If a callback disappears, allow
    // the normal error backoff to release busy/seeking. No synthetic token,
    // no timeout around a mutation, and a late reply cannot start a job.
    async function receiveReply(pending) {
      if (!pending || typeof pending.then!=='function') return pending;
      let timer;
      try {
        return await Promise.race([pending,new Promise((_,reject)=>{
          timer=setTimeout(()=>{trace('storage-timeout');reject(new Error('受信の応答待ちがタイムアウトしました。'));},12000);
        })]);
      } finally { clearTimeout(timer); }
    }
    function rpc(token,body) {
      const headers = {'X-Owner-Worker':token};
      if (api.appPage) return appRequest(headers,body);
      // GM may lose both callbacks and promise settlement. Bound the RPC,
      // never retry a mutation here. Existing receipt retries keep the lease.
      let deadline, request;
      return new Promise((resolve,reject) => {
        const finish = r => {
          try {
            if (r.finalUrl && r.finalUrl !== endpoint) throw new Error('同期先を確認できません。');
            resolve(response(r.status,JSON.parse(r.responseText || '{}')));
          } catch (e) {reject(e);}
        };
        const fail = () => reject(new Error('INSIGHTの同期先に接続できません。'));
        deadline=setTimeout(()=>{
          trace('rpc-timeout'); fail();
          try { request?.abort?.(); } catch { /* Already settled locally. */ }
        },12000);
        request = send({method:'POST',url:endpoint,headers:{'Content-Type':'application/json',...headers},data:JSON.stringify(body),
          anonymous:true,redirect:'error',timeout:12000,onload:finish,onerror:fail,ontimeout:fail,onabort:fail});
        if (request && typeof request.then === 'function') request.then(r=>{if (r) finish(r);},fail);
      }).finally(()=>clearTimeout(deadline));
    }
    async function token(receiving=false) {
      if (stopped) throw sessionError();
      const read=get(slot,null);
      const saved = receiving ? await receiveReply(read) : await read;
      if (!api.appPage) { previous = saved?.workerToken; return previous || ''; }
      const active = api.localToken();
      if (!active) throw sessionError();
      if (active !== login) {
        const digest = await crypto.subtle.digest('SHA-256',new TextEncoder().encode(active));
        if (api.localToken() !== active) throw sessionError();
        login = active;
        fingerprint = Array.from(new Uint8Array(digest),x=>x.toString(16).padStart(2,'0')).join('');
      }
      if (saved?.session === fingerprint && typeof saved.workerToken === 'string') {
        previous = saved.workerToken; return previous;
      }
      await api.checkInsightAccount(active);
      const result = await appRequest({'X-Insight-Token':active},{op:'pair'});
      if (api.localToken() !== active || typeof result.workerToken !== 'string' || !result.workerToken) throw sessionError();
      await set(slot,{session:fingerprint,workerToken:result.workerToken});
      previous = result.workerToken; return previous;
    }
    let probePending, probeCache;
    function probeNote(marker) {
      if (!listen) return Promise.resolve(true); // old manager: retain safe priority
      const now=Date.now(), signature=String(marker?.tab||'')+':'+String(marker?.at??marker);
      if (probeCache?.signature===signature && now-probeCache.at<(probeCache.alive?5000:65000)) return Promise.resolve(probeCache.alive);
      if (probePending) return probePending.promise;
      const nonce=tabId+':'+now+':'+Math.random();
      let settle;
      const promise=new Promise(resolve=>{settle=resolve;});
      const finish=alive=>{
        if(probePending?.nonce!==nonce)return;
        clearTimeout(probePending.timer);probePending=undefined;
        probeCache={signature,at:Date.now(),alive};settle(alive);
      };
      probePending={nonce,promise,finish,timer:setTimeout(()=>finish(false),400)};
      // This is local userscript storage, not a network probe or authentication.
      Promise.resolve(set(probeKey,{nonce,at:now})).catch(()=>finish(true));
      return promise;
    }
    async function admit(continuing = false) {
      if (!api.appPage) return;
      const read=get(presence,0);
      const marker = continuing ? await read : await receiveReply(read), at = Number(marker?.at ?? marker);
      const witnessed = Number.isFinite(at) && at > 0 && at <= Date.now()+2000;
      // A signed-in INSIGHT or a freshly installed extension alone is a controller.
      // Both pieces of evidence live in this installation's private manager store.
      if (!witnessed) {
        const pairing=get('mumei_insight_notification_sync_token_v2:ss_yr',null);
        const paired = continuing ? await pairing : await receiveReply(pairing);
        if (typeof paired !== 'string' || !paired.trim()) throw sessionError();
      }
      // Focus is not evidence that the other receiver is alive. Use
      // the same local challenge on an already scheduled background wake.
      // A hidden marker has already yielded. Never interrupt a held lease.
      if (!continuing && witnessed && at > Date.now()-65000 &&
          marker?.visible !== false && await probeNote(marker))
        throw Object.assign(sessionError(),{code:'NOTE_RECEIVER_ACTIVE'});
    }
    async function presenceChanged(visible) {
      if (api.appPage || !verifiedHere) return;
      if (!visible) {
        const marker=await get(presence,null);
        if (marker?.visible && marker.tab!==tabId && marker.at>Date.now()-65000) return;
      }
      await set(presence,{at:Date.now(),visible,tab:tabId});
    }
    async function ready() {
      await api.checkNoteAccount();
      verifiedHere=true;
      await presenceChanged(document.visibilityState!=='hidden');
    }
    const emit = (type,id,hint) => {
      const at=Date.now();
      if (type==='done' || type==='like-saved') void Promise.resolve(set(slot+':last-write',at)).catch(()=>{});
      void Promise.resolve(set(bus,{type,id,at,...hint})).catch(()=>{});
    };
    const announce = id => document.dispatchEvent(new CustomEvent('insight-owner-job-updated',{detail:JSON.stringify({id})}));
    const engine = start({token,rpc,admit,ready,trace,reactive:true,batchMagazines:api.batchMagazines,completed(id) {
      if (api.appPage) announce(id);
      emit('done',id);
    },released(id) { emit('ready',id); },async act(request,current,authorize,ownedMagazines,reclaimed) {
      await admit(true);
      return api.act(request,current,async()=>{await admit(true);await authorize();},ownedMagazines,reclaimed);
    },statusPublishesMagazines:true,
      async checkpointScope(worker) {
        const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(worker));
        return Array.from(new Uint8Array(digest),x=>x.toString(16).padStart(2,'0')).join('');
      },
      async loadCheckpoint() {
        const saved=await receiveReply(get(slot+':progress',null));
        if (!Array.isArray(saved?.rows)) return saved;
        // The tab that committed a write may not have owned the saved queue.
        const last=await receiveReply(get(slot+':last-write',0));
        return {...saved,rows:saved.rows.filter(row=>row?.[1]>last)};
      },
      saveCheckpoint:value=>set(slot+':progress',value),async onUnauthorized() {
      if ((await get(slot,null))?.workerToken === previous) await set(slot,null);
    }});
    function jobReady(event) {
      let id; try { id=JSON.parse(event.detail).id; } catch { return; }
      if (!jobId.test(id)) return;
      emit('ready',id); engine.hint();
    }
    const visible = () => { void presenceChanged(document.visibilityState!=='hidden').catch(()=>{}); };
    const inactive = () => { void presenceChanged(false).catch(()=>{}); };
    if (api.appPage) document.addEventListener('insight-owner-job-ready',jobReady);
    else {
      document.addEventListener('visibilitychange',visible);
      window.addEventListener('pagehide',inactive); document.addEventListener('freeze',inactive);
    }
    const listener = listen && listen(bus,(_key,_old,value,remote)=>{
      if (!remote || !jobId.test(value?.id)) return;
      const native=value.type==='like-saved' && articleKey.test(value.article) && Number.isSafeInteger(value.observedAt);
      if (value.type==='done' || value.type==='like-saved') engine.invalidate(native?{article:value.article}:undefined);
      if (value.type==='ready') engine.hint();
      else if (value.type==='done' && api.appPage) announce(value.id);
      else if (value.type==='like-saved' && api.appPage && api.localToken()) {
        // A hint to re-read one saved flag. Never expose the receipt or authorize
        // an action from an event on the page.
        document.dispatchEvent(new CustomEvent('insight-owner-native-like-saved',{
          detail:native?JSON.stringify({article:value.article,observedAt:value.observedAt}):null
        }));
      }
    });
    const probeListener=listen && listen(api.appPage?ackKey:probeKey,(_key,_old,value,remote)=>{
      if(!remote||stopped||typeof value?.nonce!=='string')return;
      if(api.appPage){
        if(value.nonce===probePending?.nonce)probePending.finish(true);
      }else if(verifiedHere && engine.canReceive() &&
        Number.isFinite(value.at) && Math.abs(Date.now()-value.at)<2000) {
        void Promise.resolve(set(ackKey,{nonce:value.nonce})).catch(()=>{});
      }
    });
    const presenceListener = api.appPage && listen && listen(presence,(_key,_old,value,remote)=>{
      // A foreground return can precede the asynchronous GM visibility write.
      // Catch that transition, without waiting for the next idle timer.
      if (remote && value?.visible===false && _old?.visible!==false) engine.wake();
    });
    // BFCache suspends timers. The resumed tab can reacquire a fresh lease normally.
    window.addEventListener('pagehide',event=>{ if (!event.persisted) {
      stopped = true; engine.stop(); document.removeEventListener('insight-owner-job-ready',jobReady);
      document.removeEventListener('visibilitychange',visible); document.removeEventListener('freeze',inactive);
      window.removeEventListener('pagehide',inactive);
      if (listener != null && unlisten) void Promise.resolve(listener).then(id=>unlisten(id)).catch(()=>{});
      if (presenceListener != null && presenceListener!==false && unlisten) void Promise.resolve(presenceListener).then(id=>unlisten(id)).catch(()=>{});
      if (probeListener != null && probeListener!==false && unlisten) void Promise.resolve(probeListener).then(id=>unlisten(id)).catch(()=>{});
      probePending?.finish(true);
    } });
    if (api.appPage) {
      const mark = () => document.documentElement?.setAttribute('data-insight-owner-device','1');
      if (document.documentElement) mark(); else document.addEventListener('DOMContentLoaded',mark,{once:true});
    }
    const likeOutbox=slot+':own-like:';
    let drainingLikes=false;
    async function drainLikes() {
      if(api.appPage||!listValues||!deleteValue||drainingLikes||stopped)return;
      drainingLikes=true;
      try {
        const keys=(await listValues()).filter(key=>key.startsWith(likeOutbox)).slice(0,16);
        if(!keys.length)return;
        const pair=await token();
        if(!pair)return;
        await api.checkNoteAccount();
        for(const key of keys){
          if(stopped||pair!==await token())break;
          const saved=await get(key,null);
          if(!saved)continue;
          if(saved.pair!==pair||!(Date.parse(saved.event?.event?.at)>Date.now()-7*86400000)){
            await deleteValue(key);continue;
          }
          try{await engine.recordLike(saved.event,pair);}
          catch(error){if(error?.status===400)await deleteValue(key);else break;}
        }
      }finally{drainingLikes=false;}
    }
    if(!api.appPage&&listValues&&deleteValue){
      const drain=()=>{if(!stopped&&document.visibilityState!=='hidden')void drainLikes().catch(()=>{});};
      window.addEventListener('pageshow',drain);
      window.addEventListener('online',drain);
      // Some managers install after pageshow; check the local outbox once.
      setTimeout(drain,0);
    }
    return Object.assign(engine,{
      likePair:token,
      async recordLike(event,pair) {
        if(stopped||!pair||pair!==await token())throw sessionError();
        engine.invalidate({article:event.article});
        const outboxKey=likeOutbox+event.id;
        if(listValues&&deleteValue)await set(outboxKey,{event,pair});
        const response=await rpc(pair,{op:'record-like',...event});
        if(response.id!==event.id)throw new Error('スキ履歴の保存を確認できませんでした。');
        if(listValues&&deleteValue)await deleteValue(outboxKey);
        emit('like-saved',event.id,{article:event.article,observedAt:Date.parse(event.event?.at)});
      }
    });
  }
  globalThis.InsightOwnerDevice = Object.freeze({start,install});
})();

