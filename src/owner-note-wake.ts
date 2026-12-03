import { ACTIVE_ACCOUNT_KEY, EXPLICIT_LOGOUT_KEY_PREFIX, INSIGHT_TOKEN_KEY } from "./insight-account-store";

type Listener = { update(config: unknown): void; stop(): void };
type Wake = { listen(event: "settled" | "queued", callback: () => void): Listener };
type Host = Window & { InsightOwnerWake?: Wake };
let loading: Promise<Wake> | undefined;

export function loadOwnerWake(): Promise<Wake> {
  const host = window as Host;
  if (host.InsightOwnerWake) return Promise.resolve(host.InsightOwnerWake);
  if (!loading) {
    loading = new Promise<Wake>((resolve,reject) => {
      const script = document.createElement("script");
      script.src = new URL("/note-insight/insight-owner-wake-v1.js?v=101",location.origin).href;
      const fail = () => { script.remove(); reject(new Error("操作通知を読み込めませんでした。")); };
      script.onerror = fail;
      script.onload = () => host.InsightOwnerWake ? resolve(host.InsightOwnerWake) : fail();
      document.head.append(script);
    }).catch(error => { loading = undefined; throw error; });
  }
  return loading;
}

export function listenForOwnerReceipts(callback: () => void): Listener {
  const token = localStorage.getItem(INSIGHT_TOKEN_KEY);
  let current: unknown, listener: Listener | undefined, stopped = false;
  function active() {
    const owner = localStorage.getItem(ACTIVE_ACCOUNT_KEY);
    return !stopped && !!token && localStorage.getItem(INSIGHT_TOKEN_KEY) === token &&
      (!owner || owner.toLowerCase() === "ss_yr") && localStorage.getItem(EXPLICIT_LOGOUT_KEY_PREFIX + "ss_yr") !== "1" &&
      location.origin === "https://mumei-s.github.io";
  }
  return {
    update(config) {
      current = config;
      const candidate = config as {topic?:unknown; apiKey?:unknown} | null;
      if (!active() || typeof candidate?.topic !== "string" || !/^insight-owner-[0-9a-f]{64}$/.test(candidate.topic) ||
          typeof candidate.apiKey !== "string" || !candidate.apiKey) {
        current = undefined; listener?.update(undefined); return;
      }
      if (listener) { listener.update(config); return; }
      void loadOwnerWake().then(helper => {
        if (!active() || !current) return;
        listener ??= helper.listen("settled",() => { if (active()) callback(); });
        listener.update(current);
      }).catch(() => { /* The authenticated receipt poll remains available. */ });
    },
    stop() { stopped = true; current = undefined; listener?.stop(); }
  };
}
