import { useLayoutEffect, useMemo, useRef, useSyncExternalStore } from "react";

export type OwnerStatus = boolean | "unknown" | "loading" | "error";
type ArticleStatus = { liked: OwnerStatus; added: OwnerStatus };
type ArticlePatch = { liked?: boolean; added?: boolean };
export type OwnerStatusRequest = { creator?: string; articles?: string[] };
export type OwnerStatusReply = { following?: boolean; states?: ({ key: string } & ArticlePatch)[] };
type ReadStatus = (args: OwnerStatusRequest, token: string, signal: AbortSignal) => Promise<OwnerStatusReply>;
type Snapshot = { following: OwnerStatus; articles: Record<string, ArticleStatus> };
const empty: ArticleStatus = { liked: "unknown", added: "unknown" };
const fields = ["liked", "added"] as const;
const maxBatch = 4;

// One reader belongs to one verified owner session and one open gallery. A
// confirmed write always wins over a read that was already in progress.
function galleryReader(token: string, creator: string, read: ReadStatus) {
  let snapshot: Snapshot = { following: "unknown", articles: {} };
  let active = false, scheduled = false, askedCreator = false, revision = 0, followRevision = 0;
  let current: AbortController | null = null;
  let visible = new Set<string>();
  const attempted = new Set<string>();
  const versions = new Map<string, number>();
  const listeners = new Set<() => void>();

  function publish(next: Snapshot) {
    snapshot = next;
    for (const listener of listeners) listener();
  }
  function schedule() {
    if (!active || scheduled || current) return;
    scheduled = true;
    void Promise.resolve().then(flush);
  }
  async function flush() {
    scheduled = false;
    if (!active || current) return;
    const keys = Array.from(visible).filter(key => !attempted.has(key)).slice(0, maxBatch);
    const askCreator = Boolean(creator && !askedCreator);
    if (!askCreator && !keys.length) return;
    const start = revision;
    const controller = new AbortController();
    current = controller;
    if (askCreator) askedCreator = true;
    const articles = { ...snapshot.articles };
    for (const key of keys) {
      attempted.add(key);
      const value = { ...(articles[key] || empty) };
      for (const field of fields) if (typeof value[field] !== "boolean") value[field] = "loading";
      articles[key] = value;
    }
    publish({ articles, following: askCreator && typeof snapshot.following !== "boolean" ? "loading" : snapshot.following });
    let reply: OwnerStatusReply = {};
    let missing: OwnerStatus = "unknown";
    try {
      reply = await read({ ...(askCreator ? { creator } : {}), ...(keys.length ? { articles: keys } : {}) }, token, controller.signal);
    } catch {
      missing = "error";
    }
    if (controller.signal.aborted || current !== controller || !active) return;
    const next = { ...snapshot, articles: { ...snapshot.articles } };
    if (askCreator && followRevision <= start) next.following = typeof reply.following === "boolean" ? reply.following : missing;
    for (const key of keys) {
      const row = Array.isArray(reply.states) ? reply.states.find(value => value?.key === key) : undefined;
      const value = { ...next.articles[key] };
      for (const field of fields) {
        if ((versions.get(key + "/" + field) || 0) <= start) {
          if (typeof row?.[field] === "boolean") value[field] = row[field];
          else if (typeof value[field] !== "boolean") value[field] = missing;
        }
      }
      next.articles[key] = value;
    }
    current = null;
    publish(next);
    schedule();
  }

  return {
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    snapshot: () => snapshot,
    start() { active = true; schedule(); },
    stop() {
      active = false;
      current?.abort(); current = null;
      visible.clear(); attempted.clear(); askedCreator = false;
    },
    show(keys: Set<string>) { visible = keys; schedule(); },
    setFollowing(value: boolean) {
      followRevision = ++revision; askedCreator = true;
      publish({ ...snapshot, following: value });
    },
    setArticle(key: string, patch: ArticlePatch) {
      const value = { ...(snapshot.articles[key] || empty) };
      for (const field of fields) {
        if (typeof patch[field] === "boolean") {
          versions.set(key + "/" + field, ++revision);
          value[field] = patch[field];
        }
      }
      publish({ ...snapshot, articles: { ...snapshot.articles, [key]: value } });
    },
    refreshFollowing() {
      askedCreator = false; followRevision = ++revision;
      publish({ ...snapshot, following: "unknown" }); schedule();
    },
    retryMissing() {
      if (typeof snapshot.following !== "boolean") askedCreator = false;
      for (const key of visible) {
        if (fields.some(field => typeof snapshot.articles[key]?.[field] !== "boolean")) attempted.delete(key);
      }
      schedule();
    },
    refreshArticle(key: string, changed?: keyof ArticleStatus) {
      attempted.delete(key);
      const next = { ...(snapshot.articles[key] || empty) };
      for (const field of changed ? [changed] : fields) {
        next[field] = "unknown";
        versions.set(key + "/" + field, ++revision);
      }
      publish({ ...snapshot, articles: { ...snapshot.articles, [key]: next } }); schedule();
    },
  };
}

