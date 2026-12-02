const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const http = require('node:http');
const https = require('node:https');
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');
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
  const installer = 'notification-browser-install.html';
  const installerHtml = await fs.readFile(path.join(publicDir, installer), 'utf8');
  const popupRecovery = process.argv.includes('--popup');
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
  const rawDocumentRequests = [];
  const server = http.createServer(async (req, res) => {
    const name = new URL(req.url, 'http://localhost').pathname.replace(/^\/note-insight\//, '');
    if (name === 'fixture.user.js' || name === 'fixture.meta.js') {
      if (name === 'fixture.meta.js' && fixtureVersion !== previousVersion) resolveManualCheck();
      return res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-store' }).end(inertSource());
    }
    const navigation = req.headers['sec-fetch-mode'] === 'navigate' || req.headers['sec-fetch-dest'] === 'document' ||
      /\btext\/html\b/i.test(req.headers.accept || '');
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
    if (name === installer) return res.end(installerHtml);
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
    assert.equal(await action.getAttribute('target'), '_blank', 'the installer remains available for verification');
    const source = new URL(wrapper, page.url()).href;
    assert.equal(await action.evaluate(link=>link.href), source, 'Android Edge should request the canonical wrapper');
    await action.click();
    // Inspect the real update decision for the existing fixture. Leave the
    // production code uninstalled and discard the entire profile below.
    await waitForConfirmation(browser, origin, name, release.notificationVersion, 'Update');
    assert.deepEqual(rawDocumentRequests, [], 'no tab requested the raw notification source');
    if (!published) {
      assert.ok(checkedWrapperFetches > 0, 'the manager fetched the canonical source');
    }
    console.log('Native Tampermonkey Update confirmation for v' + release.notificationVersion + ' from ' + source + '; no raw script document opened');
  } finally {
    if (browser) await browser.close();
    server.closeAllConnections();
    server.close();
    await fs.rm(profile, { recursive: true, force: true });
  }
}
// Install a real prior release under its published identity. Serve both releases and
// their unmodified dependencies on isolated HTTPS origins matched by the real wrapper.
// No INSIGHT credentials or outgoing note calls are involved.
async function upgradeInstalled() {
  const baseline = '498eaed03b14b4a90b186f3a8576ff4ca1578c87';
  const root = '/note-insight/';
  const host = 'mumei-s.github.io', rawHost = 'raw.githubusercontent.com';
  const base = 'https://' + host + root;
  const wrapper = 'note-insight-notification-v3.user.js';
  const publicFile = file => fs.readFile(path.join('public',file));
  const oldFile = file => execFileSync('git',['show',baseline + ':public/' + file]);
  const oldWrapper = oldFile(wrapper).toString(), newWrapper = (await publicFile(wrapper)).toString();
  const version = code => code.match(/^\/\/\s*@version\s+([^\s]+)$/m)[1];
  const name = newWrapper.match(/^\/\/\s*@name\s+(.+)$/m)[1].trim();
  const before = version(oldWrapper), after = version(newWrapper);
  const currentRelease = JSON.parse(await publicFile('insight-release.json'));
  assert.equal(after,currentRelease.notificationVersion);
  assert.notEqual(before,after,'the seeded wrapper must be older');
  const registered = src => new Set([...src.matchAll(/^\/\/\s*@require\s+(\S+)/gm)].map(m=>m[1]));
  const oldDependencies = registered(oldWrapper), latestDependencies = registered(newWrapper);
  let latest = false;
  const profile = await fs.mkdtemp(path.join(os.tmpdir(),'insight-native-upgrade-'));
  const certificate = path.join(profile,'cert.pem'), priv = path.join(profile,'key.pem');
  execFileSync('openssl',['req','-x509','-newkey','rsa:2048','-nodes','-days','1','-subj','/CN=localhost','-keyout',priv,'-out',certificate],{stdio:'ignore'});
  const cert = await fs.readFile(certificate);
  const keyFingerprint = crypto.createHash('sha256').update(new crypto.X509Certificate(cert).publicKey.export({format:'der',type:'spki'})).digest('base64');
  const htmlFiles = new Set(['notification-update.html','notification-browser-install.html','notification-runtime-check.html']);
  const sharedFiles = new Set(['insight-update-return.js','insight-browser-guide.js','insight-release.json']);
  const sourceRequests = [];
  async function serve(req,res) {
    const u = new URL(req.url, 'https://' + req.headers.host);
    function send(type,body,cache='no-store') { res.writeHead(200,{'content-type':type+'; charset=utf-8','cache-control':cache}).end(body); }
    if ((u.hostname===host && u.pathname===root+wrapper) ||
        (u.hostname===rawHost && u.pathname==='/mumei-s/note-insight/main/public/'+wrapper)) {
      sourceRequests.push({latest,origin:u.hostname});
      return send('text/javascript',latest?newWrapper:oldWrapper,'public, max-age=600');
    }
    const dependencies = latest ? latestDependencies : oldDependencies;
    if (dependencies.has(u.href)) {
      const file = path.basename(u.pathname);
      return send('text/javascript',latest ? await publicFile(file) : oldFile(file));
    }
    if (u.hostname===host && u.pathname.startsWith(root)) {
      const file=u.pathname.slice(root.length);
      if (!file) return send('text/html','<!doctype html><title>Returned to INSIGHT</title><main>通知履歴</main>');
      if (htmlFiles.has(file)) return send('text/html',await publicFile(file));
      if (sharedFiles.has(file)) return send(file.endsWith('.json')?'application/json':'text/javascript',await publicFile(file));
    }
    if (u.hostname==='www.tampermonkey.net' || u.hostname==='tampermonkey.net') return send('text/html','<title>Local extension fixture</title>');
    res.writeHead(404).end();
  }
  const server=https.createServer({cert,key:await fs.readFile(priv)},(req,res)=>serve(req,res).catch(e=>{console.error(e);res.destroy();}));
  let browser,setup;
  try {
    await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve)});
    const dest='127.0.0.1:'+server.address().port;
    const hosts=[host,rawHost,'tampermonkey.net','www.tampermonkey.net'];
    const resolver=hosts.map(h=>'MAP '+h+':443 '+dest).concat('EXCLUDE localhost','EXCLUDE 127.0.0.1','MAP * ~NOTFOUND').join(', ');
    const extension=path.resolve(process.argv[2]);
    browser=await chromium.launchPersistentContext(path.join(profile,'browser'),{
      ...(process.env.OWNER_TEST_CHROMIUM?{executablePath:process.env.OWNER_TEST_CHROMIUM}:{channel:'chromium'}),
      headless:true,locale:'en-US',viewport:{width:390,height:780},hasTouch:true,
      ignoreDefaultArgs:['--disable-extensions'],
      args:['--disable-extensions-except='+extension,'--load-extension='+extension,'--no-proxy-server',
        '--host-resolver-rules='+resolver,'--ignore-certificate-errors-spki-list='+keyFingerprint],
      userAgent:'Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36 EdgA/143.0.0.0'
    });
    const worker=browser.serviceWorkers()[0] || await browser.waitForEvent('serviceworker');
    const manager=new URL(worker.url()).host;
    const permissionPage=await browser.newPage();
    await permissionPage.goto('chrome://extensions/?id='+manager);
    const permission=permissionPage.locator('#allow-user-scripts');
    await permission.waitFor();
    if (!await permission.evaluate(el=>el.checked)) await permission.click();
    await permissionPage.close();
    await worker.evaluate(async()=>{
      for(let attempt=0;attempt<100;attempt++){
        const rules=await chrome.declarativeNetRequest.getSessionRules();
        if(rules.some(rule=>rule.action?.redirect?.regexSubstitution?.includes('script_installation.php')))return;
        await new Promise(resolve=>setTimeout(resolve,150));
      }
      throw Error('Tampermonkey did not enable native script detection');
    });
    const seed=await browser.newPage();
    await seed.goto(base+wrapper,{waitUntil:'commit'}).catch(e=>{if(!/ERR_ABORTED|interrupted/.test(e.message))throw e});
    const prior=await waitForConfirmation(browser,manager,name,before,'Install');
    const oldClosed=prior.tab.waitForEvent('close',{timeout:10000});
    await prior.action.click();
    await oldClosed;
    const marker='data-mumei-notification-live-version';
    const installed=await browser.newPage();
    await installed.goto(base);
    await installed.locator('html['+marker+'="'+before+'"]').waitFor({state:'attached',timeout:20000});
    await installed.close();
    latest=true;
    const back=new URL(base+'?insightMode=notifications&insightTab=notifications&notificationAccount=fixture_return#dashboard');
    const start=new URL('notification-update.html',base);
    start.searchParams.set('return',back.href);
    start.searchParams.set('notificationAccount','fixture_return');
    setup=await browser.newPage();
    await setup.goto(start.href);
    await setup.locator('html['+marker+'="'+before+'"]').waitFor({state:'attached'});
    const update=setup.locator('#verifiedUpdateAction');
    await update.waitFor();
    assert.equal(await update.evaluate(a=>a.href), base+wrapper);
    await update.tap();
    const prompt=await waitForConfirmation(browser,manager,name,after,'Update');
    assert.equal(new URL(setup.url()).pathname,root+'notification-browser-install.html','the setup tab must survive native confirmation');
    const updated=prompt.tab.waitForEvent('close',{timeout:10000});
    await prompt.action.click();
    await updated;
    await setup.bringToFront();
    // A fresh, inactive top-level document proves the native update committed.
    // Keeping it in the background avoids generating a focus event that could
    // accidentally make a stuck original installer return to its history.
    const witnessUrl=base+'?upgrade-runtime-witness=1';
    const witnessPage=browser.waitForEvent('page',{timeout:10000});
    await worker.evaluate(url=>chrome.tabs.create({url,active:false}),witnessUrl);
    const witness=await witnessPage;
    await witness.waitForURL(witnessUrl);
    await witness.locator('html['+marker+'="'+after+'"]').waitFor({state:'attached',timeout:20000});
    console.log('Native install committed: fresh background document ran '+after);
    await setup.waitForURL(back.href,{timeout:40000});
    await setup.locator('html['+marker+'="'+after+'"]').waitFor({state:'attached',timeout:15000});
    assert.equal(await setup.evaluate(()=>sessionStorage.getItem('mumei-insight-update-pending-v1:notification')),null);
    assert.ok(sourceRequests.some(r=>r.latest&&r.origin===host),'manager fetched the current Pages wrapper on update');
    console.log('Android Edge user agent, real Tampermonkey: installed and ran '+before+', accepted one update to '+after+', returned to the original notification history and observed the new runtime.');
  } catch(error) {
    if(browser) {
      // Only synthetic fixture destinations/versions are logged; no real account
      // or note traffic is reachable in this browser context.
      const windows=await Promise.all(browser.pages().map(async page=>{
        const url=page.url();
        if(!url.startsWith(base)) return {url:url.split('?')[0]};
        const data=await page.evaluate(()=>{
          const p=JSON.parse(sessionStorage.getItem('mumei-insight-update-pending-v1:notification')||'null');
          return {version:document.documentElement.getAttribute('data-mumei-notification-live-version'),
            focus:document.hasFocus(),visibility:document.visibilityState,
            frames:[...document.querySelectorAll('iframe')].map(frame=>({src:frame.getAttribute('src'),
              version:frame.contentDocument?.documentElement?.getAttribute('data-mumei-notification-live-version')})),
            pending:p&&{target:p.targetVersion,away:p.away,awayCycle:p.awayCycle,lastReloadCycle:p.lastReloadCycle},
            status:document.querySelector('#easyStatus')?.textContent};
        }).catch(e=>String(e));
        return {url,...data};
      }));
      console.error('Native installed-update diagnostics:',JSON.stringify({windows,sourceRequests}));
    }
    throw error;
  } finally {
    if(browser)await browser.close();
    server.closeAllConnections();await new Promise(done=>server.close(done));
    await fs.rm(profile,{recursive:true,force:true});
  }
}
(process.argv.includes('--upgrade') ? upgradeInstalled() : verify()).catch(error=>{console.error(error);process.exitCode=1;});
