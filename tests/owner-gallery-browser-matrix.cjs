// Browser UI coverage with a simulated sandbox transport; the separate native
// manager test covers the real installed notification package.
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

function installTransport({ article, magazine, previous, alt, images }) {
  // Only the read-only probe and the negotiated document wire respond; no
  // cross-browser extension or ambient note account is being simulated.
  const prefix = 'insight-owner-bundled';
  const state = { liked:true, added:false, previous:true, following:true };
  const writes = [];
  window.fixtureState = state;
  window.fixtureWrites = writes;
  function fixture(request) {
    const mutation = ['like','unlike','add','remove','follow','unfollow'].includes(request.action);
    if (mutation) {
      if (['like','unlike','add','remove'].includes(request.action) && request.article !== article) throw Error('Wrong article');
      if (['add','remove'].includes(request.action) && ![magazine,previous].includes(request.magazine)) throw Error('Wrong magazine');
      if (['follow','unfollow'].includes(request.action) && request.creator !== alt) throw Error('Wrong creator');
      writes.push(request.action);
    }
    switch (request.action) {
      case 'probe': return {installed:true, version:'1.4.0'};
      case 'status': return {states:(request.articles || []).map(key=>({key,liked:state.liked,added:state.previous||state.added})),following:state.following};
      case 'magazines': return {magazines:[
        {key:previous,title:'Already Included',thumbnail:images+previous+'.png',added:state.previous},
        {key:magazine,title:'Fixture Magazine',thumbnail:images+magazine+'.png',added:state.added}
      ]};
      case 'like': case 'unlike': state.liked=request.action==='like'; break;
      case 'add': case 'remove': state[request.magazine===magazine?'added':'previous']=request.action==='add'; break;
      case 'follow': case 'unfollow': state.following=request.action==='follow'; break;
      default: throw Error('Unexpected owner request '+request.action);
    }
    return {already:false,verified:true};
  }
  document.addEventListener(prefix+'-request',event=>{
    const request=JSON.parse(event.detail);
    const result=fixture(request);
    queueMicrotask(()=>document.dispatchEvent(new CustomEvent(prefix+'-response',{detail:JSON.stringify({
      type:prefix+'-response',id:request.id,ok:true,result
    })})));
  });
}

async function exercise(browser, name, device, content) {
  const mobile=!!device;
  const context=await browser.newContext(mobile?{hasTouch:true,viewport:device.viewport,userAgent:device.userAgent}:{viewport:{width:1280,height:840}});
  try {
    await context.addInitScript(installTransport,{article,magazine,previous,alt,images});
    await context.route('**/*',async route=>{
      const req=route.request(), url=req.url();
      if(url===base) return route.fulfill({contentType:'text/html',body:'<meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="fixture.css"><div id="root"></div><script src="fixture.js"></script>'});
      if(url===base+'fixture.js') return route.fulfill({contentType:'text/javascript',body:content.js});
      if(url===base+'fixture.css') return route.fulfill({contentType:'text/css',body:content.css});
      if([article,magazine,previous].some(id=>url===images+id+'.png')) return route.fulfill({contentType:'image/png',body:pixel});
      const headers={'access-control-allow-origin':'*','access-control-allow-headers':'*','access-control-allow-methods':'OPTIONS,POST'};
      if(req.method()==='OPTIONS') return route.fulfill({status:204,headers});
      if(url.endsWith('/insight-member-extras')) {
        const own=req.postDataJSON().creatorKey==='ss_yr';
        return route.fulfill({headers,json:{ok:true,hasNext:false,rows:own?[{key:article,url:'https://note.com/ss_yr/n/'+article,title:'Fixture article',thumbnail:images+article+'.png'}]:[]}});
      }
      if(url.endsWith('/insight-member-history'))return route.fulfill({headers,json:{ok:true,rows:[]}});
      return route.abort();
    });
    const page=await context.newPage();
    const errors=[];page.on('pageerror',error=>errors.push(error.message));
    page.setDefaultTimeout(10000);
    await page.goto(base);
    const button=label=>page.getByRole('button',{name:label,exact:true});
    const press=locator=>mobile?locator.tap():locator.click();
    const click=label=>press(button(label));
    const lamp=(label,state)=>button(label).locator('[data-state="'+state+'"]').waitFor();
    const own=()=>click('Ownerの記事と操作');
    const radio=name=>page.getByRole('radio',{name});
    const rowLamp=(name, state)=>page.locator('label').filter({has:radio(name)}).locator('[data-state="'+state+'"]').waitFor();
    const picture=async id=>page.waitForFunction(src=>[...document.images].some(img=>
      img.currentSrc===src && img.complete && img.naturalWidth>0),images+id+'.png');
    const chooser=async()=>{
      await click('マガジン追加済み');
      await rowLamp(/Already Included/,'on'); await rowLamp(/Fixture Magazine/,'off');
    };
    await own();
    await lamp('スキ済み','on'); await lamp('マガジン追加済み','on'); await picture(article);
    await chooser(); await picture(previous); await picture(magazine);
    await press(radio(/Fixture Magazine/)); await rowLamp(/Fixture Magazine/,'off');
    await click('マガジン追加済み'); assert.deepEqual(await page.evaluate(()=>window.fixtureWrites),[]);
    await click('スキ済み'); await click('スキを取り消す'); await lamp('スキ','off');
    await click('スキ'); await lamp('スキ済み','on');
    await chooser(); await press(radio(/Fixture Magazine/)); await click('このマガジンに追加');
    await radio(/Fixture Magazine/).waitFor({state:'hidden'}); await lamp('マガジン追加済み','on');
    await click('閉じる'); await own(); await lamp('スキ済み','on'); await lamp('マガジン追加済み','on');
    await click('マガジン追加済み'); await rowLamp(/Fixture Magazine/,'on'); await press(radio(/Fixture Magazine/));
    await click('このマガジンから外す'); await click('外す'); await radio(/Fixture Magazine/).waitFor({state:'hidden'});
    await chooser(); await press(radio(/Already Included/)); await click('このマガジンから外す'); await click('外す');
    await lamp('マガジン追加','off'); await click('マガジン追加'); await rowLamp(/Already Included/,'off');
    await press(radio(/Already Included/)); await click('このマガジンに追加'); await lamp('マガジン追加済み','on');
    await click('閉じる'); await click('Altの記事と操作'); await lamp('フォロー中','on');
    const toggle=page.getByRole('switch',{name:'フォロー操作'});
    assert.equal(await toggle.getAttribute('aria-checked'),'false'); assert.ok(await button('フォロー中').isDisabled());
    await press(toggle); await click('フォロー中'); await click('フォローを解除'); await lamp('フォロー','off'); await click('フォロー');
    assert.ok(await page.getByText('本当にフォローしますか？',{exact:true}).isVisible());
    await click('キャンセル'); assert.equal(await page.evaluate(()=>window.fixtureState.following),false);
    await click('フォロー'); await click('フォローする'); await lamp('フォロー中','on');
    await click('閉じる'); await click('Altの記事と操作'); await lamp('フォロー中','on');
    assert.equal(await toggle.getAttribute('aria-checked'),'false'); await press(toggle);
    assert.deepEqual(await page.evaluate(()=>window.fixtureWrites),['unlike','like','add','remove','remove','add','unfollow','follow']);
    assert.deepEqual(await page.evaluate(()=>window.fixtureState),{liked:true,added:false,previous:true,following:true});
    assert.deepEqual(errors,[]);
    console.log(name+' '+(mobile?'touch':'desktop')+': verified loaded covers, existing and per-magazine lamps, six target-specific operations and restoration.');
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
