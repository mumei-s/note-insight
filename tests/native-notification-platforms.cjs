// Validate INSIGHT's installer and return routing. Mobile profiles emulate
// mobile browsers. The separate Tampermonkey probe checks the manager dialog.
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs/promises');
const { chromium, firefox, webkit, devices } = require('playwright-core');

const root = 'https://mumei-s.github.io/note-insight/';
const wrapper = 'note-insight-notification-v3.user.js';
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

async function checkProfile(browser, route, options, latest) {
  const context = await browser.newContext(options);
  const supported = !route.endsWith('-other');
  const stale = '1.0.0';
  try {
    await context.route('**/*', async request => {
      const url = new URL(request.request().url());
      const asset = url.href.startsWith(root) ? url.pathname.slice('/note-insight/'.length) : null;
      if (asset === '') return request.fulfill({ contentType: 'text/html', body: '<title>INSIGHT</title>' });
      if (!files.has(asset)) return request.abort();
      const contentType = asset.endsWith('.html') ? 'text/html' : asset.endsWith('.json') ? 'application/json' : 'text/javascript';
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
      return;
    }

    assert.equal(await page.locator('#easyInstall').getAttribute('href'), './' + wrapper);
    assert.equal(await page.locator('#easyInstall').getAttribute('download'), null);
    assert.equal(guide.manager, route.endsWith('safari') ? 'userscripts' : 'tampermonkey');
    if (route.endsWith('safari')) assert.match(guide.instruction, /Userscripts/);

    const publish = version => page.evaluate(reported => {
      document.documentElement.setAttribute('data-mumei-notification-live-version', reported);
      dispatchEvent(new Event('mumei-notification-version-changed'));
    }, version);
    await publish(stale);
    const update = page.locator('#verifiedUpdateAction');
    await update.waitFor({ state: 'visible' });
    assert.equal(await update.getAttribute('download'), null);
    assert.equal(await update.evaluate(link => link.href), root + wrapper);
    assert.doesNotMatch(await page.locator('#easyStart').innerText(), /ZIP/);
    const returnUrl = await page.locator('#back').evaluate(link => link.href);
    assert.equal(returnUrl, back);
    const [popup] = await Promise.all([context.waitForEvent('page'), update.click()]);
    await popup.waitForURL(root + wrapper);
    assert.ok(await page.evaluate(key => Boolean(sessionStorage.getItem(key)), pending));
    assert.equal(page.url(), installer);
    assert.equal(await page.locator('html').getAttribute('data-mumei-notification-live-version'), stale);
    await publish(latest);
    await page.waitForURL(returnUrl);
    assert.equal(await page.evaluate(key => sessionStorage.getItem(key), pending), null);
  } finally {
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
    for (const [index, [route, profile]] of routes[channel].entries()) {
      await checkProfile(browser, route, profile, notificationVersion);
      console.log(channel, browser.version(), index + 1, route, 'passed');
    }
  } finally {
    await browser.close();
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
