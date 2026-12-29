export const GENRES:Record<string,string[]>={
 "note運用":["note初心者","アルゴリズム","収益化","有料note","noteアルゴリズム","note有料記事","有料記事","共同マガジン","メンバーシップ","フォロワー","マガジン運営","年間振り返り","投稿記録","スキの記録","note振り返り","年間ランキング"],
 "AI・技術":["AI活用","AIイラスト","AI画像生成","プロンプト","プログラミング","Canva","AI動画","AI動画生成"],
 "仕事・副業":["副業","タイミー","個人事業主","働き方","在宅ワーク"],
 "暮らし・体験":["日記","エッセイ","育児日記","入院生活","健康","長期入院","入院日記","闘病生活","povo"],
 "創作":["イラスト","創作","小説","キャラクター"],
 "お金・学び":["家計","税金","お金","勉強","読書"],
 "趣味・文化":["旅行","音楽","映画","料理","スポーツ","ゲーム"],
 "社会・教育":["教育","社会","子育て","ニュース","福祉","医療","介護"],
 "企画・表彰":["受賞発表","結果発表","個人賞","審査員","受賞作品","表彰"],
 "コミュニケーション":["コミュ障","コミュ力","会話が苦手","人付き合いが苦手","コミュニケーションが苦手","夫婦の会話"]
};
export type StudioMode="new"|"published"|"draft";
export type Sample={linkedNotes?:number|null;titleChars:number|null;bodyChars:number|null;headings:number|null;introChars:number|null;likes:number|null;comments:number|null;ratings:number|null;price:number|null;tags:string[]|null};
export type StudioEvidence={keyword:string;at:string;top:Sample[];control:Sample[];depth:number};
export const validGenre=(genre:string,sub:string)=>Object.prototype.hasOwnProperty.call(GENRES,genre)&&GENRES[genre].includes(sub);
const normal=(s:string)=>s.normalize("NFKC").toLowerCase();
const relatedWords:Record<string,string[]>={
 "福祉":["福祉","相談支援","生活支援","障害福祉","医療ソーシャルワーカー"],
 "医療":["医療","看護","病院","入院","通院"],
 "入院生活":["入院生活","長期入院","入院","再手術","採血","病室"],
 "健康":["健康","体調","療養","闘病"],"介護":["介護","ケアマネ","訪問介護"],
 "収益化":["note収益化","収益化","利益化","収益"],"個人事業主":["個人事業主","開業"]
};
// Preserve source bytes for editing; only the classification copy is cleaned.
export const PAID_MARKER="【ここから有料】";
export function publicDraft(value:string){
 return value.split(/^\s*(?:【ここから有料】|【有料部分】|---\s*有料ライン\s*---)\s*$/m)[0];
}
function thematicText(value:string){
 return publicDraft(value).replace(/\$\$[\s\S]*?\$\$/g," ").replace(/https?:\/\/[^\s)]+/g," ").split(/\r?\n/).filter(l=>!/(メインコンテンツへスキップ|これは公開前の下書きです|フォロワー4桁|メンバー紹介|参加者募集中|コラボ企画|有料マガジン|メンシプ|メンバーシップ|スキのお釣り|無名S noteのツール|INSIGHTもデモ)/i.test(l)).join("\n");
}
export function inferGenre(value:string,title=""){
 const t=normal(thematicText(value)),h=normal(title||thematicText(value).split(/\n/).find(l=>l.trim().length>=8)||"");
 const hits=Object.entries(GENRES).flatMap(([genre,subs])=>subs.flatMap(sub=>{
  const terms=[...new Set([sub,...(relatedWords[sub]||[])])].filter(w=>t.includes(normal(w))||h.includes(normal(w)));
  if(!terms.length)return [];
  const index=h.indexOf(normal(sub)),direct=index>=0?20+8/(1+index):0;
  const weight=direct+terms.reduce((n,w)=>n+Math.min(3,t.split(normal(w)).length-1)*(w===sub?4:1)+(h.includes(normal(w))?3:0),0)+Math.max(...terms.map(w=>w.length))/10;
  return [{genre,sub,weight}];
 })).sort((a,b)=>b.weight-a.weight);
 return hits[0]||null;
}
const adjacentTopics:Record<string,string[]>={
 "入院生活":["入院日記","闘病記","看護師","医療","長期入院","闘病日記"],
 "医療":["看護師","入院生活","健康","闘病記"],
 "タイミー":["スキマバイト","働き方","仕事","副業"],
 "AIイラスト":["AI画像生成","イラスト","プロンプト"],
 "収益化":["有料note","note有料記事","副業"],
 "有料note":["note有料記事","収益化","有料記事"]
};
export function discoveryTopics(primary:string,value:string,official:string[]=[],actualTags:string[]=[]){
 const pub=normal(publicDraft(value)),out:string[]=[];
 const add=(s:string)=>{if(s&&s!==primary&&!out.includes(s))out.push(s);};
 // Official trends qualify as candidates only when they actually appear in the public text.
 for(const k of official)if(k.length>=2&&pub.includes(normal(k)))add(k);
 for(const k of actualTags)if(k.length>=2&&pub.includes(normal(k)))add(k);
 // Search all categories for substantive matches, not just a fixed neighbor list.
 const matches=Object.values(GENRES).flat().filter(k=>k.length>=2&&pub.includes(normal(k))).sort((a,b)=>b.length-a.length);
 for(const k of (adjacentTopics[primary]||[]).slice(0,2))add(k);
 for(const k of matches)add(k);
 if(primary!=="タイミー"&&/タイミー/.test(pub))add("タイミー");
 for(const k of ["スキマバイト","看護師","医療","入院生活","AI活用","クリスマス","年末年始","大晦日","お正月"])if(pub.includes(normal(k)))add(k);
 for(const k of adjacentTopics[primary]||[])add(k);
 return out.slice(0,6);
}
export const discoveryInstruction="【露出先の発掘・タグ選定（執筆前に必須）】現在のnote公式急上昇・カテゴリトピック・開催中のお題/企画を日付付きで確認する。次に関連面の直近記事の公開日、反応、上位に入る低反応事例、無料有料区分を他者データで比べる。時系列がない場合は急上昇率・検索需要・流入を推定値で埋めない。季節需要、イベント日、企画締切、最近の新着から今後1〜2週間の上昇予備軍を仮説として別枠にする。記事シリーズでは次回以降に温存できる題材を区別する。候補ごとに本文との適合性・実測タグURL流入・記事PV同時観測・公式注目面・競合を別々に評価し、実測流入を優先する。記事全体のPV増はタグ別流入ではなく、人気順位や低競合は候補入りの参考に限る。タグ別流入未計測は0にしない。タグは原則28個以下（予備2枠、本人指定の上限を優先）、関連性がなければ減らす。単なる本文語、同義語の水増し、投稿数の多さだけで採用しない。企画紹介は副次的な入口とし主題やタイトルを乗っ取らせない。タグ一覧は重複なしで一括コピー可能な1行にする。公式急上昇・最新観測・保存観測・予測・未取得を混同しない。取得不能なら現在確認できていないと明記し、必要ならChatGPTのWeb検索で再確認する。";

