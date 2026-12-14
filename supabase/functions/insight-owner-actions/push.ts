// Empty Web Push messages wake the paired browser. Job details are fetched only
// through the existing authenticated, leased queue.
const encoder = new TextEncoder();
export function pushEndpoint(value:unknown):string {
  if (typeof value!=='string' || value.length>2048) return '';
  try {
    const url=new URL(value), host=url.hostname;
    if (url.protocol!=='https:' || url.username || url.password || url.port || url.hash || url.pathname.length<2) return '';
    if (!(host==='fcm.googleapis.com' || host==='web.push.apple.com' || host.endsWith('.push.apple.com') ||
        host.endsWith('.notify.windows.com') || host.endsWith('.push.services.mozilla.com'))) return '';
    return url.href;
  } catch { return ''; }
}
function b64(bytes:Uint8Array) {
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
}
const json64=(obj:object)=>b64(encoder.encode(JSON.stringify(obj)));
export async function newPushSigner() {
  const keys=await crypto.subtle.generateKey({name:'ECDSA',namedCurve:'P-256'},true,['sign','verify']);
  return {singleton:true,private_jwk:await crypto.subtle.exportKey('jwk',keys.privateKey),
    public_key:b64(new Uint8Array(await crypto.subtle.exportKey('raw',keys.publicKey)))};
}
export async function sendPush(endpoint:string, signer:{private_jwk:JsonWebKey;public_key:string}) {
  const valid=pushEndpoint(endpoint);
  if (!valid) return 410;
  const key=await crypto.subtle.importKey('jwk',signer.private_jwk,{name:'ECDSA',namedCurve:'P-256'},false,['sign']);
  const unsigned=json64({typ:'JWT',alg:'ES256'})+'.'+json64({aud:new URL(valid).origin,
    exp:Math.floor(Date.now()/1000)+3600,sub:'https://mumei-s.github.io/note-insight/'});
  const signature=await crypto.subtle.sign({name:'ECDSA',hash:'SHA-256'},key,encoder.encode(unsigned));
  const res=await fetch(valid,{method:'POST',redirect:'error',signal:AbortSignal.timeout(5000),headers:{
    Authorization:'vapid t='+unsigned+'.'+b64(new Uint8Array(signature))+', k='+signer.public_key,
    TTL:'120',Urgency:'high',Topic:'insight-owner-write',
  }});
  await res.body?.cancel();
  return res.status;
}
