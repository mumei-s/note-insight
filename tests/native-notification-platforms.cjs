// Validate INSIGHT's installer and return routing. Mobile profiles emulate
// mobile browsers. The separate Tampermonkey probe checks the manager dialog.
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs/promises');
const { chromium, firefox, webkit, devices } = require('playwright-core');

const root = 'https://mumei-s.github.io/note-insight/';
const wrapper = 'note-insight-notification-v3.user.js';
const scriptUrl = root + wrapper;
const files = new Set([wrapper, 'notification-browser-install.html', 'insight-update-return.js', 'insight-browser-guide.js', 'insight-release.json']);
const back = root + '?insightMode=notifications&insightTab=notifications&notificationAccount=tester#dashboard';
const installer = root + 'notification-browser-install.html?notificationAccount=tester&return=' + encodeURIComponent(back);
const pending = 'mumei-insight-update-pending-v1:notification';
const android = devices['Pixel 7'];
const iphone = devices['iPhone 13'];
const ipad = devices['iPad (gen 7)'];
const mobile = (device, userAgent = device.userAgent) => ({ viewport: device.viewport, hasTouch: true, userAgent });
const routes = {
  msedge: [
    ['pc-edge', {}],
    ['android-edge', mobile(android, android.userAgent + ' EdgA/143.0.0.0')],
    ['android-edge', mobile(android, android.userAgent + ' EdgA/143.0.0.0'), 'standalone'],
  ],
  chrome: [
    ['pc-chrome', {}],
    ['android-other', mobile(android)],
    ['android-other', mobile(android, android.userAgent + ' ChatGPT/1.0')],
    ['pc-opera', { userAgent: devices['Desktop Chrome'].userAgent + ' OPR/118.0' }],
  ],
  firefox: [
    ['pc-firefox', {}],
    ['android-firefox', mobile(android, 'Mozilla/5.0 (Android 15; Mobile; rv:143.0) Gecko/143.0 Firefox/143.0')],
  ],
  webkit: [
    ['mac-safari', { userAgent: devices['Desktop Safari'].userAgent }],
    ['ios-safari', mobile(iphone)],
    ['ios-safari', mobile(ipad)],
    ['ios-other', mobile(iphone, iphone.userAgent.replace('Version/', 'CriOS/'))],
    ['ios-other', mobile(iphone, iphone.userAgent.replace('Version/', 'EdgiOS/'))],
  ],
};

// This profile has no extension. One real click must request the canonical
// userscript and leave the installer available to check its running version.
async function checkEdgeClick(page, link, documents) {
  assert.equal(await link.evaluate(anchor => anchor.href), scriptUrl);
  assert.equal(await link.getAttribute('target'), '_blank');
  assert.match(await link.getAttribute('rel'), /\bnoopener\b/);
  assert.equal(await link.getAttribute('download'), null);
  const before = documents.length;
  const context = page.context();
  const [tab] = await Promise.all([context.waitForEvent('page'), link.click()]);
  await tab.waitForURL(scriptUrl, {waitUntil:'domcontentloaded'});
  assert.match(await tab.locator('body').innerText(), /^\s*\/\/ ==UserScript==/);
  assert.deepEqual(documents.slice(before), [scriptUrl]);
  const current = new URL(page.url());
  assert.equal(current.pathname, new URL(installer).pathname);
  assert.equal(current.searchParams.get('return'), back);
  assert.equal(await page.locator('#easyStatus').isVisible(), true);
  assert.doesNotMatch(await page.locator('#easyStatus').innerText(), /最新版.*の起動を確認しました/);
  assert.equal(await page.locator('#verifyResult.ok').count(), 0);
  await tab.close();
}

