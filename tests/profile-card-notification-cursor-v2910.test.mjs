import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runtime,dependencies} from './fixtures/profile-card-quality-runtime.mjs';

const compiled=(name,fn)=>test(name,{skip:!dependencies?'Real PM/canvas dependencies required':false},fn);
const blocks=(r,type)=>{const out=[];r.view.state.doc.forEach((node,pos)=>{if(node.type.name===type)out.push({node,pos})});return out};
function displacedNearest(r,{json=true,invalidJSON=false}={}){
 r.core.patch(`selectionApi=()=>({near:resolved=>Selection.near(resolved.doc.resolve(1)),fromJSON:${json?invalidJSON?'doc=>Selection.near(doc.resolve(1))':'(doc,value)=>Selection.fromJSON(doc,value)':'undefined'}});`);
}
function complete(r,count){
 const run=r.editor.readRun();assert.equal(run.stage,'complete',r.state.statuses.at(-1)?.text);
 assert.equal(blocks(r,'embed').length,count);assert.equal(new Set(r.state.nativeCardRequests).size,count);
 assert.deepEqual(Array.from(run.cardKeys,item=>item.url),Array.from(run.rows,row=>row.url));
}
const original=readFileSync('public/note-profile-card-paster-core-v232.js','utf8');
const start=original.indexOf('function insertWorkUrlAt('),end=original.indexOf('\nasync function waitNewCard(',start);
const legacyInsert=original.slice(start,end);

compiled('reproduces the reported cursor error before any native card request with the old nearest-selection code',async()=>{
 const r=await runtime({count:2});
 try{
  await r.normal();const before=r.doc();
  r.core.patch('insertWorkUrlAt='+legacyInsert+';');displacedNearest(r);
  await r.core.createCardsAtTap();
  assert.match(r.state.statuses.at(-1).text,/通知カード用URLのカーソル位置を確認できません/);
  assert.equal(r.state.nativeCardRequests.length,0);assert.equal(r.editor.readRun().pendingCard,null);assert.deepEqual(r.doc(),before);
 }finally{r.close()}
});

for(const flow of ['normal','history'])compiled(flow+' exact text selection converts all cards despite nearest cursor relocation',async()=>{
 const r=await runtime({count:3});
 try{
  await r[flow]();const images=blocks(r,'image').map(hit=>hit.node.toJSON()),uploads=r.state.images.length;
  displacedNearest(r);await r.core.createCardsAtTap();complete(r,4);
  assert.equal(r.state.images.length,uploads);assert.deepEqual(blocks(r,'image').map(hit=>hit.node.toJSON()),images);
  assert.ok(r.view.state.doc.textContent.includes('元の文章です。'));
  const requests=r.state.nativeCardRequests.length;await r.core.createCardsAtTap();assert.equal(r.state.nativeCardRequests.length,requests);
 }finally{r.close()}
});

compiled('mobile focus restoring a prior cursor is corrected before native conversion',async()=>{
 const r=await runtime({count:2});
 try{
  await r.normal();displacedNearest(r);
  r.view.focus=()=>r.view.dispatch(r.view.state.tr.setSelection(dependencies.TextSelection.create(r.view.state.doc,1)));
  await r.core.createCardsAtTap();complete(r,3);
 }finally{r.close()}
});

compiled('a block-selection subclass uses the base text-selection registry rather than its own fromJSON',async()=>{
 const r=await runtime({count:2});
 try{
  await r.normal();
  r.state.cursorType=class BlockCursor extends dependencies.Selection{
   static fromJSON(doc){return dependencies.TextSelection.create(doc,1)}
   static near(resolved){return dependencies.Selection.near(resolved.doc.resolve(1))}
  };
  r.core.patch('selectionApi=()=>state.cursorType;');
  await r.core.createCardsAtTap();complete(r,3);
 }finally{r.close()}
});

