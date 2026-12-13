import { EditKeys } from "@/components/log/WriterAccess";

/**
 * The picture diary has no masthead: no name, no way home, no archive, no switch, nothing but the pictures (the
 * owner's call, 2026-12-12). What's left of one is invisible: typing e d i t opens the editor (on a set's own page,
 * with that set open), as it does on the log.
 */
export default function PicsHeader() {
  return <EditKeys area="pics" />;
}
