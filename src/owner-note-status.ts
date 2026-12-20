import { useLayoutEffect, useMemo, useRef, useSyncExternalStore } from "react";

import { readSavedInsightView, writeSavedInsightView } from "./insight-saved-view";
import { ownerSyncEvent, ownerSessionActive, type OwnerSyncDetail } from "./owner-note-remote";

export type OwnerStatus = boolean | "unknown" | "loading" | "error";
type ArticleStatus = { liked: OwnerStatus; added: OwnerStatus };
type ArticlePatch = { liked?: boolean; added?: boolean };
export type OwnerStatusRequest = { creator?: string; articles?: string[]; fields?: ["liked"] };
export type OwnerStatusReply = { fresh?:boolean; waitingFor?:string[]; following?: boolean; states?: ({ key: string; fresh?:boolean } & ArticlePatch)[] };
type ReadStatus = (args: OwnerStatusRequest, token: string, signal: AbortSignal) => Promise<OwnerStatusReply>;
type Snapshot = { following: OwnerStatus; articles: Record<string, ArticleStatus> };
const empty: ArticleStatus = { liked: "unknown", added: "unknown" };
const fields = ["liked", "added"] as const;
const maxBatch = 4;
const savedBatch = 12;
const savedKind = "owner-gallery-lamps";
const articleKey = /^n[0-9a-f]{12}$/;
type SavedLamp = {value:boolean; at:number};
type SavedLamps = Record<string, Partial<Record<keyof ArticleStatus,SavedLamp>>>;
const lampScope = (token:string) => ({account:"ss_yr",token});
function readLamps(token:string): SavedLamps {
  return (ownerSessionActive(token) && readSavedInsightView<SavedLamps>(savedKind,lampScope(token))?.value) || {};
}
function saveLamps(token:string, changes:SavedLamps) {
  if (!ownerSessionActive(token) || !Object.keys(changes).length) return;
  const saved=readLamps(token);
  for (const [key,row] of Object.entries(changes)) {
    const prior=saved[key] || {};
    for (const field of fields) if (row[field] && (!prior[field] || row[field]!.at >= prior[field]!.at)) prior[field]=row[field];
    saved[key]=prior;
  }
  const ordered=Object.entries(saved).filter(([key])=>articleKey.test(key))
    .sort(([,a],[,b])=>Math.max(b.liked?.at||0,b.added?.at||0)-Math.max(a.liked?.at||0,a.added?.at||0));
  writeSavedInsightView(savedKind,lampScope(token),Object.fromEntries(ordered.slice(0,500)));
}
function knownLamps(token:string,keys:readonly string[]) {
  const saved=readLamps(token), articles:Snapshot["articles"]={};
  for (const key of keys) {
    if (!articleKey.test(key)) continue;
    const row=saved[key];
    const value={...empty};
    for (const field of fields) if (typeof row?.[field]?.value==="boolean" &&
        Date.now()-row[field]!.at>=0 && Date.now()-row[field]!.at<86400000) value[field]=row[field]!.value;
    if (typeof value.liked==="boolean" || typeof value.added==="boolean") articles[key]=value;
  }
  return articles;
}


