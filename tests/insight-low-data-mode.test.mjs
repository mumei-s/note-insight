import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
const read=p=>readFileSync(p,'utf8');
const html=read('index.html');
const script=html.match(/<script id="insight-low-data-mode">([\s\S]*?)<\/script>/)[1];
test('low data persists across launches and can explicitly be disabled without touching other storage',()=>{
 const data=new Map([['existing-history','preserved']]);
 const launch=q=>{const document={documentElement:{dataset:{}}};vm.runInNewContext(script,{URL,location:{href:'https://example.test/'+q},document,localStorage:{setItem:(k,v)=>data.set(k,v),getItem:k=>data.get(k)}});return document.documentElement.dataset.insightLowData;};
 assert.equal(launch(''),'0');assert.equal(launch('?lite=1'),'1');assert.equal(launch(''),'1');assert.equal(launch('?lite=0'),'0');assert.equal(launch(''),'0');assert.equal(data.get('existing-history'),'preserved');
});
test('opt-in mode skips decorative fetch paths before requesting images',()=>{
 assert.match(read('src/creator-avatar.tsx'),/if \(lowData \|\| !id/);
 assert.match(read('src/creator-avatar.tsx'),/return !lowData && src \? <img/);
 assert.match(read('src/member-insight-notifications-final.tsx'),/dataset\.insightLowData==="1"\)return rows/);
 // Keep decorative covers suppressed in the old gallery. The owner's new patrol
 // explicitly opts its one lazy, reduced-size story cover in for recognition.
 assert.match(read('src/owner-note-actions.tsx'),/\(!lowData \|\| patrol\) && src && src !== failed \? <img/);
 assert.match(read('src/owner-note-actions.tsx'),/patrol=false/);
 assert.match(read('src/owner-note-actions.tsx'),/className="insight-patrol-story"[\s\S]+?<Cover kind="article"[^>]+ patrol \/>/);
 assert.match(read('src/owner-note-actions.tsx'),/dataset\.insightLowData === "1"\)\) return;\n    const keys/);
});
