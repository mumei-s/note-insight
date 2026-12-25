import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import * as React from 'react';
import { sceneFixture, pause } from './react-scene-fixture.mjs';

test('一般利用者は通常分析と統合分析の2入口のみ。旧分析も統合画面へ移行する', async t => {
 const h=await sceneFixture(t,{dependencies:{'./member-insight-analytics-pro-v3':{MemberInsightAnalyticsProV3:({view})=>React.createElement('div',{'data-pro-view':view})}}});
 const {MemberInsightAnalysisHub:C}=h.load('src/member-insight-analysis-hub.tsx');
 await h.render(C,{noteId:'tester'});
 assert.deepEqual([...h.w.document.querySelectorAll('.miah-menu-main strong')].map(x=>x.textContent),['通常分析','INSIGHT 分析']);
 assert.equal(h.w.document.querySelector('.miah-selected'),null);
 const normal=new URL(h.w.document.querySelector('.miah-kind-normal .miah-menu-main').href);
 assert.equal(normal.searchParams.get('account'),'tester');
 await h.click(h.w.document.querySelector('.miah-kind-dashboard .miah-menu-main'));
 assert.equal(h.w.document.querySelector('[data-pro-view]').dataset.proView,'unified');
 await h.click(h.w.document.querySelector('.miah-menu-back'));
 assert.equal(h.w.document.querySelector('.miah-selected'),null);
 for(const old of ['notifications','verdict']){
  await React.act(async()=>{h.w.history.pushState({},'', '?analysisPanel='+old);h.w.dispatchEvent(new h.w.PopStateEvent('popstate'));await pause()});
  assert.equal(h.w.document.querySelector('[data-pro-view]').dataset.proView,'unified');
 }
});
test('直接URLの本人通知分析と設定リンクが対象アカウント・分析一覧への戻り先を維持する', async t => {
  const h = await sceneFixture(t, { dependencies: {
    './member-insight-analytics-pro-v3': { MemberInsightAnalyticsProV3: () => null },
    './member-insight-analysis-summary-client': { loadNotificationSummary: async () => ({ sample: 0 }) },
  } });
  h.w.history.replaceState({}, '', '/note-insight/?insightMode=analysis&analysisPanel=notifications#dashboard');
  const { MemberInsightAnalysisHub } = h.load('src/member-insight-analysis-hub.tsx');
  await h.render(MemberInsightAnalysisHub, { noteId: 'ss_yr' });
  assert.ok(h.w.document.querySelector('.miah-selected.miah-kind-dashboard'));
  for (const gear of h.w.document.querySelectorAll('.miah-menu-settings')) {
    const url = new URL(gear.href); assert.equal(url.pathname, '/note-insight/dashboard-setup.html');
    assert.equal(url.searchParams.get('account'), 'ss_yr'); assert.equal(url.searchParams.get('role'), 'owner'); assert.equal(url.searchParams.get('auto'), '0');
    assert.equal(new URL(url.searchParams.get('return')).searchParams.has('analysisPanel'), false);
  }
});

