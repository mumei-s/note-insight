// Mocked device and server. Run with PLAYWRIGHT_MODULE and CHROMIUM_PATH when using a system browser.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createServer } from 'vite';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright-core');
const code = 'a'.repeat(32);
let server, browser, base;
before(async () => {
  server = await createServer({ server:{host:'127.0.0.1',port:0},base:'/' });await server.listen();
  base='http://127.0.0.1:'+server.httpServer.address().port;
  browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium',headless:true,args:['--no-sandbox']});
});
after(async()=>{await browser?.close();await server?.close()});
async function app(t,{wrongOwner=false}={}){
  const context=await browser.newContext(), page=await context.newPage();t.after(()=>context.close());
  const requests=[];
  await context.addInitScript(()=>{
    window.testChanges=[];let enabled=false;
    window.addEventListener('message',event=>{
      const d=event.data;if(event.source!==window||d?.type!=='insight-own-comment-settings')return;
      if(d.action==='enable')enabled=true; if(d.action==='disable')enabled=false;
      window.testChanges.push({action:d.action,code:d.code});
      window.postMessage({type:'insight-own-comment-settings-result',id:d.id,account:d.account,ok:true,enabled,pendingDisable:false,paired:true},location.origin);
    });
  });
  await context.route('**/*',route=>{
    const url=route.request().url();if(url.startsWith(base))return route.continue();
    if(url.includes('/functions/v1/')){const b=route.request().postDataJSON();requests.push(b);
      return route.fulfill({json:{ok:true,noteId:wrongOwner?'other':'self',pairingCode:code,expiresAt:new Date(Date.now()+600000).toISOString()}});}
    return route.abort();
  });
  await page.goto(base+'/tests/fixtures/own-comment-consent.html');const toggle=page.getByRole('switch',{name:'自分のコメント保存'});
  await toggle.filter({hasText:/^OFF$/}).waitFor();
  return{page,toggle,requests};
}
test('one trusted INSIGHT toggle enables and disables on the same page; synthetic clicks cannot grant',async t=>{
  const {page,toggle,requests}=await app(t);const url=page.url();
  await toggle.evaluate(el=>el.click());assert.equal(requests.length,0);
  await toggle.click();await toggle.filter({hasText:/^ON$/}).waitFor();assert.equal(page.url(),url);assert.equal(requests.length,1);
  assert.deepEqual(await page.evaluate(()=>window.testChanges.map(c=>c.action)),['status','enable']);
  assert.equal(await page.evaluate(()=>window.testChanges[1].code),code);
  await toggle.click();await toggle.filter({hasText:/^OFF$/}).waitFor();assert.equal(requests.length,1);
  assert.equal(await page.evaluate(()=>window.testChanges.at(-1).action),'disable');
});
test('wrong member never sends an upgrade code to the tool',async t=>{
  const {page,toggle}=await app(t,{wrongOwner:true});await toggle.click();await page.getByText(/保存の許可を確認できませんでした/).waitFor();
  assert.deepEqual(await page.evaluate(()=>window.testChanges.map(c=>c.action)),['status']);
});
test('note startup renders no panel even with an old handoff URL',async t=>{
  const context=await browser.newContext(),page=await context.newPage();t.after(()=>context.close());
  await context.route('**/*',route=>route.fulfill({contentType:'text/html',body:'<body><main>note</main></body>'}));
  await page.goto('https://note.com/self?mumei_own_comment_scope='+code+'&mumei_account=self');
  await page.evaluate(()=>{window.GM={getValue:async(k,d)=>d};window.__mumeiOutgoingCommentCaptureV1={indexedStore:()=>({})}});
  await page.evaluate(fs.readFileSync(new URL('../public/note-insight-outgoing-comment-reader-v1.js',import.meta.url),'utf8'));
  assert.equal(await page.locator('body').innerHTML(),'<main>note</main>');
});
