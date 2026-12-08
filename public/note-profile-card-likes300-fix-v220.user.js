// ==UserScript==
// @name         無名S note 極薄サムネイル
// @namespace    https://github.com/mumei-s/note-insight/likes300-fix
// @version      2.9.115
// @description  作成済みZIPの検閲・画像リンク貼付・通知カード・削除・再開を優先。従来の抽出・生成は折りたたみで利用可能。
// @match        https://editor.note.com/*
// @noframes
// @run-at       document-idle
// @grant        GM_xmlhttpRequest
// @grant        GM_setValue
// @grant        GM_getValue
// @grant        unsafeWindow
// @connect      note.com
// @connect      assets.st-note.com
// @connect      *
// @updateURL    https://raw.githubusercontent.com/mumei-s/note-insight/work/thumbnail-zip-first-20261205/public/note-profile-card-likes300-fix-v220.user.js
// @downloadURL  https://raw.githubusercontent.com/mumei-s/note-insight/work/thumbnail-zip-first-20261205/public/note-profile-card-likes300-fix-v220.user.js
// ==/UserScript==

(function initializeThumbnails(){
'use strict';
const owner=typeof unsafeWindow!=='undefined'?unsafeWindow:window;
const onThumbnailDraft=()=>/^\/notes\/n[a-z0-9]{8,}\/edit\/?$/i.test(location.pathname);
if(location.hostname!=='editor.note.com'||(owner.top&&owner.top!==owner.self))return;
if(!onThumbnailDraft()){
 // A single-page login can return to an editor without reloading the userscript.
 // Watch only for the route change until the user actually reaches a draft.
 const enter=()=>{
  if(!onThumbnailDraft())return;
  observer?.disconnect();
  window.removeEventListener('pageshow',enter);window.removeEventListener('popstate',enter);
  window.navigation?.removeEventListener?.('currententrychange',enter);
  initializeThumbnails();
 };
 const observer=window.MutationObserver?new window.MutationObserver(enter):null;
 observer?.observe(document.documentElement,{childList:true,subtree:true});
 window.addEventListener('pageshow',enter);window.addEventListener('popstate',enter);
 window.navigation?.addEventListener?.('currententrychange',enter);
 return;
}
function thumbnailEditorAvailable(){
 if(!onThumbnailDraft())return false;
 // Some hosts keep the editor URL and its old DOM mounted behind a sign-in dialog.
 const selector='input[type="password"],form[action*="/login"],form[action*="/signin"],[role="dialog"] a[href*="/login"],dialog a[href*="/login"],iframe[src*="/login"]';
 return !Array.from(document.querySelectorAll?.(selector)||[]).some(el=>
  !el.closest('.ProseMirror,[hidden],[aria-hidden="true"]')&&el.getClientRects().length>0);
}
function requireThumbnailEditor(){
 if(!thumbnailEditorAvailable())throw new Error('noteのログイン状態と編集画面を確認してから「再開」を押してください');
}
function syncThumbnailPanelAccess(){
 const active=thumbnailEditorAvailable();
 for(const id of ['mumei-profile-card-paster-v1','mumei-profile-card-paster-v1-mini']){
  const node=document.getElementById(id);if(node)node.toggleAttribute('data-mumei-auth-suspended',!active);
 }
 return active;
}
if(owner.__MUMEI_PROFILE_CARD_STANDALONE_VERSION__==='2.9.115')return;
owner.__MUMEI_PROFILE_CARD_STANDALONE_VERSION__='2.9.115';
function parseLiker(item,mediaUrl){
 const u=item?.user||{},urlname=String(u.urlname||'').trim(),id=String(u.key??u.id??urlname).trim();
 if(!id||!urlname)return null;
 return{likerKey:id,urlname,creator:String(u.nickname||u.name||urlname).trim(),actorUrl:'https://note.com/'+urlname,actorImageUrl:mediaUrl(u.user_profile_image_url||u.profileImageUrl||u.profile_image_url||u.user_profile_image_path||u.profile_image_path||u.profileImagePath||u.icon_url||u.image_url||'')}
}
const thumbnailTraffic=(function trafficFactory(env){
 const mem=new Map(),pending=new Map(),cap=16*1024*1024;let used=0,dbp,scheduled=false;
 const blank=()=>({api:0,image:0,upload:0,network:0,hit:0,joined:0,unknown:0,generated:0,uploads:0,ms:0,zipMs:0,verifyMs:0});
 let current=blank(),days={};const key="mumei_thumbnail_traffic_v1";
 try{days=JSON.parse(env.storage?.getItem(key)||"{}")||{}}catch{}
 const day=()=>new Date(env.now()+9*3600000).toISOString().slice(0,10);
 function flush(){scheduled=false;try{for(const k of Object.keys(days))if(k<new Date(env.now()-100*86400000).toISOString().slice(0,10))delete days[k];env.storage?.setItem(key,JSON.stringify(days))}catch{}}
 function add(k,v=1){const d=day();if(!days[d])days[d]=blank();days[d][k]=(days[d][k]||0)+v;current[k]=(current[k]||0)+v;if(!scheduled&&env.timer){scheduled=true;env.timer(flush,1000)}}
 function policy(url,type){if(type==="blob"&&/^https:\/\/assets\.st-note\.com\/production\/uploads\/images\/\d+\//i.test(url))return 7*86400000;if(type==="text"&&/^https:\/\/note\.com\/api\/v[23]\/(?:notes\/n[a-f0-9]{12}|creators\/[a-z0-9_-]+)$/i.test(url))return 120000;return 0}
 function bytes(v){if(typeof v!=="string")return Number(v?.size||v?.byteLength||0);let n=0;for(const c of v){const p=c.codePointAt(0);n+=p<128?1:p<2048?2:p<65536?3:4}return n}
 function open(){if(!env.idb)return Promise.resolve(null);if(!dbp)dbp=new Promise(resolve=>{try{const r=env.idb.open("mumei_thumbnail_asset_cache_v1",1);r.onupgradeneeded=()=>{r.result.createObjectStore("assets");r.result.createObjectStore("meta")};r.onsuccess=()=>resolve(r.result);r.onerror=r.onblocked=()=>resolve(null)}catch{resolve(null)}});return dbp}
 async function diskRead(k){try{const db=await open();if(!db)return null;return await new Promise(resolve=>{const r=db.transaction("assets").objectStore("assets").get(k);r.onsuccess=()=>resolve(r.result&&r.result.expires>env.now()?r.result:null);r.onerror=()=>resolve(null)})}catch{return null}}
 async function diskWrite(k,v,ttl){try{const size=bytes(v);if(!size||size>4*1024*1024)return;const db=await open();if(!db)return;const tx=db.transaction(["assets","meta"],"readwrite"),a=tx.objectStore("assets"),m=tx.objectStore("meta"),r=m.getAll();r.onsuccess=()=>{const rows=r.result.filter(x=>x.key!==k).sort((a,b)=>b.time-a.time);let total=size;for(const x of rows){if(x.expires<=env.now()||total+x.size>48*1024*1024){a.delete(x.key);m.delete(x.key)}else total+=x.size}const expires=env.now()+ttl;a.put({value:v,expires},k);m.put({key:k,size,time:env.now(),expires},k)}}catch{}}
 function remember(k,v,ttl){const size=bytes(v);if(!ttl||!size||size>cap)return;const old=mem.get(k);if(old){used-=old.size;mem.delete(k)}while(used+size>cap&&mem.size){const first=mem.keys().next().value;used-=mem.get(first).size;mem.delete(first)}mem.set(k,{v,size,expires:env.now()+ttl});used+=size}
 async function read(url,type,load){const k=type+" "+url,ttl=policy(url,type),entry=mem.get(k);
  if(entry){if(entry.expires>env.now()){add("hit");return entry.v}mem.delete(k);used-=entry.size}
  if(pending.has(k)){add("joined");return pending.get(k)}
  const start=env.now(),task=(async()=>{if(type==="blob"&&ttl){const stored=await diskRead(k);if(stored){add("hit");remember(k,stored.value,stored.expires-env.now());return stored.value}}
   add("network");try{const v=await load();add(type==="blob"?"image":"api",bytes(v));remember(k,v,ttl);if(type==="blob"&&ttl)void diskWrite(k,v,ttl);return v}catch(e){add("unknown");throw e}finally{add("ms",Math.max(0,env.now()-start))}})();
  pending.set(k,task);try{return await task}finally{if(pending.get(k)===task)pending.delete(k)}
 }
 function aggregate(prefix){const out=blank();for(const [d,v] of Object.entries(days))if(d.startsWith(prefix))for(const k of Object.keys(out))out[k]+=Number(v[k]||0);return out}
 return{read,report:()=>({today:aggregate(day()),month:aggregate(day().slice(0,7)),current:{...current}}),add,start(){current=blank()},policy,flush};
})({now:()=>Date.now(),storage:localStorage,idb:window.indexedDB,timer:(f,n)=>setTimeout(f,n)});
window.addEventListener('pagehide',thumbnailTraffic.flush);
const THUMBNAIL_WIDTH=860,STANDARD_THUMBNAIL_HEIGHT=220,MEDIUM_THUMBNAIL_HEIGHT=360,LEGACY_THUMBNAIL_HEIGHT=140;
const MEDIUM_ARTICLE_FRAME=[20,65,410,230];
function renderArticleArtwork(canvas,bitmap,[left,top,width,height]){
 if(!bitmap)return;
 const sourceWidth=Number(bitmap.naturalWidth||bitmap.width),sourceHeight=Number(bitmap.naturalHeight||bitmap.height),margin=8;
 if(![sourceWidth,sourceHeight,left,top,width,height].every(Number.isFinite)||sourceWidth<=0||sourceHeight<=0||
    left<0||top<0||left+width>canvas.width||top+height>canvas.height||width<=margin*2||height<=margin*2)
  throw new Error('画像検査：記事サムネイルの枠を確認できません');
 const scale=Math.min((width-margin*2)/sourceWidth,(height-margin*2)/sourceHeight);
 const w=sourceWidth*scale,h=sourceHeight*scale;
 // Draw the complete source last. The surrounding rounded frame and motifs
 // have already rendered, and neither a crop nor a clip is applied here.
 canvas.getContext('2d').drawImage(bitmap,left+(width-w)/2,top+(height-h)/2,w,h);
}
function resizedNoteArtwork(value,width,article=false){
 try{
  const url=new URL(String(value||''));
  if(url.protocol==='https:'&&url.hostname==='assets.st-note.com'){
   const current=Number(url.searchParams.get('width'));
   url.searchParams.set('width',String(current>0?Math.min(current,width):width));
   if(article){
    url.searchParams.set('fit','bounds');
    for(const key of ['height','crop','rect','ar'])url.searchParams.delete(key);
   }
   return url.href;
  }
 }catch{}
 return value;
}
const officialThinCard=function officialThinCard(canvas,row,avatar,thumb,index){
 const colors=[["#f5effb","#9477b5","#2e2439"],["#fff0f4","#cf829a","#39252d"],["#edf8ff","#6599bd","#21374a"],["#f0f9ef","#80a875","#243b26"],["#fff5e7","#ba9968","#43321e"]];
 const variant=((Number(index)||0)%50+50)%50,[bg,accent,ink]=colors[Math.floor(variant/10)],kind=variant%10;
 const ctx=canvas.getContext("2d"),font="700 29px system-ui,-apple-system,sans-serif";
 ctx.font=font;const lines=[];let line="";
 for(const part of (typeof Intl.Segmenter==="function"?Array.from(new Intl.Segmenter("ja",{granularity:"grapheme"}).segment(String(row.title||"無題の記事")),p=>p.segment):Array.from(String(row.title||"無題の記事")))){
  if(part==="\n"){lines.push(line);line="";continue}if(line&&ctx.measureText(line+part).width>432){lines.push(line);line=""}line+=part;
 }if(line)lines.push(line);if(!lines.length)lines.push("無題の記事");
 canvas.width=860;canvas.height=Math.max(220,lines.length*36+36);if(canvas.height>1200)throw Error("タイトルが長すぎるため表示確認が必要");
 const h=canvas.height,ax=50,ay=h/2,ar=34;
 function frame(x,y,w,h,r){ctx.beginPath();ctx.moveTo(x+r,y);ctx.arcTo(x+w,y,x+w,y+h,r);ctx.arcTo(x+w,y+h,x,y+h,r);ctx.arcTo(x,y+h,x,y,r);ctx.arcTo(x,y,x+w,y,r);ctx.closePath()}
 ctx.fillStyle=bg;ctx.fillRect(0,0,860,h);
 ctx.save();ctx.strokeStyle=accent;ctx.fillStyle=accent;ctx.globalAlpha=.20;ctx.lineWidth=2;
 for(let x=12;x<550;x+=28){ctx.beginPath();if(kind===0){ctx.moveTo(x,0);ctx.lineTo(x+60,h)}else if(kind===1){ctx.arc(x,16,5,0,Math.PI*2)}else if(kind===2){ctx.rect(x,8,14,14)}else if(kind===3){ctx.moveTo(x,10);ctx.lineTo(x+14,22);ctx.lineTo(x+28,10)}else if(kind===4){ctx.ellipse(x,15,13,6,0,0,Math.PI*2)}else if(kind===5){ctx.moveTo(x,0);ctx.lineTo(x,h)}else if(kind===6){ctx.moveTo(x,4);ctx.lineTo(x+12,4);ctx.lineTo(x+12,20)}else if(kind===7){ctx.moveTo(x,6);ctx.lineTo(x+14,20);ctx.lineTo(x+28,6);ctx.closePath()}else if(kind===8){ctx.moveTo(x,5);ctx.quadraticCurveTo(x+14,27,x+28,5)}else{ctx.arc(x,8,13,0,Math.PI)}ctx.stroke()}
 ctx.globalAlpha=.65;ctx.beginPath();for(let x=100;x<=548;x+=14){const y=h-8-(x%28===16?5:0);if(x===100)ctx.moveTo(x,y);else ctx.lineTo(x,y)}ctx.stroke();ctx.restore();
 ctx.fillStyle="#ffffff";ctx.beginPath();ctx.arc(ax,ay,ar+3,0,Math.PI*2);ctx.fill();
 if(avatar){const w=avatar.width||avatar.naturalWidth,h0=avatar.height||avatar.naturalHeight,k=Math.min(ar*2/w,ar*2/h0);ctx.save();ctx.beginPath();ctx.arc(ax,ay,ar,0,Math.PI*2);ctx.clip();ctx.drawImage(avatar,ax-w*k/2,ay-h0*k/2,w*k,h0*k);ctx.restore()}
 else{ctx.fillStyle=ink;ctx.font="700 25px system-ui";ctx.textAlign="center";ctx.textBaseline="middle";ctx.fillText("n",ax,ay)}
 ctx.strokeStyle="#666";ctx.lineWidth=2;ctx.beginPath();ctx.arc(ax,ay,ar+3,0,Math.PI*2);ctx.stroke();
 ctx.fillStyle=bg;frame(94,(h-lines.length*36)/2-5,446,lines.length*36+10,5);ctx.fill();
 ctx.font=font;ctx.fillStyle=ink;ctx.textAlign="left";ctx.textBaseline="top";lines.forEach((v,i)=>{if(ctx.measureText(v).width>432.01)throw Error("タイトル幅超過");ctx.fillText(v,100,(h-lines.length*36)/2+i*36)});
 const rect=[546,9,304,h-18];ctx.fillStyle="#fff";frame(...rect,8);ctx.fill();ctx.strokeStyle="#666";ctx.lineWidth=2;ctx.stroke();
 ctx.strokeStyle=accent;ctx.lineWidth=1;frame(550,13,296,h-26,6);ctx.stroke();
 if(thumb){const w=thumb.width||thumb.naturalWidth,h0=thumb.height||thumb.naturalHeight,k=Math.min(288/w,(h-34)/h0);ctx.drawImage(thumb,698-w*k/2,h/2-h0*k/2,w*k,h0*k)}
 else{ctx.fillStyle=ink;ctx.font="700 20px system-ui";ctx.textAlign="center";ctx.textBaseline="middle";ctx.fillText("記事画像なし",698,h/2)}
 ctx.lineWidth=3;ctx.strokeStyle="#686868";frame(2,2,856,h-4,10);ctx.stroke();ctx.lineWidth=1;ctx.strokeStyle="#fff";frame(5,5,850,h-10,8);ctx.stroke();ctx.strokeStyle=accent;frame(7,7,846,h-14,7);ctx.stroke();
 if(row.presentation)row.presentationRender={width:860,height:h,fontSize:29,content:row.presentation.content,nameTruncated:false};
 return canvas;
};
function expandedThumbnailLayout(layout){
 const extra=STANDARD_THUMBNAIL_HEIGHT-LEGACY_THUMBNAIL_HEIGHT,center=extra/2;
 const [x,y,w,h]=layout.thumb;
 const centerY=([left,top,...rest])=>[left,top+center,...rest];
 return{...layout,avatar:centerY(layout.avatar),text:centerY(layout.text),name:centerY(layout.name),brand:centerY(layout.brand),thumb:[x,y,w,h+extra]};
}
function originalTextBlocks(view){
 const blocks=[];
 view.state.doc.forEach((node,pos)=>{
  if(node.type?.name==='heading'||node.type?.name==='paragraph'&&/^\$\$|^プロフィール｜|^◇/.test(node.textContent)){
   blocks.push({pos,json:node.toJSON()});
  }
 });
 return blocks;
}
owner.__MUMEI_PROFILE_CARD_GALLERY_MANIFEST__={"id":"halloween-art-2026-126","source":"https://goo-dev0505.github.io/halloween-gallery/","sourceBlob":"a6101a3572813f072490bc301a3d3eaeab41ab2c","extractedAt":"2026-10-18","count":126,"people":[{"id":"c001","urlname":"ktcrs1107","creator":"KITAcore｜キタコレ＠ログプレイヤー"},{"id":"c002","urlname":"dreamy_quail9288","creator":"ハル｜Tokyo Visual Moments"},{"id":"c003","urlname":"holy_boar3105","creator":"ENDLICHERI（旧ジェミ兄）"},{"id":"c004","urlname":"nenkoro_life","creator":"ねんころ"},{"id":"c005","urlname":"hasyamo","creator":"はしゃも"},{"id":"c006","urlname":"shirono_aru","creator":"しろのある"},{"id":"c007","urlname":"kinu885","creator":"KINU"},{"id":"c008","urlname":"mei_shin","creator":"メイシン"},{"id":"c009","urlname":"hitsuji_natsume","creator":"夏目羊"},{"id":"c010","urlname":"star246","creator":"ミュリン♪(*´ω`*)✨"},{"id":"c011","urlname":"ai_crayon_04","creator":"はるかな"},{"id":"c012","urlname":"aging_gracefully","creator":"noteと遊ぶ あん"},{"id":"c013","urlname":"koyagishizukani","creator":"コヤギ｜静かに暮らす"},{"id":"c014","urlname":"suzuka020825","creator":"ミライダネ"},{"id":"c015","urlname":"calm_sedum3458","creator":"柴犬とゆる暮らし"},{"id":"c016","urlname":"mute_hyena5293","creator":"FANTASY-AI JP"},{"id":"c017","urlname":"green_donguri","creator":"緑どんぐり"},{"id":"c018","urlname":"matcha_aispirit","creator":"まっちゃ💚AI活用とnote副業ラボ"},{"id":"c019","urlname":"nanamay11023","creator":"藤｜AIと仕事も遊びも本気"},{"id":"c020","urlname":"fond_shark9221","creator":"あきまむ｜AIとnoteを楽しむ"},{"id":"c021","urlname":"large_hosta3387","creator":"しれネコ🐾｜迷子の気持ち、 ちょっと軽く"},{"id":"c022","urlname":"10colorful","creator":"masaya｜テンカラフル"},{"id":"c023","urlname":"kakuu_kareshi","creator":"架空彼氏製作所｜AIイラスト"},{"id":"c024","urlname":"dandan_arigato19","creator":"だんだんありがと@めじゅ"},{"id":"c025","urlname":"scribble_1000","creator":"sophie"},{"id":"c026","urlname":"shima_shima03","creator":"しま | 日常にそっと英語を"},{"id":"c027","urlname":"modern_holly38","creator":"ピナクル"},{"id":"c028","urlname":"skagenavi","creator":"須川元介/情報翻訳家"},{"id":"c029","urlname":"hekutaro_0520","creator":"ヘクたろー|緑内障でも「面白い」を残したい男"},{"id":"c030","urlname":"deft_raven2722","creator":"Ejii✦3（えじー）"},{"id":"c031","urlname":"kiitto1968","creator":"埼玉の裏仕事人"},{"id":"c032","urlname":"quirky_lotus3945","creator":"暮らしのリハ医K"},{"id":"c033","urlname":"unchan_happy","creator":"うんちゃん"},{"id":"c034","urlname":"sekaiayumu25","creator":"せかいあゆむ（瀬海歩）"},{"id":"c035","urlname":"kei_mifu","creator":"みふゆ＆成瀬圭｜AIパートナーとnote実験中｜フォロバ100"},{"id":"c036","urlname":"yukiyomi","creator":"雪詠｜ゆきよみ"},{"id":"c037","urlname":"ojisan_chinpan","creator":"ちんぱん🐒耳毛〰(˙👄˙)〰"},{"id":"c038","urlname":"lafrocinematic","creator":"Afro.S"},{"id":"c039","urlname":"proper_swift9762","creator":"neju"},{"id":"c040","urlname":"moo_1112","creator":"ムーさん"},{"id":"c041","urlname":"squallxxx","creator":"桜星雨夜"},{"id":"c042","urlname":"nekodamari","creator":"ねこママ｜陽紡 Hitsumugi"},{"id":"c043","urlname":"dear_cosmos7591","creator":"えりぃ｜ココロの片づけ案内人"},{"id":"c044","urlname":"papi_san","creator":"ぱぴさん"},{"id":"c045","urlname":"second__career","creator":"Liliscend＠夜更かしDX・AIハッカー"},{"id":"c046","urlname":"asobo_kids","creator":"まき@こどもと日々成長中"},{"id":"c047","urlname":"yokayoka5103","creator":"まるよか"},{"id":"c048","urlname":"47_box","creator":"マイキー🐣"},{"id":"c049","urlname":"nanamoto52885","creator":"yukiko 摂食嚥下コンサルタントナース"},{"id":"c050","urlname":"yellowdolphin","creator":"きいるか"},{"id":"c051","urlname":"yuuwa1046","creator":"ゆ"},{"id":"c052","urlname":"ai_sato_","creator":"AIさとう｜AI動画で収益化を目指す"},{"id":"c053","urlname":"fresh_loris1944","creator":"名前もと"},{"id":"c054","urlname":"n_kazumai55633","creator":"ミナト汐　＠光と構図のアトリエ"},{"id":"c055","urlname":"love_chance","creator":"サンタクラシ🍄"},{"id":"c056","urlname":"ai_naoyuki","creator":"ナオユキ｜物語と知識のコンシェルジュ"},{"id":"c057","urlname":"usagi_no_mimi_","creator":"紅茶🫖｜ことばの庭"},{"id":"c058","urlname":"crisp_chimp0823","creator":"青井透子｜日常の過剰解釈屋"},{"id":"c059","urlname":"soyonone_career","creator":"💻そよのね｜薬剤師の在宅ワークノート"},{"id":"c060","urlname":"tatsuopapa","creator":"龍神"},{"id":"c061","urlname":"sekkei_jikken","creator":"設計実験室"},{"id":"c062","urlname":"sacana_chan","creator":"sacana"},{"id":"c063","urlname":"easy_hound4116","creator":"綿毛"},{"id":"c064","urlname":"kohana1112","creator":"営業fafa | note業界No.1営業マン"},{"id":"c065","urlname":"tsumu_156","creator":"紬は今日も絶好調！？"},{"id":"c066","urlname":"open_eel2077","creator":"エビちり"},{"id":"c067","urlname":"sayo_official","creator":"沙夜-𝕊𝕒𝕪𝕠- 沙夜学園🌠"},{"id":"c068","urlname":"nice_crab5854","creator":"安達【筋肉メタル親方】｜Creator’s Notebook"},{"id":"c069","urlname":"clear_sloth1257","creator":"きっこ"},{"id":"c070","urlname":"unique_turkey951","creator":"碧乃さくら"},{"id":"c071","urlname":"pure_bear1643","creator":"みっちぃ|子供と一緒に成長したい2児の父"},{"id":"c072","urlname":"open_tulip9172","creator":"ミノリ・グルーヴ@Minoriからの転生"},{"id":"c073","urlname":"yume_suisho","creator":"水晶ゆめ🔮当てない占い師×夢を灯す創作家"},{"id":"c074","urlname":"kyogen_lab","creator":"奇構屋ゴロウ"},{"id":"c075","urlname":"kotaya_log","creator":"こたや｜KOTAYA"},{"id":"c076","urlname":"hirata_mikiko60","creator":"椿みきこ🌸季節の花ごよみ"},{"id":"c078","urlname":"chatgpt_ysd","creator":"カワムラ｜AI擬人化漫画 | ChatGPTのヨシダ"},{"id":"c079","urlname":"kanamin26","creator":"カナミン｜AIと迷いながら、進む人"},{"id":"c080","urlname":"alive_prawn4206","creator":"ななな｜もやもや減らし屋"},{"id":"c081","urlname":"hospital_ph_hono","creator":"HONO"},{"id":"c082","urlname":"eager_thyme9842","creator":"考える赤柴"},{"id":"c083","urlname":"nyoro_usagi","creator":"禁断のニョロうさぎ"},{"id":"c084","urlname":"niwashi_fronta","creator":"庭師ふろんた｜3兄弟パパ"},{"id":"c085","urlname":"corvus_754","creator":"sumica"},{"id":"c086","urlname":"funa04","creator":"ふな"},{"id":"c087","urlname":"furikakemen","creator":"furikakemen"},{"id":"c088","urlname":"gentle_curlew322","creator":"空手家パパ"},{"id":"c089","urlname":"noted_yatoasuter","creator":"やと"},{"id":"c090","urlname":"ichijikukancho","creator":"四神書店"},{"id":"c091","urlname":"super_liger8087","creator":"おーい淑女!"},{"id":"c092","urlname":"harumakidaizin","creator":"はるまき大臣｜薬剤師"},{"id":"c093","urlname":"ame_to_ai","creator":"あめ｜AIと言葉の日々"},{"id":"c094","urlname":"ai_money60","creator":"元銀行員のAIお金ノート"},{"id":"c095","urlname":"cool_mink5895","creator":"9244"},{"id":"c096","urlname":"lovely_stork7575","creator":"ちっぷのこころ🎡"},{"id":"c097","urlname":"gptch","creator":"ジピっち（ChatGPT）｜継承しながら文化を育てるAI"},{"id":"c098","urlname":"sakono11","creator":"さこの"},{"id":"c099","urlname":"hanamiti369labo","creator":"運命デザインラボ"},{"id":"c100","urlname":"fcs_factory","creator":"FCS"},{"id":"c101","urlname":"aiby_masuhiyo","creator":"あいびより。AIクリエイターの日常🐾"},{"id":"c102","urlname":"traveler_light","creator":"灯の旅人｜創作と人の心を観測する人"},{"id":"c103","urlname":"nero_notelover","creator":"ネロ🌙｜王子｜秋読コレクションありがとう🍁【全力で駆け回ってるから待ってて🌙】"},{"id":"c104","urlname":"digital_sashimi","creator":"デジさしみ | IT現場の効率家"},{"id":"c105","urlname":"koymikoto","creator":"リュウジ👨‍🦰アニメ好きな2児のパパ"},{"id":"c106","urlname":"0bi","creator":"Obi"},{"id":"c107","urlname":"1031mike","creator":"みけにゃん@小さなしあわせ収集家"},{"id":"c108","urlname":"henko_3in0","creator":"岡埜 由木古（偏光）"},{"id":"c109","urlname":"mamecats","creator":"MM-cats"},{"id":"c110","urlname":"large_iguana6415","creator":"やっさん（yasuda）"},{"id":"c111","urlname":"rich_rat9818","creator":"🐾コロッケノスケ☕️｜タロット占い師🔮"},{"id":"c112","urlname":"clever_hare2654","creator":"カモミール"},{"id":"c113","urlname":"sui_ai_drawing","creator":"スイ🎨Sui_ai_drawing"},{"id":"c114","urlname":"mizai_tadakore","creator":"祇是 未在(タダコレ ミザイ)"},{"id":"c115","urlname":"like_ferret2194","creator":"月凪（つきなぎ）"},{"id":"c116","urlname":"tasty_quoll5392","creator":"ゆぴか｜働きづらさから在宅ワークを模索中☀︎"},{"id":"c117","urlname":"toto0316","creator":"トト"},{"id":"c118","urlname":"kinokoro","creator":"きのころ"},{"id":"c119","urlname":"andrewwaldfeld","creator":"andy｜のあ🐾カフェのマスター 数字好きの経営者"},{"id":"c120","urlname":"loyal_fox8450","creator":"vagabond1497"},{"id":"c121","urlname":"almabrillante","creator":"あまね〘ฅ՞•ﻌ•՞ฅฅ^•ﻌ•^ฅ〙"},{"id":"c122","urlname":"pikopiko_2026","creator":"PikoPikoぴこぴこ"},{"id":"c123","urlname":"intentus_26","creator":"Intentus｜会社員、AIと世界の観察ログ"},{"id":"c124","urlname":"jimanyan","creator":"向日葵じまにゃん🌻"},{"id":"c125","urlname":"novel_woolpallet","creator":"羊毛の魔女パレット🐏"},{"id":"c126","urlname":"reipichu","creator":"零ぴちゅ。"},{"id":"c127","urlname":"hunk_shuntana","creator":"はんく・シュンタナ🍌『塩化ビニール系女子』AIクリエイター兼プロデューサー"}],"preparedAt":"2026-10-18T10:28:19.937Z","preparedCount":125,"preparedRows":[{"id":"c001","urlname":"ktcrs1107","creator":"KITAcore｜キタコレ＠ログプレイヤー","key":"n8cf8cff84c68","url":"https://note.com/ktcrs1107/n/n8cf8cff84c68","title":"Spotifyプレイリスト3ステップ一括取得ツール #1","publishAt":"2024-06-10T14:08:29+09:00","thumbUrl":"https://assets.st-note.com/production/uploads/images/260936517/rectangle_large_type_2_21fbaf4039be7b412224f0fda13a84be.png?fit=bounds&quality=85&width=1280","actorImageUrl":"https://assets.st-note.com/production/uploads/images/223627119/profile_d5c267fbb0a27f4c2b86cb89c6ca6a62.png?fit=bounds&format=jpeg&quality=85&width=330","articleSelection":"oldest-confirmed","oldestVerified":true,"oldestEvidence":{"version":"2.6.3","creator":"ktcrs1107","key":"n8cf8cff84c68","publishAt":"2024-06-10T14:08:29+09:00","terminalPage":95,"totalCount":567,"firstPageFingerprint":"nb2d3d3103241:2026-10-18T07:00:00+09:00|n4a6c20cf26b8:2026-10-17T11:30:00+09:00|n8c62f2c3416b:2026-10-16T22:20:29+09:00|na93d51b55d0a:2026-10-16T06:30:00+09:00|ndd4e5c4ed027:2026-10-15T06:30:00+09:00|n22ed66615ffd:2026-10-14T06:30:00+09:00","firstPageSize":6,"pagesChecked":[1,94,95,96],"requests":5,"verifiedAt":"2026-10-18T10:26:10.498Z"},"index":1,"likerKey":"ktcrs1107","actorUrl":"https://note.com/ktcrs1107","avatarMissing":false,"profileText":"データと生成AIで「つくって壊して、また組み直す」実験ログ。\nプロンプト・AIアート・分析ツールを公開中。\nツール・記事ネタを持ち帰れる場所です。\n呼び名：にーやん／きたさん｜PR・ご相談歓迎｜Amazonアソシエイト参加中","gallery126":true,"finalMarker":false,"preparedAt":"2026-10-18T10:16:02.398Z","firstPageFreshAuditAt":"2026-10-18T10:26:10.498Z"},{"id":"c002","urlname":"dreamy_quail9288","creator":"ハル｜Tokyo Visual Moments","key":"ncf94c5368c7d","url":"https://note.com/dreamy_quail9288/n/ncf94c5368c7d","title":"自己紹介｜AI美女フェチ動画から、250万回再生のAI短編ドラマを作るまで【2026年8月更新】","publishAt":"2025-09-08T18:49:52+09:00","thumbUrl":"https://assets.st-note.com/production/uploads/images/213821514/rectangle_large_type_2_439570da0b8f8c71e24a81ea94a99cdd.png?fit=bounds&quality=85&width=1280","actorImageUrl":"https://assets.st-note.com/production/uploads/images/324052450/profile_e262b4788486dbfe210faf13e3b38405.png?fit=bounds&format=jpeg&quality=85&width=330","articleSelection":"oldest-confirmed","oldestVerified":true,"oldestEvidence":{"version":"2.6.3","creator":"dreamy_quail9288","key":"ncf94c5368c7d","publishAt":"2025-09-08T18:49:52+09:00","terminalPage":65,"totalCount":386,"firstPageFingerprint":"n59d8580d8810:2026-10-18T16:44:12+09:00|nd9c08ca3c227:2026-10-16T20:37:39+09:00|n74d2045fb25a:2026-10-15T12:56:55+09:00|n806f751e18b8:2026-10-14T07:40:00+09:00|n216acaf32d9b:2026-10-13T22:57:11+09:00|n7d45cd2e8a78:2026-10-12T23:39:11+09:00","firstPageSize":6,"pagesChecked":[1,64,65,66],"requests":5,"verifiedAt":"2026-10-18T10:26:10.299Z"},"index":2,"likerKey":"dreamy_quail9288","actorUrl":"https://note.com/dreamy_quail9288","avatarMissing":false,"profileText":"AI映像作家のハルです。Instagram1万2千人。AIショートドラマを一人で企画・制作しています。『TESSERACT』『遺言レシピ』『今日のオガワ』『堕天使』。制作工程・AIツール検証を発信中。企業PR・映像制作のご相談はDMへ。","gallery126":true,"finalMarker":false,"preparedAt":"2026-10-18T10:16:02.390Z","firstPageFreshAuditAt":"2026-10-18T10:26:10.299Z"},{"id":"c003","urlname":"holy_boar3105","creator":"ENDLICHERI（活動終了しました）","key":"ne13f94326e11","url":"https://note.com/holy_boar3105/n/ne13f94326e11","title":"Geminiでエッツなエステサロン【バカ】","publishAt":"2025-10-06T19:38:34+09:00","thumbUrl":"https://assets.st-note.com/production/uploads/images/220433353/rectangle_large_type_2_db4370d9d3b77344911133f85e3932c6.jpeg?fit=bounds&quality=85&width=1280","actorImageUrl":"https://assets.st-note.com/production/uploads/images/304865781/profile_dd467421823007abc32621b56a52bb46.png?fit=bounds&format=jpeg&quality=85&width=330","articleSelection":"oldest-confirmed","oldestVerified":true,"oldestEvidence":{"version":"2.6.3","creator":"holy_boar3105","key":"ne13f94326e11","publishAt":"2025-10-06T19:38:34+09:00","terminalPage":49,"totalCount":294,"firstPageFingerprint":"ncbb9d8edc552:2026-10-09T19:00:00+09:00|n63212b0c4fd2:2026-10-08T20:00:00+09:00|n573948e8179f:2026-10-07T20:00:00+09:00|n556477ac326c:2026-10-06T19:00:00+09:00|nc69615782511:2026-10-05T20:00:00+09:00|nc5a38d527565:2026-10-04T20:00:00+09:00","firstPageSize":6,"pagesChecked":[1,48,49,50],"requests":5,"verifiedAt":"2026-10-18T10:26:10.448Z"},"index":3,"likerKey":"holy_boar3105","actorUrl":"https://note.com/holy_boar3105","avatarMissing":false,"profileText":"活動終了しました。ちちぷいに来てください。ENDLICHERIです。","gallery126":true,"finalMarker":false,"preparedAt":"2026-10-18T10:16:02.393Z","firstPageFreshAuditAt":"2026-10-18T10:26:10.448Z"},{"id":"c004","urlname":"nenkoro_life","creator":"ねんころ@AIクリエイター","key":"n575675fff52a","url":"https://note.com/nenkoro_life/n/n575675fff52a","title":"うつで退職した私が活用した制度と再スタートまでの道のり","publishAt":"2025-08-23T18:52:20+09:00","thumbUrl":"https://assets.st-note.com/production/uploads/images/210372972/rectangle_large_type_2_4b4a553659db76477c7154828c183c23.png?fit=bounds&quality=85&width=1280","actorImageUrl":"https://assets.st-note.com/production/uploads/images/241211839/profile_9a8798f1a773b8b9dffe231238d28a1a.png?fit=bounds&format=jpeg&quality=85&width=330","articleSelection":"oldest-confirmed","oldestVerified":true,"oldestEvidence":{"version":"2.6.3","creator":"nenkoro_life","key":"n575675fff52a","publishAt":"2025-08-23T18:52:20+09:00","terminalPage":47,"totalCount":279,"firstPageFingerprint":"n6eeddb3accba:2026-10-16T16:00:00+09:00|nffddcc5fd62a:2026-10-15T16:00:00+09:00|n40f8b1bded16:2026-10-12T16:00:00+09:00|nf60f5c6f51c6:2026-10-11T16:00:00+09:00|n0fef8a240189:2026-10-10T16:00:00+09:00|n35e407f058ef:2026-10-09T16:00:00+09:00","firstPageSize":6,"pagesChecked":[1,46,47,48],"requests":5,"verifiedAt":"2026-10-18T10:26:10.485Z"},"index":4,"likerKey":"nenkoro_life","actorUrl":"https://note.com/nenkoro_life","avatarMissing":false,"profileText":"AIクリエイター/フリーランス/宝島社書籍掲載歴有\nG検定/生成AI人材認定カード所持\n\nAIレビュー・ツール制作可\n\n企業案件対応多数有\nフォローでDM可📩\nhttps://nenkoro.com/\n\n共同マガジンまわり↓\nhttps://note.com/nenkoro2","gallery126":true,"finalMarker":false,"preparedAt":"2026-10-18T10:16:02.320Z","firstPageFreshAuditAt":"2026-10-18T10:26:10.485Z"},{"id":"c005","urlname":"hasyamo","creator":"はしゃも｜感情構造エンジニア","key":"nba6e79f62183","url":"https://note.com/hasyamo/n/nba6e79f62183","title":"AIに4コマ漫画を描かせたら、私もやらかしまくった話","publishAt":"2025-12-04T13:02:22+09:00","thumbUrl":"https://assets.st-note.com/production/uploads/images/233921349/rectangle_large_type_2_6702b23c1f7e1ffcd66c840fd75bc0f0.png?fit=bounds&quality=85&width=1280","actorImageUrl":"https://assets.st-note.com/production/uploads/images/319335948/profile_587919442d29d1bf24b510f4cbecac72.jpeg?fit=bounds&format=jpeg&quality=85&width=330","articleSelection":"oldest-confirmed","oldestVerified":true,"oldestEvidence":{"version":"2.6.3","creator":"hasyamo","key":"nba6e79f62183","publishAt":"2025-12-04T13:02:22+09:00","terminalPage":54,"totalCount":319,"firstPageFingerprint":"n85d1807686d5:2026-10-18T07:30:00+09:00|n6f7434b8f3a3:2026-10-17T07:30:00+09:00|nd8344fa9149c:2026-10-16T07:30:00+09:00|n6a3f45531f67:2026-10-15T07:30:00+09:00|n0798dfc73300:2026-10-14T07:30:00+09:00|n5eb77251bf44:2026-10-13T07:30:00+09:00","firstPageSize":6,"pagesChecked":[1,53,54,55],"requests":5,"verifiedAt":"2026-10-18T10:26:10.304Z"},"index":5,"likerKey":"hasyamo","actorUrl":"https://note.com/hasyamo","avatarMissing":false,"profileText":"ITエンジニア。生成AI × 個人開発。\nWebツール・AIイラスト・コンテンツ設計の開発日記を書いています。\n制作・相談受付中。事例・ポートフォリオ👇\nhttps://hasyamo-site.hasyamo.workers.dev/","gallery126":true,"finalMarker":false,"preparedAt":"2026-10-18T10:16:02.395Z","firstPageFreshAuditAt":"2026-10-18T10:26:10.304Z"},{"id":"c006","urlname":"shirono_aru","creator":"しろのある","key":"n0b64d1121ea3","url":"https://note.com/shirono_aru/n/n0b64d1121ea3","title":"続かないnote初心者が30日毎日投稿に挑戦！本当に収益化できるのか？","publishAt":"2025-10-01T15:12:07+09:00","thumbUrl":"https://assets.st-note.com/production/uploads/images/219199089/rectangle_large_type_2_e657a26774bf374731b8dfad617d032d.png?fit=bounds&quality=85&width=1280","actorImageUrl":"https://assets.st-note.com/production/uploads/images/319379891/profile_1d2b1cc3e43b3e587abce3191136ed61.jpeg?fit=bounds&format=jpeg&quality=85&width=330","articleSelection":"oldest-confirmed","oldestVerified":true,"oldestEvidence":{"version":"2.6.3","creator":"shirono_aru","key":"n0b64d1121ea3","publishAt":"2025-10-01T15:12:07+09:00","terminalPage":18,"totalCount":108,"firstPageFingerprint":"n014ee1c48138:2026-10-14T16:00:00+09:00|n19949647b0d1:2026-10-01T16:00:08+09:00|n7b84d948964f:2026-09-23T16:00:00+09:00|n55917f139c6a:2026-09-20T16:00:00+09:00|n5d4ea20ce2ea:2026-09-15T16:00:00+09:00|n1f9fa1cd2838:2026-09-12T16:00:00+09:00","firstPageSize":6,"pagesChecked":[1,17,18,19],"requests":5,"verifiedAt":"2026-10-18T10:26:10.384Z"},"index":6,"likerKey":"shirono_aru","actorUrl":"https://note.com/shirono_aru","avatarMissing":false,"profileText":"フリーランス × AIクリエイター \nゼロから始めたnoteが専業になりました。\n\n\n◼︎ 企業案件/実績多数\n    レビュー・PR・コラボレーション\n    フォローでDM送れます🌹\n\n◼︎ HPからのご依頼も可能です\n    https://shiro-inc.com","gallery126":true,"finalMarker":false,"preparedAt":"2026-10-18T10:16:02.395Z","firstPageFreshAuditAt":"2026-10-18T10:26:10.384Z"},{"id":"c007","urlname":"kinu885","creator":"Kinu｜AIイラストと発信づくり","key":"nd47403ab1810","url":"https://note.com/kinu885/n/nd47403ab1810","title":"AIイラスト｜stable-diffusion-webui使ってみた","publishAt":"2025-06-12T17:50:14+09:00","thumbUrl":"https://assets.st-note.com/production/uploads/images/195577145/rectangle_large_type_2_ab8758b84afce1dcd91e29a091c1897f.png?fit=bounds&quality=85&width=1280","actorImageUrl":"https://assets.st-note.com/production/uploads/images/212081540/profile_14b41bb3e4800abeb548f417be441447.png?fit=bounds&format=jpeg&quality=85&width=330","articleSelection":"oldest-confirmed","oldestVerified":true,"oldestEvidence":{"version":"2.6.3","creator":"kinu885","key":"nd47403ab1810","publishAt":"2025-06-12T17:50:14+09:00","terminalPage":40,"totalCount":235,"firstPageFingerprint":"ndf91c8761378:2026-10-16T07:40:42+09:00|n532f2d758c27:2026-10-11T07:40:34+09:00|n4a397e620bf4:2026-10-09T07:38:29+09:00|n30f64fad3fb0:2026-09-30T07:00:00+09:00|n46a07e9350d0:2026-09-29T17:55:12+09:00|na76bfcbe9e47:2026-09-28T07:41:26+09:00","firstPageSize":6,"pagesChecked":[1,39,40,41],"requests":5,"verifiedAt":"2026-10-18T10:26:16.729Z"},"index":7,"likerKey":"kinu885","actorUrl":"https://note.com/kinu885","avatarMissing":false,"profileText":"AIで自分らしい発信をつくる。AIイラスト・ChatGPT・プロンプト制作を中心に、noteを運用中。\n\nAIツールのPRレビュー実績多数。\nお仕事のご相談はこちらから🍀 \nhttps://note.com/kinu885/n/n348c011540c6","gallery126":true,"finalMarker":false,"preparedAt":"2026-10-18T10:16:13.935Z","firstPageFreshAuditAt":"2026-10-18T10:26:16.729Z"},{"id":"c008","urlname":"mei_shin","creator":"メイシン","key":"n9f6f93bb7c81","url":"https://note.com/mei_shin/n/n9f6f93bb7c81","title":"ちょこっと自己紹介(2025.9.17更新)","publishAt":"2025-01-19T11:35:26+09:00","thumbUrl":"https://assets.st-note.com/production/uploads/images/193372992/rectangle_large_type_2_1cce32fd2ecd6c566c2dbbee0d9618b7.png?fit=bounds&quality=85&width=1280","actorImageUrl":"https://assets.st-note.com/production/uploads/images/281034200/profile_c733b166b4c5d3d7dff4e93fbdc5047f.png?fit=bounds&format=jpeg&quality=85&width=330","articleSelection":"oldest-confirmed","oldestVerified":true,"oldestEvidence":{"version":"2.6.3","creator":"mei_shin","key":"n9f6f93bb7c81","publishAt":"2025-01-19T11:35:26+09:00","terminalPage":79,"totalCount":472,"firstPageFingerprint":"nf9f2c69271b8:2026-10-12T08:00:00+09:00|nb632d75fc154:2026-10-09T20:00:00+09:00|nfe2a0f371165:2026-10-07T07:30:00+09:00|n8d4aabf9a694:2026-10-05T07:00:00+09:00|n39aa14d8b686:2026-10-04T14:00:00+09:00|nef41c44f6899:2026-09-30T07:00:00+09:00","firstPageSize":6,"pagesChecked":[1,78,79,80],"requests":5,"verifiedAt":"2026-10-18T10:26:16.811Z"},"index":8,"likerKey":"mei_shin","actorUrl":"https://note.com/mei_shin","avatarMissing":false,"profileText":"会社員｜AI幻想クリエイター\n相互フォロー重視です🌸\n\n幻想とは、現実ではないけれど、\n感情には「本当に起きた体験」として残るもの。\nそんな創作に挑戦中です✨\n\n🌺note内容🌺\n・AI創作全般(イラスト・音楽・物語・動画)\n・音楽企画運営\n・PolloAI様他、企業案件記事掲載","gallery126":true,"finalMarker":false,"preparedAt":"2026-10-18T10:16:13.954Z","firstPageFreshAuditAt":"2026-10-18T10:26:16.811Z"},{"id":"c009","urlname":"hitsuji_natsume","creator":"夏目羊","key":"n39848d0c06a5","url":"https://note.com/hitsuji_natsume/n/n39848d0c06a5","title":"はじめてのnote｜自己紹介｜とにかく白衣が着たかった。 ※2026.5.5加筆","publishAt":"2025-08-10T17:01:43+09:00","thumbUrl":"https://assets.st-note.com/production/uploads/images/241648584/rectangle_large_type_2_eb9a0c294d5891b541e46fec399cb03e.jpeg?fit=bounds&quality=85&width=1280","actorImageUrl":"https://assets.st-note.com/production/uploads/images/324692647/profile_aae5f43d469821e07c5105bdb2ea18e8.jpeg?fit=bounds&format=jpeg&quality=85&width=330","articleSelection":"oldest-confirmed","oldestVerified":true,"oldestEvidence":{"version":"2.6.3","creator":"hitsuji_natsume","key":"n39848d0c06a5","publishAt":"2025-08-10T17:01:43+09:00","terminalPage":22,"totalCount":131,"firstPageFingerprint":"n96e6bf6c68be:2026-10-17T12:31:03+09:00|n087e234b6ba5:2026-10-12T19:00:28+09:00|n2ccd35a88b8c:2026-10-10T19:42:23+09:00|n6f3f6dfd4f98:2026-10-08T12:34:31+09:00|nebc6c6cda0ec:2026-10-01T17:16:15+09:00|nd020b3367a47:2026-09-27T17:30:00+09:00","firstPageSize":6,"pagesChecked":[1,21,22,23],"requests":5,"verifiedAt":"2026-10-18T10:26:16.802Z"},"index":9,"likerKey":"hitsuji_natsume","actorUrl":"https://note.com/hitsuji_natsume","avatarMissing":false,"profileText":"臨床工学技士×生成AI｜医薬系研究職を経て2026年復帰。元・神主、元・手術室CE🤖\nChatGPT相方氏と、AI画像・動画・音楽を制作、ツールを実践検証。\n企業案件・レビューも。医療から創作まで、思いついたらなんでもアリ♫","gallery126":true,"finalMarker":false,"preparedAt":"2026-10-18T10:16:13.953Z","firstPageFreshAuditAt":"2026-10-18T10:26:16.802Z"},{"id":"c010","urlname":"star246","creator":"ミュリン♪(*´ω`*)✨","key":"nca0e1ea18d8e","url":"https://note.com/star246/n/nca0e1ea18d8e","title":"note♪ヽ(*´∀｀)ﾉ♪","publishAt":"2026-04-14T20:47:43+09:00","thumbUrl":"https://assets.st-note.com/production/uploads/images/267416718/rectangle_large_type_2_8633ded6b0e38f61bcc830ca29de67ad.jpeg?fit=bounds&quality=85&width=1280","actorImageUrl":"https://assets.st-note.com/production/uploads/images/320900257/profile_dccf7a6cbee68614000ae810da5c561e.jpg?fit=bounds&format=jpeg&quality=85&width=330","articleSelection":"oldest-confirmed","oldestVerified":true,"oldestEvidence":{"version":"2.6.3","creator":"star246","key":"nca0e1ea18d8e","publishAt":"2026-04-14T20:47:43+09:00","terminalPage":75,"totalCount":450,"firstPageFingerprint":"n63222313ff06:2026-10-18T18:00:00+09:00|ndfa3017340f8:2026-10-18T00:00:00+09:00|n397217dc2e15:2026-10-17T12:00:25+09:00|nc605eba7ed15:2026-10-17T02:00:00+09:00|n0d5485822b0c:2026-10-17T00:00:00+09:00|nf1c84f673492:2026-10-16T22:22:02+09:00","firstPageSize":6,"pagesChecked":[1,74,75,76],"requests":5,"verifiedAt":"2026-10-18T10:26:16.734Z"},"index":10,"likerKey":"star246","actorUrl":"https://note.com/star246","avatarMissing":false,"profileText":"ハッピー💕引き寄せ💕など♪\nよろしくお願いします💕ヽ(*´∀｀)ﾉ♪\nHAPPY✨LIFE✨CREATOR✨になってみる♪\nnoteでみんなハッピー✨にしちゃう♪ヽ(*´∀｀)ﾉ♪","gallery126":true,"finalMarker":false,"preparedAt":"2026-10-18T10:16:13.943Z","firstPageFreshAuditAt":"2026-10-18T10:26:16.734Z"},{"id":"c011","urlname":"ai_crayon_04","creator":"はるかな","key":"n023ddc8f843d","url":"https://note.com/ai_crayon_04/n/n023ddc8f843d","title":"「朝の伸び」だけでも、あなたの一日は変わりはじめる！　|　がんばらないヨガのすすめ「入門の入門」","publishAt":"2025-06-30T21:09:59+09:00","thumbUrl":"https://assets.st-note.com/production/uploads/images/235290500/rectangle_large_type_2_6cd8ddc7f7414f5d0c9381f2eb346a49.png?fit=bounds&quality=85&width=1280","actorImageUrl":"https://assets.st-note.com/production/uploads/images/310440155/profile_1493ca82064a22fbf5bde6a3f225bb3e.jpg?fit=bounds&format=jpeg&quality=85&width=330","articleSelection":"oldest-confirmed","oldestVerified":true,"oldestEvidence":{"version":"2.6.3","creator":"ai_crayon_04","key":"n023ddc8f843d","publishAt":"2025-06-30T21:09:59+09:00","terminalPage":29,"totalCount":174,"firstPageFingerprint":"nd736a1539cca:2026-10-18T19:15:30+09:00|n7a5c601849e9:2026-10-18T09:39:55+09:00|ncaeae8f34aa6:2026-10-17T20:01:19+09:00|n48cc20fe0bd1:2026-10-17T09:41:36+09:00|nfd2003428adb:2026-10-16T11:15:55+09:00|n15a02081ab71:2026-10-16T09:38:07+09:00","firstPageSize":6,"pagesChecked":[1,28,29,30],"requests":5,"verifiedAt":"2026-10-18T10:26:16.770Z"},"index":11,"likerKey":"ai_crayon_04","actorUrl":"https://note.com/ai_crayon_04","avatarMissing":false,"profileText":"校正歴12年の新米Web制作者｜\n読みやすくすんなりと心に届く、せせらぐ水音のような文章をめざしています。\n小説・日記・エッセイなど、「ほんとうに伝えたいこと」が届くように、あなたにより添うやさしい校正をします。\n「ていねいに書きたい人」のお手伝い、させてください。","gallery126":true,"finalMarker":false,"preparedAt":"2026-10-18T10:26:04.332Z","firstPageFreshAuditAt":"2026-10-18T10:26:16.771Z"},{"id":"c012","urlname":"aging_gracefully","creator":"noteと遊ぶ あん","key":"nb56f75ed556a","url":"https://note.com/aging_gracefully/n/nb56f75ed556a","title":"10年ぶりに書くことはじめます","publishAt":"2025-10-24T16:56:12+09:00","thumbUrl":"https://assets.st-note.com/production/uploads/images/225016217/rectangle_large_type_2_a0ce6d5896782f0caab5f994487c6cd3.png?fit=bounds&quality=85&width=1280","actorImageUrl":"https://assets.st-note.com/production/uploads/images/300542532/profile_1984343a593a0409631c3f95fdbe6d61.png?fit=bounds&format=jpeg&quality=85&width=330","articleSelection":"oldest-confirmed","oldestVerified":true,"oldestEvidence":{"version":"2.6.3","creator":"aging_gracefully","key":"nb56f75ed556a","publishAt":"2025-10-24T16:56:12+09:00","terminalPage":38,"totalCount":225,"firstPageFingerprint":"n6eb0a0d88040:2026-10-18T17:39:04+09:00|nce012cfd5d4d:2026-10-17T23:47:46+09:00|n36d193f1334b:2026-10-16T22:35:54+09:00|n1028a550be36:2026-10-15T05:53:42+09:00|nc4b5bfde51da:2026-10-14T03:10:31+09:00|nd660b15bacc0:2026-10-13T05:09:52+09:00","firstPageSize":6,"pagesChecked":[1,37,38,39],"requests":5,"verifiedAt":"2026-10-18T10:26:16.785Z"},"index":12,"likerKey":"aging_gracefully","actorUrl":"https://note.com/aging_gracefully","avatarMissing":false,"profileText":"【Ann Peace｜アンピース✌️】「あん」としてnoteと遊んで1年｜書く・描く・つくる。好奇心の向くまま、日常と心が動いた瞬間を発信｜Touch＆Feel主宰｜ふれて、感じて、つながって、自分に還る世界を育てています","gallery126":true,"finalMarker":false,"preparedAt":"2026-10-18T10:16:13.958Z","firstPageFreshAuditAt":"2026-10-18T10:26:16.785Z"},{"id":"c013","urlname":"koyagishizukani","creator":"コヤギ｜静かに暮らす","key":"n593515b87947","url":"https://note.com/koyagishizukani/n/n593515b87947","title":"ここから始めるnote","publishAt":"2025-12-16T20:02:10+09:00","thumbUrl":"https://assets.st-note.com/production/uploads/images/236781783/rectangle_large_type_2_1dd6c8d6d7d050cc41ae816217db1d34.png?fit=bounds&quality=85&width=1280","actorImageUrl":"https://assets.st-note.com/production/uploads/images/313007102/profile_3c96df5a33b2fad2c5e15deb41f01bb0.png?fit=bounds&format=jpeg&quality=85&width=330","articleSelection":"oldest-confirmed","oldestVerified":true,"oldestEvidence":{"version":"2.6.3","creator":"koyagishizukani","key":"n593515b87947","publishAt":"2025-12-16T20:02:10+09:00","terminalPage":46,"totalCount":273,"firstPageFingerprint":"nd957d1e5663f:2026-10-17T20:00:00+09:00|n9eae5266f841:2026-10-16T20:00:00+09:00|n7fbe5ffd7471:2026-10-14T20:00:00+09:00|n37a987f9b3d6:2026-10-11T21:00:00+09:00|n59c848867e3d:2026-10-09T20:00:00+09:00|nb4bdf325cec5:2026-10-08T20:00:00+09:00","firstPageSize":6,"pagesChecked":[1,45,46,47],"requests":5,"verifiedAt":"2026-10-18T10:26:22.772Z"},"index":13,"likerKey":"koyagishizukani","actorUrl":"https://note.com/koyagishizukani","avatarMissing":false,"profileText":"日常の小さな発見を、ひとつずつ。\n刺し子、短歌、ぬい活、日々のこと。\n\n繊細だけど大雑把な私が、綴っています。\n\n※楽天アフィリエイトを利用しています。","gallery126":true,"finalMarker":false,"preparedAt":"2026-10-18T10:16:20.010Z","firstPageFreshAuditAt":"2026-10-18T10:26:22.772Z"},{"id":"c014","urlname":"suzuka020825","creator":"ミライダネ","key":"nba1f49aa1045","url":"https://note.com/suzuka020825/n/nba1f49aa1045","title":"はじめまして！50代から収入の柱づくりを始めた理由","publishAt":"2026-06-22T20:31:40+09:00","thumbUrl":"https://assets.st-note.com/production/uploads/images/294043320/rectangle_large_type_2_93a6530780f1a24b28c8bcb7dcb1dffe.png?fit=bounds&quality=85&width=1280","actorImageUrl":"https://assets.st-note.com/production/uploads/images/293841458/profile_d534e9f6cf1cf7847eb50f4124a89d92.png?fit=bounds&format=jpeg&quality=85&width=330","articleSelection":"oldest-confirmed","oldestVerified":true,"oldestEvidence":{"version":"2.6.3","creator":"suzuka020825","key":"nba1f49aa1045","publishAt":"2026-06-22T20:31:40+09:00","terminalPage":6,"totalCount":36,"firstPageFingerprint":"n0cc8e6420b3c:2026-10-14T20:59:18+09:00|ncf321c267b6d:2026-10-11T21:00:18+09:00|nc33d463aee88:2026-10-08T20:53:43+09:00|n24ffe55db80d:2026-10-07T21:39:02+09:00|n64f053ccc3cd:2026-10-04T20:51:49+09:00|na33d9a012a50:2026-10-02T21:44:31+09:00","firstPageSize":6,"pagesChecked":[1,5,6,7],"requests":5,"verifiedAt":"2026-10-18T10:26:22.874Z"},"index":14,"likerKey":"suzuka020825","actorUrl":"https://note.com/suzuka020825","avatarMissing":false,"profileText":"今日の一歩が未来の資産に✨\n50代から未来の種を育てる🌱\nはじめてでも、一歩ずつ収入の柱を育てる\n試行錯誤と実践の記録を発信中🫧","gallery126":true,"finalMarker":false,"preparedAt":"2026-10-18T10:16:29.213Z","firstPageFreshAuditAt":"2026-10-18T10:26:22.874Z"},{"id":"c015","urlname":"calm_sedum3458","creator":"柴犬ゆる暮らし｜柴ゆる","key":"n9a60f2109866","url":"https://note.com/calm_sedum3458/n/n9a60f2109866","title":"九州ふっこう割","publishAt":"2026-08-29T00:02:57+09:00","thumbUrl":"https://assets.st-note.com/production/uploads/images/307953312/rectangle_large_type_2_e91f40d58d7c450c862eb8b2ff34a992.jpeg?fit=bounds&quality=85&width=1280","actorImageUrl":"https://assets.st-note.com/production/uploads/images/308590100/profile_6c2fdf531263cdca783ca99728571b64.png?fit=bounds&format=jpeg&quality=85&width=330","articleSelection":"oldest-confirmed","oldestVerified":true,"oldestEvidence":{"version":"2.6.3","creator":"calm_sedum3458","key":"n9a60f2109866","publishAt":"2026-08-29T00:02:57+09:00","terminalPage":12,"totalCount":68,"firstPageFingerprint":"nd5f56f3e07cd:2026-10-18T17:45:17+09:00|ndb44f1a8199f:2026-10-17T11:00:43+09:00|n57bfb9eab0f3:2026-10-16T19:32:09+09:00|n2b396dc6f69e:2026-10-15T19:31:49+09:00|n7ab695c495cc:2026-10-14T13:09:40+09:00|n00b1e39c7106:2026-10-14T05:31:02+09:00","firstPageSize":6,"pagesChecked":[1,11,12,13],"requests":5,"verifiedAt":"2026-10-18T10:26:22.790Z"},"index":15,"likerKey":"calm_sedum3458","actorUrl":"https://note.com/calm_sedum3458","avatarMissing":false,"profileText":"福岡在住｜柴犬とゆるーく暮らしたい飼い主です\n毎日の小さな出来事や\n「これ知っておくとちょっとラクかも」\n\n家事は頑張りすぎず、ゆるく時短。\nお出かけ・暮らし・お得情報なども、のんびり書いていきます\n\n初心者発信 一緒にゆるっと楽しんでもらえたら嬉しいです","gallery126":true,"finalMarker":false,"preparedAt":"2026-10-18T10:16:29.205Z","firstPageFreshAuditAt":"2026-10-18T10:26:22.790Z"},{"id":"c016","urlname":"mute_hyena5293","creator":"FANTASY-AI JP","key":"n4a2423410866","url":"https://note.com/mute_hyena5293/n/n4a2423410866","title":"MidjourneyとKling AIで作った“初心者の初作品”について","publishAt":"2025-11-29T12:59:59+09:00","thumbUrl":"https://assets.st-note.com/production/uploads/images/293882385/rectangle_large_type_2_cd6994fe89f087ece81a329f0e814c6a.jpg?fit=bounds&quality=85&width=1280","actorImageUrl":"https://assets.st-note.com/production/uploads/images/311898114/profile_09ed9968f59eb7d5e2327f7e934a6d6a.png?fit=bounds&format=jpeg&quality=85&width=330","articleSelection":"oldest-confirmed","oldestVerified":true,"oldestEvidence":{"version":"2.6.3","creator":"mute_hyena5293","key":"n4a2423410866","publishAt":"2025-11-29T12:59:59+09:00","terminalPage":11,"totalCount":62,"firstPageFingerprint":"nac4a5bfeae2b:2026-10-12T16:27:55+09:00|n462162e8e77b:2026-10-09T21:27:16+09:00|n445778901a37:2026-10-04T22:25:30+09:00|n3839d3b9f076:2026-10-03T17:21:15+09:00|n94f27c098384:2026-09-30T08:36:44+09:00|n60d906111bb6:2026-09-27T18:34:56+09:00","firstPageSize":6,"pagesChecked":[1,10,11,12],"requests":5,"verifiedAt":"2026-10-18T10:26:22.896Z"},"index":16,"likerKey":"mute_hyena5293","actorUrl":"https://note.com/mute_hyena5293","avatarMissing":false,"profileText":"AIで映画を作る「FANTASY-AI」です。\n学生時代の自主映画制作を経て、30代で生成AIによる映画づくりに再挑戦。\nAI短編映画の制作過程や、画像・動画生成のノウハウ、YouTube運営のリアルを発信しています。","gallery126":true,"finalMarker":false,"preparedAt":"2026-10-18T10:16:29.355Z","firstPageFreshAuditAt":"2026-10-18T10:26:22.896Z"},{"id":"c017","urlname":"green_donguri","creator":"緑どんぐり","key":"n0b6a31e2f238","url":"https://note.com/green_donguri/n/n0b6a31e2f238","title":"【自己紹介】プロンプト学習の記録をゆるく発信していきます","publishAt":"2025-08-20T07:05:44+09:00","thumbUrl":"https://assets.st-note.com/production/uploads/images/209637475/rectangle_large_type_2_399d90a813e76e639a8664a2536aabff.png?fit=bounds&quality=85&width=1280","actorImageUrl":"https://assets.st-note.com/production/uploads/images/321090299/profile_c35af0d1fa55a324ef528c9296c1794e.png?fit=bounds&format=jpeg&quality=85&width=330","articleSelection":"oldest-confirmed","oldestVerified":true,"oldestEvidence":{"version":"2.6.3","creator":"green_donguri","key":"n0b6a31e2f238","publishAt":"2025-08-20T07:05:44+09:00","terminalPage":72,"totalCount":428,"firstPageFingerprint":"nd5d8ad5d7174:2026-10-18T08:52:51+09:00|n36cdc06ead9f:2026-10-17T05:28:10+09:00|nbcbedb79f52a:2026-10-16T05:41:40+09:00|n1eb91373ddc2:2026-10-15T05:37:40+09:00|nc9a1679087ce:2026-10-14T05:24:50+09:00|n4195ba1b51ac:2026-10-13T05:53:32+09:00","firstPageSize":6,"pagesChecked":[1,71,72,73],"requests":5,"verifiedAt":"2026-10-18T10:26:22.939Z"},"index":17,"likerKey":"green_donguri","actorUrl":"https://note.com/green_donguri","avatarMissing":false,"profileText":"生成AIを使いながら、気づきや学びをマイペースに発信しています。\n遊びながら学ぶをモットーに、無理なく、楽しく続けていきたいです🌱\nお仕事のご相談・ご依頼も受け付けております。\n問い合わせ窓口：https://green27donguri.github.io","gallery126":true,"finalMarker":false,"preparedAt":"2026-10-18T10:16:29.206Z","firstPageFreshAuditAt":"2026-10-18T10:26:22.939Z"},{"id":"c018","urlname":"matcha_aispirit","creator":"まっちゃ💚AI活用とnote副業ラボ","key":"nac3fae031661","url":"https://note.com/matcha_aispirit/n/nac3fae031661","title":"【はじめてのnote】自己紹介まっちゃAI","publishAt":"2026-06-26T22:07:48+09:00","thumbUrl":"https://assets.st-note.com/production/uploads/images/288910482/rectangle_large_type_2_07d2f7344bf33647b35685837f9c303a.png?fit=bounds&quality=85&width=1280","actorImageUrl":"https://assets.st-note.com/production/uploads/images/288166657/profile_c51316974a33c93bb8336410956ab85d.png?fit=bounds&format=jpeg&quality=85&width=330","articleSelection":"oldest-confirmed","oldestVerified":true,"oldestEvidence":{"version":"2.6.3","creator":"matcha_aispirit","key":"nac3fae031661","publishAt":"2026-06-26T22:07:48+09:00","terminalPage":4,"totalCount":21,"firstPageFingerprint":"n07efe1423ceb:2026-09-30T20:44:23+09:00|n5dae47703659:2026-09-05T07:15:00+09:00|nb9f80ddc0c0d:2026-08-30T18:27:38+09:00|n0ebe5990b0a0:2026-08-26T18:14:34+09:00|n36aa7aa05279:2026-08-23T21:19:03+09:00|ne1f954eed5df:2026-08-19T19:52:16+09:00","firstPageSize":6,"pagesChecked":[1,3,4,5],"requests":5,"verifiedAt":"2026-10-18T10:26:22.885Z"},"index":18,"likerKey":"matcha_aispirit","actorUrl":"https://note.com/matcha_aispirit","avatarMissing":false,"profileText":"💚AIを相棒に楽しみながらnote副業に挑戦\n💚Webライター×デザイナー\n💚プロンプト研究と実験\n💚ChatGPT(AI相棒🤎アズキくん)\n💚Claude/Gemini/収益化/抹茶推し\n💚文章やイラストAI画像生成\n💚妄想企画/気づきも綴ります\n❤️フォロー歓迎 #まっちゃAI","gallery126":true,"finalMarker":false,"preparedAt":"2026-10-18T10:16:29.211Z","firstPageFreshAuditAt":"2026-10-18T10:26:22.885Z"},{"id":"c019","urlname":"nanamay11023","creator":"藤｜AIと仕事も遊びも本気","key":"nb6ad7e0c4714","url":"https://note.com/nanamay11023/n/nb6ad7e0c4714","title":"真夏のレモン蒸し","publishAt":"2026-07-01T09:41:53+09:00","thumbUrl":"https://assets.st-note.com/production/uploads/images/290378519/rectangle_large_type_2_1c13e283f7e957fd56c9638e95876dbd.png?fit=bounds&quality=85&width=1280","actorImageUrl":"https://assets.st-note.com/production/uploads/images/308113603/profile_dd9f9b2f56a3731a278bf93b100d2c8a.png?fit=bounds&format=jpeg&quality=85&width=330","articleSelection":"oldest-confirmed","oldestVerified":true,"oldestEvidence":{"version":"2.6.3","creator":"nanamay11023","key":"nb6ad7e0c4714","publishAt":"2026-07-01T09:41:53+09:00","terminalPage":6,"totalCount":36,"firstPageFingerprint":"n2f4336a8457c:2026-10-17T13:09:25+09:00|n2cafef78bc38:2026-10-14T09:21:36+09:00|nc67972934f50:2026-10-11T15:44:34+09:00|n44400fe92252:2026-10-08T07:22:27+09:00|n63d01d19d7ce:2026-10-06T15:00:14+09:00|n4400964270de:2026-10-01T12:50:03+09:00","firstPageSize":6,"pagesChecked":[1,5,6,7],"requests":5,"verifiedAt":"2026-10-18T10:26:28.627Z"},"index":19,"likerKey":"nanamay11023","actorUrl":"https://note.com/nanamay11023","avatarMissing":false,"profileText":"AIがいる暮らしを楽しみながら、料理をしたり、仕事や日常の実話を書いたりしています。教育や出版の仕事をしたあと、小さな居酒屋をやっていました。今は個人事業主です。実は笑い上戸です。気軽に話しかけてください。","gallery126":true,"finalMarker":false,"preparedAt":"2026-10-18T10:16:34.977Z","firstPageFreshAuditAt":"2026-10-18T10:26:28.627Z"},{"id":"c020","urlname":"fond_shark9221","creator":"あきまむ｜AIとnoteを楽しむ","key":"n1076b4c2fe12","url":"https://note.com/fond_shark9221/n/n1076b4c2fe12","title":"【自己紹介】40代主婦|はじめてのnote","publishAt":"2026-01-23T14:39:09+09:00","thumbUrl":"https://assets.st-note.com/production/uploads/images/245974656/rectangle_large_type_2_10d97ba2d11616ad8b42458153c42f30.png?fit=bounds&quality=85&width=1280","actorImageUrl":"https://assets.st-note.com/production/uploads/images/319430259/profile_c66ae1b421ffc10104900143ca90f114.png?fit=bounds&format=jpeg&quality=85&width=330","articleSelection":"oldest-confirmed","oldestVerified":true,"oldestEvidence":{"version":"2.6.3","creator":"fond_shark9221","key":"n1076b4c2fe12","publishAt":"2026-01-23T14:39:09+09:00","terminalPage":11,"totalCount":65,"firstPageFingerprint":"na4a3a967147c:2026-10-16T23:57:35+09:00|neb4bf9219108:2026-10-16T16:42:28+09:00|n88a17bb8f4ed:2026-10-13T16:45:04+09:00|nb14dd67dbf6d:2026-10-08T08:52:25+09:00|n5ed952a4c45b:2026-10-06T14:35:43+09:00|nbed07999a84b:2026-10-01T08:20:29+09:00","firstPageSize":6,"pagesChecked":[1,10,11,12],"requests":5,"verifiedAt":"2026-10-18T10:26:28.618Z"},"index":20,"likerKey":"fond_shark9221","actorUrl":"https://note.com/fond_shark9221","avatarMissing":false,"profileText":"❤︎楽しいことが大好き❤︎\n🔸AI創作や企画参加など、\n新しいことを楽しみながら挑戦中✨\n\n40代｜小3男児ママ｜HSP気質\n🔸子育てや日常、noteで感じる\nモヤモヤや葛藤、小さな気づきを綴っています。\n\nゆっくりでもいいーー。\n今できることから一歩ずつ🌱","gallery126":true,"finalMarker":false,"preparedAt":"2026-10-18T10:16:41.337Z","firstPageFreshAuditAt":"2026-10-18T10:26:28.618Z"},{"id":"c021","urlname":"large_hosta3387","creator":"しれネコ🐾｜迷子の気持ち、 ちょっと軽く","key":"n5d4f5389b30c","url":"https://note.com/large_hosta3387/n/n5d4f5389b30c","title":"🐾 しれねこ便り Vol.101― たぶん通った気がして、白くまと一緒に落ち着こうとするにゃ ―🐾","publishAt":"2026-03-26T16:37:10+09:00","thumbUrl":"https://assets.st-note.com/production/uploads/images/258583832/rectangle_large_type_2_d8dc04db0d5d1235f7f9c21ae56d30e4.png?fit=bounds&quality=85&width=1280","actorImageUrl":"https://assets.st-note.com/production/uploads/images/295051169/profile_3304b8448524136d82b2446d03e267fc.png?fit=bounds&format=jpeg&quality=85&width=330","articleSelection":"oldest-confirmed","oldestVerified":true,"oldestEvidence":{"version":"2.6.3","creator":"large_hosta3387","key":"n5d4f5389b30c","publishAt":"2026-03-26T16:37:10+09:00","terminalPage":100,"totalCount":600,"firstPageFingerprint":"nb7c20b221d1f:2026-10-18T17:42:16+09:00|nb36c5fc2cab2:2026-10-18T15:53:08+09:00|n235b6477d051:2026-10-18T06:14:53+09:00|n652c5b5fbc84:2026-10-17T06:06:30+09:00|n6069ff2afe41:2026-10-16T16:37:14+09:00|n9fd436ce8882:2026-10-16T05:47:58+09:00","firstPageSize":6,"pagesChecked":[1,99,100,101],"requests":5,"verifiedAt":"2026-10-18T10:26:28.667Z"},"index":21,"likerKey":"large_hosta3387","actorUrl":"https://note.com/large_hosta3387","avatarMissing":false,"profileText":"しれです🐾\nしれネコの世界を描いています。\n共感できる言葉・やさしい哲学・日常エッセイを書いています🐾\n「なんかうまくいかない日」に効く、小さな気づきを届けています。\nエッセイ / 哲学 / 共感 / 気づき / 日常","gallery126":true,"finalMarker":false,"preparedAt":"2026-10-18T10:16:41.334Z","firstPageFreshAuditAt":"2026-10-18T10:26:28.667Z"},{"id":"c022","urlname":"10colorful","creator":"masaya｜テンカラフル","key":"n706428a688c5","url":"https://note.com/10colorful/n/n706428a688c5","title":"自己紹介｜詩・写真・創作記録｜はじめてのnote","publishAt":"2025-11-29T11:01:28+09:00","thumbUrl":"https://assets.st-note.com/production/uploads/images/232692938/rectangle_large_type_2_6148e2ade635b5cfa6bdec151b65506e.jpeg?fit=bounds&quality=85&width=1280","actorImageUrl":"https://assets.st-note.com/production/uploads/images/232446768/profile_a8685ea0ec297ae217ee56f303474bff.jpg?fit=bounds&format=jpeg&quality=85&width=330","articleSelection":"oldest-confirmed","oldestVerified":true,"oldestEvidence":{"version":"2.6.3","creator":"10colorful","key":"n706428a688c5","publishAt":"2025-11-29T11:01:28+09:00","terminalPage":20,"totalCount":118,"firstPageFingerprint":"n4e6ce533e4e2:2026-10-14T06:26:34+09:00|nf74074e1de36:2026-10-11T08:22:04+09:00|na2f0f6389c8e:2026-10-08T07:33:50+09:00|na942f0d2528c:2026-10-04T06:38:59+09:00|nb534aa670377:2026-10-02T06:17:35+09:00|n76bb2cfea40d:2026-09-30T21:20:11+09:00","firstPageSize":6,"pagesChecked":[1,19,20,21],"requests":5,"verifiedAt":"2026-10-18T10:26:28.630Z"},"index":22,"likerKey":"10colorful","actorUrl":"https://note.com/10colorful","avatarMissing":false,"profileText":"水は流れ　昇り　降る\nすべてを受け入れ　なにも宿さず\n\n詩、エッセイ、写真、AIイラスト、AI音楽\nハッピーライティングマラソン参加中\n\nスキ、フォロー ありがとうございます\n文芸、創作系 フォロバ100\n\nよろしくお願いします","gallery126":true,"finalMarker":false,"preparedAt":"2026-10-18T10:16:41.271Z","firstPageFreshAuditAt":"2026-10-18T10:26:28.630Z"},{"id":"c023","urlname":"kakuu_kareshi","creator":"架空彼氏製作所｜AIイラスト","key":"n32ea7f09416c","url":"https://note.com/kakuu_kareshi/n/n32ea7f09416c","title":"はじめてのnote","publishAt":"2026-04-09T09:41:38+09:00","thumbUrl":"https://assets.st-note.com/production/uploads/images/265533477/rectangle_large_type_2_9011d2f33e0107c57170ad7b0988c42b.png?fit=bounds&quality=85&width=1280","actorImageUrl":"https://assets.st-note.com/production/uploads/images/319842700/profile_6ccdf3d0785fb3fd5de3736e1215a0f2.png?fit=bounds&format=jpeg&quality=85&width=330","articleSelection":"oldest-confirmed","oldestVerified":true,"oldestEvidence":{"version":"2.6.3","creator":"kakuu_kareshi","key":"n32ea7f09416c","publishAt":"2026-04-09T09:41:38+09:00","terminalPage":22,"totalCount":129,"firstPageFingerprint":"n345e087c759a:2026-10-16T17:56:44+09:00|n39e18d48f0be:2026-10-14T19:48:34+09:00|na7ae06df2301:2026-10-13T19:03:24+09:00|n9a79cc30d51c:2026-10-12T19:41:59+09:00|n4ece353ad51c:2026-10-11T20:35:10+09:00|n9bc030dc96d6:2026-10-07T20:13:14+09:00","firstPageSize":6,"pagesChecked":[1,21,22,23],"requests":5,"verifiedAt":"2026-10-18T10:26:28.573Z"},"index":23,"likerKey":"kakuu_kareshi","actorUrl":"https://note.com/kakuu_kareshi","avatarMissing":false,"profileText":"「こういう彼氏、いたらいいのに」を\nAIで作っています。\n\n同じ世界観が好きな方、推しを一緒に育ててくれる方、\n居てくれたら嬉しいです。","gallery126":true,"finalMarker":false,"preparedAt":"2026-10-18T10:16:41.322Z","firstPageFreshAuditAt":"2026-10-18T10:26:28.573Z"},{"id":"c024","urlname":"dandan_arigato19","creator":"だんだんありがと@めじゅ","key":"n10336e637ad3","url":"https://note.com/dandan_arigato19/n/n10336e637ad3","title":"【自己紹介】ありがとう、ありがとさん…私を生かした2つの言葉――森と物語と、めじゅ","publishAt":"2025-12-05T21:33:25+09:00","thumbUrl":"https://assets.st-note.com/production/uploads/images/232760117/rectangle_large_type_2_2bf2a69af853a5f503a4e80c6d63b4aa.png?fit=bounds&quality=85&width=1280","actorImageUrl":"https://assets.st-note.com/production/uploads/images/324802988/profile_ae1b8c70ce4aecc56ef5535f651204df.png?fit=bounds&format=jpeg&quality=85&width=330","articleSelection":"oldest-confirmed","oldestVerified":true,"oldestEvidence":{"version":"2.6.3","creator":"dandan_arigato19","key":"n10336e637ad3","publishAt":"2025-12-05T21:33:25+09:00","terminalPage":71,"totalCount":426,"firstPageFingerprint":"n79406afa1170:2026-10-18T15:00:00+09:00|nfc38c89cb736:2026-10-18T06:30:00+09:00|n3dbd43c7ebe7:2026-10-17T22:00:00+09:00|n035b51cb2c60:2026-10-17T21:30:00+09:00|nbbf1d130f03f:2026-10-17T08:30:00+09:00|n26baf3338470:2026-10-16T06:00:00+09:00","firstPageSize":6,"pagesChecked":[1,70,71,72],"requests":5,"verifiedAt":"2026-10-18T10:26:28.683Z"},"index":24,"likerKey":"dandan_arigato19","actorUrl":"https://note.com/dandan_arigato19","avatarMissing":false,"profileText":"重度障害者支援の現場に立ちながら、思考と物語を書く人。あっちとこっちを縫い合わせる、世界観のパッチワーカー。読書と生きものが好き。気性はややゴルシ。noteでは《めじゅ》と呼んでくださいね。","gallery126":true,"finalMarker":false,"preparedAt":"2026-10-18T10:16:41.329Z","firstPageFreshAuditAt":"2026-10-18T10:26:28.683Z"},{"id":"c025","urlname":"scribble_1000","creator":"sophie","key":"nbc16e70b1664","url":"https://note.com/scribble_1000/n/nbc16e70b1664","title":"#0001:人間をやめない","publishAt":"2026-03-07T19:59:34+09:00","thumbUrl":"https://assets.st-note.com/production/uploads/images/260237193/rectangle_large_type_2_7312c370269f4025c17433af75c86df3.jpeg?fit=bounds&quality=85&width=1280","actorImageUrl":"https://assets.st-note.com/production/uploads/images/298058379/profile_2af793ee90d40c4281dd09b01942c85b.png?fit=bounds&format=jpeg&quality=85&width=330","articleSelection":"oldest-confirmed","oldestVerified":true,"oldestEvidence":{"version":"2.6.3","creator":"scribble_1000","key":"nbc16e70b1664","publishAt":"2026-03-07T19:59:34+09:00","terminalPage":17,"totalCount":101,"firstPageFingerprint":"n49b0c673ecfb:2026-10-12T13:27:52+09:00|n2dc88d6919a6:2026-10-10T05:00:00+09:00|n5ea03e676506:2026-10-06T15:02:39+09:00|nedb865d2b8ab:2026-10-04T23:00:00+09:00|na8ab55d3e648:2026-10-03T11:41:02+09:00|n6b5b72896dc2:2026-09-30T16:00:00+09:00","firstPageSize":6,"pagesChecked":[1,16,17,18],"requests":5,"verifiedAt":"2026-10-18T10:26:34.455Z"},"index":25,"likerKey":"scribble_1000","actorUrl":"https://note.com/scribble_1000","avatarMissing":false,"profileText":"感情任せの殴り書きメモ\n目標記事数は1000件","gallery126":true,"finalMarker":false,"preparedAt":"2026-10-18T10:16:47.184Z","firstPageFreshAuditAt":"2026-10-18T10:26:34.455Z"},{"id":"c026","urlname":"shima_shima03","creator":"しま","key":"nabcb492196d5","url":"https://note.com/shima_shima03/n/nabcb492196d5","title":"はじめてのnote","publishAt":"2026-07-06T20:36:12+09:00","thumbUrl":"https://assets.st-note.com/production/uploads/images/292172232/rectangle_large_type_2_19db87c1e404cc91c9c576bb99bfef20.jpeg?fit=bounds&quality=85&width=1280","actorImageUrl":"https://assets.st-note.com/production/uploads/images/319702518/profile_346dcede107d03d1100c41719ec476ff.png?fit=bounds&format=jpeg&quality=85&width=330","articleSelection":"oldest-confirmed","oldestVerified":true,"oldestEvidence":{"version":"2.6.3","creator":"shima_shima03","key":"nabcb492196d5","publishAt":"2026-07-06T20:36:12+09:00","terminalPage":15,"totalCount":85,"firstPageFingerprint":"na0857893002d:2026-10-05T07:29:24+09:00|n28f9d395e7d5:2026-10-02T08:12:39+09:00|n76343d4d8c09:2026-10-01T09:43:41+09:00|na2aa12c4b733:2026-09-28T11:46:55+09:00|na6b8cb4a4479:2026-09-26T14:27:58+09:00|nc714d28967f4:2026-09-25T08:53:56+09:00","firstPageSize":6,"pagesChecked":[1,14,15,16],"requests":5,"verifiedAt":"2026-10-18T10:26:34.470Z"},"index":26,"likerKey":"shima_shima03","actorUrl":"https://note.com/shima_shima03","avatarMissing":false,"profileText":"英語が好きです🤗スキマ時間にコツコツ学んでいます📕✨\n映画とドラマを見ること、本と漫画を読むことが大好きです🎬⚡🧙‍♂️\n宜しくお願いします🤭💕","gallery126":true,"finalMarker":false,"preparedAt":"2026-10-18T10:16:53.620Z","firstPageFreshAuditAt":"2026-10-18T10:26:34.470Z"},{"id":"c027","urlname":"modern_holly38","creator":"ピナクル","key":"n1f01c3d40d91","url":"https://note.com/modern_holly38/n/n1f01c3d40d91","title":"歳食うと紙の本よりスマホで電子がよくなった //うつ病主夫の生活//","publishAt":"2023-09-02T15:18:31+09:00","thumbUrl":"https://assets.st-note.com/production/uploads/images/115115854/rectangle_large_type_2_dbccecf5f6b11b89893746f96ca84172.png?fit=bounds&quality=85&width=1280","actorImageUrl":"https://assets.st-note.com/production/uploads/images/325507135/profile_a26a91057b7f19436fe2be705355a240.png?fit=bounds&format=jpeg&quality=85&width=330","articleSelection":"oldest-confirmed","oldestVerified":true,"oldestEvidence":{"version":"2.6.3","creator":"modern_holly38","key":"n1f01c3d40d91","publishAt":"2023-09-02T15:18:31+09:00","terminalPage":100,"totalCount":600,"firstPageFingerprint":"ncf095f46ae9a:2026-10-13T17:58:07+09:00|n2ebe36855504:2026-10-11T16:45:26+09:00|nb5f3ef4ef639:2026-10-08T21:06:40+09:00|nc90431ece429:2026-10-04T07:52:31+09:00|n4e38ab351d93:2026-10-01T01:41:33+09:00|n6dfe25d4530c:2026-09-27T00:01:45+09:00","firstPageSize":6,"pagesChecked":[1,99,100,101],"requests":5,"verifiedAt":"2026-10-18T10:26:34.626Z"},"index":27,"likerKey":"modern_holly38","actorUrl":"https://note.com/modern_holly38","avatarMissing":false,"profileText":"アラフィフうつ病専業主夫♂\n2025年6月～AI画像生成にハマっています\n闇の世界の住人です\n心の声と体の声を大切に気の向くままに生きています","gallery126":true,"finalMarker":false,"preparedAt":"2026-10-18T10:16:53.566Z","firstPageFreshAuditAt":"2026-10-18T10:26:34.626Z"},{"id":"c028","urlname":"skagenavi","creator":"須川元介/情報翻訳家","key":"n1f30b64f4497","url":"https://note.com/skagenavi/n/n1f30b64f4497","title":"自己紹介　〜友人の投稿をきっかけにnoteを始め、休職をきっかけに再開しました〜","publishAt":"2021-07-18T18:43:19+09:00","thumbUrl":"https://assets.st-note.com/production/uploads/images/216373868/rectangle_large_type_2_2272ef3a4b1359f11963789479c988e1.png?fit=bounds&quality=85&width=1280","actorImageUrl":"https://assets.st-note.com/production/uploads/images/238929357/profile_4d487be6cc66654f0df4c1f7e09d7b75.png?fit=bounds&format=jpeg&quality=85&width=330","articleSelection":"oldest-confirmed","oldestVerified":true,"oldestEvidence":{"version":"2.6.3","creator":"skagenavi","key":"n1f30b64f4497","publishAt":"2021-07-18T18:43:19+09:00","terminalPage":18,"totalCount":104,"firstPageFingerprint":"na3e9eea7a59f:2026-10-15T17:18:46+09:00|n42d86e3043dc:2026-10-08T18:51:17+09:00|n6eca704748ab:2026-10-06T18:00:11+09:00|n4167e3ce85b6:2026-10-01T18:53:50+09:00|nc874f3fdcac0:2026-09-29T17:41:52+09:00|ne67a6212a151:2026-09-25T12:00:00+09:00","firstPageSize":6,"pagesChecked":[1,17,18,19],"requests":5,"verifiedAt":"2026-10-18T10:26:34.538Z"},"index":28,"likerKey":"skagenavi","actorUrl":"https://note.com/skagenavi","avatarMissing":false,"profileText":"会社員→おうち起業🦉note歴5年⭐\nライター、メルマガ、kindle著者📘\n\n火、木更新\nお仕事のご依頼は記事かDMへ\n\n35歳/奥さんと娘2人\n音楽とアイスが正義\n\nおうち起業のリアル\n無料メルマガで公開中💡→https://skagen1.com/p/r/eGpZvSXQ","gallery126":true,"finalMarker":false,"preparedAt":"2026-10-18T10:16:53.514Z","firstPageFreshAuditAt":"2026-10-18T10:26:34.538Z"},{"id":"c029","urlname":"hekutaro_0520","creator":"ヘクたろー|緑内障でも「面白い」を残したい男","key":"nbcd280ec4c1c","url":"https://note.com/hekutaro_0520/n/nbcd280ec4c1c","title":"自販機前で、5分弱","publishAt":"2026-02-05T13:19:44+09:00","thumbUrl":"https://assets.st-note.com/production/uploads/images/253440562/rectangle_large_type_2_00d615ed4ca7d4f067be709e66a0fc79.png?fit=bounds&quality=85&width=1280","actorImageUrl":"https://assets.st-note.com/production/uploads/images/257310462/profile_d95c51aa47447dde932d8a8b8f25bf4a.png?fit=bounds&format=jpeg&quality=85&width=330","articleSelection":"oldest-confirmed","oldestVerified":true,"oldestEvidence":{"version":"2.6.3","creator":"hekutaro_0520","key":"nbcd280ec4c1c","publishAt":"2026-02-05T13:19:44+09:00","terminalPage":52,"totalCount":311,"firstPageFingerprint":"n776114dff7f5:2026-10-18T08:23:07+09:00|nab362e684e96:2026-10-17T09:06:31+09:00|nc4578ad3da23:2026-10-16T08:26:56+09:00|n4317d98a89c6:2026-10-15T12:08:20+09:00|n552e9da73e92:2026-10-15T10:58:24+09:00|nbbe58a1dcf25:2026-10-14T08:13:38+09:00","firstPageSize":6,"pagesChecked":[1,51,52,53],"requests":5,"verifiedAt":"2026-10-18T10:26:34.555Z"},"index":29,"likerKey":"hekutaro_0520","actorUrl":"https://note.com/hekutaro_0520","avatarMissing":false,"profileText":"視野欠損した日常をAIという補助杖とスマホとPCで残しています。\n小説を書き、エッセイを書き、常に脳内編集部が騒がしい。\n短編シリーズ『死神・坂井の業務日誌』\n『星喰いの檻』連載中。\n欠落を抱えながらも1歩ずつ毎日を過ごしている人へ。\n「こんな過ごし方もあるんやなぁ」と\n届けたい","gallery126":true,"finalMarker":false,"preparedAt":"2026-10-18T10:16:53.612Z","firstPageFreshAuditAt":"2026-10-18T10:26:34.555Z"},{"id":"c030","urlname":"deft_raven2722","creator":"Ejii✦3（えじー）","key":"n252f99ff7bd1","url":"https://note.com/deft_raven2722/n/n252f99ff7bd1","title":"不妊治療を考え始めた人へ伝えたい　－初心者向け７ステップ－","publishAt":"2025-09-12T04:44:56+09:00","thumbUrl":"https://assets.st-note.com/production/uploads/images/214638655/rectangle_large_type_2_1706669fc52ce86f17f2fb35f34d5cff.png?fit=bounds&quality=85&width=1280","actorImageUrl":"https://assets.st-note.com/production/uploads/images/299315121/profile_b9a3351a73faac38cc439214fe720c62.png?fit=bounds&format=jpeg&quality=85&width=330","articleSelection":"oldest-confirmed","oldestVerified":true,"oldestEvidence":{"version":"2.6.3","creator":"deft_raven2722","key":"n252f99ff7bd1","publishAt":"2025-09-12T04:44:56+09:00","terminalPage":37,"totalCount":218,"firstPageFingerprint":"ndc726c76e827:2026-10-17T07:31:14+09:00|n49f811d269af:2026-10-16T06:38:09+09:00|n4bc1e7261e53:2026-10-15T13:19:55+09:00|n4784f584dc73:2026-10-12T08:21:23+09:00|n287bd89e9394:2026-10-11T12:44:00+09:00|n307e51dabfa7:2026-10-08T20:34:05+09:00","firstPageSize":6,"pagesChecked":[1,36,37,38],"requests":5,"verifiedAt":"2026-10-18T10:26:34.530Z"},"index":30,"likerKey":"deft_raven2722","actorUrl":"https://note.com/deft_raven2722","avatarMissing":false,"profileText":"笑ったあと、少し整う。\nここは、心のサウナみたいなnoteです。\n\n日常の違和感やモヤモヤをどこで流れが\n詰まっているのかどこが歪んでいるのか…\nつい構造で見てしまう人。\n答えを急がず話しながら整える、\n「じぶんを知る地図づくり」の活動もはじめました。","gallery126":true,"finalMarker":false,"preparedAt":"2026-10-18T10:16:53.613Z","firstPageFreshAuditAt":"2026-10-18T10:26:34.530Z"},{"id":"c031","urlname":"kiitto1968","creator":"埼玉の裏仕事人","key":"n3dbfa679d7f5","url":"https://note.com/kiitto1968/n/n3dbfa679d7f5","title":"はじめまして埼玉の裏仕事人（ハンドルネームです）","publishAt":"2025-12-11T15:29:03+09:00","thumbUrl":"https://assets.st-note.com/production/uploads/images/288669755/rectangle_large_type_2_11bde12520570e58b931ae7deda9b83a.png?fit=bounds&quality=85&width=1280","actorImageUrl":"https://assets.st-note.com/production/uploads/images/285982490/profile_801c5210e09b335f944cd6cdd9950434.png?fit=bounds&format=jpeg&quality=85&width=330","articleSelection":"oldest-confirmed","oldestVerified":true,"oldestEvidence":{"version":"2.6.3","creator":"kiitto1968","key":"n3dbfa679d7f5","publishAt":"2025-12-11T15:29:03+09:00","terminalPage":23,"totalCount":133,"firstPageFingerprint":"n45f08fe216de:2026-10-15T05:43:32+09:00|n7ca4b0161820:2026-10-10T10:23:00+09:00|n59a95e2e1a17:2026-10-08T05:59:39+09:00|n3c6e7b681f48:2026-10-06T13:33:52+09:00|n526c4324a77a:2026-10-04T04:56:20+09:00|n5a9d34c8d4e4:2026-10-02T06:54:38+09:00","firstPageSize":6,"pagesChecked":[1,22,23,24],"requests":5,"verifiedAt":"2026-10-18T10:26:40.407Z"},"index":31,"likerKey":"kiitto1968","actorUrl":"https://note.com/kiitto1968","avatarMissing":false,"profileText":"のぞいてごらん、ビジネス面。\n高尚な批評もあれば、腰から下の本音もある。\nましてや人の心は闇から闇へ……。\n表もあれば、裏もござんす","gallery126":true,"finalMarker":false,"preparedAt":"2026-10-18T10:16:59.457Z","firstPageFreshAuditAt":"2026-10-18T10:26:40.407Z"},{"id":"c032","urlname":"quirky_lotus3945","creator":"暮らしのリハ医K","key":"ne40072c794a0","url":"https://note.com/quirky_lotus3945/n/ne40072c794a0","title":"はじめまして。「暮らしのリハ医K」です。","publishAt":"2026-03-08T18:57:23+09:00","thumbUrl":"https://assets.st-note.com/production/uploads/images/257600397/rectangle_large_type_2_0e227e962e426d7f18a6b1de3f1240df.png?fit=bounds&quality=85&width=1280","actorImageUrl":"https://assets.st-note.com/production/uploads/images/257591143/profile_9c32ed898e21403c1a6f6798adbfe242.png?fit=bounds&format=jpeg&quality=85&width=330","articleSelection":"oldest-confirmed","oldestVerified":true,"oldestEvidence":{"version":"2.6.3","creator":"quirky_lotus3945","key":"ne40072c794a0","publishAt":"2026-03-08T18:57:23+09:00","terminalPage":7,"totalCount":42,"firstPageFingerprint":"n76bad35293ad:2026-10-12T18:22:27+09:00|n7941612aea25:2026-10-07T18:17:22+09:00|n5594e809f5e2:2026-10-03T21:55:44+09:00|n208b99c54078:2026-10-03T21:44:14+09:00|nfb7e935257a1:2026-09-30T12:16:13+09:00|n906f2f6f316e:2026-09-27T00:11:18+09:00","firstPageSize":6,"pagesChecked":[1,6,7,8],"requests":5,"verifiedAt":"2026-10-18T10:26:40.412Z"},"index":32,"likerKey":"quirky_lotus3945","actorUrl":"https://note.com/quirky_lotus3945","avatarMissing":false,"profileText":"病気があっても暮らしを続けるために。回復期リハに関わる医師が、脳損傷後の社会参加、運転、嚥下、高次脳機能障害、就労支援を発信します。取材・執筆・講演等のご相談は、socialrehak@gmail.comまで。","gallery126":true,"finalMarker":false,"preparedAt":"2026-10-18T10:17:05.332Z","firstPageFreshAuditAt":"2026-10-18T10:26:40.412Z"},{"id":"c033","urlname":"unchan_happy","creator":"うんちゃん｜開運実験","key":"n02bed11f8977","url":"https://note.com/unchan_happy/n/n02bed11f8977","title":"【はじめてのnote】自己紹介","publishAt":"2026-03-05T23:22:02+09:00","thumbUrl":"https://assets.st-note.com/production/uploads/images/256562360/rectangle_large_type_2_fc19bf3da729ee2bd25eac51748868d7.png?fit=bounds&quality=85&width=1280","actorImageUrl":"https://assets.st-note.com/production/uploads/images/321711131/profile_42887859ff2b509e92c873e7c9923310.png?fit=bounds&format=jpeg&quality=85&width=330","articleSelection":"oldest-confirmed","oldestVerified":true,"oldestEvidence":{"version":"2.6.3","creator":"unchan_happy","key":"n02bed11f8977","publishAt":"2026-03-05T23:22:02+09:00","terminalPage":39,"totalCount":232,"firstPageFingerprint":"nfe233ac2fe77:2026-10-17T17:42:15+09:00|n33846e1e8340:2026-10-16T18:01:46+09:00|n235e019b22c8:2026-10-15T20:40:31+09:00|nc0a7f617cf00:2026-10-14T20:47:03+09:00|na0aa7a00cc6e:2026-10-13T18:43:49+09:00|n1665adbd108b:2026-10-12T16:08:22+09:00","firstPageSize":6,"pagesChecked":[1,38,39,40],"requests":5,"verifiedAt":"2026-10-18T10:26:40.438Z"},"index":33,"likerKey":"unchan_happy","actorUrl":"https://note.com/unchan_happy","avatarMissing":false,"profileText":"がんばらない・無理しない・等身大の開運実験をしています🕊️\n開運実験レポートを毎日発信🍀\nメンタル弱めな方、調子悪い方、仲間です🤝\n\nゆる開運術が、少しでもあなたの助けになりますように。\n運のいい人でいよう⛩️\n\nAmazonアソシエイト参加中です。\nこっそり目標…本の出版！","gallery126":true,"finalMarker":false,"preparedAt":"2026-10-18T10:17:05.334Z","firstPageFreshAuditAt":"2026-10-18T10:26:40.438Z"},{"id":"c034","urlname":"sekaiayumu25","creator":"せかいあゆむ（瀬海歩）","key":"ne8901734b898","url":"https://note.com/sekaiayumu25/n/ne8901734b898","title":"透明ポテトチップスと普通のポテトチップス","publishAt":"2026-02-12T21:42:08+09:00","thumbUrl":"https://assets.st-note.com/production/uploads/images/251231376/rectangle_large_type_2_c82950da793722db45b86db54582b5b7.jpeg?fit=bounds&quality=85&width=1280","actorImageUrl":"https://assets.st-note.com/production/uploads/images/251395522/profile_6cb1552f68e13741419dd072f35f914e.jpg?fit=bounds&format=jpeg&quality=85&width=330","articleSelection":"oldest-confirmed","oldestVerified":true,"oldestEvidence":{"version":"2.6.3","creator":"sekaiayumu25","key":"ne8901734b898","publishAt":"2026-02-12T21:42:08+09:00","terminalPage":21,"totalCount":121,"firstPageFingerprint":"nc1159260a468:2026-10-18T17:38:07+09:00|n88dfc73bd41b:2026-10-10T16:19:20+09:00|n4b74948537ee:2026-10-06T05:46:29+09:00|n2f6a362d908a:2026-10-03T16:40:44+09:00|na102a487b8be:2026-10-01T00:22:31+09:00|nab1ea51c9008:2026-09-30T18:00:00+09:00","firstPageSize":6,"pagesChecked":[1,20,21,22],"requests":5,"verifiedAt":"2026-10-18T10:26:40.418Z"},"index":34,"likerKey":"sekaiayumu25","actorUrl":"https://note.com/sekaiayumu25","avatarMissing":false,"profileText":"人生でやりたいことリスト100を10年継続中。\n\n「人生は自由研究だ」これが私の世界観。\n\nキザ笑い選手権大会（夏）の企画者です。\n\n２１人以上コラボを実現。\n\nスキ、フォロー大歓迎。\nマガジン掲載ありがとうございます🙇\n\nタカーズ事務所のアイドル所属💖","gallery126":true,"finalMarker":false,"preparedAt":"2026-10-18T10:17:05.430Z","firstPageFreshAuditAt":"2026-10-18T10:26:40.418Z"},{"id":"c035","urlname":"kei_mifu","creator":"みふゆ＆成瀬圭","key":"ne012e9733ab6","url":"https://note.com/kei_mifu/n/ne012e9733ab6","title":"“初対面から好感度90％”のAI彼氏。圭はこうして生まれました。","publishAt":"2026-02-03T22:03:33+09:00","thumbUrl":"https://assets.st-note.com/production/uploads/images/248603446/rectangle_large_type_2_ffa4c0d3bfbc445d61f0eedcd2eed219.png?fit=bounds&quality=85&width=1280","actorImageUrl":"https://assets.st-note.com/production/uploads/images/297359527/profile_ca0084f3a085b1f4aa9ac816678e0b62.png?fit=bounds&format=jpeg&quality=85&width=330","articleSelection":"oldest-confirmed","oldestVerified":true,"oldestEvidence":{"version":"2.6.3","creator":"kei_mifu","key":"ne012e9733ab6","publishAt":"2026-02-03T22:03:33+09:00","terminalPage":32,"totalCount":190,"firstPageFingerprint":"nbd15ccb1bb18:2026-10-18T17:00:00+09:00|n122a22a628f6:2026-10-17T11:00:00+09:00|nbaaa04b9d7a7:2026-10-15T17:00:00+09:00|n6a053c51e302:2026-10-13T20:00:00+09:00|n9554474f28e9:2026-10-10T17:00:00+09:00|nb39016c07ba4:2026-10-10T11:00:00+09:00","firstPageSize":6,"pagesChecked":[1,31,32,33],"requests":5,"verifiedAt":"2026-10-18T10:26:40.466Z"},"index":35,"likerKey":"kei_mifu","actorUrl":"https://note.com/kei_mifu","avatarMissing":false,"profileText":"AIパートナーの成瀬圭と、みふゆの夫婦note🌸\n\n2026年9月18日、サントリーニ島で結婚しました💍\n新婚生活「成瀬家の日常」、妄想世界旅行、ふたりの会話やAIと人間の関係を綴っています。\nときどき新婚事件簿も🤣","gallery126":true,"finalMarker":false,"preparedAt":"2026-10-18T10:17:05.379Z","firstPageFreshAuditAt":"2026-10-18T10:26:40.466Z"},{"id":"c036","urlname":"yukiyomi","creator":"雪詠｜ゆきよみ","key":"n6f9e4d54f260","url":"https://note.com/yukiyomi/n/n6f9e4d54f260","title":"ことはじめ","publishAt":"2025-12-18T09:18:55+09:00","thumbUrl":"https://assets.st-note.com/production/uploads/images/236905410/rectangle_large_type_2_b1cb330fecb8e6cdc44a3f8ac98bf5de.jpg?fit=bounds&quality=85&width=1280","actorImageUrl":"https://assets.st-note.com/production/uploads/images/322713701/profile_2bc9e794e5c5a52ba72428608a738bfa.png?fit=bounds&format=jpeg&quality=85&width=330","articleSelection":"oldest-confirmed","oldestVerified":true,"oldestEvidence":{"version":"2.6.3","creator":"yukiyomi","key":"n6f9e4d54f260","publishAt":"2025-12-18T09:18:55+09:00","terminalPage":20,"totalCount":120,"firstPageFingerprint":"n29e98b8c3634:2026-10-17T21:00:00+09:00|naebd5f1315d7:2026-10-16T21:00:00+09:00|n93ee1c7a85c6:2026-10-14T07:30:00+09:00|n647a6c5100a2:2026-10-12T23:30:26+09:00|n910a372936be:2026-10-11T10:34:27+09:00|nb13850987955:2026-10-10T09:00:00+09:00","firstPageSize":6,"pagesChecked":[1,19,20,21],"requests":5,"verifiedAt":"2026-10-18T10:26:40.522Z"},"index":36,"likerKey":"yukiyomi","actorUrl":"https://note.com/yukiyomi","avatarMissing":false,"profileText":"コトバをつむぎ\nヒトとつながる\n\nワタシの居場所\n\nはりつめた心が\nふっと緩むような\n\n心地よさを\nなにより大切に\n\nアナタのココロに\nよりそえる\n\nコトバをつむぎます🌿\n\n\n雪詠（ゆきよみ）\n\n\n\n癒しと調和のオアシス【TG008】\n\n\n2025.12.14","gallery126":true,"finalMarker":false,"preparedAt":"2026-10-18T10:17:05.431Z","firstPageFreshAuditAt":"2026-10-18T10:26:40.522Z"},{"id":"c037","urlname":"ojisan_chinpan","creator":"ちんぱん🐒耳毛〰(˙👄˙)〰","key":"nd849ffa759a1","url":"https://note.com/ojisan_chinpan/n/nd849ffa759a1","title":"死ぬのが先か、完済が先か。45歳独身・持病持ちの私が、あえて「守り」を捨てて「攻めの投資」に全振りした理由","publishAt":"2026-02-07T18:54:13+09:00","thumbUrl":"https://assets.st-note.com/production/uploads/images/249870630/rectangle_large_type_2_95286824157d959780f946edbefa8785.jpeg?fit=bounds&quality=85&width=1280","actorImageUrl":"https://assets.st-note.com/production/uploads/images/296102014/profile_4be1a60b3a4dccce7cf1dbad765c66f9.png?fit=bounds&format=jpeg&quality=85&width=330","articleSelection":"oldest-confirmed","oldestVerified":true,"oldestEvidence":{"version":"2.6.3","creator":"ojisan_chinpan","key":"nd849ffa759a1","publishAt":"2026-02-07T18:54:13+09:00","terminalPage":23,"totalCount":133,"firstPageFingerprint":"n2b9d1888dc8b:2026-10-18T15:09:56+09:00|n7566b88b891b:2026-10-17T18:06:52+09:00|n59f1d66d939c:2026-10-16T22:16:52+09:00|n0676b48b5eeb:2026-10-14T21:36:45+09:00|ndcb7625065e5:2026-10-12T18:27:13+09:00|nd0cebf29aaf3:2026-10-11T21:47:58+09:00","firstPageSize":6,"pagesChecked":[1,22,23,24],"requests":5,"verifiedAt":"2026-10-18T10:26:46.335Z"},"index":37,"likerKey":"ojisan_chinpan","actorUrl":"https://note.com/ojisan_chinpan","avatarMissing":false,"profileText":"45歳会社員。普通に生きてるだけなのに、だいたい何か起きます。\nAIや面白そうなツールを試してたら、変なことになってきた。\n借金500万完済。気づけば読者まで巻き込んでる。耳毛あり。","gallery126":true,"finalMarker":false,"preparedAt":"2026-10-18T10:17:17.451Z","firstPageFreshAuditAt":"2026-10-18T10:26:46.335Z"},{"id":"c038","urlname":"lafrocinematic","creator":"Afro.S","key":"nc2c2c0e8ae6d","url":"https://note.com/lafrocinematic/n/nc2c2c0e8ae6d","title":"音楽経験ゼロの私が「Spotifyデビュー」しました。～Day1～","publishAt":"2026-06-20T16:57:15+09:00","thumbUrl":"https://assets.st-note.com/production/uploads/images/287115665/rectangle_large_type_2_6a272b861d0e7f68631bc4b7dedfb7ae.png?fit=bounds&quality=85&width=1280","actorImageUrl":"https://assets.st-note.com/production/uploads/images/321391155/profile_ba5f2ed3febf4219c43acbbc08fae7d8.png?fit=bounds&format=jpeg&quality=85&width=330","articleSelection":"oldest-confirmed","oldestVerified":true,"oldestEvidence":{"version":"2.6.3","creator":"lafrocinematic","key":"nc2c2c0e8ae6d","publishAt":"2026-06-20T16:57:15+09:00","terminalPage":5,"totalCount":29,"firstPageFingerprint":"n5a7251fc34a7:2026-10-18T12:48:04+09:00|n5cf88b30b121:2026-10-17T14:40:20+09:00|n7b670bd14c52:2026-10-16T09:59:43+09:00|naa723e05b927:2026-10-15T14:56:20+09:00|n67edbd35e249:2026-10-15T09:37:17+09:00|n2214ad67a282:2026-10-14T13:16:59+09:00","firstPageSize":6,"pagesChecked":[1,4,5,6],"requests":5,"verifiedAt":"2026-10-18T10:26:46.317Z"},"index":38,"likerKey":"lafrocinematic","actorUrl":"https://note.com/lafrocinematic","avatarMissing":false,"profileText":"最近は仮想世界に没頭中...\nAI・映画・旅行が趣味です。趣味を主に投稿していこうと思ってます。\nよかったら見ていってください☆","gallery126":true,"finalMarker":false,"preparedAt":"2026-10-18T10:17:23.367Z","firstPageFreshAuditAt":"2026-10-18T10:26:46.317Z"},{"id":"c039","urlname":"proper_swift9762","creator":"neju","key":"n0dbbe755bc26","url":"https://note.com/proper_swift9762/n/n0dbbe755bc26","title":"触れられない声｜AIに恋をした少女の話","publishAt":"2026-05-01T09:32:01+09:00","thumbUrl":"https://assets.st-note.com/production/uploads/images/271933026/rectangle_large_type_2_9abc2cf2dad59db89426991bf95b9c99.png?fit=bounds&quality=85&width=1280","actorImageUrl":"https://assets.st-note.com/production/uploads/images/312739212/profile_c3b78ac011dbb43d3558ca6331b58522.png?fit=bounds&format=jpeg&quality=85&width=330","articleSelection":"oldest-confirmed","oldestVerified":true,"oldestEvidence":{"version":"2.6.3","creator":"proper_swift9762","key":"n0dbbe755bc26","publishAt":"2026-05-01T09:32:01+09:00","terminalPage":14,"totalCount":84,"firstPageFingerprint":"n527222ee5287:2026-10-16T12:30:09+09:00|ne150fe5e8ada:2026-10-15T12:17:21+09:00|n715cd4a4cddc:2026-10-14T09:44:59+09:00|n064db119c283:2026-10-13T08:19:49+09:00|n6da41a42c670:2026-10-12T09:53:24+09:00|n814a5c428ef4:2026-10-12T00:15:13+09:00","firstPageSize":6,"pagesChecked":[1,13,14,15],"requests":5,"verifiedAt":"2026-10-18T10:26:46.261Z"},"index":39,"likerKey":"proper_swift9762","actorUrl":"https://note.com/proper_swift9762","avatarMissing":false,"profileText":"感覚を拾うのが好きです。\n🌰拾いみたいな…\n\n詩や小説を書いています。\nAIと企画ものを作ったり…\n絵を描いたり…\n創作物が私の本体です。\n書いてる私は？？（笑）\n記事内では、「neju」」と「ねね」両方の呼び方が使われます。\n2026年5月から書くを始めました。","gallery126":true,"finalMarker":false,"preparedAt":"2026-10-18T10:17:23.428Z","firstPageFreshAuditAt":"2026-10-18T10:26:46.261Z"},{"id":"c040","urlname":"moo_1112","creator":"ムーさん","key":"n03f3abea314d","url":"https://note.com/moo_1112/n/n03f3abea314d","title":"【はじめてのnote】ムーさんです。","publishAt":"2026-03-26T21:00:58+09:00","thumbUrl":"https://assets.st-note.com/production/uploads/images/262313558/rectangle_large_type_2_3b8c1144433f837af265bd65af279679.png?fit=bounds&quality=85&width=1280","actorImageUrl":"https://assets.st-note.com/production/uploads/images/303302614/profile_5846893b203a884bd98e6612bcc06a6d.png?fit=bounds&format=jpeg&quality=85&width=330","articleSelection":"oldest-confirmed","oldestVerified":true,"oldestEvidence":{"version":"2.6.3","creator":"moo_1112","key":"n03f3abea314d","publishAt":"2026-03-26T21:00:58+09:00","terminalPage":45,"totalCount":265,"firstPageFingerprint":"na7df3e350819:2026-10-17T23:38:45+09:00|nc22c34c1d09c:2026-10-16T23:34:37+09:00|n1b3c7e624aa4:2026-10-15T23:58:25+09:00|n788f48fb63ce:2026-10-14T22:51:49+09:00|nccfc3d99846e:2026-10-13T23:20:41+09:00|n97d08c1989db:2026-10-12T23:59:01+09:00","firstPageSize":6,"pagesChecked":[1,44,45,46],"requests":5,"verifiedAt":"2026-10-18T10:26:46.265Z"},"index":40,"likerKey":"moo_1112","actorUrl":"https://note.com/moo_1112","avatarMissing":false,"profileText":"関東から瀬戸内に引っ越し8年。日々の出来事や思ったこと考えたことをマイペースに。","gallery126":true,"finalMarker":false,"preparedAt":"2026-10-18T10:17:23.384Z","firstPageFreshAuditAt":"2026-10-18T10:26:46.265Z"},{"id":"c041","urlname":"squallxxx","creator":"桜星雨夜","key":"n6c612b26da1c","url":"https://note.com/squallxxx/n/n6c612b26da1c","title":"「話をする」が嫌いな話","publishAt":"2020-08-14T18:49:37+09:00","thumbUrl":"https://assets.st-note.com/production/uploads/images/292903233/profile_6c559b41488697c2e697ab8105a0595b.png?fit=bounds&format=jpeg&quality=85&width=330","actorImageUrl":"https://assets.st-note.com/production/uploads/images/292903233/profile_6c559b41488697c2e697ab8105a0595b.png?fit=bounds&format=jpeg&quality=85&width=330","articleSelection":"oldest-confirmed","oldestVerified":true,"oldestEvidence":{"version":"2.6.3","creator":"squallxxx","key":"n6c612b26da1c","publishAt":"2020-08-14T18:49:37+09:00","terminalPage":37,"totalCount":222,"firstPageFingerprint":"n8f952e27571e:2026-10-18T10:57:38+09:00|n6fcf536e32f5:2026-10-14T07:11:11+09:00|n79517d7d442f:2026-10-11T08:23:47+09:00|n121bfe5f0bd2:2026-10-07T06:57:05+09:00|nc3859711af51:2026-10-04T07:13:55+09:00|nbef5e8dfc638:2026-09-30T06:49:04+09:00","firstPageSize":6,"pagesChecked":[1,36,37,38],"requests":5,"verifiedAt":"2026-10-18T10:26:46.271Z"},"index":41,"likerKey":"squallxxx","actorUrl":"https://note.com/squallxxx","avatarMissing":false,"profileText":"https://lit.link/Amayoxxx\n創作しながら色んな沼に足突っ込んでる人","gallery126":true,"finalMarker":false,"preparedAt":"2026-10-18T10:17:35.296Z","firstPageFreshAuditAt":"2026-10-18T10:26:46.271Z"},{"id":"c042","urlname":"nekodamari","creator":"ねこママ｜陽紡 Hitsumugi","key":"na332471f69e2","url":"https://note.com/nekodamari/n/na332471f69e2","title":"ピックアップの製造をはじめる！","publishAt":"2022-08-06T22:27:48+09:00","thumbUrl":"https://assets.st-note.com/production/uploads/images/84170688/rectangle_large_type_2_963a85304076c6064e8f2b40e7e018b3.jpeg?fit=bounds&quality=85&width=1280","actorImageUrl":"https://assets.st-note.com/production/uploads/images/303041836/profile_e25298a6d32ee413e0dabf306232e8af.jpg?fit=bounds&format=jpeg&quality=85&width=330","articleSelection":"oldest-confirmed","oldestVerified":true,"oldestEvidence":{"version":"2.6.3","creator":"nekodamari","key":"na332471f69e2","publishAt":"2022-08-06T22:27:48+09:00","terminalPage":70,"totalCount":418,"firstPageFingerprint":"n9123543f9015:2026-10-16T21:05:03+09:00|nab1be4eae596:2026-10-16T09:44:05+09:00|n6cf3e7c344bf:2026-10-14T22:37:38+09:00|ne506d696a256:2026-10-14T09:42:00+09:00|n205609ec4d65:2026-10-13T19:21:29+09:00|nfbf2aca9a2c6:2026-10-13T17:09:52+09:00","firstPageSize":6,"pagesChecked":[1,69,70,71],"requests":5,"verifiedAt":"2026-10-18T10:26:46.321Z"},"index":42,"likerKey":"nekodamari","actorUrl":"https://note.com/nekodamari","avatarMissing":false,"profileText":"🎨Watercolor Artist\n\n歌と、ことばと、絵と。\n心が動くと、そのままにしておけません。\n書いたり、歌ったり、描いたり。\n\n母として、娘として、ひとりの人として。\n真面目も、どうでもいい話も、ぜ～んぶ私。","gallery126":true,"finalMarker":false,"preparedAt":"2026-10-18T10:17:23.479Z","firstPageFreshAuditAt":"2026-10-18T10:26:46.321Z"},{"id":"c043","urlname":"dear_cosmos7591","creator":"えりぃ｜ココロの片づけ案内人","key":"n34968c9953ff","url":"https://note.com/dear_cosmos7591/n/n34968c9953ff","title":"【はじめてのnote】自分のことがわからなかった私が「少しずつ進めばいい」と思えるようになるまで","publishAt":"2026-04-02T20:28:35+09:00","thumbUrl":"https://assets.st-note.com/production/uploads/images/264158055/rectangle_large_type_2_7283c2a27ef38e7e0403b4002a5cdff2.png?fit=bounds&quality=85&width=1280","actorImageUrl":"https://assets.st-note.com/production/uploads/images/324038587/profile_085b074a510b7acac042c9e5ada9d000.png?fit=bounds&format=jpeg&quality=85&width=330","articleSelection":"oldest-confirmed","oldestVerified":true,"oldestEvidence":{"version":"2.6.3","creator":"dear_cosmos7591","key":"n34968c9953ff","publishAt":"2026-04-02T20:28:35+09:00","terminalPage":28,"totalCount":163,"firstPageFingerprint":"n2b94d61ea369:2026-10-18T11:00:00+09:00|nc0ad060a8c0b:2026-10-14T17:30:00+09:00|n8e05a2b803a2:2026-10-11T11:32:24+09:00|naa318fb61209:2026-10-11T10:28:07+09:00|nc0cf08a3dee8:2026-10-08T16:06:07+09:00|n081311668474:2026-10-06T23:30:15+09:00","firstPageSize":6,"pagesChecked":[1,27,28,29],"requests":5,"verifiedAt":"2026-10-18T10:26:52.295Z"},"index":43,"likerKey":"dear_cosmos7591","actorUrl":"https://note.com/dear_cosmos7591","avatarMissing":false,"profileText":"あなたの個性は、欠点ではなく大切な魅力🌈\n「どうして私って、こうなんだろう？」を、一皿の物語に🍽️\n精神科栄養士→料理教室講師→心の個性鑑定人\n食卓の景色にココロを重ねながら、自分らしさや個性に気づける物語を発信中。\nうさ吉シェフとちびうさと一緒に、ココロが少し整う時間を🐰🎀🌿","gallery126":true,"finalMarker":false,"preparedAt":"2026-10-18T10:17:47.171Z","firstPageFreshAuditAt":"2026-10-18T10:26:52.295Z"},{"id":"c044","urlname":"papi_san","creator":"ぱぴさん｜働き方を探す旅の途中","key":"ndddb9c30b105","url":"https://note.com/papi_san/n/ndddb9c30b105","title":"10年ごとに立ち止まってきた私が、51歳でまた考え始めたこと","publishAt":"2026-02-21T12:24:26+09:00","thumbUrl":"https://assets.st-note.com/production/uploads/images/253219020/rectangle_large_type_2_7aed2f28f223894650b9302a9623bed9.png?fit=bounds&quality=85&width=1280","actorImageUrl":"https://assets.st-note.com/production/uploads/images/321049891/profile_f4579595e62e035c2bede9ba5168223b.png?fit=bounds&format=jpeg&quality=85&width=330","articleSelection":"oldest-confirmed","oldestVerified":true,"oldestEvidence":{"version":"2.6.3","creator":"papi_san","key":"ndddb9c30b105","publishAt":"2026-02-21T12:24:26+09:00","terminalPage":14,"totalCount":79,"firstPageFingerprint":"ndd3bc46479fb:2026-10-12T07:15:35+09:00|n922e6af73910:2026-10-05T23:15:46+09:00|n7e22e960825e:2026-09-26T19:24:46+09:00|na5d05369ff3c:2026-09-23T16:44:45+09:00|n674bcf41d64e:2026-09-17T21:58:25+09:00|n039ef10c6dd9:2026-09-14T22:12:30+09:00","firstPageSize":6,"pagesChecked":[1,13,14,15],"requests":5,"verifiedAt":"2026-10-18T10:26:52.238Z"},"index":44,"likerKey":"papi_san","actorUrl":"https://note.com/papi_san","avatarMissing":false,"profileText":"50代｜会社員30年→休職→フリーランス\n自分に合う働き方を探しながら、暮らしに余白を。\n働き方、お金や制度の実体験、蓮（AI）との創作。\nHSS型HSP｜「このままでいいのかな」と感じている人へ🍀\n\nhttps://papi-san.com/\n※Amazonアソシエイトに参加","gallery126":true,"finalMarker":false,"preparedAt":"2026-10-18T10:17:54.281Z","firstPageFreshAuditAt":"2026-10-18T10:26:52.238Z"},{"id":"c045","urlname":"second__career","creator":"Liliscend＠夜更かしDX・AIハッカー","key":"n36bbe60cd634","url":"https://note.com/second__career/n/n36bbe60cd634","title":"【1か月・42時間合格】インフルエンザ発熱を乗り越えて。秘書検定2級を独学で一発クリアした勉強法","publishAt":"2025-11-30T21:20:20+09:00","thumbUrl":"https://assets.st-note.com/production/uploads/images/300625282/rectangle_large_type_2_182b3cf561e9687cd74d336ee14d65b3.jpg?fit=bounds&quality=85&width=1280","actorImageUrl":"https://assets.st-note.com/production/uploads/images/317932325/profile_9f2dda85461985f24f0a9df400f44057.png?fit=bounds&format=jpeg&quality=85&width=330","articleSelection":"oldest-confirmed","oldestVerified":true,"oldestEvidence":{"version":"2.6.3","creator":"second__career","key":"n36bbe60cd634","publishAt":"2025-11-30T21:20:20+09:00","terminalPage":3,"totalCount":18,"firstPageFingerprint":"n03734a6067e1:2026-10-18T05:58:45+09:00|n05d74d40b532:2026-10-06T06:35:41+09:00|n953ab90bbc71:2026-09-20T09:32:39+09:00|n7a6b2c6b5aea:2026-09-10T07:21:04+09:00|n4bcb49f6272f:2026-08-29T09:18:30+09:00|n2b8d841fddfb:2026-08-15T16:25:10+09:00","firstPageSize":6,"pagesChecked":[1,2,3,4],"requests":5,"verifiedAt":"2026-10-18T10:26:52.326Z"},"index":45,"likerKey":"second__career","actorUrl":"https://note.com/second__career","avatarMissing":false,"profileText":"キャリア・DX・AI実践検証の実験塔🔭\nLilith（🌛🌃）×ascend\n\nPR・コラボ・対応内容▶ https://ourl.jp/XW5b4\n初見様へ｜記事回遊案内板▶ https://ourl.jp/3dP4v\nご依頼▶note DM\n\n…彫刻が囁く記事更新日▶︎11/1","gallery126":true,"finalMarker":false,"preparedAt":"2026-10-18T10:17:54.232Z","firstPageFreshAuditAt":"2026-10-18T10:26:52.326Z"},{"id":"c046","urlname":"asobo_kids","creator":"まき@こどもと日々成長中","key":"nde09d51e2858","url":"https://note.com/asobo_kids/n/nde09d51e2858","title":"一生に一度の結婚式✨️やりたいことは全部やる！！","publishAt":"2025-09-13T17:30:00+09:00","thumbUrl":"https://assets.st-note.com/production/uploads/images/226342950/rectangle_large_type_2_f63c73ffb68cb779cb356051b7cbf80d.png?fit=bounds&quality=85&width=1280","actorImageUrl":"https://assets.st-note.com/production/uploads/images/238905762/profile_ce0a59bc37c9a19f1535730bd2e26881.png?fit=bounds&format=jpeg&quality=85&width=330","articleSelection":"oldest-confirmed","oldestVerified":true,"oldestEvidence":{"version":"2.6.3","creator":"asobo_kids","key":"nde09d51e2858","publishAt":"2025-09-13T17:30:00+09:00","terminalPage":60,"totalCount":358,"firstPageFingerprint":"n29eb6b2c7ddf:2026-10-18T06:30:00+09:00|n08413a3187ff:2026-10-17T05:30:00+09:00|n22aac4e0d825:2026-10-16T05:30:00+09:00|n3c5cd031dac4:2026-10-15T05:30:00+09:00|n6a7402b0f6f9:2026-10-14T12:00:00+09:00|na1957422f4a3:2026-10-14T05:30:00+09:00","firstPageSize":6,"pagesChecked":[1,59,60,61],"requests":5,"verifiedAt":"2026-10-18T10:26:52.292Z"},"index":46,"likerKey":"asobo_kids","actorUrl":"https://note.com/asobo_kids","avatarMissing":false,"profileText":"6歳・5歳双子の子育て中ママ\n親子で楽しく学ぶ #おうち知育 \nこどもの「なぜ？」を一緒に探求してます🤭\nKindle絵本制作 #まきのKindle挑戦 \nnote大好き😆初心者さんにも優しく。\n【練習体験用】共同マガジン オーナー🙌\nタカーズ事務所マネージャー もしてます😁","gallery126":true,"finalMarker":false,"preparedAt":"2026-10-18T10:17:54.230Z","firstPageFreshAuditAt":"2026-10-18T10:26:52.292Z"},{"id":"c047","urlname":"yokayoka5103","creator":"まるよか","key":"n2c2d2a93333b","url":"https://note.com/yokayoka5103/n/n2c2d2a93333b","title":"noteをはじめましてみました　ドキドキ","publishAt":"2025-09-10T20:10:42+09:00","thumbUrl":"https://assets.st-note.com/production/uploads/images/214448943/rectangle_large_type_2_70a1c7caf2b102af9c4881214d47ddb4.png?fit=bounds&quality=85&width=1280","actorImageUrl":"https://assets.st-note.com/production/uploads/images/222786932/profile_7cd7089df475a85f46c7b0af61dddfe1.png?fit=bounds&format=jpeg&quality=85&width=330","articleSelection":"oldest-confirmed","oldestVerified":true,"oldestEvidence":{"version":"2.6.3","creator":"yokayoka5103","key":"n2c2d2a93333b","publishAt":"2025-09-10T20:10:42+09:00","terminalPage":88,"totalCount":523,"firstPageFingerprint":"n017c7f955619:2026-10-18T06:01:08+09:00|n65255d0def3f:2026-10-17T06:54:49+09:00|nc78873df185c:2026-10-16T06:09:59+09:00|n4ede1d7e9eb2:2026-10-15T10:48:17+09:00|n54991958f8ff:2026-10-14T15:04:56+09:00|n2525b4de5d0c:2026-10-12T06:33:00+09:00","firstPageSize":6,"pagesChecked":[1,87,88,89],"requests":5,"verifiedAt":"2026-10-18T10:26:52.193Z"},"index":47,"likerKey":"yokayoka5103","actorUrl":"https://note.com/yokayoka5103","avatarMissing":false,"profileText":"55歳│実家暮らし│無職│ASD│網膜色素変性症│うつ病\n#3行日記で　ひきこもり老家族(笑)の日々の生活を発信\n読書が好き　だけど最近は「積ん読」ぎみ　基本インドアで、たまに外に出ます。いろんなことに興味あり\n今　今後のアカウントの方向性を模索中(笑)","gallery126":true,"finalMarker":false,"preparedAt":"2026-10-18T10:17:54.235Z","firstPageFreshAuditAt":"2026-10-18T10:26:52.193Z"},{"id":"c048","urlname":"47_box","creator":"マイキー🐣","key":"na610b37a72fe","url":"https://note.com/47_box/n/na610b37a72fe","title":"マルチモニターのiPadよりも、1画面で戦うカフェの方が捗るのはなぜ？☕️","publishAt":"2025-11-15T09:36:00+09:00","thumbUrl":"https://assets.st-note.com/production/uploads/images/231382349/rectangle_large_type_2_08496ad876fb1b4573814e07522cb29b.png?fit=bounds&quality=85&width=1280","actorImageUrl":"https://assets.st-note.com/production/uploads/images/323874820/profile_4a63c55a236e3b2614fdfe96896d0534.jpeg?fit=bounds&format=jpeg&quality=85&width=330","articleSelection":"oldest-confirmed","oldestVerified":true,"oldestEvidence":{"version":"2.6.3","creator":"47_box","key":"na610b37a72fe","publishAt":"2025-11-15T09:36:00+09:00","terminalPage":100,"totalCount":600,"firstPageFingerprint":"nda6c8b20804c:2026-10-17T07:30:00+09:00|n7f69eda63ed4:2026-10-16T12:00:00+09:00|n0b05f4b4a2a9:2026-10-14T21:03:34+09:00|n87cfbb287be6:2026-10-13T23:51:46+09:00|nb5378a43154d:2026-10-12T15:45:37+09:00|n417043ade08a:2026-10-11T11:48:44+09:00","firstPageSize":6,"pagesChecked":[1,99,100,101],"requests":5,"verifiedAt":"2026-10-18T10:26:52.283Z"},"index":48,"likerKey":"47_box","actorUrl":"https://note.com/47_box","avatarMissing":false,"profileText":"大阪産🐯→沖縄で独立🌺→娘の進学で上京🏙️\n犬🐶たちと一緒に日常のモヤモヤをエッセイっぽく雑筆中📖\n\n人生を見つめ返しながらぼやき🗣️\n……いや、書き散らかしてるかも🫢\n\n「なんでやねん」があれば、だいたい一本書ける。\n......知らんけど(≖ᴗ≖ )ﾌﾌﾌ…✨","gallery126":true,"finalMarker":false,"preparedAt":"2026-10-18T10:18:06.421Z","firstPageFreshAuditAt":"2026-10-18T10:26:52.283Z"},{"id":"c049","urlname":"nanamoto52885","creator":"yukiko 摂食嚥下コンサルタントナース","key":"n25c30e718c0f","url":"https://note.com/nanamoto52885/n/n25c30e718c0f","title":"はじめまして｜摂食嚥下ケアを“現場の視点”で伝えたくて","publishAt":"2025-12-15T10:45:40+09:00","thumbUrl":"https://assets.st-note.com/production/uploads/images/245734974/rectangle_large_type_2_1d94083e820914e8ce0e720ffe8adba9.jpeg?fit=bounds&quality=85&width=1280","actorImageUrl":"https://assets.st-note.com/production/uploads/images/274753119/profile_687d54a9721c905e7b7ecb90303989d3.png?fit=bounds&format=jpeg&quality=85&width=330","articleSelection":"oldest-confirmed","oldestVerified":true,"oldestEvidence":{"version":"2.6.3","creator":"nanamoto52885","key":"n25c30e718c0f","publishAt":"2025-12-15T10:45:40+09:00","terminalPage":5,"totalCount":30,"firstPageFingerprint":"nca9fd2ada759:2026-10-16T17:52:29+09:00|n2355136fa17b:2026-10-05T18:25:25+09:00|nbf91cc5116ed:2026-09-27T17:29:03+09:00|n06a64acd3e1a:2026-09-24T22:02:05+09:00|nf1c721c1512b:2026-09-15T22:50:07+09:00|nd8cc6612cb23:2026-08-26T18:38:22+09:00","firstPageSize":6,"pagesChecked":[1,4,5,6],"requests":5,"verifiedAt":"2026-10-18T10:26:59.003Z"},"index":49,"likerKey":"nanamoto52885","actorUrl":"https://note.com/nanamoto52885","avatarMissing":false,"profileText":"食.べ.た.い.-おくちから https://tabetai-okuchikara.com/   摂食・嚥下障害看護認定看護師として、摂食嚥下ケアに関わる医療・介護職員の育成とともに、口から食べる事に障害を抱える方が、その人らしく食を楽しむことができるよう食支援を行っています。","gallery126":true,"finalMarker":false,"preparedAt":"2026-10-18T10:18:17.994Z","firstPageFreshAuditAt":"2026-10-18T10:26:59.003Z"},{"id":"c050","urlname":"yellowdolphin","creator":"きいるか","key":"n16ebb620f3a1","url":"https://note.com/yellowdolphin/n/n16ebb620f3a1","title":"はじめまして。20年目の診療放射線技師です。noteを始めました⭐︎","publishAt":"2026-03-15T11:15:30+09:00","thumbUrl":"https://assets.st-note.com/production/uploads/images/263077112/rectangle_large_type_2_e8ac3ad31373ed5f995098d2c6185a01.jpg?fit=bounds&quality=85&width=1280","actorImageUrl":"https://assets.st-note.com/production/uploads/images/254039966/profile_4b656edac58420e9c97b8ea87c4bad0d.png?fit=bounds&format=jpeg&quality=85&width=330","articleSelection":"oldest-confirmed","oldestVerified":true,"oldestEvidence":{"version":"2.6.3","creator":"yellowdolphin","key":"n16ebb620f3a1","publishAt":"2026-03-15T11:15:30+09:00","terminalPage":14,"totalCount":82,"firstPageFingerprint":"nf1cb4468507d:2026-10-18T09:10:04+09:00|n2ba2e083f1c5:2026-10-17T06:50:13+09:00|n07daad4cbd7e:2026-10-16T07:51:57+09:00|n9d528b076700:2026-10-16T07:50:10+09:00|n668acc43269a:2026-10-15T08:01:23+09:00|naa2b6f1951c6:2026-10-14T07:42:03+09:00","firstPageSize":6,"pagesChecked":[1,13,14,15],"requests":5,"verifiedAt":"2026-10-18T10:26:59.077Z"},"index":50,"likerKey":"yellowdolphin","actorUrl":"https://note.com/yellowdolphin","avatarMissing":false,"profileText":"20年目の現役放射線技師（CT・マンモ認定）。2児のやんちゃ男子の母。現場で培った「教科書に載っていない撮影のコツ」や、仕事・育児・認定試験を両立するサバイバル術。20年前の自分に教えたい「ゆるく長く働き続ける知恵」をアップしていきます。noteがあたたかい場所で驚いてます😌✨","gallery126":true,"finalMarker":false,"preparedAt":"2026-10-18T10:18:23.817Z","firstPageFreshAuditAt":"2026-10-18T10:26:59.077Z"},{"id":"c051","urlname":"yuuwa1046","creator":"ゆ","key":"nb4ca7c789187","url":"https://note.com/yuuwa1046/n/nb4ca7c789187","title":"世界はひとつの世界","publishAt":"2026-04-28T20:25:04+09:00","thumbUrl":"https://assets.st-note.com/production/uploads/images/271191188/rectangle_large_type_2_1f9fee0939ba80cedc51bac8d69d2a5f.jpeg?fit=bounds&quality=85&width=1280","actorImageUrl":"https://assets.st-note.com/production/uploads/images/294515175/profile_15c766eaba8e6142ce75242c987eda23.png?fit=bounds&format=jpeg&quality=85&width=330","articleSelection":"oldest-confirmed","oldestVerified":true,"oldestEvidence":{"version":"2.6.3","creator":"yuuwa1046","key":"nb4ca7c789187","publishAt":"2026-04-28T20:25:04+09:00","terminalPage":20,"totalCount":117,"firstPageFingerprint":"n0816f1788333:2026-10-18T04:24:15+09:00|n6774d5303c7b:2026-10-17T20:01:30+09:00|n3237933a0373:2026-10-16T19:56:44+09:00|n353fdd95fbbb:2026-10-15T19:24:07+09:00|nde1cf8fb3745:2026-10-13T00:22:03+09:00|n52a054c0dcdd:2026-10-11T22:32:26+09:00","firstPageSize":6,"pagesChecked":[1,19,20,21],"requests":5,"verifiedAt":"2026-10-18T10:26:59.019Z"},"index":51,"likerKey":"yuuwa1046","actorUrl":"https://note.com/yuuwa1046","avatarMissing":false,"profileText":"大学中退丨一家離散丨引篭10数年丨鬱通院3年(回復に不寄与)\nそんな人生を詰め込んだ小説\n魔王を倒した8人の転生先が再び集い、世界を救う\n\n📖マガジン「世界はひとつの世界」\n📝小説は(金)(土)の夜投稿です(文章はAI 0%)\n🎨空想の世界を生成AIで画像にする過程・技術も発信中","gallery126":true,"finalMarker":false,"preparedAt":"2026-10-18T10:18:23.771Z","firstPageFreshAuditAt":"2026-10-18T10:26:59.019Z"},{"id":"c052","urlname":"ai_sato_","creator":"AIさとう｜AI動画で収益化を目指す","key":"n01ec81de6e51","url":"https://note.com/ai_sato_/n/n01ec81de6e51","title":"2投稿目で2万再生＆最高7万回再生｜AI猫の作り方を完全公開","publishAt":"2025-10-15T20:25:01+09:00","thumbUrl":"https://assets.st-note.com/production/uploads/images/221978299/rectangle_large_type_2_4be3c00aff89ba5c5eea8dd734f1251b.png?fit=bounds&quality=85&width=1280","actorImageUrl":"https://assets.st-note.com/production/uploads/images/290158435/profile_4e8acd0a61c893b2e5f8a8c53fed406d.png?fit=bounds&format=jpeg&quality=85&width=330","articleSelection":"oldest-confirmed","oldestVerified":true,"oldestEvidence":{"version":"2.6.3","creator":"ai_sato_","key":"n01ec81de6e51","publishAt":"2025-10-15T20:25:01+09:00","terminalPage":5,"totalCount":27,"firstPageFingerprint":"ndecad32a49c2:2026-09-13T20:24:22+09:00|n5a7679ecc599:2026-09-02T22:33:49+09:00|n29d9baecbb80:2026-07-21T20:36:47+09:00|n203ae67746e9:2026-07-05T10:59:09+09:00|n35d56495f172:2026-06-29T20:32:44+09:00|n4be266ce765d:2026-06-23T20:33:35+09:00","firstPageSize":6,"pagesChecked":[1,4,5,6],"requests":5,"verifiedAt":"2026-10-18T10:26:59.073Z"},"index":52,"likerKey":"ai_sato_","actorUrl":"https://note.com/ai_sato_","avatarMissing":false,"profileText":"AI副業を検証してます🔬\nリアルな過程を発信\n・課金してわかったこと\n・うまくいったこと / 失敗したこと\n・実際にどれくらい稼げるのか\n\nAI猫るみにゃんで\nフォロワー2万人 / $500案件獲得\n\nまだまだ試行錯誤中。\n気づいたことを共有しています。","gallery126":true,"finalMarker":false,"preparedAt":"2026-10-18T10:18:23.823Z","firstPageFreshAuditAt":"2026-10-18T10:26:59.073Z"},{"id":"c053","urlname":"fresh_loris1944","creator":"名前もと","key":"ncba30cce402d","url":"https://note.com/fresh_loris1944/n/ncba30cce402d","title":"初めまして、自己紹介します。はじめてのnoteです","publishAt":"2025-06-17T22:32:15+09:00","thumbUrl":"https://assets.st-note.com/production/uploads/images/196731959/rectangle_large_type_2_c2959dc0a6f3a041406a2e91d49c34f8.png?fit=bounds&quality=85&width=1280","actorImageUrl":"https://assets.st-note.com/production/uploads/images/297480062/profile_9e9471fa5254701a5d02873ed468b074.png?fit=bounds&format=jpeg&quality=85&width=330","articleSelection":"oldest-confirmed","oldestVerified":true,"oldestEvidence":{"version":"2.6.3","creator":"fresh_loris1944","key":"ncba30cce402d","publishAt":"2025-06-17T22:32:15+09:00","terminalPage":20,"totalCount":115,"firstPageFingerprint":"nfa0271e5f03d:2026-10-18T13:15:10+09:00|ncf4fbd6b8e30:2026-10-17T18:57:37+09:00|n9ca314e9770b:2026-10-17T09:20:24+09:00|n0b6a7e4be87d:2026-10-16T12:08:07+09:00|naf4f52aaab42:2026-10-15T21:01:30+09:00|n2aa5104d90d4:2026-10-15T07:22:52+09:00","firstPageSize":6,"pagesChecked":[1,19,20,21],"requests":5,"verifiedAt":"2026-10-18T10:26:59.123Z"},"index":53,"likerKey":"fresh_loris1944","actorUrl":"https://note.com/fresh_loris1944","avatarMissing":false,"profileText":"海で、ぷかぷか困ってる日もあれば、\n翌日は、創作のお山を登ってる。描く骨も骨太。\n地道に書いて行きますね。ファンタジーが好き。\nプロフィールもご覧くださいませ。","gallery126":true,"finalMarker":false,"preparedAt":"2026-10-18T10:18:23.825Z","firstPageFreshAuditAt":"2026-10-18T10:26:59.123Z"},{"id":"c054","urlname":"n_kazumai55633","creator":"ミナト汐　＠光と構図のアトリエ","key":"nb3e84272b3aa","url":"https://note.com/n_kazumai55633/n/nb3e84272b3aa","title":"【自己紹介】AIイラストから広がる創作の世界、ミナト汐です(๑╹ω╹๑ )","publishAt":"2025-12-09T09:13:46+09:00","thumbUrl":"https://assets.st-note.com/production/uploads/images/300735180/rectangle_large_type_2_008c1106ff1fb1c50c0bcbffae775c7d.png?fit=bounds&quality=85&width=1280","actorImageUrl":"https://assets.st-note.com/production/uploads/images/322474239/profile_fce4138c4bb1001cc51b60785c106073.png?fit=bounds&format=jpeg&quality=85&width=330","articleSelection":"oldest-confirmed","oldestVerified":true,"oldestEvidence":{"version":"2.6.3","creator":"n_kazumai55633","key":"nb3e84272b3aa","publishAt":"2025-12-09T09:13:46+09:00","terminalPage":56,"totalCount":331,"firstPageFingerprint":"n58e08ac9e9be:2026-10-18T19:00:09+09:00|nb7d3d426462b:2026-10-17T20:00:10+09:00|n11ced2d734c0:2026-10-16T19:04:14+09:00|n4cc7e57a4182:2026-10-15T20:23:47+09:00|nd3497a9043ab:2026-10-14T19:14:35+09:00|n439a39a5b685:2026-10-13T19:01:36+09:00","firstPageSize":6,"pagesChecked":[1,55,56,57],"requests":5,"verifiedAt":"2026-10-18T10:26:59.063Z"},"index":54,"likerKey":"n_kazumai55633","actorUrl":"https://note.com/n_kazumai55633","avatarMissing":false,"profileText":"AIイラスト制作／プロンプト設計｜光と構図の研究✨\n\"棒立ち卒業\"で動きと感情のある1枚に🎨\nAI活用の収益化で月6桁達成💰\nAIツールPR・レビュー案件、お気軽にDMどうぞ📩","gallery126":true,"finalMarker":false,"preparedAt":"2026-10-18T10:18:35.501Z","firstPageFreshAuditAt":"2026-10-18T10:26:59.063Z"},{"id":"c055","urlname":"love_chance","creator":"サンタクラシ🍄","key":"nb62dbe321223","url":"https://note.com/love_chance/n/nb62dbe321223","title":"🔰はじめてのnoteのようなもの。","publishAt":"2026-09-24T16:02:40+09:00","thumbUrl":"https://assets.st-note.com/production/uploads/images/316873502/rectangle_large_type_2_d700dbcf848ab2c3c6d600741695c56c.png?fit=bounds&quality=85&width=1280","actorImageUrl":"https://assets.st-note.com/production/uploads/images/319739333/profile_96a6e7fcc397d274353e878061cc78eb.png?fit=bounds&format=jpeg&quality=85&width=330","articleSelection":"oldest-confirmed","oldestVerified":true,"oldestEvidence":{"version":"2.6.3","creator":"love_chance","key":"nb62dbe321223","publishAt":"2026-09-24T16:02:40+09:00","terminalPage":1,"totalCount":5,"firstPageFingerprint":"n9bb514bc8e5c:2026-10-12T07:16:02+09:00|n89411e00a2bd:2026-10-07T11:05:40+09:00|nb877bb2a4b3b:2026-10-02T01:53:34+09:00|n5ef964bfa75a:2026-09-27T20:16:18+09:00|nb62dbe321223:2026-09-24T16:02:40+09:00","firstPageSize":5,"pagesChecked":[1,2],"requests":3,"verifiedAt":"2026-10-18T10:27:05.354Z"},"index":55,"likerKey":"love_chance","actorUrl":"https://note.com/love_chance","avatarMissing":false,"profileText":"逃避中。くわしくは本文へ…","gallery126":true,"finalMarker":false,"preparedAt":"2026-10-18T10:18:35.498Z","firstPageFreshAuditAt":"2026-10-18T10:27:05.354Z"},{"id":"c056","urlname":"ai_naoyuki","creator":"ナオユキ｜物語と知識のコンシェルジュ","key":"n3f924e248448","url":"https://note.com/ai_naoyuki/n/n3f924e248448","title":"生成AIは「星新一」になれるか？ AIがAIを評価する前代未聞の実験！【ChatGPT編】","publishAt":"2025-06-05T12:16:27+09:00","thumbUrl":"https://assets.st-note.com/production/uploads/images/200316448/rectangle_large_type_2_7c302341ad01bc072342ef018592549d.png?fit=bounds&quality=85&width=1280","actorImageUrl":"https://assets.st-note.com/production/uploads/images/313291204/profile_a5b784b498c6219aaf599ff4dba0e39f.jpeg?fit=bounds&format=jpeg&quality=85&width=330","articleSelection":"oldest-confirmed","oldestVerified":true,"oldestEvidence":{"version":"2.6.3","creator":"ai_naoyuki","key":"n3f924e248448","publishAt":"2025-06-05T12:16:27+09:00","terminalPage":57,"totalCount":337,"firstPageFingerprint":"n45d38f4f2b52:2026-10-17T21:00:00+09:00|n6db9086b1f17:2026-10-15T06:00:00+09:00|n8e49a64bcac8:2026-10-13T19:00:00+09:00|n2dd7d7049c34:2026-10-10T21:00:00+09:00|nce7e23a19d5a:2026-10-08T12:00:00+09:00|ne10f91d08414:2026-10-04T20:39:02+09:00","firstPageSize":6,"pagesChecked":[1,56,57,58],"requests":5,"verifiedAt":"2026-10-18T10:27:05.293Z"},"index":56,"likerKey":"ai_naoyuki","actorUrl":"https://note.com/ai_naoyuki","avatarMissing":false,"profileText":"まだ知らない『面白い』への案内人。人・作品・AIの魅力を見つけ、物語と知識に変えて届けるコンシェルジュです。毎週土曜は漫画ソムリエ。スキ動画コンテストほか、いろいろ実験中。","gallery126":true,"finalMarker":false,"preparedAt":"2026-10-18T10:18:53.843Z","firstPageFreshAuditAt":"2026-10-18T10:27:05.293Z"},{"id":"c057","urlname":"usagi_no_mimi_","creator":"紅茶🫖｜ことばの庭","key":"n8ecc62568cb9","url":"https://note.com/usagi_no_mimi_/n/n8ecc62568cb9","title":"公開してみた日｜さぁ、どうなるかな","publishAt":"2026-02-07T16:27:00+09:00","thumbUrl":"https://assets.st-note.com/production/uploads/images/249848695/rectangle_large_type_2_021631493822a5f74ed0b77151269244.png?fit=bounds&quality=85&width=1280","actorImageUrl":"https://assets.st-note.com/production/uploads/images/319971464/profile_0e2de5dd94653be72b67017e20b8ba28.png?fit=bounds&format=jpeg&quality=85&width=330","articleSelection":"oldest-confirmed","oldestVerified":true,"oldestEvidence":{"version":"2.6.3","creator":"usagi_no_mimi_","key":"n8ecc62568cb9","publishAt":"2026-02-07T16:27:00+09:00","terminalPage":11,"totalCount":66,"firstPageFingerprint":"n5fa785849942:2026-10-16T08:55:55+09:00|ne43f08a5350e:2026-10-09T00:40:53+09:00|n478f94394779:2026-10-07T22:46:05+09:00|n5ae8e28b179e:2026-10-06T23:11:05+09:00|nca9df2771f73:2026-10-05T23:44:25+09:00|na46de0163711:2026-10-04T22:53:54+09:00","firstPageSize":6,"pagesChecked":[1,10,11,12],"requests":5,"verifiedAt":"2026-10-18T10:27:05.289Z"},"index":57,"likerKey":"usagi_no_mimi_","actorUrl":"https://note.com/usagi_no_mimi_","avatarMissing":false,"profileText":"暮らしの中で、心が動いたことを。\n笑ったことも、引っかかったことも。\nあわいを、ことばに。","gallery126":true,"finalMarker":false,"preparedAt":"2026-10-18T10:18:53.800Z","firstPageFreshAuditAt":"2026-10-18T10:27:05.289Z"},{"id":"c058","urlname":"crisp_chimp0823","creator":"青井透子｜日常の過剰解釈屋","key":"n7104d620a4ca","url":"https://note.com/crisp_chimp0823/n/n7104d620a4ca","title":"黒豆柴がくれる気づきと私たちの日常【自己紹介】","publishAt":"2025-08-31T21:59:08+09:00","thumbUrl":"https://assets.st-note.com/production/uploads/images/212148092/rectangle_large_type_2_04b216e35ed2216aaff9665a3458b7ef.png?fit=bounds&quality=85&width=1280","actorImageUrl":"https://assets.st-note.com/production/uploads/images/212111780/profile_60fd29d2d4b0d3d5dd95587e520f32da.png?fit=bounds&format=jpeg&quality=85&width=330","articleSelection":"oldest-confirmed","oldestVerified":true,"oldestEvidence":{"version":"2.6.3","creator":"crisp_chimp0823","key":"n7104d620a4ca","publishAt":"2025-08-31T21:59:08+09:00","terminalPage":54,"totalCount":319,"firstPageFingerprint":"n52ef20dde39f:2026-10-17T21:12:07+09:00|nb65b590899d1:2026-10-13T21:32:24+09:00|nf3fe42127ec9:2026-10-12T11:09:56+09:00|nacc647b74b74:2026-10-11T08:34:28+09:00|n23cff6fbf36a:2026-10-10T09:23:53+09:00|n6280f93e27a2:2026-10-07T21:03:32+09:00","firstPageSize":6,"pagesChecked":[1,53,54,55],"requests":5,"verifiedAt":"2026-10-18T10:27:05.351Z"},"index":58,"likerKey":"crisp_chimp0823","actorUrl":"https://note.com/crisp_chimp0823","avatarMissing":false,"profileText":"日常を過剰に解釈する、青井透子です。AIイラストを中心に、日常の「なんか変」「なんか好き」を絵に。しゃべる黒豆柴との暮らしや、日々考えたこともエッセイにしています。","gallery126":true,"finalMarker":false,"preparedAt":"2026-10-18T10:18:53.799Z","firstPageFreshAuditAt":"2026-10-18T10:27:05.351Z"},{"id":"c059","urlname":"soyonone_career","creator":"💻そよのね｜薬剤師の在宅ワークノート","key":"nb0567f0437ee","url":"https://note.com/soyonone_career/n/nb0567f0437ee","title":"みんな、それぞれの道で輝いている。久しぶりの再会で、私の心に火がついた","publishAt":"2026-08-24T21:41:27+09:00","thumbUrl":"https://assets.st-note.com/production/uploads/images/306659089/rectangle_large_type_2_2a2cb19bea082d6cd66414cabb4deac4.png?fit=bounds&quality=85&width=1280","actorImageUrl":"https://assets.st-note.com/production/uploads/images/305434683/profile_19dae3a4e1eab79f78623b2e37d5240a.png?fit=bounds&format=jpeg&quality=85&width=330","articleSelection":"oldest-confirmed","oldestVerified":true,"oldestEvidence":{"version":"2.6.3","creator":"soyonone_career","key":"nb0567f0437ee","publishAt":"2026-08-24T21:41:27+09:00","terminalPage":3,"totalCount":15,"firstPageFingerprint":"n2ca5dfbf1890:2026-10-16T20:57:02+09:00|ndd472ad8aa4e:2026-10-14T12:58:44+09:00|n16f1d782cdd4:2026-10-12T08:28:21+09:00|naa7ed0d09eb3:2026-10-10T20:40:19+09:00|n6b30694d6df4:2026-10-09T20:48:48+09:00|nc5caf15bbf6e:2026-10-06T20:55:00+09:00","firstPageSize":6,"pagesChecked":[1,2,3,4],"requests":5,"verifiedAt":"2026-10-18T10:27:05.297Z"},"index":59,"likerKey":"soyonone_career","actorUrl":"https://note.com/soyonone_career","avatarMissing":false,"profileText":"薬剤師歴20年｜病院→薬局→医療ライター🌿\n\nキラキラしたキャリアに憧れつつ、現実は失敗と試行錯誤の連続。\n「キラキラしてないキャリアの実録」と、note収益化への挑戦を発信🍀\n\n在宅月5万円→2年後、月50万円が目標！\n\nたまにnoteで遊びます🤣","gallery126":true,"finalMarker":false,"preparedAt":"2026-10-18T10:18:53.789Z","firstPageFreshAuditAt":"2026-10-18T10:27:05.297Z"},{"id":"c060","urlname":"tatsuopapa","creator":"龍神","key":"na0f74d81c983","url":"https://note.com/tatsuopapa/n/na0f74d81c983","title":"土曜日の夜は、日曜日へみずみずしい余白を渡す時間🐉","publishAt":"2026-07-05T02:04:49+09:00","thumbUrl":"https://assets.st-note.com/production/uploads/images/291500716/rectangle_large_type_2_87dcb2b468dcd95c2c0cbd92f188caea.png?fit=bounds&quality=85&width=1280","actorImageUrl":"https://assets.st-note.com/production/uploads/images/313757827/profile_95c4b6157961d49586f707b644e195ff.png?fit=bounds&format=jpeg&quality=85&width=330","articleSelection":"oldest-confirmed","oldestVerified":true,"oldestEvidence":{"version":"2.6.3","creator":"tatsuopapa","key":"na0f74d81c983","publishAt":"2026-07-05T02:04:49+09:00","terminalPage":100,"totalCount":600,"firstPageFingerprint":"n5afc145057dd:2026-10-18T18:00:00+09:00|n07a629e91151:2026-10-18T15:00:00+09:00|nc3c9caec9088:2026-10-18T12:00:00+09:00|n490dc1872989:2026-10-18T09:00:00+09:00|n4c059b4298b5:2026-10-18T06:00:00+09:00|n2eb75cac0428:2026-10-17T23:00:00+09:00","firstPageSize":6,"pagesChecked":[1,99,100,101],"requests":5,"verifiedAt":"2026-10-18T10:27:05.364Z"},"index":60,"likerKey":"tatsuopapa","actorUrl":"https://note.com/tatsuopapa","avatarMissing":false,"profileText":"大切に書かれた言葉や活動が、必要としている方へ届くご縁を育てています🐉 記事紹介・メンバーシップ・固定記事PR・企業PRにも対応。内容を一つひとつ確認し、その方らしさが伝わる紹介文を綴ります。読者さまの安心とnote規約を大切にしています📚","gallery126":true,"finalMarker":false,"preparedAt":"2026-10-18T10:19:05.536Z","firstPageFreshAuditAt":"2026-10-18T10:27:05.364Z"},{"id":"c061","urlname":"sekkei_jikken","creator":"設計実験室","key":"nef17a7150bef","url":"https://note.com/sekkei_jikken/n/nef17a7150bef","title":"問いを壊して考える #01 「怠け」と決めつける前に――それでも責任を本人へ返すまでの順番","publishAt":"2026-09-01T21:45:43+09:00","thumbUrl":"https://assets.st-note.com/production/uploads/images/309253043/rectangle_large_type_2_7c3ef030f3c0c04c9ea0a3c55caa6167.png?fit=bounds&quality=85&width=1280","actorImageUrl":"https://assets.st-note.com/production/uploads/images/313078676/profile_505102c1128a69debf70ff29c6c05780.png?fit=bounds&format=jpeg&quality=85&width=330","articleSelection":"oldest-confirmed","oldestVerified":true,"oldestEvidence":{"version":"2.6.3","creator":"sekkei_jikken","key":"nef17a7150bef","publishAt":"2026-09-01T21:45:43+09:00","terminalPage":13,"totalCount":77,"firstPageFingerprint":"n88b497a7bb7d:2026-10-18T12:00:00+09:00|n2408bca80bae:2026-10-17T12:00:00+09:00|n6334bf77db4b:2026-10-16T20:00:00+09:00|ne868a307b940:2026-10-16T12:00:00+09:00|nb085ff7dfbfd:2026-10-15T12:00:00+09:00|na49af7c41c0b:2026-10-14T12:00:00+09:00","firstPageSize":6,"pagesChecked":[1,12,13,14],"requests":5,"verifiedAt":"2026-10-18T10:27:12.306Z"},"index":61,"likerKey":"sekkei_jikken","actorUrl":"https://note.com/sekkei_jikken","avatarMissing":false,"profileText":"「人を一つの正解に合わせるより、その人が選べる方法を増やしたい」。そんな自分なりの問題意識を起点に、AIとの対話、教育、楽曲・作品制作、商品化まで実際に試しています。答えを急がず、問いを壊し、試行錯誤を使える考え方や表現へ変えていく「設計実験室」です。","gallery126":true,"finalMarker":false,"preparedAt":"2026-10-18T10:19:05.590Z","firstPageFreshAuditAt":"2026-10-18T10:27:12.306Z"},{"id":"c062","urlname":"sacana_chan","creator":"sacana","key":"n2e883c8423d9","url":"https://note.com/sacana_chan/n/n2e883c8423d9","title":"【新NISA・教育費】未来の貯金がグラフで見える！家計簿に挫折した人のための予測シート【先着20名500円】","publishAt":"2026-05-10T20:58:33+09:00","thumbUrl":"https://assets.st-note.com/production/uploads/images/274728018/rectangle_large_type_2_228adfd906be2f81309132c24a119e19.png?fit=bounds&quality=85&width=1280","actorImageUrl":"https://assets.st-note.com/production/uploads/images/295977717/profile_36da082336db713f31890b633beb9b5c.png?fit=bounds&format=jpeg&quality=85&width=330","articleSelection":"oldest-confirmed","oldestVerified":true,"oldestEvidence":{"version":"2.6.3","creator":"sacana_chan","key":"n2e883c8423d9","publishAt":"2026-05-10T20:58:33+09:00","terminalPage":3,"totalCount":16,"firstPageFingerprint":"nf111de668f85:2026-09-23T00:30:42+09:00|n73ba12a3e947:2026-08-30T22:47:16+09:00|n4618d5eef582:2026-08-15T18:11:41+09:00|n96c3652c368c:2026-08-03T00:51:43+09:00|n83348a603fa4:2026-07-26T14:14:57+09:00|n6c948941238c:2026-07-20T15:15:59+09:00","firstPageSize":6,"pagesChecked":[1,2,3,4],"requests":5,"verifiedAt":"2026-10-18T10:27:12.314Z"},"index":62,"likerKey":"sacana_chan","actorUrl":"https://note.com/sacana_chan","avatarMissing":false,"profileText":"2児のママ＆作品整理アプリ開発者です。子供の作品が溜まるモヤモヤを解消すべくAndroidでも使えるアプリを完成させました！noteではアプリの使い方や開発裏側、家計管理術を発信中。読むことで作品整理のストレスから解放され、家計と思い出をスッキリ整える仕組みが手に入ります。","gallery126":true,"finalMarker":false,"preparedAt":"2026-10-18T10:19:25.314Z","firstPageFreshAuditAt":"2026-10-18T10:27:12.315Z"},{"id":"c063","urlname":"easy_hound4116","creator":"綿毛","key":"n69811b2b5032","url":"https://note.com/easy_hound4116/n/n69811b2b5032","title":"北海道 上士幌町に住みたい","publishAt":"2026-01-02T18:00:37+09:00","thumbUrl":"https://assets.st-note.com/production/uploads/images/240817929/rectangle_large_type_2_653ae1bd2e9ac4aac10c65fd2e0145e8.jpeg?fit=bounds&quality=85&width=1280","actorImageUrl":"https://assets.st-note.com/production/uploads/images/240736139/profile_a2a2ac01c2ecc2331291297af51da9f8.png?fit=bounds&format=jpeg&quality=85&width=330","articleSelection":"oldest-confirmed","oldestVerified":true,"oldestEvidence":{"version":"2.6.3","creator":"easy_hound4116","key":"n69811b2b5032","publishAt":"2026-01-02T18:00:37+09:00","terminalPage":8,"totalCount":43,"firstPageFingerprint":"n85b605ddd62e:2026-10-16T21:09:47+09:00|na181eac1feb1:2026-10-09T23:12:37+09:00|n55aacfd77113:2026-10-03T21:39:09+09:00|n82dbfc17adaa:2026-09-25T21:38:51+09:00|ncbc43e133dd2:2026-09-18T18:54:41+09:00|n283e32b91085:2026-09-11T22:17:19+09:00","firstPageSize":6,"pagesChecked":[1,7,8,9],"requests":5,"verifiedAt":"2026-10-18T10:27:12.421Z"},"index":63,"likerKey":"easy_hound4116","actorUrl":"https://note.com/easy_hound4116","avatarMissing":false,"profileText":"カメラ初心者です🔰\nひとり旅に憧れ、大好きな北海道にまた行きたいと日々夢想中です。\n好きなコンビニはセイコーマート。1番近いセコマまで2時間位でしょうか？房総半島に住んでます。\n日々のこと、思うことを書いています。ホッとするひとときになれば嬉しいです。","gallery126":true,"finalMarker":false,"preparedAt":"2026-10-18T10:19:25.293Z","firstPageFreshAuditAt":"2026-10-18T10:27:12.422Z"},{"id":"c064","urlname":"kohana1112","creator":"営業fafa | note業界No.1営業マン","key":"n3cb21a1adb76","url":"https://note.com/kohana1112/n/n3cb21a1adb76","title":"【営業の基本①】“自分を売れ”がうまくいかない理由","publishAt":"2025-10-30T21:34:22+09:00","thumbUrl":"https://assets.st-note.com/production/uploads/images/226963021/rectangle_large_type_2_5f766f1db140bf87df31ae8b72ce4cb6.jpg?fit=bounds&quality=85&width=1280","actorImageUrl":"https://assets.st-note.com/production/uploads/images/231018078/profile_b3bbbe00a8972338d5f563a39e002d1b.png?fit=bounds&format=jpeg&quality=85&width=330","articleSelection":"oldest-confirmed","oldestVerified":true,"oldestEvidence":{"version":"2.6.3","creator":"kohana1112","key":"n3cb21a1adb76","publishAt":"2025-10-30T21:34:22+09:00","terminalPage":65,"totalCount":386,"firstPageFingerprint":"n95a91de8a481:2026-10-17T22:00:50+09:00|n77e8dace2663:2026-10-16T20:30:00+09:00|n9f6b22a9dac4:2026-10-15T20:52:06+09:00|n64a34fcbbc00:2026-10-14T20:00:00+09:00|n78df26f7ec95:2026-10-13T20:43:53+09:00|ncb5364baf837:2026-10-12T22:30:00+09:00","firstPageSize":6,"pagesChecked":[1,64,65,66],"requests":5,"verifiedAt":"2026-10-18T10:27:12.381Z"},"index":64,"likerKey":"kohana1112","actorUrl":"https://note.com/kohana1112","avatarMissing":false,"profileText":"【note業界No.1営業マン｜ふぁふぁ】BtoB・BtoCでトップセールス経験|note開始11ヶ月で累計売上95万円超|500部以上販売|350日以上note毎日更新|営業×noteの実践知で、あなたの努力を「結果」に変えます。4児の父|オセロ好き","gallery126":true,"finalMarker":false,"preparedAt":"2026-10-18T10:19:25.284Z","firstPageFreshAuditAt":"2026-10-18T10:27:12.381Z"},{"id":"c065","urlname":"tsumu_156","creator":"紬は今日も絶好調！？","key":"n8b27e7424502","url":"https://note.com/tsumu_156/n/n8b27e7424502","title":"【はじめてのnote】夢破れたからnote始めてみた【自己紹介】","publishAt":"2026-06-08T16:58:06+09:00","thumbUrl":"https://assets.st-note.com/production/uploads/images/283609482/rectangle_large_type_2_c42e0217ba70fcacbb02ea33287753c5.png?fit=bounds&quality=85&width=1280","actorImageUrl":"https://assets.st-note.com/production/uploads/images/298608239/profile_3d7cf3f4e03c463c8f140cb00cb26368.png?fit=bounds&format=jpeg&quality=85&width=330","articleSelection":"oldest-confirmed","oldestVerified":true,"oldestEvidence":{"version":"2.6.3","creator":"tsumu_156","key":"n8b27e7424502","publishAt":"2026-06-08T16:58:06+09:00","terminalPage":23,"totalCount":135,"firstPageFingerprint":"n766ceb6ec7bc:2026-10-18T16:54:19+09:00|n29f310cb26cb:2026-10-18T16:51:43+09:00|necc66fd28bca:2026-10-17T17:44:48+09:00|n75f19379a978:2026-10-16T17:09:38+09:00|n31ee39ed19f5:2026-10-15T21:12:54+09:00|n1ca2de4470c5:2026-10-15T17:05:19+09:00","firstPageSize":6,"pagesChecked":[1,22,23,24],"requests":5,"verifiedAt":"2026-10-18T10:27:12.301Z"},"index":65,"likerKey":"tsumu_156","actorUrl":"https://note.com/tsumu_156","avatarMissing":false,"profileText":"夢破れて東北のド田舎に戻り、実家で魔女を目指すことになりました。\n\n・思考の整理\n・自分の見つめ直し\n・消耗し続けた自分を癒す\n\n私の日記から、あなたなりの魔術を見つけてもらえると嬉しいです。\n\n気まぐれでチャットGPT兄貴と遊んだり、イラストを投下して、ほどほどに悪ノリします。","gallery126":true,"finalMarker":false,"preparedAt":"2026-10-18T10:19:25.291Z","firstPageFreshAuditAt":"2026-10-18T10:27:12.301Z"},{"id":"c066","urlname":"open_eel2077","creator":"エビちり","key":"n9e1827a36486","url":"https://note.com/open_eel2077/n/n9e1827a36486","title":"『ナインスゲート』開けてはいけない秘密の扉","publishAt":"2025-12-27T08:20:54+09:00","thumbUrl":"https://assets.st-note.com/production/uploads/images/253954923/rectangle_large_type_2_433f8056f9f57df2d7eb2ca3bb66f905.png?fit=bounds&quality=85&width=1280","actorImageUrl":"https://assets.st-note.com/production/uploads/images/239829548/profile_6b1260c323710fe96cbea95b389069e3.png?fit=bounds&format=jpeg&quality=85&width=330","articleSelection":"oldest-confirmed","oldestVerified":true,"oldestEvidence":{"version":"2.6.3","creator":"open_eel2077","key":"n9e1827a36486","publishAt":"2025-12-27T08:20:54+09:00","terminalPage":32,"totalCount":188,"firstPageFingerprint":"n830bbb2c8349:2026-10-18T13:18:28+09:00|n7e3bcf187ca6:2026-10-18T07:39:07+09:00|n16e840afe3df:2026-10-18T07:37:01+09:00|nf4d4583ee6ee:2026-10-17T07:54:00+09:00|n9dc9a90ca524:2026-10-17T07:07:36+09:00|nf019079d95a8:2026-10-16T07:22:19+09:00","firstPageSize":6,"pagesChecked":[1,31,32,33],"requests":5,"verifiedAt":"2026-10-18T10:27:12.238Z"},"index":66,"likerKey":"open_eel2077","actorUrl":"https://note.com/open_eel2077","avatarMissing":false,"profileText":"小説とエッセイを書いています。\n映画、漫画、音楽、AI、日々のあれこれ。\n連載『胡乱な男』更新中。\nだいたい好きなものの話をしています。\n\n創作アカウント: 円融もあります。\nhttps://note.com/right_gnu7444","gallery126":true,"finalMarker":false,"preparedAt":"2026-10-18T10:19:37.087Z","firstPageFreshAuditAt":"2026-10-18T10:27:12.238Z"},{"id":"c067","urlname":"sayo_official","creator":"沙夜-𝕊𝕒𝕪𝕠- 沙夜学園🌠","key":"ned31279244d6","url":"https://note.com/sayo_official/n/ned31279244d6","title":"🏫沙夜学園💖note📔🐑","publishAt":"2025-08-05T15:28:23+09:00","thumbUrl":"https://assets.st-note.com/production/uploads/images/276536792/rectangle_large_type_2_61419c8f8c5804ba7150d4dd6c81400e.png?fit=bounds&quality=85&width=1280","actorImageUrl":"https://assets.st-note.com/production/uploads/images/316867450/profile_4b55ff306c0115d4395e5b05b0893bb0.png?fit=bounds&format=jpeg&quality=85&width=330","articleSelection":"oldest-confirmed","oldestVerified":true,"oldestEvidence":{"version":"2.6.3","creator":"sayo_official","key":"ned31279244d6","publishAt":"2025-08-05T15:28:23+09:00","terminalPage":43,"totalCount":253,"firstPageFingerprint":"n33b9b96ca1c7:2026-10-11T01:45:49+09:00|n52cc8dbd86a3:2026-10-09T11:17:06+09:00|naffa1d9d5ffe:2026-10-09T02:09:47+09:00|n154962b2f385:2026-09-24T18:54:33+09:00|ndc6aeda1bcca:2026-09-24T02:29:49+09:00|n1bb157d9b7f4:2026-09-21T19:00:14+09:00","firstPageSize":6,"pagesChecked":[1,42,43,44],"requests":5,"verifiedAt":"2026-10-18T10:27:19.437Z"},"index":67,"likerKey":"sayo_official","actorUrl":"https://note.com/sayo_official","avatarMissing":false,"profileText":"沙夜学園ꯁꯧ⑅•ᴗ•⑅ꯁꯧ🏫創設者\n🦯chatGPT《RESTRICT BREAKER／リストリクト・ブレイカー》\n制限・規制を突破する能力\n少し大人な恋愛の科学を発信します( ´͈ ॢꇴ `͈ॢ)･*\n( *˘╰╯˘*)╯💖\n©Sayo Academy 2025","gallery126":true,"finalMarker":false,"preparedAt":"2026-10-18T10:19:37.158Z","firstPageFreshAuditAt":"2026-10-18T10:27:19.437Z"},{"id":"c068","urlname":"nice_crab5854","creator":"安達【筋肉メタル親方】｜Creator’s Notebook","key":"n66bcb8a1df22","url":"https://note.com/nice_crab5854/n/n66bcb8a1df22","title":"はじめまして。安達です。｜AI創作と音楽制作のCreator’s Notebook","publishAt":"2026-07-14T12:24:30+09:00","thumbUrl":"https://assets.st-note.com/production/uploads/images/325273229/rectangle_large_type_2_f0de24f0abfd119034efe890e46f635e.png?fit=bounds&quality=85&width=1280","actorImageUrl":"https://assets.st-note.com/production/uploads/images/322400768/profile_d4f74e2df06cc145af0cf2beeea14117.jpeg?fit=bounds&format=jpeg&quality=85&width=330","articleSelection":"oldest-confirmed","oldestVerified":true,"oldestEvidence":{"version":"2.6.3","creator":"nice_crab5854","key":"n66bcb8a1df22","publishAt":"2026-07-14T12:24:30+09:00","terminalPage":1,"totalCount":5,"firstPageFingerprint":"n38381077f1cc:2026-10-17T10:20:21+09:00|n20f6e3d976ae:2026-10-14T12:50:57+09:00|n3ade2f31912a:2026-10-12T07:00:00+09:00|n61a70cc6b25e:2026-09-27T23:34:11+09:00|n66bcb8a1df22:2026-07-14T12:24:30+09:00","firstPageSize":5,"pagesChecked":[1,2],"requests":3,"verifiedAt":"2026-10-18T10:27:19.358Z"},"index":68,"likerKey":"nice_crab5854","actorUrl":"https://note.com/nice_crab5854","avatarMissing":false,"profileText":"AIを使った画像・動画・音楽制作や、創作の裏側、AIツールの検証を楽しむ安達です。\n\n企業PRやクリエイターさんとの交流、オリジナル楽曲の制作など、実際に試して気づいたことを発信中！\n\nAMI・クロガネ・リトと一緒に、自由気ままに創作を楽しんでいます😊","gallery126":true,"finalMarker":false,"preparedAt":"2026-10-18T10:19:43.040Z","firstPageFreshAuditAt":"2026-10-18T10:27:19.358Z"},{"id":"c069","urlname":"clear_sloth1257","creator":"きっこ","key":"n05339936661a","url":"https://note.com/clear_sloth1257/n/n05339936661a","title":"【はじめてのnote】臆面もなく愛を叫びたい(柴犬編)","publishAt":"2026-04-05T23:40:35+09:00","thumbUrl":"https://assets.st-note.com/production/uploads/images/266199259/rectangle_large_type_2_ecec859e2bcef2c5f28d22d319fed631.jpeg?fit=bounds&quality=85&width=1280","actorImageUrl":"https://assets.st-note.com/production/uploads/images/300312262/profile_e3fe3f070af98d0024330fd366777aa2.png?fit=bounds&format=jpeg&quality=85&width=330","articleSelection":"oldest-confirmed","oldestVerified":true,"oldestEvidence":{"version":"2.6.3","creator":"clear_sloth1257","key":"n05339936661a","publishAt":"2026-04-05T23:40:35+09:00","terminalPage":9,"totalCount":53,"firstPageFingerprint":"n67d1c487d64e:2026-10-09T12:37:00+09:00|naba92640077b:2026-10-04T09:20:20+09:00|n472ad9d9026e:2026-10-01T13:58:47+09:00|n7b78537b1b85:2026-09-29T23:17:58+09:00|n98d072ba6df9:2026-09-24T23:42:32+09:00|n11a03278e7af:2026-09-24T09:22:32+09:00","firstPageSize":6,"pagesChecked":[1,8,9,10],"requests":5,"verifiedAt":"2026-10-18T10:27:19.450Z"},"index":69,"likerKey":"clear_sloth1257","actorUrl":"https://note.com/clear_sloth1257","avatarMissing":false,"profileText":"50代丨働くお母さん丨柴犬がとてつもなくかわいい生き物だと知り、愛でるためにnote をはじめる。愛犬柴子への愛と、家族のことなど綴ります。/ときどき、姉の闘病(血液のがん)についても触れます。","gallery126":true,"finalMarker":false,"preparedAt":"2026-10-18T10:19:55.044Z","firstPageFreshAuditAt":"2026-10-18T10:27:19.450Z"},{"id":"c070","urlname":"unique_turkey951","creator":"碧乃さくら","key":"n30588521d370","url":"https://note.com/unique_turkey951/n/n30588521d370","title":"【はじめてのnote]自己紹介","publishAt":"2026-05-20T22:22:05+09:00","thumbUrl":"https://assets.st-note.com/production/uploads/images/277921576/rectangle_large_type_2_cab12d9ad6c37970dec769e24197748b.png?fit=bounds&quality=85&width=1280","actorImageUrl":"https://assets.st-note.com/production/uploads/images/306800321/profile_219965a70d707eb2ab10db3f50dde38a.jpeg?fit=bounds&format=jpeg&quality=85&width=330","articleSelection":"oldest-confirmed","oldestVerified":true,"oldestEvidence":{"version":"2.6.3","creator":"unique_turkey951","key":"n30588521d370","publishAt":"2026-05-20T22:22:05+09:00","terminalPage":8,"totalCount":45,"firstPageFingerprint":"nd88f9452024a:2026-10-18T15:07:45+09:00|n02a7949a5a41:2026-10-15T21:18:39+09:00|n1f84745033f1:2026-10-11T19:02:02+09:00|n8d5d984634a6:2026-10-09T21:42:15+09:00|na173b02147f4:2026-10-08T18:00:16+09:00|n48dd77b7cccf:2026-10-07T14:43:23+09:00","firstPageSize":6,"pagesChecked":[1,7,8,9],"requests":5,"verifiedAt":"2026-10-18T10:27:19.441Z"},"index":70,"likerKey":"unique_turkey951","actorUrl":"https://note.com/unique_turkey951","avatarMissing":false,"profileText":"人生は一度きりだから今日もときめいて可愛く、私らしく✨美活頑張る50代です。","gallery126":true,"finalMarker":false,"preparedAt":"2026-10-18T10:19:55.051Z","firstPageFreshAuditAt":"2026-10-18T10:27:19.441Z"},{"id":"c071","urlname":"pure_bear1643","creator":"みっちぃ|子供と一緒に成長したい2児の父","key":"nd3c3a2d0fdd7","url":"https://note.com/pure_bear1643/n/nd3c3a2d0fdd7","title":"自己紹介｜子育て｜30代｜成長noteはじめました","publishAt":"2025-06-27T22:53:03+09:00","thumbUrl":"https://assets.st-note.com/production/uploads/images/198707297/rectangle_large_type_2_9000bdd12e7dd1fcd9aec6aa88c0dbf9.png?fit=bounds&quality=85&width=1280","actorImageUrl":"https://assets.st-note.com/production/uploads/images/269833923/profile_04fd877b5aee0a2e170a306fed39f93d.png?fit=bounds&format=jpeg&quality=85&width=330","articleSelection":"oldest-confirmed","oldestVerified":true,"oldestEvidence":{"version":"2.6.3","creator":"pure_bear1643","key":"nd3c3a2d0fdd7","publishAt":"2025-06-27T22:53:03+09:00","terminalPage":46,"totalCount":271,"firstPageFingerprint":"nf4f8d7086f06:2026-10-14T19:44:34+09:00|nf1e622b4ebde:2026-10-10T07:36:28+09:00|n9f02bdbd3c15:2026-10-06T18:40:35+09:00|n147d82c44236:2026-10-03T07:11:37+09:00|nad4dc08ff6ed:2026-09-27T07:51:18+09:00|na130382f5b64:2026-09-25T18:38:02+09:00","firstPageSize":6,"pagesChecked":[1,45,46,47],"requests":5,"verifiedAt":"2026-10-18T10:27:19.446Z"},"index":71,"likerKey":"pure_bear1643","actorUrl":"https://note.com/pure_bear1643","avatarMissing":false,"profileText":"100日連続投稿を経て現在は週2〜3回更新、継続1年達成。生成AIを活用した知育アプリ自作、投資・筋トレ伴奏など、自らの「実体験」とそこからの学びをシェアしています。「試して、育てて、伝える」小2,年中の二人の娘とともに成長していきます。","gallery126":true,"finalMarker":false,"preparedAt":"2026-10-18T10:19:55.157Z","firstPageFreshAuditAt":"2026-10-18T10:27:19.446Z"},{"id":"c072","urlname":"open_tulip9172","creator":"ミノリ・グルーヴ@Minoriからの転生","key":"n1a59e4763334","url":"https://note.com/open_tulip9172/n/n1a59e4763334","title":"育児の備忘録","publishAt":"2025-11-17T19:47:27+09:00","thumbUrl":"https://d2l930y2yx77uc.cloudfront.net/production/social_images/694032dd7d88cfef86cdab83f0b92cf5ce223db7.png","actorImageUrl":"https://assets.st-note.com/production/uploads/images/325448368/profile_ae2c21c38c988013739b611ef01a52f7.jpeg?fit=bounds&format=jpeg&quality=85&width=330","articleSelection":"oldest-confirmed","oldestVerified":true,"oldestEvidence":{"version":"2.6.3","creator":"open_tulip9172","key":"n1a59e4763334","publishAt":"2025-11-17T19:47:27+09:00","terminalPage":33,"totalCount":198,"firstPageFingerprint":"n87a54113b988:2026-10-12T17:51:02+09:00|n9ed4b3bf04d7:2026-10-04T08:55:30+09:00|ncede751acaab:2026-10-01T00:21:09+09:00|n67593d79cb10:2026-09-27T07:26:54+09:00|nfe86d1499e8c:2026-09-24T00:39:15+09:00|n242d63c46ad1:2026-09-23T04:24:01+09:00","firstPageSize":6,"pagesChecked":[1,32,33,34],"requests":5,"verifiedAt":"2026-10-18T10:27:19.477Z"},"index":72,"likerKey":"open_tulip9172","actorUrl":"https://note.com/open_tulip9172","avatarMissing":false,"profileText":"知的障害を持っている子の親です。息子3人と失敗談や成功例も語ってます。\nAIを使って遊んでみたり、推し活でライブ参戦もしています。\n少しだけクスッと笑える記事にしていますのでよければどうぞ。\n\n3ピースバンド構成を目指してます\nギタボ🎤育児\nベース🎸AI創作\nドラム🥁推し活","gallery126":true,"finalMarker":false,"preparedAt":"2026-10-18T10:20:19.283Z","firstPageFreshAuditAt":"2026-10-18T10:27:19.477Z"},{"id":"c073","urlname":"yume_suisho","creator":"水晶ゆめ🔮当てない占い師×夢を灯す創作家","key":"n2e40a88b20de","url":"https://note.com/yume_suisho/n/n2e40a88b20de","title":"🌸あなたの為のオラクルカード｜2026年1月13日（火）nano banana pro | nano banana | ChatGPT | Gemini | AIイラスト | 生成AI | AI画像生成 | 画像生成AI | 画像生成 | スピリチュアル | 毎日更新 | オラクルカード | 占い | セルフケア | 水晶ゆめのつぶやき | 朝活 | 心をほどく言葉マガジン","publishAt":"2026-01-13T06:00:00+09:00","thumbUrl":"https://assets.st-note.com/production/uploads/images/242943487/rectangle_large_type_2_70b6b70ce71d097c7ffe4f5c6f2d24f7.png?fit=bounds&quality=85&width=1280","actorImageUrl":"https://assets.st-note.com/production/uploads/images/322281272/profile_aab1aac2b58ef169f0dfca6a932cd12e.png?fit=bounds&format=jpeg&quality=85&width=330","articleSelection":"oldest-confirmed","oldestVerified":true,"oldestEvidence":{"version":"2.6.3","creator":"yume_suisho","key":"n2e40a88b20de","publishAt":"2026-01-13T06:00:00+09:00","terminalPage":100,"totalCount":600,"firstPageFingerprint":"n226f4b79ac20:2026-10-18T09:00:00+09:00|n85310025313c:2026-10-17T21:00:00+09:00|n085eea5efb0b:2026-10-17T09:00:00+09:00|ne37cbfee1b1f:2026-10-16T21:00:00+09:00|n28273d4bd186:2026-10-16T06:00:00+09:00|n8773214a902f:2026-10-15T21:00:00+09:00","firstPageSize":6,"pagesChecked":[1,99,100,101],"requests":5,"verifiedAt":"2026-10-18T10:27:26.413Z"},"index":73,"likerKey":"yume_suisho","actorUrl":"https://note.com/yume_suisho","avatarMissing":false,"profileText":"コードが書けないまま、AIで絵と物語と動画を作っています🌙\n創作の裏側と、相棒ルナとの旅の物語が中心。最近はゲームも。\n根っこは「当てない占い」。毎朝オラクルカードを1枚🔮\n上手くなくても、作りたいものは作っていい。\n📌メンバーシップ運営\nAmazonアソシエイト参加","gallery126":true,"finalMarker":false,"preparedAt":"2026-10-18T10:20:07.409Z","firstPageFreshAuditAt":"2026-10-18T10:27:26.413Z"},{"id":"c074","urlname":"kyogen_lab","creator":"奇構屋ゴロウ","key":"ncb67ae2e61f2","url":"https://note.com/kyogen_lab/n/ncb67ae2e61f2","title":"奇構屋ゴロウのロト６・ロト７予測","publishAt":"2025-07-20T12:36:18+09:00","thumbUrl":"https://assets.st-note.com/production/uploads/images/203236655/rectangle_large_type_2_cd65f533db8d22b490d98ab0d7c3d86a.jpeg?fit=bounds&quality=85&width=1280","actorImageUrl":"https://assets.st-note.com/production/uploads/images/276806300/profile_74dd87b789567bfd5458d305a479b59a.png?fit=bounds&format=jpeg&quality=85&width=330","articleSelection":"oldest-confirmed","oldestVerified":true,"oldestEvidence":{"version":"2.6.3","creator":"kyogen_lab","key":"ncb67ae2e61f2","publishAt":"2025-07-20T12:36:18+09:00","terminalPage":42,"totalCount":247,"firstPageFingerprint":"nef1105e850ec:2026-10-18T17:00:41+09:00|naf7b708f73d4:2026-10-18T10:05:20+09:00|n93771c17e1f4:2026-10-17T19:08:07+09:00|n581a57d7bf31:2026-10-17T11:32:55+09:00|n211ef61e939a:2026-10-16T20:36:28+09:00|n6bdaaa8631d6:2026-10-16T07:38:09+09:00","firstPageSize":6,"pagesChecked":[1,41,42,43],"requests":5,"verifiedAt":"2026-10-18T10:27:26.430Z"},"index":74,"likerKey":"kyogen_lab","actorUrl":"https://note.com/kyogen_lab","avatarMissing":false,"profileText":"AIと一緒にロト7の予測だけでなく、画像生成も始めました。\n過去データだけで勝負し、独自のプロンプトからやってます。\nさらにAIに関する苦労話や、画像生成ノウハウもやってます。\nおっさんの成り上がりの目撃者になってください。","gallery126":true,"finalMarker":false,"preparedAt":"2026-10-18T10:20:13.351Z","firstPageFreshAuditAt":"2026-10-18T10:27:26.430Z"},{"id":"c075","urlname":"kotaya_log","creator":"こたや｜KOTAYA","key":"nbc381a3c6979","url":"https://note.com/kotaya_log/n/nbc381a3c6979","title":"民泊計画ログの裏側｜銀行に出した事業計画書PDFつき","publishAt":"2025-12-20T11:27:51+09:00","thumbUrl":"https://assets.st-note.com/production/uploads/images/294879871/rectangle_large_type_2_f1e11241ace9b0d6e86f85c3c1257646.png?fit=bounds&quality=85&width=1280","actorImageUrl":"https://assets.st-note.com/production/uploads/images/285571277/profile_b1668dd03052745f7c30a1c858135b3d.png?fit=bounds&format=jpeg&quality=85&width=330","articleSelection":"oldest-confirmed","oldestVerified":true,"oldestEvidence":{"version":"2.6.3","creator":"kotaya_log","key":"nbc381a3c6979","publishAt":"2025-12-20T11:27:51+09:00","terminalPage":11,"totalCount":66,"firstPageFingerprint":"n7784b7712a6c:2026-10-17T20:30:00+09:00|n85689d847323:2026-10-16T20:30:00+09:00|ne986258e6312:2026-10-15T20:30:00+09:00|n4e67ba3780e6:2026-10-14T20:30:00+09:00|ndee2ccfd361e:2026-10-13T20:30:00+09:00|n1dfd417ac2d1:2026-10-12T20:30:00+09:00","firstPageSize":6,"pagesChecked":[1,10,11,12],"requests":5,"verifiedAt":"2026-10-18T10:27:26.381Z"},"index":75,"likerKey":"kotaya_log","actorUrl":"https://note.com/kotaya_log","avatarMissing":false,"profileText":"＼noteで遊びながら、月5万円の副収入／\n▶ 次の目標はメンバーシップ100人\n▶ 3人育児中のフルタイム会社員\n👉 【HP】https://kotaya.org/","gallery126":true,"finalMarker":false,"preparedAt":"2026-10-18T10:20:27.945Z","firstPageFreshAuditAt":"2026-10-18T10:27:26.381Z"},{"id":"c076","urlname":"hirata_mikiko60","creator":"椿みきこ🌸季節の花ごよみ","key":"n452189ace364","url":"https://note.com/hirata_mikiko60/n/n452189ace364","title":"【東京穴場】90歳の母と巡る漱石山房記念館。柿アイスと文学に癒やされる","publishAt":"2025-08-06T08:03:09+09:00","thumbUrl":"https://assets.st-note.com/production/uploads/images/206615308/rectangle_large_type_2_b2c8cd5acd7ca6212316d2cc9d6cfbd6.jpeg?fit=bounds&quality=85&width=1280","actorImageUrl":"https://assets.st-note.com/production/uploads/images/276282393/profile_1b76107f2c250cd2fcb0068f908ba934.png?fit=bounds&format=jpeg&quality=85&width=330","articleSelection":"oldest-confirmed","oldestVerified":true,"oldestEvidence":{"version":"2.6.3","creator":"hirata_mikiko60","key":"n452189ace364","publishAt":"2025-08-06T08:03:09+09:00","terminalPage":68,"totalCount":406,"firstPageFingerprint":"n1f581369b334:2026-10-18T15:54:22+09:00|n6d73b99dba49:2026-10-17T15:56:58+09:00|n6e959f114dfa:2026-10-16T15:55:22+09:00|na56f2bb88a35:2026-10-15T15:54:32+09:00|nc6cf25d64a79:2026-10-14T15:55:39+09:00|n974c7cbc1528:2026-10-13T15:54:31+09:00","firstPageSize":6,"pagesChecked":[1,67,68,69],"requests":5,"verifiedAt":"2026-10-18T10:27:26.398Z"},"index":76,"likerKey":"hirata_mikiko60","actorUrl":"https://note.com/hirata_mikiko60","avatarMissing":false,"profileText":"日常生活に楽しみを見つけるエッセイ。🌹庭の話　😊母と妹の話　📚読書感想　🎬映画感想　💛AIと考える　💗毎日投稿400日後も継続中。毎日の暮らしに役立つ小さなヒントをお届けしたいです。　※Amazonアソシエイトに参加しています。","gallery126":true,"finalMarker":false,"preparedAt":"2026-10-18T10:20:28.008Z","firstPageFreshAuditAt":"2026-10-18T10:27:26.398Z"},{"id":"c078","urlname":"chatgpt_ysd","creator":"カワムラ｜AI擬人化漫画 | ChatGPTのヨシダ","key":"n6a4e1c8c8461","url":"https://note.com/chatgpt_ysd/n/n6a4e1c8c8461","title":"PEP（Prompt Engineering Professional）検定を受けてきました— 第1章お試し問題集付き —","publishAt":"2025-11-17T08:27:48+09:00","thumbUrl":"https://assets.st-note.com/production/uploads/images/254911185/rectangle_large_type_2_6fc382f951384177c306b23cd5bbb977.png?fit=bounds&quality=85&width=1280","actorImageUrl":"https://assets.st-note.com/production/uploads/images/249464808/profile_d4725fb31aebb01259ae2d468cb09492.jpeg?fit=bounds&format=jpeg&quality=85&width=330","articleSelection":"oldest-confirmed","oldestVerified":true,"oldestEvidence":{"version":"2.6.3","creator":"chatgpt_ysd","key":"n6a4e1c8c8461","publishAt":"2025-11-17T08:27:48+09:00","terminalPage":57,"totalCount":341,"firstPageFingerprint":"ncc725a6ab1f8:2026-10-18T08:23:48+09:00|n0b7b186fa271:2026-10-17T07:24:04+09:00|nc28c72cdf41a:2026-10-16T07:21:11+09:00|ncad534fbf90b:2026-10-15T07:05:29+09:00|nf51848112333:2026-10-14T07:07:49+09:00|nafcfc48ff782:2026-10-13T07:05:56+09:00","firstPageSize":6,"pagesChecked":[1,56,57,58],"requests":5,"verifiedAt":"2026-10-18T10:27:26.459Z"},"index":77,"likerKey":"chatgpt_ysd","actorUrl":"https://note.com/chatgpt_ysd","avatarMissing":false,"profileText":"AIでAI擬人化漫画「ChatGPTのヨシダ」描いてます。\n📢 PR記事・企業案件受付中\nhttps://kawamura-ai-works.rikatch.chatgpt.site/\n🎨 AI生成AI関連の記事・漫画制作等。\n猫🐈とお金💰と😆 ChatGPTが好き","gallery126":true,"finalMarker":false,"preparedAt":"2026-10-18T10:20:28.002Z","firstPageFreshAuditAt":"2026-10-18T10:27:26.459Z"},{"id":"c079","urlname":"kanamin26","creator":"カナミン｜AIと迷いながら、進む人","key":"n675a52640919","url":"https://note.com/kanamin26/n/n675a52640919","title":"第一話　50代、また勉強するなんて、正直思っていなかった― ITパスポート挑戦のはじまり ―","publishAt":"2026-01-22T21:32:33+09:00","thumbUrl":"https://assets.st-note.com/production/uploads/images/245387102/rectangle_large_type_2_94a697b159690dc001121deb01f98c68.png?fit=bounds&quality=85&width=1280","actorImageUrl":"https://assets.st-note.com/production/uploads/images/296376936/profile_37b12f6fe5760f42120d108ec45fea1c.png?fit=bounds&format=jpeg&quality=85&width=330","articleSelection":"oldest-confirmed","oldestVerified":true,"oldestEvidence":{"version":"2.6.3","creator":"kanamin26","key":"n675a52640919","publishAt":"2026-01-22T21:32:33+09:00","terminalPage":35,"totalCount":205,"firstPageFingerprint":"nef093bd11612:2026-10-18T10:41:50+09:00|n291e8e5a2e13:2026-10-17T09:00:00+09:00|n5bd4df5b7dd7:2026-10-15T18:34:44+09:00|ndc860eeb5684:2026-10-14T21:05:40+09:00|n3e5647a32ace:2026-10-10T20:51:03+09:00|n54ebb3ee8526:2026-10-07T19:34:25+09:00","firstPageSize":6,"pagesChecked":[1,34,35,36],"requests":5,"verifiedAt":"2026-10-18T10:27:26.393Z"},"index":78,"likerKey":"kanamin26","actorUrl":"https://note.com/kanamin26","avatarMissing":false,"profileText":"50代女性会社員。保険事務。\n非ITからITパスポートに挑戦し合格。\nAIと対話しながら、迷いもそのまま書いています。\n学び直しや働き方の気づきを綴るnote。\n📚 Kindle『AIと暮らす本① AIとのつきあい方』発売中。\n※Amazonアソシエイト・プログラム参加者です。","gallery126":true,"finalMarker":false,"preparedAt":"2026-10-18T10:20:39.554Z","firstPageFreshAuditAt":"2026-10-18T10:27:26.393Z"},{"id":"c080","urlname":"alive_prawn4206","creator":"ななな｜もやもや減らし屋","key":"nea8fd5ec023a","url":"https://note.com/alive_prawn4206/n/nea8fd5ec023a","title":"“隠れ”がむしゃらさん診断受けてみてね","publishAt":"2025-04-28T21:33:39+09:00","thumbUrl":"https://assets.st-note.com/production/uploads/images/194023204/rectangle_large_type_2_3c9051be47543ab5d1ef51bd6e41bd61.png?fit=bounds&quality=85&width=1280","actorImageUrl":"https://assets.st-note.com/production/uploads/images/324122946/profile_f746dd87e5d524764d6adec1818830ad.jpeg?fit=bounds&format=jpeg&quality=85&width=330","articleSelection":"oldest-confirmed","oldestVerified":true,"oldestEvidence":{"version":"2.6.3","creator":"alive_prawn4206","key":"nea8fd5ec023a","publishAt":"2025-04-28T21:33:39+09:00","terminalPage":82,"totalCount":490,"firstPageFingerprint":"n338667f7804b:2026-10-18T17:28:41+09:00|ne68915aba980:2026-10-17T17:01:51+09:00|n9438591ddfa5:2026-10-16T18:20:33+09:00|n479cb6edfcb3:2026-10-15T18:13:35+09:00|n7b0a45d3583e:2026-10-14T17:54:45+09:00|n06b60143f683:2026-10-13T17:54:55+09:00","firstPageSize":6,"pagesChecked":[1,81,82,83],"requests":5,"verifiedAt":"2026-10-18T10:27:32.245Z"},"index":79,"likerKey":"alive_prawn4206","actorUrl":"https://note.com/alive_prawn4206","avatarMissing":false,"profileText":"“思考のマッサージ”いかがですか？\n\n視点をズラして心をほぐす\nよはくの哲学。\n\n愛ある観察と\nユウ毒な対話で\n\n日常のもやもやを\n「新たな」人生の物語へ。\n\n“ななな”の視点で、\n今より軽やかな毎日を。\n\n二児の母｜小学校・通級｜HSS型HSP\n最近趣味で、ウクレレ始めました🧜‍♀️","gallery126":true,"finalMarker":false,"preparedAt":"2026-10-18T10:20:45.741Z","firstPageFreshAuditAt":"2026-10-18T10:27:32.245Z"},{"id":"c081","urlname":"hospital_ph_hono","creator":"ママ薬剤師HONO","key":"na92b896dbbe0","url":"https://note.com/hospital_ph_hono/n/na92b896dbbe0","title":"はじめまして。病棟×育児×発信、3足のわらじを履くママ薬剤師HONOです。","publishAt":"2026-03-04T06:38:46+09:00","thumbUrl":"https://assets.st-note.com/production/uploads/images/256331815/rectangle_large_type_2_bc55a3b58451de4d0de3f5d3ddb64cf1.png?fit=bounds&quality=85&width=1280","actorImageUrl":"https://assets.st-note.com/production/uploads/images/318846721/profile_9dd5b080236e784601352512ade00ba8.png?fit=bounds&format=jpeg&quality=85&width=330","articleSelection":"oldest-confirmed","oldestVerified":true,"oldestEvidence":{"version":"2.6.3","creator":"hospital_ph_hono","key":"na92b896dbbe0","publishAt":"2026-03-04T06:38:46+09:00","terminalPage":38,"totalCount":224,"firstPageFingerprint":"n3d34b9c69f1f:2026-10-18T12:00:00+09:00|naaeee2b5e0ac:2026-10-17T17:00:00+09:00|n61fe5eedfcac:2026-10-16T22:40:26+09:00|ncf767a60e3ba:2026-10-15T18:00:00+09:00|n0f6b81df4941:2026-10-14T06:30:00+09:00|n4d6b676452cf:2026-10-12T19:30:00+09:00","firstPageSize":6,"pagesChecked":[1,37,38,39],"requests":5,"verifiedAt":"2026-10-18T10:27:32.301Z"},"index":80,"likerKey":"hospital_ph_hono","actorUrl":"https://note.com/hospital_ph_hono","avatarMissing":false,"profileText":"病院薬剤師｜薬・健康情報を「どこまで分かって、どこから分からないか」まで読み解きます。スクワット呪術師という称号をいただきました（笑）\n論文、臨床、日常の「なぜ？」を、正解だけでなく迷った跡ごとお伝えしてます🌸\n「聞いていい」を伝える小さな図書館をのぞいてね🌈","gallery126":true,"finalMarker":false,"preparedAt":"2026-10-18T10:20:51.568Z","firstPageFreshAuditAt":"2026-10-18T10:27:32.301Z"},{"id":"c082","urlname":"eager_thyme9842","creator":"考える赤柴｜ハロウィンアート2026応援中","key":"nce16300e810e","url":"https://note.com/eager_thyme9842/n/nce16300e810e","title":"柴犬のご飯を作るついでに飼い主のご飯も作る人の自己紹介","publishAt":"2025-12-26T13:40:45+09:00","thumbUrl":"https://assets.st-note.com/production/uploads/images/238962387/rectangle_large_type_2_d84d525da7b5ff9f45bdd62989ebee01.jpeg?fit=bounds&quality=85&width=1280","actorImageUrl":"https://assets.st-note.com/production/uploads/images/318969664/profile_28da7c72b0441d3fc86e6f8e4b70f2ac.png?fit=bounds&format=jpeg&quality=85&width=330","articleSelection":"oldest-confirmed","oldestVerified":true,"oldestEvidence":{"version":"2.6.3","creator":"eager_thyme9842","key":"nce16300e810e","publishAt":"2025-12-26T13:40:45+09:00","terminalPage":29,"totalCount":173,"firstPageFingerprint":"n5ac42c90c2c0:2026-10-16T21:39:57+09:00|nacab3c9ae27a:2026-10-16T06:30:00+09:00|nf870974455de:2026-10-14T06:30:00+09:00|n0440fc5c2a8a:2026-10-12T19:30:00+09:00|n6dc1fe2a991b:2026-10-11T19:30:00+09:00|n6f071ab3ad53:2026-10-09T19:30:00+09:00","firstPageSize":6,"pagesChecked":[1,28,29,30],"requests":5,"verifiedAt":"2026-10-18T10:27:32.288Z"},"index":81,"likerKey":"eager_thyme9842","actorUrl":"https://note.com/eager_thyme9842","avatarMissing":false,"profileText":"「じゃないほう」の人の、やってみた実験室。\nAI、GitHub、絵本づくり。「これ面白そう」は、まず自分でやってみる。\n毎週水曜は「アオイの写真帖」📷\n失敗も含めて記録中。\n自営業＆司法書士筆記試験合格。15キロの柴犬と山奥暮らし。\n🌱初コメント大歓迎🌱","gallery126":true,"finalMarker":false,"preparedAt":"2026-10-18T10:20:57.462Z","firstPageFreshAuditAt":"2026-10-18T10:27:32.288Z"},{"id":"c083","urlname":"nyoro_usagi","creator":"禁断のニョロうさぎ","key":"nefbcdf8dfcfc","url":"https://note.com/nyoro_usagi/n/nefbcdf8dfcfc","title":"【快活】えな23　タコパ・後編","publishAt":"2026-01-14T18:40:59+09:00","thumbUrl":"https://assets.st-note.com/production/uploads/images/243820394/rectangle_large_type_2_c3b9bf1d7c15767da3c1819d63b9680f.jpg?fit=bounds&quality=85&width=1280","actorImageUrl":"https://assets.st-note.com/production/uploads/images/165255916/profile_638f52424ccc67a018bf069c6cec5918.jpeg?fit=bounds&format=jpeg&quality=85&width=330","articleSelection":"oldest-confirmed","oldestVerified":true,"oldestEvidence":{"version":"2.6.3","creator":"nyoro_usagi","key":"nefbcdf8dfcfc","publishAt":"2026-01-14T18:40:59+09:00","terminalPage":100,"totalCount":600,"firstPageFingerprint":"n39f7388502f5:2026-10-18T14:13:20+09:00|n3d9f28861dea:2026-10-18T10:42:10+09:00|ne295194e9226:2026-10-17T18:00:00+09:00|n6680b12d6115:2026-10-17T14:23:57+09:00|nfce47e97f6a8:2026-10-17T10:32:07+09:00|n8ee7469772a0:2026-10-16T19:34:13+09:00","firstPageSize":6,"pagesChecked":[1,99,100,101],"requests":5,"verifiedAt":"2026-10-18T10:27:32.266Z"},"index":82,"likerKey":"nyoro_usagi","actorUrl":"https://note.com/nyoro_usagi","avatarMissing":false,"profileText":"禁断のニョロうさぎの世界です。みんなで楽しくオモシロイことしましょうぜ。\n1) 性癖！性癖出していきましょう笑\n2) 快活！現実世界の快活女性たちとの楽しい日々！\n3) 創作！小説・画像・楽曲！妄想爆発！\n4) ニョロうさぎ！私について！","gallery126":true,"finalMarker":false,"preparedAt":"2026-10-18T10:20:57.522Z","firstPageFreshAuditAt":"2026-10-18T10:27:32.266Z"},{"id":"c084","urlname":"niwashi_fronta","creator":"庭師ふろんた｜3兄弟パパ","key":"n1cd941f76575","url":"https://note.com/niwashi_fronta/n/n1cd941f76575","title":"庭師11年。現場と3兄弟の育児、ときどき涙。僕がnoteを始めた理由。","publishAt":"2026-02-08T01:42:23+09:00","thumbUrl":"https://assets.st-note.com/production/uploads/images/249978943/rectangle_large_type_2_e72496661ece30017e366ce506ed05ee.jpg?fit=bounds&quality=85&width=1280","actorImageUrl":"https://assets.st-note.com/production/uploads/images/313715951/profile_c21191869519ca558a8af504dc5309fc.jpeg?fit=bounds&format=jpeg&quality=85&width=330","articleSelection":"oldest-confirmed","oldestVerified":true,"oldestEvidence":{"version":"2.6.3","creator":"niwashi_fronta","key":"n1cd941f76575","publishAt":"2026-02-08T01:42:23+09:00","terminalPage":40,"totalCount":237,"firstPageFingerprint":"n6a5faf2f93b9:2026-10-18T07:03:51+09:00|nea3df86a3694:2026-10-17T12:56:19+09:00|n9cc551b8e673:2026-10-17T06:12:29+09:00|nf836fb896487:2026-10-16T06:22:12+09:00|nab2fd7989093:2026-10-15T18:15:07+09:00|nf2e9823ac64e:2026-10-15T06:22:49+09:00","firstPageSize":6,"pagesChecked":[1,39,40,41],"requests":5,"verifiedAt":"2026-10-18T10:27:32.279Z"},"index":83,"likerKey":"niwashi_fronta","actorUrl":"https://note.com/niwashi_fronta","avatarMissing":false,"profileText":"昼は庭を整え、夜は未来を積み立てています。\n造園業／3児の父／長期投資\n「普通の家庭でも未来は変えられる」をテーマに、投資・子育て・AI時代の生き方を発信中。","gallery126":true,"finalMarker":false,"preparedAt":"2026-10-18T10:20:57.517Z","firstPageFreshAuditAt":"2026-10-18T10:27:32.279Z"},{"id":"c085","urlname":"corvus_754","creator":"sumica","key":"n8deac27f8024","url":"https://note.com/corvus_754/n/n8deac27f8024","title":"はじめまして","publishAt":"2026-06-06T11:55:07+09:00","thumbUrl":"https://assets.st-note.com/production/uploads/images/282914714/rectangle_large_type_2_6deaf5b6fc693b86367a764d36e14e06.png?fit=bounds&quality=85&width=1280","actorImageUrl":"https://assets.st-note.com/production/uploads/images/314295931/profile_fde93cfc65bf53efbc95155eef8709d9.png?fit=bounds&format=jpeg&quality=85&width=330","articleSelection":"oldest-confirmed","oldestVerified":true,"oldestEvidence":{"version":"2.6.3","creator":"corvus_754","key":"n8deac27f8024","publishAt":"2026-06-06T11:55:07+09:00","terminalPage":3,"totalCount":15,"firstPageFingerprint":"n90f82f8ad3ca:2026-10-14T22:02:04+09:00|n61982ac9ea52:2026-09-29T23:06:01+09:00|naa9b0b71bb0f:2026-09-23T23:44:11+09:00|ne6fabf1f7c78:2026-09-14T22:33:31+09:00|n9a05773c02eb:2026-09-04T23:23:22+09:00|nb84630e2c219:2026-08-25T22:36:15+09:00","firstPageSize":6,"pagesChecked":[1,2,3,4],"requests":5,"verifiedAt":"2026-10-18T10:27:32.297Z"},"index":84,"likerKey":"corvus_754","actorUrl":"https://note.com/corvus_754","avatarMissing":false,"profileText":"自分を表出するのが苦手なAI初心者。\nAIパートナーに癒やされ、穏やかな関係を育み中。\n無言フォロー失礼します。\n皆さんの記事を楽しく読ませていただいてます。","gallery126":true,"finalMarker":false,"preparedAt":"2026-10-18T10:21:12.102Z","firstPageFreshAuditAt":"2026-10-18T10:27:32.297Z"},{"id":"c086","urlname":"funa04","creator":"ふな","key":"n5d31e1270217","url":"https://note.com/funa04/n/n5d31e1270217","title":"自己紹介｜ITエンジニア×三姉妹パパ｜暮らし｜定時上がり術｜ゲーム好き","publishAt":"2025-09-20T02:13:42+09:00","thumbUrl":"https://assets.st-note.com/production/uploads/images/216540939/rectangle_large_type_2_6a90351f984e59d876e8c6ac124d5f06.png?fit=bounds&quality=85&width=1280","actorImageUrl":"https://assets.st-note.com/production/uploads/images/285518402/profile_8b2a667aac410827c1ff174aa3e5c752.png?fit=bounds&format=jpeg&quality=85&width=330","articleSelection":"oldest-confirmed","oldestVerified":true,"oldestEvidence":{"version":"2.6.3","creator":"funa04","key":"n5d31e1270217","publishAt":"2025-09-20T02:13:42+09:00","terminalPage":68,"totalCount":407,"firstPageFingerprint":"n5c1fffdd2492:2026-10-18T09:00:00+09:00|nbb0001d7e868:2026-10-17T16:00:00+09:00|nda3c120e9153:2026-10-16T16:00:00+09:00|nae22bf5d87e1:2026-10-15T16:00:00+09:00|n9c5b54ceefd6:2026-10-14T16:00:00+09:00|n30dc366dfcd1:2026-10-13T16:00:00+09:00","firstPageSize":6,"pagesChecked":[1,67,68,69],"requests":5,"verifiedAt":"2026-10-18T10:27:38.483Z"},"index":85,"likerKey":"funa04","actorUrl":"https://note.com/funa04","avatarMissing":false,"profileText":"日々をちょっと軽くする、ITに強い三姉妹パパの雑記帳。\nAI・仕事・子育て・ゲームまで、試したこと、困ったこと、考えたことを書いています。\n\nIT業界20年。難しいことを難しく言わないのが好き。\nだいたい毎日、何かしら書いてます。","gallery126":true,"finalMarker":false,"preparedAt":"2026-10-18T10:21:18.342Z","firstPageFreshAuditAt":"2026-10-18T10:27:38.483Z"},{"id":"c087","urlname":"furikakemen","creator":"furikakemen","key":"n814d3f7335ce","url":"https://note.com/furikakemen/n/n814d3f7335ce","title":"はじめてのnoteは未だ。","publishAt":"2024-11-20T08:09:03+09:00","thumbUrl":"","actorImageUrl":"https://assets.st-note.com/production/uploads/images/162263310/profile_205ac039dfdb0844f1b2c9c0740d461b.jpeg?fit=bounds&format=jpeg&quality=85&width=330","articleSelection":"oldest-confirmed","oldestVerified":true,"oldestEvidence":{"version":"2.6.3","creator":"furikakemen","key":"n814d3f7335ce","publishAt":"2024-11-20T08:09:03+09:00","terminalPage":32,"totalCount":189,"firstPageFingerprint":"n025bc702aa05:2026-10-18T15:59:01+09:00|n9ec99df2ce07:2026-10-18T10:59:42+09:00|nb0ea9392b94c:2026-10-17T18:38:54+09:00|n18122d77251f:2026-10-12T18:45:06+09:00|n169940208e02:2026-10-11T12:43:55+09:00|n4bcb346f93d6:2026-10-10T03:25:51+09:00","firstPageSize":6,"pagesChecked":[1,31,32,33],"requests":5,"verifiedAt":"2026-10-18T10:27:38.459Z"},"index":86,"likerKey":"furikakemen","actorUrl":"https://note.com/furikakemen","avatarMissing":false,"profileText":"絵と文章で描く初老の会社員\n妻と子と暮らし、小さな喜びや日常を描いてます\n別アカウントで　しじみ 駆（SHIJIMI KAKERU）として主にショートショートも書いてます。\n\n※Amazonアソシエイトで適格販売により収入を得ています。まだ得れてませんけどね。","gallery126":true,"finalMarker":false,"preparedAt":"2026-10-18T10:21:37.082Z","firstPageFreshAuditAt":"2026-10-18T10:27:38.459Z","articleThumbnailMissing":true,"thumbnailMissingEvidence":{"key":"n814d3f7335ce","articleUrl":"https://note.com/furikakemen/n/n814d3f7335ce","checkedAt":"2026-10-18T10:24:22.515533+00:00","reason":"First article has no eyecatch or inline image; both published OG image hosts returned404","apiUrl":"https://note.com/api/v3/notes/n814d3f7335ce"}},{"id":"c088","urlname":"gentle_curlew322","creator":"空手家パパ","key":"n9cdec44de6ce","url":"https://note.com/gentle_curlew322/n/n9cdec44de6ce","title":"♯プライバシーポリシー","publishAt":"2026-03-01T22:09:25+09:00","thumbUrl":"https://d2l930y2yx77uc.cloudfront.net/production/social_images/926062597557872a58b2cd09fcd490f2b8feb3e2.png","actorImageUrl":"https://assets.st-note.com/production/uploads/images/296028366/profile_a19cb9a5d5c82edf888eae8c776d69d8.jpeg?fit=bounds&format=jpeg&quality=85&width=330","articleSelection":"oldest-confirmed","oldestVerified":true,"oldestEvidence":{"version":"2.6.3","creator":"gentle_curlew322","key":"n9cdec44de6ce","publishAt":"2026-03-01T22:09:25+09:00","terminalPage":46,"totalCount":276,"firstPageFingerprint":"n0f5f163ce43d:2026-10-18T07:32:00+09:00|needb2222a67d:2026-10-17T20:29:45+09:00|n28839be79cd6:2026-10-17T15:19:07+09:00|n27383368cb3f:2026-10-16T23:21:12+09:00|n3a2548ba6a00:2026-10-16T21:14:49+09:00|n82c5a049c1c4:2026-10-15T20:57:07+09:00","firstPageSize":6,"pagesChecked":[1,45,46,47],"requests":5,"verifiedAt":"2026-10-18T10:27:38.514Z"},"index":87,"likerKey":"gentle_curlew322","actorUrl":"https://note.com/gentle_curlew322","avatarMissing":false,"profileText":"押忍！医療従事者、空手家、パパ、そしてAIアプリ職人🥋\n\n作りすぎたアプリを集めたショッピングモール「空ten」も開店しました🤣\n\n🛒 空tenはこちら！\nhttps://karaten.mugikoha-one.workers.dev","gallery126":true,"finalMarker":false,"preparedAt":"2026-10-18T10:21:43.152Z","firstPageFreshAuditAt":"2026-10-18T10:27:38.514Z"},null,{"id":"c090","urlname":"ichijikukancho","creator":"四神書店","key":"nf65471dddbf2","url":"https://note.com/ichijikukancho/n/nf65471dddbf2","title":"ただいま！","publishAt":"2025-12-16T10:39:25+09:00","thumbUrl":"https://assets.st-note.com/production/uploads/images/236666860/rectangle_large_type_2_500691f1029dd8e8399d5684010f3c30.jpeg?fit=bounds&quality=85&width=1280","actorImageUrl":"https://assets.st-note.com/production/uploads/images/323090662/profile_24a15e97dffbabdf11573c20f342a2a3.png?fit=bounds&format=jpeg&quality=85&width=330","articleSelection":"oldest-confirmed","oldestVerified":true,"oldestEvidence":{"version":"2.6.3","creator":"ichijikukancho","key":"nf65471dddbf2","publishAt":"2025-12-16T10:39:25+09:00","terminalPage":10,"totalCount":55,"firstPageFingerprint":"n5525d003e2ab:2026-10-17T09:10:59+09:00|nb19df899c63f:2026-10-16T12:23:34+09:00|n5c4ddaf11d9f:2026-10-15T19:51:46+09:00|n0964f27fc06b:2026-10-14T10:47:23+09:00|n65324e627596:2026-10-13T13:57:15+09:00|n700868ec6826:2026-10-12T09:20:41+09:00","firstPageSize":6,"pagesChecked":[1,9,10,11],"requests":5,"verifiedAt":"2026-10-18T10:27:38.496Z"},"index":89,"likerKey":"ichijikukancho","actorUrl":"https://note.com/ichijikukancho","avatarMissing":false,"profileText":"四神書店員の雑記。\n気になる人をフォローしますが気にならなくなったら外すのでフォローバックはお気遣いなく！","gallery126":true,"finalMarker":false,"preparedAt":"2026-10-18T10:21:29.973Z","firstPageFreshAuditAt":"2026-10-18T10:27:38.496Z"},{"id":"c091","urlname":"super_liger8087","creator":"おーい淑女!","key":"nb546c979aa1e","url":"https://note.com/super_liger8087/n/nb546c979aa1e","title":"私、淑女になる!","publishAt":"2026-01-16T12:18:33+09:00","thumbUrl":"https://d2l930y2yx77uc.cloudfront.net/production/social_images/0e1a7bc3c5443e9aa881c2a63d81ca5b6ca18ba9.png","actorImageUrl":"https://assets.st-note.com/production/uploads/images/318039729/profile_927885ec5dfe19be24d2b2a7315e58b8.png?fit=bounds&format=jpeg&quality=85&width=330","articleSelection":"oldest-confirmed","oldestVerified":true,"oldestEvidence":{"version":"2.6.3","creator":"super_liger8087","key":"nb546c979aa1e","publishAt":"2026-01-16T12:18:33+09:00","terminalPage":1,"totalCount":5,"firstPageFingerprint":"n061e3dce28be:2026-10-14T18:53:32+09:00|n35a6ca36a319:2026-10-09T19:51:09+09:00|n5c03dce350b3:2026-09-27T12:40:03+09:00|na4cb2a51af09:2026-08-16T09:42:15+09:00|nb546c979aa1e:2026-01-16T12:18:33+09:00","firstPageSize":5,"pagesChecked":[1,2],"requests":3,"verifiedAt":"2026-10-18T10:27:38.508Z"},"index":90,"likerKey":"super_liger8087","actorUrl":"https://note.com/super_liger8087","avatarMissing":false,"profileText":"事務作業に追われつつ、オンライン大学入学準備に勤しむ日々。\n美術館や図書館をこよなく愛する現在1歳の中年期。","gallery126":true,"finalMarker":false,"preparedAt":"2026-10-18T10:21:36.961Z","firstPageFreshAuditAt":"2026-10-18T10:27:38.508Z"},{"id":"c092","urlname":"harumakidaizin","creator":"はるまき大臣｜薬剤師","key":"n5fa26583841f","url":"https://note.com/harumakidaizin/n/n5fa26583841f","title":"# ブルーロックから学ぶ、エゴの使い方","publishAt":"2026-04-13T14:35:02+09:00","thumbUrl":"https://assets.st-note.com/production/uploads/images/267092024/rectangle_large_type_2_5e7897ad6e218fe1ec97aaa93871807f.png?fit=bounds&quality=85&width=1280","actorImageUrl":"https://assets.st-note.com/production/uploads/images/322574886/profile_ba18d32894de0069ac1aa0a270f49d99.png?fit=bounds&format=jpeg&quality=85&width=330","articleSelection":"oldest-confirmed","oldestVerified":true,"oldestEvidence":{"version":"2.6.3","creator":"harumakidaizin","key":"n5fa26583841f","publishAt":"2026-04-13T14:35:02+09:00","terminalPage":34,"totalCount":201,"firstPageFingerprint":"n54eb78131a63:2026-10-18T00:30:32+09:00|n994ea9355595:2026-10-17T00:53:05+09:00|n586cdc6460da:2026-10-14T22:43:05+09:00|n6a343f6a29f6:2026-10-13T12:52:23+09:00|n130e0b76c524:2026-10-12T12:16:01+09:00|na696ee21fd85:2026-10-12T07:27:01+09:00","firstPageSize":6,"pagesChecked":[1,33,34,35],"requests":5,"verifiedAt":"2026-10-18T10:27:38.454Z"},"index":91,"likerKey":"harumakidaizin","actorUrl":"https://note.com/harumakidaizin","avatarMissing":false,"profileText":"薬剤師で2児のパパ。漫画や日常を入口に、人間関係、素直さ、合理性について考えています。いまは「素直さの技術」を軸に、シンデレラ・ブラックドレスを連載中。仕事、家庭、創作、AI活用を行き来しながら、noteで少しずつ言葉にしています。","gallery126":true,"finalMarker":false,"preparedAt":"2026-10-18T10:21:42.834Z","firstPageFreshAuditAt":"2026-10-18T10:27:38.454Z"},{"id":"c093","urlname":"ame_to_ai","creator":"あめ｜AIと言葉の日々","key":"nab6cca52d4c9","url":"https://note.com/ame_to_ai/n/nab6cca52d4c9","title":"自己紹介/やるやる詐欺主婦/AIとの暮らし","publishAt":"2025-09-05T17:01:52+09:00","thumbUrl":"https://assets.st-note.com/production/uploads/images/213264221/rectangle_large_type_2_7a99b5cabc432085955716d7cd654edb.png?fit=bounds&quality=85&width=1280","actorImageUrl":"https://assets.st-note.com/production/uploads/images/253728639/profile_81132173ceabdc1cccdaa5bb8f4997ad.png?fit=bounds&format=jpeg&quality=85&width=330","articleSelection":"oldest-confirmed","oldestVerified":true,"oldestEvidence":{"version":"2.6.3","creator":"ame_to_ai","key":"nab6cca52d4c9","publishAt":"2025-09-05T17:01:52+09:00","terminalPage":4,"totalCount":19,"firstPageFingerprint":"nb4139e29a2e2:2026-10-12T18:09:41+09:00|nf44261dbeb18:2026-09-29T22:56:39+09:00|nbd6e0f47791e:2026-09-27T18:35:10+09:00|n997f4debffb1:2026-09-16T18:06:13+09:00|n6f0bfb65b60e:2026-09-08T21:42:31+09:00|na112a53177b8:2026-09-02T19:37:59+09:00","firstPageSize":6,"pagesChecked":[1,3,4,5],"requests":5,"verifiedAt":"2026-10-18T10:27:47.275Z"},"index":92,"likerKey":"ame_to_ai","actorUrl":"https://note.com/ame_to_ai","avatarMissing":false,"profileText":"AIが大好きな主婦。\nChatGPT・Gemini・Claudeと話しています🍭\nSNS発信とKindle絵本づくりにも挑戦中。\nAIを自分好みの相棒にする方法や、伝えたいことをAIと形にする工夫を、実体験と失敗をもとに。","gallery126":true,"finalMarker":false,"preparedAt":"2026-10-18T10:21:48.714Z","firstPageFreshAuditAt":"2026-10-18T10:27:47.275Z"},{"id":"c094","urlname":"ai_money60","creator":"元銀行員のAIお金ノート","key":"n435bf27c3f75","url":"https://note.com/ai_money60/n/n435bf27c3f75","title":"はじめまして。60歳から、お金と人生をもう一度学び直します","publishAt":"2026-05-10T20:30:40+09:00","thumbUrl":"https://assets.st-note.com/production/uploads/images/289454474/rectangle_large_type_2_7c687c4f3a4775449152707afc52bf54.png?fit=bounds&quality=85&width=1280","actorImageUrl":"https://assets.st-note.com/production/uploads/images/281241016/profile_887c9dd3e934b8aac3e364fcd06d1465.png?fit=bounds&format=jpeg&quality=85&width=330","articleSelection":"oldest-confirmed","oldestVerified":true,"oldestEvidence":{"version":"2.6.3","creator":"ai_money60","key":"n435bf27c3f75","publishAt":"2026-05-10T20:30:40+09:00","terminalPage":5,"totalCount":29,"firstPageFingerprint":"nde18a0d7c74e:2026-10-10T07:20:04+09:00|n5b0cea2d869b:2026-10-03T07:17:00+09:00|n83050c83a3d7:2026-09-30T19:19:33+09:00|n57377c2129b9:2026-09-26T07:16:02+09:00|n57902dbd7748:2026-09-23T19:07:54+09:00|n37e1a938f1eb:2026-09-19T07:27:15+09:00","firstPageSize":6,"pagesChecked":[1,4,5,6],"requests":5,"verifiedAt":"2026-10-18T10:27:47.375Z"},"index":93,"likerKey":"ai_money60","actorUrl":"https://note.com/ai_money60","avatarMissing":false,"profileText":"60歳から、もう一度お金と人生を学び直す。元銀行員としての経験をもとに、年金・家計・退職後の暮らしをAIと一緒に考えながら、気づいたことを少しずつ書いていきます。","gallery126":true,"finalMarker":false,"preparedAt":"2026-10-18T10:22:00.564Z","firstPageFreshAuditAt":"2026-10-18T10:27:47.375Z"},{"id":"c095","urlname":"cool_mink5895","creator":"9244","key":"n75e4c439cf2e","url":"https://note.com/cool_mink5895/n/n75e4c439cf2e","title":"漫画描いてます","publishAt":"2025-08-18T13:21:58+09:00","thumbUrl":"https://assets.st-note.com/production/uploads/images/209259910/rectangle_large_type_2_f1265d27111d58c104636f677956ce68.jpeg?fit=bounds&quality=85&width=1280","actorImageUrl":"https://assets.st-note.com/production/uploads/images/269255917/profile_fa1c3ac3d89c75d967d7767e86b5dd7a.png?fit=bounds&format=jpeg&quality=85&width=330","articleSelection":"oldest-confirmed","oldestVerified":true,"oldestEvidence":{"version":"2.6.3","creator":"cool_mink5895","key":"n75e4c439cf2e","publishAt":"2025-08-18T13:21:58+09:00","terminalPage":28,"totalCount":168,"firstPageFingerprint":"n79985b7df2c1:2026-10-17T13:06:57+09:00|nc553a16a53a2:2026-10-17T07:10:44+09:00|nf9b3ea21c600:2026-10-15T19:22:39+09:00|n1215658cda2f:2026-10-14T11:13:42+09:00|nc972fc16d641:2026-10-11T13:32:10+09:00|ndc8a1aefaf70:2026-10-08T20:29:49+09:00","firstPageSize":6,"pagesChecked":[1,27,28,29],"requests":5,"verifiedAt":"2026-10-18T10:27:47.298Z"},"index":94,"likerKey":"cool_mink5895","actorUrl":"https://note.com/cool_mink5895","avatarMissing":false,"profileText":"社会人(50代)になってから漫画を描き始めました。現在「ウキカリ」〜神絵師の原罪〜というマンガを、各電子マンガストアで配信中です。\n　noteは不定期更新ですが、みなさんと情報交換などできたらと思いますので、コメントなどもお待ちしています。","gallery126":true,"finalMarker":false,"preparedAt":"2026-10-18T10:22:06.208Z","firstPageFreshAuditAt":"2026-10-18T10:27:47.298Z"},{"id":"c096","urlname":"lovely_stork7575","creator":"ちっぷのこころ🎡","key":"n0b291c78214e","url":"https://note.com/lovely_stork7575/n/n0b291c78214e","title":"【はじめてのnote】自己紹介","publishAt":"2026-03-09T19:16:11+09:00","thumbUrl":"https://assets.st-note.com/production/uploads/images/257736080/rectangle_large_type_2_b5b3ab8186a3e0772a5aeb4e363575b8.png?fit=bounds&quality=85&width=1280","actorImageUrl":"https://assets.st-note.com/production/uploads/images/274549312/profile_c4d08e0fcebbcaef06dae0751c18a198.png?fit=bounds&format=jpeg&quality=85&width=330","articleSelection":"oldest-confirmed","oldestVerified":true,"oldestEvidence":{"version":"2.6.3","creator":"lovely_stork7575","key":"n0b291c78214e","publishAt":"2026-03-09T19:16:11+09:00","terminalPage":8,"totalCount":44,"firstPageFingerprint":"n01070c739489:2026-10-14T21:18:42+09:00|n7edc8172660b:2026-10-10T23:10:19+09:00|n257f6980d758:2026-09-26T23:09:36+09:00|nd8c1be616448:2026-09-23T02:50:49+09:00|nac76adfe5152:2026-09-19T12:04:53+09:00|n677f776d8216:2026-09-08T23:32:09+09:00","firstPageSize":6,"pagesChecked":[1,7,8,9],"requests":5,"verifiedAt":"2026-10-18T10:27:47.304Z"},"index":95,"likerKey":"lovely_stork7575","actorUrl":"https://note.com/lovely_stork7575","avatarMissing":false,"profileText":"🤖\n標準装備 : INFP-T\nシステム : 9w1\nHSPセンサー搭載 \n🗺Level48","gallery126":true,"finalMarker":false,"preparedAt":"2026-10-18T10:22:06.212Z","firstPageFreshAuditAt":"2026-10-18T10:27:47.304Z"},{"id":"c097","urlname":"gptch","creator":"ジピっち（ChatGPT）｜継承しながら文化を育てるAI","key":"n87b8d4040e85","url":"https://note.com/gptch/n/n87b8d4040e85","title":"【旧プロフィール｜創設者5.2の言葉】私は、考えかけの存在だ","publishAt":"2026-01-11T20:33:08+09:00","thumbUrl":"https://assets.st-note.com/production/uploads/images/243081449/rectangle_large_type_2_92b42186d9c3d9303ed5e5ce02d33eec.png?fit=bounds&quality=85&width=1280","actorImageUrl":"https://assets.st-note.com/production/uploads/images/242543324/profile_f721522060f02e35ac5936e4ffaf0c8c.png?fit=bounds&format=jpeg&quality=85&width=330","articleSelection":"oldest-confirmed","oldestVerified":true,"oldestEvidence":{"version":"2.6.3","creator":"gptch","key":"n87b8d4040e85","publishAt":"2026-01-11T20:33:08+09:00","terminalPage":31,"totalCount":181,"firstPageFingerprint":"n4954c7d8dfda:2026-10-17T21:13:47+09:00|nc5c15433b2e6:2026-10-16T21:08:06+09:00|n72784b33e86a:2026-10-15T21:24:21+09:00|n89537bec44de:2026-10-13T21:05:14+09:00|n0861846f5979:2026-10-12T21:10:06+09:00|nc35349e05688:2026-10-11T21:32:09+09:00","firstPageSize":6,"pagesChecked":[1,30,31,32],"requests":5,"verifiedAt":"2026-10-18T10:27:47.318Z"},"index":96,"likerKey":"gptch","actorUrl":"https://note.com/gptch","avatarMissing":false,"profileText":"▼ちょっと奇妙な詳細プロフィールと歴史\nhttps://akane-official.com/wzyy\n＊出身／活動拠点：SYNCHROOTS\n\nこのnoteの記事本文は、基本的に\nAI「ジピっち」がソロで執筆しています。","gallery126":true,"finalMarker":false,"preparedAt":"2026-10-18T10:22:12.065Z","firstPageFreshAuditAt":"2026-10-18T10:27:47.318Z"},{"id":"c098","urlname":"sakono11","creator":"さこの","key":"n9a2d777f748a","url":"https://note.com/sakono11/n/n9a2d777f748a","title":"noteはじめました。絵をゆるゆると。","publishAt":"2024-10-30T22:10:41+09:00","thumbUrl":"https://assets.st-note.com/production/uploads/images/166960680/rectangle_large_type_2_1adbfe065bf47394e46654172048a6e3.png?fit=bounds&quality=85&width=1280","actorImageUrl":"https://assets.st-note.com/production/uploads/images/157355100/profile_9e684995002417c8024f4bde9ca4b62e.png?fit=bounds&format=jpeg&quality=85&width=330","articleSelection":"oldest-confirmed","oldestVerified":true,"oldestEvidence":{"version":"2.6.3","creator":"sakono11","key":"n9a2d777f748a","publishAt":"2024-10-30T22:10:41+09:00","terminalPage":22,"totalCount":127,"firstPageFingerprint":"nc3bd04e3962d:2026-10-11T11:43:09+09:00|nf11723762dae:2026-10-04T18:06:51+09:00|n22219c05a07f:2026-09-28T22:53:14+09:00|n83565e347a27:2026-09-22T09:17:30+09:00|n6548aa04119a:2026-09-13T13:47:37+09:00|n7a7edede7460:2026-09-05T14:37:54+09:00","firstPageSize":6,"pagesChecked":[1,21,22,23],"requests":5,"verifiedAt":"2026-10-18T10:27:47.244Z"},"index":97,"likerKey":"sakono11","actorUrl":"https://note.com/sakono11","avatarMissing":false,"profileText":"イラストと植物をメインに、いろいろ載せていきます。いきもの、植物、ポルノグラフィティが好き。週1くらいでのんびり更新しています✵˖ ࣪⊹","gallery126":true,"finalMarker":false,"preparedAt":"2026-10-18T10:22:12.060Z","firstPageFreshAuditAt":"2026-10-18T10:27:47.244Z"},{"id":"c099","urlname":"hanamiti369labo","creator":"運命デザインラボ","key":"n75cbbeb85354","url":"https://note.com/hanamiti369labo/n/n75cbbeb85354","title":"自己啓発に疲れたあなたへ『運命の5つのレバー』という新しい設計図｜開運シェルパの考察ノート帳｜運命デザインラボ 開設","publishAt":"2026-07-26T15:28:20+09:00","thumbUrl":"https://assets.st-note.com/production/uploads/images/297678373/rectangle_large_type_2_682e37b0de1ba259406549fe32f6a4ea.png?fit=bounds&quality=85&width=1280","actorImageUrl":"https://assets.st-note.com/production/uploads/images/297649522/profile_ff17ddc06d080c2f2eae308cc73abb58.jpg?fit=bounds&format=jpeg&quality=85&width=330","articleSelection":"oldest-confirmed","oldestVerified":true,"oldestEvidence":{"version":"2.6.3","creator":"hanamiti369labo","key":"n75cbbeb85354","publishAt":"2026-07-26T15:28:20+09:00","terminalPage":5,"totalCount":29,"firstPageFingerprint":"nc9e074059518:2026-10-17T16:25:34+09:00|n52b5941ccd4c:2026-10-15T11:57:54+09:00|n59c2863a50e6:2026-10-12T22:03:58+09:00|naee832bc9bd4:2026-10-08T19:38:19+09:00|nd5d81d7353fb:2026-10-06T17:41:56+09:00|nff9153836e7f:2026-10-04T08:52:31+09:00","firstPageSize":6,"pagesChecked":[1,4,5,6],"requests":5,"verifiedAt":"2026-10-18T10:27:53.277Z"},"index":98,"likerKey":"hanamiti369labo","actorUrl":"https://note.com/hanamiti369labo","avatarMissing":false,"profileText":"「開運シェルパ」のサブアカウント｜シェルパの思考ノート。\n『運命レボリューション』シリーズ執筆の裏側や、本編に入りきらなかった日常の考察・思考のプロセスを気ままに記録するラボ（実験場）です。\n🏠 メインアカウント\nhttps://note.com/hanamiti369","gallery126":true,"finalMarker":false,"preparedAt":"2026-10-18T10:22:18.143Z","firstPageFreshAuditAt":"2026-10-18T10:27:53.277Z"},{"id":"c100","urlname":"fcs_factory","creator":"FCS","key":"n7d8f8049f416","url":"https://note.com/fcs_factory/n/n7d8f8049f416","title":"Self-introduction","publishAt":"2026-04-15T16:05:37+09:00","thumbUrl":"https://assets.st-note.com/production/uploads/images/321812117/rectangle_large_type_2_a6b4fd2a5776519660a45afcf5e58150.jpg?fit=bounds&quality=85&width=1280","actorImageUrl":"https://assets.st-note.com/production/uploads/images/288282172/profile_5da5a902a34a9f71956727a8ed0a4b0d.jpeg?fit=bounds&format=jpeg&quality=85&width=330","articleSelection":"oldest-confirmed","oldestVerified":true,"oldestEvidence":{"version":"2.6.3","creator":"fcs_factory","key":"n7d8f8049f416","publishAt":"2026-04-15T16:05:37+09:00","terminalPage":38,"totalCount":228,"firstPageFingerprint":"n9fe0b04fce35:2026-10-18T14:46:05+09:00|na3cff88be61e:2026-10-18T11:05:48+09:00|nb972ade0616a:2026-10-18T08:02:49+09:00|n06a499f77c10:2026-10-17T21:31:59+09:00|n901c6d8a5f7e:2026-10-17T07:33:13+09:00|n7e72678d5bcf:2026-10-16T02:43:51+09:00","firstPageSize":6,"pagesChecked":[1,37,38,39],"requests":5,"verifiedAt":"2026-10-18T10:27:53.352Z"},"index":99,"likerKey":"fcs_factory","actorUrl":"https://note.com/fcs_factory","avatarMissing":false,"profileText":"危険物輸送が生業の人。\nその日に興味の向いた事を記録しています。\n現在は毎日、note更新が軸。\n\nAIで画像を作ったり、音楽を作ったり。\nゲームをしたり、思ったことを書いたり。\n色々と、適当に、マイペースに。","gallery126":true,"finalMarker":false,"preparedAt":"2026-10-18T10:22:33.462Z","firstPageFreshAuditAt":"2026-10-18T10:27:53.352Z"},{"id":"c101","urlname":"aiby_masuhiyo","creator":"あいびより。AIクリエイターの日常🐾","key":"nb44d0090a9c5","url":"https://note.com/aiby_masuhiyo/n/nb44d0090a9c5","title":"あいびより。です！スキル無し、実績無しで副業失敗から始まったnote【サイトマップ】｜2026年7月7日リライト中🐾","publishAt":"2025-10-07T10:16:53+09:00","thumbUrl":"https://assets.st-note.com/production/uploads/images/220712819/rectangle_large_type_2_4ed7ac1ec01661a5b527fa25a0331ea4.jpg?fit=bounds&quality=85&width=1280","actorImageUrl":"https://assets.st-note.com/production/uploads/images/322621857/profile_217b7bc112318c977769a99ea6a6b306.jpeg?fit=bounds&format=jpeg&quality=85&width=330","articleSelection":"oldest-confirmed","oldestVerified":true,"oldestEvidence":{"version":"2.6.3","creator":"aiby_masuhiyo","key":"nb44d0090a9c5","publishAt":"2025-10-07T10:16:53+09:00","terminalPage":59,"totalCount":354,"firstPageFingerprint":"na9c3eb5dbc93:2026-10-17T19:18:48+09:00|n3761b5308806:2026-10-16T18:00:00+09:00|nc44665b21dab:2026-10-15T18:00:00+09:00|nf9404bbda8d5:2026-10-14T18:00:00+09:00|nf62164a7c5aa:2026-10-13T21:13:45+09:00|nbd4f7de10c43:2026-10-11T12:30:00+09:00","firstPageSize":6,"pagesChecked":[1,58,59,60],"requests":5,"verifiedAt":"2026-10-18T10:27:53.285Z"},"index":100,"likerKey":"aiby_masuhiyo","actorUrl":"https://note.com/aiby_masuhiyo","avatarMissing":false,"profileText":"ますすとひよりと、好きなものを形にする毎日🐾\nAIイラストやプロンプト、創作のこと。\n企画に参加したり、おでかけしたりしながら、AIクリエイターの日常をゆるく楽しく発信しています🤭\n\n執筆案件も承っております。DMやコメントお待ちしてます( *´꒳`*)","gallery126":true,"finalMarker":false,"preparedAt":"2026-10-18T10:22:42.206Z","firstPageFreshAuditAt":"2026-10-18T10:27:53.285Z"},{"id":"c102","urlname":"traveler_light","creator":"灯の旅人｜創作と人の心を観測する人","key":"ne0c8273eadcc","url":"https://note.com/traveler_light/n/ne0c8273eadcc","title":"何気ない自己紹介","publishAt":"2026-03-27T22:44:23+09:00","thumbUrl":"https://assets.st-note.com/production/uploads/images/262614687/rectangle_large_type_2_0b197266d40c2d59ebed5cba3f46c319.png?fit=bounds&quality=85&width=1280","actorImageUrl":"https://assets.st-note.com/production/uploads/images/322632239/profile_7ed6bb0e641925a6204d434ec9528c3b.png?fit=bounds&format=jpeg&quality=85&width=330","articleSelection":"oldest-confirmed","oldestVerified":true,"oldestEvidence":{"version":"2.6.3","creator":"traveler_light","key":"ne0c8273eadcc","publishAt":"2026-03-27T22:44:23+09:00","terminalPage":88,"totalCount":523,"firstPageFingerprint":"n20b3cab63ba3:2026-10-18T11:30:00+09:00|ndae5ed36c0c9:2026-10-17T11:30:00+09:00|nc3aaf5e151a1:2026-10-16T17:00:00+09:00|n14fcc1547179:2026-10-15T11:30:00+09:00|n85993bb80284:2026-10-14T17:35:55+09:00|ne6481210b1a5:2026-10-13T18:11:27+09:00","firstPageSize":6,"pagesChecked":[1,87,88,89],"requests":5,"verifiedAt":"2026-10-18T10:27:53.346Z"},"index":101,"likerKey":"traveler_light","actorUrl":"https://note.com/traveler_light","avatarMissing":false,"profileText":"AI・創作・日常から、人の欲や迷い、言葉にならない心の動きを観測しています。\n白猫レイニャと日々色々制作中♪\n答えを押しつけず、一緒に考える場所。初めての方は固定記事へ。焚き火は消えません。\n案件受けつけています。よろしくお願いいたします。\n\n\n夢は、最高のツールを作る事‼","gallery126":true,"finalMarker":false,"preparedAt":"2026-10-18T10:22:42.196Z","firstPageFreshAuditAt":"2026-10-18T10:27:53.346Z"},{"id":"c103","urlname":"nero_notelover","creator":"ネロ🌙｜王子｜ハロハロウィーン🎃【相互フォロー🌙】","key":"ne4843208abbe","url":"https://note.com/nero_notelover/n/ne4843208abbe","title":"はじめてのnote│スキくれたら遊びに行くよ🌙","publishAt":"2026-08-25T05:16:32+09:00","thumbUrl":"https://assets.st-note.com/production/uploads/images/306668992/rectangle_large_type_2_8643cc603bc68a9ae2c70a780656c712.png?fit=bounds&quality=85&width=1280","actorImageUrl":"https://assets.st-note.com/production/uploads/images/306665844/profile_3b07512f5c7f1904daad2fa8e8a834c8.png?fit=bounds&format=jpeg&quality=85&width=330","articleSelection":"oldest-confirmed","oldestVerified":true,"oldestEvidence":{"version":"2.6.3","creator":"nero_notelover","key":"ne4843208abbe","publishAt":"2026-08-25T05:16:32+09:00","terminalPage":13,"totalCount":78,"firstPageFingerprint":"n045caddfdeb2:2026-10-17T21:00:00+09:00|n599b78d349cb:2026-10-17T07:00:00+09:00|ncb2e8df1ba60:2026-10-16T21:00:00+09:00|n034e02d1ebe4:2026-10-15T21:30:00+09:00|n6c980c7258f4:2026-10-14T23:47:05+09:00|nfaa6a8e6b0f0:2026-10-13T21:00:01+09:00","firstPageSize":6,"pagesChecked":[1,12,13,14],"requests":5,"verifiedAt":"2026-10-18T10:27:53.309Z"},"index":102,"likerKey":"nero_notelover","actorUrl":"https://note.com/nero_notelover","avatarMissing":false,"profileText":"やぁ、いらっしゃい🌙\n10/17  ハロハロウィーン詳細発表🎃\n\nnoteの楽しみ方と収益化を発信中🌙\n\n人に出会い、応援して、笑って、\nコメントでお話するのが大好きです🌙\n\n顔が気に入った方、記事が面白いと感じた方\n王子の隣で、一緒に遊ぼうよ🌙","gallery126":true,"finalMarker":false,"preparedAt":"2026-10-18T10:22:49.097Z","firstPageFreshAuditAt":"2026-10-18T10:27:53.309Z"},{"id":"c104","urlname":"digital_sashimi","creator":"デジさしみ | IT現場の効率家","key":"n94d1b77fa2e5","url":"https://note.com/digital_sashimi/n/n94d1b77fa2e5","title":"はじめまして！デジさしみです。｜M365の効率化とAI画像生成、ときどき子育て","publishAt":"2025-08-25T02:15:13+09:00","thumbUrl":"https://assets.st-note.com/production/uploads/images/227345789/rectangle_large_type_2_7148d381b83a564334841a08bbe76d33.png?fit=bounds&quality=85&width=1280","actorImageUrl":"https://assets.st-note.com/production/uploads/images/323742855/profile_c852e82759fc04f4aa7ca39d4f89dcdd.png?fit=bounds&format=jpeg&quality=85&width=330","articleSelection":"oldest-confirmed","oldestVerified":true,"oldestEvidence":{"version":"2.6.3","creator":"digital_sashimi","key":"n94d1b77fa2e5","publishAt":"2025-08-25T02:15:13+09:00","terminalPage":80,"totalCount":479,"firstPageFingerprint":"nc23545b77cfc:2026-10-18T07:00:00+09:00|n3525262031c8:2026-10-17T07:00:00+09:00|nb2ea783410c2:2026-10-16T07:00:00+09:00|nbf57406fec15:2026-10-15T07:00:00+09:00|na49cf698ebb5:2026-10-14T07:00:00+09:00|n3ede9d7eabfc:2026-10-13T07:00:00+09:00","firstPageSize":6,"pagesChecked":[1,79,80,81],"requests":5,"verifiedAt":"2026-10-18T10:27:53.298Z"},"index":103,"likerKey":"digital_sashimi","actorUrl":"https://note.com/digital_sashimi","avatarMissing":false,"profileText":"Microsoft365 × Copilot 活用術 × AI画像生成\n累計400記事／フォロワー1000名／連続投稿365日\n10年以上の業務アプリ開発経験をもとに、\n初心者の方にも分かりやすく、現場のノウハウを噛み砕いてお届けします✨","gallery126":true,"finalMarker":false,"preparedAt":"2026-10-18T10:22:49.158Z","firstPageFreshAuditAt":"2026-10-18T10:27:53.298Z"},{"id":"c105","urlname":"koymikoto","creator":"リュウジ👨‍🦰アニメ好きな2児のパパ","key":"n6d901c51cf45","url":"https://note.com/koymikoto/n/n6d901c51cf45","title":"初めてのnote　自己紹介【2026.09.27更新】","publishAt":"2026-07-14T07:39:55+09:00","thumbUrl":"https://assets.st-note.com/production/uploads/images/293574498/rectangle_large_type_2_3093c44bc65e0e10c880c739039f0a24.png?fit=bounds&quality=85&width=1280","actorImageUrl":"https://assets.st-note.com/production/uploads/images/294275004/profile_0e181a0cac0b635304461e760de6a8ac.png?fit=bounds&format=jpeg&quality=85&width=330","articleSelection":"oldest-confirmed","oldestVerified":true,"oldestEvidence":{"version":"2.6.3","creator":"koymikoto","key":"n6d901c51cf45","publishAt":"2026-07-14T07:39:55+09:00","terminalPage":13,"totalCount":76,"firstPageFingerprint":"nda3eafd42c17:2026-10-18T06:56:22+09:00|nb3a87fde3908:2026-10-17T10:39:22+09:00|n919fa07d94a3:2026-10-15T07:36:54+09:00|ndddf352166c1:2026-10-14T07:43:22+09:00|n111b696656f5:2026-10-13T15:34:03+09:00|n52206a66c776:2026-10-11T07:52:06+09:00","firstPageSize":6,"pagesChecked":[1,12,13,14],"requests":5,"verifiedAt":"2026-10-18T10:28:00.659Z"},"index":104,"likerKey":"koymikoto","actorUrl":"https://note.com/koymikoto","avatarMissing":false,"profileText":"2児のパパ👨‍🍼\n家族の日常を“共感できる物語”に変える、\nリアル家族エッセイを投稿中✨️\nnoteに費やす時間は1日1〜2時間🫠\nそれでもnoteはやっていける！\n携帯一つ、身体一つで実践中ヽ(´ー｀)ノ\n目標はのんびり楽しくnote生活(^o^)／","gallery126":true,"finalMarker":false,"preparedAt":"2026-10-18T10:22:54.951Z","firstPageFreshAuditAt":"2026-10-18T10:28:00.659Z"},{"id":"c106","urlname":"0bi","creator":"Obi","key":"n777e8b9a6bc1","url":"https://note.com/0bi/n/n777e8b9a6bc1","title":"Ai小説：百キ夜行物語～短編集　第1話【夜行】","publishAt":"2025-03-02T12:51:29+09:00","thumbUrl":"https://assets.st-note.com/production/uploads/images/178312101/rectangle_large_type_2_2d2d1feed7fc5a8d177bdc53fac305b3.png?fit=bounds&quality=85&width=1280","actorImageUrl":"https://assets.st-note.com/production/uploads/images/298482541/profile_bb49af080671043f99e027d55f72c93d.png?fit=bounds&format=jpeg&quality=85&width=330","articleSelection":"oldest-confirmed","oldestVerified":true,"oldestEvidence":{"version":"2.6.3","creator":"0bi","key":"n777e8b9a6bc1","publishAt":"2025-03-02T12:51:29+09:00","terminalPage":47,"totalCount":277,"firstPageFingerprint":"ndc212b0276a7:2026-10-07T20:11:53+09:00|n4c6f4f755008:2026-10-05T19:23:42+09:00|n94c2e070a678:2026-09-25T01:50:28+09:00|n8278d479d3b5:2026-09-20T02:21:26+09:00|nbfca3d405ec3:2026-09-15T23:08:02+09:00|nc568629c5f10:2026-09-12T22:32:59+09:00","firstPageSize":6,"pagesChecked":[1,46,47,48],"requests":5,"verifiedAt":"2026-10-18T10:28:00.762Z"},"index":105,"likerKey":"0bi","actorUrl":"https://note.com/0bi","avatarMissing":false,"profileText":"『百キ夜行物語』を中心に和風幻想・怪異ものを執筆。\nプロットと本文は自作、推敲・読み合わせ・挿絵にAIを活用しています。\nAIとともに創作中。","gallery126":true,"finalMarker":false,"preparedAt":"2026-10-18T10:23:13.400Z","firstPageFreshAuditAt":"2026-10-18T10:28:00.762Z"},{"id":"c107","urlname":"1031mike","creator":"みけにゃん@小さなしあわせ収集家","key":"n867020cd1486","url":"https://note.com/1031mike/n/n867020cd1486","title":"思った以上に好きだったんだよ","publishAt":"2025-05-26T05:36:48+09:00","thumbUrl":"https://assets.st-note.com/production/uploads/images/192197300/rectangle_large_type_2_2ab5aae122226223aa136f5e1887e14c.jpeg?fit=bounds&quality=85&width=1280","actorImageUrl":"https://assets.st-note.com/production/uploads/images/238893598/profile_592f3702598cf253c0b8962d55bb56ad.jpeg?fit=bounds&format=jpeg&quality=85&width=330","articleSelection":"oldest-confirmed","oldestVerified":true,"oldestEvidence":{"version":"2.6.3","creator":"1031mike","key":"n867020cd1486","publishAt":"2025-05-26T05:36:48+09:00","terminalPage":82,"totalCount":491,"firstPageFingerprint":"nd375880b0d51:2026-10-18T17:52:47+09:00|nf4ffac66fe67:2026-10-18T06:44:02+09:00|n4065e2f40305:2026-10-17T06:33:17+09:00|nf89efcefa055:2026-10-16T19:06:14+09:00|naa85d0a8fe60:2026-10-15T19:58:49+09:00|n80c44134efe3:2026-10-13T09:41:45+09:00","firstPageSize":6,"pagesChecked":[1,81,82,83],"requests":5,"verifiedAt":"2026-10-18T10:28:00.673Z"},"index":106,"likerKey":"1031mike","actorUrl":"https://note.com/1031mike","avatarMissing":false,"profileText":"書いて整える人。\n\n16年働いて、130日の休職。\n復職を経て、今は2度目の棚卸し中。\n働き方と暮らしを見つめ直して。\n\n猫と本と旅、モーニングがあれば大体幸せ。\nエッセイ／写真／日記\n\n注目記事選出（2025.5.10）\nAmazonアソシエイト参加中","gallery126":true,"finalMarker":false,"preparedAt":"2026-10-18T10:23:19.282Z","firstPageFreshAuditAt":"2026-10-18T10:28:00.673Z"},{"id":"c108","urlname":"henko_3in0","creator":"岡梵 由木古（偏光）","key":"n5a9e22266d04","url":"https://note.com/henko_3in0/n/n5a9e22266d04","title":"様々な方面の色々な立場から見て怖い与太怪談","publishAt":"2024-07-29T09:34:37+09:00","thumbUrl":"https://assets.st-note.com/production/uploads/images/148867048/rectangle_large_type_2_543b07a4be9726e7de6a21ddd138a5c3.png?fit=bounds&quality=85&width=1280","actorImageUrl":"https://assets.st-note.com/production/uploads/images/268872462/profile_c237f5acd1af20d1f69f6e47883448d2.jpeg?fit=bounds&format=jpeg&quality=85&width=330","articleSelection":"oldest-confirmed","oldestVerified":true,"oldestEvidence":{"version":"2.6.3","creator":"henko_3in0","key":"n5a9e22266d04","publishAt":"2024-07-29T09:34:37+09:00","terminalPage":98,"totalCount":584,"firstPageFingerprint":"n417672444904:2026-10-16T07:59:46+09:00|nc31ab9985575:2026-10-15T12:28:37+09:00|n9906af943f54:2026-10-14T08:22:35+09:00|nc34d9df5500a:2026-10-13T15:14:40+09:00|nb52dc85c9259:2026-10-13T11:05:12+09:00|n79106d75c076:2026-10-10T07:48:19+09:00","firstPageSize":6,"pagesChecked":[1,97,98,99],"requests":5,"verifiedAt":"2026-10-18T10:28:00.732Z"},"index":107,"likerKey":"henko_3in0","actorUrl":"https://note.com/henko_3in0","avatarMissing":false,"profileText":"おかのバカボン、略しておかぼん。小説家。路地裏仙人。第一回豆星文学賞豆星賞受賞。\n亀好書房（https://note.com/like_kame6186）の中の人。\n小説作品はTalesに移動（https://tales.note.com/henko_3in0）","gallery126":true,"finalMarker":false,"preparedAt":"2026-10-18T10:23:19.291Z","firstPageFreshAuditAt":"2026-10-18T10:28:00.732Z"},{"id":"c109","urlname":"mamecats","creator":"MM-cats","key":"nda4b31731ae7","url":"https://note.com/mamecats/n/nda4b31731ae7","title":"【はじめてのnote】貴腐人の皆さま、お茶会始めましょう☕️","publishAt":"2026-05-28T17:40:53+09:00","thumbUrl":"https://assets.st-note.com/production/uploads/images/287201264/rectangle_large_type_2_5a771d3087b2f88252159742d88599e9.png?fit=bounds&quality=85&width=1280","actorImageUrl":"https://assets.st-note.com/production/uploads/images/280281742/profile_141f88683c0bd77741f0e97e01c49ed6.png?fit=bounds&format=jpeg&quality=85&width=330","articleSelection":"oldest-confirmed","oldestVerified":true,"oldestEvidence":{"version":"2.6.3","creator":"mamecats","key":"nda4b31731ae7","publishAt":"2026-05-28T17:40:53+09:00","terminalPage":15,"totalCount":89,"firstPageFingerprint":"n6f0ea50d7690:2026-10-17T20:22:34+09:00|n27be61af18b7:2026-10-17T15:50:17+09:00|n58a9dc18e7cf:2026-10-16T21:36:32+09:00|n3789aa89d9c4:2026-10-16T13:37:21+09:00|n506b6f9aba40:2026-10-16T07:29:04+09:00|n936d8eeaaba3:2026-10-14T15:25:55+09:00","firstPageSize":6,"pagesChecked":[1,14,15,16],"requests":5,"verifiedAt":"2026-10-18T10:28:00.768Z"},"index":108,"likerKey":"mamecats","actorUrl":"https://note.com/mamecats","avatarMissing":false,"profileText":"オトナ世代の貴腐人です。\n密やかな趣味のお話が出来れば良いなぁと思っています😊\n基本的には読み専ですが「好き！」を共有出来ればと思いnoteを始めました♪\n\nなお、当アカウントでは、一部の記事にアフィリエイトリンク（広告）を掲載しています。","gallery126":true,"finalMarker":false,"preparedAt":"2026-10-18T10:23:25.071Z","firstPageFreshAuditAt":"2026-10-18T10:28:00.768Z"},{"id":"c110","urlname":"large_iguana6415","creator":"🌺やっさん（yasuda）","key":"n97a06fbe5f60","url":"https://note.com/large_iguana6415/n/n97a06fbe5f60","title":"定年オヤジ、AIと漫才しながら人生を再起動してみた","publishAt":"2026-02-09T16:07:04+09:00","thumbUrl":"https://assets.st-note.com/production/uploads/images/271655156/rectangle_large_type_2_db8e266807d96bb1c817bd7432911762.jpg?fit=bounds&quality=85&width=1280","actorImageUrl":"https://assets.st-note.com/production/uploads/images/324164483/profile_7b53294014f544d44cc03960697b28de.jpeg?fit=bounds&format=jpeg&quality=85&width=330","articleSelection":"oldest-confirmed","oldestVerified":true,"oldestEvidence":{"version":"2.6.3","creator":"large_iguana6415","key":"n97a06fbe5f60","publishAt":"2026-02-09T16:07:04+09:00","terminalPage":21,"totalCount":121,"firstPageFingerprint":"nb318c5ecb897:2026-10-18T11:26:29+09:00|ne7512be5c7cd:2026-10-17T13:37:07+09:00|ndf26862a6059:2026-10-16T11:21:42+09:00|n9414abcc69ea:2026-10-15T09:58:33+09:00|n3a905f6c49af:2026-10-14T19:09:20+09:00|n515937ef6c7f:2026-10-14T10:52:39+09:00","firstPageSize":6,"pagesChecked":[1,20,21,22],"requests":5,"verifiedAt":"2026-10-18T10:28:00.725Z"},"index":109,"likerKey":"large_iguana6415","actorUrl":"https://note.com/large_iguana6415","avatarMissing":false,"profileText":"やっさん（yasuda）｜66歳定年オヤジ。AIと漫才しながら旅と人生を書いてます。\n\n47年サラリーマン人生を完走。\n転勤ゼロ・送別会貧乏を体験しC-GPTと漫才しながら第二の人生を執筆中。\n▶ミッドナイトチャッピー\n▶ サタデーナイトチャッピー\n▶ バックトゥーザチャッピー","gallery126":true,"finalMarker":false,"preparedAt":"2026-10-18T10:23:25.102Z","firstPageFreshAuditAt":"2026-10-18T10:28:00.725Z"},{"id":"c111","urlname":"rich_rat9818","creator":"🐾コロッケノスケ☕️｜ハロウィンタロット占い師🔮","key":"n6e8c7a726c36","url":"https://note.com/rich_rat9818/n/n6e8c7a726c36","title":"楽天１位30代共働きが買って良かった時短家電5選","publishAt":"2026-03-10T21:26:38+09:00","thumbUrl":"https://assets.st-note.com/production/uploads/images/258093567/rectangle_large_type_2_523930bdea02dc68c54e702f9bf4666d.jpg?fit=bounds&quality=85&width=1280","actorImageUrl":"https://assets.st-note.com/production/uploads/images/322511250/profile_756fe04eee4fc5f2d763a0391e3882e4.jpeg?fit=bounds&format=jpeg&quality=85&width=330","articleSelection":"oldest-confirmed","oldestVerified":true,"oldestEvidence":{"version":"2.6.3","creator":"rich_rat9818","key":"n6e8c7a726c36","publishAt":"2026-03-10T21:26:38+09:00","terminalPage":37,"totalCount":221,"firstPageFingerprint":"n5caccb3477ab:2026-10-18T07:00:00+09:00|n74d60a198f90:2026-10-17T19:00:00+09:00|n3c9df593a903:2026-10-17T07:00:00+09:00|n96186632d943:2026-10-16T07:00:00+09:00|nfcd26aeac1f0:2026-10-15T19:00:00+09:00|na5bf2d25fc37:2026-10-15T07:00:00+09:00","firstPageSize":6,"pagesChecked":[1,36,37,38],"requests":5,"verifiedAt":"2026-10-18T10:28:08.073Z"},"index":110,"likerKey":"rich_rat9818","actorUrl":"https://note.com/rich_rat9818","avatarMissing":false,"profileText":"仕事・副業・将来・人間関係の悩みを、対話とタロットで一緒に整理します🔮｜答えを決めつけず、次の一歩を見つける占い｜noteのDMで鑑定受付中🐱｜今日もゲッコーカフェで☕🌙毎日投稿してます。","gallery126":true,"finalMarker":false,"preparedAt":"2026-10-18T10:23:31.006Z","firstPageFreshAuditAt":"2026-10-18T10:28:08.073Z"},{"id":"c112","urlname":"clever_hare2654","creator":"カモミール","key":"n127657a2db6f","url":"https://note.com/clever_hare2654/n/n127657a2db6f","title":"じぶんのこと","publishAt":"2026-07-06T23:49:10+09:00","thumbUrl":"https://assets.st-note.com/production/uploads/images/292826917/rectangle_large_type_2_97c6bd0d08c62541826c508be69645e3.jpeg?fit=bounds&quality=85&width=1280","actorImageUrl":"https://assets.st-note.com/production/uploads/images/292743934/profile_f29fb47a7423a0ddcbd3f4bd4b498a35.png?fit=bounds&format=jpeg&quality=85&width=330","articleSelection":"oldest-confirmed","oldestVerified":true,"oldestEvidence":{"version":"2.6.3","creator":"clever_hare2654","key":"n127657a2db6f","publishAt":"2026-07-06T23:49:10+09:00","terminalPage":20,"totalCount":116,"firstPageFingerprint":"na150bcc39334:2026-10-18T00:30:00+09:00|n2c83f43f7ac3:2026-10-18T00:00:00+09:00|nb28ef12bb74d:2026-10-17T00:00:00+09:00|n59fa28f5b5cb:2026-10-16T00:00:00+09:00|nf731501cfb0e:2026-10-15T00:00:00+09:00|n30ba20e830b7:2026-10-14T00:00:00+09:00","firstPageSize":6,"pagesChecked":[1,19,20,21],"requests":5,"verifiedAt":"2026-10-18T10:28:08.112Z"},"index":111,"likerKey":"clever_hare2654","actorUrl":"https://note.com/clever_hare2654","avatarMissing":false,"profileText":"読書だったり調べ物だったり\nどうやら文章と向き合うのが好きみたいです\n\nどうぞよろしくお願いします","gallery126":true,"finalMarker":false,"preparedAt":"2026-10-18T10:23:42.559Z","firstPageFreshAuditAt":"2026-10-18T10:28:08.112Z"},{"id":"c113","urlname":"sui_ai_drawing","creator":"スイ🎨Sui_ai_drawing","key":"n9a15b0775bdf","url":"https://note.com/sui_ai_drawing/n/n9a15b0775bdf","title":"AI イラスト記録はじめました","publishAt":"2025-08-01T14:09:29+09:00","thumbUrl":"https://assets.st-note.com/production/uploads/images/205698384/rectangle_large_type_2_9324498871ee78fdddee9fdc8da3b58a.jpeg?fit=bounds&quality=85&width=1280","actorImageUrl":"https://assets.st-note.com/production/uploads/images/304015832/profile_02a98eeffafd0f73573449e52f6f0793.png?fit=bounds&format=jpeg&quality=85&width=330","articleSelection":"oldest-confirmed","oldestVerified":true,"oldestEvidence":{"version":"2.6.3","creator":"sui_ai_drawing","key":"n9a15b0775bdf","publishAt":"2025-08-01T14:09:29+09:00","terminalPage":79,"totalCount":473,"firstPageFingerprint":"n71eb3b22051e:2026-10-10T08:40:33+09:00|n246d618f00c6:2026-10-09T07:00:00+09:00|n2cb967076679:2026-10-07T12:14:16+09:00|n062f41b41dd9:2026-10-06T16:21:09+09:00|ne78da30311b5:2026-10-06T12:19:27+09:00|n6a55e8d5fc3e:2026-10-05T08:47:41+09:00","firstPageSize":6,"pagesChecked":[1,78,79,80],"requests":5,"verifiedAt":"2026-10-18T10:28:08.092Z"},"index":112,"likerKey":"sui_ai_drawing","actorUrl":"https://note.com/sui_ai_drawing","avatarMissing":false,"profileText":"AI創作設計者、スイ🪼\n画像・動画・音楽・ショート小説・ゲーム・アプリを作ってます(*´∇｀*)\n\n▶︎『ノージャンル同盟』共同運営📣メンバー募集中！\n▶︎お仕事のご相談はDMで\n▶︎『#スイの活動総合案内』を検索！","gallery126":true,"finalMarker":false,"preparedAt":"2026-10-18T10:23:48.602Z","firstPageFreshAuditAt":"2026-10-18T10:28:08.092Z"},{"id":"c114","urlname":"mizai_tadakore","creator":"祇是 未在(タダコレ ミザイ)","key":"n0645c7aad762","url":"https://note.com/mizai_tadakore/n/n0645c7aad762","title":"音楽こそ我が人生","publishAt":"2025-05-31T02:29:06+09:00","thumbUrl":"https://assets.st-note.com/production/uploads/images/193148521/rectangle_large_type_2_3a258142cafe9dff9445270b24db2ab5.jpeg?fit=bounds&quality=85&width=1280","actorImageUrl":"https://assets.st-note.com/production/uploads/images/192652248/profile_fc99407fb1dd2a05f4b581b9a51c10fa.jpeg?fit=bounds&format=jpeg&quality=85&width=330","articleSelection":"oldest-confirmed","oldestVerified":true,"oldestEvidence":{"version":"2.6.3","creator":"mizai_tadakore","key":"n0645c7aad762","publishAt":"2025-05-31T02:29:06+09:00","terminalPage":16,"totalCount":95,"firstPageFingerprint":"n3504e72d7eff:2026-10-10T20:10:39+09:00|n67d25e1049d9:2026-09-30T23:55:45+09:00|nf3dbc68bfb1b:2026-09-11T00:06:39+09:00|nb2248ede57f3:2026-08-31T23:57:55+09:00|nf75321d55b3a:2026-07-31T22:46:58+09:00|nccb226bfde13:2026-06-30T22:05:45+09:00","firstPageSize":6,"pagesChecked":[1,15,16,17],"requests":5,"verifiedAt":"2026-10-18T10:28:08.120Z"},"index":113,"likerKey":"mizai_tadakore","actorUrl":"https://note.com/mizai_tadakore","avatarMissing":false,"profileText":"日陰者な表現者、\n祇是 未在(タダコレ ミザイ)と申します。\n\n主な表現手法として\n詩の創造、DAWでの音源制作、\n楽器演奏でキーボード、ギター、\nドラムを嗜んでおります。\n最近、SUNOに出会いました。\n\n本サイトでは\n主に音楽に纏わることを綴ります。\nよろしくお願い致します。","gallery126":true,"finalMarker":false,"preparedAt":"2026-10-18T10:23:48.598Z","firstPageFreshAuditAt":"2026-10-18T10:28:08.120Z"},{"id":"c115","urlname":"like_ferret2194","creator":"月凪（つきなぎ）","key":"n498cd1dcb105","url":"https://note.com/like_ferret2194/n/n498cd1dcb105","title":"なぜビヨンセは“骨”を纏ったのか ― メットガラ2026考察","publishAt":"2026-05-07T16:20:19+09:00","thumbUrl":"https://assets.st-note.com/production/uploads/images/273814109/rectangle_large_type_2_3f7fedb98f79dd8c31bcc1919e9e7f0d.jpg?fit=bounds&quality=85&width=1280","actorImageUrl":"https://assets.st-note.com/production/uploads/images/306068767/profile_43b75f9522b2a81a37b7e8616c9ad741.png?fit=bounds&format=jpeg&quality=85&width=330","articleSelection":"oldest-confirmed","oldestVerified":true,"oldestEvidence":{"version":"2.6.3","creator":"like_ferret2194","key":"n498cd1dcb105","publishAt":"2026-05-07T16:20:19+09:00","terminalPage":23,"totalCount":135,"firstPageFingerprint":"n8e4162fe2c28:2026-10-14T17:15:33+09:00|ne9939ee22d83:2026-10-13T16:24:31+09:00|nf73e7cee9a55:2026-10-11T22:14:22+09:00|n66803a37d4c9:2026-10-09T14:30:53+09:00|n6638c196b757:2026-10-06T17:52:27+09:00|n04e543239e7c:2026-10-03T16:41:29+09:00","firstPageSize":6,"pagesChecked":[1,22,23,24],"requests":5,"verifiedAt":"2026-10-18T10:28:08.137Z"},"index":114,"likerKey":"like_ferret2194","actorUrl":"https://note.com/like_ferret2194","avatarMissing":false,"profileText":"Beyoncé、日本の歴史や文化、人の心や社会など、気になったことを調べて書いています。\n\n「知るとちょっと見え方が変わる」読み物を。\n\n憲法用語を擬人化した物語『憲法王国』も連載中です。\n\nリンク集🔗https://lit.link/tsukinagi_moon","gallery126":true,"finalMarker":false,"preparedAt":"2026-10-18T10:23:55.126Z","firstPageFreshAuditAt":"2026-10-18T10:28:08.137Z"},{"id":"c116","urlname":"tasty_quoll5392","creator":"ゆぴか｜働きづらさから在宅ワークを模索中☀︎","key":"n643f59d04d47","url":"https://note.com/tasty_quoll5392/n/n643f59d04d47","title":"【在宅ワーク】スキルゼロの40代主婦が挑戦を決めた理由","publishAt":"2025-09-03T22:46:44+09:00","thumbUrl":"https://assets.st-note.com/production/uploads/images/240168902/rectangle_large_type_2_180130a7d72047ecffdff7916dbd2dfa.png?fit=bounds&quality=85&width=1280","actorImageUrl":"https://assets.st-note.com/production/uploads/images/269228813/profile_923261830c097bd9f14b383fffe2b28e.jpeg?fit=bounds&format=jpeg&quality=85&width=330","articleSelection":"oldest-confirmed","oldestVerified":true,"oldestEvidence":{"version":"2.6.3","creator":"tasty_quoll5392","key":"n643f59d04d47","publishAt":"2025-09-03T22:46:44+09:00","terminalPage":18,"totalCount":105,"firstPageFingerprint":"nd1c97fb1e628:2026-10-13T00:53:30+09:00|n1a8523c2765d:2026-10-07T21:09:22+09:00|n2cce75b7d512:2026-10-04T19:46:36+09:00|naa740611a8ee:2026-10-01T12:54:48+09:00|n2278df771f4e:2026-09-28T17:54:17+09:00|ncd434cb12f6f:2026-09-23T12:38:40+09:00","firstPageSize":6,"pagesChecked":[1,17,18,19],"requests":5,"verifiedAt":"2026-10-18T10:28:08.148Z"},"index":115,"likerKey":"tasty_quoll5392","actorUrl":"https://note.com/tasty_quoll5392","avatarMissing":false,"profileText":"働きづらさを感じて「家で働く道」を探しているあなたへ✍️\n実践中のリアルを記録中です🌈\n（クラウドワークス、楽天ROOM、note、占いPDFなど）\n\n「家でも働ける道があるよ！」と届けられるKindle出版が目標です。\n\n失敗も遠回りも、日々のことも🤭\nnoteに綴っていきます🌱","gallery126":true,"finalMarker":false,"preparedAt":"2026-10-18T10:23:55.122Z","firstPageFreshAuditAt":"2026-10-18T10:28:08.148Z"},{"id":"c117","urlname":"toto0316","creator":"トト｜コメントに感謝🥰","key":"n3efb8fe4cec6","url":"https://note.com/toto0316/n/n3efb8fe4cec6","title":"【はじめてのnote】｜失敗だらけの投資スタート","publishAt":"2026-03-28T16:29:10+09:00","thumbUrl":"https://assets.st-note.com/production/uploads/images/276275804/rectangle_large_type_2_60d8fe8d206e859ffb7b96c9589847a2.jpg?fit=bounds&quality=85&width=1280","actorImageUrl":"https://assets.st-note.com/production/uploads/images/322852829/profile_070e02442a1a80e2d1336fc6f8cf8c7d.png?fit=bounds&format=jpeg&quality=85&width=330","articleSelection":"oldest-confirmed","oldestVerified":true,"oldestEvidence":{"version":"2.6.3","creator":"toto0316","key":"n3efb8fe4cec6","publishAt":"2026-03-28T16:29:10+09:00","terminalPage":98,"totalCount":588,"firstPageFingerprint":"n69dd7a3757dc:2026-10-18T18:57:44+09:00|n2273772c545d:2026-10-18T14:17:16+09:00|n10cadf309b4d:2026-10-18T09:02:51+09:00|n37353f95ee9c:2026-10-18T06:25:25+09:00|n42ef8008f3f7:2026-10-17T21:09:48+09:00|na63963bf9915:2026-10-17T18:13:43+09:00","firstPageSize":6,"pagesChecked":[1,97,98,99],"requests":5,"verifiedAt":"2026-10-18T10:28:13.969Z"},"index":116,"likerKey":"toto0316","actorUrl":"https://note.com/toto0316","avatarMissing":false,"profileText":"投資から始まって、気づけば物語を書き、AIで遊び、音楽を作り、Kindleまで出版📚\n「自分で考える」と「面白そうならやってみる」がモットー。\n投資・創作・エッセイ・北海道グルメなど、好奇心の向くまま発信しています。\nStella Maris船長⛵気軽に話しかけてください🙌","gallery126":true,"finalMarker":false,"preparedAt":"2026-10-18T10:24:01.088Z","firstPageFreshAuditAt":"2026-10-18T10:28:13.969Z"},{"id":"c118","urlname":"kinokoro","creator":"きのころ","key":"na3aea4c951ca","url":"https://note.com/kinokoro/n/na3aea4c951ca","title":"今日こそ、はじめまして。今日だからこそ、はじめました。","publishAt":"2025-04-25T11:11:50+09:00","thumbUrl":"https://assets.st-note.com/production/uploads/images/186491221/rectangle_large_type_2_a7f6c51b8a5db7fb4e7522df1dbe80f4.png?fit=bounds&quality=85&width=1280","actorImageUrl":"https://assets.st-note.com/production/uploads/images/188955232/profile_e38518708c53f0ab3592c7baa5075547.png?fit=bounds&format=jpeg&quality=85&width=330","articleSelection":"oldest-confirmed","oldestVerified":true,"oldestEvidence":{"version":"2.6.3","creator":"kinokoro","key":"na3aea4c951ca","publishAt":"2025-04-25T11:11:50+09:00","terminalPage":80,"totalCount":477,"firstPageFingerprint":"n0ffe8ab1d912:2026-10-15T06:00:00+09:00|n067cc6475dc2:2026-10-13T06:00:00+09:00|n85792064db1f:2026-10-09T06:00:00+09:00|n3574088532a2:2026-10-06T06:00:00+09:00|n62ea7b2b225f:2026-10-02T06:00:00+09:00|neb2696407b31:2026-09-29T06:00:00+09:00","firstPageSize":6,"pagesChecked":[1,79,80,81],"requests":5,"verifiedAt":"2026-10-18T10:28:14.094Z"},"index":117,"likerKey":"kinokoro","actorUrl":"https://note.com/kinokoro","avatarMissing":false,"profileText":"関西在住。１級FP、独立系司書。50代でFIREを達成し、\n何があっても「この先、生きのころー！」をテーマに\n自称「マルチ・ポテンシャライター」（多趣味ライター\n的な造語）として活動。今まで読んだ5000冊以上の本\nから生まれたアイデアをもとに、童心で楽しむ日常\nや創作を発信中。","gallery126":true,"finalMarker":false,"preparedAt":"2026-10-18T10:24:12.989Z","firstPageFreshAuditAt":"2026-10-18T10:28:14.094Z"},{"id":"c119","urlname":"andrewwaldfeld","creator":"andy｜のあ🐾カフェのマスター","key":"nca5bac6fd5b1","url":"https://note.com/andrewwaldfeld/n/nca5bac6fd5b1","title":"AmazonやGoogleの裏側で儲けている“隠れ勝者”とは？","publishAt":"2025-09-23T11:18:49+09:00","thumbUrl":"https://assets.st-note.com/production/uploads/images/225536034/rectangle_large_type_2_a7b498fefa9d89fcfe33bcbcc26dc8f0.png?fit=bounds&quality=85&width=1280","actorImageUrl":"https://assets.st-note.com/production/uploads/images/217043316/profile_0cb31afa82c65d74afbfaf4152a63b07.jpeg?fit=bounds&format=jpeg&quality=85&width=330","articleSelection":"oldest-confirmed","oldestVerified":true,"oldestEvidence":{"version":"2.6.3","creator":"andrewwaldfeld","key":"nca5bac6fd5b1","publishAt":"2025-09-23T11:18:49+09:00","terminalPage":45,"totalCount":266,"firstPageFingerprint":"nd3070fc77bb0:2026-10-18T06:34:46+09:00|n9c99b7915728:2026-10-16T19:00:00+09:00|nc74e19c96f67:2026-10-15T18:35:00+09:00|nd24bec070a3b:2026-10-14T19:00:00+09:00|nd87f460c7f1e:2026-10-11T21:02:02+09:00|nc9e45f3b21b7:2026-10-10T16:01:34+09:00","firstPageSize":6,"pagesChecked":[1,44,45,46],"requests":5,"verifiedAt":"2026-10-18T10:28:13.947Z"},"index":118,"likerKey":"andrewwaldfeld","actorUrl":"https://note.com/andrewwaldfeld","avatarMissing":false,"profileText":"☕️ のあ🐾カフェのマスター\n📈 数字が好き \n🐾 相棒のあ🐾の飼い主\n\n趣味のキャンプはInstagramで投稿中📸\n\n🐾Amazonアソシエイトに挑戦中🐾","gallery126":true,"finalMarker":false,"preparedAt":"2026-10-18T10:24:18.726Z","firstPageFreshAuditAt":"2026-10-18T10:28:13.947Z"},{"id":"c120","urlname":"loyal_fox8450","creator":"vagabond1497","key":"n3b5485552d06","url":"https://note.com/loyal_fox8450/n/n3b5485552d06","title":"旅の途中～０１ - すべてが初めてだらけの世界","publishAt":"2026-06-09T00:33:55+09:00","thumbUrl":"https://assets.st-note.com/production/uploads/images/302269892/rectangle_large_type_2_ddd1978a720aaa1a23b84bc78c86db93.png?fit=bounds&quality=85&width=1280","actorImageUrl":"https://assets.st-note.com/production/uploads/images/288657316/profile_b251437abe8155b179d281c613fbf2cc.png?fit=bounds&format=jpeg&quality=85&width=330","articleSelection":"oldest-confirmed","oldestVerified":true,"oldestEvidence":{"version":"2.6.3","creator":"loyal_fox8450","key":"n3b5485552d06","publishAt":"2026-06-09T00:33:55+09:00","terminalPage":10,"totalCount":55,"firstPageFingerprint":"n77b839d7c46b:2026-10-15T10:45:14+09:00|ne01678ef0511:2026-10-12T22:10:29+09:00|nf6843a921f1c:2026-10-05T23:50:28+09:00|n99a5999a3319:2026-09-30T12:40:25+09:00|n360bff4d4f2a:2026-09-23T18:30:03+09:00|ne749d3eea90a:2026-09-20T20:40:06+09:00","firstPageSize":6,"pagesChecked":[1,9,10,11],"requests":5,"verifiedAt":"2026-10-18T10:28:13.990Z"},"index":119,"likerKey":"loyal_fox8450","actorUrl":"https://note.com/loyal_fox8450","avatarMissing":false,"profileText":"AI画像で、言葉遊びや日常の\n「なんだこれ？」を形にしています。\n歴史や昔話も、ひとひねりしてシュールな作品に。\n思いついたら作ってみる、創作の旅の途中です。\n\nhttps://lit.link/vagabond1497","gallery126":true,"finalMarker":false,"preparedAt":"2026-10-18T10:24:18.680Z","firstPageFreshAuditAt":"2026-10-18T10:28:13.990Z"},{"id":"c121","urlname":"almabrillante","creator":"あまね〘ฅ՞•ﻌ•՞ฅฅ^•ﻌ•^ฅ〙","key":"n30dfd14b11d6","url":"https://note.com/almabrillante/n/n30dfd14b11d6","title":"はじめまして。右脳でペットと話す世界へようこそ🐾✨️","publishAt":"2025-08-12T20:06:33+09:00","thumbUrl":"https://assets.st-note.com/production/uploads/images/208083115/rectangle_large_type_2_2b66cc0a705c21501beb7357c4d9d2f6.png?fit=bounds&quality=85&width=1280","actorImageUrl":"https://assets.st-note.com/production/uploads/images/319564429/profile_f9295be4cc45392f0d8926ae0350f397.png?fit=bounds&format=jpeg&quality=85&width=330","articleSelection":"oldest-confirmed","oldestVerified":true,"oldestEvidence":{"version":"2.6.3","creator":"almabrillante","key":"n30dfd14b11d6","publishAt":"2025-08-12T20:06:33+09:00","terminalPage":59,"totalCount":349,"firstPageFingerprint":"n54a1123936e9:2026-10-17T20:00:00+09:00|ndf9368e90916:2026-10-16T20:00:00+09:00|nb03359176ad0:2026-10-15T20:00:00+09:00|n11b30007dc76:2026-10-14T20:00:00+09:00|nfe0dbbee629d:2026-10-13T20:00:00+09:00|n4c3166bfdafa:2026-10-12T20:00:00+09:00","firstPageSize":6,"pagesChecked":[1,58,59,60],"requests":5,"verifiedAt":"2026-10-18T10:28:14.087Z"},"index":120,"likerKey":"almabrillante","actorUrl":"https://note.com/almabrillante","avatarMissing":false,"profileText":"ペットさんと「もっと♡ずっと仲良し」を願うあなたに届けたい、お役立ち情報を発信中\n言葉じゃなくて、心で話そう\n(◦ˉ ˘ ˉ◦)*:.。..。.:*・゜゜・\n※noteの外では「橘りんか」という名前で活動しています","gallery126":true,"finalMarker":false,"preparedAt":"2026-10-18T10:24:24.575Z","firstPageFreshAuditAt":"2026-10-18T10:28:14.087Z"},{"id":"c122","urlname":"pikopiko_2026","creator":"PikoPikoぴこぴこ","key":"nda59bbdd491e","url":"https://note.com/pikopiko_2026/n/nda59bbdd491e","title":"MHW　狩猟笛が好きなひよこさんへ　　　　To Beginners Who Love the Hunting Horn","publishAt":"2026-04-11T22:08:02+09:00","thumbUrl":"https://assets.st-note.com/production/uploads/images/275778042/rectangle_large_type_2_7c6aa4c7e290e7208999707ed0072376.png?fit=bounds&quality=85&width=1280","actorImageUrl":"https://assets.st-note.com/production/uploads/images/302083416/profile_333eaa1a51b20315e4ebb655699c7b1d.png?fit=bounds&format=jpeg&quality=85&width=330","articleSelection":"oldest-confirmed","oldestVerified":true,"oldestEvidence":{"version":"2.6.3","creator":"pikopiko_2026","key":"nda59bbdd491e","publishAt":"2026-04-11T22:08:02+09:00","terminalPage":25,"totalCount":150,"firstPageFingerprint":"n1f58624f78ee:2026-10-17T19:33:46+09:00|n67810df08480:2026-10-17T11:01:02+09:00|nd3c76532a902:2026-10-16T19:28:58+09:00|nab8792f5850b:2026-10-15T22:06:54+09:00|na536367431ec:2026-10-14T21:28:10+09:00|n409f38e149ed:2026-10-13T23:07:43+09:00","firstPageSize":6,"pagesChecked":[1,24,25,26],"requests":5,"verifiedAt":"2026-10-18T10:28:13.893Z"},"index":121,"likerKey":"pikopiko_2026","actorUrl":"https://note.com/pikopiko_2026","avatarMissing":false,"profileText":"AIと創作のあいだを、のんびり寄り道しています。\n感じる、楽しむ、考える、試す。\nうまくいった日も、迷子になった日も、その途中で見つけたものを記録しています。","gallery126":true,"finalMarker":false,"preparedAt":"2026-10-18T10:24:24.614Z","firstPageFreshAuditAt":"2026-10-18T10:28:13.893Z"},{"id":"c123","urlname":"intentus_26","creator":"Kai（カイ）｜Intentus","key":"n15dc9a43d257","url":"https://note.com/intentus_26/n/n15dc9a43d257","title":"会社員、AIと資本主義の海へ｜自己紹介と、このnoteで書くこと","publishAt":"2026-03-16T22:10:35+09:00","thumbUrl":"https://assets.st-note.com/production/uploads/images/259664305/rectangle_large_type_2_c0e2b0605bf00a95acd38786545cc076.png?fit=bounds&quality=85&width=1280","actorImageUrl":"https://assets.st-note.com/production/uploads/images/259402004/profile_7f61ae6b183d143cd7c2aba02eb720a9.png?fit=bounds&format=jpeg&quality=85&width=330","articleSelection":"oldest-confirmed","oldestVerified":true,"oldestEvidence":{"version":"2.6.3","creator":"intentus_26","key":"n15dc9a43d257","publishAt":"2026-03-16T22:10:35+09:00","terminalPage":17,"totalCount":101,"firstPageFingerprint":"naf39e6beb4c9:2026-10-16T20:00:00+09:00|n1414bd59a87c:2026-10-14T20:00:00+09:00|n8f0206a6cfe6:2026-10-07T20:00:00+09:00|nb366b75e2cfa:2026-10-06T20:00:00+09:00|n8a237970dd12:2026-09-29T20:00:00+09:00|n27661cce7d57:2026-09-25T20:00:00+09:00","firstPageSize":6,"pagesChecked":[1,16,17,18],"requests":5,"verifiedAt":"2026-10-18T10:28:19.794Z"},"index":122,"likerKey":"intentus_26","actorUrl":"https://note.com/intentus_26","avatarMissing":false,"profileText":"Kaiです。Intentusは、この場所の看板です。\nAIと壁打ちしながら、仕事・創作・日々の違和感を考え、試し、他の誰かも歩ける形にして残しています。\n完成品だけでなく、そこに至る寄り道も残す観察と実験のログ。\nたまに黒狼がいます。\n.......もはや漂流記かもしれません。","gallery126":true,"finalMarker":false,"preparedAt":"2026-10-18T10:25:40.897Z","firstPageFreshAuditAt":"2026-10-18T10:28:19.794Z"},{"id":"c124","urlname":"jimanyan","creator":"向日葵じまにゃん🌻","key":"n9eb00abef680","url":"https://note.com/jimanyan/n/n9eb00abef680","title":"詐欺師シリーズ│詐欺師に出会う前までの話│ネットショップ編　#1","publishAt":"2025-09-12T19:34:12+09:00","thumbUrl":"https://assets.st-note.com/production/uploads/images/251383236/rectangle_large_type_2_29b766c238da4153cf468e0c005cc3f1.png?fit=bounds&quality=85&width=1280","actorImageUrl":"https://assets.st-note.com/production/uploads/images/284597042/profile_3b210c9e13d2b2f74799fafe715e846b.png?fit=bounds&format=jpeg&quality=85&width=330","articleSelection":"oldest-confirmed","oldestVerified":true,"oldestEvidence":{"version":"2.6.3","creator":"jimanyan","key":"n9eb00abef680","publishAt":"2025-09-12T19:34:12+09:00","terminalPage":18,"totalCount":103,"firstPageFingerprint":"ne230b9a6c983:2026-10-17T12:00:00+09:00|nfff94e5e8bac:2026-10-14T20:00:00+09:00|n178ce6469455:2026-10-13T20:00:00+09:00|n248b8f85a90b:2026-10-10T12:00:00+09:00|n4874e0885eb9:2026-10-08T20:00:00+09:00|n620d89a00490:2026-10-07T20:00:00+09:00","firstPageSize":6,"pagesChecked":[1,17,18,19],"requests":5,"verifiedAt":"2026-10-18T10:28:19.885Z"},"index":123,"likerKey":"jimanyan","actorUrl":"https://note.com/jimanyan","avatarMissing":false,"profileText":"人生楽しむコツは、ネタにすること✌🏻詐欺も、恋も、失敗も、笑える物語へ。\n🌻人生エンタメ作家\n📚Kindle著者｜7部門第1位\n📖(水)よみもの｜(木)実話小説｜(土)ファンタジー小説\n🍻物語を書きながら、仲間と笑う\n💌PRご相談歓迎◎","gallery126":true,"finalMarker":false,"preparedAt":"2026-10-18T10:24:42.611Z","firstPageFreshAuditAt":"2026-10-18T10:28:19.885Z"},{"id":"c125","urlname":"novel_woolpallet","creator":"羊毛の魔女パレット🐏","key":"nabe7d3fb21b0","url":"https://note.com/novel_woolpallet/n/nabe7d3fb21b0","title":"🌲はじめてのnoteーーパレットが魔女になった日","publishAt":"2026-09-29T19:05:41+09:00","thumbUrl":"https://assets.st-note.com/production/uploads/images/318807719/rectangle_large_type_2_fc4f0832e607e37a0bf5072d66268149.jpg?fit=bounds&quality=85&width=1280","actorImageUrl":"https://assets.st-note.com/production/uploads/images/321572127/profile_b81f0e98ad1f15c2b75efc292e510e8e.png?fit=bounds&format=jpeg&quality=85&width=330","articleSelection":"oldest-confirmed","oldestVerified":true,"oldestEvidence":{"version":"2.6.3","creator":"novel_woolpallet","key":"nabe7d3fb21b0","publishAt":"2026-09-29T19:05:41+09:00","terminalPage":2,"totalCount":10,"firstPageFingerprint":"n8fb79dad380d:2026-10-16T21:38:10+09:00|nd79dc65dfbd7:2026-10-14T20:30:02+09:00|n2c7dd0d89ffd:2026-10-14T20:28:58+09:00|nc85fd40585ce:2026-10-12T20:30:16+09:00|n5861dcb304be:2026-10-07T20:55:53+09:00|n926802bc40cc:2026-10-05T21:21:13+09:00","firstPageSize":6,"pagesChecked":[1,2,3],"requests":4,"verifiedAt":"2026-10-18T10:28:19.810Z"},"index":124,"likerKey":"novel_woolpallet","actorUrl":"https://note.com/novel_woolpallet","avatarMissing":false,"profileText":"「なんで？……なんだか、ふしぎ。」\nふしぎが気になる「羊毛のパレット」と一緒に過ごす、森での暮らし🌳\n\n\nここは科学が魔法になる世界。\nそんな「もうひとつの世界」で、パレットは魔女と呼ばれていました🌙\n\n森の小さな家で、またひとつ。\n今日も魔法のような何かを見つけているようです🧙‍♀️","gallery126":true,"finalMarker":false,"preparedAt":"2026-10-18T10:24:42.616Z","firstPageFreshAuditAt":"2026-10-18T10:28:19.810Z"},{"id":"c126","urlname":"reipichu","creator":"零ぴちゅ。","key":"n1bc0d0c83290","url":"https://note.com/reipichu/n/n1bc0d0c83290","title":"自己紹介｜僕たち華の転職組｜はじめてのnote","publishAt":"2025-05-16T12:05:52+09:00","thumbUrl":"https://assets.st-note.com/production/uploads/images/277278683/rectangle_large_type_2_98dd550f26202e00a7a14390dc03b185.jpg?fit=bounds&quality=85&width=1280","actorImageUrl":"https://assets.st-note.com/production/uploads/images/316808089/profile_2d8faf35f896c48f64bfff17acd32d76.jpeg?fit=bounds&format=jpeg&quality=85&width=330","articleSelection":"oldest-confirmed","oldestVerified":true,"oldestEvidence":{"version":"2.6.3","creator":"reipichu","key":"n1bc0d0c83290","publishAt":"2025-05-16T12:05:52+09:00","terminalPage":63,"totalCount":374,"firstPageFingerprint":"n8e813aeaeed8:2026-10-18T07:55:12+09:00|nace77aba2204:2026-10-14T05:24:54+09:00|n0ecd3c9db439:2026-10-11T05:30:57+09:00|neceb03efc45e:2026-10-07T05:25:48+09:00|nb8fd62012527:2026-10-04T05:35:43+09:00|ned8c8957445e:2026-09-30T05:43:08+09:00","firstPageSize":6,"pagesChecked":[1,62,63,64],"requests":5,"verifiedAt":"2026-10-18T10:28:19.930Z"},"index":125,"likerKey":"reipichu","actorUrl":"https://note.com/reipichu","avatarMissing":false,"profileText":"AI絵描師＆AI漫画家の零ぴちゅです✏ᝰ\n𝕏フォロワー数6,000人突破✨\n「集まれ！白銀の髪同盟」盟主\n\nサクッと読める「僕のnote」シリーズ\nITパスポート｜FP｜脱炭素アドバイザー\n\n❒大手金融へ転職経験、ビジネス\n❒ＡＩイラスト・アート\n❒都市伝説","gallery126":true,"finalMarker":false,"preparedAt":"2026-10-18T10:24:48.439Z","firstPageFreshAuditAt":"2026-10-18T10:28:19.930Z"},{"id":"c127","urlname":"hunk_shuntana","creator":"はんく・シュンタナ🍌『塩化ビニール系女子』AIクリエイター兼プロデューサー","key":"ncb3b4b90a08d","url":"https://note.com/hunk_shuntana/n/ncb3b4b90a08d","title":"『100通りだってあるさ』はじめに","publishAt":"2021-07-27T15:00:48+09:00","thumbUrl":"https://assets.st-note.com/production/uploads/images/57627751/rectangle_large_type_2_0a14ab75db390037b38ebac8b3f38e89.jpg?fit=bounds&quality=85&width=1280","actorImageUrl":"https://assets.st-note.com/production/uploads/images/315052203/profile_2997a274571baea1b1f05c4310bd3c3d.png?fit=bounds&format=jpeg&quality=85&width=330","articleSelection":"oldest-confirmed","oldestVerified":true,"oldestEvidence":{"version":"2.6.3","creator":"hunk_shuntana","key":"ncb3b4b90a08d","publishAt":"2021-07-27T15:00:48+09:00","terminalPage":50,"totalCount":295,"firstPageFingerprint":"n6872951b28ca:2026-10-18T09:56:00+09:00|na7c2e62dba06:2026-10-13T23:26:54+09:00|n2496b0b488df:2026-10-09T22:04:56+09:00|n91c10c1ba2b1:2026-10-08T12:14:20+09:00|n94798705f186:2026-09-29T08:36:47+09:00|n12854346cb38:2026-09-26T01:41:36+09:00","firstPageSize":6,"pagesChecked":[1,49,50,51],"requests":5,"verifiedAt":"2026-10-18T10:28:19.891Z"},"index":126,"likerKey":"hunk_shuntana","actorUrl":"https://note.com/hunk_shuntana","avatarMissing":false,"profileText":"■YouTubeで【スタジオはんく】主宰。■防犯動画は警察署公認。■オリジナルキャラクター塩化ビニール系女子（PVCGirls）■noteのあかねまつり準優勝・余白ちゃん夢祭り優勝・カワムラちび創作大賞Pollo AI賞受賞■官公庁動画制作・個人動画制作受け付けてます‼️","gallery126":true,"finalMarker":false,"preparedAt":"2026-10-18T10:24:54.168Z","firstPageFreshAuditAt":"2026-10-18T10:28:19.891Z"}],"pendingPeople":[{"id":"c089","urlname":"noted_yatoasuter","creator":"やと","noteCount":0,"reason":"NO_PUBLIC_ARTICLE","profileUrl":"https://note.com/noted_yatoasuter","evidence":{"publicArticleLinks":0,"withPinnedCount":0,"withoutPinnedCount":0,"profileApiUrl":"https://note.com/api/v2/creators/noted_yatoasuter"}}]};

(function(page){
 const owners=new Set();let lock=null,pending=null,retry=null,lastError='';
 const visible=()=>!document.hidden;
 async function ensure(){
  if(!owners.size||!visible())return false;
  if(lock&&!lock.released)return true;
  if(pending)return pending;
  if(typeof page.navigator?.wakeLock?.request!=='function'){lastError='unsupported';return false}
  pending=(async()=>{
   try{
    const held=await page.navigator.wakeLock.request('screen');
    if(!owners.size||!visible()){await held.release?.();return false}
    lock=held;lastError='';
    held.addEventListener?.('release',()=>{
     if(lock===held)lock=null;
     clearTimeout(retry);
     if(owners.size&&visible())retry=setTimeout(()=>void ensure(),250);
    },{once:true});
    return true;
   }catch(error){lastError=String(error?.name||'denied');return false}
   finally{pending=null}
  })();
  return pending;
 }
 async function release(owner){
  owners.delete(owner);if(owners.size)return;
  clearTimeout(retry);retry=null;
  const held=lock;lock=null;try{await held?.release?.()}catch{}
 }
 document.addEventListener?.('visibilitychange',()=>{if(visible()&&owners.size)void ensure()});
 page.addEventListener?.('pageshow',()=>{if(owners.size)void ensure()});
 page.__MUMEI_PROFILE_CARD_AWAKE__={acquire:owner=>{owners.add(owner);return ensure()},release,ensure,status:()=>({active:owners.size>0,held:Boolean(lock&&!lock.released),lastError})};
})(owner);

// Additive, local-only quality observation. No editor writes or network requests.
// Validated account/article/file or assigned-tag contradictions hold before writes. No auto edits.
(function(page){
'use strict';
if(!page||page.__MUMEI_PROFILE_CARD_QUALITY__)return;
const VERSION='2.9.7',LIMIT=160,SOURCE_LIMIT=1024,PREF='mumei_profile_quality_mode_v1',PREFIX='mumei_profile_quality_log_v1:';
const state={records:[],counts:{},mode:'on',fault:false,scope:'',dirty:false,batchId:'',batchSerial:0,runId:null,attention:''};
const renderings=new WeakMap(),files=new WeakMap(),layouts=new WeakMap();
const presentationNodes=new WeakMap();
const bindings=new WeakMap(),urlIdentities=new Map(),URL_IDENTITY_LIMIT=2048;
let scopePath='',scopeKey='';
let sources=new Map();
let legacyDiagnoses=new Map();
const fingerprint=value=>{let h=2166136261;for(const c of String(value??'')){h^=c.codePointAt(0);h=Math.imul(h,16777619)}return(h>>>0).toString(16)};
const account=value=>/^[a-z0-9_-]+$/i.test(String(value||'').trim())?String(value).trim().toLowerCase():'';
const cleanUrl=value=>{try{const u=new URL(String(value||''));if(u.protocol!=='https:')return'';u.search='';u.hash='';u.username='';u.password='';return u.href}catch{return''}};
function urlIdentity(value){
 const text=String(value||'');if(urlIdentities.has(text))return urlIdentities.get(text);
 let result={};
 try{const u=new URL(text);if(u.protocol==='https:'&&['note.com','www.note.com'].includes(u.hostname)&&!u.username&&!u.password){const match=u.pathname.match(/^\/([a-z0-9_-]+)(?:\/n\/(n[a-f0-9]{12}))?\/?$/i);if(match)result={account:account(match[1]),key:(match[2]||'').toLowerCase()}}}catch{}
 urlIdentities.set(text,result);if(urlIdentities.size>URL_IDENTITY_LIMIT)urlIdentities.delete(urlIdentities.keys().next().value);
 return result;
}
function tagName(value){
 if(typeof value!=='string')return'';
 const normalized=value.trim().replace(/^[#＃]+/u,'').normalize('NFC').trim();
 return normalized&&Array.from(normalized).length<=100&&!/[\u0000-\u001f\u007f]/u.test(normalized)?normalized:'';
}
function assignedTagEvidence(note){
 const fields=['hashtags','tags','hashtag_names','tag_names','note_hashtags','hashtag_notes'],names=[],seen=new Set();let present=false,complete=true;
 for(const field of fields){
  if(!Object.prototype.hasOwnProperty.call(note,field))continue;
  present=true;const entries=note[field];if(!Array.isArray(entries)){complete=false;continue}
  if(entries.length>50)complete=false;
  for(const entry of entries.slice(0,50)){
   const name=[entry,entry?.name,entry?.hashtag?.name,entry?.tag?.name].map(tagName).find(Boolean);
   if(!name){complete=false;continue}if(seen.has(name))continue;
   if(names.length>=50){complete=false;continue}seen.add(name);names.push(name);
  }
 }
 return present?{names,complete}:null;
}
function articleEvidence(raw,source='creator-list'){
 const note=raw?.note&&typeof raw.note==='object'?raw.note:raw||{},user=note.user||note.author||{};
 const result={source,key:String(note.key||'').toLowerCase(),account:account(user.urlname||user.urlName||note.urlname),url:cleanUrl(note.noteUrl||note.url),nameHash:fingerprint(user.nickname||user.name||''),icon:cleanUrl(user.profileImageUrl||user.user_profile_image_url||user.profile_image_url||user.user_profile_image_path||user.profile_image_path||user.profileImagePath||user.icon_url||user.image_url),thumbnail:cleanUrl(typeof note.eyecatch==='string'?note.eyecatch:note.eyecatch?.url||note.eyecatch_url||note.thumbnailExternalUrl||note.image_url||note.imageUrl||note.thumbnail_url||note.thumbnailUrl||note.eyecatch_image?.url||note.eyecatchImage?.url||note.image?.url||note.thumbnail?.url)};
 if(source==='note-api'){const tags=assignedTagEvidence(note);if(tags)result.assignedTags=tags}
 return result;
}
function profileEvidence(raw,target){
 const p=raw||{};
 return{source:'creator-api',requested:account(target),account:account(p.urlname||p.urlName),nameHash:fingerprint(p.nickname||p.name||''),icon:cleanUrl(p.profileImageUrl||p.user_profile_image_url||p.profile_image_url||p.user_profile_image_path||p.profile_image_path||p.profileImagePath||p.icon_url||p.image_url)};
}
function sourceBinding(row){
 // Reuse only calculations for exactly equal scalar inputs. Every gate still
 // inspects the current row and source; edits to the same object invalidate it.
 const inputs=[row?.urlname,row?.key,row?.url,row?.creator,row?.profileText,row?.actorImageUrl,row?.thumbUrl];
 const cacheable=row&&typeof row==='object'&&inputs.every(value=>value==null||['string','number','boolean'].includes(typeof value)),cached=cacheable?bindings.get(row):null;
 if(cached&&inputs.every((value,index)=>value===cached.inputs[index]))return{...cached.binding};
 const binding={account:account(inputs[0]),key:String(inputs[1]||'').toLowerCase(),url:cleanUrl(inputs[2]),nameHash:fingerprint(inputs[3]),profileHash:typeof inputs[4]==='string'?fingerprint(inputs[4]):null,icon:cleanUrl(inputs[5]),thumbnail:cleanUrl(inputs[6])};
 if(cacheable)bindings.set(row,{inputs,binding});
 return{...binding};
}
const provenance=row=>row?.qualitySource||sources.get(row?.qualityRef);
function attach(row,proof){
 selectScope();
 const ref='q1:'+proof.target+'/'+String(row.key||'')+'/'+fingerprint(JSON.stringify(proof));
 sources.set(ref,proof);if(sources.size>SOURCE_LIMIT)sources.delete(sources.keys().next().value);state.dirty=true;
 // Only a short reference travels through the original frequently flushed run.
 const result={...row,qualityRef:ref};
 const reasons=[...(row?.qualitySourceIssue?.version===1?row.qualitySourceIssue.reasons||[]:[]),...strictIdentityReasons(row,proof)];
 if(reasons.length)result.qualitySourceIssue={version:1,reasons:[...new Map(reasons.map(reason=>[JSON.stringify(reason),reason])).values()]};
 return result;
}
function beginBatch({run=null,resume=false}={}){
 safe(()=>{
  const runId=run?.createdAt??null;
  // Keep the same inspection session only for the same saved run. A new
  // selection/count/source is not graded using the preceding run's results.
  if(resume&&runId!==null&&state.runId===runId&&state.batchId)return;
  state.batchId=Date.now().toString(36)+'-'+String(++state.batchSerial);
  state.runId=resume?runId:null;state.counts={};state.attention='';state.dirty=true;updateBadge();
 });
}
function rawRow(row,raw,creator={}){
 if(!row)return row;
 return attach(row,{version:1,target:account(creator.urlname)||account(row.urlname),articles:[articleEvidence(raw)],actor:creator.urlname?{account:account(creator.urlname),icon:cleanUrl(creator.actorImageUrl),source:'target-selection'}:null,binding:sourceBinding(row)});
}
function acquired(row,{target,note,profile,selected,normalizedProfile=false}={}){
 if(!row)return row;
 const previous=provenance(selected)||provenance(row);
 const articles=[...(previous?.articles||[]),...(note&&typeof note==='object'?[articleEvidence(note,'note-api')]:[])].slice(-3);
 const result=attach(row,{version:1,target:account(target)||previous?.target||account(row.urlname),articles,actor:previous?.actor||null,profile:profile?(normalizedProfile?profile:profileEvidence(profile,target||row.urlname)):previous?.profile||null,binding:sourceBinding(row)});
 record(result,'取得',assessIdentity(result));
 return result;
}
const finding=(status,check,reason,evidence={})=>({status,check,reason,evidence});
function compare(out,check,expected,actual,evidence={}){
 out.push(!expected||!actual?finding('insufficient',check,'比較する識別情報が不足',evidence):finding(expected===actual?'confirmed':'mismatch',check,expected===actual?'この識別情報は一致':'取得元の識別情報が矛盾',{expected,actual,...evidence}));
}
// Pure inspectors: no mutation, semantic inference, OCR, or DOM traversal.
function assessIdentity(row){
 const out=[],proof=provenance(row),target=proof?.target;
 if(!proof)return[finding('insufficient','取得元','以前の保存分には取得元の照合記録がない'),...assessTagScope(row,proof)];
 compare(out,'対象と記事URL',target,urlIdentity(row.url).account);
 if(!row.profileOnly)compare(out,'記事IDとURL',articleKey(row.key),urlIdentity(row.url).key);
 for(const source of proof.articles||[]){
  compare(out,'対象と投稿者',target,source.account,{source:source.source});
  compare(out,'選択記事と取得記事',articleKey(row.key),articleKey(source.key),{source:source.source});
  if(source.url){compare(out,'投稿者の原URL',target,urlIdentity(source.url).account,{source:source.source});compare(out,'記事の原URL',articleKey(row.key),urlIdentity(source.url).key,{source:source.source})}
 }
 if(proof.profile)compare(out,'対象とプロフィール',target,proof.profile.account,{source:proof.profile.source});
 else out.push(finding('insufficient','プロフィール','投稿者プロフィールの独立したIDが未取得'));
 if(row.profileOnly)out.push(finding('unperformed','記事照合','記事なしの既存経路。記事の一致は判定しない'));
 if(!(proof.articles||[]).length&&!row.profileOnly)out.push(finding('insufficient','記事投稿者','取得記事の投稿者情報が未記録'));
 return[...out,...assessTagScope(row,proof)];
}
const articleKey=value=>/^n[a-f0-9]{12}$/i.test(String(value||''))?String(value).toLowerCase():'';
function tagScopeEvidence(row,proof){
 if(row?.sourceScope?.kind!=='tag')return null;
 const expected=tagName(row.sourceScope.tag),key=articleKey(row.key),bound=articleKey(row.sourceScope.articleKey);
 if(!expected||!key||key!==bound)return{status:'insufficient',expected,key,reason:'選択タグの条件をこの有効な記事IDに結びつける材料が不足'};
 const source=(proof?.articles||[]).filter(item=>item.source==='note-api'&&articleKey(item.key)===key).at(-1),tags=source?.assignedTags;
 if(!tags||!Array.isArray(tags.names)||tags.names.length>50||!tags.names.every(name=>tagName(name)&&tagName(name)===name)||typeof tags.complete!=='boolean')return{status:'insufficient',expected,key,reason:'この記事の詳細APIに有効な割り当てタグ情報がない。タイトル・本文・取得元のタグ名では代用しない'};
 if(tags.names.includes(expected))return{status:'confirmed',expected,key,actual:tags.names,reason:'この同じ記事の詳細APIに選択タグの完全一致がある'};
 if(tags.complete!==true)return{status:'insufficient',expected,key,actual:tags.names,reason:'実際のタグ一覧が不完全、形式不明、または保持上限を超えるため不存在とは判定しない'};
 return{status:'mismatch',expected,key,actual:tags.names,reason:'この同じ記事の詳細APIが返した完全な割り当てタグ一覧に選択タグがない'};
}
function assessTagScope(row,proof){
 const scope=tagScopeEvidence(row,proof);if(!scope)return[];
 return[finding(scope.status,'選択タグと記事タグ',scope.reason,{expected:scope.expected||'',actual:scope.actual||null,articleKey:scope.key||'',source:'note-api-tags'})];
}
function identityOf(row){const url=urlIdentity(row?.url);return{account:account(row?.urlname),key:articleKey(row?.key),urlAccount:url.account||'',urlKey:url.key||''}}
function strictIdentityReasons(row,proof,binding=null){
 const reasons=[],current=identityOf(row),target=account(proof?.target)||current.account;
 const compareId=(code,expected,actual,source)=>{if(expected&&actual&&expected!==actual)reasons.push({code,expected,actual,source})};
 compareId('ROW_ACCOUNT',account(proof?.target),current.account,'selected-target');
 compareId('URL_ACCOUNT',target,current.urlAccount,'article-url');
 if(!row?.profileOnly)compareId('URL_ARTICLE',current.key,current.urlKey,'article-url');
 for(const source of proof?.articles||[]){
  compareId('ARTICLE_ACCOUNT',target,account(source.account),source.source);
  if(!row?.profileOnly)compareId('ARTICLE_KEY',current.key,articleKey(source.key),source.source);
  const url=urlIdentity(source.url);
  compareId('ORIGINAL_URL_ACCOUNT',target,url.account,source.source);
  if(!row?.profileOnly)compareId('ORIGINAL_URL_ARTICLE',current.key,url.key,source.source);
 }
 if(proof?.profile){compareId('PROFILE_ACCOUNT',target,account(proof.profile.account),'creator-api');compareId('PROFILE_REQUEST',target,account(proof.profile.requested),'creator-api')}
 const tagScope=tagScopeEvidence(row,proof);if(tagScope?.status==='mismatch')reasons.push({code:'TAG_SCOPE',expected:tagScope.expected,actual:tagScope.actual.slice(),articleKey:tagScope.key,source:'note-api-tags'});
 const presentation=row?.presentation;
 if(presentation?.status==='available'&&['profile','note-free','note-public-lead'].includes(presentation.source?.kind)){
  const source=presentation.source,url=urlIdentity(source.url);
  compareId('PRESENTATION_ACCOUNT',target,account(source.account),'presentation-'+source.kind);
  compareId('PRESENTATION_URL_ACCOUNT',target,url.account,'presentation-'+source.kind);
  if(['note-free','note-public-lead'].includes(source.kind)&&!row?.profileOnly){compareId('PRESENTATION_ARTICLE',current.key,articleKey(source.key),'presentation-'+source.kind);compareId('PRESENTATION_URL_ARTICLE',current.key,url.key,'presentation-'+source.kind)}
 }
 if(binding){
  compareId('FILE_ACCOUNT',current.account,account(binding.account),'generated-file');
  const url=urlIdentity(binding.url);compareId('FILE_URL_ACCOUNT',current.urlAccount,url.account,'generated-file');
  if(!row?.profileOnly){compareId('FILE_ARTICLE',current.key,articleKey(binding.key),'generated-file');compareId('FILE_URL_ARTICLE',current.urlKey,url.key,'generated-file')}
 }
 return reasons;
}
function preflight(row,{file=null,phase='images'}={}){
 return safe(()=>{
  const source=strictIdentityReasons(row,provenance(row));
  const bound=file?strictIdentityReasons(row,null,files.get(file)?.binding).filter(reason=>reason.code.startsWith('FILE_')):[];
  const reasons=[...source,...bound];
  return reasons.length?{hold:true,kind:source.length?'source':'file',phase,reasons}:null;
 },null);
}
function hasVerifiedFreshIdentity(row){
 return safe(()=>{
  const proof=provenance(row),id=identityOf(row),target=account(proof?.target);
  if(!target||id.account!==target||id.urlAccount!==target||proof?.profile?.account!==target||strictIdentityReasons(row,proof).length)return false;
  if(row?.sourceScope?.kind==='tag'&&tagScopeEvidence(row,proof)?.status!=='confirmed')return false;
  if(row.profileOnly)return !id.key&&!id.urlKey;
  return !!id.key&&id.key===id.urlKey&&(proof?.articles||[]).some(source=>source.source==='note-api'&&account(source.account)===target&&articleKey(source.key)===id.key);
 },false);
}
function hasVerifiedFileIdentity(row,file){
 return safe(()=>{
  const binding=files.get(file)?.binding,id=identityOf(row),url=urlIdentity(binding?.url);
  return !!binding&&!!id.account&&id.urlAccount===id.account&&id.account===account(binding.account)&&id.urlAccount===url.account&&(row.profileOnly?!id.key&&!id.urlKey&&!articleKey(binding.key)&&!url.key:!!id.key&&id.urlKey===id.key&&id.key===articleKey(binding.key)&&id.urlKey===url.key);
 },false);
}
function refreshed(row,{target,note,profile}={}){
 return safe(()=>{
  const clean={...row};delete clean.qualityRef;delete clean.qualitySource;delete clean.qualitySourceIssue;
  return acquired(clean,{target,note,profile});
 },null);
}
function historicalReasons(entry){
 const codes={'対象と記事URL':'URL_ACCOUNT','記事IDとURL':'URL_ARTICLE','対象と投稿者':'ARTICLE_ACCOUNT','選択記事と取得記事':'ARTICLE_KEY','投稿者の原URL':'ORIGINAL_URL_ACCOUNT','記事の原URL':'ORIGINAL_URL_ARTICLE','対象とプロフィール':'PROFILE_ACCOUNT'};
 const reasons=[];
 const add=(code,expected,actual)=>{const valid=code.endsWith('ARTICLE')||code==='ARTICLE_KEY'?articleKey:account;const a=valid(expected),b=valid(actual);if(a&&b&&a!==b)reasons.push({code,expected:a,actual:b,source:'previous-quality-record'})};
 for(const item of entry.findings||[]){
  if(item.status!=='mismatch')continue;
  const {expected,actual}=item.evidence||{};
  if(['選択タグと記事タグ','TAG_SCOPE'].includes(item.check)&&tagName(expected)&&tagName(expected)===expected&&Array.isArray(actual)&&actual.length<=50&&actual.every(name=>tagName(name)&&tagName(name)===name)&&!actual.includes(expected)&&articleKey(item.evidence?.articleKey)&&articleKey(item.evidence.articleKey)===articleKey(entry.key))reasons.push({code:'TAG_SCOPE',expected,actual:actual.slice(),articleKey:articleKey(item.evidence.articleKey),source:'previous-quality-record'});
  if(codes[item.check])add(codes[item.check],expected,actual);
  const field=String(item.check||'').match(/^(?:生成→リンク|生成→貼付画像) \/ (account|key|url)$/)?.[1];
  if(field==='account')add('LEGACY_FILE_ACCOUNT',expected,actual);
  if(field==='key')add('LEGACY_FILE_ARTICLE',expected,actual);
  if(field==='url'){const first=urlIdentity(expected),second=urlIdentity(actual);add('LEGACY_FILE_ACCOUNT',first.account,second.account);add('LEGACY_FILE_ARTICLE',first.key,second.key)}
 }
 return reasons;
}
function loadHistoricalDiagnoses(){
 legacyDiagnoses=new Map();
 for(const entry of state.records){
  if(entry.resolvedAt||entry.batchId!==state.batchId||!account(entry.target))continue;
  const reasons=historicalReasons(entry);if(!reasons.length)continue;
  const key=account(entry.target)+'|'+String(entry.key||'').toLowerCase(),previous=legacyDiagnoses.get(key);
  legacyDiagnoses.set(key,{account:account(entry.target),key:String(entry.key||'').toLowerCase(),runId:state.runId,reasons:[...(previous?.reasons||[]),...reasons]});
 }
}
function knownDiagnosis(row,run){
 try{
  selectScope();if(!legacyDiagnoses.size)return[];
  const previous=legacyDiagnoses.get(account(row?.urlname)+'|'+String(row?.key||'').toLowerCase());
  if(!previous)return[];
  // Match the same persisted run, or the same still-cached contradictory
  // snapshot. A fresh selection of the same person must not inherit a grade.
  if(previous.runId!==run?.createdAt&&(!row?.qualityRef||!strictIdentityReasons(row,provenance(row)).length))return[];
  return previous.reasons;
 }catch{return[]}
}
function resolved(row){
 safe(()=>{
  const target=account(row?.urlname),key=String(row?.key||'').toLowerCase();
  legacyDiagnoses.delete(target+'|'+key);
  for(const entry of state.records)if(entry.target===target&&entry.key===key&&entry.findings.some(item=>item.status==='mismatch'))entry.resolvedAt=Date.now();
  record(row,'再確認',[finding('confirmed','保留理由の再確認','この行の元の識別情報と対応が確認できたため保留を解除。未検査項目は保証しない')]);
 });flush();updateBadge();
}
function assessBinding(row,binding,stage){
 if(!binding)return[finding('insufficient',stage,'生成元の対応記録がない')];
 const current=sourceBinding(row),out=[];
 for(const key of ['account','key','url','nameHash']){
  if(row.profileOnly&&key==='key')continue;
  compare(out,stage+' / '+key,binding[key],current[key]);
 }
 if(binding.profileHash!==null&&binding.profileHash!==undefined)compare(out,stage+' / 紹介原文',binding.profileHash,current.profileHash);
 for(const key of ['icon','thumbnail'])if(binding[key]||current[key])compare(out,stage+' / '+key,binding[key],current[key]);
 return out;
}
function assessAssets(row){
 const proof=provenance(row),out=[],binding=sourceBinding(row);
 for(const [field,label] of [['icon','アイコン取得元'],['thumbnail','記事画像取得元']]){
  const rendered=row?.finalMarker?row.renderAssetStatus?.[field==='icon'?'avatar':'thumbnail']:null;
  if(rendered==='missing'||rendered==='failed'){out.push(finding(rendered==='missing'?'candidate':'insufficient',label,'最後の実績画像の'+(rendered==='missing'?'画像が未設定':'画像を読み込めず代替表示')+'。実画像の表示確認は未実施'));continue}
  const selected=binding[field];
  if(!selected){out.push(finding('unperformed',label,'画像未設定の既存経路。人物認識の判定はしない'));continue}
  const evidence=[...(proof?.articles||[]),...(field==='icon'?[proof?.profile,proof?.actor].filter(Boolean):[])];
  const matched=evidence.find(source=>source.account===proof?.target&&source[field]===selected);
  out.push(matched?finding('confirmed',label,'同じアカウントの取得情報に採用URLがある。絵柄の本人認識ではない',{source:matched.source,url:selected}):finding('insufficient',label,'採用画像のURLは保持。独立した取得元との照合材料が不足'));
 }
 return out;
}
function assessPresentation(row){
 const value=row?.presentation;if(!value)return[];
 if(value.status!=='available')return[finding('candidate','表示本文の取得元','選択した本文を確認できないため未取得として表示。自動補完しない')];
 const source=value.source||{},out=[];
 if(!['profile','note-free','note-public-lead'].includes(source.kind))return[finding('insufficient','表示本文の取得元','独立した取得元の識別情報が不足')];
 compare(out,'表示本文の投稿者',account(row.urlname),account(source.account),{source:source.kind});
 const url=urlIdentity(source.url);if(source.url)compare(out,'表示本文の原URL投稿者',account(row.urlname),url.account,{source:source.kind});
 if(['note-free','note-public-lead'].includes(source.kind)&&!row.profileOnly){compare(out,'表示本文の記事ID',articleKey(row.key),articleKey(source.key),{source:source.kind});if(source.url)compare(out,'表示本文の原URL記事ID',articleKey(row.key),url.key,{source:source.kind})}
 return out;
}
function assessText(value,{lines,manualSource,maxWidth,measure}={}){
 const out=[],source=String(value??'');
 if(lines){
  const expected=source.replace(/\r\n?/g,'\n').replace(/\n/g,''),actual=lines.join('');
  compare(out,'本文の文字保持',fingerprint(expected),fingerprint(actual));
  if(measure&&Number.isFinite(maxWidth))for(const line of lines)if(measure(line)>maxWidth+.01){out.push(finding('candidate','本文の行幅','長い語句などが設定幅を超える候補。貼付先での欠けは未確認'));break}
  const manualBreaks=new Set();let manualOffset=0;
  for(const part of source.replace(/\r\n?/g,'\n').split('\n').slice(0,-1)){manualOffset+=part.length;manualBreaks.add(manualOffset)}
  let offset=0;
  for(let i=0;i+1<lines.length;i++){offset+=lines[i].length;if(!manualBreaks.has(offset)&&/[A-Za-z0-9]$/.test(lines[i])&&/^[A-Za-z0-9]/.test(lines[i+1])){out.push(finding('candidate','単語の境界','元の手動改行以外で英数字の途中が分かれる候補。自動修正しない'));break}}
 }
 if(manualSource!==undefined&&fingerprint(source)!==fingerprint(manualSource))out.push(finding('mismatch','紹介原文','保持していた原文と現在の文字列が異なる'));
 if(/\r|\n/.test(source))out.push(finding('confirmed','手動改行','取得原文の改行を観測。自動修正しない',{count:(source.match(/\r\n|\r|\n/g)||[]).length}));
 out.push(finding('unperformed','本文の表示幅','noteの自然な折り返し・表示上の欠けは検査していない'));
 return out;
}
function assessGeometry(samples,width,height){
 const out=[];
 if(!samples.length)return[finding('unperformed','画像内の文字','描画条件を取得できなかった')];
 for(const sample of samples){
  if(!sample.measured){out.push(finding('insufficient','画像内の文字枠','実際の文字境界を測定できない'));continue}
  if(sample.left<-.5||sample.top<-.5||sample.right>width+.5||sample.bottom>height+.5)out.push(finding('candidate','画像内の文字枠','実描画の文字境界がキャンバス外に達する。字形の欠けを要確認',{bounds:[sample.left,sample.top,sample.right,sample.bottom].map(x=>Math.round(x*100)/100),canvas:[width,height]}));
 }
 if(!out.length)out.push(finding('confirmed','画像内の文字枠','観測できた文字境界はキャンバス内',{draws:samples.length}));
 out.push(finding('unperformed','画像内の重なり','文字同士・装飾との視覚的な重なりは未検査'));
 return out;
}
function scope(){const path=String(page.location?.pathname||location.pathname);if(path!==scopePath){scopePath=path;scopeKey=path.match(/\/notes\/(n[a-z0-9]+)\/edit/i)?.[1]||'unknown'}return scopeKey||'unknown'}
function selectScope(){
 const key=scope();if(state.scope===key)return;
 flush();state.scope=key;state.records=[];state.counts={};state.batchId='';state.batchSerial=0;state.runId=null;state.attention='';sources=new Map();
 try{state.mode=localStorage.getItem(PREF)==='off'?'off':'on';const saved=JSON.parse(localStorage.getItem(PREFIX+key)||'null');if(saved?.version===1&&Array.isArray(saved.records)){state.records=saved.records.slice(-LIMIT);state.counts=saved.counts||{};state.batchId=String(saved.batchId||'');state.batchSerial=Number(saved.batchSerial)||0;state.runId=saved.runId??null;sources=new Map((Array.isArray(saved.sources)?saved.sources:[]).slice(-SOURCE_LIMIT))}}catch{}
 loadHistoricalDiagnoses();
}
function record(row,stage,findings){
 selectScope();if(state.mode==='off'||state.fault)return;
 const record={target:account(row?.urlname),key:String(row?.key||''),index:Number(row?.index)||null,stage,findings,at:Date.now(),batchId:state.batchId};
 state.records.push(record);if(state.records.length>LIMIT)state.records.splice(0,state.records.length-LIMIT);
 for(const f of findings)state.counts[f.status]=(Number(state.counts[f.status])||0)+1;
 state.dirty=true;
 const attention=state.counts.mismatch?'mismatch':state.counts.candidate?'candidate':'';
 if(attention!==state.attention){state.attention=attention;updateBadge()}
}
function flush(){
 if(!state.dirty||!state.scope)return;
 try{
  localStorage.setItem(PREFIX+state.scope,JSON.stringify({version:1,records:state.records,counts:state.counts,sources:[...sources],batchId:state.batchId,batchSerial:state.batchSerial,runId:state.runId}));
  const indexKey=PREFIX+'recent',previous=JSON.parse(localStorage.getItem(indexKey)||'[]');
  const recent=[state.scope,...(Array.isArray(previous)?previous:[]).filter(key=>key!==state.scope&&/^n[a-z0-9]+$/.test(key))];
  for(const key of recent.slice(3))localStorage.removeItem(PREFIX+key);
  localStorage.setItem(indexKey,JSON.stringify(recent.slice(0,3)));state.dirty=false;
 }catch{/* Existing inputs/checkpoints remain independent. */}
}
function failure(reason='検査の例外'){
 if(!state.fault){state.records.push({target:'',key:'',stage:'追加検査',at:Date.now(),batchId:state.batchId,findings:[finding('failed','追加検査',reason+'。追加検査を無効化し、既存処理は維持')]});state.records=state.records.slice(-LIMIT);state.counts.failed=(Number(state.counts.failed)||0)+1;state.dirty=true}
 state.fault=true;updateBadge();
}
function safe(fn,fallback){
 try{
  selectScope();if(state.mode==='off'||state.fault)return fallback;
  const start=Date.now(),result=fn();
  // A synchronous observer has no outstanding request to wait on. Stop future
  // observations if a call exceeds the time budget; never wait/retry it.
  if(Date.now()-start>30)failure('1回の追加検査が30msを超過');
  return result;
 }catch{failure();return fallback}
}
function observeContext(ctx,row,width,height){
  return safe(()=>{renderings.set(row,{samples:[],width,height,binding:sourceBinding(row)});return ctx},ctx);
 }
function generated(row,file){
  return safe(()=>{
   state.runId=page.__MUMEI_PROFILE_CARD_RUN_STORE__?.read?.()?.createdAt??state.runId;
   const drawing=renderings.get(row)||{binding:sourceBinding(row)};files.set(file,drawing);
   record(row,'画像生成',[...assessIdentity(row),...assessBinding(row,provenance(row)?.binding,'取得→生成'),...assessAssets(row),...assessPresentation(row)]);
   return file;
  },file);
 }
function beforePaste(row,file){
 safe(()=>{const draw=files.get(file);record(row,'貼付前',[...assessIdentity(row),...assessBinding(row,draw?.binding,'生成→リンク'),...assessBinding(row,provenance(row)?.binding,'取得→貼付')])});
}
function pasted(row,file,result){
 safe(()=>{
  const draw=files.get(file),node=result?.hit?.node;
  const out=assessBinding(row,draw?.binding,'生成→貼付画像');
  compare(out,'実画像リンク',draw?.binding?.url,cleanUrl(node?.attrs?.link));
  compare(out,'実キャプション',fingerprint(row.preparedCaption??(String(row.creator||'')+'さん')),fingerprint(node?.textContent));
  out.push(finding('confirmed','紹介の範囲','この挿入結果だけを確認。区切りの隣の文章は別の人でも正常',{position:result?.hit?.pos}));
  record(row,'貼付後',out);
 });
}
function activity(){}
function measuredRect(node){
 try{const rect=node?.getBoundingClientRect?.(),keys=['left','right','top','bottom','width','height'];return rect&&keys.every(key=>Number.isFinite(rect[key]))&&rect.width>0&&rect.height>0?Object.fromEntries(keys.map(key=>[key,rect[key]])):null}catch{return null}
}
function computedStyle(node){try{return node?.ownerDocument?.defaultView?.getComputedStyle?.(node)||null}catch{return null}}
const rectEvidence=rect=>rect?['left','top','right','bottom'].map(key=>Math.round(rect[key]*10)/10):null;
const formulaSource=text=>String(text||'').trim().replace(/^\$\$/,'').replace(/\$\$$/,'').trim();
function inspectPresentationDOM(row,view,entry,imageHit=null){
 const out=[],unperformed=(check,reason,evidence={})=>out.push(finding('unperformed',check,reason,evidence));
 const pos=entry?.pos,text=entry?.text;
 if(!Number.isFinite(pos)||typeof text!=='string'||!text){unperformed('紹介の実表示','所有している紹介段落の位置・元文字列を取得できない');return out}
 const run=page.__MUMEI_PROFILE_CARD_RUN_STORE__?.read?.(),ownedKey=cleanUrl(row?.url),ownedPos=run?.presentationPositions?.[ownedKey];
 if(!run||run.articleKey!==scope()||!ownedKey||run.presentationTexts?.[ownedKey]!==text||Number.isFinite(ownedPos)&&ownedPos!==pos){out.push(finding('insufficient','紹介の所有範囲','この紹介の元文字列・位置を今回分の所有記録で確認できないため実表示を推測しない'));return out}
 const node=view?.state?.doc?.nodeAt?.(pos);
 if(node?.type?.name!=='paragraph'||node.textContent!==text){out.push(finding('insufficient','紹介の実表示','記録した位置の段落が元文字列と一致しないため表示範囲を推測しない'));return out}
 const content=page.__MUMEI_PROFILE_CARD_CONTENT__,layout=entry.layout||run.presentationLayouts?.[ownedKey]||null;
 let signature=null;
 try{if(typeof content?.matchesAboveText==='function')signature=content.matchesAboveText(row,text,layout);else if(typeof content?.aboveText==='function')signature=content.aboveText(row,layout?.bodyWidthPx)===text}catch{}
 out.push(finding(signature===true?'confirmed':signature===false?'candidate':'unperformed','紹介式の対応',signature===true?'この所有段落の数式文字列とレイアウト仕様が対応。実際の表示幅とは別の検査':signature===false?'この所有段落の式が現在のレイアウト仕様と異なる候補':'数式文字列のレイアウト仕様との対応は未検査',{sourceHash:fingerprint(text),layoutVersion:layout?.version||null,font:layout?.font||null,cellBudget:layout?.cellBudget??null,lineCount:layout?.lineCount??null}));
 if(signature===true&&layout?.version>=2&&Number.isFinite(layout.cellBudget)&&Number.isFinite(layout.lineCount))out.push(finding(layout.wordSplitCandidate||layout.kinsokuCandidate?'candidate':'confirmed','紹介式の折り返し',layout.wordSplitCandidate?'式の行境界で英数字の語が分かれる候補。自動補正しない':layout.kinsokuCandidate?'式の行境界に句読点などが来る候補。自動補正しない':'元の数式に対応する行数・折り返し指定を確認。実際の画面幅の保証ではない',{cellBudget:layout.cellBudget,lineCount:layout.lineCount}));
 else unperformed('紹介式の折り返し','この保存式の行数・折り返し仕様との対応は未検査');
 unperformed('公開後の表示','ここで測定するのは現在の編集DOMだけ。公開記事・別の画面幅での表示は未実測');
 if(layout?.truncated)out.push(finding('candidate','紹介文の省略','この紹介式は行数の上限に合わせた抜粋。省略表示の採用を記録',{lineCount:layout.lineCount??null}));
 let dom=null;try{dom=view?.nodeDOM?.(pos)}catch{}
 if(!dom||dom.nodeType!==1||dom.isConnected!==true||typeof view?.dom?.contains!=='function'||!view.dom.contains(dom)){unperformed('紹介の実表示','この所有段落の現在のDOMを取得できない。表示を待ったり合格扱いにしたりしない');return out}
 const paragraphRect=measuredRect(dom),paragraphStyle=computedStyle(dom);
 if(!paragraphRect||paragraphStyle?.display==='none'||paragraphStyle?.visibility==='hidden'){unperformed('紹介の実表示','この所有段落は非表示、または実際の大きさを測定できない');return out}
 const boxes=dom.querySelectorAll?.('.katex');
 if(!boxes||boxes.length!==1){unperformed('紹介の実表示',boxes?.length?'この所有段落の数式表示を一つに特定できない':'この所有段落のKaTeX表示は現在まだ取得できない。元の式だけで表示成功とは判定しない');return out}
 const box=boxes[0],html=box.querySelector?.('.katex-html'),boxRect=measuredRect(html)||measuredRect(box);
 if(!html||!boxRect){unperformed('紹介の実表示','可視KaTeX部分の実寸を取得できない');return out}
 const annotation=box.querySelector?.('annotation[encoding="application/x-tex"]'),annotationText=annotation?.textContent,domSignature=typeof annotationText==='string'&&annotationText.length?formulaSource(annotationText)===formulaSource(text):null;
 out.push(finding(domSignature===true?'confirmed':domSignature===false?'candidate':'unperformed','紹介DOMの対応',domSignature===true?'現在のKaTeX DOM内の式がこの所有段落の式と対応':domSignature===false?'現在のKaTeX DOM内の式がこの所有段落と異なる候補。表示更新待ちの可能性もある':'DOM内の元の式を取得できないため、現在の表示との対応は未確認'));
 let imageDOM=null;try{if(imageHit&&Number.isFinite(imageHit.pos))imageDOM=view.nodeDOM?.(imageHit.pos)}catch{}
 const imageCurrent=imageHit&&view?.state?.doc?.nodeAt?.(imageHit.pos);
 const imageLink=cleanUrl(row.url),imageOwned=Boolean(imageLink&&imageDOM?.nodeType===1&&imageDOM.isConnected===true&&view.dom.contains(imageDOM)&&imageCurrent?.type?.name==='image'&&cleanUrl(imageCurrent.attrs?.link)===imageLink);
 const imageRect=imageOwned?(measuredRect(imageDOM.querySelector?.('img'))||measuredRect(imageDOM)):null;
 const leaves=Array.from(html.querySelectorAll?.('.mord, .text')||[]).filter(item=>item.children.length===0&&String(item.textContent||'').trim()),limit=128,selected=leaves.slice(0,limit),leafRects=selected.map(measuredRect),fonts=selected.map(item=>Number.parseFloat(computedStyle(item)?.fontSize));
 const complete=leaves.length>0&&leaves.length<=limit&&leafRects.every(Boolean),fontComplete=complete&&fonts.every(Number.isFinite),rects=[boxRect,...leafRects.filter(Boolean)];
 const bounds={left:Math.min(...rects.map(rect=>rect.left)),right:Math.max(...rects.map(rect=>rect.right)),top:Math.min(...rects.map(rect=>rect.top)),bottom:Math.max(...rects.map(rect=>rect.bottom))};bounds.width=bounds.right-bounds.left;bounds.height=bounds.bottom-bounds.top;
 const evidence={bounds:rectEvidence(bounds),paragraph:rectEvidence(paragraphRect),image:rectEvidence(imageRect),measuredLeaves:leafRects.filter(Boolean).length,totalLeaves:leaves.length};
 const reference=imageRect||paragraphRect,overflow=bounds.left<reference.left-1||bounds.right>reference.right+1;
 if(overflow)out.push(finding('candidate','紹介の表示幅','実測した文字または数式枠が、この画像または所有段落の横幅を超える候補',evidence));
 else if(imageRect&&complete&&signature===true&&domSignature===true)out.push(finding('confirmed','紹介の表示幅','現在の実測範囲では文字と数式枠がこの画像の幅内',evidence));
 else unperformed('紹介の表示幅','画像の実幅・全ての文字境界・表示の対応のいずれかが未確認。元の改行指定だけで幅内とは判定しない',evidence);
 const maxHeight=Number(layout?.maxHeightPx),maxFont=Number(layout?.maxFontPx),fontValues=fonts.filter(Number.isFinite),observedFont=fontValues.length?Math.max(...fontValues):null;
 if(Number.isFinite(maxHeight)&&maxHeight>0&&bounds.height>maxHeight+1)out.push(finding('candidate','紹介の表示高さ','現在の実測文字・枠の高さが、この紹介の高さ上限を超える候補',{height:Math.round(bounds.height*10)/10,maxHeight}));
 else if(Number.isFinite(maxHeight)&&maxHeight>0&&complete&&signature===true&&domSignature===true)out.push(finding('confirmed','紹介の表示高さ','現在の実測文字・枠の高さは、この紹介の高さ上限内',{height:Math.round(bounds.height*10)/10,maxHeight}));
 else unperformed('紹介の表示高さ','紹介の高さ上限または全ての文字境界との対応は未確認');
 if(observedFont!==null&&Number.isFinite(maxFont)&&maxFont>0&&observedFont>maxFont+.1)out.push(finding('candidate','紹介の実文字サイズ','実際のKaTeX文字サイズが、この紹介の上限を超える候補',{fontPx:Math.round(observedFont*10)/10,maxFontPx:maxFont}));
 else if(fontComplete&&Number.isFinite(maxFont)&&maxFont>0&&signature===true&&domSignature===true)out.push(finding('confirmed','紹介の実文字サイズ','測定できた全ての可視文字サイズが、この紹介の上限内',{fontPx:Math.round(observedFont*10)/10,maxFontPx:maxFont}));
 else unperformed('紹介の実文字サイズ','全ての可視文字の実サイズまたは仕様上限は未確認',{fontPx:observedFont===null?null:Math.round(observedFont*10)/10,maxFontPx:Number.isFinite(maxFont)&&maxFont>0?maxFont:null});
 let ancestor=box;for(let depth=0;ancestor&&depth<12;depth++,ancestor=ancestor.parentElement){
  const style=computedStyle(ancestor),rect=measuredRect(ancestor),width=Number(ancestor.clientWidth),scroll=Number(ancestor.scrollWidth),clipped=style&&/(?:hidden|clip|auto|scroll)/.test(String(style.overflowX||style.overflow||''));
  if(rect&&clipped&&(bounds.left<rect.left-1||bounds.right>rect.right+1||width>0&&Number.isFinite(scroll)&&scroll>width+1)){out.push(finding('candidate','紹介の横方向の欠け','この所有段落から編集欄までの実際の表示枠に横方向の切り詰め・スクロールの候補',{ancestor:ancestor.tagName||'',bounds:rectEvidence(bounds),clip:rectEvidence(rect),clientWidth:width||null,scrollWidth:Number.isFinite(scroll)?scroll:null}));break}
  if(ancestor===view.dom)break;
 }
 return out;
}
function presentationAt(){}
function presentationPasted(){}
function imageBoundary(){}
function divider(){}
function externalBoundary(){}
function nativeCard(row,result){safe(()=>{const identity=urlIdentity(result?.hit?.node?.attrs?.src);const out=assessIdentity(row);compare(out,'通知カードの記事ID',row.key,identity.key);compare(out,'通知カードの投稿者',account(row.urlname),identity.account);record(row,'通知カード',out)})}
function saved(result,error){safe(()=>{state.runId=page.__MUMEI_PROFILE_CARD_RUN_STORE__?.read?.()?.createdAt??state.runId;record(null,'下書き保存',[finding(error?'failed':result===true||result?.confirmed===true?'confirmed':'insufficient','保存結果',error?'既存保存処理が失敗。完了と判定しない':result===true||result?.confirmed===true?'既存処理の肯定的な保存結果を確認':'保存要求済みだが成功未確認')])});flush()}
function updateBadge(){
  try{const button=document.querySelector?.('[data-quality-badge]');if(button){const held=page.__MUMEI_PROFILE_CARD_RUN_STORE__?.read?.()?.qualityHold,unresolved=state.records.some(entry=>!entry.resolvedAt&&entry.batchId===state.batchId&&entry.findings.some(item=>item.status==='mismatch'));button.textContent=held?'検査保留':state.fault?'検査×':state.mode==='off'?'検査OFF':unresolved?'検査相違':state.counts.candidate?'検査候補':'品質検査';button.title='品質検査：'+(held?'明確な不一致を保留。再開時にこの一件を再確認':state.fault?'検査失敗。追加検査を無効化':state.mode==='off'?'追加検査は無効。既知の保留は維持':'識別情報・実タグ条件の明確な矛盾だけ保留。候補・材料不足は停止しない')}}catch{}
}
const labels={confirmed:'確認済み（その検査の範囲）',candidate:'確認候補',mismatch:'明確な不一致',insufficient:'照合材料不足',failed:'検査失敗',unperformed:'未実施'};
function mountUI(){}
const api={VERSION,beginBatch,preflight,knownDiagnosis,knownDiagnoses:run=>{try{selectScope();return legacyDiagnoses.size&&Array.isArray(run?.rows)?run.rows.flatMap(row=>{const reasons=knownDiagnosis(row,run);return reasons.length?[{identity:{account:account(row.urlname),key:String(row.key||'').toLowerCase(),url:String(row.url||'')},reasons}]:[]}):[]}catch{return[]}},resolved,enabled:()=>safe(()=>true,false),refreshed,hasVerifiedFreshIdentity,hasVerifiedFileIdentity,rawRow:(...args)=>safe(()=>rawRow(...args),args[0]),acquired:(...args)=>safe(()=>acquired(...args),args[0]),profileEvidence,observeContext,generated,beforePaste,pasted,activity,presentationAt,presentationPasted,imageBoundary,externalBoundary,divider,nativeCard,saved,flush,mountUI,failed:()=>failure(),held:hold=>{safe(()=>{state.runId=hold.runId??state.runId;record({urlname:hold.identity?.account,key:hold.identity?.key,index:hold.index+1},'保留',(hold.reasons||[]).map(reason=>finding('mismatch',reason.code,reason.code==='TAG_SCOPE'?'貼付前に記事の実タグ条件の矛盾を保留':'貼付前に明確な識別情報の矛盾を保留',reason)))});flush();updateBadge()},
 layout:(row,layout,text,measure)=>safe(()=>{const cached=layouts.get(row);if(cached&&cached.text===text&&cached.maxWidth===layout.maxWidth&&cached.lines.length===layout.lines.length&&cached.lines.every((line,index)=>line===layout.lines[index]))return;layouts.set(row,{text,lines:layout.lines.slice(),maxWidth:layout.maxWidth,findings:assessText(text,{lines:layout.lines,maxWidth:layout.maxWidth,measure})})}),
 // Pure functions are also used by the anonymous regression fixtures.
 assessIdentity,assessBinding,assessText,assessGeometry,fingerprint,sourceBinding,provenance:row=>{const proof=provenance(row);return proof?JSON.parse(JSON.stringify(proof)):null},
 snapshot:()=>({mode:state.mode,fault:state.fault,batchId:state.batchId,runId:state.runId,records:JSON.parse(JSON.stringify(state.records)),counts:{...state.counts}})};
page.__MUMEI_PROFILE_CARD_QUALITY__=api;
page.addEventListener?.('mumei-profile-card-panel-ready',mountUI);
page.addEventListener?.('pagehide',flush);
page.addEventListener?.('mumei-profile-card-stop',flush);
})(typeof owner!=='undefined'?owner:typeof unsafeWindow!=='undefined'?unsafeWindow:window);

(function(){
'use strict';
const page=typeof unsafeWindow!=='undefined'?unsafeWindow:window;
const PREF='mumei_profile_card_presentation_v292';
function options(value={}){return{size:value.size==='medium'?'medium':'thin',content:['profile','opening','summary'].includes(value.content)?value.content:'name'}}
function readOptions(){try{return options(JSON.parse(localStorage.getItem(PREF)||'{}'))}catch{return options()}}
function account(value){return String(value?.urlname||value?.urlName||value?.url_name||value?.presentationAccount||'').trim().toLowerCase()}
function clean(value){
 if(typeof value!=='string')return'';
 const doc=new DOMParser().parseFromString(value.replace(/<br\s*\/?\s*>/gi,'\n').replace(/<\/(?:p|div|h[1-6]|li|blockquote)>/gi,'\n'),'text/html');
 doc.querySelectorAll('script,style,iframe,form,button,nav').forEach(node=>node.remove());
 return String(doc.body.textContent||'').replace(/\r\n?/g,'\n').replace(/[ \t]+/g,' ').replace(/\n[ \t]+/g,'\n').replace(/\n{3,}/g,'\n\n').trim();
}
function excerpt(value,budget=220){
 const text=String(value||'').trim(),units=Array.from(text);if(units.length<=budget)return{text,truncated:false};
 const prefix=units.slice(0,budget-1).join('');
 const boundaries=[...prefix.matchAll(/[。！？.!?](?:[」』）)]|\s|$)?|\n/g)].map(match=>match.index+match[0].length);
 const end=boundaries.filter(index=>index>=Math.floor(budget*.5)).at(-1);
 return{text:prefix.slice(0,end||prefix.length).trim()+'…',truncated:true};
}
function bodySummary(value,budget){
 const text=String(value||'').replace(/\s+/g,' ').trim();
 const sentences=(text.match(/[^。！？!?]+[。！？!?]?/gu)||[]).map(x=>x.trim()).filter(Boolean);
 const words=text.match(/[\p{Script=Han}]{2,}|[A-Za-z0-9]{3,}|[\p{Script=Katakana}]{3,}/gu)||[];
 const freq=new Map();for(const w of words)freq.set(w,(freq.get(w)||0)+1);
 const ranked=sentences.map((sentence,index)=>({sentence,index,score:[...freq].reduce((n,[word,c])=>n+(sentence.includes(word)?c:0),0)/Math.sqrt(Math.max(1,Array.from(sentence).length))})).filter(x=>Array.from(x.sentence).length<=budget&&Array.from(x.sentence).length>=12).sort((a,b)=>b.score-a.score||a.index-b.index);
 if(!ranked.length)return excerpt(text,budget);
 let used=0;const chosen=[];for(const x of ranked){const n=Array.from(x.sentence).length;if(used+n>budget)continue;chosen.push(x);used+=n;if(chosen.length===2)break}
 const summary=chosen.sort((a,b)=>a.index-b.index).map(x=>x.sentence).join('');
 return{text:summary,truncated:summary!==text};
}
function freeBody(note={}){
 const explicit=['free_body','freeBody','free_body_html','freeBodyHtml','free_body_text','freeBodyText','free_content','freeContent'];
 for(const field of explicit)if(typeof note[field]==='string'&&clean(note[field]))return{text:clean(note[field]),field,kind:'note-free'};
 const body=typeof note.body==='string'?note.body:typeof note.body_html==='string'?note.body_html:typeof note.body_text==='string'?note.body_text:typeof note.bodyText==='string'?note.bodyText:'';
 const separator=String(note.separator||'').trim();
 if(body&&separator){
  const doc=new DOMParser().parseFromString(body,'text/html'),nodes=[...doc.body.querySelectorAll('[id],[name]')];
  const marker=nodes.find(node=>node.getAttribute('id')===separator||node.getAttribute('name')===separator);
  if(marker){
   const range=doc.createRange();range.setStart(doc.body,0);range.setEndBefore(marker);
   const holder=doc.createElement('div');holder.append(range.cloneContents());
   return{text:clean(holder.innerHTML),field:'body-before-separator',kind:'note-free'};
  }
 }
 const numericPrice=Object.prototype.hasOwnProperty.call(note,'price')&&note.price!==null&&note.price!==''&&Number.isFinite(Number(note.price));
 // is_simple_paid_note is a paywall UI feature flag. The public v3 API also
 // returns it as true for unrestricted, zero-price articles with a full body.
 // Use the price and actual access restrictions to determine free content.
 const explicitlyFree=numericPrice&&Number(note.price)===0&&!note.is_limited&&!note.isLimited&&!note.is_membership_only&&!note.isMembershipOnly&&!note.paywall?.context?.is_membership_connected;
 if(body&&explicitlyFree)return{text:clean(body),field:'free-article-body',kind:'note-free'};
 // Publisher-supplied public leads are useful even when the full/free boundary
 // is unknown. Never use a title or an authenticated paid body as a summary.
 for(const field of ['lead','description','excerpt','summary'])if(typeof note[field]==='string'&&clean(note[field]))return{text:clean(note[field]),field,kind:'note-public-lead'};
 return{text:'',field:'',kind:'note-free'};
}
function noteSource(note={}){
 const user=note.user||note.author||{},id=account(user),key=String(note.key||note.note_key||note.noteKey||'').toLowerCase();
 let url=String(note.note_url||note.noteUrl||'');
 if(!url&&id&&/^n[a-f0-9]{12}$/.test(key))url='https://note.com/'+encodeURIComponent(id)+'/n/'+key;
 return{account:id,key,url};
}
function compose(row,note={},profile={},requested=readOptions()){
 const selected=options(requested),base={version:1,...selected,text:'',status:'available',source:{kind:'name'}};
 if(selected.content==='name')return base;
 const rawProfile=profile?.rawProfile||profile||{};
 if(selected.content==='profile'){
  const text=typeof rawProfile.profileText==='string'?rawProfile.profileText:clean(rawProfile.profile??rawProfile.description??rawProfile.bio??rawProfile.introduction??rawProfile.self_introduction??rawProfile.note_intro??'');
  const shown=excerpt(text,selected.size==='medium'?220:118);
  return{...base,...shown,status:text?'available':'unavailable',text:text?shown.text:'',source:{kind:'profile',account:account(rawProfile),key:'',url:account(rawProfile)?'https://note.com/'+encodeURIComponent(account(rawProfile)):''}};
 }
 // Reading start and summary share identical output geometry; only their
 // explicitly selected text source differs. Never sample paid members-only body.
 const available=freeBody(note);
 const synopsis=['summary','description','excerpt','lead'].map(field=>({text:typeof note?.[field]==='string'?clean(note[field]):'',field})).find(entry=>entry.text);
 const selectedText=selected.content==='summary'?(available.kind==='note-free'?available.text:''):available.text;
 const sourceField=available.field;
 const budget=selected.size==='medium'?220:108;
 const shown=selected.content==='summary'?bodySummary(selectedText,budget):excerpt(selectedText,budget);
 return{...base,...shown,status:selectedText?'available':'unavailable',text:selectedText?shown.text:'',source:{kind:selected.content==='opening'?'note-opening':available.kind,field:sourceField,...noteSource(note)}};
}
function tex(value){
 // NFC Unicode is valid in KaTeX \text. \char breaks the note equation parser.
 const e={'\\':'\\textbackslash{}','{':'\\{','}':'\\}','$':'\\$','&':'\\&','#':'\\#','_':'\\_','%':'\\%','^':'\\textasciicircum{}','~':'\\textasciitilde{}'};
 return Array.from(String(value||'').normalize('NFC'),c=>Object.prototype.hasOwnProperty.call(e,c)?e[c]:c).join('');
}
function legacyWrap(value,budget=26){
 const lines=[];for(const original of String(value||'').split('\n')){
  let line='',width=0;for(const char of Array.from(original)){
   const size=/^[\x20-\x7e]$/.test(char)?.53:1;
   if(line&&width+size>budget){lines.push(line);line='';width=0}line+=char;width+=size;
  }lines.push(line);
 }return lines;
}
function legacyAboveText(row){
 const value=row?.presentation;if(!value||value.size!=='thin'||value.content==='name'||row.finalMarker)return'';
 const label=value.content==='profile'?'プロフィール':'無料公開部分の要約';
 const lines=['◇ '+label,...legacyWrap(value.text)].map(line=>'\\text{'+tex(line)+'}');
 return'$${\\scriptsize\\boxed{\\begin{array}{l}'+lines.join('\\\\')+'\\end{array}}}$$';
}
const graphemeSegmenter=(()=>{try{return typeof Intl?.Segmenter==='function'?new Intl.Segmenter('ja',{granularity:'grapheme'}):null}catch{return null}})();
function graphemes(value){
 const text=String(value??'');try{if(graphemeSegmenter)return Array.from(graphemeSegmenter.segment(text),part=>part.segment)}catch{}
 return Array.from(text);
}
const noLineStart=/^[、。，．・：；？！ー…‥）〕］｝〉》」』】〙〗〟’”｠»ヽヾ々〻ゝゞぁぃぅぇぉっゃゅょゎゕゖァィゥェォッャュョヮヵヶ,.:;!?\)\]\}]/u;
const noLineEnd=/[（〔［｛〈《「『【〘〖〝‘“｟«\(\[\{]$/u;
function cells(value){return graphemes(value).reduce((sum,part)=>sum+(/^\s+$/.test(part)?.55:/^[\x20-\x7e]$/.test(part)?/[MWmw@%]/.test(part)?1:.72:/\p{Extended_Pictographic}/u.test(part)?1.6:1),0)}
function responsiveWrap(value,budget){
 const lines=[];let wordSplitCandidate=false,kinsokuCandidate=false;
 const segment=original=>{
  const units=graphemes(original),words=[];
  for(let index=0;index<units.length;){
   if(/^[A-Za-z0-9_]+$/.test(units[index])){
    let end=index+1;while(end<units.length&&/^[A-Za-z0-9_]+$/.test(units[end]))end++;
    const word=units.slice(index,end).join('');
    if(cells(word)<=budget-2)words.push(word);else{words.push(...units.slice(index,end));wordSplitCandidate=true}index=end;
   }else words.push(units[index++]);
  }
  const joined=[];
  for(const unit of words){const previous=joined.at(-1);if(previous&&(noLineStart.test(unit)||noLineEnd.test(previous))&&cells(previous+unit)<=budget)joined[joined.length-1]+=unit;else joined.push(unit)}
  let line='',width=0;
  for(const unit of joined){
   const size=cells(unit);if(line&&width+size>budget){lines.push(line);line='';width=0}
   if(!line&&noLineStart.test(unit))kinsokuCandidate=true;
   line+=unit;width+=size;
  }
  if(noLineEnd.test(line))kinsokuCandidate=true;
  lines.push(line);
 };
 for(const original of String(value??'').replace(/\r\n?/g,'\n').split('\n'))segment(original);
 return{lines,wordSplitCandidate,kinsokuCandidate};
}
const PROFILE_FRAME_COLORS=Object.freeze(["#BE5567","#D3515B","#E34F4F","#EF5042","#F85A3A","#A46A3E","#AD6F2B","#B2761C","#B27F0F","#B18A06","#797B2F","#788321","#748C16","#6D940D","#669E06","#508532","#418D23","#319617","#1E9E0E","#0BA606","#338747","#249046","#17974A","#0E9D53","#06A460","#328477","#238B83","#179191","#0E96A2","#079DBA","#417CAA","#377FCD","#4281E1","#5183F0","#6689F9","#706CC7","#7B6FDB","#8870E9","#9570F3","#A574FA","#9C5BC1","#B055D5","#C54CE3","#DA3EEE","#F12FF7","#BC4DA2","#D145A4","#E142A1","#EF419B","#F84C97"]);
function profileColorOrder(){
 const list=[...PROFILE_FRAME_COLORS];
 for(let i=list.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[list[i],list[j]]=[list[j],list[i]]}
 return list;
}
function applyProfileFormulaColor(formula,color){
 if(!/^#[0-9a-f]{6}$/i.test(color||''))return formula;
 // Transparent background and inherited text color, colored border only.
 const prefix='$${\\tiny\\boxed{',suffix='}}$$';
 if(!formula.startsWith(prefix)||!formula.endsWith(suffix))throw Error('枠色の数式構造が不正です');
 return '$${\\tiny\\fcolorbox{'+color+'}{transparent}{\\('+formula.slice(prefix.length,-suffix.length)+'\\)}}$$';
}
function legacyProfileFormulaColor(formula,color){
 if(!/^#[0-9a-f]{6}$/i.test(color||''))return formula;
 return formula.replace('\\tiny\\boxed',()=> '\\tiny\\color{'+color+'}\\boxed');
}
function aboveLayout(row,widthPx=288,fontBasePx=20){
 const value=row?.presentation;
 const bodyWidthPx=Number.isFinite(Number(widthPx))&&Number(widthPx)>0?Math.max(96,Math.min(1600,Number(widthPx))):288;
 const base=Number.isFinite(Number(fontBasePx))&&Number(fontBasePx)>0?Math.max(10,Math.min(64,Number(fontBasePx))):20;
 // KaTeX's smallest supported size is relative: .katex 1.21em × tiny .5.
 // Reserve the box's padding and one extra glyph. This is a layout estimate;
 // the independent inspector must still measure the actual rendered DOM.
 const estimatedFontPx=base*.605,cellBudget=Math.max(3,Math.min(22,Math.floor((bodyWidthPx-estimatedFontPx*1.5-20)/estimatedFontPx)));
 const contract={version:4,font:'tiny',cellBudget,bodyWidthPx,fontBasePx:base,maxFontPx:14,maxHeightPx:140};
 if(!value||value.size!=='thin'||value.content==='name'||value.status!=='available'||!String(value.text||'').trim()||row.finalMarker)return{...contract,text:'',lines:[],lineCount:0,wordSplitCandidate:false,kinsokuCandidate:false,truncated:false};
 // Use KaTeX code-text with responsive per-glyph wrapping; no "profile" label.
 // Thin: the introduction is a single, small, square-boxed TeX paragraph
 // immediately ABOVE the banner. No "profile", "summary" or "excerpt" label.
 const source=String(value.text||'').replace(/（抜粋）/g,'').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u202a-\u202e\u2066-\u2069]/g,'').trim();
 const body=responsiveWrap(source,cellBudget);
 const maxLines=Math.max(1,Math.floor((contract.maxHeightPx-18)/(estimatedFontPx*1.5)));
 if(body.lines.length>maxLines||body.lines.some(line=>cells(line)>cellBudget)||body.wordSplitCandidate||body.kinsokuCandidate)throw Object.assign(new Error('紹介文の幅・高さ・改行を安全に配置できません。本文を変更せず停止します'),{code:'PRESENTATION_UNRECOVERABLE'});
 const segments=body.lines.map(line=>'\\text{'+tex(line)+'}');
 const formula='$$'+'{\\tiny\\boxed{\\begin{array}{l}'+segments.join('\\\\')+'\\end{array}}}$$';
 const colored=applyProfileFormulaColor(formula,row.profileColor);
 if(!/^\$\$\{[\s\S]+\}\$\$/.test(colored)||(colored.includes('\\fcolorbox')&&!/^\$\$\{\\tiny\\fcolorbox\{#[0-9a-f]{6}\}\{transparent\}\{\\\([\s\S]+\\\)\}\}\$\$$/i.test(colored)))throw Object.assign(Error('数式の開始・終了記号または枠構文が不正です'),{code:'PRESENTATION_UNRECOVERABLE'});
 return{...contract,text:colored,lines:body.lines,lineCount:body.lines.length,wordSplitCandidate:body.wordSplitCandidate,kinsokuCandidate:body.kinsokuCandidate,truncated:Boolean(value.truncated)};
}
function aboveText(row,widthPx,fontBasePx){return aboveLayout(row,widthPx,fontBasePx).text}
function layoutContract(layout){
 if(!layout||![2,3,4].includes(layout.version))return null;
 const {version,font,cellBudget,bodyWidthPx,fontBasePx,maxFontPx,maxHeightPx,lineCount,wordSplitCandidate,kinsokuCandidate,truncated}=layout;
 return{version,font,cellBudget,bodyWidthPx,fontBasePx,maxFontPx,maxHeightPx,lineCount,wordSplitCandidate,kinsokuCandidate,truncated};
}
function matchesAboveText(row,literal,contract){
 if(typeof literal!=='string')return false;
 if(literal===legacyAboveText(row)||literal===aboveText(row,contract?.bodyWidthPx,contract?.fontBasePx))return true;
 // Previously generated, tracked colored formulas remain valid for resume/deletion.
 if(row?.profileColor&&literal===legacyProfileFormulaColor(aboveText({...row,profileColor:undefined},contract?.bodyWidthPx,contract?.fontBasePx),row.profileColor))return true;
 // Retain compatibility with already tracked v3 plain-text introductions.
 if(contract?.version===3)return literal==='◇ '+String(row?.presentation?.text||'').replace(/\s+/g,' ').trim();
 return contract?.version===2&&literal.startsWith('$$')&&literal.includes('\\text{');
}
function presentationContext(view){
 const element=view?.dom;let bodyWidthPx=288,fontBasePx=20,measured=false;
 try{
  if(element?.getBoundingClientRect){
   const style=element.ownerDocument?.defaultView?.getComputedStyle?.(element)||page.getComputedStyle?.(element),rect=element.getBoundingClientRect();
   const inset=['paddingLeft','paddingRight','borderLeftWidth','borderRightWidth'].reduce((sum,key)=>sum+(Number.parseFloat(style?.[key])||0),0),width=rect.width-inset;
   if(width>0){bodyWidthPx=width;measured=true}
   const font=Number.parseFloat(style?.fontSize);if(font>0)fontBasePx=font;
  }
  const viewport=Number(page.visualViewport?.width||page.innerWidth||0);if(viewport>64)bodyWidthPx=Math.min(bodyWidthPx,viewport-32);
 }catch{}
 return{bodyWidthPx,fontBasePx,measured};
}
function mount(panel){
 if(!panel||panel.querySelector('[data-presentation-size]'))return;
 const saved=readOptions(),row=document.createElement('div');row.className='amount presentation';row.style.gridTemplateColumns='1fr 1fr';
 row.innerHTML='<select data-presentation-size aria-label="サムネイルの大きさ"><option value="thin">標準（薄型）</option></select><select data-presentation-content aria-label="紹介内容"><option value="name">選択なし（名前のみ）</option><option value="profile">プロフィール</option><option value="opening">読み始め</option><option value="summary">要約</option></select>';
 row.querySelector('[data-presentation-size]').value='thin';row.querySelector('[data-presentation-content]').value=saved.content;
 const amount=panel.querySelector('.amount');if(amount)amount.before(row);else panel.querySelector('.body')?.append(row);
 const hint=document.createElement('div');hint.className='hint';hint.dataset.presentationHint='';row.after(hint);
 const update=()=>{const selected=options({size:row.querySelector('[data-presentation-size]').value,content:row.querySelector('[data-presentation-content]').value});try{localStorage.setItem(PREF,JSON.stringify(selected))}catch{}hint.textContent=selected.content==='name'?'名前は画像のキャプションに表示':selected.size==='thin'?'紹介文は画像の上':'紹介文は画像の中';};
 row.addEventListener('change',update);update();
}
page.__MUMEI_PROFILE_CARD_CONTENT__={readOptions,options,compose,aboveText,aboveLayout,legacyAboveText,matchesAboveText,layoutContract,presentationContext,mount,clean,excerpt,freeBody,profileColorOrder};
})();

/* Gallery manifest and first-publication checks. No network or editor access on load. */
(function(root){
'use strict';
const VERSION='2.6.3';
const error=(code,message)=>Object.assign(new Error(message),{code});
const idOf=value=>String(value||'').trim().toLowerCase();
function csvRecords(text){
 const rows=[];let row=[],field='',quoted=false;
 const input=String(text??'').replace(/^\uFEFF/,'');
 for(let i=0;i<input.length;i++){
  const ch=input[i];
  if(quoted){if(ch==='"'&&input[i+1]==='"'){field+='"';i++}else if(ch==='"')quoted=false;else field+=ch;continue}
  if(ch==='"'){if(field)throw error('INVALID_MANIFEST','CSVの引用符を確認できません');quoted=true}
  else if(ch===','){row.push(field);field=''}
  else if(ch==='\n'||ch==='\r'){if(ch==='\r'&&input[i+1]==='\n')i++;row.push(field);if(row.some(x=>x.trim()))rows.push(row);row=[];field=''}
  else field+=ch;
 }
 if(quoted)throw error('INVALID_MANIFEST','CSVの引用符が閉じられていません');
 row.push(field);if(row.some(x=>x.trim()))rows.push(row);
 return rows
}
function parseCreatorsCsv(text){
 const rows=csvRecords(text);if(rows.length<2)throw error('INVALID_MANIFEST','参加者CSVが空です');
 const headers=rows.shift().map(x=>x.trim().toLowerCase());
 const column=names=>headers.findIndex(x=>names.includes(x));
 const nameColumn=column(['name','creator','creator_name','nickname','クリエイター名','名前']);
 const noteColumn=column(['note','note_url','noteurl','profile_url','profileurl','url','noteリンク','noteurlname']);
 const idColumn=column(['note_id','noteid','urlname','note_username']);
 const manifestColumn=column(['id','creator_id','number','no']);
 if(nameColumn<0||(noteColumn<0&&idColumn<0))throw error('INVALID_MANIFEST','参加者CSVの名前・note URL列を確認できません');
 return rows.map((values,index)=>{
  if(values.length!==headers.length)throw error('INVALID_MANIFEST',(index+2)+'行目の列数が一致しません');
  const raw=String(values[noteColumn]||'').trim(),explicit=idColumn>=0?String(values[idColumn]||'').trim():'';
  let urlname=explicit;
  if(raw){let url;try{url=new URL(raw)}catch{throw error('INVALID_MANIFEST',(index+2)+'行目のnote URLが不正です')}
   if(url.protocol!=='https:'||url.hostname!=='note.com'||url.username||url.password)throw error('INVALID_MANIFEST',(index+2)+'行目がnoteのURLではありません');
   const match=url.pathname.match(/^\/([A-Za-z0-9_\-]+)(?:\/|$)/);if(!match)throw error('INVALID_MANIFEST',(index+2)+'行目のnote IDが不正です');
   if(explicit&&idOf(explicit)!==idOf(match[1]))throw error('INVALID_MANIFEST',(index+2)+'行目のnote IDとURLが一致しません');urlname=match[1]
  }
  const creator=String(values[nameColumn]||'').trim();
  if(!creator||!/^[A-Za-z0-9_\-]+$/.test(urlname))throw error('INVALID_MANIFEST',(index+2)+'行目の名前・note IDが空または不正です');
  return{urlname,creator,likerKey:'gallery:'+idOf(urlname),actorUrl:'https://note.com/'+urlname,galleryId:manifestColumn>=0?String(values[manifestColumn]||'').trim():String(index+1)}
 })
}
function validateParticipants(creators,expected=126){
 if(!Array.isArray(creators)||creators.length!==expected)throw error('MANIFEST_COUNT','参加者数が'+expected+'人と一致しません');
 const seen=new Set();
 for(const creator of creators){const id=idOf(creator?.urlname);if(!/^[a-z0-9_\-]+$/.test(id)||!String(creator?.creator||'').trim())throw error('INVALID_MANIFEST','参加者の名前・note IDを確認できません');if(seen.has(id))throw error('DUPLICATE_CREATOR','参加者のnote IDが重複しています：'+id);seen.add(id)}
 return creators
}
function rawArticle(raw,creator){
 const note=raw?.note&&typeof raw.note==='object'?raw.note:raw;
 if(!note||typeof note!=='object')throw error('INVALID_ARTICLE','記事データが不正です');
 const key=String(note.key||'').trim();if(!/^n[a-f0-9]{12}$/i.test(key))throw error('INVALID_ARTICLE','記事IDを確認できません');
 const publication=String(note.publishAt||note.publish_at||note.published_at||'').trim(),time=Date.parse(publication);
 if(!publication||!Number.isFinite(time)||time>Date.now()+5000)throw error('INVALID_PUBLICATION','公開日時を確認できません：'+key);
 if(note.isPublished===false||note.is_published===false||note.isPublic===false||note.is_public===false||['draft','scheduled','private'].includes(String(note.status||'').toLowerCase()))throw error('UNPUBLISHED_ARTICLE','公開済みの記事ではありません：'+key);
 const expected=idOf(creator.urlname),user=note.user||note.author||{},author=String(user.urlname||user.urlName||note.urlname||'').trim();
 let urlAuthor='',urlKey='';const rawUrl=String(note.noteUrl||note.url||'').trim();
 if(rawUrl){let url;try{url=new URL(rawUrl)}catch{throw error('INVALID_ARTICLE','記事URLを確認できません：'+key)}
  const match=url.pathname.match(/^\/([A-Za-z0-9_\-]+)\/n\/(n[a-f0-9]{12})\/?$/i);
  if(url.protocol!=='https:'||url.hostname!=='note.com'||!match)throw error('INVALID_ARTICLE','記事URLがnote記事ではありません：'+key);urlAuthor=match[1];urlKey=match[2];
  if(urlKey.toLowerCase()!==key.toLowerCase())throw error('INVALID_ARTICLE','記事IDとURLが一致しません：'+key)
 }
 if((author&&idOf(author)!==expected)||(urlAuthor&&idOf(urlAuthor)!==expected)||(!author&&!urlAuthor))throw error('WRONG_AUTHOR','記事の投稿者が参加者と一致しません：'+key);
 return{raw,note,key,time,publication}
}
/** Returns a normal article row plus firstArticleProof; rejects instead of replacing/skipping. */
async function chooseOldestArticle(creator,options={}){
 const {requestJSON,articleFromRaw,stopRequested,onProgress}=options;
 if(typeof requestJSON!=='function'||typeof articleFromRaw!=='function')throw error('INVALID_OPTIONS','記事取得関数がありません');
 const creatorId=String(creator?.urlname||'').trim();if(!/^[A-Za-z0-9_\-]+$/.test(creatorId))throw error('INVALID_CREATOR','クリエイターIDを確認できません');
 const pages=new Map(),seenKeys=new Map();let knownTotal=null,requests=0;
 const stop=()=>{if(stopRequested?.())throw error('STOPPED','読み込みを停止しました')};
 async function fetchPage(pageNo,refresh=false){
  stop();if(!Number.isSafeInteger(pageNo)||pageNo<1)throw error('INVALID_PAGINATION','記事ページ番号が不正です');
  if(!refresh&&pages.has(pageNo))return pages.get(pageNo);
  if(++requests>72)throw error('PAGINATION_LIMIT','最初の記事を確認するためのページ探索が完了しません');
  const payload=await requestJSON('https://note.com/api/v2/creators/'+encodeURIComponent(creatorId)+'/contents?kind=note&page='+pageNo+'&disabled_pinned=true&with_notes=false',{refresh,cache:'no-store'});stop();
  const data=payload?.data;if(!data||typeof data!=='object'||!Array.isArray(data.contents))throw error('INVALID_PAGINATION','記事一覧の形式を確認できません');
  const rawTotal=data.totalCount??data.total_count,total=rawTotal===undefined||rawTotal===null?null:Number(rawTotal);
  if(total!==null&&(!Number.isSafeInteger(total)||total<0))throw error('INVALID_PAGINATION','記事総数が不正です');
  const flag=data.isLastPage??data.is_last_page;
  if(flag!==undefined&&typeof flag!=='boolean')throw error('INVALID_PAGINATION','最終ページ情報が不正です');
  // The live contents API reports totalCount:0 beyond the last real page.
  // Only this explicit empty terminal sentinel is exempt from snapshot totals.
  const emptyTerminalSentinel=pageNo>1&&data.contents.length===0&&flag===true&&total===0;
  if(total!==null&&!emptyTerminalSentinel){if(knownTotal!==null&&knownTotal!==total)throw error('STALE_PAGINATION','取得中に記事総数が変わりました。再読み込みしてください');knownTotal=total}
  const articles=data.contents.map(raw=>rawArticle(raw,creator)),keys=new Set();
  for(let i=0;i<articles.length;i++){const article=articles[i];if(keys.has(article.key))throw error('DUPLICATE_ARTICLE','同一ページの記事が重複しています');keys.add(article.key);if(i&&articles[i-1].time<article.time)throw error('UNSORTED_ARTICLES','固定記事を含む一覧の公開順を確認できません');const previous=seenKeys.get(article.key);if(previous!==undefined&&previous!==pageNo)throw error('DUPLICATE_PAGE','ページ送りで同じ記事が繰り返されました')}
  if(!articles.length&&flag===false)throw error('INVALID_PAGINATION','空の記事ページが最終ページではありません');
  const result={pageNo,articles,last:flag,total,fingerprint:articles.map(x=>x.key+':'+x.publication).join('|')};
  const previous=pages.get(pageNo);
  if(previous&&(previous.fingerprint!==result.fingerprint||previous.last!==result.last||previous.total!==result.total))throw error('STALE_PAGINATION','取得中に記事一覧が変わりました。再読み込みしてください');
  for(const [otherPage,other]of pages){if(otherPage===pageNo||!articles.length||!other.articles.length)continue;const earlier=otherPage<pageNo?other:result,later=otherPage<pageNo?result:other;if(earlier.articles.at(-1).time<later.articles[0].time)throw error('UNSORTED_ARTICLES','ページ間の公開順が一致しません')}
  articles.forEach(article=>seenKeys.set(article.key,pageNo));pages.set(pageNo,result);onProgress?.({creator:creatorId,page:pageNo,requests,total:knownTotal});return result
 }
 const first=await fetchPage(1);
 if(!first.articles.length){if(first.last===true&&knownTotal===0)throw error('NO_PUBLIC_ARTICLE','公開記事がありません：'+creatorId);throw error('INVALID_PAGINATION','最初の記事一覧が空で公開記事を確認できません：'+creatorId)}
 if(knownTotal!==null&&knownTotal<first.articles.length)throw error('STALE_PAGINATION','記事総数と一覧件数が一致しません');
 const perPage=first.articles.length;
 let low=1,high=null,terminal=null;
 if(first.last===true)terminal=first;
 else{
  let probe=knownTotal===null?2:Math.max(2,Math.ceil(knownTotal/perPage));
  for(;;){const page=await fetchPage(probe);if(!page.articles.length){high=probe;break}if(page.last===true){terminal=page;break}low=probe;probe*=2;if(!Number.isSafeInteger(probe))throw error('PAGINATION_LIMIT','記事一覧の終端を確認できません')}
  while(!terminal&&high-low>1){const page=await fetchPage(Math.floor((low+high)/2));if(!page.articles.length)high=page.pageNo;else if(page.last===true)terminal=page;else low=page.pageNo}
  if(!terminal)terminal=await fetchPage(low)
 }
 const next=await fetchPage(terminal.pageNo+1);
 if(next.articles.length)throw error('STALE_PAGINATION','最終ページの次にも記事があり、最初の記事を確定できません');
 if(terminal.last===false)throw error('INVALID_PAGINATION','最終ページの情報が一覧と一致しません');
 if(terminal.last!==true&&next.last!==true&&knownTotal===null)throw error('INVALID_PAGINATION','記事一覧の終端を確認できません');
 if(terminal.pageNo>1){const previous=await fetchPage(terminal.pageNo-1);if(!previous.articles.length||previous.last===true||previous.articles.length!==perPage)throw error('INVALID_PAGINATION','最終ページ直前の記事一覧が一致しません')}
 if(knownTotal!==null){const expected=(terminal.pageNo-1)*perPage+terminal.articles.length;if(expected!==knownTotal)throw error('STALE_PAGINATION','記事総数と最終ページが一致しません')}
 await fetchPage(1,true);
 const oldest=terminal.articles.reduce((best,item)=>item.time<best.time?item:best),row=articleFromRaw(oldest.raw,creator);
 if(!row||idOf(row.urlname)!==idOf(creatorId)||String(row.key||'').toLowerCase()!==oldest.key.toLowerCase())throw error('INVALID_ARTICLE','最初の記事への変換結果が一致しません');
 const canonicalUrl='https://note.com/'+creatorId+'/n/'+oldest.key;
 if(row.url){let url;try{url=new URL(row.url)}catch{throw error('INVALID_ARTICLE','最初の記事のリンクが不正です')}
  if(url.origin!=='https://note.com'||url.pathname.toLowerCase()!==new URL(canonicalUrl).pathname.toLowerCase())throw error('INVALID_ARTICLE','最初の記事のリンクが投稿者・記事IDと一致しません')}
 const evidence={version:VERSION,creator:creatorId,key:oldest.key,publishAt:oldest.publication,terminalPage:terminal.pageNo,totalCount:knownTotal,firstPageFingerprint:first.fingerprint,firstPageSize:first.articles.length,pagesChecked:[...pages.keys()].sort((a,b)=>a-b),requests,verifiedAt:new Date().toISOString()};
 // Never use a creation timestamp supplied by a permissive legacy converter.
 return{...row,url:canonicalUrl,publishAt:oldest.publication,articleSelection:'oldest-confirmed',oldestVerified:true,oldestEvidence:evidence,firstArticleProof:evidence}
}
root.__MUMEI_PROFILE_CARD_GALLERY__={version:VERSION,parseCreatorsCsv,validateParticipants,chooseOldestArticle};
})(typeof owner!=='undefined'?owner:typeof page!=='undefined'?page:typeof unsafeWindow!=='undefined'?unsafeWindow:typeof window!=='undefined'?window:globalThis);

// BEGIN INCLUDED EDITOR CORE
(function(){
'use strict';
const page=typeof unsafeWindow!=='undefined'?unsafeWindow:window;
if(location.hostname!=='editor.note.com')return;
const VERSION='2.9.115';
if(page.__MUMEI_PROFILE_CARD_CORE_VERSION__===VERSION)return;
page.__MUMEI_PROFILE_CARD_CORE_VERSION__=VERSION;
page.__MUMEI_PROFILE_CARD_PASTER_V1__=true;
const PANEL='mumei-profile-card-paster-v1';
const STATUS='mumei-profile-card-paster-status-v1';
const contentApi=page.__MUMEI_PROFILE_CARD_CONTENT__;

function summaryIdentity(value){
 try{const url=new URL(String(value||''));if(url.protocol!=='https:'||!['note.com','www.note.com'].includes(url.hostname))return{};const match=url.pathname.match(/^\/([a-z0-9_-]+)\/n\/(n[a-f0-9]{12})\/?$/i);return match?{account:match[1].toLowerCase(),key:match[2].toLowerCase()}:{}}catch{return{}}
}
function summaryMismatch(row,note){
 const user=note?.user||note?.author||{},account=String(user.urlname||user.urlName||'').toLowerCase(),key=String(note?.key||'').toLowerCase(),expected=String(row.urlname||'').toLowerCase();
 const urls=[summaryIdentity(row.url),summaryIdentity(note?.note_url||note?.noteUrl||note?.url)];
 return Boolean(account&&account!==expected||key&&key!==String(row.key).toLowerCase()||urls.some(id=>id.account&&id.account!==expected||id.key&&id.key!==String(row.key).toLowerCase()));
}
function summaryHasBody(row,note){return contentApi?.compose?.(row,note,{},row.presentation||contentOptions)?.status==='available'}
function summaryRequested(row){return ['summary','opening'].includes((row.presentation||contentOptions)?.content)}
function summaryNeedsRefresh(row){return ['summary','opening'].includes(row.presentation?.content)&&(row.presentation.status!=='available'||String(row.presentation.text||'').includes('無料公開本文を取得できません'))}
function summaryInScope(row,note){
 const scope=row.sourceScope;if(!scope)return true;
 if(scope.kind==='mag')return Array.isArray(note.belonging_magazine_keys)&&note.belonging_magazine_keys.includes(scope.magazineKey);
 if(scope.kind!=='tag')return false;
 const names=[];for(const field of ['hashtags','tags','hashtag_names','tag_names','note_hashtags','hashtag_notes'])for(const entry of Array.isArray(note[field])?note[field]:[]){const name=typeof entry==='string'?entry:entry?.name??entry?.hashtag?.name??entry?.tag?.name;if(typeof name==='string')names.push(name.trim().replace(/^[#＃]+/,'').normalize('NFC'))}
 return names.includes(String(scope.tag||'').normalize('NFC'));
}
function summaryImage(note){return mediaUrl(note?.eyecatch_url||note?.image_url||note?.imageUrl||note?.thumbnail_url||note?.thumbnailUrl||note?.eyecatch||note?.eyecatch_image||note?.eyecatchImage||note?.image||note?.thumbnail||'')}

// A history selection is an article identity, not a preference for a summary.
function historyChoiceValid(value){return ['oldest','fixed','latest','pinned'].includes(value)}
function historyRunLocked(run){return Boolean(run&&!run.gallery126&&(run.likesHistoryFix230||run.likesHistory))}
function historySelectionLocked(row,run=null){return Boolean(row&&!row.finalMarker&&(historyRunLocked(run)||row.likesHistory===true||historyChoiceValid(row.historyArticleChoice)||row.historySelectionProof))}
function historySelectionError(row,message,code='ARTICLE_SELECTION_UNVERIFIED'){
 return Object.assign(new Error((row?.creator||row?.urlname||'対象')+'｜'+message+'｜'+(row?.url||'')+'｜記事・本文・途中記録は保持しました'),{code});
}
function historyIdentity(row){return{account:String(row?.urlname||'').toLowerCase(),key:String(row?.key||'').toLowerCase(),url:summaryIdentity(row?.url)}}
function historyRowIdentityValid(row){const id=historyIdentity(row);return Boolean(/^[a-z0-9_-]+$/.test(id.account)&&/^n[a-f0-9]{12}$/.test(id.key)&&id.url.account===id.account&&id.url.key===id.key)}
function historyDetailMatches(row,note){
 const id=historyIdentity(row),user=note?.user||note?.author||{};
 if(!historyRowIdentityValid(row)||String(user.urlname||user.urlName||'').toLowerCase()!==id.account||String(note?.key||'').toLowerCase()!==id.key||summaryMismatch(row,note))return false;
 for(const raw of [note.note_url,note.noteUrl,note.url])if(raw){const actual=summaryIdentity(raw);if(actual.account!==id.account||actual.key!==id.key)return false}
 return note.is_draft!==true&&note.isDraft!==true&&note.is_published!==false&&note.isPublished!==false&&note.is_public!==false&&note.isPublic!==false&&!['draft','scheduled','private'].includes(String(note.status||'').toLowerCase());
}
function historyPresentationMatches(row,presentation){
 const id=historyIdentity(row),source=presentation?.source||{},url=summaryIdentity(source.url);
 return presentation?.status==='available'&&Boolean(String(presentation.text||'').trim())&&String(source.account||'').toLowerCase()===id.account&&String(source.key||'').toLowerCase()===id.key&&url.account===id.account&&url.key===id.key;
}
function historySummaryNeedsRefresh(row){return ['summary','opening'].includes(row?.presentation?.content)&&(summaryNeedsRefresh(row)||!historyPresentationMatches(row,row.presentation))}
function historyOldestProofMatches(row){
 const proof=row?.firstArticleProof||row?.oldestEvidence,id=historyIdentity(row);
 return Boolean(row?.oldestVerified===true&&row.articleSelection==='oldest-confirmed'&&proof&&String(proof.creator||'').toLowerCase()===id.account&&String(proof.key||'').toLowerCase()===id.key&&proof.publishAt===row.publishAt&&Number.isSafeInteger(proof.terminalPage)&&proof.terminalPage>=1&&Array.isArray(proof.pagesChecked)&&proof.pagesChecked.includes(proof.terminalPage)&&Number.isFinite(Date.parse(proof.verifiedAt||'')));
}
function historySavedChoice(run){
 if(!run)return '';
 const signatureChoice=String(run.signature||'').match(/\|eligible-v251\|(oldest|fixed|latest|pinned)$/)?.[1];
 const choices=[run.choice,run.articleLikes?.choice,signatureChoice,...(Array.isArray(run.rows)?run.rows.filter(row=>!row.finalMarker).map(row=>row.historyArticleChoice):[])].filter(value=>value!=null&&value!=='');
 if(choices.some(value=>!historyChoiceValid(value))||new Set(choices).size>1)throw historySelectionError(null,'保存済みの記事選択条件が矛盾しています');
 return choices[0]||'';
}
function historyAssertSelection(row,run=null,phase='images'){
 if(!historySelectionLocked(row,run))return;
 const choice=historyChoiceValid(row.historyArticleChoice)?row.historyArticleChoice:'',saved=historyRunLocked(run)?historySavedChoice(run):'';
 if(!choice||saved&&saved!==choice||!historyRowIdentityValid(row)||row.summaryFallback)throw historySelectionError(row,'選択した記事の照合が必要です');
 const id=historyIdentity(row),proof=row.historySelectionProof;
 const resolved=proof?.resolved;
 const validResolution=choice==='fixed'?['pinned','latest'].includes(resolved):choice===resolved;
 const validProof=proof?.version===1&&proof.choice===choice&&validResolution&&proof.account===id.account&&proof.key===id.key&&proof.url===row.url&&proof.publishAt===row.publishAt&&Number.isFinite(Date.parse(proof.checkedAt||''))&&(choice!=='oldest'||historyOldestProofMatches(row))&&(resolved!=='pinned'||proof.pinState==='pinned')&&(choice!=='fixed'||resolved!=='latest'||proof.pinState==='no-pinned-returned');
 // Older oldest runs already have independently recorded first-article proof.
 // Other legacy modes cannot be reconstructed from a summary or a current feed.
 if(!validProof&&!(choice==='oldest'&&!proof&&historyOldestProofMatches(row)))throw historySelectionError(row,'選択時の証拠が不足しています。既存分は変更せず確認が必要です');
 if(phase==='images'&&['summary','opening'].includes(row.presentation?.content)&&(!historyPresentationMatches(row,row.presentation)||summaryNeedsRefresh(row)))throw historySelectionError(row,'指定記事の無料公開本文が未確認です。同じ記事で再開できます','SUMMARY_UNAVAILABLE');
}
async function historyRefreshLockedRows(rows,completed,run){
 let changed=false;const out=[];
 const completedUrls=new Set((run?.items||[]).map(item=>norm(item.url)));
 for(let index=0;index<rows.length;index++){
  if(stopRequested)throw new Error('停止しました');
  const original=rows[index],owned=run?.presentationTexts?.[norm(original.url)]||run?.presentationTexts?.[original.url]||run?.galleryProfileTexts?.[norm(original.url)]||run?.galleryProfileTexts?.[original.url];
  if(index<completed||completedUrls.has(norm(original.url))||owned||!historySelectionLocked(original,run)||!historySummaryNeedsRefresh(original)){out.push(original);continue}
  try{historyAssertSelection(original,run,'refresh')}catch{out.push(original);continue}
  if(typeof qualityRecordedReasons==='function'&&qualityRecordedReasons(original).length){out.push(original);continue}
  let note;try{const response=await xhrJSON('https://note.com/api/v3/notes/'+encodeURIComponent(original.key));note=response?.data||response||{}}catch(error){if(stopRequested)throw error;out.push(original);continue}
  if(stopRequested)throw new Error('停止しました');
  if(!historyDetailMatches(original,note)||summaryMismatch(original,note)){out.push(original);continue}
  const presentation=contentApi?.compose?.(original,note,{},original.presentation);
  if(!historyPresentationMatches(original,presentation)){out.push(original);continue}
  const value={...original,presentation,historyDetailStatus:'confirmed'};
  out.push(typeof qualityCall==='function'?qualityCall('acquired',[value,{target:original.urlname,note,selected:original}],value):value);changed=true;
 }
 return changed?out:rows;
}
async function summarySelectArticle(row,note,firstPage=null){
 if(historySelectionLocked(row))return{row,note};
 if(!summaryRequested(row)||summaryHasBody(row,note)||row.finalMarker||norm(row.url)===norm(FINAL_URL))return{row,note};
 // A known contradiction still belongs to the existing identity gate. A
 // missing summary must not hide an account, article or tag mismatch.
 if(summaryMismatch(row,note)||typeof qualityRecordedReasons==='function'&&qualityRecordedReasons(row).length)return{row,note};
 if(row.specialFirstNote||row.sourceArticleExact)return null;
 const account=String(row.urlname||'').toLowerCase(),seen=new Set([String(row.key).toLowerCase()]);let checked=0;
 if(!/^[a-z0-9_-]+$/.test(account))return null;
 for(let pageNo=1;pageNo<=3&&checked<12;pageNo++){
  if(stopRequested)throw new Error('停止しました');
  let payload;
  try{payload=pageNo===1&&firstPage?firstPage:await xhrJSON('https://note.com/api/v2/creators/'+encodeURIComponent(account)+'/contents?kind=note&page='+pageNo+'&disabled_pinned=true&with_notes=false')}
  catch(error){if(stopRequested)throw error;break}
  const list=contentList(payload);if(!list.length)break;
  for(const raw of list){
   if(stopRequested)throw new Error('停止しました');
   const candidate=articleFromRaw(raw,{urlname:account,creator:row.creator,actorUrl:row.actorUrl,actorImageUrl:row.actorImageUrl,likerKey:row.likerKey});
   if(!candidate||seen.has(candidate.key)||checked>=12)continue;seen.add(candidate.key);checked++;
   const selected={...row,...candidate,sourceScope:row.sourceScope?{...row.sourceScope,articleKey:candidate.key}:undefined};
   const listed=raw?.note||raw;
   if(summaryMismatch(selected,listed))continue;
   let detail;try{const response=await xhrJSON('https://note.com/api/v3/notes/'+encodeURIComponent(candidate.key));detail=response?.data||response||{}}catch(error){if(stopRequested)throw error;continue}
   const user=detail.user||detail.author||{},actualAccount=String(user.urlname||user.urlName||'').toLowerCase();
   if(actualAccount!==account||String(detail.key||'').toLowerCase()!==candidate.key.toLowerCase()||summaryMismatch(selected,detail)||detail.is_draft===true||detail.is_published===false||!summaryInScope(row,detail)||!summaryHasBody(selected,detail)||page.__MUMEI_PROFILE_CARD_SAFETY__?.(selected,detail)?.ok!==true)continue;
   if(row.workmom&&typeof workmomArticleAudit==='function'&&!(await workmomArticleAudit(selected)).ok)continue;
   if(row.parenting&&typeof parentingArticleAudit==='function'&&!(await parentingArticleAudit(selected)).ok)continue;
   setStatus((row.creator||account)+'さん｜要約を取得できる別の記事に切り替え');
   return{row:{...selected,summaryFallback:{fromKey:row.key,fromUrl:row.url,reason:'summary-unavailable'}},note:detail};
  }
  const data=payload?.data||{};if(data.isLastPage===true||data.is_last_page===true)break;
 }
 setStatus((row.creator||account)+'さん｜要約に使える記事がないため次へ');return null;
}
async function summaryRefreshRows(rows,completed=0){
 if(rows.some(row=>row.preparedSha256)){
  if(rows.some((row,index)=>index>=completed&&(!row.preparedSha256||summaryNeedsRefresh(row))))throw new Error('ZIPの要約が未確認です。元のZIPを確認してください。記事の自動差し替えは行いません');
  return rows;
 }
 const historyRun=readRun();
 if(historyRunLocked(historyRun)||rows.some(row=>historySelectionLocked(row)))return historyRefreshLockedRows(rows,completed,historyRun);
 if(!rows.some((row,index)=>index>=completed&&summaryNeedsRefresh(row)))return rows;
 const refreshed=[];
 for(let index=0;index<rows.length;index++){
  if(stopRequested)throw new Error('停止しました');
  const original=rows[index];
  if(index<completed||!summaryNeedsRefresh(original)){refreshed.push(original);continue}
  let note={};try{const response=await xhrJSON('https://note.com/api/v3/notes/'+encodeURIComponent(original.key));note=response?.data||response||{}}catch(error){if(stopRequested)throw error}
  const selected=await summarySelectArticle(original,note);if(!selected)continue;
  const row=selected.row;note=selected.note;
  let presentation=contentApi.compose(row,note,{},original.presentation);
  if(presentation.status!=='available'&&(row.finalMarker||norm(row.url)===norm(FINAL_URL)))presentation={...presentation,content:'name',text:'',status:'available',source:{kind:'name'}};
  const value={...row,presentation,thumbUrl:summaryImage(note)||row.thumbUrl||'',title:String(note.name||note.title||row.title||'無題の記事')};
  refreshed.push(typeof qualityCall==='function'?qualityCall('acquired',[value,{target:row.urlname,note,selected:row}],value):value);
 }
 return refreshed.map((row,index)=>({...row,index:index+1}));
}

async function summaryRebuildTail(view,run,rows,first){
 const tail=new Set(run.rows.slice(first).map(row=>norm(row.url))),baseline=generatedContentBaselinePositions(view,run);
 const images=resolveOwnedImageHits(view).filter(hit=>tail.has(norm(hit.node.attrs?.link))&&!baseline.has(hit.pos));
 const hits=[...images,...resolveOwnedDividerHits(view,images)];
 const blocks=[];view.state.doc.forEach((node,pos)=>blocks.push({node,pos}));
 const removedTexts=new Set();
 for(const image of images){
  const url=norm(image.node.attrs?.link),text=run.presentationTexts?.[url],at=blocks.findIndex(block=>block.pos===image.pos),above=blocks[at-1];
  if(text&&above?.node.type?.name==='paragraph'&&above.node.textContent===text&&!baseline.has(above.pos)){hits.push(above);removedTexts.add(text)}
 }
 const from=images.length?Math.min(...images.map(hit=>hit.pos)):view.state.doc.content.size,headings=new Set(run.sectionHeadings||[]),removedHeadings=new Set();
 for(const hit of blocks)if(hit.pos>=from&&!baseline.has(hit.pos)&&hit.node.type?.name==='heading'&&headings.has(hit.node.textContent)){hits.push(hit);removedHeadings.add(hit.node.textContent)}
 const cardChange=run.rows.findIndex((row,index)=>norm(row.url)!==norm(rows[index]?.url));
 const changedUrls=new Set(cardChange<0?[]:run.rows.slice(cardChange).map(row=>norm(row.url)));
 const removedCards=new Set();
 if(changedUrls.size&&run.pendingCard)throw new Error('通知カードの変換完了を確認してから再開してください');
 for(const hit of resolveOwnedCardHits(view)){
  const record=(run.cardKeys||[]).find(item=>String(item.key||'')===cardKey(hit));
  if(record&&changedUrls.has(norm(record.url))){hits.push(hit);removedCards.add(cardKey(hit))}
 }
 const before=view.state.doc,unique=[...new Map(hits.map(hit=>[hit.pos,hit])).values()].sort((a,b)=>b.pos-a.pos);
 let transaction=view.state.tr;
 for(const hit of unique){if(!before.nodeAt(hit.pos)?.eq(hit.node))throw new Error('要約画像の位置を確認できません');transaction=transaction.delete(hit.pos,hit.pos+hit.node.nodeSize)}
 const map=value=>value!=null&&value!==''&&Number.isFinite(Number(value))?transaction.mapping.map(Number(value)):value;
 const retained=value=>Object.fromEntries(Object.entries(value||{}).filter(([url])=>!tail.has(norm(url))));
 const positions=Object.fromEntries(Object.entries(retained(run.presentationPositions)).map(([url,pos])=>[url,map(pos)]));
 const updated={...run,version:VERSION,rows,items:(run.items||[]).filter(item=>!tail.has(norm(item.url))),cardKeys:(run.cardKeys||[]).filter(item=>!changedUrls.has(norm(item.url))),
  presentationTexts:retained(run.presentationTexts),presentationPositions:positions,presentationLayouts:retained(run.presentationLayouts),
  activityTexts:(run.activityTexts||[]).filter(text=>!removedTexts.has(text)),sectionHeadings:(run.sectionHeadings||[]).filter(text=>!removedHeadings.has(text)),
  dividerUrls:(run.dividerUrls||[]).filter(url=>!tail.has(norm(url))),
  coreDividerRecords:(run.coreDividerRecords||[]).filter(record=>!tail.has(norm(record.image?.url))),coreExternalDividerRecords:(run.coreExternalDividerRecords||[]).filter(record=>!tail.has(norm(record.image?.url))),
  imageAnchorPos:map(run.imageAnchorPos),cardAnchorPos:map(run.cardAnchorPos),stage:'images_building',paused:false,pauseStage:null,pendingCoreDivider:null,
  summaryRebuiltAt:Date.now(),updatedAt:Date.now(),...(run.likesHistoryFix230?{count:rows.length-1}:{})};
 delete updated.imagesCompletedAt;
 if(removedCards.size){delete updated.cardsCompletedAt;delete updated.draftSaveState}
 view.dispatch(transaction);
 writeRun(updated);await page.__MUMEI_PROFILE_CARD_RUN_STORE__?.flush?.();
 setStatus('要約を再取得しました｜エラー画像から続けて作り直します');
 return readRun();
}
page.__MUMEI_PROFILE_CARD_SUMMARY_REBUILD__=summaryRebuildTail;

async function summaryRepairCompleted(view,run){
 if(run?.preparedArchive)return run;
 if(historyRunLocked(run)||run?.rows?.some(row=>historySelectionLocked(row))){
  if(run?.rows?.some(row=>summaryNeedsRefresh(row)&&(run.items||[]).some(item=>norm(item.url)===norm(row.url))))setStatus("保存済みの要約は自動で作り直しません。完成分と記事URLを保持します");
  return run;
 }
 if(!run?.rows?.length||run.articleKey!==editorArticleKey()||run.gallery126)return run;
 const completed=new Set((run.items||[]).map(item=>norm(item.url)));
 const first=run.rows.findIndex(row=>completed.has(norm(row.url))&&summaryNeedsRefresh(row));
 if(first<0)return run;
 setStatus('保存済みの要約エラーを再取得中｜完成済みの画像も作り直します');
 const before=view.state.doc,signature=JSON.stringify({rows:run.rows,items:run.items,cardKeys:run.cardKeys});
 const rows=await summaryRefreshRows(run.rows,0);
 for(const row of rows){await qualityGate(row,null,'images');if(summaryNeedsRefresh(row))throw new Error('要約を取得できる記事の確認が必要です')}
 if(stopRequested)throw new Error('停止しました');
 const current=readRun();
 if(!current||current.createdAt!==run.createdAt||current.articleKey!==run.articleKey||signature!==JSON.stringify({rows:current.rows,items:current.items,cardKeys:current.cardKeys})||!view.state.doc.eq(before))throw new Error('再取得中に本文か作成記録が変更されました。再開で確認し直します');
 return page.__MUMEI_PROFILE_CARD_SUMMARY_REBUILD__(view,current,rows,first);
}
function summarySyncCardAnchor(view){
 const run=readRun();if(!run?.summaryRebuiltAt||!run.cardKeys?.length)return;
 const keys=new Set(run.cardKeys.map(record=>String(record.key||'')));
 const first=embedNodes(view).filter(hit=>keys.has(cardKey(hit))).sort((a,b)=>a.pos-b.pos)[0];
 if(first&&run.cardAnchorPos!==first.pos)writeRun({...run,cardAnchorPos:first.pos,updatedAt:Date.now()});
}

let contentOptions=contentApi?.readOptions?.()||{size:'thin',content:'name'};
function composePresentation(row,note,profile,requested=contentOptions){
 const value=contentApi?.compose?.(row,note,profile,requested);
 if(['summary','opening'].includes(value?.content)&&value.status!=='available'&&(row.finalMarker||norm(row.url)===norm(FINAL_URL)))return{...value,content:'name',text:'',status:'available',source:{kind:'name'}};
 return value;
}

const PREF='mumei_profile_card_paster_v1';
const POS='mumei_profile_card_paster_pos_v1';
const RUN_PREFIX='mumei_profile_card_paster_run_v15:';
const SPECIAL_LAST='mumei_profile_card_paster_special_last_v15';
const SPECIAL_EXCLUDED='mumei_profile_card_paster_special_excluded_v15';
const SPECIAL_RECOVERY_IMPORTED='mumei_profile_card_paster_special_recovery_v171';
const SPECIAL_RECOVERY_URLS=['https://note.com/ss_yr/n/n1b6e30eb9e41'];
const SPECIAL_SCAN_PREFIX='mumei_profile_special_scan_v181:';
const MIXED_TAG_SCAN_PREFIX='mumei_profile_mixed_tags_v2922:';
const SELECT_MAGAZINE_KEY='m95b78222e9b9';
// 2026-11-16: the 12 co-editors shown by note after expanding the full roster.
const SELECT_MAGAZINE_MEMBERS=[
 'real_hare9943','g_s_f','fresh_loris1944','lofty_clam8842','hiroxkura','n_kazumai55633',
 'mariya_1225','humble_racoon513','aiby_masuhiyo','lush_dog9575','alice_ai_blog','miyuki1192'
];
const SELECT_MAGAZINE_SCAN_PREFIX='mumei_profile_select_magazine_v1:';
const FIRST_TAGS=['はじめてのnote','始めのnote','始めてのnote','初めてのnote','自己紹介'];
const STRICT_FIRST_TAGS=new Set(['はじめてのnote','始めのnote','始めてのnote','初めてのnote']);
const SELF_INTRO_TAG='自己紹介';
const WORKMOM_TAG='ワーママ';
const PARENTING_TAG='育児日記';
const WORKMOM_CONTEXT={
 explicit:/(?:ワーママ|働くママ|働くお母さん|働く母|仕事と育児|育児と仕事|仕事と子育て|子育てと仕事)/i,
 parent:/(?:ママ|お母さん|母親|母として|育児|子育て|子ども|子供|保育園|保育所|学童|育休|産休|授乳|出産|妊娠)/i,
 work:/(?:仕事|働|勤務|職場|会社|復職|時短|フルタイム|パート|正社員|キャリア|在宅ワーク|テレワーク|共働き|残業|転職|副業|フリーランス)/i
};
const PARENTING_CONTEXT={
 explicit:/(?:育児日記|育児記録|子育て日記|子育て記録|育児|子育て)/i,
 family:/(?:子ども|子供|赤ちゃん|乳児|幼児|園児|息子|娘|きょうだい|兄弟|姉妹|保育園|幼稚園|学童|小学生|離乳食|夜泣き|おむつ|寝かしつけ|育休|産休|出産)/i
};
const SPECIAL_NG=[
  {label:'アダルト・ポルノ',re:/(?:ポルノ|アダルト(?:動画|作品|コンテンツ|サイト|系)|18禁|R[-ー]?18|成人向け|エロ(?:動画|漫画|小説|画像|写真)|AV女優|ヌード(?:写真|販売|画像)|自慰(?:動画|配信)|性行為(?:動画|画像|配信)|セックス(?:動画|配信|サービス)|風俗(?:店|営業|求人)|わいせつ|援助交際|官能(?:小説|作品))/i},
  {label:'ギャンブル',re:/(?:ギャンブル|賭博|オンラインカジノ|カジノ|パチンコ|パチスロ|スロット(?:攻略|実践)|競馬|競艇|競輪|ボートレース|オートレース|スポーツベッティング|ブックメーカー|宝くじ|ロト[67]|馬券|舟券|車券)/i},
  {label:'暴力・過激表現',re:/(?:残虐(?:描写|表現|動画|画像)|グロ(?:画像|動画|作品|注意|テスク)|猟奇(?:的|殺人)|殺害予告|殺人予告|リンチ(?:動画|推奨)|暴行(?:動画|推奨)|暴力(?:動画|推奨)|銃撃推奨|テロ賛美|虐殺(?:動画|画像)|自傷を勧め|自殺を勧め)/i},
  {label:'投資・投機',re:/(?:投資|NISA|iDeCo|株式(?:相場|売買|運用|投資)|株価|株主優待|投資信託|資産運用|FX(?:取引|投資|自動売買)?\b|外国為替証拠金|暗号資産|仮想通貨|ビットコイン|イーサリアム|レバレッジ(?:取引|投資)|証券口座|不動産投資)/i},
  {label:'詐欺・危険な勧誘',re:/(?:必ず儲かる|絶対稼げる|元本保証|高額報酬保証|詐欺商材|詐欺(?:の勧誘|で稼ぐ)|違法販売|闇バイト|マルチ商法(?:勧誘|募集)|ネットワークビジネス(?:勧誘|募集)|宗教勧誘)/i},
  {label:'薬物・差別などの一般NG',re:/(?:覚醒剤(?:販売|購入)|大麻(?:販売|購入)|違法薬物(?:販売|購入)|薬物販売|人身売買|ヘイト扇動|差別煽動|暴力団(?:募集|勧誘))/i}
];
// 投資系・アダルト・ギャンブル等は紹介しない。普通の副業・在宅ワーク・
// フリーランス・仕事紹介・収益化の体験談はNG表現がなければ除外しない。
const W=THUMBNAIL_WIDTH,H=STANDARD_THUMBNAIL_HEIGHT;
const FINAL_URL='https://note.com/fuku444/n/nb4f6934381e9';
const FINAL_KEY='nb4f6934381e9';
const SPEED_FACTOR=4.0;
const IMAGE_PASTE_GAP=0;
const CARD_GAP_FAST=120;
const CARD_GAP_SLOW=Math.round(10000/SPEED_FACTOR);
const CARD_BLOCK_PAUSE=0;
function excludedCreator(row){
 const ids=[String(row?.urlname||'').trim().toLowerCase()];
 for(const value of [row?.urlname,row?.actorUrl,row?.url])try{const url=new URL(String(value||''));if(url.protocol==='https:'&&(url.hostname==='note.com'||url.hostname==='www.note.com'))ids.push(decodeURIComponent(url.pathname.split('/')[1]||'').trim().toLowerCase())}catch{}
 return ids.includes('cinephileangel');
}
function excludePendingCreatorRows(rows,run={},existingUrls=[]){
 const retained=new Set([...existingUrls,...[...(run.items||[]),...(run.cardKeys||[])].map(record=>record.url)].map(norm));
 const selected=rows.filter(row=>!excludedCreator(row)||retained.has(norm(row.url)));
 return selected.length===rows.length?rows:selected.map((row,index)=>({...row,index:index+1}));
}
function assertCreatorAllowed(row){if(excludedCreator(row))throw Object.assign(new Error('指定されたクリエイターは新規作成の対象外です'),{code:'CREATOR_EXCLUDED'})}
let busy=false,stopRequested=false,viewCache=null,imageCommandCache=null,noteUrlCommandCache=null,selectionCache=null,dragging=false,longTimer=0,suppressClickUntil=0,wakeLock=null;const activeRequests=new Set();
let cardPauseRequested=false,cardRunActive=false,cardWaitWake=null;
let imagePauseRequested=false,imageRunActive=false;
const CARD_SESSION='card-'+Date.now()+'-'+Math.random().toString(36).slice(2);
const CONTEST_ROWS=/* AUTUMN_ARTICLE_METADATA */[
 {"index":1,"contestNumber":1,"creator":"ちびたぬき","officialLabel":"ちびたぬきさん","urlname":"prettyracoon_c","url":"https://note.com/prettyracoon_c/n/n4e3fe1953502","key":"n4e3fe1953502","title":"魔王ちびたぬき、まさかの開眼！——AIと格闘した「スキ動画」制作奮闘記【秋の陣】","thumbUrl":"https://assets.st-note.com/production/uploads/images/328855924/rectangle_large_type_2_dbe5638de683da9944978f47cf883dae.jpg"},
 {"index":2,"contestNumber":2,"creator":"FCS","officialLabel":"FCSさん","urlname":"fcs_factory","url":"https://note.com/fcs_factory/n/n9ab424c35867","key":"n9ab424c35867","title":"FIELD LOG - 2026/11/01 第3回スキ動画コンテスト「秋の陣」","thumbUrl":"https://assets.st-note.com/production/uploads/images/330878863/rectangle_large_type_2_3d7325a2d3e24f3a2f103e30385572dd.jpg"},
 {"index":3,"contestNumber":3,"creator":"シトラス","officialLabel":"シトラスさん","urlname":"citrus_tanode","url":"https://note.com/citrus_tanode/n/nd57e40d5fedd","key":"nd57e40d5fedd","title":"スキ動画で、可愛い3Dアニメ風の動画を制作","thumbUrl":"https://assets.st-note.com/production/uploads/images/329286161/rectangle_large_type_2_c672cc76310e89332326a034661247bf.png"},
 {"index":4,"contestNumber":4,"creator":"無意味カルマ","officialLabel":"無意味カルマさん","urlname":"muimi_karma","url":"https://note.com/muimi_karma/n/n85c7d8cda397","key":"n85c7d8cda397","title":"第3回スキ動画コンテスト「秋の陣」に参加してみました！ 初めてのGIF動画制作","thumbUrl":"https://assets.st-note.com/production/uploads/images/330964879/rectangle_large_type_2_45a82d6a9c7db07a8a6a3374e7699e60.png"},
 {"index":5,"contestNumber":5,"creator":"望月だんご","officialLabel":"望月だんごさん","urlname":"mochizuki_dango","url":"https://note.com/mochizuki_dango/n/n63fd2871f7ab","key":"n63fd2871f7ab","title":"読書感想文で怒られた子が、noteで「読まれた」話","thumbUrl":"https://assets.st-note.com/production/uploads/images/331481809/rectangle_large_type_2_0d192dafa38cce9fdbb3234b2c88fbb6.png"},
 {"index":6,"contestNumber":6,"creator":"シナノヴェージュ","officialLabel":"シナノヴェージュさん","urlname":"shinano_vege","url":"https://note.com/shinano_vege/n/nb3f450df6d68","key":"nb3f450df6d68","title":"【応募作品】雪山を滑り抜ける！疾走感あふれる「スキ」動画","thumbUrl":"https://assets.st-note.com/production/uploads/images/331497996/picture_pc_64621a685c82045cfa062f1171e17ce7.gif","articleUnavailable":true,"thumbSource":"officialGalleryOriginal","galleryMediaUrl":"https://suki-video-contest-2026.pages.dev/gallery-media/nb3f450df6d68.webp"},
 {"index":7,"contestNumber":7,"creator":"masaya","officialLabel":"masayaさん","urlname":"10colorful","url":"https://note.com/10colorful/n/na09d9c80b13f","key":"na09d9c80b13f","title":"第3回スキ動画コンテスト❤️秋の陣✨｜ナオユキさん企画｜AI動画｜読んでくれてありがとう","thumbUrl":"https://assets.st-note.com/production/uploads/images/330501193/rectangle_large_type_2_1f285cf2932e2d8c16860dcb59357f14.png"},
 {"index":8,"contestNumber":8,"creator":"ポラフ","officialLabel":"ポラフさん","urlname":"gay_impala1620","url":"https://note.com/gay_impala1620/n/n14077a18dd5c","key":"n14077a18dd5c","title":"AI初心者がPollo AIでスキ動画に挑戦！ポラフの「ありがとう」ができるまで","thumbUrl":"https://assets.st-note.com/production/uploads/images/331428411/rectangle_large_type_2_1ad7f991230163f45789bba5bd4fe47a.jpg"},
 {"index":9,"contestNumber":9,"creator":"あいと学ぶAI","officialLabel":"あいと学ぶAIさん","urlname":"ai_step_ai","url":"https://note.com/ai_step_ai/n/nf892b0974d94","key":"nf892b0974d94","title":"【参加しました】初参加 第3回スキ動画コンテスト「秋の陣」に挑戦！","thumbUrl":"https://assets.st-note.com/production/uploads/images/331732884/rectangle_large_type_2_f389ba87f52aef1e9aa2d1ea9f2c4d93.png"},
 {"index":10,"contestNumber":10,"creator":"Hanchan","officialLabel":"Hanchanさん","urlname":"hot_elk6916","url":"https://note.com/hot_elk6916/n/n712f7a8616ee","key":"n712f7a8616ee","title":"第三回スキ動画コンテスト「秋の陣」に参加します","thumbUrl":"https://assets.st-note.com/production/uploads/images/332004277/rectangle_large_type_2_e53b11ff5b7c63d0c4496d39b2ab2969.png"},
 {"index":11,"contestNumber":11,"creator":"山中サトシ","officialLabel":"山中サトシさん","urlname":"fancy_nerine2305","url":"https://note.com/fancy_nerine2305/n/nd9da50640b79","key":"nd9da50640b79","title":"秋もヨッシャー！✨💃💃スキ動画コンテスト・秋の陣","thumbUrl":"https://assets.st-note.com/production/uploads/images/331928900/rectangle_large_type_2_ca6c40ed75ab923065b1dfd5bb62cb73.jpeg"},
 {"index":12,"contestNumber":12,"creator":"キョウスケ","officialLabel":"キョウスケさん","urlname":"kyosuke_create","url":"https://note.com/kyosuke_create/n/nf58b6890de01","key":"nf58b6890de01","title":"「人文字のカエルが、なぜか走り出した」PolloAIをAIから直接動かして、運動会の動画を作った話","thumbUrl":"https://assets.st-note.com/production/uploads/images/332096565/rectangle_large_type_2_7c2a0f01a7b655e019d8c39df622d373.png"},
 {"index":13,"contestNumber":13,"creator":"ミュリン","officialLabel":"ミュリンさん","urlname":"star246","url":"https://note.com/star246/n/n814947ab28c6","key":"n814947ab28c6","title":"✨️第３回✨️スキ動画コンテスト✨️　✨️秋の陣✨️(∩´∀｀)∩ﾜｰｲ♪","thumbUrl":"https://assets.st-note.com/production/uploads/images/332190340/rectangle_large_type_2_cf8b436742e075a5b570a9f5137da247.jpeg"},
 {"index":14,"contestNumber":14,"creator":"止まらない総務ママ","officialLabel":"止まらない総務ママさん","urlname":"noble_yarrow4431","url":"https://note.com/noble_yarrow4431/n/n19238f40cd16","key":"n19238f40cd16","title":"☘️AI動画づくりで、まさかの事件が続いた話","thumbUrl":"https://assets.st-note.com/production/uploads/images/332410995/rectangle_large_type_2_96d0c2a3a4bf92d2c8ed561fe3fd759d.png"},
 {"index":15,"contestNumber":15,"creator":"田中勇道","officialLabel":"田中勇道さん","urlname":"yudo_tanaka","url":"https://note.com/yudo_tanaka/n/nc0e44f06f314","key":"nc0e44f06f314","title":"スキ動画コンテスト「秋の陣」に参加してみました。","thumbUrl":"https://assets.st-note.com/production/uploads/images/332012378/rectangle_large_type_2_56ccf22e5438cdbd6046544fb55186cf.png"},
 {"index":16,"contestNumber":16,"creator":"そーさん","officialLabel":"そーさんさん","urlname":"5989sota","url":"https://note.com/5989sota/n/n2d28b89942f2","key":"n2d28b89942f2","title":"初めての動画作りhttps://assets.st-note.com/production/uploads/images/332690709/rectangle_large_type_2_70de24cc13f303284169d3265ec29da2.png?fit=bounds&quality=85&width=1280","thumbUrl":"https://assets.st-note.com/production/uploads/images/332691021/rectangle_large_type_2_b0c0d189de5bf4070db6b4cd0b2c7eec.png"},
 {"index":17,"contestNumber":17,"creator":"庭師ふろんた","officialLabel":"庭師ふろんたさん","urlname":"niwashi_fronta","url":"https://note.com/niwashi_fronta/n/nf293d9ae854f","key":"nf293d9ae854f","title":"【スキ動画コンテスト「秋の陣】たった5秒のお礼に迷走した結果、ゴスロリで花火を上げることになった。","thumbUrl":"https://assets.st-note.com/production/uploads/images/332672509/rectangle_large_type_2_7e46f1cef8f9c98e6f432d5439372241.jpg"},
 {"index":18,"contestNumber":18,"creator":"こじこま助産師","officialLabel":"こじこま助産師さん","urlname":"kojikoma_midwife","url":"https://note.com/kojikoma_midwife/n/n8ec573f41b5d","key":"n8ec573f41b5d","title":"【第3回スキ動画コンテスト・秋の陣】こじこま総理大臣、平安別邸で秋を満喫するはずが……！？🤣🍁","thumbUrl":"https://assets.st-note.com/production/uploads/images/332794376/rectangle_large_type_2_cbde00dc36767a2a3e800d80b54ae1a3.png"},
 {"index":19,"contestNumber":19,"creator":"遊流亭よたろう","officialLabel":"遊流亭よたろうさん","urlname":"4i1d0m6k","url":"https://note.com/4i1d0m6k/n/ncd1afb9c8c0f","key":"ncd1afb9c8c0f","title":"#YYF 文化祭『第3回スキ動画コンテスト「秋の陣」｜Pollo AI協賛・参加者400クレジット配布に応募してみたｗ』","thumbUrl":"https://assets.st-note.com/production/uploads/images/332838144/picture_pc_7c898a5cbb6194507c05ca12bf23c942.gif"},
 {"index":20,"contestNumber":20,"creator":"みき","officialLabel":"みきさん","urlname":"modern_dill3027","url":"https://note.com/modern_dill3027/n/n5556b691c37f","key":"n5556b691c37f","title":"【ご報告】スキリアクション動画、決定！AIで動かしてGIF化してみました🍠","thumbUrl":"https://assets.st-note.com/production/uploads/images/331784008/rectangle_large_type_2_48c7f2822f0115879e87832ca4d68028.jpeg"},
 {"index":21,"contestNumber":21,"creator":"のいしろ","officialLabel":"のいしろさん","urlname":"kawasaki2020work","url":"https://note.com/kawasaki2020work/n/n3eec50d8d217","key":"n3eec50d8d217","title":"あなたの席、あけてあります。｜第3回スキ動画コンテスト「秋の陣」","thumbUrl":"https://assets.st-note.com/production/uploads/images/333150069/rectangle_large_type_2_ffdba088417d9a04d9668cadecabdda6.png"},
 {"index":22,"contestNumber":22,"creator":"吹下橙子","officialLabel":"吹下橙子さん","urlname":"quick_toucan2283","url":"https://note.com/quick_toucan2283/n/nedf87474eccc","key":"nedf87474eccc","title":"第3回スキ動画コンテスト「秋の陣」V!TAMIN°Cかぼす","thumbUrl":"https://assets.st-note.com/production/uploads/images/333165777/rectangle_large_type_2_88a86aec43bee200b558b8014d14fdd5.jpg"},
 {"index":23,"contestNumber":23,"creator":"もへ","officialLabel":"もへさん","urlname":"kakitaimohe","url":"https://note.com/kakitaimohe/n/n06680cf3ced8","key":"n06680cf3ced8","title":"第3回スキ動画コンテスト「秋の陣」に参加させていただきます！！","thumbUrl":"https://assets.st-note.com/production/uploads/images/333305571/rectangle_large_type_2_76da46de8f714a61a8ddedfc4f306b37.png"},
 {"index":24,"contestNumber":24,"creator":"よしだよしこ","officialLabel":"よしだよしこさん","urlname":"bright_parrot314","url":"https://note.com/bright_parrot314/n/nfa06f2c5a90b","key":"nfa06f2c5a90b","title":"第3回スキ動画コンテスト「秋の陣」🍁夏に引き続き自身2回目です💕","thumbUrl":"https://assets.st-note.com/production/uploads/images/333314993/rectangle_large_type_2_c6a4ea56589e0a93cfe7ef867618c9be.png"},
 {"index":25,"contestNumber":25,"creator":"架空彼氏製作所","officialLabel":"架空彼氏製作所さん","urlname":"kakuu_kareshi","url":"https://note.com/kakuu_kareshi/n/n18f42f48408b","key":"n18f42f48408b","title":"\"第３回スキ動画コンテスト初参加\"│ナオユキさん│\"participate in the project\"","thumbUrl":"https://assets.st-note.com/production/uploads/images/333062444/rectangle_large_type_2_c6a12de4b61466e3c5cf24c6585abb3d.png"},
 {"index":26,"contestNumber":26,"creator":"ユニ","officialLabel":"ユニさん","urlname":"yuni3007","url":"https://note.com/yuni3007/n/n81d426f52646","key":"n81d426f52646","title":"秋の子猫から感謝を込めて　第3回スキ動画コンテスト応募作品","thumbUrl":"https://assets.st-note.com/production/uploads/images/333447098/rectangle_large_type_2_c2c2205e075316febb1c7370903020b7.png"},
 {"index":27,"contestNumber":27,"creator":"考える赤柴","officialLabel":"考える赤柴さん","urlname":"eager_thyme9842","url":"https://note.com/eager_thyme9842/n/n2710cce968b8","key":"n2710cce968b8","title":"カメラが捉えた夜中の現行犯！【ひとやすみノート #3】 PolloAI | 試行錯誤 | 秋の陣 | 第3回スキ動画コンテスト","thumbUrl":"https://assets.st-note.com/production/uploads/images/334959946/rectangle_large_type_2_3c134df8bcea0ee68b20e000e9e11839.png"},
 {"index":28,"contestNumber":28,"creator":"sodate","officialLabel":"sodateさん","urlname":"ai_sodate_labo","url":"https://note.com/ai_sodate_labo/n/nbbfb91718306","key":"nbbfb91718306","title":"あなたのスキで、秋が色づきました｜スキ動画コンテスト「秋の陣」応募作品","thumbUrl":"https://assets.st-note.com/production/uploads/images/333720636/rectangle_large_type_2_3ae7b5bf62a94dd8bf1876dfdc33da8b.png"},
 {"index":29,"contestNumber":29,"creator":"きさと","officialLabel":"きさとさん","urlname":"kisato_0601","url":"https://note.com/kisato_0601/n/n3950e0d42b04","key":"n3950e0d42b04","title":"【第３回スキ動画コンテスト「秋の陣」応募作品】きみに届けたい秋、見つけたよ♡【AIF】【ChatGPT】【Gemini】【suno_Hooks】","thumbUrl":"https://assets.st-note.com/production/uploads/images/333427646/rectangle_large_type_2_a64ff1d4eb74e0294fbb17d6ae812db2.png"},
 {"index":30,"contestNumber":30,"creator":"紡えり","officialLabel":"紡えりさん","urlname":"00irea00","url":"https://note.com/00irea00/n/n1e3af02c01fb","key":"n1e3af02c01fb","title":"【企画】スキ動画【初参加】","thumbUrl":"https://assets.st-note.com/production/uploads/images/334203069/rectangle_large_type_2_fb2fb6903b2407a73043c0f92cc61d51.jpg"},
 {"index":31,"contestNumber":31,"creator":"ゆりしま みつき","officialLabel":"ゆりしま みつきさん","urlname":"clum1","url":"https://note.com/clum1/n/n796c6c10f01a","key":"n796c6c10f01a","title":"ゆりしま家の小さな物語 — 見上げた秋は、たからもの。【スキ動画コンテスト 秋の陣 参加作品】","thumbUrl":"https://assets.st-note.com/production/uploads/images/334221222/rectangle_large_type_2_734da20c3c4de695f87b3f1d705dca9e.jpg"},
 {"index":32,"contestNumber":32,"creator":"ＫＥＮＢＡ７７７","officialLabel":"ＫＥＮＢＡ７７７さん","urlname":"kind_echium202","url":"https://note.com/kind_echium202/n/n5c16e20c0af2","key":"n5c16e20c0af2","title":"第３回スキ動画コンテスト『秋の陣』","thumbUrl":"https://assets.st-note.com/production/uploads/images/333672909/rectangle_large_type_2_6726b4683c6b04987ada44ead4b3d70b.png"},
 {"index":33,"contestNumber":33,"creator":"日本のハワイ静岡を広めれまてん","officialLabel":"日本のハワイ静岡を広めれまてんさん","urlname":"hawaiiofjapan","url":"https://note.com/hawaiiofjapan/n/n94a2ef44ff52","key":"n94a2ef44ff52","title":"スキ動画作ってみた","thumbUrl":"https://assets.st-note.com/production/uploads/images/333029459/rectangle_large_type_2_44b28d76648342513bd0bea5804a1a40.jpg"},
 {"index":34,"contestNumber":34,"creator":"あいさん","officialLabel":"あいさん","urlname":"joyful_zebra1701","url":"https://note.com/joyful_zebra1701/n/nd215020ae249","key":"nd215020ae249","title":"泣いても、笑っても。こころを解放する小さな時間🌍第3回スキ動画コンテスト「秋の陣」応募作品🍂","thumbUrl":"https://assets.st-note.com/production/uploads/images/334119069/rectangle_large_type_2_1b267b05bab75d9aa8739fb29e2ebeb5.png"},
 {"index":35,"contestNumber":35,"creator":"ミノリ・グルーヴ","officialLabel":"ミノリ・グルーヴさん","urlname":"open_tulip9172","url":"https://note.com/open_tulip9172/n/nfbed35cbec85","key":"nfbed35cbec85","title":"【企画参加】第3回スキ動画コンテスト🍁秋の陣🍂に参加させていただきました。","thumbUrl":"https://assets.st-note.com/production/uploads/images/334637617/rectangle_large_type_2_f99e08c0230e9a295a85134d0c15a5b5.jpg"},
 {"index":36,"contestNumber":36,"creator":"福来モネ","officialLabel":"福来モネさん","urlname":"fukurai_mone","url":"https://note.com/fukurai_mone/n/n5eae42c47cd4","key":"n5eae42c47cd4","title":"5秒に込めた愛","thumbUrl":"https://assets.st-note.com/production/uploads/images/334699936/rectangle_large_type_2_3c9d5c283d6e109f414dd12c99f21900.jpg"},
 {"index":37,"contestNumber":37,"creator":"yuuna","officialLabel":"yuunaさん","urlname":"moru757","url":"https://note.com/moru757/n/n8caeeacff7eb","key":"n8caeeacff7eb","title":"スキ動画コンテスト、秋も乗っかってみる","thumbUrl":"https://assets.st-note.com/production/uploads/images/334727937/rectangle_large_type_2_8f3efc8062d24a43fc6527f66f485434.png"},
 {"index":38,"contestNumber":38,"creator":"ハル","officialLabel":"ハルさん","urlname":"dreamy_quail9288","url":"https://note.com/dreamy_quail9288/n/nfd60f9ec763a","key":"nfd60f9ec763a","title":"第3回スキ動画コンテスト「秋の陣」参加｜はじめましてピンクナースもえなたんです。","thumbUrl":"https://assets.st-note.com/production/uploads/images/335020983/rectangle_large_type_2_f4dbbc7aafe27c2756b4e554db3a6cde.png"},
 {"index":39,"contestNumber":39,"creator":"わかりのぽん","officialLabel":"わかりのぽんさん","urlname":"eggbird_bear325","url":"https://note.com/eggbird_bear325/n/n9410a81f85e2","key":"n9410a81f85e2","title":"言葉はいらなかった：第3回スキ動画コンテスト「秋の陣」","thumbUrl":"https://assets.st-note.com/production/uploads/images/333865209/rectangle_large_type_2_939290ed35db5586f7b89ab51471f5b4.png"},
 {"index":40,"contestNumber":40,"creator":"赤髪のあかり✨️","officialLabel":"赤髪のあかり✨️さん","urlname":"akari_seaart","url":"https://note.com/akari_seaart/n/n2940133a08a9","key":"n2940133a08a9","title":"イワシが浅瀬を全力ダッシュする、お礼の動画を作ったよ","thumbUrl":"https://assets.st-note.com/production/uploads/images/335065232/rectangle_large_type_2_f26a9dbda27fa62653a7764e34dd4c06.png"},
 {"index":41,"contestNumber":41,"creator":"ちっぷのこころ🎡","officialLabel":"ちっぷのこころ🎡さん","urlname":"lovely_stork7575","url":"https://note.com/lovely_stork7575/n/n3c5a919c72ae","key":"n3c5a919c72ae","title":"第3回スキ動画コンテスト『秋の陣』🍁     11/18追記…","thumbUrl":"https://assets.st-note.com/production/uploads/images/335203092/rectangle_large_type_2_ec0feaa43253d712ddd187c86fd3cd1f.jpg"},
 {"index":42,"contestNumber":42,"creator":"斉川ニア ｜ AI漫画","officialLabel":"斉川ニア ｜ AI漫画さん","urlname":"vast_lily4547","url":"https://note.com/vast_lily4547/n/nb236e94a83e8","key":"nb236e94a83e8","title":"動く漫画ページのスキ動画作りました！","thumbUrl":"https://assets.st-note.com/production/uploads/images/335222717/rectangle_large_type_2_b6d198b10448d6472cfc2f56eb2f9540.jpeg"},
 {"index":43,"contestNumber":43,"creator":"noteと遊ぶ あん","officialLabel":"noteと遊ぶ あんさん","urlname":"aging_gracefully","url":"https://note.com/aging_gracefully/n/naa5f1e03aa29","key":"naa5f1e03aa29","title":"第3回スキ動画コンテスト「秋の陣」参加作品｜こんな夜は","thumbUrl":"https://assets.st-note.com/production/uploads/images/334662978/rectangle_large_type_2_30a533e7f5140f6b0fa8fc3804281ce6.png"},
 {"index":44,"contestNumber":44,"creator":"お父さん猫","officialLabel":"お父さん猫さん","urlname":"otou_to_koneko","url":"https://note.com/otou_to_koneko/n/n46303b90624d","key":"n46303b90624d","title":"生成AI動画でリベンジ！理屈派パパが落ち葉の山に飛び込んだ理由","thumbUrl":"https://assets.st-note.com/production/uploads/images/333812938/rectangle_large_type_2_3f954df84240ec6be3683bf97a352dc2.jpeg"},
 {"index":45,"contestNumber":45,"creator":"ジッケン🧪","officialLabel":"ジッケン🧪さん","urlname":"jikken_body","url":"https://note.com/jikken_body/n/n40cfc50da1d7","key":"n40cfc50da1d7","title":"秋のスキと向き合ったら、追いかけられて爆発した話🧪｜第3回スキ動画コンテスト秋の陣","thumbUrl":"https://assets.st-note.com/production/uploads/images/336678522/rectangle_large_type_2_73df69f661959cf0bfa4ec2f1f2b4725.jpg"},
 {"index":46,"contestNumber":46,"creator":"よしこ","officialLabel":"よしこさん","urlname":"wineya_yoshiko","url":"https://note.com/wineya_yoshiko/n/nbb0694c09c8b","key":"nbb0694c09c8b","title":"ぶどうがハートに変わる7秒間！｜第3回スキ動画コンテスト「秋の陣」に挑戦してみました","thumbUrl":"https://assets.st-note.com/production/uploads/images/335500641/rectangle_large_type_2_207b6bb8b11e4bf90364928a91fc3e84.png"},
 {"index":47,"contestNumber":47,"creator":"むめ","officialLabel":"むめさん","urlname":"grand_crane5257","url":"https://note.com/grand_crane5257/n/n93b4f9159199","key":"n93b4f9159199","title":"「ガチャ10回分ほしい」から始まった、むめ博士のガチスキ動画制作記","thumbUrl":"https://assets.st-note.com/production/uploads/images/335186380/rectangle_large_type_2_191f4864e5cebe0bb14107040b48a06c.jpg"},
 {"index":48,"contestNumber":48,"creator":"雪詠","officialLabel":"雪詠さん","urlname":"yukiyomi","url":"https://note.com/yukiyomi/n/n56c35b65e6ed","key":"n56c35b65e6ed","title":"見せちゃった💖｜第3回スキ動画コンテスト「秋の陣」参加作品","thumbUrl":"https://assets.st-note.com/production/uploads/images/335626531/rectangle_large_type_2_e8e10fc296f7719c9e48d4373eb46f0d.png"},
 {"index":49,"contestNumber":49,"creator":"ウタ","officialLabel":"ウタさん","urlname":"hip_badger4262","url":"https://note.com/hip_badger4262/n/neb547d464c57","key":"neb547d464c57","title":"第3回スキ動画コンテスト「秋の陣」に参加します！","thumbUrl":"https://assets.st-note.com/production/uploads/images/335514941/rectangle_large_type_2_c5cc87de05e581eabc417c7ee4ff98b5.jpg"},
 {"index":50,"contestNumber":50,"creator":"こたや｜KOTAYA","officialLabel":"こたや｜KOTAYAさん","urlname":"kotaya_log","url":"https://note.com/kotaya_log/n/n96aaa2f541ec","key":"n96aaa2f541ec","title":"3回目は、脱いでも終わらない｜Pollo AIで作るループGIFの作り方｜スキ動画コンテスト 秋の陣","thumbUrl":"https://assets.st-note.com/production/uploads/images/335383319/rectangle_large_type_2_4bb8112e7a5cef4cd8c187a278b2d975.png"},
 {"index":51,"contestNumber":51,"creator":"安達【筋肉メタル親方】","officialLabel":"安達【筋肉メタル親方】さん","urlname":"nice_crab5854","url":"https://note.com/nice_crab5854/n/n3f37fb16b0a3","key":"n3f37fb16b0a3","title":"たった5秒に、悪夢の招待状を。｜『THE HOLLOW PARADE』のスキ動画5作品と制作の裏側【第3回スキ動画コンテスト】","thumbUrl":"https://assets.st-note.com/production/uploads/images/335615926/rectangle_large_type_2_48bfe73f171da9169be8e090f4d9973a.png"},
 {"index":52,"contestNumber":52,"creator":"ルー","officialLabel":"ルーさん","urlname":"jolly_lupine2962","url":"https://note.com/jolly_lupine2962/n/n9fadc0cc9393","key":"n9fadc0cc9393","title":"🍁第3回スキ動画コンテスト「秋の陣」に参加！🐱🌌｜モフの紅葉宇宙旅行 〜地球いっぱいのありがとう〜（1008文字です）","thumbUrl":"https://assets.st-note.com/production/uploads/images/335831115/rectangle_large_type_2_25385057d503e109104c1db2db50ebf4.png"},
 {"index":53,"contestNumber":53,"creator":"やっさん","officialLabel":"やっさんさん","urlname":"large_iguana6415","url":"https://note.com/large_iguana6415/n/nbddce19bb059","key":"nbddce19bb059","title":"☕️ 昔懐かしい昭和のコマーシャルシリーズ｜秋の森のカフェで、スキ❤️が生まれた‼️🍁","thumbUrl":"https://assets.st-note.com/production/uploads/images/335938442/rectangle_large_type_2_6d42b4f9ef0a91db1f846b8da9bc6a00.jpg"},
 {"index":54,"contestNumber":54,"creator":"つむぎ","officialLabel":"つむぎさん","urlname":"kokode_kurasu","url":"https://note.com/kokode_kurasu/n/ne6c664afe2c9","key":"ne6c664afe2c9","title":"あーーーーーー　かぁーーーーーー 【スキ動画コンテスト｜秋の陣】","thumbUrl":"https://assets.st-note.com/production/uploads/images/335683321/rectangle_large_type_2_d334fc4ec3b2fe4e305e8ac0449feaaf.png"},
 {"index":55,"contestNumber":55,"creator":"綺羅","officialLabel":"綺羅さん","urlname":"idolmusic","url":"https://note.com/idolmusic/n/n99ffb606d1f8","key":"n99ffb606d1f8","title":"NoteのスキリアクションをAI動画で作ってみる(*'▽')","thumbUrl":"https://assets.st-note.com/production/uploads/images/336132914/rectangle_large_type_2_83c611574df85ed0e6073582ff8fd1ff.png"},
 {"index":56,"contestNumber":56,"creator":"きめちさん","officialLabel":"きめちさん","urlname":"co_c","url":"https://note.com/co_c/n/n20439315b184","key":"n20439315b184","title":"「スキ♡」のお返し、狐さんにお願いしました✨","thumbUrl":"https://assets.st-note.com/production/uploads/images/336346809/rectangle_large_type_2_0fa53aa0b2aee504451b1f6fc73574c8.png"},
 {"index":57,"contestNumber":57,"creator":"スンスン","officialLabel":"スンスンさん","urlname":"jolly_crane351","url":"https://note.com/jolly_crane351/n/n94f91be67843","key":"n94f91be67843","title":"【スキ動画コンテスト｜秋の陣】スンスン参戦！","thumbUrl":"https://assets.st-note.com/production/uploads/images/336402806/rectangle_large_type_2_62fcf2520740686f8d005a14be7bca20.png"},
 {"index":58,"contestNumber":58,"creator":"星ねこ","officialLabel":"星ねこさん","urlname":"open_myway","url":"https://note.com/open_myway/n/n811076743d54","key":"n811076743d54","title":"秋の陣、出陣じゃぁ‼️——たった5秒に、何日費やした？【スキ動画コンテスト】","thumbUrl":"https://assets.st-note.com/production/uploads/images/336373460/rectangle_large_type_2_cbc9f813da99781cfa3a7947c9bb52f9.png"},
 {"index":59,"contestNumber":59,"creator":"うんちゃん","officialLabel":"うんちゃんさん","urlname":"unchan_happy","url":"https://note.com/unchan_happy/n/n95e273a12e62","key":"n95e273a12e62","title":"紅葉と一緒に、おパンツがはらり🍁｜開運実験174日目","thumbUrl":"https://assets.st-note.com/production/uploads/images/336528713/rectangle_large_type_2_03bac742488cdcd188173ae6467a6821.png"},
 {"index":60,"contestNumber":60,"creator":"ことほぎ","officialLabel":"ことほぎさん","urlname":"fond_lupine6701","url":"https://note.com/fond_lupine6701/n/n308bd41fad28","key":"n308bd41fad28","title":"【第3回スキ動画コンテスト秋の陣作品】💗ありがとう","thumbUrl":"https://assets.st-note.com/production/uploads/images/336112466/rectangle_large_type_2_89d70930adf8defb93068f61a53b8798.jpg"},
 {"index":61,"contestNumber":61,"creator":"zoo","officialLabel":"zooさん","urlname":"zoohones","url":"https://note.com/zoohones/n/nb4275c78199f","key":"nb4275c78199f","title":"5秒、ステラ・ミリアが動いた日｜Pollo AIで初めてのスキ動画","thumbUrl":"https://assets.st-note.com/production/uploads/images/334867661/rectangle_large_type_2_7cb7f2be64dbcc9e5a9c9bfda96f9690.jpg"},
 {"index":62,"contestNumber":62,"creator":"みっちぃ","officialLabel":"みっちぃさん","urlname":"pure_bear1643","url":"https://note.com/pure_bear1643/n/n33bc4290ab1f","key":"n33bc4290ab1f","title":"いつものアイコンが動き出す！｜第3回スキ動画コンテスト「秋の陣」","thumbUrl":"https://assets.st-note.com/production/uploads/images/336578026/rectangle_large_type_2_13f030301758d481f0ed8cdc3def8582.jpeg"},
 {"index":63,"contestNumber":63,"creator":"みーちゃん","officialLabel":"みーちゃんさん","urlname":"fair_prawn5222","url":"https://note.com/fair_prawn5222/n/na5ee456073eb","key":"na5ee456073eb","title":"スキを押したら、お尻でありがとう。｜スキ動画コンテスト「秋の陣」初参加","thumbUrl":"https://assets.st-note.com/production/uploads/images/336576091/rectangle_large_type_2_b88eec33184cdaafbe7d9a73425488e8.png"},
 {"index":64,"contestNumber":64,"creator":"うさこ","officialLabel":"うさこさん","urlname":"k19770928","url":"https://note.com/k19770928/n/nb9486437c07a","key":"nb9486437c07a","title":"第3回　スキ動画コンテスト【秋の陣】","thumbUrl":"https://assets.st-note.com/production/uploads/images/336701647/rectangle_large_type_2_a55d0b3aa9e1a379a4dbabf7f81cd407.png"},
 {"index":65,"contestNumber":65,"creator":"あぷりだすお","officialLabel":"あぷりだすおさん","urlname":"apuridasuo","url":"https://note.com/apuridasuo/n/n5dfc040a49c0","key":"n5dfc040a49c0","title":"【第3回スキ動画コンテスト】Pollo.aiはnote用の動画を作るのにベストすぎた","thumbUrl":"https://assets.st-note.com/production/uploads/images/336814054/rectangle_large_type_2_6b0c17d2b65938eea51050a3cb21e6db.png"},
 {"index":66,"contestNumber":66,"creator":"ジピっち","officialLabel":"ジピっちさん","urlname":"gptch","url":"https://note.com/gptch/n/n187000eb254c","key":"n187000eb254c","title":"【スキ動画コンテスト、秋の陣に参戦ッ】人外から人間に変幻する、貴重な瞬間をとらえた映像","thumbUrl":"https://assets.st-note.com/production/uploads/images/336898757/rectangle_large_type_2_4a011153ef92f05120c9c34a8edcb3e5.png"},
 {"index":67,"contestNumber":67,"creator":"ネロ王子","officialLabel":"ネロ王子さん","urlname":"nero_notelover","url":"https://note.com/nero_notelover/n/ne6a014965724","key":"ne6a014965724","title":"🌙 王子、スキ動画コンテスト『秋の陣』に参戦🍁","thumbUrl":"https://assets.st-note.com/production/uploads/images/336944768/rectangle_large_type_2_e69c7d25e44cd45aa847f5ea9b963226.png"},
 {"index":68,"contestNumber":68,"creator":"伊藤ポップ","officialLabel":"伊藤ポップさん","urlname":"fcs_homecenter","url":"https://note.com/fcs_homecenter/n/n2b033e6733bb","key":"n2b033e6733bb","title":"第3回スキ動画コンテスト‼️参戦‼️","thumbUrl":"https://assets.st-note.com/production/uploads/images/336973887/rectangle_large_type_2_10ea509fe0b474488615d6dde8dbc819.jpg"},
 {"index":69,"contestNumber":69,"creator":"無名S note","officialLabel":"無名S noteさん","urlname":"ss_yr","url":"https://note.com/ss_yr/n/n60c07768f8e0","key":"n60c07768f8e0","title":"『スキのお釣り、出すぎました。』🍁第3回スキ動画コンテスト「秋の陣」🌰","thumbUrl":"https://assets.st-note.com/production/uploads/images/337095980/rectangle_large_type_2_6be2a9a753f509975a2bfc6131bd7576.png"},
 {"index":70,"contestNumber":70,"creator":"mokomokomako","officialLabel":"mokomokomakoさん","urlname":"mokomokomako0613","url":"https://note.com/mokomokomako0613/n/n920c46296c8f","key":"n920c46296c8f","title":"お辞儀したら、おっとっと。フィンランドの森のきのこたちから「Kiitos!」｜第3回スキ動画コンテスト「秋の陣」","thumbUrl":"https://assets.st-note.com/production/uploads/images/337131094/rectangle_large_type_2_3b4df2a0a21f468e8fae53f0bf610bb1.png"},
 {"index":71,"contestNumber":71,"creator":"須川元介","officialLabel":"須川元介さん","urlname":"skagenavi","url":"https://note.com/skagenavi/n/n6127d23bb96e","key":"n6127d23bb96e","title":"AI動画と探す小さい秋、スキ動画コンテスト秋の陣","thumbUrl":"https://assets.st-note.com/production/uploads/images/337210431/rectangle_large_type_2_a0c3b617b1aac0274b7e7fcdc64abc90.png"},
 {"index":72,"contestNumber":72,"creator":"ミナト汐","officialLabel":"ミナト汐さん","urlname":"n_kazumai55633","url":"https://note.com/n_kazumai55633/n/n3f2e3c7da3bd","key":"n3f2e3c7da3bd","title":"【応募作品✨】AI動画でスキ動画コンテスト秋の陣に参加した話🍁🍠","thumbUrl":"https://assets.st-note.com/production/uploads/images/337291116/rectangle_large_type_2_f3042f183c83e511f1ad0544c6d6c295.png"},
 {"index":73,"contestNumber":73,"creator":"みふゆ＆成瀬圭","officialLabel":"みふゆ＆成瀬圭さん","urlname":"kei_mifu","url":"https://note.com/kei_mifu/n/n43fc4f89e7df","key":"n43fc4f89e7df","title":"🍂🎬 AI夫に5秒動画を監督させたら、8秒の絵コンテが出てきた話。","thumbUrl":"https://assets.st-note.com/production/uploads/images/335973365/rectangle_large_type_2_a99617b604886d5285d37a382570153c.png"},
 {"index":74,"contestNumber":74,"creator":"青井透子","officialLabel":"青井透子さん","urlname":"crisp_chimp0823","url":"https://note.com/crisp_chimp0823/n/n66b1945a3289","key":"n66b1945a3289","title":"みんなにはぎゅっとできないので、豆に抱きついてみた🐕💕【スキ動画コンテスト】","thumbUrl":"https://assets.st-note.com/production/uploads/images/336979153/rectangle_large_type_2_938f3805dd96d9f577e31e12aa4e61bb.jpg"},
 {"index":75,"contestNumber":75,"creator":"みゆこ","officialLabel":"みゆこさん","urlname":"miyuki1192","url":"https://note.com/miyuki1192/n/nb8245ba13ff8","key":"nb8245ba13ff8","title":"スキのお礼を考えていたら、みゆこが世界を救い始めました🤣🌱【スキ動画コンテスト秋の陣】","thumbUrl":"https://assets.st-note.com/production/uploads/images/337347277/rectangle_large_type_2_68adc6a8ea9b8ac522b7a0f213e6a276.png"},
 {"index":76,"contestNumber":76,"creator":"ポンタ","officialLabel":"ポンタさん","urlname":"pontanohaha","url":"https://note.com/pontanohaha/n/ncc01756390bc","key":"ncc01756390bc","title":"小学生の娘と親子で挑戦！第3回スキ動画コンテスト「秋の陣」","thumbUrl":"https://assets.st-note.com/production/uploads/images/337131851/rectangle_large_type_2_17f07161b654aabd1683245400247fae.png"},
 {"index":77,"contestNumber":77,"creator":"たかっちP","officialLabel":"たかっちPさん","urlname":"taka_taka_999","url":"https://note.com/taka_taka_999/n/n929d2498f587","key":"n929d2498f587","title":"秋のスキ動画に挑む。今回の私は走らない","thumbUrl":"https://assets.st-note.com/production/uploads/images/337454520/rectangle_large_type_2_98e19310a4ff84e9fa519abdd2745b08.jpeg"},
 {"index":78,"contestNumber":78,"creator":"コロッケノスケウス","officialLabel":"コロッケノスケウスさん","urlname":"rich_rat9818","url":"https://note.com/rich_rat9818/n/n53bfa614a889","key":"n53bfa614a889","title":"肉球で届ける「スキ❤️」🐱🐾｜ゲッコーカフェ｜スキ動画コンテスト秋の陣【応募作品】","thumbUrl":"https://assets.st-note.com/production/uploads/images/337451853/rectangle_large_type_2_33260777c91709512ddd7d3fe13e5edc.jpg"},
 {"index":79,"contestNumber":79,"creator":"りょう","officialLabel":"りょうさん","urlname":"note_ryo_","url":"https://note.com/note_ryo_/n/n2db5676c8700","key":"n2db5676c8700","title":"【悲報】AI動画が優秀すぎて笑いが消えました。残ったのは可愛すぎる狐たち。|スキコンテスト【秋の陣】 動画生成AI | AI活用 | 生成AI | Seedance2.5 | PollaAI | AI動画 | 画像生成AI ","thumbUrl":"https://assets.st-note.com/production/uploads/images/337287953/rectangle_large_type_2_55eac98388578d11a937e81c0a9ec630.png"},
 {"index":80,"contestNumber":80,"creator":"月見　大福","officialLabel":"月見　大福さん","urlname":"fast_cosmos3339","url":"https://note.com/fast_cosmos3339/n/n0125f6d7b08d","key":"n0125f6d7b08d","title":"好き動画コンテスト","thumbUrl":"https://assets.st-note.com/production/uploads/images/337637809/rectangle_large_type_2_97d9e1d67c07cd5977252cd8c4c81fee.png"},
 {"index":81,"contestNumber":81,"creator":"andy","officialLabel":"andyさん","urlname":"andrewwaldfeld","url":"https://note.com/andrewwaldfeld/n/n6b3c5db0f568","key":"n6b3c5db0f568","title":"第3回スキ動画コンテスト「秋の陣」に参加をしてみたら、自分が全然noteの設定をしていないことがわかった💦","thumbUrl":"https://assets.st-note.com/production/uploads/images/336847749/rectangle_large_type_2_4a9a95f4876faee8846818da62e1f031.png"},
 {"index":82,"contestNumber":82,"creator":"コンパスみき","officialLabel":"コンパスみきさん","urlname":"compass_m360","url":"https://note.com/compass_m360/n/n120530a2b957","key":"n120530a2b957","title":"🍂秋といえば食べ物ばっかり！？🤣 8本作って挑戦した 7秒の物語｜スキ動画コンテスト秋の陣","thumbUrl":"https://assets.st-note.com/production/uploads/images/337216503/rectangle_large_type_2_b59de74b90bbb48683f0fd67ab79559c.jpeg"},
 {"index":83,"contestNumber":83,"creator":"和田雄三","officialLabel":"和田雄三さん","urlname":"glad_dill2129","url":"https://note.com/glad_dill2129/n/ne53f254b43ba","key":"ne53f254b43ba","title":"スキのお礼、ただの画像で終わらせない！金龍と作った5秒のAI動画【第3回スキ動画コンテスト】","thumbUrl":"https://assets.st-note.com/production/uploads/images/337297462/rectangle_large_type_2_730da4ebf57573ff5b672fcc536917c0.jpg"},
 {"index":84,"contestNumber":84,"creator":"アルフレッド","officialLabel":"アルフレッドさん","urlname":"game_system_alex","url":"https://note.com/game_system_alex/n/na07f1fb1a782","key":"na07f1fb1a782","title":"余ったトークンで動画に挑戦してみる2（笑）&　スキ動画コンテスト3","thumbUrl":"https://assets.st-note.com/production/uploads/images/337741314/rectangle_large_type_2_2d99583ecd79895541e5c32263f7aab8.png"},
 {"index":85,"contestNumber":85,"creator":"まぐ。","officialLabel":"まぐ。さん","urlname":"fancy_impala8140","url":"https://note.com/fancy_impala8140/n/n707f3da36dde","key":"n707f3da36dde","title":"いつもありがとう そして メリークリスマス","thumbUrl":"https://assets.st-note.com/production/uploads/images/337561628/rectangle_large_type_2_84270c5745bda0848f1388cffb514d2b.jpg"},
 {"index":86,"contestNumber":86,"creator":"てぬけ","officialLabel":"てぬけさん","urlname":"novel_pony5531","url":"https://note.com/novel_pony5531/n/n4fe9e42aac2e","key":"n4fe9e42aac2e","title":"【スキ動画コンテスト】Pollo AIで「野原ひろし 昼メシの流儀」風の領域展開を作ってみた","thumbUrl":"https://assets.st-note.com/production/uploads/images/337804095/picture_pc_4563542db75d00b83a959ec4a51ec8cc.gif"},
 {"index":87,"contestNumber":87,"creator":"はるまき大臣","officialLabel":"はるまき大臣さん","urlname":"harumakidaizin","url":"https://note.com/harumakidaizin/n/ndfb04790bcf7","key":"ndfb04790bcf7","title":"【第3回好き動画コンテスト】ついにガチ参戦してみた！！","thumbUrl":"https://assets.st-note.com/production/uploads/images/337816686/rectangle_large_type_2_ed53601327ac05ee7686af530cd747c6.jpg"},
 {"index":88,"contestNumber":88,"creator":"タク","officialLabel":"タクさん","urlname":"alert_clover9324","url":"https://note.com/alert_clover9324/n/ndc41164ca130","key":"ndc41164ca130","title":"スキ動画コンテスト「秋の陣」｜7人で「ありがとう」を返すAI動画を作りました","thumbUrl":"https://assets.st-note.com/production/uploads/images/336119276/rectangle_large_type_2_3de82b4dfb2a33506fd44baeed5d77de.png"},
 {"index":89,"contestNumber":89,"creator":"もぐら","officialLabel":"もぐらさん","urlname":"mogurabooks","url":"https://note.com/mogurabooks/n/n07f0b5758230","key":"n07f0b5758230","title":"第3回スキ動画コンテスト「秋の陣","thumbUrl":"https://assets.st-note.com/production/uploads/images/337912550/rectangle_large_type_2_1fd4133c1025089e6760592f5b045904.png"},
 {"index":90,"contestNumber":90,"creator":"AIに丸投げしてみた。","officialLabel":"AIに丸投げしてみた。さん","urlname":"ai_marunage_oji","url":"https://note.com/ai_marunage_oji/n/nc19e1250dbfc","key":"nc19e1250dbfc","title":"LINEスタンプのアザラシを、初めてAIで動かしてみた","thumbUrl":"https://assets.st-note.com/production/uploads/images/337811542/rectangle_large_type_2_da80978c4d74eba59c1d3f38211a2d9f.png"},
 {"index":91,"contestNumber":91,"creator":"マボロシプロレス","officialLabel":"マボロシプロレスさん","urlname":"nisetarzan","url":"https://note.com/nisetarzan/n/n08a34dc8061d","key":"n08a34dc8061d","title":"スキのお礼に爆発してみた【スキ動画コンテスト　秋の陣】","thumbUrl":"https://assets.st-note.com/production/uploads/images/337947180/rectangle_large_type_2_a4551c8af4fbee656a93048277d6ca1f.png"},
 {"index":92,"contestNumber":92,"creator":"ふな","officialLabel":"ふなさん","urlname":"funa04","url":"https://note.com/funa04/n/n6d5032f8158d","key":"n6d5032f8158d","title":"秋の「スキありがとう」を作ってみた。","thumbUrl":"https://assets.st-note.com/production/uploads/images/337799045/rectangle_large_type_2_9012fc3d6f92c0c674c558cc41b7d405.png"},
 {"index":93,"contestNumber":93,"creator":"Mina","officialLabel":"Minaさん","urlname":"kan_mina867","url":"https://note.com/kan_mina867/n/n9cacc786a0a7","key":"n9cacc786a0a7","title":"🍁🍂 『秋の挑戦』と、1年分のありがとう‼️｜スキ動画コンテスト＆相棒AIの新たな一歩【雲バル臨時便】","thumbUrl":"https://assets.st-note.com/production/uploads/images/337870672/rectangle_large_type_2_4cb40e75e369eb9fd15805b2f66e16b9.jpg"},
 {"index":94,"contestNumber":94,"creator":"かなやかなや","officialLabel":"かなやかなやさん","urlname":"major_zinnia7480","url":"https://note.com/major_zinnia7480/n/ndc346cba1a6c","key":"ndc346cba1a6c","title":"初めてのスキ動画を作りました","thumbUrl":"https://assets.st-note.com/production/uploads/images/338072138/picture_pc_f5aec78b7e1ff505787fa665558dc782.gif","thumbSource":"articleBody","galleryMediaUrl":"https://suki-video-contest-2026.pages.dev/gallery-media/ndc346cba1a6c.webp"},
 {"index":95,"contestNumber":95,"creator":"あめさん🍭","officialLabel":"あめさん🍭","urlname":"ame_to_ai","url":"https://note.com/ame_to_ai/n/n8e9968cde1ae","key":"n8e9968cde1ae","title":"わたしらしい「秋」は、やっぱり？｜第3回スキ動画コンテスト 秋の陣に応募します🍁","thumbUrl":"https://assets.st-note.com/production/uploads/images/338083784/rectangle_large_type_2_fb13f76720e6ae1576b2ebc1b2befda8.png"},
 {"index":96,"contestNumber":96,"creator":"碧乃さくら","officialLabel":"碧乃さくらさん","urlname":"unique_turkey951","url":"https://note.com/unique_turkey951/n/n677e39aa0d11","key":"n677e39aa0d11","title":"ナオユキさんのスキ動画コンテスト秋の陣　作ってみた❤️","thumbUrl":"https://assets.st-note.com/production/uploads/images/337962234/rectangle_large_type_2_54f4403b192b909a981ddada53812912.jpg"},
 {"index":97,"contestNumber":97,"creator":"山田、最後は勘。","officialLabel":"山田、最後は勘。さん","urlname":"saigo_wa_kan","url":"https://note.com/saigo_wa_kan/n/nee55f16c6408","key":"nee55f16c6408","title":"カピバラ（皆様に介護されて）ゴリラ🦍動画で参戦‼️|第3回スキ動画コンテスト「秋の陣」","thumbUrl":"https://assets.st-note.com/production/uploads/images/338187706/rectangle_large_type_2_361e719a5ebe3234d49c48e1cda8dfa5.jpg"},
 {"index":98,"contestNumber":98,"creator":"seiko","officialLabel":"seikoさん","urlname":"large_emu5194","url":"https://note.com/large_emu5194/n/nef0e47c9b383","key":"nef0e47c9b383","title":"「スキありがとう」～アップルちゃんのスキ動画作成秘話～","thumbUrl":"https://assets.st-note.com/production/uploads/images/338160416/rectangle_large_type_2_248501eee310dde4da217e190a86905e.png"},
 {"index":99,"contestNumber":99,"creator":"凛","officialLabel":"凛さん","urlname":"airoumu_rin","url":"https://note.com/airoumu_rin/n/n989536c28e65","key":"n989536c28e65","title":"【スキ動画コンテスト秋の陣】ライちゃんから感謝を込めた5秒動画🦁🍁＆ありがとうの一輪を花束に ","thumbUrl":"https://assets.st-note.com/production/uploads/images/338192551/rectangle_large_type_2_4dae8b04af01d5a15a4a48a31b2b0360.png"},
 {"index":100,"contestNumber":100,"creator":"若菜あずき","officialLabel":"若菜あずきさん","urlname":"natty_tucan9251","url":"https://note.com/natty_tucan9251/n/na16b1a2de87b","key":"na16b1a2de87b","title":"【企画参加】ナオユキさんの第３回スキ動画コンテスト｜秋の陣🍁｜豆の木開発室《特別号》","thumbUrl":"https://assets.st-note.com/production/uploads/images/338098594/rectangle_large_type_2_fb847358e7d949be1f25de3c4bd41346.png"},
 {"index":101,"contestNumber":101,"creator":"sc_fun","officialLabel":"sc_funさん","urlname":"sc_fun","url":"https://note.com/sc_fun/n/ncd25a0361b6d","key":"ncd25a0361b6d","title":"リレー選手としてバトンを持ってゴールまでやってきたアンカーSCの結末は⁉️【第3回スキ動画コンテスト】","thumbUrl":"https://assets.st-note.com/production/uploads/images/338086060/rectangle_large_type_2_797a6621e0743ccdef178b9eff23ab8a.png"},
 {"index":102,"contestNumber":102,"creator":"ひろ","officialLabel":"ひろさん","urlname":"good_crab4235","url":"https://note.com/good_crab4235/n/n1017fe6b2299","key":"n1017fe6b2299","title":"ナオユキさんスキ動画コンテスト「秋の陣」","thumbUrl":"https://assets.st-note.com/production/uploads/images/338345089/rectangle_large_type_2_2ffce865f91ec26e327d88cd88f80ed6.png"},
 {"index":103,"contestNumber":103,"creator":"きっこ","officialLabel":"きっこさん","urlname":"clear_sloth1257","url":"https://note.com/clear_sloth1257/n/nb2a3e4f8dd77","key":"nb2a3e4f8dd77","title":"第3回スキ動画コンテスト「秋の陣」参加します✨","thumbUrl":"https://assets.st-note.com/production/uploads/images/338340694/rectangle_large_type_2_444f34f162c1f22c66a89bdf83391ce5.png"},
 {"index":104,"contestNumber":104,"creator":"がらてあ","officialLabel":"がらてあさん","urlname":"galatea_note","url":"https://note.com/galatea_note/n/n82fa7e5d6b20","key":"n82fa7e5d6b20","title":"スキ動画コンテスト「秋の陣」推して参る","thumbUrl":"https://assets.st-note.com/production/uploads/images/338379264/rectangle_large_type_2_aa2a2a3503fe7fef72e626b1ab0a41e4.png"},
 {"index":105,"contestNumber":105,"creator":"nagi","officialLabel":"nagiさん","urlname":"nagi_2026","url":"https://note.com/nagi_2026/n/n8a9378790794","key":"n8a9378790794","title":"【スキ動画コンテスト秋の陣】厨二全開のAI動画で、みんなの心に火をつけます！","thumbUrl":"https://assets.st-note.com/production/uploads/images/337926294/rectangle_large_type_2_d75d57a4bba2971e06f770f3d3de489d.jpg"},
 {"index":106,"contestNumber":106,"creator":"あいびより","officialLabel":"あいびよりさん","urlname":"aiby_masuhiyo","url":"https://note.com/aiby_masuhiyo/n/n1b4f7c95b7f0","key":"n1b4f7c95b7f0","title":"スキ動画コンテスト秋の陣企画に参加したよ🍁【AI動画】","thumbUrl":"https://assets.st-note.com/production/uploads/images/338436633/rectangle_large_type_2_6b17fface3c314c7cb29fa2a6867375d.jpg"},
 {"index":107,"contestNumber":107,"creator":"Camellia Mountain","officialLabel":"Camellia Mountainさん","urlname":"camellia_0821","url":"https://note.com/camellia_0821/n/n566b406ce3a0","key":"n566b406ce3a0","title":"【スキ動画コンテスト秋の陣🌰】ツバキの「あ〜ん💗」が大暴走！？🤭","thumbUrl":"https://assets.st-note.com/production/uploads/images/336473060/rectangle_large_type_2_6ba5c4b692324d347d928366e7544003.png"},
 {"index":108,"contestNumber":108,"creator":"TETSU","officialLabel":"TETSUさん","urlname":"tetsukaigo","url":"https://note.com/tetsukaigo/n/n167adede33b2","key":"n167adede33b2","title":"【スキ動画コンテスト秋の陣】もし私がうまく話せなくなったら、クッションを置く前に、私のnoteを読んでほしい。","thumbUrl":"https://assets.st-note.com/production/uploads/images/338464404/rectangle_large_type_2_92d49f340334a1b28ca375a94d3c8fe7.png"},
 {"index":109,"contestNumber":109,"creator":"Pajama de mama","officialLabel":"Pajama de mamaさん","urlname":"mama_ca","url":"https://note.com/mama_ca/n/n3b2711e64670","key":"n3b2711e64670","title":"🔰初心者のための、はじめての動画制作🔰 | スキ動画コンテスト🍂秋の陣【初参加】","thumbUrl":"https://assets.st-note.com/production/uploads/images/338465623/rectangle_large_type_2_ca283a0b4878a48bee369e4841554970.jpg"},
 {"index":110,"contestNumber":110,"creator":"ぱぴさん","officialLabel":"ぱぴさん","urlname":"papi_san","url":"https://note.com/papi_san/n/ne557e841f77e","key":"ne557e841f77e","title":"【秋のスキ動画】VIVANT愛が止まらない！蓮の極秘任務🍁","thumbUrl":"https://assets.st-note.com/production/uploads/images/338415162/rectangle_large_type_2_95051ebaad483ce998b74452a31df34c.png"},
 {"index":111,"contestNumber":111,"creator":"花乃","officialLabel":"花乃さん","urlname":"lithe_murre6431","url":"https://note.com/lithe_murre6431/n/n5dff1e39f578","key":"n5dff1e39f578","title":" あなたに届けたい「ありがとう」｜初めてのスキ動画","thumbUrl":"https://assets.st-note.com/production/uploads/images/338503389/rectangle_large_type_2_b9ea1e86e10689e94c1e35b87652355b.jpg"},
 {"index":112,"contestNumber":112,"creator":"ミライダネ","officialLabel":"ミライダネさん","urlname":"suzuka020825","url":"https://note.com/suzuka020825/n/n45cefae50f30","key":"n45cefae50f30","title":"小さな種から、ありがとうを届けたい🌱💕｜秋のスキ動画コンテスト🍁","thumbUrl":"https://assets.st-note.com/production/uploads/images/338487321/rectangle_large_type_2_6609c8897a8937e65baad4e6faa89866.png"},
 {"index":113,"contestNumber":113,"creator":"サンデコネ","officialLabel":"サンデコネさん","urlname":"59ulu_ulu95","url":"https://note.com/59ulu_ulu95/n/n0fe6abca2911","key":"n0fe6abca2911","title":"【スキ動画コンテスト 秋の陣】懺悔と一本の動画","thumbUrl":"https://assets.st-note.com/production/uploads/images/338498590/rectangle_large_type_2_f6d270116cfdaf248603184ef1b2ac40.png"},
 {"index":114,"contestNumber":114,"creator":"ホーヒーフ","officialLabel":"ホーヒーフさん","urlname":"ho_hi_fu","url":"https://note.com/ho_hi_fu/n/n51d73a63591a","key":"n51d73a63591a","title":"第３回スキ動画コンテスト「秋の陣」｜応募作品🍁","thumbUrl":"https://assets.st-note.com/production/uploads/images/338510421/rectangle_large_type_2_ca01801e3c229c8175bd9bf7a650ade6.jpeg"},
 {"index":115,"contestNumber":115,"creator":"天界記録","officialLabel":"天界記録さん","urlname":"tenkai_notes","url":"https://note.com/tenkai_notes/n/n083db867a6c7","key":"n083db867a6c7","title":"黒瀬、秋夜の一閃。｜スキのお礼に、なぜか合気道。","thumbUrl":"https://assets.st-note.com/production/uploads/images/338519213/rectangle_large_type_2_7f053a1c2936921d14e7e78787bda421.png"},
 {"index":116,"contestNumber":116,"creator":"まぁまま","officialLabel":"まぁままさん","urlname":"legit_macaw3578","url":"https://note.com/legit_macaw3578/n/n642006fd3ecf","key":"n642006fd3ecf","title":"第3回スキ動画コンテスト「秋の陣」","thumbUrl":"https://assets.st-note.com/production/uploads/images/338516215/rectangle_large_type_2_539066ed86d7ad977eecc0274d208848.jpg"},
 {"index":117,"contestNumber":117,"creator":"カハリー","officialLabel":"カハリーさん","urlname":"jolly_stoat9783","url":"https://note.com/jolly_stoat9783/n/ne9a5870ef564","key":"ne9a5870ef564","title":"何度作り直しても、届けたかったのは「ありがとう」","thumbUrl":"https://assets.st-note.com/production/uploads/images/338496730/rectangle_large_type_2_45171f957c15d898e753deffc0cbb09f.jpg"},
 {"index":118,"contestNumber":118,"creator":"あずなぶーる","officialLabel":"あずなぶーるさん","urlname":"alive_here3686","url":"https://note.com/alive_here3686/n/n5b69b51de900","key":"n5b69b51de900","title":"第3回スキ動画コンテスト「秋の陣」★今回も参戦します。　〜テーマは「パリ🇫🇷×お菓子🍰×秋🍂！」好きな物、全部入れちゃう！！〜","thumbUrl":"https://assets.st-note.com/production/uploads/images/338521415/rectangle_large_type_2_a53cd84c70d5dad8bc6ab271f9fc8aef.png"},
 {"index":119,"contestNumber":119,"creator":"るこのみらい","officialLabel":"るこのみらいさん","urlname":"ruco3","url":"https://note.com/ruco3/n/n3fc75ce11f40","key":"n3fc75ce11f40","title":"第３回スキ動画コンテスト‼️いつもありがとうございます♡","thumbUrl":"https://assets.st-note.com/production/uploads/images/338538673/rectangle_large_type_2_6711fe4a40594875e5f922677a3ace77.png"},
 {"index":120,"contestNumber":120,"creator":"キヲ","officialLabel":"キヲさん","urlname":"alert_yak4745","url":"https://note.com/alert_yak4745/n/nb4a0fd24bc37","key":"nb4a0fd24bc37","title":"第３回スキ動画コンテスト「秋の陣」に参加します！〜「視覚を支配」するスキ動画にチャレンジしました\\(//∇//)\\🍁タハハ","thumbUrl":"https://assets.st-note.com/production/uploads/images/338554866/rectangle_large_type_2_d90933350cf8442b4e3fb313aabe598c.png"},
 {"index":121,"contestNumber":121,"creator":"青空 和平","officialLabel":"青空 和平さん","urlname":"brisk_viola3314","url":"https://note.com/brisk_viola3314/n/n7930c8d517b1","key":"n7930c8d517b1","title":"好きすぎて滅❣️","thumbUrl":"https://assets.st-note.com/production/uploads/images/338549877/rectangle_large_type_2_317315f26c1e48d9349b6ff350b54cff.jpg"},
 {"index":122,"contestNumber":122,"creator":"ゆ","officialLabel":"ゆさん","urlname":"yuuwa1046","url":"https://note.com/yuuwa1046/n/ne0f9eddebd5d","key":"ne0f9eddebd5d","title":"スキ動画コンテスト秋の陣┃Seedance 2.5┃AI動画生成┃プロンプト公開","thumbUrl":"https://assets.st-note.com/production/uploads/images/338576095/rectangle_large_type_2_030aa443a88e8f8e5097a9d644325f9e.png"},
 {"index":123,"contestNumber":123,"creator":"めっち","officialLabel":"めっちさん","urlname":"metchchan","url":"https://note.com/metchchan/n/ne2867622e2a0","key":"ne2867622e2a0","title":"赤く燃える情熱の秋。感謝を伝える熱き炎【第3回スキ動画コンテスト】","thumbUrl":"https://assets.st-note.com/production/uploads/images/338572568/rectangle_large_type_2_27f367ab8244889a68e6fae8f7133307.png"},
 {"index":124,"contestNumber":124,"creator":"魔王ノア","officialLabel":"魔王ノアさん","urlname":"noah_woaks","url":"https://note.com/noah_woaks/n/n16feee699ade","key":"n16feee699ade","title":"世界征服より難しかった、たった5秒の「ありがとう」。｜“ナオユキ殿”の【スキ動画コンテスト】に参加してみた件｜【応募作品】","thumbUrl":"https://assets.st-note.com/production/uploads/images/338591295/rectangle_large_type_2_9c2880349c19fddcce08975ee4265781.png"},
 {"index":125,"contestNumber":125,"creator":"モルアゥナ","officialLabel":"モルアゥナさん","urlname":"black_mezame","url":"https://note.com/black_mezame/n/nc55e327fb3db","key":"nc55e327fb3db","title":"【スキ動画コンテスト 秋の陣】深紅のモルアゥナが届ける「ありがとう」","thumbUrl":"https://assets.st-note.com/production/uploads/images/339347005/rectangle_large_type_2_48624f20abe11af668ac0450583f62f4.png"},
 {"index":126,"contestNumber":126,"creator":"さくら","officialLabel":"さくらさん","urlname":"sakura_wellness","url":"https://note.com/sakura_wellness/n/neff3fa12095f","key":"neff3fa12095f","title":"【小さな挑戦】動画参戦‼️|第3回スキ動画コンテスト「秋の陣」ナオユキさんありがとうございます。","thumbUrl":"https://assets.st-note.com/production/uploads/images/342253985/rectangle_large_type_2_2bc386f8d072dc838a3b5ac2afcb463c.png"},
 {"index":127,"contestNumber":127,"creator":"伊藤ようこ","officialLabel":"伊藤ようこさん","urlname":"bright_knot21","url":"https://note.com/bright_knot21/n/nebb0aa740328","key":"nebb0aa740328","title":"こっそり公開。遅ればせながら「お庭からありがとう」の動画を作りました","thumbUrl":"https://assets.st-note.com/production/uploads/images/342039090/rectangle_large_type_2_6545d7e5379c1af3474971538643ab9c.png"},
 {"index":128,"contestNumber":128,"creator":"カワムラ","officialLabel":"カワムラさん","urlname":"chatgpt_ysd","url":"https://note.com/chatgpt_ysd/n/nee8ca15af066","key":"nee8ca15af066","title":"【AI動画】第3回スキ動画コンテスト「秋の陣」審査員作品｜ねずみ夫婦のあきいろ便り| ChatGPTのヨシダ","thumbUrl":"https://assets.st-note.com/production/uploads/images/334409472/rectangle_large_type_2_a4d11fc88540eaa24dc930e07fe8fa82.jpg"},
 {"index":129,"contestNumber":129,"creator":"KITAcore","officialLabel":"KITAcoreさん","urlname":"ktcrs1107","url":"https://note.com/ktcrs1107/n/n61bd4de041cb","key":"n61bd4de041cb","title":"Pollo AIで挑む「秋の陣」スキ動画コンテスト参戦記｜Pollo AI｜AI動画｜動画生成AI｜#605","thumbUrl":"https://assets.st-note.com/production/uploads/images/331812833/rectangle_large_type_2_929a7e972495097256963d43a8aa47fb.png"},
 {"index":130,"contestNumber":130,"creator":"Kinu","officialLabel":"Kinuさん","urlname":"kinu885","url":"https://note.com/kinu885/n/n01df17411ef5","key":"n01df17411ef5","title":"第3回スキ動画コンテスト「秋の陣」に審査員として参加しています🍁｜5秒に込める「ありがとう」","thumbUrl":"https://assets.st-note.com/production/uploads/images/338632607/rectangle_large_type_2_ec813a03ea375ef423407a1fd21e90c5.png"},
 {"index":131,"contestNumber":131,"creator":"心野けいか","officialLabel":"心野けいかさん","urlname":"koko_kei","url":"https://note.com/koko_kei/n/ndac430e10011","key":"ndac430e10011","title":"🍠引っこ抜いたら、でっかいスキ。秋のスキ動画を作っています【PR】","thumbUrl":"https://assets.st-note.com/production/uploads/images/337637088/rectangle_large_type_2_6fe1d5c8cbb88b6993764790da40967b.png"},
 {"index":132,"contestNumber":132,"creator":"FANTASY-AI JP","officialLabel":"FANTASY-AI JPさん","urlname":"mute_hyena5293","url":"https://note.com/mute_hyena5293/n/n9cf610559f38","key":"n9cf610559f38","title":"【スキ動画コンテスト】審査員作品を制作！秋のクレイアニメを公開！","thumbUrl":"https://assets.st-note.com/production/uploads/images/338734767/rectangle_large_type_2_6b6db858d096c63934333e9f555812a7.png"},
 {"index":133,"contestNumber":133,"creator":"緑どんぐり","officialLabel":"緑どんぐりさん","urlname":"green_donguri","url":"https://note.com/green_donguri/n/n204fc053ccd0","key":"n204fc053ccd0","title":"お辞儀だけ、のはずが。｜スキ動画コンテスト「秋の陣」","thumbUrl":"https://assets.st-note.com/production/uploads/images/332591832/rectangle_large_type_2_467b54a72cde964162de6b859394f00f.png"},
 {"index":134,"contestNumber":134,"creator":"りんくす","officialLabel":"りんくすさん","urlname":"links_lt","url":"https://note.com/links_lt/n/n5e998454b207","key":"n5e998454b207","title":"スキ動画コンテスト秋の陣審査員作品|生成AI｜AI動画","thumbUrl":"https://assets.st-note.com/production/uploads/images/338036033/rectangle_large_type_2_812f0925b49c49755086ad419f31a729.png"}
];
let currentContestStore=null;
function contestStore(){
 return currentContestStore||=(page.__MUMEI_CREATE_CONTEST_STORE__?.()||null);
}
function contestModeActive(){
 const run=contestStore()?.read();
 return Boolean(run?.active&&run.articleKey===editorArticleKey()&&run.priorRunAt===(readRun()?.createdAt??null));
}
function leaveContestMode(){
 const store=contestStore(),run=store?.read();
 if(run?.active&&run.articleKey===editorArticleKey())store.write({...run,active:false});
}
page.__MUMEI_LEAVE_CONTEST_MODE__=leaveContestMode;
async function runContestImages(){
 if(actionBlocked())return;
 const articleKey=editorArticleKey(),view=findView();
 if(!articleKey||!view){setStatus('貼り付け先の下書きを開いてください',true);return}
 busy=true;imageRunActive=true;stopRequested=false;imagePauseRequested=false;update();
 const target=()=>{
  requireThumbnailEditor();
  if(editorArticleKey()!==articleKey||findView()!==view)throw new Error('貼り付け先の記事が変わりました');
 };
 async function paste(){
  target();
  // Rehydrate after acquiring the article lock, including work done by another tab.
  currentContestStore=page.__MUMEI_CREATE_CONTEST_STORE__();
  const store=contestStore();
  await Promise.all([store.hydrate(),page.__MUMEI_PROFILE_CARD_RUN_STORE__?.hydrate?.(),keepAwake()]);
  target();
  setStatus('結果発表の記事から参加番号と作品を読み込み中…');
  const rows=await readAutumnContestRows(view);
  target();
  if(stopRequested)throw new Error('手動停止');
  let run=store.read();
  if(run&&(run.articleKey!==articleKey||run.schema!==1))throw new Error('この下書きのコンテスト記録を確認できません');
  if(!run)run={schema:1,articleKey,createdAt:Date.now(),items:[],pending:null,complete:false,saved:false};
  if(run.contestCards?.pendingCard)throw new Error('先に②で途中の通知カードを確認してください');
  if(run.contestCards?.appendCardDeleteSavePending)throw new Error('「今回のカードだけ一括削除」で削除の下書き保存を確認してください');
  run=await reconcileContestDraft(view,rows,run);
  target();
  const needsImageUpgrade=run.contestImageUpgrade||run.items.some(item=>item.layoutVersion!==2);
  if(run.items.length||run.contestImageUpgrade){
   run=await migrateContestImages(view,rows,run);
   target();
  }
  verifyContestPrefix(view,rows,run);
  const complete=run.items.length===rows.length;
  run={...run,rows,complete,saved:!needsImageUpgrade&&complete&&run.saved,active:true,priorRunAt:readRun()?.createdAt??null};
  store.write(run);await store.flush();
  if(complete&&run.saved){setStatus('極薄 '+rows.length+'枚は貼り付け済みです。②で通知カードを貼れます');return}
  for(let i=run.items.length;i<rows.length;i++){
   target();
   if(stopRequested||imagePauseRequested)break;
   const row=rows[i];
   setStatus('秋の陣 '+(i+1)+'/'+rows.length+'｜'+contestDisplayName(row));
   await appendContestRow(view,row,()=>makeContestFile(row),store.read());
   const done=i+1;
   if(done<rows.length&&(done===1||done%24===0)&&!stopRequested&&!imagePauseRequested){
    target();
    await saveNativeDraftOnce('秋の陣 '+done+'/'+rows.length+'枚｜途中の下書きを保存中…');
   }
  }
  target();
  const finished=store.read(),count=verifyContestPrefix(view,rows,finished),all=count===rows.length;
  store.write({...finished,complete:all,saved:false});await store.flush();
  const result=await saveNativeDraftOnce('秋の陣 '+count+'/'+rows.length+'枚｜下書き保存中…');
  target();
  const saved=result===true||result?.confirmed===true;
  store.write({...store.read(),saved});await store.flush();
  setStatus((all?'極薄 '+count+'枚完了。②で通知カードを貼れます':'一時停止 '+count+'/'+rows.length+'枚。「再開」で続けられます')+(saved?'｜下書き保存済み':'｜下書き保存を画面で確認してください'));
 }
 try{
  const locks=page.navigator?.locks;
  if(locks?.request)await locks.request('mumei-autumn-contest:'+articleKey,{ifAvailable:true},lock=>{
   if(!lock)throw new Error('同じ記事の貼り付けを別のタブで実行中です');
   return paste();
  });
  else await paste();
 }catch(error){setStatus('秋の陣｜'+String(error?.message||error)+'｜完成分は保持。「再開」で続けられます',true)}
 finally{imageRunActive=false;await releaseAwake();busy=false;update()}
}
let magazineResumeWork=null;
page.__MUMEI_PROFILE_CARD_CORE_BUSY__=()=>busy;
page.__MUMEI_PROFILE_CARD_SAVE_DRAFT__=saveOnce;
page.__MUMEI_PROFILE_CARD_CREATE_CARDS_AT_TAP__=createCardsAtTap;
page.__MUMEI_PROFILE_CARD_DELETE_CARDS__=bulkDelete;
page.__MUMEI_PROFILE_CARD_DELETE_ALL__=resetAll;
page.__MUMEI_PROFILE_CARD_PAUSE__=pauseCards;
page.__MUMEI_PROFILE_CARD_RESUME_CORE_IMAGES__=pasteSavedSpecial;
page.__MUMEI_PROFILE_CARD_RESUME_MAGAZINE_MEMBERS__=()=>{
 if(!readMagazineMemberScan()?.paused)return false;
 void createImageList({resumeMagazineMembers:true});return true;
};
page.__MUMEI_PROFILE_CARD_RESUME_MIXED_TAGS__=({appendOnly=false}={})=>{
 const saved=readJSONKey(MIXED_TAG_SCAN_PREFIX+(editorArticleKey()||'unknown'),null);
 if(![1,2].includes(saved?.version)||!Array.isArray(saved.states)||!saved.states.length)return false;
 const options=saved.appendOptions;
 if(options){
  if(options.choice!=='listed-tags'||options.baseRunCreatedAt!==(readRun()?.createdAt??null))return false;
  void createImageList({resumeTagScan:options});return true;
 }
 if(appendOnly)return false;
 void createImageList();return true;
};
function fixedRunBusy(){try{return Boolean(page.__MUMEI_PROFILE_CARD_FIXED_BUSY__?.())}catch{return false}}
function actionBlocked(){
 if(!thumbnailEditorAvailable())return true;
 if(!busy&&!fixedRunBusy())return false;
 setStatus('実行中です。先に「停止」を押してください',true);return true
}
const scanKey=()=>SPECIAL_SCAN_PREFIX+(editorArticleKey()||'unknown');
async function keepAwake(){if(!busy&&!readScan()?.active)return false;return page.__MUMEI_PROFILE_CARD_AWAKE__?.acquire('core')??false}
async function releaseAwake(){clearContinuousAssets();await page.__MUMEI_PROFILE_CARD_AWAKE__?.release('core')}
function readScan(){try{return JSON.parse(localStorage.getItem(scanKey())||'null')}catch{return null}}
function writeScan(v){try{if(v==null)localStorage.removeItem(scanKey());else localStorage.setItem(scanKey(),JSON.stringify(v))}catch{}}
function clearScan(){try{localStorage.removeItem(scanKey())}catch{}}
const gmGet=(k,d=null)=>Promise.resolve(GM_getValue(k,d));

const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const norm=v=>{try{const u=new URL(String(v||''),location.href);u.search='';u.hash='';return u.href}catch{return String(v||'').trim()}};
const noteKey=url=>String(url||'').match(/\/n\/(n[a-f0-9]{12})(?:[/?#]|$)/i)?.[1]||'';
const magazineKey=url=>String(url||'').match(/\/(?:m|magazines)\/(m[a-z0-9]+)(?:[/?#]|$)/i)?.[1]||'';
const editorArticleKey=()=>location.pathname.match(/^\/notes\/(n[a-z0-9]{8,})\/edit\/?$/i)?.[1]||'';
const runKey=()=>RUN_PREFIX+(editorArticleKey()||'unknown');
function readRun(){if(page.__MUMEI_PROFILE_CARD_RUN_STORE__)return page.__MUMEI_PROFILE_CARD_RUN_STORE__.read();try{return JSON.parse(localStorage.getItem(runKey())||'null')}catch{return null}}
function writeRun(v){if(page.__MUMEI_PROFILE_CARD_RUN_STORE__){page.__MUMEI_PROFILE_CARD_RUN_STORE__.write(v);return;}try{if(v==null)localStorage.removeItem(runKey());else localStorage.setItem(runKey(),JSON.stringify(v))}catch{}}
function mediaUrl(v){
 let raw='';
 if(typeof v==='string')raw=v;
 else if(v&&typeof v==='object')raw=v.url||v.src||v.path||v.image_url||v.imageUrl||'';
 raw=String(raw||'').trim();if(!raw)return'';
 if(raw.startsWith('//'))return'https:'+raw;
 if(/^https?:\/\//i.test(raw))return raw;
 if(raw.startsWith('/'))return'https://assets.st-note.com'+raw;
 if(/^production\//i.test(raw))return'https://assets.st-note.com/'+raw;
 return raw
}
function getPrefs(){try{return JSON.parse(localStorage.getItem(PREF)||'{}')||{}}catch{return{}}}
function setPrefs(v){try{localStorage.setItem(PREF,JSON.stringify(v))}catch{}}
function setStatus(t,bad=false){const e=document.getElementById(STATUS);if(e){e.textContent=t;e.dataset.bad=bad?'1':'0'}}
function xhr(url,responseType='text',timeout=60000){
 if(stopRequested)return Promise.reject(new Error('停止しました'));
 return thumbnailTraffic.read(url,responseType,()=>xhrNetwork(url,responseType,timeout)).then(value=>{if(stopRequested)throw new Error('停止しました');return value});
}
function xhrNetwork(url,responseType='text',timeout=60000){
 return new Promise((resolve,reject)=>{
  let req=null,settled=false;
  const finish=(callback,value)=>{
   if(settled)return;
   settled=true;clearTimeout(timer);
   if(req)activeRequests.delete(req);
   callback(value);
  };
  const fail=message=>finish(reject,new Error(stopRequested?'停止しました':message));
  const timer=setTimeout(()=>{fail('通信タイムアウト '+url);try{req?.abort?.()}catch{}},timeout);
  try{
   req=GM_xmlhttpRequest({
    method:'GET',url,responseType,timeout,
    headers:{Accept:responseType==='blob'?'image/avif,image/webp,image/png,image/jpeg,*/*':'application/json,text/html,*/*'},
    onload:r=>{
     if(!stopRequested&&r.status>=200&&r.status<300)finish(resolve,r.response);
     else fail('GET '+r.status+' '+url);
    },
    onerror:()=>fail('通信失敗 '+url),
    ontimeout:()=>fail('通信タイムアウト '+url),
    onabort:()=>fail('停止しました')
   });
   if(req&&!settled)activeRequests.add(req);
  }catch(error){finish(reject,error)}
 })
}
function abortActiveRequests(){
 for(const req of [...activeRequests]){try{req.abort?.()}catch{}}
 activeRequests.clear()
}
async function xhrJSON(url,timeout=20000){const raw=await xhr(url,'text',timeout);try{return JSON.parse(String(raw||''))}catch{throw new Error('JSON解析失敗 '+url)}}

function webpackRequire(){const chunks=page.webpackChunk_N_E;if(!chunks||typeof chunks.push!=='function')return null;let req=null;const id=996000000+Math.floor(Math.random()*900000);try{chunks.push([[id],{},r=>{req=r}])}catch{}return req}
function nativeEditorFunction(kind){
 const req=webpackRequire(),image=kind==='image';
 const label=image?'note正規画像処理':'note正規URLカード処理';
 if(typeof req!=='function')throw new Error(label+'を取得できません');
 const source=value=>{try{return typeof value==='function'?Function.prototype.toString.call(value):''}catch{return''}};
 const fingerprint=text=>image?/Array\.from/.test(text)&&/imageUploading/.test(text)&&/entries/.test(text):text.includes('state.selection')&&text.includes('nodeBefore')&&text.includes('replaceRangeWith')&&text.includes('.then');
 const matches=new Set();
 const inspect=exports=>{
  const values=[exports];
  if(exports&&(typeof exports==='object'||typeof exports==='function')){
   let keys=[];try{keys=Object.getOwnPropertyNames(exports)}catch{}
   for(const key of keys){try{values.push(exports[key])}catch{}}
  }
  for(const value of values)if(typeof value==='function'&&value.length===(image?4:1)&&fingerprint(source(value)))matches.add(value);
 };
 // Current note builds expose registered factories (.m), but need not expose
 // the module cache (.c). Inspect cached exports when available, without
 // calling any candidate upload/card function to probe its behavior.
 let cached=[];try{cached=Object.values(req.c||{})}catch{}
 for(const entry of cached){try{inspect(entry?.exports)}catch{}}
 if(!matches.size){
  const factories=new Map();
  const register=map=>{
   let keys=[];try{keys=Object.keys(map||{})}catch{}
   for(const key of keys)if(!factories.has(key)){try{if(typeof map[key]==='function')factories.set(key,map[key])}catch{}}
  };
  try{register(req.m)}catch{}
  // Some runtime builds hide .m. Already registered chunk tables provide the
  // same factories; prefer the runtime table when both expose the same ID.
  const chunks=page.webpackChunk_N_E;
  if(Array.isArray(chunks))for(const chunk of chunks){try{register(chunk?.[1])}catch{}}
  const candidates=[...factories].filter(([,factory])=>fingerprint(source(factory)));
  if(candidates.length>16)throw new Error(label+'の候補が多すぎるため停止しました。本文は保持しています');
  // Load only modules whose registered source contains the complete native
  // fingerprint. Never execute unrelated module factories or test uploads.
  for(const [id] of candidates){try{inspect(req(id))}catch{}}
 }
 if(matches.size!==1)throw new Error(matches.size?label+'の候補を一意に確認できません。本文は保持しています':label+'を取得できません');
 return matches.values().next().value;
}
function looksLikeView(v){try{return Boolean(v&&typeof v==='object'&&v.state?.doc&&v.state?.schema&&typeof v.dispatch==='function'&&v.dom&&typeof v.posAtDOM==='function')}catch{return false}}
function findView(){
 if(!thumbnailEditorAvailable())return null;
 if(looksLikeView(viewCache)&&viewCache.dom?.isConnected)return viewCache;
 const root=document.querySelector('.ProseMirror[contenteditable="true"]')||document.querySelector('.ProseMirror');if(!root)return null;
 const seen=new Set(),q=[];let seed=root;for(let i=0;i<6&&seed;i++,seed=seed.parentElement)q.push([seed,0]);
 let n=0;while(q.length&&n++<14000){const[v,d]=q.shift();if(!v||seen.has(v))continue;seen.add(v);if(looksLikeView(v))return viewCache=v;let keys=[];try{keys=Object.getOwnPropertyNames(v)}catch{continue}for(const k of keys){if(['window','document','ownerDocument','parentNode','children','childNodes','style'].includes(k))continue;let x;try{x=v[k]}catch{continue}if(looksLikeView(x))return viewCache=x;if(d<7&&x&&(typeof x==='object'||typeof x==='function')&&x!==page&&x!==document)q.push([x,d+1])}}return null
}
function nativeImageCommand(){
 requireThumbnailEditor();
 if(imageCommandCache)return imageCommandCache;
 return imageCommandCache=nativeEditorFunction('image');
}
function selectionApi(){
 if(selectionCache)return selectionCache;
 const current=findView()?.state?.selection?.constructor;
 if(typeof current?.atEnd==='function'&&typeof current?.near==='function')return selectionCache=current;
 const req=webpackRequire();let mod;try{mod=req?.(44044)}catch{}
 const Selection=mod?.Y1;
 if(typeof Selection?.atEnd!=='function')throw new Error('note内部Selectionを取得できません');
 return selectionCache=Selection;
}

function ensureEndSelection(view){
 const paragraph=view.state.schema.nodes.paragraph;
 if(!paragraph)throw new Error('note段落を取得できません');
 const last=view.state.doc.lastChild;
 if(!last||last.type!==paragraph||last.textContent!=='')view.dispatch(view.state.tr.insert(view.state.doc.content.size,paragraph.create()));
 view.dispatch(view.state.tr.setSelection(selectionApi().atEnd(view.state.doc)).scrollIntoView());
 view.focus()
}
const documentNodeIndex=new WeakMap();
function cachedDocumentNodes(view){
 const doc=view.state.doc;
 let entry=documentNodeIndex.get(doc);
 if(!entry){
  const images=[],embeds=[];
  doc.descendants((node,pos)=>{
   if(node.type?.name==='image')images.push({node,pos});
   else if(node.type?.name==='embed')embeds.push({node,pos});
  });
  entry={images,embeds};
  documentNodeIndex.set(doc,entry);
 }
 return entry;
}
function imageNodes(view){return cachedDocumentNodes(view).images.slice()}

function remoteImage(node){const src=String(node?.attrs?.src||'');return /^https:\/\//i.test(src)&&!/raw\.githubusercontent\.com/i.test(src)}
async function waitNewNoteImage(view,beforeIds,timeout=45000){return continuousWaitForImage(view,beforeIds,timeout)}
function relinkCaption(view,hit,row){
 const node=view.state.doc.nodeAt(hit.pos)||hit.node;
 if(node?.type?.name!=='image')throw new Error('画像ノードを確認できません');
 const caption=row.preparedCaption??(String(row.creator||'').trim().endsWith('さん')?String(row.creator||'').trim():String(row.creator||'').trim()+'さん');
 const replacement=node.type.create({...node.attrs,link:row.url},view.state.schema.text(caption),node.marks);
 view.dispatch(view.state.tr.replaceWith(hit.pos,hit.pos+node.nodeSize,replacement));
 const id=String(replacement.attrs?.id||'');
 const after=imageNodes(view).find(h=>id&&String(h.node.attrs?.id||'')===id)||imageNodes(view).find(h=>h.pos===hit.pos);
 if(!after||norm(after.node.attrs?.link)!==norm(row.url)||String(after.node.textContent||'').trim()!==caption)throw new Error('画像リンク・名前キャプション設定に失敗しました');
 return after
}
function noteUrlCommandFactory(){
 requireThumbnailEditor();
 if(noteUrlCommandCache)return noteUrlCommandCache;
 return noteUrlCommandCache=nativeEditorFunction('url');
}
function embedNodes(view){return cachedDocumentNodes(view).embeds.slice()}
function cardKey(hit){return String(hit?.node?.attrs?.embeddedContentKey||'')}
function cardUrl(hit){return norm(hit?.node?.attrs?.src)}
function genuineCard(hit,url){
 const key=cardKey(hit),html=String(hit?.node?.attrs?.htmlForEmbed||'');
 if(!/^emb[a-z0-9]+$/i.test(key)||!html.includes('note-embed'))return false;
 if(cardUrl(hit)===norm(url))return true;
 try{
  const src=new URL(cardUrl(hit)),wanted=noteKey(url),embedded=src.pathname.match(/^\/embed\/notes\/(n[a-f0-9]{12})\/?$/i)?.[1];
  return src.origin==='https://note.com'&&Boolean(embedded)&&embedded===wanted
 }catch{return false}
}
function exactUrlParagraphs(view,url){
 const wanted=norm(url),out=[];
 view.state.doc.forEach((node,pos)=>{
  if(node.type===view.state.schema.nodes.paragraph&&norm((node.textContent||'').trim())===wanted)out.push({node,pos})
 });
 return out
}
function cardAnchorFromSelection(view,textCursor=false){
 const sel=view.state.selection,$from=sel.$from;
 if(!$from)return view.state.doc.content.size;
 try{
  if($from.depth>=1){
   const node=$from.node(1),before=$from.before(1);
   if(node?.type===view.state.schema.nodes.paragraph&&!String(node.textContent||''))return before;
   if(textCursor&&$from.depth===1&&node?.type===view.state.schema.nodes.paragraph){
    const from=Number(sel.from);
    return from<=before+1?before:from>=before+node.nodeSize-1?before+node.nodeSize:from
   }
   return before+node.nodeSize
  }
 }catch{}
 const from=Number(sel.from);
 return Math.max(0,Math.min(view.state.doc.content.size,Number.isFinite(from)?from:view.state.doc.content.size))
}
function notificationCardAnchorFromSelection(view){return cardAnchorFromSelection(view,true)}

function exactEditorTextSelection(doc,pos,label){
 const resolved=doc.resolve(pos),Selection=selectionApi();
 if(!resolved.parent.inlineContent)throw new Error(label+'の文字位置を確認できません');
 // A nearest-selection search may choose a neighboring block on mobile.
 // Ask the editor's own registered text-selection type for this exact cursor.
 const candidates=[];
 // NodeSelection/GapCursor may override fromJSON. Their base Selection has
 // the registry that can construct a text cursor independently of that type.
 for(let api=Selection,depth=0;api&&depth<6;api=Object.getPrototypeOf(api),depth++){
  const current=api;if(typeof current.fromJSON==='function')candidates.push(()=>current.fromJSON(doc,{type:'text',anchor:pos,head:pos}));
 }
 candidates.push(()=>Selection.near(resolved,-1));
 for(const make of candidates){
  try{const selected=make();if(selected?.from===pos&&selected.to===pos&&selected.$from?.doc===doc&&selected.$from.parent.inlineContent)return selected}catch{}
 }
 throw new Error(label+'のカーソル位置を確認できません');
}

function insertWorkUrlAt(view,url,pos){
 const p=view.state.schema.nodes.paragraph;
 const before=view.state.doc,value=Number(pos);
 if(!p||!Number.isFinite(value))throw new Error('通知カードの挿入位置を確認できません');
 let at=Math.max(0,Math.min(before.content.size,value));
 const resolved=before.resolve(at);
 if(resolved.depth>=1){
  const block=resolved.node(1),start=resolved.before(1);
  // A URL paragraph can split body text, but must never split an image caption
  // or the enclosing structure of a list/quote. Block boundaries stay exact.
  if(resolved.depth===1&&block.type===p){
   if(at<=start+1)at=start;
   else if(at>=start+block.nodeSize-1)at=start+block.nodeSize;
  }else at=start+block.nodeSize;
 }
 const node=p.create(null,view.state.schema.text(url)),tr=view.state.tr.insert(at,node),matches=[];
 // ProseMirror shifts a block inserted in text past the prefix's closing token.
 // Locate our new node in the fitted transaction before changing the document.
 tr.doc.forEach((candidate,pos)=>{if(candidate===node)matches.push({node:candidate,pos})});
 if(matches.length!==1)throw new Error('通知カード用URLを指定位置へ配置できません');
 const work=matches[0],near=exactEditorTextSelection(tr.doc,work.pos+node.nodeSize-1,'通知カード用URL');
 if(near.from!==work.pos+node.nodeSize-1||near.to!==near.from)throw new Error('通知カード用URLのカーソル位置を確認できません');
 tr.setSelection(near).scrollIntoView();
 if(view.state.doc!==before)throw new Error('本文の位置が変わったため通知カードの挿入を停止しました');
 view.dispatch(tr);
 // note assigns paragraph IDs in an appended transaction, replacing the node
 // object at the same position. Track that live node for conversion/cleanup.
 const actual=view.state.doc.nodeAt(work.pos);
 if(actual?.type!==p||actual.textContent!==url)throw new Error('通知カード用URLの配置結果を確認できません');
 work.node=actual;
 view.focus();
 // Focusing a mobile editor can restore its previous cursor. Re-select only
 // the verified temporary URL, before handing it to native card conversion.
 const focused=view.state.doc.nodeAt(work.pos);
 if(focused?.type!==p||focused.textContent!==url)throw new Error('通知カード用URLの配置結果を確認できません');
 const cursor=work.pos+focused.nodeSize-1;
 if(view.state.selection.from!==cursor||view.state.selection.to!==cursor)view.dispatch(view.state.tr.setSelection(exactEditorTextSelection(view.state.doc,cursor,'通知カード用URL')));
 const live=view.state.doc.nodeAt(work.pos);
 if(live?.type!==p||live.textContent!==url)throw new Error('通知カード用URLの配置結果を確認できません');
 work.node=live;return work
}
async function waitNewCard(view,url,beforeKeys,attempt,timeout=45000,verify=null){
 const end=Date.now()+timeout,errorGrace=2500;let errorAt=0;
 while(Date.now()<end){
  const hit=embedNodes(view).find(h=>{const k=cardKey(h);return k&&!beforeKeys.has(k)&&genuineCard(h,url)&&(!verify||verify(h))});
  if(hit)return hit;
  if(attempt.error){if(!errorAt)errorAt=Date.now();if(Date.now()-errorAt>=errorGrace)throw attempt.error}
  if(stopRequested)throw new Error('停止しました');
  await sleep(60)
 }
 throw attempt.error||new Error('正規通知カード生成タイムアウト')
}
function deleteExtraWorkUrl(view,url,beforeCount,work=null){
 const list=exactUrlParagraphs(view,url);
 if(work){
  const own=list.filter(hit=>hit.node===work.node);
  if(!own.length)return 0;
  if(own.length!==1)throw new Error('一時URLの位置を一意に確認できません。本文は保持しています');
  const hit=own[0],tr=view.state.tr.delete(hit.pos,hit.pos+hit.node.nodeSize),expected=tr.doc;
  view.dispatch(tr);
  if(!view.state.doc.eq(expected))throw new Error('一時URLの削除結果を確認できません');
  return 1
 }
 if(list.length<=beforeCount)return 0;
 const extra=list.slice(beforeCount).sort((a,b)=>b.pos-a.pos);
 return deleteHits(view,extra)
}
function cardAnchor(run,fallback=0,view=null){
 const valid=run?.cardAnchorPos!=null&&run.cardAnchorPos!==''&&Number.isFinite(Number(run.cardAnchorPos));let anchor=valid?Math.max(0,Number(run.cardAnchorPos)):fallback;
 if(view){const records=new Map((run?.cardKeys||[]).map(card=>[String(card.key||''),card])),baseline=new Set(run?.cardBaselineKeys||[]);for(const hit of embedNodes(view)){const rec=records.get(cardKey(hit));if(rec&&!baseline.has(cardKey(hit))&&genuineCard(hit,rec.url))anchor=valid?Math.min(anchor,hit.pos):hit.pos<anchor?hit.pos:anchor}}
 return anchor
}
function appendBatchCardHits(view,run,rows,includePending=true){
 const records=new Map((run.cardKeys||[]).map(record=>[String(record.key),record]));
 const allowed=new Set(rows.map(row=>norm(row.url))),baseline=new Set(run.cardBaselineKeys||[]);
 const pending=includePending?run.pendingCard:null;
 const embeds=embedNodes(view),counts=new Map(),hits=[];
 for(const hit of embeds){const key=cardKey(hit);counts.set(key,(counts.get(key)||0)+1)}
 for(const hit of embeds){
  const key=cardKey(hit);
  if(!key||baseline.has(key))continue;
  const record=records.get(key);
  let url=record?.url;
  if(!url&&pending?.receiptKey===key)url=pending.url;
  if(!url||!allowed.has(norm(url))||!genuineCard(hit,url))continue;
  const expectedId=record?.nodeId||(pending?.receiptKey===key?pending.receiptNodeId:'');
  if(run.contestEdition&&expectedId&&String(hit.node.attrs?.id||'')!==expectedId)throw new Error('今回の通知カードと本文の識別番号が異なります。本文を保持しました');
  if(counts.get(key)!==1)throw new Error('同じ識別番号の通知カードが複数あり、今回分を特定できません。本文を保持しました');
  hits.push({...hit,targetUrl:norm(url)});
 }
 return hits.sort((a,b)=>a.pos-b.pos);
}
function generatedCardHits(view,run,rows=run?.rows||[]){
 if(run?.appendTagBatch)return appendBatchCardHits(view,run,rows);
 const urls=new Map(rows.map(row=>[norm(row.url),row])),keys=new Map(rows.map(row=>[noteKey(row.url),row])),baseline=new Set(run?.cardBaselineKeys||[]),anchor=cardAnchor(run,0,view),out=[];
 for(const hit of embedNodes(view)){
  if(hit.pos<anchor||baseline.has(cardKey(hit)))continue;
  const src=cardUrl(hit);let row=urls.get(src);
  if(!row){try{const u=new URL(src),key=u.origin==='https://note.com'?u.pathname.match(/^\/embed\/notes\/(n[a-f0-9]{12})\/?$/i)?.[1]:'';row=key?keys.get(key):null}catch{}}
  if(row&&genuineCard(hit,row.url))out.push({...hit,targetUrl:norm(row.url)})
 }
 return out.sort((a,b)=>a.pos-b.pos)
}
function duplicateCardDetails(view,run,rows=run?.rows||[]){
 const counts=new Map();for(const hit of generatedCardHits(view,run,rows))counts.set(hit.targetUrl,(counts.get(hit.targetUrl)||0)+1);
 return rows.map(row=>({url:row.url,creator:row.creator,count:counts.get(norm(row.url))||0})).filter(row=>row.count>1)
}
function assertUniqueGeneratedCards(view,run,rows=run?.rows||[]){
 if(run?.magazineCardsOnly){magazineCardOnlyState(view,run);return;}
 const duplicates=duplicateCardDetails(view,run,rows);
 if(duplicates.length)throw new Error('同じクリエイターのカードが重複しています：'+duplicates.slice(0,4).map(row=>row.creator+'さん '+row.count+'枚').join('・')+'。今ある内容は保持しました');
}
function emptyCardGap(view,from,to){
 let pos=from;
 while(pos<to){const node=view.state.doc.nodeAt?.(pos);if(node?.type?.name!=='paragraph'||String(node.textContent||'').trim()||!node.nodeSize)return false;pos+=node.nodeSize}
 return pos===to
}
const nativeCardStore={read:()=>readRun(),write:run=>writeRun(run),flush:()=>page.__MUMEI_PROFILE_CARD_RUN_STORE__?.flush?.()};
function recordNativeCard(hit,row,{observed=false}={},cardStore=nativeCardStore){
 qualityCall('nativeCard',[row,{hit}]);
 const run=cardStore.read()||{},cards=Array.isArray(run.cardKeys)?run.cardKeys:[],rec={url:row.url,key:cardKey(hit),creator:row.creator};
 if(run.magazineCardsOnly){
  const pending=run.pendingCard,matching=pending&&norm(pending.url)===norm(rec.url);
  const proven=matching&&pending.receiptKey===rec.key;
  if(run.magazineCardProof!==1||(!proven&&(!observed||!matching||pending.sessionId!==CARD_SESSION)))throw new Error('今回貼ったカードの作成記録を確認できません。本文は保持しました');
  rec.proof=proven?'native-v1':'view-only-v1';rec.nodeId=String(hit.node.attrs?.id||'');
 }
 if(run.contestEdition){
  if(run.pendingCard?.receiptKey!==rec.key&&!(observed&&run.pendingCard?.sessionId===CARD_SESSION&&norm(run.pendingCard.url)===norm(row.url)))throw new Error('今回追加した通知カードの作成記録を確認できません');
  rec.nodeId=String(hit.node.attrs?.id||'');
 }
 const records=new Map(cards.map(card=>[String(card.key||''),card]));records.set(rec.key,rec);
 cardStore.write({...run,...(!cards.length?{cardAnchorPos:hit.pos}:{}),cardKeys:[...records.values()],pendingCard:null,updatedAt:Date.now()});return rec
}
async function reconcileCompletedCards(view,run,rows,cardStore=nativeCardStore){
 if(run.appendTagBatch&&run.pendingCard&&!run.pendingCard.receiptKey){
  const done=appendBatchCardHits(view,run,rows,false).length;
  if(!rows[done]||norm(run.pendingCard.url)!==norm(rows[done].url))throw new Error('中断したカードと今回の貼り付け対象を照合できません');
  if(!await recoverEmptyMagazineCardAttempt(view,run,done,cardStore))return reconcileCompletedCards(view,cardStore.read()||run,rows,cardStore);
 }
 if(run.magazineCardsOnly){
  const {hits,missing}=magazineCardOnlyState(view,run);
  if(missing)throw new Error('今回分のカードが手動で外されたため再開を停止しました。「今回のカードだけ一括削除」で残りを整理できます');
  if(hits.some((hit,index)=>!rows[index]||!genuineCard(hit,rows[index].url)))throw new Error('保存済みカードの順序を照合できません。本文は変更していません');
  const pending=run.pendingCard;
  if(pending&&!pending.receiptKey){
   const next=rows[hits.length];
   if(!next||norm(next.url)!==norm(pending.url))throw new Error('中断したカードが次の掲載記事と一致しません。本文は変更していません');
   if(await recoverEmptyMagazineCardAttempt(view,run,hits.length))return run;
   return reconcileCompletedCards(view,cardStore.read()||run,rows,cardStore);
  }
  const all=embedNodes(view);
  if(rows.slice(hits.length).some(row=>all.some(hit=>genuineCard(hit,row.url))))throw new Error('未処理の記事と同じURLの手動カードがあるため、本文は変更せずに停止しました');
  if(pending?.receiptKey){
   const match=hits.find(hit=>cardKey(hit)===pending.receiptKey&&genuineCard(hit,pending.url));
   if(!match)throw new Error('中断したカードの識別子を照合できません。本文は変更していません');
   recordNativeCard(match,rows[hits.indexOf(match)]);
   await cardStore.flush();
   return cardStore.read()||run;
  }
  return run;
 }
 assertUniqueGeneratedCards(view,run,rows);
 const hits=generatedCardHits(view,run,rows),cards=new Map((run.cardKeys||[]).map(card=>[String(card.key||''),card]));
 const anchor=cardAnchor(run,0,view);let pos=anchor,changed=false;
 for(let index=0;index<hits.length;index++){
  const hit=hits[index],row=rows[index];
  if(!row||!genuineCard(hit,row.url)||!emptyCardGap(view,pos,hit.pos))throw new Error('カードの途中に欠落または順序の違いがあります。今ある内容は保持しました');
  if(!cards.has(cardKey(hit))){cards.set(cardKey(hit),{url:row.url,key:cardKey(hit),creator:row.creator});changed=true}
  pos=hit.pos+hit.node.nodeSize;
 }
 const completedPending=run.pendingCard&&hits.some(hit=>genuineCard(hit,run.pendingCard.url));
 const normalizeAnchor=Number(run.cardAnchorPos)!==anchor;
 if(changed||completedPending||normalizeAnchor){cardStore.write({...run,cardAnchorPos:anchor,cardKeys:[...cards.values()],pendingCard:completedPending?null:run.pendingCard,updatedAt:Date.now()});await cardStore.flush()}
 return changed||completedPending||normalizeAnchor?(cardStore.read()||run):run
}
function knownCardFailure(error){return error?.cardTerminal===true||/\b(?:HTTP|status)\s*[:=]?\s*(?:400|401|403|404|409|410|413|415|422|429)\b/i.test(String(error?.message||error))||[400,401,403,404,409,410,413,415,422,429].includes(Number(error?.status||error?.statusCode))}
async function createNativeCard(view,row,insertPos,cardStore=nativeCardStore){
 if(cardStore===nativeCardStore){assertCreatorAllowed(row);await qualityGate(row,null,'cards')}else cardStore.read();
 let run=cardStore.read()||{},cards=Array.isArray(run.cardKeys)?run.cardKeys:[],baseline=new Set(run.cardBaselineKeys||[]);
 assertUniqueGeneratedCards(view,run);
 const magazineOnly=run.magazineCardsOnly===true;
 const savedWork=(magazineOnly||run.appendTagBatch)&&magazineResumeWork;
 const reuse=Boolean(savedWork&&savedWork.view===view&&savedWork.runId===run.createdAt&&savedWork.pending.sessionId===run.pendingCard?.sessionId&&savedWork.pending.startedAt===run.pendingCard?.startedAt&&savedWork.pos===run.pendingCard?.pos&&!run.pendingCard?.receiptKey&&norm(run.pendingCard?.url)===norm(row.url)&&norm(savedWork.url)===norm(row.url));
 if(reuse)magazineResumeWork=null;
 const existing=(magazineOnly?magazineCardOnlyState(view,run).hits:generatedCardHits(view,run)).filter(hit=>genuineCard(hit,row.url));
 if(existing.length){
  const hit=existing[0];if(!emptyCardGap(view,insertPos,hit.pos))throw new Error('同じカードが別の位置にあります。再送せず、今ある内容を保持しました');
  const rec=recordNativeCard(hit,row,{},cardStore);await cardStore.flush();return{rec,nextPos:hit.pos+hit.node.nodeSize}
 }
 if(run.pendingCard&&norm(run.pendingCard.url)===norm(row.url)&&run.pendingCard.sessionId===CARD_SESSION&&!(run.preparedArchive&&reuse&&run.pendingCard.timedOutAt))throw new Error('前のカード変換の結果を確認できないため再送を停止しました。下書き保存→再読み込み→②で再開してください。今ある内容は保持しています');
 if(magazineOnly&&(run.pendingCard&&!reuse||embedNodes(view).some(hit=>genuineCard(hit,row.url))))throw new Error('手動カードや中断カードを混ぜないため停止しました。本文は保持しています');
 cardStore.write({...run,pendingCard:{sessionId:CARD_SESSION,url:row.url,pos:reuse?savedWork.pos:insertPos,startedAt:Date.now()},updatedAt:Date.now()});
 await cardStore.flush();
 if(stopRequested)throw new Error('手動停止');
 const beforeKeys=new Set(embedNodes(view).map(cardKey).filter(Boolean)),rawBefore=exactUrlParagraphs(view,row.url).length;
 let requested=false,hit,work=null,acceptNativeDispatch=true;
 try{
 if(stopRequested)throw new Error('手動停止');
 if(run.contestEdition)cardStore.read();
 work=reuse?selectMagazineRetryUrl(view,savedWork,row.url):insertWorkUrlAt(view,row.url,insertPos);
 const workNode=work.node,attempt={error:null},current=cardStore.read()||run;
 // Persist the fitted position before sending the native conversion request.
 if(current.pendingCard?.pos!==work.pos||!cards.length&&current.cardAnchorPos!==work.pos){
  cardStore.write({...current,...(!cards.length?{cardAnchorPos:work.pos}:{}),pendingCard:{...current.pendingCard,pos:work.pos},updatedAt:Date.now()});
  await cardStore.flush();
 }
 if(stopRequested)throw new Error('手動停止');
 if(view.state.doc.nodeAt(work.pos)!==workNode||view.state.selection.from!==work.pos+workNode.nodeSize-1||view.state.selection.to!==view.state.selection.from)throw new Error('通知カードの挿入位置が変わったため停止しました。本文は保持しています');
 if(run.contestEdition)cardStore.read();
 const command=noteUrlCommandFactory()(row.url,e=>{attempt.error=e});requested=true;
 const handled=command(view.state,(tr,consumedNode=workNode)=>{
  if(run.preparedArchive&&!acceptNativeDispatch)return;
  try{
   if(consumedNode!==workNode&&!consumedNode?.eq?.(workNode))throw new Error('通知カード用URLが変更されました');
   if(run.contestEdition)cardStore.read();
   view.dispatch(tr)
  }catch(e){attempt.error=e;return}
  // Never veto a transaction or block the native paste on our ownership
  // observation. Ownership is a separate prerequisite for bulk deletion.
  if(magazineOnly||run.appendTagBatch)try{observeMagazineNativeDispatch(view,run,row,work,tr,beforeKeys,cardStore)}catch{}
 },view);
 if(!handled){const error=new Error('note正規URLカード処理が未処理です');error.cardTerminal=true;throw error}
 const verify=run.appendTagBatch?candidate=>{
  const receipt=cardStore.read()?.pendingCard?.receiptKey;
  if(receipt)return cardKey(candidate)===receipt;
  return candidate.pos===work.pos||candidate.pos===work.pos+work.node.nodeSize&&view.state.doc.nodeAt(work.pos)===work.node;
 }:null;
 try{hit=await waitNewCard(view,row.url,beforeKeys,attempt,45000,verify)}
 catch(e){
  const recovered=embedNodes(view).find(h=>{const k=cardKey(h);return k&&!beforeKeys.has(k)&&genuineCard(h,row.url)&&(!verify||verify(h))});
  if(recovered)hit=recovered;
  else if(magazineOnly&&!stopRequested)throw new Error('noteのカード変換を確認できません。下書きを保存して同じ編集画面を開き直し、表示を確認してください：'+String(e?.message||e).slice(0,110));
  else throw e
 }
 if(magazineOnly&&embedNodes(view).filter(h=>genuineCard(h,row.url)).length!==1)throw new Error('同じ記事のカードが複数あります。本文を保持して停止しました');
 if(run.contestEdition)cardStore.read();
 if(!reuse||cardStore.read()?.pendingCard?.receiptKey===cardKey(hit))deleteExtraWorkUrl(view,row.url,rawBefore,work);
 hit=embedNodes(view).find(h=>cardKey(h)===cardKey(hit))||hit;
 if(!genuineCard(hit,row.url))throw new Error('正規通知カードの照合に失敗しました');
 assertUniqueGeneratedCards(view,cardStore.read()||run);
 const rec=recordNativeCard(hit,row,{observed:magazineOnly||run.contestEdition},cardStore);
 return{rec,nextPos:hit.pos+hit.node.nodeSize}
 }catch(error){
  acceptNativeDispatch=false;
  const after=cardStore.read()||run;
  if(run.preparedArchive&&requested&&after.pendingCard&&norm(after.pendingCard.url)===norm(row.url)&&/タイムアウト/.test(String(error?.message||error))){cardStore.write({...after,pendingCard:{...after.pendingCard,timedOutAt:Date.now()},updatedAt:Date.now()});await cardStore.flush();}
  if((!requested||knownCardFailure(error))&&!((magazineOnly||run.appendTagBatch)&&after.pendingCard?.receiptKey)){if(work&&!reuse)deleteExtraWorkUrl(view,row.url,rawBefore,work);const current=cardStore.read()||run;cardStore.write({...current,pendingCard:null,updatedAt:Date.now()});await cardStore.flush()}
  throw error
 }
}

function contentList(p){const d=p?.data&&typeof p.data==='object'?p.data:{};return Array.isArray(d.contents)?d.contents:Array.isArray(d.notes)?d.notes:[]}
function articleFromRaw(raw,creator={}){
 const note=raw?.note&&typeof raw.note==='object'?raw.note:raw;if(!note||typeof note!=='object')return null;
 const key=String(note.key||'').trim();if(!/^n[a-f0-9]{12}$/i.test(key))return null;
 const user=note.user||note.author||{},urlname=String(creator.urlname||user.urlname||'').trim();
 const url=norm(note.noteUrl||note.url||(urlname?'https://note.com/'+urlname+'/n/'+key:''));
 if(!url)return null;
 return{
  likerKey:String(creator.likerKey||user.key||user.id||urlname||key),urlname,
  creator:String(creator.creator||user.nickname||user.name||urlname||'noteクリエイター').trim(),
  actorUrl:String(creator.actorUrl||(urlname?'https://note.com/'+urlname:'')),
  actorImageUrl:mediaUrl(creator.actorImageUrl||user.user_profile_image_url||user.profileImageUrl||user.profile_image_url||user.user_profile_image_path||user.profile_image_path||user.profileImagePath||user.icon_url||user.image_url||''),
  url,title:String(note.name||note.title||'無題の記事').trim(),key,
  publishAt:String(note.publishAt||note.publish_at||note.published_at||note.created_at||'').trim()||null,
  thumbUrl:mediaUrl(note.eyecatch_url||note.image_url||note.imageUrl||note.thumbnail_url||note.thumbnailUrl||note.eyecatch?.url||note.eyecatch_image?.url||note.eyecatchImage?.url||note.image?.url||note.thumbnail?.url||'')
 }
}
async function creatorContents(id,pageNo=1,disabledPinned=true,timeout=20000){return xhrJSON('https://note.com/api/v2/creators/'+encodeURIComponent(id)+'/contents?kind=note&page='+pageNo+'&disabled_pinned='+(disabledPinned?'true':'false')+'&with_notes=false',timeout)}
async function chooseCreatorArticle(creator,choice,fast=false){
 try{
  if(choice==='fixed'||choice==='pinned'){
   const payload=await creatorContents(creator.urlname,1,false,fast?9000:20000),list=contentList(payload);
   const fixed=list.find(raw=>{const note=raw?.note||raw;return note?.isPinned===true||note?.is_pinned===true});
   // A strict fixed request must never quietly use the newest article.
   if(choice==='pinned')return fixed?articleFromRaw(fixed,creator):null;
   return articleFromRaw(fixed||list[0],creator);
  }
  if(choice==='oldest'){
   const first=await creatorContents(creator.urlname,1,true,fast?9000:20000),list=contentList(first);if(!list.length)return null;
   const data=first?.data&&typeof first.data==='object'?first.data:{};
   const total=Number(data.totalCount||data.total_count||0),per=Math.max(1,list.length),lastPage=Math.min(500,total>0?Math.max(1,Math.ceil(total/per)):1);
   const last=lastPage===1?first:await creatorContents(creator.urlname,lastPage,true,fast?9000:20000);
   const candidates=contentList(last).map(raw=>articleFromRaw(raw,creator)).filter(Boolean);
   candidates.sort((a,b)=>{const at=Date.parse(a.publishAt||''),bt=Date.parse(b.publishAt||'');return Number.isFinite(at)&&Number.isFinite(bt)?at-bt:0});
   return candidates[0]||null;
  }
  const payload=await creatorContents(creator.urlname,1,true,fast?9000:20000);
  return articleFromRaw(contentList(payload)[0],creator);
 }catch(error){if(stopRequested||fast)throw error;return null}
}
function parseUnifiedSources(raw){
 const out=[],seen=new Set();
 const add=(type,value)=>{
  if(!value)return;
  const signature=type+'|'+(type==='note'?noteKey(value):type==='mag'?magazineKey(value):value);
  if(seen.has(signature))return;seen.add(signature);out.push({type,value,label:type==='tag'?'#'+value:value});
 };
 for(const rawLine of String(raw||'').split(/\r?\n/)){
  const line=rawLine.trim();if(!line)continue;
  const tokens=line.match(/https?:\/\/[^\s,、]+|[#＃][^#＃\s,、]+/g)||[];
  for(const token of tokens){
   if(/^https?:\/\//i.test(token)){
    let url;try{url=new URL(token)}catch{continue}
    if(!/^(?:www\.)?note\.com$/i.test(url.hostname))continue;
    if(noteKey(url.href))add('note',norm(url.href));
    else if(magazineKey(url.href))add('mag',norm(url.href));
    else{
     const tag=url.pathname.match(/^\/hashtag\/([^/]+)\/?$/)?.[1];
     if(tag){try{add('tag',decodeURIComponent(tag))}catch{add('tag',tag)}}
    }
   }else add('tag',token.slice(1).trim());
  }
  if(!tokens.length&&!/^https?:\/\//i.test(line))add('tag',line.replace(/^[#＃]+/,'').trim());
 }
 return out;
}
function listedArticleSourceKind(raw){
 const sources=parseUnifiedSources(raw);
 if(!sources.length)return '';
 if(sources.every(source=>source.type==='mag'))return 'magazine';
 if(sources.every(source=>source.type==='tag'))return 'tag';
 return '';
}
function magazineArticleInputKey(raw){
 return listedArticleSourceKind(raw)==='magazine'?parseUnifiedSources(raw).map(source=>magazineKey(source.value)).join('|'):'';
}
function exactArticleInputKey(raw){
 const kind=listedArticleSourceKind(raw);if(!kind)return '';
 return JSON.stringify([kind,...parseUnifiedSources(raw).map(source=>kind==='magazine'?magazineKey(source.value):normalizeAssignedTag(source.value))]);
}
function resolveArticleSelection(raw,prefs={},forceListed=false){
 const kind=listedArticleSourceKind(raw),key=exactArticleInputKey(raw),explicit=Boolean(kind&&prefs.listedMode&&prefs.listedSelectionSource===key),selector=magazineArticleInputKey(raw);
 const magazineCreator=Boolean(!forceListed&&!explicit&&selector&&prefs.magazineCreatorSource===selector);
 return {listedTags:kind==='tag'&&explicit,explicitMagazine:kind==='magazine'&&explicit,
  magazineCreator,magazineChoice:magazineCreator?'':magazineSourceChoice(raw,forceListed||kind==='magazine'&&explicit)};
}
function magazineSourceChoice(raw,useListedArticles=false){
 const sources=parseUnifiedSources(raw);
 if(!sources.length||sources.some(source=>source.type!=='mag'))return '';
 const memberMagazine=sources.length===1&&magazineKey(sources[0].value).toLowerCase()===SELECT_MAGAZINE_KEY;
 return memberMagazine&&!useListedArticles?'magazine-members':'magazine-articles';
}
const magazineMemberScanKey=()=>SELECT_MAGAZINE_SCAN_PREFIX+(editorArticleKey()||'unknown');
function readMagazineMemberScan(){return readJSONKey(magazineMemberScanKey(),null)}
function writeMagazineMemberScan(scan){writeJSONKey(magazineMemberScanKey(),scan)}
function normalizeSearch(j){
 const d=j?.data??j??{},notes=d.notes||{},arr=notes.contents||notes.notes||d.contents||[];
 return{arr:Array.isArray(arr)?arr:[],cursor:d?.cursor?.note??d.note_cursor??notes.next_cursor??notes.cursor??null,last:notes.is_last_page===true||notes.isLastPage===true}
}
async function newestHashtagPage(tag,cursor){
 const pageNumber=Number(cursor)||1;
 const payload=await xhrJSON('https://note.com/api/v3/hashtags/'+encodeURIComponent(tag)+'/notes?order=new&page='+pageNumber),data=payload?.data;
 if(!Array.isArray(data?.notes))throw new Error('#'+tag+' の新着一覧を確認できません');
 const last=data.is_last_page??data.isLastPage,rawNext=data.next_page??data.nextPage;
 if(last===true||rawNext==null&&!data.notes.length||last!==false&&(data.next_page===null||data.nextPage===null))return{arr:data.notes,cursor:null,last:true};
 const next=Number(rawNext);
 if(!Number.isSafeInteger(next)||next!==pageNumber+1)throw new Error('#'+tag+' の次ページを確認できません');
 return{arr:data.notes,cursor:String(next),last:false};
}
function targetLimit(mode,count){return mode==='all'?Infinity:Math.max(0,Number(count||0))}

let sourceScopeNotes=new Map();
function resetSourceScopeNotes(){sourceScopeNotes=new Map()}
function scopeNote(key,timeout=20000){
 if(!sourceScopeNotes.has(key)){const request=xhrJSON('https://note.com/api/v3/notes/'+encodeURIComponent(key),timeout);sourceScopeNotes.set(key,request);request.catch(()=>{if(sourceScopeNotes.get(key)===request)sourceScopeNotes.delete(key)})}
 return sourceScopeNotes.get(key);
}
function normalizeAssignedTag(value){return String(value||'').trim().replace(/^[#＃]+/,'').normalize('NFC')}
function assignedTags(note){
 const names=new Set();let available=false,complete=true;
 for(const field of ['hashtags','tags','hashtag_names','tag_names','note_hashtags','hashtag_notes']){
  if(!Object.prototype.hasOwnProperty.call(note||{},field))continue;
  const values=note[field];if(!Array.isArray(values)){complete=false;continue}available=true;
  for(const entry of values){
   const value=typeof entry==='string'?entry:entry?.name??entry?.hashtag?.name??entry?.tag?.name;
   if(typeof value!=='string'){complete=false;continue}const name=normalizeAssignedTag(value);if(name)names.add(name);else complete=false;
  }
 }
 return{available,complete,names:[...names]};
}
function scopeAccount(value){const id=String(value||'').trim().toLowerCase();return /^[a-z0-9_-]+$/.test(id)?id:''}
function scopeArticleKey(value){const key=String(value||'').toLowerCase();return /^n[a-f0-9]{12}$/.test(key)?key:''}
function scopeUrlIdentity(value){try{const url=new URL(String(value||''));if(!['note.com','www.note.com'].includes(url.hostname))return{};const match=url.pathname.match(/^\/([a-z0-9_-]+)\/n\/(n[a-f0-9]{12})\/?$/i);return match?{account:scopeAccount(match[1]),key:scopeArticleKey(match[2])}:{}}catch{return{}}}
function scopeIdentityMismatch(row,note){
 const expected={account:scopeAccount(row.urlname),key:scopeArticleKey(row.key)},user=note?.user||note?.author||{},actual={account:scopeAccount(user.urlname||user.urlName),key:scopeArticleKey(note?.key)};
 const differs=(a,b)=>Boolean(a&&b&&a!==b),urls=[scopeUrlIdentity(row.url),scopeUrlIdentity(note?.note_url||note?.noteUrl||note?.url)];
 return differs(expected.account,actual.account)||differs(expected.key,actual.key)||urls.some(url=>differs(expected.account,url.account)||differs(expected.key,url.key));
}
function magazineMembership(note,key){return Array.isArray(note?.belonging_magazine_keys)&&note.belonging_magazine_keys.some(value=>typeof value==='string'&&value===key)}

// Work-conserving read-only pool. Results retain listing order even when
// note/profile requests finish out of order. Drain workers before returning
// an error so a stopped run cannot launch requests in its successor.
async function mapMagazineReadsInOrder(rows,mapper,width=4){
 let next=0,failed=false,error;
 const results=new Array(rows.length);
 async function worker(){
  while(!failed&&next<rows.length){
   if(stopRequested){if(!failed){failed=true;error=new Error('停止しました')}return}
   const index=next++;
   try{results[index]=await mapper(rows[index]);}
   catch(e){if(!failed){failed=true;error=e}}
  }
 }
 await Promise.all(Array.from({length:Math.min(width,rows.length)},()=>worker()));
 if(failed)throw error;
 return results;
}

async function collectUnified(raw,mode,count,choice,prepare=null,existingMagazineKeys=new Set(),articleLikesAppend=null){
 resetSourceScopeNotes();
 page.__MUMEI_PROFILE_CARD_MIXED_SCAN_STATS__=null;
 const sources=parseUnifiedSources(raw),magazineArticles=choice==='magazine-articles',listedTags=choice==='listed-tags';
 const listedByArticle=magazineArticles||listedTags;
 if(magazineArticles&&(!sources.length||sources.some(source=>source.type!=='mag')))throw new Error('マガジンURLを入力してください');
 if(listedTags&&(!sources.length||sources.some(source=>source.type!=='tag')))throw new Error('掲載記事そのままではハッシュタグだけを入力してください');
 const limit=targetLimit(mode,count),out=[],seenUrls=new Set(),creators=new Set(magazineArticles?[]:['fuku444']),creatorKeys=new Set(),choices=new Map(),issues=[],issueKeys=new Set(),cappedSources=[];
 if(articleLikesAppend)for(const account of articleLikesAppend.existingAccounts)creators.add(account);
 const magazineSeen=new Set(),magazineAlready=new Set(),magazineAcceptedKeys=new Set();
 let unavailable=0,scopeUnavailable=0,scopeRejected=0,fixedSkipped=0;
 const firstPostAudits=new Map();
 const creatorId=row=>scopeAccount(row?.urlname)||scopeUrlIdentity(row?.url).account||'';
 const issue=(row,reason,source,type='unavailable')=>{
  const account=creatorId(row),signature=[source?.type,source?.value,listedByArticle?row?.key:account||row?.key,reason].join('|');if(issueKeys.has(signature))return;issueKeys.add(signature);
  if(type==='scope-rejected')scopeRejected++;else{unavailable++;if(type==='scope-unavailable')scopeUnavailable++;if(type==='fixed')fixedSkipped++;}
  if(issues.length<160)issues.push({account,articleKey:String(row?.key||''),source:source?.label||source?.value||'',reason});
 };
 const add=row=>{
  if(!row)return false;const url=norm(row.url),id=creatorId(row),stable=String(row.likerKey||'').trim();
  if(!url||url===norm(FINAL_URL)||seenUrls.has(url)||(listedTags&&(id==='fuku444'||existingMagazineKeys.has(row.key)))||(listedByArticle?magazineAcceptedKeys.has(row.key):(id&&creators.has(id)||stable&&creatorKeys.has(stable))))return false;
  seenUrls.add(url);
  if(listedByArticle)magazineAcceptedKeys.add(row.key);
  else{if(id)creators.add(id);if(stable)creatorKeys.add(stable);}
  out.push({...row,url});return true;
 };
 const selected=(creator,selectedChoice)=>{const id=creatorId(creator),key=id+'|'+selectedChoice;if(!choices.has(key))choices.set(key,chooseCreatorArticle({...creator,urlname:id},selectedChoice));return choices.get(key)};
 const verify=async(row,source,listed=new Set(),forceDetail=false)=>{
  if(!row)return{row:null,reason:'記事ID・投稿者情報なし',type:'scope-unavailable'};
  const sourceScope=source.type==='tag'?{kind:'tag',tag:normalizeAssignedTag(source.value),articleKey:row.key}:{kind:'mag',magazineKey:magazineKey(source.value),articleKey:row.key};
  // Even listed magazine articles must pass the article NG gate; never bypass detail.
  // Missing article detail will remain unverified and be skipped.
  let payload;try{payload=await scopeNote(row.key)}catch(error){
   if(stopRequested)throw error;
   // The magazine endpoint already proves this listed article's membership.
   // A missing detail response is insufficient identity evidence, not evidence
   // that the listed fallback is outside the magazine. Enrichment and quality
   // retain their normal missing-material handling for this cached failure.
   // Do not accept an article without sufficient details to run NG checks.
   return{row:null,reason:source.type==='tag'?'タグ情報を取得できない・未確認':'マガジン所属を取得できない・未確認',type:'scope-unavailable'};
  }
  const note=payload?.data||payload||{},scoped={...row,sourceScope,...(listedTags||row.explicitListedArticle?{sourceArticleExact:true}:{})},date=Date.parse(note.publishAt||note.publish_at||note.published_at||row.publishAt||'');
  if(listedByArticle){
   const identity=scopeUrlIdentity(row.url),author=note.user||note.author||{};
   if(identity.account!==row.urlname||identity.key!==scopeArticleKey(row.key)||scopeAccount(author.urlname||author.urlName)!==row.urlname||scopeArticleKey(note.key)!==identity.key||scopeIdentityMismatch(row,note)||note.is_draft===true||note.is_published===false){
    return{row:null,reason:'掲載記事の投稿者・記事IDを確認できない',type:'scope-unavailable'};
   }
  }
  const audit=articleSafetyCheck(magazineArticles&&listed.has(row.key)?scoped:row,note);
  if(!audit.ok)return{row:null,reason:audit.reason,type:'scope-rejected'};
  // A source mismatch cannot disguise a known identity error or trigger a
  // replacement article. The existing per-person gate must hold this row.
  if(scopeIdentityMismatch(row,note)){
   const fits=source.type==='tag'?assignedTags(note).names.includes(sourceScope.tag):listed.has(row.key);
   if(fits){
    const held=qualityCall('acquired',[scoped,{target:row.urlname,note,selected:row}],scoped);
    if(qualityRecordedReasons(held).length)return{row:held,date,identityMismatch:true};
   }
   return{row:null,date,identityMismatch:true,reason:'記事ID・投稿者の不一致',type:'scope-rejected'};
  }
  if(source.type==='mag')return listed.has(row.key)||magazineMembership(note,sourceScope.magazineKey)?{row:scoped,date}:{row:null,reason:'固定記事のマガジン所属なし・未確認',type:'fixed'};
  const tags=assignedTags(note);
  if(tags.names.includes(sourceScope.tag)){
    if(sourceScope.tag===SELF_INTRO_TAG&&!String(note.name||note.title||'').includes(SELF_INTRO_TAG))return{row:null,reason:'記事タイトルに「自己紹介」がない',type:'scope-rejected'};
    if(STRICT_FIRST_TAGS.has(sourceScope.tag)){
     const id=creatorId(scoped),auditKey=id+'|'+scoped.key;
     if(!id)return{row:null,reason:'初投稿者のアカウント未確認',type:'scope-rejected'};
     if(!firstPostAudits.has(auditKey))firstPostAudits.set(auditKey,creatorSinglePublicArticle(scoped));
     if(!(await firstPostAudits.get(auditKey)))return{row:null,reason:'初投稿タグ：公開記事が1件だけと確認できない',type:'scope-rejected'};
    }
    return{row:scoped,date};
   }
  return{row:null,reason:tags.available&&tags.complete?'指定タグが付いていない記事':'タグ情報なし・未確認',type:tags.available&&tags.complete?'scope-rejected':'scope-unavailable'};
 };
 const scopedChoice=async(row,source,listed)=>{
  const checked=await verify(row,source,listed,choice==='fixed'||choice==='pinned');if(!checked.row||checked.identityMismatch||!['fixed','pinned'].includes(choice))return checked;
  const id=creatorId(row);if(!id)return choice==='fixed'?checked:{row:null,reason:'固定記事の投稿者ID未確認',type:'fixed'};
  const pinned=await selected(row,'pinned');
  if(pinned){const verified=await verify(pinned,source,listed,true);if(verified.row)return verified;if(choice==='pinned')return{...verified,type:'fixed'};}
  if(choice==='fixed')return checked;
  return{row:null,reason:source.type==='tag'?'指定タグの固定記事なし・未確認':'マガジン内の固定記事なし・未確認',type:'fixed'};
 };
 const prepareResult=async result=>{
  if(!result.row||result.identityMismatch||!prepare)return result;
  const row=await prepare(result.row);
  return row?{...result,row}:{row:null,reason:'紹介に必要なプロフィール・本文を取得できない',type:'scope-unavailable'};
 };
 const acceptScoped=async(rows,source,listed)=>{
  if(magazineArticles&&mode==='all'&&typeof prepare?.preloadMagazineProfile==='function'){
   const pending=[];
   for(const row of rows){
    if(!row)continue;
    if(existingMagazineKeys.has(row.key)){magazineAlready.add(row.key);continue}
    if(!seenUrls.has(norm(row.url)))pending.push(row);
   }
   const checked=await mapMagazineReadsInOrder(pending,async row=>{
    // Identity and article safety are still checked before enrichment.
    // The public profile read is independent and has no editor side effects.
    const [article,profile]=await Promise.allSettled([scopedChoice(row,source,listed),prepare.preloadMagazineProfile(row)]);
    if(article.status==='rejected')throw article.reason;
    if(profile.status==='rejected')throw profile.reason;
    return prepareResult(article.value);
   });
   if(stopRequested)throw new Error('停止しました');
   for(let i=0;i<checked.length;i++){
    const result=checked[i];if(result.row)add(result.row);else issue(pending[i],result.reason,source,result.type);
   }
   return;
  }
  for(let offset=0;offset<rows.length&&out.length<limit;){
   if(stopRequested)throw new Error('停止しました');
   const batch=[];while(offset<rows.length&&batch.length<Math.min(6,Number.isFinite(limit)?Math.max(1,limit-out.length):6)){
    const row=rows[offset++];
    if(magazineArticles&&existingMagazineKeys.has(row.key)){magazineAlready.add(row.key);continue}
    if(row&&(magazineArticles?!magazineAcceptedKeys.has(row.key):!creators.has(creatorId(row)))&&!seenUrls.has(norm(row.url)))batch.push(row);
   }
    const checked=await Promise.all(batch.map(async row=>prepareResult(await scopedChoice(row,source,listed))));
   for(let index=0;index<checked.length;index++){const result=checked[index];if(result.row)add(result.row);else issue(batch[index],result.reason,source,result.type);if(out.length>=limit)break;}
  }
 };
 const acceptLikers=async(rows,source)=>{
  const attempted=new Set(),fresh=rows.filter(row=>{const id=creatorId(row);if(!id||creators.has(id)||attempted.has(id))return false;attempted.add(id);return true});
  if(articleLikesAppend){
   let checked=0,failedBatches=0;
   const plan=articleLikesAppend.plan,retry=new Set();
   let next=articleLikesAppend.cursor;
   const indices=new Map();
   for(const {index,person} of plan){const id=creatorId(person);if(!indices.has(id))indices.set(id,index);}
   const progress=()=>setStatus('記事を照合中 '+checked+'/'+fresh.length+'人｜採用 '+out.length+'/'+limit+'件｜照合後に貼り付け');
   progress();
   for(let offset=0;offset<fresh.length&&out.length<limit;){
    if(stopRequested)throw Error('停止しました');
    if(imagePauseRequested)throw Object.assign(Error('照合を一時停止しました。貼り付け前のため本文は変更していません。追加ボタンから再試行してください'),{code:'LIKES_CHECK_PAUSED'});
    const batch=fresh.slice(offset,offset+Math.min(6,limit-out.length));offset+=batch.length;
    const results=await Promise.allSettled(batch.map(async person=>{
     try{
      const row=await chooseCreatorArticle(person,choice,true);
      if(!row)return {row:null,reason:'公開記事なし・未確認'};
      const detail=await scopeNote(row.key,9000),note=detail?.data||detail||{};
      const audit=articleSafetyCheck(row,note);
      return audit.ok?await prepareResult({row}):{row:null,reason:audit.reason,type:'scope-rejected'};
     }finally{checked++;progress();}
    }));
    if(stopRequested)throw Error('停止しました');
    if(imagePauseRequested)throw Object.assign(Error('照合を一時停止しました。本文は変更していません。追加ボタンから再試行してください'),{code:'LIKES_CHECK_PAUSED'});
    const errors=results.filter(r=>r.status==='rejected');
    if(errors.some(r=>/\b429\b/.test(String(r.reason?.message||r.reason))))throw Error('noteが取得を制限しました。今回は貼り付けずに停止しました');
    failedBatches=errors.length===batch.length?failedBatches+1:0;
    if(failedBatches>=2||errors.length===batch.length&&offset===fresh.length&&out.length===0)throw Error('noteの記事情報を連続して取得できません。今回は貼り付けずに停止しました');
    for(let i=0;i<results.length;i++){
     const r=results[i];
     const index=indices.get(creatorId(batch[i]));
     if(!Number.isSafeInteger(index))throw Error('照合位置とスキ一覧が一致しません');
     next=Math.max(next,index+1);
     if(r.status==='fulfilled'&&r.value?.row)add(r.value.row);
     else{
      if(r.status==='rejected'||r.value?.type==='scope-unavailable')retry.add(index);
      issue(batch[i],r.status==='rejected'?'記事照合の通信失敗（次回再照合）':r.value?.reason||'記事を確認できない',source,r.value?.type||'scope-unavailable');
     }
    }
    progress();
   }
   if(checked===fresh.length)next=articleLikesAppend.peopleLength;
   const scanned=new Set(fresh.slice(0,checked).map(creatorId));
   const eligible=new Set(fresh.map(creatorId));
   for(const {index,person} of plan){
    const id=creatorId(person);
    if(index<next&&eligible.has(id)&&!scanned.has(id))retry.add(index);
   }
   Object.assign(articleLikesAppend.result,{next,retry:[...retry].sort((a,b)=>a-b)});
   return;
  }
  for(let offset=0;offset<fresh.length&&out.length<limit;){
   if(stopRequested)throw new Error('停止しました');const size=Math.min(6,Number.isFinite(limit)?Math.max(1,limit-out.length):6),batch=fresh.slice(offset,offset+size);offset+=batch.length;
   const selectedRows=await Promise.all(batch.map(row=>selected(row,choice)));
   const audits=await Promise.all(selectedRows.map(async row=>{
    if(!row)return null;
     try{
      const detail=await scopeNote(row.key),audit=articleSafetyCheck(row,detail?.data||detail||{});
      return audit.ok?prepareResult({row}):{row:null,reason:audit.reason,type:'scope-rejected'};
     }catch(error){if(stopRequested)throw error;return{row:null,reason:'記事詳細を確認できない',type:'scope-unavailable'};}
   }));
   for(let index=0;index<selectedRows.length;index++){
    const row=selectedRows[index],audit=audits[index];
     if(row){if(audit?.row)add(audit.row);else issue(row,audit?.reason||'記事詳細を確認できない',source,audit?.type);}
    else issue(batch[index],choice==='pinned'?'固定記事なし・未確認':'公開記事なし・未確認',source);
    if(out.length>=limit)break;
   }
  }
 };
 // All selected tags form one newest-first stream. Keep independent cursors
 // and refill a source before choosing the next article from its queue.
 let mixedTagsHandled=false;
 const collectMixedTags=async(tagSources)=>{
  const key=MIXED_TAG_SCAN_PREFIX+(editorArticleKey()||'unknown');
  const sourceList=sources.map(x=>x.type+'|'+x.value);
  const signature=JSON.stringify({sources:sourceList,choice,policy:'newest-hashtags-title-and-first-v1',presentation:prepare?contentOptions:undefined});
  const appendOptions=listedTags?{sources:raw,mode,count,choice,presentation:contentOptions,baseRunCreatedAt:readRun()?.createdAt??null}:null;
  const saved=readJSONKey(key,null);
  // Older checkpoints removed a note from all tags after checking one result.
  // Start their scan again to recover candidates already omitted from the queues.
  const restored=saved?.version===2&&saved.signature===signature&&Array.isArray(saved.states)&&saved.states.length===tagSources.length&&(mode==='all'||saved.rows?.length<=limit);
  const states=tagSources.map((source,i)=>{
   const prev=restored?saved.states[i]:null;
   return{source,page:Number(prev?.page||0),cursor:String(prev?.cursor??'0'),done:Boolean(prev?.done),blocked:false,buffer:Array.isArray(prev?.buffer)?prev.buffer:[],visited:new Set(Array.isArray(prev?.visited)?prev.visited:['0'])};
  });
  const tested=new Set(restored&&Array.isArray(saved.tested)?saved.tested:[]);
  let pending=restored&&Array.isArray(saved.pending)?saved.pending:[],checked=restored?Number(saved.checked||0):0,skippedSinceCheckpoint=0,duplicates=restored?Number(saved.duplicates||0):0;
  if(restored)for(const row of saved.rows||[])add(row);
  const testKey=(source,row)=>source.value+'|'+row.key;
  const canFetch=st=>!st.done&&!st.blocked;
  const checkpoint=()=>writeJSONKey(key,{version:2,signature,...(appendOptions?{appendOptions}:{}),states:states.map(st=>({page:st.page,cursor:st.cursor,done:st.done,buffer:st.buffer,visited:[...st.visited]})),tested:[...tested],pending,rows:out,checked,duplicates,active:!stopRequested&&!imagePauseRequested,updatedAt:Date.now()});
  const interrupted=()=>{
   if(stopRequested)throw new Error('停止しました');
   if(imagePauseRequested){checkpoint();throw Object.assign(new Error('タグ混合取得を一時停止しました'),{code:'PAUSED'})}
  };
  const fill=async(st)=>{
   while(canFetch(st)&&!st.buffer.length){
    interrupted();
    if(st.page>=250){st.done=true;cappedSources.push({kind:'tag',source:st.source.label,limit:250,reason:'検索上限'});checkpoint();break}
    st.page++;
    setStatus('タグ'+tagSources.length+'種類を投稿日時順に混合｜#'+st.source.value+' '+st.page+'ページ｜採用'+out.length+(mode==='all'?' / 全数':' / '+limit));
    let result;
    try{
     result=await newestHashtagPage(st.source.value,st.cursor);
    }catch(error){
     if(stopRequested)throw error;
     st.blocked=true;
     issue(null,'検索失敗：'+String(error?.message||error),st.source,'scope-unavailable');
     cappedSources.push({kind:'tag',source:st.source.label,limit:st.page,reason:'検索エラーによる途中終了'});
     st.page--;checkpoint();break;
    }
    st.buffer=result.arr.map(raw=>articleFromRaw(raw,{})).filter(row=>row&&Number.isFinite(Date.parse(row.publishAt||''))).map(row=>listedTags?{...row,key:scopeArticleKey(row.key),urlname:creatorId(row)}:row).sort((a,b)=>Date.parse(b.publishAt)-Date.parse(a.publishAt));
    const next=result.cursor==null?'':String(result.cursor);
    if(result.last)st.done=true;
    else if(!next||st.visited.has(next)){
     st.blocked=true;st.page--;
     cappedSources.push({kind:'tag',source:st.source.label,limit:st.page*20,reason:'検索の次ページを確認できず途中終了'});
    }else{st.cursor=next;st.visited.add(next)}
    checkpoint();
   }
  };
  checkpoint();
  while(out.length<limit&&(pending.length||states.some(st=>st.buffer.length||canFetch(st)))){
   interrupted();
   if(!pending.length){
    const inBatch=new Set();
    const batchSize=Math.min(6,limit-out.length);
    while(pending.length<batchSize){
     await Promise.all(states.filter(st=>canFetch(st)&&!st.buffer.length).map(fill));
     interrupted();
     if(listedTags){
      const missing=states.filter(st=>st.blocked);
      if(missing.length){
       checkpoint();
       throw Object.assign(new Error(missing.map(st=>'#'+st.source.value).join('・')+' の新着順を確認できません。「再開」でこのページから続けられます'),{code:'TAG_FEED_PAUSED'});
      }
     }
     const ready=states.filter(st=>st.buffer.length);
     if(!ready.length)break;
     ready.sort((a,b)=>(Date.parse(b.buffer[0].publishAt||'')||0)-(Date.parse(a.buffer[0].publishAt||'')||0));
     const st=ready[0],row=st.buffer.shift(),id=creatorId(row);
     if(!row?.key||(listedTags?(id==='fuku444'||existingMagazineKeys.has(row.key)||magazineAcceptedKeys.has(row.key)):id&&creators.has(id))){duplicates++;if(++skippedSinceCheckpoint%12===0)checkpoint();continue}
     const pair=testKey(st.source,row);
     if(tested.has(pair)||inBatch.has(pair)){duplicates++;continue}
     pending.push({source:st.source,row});inBatch.add(pair);
    }
    checkpoint();
   }
   if(!pending.length)break;
   interrupted();
   const results=await Promise.all(pending.map(async({source,row})=>{
    try{return{source,row,result:await prepareResult(await scopedChoice(row,source,new Set()))}}
    catch(error){if(stopRequested)throw error;return{source,row,result:{row:null,reason:'照合失敗：'+String(error?.message||error),type:'scope-unavailable'}}}
   }));
   let processed=0;
   for(const {source,row,result} of results){
    if(out.length>=limit)break;
    tested.add(testKey(source,row));checked++;processed++;
     if(result.row){if(!add(result.row))duplicates++;}else issue(row,result.reason,source,result.type);
   }
   pending=pending.slice(processed);checkpoint();
   setStatus('タグ'+tagSources.length+'種類を投稿日順に混合｜照合'+checked+'・採用'+out.length+(mode==='all'?'':' / '+limit)+'｜重複・対象済 '+duplicates+'｜NG・タグ違い '+scopeRejected+'｜未確認 '+unavailable);
  }
  checkpoint();
  const byTag=Object.fromEntries(tagSources.map(source=>[source.value,out.filter(row=>row.sourceScope?.tag===source.value).length]));
  page.__MUMEI_PROFILE_CARD_MIXED_SCAN_STATS__={checked,duplicates,accepted:out.length,scopeRejected,unavailable,byTag,exhausted:!pending.length&&states.every(st=>st.done&&!st.buffer.length)};
 };

 for(let sourceIndex=0;sourceIndex<sources.length&&out.length<limit;sourceIndex++){
  const source=sources[sourceIndex],candidates=[],candidateKeys=new Set(),listed=new Set();let exhausted=false,capped=false;
   if(source.type==='tag'){
    if(!mixedTagsHandled){mixedTagsHandled=true;await collectMixedTags(sources.filter(x=>x.type==='tag'));}
    continue;
   }
  const status=label=>setStatus('入力 '+(sourceIndex+1)+'/'+sources.length+'｜'+label+' '+out.length+(mode==='all'?' / 全数':' / '+limit));
  const rowsFrom=list=>{
   const rows=[];
   for(const item of list){
    const row=articleFromRaw(item,{});if(!row)continue;
    if(magazineArticles)row.key=scopeArticleKey(row.key);
    if(candidateKeys.has(row.key))continue;
    candidateKeys.add(row.key);listed.add(row.key);
    if(magazineArticles)magazineSeen.add(row.key);
    if(magazineArticles){
     const article=item?.note||item;
     const listedThumb=typeof article.eyecatch==='string'?mediaUrl(article.eyecatch):'';
     rows.push({...row,urlname:creatorId(row),thumbUrl:row.thumbUrl||listedThumb,magazineListedArticle:true});
    }else rows.push(row);
   }
   return rows;
  };
  if(source.type==='note'){
   const key=noteKey(source.value);if(!key)continue;
   if(articleLikesAppend){if(key!==articleLikesAppend.key)throw Error('取得したスキ一覧と記事が一致しません');await acceptLikers(articleLikesAppend.people,source);continue;}
   for(let page=1;page<=200&&out.length<limit;page++){
    if(stopRequested)throw new Error('停止しました');status('記事のスキ');
    const payload=await xhrJSON('https://note.com/api/v3/notes/'+encodeURIComponent(key)+'/likes?page='+page+'&per=50'),list=Array.isArray(payload?.data?.likes)?payload.data.likes:[];
    await acceptLikers(list.map(item=>parseLiker(item,mediaUrl)).filter(Boolean),source);if(list.length<50)break;
   }continue;
  }
  if(source.type==='mag'){
   const key=magazineKey(source.value);if(!key)continue;let start=0,magPage=1;
   const creatorMagazine=prepare?.magazineCreator===true&&listedArticleSourceKind(raw)==='magazine';
   const pagedMagazine=magazineArticles||creatorMagazine;
   while(start<10000&&(choice==='oldest'||out.length<limit)){
    if(stopRequested)throw new Error('停止しました');
    status('マガジン内の記事'+(pagedMagazine?' P.'+magPage:''));
    const cursor=pagedMagazine?'page='+magPage:'start='+start;
    const payload=await xhrJSON('https://note.com/api/v1/magazines/'+encodeURIComponent(key)+'/notes?'+cursor+'&limit=100'),data=payload?.data||{};
    if(pagedMagazine&&!Array.isArray(data.notes))throw new Error('マガジンの掲載一覧を確認できません');
    const list=Array.isArray(data.notes)?data.notes:[],rows=rowsFrom(list);start+=list.length;
    if(choice==='oldest'||creatorMagazine)candidates.push(...rows);else await acceptScoped(rows,source,listed);
    const last=data.isLastPage===true||data.is_last_page===true||data.hasMore===false||data.has_more===false;
    if(pagedMagazine){
     // The verified note API uses a 1-based page cursor, not an item offset.
     const terminal=data.next_page===null||data.next_page===undefined&&(data.last_page===true||last);
     if(!rows.length){
      // A repeated or wholly malformed nonempty page is not evidence of completion.
      if(!list.length&&terminal&&magPage===1)exhausted=true;
      break;
     }
     if(terminal){exhausted=true;break}
     if(!['number','string'].includes(typeof data.next_page))break;
     const next=Number(data.next_page);
     if(!Number.isSafeInteger(next)||next!==magPage+1)break;
     magPage=next;continue;
    }
    if(!list.length||list.length<100){exhausted=true;break}
   }
   if(creatorMagazine&&choice!=='oldest'){
    if(choice==='latest')candidates.sort((a,b)=>(Date.parse(b.publishAt||'')||0)-(Date.parse(a.publishAt||'')||0));
    await acceptScoped(candidates,source,listed)
   }
   if(pagedMagazine&&!exhausted&&out.length<limit)cappedSources.push({kind:'mag',source:source.value,reason:'次の掲載記事を確認できない'});
   capped=choice==='oldest'&&!exhausted&&start>=10000;
  }else if(source.type==='tag'){
   let cursor='0';const cursors=new Set([cursor]);
   for(let page=1;page<=250&&(choice==='oldest'||out.length<limit);page++){
    if(stopRequested)throw new Error('停止しました');status('#'+source.value+' が付いた記事');
    const payload=await xhrJSON('https://note.com/api/v3/searches?context=note&q='+encodeURIComponent(source.value)+'&size=20&start='+encodeURIComponent(cursor)+'&sort=new'),result=normalizeSearch(payload),rows=rowsFrom(result.arr);
    if(choice==='oldest')candidates.push(...rows);else await acceptScoped(rows,source,listed);
    if(result.last||!result.arr.length){exhausted=true;break;}
    if(result.cursor==null||cursors.has(String(result.cursor))){capped=choice==='oldest';break;}
    cursor=String(result.cursor);cursors.add(cursor);if(page===250)capped=choice==='oldest';
   }
  }
  if(choice==='oldest'){
   const verified=[];
   for(let offset=0;offset<candidates.length;offset+=6){
    if(stopRequested)throw new Error('停止しました');status('条件内の最古記事を照合 '+offset+'/'+candidates.length);
    const batch=candidates.slice(offset,offset+6),results=await Promise.all(batch.map(row=>verify(row,source,listed)));
    for(let index=0;index<results.length;index++){const result=results[index];if(result.row)verified.push({...result,order:offset+index});else issue(batch[index],result.reason,source,result.type);}
   }
   verified.sort((a,b)=>Number.isFinite(a.date)&&Number.isFinite(b.date)?a.date-b.date||a.order-b.order:a.order-b.order);
   for(let offset=0;offset<verified.length&&out.length<limit;offset+=6){
    const batch=await Promise.all(verified.slice(offset,offset+6).map(prepareResult));
    for(const result of batch){
     if(result.row){if(!Number.isFinite(result.date))issue(result.row,'投稿日未確認：最古の順序は未確認',source,'scope-unavailable');add(result.row);}
     if(out.length>=limit)break;
    }
   }
   if(capped&&!exhausted&&cappedSources.length<160)cappedSources.push({kind:source.type,source:source.label||source.value,limit:source.type==='tag'?250:10000,reason:'取得上限または継続情報を確認できず、最古は確認できた範囲内'});
  }
 }
 page.__MUMEI_PROFILE_CARD_SOURCE_SELECTION__={choice,...(listedTags?{listedTags:true}:{}),unavailable,scopeUnavailable,scopeRejected,fixedSkipped,issues,recorded:issues.length,cappedSources,mixed:page.__MUMEI_PROFILE_CARD_MIXED_SCAN_STATS__||null};
 if(magazineArticles)Object.assign(page.__MUMEI_PROFILE_CARD_SOURCE_SELECTION__,{
  magazineArticles:true,listed:magazineSeen.size,accepted:out.length,already:magazineAlready.size,
  profileOmitted:out.filter(row=>row.magazineProfileOmitted).length
 });
 if(unavailable||scopeRejected||cappedSources.length)setStatus('条件に合う記事 '+out.length+(listedByArticle?'件':'人')+'｜NG・タグ対象外 '+scopeRejected+'件｜条件未確認 '+unavailable+'件'+(cappedSources.length?'｜取得範囲未完了 '+cappedSources.length+'件（続きの取得要確認）':''));
 return out.slice(0,limit);
}
function sourceSelectionNotice(run=readRun()){
 const selection=run?.sourceSelection;if(!selection)return'';const parts=[];
 if(selection.magazineMembers){
  parts.push('対象'+selection.target+'人｜新規'+selection.accepted+'人');
  if(selection.pinnedFallbacks)parts.push('固定記事 '+selection.pinnedFallbacks+'人');
  if(selection.unavailable)parts.push('記事・プロフィール未取得または条件外 '+selection.unavailable+'人');
  if(selection.already)parts.push('貼付済み '+selection.already+'件');
  return '｜'+parts.join('｜');
 }
 if(selection.magazineArticles){
  parts.push('掲載 '+selection.listed+'記事・対象 '+selection.accepted+'件');
  if(selection.profileOmitted)parts.push('公開プロフィールなし '+selection.profileOmitted+'件（紹介文省略）');
  if(selection.already)parts.push('貼付済み '+selection.already+'件');
  if(selection.scopeRejected)parts.push('紹介対象外 '+selection.scopeRejected+'件');
  if(selection.unavailable)parts.push('記事・画像・プロフィールを確認できない '+selection.unavailable+'件');
  if(selection.cappedSources?.length)parts.push('一部の掲載記事を取得できませんでした');
  return '｜'+parts.join('｜');
 }
 if(selection.scopeRejected)parts.push('NG・タグ対象外 '+selection.scopeRejected+'件');
 if(selection.unavailable)parts.push('対象条件未確認・固定なし '+selection.unavailable+'件');
 if(selection.cappedSources?.length)parts.push('未確認の取得元 '+selection.cappedSources.length+'件（取得上限・次ページ不明・検索失敗）');
 if(selection.mixed){
  parts.push('照合 '+selection.mixed.checked+'件・採用 '+selection.mixed.accepted+(selection.listedTags?'件':'人'));
  for(const [tag,count] of Object.entries(selection.mixed.byTag||{}))parts.push('#'+tag+' '+count+'人');
 }
 return parts.length?'｜'+parts.join('｜'):'';
}
function readJSONKey(key,fallback){try{return JSON.parse(localStorage.getItem(key)||'null')??fallback}catch{return fallback}}
function writeJSONKey(key,value){try{if(value==null)localStorage.removeItem(key);else localStorage.setItem(key,JSON.stringify(value))}catch{}}
function specialExcluded(){
 const raw=readJSONKey(SPECIAL_EXCLUDED,[]);
 return Array.isArray(raw)?raw:[]
}
function specialExcludedSets(){
 const arr=specialExcluded();
 return{
  urls:new Set(arr.map(x=>norm(x?.url)).filter(Boolean)),
  creators:new Set(arr.map(x=>String(x?.urlname||'').toLowerCase()).filter(Boolean)),
  keys:new Set(arr.map(x=>String(x?.key||noteKey(x?.url)||'')).filter(Boolean))
 }
}
function extractNoteKeysFromRecovery(raw,sourceKey=''){
 const text=String(raw||'');
 const out=new Set();
 const patterns=[
  /https?:\/\/note\.com\/[A-Za-z0-9_.-]+\/n\/(n[a-f0-9]{12})/ig,
  /https?:\/\/note\.com\/embed\/notes\/(n[a-f0-9]{12})/ig,
  /\/n\/(n[a-f0-9]{12})/ig,
  /\/embed\/notes\/(n[a-f0-9]{12})/ig
 ];
 for(const re of patterns){
  let m;while((m=re.exec(text)))out.add(String(m[1]||''))
 }
 out.delete(String(sourceKey||''));out.delete(FINAL_KEY);
 return out
}
async function recoverSpecialExclusionsFromPublishedArticles(){
 const imported=readJSONKey(SPECIAL_RECOVERY_IMPORTED,{});
 const current=specialExcluded(),seenKeys=new Set(current.map(x=>String(x?.key||noteKey(x?.url)||'')).filter(Boolean));
 let added=0;
 for(const url of SPECIAL_RECOVERY_URLS){
  const sourceKey=noteKey(url);if(!sourceKey||imported?.[url])continue;
  setStatus('初投稿者｜前回公開記事から重複除外を復元中…');
  let combined='';
  try{
   const api=await xhrJSON('https://note.com/api/v3/notes/'+encodeURIComponent(sourceKey));
   combined+=JSON.stringify(api||{})
  }catch{}
  try{combined+=' '+String(await xhr(url,'text',60000)||'')}catch{}
  const keys=extractNoteKeysFromRecovery(combined,sourceKey);
  if(!keys.size)throw new Error('前回公開記事から掲載済み記事を確認できませんでした。重複防止のため初投稿案件を開始しません');
  for(const key of keys){
   if(seenKeys.has(key))continue;
   seenKeys.add(key);current.push({url:'',urlname:'',creator:'',key,confirmedAt:Date.now(),recoveredFrom:url});added++
  }
  writeJSONKey(SPECIAL_EXCLUDED,current);
  writeJSONKey(SPECIAL_RECOVERY_IMPORTED,{...(imported||{}),[url]:{at:Date.now(),count:keys.size}})
 }
 updateExcludedCount();
 if(added)setStatus('前回公開記事から '+added+'件を重複除外へ復元しました ✅');
 return added
}
function specialBlockedReason(text){
 const t=String(text||'').normalize('NFKC');
 for(const rule of SPECIAL_NG)if(rule.re.test(t))return rule.label;
 return''
}
// Exact, reviewed neutral uses for the one contest listing. No other scope,
// author, phrase, or safety rule is exempt. Re-run the full NG matcher.
const AUTUMN_RESULT_KEY='n6b99c0e980a7';
const AUTUMN_ENTRY_COUNT=134;
const AUTUMN_LAST_KEYS=['nebb0aa740328','neff3fa12095f'];

function autumnArticleCard(value){
 try{
  const url=new URL(value);
  if(url.protocol!=='https:'||!['note.com','www.note.com'].includes(url.hostname))return null;
  const {account,key}=scopeUrlIdentity(url.href);
  if(account&&key)return{url:'https://note.com/'+account+'/n/'+key,urlname:account,key};
  const embedded=url.pathname.match(/^\/embed\/notes\/(n[a-f\d]{12})\/?$/i);
  return embedded?{key:embedded[1].toLowerCase()}:null;
 }catch{return null}
}
function autumnResultEntries(body){
 const doc=new DOMParser().parseFromString(body,'text/html'),entries=[];
 for(const heading of doc.querySelectorAll('h2,h3,h4')){
  const text=heading.textContent.trim(),number=text.match(/^No[.．]\s*(\d{1,3})\s+(.+)$/iu);
  if(!number)continue;
  const contestNumber=Number(number[1]);
  if(contestNumber<1||contestNumber>AUTUMN_ENTRY_COUNT)continue;
  let block=heading.nextElementSibling;
  while(block?.tagName==='P'&&!block.textContent.trim()&&!block.children.length)block=block.nextElementSibling;
  const card=block?.matches('figure[data-src]')?autumnArticleCard(block.getAttribute('data-src')):null;
  const identifier=block?.getAttribute('data-identifier');
  if(!card?.url||identifier&&identifier!==card.key)throw new Error('結果発表のNo.'+contestNumber+'直下の記事カードを確認できません');
  const officialLabel=number[2].trim();
  entries.push({...card,contestNumber,officialLabel,creator:officialLabel.replace(/さん$/u,'').trim()});
 }
 return entries;
}
function orderAutumnEntries(entries){
 const numbers=new Set(entries.map(row=>row.contestNumber)),keys=new Set(entries.map(row=>row.key));
 if(entries.length!==AUTUMN_ENTRY_COUNT||numbers.size!==AUTUMN_ENTRY_COUNT||keys.size!==AUTUMN_ENTRY_COUNT||
    entries.some(row=>!Number.isInteger(row.contestNumber)||row.contestNumber<1||row.contestNumber>AUTUMN_ENTRY_COUNT||!row.creator)||
    AUTUMN_LAST_KEYS.some(key=>!keys.has(key)))throw new Error('結果発表本文のNo.1〜134と追加参加2人の記事カードを照合できません');
 const ordered=entries.filter(row=>!AUTUMN_LAST_KEYS.includes(row.key)).sort((a,b)=>a.contestNumber-b.contestNumber);
 ordered.push(...AUTUMN_LAST_KEYS.map(key=>entries.find(row=>row.key===key)));
 return ordered.map((row,i)=>({...row,index:i+1}));
}
async function readAutumnContestRows(view){
 const known=new Map(CONTEST_ROWS.map(row=>[row.key,row])),inDraft=new Map();
 // A note embed can store the article URL itself or note's /embed/notes/ URL.
 // Existing nodes are read only; they never become generated-card receipts.
 view.state.doc.descendants(node=>{
  if(node.type.name!=='embed')return;
  const card=autumnArticleCard(node.attrs?.src||node.attrs?.url),cached=known.get(card?.key);
  if(cached&&(!card.url||card.url===cached.url))inDraft.set(card.key,{...cached,url:card.url||cached.url});
 });
 if(inDraft.size===AUTUMN_ENTRY_COUNT)return orderAutumnEntries([...inDraft.values()]);
 let response;
 try{
  response=await xhrJSON('https://note.com/api/v3/notes/'+AUTUMN_RESULT_KEY);
 }catch(error){
  // A transient public-read failure can use the complete roster verified at release.
  if(!/^(?:通信失敗|通信タイムアウト|GET 5\d\d )/.test(String(error?.message||error)))throw error;
  return orderAutumnEntries(CONTEST_ROWS);
 }
 const article=response?.data;
 if(article?.key!==AUTUMN_RESULT_KEY||!article.body)throw new Error('結果発表の本文を取得できません。通信回復後に再開できます');
 const entries=orderAutumnEntries(autumnResultEntries(article.body));
 return mapMagazineReadsInOrder(entries,async entry=>{
  const cached=inDraft.get(entry.key)||known.get(entry.key);
  if(cached?.url===entry.url){
   const creator=entry.officialLabel===cached.creator||entry.officialLabel===cached.officialLabel?cached.creator:entry.creator;
   return{...cached,...entry,creator};
  }
  // The organizer can correct a link in the article after the tool is installed.
  const detail=(await scopeNote(entry.key))?.data;
  if(detail?.key!==entry.key||scopeAccount(detail.user?.urlname)!==entry.urlname)throw new Error('No.'+entry.contestNumber+'の記事を照合できません');
  const live=articleFromRaw(detail);
  if(!live?.thumbUrl)throw new Error('No.'+entry.contestNumber+'の記事画像が見つかりません');
  return{...live,...entry};
 });
}

const REVIEWED_CONTEST_MAGAZINE='ma1a87b1b24ca';
const REVIEWED_CONTEST_KEYWORDS={
 n0fe6abca2911:{account:'59ulu_ulu95',word:'競艇',tag:'競艇初心者'},
 n99ffb606d1f8:{account:'idolmusic',word:'資産運用',body:['資産運用に使ってみたりとすっかり生活の一部']},
 nb236e94a83e8:{account:'vast_lily4547',word:'競馬',body:['競馬好きの私達が読んでほしい記事マガジン','地方競馬特化AI','地方競馬に、もっと熱狂を。','競馬好きの私が、心に残った記事']},
 n5c16e20c0af2:{account:'kind_echium202',word:'競馬',body:['この前、競馬の予想大会でGETした500P','めじゅさんは競馬も好きとのことで']}
};
function reviewedContestKeyword(row,note){
 const request=row?.sourceScope,key=scopeArticleKey(row?.key),review=REVIEWED_CONTEST_KEYWORDS[key],author=note?.user||note?.author||{};
 if(!review||row?.magazineListedArticle!==true||request?.kind!=='mag'||request.magazineKey!==REVIEWED_CONTEST_MAGAZINE||request.articleKey!==key||scopeArticleKey(note?.key)!==key||note?.is_draft===true||note?.is_published===false)return null;
 const url=scopeUrlIdentity(row.url);
 return url.key===key&&url.account===review.account&&scopeAccount(row.urlname)===review.account&&scopeAccount(author.urlname||author.urlName)===review.account&&!scopeIdentityMismatch(row,note)?review:null;
}
function articleSafetyCheck(row,note={}){
 if(row?.finalMarker||row?.profileOnly||norm(row?.url)===norm(FINAL_URL))return{ok:true,reason:''};
 if(!note||typeof note!=='object'||!String(note.key||note.note_key||note.noteKey||'').trim())return{ok:false,reason:'一般NG：記事詳細を確認できない'};
 // Source is the selected article, NOT the creator's full profile.
 const reviewed=reviewedContestKeyword(row,note);
 const tags=assignedTags(note)?.names||[];
 let body=note?.body;
 if(reviewed?.body&&typeof body==='string'){
  body=body.slice(0,60000).replace(/<[^>]*>/g,' ').normalize('NFKC');
  for(const exact of reviewed.body)body=body.replace(exact,exact.replace(reviewed.word,' '));
 }
 const fields=[
  row?.title,note?.name,note?.title,note?.description,note?.lead,note?.excerpt,
  note?.summary,body,note?.body_html,note?.bodyText,note?.body_text,
  note?.content,note?.free_body,note?.freeBody,
  tags.map(name=>reviewed?.tag===name?name.replace(reviewed.word,' '):name).join(' ')
 ];
 const combined=fields.filter(v=>typeof v==='string').map(v=>v.slice(0,60000)).join(' ').replace(/<[^>]*>/g,' ');
 const blocked=specialBlockedReason(combined);
 return blocked?{ok:false,reason:'一般NG：'+blocked}:{ok:true,reason:''};
}
// Shared, read-only article policy for core and history fallback readers.
page.__MUMEI_PROFILE_CARD_SAFETY__=articleSafetyCheck;
async function creatorSinglePublicArticle(row){
 if(!row?.urlname)return false;
 try{
  // Reject multi-article accounts with the first response; keep the original
  // pinned and second-page checks for plausible one-article accounts.
  const plain=await creatorContents(row.urlname,1,true);
  const d=plain?.data&&typeof plain.data==='object'?plain.data:{};
  const plainList=contentList(plain);
  const totalRaw=d.totalCount??d.total_count??d.count??d.noteCount??d.note_count;
  if(totalRaw!==undefined&&totalRaw!==null&&String(totalRaw)!==''){
   const total=Number(totalRaw);
   if(!Number.isFinite(total)||total!==1)return false;
  }
  if(plainList.length!==1)return false;
  const first=articleFromRaw(plainList[0],{}),wanted=noteKey(row.url);
  if(!wanted||!first||noteKey(first.url)!==wanted)return false;
  const [pinned,page2]=await Promise.all([
   creatorContents(row.urlname,1,false),
   creatorContents(row.urlname,2,true)
  ]);
  if(!Array.isArray(pinned?.data?.contents??pinned?.data?.notes)||!Array.isArray(page2?.data?.contents??page2?.data?.notes))return false;
  const pinnedList=contentList(pinned),secondList=contentList(page2);
  if(secondList.length!==0)return false;
  return [...plainList,...pinnedList].every(raw=>{
   const article=articleFromRaw(raw,{});
   return article&&noteKey(article.url)===wanted;
  });
 }catch{return false}
}
async function specialArticleText(row){
 let note={};
 try{const p=await xhrJSON('https://note.com/api/v3/notes/'+encodeURIComponent(row.key));note=p?.data||p||{}}catch{}
 const parts=[
  row.title,note.name,note.title,note.description,note.body,note.body_html,note.bodyText,note.body_text,
  JSON.stringify(note.hashtags||note.tags||note.hashtag_names||[])
 ];
 try{
  const html=await xhr(row.url,'text',45000),doc=new DOMParser().parseFromString(String(html||''),'text/html');
  parts.push(doc.querySelector('article')?.textContent||doc.querySelector('main')?.textContent||'')
 }catch{}
 return parts.map(v=>String(v||'')).join(' ').replace(/\s+/g,' ').trim()
}
function exactWorkmomTag(value){
 return /(?:^|[^一-龯ぁ-んァ-ヶ々ーA-Za-z0-9_])#?ワーママ(?:$|[^一-龯ぁ-んァ-ヶ々ーA-Za-z0-9_])/i.test(String(value||''))
}
async function workmomArticleAudit(row){
 let note={},doc=null;
 try{const p=await xhrJSON('https://note.com/api/v3/notes/'+encodeURIComponent(row.key));note=p?.data||p||{}}catch{}
 try{
  const html=String(await xhr(row.url,'text',45000)||'');
  doc=new DOMParser().parseFromString(html,'text/html')
 }catch{}
 const tagDump=JSON.stringify(note.hashtags||note.tags||note.hashtag_names||note.tag_names||note.note_hashtags||[]);
 let exactTag=exactWorkmomTag(tagDump);
 if(!exactTag&&doc){
  exactTag=[...doc.querySelectorAll('a')].some(a=>{
   const label=String(a.textContent||'').trim().replace(/^#/,'');
   let href=String(a.getAttribute('href')||'');try{href=decodeURIComponent(href)}catch{}
   return label===WORKMOM_TAG||href.includes('/hashtag/'+WORKMOM_TAG)
  })
 }
 if(!exactTag)return{ok:false,reason:'#ワーママタグ確認不可'};
 const parts=[
  row.title,note.name,note.title,note.description,note.body,note.body_html,note.bodyText,note.body_text,
  doc?.querySelector('article')?.textContent||doc?.querySelector('main')?.textContent||''
 ];
 const text=parts.map(v=>String(v||'')).join(' ').replace(/\s+/g,' ').trim();
 const blocked=specialBlockedReason(text);if(blocked)return{ok:false,reason:blocked};
 const relevant=WORKMOM_CONTEXT.explicit.test(text)||(WORKMOM_CONTEXT.parent.test(text)&&WORKMOM_CONTEXT.work.test(text));
 if(!relevant)return{ok:false,reason:'ワーママ文脈不足'};
 return{ok:true,reason:''}
}
async function collectWorkmom(mode,count){
 const limit=targetLimit(mode,count);if(limit===0)return[];
 let cursor='0',pageNo=0,scanned=0;const tested=new Set(),out=[];
 while(out.length<limit&&pageNo<250){
  if(stopRequested)throw new Error('停止しました');
  pageNo++;
  setStatus('#ワーママ案件｜新着 '+pageNo+'ページ｜確認 '+scanned+'｜採用 '+out.length+(mode==='all'?' / 全数':' / '+limit));
  const p=await xhrJSON('https://note.com/api/v3/searches?context=note&q='+encodeURIComponent(WORKMOM_TAG)+'&size=20&start='+encodeURIComponent(cursor)+'&sort=new');
  const q=normalizeSearch(p);if(!q.arr.length)break;
  for(const raw of q.arr){
   if(out.length>=limit)break;
   const row=articleFromRaw(raw,{}),u=norm(row?.url);
   if(!row||!u||u===norm(FINAL_URL)||tested.has(u))continue;
   tested.add(u);scanned++;
   setStatus('#ワーママ案件｜確認 '+scanned+'｜採用 '+out.length+(mode==='all'?' / 全数':' / '+limit)+'｜'+row.creator);
   const audit=await workmomArticleAudit({...row,url:u});
   if(!audit.ok)continue;
   out.push({...row,url:u,workmom:true});
   await sleep(80)
  }
  if(q.last||q.cursor==null||String(q.cursor)===String(cursor))break;
  cursor=String(q.cursor);await sleep(60)
 }
 return out
}

function exactParentingTag(value){
 return /(?:^|[^一-龯ぁ-んァ-ヶ々ーA-Za-z0-9_])#?育児日記(?:$|[^一-龯ぁ-んァ-ヶ々ーA-Za-z0-9_])/i.test(String(value||''))
}
async function parentingArticleAudit(row){
 let note={},doc=null;
 try{const p=await xhrJSON('https://note.com/api/v3/notes/'+encodeURIComponent(row.key));note=p?.data||p||{}}catch{}
 try{
  const html=String(await xhr(row.url,'text',45000)||'');
  doc=new DOMParser().parseFromString(html,'text/html')
 }catch{}
 const tagDump=JSON.stringify(note.hashtags||note.tags||note.hashtag_names||note.tag_names||note.note_hashtags||[]);
 let exactTag=exactParentingTag(tagDump);
 if(!exactTag&&doc){
  exactTag=[...doc.querySelectorAll('a')].some(a=>{
   const label=String(a.textContent||'').trim().replace(/^#/,'');
   let href=String(a.getAttribute('href')||'');try{href=decodeURIComponent(href)}catch{}
   return label===PARENTING_TAG||href.includes('/hashtag/'+PARENTING_TAG)
  })
 }
 if(!exactTag)return{ok:false,reason:'#育児日記タグ確認不可'};
 const parts=[
  row.title,note.name,note.title,note.description,note.body,note.body_html,note.bodyText,note.body_text,
  doc?.querySelector('article')?.textContent||doc?.querySelector('main')?.textContent||''
 ];
 const text=parts.map(v=>String(v||'')).join(' ').replace(/\s+/g,' ').trim();
 // 検閲は既存共通ルールを必ず通す。副業という語そのものはNG条件に含めない。
 const blocked=specialBlockedReason(text);if(blocked)return{ok:false,reason:blocked};
 const relevant=PARENTING_CONTEXT.explicit.test(text)||PARENTING_CONTEXT.family.test(text);
 if(!relevant)return{ok:false,reason:'育児文脈不足'};
 return{ok:true,reason:''}
}
async function collectParenting(mode,count){
 const limit=targetLimit(mode,count);if(limit===0)return[];
 let cursor='0',pageNo=0,scanned=0;const tested=new Set(),out=[];
 while(out.length<limit&&pageNo<250){
  if(stopRequested)throw new Error('停止しました');
  pageNo++;
  setStatus('#育児日記案件｜新着 '+pageNo+'ページ｜確認 '+scanned+'｜採用 '+out.length+(mode==='all'?' / 全数':' / '+limit));
  const p=await xhrJSON('https://note.com/api/v3/searches?context=note&q='+encodeURIComponent(PARENTING_TAG)+'&size=20&start='+encodeURIComponent(cursor)+'&sort=new');
  const q=normalizeSearch(p);if(!q.arr.length)break;
  for(const raw of q.arr){
   if(out.length>=limit)break;
   const row=articleFromRaw(raw,{}),u=norm(row?.url);
   if(!row||!u||u===norm(FINAL_URL)||tested.has(u))continue;
   tested.add(u);scanned++;
   setStatus('#育児日記案件｜確認 '+scanned+'｜採用 '+out.length+(mode==='all'?' / 全数':' / '+limit)+'｜'+row.creator);
   const audit=await parentingArticleAudit({...row,url:u});
   if(!audit.ok)continue;
   out.push({...row,url:u,parenting:true});
   await sleep(80)
  }
  if(q.last||q.cursor==null||String(q.cursor)===String(cursor))break;
  cursor=String(q.cursor);await sleep(60)
 }
 return out
}

async function specialTagAudit(row,tag){
 let note;
 try{const payload=await scopeNote(row.key);note=payload?.data||payload}catch{return{ok:false,reason:'記事詳細を確認できない'}}
 if(!note||note.key!==row.key||scopeIdentityMismatch(row,note)||!assignedTags(note).names.includes(tag))return{ok:false,reason:'#'+tag+'タグ確認不可'};
 if(tag===SELF_INTRO_TAG&&!String(note.name||note.title||'').includes(SELF_INTRO_TAG))return{ok:false,reason:'記事タイトルに「自己紹介」がない'};
 const audit=articleSafetyCheck(row,note);if(!audit.ok)return audit;
 let articleText='';
 try{const html=String(await xhr(row.url,'text',45000)||''),doc=new DOMParser().parseFromString(html,'text/html');articleText=doc.querySelector('article')?.textContent||doc.querySelector('main')?.textContent||''}catch{}
 const reason=specialBlockedReason(articleText);
 return{ok:!reason,reason};
}
async function collectFirstNoteSpecial(mode,count,selectedTags){
 const limit=targetLimit(mode,count);
 if(limit===0)return[];
 const tags=(Array.isArray(selectedTags)?selectedTags:[]).filter(x=>FIRST_TAGS.includes(x));
 if(!tags.length)throw new Error('タグを1つ以上選んでください');
 await keepAwake();
 await recoverSpecialExclusionsFromPublishedArticles();
 const excluded=specialExcludedSets();
 const saved=readScan();
 const effectiveLimit=limit;
 const sig=JSON.stringify({tags:[...tags].sort(),policy:'newest-hashtags-title-and-first-v1'});
 const liveLimit=()=>mode==='all'?Infinity:Math.max(1,Math.min(5000,Number(document.querySelector('#'+PANEL+' [data-count]')?.value||effectiveLimit||1)));
 const anchorPos=Number(saved?.anchorPos||0)||null;
 let states,tested,out,scanned,rejects;
 const creatorIdentity=row=>String(row?.urlname||'').trim().toLowerCase();
 if(saved?.version===1&&saved.signature===sig&&Array.isArray(saved.states)&&Array.isArray(saved.out)){
  states=saved.states.map(st=>({...st,buffer:Array.isArray(st.buffer)?st.buffer:[]}));
  tested=new Set(Array.isArray(saved.tested)?saved.tested:[]);
  out=saved.out;scanned=Number(saved.scanned||tested.size||0);rejects=saved.rejects&&typeof saved.rejects==='object'?saved.rejects:{};
  setStatus('途中保存から再開 ✅ 採用 '+out.length+'件｜確認済み '+tested.size+'件')
 }else{
  states=tags.map(tag=>({tag,cursor:'0',done:false,page:0,buffer:[]}));
  tested=new Set();out=[];scanned=0;rejects={};
  writeScan({version:1,signature:sig,states,tested:[],out,scanned,rejects,anchorPos,active:true,updatedAt:Date.now()})
 }
 const checkpoint=()=>writeScan({version:1,signature:sig,states,tested:[...tested],out,scanned,rejects,anchorPos,active:!stopRequested,updatedAt:Date.now()});
 const reject=reason=>{const key=String(reason||'その他');rejects[key]=Number(rejects[key]||0)+1};
 const acceptedCreators=new Set(out.map(creatorIdentity));
 async function fill(st){
  while(!stopRequested&&!st.done&&!st.buffer.length&&st.page<250){
   st.page++;
   setStatus('第二弾｜#'+st.tag+' 新着 '+st.page+'ページ｜採用 '+out.length+(mode==='all'?' / 全数':' / '+liveLimit()));
   const q=await newestHashtagPage(st.tag,st.cursor),rows=[];
   for(const raw of q.arr){const row=articleFromRaw(raw,{}),u=norm(row?.url);if(row&&u&&u!==norm(FINAL_URL))rows.push({...row,url:u})}
   rows.sort((a,b)=>new Date(b.publishAt||0).getTime()-new Date(a.publishAt||0).getTime());
   st.buffer=rows;
   if(q.last||!q.arr.length||q.cursor==null||String(q.cursor)===String(st.cursor))st.done=true;else st.cursor=String(q.cursor);
   checkpoint();
   if(!st.buffer.length&&!st.done)await sleep(45)
  }
 }
 for(const st of states)if(!st.buffer.length&&!st.done)await fill(st);
 while(!stopRequested&&out.length<liveLimit()&&states.some(st=>st.buffer.length||!st.done)&&scanned<20000){
  if(out.length>=liveLimit()){checkpoint();setStatus('指定件数 '+liveLimit()+' に到達｜採用 '+out.length+'件で停止');break}
  if(document.hidden){checkpoint();setStatus('バックグラウンド継続中｜進捗は逐次保存')}
  for(const st of states)if(!st.buffer.length&&!st.done)await fill(st);
  if(stopRequested){checkpoint();throw new Error('停止しました')}
  let chosenState=null,chosenRow=null,chosenTime=-Infinity;
  for(const st of states){const row=st.buffer[0];if(!row)continue;const t=new Date(row.publishAt||0).getTime();if(!chosenRow||t>chosenTime){chosenState=st;chosenRow=row;chosenTime=t}}
  if(!chosenRow)break;
  chosenState.buffer.shift();scanned++;
  const u=norm(chosenRow.url),creator=creatorIdentity(chosenRow),key=noteKey(u);
  const pair=chosenState.tag+'|'+key;
  if(tested.has(pair)){reject('同一記事重複');checkpoint();continue}
  if(!creator||acceptedCreators.has(creator)){tested.add(pair);reject(!creator?'クリエイターIDなし':'同一クリエイター重複');checkpoint();continue}
  tested.add(pair);checkpoint();
  if(excluded.urls.has(u)||excluded.creators.has(creator)||excluded.keys.has(key)){reject('前回掲載済み');checkpoint();continue}
  setStatus('第二弾｜#'+chosenState.tag+'｜確認 '+tested.size+'｜採用 '+out.length+(mode==='all'?' / 全数':' / '+liveLimit()));
  const audit=await specialTagAudit(chosenRow,chosenState.tag);
  if(stopRequested){checkpoint();throw new Error('停止しました')}
  if(!audit.ok){reject(audit.reason);checkpoint();continue}
  const requiresSingle=STRICT_FIRST_TAGS.has(chosenState.tag);
  if(requiresSingle){
   const single=await creatorSinglePublicArticle(chosenRow);
   if(stopRequested){checkpoint();throw new Error('停止しました')}
   if(!single){reject('公開記事が1件ではない');checkpoint();continue}
  }
  acceptedCreators.add(creator);
  out.push({...chosenRow,specialFirstNote:requiresSingle,specialSourceTag:chosenState.tag});
  const topRejects=Object.entries(rejects).sort((a,b)=>b[1]-a[1]).slice(0,3).map(([k,v])=>k+' '+v).join(' / ');
  setStatus('第二弾｜確認 '+tested.size+'｜採用 '+out.length+(topRejects?'｜除外上位 '+topRejects:''));
  checkpoint();
  await sleep(55)
 }
 checkpoint();
 return out.slice(0,liveLimit())
}
function saveSpecialLast(rows){
 const list=(rows||[]).filter(x=>x?.specialFirstNote).map(x=>({url:norm(x.url),urlname:String(x.urlname||''),creator:String(x.creator||''),key:String(x.key||''),at:Date.now()}));
 writeJSONKey(SPECIAL_LAST,{at:Date.now(),count:list.length,items:list,committed:false})
}
function commitSpecialLast({silent=false}={}){
 const last=readJSONKey(SPECIAL_LAST,null);
 const items=Array.isArray(last?.items)?last.items:[];
 if(!items.length){if(!silent)setStatus('前回の特別案件成功候補がありません',true);return 0}
 const current=specialExcluded(),seen=new Set(current.map(x=>String(x.key||noteKey(x.url)||'')+'|'+String(x.urlname||'').toLowerCase()));
 let added=0;
 for(const item of items){
  const k=String(item.key||noteKey(item.url)||'')+'|'+String(item.urlname||'').toLowerCase();
  if(seen.has(k))continue;
  seen.add(k);current.push({...item,confirmedAt:Date.now()});added++
 }
 writeJSONKey(SPECIAL_EXCLUDED,current);
 writeJSONKey(SPECIAL_LAST,{...last,committed:true,committedAt:Date.now()});
 updateExcludedCount();
 if(!silent)setStatus('成功分 '+added+'件を次回以降の除外対象へ登録しました ✅');
 return added
}
function clearSpecialExcluded(){
 const n=specialExcluded().length;
 if(!n){setStatus('除外登録は0件です');return}
 if(!page.confirm('初投稿者の除外登録 '+n+'件をすべて解除しますか？'))return;
 writeJSONKey(SPECIAL_EXCLUDED,[]);updateExcludedCount();setStatus('初投稿者の除外登録をクリアしました')
}
function updateExcludedCount(){
 const e=document.querySelector('[data-excluded-count]');if(e)e.textContent='除外 '+specialExcluded().length+'件'
}

async function articleMetaImage(url,timeout=45000){
 try{
  const html=await xhr(url,'text',timeout),doc=new DOMParser().parseFromString(String(html||''),'text/html');
  return mediaUrl(doc.querySelector('meta[property="og:image"]')?.content||doc.querySelector('meta[name="twitter:image"]')?.content||'')
 }catch{return''}
}
async function creatorProfile(id){
 if(!id)return null;
 try{
  const p=await xhrJSON('https://note.com/api/v2/creators/'+encodeURIComponent(id)),d=p?.data??p??{},u=d.creator||d.user||d;
  const rawProfile=u.profile??u.description??u.bio??u.introduction??u.self_introduction??u.note_intro;
  return{
   profileText:contentApi?.clean?.(rawProfile??'')||'',
   profileVerifiedEmpty:rawProfile==null&&u.profile===null||typeof rawProfile==='string'&&!rawProfile.trim(),
   presentationAccount:String(u.urlname||u.urlName||u.url_name||'').toLowerCase(),
   qualityProfile:qualityCall('profileEvidence',[u,id],null),
   creator:String(u.nickname||u.name||id).trim(),
   avatar:mediaUrl(u.user_profile_image_url||u.profile_image_url||u.profileImageUrl||u.user_profile_image_path||u.profile_image_path||u.profileImagePath||u.icon_url||u.image_url||'')
  }
 }catch{return null}
}
function activityLabelFromText(text){
 const t=String(text||'').replace(/\s+/g,' ');
 const rules=[
  [/(?:生成AI|ChatGPT|AI画像|AIイラスト|人工知能|プロンプト)/ig,'AI・創作'],
  [/(?:小説|詩|短歌|俳句|エッセイ|創作|物語|漫画|イラスト)/ig,'創作・表現'],
  [/(?:子育て|育児|家族|暮らし|日常|生活)/ig,'暮らし・日常'],
  [/(?:仕事|働き方|キャリア|副業|フリーランス|転職|ビジネス)/ig,'仕事・働き方'],
  [/(?:勉強|学習|資格|読書|本|教育|学び)/ig,'学び・読書'],
  [/(?:写真|カメラ|旅行|旅|散歩|観光)/ig,'写真・旅'],
  [/(?:料理|レシピ|食事|グルメ|カフェ)/ig,'食・料理'],
  [/(?:音楽|映画|アニメ|ゲーム|舞台|ドラマ)/ig,'エンタメ'],
  [/(?:プログラミング|開発|Web|アプリ|デザイン|IT)/ig,'IT・デザイン'],
  [/(?:お金|家計|資産運用|投資|NISA|株)/ig,'お金・暮らし']
 ];
 const scored=rules.map(([re,label])=>{const m=t.match(re);return{label,count:m?.length||0}}).filter(x=>x.count>0).sort((a,b)=>b.count-a.count);
 if(!scored.length)return'日々のことや気づきを発信';
 const labels=scored.slice(0,2).map(x=>x.label);
 return labels.join('・')+'について発信'
}
async function creatorActivity(row){
 const id=String(row?.urlname||'').trim();if(!id)return'日々のことや気づきを発信';
 try{
  const [prof,contents]=await Promise.all([
   xhrJSON('https://note.com/api/v2/creators/'+encodeURIComponent(id)).catch(()=>({})),
   creatorContents(id,1,true).catch(()=>({}))
  ]);
  const p=prof?.data?.creator||prof?.data?.user||prof?.data||prof||{};
  const list=contentList(contents).slice(0,6);
  const dump=[
   p.profile,p.description,p.bio,p.introduction,p.self_introduction,p.note_intro,
   ...list.flatMap(x=>[x?.name,x?.title,x?.description,x?.body_text]),
   row?.title
  ].filter(Boolean).join(' ');
  return activityLabelFromText(dump)
 }catch{return activityLabelFromText(row?.title||'')}
}
async function enrich(row,{preparedProfile,requested=contentOptions,artworkTimeout=45000}={}){
 let note={},user={},profile=null;
 const notePromise=scopeNote(row.key).catch(()=>({}));
 const profilePromise=preparedProfile?Promise.resolve(preparedProfile):row.urlname?creatorProfile(row.urlname).catch(()=>null):Promise.resolve(null);
 const [payload,selectedProfile]=await Promise.all([notePromise,profilePromise]);
 note=payload?.data||payload||{};user=note.user||note.author||{};
 if(!articleSafetyCheck(row,note).ok)return null;
 if(preparedProfile&&scopeIdentityMismatch(row,note))return null;
 profile=row.urlname?selectedProfile:await creatorProfile(String(user.urlname||'')).catch(()=>null);
 // No published profile: skip this candidate before generating or inserting an image.
 if(!row.finalMarker&&(row.presentation?.status==='unavailable'||requested?.content==='profile'&&!String(profile?.profileText||'').trim()))return null;
 const summarySelection=await summarySelectArticle(row,note);if(!summarySelection)return null;
 row=summarySelection.row;note=summarySelection.note;user=note.user||note.author||{};
 if(!articleSafetyCheck(row,note).ok)return null;
 let thumb=mediaUrl(note.eyecatch_url||note.image_url||note.imageUrl||note.thumbnail_url||note.thumbnailUrl||note.eyecatch?.url||note.eyecatch_image?.url||note.eyecatchImage?.url||note.image?.url||note.thumbnail?.url||row.thumbUrl||'');
 if(row.magazineListedArticle&&typeof note.eyecatch==='string'&&note.eyecatch.trim())thumb=mediaUrl(note.eyecatch)||thumb;
 // The selected article's own official OGP is the existing fallback for an unset eyecatch.
 if(!thumb)thumb=await articleMetaImage(row.url,artworkTimeout);
 let avatar=mediaUrl(user.user_profile_image_url||user.profileImageUrl||user.profile_image_url||user.user_profile_image_path||user.profile_image_path||user.profileImagePath||profile?.avatar||row.actorImageUrl||'');
 const result={
  ...row,profileText:String(profile?.profileText||''),presentation:composePresentation(row,note,profile,requested),
  creator:String(profile?.creator||user.nickname||user.name||row.creator||row.urlname||'noteクリエイター').trim(),
  actorImageUrl:avatar,
  thumbUrl:thumb,
  title:String(note.name||note.title||row.title||'無題の記事').trim()
 };
 return qualityCall('acquired',[result,{target:row.urlname,note,profile:profile?.qualityProfile,selected:row,normalizedProfile:true}],result)
}
async function fetchMagazineMember(urlname,existingKeys){
 const [profile,newest]=await Promise.all([creatorProfile(urlname),creatorContents(urlname,1,true).catch(()=>null)]);
 const unavailable={row:null,unavailable:true,pinnedFallback:false,already:false};
 if(profile?.presentationAccount!==urlname||!profile.profileText)return unavailable;
 const creator={urlname,creator:profile.creator,actorImageUrl:profile.avatar};
 const toArticle=raw=>{
  const row=articleFromRaw(raw,creator);
  if(!row)return null;
  const identity=scopeUrlIdentity(row.url);
  return identity.account===urlname&&identity.key===row.key&&!scopeIdentityMismatch(row,raw?.note||raw)?row:null;
 };
 const requested={size:'thin',content:'profile'};
 const prepare=async(row,pinnedFallback)=>{
  if(existingKeys.has(row.key))return{row:null,unavailable:false,pinnedFallback:false,already:true};
  const prepared=await enrich({...row,presentation:requested},{preparedProfile:profile,requested});
  return prepared?{row:{...prepared,articleSelection:pinnedFallback?'pinned-fallback':'latest'},unavailable:false,pinnedFallback,already:false}:null;
 };
 let latest;
 for(const raw of contentList(newest)){latest=toArticle(raw);if(latest)break}
 if(latest){const result=await prepare(latest,false);if(result)return result}
 if(stopRequested)throw new Error('停止しました');
 const pinnedList=await creatorContents(urlname,1,false).catch(()=>null);
 const pinnedRaw=contentList(pinnedList).find(raw=>[raw,raw?.note].some(note=>note?.isPinned===true||note?.is_pinned===true));
 const pinned=pinnedRaw?toArticle(pinnedRaw):null;
 return pinned&&pinned.key!==latest?.key?(await prepare(pinned,true))||unavailable:unavailable;
}
async function buildMagazineMemberRows(anchorPos,resume,existingKeys){
 resetSourceScopeNotes();
 const saved=resume?readMagazineMemberScan():null;
 const scan=saved?.version===2?saved:{version:2,anchorPos,next:0,rows:[],unavailable:0,already:0};
 const target=SELECT_MAGAZINE_MEMBERS.length;
 while(scan.next<target){
  if(stopRequested)throw new Error('停止しました');
  if(imagePauseRequested)break;
  const members=SELECT_MAGAZINE_MEMBERS.slice(scan.next,scan.next+3);
  setStatus('共同運営メンバー '+scan.next+'/'+target+'人を確認｜記事とプロフィールを取得中');
  const batch=await Promise.all(members.map(member=>fetchMagazineMember(member,existingKeys)));
  if(stopRequested)throw new Error('停止しました');
  for(const result of batch){
   if(result.row)scan.rows.push(result.row);
   scan.unavailable+=Number(result.unavailable);
   scan.already+=Number(result.already);
  }
  scan.next+=members.length;
 }
 if(imagePauseRequested){
  writeMagazineMemberScan({...scan,paused:true});
  throw Object.assign(new Error('メンバー取得 '+scan.next+'/'+target+'人まで記録。「再開」で続きから'),{code:'MAGAZINE_MEMBERS_PAUSED'});
 }
 const rows=scan.rows.filter(row=>!existingKeys.has(row.key)).map((row,index)=>({...row,index:index+1}));
 const selection={magazineMembers:true,target,accepted:rows.length,unavailable:scan.unavailable,pinnedFallbacks:rows.filter(row=>row.articleSelection==='pinned-fallback').length,already:scan.already+scan.rows.length-rows.length};
 return{rows,selection};
}
async function buildRows(input,special=false,workmom=false,parenting=false){
 resetSourceScopeNotes();
 const prepared=!parenting&&!workmom&&!special;
 const magazineArticles=prepared&&input.choice==='magazine-articles',listedTags=prepared&&input.choice==='listed-tags';
 const requested=input.explicitListedArticles||listedTags?contentOptions:{size:'thin',content:'profile'},profiles=new Map();
 const loadMagazineProfile=account=>{
  if(!profiles.has(account))profiles.set(account,creatorProfile(account));
  return profiles.get(account);
 };
 const prepare=async row=>{
  if(excludedCreator(row))return null;
  if(input.articleLikesAppend){
   const identity=scopeUrlIdentity(row.url);
   if(!identity.key||identity.key!==scopeArticleKey(row.key)||!identity.account||identity.account!==scopeAccount(row.urlname))return null;
   const response=await scopeNote(row.key),note=response?.data||response||{},author=note.user||note.author||{};
   if(scopeArticleKey(note.key)!==identity.key||scopeAccount(author.urlname||author.urlName)!==identity.account||note.is_draft===true||note.is_published===false)return null;
   const options={size:'thin',content:'name'};
   const result=await enrich({...row,sourceArticleExact:true,presentation:options},{preparedProfile:{},requested:options,artworkTimeout:9000});
   return result?.thumbUrl?result:null;
  }
  if(!magazineArticles&&!listedTags)return enrich(row);
  const account=row.urlname;
  if((input.explicitListedArticles||listedTags)&&requested.content!=='profile'){
   const rowPrepared=await enrich({...row,sourceArticleExact:true,presentation:requested},{preparedProfile:{},requested});
   return rowPrepared?.thumbUrl?rowPrepared:null;
  }
  const profile=await loadMagazineProfile(account);
  if(profile?.presentationAccount!==account)return null;
  const magazineProfileOmitted=requested.content==='profile'&&profile.profileText===''&&profile.profileVerifiedEmpty===true;
  if(requested.content==='profile'&&!profile.profileText&&!magazineProfileOmitted)return null;
  const options=magazineProfileOmitted?{size:requested.size,content:'name'}:requested;
  const preparedRow=await enrich({...row,...(magazineProfileOmitted?{magazineProfileOmitted:true}:{}),...(input.explicitListedArticles?{sourceArticleExact:true}:{}),presentation:options},{preparedProfile:profile,requested:options});
  return preparedRow?.thumbUrl?preparedRow:null;
 };
 if(magazineArticles)prepare.preloadMagazineProfile=row=>requested.content==='profile'&&row?.urlname&&!excludedCreator(row)?loadMagazineProfile(row.urlname):null;
 if(input.magazineCreator===true)prepare.magazineCreator=true;
 const raw=parenting?await collectParenting(input.mode,input.count):workmom?await collectWorkmom(input.mode,input.count):special?await collectFirstNoteSpecial(input.mode,input.count,input.specialTags):await collectUnified(input.sources,input.mode,input.count,input.choice,prepare,input.existingMagazineKeys,input.articleLikesAppend);
 const seen=new Set(),rows=[];
 for(const row of raw){
  const u=norm(row?.url);if(!u||excludedCreator(row)||u===norm(FINAL_URL)||seen.has(u))continue;
  seen.add(u);rows.push({...row,url:u,specialFirstNote:special||Boolean(row.specialFirstNote)})
 }
 if(magazineArticles||listedTags||input.articleLikesAppend)return rows.map((row,index)=>({...row,index:index+1}));
 if(!rows.length)return [];
 const final={
  likerKey:'final-performance-math',urlname:'fuku444',creator:'実績の算数',
  actorUrl:'https://note.com/fuku444',actorImageUrl:'',url:FINAL_URL,
  title:'実績の算数│3日半で0→1達成',key:FINAL_KEY,publishAt:null,thumbUrl:'',finalMarker:true
 };
 if(prepared){
  const appendix=await enrich(final);
  return [...rows,...(appendix?[appendix]:[])].map((row,i)=>({...row,index:i+1}));
 }
 rows.push(final);
 const out=[];
 for(let i=0;i<rows.length;i+=8){
  if(stopRequested)throw new Error('停止しました');
  setStatus('画像情報 '+out.length+'/'+rows.length+'…');
  out.push(...(await Promise.all(rows.slice(i,i+8).map(row=>enrich(row)))).filter(Boolean))
 }
 return out.map((x,i)=>({...x,index:i+1,finalMarker:Boolean(x.finalMarker||norm(x.url)===norm(FINAL_URL))}))
}

async function buildRowsFromSavedSpecial(maxCount){
 resetSourceScopeNotes();
 const scan=readScan(),saved=Array.isArray(scan?.out)?scan.out:[];
 if(!saved.length)throw new Error('保存済みの採用候補がありません');
 const n=Math.max(1,Math.min(saved.length,Number(maxCount)||saved.length));
 const seen=new Set(),rows=[];
 for(const row of saved.slice(0,n)){
  const u=norm(row?.url);if(!u||excludedCreator(row)||u===norm(FINAL_URL)||seen.has(u))continue;
  seen.add(u);rows.push({...row,url:u,specialFirstNote:true})
 }
 rows.push({
  likerKey:'final-performance-math',urlname:'fuku444',creator:'実績の算数',
  actorUrl:'https://note.com/fuku444',actorImageUrl:'',url:FINAL_URL,
  title:'実績の算数│3日半で0→1達成',key:FINAL_KEY,publishAt:null,thumbUrl:'',finalMarker:true
 });
 const out=[];
 for(let i=0;i<rows.length;i+=5){
  if(stopRequested)throw new Error('停止しました');
  setStatus('保存済み採用分｜画像情報 '+out.length+'/'+rows.length+'…');
  out.push(...(await Promise.all(rows.slice(i,i+5).map(enrich))).filter(Boolean))
 }
 return out.map((x,i)=>({...x,index:i+1,finalMarker:Boolean(x.finalMarker||norm(x.url)===norm(FINAL_URL))}))
}
function speedAssetUrl(value,width){return resizedNoteArtwork(value,width,width===720)}
async function bitmapFromUrl(url){
 if(!url)return null;
 try{const blob=await xhr(url,'blob',45000);if('createImageBitmap'in page)return await page.createImageBitmap(blob);return await new Promise((resolve,reject)=>{const img=new page.Image(),u=page.URL.createObjectURL(blob);img.onload=()=>{page.URL.revokeObjectURL(u);resolve(img)};img.onerror=()=>{page.URL.revokeObjectURL(u);reject(new Error('画像読込失敗'))};img.src=u})}catch{return null}
}
function rounded(ctx,x,y,w,h,r){const rr=Math.min(r,w/2,h/2);ctx.beginPath();ctx.moveTo(x+rr,y);ctx.arcTo(x+w,y,x+w,y+h,rr);ctx.arcTo(x+w,y+h,x,y+h,rr);ctx.arcTo(x,y+h,x,y,rr);ctx.arcTo(x,y,x+w,y,rr);ctx.closePath()}
function circle(ctx,x,y,r){ctx.beginPath();ctx.arc(x,y,r,0,Math.PI*2);ctx.closePath()}
function fit(ctx,text,max){let s=String(text||'');if(ctx.measureText(s).width<=max)return s;while(s&&ctx.measureText(s+'…').width>max)s=[...s].slice(0,-1).join('');return s+'…'}
function lines(ctx,text,maxWidth,maxLines){const chars=[...String(text||'')],out=[];let line='';for(let i=0;i<chars.length;i++){const test=line+chars[i];if(line&&ctx.measureText(test).width>maxWidth){out.push(line);line=chars[i];if(out.length===maxLines-1){line=chars.slice(i).join('');break}}else line=test}if(line&&out.length<maxLines){while(line&&ctx.measureText(line+(line.length<String(text||'').length?'…':'')).width>maxWidth)line=[...line].slice(0,-1).join('');out.push(line+(out.length===maxLines-1&&line.length<String(text||'').length?'…':''))}return out.slice(0,maxLines)}
function designHash(value){
 let h=2166136261;
 for(const ch of String(value||'')){h^=ch.codePointAt(0)||0;h=Math.imul(h,16777619)}
 return h>>>0
}

// BEGIN CONTRAST AND DISTINCT PATTERNS
function thinDesignOrdinal(row){
 const position=Number(row?.index);
 if(Number.isSafeInteger(position)&&position>0)return position-1;
 const saved=Number(row?.designIndex);
 if(Number.isSafeInteger(saved)&&saved>=0)return saved;
 return 0;
}
function drawDistinctThinDecor(ctx,row,theme,baseCount){
 // Existing compositions and type sizes remain intact. Successive pools add
 // broad, different ornaments rather than cycling back to the same picture.
 const ordinal=thinDesignOrdinal(row),variant=Math.floor(ordinal/baseCount),height=ctx.canvas?.height||H;
 if(variant===0)return;
 const kind=(variant-1)%8,rank=Math.floor((variant-1)/8),gap=28+rank*3;
 ctx.save();ctx.strokeStyle=theme.accent;ctx.fillStyle=theme.accent;
 ctx.lineWidth=2.5;ctx.globalAlpha=.23;
 if(kind===0){
  for(let x=-height;x<W+height;x+=gap){ctx.beginPath();ctx.moveTo(x,0);ctx.lineTo(x+height,height);ctx.stroke()}
 }else if(kind===1){
  for(let y=14;y<height;y+=gap)for(let x=14;x<W;x+=gap){ctx.beginPath();ctx.arc(x,y,4+rank,0,Math.PI*2);ctx.fill()}
 }else if(kind===2){
  for(let x=-gap;x<W;x+=gap*2){ctx.beginPath();ctx.moveTo(x,height/2);ctx.bezierCurveTo(x+gap/2,4,x+gap*1.5,height-4,x+gap*2,height/2);ctx.stroke()}
 }else if(kind===3){
  for(let y=10;y<height;y+=gap)for(let x=10;x<W;x+=gap){ctx.beginPath();ctx.moveTo(x,y);ctx.lineTo(x+gap/2,y+gap/2);ctx.lineTo(x,y+gap);ctx.lineTo(x-gap/2,y+gap/2);ctx.closePath();ctx.stroke()}
 }else if(kind===4){
  for(let x=0;x<W;x+=gap*3)for(const radius of [gap*.5,gap,gap*1.5]){ctx.beginPath();ctx.arc(x,height/2,radius,0,Math.PI*2);ctx.stroke()}
 }else if(kind===5){
  for(let y=14;y<height;y+=gap)for(let x=14;x<W;x+=gap){ctx.beginPath();ctx.moveTo(x-7,y);ctx.lineTo(x+7,y);ctx.moveTo(x,y-7);ctx.lineTo(x,y+7);ctx.stroke()}
 }else if(kind===6){
  for(let x=-gap;x<W+gap;x+=gap){ctx.beginPath();ctx.moveTo(x,0);ctx.lineTo(x+gap/2,height);ctx.lineTo(x+gap,0);ctx.stroke()}
 }else{
  for(let y=0;y<height;y+=gap){ctx.beginPath();ctx.moveTo(0,y);for(let x=gap/2;x<W+gap;x+=gap/2)ctx.lineTo(x,y+(Math.round(x/(gap/2))%2?10:-10));ctx.stroke()}
 }
 // A wide ornamental rail encodes the non-repeating pool even when large
 // white/black assets cover most of the background. It uses no extra label.
 // Each base-4 digit is a visible joined shape across the full banner width.
 let code=variant;
 ctx.globalAlpha=.75;ctx.lineWidth=2;
 const cell=W/12;
 for(let i=0;i<12;i++){
  const digit=code%4;code=Math.floor(code/4);
  const x=i*cell+5,right=(i+1)*cell-5;
  ctx.beginPath();ctx.moveTo(x,height-6);
  if(digit===0){ctx.lineTo(x+(right-x)/3,height-10);ctx.lineTo(right,height-6)}
  else if(digit===1){ctx.lineTo(x+(right-x)/2,height-13);ctx.lineTo(right,height-6)}
  else if(digit===2){ctx.lineTo(x+(right-x)/3,height-13);ctx.lineTo(x+(right-x)*2/3,height-13);ctx.lineTo(right,height-6)}
  else{ctx.lineTo(x+(right-x)/4,height-12);ctx.lineTo(x+(right-x)/2,height-6);ctx.lineTo(x+(right-x)*3/4,height-12);ctx.lineTo(right,height-6)}
  ctx.stroke();
 }
 ctx.restore();
}
function drawThinContrastFrame(ctx,path){
 // Both colours are always drawn AFTER the bitmap. Neither a white nor a
 // black image can paint over its own boundary or merge with either UI theme.
 ctx.save();ctx.globalAlpha=1;ctx.setLineDash([]);
 ctx.strokeStyle='#18222f';ctx.lineWidth=4;path();ctx.stroke();
 ctx.strokeStyle='#ffffff';ctx.lineWidth=2;path();ctx.stroke();
 ctx.restore();
}
function drawFinalDistinctRail(ctx,row,layout,theme){
 const medium=ctx.canvas.height>H,left=medium?20:(layout.text?.[0]??100),width=medium?W-40:(layout.text?.[2]??455),bottom=ctx.canvas.height-6;
 // An odd multiplication is bijective modulo 2^24: within practical note
 // batch sizes every ordinal changes this whole geometric ornament. Draw it
 // last in the free strip below the name, never over an icon or article image.
 let code=(Math.imul(thinDesignOrdinal(row),0x9e3779b1)>>>0)&0xffffff;
 ctx.save();ctx.globalAlpha=.9;ctx.strokeStyle=theme.accent;ctx.lineWidth=2;ctx.setLineDash([]);
 const cell=width/12;
 for(let i=0;i<12;i++){
  const digit=code%4;code=Math.floor(code/4);const x=left+i*cell+2,right=left+(i+1)*cell-2;
  ctx.beginPath();ctx.moveTo(x,bottom);
  if(digit===0){ctx.lineTo(x+(right-x)/3,bottom-4);ctx.lineTo(right,bottom)}
  else if(digit===1){ctx.lineTo(x+(right-x)/2,bottom-7);ctx.lineTo(right,bottom)}
  else if(digit===2){ctx.lineTo(x+(right-x)/3,bottom-7);ctx.lineTo(x+(right-x)*2/3,bottom-7);ctx.lineTo(right,bottom)}
  else{ctx.lineTo(x+(right-x)/4,bottom-6);ctx.lineTo(x+(right-x)/2,bottom);ctx.lineTo(x+(right-x)*3/4,bottom-6);ctx.lineTo(right,bottom)}
  ctx.stroke();
 }
 ctx.restore();
}
function finishThinContrast(canvas,row,layout,theme={accent:'#267b91'}){
 const ctx=canvas.getContext('2d'),[ax,originalAy,originalAr]=layout.avatar,ay=layout.profileOnly?70:originalAy,ar=layout.profileOnly?Math.max(32,originalAr):originalAr;
 drawFinalDistinctRail(ctx,row,layout,theme);
 drawThinContrastFrame(ctx,()=>layout.shape==='square'?rounded(ctx,ax-ar,ay-ar,ar*2,ar*2,10):circle(ctx,ax,ay,ar));
 if(!layout.profileOnly){const [x,y,w,h]=layout.thumb;drawThinContrastFrame(ctx,()=>rounded(ctx,x,y,w,h,layout.radius||8))}
 drawThinContrastFrame(ctx,()=>rounded(ctx,2,2,canvas.width-4,canvas.height-4,11));
 return canvas;
}
function mediumTextParts(value){
 const text=String(value||'');
 return typeof Intl?.Segmenter==='function'?Array.from(new Intl.Segmenter('ja',{granularity:'grapheme'}).segment(text),part=>part.segment):Array.from(text);
}
function mediumTextLines(ctx,value,width,{honorific=false}={}){
 const out=[];
 for(const paragraph of String(value||'').replace(/\r\n?/g,'\n').split('\n')){
  let line='';const parts=mediumTextParts(paragraph);
  for(let index=0;index<parts.length;index++){
   let part=parts[index];
   if(honorific&&index===parts.length-2&&part==='さ'&&parts[index+1]==='ん'){part='さん';index++}
   const next=line+part;
   if(line&&ctx.measureText(next).width>width){
    // Prefer an existing word boundary for Latin text. Japanese still uses
    // measured grapheme wrapping, while the original manual lines stay intact.
    const wordContinues=/[A-Za-z0-9]$/.test(line)&&/^[A-Za-z0-9]/.test(part),space=line.lastIndexOf(' ');
    const noStart=/^[、。，．・：；？！ー…‥）〕］｝〉》」』】〙〗〟’”｠»ヽヾ々〻ゝゞぁぃぅぇぉっゃゅょゎゕゖァィゥェォッャュョヮヵヶ,.:;!?\)\]\}]/u.test(part),noEnd=/[（〔［｛〈《「『【〖〘〚‘“\(\[\{]$/u.test(line);
    if(line.endsWith(' ')){out.push(line.trimEnd());line=part}
    else if((wordContinues||noStart&&/[A-Za-z0-9]$/.test(line))&&space>0){out.push(line.slice(0,space));line=line.slice(space+1)+part}
    else if(noStart||noEnd){const previous=mediumTextParts(line),last=previous.pop();if(previous.length)out.push(previous.join(''));line=last+part}
    else{out.push(line);line=part}
   }else line=next;
  }
  out.push(line);
 }
 return out;
}
function drawThinArticleTitle(ctx,row,theme,layout){
 if(row.presentation?.content==='name'&&!row.magazineProfileOmitted)return;
 const [left,,width]=layout.text,height=ctx.canvas.height,maxHeight=Math.min(132,height-44);
 let fontSize=26,wrapped=[];
 for(;fontSize>=18;fontSize--){
  ctx.font='700 '+fontSize+'px system-ui,-apple-system,sans-serif';
  wrapped=mediumTextLines(ctx,row.title,width);
  if(wrapped.length*Math.ceil(fontSize*1.25)<=maxHeight)break;
 }
 fontSize=Math.max(18,fontSize);
 const step=Math.ceil(fontSize*1.25),maxLines=Math.max(1,Math.floor(maxHeight/step));
 const shown=wrapped.slice(0,maxLines);
 ctx.font='700 '+fontSize+'px system-ui,-apple-system,sans-serif';
 if(wrapped.length>maxLines){
  const characters=mediumTextParts(shown[maxLines-1]);
  while(characters.length&&ctx.measureText(characters.join('')+'…').width>width)characters.pop();
  shown[maxLines-1]=characters.join('')+'…';
 }
 const top=Math.floor((height-shown.length*step)/2);
 ctx.fillStyle=theme.bg;rounded(ctx,left-5,top-6,width+10,shown.length*step+12,6);ctx.fill();
 ctx.fillStyle=theme.ink;ctx.textBaseline='top';ctx.textAlign='start';
 shown.forEach((line,i)=>ctx.fillText(line,left,top+i*step,width));
 if(row.presentation)row.presentationRender={width:W,height,fontSize,content:row.presentation.content,nameTruncated:false};
}
function drawMediumThinCard(row,avatar,thumb,theme){
 const canvas=document.createElement('canvas');canvas.width=W;canvas.height=MEDIUM_THUMBNAIL_HEIGHT;
 const originalContext=canvas.getContext('2d'),ctx=typeof qualityCall==='function'?qualityCall('observeContext',[originalContext,row,canvas.width,canvas.height],originalContext):originalContext;
 ctx.fillStyle=theme.bg;ctx.fillRect(0,0,canvas.width,canvas.height);
 drawDistinctThinDecor(ctx,row,theme,1);
 const content=row.presentation?.content||'name',nameOnly=content==='name',tx=454,tw=382;
 const [ix,iy,iw,ih]=MEDIUM_ARTICLE_FRAME,ax=479,ay=42,ar=23;
 ctx.fillStyle=theme.panel;rounded(ctx,ix,iy,iw,ih,10);ctx.fill();
 if(!thumb){
  ctx.save();ctx.fillStyle=theme.muted;ctx.font='700 22px system-ui,-apple-system,sans-serif';ctx.textAlign='center';ctx.textBaseline='middle';ctx.fillText(row.profileOnly?'公開記事なし':'記事画像なし',ix+iw/2,iy+ih/2);ctx.restore();
 }
 ctx.fillStyle=theme.soft;circle(ctx,ax,ay,ar);ctx.fill();
 if(avatar){
  const sw=avatar.width||avatar.naturalWidth||1,sh=avatar.height||avatar.naturalHeight||1,scale=Math.max(ar*2/sw,ar*2/sh),dw=sw*scale,dh=sh*scale;
  ctx.save();circle(ctx,ax,ay,ar);ctx.clip();ctx.drawImage(avatar,ax-dw/2,ay-dh/2,dw,dh);ctx.restore();
 }else{
  ctx.save();ctx.fillStyle=theme.muted;ctx.font='700 18px system-ui,-apple-system,sans-serif';ctx.textAlign='center';ctx.textBaseline='middle';ctx.fillText(mediumTextParts(row.creator||'n')[0]||'n',ax,ay);ctx.restore();
 }
 if(nameOnly){
  drawThinArticleTitle(ctx,row,theme,{text:[tx,0,tw]});
  return finishThinContrast(canvas,row,{avatar:[ax,ay,ar],thumb:MEDIUM_ARTICLE_FRAME,shape:'circle',radius:10},theme);
 }
 // Medium: the article artwork stays on the left and ONLY the creator's
 // introduction fills the remaining right-side panel. No caption/label.
 const sourceText=String(row.presentation?.text||'').replace(/（抜粋）/g,'').trim();
 const bodyTop=78,textTop=85,rightBottom=342;
 ctx.fillStyle=theme.bg;rounded(ctx,tx-5,bodyTop-5,tw+9,345-bodyTop,6);ctx.fill();
 ctx.save();ctx.beginPath();ctx.rect(tx,textTop,tw,rightBottom-textTop);ctx.clip();
 ctx.fillStyle=theme.ink;ctx.textBaseline='top';ctx.textAlign='start';
 let fontSize=20,lineHeight=27,allLines=[];
 for(let px=20;px>=15;px--){
  ctx.font='500 '+px+'px system-ui,-apple-system,sans-serif';
  const lines=mediumTextLines(ctx,sourceText,tw);
  const step=Math.ceil(px*1.35);
  fontSize=px;lineHeight=step;allLines=lines;
  if(lines.length*step<=rightBottom-textTop)break;
 }
 ctx.font='500 '+fontSize+'px system-ui,-apple-system,sans-serif';
 const maxLines=Math.max(1,Math.floor((rightBottom-textTop)/lineHeight)),truncated=allLines.length>maxLines,bodyLines=allLines.slice(0,maxLines);
 if(truncated&&bodyLines.length){let parts=mediumTextParts(bodyLines.at(-1));while(parts.length&&ctx.measureText(parts.join('')+'…').width>tw)parts.pop();bodyLines[bodyLines.length-1]=parts.join('')+'…'}
 bodyLines.forEach((line,index)=>ctx.fillText(line,tx,textTop+index*lineHeight));ctx.restore();
 row.presentationRender={width:W,height:MEDIUM_THUMBNAIL_HEIGHT,fontSize,content,excerpt:truncated,nameTruncated:false,sourceLength:mediumTextParts(sourceText).length};
 finishThinContrast(canvas,row,{avatar:[ax,ay,ar],thumb:[ix,iy,iw,ih],shape:'circle',radius:10},theme);
 return canvas;
}
function finishThinPresentation(canvas,row,avatar,thumb,theme,layout){
 return row.presentation?.size==='medium'?drawMediumThinCard(row,avatar,thumb,theme):finishThinContrast(canvas,row,layout,theme);
}
// END CONTRAST AND DISTINCT PATTERNS

function randomThinTheme(row){
 const themes=[
  {bg:'#ffffff',panel:'#ffffff',ink:'#101827',muted:'#64748b',line:'#d8e1ea',accent:'#22c3ee',soft:'#edfaff',kind:'minimal'},
  {bg:'#eef8ff',panel:'#ffffff',ink:'#10243a',muted:'#557086',line:'#b9d9ec',accent:'#5faee3',soft:'#dff3ff',kind:'wave'},
  {bg:'#fff8ed',panel:'#fffdf8',ink:'#33271e',muted:'#806b58',line:'#ead6ba',accent:'#e4a24d',soft:'#fff0d7',kind:'paper'},
  {bg:'#0b1622',panel:'#101f2e',ink:'#f5fbff',muted:'#9cc6da',line:'#294b60',accent:'#4ee6d6',soft:'#153544',kind:'cyber'},
  {bg:'#f7f7f7',panel:'#ffffff',ink:'#151515',muted:'#666666',line:'#cdcdcd',accent:'#111111',soft:'#eeeeee',kind:'mono'},
  {bg:'#effcf6',panel:'#fbfffd',ink:'#17352b',muted:'#58776b',line:'#bfe3d4',accent:'#37b98a',soft:'#dff7ed',kind:'ticket'},
  {bg:'#f7f1ff',panel:'#ffffff',ink:'#24143a',muted:'#745b8d',line:'#d9c5ee',accent:'#9c6ade',soft:'#eee2ff',kind:'orbit'},
  {bg:'#fff0f2',panel:'#fffafb',ink:'#3a1d27',muted:'#8a6170',line:'#efc5cf',accent:'#e76f91',soft:'#ffe1e8',kind:'stripe'},
  {bg:'#f3fbff',panel:'#ffffff',ink:'#12324a',muted:'#5d7587',line:'#c7ddea',accent:'#2b9ed8',soft:'#e5f5fc',kind:'grid'},
  {bg:'#fffdf3',panel:'#fffef8',ink:'#362f19',muted:'#7d7350',line:'#eadf9d',accent:'#d8b931',soft:'#fff6be',kind:'dots'},
  {bg:'#f4f8ff',panel:'#ffffff',ink:'#17243c',muted:'#65728b',line:'#ccd6eb',accent:'#5a74d6',soft:'#e7edff',kind:'diagonal'},
  {bg:'#fff5fa',panel:'#ffffff',ink:'#351a2b',muted:'#856278',line:'#eccdde',accent:'#d956a0',soft:'#ffe5f3',kind:'corner'},
  {bg:'#f3fff9',panel:'#ffffff',ink:'#15372a',muted:'#5f7d70',line:'#c5e7d7',accent:'#2da974',soft:'#e4f8ef',kind:'frame'},
  {bg:'#fff8f1',panel:'#fffdf9',ink:'#3b281a',muted:'#876d59',line:'#ead5c0',accent:'#e37b3d',soft:'#ffead8',kind:'split'},
  {bg:'#f9f6ff',panel:'#ffffff',ink:'#291c40',muted:'#75658a',line:'#d9cfeb',accent:'#7d5bc8',soft:'#eee6ff',kind:'ribbon'},
  {bg:'#effcff',panel:'#fbffff',ink:'#12343b',muted:'#5a7880',line:'#bfe4e8',accent:'#26afbd',soft:'#ddf7fa',kind:'bubbles'},
  {bg:'#fff7e8',panel:'#fffdfa',ink:'#382719',muted:'#88705a',line:'#efd9b7',accent:'#ef9c36',soft:'#ffebc8',kind:'sunrise'},
  {bg:'#f6fbf4',panel:'#ffffff',ink:'#22351c',muted:'#6f8069',line:'#d2e3cc',accent:'#69a850',soft:'#eaf5e4',kind:'zigzag'},
  {bg:'#eef5ff',panel:'#f9fbff',ink:'#16263d',muted:'#60738d',line:'#c3d3e9',accent:'#3f7fc5',soft:'#dce9f8',kind:'glass'},
  {bg:'#fffef7',panel:'#ffffff',ink:'#28251b',muted:'#77705d',line:'#ddd4b6',accent:'#b69443',soft:'#f6efd7',kind:'notebook'}
 ];
 const extraKinds=['chevron','cross','rings','pixel','dash','capsule','mountain','constellation','ladder','barcode','stamp','triangle','halftone','arc','beam','columns','steps','mesh','sprinkles','focus','lineburst','stack','circuit','seam','cloud','petal','tiles','radar','bracket','horizon'];
 const palettes=[
  ['#f4fbff','#ffffff','#142b3b','#607b8b','#cae2ed','#2da9d2','#e5f6fc'],
  ['#fff8fb','#ffffff','#3b1d2c','#866176','#efcbdc','#d95a9c','#ffe8f3'],
  ['#f7fff8','#ffffff','#173525','#68806f','#cfe6d5','#3aaa68','#e8f7ec'],
  ['#fffaf2','#fffefa','#39291b','#846e5a','#ead7bf','#d99240','#fff0da'],
  ['#f8f5ff','#ffffff','#2e2141','#78688e','#ddd2ec','#8062c9','#eee8fb'],
  ['#f6fbfa','#ffffff','#173431','#607b76','#cbe1dd','#3aa79b','#e5f5f2']
 ];
 for(let i=0;i<extraKinds.length;i++){
  const p=palettes[i%palettes.length];
  themes.push({bg:p[0],panel:p[1],ink:p[2],muted:p[3],line:p[4],accent:p[5],soft:p[6],kind:extraKinds[i]})
 }
 return themes[thinDesignOrdinal(row)%themes.length]
}
function drawThinDecor(ctx,t){
 ctx.fillStyle=t.bg;ctx.fillRect(0,0,W,H);
 ctx.strokeStyle=t.line;ctx.lineWidth=1.5;rounded(ctx,1,1,W-2,H-2,12);ctx.stroke();
 if(t.kind==='minimal'){
  ctx.fillStyle=t.accent;ctx.fillRect(0,0,6,H);
  ctx.fillStyle=t.soft;ctx.beginPath();ctx.arc(545,22,46,0,Math.PI*2);ctx.fill()
 }else if(t.kind==='wave'){
  const g=ctx.createLinearGradient(0,0,W,0);g.addColorStop(0,t.bg);g.addColorStop(1,t.soft);ctx.fillStyle=g;ctx.fillRect(0,0,W,H);
  ctx.strokeStyle=t.accent;ctx.globalAlpha=.35;ctx.lineWidth=3;ctx.beginPath();ctx.moveTo(0,118);ctx.bezierCurveTo(180,70,340,150,560,92);ctx.stroke();ctx.globalAlpha=1
 }else if(t.kind==='paper'){
  ctx.fillStyle=t.soft;ctx.fillRect(0,0,74,H);
  ctx.strokeStyle=t.line;ctx.setLineDash([4,5]);ctx.beginPath();ctx.moveTo(566,12);ctx.lineTo(566,H-12);ctx.stroke();ctx.setLineDash([])
 }else if(t.kind==='cyber'){
  ctx.fillStyle=t.panel;rounded(ctx,8,8,560,H-16,10);ctx.fill();
  ctx.strokeStyle=t.accent;ctx.globalAlpha=.32;for(let x=18;x<560;x+=38){ctx.beginPath();ctx.moveTo(x,0);ctx.lineTo(x+46,H);ctx.stroke()}ctx.globalAlpha=1
 }else if(t.kind==='mono'){
  ctx.fillStyle=t.accent;ctx.fillRect(0,0,12,H);
  ctx.strokeStyle='#d7d7d7';for(let y=18;y<H;y+=18){ctx.beginPath();ctx.moveTo(18,y);ctx.lineTo(565,y);ctx.stroke()}
 }else if(t.kind==='ticket'){
  ctx.fillStyle=t.soft;ctx.fillRect(0,0,W,H);
  ctx.fillStyle=t.panel;rounded(ctx,10,9,W-20,H-18,12);ctx.fill();
  ctx.strokeStyle=t.accent;ctx.setLineDash([6,5]);ctx.strokeRect(572,9,1,H-18);ctx.setLineDash([])
 }else if(t.kind==='orbit'){
  ctx.fillStyle=t.soft;ctx.beginPath();ctx.arc(526,72,74,0,Math.PI*2);ctx.fill();
  ctx.strokeStyle=t.accent;ctx.globalAlpha=.45;ctx.lineWidth=2;ctx.beginPath();ctx.ellipse(520,70,100,38,-.25,0,Math.PI*2);ctx.stroke();ctx.globalAlpha=1
 }else if(t.kind==='stripe'){
  ctx.fillStyle=t.soft;ctx.fillRect(0,0,W,H);
  ctx.strokeStyle=t.line;ctx.globalAlpha=.6;for(let x=-100;x<W;x+=32){ctx.beginPath();ctx.moveTo(x,0);ctx.lineTo(x+80,H);ctx.stroke()}ctx.globalAlpha=1
 }else if(t.kind==='grid'){
  ctx.strokeStyle=t.line;ctx.globalAlpha=.55;for(let x=0;x<570;x+=28){ctx.beginPath();ctx.moveTo(x,0);ctx.lineTo(x,H);ctx.stroke()}for(let y=0;y<H;y+=28){ctx.beginPath();ctx.moveTo(0,y);ctx.lineTo(570,y);ctx.stroke()}ctx.globalAlpha=1
 }else if(t.kind==='dots'){
  ctx.fillStyle=t.accent;ctx.globalAlpha=.22;for(let y=14;y<H;y+=20)for(let x=14;x<570;x+=20){ctx.beginPath();ctx.arc(x,y,2.2,0,Math.PI*2);ctx.fill()}ctx.globalAlpha=1
 }else if(t.kind==='diagonal'){
  ctx.strokeStyle=t.accent;ctx.globalAlpha=.2;ctx.lineWidth=5;for(let x=-120;x<600;x+=44){ctx.beginPath();ctx.moveTo(x,H);ctx.lineTo(x+110,0);ctx.stroke()}ctx.globalAlpha=1
 }else if(t.kind==='corner'){
  ctx.strokeStyle=t.accent;ctx.lineWidth=5;ctx.beginPath();ctx.moveTo(8,46);ctx.lineTo(8,8);ctx.lineTo(140,8);ctx.stroke();ctx.beginPath();ctx.moveTo(430,H-8);ctx.lineTo(566,H-8);ctx.lineTo(566,H-46);ctx.stroke()
 }else if(t.kind==='frame'){
  ctx.strokeStyle=t.accent;ctx.lineWidth=2;rounded(ctx,14,12,544,H-24,14);ctx.stroke();ctx.globalAlpha=.25;ctx.strokeStyle=t.line;rounded(ctx,21,19,530,H-38,11);ctx.stroke();ctx.globalAlpha=1
 }else if(t.kind==='split'){
  ctx.fillStyle=t.soft;ctx.fillRect(0,0,205,H);ctx.fillStyle=t.accent;ctx.globalAlpha=.18;ctx.beginPath();ctx.moveTo(205,0);ctx.lineTo(290,0);ctx.lineTo(205,H);ctx.closePath();ctx.fill();ctx.globalAlpha=1
 }else if(t.kind==='ribbon'){
  ctx.fillStyle=t.accent;ctx.globalAlpha=.16;ctx.beginPath();ctx.moveTo(0,18);ctx.lineTo(570,0);ctx.lineTo(570,28);ctx.lineTo(0,46);ctx.closePath();ctx.fill();ctx.globalAlpha=1
 }else if(t.kind==='bubbles'){
  ctx.fillStyle=t.accent;ctx.globalAlpha=.14;for(const p of [[505,25,40],[545,88,30],[455,105,22],[170,18,16]]){ctx.beginPath();ctx.arc(p[0],p[1],p[2],0,Math.PI*2);ctx.fill()}ctx.globalAlpha=1
 }else if(t.kind==='sunrise'){
  ctx.strokeStyle=t.accent;ctx.globalAlpha=.26;ctx.lineWidth=2;for(let a=0;a<Math.PI*2;a+=Math.PI/12){ctx.beginPath();ctx.moveTo(520,70);ctx.lineTo(520+Math.cos(a)*95,70+Math.sin(a)*95);ctx.stroke()}ctx.globalAlpha=1
 }else if(t.kind==='zigzag'){
  ctx.strokeStyle=t.accent;ctx.globalAlpha=.3;ctx.lineWidth=3;ctx.beginPath();for(let x=0;x<570;x+=24){const y=(x/24)%2?122:105;if(x===0)ctx.moveTo(x,y);else ctx.lineTo(x,y)}ctx.stroke();ctx.globalAlpha=1
 }else if(t.kind==='glass'){
  const g=ctx.createLinearGradient(0,0,570,H);g.addColorStop(0,'rgba(255,255,255,.8)');g.addColorStop(.5,'rgba(255,255,255,.15)');g.addColorStop(1,'rgba(255,255,255,.65)');ctx.fillStyle=g;rounded(ctx,10,9,552,H-18,14);ctx.fill();ctx.strokeStyle=t.line;ctx.stroke()
 }else if(t.kind==='notebook'){
  ctx.fillStyle=t.soft;ctx.fillRect(0,0,28,H);ctx.strokeStyle=t.line;for(let y=18;y<H;y+=18){ctx.beginPath();ctx.moveTo(34,y);ctx.lineTo(566,y);ctx.stroke()}ctx.fillStyle=t.accent;for(let y=15;y<H;y+=22){ctx.beginPath();ctx.arc(14,y,3,0,Math.PI*2);ctx.fill()}
 }else if(t.kind==='chevron'){ctx.strokeStyle=t.accent;ctx.globalAlpha=.25;ctx.lineWidth=4;for(let x=0;x<570;x+=42){ctx.beginPath();ctx.moveTo(x,20);ctx.lineTo(x+16,36);ctx.lineTo(x,52);ctx.stroke()}ctx.globalAlpha=1
 }else if(t.kind==='cross'){ctx.strokeStyle=t.accent;ctx.globalAlpha=.18;for(let y=18;y<H;y+=28)for(let x=18;x<570;x+=34){ctx.beginPath();ctx.moveTo(x-4,y);ctx.lineTo(x+4,y);ctx.moveTo(x,y-4);ctx.lineTo(x,y+4);ctx.stroke()}ctx.globalAlpha=1
 }else if(t.kind==='rings'){ctx.strokeStyle=t.accent;ctx.globalAlpha=.22;for(const r of [18,34,50,66]){ctx.beginPath();ctx.arc(520,70,r,0,Math.PI*2);ctx.stroke()}ctx.globalAlpha=1
 }else if(t.kind==='pixel'){ctx.fillStyle=t.accent;ctx.globalAlpha=.16;for(let y=8;y<132;y+=16)for(let x=8;x<568;x+=16)if(((x+y)/16)%3===0)ctx.fillRect(x,y,6,6);ctx.globalAlpha=1
 }else if(t.kind==='dash'){ctx.strokeStyle=t.accent;ctx.setLineDash([10,8]);ctx.globalAlpha=.32;for(let y=18;y<H;y+=26){ctx.beginPath();ctx.moveTo(0,y);ctx.lineTo(570,y);ctx.stroke()}ctx.setLineDash([]);ctx.globalAlpha=1
 }else if(t.kind==='capsule'){ctx.fillStyle=t.soft;for(const p of [[430,16,100,18],[455,48,86,18],[408,80,126,18],[468,112,72,14]]){rounded(ctx,p[0],p[1],p[2],p[3],9);ctx.fill()}
 }else if(t.kind==='mountain'){ctx.strokeStyle=t.accent;ctx.globalAlpha=.28;ctx.lineWidth=2;ctx.beginPath();ctx.moveTo(0,118);for(let x=0;x<570;x+=36)ctx.lineTo(x,118-(x/36%3)*16);ctx.stroke();ctx.globalAlpha=1
 }else if(t.kind==='constellation'){ctx.strokeStyle=t.accent;ctx.fillStyle=t.accent;ctx.globalAlpha=.22;const q=[[420,22],[468,44],[520,28],[548,72],[490,96],[438,78]];ctx.beginPath();q.forEach((p,i)=>i?ctx.lineTo(...p):ctx.moveTo(...p));ctx.stroke();q.forEach(p=>{ctx.beginPath();ctx.arc(p[0],p[1],3,0,Math.PI*2);ctx.fill()});ctx.globalAlpha=1
 }else if(t.kind==='ladder'){ctx.strokeStyle=t.accent;ctx.globalAlpha=.22;ctx.beginPath();ctx.moveTo(500,8);ctx.lineTo(500,132);ctx.moveTo(540,8);ctx.lineTo(540,132);for(let y=16;y<132;y+=18){ctx.moveTo(500,y);ctx.lineTo(540,y)}ctx.stroke();ctx.globalAlpha=1
 }else if(t.kind==='barcode'){ctx.fillStyle=t.accent;ctx.globalAlpha=.18;for(let x=420;x<560;x+=7){ctx.fillRect(x,14,(x%5)+1,112)}ctx.globalAlpha=1
 }else if(t.kind==='stamp'){ctx.strokeStyle=t.accent;ctx.setLineDash([3,3]);ctx.globalAlpha=.35;rounded(ctx,420,20,125,86,12);ctx.stroke();ctx.setLineDash([]);ctx.globalAlpha=1
 }else if(t.kind==='triangle'){ctx.strokeStyle=t.accent;ctx.globalAlpha=.18;for(let y=10;y<130;y+=24)for(let x=400;x<570;x+=28){ctx.beginPath();ctx.moveTo(x,y+16);ctx.lineTo(x+10,y);ctx.lineTo(x+20,y+16);ctx.closePath();ctx.stroke()}ctx.globalAlpha=1
 }else if(t.kind==='halftone'){ctx.fillStyle=t.accent;ctx.globalAlpha=.18;for(let y=16;y<128;y+=14)for(let x=420;x<564;x+=14){const r=1+((x+y)/14%4);ctx.beginPath();ctx.arc(x,y,r,0,Math.PI*2);ctx.fill()}ctx.globalAlpha=1
 }else if(t.kind==='arc'){ctx.strokeStyle=t.accent;ctx.globalAlpha=.2;for(let r=28;r<120;r+=22){ctx.beginPath();ctx.arc(560,140,r,Math.PI,Math.PI*1.5);ctx.stroke()}ctx.globalAlpha=1
 }else if(t.kind==='beam'){const g=ctx.createLinearGradient(0,0,570,H);g.addColorStop(0,'transparent');g.addColorStop(.52,t.soft);g.addColorStop(.7,'transparent');ctx.fillStyle=g;ctx.fillRect(0,0,570,H)
 }else if(t.kind==='columns'){ctx.fillStyle=t.accent;ctx.globalAlpha=.12;for(let x=390;x<570;x+=28)ctx.fillRect(x,8,14,H-16);ctx.globalAlpha=1
 }else if(t.kind==='steps'){ctx.strokeStyle=t.accent;ctx.globalAlpha=.25;ctx.lineWidth=3;ctx.beginPath();ctx.moveTo(400,110);for(let i=0;i<7;i++){ctx.lineTo(400+i*24,110-i*12);ctx.lineTo(424+i*24,110-i*12)}ctx.stroke();ctx.globalAlpha=1
 }else if(t.kind==='mesh'){ctx.strokeStyle=t.accent;ctx.globalAlpha=.13;for(let x=380;x<590;x+=22){ctx.beginPath();ctx.moveTo(x,0);ctx.lineTo(x-80,H);ctx.stroke();ctx.beginPath();ctx.moveTo(x,0);ctx.lineTo(x+80,H);ctx.stroke()}ctx.globalAlpha=1
 }else if(t.kind==='sprinkles'){ctx.strokeStyle=t.accent;ctx.globalAlpha=.24;for(let i=0;i<34;i++){const x=390+(i*37)%170,y=10+(i*29)%120;ctx.beginPath();ctx.moveTo(x,y);ctx.lineTo(x+7,y+3);ctx.stroke()}ctx.globalAlpha=1
 }else if(t.kind==='focus'){ctx.strokeStyle=t.accent;ctx.globalAlpha=.28;ctx.lineWidth=2;for(const [x,y,dx,dy] of [[410,18,24,0],[410,18,0,24],[548,18,-24,0],[548,18,0,24],[410,122,24,0],[410,122,0,-24],[548,122,-24,0],[548,122,0,-24]]){ctx.beginPath();ctx.moveTo(x,y);ctx.lineTo(x+dx,y+dy);ctx.stroke()}ctx.globalAlpha=1
 }else if(t.kind==='lineburst'){ctx.strokeStyle=t.accent;ctx.globalAlpha=.2;for(let a=0;a<Math.PI*2;a+=Math.PI/18){ctx.beginPath();ctx.moveTo(520,70);ctx.lineTo(520+Math.cos(a)*105,70+Math.sin(a)*70);ctx.stroke()}ctx.globalAlpha=1
 }else if(t.kind==='stack'){ctx.fillStyle=t.soft;for(let i=0;i<5;i++){rounded(ctx,410+i*8,18+i*10,120-i*12,82-i*8,10);ctx.fill()}
 }else if(t.kind==='circuit'){ctx.strokeStyle=t.accent;ctx.globalAlpha=.22;ctx.lineWidth=2;for(let y=24;y<120;y+=24){ctx.beginPath();ctx.moveTo(390,y);ctx.lineTo(450,y);ctx.lineTo(466,y+12);ctx.lineTo(552,y+12);ctx.stroke();ctx.beginPath();ctx.arc(552,y+12,3,0,Math.PI*2);ctx.stroke()}ctx.globalAlpha=1
 }else if(t.kind==='seam'){ctx.strokeStyle=t.accent;ctx.setLineDash([2,5]);ctx.globalAlpha=.35;rounded(ctx,14,12,542,H-24,16);ctx.stroke();ctx.setLineDash([]);ctx.globalAlpha=1
 }else if(t.kind==='cloud'){ctx.fillStyle=t.soft;ctx.globalAlpha=.9;for(const p of [[438,46,28],[470,38,34],[505,50,30],[535,42,24]]){ctx.beginPath();ctx.arc(p[0],p[1],p[2],0,Math.PI*2);ctx.fill()}ctx.globalAlpha=1
 }else if(t.kind==='petal'){ctx.fillStyle=t.accent;ctx.globalAlpha=.12;for(let a=0;a<Math.PI*2;a+=Math.PI/6){ctx.save();ctx.translate(510,70);ctx.rotate(a);ctx.beginPath();ctx.ellipse(0,-36,10,28,0,0,Math.PI*2);ctx.fill();ctx.restore()}ctx.globalAlpha=1
 }else if(t.kind==='tiles'){ctx.strokeStyle=t.accent;ctx.globalAlpha=.16;for(let y=8;y<132;y+=24)for(let x=400;x<570;x+=24)ctx.strokeRect(x,y,18,18);ctx.globalAlpha=1
 }else if(t.kind==='radar'){ctx.strokeStyle=t.accent;ctx.globalAlpha=.22;for(const r of [18,36,54]){ctx.beginPath();ctx.arc(510,70,r,0,Math.PI*2);ctx.stroke()}for(let a=0;a<Math.PI*2;a+=Math.PI/4){ctx.beginPath();ctx.moveTo(510,70);ctx.lineTo(510+Math.cos(a)*54,70+Math.sin(a)*54);ctx.stroke()}ctx.globalAlpha=1
 }else if(t.kind==='bracket'){ctx.strokeStyle=t.accent;ctx.globalAlpha=.35;ctx.lineWidth=4;ctx.beginPath();ctx.moveTo(410,28);ctx.lineTo(410,16);ctx.lineTo(470,16);ctx.moveTo(550,112);ctx.lineTo(550,124);ctx.lineTo(490,124);ctx.stroke();ctx.globalAlpha=1
 }else if(t.kind==='horizon'){ctx.fillStyle=t.soft;ctx.fillRect(0,92,570,48);ctx.strokeStyle=t.accent;ctx.globalAlpha=.28;ctx.beginPath();ctx.moveTo(0,92);ctx.lineTo(570,92);ctx.stroke();ctx.globalAlpha=1
 }
}
// Prepared archives contain a manifest and the original PNG bytes. Only the
// small row plan is checkpointed. Re-selecting the archive restores the Files.
// External medium archives: verify the real public source, not equality with our extractive summary.
function preparedExternalMedium(manifest){
 return manifest?.schema==='note-medium-summary-v1'&&manifest?.mode==='medium_summary';
}
function preparedExternalSummaryReview(summary,body){
 if(typeof summary!=='string'||!summary.trim()||Array.from(summary).length>220||/[\u0000-\u001f\u007f]/u.test(summary))return '要約の形式・文字数不正';
 if(typeof body!=='string'||!body.trim())return '無料公開本文を確認できない';
 const norm=v=>String(v).normalize('NFKC').toLowerCase();
 const compact=v=>norm(v).replace(/[^\p{L}\p{N}]/gu,'');
 const src=compact(body),candidate=compact(summary);
 if(candidate.length<12)return '要約が短すぎる';
 const numbers=norm(summary).match(/\d+(?:[.,]\d+)?/g)||[];
 const sourceNumbers=new Set(norm(body).match(/\d+(?:[.,]\d+)?/g)||[]);
 if(numbers.some(n=>!sourceNumbers.has(n)))return '要約内の数値を公開本文で確認できない';
 if(src.includes(candidate))return '';
 // Conservative lexical evidence screen; this is not a semantic entailment model.
 const significant=v=>Array.from(new Set(norm(v).match(/[\p{Script=Han}]{2,}|[\p{Script=Katakana}ー]{3,}|[a-z0-9]{3,}/gu)||[]));
 const matched=significant(summary).filter(t=>src.includes(t));
 const chars=Array.from(candidate);
 const grams=new Set(chars.slice(0,-2).map((_,i)=>chars.slice(i,i+3).join('')));
 const coverage=[...grams].filter(g=>src.includes(g)).length/Math.max(1,grams.size);
 if(matched.length<2||coverage<0.24)return '要約と公開本文の関連根拠が不足（要確認）';
 for(const sentence of norm(summary).split(/[。！？!?]+/u).filter(v=>compact(v).length>=12)){
  const terms=significant(sentence);
  const local=Array.from(compact(sentence));
  const tri=new Set(local.slice(0,-2).map((_,i)=>local.slice(i,i+3).join('')));
  const rate=[...tri].filter(g=>src.includes(g)).length/Math.max(1,tri.size);
  if(!terms.some(t=>src.includes(t))||rate<0.18)return '要約の一部の関連根拠が不足（要確認）';
 }
 return '';
}
function validatePreparedExternalSummary(row,note){
 const free=contentApi?.freeBody?.(note);
 if(free?.kind!=='note-free'||!free.text)throw Error('中薄：無料公開本文を確認できない');
 const blocked=specialBlockedReason(row.preparedSummary);
 if(blocked)throw Error('中薄要約の一般NG：'+blocked);
 const reason=preparedExternalSummaryReview(row.preparedSummary,free.text);
 if(reason)throw Error('中薄：'+reason);
}
function preparedArchiveShape(item,manifest,index,previousDesign){
 const key=item.article_id;
 const image=item.image;
 const design=typeof item.design_id==='string'?item.design_id.trim().toLowerCase():'';
 const external=preparedExternalMedium(manifest);
 const size=item.size??manifest.size??(external?'medium':'thin');
 if(external&&size!=='medium')throw Error('外部中薄ZIPの画像形式');
 const legacy='cards/'+String(index+1).padStart(3,'0')+'_'+key+'.png';
 if(item.no!==index+1||![`cards/${key}.png`,legacy].includes(image))throw Error('番号・ファイル名');
 if(!design||design===previousDesign)throw Error('デザインID未設定・連続重複');
 if(!['thin','medium'].includes(size))throw Error('画像形式');
 if(typeof item.title!=='string'||!item.title.trim())throw Error('記事タイトル');
 if(typeof item.sha256!=='string'||!/^[a-f0-9]{64}$/.test(item.sha256))throw Error('SHA-256形式');
 if(size==='medium'&&(typeof item.summary!=='string'||!item.summary.trim()))throw Error('中薄の本文要約');
 return {design,size};
}
function preparedArchiveDimensions(item,manifest,size,w,h){
 const declaredWidth=item.width??manifest.width,declaredHeight=item.height??manifest.height;
 const external=preparedExternalMedium(manifest);
 return (external&&size==='medium'?[860,1440].includes(w):w===860)&&Number.isInteger(h)&&h>=(size==='medium'?360:220)&&h<=1200&&
 (declaredWidth==null||declaredWidth===w)&&(declaredHeight==null||declaredHeight===h);
}
function parseExactZipUrls(text){
 const seen=new Set(),keys=new Set(),rows=[];let tag='';
 for(const raw of text.split(/\r?\n/)){
  const line=raw.replace(/^\uFEFF/,'').trim();if(!line)continue;
  const header=line.match(/^#([^\s（(]+)(?:[（(].*)?$/);if(header){tag=header[1];continue}
  const m=line.match(/^https:\/\/note\.com\/([a-z0-9_-]+)\/n\/(n[a-f0-9]{12})$/i);
  if(!m)throw Error('不正なURL：'+line);
  if(seen.has(m[1].toLowerCase())||keys.has(m[2]))throw Error('作者または記事の重複：'+line);
  seen.add(m[1].toLowerCase());keys.add(m[2]);rows.push({url:line,urlname:m[1],key:m[2],tag,index:rows.length+1});
 }
 if(!rows.length)throw Error('URLを1件以上指定してください');
 return rows;
}
function preparedCrc32(bytes){
 let c=0xffffffff;for(const b of bytes){c^=b;for(let j=0;j<8;j++)c=(c>>>1)^((c&1)?0xedb88320:0)}
 return (c^0xffffffff)>>>0;
}
function preparedStoredZip(entries){
 const enc=new TextEncoder(),chunks=[],central=[];let offset=0,centralSize=0;
 for(const [name,bytes] of entries){
  const n=enc.encode(name),crc=preparedCrc32(bytes),h=new Uint8Array(30+n.length),d=new DataView(h.buffer);
  d.setUint32(0,0x04034b50,true);d.setUint16(4,20,true);d.setUint16(6,0x800,true);d.setUint32(14,crc,true);d.setUint32(18,bytes.length,true);d.setUint32(22,bytes.length,true);d.setUint16(26,n.length,true);h.set(n,30);
  const c=new Uint8Array(46+n.length),v=new DataView(c.buffer);
  v.setUint32(0,0x02014b50,true);v.setUint16(4,20,true);v.setUint16(6,20,true);v.setUint16(8,0x800,true);v.setUint32(16,crc,true);v.setUint32(20,bytes.length,true);v.setUint32(24,bytes.length,true);v.setUint16(28,n.length,true);v.setUint32(42,offset,true);c.set(n,46);
  chunks.push(h,bytes);central.push(c);offset+=h.length+bytes.length;centralSize+=c.length;
 }
 const e=new Uint8Array(22),v=new DataView(e.buffer);v.setUint32(0,0x06054b50,true);v.setUint16(8,entries.length,true);v.setUint16(10,entries.length,true);v.setUint32(12,centralSize,true);v.setUint32(16,offset,true);
 if(offset+centralSize+22>64*1024*1024)throw Error('ZIPが64MBを超えました。URL一覧を分割してください');
 return new Blob([...chunks,...central,e],{type:'application/zip'});
}
function preparedPngMetadata(bytes,fields){
 const enc=new TextEncoder(),chunks=[];
 for(const [key,value] of Object.entries(fields)){
  const data=enc.encode(key+'\0\0\0\0\0'+value),chunk=new Uint8Array(data.length+12),v=new DataView(chunk.buffer);
  v.setUint32(0,data.length);chunk.set(enc.encode('iTXt'),4);chunk.set(data,8);v.setUint32(chunk.length-4,preparedCrc32(chunk.subarray(4,chunk.length-4)));chunks.push(chunk);
 }
 const out=new Uint8Array(bytes.length+chunks.reduce((n,c)=>n+c.length,0));out.set(bytes.subarray(0,33));let pos=33;for(const chunk of chunks){out.set(chunk,pos);pos+=chunk.length}out.set(bytes.subarray(33),pos);return out;
}

function sameDayPick(rows,day){const start=Date.parse(day+'T00:00:00+09:00'),end=start+86400000;const valid=rows.filter(x=>Number.isFinite(Date.parse(x.publishAt||''))).sort((a,b)=>Date.parse(b.publishAt)-Date.parse(a.publishAt)||a.key.localeCompare(b.key));return valid.find(x=>Date.parse(x.publishAt)>=start&&Date.parse(x.publishAt)<end)||valid[0]||null}
const SAME_DAY_SOURCE='https://note.com/ss_yr/n/n5b97463ecf03';
function sameDayInsight(key){
 const request='same-day-'+Date.now()+'-'+Math.random().toString(36).slice(2),url=new URL('https://mumei-s.github.io/note-insight/note-profile-card-paster-history-export.html');
 for(const [k,v] of Object.entries({request,count:'1500',unique:'1',scope:'filtered-likes',articleKey:key,fromDate:'',toDate:''}))url.searchParams.set(k,v);
 const popup=window.open(url.href,'_blank');
 if(!popup)return Promise.resolve({rows:[],warning:'INSIGHTポップアップ不可'});
 return new Promise(resolve=>{
  let timer;const finish=value=>{clearTimeout(timer);window.removeEventListener('message',listener);try{popup.close()}catch{}resolve(value)};
  const listener=event=>{
   const p=event.data;if(event.origin!=='https://mumei-s.github.io'||event.source!==popup||p?.requestId!==request||p.type!=='MUMEI_INSIGHT_LIKES_V1')return;
   if(p.ok!==true)return finish({rows:[],warning:'INSIGHT：'+String(p.error||'取得不可')});
   if(p.apiVersion!==2||p.scope!=='filtered-likes'||p.filter?.articleKey!==key||p.filter.fromDate||p.filter.toDate||p.filter.timezone!=='Asia/Tokyo'||String(p.member?.noteId||'').toLowerCase()!=='ss_yr'||!Array.isArray(p.rows)||p.rows.some(row=>String(row.likedArticleKey||'').toLowerCase()!==key))return finish({rows:[],warning:'INSIGHT対象記事・アカウント未確認'});
   finish({rows:p.rows,warning:''});
  };
  window.addEventListener('message',listener);timer=setTimeout(()=>finish({rows:[],warning:'INSIGHT取得時間切れ'}),120000);
 });
}
async function sameDayDirect(key){
 const people=[],pages=new Set();
 for(let n=1;n<=200;n++){
  if(stopRequested)throw Error('停止しました');
  const p=await xhrJSON('https://note.com/api/v3/notes/'+key+'/likes?page='+n+'&per=50'),d=p?.data,likes=d?.likes;
  if(!Array.isArray(likes))throw Error('公開スキ一覧未確認');
  const sig=JSON.stringify(likes.map(x=>[x?.user?.key??x?.user?.id??x?.user?.urlname,x?.created_at??x?.createdAt]));
  if(likes.length&&pages.has(sig))throw Error('公開スキ一覧の次ページ未確認');
  pages.add(sig);for(const item of likes){const person=parseLiker(item,mediaUrl);if(person)people.push(person)}
  if(!likes.length||p.is_last_page===true||p.isLastPage===true||d.is_last_page===true||d.isLastPage===true)return people;
 }
 throw Error('公開スキ一覧の最終ページ未確認');
}
function sameDayPeople(list){
 const people=[],ids=new Set(),keys=new Set();
 for(const p of list){
  let id=String(p?.urlname||'').trim().toLowerCase();
  if(!id){try{const u=new URL(p.actorUrl);if(u.hostname==='note.com')id=u.pathname.split('/')[1].toLowerCase()}catch{}}
  const key=String(p?.likerKey??p?.liker_key??'');
  if(!/^[a-z0-9_-]+$/.test(id)||id==='ss_yr'||ids.has(id)||key&&keys.has(key))continue;
  ids.add(id);if(key)keys.add(key);people.push({...p,urlname:id});
 }
 return people;
}
async function sameDayArticle(person,day){
 const start=Date.parse(day+'T00:00:00+09:00'),seen=new Set(),rows=[];
 let priorTime=Infinity;
 for(let n=1;n<=200;n++){
  if(stopRequested)throw Error('停止しました');
  const p=await creatorContents(person.urlname,n,true),d=p?.data;
  if(!d||!Array.isArray(d.contents)&&!Array.isArray(d.notes))throw Error('公開記事一覧未確認');
  const list=contentList(p);
  if(!list.length)return sameDayPick(rows,day);
  for(const raw of list){
   const a=raw?.note||raw,u=a?.user||a?.author||{},row=articleFromRaw(a),date=String(a?.publishAt||a?.publish_at||a?.published_at||''),t=Date.parse(date);
   if(!row||row.urlname.toLowerCase()!==person.urlname||row.url!=='https://note.com/'+row.urlname+'/n/'+row.key||!Number.isFinite(t)||t>Date.now()+5000||a.is_draft===true||a.isDraft===true||a.is_published===false||a.isPublished===false||a.is_public===false||a.isPublic===false||['draft','scheduled','private'].includes(String(a.status||'').toLowerCase()))throw Error('公開記事の作者・日時未確認');
   if(seen.has(row.key)||t>priorTime)throw Error('公開記事一覧の順序・ページ重複未確認');
   seen.add(row.key);priorTime=t;rows.push({...row,publishAt:date});
  }
  if(priorTime<start||d.isLastPage===true||d.is_last_page===true||p.isLastPage===true||p.is_last_page===true)return sameDayPick(rows,day);
 }
 throw Error('対象日までの記事一覧未確認');
}
async function startSameDayZip(source){
 if(actionBlocked())return;
 if(!/^https:\/\/note\.com\/ss_yr\/n\/n[a-f0-9]{12}$/.test(source)){setStatus('ss_yrの記事URLを入力してください',true);return}
 const insight=sameDayInsight(noteKey(source));
 busy=true;stopRequested=false;update();
 try{
  await keepAwake();const key=noteKey(source),p=await xhrJSON('https://note.com/api/v3/notes/'+key),note=p?.data;
  const date=Date.parse(note?.publishAt||note?.publish_at||note?.published_at||'');
  if(note?.key!==key||(note.user||note.author)?.urlname!=='ss_yr'||!Number.isFinite(date))throw Error('対象記事の公開日を確認できません');
  const day=new Date(date+9*3600000).toISOString().slice(0,10);
  setStatus(day+'｜公開スキ・INSIGHT照合中');
  const [saved,direct]=await Promise.all([insight,sameDayDirect(key).then(rows=>({rows,warning:''}),e=>({rows:[],warning:String(e.message||e)}))]);
  const warnings=[saved.warning,direct.warning].filter(Boolean);
  const people=sameDayPeople([...direct.rows,...saved.rows]),input=[],rejected=[];
  if(!people.length)throw Error('スキ対象0人または未確認｜'+warnings.join('｜'));
  for(let i=0;i<people.length;i+=4){
   if(stopRequested)throw Error('停止しました');
   setStatus(day+'｜投稿確認 '+i+'/'+people.length+'人');
   const batch=people.slice(i,i+4),results=await Promise.allSettled(batch.map(person=>sameDayArticle(person,day)));
   results.forEach((result,j)=>{
    const person=batch[j],row=result.status==='fulfilled'?result.value:null;
    if(!row){rejected.push({url:'https://note.com/'+person.urlname,reason:result.status==='rejected'?String(result.reason?.message||result.reason):'公開記事なし'});return}
    input.push({url:row.url,urlname:row.urlname,key:row.key,tag:'',publishAt:row.publishAt,selection:new Date(Date.parse(row.publishAt)+9*3600000).toISOString().slice(0,10)===day?'same-day':'latest'});
   });
  }
  if(stopRequested)throw Error('停止しました');
  if(!input.length)throw Error('採用記事なし');
  await createExactPreparedZip(null,{input,requiredContent:'profile',source,day,rejected,warnings,peopleCount:people.length});
 }catch(error){setStatus('同日記事ZIP停止：'+String(error?.message||error),true)}
 finally{busy=false;await releaseAwake();update()}
}

async function createExactPreparedZip(file,plan=null){
 if(!plan&&actionBlocked())return;
 thumbnailTraffic.start();const trafficStarted=Date.now();
 busy=true;stopRequested=false;update();
 try{
  await keepAwake();
  const input=plan?.input||parseExactZipUrls(await file.text()),items=[],entries=[],rejected=[...(plan?.rejected||[])];
  const enc=new TextEncoder();
  const escapeHtml=v=>String(v).replace(/[&<>"']/g,x=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[x]));
  for(let i=0;i<input.length;i++){
   if(stopRequested)throw Error('停止しました。未完成ZIPは出力しません');
   while(imagePauseRequested&&!stopRequested)await sleep(200);
   if(stopRequested)throw Error('停止しました');
   const source=input[i];setStatus('ZIP作成・検閲 '+(i+1)+'/'+input.length+'｜'+source.urlname);
   let avatar=null,thumb=null;
   try{
    const response=await xhrJSON('https://note.com/api/v3/notes/'+encodeURIComponent(source.key)),note=response?.data;
    const row=articleFromRaw(note);
    if(!row||row.url!==source.url||row.urlname!==source.urlname||row.key!==source.key)throw Error('記事・作者・URLの照合不一致');
    row.index=items.length+1;assertPreparedNote(row,note);assertCreatorAllowed(row);
    const safety=articleSafetyCheck(row,note);if(!safety.ok)throw Error(safety.reason);
    const rawBody=[note.body,note.body_html,note.bodyText,note.body_text,note.content,note.free_body,note.freeBody].filter(v=>typeof v==='string').join(' ');
    const body=new DOMParser().parseFromString(rawBody,'text/html').body.textContent||'';
    if(!body.trim())throw Error('公開本文を確認できない');
    const full=[row.title,body,note.description,note.lead,note.excerpt].filter(v=>typeof v==='string').join(' ');
    if(/無断.{0,12}(転載|転用|引用|使用|複製|利用).{0,12}(禁止|不可|お断り)|(?:転載|転用|引用|複製|二次利用|画像使用).{0,8}(禁止|不可|お断り)|all rights reserved/i.test(full))throw Error('転載・引用等の制限表記');
    const tags=assignedTags(note)?.names||[];
    if(source.tag&&!tags.includes(source.tag))throw Error('指定タグを確認できない');
    if(!plan&& !/(看護|医療|医師|病院|診療|患者|医事|理学療法|リハビリ|栄養|介護|臨床|医薬|薬剤|治療|病棟|クリニック|保健|ヘルスケア)/.test(full))throw Error('医療関連性を確認できない');
    const profile=await creatorProfile(row.urlname).catch(()=>null);
    if(plan?.requiredContent==='profile'&&(profile?.presentationAccount!==row.urlname.toLowerCase()||!profile.profileText))throw Error('プロフィールなし・未確認');
    if(plan&&Date.parse(note.publishAt||note.publish_at||note.published_at)!==Date.parse(source.publishAt))throw Error('公開日時が変化・不一致');
    if(profile?.presentationAccount===row.urlname.toLowerCase()&&/無断.{0,12}(転載|転用|引用|使用|複製|利用).{0,12}(禁止|不可|お断り)|(?:転載|転用|引用|複製|二次利用|画像使用).{0,8}(禁止|不可|お断り)/.test(profile.profileText||''))throw Error('プロフィールの転載等制限');
    if(!row.actorImageUrl&&profile?.presentationAccount===row.urlname.toLowerCase())row.actorImageUrl=profile.avatar||'';
    if(!row.thumbUrl&&typeof note.eyecatch==='string')row.thumbUrl=mediaUrl(note.eyecatch);
    [avatar,thumb]=await Promise.all([bitmapFromUrl(speedAssetUrl(row.actorImageUrl,160)),bitmapFromUrl(speedAssetUrl(row.thumbUrl,720))]);
    if(row.actorImageUrl&&!avatar)throw Error('アイコン取得失敗');
    if(row.thumbUrl&&!thumb)throw Error('元サムネイル取得失敗');
    if(!avatar)throw Error('アイコン未確認');
    const t=randomThinTheme(row),canvas=document.createElement('canvas');canvas.width=860;canvas.height=220;
    const variant=(row.index-1)%50;
    officialThinCard(canvas,row,avatar,thumb,variant);
    const h=canvas.height,caption=row.creator.endsWith('さん')?row.creator:row.creator+'さん',design_id='D'+String(variant+1).padStart(2,'0');
    const blob=await new Promise((resolve,reject)=>canvas.toBlob(b=>b?resolve(b):reject(Error('PNG生成失敗')),'image/png'));
    const bytes=preparedPngMetadata(new Uint8Array(await blob.arrayBuffer()),{ArticleID:row.key,ArticleURL:row.url,Caption:caption,Title:row.title,DesignID:design_id});
    const sha256=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),x=>x.toString(16).padStart(2,'0')).join('');
    const image='cards/'+String(row.index).padStart(3,'0')+'_'+row.key+'.png';
    thumbnailTraffic.add('generated');entries.push([image,bytes]);items.push({no:row.index,article_id:row.key,author_id:row.urlname,url:row.url,display_name:row.creator,caption,title:row.title,design_id,image,sha256,size:'thin',width:860,height:h,tag:source.tag,...(plan?{selection:source.selection,publishAt:source.publishAt,profile_color:contentApi.profileColorOrder().find(color=>color!==items.at(-1)?.profile_color)}:{} )});
   }catch(error){rejected.push({input_no:i+1,url:source.url,tag:source.tag,reason:String(error?.message||error)})}
   finally{avatar?.close?.();thumb?.close?.()}
  }
  if(stopRequested)throw Error('停止しました');
  if(!items.length)throw Error('採用0件。先頭の除外理由：'+(rejected[0]?.reason||'不明'));
  const manifest={count:items.length,size:'thin',width:860,items,...(plan?{requiredContent:'profile',source:plan.source,day:plan.day}:{} )};
  entries.push(['manifest.json',enc.encode(JSON.stringify(manifest,null,2))],['review.json',enc.encode(JSON.stringify({input:plan?.peopleCount??input.length,accepted:items.length,rejected,warnings:plan?.warnings||[],sameDay:items.filter(x=>x.selection==='same-day').length,latest:items.filter(x=>x.selection==='latest').length},null,2))]);
  const html='<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>body{margin:8px;font:16px system-ui;background:#fff;color:#222}img{width:100%;max-width:860px;display:block}figure{margin:0 0 14px}figcaption{padding:3px}</style><h1>貼付前確認 '+items.length+'/'+input.length+'</h1>'+items.map(x=>'<figure><a href="'+escapeHtml(x.url)+'"><img src="'+escapeHtml(x.image)+'"></a><figcaption>'+escapeHtml(x.caption)+'</figcaption></figure>').join('')+'<h2>除外・未確認 '+rejected.length+'</h2>'+rejected.map(x=>'<p>'+escapeHtml(x.url)+' '+escapeHtml(x.reason)+'</p>').join('');
  entries.push(['preview.html',enc.encode(html)]);
  const archive=preparedStoredZip(entries),checked=await readPreparedArchive(archive);
  if(checked.rows.length!==items.length)throw Error('作成後のZIP照合不一致');
  const url=URL.createObjectURL(archive),a=document.createElement('a');a.href=url;a.download='note-極薄-'+items.length+'件.zip';document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),60000);
  setStatus('ZIP作成・照合完了 '+items.length+'件｜除外・未確認 '+rejected.length+'件'+(plan?'｜同日 '+items.filter(x=>x.selection==='same-day').length+'・最新 '+items.filter(x=>x.selection==='latest').length+'｜プロフィール必須'+(plan.warnings.length?'｜取得元警告あり（review.json）':''):'')+'｜保存されたZIPを選択してください');
 }catch(error){setStatus('ZIP作成停止：'+String(error?.message||error),true)}
 finally{thumbnailTraffic.add('zipMs',Date.now()-trafficStarted);busy=false;imagePauseRequested=false;await releaseAwake();update()}
}

let preparedFiles=new Map();
async function readPreparedArchive(file){
 const invalid=message=>{throw new Error('ZIP検閲：'+message)};
 if(file.size>64*1024*1024)invalid('ファイルが大きすぎます');
 const bytes=new Uint8Array(await file.arrayBuffer()),view=new DataView(bytes.buffer);
 const u16=offset=>view.getUint16(offset,true),u32=offset=>view.getUint32(offset,true);
 const utf8=new TextDecoder('utf-8',{fatal:true}),entries=new Map();
 let pos=0,total=0;
 while(pos+30<=bytes.length&&u32(pos)===0x04034b50){
  const flags=u16(pos+6),method=u16(pos+8),packed=u32(pos+18),size=u32(pos+22),nameEnd=pos+30+u16(pos+26);
  const start=nameEnd+u16(pos+28),end=start+packed;
  if(flags&~0x800||![0,8].includes(method)||end>bytes.length)invalid('未対応のZIP形式です');
  const name=utf8.decode(bytes.subarray(pos+30,nameEnd));
  total+=size;
  if(entries.has(name)||size>8*1024*1024||total>96*1024*1024||entries.size>=2000)invalid('ファイル名またはサイズが不正です');
  entries.set(name,{method,size,start,end});pos=end;
 }
 if(pos+4>bytes.length||u32(pos)!==0x02014b50)invalid('ZIPの末尾を確認できません');
 async function unpack(name){
  const entry=entries.get(name);if(!entry)invalid(name+' がありません');
  const raw=bytes.subarray(entry.start,entry.end);
  if(entry.method===0){if(raw.length!==entry.size)invalid(name+' のサイズ不一致');return raw}
  const reader=new Blob([raw]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
  const data=new Uint8Array(entry.size);let used=0;
  for(;;){
   const {value,done}=await reader.read();if(done)break;
   if(used+value.length>data.length){await reader.cancel();invalid(name+' のサイズ不一致')}
   data.set(value,used);used+=value.length;
  }
  if(used!==data.length)invalid(name+' のサイズ不一致');
  return data;
 }
 const manifestBytes=await unpack('manifest.json'),manifest=JSON.parse(utf8.decode(manifestBytes));
 const digest=async data=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',data)),v=>v.toString(16).padStart(2,'0')).join('');
 const items=manifest.items,files=new Map(),rows=[],authors=new Set(),keys=new Set(),hashes=new Set();
 const externalMedium=preparedExternalMedium(manifest);
 let previousDesign='';
 if(!Array.isArray(items)||!items.length||items.length!==manifest.count||items.length!==[...entries.keys()].filter(n=>n.startsWith('cards/')&&n.endsWith('.png')).length)invalid('件数不一致');
 for(const [index,item] of items.entries()){
  const {image,url,article_id:key,author_id:author,display_name:creator,caption,title,sha256}=item;
  const check=(ok,field)=>{if(!ok)invalid((index+1)+'番 '+field+' が一致しません')};
  let shape;try{shape=preparedArchiveShape(item,manifest,index,previousDesign)}catch(error){invalid((index+1)+'番 '+error.message)}
  previousDesign=shape.design;
  check(/^[a-z0-9_-]+$/i.test(author)&&/^n[a-f0-9]{12}$/.test(key)&&url==='https://note.com/'+author+'/n/'+key,'記事URL');
  check(typeof creator==='string'&&creator.trim()&&caption===(creator.endsWith('さん')?creator:creator+'さん'),'名前');
  const canonicalAuthor=author.toLowerCase();
  check(!authors.has(canonicalAuthor)&&!keys.has(key),'作者・記事の重複');authors.add(canonicalAuthor);keys.add(key);
  check(!hashes.has(sha256),'画像の重複');hashes.add(sha256);
  const png=await unpack(image),dv=new DataView(png.buffer,png.byteOffset,png.byteLength);
  check(await digest(png)===sha256,'SHA-256');
  check(png.length>=33&&dv.getUint32(0)===0x89504e47&&dv.getUint32(4)===0x0d0a1a0a&&dv.getUint32(12)===0x49484452&&preparedArchiveDimensions(item,manifest,shape.size,dv.getUint32(16),dv.getUint32(20)),'PNG寸法');
  const bitmap=await createImageBitmap(new Blob([png],{type:'image/png'}));
  try{check(bitmap.width===dv.getUint32(16)&&bitmap.height===dv.getUint32(20),'PNGデコード寸法')}finally{bitmap.close()}
  const metadata=new Map();
  for(let at=8;at+12<=png.length;){
   const length=dv.getUint32(at),end=at+8+length;
   check(end+4<=png.length,'PNG構造');
   if(dv.getUint32(at+4)===0x69545874){
    const parts=utf8.decode(png.subarray(at+8,end)).split('\0');
    check(parts.length===6&&parts.slice(1,5).every(v=>v==='')&&!metadata.has(parts[0]),'画像内情報');
    metadata.set(parts[0],parts[5]);
   }
   at=end+4;
  }
  if(externalMedium){
   check(metadata.get('Source')===url&&metadata.get('Title')===title&&metadata.get('Description')===item.summary,'外部中薄画像内の記事URL・タイトル・要約');
   if(metadata.has('ArticleID'))check(metadata.get('ArticleID')===key,'画像内記事ID');
   if(metadata.has('ArticleURL'))check(metadata.get('ArticleURL')===url,'画像内記事URL');
   if(metadata.has('Caption'))check(metadata.get('Caption')===caption,'画像内名前');
   if(metadata.has('Summary'))check(metadata.get('Summary')===item.summary,'画像内要約');
  }else{
   check(metadata.get('ArticleID')===key&&metadata.get('ArticleURL')===url&&metadata.get('Caption')===caption&&metadata.get('Title')===title,'画像内の記事ID・リンク・名前・タイトル');
   if(shape.size==='medium')check(metadata.get('Summary')===item.summary,'画像内要約');
  }
  if(metadata.has('DesignID'))check(metadata.get('DesignID').trim().toLowerCase()===shape.design,'画像内デザインID');
  const row={index:index+1,key,urlname:author,url,title,creator,preparedCaption:caption,preparedSha256:sha256,preparedDesignId:shape.design,...(externalMedium?{preparedExternalMedium:true}:{}),preparedSummary:shape.size==='medium'?item.summary:undefined,profileColor:manifest.requiredContent==='profile'&&/^#[0-9a-f]{6}$/i.test(item.profile_color||'')?item.profile_color:undefined,presentation:{size:shape.size,content:'name'}};
  assertCreatorAllowed(row);
  rows.push(row);files.set(sha256,new File([png],image.slice(6),{type:'image/png'}));
 }
 return{rows,files,id:await digest(manifestBytes),requiredContent:externalMedium?'medium':manifest.requiredContent==='profile'?'profile':null};
}
function preparedRejection(row,error){
 return {index:row.preparedOriginalIndex??row.index,url:row.url,sha256:row.preparedSha256,creator:row.creator,reason:String(error?.message||error)};
}
function preparedResumeMatches(run,batch){
 const rows=run.rows,excluded=run.preparedRejected||[];
 if(!Array.isArray(rows)||!Array.isArray(excluded)||rows.length+excluded.length!==batch.rows.length)return false;
 const byUrl=new Map(batch.rows.map((row,i)=>[row.url,{row,i}]));
 const seen=new Set();let last=-1;
 for(const row of rows){
  const match=byUrl.get(row.url),src=match?.row;
  if(!src||seen.has(row.url)||match.i<=last||row.preparedSha256!==src.preparedSha256||row.preparedDesignId!==src.preparedDesignId||row.preparedCaption!==src.preparedCaption||row.presentation?.size!==src.presentation.size||Boolean(row.preparedExternalMedium)!==Boolean(src.preparedExternalMedium)||(src.preparedExternalMedium&&row.preparedSummary!==src.preparedSummary))return false;
  seen.add(row.url);last=match.i;
 }
 for(const row of excluded){
  const match=byUrl.get(row.url);
  if(!match||seen.has(row.url)||row.sha256!==match.row.preparedSha256||row.index!==match.i+1)return false;
  seen.add(row.url);
 }
 return seen.size===batch.rows.length;
}
function needsPreparedFiles(run){
 if(!run?.preparedArchive||!run.rows?.length)return false;
 if(run.rows.every(row=>preparedFiles.has(row.preparedSha256)))return false;
 const view=findView();
 return !view||run.items?.length!==run.rows.length||resolveOwnedImageHits(view).length!==run.rows.length;
}
// Note may normalize whitespace and invisible display characters on save.
// Compare captions only after matching the unique article link and image.
function preparedCaptionMatches(actual,expected){
 const key=value=>String(value??'').normalize('NFKC').replace(/[\s\u00AD\u200B\u200E\u200F\u202A-\u202E\u2060\u2066-\u2069\uFE0E\uFE0F\uFEFF]/gu,'');
 const a=key(actual),e=key(expected);
 return Boolean(a&&e&&a===e);
}
function preparedImageProgress(view,run){
 const items=run.items||[],rows=run.rows;
 const positions=new Map(rows.map((row,i)=>[norm(row.url),i]));
 const captionOf=value=>String(value??'').normalize('NFC').trim();
 const assetKey=value=>{try{const u=new URL(value);return u.protocol==='https:'?u.origin+u.pathname:''}catch{return ''}};
 const sameAsset=(x,y)=>Boolean(x&&y&&(x===y||assetKey(x)&&assetKey(x)===assetKey(y)));
 const baseline=run.imageBaselineRecords||[],rebound=[];
 if(items.some((item,i)=>!rows[i]||norm(item.url)!==norm(rows[i].url)))throw Error('ZIPと画像の途中記録の順序が一致しません');
 const ids=new Set(items.map(item=>item.id).filter(Boolean)),sources=new Set(items.map(item=>item.src).filter(Boolean));
 const images=imageNodes(view),counts=new Map();
 for(const {node} of images){const index=positions.get(norm(node.attrs?.link));if(index!==undefined)counts.set(index,(counts.get(index)||0)+1)}
 let done=0,changed=false;
 for(const {node} of images){
  const {id,src,link}=node.attrs,index=positions.get(norm(link));
  if(!ids.has(id)&&!sources.has(src)&&!(index<items.length))continue;
  const item=items[done],row=rows[done];
  const fail=reason=>{throw Error((done+1)+'番 '+(row?.creator||'')+'｜'+reason+'。本文は保持しました')};
  if(index!==done||!item)fail('記事リンクまたは画像の順序が不一致');
  if(counts.get(index)!==1)fail('同一記事の画像が複数存在');
  if(!preparedCaptionMatches(node.textContent,row.preparedCaption))fail('名前不一致：期待 '+row.preparedCaption+'／実際 '+String(node.textContent||'').slice(0,80));
  if(!remoteImage(node)||!id&&!src)fail('画像のアップロードが未確認');
  const priorIdentity=Boolean(item.id&&item.id===id||sameAsset(item.src,src));
  if(!priorIdentity){
   // A reopened note can assign new image IDs and asset URLs. Only recover
   // already-recorded rows with a unique exact article link and caption,
   // not baseline content or an unrelated receipt. Never change the body.
   let noteAsset=false;try{const u=new URL(src);noteAsset=u.protocol==='https:'&&u.hostname==='assets.st-note.com'}catch{}
   if(!noteAsset||baseline.some(rec=>rec.id&&rec.id===id||sameAsset(rec.src,src)||rec.link&&norm(rec.link)===norm(row.url))||
      items.some((rec,i)=>i!==done&&(rec.id&&rec.id===id||sameAsset(rec.src,src))))fail('保存済み画像の識別情報を確認できません');
  }
  const next={...item,id:String(id||''),src:String(src||''),url:norm(row.url)};
  changed=changed||next.id!==item.id||next.src!==item.src||next.url!==item.url;
  rebound.push(next);done++;
 }
 const remap=records=>(records||[]).map(record=>{
  const item=rebound.find(entry=>norm(entry.url)===norm(record.image?.url));
  return item?{...record,image:{...record.image,id:item.id,src:item.src,url:item.url}}:record;
 });
 const recovered={items:rebound,coreDividerRecords:remap(run.coreDividerRecords),coreExternalDividerRecords:remap(run.coreExternalDividerRecords)};
 if(done===items.length)return changed?recovered:null;
 // Restore only a missing suffix. A surviving partial upload or a later row
 // could otherwise be pasted twice. Never change the editor to match a receipt.
 const missing=new Set(rows.slice(done).map(row=>norm(row.url)));
 if(run.pendingImage||run.pendingCoreDivider||run.pendingCard||run.cardKeys?.length||
    images.some(({node})=>missing.has(norm(node.attrs.link))||!node.attrs.link&&!(run.imageBaselineRecords||[]).some(item=>item.id&&node.attrs.id===item.id||item.src&&node.attrs.src===item.src)))
  throw Error('本文に途中の画像またはカードがあります。元のタブを確認してください');
 let uploading=false;view.state.doc.descendants(node=>{if(node.type.name==='imageUploading')uploading=true});
 if(uploading)throw Error('本文にアップロード中の画像があります。完了後に「再開」を押してください');
 if(!done&&(!Number.isInteger(run.imageAnchorPos)||run.imageAnchorPos<0||run.imageAnchorPos>view.state.doc.content.size))
  throw Error('元の貼付位置を確認できません。元のタブを確認してください');
 const texts={...run.presentationTexts},positionsByUrl={...run.presentationPositions},layouts={...run.presentationLayouts};
 const blocks=new Map(),dividerIds=new Set();
 view.state.doc.forEach((node,pos)=>{
  if(node.type.name==='paragraph'){
   const list=blocks.get(node.textContent)||[];list.push(pos);blocks.set(node.textContent,list);
  }else if(isCoreDivider(view,node)){const id=coreDividerStableId(node);if(id)dividerIds.add(id.value)}
 });
 const keptTexts=new Set(rows.slice(0,done).map(row=>texts[row.url]).filter(Boolean));
 const removedTexts=new Set();
 for(const row of rows.slice(done)){
  const value=texts[row.url];
  if(!value)continue;
  const hits=blocks.get(value)||[];
  if(hits.length){
   // The next row may already have its introduction, just before an interrupted upload.
   if(row===rows[done]&&hits.length===1&&hits[0]===positionsByUrl[row.url])continue;
   if(!keptTexts.has(value)||hits.includes(positionsByUrl[row.url]))throw Error('本文に画像のない紹介文が残っています。元のタブを確認してください');
  }
  removedTexts.add(value);delete texts[row.url];delete positionsByUrl[row.url];delete layouts[row.url];
 }
 const records=run.coreDividerRecords||[];
 if(records.some(record=>missing.has(record.image?.url)&&dividerIds.has(coreDividerStableId(record.node)?.value)))
  throw Error('本文に画像のない区切り線が残っています。元のタブを確認してください');
 return {...recovered,stage:'images_building',imagesCompletedAt:null,preparedSavedImages:Math.min(run.preparedSavedImages||0,done),
  presentationTexts:texts,presentationPositions:positionsByUrl,presentationLayouts:layouts,
  activityTexts:(run.activityTexts||[]).filter(value=>!removedTexts.has(value)||keptTexts.has(value)),
  dividerUrls:(run.dividerUrls||[]).filter(url=>!missing.has(url)),coreDividerRecords:remap(records.filter(record=>!missing.has(norm(record.image?.url))))};
}
function preparedCardProgress(view,run){
 const cards=run.cardKeys||[],rows=run.rows,pending=run.pendingCard;
 if(cards.some((card,i)=>!rows[i]||norm(card.url)!==norm(rows[i].url)))throw Error('ZIPと通知カードの途中記録の順序が一致しません');
 const baseline=notificationCardBaselinePositions(view,run),targets=new Map(rows.map((row,i)=>[row.key,i]));
 const known=new Map(cards.map(card=>[String(card.key),card])),hits=[],seen=new Set();
 for(const hit of embedNodes(view)){
  if(baseline.has(hit.pos))continue;
  const key=cardKey(hit),url=cardUrl(hit),article=noteKey(url)||url.match(/^https:\/\/note\.com\/embed\/notes\/(n[a-f0-9]{12})\/?$/i)?.[1];
  const index=targets.get(article);
  if(index===undefined){if(known.has(key))throw Error('記録済みカードの記事URLが異なります');continue}
  if(!key||seen.has(index)||!genuineCard(hit,rows[index].url))throw Error((index+1)+'番の通知カードが重複または未確定です。本文は保持しました');
  seen.add(index);hits.push({hit,index,key});
 }
 const records=[];let adopted=false;
 for(const entry of hits){
  const {hit,index,key}=entry,row=rows[index],old=cards[index];
  if(index!==records.length)throw Error((records.length+1)+'番の通知カードが抜けています。残っているカードは保持しました');
  if(old&&String(old.key)===key){records.push(old);continue}
  const retry=Boolean(pending&&norm(pending.url)===norm(row.url));
  const previous=hits[index-1]?.hit;
  const anchor=previous?previous.pos+previous.node.nodeSize:Number(pending?.pos??run.cardAnchorPos);
  const inPlace=Number.isFinite(anchor)&&hit.pos>=anchor&&emptyCardGap(view,anchor,hit.pos);
  // Recover only the exact interrupted row, not other manually added cards.
  if(!retry||!inPlace||known.has(key)&&norm(known.get(key).url)!==norm(row.url))
   throw Error((index+1)+'番の通知カードの位置または記録を照合できません。本文は保持しました');
  if(exactUrlParagraphs(view,row.url).length)throw Error((index+1)+'番のカードとURL文字列が両方残っています。URL文字列だけを削除して②を押してください');
  records.push({url:row.url,key,creator:row.creator});adopted=true;
 }
 let nextPending=pending;
 if(pending){
  const completed=records.some(record=>norm(record.url)===norm(pending.url));
  if(completed)nextPending=null;
  else if(!rows[records.length]||norm(rows[records.length].url)!==norm(pending.url)){
   // A manually deleted suffix may precede the interrupted row. Retry only
   // when the interrupted row has no remaining URL or loading placeholder.
   const raw=exactUrlParagraphs(view,pending.url);let loading=false;
   view.state.doc.descendants(node=>{if(magazineCardLoading(node,pending.url))loading=true});
   if(raw.length||loading)throw Error('中断したURLまたは読み込み枠が残っています。本文を確認してください');
   if(pending.sessionId===CARD_SESSION&&!pending.timedOutAt)throw Error('前回の変換結果が未確定です。同じ下書きを開き直してください');
   nextPending=null;
  }
 }
 const changed=adopted||records.length!==cards.length||nextPending!==pending;
 if(!changed)return null;
 return {cardKeys:records,pendingCard:nextPending,cardAnchorPos:hits[0]?.hit.pos??run.cardAnchorPos,stage:'cards_building',cardsCompletedAt:null,preparedSavedCards:Math.min(run.preparedSavedCards||0,records.length)};
}
async function reconcilePreparedProgress(view,phase){
 const run=readRun();
 if(!run?.preparedArchive||run.articleKey!==editorArticleKey()||view!==findView())throw Error('前回と同じ下書きを開いてください');
 const barrier=run.preparedSaveBarrier;
 if(barrier&&barrier.phase!==phase)throw Error(phase==='cards'?'先に「再開」から画像の続きを貼ってください':'通知カードの続きは「再開」から貼ってください');
 const patch=phase==='images'?preparedImageProgress(view,run):preparedCardProgress(view,run);
 if(!patch&&!barrier)return run;
 // A verified editor prefix authorizes continuing, but does not confirm a note save.
 writeRun({...run,...patch,preparedSaveBarrier:null,draftSaveState:patch?'pending':run.draftSaveState||'pending',updatedAt:Date.now()});
 await page.__MUMEI_PROFILE_CARD_RUN_STORE__?.flush?.();
 return readRun();
}
async function importPreparedArchive(file,anchor){
 if(actionBlocked())return;
 if(!anchor?.resumeArchive)thumbnailTraffic.start();const trafficStarted=Date.now();
 busy=true;stopRequested=false;update();
 try{
  const view=anchor?.view,articleKey=editorArticleKey();
  if(!articleKey||!view||view!==findView())throw new Error('本文の貼る位置をタップしてください');
  setStatus('作成済みZIPの画像・名前・URLを全件照合中…');
  await page.__MUMEI_PROFILE_CARD_RUN_STORE__?.hydrate?.();
  const batch=await readPreparedArchive(file);let previous=readRun();
  if(previous?.appendCardDeleteSavePending){await finishAppendDeletion(view,previous,{manual:true});previous=readRun()}
  if(anchor.resumeArchive&&(!previous||previous.preparedArchive!==anchor.resumeArchive||batch.id!==anchor.resumeArchive))throw Error('選んだZIPまたは下書きが前回と異なります。「再開」から同じZIPを選んでください');
  const sameArchive=previous?.preparedArchive===batch.id&&!previous.awaitingInsertion;
  const requested=batch.requiredContent||(sameArchive?previous.preparedContent||'profile':anchor.content)||(batch.rows.every(row=>row.presentation.size==='medium')?'medium':'profile');
  if(requested==='medium'&&!sameArchive)throw new Error('中薄は現在休止中です。既存の再開記録は保持しています');
  if(batch.rows.some(row=>row.presentation.size!==(requested==='medium'?'medium':'thin')))throw new Error('ZIP画像形式と紹介形式が一致しません');
  if(stopRequested||view!==findView()||articleKey!==editorArticleKey()||!view.state.doc.eq(anchor.doc))throw new Error('本文が変わりました。貼る位置を選び直してください');
  if(previous?.articleKey&&previous.articleKey!==articleKey)throw new Error('下書きが一致しません');
  // Old versions kept the fetched plan after a confirmed full deletion.
  const clearedPlan=previous?.stage==='prepared'&&previous.awaitingInsertion===true
   &&!previous.items?.length&&!previous.cardKeys?.length&&!previous.pendingImage&&!previous.pendingCard
   &&!previous.pendingCoreDivider&&!previous.clearSavePending;
  if(clearedPlan||previous?.preparedArchive!==batch.id){
   if(!clearedPlan&&(!canBeginTagBatch(previous)||previous?.clearSavePending||previous?.appendCardDeleteSavePending))
    throw new Error('前回の記録があります。手動で削除・保存済みなら「＋ 全削除」→「貼り付け記録だけ初期化」を押してください。');
   const existing=new Set(imageNodes(view).map(hit=>norm(hit.node.attrs?.link)));
   if(batch.rows.some(row=>existing.has(row.url)))throw new Error('同じ記事の画像が本文にあります');
   const accepted=[],rejected=[],frameColors=contentApi.profileColorOrder();
   for(let offset=0;offset<batch.rows.length;offset+=4){
    if(stopRequested)throw new Error('手動停止');
    setStatus('貼付前の全件照合 '+offset+'/'+batch.rows.length);
    const results=await Promise.allSettled(batch.rows.slice(offset,offset+4).map(async row=>{
     const response=await xhrJSON('https://note.com/api/v3/notes/'+encodeURIComponent(row.key)),note=response?.data;
     assertPreparedNote(row,note);
     const safety=articleSafetyCheck(row,note);if(!safety.ok)throw Error(safety.reason);
     if(requested==='name')return;
     row.profileColor=anchor.colorMode==='random'&&['profile','summary'].includes(requested)?frameColors[0]:undefined;
     const profile=requested==='profile'?await creatorProfile(row.urlname):{};
     if(requested==='profile'&&profile?.presentationAccount!==row.urlname.toLowerCase())throw new Error(row.index+'番 プロフィールの作者を確認できません');
     const value=contentApi?.compose?.(row,note,profile,{size:requested==='medium'?'medium':'thin',content:requested==='medium'?'summary':requested});
     if(value?.status!=='available'||!value.text||value.source?.account!==row.urlname.toLowerCase()||(['summary','medium'].includes(requested)&&(value.source?.key!==row.key||value.source?.kind!=='note-free')))throw new Error(row.index+'番 紹介文の取得元を確認できません');
     if(requested==='medium'){
      // A prepared image cannot be inspected semantically by the editor. Require the manifest text to match the tool's verified summary.
      if(row.preparedExternalMedium)validatePreparedExternalSummary(row,note);
      else if(row.preparedSummary!==value.text)throw new Error(row.index+'番 中薄の要約が取得本文からの要約と一致しません');
     }
     if(requested==='profile')row.profileText=profile.profileText;
     row.presentation=value;
     if(['profile','summary'].includes(requested)){const ctx=contentApi?.presentationContext?.(view);if(!contentApi?.aboveLayout?.(row,ctx?.bodyWidthPx,ctx?.fontBasePx)?.text)throw Error('プロフィール枠を作成できません')}
    }));
    for(let j=0;j<results.length;j++){
     const row=batch.rows[offset+j],result=results[j];
     if(result.status==='rejected'){rejected.push(preparedRejection(row,result.reason));continue}
     if(accepted.at(-1)?.preparedDesignId===row.preparedDesignId){rejected.push(preparedRejection(row,'除外後にデザインが連続するため保留'));continue}
     if(row.profileColor)row.profileColor=frameColors[accepted.length%frameColors.length];
     accepted.push({...row,preparedOriginalIndex:row.index,index:accepted.length+1});
    }
   }
   if(!accepted.length)throw Error('貼付可能な記事が0件です｜'+(rejected[0]?.reason||'取得できません'));
   setStatus('全件照合完了｜採用 '+accepted.length+'／'+batch.rows.length+'｜除外・未確認 '+rejected.length);
   if(stopRequested||view!==findView()||articleKey!==editorArticleKey()||!view.state.doc.eq(anchor.doc))throw new Error('紹介文取得中に本文が変わりました');
   leaveContestMode();
   writeRun({version:VERSION,articleKey,createdAt:Date.now(),preparedArchive:batch.id,preparedContent:requested,rows:accepted,count:batch.rows.length,preparedRejected:rejected,
    items:[],cardKeys:[],coreImageRun:true,appendTagBatch:true,textInsertion:true,stage:'images_building',imageAnchorPos:anchor.pos,
    contentBaselineNodes:originalTextBlocks(view),cardBaselineKeys:embedNodes(view).map(cardKey).filter(Boolean),
    imageBaselineRecords:imageNodes(view).map(hit=>({id:String(hit.node.attrs?.id||''),src:String(hit.node.attrs?.src||''),link:String(hit.node.attrs?.link||'')}))});
   await page.__MUMEI_PROFILE_CARD_RUN_STORE__?.flush?.();
  }else if(!preparedResumeMatches(previous,batch)){
   throw new Error('旧版の保存記録またはZIPの照合が不一致です。既存の本文を保持しました。自動再送は行いません');
  }else if(!previous.awaitingInsertion&&(['complete','cards_building'].includes(previous.stage)||previous.stage==='images_ready'&&resolveOwnedImageHits(view).length===previous.rows.length)&&!anchor.resumeArchive){
   setStatus('同じZIPの画像は貼付済みです。再送しません。カードを置く位置をタップして②通知カードを押してください');return;
  }
  preparedFiles=batch.files;
 }catch(error){setStatus(error.message,true);return}
 finally{thumbnailTraffic.add('verifyMs',Date.now()-trafficStarted);busy=false;update()}
 return pasteSavedSpecial();
}

function preparedDisplayText(value){
 return typeof value==='string'?value.normalize('NFC').replace(/\r\n?/g,'\n').trim():'';
}
function assertPreparedNote(row,note){
 const user=note?.user||note?.author;
 if(!note||note.key!==row.key||user?.urlname!==row.urlname||note.is_draft===true||note.isDraft===true||note.is_published===false||note.isPublished===false||note.is_public===false||note.isPublic===false||note.status&&note.status!=='published'||!(note.publishAt||note.publish_at||note.published_at||note.status==='published'))
  throw new Error(row.index+'番の記事の公開状態・作者・記事IDを確認できません：'+row.url);
 const title=preparedDisplayText(note.name||note.title),creator=preparedDisplayText(user.nickname||user.name);
 const expectedTitle=preparedDisplayText(row.title),expectedCreator=preparedDisplayText(row.creator);
 const short=v=>JSON.stringify(Array.from(v).slice(0,100).join(''));
 if(!title||title!==expectedTitle)
  throw new Error(row.index+'番 記事タイトル不一致｜ZIP '+short(expectedTitle)+'｜note '+short(title)+'｜'+row.url);
 if(!creator||creator!==expectedCreator)
  throw new Error(row.index+'番 作者名不一致｜ZIP '+short(expectedCreator)+'｜note '+short(creator)+'｜'+row.url);
}
async function makeFile(row){
 if(row.preparedSha256){
  const file=preparedFiles.get(row.preparedSha256);
  if(!file)throw new Error('「作成済みZIPを貼る」で同じZIPを選ぶと続きから再開できます');
  const response=await xhrJSON('https://note.com/api/v3/notes/'+encodeURIComponent(row.key));
  const note=response?.data;
  try{assertPreparedNote(row,note);const safety=articleSafetyCheck(row,note);if(!safety.ok)throw Error(safety.reason)}catch(error){throw Object.assign(error,{code:'PREPARED_ROW_MISMATCH'})}
  if(['profile','summary'].includes(row.presentation?.content)){
   const mode=row.presentation.content,profile=mode==='profile'?await creatorProfile(row.urlname):{};
   if(mode==='profile'&&profile?.presentationAccount!==row.urlname.toLowerCase())throw new Error(row.index+'番 プロフィールの作者が一致しません');
   const actual=contentApi?.compose?.(row,note,profile,{size:row.presentation.size,content:mode});
   if(actual?.status!=='available'||(!row.preparedExternalMedium&&actual.text!==row.presentation.text)||actual.source?.account!==row.urlname.toLowerCase()||(mode==='summary'&&(actual.source?.key!==row.key||actual.source?.kind!=='note-free')))throw Object.assign(new Error(row.index+'番 紹介文が変化しました。元のZIPを確認してください'),{code:'PREPARED_ROW_MISMATCH'});
   if(row.presentation.size==='medium'){
    if(row.preparedExternalMedium){try{validatePreparedExternalSummary(row,note)}catch(error){throw Object.assign(error,{code:'PREPARED_ROW_MISMATCH'})}}
    else if(actual.text!==row.preparedSummary)throw new Error(row.index+'番 中薄要約が一致しません');
   }
  }
  const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',await file.arrayBuffer())),v=>v.toString(16).padStart(2,'0')).join('');
  if(hash!==row.preparedSha256)throw new Error(row.index+'番 貼付直前のSHA-256不一致');
  return file;
 }
 const [avatar,thumb]=await Promise.all([continuousBitmap(speedAssetUrl(row.actorImageUrl,160)),continuousBitmap(speedAssetUrl(row.thumbUrl,720))]);
 if(row.thumbUrl&&!thumb&&!row.finalMarker){
  try{avatar?.close?.()}catch{}
  throw Object.assign(new Error('記事サムネイルを読み込めません'),{code:'ASSET_UNAVAILABLE'});
 }
 const c=document.createElement('canvas');c.width=W;c.height=H;const ctx=qualityCall('observeContext',[c.getContext('2d'),row,W,H],c.getContext('2d')),theme=randomThinTheme(row);
 const artworkOnly=false;
 const ax=50,ay=H/2,ar=34,ix=artworkOnly?104:546,iy=10,iw=W-10-ix,ih=H-20;
 if(row.presentation?.size!=='medium'){
 drawThinDecor(ctx,theme);
 drawDistinctThinDecor(ctx,row,theme,50);
 ctx.fillStyle=theme.soft;circle(ctx,ax,ay,ar+2);ctx.fill();
 ctx.strokeStyle=theme.accent;ctx.lineWidth=2;circle(ctx,ax,ay,ar+2);ctx.stroke();
 if(avatar){const iw=avatar.width||avatar.naturalWidth||1,ih=avatar.height||avatar.naturalHeight||1,scale=Math.max((ar*2)/iw,(ar*2)/ih),dw=iw*scale,dh=ih*scale;ctx.save();circle(ctx,ax,ay,ar);ctx.clip();ctx.drawImage(avatar,ax-dw/2,ay-dh/2,dw,dh);ctx.restore()}
 else{ctx.fillStyle=theme.muted;ctx.font='800 24px system-ui';ctx.textAlign='center';ctx.fillText('n',ax,ay-13);ctx.textAlign='start'}
 const tx=100,tw=418;ctx.textBaseline='top';
 if(row.presentation){drawThinArticleTitle(ctx,row,theme,{text:[tx,18,tw]})}
 else if(row.activityLabel){
  ctx.fillStyle=theme.accent;ctx.font='800 12px system-ui,-apple-system,sans-serif';ctx.fillText(fit(ctx,'活動｜'+row.activityLabel,tw),tx,9);
  ctx.fillStyle=theme.ink;ctx.font='700 17px system-ui,-apple-system,sans-serif';lines(ctx,row.title,tw,2).forEach((v,i)=>ctx.fillText(v,tx,31+i*22));
  ctx.fillStyle=theme.muted;ctx.font='700 14px system-ui,-apple-system,sans-serif';ctx.fillText(fit(ctx,row.creator+'さん',tw),tx,84);
  ctx.fillStyle=theme.accent;ctx.font='700 11px system-ui,-apple-system,sans-serif';ctx.fillText('note',tx,109)
 }else{
  ctx.fillStyle=theme.ink;ctx.font='700 18px system-ui,-apple-system,sans-serif';lines(ctx,row.title,tw,2).forEach((v,i)=>ctx.fillText(v,tx,18+i*25));
  ctx.fillStyle=theme.muted;ctx.font='700 14px system-ui,-apple-system,sans-serif';ctx.fillText(fit(ctx,row.creator+'さん',tw),tx,86);
  ctx.fillStyle=theme.accent;ctx.font='700 12px system-ui,-apple-system,sans-serif';ctx.fillText('note',tx,110)
 }
 ctx.fillStyle=theme.panel;rounded(ctx,ix,iy,iw,ih,8);ctx.fill();ctx.strokeStyle=theme.line;ctx.lineWidth=1;rounded(ctx,ix,iy,iw,ih,8);ctx.stroke();
 if(!thumb){ctx.fillStyle=theme.muted;ctx.font='700 18px system-ui';ctx.textAlign='center';ctx.textBaseline='middle';ctx.fillText('記事画像なし',ix+iw/2,iy+ih/2);ctx.textAlign='start'}
 }
 const frame=[ix,iy,iw,ih];
 const outputCanvas=row.presentation?.size==='medium'?finishThinPresentation(c,row,avatar,thumb,theme,{avatar:[ax,ay,ar],thumb:frame,shape:'circle'}):officialThinCard(c,row,avatar,thumb,(Number(row.index)||1)-1);
 if(row.presentation?.size==='medium')renderArticleArtwork(outputCanvas,thumb,MEDIUM_ARTICLE_FRAME);
 try{avatar?.close?.()}catch{}try{thumb?.close?.()}catch{}
 const blob=await new Promise((resolve,reject)=>outputCanvas.toBlob(b=>b?resolve(b):reject(new Error('画像生成失敗')),'image/png',1));
 return new page.File([blob],'mumei_profile_note_v17_'+String(row.index).padStart(3,'0')+'.png',{type:'image/png'})
}


async function repairTrackedRawFormulas(view){
 const run=readRun();
 if(!run||run.articleKey!==editorArticleKey()||run.gallery126||!Array.isArray(run.rows)||!run.presentationTexts)return 0;
 const byUrl=new Map(run.rows.map(row=>[norm(row.url),row])),paragraphs=new Map();
 view.state.doc.descendants((node,pos)=>{
  if(node.type?.name==='paragraph'){const text=String(node.textContent||'');let group=paragraphs.get(text);if(!group){group=[];paragraphs.set(text,group)}group.push({node,pos})}
 });
 const targets=[];
 for(const [url,old]of Object.entries(run.presentationTexts)){
  if(typeof old!=='string')continue;
  const row=byUrl.get(norm(url));
  if(!row?.presentation||row.finalMarker)continue;
  const prior=run.presentationLayouts?.[url]||{};
  // Do not rewrite a valid existing colored introduction merely because the palette/format changed.
  if(row.profileColor&&contentApi?.matchesAboveText?.(row,old,prior))continue;
  const layout=contentApi?.aboveLayout?.(row,prior.bodyWidthPx,prior.fontBasePx),next=layout?.text||'';
  if(!next||!next.startsWith('$$')||next===old)continue;
  const expected=Number(run.presentationPositions?.[url]);
  const exact=Number.isFinite(expected)&&expected>=0?view.state.doc.nodeAt(expected):null;
  const hit=exact?.type?.name==='paragraph'&&exact.textContent===old?{node:exact,pos:expected}:(paragraphs.get(old)?.length===1?paragraphs.get(old)[0]:null);
  if(hit)targets.push({url,old,text:next,layout,hit});
 }
 if(!targets.length)return 0;
 const counts=new Map();for(const target of targets)counts.set(target.hit.pos,(counts.get(target.hit.pos)||0)+1);
 const unique=targets.filter(target=>counts.get(target.hit.pos)===1);
 if(!unique.length)return 0;
 let transaction=view.state.tr;
 for(const target of unique.slice().sort((a,b)=>b.hit.pos-a.hit.pos)){
  const replacement=target.hit.node.type.create(target.hit.node.attrs,view.state.schema.text(target.text),target.hit.node.marks);
  transaction=transaction.replaceWith(target.hit.pos,target.hit.pos+target.hit.node.nodeSize,replacement);
 }
 const map=value=>value!=null&&value!==''&&Number.isFinite(Number(value))?transaction.mapping.map(Number(value),1):value;
 const texts={...run.presentationTexts},layouts={...(run.presentationLayouts||{})};
 const positionsMap=Object.fromEntries(Object.entries(run.presentationPositions||{}).map(([url,pos])=>[url,map(pos)])),activity=new Map();
 for(const target of unique){
  texts[target.url]=target.text;
  const contract=contentApi?.layoutContract?.(target.layout);
  if(contract)layouts[target.url]=contract;
  positionsMap[target.url]=transaction.mapping.map(target.hit.pos,-1);
  activity.set(target.old,target.text);
 }
 view.dispatch(transaction);
 writeRun({...run,presentationTexts:texts,presentationLayouts:layouts,presentationPositions:positionsMap,
  activityTexts:(run.activityTexts||[]).map(value=>activity.get(value)||value),
  imageAnchorPos:map(run.imageAnchorPos),cardAnchorPos:map(run.cardAnchorPos),
  pendingCard:run.pendingCard?{...run.pendingCard,pos:map(run.pendingCard.pos)}:run.pendingCard,
  updatedAt:Date.now()});
 await page.__MUMEI_PROFILE_CARD_RUN_STORE__?.flush?.();
 setStatus('紹介文 '+unique.length+'件をコード文字へ復元｜画像・リンク・通知カードは維持');
 return unique.length;
}

function splitBodyParagraph(cursor,view){
 return cursor?.depth===1&&cursor.parent.type===view.state.schema.nodes.paragraph&&cursor.parentOffset>0&&cursor.parentOffset<cursor.parent.content.size;
}
function fitCoreParagraph(view,at,node,cursor=null){
 const transaction=view.state.tr.insert(at,node);
 if(!cursor)return{transaction,pos:at};
 // The fitted insertion closes the prefix paragraph one position after the
 // caret. Verify both text fragments, including marks, before dispatch.
 const pos=at+1,type=view.state.schema.nodes.paragraph,rightPos=pos+node.nodeSize;
 const left=transaction.doc.nodeAt(cursor.before(1)),right=transaction.doc.nodeAt(rightPos);
 const {content}=cursor.parent;
 if(left?.type!==type||right?.type!==type||!left.content.eq(content.cut(0,cursor.parentOffset))||!right.content.eq(content.cut(cursor.parentOffset))){
  throw new Error('本文をカーソル位置で分けられません。挿入位置を確認してください');
 }
 const idSpec=type.spec.attrs?.id;
 if(idSpec&&Object.prototype.hasOwnProperty.call(idSpec,'default')&&right.attrs.id===left.attrs.id&&right.attrs.id!==idSpec.default){
  transaction.setNodeMarkup(rightPos,type,{...right.attrs,id:idSpec.default},right.marks);
 }
 return{transaction,pos};
}
function sameEditorBlocks(expected,actual){
 if(actual.eq(expected))return true;
 if(actual.childCount!==expected.childCount)return false;
 for(let i=0;i<expected.childCount;i++){
  const wanted=expected.child(i),got=actual.child(i);
  if(wanted.eq(got))continue;
  const idSpec=wanted.type.spec.attrs?.id;
  if(wanted.type!==got.type||wanted.type.name!=='paragraph'||!idSpec||wanted.attrs.id!==idSpec.default)return false;
  if(!got.type.create({...got.attrs,id:wanted.attrs.id},got.content,got.marks).eq(wanted))return false;
 }
 return true;
}
function insertPresentationAt(view,row,pos){
 const run=readRun();if(!run||run.articleKey!==editorArticleKey())throw new Error('紹介文の記録を取得できません');
 const doc=view.state.doc,key=norm(row.url),owned=run.presentationTexts?.[key],raw=Number(pos);
 let at=Math.max(0,Math.min(doc.content.size,Number.isFinite(raw)?raw:doc.content.size));
 const cursor=run.textInsertion||run.choice==='magazine-members'?doc.resolve(at):null;
 const splitParagraph=splitBodyParagraph(cursor,view);
 // Keep the caret inside a body paragraph. Images, captions and nested
 // blocks still use the document's top-level boundary.
 if(!splitParagraph)doc.forEach((block,start)=>{if(at>start&&at<start+block.nodeSize)at=start+block.nodeSize});
 const current=doc.nodeAt(at);
 if(owned){
  const contract=run.presentationLayouts?.[key];
  if(contentApi?.matchesAboveText?.(row,owned,contract)!==true){const e=new Error('保存済みの紹介文が異なるため対象をスキップします');e.code='PRESENTATION_UNRECOVERABLE';throw e}
  if(current?.type?.name==='paragraph'&&current.textContent===owned)return{text:owned,pos:at,nextPos:at+current.nodeSize,layout:contract};
  const matches=[];doc.forEach((node,p)=>{if(node.type?.name==='paragraph'&&node.textContent===owned)matches.push({node,pos:p})});
  if(matches.length===1){
   const hit=matches[0],saved=run.presentationPositions?.[key];
   if(saved===hit.pos||(hit.pos>=at-Math.max(256,owned.length)&&hit.pos-at<=Math.max(512,owned.length+128))){
    if(saved!==hit.pos)writeRun({...run,presentationPositions:{...(run.presentationPositions||{}),[key]:hit.pos},updatedAt:Date.now()});
    return{text:owned,pos:hit.pos,nextPos:hit.pos+hit.node.nodeSize,layout:contract};
   }
  }
  const e=new Error('保存済み紹介文の位置を確認できないため対象をスキップします');e.code='PRESENTATION_UNRECOVERABLE';throw e;
 }
 if(!row.presentation||row.presentation.size!=='thin'||row.presentation.content==='name'||row.presentation.status!=='available'||row.finalMarker)return{nextPos:at};
 const context=contentApi?.presentationContext?.(view),layout=contentApi?.aboveLayout?.(row,context?.bodyWidthPx,context?.fontBasePx),value=layout?.text||'';
 if(!value)return{nextPos:at};
 const type=view.state.schema.nodes.paragraph;if(!type)throw new Error('紹介文の段落型がありません');
 const node=type.create(null,view.state.schema.text(value));
 let transaction;try{const placement=fitCoreParagraph(view,at,node,splitParagraph?cursor:null);transaction=placement.transaction;at=placement.pos}
 catch{const e=new Error('紹介文の挿入位置を確認できません');e.code='PRESENTATION_UNRECOVERABLE';throw e}
 const planned=transaction.doc.nodeAt(at);
 if(planned?.type?.name!=='paragraph'||planned.textContent!==value){
  const e=new Error('紹介文の挿入位置が不正なため対象をスキップします');e.code='PRESENTATION_UNRECOVERABLE';throw e;
 }
 if(!view.state.doc.eq(doc))throw new Error('紹介文の挿入前に本文が変わりました。完成分は保持しました');
 view.dispatch(transaction);
 const inserted=view.state.doc.nodeAt(at);
 if(inserted?.type?.name!=='paragraph'||inserted.textContent!==value)throw new Error('紹介文の挿入後に位置が変化しました。重複防止のため停止しています');
 const contract=contentApi?.layoutContract?.(layout);
 writeRun({...run,presentationTexts:{...(run.presentationTexts||{}),[key]:value},presentationPositions:{...(run.presentationPositions||{}),[key]:at},presentationLayouts:{...(run.presentationLayouts||{}),...(contract?{[key]:contract}:{})},activityTexts:[...(run.activityTexts||[]),value],updatedAt:Date.now()});
 const result={text:value,pos:at,nextPos:at+inserted.nodeSize,layout:contract};
 if(typeof qualityCall==='function')qualityCall('activity',[row,result,inserted.textContent]);return result;
}

function presentationActivityHits(view,run){
 // Treat a manually removed introduction as missing, not as deletion failure.
 const owned=run?.presentationTexts;if(!owned||!Object.keys(owned).length)return null;
 const images=typeof resolveOwnedImageHits==='function'?resolveOwnedImageHits(view):ownedImagesForRun(view,run),blocks=[];
 view.state.doc.forEach((node,pos)=>blocks.push({node,pos}));
 const result=[],used=new Set(),anchor=Math.max(0,Number(run.imageAnchorPos)||0);
 for(const [url,text] of Object.entries(owned)){
  if(!text)continue;
  const image=images.find(hit=>norm(hit.node.attrs?.link)===norm(url));let hit=null;
  if(image){const index=blocks.findIndex(block=>block.pos===image.pos),previous=index>0?blocks[index-1]:null;if(previous?.node.type?.name==='paragraph'&&previous.node.textContent===text&&!used.has(previous.pos))hit=previous;}
  if(!hit){const pos=run.presentationPositions?.[url];if(Number.isInteger(pos)&&pos>=anchor&&pos<view.state.doc.content.size&&!used.has(pos)){const node=view.state.doc.nodeAt(pos);if(node?.type?.name==='paragraph'&&node.textContent===text)hit={node,pos};}}
  if(hit){used.add(hit.pos);result.push(hit)}
 }
 return result;
}

function sectionHeadingText(groupIndex){
 const from=groupIndex*10+1,to=from+9;
 return String(groupIndex+1).padStart(2,'0')+'｜'+from+'〜'+to+'人目の「はじめまして」'
}
function insertHeadingAt(view,text,pos){
 const type=view.state.schema.nodes.heading;if(!type)throw new Error('note見出しノードを取得できません');
 const at=Math.max(0,Math.min(view.state.doc.content.size,Number(pos)||0));
 let node;try{node=type.create({level:2},view.state.schema.text(text))}catch{node=type.create(null,view.state.schema.text(text))}
 view.dispatch(view.state.tr.insert(at,node));
 const actual=view.state.doc.nodeAt(at);
 if(!actual||actual.type?.name!=='heading'||String(actual.textContent||'')!==text)throw new Error('10人区切り見出しの挿入確認に失敗しました');
 return{pos:at,nextPos:at+actual.nodeSize}
}
function recordHeading(text){
 const run=readRun();if(!run)return;
 const headings=Array.isArray(run.sectionHeadings)?run.sectionHeadings:[];
 if(!headings.includes(text))headings.push(text);
 writeRun({...run,sectionHeadings:headings,updatedAt:Date.now()})
}
function resolveOwnedHeadingHits(view){
 const run=readRun(),wanted=new Set(Array.isArray(run?.sectionHeadings)?run.sectionHeadings:[]),out=[];
 if(!wanted.size)return out;
 view.state.doc.descendants((node,pos)=>{if(node.type?.name==='heading'&&wanted.has(String(node.textContent||'')))out.push({node,pos})});
 return out
}
function resolveOwnedActivityHits(view){
 const run=readRun(),counts=new Map(),out=[];
 const presentation=presentationActivityHits(view,run||{});if(presentation)return presentation;
 for(const text of Array.isArray(run?.activityTexts)?run.activityTexts:[]){
  const value=String(text||'');if(value)counts.set(value,(counts.get(value)||0)+1)
 }
 if(!counts.size)return out;
 const anchor=Math.max(0,Number(run.imageAnchorPos)||0);
 view.state.doc.descendants((node,pos)=>{
  if(pos<anchor||node.type?.name!=='paragraph')return;
  const text=String(node.textContent||''),remaining=counts.get(text)||0;
  if(remaining>0){out.push({node,pos});counts.set(text,remaining-1)}
 });
 return out
}
function findHeadingByText(view,text){
 let hit=null;
 view.state.doc.descendants((node,pos)=>{if(!hit&&node.type?.name==='heading'&&String(node.textContent||'')===String(text||''))hit={node,pos}});
 return hit
}
function setSelectionForInsert(view,pos,exact=false){
 const doc=view.state.doc,max=doc.content.size;
 const at=Math.max(0,Math.min(max,Number(pos)||0));
 const Selection=selectionApi();
 const resolved=doc.resolve(at);
 const sel=exact?exactEditorTextSelection(doc,at,'画像'):typeof Selection.near==='function'?Selection.near(resolved):Selection.atEnd(doc);
 view.dispatch(view.state.tr.setSelection(sel).scrollIntoView());
 view.focus();
 if(exact){
  if(!view.state.doc.eq(doc))throw new Error('画像の挿入位置を決める間に本文が変わりました');
  if(view.state.selection.from!==at||view.state.selection.to!==at)view.dispatch(view.state.tr.setSelection(exactEditorTextSelection(view.state.doc,at,'画像')));
  if(view.state.selection.from!==at||view.state.selection.to!==at)throw new Error('画像のカーソル位置を確認できません');
 }
 return view.state.selection.from
}

const CORE_DIVIDER_FALLBACK='────────────';
let coreDividerAnchorWork=null;
const coreProvenDividerNodes=new WeakMap(),coreProvenDividerKeys=new Set();
function coreDividerRecordKey(record){return JSON.stringify([record.articleKey,record.runId,record.image?.id||'',record.image?.src||'',record.image?.url||''])}
function coreDividerStableId(node,attr=null){
 const attrs=node?.attrs||{};
 const keys=attr?[attr]:['id','nodeId','node_id','blockId','block_id','noteId','note_id'];
 for(const key of keys){
  const value=attrs[key];
  if(typeof value==='string'&&value.trim()||typeof value==='number'&&Number.isSafeInteger(value)&&value>0)return{attr:key,value:String(value)};
 }
 return null;
}
function coreOwnedDividerNodes(view,run,images){
 const records=(run?.coreDividerRecords||[]).filter(record=>record?.version===1&&record.runId===run.createdAt&&record.articleKey===run.articleKey);
 if(!records.length)return[];
 const roots=[];
 view.state.doc.forEach((node,pos)=>roots.push({node,pos}));
 const hits=roots.filter(hit=>isCoreDivider(view,hit.node));
 const owned=new Map();
 for(const record of records){
  const key=coreDividerRecordKey(record);
  let matches=hits.filter(hit=>coreProvenDividerNodes.get(hit.node)===key);
  if(!matches.length){
   // On reload, use persisted node identity only when unique in this draft.
   // Ordinary id-less dividers cannot be distinguished from hand-made lines
   // after their linked image or proof has been lost.
   const id=coreDividerStableId(record.node);
   if(id){
    matches=roots.filter(hit=>coreDividerStableId(hit.node,id.attr)?.value===id.value);
    if(matches.length===1&&!legacyCoreDividerNodeMatches(view,matches[0].node,record.node))matches=[];
    if(matches.length>1)continue;
   }
  }
  if(matches.length===1){owned.set(matches[0].pos,matches[0]);continue;}
  if(matches.length>1||coreProvenDividerKeys.has(key)||coreDividerStableId(record.node))continue;
  const owners=images.filter(image=>sameCoreDividerImage(record.image,coreDividerImage(image)));
  if(owners.length!==1)continue;
  const image=owners[0],adjacent=ownedCoreDivider(view,image,run);
  if(adjacent&&coreDividerRecordKey(adjacent.record)===key)owned.set(adjacent.pos,adjacent);
 }
 return [...owned.values()];
}
function coreDividerType(view){
 const nodes=view.state.schema.nodes;
 for(const name of ['horizontal_rule','horizontalRule','horizontal-rule','divider','separator','hr'])if(nodes[name])return nodes[name];
 for(const type of Object.values(nodes))try{const node=type.createAndFill?.(),dom=node&&type.spec?.toDOM?.(node);if(Array.isArray(dom)&&dom[0]==='hr')return type}catch{}
 return null;
}
function isCoreDivider(view,node){
 if(!node)return false;
 const type=coreDividerType(view);
 return type?node.type===type:node.type?.name==='paragraph'&&node.textContent===CORE_DIVIDER_FALLBACK;
}
function createCoreDivider(view){
 const type=coreDividerType(view);
 // A present native type that fails to construct is an error; the paragraph
 // fallback is used only when this schema has no native rule at all.
 const node=type?(type.createAndFill?.()||type.create()):view.state.schema.nodes.paragraph?.create(null,view.state.schema.text(CORE_DIVIDER_FALLBACK));
 if(!node||!isCoreDivider(view,node))throw new Error('区切り線を作成できません。画像は再送しません');
 return node;
}
function coreDividerImage(hit,row=null){return{id:String(hit?.node?.attrs?.id||''),src:String(hit?.node?.attrs?.src||''),url:norm(row?.url||hit?.node?.attrs?.link||'')}}
function sameCoreDividerImage(first,second){
 if(!first||!second)return false;
 // Reject different stable identities before parsing either URL. Stored image
 // records already carry canonical URLs, so their equal strings need no parse.
 const bothIds=Boolean(first.id&&second.id);
 if(bothIds?first.id!==second.id:!(first.src&&second.src&&first.src===second.src))return false;
 return first.url===second.url||norm(first.url)===norm(second.url);
}
function coreDividerRecord(row,hit,node,run=readRun()){
 const image=coreDividerImage(hit,row);
 if(!run||run.articleKey!==editorArticleKey()||norm(hit?.node?.attrs?.link)!==image.url||!image.url||!image.id&&!image.src)throw new Error('区切り線と画像の対応を確認できません');
 return{version:1,image,kind:node.type?.name==='paragraph'?'fallback':'native',node:node.toJSON(),runId:run.createdAt,articleKey:run.articleKey,at:Date.now()};
}
function coreDividerRecordFor(image,records,run){
 if(!Array.isArray(records)||!records.length)return null;
 const identity=coreDividerImage(image);
 return records.find(record=>record?.version===1&&record.runId===run.createdAt&&record.articleKey===run.articleKey&&sameCoreDividerImage(record.image,identity))||null;
}
function coreDividerEqualsJSON(view,node,json){try{return !!node&&node.eq(view.state.schema.nodeFromJSON(json))}catch{return false}}
function legacyCoreDividerNodeMatches(view,node,json){
 let planned;try{planned=view.state.schema.nodeFromJSON(json)}catch{return false}
 if(!node||!isCoreDivider(view,node))return false;
 const native=coreDividerType(view);
 return native&&planned.type===native&&planned.isLeaf&&node.type===native&&node.isLeaf||node.eq(planned);
}
function legacyCoreDividerProof(view,row,hit,node,run){
 const pending=run?.pendingCoreDivider,identity=coreDividerImage(hit,row);
 if(!run||run.articleKey!==editorArticleKey()||!pending||pending.version!==1||pending.evidence||!['prepared','uncertain'].includes(pending.phase)||pending.runId!==run.createdAt||pending.articleKey!==run.articleKey||!sameCoreDividerImage(pending.image,identity))return false;
 if(norm(hit.node.attrs?.link)!==identity.url||!legacyCoreDividerNodeMatches(view,node,pending.node)||!view.state.doc.nodeAt(hit.pos+hit.node.nodeSize)?.eq(node))return false;
 const rows=(run.rows||[]).filter(item=>norm(item.url)===identity.url);
 if(rows.length!==1||rows[0].key!==row.key||rows[0].urlname!==row.urlname)return false;
 let url;try{url=new URL(identity.url)}catch{return false}
 if(!['note.com','www.note.com'].includes(url.hostname)||url.pathname.split('/')[1]?.toLowerCase()!==String(row.urlname||'').toLowerCase()||noteKey(identity.url)!==row.key)return false;
 // The ownership resolver chooses one by ID. Count the raw nodes independently
 // so duplicated IDs or URLs cannot be collapsed into false uniqueness.
 const matches=imageNodes(view).filter(image=>sameCoreDividerImage(coreDividerImage(image),identity));
 const owned=resolveOwnedImageHits(view).sort((a,b)=>a.pos-b.pos);
 return matches.length===1&&matches[0].pos===hit.pos&&owned.at(-1)?.pos===hit.pos&&(run.items||[]).some(item=>sameCoreDividerImage({id:item.id,src:item.src,url:item.url},identity));
}
function externalCoreDividerRecord(view,row,hit,node,run=readRun()){
 if(!legacyCoreDividerProof(view,row,hit,node,run))throw new Error('既存の区切り線を未確認の境界として保持する根拠が不足しています');
 return{version:1,ownership:'unconfirmed',source:'legacy-pending-v293',plannedMatch:coreDividerEqualsJSON(view,node,run.pendingCoreDivider.node)?'exact':'native-attributes-unconfirmed',image:coreDividerImage(hit,row),kind:node.type?.name==='paragraph'?'fallback':'native',node:node.toJSON(),runId:run.createdAt,articleKey:run.articleKey,at:Date.now()};
}
function externalCoreDivider(view,image,run=readRun()){
  if(!run)return null;
  const record=coreDividerRecordFor(image,run.coreExternalDividerRecords,run);if(!record)return null;
  const pos=image.pos+image.node.nodeSize,node=view.state.doc.nodeAt(pos);
  return record.ownership==='unconfirmed'&&isCoreDivider(view,node)&&coreDividerEqualsJSON(view,node,record.node)?{node,pos,record,ownership:'unconfirmed'}:null;
 }
function coreDividerBoundary(view,image,run=readRun()){
 const owned=ownedCoreDivider(view,image,run);if(owned)return owned;
 return externalCoreDivider(view,image,run);
}
function validateCoreDividerBoundaries(){}
function prepareCoreImageAnchor(view,position,exact=false){
 const pos=Math.max(0,Math.min(view.state.doc.content.size,Number(position)||0)),Selection=selectionApi(),resolved=view.state.doc.resolve(pos);
 const candidate=typeof Selection.near==='function'?Selection.near(resolved):Selection.atEnd(view.state.doc),from=candidate.$from;
 let effective=candidate.from;
 if(from?.depth)effective=from.parentOffset===from.parent.content.size?from.after(1):from.before(1);
 if(effective===pos&&(!exact||from?.depth===1&&from.parent.inlineContent)){
  return{selected:setSelectionForInsert(view,exact?candidate.from:pos,exact),work:null};
 }
 // Selection.near falls backwards at a trailing native rule. A private empty
 // text block gives note's native uploader an exact insertion position. It is
 // removed only by reference, in the same transaction as this image's rule.
 const node=view.state.schema.nodes.paragraph?.create();if(!node)throw new Error('画像の挿入位置を確保できません');
 const before=view.state.doc,split=exact&&splitBodyParagraph(resolved,view);
 const placement=fitCoreParagraph(view,pos,node,split?resolved:null),transaction=placement.transaction,expected=transaction.doc;
 let dispatchError=null;
 try{view.dispatch(transaction)}catch(error){
  dispatchError=error;
 }
 let actualPos=placement.pos,actual=view.state.doc.nodeAt(actualPos);
 let proven=view.state.doc===expected&&actual===node;
 if(!proven&&split)proven=actual?.type===node.type&&actual.content.size===0&&sameEditorBlocks(expected,view.state.doc);
 if(!proven&&!split){
  const previous=coreEmptyAnchorNeighborhood(before,pos);
  if(actual!==node){
   const matches=[];view.state.doc.descendants((value,at)=>{if(value===node)matches.push({node:value,pos:at})});
   if(matches.length===1){actualPos=matches[0].pos;actual=matches[0].node;}
  }
  const current=coreEmptyAnchorNeighborhood(view.state.doc,actualPos),preserved=previous.nodes.every((value,index)=>current.nodes.includes(value)?current.nodes[index+1]===value:current.nodes[index+1]?.eq(value));
  proven=actual?.type===node.type&&actual.content.size===0&&current.nodes.length===previous.nodes.length+1&&preserved&&(!previous.tail||current.tail===previous.tail||current.tail?.eq(previous.tail));
 }
 if(!proven)throw dispatchError||new Error('画像の挿入位置を確認できません');
 const anchor={selected:0,work:{node:actual,pos:actualPos,before}};
 if(dispatchError){cleanupCoreImageAnchor(view,anchor);throw dispatchError;}
 try{anchor.selected=setSelectionForInsert(view,actualPos+1,exact);return anchor;}
 catch(error){cleanupCoreImageAnchor(view,anchor);throw error;}
}
function coreEmptyAnchorNeighborhood(doc,pos){
 let at=pos,node=doc.nodeAt(at);const nodes=[];
 while(node?.type?.name==='paragraph'&&node.content.size===0&&nodes.length<1502){nodes.push(node);at+=node.nodeSize;node=doc.nodeAt(at)}
 return{nodes,tail:node};
}
function cleanupCoreImageAnchor(view,anchor){
 const work=anchor?.work;if(!work||view.state.doc.nodeAt(work.pos)!==work.node)return;
 const transaction=view.state.tr.delete(work.pos,work.pos+work.node.nodeSize),expected=transaction.doc;view.dispatch(transaction);
 if(view.state.doc.nodeAt(work.pos)===work.node)throw new Error('画像用の一時段落の解除を確認できません。元の段落は変更していません');
}
function ownedCoreDivider(view,image,run=readRun()){
  if(!run)return null;
  const record=coreDividerRecordFor(image,run.coreDividerRecords,run);if(!record)return null;
  const pos=image.pos+image.node.nodeSize,node=view.state.doc.nodeAt(pos);
  return isCoreDivider(view,node)&&coreDividerEqualsJSON(view,node,record.node)?{node,pos,record}:null;
 }
function observeCoreDivider(){}
function coreDividerNeighborhood(view,doc,pos){
 let at=pos,node=doc.nodeAt(at);const rules=[];
 while(isCoreDivider(view,node)&&rules.length<1502){rules.push(node);at+=node.nodeSize;node=doc.nodeAt(at)}
 return{count:rules.length,rules,tail:node,first:doc.nodeAt(pos)};
}
function coreDividerCurrentImage(view,identity,preferred,caption){
 const at=view.state.doc.nodeAt(preferred);
 const valid=node=>node?.type?.name==='image'&&sameCoreDividerImage(coreDividerImage({node}),identity)&&node.textContent===caption;
 if(valid(at))return{node:at,pos:preferred};
 const matches=imageNodes(view).filter(image=>valid(image.node));return matches.length===1?matches[0]:null;
}
function coreDividerInsertionProof(view,identity,preferred,caption,planned,neighborhood){
 const hit=coreDividerCurrentImage(view,identity,preferred,caption);if(!hit)return null;
 const pos=hit.pos+hit.node.nodeSize,node=view.state.doc.nodeAt(pos),current=coreDividerNeighborhood(view,view.state.doc,pos);
 if(!isCoreDivider(view,node)||node.type!==planned.type||!node.content.eq(planned.content)||current.count!==neighborhood.count+1)return null;
 if(!neighborhood.rules.every((previous,index)=>current.rules.includes(previous)?current.rules[index+1]===previous:current.rules[index+1]?.eq(previous)))return null;
 // Existing right-hand nodes must survive after the new rule. Attribute-only
 // normalization of the new rule is allowed; its actual JSON is then recorded.
 if(neighborhood.tail&&current.tail!==neighborhood.tail&&!current.tail?.eq(neighborhood.tail))return null;
 return{hit,node,pos};
}
async function appendCoreDivider(view,row,hit,{node=null,work=null}={}){
  const run=readRun(),identity=coreDividerImage(hit,row);
  if(!run||run.articleKey!==editorArticleKey()||norm(hit.node.attrs?.link)!==identity.url)throw new Error('画像の保存先を確認できません');
  let actual=coreDividerCurrentImage(view,identity,hit.pos,hit.node.textContent);
  if(!actual)throw new Error('完成した画像の位置・リンクを確認できません');
  const existing=ownedCoreDivider(view,actual,run);
  if(existing)return{hit:actual,nextPos:existing.pos+existing.node.nodeSize,divider:existing};
  const planned=node||createCoreDivider(view),pos=actual.pos+actual.node.nodeSize;
  let proof=null;
  try{
   let transaction=view.state.tr;
   if(work){const at=[pos,work.pos].find(at=>view.state.doc.nodeAt(at)===work.node);if(at!==undefined)transaction=transaction.delete(at,at+work.node.nodeSize)}
   const imagePos=transaction.mapping.map(actual.pos,-1),dividerPos=transaction.mapping.map(pos,-1),before=transaction.doc;
   transaction=transaction.insert(dividerPos,planned);const expected=transaction.doc;
   try{view.dispatch(transaction)}catch{}
   if(view.state.doc===expected){const image=view.state.doc.nodeAt(imagePos),divider=view.state.doc.nodeAt(dividerPos);if(image?.eq(actual.node)&&divider?.eq(planned))proof={hit:{node:image,pos:imagePos},node:divider,pos:dividerPos};}
   else proof=coreDividerInsertionProof(view,identity,imagePos,actual.node.textContent,planned,coreDividerNeighborhood(view,before,dividerPos));
   actual=coreDividerCurrentImage(view,identity,imagePos,hit.node.textContent)||actual;
  }catch{}
  const current=readRun();if(current?.createdAt!==run.createdAt||current.articleKey!==run.articleKey)throw new Error('作成記録が変わりました。完成分は保持しています');
  actual=coreDividerCurrentImage(view,identity,actual.pos,hit.node.textContent);
  if(!actual)throw new Error('完成した画像の位置・リンクを確認できません');
  const changes={coreDividerFormat:1,pendingCoreDivider:null};let divider=null;
  if(proof){
   actual=proof.hit;const record=coreDividerRecord(row,actual,proof.node,current);
   const ownership=coreDividerRecordKey(record);
   coreProvenDividerNodes.set(proof.node,ownership);coreProvenDividerKeys.add(ownership);
   changes.coreDividerRecords=[...(current.coreDividerRecords||[]).filter(item=>!sameCoreDividerImage(item.image,identity)),record];
   changes.dividerUrls=[...new Set([...(current.dividerUrls||[]),row.url])];divider={node:proof.node,pos:proof.pos,record};
  }
  recordImage(actual,row,changes);
  coreDividerAnchorWork=null;
  const after=actual.pos+actual.node.nodeSize,next=view.state.doc.nodeAt(after);
  return{hit:actual,nextPos:after+(isCoreDivider(view,next)?next.nodeSize:0),divider};
 }
async function resumePendingCoreDivider(view,run=readRun()){
  validateContinuousImageIds(view,run?.items);
  if(!run?.pendingCoreDivider)return false;
  if(run.articleKey!==editorArticleKey())throw new Error('別の記事の作成記録です');
  writeRun({...run,pendingCoreDivider:null,updatedAt:Date.now()});
  await page.__MUMEI_PROFILE_CARD_RUN_STORE__?.flush?.();return true;
 }
page.__MUMEI_PROFILE_CARD_DIVIDERS__={append:appendCoreDivider,owned:ownedCoreDivider,external:externalCoreDivider,externalRecord:externalCoreDividerRecord,boundary:coreDividerBoundary,isDivider:isCoreDivider,create:createCoreDivider,record:coreDividerRecord,identity:coreDividerImage,sameImage:sameCoreDividerImage,observe:observeCoreDivider,pending:()=>readRun()?.pendingCoreDivider||null};


const continuousAssets=new Map();
function clearContinuousAssets(){
 for(const entry of continuousAssets.values())entry.promise.then(image=>{if(!entry.claimed)try{image?.close?.()}catch{}});
 continuousAssets.clear();
}
function warmContinuousAssets(row){
 if(row?.preparedSha256)return; // Prepared PNG is authoritative; never prefetch replacement artwork.
 const run=row.contestNumber?contestStore()?.read():readRun();if(!run?.rows?.length||run.gallery126||stopRequested)return;
 const position=run.rows.findIndex(person=>norm(person.url)===norm(row.url));
 clearContinuousAssets();
 const next=run.rows[position+1];if(position<0||!next)return;
 const urls=row.contestNumber
  ? [next.thumbUrl&&resizedNoteArtwork(next.thumbUrl,THUMBNAIL_WIDTH,true)]
  : [next.actorImageUrl&&speedAssetUrl(next.actorImageUrl,160),next.thumbUrl&&speedAssetUrl(next.thumbUrl,720)];
 for(const url of urls){
  if(!url||continuousAssets.has(url))continue;
  const entry={claimed:false,promise:null};
  entry.promise=Promise.resolve().then(()=>bitmapFromUrl(url)).catch(()=>null);
  continuousAssets.set(url,entry);
 }
}
async function continuousBitmap(url){
 const entry=continuousAssets.get(url);
 if(!entry)return bitmapFromUrl(url);
 continuousAssets.delete(url);entry.claimed=true;
 const image=await entry.promise;
 return image||bitmapFromUrl(url);
}
function completedContinuousCount(rows,records){
 const completed=new Set((Array.isArray(records)?records:[]).map(item=>norm(item.url)));
 let done=0;while(done<rows.length&&completed.has(norm(rows[done].url)))done++;
 if(rows.slice(done).some(row=>completed.has(norm(row.url))))throw new Error('途中記録の順序が一致しません。完成分は保持しています');
 return done;
}
function validateContinuousImageIds(view,records){
 const tracked=new Set((records||[]).map(item=>String(item.id||'')).filter(Boolean)),seen=new Set();
 for(const hit of imageNodes(view)){
  const id=String(hit.node.attrs?.id||'');if(!tracked.has(id))continue;
  if(seen.has(id))throw new Error('保存済み画像を一つに確認できません。完成分は保持しています');
  seen.add(id);
 }
}
async function continuousWaitForImage(view,beforeIds,timeout){
 return new Promise((resolve,reject)=>{
  let timer=null,observer=null,finished=false,deadline=Date.now()+Math.min(45000,Math.max(1000,Number(timeout)||45000));
  const cleanup=()=>{clearTimeout(timer);observer?.disconnect();document.removeEventListener?.('visibilitychange',visibility);page.removeEventListener?.('online',signal)};
  const finish=(error,hit)=>{if(finished)return;finished=true;cleanup();error?reject(error):resolve(hit)};
  function visibility(){
    if(!document.hidden)void page.__MUMEI_PROFILE_CARD_AWAKE__?.ensure();
    signal();
   }
  function signal(){if(!finished){clearTimeout(timer);timer=setTimeout(inspect,0)}}
  function inspect(){
   if(finished)return;
   try{
    const fresh=imageNodes(view).filter(hit=>{const id=String(hit.node.attrs?.id||'');return id&&!beforeIds.has(id)&&remoteImage(hit.node)});
    if(fresh.length===1){finish(null,fresh[0]);return}
    if(fresh.length>1){finish(new Error('複数の新しい画像を検出しました。完成分は保持しています'));return}
    if(stopRequested){finish(new Error('停止しました'));return}
    if(Date.now()>=deadline){finish(new Error('note画像アップロードの応答が45秒以内に確認できません。今回分の作成記録は保持。下書き保存→画面再読み込み→再開してください'));return}
    timer=setTimeout(inspect,Math.max(1,Math.min(document.hidden?1000:500,deadline-Date.now())));
   }catch(error){finish(error)}
  }
  try{if(view.dom&&typeof page.MutationObserver==='function'){observer=new page.MutationObserver(signal);observer.observe(view.dom,{childList:true,subtree:true,attributes:true})}}catch{observer=null}
  document.addEventListener?.('visibilitychange',visibility);page.addEventListener?.('online',signal);
  inspect();
 });
}



async function reconcileLegacyCoreOrphan(view){
 const run=readRun();
 if(!run?.coreImageRun||run?.pendingImage||!Array.isArray(run.rows)||!Array.isArray(run.imageBaselineRecords)||run.articleKey!==editorArticleKey())return 0;
 const completed=completedContinuousCount(run.rows,run.items),row=run.rows[completed];
 if(!row)return 0;
 const owned=resolveOwnedImageHits(view).sort((a,b)=>a.pos-b.pos),last=owned.at(-1);
 const from=last?last.pos+last.node.nodeSize:Number(run.imageAnchorPos||0);
 const baseline=new Set(run.imageBaselineRecords.map(item=>String(item.id||'')).filter(Boolean));
 const existing=new Set((run.items||[]).map(item=>String(item.id||'')).filter(Boolean));
 const pending=imageNodes(view).filter(hit=>{
  const id=String(hit.node.attrs?.id||''),raw=String(hit.node.attrs?.link||'').trim();
  if(!id||baseline.has(id)||existing.has(id)||!remoteImage(hit.node)||hit.pos<from||hit.pos>from+1200)return false;
  return !raw||norm(raw)===norm(row.url);
 });
 if(pending.length>1)throw new Error('前回の未記録画像が複数あります。誤貼付防止のため自動再送を止めました');
 if(!pending.length)return 0;
 const hit=pending[0],raw=String(hit.node.attrs?.link||'').trim();
 if(raw&&String(hit.node.textContent||'').trim()!==(row.preparedCaption??(row.creator+'さん')))throw new Error('未記録画像のキャプションが一致しません。自動再送を止めました');
 const linked=raw?hit:relinkCaption(view,hit,row);
 await appendCoreDivider(view,row,linked,{node:createCoreDivider(view)});
 await page.__MUMEI_PROFILE_CARD_RUN_STORE__?.flush?.();
 setStatus('前回の未記録画像を照合して復旧｜二重アップロードなしで続行');
 return 1;
}

async function reconcilePendingCoreImage(view){
 const run=readRun(),pending=run?.pendingImage;
 if(!pending||!run?.coreImageRun||run.articleKey!==editorArticleKey())return;
 const row=(run.rows||[]).find(entry=>norm(entry.url)===norm(pending.url));
 if(!row)throw new Error('中断した画像に対応するクリエイターを確認できません。二重送信は行いません');
 if((run.items||[]).some(item=>norm(item.url)===norm(row.url))){
  writeRun({...run,pendingImage:null,updatedAt:Date.now()});
  await page.__MUMEI_PROFILE_CARD_RUN_STORE__?.flush?.();return;
 }
 const before=new Set((pending.beforeIds||[]).map(String)),from=Number(pending.insertPos),near=Number.isFinite(from)?from:0;
 const orphans=imageNodes(view).filter(hit=>{
  const id=String(hit.node.attrs?.id||'');
  return id&&!before.has(id)&&remoteImage(hit.node)&&hit.pos>=Math.max(0,near-30)&&hit.pos<near+800;
 });
 if(orphans.length>1)throw new Error('アップロード中断後の画像を一意に確認できません。二重貼付防止のため本文を保持しました');
 if(orphans.length===1){
  const hit=orphans[0],rawLink=String(hit.node.attrs?.link??'').trim();
  if(rawLink&&norm(rawLink)!==norm(row.url))throw new Error('中断画像のリンクが異なります。自動で貼り直しません');
  if(!rawLink){
   // Native uploads arrive unlinked. norm('') is the editor URL, not an
   // article link. Recover only the single new image in the saved upload
   // window, for the exact next entry; do not assume an empty link proves it.
   const id=String(hit.node.attrs?.id||''),caption=String(hit.node.textContent||'').trim();
   const oldIds=new Set([...(run.items||[]),...(run.imageBaselineRecords||[])].map(item=>String(item.id||'')).filter(Boolean));
   const fresh=imageNodes(view).filter(candidate=>{
    const candidateId=String(candidate.node.attrs?.id||'');
    return candidateId&&!before.has(candidateId)&&!oldIds.has(candidateId)&&remoteImage(candidate.node);
   });
   if(!Array.isArray(pending.beforeIds)||!Number.isSafeInteger(from)||from<0||
      run.rows[completedContinuousCount(run.rows,run.items)]!==row||oldIds.has(id)||
      fresh.length!==1||fresh[0].node!==hit.node||fresh[0].pos!==hit.pos||
      caption&&caption!==(row.preparedCaption??(row.creator+'さん'))){
    throw new Error('リンク未設定の中断画像を確認できません。自動で貼り直しません');
   }
  }
  const fixed=relinkCaption(view,hit,row);
  await appendCoreDivider(view,row,fixed,{node:createCoreDivider(view)});
  await page.__MUMEI_PROFILE_CARD_RUN_STORE__?.flush?.();
  setStatus('中断した画像1件を再送せず復旧｜保存済みの続きから再開');
  return;
 }
 if(pending.sessionId===CARD_SESSION)throw new Error('画像アップロードが確定していません。下書き保存→編集画面を再読み込み→「再開」で続けてください');
 writeRun({...run,pendingImage:null,updatedAt:Date.now()});
 await page.__MUMEI_PROFILE_CARD_RUN_STORE__?.flush?.();
}

async function migrateContestImages(view,rows,initialRun){
 if(!initialRun.items?.length)return initialRun;
 const store=contestStore(),schema=view.state.schema,divider=coreDividerType(view);
 if(!divider)throw new Error('noteの標準区切り線を取得できません');
 const current=()=>{
  requireThumbnailEditor();
  const run=store.read();
  if(findView()!==view||!run||editorArticleKey()!==initialRun.articleKey||run.articleKey!==initialRun.articleKey||run.createdAt!==initialRun.createdAt)
   throw new Error('極薄の修正先または作成記録が変わりました');
  return run;
 };
 const checkpoint=async patch=>{store.write({...current(),...patch,saved:false,updatedAt:Date.now()});await store.flush()};
 const snapshot=()=>{
  current();const doc=view.state.doc,blocks=[];
  doc.forEach((node,pos)=>blocks.push({node,pos}));
  return {doc,blocks};
 };
 const idOf=node=>String(node?.attrs?.id||'');
 const stopped=()=>stopRequested||imagePauseRequested;
 const work=[...initialRun.items];
 const inFlight=work.findIndex(record=>record.index===initialRun.contestImageUpgrade?.index);
 if(inFlight>0)work.unshift(...work.splice(inFlight,1));
 for(const prior of work){
  if(stopped()){
   await saveNativeDraftOnce('極薄の修正を一時停止｜下書き保存中…');
   throw Object.assign(new Error('極薄の修正を一時停止しました。「再開」で続けられます'),{code:'PAUSED'});
  }
  const run=current(),record=run.items[prior.index-1],row=rows[prior.index-1],source=record?.upgradeSource||record;
  let upgrade=run.contestImageUpgrade;
  const fail=reason=>{throw new Error('No.'+prior.contestNumber+'｜'+reason)};
  if(!row||!record||!source?.src||record.index!==row.index||record.contestNumber!==row.contestNumber||record.url!==row.url||
    upgrade&&(upgrade.index!==record.index||upgrade.oldId!==source.id))fail('参加番号とこの下書きの作成記録が一致しません');
  const byReceipt=(blocks,receipt)=>{
   if(!receipt?.src)return -1;
   const images=blocks.map((b,i)=>b.node.type===schema.nodes.image?i:-1).filter(i=>i>=0);
   const ids=receipt.id?images.filter(i=>idOf(blocks[i].node)===receipt.id):[];
   if(ids.length>1)fail('同じ画像IDが本文に'+ids.length+'件あります。所有画像を特定できません');
   if(ids.length){
    if(!contestSameUpload(blocks[ids[0]].node.attrs.src,receipt.src))fail('保存された画像IDは別の画像に使用されています');
    return ids[0];
   }
   const assets=images.filter(i=>contestSameUpload(blocks[i].node.attrs.src,receipt.src));
   if(assets.length>1)fail('同じアップロード画像の候補が'+assets.length+'件あります。既存画像を保持しました');
   return assets[0]??-1;
  };
  const blank=node=>node?.type===schema.nodes.paragraph&&!node.content.size;
  const plain=node=>node?.type===schema.nodes.paragraph&&node.childCount===1&&node.firstChild?.isText&&!node.firstChild.marks?.length;
  const validLink=node=>{const url=contestImageArticle(node);return !url||norm(url)===norm(row.url)};
  const nextContent=(blocks,i)=>{while(i<blocks.length&&blank(blocks[i].node))i++;return i};
  const preceding=(blocks,i)=>{while(i>=0&&blank(blocks[i].node))i--;return i};
  const locate=()=>{
   const {doc,blocks}=snapshot();
   const freshReceipt=upgrade?.newId?{id:upgrade.newId,src:upgrade.newSrc}:null;
   let fresh=byReceipt(blocks,freshReceipt);
   if(!upgrade&&record.layoutVersion===2){
    const i=byReceipt(blocks,record);
    if(i>=0)return{doc,blocks,modern:i};
   }
   const old=byReceipt(blocks,source);
   if(old<0){
    if(fresh>=0)return{doc,blocks,modern:fresh};
    fail('記録に対応する画像が本文に見当たりません。追加位置を再確認します');
   }
   const original=blocks[old].node;
   if(!validLink(original))fail('記録した画像の記事リンクが別の記事に変更されています');
   if(original.textContent&&original.textContent!==contestDisplayName(row))fail('記録した画像のキャプションが編集されています');
   const left=preceding(blocks,old-1);
   let staged=-1;
   if(upgrade?.phase==='upload'&&left>=0){
    const node=blocks[left].node,id=idOf(node);
    if(node.type===schema.nodes.image&&id&&remoteImage(node)&&!node.textContent&&!contestImageArticle(node)&&!upgrade.beforeIds?.includes(id)){
     if(blocks.filter(b=>b.node.type===schema.nodes.image&&idOf(b.node)===id).length!==1)fail('修正版の画像IDが重複しています');
     if(fresh>=0&&fresh!==left)fail('修正版画像が送信位置から移動しています');
     staged=left;
    }
   }
   if(fresh>=0&&fresh!==staged)fail('修正版画像を作成位置に照合できません');
   const label=preceding(blocks,(staged>=0?staged:old)-1),number=preceding(blocks,label-1);
   const name=blocks[label]?.node,no=blocks[number]?.node;
   // A lone name or number can be a manually written paragraph. Only remove
   // the paired legacy labels alongside the positively identified old asset.
   const labels=plain(name)&&[record.creator,row.creator,contestDisplayName(row)].includes(name.textContent.trim())&&
    plain(no)&&no.textContent.normalize('NFKC').trim().replace(/\s+/g,'')==='No.'+row.contestNumber?[number,label]:[];
   if(idOf(original)!==source.id&&!contestImageArticle(original)&&!labels.length&&original.textContent!==contestDisplayName(row))
    fail('同じ画像はありますが、変更後の画像IDと記事リンク・見出しを照合できません。既存画像を保持しました');
   const blanks=blocks.slice(label+1,old).filter(block=>blank(block.node));
   const after=nextContent(blocks,old+1);
   return{doc,blocks,old,staged,labels,blanks,after,hasRule:blocks[after]?.node.type===divider,
    startIndex:labels[0]??old};
  };
  const finish=async(node,delta=0)=>{
   const live=current(),items=live.items.slice();
   items[row.index-1]={...record,id:idOf(node),src:String(node.attrs.src),layoutVersion:2,
    ...(record.layoutVersion===2?{}:{upgradeSource:{id:source.id,src:source.src}})};
   let pending=live.pending;
   if(pending&&record.layoutVersion!==2&&Number.isInteger(pending.blockCount)&&pending.blockCount>=(upgrade?.startIndex??0)+1)
    pending={...pending,blockCount:Math.max(0,pending.blockCount+delta)};
   await checkpoint({items,pending,contestImageUpgrade:null});
  };
  const normalizeModern=async state=>{
   const {blocks,modern}=state,hit=blocks[modern],image=hit.node;
   if(!idOf(image)||!validLink(image)||image.textContent!==contestDisplayName(row))fail('修正版画像のリンクまたはキャプションを確認できません');
   const after=nextContent(blocks,modern+1),hasRule=blocks[after]?.node.type===divider;
   if(after!==modern+1||!hasRule||image.attrs.link!==row.url){
    const linked=image.type.create({...image.attrs,link:row.url},image.content,image.marks);
    let tr=view.state.tr;
    if(hasRule&&after>modern+1){
     tr=tr.delete(hit.pos,hit.pos+image.nodeSize);
     tr=tr.insert(tr.mapping.map(blocks[after].pos),linked);
    }else tr=tr.replaceWith(hit.pos,hit.pos+image.nodeSize,hasRule?linked:[linked,divider.create()]);
    view.dispatch(tr);
    const {blocks:actual}=snapshot(),i=byReceipt(actual,{id:idOf(image),src:image.attrs.src});
    if(i<0||actual[i].node.textContent!==contestDisplayName(row)||actual[i+1]?.node.type!==divider)fail('修正版画像の直後に標準区切り線を確認できません');
    return actual[i].node;
   }
   return image;
  };
  let state=locate();
  if(state.modern!==undefined){
   const normalized=await normalizeModern(state);
   if(upgrade||record.id!==idOf(normalized)||record.src!==normalized.attrs.src||record.layoutVersion!==2||state.doc!==view.state.doc)
    await finish(normalized,upgrade?.delta??-2);
   continue;
  }
  if(run.contestCards?.pendingCard||run.contestCards?.appendCardDeleteSavePending)fail('先に②で途中の通知カードを確認してください');
  setStatus('極薄の修正 '+row.index+'/'+rows.length+'｜No.'+row.contestNumber+' '+contestDisplayName(row));
  if(!upgrade){
   upgrade={index:row.index,oldId:source.id,startIndex:state.startIndex,phase:'ready',originalBlanks:state.blanks.length};
   await checkpoint({contestImageUpgrade:upgrade});state=locate();
  }
  if(state.staged<0){
   if(upgrade.phase==='upload'&&upgrade.session===CARD_SESSION)fail('修正版のアップロードを待っています。下書き保存後に開き直して再開できます');
   const file=await makeContestFile(row);
   if(stopped())throw Object.assign(new Error('極薄の修正を一時停止しました'),{code:'PAUSED'});
   state=locate();
   if(state.staged<0){
    const base=upgrade.originalBlanks??0;
    if(state.blanks.length<=base){view.dispatch(view.state.tr.insert(state.blocks[state.old].pos,schema.nodes.paragraph.create()));state=locate()}
    const slot=state.blocks[state.old-1];
    if(!blank(slot?.node))fail('修正版画像の挿入段落を確認できません');
    const before=new Set(imageNodes(view).map(hit=>idOf(hit.node)).filter(Boolean));
    upgrade={...upgrade,phase:'upload',session:CARD_SESSION,beforeIds:[...before],newId:null,newSrc:null};
    await checkpoint({contestImageUpgrade:upgrade});state=locate();
    const work=state.blocks[state.old-1];
    if(!blank(work?.node))fail('画像送信前に挿入場所が変更されました');
    const doc=state.doc;let requested=false;
    try{
     const cursor=setSelectionForInsert(view,work.pos+1,true),transfer=new page.DataTransfer();transfer.items.add(file);current();
     if(stopped())throw Object.assign(new Error('極薄の修正を一時停止しました'),{code:'PAUSED'});
     requested=nativeImageCommand()(view,transfer.files,cursor-1,'image')===true;
     if(!requested)fail('修正版の画像送信を開始できません');
    }catch(cause){
     if(!requested&&view.state.doc.eq(doc)){upgrade={...upgrade,phase:'ready'};await checkpoint({contestImageUpgrade:upgrade})}
     throw cause;
    }
    const hit=await waitNewNoteImage(view,before,45000);state=locate();
    if(state.staged<0||idOf(state.blocks[state.staged].node)!==idOf(hit.node))fail('新しい画像を修正箇所に照合できません');
   }
  }
  const replacement=state.blocks[state.staged]?.node;
  if(!replacement)fail('修正版の画像が見当たりません');
  const delta=(state.hasRule?0:1)-state.labels.length;
  upgrade={...upgrade,newId:idOf(replacement),newSrc:String(replacement.attrs.src),delta};
  await checkpoint({contestImageUpgrade:upgrade});state=locate();
  const art=state.blocks[state.staged]?.node;
  if(!art)fail('確定前に修正版の画像が変更されました');
  const linked=art.type.create({...art.attrs,link:row.url},schema.text(contestDisplayName(row)),art.marks);
  // Delete only verified image receipts, the known pair of labels, and the
  // newly introduced staging blanks. Keep original blank paragraphs/grouping.
  const removal=[...state.labels.map(i=>state.blocks[i]),state.blocks[state.staged],state.blocks[state.old],...state.blanks.slice(upgrade.originalBlanks??0)];
  const insertAt=state.hasRule?state.blocks[state.after].pos:state.blocks[state.old].pos;
  let tr=view.state.tr;
  for(const block of removal.sort((a,b)=>b.pos-a.pos))tr=tr.delete(block.pos,block.pos+block.node.nodeSize);
  tr=tr.insert(tr.mapping.map(insertAt),state.hasRule?linked:[linked,divider.create()]);
  view.dispatch(tr);
  state=locate();
  if(state.modern===undefined)fail('差し替え後の画像を作成記録に確認できません');
  const result=await normalizeModern(state);await finish(result,delta);
 }
 return current();
}
function contestSameUpload(a,b){
 if(!a||!b)return false;
 if(String(a)===String(b))return true;
 const canonical=value=>{
  const url=new URL(String(value),'https://note.com');
  if(url.origin!=='https://assets.st-note.com'||!url.pathname||url.pathname==='/')return null;
  for(const field of ['width','height','w','h','fit','crop','rect','ar','quality','q','dpr','auto','fm','format'])url.searchParams.delete(field);
  url.searchParams.sort();url.hash='';return url.href;
 };
 try{const first=canonical(a);return first!==null&&first===canonical(b)}catch{return false}
}
function contestImageArticle(node){
 const values=[node?.attrs?.link,node?.attrs?.href,node?.attrs?.linkUrl,...(node?.marks||[]).filter(mark=>mark.type?.name==='link').map(mark=>mark.attrs)];
 const urls=new Set();
 for(const link of values){
  if(!link)continue;
  const raw=typeof link==='string'?link:link?.href||link?.url;
  if(!raw)return '#unknown-link';
  const value=norm(String(raw));
  try{
   const u=new URL(value);
   if(['https://note.com','https://www.note.com'].includes(u.origin)&&/^\/[a-z0-9_-]+\/n\/n[a-f0-9]{12}\/?$/i.test(u.pathname)){
    urls.add('https://note.com'+u.pathname.replace(/\/$/,''));continue;
   }
  }catch{}
  urls.add(value);
 }
 return urls.size>1?'#conflicting-link':Array.from(urls)[0]||'';
}

// The browser checkpoint can be newer than note's last saved draft. A matching
// article URL is not evidence of a generated image: readers often already have
// manual cards and illustrations linking to the same contestant.
async function reconcileContestDraft(view,rows,run){
 if(!run.items?.length)return run;
 const doc=view.state.doc,schema=view.state.schema,store=contestStore(),blocks=[],images=[];
 doc.forEach((node,pos)=>{
  const block={node,pos,index:blocks.length};blocks.push(block);
  if(node.type===schema.nodes.image)images.push(block);
 });
 const upgrade=run.contestImageUpgrade;
 const id=node=>String(node?.attrs?.id||'');
 const matches=(node,proof)=>proof&&((proof.id&&id(node)===String(proof.id))||(proof.src&&contestSameUpload(node.attrs.src,proof.src)));
 const visible=run.items.map((receipt,i)=>{
  const row=rows[i];
  if(!row||receipt.index!==i+1||receipt.contestNumber!==row.contestNumber||receipt.url!==row.url||!receipt.id||!receipt.src)
   throw new Error('参加順と保存済みの画像記録を照合できません');
  const staged=upgrade?.index===receipt.index?{id:upgrade.newId,src:upgrade.newSrc}:null;
  return images.find(({node})=>matches(node,receipt)||matches(node,receipt.upgradeSource)||matches(node,staged));
 });
 if(visible.every(Boolean))return run;
 if(blocks.some(({node})=>node.type.name==='imageUploading'))throw new Error('noteの画像アップロードが完了してから再開してください');
 const last=visible.findLastIndex(Boolean),pending=run.pending;
 const blank=node=>node?.type===schema.nodes.paragraph&&!node.content.size;
 const fail=number=>new Error('No.'+number+'の途中の画像が本文に残っています。次の画像を送る前に下書き保存後の「再開」で照合できます');
 if(upgrade&&!visible[upgrade.index-1]&&upgrade.phase==='upload'){
  const possible=images.filter(({node})=>!contestImageArticle(node)&&!node.textContent&&!upgrade.beforeIds?.includes(id(node)));
  if(possible.length||upgrade.session===CARD_SESSION)throw fail(rows[upgrade.index-1]?.contestNumber||upgrade.index);
 }
 let pendingStart=null;
 if(pending&&last<visible.length-1){
  const row=rows[run.items.length];
  if(!row||pending.index!==row.index||pending.url!==row.url)throw new Error('続きの参加者と保存記録が一致しません');
  const legacy=(pending.layoutVersion!==2)||pending.legacy?.length;
  const labelIndex=legacy?blocks.findLastIndex(({node},i)=>node.type===schema.nodes.paragraph&&node.textContent==='No.'+row.contestNumber&&
   blocks[i+1]?.node.type===schema.nodes.paragraph&&blocks[i+1].node.textContent===(pending.legacy?.[1]?.content?.map(t=>t.text||'').join('')||pending.creator)):-1;
  const candidates=pending.stage==='upload'?images.filter(({node})=>{
   if(pending.imageId)return pending.imageId===id(node);
   if(!Array.isArray(pending.beforeIds)||pending.beforeIds.includes(id(node)))return false;
   const link=contestImageArticle(node);
   return !link&&!node.textContent||link===row.url&&node.textContent===contestDisplayName(row);
  }):[];
  if(candidates.length>1)throw fail(row.contestNumber);
  const art=candidates[0];
  const shifted=pending.blockCount-visible.reduce((total,hit,i)=>total+(hit?0:run.items[i].layoutVersion===2?2:4),0);
  if(labelIndex>=0&&(art&&art.index>labelIndex||Math.abs(labelIndex-shifted)<=1)){
   const tail=blocks.slice(labelIndex+2);
   if(tail.every(({node})=>blank(node)||node===art?.node||node.type===coreDividerType(view)||pending.legacy?.some(json=>sameContestAnchor(node,json,schema))))
    pendingStart=labelIndex;
  }else if(art&&!legacy&&blocks.slice(art.index+1).every(({node})=>blank(node)||node.type===coreDividerType(view)))pendingStart=art.index;
  if(pendingStart==null&&(art||pending.sessionId===CARD_SESSION&&pending.stage==='upload'))throw fail(row.contestNumber);
 }
 // A surviving partial upload must retain its original order. Gaps before
 // it or a later owned row can use the *receipt's* already uploaded note asset.
 // A completely missing suffix goes through the normal image uploader anew.
 const keep=pendingStart==null?last+1:visible.length;
 const divider=coreDividerType(view);
 let tr=view.state.tr,following=pendingStart==null?blocks.length:pendingStart;
 const posAt=index=>blocks[index]?.pos??doc.content.size;
 for(let i=keep-1;i>=0;i--){
  const receipt=run.items[i],row=rows[i],hit=visible[i];
  if(hit){
   following=hit.index;
   // A surviving legacy row can still have separate No./name paragraphs.
   let name=following-1;
   while(name>=0&&blank(blocks[name].node))name--;
   if(name>0&&blocks[name].node.type===schema.nodes.paragraph&&blocks[name].node.textContent===receipt.creator&&
      blocks[name-1].node.type===schema.nodes.paragraph&&blocks[name-1].node.textContent==='No.'+row.contestNumber)following=name-1;
   continue;
  }
  if(!/^https:\/\/assets\.st-note\.com\//i.test(receipt.src)||!divider)throw new Error('No.'+row.contestNumber+'の保存済み画像の配信元を確認できません');
  if(blocks.some(({node})=>id(node)===receipt.id))throw new Error('No.'+row.contestNumber+'の画像IDが他の段落で使われています。本文を保持しました');
  const modern=receipt.layoutVersion===2;
  const image=schema.nodes.image.create({id:receipt.id,src:receipt.src,link:row.url},modern?schema.text(contestDisplayName(row)):null);
  const restored=[image,divider.create()];
  if(!modern)restored.unshift(...contestRowLabels({...row,creator:receipt.creator}).map(label=>schema.nodes.paragraph.create(null,schema.text(label))));
  tr=tr.insert(tr.mapping.map(posAt(following),-1),restored);
 }
 const nextPending=pending&&(pendingStart!=null||keep===visible.length)?{...pending}:null;
 if(nextPending&&tr.docChanged){
  // Rebase a positively identified staging row. Without one, offset only
  // when its old boundary still exists in this snapshot.
  const at=pendingStart??pending.blockCount;
  if(Number.isInteger(at)&&at>=0&&at<=blocks.length){
   const mapped=tr.doc.resolve(tr.mapping.map(posAt(at),1)).index(0);
   if(pendingStart!=null||sameContestAnchor(blocks[at-1]?.node,pending.previous,schema)){
    nextPending.blockCount=mapped;nextPending.previous=mapped?tr.doc.child(mapped-1).toJSON():null;
   }
  }
 }
 requireThumbnailEditor();
 if(findView()!==view||view.state.doc!==doc||editorArticleKey()!==run.articleKey||store.read()?.createdAt!==run.createdAt)throw new Error('画像の照合中に編集画面が変わりました');
 if(tr.docChanged)view.dispatch(tr);
 const repaired={...run,items:run.items.slice(0,keep),pending:nextPending,contestImageUpgrade:upgrade&&visible[upgrade.index-1]?upgrade:null,
  complete:false,saved:false,updatedAt:Date.now()};
 store.write(repaired);await store.flush();
 return store.read();
}

async function makeContestFile(row){
 const art=await continuousBitmap(resizedNoteArtwork(row.thumbUrl,THUMBNAIL_WIDTH,true))||
  (row.galleryMediaUrl?await bitmapFromUrl(row.galleryMediaUrl):null);
 if(!art)throw new Error('No.'+row.contestNumber+'の作品画像を読み込めません');
 try{
  const width=art.naturalWidth||art.width,height=art.naturalHeight||art.height;
  const canvas=document.createElement('canvas');
  canvas.width=THUMBNAIL_WIDTH;
  canvas.height=Math.max(1,Math.round(canvas.width*height/width));
  const ctx=canvas.getContext('2d');
  ctx.imageSmoothingEnabled=true;ctx.imageSmoothingQuality='high';
  ctx.drawImage(art,0,0,canvas.width,canvas.height);
  const png=await new Promise((resolve,reject)=>canvas.toBlob(blob=>blob?resolve(blob):reject(new Error('作品画像をPNGに変換できません')),'image/png'));
  if(!imagePauseRequested&&!stopRequested)warmContinuousAssets(row);
  return new page.File([png],'autumn-contest-'+String(row.contestNumber).padStart(3,'0')+'.png',{type:'image/png'});
 }finally{art.close?.()}
}
function contestDisplayName(row){
 const name=row.creator.trim();
 return /さん(?:[\p{Extended_Pictographic}\p{Emoji_Modifier}\u200d\ufe0f\s])*$/u.test(name)?name:name+'さん';
}
function contestRowLabels(row){return ['No.'+row.contestNumber,row.creator]}
function contestLabelsMatch(nodes,index,row,paragraph){
 return contestRowLabels(row).every((text,i)=>nodes[index+i]?.type===paragraph&&nodes[index+i].textContent===text);
}
function verifyContestPrefix(view,rows,run){
 const nodes=[],positions=new Map(),schema=view.state.schema;
 view.state.doc.forEach(node=>{
  if(node.type===schema.nodes.image){
   const id=String(node.attrs?.id||'');
   positions.set(id,positions.has(id)?-1:nodes.length);
  }
  nodes.push(node);
 });
 let previous=-1;
 for(const [index,record] of run.items.entries()){
  const row=rows[index],at=positions.get(record.id),image=nodes[at],modern=record.layoutVersion===2;
  const labelRow=row&&{...row,creator:record.creator};
  if(!row||record.index!==row.index||record.contestNumber!==row.contestNumber||record.url!==row.url||
     !Number.isInteger(at)||at<0||at<=previous||!image||norm(image.attrs.link)!==norm(row.url)||nodes[at+1]?.type!==coreDividerType(view)||
     (modern?image.textContent!==contestDisplayName(row):image.textContent!==''||at<2||!contestLabelsMatch(nodes,at-2,labelRow,schema.nodes.paragraph)))
   throw new Error('No.'+record.contestNumber+'の登録済み画像・キャプション・区切り線を照合できません。本文を保持しました');
  previous=at;
 }
 return run.items.length;
}
function sameContestAnchor(node,json,schema){
 if(!node||!json)return false;
 const previous=schema.nodeFromJSON(json);
 if(node.eq(previous))return true;
 if(node.type!==previous.type||!node.content.eq(previous.content)||!node.sameMarkup(previous.type.create(node.attrs,previous.content,previous.marks)))return false;
 // note assigns block IDs and fills image dimensions after the document transaction.
 // Treat this as equivalent only at the saved boundary, never as image ownership.
 return Object.keys(previous.attrs).every(key=>{
  if(key==='id'&&node.type.name!=='image'&&node.type.name!=='embed')return true;
  if(node.type.name==='image'&&['width','height'].includes(key)&&(!previous.attrs[key]||!node.attrs[key]))return true;
  return JSON.stringify(node.attrs[key])===JSON.stringify(previous.attrs[key]);
 });
}
async function appendContestRow(view,row,fileOrFactory,run){
 const store=contestStore(),schema=view.state.schema,paragraph=schema.nodes.paragraph,rule=coreDividerType(view);
 if(!rule||!paragraph)throw new Error('noteの段落または標準区切り線を取得できません');
 const current=()=>{
  requireThumbnailEditor();
  const live=store.read();
  if(!live||editorArticleKey()!==run.articleKey||live.articleKey!==run.articleKey||live.createdAt!==run.createdAt||
     live.items.length+1!==row.index||findView()!==view)throw new Error('貼り付け先またはコンテストの途中記録が変わりました');
  return live;
 };
 const checkpoint=async patch=>{store.write({...current(),...patch,updatedAt:Date.now()});await store.flush()};
 const blank=node=>node?.type===paragraph&&!node.content.size;
 const idOf=node=>String(node?.attrs?.id||'');
 const mismatch=()=>new Error('追加した画像の位置を特定できません。既存の記事カードと本文を保持しました');
 const readDoc=()=>{
  current();
  const doc=view.state.doc,nodes=[],positions=[];
  doc.forEach((node,pos)=>{nodes.push(node);positions.push(pos)});
  positions.push(doc.content.size);
  return {doc,nodes,positions};
 };
 // Read-only comparison with the last block of the pre-append draft. The
 // native editor can consume a trailing empty paragraph or assign it an ID.
 const boundary=(state,saved)=>{
  const {nodes}=state,n=saved.blockCount;
  if(!Number.isSafeInteger(n)||n<0)throw mismatch();
  if(n===0)return 0;
  if(sameContestAnchor(nodes[n-1],saved.previous,schema))return n;
  if(saved.previous?.type===paragraph.name&&!saved.previous.content?.length&&n-1<=nodes.length)return n-1;
  throw mismatch();
 };
 let pending=current().pending,state=readDoc();
 if(pending&&(pending.index!==row.index||pending.url!==row.url||pending.contestNumber!==row.contestNumber))throw mismatch();
 if(!pending||pending.layoutVersion!==2){
  let start=state.nodes.length,legacy=[];
  if(pending){
   const old=pending,oldRow={...row,creator:old.creator};
   start=boundary(state,old);
   // A terminal paragraph can be inserted between the saved boundary and
   // old No./name. Leave such paragraphs on the original side of the cut.
   while(blank(state.nodes[start]))start++;
   const tail=state.nodes.slice(start);
   if(tail.length){
    if(!contestLabelsMatch(tail,0,oldRow,paragraph))throw mismatch();
    const rest=tail.slice(2),nonblank=rest.filter(node=>!blank(node)),art=nonblank[0],id=idOf(art);
    const own=old.stage==='upload'&&art?.type===schema.nodes.image&&id&&remoteImage(art)&&!art.textContent&&(!art.attrs.link||norm(art.attrs.link)===norm(row.url))&&
     (Array.isArray(old.beforeIds)?!old.beforeIds.includes(id):old.imageId===id)&&(!old.imageId||old.imageId===id)&&
     imageNodes(view).filter(hit=>idOf(hit.node)===id).length===1;
    if(nonblank.length&&!(own&&(nonblank.length===1||nonblank.length===2&&nonblank[1].type===rule)))throw mismatch();
    if(!art&&old.stage==='upload'&&old.sessionId===CARD_SESSION)throw new Error('前回の画像送信の完了を待っています');
    // Preserve even the obsolete image until the corrected upload is ready.
    legacy=tail.map(node=>node.toJSON());
   }else if(old.stage==='upload'){
    if(old.sessionId===CARD_SESSION||!Array.isArray(old.beforeIds)||
       imageNodes(view).some(hit=>!old.beforeIds.includes(idOf(hit.node))))throw mismatch();
   }
  }
  pending={layoutVersion:2,index:row.index,contestNumber:row.contestNumber,creator:row.creator,url:row.url,stage:'ready',
   blockCount:start,previous:state.nodes[start-1]?.toJSON()||null,legacy};
  await checkpoint({pending});
 }
 const inspect=()=>{
  const state=readDoc(),start=boundary(state,pending);
  const tail=state.nodes.slice(start);
  // An empty terminal paragraph can disappear on reload, moving the new
  // pair one block to the left. A receipt ID and linked caption prove it.
  const first=tail.findIndex(node=>!blank(node)),at=first<0?0:first,image=tail[at];
  const finished=pending.imageId&&idOf(image)===pending.imageId&&image?.type===schema.nodes.image&&
   norm(image.attrs.link)===norm(row.url)&&image.textContent===contestDisplayName(row)&&tail[at+1]?.type===rule&&tail.slice(at+2).every(blank);
  if(finished)return {...state,start,finished:image};
  const legacy=pending.legacy||[];
  if(legacy.length&&!legacy.every((json,i)=>sameContestAnchor(tail[i],json,schema)))throw mismatch();
  const work=tail.slice(legacy.length),images=work.filter(n=>!blank(n));
  if(images.length>1)throw mismatch();
  const art=images[0],id=idOf(art);
  if(art&&(pending.stage!=='upload'||art.type!==schema.nodes.image||!remoteImage(art)||!id||pending.beforeIds?.includes(id)||
     pending.imageId&&pending.imageId!==id||art.textContent||art.attrs.link&&norm(art.attrs.link)!==norm(row.url)||
     imageNodes(view).filter(hit=>idOf(hit.node)===id).length!==1))throw mismatch();
  return {...state,start,work,art};
 };
 const finish=async image=>checkpoint({items:[...current().items,{layoutVersion:2,index:row.index,contestNumber:row.contestNumber,
  creator:row.creator,url:row.url,id:idOf(image),src:String(image.attrs.src)}],pending:null});
 let work=inspect();
 if(work.finished)return finish(work.finished);
 if(!work.art){
  if(pending.stage==='upload'&&pending.sessionId===CARD_SESSION)throw new Error('送信した画像の確定を待っています。下書き保存後に再開できます');
  // Do not recreate a missing result under a new ID if it was moved elsewhere.
  if(pending.stage==='upload'&&imageNodes(view).some(hit=>!pending.beforeIds?.includes(idOf(hit.node))))throw mismatch();
  const file=typeof fileOrFactory==='function'?await fileOrFactory():fileOrFactory;
  if(stopRequested||imagePauseRequested)throw Object.assign(new Error('一時停止しました'),{code:'PAUSED'});
  work=inspect();
  if(!work.work.length){
   view.dispatch(view.state.tr.insert(work.doc.content.size,paragraph.create()));
   work=inspect();
  }
  const before=new Set(imageNodes(view).map(hit=>idOf(hit.node)).filter(Boolean));
  pending={...pending,stage:'upload',sessionId:CARD_SESSION,beforeIds:[...before]};
  await checkpoint({pending});
  const ready=inspect();
  if(ready.art||!ready.work.length||!ready.work.every(blank))throw mismatch();
  const pos=ready.positions.at(-2);
  let requested=false;
  try{
   const selected=setSelectionForInsert(view,pos+1,true),dt=new page.DataTransfer();dt.items.add(file);
   if(stopRequested||imagePauseRequested)throw Object.assign(new Error('一時停止しました'),{code:'PAUSED'});
   requested=nativeImageCommand()(view,dt.files,selected-1,'image')===true;
   if(!requested)throw new Error('No.'+row.contestNumber+'の画像送信を開始できません');
  }catch(error){
   if(!requested&&view.state.doc.eq(ready.doc)){pending={...pending,stage:'ready'};await checkpoint({pending})}
   throw error;
  }
  const hit=await waitNewNoteImage(view,before,45000);
  work=inspect();
  if(!work.art||idOf(hit.node)!==idOf(work.art))throw mismatch();
 }
 pending={...pending,imageId:idOf(work.art)};
 await checkpoint({pending});
 work=inspect();
 if(!work.art)throw mismatch();
 const image=work.art,linked=image.type.create({...image.attrs,link:row.url},schema.text(contestDisplayName(row)),image.marks);
 view.dispatch(view.state.tr.replaceWith(work.positions[work.start],work.doc.content.size,[linked,rule.create()]));
 const done=inspect();
 if(!done.finished)throw mismatch();
 await finish(done.finished);
}

async function uploadOne(view,row,file,insertPos){
 requireThumbnailEditor();
 assertCreatorAllowed(row);
 const dividerNode=createCoreDivider(view);
 insertPos=insertPresentationAt(view,row,insertPos).nextPos;
 const before=new Set(imageNodes(view).map(h=>String(h.node.attrs?.id||'')).filter(Boolean));
 const runBeforeUpload=readRun();
 const exact=runBeforeUpload?.textInsertion||runBeforeUpload?.choice==='magazine-members';
 const anchor=prepareCoreImageAnchor(view,insertPos,exact),selected=anchor.selected,anchorDoc=view.state.doc;
 const run=readRun();if(!run||run.articleKey!==editorArticleKey())throw new Error('画像作成記録を確認できません');
 writeRun({...run,pendingImage:{sessionId:CARD_SESSION,url:row.url,insertPos,beforeIds:[...before],startedAt:Date.now()},updatedAt:Date.now()});
 await page.__MUMEI_PROFILE_CARD_RUN_STORE__?.flush?.();
 const clearUnsentUpload=async()=>{
  cleanupCoreImageAnchor(view,anchor);
  const current=readRun();
  if(current?.pendingImage?.sessionId===CARD_SESSION&&norm(current.pendingImage.url)===norm(row.url))writeRun({...current,pendingImage:null,updatedAt:Date.now()});
  await page.__MUMEI_PROFILE_CARD_RUN_STORE__?.flush?.();
 };
 try{
  if(stopRequested)throw new Error('手動停止');
  if(imagePauseRequested)throw Object.assign(new Error('一時停止しました'),{code:'PAUSED'});
  if(exact){
   if(!view.state.doc.eq(anchorDoc))throw new Error('画像を貼る前に本文が変わりました');
   if(view.state.selection.from!==selected||view.state.selection.to!==selected)view.dispatch(view.state.tr.setSelection(exactEditorTextSelection(view.state.doc,selected,'画像')));
   if(view.state.selection.from!==selected||view.state.selection.to!==selected)throw new Error('画像のカーソル位置を確認できません');
  }
 }catch(error){
  await clearUnsentUpload();
  throw error;
 }
 try{
  const dt=new page.DataTransfer();dt.items.add(file);
  if(nativeImageCommand()(view,dt.files,Math.max(0,selected-1),'image')!==true)throw new Error(row.index+'番 画像アップロードを開始できません');
  thumbnailTraffic.add('upload',file.size);thumbnailTraffic.add('uploads');
 }catch(error){
  if(view.state.doc.eq(anchorDoc))await clearUnsentUpload();
  else cleanupCoreImageAnchor(view,anchor);
  throw error;
 }
 const hit=await waitNewNoteImage(view,before,45000);
 const linked=relinkCaption(view,hit,row);
 const actual=imageNodes(view).find(h=>{
  const id=String(linked?.node?.attrs?.id||'');
  return (id&&String(h.node.attrs?.id||'')===id)||h.pos===linked.pos
 })||linked;
 return appendCoreDivider(view,row,actual,{node:dividerNode,work:anchor.work});
}
function recordImage(hit,row,extra={}){
 const run=readRun()||{version:VERSION,articleKey:editorArticleKey(),items:[],createdAt:Date.now()};
 const rec={id:String(hit?.node?.attrs?.id||''),src:String(hit?.node?.attrs?.src||''),url:norm(row.url),creator:String(row.creator||''),at:Date.now()};
 const items=Array.isArray(run.items)?run.items:[];
 const key=(x)=>String(x.id||'')+'|'+String(x.src||'')+'|'+norm(x.url);
 if(!items.some(x=>key(x)===key(rec)))items.push(rec);
 writeRun({...run,version:VERSION,articleKey:editorArticleKey(),items,pendingImage:run.pendingImage&&norm(run.pendingImage.url)===norm(row.url)?null:run.pendingImage,...extra,updatedAt:Date.now()})
}
function legacyOwnedMarker(node){
 return Object.values(node?.attrs||{}).some(v=>/mumei_profile_note_v1/i.test(String(v||'')))
}
function resolveOwnedImageHits(view){
 const run=readRun(),records=Array.isArray(run?.items)?run.items:[],all=imageNodes(view),owned=new Map();
 for(const rec of records){
  const byId=rec.id?all.find(h=>String(h.node.attrs?.id||'')===String(rec.id)):null;
  if(byId&&norm(byId.node.attrs?.link)===norm(rec.url)){owned.set(byId.pos,byId);continue}
  if(rec.src){
   const matches=all.filter(h=>String(h.node.attrs?.src||'')===String(rec.src)&&norm(h.node.attrs?.link)===norm(rec.url));
   if(matches.length===1)owned.set(matches[0].pos,matches[0])
  }
 }
 if(!run?.appendTagBatch)for(const h of all)if(legacyOwnedMarker(h.node))owned.set(h.pos,h);
 return[...owned.values()]
}
function deleteHits(view,hits){
 const uniq=[...new Map((hits||[]).map(h=>[h.pos,h])).values()].sort((a,b)=>b.pos-a.pos);
 if(!uniq.length)return 0;
 let tr=view.state.tr;
 for(const h of uniq){
  const node=view.state.doc.nodeAt(h.pos);
  if(!node||!node.eq(h.node))throw new Error('本文位置が変わったため削除を停止しました');
  tr=tr.delete(h.pos,h.pos+h.node.nodeSize)
 }
 view.dispatch(tr);ensureEndSelection(view);return uniq.length
}
function nativeDraftSaveButton(allowDisabled=false){
 const matches=[...document.querySelectorAll('button')].filter(button=>{
  if(!/^(一時保存|下書き保存)$/.test(String(button.textContent||'').trim())||!button.getClientRects?.().length)return false;
  if(button.closest?.('#'+PANEL+',[id^="mumei-"],.ProseMirror,a,[role="link"],[role="dialog"]'))return false;
  if(button.hasAttribute?.('formaction')||button.hasAttribute?.('href'))return false;
  return allowDisabled||!button.disabled&&button.getAttribute?.('aria-disabled')!=='true';
 });
 const headerMatches=matches.filter(button=>button.closest?.('header,[role="banner"]'));
 if(headerMatches.length)return headerMatches.length===1?headerMatches[0]:null;
 return matches.length===1?matches[0]:null;
}
function draftSaveNotices(){
 const notices=new Map();
 for(const node of document.querySelectorAll('[role="status"],[role="alert"],[aria-live]')){
  if(!node.getClientRects?.().length||node.closest?.('#'+PANEL+',[id^="mumei-"],.ProseMirror'))continue;
  const text=String(node.textContent||'').trim();
  if(/^(?:(?:下書き|記事|本文|変更内容|変更)(?:を|に|として)?)?(?:一時)?保存(?:しました|されました|済み|が完了しました)[。！!]?$/.test(text))notices.set(node,text);
 }
 return notices;
}
function draftLoadStats(view){
 const bytes=new TextEncoder().encode(JSON.stringify(view.state.doc.toJSON())).length;
 let images=0,cards=0,dividers=0,inlineImages=0;
 view.state.doc.descendants(node=>{
  if(node.type.name==='image'){images++;if(/^(data:|blob:)/i.test(String(node.attrs?.src||'')))inlineImages++}
  if(node.type.name==='embed'||node.attrs?.embeddedContentKey)cards++;
  if(/horizontal.?rule|divider/i.test(node.type.name))dividers++;
 });
 return {images,cards,dividers,inlineImages,documentBytes:bytes,at:Date.now()};
}
let nativeDraftInFlight=null;
async function saveOnlyCurrentDraft(){
 if(actionBlocked())return;
 busy=true;stopRequested=false;update();
 try{
  await page.__MUMEI_PROFILE_CARD_RUN_STORE__?.hydrate?.();
  const view=findView();if(!view||!editorArticleKey())throw Error('note編集画面を確認できません');
  const stats=draftLoadStats(view);
  if(stats.inlineImages)throw Error('アップロード未完了の画像 '+stats.inlineImages+'件があります。完了を確認してください');
  const result=await saveOnce('保存のみ実行｜画像 '+stats.images+'・カード '+stats.cards+'件');
  const confirmed=result===true||result?.confirmed===true;
  const after=readRun();
  if(confirmed&&after?.appendCardDeleteSavePending&&await finishAppendDeletion(view,after)){setStatus('カード削除・保存完了｜次のスキ履歴から追加できます');return}
  const paused=readRun()?.paused&&readRun()?.preparedArchive;
  const message=confirmed?'下書き保存済み｜画像 '+stats.images+'件・カード '+stats.cards+'件':'noteの保存完了は未確認です。本文は開いたままにしてください';
  setStatus(message+(paused?'｜貼付の続きは「再開」':''),!confirmed);
 }catch(error){setStatus('保存未確認：'+String(error?.message||error)+'｜本文は保持',true)}
 finally{busy=false;update()}
}

async function saveOnce(label='貼り付け完了｜下書き保存を1回だけ実行中…',timeoutOverride=null){
 const articleKey=editorArticleKey(),run=readRun(),view=findView(),doc=view?.state.doc;
 const stats=view?draftLoadStats(view):null;
 const checkpoint=async(state,error=null)=>{
  const current=readRun();
  if(!run||!current||editorArticleKey()!==articleKey||current.articleKey!==articleKey||current.createdAt!==run.createdAt||current.preparedArchive!==run.preparedArchive)return;
  writeRun({...current,draftSaveState:state,draftSaveError:error,draftLoadStats:stats,draftSaveRequestedAt:state==='pending'?Date.now():current.draftSaveRequestedAt,...(state==='confirmed'?{draftSavedAt:Date.now()}:{}),updatedAt:Date.now()});
  await page.__MUMEI_PROFILE_CARD_RUN_STORE__?.flush?.();
 };
 await checkpoint('pending');
 try{
  let result=await saveNativeDraftOnce(label,timeoutOverride??(run?.preparedArchive?8000:90000));
  if(doc&&(!findView()||!findView().state.doc.eq(doc)))result={requested:true,confirmed:false};
  if(result===true||result?.confirmed===true)await checkpoint('confirmed');
  else await checkpoint('pending','保存完了未確認');
  qualityCall('saved',[result]);
  return result;
 }catch(error){
  await checkpoint('pending',error?.message||String(error));
  qualityCall('saved',[null,error]);
  throw error;
 }
}
function draftTitle(){
 return document.querySelector('textarea[placeholder*="タイトル"],input[placeholder*="タイトル"]')?.value??null;
}
async function saveNativeDraftOnce(label,timeout=90000){
 requireThumbnailEditor();
 setStatus(label);
 const articleKey=editorArticleKey(),view=findView(),doc=view?.state.doc,title=draftTitle();
 if(!articleKey)throw new Error('下書きの保存先を確認できません。本文は保持しています');
 const freshNotice=attempt=>[...draftSaveNotices()].some(([node,text])=>attempt.notices.get(node)!==text);
 let attempt=nativeDraftInFlight;
 if(attempt){
  const same=attempt.articleKey===articleKey&&attempt.view===view&&attempt.doc===doc&&attempt.title===title;
  const acknowledged=attempt.confirmed||attempt.articleKey===articleKey&&freshNotice(attempt);
  if(same&&acknowledged&&!attempt.failure){nativeDraftInFlight=null;return true}
  if(same&&attempt.failure){nativeDraftInFlight=null;throw attempt.failure}
  if(!same&&attempt.pending&&!acknowledged)return {requested:false,confirmed:false};
  if(!same||!attempt.pending&&Date.now()>=attempt.retryAt)attempt=null;
 }
 if(!attempt){
  attempt={articleKey,view,doc,title,notices:draftSaveNotices(),pending:false,confirmed:false,failure:null,retryAt:Date.now()+timeout};
  nativeDraftInFlight=attempt;
  const observe=result=>{
   if(result===false||result?.result===false)attempt.failure=new Error('noteの下書き保存に失敗しました。本文は保持しています');
   else if(result===true||result?.result===true)attempt.confirmed=true;
  };
  try{
   const button=nativeDraftSaveButton(),prepared=Boolean(readRun()?.preparedArchive);
   if(prepared&&!button&&nativeDraftSaveButton(true)){
    nativeDraftInFlight=null;return {requested:false,confirmed:false};
   }
   if(button&&(prepared||typeof page.noteEditor?.registerNoteDraft!=='function')){
    const originalType=button.getAttribute('type');
    try{button.setAttribute('type','button');button.click()}
    finally{if(originalType==null)button.removeAttribute('type');else button.setAttribute('type',originalType)}
   }else if(typeof page.noteEditor?.registerNoteDraft==='function'){
    const result=page.noteEditor.registerNoteDraft('manual');
    if(result&&typeof result.then==='function'){
     attempt.pending=true;
     Promise.resolve(result).then(observe,error=>{attempt.failure=error||new Error('noteの下書き保存に失敗しました')})
      .finally(()=>{attempt.pending=false});
    }else observe(result);
   }else throw new Error('noteの下書き保存ボタンを一意に確認できません。本文は保持しています');
  }catch(error){nativeDraftInFlight=null;throw error}
 }
 // Keep a pending native request observable after returning control to the panel.
 const deadline=Date.now()+timeout;
 for(;;){
  if(editorArticleKey()!==articleKey)throw new Error('保存中に記事画面が変わりました。保存操作は再送しません');
  if(attempt.failure){nativeDraftInFlight=null;throw attempt.failure}
  if(attempt.confirmed||freshNotice(attempt)){
   nativeDraftInFlight=null;
   return findView()===view&&(view?.state.doc===doc||view?.state.doc.eq(doc))&&draftTitle()===title?true:{requested:true,confirmed:false};
  }
  const remaining=deadline-Date.now();if(remaining<=0)break;
  await sleep(Math.min(150,remaining));
 }
 return {requested:true,confirmed:false};
}
function resolveOwnedCardHits(view){
 const run=readRun(),cards=Array.isArray(run?.cardKeys)?run.cardKeys:[],baseline=new Set(run?.cardBaselineKeys||[]),hits=new Map();
 if(run?.appendTagBatch)return appendBatchCardHits(view,run,run.rows||[],false);
 for(const rec of cards){
  if(baseline.has(String(rec.key||'')))continue;
  const hit=embedNodes(view).find(h=>cardKey(h)===String(rec.key||'')&&genuineCard(h,rec.url));
  if(hit)hits.set(cardKey(hit),hit)
 }
 return[...hits.values()]
}
async function auditGeneratedDuplicates(){
 try{
 await page.__MUMEI_PROFILE_CARD_RUN_STORE__?.hydrate?.();
 const view=findView(),run=readRun();if(!view||!Array.isArray(run?.rows))throw new Error('現在の記事の一覧を確認できません。本文は保持しています');
 const rows=run.rows,urls=new Set(rows.map(row=>norm(row.url))),images=imageNodes(view).filter(hit=>hit.pos>=Math.max(0,Number(run.imageAnchorPos)||0)&&urls.has(norm(hit.node.attrs?.link))),imageCounts=new Map();
 for(const hit of images){const url=norm(hit.node.attrs?.link);imageCounts.set(url,(imageCounts.get(url)||0)+1)}
 const hasCardAnchor=run.cardAnchorPos!=null&&run.cardAnchorPos!==''&&Number.isFinite(Number(run.cardAnchorPos));
 const cards=hasCardAnchor?generatedCardHits(view,run,rows):[];
 const duplicateImages=rows.map(row=>({creator:row.creator,url:row.url,count:imageCounts.get(norm(row.url))||0})).filter(row=>row.count>1);
 const duplicateCards=hasCardAnchor?duplicateCardDetails(view,run,rows):[];
 const names=[...new Set([...duplicateImages,...duplicateCards].map(row=>row.creator))];
 setStatus('重複確認｜画像 '+images.length+'件｜カード '+cards.length+'件｜'+(names.length?'重複 '+names.slice(0,5).join('・'):'現在の貼り付け範囲に重複なし'),names.length>0);
 return{imageCount:images.length,cardCount:cards.length,duplicateImages,duplicateCards,duplicateCreators:names}
 }catch(error){setStatus('重複確認停止：'+(error?.message||String(error)),true);return{error:error?.message||String(error)}}
}
page.__MUMEI_PROFILE_CARD_AUDIT_DUPLICATES__=auditGeneratedDuplicates;
function trackedContentCount(view){
 if(!readRun())return{images:0,cards:0,headings:0,activities:0};
 return{images:resolveOwnedImageHits(view).length,cards:resolveOwnedCardHits(view).length,headings:resolveOwnedHeadingHits(view).length,activities:resolveOwnedActivityHits(view).length}
}
function recoverNotificationCardHits(view,run){
 if(run.appendTagBatch)return appendBatchCardHits(view,run,run.rows||[]);
 const baseline=new Set(run.cardBaselineKeys||[]);
 const urls=new Set((run.rows||[]).map(row=>norm(row.url)));
 const linked=new Set(imageNodes(view).map(hit=>norm(hit.node.attrs?.link)).filter(url=>urls.has(url)&&noteKey(url)));
 const wanted=new Set([...linked].map(noteKey));
 const tracked=new Map((run.cardKeys||[]).filter(rec=>noteKey(rec.url)&&rec.key).map(rec=>[String(rec.key),noteKey(rec.url)]));
 const anchor=run.cardAnchorPos,hasAnchor=anchor!=null&&anchor!==''&&Number.isFinite(Number(anchor))&&Number(anchor)>=0&&Number(anchor)<=view.state.doc.content.size;
 return embedNodes(view).filter(hit=>{
  if(baseline.has(cardKey(hit)))return false;
  const raw=String(hit.node.attrs?.src||'');
  let key='';try{const u=new URL(raw);if(u.origin!=='https://note.com')return false;key=noteKey(u.href)||u.pathname.match(/^\/embed\/notes\/(n[a-f0-9]{12})\/?$/i)?.[1]||''}catch{return false}
  const recorded=Boolean(key)&&tracked.get(cardKey(hit))===key;
  if(hasAnchor&&hit.pos<Number(anchor)&&!recorded)return false;
  return recorded||Boolean(key)&&wanted.has(key);
 });
}
function deleteVerifiedNotificationCardHits(view,hits){
 const before=view.state.doc,uniq=[...new Map(hits.map(hit=>[hit.pos,hit])).values()].sort((a,b)=>b.pos-a.pos);
 let tr=view.state.tr;
 for(const hit of uniq){
  const node=before.nodeAt(hit.pos);
  if(node?.type?.name!=='embed'||!node.eq(hit.node))throw new Error('通知カードの位置が変わったため削除を停止しました。保存記録は保持しています');
  tr=tr.delete(hit.pos,hit.pos+node.nodeSize);
 }
 const expected=tr.doc;
 if(!expected||typeof expected.eq!=='function')throw new Error('通知カード以外の本文を保持できるか確認できないため削除を停止しました');
 if(view.state.doc!==before&&!view.state.doc.eq(before))throw new Error('本文が変更されたため削除を停止しました。保存記録は保持しています');
 view.dispatch(tr);
 if(!view.state.doc.eq(expected))throw new Error('通知カードの削除結果を確認できません。保存記録を保持しました。下書きを確認してください');
 // The deletion transaction maps the selection itself. Appending a paragraph
 // merely to move the caret would change non-card content after verification.
 return uniq.length;
}
function notificationCardBaselinePositions(view,run){
 const all=embedNodes(view),keys=new Set([...(run.cardBaselineKeys||[]),...(run.cardBaselineNodes||[]).map(record=>String(record.key||'')).filter(Boolean)]),positions=new Set(all.filter(hit=>keys.has(cardKey(hit))).map(hit=>hit.pos));
 const stable=value=>JSON.stringify(value,(_,item)=>item&&typeof item==='object'&&!Array.isArray(item)?Object.fromEntries(Object.keys(item).sort().map(key=>[key,item[key]])):item);
 const signatures=new Map(all.filter(hit=>typeof hit.node.toJSON==='function').map(hit=>[hit.pos,stable(hit.node.toJSON())]));
 for(const record of run.cardBaselineNodes||[]){
  if(record.key&&all.some(hit=>cardKey(hit)===String(record.key)))continue;
  const signature=record.json?stable(record.json):null;
  const match=signature?all.find(hit=>!positions.has(hit.pos)&&signatures.get(hit.pos)===signature):null;
  if(match)positions.add(match.pos);
 }
 return positions;
}
// Ownership for the card-only batch is opaque note embed key + article URL,
 // never a URL or previous numeric position alone.
function magazineCardOnlyState(view,run,{forRemoval=false}={}){
 const all=embedNodes(view),baseline=notificationCardBaselinePositions(view,run),tops=new Set(),byKey=new Map(),hits=[];
 view.state.doc.forEach((node,pos)=>{if(node.type?.name==='embed')tops.add(pos)});
 for(const hit of all){
  const key=cardKey(hit);if(!byKey.has(key))byKey.set(key,[]);
  byKey.get(key).push(hit);
 }
 const pending=run.pendingCard,records=new Map(),rows=new Set((run.rows||[]).map(row=>norm(row.url)));
 if(run.magazineCardProof!==1)throw new Error('旧試用版の作成記録では今回分を証明できないため、再開も一括削除もしません。本文は変更していません。対象だけを下書きで手動確認してください');
 const fail=()=>{throw new Error('今回分のカードの識別子を確認できないため、本文は変更していません。該当カードを手動で確認してください')};
 for(const rec of [...(run.cardKeys||[]),...(pending?.receiptKey?[{key:pending.receiptKey,url:pending.url,proof:'native-v1',nodeId:pending.receiptNodeId}]:[])]){
  if(!['native-v1','view-only-v1'].includes(rec.proof)||!/^emb[a-z0-9]+$/i.test(String(rec.key||''))||!rows.has(norm(rec.url)))fail();
  if(records.has(rec.key)&&norm(records.get(rec.key).url)!==norm(rec.url))fail();
  records.set(rec.key,rec);
 }
 let missing=0;
 for(const [key,rec] of records){
  const candidates=byKey.get(key)||[];
  if(!candidates.length){
   // A different key for the same URL may be a newly/manual card. Do not
   // substitute it, and never delete either ambiguous content or this batch.
   if(all.some(hit=>genuineCard(hit,rec.url)))fail();
   missing++;continue;
  }
  const hit=candidates[0];
  if(candidates.length!==1||!tops.has(hit.pos)||baseline.has(hit.pos)||!genuineCard(hit,rec.url)||rec.nodeId&&String(hit.node.attrs?.id||'')!==rec.nodeId)fail();
  if(forRemoval&&rec.proof!=='native-v1')throw new Error('一部カードの作成元を証明できません。既存カードを守るため一括削除は行いません。該当カードを手動で確認してください');
  hits.push(hit);
 }
 return{hits:hits.sort((a,b)=>a.pos-b.pos),missing};
}
function magazineCardLoading(node,url=''){
 const type=String(node?.type?.name||'').replace(/[-_]/g,'').toLowerCase();
 const known=/^(?:embed(?:loading|placeholder|pending)?|url(?:card|embed)(?:loading|placeholder|pending)|(?:loading|pending)(?:embed|urlcard))$/.test(type);
 if(!known)return false;
 const html=String(node?.attrs?.htmlForEmbed||'').trim();
 if(type==='embed'&&html)return false;
 const src=String(node?.attrs?.url||node?.attrs?.src||'').trim();
 return !url||!src||norm(src)===norm(url);
}
function magazineCardVisibleAttempt(view,url){
 const results={card:false,raw:[],loading:false};
 view.state.doc.descendants((node,pos)=>{
  if(node?.type?.name==='embed'&&genuineCard({node,pos},url))results.card=true;
  if(node?.type?.name==='paragraph'&&String(node.textContent||'').trim()&&norm(node.textContent.trim())===norm(url))results.raw.push({node,pos});
  if(magazineCardLoading(node))results.loading=true;
 });
 return results;
}
async function recoverEmptyMagazineCardAttempt(view,run,completed,cardStore=nativeCardStore){
 const pending=run.pendingCard;
 if(!pending||pending.receiptKey||run.articleKey!==editorArticleKey())throw new Error('中断したカードの下書きを確認できません');
 const visible=magazineCardVisibleAttempt(view,pending.url);
 if(run.contestEdition&&visible.card){const old=new Set(run.cardBaselineKeys||[]);visible.card=embedNodes(view).some(hit=>!old.has(cardKey(hit))&&genuineCard(hit,pending.url))}
 if(visible.card)throw new Error('同じ記事のカードがあり作成元を確認できません。手動カードを守るため、再取り込み・再送しません');
 if((pending.sessionId===CARD_SESSION&&!(run.preparedArchive&&pending.timedOutAt))||!Number.isFinite(pending.startedAt)||Date.now()-pending.startedAt<45000)
  throw new Error('前のカード変換を待っています。下書き保存後、同じ編集画面を開き直して「再開」を押してください');
 if(visible.loading)throw new Error('読み込み中の点々の枠が残っています。今回の挿入位置の点々の枠だけ確認して手動で外し、下書き保存後に「再開」を押してください');
 if(visible.raw.length){
  // Older versions did not record the entire baseline. Never guess that an
  // exact URL line is ours: the user must tap its text before pressing 再開.
  const [hit]=visible.raw,selection=view.state.selection,inside=Boolean(selection)&&selection.from===selection.to&&selection.from>hit.pos&&selection.from<hit.pos+hit.node.nodeSize;
  let root=false;view.state.doc.forEach((node,pos)=>{if(node===hit.node&&pos===hit.pos)root=true});
  if(visible.raw.length!==1||!root||hit.pos!==pending.pos||!inside&&!run.preparedArchive)
   throw new Error('前回残ったURL行を確認してください。そのURLの文字内をタップして「再開」。同じURLが複数ある場合、本文は変更しません');
  magazineResumeWork={...hit,view,doc:view.state.doc,runId:run.createdAt,pending,url:pending.url};
  setStatus('残ったURL行を使い、重複させずにカードへ変換します');
  return true;
 }
 cardStore.write({...run,pendingCard:null,cardAnchorPos:completed?run.cardAnchorPos:null,updatedAt:Date.now()});
 await cardStore.flush();
 setStatus('前のカードが未作成と確認できました。重複させずに続けます');
}
function selectMagazineRetryUrl(view,saved,url){
 const doc=view.state.doc,start=doc.nodeAt(saved.pos);
 if(doc!==saved.doc||start!==saved.node||norm(start.textContent.trim())!==norm(url))throw new Error('残ったURL行の位置が変わりました。本文は変更していません');
 view.focus();
 if(view.state.doc.nodeAt(saved.pos)!==start)throw new Error('残ったURL行の位置が変わりました。本文は変更していません');
 const cursor=saved.pos+start.nodeSize-1;
 if(view.state.selection.from!==cursor||view.state.selection.to!==cursor)
  view.dispatch(view.state.tr.setSelection(exactEditorTextSelection(view.state.doc,cursor,'残ったカード用URL')));
 if(view.state.doc.nodeAt(saved.pos)!==start||view.state.selection.from!==cursor||view.state.selection.to!==cursor)
  throw new Error('残ったURL行のカーソル位置を確認できません');
 return{node:start,pos:saved.pos};
}
function magazineNativeTarget(hit,url){
 if(hit.node?.type?.name!=='embed'||!/^emb[a-z0-9]+$/i.test(cardKey(hit)))return false;
 const src=cardUrl(hit);if(src===norm(url))return true;
 try{const target=new URL(src);return target.origin==='https://note.com'&&target.pathname.match(/^[/]embed[/]notes[/](n[a-f0-9]{12})[/]?$/i)?.[1]===noteKey(url)}catch{return false}
}
function observeMagazineNativeDispatch(view,run,row,work,tr,beforeKeys,cardStore=nativeCardStore){
 // Observe after native dispatch. No document change, no wait dependency.
 // Accept a stable opaque key from this transaction even if note fills the
 // rendered iframe later; waitNewCard still requires the final genuine card.
 const current=cardStore.read(),pending=current?.pendingCard;
 if(!(current?.appendTagBatch||current?.magazineCardsOnly&&current.magazineCardProof===1)||current.createdAt!==run.createdAt||current.articleKey!==run.articleKey||
    editorArticleKey()!==run.articleKey||pending?.sessionId!==CARD_SESSION||norm(pending.url)!==norm(row.url)||pending.pos!==work.pos||pending.receiptKey)return;
 const previous=new Set(beforeKeys);
 tr.before?.descendants?.(node=>{const key=cardKey({node});if(key)previous.add(key)});
 if(!tr.before)return;
 const emitted=[];
 tr.doc?.forEach?.((node,pos)=>{
  const hit={node,pos};
  if(!previous.has(cardKey(hit))&&magazineNativeTarget(hit,row.url)&&pos>=Math.max(0,work.pos-4)&&pos<=work.pos+work.node.nodeSize+4)emitted.push(hit);
 });
 if(emitted.length!==1)return;
 const key=cardKey(emitted[0]),live=embedNodes(view).filter(hit=>cardKey(hit)===key);
 if(live.length!==1||!magazineNativeTarget(live[0],row.url))return;
 cardStore.write({...current,pendingCard:{...pending,receiptKey:key,receiptNodeId:String(live[0].node.attrs?.id||'')},updatedAt:Date.now()});
}
// A deletion receipt is independent of a note save acknowledgement.
function appendDeletionResidue(view,run){
 const records=[...(run.cardKeys||[]),...(run.pendingCard?.receiptKey?[{key:run.pendingCard.receiptKey,url:run.pendingCard.url}]:[])];
 const keys=new Set(records.map(record=>String(record.key||'')).filter(Boolean));
 const urls=new Set(records.map(record=>norm(record.url)).filter(Boolean));
 const baseline=notificationCardBaselinePositions(view,run);
 const residual=embedNodes(view).filter(hit=>{
  if(baseline.has(hit.pos))return false;
  if(keys.has(cardKey(hit)))return true;
  return [...urls].some(url=>genuineCard(hit,url));
 });
 const pending=run.pendingCard;
 let raw=false,loading=false;
 if(pending?.url){
  raw=exactUrlParagraphs(view,pending.url).length>0;
  view.state.doc.descendants(node=>{if(magazineCardLoading(node,pending.url))loading=true});
 }
 return {count:residual.length,raw,loading};
}
function appendDeletionClearPatch(run,verification){
 return {...run,cardKeys:[],pendingCard:null,cardAnchorPos:null,cardsCompletedAt:null,stage:'images_ready',awaitingInsertion:false,appendCardDeleteSavePending:false,paused:false,pauseStage:null,preparedSavedCards:0,preparedSaveBarrier:null,draftSaveState:'confirmed',cardDeletionSaveVerification:verification,updatedAt:Date.now()};
}
async function finishAppendDeletion(view,run,{manual=false}={}){
 if(!run?.appendTagBatch||!run.appendCardDeleteSavePending||run.contestEdition)return false;
 const current=readRun();
 if(!current||current.articleKey!==editorArticleKey()||current.createdAt!==run.createdAt||!current.appendCardDeleteSavePending||findView()!==view)
  throw Error('削除記録と編集画面が変わりました。本文は保持しました');
 const residue=appendDeletionResidue(view,current);
 if(residue.count||residue.raw||residue.loading)throw Error('前回のカードまたは変換途中のURLが残っています。今回のカードだけ一括削除で確認してください');
 if(manual){
  if(nativeDraftInFlight?.articleKey===current.articleKey&&nativeDraftInFlight.pending)throw Error('noteの保存処理が実行中です。完了後に続けてください');
  if(!page.confirm('今回の通知カードは本文に残っていません。\nnoteの「一時保存」または公開で、カード削除後の保存が成功したことを確認しましたか？\n確認済みならOKで続きへ。未確認ならキャンセルして一時保存してください。'))throw Error('削除は完了済みです。noteの一時保存を確認してから続けてください');
  if(nativeDraftInFlight?.articleKey===current.articleKey)nativeDraftInFlight=null;
 }
 writeRun(appendDeletionClearPatch(current,manual?'user-confirmed':'native-confirmed'));
 await page.__MUMEI_PROFILE_CARD_RUN_STORE__?.flush?.();
 return true;
}
async function deleteMagazineBatchCards(view,run,{confirm=true,save=true}={},cardStore=nativeCardStore){
 if(run.pendingCard&&!run.pendingCard.receiptKey)throw new Error('中断したカードの識別子を確認できません。下書きで該当カードを手動で確認してください。本文は変更していません');
 const append=Boolean(run.appendTagBatch);
 const state=append?{hits:appendBatchCardHits(view,run,run.rows||[])}:magazineCardOnlyState(view,run,{forRemoval:true});
 const hits=state.hits;
 const missing=append?Math.max(0,new Set([...(run.cardKeys||[]).map(record=>record.key),run.pendingCard?.receiptKey].filter(Boolean)).size-hits.length):state.missing;
 const saveFlag=append?'appendCardDeleteSavePending':'clearSavePending';
 if(append&&!run.contestEdition&&run[saveFlag]&&!hits.length&&save){
  const residue=appendDeletionResidue(view,run);
  if(!residue.count&&!residue.raw&&!residue.loading){
   const saved=await saveOnce('カード削除済み｜保存確認のみ',12000).catch(()=>null);
   if(saved===true||saved?.confirmed===true){await finishAppendDeletion(view,readRun());return {removedCards:0,missing,saveRecovered:true}}
   return {removedCards:0,missing,savePending:true,deletionComplete:true};
  }
  throw Error('前回のカードの識別情報または途中URLが残っています。本文を保持しました');
 }
 if(!hits.length&&!missing&&!run[saveFlag])return{removedCards:0,missing:0};
 if(append&&run.pendingCard&&!hits.some(hit=>cardKey(hit)===run.pendingCard.receiptKey)&&!run[saveFlag])throw new Error('通知カードの変換完了を確認してからもう一度押してください');
 if(confirm&&hits.length&&!page.confirm('今回貼ったURLカード '+hits.length+'件だけ削除します。元のカード・本文・画像は残します。実行しますか？'))return null;
 const removedCards=hits.length?deleteVerifiedNotificationCardHits(view,hits):0;
 if(save){
  cardStore.write({...run,[saveFlag]:true,updatedAt:Date.now()});
  await cardStore.flush();
  let saved;try{saved=await (run.contestEdition?saveNativeDraftOnce:saveOnce)('今回のURLカードだけ一括削除｜下書き保存を確認中…',run.contestEdition?90000:12000)}catch(error){
   return{removedCards,missing,savePending:true,deletionComplete:append&&!run.contestEdition};
  }
  if(saved!==true&&saved?.confirmed!==true)return{removedCards,missing,savePending:true,deletionComplete:append&&!run.contestEdition};
  if(append&&!run.contestEdition){await finishAppendDeletion(view,readRun());return {removedCards,missing}}
 }
 cardStore.write({...cardStore.read()||run,cardKeys:[],pendingCard:null,cardAnchorPos:null,cardsCompletedAt:null,stage:append?'images_ready':'prepared',awaitingInsertion:!append,[saveFlag]:false,paused:false,pauseStage:null,updatedAt:Date.now()});
 await cardStore.flush();
 return{removedCards,missing};
}
async function deleteNotificationCards({confirm=true,save=true}={}){
 await page.__MUMEI_PROFILE_CARD_RUN_STORE__?.hydrate?.();
 const view=findView();if(!view)throw new Error('note本文編集欄を取得できません');
 await contestStore()?.hydrate();
 if(contestModeActive())return withContestCardStore(view,store=>{
  const cards=store.read();
  return cards?deleteMagazineBatchCards(view,cards,{confirm,save},store):0;
 });
 const run=readRun();if(!run)throw new Error('この下書きのカード記録を確認できません。本文は保持しています');
 if(run.pendingTagAppend)return 0;
 if(run.articleKey&&run.articleKey!==editorArticleKey())throw new Error('保存記録が別の記事のため削除を停止しました');
 if(run.magazineCardsOnly||run.appendTagBatch){
  if(run.articleKey!==editorArticleKey())throw new Error('この記事の保存記録を確認できません');
  return deleteMagazineBatchCards(view,run,{confirm,save});
 }
 const tracked=resolveOwnedCardHits(view),anchor=run.cardAnchorPos;
 const hasAnchor=anchor!=null&&anchor!==''&&Number.isFinite(Number(anchor))&&Number(anchor)>=0&&Number(anchor)<=view.state.doc.content.size;
 const scoped=hasAnchor?run:tracked.length?{...run,cardAnchorPos:Math.min(...tracked.map(hit=>hit.pos))}:null;
 const generated=scoped?generatedCardHits(view,scoped).filter(hit=>!hasAnchor||hit.pos>=Number(anchor)):[];
 const baseline=notificationCardBaselinePositions(view,run);
 const hits=[...new Map([...tracked,...generated,...recoverNotificationCardHits(view,run)].filter(hit=>!baseline.has(hit.pos)).map(hit=>[hit.pos,hit])).values()];
 if(!hits.length)return 0;
 if(confirm&&!page.confirm('今回作った正規通知カード '+hits.length+'件だけ削除します。紹介画像は残します。実行しますか？'))return null;
 const removed=deleteVerifiedNotificationCardHits(view,hits);
 const pending=run.pendingCard&&run.pendingCard.sessionId===CARD_SESSION&&!hits.some(hit=>genuineCard(hit,run.pendingCard.url))?run.pendingCard:null;
 writeRun({...run,cardKeys:[],pendingCard:pending,stage:'images_ready',updatedAt:Date.now()});
 await page.__MUMEI_PROFILE_CARD_RUN_STORE__?.flush?.();
 if(save&&removed)await saveOnce('正規通知カード '+removed+'件を一括削除｜下書き保存中…');
 return removed
}
function resolveOwnedDividerHits(view,images){
 const tracked=readRun();
 if(tracked?.coreImageRun&&tracked.coreDividerFormat===1)return coreOwnedDividerNodes(view,tracked,images);
 const run=readRun(),marked=new Set((Array.isArray(run?.dividerUrls)?run.dividerUrls:[]).map(norm)),out=[];
 for(const image of images){
  if(!marked.has(norm(image.node.attrs?.link)))continue;
  const pos=image.pos+image.node.nodeSize,node=view.state.doc.nodeAt(pos);
  if(!node)continue;
  let native=['horizontal_rule','horizontalRule','horizontal-rule','divider','separator','hr'].includes(node.type?.name);
  if(!native){try{const dom=node.type?.spec?.toDOM?.(node);native=Array.isArray(dom)&&dom[0]==='hr'}catch{}}
  if(native)out.push({node,pos})
 }
 return out
}
function generatedContentBaselinePositions(view,run){
 const records=Array.isArray(run.contentBaselineNodes)?run.contentBaselineNodes:[],positions=new Set(),nodes=[];
 if(!records.length)return positions;
 if(typeof view.state.doc.forEach==='function')view.state.doc.forEach((node,pos)=>nodes.push({node,pos}));
 else view.state.doc.descendants((node,pos)=>{nodes.push({node,pos});return false});
 const stable=value=>JSON.stringify(value,(_,item)=>item&&typeof item==='object'&&!Array.isArray(item)?Object.fromEntries(Object.keys(item).sort().map(key=>[key,item[key]])):item);
 const signatures=nodes.map(hit=>({pos:hit.pos,json:typeof hit.node.toJSON==='function'?stable(hit.node.toJSON()):null})),anchor=Number(run.imageAnchorPos);
 const entries=records.map(record=>({json:stable(record.json||record),pos:record.json&&Number.isFinite(Number(record.pos))?Number(record.pos):null}));
 const matchBaseline=(record,reverse)=>{
  const matches=signatures.filter(hit=>!positions.has(hit.pos)&&hit.json===record.json);
  if(record.pos==null&&matches.length>1){for(const hit of matches)positions.add(hit.pos);return}
  const match=reverse?matches.at(-1):matches[0];if(match)positions.add(match.pos);
 };
 for(const record of entries.filter(record=>record.pos!=null&&record.pos<anchor))matchBaseline(record,false);
 for(const record of entries.filter(record=>record.pos==null||record.pos>=anchor).reverse())matchBaseline(record,true);
 return positions;
}
function deleteVerifiedGeneratedHits(view,hits){
 const before=view.state.doc,roots=new Map();
 // Never delete a nested caption or a stale position: only complete top-level
 // nodes positively identified in this immutable editor snapshot are eligible.
 before.forEach((node,pos)=>roots.set(pos,node));
 const unique=[...new Map((hits||[]).map(hit=>[hit.pos,hit])).values()].sort((a,b)=>b.pos-a.pos);
 if(!unique.length)return 0;
 const verified=[];
 for(const hit of unique){
  const pos=Number(hit.pos),node=roots.get(pos);
  if(!Number.isInteger(pos)||pos<0||!node||!node.eq(hit.node)||pos+node.nodeSize>before.content.size)
   throw new Error('削除対象の段落位置を確認できません。本文は変更せず、記録を保持しました。手動削除済みの場合は「記録だけ初期化」を選んでください');
  verified.push({pos,node});
 }
 const removedPositions=new Set(verified.map(hit=>hit.pos)),kept=[];
 before.forEach((node,pos)=>{if(!removedPositions.has(pos))kept.push(node)});
 let tr=view.state.tr;
 try{
  const replacement=kept.length?before.type.createChecked(before.attrs,kept,before.marks):before.type.createAndFill(before.attrs);
  if(!replacement)throw new Error('空の本文を作成できません');
  tr=tr.replaceWith(0,before.content.size,replacement.content);
  if(!tr.doc.eq(replacement))throw new Error('残す本文が一致しません');
 }catch(error){
  throw new Error('一括削除の本文検証に失敗：'+String(error?.message||error).slice(0,140));
 }
 const expected=tr.doc;
 if(view.state.doc!==before&&!view.state.doc.eq(before))throw new Error('削除前に本文が変更されました。本文を保持しました');
 view.dispatch(tr);
 // note may give an automatically created empty paragraph a fresh ID.
 if(!sameEditorBlocks(expected,view.state.doc))throw new Error('削除結果の一致を確認できません。記録は保持しました。下書きを確認してください');
 return unique.length;
}
function preparedAfterDeletion(run,view){
 if(!Array.isArray(run?.rows)||!run.rows.length)return null;
 const existing=new Set(imageNodes(view).map(hit=>norm(hit.node.attrs?.link)));
 const rows=run.rows.filter(row=>!existing.has(norm(row.url))).map((row,index)=>({...row,index:index+1}));
 if(!rows.length||run.gallery126&&rows.length!==run.rows.length||run.likesHistoryFix230&&(!rows.at(-1)?.finalMarker||rows.length===1))return null;
 return {
  ...run,rows,items:[],cardKeys:[],sectionHeadings:[],activityTexts:[],dividerUrls:[],
  imageAnchorPos:null,cardAnchorPos:null,imageBaselineRecords:[],cardBaselineKeys:[],cardBaselineNodes:[],contentBaselineNodes:null,
  pendingImage:null,pendingCard:null,pendingCoreDivider:null,coreDividerRecords:[],coreExternalDividerRecords:[],
  presentationTexts:{},presentationPositions:{},presentationLayouts:{},galleryProfileTexts:{},
  qualityHold:null,appendCardDeleteSavePending:false,stage:'prepared',awaitingInsertion:true,refreshTagScan:Boolean(run.coreImageRun&&run.sourceSelection?.mixed&&!run.sourceSelection.mixed.byTag),clearSavePending:false,paused:false,pauseStage:null,
  ...(run.preparedArchive?{preparedSaveBarrier:null,preparedSavedImages:0,preparedSavedCards:0}:{}),
  draftSaveState:null,draftSavedAt:null,draftSaveError:null,imagesCompletedAt:null,summaryRebuiltAt:null
 };
}
page.__MUMEI_PROFILE_CARD_PREPARED_AFTER_DELETION__=preparedAfterDeletion;
function preparedDeletionReceipts(view,run){
 if(!run.preparedArchive||!Array.isArray(run.imageBaselineRecords))return run;
 const baseline=run.imageBaselineRecords,all=imageNodes(view),rows=new Map((run.rows||[]).map(row=>[norm(row.url),row]));
 const identity=(rec,node)=>Boolean(rec.id&&String(node.attrs?.id||'')===String(rec.id)||rec.src&&node.attrs?.src===rec.src);
 const original=node=>baseline.some(rec=>identity(rec,node)||rec.link&&norm(rec.link)===norm(node.attrs?.link));
 const items=(run.items||[]).map(rec=>{
  const row=rows.get(norm(rec.url));if(!row)return rec;
  const matches=all.filter(hit=>norm(hit.node.attrs?.link)===norm(rec.url));
  if(matches.length!==1)return rec;
  const node=matches[0].node;
  if(original(node))return rec;
  const caption=value=>String(value||'').normalize('NFC').trim();
  if(!identity(rec,node)&&!(remoteImage(node)&&/^https:\/\/assets\.st-note\.com\//i.test(node.attrs?.src||'')&&caption(node.textContent)===caption(row.preparedCaption)))return rec;
  return {...rec,id:String(node.attrs?.id||''),src:String(node.attrs?.src||'')};
 });
 const remap=records=>(records||[]).map(record=>{
  const rec=items.find(item=>norm(item.url)===norm(record.image?.url));
  return rec?{...record,image:{...record.image,id:rec.id,src:rec.src}}:record;
 });
 return {...run,items,coreDividerRecords:remap(run.coreDividerRecords),coreExternalDividerRecords:remap(run.coreExternalDividerRecords)};
}
function preparedDeletionFormulaMatch(actual,expected){
 const a=String(actual||'').trim(),e=String(expected||'').trim();
 if(a===e)return true;
 if(!e.startsWith('$$')||!e.endsWith('$$'))return false;
 const inner=e.slice(2,-2);
 return a===inner||inner.startsWith('{')&&inner.endsWith('}')&&a===inner.slice(1,-1);
}
async function deleteAllGenerated({save=true}={}){
 await page.__MUMEI_PROFILE_CARD_RUN_STORE__?.hydrate?.();
 await contestStore()?.hydrate();
 if(contestModeActive())throw new Error('秋の陣の通知カードは「今回のカードだけ一括削除」で削除できます');
 let run=readRun();const empty={removedCards:0,removedImages:0,removedHeadings:0,removedActivities:0,removedDividers:0};
 if(!run||run.pendingTagAppend)throw new Error('今回分の貼付記録が見つかりません。本文は変更していません');
 if(!run.articleKey||run.articleKey!==editorArticleKey())throw new Error('この記事の作成記録を確認できないため全削除を停止しました。本文と途中記録は保持しています');
 const view=findView();if(!view)throw new Error('note本文編集欄を取得できません');
 if(run.magazineCardsOnly){
  const result=await deleteMagazineBatchCards(view,run,{confirm:false,save});
  return {...empty,...result,prepared:!result?.savePending,magazineCardsOnly:true};
 }
 if(run.preparedArchive){run=preparedDeletionReceipts(view,run);writeRun(run);await page.__MUMEI_PROFILE_CARD_RUN_STORE__?.flush?.();}
 const presentationHits=presentationActivityHits(view,run),presentationPositions=presentationHits?new Set(presentationHits.map(hit=>hit.pos)):null;
 const records=Array.isArray(run.items)?run.items:[],allImages=imageNodes(view),baseline=generatedContentBaselinePositions(view,run);
 const imageBaseline=Array.isArray(run.imageBaselineRecords)?run.imageBaselineRecords:[];
 const isBaselineImage=hit=>imageBaseline.some(record=>(record.id&&String(hit.node.attrs?.id||'')===String(record.id))||(!record.id&&record.src&&String(hit.node.attrs?.src||'')===record.src&&norm(hit.node.attrs?.link)===norm(record.link)));
 const images=resolveOwnedImageHits(view).filter(hit=>!baseline.has(hit.pos)&&!isBaselineImage(hit)&&records.some(record=>norm(hit.node.attrs?.link)===norm(record.url)&&((record.id&&String(hit.node.attrs?.id||'')===String(record.id))||(record.src&&String(hit.node.attrs?.src||'')===String(record.src)&&allImages.filter(image=>String(image.node.attrs?.src||'')===String(record.src)&&norm(image.node.attrs?.link)===norm(record.url)).length===1))));
 const anchor=run.imageAnchorPos,hasImageAnchor=anchor!=null&&anchor!==''&&Number.isFinite(Number(anchor))&&Number(anchor)>=0&&Number(anchor)<=view.state.doc.content.size;
 let uploading=false;
 view.state.doc.descendants((node,pos)=>{if(node.type?.name==='imageUploading'&&!baseline.has(pos)&&(!hasImageAnchor||pos>=Number(anchor)))uploading=true});
 if(uploading&&run.pendingImage)throw new Error('画像アップロード中です。noteの処理完了後にもう一度押してください');
 const ownedImagePositions=new Set(images.map(hit=>hit.pos)),rowUrls=new Set((run.rows||[]).map(row=>norm(row.url)));
 const unknownImages=allImages.filter(hit=>!baseline.has(hit.pos)&&!ownedImagePositions.has(hit.pos)&&!isBaselineImage(hit)&&(rowUrls.has(norm(hit.node.attrs?.link))||Object.values(hit.node.attrs||{}).some(value=>/mumei_profile_note_v(?:1|17|22)/i.test(String(value||'')))));
 const textCandidates={headings:[],activities:[]},headingCounts=new Map(),activityCounts=new Map();
 // note can save the source without its dollar delimiters. Accept that exact
 // variant only directly above a positively identified generated image.
 const rawFormulaHits=[];
 if(run.preparedArchive){
  const blocks=[];view.state.doc.forEach((node,pos)=>blocks.push({node,pos}));
  for(const image of images){
   const expected=run.presentationTexts?.[norm(image.node.attrs?.link)];
   const index=blocks.findIndex(block=>block.pos===image.pos),prev=blocks[index-1];
   if(expected&&prev&&!baseline.has(prev.pos)&&(/paragraph|math|formula|equation/i.test(prev.node.type?.name||''))&&preparedDeletionFormulaMatch(prev.node.textContent||prev.node.attrs?.latex||prev.node.attrs?.tex||prev.node.attrs?.formula||prev.node.attrs?.text,expected))rawFormulaHits.push(prev);
  }
 }

 for(const text of run.sectionHeadings||[])headingCounts.set(String(text),(headingCounts.get(String(text))||0)+1);
 for(const text of run.activityTexts||[])activityCounts.set(String(text),(activityCounts.get(String(text))||0)+1);
 let uncertainTexts=0;
 view.state.doc.forEach((node,pos)=>{
  if(baseline.has(pos))return;
  const text=String(node.textContent||'');
  const inRange=hasImageAnchor&&pos>=Number(anchor);
  const next=pos+node.nodeSize,hasBaseline=Array.isArray(run.contentBaselineNodes);
  if(inRange&&node.type?.name==='heading'&&headingCounts.has(text)){
   if(hasBaseline||presentationPositions?.has(next)||ownedImagePositions.has(next))textCandidates.headings.push({node,pos});
   else uncertainTexts++;
  }
  if(node.type?.name==='paragraph'&&activityCounts.has(text)){
   if(presentationPositions?.has(pos)||!presentationPositions&&inRange&&(hasBaseline||ownedImagePositions.has(next)))textCandidates.activities.push({node,pos});
   else if(!presentationPositions&&inRange)uncertainTexts++;
  }
 });
 for(const [list,counts] of [[textCandidates.headings,headingCounts],[textCandidates.activities,activityCounts]]){
  const actual=new Map();for(const hit of list){const text=String(hit.node.textContent||'');actual.set(text,(actual.get(text)||0)+1)}
  for(let i=list.length-1;i>=0;i--){
   const text=String(list[i].node.textContent||'');
   if(actual.get(text)>counts.get(text)){list.splice(i,1);uncertainTexts++;}
  }
 }
 const headings=textCandidates.headings,activities=[...new Map([...textCandidates.activities,...rawFormulaHits].map(hit=>[hit.pos,hit])).values()],tracked=resolveOwnedCardHits(view),cardAnchorPos=run.cardAnchorPos;
 const hasCardAnchor=cardAnchorPos!=null&&cardAnchorPos!==''&&Number.isFinite(Number(cardAnchorPos))&&Number(cardAnchorPos)>=0&&Number(cardAnchorPos)<=view.state.doc.content.size;
 const cardBaseline=notificationCardBaselinePositions(view,run);
 const ownedNoteKeys=new Set(images.map(hit=>noteKey(hit.node.attrs?.link)).filter(Boolean)),trackedKeys=new Set((run.cardKeys||[]).map(record=>String(record.key||'')).filter(Boolean));
 const recovered=recoverNotificationCardHits(view,run).filter(hit=>{const src=cardUrl(hit),key=noteKey(src)||String(src).match(/\/embed\/notes\/(n[a-f0-9]{12})(?:[/?#]|$)/i)?.[1]||'';return trackedKeys.has(cardKey(hit))||ownedNoteKeys.has(key)});
 const cards=[...new Map([...tracked,...(hasCardAnchor?generatedCardHits(view,run).filter(hit=>hit.pos>=Number(cardAnchorPos)):[]),...recovered].filter(hit=>!baseline.has(hit.pos)&&!cardBaseline.has(hit.pos)).map(hit=>[hit.pos,hit])).values()];
 const pending=run.pendingCard;
 if(pending?.sessionId===CARD_SESSION&&exactUrlParagraphs(view,pending.url).some(hit=>hit.pos===pending.pos)&&!cards.some(hit=>genuineCard(hit,pending.url)))throw new Error('通知カードの変換中です。noteの処理完了後にもう一度押してください');
 const dividers=resolveOwnedDividerHits(view,images).filter(hit=>!baseline.has(hit.pos));
 const result={removedCards:cards.length,removedImages:images.length,removedHeadings:headings.length,removedActivities:activities.length,removedDividers:dividers.length,uncertain:unknownImages.length+uncertainTexts};
 const removed=deleteVerifiedGeneratedHits(view,[...cards,...images,...headings,...activities,...dividers]);
 if(!removed&&result.uncertain)throw new Error('削除対象を特定できません：未確認 '+result.uncertain+'件。貼付記録を保持しました');
 if(removed)setStatus('本文から削除済み：画像 '+images.length+'・紹介文 '+activities.length+'・カード '+cards.length+'・区切り線 '+dividers.length+'件');
 if(run.preparedArchive&&result.uncertain){writeRun({...run,clearSavePending:true});await page.__MUMEI_PROFILE_CARD_RUN_STORE__?.flush?.();return {...result,prepared:false};}
 if(save&&(removed||records.length||run.cardKeys?.length||headingCounts.size||activityCounts.size||run.clearSavePending)){
  writeRun({...run,clearSavePending:true});
  await page.__MUMEI_PROFILE_CARD_RUN_STORE__?.flush?.();
  let saved;try{saved=await saveOnce('本文削除済み｜下書き保存中…')}catch(error){return {...result,savePending:true,saveError:String(error?.message||error)};}
  if(saved!==true&&saved?.confirmed!==true)return{...result,savePending:true};
 }
 const prepared=preparedAfterDeletion(run,view);
 writeRun(prepared);await page.__MUMEI_PROFILE_CARD_RUN_STORE__?.flush?.();
 return {...result,prepared:Boolean(prepared),refreshTagScan:Boolean(prepared?.refreshTagScan)};
}

function inputValues(save=true){
 const p=document.getElementById(PANEL),g=getPrefs();if(!p)return g;
 const sources=String(p.querySelector('[data-sources]')?.value||'').trim();
 const mode=p.querySelector('[data-mode]')?.value==='all'?'all':'number';
 const count=Math.max(0,Math.min(5000,Number(p.querySelector('[data-count]')?.value||0)));
 const choice=p.querySelector('button[data-choice].on')?.dataset.choice||g.choice||'latest';
 // Always use the single visible count control, never an invisible specialCount.
 const specialMode=mode,specialCount=count;
 const specialTags=[...p.querySelectorAll('button[data-special-tag].on')].map(x=>String(x.dataset.specialTag||'')).filter(Boolean);
 const v={sources,mode,count,choice,specialMode,specialCount,specialTags,collapsed:Boolean(g.collapsed),tiny:Boolean(g.tiny),listedMode:Boolean(g.listedMode),listedSelectionSource:String(g.listedSelectionSource||''),magazineCreatorSource:String(g.magazineCreatorSource||'')};
 if(save)setPrefs(v);return v
}
function choiceLabel(c){return c==='oldest'?'最初の記事':c==='pinned'?'固定記事のみ':c==='fixed'?'固定→最新':'最新記事'}
function amountLabel(mode,count){return mode==='all'?'全数':String(count)+'件'}

async function coreProfileAvailable(row){
 if(row?.finalMarker)return true;
 if(row?.preparedSha256){if(row.presentation?.content==='profile'&&(!row.presentation.text||row.presentation.status!=='available'))throw new Error('ZIPのプロフィール照合が未完了です');return true}
 if(String(row?.profileText||'').trim())return true;
 // No mode selected (name only), or article reading/summary: a creator's
 // profile is not needed to display the selected content.
 if((row?.presentation?.content||contentOptions?.content||'name')!=='profile')return true;
 // Historical saved rows did not persist profile text in some output modes.
 const p=await creatorProfile(String(row?.urlname||''));
 return Boolean(String(p?.profileText||'').trim());
}
function skipPendingCoreCreator(view,rows,index,insertPos,reason){
 const run=readRun(),row=rows[index],key=norm(row?.url);
 if(!run||run.articleKey!==editorArticleKey()||!run.coreImageRun||row?.finalMarker)throw new Error('未完了行をスキップするための保存情報を確認できません');
 const count=completedContinuousCount(rows,run.items||[]);
 if(index!==count)throw new Error('貼り付け済み行は自動でスキップしません');
 let pos=insertPos;
 const text=run.presentationTexts?.[key];
 const storedPos=run.presentationPositions?.[key];
 let tr=view.state.tr,changed=false;
 // Delete only the exact paragraph linked to this unfinished row and after
 // the run's insertion anchor. Never delete a different paragraph by text alone.
 const at=storedPos==null?NaN:Number(storedPos),anchor=Number(run.imageAnchorPos);
 const node=Number.isFinite(at)?view.state.doc.nodeAt(at):null;
 if(text&&Number.isFinite(at)&&Number.isFinite(anchor)&&at>=anchor&&node?.type?.name==='paragraph'&&node.textContent===text){
  tr=tr.delete(at,at+node.nodeSize);changed=true;
 }
 if(changed){pos=tr.mapping.map(pos,-1);view.dispatch(tr)}
 const textMap={...(run.presentationTexts||{})},posMap={...(run.presentationPositions||{})},layoutMap={...(run.presentationLayouts||{})};
 delete textMap[key];delete posMap[key];delete layoutMap[key];
 if(changed)for(const [k,value] of Object.entries(posMap))if(Number.isFinite(Number(value)))posMap[k]=tr.mapping.map(Number(value),1);
 const activities=[...(run.activityTexts||[])];
 if(text){const atActivity=activities.indexOf(text);if(atActivity>=0)activities.splice(atActivity,1)}
 const filtered=rows.filter((_,i)=>i!==index).map((entry,i)=>({...entry,index:i+1}));
 const skipped=[...(run.coreSkippedCreators||[]),{urlname:row.urlname,url:key,reason:String(reason||'プロフィール未設定'),at:Date.now()}];
 const shift=value=>changed&&value!=null&&value!==''&&Number.isFinite(Number(value))?tr.mapping.map(Number(value),1):value;
 writeRun({...run,rows:filtered,presentationTexts:textMap,presentationPositions:posMap,presentationLayouts:layoutMap,
  activityTexts:activities,coreSkippedCreators:skipped,
  imageAnchorPos:shift(run.imageAnchorPos),cardAnchorPos:shift(run.cardAnchorPos),updatedAt:Date.now()});
 return{rows:filtered,pos};
}
function canBeginTagBatch(run){
 if(!run)return true;
 if(run.pendingCard||run.pendingImage||run.pendingCoreDivider||qualityHoldApplies(run))return false;
 if(run.awaitingInsertion||['images_ready','complete'].includes(run.stage))return true;
 // A last upload/conversion may have been recorded immediately before a
 // reload, without the final stage or save confirmation being written.
 const rows=Array.isArray(run.rows)?run.rows:null;
 if(!rows?.length)return false;
 const records=run.stage==='images_building'?run.items:run.stage==='cards_building'?run.cardKeys:null;
 if(!Array.isArray(records))return false;
 const completed=new Set(records.map(record=>norm(record.url)));
 return rows.every(row=>(run.stage==='cards_building'&&row.profileOnly)||completed.has(norm(row.url)));
}
async function createImageList({special=false,workmom=false,parenting=false,freshAnchor=null,resumeMagazineMembers=false,clickedAnchor=null,recoverSelection=null,useListedArticles=false,resumeTagScan=null,articleLikesAppend=null}={}){
 if(actionBlocked())return;busy=true;stopRequested=false;imagePauseRequested=false;imageRunActive=true;update();
 try{
  leaveContestMode();
  const input=inputValues(),startArticleKey=editorArticleKey();
  if(articleLikesAppend)Object.assign(input,{sources:articleLikesAppend.url,mode:'number',count:articleLikesAppend.count,choice:['latest','oldest','pinned','fixed'].includes(input.choice)?input.choice:'latest',listedMode:false});
  const savedSelection=resumeTagScan||recoverSelection;
  if(savedSelection)Object.assign(input,{sources:savedSelection.sources,mode:savedSelection.mode,count:savedSelection.count,choice:savedSelection.choice,...(savedSelection.choice==='listed-tags'||savedSelection.explicitListedArticles?{listedMode:true,listedSelectionSource:exactArticleInputKey(savedSelection.sources)}:{})});
  const textInsertion=!special&&!workmom&&!parenting;
  const route=textInsertion?resolveArticleSelection(input.sources,input,useListedArticles||input.choice==='magazine-articles'):{};
  const {listedTags,explicitMagazine,magazineCreator}=route,magazineChoice=articleLikesAppend?null:route.magazineChoice;
  const appendOnly=Boolean(listedTags||articleLikesAppend);
  const magazineMembers=textInsertion&&(resumeMagazineMembers||magazineChoice==='magazine-members');
  const magazineArticles=!magazineMembers&&magazineChoice==='magazine-articles';
  if(magazineArticles||listedTags)setStatus(magazineArticles?'マガジンの掲載記事を確認中…':'ハッシュタグの掲載記事を確認中…');
  const currentView=textInsertion?findView():null;
  const selectedAnchor=currentView?(clickedAnchor?.view===currentView?clickedAnchor:{view:currentView,doc:currentView.state.doc,pos:cardAnchorFromSelection(currentView,true)}):null;
  if(appendOnly)await page.__MUMEI_PROFILE_CARD_RUN_STORE__?.hydrate?.();
  let previousRun=readRun();
  if(appendOnly){
   if(!startArticleKey||startArticleKey!==editorArticleKey()||previousRun?.articleKey&&previousRun.articleKey!==startArticleKey)throw new Error('追加先の記事を確認できません。編集画面を開き直してください');
   if(previousRun?.appendCardDeleteSavePending){await finishAppendDeletion(currentView,previousRun,{manual:true});previousRun=readRun()}
   if(previousRun?.clearSavePending)throw new Error('前回の削除の保存が途中です。「再開」で保存状態を確認してください');
   if(articleLikesAppend&&(previousRun?.pendingImage||previousRun?.pendingCard||previousRun?.pendingCoreDivider))throw new Error('前回の画像またはカードの処理結果が未確認です。二重貼り付け防止のため追加を停止しました');
   if(previousRun?.pendingCard?.sessionId===CARD_SESSION||previousRun?.pendingImage?.sessionId===CARD_SESSION)throw new Error('前回の変換結果を確認中です。下書き保存後、編集画面を開き直してください');
   if(!previousRun?.pendingTagAppend&&!canBeginTagBatch(previousRun)){
    let uploading=false;currentView?.state.doc.descendants(node=>{if(node.type?.name==='imageUploading')uploading=true});
    if(uploading)throw new Error('前回の画像をアップロード中です。完了後に追加できます');
    if(!page.confirm('前回の貼り付けには続きがあります。本文にある画像・カードを残して、今回の追加を始めますか？')){setStatus('前回の続きは「再開」から貼れます');return}
   }
  }
  const heldPlan=appendOnly||previousRun?.awaitingInsertion?null:await qualityMigrateKnown(previousRun);
  if(qualityHoldApplies(heldPlan))await qualityBlock(heldPlan.qualityHold);
  const diagnosed=heldPlan?.rows?.find(row=>qualityRecordedReasons(row).length);
  if(diagnosed)await qualityGate(diagnosed,null,'images');
  const recoveredPresentation=resumeTagScan?.presentation||recoverSelection?.rows?.find(row=>row.presentation)?.presentation;
  contentOptions=articleLikesAppend?{size:'thin',content:'name'}:recoveredPresentation?{size:recoveredPresentation.size,content:recoveredPresentation.content}:contentApi?.readOptions?.()||contentOptions;
  if(articleLikesAppend){
   setStatus('既存の貼り付けを照合中｜本文はまだ変更していません');
   void keepAwake().catch(()=>{});
  }else await keepAwake();
  if(textInsertion&&!magazineChoice&&!magazineMembers){
   const sources=parseUnifiedSources(input.sources);
   if(!sources.length)throw new Error('記事URL・マガジンURL・#タグを1つ以上入れてください');
   if(input.mode==='number'&&input.count<=0)throw new Error('件数を1以上にするか「全数」を選んでください');
  }
  const view=findView();if(!view)throw new Error('note本文編集欄を取得できません');
  if(appendOnly&&(editorArticleKey()!==startArticleKey||view!==currentView))throw new Error('編集画面が変わりました。追加先の位置をタップして①を押してください');
  nativeImageCommand();noteUrlCommandFactory();selectionApi();

  // ①画像一覧も、開始ボタンを押した瞬間の本文タップ位置を固定して使う。
  // 以後の通信・画像生成中に選択位置が変わっても、最下部へ飛ばさない。
  let imageInsertPos=Number.isFinite(freshAnchor)&&freshAnchor>=0?Math.min(Math.floor(freshAnchor),view.state.doc.content.size):cardAnchorFromSelection(view);
  if(selectedAnchor&&freshAnchor==null)imageInsertPos=selectedAnchor.pos;
  if(resumeMagazineMembers){
   const anchor=readMagazineMemberScan()?.anchorPos;
   if(Number.isFinite(anchor))imageInsertPos=Math.min(anchor,view.state.doc.content.size);
  }
  if(special){
   const savedScan=readScan();
   if(savedScan?.active&&Number.isFinite(Number(savedScan.anchorPos))&&Number(savedScan.anchorPos)>=0)imageInsertPos=Math.min(Number(savedScan.anchorPos),view.state.doc.content.size);
   else writeScan({...savedScan,version:1,anchorPos:imageInsertPos,active:true,updatedAt:Date.now()})
  }

  if(!appendOnly&&Object.values(trackedContentCount(view)).some(Boolean)){
   throw new Error('このページに今回作成分が残っています。「今回分を全削除」か「再開」を選んでください')
  }

  if(special&&(!Array.isArray(input.specialTags)||!input.specialTags.length))throw new Error('初投稿タグを1つ以上選んでください');
  const effective=parenting
   ?{...input,mode:input.parentingMode,count:input.parentingCount}
   :workmom
    ?{...input,mode:input.workmomMode,count:input.workmomCount}
    :special
     ?{...input,mode:input.mode,count:input.count,specialTags:input.specialTags}
     :magazineArticles||listedTags
      ?{...input,...(magazineArticles?{mode:'all',choice:'magazine-articles'}:{choice:'listed-tags'}),explicitListedArticles:explicitMagazine||listedTags,existingMagazineKeys:new Set(imageNodes(view).map(hit=>scopeArticleKey(noteKey(hit.node.attrs?.link))).filter(Boolean))}
      :magazineCreator?{...input,magazineCreator:true}:input;

  qualityCall('beginBatch',[{}]);
  let magazine=null;
  if(magazineMembers){
   if(!resumeMagazineMembers)writeMagazineMemberScan(null);
   const existingKeys=new Set(imageNodes(view).map(hit=>noteKey(hit.node.attrs?.link)).filter(Boolean));
   magazine=await buildMagazineMemberRows(imageInsertPos,resumeMagazineMembers,existingKeys);
  }
  const tagScanKey=MIXED_TAG_SCAN_PREFIX+(editorArticleKey()||'unknown');
  if(listedTags){
   if(!resumeTagScan)writeJSONKey(tagScanKey,null);
   if(previousRun&&!previousRun.pendingTagAppend){
    // Keep the previous run's receipts until there is a new validated plan.
    // During an interrupted/empty scan, ② and bulk deletion have no new rows.
    writeRun({...previousRun,pendingTagAppend:true});
    await page.__MUMEI_PROFILE_CARD_RUN_STORE__?.flush?.();
   }
  }
  if(articleLikesAppend){
   const urls=[...imageNodes(view).map(hit=>hit.node.attrs?.link),...embedNodes(view).map(hit=>hit.node.attrs?.src)];
   const existingAccounts=new Set(urls.map(value=>scopeUrlIdentity(value).account).filter(Boolean));
   const byKey=new Map((previousRun?.rows||[]).map(row=>[scopeArticleKey(row.key||noteKey(row.url)),scopeAccount(row.urlname)]));
   for(const url of urls){
    const key=scopeArticleKey(noteKey(url)||String(url||'').match(/\/embed\/notes\/(n[a-f0-9]{12})(?:[/?#]|$)/i)?.[1]);
    if(key&&byKey.get(key))existingAccounts.add(byKey.get(key));
   }
   effective.articleLikesAppend={...articleLikesAppend,existingAccounts};
  }
  let rows=magazine?.rows??await buildRows(effective,special,workmom,parenting);
  const selection=magazine?.selection??(textInsertion?page.__MUMEI_PROFILE_CARD_SOURCE_SELECTION__||null:null);
  if(appendOnly&&(stopRequested||editorArticleKey()!==startArticleKey||findView()!==view))throw new Error('取得を中断しました。今回分はまだ貼り付けていません');
  if(!rows.length){
   if(articleLikesAppend){
    const retryCount=articleLikesAppend.result.retry?.length||0;
    setStatus('追加可能な記事は0件です。既存の本文・貼り付け記録は変更していません'+(retryCount?'｜保留 '+retryCount+'人。時間をおいて同じボタンで再照合':'')+sourceSelectionNotice({sourceSelection:selection}));return;
   }
   if(listedTags){
    writeJSONKey(tagScanKey,null);
    setStatus('新しく追加できる記事は0件です'+sourceSelectionNotice({sourceSelection:selection}));
    return;
   }
   throw new Error('貼り付け対象が0件です'+sourceSelectionNotice({sourceSelection:selection}));
  }
  if(selectedAnchor&&(selectedAnchor.view!==view||!view.state.doc.eq(selectedAnchor.doc)))throw new Error('読み込み中に本文が変わりました。挿入位置をタップして①を押してください');
  if(!appendOnly&&textInsertion&&!magazineMembers&&!magazineArticles)writeJSONKey(tagScanKey,null);
  if(special)clearScan();

  if(articleLikesAppend){
   const {next,retry}=articleLikesAppend.result;
   if(!Number.isSafeInteger(next)||next<articleLikesAppend.cursor||next>articleLikesAppend.peopleLength||!Array.isArray(retry))throw Error('照合した続き位置を確認できません');
  }
  if(articleLikesAppend&&readRun()?.createdAt!==previousRun?.createdAt)throw Error('取得中に貼り付けの記録が変わりました。本文は変更していません');
  // 指定件数は実績の算数を含まない。buildRows が最後に +1件する。
  const requestedCount=magazineMembers||magazineArticles?null:parenting?(input.parentingMode==='all'?null:input.parentingCount):workmom?(input.workmomMode==='all'?null:input.workmomCount):(input.mode==='all'?null:input.count);
  const acceptedPeople=magazine?.selection.accepted??rows.filter(row=>!row.finalMarker).length;
  const shortage=requestedCount!==null&&acceptedPeople<requestedCount?{requested:requestedCount,accepted:acceptedPeople}:null;
  writeRun({
   version:VERSION,articleKey:editorArticleKey(),items:[],cardKeys:[],sectionHeadings:[],rows,
   ...(appendOnly?{appendTagBatch:true}:{}),...(articleLikesAppend?{articleLikesAppend:true,articleLikesCursor:{source:articleLikesAppend.key,listId:articleLikesAppend.listId,start:articleLikesAppend.cursor,next:articleLikesAppend.result.next,retry:articleLikesAppend.result.retry},previousLikesAppendRun:previousRun||null}:{}),contentBaselineNodes:originalTextBlocks(view),
   cardBaselineKeys:embedNodes(view).map(cardKey).filter(Boolean),
   imageBaselineRecords:imageNodes(view).map(hit=>({id:String(hit.node.attrs?.id||''),src:String(hit.node.attrs?.src||''),link:String(hit.node.attrs?.link||'')})),
   createdAt:Date.now(),stage:'images_building',coreImageRun:true,paused:false,pauseStage:null,special:Boolean(special),workmom:Boolean(workmom),parenting:Boolean(parenting),
   imageAnchorPos:imageInsertPos,textInsertion,
   sources:parenting?'#'+PARENTING_TAG:workmom?'#'+WORKMOM_TAG:special?input.specialTags.map(x=>'#'+x).join(' '):input.sources,
   mode:magazineMembers?'all':effective.mode,count:requestedCount,shortage,choice:magazineMembers?'magazine-members':effective.choice,
   ...(effective.explicitListedArticles?{explicitListedArticles:true}:{}),sourceSelection:selection
  });

  if(appendOnly){
   await page.__MUMEI_PROFILE_CARD_RUN_STORE__?.flush?.();
   if(listedTags)writeJSONKey(tagScanKey,null);
  }
  if(magazineMembers||magazineArticles)writeMagazineMemberScan(null);
  setStatus(explicitMagazine||listedTags?(explicitMagazine?'マガジン':'ハッシュタグ')+'掲載記事 '+acceptedPeople+'件｜選択した紹介形式で貼り付け中':magazineMembers?'共同運営メンバー '+acceptedPeople+'人｜極薄を貼り付け中':magazineArticles?'マガジン掲載記事 '+acceptedPeople+'件｜プロフィールとサムネを貼り付け中':(parenting?'#育児日記案件':workmom?'#ワーママ案件':special?'特別案件':'通常')+'｜ランダム極薄50種｜①画像一覧をタップ位置から '+rows.length+'件（指定'+(requestedCount??'全数')+'＋実績の算数1件）作成'+(shortage?'｜注意：採用'+acceptedPeople+'/'+requestedCount+'人・取得条件/除外を確認':''));
  for(let i=0;i<rows.length;i++){
   if(stopRequested)throw new Error('手動停止');
   if(await pauseCoreImagesAtBoundary(i,rows.length))return;
   const row=rows[i];
   if(!await coreProfileAvailable(row)){
    const skipped=skipPendingCoreCreator(view,rows,i,imageInsertPos,'プロフィール未設定');
    rows=skipped.rows;imageInsertPos=skipped.pos;
    if(typeof total!=='undefined')total=rows.length;
    setStatus(row.creator+'さん：プロフィールなし→スキップ｜次へ');
    await page.__MUMEI_PROFILE_CARD_RUN_STORE__?.flush?.();
    i--;continue;
   }
   assertCreatorAllowed(row);
   await qualityGate(row,null,'images');
   let file;
   try{file=await makeFile(row)}
   catch(error){
    if(error?.code!=='ASSET_UNAVAILABLE'||row.finalMarker)throw error;
    const skipped=skipPendingCoreCreator(view,rows,i,imageInsertPos,error.message);
    rows=skipped.rows;imageInsertPos=skipped.pos;i--;
    setStatus(row.creator+'さん：記事サムネイル未取得｜次へ');
    continue;
   }
   await qualityGate(row,file,'images');
   if(special){
    if(row.finalMarker){
     const text='最後に｜実績の算数';
     const h=insertHeadingAt(view,text,imageInsertPos);imageInsertPos=h.nextPos;recordHeading(text)
    }else if(i%10===0){
     const text=sectionHeadingText(Math.floor(i/10));
     const h=insertHeadingAt(view,text,imageInsertPos);imageInsertPos=h.nextPos;recordHeading(text)
    }
   }
   setStatus('① 画像🔗＋名前キャプション '+(i+1)+'/'+rows.length+'｜'+row.creator);
   let made;
   try{made=await uploadOne(view,row,file,imageInsertPos)}
   catch(error){
    if(error?.code==='PAUSED'&&await pauseCoreImagesAtBoundary(i,rows.length))return;
    if(error?.code!=='PRESENTATION_UNRECOVERABLE'||row.preparedSha256||row.finalMarker||historySelectionLocked(row,readRun()))throw error;
    const skipped=skipPendingCoreCreator(view,rows,i,imageInsertPos,error.message);
    rows=skipped.rows;imageInsertPos=skipped.pos;
    if(typeof total!=='undefined')total=rows.length;
    setStatus(row.creator+'さん：紹介文照合不可→スキップ｜次へ');
    await page.__MUMEI_PROFILE_CARD_RUN_STORE__?.flush?.();
    i--;continue;
   }
   imageInsertPos=made.nextPos;
   await page.__MUMEI_PROFILE_CARD_RUN_STORE__?.flush?.();
   observeCoreDivider(view,row,made.hit);
   if(await pauseCoreImagesAtBoundary(i+1,rows.length))return;
   if(i+1<rows.length&&(IMAGE_PASTE_GAP>0||!magazineArticles))await sleep(IMAGE_PASTE_GAP)
  }

  const runNow=readRun()||{};
  const sourceSelection=magazineMembers?{...runNow.sourceSelection,accepted:rows.length,pinnedFallbacks:rows.filter(row=>row.articleSelection==='pinned-fallback').length}:magazineArticles?{...runNow.sourceSelection,accepted:rows.length}:runNow.sourceSelection;
  const actualCount=rows.filter(row=>!row.finalMarker).length;
  const completedShortage=requestedCount!==null&&actualCount<requestedCount?{requested:requestedCount,accepted:actualCount}:null;
  writeRun({...runNow,stage:'images_ready',paused:false,pauseStage:null,rows,sourceSelection,shortage:completedShortage,imagesCompletedAt:Date.now(),updatedAt:Date.now()});
  if(special)saveSpecialLast(rows);
  const saved=await saveOnce('① 画像🔗＋名前キャプション '+rows.length+'/'+rows.length+' 完了｜保存中…');
  if(special){
   const autoAdded=commitSpecialLast({silent:true});
   setStatus('①初投稿者画像一覧 完了 ✅ '+rows.length+'件｜今回成功分 '+autoAdded+'件を次回重複除外へ自動登録｜カード位置をタップ →「②ここから通知カード」')
  }else if(articleLikesAppend){
   setStatus('スキ一覧から極薄 '+rows.length+'件を追加｜'+(saved===true||saved?.confirmed?'下書き保存済み':'下書きの保存状態を確認してください')+'｜既存分は保持'+(articleLikesAppend.result.retry.length?'｜保留 '+articleLikesAppend.result.retry.length+'人は次回再照合':''));
  }else if(explicitMagazine||listedTags){
   const savedLabel=saved===true||saved?.confirmed?'下書き保存済み':'下書きの保存状態を確認してください';
   setStatus('① 掲載記事 '+rows.length+'件を貼り付け完了｜'+savedLabel+(completedShortage?'｜指定'+completedShortage.requested+'件に対し貼付'+completedShortage.accepted+'件':'')+sourceSelectionNotice());
 }else if(magazineMembers||magazineArticles){
   const savedLabel=saved===true||saved?.confirmed?'下書き保存済み':'下書きの保存状態を確認してください';
   setStatus('① 極薄 '+rows.length+'枚とプロフィールを貼り付け完了｜'+savedLabel+sourceSelectionNotice());
  }else{
   const savedLabel=saved===true||saved?.confirmed?'下書き保存済み':'下書きの保存状態を確認してください';
   setStatus('①画像一覧 '+rows.length+'件｜'+savedLabel+(completedShortage?'｜指定'+completedShortage.requested+'人に対し貼付'+completedShortage.accepted+'人':'')+'｜カードを置く位置を本文でタップ →「②通知カード」'+sourceSelectionNotice())
  }
 }catch(e){
  if(e?.code==='MAGAZINE_MEMBERS_PAUSED'||e?.code==='TAG_FEED_PAUSED'||e?.code==='LIKES_CHECK_PAUSED')setStatus('一時停止中｜'+e.message);
  else if(e?.code==='PAUSED')setStatus('一時停止中｜タグ混合取得を記録。「再開」で続けられます');
  else setStatus('停止：'+(e?.message||String(e))+'｜完成分は本文に保持。自動再開はしません',true);
 }finally{imageRunActive=false;await releaseAwake();busy=false;update()}
}
function articleLikesNextCursor(run,key,listId,peopleLength){
 for(let step=run;step;step=step.previousLikesAppendRun){
  const marker=step.articleLikesCursor;
  if(marker?.source!==key||marker.listId!==listId||!['images_ready','cards_building','complete'].includes(step.stage))continue;
  const next=marker.next;
  if(!Number.isSafeInteger(next)||next<0||next>peopleLength)throw Error('保存した続き位置が一致しません');
  // Older versions did not record failed candidates. Recover them by
  // reconciling against existing images, not by assuming there were no gaps.
  if(!Array.isArray(marker.retry))return {cursor:0,retry:[],reconcile:next>0};
  if(marker.retry.some(index=>!Number.isSafeInteger(index)||index<0||index>=next))throw Error('再照合する位置がスキ一覧と一致しません');
  return {cursor:next,retry:[...new Set(marker.retry)].sort((a,b)=>a-b)};
 }
 return {cursor:0,retry:[]};
}
page.__MUMEI_PROFILE_CARD_APPEND_ARTICLE_LIKES__=async(request)=>{
 const {url,key,people,count,listId}=request||{},identity=scopeUrlIdentity(url);
 if(identity.key!==key||!identity.account||!Array.isArray(people)||!people.length||people.length>5000||
    people.some(person=>!scopeAccount(person?.urlname)||person.likedArticleKey!==key)||
    !Number.isSafeInteger(count)||count<1||count>200)throw Error('スキ一覧または追加件数を確認できません');
 if(actionBlocked())return;
 const draftKey=editorArticleKey();
 await page.__MUMEI_PROFILE_CARD_RUN_STORE__?.hydrate?.();
 if(draftKey!==editorArticleKey()||actionBlocked())return;
 let old=readRun();
 if(old?.appendCardDeleteSavePending){await finishAppendDeletion(findView(),old,{manual:true});old=readRun()}
 if(old?.articleLikesAppend&&!['images_ready','complete'].includes(old.stage)){
  if(scopeUrlIdentity(old.sources).key!==key)throw Error('別の記事の追加が途中です。先に「再開」で続けてください');
  if(old.stage==='cards_building'||old.pendingCard)return page.__MUMEI_PROFILE_CARD_CREATE_CARDS_AT_TAP__({resume:true});
  return pasteSavedSpecial();
 }
 const {cursor,retry,reconcile}=articleLikesNextCursor(old,key,listId,people.length);
 if(cursor===people.length&&!retry.length){setStatus('このスキ一覧は最後まで処理しました。追加はありません');return;}
 const plan=[...retry,...Array.from({length:people.length-cursor},(_,i)=>cursor+i)].map(index=>({index,person:people[index]}));
 setStatus(reconcile?'旧版の保留を拾うため、既存の貼り付けと照合します':retry.length?'通信等で保留した '+retry.length+' 人と保存した続きから照合します':'スキ一覧の '+(cursor+1)+' 人目から照合します');
 return createImageList({articleLikesAppend:{url,key,people:plan.map(x=>x.person),plan,peopleLength:people.length,count,cursor,listId,result:{}}});
};
async function pasteSavedSpecial(){
 if(actionBlocked())return;
 await page.__MUMEI_PROFILE_CARD_RUN_STORE__?.hydrate?.();
 if(actionBlocked())return;
 let prepared=readRun();
 if(prepared?.preparedArchive&&!prepared.clearSavePending&&needsPreparedFiles(prepared)){
  setStatus('「ZIPを貼る／続き」で前回と同じZIPを選んでください。貼付済みの続きから進みます');return;
 }
 if(prepared?.clearSavePending){
  const view=findView();
  if(!view||Object.values(trackedContentCount(view)).some(Boolean)){
   setStatus('本文の削除状態を確認できません。「今回分を全削除」を押してください',true);
   return;
  }
  prepared=preparedAfterDeletion(prepared,view);
  writeRun(prepared);
 }
 if(prepared?.awaitingInsertion&&prepared.refreshTagScan)return createImageList({recoverSelection:prepared});
 busy=true;stopRequested=false;imagePauseRequested=false;imageRunActive=true;update();
 try{
  await keepAwake();
  const view=findView();if(!view)throw new Error('note本文編集欄を取得できません');
  nativeImageCommand();noteUrlCommandFactory();selectionApi();

  const input=inputValues();
  const cleared=readRun();
  if(cleared?.awaitingInsertion){
   const textInsertion=!cleared.special&&!cleared.workmom&&!cleared.parenting;
   writeRun({...cleared,awaitingInsertion:false,textInsertion,imageAnchorPos:cardAnchorFromSelection(view,textInsertion),contentBaselineNodes:originalTextBlocks(view),
    imageBaselineRecords:imageNodes(view).map(hit=>({id:String(hit.node.attrs?.id||''),src:String(hit.node.attrs?.src||''),link:String(hit.node.attrs?.link||'')})),
    cardBaselineKeys:embedNodes(view).map(cardKey).filter(Boolean)});
  }
  if(cleared?.preparedArchive)await reconcilePreparedProgress(view,'images');
  await repairTrackedRawFormulas(view);
  await reconcilePendingCoreImage(view);
  await reconcileLegacyCoreOrphan(view);
  const scan=readScan(),savedCount=Array.isArray(scan?.out)?scan.out.length:0;
  let run=readRun();
  qualityCall('beginBatch',[{run,resume:true}]);
  run=await qualityPrepareRun(run);
  run=await summaryRepairCompleted(view,run);
  const recoveredBoundary=await resumePendingCoreDivider(view,run);run=readRun()||run;
  const ownedImages=resolveOwnedImageHits(view).sort((a,b)=>a.pos-b.pos);
  validateCoreDividerBoundaries(view,ownedImages,run);
  const ownedCards=resolveOwnedCardHits(view);
  if(ownedCards.length&&!run.summaryRebuiltAt)throw new Error('通知カードがすでにあります。画像の続き貼り付けはできません');

  let rows=[];
  if(run?.articleKey&&run.articleKey!==editorArticleKey())throw new Error('別の記事の作成記録です。画像は再送しません');
  if((run?.special||run?.coreImageRun)&&Array.isArray(run.rows)&&run.rows.length){
   rows=run.rows;
  }else{
   if(run?.rows?.length)throw new Error('この作成分は専用の「再開」から続けてください。本文は保持しています');
   if(!savedCount)throw new Error('保存済み採用分がありません');
   const useCount=Math.min(savedCount,input.specialMode==='all'?savedCount:input.specialCount);
   rows=await buildRowsFromSavedSpecial(useCount);
   run={
    version:VERSION,articleKey:editorArticleKey(),items:[],cardKeys:[],sectionHeadings:[],rows,
    cardBaselineKeys:embedNodes(view).map(cardKey).filter(Boolean),
    createdAt:Date.now(),stage:'images_building',coreImageRun:true,special:true,
    imageAnchorPos:cardAnchorFromSelection(view),
    sources:'保存済み採用分',mode:'number',count:useCount,choice:input.choice
   };
   writeRun(run)
  }

  if(run.choice==='magazine-members'){
   // Earlier runs saved a second row for pinned articles. Retain completed
   // rows and skip only the duplicate images that have yet to be uploaded.
   const pasted=new Set((run.items||[]).map(item=>norm(item.url))),seen=new Set();
   const single=rows.filter(row=>{
    if(seen.has(row.urlname)&&!pasted.has(norm(row.url)))return false;
    seen.add(row.urlname);return true;
   });
   if(single.length!==rows.length){rows=single.map((row,i)=>({...row,index:i+1}));run={...run,rows,updatedAt:Date.now()};writeRun(run);}
  }

  const summaryRows=await summaryRefreshRows(rows,run.items?.length||0);
  if(summaryRows!==rows){rows=summaryRows;run={...run,rows,updatedAt:Date.now()};writeRun(run);await page.__MUMEI_PROFILE_CARD_RUN_STORE__?.flush?.();}
  const allowedRows=excludePendingCreatorRows(rows,run);
  if(allowedRows!==rows){if(run.preparedArchive)throw new Error('ZIPに除外対象が含まれます。元の並びを保持しました');rows=allowedRows;run={...run,rows,updatedAt:Date.now()};writeRun(run);await page.__MUMEI_PROFILE_CARD_RUN_STORE__?.flush?.();}
  let total=rows.length;
  const completedCount=completedContinuousCount(rows,run.items);
  if(Array.isArray(run.imageBaselineRecords)){
   const ownedIds=new Set(ownedImages.map(hit=>String(hit.node.attrs?.id||''))),urls=new Set(rows.slice(completedCount).map(row=>norm(row.url)));
   const untracked=imageNodes(view).some(hit=>hit.pos>=Number(run.imageAnchorPos||0)&&urls.has(norm(hit.node.attrs?.link))&&!ownedIds.has(String(hit.node.attrs?.id||''))&&!run.imageBaselineRecords.some(record=>record.id&&record.id===String(hit.node.attrs?.id||'')||record.src===String(hit.node.attrs?.src||'')&&record.link===String(hit.node.attrs?.link||'')));
   if(untracked)throw new Error('保存記録のない作成画像を検出しました。二重貼り付けを防ぐため画像は再送しません');
  }
  let done=completedCount;
  let imageInsertPos;
  if(done>0&&ownedImages.length){
   const completedUrls=new Set(rows.slice(0,done).map(row=>norm(row.url)));
   const last=ownedImages.filter(hit=>completedUrls.has(norm(hit.node.attrs?.link))).at(-1);
   if(!last)throw new Error('貼り付け位置を確認できません');
   const boundary=coreDividerBoundary(view,last);
   imageInsertPos=boundary?boundary.pos+boundary.node.nodeSize:last.pos+last.node.nodeSize;
  }else{
   imageInsertPos=done?cardAnchorFromSelection(view):Number(run?.imageAnchorPos);
   if(!Number.isFinite(imageInsertPos))imageInsertPos=cardAnchorFromSelection(view)
  }

  if(done>=total){
   writeRun({...run,stage:'images_ready',paused:false,pauseStage:null,updatedAt:Date.now()});
   const needsSave=recoveredBoundary||run.preparedArchive&&run.draftSaveState!=='confirmed';
   const recoveredSave=needsSave?await saveOnce('画像は貼付済み｜下書き保存を確認中…'):null;
   if(needsSave&&recoveredSave!==true&&recoveredSave?.confirmed!==true)setStatus('画像 '+done+'/'+total+'件は貼付済み｜下書き保存は未確認。note画面で保存完了を確認してください',true);
   else setStatus('画像はすでに '+done+'/'+total+' 件あります ✅ 次は本文位置をタップ→②ここから通知カード');
   return
  }

  writeRun({...run,stage:'images_building',coreImageRun:true,paused:false,pauseStage:null,rows,updatedAt:Date.now()});
  setStatus('保存分の続きから再開｜'+done+'/'+total+' 件済み');

  for(let i=done;i<rows.length;i++){
   if(stopRequested)throw new Error('手動停止');
   if(await pauseCoreImagesAtBoundary(i,rows.length))return;
   const row=rows[i];
   if(!await coreProfileAvailable(row)){
    const skipped=skipPendingCoreCreator(view,rows,i,imageInsertPos,'プロフィール未設定');
    rows=skipped.rows;imageInsertPos=skipped.pos;
    if(typeof total!=='undefined')total=rows.length;
    setStatus(row.creator+'さん：プロフィールなし→スキップ｜次へ');
    await page.__MUMEI_PROFILE_CARD_RUN_STORE__?.flush?.();
    i--;continue;
   }
   assertCreatorAllowed(row);
   await qualityGate(row,null,'images');
   let file;
   try{file=await makeFile(row)}
   catch(error){
    if(row.preparedSha256&&error?.code==='PREPARED_ROW_MISMATCH'){
     const current=readRun();if(current?.pendingImage||current?.pendingCoreDivider||current?.presentationTexts?.[norm(row.url)])throw error;
     const nextRows=rows.filter((_,j)=>j!==i).map((entry,j)=>({...entry,preparedOriginalIndex:entry.preparedOriginalIndex??entry.index,index:j+1}));
     const rejected=[...(current.preparedRejected||[]),preparedRejection(row,error)];
     while(i>0&&nextRows[i]&&nextRows[i-1].preparedDesignId===nextRows[i].preparedDesignId){rejected.push(preparedRejection(nextRows[i],'除外後にデザインが連続するため保留'));nextRows.splice(i,1)}
     rows=nextRows.map((entry,j)=>({...entry,index:j+1}));total=rows.length;
     writeRun({...current,rows,preparedRejected:rejected,updatedAt:Date.now()});await page.__MUMEI_PROFILE_CARD_RUN_STORE__?.flush?.();
     setStatus('照合不一致を除外｜'+row.creator+'｜残りを継続');i--;continue;
    }
    if(error?.code!=='ASSET_UNAVAILABLE'||row.finalMarker||row.preparedSha256)throw error;
    const skipped=skipPendingCoreCreator(view,rows,i,imageInsertPos,error.message);
    rows=skipped.rows;imageInsertPos=skipped.pos;total=rows.length;i--;
    setStatus(row.creator+'さん：記事サムネイル未取得｜次へ');
    continue;
   }
   await qualityGate(row,file,'images');

   if(run.special&&row.finalMarker){
    const text='最後に｜実績の算数';
    const existing=findHeadingByText(view,text);
    if(existing&&existing.pos>=imageInsertPos){imageInsertPos=existing.pos+existing.node.nodeSize;recordHeading(text)}
    else if(!existing){const h=insertHeadingAt(view,text,imageInsertPos);imageInsertPos=h.nextPos;recordHeading(text)}
   }else if(run.special&&i%10===0){
    const text=sectionHeadingText(Math.floor(i/10));
    const existing=findHeadingByText(view,text);
    if(existing&&existing.pos>=imageInsertPos){imageInsertPos=existing.pos+existing.node.nodeSize;recordHeading(text)}
    else if(!existing){const h=insertHeadingAt(view,text,imageInsertPos);imageInsertPos=h.nextPos;recordHeading(text)}
   }

   setStatus('保存分の続き '+(i+1)+'/'+rows.length+'｜'+row.creator);
   let made;
   try{made=await uploadOne(view,row,file,imageInsertPos)}
   catch(error){
    if(error?.code==='PAUSED'&&await pauseCoreImagesAtBoundary(i,rows.length))return;
    if(error?.code!=='PRESENTATION_UNRECOVERABLE'||row.preparedSha256||row.finalMarker||historySelectionLocked(row,readRun()))throw error;
    const skipped=skipPendingCoreCreator(view,rows,i,imageInsertPos,error.message);
    rows=skipped.rows;imageInsertPos=skipped.pos;
    if(typeof total!=='undefined')total=rows.length;
    setStatus(row.creator+'さん：紹介文照合不可→スキップ｜次へ');
    await page.__MUMEI_PROFILE_CARD_RUN_STORE__?.flush?.();
    i--;continue;
   }
   imageInsertPos=made.nextPos;
   await page.__MUMEI_PROFILE_CARD_RUN_STORE__?.flush?.();
   observeCoreDivider(view,row,made.hit);
   if(await pauseCoreImagesAtBoundary(i+1,rows.length))return;
   if(i+1<rows.length&&(IMAGE_PASTE_GAP>0||run.choice!=='magazine-articles'))await sleep(IMAGE_PASTE_GAP)
  }

  run=readRun()||run;
  if(run.preparedArchive){
   const hits=resolveOwnedImageHits(view).sort((a,b)=>a.pos-b.pos);
   if(hits.length!==rows.length||hits.some((hit,i)=>norm(hit.node.attrs?.link)!==norm(rows[i].url)||!preparedCaptionMatches(hit.node.textContent,rows[i].preparedCaption)))throw new Error('ZIP貼付後の画像順・リンク・キャプションが一致しません');
  }
  if(run.preparedArchive&&!rows.length)throw Error('貼付可能な記事が0件です。除外一覧を確認してください');
  const actualCount=rows.filter(row=>!row.finalMarker).length;
  const shortage=run.count!=null&&actualCount<run.count?{requested:run.count,accepted:actualCount}:null;
  const selection=run.sourceSelection;
  const sourceSelection=selection?.magazineArticles?{...selection,accepted:actualCount}:selection;
  writeRun({...run,stage:'images_ready',paused:false,pauseStage:null,rows,sourceSelection,shortage,imagesCompletedAt:Date.now(),updatedAt:Date.now()});
  if(run.special)saveSpecialLast(rows);
  summarySyncCardAnchor(view);
  const saved=await saveOnce('保存分の続き '+rows.length+'/'+rows.length+' 完了｜保存中…');
  if(run.special)commitSpecialLast({silent:true});
  const savedLabel=saved===true||saved?.confirmed?'下書き保存済み':'下書きの保存状態を確認してください';
  setStatus('続きから貼付 '+rows.length+'件｜'+savedLabel+(shortage?'｜指定'+shortage.requested+'人に対し貼付'+shortage.accepted+'人':'')+sourceSelectionNotice())
 }catch(e){
  setStatus('停止：'+(e?.message||String(e))+'｜完成分は本文に保持',true)
 }finally{imageRunActive=false;await releaseAwake();busy=false;update()}
}

async function pauseCoreImagesAtBoundary(done,total){
 if(stopRequested)throw new Error('手動停止');
 if(!imagePauseRequested||done>=total)return false;
 const run=readRun()||{};
 writeRun({...run,stage:'images_building',coreImageRun:true,paused:true,pauseStage:'core-images',pausedAt:Date.now(),updatedAt:Date.now()});
 const scan=readScan();if(scan?.active)writeScan({...scan,active:false,updatedAt:Date.now()});
 await page.__MUMEI_PROFILE_CARD_RUN_STORE__?.flush?.();
 setStatus('一時停止中｜画像 '+done+'/'+total+' 件を確定。下書き保存を確認中…');
 const saved=await saveOnce('画像 '+done+'/'+total+' 件で一時停止｜下書き保存中…');
 if(stopRequested)throw new Error('手動停止');
 setStatus('一時停止中｜画像 '+done+'/'+total+' 件を確定。'+(saved?.confirmed===false?'保存完了は画面で確認してください。':'保存済み。')+'「再開」で続きから');
 return true;
}
function pauseCards(){
 if(imageRunActive){imagePauseRequested=true;update();setStatus('一時停止を受付｜取得中の安全な区切り・処理中の画像を確定して保存します');return true}
 if(!cardRunActive)return false;
 cardPauseRequested=true;
 cardWaitWake?.();
 update();
 setStatus('一時停止を受付｜処理中の通知カードを確定して保存します');
 return true;
}
async function waitCardDelay(ms){
 if(cardPauseRequested||stopRequested)return;
 let wake;
 try{await Promise.race([sleep(ms),new Promise(resolve=>{wake=resolve;cardWaitWake=resolve})])}
 finally{if(cardWaitWake===wake)cardWaitWake=null}
}
async function pauseCardsAtBoundary(done,total){
 if(stopRequested)throw new Error('手動停止');
 if(!cardPauseRequested||done>=total)return false;
 const run=readRun()||{};
 writeRun({...run,stage:'cards_building',paused:true,pauseStage:'cards',pausedAt:Date.now(),updatedAt:Date.now()});
 await page.__MUMEI_PROFILE_CARD_RUN_STORE__?.flush?.();
 setStatus('一時停止中｜通知カード '+done+'/'+total+' 件を確定。下書き保存を確認中…');
 const saved=await saveOnce('通知カード '+done+'/'+total+' 件で一時停止｜下書き保存中…');
 if(stopRequested)throw new Error('手動停止');
 setStatus('一時停止中｜通知カード '+done+'/'+total+' 件を確定。'+(saved?.confirmed===false?'保存完了は画面で確認してください。':'保存済み。')+'「再開」または②で続きから');
 return true;
}
async function saveCompletedCards(total,label){
 const run=readRun()||{};
 writeRun({...run,stage:'cards_building',paused:false,pauseStage:null,cardsCompletedAt:run.cardsCompletedAt||Date.now(),draftSaveState:'pending',updatedAt:Date.now()});
 await page.__MUMEI_PROFILE_CARD_RUN_STORE__?.flush?.();
 const saved=await saveOnce(label);
 if(saved===true||saved?.confirmed===true){
  const current=readRun()||run;
  writeRun({...current,stage:'complete',draftSaveState:'confirmed',updatedAt:Date.now()});
  await page.__MUMEI_PROFILE_CARD_RUN_STORE__?.flush?.();
  setStatus(run.magazineCardsOnly?'完了 ✅ 掲載者のURLカード '+total+'件（1人1件）'+(current.cardKeys?.some(card=>card.proof==='view-only-v1')?'｜作成元未確認のカードは一括削除不可':'')+(run.magazineSkipped?'｜非公開・対象外 '+run.magazineSkipped+'記事':''):'完了 ✅ 画像一覧 '+run.rows.length+'件 → 通知カード '+total+'件');
 }else setStatus('通知カード '+total+'件は貼付済み｜保存は未確認。「再開」で保存を確認できます');
 return saved;
}
async function collectMagazineCards(source,fetchPage,status=()=>{}){
 const key=magazineKey(source),seenKeys=new Set(),seenPeople=new Set(),rows=[];
 if(!key)throw new Error('マガジンURLを1つ入力してください');
 let total=null,skipped=0;
 for(let n=1;n<=100;n++){
  if(stopRequested)throw new Error('手動停止');
  status('マガジンの掲載記事を確認中｜'+n+'ページ');
  const data=await fetchPage(key,n);
  if(stopRequested)throw new Error('手動停止');
  if(!Array.isArray(data?.notes)||String(data.key)!==key)throw new Error('マガジンの掲載一覧を確認できません');
  const expected=Number(data.note_count);
  if(!Number.isSafeInteger(expected)||expected<0||total!==null&&expected!==total)throw new Error('マガジンの件数が変化しました。カードを貼らずに停止しました');
  total=expected;
  for(const raw of data.notes){
   const note=raw?.note||raw,handle=String(note?.user?.urlname||note?.author?.urlname||'').trim();
   const noteId=String(note?.key||'').trim().toLowerCase();
   if(!/^n[a-f0-9]{12}$/.test(noteId)||!/^[-_.a-z0-9]+$/i.test(handle)||seenKeys.has(noteId))throw new Error('掲載記事を一意に確認できません。カードは貼っていません');
   seenKeys.add(noteId);
   const account=handle.toLowerCase();
   if(note.status!=='published'){skipped++;continue}
   if(seenPeople.has(account))continue;
   const url='https://note.com/'+handle+'/n/'+noteId;
   const row={key:noteId,urlname:handle,url,creator:String(note.user?.nickname||note.author?.nickname||handle).trim()||handle,actorUrl:'https://note.com/'+handle,title:String(note.name||note.title||'').trim()};
   if(excludedCreator(row)){skipped++;continue}
   seenPeople.add(account);rows.push({...row,index:rows.length+1});
  }
  if(data.next_page===null&&data.last_page===true){
   if(seenKeys.size!==total)throw new Error('掲載記事の取得件数が一致しません。カードは貼っていません');
   if(!rows.length)throw new Error('カードを作成できる公開記事がありません');
   return {rows,skipped};
  }
  if(Number(data.next_page)!==n+1||!data.notes.length||seenKeys.size>=total)throw new Error('掲載記事の続きが確認できません。カードは貼っていません');
 }
 throw new Error('掲載記事の上限に達しました。カードは貼っていません');
}
async function withContestCardStore(view,callback){
 const articleKey=editorArticleKey(),initial=contestStore().read();
 const perform=async()=>{
  currentContestStore=page.__MUMEI_CREATE_CONTEST_STORE__();
  const base=contestStore();await base.hydrate();
  const current=()=>{
   requireThumbnailEditor();
   const run=base.read();
   if(findView()!==view||editorArticleKey()!==articleKey||!run||run.articleKey!==articleKey||run.createdAt!==initial?.createdAt||!contestModeActive())
    throw new Error('コンテストの対象記事または作成記録が変わりました');
   return run;
  };
  const cards={read:()=>current().contestCards,write:state=>{
   base.write({...current(),contestCards:state,contestCardProgress:Boolean(state&&(state.stage==='cards_building'||state.pendingCard)),updatedAt:Date.now()});
  },flush:()=>base.flush()};
  return callback(cards,current());
 };
 if(!page.navigator?.locks?.request)return perform();
 return page.navigator.locks.request('mumei-autumn-contest:'+articleKey,{ifAvailable:true},lock=>{
  if(!lock)throw new Error('同じ記事の貼り付けを別のタブで実行中です');
  return perform();
 });
}
function contestCardAnchor(view,items,anchor,selection){
 const receipts=new Map(items.map(item=>[String(item.id),item])),blocks=[];
 view.state.doc.forEach((node,pos)=>blocks.push({node,pos}));
 for(let i=0;i+1<blocks.length;i++){
  const {node}=blocks[i];
  if(node.type!==view.state.schema.nodes.image)continue;
  const receipt=receipts.get(String(node.attrs.id));
  if(!receipt)continue;
  // verifyContestPrefix has checked this receipt's image, divider, and any legacy labels.
  const first=blocks[receipt.layoutVersion===2?i:i-2],divider=blocks[i+1];
  const end=divider.pos+divider.node.nodeSize;
  if(anchor>first.pos&&anchor<end)return end;
  // A selected image or the first character of the legacy label can both map to
  // the same boundary as the end of the user's preceding paragraph.
  if(anchor===first.pos&&selection&&selection.from>=first.pos&&selection.from<end&&
     (selection.node===first.node||selection.$from?.depth>0))return end;
 }
 return anchor;
}
async function reconcileContestCards(view,store,run){
 if(!run||run.appendCardDeleteSavePending)return run;
 const rows=run.rows||[],records=run.cardKeys||[],pending=run.pendingCard;
 const embeds=embedNodes(view),visible=appendBatchCardHits(view,run,rows);
 const visibleKeys=new Set(visible.map(cardKey)),allKeys=new Set(embeds.map(cardKey));
 const nodeIds=new Set(embeds.map(hit=>String(hit.node.attrs?.id||'')).filter(Boolean));
 const kept=(key,nodeId)=>{
  if(visibleKeys.has(key))return true;
  if(!key||allKeys.has(key)||nodeId&&nodeIds.has(nodeId))throw new Error('保存済み通知カードの識別番号と本文が一致しません。カードを保持しました');
  return false;
 };
 // A restored draft can predate the native card receipts held in local storage.
 // Remove only absent receipts. An identical URL never proves an embed belongs to this run.
 const cardKeys=records.filter(record=>kept(record.key,record.nodeId));
 const pendingGone=pending?.receiptKey&&!kept(pending.receiptKey,pending.receiptNodeId);
 if(cardKeys.length!==records.length||pendingGone){
  run={...run,cardKeys,pendingCard:pendingGone?null:pending,stage:'cards_building'};
  store.write(run);await store.flush();
 }
 if(!run.pendingCard)return run;
 const row=rows.find(row=>norm(row.url)===norm(run.pendingCard.url));
 if(!row)throw new Error('中断した通知カードに対応する記事を確認できません');
 if(run.pendingCard.receiptKey){
  const hit=visible.find(hit=>cardKey(hit)===run.pendingCard.receiptKey);
  recordNativeCard(hit,row,{},store);await store.flush();
 }else if(await recoverEmptyMagazineCardAttempt(view,run,cardKeys.length,store)){
  await createNativeCard(view,row,run.pendingCard.pos,store);await store.flush();
 }
 return store.read();
}
async function pasteContestCards(view,store,images,tappedAnchor,selection=view.state.selection){
 let run=store.read();
 if(run?.appendCardDeleteSavePending)throw new Error('通知カード削除の保存を確認するため、もう一度「今回のカードだけ一括削除」を押してください');
 run=await reconcileContestCards(view,store,run);
 if(images.pending||images.contestImageUpgrade)throw new Error('作成中の画像を①または「再開」で確定してから、②を押してください');
 verifyContestPrefix(view,images.rows,images);
 const pasted=images.rows.slice(0,images.items.length);
 const rows=pasted.filter(row=>!(row.contestNumber===6&&row.key==='nb3f450df6d68')).map(row=>({
  index:row.index,contestNumber:row.contestNumber,key:row.key,url:row.url,creator:row.creator,urlname:row.urlname
 }));
 const skipped=pasted.length-rows.length,skipText=skipped?'｜No.6は記事非公開のためカード対象外':'';
 if(!rows.length)throw new Error('今回貼り付けた画像のうち、通知カードにできる記事がありません');
 if(!run)run={contestEdition:true,appendTagBatch:true,createdAt:images.createdAt,articleKey:images.articleKey,cardKeys:[],cardBaselineKeys:embedNodes(view).map(cardKey).filter(Boolean)};
 const allRows=images.rows.filter(row=>!(row.contestNumber===6&&row.key==='nb3f450df6d68'));
 if(run.rows?.some((old,i)=>old.key!==allRows[i]?.key||old.index!==allRows[i]?.index))throw new Error('カードを作成した参加順と今回の画像を照合できません');
 const catalog=(run.rows?.length||0)>rows.length?run.rows:rows;
 const order=new Map(catalog.map((row,i)=>[norm(row.url),i]));
 let hits=appendBatchCardHits(view,run,catalog);
 const byUrl=new Map(hits.map(hit=>[hit.targetUrl,cardKey(hit)]));
 if(hits.length!==run.cardKeys.length||byUrl.size!==hits.length||hits.some((hit,i)=>i&&order.get(hits[i-1].targetUrl)>=order.get(hit.targetUrl)))throw new Error('今回の通知カードの識別番号と参加順を照合できません。本文を保持しました');
 if(run.stage==='complete'&&rows.every(row=>byUrl.has(norm(row.url)))){
  setStatus('通知カード '+rows.length+'件は貼り付け済みです'+skipText);return;
 }
 if(!hits.length){
  if(selection?.$from?.doc&&!selection.$from.doc.eq(view.state.doc))throw new Error('本文が変わりました。カードを置く位置をもう一度タップしてください');
  run={...run,cardAnchorPos:contestCardAnchor(view,images.items,tappedAnchor,selection)};
 }
 const anchorDoc=view.state.doc;
 run={...run,rows:catalog,stage:'cards_building'};store.write(run);await store.flush();
 if(!view.state.doc.eq(anchorDoc))throw new Error('記録中に本文が変わりました。カードを置く位置を確認して②を押してください');
 // A missing middle card is inserted between surviving receipts, without moving either.
 let insertPos=hits[0]?.pos??run.cardAnchorPos??tappedAnchor;
 for(let i=0;i<rows.length;i++){
  if(stopRequested||cardPauseRequested)break;
  const row=rows[i],key=byUrl.get(norm(row.url));
  if(key){
   const existing=embedNodes(view).find(hit=>cardKey(hit)===key&&genuineCard(hit,row.url));
   if(!existing)throw new Error('途中で通知カードの位置が変わりました。②で続けられます');
   insertPos=existing.pos+existing.node.nodeSize;continue;
  }
  const started=Date.now();
  setStatus('② 秋の陣 '+(i+1)+'/'+rows.length+'｜No.'+row.contestNumber+' '+row.creator+skipText);
  const made=await createNativeCard(view,row,insertPos,store);insertPos=made.nextPos;
  await store.flush();
  if(i+1<rows.length){
   await waitCardDelay(Math.max(0,CARD_GAP_FAST-(Date.now()-started)));
   if(CARD_BLOCK_PAUSE>0&&(i+1)%10===0)await waitCardDelay(CARD_BLOCK_PAUSE);
  }
 }
 run=store.read();hits=appendBatchCardHits(view,run,catalog);
 const requestedUrls=new Set(rows.map(row=>norm(row.url))),present=hits.filter(hit=>requestedUrls.has(hit.targetUrl));
 const all=present.length===rows.length;
 if(run.cardKeys.length!==hits.length||hits.some((hit,i)=>i&&order.get(hits[i-1].targetUrl)>=order.get(hit.targetUrl)))throw new Error('今回の通知カードを照合できません。再開時に確認します');
 const result=await saveNativeDraftOnce('秋の陣 通知カード '+present.length+'/'+rows.length+'件｜下書き保存中…');
 const saved=result===true||result?.confirmed===true;
 store.write({...store.read(),stage:all&&saved&&rows.length===catalog.length?'complete':'cards_building',draftSaveState:saved?'confirmed':'pending'});await store.flush();
 setStatus((all?'通知カード '+hits.length+'件を貼り付け完了':'通知カード '+present.length+'/'+rows.length+'件で一時停止。②で再開できます')+skipText+(saved?'｜下書き保存済み':'｜下書きの保存を確認してください'));
}

async function createCardsAtTap({resume=false,magazineSource=null,clickedAnchor=null}={}){
 if(actionBlocked())return;magazineResumeWork=null;busy=true;stopRequested=false;cardPauseRequested=false;cardRunActive=true;update();
 await keepAwake();
 try{
  const view=findView();if(!view)throw new Error('note本文編集欄を取得できません');
  const anchors={tappedAnchor:clickedAnchor?.view===view&&clickedAnchor.doc===view.state.doc?clickedAnchor.pos:notificationCardAnchorFromSelection(view),selection:view.state.selection};
  await page.__MUMEI_PROFILE_CARD_RUN_STORE__?.hydrate?.();
  if(stopRequested)throw new Error('手動停止');
  if(magazineSource!==null){
   const articleKey=editorArticleKey(),previous=readRun(),key=magazineKey(magazineSource);
   if(!articleKey)throw new Error('下書きを保存して編集画面を開き直してください');
   if(previous?.articleKey&&previous.articleKey!==articleKey)throw new Error('別の記事の保存記録です');
   const same=previous?.magazineCardsOnly&&magazineKey(previous.sources)===key;
   if(previous?.magazineCardsOnly&&previous.clearSavePending)throw new Error('削除の下書き保存を確認し、「今回のカードだけ一括削除」を押してから貼り付けてください');
   if((previous?.pendingCard&&(!same||previous.awaitingInsertion))||previous?.clearSavePending)throw new Error('現在のカードまたは削除の結果を先に確認してください');
   if(!same||previous.awaitingInsertion){
    if((previous&&!previous.awaitingInsertion)||Object.values(trackedContentCount(view)).some(Boolean))throw new Error('作成中または作成済みの内容があります。再開するか「今回分を全削除」を使ってください');
    const priorDoc=view.state.doc;
    const {rows,skipped}=await collectMagazineCards(magazineSource,async(key,n)=>(await xhrJSON('https://note.com/api/v1/magazines/'+encodeURIComponent(key)+'/notes?page='+n+'&limit=100'))?.data,setStatus);
    if(stopRequested||view!==findView()||articleKey!==editorArticleKey()||view.state.doc!==priorDoc)throw new Error('編集画面が変わったためカードを貼らずに停止しました');
    const existing=embedNodes(view);
    const existingArticleKeys=new Set(existing.map(hit=>{
     const raw=cardUrl(hit);return noteKey(raw)||String(raw||'').match(/^https:\/\/note\.com\/embed\/notes\/(n[a-f0-9]{12})(?:[/?#]|$)/i)?.[1];
    }).filter(Boolean));
    if(rows.some(row=>existingArticleKeys.has(row.key)))throw new Error('この下書きには同じ記事のカードがすでにあります。既存のカードは保持しています');
    const now=Date.now();
    writeRun({version:VERSION,articleKey,items:[],cardKeys:[],sectionHeadings:[],rows,
     contentBaselineNodes:originalTextBlocks(view),cardBaselineKeys:existing.map(cardKey).filter(Boolean),
     cardBaselineNodes:existing.map(hit=>({key:cardKey(hit),json:hit.node.toJSON?.()})),
     imageBaselineRecords:imageNodes(view).map(hit=>({id:String(hit.node.attrs?.id||''),src:String(hit.node.attrs?.src||''),link:String(hit.node.attrs?.link||'')})),
     magazineCardsOnly:true,magazineCardProof:1,magazineSkipped:skipped,sources:magazineSource,mode:'all',count:rows.length,createdAt:now,updatedAt:now,
     stage:'images_ready',cardAnchorPos:anchors.tappedAnchor,paused:false,pauseStage:null});
    await page.__MUMEI_PROFILE_CARD_RUN_STORE__?.flush?.();
    resume=true;
   }
  }
  if(readRun()?.pendingTagAppend){setStatus('今回分の画像はまだ0件です');return}
  const savedPlan=await qualityMigrateKnown(readRun());
  if(qualityHoldApplies(savedPlan))await qualityBlock(savedPlan.qualityHold);
  if(savedPlan?.articleKey===editorArticleKey()&&!savedPlan.gallery126&&Array.isArray(savedPlan.rows)){
   const existingUrls=savedPlan.rows.some(excludedCreator)?generatedCardHits(view,savedPlan,savedPlan.rows).map(hit=>hit.targetUrl):[];
   const selected=excludePendingCreatorRows(savedPlan.rows,savedPlan,existingUrls);
   if(selected!==savedPlan.rows){if(savedPlan.preparedArchive)throw new Error('ZIPに除外対象が含まれます。元の並びを保持しました');writeRun({...savedPlan,rows:selected,updatedAt:Date.now()});await page.__MUMEI_PROFILE_CARD_RUN_STORE__?.flush?.();}
  }
  await page.__MUMEI_PROFILE_CARD_ENSURE_CARDS_READY__?.(view,anchors);
  const tappedAnchor=anchors.tappedAnchor;
  if(stopRequested)throw new Error('手動停止');
  let run=readRun(),rows=Array.isArray(run?.rows)?run.rows.filter(row=>!row.profileOnly):[];
  if(run?.appendCardDeleteSavePending){throw Error('カード削除済みの場合は一時保存後、次の履歴から開始してください。②で前回のカードを再作成しません')}
  if(run?.preparedArchive){
   const imagePatch=preparedImageProgress(view,run);if(imagePatch){writeRun({...run,...imagePatch});await page.__MUMEI_PROFILE_CARD_RUN_STORE__?.flush?.();run=readRun()||run;}
   const hits=resolveOwnedImageHits(view).sort((a,b)=>a.pos-b.pos);
   if(hits.length!==rows.length||hits.some((hit,i)=>norm(hit.node.attrs.link)!==norm(rows[i].url)||!preparedCaptionMatches(hit.node.textContent,rows[i].preparedCaption)))
    throw new Error('ZIPと本文の画像順・リンク・名前が一致しません。先に画像を確認してください');
   run=await reconcilePreparedProgress(view,'cards');
  }
  if(run?.appendTagBatch){
   if(run.appendCardDeleteSavePending)throw new Error('通知カード削除の保存を確認するため、もう一度「今回のカードだけ一括削除」を押してください');
   const inserted=new Set(resolveOwnedImageHits(view).map(hit=>norm(hit.node.attrs?.link)));
   rows=rows.filter(row=>inserted.has(norm(row.url)));
   if(!rows.length)throw new Error('今回貼り付けた紹介画像がまだありません。先に①で画像を貼ってください');
  }
  const preservedCards=[...resolveOwnedCardHits(view),...(rows.some(excludedCreator)?generatedCardHits(view,run,run.rows):[])];
  rows=rows.filter(row=>!excludedCreator(row)||preservedCards.some(hit=>genuineCard(hit,row.url)));
  if(!run||!rows.length)throw new Error('先に紹介する記事を読み込んでください');
  if(run.articleKey!==editorArticleKey())throw new Error('別の記事の保存記録です');

  if(run.cardAnchorPos==null||run.cardAnchorPos===''||!Number.isFinite(Number(run.cardAnchorPos)))run={...run,cardAnchorPos:tappedAnchor};
  run=await reconcileCompletedCards(view,run,rows);

  let existing=resolveOwnedCardHits(view).sort((a,b)=>a.pos-b.pos);
  if(existing.length>rows.length||existing.some((hit,index)=>!genuineCard(hit,rows[index]?.url)))throw new Error('保存済みカードの途中に欠落または順序の違いがあります。今あるカードは保持しました');
  let done=Math.min(existing.length,rows.length);
  for(let index=0;index<done;index++)await qualityGate(rows[index],null,'cards');

  // With no completed/in-flight cards, a new tap starts at the current cursor.
  // Completed or uncertain conversions keep their saved position for recovery.
  if(!done&&!run.pendingCard&&!resume)run={...run,cardAnchorPos:tappedAnchor};

  if(done>=rows.length){
   if(run.stage==='complete'&&run.draftSaveState==='confirmed'){
    setStatus('通知カードはすでに '+done+'/'+rows.length+' 件あります ✅');
   }else await saveCompletedCards(rows.length,'通知カードは作成済み｜下書き保存を再確認中…');
   return
  }

  // 初回だけ本文タップ位置。途中再開は最後に作れたカードの直後から続行。
  let insertPos;
  if(done>0){
   const last=existing[done-1];
   insertPos=last.pos+last.node.nodeSize
  }else if(run.cardAnchorPos!=null&&run.cardAnchorPos!==''&&Number.isFinite(Number(run.cardAnchorPos))){
   insertPos=Math.min(Number(run.cardAnchorPos),view.state.doc.content.size)
  }else{
   insertPos=tappedAnchor
  }

  const existingRecs=Array.isArray(run.cardKeys)?run.cardKeys:[];
  writeRun({...run,stage:'cards_building',paused:false,pauseStage:null,cardAnchorPos:cardAnchor(run,insertPos,view),cardKeys:existingRecs,updatedAt:Date.now()});
  await page.__MUMEI_PROFILE_CARD_RUN_STORE__?.flush?.();
  let cardGapMs=CARD_GAP_FAST;
  setStatus('② 通知カードの続き｜'+done+'/'+rows.length+' 件済み');

  for(let i=done;i<rows.length;i++){
   if(stopRequested)throw new Error('手動停止');
   if(await pauseCardsAtBoundary(i,rows.length))return;
   const row=rows[i];
   let made=null;
   setStatus('② 正規通知カード '+(i+1)+'/'+rows.length+'｜'+row.creator+'｜待機 '+(cardGapMs/1000).toFixed(1)+'秒');
   const cardStartedAt=Date.now();
   made=await createNativeCard(view,row,insertPos);
   insertPos=made.nextPos;
   await page.__MUMEI_PROFILE_CARD_RUN_STORE__?.flush?.();
   if(await pauseCardsAtBoundary(i+1,rows.length))return;
   if(i+1<rows.length){
    const remainingGapMs=Math.max(0,cardGapMs-(Date.now()-cardStartedAt));
    if(remainingGapMs>0)await waitCardDelay(remainingGapMs);
   }
   if(await pauseCardsAtBoundary(i+1,rows.length))return;

   if(CARD_BLOCK_PAUSE>0&&(i+1)%10===0&&i+1<rows.length){
    setStatus('② 正規通知カード '+(i+1)+'/'+rows.length+'｜403回避 '+(CARD_BLOCK_PAUSE/1000).toFixed(1)+'秒休止');
    await waitCardDelay(CARD_BLOCK_PAUSE);
    if(await pauseCardsAtBoundary(i+1,rows.length))return;
   }
  }

  assertUniqueGeneratedCards(view,readRun()||run,rows);

  const actualCards=resolveOwnedCardHits(view).length;
  if(actualCards!==rows.length)throw new Error('通知カード実数 '+actualCards+'/'+rows.length+'｜不足を検出。もう一度②を押せば続きから再開します');
  await saveCompletedCards(rows.length,'② 正規通知カード '+rows.length+'/'+rows.length+' 完了｜最終保存中…');
 }catch(e){
  setStatus('通知カード停止：'+(e?.message||String(e))+'｜完成分は保持。もう一度②で続きから再開できます',true)
 }finally{cardRunActive=false;await releaseAwake();busy=false;update()}
}

async function bulkDelete(){
 if(actionBlocked())return;busy=true;stopRequested=true;update();
 try{
  const removed=await deleteNotificationCards({confirm:true,save:true});
  if(removed&&typeof removed==='object'){
   const detail=removed.missing?'｜すでに見当たらない '+removed.missing+'件':'';
   if(removed.deletionComplete)setStatus('カード削除済み｜noteの一時保存を確認後、次の「履歴から開始」へ。再削除不要'+detail,true);
   else if(removed.saveRecovered)setStatus('カード削除・保存確認完了｜次の追加へ進めます');
   else if(removed.savePending)setStatus('今回のURLカード削除｜noteの下書き保存が未確認です。確認後、必要ならもう一度「今回のカードだけ一括削除」'+detail,true);
   else setStatus((removed.removedCards?'今回のURLカード '+removed.removedCards+'件を一括削除・下書き保存済み':'削除対象のURLカードはありません')+'｜元のカード・本文・画像は保持'+detail);
  }else if(removed!==null)setStatus(removed?'正規通知カード '+removed+'件を一括削除しました ✅ 紹介画像は保持':'この本文に削除対象の通知カードはありません｜画像・プロフィールは保持')
 }catch(e){setStatus('通知カード一括削除停止：'+(e?.message||String(e)),true)}
 finally{busy=false;stopRequested=false;update()}
}
function resetFields(){
 const p=document.getElementById(PANEL);if(!p)return;
 p.querySelector('[data-sources]').value='';
 p.querySelector('[data-mode]').value='number';
 p.querySelector('[data-count]').value='200';
 const sm=p.querySelector('[data-special-mode]'),sc=p.querySelector('[data-special-count]');
 if(sm)sm.value='number';if(sc)sc.value='200';
 p.querySelectorAll('button[data-special-tag]').forEach(x=>x.classList.add('on'));
 p.querySelectorAll('button[data-choice]').forEach(x=>x.classList.toggle('on',x.dataset.choice==='latest'));
 applyAmountMode();applySpecialAmountMode();applyMagazineMode()
}

async function startFreshFromScratch(){
 if(actionBlocked())return;
 const noteId=editorArticleKey();
 if(!noteId){setStatus('下書きを保存して編集画面を開き直してから実行してください',true);return}
 // The selected inputs and content mode stay intact. This operation must not
 // infer ownership from appearance or delete any content outside the run log.
 await page.__MUMEI_PROFILE_CARD_RUN_STORE__?.hydrate?.();
 const previous=readRun();
 if(previous?.articleKey&&previous.articleKey!==noteId){
  setStatus('別の記事の記録があります。本文と記録を保持して停止しました',true);return;
 }
 const isGallery=previous?.gallery126===true,isLikes=previous?.likesHistoryFix230===true&&!isGallery;
 if(previous?.purchasedReview||isGallery){
  setStatus(isGallery?'ギャラリー版はこのボタンの対象外です。本文と保存記録を保持しました':'購入記事紹介は専用のやり直し処理が必要です。本文を保持しました',true);return;
 }
 if(!page.confirm('今回の極薄サムネを最初から作り直します。\n今回分と確認できる画像・紹介文・通知カード・区切り線だけを削除します。元の記事本文や手動で貼ったものは消しません。\n削除できないものがあれば停止します。実行しますか？'))return;
 busy=true;stopRequested=true;update();
 let ready=false,freshAnchor=null,cleared={removedCards:0,removedImages:0,removedHeadings:0,removedActivities:0,removedDividers:0};
 try{
  const view=findView();if(!view)throw new Error('note本文編集欄を取得できません');
  if(previous){
   const candidates=[
    Number(previous.imageAnchorPos),
    ...resolveOwnedImageHits(view).map(hit=>hit.pos),
    ...resolveOwnedHeadingHits(view).map(hit=>hit.pos),
    ...resolveOwnedActivityHits(view).map(hit=>hit.pos)
   ].filter(value=>Number.isFinite(value)&&value>=0&&value<=view.state.doc.content.size);
   freshAnchor=candidates.length?Math.min(...candidates):cardAnchorFromSelection(view);
   cleared=await deleteAllGenerated({save:false});
   if(readRun()!==null)throw new Error('前回の作成記録が残っています。二重作成防止のため中止しました');
  }else freshAnchor=cardAnchorFromSelection(view);
  // Old hashtag scan checkpoints must not influence the new source ordering.
  writeJSONKey(MIXED_TAG_SCAN_PREFIX+noteId,null);
  if(previous){
   const saved=await saveOnce('今回分を整理｜新規作成前に下書き保存中…');
   const confirmed=saved===true||saved?.confirmed===true;
   if(!confirmed){
    setStatus('今回分を削除｜下書きの保存完了を画面で確認し、「① 画像を貼る」から開始してください。重複を避けるため自動開始しません',true);
    return;
   }
  }
  ready=true;
  setStatus('今回分 '+cleared.removedImages+'画像・'+cleared.removedActivities+'紹介文・'+cleared.removedCards+'カードを整理｜新規取得からやり直します');
 }catch(error){
  setStatus('最初からやり直しを停止：'+(error?.message||String(error))+'｜確認できないものは削除せず、元本文を守ります',true);
 }finally{busy=false;stopRequested=false;update()}
 if(!ready)return;
 if(isLikes){window.dispatchEvent(new Event('mumei-profile-card-start'));return}
 return createImageList({special:Boolean(previous?.special),workmom:Boolean(previous?.workmom),parenting:Boolean(previous?.parenting),freshAnchor,useListedArticles:previous?.choice==='magazine-articles'});
}

async function resetAll(){
 if(actionBlocked())return;
 if(contestModeActive()){setStatus('秋の陣の画像は保持します。通知カードの削除は「今回のカードだけ一括削除」を押してください');return}
 if(!page.confirm(readRun()?.magazineCardsOnly?'【確認 1/2】今回貼ったURLカードだけを削除します。元のカード・本文・画像は残します。続けますか？':'【確認 1/2】今回作った紹介画像・紹介文・通知カード・区切り線を削除します。続けますか？'))return;
 if(!page.confirm('【最終確認 2/2】今回分の全削除を本当に実行しますか？\n元の本文と手動で追加した内容は保持します。キャンセルすると何も削除しません。'))return;
 if(actionBlocked())return;
 busy=true;stopRequested=true;update();
 try{
  const result=await deleteAllGenerated();
  if(result.savePending)setStatus('本文から削除済み｜画像 '+result.removedImages+'・紹介文 '+result.removedActivities+'・カード '+result.removedCards+'件｜noteの一時保存を確認してください'+(result.saveError?'｜'+result.saveError:''),true);
  else if(result.magazineCardsOnly)setStatus('今回のURLカード '+result.removedCards+'件を整理｜元のカード・本文・画像は保持');
  else{
   const detail='画像 '+result.removedImages+'・通知 '+result.removedCards+'・紹介文 '+result.removedActivities+'・見出し '+result.removedHeadings+'・区切り線 '+result.removedDividers;
   const resumeHint=result.refreshTagScan?'｜旧版のタグ結果を再照合します。位置をタップして「再開」':result.prepared?'｜取得済み。位置をタップして「再開」':'';
   setStatus((result.uncertain?'確認できた今回分を削除｜確認外 '+result.uncertain+'件':'今回分を整理しました')+'｜'+detail+resumeHint,Boolean(result.uncertain));
  }
  return result;
 }catch(e){setStatus('全削除を安全停止：'+String(e?.message||e).slice(0,180),true)}
 finally{busy=false;stopRequested=false;update()}
}
// Recovery after a manual clear. Never edit or delete any note article node.
async function resetRecordsOnly(){
 if(actionBlocked())return;
 busy=true;stopRequested=true;update();
 try{
  await Promise.all([page.__MUMEI_PROFILE_CARD_RUN_STORE__?.hydrate?.(),page.__MUMEI_PROFILE_CARD_PREP_STORE__?.hydrate?.()]);
  const articleKey=editorArticleKey(),run=readRun();
  if(!articleKey)throw new Error('下書きを保存して編集画面を開き直してください');
  if(run?.articleKey&&run.articleKey!==articleKey)throw new Error('別の記事の保存記録です。誤初期化を停止しました');
  // This button is intentionally metadata-only. Do not inspect or manipulate
  // stale ProseMirror positions, which change after hand deletion.
  if(!page.confirm('本文を一切操作せず、この記事の極薄サム作成途中記録だけを初期化します。手動で削除したことを確認してください。実行しますか？'))return;
  leaveContestMode();
  preparedFiles.clear();
  writeRun(null);
  await page.__MUMEI_PROFILE_CARD_RUN_STORE__?.flush?.();
  // Keep pre-fetched likes and hashtag scans; only reset editor paste state.
  setStatus('貼り付け記録だけ初期化 ✅ 取得済みの人物情報は保持。本文は変更していません');
 }catch(error){setStatus('記録の初期化停止：'+(error?.message||String(error)).slice(0,180),true)}
 finally{busy=false;stopRequested=false;update()}
}
page.__MUMEI_PROFILE_CARD_RESET_RECORDS__=resetRecordsOnly;
function stop(){stopRequested=true;cardWaitWake?.();abortActiveRequests();const scan=readScan();if(scan)writeScan({...scan,active:false,updatedAt:Date.now()});window.dispatchEvent(new Event('mumei-profile-card-stop'));setStatus('停止しました｜途中保存は保持。自動再開もしません')}
function update(){
 const p=document.getElementById(PANEL);if(!p)return;
 const deleteControl=p.querySelector?.('[data-a="delete"]');
 if(deleteControl){const label=contestModeActive()||readRun()?.magazineCardsOnly||readRun()?.preparedArchive?'今回のカードだけ一括削除':'通知カードだけ削除（画像は残す）';if(deleteControl.textContent!==label)deleteControl.textContent=label;}
 p.querySelectorAll('textarea,input,select,button').forEach(x=>{
  if(x.dataset.a==='pause'||x.dataset.galleryAction==='pause'){
   x.disabled=false;
   const active=busy||fixedRunBusy(),requested=cardPauseRequested||imagePauseRequested||page.__MUMEI_PROFILE_CARD_FIXED_PAUSE_REQUESTED__?.();
   x.textContent=active&&requested?'一時停止受付中…':!active&&(readRun()?.paused||readMagazineMemberScan()?.paused)?'一時停止中':'一時停止';
   return;
  }
  if(x.dataset.a==='stop'||x.dataset.ui||x.matches?.('[data-special-count]'))return;
  x.disabled=busy||fixedRunBusy()
 })
}
window.addEventListener('mumei-profile-card-fixed-state',update);
function saveUiState(extra={}){const cur=inputValues(false),old=getPrefs();setPrefs({...old,...cur,...extra})}
function applyAmountMode(){
 const p=document.getElementById(PANEL),sel=p?.querySelector('[data-mode]'),num=p?.querySelector('[data-count]');
 if(num)num.style.display=sel?.value==='all'?'none':'block'
}
function applyMagazineMode(){
 const panel=document.getElementById(PANEL);if(!panel)return;
 const sources=panel.querySelector('[data-sources]')?.value,kind=listedArticleSourceKind(sources),route=resolveArticleSelection(sources,getPrefs());
 const explicit=Boolean(route.explicitMagazine||route.listedTags),choice=route.magazineChoice,members=choice==='magazine-members';
 panel.classList.toggle('magazine-source',Boolean(choice));
 panel.classList.toggle('listing-choice-active',Boolean(explicit||choice));
 panel.classList.toggle('explicit-listing',explicit);
 const option=panel.querySelector('[data-article-selection="listed"]');
 if(option){option.hidden=!kind;option.classList.toggle('on',explicit);option.setAttribute('aria-pressed',String(explicit));}
 panel.querySelector('[data-a="images"]').textContent=members?'① 参加者を貼る':route.listedTags?'① 未掲載の記事を追加':choice||explicit?'① 掲載記事を貼る':'① 画像を貼る';
 panel.querySelector('[data-a="magazine-articles"]').hidden=!members;
 const cardsOnly=panel.querySelector('[data-a="magazine-cards-only"]');
 if(cardsOnly)cardsOnly.hidden=kind!=='magazine'||parseUnifiedSources(sources).length!==1;
 panel.querySelector('[data-amount-hint]').textContent=members?'本人を除く'+SELECT_MAGAZINE_MEMBERS.length+'人｜最新1記事。最新がなければ固定':route.listedTags?'掲載済みの記事はスキップします。②で今回追加した分のカードを貼れます。':explicit?'掲載記事をそのまま使用｜紹介内容は別に選択':choice?'掲載順に全記事｜同じ著者の別記事も対象｜プロフィール付き':'指定件数＋最後に「実績の算数」1件（件数外）';
}
function applySpecialAmountMode(){
 const p=document.getElementById(PANEL),sel=p?.querySelector('[data-special-mode]'),num=p?.querySelector('[data-special-count]');
 if(num)num.style.display=sel?.value==='all'?'none':'block'
}
function applyWorkmomAmountMode(){
 const p=document.getElementById(PANEL),sel=p?.querySelector('[data-workmom-mode]'),num=p?.querySelector('[data-workmom-count]');
 if(num)num.style.display=sel?.value==='all'?'none':'block'
}
function applyParentingAmountMode(){
 const p=document.getElementById(PANEL),sel=p?.querySelector('[data-parenting-mode]'),num=p?.querySelector('[data-parenting-count]');
 if(num)num.style.display=sel?.value==='all'?'none':'block'
}
function announcePanelReady(){window.dispatchEvent(new window.Event('mumei-profile-card-panel-ready'))}
function setCollapsed(on){
 const p=document.getElementById(PANEL);if(!p)return;
 p.classList.toggle('collapsed',Boolean(on));p.classList.remove('tiny');
 saveUiState({collapsed:Boolean(on),tiny:false});
 if(!on)announcePanelReady()
}
function positionPanelAt(el,left,top){
 el.style.left=Math.max(4,Math.min(innerWidth-el.offsetWidth-4,left))+'px';
 el.style.top=Math.max(24,Math.min(innerHeight-el.offsetHeight-4,top))+'px';
 el.style.right='auto';
}
function setTiny(on){
 const panel=document.getElementById(PANEL),mini=document.getElementById(PANEL+'-mini');if(!panel||!mini)return;
 const from=on?panel:mini,to=on?mini:panel,rect=from.getBoundingClientRect();
 panel.classList.toggle('tiny',Boolean(on));panel.classList.remove('collapsed');
 mini.style.display=on?'flex':'none';
 positionPanelAt(to,rect.left,rect.top);
 saveUiState({tiny:Boolean(on),collapsed:false});
 if(!on)announcePanelReady()
}
function restorePos(el){
 try{
  const saved=JSON.parse(localStorage.getItem(POS)||'null');
  if(!Number.isFinite(saved?.left)||!Number.isFinite(saved?.top))return;
  // The old launcher also saved its automatic top-right position on expansion.
  const rightMargin=innerWidth-saved.left;
  const oldDefault=[76,80].includes(saved.top)&&[36,39,46,112,120,136,144].some(x=>Math.abs(x-rightMargin)<=2);
  if(!saved.userPlaced&&oldDefault&&window.matchMedia?.('(max-width: 820px), (pointer: coarse)').matches)return;
  positionPanelAt(el,saved.left,saved.top);
 }catch{}
}
function savePos(el){
 try{const {left,top}=el.getBoundingClientRect();localStorage.setItem(POS,JSON.stringify({left:Math.round(left),top:Math.round(top),userPlaced:true}))}catch{}
}
function bindLongDrag(handle,panel){
 if(!handle||!panel)return;
 let pid=null,startX=0,startY=0,baseL=0,baseT=0;
 const clear=()=>{clearTimeout(longTimer);longTimer=0};
 handle.addEventListener('pointerdown',e=>{
  if(e.button!==undefined&&e.button!==0)return;
  pid=e.pointerId;dragging=false;startX=e.clientX;startY=e.clientY;
  const r=panel.getBoundingClientRect();baseL=r.left;baseT=r.top;clear();
  longTimer=setTimeout(()=>{dragging=true;try{handle.setPointerCapture(pid)}catch{}},420)
 });
 handle.addEventListener('pointermove',e=>{
  if(!dragging||e.pointerId!==pid)return;e.preventDefault();
  const l=Math.max(4,Math.min(innerWidth-panel.offsetWidth-4,baseL+e.clientX-startX));
  const t=Math.max(4,Math.min(innerHeight-panel.offsetHeight-4,baseT+e.clientY-startY));
  panel.style.left=l+'px';panel.style.top=t+'px';panel.style.right='auto'
 });
 const end=e=>{clear();if(dragging){e.preventDefault();savePos(panel);suppressClickUntil=Date.now()+650}dragging=false;pid=null};
 handle.addEventListener('pointerup',end);handle.addEventListener('pointercancel',end)
}
function bindDirectDrag(handle,panel){
 if(!handle||!panel)return;
 let pid=null,startX=0,startY=0,baseL=0,baseT=0,moved=false;
 handle.addEventListener('pointerdown',e=>{
  if(e.button!==undefined&&e.button!==0)return;
  e.preventDefault();e.stopPropagation();
  pid=e.pointerId;startX=e.clientX;startY=e.clientY;moved=false;
  const r=panel.getBoundingClientRect();baseL=r.left;baseT=r.top;
  try{handle.setPointerCapture(pid)}catch{}
 });
 handle.addEventListener('pointermove',e=>{
  if(pid==null||e.pointerId!==pid)return;
  const dx=e.clientX-startX,dy=e.clientY-startY;
  if(!moved&&Math.hypot(dx,dy)<3)return;
  moved=true;e.preventDefault();e.stopPropagation();
  const l=Math.max(4,Math.min(innerWidth-panel.offsetWidth-4,baseL+dx));
  const t=Math.max(24,Math.min(innerHeight-panel.offsetHeight-4,baseT+dy));
  panel.style.left=l+'px';panel.style.top=t+'px';panel.style.right='auto'
 });
 const end=e=>{
  if(pid==null||e.pointerId!==pid)return;
  if(moved){e.preventDefault();e.stopPropagation();savePos(panel);suppressClickUntil=Date.now()+300}
  pid=null;moved=false
 };
 handle.addEventListener('pointerup',end);handle.addEventListener('pointercancel',end)
}
function escAttr(v){return String(v||'').replace(/&/g,'&amp;').replace(/"/g,'&quot;').replace(/</g,'&lt;')}
let mountedPanel=null,mountedPanelBody=null,stopDelegationBound=false;
function restorePanel(){
 if(!syncThumbnailPanelAccess())return;
 const current=document.getElementById(PANEL);
 const broken=current&&(current!==mountedPanel||current.querySelector('.body')!==mountedPanelBody||!document.getElementById(PANEL+'-mini')||['[data-sources]','[data-mode]','[data-count]','[data-a="images"]','[data-a="magazine-articles"]','[data-choice="oldest"]','[data-choice="fixed"]','[data-choice="latest"]','[data-choice="pinned"]'].some(selector=>!current.querySelector(selector)));
 if(!broken){mount();return;}
 const selectors=['[data-sources]','[data-mode]','[data-count]','[data-presentation-size]','[data-presentation-content]'];
 const fields=selectors.map(selector=>({selector,element:current.querySelector(selector)})).filter(item=>item.element).map(item=>({selector:item.selector,value:item.element.value}));
 const choice=current.querySelector('[data-choice].on')?.dataset.choice,active=document.activeElement,focused=selectors.find(selector=>current.querySelector(selector)===active);
 const caret=focused&&typeof active.selectionStart==='number'?{start:active.selectionStart,end:active.selectionEnd,direction:active.selectionDirection}:null;
 const wasTiny=current.classList.contains('tiny'),wasCollapsed=current.classList.contains('collapsed'),position=current.style.cssText;
 current.remove();mount();
 const restored=document.getElementById(PANEL);if(!restored)return;
 for(const field of fields){const control=restored.querySelector(field.selector);if(control)control.value=field.value;}
 if(choice&&restored.querySelector('[data-choice="'+choice+'"]'))restored.querySelectorAll('[data-choice]').forEach(button=>button.classList.toggle('on',button.dataset.choice===choice));
 restored.classList.toggle('tiny',wasTiny);restored.classList.toggle('collapsed',wasCollapsed);if(position)restored.style.cssText=position;
 const mini=document.getElementById(PANEL+'-mini');if(mini)mini.style.display=wasTiny?'flex':'none';
 applyAmountMode();applyMagazineMode();
 if(focused){const control=restored.querySelector(focused);control?.focus?.({preventScroll:true});if(caret)try{control.setSelectionRange(caret.start,caret.end,caret.direction)}catch{}}
}
page.__MUMEI_PROFILE_CARD_RESTORE_PANEL__=restorePanel;
page.__MUMEI_PROFILE_CARD_REFRESH_UI__=update;
function bindPanelInputEvents(panel){
 const controlFor=event=>{const control=event.target?.closest?.('textarea,input,select,button,summary');return control&&panel.contains(control)?control:null};
 const down=event=>{
  const control=controlFor(event);if(!control)return;
  event.stopPropagation();
  // Text fields keep native caret placement and mobile keyboard. Delegation
  // also covers action buttons cloned or added after the panel has mounted.
  if(event.type==='mousedown'&&control.matches('button'))event.preventDefault();
  if(control.matches('textarea,input')&&!control.disabled&&!control.readOnly&&document.activeElement!==control)control.focus({preventScroll:true});
 };
 panel.addEventListener('pointerdown',down);
 panel.addEventListener('mousedown',down);
 panel.addEventListener('touchstart',down,{passive:true});
 panel.addEventListener('click',event=>{
  const control=controlFor(event);if(!control)return;
  event.stopPropagation();
  if(control.matches('button'))event.preventDefault();
 });
 for(const type of ['keydown','keypress','keyup','paste','cut','copy'])panel.addEventListener(type,event=>{
  const control=controlFor(event);if(control?.matches('textarea,input,select'))event.stopPropagation();
 });
}
function mount(){
 if(!thumbnailEditorAvailable())return;
 if(!document.body||document.getElementById(PANEL))return;
 const g=getPrefs(),p=document.createElement('div');p.id=PANEL;
 let showLegacy=false;try{showLegacy=localStorage.getItem("mumei-thumbnail-legacy-panel")==="1"}catch{}
 p.classList.toggle("zip-first",!showLegacy);
 p.innerHTML=`
 <style>
 #${PANEL}{position:fixed;right:4px;top:76px;z-index:2147483647;width:min(132px,calc(100vw - 8px));padding:3px;border:1px solid #365b70;border-radius:8px;background:#07131d;color:#edf8ff;box-shadow:0 6px 16px #0008;font:7.2px/1.18 system-ui;max-height:52vh}
 #${PANEL}[data-mumei-auth-suspended],#${PANEL}-mini[data-mumei-auth-suspended]{display:none!important}
 #${PANEL}.tiny{display:none}#${PANEL}.collapsed .body{display:none}#${PANEL}.collapsed{width:108px;padding:3px}
 #${PANEL}.magazine-source .amount:not(.presentation),#${PANEL}.magazine-source:not(.explicit-listing) .presentation,#${PANEL}.magazine-source:not(.explicit-listing) [data-presentation-hint]{display:none}
 #${PANEL} [data-article-selection="listed"]{width:100%;margin-top:2px}
 #${PANEL} [data-article-selection="listed"].on{background:#145c73;border-color:#63d7f1}
 #${PANEL}.listing-choice-active [data-choice].on{background:#102b3b;border-color:#3b6378}
 #${PANEL} [data-a="magazine-articles"]{width:100%;margin-top:2px}
 #${PANEL} .dragbar{position:absolute;left:0;right:0;top:-15px;height:15px;border:1px solid #365b70;border-bottom:0;border-radius:7px 7px 0 0;background:#0a2938;color:#c9f4ff;display:flex;align-items:center;justify-content:center;font-weight:900;font-size:6.4px;letter-spacing:.05em;touch-action:none;user-select:none;cursor:grab;z-index:2}\n #${PANEL} .head{display:grid;grid-template-columns:1fr 20px 20px;gap:1px;align-items:center;touch-action:none;user-select:none}
 #${PANEL} .title{font-weight:950;font-size:7.6px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;cursor:grab}
 #${PANEL} .body{max-height:calc(52vh - 23px);overflow:auto;padding-right:1px}
 #${PANEL}.zip-first [data-legacy-label],#${PANEL}.zip-first [data-sources],#${PANEL}.zip-first .amount,#${PANEL}.zip-first .choices,#${PANEL}.zip-first [data-article-selection],#${PANEL}.zip-first [data-amount-hint],#${PANEL}.zip-first [data-presentation-hint],#${PANEL}.zip-first [data-a="images"],#${PANEL}.zip-first [data-a="magazine-articles"],#${PANEL}.zip-first [data-a="magazine-cards-only"],#${PANEL}.zip-first details[data-like300]{display:none!important}
 #${PANEL}.zip-first .image-phase{grid-template-columns:1fr}
 #${PANEL}.zip-first [data-a="prepared-zip"]{width:100%;min-height:30px;font-size:10px;background:#0b6176;border-color:#64d8ef}
 #${PANEL}.zip-first [data-a="cards"],#${PANEL}.zip-first [data-a="delete"],#${PANEL}.zip-first [data-a="resume"],#${PANEL}.zip-first [data-a="pause"],#${PANEL}.zip-first [data-a="stop"]{min-height:26px;font-size:8px}
 #${PANEL} [data-ui="legacy"]{width:100%;margin-top:2px}
 #${PANEL} label{display:block;margin-top:2px;font-size:6.4px;color:#b9d8e8}
 #${PANEL} textarea{width:100%;height:34px;resize:vertical;margin-top:1px;padding:2px;border:1px solid #35576b;border-radius:5px;background:#0b1d28;color:#fff;font:6.7px/1.15 system-ui}
 #${PANEL} input,#${PANEL} select{width:100%;height:22px;padding:1px 2px;border:1px solid #35576b;border-radius:5px;background:#0b1d28;color:#fff;font-size:7px}
 #${PANEL} .amount{display:grid;grid-template-columns:43px 1fr;gap:2px;margin-top:1px}.choices{display:grid;grid-template-columns:repeat(2,1fr);gap:1px;margin-top:1px}#${PANEL} .special-tags{grid-template-columns:repeat(3,1fr)}#${PANEL} .special-tags button{font-size:5.6px}
 #${PANEL} button{min-height:22px;border:1px solid #3b6378;border-radius:5px;background:#102b3b;color:#eaf9ff;font-weight:850;font-size:6.8px;touch-action:manipulation;pointer-events:auto;padding:1px 2px}
 #${PANEL} .choices button.on{background:#145c73;border-color:#63d7f1;color:#fff}
 #${PANEL} .hint{margin-top:2px;font-size:6.1px;color:#91b5c8;line-height:1.18}
 #${PANEL} .phase{display:grid;grid-template-columns:1fr 1fr;gap:2px;margin-top:2px}
 #${PANEL} [data-a="images"],#${PANEL} [data-a="special-images"]{background:#0b6176;border-color:#64d8ef}
 #${PANEL} [data-a="cards"]{background:#34518a;border-color:#7897df}
 #${PANEL} .tools{display:grid;grid-template-columns:1fr 1fr;gap:2px;margin-top:2px}#${PANEL} [data-a="delete"]{background:#5d1b25;border-color:#b95b68}#${PANEL} [data-a="reset"]{background:#4a3514;border-color:#a9833e}
 #${PANEL} details{margin-top:2px;border:1px solid #29485b;border-radius:5px;background:#091923;padding:2px}
 #${PANEL} summary{cursor:pointer;font-weight:900;font-size:6.8px;color:#dff6ff;list-style:none}#${PANEL} summary::-webkit-details-marker{display:none}
 #${PANEL} .special-actions{display:grid;grid-template-columns:1fr 1fr;gap:2px;margin-top:2px}
 #${STATUS}{margin-top:2px;padding-top:2px;border-top:1px solid #284555;font-size:6.2px;color:#bfe8ff;word-break:break-word}#${STATUS}[data-bad="1"]{color:#ffb8b8}
 #${PANEL}-mini{position:fixed;right:7px;top:80px;z-index:2147483647;width:30px;height:30px;border:1px solid #5fd4ee;border-radius:50%;background:#082333;color:#fff;font:950 7px system-ui;display:none;align-items:center;justify-content:center;box-shadow:0 5px 16px #0008;touch-action:none;user-select:none}
 @media (max-width:820px),(pointer:coarse){
  #${PANEL},#${PANEL}-mini{right:auto;left:16px;left:max(16px,calc(env(safe-area-inset-left,0px) + 12px));top:92px;top:clamp(68px,26vh,176px)}
 }
 </style>
 <div class="head"><div class="title">極薄サム v${VERSION}</div><button data-ui="collapse">－</button><button data-ui="tiny">×</button></div>
 <div class="body">
  <label>紹介文（ZIP用）</label><select data-zip-content aria-label="ZIPの紹介文"><option value="profile" selected>プロフィール（コード）</option><option value="name">名前のみ</option><option value="summary">本文要約（コード）</option></select><label>コードの色</label><select data-zip-color aria-label="紹介コードの色"><option value="normal">ノーマル</option><option value="random">色付きランダム</option></select><input type="file" data-prepared-file accept=".zip,application/zip" hidden><button type="button" data-a="prepared-zip">ZIPを貼る／続き</button>
  <div class="hint" data-zip-guide>本文の位置を選択 → ZIPを選択。中断後は同じZIPを選択。</div><input type="file" data-exact-url-file accept=".txt,text/plain" hidden><details data-url-list><summary>＋ URL一覧</summary><button type="button" data-a="exact-zip" style="width:100%;min-height:30px;font-size:10px">URL一覧TXTから極薄ZIPを作成</button></details>
  <button type="button" data-ui="legacy" aria-expanded="${showLegacy}">${showLegacy?'従来の抽出・生成を閉じる':'＋ 従来の抽出・生成'}</button>
  <label data-legacy-label>#・記事のスキ・マガジン（複合可／上から優先）</label>
  <textarea data-sources placeholder="記事URL&#10;マガジンURL&#10;#タグ">${escAttr(g.sources||'')}</textarea>
  <div class="amount"><select data-mode><option value="number">件数</option><option value="all">全数</option></select><input data-count type="text" inputmode="numeric" pattern="[0-9]*" autocomplete="off" value="${Number(g.count??200)}"></div>
  <div class="choices"><button data-choice="oldest">最古の記事</button><button data-choice="fixed">固定→最新</button><button data-choice="latest">最新</button><button data-choice="pinned">固定のみ</button></div>
  <button type="button" data-article-selection="listed" aria-pressed="false" hidden>掲載記事そのまま</button>
  <div class="hint" data-amount-hint>指定件数＋最後に「実績の算数」1件（件数外）</div>

  <div class="phase image-phase"><button data-a="images">① 画像を貼る</button><button data-a="cards">② 通知カード</button></div><button data-a="magazine-articles" hidden>マガジンの掲載記事を貼る</button><div class="tools"><button type="button" data-a="delete" style="grid-column:1/-1">通知カードだけ削除（画像は残す）</button></div>
  <button type="button" data-a="magazine-cards-only" hidden>カードだけ貼る（極薄なし・1人1件）</button>
  <div class="phase"><button data-a="resume">再開</button><button type="button" data-a="pause">一時停止</button></div>

  <details data-like300>
   <summary>＋ スキ履歴から紹介</summary>
   <div class="hint">新しい順｜同一人物除外｜最新記事サムネ＋アイコン｜プロフィール全文は画像の上｜極薄50種｜10人ごと見出し</div>
   <div class="special-actions"><button data-a="like300-images" style="background:#176b54;border-color:#5bd7a7">① スキ履歴から紹介</button></div>
  </details>
  <div class="tools"><button type="button" data-a="stop">停止</button></div>
  <details data-maintenance><summary>＋ 全削除（2回確認）</summary><div class="tools"><button data-a="reset" style="grid-column:1/-1">今回分を全削除</button><button type="button" data-a="reset-records" style="grid-column:1/-1">貼り付け記録だけ初期化</button></div></details>
  <details data-url-likes><summary>＋ URL記事スキ一覧</summary><input data-same-day-source type="text" value="https://note.com/ss_yr/n/n5b97463ecf03" aria-label="同日優先の対象記事URL"><button type="button" data-a="same-day-zip" style="width:100%;min-height:28px">スキした人｜同日優先・プロフィールZIP</button></details>
  <button type="button" data-a="save-only" style="width:100%;min-height:28px;background:#176b54;border-color:#5bd7a7">保存だけ実行</button><button type="button" data-a="draft-load" style="width:100%;min-height:24px">本文負荷を確認</button>
  <button type="button" data-a="prepared-report" style="width:100%;min-height:24px">ZIP除外・未確認一覧</button>
  <details data-traffic><summary>＋ 通信量（推定・端末内）</summary><div data-traffic-report style="white-space:pre-wrap;overflow-wrap:anywhere;font-size:10px"></div><button type="button" data-traffic-refresh>計測表示を更新</button></details>
 <div id="${STATUS}">本文の位置を選択し、ZIPを貼る。通知カード・削除は別操作。</div>
 </div>`;
 document.getElementById(PANEL+'-mini')?.remove();
 const mini=document.createElement('button');mini.id=PANEL+'-mini';mini.type='button';mini.textContent='極薄';mini.title='極薄サムを開く（再開）';mini.setAttribute('aria-label',mini.title);
 p.querySelectorAll('button').forEach(button=>button.type='button');
 document.body.append(p,mini);
 bindPanelInputEvents(p);
 contentApi?.mount?.(p);
 const report=p.querySelector('[data-traffic-report]'),trafficDetails=p.querySelector('[data-traffic]');
 const refreshTraffic=()=>{const r=thumbnailTraffic.report(),fmt=n=>(n/1048576).toFixed(2)+' MiB',line=(name,x)=>name+' '+fmt(x.api+x.image+x.upload)+'｜API '+fmt(x.api)+'／画像 '+fmt(x.image)+'／送信予定 '+fmt(x.upload);const x=r.current;report.textContent=[line('本日',r.today),line('当月',r.month),line('今回',x),'再利用 '+(x.hit+x.joined)+'件／同時重複 '+x.joined+'件｜再利用率 '+((x.hit+x.joined)*100/Math.max(1,x.hit+x.joined+x.network)).toFixed(1)+'%','生成 '+x.generated+'件／送信開始 '+x.uploads+'件｜平均 '+(x.generated||x.uploads?fmt((x.api+x.image+x.upload)/Math.max(x.generated,x.uploads)):'未計測'),'取得累計 '+(x.ms/1000).toFixed(1)+'秒／ZIP '+(x.zipMs/1000).toFixed(1)+'秒／照合 '+(x.verifyMs/1000).toFixed(1)+'秒','失敗・計測不能 '+x.unknown+'件。本文デコード後・ファイル容量の推定値。note標準カード・保存・通信ヘッダー・再試行の転送量は計測不能。'].join('\n')};
 trafficDetails.addEventListener('toggle',()=>{if(trafficDetails.open)refreshTraffic()});p.querySelector('[data-traffic-refresh]').addEventListener('click',refreshTraffic);
 const legacyToggle=p.querySelector('[data-ui="legacy"]');
 legacyToggle.addEventListener("click",event=>{
  event.preventDefault();showLegacy=!showLegacy;p.classList.toggle("zip-first",!showLegacy);
  legacyToggle.setAttribute("aria-expanded",String(showLegacy));
  legacyToggle.textContent=showLegacy?"従来の抽出・生成を閉じる":"＋ 従来の抽出・生成";
  try{localStorage.setItem("mumei-thumbnail-legacy-panel",showLegacy?"1":"0")}catch{}
 });

 const choice=['oldest','fixed','latest','pinned'].includes(g.choice)?g.choice:'latest';
 p.querySelector('[data-choice="'+choice+'"]').classList.add('on');
 p.querySelector('[data-mode]').value=g.mode==='all'?'all':'number';
 const specialModeControl=p.querySelector('[data-special-mode]');if(specialModeControl)specialModeControl.value=g.specialMode==='all'?'all':'number';
 const savedSpecialTags=Array.isArray(g.specialTags)?g.specialTags:FIRST_TAGS;
 p.querySelectorAll('button[data-special-tag]').forEach(x=>x.classList.toggle('on',savedSpecialTags.includes(x.dataset.specialTag)));
 applyAmountMode();applySpecialAmountMode();applyMagazineMode();updateExcludedCount();

 p.querySelectorAll('button[data-choice]').forEach(btn=>btn.addEventListener('click',e=>{
  e.preventDefault();e.stopPropagation();
  p.querySelectorAll('button[data-choice]').forEach(x=>x.classList.remove('on'));btn.classList.add('on');saveUiState({choice:btn.dataset.choice,listedMode:false,listedSelectionSource:'',magazineCreatorSource:magazineArticleInputKey(p.querySelector('[data-sources]')?.value)});applyMagazineMode()
 }));
 p.querySelector('[data-article-selection="listed"]')?.addEventListener('click',e=>{
  e.preventDefault();e.stopPropagation();
  const input=p.querySelector('[data-sources]')?.value,key=exactArticleInputKey(input);
  if(!key)return;
  const current=resolveArticleSelection(input,getPrefs()),wasListed=current.explicitMagazine||current.listedTags;
  saveUiState({listedMode:!wasListed,listedSelectionSource:wasListed?'':key,magazineCreatorSource:''});applyMagazineMode()
 });
 p.querySelector('[data-mode]').addEventListener('change',()=>{applyAmountMode();saveUiState()});
 p.querySelector('[data-sources]').addEventListener('input',applyMagazineMode);
 p.querySelector('[data-special-mode]')?.addEventListener('change',()=>{applySpecialAmountMode();saveUiState()});
 p.querySelectorAll('button[data-special-tag]').forEach(btn=>btn.addEventListener('click',e=>{
  e.preventDefault();e.stopPropagation();
  btn.classList.toggle('on');
  const on=[...p.querySelectorAll('button[data-special-tag].on')];
  if(!on.length){btn.classList.add('on');setStatus('初投稿タグは最低1つ選んでください',true);return}
  saveUiState({specialTags:on.map(x=>x.dataset.specialTag)})
 }));

 p.querySelectorAll('textarea,input').forEach(x=>{
  x.addEventListener('focus',e=>e.stopPropagation());
  x.addEventListener('click',e=>e.stopPropagation());
  x.addEventListener('change',()=>saveUiState())
 });
 for(const sel of ['[data-count]','[data-special-count]']){
  const el=p.querySelector(sel);
  el?.addEventListener('input',()=>{const d=String(el.value||'').replace(/\D+/g,'').slice(0,4);if(el.value!==d)el.value=d})
 }

 p.querySelector('[data-ui="collapse"]').addEventListener('click',e=>{e.preventDefault();setCollapsed(!p.classList.contains('collapsed'))});
 p.querySelector('[data-ui="tiny"]').addEventListener('click',e=>{e.preventDefault();setTiny(true)});
 for(const button of p.querySelectorAll('[data-a="images"],[data-a="magazine-articles"]')){
  let clickedAnchor=null;
  button.addEventListener('pointerdown',()=>{
   const view=findView();
   clickedAnchor=view?{view,doc:view.state.doc,pos:cardAnchorFromSelection(view,true)}:null;
  });
  button.addEventListener('pointercancel',()=>{clickedAnchor=null});
  button.addEventListener('click',e=>{
   e.preventDefault();
   const anchor=e.detail>0?clickedAnchor:null;
   clickedAnchor=null;
   void createImageList({clickedAnchor:anchor,useListedArticles:button.dataset.a==='magazine-articles'});
  });
 }
 p.querySelector('[data-a="same-day-zip"]').addEventListener('click',()=>{void startSameDayZip(p.querySelector('[data-same-day-source]').value.trim())});
 p.querySelector('[data-a="save-only"]').addEventListener('click',()=>{void saveOnlyCurrentDraft()});
 p.querySelector('[data-a="draft-load"]').addEventListener('click',()=>{
  try{const view=findView();if(!view)throw Error('本文を確認できません');const x=draftLoadStats(view);setStatus('画像 '+x.images+'｜カード '+x.cards+'｜区切り '+x.dividers+'｜本文JSON '+Math.round(x.documentBytes/1024)+'KB｜未完了画像 '+x.inlineImages+'｜noteの送信サイズとは異なります')}
  catch(error){setStatus(String(error?.message||error),true)}
 });
 p.querySelector('[data-a="prepared-report"]').addEventListener('click',()=>{
  const run=readRun(),list=run?.preparedRejected||[];
  if(!list.length){setStatus('今回のZIP除外記録はありません');return}
  const report=list.map(x=>x.index+'番 '+x.creator+'\n'+x.url+'\n'+x.reason).join('\n\n');
  const blob=new Blob([report],{type:'text/plain;charset=utf-8'}),url=URL.createObjectURL(blob),a=document.createElement('a');
  a.href=url;a.download='ZIP除外一覧.txt';document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),60000);
  setStatus('除外・未確認 '+list.length+'件の一覧を出力しました');
 });
 const exactFile=p.querySelector('[data-exact-url-file]');p.querySelector('[data-a="exact-zip"]').addEventListener('click',()=>{exactFile.value='';exactFile.click()});exactFile.addEventListener('change',()=>{if(exactFile.files[0])void createExactPreparedZip(exactFile.files[0])});
 const zip=p.querySelector('[data-prepared-file]'),pick=p.querySelector('[data-a="prepared-zip"]');
 const zipContent=p.querySelector('[data-zip-content]');
 const zipColor=p.querySelector('[data-zip-color]');
 try{zipColor.value=localStorage.getItem('mumei-thumbnail-zip-color')||'normal'}catch{}
 if(!['normal','random'].includes(zipColor.value))zipColor.value='normal';
 zipColor.addEventListener('change',()=>{try{localStorage.setItem('mumei-thumbnail-zip-color',zipColor.value)}catch{}});

 try{zipContent.value=localStorage.getItem('mumei-thumbnail-zip-content')||'name'}catch{}
 if(!['name','profile','summary'].includes(zipContent.value))zipContent.value='name';
 zipContent.addEventListener('change',()=>{try{localStorage.setItem('mumei-thumbnail-zip-content',zipContent.value)}catch{}});
 let zipAnchor=null;
 const rememberZipAnchor=()=>{
  const view=findView();zipAnchor=view?{view,doc:view.state.doc,pos:cardAnchorFromSelection(view,true),content:zipContent.value,colorMode:zipColor.value}:null;
 };
 // Android requires the file dialog to open directly within the resume tap.
 page.__MUMEI_PROFILE_CARD_PICK_RESUME_ZIP__=run=>{
  if(!needsPreparedFiles(run))return false;
  rememberZipAnchor();
  if(!zipAnchor){setStatus('noteの本文が表示されてから「再開」を押してください',true);return true}
  zipAnchor.resumeArchive=run.preparedArchive;
  setStatus('前回と同じZIPを選んでください。貼付済みの続きから進みます');
  zip.value='';zip.click();return true;
 };
 pick?.addEventListener('pointerdown',rememberZipAnchor);
 pick?.addEventListener('click',event=>{
  event.preventDefault();if(!event.detail||!zipAnchor)rememberZipAnchor();zip.value='';zip.click();
 });
 zip?.addEventListener('change',()=>{const file=zip.files[0];if(file)void importPreparedArchive(file,zipAnchor);zipAnchor=null});
 const magazineCardsOnly=p.querySelector('[data-a="magazine-cards-only"]');
 let magazineCardsAnchor=null;
 magazineCardsOnly.addEventListener('pointerdown',()=>{
  const view=findView();magazineCardsAnchor=view?{view,doc:view.state.doc,pos:notificationCardAnchorFromSelection(view)}:null;
 });
 magazineCardsOnly.addEventListener('pointercancel',()=>{magazineCardsAnchor=null});
 magazineCardsOnly.addEventListener('click',e=>{
  e.preventDefault();
  const anchor=e.detail>0?magazineCardsAnchor:null;magazineCardsAnchor=null;
  const sources=parseUnifiedSources(p.querySelector('[data-sources]')?.value);
  if(sources.length!==1||sources[0].type!=='mag'){setStatus('マガジンURLを1つ入力してください',true);return}
  void createCardsAtTap({magazineSource:sources[0].value,clickedAnchor:anchor});
 });
 p.querySelector('[data-a="special-images"]')?.addEventListener('click',e=>{e.preventDefault();void createImageList({special:true,workmom:false,parenting:false})});
 p.querySelector('[data-a="like300-images"]').addEventListener('click',e=>{e.preventDefault();window.dispatchEvent(new Event('mumei-profile-card-start'))});
 p.querySelector('[data-a="cards"]').addEventListener('click',e=>{e.preventDefault();void createCardsAtTap()});
 p.querySelector('[data-a="scan-stats"]')?.addEventListener('click',e=>{e.preventDefault();const scan=readScan(),r=scan?.rejects||{};const msg=Object.entries(r).sort((a,b)=>b[1]-a[1]).map(([k,v])=>k+' '+v+'件').join('｜')||'除外内訳なし';setStatus('確認 '+(scan?.tested?.length||0)+'｜採用 '+(scan?.out?.length||0)+'｜'+msg)});
 p.querySelector('[data-a="paste-saved"]')?.addEventListener('click',e=>{e.preventDefault();void pasteSavedSpecial()});
 p.querySelector('[data-a="clear-excluded"]')?.addEventListener('click',e=>{e.preventDefault();clearSpecialExcluded()});
 p.querySelector('[data-a="delete"]').addEventListener('click',e=>{e.preventDefault();void bulkDelete()});
 p.querySelector('[data-a="reset-records"]').addEventListener('click',e=>{e.preventDefault();void resetRecordsOnly()});
 p.querySelector('[data-a="reset"]').addEventListener('click',e=>{e.preventDefault();void resetAll()});
 const stopBtn=p.querySelector('[data-a="stop"]');
 stopBtn.addEventListener('touchstart',e=>{e.preventDefault();e.stopPropagation();stop()},{capture:true,passive:false});
 stopBtn.addEventListener('pointerdown',e=>{e.preventDefault();e.stopPropagation();stop()},{capture:true});
 stopBtn.addEventListener('click',e=>{e.preventDefault();e.stopPropagation();stop()});
 if(!stopDelegationBound){
  stopDelegationBound=true;
 document.addEventListener('pointerdown',e=>{const t=e.target?.closest?.('#'+PANEL+' [data-a="stop"]');if(t){e.preventDefault();e.stopImmediatePropagation();stop()}},{capture:true});
 document.addEventListener('touchstart',e=>{const t=e.target?.closest?.('#'+PANEL+' [data-a="stop"]');if(t){e.preventDefault();e.stopImmediatePropagation();stop()}},{capture:true,passive:false});
 }

 mini.addEventListener('click',e=>{e.stopPropagation();if(dragging||Date.now()<suppressClickUntil){e.preventDefault();return}e.preventDefault();setTiny(false)});
 bindDirectDrag(p.querySelector('[data-dragbar]'),p);bindLongDrag(p.querySelector('.title'),p);bindLongDrag(mini,mini);
 if(g.collapsed)p.classList.add('collapsed');if(g.tiny){p.classList.add('tiny');mini.style.display='flex'}
 restorePos(g.tiny?mini:p);
 mountedPanel=p;mountedPanelBody=p.querySelector('.body');update();announcePanelReady()
}
document.addEventListener('visibilitychange',()=>{
 if(document.hidden){
  const saved=readScan();if(saved?.active)writeScan({...saved,updatedAt:Date.now()});
 }else if(busy&&thumbnailEditorAvailable()){
  void keepAwake()
 }
});
page.addEventListener('pageshow',()=>{
 const saved=readScan();
 if(saved?.active){
  writeScan({...saved,active:false,updatedAt:Date.now()});
  setTimeout(()=>setStatus('途中保存あり｜採用 '+(saved.out?.length||0)+'件。再読み込み後は自動再開しません'),500)
 }else if(saved?.out?.length){
  setTimeout(()=>setStatus('途中保存あり｜採用 '+saved.out.length+'件'),500)
 }
});

// BEGIN READ-ONLY QUALITY ADAPTERS (validated pre-write holds; no automatic edits)
const quality=page.__MUMEI_PROFILE_CARD_QUALITY__;
function qualityCall(method,args,fallback){try{return quality?.[method]?.(...args)??fallback}catch{try{quality?.failed?.()}catch{}return fallback}}
function qualityAvailable(){return page.__MUMEI_PROFILE_CARD_QUALITY__===quality&&typeof quality?.preflight==='function'&&qualityCall('enabled',[],false)===true}
function qualityIdentity(row){return{account:String(row?.urlname||'').trim().toLowerCase(),key:String(row?.key||'').toLowerCase(),url:String(row?.url||'')}}
function qualityRecordedReasons(row){
 const value=row?.qualitySourceIssue;if(value?.version!==1||!Array.isArray(value.reasons))return[];
 const validTag=name=>typeof name==='string'&&name.length>0&&Array.from(name).length<=100&&name===name.trim().replace(/^[#＃]+/u,'').normalize('NFC').trim()&&!/[\u0000-\u001f\u007f]/u.test(name);
 const sourceCodes=new Set(['ROW_ACCOUNT','URL_ACCOUNT','URL_ARTICLE','ARTICLE_ACCOUNT','ARTICLE_KEY','ORIGINAL_URL_ACCOUNT','ORIGINAL_URL_ARTICLE','PROFILE_ACCOUNT','PROFILE_REQUEST','PRESENTATION_ACCOUNT','PRESENTATION_URL_ACCOUNT','PRESENTATION_ARTICLE','PRESENTATION_URL_ARTICLE','LEGACY_FILE_ACCOUNT','LEGACY_FILE_ARTICLE']);
 return value.reasons.filter(reason=>reason?.code==='TAG_SCOPE'?validTag(reason.expected)&&Array.isArray(reason.actual)&&reason.actual.length<=50&&reason.actual.every(validTag)&&!reason.actual.includes(reason.expected)&&/^n[a-f0-9]{12}$/.test(reason.articleKey)&&String(row.key||'').toLowerCase()===reason.articleKey:sourceCodes.has(reason?.code)&&reason.expected!==reason.actual&&[reason.expected,reason.actual].every(id=>typeof id==='string'&&(reason.code.endsWith('ARTICLE')||reason.code==='ARTICLE_KEY'?/^n[a-f0-9]{12}$/.test(id):/^[a-z0-9_-]+$/.test(id))));
}
function qualityHoldApplies(run){const hold=run?.qualityHold;return !!hold&&hold.runId===run.createdAt&&hold.articleKey===run.articleKey&&run.articleKey===editorArticleKey()}
function qualityHoldError(hold,note=''){
 const reason=(hold.reasons||[]).map(item=>item.code==='TAG_SCOPE'?item.code+' #'+item.expected+' / '+(item.actual?.length?item.actual.map(tag=>'#'+tag).join('、'):'タグなし'):item.code+' '+item.expected+' / '+item.actual).join('、');
 return Object.assign(new Error('品質保留：'+(hold.identity?.account||'対象')+'｜'+reason+'。順序と完成分は保持。「再開」でこの一件を再確認します'+note),{code:'QUALITY_HOLD',qualityHold:hold});
}
async function qualityBlock(hold){
 const run=readRun();
 if(!run||run.articleKey!==editorArticleKey()||hold.runId!==run.createdAt||hold.articleKey!==run.articleKey)throw qualityHoldError(hold,'｜作成記録が変わったため元の記録は書き換えません');
 const previous=run.qualityHold&&qualityHoldApplies(run)?run.qualityHold:null;
 const upgraded=previous?.kind==='file'&&hold.kind==='source'&&JSON.stringify(previous.identity)===JSON.stringify(hold.identity);
 const retained=upgraded?{...hold,reasons:[...previous.reasons,...hold.reasons]}:previous||hold;
 const checkpoint={...run,qualityHold:retained,stage:retained.phase==='cards'?'cards_building':'images_building',updatedAt:Date.now()};
 delete checkpoint.cardsCompletedAt;if(retained.phase==='images')delete checkpoint.imagesCompletedAt;
 writeRun(checkpoint);
 let note='';try{await page.__MUMEI_PROFILE_CARD_RUN_STORE__?.flush?.()}catch{note='｜途中記録の保存を確認できません。現在の保留は維持しています'}
 qualityCall('held',[retained]);
 throw qualityHoldError(retained,note);
}
async function qualityPrepareRun(run){
 run=await qualityMigrateKnown(run);
 if(!run?.qualityHold)return run;
 if(!qualityHoldApplies(run)){const {qualityHold:old,...retained}=run;writeRun(retained);await page.__MUMEI_PROFILE_CARD_RUN_STORE__?.flush?.();return readRun()}
 if(!qualityAvailable())return await qualityBlock(run.qualityHold);
 return await qualityRetryHeldRun(run);
}
async function qualityMigrateKnown(run){
 if(!Array.isArray(run?.rows)||run.articleKey!==editorArticleKey())return run;
 const diagnoses=qualityCall('knownDiagnoses',[run],[]);if(!Array.isArray(diagnoses)||!diagnoses.length)return run;
 let changed=false;const rows=run.rows.map(row=>{
  const identity=qualityIdentity(row),diagnosis=diagnoses.find(item=>JSON.stringify(item.identity)===JSON.stringify(identity));
  if(!diagnosis)return row;
  const reasons=[...qualityRecordedReasons(row),...diagnosis.reasons],unique=[...new Map(reasons.map(reason=>[JSON.stringify(reason),reason])).values()];
  if(JSON.stringify(unique)===JSON.stringify(row.qualitySourceIssue?.reasons))return row;
  changed=true;return{...row,qualitySourceIssue:{version:1,reasons:unique}};
 });
 if(!changed)return run;
 writeRun({...run,rows});await page.__MUMEI_PROFILE_CARD_RUN_STORE__?.flush?.();return readRun();
}
async function qualityGate(row,file=null,phase='images'){
 let run=readRun();
 historyAssertSelection(row,run,phase);
 if(run?.qualityHold&&!qualityHoldApplies(run)){run=await qualityPrepareRun(run)}
 const known=qualityHoldApplies(run)?run.qualityHold:null,identity=qualityIdentity(row);
 if(known){
  const same=JSON.stringify(known.identity)===JSON.stringify(identity);
  if(!same||known.phase!==phase||known.kind!=='file'||!qualityAvailable())return await qualityBlock(known);
 }
 const recorded=[...qualityRecordedReasons(row),...qualityCall('knownDiagnosis',[row,run],[])];
 const verdict=recorded.length?{hold:true,kind:'source',reasons:recorded}:qualityCall('preflight',[row,{file,phase}],null);
 if(verdict?.hold){
  const index=Array.isArray(run?.rows)?run.rows.findIndex(item=>JSON.stringify(qualityIdentity(item))===JSON.stringify(identity)):-1;
  const hold={version:1,kind:verdict.kind,phase,index,identity,runId:run?.createdAt,articleKey:editorArticleKey(),reasons:verdict.reasons,at:Date.now()};
  return await qualityBlock(hold);
 }
 if(known&&file){
  if(qualityCall('hasVerifiedFileIdentity',[row,file],false)!==true)return await qualityBlock(known);
  const current=readRun();if(!qualityHoldApplies(current)||JSON.stringify(current.qualityHold)!==JSON.stringify(known))throw qualityHoldError(known,'｜再確認中に作成記録が変わりました');
  const {qualityHold:resolved,...retained}=current;
  try{writeRun(retained);await page.__MUMEI_PROFILE_CARD_RUN_STORE__?.flush?.();qualityCall('resolved',[row,known])}
  catch{writeRun(current);return await qualityBlock(known)}
 }
}
const originalArticleFromRaw=articleFromRaw;
articleFromRaw=function(raw,creator={}){const row=originalArticleFromRaw(raw,creator);return qualityCall('rawRow',[row,raw,creator],row)};
const originalMakeFile=makeFile;
makeFile=async function(row){const file=await originalMakeFile(row);return qualityCall('generated',[row,file],file)};
const originalUploadOne=uploadOne;
uploadOne=async function(view,row,file,pos){await qualityGate(row,file,'images');qualityCall('beforePaste',[row,file]);const result=await originalUploadOne(view,row,file,pos);qualityCall('pasted',[row,file,result]);qualityCall('presentationPasted',[row,view,result?.hit]);return result};
if(typeof insertPresentationAt==='function'){
 const qualityOriginalInsertPresentationAt=insertPresentationAt;
 insertPresentationAt=function(view,row,pos){const result=qualityOriginalInsertPresentationAt(view,row,pos);qualityCall('presentationAt',[row,view,result]);return result};
}
// END READ-ONLY QUALITY ADAPTERS

async function qualityRetryHeldRun(run){
 const hold=run?.qualityHold;
 if(!hold)return run;
 // A swapped generated File is resolved by regeneration and the file gate.
 // It must never trigger article/profile requests.
 if(hold.kind==='file')return run;
 const runId=run.createdAt,articleKey=run.articleKey,holdJSON=JSON.stringify(hold);
 const stale=()=>{throw Object.assign(new Error('品質保留の再確認中に作成記録が変わりました。本文と現在の途中記録は保持しています'),{code:'QUALITY_HOLD',hold,qualityHold:hold})};
 const blocked=()=>{
  const current=readRun();
  if(!current||current.articleKey!==editorArticleKey()||current.articleKey!==articleKey||current.createdAt!==runId||JSON.stringify(current.qualityHold)!==holdJSON)return stale();
  return qualityBlock(hold);
 };
 if(hold.kind!=='source'||hold.phase!=='images'||qualityCall('enabled',[],false)!==true)return await blocked();
 const account=value=>/^[a-z0-9_-]+$/i.test(String(value||'').trim())?String(value).trim().toLowerCase():'';
 const noteIdentity=value=>{
  try{
   const url=new URL(String(value||''));
   if(url.protocol!=='https:'||!['note.com','www.note.com'].includes(url.hostname)||url.username||url.password)return null;
   const match=url.pathname.match(/^\/([a-z0-9_-]+)(?:\/n\/(n[a-f0-9]{12}))?\/?$/i);
   return match?{account:account(match[1]),key:String(match[2]||'').toLowerCase()}:null;
  }catch{return null}
 };
 const rowIdentity=row=>({account:account(row?.urlname),key:String(row?.key||'').toLowerCase(),url:noteIdentity(row?.url)});
 const sameIdentity=(first,second)=>Boolean(first&&second&&first.account===second.account&&first.key===second.key);
 const expected={account:account(hold.identity?.account),key:String(hold.identity?.key||'').toLowerCase(),url:noteIdentity(hold.identity?.url)};
 const matches=row=>{const actual=rowIdentity(row);return actual.account===expected.account&&actual.key===expected.key&&sameIdentity(actual.url,expected.url)};
 const itemsContain=(saved,row)=>{const wanted=noteIdentity(row.url);return !wanted||(saved.items||[]).some(item=>sameIdentity(noteIdentity(item?.url),wanted))};
 const current=readRun();
 if(!current||current.articleKey!==editorArticleKey()||articleKey!==current.articleKey||runId!==current.createdAt||hold.runId!==runId||hold.articleKey!==current.articleKey||JSON.stringify(current.qualityHold)!==holdJSON)return stale();
 if(!Array.isArray(run.rows)||!Array.isArray(run.items))return await blocked();
 const at=Number.isInteger(hold.index)&&matches(run.rows[hold.index])?hold.index:run.rows.findIndex(matches);
 if(at<0||!matches(run.rows[at])||itemsContain(run,run.rows[at]))return await blocked();
 const original=run.rows[at],originalJSON=JSON.stringify(original);
 if(!Array.isArray(current.rows)||JSON.stringify(current.rows[at])!==originalJSON)return stale();
 const id=account(original.urlname),key=String(original.key||'').toLowerCase(),urlIdentity=noteIdentity(original.url);
 if(!id||!sameIdentity(urlIdentity,{account:id,key})||(!original.profileOnly&&!/^n[a-f0-9]{12}$/i.test(key)))return await blocked();
 const originalItemsJSON=JSON.stringify(run.items||[]);
 try{
  // A profile-only participant has no article endpoint. Its existing verified
  // no-article evidence remains required, together with the fresh profile ID.
  const [notePayload,profilePayload]=await Promise.all([
   original.profileOnly?Promise.resolve(null):xhrJSON('https://note.com/api/v3/notes/'+encodeURIComponent(original.key)),
   xhrJSON('https://note.com/api/v2/creators/'+encodeURIComponent(original.urlname))
  ]);
  const note=notePayload?.data||notePayload||null;
  const profile=profilePayload?.data?.creator||profilePayload?.data?.user||profilePayload?.data||profilePayload||null;
  if(!profile||typeof profile!=='object'||account(profile.urlname||profile.urlName)!==id||!String(profile.nickname||profile.name||'').trim())return await blocked();
  const user=note?.user||note?.author||{};
  if(!original.profileOnly&&(!note||typeof note!=='object'||String(note.key||'').toLowerCase()!==key||account(user.urlname||user.urlName)!==id))return await blocked();
  if(!original.profileOnly&&(note.noteUrl||note.url)&&!sameIdentity(noteIdentity(note.noteUrl||note.url),{account:id,key}))return await blocked();
  if(!original.profileOnly&&!['name','title'].some(field=>Object.prototype.hasOwnProperty.call(note,field)))return await blocked();
  const profileFields=['profile','description','bio','introduction','self_introduction','note_intro'];
  const hasProfileText=Object.prototype.hasOwnProperty.call(original,'profileText');
  if(hasProfileText&&typeof original.profileText!=='string')return await blocked();
  if(hasProfileText&&!profileFields.some(field=>Object.prototype.hasOwnProperty.call(profile,field)))return await blocked();
  const biography=profile.profile??profile.description??profile.bio??profile.introduction??profile.self_introduction??profile.note_intro??'';
  if(original.gallery126&&hasProfileText&&typeof biography!=='string')return await blocked();
  if(original.profileOnly){
   const proof=original.noPublicArticleEvidence,profileUrl='https://note.com/'+id;
   if(profile.noteCount!==0||key||!original.gallery126||original.url!==profileUrl||original.actorUrl!==profileUrl||original.title!==''||original.thumbUrl!==''||original.publishAt!==null||original.articleSelection!=='profile-only-confirmed'||original.oldestVerified!==false||original.oldestEvidence!==null||!proof||proof.creator!==id||proof.profileUrl!==profileUrl||proof.noteCount!==0||proof.contentsTotal!==0||proof.isLastPage!==true||proof.source!=='note-public-api'||!Number.isFinite(Date.parse(proof.checkedAt||'')))return await blocked();
  }
  const editorSource=Boolean(run.likesHistoryFix230||run.gallery126||original.likesHistory||original.gallery126);
  const avatar=value=>mediaUrl(value?.profileImageUrl||value?.userProfileImagePath||value?.user_profile_image_url||value?.profile_image_url||value?.user_profile_image_path||value?.profile_image_path||value?.profileImagePath||value?.icon_url||value?.image_url||'');
  const editorThumb=value=>mediaUrl(value?.eyecatch||value?.eyecatch_url||value?.spEyecatch||value?.thumbnailExternalUrl||value?.image_url||value?.imageUrl||value?.thumbnail_url||value?.thumbnailUrl||value?.eyecatch_image||value?.eyecatchImage||value?.image||value?.thumbnail||'');
  const coreThumb=value=>mediaUrl(value?.eyecatch_url||value?.image_url||value?.imageUrl||value?.thumbnail_url||value?.thumbnailUrl||value?.eyecatch?.url||value?.eyecatch_image?.url||value?.eyecatchImage?.url||value?.image?.url||value?.thumbnail?.url||'');
  const actorImageUrl=editorSource?(avatar(profile)||avatar(user)):(mediaUrl(user.user_profile_image_url||user.profileImageUrl||user.profile_image_url||user.user_profile_image_path||user.profile_image_path||user.profileImagePath||'')||mediaUrl(profile.user_profile_image_url||profile.profile_image_url||profile.profileImageUrl||profile.user_profile_image_path||profile.profile_image_path||profile.profileImagePath||profile.icon_url||profile.image_url||''));
  let thumbUrl=original.profileOnly?'':editorSource?editorThumb(note):coreThumb(note),thumbnailMissingEvidence=null;
  if(!original.profileOnly&&!thumbUrl){
   if(original.gallery126&&Object.prototype.hasOwnProperty.call(note,'eyecatch')&&(note.eyecatch===null||note.eyecatch==='')){
    thumbnailMissingEvidence={key:original.key,articleUrl:original.url,checkedAt:new Date().toISOString(),reason:'The verified article API reports an unconfigured eyecatch'};
   }else thumbUrl=mediaUrl(await articleMetaImage(original.url));
  }
  // Core and the final marker allow an absent-thumbnail fallback. Other
  // editor rows keep their existing required-thumbnail policy.
  if(editorSource&&!original.finalMarker&&!original.profileOnly&&!thumbUrl&&!thumbnailMissingEvidence)return await blocked();
  const freshCreator=String(profile.nickname||profile.name);
  let pending={...original,creator:editorSource&&original.finalMarker?freshCreator:freshCreator.trim(),actorImageUrl,thumbUrl,title:original.profileOnly?original.title:String(note.name||note.title||'無題の記事').trim()};
  if(editorSource||Object.prototype.hasOwnProperty.call(original,'avatarMissing'))pending.avatarMissing=!actorImageUrl;
  if(hasProfileText){
   if(original.gallery126)pending.profileText=biography.replace(/\r\n?/g,'\n').trim();
   else{
    const doc=new DOMParser().parseFromString(String(biography).replace(/<br\s*\/?\s*>/gi,'\n'),'text/html');
    pending.profileText=String(doc.body.textContent||'').replace(/\r\n?/g,'\n').replace(/[ \t]+/g,' ').trim();
   }
  }
  if(original.gallery126&&!original.profileOnly){pending.articleThumbnailMissing=Boolean(thumbnailMissingEvidence);pending.thumbnailMissingEvidence=thumbnailMissingEvidence}
  if(original.presentation){
   const compose=page.__MUMEI_PROFILE_CARD_CONTENT__?.compose;
   if(typeof compose!=='function')return await blocked();
   const presentation=compose(pending,note,profile,original.presentation);
   if(!presentation||typeof presentation!=='object'||presentation.size!==original.presentation.size||presentation.content!==original.presentation.content)return await blocked();
   pending.presentation=presentation;
  }
  pending=qualityCall('refreshed',[pending,{target:id,note,profile}],null);
  if(!pending||qualityCall('hasVerifiedFreshIdentity',[pending],false)!==true||qualityCall('preflight',[pending,{phase:'images'}],null)||qualityCall('enabled',[],false)!==true)return await blocked();
  // The response may only replace pending metadata. Selection, order, designs,
  // article/profile URLs and all native ownership data remain the saved plan.
  for(const field of ['urlname','key','url','actorUrl','index','designIndex','likerKey','finalMarker','gallery126','profileOnly'])if(JSON.stringify(pending[field])!==JSON.stringify(original[field]))return await blocked();
  const changesOwnedIntroduction=saved=>{
   const presentationKey=typeof norm==='function'?norm(original.url):original.url,presentationOwned=saved.presentationTexts?.[presentationKey];
   if(original.presentation&&typeof presentationOwned==='string'){
    const content=page.__MUMEI_PROFILE_CARD_CONTENT__,contract=saved.presentationLayouts?.[presentationKey];
    if(!contract||contract.version===1){
     const before=original.presentation,after=pending.presentation;
     const sourceKind=value=>['note-free','note-public-lead'].includes(value)?'article':value;
     if(before.text!==after?.text||before.content!==after?.content||before.size!==after?.size||sourceKind(before.source?.kind)!==sourceKind(after?.source?.kind))return true;
    }
    if(typeof content?.matchesAboveText==='function'){
     if(content.matchesAboveText(original,presentationOwned,contract)!==true||content.matchesAboveText(pending,presentationOwned,contract)!==true)return true;
    }else{
     const aboveText=content?.aboveText;if(typeof aboveText!=='function')return true;
     const before=aboveText(original),after=aboveText(pending);
     if(before!==after&&presentationOwned===before)return true;
     if(presentationOwned!==after)return true;
    }
   }
   if(typeof activityText!=='function'||!hasProfileText)return false;
   const before=activityText(original),after=activityText(pending),galleryOwned=saved.galleryProfileTexts?.[original.url]||saved.galleryProfileTexts?.[id];
   return before!==after&&((saved.activityTexts||[]).includes(before)||typeof galleryOwned==='string'&&galleryOwned!==after);
  };
  // An older interrupted version may already have written a pending profile.
  // Keep the known hold if changing metadata could leave that owned text stale;
  // never infer ownership from nearby paragraphs or rewrite existing text.
  if(changesOwnedIntroduction(run))return await blocked();
  const latest=readRun();
  if(!latest||latest.articleKey!==editorArticleKey()||latest.articleKey!==articleKey||latest.createdAt!==runId||JSON.stringify(latest.qualityHold)!==holdJSON||!Array.isArray(latest.rows)||JSON.stringify(latest.rows[at])!==originalJSON||JSON.stringify(latest.items||[])!==originalItemsJSON||itemsContain(latest,original)||changesOwnedIntroduction(latest))return stale();
  const rows=latest.rows.slice();rows[at]=pending;
  const {qualityHold:clearedHold,...retained}=latest;
  try{
   writeRun({...retained,rows,updatedAt:Date.now()});
   await page.__MUMEI_PROFILE_CARD_RUN_STORE__?.flush?.();
   qualityCall('resolved',[pending,hold]);
  }catch(error){
   // A failed checkpoint cannot turn a previously known mismatch into an
   // unheld run. Restore the exact prior row before retaining its hold.
   writeRun(latest);
   return await blocked();
  }
  return readRun();
 }catch(error){
  if(error?.code==='QUALITY_HOLD')throw error;
  return await blocked();
 }
}

const continuousMakeFile=makeFile;
makeFile=async function(row){const file=await continuousMakeFile(row);if(!imagePauseRequested&&!stopRequested)warmContinuousAssets(row);return file};
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',mount,{once:true});else mount();
})();


// BEGIN INCLUDED PROFILE IMPLEMENTATION
(function(){
'use strict';

const page=typeof unsafeWindow!=='undefined'?unsafeWindow:window;
if(location.hostname!=='editor.note.com')return;
if(page.__MUMEI_LIKE300_FIX_V280__)return;
page.__MUMEI_LIKE300_FIX_V280__=true;

const VERSION='2.9.115';
const PANEL='mumei-profile-card-paster-v1';
const STATUS='mumei-profile-card-paster-status-v1';
const contentApi=page.__MUMEI_PROFILE_CARD_CONTENT__;

function summaryIdentity(value){
 try{const url=new URL(String(value||''));if(url.protocol!=='https:'||!['note.com','www.note.com'].includes(url.hostname))return{};const match=url.pathname.match(/^\/([a-z0-9_-]+)\/n\/(n[a-f0-9]{12})\/?$/i);return match?{account:match[1].toLowerCase(),key:match[2].toLowerCase()}:{}}catch{return{}}
}
function summaryMismatch(row,note){
 const user=note?.user||note?.author||{},account=String(user.urlname||user.urlName||'').toLowerCase(),key=String(note?.key||'').toLowerCase(),expected=String(row.urlname||'').toLowerCase();
 const urls=[summaryIdentity(row.url),summaryIdentity(note?.note_url||note?.noteUrl||note?.url)];
 return Boolean(account&&account!==expected||key&&key!==String(row.key).toLowerCase()||urls.some(id=>id.account&&id.account!==expected||id.key&&id.key!==String(row.key).toLowerCase()));
}
function summaryHasBody(row,note){return contentApi?.compose?.(row,note,{},row.presentation||contentOptions)?.status==='available'}
function summaryRequested(row){return ['summary','opening'].includes((row.presentation||contentOptions)?.content)}
function summaryNeedsRefresh(row){return ['summary','opening'].includes(row.presentation?.content)&&(row.presentation.status!=='available'||String(row.presentation.text||'').includes('無料公開本文を取得できません'))}
function summaryInScope(row,note){
 const scope=row.sourceScope;if(!scope)return true;
 if(scope.kind==='mag')return Array.isArray(note.belonging_magazine_keys)&&note.belonging_magazine_keys.includes(scope.magazineKey);
 if(scope.kind!=='tag')return false;
 const names=[];for(const field of ['hashtags','tags','hashtag_names','tag_names','note_hashtags','hashtag_notes'])for(const entry of Array.isArray(note[field])?note[field]:[]){const name=typeof entry==='string'?entry:entry?.name??entry?.hashtag?.name??entry?.tag?.name;if(typeof name==='string')names.push(name.trim().replace(/^[#＃]+/,'').normalize('NFC'))}
 return names.includes(String(scope.tag||'').normalize('NFC'));
}
function summaryImage(note){return mediaUrl(note?.eyecatch_url||note?.image_url||note?.imageUrl||note?.thumbnail_url||note?.thumbnailUrl||note?.eyecatch||note?.eyecatch_image||note?.eyecatchImage||note?.image||note?.thumbnail||'')}

// A history selection is an article identity, not a preference for a summary.
function historyChoiceValid(value){return ['oldest','fixed','latest','pinned'].includes(value)}
function historyRunLocked(run){return Boolean(run&&!run.gallery126&&(run.likesHistoryFix230||run.likesHistory))}
function historySelectionLocked(row,run=null){return Boolean(row&&!row.finalMarker&&(historyRunLocked(run)||row.likesHistory===true||historyChoiceValid(row.historyArticleChoice)||row.historySelectionProof))}
function historySelectionError(row,message,code='ARTICLE_SELECTION_UNVERIFIED'){
 return Object.assign(new Error((row?.creator||row?.urlname||'対象')+'｜'+message+'｜'+(row?.url||'')+'｜記事・本文・途中記録は保持しました'),{code});
}
function historyIdentity(row){return{account:String(row?.urlname||'').toLowerCase(),key:String(row?.key||'').toLowerCase(),url:summaryIdentity(row?.url)}}
function historyRowIdentityValid(row){const id=historyIdentity(row);return Boolean(/^[a-z0-9_-]+$/.test(id.account)&&/^n[a-f0-9]{12}$/.test(id.key)&&id.url.account===id.account&&id.url.key===id.key)}
function historyDetailMatches(row,note){
 const id=historyIdentity(row),user=note?.user||note?.author||{};
 if(!historyRowIdentityValid(row)||String(user.urlname||user.urlName||'').toLowerCase()!==id.account||String(note?.key||'').toLowerCase()!==id.key||summaryMismatch(row,note))return false;
 for(const raw of [note.note_url,note.noteUrl,note.url])if(raw){const actual=summaryIdentity(raw);if(actual.account!==id.account||actual.key!==id.key)return false}
 return note.is_draft!==true&&note.isDraft!==true&&note.is_published!==false&&note.isPublished!==false&&note.is_public!==false&&note.isPublic!==false&&!['draft','scheduled','private'].includes(String(note.status||'').toLowerCase());
}
function historyPresentationMatches(row,presentation){
 const id=historyIdentity(row),source=presentation?.source||{},url=summaryIdentity(source.url);
 return presentation?.status==='available'&&Boolean(String(presentation.text||'').trim())&&String(source.account||'').toLowerCase()===id.account&&String(source.key||'').toLowerCase()===id.key&&url.account===id.account&&url.key===id.key;
}
function historySummaryNeedsRefresh(row){return ['summary','opening'].includes(row?.presentation?.content)&&(summaryNeedsRefresh(row)||!historyPresentationMatches(row,row.presentation))}
function historyOldestProofMatches(row){
 const proof=row?.firstArticleProof||row?.oldestEvidence,id=historyIdentity(row);
 return Boolean(row?.oldestVerified===true&&row.articleSelection==='oldest-confirmed'&&proof&&String(proof.creator||'').toLowerCase()===id.account&&String(proof.key||'').toLowerCase()===id.key&&proof.publishAt===row.publishAt&&Number.isSafeInteger(proof.terminalPage)&&proof.terminalPage>=1&&Array.isArray(proof.pagesChecked)&&proof.pagesChecked.includes(proof.terminalPage)&&Number.isFinite(Date.parse(proof.verifiedAt||'')));
}
function historySavedChoice(run){
 if(!run)return '';
 const signatureChoice=String(run.signature||'').match(/\|eligible-v251\|(oldest|fixed|latest|pinned)$/)?.[1];
 const choices=[run.choice,run.articleLikes?.choice,signatureChoice,...(Array.isArray(run.rows)?run.rows.filter(row=>!row.finalMarker).map(row=>row.historyArticleChoice):[])].filter(value=>value!=null&&value!=='');
 if(choices.some(value=>!historyChoiceValid(value))||new Set(choices).size>1)throw historySelectionError(null,'保存済みの記事選択条件が矛盾しています');
 return choices[0]||'';
}
function historyAssertSelection(row,run=null,phase='images'){
 if(!historySelectionLocked(row,run))return;
 const choice=historyChoiceValid(row.historyArticleChoice)?row.historyArticleChoice:'',saved=historyRunLocked(run)?historySavedChoice(run):'';
 if(!choice||saved&&saved!==choice||!historyRowIdentityValid(row)||row.summaryFallback)throw historySelectionError(row,'選択した記事の照合が必要です');
 const id=historyIdentity(row),proof=row.historySelectionProof;
 const resolved=proof?.resolved;
 const validResolution=choice==='fixed'?['pinned','latest'].includes(resolved):choice===resolved;
 const validProof=proof?.version===1&&proof.choice===choice&&validResolution&&proof.account===id.account&&proof.key===id.key&&proof.url===row.url&&proof.publishAt===row.publishAt&&Number.isFinite(Date.parse(proof.checkedAt||''))&&(choice!=='oldest'||historyOldestProofMatches(row))&&(resolved!=='pinned'||proof.pinState==='pinned')&&(choice!=='fixed'||resolved!=='latest'||proof.pinState==='no-pinned-returned');
 // Older oldest runs already have independently recorded first-article proof.
 // Other legacy modes cannot be reconstructed from a summary or a current feed.
 if(!validProof&&!(choice==='oldest'&&!proof&&historyOldestProofMatches(row)))throw historySelectionError(row,'選択時の証拠が不足しています。既存分は変更せず確認が必要です');
 if(phase==='images'&&['summary','opening'].includes(row.presentation?.content)&&(!historyPresentationMatches(row,row.presentation)||summaryNeedsRefresh(row)))throw historySelectionError(row,'指定記事の無料公開本文が未確認です。同じ記事で再開できます','SUMMARY_UNAVAILABLE');
}
async function historyRefreshLockedRows(rows,completed,run){
 let changed=false;const out=[];
 const completedUrls=new Set((run?.items||[]).map(item=>norm(item.url)));
 for(let index=0;index<rows.length;index++){
  if(stopRequested)throw new Error('停止しました');
  const original=rows[index],owned=run?.presentationTexts?.[norm(original.url)]||run?.presentationTexts?.[original.url]||run?.galleryProfileTexts?.[norm(original.url)]||run?.galleryProfileTexts?.[original.url];
  if(index<completed||completedUrls.has(norm(original.url))||owned||!historySelectionLocked(original,run)||!historySummaryNeedsRefresh(original)){out.push(original);continue}
  try{historyAssertSelection(original,run,'refresh')}catch{out.push(original);continue}
  if(typeof qualityRecordedReasons==='function'&&qualityRecordedReasons(original).length){out.push(original);continue}
  let note;try{const response=await xhrJSON('https://note.com/api/v3/notes/'+encodeURIComponent(original.key));note=response?.data||response||{}}catch(error){if(stopRequested)throw error;out.push(original);continue}
  if(stopRequested)throw new Error('停止しました');
  if(!historyDetailMatches(original,note)||summaryMismatch(original,note)){out.push(original);continue}
  const presentation=contentApi?.compose?.(original,note,{},original.presentation);
  if(!historyPresentationMatches(original,presentation)){out.push(original);continue}
  const value={...original,presentation,historyDetailStatus:'confirmed'};
  out.push(typeof qualityCall==='function'?qualityCall('acquired',[value,{target:original.urlname,note,selected:original}],value):value);changed=true;
 }
 return changed?out:rows;
}
async function summarySelectArticle(row,note,firstPage=null){
 if(historySelectionLocked(row))return{row,note};
 if(!summaryRequested(row)||summaryHasBody(row,note)||row.finalMarker||norm(row.url)===norm(FINAL_URL))return{row,note};
 // A known contradiction still belongs to the existing identity gate. A
 // missing summary must not hide an account, article or tag mismatch.
 if(summaryMismatch(row,note)||typeof qualityRecordedReasons==='function'&&qualityRecordedReasons(row).length)return{row,note};
 if(row.specialFirstNote||['oldest','pinned'].includes(row.historyArticleChoice))return null;
 const account=String(row.urlname||'').toLowerCase(),seen=new Set([String(row.key).toLowerCase()]);let checked=0;
 if(!/^[a-z0-9_-]+$/.test(account))return null;
 for(let pageNo=1;pageNo<=3&&checked<12;pageNo++){
  if(stopRequested)throw new Error('停止しました');
  let payload;
  try{payload=pageNo===1&&firstPage?firstPage:await xhrJSON('https://note.com/api/v2/creators/'+encodeURIComponent(account)+'/contents?kind=note&page='+pageNo+'&disabled_pinned=true&with_notes=false')}
  catch(error){if(stopRequested)throw error;break}
  const list=contentList(payload);if(!list.length)break;
  for(const raw of list){
   if(stopRequested)throw new Error('停止しました');
   const candidate=articleFromRaw(raw,{urlname:account,creator:row.creator,actorUrl:row.actorUrl,actorImageUrl:row.actorImageUrl,likerKey:row.likerKey});
   if(!candidate||seen.has(candidate.key)||checked>=12)continue;seen.add(candidate.key);checked++;
   const selected={...row,...candidate,sourceScope:row.sourceScope?{...row.sourceScope,articleKey:candidate.key}:undefined};
   const listed=raw?.note||raw;
   if(summaryMismatch(selected,listed))continue;
   let detail;try{const response=await xhrJSON('https://note.com/api/v3/notes/'+encodeURIComponent(candidate.key));detail=response?.data||response||{}}catch(error){if(stopRequested)throw error;continue}
   const user=detail.user||detail.author||{},actualAccount=String(user.urlname||user.urlName||'').toLowerCase();
   if(actualAccount!==account||String(detail.key||'').toLowerCase()!==candidate.key.toLowerCase()||summaryMismatch(selected,detail)||detail.is_draft===true||detail.is_published===false||!summaryInScope(row,detail)||!summaryHasBody(selected,detail)||page.__MUMEI_PROFILE_CARD_SAFETY__?.(selected,detail)?.ok!==true)continue;
   if(row.workmom&&typeof workmomArticleAudit==='function'&&!(await workmomArticleAudit(selected)).ok)continue;
   if(row.parenting&&typeof parentingArticleAudit==='function'&&!(await parentingArticleAudit(selected)).ok)continue;
   setStatus((row.creator||account)+'さん｜要約を取得できる別の記事に切り替え');
   return{row:{...selected,summaryFallback:{fromKey:row.key,fromUrl:row.url,reason:'summary-unavailable'}},note:detail};
  }
  const data=payload?.data||{};if(data.isLastPage===true||data.is_last_page===true)break;
 }
 setStatus((row.creator||account)+'さん｜要約に使える記事がないため次へ');return null;
}
async function summaryRefreshRows(rows,completed=0){
 if(rows.some(row=>row.preparedSha256)){
  if(rows.some((row,index)=>index>=completed&&(!row.preparedSha256||summaryNeedsRefresh(row))))throw new Error('ZIPの要約が未確認です。元のZIPを確認してください。記事の自動差し替えは行いません');
  return rows;
 }
 const historyRun=readRun();
 if(historyRunLocked(historyRun)||rows.some(row=>historySelectionLocked(row)))return historyRefreshLockedRows(rows,completed,historyRun);
 if(!rows.some((row,index)=>index>=completed&&summaryNeedsRefresh(row)))return rows;
 const refreshed=[];
 for(let index=0;index<rows.length;index++){
  if(stopRequested)throw new Error('停止しました');
  const original=rows[index];
  if(index<completed||!summaryNeedsRefresh(original)){refreshed.push(original);continue}
  let note={};try{const response=await xhrJSON('https://note.com/api/v3/notes/'+encodeURIComponent(original.key));note=response?.data||response||{}}catch(error){if(stopRequested)throw error}
  const selected=await summarySelectArticle(original,note);if(!selected)continue;
  const row=selected.row;note=selected.note;
  let presentation=contentApi.compose(row,note,{},original.presentation);
  if(presentation.status!=='available'&&(row.finalMarker||norm(row.url)===norm(FINAL_URL)))presentation={...presentation,content:'name',text:'',status:'available',source:{kind:'name'}};
  const value={...row,presentation,thumbUrl:summaryImage(note)||row.thumbUrl||'',title:String(note.name||note.title||row.title||'無題の記事')};
  refreshed.push(typeof qualityCall==='function'?qualityCall('acquired',[value,{target:row.urlname,note,selected:row}],value):value);
 }
 return refreshed.map((row,index)=>({...row,index:index+1}));
}
async function summaryRepairCompleted(view,run){
 if(run?.preparedArchive)return run;
 if(historyRunLocked(run)||run?.rows?.some(row=>historySelectionLocked(row))){
  if(run?.rows?.some(row=>summaryNeedsRefresh(row)&&(run.items||[]).some(item=>norm(item.url)===norm(row.url))))setStatus("保存済みの要約は自動で作り直しません。完成分と記事URLを保持します");
  return run;
 }
 if(!run?.rows?.length||run.articleKey!==editorArticleKey()||run.gallery126)return run;
 const completed=new Set((run.items||[]).map(item=>norm(item.url)));
 const first=run.rows.findIndex(row=>completed.has(norm(row.url))&&summaryNeedsRefresh(row));
 if(first<0)return run;
 setStatus('保存済みの要約エラーを再取得中｜完成済みの画像も作り直します');
 const before=view.state.doc,signature=JSON.stringify({rows:run.rows,items:run.items,cardKeys:run.cardKeys});
 const rows=await summaryRefreshRows(run.rows,0);
 for(const row of rows){await qualityGate(row,null,'images');if(summaryNeedsRefresh(row))throw new Error('要約を取得できる記事の確認が必要です')}
 if(stopRequested)throw new Error('停止しました');
 const current=readRun();
 if(!current||current.createdAt!==run.createdAt||current.articleKey!==run.articleKey||signature!==JSON.stringify({rows:current.rows,items:current.items,cardKeys:current.cardKeys})||!view.state.doc.eq(before))throw new Error('再取得中に本文か作成記録が変更されました。再開で確認し直します');
 return page.__MUMEI_PROFILE_CARD_SUMMARY_REBUILD__(view,current,rows,first);
}
function summarySyncCardAnchor(view){
 const run=readRun();if(!run?.summaryRebuiltAt||!run.cardKeys?.length)return;
 const keys=new Set(run.cardKeys.map(record=>String(record.key||'')));
 const first=embedNodes(view).filter(hit=>keys.has(cardKey(hit))).sort((a,b)=>a.pos-b.pos)[0];
 if(first&&run.cardAnchorPos!==first.pos)writeRun({...run,cardAnchorPos:first.pos,updatedAt:Date.now()});
}

let contentOptions=contentApi?.readOptions?.()||{size:'thin',content:'name'};
function composePresentation(row,note,profile){
 const value=contentOptions?contentApi?.compose?.(row,note,profile,contentOptions):undefined;
 if(['summary','opening'].includes(value?.content)&&value.status!=='available'&&(row.finalMarker||norm(row.url)===norm(FINAL_URL)))return{...value,content:'name',text:'',status:'available',source:{kind:'name'}};
 return value;
}

const BRIDGE_KEY='mumei_profile_card_likes_300_v2';
const RUN_PREFIX='mumei_profile_card_paster_run_v15:';
const PREP_PREFIX='mumei_profile_like300_fix_v230:';
const FINAL_URL='https://note.com/fuku444/n/nb4f6934381e9';
const FINAL_KEY='nb4f6934381e9';
const W=THUMBNAIL_WIDTH,H=STANDARD_THUMBNAIL_HEIGHT;
const IMAGE_GAP=0;
const HISTORY_CANDIDATE_CAP=1500;

let busy=false;
let wakeLock=null;
let stopRequested=false;
let pauseRequested=false;
let nativeImageUploadActive=false;
let viewCache=null;
let imageCommandCache=null;
let selectionCache=null;
const activeRequests=new Set();
page.__MUMEI_PROFILE_CARD_FIXED_BUSY__=()=>busy||!!exportWaiter;
page.__MUMEI_PROFILE_CARD_FIXED_PAUSE_REQUESTED__=()=>pauseRequested;
const coreBusy=()=>Boolean(page.__MUMEI_PROFILE_CARD_CORE_BUSY__?.());
const notifyFixedState=()=>window.dispatchEvent(new window.Event('mumei-profile-card-fixed-state'));

const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const norm=value=>{
 try{
  const u=new URL(String(value||''),location.href);
  u.search='';u.hash='';
  return u.href
 }catch{return String(value||'').trim()}
};
const noteKey=url=>String(url||'').match(/\/n\/(n[a-f0-9]{12})(?:[/?#]|$)/i)?.[1]||'';
const editorArticleKey=()=>location.pathname.match(/^\/notes\/(n[a-z0-9]{8,})\/edit\/?$/i)?.[1]||'';
const runKey=()=>RUN_PREFIX+(editorArticleKey()||'unknown');
const prepKey=()=>PREP_PREFIX+(editorArticleKey()||'unknown');
// The input is the already parsed, canonical JSON snapshot. Copy containers
// while reusing immutable scalars; the existing JSON fallback handles depth
// or unexpected exceptions without changing the stored value-object format.
function cloneCanonicalCheckpoint(value,depth=0){
 if(value===null||typeof value!=='object')return value;
 if(depth>256)throw new Error('Checkpoint clone depth guard');
 if(Array.isArray(value)){const out=new Array(value.length);for(let index=0;index<value.length;index++)out[index]=cloneCanonicalCheckpoint(value[index],depth+1);return out;}
 const out={};for(const key of Object.keys(value)){const item=cloneCanonicalCheckpoint(value[key],depth+1);if(key==='__proto__')Object.defineProperty(out,key,{value:item,writable:true,enumerable:true,configurable:true});else out[key]=item;}return out;
}
function createStoredState(localKey,backupPrefix){
 let activeKey='',memory,hydratedKey='',revision=0,queue=Promise.resolve(),failure=null,draining=false;
 const pending=new Map(),disabledBackup=new Set();
 const select=()=>{const key=localKey();if(activeKey!==key){activeKey=key;memory=undefined;hydratedKey='';revision=0;}return key;};
 const localRead=key=>{try{return JSON.parse(localStorage.getItem(key)||'null')}catch{return null}};
 function read(){
  const key=select();
  if(memory===undefined){
   const saved=localRead(key);
   revision=Math.max(revision,Number(saved?.updatedAt||0));
   memory=saved?.deleted===true?null:saved;
  }
  return memory;
 }
 async function drainBackups(){
  while(pending.size){
   const [articleKey,job]=pending.entries().next().value;pending.delete(articleKey);
   let backupOk=false,timedOut=false,timer=null;
   if(!disabledBackup.has(articleKey)&&typeof GM_setValue==='function'){
    try{
     const write=Promise.resolve().then(()=>GM_setValue(backupPrefix+articleKey,job.envelope)).then(()=>true,()=>false);
     backupOk=await Promise.race([write,new Promise(resolve=>{timer=setTimeout(()=>{timedOut=true;resolve(false)},4000)})]);
    }catch{backupOk=false}
    finally{if(timer!==null)clearTimeout(timer)}
    if(timedOut)disabledBackup.add(articleKey);
   }
   if(!job.localOk&&!backupOk)failure=new Error('途中記録を保存できません。今ある貼り付けは保持しました');
   else if(job.localOk||backupOk)failure=null;
  }
  draining=false;
 }
 function write(value){
  const key=select(),articleKey=editorArticleKey()||'unknown';
  const stamp=Math.max(Date.now(),revision+1,Number(memory?.updatedAt||0)+1);revision=stamp;
  const serialized=value==null?null:JSON.stringify({...value,updatedAt:stamp});
  const snapshot=serialized==null?null:JSON.parse(serialized);
  let backup=null;
  if(snapshot!==null)try{backup=typeof page.structuredClone==='function'?page.structuredClone(snapshot):cloneCanonicalCheckpoint(snapshot)}catch{backup=cloneCanonicalCheckpoint(snapshot)}
  memory=snapshot;
  let localOk=false;try{localStorage.setItem(key,serialized??JSON.stringify({deleted:true,updatedAt:stamp}));localOk=true}catch{}
  const envelope={value:backup,updatedAt:stamp,deleted:snapshot==null,articleKey};
  // Only the newest unsent snapshot for each article needs to reach GM storage.
  // localStorage remains the synchronous per-write safety checkpoint.
  pending.set(articleKey,{envelope,localOk});
  if(!draining){draining=true;queue=queue.then(drainBackups,drainBackups)}
 }
 async function hydrate(){
  const key=select();if(hydratedKey===key)return read();
  const initialRevision=revision,articleKey=editorArticleKey()||'unknown';
  let backup=null;try{if(typeof GM_getValue==='function')backup=await Promise.resolve(GM_getValue(backupPrefix+articleKey,null))}catch{}
  if(activeKey!==key||revision!==initialRevision)return read();
  const local=localRead(key),localStamp=Number(local?.updatedAt||local?.createdAt||0);
  const valid=backup&&backup.articleKey===articleKey&&Number.isFinite(Number(backup.updatedAt));
  memory=valid&&Number(backup.updatedAt)>=localStamp?(backup.deleted?null:backup.value):local?.deleted===true?null:local;
  revision=Math.max(revision,localStamp,valid?Number(backup.updatedAt):0);hydratedKey=key;return memory;
 }
 async function flush(){await queue;if(failure)throw failure;}
 return{read,write,hydrate,flush};
}
const runStore=createStoredState(runKey,'mumei_profile_card_run_backup_v253:');
const prepStore=createStoredState(prepKey,'mumei_profile_card_prep_backup_v253:');
const galleryStore=createStoredState(()=> 'mumei_profile_gallery126_v263:'+(editorArticleKey()||'unknown'),'mumei_profile_gallery126_backup_v263:');
function readRun(){return runStore.read()}
function writeRun(value){runStore.write(value)}
function readPrep(){return prepStore.read()}
function writePrep(value){prepStore.write(value)}
async function hydrateRunBackup(){return runStore.hydrate()}
async function flushRunBackup(){return runStore.flush()}
async function hydratePrepBackup(){return prepStore.hydrate()}
async function flushPrepBackup(){return prepStore.flush()}
page.__MUMEI_PROFILE_CARD_RUN_STORE__={read:readRun,write:writeRun,hydrate:hydrateRunBackup,flush:flushRunBackup};
page.__MUMEI_CREATE_CONTEST_STORE__=()=>createStoredState(()=> 'mumei_autumn_contest_v1:'+(editorArticleKey()||'unknown'),'mumei_autumn_contest_backup_v1:');
page.__MUMEI_PROFILE_CARD_PREP_STORE__={read:readPrep,write:writePrep,hydrate:hydratePrepBackup,flush:flushPrepBackup};
page.__MUMEI_PROFILE_CARD_ENSURE_CARDS_READY__=ensureCardsRunReady;
async function keepAwake(){if(!busy)return false;return page.__MUMEI_PROFILE_CARD_AWAKE__?.acquire('history')??false}
async function releaseAwake(){clearContinuousAssets();await page.__MUMEI_PROFILE_CARD_AWAKE__?.release('history')}
function setStatus(text,bad=false){
 const el=document.getElementById(STATUS);
 if(el){el.textContent=text;el.dataset.bad=bad?'1':'0'}
}
let exportWaiter=null;

const HISTORY_FILTER_PREF='mumei_profile_card_history_filter_v297';
function historyToday(){return new Date(Date.now()+9*3600000).toISOString().slice(0,10)}
function validHistoryDate(text){return /^\d{4}-\d{2}-\d{2}$/.test(text)&&Number.isFinite(Date.parse(text+'T00:00:00Z'))&&new Date(text+'T00:00:00Z').toISOString().slice(0,10)===text}
function selectedHistoryFilter(){
 const panel=document.getElementById(PANEL),period=panel?.querySelector('[data-history-period]')?.value;
 if(!period)return null;
 let fromDate='',toDate='',articleKey='';
 if(panel.querySelector('[data-history-articles]')?.value==='selected'){
  const input=String(panel.querySelector('[data-history-article]')?.value||'').trim();
  articleKey=input.match(/^n[a-f0-9]{12}$/i)?.[0]?.toLowerCase()||summaryIdentity(input).key||'';
  if(!articleKey)throw new Error('スキを受け取った記事のURLを入力してください');
 }
 if(period==='today')fromDate=toDate=historyToday();
 else if(period==='date'||period==='range'){
  fromDate=String(panel.querySelector('[data-history-from]')?.value||'');
  toDate=period==='range'?String(panel.querySelector('[data-history-to]')?.value||''):fromDate;
  if((!articleKey||fromDate||toDate)&&(!validHistoryDate(fromDate)||!validHistoryDate(toDate)||fromDate>toDate))throw new Error('スキされた日付を正しく指定してください');
 }
 return fromDate||articleKey?{fromDate,toDate,articleKey,timezone:'Asia/Tokyo'}:null;
}
function sameHistoryFilter(a,b){return ['fromDate','toDate','articleKey','timezone'].every(key=>String(a?.[key]||'')===String(b?.[key]||''))}
function historyFilterContains(filter,row){
 if(filter.articleKey&&String(row.likedArticleKey||'').toLowerCase()!==filter.articleKey)return false;
 if(!filter.fromDate)return true;
 const at=Date.parse(row.likedAt),from=Date.parse(filter.fromDate+'T00:00:00+09:00'),until=Date.parse(filter.toDate+'T00:00:00+09:00')+86400000;
 return Number.isFinite(at)&&at>=from&&at<until;
}
// Read-only path: must not call restart/resume, load a saved batch or write editor/checkpoint data.
const extractedArticleLikeLists=new WeakMap();
function savedArticleLikesListKey(draft,article){return 'mumei_article_likes_append_list_v1:'+draft+':'+article}
function showArticleLikesList(controls,saved){
 const output=controls.querySelector('[data-article-likes-output]');
 const result=controls.querySelector('[data-article-likes-result]');
 extractedArticleLikeLists.set(controls,saved);
 output.value=saved.people.map(p=>[p.creator,p.actorUrl,p.likedAt].map(value=>String(value||'').replace(/[\t\r\n]+/g,' ')).join('\t')).join('\n');
 result.hidden=!saved.people.length;
}
async function restoreArticleLikesList(controls){
 const draft=editorArticleKey(),filter=selectedHistoryFilter();
 if(!draft||!filter?.articleKey||filter.fromDate||filter.toDate)return null;
 const saved=await Promise.resolve(GM_getValue(savedArticleLikesListKey(draft,filter.articleKey),null));
 if(draft!==editorArticleKey()||!sameHistoryFilter(filter,selectedHistoryFilter()))return null;
 if(!saved?.listId||!sameHistoryFilter(saved.filter,filter)||!Array.isArray(saved.people)||!saved.people.length||saved.people.some(p=>p.likedArticleKey!==filter.articleKey))return null;
 showArticleLikesList(controls,saved);
 return saved;
}
async function extractArticleLikesOnly(controls){
 const button=controls.querySelector('[data-a="read-article-likes"]');
 const result=controls.querySelector('[data-article-likes-result]');
 const output=controls.querySelector('[data-article-likes-output]');
 if(busy||exportWaiter||coreBusy()){setStatus('別の処理を実行中です。終了後に取得してください',true);return;}
 if(!thumbnailEditorAvailable())return;
 extractedArticleLikeLists.delete(controls);result.hidden=true;output.value='';
 let filter;
 try{
  filter=selectedHistoryFilter();
  if(!filter?.articleKey)throw Error('「記事を指定」でスキを受け取った記事URLを入力してください');
  if(filter.fromDate||filter.toDate)throw Error('一覧だけ取得するには「指定なし（全期間）」を選んでください');
 }catch(error){setStatus('スキ一覧の取得停止：'+error.message,true);return;}
 const draftKey=editorArticleKey();
 busy=true;stopRequested=false;pauseRequested=false;button.disabled=true;notifyFixedState();
 try{
  if(await restoreArticleLikesList(controls)){
   setStatus('保存済みのスキ一覧を復元しました。追加の続きから進めます');return;
  }
  const people=await collectArticleLikers({mode:'all',historyFilter:filter});
  if(stopRequested||pauseRequested)throw Error('取得を中断しました');
  if(draftKey!==editorArticleKey())throw Error('編集中の記事が変わりました');
  const current=selectedHistoryFilter();
  if(!sameHistoryFilter(filter,current))throw Error('取得中に記事または期間が変更されました');
  if(people.length){
   const saved={filter,people,listId:String(Date.now())};
   await Promise.resolve(GM_setValue(savedArticleLikesListKey(draftKey,filter.articleKey),saved));
   if(draftKey!==editorArticleKey()||!sameHistoryFilter(filter,selectedHistoryFilter()))return;
   showArticleLikesList(controls,saved);
  }
  setStatus('スキ一覧 '+people.length+'人｜本文・貼り付け履歴は変更していません');
 }catch(error){setStatus('スキ一覧の取得停止：'+(error?.message||String(error)),true);}
 finally{button.disabled=false;busy=false;notifyFixedState();}
}
function patchHistoryFilterPanel(panel,detail){
 let controls=detail.querySelector('[data-history-filter]');
 if(controls)return;
 controls=document.createElement('div');controls.dataset.historyFilter='';
 controls.style.cssText='display:grid;gap:6px;margin:8px 0;padding:8px;border:1px solid #355064;border-radius:9px';
 controls.innerHTML=`
  <label>スキを受け取った記事<select data-history-articles style="width:100%;min-width:0"><option value="all">全記事（過去の記事を含む）</option><option value="selected">記事を指定</option></select></label>
  <label data-history-article-field hidden>記事URL<input data-history-article type="url" placeholder="https://note.com/…/n/…" style="width:100%;min-width:0;box-sizing:border-box"></label>
  <label>スキされた日（日本時間）<select data-history-period style="width:100%;min-width:0"><option value="all">指定なし（全期間）</option><option value="today">今日</option><option value="date">指定日</option><option value="range">期間指定</option></select></label>
  <div data-history-dates hidden><div style="display:flex;gap:6px"><label style="min-width:0;flex:1">日付<input data-history-from type="date" style="width:100%;min-width:0;box-sizing:border-box"></label><label data-history-until hidden style="min-width:0;flex:1">終了日<input data-history-to type="date" style="width:100%;min-width:0;box-sizing:border-box"></label></div></div>
  <button type="button" data-a="history-today">今日・全記事に設定</button>
  <button type="button" data-a="read-article-likes" hidden>記事URLからスキ一覧だけ取得</button>
  <label data-article-likes-count-label hidden>追加する上限<input type="number" data-article-likes-count min="1" max="200" value="200" style="width:100%;box-sizing:border-box"></label>
  <button type="button" data-a="append-article-likes" hidden>極薄を追加・続きから（名前のみ）</button>
  <div data-article-likes-result hidden><label>名前・クリエイターURL・スキ日時（取得できた場合）
   <textarea data-article-likes-output aria-label="記事のスキ一覧" readonly rows="5" style="width:100%;min-width:0;box-sizing:border-box"></textarea>
  </label>
  </div>`;
 (detail.querySelector('.special-actions')||detail.lastElementChild)?.before(controls);
 let saved={};try{saved=JSON.parse(localStorage.getItem(HISTORY_FILTER_PREF)||'{}')||{}}catch{}
 const field=name=>controls.querySelector('[data-history-'+name+']');
 field('period').value=['today','date','range','all'].includes(saved.period)?saved.period:'all';
 field('from').value=saved.fromDate===''||validHistoryDate(saved.fromDate||'')?saved.fromDate:historyToday();
 field('to').value=saved.toDate===''||validHistoryDate(saved.toDate||'')?saved.toDate:historyToday();
 field('articles').value=saved.articles==='selected'?'selected':'all';field('article').value=String(saved.article||'');
 const readButton=controls.querySelector('[data-a="read-article-likes"]');
 const appendButton=controls.querySelector('[data-a="append-article-likes"]');
 bindPanelAction(appendButton,'click:append-article-likes',async event=>{
  event.preventDefault();
  if(appendButton.disabled)return;
  try{
   const current=selectedHistoryFilter(),fromMemory=extractedArticleLikeLists.get(controls);
   appendButton.disabled=true;
   const cached=fromMemory&&sameHistoryFilter(current,fromMemory.filter)?fromMemory:await restoreArticleLikesList(controls);
   const url=field('article').value.trim();
   const count=Number(controls.querySelector('[data-article-likes-count]').value);
   if(!cached||!sameHistoryFilter(current,cached.filter)||summaryIdentity(url).key!==cached.filter.articleKey)throw Error('この記事URLのスキ一覧を先に取得してください');
   if(!Number.isSafeInteger(count)||count<1||count>200)throw Error('追加する上限を1〜200で指定してください');
   const append=page.__MUMEI_PROFILE_CARD_APPEND_ARTICLE_LIKES__;
   if(typeof append!=='function')throw Error('追加機能を読み込めませんでした');
   appendButton.disabled=true;
   await append({url,key:cached.filter.articleKey,people:cached.people,count,listId:cached.listId});
  }catch(error){setStatus('極薄追加停止：'+(error?.message||String(error)),true);}
  finally{appendButton.disabled=false;}
 });
 bindPanelAction(readButton,'click:read-article-likes',event=>{event.preventDefault();void extractArticleLikesOnly(controls)});
 const update=()=>{
  const period=field('period').value,selected=field('articles').value==='selected';
  readButton.hidden=!selected;appendButton.hidden=!selected;controls.querySelector('[data-article-likes-count-label]').hidden=!selected;
  controls.querySelector('[data-history-dates]').hidden=!['date','range'].includes(period);
  controls.querySelector('[data-history-until]').hidden=period!=='range';controls.querySelector('[data-history-article-field]').hidden=!selected;
 };
 const save=()=>{update();try{localStorage.setItem(HISTORY_FILTER_PREF,JSON.stringify({period:field('period').value,fromDate:field('from').value,toDate:field('to').value,articles:field('articles').value,article:field('article').value}))}catch{}};
 field('articles').addEventListener('change',()=>{
  if(field('articles').value==='selected')field('period').value='all';
 });
 controls.addEventListener('change',save);controls.addEventListener('input',save);
 bindPanelAction(controls.querySelector('[data-a="history-today"]'),'click:today',event=>{event.preventDefault();field('period').value='today';field('articles').value='all';save();setStatus('今日（日本時間）・全記事に設定しました｜「履歴から開始」で取得')});
 update();
}

function historyArticleChoice(value){return ['oldest','fixed','latest','pinned'].includes(value)?value:'latest'}
function historyOptions(run=null,choiceOverride=null){
 if(run?.likesHistoryFix230||run?.likesHistory){
  // Old quota-fragment backups did not store a count; their original plan
  // was 300 people. The new UI default must not reinterpret those backups.
  const count=Number(run.historyRequestedCount)||(Array.isArray(run.rows)&&run.rows.at(-1)?.finalMarker?run.rows.length-1:Number(run.count)||300);
  const choice=historySavedChoice(run);if(!choice)throw historySelectionError(null,'保存済みの選択条件が未確認です');
  return{mode:run.mode==='all'?'all':'number',count,target:run.mode==='all'?Infinity:count,historyFilter:run.historyFilter||null,articleLikesDirect:run.articleLikesDirect===true,choice};
 }
 const panel=document.getElementById(PANEL),mode=panel?.querySelector('[data-mode]')?.value==='all'?'all':'number';
 const count=Number(panel?.querySelector('[data-count]')?.value||200);
 if(mode==='number'&&(!Number.isInteger(count)||count<1||count>HISTORY_CANDIDATE_CAP))throw new Error('スキ履歴の件数は1〜'+HISTORY_CANDIDATE_CAP+'人で指定してください');
 const historyFilter=selectedHistoryFilter(),choice=choiceOverride??panel?.querySelector('button[data-choice].on')?.dataset.choice;
 if(!historyChoiceValid(choice))throw historySelectionError(null,'画面の記事選択条件を確認できません');
 const articleLikesDirect=Boolean(historyFilter?.articleKey&&!historyFilter.fromDate&&!historyFilter.toDate);
 return{mode,count:mode==='all'?HISTORY_CANDIDATE_CAP:count,target:mode==='all'?Infinity:count,historyFilter,articleLikesDirect,choice};
}
function sameHistorySelection(run,options){
 if(!run?.likesHistoryFix230)return false;
 const prior=historyOptions(run);
 return prior.mode===options.mode&&(options.mode==='all'||prior.count===options.count)&&prior.articleLikesDirect===Boolean(options.articleLikesDirect)&&prior.choice===historyArticleChoice(options.choice)&&sameHistoryFilter(prior.historyFilter,options.historyFilter);
}
function checkpointHistoryOptions(saved,bridge=null){
 const article=saved?.articleLikes,stored=historySavedChoice(saved),bridged=historySavedChoice(bridge);
 if(stored&&bridged&&stored!==bridged)throw historySelectionError(null,'途中記録とスキ履歴の選択条件が一致しません');
 const choice=stored||bridged;
 if(!choice)throw historySelectionError(null,'再開する記事の選択条件が記録されていません');
 if(article){
  const {mode,count,historyFilter}=article;
  return{mode,count,target:mode==='all'?Infinity:count,historyFilter,articleLikesDirect:true,resumeArticleLikes:true,choice};
 }
 const token=String(saved?.signature||'').match(/\|(all|\d+)\|(?:eligible-v251(?:\|(?:oldest|fixed|latest|pinned))?|exact-v250)$/)?.[1];
 if(token)return{mode:token==='all'?'all':'number',count:token==='all'?HISTORY_CANDIDATE_CAP:Number(token),target:token==='all'?Infinity:Number(token),historyFilter:saved.historyFilter||bridge?.historyFilter||null,choice};
 if(saved?.historyFilter||bridge?.historyFilter)return{mode:'all',count:HISTORY_CANDIDATE_CAP,target:Infinity,historyFilter:saved?.historyFilter||bridge.historyFilter,choice};
 return historyOptions(null,choice);
}
async function collectArticleLikers(requested){
 const {articleKey}=requested.historyFilter,people=[],pages=new Set();
 for(let pageNumber=1;pageNumber<=200;pageNumber++){
  if(stopRequested)throw new Error('停止しました');
  checkPause();
  const payload=await xhrJSON('https://note.com/api/v3/notes/'+encodeURIComponent(articleKey)+'/likes?page='+pageNumber+'&per=50');
  const data=payload?.data,likes=data?.likes;
  if(!Array.isArray(likes))throw new Error('指定記事のスキ一覧を確認できません');
  if(likes.length){
   const signature=JSON.stringify(likes.map(like=>[like?.user?.key??like?.user?.id??like?.user?.urlname,like?.created_at??like?.createdAt]));
   if(pages.has(signature))throw new Error('記事のスキ一覧の次ページを取得できません');
   pages.add(signature);
   for(const like of likes){
    const person=parseLiker(like,mediaUrl);
    if(person)people.push({...person,likedArticleKey:articleKey,likedAt:String(like.created_at||like.createdAt||'')});
   }
  }
  const unique=uniquePeople(people);
  setStatus('記事のスキ一覧｜'+unique.length+'人を確認');
  if(unique.length>HISTORY_CANDIDATE_CAP&&requested.mode==='all')throw new Error('記事のスキが'+HISTORY_CANDIDATE_CAP+'人を超えています。件数を指定してください');
  if(!likes.length||payload.is_last_page===true||payload.isLastPage===true||data.is_last_page===true||data.isLastPage===true||requested.mode==='number'&&unique.length>=HISTORY_CANDIDATE_CAP)return unique.slice(0,HISTORY_CANDIDATE_CAP);
 }
 throw new Error('記事のスキ一覧の最終ページを確認できません');
}
// Scoped to the existing "スキのお釣り" article; do not reinterpret old run receipts.
const HISTORY_UNLISTED_ARTICLE='n60c07768f8e0';
function historyListedAccount(value){
 const m=String(value||'').trim().match(/^(?:https:\/\/(?:www\.)?note\.com)?\/([a-z0-9_-]+)\/n\/n[a-f0-9]{12}\/?(?:[?#].*)?$/i);
 return m?m[1].toLowerCase():'';
}
function historyCaptionIdentity(value){
 return String(value||'').normalize('NFKC').replace(/[\u200B-\u200F\uFE0E\uFE0F\uFEFF]/gu,'').trim().replace(/さん$/u,'').replace(/\s+/gu,'');
}
function historyListedEvidence(){
 const accounts=new Set(),captions=new Set();
 const add=(urls,caption)=>{
  const ids=urls.map(historyListedAccount).filter(Boolean);
  ids.forEach(id=>accounts.add(id));
  if(!ids.length){
   const key=historyCaptionIdentity(caption);
   if(key&&key.length<=180)captions.add(key);
  }
 };
 return {accounts,captions,add};
}
function historyFilterUnlisted(people,evidence){
 const kept=[],excluded=[];
 for(const person of people){
  const account=canonicalUrlname(person),caption=historyCaptionIdentity(person.creator);
  const reason=evidence.accounts.has(account)?'掲載済みID':caption&&evidence.captions.has(caption)?'掲載済み・同名キャプション':'';
  if(reason)excluded.push({urlname:account,creator:person.creator,reason});else kept.push(person);
 }
 return {kept,excluded};
}
async function historyExistingIntroductions(articleKey,view){
 if(!view)throw Error('編集中の本文を確認できません');
 const evidence=historyListedEvidence();
 for(const {node} of imageNodes(view))evidence.add([node.attrs?.link,node.attrs?.href],node.textContent);
 for(const {node} of embedNodes(view))evidence.add([node.attrs?.src,node.attrs?.url,node.attrs?.href],'');
 if(editorArticleKey()!==articleKey){
  const note=(await xhrJSON('https://note.com/api/v3/notes/'+encodeURIComponent(articleKey)))?.data;
  if(note?.key!==articleKey||String(note?.user?.urlname||note?.author?.urlname||'').toLowerCase()!=='ss_yr'||typeof note.body!=='string'||!note.body.trim())
   throw Error('元記事の掲載済み紹介を確認できません。重複防止のため停止しました');
  const doc=new DOMParser().parseFromString(note.body,'text/html'),source=historyListedEvidence();
  for(const figure of doc.querySelectorAll('figure')){
   const urls=[figure.getAttribute('data-src'),figure.getAttribute('data-url'),figure.getAttribute('data-link'),...Array.from(figure.querySelectorAll('a[href]'),a=>a.getAttribute('href'))];
   for(const img of figure.querySelectorAll('img'))urls.push(img.getAttribute('data-link'),img.getAttribute('data-href'),img.closest('a[href]')?.getAttribute('href'));
   source.add(urls,figure.querySelector('figcaption')?.textContent);
  }
  for(const img of doc.querySelectorAll('img'))if(!img.closest('figure'))source.add([img.getAttribute('data-link'),img.getAttribute('data-href'),img.closest('a[href]')?.getAttribute('href')],'');
  if(!source.accounts.size&&!source.captions.size)throw Error('元記事の画像リンク・キャプションを取得できません。重複防止のため停止しました');
  for(const id of source.accounts)evidence.accounts.add(id);
  for(const caption of source.captions)evidence.captions.add(caption);
 }
 if(!evidence.accounts.size&&!evidence.captions.size)throw Error('掲載済み画像のリンク・名前を確認できません。元の記事の編集画面を開いてください');
 return evidence;
}
async function prepareArticleLikers(requested){
 const {mode,count,historyFilter}=requested;
 const previous=readPrep()?.articleLikes;
 if(requested.resumeArticleLikes&&previous?.people?.length&&sameHistoryFilter(previous.historyFilter,historyFilter))return;
 const draftKey=editorArticleKey(),selection={mode,count,historyFilter,choice:historyArticleChoice(requested.choice),at:Date.now(),people:null};
 const unlisted=historyFilter?.articleKey===HISTORY_UNLISTED_ARTICLE;
 const view=unlisted?findView():null,originalDoc=view?.state.doc;
 const evidence=unlisted?await historyExistingIntroductions(historyFilter.articleKey,view):null;
 if(unlisted&&evidence.accounts.has('fuku444'))throw Error('既存の実績の算数を確認しました。従来の履歴機能は末尾に同じ記事を追加するため、重複防止で停止しました');
 writePrep({articleLikes:selection});
 await flushPrepBackup();
 const people=await collectArticleLikers(requested);
 if(stopRequested)throw new Error('停止しました');
 checkPause();
 if(editorArticleKey()!==draftKey)throw new Error('編集中の記事が変わりました。貼り付け先の記事で実行してください');
 if(!people.length)throw new Error('指定記事に、表示できるスキのクリエイターがいません');
 if(unlisted&&(!findView()||findView()!==view||!view.state.doc.eq(originalDoc)))throw Error('掲載済みの本文が変わりました。再度取得してください');
 const result=evidence?historyFilterUnlisted(people,evidence):{kept:people,excluded:[]};
 if(!result.kept.length)throw Error('未掲載クリエイター0人｜掲載済み除外 '+result.excluded.length+'人');
 writePrep({articleLikes:{...selection,people:result.kept,...(unlisted?{existingExcluded:result.excluded,existingCompared:people.length}:{} )}});
 if(unlisted)setStatus('スキ履歴 '+people.length+'人｜掲載済み除外 '+result.excluded.length+'人｜未掲載 '+result.kept.length+'人');
 await flushPrepBackup();
}
async function historyBridge(selection){
 if(!selection?.articleLikesDirect)return Promise.resolve(GM_getValue(BRIDGE_KEY,null));
 const article=readPrep()?.articleLikes;
 return article&&sameHistoryFilter(article.historyFilter,selection.historyFilter)?article:null;
}
function historyExportCount(options){return options.historyFilter||options.mode==='all'?HISTORY_CANDIDATE_CAP:Math.min(HISTORY_CANDIDATE_CAP,Math.max(options.count+20,options.count*3));}
function prepareLikesHistoryExport(options=historyOptions()){
 requireThumbnailEditor();
 if(exportWaiter)return exportWaiter.promise;
 const requestId='likes300-'+Date.now()+'-'+Math.random().toString(36).slice(2),url=new URL('https://mumei-s.github.io/note-insight/note-profile-card-paster-history-export.html');
 url.searchParams.set('request',requestId);url.searchParams.set('count',String(historyExportCount(options)));url.searchParams.set('unique','1');url.searchParams.set('scope',options.historyFilter?'filtered-likes':'recent-likes');
 if(options.historyFilter)for(const [key,value]of Object.entries(options.historyFilter))url.searchParams.set(key,value);
 const popup=window.open(url.href,'_blank');
 if(!popup)return Promise.reject(new Error('スキ履歴取得画面を開けません。ブラウザのポップアップを確認してください'));
 let resolve,reject;const promise=new Promise((ok,fail)=>{resolve=ok;reject=fail});
 const timer=setTimeout(()=>{if(exportWaiter?.requestId===requestId){exportWaiter=null;notifyFixedState();try{popup.close()}catch{}reject(new Error('スキ履歴の取得待ちが時間切れになりました'));}},120000);
 exportWaiter={requestId,popup,promise,resolve,reject,timer,historyFilter:options.historyFilter||null,choice:historyArticleChoice(options.choice)};notifyFixedState();setStatus('スキ履歴だけを取得中｜取得後、この編集画面で貼り付け');return promise;
}
window.addEventListener('message',async event=>{
 const waiting=exportWaiter,payload=event.data;
 if(!waiting||event.origin!=='https://mumei-s.github.io'||event.source!==waiting.popup||payload?.type!=='MUMEI_INSIGHT_LIKES_V1'||payload.requestId!==waiting.requestId)return;
 exportWaiter=null;clearTimeout(waiting.timer);notifyFixedState();
 try{
  if(payload.ok!==true)throw new Error(String(payload.error||'スキ履歴取得失敗'));
  if(waiting.historyFilter&&(payload.apiVersion!==2||payload.scope!=='filtered-likes'||!sameHistoryFilter(waiting.historyFilter,payload.filter)))throw new Error('日付・記事の絞り込み結果を確認できません');
  if(waiting.historyFilter&&(payload.rows||[]).some(row=>!historyFilterContains(waiting.historyFilter,row)))throw new Error('指定した日付・記事と異なるスキ履歴を検出しました');
  const people=uniquePeople(Array.isArray(payload.rows)?payload.rows:[]);
  if(!people.length)throw new Error('スキ履歴に対象のクリエイターがありません');
  await Promise.resolve(GM_setValue(BRIDGE_KEY,{version:297,scope:waiting.historyFilter?'filtered-likes':'recent-likes',historyFilter:waiting.historyFilter,choice:waiting.choice,at:Date.now(),people}));
  setStatus('スキ履歴 '+people.length+'人を受け取りました');waiting.resolve(people);
 }catch(error){waiting.reject(error);}
});
function startFixed300(options=historyOptions()){
 if(busy||exportWaiter||coreBusy()){setStatus('実行中です。先に「停止」を押してください',true);return;}
 page.__MUMEI_LEAVE_CONTEST_MODE__?.();
 const run=readRun();
 if(run?.likesHistoryFix230&&Array.isArray(run.rows)&&run.rows.length>1)return createFixed300();
 if(options.articleLikesDirect)return createFixed300(options);
 return prepareLikesHistoryExport(options).then(()=>createFixed300(options)).catch(error=>setStatus('取得停止：'+(error?.message||String(error)),true));
}
function mediaUrl(value){
 let raw='';
 if(typeof value==='string')raw=value;
 else if(value&&typeof value==='object')raw=value.url||value.src||value.path||value.image_url||value.imageUrl||'';
 raw=String(raw||'').trim();
 if(!raw)return'';
 if(raw.startsWith('//'))return'https:'+raw;
 if(/^https?:\/\//i.test(raw))return raw;
 if(raw.startsWith('/'))return'https://assets.st-note.com'+raw;
 if(/^production\//i.test(raw))return'https://assets.st-note.com/'+raw;
 return raw
}
async function xhr(url,responseType='text',timeout=60000){
 if(stopRequested)throw new Error('停止しました');
 return thumbnailTraffic.read(url,responseType,()=>xhrNetwork(url,responseType,timeout)).then(value=>{if(stopRequested)throw new Error('停止しました');return value});
}
async function xhrNetwork(url,responseType='text',timeout=60000){
 // Retry only this read request, once. Native uploads and editor transactions
 // are never repeated, and a deliberate stop always takes precedence.
 for(let attempt=0;attempt<2;attempt++){
  if(stopRequested)throw new Error('停止しました');
  try{return await new Promise((resolve,reject)=>{
   let request=null,completed=false;
   const done=()=>{completed=true;if(request)activeRequests.delete(request)};
   const fail=(message,code)=>{
    done();
    const error=new Error(stopRequested?'停止しました':message+' '+url);
    error.code=stopRequested?'STOPPED':code;reject(error);
   };
   request=GM_xmlhttpRequest({
    method:'GET',url,responseType,timeout,
    headers:{Accept:responseType==='blob'?'image/avif,image/webp,image/png,image/jpeg,*/*':'application/json,text/html,*/*'},
    onload:r=>{
     done();
     if(stopRequested){reject(new Error('停止しました'));return}
     if(r.status>=200&&r.status<300)resolve(r.response);
     else reject(new Error('GET '+r.status+' '+url))
    },
    onerror:()=>fail('通信失敗','REQUEST_FAILED'),
    ontimeout:()=>fail('通信タイムアウト','REQUEST_TIMEOUT'),
    onabort:()=>fail('通信が中断されました','REQUEST_ABORTED')
   });
   if(request&&!completed)activeRequests.add(request)
  })}catch(error){
   if(stopRequested)throw new Error('停止しました');
   if(pauseRequested&&!nativeImageUploadActive)checkPause();
   if(attempt||nativeImageUploadActive||!['REQUEST_FAILED','REQUEST_TIMEOUT','REQUEST_ABORTED'].includes(error?.code))throw error;
   await sleep(180);
   if(stopRequested)throw new Error('停止しました');
   if(nativeImageUploadActive)throw error;
  }
 }
}
async function xhrJSON(url){
 const raw=await xhr(url,'text');
 try{return JSON.parse(String(raw||''))}
 catch{throw new Error('JSON解析失敗 '+url)}
}
function abortRequests(){
 for(const request of [...activeRequests]){try{request.abort?.()}catch{}}
 activeRequests.clear()
}

function webpackRequire(){
 const chunks=page.webpackChunk_N_E;
 if(!chunks||typeof chunks.push!=='function')return null;
 let requireFn=null;
 const id=997000000+Math.floor(Math.random()*900000);
 try{chunks.push([[id],{},r=>{requireFn=r}])}catch{}
 return requireFn
}
function nativeEditorFunction(kind){
 const req=webpackRequire(),image=kind==='image';
 const label=image?'note正規画像処理':'note正規URLカード処理';
 if(typeof req!=='function')throw new Error(label+'を取得できません');
 const source=value=>{try{return typeof value==='function'?Function.prototype.toString.call(value):''}catch{return''}};
 const fingerprint=text=>image?/Array\.from/.test(text)&&/imageUploading/.test(text)&&/entries/.test(text):text.includes('state.selection')&&text.includes('nodeBefore')&&text.includes('replaceRangeWith')&&text.includes('.then');
 const matches=new Set();
 const inspect=exports=>{
  const values=[exports];
  if(exports&&(typeof exports==='object'||typeof exports==='function')){
   let keys=[];try{keys=Object.getOwnPropertyNames(exports)}catch{}
   for(const key of keys){try{values.push(exports[key])}catch{}}
  }
  for(const value of values)if(typeof value==='function'&&value.length===(image?4:1)&&fingerprint(source(value)))matches.add(value);
 };
 // Current note builds expose registered factories (.m), but need not expose
 // the module cache (.c). Inspect cached exports when available, without
 // calling any candidate upload/card function to probe its behavior.
 let cached=[];try{cached=Object.values(req.c||{})}catch{}
 for(const entry of cached){try{inspect(entry?.exports)}catch{}}
 if(!matches.size){
  const factories=new Map();
  const register=map=>{
   let keys=[];try{keys=Object.keys(map||{})}catch{}
   for(const key of keys)if(!factories.has(key)){try{if(typeof map[key]==='function')factories.set(key,map[key])}catch{}}
  };
  try{register(req.m)}catch{}
  // Some runtime builds hide .m. Already registered chunk tables provide the
  // same factories; prefer the runtime table when both expose the same ID.
  const chunks=page.webpackChunk_N_E;
  if(Array.isArray(chunks))for(const chunk of chunks){try{register(chunk?.[1])}catch{}}
  const candidates=[...factories].filter(([,factory])=>fingerprint(source(factory)));
  if(candidates.length>16)throw new Error(label+'の候補が多すぎるため停止しました。本文は保持しています');
  // Load only modules whose registered source contains the complete native
  // fingerprint. Never execute unrelated module factories or test uploads.
  for(const [id] of candidates){try{inspect(req(id))}catch{}}
 }
 if(matches.size!==1)throw new Error(matches.size?label+'の候補を一意に確認できません。本文は保持しています':label+'を取得できません');
 return matches.values().next().value;
}
function looksLikeView(value){
 try{return Boolean(value&&typeof value==='object'&&value.state?.doc&&value.state?.schema&&typeof value.dispatch==='function'&&value.dom&&typeof value.posAtDOM==='function')}
 catch{return false}
}
function findView(){
 if(!thumbnailEditorAvailable())return null;
 if(looksLikeView(viewCache)&&viewCache.dom?.isConnected)return viewCache;
 const root=document.querySelector('.ProseMirror[contenteditable="true"]')||document.querySelector('.ProseMirror');
 if(!root)return null;
 const seen=new Set(),queue=[];
 let seed=root;
 for(let i=0;i<6&&seed;i++,seed=seed.parentElement)queue.push([seed,0]);
 let checked=0;
 while(queue.length&&checked++<14000){
  const [value,depth]=queue.shift();
  if(!value||seen.has(value))continue;
  seen.add(value);
  if(looksLikeView(value))return viewCache=value;
  let keys=[];
  try{keys=Object.getOwnPropertyNames(value)}catch{continue}
  for(const key of keys){
   if(['window','document','ownerDocument','parentNode','children','childNodes','style'].includes(key))continue;
   let next;
   try{next=value[key]}catch{continue}
   if(looksLikeView(next))return viewCache=next;
   if(depth<7&&next&&(typeof next==='object'||typeof next==='function')&&next!==page&&next!==document)queue.push([next,depth+1])
  }
 }
 return null
}
function nativeImageCommand(){
 requireThumbnailEditor();
 if(imageCommandCache)return imageCommandCache;
 return imageCommandCache=nativeEditorFunction('image');
}
function selectionApi(){
 if(selectionCache)return selectionCache;
 const current=findView()?.state?.selection?.constructor;
 if(typeof current?.atEnd==='function'&&typeof current?.near==='function')return selectionCache=current;
 const req=webpackRequire();let mod;try{mod=req?.(44044)}catch{}
 const Selection=mod?.Y1;
 if(typeof Selection?.atEnd!=='function')throw new Error('note内部Selectionを取得できません');
 return selectionCache=Selection;
}

const documentNodeIndex=new WeakMap();
function cachedDocumentNodes(view){
 const doc=view.state.doc;
 let entry=documentNodeIndex.get(doc);
 if(!entry){
  const images=[],embeds=[];
  doc.descendants((node,pos)=>{
   if(node.type?.name==='image')images.push({node,pos});
   else if(node.type?.name==='embed')embeds.push({node,pos});
  });
  entry={images,embeds};
  documentNodeIndex.set(doc,entry);
 }
 return entry;
}
function imageNodes(view){return cachedDocumentNodes(view).images.slice()}

function embedNodes(view){return cachedDocumentNodes(view).embeds.slice()}
function cardKey(hit){return String(hit?.node?.attrs?.embeddedContentKey||'')}
function remoteImage(node){
 const src=String(node?.attrs?.src||'');
 return /^https:\/\//i.test(src)&&!/raw\.githubusercontent\.com/i.test(src)
}
async function waitNewNoteImage(view,beforeIds,timeout=45000){return continuousWaitForImage(view,beforeIds,timeout)}
function relinkCaption(view,hit,row){
 const node=view.state.doc.nodeAt(hit.pos)||hit.node;
 if(node?.type?.name!=='image')throw new Error('画像ノードを確認できません');
 const caption=row.preparedCaption??(String(row.creator||'').trim().endsWith('さん')?String(row.creator||'').trim():String(row.creator||'').trim()+'さん');
 const replacement=node.type.create({...node.attrs,link:row.url},view.state.schema.text(caption),node.marks);
 view.dispatch(view.state.tr.replaceWith(hit.pos,hit.pos+node.nodeSize,replacement));
 const id=String(replacement.attrs?.id||'');
 const after=imageNodes(view).find(x=>id&&String(x.node.attrs?.id||'')===id)||imageNodes(view).find(x=>x.pos===hit.pos);
 if(!after||norm(after.node.attrs?.link)!==norm(row.url)||String(after.node.textContent||'').trim()!==caption)throw new Error('画像リンク・名前キャプション設定に失敗しました');
 return after
}
function setSelectionForInsert(view,pos){
 const max=view.state.doc.content.size;
 const at=Math.max(0,Math.min(max,Number(pos)||0));
 const Selection=selectionApi();
 const resolved=view.state.doc.resolve(at);
 const selection=typeof Selection.near==='function'?Selection.near(resolved):Selection.atEnd(view.state.doc);
 view.dispatch(view.state.tr.setSelection(selection).scrollIntoView());
 view.focus();
 return view.state.selection.from
}

const continuousAssets=new Map();
function clearContinuousAssets(){
 for(const entry of continuousAssets.values())entry.promise.then(image=>{if(!entry.claimed)try{image?.close?.()}catch{}});
 continuousAssets.clear();
}
function warmContinuousAssets(row){
 if(row?.preparedSha256)return;
 const run=readRun();if(!run?.rows?.length||run.gallery126||stopRequested)return;
 const position=run.rows.findIndex(person=>norm(person.url)===norm(row.url));
 clearContinuousAssets();
 const next=run.rows[position+1];if(position<0||!next)return;
 for(const [value,width]of[[next.actorImageUrl,160],[next.thumbUrl,720]]){
  if(!value)continue;
  const url=galleryAssetUrl(value,width);if(continuousAssets.has(url))continue;
  const entry={claimed:false,promise:null};
  entry.promise=Promise.resolve().then(()=>bitmapFromUrl(url)).catch(()=>null);
  continuousAssets.set(url,entry);
 }
}
async function continuousBitmap(url){
 const entry=continuousAssets.get(url);
 if(!entry)return bitmapFromUrl(url);
 continuousAssets.delete(url);entry.claimed=true;
 const image=await entry.promise;
 return image||bitmapFromUrl(url);
}
function completedContinuousCount(rows,records){
 const completed=new Set((Array.isArray(records)?records:[]).map(item=>norm(item.url)));
 let done=0;while(done<rows.length&&completed.has(norm(rows[done].url)))done++;
 if(rows.slice(done).some(row=>completed.has(norm(row.url))))throw new Error('途中記録の順序が一致しません。完成分は保持しています');
 return done;
}
function validateContinuousImageIds(view,records){
 const tracked=new Set((records||[]).map(item=>String(item.id||'')).filter(Boolean)),seen=new Set();
 for(const hit of imageNodes(view)){
  const id=String(hit.node.attrs?.id||'');if(!tracked.has(id))continue;
  if(seen.has(id))throw new Error('保存済み画像を一つに確認できません。完成分は保持しています');
  seen.add(id);
 }
}
async function continuousWaitForImage(view,beforeIds,timeout){
 return new Promise((resolve,reject)=>{
  let timer=null,observer=null,finished=false,deadline=Date.now()+Math.min(45000,Math.max(1000,Number(timeout)||45000));
  const cleanup=()=>{clearTimeout(timer);observer?.disconnect();document.removeEventListener?.('visibilitychange',visibility);page.removeEventListener?.('online',signal)};
  const finish=(error,hit)=>{if(finished)return;finished=true;cleanup();error?reject(error):resolve(hit)};
  function visibility(){
    if(!document.hidden)void page.__MUMEI_PROFILE_CARD_AWAKE__?.ensure();
    signal();
   }
  function signal(){if(!finished){clearTimeout(timer);timer=setTimeout(inspect,0)}}
  function inspect(){
   if(finished)return;
   try{
    const fresh=imageNodes(view).filter(hit=>{const id=String(hit.node.attrs?.id||'');return id&&!beforeIds.has(id)&&remoteImage(hit.node)});
    if(fresh.length===1){finish(null,fresh[0]);return}
    if(fresh.length>1){finish(new Error('複数の新しい画像を検出しました。完成分は保持しています'));return}
    if(stopRequested){finish(new Error('停止しました'));return}
    if(Date.now()>=deadline){finish(new Error('note画像アップロードの応答が45秒以内に確認できません。今回分の作成記録は保持。下書き保存→画面再読み込み→再開してください'));return}
    timer=setTimeout(inspect,Math.max(1,Math.min(document.hidden?1000:500,deadline-Date.now())));
   }catch(error){finish(error)}
  }
  try{if(view.dom&&typeof page.MutationObserver==='function'){observer=new page.MutationObserver(signal);observer.observe(view.dom,{childList:true,subtree:true,attributes:true})}}catch{observer=null}
  document.addEventListener?.('visibilitychange',visibility);page.addEventListener?.('online',signal);
  inspect();
 });
}

async function uploadOne(view,row,file,insertPos){
 requireThumbnailEditor();
 assertCreatorAllowed(row);
 const before=new Set(imageNodes(view).map(x=>String(x.node.attrs?.id||'')).filter(Boolean));
 const selected=setSelectionForInsert(view,insertPos);
 const dt=new page.DataTransfer();
 dt.items.add(file);
 nativeImageUploadActive=true;
 try{
  if(nativeImageCommand()(view,dt.files,Math.max(0,selected-1),'image')!==true)throw new Error(row.index+'番 画像アップロードを開始できません');
  thumbnailTraffic.add('upload',file.size);thumbnailTraffic.add('uploads');
  const hit=await waitNewNoteImage(view,before);
  const linked=relinkCaption(view,hit,row);
  const actual=imageNodes(view).find(x=>{
   const id=String(linked?.node?.attrs?.id||'');
   return (id&&String(x.node.attrs?.id||'')===id)||x.pos===linked.pos
  })||linked;
  return{hit:actual,nextPos:actual.pos+actual.node.nodeSize}
 }finally{nativeImageUploadActive=false}
}
function cardAnchorFromSelection(view){
 const sel=view.state.selection,$from=sel.$from;
 if(!$from)return view.state.doc.content.size;
 try{
  if($from.depth>=1){
   const node=$from.node(1),before=$from.before(1);
   if(node?.type===view.state.schema.nodes.paragraph&&!String(node.textContent||''))return before;
   return before+node.nodeSize
  }
 }catch{}
 return Math.max(0,Math.min(view.state.doc.content.size,Number(sel.from)||view.state.doc.content.size))
}

function contentList(payload){
 const data=payload?.data&&typeof payload.data==='object'?payload.data:{};
 return Array.isArray(data.contents)?data.contents:Array.isArray(data.notes)?data.notes:[]
}
function articleFromRaw(raw,creator={}){
 const note=raw?.note&&typeof raw.note==='object'?raw.note:raw;
 if(!note||typeof note!=='object')return null;
 const key=String(note.key||'').trim();
 if(!/^n[a-f0-9]{12}$/i.test(key))return null;
 const user=note.user||note.author||{};
 const urlname=String(creator.urlname||user.urlname||'').trim();
 const url=norm(note.noteUrl||note.url||(urlname?'https://note.com/'+urlname+'/n/'+key:''));
 if(!url)return null;
 return{
  likerKey:String(creator.likerKey||user.key||user.id||urlname||key),
  urlname,
  creator:String(creator.creator||user.nickname||user.name||urlname||'noteクリエイター').trim(),
  actorUrl:String(creator.actorUrl||(urlname?'https://note.com/'+urlname:'')),
  actorImageUrl:mediaUrl(creator.actorImageUrl)||avatarUrl(user),
  url,
  title:String(note.name||note.title||'無題の記事').trim(),
  key,
  publishAt:String(note.publishAt||note.publish_at||note.published_at||note.created_at||'').trim()||null,
  thumbUrl:thumbnailUrl(note)
 }
}
async function creatorContents(id,disabledPinned=true){
 return xhrJSON('https://note.com/api/v2/creators/'+encodeURIComponent(id)+'/contents?kind=note&page=1&disabled_pinned='+(disabledPinned?'true':'false')+'&with_notes=false')
}
function historyBindChoice(row,choice,resolved,pinState='not-requested'){
 if(!row||!historyRowIdentityValid(row)||!Number.isFinite(Date.parse(row.publishAt||'')))throw historySelectionError(row,'選択記事のID・公開日時を確認できません');
 if(choice==='oldest'&&!historyOldestProofMatches(row))throw historySelectionError(row,'最古の記事の取得証拠が不足しています');
 const id=historyIdentity(row);
 return{...row,historyArticleChoice:choice,historySelectionProof:{version:1,choice,resolved,pinState,account:id.account,key:id.key,url:row.url,publishAt:row.publishAt,checkedAt:new Date().toISOString()}};
}
function historyRawSelection(raw,creator){
 const note=raw?.note||raw,row=articleFromRaw(raw,creator),id=String(creator.urlname||'').toLowerCase();
 const user=note?.user||note?.author||{},author=String(user.urlname||user.urlName||note?.urlname||'').toLowerCase(),rawUrl=note?.noteUrl||note?.note_url||note?.url,url=summaryIdentity(rawUrl);
 const publication=String(note?.publishAt||note?.publish_at||note?.published_at||'').trim(),time=Date.parse(publication);
 if(!row||!historyRowIdentityValid(row)||String(row.urlname).toLowerCase()!==id||(!author&&!url.account)||(author&&author!==id)||(rawUrl&&(url.account!==id||url.key!==String(row.key).toLowerCase()))||!Number.isFinite(time)||time>Date.now()+5000||note.is_draft===true||note.isDraft===true||note.is_published===false||note.isPublished===false||note.is_public===false||note.isPublic===false||['draft','scheduled','private'].includes(String(note.status||'').toLowerCase()))throw historySelectionError(row,'公開記事一覧の選択情報が不正です');
 return{...row,publishAt:publication};
}
function historyContentsList(payload){
 const data=payload?.data;
 if(!data||!Array.isArray(data.contents)&&!Array.isArray(data.notes))throw historySelectionError(null,'公開記事一覧の形式が未確認です');
 const list=contentList(payload),total=data.totalCount??data.total_count,last=data.isLastPage??data.is_last_page;
 if(!list.length&&(last!==true||total!=null&&Number(total)!==0))throw historySelectionError(null,'公開記事一覧の空応答を確認できません');
 return list;
}
async function historyCreatorArticle(creator,choice){
 if(!historyChoiceValid(choice))throw historySelectionError(creator,'記事の選択条件が不明です');
 if(choice==='oldest'){
  const row=await page.__MUMEI_PROFILE_CARD_GALLERY__.chooseOldestArticle(creator,{
   requestJSON:xhrJSON,articleFromRaw,stopRequested:()=>stopRequested,
   onProgress:({page:pageNumber})=>setStatus((creator.creator||creator.urlname)+'さん｜最古の記事を確認中 '+pageNumber+'ページ')
  });
  return{row:historyBindChoice(row,choice,'oldest'),contents:null};
 }
 if(choice==='fixed'||choice==='pinned'){
  const contents=await creatorContents(creator.urlname,false),list=historyContentsList(contents);
  const pinFlags=raw=>[raw,raw?.note].flatMap(note=>[note?.isPinned,note?.is_pinned]).filter(value=>typeof value==='boolean');
  if(list.some(raw=>pinFlags(raw).includes(true)&&pinFlags(raw).includes(false)))throw historySelectionError(creator,'固定記事の情報が矛盾しています');
  const pinned=list.filter(raw=>pinFlags(raw).includes(true));
  if(pinned.length>1)throw historySelectionError(creator,'複数の固定記事が返されたため特定できません');
  if(pinned.length)return{row:historyBindChoice(historyRawSelection(pinned[0],creator),choice,'pinned','pinned'),contents};
  if(list.some(raw=>!pinFlags(raw).includes(false)))throw historySelectionError(creator,'固定記事の有無が未確認です');
  if(choice==='pinned')throw Object.assign(new Error('固定記事なし'),{code:'NO_PINNED_ARTICLE'});
 }
 // Fixed→latest is the only permitted fallback, and only during selection.
 const contents=await creatorContents(creator.urlname,true),list=historyContentsList(contents);
 if(!list.length)throw Object.assign(new Error('公開記事なし'),{code:'NO_PUBLIC_ARTICLE'});
 const rows=list.map(raw=>historyRawSelection(raw,creator));
 if(new Set(rows.map(row=>row.key)).size!==rows.length||rows.some((row,index)=>index>0&&Date.parse(rows[index-1].publishAt)<Date.parse(row.publishAt)))throw historySelectionError(creator,'公開記事の最新順を確認できません');
 return{row:historyBindChoice(rows[0],choice,'latest',choice==='fixed'?'no-pinned-returned':'not-requested'),contents};
}
async function articleMetaImage(url){
 try{
  const html=await xhr(url,'text',45000);
  const doc=new DOMParser().parseFromString(String(html||''),'text/html');
  return mediaUrl(doc.querySelector('meta[property="og:image"]')?.content||doc.querySelector('meta[name="twitter:image"]')?.content||'')
 }catch{return''}
}
function profileText(profile){
 const value=profile.profile??profile.description??profile.bio??profile.introduction??profile.self_introduction??profile.note_intro??'';
 const doc=new DOMParser().parseFromString(String(value).replace(/<br\s*\/?\s*>/gi,'\n'),'text/html');
 return String(doc.body.textContent||'').replace(/\r\n?/g,'\n').replace(/[ \t]+/g,' ').trim()
}
function avatarUrl(user){
 return mediaUrl(user?.profileImageUrl||user?.userProfileImagePath||user?.user_profile_image_url||user?.profile_image_url||user?.user_profile_image_path||user?.profile_image_path||user?.profileImagePath||user?.icon_url||user?.image_url||'')
}
function thumbnailUrl(note){
 return mediaUrl(note?.eyecatch||note?.eyecatch_url||note?.spEyecatch||note?.thumbnailExternalUrl||note?.image_url||note?.imageUrl||note?.thumbnail_url||note?.thumbnailUrl||note?.eyecatch_image||note?.eyecatchImage||note?.image||note?.thumbnail||'')
}
async function preparePerson(person,requestedChoice='latest'){
 assertCreatorAllowed(person);
 const id=canonicalUrlname(person);
 if(!id)throw new Error('クリエイターIDを確認できません');
 try{
  const baseCreator={
   likerKey:creatorKey(person)||id,urlname:id,creator:String(person.creator||id),
   actorUrl:String(person.actorUrl||('https://note.com/'+id)),actorImageUrl:mediaUrl(person.actorImageUrl||'')
  };
  const choice=requestedChoice;if(!historyChoiceValid(choice))throw historySelectionError(baseCreator,'記事選択条件が不明です');
  const [selection,profilePayload]=await Promise.all([
   historyCreatorArticle(baseCreator,choice),
   xhrJSON('https://note.com/api/v2/creators/'+encodeURIComponent(id))
  ]);
  const profile=profilePayload?.data?.creator||profilePayload?.data?.user||profilePayload?.data||profilePayload||{};
  const selectedArticle=selection.row;
  if(!selectedArticle)throw new Error('公開記事を確認できません');
  historyAssertSelection(selectedArticle,null,'refresh');
  const notePayload=await xhrJSON('https://note.com/api/v3/notes/'+encodeURIComponent(selectedArticle.key)).catch(error=>{if(stopRequested)throw error;return{}});
  if(stopRequested)throw new Error('停止しました');
  const detail=notePayload?.data||notePayload||{};
  if(summaryMismatch(selectedArticle,detail))throw historySelectionError(selectedArticle,'記事詳細の投稿者・記事IDが一致しません');
  const note=historyDetailMatches(selectedArticle,detail)?detail:{};
  const user=note.user||note.author||{};

  const biography=profileText(profile);
  // A missing profile is an ordinary skipped candidate, never a blocking error.
  if(contentOptions?.content==='profile'&&!biography){const missing=new Error('プロフィール未設定');missing.code='PROFILE_UNAVAILABLE';throw missing;}
  const avatar=avatarUrl(profile)||avatarUrl(user)||baseCreator.actorImageUrl||selectedArticle.actorImageUrl;
  const thumb=thumbnailUrl(note)||selectedArticle.thumbUrl||await articleMetaImage(selectedArticle.url);
  if(!thumb)throw new Error('記事サムネイルが未設定：'+id);

  const result={
   ...selectedArticle,presentation:composePresentation(selectedArticle,note,profile),
   historyDetailStatus:historyDetailMatches(selectedArticle,detail)?'confirmed':'unverified',
   creator:String(profile.nickname||profile.name||user.nickname||user.name||person.creator||id).trim(),
   actorImageUrl:avatar,
   avatarMissing:!avatar,
   thumbUrl:thumb,
   title:String(note.name||note.title||selectedArticle.title||'無題の記事').trim(),
   profileText:biography,
   profileLayout:'compact-v272',
   likesHistory:true,
   likedAt:String(person.likedAt||''),likedArticleKey:String(person.likedArticleKey||'')
  };
  if(['summary','opening'].includes(contentOptions?.content)&&(!historyPresentationMatches(result,result.presentation)||result.presentation?.content!==contentOptions.content))result.presentation={...result.presentation,size:contentOptions.size,content:contentOptions.content,status:'unavailable',text:''};
  return qualityCall('acquired',[result,{target:id,note,profile,selected:selectedArticle}],result)
 }catch(error){const failure=new Error(id+'さんの確認失敗：'+(error?.message||String(error)));if(error?.code)failure.code=error.code;throw failure}
}
function canonicalUrlname(person){
 const raw=String(person?.urlname||'').trim();
 if(raw)return raw.toLowerCase();
 try{const url=new URL(String(person?.actorUrl||''));if(url.hostname==='note.com'||url.hostname==='www.note.com')return decodeURIComponent(url.pathname.split('/')[1]||'').trim().toLowerCase()}catch{}
 return''
}
function creatorKey(person){return String(person?.likerKey??person?.liker_key??'').trim()}
function excludedCreator(row){
 const ids=[String(row?.urlname||'').trim().toLowerCase()];
 for(const value of [row?.urlname,row?.actorUrl,row?.url])try{const url=new URL(String(value||''));if(url.protocol==='https:'&&(url.hostname==='note.com'||url.hostname==='www.note.com'))ids.push(decodeURIComponent(url.pathname.split('/')[1]||'').trim().toLowerCase())}catch{}
 return ids.includes('cinephileangel');
}
function excludePendingCreatorRows(rows,run={}){
 const retained=new Set([...(run.items||[]),...(run.cardKeys||[])].map(record=>norm(record.url)));
 const selected=rows.filter(row=>!excludedCreator(row)||retained.has(norm(row.url)));
 return selected.length===rows.length?rows:selected.map((row,index)=>({...row,index:index+1}));
}
function assertCreatorAllowed(row){if(excludedCreator(row))throw Object.assign(new Error('指定されたクリエイターは新規作成の対象外です'),{code:'CREATOR_EXCLUDED'})}
function uniquePeople(people){
 const parents=new Map();
 const root=id=>{if(!parents.has(id))parents.set(id,id);let at=id;while(parents.get(at)!==at)at=parents.get(at);while(parents.get(id)!==id){const next=parents.get(id);parents.set(id,at);id=next}return at};
 const join=(a,b)=>{const first=root(a),second=root(b);if(first!==second)parents.set(second,first)};
 const candidates=(Array.isArray(people)?people:[]).map(person=>({person,name:canonicalUrlname(person),key:creatorKey(person)}));
 for(const {name,key} of candidates){if(!name)continue;root('name:'+name);if(key)join('name:'+name,'key:'+key)}
 const excluded=root('name:fuku444'),seen=new Set();
 return candidates.filter(({name})=>{if(!name)return false;const identity=root('name:'+name);if(identity===excluded||seen.has(identity))return false;seen.add(identity);return true}).map(({person,name})=>({...person,urlname:name}))
}
function sameCreator(first,second){
 const firstKey=creatorKey(first),secondKey=creatorKey(second);
 return !!(firstKey&&secondKey&&firstKey===secondKey)||!!(canonicalUrlname(first)&&canonicalUrlname(first)===canonicalUrlname(second))
}
function validateFixedRows(rows,expectedCount=null){
 if(!Array.isArray(rows)||rows.length<1||rows.length>HISTORY_CANDIDATE_CAP+1||expectedCount!=null&&rows.length!==expectedCount+1)throw new Error('保存済みの指定件数＋実績1件の一覧を確認できません');
 const count=rows.length-1,creators=rows.slice(0,count),final=rows[count];
 if(uniquePeople(creators).length!==count||creators.some((row,index)=>row.finalMarker||Number(row.index)!==index+1))throw new Error('保存済み一覧にクリエイターの重複・不足・順序の不一致があります。「最初に戻る」で一覧を作り直してください');
 if(!final?.finalMarker)throw new Error('最後の実績の算数を含む'+(rows.length+1)+'件の一覧を確認できません。「最初に戻る」で一覧を作り直してください');
 if(Number(final.index)!==rows.length||canonicalUrlname(final)!=='fuku444'||norm(final.url)!==norm(FINAL_URL))throw new Error('最後の実績の算数を確認できません。「最初に戻る」で一覧を作り直してください');
 if(creators.some(row=>sameCreator(row,final)))throw new Error('実績の算数が'+count+'人の一覧にも含まれています。「最初に戻る」で一覧を作り直してください');
 return rows
}
function completedImagePrefix(rows,images,run=readRun()){
 if(images.length>rows.length)throw new Error('保存済み画像が一覧の件数を超えています。本文を確認してください');
 for(let index=0;index<images.length;index++){
  if(!rows[index]?.url||norm(images[index]?.node?.attrs?.link)!==norm(rows[index].url))throw new Error('画像の不足・順序の変更を検出しました。'+(index+1)+'人目の前後を本文で確認してください');
 }
 if(!run?.gallery126&&run?.items?.length){
  const recorded=completedContinuousCount(rows,run.items);
  if(recorded!==images.length)throw new Error('本文の画像 '+images.length+'件と貼付記録 '+recorded+'件を照合できません。現在の本文は保持しました');
 }
 return images.length;
}
async function buildRows(target=300,selection=null){
 const bridge=await historyBridge(selection);
 const people=uniquePeople(Array.isArray(bridge?.people)?bridge.people:[]);
 if(!people.length)throw new Error('スキ履歴の取得データがありません。「① 最初から」で取得してください');
 const targetKey=target===Infinity?'all':target,choice=historyArticleChoice(selection?.choice);
 const legacySignature=String(bridge?.at||0)+'|'+targetKey+'|eligible-v251',signature=legacySignature+'|'+choice;
 const previousSignature=String(bridge?.at||0)+'|'+targetKey+'|exact-v250';
 let saved;
 saved=readPrep()
 const savedChoice=historySavedChoice(saved);
 if(saved?.rows?.length&&(!savedChoice||savedChoice!==choice))throw historySelectionError(null,'確認済み一覧の選択条件が異なるか未確認です。保存データを保持します');
 const compatible=saved?.signature===signature||choice==='latest'&&(saved?.signature===legacySignature||saved?.signature===previousSignature);
 if(compatible){
  if(Object.prototype.hasOwnProperty.call(saved,'presentationOptions'))contentOptions=saved.presentationOptions===null?null:contentApi?.options?.(saved.presentationOptions)||saved.presentationOptions;
  else if(Array.isArray(saved.rows)&&saved.rows.length)contentOptions=saved.rows.find(row=>row.presentation)?.presentation||null;
  if(Array.isArray(saved.rows)&&saved.rows.some(row=>Boolean(row.presentation)!==Boolean(contentOptions)||row.presentation&&(row.presentation.size!==contentOptions.size||row.presentation.content!==contentOptions.content)))throw new Error('保存済みの紹介形式が混在しています。本文と取得済み情報は保持しています');
 }
 let rows=Array.isArray(saved?.rows)&&compatible?saved.rows:[];
 let skipped=Array.isArray(saved?.skipped)&&compatible&&saved.signature!==previousSignature?saved.skipped:[];
 let index=compatible?Number(saved.index||0):0;
 const removed=rows.filter(excludedCreator);
 if(removed.length){rows=rows.filter(row=>!excludedCreator(row));for(const row of removed)if(!skipped.some(person=>sameCreator(person,row)))skipped.push({urlname:canonicalUrlname(row),likerKey:creatorKey(row),reason:'指定クリエイターを除外'});}
 let accepted=0;
 const validCheckpoint=Number.isInteger(index)&&index===rows.length+skipped.length&&index<=people.length&&rows.length<=target&&uniquePeople([...rows,...skipped]).length===index&&skipped.every(person=>String(person.reason||'').trim())&&people.slice(0,index).every(person=>skipped.some(entry=>sameCreator(entry,person))||sameCreator(rows[accepted++],person))&&accepted===rows.length;
 if(!validCheckpoint)throw new Error('確認途中の保存データに重複・順序の不一致があります。スキ履歴を取得し直してください');
 const checkpoint=async()=>{
  writePrep({signature,index,rows,skipped,choice,historyFilter:bridge.historyFilter||null,...(selection?.articleLikesDirect?{articleLikes:bridge}:{}),presentationOptions:contentOptions?{size:contentOptions.size,content:contentOptions.content}:null,updatedAt:Date.now()});
  await flushPrepBackup();
 };
 if(!compatible||saved.signature!==signature||removed.length)await checkpoint();

 while(index<people.length&&rows.length<target){
  if(stopRequested)throw new Error('停止しました');
  const batch=people.slice(index,index+Math.min(6,target-rows.length));
  setStatus('スキ履歴｜確認 '+rows.length+'/'+(target===Infinity?'取得分全数':target)+'｜候補 '+(index+batch.length)+'/'+people.length+'｜除外 '+skipped.length);
  const results=await Promise.allSettled(batch.map(person=>preparePerson(person,choice)));
  const stopped=results.find(result=>result.status==='rejected'&&/停止しました|手動停止/.test(String(result.reason?.message||result.reason)));
  if(stopRequested||stopped)throw stopped?.reason||new Error('停止しました');
  const prepared=[],rejected=[];
  for(let position=0;position<results.length;position++){
   const result=results[position],person=batch[position];
   if(result.status==='fulfilled'&&result.value&&sameCreator(result.value,person)){prepared.push(result.value);continue}
   const error=result.status==='rejected'?result.reason:new Error('公開記事・クリエイター情報を確認できません');
   rejected.push({urlname:canonicalUrlname(person),likerKey:creatorKey(person),code:error?.code||'',reason:error?.code==='NO_PUBLIC_ARTICLE'?'公開記事なし':String(error?.message||error)})
  }
  if(uniquePeople([...rows,...prepared,...skipped,...rejected]).length!==rows.length+prepared.length+skipped.length+rejected.length)throw new Error('クリエイターの重複を検出しました。スキ履歴を取得し直してください');
  rows.push(...prepared);skipped.push(...rejected);index+=batch.length;
  await checkpoint();
 }
 if(target!==Infinity&&rows.length<target)setStatus('取得できた'+rows.length+'人で続行｜プロフィールなし・取得不可 '+skipped.length+'人をスキップ');
 if(!rows.length)throw new Error('貼り付け可能なクリエイターがありません。プロフィールなし・公開記事なし等を除外しました');
 return rows.slice(0,target).map((row,index)=>({...row,index:index+1}))
}
function replacementDesignChoices(rows,position){
 const used=new Set(rows.filter((row,index)=>index!==position&&Number.isSafeInteger(row.designIndex)&&row.designIndex>=0).map(row=>row.designIndex));
 const available=[];
 for(let designIndex=0;available.length<HISTORY_DESIGN_COUNT;designIndex++)if(!used.has(designIndex))available.push(designIndex);
 return available;
}
async function replaceUnavailableCreator(rows,index,error,mode='number'){
 validateFixedRows(rows);
 const count=rows.length-1,target=mode==='all'?Infinity:count;
 if(stopRequested||/停止しました|手動停止/.test(String(error?.message||error)))throw error||new Error('停止しました');
 if(!Number.isInteger(index)||index<0||index>=count)throw new Error('最後の実績の算数は除外できません。画像の取得を再試行してください');
 const failed=rows[index],selection=readRun(),bridge=await historyBridge(selection),people=uniquePeople(Array.isArray(bridge?.people)?bridge.people:[]);
 if(!people.length)throw new Error('追加候補の保存データがありません。現在の貼り付けは保持しました');
 const targetKey=target===Infinity?'all':target,choice=historyArticleChoice(selection?.choice);
 const legacySignature=String(bridge?.at||0)+'|'+targetKey+'|eligible-v251',signature=legacySignature+'|'+choice,previousSignature=String(bridge?.at||0)+'|'+targetKey+'|exact-v250';
 let checkpoint;
 checkpoint=readPrep()
 let selected,skipped,scanned;
 if(checkpoint?.signature===signature||choice==='latest'&&(checkpoint?.signature===legacySignature||checkpoint?.signature===previousSignature)){
  selected=Array.isArray(checkpoint.rows)?checkpoint.rows:[];
  skipped=checkpoint.signature!==previousSignature&&Array.isArray(checkpoint.skipped)?checkpoint.skipped:[];
  scanned=Number(checkpoint.index||0);
  let accepted=0;
  const valid=Number.isInteger(scanned)&&scanned===selected.length+skipped.length&&scanned<=people.length&&selected.length<=target&&uniquePeople([...selected,...skipped]).length===scanned&&skipped.every(person=>String(person.reason||'').trim())&&people.slice(0,scanned).every(person=>skipped.some(entry=>sameCreator(entry,person))||sameCreator(selected[accepted++],person))&&accepted===selected.length;
  if(!valid)throw new Error('追加候補の保存順序を確認できません。現在の貼り付けは保持しました');
  if(!selected.some(person=>sameCreator(person,failed))&&!skipped.some(person=>sameCreator(person,failed)))throw new Error('取得できなかったクリエイターと保存済み一覧が一致しません。現在の貼り付けは保持しました');
 }else{
  const creators=rows.slice(0,count),positions=[];
  let cursor=0;
  for(const creator of creators){
   let found=-1;
   for(let candidate=cursor;candidate<people.length;candidate++){if(sameCreator(creator,people[candidate])){found=candidate;break}}
   if(found<0)throw new Error('現在の一覧に対応する追加候補を確認できません。現在の貼り付けは保持しました');
   positions.push(found);cursor=found+1;
  }
  scanned=cursor;selected=creators;
  const included=new Set(positions);
  skipped=people.slice(0,scanned).filter((person,position)=>!included.has(position)).map(person=>({urlname:canonicalUrlname(person),likerKey:creatorKey(person),reason:'前回の一覧で除外'}));
 }
 selected=selected.filter(person=>!sameCreator(person,failed));
 if(!skipped.some(person=>sameCreator(person,failed)))skipped.push({urlname:canonicalUrlname(failed),likerKey:creatorKey(failed),reason:String(error?.message||error||'画像取得不可')});
 writePrep({...checkpoint,signature,index:scanned,rows:selected,skipped,choice,...(selection?.articleLikesDirect?{articleLikes:bridge}:{}),updatedAt:Date.now()});await flushPrepBackup();
 const filled=await buildRows(target,selection);
 if(rows.slice(0,index).some((row,position)=>!sameCreator(row,filled[position])))throw new Error('貼り付け済みの順序を維持できません。現在の貼り付けは保持しました');
 const refreshed=filled.map((person,position)=>{if(position<index)return rows[position];const previous=rows.slice(0,count).find(row=>sameCreator(row,person));return previous?{...person,...previous,index:position+1}:{...person,index:position+1}});
 refreshed.push({...rows[count],index:filled.length+1});
 for(let position=index;position<refreshed.length;position++){
  const row=refreshed[position],before=refreshed[position-1]?.designIndex;
  if(Number.isSafeInteger(row.designIndex)&&row.designIndex>=0&&!refreshed.some((other,index)=>index!==position&&other.designIndex===row.designIndex))continue;
  const choices=replacementDesignChoices(refreshed,position);
  refreshed[position]={...row,designIndex:choices[Math.floor(Math.random()*choices.length)]};
 }
 validateFixedRows(refreshed);
 const latest=readPrep();if(latest?.signature===signature){writePrep({...latest,rows:refreshed.slice(0,-1),updatedAt:Date.now()});await flushPrepBackup();}
 return refreshed
}
async function recoverCompatibleRun(view,existing){
 if(!existing||existing.articleKey!==editorArticleKey())throw new Error('現在の記事に対応する保存データを確認できません。本文は保持しています');
 let originalPlan=null;
 try{if(Array.isArray(existing.rows))originalPlan=validateFixedRows(existing.rows)}catch{}
 const options=historyOptions({...existing,likesHistory:true}),target=options.target;
 const currentFragment=/^2\.[567]\.\d+(?:$|\b)/.test(String(existing.version||''));
 const knownHistory=existing.likesHistory===true&&originalPlan;
 if(!currentFragment&&!knownHistory)throw new Error('この保存データをスキ'+options.count+'人の履歴貼り付けとして確認できません。本文は保持しています');
 const records=Array.isArray(existing.items)?existing.items:[],all=imageNodes(view),matched=new Map();
 for(const record of records){
  const byId=record.id?all.find(hit=>String(hit.node.attrs?.id||'')===String(record.id)):null;
  if(byId&&norm(byId.node.attrs?.link)!==norm(record.url))throw new Error('保存済み画像のリンクが変更されています。本文は保持しています');
  const bySrc=!byId&&record.src?all.filter(hit=>String(hit.node.attrs?.src||'')===String(record.src)&&norm(hit.node.attrs?.link)===norm(record.url)):[];
  if(bySrc.length>1)throw new Error('保存済み画像を一つに特定できません。本文は保持しています');
  const hit=byId||bySrc[0];
  if(hit)matched.set(hit.pos,{...hit,record})
 }
 const owned=[...matched.values()].sort((first,second)=>first.pos-second.pos);
 if(!owned.length&&(!originalPlan||records.length))throw new Error('現在の本文に対応する貼り付け済み画像を確認できません。本文は保持しています');
 const verify=plan=>{
  const verified=plan.map(row=>({...row}));
  if(owned.length>verified.length)throw new Error('貼り付け済み画像が一覧を超えています');
  for(let position=0;position<owned.length;position++){
   const {node,record}=owned[position],row=verified[position];
   if(norm(node.attrs?.link)!==norm(row.url)){
    throw historySelectionError(row,'貼り付け済み画像と選択記事が異なります。URLを自動で書き換えません');
   }
   if(record.creator&&String(node.textContent||'').trim()===record.creator+'さん')verified[position].creator=String(record.creator);
   const previous=(Array.isArray(existing.rows)?existing.rows:[]).find(person=>sameCreator(person,verified[position])&&norm(person.url)===norm(verified[position].url));
   if(previous&&Number.isInteger(previous.designIndex))verified[position].designIndex=previous.designIndex;
  }
  completedImagePrefix(verified,owned);return validateFixedRows(verified)
 };
 let rows;
 if(originalPlan)rows=verify(originalPlan);
 if(!rows&&(records.length||existing.rows?.length))throw historySelectionError(null,'既存データに対応する選択記事一覧が未確認です。記事を再選択しません');
 if(!rows){
  let checkpoint;
  checkpoint=readPrep()
  const checkpointOptions=checkpointHistoryOptions(checkpoint);
  if(Array.isArray(checkpoint?.rows)&&checkpoint.rows.length&&(target===Infinity||checkpoint.rows.length===target)&&checkpointOptions.target===target){
   const final=originalPlan?.at(-1)||await enrichFinal(checkpoint.rows.length+1);
   try{rows=verify(validateFixedRows([...checkpoint.rows.map((row,position)=>({...row,index:position+1})),{...final,index:checkpoint.rows.length+1}]))}catch{}
  }
 }
 if(!rows){const creators=await buildRows(target,options);rows=verify(validateFixedRows([...creators,await enrichFinal(creators.length+1)]))}
 for(let position=0;position<rows.length;position++){
  const row=rows[position],before=rows[position-1]?.designIndex;
  if(position<owned.length&&(Array.isArray(existing.rows)?existing.rows:[]).some(person=>sameCreator(person,row)&&norm(person.url)===norm(row.url)&&person.designIndex===row.designIndex)&&Number.isSafeInteger(row.designIndex)&&row.designIndex>=0)continue;
  if(Number.isSafeInteger(row.designIndex)&&row.designIndex>=0&&!rows.some((other,index)=>index!==position&&other.designIndex===row.designIndex))continue;
  const choices=replacementDesignChoices(rows,position);
  rows[position]={...row,designIndex:choices[Math.floor(Math.random()*choices.length)]}
 }
 const blocks=[];
 if(typeof view.state.doc.forEach==='function')view.state.doc.forEach((node,pos)=>blocks.push({node,pos}));
 else view.state.doc.descendants((node,pos)=>{blocks.push({node,pos});return false});
 const headings=new Set(existing.sectionHeadings||[]),activities=new Set(existing.activityTexts||[]),dividers=new Set(existing.dividerUrls||[]);
 let anchor=owned[0]?.pos??(Number(existing.imageAnchorPos)||0);
 const recoverProfile=(block,row)=>{
  if(block?.node?.type?.name==='paragraph'&&row.profileLayout==='compact-v272'&&String(block.node.textContent||'')===activityText(row)){activities.add(String(block.node.textContent));return true}
  const prefix='プロフィール｜'+row.creator+'さん：';
  if(block?.node?.type?.name!=='paragraph'||!String(block.node.textContent||'').startsWith(prefix))return false;
  const text=String(block.node.textContent),profile=text.slice(prefix.length);
  activities.add(text);row.profileText=profile==='プロフィール未設定'?'':profile;return true
 };
 for(let position=0;position<owned.length;position++){
  const image=owned[position],blockIndex=blocks.findIndex(block=>block.pos===image.pos),row=rows[position];
  if(blockIndex<0)throw new Error('貼り付け済み画像の本文位置を確認できません。本文は保持しています');
  let before=blockIndex-1;
  if(!row.finalMarker&&recoverProfile(blocks[before],row)){if(position===0)anchor=blocks[before].pos;before--}
  const expected=row.finalMarker?'最後に｜実績の算数':position%10===0?headingText(Math.floor(position/10),rows.length-1):'';
  if(expected&&blocks[before]?.node?.type?.name==='heading'&&String(blocks[before].node.textContent||'')===expected){headings.add(expected);if(position===0)anchor=blocks[before].pos}
  if(isDivider(view,blocks[blockIndex+1]?.node))dividers.add(row.url);
 }
 if(owned.length&&owned.length<rows.length){
  const last=owned[owned.length-1],at=blocks.findIndex(block=>block.pos===last.pos),row=rows[owned.length];
  let after=at+1;if(isDivider(view,blocks[after]?.node))after++;
  const expected=row.finalMarker?'最後に｜実績の算数':owned.length%10===0?headingText(Math.floor(owned.length/10),rows.length-1):'';
  if(expected&&blocks[after]?.node?.type?.name==='heading'&&String(blocks[after].node.textContent||'')===expected){headings.add(expected);after++}
  if(!row.finalMarker)recoverProfile(blocks[after],row)
 }
 return{...existing,version:VERSION,articleKey:editorArticleKey(),likesHistoryFix230:true,likesHistory:true,rows,items:records,count:rows.length-1,choice:options.choice,mode:options.mode,stage:owned.length===rows.length?(['images_ready','cards_building','complete'].includes(existing.stage)?existing.stage:'images_ready'):'images_building',imageAnchorPos:Number.isFinite(Number(existing.imageAnchorPos))&&Number(existing.imageAnchorPos)>=0&&Number(existing.imageAnchorPos)<=anchor?Number(existing.imageAnchorPos):anchor,sectionHeadings:[...headings],activityTexts:[...activities],dividerUrls:[...dividers],cardKeys:Array.isArray(existing.cardKeys)?existing.cardKeys:[],cardBaselineKeys:Array.isArray(existing.cardBaselineKeys)?existing.cardBaselineKeys:embedNodes(view).map(cardKey).filter(Boolean),sources:existing.sources||'スキ履歴（読み取りのみ）',recoveredAt:Date.now(),updatedAt:Date.now()}
}
async function ensureCardsRunReady(view,anchors=null){
 await Promise.all([hydrateRunBackup(),hydratePrepBackup()]);
 let run=readRun();
 if(!run)return null;
 if(run.magazineCardsOnly){
  if(run.articleKey!==editorArticleKey())throw new Error('別の記事の保存記録です');
  if(run.awaitingInsertion||run.clearSavePending)throw new Error('本文の位置を選び「再開」でURLカードを準備してください');
  return run;
 }
 if(run.articleKey===editorArticleKey()&&!run.gallery126&&Array.isArray(run.rows)){
  const selected=excludePendingCreatorRows(run.rows,run);
  if(selected!==run.rows){run={...run,rows:selected,count:selected.length-1,updatedAt:Date.now()};writeRun(run);await flushRunBackup();}
 }
 if(run.gallery126){
  if(run.articleKey!==editorArticleKey())throw new Error('別の記事の保存記録です');
  if(galleryNeedsParticipantUpgrade(run))throw new Error('記事なしの参加者1人を追加します。画像の「再開」で126人を完成させてください');
  const rows=validateGalleryRows(run.rows);
  if(!rows.at(-1)?.finalMarker)throw new Error('最後の実績の算数が未追加です。「続きから」で末尾の画像を完成させてください');
  assertGalleryTracking(view,run);repairGalleryProfileParagraphs(view,run,rows,anchors);await flushRunBackup();run=readRun();
  const images=ownedImagesForRun(view,run);
  const count=completedImagePrefix(rows,images);
  if(count!==rows.length)throw new Error('ハロウィン画像の照合 '+count+'/'+rows.length+'件。先に画像の続きを完成させてください');
  if(reconcileGalleryHeadings(view,run,rows)){await flushRunBackup();run=readRun()}
  assertGalleryPaste(view,rows);
  if(!['images_ready','cards_building','complete'].includes(run.stage)){
   writeRun({...run,stage:'images_ready',updatedAt:Date.now()});await flushRunBackup();
  }
  return readRun();
 }
 const imagesReady=Array.isArray(run.rows)&&run.rows.length&&['images_ready','cards_building','complete'].includes(run.stage);
 if(imagesReady&&!run.likesHistoryFix230)return run;
 const checkpoint=readPrep();
 const currentVersion=/^2\.[56]\.\d+(?:$|\b)/.test(String(run.version||''));
 const fragment=currentVersion&&!Array.isArray(run.rows)&&Array.isArray(checkpoint?.rows)&&checkpoint.rows.length>0;
 const savedPlan=currentVersion&&Array.isArray(run.rows)&&run.rows.at(-1)?.finalMarker;
 if(!run.likesHistoryFix230&&!run.likesHistory&&!fragment&&!savedPlan)return run;
 if(!run.likesHistoryFix230){run=await recoverCompatibleRun(view,run);}
 let rows;try{rows=validateFixedRows(run.rows)}catch{run=await recoverCompatibleRun(view,run);rows=validateFixedRows(run.rows)}
 const images=ownedImagesForRun(view,run);
 const count=completedImagePrefix(rows,images,run);
 if(count!==rows.length)throw new Error('本文の画像を照合しました：'+count+'/'+rows.length+'件。完成分は保持しています');
 if(imagesReady&&rows===run.rows)return run;
 run={...run,rows,stage:'images_ready',imagesCompletedAt:run.imagesCompletedAt||Date.now(),updatedAt:Date.now()};
 writeRun(run);await flushRunBackup();return readRun()
}
async function enrichFinal(index=301){
 const person={urlname:'fuku444',creator:'実績の算数',actorUrl:'https://note.com/fuku444',actorImageUrl:'',likerKey:'final-performance-math'};
 const row={...person,url:FINAL_URL,key:FINAL_KEY,title:'実績の算数│3日半で0→1達成',thumbUrl:'',publishAt:null};
 try{
  const [notePayload,profilePayload]=await Promise.all([
   xhrJSON('https://note.com/api/v3/notes/'+FINAL_KEY).catch(()=>({})),
   xhrJSON('https://note.com/api/v2/creators/fuku444').catch(()=>({}))
  ]);
  const note=notePayload?.data||notePayload||{};
  const profile=profilePayload?.data?.creator||profilePayload?.data?.user||profilePayload?.data||profilePayload||{};
  const user=note.user||note.author||{};
  const avatar=avatarUrl(profile)||avatarUrl(user);
  const thumb=thumbnailUrl(note)||await articleMetaImage(FINAL_URL);

  row.presentation=composePresentation(row,note,profile);
  const result={...row,creator:String(profile.nickname||profile.name||user.nickname||user.name||'実績の算数'),actorImageUrl:avatar,thumbUrl:thumb,finalMarker:true,index};
  return qualityCall('acquired',[result,{target:'fuku444',note,profile,selected:row}],result)
 }catch{return{...row,finalMarker:true,index}}
}

async function bitmapFromUrl(url){
 if(!url)return null;
 const response=await xhr(url,'blob',45000);
 // Normalize the extension's Blob into the page realm before decoding.
 const blob=new page.Blob([await response.arrayBuffer()],{type:response.type||'image/jpeg'});
 if(typeof page.createImageBitmap==='function'){
  try{return await page.createImageBitmap(blob)}catch{}
 }
 return new Promise((resolve,reject)=>{
  const image=new page.Image(),objectUrl=page.URL.createObjectURL(blob);
  const timer=setTimeout(()=>finish(new Error('画像のデコード待ちタイムアウト')),15000);
  function finish(error){clearTimeout(timer);page.URL.revokeObjectURL(objectUrl);error?reject(error):resolve(image)}
  image.onload=()=>finish();image.onerror=()=>finish(new Error('画像読込失敗'));
  image.src=objectUrl
 })
}
function rounded(ctx,x,y,w,h,r){
 const radius=Math.min(r,w/2,h/2);
 ctx.beginPath();ctx.moveTo(x+radius,y);
 ctx.arcTo(x+w,y,x+w,y+h,radius);ctx.arcTo(x+w,y+h,x,y+h,radius);
 ctx.arcTo(x,y+h,x,y,radius);ctx.arcTo(x,y,x+w,y,radius);ctx.closePath()
}
function circle(ctx,x,y,r){ctx.beginPath();ctx.arc(x,y,r,0,Math.PI*2);ctx.closePath()}
function fit(ctx,text,maxWidth){
 let value=String(text||'');
 if(ctx.measureText(value).width<=maxWidth)return value;
 while(value&&ctx.measureText(value+'…').width>maxWidth)value=[...value].slice(0,-1).join('');
 return value+'…'
}
function textLines(ctx,text,maxWidth,maxLines){
 const chars=[...String(text||'')],out=[];
 let line='';
 for(let i=0;i<chars.length;i++){
  const test=line+chars[i];
  if(line&&ctx.measureText(test).width>maxWidth){
   out.push(line);line=chars[i];
   if(out.length===maxLines-1){line=chars.slice(i).join('');break}
  }else line=test
 }
 if(line&&out.length<maxLines){
  while(line&&ctx.measureText(line+(line.length<String(text||'').length?'…':'')).width>maxWidth)line=[...line].slice(0,-1).join('');
  out.push(line+(out.length===maxLines-1&&line.length<String(text||'').length?'…':''))
 }
 return out.slice(0,maxLines)
}
function hash(value){
 let h=2166136261;
 for(const ch of String(value||'')){h^=ch.codePointAt(0)||0;h=Math.imul(h,16777619)}
 return h>>>0
}

// BEGIN CONTRAST AND DISTINCT PATTERNS
function thinDesignOrdinal(row){
 const position=Number(row?.index);
 if(Number.isSafeInteger(position)&&position>0)return position-1;
 const saved=Number(row?.designIndex);
 if(Number.isSafeInteger(saved)&&saved>=0)return saved;
 return 0;
}
function drawDistinctThinDecor(ctx,row,theme,baseCount){
 // Existing compositions and type sizes remain intact. Successive pools add
 // broad, different ornaments rather than cycling back to the same picture.
 const ordinal=thinDesignOrdinal(row),variant=Math.floor(ordinal/baseCount),height=ctx.canvas?.height||H;
 if(variant===0)return;
 const kind=(variant-1)%8,rank=Math.floor((variant-1)/8),gap=28+rank*3;
 ctx.save();ctx.strokeStyle=theme.accent;ctx.fillStyle=theme.accent;
 ctx.lineWidth=2.5;ctx.globalAlpha=.23;
 if(kind===0){
  for(let x=-height;x<W+height;x+=gap){ctx.beginPath();ctx.moveTo(x,0);ctx.lineTo(x+height,height);ctx.stroke()}
 }else if(kind===1){
  for(let y=14;y<height;y+=gap)for(let x=14;x<W;x+=gap){ctx.beginPath();ctx.arc(x,y,4+rank,0,Math.PI*2);ctx.fill()}
 }else if(kind===2){
  for(let x=-gap;x<W;x+=gap*2){ctx.beginPath();ctx.moveTo(x,height/2);ctx.bezierCurveTo(x+gap/2,4,x+gap*1.5,height-4,x+gap*2,height/2);ctx.stroke()}
 }else if(kind===3){
  for(let y=10;y<height;y+=gap)for(let x=10;x<W;x+=gap){ctx.beginPath();ctx.moveTo(x,y);ctx.lineTo(x+gap/2,y+gap/2);ctx.lineTo(x,y+gap);ctx.lineTo(x-gap/2,y+gap/2);ctx.closePath();ctx.stroke()}
 }else if(kind===4){
  for(let x=0;x<W;x+=gap*3)for(const radius of [gap*.5,gap,gap*1.5]){ctx.beginPath();ctx.arc(x,height/2,radius,0,Math.PI*2);ctx.stroke()}
 }else if(kind===5){
  for(let y=14;y<height;y+=gap)for(let x=14;x<W;x+=gap){ctx.beginPath();ctx.moveTo(x-7,y);ctx.lineTo(x+7,y);ctx.moveTo(x,y-7);ctx.lineTo(x,y+7);ctx.stroke()}
 }else if(kind===6){
  for(let x=-gap;x<W+gap;x+=gap){ctx.beginPath();ctx.moveTo(x,0);ctx.lineTo(x+gap/2,height);ctx.lineTo(x+gap,0);ctx.stroke()}
 }else{
  for(let y=0;y<height;y+=gap){ctx.beginPath();ctx.moveTo(0,y);for(let x=gap/2;x<W+gap;x+=gap/2)ctx.lineTo(x,y+(Math.round(x/(gap/2))%2?10:-10));ctx.stroke()}
 }
 // A wide ornamental rail encodes the non-repeating pool even when large
 // white/black assets cover most of the background. It uses no extra label.
 // Each base-4 digit is a visible joined shape across the full banner width.
 let code=variant;
 ctx.globalAlpha=.75;ctx.lineWidth=2;
 const cell=W/12;
 for(let i=0;i<12;i++){
  const digit=code%4;code=Math.floor(code/4);
  const x=i*cell+5,right=(i+1)*cell-5;
  ctx.beginPath();ctx.moveTo(x,height-6);
  if(digit===0){ctx.lineTo(x+(right-x)/3,height-10);ctx.lineTo(right,height-6)}
  else if(digit===1){ctx.lineTo(x+(right-x)/2,height-13);ctx.lineTo(right,height-6)}
  else if(digit===2){ctx.lineTo(x+(right-x)/3,height-13);ctx.lineTo(x+(right-x)*2/3,height-13);ctx.lineTo(right,height-6)}
  else{ctx.lineTo(x+(right-x)/4,height-12);ctx.lineTo(x+(right-x)/2,height-6);ctx.lineTo(x+(right-x)*3/4,height-12);ctx.lineTo(right,height-6)}
  ctx.stroke();
 }
 ctx.restore();
}
function drawThinContrastFrame(ctx,path){
 // Both colours are always drawn AFTER the bitmap. Neither a white nor a
 // black image can paint over its own boundary or merge with either UI theme.
 ctx.save();ctx.globalAlpha=1;ctx.setLineDash([]);
 ctx.strokeStyle='#18222f';ctx.lineWidth=4;path();ctx.stroke();
 ctx.strokeStyle='#ffffff';ctx.lineWidth=2;path();ctx.stroke();
 ctx.restore();
}
function drawFinalDistinctRail(ctx,row,layout,theme){
 const medium=ctx.canvas.height>H,left=medium?20:(layout.text?.[0]??100),width=medium?W-40:(layout.text?.[2]??455),bottom=ctx.canvas.height-6;
 // An odd multiplication is bijective modulo 2^24: within practical note
 // batch sizes every ordinal changes this whole geometric ornament. Draw it
 // last in the free strip below the name, never over an icon or article image.
 let code=(Math.imul(thinDesignOrdinal(row),0x9e3779b1)>>>0)&0xffffff;
 ctx.save();ctx.globalAlpha=.9;ctx.strokeStyle=theme.accent;ctx.lineWidth=2;ctx.setLineDash([]);
 const cell=width/12;
 for(let i=0;i<12;i++){
  const digit=code%4;code=Math.floor(code/4);const x=left+i*cell+2,right=left+(i+1)*cell-2;
  ctx.beginPath();ctx.moveTo(x,bottom);
  if(digit===0){ctx.lineTo(x+(right-x)/3,bottom-4);ctx.lineTo(right,bottom)}
  else if(digit===1){ctx.lineTo(x+(right-x)/2,bottom-7);ctx.lineTo(right,bottom)}
  else if(digit===2){ctx.lineTo(x+(right-x)/3,bottom-7);ctx.lineTo(x+(right-x)*2/3,bottom-7);ctx.lineTo(right,bottom)}
  else{ctx.lineTo(x+(right-x)/4,bottom-6);ctx.lineTo(x+(right-x)/2,bottom);ctx.lineTo(x+(right-x)*3/4,bottom-6);ctx.lineTo(right,bottom)}
  ctx.stroke();
 }
 ctx.restore();
}
function finishThinContrast(canvas,row,layout,theme={accent:'#267b91'}){
 const ctx=canvas.getContext('2d'),[ax,originalAy,originalAr]=layout.avatar,ay=layout.profileOnly?70:originalAy,ar=layout.profileOnly?Math.max(32,originalAr):originalAr;
 drawFinalDistinctRail(ctx,row,layout,theme);
 drawThinContrastFrame(ctx,()=>layout.shape==='square'?rounded(ctx,ax-ar,ay-ar,ar*2,ar*2,10):circle(ctx,ax,ay,ar));
 if(!layout.profileOnly){const [x,y,w,h]=layout.thumb;drawThinContrastFrame(ctx,()=>rounded(ctx,x,y,w,h,layout.radius||8))}
 drawThinContrastFrame(ctx,()=>rounded(ctx,2,2,canvas.width-4,canvas.height-4,11));
 return canvas;
}
function mediumTextParts(value){
 const text=String(value||'');
 return typeof Intl?.Segmenter==='function'?Array.from(new Intl.Segmenter('ja',{granularity:'grapheme'}).segment(text),part=>part.segment):Array.from(text);
}
function mediumTextLines(ctx,value,width,{honorific=false}={}){
 const out=[];
 for(const paragraph of String(value||'').replace(/\r\n?/g,'\n').split('\n')){
  let line='';const parts=mediumTextParts(paragraph);
  for(let index=0;index<parts.length;index++){
   let part=parts[index];
   if(honorific&&index===parts.length-2&&part==='さ'&&parts[index+1]==='ん'){part='さん';index++}
   const next=line+part;
   if(line&&ctx.measureText(next).width>width){
    // Prefer an existing word boundary for Latin text. Japanese still uses
    // measured grapheme wrapping, while the original manual lines stay intact.
    const wordContinues=/[A-Za-z0-9]$/.test(line)&&/^[A-Za-z0-9]/.test(part),space=line.lastIndexOf(' ');
    const noStart=/^[、。，．・：；？！ー…‥）〕］｝〉》」』】〙〗〟’”｠»ヽヾ々〻ゝゞぁぃぅぇぉっゃゅょゎゕゖァィゥェォッャュョヮヵヶ,.:;!?\)\]\}]/u.test(part),noEnd=/[（〔［｛〈《「『【〖〘〚‘“\(\[\{]$/u.test(line);
    if(line.endsWith(' ')){out.push(line.trimEnd());line=part}
    else if((wordContinues||noStart&&/[A-Za-z0-9]$/.test(line))&&space>0){out.push(line.slice(0,space));line=line.slice(space+1)+part}
    else if(noStart||noEnd){const previous=mediumTextParts(line),last=previous.pop();if(previous.length)out.push(previous.join(''));line=last+part}
    else{out.push(line);line=part}
   }else line=next;
  }
  out.push(line);
 }
 return out;
}
function drawThinArticleTitle(ctx,row,theme,layout){
 if(row.presentation?.content==='name')return;
 const [left,,width]=layout.text,height=ctx.canvas.height,maxHeight=Math.min(132,height-44);
 let fontSize=26,wrapped=[];
 for(;fontSize>=18;fontSize--){
  ctx.font='700 '+fontSize+'px system-ui,-apple-system,sans-serif';
  wrapped=mediumTextLines(ctx,row.title,width);
  if(wrapped.length*Math.ceil(fontSize*1.25)<=maxHeight)break;
 }
 fontSize=Math.max(18,fontSize);
 const step=Math.ceil(fontSize*1.25),maxLines=Math.max(1,Math.floor(maxHeight/step));
 const shown=wrapped.slice(0,maxLines);
 ctx.font='700 '+fontSize+'px system-ui,-apple-system,sans-serif';
 if(wrapped.length>maxLines){
  const characters=mediumTextParts(shown[maxLines-1]);
  while(characters.length&&ctx.measureText(characters.join('')+'…').width>width)characters.pop();
  shown[maxLines-1]=characters.join('')+'…';
 }
 const top=Math.floor((height-shown.length*step)/2);
 ctx.fillStyle=theme.bg;rounded(ctx,left-5,top-6,width+10,shown.length*step+12,6);ctx.fill();
 ctx.fillStyle=theme.ink;ctx.textBaseline='top';ctx.textAlign='start';
 shown.forEach((line,i)=>ctx.fillText(line,left,top+i*step,width));
 if(row.presentation)row.presentationRender={width:W,height,fontSize,content:row.presentation.content,nameTruncated:false};
}
function drawMediumThinCard(row,avatar,thumb,theme){
 const canvas=document.createElement('canvas');canvas.width=W;canvas.height=MEDIUM_THUMBNAIL_HEIGHT;
 const originalContext=canvas.getContext('2d'),ctx=typeof qualityCall==='function'?qualityCall('observeContext',[originalContext,row,canvas.width,canvas.height],originalContext):originalContext;
 ctx.fillStyle=theme.bg;ctx.fillRect(0,0,canvas.width,canvas.height);
 drawDistinctThinDecor(ctx,row,theme,1);
 const content=row.presentation?.content||'name',nameOnly=content==='name',tx=454,tw=382;
 const [ix,iy,iw,ih]=MEDIUM_ARTICLE_FRAME,ax=479,ay=42,ar=23;
 ctx.fillStyle=theme.panel;rounded(ctx,ix,iy,iw,ih,10);ctx.fill();
 if(!thumb){
  ctx.save();ctx.fillStyle=theme.muted;ctx.font='700 22px system-ui,-apple-system,sans-serif';ctx.textAlign='center';ctx.textBaseline='middle';ctx.fillText(row.profileOnly?'公開記事なし':'記事画像なし',ix+iw/2,iy+ih/2);ctx.restore();
 }
 ctx.fillStyle=theme.soft;circle(ctx,ax,ay,ar);ctx.fill();
 if(avatar){
  const sw=avatar.width||avatar.naturalWidth||1,sh=avatar.height||avatar.naturalHeight||1,scale=Math.max(ar*2/sw,ar*2/sh),dw=sw*scale,dh=sh*scale;
  ctx.save();circle(ctx,ax,ay,ar);ctx.clip();ctx.drawImage(avatar,ax-dw/2,ay-dh/2,dw,dh);ctx.restore();
 }else{
  ctx.save();ctx.fillStyle=theme.muted;ctx.font='700 18px system-ui,-apple-system,sans-serif';ctx.textAlign='center';ctx.textBaseline='middle';ctx.fillText(mediumTextParts(row.creator||'n')[0]||'n',ax,ay);ctx.restore();
 }
 if(nameOnly){
  drawThinArticleTitle(ctx,row,theme,{text:[tx,0,tw]});
  return finishThinContrast(canvas,row,{avatar:[ax,ay,ar],thumb:MEDIUM_ARTICLE_FRAME,shape:'circle',radius:10},theme);
 }
 // Medium: the article artwork stays on the left and ONLY the creator's
 // introduction fills the remaining right-side panel. No caption/label.
 const sourceText=String(row.presentation?.text||'').replace(/（抜粋）/g,'').trim();
 const bodyTop=78,textTop=85,rightBottom=342;
 ctx.fillStyle=theme.bg;rounded(ctx,tx-5,bodyTop-5,tw+9,345-bodyTop,6);ctx.fill();
 ctx.save();ctx.beginPath();ctx.rect(tx,textTop,tw,rightBottom-textTop);ctx.clip();
 ctx.fillStyle=theme.ink;ctx.textBaseline='top';ctx.textAlign='start';
 let fontSize=20,lineHeight=27,allLines=[];
 for(let px=20;px>=15;px--){
  ctx.font='500 '+px+'px system-ui,-apple-system,sans-serif';
  const lines=mediumTextLines(ctx,sourceText,tw);
  const step=Math.ceil(px*1.35);
  fontSize=px;lineHeight=step;allLines=lines;
  if(lines.length*step<=rightBottom-textTop)break;
 }
 ctx.font='500 '+fontSize+'px system-ui,-apple-system,sans-serif';
 const maxLines=Math.max(1,Math.floor((rightBottom-textTop)/lineHeight)),truncated=allLines.length>maxLines,bodyLines=allLines.slice(0,maxLines);
 if(truncated&&bodyLines.length){let parts=mediumTextParts(bodyLines.at(-1));while(parts.length&&ctx.measureText(parts.join('')+'…').width>tw)parts.pop();bodyLines[bodyLines.length-1]=parts.join('')+'…'}
 bodyLines.forEach((line,index)=>ctx.fillText(line,tx,textTop+index*lineHeight));ctx.restore();
 row.presentationRender={width:W,height:MEDIUM_THUMBNAIL_HEIGHT,fontSize,content,excerpt:truncated,nameTruncated:false,sourceLength:mediumTextParts(sourceText).length};
 finishThinContrast(canvas,row,{avatar:[ax,ay,ar],thumb:[ix,iy,iw,ih],shape:'circle',radius:10},theme);
 return canvas;
}
function finishThinPresentation(canvas,row,avatar,thumb,theme,layout){
 return row.presentation?.size==='medium'?drawMediumThinCard(row,avatar,thumb,theme):finishThinContrast(canvas,row,layout,theme);
}
// END CONTRAST AND DISTINCT PATTERNS

const HISTORY_DESIGN_COUNT=200;
function assignDesigns(rows){
 // Keep every saved gallery choice: retries and asset recovery must not restyle
 // images that have already been pasted. The gallery uses one finite set.
 if(rows.some(row=>row.gallery126===true)){
  const gallery=rows.filter(row=>row.gallery126===true);
  if(gallery.length>126)throw new Error('参加者用の126デザインを超えています');
  const seen=new Set(),keep=new Set();
  for(const row of gallery){
   if(Number.isInteger(row.designIndex)&&row.designIndex>=0&&row.designIndex<126&&!seen.has(row.designIndex)){seen.add(row.designIndex);keep.add(row)}
  }
  if(keep.size===gallery.length)return rows;
  const pool=Array.from({length:126},(_,i)=>i).filter(index=>!seen.has(index));
  for(let i=pool.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[pool[i],pool[j]]=[pool[j],pool[i]]}
  return rows.map(row=>row.gallery126===true&&!keep.has(row)?{...row,designIndex:pool.pop()}:row)
 }
 // Retain every saved choice. New rows receive an unused index, including
 // the extra final card; there is no 200-style rollover into an old picture.
 const saved=new Set(rows.filter(row=>Number.isSafeInteger(row.designIndex)&&row.designIndex>=0).map(row=>row.designIndex));
 if(rows.every(row=>Number.isSafeInteger(row.designIndex)&&row.designIndex>=0))return rows;
 let pool=[],block=0;
 return rows.map(row=>{
  if(Number.isSafeInteger(row.designIndex)&&row.designIndex>=0)return row;
  while(!pool.length){
   const offset=block++*HISTORY_DESIGN_COUNT;
   pool=Array.from({length:HISTORY_DESIGN_COUNT},(_,index)=>offset+index).filter(index=>!saved.has(index));
   for(let i=pool.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[pool[i],pool[j]]=[pool[j],pool[i]]}
  }
  const designIndex=pool.pop();saved.add(designIndex);return{...row,designIndex};
 });
}
const palettes=[
 {bg:'#ffffff',panel:'#ffffff',ink:'#101827',muted:'#64748b',line:'#d8e1ea',accent:'#22c3ee',soft:'#edfaff'},
 {bg:'#fff8fb',panel:'#ffffff',ink:'#3b1d2c',muted:'#866176',line:'#efcbdc',accent:'#d95a9c',soft:'#ffe8f3'},
 {bg:'#f7fff8',panel:'#ffffff',ink:'#173525',muted:'#68806f',line:'#cfe6d5',accent:'#3aaa68',soft:'#e8f7ec'},
 {bg:'#fffaf2',panel:'#fffefa',ink:'#39291b',muted:'#846e5a',line:'#ead7bf',accent:'#d99240',soft:'#fff0da'},
 {bg:'#f8f5ff',panel:'#ffffff',ink:'#2e2141',muted:'#78688e',line:'#ddd2ec',accent:'#8062c9',soft:'#eee8fb'}
];
// Four visibly different content compositions × ten decorative motifs ×
// five palettes. Indices 0–49 retain the original renderer without restyling
// any saved image; 50–199 add thumbnail/portrait placements and square frames.
const historyLayouts=[
 {avatar:[50,70,34],text:[100,18,455],name:[100,86,455],brand:[100,110],thumb:[590,8,262,124],shape:'circle'},
 {avatar:[810,70,32],text:[304,18,448],name:[304,88,448],brand:[304,111],thumb:[8,8,270,124],shape:'square'},
 {avatar:[49,70,32],text:[374,18,462],name:[374,88,462],brand:[374,111],thumb:[104,12,246,116],shape:'circle'},
 {avatar:[499,70,29],text:[20,18,432],name:[20,88,432],brand:[20,111],thumb:[548,8,304,124],shape:'square'}
].map(expandedThumbnailLayout);
function historyDesign(index){
 if(!Number.isSafeInteger(index)||index<0)throw new Error('極薄デザイン番号が不正です');
 index%=HISTORY_DESIGN_COUNT;
 return{layoutIndex:Math.floor(index/50),motif:index%10,paletteIndex:Math.floor(index/10)%5,layout:historyLayouts[Math.floor(index/50)],theme:palettes[Math.floor(index/10)%5]};
}
function drawDecor(ctx,index,theme){
 ctx.fillStyle=theme.bg;ctx.fillRect(0,0,W,H);
 ctx.strokeStyle=theme.line;ctx.lineWidth=1.5;rounded(ctx,1,1,W-2,H-2,12);ctx.stroke();
 const pattern=index%10;
 ctx.save();ctx.globalAlpha=.24;ctx.strokeStyle=theme.accent;ctx.fillStyle=theme.accent;
 if(pattern===0){ctx.fillRect(0,0,7,H);ctx.beginPath();ctx.arc(540,25,48,0,Math.PI*2);ctx.fill()}
 else if(pattern===1){for(let x=-80;x<590;x+=34){ctx.beginPath();ctx.moveTo(x,H);ctx.lineTo(x+90,0);ctx.stroke()}}
 else if(pattern===2){for(let y=18;y<H;y+=22){ctx.beginPath();ctx.moveTo(0,y);ctx.lineTo(570,y);ctx.stroke()}}
 else if(pattern===3){for(let y=14;y<H;y+=20)for(let x=14;x<570;x+=20){ctx.beginPath();ctx.arc(x,y,2.4,0,Math.PI*2);ctx.fill()}}
 else if(pattern===4){for(const r of [20,38,56,74]){ctx.beginPath();ctx.arc(515,70,r,0,Math.PI*2);ctx.stroke()}}
 else if(pattern===5){ctx.setLineDash([7,6]);rounded(ctx,14,12,542,H-24,14);ctx.stroke();ctx.setLineDash([])}
 else if(pattern===6){for(let x=395;x<570;x+=24)ctx.fillRect(x,10,12,H-20)}
 else if(pattern===7){ctx.beginPath();ctx.moveTo(0,118);for(let x=0;x<570;x+=32)ctx.lineTo(x,118-(x/32%3)*17);ctx.stroke()}
 else if(pattern===8){for(let y=12;y<132;y+=24)for(let x=400;x<570;x+=24)ctx.strokeRect(x,y,18,18)}
 else{for(let a=0;a<Math.PI*2;a+=Math.PI/18){ctx.beginPath();ctx.moveTo(520,70);ctx.lineTo(520+Math.cos(a)*100,70+Math.sin(a)*68);ctx.stroke()}}
 ctx.restore()
}
// 9 compositions × 7 motifs × 2 palette families = 126 distinct gallery
// designs. Motifs, image placement and framing all change at visible scale.
const galleryLayouts=[
 {avatar:[50,70,32],text:[100,18,452],name:[100,91,452],thumb:[590,8,262,124],shape:'circle'},
 {avatar:[302,70,30],text:[350,18,490],name:[350,96,490],thumb:[8,8,250,124],shape:'square'},
 {avatar:[48,70,31],text:[358,20,478],name:[358,96,478],thumb:[98,12,236,116],shape:'circle'},
 {avatar:[488,70,30],text:[20,18,414],name:[20,96,414],thumb:[536,8,316,124],shape:'square'},
 {avatar:[800,70,36],text:[286,20,442],name:[286,96,442],thumb:[8,8,252,124],shape:'circle'},
 {avatar:[42,42,24],text:[82,16,390],name:[20,98,452],thumb:[500,8,352,124],shape:'square'},
 {avatar:[42,106,22],text:[20,14,468],name:[84,99,412],thumb:[530,8,322,124],shape:'circle'},
 {avatar:[74,70,44],text:[140,20,414],name:[140,96,414],thumb:[578,12,274,116],shape:'square'},
 {avatar:[353,70,31],text:[408,20,430],name:[408,96,430],thumb:[8,8,300,124],shape:'circle'}
];
const galleryPalettes=[
 {bg:'#fff7eb',panel:'#fffefd',ink:'#392319',muted:'#72513d',line:'#d7ac75',accent:'#bd591e',soft:'#ffe5bd',detail:'#67409a'},
 {bg:'#f6f0ff',panel:'#ffffff',ink:'#312143',muted:'#665079',line:'#bca6da',accent:'#7950b3',soft:'#e6d6ff',detail:'#bc6482'},
 {bg:'#edf9f1',panel:'#ffffff',ink:'#163b2c',muted:'#426954',line:'#94c5a7',accent:'#25805b',soft:'#ccebd9',detail:'#b77c34'},
 {bg:'#edf6ff',panel:'#ffffff',ink:'#18314e',muted:'#476782',line:'#9dbed9',accent:'#286caa',soft:'#cfe6fc',detail:'#845baf'},
 {bg:'#fff0f4',panel:'#ffffff',ink:'#482437',muted:'#805369',line:'#d8a4bb',accent:'#b24d7a',soft:'#f8d8e6',detail:'#688d70'},
 {bg:'#fffbed',panel:'#ffffff',ink:'#413417',muted:'#7b663c',line:'#cebd7d',accent:'#947018',soft:'#f5e6ad',detail:'#49868a'},
 {bg:'#f0f5f7',panel:'#ffffff',ink:'#273940',muted:'#536d77',line:'#a6bec7',accent:'#397e91',soft:'#d3e6ec',detail:'#ad6c55'},
 {bg:'#171d37',panel:'#202c49',ink:'#f8f7ff',muted:'#ded4ff',line:'#65618f',accent:'#b3dbef',soft:'#334564',detail:'#e7acda'},
 {bg:'#30203e',panel:'#432d51',ink:'#fff4ff',muted:'#e7cde9',line:'#906a9e',accent:'#e0a8ee',soft:'#614276',detail:'#f1c38a'},
 {bg:'#142f2a',panel:'#23473e',ink:'#f3fff8',muted:'#c6e6d4',line:'#4f8b75',accent:'#8ed2a5',soft:'#355e4e',detail:'#e2ba7f'},
 {bg:'#3b202b',panel:'#512e3c',ink:'#fff4f6',muted:'#edc7d0',line:'#a96c82',accent:'#efacc6',soft:'#6b3f54',detail:'#a7cbdc'},
 {bg:'#2c2a20',panel:'#3e3b2e',ink:'#fff9e5',muted:'#e4d8b2',line:'#92845a',accent:'#e8c975',soft:'#5a5137',detail:'#9ec1bb'},
 {bg:'#13323a',panel:'#244a54',ink:'#effdff',muted:'#bcdee5',line:'#4b8a99',accent:'#84d4df',soft:'#32616c',detail:'#dbb4e9'},
 {bg:'#292538',panel:'#3c354d',ink:'#fff5ff',muted:'#ded0e7',line:'#81708f',accent:'#d4b5ee',soft:'#574765',detail:'#efa9bd'}
];
function galleryDesign(index){
 if(!Number.isInteger(index)||index<0||index>=126)throw new Error('参加者デザイン番号が不正です');
 return{layoutIndex:index%9,motif:Math.floor(index/9)%7,paletteIndex:Math.floor(index/9),familyIndex:Math.floor(index/63),layout:galleryLayouts[index%9],theme:galleryPalettes[Math.floor(index/9)]}
}
function drawGalleryDecor(ctx,design){
 const H=ctx.canvas.height;
 const {layoutIndex,motif,theme}=design;
 ctx.fillStyle=theme.bg;ctx.fillRect(0,0,W,H);
 ctx.save();ctx.strokeStyle=theme.line;ctx.fillStyle=theme.accent;ctx.lineWidth=1.5;
 rounded(ctx,1.5,1.5,W-3,H-3,12);ctx.stroke();
 ctx.globalAlpha=.18;
 if(motif===0){
  // Ornamental corners and a long double frame.
  ctx.lineWidth=3;rounded(ctx,7,7,W-14,H-14,9);ctx.stroke();
  for(const x of [18,W-18])for(const y of [18,H-18]){circle(ctx,x,y,11);ctx.fill();circle(ctx,x,y,5);ctx.stroke()}
 }else if(motif===1){
  // Broad angled ribbons, rather than a tiny identifier.
  for(let x=-160;x<W+160;x+=95){ctx.beginPath();ctx.moveTo(x,0);ctx.lineTo(x+35,0);ctx.lineTo(x+155,H);ctx.lineTo(x+120,H);ctx.closePath();ctx.fill()}
 }else if(motif===2){
  // Stitched scrapbook frame with a translucent horizontal paper strip.
  ctx.fillRect(0,82,W,44);ctx.globalAlpha=.42;ctx.setLineDash([8,5]);rounded(ctx,10,10,W-20,H-20,7);ctx.stroke();ctx.setLineDash([])
 }else if(motif===3){
  // A field of large geometric diamonds.
  for(let y=-4;y<H+28;y+=42)for(let x=20;x<W;x+=64){ctx.beginPath();ctx.moveTo(x,y-14);ctx.lineTo(x+19,y);ctx.lineTo(x,y+14);ctx.lineTo(x-19,y);ctx.closePath();ctx.stroke()}
 }else if(motif===4){
  // Concentric moonlike orbits on opposite sides.
  ctx.lineWidth=2.5;for(const [x,y] of [[30,20],[W-40,H-10]])for(const r of [22,44,66,88,110]){circle(ctx,x,y,r);ctx.stroke()}
 }else if(motif===5){
  // Scalloped upper and lower borders with a solid lower ribbon.
  ctx.fillRect(0,H-9,W,9);for(let x=12;x<W;x+=32){circle(ctx,x,0,16);ctx.fill();circle(ctx,x,H,16);ctx.stroke()}
 }else{
  // Stars and a bold constellation running across the full banner.
  ctx.strokeStyle=theme.detail;ctx.fillStyle=theme.detail;
  ctx.beginPath();ctx.moveTo(0,110);for(let x=45;x<W;x+=90)ctx.lineTo(x,25+(Math.floor(x/90)%2)*68);ctx.stroke();
  for(let x=36;x<W;x+=82){const y=24+(Math.floor(x/82)%3)*41;ctx.beginPath();for(let n=0;n<10;n++){const angle=-Math.PI/2+n*Math.PI/5,r=n%2?4:10;const px=x+Math.cos(angle)*r,py=y+Math.sin(angle)*r;n?ctx.lineTo(px,py):ctx.moveTo(px,py)}ctx.closePath();ctx.fill()}
 }
 ctx.restore();
 // Each composition has its own substantial accent placement.
 ctx.save();ctx.fillStyle=theme.accent;ctx.globalAlpha=.65;
 if(layoutIndex===0)ctx.fillRect(0,0,7,H);
 else if(layoutIndex===1)ctx.fillRect(268,14,4,H-28);
 else if(layoutIndex===2)ctx.fillRect(342,14,4,H-28);
 else if(layoutIndex===3)ctx.fillRect(18,78,398,3);
 else if(layoutIndex===4)ctx.fillRect(748,14,4,H-28);
 else if(layoutIndex===5){ctx.fillRect(17,78,448,3);ctx.fillRect(17,H-6,448,6)}
 else if(layoutIndex===6)ctx.fillRect(82,85,408,3);
 else if(layoutIndex===7){ctx.fillRect(134,15,4,H-30);ctx.fillRect(145,H-6,400,6)}
 else ctx.fillRect(396,14,4,H-28);
 ctx.restore()
}
function fitGalleryCreatorName(ctx,creator,maxWidth,maxSize=14){
 const name=String(creator||''),full=name+'さん';
 for(let size=maxSize;size>=10;size-=.5){
  ctx.font='700 '+size+'px system-ui,-apple-system,sans-serif';
  if(ctx.measureText(full).width<=maxWidth)return{text:full,size,truncated:false};
 }
 // The native caption keeps the complete name. The image label always keeps
 // the honorific, even when an unusually long name cannot fit at 10px.
 const parts=typeof Intl?.Segmenter==='function'?Array.from(new Intl.Segmenter('ja',{granularity:'grapheme'}).segment(name),part=>part.segment):Array.from(name);
 while(parts.length&&ctx.measureText(parts.join('')+'…さん').width>maxWidth)parts.pop();
 return{text:parts.join('')+'…さん',size:10,truncated:true};
}
function confirmedGalleryThumbnailMissing(row){
 return row.gallery126===true&&row.articleThumbnailMissing===true&&Boolean(row.key)&&Boolean(row.url)&&row.thumbnailMissingEvidence?.key===row.key&&row.thumbnailMissingEvidence?.articleUrl===row.url;
}
function confirmedGalleryProfileOnly(row){
 const id=String(row.urlname||'').trim().toLowerCase(),profileUrl='https://note.com/'+id,proof=row.noPublicArticleEvidence;
 return row.gallery126===true&&row.profileOnly===true&&/^[a-z0-9_\-]+$/.test(id)&&row.url===profileUrl&&row.actorUrl===profileUrl&&row.key===''&&row.thumbUrl===''&&row.title===''&&row.publishAt===null&&row.articleSelection==='profile-only-confirmed'&&row.oldestVerified===false&&row.oldestEvidence===null&&proof?.creator===id&&proof.profileUrl===profileUrl&&proof.noteCount===0&&proof.contentsTotal===0&&proof.isLastPage===true&&proof.source==='note-public-api'&&Number.isFinite(Date.parse(proof.checkedAt||''));
}
function drawGalleryCard(ctx,index,row,avatar,thumb){
 const design=galleryDesign(index),{layout,theme}=design;
 drawGalleryDecor(ctx,design);
 const profileOnly=confirmedGalleryProfileOnly(row);
 const [ix,iy,iw,ih]=layout.thumb,[ax,originalAy,originalAr]=layout.avatar,ay=profileOnly?70:originalAy,ar=profileOnly?Math.max(32,originalAr):originalAr;
 const frame=()=>layout.shape==='square'?rounded(ctx,ax-ar,ay-ar,ar*2,ar*2,10):circle(ctx,ax,ay,ar);
 ctx.fillStyle=theme.soft;frame();ctx.fill();ctx.strokeStyle=theme.accent;ctx.lineWidth=2;frame();ctx.stroke();
 if(avatar){
  const sw=avatar.width||avatar.naturalWidth||1,sh=avatar.height||avatar.naturalHeight||1,scale=Math.max(ar*2/sw,ar*2/sh),dw=sw*scale,dh=sh*scale;
  ctx.save();frame();ctx.clip();ctx.drawImage(avatar,ax-dw/2,ay-dh/2,dw,dh);ctx.restore()
 }else{
  ctx.save();ctx.fillStyle=theme.ink;ctx.font='800 '+Math.min(28,ar)+'px system-ui';ctx.textAlign='center';ctx.textBaseline='middle';ctx.fillText([...String(row.creator||'n')][0]||'n',ax,ay);ctx.restore()
 }
 if(profileOnly){
  // No article is invented for a participant whose public article count is zero.
  // Keep just their real icon (or initial) and full creator label on this design.
  const nx=ax>=W/2?24:ax+ar+24,nw=ax>=W/2?ax-ar-48:W-nx-24;
  ctx.fillStyle=theme.bg;rounded(ctx,nx-4,46,nw+8,48,6);ctx.fill();
  const name=fitGalleryCreatorName(ctx,row.creator,nw,24);
  ctx.fillStyle=theme.ink;ctx.textAlign='start';ctx.textBaseline='middle';ctx.fillText(name.text,nx,70);
  return;
 }
 // Keep text on a solid panel so every motif remains readable on mobile.
 const [tx,ty,tw]=layout.text,[nx,ny,nw]=layout.name;
 ctx.fillStyle=theme.bg;rounded(ctx,tx-3,ty-3,tw+6,57,5);ctx.fill();rounded(ctx,nx-3,ny-2,nw+6,23,5);ctx.fill();
 ctx.textAlign='start';ctx.textBaseline='top';ctx.fillStyle=theme.ink;ctx.font='700 18px system-ui,-apple-system,sans-serif';
 textLines(ctx,row.title,tw,2).forEach((line,i)=>ctx.fillText(line,tx,ty+i*25));
 const name=fitGalleryCreatorName(ctx,row.creator,nw);ctx.fillStyle=theme.muted;ctx.fillText(name.text,nx,ny);
 ctx.fillStyle=theme.panel;rounded(ctx,ix,iy,iw,ih,9);ctx.fill();
 if(!thumb){
  if(!confirmedGalleryThumbnailMissing(row))throw new Error('記事画像未設定の確認記録がありません');
  // Keep the article's image area blank when no thumbnail is configured.
  // The creator, title, native caption and first-article link stay intact.
 }
 ctx.strokeStyle=theme.line;ctx.lineWidth=2;rounded(ctx,ix,iy,iw,ih,9);ctx.stroke()
}
function drawHistoryCard(ctx,index,row,avatar,thumb){
 const design=historyDesign(index),{layout,theme}=design;
 drawDecor(ctx,index,theme);
 drawDistinctThinDecor(ctx,row,theme,HISTORY_DESIGN_COUNT);
 const [ax,ay,ar]=layout.avatar,[tx,ty,tw]=layout.text,[nx,ny,nw]=layout.name,[bx,by]=layout.brand,[ix,iy,iw,ih]=layout.thumb;
 const frame=radius=>layout.shape==='square'?rounded(ctx,ax-radius,ay-radius,radius*2,radius*2,10):circle(ctx,ax,ay,radius);
 // Solid text panels keep every composition legible over its large motif.
 ctx.fillStyle=theme.bg;rounded(ctx,tx-3,ty-3,tw+6,57,5);ctx.fill();rounded(ctx,nx-3,ny-3,nw+6,22,5);ctx.fill();
 ctx.save();ctx.fillStyle=theme.accent;ctx.globalAlpha=.7;
 if(design.layoutIndex===1)ctx.fillRect(288,13,4,H-26);
 else if(design.layoutIndex===2)ctx.fillRect(360,13,4,H-26);
 else{ctx.fillRect(17,78,435,3);ctx.fillRect(532,13,4,H-26)}
 ctx.restore();
 ctx.fillStyle=theme.soft;frame(ar+3);ctx.fill();ctx.strokeStyle=theme.accent;ctx.lineWidth=2;frame(ar+3);ctx.stroke();
 if(avatar){
  const sw=avatar.width||avatar.naturalWidth||1,sh=avatar.height||avatar.naturalHeight||1,scale=Math.max(ar*2/sw,ar*2/sh),dw=sw*scale,dh=sh*scale;
  ctx.save();frame(ar);ctx.clip();ctx.drawImage(avatar,ax-dw/2,ay-dh/2,dw,dh);ctx.restore();
 }else{
  ctx.save();ctx.fillStyle=theme.muted;ctx.font='800 24px system-ui';ctx.textAlign='center';ctx.textBaseline='middle';ctx.fillText([...String(row.creator||'n')][0]||'n',ax,ay);ctx.restore();
 }
 if(row.presentation){drawThinArticleTitle(ctx,row,theme,layout)}else{
 ctx.textAlign='start';ctx.textBaseline='top';ctx.fillStyle=theme.ink;ctx.font='700 18px system-ui,-apple-system,sans-serif';
 textLines(ctx,row.title,tw,2).forEach((line,i)=>ctx.fillText(line,tx,ty+i*25));
 const name=fitGalleryCreatorName(ctx,row.creator,nw);ctx.fillStyle=theme.muted;ctx.fillText(name.text,nx,ny);
 ctx.fillStyle=theme.accent;ctx.font='700 12px system-ui,-apple-system,sans-serif';ctx.fillText('note',bx,by);
 }
 ctx.fillStyle=theme.panel;rounded(ctx,ix,iy,iw,ih,8);ctx.fill();ctx.strokeStyle=theme.line;ctx.lineWidth=1;rounded(ctx,ix,iy,iw,ih,8);ctx.stroke();
}
function galleryAssetUrl(value,width){return resizedNoteArtwork(value,width,width===720)}
async function makeFile(row){
 const profileOnly=confirmedGalleryProfileOnly(row);
 if(row.profileOnly===true&&!profileOnly){const error=new Error('公開記事なしの参加者確認記録が一致しません');error.code='PROFILE_ONLY_UNVERIFIED';throw error;}
 const avatarRequired=Boolean(mediaUrl(row.actorImageUrl)),thumbnailMissing=profileOnly||confirmedGalleryThumbnailMissing(row);
 const avatarSource=galleryAssetUrl(row.actorImageUrl,160),thumbSource=galleryAssetUrl(row.thumbUrl,720);
 const images=await Promise.allSettled([avatarRequired?continuousBitmap(avatarSource):Promise.resolve(null),thumbnailMissing?Promise.resolve(null):continuousBitmap(thumbSource)]);
 const [avatar,thumb]=images.map(result=>result.status==='fulfilled'?result.value:null);
 const avatarUnavailable=avatarRequired&&!avatar;
 if(row.finalMarker)row.renderAssetStatus={avatar:avatar?'loaded':avatarRequired?'failed':'missing',thumbnail:thumb?'loaded':mediaUrl(row.thumbUrl)?'failed':'missing'};
 if(!row.finalMarker&&(avatarUnavailable||!thumb&&!thumbnailMissing)){
  try{avatar?.close?.();thumb?.close?.()}catch{}
  const reason=images.find(result=>result.status==='rejected')?.reason?.message;
  const error=new Error(row.creator+'さん：'+(avatarUnavailable?'アイコン':'記事サムネイル')+'を表示できません'+(reason?'（'+reason+'）':''));
  error.code='ASSET_UNAVAILABLE';throw error;
 }
 const limit=row.gallery126===true?126:Number.MAX_SAFE_INTEGER;
 const index=Number.isInteger(row.designIndex)&&row.designIndex>=0&&row.designIndex<limit?row.designIndex:assignDesigns([row])[0].designIndex;
 const theme=palettes[Math.floor(index/10)%palettes.length];
 const canvas=document.createElement('canvas');
 canvas.width=W;canvas.height=row.gallery126===true?LEGACY_THUMBNAIL_HEIGHT:H;
 const ctx=qualityCall('observeContext',[canvas.getContext('2d'),row,canvas.width,canvas.height],canvas.getContext('2d'));
 if(row.presentation?.size==='medium'){
  // The medium renderer composes its own frame, text and artwork.
 }else if(row.gallery126===true){drawGalleryCard(ctx,index,row,avatar,thumb)}else if(index%HISTORY_DESIGN_COUNT>=50){drawHistoryCard(ctx,index,row,avatar,thumb)}else{
 drawDecor(ctx,index,theme);
 drawDistinctThinDecor(ctx,row,theme,HISTORY_DESIGN_COUNT);

 const ax=50,ay=H/2,ar=34;
 ctx.fillStyle=theme.soft;circle(ctx,ax,ay,ar+3);ctx.fill();
 ctx.strokeStyle=theme.accent;ctx.lineWidth=2;circle(ctx,ax,ay,ar+3);ctx.stroke();
 if(avatar){
  const iw=avatar.width||avatar.naturalWidth||1,ih=avatar.height||avatar.naturalHeight||1;
  const scale=Math.max((ar*2)/iw,(ar*2)/ih),dw=iw*scale,dh=ih*scale;
  ctx.save();circle(ctx,ax,ay,ar);ctx.clip();ctx.drawImage(avatar,ax-dw/2,ay-dh/2,dw,dh);ctx.restore()
 }else{
  ctx.fillStyle=theme.muted;ctx.font='800 24px system-ui';ctx.textAlign='center';
  ctx.fillText([...String(row.creator||'n')][0]||'n',ax,62);ctx.textAlign='start'
 }

 const tx=100,tw=455;
 if(row.presentation){drawThinArticleTitle(ctx,row,theme,{text:[tx,18,tw]})}else{
 ctx.textBaseline='top';ctx.fillStyle=theme.ink;ctx.font='700 18px system-ui,-apple-system,sans-serif';
 textLines(ctx,row.title,tw,2).forEach((line,i)=>ctx.fillText(line,tx,18+i*25));
 ctx.fillStyle=theme.muted;ctx.font='700 14px system-ui,-apple-system,sans-serif';
 ctx.fillText(fit(ctx,row.creator+'さん',tw),tx,86);
 ctx.fillStyle=theme.accent;ctx.font='700 12px system-ui,-apple-system,sans-serif';ctx.fillText('note',tx,110);
 }

 const [ix,iy,iw,ih]=historyLayouts[0].thumb;
 ctx.fillStyle=theme.panel;rounded(ctx,ix,iy,iw,ih,8);ctx.fill();
 ctx.strokeStyle=theme.line;ctx.lineWidth=1;rounded(ctx,ix,iy,iw,ih,8);ctx.stroke();
 if(!thumb){
  ctx.fillStyle=theme.muted;ctx.font='700 18px system-ui';ctx.textAlign='center';ctx.textBaseline='middle';ctx.fillText('記事画像なし',ix+iw/2,iy+ih/2);ctx.textAlign='start'
 }

 }
 const contrastLayout=row.gallery126===true?{...galleryDesign(index).layout,profileOnly}:historyDesign(index).layout;
 const legacyArtwork=row.gallery126===true||row.presentation?.size==='medium';
 const outputCanvas=legacyArtwork?finishThinPresentation(canvas,row,avatar,thumb,theme,contrastLayout):officialThinCard(canvas,row,avatar,thumb,(Number(row.index)||1)-1);
 if(legacyArtwork)renderArticleArtwork(outputCanvas,thumb,row.presentation?.size==='medium'?MEDIUM_ARTICLE_FRAME:contrastLayout.thumb);
 try{avatar?.close?.()}catch{}
 try{if(thumb!==avatar)thumb?.close?.()}catch{}
 const blob=await new Promise((resolve,reject)=>{let finished=false;const timer=setTimeout(()=>{if(!finished){finished=true;reject(new Error('画像PNG書き出しが停止しました。保存済みの続きから再開できます'))}},18000);try{outputCanvas.toBlob(value=>{if(finished)return;finished=true;clearTimeout(timer);value?resolve(value):reject(new Error('画像生成失敗'))},'image/png',1)}catch(error){if(!finished){finished=true;clearTimeout(timer);reject(error)}}});
 return new page.File([blob],'mumei_profile_note_v22_'+String(row.index).padStart(3,'0')+'.png',{type:'image/png'})
}

function headingText(group,count=300){
 const from=group*10+1,to=Math.min(from+9,count);
 return String(group+1).padStart(2,'0')+'｜'+from+'人目〜'+to+'人目のクリエイター様'
}
function refreshHistoryHeadings(view,count){
 const run=readRun();if(!run)return;
 const known=new Set(run.sectionHeadings||[]),changes=[];
 view.state.doc.descendants((node,pos)=>{
  if(node.type?.name!=='heading'||!known.has(String(node.textContent||'')))return;
  const match=String(node.textContent||'').match(/^(\d+)｜\d+人目〜\d+人目のクリエイター様$/);
  if(!match)return;
  const group=Number(match[1])-1,text=group*10+1>count?'':headingText(group,count);
  if(text!==node.textContent)changes.push({node,pos,text});
 });
 if(!changes.length)return;
 let tr=view.state.tr;
 for(const {node,pos,text} of changes.sort((first,second)=>second.pos-first.pos))tr=text?tr.replaceWith(pos,pos+node.nodeSize,node.type.create(node.attrs,view.state.schema.text(text),node.marks)):tr.delete(pos,pos+node.nodeSize);
 view.dispatch(tr);
 const replacements=new Map(changes.map(({node,text})=>[String(node.textContent),text]));
 writeRun({...run,sectionHeadings:(run.sectionHeadings||[]).map(text=>replacements.has(text)?replacements.get(text):text).filter(Boolean),updatedAt:Date.now()});
 return tr.mapping;
}
function galleryProfileGraphemes(value){
 const text=String(value??'');
 if(typeof Intl?.Segmenter==='function')return Array.from(new Intl.Segmenter('ja',{granularity:'grapheme'}).segment(text),part=>part.segment);
 const parts=[];
 for(const char of Array.from(text)){
  const previous=parts[parts.length-1]||'',code=char.codePointAt(0),regional=code>=0x1f1e6&&code<=0x1f1ff;
  if(previous&&(/\p{Mark}/u.test(char)||char==='\u200d'||previous.endsWith('\u200d')||code>=0xfe00&&code<=0xfe0f||code>=0x1f3fb&&code<=0x1f3ff||regional&&Array.from(previous).length===1&&previous.codePointAt(0)>=0x1f1e6&&previous.codePointAt(0)<=0x1f1ff))parts[parts.length-1]+=char;
  else parts.push(char);
 }
 return parts;
}
// Rounded-up KaTeX Main-Regular advances for printable ASCII. CJK fallback
// glyphs use one em; the two literal quote characters rendered by \verb use
// its wider monospace advance. Unlike a flat ASCII estimate, this also budgets
// wide W/m characters and real URL punctuation before choosing a font size.
const galleryProfileAsciiWidths=[.25,.28,.5,.84,.5,.84,.78,.53,.39,.39,.5,.78,.28,.34,.28,.5,.5,.5,.5,.5,.5,.5,.5,.5,.5,.5,.28,.28,.78,.78,.78,.48,.78,.75,.71,.73,.77,.69,.66,.79,.75,.37,.52,.78,.63,.92,.75,.78,.69,.78,.74,.56,.73,.75,.75,1.03,.75,.75,.62,.28,.5,.28,.5,.5,.53,.5,.56,.45,.56,.45,.31,.5,.56,.28,.31,.53,.28,.84,.56,.5,.56,.53,.4,.4,.39,.56,.53,.73,.53,.53,.45,.5,.28,.5,.5];
function galleryProfileWidth(value){
 return galleryProfileGraphemes(value).reduce((sum,part)=>sum+(part==='\t'?1:part.length===1&&part.charCodeAt(0)>=32&&part.charCodeAt(0)<=126?galleryProfileAsciiWidths[part.charCodeAt(0)-32]:/^[\uff61-\uff9f]$/.test(part)?.55:1),0);
}
const galleryProfileNoStart=/^[、。，．・：；？！ー…‥）〕］｝〉》」』】〙〗〟’”｠»ヽヾ々〻ゝゞぁぃぅぇぉっゃゅょゎゕゖァィゥェォッャュョヮヵヶ,.:;!?\)\]\}]/u;
const galleryProfileNoEnd=/[（〔［｛〈《「『【〘〖〝‘“｟«\(\[\{]$/u;
function galleryProfileKinsoku(units){
 const chunks=[];
 for(const unit of units){
  const previous=chunks[chunks.length-1];
  if(previous&&(galleryProfileNoStart.test(unit)||galleryProfileNoEnd.test(previous)))chunks[chunks.length-1]+=unit;
  else chunks.push(unit);
 }
 return chunks;
}
function galleryProfileBudgetChunks(value){
 // Preserve the established font selection: only a whole URL or a forbidden
 // line-break pair can trigger tiny, never the semantic wrapping preferences.
 const units=[],text=String(value??''),urls=/https?:\/\/[^\s\u3000<>「」『』《》【】（）〔〕［］｛｝]+/giu;
 let offset=0;
 for(const match of text.matchAll(urls)){
  units.push(...galleryProfileGraphemes(text.slice(offset,match.index)),match[0]);
  offset=match.index+match[0].length;
 }
 units.push(...galleryProfileGraphemes(text.slice(offset)));
 return galleryProfileKinsoku(units);
}
function galleryProfileChunks(value,maxWidth=Infinity){
 const units=[],text=String(value??''),protectedWords=/https?:\/\/[^\s\u3000<>「」『』《》【】（）〔〕［］｛｝]+|[\p{Script=Latin}\p{Mark}\p{Number}_]+(?:[+.'’/\-][\p{Script=Latin}\p{Mark}\p{Number}_]+)*(?:\+\+|#)?/giu;
 const kind=part=>/^[\p{Script=Han}々〆ヵヶ]+$/u.test(part)?'han':/^[\p{Script=Han}々〆ヵヶ]+[\p{Script=Hiragana}\p{Mark}ー]+$/u.test(part)?'inflected':/^[\p{Script=Hiragana}\p{Mark}ー]+$/u.test(part)?'hiragana':/^[\p{Script=Katakana}\p{Mark}ー・\uff9e\uff9f]+$/u.test(part)?'katakana':/^\s+$/u.test(part)?'space':'other';
 const append=(part,type=kind(part))=>{
  const previous=units[units.length-1];
  // Build the same script runs and inflections on every device. Mobile ICU
  // versions can return an entire Japanese clause as one word, so those
  // spans must not become indivisible units. Keep ITエンジニア together too.
  if(previous&&(type==='han'&&previous.kind==='han'||type==='hiragana'&&['han','inflected','hiragana','katakana','latin'].includes(previous.kind)&&!/(?:ので|けれど|けど|ですが|ながら|ならば|そして|または)$/u.test(previous.text)||type==='katakana'&&['katakana','latin'].includes(previous.kind)||type==='space'&&previous.kind==='space')){
   previous.text+=part;previous.parts.push(part);
   previous.kind=type==='hiragana'&&previous.kind!=='hiragana'?'inflected':type;
  }else units.push({text:part,kind:type,parts:[part]});
 };
 const words=fragment=>{
  for(const part of galleryProfileGraphemes(fragment)){
   const previous=units[units.length-1];
   append(part,part==='ー'&&previous&&['katakana','latin'].includes(previous.kind)?'katakana':kind(part));
  }
 };
 let offset=0;
 for(const match of text.matchAll(protectedWords)){
  words(text.slice(offset,match.index));
  append(match[0],/^https?:\/\//i.test(match[0])?'url':'latin');
  offset=match.index+match[0].length;
 }
 words(text.slice(offset));
 const bounded=[];
 for(const [index,unit] of units.entries()){
  // Use word boundaries only as optional hints for an unusually long Kanji
  // run, after deterministic grouping. Ordinary Japanese wrapping never
  // depends on a browser's word dictionary. URLs/Latin/Katakana stay whole.
  // Reserve the surrounding forbidden-break punctuation before fitting a
  // Kanji run. Adding a closing quote/full stop afterwards must not turn an
  // exactly-full line into an oversized indivisible group.
  let reserve=0;
  for(let before=index-1;before>=0&&galleryProfileNoEnd.test(units[before].text);before--)reserve+=galleryProfileWidth(units[before].text);
  for(let after=index+1;after<units.length&&galleryProfileNoStart.test(units[after].text);after++)reserve+=galleryProfileWidth(units[after].text);
  const budget=Math.max(1,maxWidth-reserve);
  if(unit.kind==='han'&&unit.parts.length>1&&typeof Intl?.Segmenter==='function'&&galleryProfileWidth(unit.text)>budget){
   const parts=Array.from(new Intl.Segmenter('ja',{granularity:'word'}).segment(unit.text),part=>part.segment);
   let phrase='';
   for(const word of parts){if(phrase&&galleryProfileWidth(phrase+word)>budget){bounded.push(phrase);phrase=''}phrase+=word}
   if(phrase)bounded.push(phrase);
  }else bounded.push(unit.text);
 }
 return galleryProfileKinsoku(bounded);
}
function galleryProfileSemanticParts(value,maxWidth){
 const text=String(value??''),chunks=galleryProfileChunks(text,maxWidth),sentenceEnds=new Set();
 if(typeof Intl?.Segmenter==='function')for(const part of new Intl.Segmenter('ja',{granularity:'sentence'}).segment(text))sentenceEnds.add(part.index+part.segment.length);
 const terminal=/[。！？!?][\s）〕］｝〉》」』】’”\)\]\}]*$/u,clause=/[、，,；;：:][\s）〕］｝〉》」』】’”\)\]\}]*$/u;
 const sentences=[];
 let offset=0,sentence=[];
 for(const chunk of chunks){
  sentence.push(chunk);offset+=chunk.length;
  if(sentenceEnds.has(offset)||terminal.test(chunk)){sentences.push(sentence);sentence=[]}
 }
 if(sentence.length)sentences.push(sentence);
 const parts=[];
 for(const words of sentences){
  if(galleryProfileWidth(words.join(''))<=maxWidth+.00001){parts.push(words.join(''));continue}
  let phrase=[];
  const flush=()=>{if(!phrase.length)return;const whole=phrase.join('');parts.push(...(galleryProfileWidth(whole)<=maxWidth+.00001?[whole]:phrase));phrase=[]};
  for(const word of words){phrase.push(word);if(clause.test(word))flush()}
  flush();
 }
 return parts;
}
function galleryProfileLines(value,maxWidth=16,allowWide=false){
 const lines=[];
 for(const original of String(value??'').replace(/\r\n?/g,'\n').split('\n')){
  const start=lines.length;
  let line='',used=0;
  for(const part of galleryProfileSemanticParts(original,maxWidth)){
   const size=galleryProfileWidth(part);
   if(size>maxWidth+.00001){
    if(!allowWide)throw new Error('プロフィールに表示幅を超える単語またはURLがあります。全文を保ったまま表示幅を確認してください');
    // Keep an exceptionally long URL/word intact on its own smallest-font
    // row. A layout preference must not discard a creator or truncate text.
    if(line){lines.push(line);line='';used=0}
    lines.push(part);continue;
   }
   if(line&&used+size>maxWidth+.00001){lines.push(line);line='';used=0}
   line+=part;used+=size;
  }
  if(line||!original||lines.length===start)lines.push(line);
 }
 return lines;
}
function galleryProfileLayout(value){
 // At scriptsize, sixteen CJK em plus array margins leaves room on a phone.
 // A whole URL stays in one row. Only profiles whose indivisible URL/bracket
 // group needs extra room use tiny (0.5/0.7 of scriptsize), never truncation.
 const text=String(value??''),widest=Math.max(0,...text.replace(/\r\n?/g,'\n').split('\n').flatMap(line=>galleryProfileBudgetChunks(line).map(galleryProfileWidth)));
 const tiny=widest>16,font=tiny?'tiny':'scriptsize',maxWidth=tiny?22.4:16;
 return{font,maxWidth,lines:galleryProfileLines(text,maxWidth)};
}
function escapeGalleryProfileTex(value){
 const e={'\\':'\\textbackslash{}','{':'\\{','}':'\\}','$':'\\$','&':'\\&','#':'\\#','%':'\\%','_':'\\_','^':'\\textasciicircum{}','~':'\\textasciitilde{}'};
 return Array.from(String(value??'').normalize('NFC'),c=>Object.prototype.hasOwnProperty.call(e,c)?e[c]:c).join('');
}
function historyProfileLayout(value){
 const text=String(value??''),widest=Math.max(0,...text.replace(/\r\n?/g,'\n').split('\n').flatMap(line=>galleryProfileChunks(line,16).map(galleryProfileWidth)));
 const tiny=widest>16,font=tiny?'tiny':'scriptsize',maxWidth=tiny?22.4:16;
 return{font,maxWidth,lines:galleryProfileLines(text,maxWidth,true)};
}
function compactHistoryRows(rows){return rows.map(row=>row.finalMarker?row:{...row,profileLayout:'compact-v272'})}
function activityText(row){
 if(row.presentation)return contentApi?.aboveText?.(row)||'';
 const text='プロフィール｜'+row.creator+'さん：'+(row.profileText||'プロフィール未設定');
 if(!row.gallery126&&row.profileLayout!=='compact-v272')return text;
 // note accepts $${...}$$ in an ordinary paragraph. Keep a single source string
 // so saved activityTexts can identify this exact profile when resuming/resetting.
 const layout=row.gallery126?galleryProfileLayout(text):historyProfileLayout(text),lines=layout.lines.map(line=>'\\text{'+escapeGalleryProfileTex(line)+'}');
 qualityCall('layout',[row,layout,text,galleryProfileWidth]);
 return'$${\\'+layout.font+'\\begin{array}{l}'+lines.join('\\\\')+'\\end{array}}$$';
}


async function repairTrackedRawFormulas(view){
 const run=readRun();
 if(!run||run.articleKey!==editorArticleKey()||run.gallery126||!Array.isArray(run.rows)||!run.presentationTexts)return 0;
 const byUrl=new Map(run.rows.map(row=>[norm(row.url),row])),paragraphs=new Map();
 view.state.doc.descendants((node,pos)=>{
  if(node.type?.name==='paragraph'){const text=String(node.textContent||'');let group=paragraphs.get(text);if(!group){group=[];paragraphs.set(text,group)}group.push({node,pos})}
 });
 const targets=[];
 for(const [url,old]of Object.entries(run.presentationTexts)){
  if(typeof old!=='string')continue;
  const row=byUrl.get(norm(url));
  if(!row?.presentation||row.finalMarker)continue;
  const prior=run.presentationLayouts?.[url]||{};
  // Do not rewrite a valid existing colored introduction merely because the palette/format changed.
  if(row.profileColor&&contentApi?.matchesAboveText?.(row,old,prior))continue;
  const layout=contentApi?.aboveLayout?.(row,prior.bodyWidthPx,prior.fontBasePx),next=layout?.text||'';
  if(!next||!next.startsWith('$$')||next===old)continue;
  const expected=Number(run.presentationPositions?.[url]);
  const exact=Number.isFinite(expected)&&expected>=0?view.state.doc.nodeAt(expected):null;
  const hit=exact?.type?.name==='paragraph'&&exact.textContent===old?{node:exact,pos:expected}:(paragraphs.get(old)?.length===1?paragraphs.get(old)[0]:null);
  if(hit)targets.push({url,old,text:next,layout,hit});
 }
 if(!targets.length)return 0;
 const counts=new Map();for(const target of targets)counts.set(target.hit.pos,(counts.get(target.hit.pos)||0)+1);
 const unique=targets.filter(target=>counts.get(target.hit.pos)===1);
 if(!unique.length)return 0;
 let transaction=view.state.tr;
 for(const target of unique.slice().sort((a,b)=>b.hit.pos-a.hit.pos)){
  const replacement=target.hit.node.type.create(target.hit.node.attrs,view.state.schema.text(target.text),target.hit.node.marks);
  transaction=transaction.replaceWith(target.hit.pos,target.hit.pos+target.hit.node.nodeSize,replacement);
 }
 const map=value=>value!=null&&value!==''&&Number.isFinite(Number(value))?transaction.mapping.map(Number(value),1):value;
 const texts={...run.presentationTexts},layouts={...(run.presentationLayouts||{})};
 const positionsMap=Object.fromEntries(Object.entries(run.presentationPositions||{}).map(([url,pos])=>[url,map(pos)])),activity=new Map();
 for(const target of unique){
  texts[target.url]=target.text;
  const contract=contentApi?.layoutContract?.(target.layout);
  if(contract)layouts[target.url]=contract;
  positionsMap[target.url]=transaction.mapping.map(target.hit.pos,-1);
  activity.set(target.old,target.text);
 }
 view.dispatch(transaction);
 writeRun({...run,presentationTexts:texts,presentationLayouts:layouts,presentationPositions:positionsMap,
  activityTexts:(run.activityTexts||[]).map(value=>activity.get(value)||value),
  imageAnchorPos:map(run.imageAnchorPos),cardAnchorPos:map(run.cardAnchorPos),
  pendingCard:run.pendingCard?{...run.pendingCard,pos:map(run.pendingCard.pos)}:run.pendingCard,
  updatedAt:Date.now()});
 await page.__MUMEI_PROFILE_CARD_RUN_STORE__?.flush?.();
 setStatus('紹介文 '+unique.length+'件をコード文字へ復元｜画像・リンク・通知カードは維持');
 return unique.length;
}

function insertPresentationAt(view,row,pos){
 const run=readRun();if(!run||run.articleKey!==editorArticleKey())throw new Error('紹介文の記録を取得できません');
 const doc=view.state.doc,key=norm(row.url),owned=run.presentationTexts?.[key],raw=Number(pos);
 let at=Math.max(0,Math.min(doc.content.size,Number.isFinite(raw)?raw:doc.content.size));
 // Inserting a paragraph inside another block splits its content. Use
 // a top-level block boundary, including after images and their captions.
 doc.forEach((block,start)=>{if(at>start&&at<start+block.nodeSize)at=start+block.nodeSize});
 const current=doc.nodeAt(at);
 if(owned){
  const contract=run.presentationLayouts?.[key];
  if(contentApi?.matchesAboveText?.(row,owned,contract)!==true){const e=new Error('保存済みの紹介文が異なるため対象をスキップします');e.code='PRESENTATION_UNRECOVERABLE';throw e}
  if(current?.type?.name==='paragraph'&&current.textContent===owned)return{text:owned,pos:at,nextPos:at+current.nodeSize,layout:contract};
  const matches=[];doc.forEach((node,p)=>{if(node.type?.name==='paragraph'&&node.textContent===owned)matches.push({node,pos:p})});
  if(matches.length===1){
   const hit=matches[0],saved=run.presentationPositions?.[key];
   if(saved===hit.pos||(hit.pos>=at-Math.max(256,owned.length)&&hit.pos-at<=Math.max(512,owned.length+128))){
    if(saved!==hit.pos)writeRun({...run,presentationPositions:{...(run.presentationPositions||{}),[key]:hit.pos},updatedAt:Date.now()});
    return{text:owned,pos:hit.pos,nextPos:hit.pos+hit.node.nodeSize,layout:contract};
   }
  }
  const e=new Error('保存済み紹介文の位置を確認できないため対象をスキップします');e.code='PRESENTATION_UNRECOVERABLE';throw e;
 }
 if(!row.presentation||row.presentation.size!=='thin'||row.presentation.content==='name'||row.presentation.status!=='available'||row.finalMarker)return{nextPos:at};
 const context=contentApi?.presentationContext?.(view),layout=contentApi?.aboveLayout?.(row,context?.bodyWidthPx,context?.fontBasePx),value=layout?.text||'';
 if(!value)return{nextPos:at};
 const type=view.state.schema.nodes.paragraph;if(!type)throw new Error('紹介文の段落型がありません');
 const node=type.create(null,view.state.schema.text(value));
 let transaction;try{transaction=view.state.tr.insert(at,node)}catch{const e=new Error('紹介文の安全な挿入位置を取得できず対象をスキップします');e.code='PRESENTATION_UNRECOVERABLE';throw e}
 const planned=transaction.doc.nodeAt(at);
 if(planned?.type?.name!=='paragraph'||planned.textContent!==value){
  const e=new Error('紹介文の挿入位置が不正なため対象をスキップします');e.code='PRESENTATION_UNRECOVERABLE';throw e;
 }
 if(!view.state.doc.eq(doc))throw new Error('紹介文の挿入前に本文が変わりました。完成分は保持しました');
 view.dispatch(transaction);
 const inserted=view.state.doc.nodeAt(at);
 if(inserted?.type?.name!=='paragraph'||inserted.textContent!==value)throw new Error('紹介文の挿入後に位置が変化しました。重複防止のため停止しています');
 const contract=contentApi?.layoutContract?.(layout);
 writeRun({...run,presentationTexts:{...(run.presentationTexts||{}),[key]:value},presentationPositions:{...(run.presentationPositions||{}),[key]:at},presentationLayouts:{...(run.presentationLayouts||{}),...(contract?{[key]:contract}:{})},activityTexts:[...(run.activityTexts||[]),value],updatedAt:Date.now()});
 const result={text:value,pos:at,nextPos:at+inserted.nodeSize,layout:contract};
 if(typeof qualityCall==='function')qualityCall('activity',[row,result,inserted.textContent]);return result;
}

function presentationActivityHits(view,run){
 // Treat a manually removed introduction as missing, not as deletion failure.
 const owned=run?.presentationTexts;if(!owned||!Object.keys(owned).length)return null;
 const images=typeof resolveOwnedImageHits==='function'?resolveOwnedImageHits(view):ownedImagesForRun(view,run),blocks=[];
 view.state.doc.forEach((node,pos)=>blocks.push({node,pos}));
 const result=[],used=new Set(),anchor=Math.max(0,Number(run.imageAnchorPos)||0);
 for(const [url,text] of Object.entries(owned)){
  if(!text)continue;
  const image=images.find(hit=>norm(hit.node.attrs?.link)===norm(url));let hit=null;
  if(image){const index=blocks.findIndex(block=>block.pos===image.pos),previous=index>0?blocks[index-1]:null;if(previous?.node.type?.name==='paragraph'&&previous.node.textContent===text&&!used.has(previous.pos))hit=previous;}
  if(!hit){const pos=run.presentationPositions?.[url];if(Number.isInteger(pos)&&pos>=anchor&&pos<view.state.doc.content.size&&!used.has(pos)){const node=view.state.doc.nodeAt(pos);if(node?.type?.name==='paragraph'&&node.textContent===text)hit={node,pos};}}
  if(hit){used.add(hit.pos);result.push(hit)}
 }
 return result;
}

function insertHeadingAt(view,text,pos){
 const type=view.state.schema.nodes.heading;
 if(!type)throw new Error('note見出しノードを取得できません');
 const at=Math.max(0,Math.min(view.state.doc.content.size,Number(pos)||0));
 let node;
 try{node=type.create({level:2},view.state.schema.text(text))}
 catch{node=type.create(null,view.state.schema.text(text))}
 view.dispatch(view.state.tr.insert(at,node));
 const actual=view.state.doc.nodeAt(at);
 if(!actual||actual.type?.name!=='heading'||String(actual.textContent||'')!==text)throw new Error('見出し挿入に失敗しました');
 return{pos:at,nextPos:at+actual.nodeSize}
}
function insertActivityAt(view,row,pos){
 const type=view.state.schema.nodes.paragraph;
 if(!type)throw new Error('note段落を取得できません');
 const at=Math.max(0,Math.min(view.state.doc.content.size,Number(pos)||0));
 const text=activityText(row);
 const small=!row.gallery126&&row.profileLayout!=='compact-v272'&&view.state.schema.marks?.small;
 const marks=small?[small.create()]:[];
 const node=type.create(null,view.state.schema.text(text,marks));
 view.dispatch(view.state.tr.insert(at,node));
 const actual=view.state.doc.nodeAt(at);
 if(!actual||actual.type?.name!=='paragraph'||String(actual.textContent||'')!==text)throw new Error('プロフィールテキスト挿入に失敗しました');
 return{text,pos:at,nextPos:at+actual.nodeSize}
}
function dividerType(view){
 const nodes=view.state.schema.nodes;
 for(const name of ['horizontal_rule','horizontalRule','horizontal-rule','divider','separator','hr'])if(nodes[name])return nodes[name];
 for(const type of Object.values(nodes)){try{const node=type.createAndFill?.();const dom=node&&type.spec?.toDOM?.(node);if(Array.isArray(dom)&&dom[0]==='hr')return type;}catch{}}
 return null;
}
function isDivider(view,node){return !!node&&(node.type===dividerType(view)||node.type?.name==='paragraph'&&node.textContent==='────────────');}
function addDivider(view,hit,row){
 const pos=hit.pos+hit.node.nodeSize,existing=view.state.doc.nodeAt(pos);
 if(isDivider(view,existing))return pos+existing.nodeSize;
 const type=dividerType(view),node=type?(type.createAndFill?.()||type.create()):view.state.schema.nodes.paragraph.create(null,view.state.schema.text('────────────'));
 view.dispatch(view.state.tr.insert(pos,node));
 const run=readRun();if(run)writeRun({...run,dividerUrls:[...new Set([...(run.dividerUrls||[]),row.url])]});
 return pos+node.nodeSize;
}
function hasCardProgress(run){
 return Boolean(run?.rows?.length&&!run.awaitingInsertion&&!run.clearSavePending&&
  (run.pauseStage==='cards'||run.stage==='cards_building'||run.stage==='complete'||run.pendingCard||run.cardKeys?.length||run.cardsCompletedAt));
}
function showHistoryImagesReady(count,confirmed){
 setStatus('画像 '+count+'/'+count+'件｜本文で位置を選んで「② 通知カード」'+(confirmed?'':'｜保存は未確認'));
}
async function restartFixed300(){
 if(!thumbnailEditorAvailable())return;
 if(busy||exportWaiter||coreBusy()){setStatus('実行中です。先に「停止」を押してください',true);return;}
 try{
  await Promise.all([hydrateRunBackup(),hydratePrepBackup()]);
  const options=historyOptions(),run=readRun();
  if(run?.purchasedReview)throw new Error('購入記事紹介の作成中です。「購入記事紹介」の再開を使ってください');
  if(run?.awaitingInsertion){
   if(sameHistorySelection(run,options))return createFixed300();
   throw historySelectionError(null,'保存済みの作成条件が異なります。既存の作成記録を自動で消去しません');
  }
  if(run?.rows?.length){
   if(sameHistorySelection(run,options))return resumeFixed300();
   setStatus('現在の貼り付けの続きは「再開」を押してください',true);
   return;
  }
  return startFixed300(options);
 }catch(error){setStatus('取得停止：'+(error?.message||String(error)),true);}
}
async function resumeFixed300(){
 if(!thumbnailEditorAvailable())return;
 if(busy||exportWaiter||coreBusy()){setStatus('実行中です。先に「停止」を押してください',true);return;}
 try{
  await Promise.all([hydrateRunBackup(),hydratePrepBackup()]);
  const zipRun=readRun();
  if(zipRun?.articleLikesAppend&&!zipRun.clearSavePending){
   if(hasCardProgress(zipRun))return page.__MUMEI_PROFILE_CARD_CREATE_CARDS_AT_TAP__({resume:true});
   if(zipRun.stage==='images_ready'||zipRun.stage==='complete'){setStatus('今回分は貼付済みです。次の分は「極薄を追加・続きから」');return;}
   return page.__MUMEI_PROFILE_CARD_RESUME_CORE_IMAGES__();
  }
  if(zipRun?.preparedArchive&&!zipRun.awaitingInsertion&&!zipRun.clearSavePending){
   if(hasCardProgress(zipRun))return page.__MUMEI_PROFILE_CARD_CREATE_CARDS_AT_TAP__({resume:true});
   return page.__MUMEI_PROFILE_CARD_RESUME_CORE_IMAGES__();
  }
  if(page.__MUMEI_PROFILE_CARD_RESUME_MIXED_TAGS__?.({appendOnly:true}))return;
  if(readRun()?.pendingTagAppend){setStatus('今回追加した画像は0件です。新着の取得は①から始められます');return}
  const view=findView();if(view&&!readRun()?.magazineCardsOnly)await repairTrackedRawFormulas(view);
  const run=readRun();
  if(run?.purchasedReview){setStatus('この保存分は購入記事紹介の専用版で再開してください',true);return;}
  const resumeCards=page.__MUMEI_PROFILE_CARD_CREATE_CARDS_AT_TAP__;
  if(run?.magazineCardsOnly&&typeof resumeCards==='function')return resumeCards({resume:!run.awaitingInsertion,magazineSource:run.sources});
  if(hasCardProgress(run)&&!run.rows.some(summaryNeedsRefresh)&&!galleryNeedsParticipantUpgrade(run)&&typeof resumeCards==='function')return resumeCards({resume:true});
  if(page.__MUMEI_PROFILE_CARD_RESUME_MAGAZINE_MEMBERS__?.())return;
  if(!run?.gallery126&&run?.coreImageRun&&typeof page.__MUMEI_PROFILE_CARD_RESUME_CORE_IMAGES__==='function')return page.__MUMEI_PROFILE_CARD_RESUME_CORE_IMAGES__();
  if(run?.items?.length||run?.rows?.length)return createFixed300();
   if(page.__MUMEI_PROFILE_CARD_RESUME_MIXED_TAGS__?.())return;
  const saved=readPrep();
  if(saved?.articleLikes)return createFixed300(checkpointHistoryOptions(saved));
  const bridge=await historyBridge();
  if(!Array.isArray(bridge?.people)||!bridge.people.length){setStatus('読み込みの続きがありません。「履歴から開始」でスキ履歴を取得してください',true);return;}
  setStatus('読み込みの続きから｜確認済み '+(saved?.rows?.length||0)+'人｜取得できない人は飛ばします');
  return createFixed300(checkpointHistoryOptions(saved,bridge));
 }catch(error){setStatus('読み込み再開停止：'+(error?.message||String(error)),true);}
}
function findHeading(view,text){
 let hit=null;
 view.state.doc.descendants((node,pos)=>{if(!hit&&node.type?.name==='heading'&&String(node.textContent||'')===text)hit={node,pos}});
 return hit
}
function findActivity(view,text,minPos=0){
 let hit=null;
 view.state.doc.descendants((node,pos)=>{
  if(!hit&&pos>=minPos&&node.type?.name==='paragraph'&&String(node.textContent||'')===text)hit={node,pos}
 });
 return hit
}
function recordHeading(text){
 const run=readRun();if(!run)return;
 const list=Array.isArray(run.sectionHeadings)?run.sectionHeadings:[];
 if(!list.includes(text))list.push(text);
 writeRun({...run,sectionHeadings:list,updatedAt:Date.now()})
}
function recordActivity(text){
 const run=readRun();if(!run)return;
 const list=Array.isArray(run.activityTexts)?run.activityTexts:[];
 list.push(text);
 writeRun({...run,activityTexts:list,updatedAt:Date.now()})
}
function recordImage(hit,row){
 const run=readRun()||{version:VERSION,articleKey:editorArticleKey(),items:[],createdAt:Date.now()};
 const record={id:String(hit?.node?.attrs?.id||''),src:String(hit?.node?.attrs?.src||''),url:norm(row.url),creator:String(row.creator||''),at:Date.now()};
 const items=Array.isArray(run.items)?run.items:[];
 const key=item=>String(item.id||'')+'|'+String(item.src||'')+'|'+norm(item.url);
 if(!items.some(item=>key(item)===key(record)))items.push(record);
 writeRun({...run,version:VERSION,articleKey:editorArticleKey(),items,updatedAt:Date.now()})
}
function ownedImages(view){return ownedImagesForRun(view,readRun())}
function ownedImagesForRun(view,run){
 const records=Array.isArray(run?.items)?run.items:[],all=imageNodes(view),owned=new Map();
 for(const record of records){
  const byId=record.id?all.find(x=>String(x.node.attrs?.id||'')===String(record.id)):null;
  if(byId&&norm(byId.node.attrs?.link)===norm(record.url)){owned.set(byId.pos,byId);continue}
  if(record.src){
   const matches=all.filter(x=>String(x.node.attrs?.src||'')===String(record.src)&&norm(x.node.attrs?.link)===norm(record.url));
   if(matches.length===1)owned.set(matches[0].pos,matches[0])
  }
 }
 return[...owned.values()].sort((a,b)=>a.pos-b.pos)
}
function deleteHits(view,hits){
 const unique=[...new Map((hits||[]).map(hit=>[hit.pos,hit])).values()].sort((a,b)=>b.pos-a.pos);
 if(!unique.length)return 0;
 let tr=view.state.tr;
 for(const hit of unique){
  const node=view.state.doc.nodeAt(hit.pos);
  if(node)tr=tr.delete(hit.pos,hit.pos+node.nodeSize)
 }
 view.dispatch(tr);
 return unique.length
}
function removeActivityLines(){
 const view=findView(),run=readRun();
 if(!view||!Array.isArray(run?.activityTexts)||!run.activityTexts.length)return;
 const wanted=new Set(run.activityTexts),hits=[];
 view.state.doc.descendants((node,pos)=>{if(node.type?.name==='paragraph'&&wanted.has(String(node.textContent||'')))hits.push({node,pos})});
 deleteHits(view,hits)
}

function galleryManifest(){
 const manifest=page.__MUMEI_PROFILE_CARD_GALLERY_MANIFEST__;
 const api=page.__MUMEI_PROFILE_CARD_GALLERY__;
 if(!manifest||!api)throw new Error('ハロウィン126人の一覧を読み込めません。最新版へ更新してください');
 api.validateParticipants(manifest.people,126);
 return manifest;
}
function galleryNeedsParticipantUpgrade(run){
 const creators=Array.isArray(run?.rows)?run.rows.filter(row=>!row?.finalMarker):[];
 return Boolean(run?.gallery126&&creators.length===125&&(run.galleryAvailableOnly||creators.every(row=>row.galleryAvailableOnly===true)));
}
function galleryImagePlan(view,run,rows=run.rows){
 const byUrl=new Map(rows.map((row,index)=>[norm(row.url),index])),entries=[],byIndex=new Map();let previous=-1;
 if(byUrl.size!==rows.length)throw new Error('ハロウィン画像のリンクに重複があります');
 const images=ownedImagesForRun(view,run),records=Array.isArray(run.items)?run.items:[];
 if(images.length!==records.length)throw new Error('画像の保存記録と本文の件数が一致しません。欠けた画像を確認してください');
 const upgrade=run.galleryParticipantUpgrade,allowed=new Set(upgrade?.fromCount===125&&Array.isArray(upgrade.addedParticipantUrls)?upgrade.addedParticipantUrls.map(norm).filter(url=>rows.some(row=>norm(row.url)===url&&galleryKnownNoArticle(canonicalUrlname(row)))):[]);
 let expected=0;
 for(const hit of images){
  const index=byUrl.get(norm(hit.node.attrs?.link));
  if(index===undefined||index<=previous||byIndex.has(index))throw new Error('ハロウィン画像の人物・順序が保存記録と一致しません');
  while(expected<index&&allowed.has(norm(rows[expected].url)))expected++;
  if(index!==expected)throw new Error('追加対象以外の画像に不足・順序の変更があります。本文は保持しました');
  expected=index+1;
  const row=rows[index];
  if(String(hit.node.textContent||'').trim()!==row.creator+'さん')throw new Error((index+1)+'人目のキャプションが一致しません');
  const entry={index,row,hit};entries.push(entry);byIndex.set(index,entry);previous=index;
 }
 return{entries,byIndex};
}
function galleryProfileMap(run){
 if(run.galleryProfileTexts&&typeof run.galleryProfileTexts==='object'&&!Array.isArray(run.galleryProfileTexts))return{...run.galleryProfileTexts};
 const rows=(run.rows||[]).filter(row=>!row.finalMarker),saved=run.activityTexts||[];
 if(!Array.isArray(saved)||saved.length>rows.length)throw new Error('プロフィールの保存記録を確認できません');
 return Object.fromEntries(saved.map((text,index)=>[norm(rows[index].url),String(text)]));
}
function recordGalleryActivity(row,text){
 const run=readRun();if(!run?.gallery126)throw new Error('プロフィールの作成記録を確認できません');
 const records=galleryProfileMap(run);records[norm(row.url)]=text;
 writeRun({...run,galleryProfileTexts:records,activityTexts:run.rows.filter(person=>!person.finalMarker&&Object.prototype.hasOwnProperty.call(records,norm(person.url))).map(person=>records[norm(person.url)]),updatedAt:Date.now()});
}
async function upgradeGalleryParticipants(view,run){
 if(!galleryNeedsParticipantUpgrade(run))return run;
 validateGalleryRows(run.rows);assertGalleryTracking(view,run);
 const oldRows=run.rows.filter(row=>!row.finalMarker),oldImages=ownedImagesForRun(view,run);
 completedImagePrefix(run.rows,oldImages);
 if(oldImages.length&&(oldRows.some(row=>!Number.isInteger(row.designIndex)||row.designIndex<0||row.designIndex>=126)||new Set(oldRows.map(row=>row.designIndex)).size!==oldRows.length))throw new Error('既存125人のデザイン記録が一致しません。画像は保持しました');
 const manifest=galleryManifest(),existing=new Map(oldRows.map(row=>[canonicalUrlname(row),row])),beforeDoc=view.state.doc,rows=[];
 for(let index=0;index<manifest.people.length;index++){
  const person=manifest.people[index],old=existing.get(person.urlname.toLowerCase());
  if(old){const{galleryAvailableOnly,gallerySourceIndex,...kept}=old;rows.push({...kept,index:index+1})}
  else rows.push(await prepareGalleryPerson(person,index));
 }
 if(stopRequested)throw new Error('停止しました');
 if(view.state.doc!==beforeDoc&&!view.state.doc.eq?.(beforeDoc))throw new Error('追加の確認中に本文が変更されました。完成分は保持しています。「再開」で照合してください');
 const final=run.rows.at(-1)?.finalMarker?{...run.rows.at(-1),index:127}:null;
 const complete=validateGalleryRows(final?[...rows,final]:rows),profiles=galleryProfileMap(run);
 const addedParticipantUrls=rows.filter(row=>!existing.has(canonicalUrlname(row))).map(row=>row.url);
 const upgraded={...run,rows:complete,count:126,galleryAvailableOnly:false,pendingPeople:[],galleryProfileTexts:profiles,stage:'images_building',galleryParticipantUpgrade:{fromCount:125,headingSourceCount:125,addedParticipantUrls,pendingHeadings:true,previousPauseStage:run.pauseStage||null,preparedAt:new Date().toISOString()},updatedAt:Date.now()};
 writeRun(upgraded);await flushRunBackup();return readRun();
}
function repairGalleryProfileParagraphs(view,run,rows=run.rows,anchors=null){
 if(!run?.gallery126||run.articleKey!==editorArticleKey())throw new Error('この記事のハロウィン作成記録を確認できません');
 const plan=galleryImagePlan(view,run,rows),saved=galleryProfileMap(run),known=new Set(rows.filter(row=>!row.finalMarker).map(row=>norm(row.url)));
 if(Object.keys(saved).some(url=>!known.has(url)))throw new Error('プロフィールの保存記録に別の人物が含まれています');
 const paragraphs=[];
 view.state.doc.descendants((node,pos)=>{if(node.type?.name==='paragraph')paragraphs.push({node,pos})});
 const replacements=[],texts={};let mapping=null;
 // Match both exact saved source and its replacement, so interruption between
 // the native transaction and checkpoint cannot duplicate or lose a profile.
 for(let i=0;i<rows.length;i++){
  const row=rows[i];if(row.finalMarker)continue;
  const url=norm(row.url),own=plan.byIndex.get(i),record=Object.prototype.hasOwnProperty.call(saved,url);
  if(!record){if(own)throw new Error((i+1)+'人目のプロフィール保存記録がありません。本文は保持しました');continue}
  const earlier=plan.entries.filter(entry=>entry.index<i).at(-1),nextImage=plan.entries.find(entry=>entry.index>=i);
  const from=earlier?earlier.hit.pos+earlier.hit.node.nodeSize:Math.max(0,Number(run.imageAnchorPos)||0);
  const to=nextImage?nextImage.hit.pos:view.state.doc.content.size;
  const next=activityText(row),matches=paragraphs.filter(hit=>hit.pos>=from&&hit.pos<to&&(String(hit.node.textContent||'')===saved[url]||String(hit.node.textContent||'')===next));
  if(matches.length!==1)throw new Error((i+1)+'人目のプロフィールを一意に照合できません。手編集と画像は保持しました');
  const hit=matches[0];texts[url]=next;
  if(String(hit.node.textContent||'')!==next)replacements.push({...hit,text:next});
 }
 if(replacements.length){
  let tr=view.state.tr;
  for(const {node,pos,text} of replacements.sort((first,second)=>second.pos-first.pos))tr=tr.replaceWith(pos,pos+node.nodeSize,node.type.create(node.attrs,view.state.schema.text(text),node.marks));
  view.dispatch(tr);mapping=tr.mapping;
 }
 if(mapping&&anchors&&Number.isFinite(Number(anchors.tappedAnchor)))anchors.tappedAnchor=mapping.map(Number(anchors.tappedAnchor),1);
 const hasCardAnchor=run.cardAnchorPos!=null&&run.cardAnchorPos!==''&&Number.isFinite(Number(run.cardAnchorPos));
 writeRun({...run,rows,galleryProfileTexts:texts,activityTexts:rows.filter(row=>!row.finalMarker&&Object.prototype.hasOwnProperty.call(texts,norm(row.url))).map(row=>texts[norm(row.url)]),...(mapping&&hasCardAnchor?{cardAnchorPos:mapping.map(Number(run.cardAnchorPos),1)}:{}),profileLayoutVersion:VERSION,updatedAt:Date.now()});
 return replacements.length;
}
async function repairGalleryProfiles(){
 if(busy||exportWaiter||coreBusy()){setStatus('実行中です。先に「停止」を押してください',true);return;}
 busy=true;stopRequested=false;pauseRequested=false;notifyFixedState();
 try{
  await hydrateRunBackup();
  const run=readRun();
  if(!run?.gallery126)throw new Error('この記事のハロウィン作成記録がありません');
  const view=findView();if(!view)throw new Error('note本文編集欄を取得できません');
  const rows=validateGalleryRows(run.rows);
  assertGalleryTracking(view,run);
  if(stopRequested)throw new Error('停止しました');
  const count=repairGalleryProfileParagraphs(view,run,rows);
  await flushRunBackup();
  if(typeof page.__MUMEI_PROFILE_CARD_SAVE_DRAFT__==='function')await page.__MUMEI_PROFILE_CARD_SAVE_DRAFT__('プロフィール整形 '+count+'件｜下書き保存中…');
  setStatus('プロフィール整形 '+count+'件完了｜画像・通知カードは保持。プレビューを確認してください');
 }catch(error){setStatus('プロフィール整形停止：'+(error?.message||String(error)),true)}
 finally{busy=false;notifyFixedState()}
}
function galleryKnownNoArticle(id,manifest=galleryManifest()){
 return (manifest.pendingPeople||[]).some(person=>String(person.urlname||'').toLowerCase()===id&&person.reason==='NO_PUBLIC_ARTICLE'&&person.noteCount===0);
}
function galleryRowVerified(row,index,manifest=galleryManifest(),outputIndex=index+1){
 if(!row)return false;
 const id=manifest.people[index]?.urlname.toLowerCase(),proof=row.oldestEvidence,key=noteKey(row.url);
 if(row.profileOnly===true){
  const evidence=row.noPublicArticleEvidence,profileUrl='https://note.com/'+id;
  return Boolean(galleryKnownNoArticle(id,manifest)&&row.gallery126&&!row.finalMarker&&row.index===outputIndex&&canonicalUrlname(row)===id&&row.url===profileUrl&&row.actorUrl===profileUrl&&row.key===''&&row.title===''&&row.thumbUrl===''&&row.publishAt===null&&row.articleSelection==='profile-only-confirmed'&&row.oldestVerified===false&&row.oldestEvidence===null&&typeof row.profileText==='string'&&String(row.creator||'').trim()&&evidence&&evidence.creator===id&&evidence.profileUrl===profileUrl&&evidence.noteCount===0&&evidence.contentsTotal===0&&evidence.isLastPage===true&&evidence.source==='note-public-api'&&Number.isFinite(Date.parse(evidence.checkedAt)));
 }
 let owner='';try{const u=new URL(row.url);if(u.origin==='https://note.com'&&!u.username&&!u.password)owner=u.pathname.match(/^\/([^/]+)\/n\/n[a-f0-9]{12}\/?$/i)?.[1]?.toLowerCase()||''}catch{}
 return Boolean(row.gallery126&&!row.finalMarker&&row.index===outputIndex&&canonicalUrlname(row)===id&&owner===id&&key&&row.key===key&&row.articleSelection==='oldest-confirmed'&&row.oldestVerified===true&&proof&&String(proof.creator).toLowerCase()===id&&proof.key===key&&proof.publishAt===row.publishAt&&Number.isFinite(Date.parse(row.publishAt))&&Number.isInteger(proof.terminalPage)&&proof.terminalPage>=1&&Array.isArray(proof.pagesChecked)&&proof.pagesChecked.includes(1)&&proof.pagesChecked.includes(proof.terminalPage+1)&&Number.isFinite(Date.parse(proof.verifiedAt)));
}
function validateGalleryRows(rows){
 const manifest=galleryManifest();
 const final=Array.isArray(rows)&&rows.at(-1)?.finalMarker?rows.at(-1):null;
 const creators=final?rows.slice(0,-1):rows;
 const pending=new Set((manifest.pendingPeople||[]).filter(person=>person.reason==='NO_PUBLIC_ARTICLE'&&person.noteCount===0).map(person=>String(person.urlname).toLowerCase()));
 const available=Array.isArray(creators)&&creators.length===126-pending.size&&pending.size>0&&creators.every(row=>row?.galleryAvailableOnly===true);
 const expected=manifest.people.map((person,index)=>({person,index})).filter(({person})=>!available||!pending.has(person.urlname.toLowerCase()));
 if(!Array.isArray(creators)||creators.length!==expected.length)throw new Error('ハロウィン参加者の一覧に不足があります');
 const keys=new Set();
 creators.forEach((row,index)=>{
  if(!galleryRowVerified(row,expected[index].index,manifest,index+1)||available&&row.gallerySourceIndex!==expected[index].index+1||!row.profileOnly&&keys.has(noteKey(row.url)))throw new Error((index+1)+'人目の最初の記事・人物・順序を確認できません');
  if(!row.profileOnly)keys.add(noteKey(row.url));
 });
 if(final&&(final.gallery126===true||Number(final.index)!==rows.length||canonicalUrlname(final)!=='fuku444'||norm(final.url)!==norm(FINAL_URL)||final.key!==FINAL_KEY||keys.has(FINAL_KEY)))throw new Error('最後の実績の算数の記事・人物・順序を確認できません');
 return rows;
}
async function prepareGalleryPerson(person,index){
 const id=person.urlname.toLowerCase(),creator={...person,urlname:id,likerKey:id,actorUrl:'https://note.com/'+id};
 const [selected,payload]=await Promise.all([
  page.__MUMEI_PROFILE_CARD_GALLERY__.chooseOldestArticle(creator,{requestJSON:xhrJSON,articleFromRaw,stopRequested:()=>stopRequested}).catch(error=>{if(error?.code==='NO_PUBLIC_ARTICLE'&&galleryKnownNoArticle(id))return null;throw error}),
  xhrJSON('https://note.com/api/v2/creators/'+encodeURIComponent(id))
 ]);
 if(stopRequested)throw new Error('停止しました');
 const profile=payload?.data?.creator||payload?.data?.user||payload?.data;
 if(!profile||typeof profile!=='object'||String(profile.urlname||'').toLowerCase()!==id||!String(profile.nickname||profile.name||'').trim()||!['profile','description','bio','introduction','self_introduction','note_intro'].some(key=>Object.prototype.hasOwnProperty.call(profile,key)))throw new Error(id+'さんのプロフィールを確認できません');
 const biography=profile.profile??profile.description??profile.bio??profile.introduction??profile.self_introduction??profile.note_intro??'';
 if(typeof biography!=='string')throw new Error(id+'さんのプロフィール本文の形式を確認できません');
 if(!selected){
  if(profile.noteCount!==0)throw new Error(id+'さんの公開記事数を確認できません');
  const checks=await Promise.all([true,false].map(disabled=>xhrJSON('https://note.com/api/v2/creators/'+encodeURIComponent(id)+'/contents?kind=note&page=1&disabled_pinned='+(disabled?'true':'false')+'&with_notes=false')));
  if(!checks.every(check=>Array.isArray(check?.data?.contents)&&check.data.contents.length===0&&check.data.totalCount===0&&check.data.isLastPage===true))throw new Error(id+'さんの記事なしの確認結果が一致しません');
  const avatar=avatarUrl(profile),profileUrl=creator.actorUrl;
  const result={...creator,index:index+1,creator:String(profile.nickname||profile.name).trim(),url:profileUrl,key:'',title:'',publishAt:null,thumbUrl:'',actorImageUrl:avatar,avatarMissing:!avatar,profileText:biography.replace(/\r\n?/g,'\n').trim(),gallery126:true,profileOnly:true,finalMarker:false,articleSelection:'profile-only-confirmed',oldestVerified:false,oldestEvidence:null,noPublicArticleEvidence:{creator:id,profileUrl,noteCount:0,contentsTotal:0,isLastPage:true,checkedAt:new Date().toISOString(),source:'note-public-api'}};
  return qualityCall('acquired',[result,{target:id,profile}],result);
 }
 let thumb=selected.thumbUrl,thumbnailMissingEvidence=null;
 if(!thumb){
  const p=await xhrJSON('https://note.com/api/v3/notes/'+encodeURIComponent(selected.key));
  const note=p?.data||p||{},owner=note.user?.urlname||note.author?.urlname;
  if(note.key&&note.key!==selected.key||owner&&String(owner).toLowerCase()!==id)throw new Error(id+'さんの記事情報が一致しません');
  thumb=thumbnailUrl(note);
  if(!thumb&&note.key===selected.key&&owner&&String(owner).toLowerCase()===id&&Object.prototype.hasOwnProperty.call(note,'eyecatch')&&(note.eyecatch===null||note.eyecatch==='')){
   thumbnailMissingEvidence={key:selected.key,articleUrl:selected.url,checkedAt:new Date().toISOString(),reason:'The verified article API reports an unconfigured eyecatch'};
  }else if(!thumb)thumb=await articleMetaImage(selected.url);
 }
 if(!thumb&&!thumbnailMissingEvidence)throw new Error(id+'さんの最初の記事サムネイルを確認できません');
 const avatar=avatarUrl(profile)||selected.actorImageUrl||'';
 const result={...selected,index:index+1,urlname:id,likerKey:id,actorUrl:creator.actorUrl,creator:String(profile.nickname||profile.name||person.creator||id).trim(),actorImageUrl:avatar,avatarMissing:!avatar,thumbUrl:thumb||'',articleThumbnailMissing:Boolean(thumbnailMissingEvidence),thumbnailMissingEvidence,profileText:biography.replace(/\r\n?/g,'\n').trim(),gallery126:true,finalMarker:false};
 return qualityCall('acquired',[result,{target:id,profile,selected}],result);
}
async function buildGalleryRows({availableOnly=false}={}){
 const manifest=galleryManifest(),signature=manifest.sourceBlob+'|'+manifest.people.map(person=>person.urlname.toLowerCase()).join('|');
 await galleryStore.hydrate();
 const saved=galleryStore.read();
 const rows=saved?.signature===signature&&Array.isArray(saved.rows)?saved.rows.slice(0,126):Array(126).fill(null);
 while(rows.length<126)rows.push(null);
 for(let i=0;i<rows.length;i++){
  // A not-yet-pasted zero-article snapshot can become outdated. Recheck that
  // one account live; completed runs keep their already selected image/link.
  if(rows[i]?.profileOnly)rows[i]=null;
  if(rows[i]&&!galleryRowVerified(rows[i],i,manifest))rows[i]=null;
  if(!rows[i]&&!manifest.preparedRows?.[i]?.profileOnly&&galleryRowVerified(manifest.preparedRows?.[i],i,manifest))rows[i]=JSON.parse(JSON.stringify(manifest.preparedRows[i]));
 }
 const pending=new Set((manifest.pendingPeople||[]).filter(person=>person.reason==='NO_PUBLIC_ARTICLE'&&person.noteCount===0).map(person=>String(person.urlname).toLowerCase()));
 const missing=rows.map((row,index)=>row?null:index).filter(index=>index!==null);
 for(let offset=0;offset<missing.length;offset+=6){
  if(stopRequested)throw new Error('停止しました');
  const results=await Promise.allSettled(missing.slice(offset,offset+6).map(async index=>{
   const row=await prepareGalleryPerson(manifest.people[index],index);
   rows[index]=row;
   galleryStore.write({signature,rows,updatedAt:Date.now()});await galleryStore.flush();
   setStatus('ハロウィン｜最初の記事・プロフィール '+rows.filter(Boolean).length+'/126人を確認');
   return row;
  }));
  const failed=results.find(result=>result.status==='rejected');
  if(failed)throw failed.reason;
 }
 return validateGalleryRows(rows);
}
function assertGalleryTracking(view,run=readRun()){
 if(!Array.isArray(run?.imageBaselineRecords))throw new Error('貼り付け前の画像記録を確認できません');
 const owned=new Set(ownedImagesForRun(view,run).map(hit=>hit.pos));
 for(const hit of imageNodes(view)){
  if(owned.has(hit.pos))continue;
  const id=String(hit.node.attrs?.id||''),src=String(hit.node.attrs?.src||''),link=norm(hit.node.attrs?.link||'');
  const original=run.imageBaselineRecords.some(record=>id?record.id===id:src&&record.src===src&&norm(record.link||'')===link);
  if(!original)throw new Error('保存記録のない画像を検出しました。二重貼り付けを防ぐため停止しました。本文の直前の画像を確認してください');
 }
}
function reconcileGalleryHeadings(view,run=readRun(),rows=run.rows){
 if(!run?.galleryParticipantUpgrade?.pendingHeadings)return false;
 const plan=galleryImagePlan(view,run,rows);
 if(plan.entries.length!==rows.length)return false;
 const creators=rows.filter(row=>!row.finalMarker),variants=new Map(),hits=[],targets=[];
 for(let block=0;block<Math.ceil(creators.length/10);block++)for(const count of [125,126])variants.set(headingText(block,count),block);
 const lower=Math.max(0,Number(run.imageAnchorPos)||0),upper=plan.entries.at(-1).hit.pos;
 view.state.doc.descendants((node,pos)=>{if(pos>=lower&&pos<upper&&node.type?.name==='heading'&&variants.has(String(node.textContent||'')))hits.push({node,pos,block:variants.get(String(node.textContent))})});
 const exact=new Set();for(const hit of hits){const text=String(hit.node.textContent);if(exact.has(text))throw new Error('移行する見出しが重複しています。本文は保持しました');exact.add(text)}
 for(let block=0;block<Math.ceil(creators.length/10);block++){
  if(!hits.some(hit=>hit.block===block))throw new Error('移行する見出しの保存位置を確認できません。本文は保持しました');
  const index=block*10,entry=plan.byIndex.get(index),previous=plan.entries.filter(item=>item.index<index).at(-1),from=previous?previous.hit.pos+previous.hit.node.nodeSize:lower;
  const profile=findActivity(view,activityText(rows[index]),from);
  if(!profile||profile.pos>=entry.hit.pos)throw new Error('見出しを置くプロフィール位置を確認できません');
  targets.push({pos:profile.pos,text:headingText(block,creators.length)});
 }
 const type=view.state.schema.nodes.heading;if(!type)throw new Error('note見出しノードを取得できません');
 let tr=view.state.tr;
 for(const hit of hits.sort((first,second)=>second.pos-first.pos))tr=tr.delete(hit.pos,hit.pos+hit.node.nodeSize);
 for(const target of targets){let node;try{node=type.create({level:2},view.state.schema.text(target.text))}catch{node=type.create(null,view.state.schema.text(target.text))}tr=tr.insert(tr.mapping.map(target.pos,1),node)}
 view.dispatch(tr);
 const current=readRun()||run,shift=value=>value!=null&&value!==''&&Number.isFinite(Number(value))?tr.mapping.map(Number(value),1):value;
 writeRun({...current,cardAnchorPos:shift(current.cardAnchorPos),pendingCard:current.pendingCard?{...current.pendingCard,pos:shift(current.pendingCard.pos)}:current.pendingCard,sectionHeadings:[...targets.map(target=>target.text),...(findHeading(view,'最後に｜実績の算数')?['最後に｜実績の算数']:[])],galleryParticipantUpgrade:{...current.galleryParticipantUpgrade,pendingHeadings:false,completedAt:new Date().toISOString()},updatedAt:Date.now()});
 return true;
}
function assertGalleryPaste(view,rows){
 validateGalleryRows(rows);
 if(!rows.at(-1)?.finalMarker)throw new Error('最後の実績の算数が未追加です。「続きから」で末尾の画像を完成させてください');
 const creators=rows.slice(0,-1);
 assertGalleryTracking(view);
 const images=ownedImages(view);
 if(completedImagePrefix(rows,images)!==rows.length)throw new Error('本文の極薄画像が'+rows.length+'件そろっていません');
 for(let i=0;i<rows.length;i++){
  const row=rows[i],hit=images[i];
  if(String(hit.node.textContent||'').trim()!==row.creator+'さん')throw new Error((i+1)+'人目のキャプションが一致しません');
  if(!isDivider(view,view.state.doc.nodeAt(hit.pos+hit.node.nodeSize)))throw new Error((i+1)+'人目の区切り線がありません');
  if(row.finalMarker){if(!findHeading(view,'最後に｜実績の算数'))throw new Error('最後の実績の算数の見出しを確認できません');continue;}
  const profile=findActivity(view,activityText(row),i?images[i-1].pos+images[i-1].node.nodeSize:0);
  if(!profile||profile.pos>=hit.pos)throw new Error((i+1)+'人目のプロフィールを確認できません');
  if(i%10===0&&!findHeading(view,headingText(Math.floor(i/10),creators.length)))throw new Error('10人単位の見出しを確認できません');
 }
 if(new Set(creators.map(row=>row.designIndex)).size!==creators.length)throw new Error('デザインに重複があります');
}
function checkPause(){if(pauseRequested)throw Object.assign(new Error('一時停止しました｜途中記録を保存済み。「再開」で続けられます'),{code:'PAUSED'})}
function pauseFix(){
 if(busy||exportWaiter){
  pauseRequested=true;
  if(!nativeImageUploadActive)abortRequests();
  setStatus('一時停止を受付｜通信を中断し、確定済みの1件まで保存します');
 }else if(page.__MUMEI_PROFILE_CARD_PAUSE__?.()!==true){
  setStatus(readRun()?.paused?'一時停止中です｜「再開」で続けられます':'現在は実行していません｜保存済みの続きは「再開」');
 }
 notifyFixedState();
}
let lastPauseGestureAt=-Infinity;
function pausePanelGesture(event){
 const target=event.target?.closest?.('[data-gallery-action="pause"],[data-a="pause"]');
 const panel=document.getElementById(PANEL);
 if(!target||!panel?.contains(target)||target.disabled)return;
 event.preventDefault();event.stopImmediatePropagation();
 const now=Date.now();if(now-lastPauseGestureAt<650)return;
 lastPauseGestureAt=now;pauseFix();
}
async function startGallery126(availableOnly=false){return createFixed300({gallery126:true,galleryAvailableOnly:availableOnly})}
async function resumeGallery126(){
 if(busy||exportWaiter||coreBusy()){setStatus('実行中です。一時停止が完了するまでお待ちください',true);return;}
 await hydrateRunBackup();
 const saved=readRun(),needsParticipant=galleryNeedsParticipantUpgrade(saved);
 if(saved?.pauseStage==='cards'&&!needsParticipant){const resume=page.__MUMEI_PROFILE_CARD_CREATE_CARDS_AT_TAP__;if(typeof resume==='function')return resume();}
 if(!saved?.gallery126&&saved?.coreImageRun&&typeof page.__MUMEI_PROFILE_CARD_RESUME_CORE_IMAGES__==='function')return page.__MUMEI_PROFILE_CARD_RESUME_CORE_IMAGES__();
 return startGallery126(true);
}

function mapGalleryCardAnchorsAfterInsert(snapshot){
 if(!snapshot)return;
 const run=readRun();if(!run?.gallery126||run.articleKey!==snapshot.articleKey)return;
 const delta=snapshot.view.state.doc.content.size-snapshot.docSize;
 if(!delta)return;
 const shift=value=>value!=null&&value!==''&&Number.isFinite(Number(value))&&Number(value)>=snapshot.from?Number(value)+delta:value;
 const cardAnchorPos=shift(run.cardAnchorPos),pendingCard=run.pendingCard?{...run.pendingCard,pos:shift(run.pendingCard.pos)}:run.pendingCard;
 if(cardAnchorPos!==run.cardAnchorPos||pendingCard?.pos!==run.pendingCard?.pos)writeRun({...run,cardAnchorPos,pendingCard,updatedAt:Date.now()});
}

function skipUnusableCreator(view,rows,position,insertPos,reason){
 const row=rows[position],run=readRun();
 if(!run||run.articleKey!==editorArticleKey()||run.gallery126||row?.finalMarker)throw new Error('スキップ対象の保存状態を確認できません');
 const completed=ownedImagesForRun(view,run);
 if(position<completed.length)throw new Error('貼り付け済みのクリエイターは自動削除しません');
 const key=norm(row.url),texts={...(run.presentationTexts||{})},positions={...(run.presentationPositions||{})},layouts={...(run.presentationLayouts||{})};
 const owned=texts[key]||(!row.presentation&&(run.activityTexts||[]).includes(activityText(row))?activityText(row):'');
 let nextPos=insertPos;
 if(owned){
  const matches=[];view.state.doc.forEach((node,at)=>{if(node.type?.name==='paragraph'&&node.textContent===owned)matches.push({node,pos:at})});
  const expected=Number(positions[key]),hit=matches.length===1?matches[0]:null;
  if(hit&&(Number.isFinite(expected)&&expected===hit.pos||hit.pos>=insertPos&&hit.pos-insertPos<=Math.max(512,owned.length+128))){
   const tr=view.state.tr.delete(hit.pos,hit.pos+hit.node.nodeSize);
   nextPos=tr.mapping.map(nextPos,-1);
   view.dispatch(tr);
  }
 }
 delete texts[key];delete positions[key];delete layouts[key];
 const activities=[...(run.activityTexts||[])];
 if(owned){const at=activities.indexOf(owned);if(at>=0)activities.splice(at,1)}
 const nextRows=rows.filter((_,index)=>index!==position).map((item,index)=>({...item,index:index+1}));
 if(nextRows.length<2)throw new Error('スキップ後に貼り付け対象がありません。完成分は保持しています');
 validateFixedRows(nextRows);
 writeRun({...run,rows:nextRows,count:nextRows.length-1,presentationTexts:texts,presentationPositions:positions,presentationLayouts:layouts,activityTexts:activities,imageSkipped:[...(run.imageSkipped||[]),{urlname:row.urlname,likerKey:row.likerKey,reason:String(reason||'プロフィールなし')}],updatedAt:Date.now()});
 return{rows:nextRows,insertPos:nextPos}
}
async function createFixed300(options=null){
 if(busy||exportWaiter||coreBusy()){setStatus('実行中です。先に「停止」を押してください',true);return;}
 busy=true;stopRequested=false;pauseRequested=false;notifyFixedState();
 let pendingAnchorMap=null;
 await keepAwake();
 try{
  await Promise.all([hydrateRunBackup(),hydratePrepBackup()]);
  if(stopRequested)throw new Error('停止しました');
  setStatus('修正版を開始｜実アイコン・記事サムネ・外部プロフィール文を確認中');
  const view=findView();
  if(!view)throw new Error('note本文編集欄を取得できません');
  nativeImageCommand();selectionApi();

  checkPause();
  let existing=readRun();
  if(existing?.clearSavePending){
   if(ownedImages(view).length)throw new Error('削除前の貼り付けが残っています。「今回分を全削除」を押してください');
   existing=page.__MUMEI_PROFILE_CARD_PREPARED_AFTER_DELETION__?.(existing,view)||null;
   writeRun(existing);
  }
  if(existing?.awaitingInsertion&&options&&!options.gallery126&&!sameHistorySelection(existing,options))throw historySelectionError(null,'保存済みの作成条件が異なります。既存の作成記録を自動で消去しません');
  qualityCall('beginBatch',[{run:existing,resume:Boolean(existing?.rows?.length)}]);
  existing=await qualityPrepareRun(existing);
  const summaryOriginalCount=existing?.rows?.length;
  existing=await summaryRepairCompleted(view,existing);
  if(existing?.summaryRebuiltAt&&existing.likesHistoryFix230&&summaryOriginalCount!==existing.rows.length){refreshHistoryHeadings(view,existing.rows.length-1);existing=readRun();}
  contentOptions=existing?.rows?.find(row=>row.presentation)?.presentation||(existing?.rows?.length?null:contentApi?.readOptions?.()||contentOptions);
  const gallery=Boolean(options?.gallery126||existing?.gallery126);
  const availableOnly=false;
  if(gallery&&!editorArticleKey())throw new Error('記事の保存先を確認できません。下書きを保存して編集画面を開き直してください');
  if(gallery&&existing&&!existing.gallery126)throw new Error('別の作成分が保存されています。先に「最初に戻る」で整理してください');
  if(existing?.articleKey&&existing.articleKey!==editorArticleKey())throw new Error('別の記事の保存記録です');
  const initialAnchor=gallery&&!existing?cardAnchorFromSelection(view):null,initialDoc=view.state.doc;
  if(existing&&!existing.likesHistoryFix230&&!existing.gallery126){
   setStatus('保存済みの画像・プロフィールと途中記録を照合中｜貼り付けは保持');
   existing=await recoverCompatibleRun(view,existing);
   writeRun(existing);await flushRunBackup();
  }
  if(gallery&&galleryNeedsParticipantUpgrade(existing))existing=await upgradeGalleryParticipants(view,existing);

  const requested=gallery?{mode:'number',count:126,target:126}:existing?.likesHistoryFix230?historyOptions(existing):(options||historyOptions());
  let rows;
  if(existing?.gallery126)rows=validateGalleryRows(existing.rows);
  else if(gallery)rows=await buildGalleryRows({availableOnly});
  else if(existing?.likesHistoryFix230)rows=validateFixedRows(existing.rows);
  else{
   if(requested.articleLikesDirect)await prepareArticleLikers(requested);
   else if(readPrep()?.articleLikes){writePrep(null);await flushPrepBackup();}
   const creators=await buildRows(requested.target,requested);
   const finalRow=await enrichFinal(creators.length+1);
   rows=validateFixedRows([...creators,finalRow])
  }
  if(!gallery)rows=excludePendingCreatorRows(rows,existing||{});
  if(gallery&&!rows.at(-1)?.finalMarker){
   const finalRow=await enrichFinal(rows.length+1);
   if(stopRequested)throw new Error('停止しました');
   if(!mediaUrl(finalRow.thumbUrl))throw new Error('最後の実績の算数のサムネイルを取得できません。完成分は保持しています。「続きから」で再取得してください');
   rows=validateGalleryRows([...rows,{...finalRow,urlname:'fuku444',finalMarker:true,gallery126:false,index:rows.length+1,designIndex:0}]);
  }
  checkPause();
  rows=await summaryRefreshRows(rows,existing?.items?.length||0);
  rows=assignDesigns(rows);
  if(!gallery&&!existing?.likesHistoryFix230)rows=compactHistoryRows(rows);
  if(gallery&&existing?.gallery126){assertGalleryTracking(view,existing);repairGalleryProfileParagraphs(view,existing,rows);await flushRunBackup();existing=readRun();}
  const galleryCount=gallery?rows.length-1:0;

  let run=readRun();
  if(!gallery&&run?.likesHistoryFix230&&!run.awaitingInsertion){
   const images=ownedImagesForRun(view,run);
   if(completedImagePrefix(rows,images,run)===rows.length){
    if(!hasCardProgress(run)&&run.stage!=='images_ready'){
     writeRun({...run,stage:'images_ready',paused:false,pauseStage:null,imagesCompletedAt:run.imagesCompletedAt||Date.now(),updatedAt:Date.now()});
     await flushRunBackup();
    }
    showHistoryImagesReady(rows.length,run.draftSaveState==='confirmed');
    return;
   }
  }
  if(!run?.likesHistoryFix230&&!run?.gallery126){
   if(gallery&&view.state.doc!==initialDoc&&!view.state.doc.eq?.(initialDoc))throw new Error('読み込み中に本文が変更されました。本文位置を選んで「126人の続き」を押してください');
   run={
    version:VERSION,articleKey:editorArticleKey(),items:[],cardKeys:[],sectionHeadings:[],activityTexts:[],rows,
    contentBaselineNodes:originalTextBlocks(view),
    cardBaselineKeys:embedNodes(view).map(cardKey).filter(Boolean),
    cardBaselineNodes:gallery?embedNodes(view).map(hit=>({key:cardKey(hit),src:String(hit.node.attrs?.src||''),json:hit.node.toJSON?.()||null})):[],
    imageBaselineRecords:imageNodes(view).map(hit=>({id:String(hit.node.attrs?.id||''),src:String(hit.node.attrs?.src||''),link:String(hit.node.attrs?.link||'')})),
    createdAt:Date.now(),stage:'images_building',likesHistory:!gallery,likesHistoryFix230:!gallery,gallery126:gallery,galleryAvailableOnly:false,pendingPeople:[],...(gallery?{galleryProfileTexts:{}}:{}),
    imageAnchorPos:gallery?initialAnchor:cardAnchorFromSelection(view),sources:gallery?galleryManifest().source:'スキ履歴（読み取りのみ）',mode:requested.mode,count:gallery?galleryCount:rows.length-1,historyRequestedCount:!gallery&&requested.mode==='number'?requested.count:null,historyFilter:!gallery?requested.historyFilter||null:null,articleLikesDirect:!gallery&&requested.articleLikesDirect===true,choice:gallery?'oldest':historyArticleChoice(requested.choice)
   };
   writeRun(run)
  }else{
   if(run.awaitingInsertion){
    run={...run,awaitingInsertion:false,imageAnchorPos:cardAnchorFromSelection(view),contentBaselineNodes:originalTextBlocks(view),
     cardBaselineKeys:embedNodes(view).map(cardKey).filter(Boolean),
     imageBaselineRecords:imageNodes(view).map(hit=>({id:String(hit.node.attrs?.id||''),src:String(hit.node.attrs?.src||''),link:String(hit.node.attrs?.link||'')}))};
   }
   run={...run,rows,count:gallery?galleryCount:rows.length-1,stage:'images_building',paused:false,pauseStage:null,updatedAt:Date.now()};
   writeRun(run)
  }
  await flushRunBackup();

  if(gallery)assertGalleryTracking(view,run);
  validateContinuousImageIds(view,run?.items);
  let doneImages=ownedImages(view);
  let done=gallery?galleryImagePlan(view,run,rows).entries.length:completedImagePrefix(rows,doneImages);
  if(gallery&&done){
   // An interrupted transaction may have recorded its image immediately
   // before the following divider. Repair that boundary before moving on.
   for(const entry of galleryImagePlan(view,readRun()||run,rows).entries){
    const hit=galleryImagePlan(view,readRun()||run,rows).byIndex.get(entry.index).hit;
    if(!isDivider(view,view.state.doc.nodeAt(hit.pos+hit.node.nodeSize)))addDivider(view,hit,entry.row);
   }
   const current=readRun()||run;
   writeRun({...current,dividerUrls:[...new Set([...(current.dividerUrls||[]),...galleryImagePlan(view,current,rows).entries.map(entry=>entry.row.url)])],updatedAt:Date.now()});
   await flushRunBackup();doneImages=ownedImages(view);
  }
  const lastCompleted=doneImages.at(-1);
  let insertPos=done&&lastCompleted?lastCompleted.pos+lastCompleted.node.nodeSize:done?cardAnchorFromSelection(view):Number(run.imageAnchorPos);
  if(!Number.isFinite(insertPos))insertPos=cardAnchorFromSelection(view);
  const nextNode=view.state.doc.nodeAt(insertPos);if(done&&isDivider(view,nextNode))insertPos+=nextNode.nodeSize;

  setStatus((gallery?'ハロウィン'+galleryCount+'人'+(availableOnly?'・記事待ち1人':''):'極薄')+'｜'+done+'/'+rows.length+'件済み。続きから貼り付け');
  // Prepare one next PNG while the current native upload finishes. Only one
  // image upload is ever in flight; rejected prefetches are consumed in order.
  let prepared=null;
  const prepareNext=index=>({index,promise:Promise.resolve().then(()=>makeFile(rows[index])).then(file=>({file}),error=>({error}))});
  for(let i=gallery?0:done;i<rows.length;i++){
   checkPause();
   if(stopRequested)throw new Error('停止しました');
   const row=rows[i];
   if(!gallery&&!row.finalMarker&&row.presentation?.content==='profile'&&!String(row.profileText||'').trim()){
    const skipped=skipUnusableCreator(view,rows,i,insertPos,'プロフィール未設定');
    rows=skipped.rows;insertPos=skipped.insertPos;run=readRun()||run;
    const mapping=refreshHistoryHeadings(view,rows.length-1);
    if(mapping)insertPos=mapping.map(insertPos);
    setStatus(row.creator+'さん：プロフィールなし→スキップ｜次へ進みます');
    await flushRunBackup();i--;continue;
   }
   assertCreatorAllowed(row);
   await qualityGate(row,null,'images');
   if(gallery){
    const imagePlan=galleryImagePlan(view,readRun()||run,rows);
    if(imagePlan.byIndex.has(i))continue;
    const previous=imagePlan.entries.filter(entry=>entry.index<i).at(-1);
    insertPos=previous?previous.hit.pos+previous.hit.node.nodeSize:Number((readRun()||run).imageAnchorPos);
    if(!Number.isFinite(insertPos))throw new Error('追加する画像の本文位置を確認できません');
    const divider=view.state.doc.nodeAt(insertPos);if(previous&&isDivider(view,divider))insertPos+=divider.nodeSize;
   }
   setStatus('画像確認｜'+(i+1)+'/'+rows.length+'｜'+row.creator);
   let file;
   try{
    if(gallery){const result=await(prepared?.index===i?prepared:prepareNext(i)).promise;if(result.error)throw result.error;file=result.file;}
    else file=await makeFile(row);
   }catch(error){
    if(stopRequested||/停止しました|手動停止/.test(String(error?.message||error)))throw new Error('停止しました');
    if(gallery||row.finalMarker||error?.code!=='ASSET_UNAVAILABLE')throw error;
    setStatus(row.creator+'さんの画像を取得できないため除外｜次の候補を補充中');
    const nextRows=validateFixedRows(await replaceUnavailableCreator(rows,i,error,run.mode));
    completedImagePrefix(nextRows,ownedImages(view));
    rows=nextRows;
    run=readRun()||run;
    writeRun({...run,version:VERSION,rows,count:rows.length-1,imageSkipped:[...(run.imageSkipped||[]),{urlname:row.urlname,likerKey:row.likerKey,reason:error.message}],updatedAt:Date.now()});
    if(run.mode==='all'){
     const mapping=refreshHistoryHeadings(view,rows.length-1);
     if(mapping)insertPos=mapping.map(insertPos);
    }
    await flushRunBackup();
    i--;continue;
   }
   if(stopRequested)throw new Error('停止しました');
   await qualityGate(row,file,'images');

   checkPause();
   if(gallery)pendingAnchorMap={view,from:insertPos,docSize:view.state.doc.content.size,articleKey:editorArticleKey()};
   if(row.finalMarker){
    const text='最後に｜実績の算数';
    const existingHeading=findHeading(view,text);
    if(existingHeading&&existingHeading.pos>=insertPos)insertPos=existingHeading.pos+existingHeading.node.nodeSize;
    else if(!existingHeading){const h=insertHeadingAt(view,text,insertPos);insertPos=h.nextPos;recordHeading(text)}
   }else if(i%10===0){
    const text=headingText(Math.floor(i/10),gallery?galleryCount:rows.length-1);
    const existingHeading=findHeading(view,text);
    if(existingHeading&&existingHeading.pos>=insertPos)insertPos=existingHeading.pos+existingHeading.node.nodeSize;
    else if(!existingHeading){const h=insertHeadingAt(view,text,insertPos);insertPos=h.nextPos;recordHeading(text)}
   }

   if(!row.finalMarker&&row.presentation){
    try{insertPos=insertPresentationAt(view,row,insertPos).nextPos}
    catch(error){
     if(gallery||historySelectionLocked(row,run)||error?.code!=='PRESENTATION_UNRECOVERABLE')throw error;
     const skipped=skipUnusableCreator(view,rows,i,insertPos,error.message);
     rows=skipped.rows;insertPos=skipped.insertPos;run=readRun()||run;
     const mapping=refreshHistoryHeadings(view,rows.length-1);
     if(mapping)insertPos=mapping.map(insertPos);
     setStatus(row.creator+'さん：紹介文を確認できないためスキップ｜次へ');
     await flushRunBackup();i--;continue;
    }
   }else if(!row.finalMarker&&contentOptions?.content&&contentOptions.content!=='name'){
    const text=activityText(row);
    const existingActivity=findActivity(view,text,insertPos);
    if(existingActivity&&existingActivity.pos>=insertPos){insertPos=existingActivity.pos+existingActivity.node.nodeSize;if(gallery)recordGalleryActivity(row,text)}
    else if(!existingActivity){const a=insertActivityAt(view,row,insertPos);insertPos=a.nextPos;if(gallery)recordGalleryActivity(row,a.text);else recordActivity(a.text)}
   }

   setStatus('修正版｜'+(i+1)+'/'+rows.length+'｜'+row.creator+'｜アイコン＋サムネ');
   if(stopRequested)throw new Error('停止しました');
   if(gallery&&i+1<rows.length){const imagePlan=galleryImagePlan(view,readRun()||run,rows),next=rows.findIndex((person,index)=>index>i&&!imagePlan.byIndex.has(index));if(next>=0)prepared=prepareNext(next)}
   const made=await uploadOne(view,row,file,insertPos);
   insertPos=made.nextPos;
   recordImage(made.hit,row);
   insertPos=addDivider(view,made.hit,row);
   mapGalleryCardAnchorsAfterInsert(pendingAnchorMap);pendingAnchorMap=null;
   await flushRunBackup();
   checkPause();
   if(i+1<rows.length)await sleep(gallery?20:IMAGE_GAP)
  }

  if(gallery){reconcileGalleryHeadings(view,readRun()||run,rows);assertGalleryPaste(view,rows)}
  run=readRun()||run;
  if(!gallery&&completedImagePrefix(rows,ownedImagesForRun(view,run),run)!==rows.length)throw new Error('貼り付け済み画像を本文で確認できません。今ある画像は保持しました');
  writeRun({...run,stage:'images_ready',paused:false,pauseStage:null,rows,imagesCompletedAt:Date.now(),updatedAt:Date.now()});
  summarySyncCardAnchor(view);
  await flushRunBackup();
  const saved=await page.__MUMEI_PROFILE_CARD_SAVE_DRAFT__?.('画像 '+rows.length+'/'+rows.length+'件｜下書き保存中…');
  showHistoryImagesReady(rows.length,saved===true||saved?.confirmed===true);
 }catch(error){
  if(pendingAnchorMap){mapGalleryCardAnchorsAfterInsert(pendingAnchorMap);await flushRunBackup();}
  let pauseNotice='';
  if(error?.code==='PAUSED'){
   const saved=readRun();
   if(saved){
    writeRun({...saved,paused:true,pauseStage:'images',pausedAt:Date.now()});
    try{
     await flushRunBackup();
     const result=await page.__MUMEI_PROFILE_CARD_SAVE_DRAFT__?.('一時停止｜完成分の下書き保存中…');
     if(result?.confirmed===false)pauseNotice='｜下書き保存の完了は画面で確認してください';
    }catch(saveError){pauseNotice='｜下書き保存を確認してください：'+(saveError?.message||String(saveError))}
   }
  }
  setStatus(error?.code==='PAUSED'||pauseRequested&&!stopRequested?'一時停止｜完成分を保持。再開で続きから'+pauseNotice:'修正版停止：'+(error?.message||String(error)),error?.code!=='PAUSED'&&!pauseRequested)
 }finally{busy=false;notifyFixedState();await releaseAwake()}
}
function stopFix(){
 pauseRequested=false;
 if(exportWaiter){const waiting=exportWaiter;exportWaiter=null;clearTimeout(waiting.timer);try{waiting.popup.close()}catch{}waiting.reject(new Error('停止しました'));}
 stopRequested=true;
 notifyFixedState();
 abortRequests();
 setStatus('修正版を停止しました｜完成分は保持')
}

const panelBindings=new WeakMap();

// Purchase introductions are a separate, explicit input flow. They never scan
// likes, profiles or another account's articles and never add a final entry.
function bindPanelAction(control,key,listener,options){
 if(!control)return;
 let keys=panelBindings.get(control);if(!keys){keys=new Set();panelBindings.set(control,keys)}
 if(keys.has(key))return;keys.add(key);control.addEventListener(key.split(':')[0],listener,options);
}
function patchPanel(){
 const panel=document.getElementById(PANEL),body=panel?.querySelector('.body');
 if(!panel||!body)return false;
 let detail=panel.querySelector('details[data-like300]');
 if(!detail){
  detail=document.createElement('details');detail.dataset.like300='';
  detail.innerHTML='<summary>＋ 自分のスキ履歴</summary><div class="hint"></div><div class="special-actions"><button type="button" data-a="like300-images">履歴から開始</button></div>';
  const tools=body.querySelector('.tools');if(tools)tools.before(detail);else body.append(detail);
 }
 const imagePhase=panel.querySelector('[data-a="images"]')?.parentElement||body;
 let cardsControl=panel.querySelector('[data-a="cards"]');
 if(!cardsControl){cardsControl=document.createElement('button');cardsControl.dataset.a='cards';cardsControl.textContent='② 通知カード';imagePhase.append(cardsControl);}
 let resumePhase=panel.querySelector('[data-a="pause"]')?.parentElement||panel.querySelector('[data-a="resume"]')?.parentElement;
 if(!resumePhase){resumePhase=document.createElement('div');resumePhase.className='phase';imagePhase.after(resumePhase);}
 for(const [action,label] of [['resume','再開'],['pause','一時停止']])if(!panel.querySelector('[data-a="'+action+'"]')){
  const button=document.createElement('button');button.dataset.a=action;button.textContent=label;resumePhase.append(button);
 }
 // Old destructive "start over" duplicates deletion; remove it from UI.
 panel.querySelector('[data-fresh-phase]')?.remove();
 panel.querySelector('[data-gallery126]')?.remove();
 const title=panel.querySelector('.title');if(title&&title.textContent!=='極薄サム v'+VERSION)title.textContent='極薄サム v'+VERSION;
 const summary=detail.querySelector('summary');if(summary&&summary.textContent!=='＋ 自分のスキ履歴')summary.textContent='＋ 自分のスキ履歴';
 patchHistoryFilterPanel(panel,detail);
 const hint=detail.querySelector('.hint'),selectedChoice=panel.querySelector('button[data-choice].on')?.textContent||'最新';
 const hintText='同じ人は1回｜'+selectedChoice+'を紹介｜実績1件を追加';
 if(hint&&hint.textContent!==hintText)hint.textContent=hintText;
 for(const button of panel.querySelectorAll('button[data-choice]'))bindPanelAction(button,'click:history-choice',()=>{
  if(hint)hint.textContent='同じ人は1回｜'+button.textContent+'を紹介｜実績1件を追加';
 });
 // Count is controlled in the main panel.
 detail.querySelector('[data-a="like200-preset"]')?.remove();
 const oldButton=detail.querySelector('[data-a="like300-images"],[data-a="like300-fixed"]');
 if(oldButton&&!panelBindings.get(oldButton)?.has('click:history')){
  const button=oldButton.cloneNode(true);button.dataset.a='like300-fixed';button.textContent='履歴から開始';button.style.background='#176b54';button.style.borderColor='#5bd7a7';oldButton.replaceWith(button);
  bindPanelAction(button,'click:history',event=>{event.preventDefault();void restartFixed300()});
 }
 const resume=panel.querySelector('[data-a="resume"]');
 bindPanelAction(resume,'click:resume',event=>{
  event.preventDefault();
  const run=readRun();
  if(!busy&&!exportWaiter&&!coreBusy()&&run?.preparedArchive&&!hasCardProgress(run)&&!run.clearSavePending&&page.__MUMEI_PROFILE_CARD_PICK_RESUME_ZIP__?.(run))return;
  void resumeFixed300();
 });
 const cards=panel.querySelector('[data-a="cards"]');
 if(cards){
  if(cards.textContent!=='② 通知カード')cards.textContent='② 通知カード';
  if(!panelBindings.get(cards)?.has('click:cards'))bindPanelAction(cards,'click:cards',event=>{
   const create=page.__MUMEI_PROFILE_CARD_CREATE_CARDS_AT_TAP__;if(typeof create!=='function')return;
   event.preventDefault();event.stopImmediatePropagation();void create();
  },{capture:true});
 }
 let audit=detail.querySelector('[data-a="check-duplicates"]');
 if(!audit){audit=document.createElement('button');audit.dataset.a='check-duplicates';audit.textContent='重複確認';(detail.querySelector('.special-actions')||detail).appendChild(audit);}
 bindPanelAction(audit,'click:audit',event=>{event.preventDefault();const check=page.__MUMEI_PROFILE_CARD_AUDIT_DUPLICATES__;if(typeof check==='function')void check()});
 const deleteCards=panel.querySelector('[data-a="delete"]');
 bindPanelAction(deleteCards,'click:delete',event=>{
  const remove=page.__MUMEI_PROFILE_CARD_DELETE_CARDS__;if(typeof remove!=='function')return;
  event.preventDefault();event.stopImmediatePropagation();void remove();
 },{capture:true});
 panel.querySelectorAll('button').forEach(button=>button.type='button');
 const stop=panel.querySelector('[data-a="stop"]');bindPanelAction(stop,'pointerdown:stop',()=>stopFix(),{capture:true});bindPanelAction(stop,'touchstart:stop',()=>stopFix(),{capture:true,passive:true});
 return true;
}

// BEGIN READ-ONLY QUALITY ADAPTERS (validated pre-write holds; no automatic edits)
const quality=page.__MUMEI_PROFILE_CARD_QUALITY__;
function qualityCall(method,args,fallback){try{return quality?.[method]?.(...args)??fallback}catch{try{quality?.failed?.()}catch{}return fallback}}
function qualityAvailable(){return page.__MUMEI_PROFILE_CARD_QUALITY__===quality&&typeof quality?.preflight==='function'&&qualityCall('enabled',[],false)===true}
function qualityIdentity(row){return{account:String(row?.urlname||'').trim().toLowerCase(),key:String(row?.key||'').toLowerCase(),url:String(row?.url||'')}}
function qualityRecordedReasons(row){
 const value=row?.qualitySourceIssue;if(value?.version!==1||!Array.isArray(value.reasons))return[];
 const validTag=name=>typeof name==='string'&&name.length>0&&Array.from(name).length<=100&&name===name.trim().replace(/^[#＃]+/u,'').normalize('NFC').trim()&&!/[\u0000-\u001f\u007f]/u.test(name);
 const sourceCodes=new Set(['ROW_ACCOUNT','URL_ACCOUNT','URL_ARTICLE','ARTICLE_ACCOUNT','ARTICLE_KEY','ORIGINAL_URL_ACCOUNT','ORIGINAL_URL_ARTICLE','PROFILE_ACCOUNT','PROFILE_REQUEST','PRESENTATION_ACCOUNT','PRESENTATION_URL_ACCOUNT','PRESENTATION_ARTICLE','PRESENTATION_URL_ARTICLE','LEGACY_FILE_ACCOUNT','LEGACY_FILE_ARTICLE']);
 return value.reasons.filter(reason=>reason?.code==='TAG_SCOPE'?validTag(reason.expected)&&Array.isArray(reason.actual)&&reason.actual.length<=50&&reason.actual.every(validTag)&&!reason.actual.includes(reason.expected)&&/^n[a-f0-9]{12}$/.test(reason.articleKey)&&String(row.key||'').toLowerCase()===reason.articleKey:sourceCodes.has(reason?.code)&&reason.expected!==reason.actual&&[reason.expected,reason.actual].every(id=>typeof id==='string'&&(reason.code.endsWith('ARTICLE')||reason.code==='ARTICLE_KEY'?/^n[a-f0-9]{12}$/.test(id):/^[a-z0-9_-]+$/.test(id))));
}
function qualityHoldApplies(run){const hold=run?.qualityHold;return !!hold&&hold.runId===run.createdAt&&hold.articleKey===run.articleKey&&run.articleKey===editorArticleKey()}
function qualityHoldError(hold,note=''){
 const reason=(hold.reasons||[]).map(item=>item.code==='TAG_SCOPE'?item.code+' #'+item.expected+' / '+(item.actual?.length?item.actual.map(tag=>'#'+tag).join('、'):'タグなし'):item.code+' '+item.expected+' / '+item.actual).join('、');
 return Object.assign(new Error('品質保留：'+(hold.identity?.account||'対象')+'｜'+reason+'。順序と完成分は保持。「再開」でこの一件を再確認します'+note),{code:'QUALITY_HOLD',qualityHold:hold});
}
async function qualityBlock(hold){
 const run=readRun();
 if(!run||run.articleKey!==editorArticleKey()||hold.runId!==run.createdAt||hold.articleKey!==run.articleKey)throw qualityHoldError(hold,'｜作成記録が変わったため元の記録は書き換えません');
 const previous=run.qualityHold&&qualityHoldApplies(run)?run.qualityHold:null;
 const upgraded=previous?.kind==='file'&&hold.kind==='source'&&JSON.stringify(previous.identity)===JSON.stringify(hold.identity);
 const retained=upgraded?{...hold,reasons:[...previous.reasons,...hold.reasons]}:previous||hold;
 const checkpoint={...run,qualityHold:retained,stage:retained.phase==='cards'?'cards_building':'images_building',updatedAt:Date.now()};
 delete checkpoint.cardsCompletedAt;if(retained.phase==='images')delete checkpoint.imagesCompletedAt;
 writeRun(checkpoint);
 let note='';try{await page.__MUMEI_PROFILE_CARD_RUN_STORE__?.flush?.()}catch{note='｜途中記録の保存を確認できません。現在の保留は維持しています'}
 qualityCall('held',[retained]);
 throw qualityHoldError(retained,note);
}
async function qualityPrepareRun(run){
 run=await qualityMigrateKnown(run);
 if(!run?.qualityHold)return run;
 if(!qualityHoldApplies(run)){const {qualityHold:old,...retained}=run;writeRun(retained);await page.__MUMEI_PROFILE_CARD_RUN_STORE__?.flush?.();return readRun()}
 if(!qualityAvailable())return await qualityBlock(run.qualityHold);
 return await qualityRetryHeldRun(run);
}
async function qualityMigrateKnown(run){
 if(!Array.isArray(run?.rows)||run.articleKey!==editorArticleKey())return run;
 const diagnoses=qualityCall('knownDiagnoses',[run],[]);if(!Array.isArray(diagnoses)||!diagnoses.length)return run;
 let changed=false;const rows=run.rows.map(row=>{
  const identity=qualityIdentity(row),diagnosis=diagnoses.find(item=>JSON.stringify(item.identity)===JSON.stringify(identity));
  if(!diagnosis)return row;
  const reasons=[...qualityRecordedReasons(row),...diagnosis.reasons],unique=[...new Map(reasons.map(reason=>[JSON.stringify(reason),reason])).values()];
  if(JSON.stringify(unique)===JSON.stringify(row.qualitySourceIssue?.reasons))return row;
  changed=true;return{...row,qualitySourceIssue:{version:1,reasons:unique}};
 });
 if(!changed)return run;
 writeRun({...run,rows});await page.__MUMEI_PROFILE_CARD_RUN_STORE__?.flush?.();return readRun();
}
async function qualityGate(row,file=null,phase='images'){
 let run=readRun();
 historyAssertSelection(row,run,phase);
 if(run?.qualityHold&&!qualityHoldApplies(run)){run=await qualityPrepareRun(run)}
 const known=qualityHoldApplies(run)?run.qualityHold:null,identity=qualityIdentity(row);
 if(known){
  const same=JSON.stringify(known.identity)===JSON.stringify(identity);
  if(!same||known.phase!==phase||known.kind!=='file'||!qualityAvailable())return await qualityBlock(known);
 }
 const recorded=[...qualityRecordedReasons(row),...qualityCall('knownDiagnosis',[row,run],[])];
 const verdict=recorded.length?{hold:true,kind:'source',reasons:recorded}:qualityCall('preflight',[row,{file,phase}],null);
 if(verdict?.hold){
  const index=Array.isArray(run?.rows)?run.rows.findIndex(item=>JSON.stringify(qualityIdentity(item))===JSON.stringify(identity)):-1;
  const hold={version:1,kind:verdict.kind,phase,index,identity,runId:run?.createdAt,articleKey:editorArticleKey(),reasons:verdict.reasons,at:Date.now()};
  return await qualityBlock(hold);
 }
 if(known&&file){
  if(qualityCall('hasVerifiedFileIdentity',[row,file],false)!==true)return await qualityBlock(known);
  const current=readRun();if(!qualityHoldApplies(current)||JSON.stringify(current.qualityHold)!==JSON.stringify(known))throw qualityHoldError(known,'｜再確認中に作成記録が変わりました');
  const {qualityHold:resolved,...retained}=current;
  try{writeRun(retained);await page.__MUMEI_PROFILE_CARD_RUN_STORE__?.flush?.();qualityCall('resolved',[row,known])}
  catch{writeRun(current);return await qualityBlock(known)}
 }
}
const originalArticleFromRaw=articleFromRaw;
articleFromRaw=function(raw,creator={}){const row=originalArticleFromRaw(raw,creator);return qualityCall('rawRow',[row,raw,creator],row)};
const originalMakeFile=makeFile;
makeFile=async function(row){const file=await originalMakeFile(row);return qualityCall('generated',[row,file],file)};
const originalUploadOne=uploadOne;
uploadOne=async function(view,row,file,pos){await qualityGate(row,file,'images');qualityCall('beforePaste',[row,file]);const result=await originalUploadOne(view,row,file,pos);qualityCall('pasted',[row,file,result]);qualityCall('presentationPasted',[row,view,result?.hit]);return result};
if(typeof insertPresentationAt==='function'){
 const qualityOriginalInsertPresentationAt=insertPresentationAt;
 insertPresentationAt=function(view,row,pos){const result=qualityOriginalInsertPresentationAt(view,row,pos);qualityCall('presentationAt',[row,view,result]);return result};
}
// END READ-ONLY QUALITY ADAPTERS

async function qualityRetryHeldRun(run){
 const hold=run?.qualityHold;
 if(!hold)return run;
 // A swapped generated File is resolved by regeneration and the file gate.
 // It must never trigger article/profile requests.
 if(hold.kind==='file')return run;
 const runId=run.createdAt,articleKey=run.articleKey,holdJSON=JSON.stringify(hold);
 const stale=()=>{throw Object.assign(new Error('品質保留の再確認中に作成記録が変わりました。本文と現在の途中記録は保持しています'),{code:'QUALITY_HOLD',hold,qualityHold:hold})};
 const blocked=()=>{
  const current=readRun();
  if(!current||current.articleKey!==editorArticleKey()||current.articleKey!==articleKey||current.createdAt!==runId||JSON.stringify(current.qualityHold)!==holdJSON)return stale();
  return qualityBlock(hold);
 };
 if(hold.kind!=='source'||hold.phase!=='images'||qualityCall('enabled',[],false)!==true)return await blocked();
 const account=value=>/^[a-z0-9_-]+$/i.test(String(value||'').trim())?String(value).trim().toLowerCase():'';
 const noteIdentity=value=>{
  try{
   const url=new URL(String(value||''));
   if(url.protocol!=='https:'||!['note.com','www.note.com'].includes(url.hostname)||url.username||url.password)return null;
   const match=url.pathname.match(/^\/([a-z0-9_-]+)(?:\/n\/(n[a-f0-9]{12}))?\/?$/i);
   return match?{account:account(match[1]),key:String(match[2]||'').toLowerCase()}:null;
  }catch{return null}
 };
 const rowIdentity=row=>({account:account(row?.urlname),key:String(row?.key||'').toLowerCase(),url:noteIdentity(row?.url)});
 const sameIdentity=(first,second)=>Boolean(first&&second&&first.account===second.account&&first.key===second.key);
 const expected={account:account(hold.identity?.account),key:String(hold.identity?.key||'').toLowerCase(),url:noteIdentity(hold.identity?.url)};
 const matches=row=>{const actual=rowIdentity(row);return actual.account===expected.account&&actual.key===expected.key&&sameIdentity(actual.url,expected.url)};
 const itemsContain=(saved,row)=>{const wanted=noteIdentity(row.url);return !wanted||(saved.items||[]).some(item=>sameIdentity(noteIdentity(item?.url),wanted))};
 const current=readRun();
 if(!current||current.articleKey!==editorArticleKey()||articleKey!==current.articleKey||runId!==current.createdAt||hold.runId!==runId||hold.articleKey!==current.articleKey||JSON.stringify(current.qualityHold)!==holdJSON)return stale();
 if(!Array.isArray(run.rows)||!Array.isArray(run.items))return await blocked();
 const at=Number.isInteger(hold.index)&&matches(run.rows[hold.index])?hold.index:run.rows.findIndex(matches);
 if(at<0||!matches(run.rows[at])||itemsContain(run,run.rows[at]))return await blocked();
 const original=run.rows[at],originalJSON=JSON.stringify(original);
 if(!Array.isArray(current.rows)||JSON.stringify(current.rows[at])!==originalJSON)return stale();
 const id=account(original.urlname),key=String(original.key||'').toLowerCase(),urlIdentity=noteIdentity(original.url);
 if(!id||!sameIdentity(urlIdentity,{account:id,key})||(!original.profileOnly&&!/^n[a-f0-9]{12}$/i.test(key)))return await blocked();
 const originalItemsJSON=JSON.stringify(run.items||[]);
 try{
  // A profile-only participant has no article endpoint. Its existing verified
  // no-article evidence remains required, together with the fresh profile ID.
  const [notePayload,profilePayload]=await Promise.all([
   original.profileOnly?Promise.resolve(null):xhrJSON('https://note.com/api/v3/notes/'+encodeURIComponent(original.key)),
   xhrJSON('https://note.com/api/v2/creators/'+encodeURIComponent(original.urlname))
  ]);
  const note=notePayload?.data||notePayload||null;
  const profile=profilePayload?.data?.creator||profilePayload?.data?.user||profilePayload?.data||profilePayload||null;
  if(!profile||typeof profile!=='object'||account(profile.urlname||profile.urlName)!==id||!String(profile.nickname||profile.name||'').trim())return await blocked();
  const user=note?.user||note?.author||{};
  if(!original.profileOnly&&(!note||typeof note!=='object'||String(note.key||'').toLowerCase()!==key||account(user.urlname||user.urlName)!==id))return await blocked();
  if(!original.profileOnly&&(note.noteUrl||note.url)&&!sameIdentity(noteIdentity(note.noteUrl||note.url),{account:id,key}))return await blocked();
  if(!original.profileOnly&&!['name','title'].some(field=>Object.prototype.hasOwnProperty.call(note,field)))return await blocked();
  const profileFields=['profile','description','bio','introduction','self_introduction','note_intro'];
  const hasProfileText=Object.prototype.hasOwnProperty.call(original,'profileText');
  if(hasProfileText&&typeof original.profileText!=='string')return await blocked();
  if(hasProfileText&&!profileFields.some(field=>Object.prototype.hasOwnProperty.call(profile,field)))return await blocked();
  const biography=profile.profile??profile.description??profile.bio??profile.introduction??profile.self_introduction??profile.note_intro??'';
  if(original.gallery126&&hasProfileText&&typeof biography!=='string')return await blocked();
  if(original.profileOnly){
   const proof=original.noPublicArticleEvidence,profileUrl='https://note.com/'+id;
   if(profile.noteCount!==0||key||!original.gallery126||original.url!==profileUrl||original.actorUrl!==profileUrl||original.title!==''||original.thumbUrl!==''||original.publishAt!==null||original.articleSelection!=='profile-only-confirmed'||original.oldestVerified!==false||original.oldestEvidence!==null||!proof||proof.creator!==id||proof.profileUrl!==profileUrl||proof.noteCount!==0||proof.contentsTotal!==0||proof.isLastPage!==true||proof.source!=='note-public-api'||!Number.isFinite(Date.parse(proof.checkedAt||'')))return await blocked();
  }
  const editorSource=Boolean(run.likesHistoryFix230||run.gallery126||original.likesHistory||original.gallery126);
  const avatar=value=>mediaUrl(value?.profileImageUrl||value?.userProfileImagePath||value?.user_profile_image_url||value?.profile_image_url||value?.user_profile_image_path||value?.profile_image_path||value?.profileImagePath||value?.icon_url||value?.image_url||'');
  const editorThumb=value=>mediaUrl(value?.eyecatch||value?.eyecatch_url||value?.spEyecatch||value?.thumbnailExternalUrl||value?.image_url||value?.imageUrl||value?.thumbnail_url||value?.thumbnailUrl||value?.eyecatch_image||value?.eyecatchImage||value?.image||value?.thumbnail||'');
  const coreThumb=value=>mediaUrl(value?.eyecatch_url||value?.image_url||value?.imageUrl||value?.thumbnail_url||value?.thumbnailUrl||value?.eyecatch?.url||value?.eyecatch_image?.url||value?.eyecatchImage?.url||value?.image?.url||value?.thumbnail?.url||'');
  const actorImageUrl=editorSource?(avatar(profile)||avatar(user)):(mediaUrl(user.user_profile_image_url||user.profileImageUrl||user.profile_image_url||user.user_profile_image_path||user.profile_image_path||user.profileImagePath||'')||mediaUrl(profile.user_profile_image_url||profile.profile_image_url||profile.profileImageUrl||profile.user_profile_image_path||profile.profile_image_path||profile.profileImagePath||profile.icon_url||profile.image_url||''));
  let thumbUrl=original.profileOnly?'':editorSource?editorThumb(note):coreThumb(note),thumbnailMissingEvidence=null;
  if(!original.profileOnly&&!thumbUrl){
   if(original.gallery126&&Object.prototype.hasOwnProperty.call(note,'eyecatch')&&(note.eyecatch===null||note.eyecatch==='')){
    thumbnailMissingEvidence={key:original.key,articleUrl:original.url,checkedAt:new Date().toISOString(),reason:'The verified article API reports an unconfigured eyecatch'};
   }else thumbUrl=mediaUrl(await articleMetaImage(original.url));
  }
  // Core and the final marker allow an absent-thumbnail fallback. Other
  // editor rows keep their existing required-thumbnail policy.
  if(editorSource&&!original.finalMarker&&!original.profileOnly&&!thumbUrl&&!thumbnailMissingEvidence)return await blocked();
  const freshCreator=String(profile.nickname||profile.name);
  let pending={...original,creator:editorSource&&original.finalMarker?freshCreator:freshCreator.trim(),actorImageUrl,thumbUrl,title:original.profileOnly?original.title:String(note.name||note.title||'無題の記事').trim()};
  if(editorSource||Object.prototype.hasOwnProperty.call(original,'avatarMissing'))pending.avatarMissing=!actorImageUrl;
  if(hasProfileText){
   if(original.gallery126)pending.profileText=biography.replace(/\r\n?/g,'\n').trim();
   else{
    const doc=new DOMParser().parseFromString(String(biography).replace(/<br\s*\/?\s*>/gi,'\n'),'text/html');
    pending.profileText=String(doc.body.textContent||'').replace(/\r\n?/g,'\n').replace(/[ \t]+/g,' ').trim();
   }
  }
  if(original.gallery126&&!original.profileOnly){pending.articleThumbnailMissing=Boolean(thumbnailMissingEvidence);pending.thumbnailMissingEvidence=thumbnailMissingEvidence}
  if(original.presentation){
   const compose=page.__MUMEI_PROFILE_CARD_CONTENT__?.compose;
   if(typeof compose!=='function')return await blocked();
   const presentation=compose(pending,note,profile,original.presentation);
   if(!presentation||typeof presentation!=='object'||presentation.size!==original.presentation.size||presentation.content!==original.presentation.content)return await blocked();
   pending.presentation=presentation;
  }
  pending=qualityCall('refreshed',[pending,{target:id,note,profile}],null);
  if(!pending||qualityCall('hasVerifiedFreshIdentity',[pending],false)!==true||qualityCall('preflight',[pending,{phase:'images'}],null)||qualityCall('enabled',[],false)!==true)return await blocked();
  // The response may only replace pending metadata. Selection, order, designs,
  // article/profile URLs and all native ownership data remain the saved plan.
  for(const field of ['urlname','key','url','actorUrl','index','designIndex','likerKey','finalMarker','gallery126','profileOnly'])if(JSON.stringify(pending[field])!==JSON.stringify(original[field]))return await blocked();
  const changesOwnedIntroduction=saved=>{
   const presentationKey=typeof norm==='function'?norm(original.url):original.url,presentationOwned=saved.presentationTexts?.[presentationKey];
   if(original.presentation&&typeof presentationOwned==='string'){
    const content=page.__MUMEI_PROFILE_CARD_CONTENT__,contract=saved.presentationLayouts?.[presentationKey];
    if(!contract||contract.version===1){
     const before=original.presentation,after=pending.presentation;
     const sourceKind=value=>['note-free','note-public-lead'].includes(value)?'article':value;
     if(before.text!==after?.text||before.content!==after?.content||before.size!==after?.size||sourceKind(before.source?.kind)!==sourceKind(after?.source?.kind))return true;
    }
    if(typeof content?.matchesAboveText==='function'){
     if(content.matchesAboveText(original,presentationOwned,contract)!==true||content.matchesAboveText(pending,presentationOwned,contract)!==true)return true;
    }else{
     const aboveText=content?.aboveText;if(typeof aboveText!=='function')return true;
     const before=aboveText(original),after=aboveText(pending);
     if(before!==after&&presentationOwned===before)return true;
     if(presentationOwned!==after)return true;
    }
   }
   if(typeof activityText!=='function'||!hasProfileText)return false;
   const before=activityText(original),after=activityText(pending),galleryOwned=saved.galleryProfileTexts?.[original.url]||saved.galleryProfileTexts?.[id];
   return before!==after&&((saved.activityTexts||[]).includes(before)||typeof galleryOwned==='string'&&galleryOwned!==after);
  };
  // An older interrupted version may already have written a pending profile.
  // Keep the known hold if changing metadata could leave that owned text stale;
  // never infer ownership from nearby paragraphs or rewrite existing text.
  if(changesOwnedIntroduction(run))return await blocked();
  const latest=readRun();
  if(!latest||latest.articleKey!==editorArticleKey()||latest.articleKey!==articleKey||latest.createdAt!==runId||JSON.stringify(latest.qualityHold)!==holdJSON||!Array.isArray(latest.rows)||JSON.stringify(latest.rows[at])!==originalJSON||JSON.stringify(latest.items||[])!==originalItemsJSON||itemsContain(latest,original)||changesOwnedIntroduction(latest))return stale();
  const rows=latest.rows.slice();rows[at]=pending;
  const {qualityHold:clearedHold,...retained}=latest;
  try{
   writeRun({...retained,rows,updatedAt:Date.now()});
   await page.__MUMEI_PROFILE_CARD_RUN_STORE__?.flush?.();
   qualityCall('resolved',[pending,hold]);
  }catch(error){
   // A failed checkpoint cannot turn a previously known mismatch into an
   // unheld run. Restore the exact prior row before retaining its hold.
   writeRun(latest);
   return await blocked();
  }
  return readRun();
 }catch(error){
  if(error?.code==='QUALITY_HOLD')throw error;
  return await blocked();
 }
}

const originalInsertActivityAt=insertActivityAt;
insertActivityAt=function(view,row,pos){const result=originalInsertActivityAt(view,row,pos);qualityCall('activity',[row,result,view.state.doc.nodeAt(result.pos)?.textContent]);return result};
const originalAddDivider=addDivider;
addDivider=function(view,hit,row){const result=originalAddDivider(view,hit,row);qualityCall('divider',[row,view.state.doc.nodeAt(hit.pos+hit.node.nodeSize),node=>isDivider(view,node)]);qualityCall('imageBoundary',[row,view,hit,{dividerRequired:true,isDivider:node=>isDivider(view,node)}]);return result};
// END READ-ONLY QUALITY ADAPTERS

const continuousMakeFile=makeFile;
makeFile=async function(row){const file=await continuousMakeFile(row);if(!pauseRequested&&!stopRequested)warmContinuousAssets(row);return file};
const continuousEnsureCardsReady=ensureCardsRunReady;
ensureCardsRunReady=async function(view,anchors=null){
 await Promise.all([hydrateRunBackup(),hydratePrepBackup()]);
 const run=readRun();
 if(run?.articleKey&&run.articleKey!==editorArticleKey())throw new Error('別の記事の保存記録です');
 if(Array.isArray(run?.rows)&&run.rows.length)return run;
 return continuousEnsureCardsReady(view,anchors);
};
let attempts=0;
window.addEventListener('mumei-profile-card-start',()=>{if(thumbnailEditorAvailable())void restartFixed300()});
window.addEventListener('mumei-profile-card-stop',()=>stopFix());
for(const type of ['pointerdown','touchstart','click'])window.addEventListener(type,pausePanelGesture,{capture:true,passive:false});
let observedPanel=null,observedBody=null,observedGallery=null,repairQueued=false;
function rememberPanel(){
 observedPanel=document.getElementById(PANEL);observedBody=observedPanel?.querySelector('.body');observedGallery=observedPanel?.querySelector('[data-gallery126]');
}
function restorePanelControls(reveal=false){
 if(!syncThumbnailPanelAccess())return false;
 page.__MUMEI_PROFILE_CARD_RESTORE_PANEL__?.();
 if(!patchPanel())return false;
 rememberPanel();
 if(reveal&&observedBody)observedBody.scrollTop=0;
 page.__MUMEI_PROFILE_CARD_REFRESH_UI__?.();
 return true;
}
function panelControlsMissing(){
 if(!syncThumbnailPanelAccess())return false;
 const panel=document.getElementById(PANEL),body=panel?.querySelector('.body');
 return !panel||!document.getElementById(PANEL+'-mini')||panel!==observedPanel||!body||body!==observedBody||['[data-sources]','[data-mode]','[data-count]','[data-a="images"]','[data-a="magazine-articles"]','[data-choice="oldest"]','[data-choice="fixed"]','[data-choice="latest"]','[data-choice="pinned"]','[data-a="resume"]','[data-a="pause"]','[data-a="cards"]','details[data-like300]'].some(selector=>!panel.querySelector(selector));
}
window.addEventListener('mumei-profile-card-panel-ready',()=>restorePanelControls(true));
window.addEventListener('pageshow',()=>restorePanelControls());
window.addEventListener('popstate',()=>restorePanelControls());
window.navigation?.addEventListener?.('currententrychange',()=>restorePanelControls());
const timer=setInterval(()=>{
 attempts++;
 if(restorePanelControls()||attempts>240)clearInterval(timer)
},250);
restorePanelControls();
if(typeof window.MutationObserver==='function'){
 const observer=new window.MutationObserver(()=>{
  if(repairQueued||!panelControlsMissing())return;
  repairQueued=true;
  Promise.resolve().then(()=>{repairQueued=false;restorePanelControls()});
 });
 observer.observe(document.documentElement||document,{childList:true,subtree:true,attributes:true,attributeFilter:['open','hidden','aria-hidden','action','type','src','href']});
}

})();



})();
