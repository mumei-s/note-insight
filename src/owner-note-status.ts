import { useLayoutEffect, useMemo, useRef, useSyncExternalStore } from "react";

import { articleKey, confirmedLike, currentLamp, freshWindow, lampScope, preferLike, readLamps, saveLamps, type SavedLamp, type SavedLamps } from "./owner-note-lamps";
import { readSavedInsightView, writeSavedInsightView } from "./insight-saved-view";
import { coversLikeRead, ownerSyncEvent, ownerSessionActive, pendingOwnerRequests, reconcileDeviceLike, type OwnerSyncDetail } from "./owner-note-remote";

export type OwnerStatus = boolean | "unknown" | "loading" | "error";
type ArticleStatus = { liked: OwnerStatus; added: OwnerStatus };
type ArticlePatch = { liked?: boolean; added?: boolean };
export type OwnerStatusRequest = { creator?: string; articles?: string[]; fields?: ["liked"] };
export type OwnerStatusReply = { pending?:boolean; verified?:boolean; fresh?:boolean; observedAt?:number; checked?:string[]; waitingFor?:string[]; following?: boolean; states?: ({ key: string; verified?:boolean; fresh?:boolean; observedAt?:number; likeCount?:number } & ArticlePatch)[] };
type ReadStatus = (args: OwnerStatusRequest, token: string, signal: AbortSignal, since?: number) => Promise<OwnerStatusReply>;
type ReturnCheck = "checking" | "waiting" | "retry";
type Snapshot = { counts?:Record<string,number>; returnChecks?: Record<string,ReturnCheck>; following: OwnerStatus; articles: Record<string, ArticleStatus> };
const empty: ArticleStatus = { liked: "unknown", added: "unknown" };
const fields = ["liked", "added"] as const;
const maxBatch = 4;
const savedBatch = 12;
const visitKind = "owner-gallery-visit";
type Visit = {key:string; at:number};
function knownLamps(token:string,keys:readonly string[]) {
  const saved=readLamps(token), articles:Snapshot["articles"]={};
  for (const key of keys) {
    if (!articleKey.test(key)) continue;
    const row=saved[key];
    const value={...empty};
    const liked=currentLamp(row?.liked), added=currentLamp(row?.added);
    if (liked && (liked.value || !liked.pendingAt && liked.verified && Date.now()-liked.at<freshWindow))
      value.liked=liked.value;
    if (added && Date.now()-added.at<86400000) value.added=added.value;
    if (typeof value.liked==="boolean" || typeof value.added==="boolean") articles[key]=value;
  }
  return articles;
}

function nativeHint(event:Event) {
  try {
    const hint=JSON.parse((event as CustomEvent).detail);
    if (typeof hint?.article==="string" && articleKey.test(hint.article) &&
        Number.isSafeInteger(hint.observedAt) && hint.observedAt>0 && hint.observedAt<=Date.now())
      return {key:String(hint.article),at:Number(hint.observedAt)};
  } catch { /* Ignore malformed page signals. */ }
}