export function useOwnerNoteStatus(token: string, creator: string, articleKeys: readonly string[], read: ReadStatus) {
  const viewportRef = useRef<HTMLDivElement>(null);
  const reader = useMemo(() => galleryReader(token, creator, read), [token, creator, read]);
  const state = useSyncExternalStore(reader.subscribe, reader.snapshot, reader.snapshot);
  const keys = articleKeys.join(",");

  useLayoutEffect(() => {
    reader.start();
    let away = false;
    const left = () => { away = true; };
    const returned = () => {
      if (away && !document.hidden) { away = false; reader.retryMissing(); }
    };
    const visibility = () => { if (document.hidden) left(); else returned(); };
    window.addEventListener("blur",left);
    window.addEventListener("focus",returned);
    document.addEventListener("visibilitychange",visibility);
    return () => {
      window.removeEventListener("blur",left);
      window.removeEventListener("focus",returned);
      document.removeEventListener("visibilitychange",visibility);
      reader.stop();
    };
  }, [reader]);

  useLayoutEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport) return;
    const cards = Array.from(viewport.querySelectorAll<HTMLElement>("[data-owner-status-key]"));
    const visible = new Set<HTMLElement>();
    const publish = () => reader.show(new Set(Array.from(visible, card => card.dataset.ownerStatusKey!)));
    if (typeof window.IntersectionObserver === "function") {
      const observer = new window.IntersectionObserver(entries => {
        for (const entry of entries) {
          const card = entry.target as HTMLElement;
          if (entry.isIntersecting) visible.add(card); else visible.delete(card);
        }
        publish();
      }, { root: viewport });
      for (const card of cards) observer.observe(card);
      return () => { observer.disconnect(); reader.show(new Set()); };
    }
    // For older mobile browsers measure the scroll viewport, including after
    // expanding a history entry. Hidden and offscreen cards are not fetched.
    function measure() {
      const area = viewport!.getBoundingClientRect();
      visible.clear();
      for (const card of cards) {
        const box = card.getBoundingClientRect();
        if (box.height > 0 && box.width > 0 && box.bottom > area.top && box.top < area.bottom &&
            box.right > area.left && box.left < area.right) visible.add(card);
      }
      publish();
    }
    measure();
    viewport.addEventListener("scroll", measure, { passive: true });
    viewport.addEventListener("toggle", measure, true);
    window.addEventListener("resize", measure);
    return () => {
      viewport.removeEventListener("scroll", measure);
      viewport.removeEventListener("toggle", measure, true);
      window.removeEventListener("resize", measure);
      reader.show(new Set());
    };
  }, [reader, keys]);

  return { ...state, viewportRef, setFollowing: reader.setFollowing, setArticle: reader.setArticle,
    refreshArticle: reader.refreshArticle, refreshFollowing: reader.refreshFollowing };
}
