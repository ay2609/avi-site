import "@/app/(log)/pics.css";

import PicsHeader from "@/components/pics/PicsHeader";
import PicsStack from "@/components/pics/PicsStack";

/**
 * What the public /pics page is built on, as LogShell is for the log: the editor's typed way in (PicsHeader), the
 * stacking cards' sizing (PicsStack), and one slot where the Worker (worker/site/pics.ts) sets the page's pictures
 * and words, read from the database, when the page is asked for. `next build` writes the slot holding a placeholder;
 * nothing a reader can see is in the build (scripts/check-log-shell.mjs checks the shell at build).
 */
export const MAIN = "__LOG_MAIN__";

export default function PicsShell() {
  return (
    <main className="log-page pics-page">
      <PicsHeader />
      <PicsStack />
      <div className="log-slot" dangerouslySetInnerHTML={{ __html: MAIN }} />
    </main>
  );
}
