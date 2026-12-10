import type { Metadata } from "next";
import Link from "next/link";

import { HIT, LABEL } from "@/components/furniture";
import LogHeader from "@/components/log/LogHeader";
import Post from "@/components/log/Post";
import { excerpt, renderMarkdown } from "@/lib/log/markdown";
import { getPost, slugParams } from "@/lib/log/posts";

/** Every post is a file at build: /log/<slug> serves <slug>.html. */
export const dynamicParams = false;

export function generateStaticParams() {
  return slugParams();
}

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const post = getPost((await params).slug);
  if (!post) return { title: "Log — Avi Yadava", robots: { index: false } };
  const title = `${post.meta.title} — Avi Yadava`;
  const description = post.meta.dek || excerpt(post.body) || undefined;
  return {
    title,
    description,
    alternates: { types: { "application/rss+xml": "/log/feed.xml" } },
    openGraph: {
      siteName: "Avi Yadava",
      type: "article",
      url: `/log/${post.slug}`,
      title,
      description,
      publishedTime: post.meta.date,
    },
  };
}

/** One post, ending on the end mark, with a way back to the log and nothing leading on to another. */
export default async function PostPage({ params }: { params: Promise<{ slug: string }> }) {
  const post = getPost((await params).slug);
  return (
    <main className="log-page">
      <LogHeader />
      {post ? (
        <Post slug={post.slug} meta={post.meta} html={renderMarkdown(post.body, { endMark: true })} />
      ) : (
        <p className={LABEL}>Nothing here yet.</p>
      )}
      <footer className="log-foot">
        <Link href="/log" className={`${LABEL} ${HIT} transition-colors hover:text-bone`}>
          ← Log
        </Link>
      </footer>
    </main>
  );
}
