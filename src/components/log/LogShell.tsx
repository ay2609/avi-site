import LogHeader from "@/components/log/LogHeader";

/**
 * What every public log page is built on: the masthead, and one slot where the Worker (worker/site/) sets the
 * page's words, read from the log's database, when the page is asked for. `next build` writes the slot holding
 * a placeholder; nothing a reader can see is in the build. The placeholder is the whole content, so the build
 * can't guess it, and the Worker refuses to answer from a shell that doesn't have it (scripts/check-log-shell.mjs
 * checks the shells at build).
 */
export const MAIN = "__LOG_MAIN__";

export default function LogShell({ here }: { here?: "archive" }) {
  return (
    <main className="log-page">
      <LogHeader here={here} />
      <div className="log-slot" dangerouslySetInnerHTML={{ __html: MAIN }} />
    </main>
  );
}
