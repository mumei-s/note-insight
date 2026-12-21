import { ACTIVE_ACCOUNT_KEY, EXPLICIT_LOGOUT_KEY_PREFIX, INSIGHT_TOKEN_KEY } from "./insight-account-store";
import { readSavedInsightView, writeSavedInsightView } from "./insight-saved-view";

export function ownerSessionActive(token: string) {
  const account = localStorage.getItem(ACTIVE_ACCOUNT_KEY);
  return !!token && localStorage.getItem(INSIGHT_TOKEN_KEY) === token &&
    (!account || account.toLowerCase() === "ss_yr") && localStorage.getItem(EXPLICIT_LOGOUT_KEY_PREFIX + "ss_yr") !== "1";
}

// The owner session, not the creator whose list is open, owns each observation.
// Keep the existing key so upgrades can use confirmed values on their first paint.
export const savedKind = "owner-gallery-lamps";
export const articleKey = /^n[0-9a-f]{12}$/;
export const freshWindow = 300000;
// A missing viewer flag (even on an article with zero likes) proves nothing.
// Only a live, authenticated reply may fall back to its own request time.
export function confirmedLike(reply: {pending?:boolean; verified?:boolean; fresh?:boolean;
    states?:{key:string; liked?:boolean; observedAt?:number; fresh?:boolean; verified?:boolean}[]} | undefined,
    key:string, fallbackAt?:number, since=0) {
  if (!reply || reply.pending || reply.verified===false || reply.fresh===false) return;
  const row=reply.states?.find(r=>r.key===key), at=row?.observedAt??fallbackAt;
  const now=Date.now();
  if (typeof row?.liked!=="boolean" || row.fresh===false || row.verified===false ||
      typeof at!=="number" || !Number.isSafeInteger(at) || at<=0 || at<since || at>now || now-at>=freshWindow) return;
  return {key,liked:row.liked,observedAt:at};
}
export type SavedLamp = {value:boolean; at:number; verified?:boolean; count?:number; actionAt?:number; pendingAt?:number};
export type SavedLamps = Record<string, Partial<Record<"liked"|"added",SavedLamp>>>;
export const lampScope = (token:string) => ({account:"ss_yr",token});
export function readLamps(token:string): SavedLamps {
  return (ownerSessionActive(token) && readSavedInsightView<SavedLamps>(savedKind,lampScope(token))?.value) || {};
}

export function currentLamp(lamp?:SavedLamp) {
  return lamp && typeof lamp.value==="boolean" && Number.isFinite(lamp.at) && lamp.at>0 && lamp.at<=Date.now() ? lamp : undefined;
}

export function preferLike(prior:SavedLamp|undefined, next:SavedLamp) {
  if (!currentLamp(next)) return prior;
  if (!prior || !currentLamp(prior)) return next;
  // A native hint invalidates just this key. It cannot supply a viewer flag.
  if (next.pendingAt && next.at===prior.at && next.value===prior.value)
    return {...prior,pendingAt:Math.max(prior.pendingAt||0,next.pendingAt)};
  if (prior.pendingAt) {
    if (!next.verified || next.at<prior.pendingAt) return prior;
    // An early read when returning from note can precede durable publication
    // of the change made during that visit. This barrier survives tab reload.
    if (prior.actionAt!==undefined && prior.actionAt<prior.pendingAt && next.at<=prior.at)
      return {...next,at:prior.at,actionAt:next.at};
  }
  // Pre-upgrade page copies were stamped at download time, even for old OFF.
  if (!prior.verified && !prior.value && next.verified && next.value) return next;
  if (next.at<prior.at || next.at===prior.at && next.value!==prior.value &&
      (next.actionAt===undefined || next.actionAt<(prior.actionAt||0))) return prior;
  if (next.at===prior.at && next.value===prior.value) {
    const merged={...prior,...next};
    delete merged.pendingAt;
    return merged;
  }
  return next;
}

export function saveLamps(token:string, changes:SavedLamps) {
  if (!ownerSessionActive(token) || !Object.keys(changes).length) return;
  const saved=readLamps(token);
  let changed=false;
  for (const [key,row] of Object.entries(changes)) {
    if (!articleKey.test(key)) continue;
    const prior=saved[key] || {};
    if (row.liked) {
      const liked=preferLike(prior.liked,row.liked);
      if (liked && JSON.stringify(liked)!==JSON.stringify(prior.liked)) {prior.liked=liked;changed=true;}
    }
    if (row.added && (!prior.added || row.added.at>=prior.added.at)) {prior.added=row.added;changed=true;}
    saved[key]=prior;
  }
  if (!changed) return;
  const ordered=Object.entries(saved).filter(([key])=>articleKey.test(key))
    .sort(([,a],[,b])=>Math.max(b.liked?.at||0,b.added?.at||0)-Math.max(a.liked?.at||0,a.added?.at||0));
  writeSavedInsightView(savedKind,lampScope(token),Object.fromEntries(ordered.slice(0,500)));
}