// A save can arrive after the dialog closes. Queue a targeted read only for
// protected local lamps that would otherwise hide a newer saved status.
export function rememberNativeSaves(token:string) {
  if (!token) return;
  const remember=(event:Event)=>{
    const hint=nativeHint(event);
    if (!hint || !ownerSessionActive(token)) return;
    const lamp=readLamps(token)[hint.key]?.liked;
    if (lamp && hint.at>Math.max(lamp.actionAt||0,lamp.pendingAt||0))
      saveLamps(token,{[hint.key]:{liked:{...lamp,pendingAt:hint.at}}});
  };
  document.addEventListener("insight-owner-native-like-saved",remember,true);
  return ()=>document.removeEventListener("insight-owner-native-like-saved",remember,true);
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
  const returning = new Map<string,AbortController>();
  const returnedAt = new Map<string,number>();
  const visitStart = new Map<string,number>();
  const nativeReads = new Map<string,{at:number;controller:AbortController}>();
  let visit:Visit | undefined;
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
  // One merge for the inline page, saved snapshot, and connected reader. The
  // age of a copy never advances merely because a gallery was opened again.
  function applySaved(savedKeys:string[],reply:OwnerStatusReply,start:number,at:number,askCreator:boolean,
      device=false, missing?:OwnerStatus) {
    const articles={...snapshot.articles}, changes:SavedLamps={};
    const saved=readLamps(token), counts={...snapshot.counts};
    for (const key of savedKeys) {
      const row=reply.pending ? undefined : reply.states?.find(row=>row.key===key);
      const value={...(articles[key] || empty)};
      if (!snapshot.returnChecks?.[key] && (versions.get(key+"/liked")||0)<=start) {
        const last=currentLamp(saved[key]?.liked);
        const fresh=(row?.fresh??reply.fresh)!==false;
        const stamp=row?.observedAt;
        let best=last;
        if (typeof row?.liked==="boolean" && row.verified!==false && reply.verified!==false &&
            (!reply.checked || confirmedLike(reply,key,at))) {
          // Old clients did not date the individual fields. Undated copies
          // cannot reverse a newer confirmed action, nor prove an expired OFF.
          const dated=stamp!==undefined && Number.isSafeInteger(stamp) && stamp>0 && stamp<=Date.now();
          const compatible=stamp===undefined && !last?.pendingAt &&
            (device || !last || (!last.verified && row.liked && !last.value));
          if ((dated || compatible) && (fresh || row.liked || dated && !!last && stamp>last.at)) {
            const candidate:SavedLamp={value:row.liked,at:dated?stamp:at,
              verified:dated || device, ...(row.likeCount!==undefined?{count:row.likeCount}:{})};
            best=preferLike(last,candidate);
            if (best!==last && savedRead) (changes[key] ??= {}).liked=best;
          }
        }
        if (best?.pendingAt) {
          attempted.add(key);
          void nativeSaved(key,best.pendingAt);
        }
        // A dated removal that postdates the last known ON must also clear
        // the display copy. A missing or expired OFF by itself proves nothing.
        const removal=last?.value && best?.value===false && best.verified && best.at>last.at;
        const usable=best && (best.value || !best.pendingAt && (removal ||
          best.verified && Date.now()-best.at<freshWindow || row?.liked===false && fresh && stamp===undefined));
        if (best && usable && (best.at>=(updatedAt.get(key+"/liked")||0) ||
            last?.verified===false && !last.value && best.verified && best.value)) {
          value.liked=best.value;
          if (typeof best.count==="number") counts[key]=best.count;
          else if (last?.value!==best.value) delete counts[key];
          updatedAt.set(key+"/liked",best.at);
          if (!explicitReads.has(key)) attempted.add(key);
        } else if (typeof value.liked!=="boolean") value.liked=missing || "unknown";
      }
      if ((versions.get(key+"/added")||0)<=start && (updatedAt.get(key+"/added")||0)<=at) {
        if (typeof row?.added==="boolean") {
          value.added=row.added;
          (changes[key] ??= {}).added={value:row.added,at};
          updatedAt.set(key+"/added",at);
        } else if (missing && value.added==="loading") value.added=missing;
      }
      articles[key]=value;
    }
    const knownFollowing=askCreator && typeof reply.following==="boolean" && followRevision<=start;
    if (knownFollowing) askedCreator=true;
    if (savedRead) saveLamps(token,changes);
    const following=knownFollowing?reply.following!:askCreator && followRevision<=start && missing?missing:snapshot.following;
    publish({...snapshot,articles,counts,following});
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
      const unchecked=[...visible].filter(key=>!snapshotChecked.has(key) && !preparing.has(key)).slice(0,savedBatch);
      const saved=unchecked.length ? readLamps(token) : {};
      // A classic page cache hit skips preparePage. Restore known rows here
      // before requesting the subset with missing or expired observations.
      const warm=unchecked.filter(key=>{
        const lamp=currentLamp(saved[key]?.liked);
        return !snapshot.articles[key] && lamp?.verified && !lamp.pendingAt && Date.now()-lamp.at<freshWindow;
      });
      for (const key of warm) snapshotChecked.add(key);
      if (warm.length) applySaved(warm,{},revision,Date.now(),false);
      const savedKeys=unchecked.filter(key=>!snapshotChecked.has(key));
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
    publish({ ...snapshot, articles, following: askCreator && typeof snapshot.following !== "boolean" ? "loading" : snapshot.following });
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
    current = null;
    applySaved(keys,reply,start,at,askCreator,!savedRead,missing);
    schedule();
  }

  // Only an explicit trip to the original article invalidates a known lamp.
  // Keep the visit across an Android tab discard, scoped to this owner session.
  function visitArticle(key:string) {
    if (!articleKey.test(key) || !ownerSessionActive(token)) return;
    visit={key,at:Date.now()};
    visitStart.set(key,visit.at);
    writeSavedInsightView(visitKind,lampScope(token),visit);
  }
  function documentHidden() { return typeof document!=="undefined" && document.hidden; }
  function savedVisit() {
    return readSavedInsightView<Visit>(visitKind,lampScope(token))?.value;
  }
  function restoreVisit(keys?:readonly string[]) {
    if (!active || !initialLikeRead || !ownerSessionActive(token)) return false;
    if (keys && visit) return false; // The tab has not left yet.
    const pending=keys ? savedVisit() : visit;
    if (!pending || !articleKey.test(pending.key) || !Number.isFinite(pending.at) ||
        (keys && (!keys.includes(pending.key) || returnedAt.has(pending.key)))) return false;
    visit=undefined;
    if (Date.now()-pending.at>30*60000 || pending.at>Date.now()) return false;
    visitStart.set(pending.key,pending.at);
    // A second trip is distinct from duplicate focus/pageshow events.
    returning.get(pending.key)?.abort();
    returning.delete(pending.key);
    const known=readLamps(token)[pending.key]?.liked;
    if (known?.verified && (known.actionAt||0)>pending.at) {
      writeSavedInsightView(visitKind,lampScope(token),null);
      setArticle(pending.key,{liked:known.value},known.count,known.actionAt);
      return true;
    }
    void checkReturnedLike(pending.key);
    return true;
  }
  function finishReturn(next:Snapshot,key:string) {
    if (!next.returnChecks?.[key]) return;
    next.returnChecks={...next.returnChecks};
    delete next.returnChecks[key];
    const stored=savedVisit();
    if (stored?.key===key && stored.at<=(returnedAt.get(key)||0) && !visit)
      writeSavedInsightView(visitKind,lampScope(token),null);
  }
  function setArticle(key: string, patch: ArticlePatch, observedCount?:number, actionAt=Date.now(), at=actionAt) {
    if (typeof patch.liked==="boolean") {
      if (!ownerSessionActive(token) || (updatedAt.get(key+"/liked")||0)>at) return;
      const known=currentLamp(readLamps(token)[key]?.liked);
      const best=preferLike(known,{value:patch.liked,at,verified:true,actionAt});
      if (!best || best===known || best.value!==patch.liked) return;
      at=best.at;
      attempted.add(key);
    }
    const value = { ...(snapshot.articles[key] || empty) };
    const changes:SavedLamps={};
    for (const field of fields) {
      if (typeof patch[field] === "boolean") {
        updatedAt.set(key + "/" + field,at);
        versions.set(key + "/" + field, ++revision);
        value[field] = patch[field];
        if (savedRead) (changes[key] ??= {})[field]={value:patch[field]!,at};
      }
    }
    const counts={...snapshot.counts};
    if (typeof patch.liked==="boolean") {
      delete counts[key];
      if (typeof observedCount==="number" && Number.isSafeInteger(observedCount) && observedCount>=0) counts[key]=observedCount;
      const lamp=changes[key]?.liked;
      if (lamp) {
        lamp.verified=true;
        lamp.actionAt=actionAt;
        if (key in counts) lamp.count=counts[key];
      }
    }
    if (savedRead) saveLamps(token,changes);
    const next={ ...snapshot, counts, articles: { ...snapshot.articles, [key]: value } };
    if (typeof patch.liked==="boolean") finishReturn(next,key);
    publish(next);
  }
  // The native notification can arrive after an early negative, or while a
  // device check is pending. Only the authenticated one-field read is proof.
  async function nativeSaved(key:string, observedAt:number) {
    if (!active || !savedRead || !ownerSessionActive(token) || !articleKey.test(key) ||
        !Number.isSafeInteger(observedAt) || observedAt<=0 || observedAt>Date.now() ||
        (!visible.has(key) && !preparing.has(key) && !(key in snapshot.articles))) return;
    const previous=nativeReads.get(key);
    const superseded=()=>observedAt<(visitStart.get(key)||0) ||
      observedAt<=(readLamps(token)[key]?.liked?.actionAt||0);
    if ((previous && previous.at>=observedAt) || superseded()) return;
    previous?.controller.abort();
    const controller=new AbortController();
    nativeReads.set(key,{at:observedAt,controller});
    try {
      const reply=await savedRead({articles:[key],fields:["liked"]},token,controller.signal);
      const row=reply.states?.find(row=>row.key===key);
      const confirmedAt=row?.observedAt??reply.observedAt;
      if (!active || controller.signal.aborted || !ownerSessionActive(token) || superseded() ||
          typeof row?.liked!=="boolean" || !confirmedLike(reply,key,confirmedAt,observedAt) ||
          typeof confirmedAt!=="number" || !Number.isFinite(confirmedAt) ||
          confirmedAt<observedAt || confirmedAt>Date.now()) return;
      returning.get(key)?.abort();
      returnedAt.set(key,Math.max(returnedAt.get(key)||0,confirmedAt));
      attempted.add(key);
      snapshotChecked.add(key);
      const count=row.likeCount ?? (snapshot.articles[key]?.liked===row.liked ? snapshot.counts?.[key] : undefined);
      // A save from the visit may predate an early negative reply on return.
      // Its event time is authoritative; keep the return read as a barrier.
      setArticle(key,{liked:row.liked},count,confirmedAt,Math.max(confirmedAt,returnedAt.get(key)||0));
      reconcileDeviceLike(token,key,row.liked,confirmedAt);
    } catch { /* Never turn a missing receipt into a new action. */ }
    finally {
      if (nativeReads.get(key)?.controller===controller) nativeReads.delete(key);
    }
  }
  async function checkReturnedLike(key:string) {
    if (!active || !initialLikeRead || !articleKey.test(key) || returning.has(key) || !ownerSessionActive(token)) return;
    const controller=new AbortController(), at=Date.now(), stamp=++revision;
    returning.set(key,controller);
    returnedAt.set(key,at);
    versions.set(key+"/liked",stamp);
    updatedAt.set(key+"/liked",at);
    attempted.add(key);
    snapshotChecked.add(key);
    const mark=(state:ReturnCheck)=>publish({...snapshot,returnChecks:{...snapshot.returnChecks,[key]:state},
      articles:{...snapshot.articles,[key]:{...(snapshot.articles[key]||empty),liked:state==="retry"?"error":"loading"}}});
    mark("checking");
    try {
      // Bypass the ordinary five-minute snapshot, even for an explicit false.
      // Only read the viewer flag. Never replay an action or request magazines.
      let reply:OwnerStatusReply={};
      try { reply=await initialLikeRead({articles:[key],fields:["liked"]},token,controller.signal,at); }
      catch { /* An uncertain response must not enable another write. */ }
      if (!active || controller.signal.aborted || !ownerSessionActive(token) || versions.get(key+"/liked")!==stamp) return;
      const row=reply.states?.find(r=>r.key===key);
      if (typeof row?.liked==="boolean" && confirmedLike(reply,key,at,at))
        setArticle(key,{liked:row.liked},row.likeCount,visitStart.get(key)||0,row.observedAt??at);
      if (snapshot.returnChecks?.[key]) mark(reply.waitingFor?.includes(key)?"waiting":"retry");
    } finally {
      if (returning.get(key)===controller) returning.delete(key);
    }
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
      for (const controller of returning.values()) controller.abort();
      returning.clear(); returnedAt.clear();
      for (const {controller} of nativeReads.values()) controller.abort();
      nativeReads.clear(); visitStart.clear();
      visible.clear(); attempted.clear(); fullReads.clear(); explicitReads.clear(); snapshotChecked.clear(); askedCreator = false;
    },
    async preparePage(keys:readonly string[], signal:AbortSignal, inline?:OwnerStatusReply|null) {
      if (!active || !savedRead || !ownerSessionActive(token) || signal.aborted) return;
      const pageKeys=[...new Set(keys)].filter(k=>articleKey.test(k));
      // snapshotChecked suppresses network requests only. A revisited page can
      // carry a newer observation even if its first lookup is still queued.
      const revisited=pageKeys.filter(k=>snapshotChecked.has(k) && inline?.states?.some(r=>r.key===k && typeof r.liked==="boolean"));
      if (revisited.length && inline?.states)
        applySaved(revisited,{...inline,states:inline.states.map(({added,...like})=>like)},revision,Date.now(),false);
      const ids=pageKeys.filter(k=>!preparing.has(k) && !snapshotChecked.has(k));
      if (!ids.length) return;
      const start=revision, at=Date.now(), controller=new AbortController();
      if (!documentHidden()) restoreVisit(keys);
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
            const supplied=group.filter(key=>provided?.some(row=>row?.key===key));
            for (const key of group) snapshotChecked.add(key);
            if (supplied.length) applySaved(supplied,inline!,start,at,false);
            const rest=group.filter(key=>!supplied.includes(key));
            if (!rest.length) continue;
            const saved=readLamps(token);
            const need=rest.filter(key=>{
              const lamp=currentLamp(saved[key]?.liked);
              return !lamp || !lamp.pendingAt && (!lamp.verified || at-lamp.at>=freshWindow);
            });
            if (need.length) try { reply=await savedRead!({articles:need},token,controller.signal); }
            catch { /* Still try the authenticated device. */ }
            if (!valid()) return;
            applySaved(rest,reply,start,at,false);
          }
          if (!initialLikeRead || !valid()) return;
          const missing=ids.filter(key=>!attempted.has(key) &&
            snapshot.articles[key]?.liked!==true && cached[key]?.liked!==true &&
            (versions.get(key+"/liked")||0)<=start).slice(0,savedBatch);
          if (!missing.length) return;
          const checkedAt=Date.now();
          const reply=await initialLikeRead({articles:missing,fields:["liked"]},token,controller.signal);
          if (!valid()) return;
          // A successful read can legitimately omit the flag. Do not repeat
          // that same read at first intersection. The card can retry explicitly.
          for(const key of reply.checked || reply.waitingFor || []) if(missing.includes(key))attempted.add(key);
          if(reply.states?.length && !reply.pending) applySaved(missing,{...reply,
            states:reply.states.map(({key,liked,observedAt,fresh,likeCount,verified})=>({key,liked,observedAt,fresh,likeCount,verified}))},
            start,checkedAt,false,true);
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
      const alreadyKnown=ids.some(key=>typeof cached[key]?.liked==="boolean" || typeof snapshot.articles[key]?.liked==="boolean");
      let timer:ReturnType<typeof setTimeout>|undefined;
      try {
        await Promise.race([ready,new Promise<void>(release=>{timer=setTimeout(release,alreadyKnown ? 0 : 350);})]);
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
    setArticle, visitArticle, restoreVisit, checkReturnedLike, nativeSaved,
    lastReturn: (key:string) => returnedAt.get(key) || 0,
    synchronized(detail: OwnerSyncDetail) {
      if (!active) return;
      if (detail.action==="status" && detail.articles?.length) {
        for (const key of detail.articles) {
          if (!snapshot.returnChecks?.[key] || (detail.requestedAt??0)<(returnedAt.get(key)||0)) continue;
          if (!confirmedLike(detail.result,key,detail.requestedAt,returnedAt.get(key)))
            publish({...snapshot,returnChecks:{...snapshot.returnChecks,[key]:"retry"}});
        }
      }
      if (!detail.result || detail.error) return;
      const result=detail.result, requestTime=detail.requestedAt ?? Date.now();
      const saved=readLamps(token);
      const next = {...snapshot, articles:{...snapshot.articles}};
      let changed=false;
      const changes:SavedLamps={};
      const take=(key:string,field:keyof ArticleStatus,value?:boolean,at=requestTime) => {
        if (typeof value !== "boolean" || (!(key in next.articles) && !(savedRead && (visible.has(key) || preparing.has(key)))) || (updatedAt.get(key+"/"+field)||0)>at) return;
        const lamp:SavedLamp={value,at};
        if (field==="liked") {
          if (result.pending || result.verified===false || !articleKey.test(key)) return;
          lamp.verified=true;
          if (detail.action==="like" || detail.action==="unlike") lamp.actionAt=at;
          else if (next.returnChecks?.[key]) lamp.actionAt=visitStart.get(key)||0;
          const best=preferLike(saved[key]?.liked,lamp);
          if (!best || best.at!==at || best.value!==value) return;
          attempted.add(key);
          finishReturn(next,key);
          if (next.counts?.[key]!==undefined) {next.counts={...next.counts};delete next.counts[key];}
        }
        next.articles[key]={...(next.articles[key]||empty),[field]:value};
        if (savedRead) (changes[key] ??= {})[field]=lamp;
        updatedAt.set(key+"/"+field,at); versions.set(key+"/"+field,++revision); changed=true;
      };
      const follow=(value?:boolean) => {
        if (detail.creator !== creator || typeof value!=="boolean" || (updatedAt.get("following")||0)>requestTime) return;
        updatedAt.set("following",requestTime); followRevision=++revision; next.following=value; changed=true;
      };
      if (detail.action === "status") {
        follow(result.following);
        for (const row of result.states || []) {
          if (!detail.articles?.includes(row.key)) continue;
          const like=confirmedLike(result,row.key,requestTime,returnedAt.get(row.key));
          if (like && (!detail.fields || detail.fields.includes("liked"))) take(row.key,"liked",like.liked,like.observedAt);
          if (!detail.fields || detail.fields.includes("added")) take(row.key,"added",row.added);
        }
      } else if (detail.action === "magazines" && detail.article) {
        take(detail.article,"added",result.added);
      } else if (result.verified!==false && (result.verified===true || typeof result.already==="boolean") && !result.pending) {
        if (detail.action === "like" || detail.action === "unlike") take(detail.article || "","liked",detail.action==="like",result.observedAt??requestTime);
        if (detail.action === "follow" || detail.action === "unfollow") follow(detail.action==="follow");
      }
      if (detail.action === "magazine-batch" && detail.article && !result.pending && result.verified!==false &&
          detail.changes?.length && detail.changes.every(c=>result.changes?.some(m=>
            m.magazine===c.magazine && m.verified===true && !m.pending && !m.error && m.added===c.added)))
        take(detail.article,"added",result.added);
      if (changed) { if (savedRead) saveLamps(token,changes); publish(next); }
    },
    refreshFollowing() {
      askedCreator = false; followRevision = ++revision;
      publish({ ...snapshot, following: "unknown" }); schedule();
    },
    retryMissing() {
      // The existing queue observer already resumes pending jobs on focus.
      // Do not issue a second page lookup for those cards or for known likes.
      const jobs=pendingOwnerRequests(token);
      if (typeof snapshot.following !== "boolean") askedCreator = false;
      for (const key of visible) {
        if (snapshot.returnChecks?.[key] || typeof snapshot.articles[key]?.liked==="boolean" ||
            jobs.some(j=>coversLikeRead(j,key) || j.article===key && (j.action==="like" || j.action==="unlike"))) continue;
        if (savedRead) snapshotChecked.delete(key);
        attempted.delete(key);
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
      if (document.hidden) return;
      if (!reader.restoreVisit() && away) reader.retryMissing();
      away = false;
    };
    const visibility = () => { if (document.hidden) left(); else returned(); };
    function synchronized(event:Event) {
      if (ownerSessionActive(token)) reader.synchronized((event as CustomEvent<OwnerSyncDetail>).detail);
    }
    const native = (event:Event) => {
      if (!ownerSessionActive(token)) return;
      const detail=(event as CustomEvent).detail;
      if (detail==null) { reader.refreshSaved(); return; } // Older installed script.
      const hint=nativeHint(event);
      if (hint) void reader.nativeSaved(hint.key,hint.at);
    };
    if (savedRead) document.addEventListener("insight-owner-native-like-saved",native);
    window.addEventListener(ownerSyncEvent,synchronized);
    window.addEventListener("pagehide",left);
    window.addEventListener("pageshow",returned);
    window.addEventListener("blur",left);
    window.addEventListener("focus",returned);
    document.addEventListener("visibilitychange",visibility);
    return () => {
      if (savedRead) document.removeEventListener("insight-owner-native-like-saved",native);
      window.removeEventListener(ownerSyncEvent,synchronized);
      window.removeEventListener("pagehide",left);
      window.removeEventListener("pageshow",returned);
      window.removeEventListener("blur",left);
      window.removeEventListener("focus",returned);
      document.removeEventListener("visibilitychange",visibility);
      reader.stop();
    };
  }, [reader,token,savedRead]);

  useLayoutEffect(() => {
    if (keys && !document.hidden) reader.restoreVisit(keys.split(","));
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
      liked:state.returnChecks?.[key]?current.liked:typeof current.liked==="boolean"?current.liked:typeof last.liked==="boolean"?last.liked:current.liked,
      added:typeof current.added==="boolean"?current.added:typeof last.added==="boolean"?last.added:current.added,
    };
  }
  return { ...state, articles, confirmedArticles:state.articles, viewportRef, setFollowing: reader.setFollowing, setArticle: reader.setArticle,
    visitArticle:reader.visitArticle, checkReturnedLike:reader.checkReturnedLike, lastReturn:reader.lastReturn,
    preparePage: reader.preparePage, refreshArticle: reader.refreshArticle, refreshFollowing: reader.refreshFollowing };
}
