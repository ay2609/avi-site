/**
 * Setting a page's words into the shell `next build` wrote for it. A shell has placeholders (`__LOG_MAIN__`,
 * `__LOG_TITLE__`, …, src/components/log/LogShell.tsx and the shells' metadata) in four contexts: the HTML itself,
 * the inline `self.__next_f.push([1,"…"])` scripts that carry the page's React flight data to the browser, and the
 * `.txt` flight files the router fetches when the front page slides into the log. Each is escaped for where it
 * sits, so React hydrates the same tree the HTML shows and the words can never end a string, a tag or a script.
 *
 * Filling is one pass over the shell, so nothing inserted is ever looked at again for placeholders (a post that
 * says "__LOG_MAIN__" is just those words). A placeholder this file doesn't know, or one a shell should hold and
 * doesn't, is an error: the caller answers with a generic 500, never a half-filled page.
 */

/** The values a page can set, by placeholder name (`__LOG_<NAME>__`). MAIN is HTML of our own making; the rest is text. */
export interface Fill {
  MAIN: string;
  TITLE: string;
  DESC: string;
  PATH: string;
  DATE?: string;
  OGIMG?: string;
}

export class FillError extends Error {}

const PLACEHOLDER = /__LOG_([A-Z]+)__/g;

export function htmlText(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#x27;");
}

/** The inside of a JSON string literal. */
function jsonString(s: string): string {
  return JSON.stringify(s).slice(1, -1);
}

/** Inside a flight line inside a JS string literal: escaped twice, and `<` `>` `&` U+2028 U+2029 as \uXXXX as Next does. */
function scriptString(s: string): string {
  return jsonString(jsonString(s)).replace(/[<>&\u2028\u2029]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);
}

function lookup(fill: Fill, name: string): string {
  const v = (fill as unknown as Record<string, string | undefined>)[name];
  if (typeof v !== "string") throw new FillError(`no value for ${name}`);
  return v;
}

/** Which placeholders a shell must hold, in the HTML and again in its inline scripts. */
export type Needs = readonly (keyof Fill)[];

/** A page's HTML: placeholders in the markup (text escaped, MAIN as it is) and in the inline scripts. */
export function fillHtml(shell: string, fill: Fill, needs: Needs): string {
  const inMarkup = new Set<string>();
  const inScript = new Set<string>();
  const out = shell.replace(
    /(<script\b[^>]*>)([\s\S]*?)(<\/script>)|__LOG_([A-Z]+)__/g,
    (m, open: string, inner: string, close: string, name: string | undefined) => {
      if (name === undefined) {
        const body = inner.replace(PLACEHOLDER, (_m, n: string) => {
          inScript.add(n);
          return scriptString(lookup(fill, n));
        });
        return open + body + close;
      }
      inMarkup.add(name);
      const v = lookup(fill, name);
      return name === "MAIN" ? v : htmlText(v);
    },
  );
  for (const n of needs) if (!inMarkup.has(n) || !inScript.has(n)) throw new FillError(`shell lacks ${n}`);
  return out;
}

/** A flight file (`.txt`): placeholders sit inside JSON strings. `needs` may be empty: a segment can hold none. */
export function fillFlight(shell: string, fill: Fill, needs: Needs): string {
  const seen = new Set<string>();
  const out = shell.replace(PLACEHOLDER, (_m, n: string) => {
    seen.add(n);
    return jsonString(lookup(fill, n));
  });
  for (const n of needs) if (!seen.has(n)) throw new FillError(`flight lacks ${n}`);
  return out;
}

/** True while a text still has any placeholder: a shell that isn't one the Worker fills must not carry them. */
export function hasPlaceholder(text: string): boolean {
  return /__LOG_[A-Z]+__/.test(text);
}

/** CSP source expressions ('sha256-…') for every inline script in a page, as served. */
export async function scriptHashes(html: string): Promise<string[]> {
  const found = new Set<string>();
  const re = /<script\b([^>]*)>([\s\S]*?)<\/script>/g;
  const jobs: Promise<void>[] = [];
  for (const m of html.matchAll(re)) {
    const attrs = m[1];
    if (/\bsrc\s*=/i.test(attrs)) continue;
    const type = /\btype\s*=\s*["']?([^"'\s>]*)/i.exec(attrs)?.[1]?.toLowerCase();
    if (type && type !== "module" && type !== "text/javascript" && type !== "application/javascript") continue;
    jobs.push(
      crypto.subtle.digest("SHA-256", new TextEncoder().encode(m[2])).then((d) => {
        found.add(`'sha256-${btoa(String.fromCharCode(...new Uint8Array(d)))}'`);
      }),
    );
  }
  await Promise.all(jobs);
  return [...found].sort();
}
