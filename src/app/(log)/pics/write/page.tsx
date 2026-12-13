import type { Metadata } from "next";

import Write from "@/components/pics/Write";

/** The diary's editor: for the owner, so it stays out of search results and nothing links to it. */
export const metadata: Metadata = {
  title: "Pictures — Write",
  robots: { index: false, follow: false },
};

export default function PicsWritePage() {
  return <Write />;
}
