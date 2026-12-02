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
  const profile = await fs.mkdtemp(path.join(os.tmpdir(), 'insight-native-notice-'));
  const publicDir = path.resolve('public');
  const wrapper = 'note-insight-notification-v3.user.js';
  const release = JSON.parse(await fs.readFile(path.join(publicDir, 'insight-release.json'), 'utf8'));
  const productionSource = await fs.readFile(path.join(publicDir, wrapper), 'utf8');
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
  const files = new Set(['notification-browser-install.html', 'insight-update-return.js', 'insight-browser-guide.js', 'insight-release.json', wrapper]);
  const types = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json' };
  let checkedWrapperFetches = 0;
  const rawDocumentRequests = [];
  const server = http.createServer(async (req, res) => {
    const name = new URL(req.url, 'http://localhost').pathname.replace(/^\/note-insight\//, '');
    if (name === 'fixture.user.js' || name === 'fixture.meta.js') {
      if (name === 'fixture.meta.js' && fixtureVersion !== previousVersion) resolveManualCheck();
      return res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-store' }).end(inertSource());
    }
    if (name === wrapper) {
      // The manager can fetch the source, but this fixture never serves a raw
      // userscript as a document. Direct navigation cannot pass as an update.
      if (req.headers['sec-fetch-dest'] === 'document') {
        rawDocumentRequests.push(req.url);
        return res.writeHead(406).end('Use the installation confirmation.');
      }
      checkedWrapperFetches++;
    }
    if (!files.has(name)) return res.writeHead(404).end();
    res.setHeader('Content-Type', types[path.extname(name)] + '; charset=utf-8');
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
    if (process.argv.includes('--dashboard')) {
      const dashboard = await browser.newPage();
      await dashboard.goto('chrome-extension://' + origin + '/options.html');
      await dashboard.getByText(name, { exact: true }).first().waitFor({ state: 'visible' });
      await dashboard.getByText(name, { exact: true }).first().click();
      await dashboard.locator('[id$="_script_setting_h"]:visible').first().click();
      fixtureVersion = '0.0.2';
      const check = dashboard.getByRole('button', { name: 'Check for userscript updates', exact: true });
      await check.click();
      let timer;
      try {
        await Promise.race([manualChecked, new Promise((_, reject) => {
          timer = setTimeout(() => reject(new Error('Manager did not fetch the configured update URL after the settings button was pressed')), 30000);
        })]);
      } finally {
        clearTimeout(timer);
      }
      console.log('The existing userscript Settings update button fetched the newer inert fixture directly.');
      return;
    }
    const page = await browser.newPage();
    await page.addInitScript(version => {
      // The old no-op fixture deliberately does not run on INSIGHT. Publish
      // only its version signal to exercise the ordinary existing-user button.
      const mark = () => {
        document.documentElement.setAttribute('data-mumei-notification-live-version', version);
        document.documentElement.setAttribute('data-mumei-notification-live-manager', 'Tampermonkey');
      };
      if (document.documentElement) mark();
      else document.addEventListener('DOMContentLoaded', mark, { once: true });
    }, previousVersion);
    await page.goto(local + 'notification-browser-install.html');
    const action = page.locator('#verifiedUpdateAction');
    await action.waitFor({ state: 'visible' });
    assert.equal(await action.getAttribute('download'), null);
    const source = new URL(wrapper, page.url()).href;
    assert.equal(await action.getAttribute('href'), 'https://www.tampermonkey.net/script_installation.php#url=' + source);
    browser.on('request', request => {
      if (request.isNavigationRequest() && request.resourceType() === 'document' && request.url() === source) {
        rawDocumentRequests.push(request.url());
      }
    });
    await action.click();
    // Inspect the real update decision for the existing fixture. Leave the
    // production code uninstalled and discard the entire profile below.
    await waitForConfirmation(browser, origin, name, release.notificationVersion, 'Update');
    assert.deepEqual(rawDocumentRequests, [], 'no tab requested the raw notification source');
    assert.ok(checkedWrapperFetches > 0, 'the manager fetched the notification source');
    console.log('Native Tampermonkey Update confirmation for v' + release.notificationVersion + '; no raw script document opened');
  } finally {
    if (browser) await browser.close();
    server.closeAllConnections();
    server.close();
    await fs.rm(profile, { recursive: true, force: true });
  }
}
verify().catch(error => { console.error(error); process.exitCode = 1; });
