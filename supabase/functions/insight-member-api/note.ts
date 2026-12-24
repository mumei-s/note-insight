const ROOT="https://note.com";
const o=(v:any)=>v&&typeof v==="object"&&!Array.isArray(v)?v:{};
const a=(v:any)=>Array.isArray(v)?v:[];
const s=(v:any,d="")=>typeof v==="string"?v:d;
const n=(v:any,d=0)=>typeof v==="number"&&Number.isFinite(v)?v:d;
const sleep=(ms:number)=>new Promise(r=>setTimeout(r,ms));

async function get(path:string){
  const c=new AbortController(),t=setTimeout(()=>c.abort(),12000);
  try{
    const r=await fetch(ROOT+path,{headers:{Accept:"application/json","User-Agent":"Mumei-S-note-INSIGHT/3.6"},signal:c.signal});
    if(!r.ok)throw new Error(`NOTE_PUBLIC_${r.status}`);
    return o(await r.json());
  }finally{clearTimeout(t)}
}

export async function creator(id:string){
  const d=o((await get(`/api/v2/creators/${encodeURIComponent(id)}`)).data);
  return{noteId:s(d.urlname,id),name:s(d.nickname,id),image:s(d.profileImageUrl??d.profile_image_url)||null,followers:n(d.followerCount??d.follower_count),following:n(d.followingCount??d.following_count),notes:n(d.noteCount??d.note_count)};
}

export type Article={key:string;title:string;url:string;published:string|null;likes:number;comments:number};
export async function articles(id:string,page:number){
  const p=await get(`/api/v2/creators/${encodeURIComponent(id)}/contents?kind=note&page=${page}&disabled_pinned=true&with_notes=false`),d=o(p.data),rows=a(d.contents??d.notes).map((x:any)=>{
    const v=o(o(x).note??x),key=s(v.key);
    return key?{key,title:s(v.name??v.title,"無題の記事"),url:s(v.noteUrl??v.url,`${ROOT}/${id}/n/${key}`),published:s(v.publishAt??v.publish_at)||null,likes:n(v.likeCount??v.like_count),comments:n(v.commentCount??v.comment_count)}:null;
  }).filter(Boolean) as Article[];
  return{rows,last:Boolean(d.isLastPage??d.is_last_page)||rows.length===0};
}

