/**
 * A small GitHub client, only the Git Data calls that make one commit: read the
 * branch's head, add blobs, build a tree on top of the head's, commit, move the
 * branch. A commit made this way triggers Workers Builds like any push does.
 * The token travels only in the Authorization header and is never logged; a
 * failure becomes a `GitHubError` whose message is GitHub's own and nothing more.
 */

import { fail, fromBase64, toBase64, type Env } from "./http";

export class GitHubError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export interface Repo {
  api: string;
  repo: string;
  branch: string;
  token: string;
}

export function repoOf(env: Env): Repo {
  if (!env.GITHUB_TOKEN || !env.GITHUB_REPO) throw fail(503, "not-configured", { detail: "GITHUB_TOKEN / GITHUB_REPO" });
  return {
    api: (env.GITHUB_API || "https://api.github.com").replace(/\/+$/, ""),
    repo: env.GITHUB_REPO,
    branch: env.GITHUB_BRANCH || "main",
    token: env.GITHUB_TOKEN,
  };
}

/** A path with each segment escaped but the slashes kept (branch names and file paths). */
function encodePath(path: string): string {
  return path.split("/").map(encodeURIComponent).join("/");
}

/** `anonymous` leaves the token off: some public reads aren't open to a fine-grained token's permissions. */
async function call(r: Repo, method: string, path: string, body?: unknown, anonymous = false): Promise<unknown> {
  let res: Response;
  try {
    res = await fetch(`${r.api}/repos/${r.repo}${path}`, {
      method,
      headers: {
        ...(anonymous ? {} : { authorization: `Bearer ${r.token}` }),
        accept: "application/vnd.github+json",
        "x-github-api-version": "2022-11-28",
        "user-agent": "avi-site-log",
        ...(body === undefined ? {} : { "content-type": "application/json" }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new GitHubError(0, "GitHub could not be reached");
  }
  const text = await res.text();
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {}
  if (!res.ok) {
    const message = (data as { message?: string } | null)?.message ?? res.statusText;
    throw new GitHubError(res.status, `${method} ${path.split("?")[0]} → ${res.status} ${message}`.slice(0, 300));
  }
  return data;
}

/** Whether a file exists on the branch (404 → false). */
export async function fileExists(r: Repo, path: string): Promise<boolean> {
  try {
    await call(r, "GET", `/contents/${encodePath(path)}?ref=${encodeURIComponent(r.branch)}`);
    return true;
  } catch (e) {
    if (e instanceof GitHubError && e.status === 404) return false;
    throw e;
  }
}

/** A file on the branch as text, with its blob sha; null when it isn't there. */
export async function readFile(r: Repo, path: string): Promise<{ text: string; sha: string } | null> {
  let file: { type?: string; sha?: string; content?: string; encoding?: string };
  try {
    file = (await call(r, "GET", `/contents/${encodePath(path)}?ref=${encodeURIComponent(r.branch)}`)) as typeof file;
  } catch (e) {
    if (e instanceof GitHubError && e.status === 404) return null;
    throw e;
  }
  if (file.type !== "file") return null;
  // Past a megabyte the contents API sends no content; a post is never that long.
  if (file.encoding !== "base64" || typeof file.content !== "string") throw new GitHubError(0, `${path} could not be read`);
  return { text: new TextDecoder().decode(fromBase64(file.content)), sha: file.sha ?? "" };
}

export interface Change {
  path: string;
  /** Text or bytes to write; null deletes the file (skipped when it isn't there). */
  content: string | Uint8Array | null;
}

/**
 * One commit with all the changes. Returns the new commit's sha, or the
 * unchanged head's when every change was a delete of a file already gone.
 * A 422 on moving the branch means someone pushed meanwhile: it starts over
 * once from the new head (the blobs are still good).
 */
export async function commitFiles(r: Repo, message: string, changes: Change[]): Promise<string> {
  const blobs = new Map<string, string>();
  for (const c of changes) {
    if (c.content === null) continue;
    const bytes = typeof c.content === "string" ? new TextEncoder().encode(c.content) : c.content;
    const blob = (await call(r, "POST", "/git/blobs", { content: toBase64(bytes), encoding: "base64" })) as { sha: string };
    blobs.set(c.path, blob.sha);
  }

  for (let attempt = 0; ; attempt++) {
    const ref = (await call(r, "GET", `/git/ref/heads/${encodePath(r.branch)}`)) as { object: { sha: string } };
    const head = ref.object.sha;
    const commit = (await call(r, "GET", `/git/commits/${head}`)) as { tree: { sha: string } };

    const tree: { path: string; mode: string; type: string; sha: string | null }[] = [];
    for (const c of changes) {
      const sha = blobs.get(c.path) ?? null;
      if (sha === null && !(await fileExists(r, c.path))) continue;
      tree.push({ path: c.path, mode: "100644", type: "blob", sha });
    }
    if (!tree.length) return head;

    const made = (await call(r, "POST", "/git/trees", { base_tree: commit.tree.sha, tree })) as { sha: string };
    const next = (await call(r, "POST", "/git/commits", { message, tree: made.sha, parents: [head] })) as { sha: string };
    try {
      await call(r, "PATCH", `/git/refs/heads/${encodePath(r.branch)}`, { sha: next.sha, force: false });
      return next.sha;
    } catch (e) {
      if (e instanceof GitHubError && e.status === 422 && attempt === 0) continue;
      throw e;
    }
  }
}

/**
 * The check-runs GitHub holds for a commit. A fine-grained token has no "Checks" permission to ask for, and
 * GitHub may refuse it this read; the repo is public, so then the same read goes without the token.
 */
export async function checkRuns(r: Repo, sha: string): Promise<
  { name: string; status: string; conclusion: string | null; html_url?: string }[]
> {
  const path = `/commits/${sha}/check-runs?per_page=100`;
  let data: { check_runs?: { name: string; status: string; conclusion: string | null; html_url?: string }[] };
  try {
    data = (await call(r, "GET", path)) as typeof data;
  } catch (e) {
    if (!(e instanceof GitHubError) || ![401, 403, 404].includes(e.status)) throw e;
    data = (await call(r, "GET", path, undefined, true)) as typeof data;
  }
  return data.check_runs ?? [];
}
