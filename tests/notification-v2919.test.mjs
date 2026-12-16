import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import {JSDOM} from "jsdom";
const read=p=>readFile(new URL(`../${p}`,import.meta.url),"utf8");
const has=(text,items)=>{for(const x of items)assert.match(text,new RegExp(x.replace(/[.*+?^${}()|[\]\\]/g,"\\$&")))};

test("V3.6.20 loads split notification architecture",async()=>{
  const v3=await read("public/note-insight-notification-v3.user.js"),reader=await read("public/note-insight-notification-reader-v4.js"),controls=await read("public/note-insight-notification-controls-v1.js");
  assert.match(v3,/@version\s+3\.6\.20/);
  for(const p of ["note-insight-notification-network-v3300.js?v=36160","note-insight-notification-reader-v4.js?v=36160","note-insight-notification-controls-v1.js?v=140","note-insight-notification-filter-v4.js?v=419","note-insight-notification-return-v1.js?v=120","note-insight-notification-status-bridge-v1.js?v=110","note-insight-notification-settings-bridge-v1.js?v=110","note-insight-notification-account-pair-v1.js?v=100"])assert.ok(v3.includes(p),p);
  assert.doesNotMatch(v3,/notification-autoscan-v2970\.js\?v=|notification-bootstrap-v2966\.js\?v=|runtime-v2939-filter\.js\?v=/);
  has(reader,["function directPanel","function findPanel(){return directPanel()}","actor_image_url:img","function scheduleAuto","MAX_NOTICES=300","net.syncCurrent","automatic:true"]);
  assert.doesNotMatch(reader,/INSIGHT【通知】|フィルター ON|TOOLBAR_ID|notification-filter-settings\.html/);
  has(controls,["INSIGHT【スキ履歴】","フィルター ON","フィルター OFF","data-action=\"settings\""]);
});

test("automatic notification reading is Reader-only and does not require controls",async()=>{
  const v3=await read("public/note-insight-notification-v3.user.js"),reader=await read("public/note-insight-notification-reader-v4.js");
  assert.doesNotMatch(v3,/note-insight-notification-runtime-v2958\.js\?v=/);
  assert.match(reader,/function scheduleAuto/);assert.match(reader,/scan\(\{automatic:true\}\)/);
  const network=await read("public/note-insight-notification-network-v3300.js");assert.match(network,/async function syncHistory/);assert.match(network,/writeJournal/);assert.match(reader,/net\.syncCurrent/);assert.match(reader,/new MutationObserver/);
  assert.doesNotMatch(reader,/data-action="filter"|data-action="settings"|data-action="insight"/);
});