function likePage(payload:any){
  const root=o(payload),data=root.data,box=Array.isArray(data)?{}:o(data),rows=Array.isArray(data)?data:a(box.likes??box.users??box.contents);
  const next=root.next_page??root.nextPage??box.next_page??box.nextPage;
  const explicitLast=box.isLastPage??box.is_last_page??root.isLastPage??root.is_last_page;
  const extra=o(box.extra_fields??root.extra_fields),total=n(root.total_count??root.totalCount??box.total_count??box.totalCount??extra.like_count,0);
  return{rows,last:explicitLast===true||rows.length===0||(next===null||next===false||next==="")&&explicitLast!==false,next,total};
}
// One article per collector. Only pair one numeric ID with one hex key
// at the same instant. Date.parse alone would lose sub-millisecond precision.
type SavedLike={liker_key:string;actor_url:string|null;liked_at:string|null};
function likeCollector(known:SavedLike[]){
  const rows=new Map<string,any>(),saved=new Set(known.map(x=>x.liker_key));
  const groups=new Map<string,Set<string>>(),hidden=new Set<string>();
  function track(key:string,url:string|null,at:string|null,persisted=false){
    if(!url||!/^https:\/\/note\.com\/[a-zA-Z0-9_-]+\/?$/.test(url)||!at||!/^(?:[0-9]{1,31}|[0-9a-f]{32})$/.test(key))return;
    const match=/^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.(\d+))?(Z|[+-]\d{2}:\d{2})$/.exec(at);
    if(!match)return;
    const seconds=Date.parse(match[1]+match[3]);
    if(!Number.isFinite(seconds))return;
    const event=url+"|"+seconds+"."+(match[2]||"").replace(/0+$/,"");
    if(persisted&&!groups.has(event))return;
    const ids=groups.get(event)||new Set<string>();
    ids.add(key);groups.set(event,ids);
    if(persisted)return;
    // A third distinct ID makes the pairing ambiguous. Keep all three.
    if(ids.size===3)for(const id of ids)hidden.delete(id);
    if(ids.size===2){
      const [a,b]=ids;
      if((a.length===32)!==(b.length===32))hidden.add(a.length===32?b:a);
    }
  }
  function add(items:any[],seen:Set<string>){
    const before=seen.size;
    for(const x of items){
      const r=o(x),u=o(r.user??r),urlname=s(u.urlname)||null,key=s(u.key)||(u.id!=null?String(u.id):urlname||"");
      if(!key)continue;
      seen.add(key);
      if(rows.has(key))continue;
      const url=urlname?`${ROOT}/${urlname}`:null,at=s(r.created_at??r.createdAt)||null;
      rows.set(key,{key,name:s(u.nickname??u.name,"noteユーザー"),url,image:s(u.profileImageUrl??u.profile_image_url??u.user_profile_image_url)||null,at});
      track(key,url,at);
    }
    return seen.size>before;
  }
  function result(){
    // Reuse a saved key so the caller skips both the upsert and the notice.
    for(const x of known)track(x.liker_key,x.actor_url,x.liked_at,true);
    const aliases=new Map<string,string>();
    for(const ids of groups.values())if(ids.size===2){
      const [a,b]=ids;
      if((a.length===32)===(b.length===32))continue;
      if(saved.has(a))aliases.set(b,a);
      if(saved.has(b))aliases.set(a,b);
    }
    return [...rows.values()].filter(x=>!hidden.has(x.key)).map(x=>aliases.has(x.key)?{...x,key:aliases.get(x.key)}:x);
  }
  return{add,result,get size(){return rows.size-hidden.size}};
}
async function numericNoteId(key:string){
  for(const path of [`/api/v3/notes/${encodeURIComponent(key)}`,`/api/v1/notes/${encodeURIComponent(key)}`]){
    try{const p=await get(path),d=o(p.data),note=o(d.note),id=n(d.id??d.note_id??note.id,0);if(id>0)return id}catch{}
  }
  return 0;
}

export async function likes(key:string,known:SavedLike[]=[]){
  const all=likeCollector(known),seen=new Set<string>();let expected=0;
  for(let page=1;page<=100;page++){
    const p=await get(`/api/v3/notes/${encodeURIComponent(key)}/likes?page=${page}&per_page=100`),lp=likePage(p),advanced=all.add(lp.rows,seen);
    expected=Math.max(expected,lp.total);
    if((expected&&all.size>=expected)||lp.last||!advanced)break;
    await sleep(35);
  }
  if(expected&&all.size<expected){
    seen.clear();
    for(let start=all.size;start<expected&&start<5000;start+=100){
      const p=await get(`/api/v3/notes/${encodeURIComponent(key)}/likes?size=100&start=${start}`),lp=likePage(p),advanced=all.add(lp.rows,seen);
      expected=Math.max(expected,lp.total);
      if(!advanced||all.size>=expected)break;
      await sleep(35);
    }
  }
  if(expected&&all.size<expected){
    const id=await numericNoteId(key);
    if(id>0){
      seen.clear();
      for(let page=1;page<=100;page++){
        try{
          const p=await get(`/api/v1/note/${id}/likes?page=${page}`),lp=likePage(p),advanced=all.add(lp.rows,seen);
          expected=Math.max(expected,lp.total);
          if((expected&&all.size>=expected)||lp.last||!advanced)break;
        }catch{break}
        await sleep(35);
      }
    }
  }
  return all.result();
}


// Read new likes from the newest pages, stopping at the prior confirmed
// timestamp only when the returned times are chronological. Bound each request;
// an unfinished page range has a durable cursor rather than being stamped done.
export async function recentLikes(key:string,frontier:string|null,startPage=1,deadline=Infinity){
 const all=likeCollector([]),seen=new Set<string>(),boundary=frontier?Date.parse(frontier):NaN;
 let nextPage=startPage,complete=false;
 for(let page=startPage;page<=Math.min(100,startPage+2);page++){
  if(Date.now()>=deadline&&page>startPage)break;
  const payload=await get(`/api/v3/notes/${encodeURIComponent(key)}/likes?page=${page}&per_page=100`),data=payload.data,box=o(data);
  if(payload.error||!Array.isArray(Array.isArray(data)?data:box.likes??box.users??box.contents))throw new Error("NOTE_LIKE_RESPONSE_INVALID");
  const lp=likePage(payload);
  const advanced=all.add(lp.rows,seen);nextPage=page+1;
  const times=lp.rows.map((raw:any)=>Date.parse(s(o(raw).created_at??o(raw).createdAt)));
  const ordered=times.length>0&&times.every((at,i)=>Number.isFinite(at)&&(i===0||times[i-1]>=at));
  if(lp.last||lp.rows.length===0||page===1&&lp.total>0&&all.size>=lp.total||ordered&&Number.isFinite(boundary)&&times[times.length-1]<boundary){complete=true;break}
  if(!advanced){nextPage=page;break;}
 }
 return {rows:all.result(),nextPage:Math.min(101,nextPage),complete};
}

