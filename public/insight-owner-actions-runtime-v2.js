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
  const writes = new Set(['like', 'add', 'follow']);
  const pending = new Map();

  function localToken() {
    const active = localStorage.getItem('mumei-insight-active-account-v3') || '';
    if ((active && active.trim().toLowerCase() !== owner) ||
        localStorage.getItem('mumei-insight-explicit-logout:' + owner) === '1') return '';
    return localStorage.getItem(tokenKey) || '';
  }

  function checkSession(token) {
    if (!token || localToken() !== token) throw new Error('INSIGHT に ss_yr でログインしてください。');
  }

  async function checkInsightAccount(token) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10000);
    let response, data;
    try {
      response = await fetch(sessionEndpoint, {
        method: 'POST', cache: 'no-store', credentials: 'omit', redirect: 'error',
        signal: controller.signal,
        headers: { 'Content-Type': 'application/json', 'X-Insight-Token': token },
        body: JSON.stringify({ action: 'session' }),
      });
      data = await response.json();
    } catch {
      throw new Error('INSIGHT のログイン確認に接続できませんでした。');
    } finally {
      clearTimeout(timer);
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
    if (!raw && method === 'POST') return {};
    if (!json || typeof json !== 'object') throw new Error('note の応答を読み取れませんでした。');
    if (json.error || json.errors?.length || json.success === false) {
      throw Object.assign(new Error('note が操作を受け付けませんでした。'), { detail: json.error ?? json.errors ?? json.message });
    }
    return json;
  }

  function note(path, method = 'GET', body, anonymous = false) {
    const url = 'https://note.com' + path;
    const headers = { Accept: 'application/json', 'X-Requested-With': 'XMLHttpRequest',
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) };
    const data = body === undefined ? undefined : JSON.stringify(body);
    if (isNote) {
      // Match note's own client. Keep its XSRF token inside the first-party tab.
      if (method === 'POST' && !anonymous && typeof document !== 'undefined') {
        const match = String(document.cookie || '').match(/(?:^|;\s*)XSRF-TOKEN=([^;]+)/);
        if (match) {
          try { headers['X-XSRF-Token'] = decodeURIComponent(match[1]); }
          catch { throw new Error('noteを再読み込みしてから操作してください。'); }
        }
      }
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 12000);
      return fetch(url, { method, headers, body: data, cache: 'no-store', redirect: 'error',
        credentials: anonymous ? 'omit' : 'same-origin', signal: controller.signal })
        .then(async response => readNoteResponse(response.status, await response.text(), method))
        .finally(() => clearTimeout(timer));
    }
    const send = typeof GM !== 'undefined' && typeof GM.xmlHttpRequest === 'function'
      ? GM.xmlHttpRequest.bind(GM) : typeof GM_xmlhttpRequest === 'function' ? GM_xmlhttpRequest : null;
    if (!send) throw firstPartyRequired();
    return new Promise((resolve, reject) => {
      let received = false;
      function receive(response) {
        if (received) return;
        received = true;
        if (response.finalUrl && !response.finalUrl.startsWith('https://note.com/')) {
          return reject(new Error('note の応答先を確認できませんでした。'));
        }
        try { resolve(readNoteResponse(response.status, response.responseText, method)); }
        catch (error) {
          reject(!anonymous && method === 'GET' && [401, 403].includes(error.status) ? firstPartyRequired() : error);
        }
      }
      const fail = () => reject(new Error('note に接続できませんでした。'));
      const request = send({
        method, url, anonymous, timeout: 12000, redirect: 'error', nocache: true, headers,
        ...(data === undefined ? {} : { data }), onerror: fail, ontimeout: fail, onabort: fail, onload: receive,
      });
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
      if (appPage && (!error.status || [401, 403].includes(error.status))) throw firstPartyRequired();
      throw error;
    }
    const data = json?.data ?? json;
    const user = data?.user ?? data;
    if (String(user?.urlname || user?.url_name || user?.username || '').trim().replace(/^@/, '').toLowerCase() !== owner) {
      if (appPage) throw firstPartyRequired();
      throw new Error('note に ss_yr でログインしてください。');
    }
  }

  function validate(value, pattern) {
    if (typeof value !== 'string' || !pattern.test(value)) throw new Error('操作対象を確認できません。');
    return value;
  }

  async function articleDetail(key) {
    const json = await note('/api/v3/notes/' + key);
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
      if (error.code === 'NOTE_FIRST_PARTY_REQUIRED' || error.status === 429) throw error;
    }
    if (Array.isArray(lookup?.data)) {
      const row = lookup.data.find(item => item?.key === key);
      const viewerState = firstBoolean(row?.is_liked, row?.isLiked);
      if (viewerState !== undefined) return viewerState;
    }
    const { article, data, json } = await articleDetail(key);
    for (const entry of [article, data, json?.note, json]) {
      const state = firstBoolean(entry?.isLiked, entry?.is_liked, entry?.liked, entry?.hasLiked);
      if (state !== undefined) return state;
    }
  }

  function magazineEntry(row) {
    if (!row || typeof row !== 'object') return null;
    const mag = row.magazine && typeof row.magazine === 'object' ? row.magazine : row;
    const key = mag.key || mag.magazine_key || mag.magazineKey || row.magazine_key || row.magazineKey;
    if (typeof key !== 'string' || !magazinePattern.test(key)) return null;
    const flags = [row, mag];
    return {
      key, title: String(mag.name || mag.title || row.name || row.title || ''),
      denied: flags.some(value => [value.canEdit, value.can_edit, value.isEditable, value.is_editable].includes(false)),
      added: flags.flatMap(value => [value.is_added, value.isAdded, value.has_note, value.hasNote, value.included,
        value.is_included, value.isIncluded, value.contains_note, value.containsNote, value.is_note_added, value.isNoteAdded, value.selected])
        .find(value => typeof value === 'boolean'),
    };
  }

  function magazinePage(json, page) {
    const data = json?.data ?? json;
    const containers = [data, json, data?.data].filter(Boolean);
    const lists = [];
    // A legacy envelope may contain an empty "magazines" alongside a separate
    // populated list for collaborative editors. Both come from /my/magazines.
    for (const value of containers) {
      if (Array.isArray(value)) { lists.push(value); continue; }
      for (const field of ['magazines', 'editable_magazines', 'editableMagazines', 'owned_magazines', 'ownedMagazines', 'items', 'contents']) {
        const group = value[field];
        if (Array.isArray(group)) lists.push(group);
        else if (group && typeof group === 'object') {
          for (const items of [group.items, group.contents, group.data, group.magazines]) {
            if (Array.isArray(items)) lists.push(items);
          }
        }
      }
    }
    if (!lists.length) throw new Error('編集できるマガジンの一覧形式を確認できませんでした。');
    const rows = [...new Set(lists)].flat();
    const entries = rows.map(magazineEntry).filter(Boolean);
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

  async function baseMagazines() {
    try {
      const list = await magazineList('?includes_editable=true');
      if (list.length) return list;
    } catch (error) {
      if (error.code === 'NOTE_FIRST_PARTY_REQUIRED' || error.status === 429) throw error;
    }
    return magazineList('');
  }

  async function magazines(key) {
    const [base, scoped, detail] = await Promise.allSettled([
      baseMagazines(), magazineList('?includes_editable=true&note_key=' + key), articleDetail(key),
    ]);
    const noteInfo = detail.status === 'fulfilled' ? detail.value : null;
    const belonging = [noteInfo?.article, noteInfo?.data, noteInfo?.json]
      .flatMap(value => [value?.belonging_magazine_keys, value?.belongingMagazineKeys]).filter(Array.isArray);
    const entries = new Map(), excluded = new Set();
    for (const [source, articleScoped] of [[base, false], [scoped, true]]) {
      if (source.status !== 'fulfilled') continue;
      for (const mag of source.value) {
        if (mag.denied) { excluded.add(mag.key); continue; }
        const previous = entries.get(mag.key);
        const direct = articleScoped ? mag.added : undefined;
        const member = belonging.length ? belonging.some(keys => keys.includes(mag.key)) : undefined;
        const added = direct === true || member === true || previous?.added === true ? true : direct ?? member ?? previous?.added;
        entries.set(mag.key, { key: mag.key, title: mag.title || previous?.title || mag.key,
          ...(added === undefined ? {} : { added }) });
      }
    }
    for (const denied of excluded) entries.delete(denied);
    if (!entries.size) {
      const failures = [base, scoped].filter(result => result.status === 'rejected').map(result => result.reason);
      const limited = failures.find(error => error.status === 429);
      if (limited) throw limited;
      // Logged-in Edge can still receive an anonymous empty magazine list through GM.
      // A first-party read is safe here: no mutation has started.
      if (appPage && !excluded.size) throw firstPartyRequired('この画面では編集できるマガジンを確認できません。noteで一覧を確認できます。');
      if (failures.length) throw failures[0];
    }
    return { entries: [...entries.values()], excluded, noteId: noteInfo?.article?.id ?? noteInfo?.article?.note_id ?? noteInfo?.article?.noteId,
      detailError: detail.status === 'rejected' ? detail.reason : undefined };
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
      for (const value of [source.eyecatch, source.eyecatch_url, source.eyecatchUrl, source.eyecatch_image, source.eyecatchImage,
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
      found.set(key, { key, ...(image ? { thumbnail: image } : {}), title: String(article.name || article.title || key),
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

  async function mutate(request, token, assertCurrent = () => checkSession(token), authorizeWrite = async () => {
    checkSession(token);
    if (request.action === 'follow') checkFollow();
  }) {
    const { action, creator, article, magazine } = request;
    let before, path, body, readback;
    if (action === 'like') {
      before = await liked(article);
      path = '/api/v3/notes/' + article + '/likes';
      readback = () => liked(article);
    } else if (action === 'add') {
      const result = await magazines(article);
      const target = result.entries.find(m => m.key === magazine);
      if (!target) {
        if (appPage && !result.excluded.has(magazine)) throw firstPartyRequired('選択したマガジンの編集権限をnoteで確認してください。');
        throw new Error('編集できるマガジンを選んでください。');
      }
      before = target.added;
      if (!before && result.detailError) throw result.detailError;
      if (!before && (!/^[1-9]\d*$/.test(String(result.noteId)) || !Number.isSafeInteger(Number(result.noteId)))) {
        throw new Error('記事IDを確認できません。');
      }
      path = '/api/v1/our/magazines/' + magazine + '/notes';
      body = { note_id: Number(result.noteId), note_key: article };
      readback = async () => (await magazines(article)).entries.find(m => m.key === magazine)?.added;
    } else {
      const profile = await relationship(creator);
      before = profile.following;
      if (!before && !/^[1-9]\d*$/.test(profile.id)) throw new Error('フォロー対象のIDを確認できません。');
      path = '/api/v3/users/' + profile.id + '/following';
      readback = async () => (await relationship(creator)).following;
    }

    await assertCurrent();
    if (before === true) return { already: true };
    if (before !== false && action === 'follow') throw new Error('現在の状態を確認できません。note でご確認ください。');
    await checkNoteAccount();
    await authorizeWrite();
    // The first-party handoff may have waited for a different tab to confirm.
    if (isNote) {
      await checkNoteAccount();
      await assertCurrent();
    }
    try {
      // Only this request changes note. After it starts, retry reads only.
      const receipt = await note(path, 'POST', body);
      if (action === 'add') {
        const record = receipt?.data ?? receipt;
        const savedArticle = record.note_key ?? record.noteKey ?? record.note?.key;
        const savedMagazine = record.magazine_key ?? record.magazineKey ?? record.magazine?.key;
        if (savedArticle === article && savedMagazine === magazine &&
            firstBoolean(record.is_added, record.isAdded, record.added) === true) return { already: false };
      }
    } catch (error) {
      const detail = JSON.stringify(error.detail || '');
      if (action === 'like') {
        // A definite session/CSRF rejection is safe to continue in note. A
        // dropped response may already have committed and must not replay.
        if (appPage && (error.status === 401 || error.status === 419 ||
            ([403, 422].includes(error.status) && /[cx]srf|authenticity[ _-]*token/i.test(detail)))) throw firstPartyRequired();
        if ([409, 422].includes(error.status)) {
          await assertCurrent();
          if (/(?:already[ _-]+liked|スキ済み|すでにスキ|既にスキ)/i.test(detail) ||
              await readback().catch(() => false) === true) return { already: true };
        }
      }
      if (action === 'add' && [409, 422].includes(error.status)) {
        await assertCurrent();
        const duplicate = /already[ _-]+(?:added|included|exists|registered)|(?:追加|登録)済み|すでに.{0,16}(?:登録|追加)/i.test(detail);
        if (duplicate || await readback().catch(() => false) === true) return { already: true };
      }
      // A disconnected like may have committed. Re-read its state without a
      // second POST; other errors keep their explicit rejection.
      if (action !== 'like' || error.status || error.detail) {
        throw new Error(error.message + ' 操作結果は note でご確認ください。');
      }
    }
    for (const delay of (action === 'like' ? [0, 350, 900, 1800] : [0, 350, 900])) {
      if (delay) await new Promise(resolve => setTimeout(resolve, delay));
      await assertCurrent();
      try { if (await readback() === true) return { already: false }; } catch { /* allow readback to settle */ }
    }
    if (action === 'add' || action === 'like') return { already: false, verified: false };
    throw new Error('送信済みですが反映を確認できませんでした。note でご確認ください。');
  }

  async function act(request, token, assertCurrent = () => checkSession(token), authorizeWrite) {
    const { action } = request;
    if (!writes.has(action) && !['ping', 'articles', 'magazines'].includes(action)) throw new Error('操作を確認できません。');
    if (action === 'articles' || action === 'follow') validate(request.creator, creatorPattern);
    if (['magazines', 'like', 'add'].includes(action)) validate(request.article, articlePattern);
    if (action === 'add') validate(request.magazine, magazinePattern);
    if (action === 'follow') {
      if (appPage) checkFollow();
      if (request.creator.toLowerCase() === owner) throw new Error('自分自身はフォローできません。');
    }
    if (action === 'articles' && request.page !== undefined &&
        (!Number.isSafeInteger(request.page) || request.page < 1)) throw new Error('記事のページ番号を確認できません。');

    await assertCurrent();
    if (action !== 'articles') await checkNoteAccount();
    await assertCurrent();
    if (action === 'ping') return { owner: true };
    if (action === 'articles' || action === 'magazines') {
      const result = action === 'articles' ? await articles(request.creator, request.page ?? 1) :
        { magazines: (await magazines(request.article)).entries };
      await assertCurrent();
      return result;
    }
    // Multiple cards for the same person/article share one in-flight mutation.
    const key = JSON.stringify([token, action, action === 'follow' ? request.creator.toLowerCase() : request.article,
      action === 'add' ? request.magazine : null]);
    if (!pending.has(key)) pending.set(key, mutate(request, token, assertCurrent, authorizeWrite).finally(() => pending.delete(key)));
    return pending.get(key);
  }

  if (ordinaryNote) {
    globalThis.InsightOwnerSession?.listen(channel,{act});
    return;
  }
  const relayWork = new Map();
  window.addEventListener('pagehide',() => { for (const controller of relayWork.values()) controller.abort(); });
  globalThis.InsightOwnerHandoff?.install({
    localToken, checkInsightAccount, checkSession, checkFollow, checkNoteAccount, articleDetail, magazines, mutate, articles, act,
  }, channel);
  if (!appPage) return;

  async function handle(request) {
    if (request.action === 'probe') return { installed: true, version: '1.2.0' };
    const token = localToken();
    const controller = relayWork.get(request.id);
    const current = () => {
      if (!controller || controller.signal.aborted) throw new Error('操作を閉じました。');
      checkSession(token);
    };
    current(); await checkInsightAccount(token); current();
    const relay = globalThis.InsightOwnerSession;
    const runOnNote = () => relay.run(channel,request,{current,authorize:()=>checkInsightAccount(token)},controller.signal);
    const preferNote = relay && (request.action === 'like' || request.action === 'add');
    if (preferNote) {
      // Logged-in reads may succeed cross-site while note rejects the write's
      // first-party CSRF token. Use an open note tab before submitting anything.
      try { return await runOnNote(); }
      catch (error) { if (error.code !== 'NOTE_FIRST_PARTY_REQUIRED') throw error; }
      current();
    }
    try { return await act(request, token, current, async () => {
      current(); if (request.action === 'follow') checkFollow();
    }); }
    catch (error) {
      if (error?.code !== 'NOTE_FIRST_PARTY_REQUIRED' || !relay || request.action !== 'magazines') throw error;
      current(); return runOnNote();
    }
  }

  window.addEventListener('message', async event => {
    if (event.origin !== appOrigin || (event.source !== window && event.source !== window.self)) return;
    const request = event.data;
    if (request?.type === prefix + '-cancel') { relayWork.get(request.id)?.abort(); return; }
    if (request?.type !== prefix + '-request' || typeof request.id !== 'string' ||
        !request.id || request.id.length > 128 ||
        (!writes.has(request.action) && !['probe', 'ping', 'articles', 'magazines'].includes(request.action))) return;
    const envelope = { type: prefix + '-response', id: request.id };
    if (relayWork.has(request.id)) return;
    relayWork.set(request.id,new AbortController());
    try {
      const result = await handle(request);
      window.postMessage({ ...envelope, ok: true, result }, appOrigin);
    } catch (error) {
      window.postMessage({ ...envelope, ok: false, ...(error.code === 'NOTE_FIRST_PARTY_REQUIRED' ? { code: error.code } : {}), error: error.message || '操作を完了できませんでした。' }, appOrigin);
    } finally { relayWork.delete(request.id); }
  });
  if (bundled && typeof document !== 'undefined') {
    const mark = () => document.documentElement?.setAttribute('data-insight-owner-bridge', 'notification');
    if (document.documentElement) mark(); else document.addEventListener('DOMContentLoaded', mark, {once:true});
  }
  }
  globalThis.InsightOwnerActions = Object.freeze({install});
})();