test('プロ分析は通知取得を必須にせず、総合判定を開いた時に同じ保存履歴を照合する', async t => {
  let summaries = 0;
  const days = Array.from({ length: 14 }, (_, i) => ({ date: new Date(Date.now() - (14 - i) * 86400000).toISOString().slice(0, 10), pageViews: (i + 1) * 10, likes: i + 1, comments: 1 }));
  const payload = { noteId: 'tester', latestDashboard: { pageViews: 1050, likes: 105, comments: 14, capturedAt: new Date().toISOString() }, dailyMetrics: days, dailyHistory: days, topArticles: [] };
  const h = await sceneFixture(t, { fetch: async (_url, init) => Response.json(JSON.parse(init.body).action === 'follower-count' ? { followerCount: { count: 7 } } : payload), dependencies: {
    './insight-account-store': { INSIGHT_TOKEN_KEY: 'fixture-token', currentStoredInsightAccount: () => ({ noteId: 'tester' }) },
    './insight-release': { CURRENT_DASHBOARD_VERSION: '1.6.4', CURRENT_INSIGHT_APP_VERSION: 'fixture', CURRENT_NOTIFICATION_VERSION: '3.6.24' },
    './member-insight-analysis-summary-client': { loadNotificationSummary: async () => { summaries++; return { total: 105, dailyCounts: days.map((row, i) => ({ date: row.date, count: i + 1 })) }; } },
  } });
  h.w.localStorage.setItem('fixture-token', 'test-token');
  const { MemberInsightAnalyticsProV3 } = h.load('src/member-insight-analytics-pro-v3.tsx');
  await h.render(MemberInsightAnalyticsProV3, { view: 'dashboard' });
  assert.equal(summaries, 0); assert.ok(h.w.document.querySelector('.mipro-view-dashboard')); assert.match(h.w.document.querySelector('.mipro').textContent, /1,050/);
  await h.render(MemberInsightAnalyticsProV3, { view: 'verdict' });
  assert.equal(summaries, 1); assert.equal(h.w.document.querySelector('.mipro-head h2').textContent, '総合判定');
  assert.match(h.w.document.querySelector('.mipro-view-verdict').textContent, /同日相関 1\.00/);
  assert.ok(h.w.document.querySelector('svg[aria-label="横軸は保存通知件数、縦軸は公式PV"]'));
  assert.equal(h.w.document.querySelector('.mipro-trend'), null);
  assert.match(h.w.document.querySelector('.mipro').textContent, /因果ではありません|増やしたとは判定しません/);
});

test('通常分析の戻り先を分析一覧へ統一し、演出は背景・動きを減らす設定で停止する', async t => {
  const dom = new JSDOM('<a id="analysisBack"></a><button id="close"></button><main id="content"><figure class="public-donut"></figure><svg class="spark"></svg></main>', { url: 'https://mumei-s.github.io/note-insight/install-free-analysis-v3.html?return=https%3A%2F%2Fevil.example', runScripts: 'outside-only', pretendToBeVisual: true });
  t.after(() => dom.window.close()); const w = dom.window; let mediaChanged;
  const media = { matches: false, addEventListener(_type, fn) { mediaChanged = fn; } }; w.matchMedia = () => media;
  w.eval(readFileSync('public/public-analysis-motion.js', 'utf8'));
  assert.equal(w.document.querySelector('#analysisBack').href, 'https://mumei-s.github.io/note-insight/?insightMode=analysis#dashboard');
  const chart = w.document.querySelector('.public-donut'); assert.equal(chart.dataset.motion, 'on');
  media.matches = true; mediaChanged(); assert.equal(chart.dataset.motion, 'off');
  media.matches = false; mediaChanged(); assert.equal(chart.dataset.motion, 'on');
  Object.defineProperty(w.document, 'visibilityState', { configurable: true, value: 'hidden' }); w.document.dispatchEvent(new w.Event('visibilitychange')); assert.equal(chart.dataset.motion, 'off');
  Object.defineProperty(w.document, 'visibilityState', { configurable: true, value: 'visible' }); w.document.dispatchEvent(new w.Event('visibilitychange')); assert.equal(chart.dataset.motion, 'on');
  const late = w.document.createElement('figure'); late.className = 'public-donut'; w.document.querySelector('#content').append(late); await pause(); assert.equal(late.dataset.motion, 'on');
});

test('保存通知の区間集計は本人の選択期間に限定、種別・反応者・日別を統合する',async t=>{
 const h=await sceneFixture(t);
 const {combine}=h.load('supabase/functions/insight-notification-analysis-summary/aggregate.ts');
 const result=combine([
  {k:[['2026-12-20','like',2,2],['2026-12-10','like',10,10]],a:[['2026-12-20','a',2,1,'A','https://note.com/a'],['2026-12-10','hidden',10,1,'Hidden','']],h:[['2026-12-20',9,2]]},
  {k:[['2026-12-24','purchase',1,1],['2026-12-24','tip',1,0]],a:[['2026-12-24','a',1,2,'A','https://note.com/a'],['2026-12-24','b',1,2,'B','']],h:[['2026-12-24',10,2]]}
 ],7,Date.parse('2026-12-24T12:00:00Z'));
 assert.equal(result.total,4);assert.equal(result.people,2);assert.equal(result.repeatPeople,1);assert.equal(result.kindCounts.purchase,1);assert.equal(result.kindCounts.tip,1);assert.equal(result.exactTimeCount,3);assert.equal(result.topActors[0].count,3);assert.doesNotMatch(JSON.stringify(result),/Hidden/);
 const empty=combine([],28,Date.now());assert.equal(empty.total,0);assert.equal(empty.peakHour,null);
});

