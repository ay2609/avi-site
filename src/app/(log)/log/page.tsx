import type { Metadata } from "next";
import Link from "next/link";

import { LABEL, HIT } from "@/components/furniture";
import LogHeader from "@/components/log/LogHeader";
import Post from "@/components/log/Post";
import { allPosts } from "@/lib/log/posts";
import { renderMarkdown } from "@/lib/log/markdown";

const DESCRIPTION = "Notes, half-finished thinking and pictures, in one column.";

export const metadata: Metadata = {
  title: "Log — Avi Yadava",
  description: DESCRIPTION,
  alternates: { types: { "application/rss+xml": "/log/feed.xml" } },
  openGraph: { siteName: "Avi Yadava", type: "website", url: "/log", title: "Log — Avi Yadava", description: DESCRIPTION },
};

/** How many posts the index sets in full; the rest are in the archive. */
const SHOWN = 5;

/** The log's front: the newest posts, whole, one under another. */
export default function LogPage() {
  const posts = allPosts();
  return (
    <main className="log-page">
      <LogHeader />
      <h1 className="sr-only">Log</h1>
      {posts.slice(0, SHOWN).map((p) => (
        <Post key={p.slug} slug={p.slug} meta={p.meta} html={renderMarkdown(p.body, { endMark: true })} link />
      ))}
      {posts.length === 0 && <p className={LABEL}>Nothing here yet.</p>}
      {posts.length > SHOWN && (
        <footer className="log-foot">
          <Link href="/log/archive" className={`${LABEL} ${HIT} transition-colors hover:text-bone`}>
            Archive →
          </Link>
        </footer>
      )}
    </main>
  );
}
