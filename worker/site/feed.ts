/**
 * The RSS feed and the JSON list of posts, made from what the database says is visible. The feed is RSS 2.0 with
 * each post whole in `content:encoded`, so a reader needs nothing else; the body's own addresses are root-relative
 * (pictures, links between posts), and a feed has no page to resolve them against, so they are made absolute.
 */

import { excerpt, renderMarkdown } from "../../src/lib/log/markdown";
import type { PostParts } from "../../src/lib/log/render";

const SITE = "https://aviyadava.com";

export const FEED_DESCRIPTION = "Notes, half-finished thinking and pictures, in one column.";

export function feedXml(posts: PostParts[]): string {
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
  return [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom" xmlns:content="http://purl.org/rss/1.0/modules/content/">`,
    "  <channel>",
    "    <title>Log — Avi Yadava</title>",
    `    <link>${SITE}/log</link>`,
    `    <description>${FEED_DESCRIPTION}</description>`,
    "    <language>en</language>",
    ...(posts[0] ? [`    <lastBuildDate>${rfc822(posts[0].meta.date)}</lastBuildDate>`] : []),
    `    <atom:link href="${SITE}/log/feed.xml" rel="self" type="application/rss+xml"/>`,
    ...items,
    "  </channel>",
    "</rss>",
    "",
  ].join("\n");
}

/** [{slug, title, date, dek?}], as the list the editor used to read. */
export function postsJson(rows: { slug: string; title: string; date: string; dek: string }[]): string {
  return JSON.stringify(rows.map((r) => ({ slug: r.slug, title: r.title, date: r.date, ...(r.dek ? { dek: r.dek } : {}) })));
}

/** "2026-12-10" → "Thu, 10 Dec 2026 12:00:00 GMT": noon, so no zone moves the day. */
function rfc822(date: string): string {
  const d = new Date(`${date}T12:00:00Z`);
  return Number.isNaN(d.getTime()) ? new Date(0).toUTCString() : d.toUTCString();
}

function esc(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}