compiled('an editor without fromJSON retains the verified exact nearest-selection fallback',async()=>{
 const r=await runtime({count:2});
 try{
  await r.normal();r.core.patch('selectionApi=()=>({near:(...args)=>Selection.near(...args)});');
  await r.core.createCardsAtTap();complete(r,3);
 }finally{r.close()}
});

compiled('unverifiable selection still stops before changing the draft or sending a card',async()=>{
 const r=await runtime({count:2});
 try{
  await r.normal();const before=r.doc();displacedNearest(r,{invalidJSON:true});
  await r.core.createCardsAtTap();assert.equal(r.state.nativeCardRequests.length,0);assert.deepEqual(r.doc(),before);
  assert.equal(r.editor.readRun().pendingCard,null);
 }finally{r.close()}
});

compiled('notification cards stay at the tapped middle of body text',async()=>{
 const r=await runtime({count:2});
 try{
  await r.normal();const text='元の文章です。',offset=3;
  r.view.dispatch(r.view.state.tr.setSelection(dependencies.TextSelection.create(r.view.state.doc,1+offset)));
  displacedNearest(r);await r.core.createCardsAtTap();complete(r,3);
  const paragraphs=blocks(r,'paragraph'),cards=blocks(r,'embed');
  assert.equal(paragraphs[0].node.textContent,text.slice(0,offset));
  assert.ok(paragraphs[0].pos<cards[0].pos);
  assert.ok(paragraphs.some(hit=>hit.pos>cards.at(-1).pos&&hit.node.textContent===text.slice(offset)));
 }finally{r.close()}
});

compiled('the visible ② action consumes the author’s tap even if the toolbar has moved focus',async()=>{
 const r=await runtime({count:2});
 try{
  await r.normal();
  const text='元の文章です。',offset=3;
  r.view.dispatch(r.view.state.tr.setSelection(dependencies.TextSelection.create(r.view.state.doc,1+offset)));
  r.core.patch('lastUserCardAnchor={view,doc:view.state.doc,pos:notificationCardAnchorFromSelection(view)};');
  r.view.dispatch(r.view.state.tr.setSelection(dependencies.TextSelection.create(r.view.state.doc,1)));
  await r.page.__MUMEI_PROFILE_CARD_CREATE_CARDS_AT_TAP__({useTappedPosition:true});
  complete(r,3);
  const cards=blocks(r,'embed'),paragraphs=blocks(r,'paragraph');
  assert.equal(paragraphs[0].node.textContent,text.slice(0,offset));
  assert.ok(paragraphs.some(hit=>hit.pos>cards.at(-1).pos&&hit.node.textContent===text.slice(offset)));
 }finally{r.close()}
});

compiled('a failed cursor attempt can retry notification cards without restarting images',async()=>{
 const r=await runtime({count:2});
 try{
  await r.normal();const uploads=r.state.images.length;
  displacedNearest(r,{invalidJSON:true});await r.core.createCardsAtTap();assert.equal(r.state.nativeCardRequests.length,0);
  displacedNearest(r);await r.core.createCardsAtTap();complete(r,3);assert.equal(r.state.images.length,uploads);
 }finally{r.close()}
});

compiled('URL lookup follows edited paragraphs, duplicate manual links and their live positions',async()=>{
 const r=await runtime({count:1});
 try{
  r.core.patch('globalThis.exactCardLinks=url=>exactUrlParagraphs(findView(),url)');
  const url='https://note.com/author/n/n123456789abc',end=r.view.state.doc.content.size;
  const first=r.para(url+'?share=1'),second=r.para('//note.com/author/n/n123456789abc#top');
  r.view.dispatch(r.view.state.tr.insert(end,[first,second]));
  const positions=()=>Array.from(r.c.exactCardLinks(url),hit=>hit.pos);
  assert.deepEqual(positions(),[end,end+first.nodeSize]);
  const edit=r.para('本文'),intro=r.para('前置き');
  r.view.dispatch(r.view.state.tr.replaceWith(end,end+first.nodeSize,edit).insert(0,intro));
  assert.deepEqual(positions(),[intro.nodeSize+end+edit.nodeSize]);
 }finally{r.close()}
});

