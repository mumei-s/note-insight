import test from "node:test";
import assert from "node:assert/strict";
import {inferGenre,publicDraft,discoveryTopics,studioPrompt} from "../src/algorithm-lab-studio.ts";
test("hospital article remains the main theme despite a Timee campaign and private content",()=>{
 const title="入院1ヶ月、再手術後の採血『入院生活⑧』";
 const draft="《タイミー×noteコラボ企画》\nタイミーでのスキマバイトの紹介です。\n入院して1ヶ月。再手術後の採血。看護師さんに相談。\n【ここから有料】\nクリスマス、年末年始、薬の話。";
 assert.equal(inferGenre(draft,title).sub,"入院生活");
 assert.doesNotMatch(publicDraft(draft),/クリスマス|薬の話/);
 const topics=discoveryTopics("入院生活",draft,["クリスマス","看護師","無関係"]);
 assert.ok(topics.includes("看護師"));assert.ok(topics.includes("タイミー"));assert.ok(topics.includes("スキマバイト"));assert.ok(!topics.includes("クリスマス"));assert.ok(!topics.includes("無関係"));
});
test("prompt calls for exposure research, forecast distinction and reserve tags",()=>{
 const p=studioPrompt("draft","入院生活",null,"本文",null,[]);
 for(const token of ["公式急上昇","上昇予備軍","予備2枠","一括コピー","取得不能"])assert.ok(p.includes(token));
});