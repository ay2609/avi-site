import type { Metadata } from "next";

import LogShell from "@/components/log/LogShell";
import { shellMetadata } from "@/lib/log/shell-meta";

/**
 * The one shell every post is set into (worker/site/). It lives outside /log so no post's address can be it;
 * the Worker answers a direct request for it with the 404. Its head carries placeholders for the post's own
 * title, description, address and day.
 */
export const metadata: Metadata = shellMetadata("article");

export default function PostShellPage() {
  return <LogShell />;
}