test('一般参加者とss_yrの旧画面では研究・記事メーカーを表示せず、新本人メニューの遷移だけを許可する',async t=>{
 let account="member-fixture";
 const h=await sceneFixture(t,{globals:{requestAnimationFrame:fn=>h.w.requestAnimationFrame(fn),cancelAnimationFrame:id=>h.w.cancelAnimationFrame(id)},dependencies:{
  './insight-account-store':{INSIGHT_TOKEN_KEY:"fixture-token",EXPLICIT_LOGOUT_KEY_PREFIX:"logout:",currentStoredInsightAccount:()=>({noteId:account})},
  './member-insight-analytics-pro-v3':{MemberInsightAnalyticsProV3:()=>null},
  './algorithm-saved-studio':{SavedArticleStudio:()=>React.createElement("div",{"data-owner-tool":"studio"})},
  './algorithm-lab':{AlgorithmLab:()=>React.createElement("div",{"data-owner-tool":"algorithm"})}
 }});
 const {MemberInsightAnalysisHub:C}=h.load("src/member-insight-analysis-hub.tsx"),doc=h.w.document,ls=h.w.localStorage,token="verified-fixture";
 ls.setItem("fixture-token",token);
 const menu=()=>assert.deepEqual([...doc.querySelectorAll(".miah-menu-main strong")].map(el=>el.textContent),["通常分析","INSIGHT 分析"]);
 const closed=()=>{menu();assert.equal(doc.querySelector(".miah-selected"),null);assert.equal(doc.querySelector("[data-owner-tool]"),null);assert.doesNotMatch(doc.body.textContent,/記事メーカー|アルゴリズム研究/);};
 const route=async(panel,event="popstate")=>{await React.act(async()=>{h.w.history.replaceState({}, "", "?analysisPanel="+panel+"#dashboard");h.w.dispatchEvent(new h.w.Event(event));await pause()});};
 // Actual participant shape, including a matching local token, cannot enable either owner route.
 await h.render(C,{noteId:account,algorithmToken:token,ownerToolsEnabled:true});closed();
 for(const panel of ["algorithm","studio"]){await route(panel);closed();}
 // ss_yr authenticated, but classic menu: still exactly two common analysis choices.
 account="ss_yr";await h.render(C,{noteId:account,algorithmToken:token,ownerToolsEnabled:false});closed();
 for(const panel of ["algorithm","studio"]){await route(panel);closed();}
 // New owner workspace may open either panel, but the common menu never grows duplicate cards.
 await h.render(C,{noteId:account,algorithmToken:token,ownerToolsEnabled:true});
 await route("algorithm","mumei-insight-navigation");await React.act(async()=>{await pause()});
 menu();assert.ok(doc.querySelector(".miah-kind-algorithm.miah-selected"));
 await route("studio","mumei-insight-navigation");await React.act(async()=>{await pause()});
 menu();assert.ok(doc.querySelector(".miah-kind-studio.miah-selected"));
 // Toggling classic or changing account while a studio panel is open closes it.
 await h.render(C,{noteId:account,algorithmToken:token,ownerToolsEnabled:false});closed();
 await h.render(C,{noteId:account,algorithmToken:token,ownerToolsEnabled:true});
 account="member-fixture";ls.setItem("fixture-token","different");
 await React.act(async()=>{h.w.dispatchEvent(new h.w.Event("storage"));await pause()});closed();
});
