import type { Metadata } from "next";

import Editor from "@/components/log/editor/Editor";

/** The log's editor: for the owner, so it stays out of search results and nothing links to it. */
export const metadata: Metadata = {
  title: "Write — Log",
  robots: { index: false, follow: false },
};

export default function WritePage() {
  return <Editor />;
}
