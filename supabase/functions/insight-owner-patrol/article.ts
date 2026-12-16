import { load } from "npm:cheerio@1.0.0/slim";

export const ARTICLE_KEY = /^n[0-9a-f]{12}$/;
export const CREATOR = /^[a-z0-9_-]{1,80}$/;
export const PAGE_SIZE = 10;
export type Block = { kind: "heading" | "text" | "bullet" | "quote" | "code"; text: string };
const str = (v: unknown) => typeof v === "string" ? v : "";
const author = (d: any) => str(d?.user?.urlname || d?.creator?.urlname).toLowerCase();
const count = (n: unknown) => typeof n === "number" && Number.isSafeInteger(n) && n >= 0 ? n : null;
function cover(v: unknown) {
  try {
    const u = new URL(str(v));
    if (u.protocol !== "https:" || u.username || u.password) return null;
    if (u.hostname === "assets.st-note.com" && u.pathname.startsWith("/production/uploads/images/")) {
      u.search = "";
      u.searchParams.set("width", "440");
      u.searchParams.set("fit", "bounds");
      u.searchParams.set("format", "jpeg");
      u.searchParams.set("quality", "77");
    }
    return u.href;
  } catch { return null; }
}
export function catalog(data: any, creator: string, page: number) {
  const raw = data?.contents;
  if (!Array.isArray(raw) || raw.length > PAGE_SIZE || typeof data.isLastPage !== "boolean") throw Error("NOTE_PAGE_UNAVAILABLE");
  const items = new Map();
  for (const d of raw) {
    const key = str(d?.key);
    if (!ARTICLE_KEY.test(key) || author(d) !== creator || d.status !== "published" || d.isR18 === true) continue;
    const when = Date.parse(d.publishAt);
    items.set(key, {
      key, author: creator, title: str(d.name || d.title).slice(0, 300) || "無題の記事",
      url: "https://note.com/" + creator + "/n/" + key, thumbnail: cover(d.eyecatch ?? d.eyecatchUrl),
      excerpt: str(d.description ?? d.excerpt).replace(/\s+/gu, " ").trim().slice(0, 150),
      publishedAt: Number.isFinite(when) ? when : undefined, likeCount: count(d.likeCount ?? d.like_count),
    });
  }
  const total = count(data.totalCount);
  return { articles: [...items.values()], hasMore: !data.isLastPage, page,
    pages: total === null ? null : Math.max(page, Math.ceil(total / PAGE_SIZE)), checkedAt: new Date().toISOString() };
}

export function publicText(d: any, creator: string, key: string) {
  if (!d || d.key !== key || author(d) !== creator || d.status !== "published" || d.is_published !== true ||
    d.is_draft === true || d.is_published_preview_note === true) throw Error("ARTICLE_UNAVAILABLE");
  // Anonymous public text only. Do not read the paid/members-only payload at all.
  if (d.price !== 0 || d.can_read !== true || d.is_limited !== false || d.is_r18 === true ||
      d.paywall?.context?.is_membership_connected !== false ||
      (Array.isArray(d.circle_plans) && d.circle_plans.length > 0)) return { state: "restricted", blocks: [], truncated: false };
  const html = str(d.body);
  const $ = load(html, {}, false);
  $("script,style,template,iframe,object,embed,picture,img,figure,video,audio,source,svg,canvas,noscript,form,button,[hidden],[aria-hidden=true],.note-embed,.embed-card,[data-embed-type]").remove();
  $("br").replaceWith("\n");
  $("strong,b,em,i,u,s,small,span,code,a").each((_, el)=>{const e=$(el); e.replaceWith(e.contents());});
  const blocks: Block[] = [];
  let remaining = 55000, truncated = false;
  function append(kind: Block["kind"], value: string) {
    const text = value.replace(/\r/g,"").replace(/\u00a0/g," ").trim();
    if (!text) return;
    if (blocks.length >= 450 || !remaining) { truncated = true; return; }
    const safe = text.slice(0, remaining).replace(/[\uD800-\uDBFF]$/u, "");
    if (safe.length < text.length) truncated = true;
    if (safe) blocks.push({kind, text:safe});
    remaining -= safe.length;
  }
  const root = $.root()[0];
  function walk(nodes: typeof root.children, depth = 0) {
    if (depth > 24) { truncated = true; return; }
    for (const node of nodes) {
      if (node.type === "text") { append("text",node.data); continue; }
      if (node.type !== "tag") continue;
      const name = node.name;
      if (/^h[1-6]$/.test(name)) append("heading",$(node).text());
      else if (name === "li") append("bullet",$(node).text());
      else if (name === "blockquote") append("quote",$(node).text());
      else if (name === "pre") append("code",$(node).text());
      else if (name === "p") append("text",$(node).text());
      else walk(node.children, depth+1);
    }
  }
  walk(root.children);
  return { state: blocks.length ? "readable" : "empty", blocks, truncated };
}
