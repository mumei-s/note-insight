// Exercise the real Tampermonkey package and the production React controls.
// All application, API and @require hosts resolve to our HTTPS fixture. No
// account, browser profile or note write survives this process.
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const https = require('node:https');
const os = require('node:os');
const path = require('node:path');
const { build } = require('esbuild');
const { chromium } = require('playwright-core');

const pages = 'mumei-s.github.io', note = 'note.com';
const api = 'xxhaerjvrgmnadxjqetz.supabase.co', raw = 'raw.githubusercontent.com';
const wrapper = 'note-insight-notification-v3.user.js';
const key = 'n123456789abc', mag = 'm123456789abc', creator = 'fixture_alt';
const previous = 'm00000000000a';
const imageHost = 'assets.st-note.com';
const cover = id => 'https://' + imageHost + '/fixture/' + id + '.png';
const pixel = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGOw2r8OAALeAaheofO/AAAAAElFTkSuQmCC', 'base64');
const app = 'https://' + pages + '/note-insight/';
const notePage = 'https://' + note + '/ss_yr/n/' + key;

async function verify() {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'insight-native-gallery-'));
  const pub = path.resolve('public');
  const contents = await fs.readFile(path.join(pub, wrapper), 'utf8');
  const dependencies = new Set([...contents.matchAll(/^\/\/\s*@require\s+(\S+)/gm)].map(m => m[1]));
  const fetched = new Set(), writes = [];
  const state = { liked: true, added: false, following: true };
  const catalogReads = { direct:0, firstParty:0 };
  const bundle = await build({stdin:{resolveDir:process.cwd(), loader:'tsx', contents:`
    import React from 'react'; import {createRoot} from 'react-dom/client';
    import {OwnerNoteActions,OwnerNoteActionProvider} from './src/owner-note-actions';
    import {ACTIVE_ACCOUNT_KEY,INSIGHT_TOKEN_KEY} from './src/insight-account-store';
    localStorage.setItem(ACTIVE_ACCOUNT_KEY,'ss_yr');localStorage.setItem(INSIGHT_TOKEN_KEY,'inert-fixture');
    createRoot(document.getElementById('root')).render(<OwnerNoteActionProvider token="inert-fixture">
      <OwnerNoteActions creator="ss_yr" creatorName="Fixture Owner">owner</OwnerNoteActions>
      <OwnerNoteActions creator="fixture_alt" creatorName="Fixture Alt">alt</OwnerNoteActions>
    </OwnerNoteActionProvider>);`}, bundle:true,write:false,outdir:temp,jsx:'automatic',define:{'process.env.NODE_ENV':'"production"'}});
  const asset = bundle.outputFiles.find(f => f.path.endsWith('.js')).text;
  const styles = bundle.outputFiles.find(f => f.path.endsWith('.css')).text;
  const cert = path.join(temp,'local.crt'), priv = path.join(temp,'local.key');
  execFileSync('openssl',['req','-x509','-newkey','rsa:2048','-nodes','-days','1','-subj','/CN=localhost','-keyout',priv,'-out',cert],{stdio:'ignore'});
  const crt = await fs.readFile(cert), spki = new crypto.X509Certificate(crt).publicKey.export({format:'der',type:'spki'});
  const fingerprint = crypto.createHash('sha256').update(spki).digest('base64');
  async function respond(req,res) {
    const url = new URL(req.url, 'https://' + req.headers.host);
    const json = (data, status = 200) => res.writeHead(status, {'content-type':'application/json',
      'access-control-allow-origin':'https://' + pages, 'access-control-allow-headers':'*',
      'access-control-allow-methods':'GET,POST,DELETE,OPTIONS'}).end(JSON.stringify(data));
    const html = text => res.writeHead(200,{'content-type':'text/html; charset=utf-8'}).end(text);
    if(req.method === 'OPTIONS') return json({});
    if(url.hostname===imageHost && [key,mag,previous].some(id=>url.href===cover(id)))
      return res.writeHead(200,{'content-type':'image/png'}).end(pixel);
    if (dependencies.has(url.href)) {
      fetched.add(url.href);
      return res.writeHead(200,{'content-type':'text/javascript'}).end(await fs.readFile(path.join(pub,path.basename(url.pathname))));
    }
    if(url.hostname===pages && url.pathname==='/note-insight/'+wrapper) return res.writeHead(200,{'content-type':'text/javascript'}).end(contents);
    if(url.hostname===pages && url.pathname==='/note-insight/bundle.js') return res.writeHead(200,{'content-type':'text/javascript'}).end(asset);
    if(url.hostname===pages && url.pathname==='/note-insight/bundle.css') return res.writeHead(200,{'content-type':'text/css'}).end(styles);
    if(url.hostname===pages && url.pathname==='/note-insight/') return html('<link rel="stylesheet" href="./bundle.css"><div id="root"></div><script src="./bundle.js"></script>');
    if(url.hostname==='www.tampermonkey.net') return html('<title>Local extension installation fixture</title>');
    if(url.hostname===api) {
      if(url.pathname.endsWith('/insight-access')) return json({ok:true,application:{status:'active',noteId:'ss_yr'}},req.headers['x-insight-token']==='inert-fixture'?200:401);
      if(url.pathname.endsWith('/insight-member-extras')) {
        let data='';for await(const chunk of req)data+=chunk;
        const first=JSON.parse(data).creatorKey==='ss_yr';
        return json({ok:true,hasNext:false,rows:first?[{key,url:notePage,title:'Owner fixture',thumbnail:cover(key)}]:[]});
      }
      if(url.pathname.endsWith('/insight-member-history')) return json({ok:true,rows:[]});
    }
    if(url.hostname===note) {
      if(url.pathname==='/ss_yr/n/'+key) return html('<title>Owner fixture</title>');
      if(req.method==='GET'){
        if(url.pathname==='/api/v2/current_user') return json({data:{user:{urlname:'ss_yr'}}});
        if(url.pathname==='/api/v3/notes/lookup') return json({data:[{key,is_liked:state.liked}]});
        if(url.pathname==='/api/v3/notes/'+key) return json({data:{key,id:17,user:{urlname:'ss_yr'},is_liked:state.liked}});
        if(url.pathname==='/api/v3/magazines/add_to_magazines') {
          assert.equal(url.searchParams.get('note_key'),key);
          // Mirror an Edge profile where the extension can read ordinary note
          // data, yet the cross-site catalog connection fails. Only requests
          // made from the signed-in note tab can read the per-article catalog.
          const local = req.headers['sec-fetch-site']==='same-origin' ||
            String(req.headers.referer||'').startsWith('https://'+note+'/');
          if(!local) { catalogReads.direct++; return req.socket.destroy(); }
          catalogReads.firstParty++;
          return json({data:{magazines:[
            {key:previous,name:'Already Included',cover_image_url:cover(previous)},
            {key:mag,name:'Fixture Magazine',cover_image_url:cover(mag)}
          ],added_magazine_keys:state.added?[previous,mag]:[previous],available_magazine_keys:[mag]}});
        }
        if(url.pathname==='/api/v2/creators/'+creator) return json({data:{urlname:creator,id:23,isFollowing:state.following}});
        if(url.pathname==='/api/v2/creators/ss_yr') return json({data:{urlname:'ss_yr',id:17,isFollowing:false}});
      } else if(['DELETE','POST'].includes(req.method) && req.headers['x-xsrf-token']==='fixture-xsrf') {
        const active=req.method==='POST';
        if(url.pathname==='/api/v3/notes/'+key+'/likes')state.liked=active;
        else if(url.pathname==='/api/v3/users/23/following')state.following=active;
        else if(url.pathname==='/api/v3/magazines/'+mag+'/notes'+(active?'':'/'+key))state.added=active;
        else return json({},404);
        writes.push(req.method+' '+url.pathname); return json({data:{}});
      }
    }
    return json({},404);
  }
  const server=https.createServer({cert:crt,key:await fs.readFile(priv)},(req,res)=>respond(req,res).catch(err=>{console.error(err);res.destroy()}));
  let browser, page;
  const browserErrors=[];
  try {
    await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve)});
    const port=server.address().port;
    const hosts=[pages,note,raw,api,imageHost,'www.tampermonkey.net','tampermonkey.net'];
    const resolver=hosts.map(host=>'MAP '+host+':443 127.0.0.1:'+port).concat('EXCLUDE localhost','EXCLUDE 127.0.0.1','MAP * ~NOTFOUND').join(', ');
    const extension=path.resolve(process.argv[2]);
    browser=await chromium.launchPersistentContext(path.join(temp,'profile'),{
      ...(process.env.OWNER_TEST_CHROMIUM ? {executablePath:process.env.OWNER_TEST_CHROMIUM} : {channel:'chromium'}),
      headless:true,ignoreDefaultArgs:['--disable-extensions'],locale:'en-US',
      args:['--disable-extensions-except='+extension,'--load-extension='+extension,'--no-proxy-server',
        '--host-resolver-rules='+resolver,'--ignore-certificate-errors-spki-list='+fingerprint],
      viewport:{width:430,height:790}, hasTouch:true
    });
    const worker=browser.serviceWorkers()[0] || await browser.waitForEvent('serviceworker');
    const manager=new URL(worker.url()).host;
    const settings=await browser.newPage();
    await settings.goto('chrome://extensions/?id='+manager);
    const permission=settings.locator('#allow-user-scripts');
    await permission.waitFor();
    if(!await permission.evaluate(el=>el.checked)) await permission.click();
    await settings.close();
    await worker.evaluate(async()=>{
      for(let i=0;i<100;i++){
        const rules=await chrome.declarativeNetRequest.getSessionRules();
        if(rules.some(r=>r.action?.redirect?.regexSubstitution?.includes('script_installation.php')))return;
        await new Promise(done=>setTimeout(done,150));
      }
      throw Error('Native install rule unavailable');
    });
    const seed=await browser.newPage();
    await seed.goto(app+wrapper,{waitUntil:'commit'}).catch(e=>{if(!/ERR_ABORTED|interrupted/.test(e.message))throw e});
    let ask;
    for(let i=0;i<180&&!ask;i++){
      ask=browser.pages().find(p=>p.url().startsWith('chrome-extension://'+manager+'/ask.html?'));
      if(!ask)await new Promise(done=>setTimeout(done,150));
    }
    assert.ok(ask,'Tampermonkey installation prompt');
    await ask.getByRole('button',{name:'Install',exact:true}).click();
    await browser.addCookies([{name:'XSRF-TOKEN',value:'fixture-xsrf',url:'https://'+note}]);
    browser.on('page',p=>p.on('pageerror',error=>browserErrors.push(error.message)));
    const firstParty=await browser.newPage();await firstParty.goto(notePage);
    page=await browser.newPage();await page.goto(app);
    await page.waitForFunction(()=>document.documentElement.getAttribute('data-insight-owner-bridge')==='notification',null,{timeout:20000});
    assert.deepEqual([...fetched].sort(),[...dependencies].sort(),'every original @require served');
    // Probe each real sandbox transport without performing an action. In
    // isolated worlds MessageEvent.source is not always the page WindowProxy.
    const wires=await page.evaluate(async()=>{
      const prefix='insight-owner-bundled';
      const probe=wire=>new Promise(resolve=>{
        const id=crypto.randomUUID(), request={type:prefix+'-request',id,action:'probe'};
        const target=wire==='window'?window:document, eventType=wire==='window'?'message':prefix+'-response';
        const complete=result=>{target.removeEventListener(eventType,receive);clearTimeout(timer);resolve(result)};
        const receive=e=>{
          const data=wire==='window'?e.data:JSON.parse(e.detail);
          if(data?.type===prefix+'-response'&&data.id===id) complete({wire,ok:data.ok===true,
            source:wire==='document'?'document':e.source===window?'window':e.source===null?'null':'other'});
        };
        const timer=setTimeout(()=>complete({wire,ok:false}),1800);
        target.addEventListener(eventType,receive);
        if(wire==='window')window.postMessage(request,location.origin);
        else document.dispatchEvent(new CustomEvent(request.type,{detail:JSON.stringify(request)}));
      });
      return Promise.all(['window','document'].map(probe));
    });
    console.log('Native owner bridge probes:',JSON.stringify(wires));
    assert.ok(wires.some(result=>result.ok),'the installed owner runtime answered a page probe');
    const button=name=>page.getByRole('button',{name,exact:true});
    const tap=async name=>button(name).tap({timeout:10000});
    const hasImage = async url => {
      await page.waitForFunction(src=>[...document.images].some(img=>
        img.currentSrc===src && img.complete && img.naturalWidth>0),url,{timeout:12000});
    };
    const rowLamp = (name, state) => page.locator('label').filter({has:page.getByRole('radio',{name})})
      .locator('[data-state="'+state+'"]').waitFor();
    await tap('Fixture Ownerの記事と操作');
    await hasImage(cover(key));
    await button('マガジン追加済み').locator('[data-state="on"]').waitFor();
    await button('スキ済み').locator('[data-state="on"]').waitFor();
    await tap('マガジン追加済み');
    await rowLamp(/Already Included/,'on'); await rowLamp(/Fixture Magazine/,'off');
    assert.ok(await page.getByRole('radio',{name:/Already Included/}).isDisabled(),
      'an existing membership remains visible when this magazine is read-only');
    await hasImage(cover(previous)); await hasImage(cover(mag));
    await page.getByRole('radio',{name:/Fixture Magazine/}).check(); await rowLamp(/Fixture Magazine/,'off');
    await tap('マガジン追加済み'); assert.deepEqual(writes,[]);
    await tap('スキ済み');await tap('スキを取り消す');await tap('スキ');
    await button('スキ済み').locator('[data-state="on"]').waitFor();
    await tap('マガジン追加済み');
    await page.getByRole('radio',{name:/Fixture Magazine/}).check();
    await tap('このマガジンに追加');await page.getByRole('radio',{name:/Fixture Magazine/}).waitFor({state:'hidden'});
    await tap('マガジン追加済み');
    await rowLamp(/Fixture Magazine/,'on');
    await page.getByRole('radio',{name:/Fixture Magazine/}).check();await tap('このマガジンから外す');await tap('外す');
    await page.getByRole('radio',{name:/Fixture Magazine/}).waitFor({state:'hidden'});
    await button('マガジン追加済み').locator('[data-state="on"]').waitFor();
    await tap('マガジン追加済み'); await rowLamp(/Fixture Magazine/,'off'); await rowLamp(/Already Included/,'on');
    await tap('閉じる');
    await tap('Fixture Altの記事と操作');const toggle=page.getByRole('switch',{name:'フォロー操作'});
    await button('フォロー中').locator('[data-state="on"]').waitFor();
    assert.equal(await toggle.getAttribute('aria-checked'),'false');await toggle.tap();
    await tap('フォロー中');await tap('フォローを解除');await tap('フォロー');await tap('フォローする');
    await button('フォロー中').waitFor();
    assert.deepEqual(state,{liked:true,added:false,following:true});
    assert.ok(catalogReads.firstParty>0,'the real manager read the article catalog from the signed-in note tab');
    assert.deepEqual(writes,[
      'DELETE /api/v3/notes/'+key+'/likes','POST /api/v3/notes/'+key+'/likes',
      'POST /api/v3/magazines/'+mag+'/notes','DELETE /api/v3/magazines/'+mag+'/notes/'+key,
      'DELETE /api/v3/users/23/following','POST /api/v3/users/23/following'
    ]);
    console.log('Native owner gallery verified all six first-party fixture writes and restored its initial state, with all '+fetched.size+' real @require files.');
  } catch(error) {
    console.error('Missing @requires:',[...dependencies].filter(path=>!fetched.has(path)), 'fixture writes:',writes, 'page errors:',browserErrors);
    if(page) console.error(await page.locator('body').innerText({timeout:1500}).catch(()=>''),await page.locator('html').getAttribute('data-mumei-notification-live-version').catch(()=>null));
    throw error;
  } finally {
    if(browser)await browser.close();
    server.closeAllConnections();await new Promise(done=>server.close(done));
    await fs.rm(temp,{recursive:true,force:true});
  }
}
verify().catch(error=>{console.error(error);process.exitCode=1});
