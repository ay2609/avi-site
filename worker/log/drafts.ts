/**
 * Drafts. `draft:<id>` holds `{id, doc, updated, published}`; its KV metadata
 * holds `{title, updated, published}` so the list is one `list()` call and
 * never reads a document. `updated` is the version a writer sends back as
 * `base` — a save whose base isn't the stored `updated` is a 409 carrying the
 * stored draft, unless it says `force`.
 */

import { docToParts } from "../../src/lib/log/format";
import { empty, fail, ID_RE, json, readJson, type Ctx, type KV } from "./http";

/** Where a draft stands on the site: set while published. */
export interface Published {
  slug: string;
  date: string;
  /** The line under the title, kept so any device can prefill the Publish panel with it. Empty for none. */
  dek?: string;
  /** The commit that published it; for a post imported from the repo, the file's blob sha (or null). */
  commit: string | null;
  at: number;
}

export interface Draft {
  id: string;
  doc: string;
  updated: number;
  published: Published | null;
}

interface DraftMeta {
  title: string;
  updated: number;
  published: { slug: string; date: string } | null;
  /** Published, and saved since: the text on the site is older than the draft's. */
  edited: boolean;
}

const MAX_DOC_BYTES = 1024 * 1024;
// KV metadata is capped at 1 KiB; a title this long fits with room to spare.
const MAX_TITLE = 200;

export function checkId(id: string): string {
  if (!ID_RE.test(id)) throw fail(400, "bad-id");
  return id;
}

export async function loadDraft(kv: KV, id: string): Promise<Draft | null> {
  const raw = await kv.get(`draft:${id}`);
  return raw ? (JSON.parse(raw) as Draft) : null;
}

function metaOf(draft: Draft): DraftMeta {
  const title = docToParts(draft.doc).title.slice(0, MAX_TITLE);
  const p = draft.published;
  return {
    title,
    updated: draft.updated,
    published: p ? { slug: p.slug, date: p.date } : null,
    edited: !!p && draft.updated > p.at,
  };
}

export async function saveDraft(kv: KV, draft: Draft): Promise<void> {
  await kv.put(`draft:${draft.id}`, JSON.stringify(draft), { metadata: metaOf(draft) });
}

/** Every draft's list entry, newest first, from key metadata alone. */
export async function listDrafts(kv: KV): Promise<({ id: string } & DraftMeta)[]> {
  const out: ({ id: string } & DraftMeta)[] = [];
  let cursor: string | undefined;
  do {
    const page = await kv.list<DraftMeta>({ prefix: "draft:", cursor });
    for (const key of page.keys) {
      const id = key.name.slice("draft:".length);
      let meta = key.metadata;
      if (!meta) {
        // Written without metadata (shouldn't happen): fall back to the value itself.
        const d = await loadDraft(kv, id);
        if (!d) continue;
        meta = metaOf(d);
      }
      out.push({ id, ...meta });
    }
    cursor = page.list_complete ? undefined : page.cursor;
  } while (cursor);
  return out.sort((a, b) => b.updated - a.updated);
}

export async function list({ kv }: Ctx): Promise<Response> {
  return json(await listDrafts(kv));
}

export async function get({ kv }: Ctx, id: string): Promise<Response> {
  const draft = await loadDraft(kv, checkId(id));
  if (!draft) throw fail(404, "not-found");
  return json(draft);
}

/** PUT — saves a document; creates the draft if there's none yet. */
export async function put({ kv, request }: Ctx, id: string): Promise<Response> {
  checkId(id);
  // A little over the limit so the document's own size, not the JSON around it, is what's judged.
  const body = await readJson(request, MAX_DOC_BYTES + 4096);
  if (typeof body.doc !== "string") throw fail(400, "bad-doc");
  if (new TextEncoder().encode(body.doc).length > MAX_DOC_BYTES) throw fail(413, "too-large", { max: MAX_DOC_BYTES });
  const base = typeof body.base === "number" ? body.base : 0;

  const existing = await loadDraft(kv, id);
  if (existing && !body.force && base !== existing.updated) throw fail(409, "conflict", { draft: existing });

  // Always moves forward, even for two saves in one millisecond.
  const updated = Math.max(Date.now(), (existing?.updated ?? 0) + 1);
  await saveDraft(kv, { id, doc: body.doc, updated, published: existing?.published ?? null });
  return json({ updated });
}

/** DELETE — a published draft has to be unpublished first. Pictures are left in KV. */
export async function remove({ kv }: Ctx, id: string): Promise<Response> {
  const draft = await loadDraft(kv, checkId(id));
  if (draft?.published) throw fail(409, "published");
  if (draft) await kv.delete(`draft:${id}`);
  return empty(204);
}