async function checkProfile(browser, route, options, latest, surface) {
  const context = await browser.newContext(options);
  const supported = !route.endsWith('-other') && surface !== 'standalone';
  const stale = '1.0.0';
  const documents = [];
  let releaseReads = 0;
  const edgeAndroid = route === 'android-edge' && supported;
  let resumeManifest;
  const manifestGate = new Promise(resolve => { resumeManifest = resolve; });
  try {
    // An installed script reports its running version after each document
    // reload, including the installer's automatic resume check.
    await context.addInitScript(() => {
      const report = () => {
        const value = sessionStorage.getItem('fixture-installed-version');
        if (value) document.documentElement.setAttribute('data-mumei-notification-live-version', value);
      };
      if (document.documentElement) report();
      else document.addEventListener('DOMContentLoaded', report, {once:true});
    });
    if (surface === 'standalone') {
      await context.addInitScript(() => {
        const matchMedia = window.matchMedia.bind(window);
        window.matchMedia = query => {
          const result = matchMedia(query);
          if (query.includes('(display-mode: standalone)')) Object.defineProperty(result, 'matches', { value: true });
          return result;
        };
      });
    }
    await context.route('**/*', async request => {
      const url = new URL(request.request().url());
      if (request.request().isNavigationRequest()) documents.push(url.href);
      const asset = url.href.startsWith(root) ? url.pathname.slice('/note-insight/'.length) : null;
      if (asset === '') return request.fulfill({ contentType: 'text/html', body: '<title>INSIGHT</title>' });
      if (!files.has(asset)) return request.abort();
      if (asset === 'insight-release.json') {
        releaseReads++;
        if (edgeAndroid) await manifestGate;
      }
      const contentType = asset.endsWith('.html') ? 'text/html' : asset.endsWith('.json') ? 'application/json' : asset === wrapper ? 'text/plain' : 'text/javascript';
      await request.fulfill({ contentType: contentType + '; charset=utf-8', path: path.join('public', asset) });
    });
    const page = await context.newPage();
    await page.goto(installer);
    await page.waitForFunction(() => Boolean(window.MumeiInsightBrowserGuide?.forTool('notification')));
    const guide = await page.evaluate(() => window.MumeiInsightBrowserGuide.forTool('notification'));
    assert.equal(guide.actualBrowser, route);
    assert.equal(guide.canInstall, supported);

    if (!supported) {
      assert.equal(await page.locator('#easyFirst').isHidden(), true);
      assert.equal(await page.locator('#verifiedUpdateAction').isHidden(), true);
      await page.locator('#expertHelp > summary').click();
      await page.locator('#install').click();
      assert.equal(await page.evaluate(key => sessionStorage.getItem(key), pending), null);
      assert.equal(context.pages().length, 1);
      assert.equal(page.url(), installer);
      assert.match(await page.locator('.ibg-handoff').innerText(), /Edge|Safari|Firefox/);
      assert.deepEqual(documents, [installer]);
      return;
    }

    const expected = scriptUrl;
    assert.equal(await page.locator('#easyInstall').evaluate(link => link.href), expected);
    assert.equal(await page.locator('#easyInstall').getAttribute('download'), null);
    assert.equal(guide.manager, route.endsWith('safari') ? 'userscripts' : 'tampermonkey');
    if (route.endsWith('safari')) assert.match(guide.instruction, /Userscripts/);

    if (edgeAndroid) {
      await checkEdgeClick(page, page.locator('#easyInstall'), documents);
      assert.equal(await page.locator('html').getAttribute('data-mumei-notification-live-version'), null);
    }

    const publish = version => page.evaluate(reported => {
      sessionStorage.setItem('fixture-installed-version', reported);
      document.documentElement.setAttribute('data-mumei-notification-live-version', reported);
      dispatchEvent(new Event('mumei-notification-version-changed'));
    }, version);
    await publish(stale);
    const update = page.locator('#verifiedUpdateAction');
    await update.waitFor({ state: 'visible' });
    if (edgeAndroid) {
      // A stale installation can be updated while its release fetch is still
      // unresolved. Opening the source alone cannot confirm an upgrade.
      await checkEdgeClick(page, update, documents);
      resumeManifest();
      await page.waitForFunction(version =>
        document.getElementById('easyStatus').textContent.includes(version), latest);
    }
    assert.equal(await update.getAttribute('download'), null);
    assert.equal(await update.evaluate(link => link.href), expected);
    assert.doesNotMatch(await page.locator('#easyStart').innerText(), /ZIP/);
    const returnUrl = await page.locator('#back').evaluate(link => link.href);
    assert.equal(returnUrl, back);
    if (guide.manager === 'tampermonkey') {
      const recovery = page.locator('#managerRecovery');
      if (!await recovery.evaluate(details => details.open)) await recovery.locator('summary').click();
      assert.match(await recovery.innerText(), /更新を確認/);
      assert.equal(await recovery.locator('a[href*=".user.js"],a[download],a[href*=".zip"]').count(), 0);
      assert.equal(context.pages().length, 1);
      assert.equal(new URL(page.url()).pathname, new URL(installer).pathname);
    }
    if (edgeAndroid) {
      await checkEdgeClick(page, update, documents);
    } else {
      const [popup] = await Promise.all([context.waitForEvent('page'), update.click()]);
      await popup.waitForURL(expected, { waitUntil: 'domcontentloaded' });
    }
    assert.ok(await page.evaluate(key => Boolean(sessionStorage.getItem(key)), pending));
    assert.equal(new URL(page.url()).pathname, new URL(installer).pathname);
    assert.equal(await page.locator('html').getAttribute('data-mumei-notification-live-version'), stale);
    assert.ok(releaseReads > 0, 'the installer checked the published version');
    assert.doesNotMatch(await page.locator('#easyStatus').innerText(), /最新版.*の起動を確認しました/);
    await publish(latest);
    await page.waitForURL(returnUrl);
    assert.equal(await page.evaluate(key => sessionStorage.getItem(key), pending), null);
  } finally {
    resumeManifest();
    await context.close();
  }
}

async function main() {
  const channel = process.argv[2];
  assert.ok(routes[channel], 'Expected one of ' + Object.keys(routes).join(', '));
  const engine = channel === 'webkit' ? webkit : channel === 'firefox' ? firefox : chromium;
  const options = engine === chromium ? { channel } : {};
  if (process.env.NOTIFICATION_TEST_EXECUTABLE) options.executablePath = process.env.NOTIFICATION_TEST_EXECUTABLE;
  const browser = await engine.launch(options);
  try {
    const { notificationVersion } = JSON.parse(await fs.readFile('public/insight-release.json', 'utf8'));
    for (const [index, [route, profile, surface]] of routes[channel].entries()) {
      await checkProfile(browser, route, profile, notificationVersion, surface);
      console.log(channel, browser.version(), index + 1, route, surface || 'browser', 'passed');
    }
  } finally {
    await browser.close();
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
