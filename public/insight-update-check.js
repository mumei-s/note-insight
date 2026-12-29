(() => {
  'use strict';

  const BANNER_ID = 'insight-release-banner-v1';
  const STYLE_ID = 'insight-release-banner-style-v1';
  const CONFIRMED_KEY = 'mumei_insight_confirmed_release_v1';
  const HIDDEN_KEY = 'mumei_insight_hidden_release_v1';
  const HIDDEN_NOTICE_KEY = HIDDEN_KEY + ':notification';
  const RESUME_WINDOW_MS = 2000;

  const scriptUrl = document.currentScript?.src || '';
  const baseUrl = scriptUrl
    ? new URL('.', scriptUrl)
    : new URL('/note-insight/', location.origin);
  const manifestUrl = new URL('insight-release.json', baseUrl);

  let checking = false, lastAttempt = -Infinity, automatic;
  let published;

  function fingerprint(release) {
    return [
      String(release?.appVersion || ''),
      String(release?.notificationVersion || ''),
      String(release?.dashboardVersion || '')
    ].join('|');
  }

  function validFingerprint(value) {
    return String(value || '').replace(/\|/g, '').trim().length > 0;
  }

  function cleanUpdateQuery() {
    const url = new URL(location.href);
    let changed = false;
    for (const key of ['insight_updated', '_insight_cb']) {
      if (url.searchParams.has(key)) {
        url.searchParams.delete(key);
        changed = true;
      }
    }
    if (changed) history.replaceState(history.state, '', url.href);
  }

  async function loadRelease() {
    const url = new URL(manifestUrl);
    url.searchParams.set('_', String(Date.now()));
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 12000);
    try {
      const response = await fetch(url.href, {
        cache: 'no-store',
        credentials: 'same-origin',
        headers: { Accept: 'application/json' },
        signal: controller.signal
      });
      if (!response.ok) throw new Error(`release ${response.status}`);
      return await response.json();
    } finally {
      window.clearTimeout(timer);
    }
  }

  function installStyle() {
    if (document.getElementById(STYLE_ID)) return;
    const style = document.createElement('style');
    style.id = STYLE_ID;
    style.textContent = `
      #${BANNER_ID}{position:fixed;z-index:2147483647;top:max(8px,env(safe-area-inset-top));left:50%;transform:translateX(-50%);width:min(620px,calc(100vw - 16px));background:linear-gradient(135deg,#14210b,#0b1219 55%,#101728);color:#f6ffe2;border:1px solid #83a83b;border-radius:14px;padding:10px 11px;box-shadow:0 14px 34px rgba(0,0,0,.42);font-family:system-ui,-apple-system,"Segoe UI",sans-serif}
      #${BANNER_ID} .ir-top{display:flex;align-items:center;gap:8px}
      #${BANNER_ID} .ir-title{font-size:14px;font-weight:950;line-height:1.2}
      #${BANNER_ID} .ir-version{margin-top:5px;color:#d6e6bf;font-size:10px;line-height:1.45;word-break:break-word}
      #${BANNER_ID} .ir-note{margin-top:5px;color:#c8d2dd;font-size:10px;line-height:1.45;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
      #${BANNER_ID} .ir-actions{display:flex;flex-wrap:wrap;gap:6px;margin-top:8px}
      #${BANNER_ID} .ir-actions :is(button,a){box-sizing:border-box;flex:1 1 auto;display:grid;place-items:center;text-align:center;text-decoration:none;min-height:36px;padding:4px 8px;border-radius:9px;border:1px solid #425064;font:900 11px system-ui,-apple-system,sans-serif;touch-action:manipulation}
      #${BANNER_ID} .ir-update{background:#cfff64;color:#172104;border-color:#cfff64}
      #${BANNER_ID} .ir-later{background:#15202c;color:#dbe7f2}
    `;
    document.head?.appendChild(style);
  }

  function noticeHref() {
    const installer = new URL('notification-browser-install.html', baseUrl);
    let account = '';
    try { account = localStorage.getItem('mumei-insight-active-account-v3') || ''; } catch (_) {}
    const returnUrl = new URL(window.MumeiInsightUpdateReturn.capture({account}));
    const active = returnUrl.searchParams.get('notificationAccount') || returnUrl.searchParams.get('account');
    if (active) installer.searchParams.set('notificationAccount', active);
    installer.searchParams.set('return', returnUrl.href);
    return installer.href;
  }

  function render(release, fp, showApp, runningNotice) {
    if (!document.body) return;
    const previous = document.getElementById(BANNER_ID);
    if (!showApp && !runningNotice) {
      previous?.remove();
      return;
    }
    const signature = [fp, showApp, runningNotice].join('|');
    if (previous?.dataset.releaseState === signature) return;
    previous?.remove();
    installStyle();

    const box = document.createElement('aside');
    box.id = BANNER_ID;
    box.dataset.releaseState = signature;
    box.setAttribute('role', 'status');
    box.setAttribute('aria-live', 'polite');

    const top = document.createElement('div');
    top.className = 'ir-top';
    const title = document.createElement('strong');
    title.className = 'ir-title';
    title.textContent = showApp && runningNotice ? '本体と本人通知の更新' : showApp ? '本体更新があります' : '本人通知の更新';
    top.append(title);

    const version = document.createElement('div');
    version.className = 'ir-version';
    version.textContent = runningNotice
      ? (showApp ? 'INSIGHT本体 ' + release.appVersion + ' ／ ' : '') + '本人通知 ' + runningNotice + ' → ' + release.notificationVersion
      : 'INSIGHT本体 ' + release.appVersion;
    box.append(top, version);
    if (showApp && release.note) {
      const note = document.createElement('div');
      note.className = 'ir-note';
      note.textContent = release.note;
      box.append(note);
    }

    const actions = document.createElement('div');
    actions.className = 'ir-actions';
    if (runningNotice) {
      const notice = document.createElement('a');
      notice.className = 'ir-update';
      notice.textContent = '本人通知を更新';
      notice.href = noticeHref();
      // The active section or account can change while this banner is visible.
      notice.addEventListener('click', () => { notice.href = noticeHref(); });
      actions.append(notice);
    }
    if (showApp) {
      const update = document.createElement('button');
      update.type = 'button';
      update.className = runningNotice ? 'ir-later' : 'ir-update';
      update.textContent = '本体を更新';
      update.addEventListener('click', () => {
        const url = new URL(location.href);
        url.searchParams.set('insight_updated', fp);
        url.searchParams.set('_insight_cb', String(Date.now()));
        location.replace(url.href);
      });
      actions.append(update);
    }
    const later = document.createElement('button');
    later.type = 'button';
    later.className = 'ir-later';
    later.textContent = 'あとで';
    later.addEventListener('click', () => {
      try {
        if (showApp) sessionStorage.setItem(HIDDEN_KEY, fp);
        if (runningNotice) sessionStorage.setItem(HIDDEN_NOTICE_KEY, release.notificationVersion);
      } catch (_) {}
      box.remove();
    });
    actions.append(later);
    box.append(actions);
    document.body.prepend(box);
  }

  // A saved login and version badge alone cannot authorize a navigation.
  // Wait for the verified owner shell, avoid edit sessions and use only a
  // same-origin, freshly built entry. Never clear cookies, tokens or caches.
  const upgradeKey='mumei-insight-owner-upgrade-v1';
  let upgrading=false, edited=false, observed=false;
  document.addEventListener('input',()=>{edited=true;},{capture:true,once:true});
  function eligible(target) {
    const root=document.documentElement;
    const helper=window.MumeiInsightUpdateReturn;
    const running=helper?.version(root.getAttribute('data-mumei-insight-live-app-version')) ||
      helper?.version(document.querySelector('.miv5-owner-hero .miv5-creator-brand small')?.textContent?.replace(/^v/,''));
    return target && running && helper.compare(running,target)<0 &&
      document.visibilityState==='visible' && window.navigator.onLine!==false &&
      !edited && !document.querySelector('dialog[open],input:focus,textarea:focus,[contenteditable=true]:focus') &&
      ['#dashboard','#owner-insight'].includes(location.hash) &&
      !helper.live('notification') && root.getAttribute('data-insight-owner-device')!=='1' &&
      localStorage.getItem('mumei-insight-active-account-v3')==='ss_yr' &&
      localStorage.getItem('mumei-insight-explicit-logout:ss_yr')!=='1' &&
      localStorage.getItem('mumei-insight-access-token') &&
      sessionStorage.getItem(upgradeKey)!==target &&
      new URLSearchParams(location.search).get('insightAppVersion')!==target &&
      document.querySelector('.miv5-owner-hero') &&
      document.querySelector('.minf-inbox-check,.miv5-owner-notice-primary');
  }
  async function upgradeOwner(target) {
    if (upgrading || !target) return;
    try {
      if (!eligible(target)) return;
      const helper=window.MumeiInsightUpdateReturn;
      const receipt=localStorage.getItem('mumei-insight-access-token');
      const route=()=>{
        const current=new URL(location.href);
        current.searchParams.delete('insightMode');current.searchParams.delete('insightTab');
        return current.href;
      };
      const before=route();
      const inbox=!!document.querySelector('.minf-inbox-check');
      const mode=history.state?.insightMode;
      if (!inbox && mode && mode!=='normal') return;
      const url=new URL(helper.capture(inbox?{mode:'notifications',tab:'notifications'}:{}));
      if(url.origin!==location.origin)return;
      url.pathname=new URL('index.html',baseUrl).pathname;
      url.searchParams.set('insightAppVersion',target);
      upgrading=true;
      const abort=new AbortController(), timer=window.setTimeout(()=>abort.abort(),12000);
      try {
        const response=await fetch(url.href,{cache:'no-store',redirect:'error',signal:abort.signal});
        if(!response.ok)return;
        const html=await response.text();
        const next=new DOMParser().parseFromString(html,'text/html');
        const entry=next.querySelector('script[type=module][src]')?.getAttribute('src');
        if(next.querySelector('meta[name=insight-build]')?.content!==target ||
           !entry || !/^\/note-insight\/assets\/index-[\w-]+\.js$/.test(entry) ||
           document.querySelector('script[type=module][src]')?.getAttribute('src')===entry)return;
        if(before!==route() || (!inbox && history.state?.insightMode && history.state.insightMode!=='normal') || published?.appVersion!==target || !eligible(target) ||
           receipt!==localStorage.getItem('mumei-insight-access-token') ||
           inbox!==!!document.querySelector('.minf-inbox-check'))return;
        sessionStorage.setItem(upgradeKey,target);
        if(inbox)sessionStorage.setItem(upgradeKey+':inbox',target);
        if(sessionStorage.getItem(upgradeKey)===target)location.replace(url.href);
      } finally { window.clearTimeout(timer); }
    } catch { /* Keep the working page and manual update button. */ }
    finally { upgrading=false; }
  }

  function paint() {
    if (!published) return;
    const fp = fingerprint(published);
    if (!validFingerprint(fp)) return;
    let confirmed = '', hidden = '', hiddenNotice = '';
    try {
      confirmed = localStorage.getItem(CONFIRMED_KEY) || '';
      hidden = sessionStorage.getItem(HIDDEN_KEY) || '';
      hiddenNotice = sessionStorage.getItem(HIDDEN_NOTICE_KEY) || '';
    } catch (_) {}
    if (new URLSearchParams(location.search).get('insight_updated') === fp) {
      confirmed = fp;
      try {
        localStorage.setItem(CONFIRMED_KEY, fp);
        sessionStorage.removeItem(HIDDEN_KEY);
      } catch (_) {}
      cleanUpdateQuery();
    }
    const helper = window.MumeiInsightUpdateReturn;
    // A confirmed click is not evidence that the new bundle actually loaded.
    const actualApp = helper?.version(document.documentElement.getAttribute('data-mumei-insight-live-app-version'));
    const targetApp = helper?.version(published.appVersion);
    const appNeedsUpdate = actualApp && targetApp
      ? helper.compare(actualApp, targetApp) < 0
      : published.appVersion !== confirmed.split('|')[0];
    if (targetApp && (!actualApp || helper.compare(actualApp,targetApp)<0)) {
      void upgradeOwner(targetApp);
      // Identity may arrive after the entry script. Observe mounting only,
      // without polling or triggering another manifest request.
      if (!observed && !document.querySelector('.miv5-owner-hero') &&
          typeof MutationObserver==='function' && location.hash==='#dashboard') {
        observed=true;
        const observer=new MutationObserver(()=>{
          if(!document?.querySelector('.miv5-owner-hero'))return;
          observer.disconnect(); void upgradeOwner(targetApp);
        });
        observer.observe(document.body,{subtree:true,childList:true});
        window.setTimeout(()=>observer.disconnect(),12000);
      }
    }
    const showApp = Boolean(published.appVersion && appNeedsUpdate && published.appVersion !== hidden.split('|')[0]);
    const running = helper?.live('notification');
    const target = helper?.version(published.notificationVersion);
    const stale = running && target && target !== hiddenNotice && helper.compare(running, target) < 0;
    render(published, fp, showApp, stale ? running : '');
  }

  // The banner also runs on pages without the member dashboard. Both callers
  // share the same automatic request, including a slow response on resume.
  function checkRelease() {
    const now = Date.now();
    if (checking || (now >= lastAttempt && now - lastAttempt < RESUME_WINDOW_MS)) return automatic;
    checking = true;
    lastAttempt = now;
    automatic = loadRelease().finally(() => { checking = false; });
    automatic.then(data => { published = data; paint(); }).catch(() => {
      // Keep the last good banner when the manifest is temporarily unavailable.
    });
    return automatic;
  }

  window.MumeiInsightAutoRelease = checkRelease;

  function boot() {
    window.addEventListener('mumei-insight-tool-ready', paint);
    window.addEventListener('mumei-insight-app-ready', paint);
    const refresh = () => {
      if (document.visibilityState === 'visible' && window.navigator?.onLine !== false) void checkRelease();
    };
    refresh();
    document.addEventListener('visibilitychange', refresh);
    for (const event of ['focus', 'pageshow', 'online']) window.addEventListener(event, refresh);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot, { once: true });
  } else {
    boot();
  }
})();
