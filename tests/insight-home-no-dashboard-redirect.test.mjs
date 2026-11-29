import test from 'node:test';
import assert from 'node:assert/strict';
import {readdirSync,readFileSync} from 'node:fs';
const manifest=JSON.parse(readFileSync('public/manifest.webmanifest','utf8'));
const app=readFileSync('src/member-insight-live-v2.tsx','utf8');
test('the installed home icon still opens INSIGHT TOP',()=>{
  assert.equal(manifest.start_url,'/note-insight/?launch=top');
  assert.equal(manifest.display,'standalone');
});
test('opening or resuming INSIGHT does not dispatch the navigation trigger, even with the old extension',()=>{
  assert.doesNotMatch(app,/mumei-dashboard-entry-refresh|sitesettings\/stats/);
  const assets=readdirSync('dist/assets').filter(name=>name.endsWith('.js'));
  assert.ok(assets.length>0);
  for(const name of assets)assert.doesNotMatch(readFileSync('dist/assets/'+name,'utf8'),/mumei-dashboard-entry-refresh/,name);
});
test('in-place refresh on entry and resume and existing dashboard setup remain',()=>{
  assert.match(app,/if\(!official\)void loadOfficial\(\)/);
  assert.match(app,/void refreshSavedData\(false\)/);
  assert.match(app,/addEventListener\("pageshow",visible\)/);
  assert.match(app,/dashboard-setup\.html/);
});
