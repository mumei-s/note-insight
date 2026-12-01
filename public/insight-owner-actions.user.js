// ==UserScript==
// @name         INSIGHT 運営者用 note 操作
// @namespace    https://mumei-s.github.io/note-insight/owner-actions
// @version      1.0.1
// @description  ss_yr の INSIGHT と note のログインを確認して、選んだ記事・クリエイターに操作します。
// @match        https://mumei-s.github.io/note-insight/
// @match        https://mumei-s.github.io/note-insight/?*
// @match        https://mumei-s.github.io/note-insight/index.html
// @match        https://mumei-s.github.io/note-insight/index.html?*
// @noframes
// @connect      note.com
// @grant        GM.xmlHttpRequest
// @grant        GM_xmlhttpRequest
// @updateURL    https://mumei-s.github.io/note-insight/insight-owner-actions.user.js
// @downloadURL  https://mumei-s.github.io/note-insight/insight-owner-actions.user.js
// @run-at       document-start
// ==/UserScript==

(() => {
  'use strict';
  const appOrigin = 'https://mumei-s.github.io';
  if (window.top !== window.self || location.origin !== appOrigin ||
      !['/note-insight/', '/note-insight/index.html'].includes(location.pathname)) return;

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

  function note(path, method = 'GET', body, anonymous = false) {
    const send = typeof GM !== 'undefined' && typeof GM.xmlHttpRequest === 'function'
      ? GM.xmlHttpRequest.bind(GM) : typeof GM_xmlhttpRequest === 'function' ? GM_xmlhttpRequest : null;
    if (!send) throw new Error('このユーザースクリプトで note に接続できません。');
    return new Promise((resolve, reject) => {
      const fail = message => reject(new Error(message));
      let received = false;
      function receive(response) {
        if (received) return;
        received = true;
        if (response.finalUrl && !response.finalUrl.startsWith('https://note.com/')) {
          return fail('note の応答先を確認できませんでした。');
        }
        if (response.status < 200 || response.status >= 300) {
          return fail('note へのリクエストに失敗しました（HTTP ' + response.status + '）。');
        }
        if (!response.responseText && method === 'POST') return resolve({});
        try { resolve(JSON.parse(response.responseText)); }
        catch { fail('note の応答を読み取れませんでした。'); }
      }
      const request = send({
        method, url: 'https://note.com' + path, anonymous, timeout: 12000,
        redirect: 'error', nocache: true,
        headers: { Accept: 'application/json', 'X-Requested-With': 'XMLHttpRequest',
          ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
        ...(body === undefined ? {} : { data: JSON.stringify(body) }),
        onerror: () => fail('note に接続できませんでした。'),
        ontimeout: () => fail('note の応答がタイムアウトしました。'),
        onabort: () => fail('note への通信が中断されました。'),
        onload: receive,
      });
      // Some managers expose only the promise API. Both styles share the same request.
      if (request && typeof request.then === 'function') {
        request.then(response => { if (response) receive(response); }, () => fail('note に接続できませんでした。'));
      }
    });
  }

  async function checkNoteAccount() {
    const json = await note('/api/v2/current_user');
    const data = json?.data ?? json;
    const user = data?.user ?? data;
    if (String(user?.urlname || user?.url_name || user?.username || '').toLowerCase() !== owner) {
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

  async function magazines(key) {
    const [json, detail] = await Promise.all([
      note('/api/v1/my/magazines?includes_editable=true&note_key=' + key), articleDetail(key),
    ]);
    const entries = json?.data?.magazines ?? json?.magazines;
    if (!Array.isArray(entries)) throw new Error('編集できるマガジンを読み取れませんでした。');
    const belonging = detail.data.belonging_magazine_keys ?? detail.article.belonging_magazine_keys ??
      detail.json?.belonging_magazine_keys ?? detail.data.belongingMagazineKeys ??
      detail.article.belongingMagazineKeys ?? detail.json?.belongingMagazineKeys;
    const result = [];
    for (const m of entries) {
      if (!m || !magazinePattern.test(m.key) ||
          [m.canEdit, m.can_edit, m.isEditable, m.is_editable].includes(false)) continue;
      const direct = firstBoolean(m.is_added, m.isAdded, m.has_note, m.hasNote, m.included, m.is_included,
        m.isIncluded, m.contains_note, m.containsNote, m.is_note_added, m.isNoteAdded, m.selected);
      const isMember = Array.isArray(belonging) ? belonging.includes(m.key) : undefined;
      // Either endpoint may publish its positive result before the other one.
      const added = direct === true || isMember === true ? true : direct ?? isMember;
      if (typeof added === 'boolean') result.push({ key: m.key, title: String(m.name || m.title || m.key), added });
    }
    return { entries: result, noteId: detail.article.id ?? detail.article.note_id ?? detail.article.noteId };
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

  async function articles(creator, page) {
    // Read the public creator feed without a note session, including for ss_yr's own profile.
    const json = await note('/api/v2/creators/' + creator + '/contents?kind=note&page=' + page, 'GET', undefined, true);
    const data = json?.data ?? json;
    const entries = [data?.contents, data?.notes, data?.items, data?.contents?.contents,
      data?.contents?.notes, data?.contents?.items, data?.note_list, data?.noteList, data?.data, data].find(Array.isArray);
    if (!entries) throw new Error('記事一覧を読み取れませんでした。');
    const found = new Map();
    for (const item of entries) {
      const article = item?.note ?? item?.content ?? item;
      const key = article?.key || article?.note_key || article?.noteKey || article?.slug;
      if (!articlePattern.test(key) || article.isDraft === true || article.is_draft === true ||
          article.isPublic === false || article.is_public === false ||
          /^(draft|private|scheduled|unpublished|deleted)$/i.test(article.status || '')) continue;
      const user = article.user || article.creator || article.note_user;
      const author = String(user?.urlname || user?.url_name || user?.username || '').toLowerCase();
      const urlAuthor = articleAuthorFromUrl(article.noteUrl || article.note_url || article.url, key);
      // Do not infer authorship from the URL used to request this mixed feed.
      if ((!author && !urlAuthor) || (author && author !== creator.toLowerCase()) ||
          (urlAuthor && urlAuthor !== creator.toLowerCase())) continue;
      const date = article.publishAt || article.publish_at || article.publishedAt || article.published_at ||
        article.createdAt || article.created_at;
      const publishedAt = Date.parse(date);
      found.set(key, { key, title: String(article.name || article.title || key),
        ...(Number.isFinite(publishedAt) ? { publishedAt } : {}) });
    }
    const sorted = [...found.values()].sort((a, b) => (b.publishedAt ?? 0) - (a.publishedAt ?? 0));
    const last = data.isLastPage ?? data.is_last_page ?? json?.isLastPage ?? json?.is_last_page;
    return { articles: sorted, hasMore: typeof last === 'boolean' ? !last : entries.length > 0 };
  }

  function checkFollow() {
    if (sessionStorage.getItem(followKey) !== '1') throw new Error('フォロー操作をONにしてください。');
  }

  async function mutate(request, token) {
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
      if (!target) throw new Error('追加状況を確認できる編集可能なマガジンを選んでください。');
      before = target.added;
      if (!before && !/^[1-9]\d*$/.test(String(result.noteId))) throw new Error('記事IDを確認できません。');
      path = '/api/v1/our/magazines/' + magazine + '/notes';
      body = { note_id: result.noteId, note_key: article };
      readback = async () => (await magazines(article)).entries.find(m => m.key === magazine)?.added;
    } else {
      const profile = await relationship(creator);
      before = profile.following;
      if (!before && !/^[1-9]\d*$/.test(profile.id)) throw new Error('フォロー対象のIDを確認できません。');
      path = '/api/v3/users/' + profile.id + '/following';
      readback = async () => (await relationship(creator)).following;
    }

    checkSession(token);
    if (before === true) return { already: true };
    if (before !== false) throw new Error('現在の状態を確認できません。note でご確認ください。');
    await checkNoteAccount();
    checkSession(token);
    if (action === 'follow') checkFollow();
    try {
      // Only this request changes note. After it starts, retry reads only.
      await note(path, 'POST', body);
    } catch (error) {
      throw new Error(error.message + ' 操作結果は note でご確認ください。');
    }
    for (const delay of [0, 350, 900]) {
      if (delay) await new Promise(resolve => setTimeout(resolve, delay));
      checkSession(token);
      try { if (await readback() === true) return { already: false }; } catch { /* allow readback to settle */ }
    }
    throw new Error('送信済みですが反映を確認できませんでした。note でご確認ください。');
  }

  async function handle(request) {
    const { action } = request;
    if (action === 'probe') return { installed: true };
    const token = localToken();
    checkSession(token);
    if (action === 'articles' || action === 'follow') validate(request.creator, creatorPattern);
    if (['magazines', 'like', 'add'].includes(action)) validate(request.article, articlePattern);
    if (action === 'add') validate(request.magazine, magazinePattern);
    if (action === 'follow') {
      checkFollow();
      if (request.creator.toLowerCase() === owner) throw new Error('自分自身はフォローできません。');
    }
    if (action === 'articles' && request.page !== undefined &&
        (!Number.isSafeInteger(request.page) || request.page < 1)) throw new Error('記事のページ番号を確認できません。');

    await checkInsightAccount(token);
    await checkNoteAccount();
    checkSession(token);
    if (action === 'ping') return { owner: true };
    if (action === 'articles' || action === 'magazines') {
      const result = action === 'articles' ? await articles(request.creator, request.page ?? 1) :
        { magazines: (await magazines(request.article)).entries };
      checkSession(token);
      return result;
    }
    // Multiple cards for the same person/article share one in-flight mutation.
    const key = JSON.stringify([token, action, action === 'follow' ? request.creator.toLowerCase() : request.article,
      action === 'add' ? request.magazine : null]);
    if (!pending.has(key)) pending.set(key, mutate(request, token).finally(() => pending.delete(key)));
    return pending.get(key);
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
      window.postMessage({ ...envelope, ok: false, error: error.message || '操作を完了できませんでした。' }, appOrigin);
    }
  });
})();
