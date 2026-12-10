import type { Metadata } from "next";

import LogShell from "@/components/log/LogShell";

/**
 * The log's front: a shell. The Worker fills the slot with the newest visible posts (worker/site/), and the
 * title, description and address in the head are the page's own, set the same way.
 */
export const metadata: Metadata = {
  title: "__LOG_TITLE__",
  description: "__LOG_DESC__",
  alternates: { types: { "application/rss+xml": "/log/feed.xml" } },
  openGraph: { siteName: "Avi Yadava", type: "website", url: "https://aviyadava.com/__LOG_PATH__", title: "__LOG_TITLE__", description: "__LOG_DESC__" },
};

export default function LogPage() {
  return <LogShell />;
}
