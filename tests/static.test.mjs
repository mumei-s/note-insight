import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import test from "node:test";

test("GitHub Pages artifact is anonymous and installable", async () => {
  const index = await readFile(new URL("../dist/index.html", import.meta.url), "utf8");
  const manifest = JSON.parse(
    await readFile(new URL("../dist/manifest.webmanifest", import.meta.url), "utf8"),
  );
  const assetNames = await readdir(new URL("../dist/assets/", import.meta.url));
  const javascript = (
    await Promise.all(
      assetNames
        .filter((name) => name.endsWith(".js"))
        .map((name) => readFile(new URL(`../dist/assets/${name}`, import.meta.url), "utf8")),
    )
  ).join("\n");

  assert.match(index, /無名 S note/);
  assert.equal(manifest.start_url, "/note-insight/");
  assert.equal(manifest.display, "standalone");
  assert.doesNotMatch(
    index + javascript,
    /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i,
  );
});

test("private values are not checked into the public frontend", async () => {
  const apiSource = await readFile(new URL("../src/api.ts", import.meta.url), "utf8");
  assert.doesNotMatch(apiSource, /INSIGHT_SESSION_SECRET/);
  assert.doesNotMatch(apiSource, /INSIGHT_OWNER_ACCESS_HASH/);
  assert.match(apiSource, /X-Insight-Entry/);
  assert.match(apiSource, /X-Insight-Member/);
});

