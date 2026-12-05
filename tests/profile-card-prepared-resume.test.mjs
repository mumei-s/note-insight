import test from 'node:test';
import assert from 'node:assert/strict';
import {dependencies,runtime} from './fixtures/profile-card-quality-runtime.mjs';

const skip=!dependencies&&'Install the editor fixture dependencies to run this test';
const draft='naaaaaaaaaaaa';
const count=28;
const plain=value=>JSON.parse(JSON.stringify(value));

async function editor(){
 const r=await runtime({count,render:false,record:false});
 r.c.TextEncoder=TextEncoder;
 r.core.patch('inputValues=()=>({})');
 r.state.rows=Array.from({length:count},(_,i)=>{
  const note=r.note('quality_person_'+i);
  return {index:i+1,key:note.key,url:note.noteUrl,urlname:note.user.urlname,creator:note.user.nickname,title:note.name,
   preparedSha256:'digest-'+i,preparedCaption:note.user.nickname+'さん',preparedDesignId:'design-'+(i%2),
   presentation:{size:'thin',content:'name'}};
 });
 const zipPng=Buffer.alloc(24);zipPng.writeUInt32BE(860,16);zipPng.writeUInt32BE(220,20);
 r.c.png=zipPng;
 r.core.patch("preparedFiles=new Map(state.rows.map(row=>[row.preparedSha256,new page.File([{bytes:png}],row.key+'.png',{type:'image/png'})]));makeFile=async row=>preparedFiles.get(row.preparedSha256)");
 return r;
}

function stopped(r,{recorded=25,visible=25,phase='images',cards=0,visibleCards=cards}={}){
 const rows=r.state.rows,n=r.schema.nodes;
 const body=[r.para('この本文は残す')],anchor=body[0].nodeSize;
 const items=rows.slice(0,recorded).map((row,i)=>({id:'old-'+i,src:'https://assets.st-note.com/old-'+i+'.png',url:row.url,creator:row.creator}));
 rows.slice(0,visible).forEach((row,i)=>body.push(n.image.create({...items[i],link:row.url},r.schema.text(row.preparedCaption)),n.horizontal_rule.create()));
 const cardAnchorPos=body.reduce((sum,node)=>sum+node.nodeSize,0);
 const cardKeys=rows.slice(0,cards).map((row,i)=>({key:'embold'+i,url:row.url,creator:row.creator}));
 cardKeys.slice(0,visibleCards).forEach(({key,url})=>body.push(n.embed.create({embeddedContentKey:key,src:url,htmlForEmbed:'note-embed'})));
 body.push(r.para('元からある末尾'));
 r.view.dispatch(r.view.state.tr.replaceWith(0,r.view.state.doc.content.size,body));
 r.core.writeRun({articleKey:draft,version:'2.9.95',createdAt:44,preparedArchive:'verified-zip',preparedContent:'name',preparedSaveBarrier:{phase,done:phase==='images'?recorded:cards},
  paused:true,pauseStage:phase==='images'?'core-images':'cards',stage:phase==='images'?'images_building':'cards_building',draftSaveState:'pending',
  coreImageRun:true,appendTagBatch:true,textInsertion:true,count:rows.length,rows,items,cardKeys,imageAnchorPos:anchor,cardAnchorPos:phase==='cards'?cardAnchorPos:null,
  imageBaselineRecords:[],cardBaselineKeys:[],contentBaselineNodes:[]});
}
for(const visible of [25,12,0])test('v2.9.95 stalled at 25; resume an editor containing '+visible+' images',{skip},async()=>{
 const r=await editor();
 try{
  stopped(r,{visible});
  const old=r.doc().content.filter(n=>n.type==='image');
  r.state.saveResult=undefined;
  await r.editor.patch('resumeFixed300()');
  const run=r.core.readRun(),body=r.doc().content,images=body.filter(n=>n.type==='image');
  assert.equal(run.stage,'images_ready',JSON.stringify(r.state.statuses.slice(-3)));
  assert.deepEqual(images.slice(0,visible),old);
  assert.deepEqual(images.map(n=>n.attrs.link),r.state.rows.map(row=>row.url));
  assert.deepEqual(images.map(n=>n.content[0].text),r.state.rows.map(row=>row.preparedCaption));
  assert.equal(r.state.images.length,count-visible);
  assert.ok(body.some(n=>n.content?.[0].text==='元からある末尾'));
  assert.equal(body[0].content[0].text,'この本文は残す');
  assert.equal(run.preparedSaveBarrier,null);
  assert.equal(run.draftSaveState,'pending');
  assert.equal(r.state.saves,1,'only the final draft save is requested');
  r.state.saveResult=true;
  await r.editor.patch('resumeFixed300()');
  assert.equal(r.state.images.length,count-visible);
  assert.equal(r.core.readRun().draftSaveState,'confirmed');
 }finally{r.close()}
});

