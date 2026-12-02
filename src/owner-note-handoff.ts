import { ACTIVE_ACCOUNT_KEY, EXPLICIT_LOGOUT_KEY_PREFIX, INSIGHT_TOKEN_KEY } from "./insight-account-store";

export type OwnerNoteRequest = { action: "magazine-list" | "magazines" | "like" | "unlike" | "remove" | "follow" | "unfollow"; article?: string; creator?: string; magazine?: string; articleTitle?: string };
type MagazineChoice = { key:string; title:string; thumbnail?:string; added?:boolean; editable?:boolean };
type Completion = { already?: boolean; pending?: boolean; magazineTitle?: string; magazine?: string; magazines?: MagazineChoice[]; added?:boolean };

export type OwnerNoteWire = "message" | "dom";
export function sendOwnerEnvelope(type:string, payload:object, wire:OwnerNoteWire) {
  const value={type,...payload};
  if (wire==="dom") document.dispatchEvent(new window.CustomEvent(type,{detail:JSON.stringify(value)}));
  else window.postMessage(value,window.location.origin);
}
export function listenOwnerReply(type:string, wire:OwnerNoteWire, receive:(data:Record<string,any>)=>void) {
  if (wire==="dom") {
    const listener=(event:Event) => {
      const value=(event as CustomEvent).detail;
      if (event.target!==document || typeof value!=="string" || value.length>1000000) return;
      let data;
      try { data=JSON.parse(value); } catch { return; }
      if (data?.type===type) receive(data);
    };
    document.addEventListener(type,listener);
    return () => document.removeEventListener(type,listener);
  }
  const listener=(event:MessageEvent) => {
    if (event.origin===window.location.origin && event.source===window && event.data?.type===type) receive(event.data);
  };
  window.addEventListener("message",listener);
  return () => window.removeEventListener("message",listener);
}

// The marker is published by the running notification userscript in this
// document. Manager storage is isolated per installed package, so a handoff
// must return to the same package that handled its original request.
export function ownerNoteTransport() {
  return document.documentElement.getAttribute("data-insight-owner-bridge") === "notification" ? "notification" : "standalone";
}

// Call directly in the fallback button's click handler. Mobile browsers require
// the tab to open while the original user gesture is still active.
export function openOwnerNoteHandoff(request: OwnerNoteRequest, token: string, signal: AbortSignal, transport = ownerNoteTransport(), wire:OwnerNoteWire="message"): Promise<Completion> {
  const origin = window.location.origin;
  const current = () => {
    const account = localStorage.getItem(ACTIVE_ACCOUNT_KEY);
    return !!token && localStorage.getItem(INSIGHT_TOKEN_KEY) === token && (!account || account.toLowerCase() === "ss_yr")
      && localStorage.getItem(EXPLICIT_LOGOUT_KEY_PREFIX + "ss_yr") !== "1";
  };
  if (origin !== "https://mumei-s.github.io" || signal.aborted || !current())
    return Promise.reject(new Error("ss_yr でINSIGHTを開き直してください。"));
  const bundled = transport === "notification";
  const prefix = bundled ? "insight-owner-bundled-handoff" : "insight-owner-handoff";
  const id = window.crypto.randomUUID();
  const tab = window.open("about:blank", "_blank");
  if (!tab) return Promise.reject(new Error("noteのタブが開きませんでした。この画面のポップアップを許可して、もう一度押してください。"));
  try {
    tab.opener = null;
    tab.location.replace("https://note.com/?insight_owner_handoff=" + id + (bundled ? "&source=notification" : ""));
  } catch {
    tab.close();
    return Promise.reject(new Error("noteを開けませんでした。INSIGHTを普段のブラウザで開いてください。"));
  }
  return new Promise((resolve, reject) => {
    let acknowledged = false;
    let timer = window.setTimeout(() => finish(new Error("ブラウザ連携の応答がありません。本人通知ツールを更新してINSIGHTを開き直してください。")), 7000);
    function finish(error?: Error, result?: Completion) {
      window.clearTimeout(timer);
      signal.removeEventListener("abort", cancel);
      stopListening();
      if (!acknowledged && error) { try { tab?.close(); } catch { /* A separated tab may be closed already. */ } }
      if (error) reject(error); else resolve(result || {});
    }
    function cancel() {
      sendOwnerEnvelope(prefix + "-cancel", {id}, wire);
      finish(new Error("noteとの接続を閉じました。"));
    }
    function receive(data:Record<string,any>) {
      if (data.id !== id) return;
      if (!current() || signal.aborted) { cancel(); return; }
      if (data.phase === "ready") {
        if (acknowledged) return;
        acknowledged = true;
        window.clearTimeout(timer);
        timer = window.setTimeout(() => cancel(), 4 * 60_000);
      } else if (data.ok === true) {
        if (request.action === "magazine-list") {
          if (data.result?.article !== request.article || !Array.isArray(data.result?.magazines)) {
            finish(new Error("対象記事のマガジン一覧を確認できませんでした。"));
          } else {
            finish(undefined, {magazines:data.result.magazines, ...(typeof data.result.added === "boolean" ? {added:data.result.added} : {})});
          }
          return;
        }
        finish(undefined, { already: data.result?.already === true, pending: data.result?.pending === true || typeof data.result?.already !== "boolean",
          ...(typeof data.result?.magazine === "string" && /^m[0-9a-f]{12}$/.test(data.result.magazine) ? {magazine:data.result.magazine} : {}),
          magazineTitle: typeof data.result?.magazineTitle === "string" ? data.result.magazineTitle : undefined });
      } else if (data.ok === false) finish(new Error(data.error || "noteでの操作を確認できませんでした。"));
    }
    const stopListening=listenOwnerReply(prefix + "-result", wire, receive);
    signal.addEventListener("abort", cancel, { once: true });
    sendOwnerEnvelope(prefix + "-start", {id,request}, wire);
  });
}
