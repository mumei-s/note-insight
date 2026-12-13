// Only the main-branch owner workflow can submit batches. No Supabase key is sent to GitHub.
const issuer = "https://token.actions.githubusercontent.com";
export const audience = "insight-public-comments-owner-v1";
const workflow = "mumei-s/note-insight/.github/workflows/insight-public-comment-auto.yml@refs/heads/main";
const decoder = new TextDecoder();
function decode(s:string) {
 if (!/^[A-Za-z0-9_-]+$/.test(s)) throw new Error("COMMENT_WORKFLOW_UNAUTHORIZED");
 return Uint8Array.from(atob(s.replaceAll("-","+").replaceAll("_","/")), c=>c.charCodeAt(0));
}
export async function authorizeCommentWorkflow(raw:string, now=Date.now(), get=fetch) {
 try {
  const pieces=raw.split(".");
  if(raw.length>16000||pieces.length!==3) throw Error();
  const [head,body,sig]=pieces;
  const header=JSON.parse(decoder.decode(decode(head)));
  const claims=JSON.parse(decoder.decode(decode(body)));
  const second=now/1000;
  if(header.alg!=="RS256"||typeof header.kid!=="string"||claims.iss!==issuer||claims.aud!==audience
   || claims.sub!=="repo:mumei-s/note-insight:ref:refs/heads/main"||claims.repository!=="mumei-s/note-insight"
   ||claims.ref!=="refs/heads/main"||claims.workflow_ref!==workflow||!["schedule","workflow_dispatch"].includes(claims.event_name)
   ||!Number.isFinite(claims.exp)||!Number.isFinite(claims.nbf)||claims.exp<=second||claims.nbf>second+15||claims.exp>second+600) throw Error();
  const response=await get(issuer+"/.well-known/jwks",{redirect:"error",signal:AbortSignal.timeout(5000)});
  if(!response.ok) throw Error();
  const {keys}=await response.json();
  const key=keys.find((v:JsonWebKey&{kid?:string})=>v.kid===header.kid&&v.kty==="RSA"&&(!v.alg||v.alg==="RS256"));
  if(!key)throw Error();
  const publicKey=await crypto.subtle.importKey("jwk",key,{name:"RSASSA-PKCS1-v1_5",hash:"SHA-256"},false,["verify"]);
  if(!await crypto.subtle.verify("RSASSA-PKCS1-v1_5",publicKey,decode(sig),new TextEncoder().encode(head+"."+body))) throw Error();
 }catch{throw new Error("COMMENT_WORKFLOW_UNAUTHORIZED")}
}
