import assert from "node:assert/strict";
import {parseTagApi,parseTagPage,validTag} from "../supabase/functions/insight-tag-feed/feed.ts";

const key = (x: number) => "n"+x.toString(16).padStart(12,"0");
const card = (i:number)=>`<div><a aria-label="記事${i}" title="記事${i}" href="https://note.com/creator_${i}/n/${key(i)}"></a><img src="https://assets.st-note.com/production/uploads/images/${i}/cover.png"><h3>記事${i}</h3><a data-name="avatar" aria-label="著者${i}のプロフィールへ"></a><time datetime="2026-12-04T00:01:00.000Z"></time></div>`;
Deno.test("tag validation supports arbitrary Japanese and Latin tags",()=>{
  for(const [input,want] of [[" #タイミー ","タイミー"],["＃育児日記","育児日記"],["#TypeScript","TypeScript"],["#絵🎨","絵🎨"],["自己紹介","自己紹介"]])assert.equal(validTag(input),want);
  for(const value of [".","..","a b","","#","a".repeat(81)])assert.equal(validTag(value),"");
});
Deno.test("HTML cards preserve public feed order, remove duplicates and respect count",()=>{
  const html="<main>"+card(2)+card(2)+Array.from({length:59},(_,i)=>card(i+3)).join("")+"</main>";
  for(const n of [1,13,50])assert.equal(parseTagPage(html,n).length,n);
  const rows=parseTagPage(html,2);
  assert.deepEqual(rows.map(r=>r.key),[key(2),key(3)]);
  assert.equal(rows[0].author,"著者2");
  assert.equal(rows[0].thumbnail,"https://assets.st-note.com/production/uploads/images/2/cover.png?width=360&frame=1");
  assert.throws(()=>parseTagPage("<main>表示できません 50件</main>",50),/UNRECOGNIZED/);
  assert.deepEqual(parseTagPage("<main>0件</main>",50),[]);
});
Deno.test("API fallback sorts newest first, excludes drafts and rejects malformed results",()=>{
  const row=(i:number, day:number)=>({key:key(i),name:"記事"+i,status:"published",publish_at:`2026-12-0${day}T00:00:00Z`,user:{urlname:"someone",nickname:"著者"}});
  const res=parseTagApi({data:{notes:[row(1,1),row(3,3),row(3,3),{...row(4,4),status:"draft"},row(2,2)]}},2);
  assert.deepEqual(res.map(x=>x.key),[key(3),key(2)]);
  assert.throws(()=>parseTagApi({},50),/UNRECOGNIZED/);
});
