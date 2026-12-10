import type { Metadata } from "next";

/**
 * The head of a log shell (the archive and the post shell): placeholders the Worker fills (worker/site/), and the
 * log's one link-preview card. The index gets that card from its own opengraph-image file; the other shells sit
 * where Next wouldn't hand it to them, so they name it, by a placeholder for its built address (the hash in the
 * name changes with the card; the Worker reads it from the index shell).
 */
const CARD_ALT = "Log — Avi Yadava's notes, half-finished thinking and pictures, in one column";
const CARD = [{ url: "https://aviyadava.com/__LOG_OGIMG__", width: 1200, height: 630, alt: CARD_ALT, type: "image/png" }];

export function shellMetadata(kind: "website" | "article", extra: Metadata = {}): Metadata {
  return {
    title: "__LOG_TITLE__",
    description: "__LOG_DESC__",
    alternates: { types: { "application/rss+xml": "/log/feed.xml" } },
    openGraph: {
      siteName: "Avi Yadava",
      type: kind,
      url: "https://aviyadava.com/__LOG_PATH__",
      title: "__LOG_TITLE__",
      description: "__LOG_DESC__",
      images: CARD,
      ...(kind === "article" ? { publishedTime: "__LOG_DATE__" } : {}),
    },
    twitter: { card: "summary_large_image", title: "__LOG_TITLE__", description: "__LOG_DESC__", images: CARD },
    ...extra,
  };
}
