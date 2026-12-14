import type {CampaignSnapshot} from "./algorithm-lab-campaign";
export type Feature={id:string;group:"own"|"top"|"control"|"reference";title?:string;url?:string;published:string|null;likes:number|null;comments:number|null;ratings:number|null;price:number|null;tags:string[]|null;linkedNotes?:number|null;titleChars:number|null;bodyChars:number|null;headings:number|null;introChars:number|null;metadataAt:string|null;positions:Record<string,number|null>;archiveAt?:string|null;archiveLikes?:number|null;archiveComments?:number|null};
export type Surface={keyword:string;ok:boolean;depth:number;at:string};
export type Snapshot={campaign?:CampaignSnapshot;at:string;own:Feature[];benchmark:Feature[];surfaces:Surface[];official?:{at:string;start:string|null;end:string|null;rows:{id:string;views:number|null;impressions:number|null}[]}|null};
export const count=(v:unknown):number|null=>typeof v==="number"&&Number.isSafeInteger(v)&&v>=0?v:null;
export const median=(v:(number|null)[])=>{const a=v.filter((n):n is number=>n!==null&&Number.isFinite(n)).sort((a,b)=>a-b);return !a.length?null:a.length%2?a[(a.length-1)/2]:(a[a.length/2-1]+a[a.length/2])/2;};
const age=(a:Feature,at:string)=>{const n=Date.parse(at)-Date.parse(a.published||"");return Number.isFinite(n)&&n>=0?n/86400000:null};
const norm=(s:string)=>s.normalize("NFKC").toLowerCase().trim();
const topic=(a:Feature,b:Feature)=>{const tags=new Set((a.tags||[]).map(norm));return (b.tags||[]).some(t=>tags.has(norm(t)));};
const found=(a:Feature,surfaces:Surface[])=>surfaces.filter(s=>s.ok&&typeof a.positions[s.keyword]==="number").length;
const covered=(a:Feature,surfaces:Surface[])=>surfaces.filter(s=>s.ok&&Object.prototype.hasOwnProperty.call(a.positions,s.keyword)).length;
const fields=[["titleChars","タイトル文字数"],["bodyChars","公開本文文字数"],["headings","公開本文の見出し数"],["likes","公開スキ数"],["comments","公開コメント数"],["ratings","公開高評価数"],["price","価格"],["tagCount","タグ数"],["linkedNotes","公開本文のnoteリンク先記事数"]] as const;
function val(a:Feature,k:typeof fields[number][0]){return k==="tagCount"?a.tags===null?null:a.tags.length:a[k]??null;}
export function diagnose(s:Snapshot,ownId:string){
 const own=s.own.find(a=>a.id===ownId);
 if(!own)return null;
 const higher=(b:Feature)=>s.surfaces.some(v=>v.ok&&typeof own.positions[v.keyword]==="number"&&typeof b.positions[v.keyword]==="number"&&b.positions[v.keyword]!<own.positions[v.keyword]!);
 const ahead=s.benchmark.filter(b=>(b.group==="top"||b.group==="control")&&higher(b)&&topic(own,b));
 const relevant=ahead.length?ahead:s.benchmark.filter(b=>b.group==="top"&&topic(own,b));
 const days=age(own,s.at);
 const peers=relevant.filter(b=>{const d=age(b,s.at);return d!==null&&days!==null&&Math.abs(d-days)<=Math.max(7,days*.5);});
 const control=s.benchmark.filter(b=>b.group==="control"&&!higher(b)&&topic(own,b));
 const pool=peers.length>=3?peers:relevant;
 const matched=peers.length>=3;
 const metrics=fields.map(([key,label])=>({key,label,own:val(own,key),top:median(pool.map(x=>val(x,key))),n:pool.filter(x=>val(x,key)!==null).length,control:median(control.map(x=>val(x,key))),controlN:control.filter(x=>val(x,key)!==null).length}));
 const actions:{title:string;evidence:string;do:string;verify:string}[]=[];
 const ownTags=new Set((own.tags||[]).map(norm)),known=pool.filter(x=>x.tags!==null),tagCounts=new Map<string,{label:string;n:number}>();
 for(const a of known){const seen=new Set<string>();for(const t of a.tags||[]){const key=norm(t);if(seen.has(key))continue;seen.add(key);const v=tagCounts.get(key)||{label:t,n:0};v.n++;tagCounts.set(key,v);}}
 // Only suggest a tag that occurs in the author's own title and is absent from confirmed existing tags.
 // Common tags outside the article topic are not recommendations.
 const candidates=own.tags===null||known.length<3?[]:[...tagCounts.entries()].filter(([k,v])=>k.length>=2&&!ownTags.has(k)&&norm(own.title||"").includes(k)&&v.n>=Math.max(2,Math.ceil(known.length*.4))).sort((a,b)=>b[1].n-a[1].n).slice(0,3).map(([,v])=>v);
 if(candidates.length)actions.push({title:"関連タグを1つ追加して検証",evidence:"同テーマの上位抽出群 "+known.length+"記事のうち："+candidates.map(x=>x.label+" "+x.n+"件").join("、")+"。自記事タイトルに含まれ、取得済みタグにはない。",do:"まず #"+candidates[0].label+" のみ追加。他のタグ・タイトル・本文は変更しない。",verify:"変更前後24時間・72時間の同じ掲載面と自記事表示数を比較。"});
 const h=metrics.find(x=>x.key==="headings");
 if(h&&h.own!==null&&h.n>=3&&h.top!==null&&h.own===0&&h.top>=2)actions.push({title:"本文に内容別の見出しを追加",evidence:"自記事 "+h.own+"、比較群中央値 "+h.top+"（"+h.n+"記事）。",do:"既存本文の論点を2〜4個に整理し、各段落の内容を表す見出しを追加。文章の事実は変えない。",verify:"本文のみ変更した後の公開反応と、同期間の自記事PV・表示数を比較。"});
 const title=metrics.find(x=>x.key==="titleChars");
 if(title&&title.own!==null&&title.n>=3&&title.top!==null&&Math.abs(title.own-title.top)>=12)actions.push({title:"タイトルの具体性を検証",evidence:"自記事 "+title.own+"文字、比較群中央値 "+title.top+"文字（"+title.n+"記事）。文字数と露出の因果は未確定。",do:"読者・得られる内容・具体的な論点を明確にした別タイトルを作る。文字数合わせだけを目的にしない。",verify:"タイトルだけ変更し、同一掲載面と公式ダッシュボードの表示・PVを観測。"});
 if(own.tags===null)actions.push({title:"タグ情報の取得を優先",evidence:"自記事のタグ情報が未取得。",do:"タグの過不足を断定せず、次回取得で確認。下書きの場合は本文と一致するタグのみ選ぶ。",verify:"タグ一覧が取得できた時点で再診断。"});
 if(pool.length<3)actions.push({title:"同テーマ比較データを増やす",evidence:"比較可能な上位抽出記事が "+pool.length+"件。",do:"現在のタイトル・タグを維持し、同テーマの観測結果を追加する。記事作成時は独自体験・具体例・根拠を優先。",verify:"同テーマ3件以上を取得後に再評価。"});
 if(!actions.length)actions.push({title:"一度に複数条件を変えない",evidence:"現時点で明確な構造差・関連タグ不足を検出していない。",do:"導入で読者の疑問と記事で提供する内容を明確にし、必要なら導入だけを改善する。これは編集上の提案であり順位要因の判定ではない。",verify:"変更前後24時間・72時間を同条件で記録。"});
 const reference=s.benchmark.find(x=>x.group==="reference");
 const referenceMetrics=reference?fields.map(([key,label])=>({key,label,value:val(reference,key)})):[];
 const official=s.official?.rows.find(x=>x.id===own.id)||null;
 return {own,higherCount:ahead.length,referenceMetrics,topCount:pool.length,ageMatched:matched,controlCount:control.length,metrics,actions,candidates,found:found(own,s.surfaces),covered:covered(own,s.surfaces),official,officialPeriod:official?{at:s.official!.at,start:s.official!.start,end:s.official!.end}:null};
}
export function publicReport(s:Snapshot,ownId:string){
 const d=diagnose(s,ownId);if(!d)return null;
 // Do not include individual third-party URLs, names, titles, identifiers, exact positions or raw prose.
 return {observedAt:s.at.slice(0,10),scope:"公開キーワードページの抽出結果。公式推薦順位・因果関係ではない。",surfaceCount:s.surfaces.filter(x=>x.ok).length,attempted:s.surfaces.length,own:{found:d.found,covered:d.covered},sample:{aboveOwn:d.higherCount,top:d.topCount,control:d.controlCount,ageMatched:d.ageMatched},metrics:d.metrics.map(x=>({...x,top:x.n>=3?x.top:null,control:x.controlN>=3?x.control:null})),actions:d.actions,official:d.official?{views:d.official.views,impressions:d.official.impressions,period:d.officialPeriod}:null,limits:"同一タグを持つ記事の小標本。フォロワー規模・流入経路・内部評価は未調整。無料/有料本文は公開範囲のみ。未取得はnull。"};
}
export function writingPrompt(report:ReturnType<typeof publicReport>,mode:"new"|"rewrite",topicText:string,draft:string){
 return ["あなたは無名S noteの記事編集者。以下の観測データを参考に、"+(mode==="rewrite"?"原稿を改稿":"新規記事の完成下書きを作成")+"してください。","他のクリエイターの名前・URL・タイトル・文体・独自表現を再現しない。データは相関でありアルゴリズムの公式仕様として断定しない。ユーザーの経験、事実、数字は創作しない。必要な根拠がなければ確認事項として分離する。機械的な反復・AIらしい定型句を避け、自然な日本語。タイトル、本文（# / ##見出し）、本文と関連するタグ候補、変更理由、検証方法を出力。タグは最大30、無関係なタグを入れない。原稿にある事実・立場を維持。noteに投稿しない。","【匿名集計・診断】",JSON.stringify(report,null,2),"【テーマ・目的】",topicText,"【本人の原稿・事実メモ】",draft].join("\n");
}
