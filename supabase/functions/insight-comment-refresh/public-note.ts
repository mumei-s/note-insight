const NOTE="https://note.com";
const o=(v:any)=>v&&typeof v==="object"&&!Array.isArray(v)?v:{},a=(v:any)=>Array.isArray(v)?v:[],s=(v:any,d="")=>typeof v==="string"?v:d,n=(v:any,d=0)=>typeof v==="number"&&Number.isFinite(v)?v:d,sleep=(ms:number)=>new Promise(r=>setTimeout(r,ms));
function noteError(code:string,retryable=true,retryAfterMs=0){return Object.assign(new Error(code),{code,retryable,retryAfterMs})}
function retryDelay(value:string|null){if(!value)return 0;const seconds=Number(value);return Number.isFinite(seconds)?Math.max(0,seconds*1000):Math.max(0,Date.parse(value)-Date.now())||0}
async function noteJson(path:string,deadline=Infinity){
 for(let attempt=0;attempt<2;attempt++){
  const remaining=deadline-Date.now();if(remaining<=0)throw noteError("COMMENT_REFRESH_DEADLINE");
  const c=new AbortController();let timer:ReturnType<typeof setTimeout>|undefined,responseStatus=0;
  try{
   return await Promise.race([(async()=>{
    const r=await fetch(NOTE+path,{headers:{Accept:"application/json","User-Agent":"Mumei-S-note-INSIGHT/3.6 (+comment-refresh)"},signal:c.signal});
    responseStatus=r.status;
    if(!r.ok){
     let code=`NOTE_PUBLIC_${r.status}`;
     if(r.status===403)try{const body=o(await r.json()),error=o(body.error);if(error.type==="forbidden"&&error.message==="この記事へのコメントは無効になっています")code="NOTE_COMMENTS_DISABLED"}catch{}
     void r.body?.cancel().catch(()=>{});throw noteError(code,r.status===429||r.status>=500,retryDelay(r.headers.get("retry-after")));
    }
    try{return await r.json()}catch(error){if(c.signal.aborted)throw noteError("NOTE_PUBLIC_TIMEOUT");throw noteError(o(error).name==="SyntaxError"?"NOTE_COMMENT_RESPONSE_INVALID":"NOTE_PUBLIC_NETWORK")}
   })(),new Promise<never>((_,reject)=>{timer=setTimeout(()=>{c.abort();reject(responseStatus===403?noteError("NOTE_PUBLIC_403",false):noteError("NOTE_PUBLIC_TIMEOUT"))},Math.min(12000,remaining))})]);
  }catch(error){
   clearTimeout(timer);
   const known=o(error),failure=typeof known.code==="string"?known:noteError(c.signal.aborted?"NOTE_PUBLIC_TIMEOUT":"NOTE_PUBLIC_NETWORK");
   const transient=failure.code==="NOTE_PUBLIC_NETWORK"||failure.code==="NOTE_PUBLIC_TIMEOUT"||/^NOTE_PUBLIC_(?:429|5\d\d)$/.test(failure.code);
   const wait=Math.max(250,Number(failure.retryAfterMs)||0);
   if(attempt||!transient||deadline-Date.now()-wait<1000)throw failure;
   await sleep(wait);
  }finally{clearTimeout(timer)}
 }
 throw noteError("NOTE_PUBLIC_NETWORK");
}
type Article={key:string;title:string;url:string;publishAt:string|null;commentCount:number};
async function recentArticles(noteId:string,deadline=Infinity){const p=o(await noteJson(`/api/v2/creators/${encodeURIComponent(noteId)}/contents?kind=note&page=1&disabled_pinned=true`,deadline)),d=o(p.data),contents=d.contents??d.notes;if(!Array.isArray(contents))throw noteError("NOTE_ARTICLE_RESPONSE_INVALID");return contents.map((x:any):Article|null=>{const v=o(o(x).note??x),key=s(v.key);return key?{key,title:s(v.name??v.title,"無題の記事"),url:s(v.noteUrl??v.url,`${NOTE}/${noteId}/n/${key}`),publishAt:s(v.publishAt??v.publish_at)||null,commentCount:n(v.commentCount??v.comment_count)}:null}).filter(Boolean) as Article[]}
function commentText(v:any):string{if(typeof v==="string")return v;if(Array.isArray(v))return v.map(commentText).filter(Boolean).join("\n");const d=o(v);if(typeof d.value==="string")return d.value;return[...a(d.children),...a(d.content)].map(commentText).filter(Boolean).join("\n")}
function pageRows(p:any,page=1){
 const payload=p?.data,d=o(payload),rows=Array.isArray(payload)?payload:d.comments??d.note_comments??d.contents;
 if(p?.ok===false||p?.error||!Array.isArray(rows))throw noteError("NOTE_COMMENT_RESPONSE_INVALID");
 if(rows.some((row:any)=>!row||typeof row!=="object"||Array.isArray(row)||!s(row.key??row.comment_key)))throw noteError("NOTE_COMMENT_ROW_INVALID");
 const states:boolean[]=[];
 for(const obj of [o(p),d]){
  for(const name of ["next_page","nextPage"])if(Object.hasOwn(obj,name)){
   const next=obj[name];
   if(next===null||next===false||next===""){states.push(true);continue}
   if(next===true){states.push(false);continue}
   let number=Number(next);
   if(typeof next==="string"&&!/^\d+$/.test(next)){try{const u=new URL(next,NOTE);number=u.origin===NOTE?Number(u.searchParams.get("page")):NaN}catch{number=NaN}}
   if(!Number.isSafeInteger(number)||number!==page+1)throw noteError("NOTE_COMMENT_PAGINATION_INVALID");
   states.push(false);
  }
  for(const name of ["is_last_page","isLastPage","has_next_page","hasNextPage"])if(Object.hasOwn(obj,name)){
   if(typeof obj[name]!=="boolean")throw noteError("NOTE_COMMENT_PAGINATION_INVALID");
   states.push(name.startsWith("has")?!obj[name]:obj[name]);
  }
 }
 if(states.some(last=>last!==states[0]))throw noteError("NOTE_COMMENT_PAGINATION_INVALID");
 const last=states.length?states[0]:true;
 if(!last&&!rows.length)throw noteError("NOTE_COMMENT_PAGINATION_INCOMPLETE");
 return{rows,last};
}
function normalize(r:any,parent:string|null=null){const row=o(r),u=o(row.user??row.author),urlname=s(u.urlname)||null,key=s(row.key??row.comment_key);if(!key)return null;return{key,parent:s(row.parent_key??row.parentKey)||parent,urlname,name:s(u.nickname??u.name,"noteユーザー"),url:urlname?`${NOTE}/${urlname}`:null,image:s(u.user_profile_image_url??u.profile_image_url??u.profileImageUrl)||null,body:commentText(row.comment??row.body??row.text).replace(/\s+/g," ").trim().slice(0,1000),at:s(row.created_at??row.createdAt)||null,liked:Boolean(row.is_creator_liked??row.isCreatorLiked??row.is_liked_by_note_owner),likeCount:n(row.like_count??row.likeCount)}}
async function commentPages(articleKey:string,parentKey:string|null=null,deadline=Infinity){const rows:any[]=[],seen=new Set<string>();for(let page=1;page<=20;page++){const parent=parentKey?`&parent_key=${encodeURIComponent(parentKey)}`:"",p=await noteJson(`/api/v3/notes/${encodeURIComponent(articleKey)}/note_comments?order=oldest&per_page=100&page=${page}${parent}`,deadline),cp=pageRows(p,page),fresh=cp.rows.filter((row:any)=>!seen.has(s(row.key??row.comment_key)));if(cp.rows.length&&!fresh.length)throw noteError("NOTE_COMMENT_PAGE_REPEAT");for(const row of cp.rows)seen.add(s(row.key??row.comment_key));rows.push(...cp.rows);if(cp.last)return rows;if(page===20)throw noteError("NOTE_COMMENT_PAGE_LIMIT");await sleep(40)}throw noteError("NOTE_COMMENT_PAGE_LIMIT")}
async function comments(articleKey:string,deadline=Infinity){const all=new Map<string,any>(),roots=await commentPages(articleKey,null,deadline);for(const raw of roots){const root=o(raw),base=normalize(root,null);if(!base)continue;all.set(base.key,base);const embedded=normalize(root.latest_creator_reply,base.key);if(embedded)all.set(embedded.key,embedded);const replyCount=n(root.reply_count??root.replyCount),known=embedded?1:0;if(replyCount>known){for(const rr of await commentPages(articleKey,base.key,deadline)){const reply=normalize(rr,base.key);if(reply&&reply.key!==base.key)all.set(reply.key,reply)}}}return[...all.values()]}

export { recentArticles, comments };
export type { Article };
