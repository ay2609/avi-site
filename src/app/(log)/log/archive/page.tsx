import type { Metadata } from "next";

import LogShell from "@/components/log/LogShell";
import { shellMetadata } from "@/lib/log/shell-meta";

/** The archive: a shell the Worker fills with every visible post's day and title (worker/site/). */
export const metadata: Metadata = shellMetadata("website");

export default function ArchivePage() {
  return <LogShell here="archive" />;
}
