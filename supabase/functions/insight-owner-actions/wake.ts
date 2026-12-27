// Broadcast carries only an empty hint. A listener must still authenticate to claim a job or read its receipt.
type WakeEvent = 'queued' | 'settled';
type WakeConfig = { topic: string; apiKey: string };

function publicKey(value: string) {
  if (/^sb_publishable_[A-Za-z0-9_-]+$/.test(value)) return value;
  try {
    const token = value.split('.');
    const claims = JSON.parse(atob(token[1].replace(/-/g, '+').replace(/_/g, '/')));
    return token.length === 3 && claims.role === 'anon' ? value : '';
  } catch { return ''; }
}

export function ownerWake(projectUrl: string, candidateKey: string, key: Promise<CryptoKey>) {
  const apiKey = publicKey(candidateKey);
  let date = '', current: Promise<WakeConfig> | undefined;
  function config(now = new Date()) {
    if (!apiKey) return Promise.resolve(null);
    const day = now.toISOString().slice(0, 10);
    if (!current || date !== day) {
      date = day;
      const message = new TextEncoder().encode('insight-owner-wake-v1/' + day);
      current = key.then(k => crypto.subtle.sign('HMAC', k, message)).then(sig => ({
        topic: 'insight-owner-' + Array.from(new Uint8Array(sig), b => b.toString(16).padStart(2, '0')).join(''),
        apiKey,
      }));
    }
    return current;
  }
  async function broadcast(event: WakeEvent, wake: WakeConfig | null) {
    if (!wake) return;
    try {
      const response = await fetch(projectUrl + '/realtime/v1/api/broadcast', {
        method: 'POST', headers: { apikey: apiKey, 'Content-Type': 'application/json' },
        body: JSON.stringify({ messages: [{ topic: wake.topic, event, payload: {} }] }),
        signal: AbortSignal.timeout(3000), redirect: 'error',
      });
      if (!response.ok) console.warn('Owner action wake unavailable', response.status);
      await response.body?.cancel();
    } catch { console.warn('Owner action wake unavailable'); }
  }
  return { config, broadcast };
}


// Coalesce writes accepted by one Edge isolate in the original 8s window.
// The database still fences separate isolates using the existing 2min cooldown.
export function ownerPushWindow(send:(ids:string[])=>Promise<void>,
  wait:()=>Promise<void>=()=>new Promise(resolve=>setTimeout(resolve,8000))) {
  let window: {ids:Set<string>; task:Promise<void>} | undefined;
  return function schedule(id:string) {
    if (window && window.ids.size<40) {
      window.ids.add(id); return window.task;
    }
    const group={ids:new Set([id]),task:Promise.resolve()};
    window=group;
    group.task=wait().then(async()=>{
      if(window===group)window=undefined;
      await send([...group.ids]);
    }).catch(()=>console.warn('Device push unavailable'));
    return group.task;
  };
}
