import { useEffect, useRef, useState, type CSSProperties } from "react";

const ENDPOINT = "https://xxhaerjvrgmnadxjqetz.supabase.co/functions/v1/creator-icons";
const CACHE_KEY = "mumei-public-creator-icons-v2";
const TTL = 7 * 86400000;
type Person = Record<string, any>;
type Icon = { image: string; at: number };
const icons = new Map<string, Icon>();
const waiting = new Map<string, Set<(image: string) => void>>();
const pending = new Set<string>();
let timer: ReturnType<typeof setTimeout> | undefined;
let restored = false;

export function creatorNoteId(person: Person | string | null | undefined): string {
  const p = typeof person === "string" ? { profileUrl: person } : person || {};
  for (const value of [p.actor_url, p.actorUrl, p.profileUrl, p.profile_url, p.peer_profile_url, p.sender_url, p.url, p.noteId, p.note_id, p.urlname, p.peer_note_id, p.sender_note_id]) {
    if (typeof value !== "string" || !value.trim()) continue;
    const raw = value.trim();
    if (/^https?:/i.test(raw)) {
      try {
        const u = new URL(raw), id = u.pathname.split("/").filter(Boolean)[0] || "";
        if (u.hostname === "note.com" && /^[a-z0-9_-]+$/i.test(id) && !["api", "search", "settings", "notifications", "assets"].includes(id)) return id.toLowerCase();
      } catch { /* try the next identity field */ }
    } else if (/^@?[a-z0-9_-]+$/i.test(raw)) return raw.replace(/^@/, "").toLowerCase();
  }
  return "";
}

export function creatorImage(person: Person | null | undefined): string {
  const p = person || {};
  for (const value of [p.actor_image_url, p.actorImageUrl, p.profileImageUrl, p.user_profile_image_url, p.profile_image_url, p.profile_image_path, p.imageUrl, p.image_url, p.image, p.peer_image_url, p.sender_image_url]) {
    if (typeof value !== "string" || !value.trim()) continue;
    try {
      const u = new URL(value);
      if (!/^https?:$/.test(u.protocol) || /\/assets\/(?:notices|icons)|(?:icon_comment|icon_magazine|magazine_cover|default_ogp)/i.test(u.pathname)) continue;
      return u.href;
    } catch { /* malformed or non-image field */ }
  }
  return "";
}

function restore() {
  if (restored) return;
  restored = true;
  try {
    const data = JSON.parse(localStorage.getItem(CACHE_KEY) || "{}");
    for (const [id, item] of Object.entries(data) as [string, Icon][]) if (Date.now() - item.at < TTL && creatorImage(item)) icons.set(id, item);
  } catch { /* an unavailable cache must never block an avatar */ }
}
function remember(id: string, image: string) {
  icons.set(id, { image, at: Date.now() });
  for (const listener of waiting.get(id) || []) listener(image);
  waiting.delete(id);
}
async function flush() {
  timer = undefined;
  const ids = [...pending].slice(0, 50);
  ids.forEach(id => pending.delete(id));
  if (!ids.length) return;
  const controller = new AbortController(), timeout = setTimeout(() => controller.abort(), 8000);
  try {
    const response = await fetch(ENDPOINT, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ noteIds: ids }), signal: controller.signal });
    if (!response.ok) throw new Error("ICON_LOOKUP_FAILED");
    const payload = await response.json(), found = new Map<string, string>();
    for (const item of payload.items || []) {
      const id = creatorNoteId({ noteId: item.noteId || item.note_id }), image = creatorImage(item);
      if (id && image) found.set(id, image);
    }
    ids.forEach(id => remember(id, found.get(id) || ""));
    try { localStorage.setItem(CACHE_KEY, JSON.stringify(Object.fromEntries([...icons].filter(([, v]) => v.image).slice(-500)))); } catch { /* storage can be full */ }
  } catch { ids.forEach(id => remember(id, "")); }
  finally {
    clearTimeout(timeout);
    if (pending.size && !timer) timer = setTimeout(() => void flush(), 25);
  }
}
function subscribe(id: string, listener: (image: string) => void, maxAge = TTL) {
  restore();
  const cached = icons.get(id);
  if (cached && cached.at <= Date.now() && Date.now() - cached.at < (cached.image ? maxAge : 60000)) { listener(cached.image); return () => {}; }
  if (!waiting.has(id)) { waiting.set(id, new Set()); pending.add(id); }
  waiting.get(id)!.add(listener);
  if (!timer && pending.size) timer = setTimeout(() => void flush(), 25);
  return () => {
    const listeners = waiting.get(id);
    if (!listeners?.delete(listener)) return;
    // Cancel only an unsent request with no remaining subscribers.
    if (!listeners.size && pending.delete(id)) waiting.delete(id);
  };
}

