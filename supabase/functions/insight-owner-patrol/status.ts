// Private to the authenticated owner list. Never send voter names, responses,
// or credentials back to the client. An absent voter cannot prove an unlike.
type Article = {key:string; likeCount:number|null};
type Saved = {key:string;value:unknown;observed_at:string};
type State = {key:string;liked?:boolean;added?:boolean;fresh?:boolean;observedAt?:number};
const articleKey = /^n[0-9a-f]{12}$/;
function containsOwner(data:unknown,key:string) {
  if (!data || typeof data!=="object") return false;
  const {likes,note_key} = data as {likes?:unknown;note_key?:unknown};
  if ((note_key!==undefined && note_key!==key) || !Array.isArray(likes)) return false;
  return likes.slice(0,50).some(v=>v?.user?.urlname==="ss_yr" &&
    (v.note_key===undefined || v.note_key===key) && (v.note?.key===undefined || v.note.key===key));
}
export async function pageStatus(articles:Article[], loadRows:(keys:string[])=>Promise<Saved[]>,
  lookup?: (key:string)=>Promise<unknown>, now?:number):Promise<{states:State[]}|null> {
  const page=articles.slice(0,10).filter(r=>articleKey.test(r.key));
  if (!page.length) return {states:[]};
  let stored:Map<string,Saved>;
  try {
    const rows=await loadRows(page.flatMap(r=>["liked/"+r.key,"added/"+r.key]));
    stored=new Map(rows.map(row=>[row.key,row]));
  } catch { return null; } // The original saved read is still available.
  const readAt=now??Date.now();
  const states=page.map(({key})=>{
    const state:State={key}, like=stored.get("liked/"+key), added=stored.get("added/"+key);
    if (typeof like?.value==="boolean") {
      state.liked=like.value;
      // A page read (or magazine edit) is not a new observation of this like.
      const at=Date.parse(like.observed_at);
      if (at>0 && at<=readAt) state.observedAt=at;
      state.fresh=state.observedAt!==undefined && readAt-at<300000;
    }
    if(typeof added?.value==="boolean")state.added=added.value;
    return state;
  });
  if (lookup) await Promise.all(states.slice(0,2).map(async(state,i)=>{
    if (state.liked!==undefined || page[i].likeCount===0) return;
    try {
      if (containsOwner(await lookup(state.key),state.key)) {
        state.liked=true;
        state.fresh=true;
      }
    } catch { /* Limited, missing or slow lists are unknown. */ }
  }));
  return {states};
}
