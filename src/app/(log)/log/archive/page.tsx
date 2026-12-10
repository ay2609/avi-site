import type { Metadata } from "next";
import Link from "next/link";

import LogHeader from "@/components/log/LogHeader";
import { LABEL } from "@/components/furniture";
import { formatDate } from "@/lib/log/format";
import { allPosts } from "@/lib/log/posts";

const DESCRIPTION = "Every post in the log, newest first.";

export const metadata: Metadata = {
  title: "Archive — Log — Avi Yadava",
  description: DESCRIPTION,
  alternates: { types: { "application/rss+xml": "/log/feed.xml" } },
  openGraph: {
    siteName: "Avi Yadava",
    type: "website",
    url: "/log/archive",
    title: "Archive — Log — Avi Yadava",
    description: DESCRIPTION,
  },
};

/** Every post: its day and its title, newest first. */
export default function ArchivePage() {
  const posts = allPosts();
  return (
    <main className="log-page">
      <LogHeader here="archive" />
      <h1 className="sr-only">Archive</h1>
      {posts.length === 0 && <p className={LABEL}>Nothing here yet.</p>}
      <ul className="log-archive">
        {posts.map((p) => (
          <li key={p.slug}>
            <time dateTime={p.meta.date} className={LABEL}>
              {formatDate(p.meta.date)}
            </time>
            <Link href={`/log/${p.slug}`} className="font-text-ui transition-colors hover:text-dim">
              {p.meta.title}
            </Link>
          </li>
        ))}
      </ul>
    </main>
  );
}