// Share pending requests and cache entries with notification list enrichment.
export async function resolveCreatorIcons(requested: string[], maxAge = TTL): Promise<Map<string, string>> {
  const ids = [...new Set(requested.map(id => creatorNoteId(id)).filter(Boolean))];
  const entries = ids.map(id => new Promise<[string, string]>(resolve => {
    subscribe(id, image => resolve([id, image]), maxAge);
  }));
  // The list already has a batch; start it without waiting for another render.
  if (pending.size && timer) { clearTimeout(timer); void flush(); }
  return new Map(await Promise.all(entries));
}

// One observer for all mounted lists. Keep a short lead while scrolling and
// let the browser's native lazy loading take over when observation is unavailable.
const nearList = new Map<Element, (width: number) => void>();
let listObserver: IntersectionObserver | undefined;
function watchAvatar(node: Element, show: (width: number) => void) {
  try {
    listObserver ??= new window.IntersectionObserver(entries => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        const reveal = nearList.get(entry.target);
        nearList.delete(entry.target);
        listObserver?.unobserve?.(entry.target);
        reveal?.(entry.boundingClientRect?.width || 0);
      }
    }, { rootMargin: "240px 0px" });
    nearList.set(node, show);
    listObserver.observe(node);
  } catch {
    nearList.delete(node);
    show(0);
  }
  return () => {
    if (nearList.delete(node)) listObserver?.unobserve?.(node);
  };
}

// Resize only plain public note images. Never rewrite signed, cropped,
// animated or third-party URLs, or enlarge an already small rendition.
function avatarSource(original: string, cssWidth: number) {
  if (!cssWidth || !original.startsWith("https://assets.st-note.com/production/uploads/images/")) return original;
  try {
    const url = new URL(original);
    if (/\.(gif|svg|apng)$/i.test(url.pathname) || url.hash || url.searchParams.getAll("width").length > 1) return original;
    for (const key of url.searchParams.keys()) if (!["width", "fit", "quality", "format"].includes(key)) return original;
    if (url.searchParams.has("fit") && url.searchParams.get("fit") !== "bounds") return original;
    const pixels = cssWidth * (window.devicePixelRatio || 1);
    const width = [80, 120, 160, 240, 320].find(value => value >= pixels);
    if (!width || url.searchParams.has("width") && !(Number(url.searchParams.get("width")) > width)) return original;
    url.searchParams.set("width", String(width));
    return url.href;
  } catch { return original; }
}

/** A real creator image when identity is known; one batched lookup serves every panel. */
export function CreatorAvatar({ person, name, image, noteId, className = "", style, eager = false }: {
  person?: Person; name?: string; image?: string | null; noteId?: string; className?: string; style?: CSSProperties; eager?: boolean;
}) {
  const lowData = typeof document !== "undefined" && document.documentElement.dataset.insightLowData === "1";
  const id = creatorNoteId({ ...person, noteId: noteId || person?.noteId }), supplied = creatorImage({ ...person, imageUrl: image || person?.imageUrl });
  const [lookup, setLookup] = useState({ id: "", image: "" }), [failed, setFailed] = useState<string[]>([]);
  const placeholder = useRef<HTMLSpanElement>(null);
  const [visible, setVisible] = useState({ key: "", width: 0 });
  const key = id || supplied;
  const observe = !eager && !lowData && !!key && typeof window !== "undefined" && typeof window.IntersectionObserver === "function";
  const ready = !observe || visible.key === key;
  useEffect(() => {
    if (ready || !placeholder.current) return;
    return watchAvatar(placeholder.current, width => setVisible({ key, width }));
  }, [key, ready]);
  const resolved = lookup.id === id ? lookup.image : "";
  const original = supplied && !failed.includes(supplied) ? supplied : resolved && !failed.includes(resolved) ? resolved : "";
  const sized = ready && observe ? avatarSource(original, visible.width) : original;
  const src = ready ? failed.includes(sized) ? original : sized : "";
  const label = name || person?.actor_name || person?.nickname || person?.displayName || person?.peer_name || person?.sender_name || id || "noteユーザー";
  useEffect(() => {
    if (lowData || !id || !ready || supplied && !failed.includes(supplied)) return;
    return subscribe(id, next => setLookup({ id, image: next }));
  }, [id, supplied, failed, lowData, ready]);
  const sizing = { objectFit: "cover", flexShrink: 0, ...style } as CSSProperties;
  return !lowData && src ? <img className={className} src={src} alt={`${label}のアイコン`} loading={eager ? "eager" : "lazy"} decoding="async" referrerPolicy="no-referrer" style={sizing} onError={() => setFailed(old => old.includes(src) ? old : [...old, src])} />
    : <span ref={placeholder} className={`${className} fallback`} role="img" aria-label={`${label}のアイコン${lowData ? "（節約モード）" : id ? "を確認中" : ""}`} style={sizing}>{[...String(label)][0] || "人"}</span>;
}
