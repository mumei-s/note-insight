import { loadOwnerWake } from "./owner-note-wake";
// Keep an already installed 3.6.73 collector useful when the INSIGHT website
// updates ahead of the owner's extension. Its note session stays in that browser.
type Fields = Record<string, unknown>;
type BridgeCall = (action: string, args: Fields, signal: AbortSignal) => Promise<Fields>;
type Device = { stop(): void };
type Engine = { start(options: {
  token(): Promise<string>;
  rpc(token: string, body: Fields): Promise<Fields>;
  ready(): Promise<void>;
  act(request: Fields, check: () => Promise<void>, authorize?: () => Promise<void>): Promise<Fields>;
  prefetch: boolean;
  catalog: boolean;
  onUnauthorized(): Promise<void>;
}): Device };
type Host = Window & { InsightOwnerDevice?: Engine };
const endpoint = "https://xxhaerjvrgmnadxjqetz.supabase.co/functions/v1/insight-owner-actions";
const writes = new Set(["like","unlike","follow","unfollow","add","remove"]);
let loading: Promise<Engine> | undefined;

function loadEngine(): Promise<Engine> {
  const host = window as Host;
  if (host.InsightOwnerDevice) return Promise.resolve(host.InsightOwnerDevice);
  if (!loading) {
    loading = new Promise<Engine>((resolve, reject) => {
      const script = document.createElement("script");
      script.src = new URL("./insight-owner-device-v1.js?v=104", document.baseURI).href;
      script.onload = () => host.InsightOwnerDevice ? resolve(host.InsightOwnerDevice) : reject(new Error("端末連携を読み込めませんでした。"));
      script.onerror = () => { script.remove(); reject(new Error("端末連携を読み込めませんでした。")); };
      document.head.append(script);
    }).catch(error => { loading = undefined; throw error; });
  }
  return loading;
}

export function startLegacyOwnerDevice(token: string, current: (token: string) => boolean, bridge: BridgeCall) {
  if (!token || !current(token) || location.origin !== "https://mumei-s.github.io") return;
  const controller = new AbortController();
  const root = document.documentElement;
  let worker: Device | undefined, starting = false, capability = "";
  let seenLocalNote=false, askedForEvidence=false;
  function eligible() {
    return !controller.signal.aborted && current(token) &&
      root.getAttribute("data-insight-owner-device") !== "1" &&
      root.getAttribute("data-insight-owner-bridge") === "notification" &&
      root.getAttribute("data-mumei-notification-live-version") === "3.6.73";
  }
  function check() {
    if (!eligible()) throw new Error("端末のログインが切り替わりました。");
  }
  async function send(header: string, credential: string, body: Fields): Promise<Fields> {
    check();
    const response = await fetch(endpoint, {method:"POST", credentials:"omit", redirect:"error", cache:"no-store",
      signal:controller.signal, headers:{"Content-Type":"application/json",[header]:credential},body:JSON.stringify(body)});
    if (!response.ok) throw Object.assign(new Error("端末連携の応答を確認できませんでした。"),{status:response.status});
    const data = await response.json();
    check();
    if (data?.ok !== true) throw new Error("端末連携を確認できませんでした。");
    return data;
  }
  function localHistory(event: MessageEvent) {
    const value=event.data;
    if (event.origin !== location.origin || (event.source !== null && event.source !== window) || value?.source !== "mumei-notification-status-bridge-v1" ||
        value.type !== "state" || value.noteId !== "ss_yr" || !eligible()) return;
    if (Number(value.status?.lastSaveAt)>0 || Number(value.status?.savedTotal)>0 || Number(value.status?.lastCheckAt)>0) {
      seenLocalNote=true;
      void refresh();
    }
  }
  async function refresh() {
    if (!eligible()) { worker?.stop(); worker=undefined; capability=""; return; }
    if (!seenLocalNote) {
      if (!askedForEvidence) {
        askedForEvidence=true;
        // Existing wrapper can attest to its own note-side history using only
        // local extension storage, even if the browser cannot reach note.
        window.postMessage({source:"mumei-notification-status-ui-v1",type:"read",noteId:"ss_yr"},location.origin);
      }
      return;
    }
    if (worker || starting) return;
    starting=true;
    try {
      void loadOwnerWake().catch(() => {});
      const engine = await loadEngine();
      check();
      worker=engine.start({
        async token() {
          check();
          if (!capability) {
            const response=await send("X-Insight-Token",token,{op:"pair"});
            if (typeof response.workerToken !== "string" || !response.workerToken) throw new Error("端末を連携できませんでした。");
            capability=response.workerToken;
          }
          return capability;
        },
        rpc: (key,body) => send("X-Owner-Worker",key,body),
        async ready() {
          check();
          try {
            const result=await bridge("ping",{},controller.signal);
            if (result.owner !== true) throw new Error("連携端末のnoteログインを確認できませんでした。");
          } catch (error) {
            if ((error as {code?:string})?.code !== "NOTE_FIRST_PARTY_REQUIRED") throw error;
            // Some Edge installations attach note cookies only in the owner's
            // existing note tab. The old status route can ask that tab silently.
            const result=await bridge("status",{creator:"ss_yr"},controller.signal);
            if (!Array.isArray(result.states)) throw error;
          }
          check();
        },
        async act(request,checkJob,authorize) {
          check();
          const {action,...args}=request;
          if (typeof action !== "string") throw new Error("操作の種類を確認できませんでした。");
          await checkJob();
          if (writes.has(action)) await authorize?.();
          check();
          if (action === "catalog") {
            const feed=await bridge("articles",{creator:"ss_yr",page:1},controller.signal);
            const first=Array.isArray(feed.articles) && feed.articles[0]?.key;
            if (!first) throw new Error("追加先マガジンを取得できませんでした。");
            const selection=await bridge("magazines",{article:first},controller.signal);
            check();
            if (!Array.isArray(selection.magazines)) throw new Error("マガジン一覧を確認できませんでした。");
            return {magazines:selection.magazines.filter(row => row.editable !== false).map(({key,title,thumbnail}) => ({key,title,thumbnail}))};
          }
          const result=await bridge(action,args,controller.signal);
          check();
          return result;
        },
        prefetch:true, catalog:false,
        async onUnauthorized() { capability=""; },
      });
    } catch { /* The next focus or installed-version event retries the collector. */ }
    finally { starting=false; }
  }
  const observer=new MutationObserver(() => { void refresh(); });
  observer.observe(root,{attributes:true,attributeFilter:["data-insight-owner-device","data-insight-owner-bridge","data-mumei-notification-live-version"]});
  window.addEventListener("message",localHistory);
  window.addEventListener("focus",refresh);
  void refresh();
  return () => {
    controller.abort(); observer.disconnect(); window.removeEventListener("focus",refresh); window.removeEventListener("message",localHistory);
    worker?.stop(); capability="";
  };
}
