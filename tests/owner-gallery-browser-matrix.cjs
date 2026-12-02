// Start a clean INSIGHT browser with no userscript, no note login, and no
// access to note.com. The server fixture is shared across page reloads.
const assert = require('node:assert/strict');
const { build } = require('esbuild');
const { chromium, firefox, webkit, devices } = require('playwright-core');

const base = 'https://mumei-s.github.io/note-insight/';
const article = 'n123456789abc';
const magazine = 'm123456789abc';
const previous = 'm00000000000a';
const images = 'https://assets.st-note.com/fixture/';
const pixel = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGOw2r8OAALeAaheofO/AAAAAElFTkSuQmCC','base64');
const alt = 'fixture_alt';

async function assets() {
  const result = await build({
    stdin: { loader: 'tsx', resolveDir: process.cwd(), contents: `
      import React from 'react'; import {createRoot} from 'react-dom/client';
      import {OwnerNoteActions, OwnerNoteActionProvider} from './src/owner-note-actions';
      import {ACTIVE_ACCOUNT_KEY,INSIGHT_TOKEN_KEY} from './src/insight-account-store';
      localStorage.setItem(ACTIVE_ACCOUNT_KEY,'ss_yr'); localStorage.setItem(INSIGHT_TOKEN_KEY,'fixture');
      createRoot(document.getElementById('root')).render(<OwnerNoteActionProvider token="fixture">
        <OwnerNoteActions creator="ss_yr" creatorName="Owner">Owner</OwnerNoteActions>
        <OwnerNoteActions creator="fixture_alt" creatorName="Alt">Alt</OwnerNoteActions>
      </OwnerNoteActionProvider>);` },
    bundle: true, write: false, outdir: 'fixture', jsx: 'automatic', define: {'process.env.NODE_ENV':'"production"'}
  });
  return {js:result.outputFiles.find(f=>f.path.endsWith('.js')).text,css:result.outputFiles.find(f=>f.path.endsWith('.css')).text};
}

// An already-synced owner's data, deliberately supplied in alternating ownership
// order. The first batch can fail for exactly one destination.
function cloudFixture() {
  const fourth = 'm00000000000c', third = 'm00000000000b';
  const catalog = [
    {key:previous,title:'Already Included',relation:'member',added:true},
    {key:magazine,title:'Owned Second by Name Z',relation:'owner',added:false},
    {key:third,title:'Joined Third',relation:'member',added:false},
    {key:fourth,title:'Owned Next by Name A',relation:'owner',added:false}
  ];
  const writes = [], jobs = new Map(), articleRow = {key:article,title:'Fixture article',author:'ss_yr',excerpt:'Previously saved article excerpt',url:'https://note.com/ss_yr/n/'+article,thumbnail:images+article+'.png'};
  const state = {liked:true,following:true};
  let rejectOne = true;
  const waiting = new Map();
  function read(req) {
    if (req.action==='articles') return {articles:req.creator==='ss_yr'?[articleRow]:[],hasMore:false};
    if (req.action==='catalog' || req.action==='magazines') {
      if (req.action==='magazines') assert.equal(req.article, article);
      const magazines = catalog.map(row=>({...row,owned:row.relation==='owner',editable:true,thumbnail:images+row.key+'.png'}));
      return {magazines,added:magazines.some(row=>row.added)};
    }
    if (req.action==='status') {
      return {states:(req.articles||[]).map(key=>({key,liked:state.liked,added:catalog.some(row=>row.added)})),
        ...(req.creator?{following:state.following}:{})};
    }
    throw Error('Unexpected cloud read '+req.action);
  }
  function write(req) {
    const {action} = req;
    writes.push(req);
    if (action==='magazine-batch') {
      assert.equal(req.article,article);
      const changes=req.changes.map(({magazine:key,added})=>{
        if(key===fourth && rejectOne) { rejectOne=false; return {magazine:key,added,verified:false,error:'保存に失敗しました'}; }
        const row=catalog.find(row=>row.key===key);
        assert.ok(row);
        row.added=added;
        return {magazine:key,added,verified:true};
      });
      return {changes,added:catalog.some(row=>row.added)};
    }
    if (action==='unlike'||action==='like') {
      assert.equal(req.article,article);
      state.liked=action==='like';
      return {verified:true,liked:state.liked};
    }
    if (action==='follow'||action==='unfollow') {
      assert.equal(req.creator,alt);
      assert.equal(req.confirmed,true);
      state.following=action==='follow';
      return {verified:true,following:state.following};
    }
    throw Error('Unexpected cloud write '+action);
  }
  function relay(body) {
    if (body.op==='read') return {ok:true,result:read(body.request),updatedAt:new Date().toISOString()};
    if (body.op==='job') {assert.ok(jobs.has(body.id)); return jobs.get(body.id);}
    assert.equal(body.op,'enqueue');
    assert.match(body.id,/^[a-f0-9-]{36}$/i);
    if (!jobs.has(body.id)) {
      if(body.request.action==='unlike') {
        waiting.set(body.id,body.request);
        jobs.set(body.id,{ok:true,id:body.id,status:'queued'});
      } else {
        const result=write(body.request);
        jobs.set(body.id,{ok:true,id:body.id,status:'done',result});
      }
    }
    return jobs.get(body.id);
  }
  function reconnect() {
    assert.equal(waiting.size,1);
    for (const [id,request] of waiting) jobs.set(id,{ok:true,id,status:'done',result:write(request)});
    waiting.clear();
  }
  return {relay,reconnect,catalog,writes,state,articleRow,fourth,third};
}

