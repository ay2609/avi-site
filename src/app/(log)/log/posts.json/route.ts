import { allPosts } from "@/lib/log/posts";

/**
 * Every post, newest first, as a small file the editor reads to list "On the
 * log": what exists on the site as of this build, with no bodies. A static
 * file like the feed, so it's as fresh as the last deploy.
 */
export const dynamic = "force-static";

export function GET() {
  const rows = allPosts().map((p) => ({
    slug: p.slug,
    title: p.meta.title,
    date: p.meta.date,
    ...(p.meta.dek ? { dek: p.meta.dek } : {}),
  }));
  return Response.json(rows);
}
