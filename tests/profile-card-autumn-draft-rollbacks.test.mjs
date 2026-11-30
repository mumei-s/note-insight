import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {dependencies,runtime} from './fixtures/profile-card-quality-runtime.mjs';

const moduleCode=readFileSync(process.env.AUTUMN_QA_SCRIPT || new URL('../public/note-profile-card-likes300-fix-v220.user.js',import.meta.url),'utf8');
const skip=dependencies ? false : 'Set PM_MODEL_TEST_MODULE, PM_STATE_TEST_MODULE and CANVAS_TEST_MODULE to enable the native editor fixture';
const plain=value=>JSON.parse(JSON.stringify(value));

async function readLedger(r){
 const store=r.page.__MUMEI_CREATE_CONTEST_STORE__();
 await store.hydrate();
 return store.read();
}

async function staleDraft({prefix=0,modern=false,full=false}={}){
 const r=await runtime({moduleCode,render:false});
 const official=plain(r.core.patch('orderAutumnEntries(CONTEST_ROWS)'));
 const rows=full?official:official.slice(0,3);
 const nodes=r.schema.nodes;
 const manualCard=row=>nodes.embed.create({embeddedContentKey:'embmanual'+row.index,src:row.url,htmlForEmbed:'<div class="note-embed"></div>'});
 const manualImage=nodes.image.create({id:'manual-illustration',src:'https://assets.st-note.com/production/manual-illustration.png',link:rows[0].url},r.schema.text('以前からある挿絵'));
 const original=[r.para('#スキ動画コンテスト'),r.para('$$ \\text{コンテスト応募作品} $$'),nodes.horizontal_rule.create(),
  manualImage,...rows.map(manualCard),r.para('')];
 const items=rows.map(row=>({index:row.index,contestNumber:row.contestNumber,creator:row.creator,url:row.url,
  id:'prior-'+row.index,src:'https://assets.st-note.com/production/prior-'+row.index+'.png',...(modern?{layoutVersion:2}:{})}));
 const saved=[];
 for(const row of rows.slice(0,prefix)){
  const item=items[row.index-1],image=nodes.image.create({id:item.id,src:item.src,link:row.url},modern?r.schema.text(row.officialLabel):null);
  if(!modern)saved.push(r.para('No.'+row.contestNumber),r.para(row.creator));
  saved.push(image,nodes.horizontal_rule.create());
 }
 r.view.dispatch(r.view.state.tr.replaceWith(0,r.view.state.doc.content.size,[...original,...saved]));
 const store=r.page.__MUMEI_CREATE_CONTEST_STORE__();
 store.write({schema:1,createdAt:44,articleKey:'naaaaaaaaaaaa',priorRunAt:null,active:true,rows,items,pending:null,complete:true,saved:true});
 await store.flush();
 return {r,rows,original:original.map(node=>plain(node.toJSON()))};
}

async function reopen(r){
 // Place the caret inside the draft's blank editable paragraph before a reload.
 r.core.patch(`{let at=1;view.state.doc.forEach((node,pos)=>{if(node.type===view.state.schema.nodes.paragraph&&!node.content.size)at=pos+1});view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc,at)))}`);
 const next=await r.reload();r.close();return next;
}

async function paste(r,rows){
 // The native editor and card conversion are real fixtures. The only external
 // inputs here are the official roster and local PNG bytes in place of network reads.
 r.state.rollbackRoster=rows;
 r.c.fixturePng=Buffer.alloc(24);r.c.fixturePng.writeUInt32BE(860,16);r.c.fixturePng.writeUInt32BE(450,20);
 return r.core.patch(`readAutumnContestRows=async()=>state.rollbackRoster;makeContestFile=async row=>new page.File([{bytes:fixturePng}],'autumn-'+row.index+'.png',{type:'image/png'});runContestImages()`);
}

function verifyImages(r,rows,original){
 const actual=r.doc().content;
 assert.deepEqual(actual.slice(0,original.length),original,'old note, formula, dividers, manual cards and trailing paragraph must survive');
 const appended=actual.slice(original.length);
 assert.equal(appended.length,rows.length*2,r.state.statuses.at(-1)?.text);
 for(const [i,row] of rows.entries()){
  const image=appended[2*i];
  assert.equal(image.type,'image');assert.equal(image.attrs.link,row.url);
  assert.equal(image.content.map(text=>text.text).join(''),r.core.patch(`contestDisplayName(state.rollbackRoster[${i}])`));
  assert.equal(appended[2*i+1].type,'horizontal_rule');
 }
 assert.equal(new Set(appended.filter(node=>node.type==='image').map(node=>node.attrs.id)).size,rows.length);
}

for(const [name,prefix,modern] of [
 ['missing first legacy image in the reloaded original draft',0,false],
 ['saved prefix of legacy rows followed by missing receipts',1,false],
 ['saved prefix of captioned rows followed by missing receipts',2,true],
 ['completely rolled-back captioned rows',0,true],
])test(name,{skip},async()=>{
 let {r,rows,original}=await staleDraft({prefix,modern});
 try{
  await paste(r,rows);verifyImages(r,rows,original);
  const ledger=await readLedger(r);
  assert.equal(ledger.complete,true);assert.equal(ledger.saved,true);assert.equal(ledger.items.length,rows.length);
  assert.equal(r.state.images.length,rows.length-(modern?prefix:0),'only missing or outdated artwork gets uploaded');
  const savedDoc=r.doc(),lastUploads=r.state.images.length;
  r=await reopen(r);
  await paste(r,rows);
  assert.deepEqual(r.doc(),savedDoc);assert.equal(r.state.images.length,lastUploads);
 }finally{r.close()}
});

