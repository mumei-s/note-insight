import { useEffect, useMemo, useRef, useState } from "react";
import { AlgorithmKnowledge } from "./algorithm-lab-knowledge";
import { attachKnowledge, chooseKnowledge, normalizeEntry, readEntries, type Entry, type RankEvidence } from "./algorithm-knowledge-model";
import { GENRES, type StudioMode, type evidenceSummary } from "./algorithm-lab-studio";

type Aggregate=ReturnType<typeof evidenceSummary>;
export type StudioLibrary={
  knowledge:unknown[];
  articles:{id:string;title:string}[];
  inventory:{at:string;own:number|null;others:number|null;surfaces:number|null;listings:number|null;observations:number|null;runs:number|null};
};
export type Prepared={
  keyword:string; prompt:string; origin:string; report:Aggregate; archive:Aggregate; archiveAvailable:boolean;
  rankEvidence?:RankEvidence|null; exposure?:{official:{status:string;at:string;terms:string[]};candidates:{keyword:string;ok:boolean;depth:number;topSample:unknown[]}[]}; sourceScope:string; related:{title:string;url:string}[];
};
type Props={library:StudioLibrary;initialArticle:string;prepare:(input:Record<string,unknown>,signal:AbortSignal)=>Promise<Prepared>};
const count=(n:number|null)=>n==null?"未取得":n.toLocaleString("ja-JP")+"件";
const modes=[["new","新しく書く"],["published","公開記事を直す"],["draft","下書きを直す"]] as const;

function SampleView({data,label}:{data:Aggregate;label:string}){
  if(!data)return null;
  return <div className="alab-record"><b>{label}　{data.keyword}</b>
    <span>{data.date} ／ 抽出{data.depth}件 ／ 上位側の観測{data.top.n}件・比較側{data.control.n}件</span>
    {data.top.metrics.bodyChars.median!==null&&<small>上位側の公開本文は中央値{data.top.metrics.bodyChars.median.toLocaleString("ja-JP")}字（取得{data.top.metrics.bodyChars.n}件）</small>}
    {data.top.n<3||data.control.n<3?<small>比較に必要な標本が不足しています。</small>:null}
  </div>;
}

