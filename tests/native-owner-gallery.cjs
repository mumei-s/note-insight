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

// The real worker and a separate, extensionless cloud browser communicate only
// through this disposable queue. Reads never peek at the fake note server.
function ownerRelay(protocol) {
  // Reproduce only the existing empty Realtime hints. Never deliver job IDs
  // or note data through this socket; the worker still authenticates and claims.
  const wake={topic:'insight-owner-'+'a'.repeat(64),apiKey:'sb_publishable_inertfixture'};
  const channel='realtime:'+wake.topic, sockets=new Set();
  const broadcast=event=>{
    for (const socket of sockets) {
      try { socket.send(JSON.stringify({topic:channel,event:'broadcast',payload:{event,payload:{}}})); }
      catch { sockets.delete(socket); }
    }
  };
  async function routeWake(context) {
    await context.routeWebSocket(/wss:\/\/xxhaerjvrgmnadxjqetz\.supabase\.co\/realtime\/v1\/websocket/,socket=>{
      socket.onMessage(message=>{
        const frame=JSON.parse(String(message));
        if(frame.event==='phx_join') {assert.equal(frame.topic,channel);sockets.add(socket);}
        if(frame.event==='phx_join'||frame.event==='heartbeat') socket.send(JSON.stringify({
          topic:frame.topic,event:'phx_reply',ref:frame.ref,payload:{status:'ok',response:{}}
        }));
      });
      socket.onClose(()=>sockets.delete(socket));
    });
  }

  const jobs=new Map(), snapshots=new Map(), observations=new Set();
  const deviceToken='w1_'+'a'.repeat(64);
  const readActions=new Set(['catalog','articles','status','magazines']);
  // Match the real receipt's committed server time and exact observed flags.
  // A mock which returns request time (or a fresh timestamp for stale reads)
  // can incorrectly leave the UI in its pending state.
  function view(job) {
    const result=job.status==='done' && (job.result?.verified===true ||
      job.request.action==='magazine-batch'&&Array.isArray(job.result?.changes)) ?
        {...job.result,observedAt:job.finishedAt}:job.result;
    const timing=job.finishedAt && (!readActions.has(job.request.action)||job.request.action==='magazines') ?
      {acceptedAt:new Date(job.createdAt).toISOString(),firstClaimedAt:new Date(job.firstClaimedAt).toISOString(),
        lastClaimedAt:new Date(job.lastClaimedAt).toISOString(),finishedAt:new Date(job.finishedAt).toISOString()}:undefined;
    return {id:job.id,status:job.status,result,error:job.error,timing};
  }
  function save(request,rawResult,observedAt) {
    const {items,result}=protocol.observation(protocol.request(request),rawResult);
    const time=Date.parse(observedAt)||Date.now();
    for(const [key,value] of Object.entries(items)) {
      if((snapshots.get(key)?.time||0)<=time) snapshots.set(key,{value,time});
    }
    return result;
  }
  function read(req) {
    const value=key=>snapshots.get(key)?.value;
    if(req.action==='articles') return value('articles/'+req.creator+'/'+(req.page||1));
    if(req.action==='catalog') return value('catalog')?{magazines:value('catalog')}:null;
    if(req.action==='magazines') {
      const group=snapshots.get('magazines/'+req.article);
      if(!group) return value('catalog')?{magazines:value('catalog'),catalogOnly:true}:null;
      const magazines=group.value.map(row=>{
        const current=snapshots.get('member/'+req.article+'/'+row.key);
        return current && current.time>=group.time ? {...row,added:current.value,observedAt:current.time} : row;
      });
      return {magazines,added:value('added/'+req.article),observedAt:group.time};
    }
    if(req.action==='status') {
      const following=value('following/'+req.creator);
      const states=(req.articles||[]).map(key=>{
        const liked=snapshots.get('liked/'+key);
        return {key,liked:liked?.value,added:value('added/'+key),...(liked?{observedAt:liked.time,fresh:Date.now()-liked.time<300000}:{})};
      });
      return following!==undefined||states.some(row=>row.liked!==undefined||row.added!==undefined)?{following,states}:null;
    }
    throw Error('Unexpected read '+req.action);
  }
  function updatedAt(req) {
    let keys=[];
    if(req.action==='articles')keys=['articles/'+req.creator+'/'+(req.page||1)];
    if(req.action==='magazines')keys=[snapshots.has('magazines/'+req.article)?'magazines/'+req.article:'catalog'];
    if(req.action==='catalog')keys=['catalog'];
    if(req.action==='status')keys=[...(req.creator?['following/'+req.creator]:[]),...(req.articles||[]).flatMap(key=>
      (req.fields||['liked','added']).map(field=>field+'/'+key))];
    const times=keys.map(k=>snapshots.get(k)?.time).filter(Number.isFinite);
    return times.length?new Date(Math.min(...times)).toISOString():null;
  }
  function handle(body,headers) {
    if(['read','archive','enqueue','job','jobs','pair'].includes(body.op)) {
      assert.equal(headers['x-insight-token'],'inert-fixture');
      if(body.op==='pair') return {ok:true,workerToken:deviceToken};
      if(body.op==='read') return {ok:true,result:read(body.request)||null,updatedAt:updatedAt(body.request)};
      if(body.op==='archive') return {ok:true,result:{articles:[],hasMore:false}};
      if(body.op==='jobs') {
        assert.ok(Array.isArray(body.ids) && body.ids.length>0 && body.ids.length<=40);
        const receipts=body.ids.map(id=>jobs.get(id)).filter(Boolean).map(view);
        if(body.wakeQueued&&receipts.some(j=>j.status==='queued'))broadcast('queued');
        return {ok:true,jobs:receipts,...(receipts.some(j=>['queued','running'].includes(j.status))?{wake}:{})};
      }
      if(body.op==='enqueue' && !jobs.has(body.id)) jobs.set(body.id,{id:body.id,request:body.request,status:'queued',createdAt:Date.now()});
      const job=jobs.get(body.id);assert.ok(job);
      if(job.status==='queued'&&(body.op==='enqueue'||body.wakeQueued))broadcast('queued');
      return {ok:true,...view(job),...(['queued','running'].includes(job.status)?{wake}:{})};
    }
    assert.equal(headers['x-owner-worker'],deviceToken);
    if(body.op==='publish') {save(body.request,body.result,body.observedAt);observations.add(body.request.action);return {ok:true};}
    if(body.op==='claim') {
      const job=[...jobs.values()].find(j=>j.status==='queued' && (!body.writesOnly ||
        ['like','unlike','add','remove','magazine-batch','follow','unfollow'].includes(j.request.action)));
      if(!job)return {ok:true,job:null,wake};
      const reclaimed=!!job.lease;
      job.status='running';job.lease=crypto.randomUUID();job.firstClaimedAt??=Date.now();job.lastClaimedAt=Date.now();
      const queueEmpty=![...jobs.values()].some(j=>j!==job&&['queued','running'].includes(j.status));
      return {ok:true,job:{id:job.id,lease:job.lease,request:job.request,...(reclaimed?{reclaimed:true}:{}),...(queueEmpty?{queueEmpty:true}:{})},wake};
    }
    const job=jobs.get(body.id);
    assert.ok(job);assert.equal(job.lease,body.lease);
    if(body.op==='release'){job.status='queued';broadcast('queued');return {ok:true};}
    if(body.op==='renew')return {ok:true};
    assert.equal(body.op,'finish');
    job.finishedAt=Date.now();
    if(body.error) {job.error=body.error;job.status='failed';}
    else {job.result=save(job.request,body.result,readActions.has(job.request.action)?body.observedAt:new Date(job.finishedAt).toISOString());job.status='done';}
    if(!readActions.has(job.request.action))broadcast('settled');
    return {ok:true};
  }
  return {handle,jobs,observations,read,routeWake};
}

