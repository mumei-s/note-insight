import {ownerSessionActive,articleKey,lampScope} from "./owner-note-lamps";
import {savedInsightViewKey} from "./insight-saved-view";

// Separate from the most recently opened picker and its catalog. Neither
// a title nor the article-wide added bit identifies a particular destination.
export type Membership = {
  added:boolean; at:number; requestedAt:number; jobId?:string; anyAdded?:boolean;
};
export type MembershipMap = Record<string, Membership>;
const magazineKey=/^m[0-9a-f]{12}$/;
export const membershipStorageKey=(token:string)=>savedInsightViewKey("owner-magazine-confirmed",lampScope(token));
type Index=Record<string,MembershipMap>;
let cache:{scope:string;raw:string|null;rows:Index;volatile?:boolean}|undefined;
function load(token:string):Index {
  if (!ownerSessionActive(token)) return {};
  const scope=membershipStorageKey(token);
  if(cache?.scope===scope && cache.volatile) return cache.rows;
  try {
    const raw=localStorage.getItem(scope);
    if(cache?.scope===scope && cache.raw===raw)return cache.rows;
    const rows:Index={};
    for(const entry of JSON.parse(raw||"[]")) {
      const [a,m,r]=entry;
      if(articleKey.test(a)&&magazineKey.test(m)&&typeof r?.added==="boolean" &&
          Number.isSafeInteger(r.at)&&r.at>0&&Number.isSafeInteger(r.requestedAt))
        (rows[a]??={})[m]=r;
    }
    cache={scope,raw,rows};return rows;
  } catch {return cache?.scope===scope?cache.rows:{};}
}
export function memberships(token:string,article:string):MembershipMap {
  return articleKey.test(article) ? load(token)[article]||{} : {};
}
export function recordMemberships(token:string,article:string,updates:MembershipMap) {
  if(!ownerSessionActive(token)||!articleKey.test(article))return false;
  const rows=load(token), prior=rows[article]||{}, next={...prior};
  let changed=false;
  for (const [key,r] of Object.entries(updates)) {
    if(!magazineKey.test(key)||typeof r.added!=="boolean"||!Number.isSafeInteger(r.at)||r.at<=0||
       !Number.isSafeInteger(r.requestedAt)||r.requestedAt<=0)continue;
    const old=prior[key];
    if(old && (old.at>r.at || old.requestedAt>r.requestedAt ||
      old.at===r.at && (old.added!==r.added && (!r.jobId||old.requestedAt>=r.requestedAt) ||
        old.added===r.added && (!r.jobId||old.jobId===r.jobId))))continue;
    next[key]=r;changed=true;
  }
  if(!changed)return false;
  rows[article]=next;
  const entries=Object.entries(rows).flatMap(([a,list])=>Object.entries(list).map(([m,r])=>[a,m,r] as const))
    .sort((a,b)=>b[2].at-a[2].at);
  for(const [a,m] of entries.splice(1000)){
    delete rows[a][m];if(!Object.keys(rows[a]).length)delete rows[a];
  }
  const scope=membershipStorageKey(token),raw=JSON.stringify(entries);
  cache={scope,raw,rows};
  try {localStorage.setItem(scope,raw);} catch {cache.volatile=true;}
  return true;
}
export function magazineLamp(proofs:MembershipMap) {
  const entries=Object.values(proofs);
  if(entries.some(entry=>entry.added))return true;
  const latest=entries.sort((a,b)=>b.at-a.at)[0];
  return latest?.anyAdded;
}
