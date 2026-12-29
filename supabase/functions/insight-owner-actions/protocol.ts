type Row = Record<string,any>;
export class Fault extends Error {
  constructor(readonly status:number, message:string) { super(message); }
}
export const article = /^n[0-9a-f]{12}$/;
const magazine = /^m[0-9a-f]{12}$/, handle = /^[a-z0-9_-]{1,80}$/;
export const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
export const reads = new Set(['articles','status','catalog','magazines']);
const articleStatusFields = ['liked','added'] as const;
export function statusFields(q:Row) {
  return q.fields ? articleStatusFields.filter(field=>q.fields.includes(field)) : articleStatusFields;
}
const writes = new Set(['like','unlike','add','remove','follow','unfollow','magazine-batch']);
export function check(test:unknown,message='INVALID_REQUEST'):asserts test { if (!test) throw new Fault(400,message); }
function key(value:unknown,pattern:RegExp) { check(typeof value==='string'&&pattern.test(value));return value; }
function plain(value:unknown):value is Row { return !!value&&typeof value==='object'&&!Array.isArray(value); }
function bool(row:Row,name:string) { return typeof row[name]==='boolean'?{[name]:row[name]}:{}; }
const message=(value:unknown,n:number)=>typeof value==='string'?value.slice(0,n).replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g,''):'';
function https(value:unknown) {
  if(typeof value!=='string'||value.length>2300)return undefined;
  try { const url=new URL(value);return url.protocol==='https:'&&!url.username&&!url.password?url.href:undefined; }catch{return undefined;}
}
export function request(value:unknown):Row {
  check(plain(value));const action=value.action;
  check(reads.has(action)||writes.has(action));
  const q:Row={action};
  if(['articles','follow','unfollow'].includes(action)||(action==='status'&&value.creator))q.creator=key(value.creator,handle);
  if(['magazines','like','unlike','add','remove','magazine-batch'].includes(action))q.article=key(value.article,article);
  if(['add','remove'].includes(action))q.magazine=key(value.magazine,magazine);
  if(action==='follow'||action==='unfollow'){check(value.confirmed===true,'FOLLOW_CONFIRMATION_REQUIRED');q.confirmed=true;}
  if(action==='articles'){q.page=value.page??1;check(Number.isSafeInteger(q.page)&&q.page>0&&q.page<=1000000);}
  if(action==='status'){
    if(value.articles!==undefined){check(Array.isArray(value.articles)&&value.articles.length<=12);q.articles=[...new Set(value.articles.map((v:unknown)=>key(v,article)))];}
    check(q.creator||q.articles?.length);
    if(value.fields!==undefined) {
      check(Array.isArray(value.fields) && value.fields.length>0 && value.fields.length<=2 &&
        value.fields.every((field:unknown)=>field==='liked'||field==='added') &&
        new Set(value.fields).size===value.fields.length,'INVALID_STATUS_FIELDS');
      q.fields=statusFields(value);
    }
  }
  if(action==='magazine-batch'){
    check(Array.isArray(value.changes)&&value.changes.length>0&&value.changes.length<=1000);
    const seen=new Set<string>();
    q.changes=value.changes.map((c:Row)=>{check(plain(c)&&typeof c.added==='boolean');const m=key(c.magazine,magazine);
      check(!seen.has(m));seen.add(m);return {magazine:m,added:c.added};});
  }
  return q;
}
function magazineRows(rows:unknown):Row[] {
  check(Array.isArray(rows)&&rows.length<=5000,'INVALID_MAGAZINES');
  const seen=new Set<string>();
  return rows.map((v:Row)=>{
    check(plain(v)&&typeof v.title==='string');const k=key(v.key,magazine);
    check(!seen.has(k),'DUPLICATE_MAGAZINE');seen.add(k);
    const owned=typeof v.owned==='boolean'?v.owned:v.relation==='owner'?true:v.relation==='participant'?false:undefined;
    return {key:k,title:message(v.title,1000),...bool(v,'added'),...bool(v,'editable'),
      ...(owned===undefined?{}:{owned}),...(['owner','participant'].includes(v.relation)?{relation:v.relation}:{}),
      ...(https(v.thumbnail)?{thumbnail:https(v.thumbnail)}:{})};
  });
}
export function observation(q:Row,value:unknown) {
  check(plain(value),'INVALID_RESULT');
  let result:Row={};const items:Row={};
  if(q.action==='articles'){
    check(Array.isArray(value.articles)&&value.articles.length<=512&&typeof value.hasMore==='boolean','INVALID_ARTICLES');
    result={articles:value.articles.map((a:Row)=>{
      check(plain(a)&&typeof a.title==='string');const k=key(a.key,article), canonical='https://note.com/'+q.creator+'/n/'+k;
      if(a.author&&typeof a.author==='string')check(a.author===q.creator,'ARTICLE_CREATOR_MISMATCH');
      if(a.url){const u=https(a.url);check(u&&new URL(u).origin==='https://note.com'&&new URL(u).pathname.replace(/\/$/,'')==='/'+q.creator+'/n/'+k,'ARTICLE_URL_MISMATCH');}
      return {key:k,title:message(a.title,2000),author:q.creator,url:canonical,
        ...(https(a.thumbnail)?{thumbnail:https(a.thumbnail)}:{}),...(typeof a.excerpt==='string'?{excerpt:message(a.excerpt,10000)}:{}),
        ...(typeof a.publishedAt==='number'&&Number.isFinite(a.publishedAt)?{publishedAt:a.publishedAt}:{})};
    }),hasMore:value.hasMore};items['articles/'+q.creator+'/'+q.page]=result;
  }else if(q.action==='magazines'||q.action==='catalog'){
    const rows=magazineRows(value.magazines);
    const catalog=rows.map(({added:_added,...meta})=>meta);
    if(q.action==='catalog'){
      items.catalog=catalog;result={magazines:catalog};
    }else{
      items['magazines/'+q.article]=rows;
      result={magazines:rows,...bool(value,'added'),...(value.complete===true?{complete:true}:{})};
      if(typeof value.added==='boolean')items['added/'+q.article]=value.added;
      // Article-specific editability can vary; a complete global catalog is published separately.
    }
  }else if(q.action==='status'){
    check(Array.isArray(value.states),'INVALID_STATES');
    const known=new Set(q.articles||[]),seen=new Set<string>();
    result={states:value.states.map((r:Row)=>{
      check(plain(r)&&known.has(r.key)&&!seen.has(r.key));seen.add(r.key);
      const state:Row={key:r.key};
      for(const field of statusFields(q))if(typeof r[field]==='boolean'){
        state[field]=r[field];items[field+'/'+r.key]=r[field];
      }
      return state;
    })};
    if(q.creator&&typeof value.following==='boolean'){result.following=value.following;items['following/'+q.creator]=value.following;}
  }else if(q.action==='magazine-batch'){
    check(Array.isArray(value.changes),'INVALID_BATCH_RESULT');
    const desired=new Map<string,boolean>(q.changes.map((c:Row)=>[c.magazine,c.added]));
    const seen=new Set<string>();let changed=false;
    const changes:Row[]=value.changes.map((c:Row)=>{
      check(plain(c)&&desired.has(c.magazine)&&c.added===desired.get(c.magazine)&&!seen.has(c.magazine));
      seen.add(c.magazine);const verified=c.verified===true;
      if(verified){items['member/'+q.article+'/'+c.magazine]=c.added;changed=true;}
      return {magazine:c.magazine,added:c.added,verified,...(c.error?{error:message(c.error,250)}:{}),...bool(c,'pending')};
    });
    for(const [m,added] of desired)if(!seen.has(m))changes.push({magazine:m,added,verified:false,pending:true});
    result={changes,...bool(value,'added'),...(value.pending===true?{pending:true}:{})};
    if(typeof value.added==='boolean')items['added/'+q.article]=value.added;
    else if(changed)items['added/'+q.article]=changes.some((c:Row)=>c.verified&&c.added)?true:null;
  }else{
    const verified=value.pending!==true&&value.verified!==false&&(typeof value.already==='boolean'||value.verified===true);
    result={verified,...bool(value,'already'),...(!verified?{pending:true}:{})};
    if(verified){
      switch(q.action){
        case 'like':case 'unlike':items['liked/'+q.article]=q.action==='like';break;
        case 'follow':case 'unfollow':items['following/'+q.creator]=q.action==='follow';break;
        case 'add':case 'remove':
          items['member/'+q.article+'/'+q.magazine]=q.action==='add';
          items['added/'+q.article]=typeof value.added==='boolean'?value.added:q.action==='add'?true:null;
          if(typeof value.added==='boolean')result.added=value.added;break;
      }
    }
  }
  // Device-relative phases. Never use timings as evidence of a mutation.
  if(['magazine-batch','like','unlike'].includes(q.action) && plain(value.timings)) {
      const timings: Record<string,number> = {};
      for(const phase of ['preflightMs','mutationMs','confirmationMs']){
        const ms=value.timings[phase];
        if(Number.isSafeInteger(ms)&&ms>=0&&ms<=12*60*60*1000)timings[phase]=ms;
      }
      if(Object.keys(timings).length)result.timings=timings;
    }
  return {result,items};
}

// Only the authenticated, leased device's verified write can create an event.
// Older devices and observations without a known before/after transition do not backfill.
export function outgoingLikeEvent(q:Row, value:unknown, id:string, now=Date.now(), maxAgeMs=15*60*1000) {
  if (!uuid.test(id) || !article.test(q.article) || !['like','unlike'].includes(q.action) ||
      !plain(value) || value.already!==false || value.verified===false || value.pending===true ||
      !plain(value.likeEvent)) return null;
  const e=value.likeEvent, at=typeof e.at==='string'?Date.parse(e.at):NaN;
  if (!Number.isFinite(at) || at>now+30000 || at<now-maxAgeMs) return null;
  const creator=typeof e.creator==='string' && handle.test(e.creator) && e.creator!=='ss_yr'?e.creator:'';
  return {key:'outgoing-like/'+id,value:{article:q.article,creator,name:message(e.name,150),
    title:message(e.title,300),at:new Date(Math.min(at,now)).toISOString(),liked:q.action==='like'}};
}
