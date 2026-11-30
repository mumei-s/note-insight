import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';

const source=readFileSync(new URL('../public/note-profile-card-likes300-fix-v220.user.js',import.meta.url),'utf8');
function section(code,start,end){
 const a=code.indexOf(start),b=code.indexOf(end,a+start.length);
 assert(a>=0&&b>a,'Missing implementation '+start);return code.slice(a,b);
}
const work={index:1,contestNumber:1,urlname:'creator',creator:'ちびたぬき',key:'n123456789abc',url:'https://note.com/creator/n/n123456789abc',thumbUrl:'https://assets.st-note.com/image.jpg'};

test('the uploaded artwork fills the native image width for landscape, square and portrait sources',async()=>{
 for(const [width,height] of [[1600,900],[900,900],[600,900],[301,199]]){
  const art={width,height},draws=[],canvas={getContext:()=>({drawImage:(...args)=>draws.push(args)}),toBlob:fn=>fn(new Blob([],{type:'image/png'}))};
  const ctx=vm.createContext({page:{File},document:{createElement:()=>canvas},continuousBitmap:async()=>art,THUMBNAIL_WIDTH:860,resizedNoteArtwork:url=>url,stopRequested:true,imagePauseRequested:false});
  const renderer=source.slice(source.indexOf('async function makeContestFile(row)'),source.indexOf('\n}',source.indexOf('async function makeContestFile(row)'))+2);
  vm.runInContext(renderer,ctx);await ctx.makeContestFile(work);
  assert.equal(canvas.width,860);
  assert.equal(canvas.height,Math.round(860*height/width));
  assert.deepEqual(draws,[[art,0,0,canvas.width,canvas.height]]);
  assert.equal(Math.min(620,canvas.width),620,'note retains smaller originals and caps larger images at 620px');
 }
});


test('a confirmed modern row uses a native image caption and divider without a separate name or number',()=>{
 const nodes={image:{name:'image'},paragraph:{name:'paragraph'},horizontalRule:{name:'horizontalRule'}};
 const record={...work,id:'known-image',layoutVersion:2};
 const content=[
  {type:nodes.image,attrs:{id:record.id,link:work.url},textContent:'ちびたぬきさん'},
  {type:nodes.horizontalRule}
 ];
 const view={state:{schema:{nodes},doc:{forEach:fn=>content.forEach(fn)}}};
 const ctx=vm.createContext({norm:url=>url,coreDividerType:()=>nodes.horizontalRule});
 vm.runInContext(section(source,'function contestDisplayName(','function sameContestAnchor('),ctx);
 assert.equal(ctx.verifyContestPrefix(view,[work],{items:[record]}),1);
 assert.equal(ctx.contestDisplayName({...work,creator:'ちびたぬきさん🌸'}),'ちびたぬきさん🌸');
 content[0].textContent='ちびたぬき';
 assert.throws(()=>ctx.verifyContestPrefix(view,[work],{items:[record]}));
});

const require=createRequire(import.meta.url);
let pm;
try{pm={...require(process.env.PM_MODEL_TEST_MODULE||'prosemirror-model'),...require(process.env.PM_STATE_TEST_MODULE||'prosemirror-state')}}catch{}