// One reader belongs to one verified owner session and one open gallery. A
// confirmed write always wins over a read that was already in progress.
function galleryReader(token: string, creator: string, read: ReadStatus, savedRead?: ReadStatus, initialLikeRead?: ReadStatus) {
  let snapshot: Snapshot = { following: "unknown", articles: {} };
  let active = false, scheduled = false, askedCreator = false, revision = 0, followRevision = 0;
  let current: AbortController | null = null, savedFlight=false;
  let visible = new Set<string>();
  const attempted = new Set<string>();
  const preparing = new Map<string,AbortController>();
  const fullReads = new Set<string>();
  const explicitReads = new Set<string>();
  const snapshotChecked = new Set<string>();
  const versions = new Map<string, number>();
  const updatedAt = new Map<string, number>();
  const listeners = new Set<() => void>();

  function publish(next: Snapshot) {
    snapshot = next;
    for (const listener of listeners) listener();
  }
  function applySaved(savedKeys:string[],reply:OwnerStatusReply,start:number,at:number,askCreator:boolean) {
    const articles={...snapshot.articles}, changes:SavedLamps={};
    for (const key of savedKeys) {
      const row=reply.states?.find(row=>row.key===key), value={...(articles[key] || empty)};
      for (const field of fields) {
        if (typeof row?.[field]==="boolean" && (versions.get(key+"/"+field)||0)<=start && (updatedAt.get(key+"/"+field)||0)<=at) {
          value[field]=row[field]!;
          (changes[key] ??= {})[field]={value:row[field]!,at};
          updatedAt.set(key+"/"+field,at);
        }
      }
      if ((row?.fresh??reply.fresh)!==false && typeof row?.liked==="boolean" && !explicitReads.has(key)) attempted.add(key);
      articles[key]=value;
    }
    const knownFollowing=askCreator && typeof reply.following==="boolean" && followRevision<=start;
    if (knownFollowing) askedCreator=true;
    saveLamps(token,changes);
    publish({articles,following:knownFollowing?reply.following!:snapshot.following});
  }
  function schedule() {
    if (!active || scheduled || current) return;
    scheduled = true;
    void Promise.resolve().then(flush);
  }
  async function flush() {
    scheduled = false;
    if (!active || current) return;
    if (savedRead && !explicitReads.size) {
      const savedKeys=[...visible].filter(key=>!snapshotChecked.has(key) && !preparing.has(key)).slice(0,savedBatch);
      if (savedKeys.length) {
        const start=revision, at=Date.now(), controller=new AbortController();
        const askCreator=Boolean(creator && !askedCreator);
        current=controller; savedFlight=true;
        for (const key of savedKeys) snapshotChecked.add(key);
        let reply:OwnerStatusReply={};
        try { reply=await savedRead({articles:savedKeys,...(askCreator?{creator}:{})},token,controller.signal); } catch { /* Leave unknowns unconfirmed. */ }
        if (controller.signal.aborted || current!==controller || !active) return;
        current=null; savedFlight=false;
        applySaved(savedKeys,reply,start,at,askCreator);
        schedule();
        return;
      }
    }
    const pending = Array.from(new Set([...explicitReads, ...visible])).filter(key => !attempted.has(key) && !preparing.has(key));
    // An explicit membership recheck can use the full legacy response. Visible
    // cards need only their like and never wait for a membership scan.
    const full = fullReads.has(pending[0]);
    const keys = pending.filter(key => fullReads.has(key) === full).slice(0, maxBatch);
    const requested = full ? fields : ["liked"] as const;
    const askCreator = Boolean(creator && !askedCreator);
    if (!askCreator && !keys.length) return;
    const start = revision, at = Date.now();
    const controller = new AbortController();
    current = controller;
    if (askCreator) askedCreator = true;
    const articles = { ...snapshot.articles };
    for (const key of keys) {
      attempted.add(key);
      explicitReads.delete(key);
      fullReads.delete(key);
      const value = { ...(articles[key] || empty) };
      for (const field of requested) if (typeof value[field] !== "boolean") value[field] = "loading";
      articles[key] = value;
    }
    publish({ articles, following: askCreator && typeof snapshot.following !== "boolean" ? "loading" : snapshot.following });
    let reply: OwnerStatusReply = {};
    let missing: OwnerStatus = "unknown";
    try {
      reply = await read({
        ...(askCreator ? { creator } : {}),
        ...(keys.length ? { articles: keys } : {}),
        ...(keys.length && !full ? { fields: ["liked"] } : {}),
      }, token, controller.signal);
    } catch {
      missing = "error";
    }
    if (controller.signal.aborted || current !== controller || !active) return;
    const next = { ...snapshot, articles: { ...snapshot.articles } };
    const changes:SavedLamps={};
    if (askCreator && followRevision <= start) next.following = typeof reply.following === "boolean" ? reply.following : missing;
    for (const key of keys) {
      const row = Array.isArray(reply.states) ? reply.states.find(value => value?.key === key) : undefined;
      const value = { ...next.articles[key] };
      for (const field of fields) {
        if ((versions.get(key + "/" + field) || 0) <= start) {
          if (typeof row?.[field] === "boolean") {
            value[field] = row[field];
            if (savedRead) (changes[key] ??= {})[field]={value:row[field]!,at};
          }
          else if ((full || field === "liked") && typeof value[field] !== "boolean") value[field] = missing;
        }
      }
      next.articles[key] = value;
    }
    current = null;
    if (savedRead) saveLamps(token,changes);
    publish(next);
    schedule();
  }

  return {
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    snapshot: () => snapshot,
    start() { active = true; schedule(); },
    stop() {
      active = false;
      current?.abort(); current = null; savedFlight=false;
      for (const controller of new Set(preparing.values())) controller.abort();
      preparing.clear();
      visible.clear(); attempted.clear(); fullReads.clear(); explicitReads.clear(); snapshotChecked.clear(); askedCreator = false;
    },
    async preparePage(keys:readonly string[], signal:AbortSignal, inline?:OwnerStatusReply|null) {
      if (!active || !savedRead || !ownerSessionActive(token) || signal.aborted) return;
      const ids=[...new Set(keys)].filter(k=>articleKey.test(k) && !preparing.has(k) && !snapshotChecked.has(k));
      if (!ids.length) return;
      const start=revision, at=Date.now(), controller=new AbortController();
      const abort=()=>controller.abort();
      const valid=()=>active && !signal.aborted && !controller.signal.aborted && ownerSessionActive(token);
      const cached=knownLamps(token,ids);
      for(const key of ids) preparing.set(key,controller);
      signal.addEventListener("abort",abort,{once:true});
      // Release the cards at the paint deadline. The original observation can
      // still update this gallery; do not cancel it and launch a duplicate.
      async function resolve() {
        try {
          for (let offset=0;offset<ids.length && valid();offset+=savedBatch) {
            const group=ids.slice(offset,offset+savedBatch);
            const provided=inline?.states;
            let reply:OwnerStatusReply={};
            if (Array.isArray(provided) && group.every(k=>provided.some(s=>s?.key===k))) {
              reply={states:provided.filter(s=>s && group.includes(s.key))};
            } else {
              try { reply=await savedRead!({articles:group},token,controller.signal); }
              catch { /* Still try the authenticated device. */ }
            }
            if (!valid()) return;
            for (const key of group) snapshotChecked.add(key);
            applySaved(group,reply,start,at,false);
          }
          if (!initialLikeRead || !valid()) return;
          const missing=ids.filter(key=>!attempted.has(key) &&
            snapshot.articles[key]?.liked!==true && cached[key]?.liked!==true &&
            (versions.get(key+"/liked")||0)<=start).slice(0,savedBatch);
          if (!missing.length) return;
          const reply=await initialLikeRead({articles:missing,fields:["liked"]},token,controller.signal);
          if (!valid()) return;
          for(const key of reply.waitingFor || []) if(missing.includes(key))attempted.add(key);
          if(reply.states?.length) applySaved(missing,{states:reply.states.map(({key,liked})=>({key,liked}))},start,at,false);
        } catch { /* The normal visible-card reader handles unresolved keys. */ }
        finally {
          clearTimeout(deadline);
          signal.removeEventListener("abort",abort);
          for(const key of ids) if(preparing.get(key)===controller)preparing.delete(key);
          if (active && !signal.aborted) schedule();
        }
      }
      const deadline=setTimeout(abort,8000);
      const ready=resolve();
      const alreadyKnown=ids.some(key=>cached[key]?.liked===true || snapshot.articles[key]?.liked===true);
      let timer:ReturnType<typeof setTimeout>|undefined;
      try {
        await Promise.race([ready,new Promise<void>(release=>{timer=setTimeout(release,inline && alreadyKnown ? 0 : alreadyKnown ? 100 : 350);})]);
      } finally { clearTimeout(timer); }
    },
    show(keys: Set<string>) { visible = keys; schedule(); },
    refreshSaved() {
      if (!savedRead) return;
      snapshotChecked.clear();
      // Don't lose a new native-like event to an older read still in flight.
      if (savedFlight) { current?.abort(); current=null; savedFlight=false; }
      schedule();
    },
    setFollowing(value: boolean) {
      updatedAt.set("following",Date.now());
      followRevision = ++revision; askedCreator = true;
      publish({ ...snapshot, following: value });
    },
    setArticle(key: string, patch: ArticlePatch) {
      const value = { ...(snapshot.articles[key] || empty) };
      const changes:SavedLamps={}, at=Date.now();
      for (const field of fields) {
        if (typeof patch[field] === "boolean") {
          updatedAt.set(key + "/" + field,Date.now());
          versions.set(key + "/" + field, ++revision);
          value[field] = patch[field];
          if (savedRead) (changes[key] ??= {})[field]={value:patch[field]!,at};
        }
      }
      if (savedRead) saveLamps(token,changes);
      publish({ ...snapshot, articles: { ...snapshot.articles, [key]: value } });
    },
    synchronized(detail: OwnerSyncDetail) {
      if (!active || !detail.result) return;
      const result=detail.result, requestTime=detail.requestedAt ?? Date.now();
      const next = {...snapshot, articles:{...snapshot.articles}};
      let changed=false;
      const changes:SavedLamps={};
      const take=(key:string,field:keyof ArticleStatus,value?:boolean) => {
        if (typeof value !== "boolean" || (!(key in next.articles) && !(savedRead && (visible.has(key) || preparing.has(key)))) || (updatedAt.get(key+"/"+field)||0)>requestTime) return;
        next.articles[key]={...(next.articles[key]||empty),[field]:value};
        if (savedRead) (changes[key] ??= {})[field]={value,at:requestTime};
        updatedAt.set(key+"/"+field,requestTime); versions.set(key+"/"+field,++revision); changed=true;
      };
      const follow=(value?:boolean) => {
        if (detail.creator !== creator || typeof value!=="boolean" || (updatedAt.get("following")||0)>requestTime) return;
        updatedAt.set("following",requestTime); followRevision=++revision; next.following=value; changed=true;
      };
      if (detail.action === "status") {
        follow(result.following);
        for (const row of result.states || []) { take(row.key,"liked",row.liked); take(row.key,"added",row.added); }
      } else if (detail.action === "magazines" && detail.article) {
        take(detail.article,"added",result.added);
      } else if (result.verified === true && !result.pending) {
        if (detail.action === "like" || detail.action === "unlike") take(detail.article || "","liked",detail.action==="like");
        if (detail.action === "follow" || detail.action === "unfollow") follow(detail.action==="follow");
      }
      if (detail.action === "magazine-batch" && detail.article) take(detail.article,"added",result.added);
      if (changed) { if (savedRead) saveLamps(token,changes); publish(next); }
    },
    refreshFollowing() {
      askedCreator = false; followRevision = ++revision;
      publish({ ...snapshot, following: "unknown" }); schedule();
    },
    retryMissing() {
      if (savedRead) snapshotChecked.clear();
      if (typeof snapshot.following !== "boolean") askedCreator = false;
      for (const key of visible) {
        if (typeof snapshot.articles[key]?.liked !== "boolean") attempted.delete(key);
      }
      schedule();
    },
    refreshArticle(key: string, changed?: keyof ArticleStatus) {
      attempted.delete(key);
      explicitReads.add(key);
      if (changed !== "liked") fullReads.add(key);
      const next = { ...(snapshot.articles[key] || empty) };
      for (const field of changed ? [changed] : fields) {
        next[field] = "unknown";
        versions.set(key + "/" + field, ++revision);
      }
      publish({ ...snapshot, articles: { ...snapshot.articles, [key]: next } }); schedule();
    },
  };
}

