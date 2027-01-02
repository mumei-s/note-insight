import test from 'node:test';
import assert from 'node:assert/strict';
import * as React from 'react';
import {sceneFixture} from './react-scene-fixture.mjs';

test('numbered jump and first/last are bounded even with a large history',async t=>{
 const h=await sceneFixture(t);
 const {HistoryPager}=h.load('src/insight-history-pager.tsx');
 const calls=[],props={page:1,pages:8901,choices:true,onPage:p=>calls.push(p)};
 await h.render(HistoryPager,props);
 const get=label=>[...h.w.document.querySelectorAll('button')].find(x=>x.textContent===label);
 assert.equal(get('最初').disabled,true);
 assert.equal(h.w.document.querySelectorAll('option').length,21);
 await h.click(get('最後'));
 assert.deepEqual(calls,[8901]);
 await h.render(HistoryPager,{...props,page:8901});
 assert.equal(get('最後').disabled,true);
 for(const invalid of ['','0','-1','1.5','8902','３a']){
  await h.change(h.w.document.querySelector('input'),invalid);
  assert.equal(get('移動').disabled,true);
 }
 await h.change(h.w.document.querySelector('input'),'４３');
 await h.click(get('移動'));
 assert.deepEqual(calls,[8901,43]);
 await h.render(HistoryPager,{...props,page:43,busy:true});
 for(const button of h.w.document.querySelectorAll('button'))assert.equal(button.disabled,true);
 await h.render(HistoryPager,{...props,page:43});
 await h.click(get('最初'));
 assert.deepEqual(calls,[8901,43,1]);
 await h.render(HistoryPager,{...props,pages:1});
 assert.equal(h.w.document.querySelector('nav'),null);
});
test('in-memory paging resets for a new scope and clamps a shrinking list',async t=>{
 const h=await sceneFixture(t);
 const {HistoryPager,useHistorySlice}=h.load('src/insight-history-pager.tsx');
 const rows=Array.from({length:101},(_,i)=>'row'+i);
 function List({scope,count}){
  const {items,pager}=useHistorySlice(rows.slice(0,count),50,scope);
  return React.createElement('section',{},React.createElement('p',{},items[0]),React.createElement(HistoryPager,pager));
 }
 const render=(scope,count)=>h.render(List,{scope,count});
 const first=()=>h.w.document.querySelector('p').textContent;
 await render('A',101);
 await h.click([...h.w.document.querySelectorAll('button')].find(x=>x.textContent==='最後'));
 assert.equal(first(),'row100');
 await render('A',99);assert.equal(first(),'row50');
 await render('B',101);assert.equal(first(),'row0');
});