function oldDraft({changedText=false,receipted=false}={}){
 const {Schema,Selection,EditorState}=pm;
 const articleKey='nabcdef123456';
 const attrs=names=>Object.fromEntries(names.map(name=>[name,{default:null}]));
 const schema=new Schema({nodes:{
  doc:{content:'block+'},text:{group:'inline'},
  paragraph:{group:'block',content:'inline*',attrs:attrs(['id'])},
  image:{group:'block',content:'inline*',attrs:attrs(['id','src','alt','width','height','style','link','align','canvaId'])},
  embed:{group:'block',attrs:attrs(['src','embeddedContentKey'])},
  horizontalRule:{group:'block',attrs:attrs(['id']),toDOM:()=>['hr']}
 }});
 const n=schema.nodes,para=(text,id)=>n.paragraph.create({id:id??null},text?schema.text(text):null);
 const img=(id,url,width,height,link=null,caption='')=>n.image.create({id,src:url,width,height,link},caption?schema.text(caption):null);
 const sources={old:'https://assets.st-note.com/img/old-small.png',fresh:'https://assets.st-note.com/img/new-full.png'};
 const manual=img('manual','https://assets.st-note.com/manual.png',620,300,work.url,'以前の画像');
 // The original draft and a manual embed share the very same article URL.
 const prefix=[para('既存本文','first'),manual,n.embed.create({src:work.url,embeddedContentKey:'embmanual'}),para(changedText?'変更された本文':'元の最終段落','assigned-after-snapshot')];
 const oldGenerated=img('generated',sources.old,620,159,receipted?work.url:null);
 const suffix=[para('No.1'),para(work.creator),oldGenerated,receipted?n.horizontalRule.create():para('')];
 const view={state:EditorState.create({schema,doc:n.doc.create(null,[...prefix,...suffix])}),dispatch(tr){this.state=this.state.apply(tr)},focus(){}};
 const receipt={index:1,contestNumber:1,creator:work.creator,url:work.url,id:'generated',src:sources.old};
 // The 2.9.82 screenshot path stops immediately after the native image appears.
 // The host filled the prior paragraph's formerly empty ID without editing its text.
 let run={schema:1,active:true,priorRunAt:null,createdAt:12345,articleKey,rows:[work],items:receipted?[receipt]:[],pending:receipted?null:{
  index:1,contestNumber:1,creator:work.creator,url:work.url,blockCount:prefix.length,previous:para('元の最終段落').toJSON(),beforeIds:['manual'],stage:'upload',sessionId:'2.9.82'
 }};
 let uploads=0,lastStatus='',saveCalls=0;
 const images=target=>{const out=[];target.state.doc.forEach((node,pos)=>{if(node.type===n.image)out.push({node,pos})});return out};
 const store={read:()=>run,write:v=>{run=structuredClone(v)},flush:async()=>{},hydrate:async()=>{}};
 const context=vm.createContext({console,requireThumbnailEditor(){},stopRequested:false,imagePauseRequested:false,setStatus:text=>{lastStatus=text},CARD_SESSION:'upgrade',
  busy:false,imageRunActive:false,update(){},actionBlocked:()=>false,readRun:()=>null,readAutumnContestRows:async()=>[work],
  keepAwake:async()=>{},releaseAwake:async()=>{},saveNativeDraftOnce:async()=>{saveCalls++;return true},findView:()=>view,editorArticleKey:()=>articleKey,contestStore:()=>store,
  norm:value=>value||'https://editor.note.com',selectionApi:()=>Selection,imageNodes:images,
  page:{__MUMEI_CREATE_CONTEST_STORE__:()=>store,DataTransfer:class{constructor(){this.files=[];this.items={add:value=>this.files.push(value)}}}},
  nativeImageCommand:()=>(v,files,pos)=>{
   assert.equal(files.length,1);const at=v.state.doc.nodeAt(pos);assert.equal(at.type,n.paragraph);assert.equal(at.content.size,0);
   uploads++;v.dispatch(v.state.tr.replaceWith(pos,pos+at.nodeSize,img('new-native-'+uploads,sources.fresh,620,349)));return true;
  },
  waitNewNoteImage:async(v,ids)=>{const added=images(v).filter(hit=>!ids.has(hit.node.attrs.id));assert.equal(added.length,1);return added[0]}
 });
 const snippets=[
  section(source,'let currentContestStore=null;','let magazineResumeWork=null;'),
  section(source,'function exactEditorTextSelection(','function insertWorkUrlAt('),
  section(source,'function setSelectionForInsert(view,pos,exact','const CORE_DIVIDER_FALLBACK='),
  section(source,'function coreDividerType(view)','function isCoreDivider('),
  section(source,'function remoteImage(node)','async function waitNewNoteImage('),
  section(source,'async function migrateContestImages(','async function uploadOne(')
 ];
 vm.runInContext(snippets.join('\n')+'\nmakeContestFile=async()=>new Uint8Array([1]);',context);
 async function resume(){
  await context.runContestImages();
  assert.equal(store.read().saved,true,lastStatus);assert.equal(saveCalls,1,'one native save covers migrated contents');
  return context.verifyContestPrefix(view,[work],store.read());
 }
 function check(){
  const doc=view.state.doc;assert.equal(doc.childCount,prefix.length+2);
  prefix.forEach((node,i)=>assert(doc.child(i).eq(node),'existing image/card/text was changed'));
  const image=doc.child(prefix.length);assert.equal(image.type,n.image);
  assert.equal(image.textContent,'ちびたぬきさん');
  assert.equal(image.attrs.link,work.url);assert.equal(image.attrs.width,620);
  assert.equal(doc.lastChild.type,n.horizontalRule);assert.equal(run.pending,null);
 }
 return{resume,check,view,store,uploads:()=>uploads};
}
for(const receipted of [false,true])test('v2.9.82 '+(receipted?'recorded row':'stopped upload')+' becomes one captioned image and one native divider',{skip:!pm&&'ProseMirror model/state required'},async()=>{
 const env=oldDraft({receipted});
 assert.equal(await env.resume(),1);env.check();const finished=env.view.state.doc.toJSON();
 assert.equal(env.uploads(),1,'only the replacement full-width PNG needs uploading');
 assert.equal(await env.resume(),1);assert.equal(env.uploads(),1);
 assert.deepEqual(env.view.state.doc.toJSON(),finished);
});
