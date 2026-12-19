// A page is already scoped and authenticated by its caller. Send row fingerprints, not old text.
export async function knownInsightRows(rows: readonly object[] | undefined): Promise<string[] | undefined> {
  if (!rows?.length || rows.length > 500 || !globalThis.crypto?.subtle) return undefined;
  try {
    const encoder = new TextEncoder();
    return await Promise.all(rows.map(async row => {
      const digest = await crypto.subtle.digest("SHA-256", encoder.encode(JSON.stringify(row)));
      return Array.from(new Uint8Array(digest).slice(0, 12), b => b.toString(16).padStart(2, "0")).join("");
    }));
  } catch { return undefined }
}
export function restoreInsightRows<T extends object>(payload: {rows: T[]; rowOrder?: unknown}, previous: T[] | undefined, sent: string[] | undefined): T[] {
  if (payload.rowOrder === undefined) return payload.rows; // older server / no baseline
  if (!previous || !sent || sent.length !== previous.length || !Array.isArray(payload.rows)) throw new Error("INSIGHT_DELTA_BASE_REQUIRED");
  if (payload.rowOrder === null && !payload.rows.length) return previous;
  if (!Array.isArray(payload.rowOrder) || payload.rowOrder.length > 500) throw new Error("INSIGHT_DELTA_INVALID");
  return payload.rowOrder.map(i => {
    if (!Number.isSafeInteger(i)) throw new Error("INSIGHT_DELTA_INVALID");
    const row = i >= 0 ? previous[i] : payload.rows[-i - 1];
    if (!row || typeof row !== "object" || Array.isArray(row)) throw new Error("INSIGHT_DELTA_INVALID");
    return row;
  });
}

// Coalesce the event burst emitted when returning to the same visible browser tab.
export function watchInsightReturn(callback: () => void) {
  let timer = 0;
  const events = ["focus", "pageshow", "online"] as const;
  const wake = () => {
    window.clearTimeout(timer);
    if (document.visibilityState === "visible") timer = window.setTimeout(callback, 180);
  };
  for (const event of events) window.addEventListener(event, wake);
  document.addEventListener("visibilitychange", wake);
  return () => {
    window.clearTimeout(timer);
    for (const event of events) window.removeEventListener(event, wake);
    document.removeEventListener("visibilitychange", wake);
  };
}
