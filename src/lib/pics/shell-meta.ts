import type { Metadata } from "next";

/**
 * The head of a /pics shell: placeholders the Worker fills (worker/site/pics.ts). The diary is not for search or for
 * link cards, so it has no card and says so to robots; the Worker's responses carry the same in `x-robots-tag`.
 */
export function shellMetadata(): Metadata {
  return {
    title: "__LOG_TITLE__",
    description: "__LOG_DESC__",
    robots: { index: false, follow: false },
    openGraph: {
      siteName: "Avi Yadava",
      type: "website",
      url: "https://aviyadava.com/__LOG_PATH__",
      title: "__LOG_TITLE__",
      description: "__LOG_DESC__",
    },
  };
}
