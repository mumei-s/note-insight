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
  const oldScript = ['// ==UserScript==', '// @name ' + name, '// @namespace ' + headerValue('namespace'),
    '// @version ' + previousVersion, '// @match https://fixture.invalid/*', '// @grant none', '// ==/UserScript==', 'void 0;'].join('\n');
  const files = new Set(['notification-browser-install.html', 'insight-update-return.js', 'insight-browser-guide.js', 'insight-release.json', wrapper]);
  const types = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json' };
  const server = http.createServer(async (req, res) => {
    const name = new URL(req.url, 'http://localhost').pathname.replace(/^\/note-insight\//, '');
    if (name === 'fixture.user.js') return res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8' }).end(oldScript);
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
    const local = 'http://127.0.0.1:' + server.address().port + '/note-insight/';
    const seed = await browser.newPage();
    await seed.goto(local + 'fixture.user.js', { waitUntil: 'commit' }).catch(error => {
      if (!/ERR_ABORTED|navigation.*interrupted/.test(error.message)) throw error;
    });
    const old = await waitForConfirmation(browser, origin, name, previousVersion, 'Install');
    await Promise.all([old.tab.waitForEvent('close', { timeout: 5000 }).catch(() => {}), old.action.click()]);
    const page = await browser.newPage();
    await page.addInitScript(() => {
      // The old no-op fixture deliberately does not run on INSIGHT. Publish
      // only its version signal to exercise the ordinary existing-user button.
      const mark = () => document.documentElement.setAttribute('data-mumei-notification-live-version', '1.0.0');
      if (document.documentElement) mark();
      else document.addEventListener('DOMContentLoaded', mark, { once: true });
    });
    await page.goto(local + 'notification-browser-install.html');
    const action = page.locator('#verifiedUpdateAction');
    await action.waitFor({ state: 'visible' });
    assert.equal(await action.getAttribute('download'), null);
    await action.click();
    // Inspect the real update decision for the existing fixture. Leave the
    // production code uninstalled and discard the entire profile below.
    await waitForConfirmation(browser, origin, name, release.notificationVersion, 'Update');
    console.log('Native Tampermonkey confirmation displayed for notification v' + release.notificationVersion);
  } finally {
    if (browser) await browser.close();
    server.closeAllConnections();
    server.close();
    await fs.rm(profile, { recursive: true, force: true });
  }
}
verify().catch(error => { console.error(error); process.exitCode = 1; });
