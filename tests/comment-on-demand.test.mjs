import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

const src=readFileSync(new URL('../src/member-insight-comments-final.tsx',import.meta.url),'utf8');
const workflow=readFileSync(new URL('../.github/workflows/insight-public-comment-auto.yml',import.meta.url),'utf8');
const fn=src.match(/const collectOnDemand=\(returned=false\)=>\{([\s\S]*?)\n  \};/)?.[1];
assert.ok(fn,'visible-view collector exists');
function harness(account='ss_yr'){
 let time=1000000,calls=0,activeToken='session';
 const scope=account+'|session';
 const c=vm.createContext({disposed:false,document:{visibilityState:'visible'},collectionController:{current:null},token:'session',localStorage:{getItem:()=>activeToken},INSIGHT_TOKEN_KEY:'key',COMMENT_COLLECTION:new Map(),COMMENT_AUTO_ATTEMPT:new Map(),viewScope:scope,revision:1,Date:{now:()=>time},canRetainInsightView:at=>typeof at==='number'&&at<=time,isFreshInsightView:(at,limit)=>typeof at==='number'&&at<=time&&time-at<=limit,remember:(m,k,v)=>m.set(k,v),collectComments:()=>{calls++}});
 const run=(returned=false)=>vm.runInContext('(function(returned){'+fn+'})('+String(returned)+')',c);
 return{run,c,count:()=>calls,advance:n=>time+=n,changeToken:t=>activeToken=t,scope,now:()=>time};
}
for(const account of ['ss_yr','member-fixture'])test(account+' receives only visible event-driven refresh',()=>{
 const h=harness(account);h.run();assert.equal(h.count(),1);
 h.run();h.advance(59999);h.run();assert.equal(h.count(),1);
 h.advance(2);h.run();assert.equal(h.count(),2);
});
test('hidden view, canceled mount, busy request and stale authorization never initiate a collection',()=>{
 const h=harness();h.c.document.visibilityState='hidden';h.run();h.c.document.visibilityState='visible';h.c.disposed=true;h.run();h.c.disposed=false;
 h.c.collectionController.current={};h.run();h.c.collectionController.current=null;h.changeToken('other');h.run();assert.equal(h.count(),0);
 h.changeToken('session');h.run();assert.equal(h.count(),1);
});
test('recent manual result prevents a redundant background refresh; stale cache refreshes next time the view returns',()=>{
 const h=harness();h.c.COMMENT_COLLECTION.set(h.scope,{at:h.now(),revision:1});h.run();assert.equal(h.count(),0);
 h.advance(60001);h.run();assert.equal(h.count(),0,'same-document panel remount keeps the verified view');h.run(true);assert.equal(h.count(),1);
});
test('comment workflow keeps manual dispatch only; UI does not poll status on a timer',()=>{
 assert.match(workflow,/workflow_dispatch:/);assert.doesNotMatch(workflow,/\bcron:|\bschedule:/);
 assert.match(src,/Promise\.resolve\(\)\.then\(\(\)=>collectOnDemand\(\)\)/);assert.match(src,/watchInsightReturn\(\(\)=>collectOnDemand\(true\)\)/);
 assert.doesNotMatch(src,/JSON\.stringify\(\{action:"status"\}\)|setAutoSync|10分間隔/);
 assert.match(src,/collectComments\(articleKey\|\|null,true\)/);
});