async function verify() {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'insight-native-gallery-'));
  const pub = path.resolve('public');
  const contents = await fs.readFile(path.join(pub, wrapper), 'utf8');
  const dependencies = new Set([...contents.matchAll(/^\/\/\s*@require\s+(\S+)/gm)].map(m => m[1]));
  const protocolBundle=await build({entryPoints:['supabase/functions/insight-owner-actions/protocol.ts'],platform:'node',format:'esm',write:false});
  const protocol=await import('data:text/javascript;base64,'+Buffer.from(protocolBundle.outputFiles[0].contents).toString('base64'));
  const fetched = new Set(), writes = [], relay = ownerRelay(protocol);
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
      <OwnerNoteActions article="${key}" articleTitle="Fixture Article" articleThumbnail="${cover(key)}">article</OwnerNoteActions>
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
    if(url.hostname===pages && url.pathname==='/note-insight/insight-owner-wake-v1.js') return res.writeHead(200,{'content-type':'text/javascript'}).end(await fs.readFile(path.join(pub,'insight-owner-wake-v1.js')));
    if(url.hostname===pages && url.pathname==='/note-insight/'+wrapper) return res.writeHead(200,{'content-type':'text/javascript'}).end(contents);
    if(url.hostname===pages && url.pathname==='/note-insight/bundle.js') return res.writeHead(200,{'content-type':'text/javascript'}).end(asset);
    if(url.hostname===pages && url.pathname==='/note-insight/bundle.css') return res.writeHead(200,{'content-type':'text/css'}).end(styles);
    if(url.hostname===pages && url.pathname==='/note-insight/') return html('<link rel="stylesheet" href="./bundle.css"><div id="root"></div><script src="./bundle.js"></script>');
    if(url.hostname==='www.tampermonkey.net') return html('<title>Local extension installation fixture</title>');
    if(url.hostname===api) {
      if(url.pathname==='/functions/v1/insight-owner-patrol') {
        assert.equal(req.method,'POST');
        assert.equal(req.headers['x-insight-token'],'inert-fixture');
        let data='';for await(const chunk of req)data+=chunk;
        const query=JSON.parse(data);
        if(query.action==='read') {
          assert.deepEqual(query,{action:'read',creator:'ss_yr',key});
          return json({ok:true,key,creator:'ss_yr',state:'readable',truncated:false,
            blocks:[{kind:'text',text:'Owner fixture text'}]});
        }
        assert.deepEqual(query,{action:'list',creator:'ss_yr',page:1,likeCheck:'cloud'});
        const snapshot=relay.read({action:'articles',creator:'ss_yr',page:1});
        assert.ok(snapshot?.articles.some(row=>row.key===key));
        return json({ok:true,page:1,pages:1,hasMore:false,checkedAt:new Date().toISOString(),
          articles:snapshot.articles.map(row=>({...row,likeCount:7}))});
      }
      if(url.pathname.endsWith('/insight-owner-actions')) {
        let data='';for await(const chunk of req)data+=chunk;
        return json(relay.handle(JSON.parse(data),req.headers));
      }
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
        if(url.pathname==='/api/v2/creators/ss_yr/contents') return json({data:{contents:[{key,name:'Owner fixture',user:{urlname:'ss_yr'},note_url:notePage,eyecatch:cover(key)}],isLastPage:true}});
        if(url.pathname==='/api/v2/creators/'+creator+'/contents') return json({data:{contents:[],isLastPage:true}});
        if(url.pathname==='/api/v1/my/magazines') return json({data:{magazines:[{key:mag,name:'Fixture Magazine',user:{urlname:'ss_yr'},cover_image_url:cover(mag)}]}});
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
  let browser, cloudBrowser, page;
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
    await relay.routeWake(browser);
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
    // Reactive receivers no longer prefetch anyone's gallery automatically.
    // Assert the retired crawl is absent, then submit the same bounded,
    // authenticated read requests a controller can explicitly ask for.
    // First-party note is in front while the paired INSIGHT tab is behind.
    assert.equal(relay.jobs.size,0,'no unsolicited queued gallery reads');
    assert.equal(relay.observations.size,0,'no automatic gallery publication');
    assert.deepEqual(writes,[],'a read must not mutate note');
    await firstParty.bringToFront();
    for(const request of [{action:'articles',creator:'ss_yr',page:1},
      {action:'status',articles:[key]},{action:'magazines',article:key}]){
      const id=crypto.randomUUID();
      const reply=relay.handle({op:'enqueue',id,request},{'x-insight-token':'inert-fixture'});
      assert.equal(reply.status,'queued');
      await page.evaluate(id=>document.dispatchEvent(new CustomEvent('insight-owner-job-ready',{detail:JSON.stringify({id})})),id);
    }
    // Preserve the linked device profile; subsequent cloud clicks have no
    // userscript or note network access.
    const until=Date.now()+75000;
    const stored=()=>relay.read({action:'magazines',article:key})?.magazines?.some(m=>m.key===previous && m.added===true)
      && relay.read({action:'status',articles:[key]})?.states[0]?.liked===true
      && relay.read({action:'articles',creator:'ss_yr',page:1})?.articles?.some(a=>a.key===key && a.thumbnail===cover(key));
    while (!stored() && Date.now()<until) await new Promise(done=>setTimeout(done,250));
    assert.ok(stored(),'the foreground note receiver must fulfill only the requested article metadata, membership and like reads');
    const blocked=[];
    cloudBrowser=await chromium.launch({
      ...(process.env.OWNER_TEST_CHROMIUM?{executablePath:process.env.OWNER_TEST_CHROMIUM}:{channel:'chromium'}),
      args:['--no-proxy-server','--host-resolver-rules='+resolver,'--ignore-certificate-errors-spki-list='+fingerprint]
    });
    const cloud=await cloudBrowser.newContext({viewport:{width:430,height:790},hasTouch:true});
    await relay.routeWake(cloud);
    await cloud.route(/^https?:\/\/([^/]+\.)?note\.com(?:\/|$)/i,route=>{blocked.push(route.request().url());return route.abort();});
    page=await cloud.newPage();
    await page.goto(app);
    assert.equal(await page.locator('html').getAttribute('data-insight-owner-bridge'),null);
    page.setDefaultTimeout(45000);
    const button=name=>page.getByRole('button',{name,exact:true});
    const tap=async name=>button(name).tap();
    const hasImage = async url => {
      await page.waitForFunction(src=>[...document.images].some(img=>
        img.currentSrc===src && img.complete && img.naturalWidth>0),url,{timeout:12000});
    };
    const membership = async (name,state) => {
      const row=page.locator(state==='on'?'label[data-added="true"]':'label:not([data-added="true"])').filter({has:page.getByRole('checkbox',{name})});
      await row.waitFor();
      assert.equal(await row.getByText('追加済み',{exact:true}).count(),state==='on'?1:0);
    };
    await tap('Fixture Ownerの記事と操作');
    // The default patrol view and its reader must use the fixture API only.
    await page.locator('.insight-patrol-story').getByText('Owner fixture',{exact:true}).waitFor();
    await hasImage(cover(key));
    await button('スキ済み').locator('[data-state="on"]').waitFor();
    await button('マガジン一覧').locator('[data-state="on"]').waitFor();
    await tap('本文だけ読む');
    await page.getByText('Owner fixture text',{exact:true}).waitFor();
    await tap('本文を閉じる');
    await tap('従来の一覧');
    await page.locator('.insight-owner-article-details summary').getByText('Owner fixture',{exact:true}).waitFor();
    await hasImage(cover(key));
    await button('マガジン一覧').locator('[data-state="on"]').waitFor();
    await button('スキ済み').locator('[data-state="on"]').waitFor();
    await tap('マガジン一覧');
    await membership(/Already Included/,'on'); await membership(/Fixture Magazine/,'off');
    assert.ok(await page.getByRole('checkbox',{name:/Already Included/}).isDisabled(),
      'an existing membership remains visible when this magazine is read-only');
    await hasImage(cover(previous)); await hasImage(cover(mag));
    await page.getByRole('checkbox',{name:/Fixture Magazine/}).check(); await membership(/Fixture Magazine/,'off');
    await tap('マガジン一覧'); assert.deepEqual(writes,[]);
    await tap('スキ済み');await tap('スキを取り消す');await tap('スキ');
    await button('スキ済み').locator('[data-state="on"]').waitFor();
    await tap('マガジン一覧');
    await page.getByRole('checkbox',{name:/Fixture Magazine/}).check();
    await tap('このマガジンに追加');
    await membership(/Fixture Magazine/,'on');
    await page.getByRole('checkbox',{name:/Fixture Magazine/}).check();await tap('このマガジンから外す');await tap('外す');
    await membership(/Fixture Magazine/,'off'); await membership(/Already Included/,'on');
    // The original read-only membership still lights the creator's badge.
    await button('マガジン一覧').locator('[data-state="on"]').waitFor();
    await tap('閉じる');
    // Single-article history actions retain their unbadged magazine control.
    await tap('Fixture Articleの記事と操作');
    await button('マガジン一覧').waitFor();
    assert.equal(await button('マガジン一覧').locator('[data-state]').count(),0);
    await tap('マガジン一覧');
    await membership(/Fixture Magazine/,'off'); await membership(/Already Included/,'on');
    assert.equal(await button('マガジン一覧').locator('[data-state]').count(),0);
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
    assert.deepEqual(blocked,[]);
    assert.ok(relay.observations.size,'the linked device published its fetched data');
    console.log('Verified a separate cloud browser, no note.com requests, all six confirmed note fixture mutations on the linked device, and restoration with '+fetched.size+' actual @require files.');
  } catch(error) {
    console.error('Missing @requires:',[...dependencies].filter(path=>!fetched.has(path)), 'fixture writes:',writes, 'page errors:',browserErrors,'relay:',[...relay.jobs.values()].map(j=>[j.request.action,j.status,j.error]),'published:',[...relay.observations]);
    if(page) console.error(await page.locator('body').innerText({timeout:1500}).catch(()=>''),await page.locator('html').getAttribute('data-mumei-notification-live-version').catch(()=>null));
    throw error;
  } finally {
    if(cloudBrowser)await cloudBrowser.close();
    if(browser)await browser.close();
    server.closeAllConnections();await new Promise(done=>server.close(done));
    await fs.rm(temp,{recursive:true,force:true});
  }
}
verify().catch(error=>{console.error(error);process.exitCode=1});

