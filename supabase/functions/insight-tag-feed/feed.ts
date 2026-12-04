import { load } from "npm:cheerio@1.0.0/slim";

export const MAX_COUNT = 50;
export function validTag(input: unknown): string {
  if (typeof input !== "string") return "";
  const tag = input.trim().replace(/^[#＃]/u, "").trim();
  return tag && tag !== "." && tag !== ".." && [...tag].length <= 80 && !/[\p{Cc}\s]/u.test(tag) ? tag : "";
}
export type Article = { url: string; key: string; creator: string; author: string; title: string; thumbnail: string; publishedAt: string };
const note = "https://note.com";
function cover(src: string | undefined): string {
  try {
    const u = new URL(src || "");
    if (u.origin === "https://assets.st-note.com" && u.pathname.startsWith("/production/uploads/images/")) {
      u.search = "?width=360&frame=1";
      u.hash = "";
      return u.href;
    }
  } catch {}
  return "";
}
export function parseTagPage(html: string, count: number): Article[] {
  const $ = load(html), rows: Article[] = [], seen = new Set<string>();
  for (const node of $("a[aria-label][title][href]").toArray()) {
    const link = $(node), wrapper = link.parent(), href = link.attr("href") || "";
    const match = href.match(/^(?:https:\/\/note\.com)?\/([a-z0-9_-]+)\/n\/(n[\da-f]{12})\/?(?:[?#].*)?$/i);
    if (!match || seen.has(match[2]) || !wrapper.find("h3").length) continue;
    const title = wrapper.find("h3").first().text().trim();
    const profile = wrapper.find('a[data-name="avatar"]').first();
    const stamp = wrapper.find("time").first().attr("datetime") || "";
    if (!title || !profile.length) continue;
    const creator = match[1], key = match[2], author = (profile.attr("aria-label") || "").replace(/のプロフィールへ$/, "").trim() || creator;
    seen.add(key);
    rows.push({url: note+"/"+creator+"/n/"+key, key, creator, author, title, thumbnail: cover(wrapper.find('img[src^="https://assets.st-note.com/production/uploads/images/"]').first().attr("src")), publishedAt: stamp});
    if (rows.length >= count) break;
  }
  // An unexpected markup change must not look like a successful zero-result search.
  if (!rows.length && !/記事が見つかりません|記事はありません|該当する記事|まだ投稿|(?<![0-9０-９])0\s*件/u.test($("main").text())) {
    throw new Error("NOTE_FEED_UNRECOGNIZED");
  }
  return rows;
}

export function parseTagApi(payload: unknown, count: number): Article[] {
  const items = (payload as {data?:{notes?:unknown[]}})?.data?.notes;
  if (!Array.isArray(items)) throw new Error("NOTE_FEED_UNRECOGNIZED");
  const rows = new Map<string,Article>();
  for (const v of items) {
    const x = v as {status?:string;key?:string;name?:string;publish_at?:string;eyecatch_url?:string;user?:{urlname?:string;nickname?:string;name?:string}};
    if (x?.status !== "published" || !/^n[\da-f]{12}$/i.test(x.key||"") ||
        !/^[a-z0-9_-]+$/i.test(x.user?.urlname||"") || typeof x.name!=="string" || !x.name) continue;
    const key=x.key!,creator=x.user!.urlname!;
    if (!rows.has(key)) rows.set(key,{key,creator,url:note+"/"+creator+"/n/"+key,title:x.name,author:x.user?.nickname||x.user?.name||creator,thumbnail:cover(x.eyecatch_url),publishedAt:x.publish_at||""});
  }
  const time=(x:Article)=>Date.parse(x.publishedAt)||0;
  return [...rows.values()].sort((a,b)=>time(b)-time(a)).slice(0,count);
}
