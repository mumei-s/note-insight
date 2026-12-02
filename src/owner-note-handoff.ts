import { ACTIVE_ACCOUNT_KEY, EXPLICIT_LOGOUT_KEY_PREFIX, INSIGHT_TOKEN_KEY } from "./insight-account-store";

type Request = { action: "magazines" | "like" | "follow"; article?: string; creator?: string; magazine?: string; articleTitle?: string };
type Completion = { already?: boolean; pending?: boolean; magazineTitle?: string };

// The marker is published by the running notification userscript in this
// document. Manager storage is isolated per installed package, so a handoff
// must return to the same package that handled its original request.
export function ownerNoteTransport() {
  return document.documentElement.getAttribute("data-insight-owner-bridge") === "notification" ? "notification" : "standalone";
}

// Call directly in the fallback button's click handler. Mobile browsers require
// the tab to open while the original user gesture is still active.
export function openOwnerNoteHandoff(request: Request, token: string, signal: AbortSignal): Promise<Completion> {
  const origin = window.location.origin;
  const current = () => {
    const account = localStorage.getItem(ACTIVE_ACCOUNT_KEY);
    return !!token && localStorage.getItem(INSIGHT_TOKEN_KEY) === token && (!account || account.toLowerCase() === "ss_yr")
      && localStorage.getItem(EXPLICIT_LOGOUT_KEY_PREFIX + "ss_yr") !== "1";
  };
  if (origin !== "https://mumei-s.github.io" || signal.aborted || !current())
    return Promise.reject(new Error("ss_yr でINSIGHTを開き直してください。"));
  const bundled = ownerNoteTransport() === "notification";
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
      window.removeEventListener("message", receive);
      if (!acknowledged && error) { try { tab?.close(); } catch { /* A separated tab may be closed already. */ } }
      if (error) reject(error); else resolve(result || {});
    }
    function cancel() {
      window.postMessage({ type: prefix + "-cancel", id }, origin);
      finish(new Error("noteとの接続を閉じました。"));
    }
    function receive(event: MessageEvent) {
      const data = event.data;
      if (event.origin !== origin || event.source !== window || data?.type !== prefix + "-result" || data.id !== id) return;
      if (!current() || signal.aborted) { cancel(); return; }
      if (data.phase === "ready") {
        if (acknowledged) return;
        acknowledged = true;
        window.clearTimeout(timer);
        timer = window.setTimeout(() => cancel(), 4 * 60_000);
      } else if (data.ok === true) {
        finish(undefined, { already: data.result?.already === true, pending: data.result?.pending === true,
          magazineTitle: typeof data.result?.magazineTitle === "string" ? data.result.magazineTitle : undefined });
      } else if (data.ok === false) finish(new Error(data.error || "noteでの操作を確認できませんでした。"));
    }
    window.addEventListener("message", receive);
    signal.addEventListener("abort", cancel, { once: true });
    window.postMessage({type:prefix + "-start", id, request}, origin);
  });
}