for(const visibleCards of [25,12,0])test('resume old notification cards with '+visibleCards+' present',{skip},async()=>{
 const r=await editor();
 try{
  stopped(r,{phase:'cards',recorded:count,visible:count,cards:25,visibleCards});
  const original=r.doc().content.filter(n=>n.type==='image'||n.type==='embed');
  await r.editor.patch('resumeFixed300()');
  const body=r.doc().content,run=r.core.readRun();
  assert.equal(run.stage,'complete',JSON.stringify(r.state.statuses.slice(-3)));
  assert.deepEqual(body.filter(n=>n.type==='embed').map(n=>n.attrs.src),r.state.rows.map(row=>row.url));
  assert.deepEqual(body.filter(n=>n.type==='image'||n.type==='embed').slice(0,original.length),original);
  assert.equal(r.state.cards.length,count-visibleCards);
  assert.equal(r.state.saves,1);
 }finally{r.close()}
});

test('an edited saved caption keeps the existing draft and receipts',{skip},async()=>{
 const r=await editor();
 try{
  stopped(r);
  const pos=r.view.state.doc.firstChild.nodeSize,node=r.view.state.doc.nodeAt(pos);
  r.view.dispatch(r.view.state.tr.replaceWith(pos,pos+node.nodeSize,node.type.create(node.attrs,r.schema.text('編集されたキャプション'))));
  const body=r.doc(),before=plain(r.core.readRun().items);
  await r.editor.patch('resumeFixed300()');
  assert.deepEqual(r.doc(),body);assert.deepEqual(plain(r.core.readRun().items),before);
  assert.equal(r.state.images.length,0);assert.equal(r.state.saves,0);
  assert.match(r.state.statuses.at(-1).text,/順序・リンク・名前/);
 }finally{r.close()}
});

test('reselecting the original ZIP restores the previous colored profile choice',{skip},async()=>{
 const r=await editor();
 try{
  stopped(r);
  const prior=r.core.readRun();
  const rows=prior.rows.map(row=>({...row,profileColor:'#224488',profileText:'紹介 '+row.index,
   presentation:{size:'thin',content:'profile',status:'available',text:'紹介 '+row.index,source:{kind:'profile',account:row.urlname}}}));
  r.core.writeRun({...prior,rows,preparedContent:'profile'});
  r.core.patch("state.fileMap=preparedFiles;preparedFiles=new Map();readPreparedArchive=async file=>({id:file,rows:state.rows,files:state.fileMap})");
  assert.equal(r.core.patch('needsPreparedFiles(readRun())'),true);
  const before=r.doc();
  await r.core.patch("importPreparedArchive('different-zip',{view,doc:view.state.doc,pos:1,content:'name',resumeArchive:'verified-zip'})");
  assert.deepEqual(r.doc(),before);assert.equal(r.state.saves,0);assert.equal(r.state.images.length,0);
  await r.core.patch("importPreparedArchive('verified-zip',{view,doc:view.state.doc,pos:1,content:'name',resumeArchive:'verified-zip'})");
  const run=r.core.readRun();
  assert.equal(run.stage,'images_ready',r.state.statuses.at(-1)?.text);
  assert.equal(run.preparedContent,'profile');
  assert.equal(r.state.images.length,3);
  assert.ok(r.doc().content.some(node=>node.content?.[0].text?.includes('fcolorbox{#224488}')));
 }finally{r.close()}
});

test('a delayed native save can be confirmed after the panel unlocks without a second save',{skip},async()=>{
 const r=await editor();
 try{
  stopped(r);
  let finish,calls=0;
  r.page.noteEditor.registerNoteDraft=()=>{calls++;return new Promise(resolve=>{finish=resolve})};
  await r.core.patch('saveOnlyCurrentDraft()');
  assert.equal(r.core.readRun().draftSaveState,'pending');assert.equal(r.core.patch('busy'),false);
  finish({result:true});await Promise.resolve();
  await r.core.patch('saveOnlyCurrentDraft()');
  assert.equal(r.core.readRun().draftSaveState,'confirmed');assert.equal(calls,1);
 }finally{r.close()}
});

test('a fresh note alert confirms saving, while a stale alert or tool text does not',{skip},async()=>{
 const r=await editor();
 try{
  stopped(r);r.state.saveResult=undefined;
  const notices=[],tool={textContent:'下書きを一時保存しました',getClientRects:()=>[{}],closest:()=>({})};
  const notice=text=>({textContent:text,getClientRects:()=>[{}],closest:()=>null});
  notices.push(tool,notice('一時保存しました'));
  r.c.document.querySelectorAll=selector=>selector.includes('[role="alert"]')?notices:[];
  await r.core.patch('saveOnlyCurrentDraft()');assert.equal(r.core.readRun().draftSaveState,'pending');
  notices.push(notice('下書きを一時保存しました。'));
  await r.core.patch('saveOnlyCurrentDraft()');assert.equal(r.core.readRun().draftSaveState,'confirmed');
  assert.equal(r.state.saves,1);
 }finally{r.close()}
});
