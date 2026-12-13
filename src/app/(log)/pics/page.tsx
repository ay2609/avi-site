import type { Metadata } from "next";

import PicsShell from "@/components/pics/PicsShell";
import { shellMetadata } from "@/lib/pics/shell-meta";

/**
 * The picture diary's front: a shell. The Worker fills the slot with the newest visible sets (worker/site/pics.ts),
 * and the title, description and address in the head are the page's own, set the same way.
 */
export const metadata: Metadata = shellMetadata();

export default function PicsPage() {
  return <PicsShell />;
}