test("installer is isolated, versionless and browser-specific",async()=>{
  const redirect=await read("public/tool-setup.html"),setup=await read("public/notification-browser-install.html"),top=await read("src/insight-top-install-v16.ts"),route=await read("src/insight-notification-update-route-v1.ts"),bridge=await read("public/note-insight-bridge.user.js");
  has(redirect,["notification-browser-install.html","location.replace(target.href)"]);
  assert.doesNotMatch(redirect,/ブラウザ別インストール|raw\.githubusercontent\.com\/mumei-s\/note-insight\/main\/public\/note-insight-notification-v3\.user\.js/);
  has(setup,["mumei-installer-boundary","INSIGHT インストール / 更新","本人通知ツール","本人通知をインストール / 更新","ブラウザ別インストール","insight-release.json","notificationVersion","raw.githubusercontent.com/mumei-s/note-insight/main/public/note-insight-notification-v3.user.js","mumei-notification-v3-loader","mumei-notification-tool-version","apps.apple.com/jp/app/userscripts/id1463298887","data-browser=\"android-edge\"","data-browser=\"android-firefox\"","data-browser=\"android-other\"","data-browser=\"ios-safari\"","data-browser=\"ios-other\"","data-browser=\"pc-edge\"","data-browser=\"pc-chrome\"","data-browser=\"pc-firefox\"","data-browser=\"pc-opera\"","data-browser=\"mac-safari\"","Yahoo!ブラウザー"]);
  assert.doesNotMatch(setup,/本人通知 V\d|V3\.3\.6をインストール|script_installation\.php#url=/);
  has(top,["./tool-setup.html?from=top","mumei-notice-controls","mumei-notice-feature-toggle","mumei-notification-feature-ui-v1","mumei-notification-feature-bridge-v1","note公式🔔のINSIGHTパネル・自動読込をOFFにする","note公式🔔のINSIGHTパネル・自動読込をONにする"]);
  assert.match(top,/grid-template-columns:minmax\(0,2.4fr\) minmax\(22px,.8fr\)/);
  has(route,["notification-update.html"]);
  has(bridge,["互換停止版"]);
});

test("release tracks V3.6.20 without putting the version in the user-facing label",async()=>{
  const manifest=JSON.parse(await read("public/insight-release.json")),release=await read("src/insight-release.ts"),v3=await read("public/note-insight-notification-v3.user.js");
  assert.equal(manifest.appVersion,"2026.09.30.7");assert.equal(manifest.notificationVersion,"3.6.20");assert.equal(manifest.dmVersion,"1.4.9");assert.equal(manifest.notificationLabel,"本人通知");assert.equal(manifest.dashboardVersion,"1.6.4");
  assert.match(release,/CURRENT_INSIGHT_APP_VERSION = "2026\.09\.30\.7"/);assert.match(release,/CURRENT_NOTIFICATION_VERSION = "3\.6\.20"/);assert.match(v3,/@version\s+3\.6\.20/);
});

test("Dashboard and notification auth prefer explicit owner before stale member session",async()=>{const dash=await read("supabase/functions/insight-dashboard-import-token/index.ts"),notice=await read("supabase/functions/insight-notification-import-token/index.ts");for(const src of [dash,notice])assert.match(src,/if\(preferred==="owner"&&await owner\(req\)\)return ownerIdentity\(\);const p=await participant\(req\)/)});

test("private notification categories stay dense while public duplicates are excluded",async()=>{const ui=await read("src/member-insight-notifications-final.tsx"),picker=await read("src/insight-notification-ui-v18.ts"),feed=await read("supabase/functions/insight-notification-feed-final/index.ts");has(ui,["reply_self","membership_join","purchase","tip","other"]);has(feed,["[\"like\",\"follow\",\"comment\",\"creator_article_posted\"]"]);has(picker,["スキ","人物フォロー","通常コメント","記事投稿"])});

test("legacy notification sync is a true no-require stop wrapper and Dashboard core is route-scoped",async()=>{
  const legacy=await read("public/note-insight-notification-sync.user.js"),dash=await read("public/note-insight-dashboard-sync-core-v1.1.0.js"),boot=await read("public/note-insight-dashboard-sync.user.js");
  assert.match(legacy,/旧本人通知ツール互換停止版/);
  assert.doesNotMatch(legacy,/@require/);
  assert.match(legacy,/__mumeiLegacyNotificationSyncRetired/);
  assert.match(dash,/location\.origin!=='https:\/\/note\.com'/);
  assert.match(dash,/sitesettings\\\/stats/);assert.doesNotMatch(dash,/sitesettings\\\/stats\|dashboard/);
  assert.match(dash,/VERSION='1\.6\.4'/);
  assert.match(boot,/@version\s+1\.6\.4/);
  assert.match(boot,/dashboard-sync-core-v1\.1\.0\.js\?v=164/);
});


test("stale Dashboard flow never hijacks ordinary note navigation",async t=>{
  const boot=await read("public/note-insight-dashboard-sync.user.js");
  const dom=new JSDOM('<p>アクセス状況 ページビュー</p>',{url:'https://note.com/tester/n/n123',runScripts:'outside-only'}),w=dom.window;
  t.after(()=>w.close());w.sessionStorage.setItem('mumei-dashboard-flow-v143','1');
  const calls=[];w.fetch=()=>{calls.push('fetch');throw Error('must not run')};w.GM_getValue=()=>{calls.push('get-pending');return ''};
  w.__location={href:w.location.href,origin:w.location.origin,search:w.location.search,pathname:w.location.pathname,assign:()=>calls.push('navigate')};
  w.eval(boot.replace("'use strict';","'use strict'; const location=window.__location;"));await new Promise(resolve=>setImmediate(resolve));
  assert.equal(w.sessionStorage.getItem('mumei-dashboard-flow-v143'),null);assert.deepEqual(calls,[]);assert.equal(w.document.querySelector('#mumei-dashboard-sync'),null);
});


test("Postgres fallback keeps saved normal history visible during Edge 402",async()=>{
  const ui=await read("src/member-insight-unified-v4.tsx");
  assert.match(ui,/insight_member_read_fallback/);
  assert.match(ui,/BACKEND_RESTRICTED_402/);
  assert.match(ui,/await dbFallback\(endpoint,action,extra,token\)/);
  assert.match(ui,/__dbFallback:true/);
  assert.match(ui,/SUMMARY_CACHE_PREFIX/);
  assert.match(ui,/DATA_CACHE_PREFIX/);
});


test("specialized Postgres fallbacks cover comments favorites and social",async()=>{
  const helper=await read("src/insight-member-db-fallback.ts"),comments=await read("src/member-insight-comments-final.tsx"),favorites=await read("src/member-insight-favorites-final.tsx"),social=await read("src/member-insight-social-v2.tsx");
  assert.match(helper,/insight_comment_events_fallback/);assert.match(helper,/insight_favorite_groups_fallback/);assert.match(helper,/insight_social_events_fallback/);
  for(const src of [comments,favorites,social])assert.match(src,/memberDbReadFallback/);
});
