// ==UserScript==
// @name         INSIGHT 運営者用 note 操作
// @namespace    https://mumei-s.github.io/note-insight/owner-actions
// @version      1.1.0
// @description  ss_yr の INSIGHT と note のログインを確認して、選んだ記事・クリエイターに操作します。
// @match        https://mumei-s.github.io/note-insight/
// @match        https://mumei-s.github.io/note-insight/?*
// @match        https://mumei-s.github.io/note-insight/index.html
// @match        https://mumei-s.github.io/note-insight/index.html?*
// @match        https://note.com/?insight_owner_handoff=*
// @require      https://mumei-s.github.io/note-insight/insight-owner-handoff-v1.js?v=110
// @noframes
// @connect      note.com
// @grant        GM.xmlHttpRequest
// @grant        GM_xmlhttpRequest
// @grant        GM.getValue
// @grant        GM.setValue
// @grant        GM.deleteValue
// @grant        GM.addValueChangeListener
// @grant        GM.removeValueChangeListener
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_deleteValue
// @grant        GM_addValueChangeListener
// @grant        GM_removeValueChangeListener
// @updateURL    https://mumei-s.github.io/note-insight/insight-owner-actions.user.js
// @downloadURL  https://mumei-s.github.io/note-insight/insight-owner-actions.user.js
// @run-at       document-start
// ==/UserScript==

(() => {
  'use strict';
  const appOrigin = 'https://mumei-s.github.io';
  const appPage = location.origin === appOrigin &&
    ['/note-insight/', '/note-insight/index.html'].includes(location.pathname);
  const notePage = location.origin === 'https://note.com' && location.pathname === '/' && !location.hash &&
    /^\?insight_owner_handoff=[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(location.search);
  if (window.top !== window.self || (!appPage && !notePage)) return;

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

  function firstPartyRequired() {
    return Object.assign(new Error('note のログインを確認できません。note 連携を開いて ss_yr で操作してください。'),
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
    if (notePage) {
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
    const { article, data, json } = await articleDetail(key);
    for (const entry of [article, data, json?.note, json]) {
      const state = firstBoolean(entry?.isLiked, entry?.is_liked, entry?.liked, entry?.hasLiked);
      if (state !== undefined) return state;
    }
  }

  async function magazineList(query) {
    const json = await note('/api/v1/my/magazines' + query);
    const entries = [json?.data?.magazines, json?.magazines, json?.data].find(Array.isArray);
    if (!entries) throw new Error('編集できるマガジンを読み取れませんでした。');
    return entries;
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
    if (base.status === 'rejected' && scoped.status === 'rejected') {
      throw [base.reason, scoped.reason].find(error => error.code === 'NOTE_FIRST_PARTY_REQUIRED') || scoped.reason;
    }
    const noteInfo = detail.status === 'fulfilled' ? detail.value : null;
    const belonging = [noteInfo?.article, noteInfo?.data, noteInfo?.json]
      .flatMap(value => [value?.belonging_magazine_keys, value?.belongingMagazineKeys]).filter(Array.isArray);
    const entries = new Map();
    const excluded = new Set();
    for (const [source, articleScoped] of [[base, false], [scoped, true]]) {
      if (source.status !== 'fulfilled') continue;
      for (const mag of source.value) {
        if (!mag || typeof mag.key !== 'string' || !magazinePattern.test(mag.key)) continue;
        if ([mag.canEdit, mag.can_edit, mag.isEditable, mag.is_editable].includes(false)) {
          excluded.add(mag.key);
          continue;
        }
        const previous = entries.get(mag.key);
        const direct = articleScoped ? firstBoolean(mag.is_added, mag.isAdded, mag.has_note, mag.hasNote, mag.included,
          mag.is_included, mag.isIncluded, mag.contains_note, mag.containsNote, mag.is_note_added, mag.isNoteAdded, mag.selected) : undefined;
        const member = belonging.length ? belonging.some(keys => keys.includes(mag.key)) : undefined;
        const added = direct === true || member === true || previous?.added === true ? true : direct ?? member ?? previous?.added;
        entries.set(mag.key, { key: mag.key, title: String(mag.name || mag.title || previous?.title || mag.key),
          ...(added === undefined ? {} : { added }) });
      }
    }
    for (const denied of excluded) entries.delete(denied);
    if (!entries.size && (base.status === 'rejected' || scoped.status === 'rejected')) {
      throw base.status === 'rejected' ? base.reason : scoped.reason;
    }
    return { entries: [...entries.values()], noteId: noteInfo?.article?.id ?? noteInfo?.article?.note_id ?? noteInfo?.article?.noteId,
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
      body = {};
      readback = () => liked(article);
    } else if (action === 'add') {
      const result = await magazines(article);
      const target = result.entries.find(m => m.key === magazine);
      if (!target) throw new Error('編集できるマガジンを選んでください。');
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
    if (before !== false && action !== 'add') throw new Error('現在の状態を確認できません。note でご確認ください。');
    await checkNoteAccount();
    await authorizeWrite();
    // The first-party handoff may have waited for a different tab to confirm.
    if (notePage) {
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
      if (action === 'add' && [409, 422].includes(error.status)) {
        await assertCurrent();
        const duplicate = /already[ _-]+(?:added|included|exists|registered)|(?:追加|登録)済み|すでに.{0,16}(?:登録|追加)/i.test(detail);
        if (duplicate || await readback().catch(() => false) === true) return { already: true };
      }
      // A transport failure here must never offer a retry via another tab.
      throw new Error(error.message + ' 操作結果は note でご確認ください。');
    }
    for (const delay of [0, 350, 900]) {
      if (delay) await new Promise(resolve => setTimeout(resolve, delay));
      await assertCurrent();
      try { if (await readback() === true) return { already: false }; } catch { /* allow readback to settle */ }
    }
    if (action === 'add') return { already: false, verified: false };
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

  globalThis.InsightOwnerHandoff?.install({
    localToken, checkInsightAccount, checkSession, checkFollow, checkNoteAccount, articleDetail, magazines, mutate, articles, act,
  });
  if (!appPage) return;

  async function handle(request) {
    if (request.action === 'probe') return { installed: true, version: '1.1.0' };
    const token = localToken();
    checkSession(token);
    await checkInsightAccount(token);
    return act(request, token);
  }

  window.addEventListener('message', async event => {
    if (event.origin !== appOrigin || (event.source !== window && event.source !== window.self)) return;
    const request = event.data;
    if (request?.type !== 'insight-owner-request' || typeof request.id !== 'string' ||
        !request.id || request.id.length > 128 ||
        (!writes.has(request.action) && !['probe', 'ping', 'articles', 'magazines'].includes(request.action))) return;
    const envelope = { type: 'insight-owner-response', id: request.id };
    try {
      const result = await handle(request);
      window.postMessage({ ...envelope, ok: true, result }, appOrigin);
    } catch (error) {
      window.postMessage({ ...envelope, ok: false, ...(error.code === 'NOTE_FIRST_PARTY_REQUIRED' ? { code: error.code } : {}), error: error.message || '操作を完了できませんでした。' }, appOrigin);
    }
  });
})();
