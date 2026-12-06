export type LabMode = "keyword-popular" | "hashtag-popular" | "hashtag-rising" | "hashtag-new" | "feed-new";
export type LabStatus = "found" | "not-found" | "unknown";
export type LabObservation = {
  id: string; at: string; article: string; keyword: string; mode: LabMode;
  status: LabStatus; rank: number | null; depth: number | null;
  likes: number | null; ratings: number | null; comments: number | null;
  views: number | null; impressions: number | null; price: number | null;
  tags: string; event: string; source: string;
};
export const LAB_MODES: Record<LabMode,string> = {
  "keyword-popular":"キーワード・人気", "hashtag-popular":"タグ・人気",
  "hashtag-rising":"タグ・急上昇", "hashtag-new":"タグ・新着", "feed-new":"INSIGHT新着取得順（API併用）"
};
export const LAB_STORAGE = "mumei-insight-algorithm-lab:ss_yr:v1";
export const LAB_LIMIT = 5000;
export function articleUrl(value:string) {
  const u = new URL(value.trim());
  if (u.origin !== "https://note.com" || u.username || u.password || !/^\/[a-z0-9_-]+\/n\/n[0-9a-f]{12}\/?$/i.test(u.pathname)) throw Error("公開note記事のURLを指定してください");
  return u.origin + u.pathname.replace(/\/$/,"").toLowerCase();
}
export function evidenceUrl(value:string) {
  const u = new URL(value.trim());
  if(u.protocol!=="https:" || u.username || u.password || /(?:token|access_key|password|secret|authorization|session|signature|api_key)/i.test(u.search)) throw Error("認証情報を含まない公開HTTPSの出典URLを指定してください");
  u.hash=""; return u.href;
}
export function optionalCount(value:string) {
  if (!value.trim()) return null;
  if (!/^\d+$/.test(value.trim()) || !Number.isSafeInteger(Number(value))) throw Error("件数・順位は0以上の整数で入力してください");
  return Number(value);
}
export function validateObservation(o:LabObservation):LabObservation {
  if (!o.id || !Number.isFinite(Date.parse(o.at)) || Date.parse(o.at)>Date.now()+60000) throw Error("観測日時を確認してください");
  if (!Object.prototype.hasOwnProperty.call(LAB_MODES,o.mode) || !["found","not-found","unknown"].includes(o.status)) throw Error("掲載条件が不正です");
  const article=articleUrl(o.article), keyword=o.keyword.trim().replace(/^#/,"");
  if(!keyword || keyword.length>150) throw Error("キーワードを入力してください");
  for(const v of [o.rank,o.depth,o.likes,o.ratings,o.comments,o.views,o.impressions,o.price]) if(v!==null && (!Number.isSafeInteger(v)||v<0)) throw Error("数値が不正です");
  if(o.status==="found" && (o.rank===null||o.rank<1||o.depth===null||o.depth<o.rank)) throw Error("順位と確認範囲を入力してください");
  if(o.status==="not-found" && (o.rank!==null||o.depth===null||o.depth<1)) throw Error("未掲載の場合は確認範囲のみ入力してください");
  if(o.status==="unknown" && (o.rank!==null||o.depth!==null)) throw Error("未確認では順位と確認範囲を空欄にしてください");
  if(!article.startsWith("https://note.com/ss_yr/") && (o.views!==null||o.impressions!==null)) throw Error("非公開のPV・表示数は自分の記事に限ります");
  return {...o,article,keyword,source:evidenceUrl(o.source),tags:o.tags.slice(0,5000),event:o.event.slice(0,2000)};
}
export function comparisonKey(o:LabObservation){return JSON.stringify([o.article,o.keyword,o.mode]);}
export function previousObservation(rows:LabObservation[], o:LabObservation) {
  return rows.filter(x=>x.id!==o.id&&comparisonKey(x)===comparisonKey(o)&&Date.parse(x.at)<Date.parse(o.at)).sort((a,b)=>Date.parse(b.at)-Date.parse(a.at))[0]||null;
}
export function delta(a:number|null,b:number|null){return a===null||b===null?null:a-b;}
export function csvCell(v:unknown){
  let s=v===null||v===undefined?"":String(v);
  if(typeof v==="string"&&/^[\s\u0000-\u001f]*[=+\-@]/.test(s))s="'"+s;
  return '"'+s.replace(/"/g,'""')+'"';
}
export const LAB_COLUMNS: (keyof LabObservation)[]=["id","at","article","keyword","mode","status","rank","depth","likes","ratings","comments","views","impressions","price","tags","event","source"];
export function labCsv(rows:LabObservation[]){return "\uFEFF"+[LAB_COLUMNS.join(","),...rows.map(o=>LAB_COLUMNS.map(k=>csvCell(o[k])).join(","))].join("\r\n");}

export function feedObservation(input:{article:string; keyword:string; result:any; requested:number; id:string}):LabObservation{
  const article=articleUrl(input.article), keyword=input.keyword;
  const p=input.result;
  if(!p?.ok||p.tag!==keyword||!Array.isArray(p.rows)||!Number.isInteger(input.requested)||input.requested<1||input.requested>50||p.rows.length>input.requested||typeof p.checkedAt!=="string")throw Error("新着一覧の取得結果が不正です");
  const urls:string[]=p.rows.map((r:any)=>{const u=articleUrl(String(r?.url||""));if(u.split("/").pop()!==r.key)throw Error("記事キー不一致");return u;});
  const keys=urls.map(u=>u.split("/").pop());
  if(new Set(keys).size!==keys.length)throw Error("新着一覧に重複があります");
  const index=keys.indexOf(article.split("/").pop()),depth=urls.length||null;
  return validateObservation({id:input.id,at:p.checkedAt,article,keyword,mode:"feed-new",status:index>=0?"found":depth?"not-found":"unknown",rank:index>=0?index+1:null,depth,likes:null,ratings:null,comments:null,views:null,impressions:null,price:null,tags:"",event:"INSIGHT新着API取得順。タグページと公開APIの補完結果の可能性あり。人気順位・公式画面順位ではない。要求"+input.requested+"件、取得"+urls.length+"件。",source:"https://note.com/tag/"+encodeURIComponent(keyword)+"?mode=new"});
}
