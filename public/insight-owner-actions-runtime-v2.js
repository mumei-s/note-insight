// Shared by the notification package and standalone owner tool.
(() => {
  'use strict';
  const installed = new Set();
  function install(channel) {
  if (!['notification','standalone'].includes(channel) || installed.has(channel)) return;
  installed.add(channel);
  const bundled = channel === 'notification';
  const prefix = bundled ? 'insight-owner-bundled' : 'insight-owner';
  const appOrigin = 'https://mumei-s.github.io';
  const appPage = location.origin === appOrigin &&
    ['/note-insight/', '/note-insight/index.html'].includes(location.pathname);
  const handoffPattern = bundled ? /^\?insight_owner_handoff=[a-f0-9-]{36}&source=notification$/i : /^\?insight_owner_handoff=[a-f0-9-]{36}$/i;
  const uuidPattern = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
  const notePage = location.origin === 'https://note.com' && location.pathname === '/' && !location.hash &&
    handoffPattern.test(location.search) && uuidPattern.test(new URL(location.href).searchParams.get('insight_owner_handoff'));
  const isNote = location.origin === 'https://note.com';
  const ordinaryNote = isNote && !new URL(location.href).searchParams.has('insight_owner_handoff') &&
    (/^\/(?:notifications\/?|n\/n[\da-f]{12}\/?)?$/i.test(location.pathname) ||
    /^\/[a-z\d_-]+(?:\/[nm]\/[nm][\da-f]{12})?\/?$/i.test(location.pathname) &&
    !/^\/(?:settings|login|logout|signup|dashboard|editor|messages|api|intent|payment|oauth|account)(?:\/|$)/i.test(location.pathname));
  if (window.top !== window.self || (!appPage && !notePage && !ordinaryNote)) return;

  const owner = 'ss_yr';
  const sessionEndpoint = 'https://xxhaerjvrgmnadxjqetz.supabase.co/functions/v1/insight-access';
  const tokenKey = 'mumei-insight-access-token';
  const followKey = 'insight-owner-follow-enabled';
  const creatorPattern = /^[a-zA-Z0-9_-]{1,80}$/;
  const articlePattern = /^n[0-9a-f]{12}$/;
  const magazinePattern = /^m[0-9a-f]{12}$/;
  const writes = new Set(['like', 'unlike', 'add', 'remove', 'follow', 'unfollow']);
  const isFollow = action => action === 'follow' || action === 'unfollow';
  const isMagazine = action => action === 'add' || action === 'remove';
  const pending = new Map(), trackedRequests = new Set();

  function localToken() {
    const active = localStorage.getItem('mumei-insight-active-account-v3') || '';
    if ((active && active.trim().toLowerCase() !== owner) ||
        localStorage.getItem('mumei-insight-explicit-logout:' + owner) === '1') return '';
    return localStorage.getItem(tokenKey) || '';
  }

  function checkSession(token) {
    if (!token || localToken() !== token) throw new Error('INSIGHT に ss_yr でログインしてください。');
  }

  // Include response-body consumption in the deadline. Some suspended
  // transports never deliver abort/error after the page becomes runnable.
  async function within(timeoutMs, read) {
    const controller = new AbortController();
    let timer;
    const deadline = new Promise((_,reject) => {
      timer = setTimeout(() => {
        reject(Object.assign(new Error('通信がタイムアウトしました。'),{name:'AbortError'}));
        controller.abort();
      },timeoutMs);
    });
    try { return await Promise.race([read(controller.signal),deadline]); }
    finally { clearTimeout(timer); }
  }

  async function checkInsightAccount(token) {
    let response, data;
    try {
      [response,data] = await within(10000, async signal => {
        const r = await fetch(sessionEndpoint, {
          method: 'POST', cache: 'no-store', credentials: 'omit', redirect: 'error', signal,
          headers: { 'Content-Type': 'application/json', 'X-Insight-Token': token },
          body: JSON.stringify({ action: 'session' }),
        });
        return [r,await r.json()];
      });
    } catch {
      throw new Error('INSIGHT のログイン確認に接続できませんでした。');
    }
    if (!response.ok || data?.ok !== true || data.application?.status !== 'active' ||
        String(data.application.noteId || '').trim().toLowerCase() !== owner) {
      throw new Error('INSIGHT に ss_yr でログインしてください。');
    }
    checkSession(token);
  }

  function firstPartyRequired(message = 'note のログインを確認できません。note 連携を開いて ss_yr で操作してください。') {
    return Object.assign(new Error(message),
      { code: 'NOTE_FIRST_PARTY_REQUIRED' });
  }

  function readNoteResponse(status, raw, method) {
    let json;
    try { json = JSON.parse(raw); } catch { /* A successful empty POST can be verified by readback. */ }
    if (status < 200 || status >= 300) {
      throw Object.assign(new Error('note へのリクエストに失敗しました（HTTP ' + status + '）。'),
        { status, detail: json?.error ?? json?.errors ?? json?.message ?? '' });
    }
    if (!raw && (method === 'POST' || method === 'DELETE')) return {};
    if (!json || typeof json !== 'object') throw new Error('note の応答を読み取れませんでした。');
    if (json.error || json.errors?.length || json.success === false) {
      throw Object.assign(new Error('note が操作を受け付けませんでした。'), { detail: json.error ?? json.errors ?? json.message });
    }
    return json;
  }

  function note(path, method = 'GET', body, anonymous = false, timeoutMs = 12000) {
    const url = 'https://note.com' + path;
    const brief = timeoutMs < 12000;
    const probeTimeout = () => Object.assign(new Error('記事の追加状況の確認がタイムアウトしました。'),{code:'MEMBERSHIP_PROBE_TIMEOUT'});
    const headers = { Accept: 'application/json', 'X-Requested-With': 'XMLHttpRequest',
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) };
    const data = body === undefined ? undefined : JSON.stringify(body);
    if (isNote) {
      // Match note's own client. Keep its XSRF token inside the first-party tab.
      if ((method === 'POST' || method === 'DELETE') && !anonymous && typeof document !== 'undefined') {
        const match = String(document.cookie || '').match(/(?:^|;\s*)XSRF-TOKEN=([^;]+)/);
        if (match) {
          try { headers['X-XSRF-Token'] = decodeURIComponent(match[1]); }
          catch { throw new Error('noteを再読み込みしてから操作してください。'); }
        }
      }
      return within(timeoutMs,async signal => {
        const response = await fetch(url, { method, headers, body: data, cache: 'no-store', redirect: 'error',
          credentials: anonymous ? 'omit' : 'same-origin', signal });
        if (brief && [401,403,419,429].includes(response.status)) return readNoteResponse(response.status,'',method);
        return readNoteResponse(response.status,await response.text(),method);
      }).catch(error => {
        if (brief && error.name==='AbortError') throw probeTimeout();
        if (method==='GET' && (error.name==='AbortError' || error.name==='TypeError' || error.status===0 || error.status>=500))
          throw Object.assign(new Error(error.message),{status:error.status,interruptedRead:true});
        throw error;
      });
    }
    const send = typeof GM !== 'undefined' && typeof GM.xmlHttpRequest === 'function'
      ? GM.xmlHttpRequest.bind(GM) : typeof GM_xmlhttpRequest === 'function' ? GM_xmlhttpRequest : null;
    if (!send) throw firstPartyRequired();
    return new Promise((resolve, reject) => {
      let received = false, request, timer;
      function receive(response) {
        if (received) return;
        if (!response || !Number.isInteger(response.status) || !response.status) return fail();
        received = true; clearTimeout(timer);
        if (response.finalUrl && !response.finalUrl.startsWith('https://note.com/')) {
          return reject(new Error('note の応答先を確認できませんでした。'));
        }
        try { resolve(readNoteResponse(response.status, response.responseText, method)); }
        catch (error) {
          reject(!anonymous && method === 'GET' && [401, 403].includes(error.status) ? Object.assign(firstPartyRequired(),{status:error.status}) : error);
        }
      }
      const fail = () => {
        if (received) return;
        received = true; clearTimeout(timer);
        reject(!anonymous && method === 'GET' ? firstPartyRequired() : new Error('note に接続できませんでした。'));
      };
      function timeout() {
        if (received) return;
        received = true; clearTimeout(timer);
        reject(brief ? probeTimeout() : method==='GET' && !anonymous ? firstPartyRequired() :
          Object.assign(new Error('note の応答がタイムアウトしました。'),{name:'AbortError'}));
        try { request?.abort?.(); } catch { /* already settled locally */ }
      }
      // redirect:'error' can force manager fetch mode, where the Chrome
      // timeout option is ineffective. Even a lost POST/DELETE callback must
      // clear pending. Treat the result as unknown and verify by GET only.
      timer=setTimeout(timeout,timeoutMs);
      try {
        request = send({
          method, url, anonymous, timeout: timeoutMs, redirect: 'error', nocache: true, headers,
          ...(data === undefined ? {} : { data }), onerror: fail, ontimeout: timeout, onabort: fail, onload: receive,
        });
      } catch { fail(); return; }
      // Some managers expose only the promise API. Both styles share the same request.
      if (request && typeof request.then === 'function') {
        request.then(response => { if (response) receive(response); }, fail);
      }
    });
  }

  async function checkNoteAccount() {
    let json;
    try { json = await note('/api/v2/current_user'); }
    catch (error) {
      if (abortMagazineRead(error)) resetPermissions();
      if (appPage && (!error.status || [401, 403].includes(error.status))) throw firstPartyRequired();
      throw error;
    }
    const data = json?.data ?? json;
    const user = data?.user ?? data;
    if (String(user?.urlname || user?.url_name || user?.username || '').trim().replace(/^@/, '').toLowerCase() !== owner) {
      resetPermissions();
      if (appPage) throw firstPartyRequired();
      throw Object.assign(new Error('note に ss_yr でログインしてください。'),{code:'NOTE_ACCOUNT_CHANGED'});
    }
  }

  function validate(value, pattern) {
    if (typeof value !== 'string' || !pattern.test(value)) throw new Error('操作対象を確認できません。');
    return value;
  }

  async function articleDetail(key,timeoutMs) {
    const json = await note('/api/v3/notes/' + key,'GET',undefined,false,timeoutMs);
    const data = json?.data ?? json;
    const article = data?.note ?? data;
    if ((article?.key || article?.note_key || article?.noteKey || article?.slug) !== key) throw new Error('記事を確認できません。');
    return { article, data, json };
  }

  function firstBoolean(...values) {
    return values.find(value => typeof value === 'boolean');
  }

  async function liked(key) {
    // note's like button uses this viewer-specific projection. Total likes
    // cannot identify whether the signed-in account liked an article.
    let lookup;
    try {
      lookup = await note('/api/v3/notes/lookup?keys=' + key + '&fields=key,is_liked,like_count');
    } catch (error) {
      if (error.code === 'NOTE_FIRST_PARTY_REQUIRED' || [401,403,419,429].includes(error.status)) throw error;
    }
    if (Array.isArray(lookup?.data)) {
      const row = lookup.data.find(item => item?.key === key);
      const viewerState = firstBoolean(row?.is_liked, row?.isLiked);
      if (viewerState !== undefined) return viewerState;
    }
    return likedFromDetail(await articleDetail(key));
  }

  function likedFromDetail({ article, data, json }) {
    for (const entry of [article, data, json?.note, json]) {
      const state = firstBoolean(entry?.isLiked, entry?.is_liked, entry?.liked, entry?.hasLiked);
      if (state !== undefined) return state;
    }
  }

  function magazineEntry(row, ownedGroup = false) {
    if (!row || typeof row !== 'object') return null;
    const mag = row.magazine && typeof row.magazine === 'object' ? row.magazine : row;
    const key = mag.key || mag.magazine_key || mag.magazineKey || row.magazine_key || row.magazineKey;
    if (typeof key !== 'string' || !magazinePattern.test(key)) return null;
    const flags = [row, mag];
    const cover = thumbnail(mag, row);
    const identity = [mag.owner,mag.user,mag.creator,row.owner,row.user,mag.owner_urlname,mag.ownerUrlname]
      .map(value => typeof value === 'string' ? value : value?.urlname || value?.url_name)
      .find(value => typeof value === 'string' && creatorPattern.test(value));
    let canonicalOwner;
    for (const candidate of [mag.url,mag.magazine_url,mag.magazineUrl]) {
      if (typeof candidate !== 'string' || !candidate) continue;
      try {
        const u = new URL(candidate,'https://note.com');
        const match = /^\/([a-z0-9_-]+)\/m\/(m[0-9a-f]{12})\/?$/i.exec(u.pathname);
        if (u.origin === 'https://note.com' && match?.[2] === key) { canonicalOwner=match[1]; break; }
      } catch { /* Other fields may identify the owner. */ }
    }
    const ownerId = identity || canonicalOwner;
    const explicit = firstBoolean(mag.is_owner,mag.isOwner,mag.is_owned,mag.isOwned,row.is_owner,row.isOwner);
    const owned = ownerId ? ownerId.toLowerCase() === owner : explicit ?? (ownedGroup ? true : undefined);
    return {
      key, title: String(mag.name || mag.title || row.name || row.title || ''),
      ...(cover ? {thumbnail:cover} : {}),
      ...(typeof owned === 'boolean' ? {owned} : {}),
      denied: flags.some(value => [value.canEdit, value.can_edit, value.isEditable, value.is_editable].includes(false)),
      added: flags.flatMap(value => [value.is_added, value.isAdded, value.has_note, value.hasNote, value.included,
        value.is_included, value.isIncluded, value.contains_note, value.containsNote, value.is_note_added, value.isNoteAdded, value.selected])
        .find(value => typeof value === 'boolean'),
    };
  }

  function magazinePage(json, page) {
    const data = json?.data ?? json;
    const containers = [data, json, data?.data].filter(Boolean);
    const lists = [], ownedRows = new Set();
    // A legacy envelope may contain an empty "magazines" alongside a separate
    // populated list for collaborative editors. Both come from /my/magazines.
    for (const value of containers) {
      if (Array.isArray(value)) { lists.push(value); continue; }
      for (const field of ['owned_magazines', 'ownedMagazines', 'magazines', 'editable_magazines', 'editableMagazines', 'items', 'contents']) {
        const group = value[field];
        const include = items => {
          if (!Array.isArray(items)) return;
          lists.push(items);
          if (field === 'owned_magazines' || field === 'ownedMagazines') items.forEach(row=>ownedRows.add(row));
        };
        if (Array.isArray(group)) include(group);
        else if (group && typeof group === 'object') {
          for (const items of [group.items, group.contents, group.data, group.magazines]) {
            include(items);
          }
        }
      }
    }
    if (!lists.length) throw new Error('編集できるマガジンの一覧形式を確認できませんでした。');
    const rows = [...new Set(lists)].flat();
    const entries = rows.map(row => magazineEntry(row,ownedRows.has(row))).filter(Boolean);
    if (rows.length && !entries.length) throw new Error('編集できるマガジンの識別情報を確認できませんでした。');
    // Only the authenticated fixed endpoint is paged. Ignore links supplied by the response.
    const meta = [data?.pagination, data?.magazines?.pagination, data?.magazines, data, json?.pagination, json]
      .filter(value => value && !Array.isArray(value));
    const next = meta.find(value => value.nextPage != null || value.next_page != null);
    let nextPage = Number(next?.nextPage ?? next?.next_page);
    if (!Number.isSafeInteger(nextPage) || nextPage <= page) {
      nextPage = meta.some(value => value.isLastPage === false || value.is_last_page === false ||
        value.hasNextPage === true || value.has_next_page === true || value.hasNext === true ||
        Number(value.totalPages ?? value.total_pages ?? value.last_page) > page) ? page + 1 : 0;
    }
    return { entries, nextPage };
  }

  async function magazineList(query) {
    const found = [], seen = new Set();
    let page = 1;
    while (page) {
      const suffix = page === 1 ? '' : (query ? '&' : '?') + 'page=' + page;
      const result = magazinePage(await note('/api/v1/my/magazines' + query + suffix), page);
      const hasNew = result.entries.some(item => !seen.has(item.key));
      found.push(...result.entries); result.entries.forEach(item => seen.add(item.key));
      // Stop if an older server ignores the page parameter and repeats its last page.
      if (!hasNew || !result.nextPage) break;
      page = result.nextPage;
    }
    return found;
  }

  // Only the unscoped editable catalog can supply ownership across articles.
  // Keep its read time even if another part of the lookup stalls.
  const catalogCandidates = new WeakMap();
  async function baseMagazines() {
    try {
      const at=Date.now(), session=permissionSession(), generation=permissionGeneration;
      const list = await magazineList('?includes_editable=true');
      if (list.length) {
        const keys=new Set(list.filter(row=>row.owned===true && !row.denied).map(row=>row.key));
        for (const row of list) if (row.denied || row.owned===false) keys.delete(row.key);
        catalogCandidates.set(list,{keys,at,session,generation});
        return list;
      }
    } catch (error) {
      if (error.code === 'NOTE_FIRST_PARTY_REQUIRED' || error.status === 429) throw error;
    }
    return magazineList('');
  }

  // This is the article-specific catalog used by note's own magazine picker.
  async function currentMagazines(key) {
    const json = await note('/api/v3/magazines/add_to_magazines?note_key=' + key);
    const data = json?.data;
    const available = data?.available_magazine_keys ?? data?.availableMagazineKeys;
    const added = data?.added_magazine_keys ?? data?.addedMagazineKeys;
    if (!Array.isArray(data?.magazines) || !Array.isArray(available) || !Array.isArray(added)) {
      throw new Error('noteのマガジン一覧と編集権限を確認できませんでした。');
    }
    if (![...available, ...added].every(value => typeof value === 'string' && magazinePattern.test(value))) {
      throw new Error('noteのマガジン識別情報を確認できませんでした。');
    }
    const editable = new Set(available), included = new Set(added), entries = new Map(), excluded = new Set();
    for (const row of data.magazines) {
      const item = magazineEntry(row);
      if (!item) continue;
      const denied = !editable.has(item.key) || item.denied;
      if (denied) excluded.add(item.key);
      if (!denied || included.has(item.key)) {
        entries.set(item.key, {key:item.key, title:item.title || item.key, added:included.has(item.key),
          ...(typeof item.owned === 'boolean' ? {owned:item.owned} : {}),
          ...(item.thumbnail ? {thumbnail:item.thumbnail} : {})});
      }
    }
    for (const key of excluded) {
      if (included.has(key) && entries.has(key)) entries.get(key).editable = false;
      else entries.delete(key);
    }
    // Some private/read-only magazines have a membership key but no visible row.
    // Such a response cannot disprove saved membership in unreturned magazines.
    const complete = [...included].every(key=>entries.has(key));
    return {entries:[...entries.values()], excluded, authoritative:true, complete, added:included.size > 0};
  }

  function belongingKeys(info) {
    return [info?.article, info?.data, info?.json]
      .flatMap(value => [value?.belonging_magazine_keys, value?.belongingMagazineKeys]).filter(Array.isArray);
  }

  async function magazines(key, deviceRead = false, forWrite = false, skipDetail = false, statusRead, mark) {
    mark?.('picker');
    try { return await currentMagazines(key); }
    catch (error) {
      if (forWrite && [401,403,419,429].includes(error.status)) throw error;
      if (forWrite && error.interruptedRead && typeof navigator !== 'undefined' && navigator.onLine===false) throw error;
      if (![404, 410].includes(error.status)) {
        // A manager can reach current_user or likes and still fail this larger
        // article-specific GET (timeout, status 0, unreadable or expired response).
        // This recovery is read-only; rate limits and write outcomes never enter it.
        const unavailable = error.code === 'NOTE_FIRST_PARTY_REQUIRED' || !error.status || error.status >= 500;
        if (!unavailable) throw error;
        if (appPage && !deviceRead) throw firstPartyRequired('noteで追加先マガジンを確認できます。');
        // A linked device and first-party note tabs can consult the authenticated
        // legacy catalog if this article's larger picker request is unavailable.
      }
    }

    // Only the read-only status caller supplies this batch. Permissions for
    // writes and their readback always come from their own fresh requests.
    mark?.('legacy');
    const batch = !forWrite && statusRead;
    const prior = batch && batch.key === key && belongingKeys(batch.detail).length ? batch.detail : null;
    const [base, scoped, detail] = await Promise.allSettled([
      batch ? batch.base() : baseMagazines(), magazineList('?includes_editable=true&note_key=' + key),
      skipDetail ? null : prior || articleDetail(key),
    ]);
    if (forWrite) {
      for (const source of [base,scoped,detail]) {
        if (source.status === 'rejected' && [401,403,419,429].includes(source.reason?.status)) throw source.reason;
      }
    }
    const noteInfo = detail.status === 'fulfilled' ? detail.value : null;
    const belonging = belongingKeys(noteInfo);
    const entries = new Map(), excluded = new Set();
    for (const [source, articleScoped] of [[base, false], [scoped, true]]) {
      if (source.status !== 'fulfilled') continue;
      for (const mag of source.value) {
        if (mag.denied) excluded.add(mag.key);
        const previous = entries.get(mag.key);
        const direct = articleScoped ? mag.added : undefined;
        const member = belonging.length ? belonging.some(keys => keys.includes(mag.key)) : undefined;
        const added = direct === true || member === true || previous?.added === true ? true : direct ?? member ?? previous?.added;
        const cover = mag.thumbnail || previous?.thumbnail;
        const owned = mag.owned ?? previous?.owned;
        entries.set(mag.key, { key: mag.key, title: mag.title || previous?.title || mag.key,
          ...(cover ? {thumbnail:cover} : {}),
          ...(typeof owned === 'boolean' ? {owned} : {}),
          ...(added === undefined ? {} : { added }) });
      }
    }
    for (const denied of excluded) {
      const row = entries.get(denied);
      if (row?.added === true) row.editable = false;
      else entries.delete(denied);
    }
    if (!entries.size) {
      const failures = [base, scoped].filter(result => result.status === 'rejected').map(result => result.reason);
      const limited = failures.find(error => error.status === 429);
      if (limited) throw limited;
      // Logged-in Edge can still receive an anonymous empty magazine list through GM.
      // A first-party read is safe here: no mutation has started.
      if (appPage && !excluded.size) throw firstPartyRequired('この画面では編集できるマガジンを確認できません。noteで一覧を確認できます。');
      if (failures.length) throw failures[0];
    }
    const rows = [...entries.values()];
    const added = rows.some(row => row.added === true) ? true :
      rows.length > 0 && rows.every(row => row.added === false) && base.status === 'fulfilled' && scoped.status === 'fulfilled' ? false : undefined;
    const result={entries:rows, excluded, authoritative:false, added};
    if (base.status==='fulfilled' && catalogCandidates.has(base.value))
      catalogCandidates.set(result,catalogCandidates.get(base.value));
    return result;
  }

  async function relationship(creator) {
    const json = await note('/api/v2/creators/' + creator);
    const data = json?.data ?? json;
    const profile = data?.creator ?? data?.user ?? data;
    if (String(profile?.urlname || profile?.url_name || '').toLowerCase() !== creator.toLowerCase()) {
      throw new Error('クリエイターを確認できません。');
    }
    const following = [profile, data, profile.relationship, profile.follow].map(value =>
      firstBoolean(value?.followings?.actively, value?.isFollowing, value?.is_following, value?.followedByMe, value?.followed_by_me)
    ).find(value => value !== undefined);
    return { id: String(profile.id ?? profile.user_id ?? profile.userId ?? ''), following };
  }

  function articleAuthorFromUrl(raw, key) {
    if (!raw) return '';
    try {
      const url = new URL(raw, 'https://note.com');
      const match = /^\/([a-z0-9_-]+)\/n\/(n[0-9a-f]{12})\/?$/i.exec(url.pathname);
      return url.origin === 'https://note.com' && match?.[2] === key ? match[1].toLowerCase() : '';
    } catch { return ''; }
  }

  function thumbnail(...sources) {
    for (const source of sources) {
      if (!source) continue;
      for (const value of [source.coverImageUrl, source.cover_image_url, source.coverRectangle, source.cover_rectangle,
        source.cover, source.coverLandscape, source.cover_landscape, source.coverOriginal, source.cover_original,
        source.eyecatch, source.eyecatch_url, source.eyecatchUrl, source.eyecatch_image, source.eyecatchImage,
        source.spEyecatch, source.sp_eyecatch, source.thumbnailExternalUrl, source.thumbnail_external_url,
        source.image_url, source.imageUrl, source.image, source.thumbnail_url, source.thumbnailUrl, source.thumbnail]) {
        const raw = typeof value === 'string' ? value : value?.url;
        if (typeof raw !== 'string' || !/^https:\/\//i.test(raw)) continue;
        try {
          const url = new URL(raw);
          if (url.protocol === 'https:' && !url.username && !url.password) return url.href;
        } catch { /* Try the next image field. */ }
      }
    }
  }

  async function articles(creator, page) {
    // Read the public creator feed without a note session, including for ss_yr's own profile.
    const json = await note('/api/v2/creators/' + creator + '/contents?kind=note&page=' + page, 'GET', undefined, true);
    const data = json?.data ?? json;
    const lists = [data?.contents, data?.notes, data?.items, data?.contents?.contents, data?.contents?.notes,
      data?.contents?.items, data?.note_list, data?.noteList, json?.contents, json?.notes, data?.data, data].filter(Array.isArray);
    const entries = lists.find(list => list.length) ?? lists[0];
    if (!entries) throw new Error('記事一覧を読み取れませんでした。');
    const found = new Map();
    for (const item of entries) {
      const article = item?.note ?? item?.content?.note ?? item?.content ?? item;
      const key = article?.key || article?.note_key || article?.noteKey || article?.slug;
      if (!articlePattern.test(key) || article.isDraft === true || article.is_draft === true ||
          article.isPublic === false || article.is_public === false ||
          /^(draft|private|scheduled|unpublished|deleted)$/i.test(article.status || '')) continue;
      const user = article.user || article.creator || article.note_user;
      const author = String(user?.urlname || user?.url_name || user?.username || '').trim().replace(/^@/, '').toLowerCase();
      const urlAuthor = articleAuthorFromUrl(article.noteUrl || article.note_url || article.url, key);
      // Do not infer authorship from the URL used to request this mixed feed.
      if ((!author && !urlAuthor) || (author && author !== creator.toLowerCase()) ||
          (urlAuthor && urlAuthor !== creator.toLowerCase())) continue;
      const date = article.publishAt || article.publish_at || article.publishedAt || article.published_at ||
        article.createdAt || article.created_at;
      const publishedAt = Date.parse(date);
      const image = thumbnail(article, item);
      const excerpt = [article.description,article.excerpt,article.introduction].find(value=>typeof value === 'string' && value.trim());
      const authorId = author || urlAuthor;
      found.set(key, { key, author:authorId, url:'https://note.com/'+authorId+'/n/'+key,
        ...(excerpt ? {excerpt:excerpt.replace(/<[^>]*>/g,' ').replace(/\s+/g,' ').trim().slice(0,500)} : {}),
        ...(image ? { thumbnail: image } : {}), title: String(article.name || article.title || key),
        ...(Number.isFinite(publishedAt) ? { publishedAt } : {}) });
    }
    const sorted = [...found.values()].sort((a, b) => (b.publishedAt ?? 0) - (a.publishedAt ?? 0));
    const last = data.isLastPage ?? data.is_last_page ?? data.contents?.isLastPage ?? data.contents?.is_last_page ??
      json?.isLastPage ?? json?.is_last_page;
    return { articles: sorted, hasMore: typeof last === 'boolean' ? !last : entries.length > 0 };
  }

  function checkFollow() {
    if (sessionStorage.getItem(followKey) !== '1') throw new Error('フォロー操作をONにしてください。');
  }

  async function readStatus(request, assertCurrent, deviceSession) {
    const keys = request.articles || [];
    const likedRequested = !request.fields || request.fields.includes('liked');
    const addedRequested = !request.fields || request.fields.includes('added');
    const states = keys.map(key => ({key}));
    const result = {states};
    const catalogReads = new Map();
    const reportCatalog = addedRequested && deviceSession?.observe;
    let retryOnNote = false, limited = false;
    // Only the unscoped legacy catalog is identical for these articles. A
    // failure or an empty response cannot stand in for a later row's read.
    let shared;
    async function readBase() {
      if (shared) {
        try {
          const rows = await shared;
          if (rows.length) return rows;
        } catch (error) {
          if (error.code === 'NOTE_FIRST_PARTY_REQUIRED' || [401,403,419,429].includes(error.status)) throw error;
        }
      }
      const pending = shared = baseMagazines();
      try {
        const rows = await pending;
        if (!rows.length && shared === pending) shared = null;
        return rows;
      } catch (error) {
        if (shared === pending) shared = null;
        throw error;
      }
    }
    async function field(read) {
      if (limited) return;
      try { return await read(); }
      catch (error) {
        if (error.status === 429) limited = true;
        else if (appPage && (error.code === 'NOTE_FIRST_PARTY_REQUIRED' || !error.status || error.status >= 500)) retryOnNote = true;
      }
    }
    if (request.creator) {
      const profile = await field(() => relationship(request.creator));
      if (typeof profile?.following === 'boolean') result.following = profile.following;
    }
    if (keys.length) {
      await assertCurrent();
      let nativeLookup = false;
      const lookup = likedRequested && await field(async () => {
        try { return await note('/api/v3/notes/lookup?keys=' + keys.join(',') + '&fields=key,is_liked,like_count'); }
        catch (error) { nativeLookup = error.code === 'NOTE_FIRST_PARTY_REQUIRED'; throw error; }
      });
      if (Array.isArray(lookup?.data)) {
        for (const row of states) {
          const match = lookup.data.find(value => value?.key === row.key);
          const state = firstBoolean(match?.is_liked, match?.isLiked);
          if (state !== undefined) row.liked = state;
          // Display the count already present in this lookup. It never proves a like.
          const count = match?.like_count ?? match?.likeCount;
          if ((appPage || ordinaryNote) && !deviceSession && !addedRequested && keys.length===1 && Number.isSafeInteger(count) && count>=0)
            row.likeCount=count;
        }
      }
      // Only missing fields stay unknown. One unavailable magazine must not
      // discard verified reactions for the other currently visible articles.
      const remaining = states.filter(row => addedRequested || likedRequested && typeof row.liked !== 'boolean');
      for (let i=0;i<remaining.length && !limited;i+=2) {
        await assertCurrent();
        await Promise.all(remaining.slice(i,i+2).map(async row => {
          const observedAt = new Date().toISOString();
          let detail;
          if (likedRequested && typeof row.liked !== 'boolean' && !nativeLookup) {
            detail = await field(() => articleDetail(row.key, 3000));
            const liked = detail && likedFromDetail(detail);
            if (typeof liked === 'boolean') row.liked = liked;
          }
          if (!addedRequested) return;
          const list = await field(() => magazines(row.key,!!reportCatalog,false,false,{key:row.key,detail,base:readBase}));
          if (list && reportCatalog) catalogReads.set(row.key,{list,observedAt,
            result:{magazines:list.entries,...(typeof list.added === 'boolean'?{added:list.added}:{})}});
          if (typeof list?.added === 'boolean') row.added = list.added;
        }));
      }
    }
    await checkNoteAccount();
    await assertCurrent();
    if (reportCatalog) {
      const missing = await Promise.all(keys.map(async article => {
        const snapshot = catalogReads.get(article);
        if (!snapshot) return {article};
        rememberPickerGrants(article,snapshot.list);
        try { await reportCatalog({action:'magazines',article},snapshot.result,snapshot.observedAt); }
        catch { return {article,result:snapshot.result,observedAt:snapshot.observedAt}; }
      }));
      const retries = missing.filter(Boolean);
      if (retries.length) { await assertCurrent(); deviceSession.deferMagazines?.(retries); }
    }
    if (retryOnNote && !limited) throw Object.assign(firstPartyRequired(), {partialStatus:result});
    return result;
  }

  function mergeStatus(first, next) {
    if (!first) return next;
    const rows = new Map(next.states.map(row => [row.key, row]));
    return {...first, ...next, states:first.states.map(row => ({...row, ...rows.get(row.key)}))};
  }

  async function mutate(request, token, assertCurrent = () => checkSession(token), authorizeWrite = async () => {
    checkSession(token);
    if (isFollow(request.action)) checkFollow();
  }, deviceRead = false, batchCatalog, reclaimed = false, mark) {
    const { action, creator, article, magazine } = request;
    const positive = action === 'like' || action === 'add' || action === 'follow';
    const method = positive ? 'POST' : 'DELETE';
    let before, path, body, readback, timedOut=false;
    if (action === 'like' || action === 'unlike') {
      [before] = await Promise.all([liked(article),checkNoteAccount()]);
      path = '/api/v3/notes/' + article + '/likes';
      readback = () => liked(article);
    } else if (isMagazine(action)) {
      const result = batchCatalog || (reclaimed ? await magazines(article,deviceRead,true,true) : await magazines(article,deviceRead));
      const target = result.entries.find(m => m.key === magazine);
      if (!target || result.excluded.has(magazine)) {
        if (appPage && !result.authoritative && !result.excluded.has(magazine)) throw firstPartyRequired('選択したマガジンの編集権限をnoteで確認してください。');
        throw new Error('編集できるマガジンを選んでください。');
      }
      before = target.added;
      path = '/api/v3/magazines/' + magazine + '/notes' + (positive ? '' : '/' + article);
      if (positive) body = {note_key:article};
      readback = async () => (await magazines(article,deviceRead)).entries.find(m => m.key === magazine)?.added;
    } else {
      const profile = await relationship(creator);
      before = profile.following;
      if (!/^[1-9]\d*$/.test(profile.id)) throw new Error('フォロー対象のIDを確認できません。');
      path = '/api/v3/users/' + profile.id + '/following';
      if (positive) body = {};
      readback = async () => (await relationship(creator)).following;
    }

    const likeAction = action === 'like' || action === 'unlike';
    async function changed(record) {
      if (!deviceRead || !likeAction || typeof before !== 'boolean' || before === positive) return {already:false};
      const at = new Date().toISOString();
      let item = record;
      if (!item?.user && !item?.author) {
        item = (await articleDetail(article,8000).catch(()=>null))?.article;
      }
      const author = item?.user || item?.author;
      const creator = String(author?.urlname || author?.url_name || '').toLowerCase();
      const name = author?.nickname || author?.name || '';
      return {already:false, likeEvent:{at,creator,name,title:item?.name || item?.title || ''}};
    }
    await assertCurrent();
    if (before === positive) { mark?.('already'); return { already:true }; }
    if (typeof before !== 'boolean' && (reclaimed || !positive || isFollow(action))) {
      throw new Error('現在の状態を確認できません。noteで確認してください。');
    }
    mark?.('authorize');
    await authorizeWrite();
    await checkNoteAccount();
    await assertCurrent();
    try {
      if(likeAction)trackedRequests.add(article);
      if (action==='add') requireFreshCheck(article,magazine);
      let receipt;
      mark?.('send');
      try { receipt = await note(path, method, body); mark?.('reply'); }
      finally { if(likeAction)trackedRequests.delete(article); }
      if (action === 'like' || action === 'unlike') {
        const record = receipt?.data?.note ?? receipt?.data ?? receipt;
        if ((record?.key ?? record?.note_key ?? record?.noteKey) === article &&
            firstBoolean(record.is_liked,record.isLiked) === positive) return changed(record);
      }
      if (isMagazine(action)) {
        const record = receipt?.data ?? receipt;
        const savedArticle = record.note_key ?? record.noteKey ?? record.note?.key;
        const savedMagazine = record.magazine_key ?? record.magazineKey ?? record.magazine?.key;
        if (savedArticle === article && savedMagazine === magazine &&
            firstBoolean(record.is_added, record.isAdded, record.added) === positive) return { already:false };
      }
    } catch (error) {
      timedOut=error.name==='AbortError';
      mark?.(timedOut ? 'timeout' : 'interrupted');
      if (abortMagazineRead(error)) resetPermissions();
      const detail = JSON.stringify(error.detail || '');
      if (appPage && (error.status === 401 || error.status === 419 ||
          ([403, 422].includes(error.status) && /[cx]srf|authenticity[ _-]*token/i.test(detail)))) throw firstPartyRequired();
      if (positive && [409, 422].includes(error.status)) {
        const duplicate = action === 'like' ? /already[ _-]+liked|スキ済み|すでにスキ|既にスキ/i :
          action === 'add' ? /already[ _-]+(?:added|included|exists|registered)|(?:追加|登録)済み|すでに.{0,16}(?:登録|追加)/i : /already[ _-]+follow/i;
        await assertCurrent();
        if (duplicate.test(detail) || !batchCatalog && await readback().catch(() => undefined) === true) return { already:true };
        if (batchCatalog) return {already:false,verified:false};
      }
      if (error.status || error.detail) throw Object.assign(new Error(error.message + ' 操作結果はnoteで確認してください。'),{status:error.status});
      // An interrupted response may follow a committed change. Only read after this point.
    }
    if (batchCatalog) return {already:false,verified:false};
    mark?.('readback');
    // The timeout already consumed the normal consistency window.
    for (const delay of timedOut ? [0] : [0, 350, 900, 1800]) {
      if (delay) await new Promise(resolve => setTimeout(resolve, delay));
      await assertCurrent();
      try {
        const [value] = await Promise.all([readback(),checkNoteAccount()]);
        await assertCurrent();
        if (value === positive) { mark?.('matched'); return changed(); }
      } catch (error) {
        // No handoff to a new writer just because the read after a possible
        // commit lost its callback. The device can reconcile pending by GET.
        if (error.code === 'OWNER_DEVICE_PAUSED') throw error;
        break;
      }
    }
    return { already:false, verified:false };
  }

  // Cache only edit permissions. Membership must come from a fresh read of the
  // selected article or a matching write receipt, even on a repeated selection.
  const pickerGrants = new Map(), needsCheck = new Set();
  // A previous attempt or positive picker can only disable the shortcut.
  // Neither one proves the current membership or authorizes a write.
  function requireFreshCheck(article,magazine) {
    const key=article+'/'+magazine;
    needsCheck.delete(key); needsCheck.add(key);
    if (needsCheck.size>256) needsCheck.delete(needsCheck.values().next().value);
  }
  let ownerCatalog, permissionGeneration=0;
  const permissionSession=()=>appPage ? localToken() : owner;
  function resetPermissions() {
    pickerGrants.clear(); needsCheck.clear(); ownerCatalog=undefined; permissionGeneration++;
  }
  function rememberCatalog(source) {
    const candidate=catalogCandidates.get(source);
    if (candidate && candidate.session && candidate.session===permissionSession() &&
        candidate.generation===permissionGeneration && (!ownerCatalog || candidate.at>=ownerCatalog.at))
      ownerCatalog=candidate;
  }
  function rememberPickerGrants(article,list) {
    rememberCatalog(list);
    if (!list.authoritative) for (const row of list.entries) if (row.added===true) requireFreshCheck(article,row.key);
    if (list.excluded.size) for (const key of list.excluded) ownerCatalog?.keys.delete(key);
    if (!list.authoritative && !list.excluded.size) return;
    const keys = list.authoritative ?
      new Set(list.entries.filter(row=>row.editable!==false && !list.excluded.has(row.key)).map(row=>row.key)) : null;
    pickerGrants.delete(article);
    pickerGrants.set(article,{keys,excluded:list.excluded,at:Date.now(),session:permissionSession()});
    if (pickerGrants.size>24) pickerGrants.delete(pickerGrants.keys().next().value);
  }
  function abortMagazineRead(error) {
    return [401,403,419,429].includes(error.status) || error.code==='NOTE_ACCOUNT_CHANGED' || error.code==='NOTE_FIRST_PARTY_REQUIRED';
  }
  // A matching key is positive evidence from this article. An absent key may
  // represent a partial list, especially on a read-only or collaborative magazine.
  async function positiveMemberships(article) {
    // This endpoint may include the post body. Fall back to the exact picker promptly on slower articles.
    const detail = await articleDetail(article,650);
    const keys = new Set();
    let present = false;
    for (const part of [detail.article,detail.data,detail.json]) {
      for (const list of [part?.belonging_magazine_keys,part?.belongingMagazineKeys]) {
        if (!Array.isArray(list) || !list.every(key=>typeof key==='string' && magazinePattern.test(key))) continue;
        present = true;
        for (const key of list) keys.add(key);
      }
    }
    return present ? keys : null;
  }
  async function initialBatchPicker(article,changes,ownedMagazines,reclaimed=false,mark) {
    // A previously leased write can already have changed note. Absence in the
    // lightweight detail response is not proof of non-membership.
    if (reclaimed) return magazines(article,true,true,true,undefined,mark);
    const session=permissionSession();
    const exact=pickerGrants.get(article);
    const fresh=g=>g && session && g.session===session && Date.now()>=g.at && Date.now()-g.at<60000;
    const recent=fresh(exact);
    // A scoped picker takes precedence over any catalog. For a new article,
    // only additions to the verified owner's own magazines may reuse ownership.
    // The claim carries selected keys from the server's authenticated catalog.
    const single=changes.length===1 && changes[0].added && fresh(ownerCatalog) &&
      ownerCatalog.keys.has(changes[0].magazine);
    const allowed=recent && exact.keys ? changes.every(c=>exact.keys.has(c.magazine)) :
      !(recent && changes.some(c=>exact.excluded.has(c.magazine))) &&
      (single || Array.isArray(ownedMagazines) && changes.every(c=>c.added && ownedMagazines.includes(c.magazine)));
    const repeat=changes.some(c=>c.added && needsCheck.has(article+'/'+c.magazine));
    let timedOut=false;
    if (allowed) {
      let members;
      mark?.('article');
      try { members=await positiveMemberships(article); }
      catch(error) { if (abortMagazineRead(error)) throw error; timedOut=error.code==='MEMBERSHIP_PROBE_TIMEOUT'; }
      if (members && changes.every(c=>members.has(c.magazine) || c.added && !needsCheck.has(article+'/'+c.magazine))) {
        return {entries:changes.map(c=>({key:c.magazine,added:members.has(c.magazine) ? true : undefined})),excluded:new Set()};
      }
    }
    const initial=await magazines(article,true,true,timedOut || repeat,undefined,mark);
    if (repeat) initial.recheck=true;
    if (timedOut) initial.skipDetail=true;
    return initial;
  }
  async function readBatchConfirmation(article) {
    try { return await currentMagazines(article); }
    catch(error) {
      if (abortMagazineRead(error)) throw error;
      // Older clients can supply an explicit article-specific membership flag.
      // Never infer a removal from an article detail omission or a general catalog.
      const rows=await magazineList('?includes_editable=true&note_key='+article);
      return {entries:rows};
    }
  }

  async function batchMagazines(request,token,current,authorize,ownedMagazines,reclaimed=false,mark) {
    const article = validate(request.article,articlePattern), changes = request.changes;
    if (!Array.isArray(changes) || !changes.length || changes.some(c=>!magazinePattern.test(c?.magazine) ||
        typeof c.added !== 'boolean') || new Set(changes.map(c=>c.magazine)).size !== changes.length)
      throw new Error('選択したマガジンを確認できません。');
    const started=Date.now();
    const [initial] = await Promise.all([initialBatchPicker(article,changes,ownedMagazines,reclaimed,mark),checkNoteAccount()]);
    mark?.('prepared');
    await current();
    rememberPickerGrants(article,initial);
    const prepared=Date.now(), applied=[];
    let halt=false;
    for (const c of changes) {
      if (applied.length) await current();
      const q={action:c.added?'add':'remove',article,magazine:c.magazine};
      try {
        const result=await oncePerTarget(pending,q,token,()=>mutate(q,token,current,authorize,true,initial,reclaimed || initial.recheck,mark));
        applied.push({...c,verified:result.verified!==false});
      } catch(error) {
        if (error.code==='OWNER_DEVICE_PAUSED' || !applied.length && error.interruptedRead) throw error;
        if (!applied.length && ['NOTE_ACCOUNT_CHANGED','NOTE_FIRST_PARTY_REQUIRED'].includes(error.code)) throw error;
        applied.push({...c,verified:false,error:String(error.message || '反映を確認できません。').slice(0,180)});
        if (abortMagazineRead(error)) {
          halt=true;
          for (const rest of changes.slice(applied.length)) applied.push({...rest,verified:false,pending:true});
          break;
        }
      }
    }
    const submitted=Date.now();
    const outstanding=()=>applied.filter(c=>!c.verified && !c.error && !c.pending);
    if (!halt && outstanding().length) mark?.('readback');
    let added;
    // Additions can be positively verified together on the exact article without
    // downloading the entire picker again. Mixed operations use one shared picker.
    if (!halt && !initial.skipDetail && outstanding().length && outstanding().every(c=>c.added)) {
      try {
        await current();
        const [members]=await Promise.all([positiveMemberships(article),checkNoteAccount()]);
        if (members) for (const c of outstanding()) if (members.has(c.magazine)) { c.verified=true; added=true; }
      } catch(error) { if (abortMagazineRead(error)) halt=true; }
    }
    // If article detail omits the new membership, a fresh first page of the
    // selected owner magazine can still positively identify this exact article.
    // Missing rows never confirm removal or a failed addition.
    const unresolved=outstanding();
    if (!halt && unresolved.length===1 && unresolved[0].added && ownedMagazines?.includes(unresolved[0].magazine)) {
      await current();
      try {
        const path='/api/v1/magazines/'+unresolved[0].magazine+'/notes?page=1&limit=10';
        const [page]=await Promise.all([note(path,'GET',undefined,false,650),checkNoteAccount()]);
        if (Array.isArray(page?.data?.notes) && page.data.notes.some(row=>(row?.key ?? row?.note?.key)===article)) {
          unresolved[0].verified=true; added=true;
        }
      } catch(error) { if (abortMagazineRead(error)) halt=true; }
    }
    if (!halt && outstanding().length) {
      await current();
      try {
        const [list]=await Promise.all([readBatchConfirmation(article),checkNoteAccount()]);
        if (typeof list.added==='boolean') added=list.added;
        const states=new Map(list.entries.map(row=>[row.key,row.added]));
        for (const c of outstanding()) if (states.get(c.magazine)===c.added) c.verified=true;
      } catch { /* Keep the write uncertain. A new device must never replay it just to obtain a readback. */ }
    }
    await current();
    return {changes:applied,...(typeof added==='boolean'?{added}:{}),timings:{
      preflightMs:Math.max(0,prepared-started),mutationMs:Math.max(0,submitted-prepared),
      confirmationMs:Math.max(0,Date.now()-submitted)
    }};
  }

  async function oncePerTarget(operations, request, token, start) {
    const { action, article, magazine, creator } = request;
    const family = isFollow(action) ? 'follow' : isMagazine(action) ? 'magazine' : 'like';
    const key = JSON.stringify([token, family, isFollow(action) ? String(creator).toLowerCase() : article,
      isMagazine(action) ? magazine : null]);
    const active = operations.get(key);
    if (active) {
      if (active.action !== action) throw new Error('同じ対象の操作が進行中です。');
      return active.promise;
    }
    const promise = start().finally(() => operations.delete(key));
    operations.set(key, {action, promise});
    return promise;
  }

  async function act(request, token, assertCurrent = () => checkSession(token), authorizeWrite, deviceSession, ownedMagazines, reclaimed=false,mark) {
    const { action } = request;
    if (!writes.has(action) && !['ping', 'articles', 'magazines', 'status'].includes(action) && !(deviceSession && ['catalog','magazine-batch'].includes(action))) throw new Error('操作を確認できません。');
    if (action === 'articles' || isFollow(action)) validate(request.creator, creatorPattern);
    if (['magazines', 'like', 'unlike', 'add', 'remove'].includes(action)) validate(request.article, articlePattern);
    if (isMagazine(action)) validate(request.magazine, magazinePattern);
    if (isFollow(action)) {
      if (appPage && !deviceSession) checkFollow();
      if (deviceSession && request.confirmed !== true) throw new Error('フォロー操作の確認が必要です。');
      if (request.creator.toLowerCase() === owner) throw new Error('自分自身はフォローできません。');
    }
    if (action === 'articles' && request.page !== undefined &&
        (!Number.isSafeInteger(request.page) || request.page < 1)) throw new Error('記事のページ番号を確認できません。');

    if (action === 'status') {
      if (request.fields !== undefined && (!Array.isArray(request.fields) || !request.fields.length ||
          request.fields.some(field => !['liked','added'].includes(field)))) throw new Error('状態の取得項目を確認できません。');
      if (request.creator !== undefined) validate(request.creator, creatorPattern);
      if (request.articles !== undefined && (!Array.isArray(request.articles) || request.articles.length > 12 ||
          new Set(request.articles).size !== request.articles.length)) throw new Error('対象記事を確認できません。');
      for (const key of request.articles || []) validate(key, articlePattern);
      if (!request.creator && !request.articles?.length) throw new Error('操作対象を確認できません。');
    }
    await assertCurrent();
    if (!['articles','like','unlike','magazine-batch'].includes(action)) {
      await checkNoteAccount();
      await assertCurrent();
    }
    if (action === 'ping') return { owner: true };
    if (action === 'magazine-batch') return batchMagazines(request,token,assertCurrent,authorizeWrite,ownedMagazines,reclaimed,mark);
    if (action === 'status') return readStatus(request, assertCurrent, deviceSession);
    if (action === 'catalog') {
      const rows = new Map();
      const catalog=await baseMagazines();
      for (const item of catalog) {
        if (item.denied) continue;
        const row = rows.get(item.key) || {key:item.key,title:item.title || item.key};
        if (item.thumbnail) row.thumbnail = item.thumbnail;
        if (typeof item.owned === 'boolean') row.owned = item.owned;
        rows.set(item.key,row);
      }
      await assertCurrent(); rememberCatalog(catalog); return {magazines:[...rows.values()]};
    }
    if (action === 'articles' || action === 'magazines') {
      let result;
      if (action === 'articles') result = await articles(request.creator, request.page ?? 1);
      else {
        const list = await magazines(request.article,!!deviceSession);
        if (deviceSession) { await assertCurrent(); rememberPickerGrants(request.article,list); }
        result = {magazines:list.entries, ...(list.authoritative && list.complete ? {complete:true} : {}), ...(typeof list.added === 'boolean' ? {added:list.added} : {})};
      }
      await assertCurrent();
      return result;
    }
    // Multiple cards for the same person/article share one in-flight mutation.
    return oncePerTarget(pending, request, token, () => mutate(request, token, assertCurrent, authorizeWrite,!!deviceSession,undefined,reclaimed,mark));
  }

  let device, localSequence=0;
  async function deviceAction(request,current,authorize,ownedMagazines,reclaimed) {
    const run = mark => act(request,'owner-device',current,authorize,device,ownedMagazines,reclaimed,mark);
    if (!writes.has(request.action) && request.action!=='magazine-batch') return run();
    // Tab-local, bounded diagnostics. No article, job, account, URL or token.
    const seq=++localSequence;
    const started=Date.now();
    let sent,settled;
    function mark(stage) {
      const at=Date.now();
      if (stage==='send') sent=at;
      if (stage==='reply' || stage==='timeout' || stage==='interrupted') settled=at;
      try {
        const key='insight-owner-note-events-v1';
        const rows=JSON.parse(sessionStorage[key] || '[]');
        sessionStorage[key]=JSON.stringify([...rows.slice(-63),[at,seq,request.action,stage]]);
      } catch { /* diagnostics must never block a job */ }
    }
    mark(reclaimed?'reclaim':'start');
    try {
      const result=await run(mark);
      mark(result?.verified===false || result?.changes?.some(c=>!c.verified) ? 'pending' : 'verified');
      // The observed intervals include browser suspension and transport.
      // A shared/no-op result has no independent write interval.
      if (['like','unlike'].includes(request.action) && sent>=started && settled>=sent && Date.now()>=settled)
        return {...result,timings:{preflightMs:sent-started,mutationMs:settled-sent,confirmationMs:Date.now()-settled}};
      return result;
    } catch(error) {
      mark('stopped');
      // A disconnected read has made no change. Release the original job
      // under its lease and let the receiver back off until it can resume.
      if (abortMagazineRead(error)) resetPermissions();
      if (sent===undefined && error.interruptedRead) {
        throw Object.assign(new Error('通信の回復を待っています。'),{code:'OWNER_DEVICE_PAUSED',retryable:true});
      }
      throw error;
    }
  }
  if (appPage || ordinaryNote) device = globalThis.InsightOwnerDevice?.install?.({
    appPage, localToken, checkInsightAccount, checkNoteAccount, batchMagazines:true,
    act:deviceAction, resetPermissions
  });
  if (ordinaryNote) {
    globalThis.InsightOwnerSession?.listen(channel,{act});
    if (bundled && device?.recordLike && typeof unsafeWindow !== 'undefined') {
      globalThis.InsightOwnLikeCapture?.install(unsafeWindow,{
        tracked:key=>trackedRequests.has(key),
        paired:device.likePair,
        upload:device.recordLike,
        async confirm(meta,reply) {
          if (reply?.error || reply?.errors?.length || reply?.success===false) return null;
          const receipt=reply?.data?.note ?? reply?.data ?? reply;
          if (receipt?.key && articlePattern.test(receipt.key) && receipt.key!==meta.article) return null;
          const receiptKey=receipt?.key ?? receipt?.note_key ?? receipt?.noteKey;
          const receiptState=firstBoolean(receipt?.is_liked,receipt?.isLiked);
          const receiptAuthor=receipt?.user||receipt?.author;
          const exactReceipt=receiptKey===meta.article&&receiptState===meta.liked&&creatorPattern.test(String(receiptAuthor?.urlname||receiptAuthor?.url_name||""));
          const [detail] = await Promise.all([exactReceipt?Promise.resolve({article:receipt,data:receipt,json:reply}):articleDetail(meta.article,10000),checkNoteAccount()]);
          // Article metadata can omit the viewer flag or lag behind a successful action.
          // Use the same exact-article viewer projection as INSIGHT's like button.
          let viewerState=likedFromDetail(detail);
          if (viewerState!==meta.liked) {
            const lookup=await note('/api/v3/notes/lookup?keys='+meta.article+'&fields=key,is_liked','GET',undefined,false,10000);
            const row=Array.isArray(lookup?.data)?lookup.data.find(item=>item?.key===meta.article):null;
            viewerState=firstBoolean(row?.is_liked,row?.isLiked);
          }
          if (viewerState!==meta.liked) return null;
          const row=detail.article, author=row.user||row.author||{};
          const creator=String(author.urlname||author.url_name||"").toLowerCase();
          if (!creatorPattern.test(creator) || creator===owner || (meta.creator&&creator!==meta.creator)) return null;
          return {at:meta.at,creator,name:author.nickname||author.name||'',title:row.name||row.title||''};
        }
      });
    }
    return;
  }
  const relayWork = new Map(), appWrites = new Map();
  window.addEventListener('pagehide',() => { for (const controller of relayWork.values()) controller.abort(); });
  globalThis.InsightOwnerHandoff?.install({
    localToken, checkInsightAccount, checkSession, checkFollow, checkNoteAccount, articleDetail, magazines, mutate, articles, act,
  }, channel);
  if (!appPage) return;

  async function handle(request) {
    if (request.action === 'probe') return { installed: true, version: '1.5.6' };
    const token = localToken();
    const controller = relayWork.get(request.id);
    const current = () => {
      if (!controller || controller.signal.aborted) throw new Error('操作を閉じました。');
      checkSession(token);
    };
    current(); await checkInsightAccount(token); current();
    const relay = globalThis.InsightOwnerSession;
    const authorize = async () => {
      await checkInsightAccount(token); current();
      if (isFollow(request.action)) checkFollow();
    };
    if (isFollow(request.action)) checkFollow();
    const runOnNote = () => relay.run(channel,request,{current,authorize},controller.signal);
    const preferNote = relay && writes.has(request.action);
    if (preferNote) {
      // Logged-in reads may succeed cross-site while note rejects the write's
      // first-party CSRF token. Use an open note tab before submitting anything.
      try { return await runOnNote(); }
      catch (error) { if (error.code !== 'NOTE_FIRST_PARTY_REQUIRED') throw error; }
      current();
    }
    try { return await act(request, token, current, async () => {
      current(); if (isFollow(request.action)) checkFollow();
    }); }
    catch (error) {
      if (error?.code !== 'NOTE_FIRST_PARTY_REQUIRED' || !['status','magazines'].includes(request.action)) throw error;
      current();
      const partial = error.partialStatus;
      if (!relay) { if (partial) return partial; throw error; }
      try {
        const result = await runOnNote();
        current();
        return partial ? mergeStatus(partial, result) : result;
      } catch (relayError) {
        current();
        if (partial) return partial;
        throw relayError;
      }
    }
  }

  async function receive(request, reply) {
    if (typeof request?.id !== 'string' || !request.id || request.id.length > 128) return;
    if (request.type === prefix + '-cancel') { relayWork.get(request.id)?.abort(); return; }
    if (request.type !== prefix + '-request' ||
        (!writes.has(request.action) && !['probe', 'ping', 'articles', 'magazines', 'status'].includes(request.action))) return;
    if (relayWork.has(request.id)) return;
    const envelope = { type:prefix + '-response', id:request.id };
    relayWork.set(request.id,new AbortController());
    try {
      const observedAt = new Date().toISOString();
      const result = writes.has(request.action)
        ? await oncePerTarget(appWrites, request, localToken(), () => handle(request))
        : await handle(request);
      reply({ ...envelope, ok:true, result });
      if (device && ['articles','magazines','status'].includes(request.action)) void device.observe(request,result,observedAt).catch(()=>{});
    } catch (error) {
      reply({ ...envelope, ok:false, ...(error.code === 'NOTE_FIRST_PARTY_REQUIRED' ? {code:error.code} : {}),
        error:error.message || '操作を完了できませんでした。' });
    } finally { relayWork.delete(request.id); }
  }
  window.addEventListener('message', event => {
    const pageWindow = typeof unsafeWindow !== 'undefined' ? unsafeWindow : window;
    if (event.origin !== appOrigin || !event.source ||
        (event.source !== pageWindow && event.source !== window && event.source !== window.self)) return;
    void receive(event.data, data => window.postMessage(data,appOrigin));
  });
  // In an isolated extension world MessageEvent.source may be null. A string
  // CustomEvent on this top-level document crosses that boundary on Firefox too.
  if (typeof document !== 'undefined' && document.addEventListener) {
    const requestType = prefix + '-request', cancelType = prefix + '-cancel';
    const onDocument = event => {
      if (event.target !== document || typeof event.detail !== 'string' || event.detail.length > 32768) return;
      let request;
      try { request = JSON.parse(event.detail); } catch { return; }
      if (!request || request.type !== event.type) return;
      void receive(request, data => document.dispatchEvent(new CustomEvent(prefix + '-response', {
        detail:JSON.stringify(data)
      })));
    };
    document.addEventListener(requestType,onDocument);
    document.addEventListener(cancelType,onDocument);
  }
  if (bundled && typeof document !== 'undefined') {
    const mark = () => document.documentElement?.setAttribute('data-insight-owner-bridge', 'notification');
    if (document.documentElement) mark(); else document.addEventListener('DOMContentLoaded', mark, {once:true});
  }
  }
  globalThis.InsightOwnerActions = Object.freeze({install});
})();