async function exercise(browser, name, device, content) {
  const mobile=!!device;
  const context=await browser.newContext(mobile?{hasTouch:true,viewport:device.viewport,userAgent:device.userAgent}:{viewport:{width:1280,height:840}});
  const fixture=cloudFixture(), forbidden=[], failures=[];
  try {
    await context.route('**/*',async route=>{
      const req=route.request(), url=new URL(req.url());
      try {
        if(url.hostname==='note.com'||url.hostname.endsWith('.note.com')) {
          forbidden.push(req.method()+' '+req.url()); return route.abort();
        }
        if(url.href===base) return route.fulfill({contentType:'text/html',body:'<meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="fixture.css"><div id="root"></div><script src="fixture.js"></script>'});
        if(url.href===base+'fixture.js') return route.fulfill({contentType:'text/javascript',body:content.js});
        if(url.href===base+'fixture.css') return route.fulfill({contentType:'text/css',body:content.css});
        if(url.href.startsWith(images)) return route.fulfill({contentType:'image/png',body:pixel});
        const headers={'access-control-allow-origin':'*','access-control-allow-headers':'*','access-control-allow-methods':'OPTIONS,POST'};
        if(req.method()==='OPTIONS') return route.fulfill({status:204,headers});
        assert.equal(url.hostname,'xxhaerjvrgmnadxjqetz.supabase.co');
        const data=req.postDataJSON();
        if(url.pathname.endsWith('/insight-owner-actions')) {
          assert.equal((await req.allHeaders())['x-insight-token'],'fixture');
          return route.fulfill({headers,json:fixture.relay(data)});
        }
        if(url.pathname.endsWith('/insight-member-extras')) return route.fulfill({headers,json:{
          ok:true,hasNext:false,rows:data.creatorKey==='ss_yr'?[fixture.articleRow]:[]
        }});
        if(url.pathname.endsWith('/insight-member-history'))return route.fulfill({headers,json:{ok:true,rows:[]}});
        throw Error('Unexpected network request '+url.href);
      } catch(error) {
        failures.push(String(error));
        await route.fulfill({status:500});
      }
    });
    const page=await context.newPage();
    const errors=[];page.on('pageerror',error=>errors.push(error.message));
    page.setDefaultTimeout(12000);
    await page.goto(base);
    const button=label=>page.getByRole('button',{name:label,exact:true});
    const press=locator=>mobile?locator.tap():locator.click();
    const click=label=>press(button(label));
    const lamp=(label,state)=>button(label).locator('[data-state="'+state+'"]').waitFor();
    const own=()=>click('Ownerの記事と操作');
    const box=name=>page.getByRole('checkbox',{name});
    const rowLamp=(name, state)=>page.locator('label').filter({has:box(name)}).locator('[data-state="'+state+'"]').waitFor();
    const picture=async id=>page.waitForFunction(src=>[...document.images].some(img=>
      img.currentSrc===src && img.complete && img.naturalWidth>0),images+id+'.png');
    const selector=()=>click('マガジン追加済み');
    await own();
    await lamp('スキ済み','on'); await lamp('マガジン追加済み','on'); await picture(article);
    const articleDetails=page.locator('article[data-owner-status-key="'+article+'"] details.insight-owner-article-details');
    await press(articleDetails.locator('summary'));
    assert.equal(await articleDetails.getAttribute('open'),'');
    assert.equal(await articleDetails.getByRole('link').getAttribute('href'),fixture.articleRow.url);
    assert.equal(context.pages().length,1);
    assert.equal(page.url(),base);
    await press(articleDetails.locator('summary'));
    await selector(); await rowLamp(/Already Included/,'on'); await rowLamp(/Owned Second/,'off');
    await rowLamp(/Owned Next/,'off'); await picture(magazine); await picture(previous);
    const order=await page.locator('label').filter({has:page.getByRole('checkbox')}).allInnerTexts();
    assert.deepEqual(order.map(text=>fixture.catalog.find(row=>text.includes(row.title))?.key),[magazine,fixture.fourth,previous,fixture.third]);
    await press(box(/Owned Second/)); await press(box(/Owned Next/));
    assert.deepEqual(fixture.writes,[]);
    await click('2件のマガジンに追加'); await rowLamp(/Owned Second/,'on');
    await rowLamp(/Owned Next/,'off'); assert.ok(await box(/Owned Next/).isChecked());
    assert.equal(await box(/Owned Second/).isChecked(),false);
    assert.ok(await page.getByText('保存に失敗しました',{exact:false}).first().isVisible());
    await click('このマガジンに追加'); await rowLamp(/Owned Next/,'on');
    await page.reload(); await own(); await selector();
    await rowLamp(/Owned Second/,'on'); await rowLamp(/Owned Next/,'on');
    await press(box(/Owned Second/)); await press(box(/Owned Next/));
    await click('2件のマガジンから外す'); await click('外す');
    await rowLamp(/Owned Second/,'off'); await rowLamp(/Owned Next/,'off'); await rowLamp(/Already Included/,'on');
    await selector();
    await click('スキ済み'); await click('スキを取り消す');
    await page.getByText('スキの変更は反映待ちです。',{exact:true}).waitFor();
    assert.equal(fixture.state.liked,true);
    await page.reload(); await own(); await lamp('スキ済み','on');
    assert.ok(await button('スキ済み').isDisabled(),'do not resubmit while waiting for the linked device');
    fixture.reconnect(); await lamp('スキ','off');
    await click('スキ'); await lamp('スキ済み','on');
    await click('閉じる'); await click('Altの記事と操作'); await lamp('フォロー中','on');
    const toggle=page.getByRole('switch',{name:'フォロー操作'});
    assert.equal(await toggle.getAttribute('aria-checked'),'false'); assert.ok(await button('フォロー中').isDisabled());
    await press(toggle); await click('フォロー中'); await click('フォローを解除'); await lamp('フォロー','off'); await click('フォロー');
    assert.ok(await page.getByText('本当にフォローしますか？',{exact:true}).isVisible());
    await click('キャンセル'); assert.equal(fixture.state.following,false);
    await click('フォロー'); await click('フォローする'); await lamp('フォロー中','on');
    await click('閉じる'); await click('Altの記事と操作'); await lamp('フォロー中','on');
    assert.equal(await toggle.getAttribute('aria-checked'),'false');
    assert.deepEqual(fixture.writes.map(req=>req.action),['magazine-batch','magazine-batch','magazine-batch','unlike','like','unfollow','follow']);
    const targets=fixture.writes.slice(0,3).map(req=>req.changes.map(change=>change.magazine).sort());
    assert.deepEqual(targets,[[magazine,fixture.fourth].sort(),[fixture.fourth],[magazine,fixture.fourth].sort()]);
    assert.deepEqual(fixture.catalog.map(row=>row.added),[true,false,false,false]);
    assert.deepEqual(fixture.state,{liked:true,following:true}); assert.deepEqual(errors,[]);
    assert.deepEqual(forbidden,[]); assert.deepEqual(failures,[]); assert.equal(context.pages().length,1);
    console.log(name+' '+(mobile?'touch':'desktop')+': saved owner gallery, ordered covers, batch add/remove, partial retry, fresh page lamps, like and follow restoration, zero note.com requests.');
  } catch(error) {
    console.error('Failed requests:',failures,'forbidden:',forbidden,'writes:',fixture.writes.map(req=>req.action));
    throw error;
  } finally {await context.close();}
}

(async()=>{
  const name=process.argv[2], engine={msedge:chromium,chrome:chromium,firefox,webkit}[name];
  if(!engine)throw Error('Unknown browser '+name);
  const content=await assets();
  const launch={headless:true,...(engine===chromium?
    process.env.OWNER_TEST_CHROMIUM?{executablePath:process.env.OWNER_TEST_CHROMIUM}:{channel:name}:{})};
  for(const profile of [null, name==='webkit'?devices['iPhone 13']:devices['Pixel 7']]){
    const browser=await engine.launch(launch);
    try {await exercise(browser,name,profile,content);} finally {await browser.close();}
  }
})().catch(e=>{console.error(e);process.exitCode=1});