type RelatedRow={article_key:string;title:string;url:string};
export function relatedArticles(rows:RelatedRow[],topic:string,source:string,exclude=""){
 if(!topic)return [];
 const words=relatedWords[topic]||[topic];
 const adjacent=topic==="福祉"?["医療","看護","病院","介護"]:[]; // Related reading only, never a comparison cohort.
 return rows.filter(r=>typeof r.title==="string"&&r.article_key!==exclude&&/^https:\/\/note\.com\/ss_yr\/n\/n[0-9a-f]{12}\/?$/i.test(r.url))
  .map(r=>{const t=normal(r.title);const score=words.filter(w=>w.length>1&&t.includes(normal(w))).length*4+
     adjacent.filter(w=>t.includes(w)).length+(t.length>=5&&normal(source).includes(t)?8:0);
    return {r,score};})
  .filter(x=>x.score>0).sort((a,b)=>b.score-a.score).slice(0,3).map(({r})=>({title:r.title,url:r.url}));
}
const median=(v:(number|null)[])=>{const a=v.filter((x):x is number=>typeof x==="number"&&Number.isFinite(x)).sort((a,b)=>a-b);return a.length%2?a[(a.length-1)/2]:(a[a.length/2-1]+a[a.length/2])/2;};
function stat(v:(number|null)[]){const n=v.filter(x=>x!==null&&Number.isFinite(x)).length;return {median:n>=3?median(v):null,n};}
function cohort(rows:Sample[]){const fields=["titleChars","bodyChars","headings","introChars","likes","comments","ratings","price","linkedNotes"] as const;return {n:rows.length,metrics:Object.fromEntries(fields.map(k=>[k,stat(rows.map(x=>x[k]??null))])),tagCount:stat(rows.map(x=>x.tags===null?null:x.tags.length))};}
export function evidenceSummary(e:StudioEvidence|null){
 if(!e)return null;
 const known=e.top.filter(x=>x.tags!==null),counts=new Map<string,number>();
 for(const x of known)for(const tag of new Set(x.tags||[]))counts.set(tag,(counts.get(tag)||0)+1);
 const tags=known.length>=3?[...counts].filter(([,n])=>n>=3).sort((a,b)=>b[1]-a[1]).slice(0,12).map(([tag,n])=>({tag,n})):[];
 return {keyword:e.keyword,date:e.at.slice(0,10),depth:e.depth,top:cohort(e.top),control:cohort(e.control),commonTags:tags,tagSample:known.length,limits:"公開キーワードページの抽出順。公式推薦スコアではない。公開後日数・フォロワー規模は未調整。中央値は取得3件以上、欠損はnull。"};
}
export function isNarrativeTopic(topic:string){
 return /入院|闘病|療養|日記|エッセイ|随筆|小説|物語|詩|俳句|短歌|実体験|体験談|旅行記|育児記録/.test(topic);
}
type PeerOptions={peerFirst:true;tagLimit:number};
function savedDiscovery(limit:number){
 const cap=Number.isFinite(limit)?Math.max(1,Math.min(30,Math.trunc(limit))):30;
 return [
  "【保存資料での掲載先・タグ選定】提供された資料だけを使う。追加の検索・観測・投稿・タグ変更は行わない。",
  "無料公開できるタイトル・導入・見出し・結論から主題を最大3つに絞る。カテゴリ名や枠名だけでタグを足さない。有料部分・公開範囲が不明な本文・本人メモだけにある情報をタグにしない。",
  "同じ主題の他者記事で確認できた掲載面・日付・比較件数を示す。ブラウザのキーワードページではAIが関連を判定した記事や同名タグを設定した記事が候補。掲載の保証はない。人気順の1作者1記事という条件を新着やホームに広げない。本人ホームでの表示を他の読者への露出に換算しない。",
  "タグ別の流入を記事のPVや投稿件数から推定しない。50位のスキ数で必要数を計算しない。未取得は未確認とする。",
  "タグは最大"+cap+"個。"+(cap>=5?"通常は3〜5個が目安。":"")+"枠を埋める必要はない。該当なしも可。本人が選んだタグを優先し、外したタグを勝手に戻さない。重複を除き、#付きで1行1タグ。選定理由・対象の掲載面・実例・根拠の強さはコピー用タグと分ける。"
 ].join("\n");
}
export function studioPrompt(mode:StudioMode,keyword:string,report:ReturnType<typeof evidenceSummary>,source:string,own:Sample|null,history:{title:string;url?:string;tags?:string[]|null}[],memo="",options?:PeerOptions){
 const peers=options?.peerFirst;
 const task=mode==="new"?"新規記事を執筆する。本人の体験が提供されていない場合は、具体例を一般例として書く。":mode==="published"?"本人の公開記事を改稿する。元の立場・事実・リンク・有料境界を守る。本文未取得なら本人の原文の確認が必要な部分を示す。":"下書きは校正・必要最小限の添削に留める。本人の言い回し・経験・数字・リンクを残し、根拠がなければ原文をそのまま完成稿として採用する。原稿にない本人の体験を足さない。";
 return [(peers?"本人の記事編集者として、本文の作成を依頼された場合のみ、":"無名S noteの記事編集者として")+task,"選択・推定テーマ："+keyword,
 peers?savedDiscovery(options.tagLimit):discoveryInstruction,
 isNarrativeTopic(keyword)?"実体験・作品系：出来事や感情の流れ、本人の語り、ユーモアと余韻を優先。読者の悩み・解決策・早い結論・教訓を強制しない。読者との適合は主題と掲載先から判断する。":"誰がどんな場面で何を知りたくなるかを一つに絞る。検索語・掲載面・反応から読み取れる需要と編集上の仮説を区別する。需要を実測できないときは仮説として扱う。",
 (isNarrativeTopic(keyword)?"タイトル・導入・展開は原稿の約束と語りの自然さを点検する。":"読者が使う言葉をタイトルと導入に自然に置く。")+"本文の形式は研究と選択ジャンルに応じて決める。全ジャンルに同じメモ・チェックリスト・体験談の型を押し付けない。実話と記入例は明確に区別する。"+(peers?"制度や医療については提供資料に信頼できる根拠がない説明を補わない。":"制度や医療の具体的な説明には、確認できる最新の一次資料を使う。"),
 "他者の同テーマ比較と横断研究を優先して、想定する入口と題材を選ぶ。本人記事は文体・既存内容・改善対象の参照とする。タグ、検索、個人向け推薦、企画、SNSを同じ指標として扱わない。読後に次の疑問が生まれる箇所があれば、候補の中から本人の記事を一つ選び、文脈に合う一文とリンクを置く。該当記事がない場合は省く。第三者の氏名・タイトル・URL・独自表現を記事に転用しない。",
 (peers?"記事全文を求められた場合はタイトル、完成本文、関連タグの順に出す。見出しは必要な場合のみ。本人":"タイトル、完成本文、関連タグの順に、そのままコピーできる形で仕上げる。#・##の見出しは必要な場合のみ。タグは原則28個以下、最大30個。無名S")+"の自然な口調・顔文字・絵文字・間・オチを守る。本人の意図的な反復は消さない。"+(peers?"全文を出す場合は":"原稿がある場合は")+"最後の一文まで全段落を出力し、変更不要の文は原文のまま。",
 peers?"編集メモは投稿用原稿と分け、選定根拠と仮説を区別する。変更案は一度に一条件。":"投稿用原稿のあとに短い編集メモを添える。今回の読者、入口、題材を選んだ他者研究の根拠、関連記事を選んだ理由、採用した資料IDまたは比較件数と対応する変更を記す。判断に使えた根拠がなければ編集仮説と明記する。公開後は一度に一条件を変え、同じ掲載面・経過日数で3日・7日・14日の変化を確認する。クリック数、PV、表示数が不明なら代用した指標と限界を書く。noteに投稿しない。",
 "【他記事の匿名集計】"+(report?JSON.stringify(report):"同テーマで比較できる標本は未取得。人気・流入・伸びを断定しない。"),
 "【選択した本人記事の構造・反応】"+JSON.stringify(own),"【本人の関連記事候補】"+JSON.stringify(history),
 "【本人メモ】"+(memo||"なし"),"【本人原稿／参考となる公開部分】",source].join("\n\n");
}