test("TOP embeds each participant rail in its own entrance", async () => {
  const top = await readFile(new URL("../src/hub-home.tsx", import.meta.url), "utf8");
  const app = await readFile(new URL("../src/App.tsx", import.meta.url), "utf8");

  assert.match(top, /INSIGHT参加クリエイター/);
  assert.match(top, /名鑑参加クリエイター/);
  assert.match(top, /<Entrance title="INSIGHT"[^>]*><ParticipantRail kind="insight"/);
  assert.match(top, /<Entrance title="クリエイター名鑑"[^>]*><ParticipantRail kind="catalog"/);
  assert.match(top, /profileUrl: `https:\/\/note\.com\/\$\{person\.note_id\}`/);
  assert.match(top, /profileUrl: icons\[creator\.note_id\]\?\.profileUrl/);
  assert.match(top, /#catalog\/\$\{encodeURIComponent\(person\.noteId\)\}/);
  assert.match(app, /CatalogIconsPage initialNoteId/);
});

test("card management remains authenticated-self-only and gates game use", async () => {
  const memberPage = await readFile(new URL("../public/directory-member.html", import.meta.url), "utf8");
  const dataClient = await readFile(new URL("../src/game-data-client.ts", import.meta.url), "utf8");
  const gameData = await readFile(new URL("../supabase/functions/creator-game-data/index.ts", import.meta.url), "utf8");
  const ledger = await readFile(new URL("../supabase/functions/creator-battle-ledger/index.ts", import.meta.url), "utf8");

  assert.match(memberPage, /OWNERも名鑑参加者として自分のカード/);
  assert.match(memberPage, /他参加者の画像を編集・削除することはできません/);
  assert.doesNotMatch(memberPage, /participantId/);
  assert.match(memberPage, /battleOptIn/);
  assert.match(dataClient, /X-Owner-Token/);
  assert.match(dataClient, /X-Insight-Member/);
  assert.match(gameData, /noteUrlname: "ss_yr"/);
  assert.match(gameData, /BATTLE_CARD_REQUIRED/);
  assert.match(ledger, /if \(await owner\(req\)\)/);
  assert.match(ledger, /PLAYER_CARD_NOT_AVAILABLE/);
});

test("OWNER bypasses the participant password with note-profile verification", async () => {
  const access = await readFile(new URL("../src/access-portal.tsx", import.meta.url), "utf8");
  const owner = await readFile(new URL("../src/owner-gate.tsx", import.meta.url), "utf8");

  assert.match(access, /OWNERはパスワード不要/);
  assert.match(access, /hasVerifiedOwnerSession/);
  assert.match(access, /OWNER本人認証で入る/);
  assert.match(owner, /noteプロフィールへ一時コード/);
  assert.match(owner, /nextRoute\(\)/);
});

test("the six game modes have distinct live mechanics and shared cinematic results", async () => {
  const arena = await readFile(new URL("../src/battle-arena-page.tsx", import.meta.url), "utf8");
  const engine = await readFile(new URL("../src/game-card-engine.ts", import.meta.url), "utf8");
  const ui = await readFile(new URL("../src/game-ui.tsx", import.meta.url), "utf8");
  const command = await readFile(new URL("../src/game-command.tsx", import.meta.url), "utf8");
  const tap = await readFile(new URL("../src/game-tap.tsx", import.meta.url), "utf8");
  const puzzle = await readFile(new URL("../src/game-match-view.tsx", import.meta.url), "utf8");
  const shooter = await readFile(new URL("../src/game-target-view.tsx", import.meta.url), "utf8");
  const quest = await readFile(new URL("../src/game-quest.tsx", import.meta.url), "utf8");
  const race = await readFile(new URL("../src/game-race.tsx", import.meta.url), "utf8");
  const styles = await readFile(new URL("../public/creator-world-game-v5.css", import.meta.url), "utf8");
  const cinematic = await readFile(new URL("../public/creator-world-game-v9-six.css", import.meta.url), "utf8");
  const ledger = await readFile(new URL("../supabase/functions/creator-battle-ledger/index.ts", import.meta.url), "utf8");
  const gameMigration = await readFile(new URL("../supabase/migrations/20260830180000_creator_duels_six_games.sql", import.meta.url), "utf8");
  const spec = await readFile(new URL("../docs/GAME_SPEC.md", import.meta.url), "utf8");

  assert.match(ui, /BATTLE<br \/>START/);
  assert.match(ui, /WIN/);
  assert.match(ui, /DRAW/);
  assert.match(ui, /LOSE/);
  assert.match(ui, /EXP/);
  for (const token of ["ROUND", "RIVAL INTENT", "ATTACK", "GUARD", "SIGNATURE", "CRITICAL", "COUNTER"]) assert.match(command, new RegExp(token));
  for (const token of ["TIME", "COMBO", "FEVER", "PERFECT", "GREAT", "GOOD", "MISS", "onPointerDown"]) assert.match(tap, new RegExp(token));
  for (const token of ["W = 6", "H = 6", "CHAIN", "ARCANE NOVA", "SHIELD", "onPointerDown", "onPointerUp"]) assert.match(puzzle, new RegExp(token));
  for (const token of ["onPointerMove", "BOSS CARD", "PILOT SHIELD", "COMBO", "CRITICAL", "NOVA"]) assert.match(shooter, new RegExp(token));
  for (const token of ["WAVE_HP", "ATTACK", "GUARD", "SKILL", "SP", "BOSS", "GameResultOverlay", "GameAtmosphere"]) assert.match(quest, new RegExp(token));
  for (const token of ["FINISH = 1000", "LANE", "BOOST", "ENERGY", "HAZARD", "onPointerDown", "onPointerUp", "GameResultOverlay", "GameAtmosphere"]) assert.match(race, new RegExp(token));
  assert.match(engine, /deriveCardStats/);
  assert.match(engine, /balanceRatio/);
  assert.match(ui, /visibilitychange/);
  assert.match(ui, /PAUSED/);
  assert.match(arena, /TRIAL PLAY/);
  assert.match(arena, /RANKED MATCH/);
  assert.match(arena, /enemyCardPosition/);
  assert.match(arena, /playerCard\.url/);
  assert.match(arena, /row\.playerCard\.url/);
  assert.match(arena, /row\.opponent\.cardUrl/);
  assert.match(arena, /row\.byGame/);
  assert.match(arena, /6つのゲーム/);
  assert.match(arena, /CreatorQuestBattle/);
  assert.match(arena, /StarCircuitBattle/);
  assert.match(styles, /g5BeatCountdown/);
  assert.match(styles, /prefers-reduced-motion/);
  for (const token of ["g9-atmosphere", "g9-cut-in", "g9ScreenShake", "g9-result-cast", "g9-quest", "g9-race", "prefers-reduced-motion"]) assert.match(cinematic, new RegExp(token));
  assert.match(ui, /playerArt \|\| resolved\.player/);
  assert.match(ui, /enemyArt \|\| resolved\.enemy/);
  assert.match(ledger, /"choice", "tap", "puzzle", "shoot", "quest", "race"/);
  assert.match(ledger, /quest: \{ wins: 0/);
  assert.match(ledger, /race: \{ wins: 0/);
  assert.match(gameMigration, /creator_duels_game_mode_check/);
  assert.match(gameMigration, /'quest'::text/);
  assert.match(gameMigration, /'race'::text/);
  assert.match(spec, /fb2fc687afc18291bcc1dd1fd7472bcdeb624d70/);
  assert.doesNotMatch(arena + engine + ui + command + tap + puzzle + shooter + quest + race + spec, /docs\.google|drive\.google|sheets\.google/i);
});

test("the public participant cache is isolated behind RLS and an edge function", async () => {
  const migration = await readFile(new URL("../supabase/migrations/20260828103000_insight_participants_public.sql", import.meta.url), "utf8");
  const edge = await readFile(new URL("../supabase/functions/insight-participants/index.ts", import.meta.url), "utf8");

  assert.match(migration, /enable row level security/i);
  assert.match(migration, /revoke all .* from anon, authenticated/i);
  assert.match(edge, /unified_owner_sessions/);
  assert.match(edge, /action === "public"/);
  assert.match(edge, /action === "sync"/);
});


test("BOOST v6.4.0 stays single-file and bounded", async () => {
  const boost = await readFile(new URL("../public/note-boost-v531.user.js", import.meta.url), "utf8");

  assert.match(boost, /@version\s+6\.4\.0/);
  assert.doesNotMatch(boost, /@require\s+/);
  assert.match(boost, /sourceFromCirculation/);
  assert.match(boost, /commentLikerPeople/);
  assert.match(boost, /note_comments/);
  assert.match(boost, /timeoutMs:6000/);
  assert.match(boost, /noteBoostMagazineCacheV640/);
  assert.match(boost, /マガジン先読み/);
  assert.match(boost, /記事スキ＋他人コメントスキ/);
});


test("article maker protects paid material and distinguishes evidence by mode", async () => {
  const ts = (await import("typescript")).default;
  const importFixture = async (name, resolve) => {
    const source = await readFile(new URL("../src/" + name, import.meta.url), "utf8");
    const js = ts.transpileModule(source, { compilerOptions: {
      module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX
    }}).outputText;
    const module = {exports: {}};
    new Function("require", "module", "exports", js)(resolve, module, module.exports);
    return module.exports;
  };
  const reject = name => { throw Error("Unexpected dependency: " + name); };
  const studio = await importFixture("algorithm-lab-studio.ts", reject);
  const { tagPlan, planFor, editBrief } = await importFixture("algorithm-lab-impact.tsx", name => {
    if (name === "./algorithm-lab-studio") return studio;
    if (name === "./algorithm-lab-panorama") return {stamp: value => value};
    if (name === "react/jsx-runtime") return {};
    return reject(name);
  });
  const now = new Date().toISOString();
  const prepared = {keyword: "イラスト", origin: "fixture", exposure: {
    official: {at: now, status: "observed", terms: ["冬景色", "限定素材", "株式投資"]},
    candidates: [{keyword: "創作", ok: true, depth: 8}]
  }};
  const body = "イラストと創作で描く冬景色。\n【ここから有料】\n限定素材を配布します。";
  const tags = tagPlan(prepared, body);
  assert.equal(tags[0].term, "イラスト");
  assert.ok(tags.some(x => x.term === "冬景色" && x.reason.includes("公式急上昇で観測")));
  assert.ok(tags.some(x => x.term === "創作"));
  assert.ok(!tags.some(x => /限定素材|株式投資/.test(x.term)));
  for (const offset of [-90000000, 3600000]) {
    const at = new Date(Date.now() + offset).toISOString();
    const variant = {...prepared, exposure: {...prepared.exposure, official: {...prepared.exposure.official, at}}};
    assert.ok(!tagPlan(variant, body).some(x => x.reason.includes("公式急上昇")));
  }
  const brief = {facts: "イラストと創作の手順", takeaway: "道具の選び方", reader: "", goal: "最後まで読んでもらう"};
  const draft = planFor(prepared, brief, "draft", body, "固定タイトル", false, "paid");
  assert.deepEqual(draft.titles, []);
  assert.match(editBrief(prepared, draft), /添削：本人の主旨/);
  assert.doesNotMatch(editBrief(prepared, draft), /限定素材/);
  assert.match(editBrief(prepared, planFor(prepared, brief, "new", "")), /新規：同テーマ/);
  const published = planFor(prepared, brief, "published", body, "", false, "free");
  assert.match(editBrief(prepared, published), /同じ作者から1記事/);
  assert.match(editBrief(prepared, published), /通常28個以下、最大30個/);
});
