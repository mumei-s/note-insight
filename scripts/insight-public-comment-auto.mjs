import {comments} from '../supabase/functions/insight-comment-refresh/public-note.ts';
const endpoint="https://xxhaerjvrgmnadxjqetz.supabase.co/functions/v1/insight-comment-refresh";
const audience="insight-public-comments-owner-v1";
async function request(body){
 const url=new URL(process.env.ACTIONS_ID_TOKEN_REQUEST_URL);
 url.searchParams.set("audience",audience);
 const auth=await fetch(url,{headers:{Authorization:`Bearer ${process.env.ACTIONS_ID_TOKEN_REQUEST_TOKEN}`},signal:AbortSignal.timeout(10000)});
 if(!auth.ok)throw Error("GitHub workflow identity unavailable");
 const {value}=await auth.json();
 if(!value)throw Error("GitHub workflow identity missing");
 const r=await fetch(endpoint,{method:"POST",redirect:"error",headers:{"content-type":"application/json","X-Insight-Workflow":value},body:JSON.stringify(body),signal:AbortSignal.timeout(90000)});
 if(!r.ok)throw Error(`INSIGHT request failed (HTTP ${r.status})`);
 const data=await r.json();
 if(data?.ok!==true)throw Error("INSIGHT rejected the comment sync");
 return data;
}
export async function autoRun(requester=request, fetchComments=comments, now=Date.now){
 const plan=await requester({action:"auto-plan"});
 if(plan.paused)return {paused:true};
 const targets=plan.targets;
 if(!Array.isArray(targets)||targets.length>40||targets.some(x=>!/^n[0-9a-f]{1,63}$/i.test(x.key)||typeof x.notify!=="boolean"))throw Error("INSIGHT comment job invalid");
 if(!targets.length)return {empty:true};
 const deadline=now()+90000,packets=[];
 for(const target of targets){
  if(now()>deadline-1000)break;
  try{
   const rows=await fetchComments(target.key,deadline);
   const packet={...target,comments:rows};
   if(new TextEncoder().encode(JSON.stringify([...packets,packet])).length>1600000)break;
   packets.push(packet);
  }catch(e){
   if(/^NOTE_PUBLIC_429$/.test(e?.code||""))break;
  }
 }
 return await requester({action:"auto-save",targets:targets.map(x=>x.key),packets});
}
if (process.argv[1] && import.meta.url === new URL(process.argv[1],"file:").href) {
 const result=await autoRun();
 console.log(result.paused?"Paused":result.skipped?"Deferred to active INSIGHT refresh":result.empty?"No eligible articles":`Archived ${result.articles} article scans${result.partial?" (partial)":""}`);
 if(result.partial)process.exitCode=1;
}