function commentText(v:any):string{
  if(typeof v==="string")return v;
  if(Array.isArray(v))return v.map(commentText).filter(Boolean).join("\n");
  const d=o(v);
  if(typeof d.value==="string")return d.value;
  const parts=[...a(d.children),...a(d.content)].map(commentText).filter(Boolean);
  return parts.join("\n");
}

function commentPage(p:any){
  const payload=p?.data,d=o(payload),rows=Array.isArray(payload)?payload:a(d.comments??d.note_comments??d.contents);
  const next=p?.next_page??p?.nextPage??d.next_page??d.nextPage;
  const last=next==null||next===false||next==="";
  return{rows,last};
}

function normalizeComment(r:any,parent:string|null=null){
  const row=o(r),u=o(row.user??row.author),urlname=s(u.urlname)||null,key=s(row.key??row.comment_key);
  return key?{
    key,
    parent:s(row.parent_key??row.parentKey)||parent,
    name:s(u.nickname??u.name,"noteユーザー"),
    url:urlname?`${ROOT}/${urlname}`:null,
    urlname,
    image:s(u.profileImageUrl??u.profile_image_url)||null,
    body:commentText(row.comment??row.body??row.text).replace(/\s+/g," ").trim().slice(0,1000),
    at:s(row.created_at??row.createdAt)||null,
    liked:Boolean(row.is_creator_liked??row.isCreatorLiked??row.is_liked_by_note_owner),
    likeCount:n(row.like_count??row.likeCount)
  }:null;
}

async function commentPages(articleKey:string,parentKey:string|null=null){
  const out:any[]=[];
  for(let page=1;page<=20;page++){
    const parent=parentKey?`&parent_key=${encodeURIComponent(parentKey)}`:"";
    const p=await get(`/api/v3/notes/${encodeURIComponent(articleKey)}/note_comments?order=oldest&per_page=100&page=${page}${parent}`),cp=commentPage(p);
    out.push(...cp.rows);
    if(cp.last)break;
    await sleep(60);
  }
  return out;
}

export async function comments(key:string){
  const all=new Map<string,any>(),roots=await commentPages(key);
  for(const raw of roots){
    const root=o(raw),base=normalizeComment(root,null);
    if(!base)continue;
    all.set(base.key,base);
    const latest=o(root.latest_creator_reply),embedded=normalizeComment(latest,base.key);
    if(embedded)all.set(embedded.key,embedded);
    const replyCount=n(root.reply_count??root.replyCount),known=embedded?1:0;
    if(replyCount>known){
      try{
        const replies=await commentPages(key,base.key);
        for(const item of replies){const row=normalizeComment(item,base.key);if(row&&row.key!==base.key)all.set(row.key,row)}
      }catch(e){console.error("comment replies",key,base.key,e)}
    }
  }
  return[...all.values()];
}

export async function followers(id:string,page:number){
  const p=await get(`/api/v2/creators/${encodeURIComponent(id)}/followers?page=${page}&per=20`),d=o(p.data);
  const rows=a(d.follows??d.followers??d.users??d.contents??p.data).map((x:any)=>{const u=o(o(x).user??x),urlname=s(u.urlname)||null;return{key:s(u.key)||(u.id!=null?String(u.id):urlname||"unknown"),name:s(u.nickname??u.name,"noteユーザー"),url:urlname?`${ROOT}/${urlname}`:null}});
  return{rows,last:Boolean(d.isLastPage??d.is_last_page)||rows.length===0};
}