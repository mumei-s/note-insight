import assert from 'node:assert/strict';
import test from 'node:test';
import {generateKeyPairSync,sign} from 'node:crypto';
import {autoRun} from '../scripts/insight-public-comment-auto.mjs';
import {authorizeCommentWorkflow,audience} from '../supabase/functions/insight-comment-refresh/github-oidc.ts';
const root={key:'na123',notify:true}, second={key:'nb456',notify:false};
test('auto runner moves public rows directly into the existing INSIGHT server path, not GitHub artifacts',async()=>{
 const calls=[];
 const out=await autoRun(async x=>{calls.push(x);return x.action==='auto-plan'?{targets:[root,second]}:{ok:true,articles:2}},async k=>[{key:'comment-'+k}]);
 assert.equal(out.articles,2);
 assert.deepEqual(calls,[{action:'auto-plan'},{action:'auto-save',targets:[root.key,second.key],packets:[{...root,comments:[{key:'comment-'+root.key}]},{...second,comments:[{key:'comment-'+second.key}]}]}]);
});
test('automated rate limit retains prior captured rows and marks omitted articles for partial status',async()=>{
 let written;
 await autoRun(async x=>x.action==='auto-plan'?{targets:[root,second]}:(written=x,{ok:true,partial:true,articles:1}),async k=>{
  if(k===second.key)throw Object.assign(Error(),{code:'NOTE_PUBLIC_429'});
  return [{key:'kept'}];
 });
 assert.deepEqual(written.targets,[root.key,second.key]);assert.equal(written.packets.length,1);
});
test('no runner requests occur when paused or there are no eligible articles',async()=>{
 for(const plan of [{paused:true},{targets:[]}]){
  let calls=0;
  await autoRun(async()=>{calls++;return plan},async()=>assert.fail('note must not be accessed'));
  assert.equal(calls,1);
 }
});
test('OIDC accepts only signed claims from the owner workflow on main',async()=>{
 const now=Date.now(),s=Math.floor(now/1000),{privateKey,publicKey}=generateKeyPairSync('rsa',{modulusLength:2048});
 const base={iss:'https://token.actions.githubusercontent.com',aud:audience,sub:'repo:mumei-s/note-insight:ref:refs/heads/main',repository:'mumei-s/note-insight',ref:'refs/heads/main',workflow_ref:'mumei-s/note-insight/.github/workflows/insight-public-comment-auto.yml@refs/heads/main',event_name:'schedule',exp:s+240,nbf:s-1};
 const get=async url=>{assert.equal(url,base.iss+'/.well-known/jwks');return Response.json({keys:[{...publicKey.export({format:'jwk'}),kid:'fixture'}]})};
 const encode=x=>Buffer.from(JSON.stringify(x)).toString('base64url');
 const token=extra=>{const body=encode({alg:'RS256',kid:'fixture'})+'.'+encode({...base,...extra});return body+'.'+sign('RSA-SHA256',Buffer.from(body),privateKey).toString('base64url')};
 await authorizeCommentWorkflow(token({}),now,get);
 for(const extra of [{repository:'other/name'},{ref:'refs/heads/pr'},{exp:s-1},{aud:'other'},{event_name:'pull_request'},{workflow_ref:'wrong'}])await assert.rejects(authorizeCommentWorkflow(token(extra),now,get),/UNAUTHORIZED/);
 const good=token({});await assert.rejects(authorizeCommentWorkflow(good.slice(0,good.lastIndexOf('.')+1)+'AAAA',now,get),/UNAUTHORIZED/);
});