test('full official roster after rollback adds 133 native cards once and removes only those cards',{skip},async()=>{
 let {r,rows,original}=await staleDraft({full:true,prefix:0});
 try{
  const savedCounts=[];
  const nativeSave=r.page.noteEditor.registerNoteDraft;
  r.page.noteEditor.registerNoteDraft=(...args)=>{
   const images=r.doc().content.filter(node=>node.type==='image'&&node.attrs.id!=='manual-illustration');
   assert.equal(images.length,r.state.images.length,'every submitted image must already be captioned and linked at save time');
   assert.ok(images.every(node=>node.attrs.link&&node.content?.length));
   savedCounts.push(images.length);return nativeSave(...args);
  };
  await paste(r,rows);verifyImages(r,rows,original);
  assert.deepEqual(savedCounts,[1,24,48,72,96,120,134]);
  const savedImages=r.doc(),eligible=rows.filter(row=>!(row.contestNumber===6&&row.key==='nb3f450df6d68'));
  assert.equal(eligible.length,133);
  await r.core.createCardsAtTap();
  assert.deepEqual(plain(r.state.nativeCardRequests),eligible.map(row=>row.url),r.state.statuses.at(-1)?.text);
  const withCards=r.doc();
  r=await reopen(r);
  assert.equal(r.state.saves,0);
  await paste(r,rows);assert.deepEqual(r.doc(),withCards);assert.equal(r.state.saves,0);
  await r.core.createCardsAtTap();assert.equal(r.state.nativeCardRequests.length,133);
  assert.deepEqual(r.doc(),withCards);
  await r.core.deleteNotificationCards({confirm:false});assert.deepEqual(r.doc(),savedImages);
 }finally{r.close()}
});

test('previously confirmed native notification cards survive an independent image rollback',{skip},async()=>{
 let {r,rows}=await staleDraft({prefix:3,modern:true});
 try{
  await r.core.createCardsAtTap();
  assert.equal(r.state.nativeCardRequests.length,3,r.state.statuses.at(-1)?.text);
  const cardsBefore=plain((await readLedger(r)).contestCards);
  // The server kept all native embeds but restored the image section to its
  // earlier version. Rebuild that independent draft state before reopening.
  const priorDoc=r.doc();
  const live=priorDoc.content.filter((node,i,blocks)=>!(node.type==='image'&&node.attrs.id.startsWith('prior-'))&&
   !(node.type==='horizontal_rule'&&blocks[i-1]?.type==='image'&&blocks[i-1].attrs.id.startsWith('prior-')));
  const serverDoc=r.schema.nodeFromJSON({...priorDoc,content:live});
  r.view.dispatch(r.view.state.tr.replaceWith(0,r.view.state.doc.content.size,serverDoc.content));
  r=await reopen(r);
  await paste(r,rows);verifyImages(r,rows,live);
  assert.deepEqual(plain((await readLedger(r)).contestCards),cardsBefore);
  await r.core.createCardsAtTap();assert.equal(r.state.nativeCardRequests.length,3);
  await r.core.deleteNotificationCards({confirm:false});
  const remaining=r.doc().content.filter(node=>node.type==='embed');
  assert.equal(remaining.length,3);assert.ok(remaining.every(node=>node.attrs.embeddedContentKey.startsWith('embmanual')));
 }finally{r.close()}
});

test('② restores a missing confirmed card and interrupted dispatched card around an intact native card',{skip},async()=>{
 let {r,rows}=await staleDraft({prefix:3,modern:true});
 try{
  const original=r.doc();
  await r.core.createCardsAtTap();
  const run=await readLedger(r),cards=run.contestCards,[first,middle,last]=cards.cardKeys;
  assert.equal(r.state.nativeCardRequests.length,3);
  const doc=r.doc(),removed=new Set([first.key,last.key]);
  doc.content=doc.content.filter(node=>!removed.has(node.attrs?.embeddedContentKey));
  r.view.dispatch(r.view.state.tr.replaceWith(0,r.view.state.doc.content.size,r.schema.nodeFromJSON(doc).content));
  // Two independently observed save boundaries. The first card had already been
  // recorded. The last native conversion had returned its key but still awaited commit.
  const store=r.page.__MUMEI_CREATE_CONTEST_STORE__();await store.hydrate();
  store.write({...run,contestCardProgress:true,contestCards:{...cards,stage:'cards_building',cardKeys:[first,middle],
   pendingCard:{url:last.url,receiptKey:last.key,receiptNodeId:last.nodeId,sessionId:'prior-tab',pos:0,startedAt:100}}});
  await store.flush();r=await reopen(r);
  await r.core.createCardsAtTap();
  assert.deepEqual(plain(r.state.nativeCardRequests).slice(3),[first.url,last.url],r.state.statuses.at(-1)?.text);
  const result=(await readLedger(r)).contestCards;
  assert.equal(result.stage,'complete');assert.equal(result.pendingCard,null);assert.equal(result.cardKeys.length,3);
  const owned=new Set(result.cardKeys.map(item=>item.key));assert.ok(owned.has(middle.key));
  assert.deepEqual(r.doc().content.filter(node=>owned.has(node.attrs?.embeddedContentKey)).map(node=>node.attrs.src),rows.map(row=>row.url));
  await r.core.createCardsAtTap();assert.equal(r.state.nativeCardRequests.length,5);
  await r.core.deleteNotificationCards({confirm:false});assert.deepEqual(r.doc(),original);
 }finally{r.close()}
});
