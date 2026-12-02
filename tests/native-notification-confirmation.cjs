const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { chromium } = require('playwright-core');

async function waitForConfirmation(browser, host, name, version, actionLabel) {
  const until = Date.now() + 60000;
  while (Date.now() < until) {
    for (const tab of browser.pages()) {
      if (!tab.url().startsWith('chrome-extension://' + host + '/ask.html?')) continue;
      const versionLabel = tab.getByText('v' + version, { exact: true });
      if (!await versionLabel.first().isVisible().catch(() => false)) continue;
      await tab.getByText(name, { exact: true }).first().waitFor({ state: 'visible' });
      const action = tab.getByRole('button', { name: actionLabel, exact: true });
      await action.first().waitFor({ state: 'visible' });
      return { tab, action: action.first() };
    }
    await new Promise(resolve => setTimeout(resolve, 150));
  }
  throw new Error('No native Tampermonkey ' + actionLabel + ' confirmation for v' + version);
}

async function verify() {
  const extension = path.resolve(process.argv[2]);
  const publicDir = path.resolve('public');
  const published = process.argv.includes('--published');
  const publishedBase = 'https://mumei-s.github.io/note-insight/';
  const wrapper = 'note-insight-notification-v3.user.js';
  const productionGuardUrl = 'https://xxhaerjvrgmnadxjqetz.supabase.co/functions/v1/insight-notifications/install/' + wrapper;
  const guardedPath = 'guard/' + wrapper;
  const { notificationInstallResponse } = await import('../supabase/functions/insight-notifications/install.ts');
  const installer = 'notification-browser-install.html';
  const installerHtml = await fs.readFile(path.join(publicDir, installer), 'utf8');
  const popupRecovery = process.argv.includes('--popup');
  if (!popupRecovery) {
    assert.equal(installerHtml.split(productionGuardUrl).length - 1, 1,
      'the installer must configure the production guard URL exactly once');
  }
  const release = JSON.parse(await fs.readFile(path.join(publicDir, 'insight-release.json'), 'utf8'));
  const productionSource = await fs.readFile(path.join(publicDir, wrapper), 'utf8');
  if (published) {
    const revisions = await Promise.all([[installer, installerHtml], [wrapper, productionSource]].map(async ([file, checkedOut]) => {
      const response = await fetch(publishedBase + file, { cache: 'no-store', signal: AbortSignal.timeout(30000) });
      assert.equal(response.status, 200, 'published ' + file + ' must be readable');
      return { file, matches: Buffer.from(await response.arrayBuffer()).equals(Buffer.from(checkedOut)) };
    }));
    const different = revisions.filter(item => !item.matches).map(item => item.file);
    if (different.length) {
      console.log('::notice::Skipped only the published-site check: deployed bytes differ for ' + different.join(', '));
      return;
    }
  }
  const profile = await fs.mkdtemp(path.join(os.tmpdir(), 'insight-native-notice-'));
  const headerValue = key => productionSource.match(new RegExp('^//\\s*@' + key + '\\s+(.+)$', 'm'))[1].trim();
  const name = headerValue('name');
  const previousVersion = '0.0.1';
  // This fixture only supplies the old identity in the throwaway extension store.
  // It performs no actions and matches a reserved, non-routable test domain.
  let fixtureVersion = previousVersion;
  let local;
  let resolveManualCheck;
  const manualChecked = new Promise(resolve => { resolveManualCheck = resolve; });
  const inertSource = () => ['// ==UserScript==', '// @name ' + name, '// @namespace ' + headerValue('namespace'),
    '// @version ' + fixtureVersion, '// @match https://fixture.invalid/*', '// @grant none',
    '// @updateURL ' + local + 'fixture.meta.js', '// @downloadURL ' + local + 'fixture.user.js',
    '// ==/UserScript==', 'void 0;'].join('\n');
  const files = new Set([installer, 'insight-update-return.js', 'insight-browser-guide.js', 'insight-release.json', wrapper]);
  const types = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json' };
  let checkedWrapperFetches = 0;
  let guardedFetches = 0;
  const rawDocumentRequests = [];
  const server = http.createServer(async (req, res) => {
    const name = new URL(req.url, 'http://localhost').pathname.replace(/^\/note-insight\//, '');
    if (name === 'fixture.user.js' || name === 'fixture.meta.js') {
      if (name === 'fixture.meta.js' && fixtureVersion !== previousVersion) resolveManualCheck();
      return res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-store' }).end(inertSource());
    }
    const navigation = req.headers['sec-fetch-mode'] === 'navigate' || req.headers['sec-fetch-dest'] === 'document' ||
      /\btext\/html\b/i.test(req.headers.accept || '');
    if (name === guardedPath) {
      const decision = notificationInstallResponse(new Request(productionGuardUrl, { method: req.method, headers: req.headers }));
      assert.ok(decision, 'the deployed guard must handle this URL');
      const headers = Object.fromEntries(decision.headers);
      if (decision.status === 307) {
        assert.equal(headers.location, 'https://mumei-s.github.io/note-insight/' + wrapper);
        headers.location = local + wrapper;
        if (req.method === 'GET') guardedFetches++;
      } else if (!navigation) {
        console.error('Unclaimed manager fetch', decision.status, req.headers['sec-fetch-dest'], req.headers['sec-fetch-mode'], req.headers.accept);
      }
      return res.writeHead(decision.status, headers).end();
    }
    if (name === wrapper) {
      // The manager can fetch the source, but this fixture never serves a raw
      // userscript as a document. Direct navigation cannot pass as an update.
      if (navigation) {
        rawDocumentRequests.push(req.url);
        return res.writeHead(406).end('Use the installation confirmation.');
      }
      if (req.method === 'GET') checkedWrapperFetches++;
    }
    if (!files.has(name)) return res.writeHead(404).end();
    res.setHeader('Content-Type', types[path.extname(name)] + '; charset=utf-8');
    if (name === installer) return res.end(installerHtml.replace(productionGuardUrl, local + guardedPath));
    res.end(await fs.readFile(path.join(publicDir, name)));
  });
  let browser;
  try {
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    browser = await chromium.launchPersistentContext(profile, {
      channel: 'chromium',
      headless: true,
      locale: 'en-US',
      args: ['--disable-extensions-except=' + extension, '--load-extension=' + extension],
      ignoreDefaultArgs: ['--disable-extensions'],
      userAgent: 'Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36 EdgA/143.0.0.0'
    });
    const worker = browser.serviceWorkers()[0] || await browser.waitForEvent('serviceworker');
    const origin = new URL(worker.url()).host;
    // A brand-new profile may start the extension worker before Chrome registers
    // its normal script detection rules. Test the enabled-manager scenario.
    const rulesReady = await worker.evaluate(async () => {
      const until = Date.now() + 30000;
      while (Date.now() < until) {
        const rules = await chrome.declarativeNetRequest.getSessionRules();
        if (rules.some(rule => rule.action?.redirect?.regexSubstitution?.includes('script_installation.php'))) return true;
        await new Promise(resolve => setTimeout(resolve, 200));
      }
      return false;
    });
    assert.ok(rulesReady, 'Tampermonkey registered its native script detection rules');
    local = 'http://127.0.0.1:' + server.address().port + '/note-insight/';
    const seed = await browser.newPage();
    await seed.goto(local + 'fixture.user.js', { waitUntil: 'commit' }).catch(error => {
      if (!/ERR_ABORTED|navigation.*interrupted/.test(error.message)) throw error;
    });
    const old = await waitForConfirmation(browser, origin, name, previousVersion, 'Install');
    await Promise.all([old.tab.waitForEvent('close', { timeout: 5000 }).catch(() => {}), old.action.click()]);
    if (popupRecovery) {
      const site = await browser.newPage();
      await site.goto(local + 'notification-browser-install.html', { waitUntil: 'domcontentloaded' });
      await site.bringToFront();
      const tabId = await worker.evaluate(async url => {
        const tabs = await chrome.tabs.query({});
        return tabs.find(tab => tab.url === url)?.id;
      }, site.url());
      assert.ok(Number.isInteger(tabId), 'the real INSIGHT tab has a browser tab ID');
      const popup = await browser.newPage();
      const popupEvents = [];
      popup.on('pageerror', error => popupEvents.push(error.message));
      popup.on('console', message => {
        if (message.type() === 'error') popupEvents.push(message.text());
      });
      await popup.goto('chrome-extension://' + origin + '/action.html#' + tabId, { waitUntil: 'domcontentloaded' });
      const dumpManager = async () => {
        const openPages = browser.pages().map(page => page.url());
        const frames = popup.isClosed() ? [] : await Promise.all(popup.frames().map(async frame => ({
          url: frame.url(),
          body: await frame.locator('body').innerText({ timeout: 2000 }).then(value => value.slice(0, 1300)).catch(String),
          controls: await frame.locator('.moremenu_toggle, .moremenu .clickable, [role="button"], button')
            .evaluateAll(nodes => nodes.slice(0, 30).map(node => [node.id, node.textContent.trim().slice(0, 75)]))
            .catch(String)
        })));
        return JSON.stringify({ openPages, frames, popupEvents });
      };
      try {
        // The clickable div itself contains the localized label in Tampermonkey 5.5.1.
        const utilitiesToggle = popup.locator('.moremenu_toggle .clickable').filter({ hasText: /^Utilities$/ });
        await utilitiesToggle.first().waitFor({ state: 'visible', timeout: 15000 });
        await utilitiesToggle.first().click();
        const check = popup.getByText('Check for userscript updates', { exact: true });
        await check.first().waitFor({ state: 'visible', timeout: 10000 });
        fixtureVersion = '0.0.2';
        await check.first().click().catch(error => { if (!popup.isClosed()) throw error; });
        let timer;
        try {
          await Promise.race([manualChecked, new Promise((_, reject) => {
            timer = setTimeout(() => reject(new Error('The manager did not fetch the old fixture’s configured update URL')), 30000);
          })]);
        } finally {
          clearTimeout(timer);
        }
      } catch (error) {
        throw new Error(error.message + '\nTampermonkey 5.5.1 popup diagnostics: ' + await dumpManager(), { cause: error });
      }
      console.log('Tampermonkey Utilities > Check for userscript updates fetched the newer inert fixture.');
      return;
    }
    const page = await browser.newPage();
    await page.addInitScript(version => {
      // The old no-op fixture deliberately does not run on INSIGHT. Publish
      // only its version signal to exercise the ordinary existing-user button.
      if (location.pathname !== '/note-insight/notification-browser-install.html') return;
      const mark = () => {
        document.documentElement.setAttribute('data-mumei-notification-live-version', version);
        document.documentElement.setAttribute('data-mumei-notification-live-manager', 'Tampermonkey');
      };
      if (document.documentElement) mark();
      else document.addEventListener('DOMContentLoaded', mark, { once: true });
    }, previousVersion);
    await page.goto((published ? publishedBase : local) + installer);
    const action = page.locator('#verifiedUpdateAction');
    await action.waitFor({ state: 'visible' });
    assert.equal(await action.getAttribute('download'), null);
    assert.ok([null, '', '_self'].includes(await action.getAttribute('target')), 'the guarded update opens in the same tab');
    const source = new URL(wrapper, page.url()).href;
    const guardUrl = published ? productionGuardUrl : local + guardedPath;
    assert.equal(await action.getAttribute('href'), guardUrl);
    browser.on('request', request => {
      if (request.isNavigationRequest() && request.resourceType() === 'document' &&
          (request.url() === source || request.url() === headerValue('downloadURL'))) {
        rawDocumentRequests.push(request.url());
      }
    });
    browser.on('response', response => {
      if (response.url() === guardUrl && response.request().isNavigationRequest() && response.status() === 200 &&
          /javascript|text\/plain/i.test(response.headers()['content-type'] || '')) rawDocumentRequests.push(guardUrl);
    });
    await action.click();
    // Inspect the real update decision for the existing fixture. Leave the
    // production code uninstalled and discard the entire profile below.
    await waitForConfirmation(browser, origin, name, release.notificationVersion, 'Update');
    assert.deepEqual(rawDocumentRequests, [], 'no tab requested the raw notification source');
    if (!published) {
      assert.ok(guardedFetches > 0, 'the manager fetched the guarded URL');
      assert.ok(checkedWrapperFetches > 0, 'the manager followed the guard redirect to the canonical source');
    }
    console.log('Native Tampermonkey Update confirmation for v' + release.notificationVersion + ' from ' + guardUrl + '; no raw script document opened');
  } finally {
    if (browser) await browser.close();
    server.closeAllConnections();
    server.close();
    await fs.rm(profile, { recursive: true, force: true });
  }
}
verify().catch(error => { console.error(error); process.exitCode = 1; });
