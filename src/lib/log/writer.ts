/**
 * Whether this device has signed in to the editor, remembered so the log's own
 * pages can show a quiet way back to it (WriterAccess.tsx). The editor sets it
 * when a session check or a sign-in succeeds and clears it on Sign out. It's
 * only a hint for showing a link: nothing here grants anything, the session
 * cookie does that.
 */

export const WRITER_KEY = "avi-log:writer";

export function isWriter(): boolean {
  try {
    return window.localStorage.getItem(WRITER_KEY) === "1";
  } catch {
    return false;
  }
}

export function markWriter(on: boolean): void {
  try {
    if (on) window.localStorage.setItem(WRITER_KEY, "1");
    else window.localStorage.removeItem(WRITER_KEY);
  } catch {}
}
