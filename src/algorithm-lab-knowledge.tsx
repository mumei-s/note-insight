import { useState } from "react";
import { generalEvidence, decodeBackup, mergeImported, KNOWLEDGE_KEY, LIMIT, type Entry } from "./algorithm-knowledge-model";

function download(name:string,blob:Blob) {
  const url=URL.createObjectURL(blob),a=document.createElement("a");
  a.href=url; a.download=name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(()=>URL.revokeObjectURL(url),1000);
}

async function importFile(f:File) {
  if(f.size>LIMIT) throw Error("ファイルが2MBを超えています");
  let text:string;
  if(/\.gz$/i.test(f.name)){
    if(typeof DecompressionStream==="undefined") throw Error("このブラウザではJSON版を読み込んでください");
    const reader=f.stream().pipeThrough(new DecompressionStream("gzip")).getReader();
    const decoder=new TextDecoder();
    let bytes=0; text="";
    for(;;){
      const chunk=await reader.read(); if(chunk.done) break;
      bytes+=chunk.value.byteLength;
      if(bytes>LIMIT){await reader.cancel();throw Error("展開後のファイルが2MBを超えています");}
      text+=decoder.decode(chunk.value,{stream:true});
    }
    text+=decoder.decode();
  }else text=await f.text();
  if(/\.(gz|json)$/i.test(f.name)) return decodeBackup(text);
  return text.split(/(?=^#{1,3}\s)/m).filter(s=>s.trim()).flatMap(section=>{
    const title=(section.match(/^#{1,3}\s+(.+)$/m)?.[1]||f.name).slice(0,180);
    const chunks=section.trim().match(/[\s\S]{1,60000}/gu)||[];
    return chunks.map((body,i)=>({id:crypto.randomUUID(),title:chunks.length===1?title:title+" "+(i+1),body,
      tags:"",level:"資料・要確認",source:f.name}));
  });
}

export function AlgorithmKnowledge({entries,onChange}:{entries:Entry[];onChange:(next:Entry[])=>void}){
  const [search,setSearch]=useState(""),[status,setStatus]=useState("");
  const [editing,setEditing]=useState<Entry|null>(null);
  function save(next:Entry[]){
    const json=JSON.stringify(next);
    if(new TextEncoder().encode(json).length>LIMIT) throw Error("保存上限は2MBです。内容を短くして再度保存してください");
    localStorage.setItem(KNOWLEDGE_KEY,json);
    onChange(next);
  }
  async function upload(file:File){
    try{
      const imported=await importFile(file),next=mergeImported(entries,imported);
      save(next);setStatus((next.length-entries.length)+"件を取り込みました");
    }catch(e){setStatus(String((e as Error).message));}
  }
  async function backup(format:"json"|"gz"|"md"){
    try{
      const blob=new Blob([JSON.stringify({version:2,entries})],{type:"application/json"});
      if(format==="gz"){
        if(typeof CompressionStream==="undefined") throw Error("このブラウザではJSON保存を選んでください");
        download("algorithm-knowledge.json.gz",await new Response(blob.stream().pipeThrough(new CompressionStream("gzip"))).blob());
      }else if(format==="md"){
        const md=entries.map(e=>"## "+e.title+"\n\n"+[e.id,e.level,e.date,e.source,e.tags].filter(Boolean).join(" ／ ")+"\n\n"+e.body).join("\n\n");
        download("algorithm-knowledge.md",new Blob([md],{type:"text/markdown;charset=utf-8"}));
      }else download("algorithm-knowledge.json",blob);
      setStatus("保存用ファイルを作りました");
    }catch(e){setStatus(String((e as Error).message));}
  }
  function submit(){
    if(!editing?.title.trim()||!editing.body.trim())return;
    const e={...editing,title:editing.title.trim(),body:editing.body.trim(),id:editing.id||crypto.randomUUID()};
    try{
      save(entries.some(x=>x.id===e.id)?entries.map(x=>x.id===e.id?e:x):[...entries,e]);
      setEditing(null);setStatus("この端末に保存しました");
    }catch(err){setStatus(String((err as Error).message));}
  }
  const q=search.trim().toLocaleLowerCase();
  return <details className="alab-drawer"><summary>研究資料を管理（{entries.length}項目）</summary><div className="alab-section">
    <label>研究資料を検索<input type="search" value={search} onChange={e=>setSearch(e.target.value)} placeholder="項目名・キーワード・出典"/></label>
    <small>以前の個別比較や記事URLを含む資料は原本を保管し、記事制作から除外しています。バックアップには原本が入ります。</small>
    {entries.filter(generalEvidence).filter(e=>[e.title,e.body,e.source,e.tags,e.id].join(" ").toLocaleLowerCase().includes(q)).map(e=><details key={e.id}>
      <summary>{e.title}</summary><small>{[e.id,e.level,e.date,e.source].filter(Boolean).join(" ／ ")}</small><p className="alab-pre">{e.body}</p>
      <button onClick={()=>setEditing({...e})}>この資料を編集</button></details>)}
    {entries.some(e=>!generalEvidence(e))&&<details><summary>保管のみの旧資料を開く（制作には不使用）</summary>
      {entries.filter(e=>!generalEvidence(e)).filter(e=>[e.title,e.body,e.source,e.tags,e.id].join(" ").toLocaleLowerCase().includes(q)).map((e,i)=><details key={e.id}><summary>旧資料 {i+1}　{e.date}</summary>
       <button onClick={()=>setEditing({...e})}>原本を確認・編集</button></details>)}
    </details>}
    <button onClick={()=>setEditing({id:"",title:"",body:"",level:"仮説・要検証",source:"",tags:""})}>研究資料を追加</button>
    {editing&&<div className="alab-section">
      <label>項目名<input value={editing.title} maxLength={200} onChange={e=>setEditing({...editing,title:e.target.value})}/></label>
      <label>研究内容<textarea rows={5} value={editing.body} maxLength={60000} onChange={e=>setEditing({...editing,body:e.target.value})}/></label>
      <label>確度<input value={editing.level} onChange={e=>setEditing({...editing,level:e.target.value})}/></label>
      <label>テーマ・キーワード<input value={editing.tags} onChange={e=>setEditing({...editing,tags:e.target.value})}/></label>
      <label>出典<input value={editing.source} onChange={e=>setEditing({...editing,source:e.target.value})}/></label>
      <label>観測日<input type="date" value={editing.date||""} onChange={e=>setEditing({...editing,date:e.target.value})}/></label>
      <button disabled={!editing.title.trim()||!editing.body.trim()} onClick={submit}>資料を保存</button><button onClick={()=>setEditing(null)}>閉じる</button>
    </div>}
    <label>研究資料の取り込み（Markdown・JSON・gzip）<input type="file" accept=".md,.txt,.json,.gz" onChange={e=>{const f=e.target.files?.[0];if(f)void upload(f);e.target.value="";}}/></label>
    <small>追加・編集した資料はこの端末に保存します。別の端末にはJSONかgzipで引き継げます。</small>
    <div className="alab-tabs">{(["json","gz","md"] as const).map(f=><button key={f} onClick={()=>void backup(f)}>{f==="gz"?"gzip圧縮":f==="md"?"Markdown保存":"JSON保存"}</button>)}</div>
    <p role="status">{status}</p>
  </div></details>;
}
