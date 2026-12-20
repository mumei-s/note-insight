// A previous page's snapshot is an offline fallback, not a verified current view.
const sessionStartedAt = Date.now();

// A successful view from this page may stay visible while its latest check runs.
// Its display lifetime is independent of the short network recheck interval.
export function canRetainInsightView(cachedAt: unknown) {
  const savedAt = Number(cachedAt), now = Date.now();
  return Number.isFinite(savedAt) && savedAt >= sessionStartedAt && savedAt <= now;
}

export function isFreshInsightView(cachedAt: unknown, maxAge = 60_000) {
  return canRetainInsightView(cachedAt) && Date.now() - Number(cachedAt) <= maxAge;
}

type RequestRecord = { source: string; action: string; durationMs: number; status: number; outcome: string };
const requests: RequestRecord[] = [];
export function insightRequestDiagnostics() { return requests.map(record => ({ ...record })); }

// Store only seven JST days of counters on this browser. Never persist an
// endpoint, token, article ID, account, query or response for diagnostics.
const trafficKey = "insight-traffic-v1";
type Usage = { calls:number; sent:number; received:number };
type Day = { rows:Record<string,Usage>; delta:number; known:number; length:number };
type Log = Record<number, Day>;
const today = () => Math.floor((Date.now()+9*3600000)/86400000);
const emptyDay = ():Day => ({rows:{},delta:0,known:0,length:0});
const emptyUsage = ():Usage => ({calls:0,sent:0,received:0});
let memory:Log = {}, volatile = false;
function category(source:string, action:string) {
  const name = source + "/" + action;
  if (/notification/.test(name)) return "本人通知";
  if (/insight-dm-/.test(source)) return "DM";
  if (/comment/.test(name)) return "コメント";
  if (/magazine/.test(name)) return "マガジン";
  if (/social|follow/.test(name)) return "フォロー";
  if (/favorite/.test(name)) return "お気に入り";
  if (/like|supporter/.test(name)) return "スキ";
  if (/dashboard|analysis/.test(name)) return "分析";
  if (/article/.test(name)) return "記事";
  return "その他";
}
export function insightPayloadBytes(text:string) {
  // Count the UTF-8 body without allocating another response-sized buffer.
  let bytes=0;
  for(let i=0;i<text.length;i++) {
    const c=text.codePointAt(i)!;
    bytes+=c<128?1:c<2048?2:c<=65535?3:4;
    if(c>65535)i++;
  }
  return bytes;
}
function readTraffic() {
  const day=today(), log:Log={};
  let source=memory;
  if(!volatile)try { source=JSON.parse(localStorage.getItem(trafficKey)||"{}"); } catch { volatile=true; }
  for(let i=day-6;i<=day;i++) if(source?.[i]?.rows)log[i]=source[i];
  return log;
}
function updateTraffic(fn:(d:Day)=>void) {
  try {
    const log=readTraffic(), day=today();
    fn(log[day]??=emptyDay());
    memory=log;
    if(!volatile)try { localStorage.setItem(trafficKey,JSON.stringify(log)); } catch { volatile=true; }
  } catch { /* A diagnostic failure must never fail a read or a write. */ }
}
export function recordInsightDelta(bytes:number) {
  if(Number.isSafeInteger(bytes)&&bytes!==0)updateTraffic(day=>{day.delta+=bytes});
}
export function insightTraffic(days:1|7) {
  const total=emptyUsage(), result=emptyDay(), day=today(), log=readTraffic();
  for(let i=day-days+1;i<=day;i++) {
    const d=log[i]; if(!d)continue;
    if(Number.isSafeInteger(d.delta))result.delta+=d.delta;
    if(Number.isSafeInteger(d.known)&&Number.isSafeInteger(d.length)){result.known+=d.known;result.length+=d.length}
    for(const [name,row] of Object.entries(d.rows)) {
      if(!/^(本人通知|DM|コメント|マガジン|フォロー|お気に入り|スキ|分析|記事|その他)$/.test(name)||
        ![row?.calls,row?.sent,row?.received].every(x=>Number.isSafeInteger(x)&&x>=0))continue;
      for(const u of [total,result.rows[name]??=emptyUsage()]) {
        u.calls+=row.calls; u.sent+=row.sent; u.received+=row.received;
      }
    }
  }
  return {...result,total,volatile};
}

export async function fetchInsightResource(endpoint: string, init: RequestInit = {}, timeoutMs = 30_000): Promise<Response> {
  const controller = new AbortController();
  const external = init.signal;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let rejectAbort: (reason: Error) => void = () => {};
  const abortError = () => Object.assign(new Error("通信を中断しました"), { name: "AbortError" });
  const abort = () => { controller.abort(); rejectAbort(abortError()); };
  const startedAt = Date.now();
  let status = 0, outcome = "error", received = -1, length = -1;
  try {
    if (external?.aborted) throw abortError();
    const stopped = new Promise<never>((_, reject) => {
      rejectAbort = reject;
      timer = setTimeout(() => {
        controller.abort();
        reject(Object.assign(new Error("通信が時間切れになりました"), { name: "TimeoutError" }));
      }, timeoutMs);
    });
    external?.addEventListener("abort", abort, { once: true });
    const response = await Promise.race([(async () => {
      const response = await fetch(endpoint, { ...init, signal: controller.signal });
      // Include the response body in the deadline; headers alone are not completion.
      const text = typeof response.text === "function" ? await response.text() : null;
      const payload = text === null ? await response.json() : undefined;
      if(typeof text==="string") {
        try {
          received=insightPayloadBytes(text);
          const size=response.headers?.get?.("content-length");
          if(size&&/^\d+$/.test(size)&&Number.isSafeInteger(Number(size)))length=Number(size);
        } catch { /* No headers are required for the original request. */ }
      }
      return new Proxy(response, { get(target, property) {
        if (property === "json") return async () => text === null ? payload : JSON.parse(text);
        if (property === "text") return async () => text === null ? JSON.stringify(payload) : text;
        const value = Reflect.get(target, property, target);
        return typeof value === "function" ? value.bind(target) : value;
      } });
    })(), stopped]);
    status = response.status;
    outcome = response.ok ? "ok" : "http-error";
    return response;
  } catch (error) {
    outcome = error instanceof Error ? error.name : "error";
    throw error;
  } finally {
    if (timer !== undefined) clearTimeout(timer);
    external?.removeEventListener("abort", abort);
    let source = endpoint, action = "";
    try { source = new URL(endpoint).pathname.split("/").filter(Boolean).at(-1) || "request"; } catch {}
    try { action = String(JSON.parse(String(init.body || "{}"))?.action || ""); } catch {}
    if(received>=0&&status>0&&(init.body==null||typeof init.body==="string"))updateTraffic(d=>{
      const u=d.rows[category(source,action)]??=emptyUsage();
      u.calls++; u.sent+=typeof init.body==="string"?insightPayloadBytes(init.body):0; u.received+=received;
      if(length>=0){d.known++;d.length+=length}
    });
    requests.push({ source, action, durationMs: Date.now() - startedAt, status, outcome });
    if (requests.length > 40) requests.splice(0, requests.length - 40);
  }
}