export function AlgorithmArticleStudio({library,initialArticle,prepare}:Props){
  const sourceSeed=useMemo(()=>library.knowledge.map(normalizeEntry).filter((e):e is Entry=>e!==null),[library]);
  const [entries,setEntries]=useState(()=>readEntries(sourceSeed));
  useEffect(()=>{const sync=()=>setEntries(readEntries(sourceSeed));window.addEventListener("focus",sync);window.addEventListener("storage",sync);return()=>{window.removeEventListener("focus",sync);window.removeEventListener("storage",sync)}},[sourceSeed]);
  const [mode,setMode]=useState<StudioMode>(initialArticle?"published":"new"),[genre,setGenre]=useState("note運用"),[sub,setSub]=useState("アルゴリズム");
  const [intent,setIntent]=useState<"free"|"paid">("free");
  const [draftAccess,setDraftAccess]=useState<"unknown"|"free"|"paid">("unknown"),[draftTitle,setDraftTitle]=useState("");
  const [article,setArticle]=useState(initialArticle),[search,setSearch]=useState(""),[draft,setDraft]=useState(""),[memo,setMemo]=useState("");
  const [result,setResult]=useState<Prepared|null>(null),[selected,setSelected]=useState<string[]>([]),[busy,setBusy]=useState(false),[status,setStatus]=useState("");
  const request=useRef<AbortController|null>(null),outputRef=useRef<HTMLTextAreaElement>(null);
  useEffect(()=>()=>{const c=request.current;request.current=null;c?.abort();},[]);
  const output=useMemo(()=>result?attachKnowledge(result.prompt,selected.flatMap(id=>entries.filter(e=>e.id===id)),{mode,topic:result.keyword,report:result.report,archive:result.archive,rankEvidence:result.rankEvidence,intent}):null,[result,entries,selected,mode,intent]);
  const articleTitle=library.articles.find(a=>a.id===article)?.title||"";
  const ready=mode==="new"?!!sub:mode==="draft"?!!draft.trim()&&(draftAccess!=="paid"||/^\s*【ここから有料】\s*$/m.test(draft)):!!articleTitle;
  function reset(){setResult(null);setSelected([]);setStatus("");}
  function stop(message="調査を中断しました。原稿は保持しています。再試行できます。"){const c=request.current;request.current=null;c?.abort();setBusy(false);setStatus(message);}
  async function make(){
    if(!ready||request.current)return;
    const controller=new AbortController();request.current=controller;setBusy(true);reset();
    const timeout=window.setTimeout(()=>{if(request.current===controller)stop("調査が時間切れになりました。原稿は保持しています。再試行できます。");},75000);
    try{
      const response=await prepare({action:"studio",mode,genre,sub,intent,articleId:article,draft:mode==="draft"?draft:"",draftAccess,draftTitle,memo},controller.signal);
      if(controller.signal.aborted)return;
      if(!response.prompt||!response.keyword)throw Error("執筆用の比較結果を取得できませんでした");
      const material=(mode==="published"?articleTitle:mode==="draft"?draft:genre)+" "+memo;
      const latest=readEntries(sourceSeed);setEntries(latest);
      const picked=chooseKnowledge(latest,response.keyword,material);
      setSelected(picked.map(e=>e.id));setResult(response);
    }catch(e){if(request.current===controller&&!controller.signal.aborted)setStatus(String((e as Error).message));}
    finally{window.clearTimeout(timeout);if(request.current===controller){request.current=null;setBusy(false);}}
  }
  async function copy(){
    if(!output)return;
    try{await navigator.clipboard.writeText(output.text);setStatus("コピーしました。ChatGPTに貼り付けて使えます。");}
    catch{
      if(outputRef.current){const detail=outputRef.current.closest("details");if(detail)detail.open=true;outputRef.current.focus();outputRef.current.select();}
      setStatus("全文を選択しました。端末のコピーを押してください。");
    }
  }
  const inv=library.inventory;
  return <section className="alab alab-studio" aria-label="記事メーカー">
    <header><h3>記事メーカー</h3><p>無料記事の集客を優先し、他者の実測と暫定順位モデルを制作・改稿へ適用します。</p></header>
    <div className="alab-tabs" aria-label="記事の種類">{modes.map(([key,label])=><button key={key} disabled={busy} aria-pressed={mode===key} onClick={()=>{setMode(key);reset();}}>{label}</button>)}</div>
    {mode==="new"&&<div className="alab-form"><label>制作目的<select value={intent} disabled={busy} onChange={e=>{setIntent(e.target.value==="paid"?"paid":"free");reset();}}><option value="free">無料記事を伸ばす（標準）</option><option value="paid">有料記事を作る</option></select></label><label>ジャンル<select disabled={busy} value={genre} onChange={e=>{setGenre(e.target.value);setSub(GENRES[e.target.value][0]);reset();}}>{Object.keys(GENRES).map(g=><option key={g}>{g}</option>)}</select></label>
      <label>テーマ<select disabled={busy} value={sub} onChange={e=>{setSub(e.target.value);reset();}}>{GENRES[genre].map(g=><option key={g} value={g}>{g==="収益化"&&genre==="note運用"?"note収益化（#収益化）":g}</option>)}</select></label></div>}
    {mode==="published"&&<><label>自分の記事を検索<input disabled={busy} type="search" value={search} onChange={e=>setSearch(e.target.value)} placeholder="タイトルの一部"/></label>
      <label>公開記事（{library.articles.length}件）<select disabled={busy} value={article} onChange={e=>{setArticle(e.target.value);reset();}}><option value="">記事を選ぶ</option>{library.articles.filter(a=>a.id===article||a.title?.includes(search)).map(a=><option value={a.id} key={a.id}>{a.title}</option>)}</select></label></>}
    {mode==="draft"&&<><label>タイトル（任意・固定する場合）<input disabled={busy} value={draftTitle} onChange={e=>{setDraftTitle(e.target.value);reset();}}/></label><label>公開区分<select value={draftAccess} disabled={busy} onChange={e=>{setDraftAccess(e.target.value as typeof draftAccess);reset();}}><option value="unknown">原稿の区分を維持（未指定）</option><option value="free">無料記事</option><option value="paid">有料記事</option></select></label>{draftAccess==="paid"&&<small>有料ラインに【ここから有料】を1行挿入してください。見出し・紹介コードは維持します。</small>}<label>下書き<textarea rows={9} maxLength={30000} disabled={busy} value={draft} onChange={e=>{setDraft(e.target.value);reset();}} placeholder="タイトルと本文をそのまま貼り付け"/></label></>}
    <details className="alab-drawer"><summary>本人メモを添える（任意）</summary><label>残したい言葉や事実<textarea rows={3} maxLength={2000} disabled={busy} value={memo} onChange={e=>{setMemo(e.target.value);reset();}}/></label></details>
    <button className="alab-primary" disabled={busy||!ready} onClick={()=>void make()}>{busy?"同じテーマの記事を照合中…":"記事用プロンプトを作る"}</button>
    {busy&&<><p role="status">他者の研究結果・公式急上昇・関連掲載面を照合しています。原稿は保持されています。</p><button onClick={()=>stop()}>中断して原稿に戻る</button></>}
    {output&&result&&<div className="alab-section alab-result">
      <h4>研究に基づく記事制作指示ができました</h4>
      <small>暫定モデル適用：スキ＋コメント、評価倍率、公開後の時間減衰。{result.rankEvidence?"端末観測で比較済み":"端末比較は未取得"}（公式順位式ではありません）</small><p>テーマ「{result.keyword}」／ 他者横断研究 {output.used.some(e=>e.id==="local-cross-v1")?"適用済み":"同テーマ比較を参照"} ／ 研究資料{output.used.length}項目 ／ {result.report?"同テーマの上位側 "+result.report.top.n+"件・比較側 "+result.report.control.n+"件":"同テーマの比較は未取得"}</p>
      <div className="alab-tabs"><button className="alab-primary" onClick={()=>void copy()}>最終プロンプトをコピー</button><a href="https://chatgpt.com/" target="_blank" rel="noreferrer">ChatGPTを開く</a></div>
      <details className="alab-drawer"><summary>今回の根拠を見る</summary><div className="alab-section">
        <small>原稿の範囲　{result.sourceScope}</small>{result.exposure&&<div className="alab-record"><b>露出候補の観測</b><small>公式急上昇：{result.exposure.official.status==="observed"?result.exposure.official.terms.join(" ／ "):"最新性または取得未確認"} ／ {result.exposure.official.at}</small>{result.exposure.candidates.map(c=><small key={c.keyword}>{c.keyword}：{c.ok?"抽出 "+c.depth+"件・上位調査 "+c.topSample.length+"件":"未取得"}</small>)}<small>上昇率・検索需要の実測ではありません。</small></div>}<details><summary>実測から生成した編集設計・検閲基準</summary><p className="alab-pre">{output.plan}</p><small>ChatGPTで完成稿を作る際の指示です。生成された記事そのものの検閲はChatGPTで実施します。</small></details>
        <SampleView data={result.report} label={result.origin}/>
        <SampleView data={result.archive} label="同テーマの保存観測"/>
        {!result.archive&&<small>{result.archiveAvailable?"収集台帳に同テーマの成功記録はありません。":"収集台帳を確認できませんでした。"}</small>}
        <small>関連記事候補　{result.related?.map(x=>x.title).join(" ／ ")||"該当なし"}</small>
        {output.used.map(e=><details key={e.id}><summary>{e.id}　{e.title}</summary><small>{[e.level,e.date,e.source].filter(Boolean).join(" ／ ")}</small><p className="alab-pre">{e.body}</p></details>)}
        <details><summary>研究資料の選択（通常は操作不要）</summary>{entries.map(e=><label key={e.id} className="alab-consent"><input type="checkbox" checked={selected.includes(e.id)} onChange={v=>{setSelected(old=>v.target.checked?[...old,e.id]:old.filter(x=>x!==e.id));setStatus("");}}/>{e.title}</label>)}</details>
      </div></details>
      <details className="alab-drawer"><summary>プロンプト全文</summary><textarea aria-label="最終プロンプト" ref={outputRef} rows={10} readOnly value={output.text}/></details>
    </div>}
    {status&&<p role="status">{status}</p>}
    <details className="alab-drawer"><summary>保存データの内訳</summary><dl className="alab-inventory">
      <dt>収集候補の登録</dt><dd>自記事 {count(inv.own)} ／ 他記事 {count(inv.others)} ／ 掲載面 {count(inv.surfaces)}</dd>
      <dt>収集台帳の成功記録</dt><dd>掲載面 {count(inv.listings)} ／ 記事観測 {count(inv.observations)}</dd>
      <dt>保存済みの比較グラフ</dt><dd>{count(inv.runs)}</dd>
      <dt>本人専用の研究資料</dt><dd>{sourceSeed.length}項目 ／ この端末で使用可能 {entries.length}項目</dd>
    </dl><small>件数確認　{new Date(inv.at).toLocaleString("ja-JP",{timeZone:"Asia/Tokyo"})} JST</small></details>
    {!busy&&<AlgorithmKnowledge entries={entries} onChange={next=>{setEntries(next);setStatus("");}}/>}
  </section>;
}
