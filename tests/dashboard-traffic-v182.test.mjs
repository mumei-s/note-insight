import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {JSDOM} from 'jsdom';
const core=readFileSync('public/note-insight-dashboard-sync-core-v1.1.0.js','utf8');
const plain=x=>JSON.parse(JSON.stringify(x));
const period={periodType:'week',periodStart:'2026-12-22',periodEnd:'2026-12-28'};
function page(t,markup=''){
 const dom=new JSDOM('<main>'+markup+'</main>',{url:'https://note.com/sitesettings/stats',runScripts:'outside-only'});
 const w=dom.window;t.after(()=>w.close());w.fetch=async()=>Response.json({});w.setInterval=()=>0;
 w.eval(core.slice(0,core.indexOf("  window.addEventListener('DOMContentLoaded'"))+'window.parser={trafficChartRows,trafficDomRows,trafficToggle,collector,mineNetwork,captureJson,payloadFor,expandDashboardPanels,detectPeriod,captureScope,isArticleRow};})();');
 return {w,p:w.parser};
}
test('7日・28日グラフ：年なし日付、ゼロ値と複数流入元、期間外除外',t=>{
 const {p}=page(t);
 for(const days of [7,28]){
  const range={periodStart:days===7?'2026-12-22':'2026-12-01',periodEnd:'2026-12-28'};
  const labels=Array.from({length:days},(_,i)=>'12/'+(29-days+i));
  const rows=plain(p.trafficChartRows({labels:[...labels,'12/29'],data:[{label:'note.com',data:labels.map((_,i)=>i).concat(900)},{label:'no referrer',data:labels.map(()=>3).concat(99)}]},range));
  assert.equal(rows.length,days*2);assert.equal(rows[0].date,range.periodStart);assert.equal(rows[0].pv,0);assert.equal(new Set(rows.map(r=>r.date)).size,days);
  assert.equal(rows.filter(r=>r.source==='no referrer').length,days);
 }
 assert.deepEqual(plain(p.trafficChartRows({labels:['12/31','1/1'],series:[{name:'X',values:[1,2]}]},{periodStart:'2026-12-31',periodEnd:'2027-01-01'})).map(r=>r.date),['2026-12-31','2027-01-01']);
 assert.deepEqual(plain(p.trafficChartRows({granularity:'WEEK',labels:['12/22'],series:[{name:'note.com',data:[123]}]},period)),[]);
});
test('円グラフの値を日別に捏造せず、明示された日付付きリファラーだけを保存',t=>{
 const {p}=page(t);
 assert.deepEqual(plain(p.trafficChartRows({legend:[{name:'note.com',count:1730}]},period)),[]);
 assert.deepEqual(plain(p.trafficChartRows([{label:'12/25','note.com':150,'no referrer':25,otherUnrelated:1000}],period,['note.com','no referrer'])),[{date:'2026-12-25',source:'note.com',pv:150},{date:'2026-12-25',source:'no referrer',pv:25}]);
});
test('公式の流入元セクションの棒グラフだけから実数を読む',t=>{
 const {w,p}=page(t,'<p>2026/12/22〜2026/12/28</p><section><h2>記事の流入元</h2><button>円グラフ</button><button>時系列</button><figure data-name="StackedBarChart"></figure></section><section><h2>PV</h2><figure data-name="StackedBarChart"></figure></section>');
 const [traffic,metric]=w.document.querySelectorAll('figure');
 traffic['__reactFiber$test']={memoizedProps:{data:[{label:'12/25','note.com':150,'no referrer':25}]}};
 metric['__reactFiber$test']={memoizedProps:{data:[{label:'12/25','note.com':999}]}};
 assert.equal(p.trafficToggle().textContent,'時系列');
 assert.deepEqual(plain(p.trafficDomRows(['note.com','no referrer'])),[{date:'2026-12-25',source:'note.com',pv:150},{date:'2026-12-25',source:'no referrer',pv:25}]);
});
test('メンバーシップ件数を記事数に混ぜず、流入元時系列なしを未取得と判定',t=>{
 const {p}=page(t);
 const checkpoint={period,articleLimit:'20',progress:{done:['tab:記事'],opened:1},result:{articles:[{key:'m',contentType:'membership'}],sources:[{source:'note.com',pv:1730}],trafficSeries:[],metricSeries:[],chartSeries:[],totals:{},summary:{}}};
 const body=p.payloadFor(checkpoint,'fixture');
 assert.equal(body.contentSections.article.count,0);assert.equal(body.contentSections.article.scope,'partial-read');
 assert.deepEqual(plain(body.contentSections.missing),['流入元時系列','記事一覧']);
});
test('GraphQL流入元の日付系列を同じ期間だけ収集し、合計のPVには混ぜない',t=>{
 const {w,p}=page(t,'<p>2026/12/22〜2026/12/28</p>');
 const scope={...p.captureScope(),operation:'Dashboard_ReferrerSectionQuery'};
 p.captureJson('https://graphql.note.com/graphql#test',{data:{dashboardNoteReferrersChart:{legend:[{name:'note.com',count:1730}],timeSeriesBarChart:{labels:['12/22','12/28'],data:[{label:'note.com',data:[244,23]}]}}}},scope);
 const mined=p.mineNetwork();assert.equal(mined.sources[0].pv,1730);assert.equal(mined.trafficSeries.length,2);assert.equal(mined.metricSeries.length,0);
});
test('メンバーシップから読み込みを始めても記事タブを先に取得し分類を維持する',async t=>{
 const markup='<p>2026/12/22〜2026/12/28</p><button role="tab" aria-selected="false">記事</button><button role="tab" aria-selected="true">メンバーシップ</button><section id="list"></section>';
 const {w,p}=page(t,markup),tabs=[...w.document.querySelectorAll('[role="tab"]')],clicks=[];
 const table=(title,url='')=>'<table><thead><tr><th>タイトル</th><th>インプレッション</th><th>PV</th></tr></thead><tbody><tr><td>'+(url?'<a href="'+url+'">'+title+'</a>':title)+'</td><td>4999</td><td>236</td></tr></tbody></table>';
 const render=tab=>{for(const item of tabs)item.setAttribute('aria-selected',String(item===tab));w.document.getElementById('list').innerHTML=tab===tabs[0]?table('12月25日の記事','https://note.com/test/n/n1502c9aeb73c'):table('メンバーシップ')};
 render(tabs[1]);for(const tab of tabs)tab.onclick=()=>{clicks.push(tab.textContent);render(tab)};
 const scope=p.captureScope(),read=p.collector(null,'20'),checkpoint={scope,period,articleLimit:'20',progress:{started:false,activeLabel:'メンバーシップ',done:[],opened:0,pending:null,complete:false},result:null};
 await p.expandDashboardPanels(scope.href,scope.period,read,checkpoint);
 assert.equal(clicks[0],'記事');
 assert.equal(read.result.articles.filter(p.isArticleRow).length,1);
 assert.equal(read.result.articles.find(p.isArticleRow).url,'https://note.com/test/n/n1502c9aeb73c');
 assert.equal(read.result.articles.find(r=>r.contentType==='membership').title,'メンバーシップ');
});
