import type { PostMeta } from "@/lib/log/format";
import { articleHtml } from "@/lib/log/render";

/**
 * One post as the log sets it, for the editor's preview. The markup is built by `articleHtml`
 * (src/lib/log/render.ts), the same string the Worker sets into the public pages, so the preview and the
 * published post can't drift apart. It takes the body already as HTML (renderMarkdown) and touches no files.
 * The wrapper has no box of its own (`display: contents`).
 */
export default function Post({
  slug,
  meta,
  html,
  link = false,
}: {
  slug: string;
  meta: PostMeta;
  html: string;
  link?: boolean;
}) {
  return <div style={{ display: "contents" }} dangerouslySetInnerHTML={{ __html: articleHtml(slug, meta, html, link) }} />;
}