compiled('native card lookup verifies the URL for each receipt and preserves baseline exclusions',async()=>{
 const r=await runtime({count:1});
 try{
  r.core.patch('globalThis.ownedCardPositions=()=>resolveOwnedCardHits(findView()).map(hit=>hit.pos)');
  const url='https://note.com/author/n/n123456789abc',other='https://note.com/other/n/naaaaaaaaaaaa';
  const embed=(key,src)=>r.schema.nodes.embed.create({embeddedContentKey:key,src,htmlForEmbed:'<div class="note-embed"></div>'});
  const before=r.view.state.doc.content.size,wrong=embed('embreused',other),manual=embed('embmanual',url);
  r.view.dispatch(r.view.state.tr.insert(before,[wrong,manual,embed('embreused','https://note.com/embed/notes/n123456789abc')]));
  r.core.writeRun({articleKey:'naaaaaaaaaaaa',cardKeys:[{key:'embmanual',url},{key:'embreused',url}],cardBaselineKeys:['embmanual']});
  assert.deepEqual(Array.from(r.c.ownedCardPositions()),[before+wrong.nodeSize+manual.nodeSize]);
 }finally{r.close()}
});

compiled('a focused editor starts at the selected location and avoids a forced scroll for every following native card',async()=>{
 const r=await runtime({count:3});
 try{
  await r.normal();
  const send=r.view.dispatch.bind(r.view);
  let focused=false,focusCalls=0,forcedScrolls=0;
  r.view.hasFocus=()=>focused;
  r.view.focus=()=>{focusCalls++;focused=true};
  r.view.dispatch=tr=>{if(tr.scrolledIntoView)forcedScrolls++;send(tr)};
  await r.core.createCardsAtTap();complete(r,4);
  assert.equal(focusCalls,1);assert.equal(forcedScrolls,1);
 }finally{r.close()}
});

compiled('native card placement refocuses an editor that loses focus partway through a batch',async()=>{
 const r=await runtime({count:3});
 try{
  await r.normal();
  let focused=false,focusCalls=0,blurred=false;
  r.view.hasFocus=()=>focused;
  r.view.focus=()=>{
   focusCalls++;focused=true;
   r.view.dispatch(r.view.state.tr.setSelection(dependencies.TextSelection.create(r.view.state.doc,1)));
  };
  const original=r.view.dispatch.bind(r.view);
  r.view.dispatch=tr=>{
   original(tr);
   if(!blurred&&blocks(r,'embed').length===2){blurred=true;focused=false}
  };
  await r.core.createCardsAtTap();complete(r,4);
  assert.equal(focusCalls,2);
 }finally{r.close()}
});

compiled('editor node indexes keep the current document only while continuing to respect undo and other views',async()=>{
 const r=await runtime({count:2});
 try{
  await r.normal();
  for(const api of [r.core,r.editor]){
   api.patch('globalThis.lookupNodeIndex = cachedDocumentNodes');
   const lookup=r.c.lookupNodeIndex,view=r.view,previous=view.state;
   const first=lookup(view);
   assert.ok(first.images.length>0);
   assert.equal(lookup(view),first);
   const otherView={state:previous};
   const independent=lookup(otherView);
   const text=r.para('編集中の追記');
   view.dispatch(view.state.tr.insert(0,text));
   const next=lookup(view);
   assert.equal(next.images[0].pos,first.images[0].pos+text.nodeSize);
   assert.equal(lookup(otherView),independent);
   view.state=previous;
   const restored=lookup(view);
   assert.notEqual(restored,first,'old document snapshots retain no index on this view');
   assert.equal(restored.images[0].pos,first.images[0].pos);
  }
 }finally{r.close()}
});