export function useOwnerNoteStatus(token: string, creator: string, articleKeys: readonly string[], read: ReadStatus, wholePage = false, savedRead?: ReadStatus, initialLikeRead?: ReadStatus) {
  const viewportRef = useRef<HTMLDivElement>(null);
  const reader = useMemo(() => galleryReader(token, creator, read,savedRead,initialLikeRead), [token, creator, read,savedRead,initialLikeRead]);
  const state = useSyncExternalStore(reader.subscribe, reader.snapshot, reader.snapshot);
  const keys = articleKeys.join(",");
  const saved = useMemo(() => savedRead ? knownLamps(token,keys.split(",")) : {},[savedRead,token,keys]);

  useLayoutEffect(() => {
    reader.start();
    let away = false;
    const left = () => { away = true; };
    const returned = () => {
      if (away && !document.hidden) { away = false; reader.retryMissing(); }
    };
    const visibility = () => { if (document.hidden) left(); else returned(); };
    function synchronized(event:Event) {
      if (ownerSessionActive(token)) reader.synchronized((event as CustomEvent<OwnerSyncDetail>).detail);
    }
    const native = () => { if (ownerSessionActive(token)) reader.refreshSaved(); };
    if (savedRead) document.addEventListener("insight-owner-native-like-saved",native);
    window.addEventListener(ownerSyncEvent,synchronized);
    window.addEventListener("blur",left);
    window.addEventListener("focus",returned);
    document.addEventListener("visibilitychange",visibility);
    return () => {
      if (savedRead) document.removeEventListener("insight-owner-native-like-saved",native);
      window.removeEventListener(ownerSyncEvent,synchronized);
      window.removeEventListener("blur",left);
      window.removeEventListener("focus",returned);
      document.removeEventListener("visibilitychange",visibility);
      reader.stop();
    };
  }, [reader,token,savedRead]);

  useLayoutEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport) return;
    if (wholePage) {
      reader.show(new Set(keys.split(",").filter(Boolean)));
      return () => reader.show(new Set());
    }
    const cards = Array.from(viewport.querySelectorAll<HTMLElement>("[data-owner-status-key]"));
    const visible = new Set<HTMLElement>();
    const publish = () => reader.show(new Set(Array.from(visible, card => card.dataset.ownerStatusKey!)));
    if (typeof window.IntersectionObserver === "function") {
      const observer = new window.IntersectionObserver(entries => {
        for (const entry of entries) {
          const card = entry.target as HTMLElement;
          if (entry.isIntersecting) visible.add(card); else visible.delete(card);
        }
        publish();
      }, { root: viewport });
      for (const card of cards) observer.observe(card);
      return () => { observer.disconnect(); reader.show(new Set()); };
    }
    // For older mobile browsers measure the scroll viewport, including after
    // expanding a history entry. Hidden and offscreen cards are not fetched.
    function measure() {
      const area = viewport!.getBoundingClientRect();
      visible.clear();
      for (const card of cards) {
        const box = card.getBoundingClientRect();
        if (box.height > 0 && box.width > 0 && box.bottom > area.top && box.top < area.bottom &&
            box.right > area.left && box.left < area.right) visible.add(card);
      }
      publish();
    }
    measure();
    viewport.addEventListener("scroll", measure, { passive: true });
    viewport.addEventListener("toggle", measure, true);
    window.addEventListener("resize", measure);
    return () => {
      viewport.removeEventListener("scroll", measure);
      viewport.removeEventListener("toggle", measure, true);
      window.removeEventListener("resize", measure);
      reader.show(new Set());
    };
  }, [reader, keys, wholePage]);

  const articles = {...saved,...state.articles};
  for (const [key,last] of Object.entries(saved)) {
    const current=state.articles[key];
    if (!current) continue;
    articles[key]={
      liked:typeof current.liked==="boolean"?current.liked:typeof last.liked==="boolean"?last.liked:current.liked,
      added:typeof current.added==="boolean"?current.added:typeof last.added==="boolean"?last.added:current.added,
    };
  }
  return { ...state, articles, confirmedArticles:state.articles, viewportRef, setFollowing: reader.setFollowing, setArticle: reader.setArticle,
    preparePage: reader.preparePage, refreshArticle: reader.refreshArticle, refreshFollowing: reader.refreshFollowing };
}
