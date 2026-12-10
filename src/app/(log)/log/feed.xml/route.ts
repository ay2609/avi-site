import { excerpt, renderMarkdown } from "@/lib/log/markdown";
import { allPosts } from "@/lib/log/posts";

/** The feed is a file, written at build like every page. */
export const dynamic = "force-static";

const SITE = "https://aviyadava.com";

/**
 * RSS 2.0 with each post whole in `content:encoded`, so a reader needs
 * nothing else. The body's own addresses are root-relative (the pictures,
 * links between posts); a feed has no page to resolve them against, so they
 * are made absolute here.
 */
export function GET() {
  const posts = allPosts();
  const items = posts.map((p) => {
    const url = `${SITE}/log/${p.slug}`;
    const html = renderMarkdown(p.body).replace(/(\s(?:src|href)=")\//g, `$1${SITE}/`);
    return [
      "    <item>",
      `      <title>${esc(p.meta.title)}</title>`,
      `      <link>${url}</link>`,
      `      <guid isPermaLink="true">${url}</guid>`,
      `      <pubDate>${rfc822(p.meta.date)}</pubDate>`,
      `      <description>${esc(p.meta.dek || excerpt(p.body))}</description>`,
      `      <content:encoded><![CDATA[${html.replace(/]]>/g, "]]]]><![CDATA[>")}]]></content:encoded>`,
      "    </item>",
    ].join("\n");
  });
  const xml = [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom" xmlns:content="http://purl.org/rss/1.0/modules/content/">`,
    "  <channel>",
    "    <title>Log — Avi Yadava</title>",
    `    <link>${SITE}/log</link>`,
    "    <description>Notes, half-finished thinking and pictures, in one column.</description>",
    "    <language>en</language>",
    ...(posts[0] ? [`    <lastBuildDate>${rfc822(posts[0].meta.date)}</lastBuildDate>`] : []),
    `    <atom:link href="${SITE}/log/feed.xml" rel="self" type="application/rss+xml"/>`,
    ...items,
    "  </channel>",
    "</rss>",
    "",
  ].join("\n");
  return new Response(xml, { headers: { "Content-Type": "application/rss+xml; charset=utf-8" } });
}

/** "2026-12-10" → "Thu, 10 Dec 2026 12:00:00 GMT": noon, so no zone moves the day. */
function rfc822(date: string): string {
  const d = new Date(`${date}T12:00:00Z`);
  return Number.isNaN(d.getTime()) ? new Date(0).toUTCString() : d.toUTCString();
}

function esc(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}
