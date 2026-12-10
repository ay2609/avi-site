import { formatDate } from "@/lib/log/format";
import { logCard } from "@/lib/log/og";
import { getPost, slugParams } from "@/lib/log/posts";
import { OG_SIZE } from "@/lib/og/card";

/** A post's link preview: its day, title and dek. */

export const dynamic = "force-static";
export const dynamicParams = false;
export const alt = "A post in Avi Yadava's log";
export const size = OG_SIZE;
export const contentType = "image/png";

export function generateStaticParams() {
  return slugParams();
}

export default async function Image({ params }: { params: Promise<{ slug: string }> }) {
  const slug = (await params).slug;
  const post = getPost(slug);
  if (!post) return logCard({ title: "Log", path: "/log" });
  return logCard({
    title: post.meta.title,
    dek: post.meta.dek,
    path: `/log/${post.slug}`,
    day: formatDate(post.meta.date),
  });
}
