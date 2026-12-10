/**
 * Drafts and their history, in D1. `drafts.updated` is the version a writer
 * sends back as `base` — a save whose base isn't the stored `updated` is a 409
 * carrying the stored draft, unless it says `force`. The write itself is
 * conditional on that same `updated`, so two saves racing can't both win.
 * Each draft keeps its last 20 versions (`versions`): one when the newest is
 * over ten minutes old, the text a forced save overwrote, the text a restore
 * replaced, an aside the editor keeps before taking another device's words,
 * and one per publish. Published state lives in `posts`; a draft's list entry
 * and its `published` object are joined from there.
 */

import { docToParts, wordCount } from "../../src/lib/log/format";
import { empty, fail, ID_RE, json, MAX_DOC_BYTES, readJson, type Ctx, type D1, type D1Statement } from "./http";

/** Versions kept per draft. */
export const KEEP_VERSIONS = 20;
/** A plain save adds a version only when the newest one is older than this. */
const SNAPSHOT_EVERY_MS = 10 * 60 * 1000;
const MAX_TITLE = 200;

export function checkId(id: string): string {
  if (!ID_RE.test(id)) throw fail(400, "bad-id");
  return id;
}

/** Version ids are SQLite integers. */
function checkVersionId(vid: string): number {
  if (!/^[0-9]{1,15}$/.test(vid)) throw fail(400, "bad-id");
  return Number(vid);
}

/** Where a draft stands on the site, as the editor gets it. `hidden` only while it's off the blog. */
export interface Published {
  slug: string;
  date: string;
  /** The line under the title. Empty for none. */
  dek: string;
  at: number;
  hidden?: boolean;
}

export interface Draft {
  id: string;
  doc: string;
  updated: number;
  published: Published | null;
}

interface PostRow {
  slug: string | null;
  date: string;
  dek: string;
  visible: number;
  published_at: number;
}

function publishedOf(row: PostRow): Published | null {
  if (row.slug === null) return null;
  return {
    slug: row.slug,
    date: row.date,
    dek: row.dek,
    at: row.published_at,
    ...(row.visible ? {} : { hidden: true }),
  };
}

export function titleOf(doc: string): string {
  return docToParts(doc).title.slice(0, MAX_TITLE);
}

/** A draft with its post, or null. */
export async function loadDraft(db: D1, id: string): Promise<Draft | null> {
  const row = await db
    .prepare(
      `SELECT d.id, d.doc, d.updated, p.slug, p.date, p.dek, p.visible, p.published_at
       FROM drafts d LEFT JOIN posts p ON p.draft_id = d.id WHERE d.id = ?`,
    )
    .bind(id)
    .first<PostRow & { id: string; doc: string; updated: number }>();
  return row ? { id: row.id, doc: row.doc, updated: row.updated, published: publishedOf(row) } : null;
}

/** Deletes the oldest versions of a draft past the newest KEEP_VERSIONS. */
export function pruneVersions(db: D1, id: string): D1Statement {
  return db
    .prepare("DELETE FROM versions WHERE draft_id = ?1 AND id NOT IN (SELECT id FROM versions WHERE draft_id = ?1 ORDER BY id DESC LIMIT ?2)")
    .bind(id, KEEP_VERSIONS);
}

/** GET /drafts */
export async function list({ db }: Ctx): Promise<Response> {
  const rows = await db
    .prepare(
      `SELECT d.id, d.title, d.updated, p.slug, p.date, p.dek, p.visible, p.published_at
       FROM drafts d LEFT JOIN posts p ON p.draft_id = d.id ORDER BY d.updated DESC, d.id`,
    )
    .all<PostRow & { id: string; title: string; updated: number }>();
  return json(
    rows.results.map((r) => {
      const published = publishedOf(r);
      return {
        id: r.id,
        title: r.title,
        updated: r.updated,
        published: published && {
          slug: published.slug,
          date: published.date,
          dek: published.dek,
          ...(published.hidden ? { hidden: true } : {}),
        },
        // Published, and saved since: the text on the site is older than the draft's.
        edited: !!published && r.updated > r.published_at,
      };
    }),
  );
}

/** GET /drafts/<id> */
export async function get({ db }: Ctx, [id]: string[]): Promise<Response> {
  const draft = await loadDraft(db, checkId(id));
  if (!draft) throw fail(404, "not-found");
  return json(draft);
}

/** A document from a request body, within the size cap. */
function readDoc(body: Record<string, unknown>): string {
  if (typeof body.doc !== "string") throw fail(400, "bad-doc");
  if (new TextEncoder().encode(body.doc).length > MAX_DOC_BYTES) throw fail(413, "too-large", { max: MAX_DOC_BYTES });
  return body.doc;
}

/** PUT /drafts/<id> — saves a document; creates the draft if there's none yet. */
export async function put({ db, request }: Ctx, [id]: string[]): Promise<Response> {
  checkId(id);
  // A little over the limit so the document's own size, not the JSON around it, is what's judged.
  const body = await readJson(request, MAX_DOC_BYTES + 4096);
  const doc = readDoc(body);
  const base = typeof body.base === "number" ? body.base : 0;
  const force = body.force === true;
  const title = titleOf(doc);

  // Each pass reads the draft, then writes only if it is still as read. Losing that race twice means someone else
  // is saving at the same moment; it ends as a conflict like any other.
  for (let pass = 0; pass < 3; pass++) {
    const existing = await db.prepare("SELECT doc, updated FROM drafts WHERE id = ?").bind(id).first<{ doc: string; updated: number }>();
    if (existing && !force && base !== existing.updated) break;

    const now = Date.now();
    // Always moves forward, even for two saves in one millisecond.
    const updated = Math.max(now, (existing?.updated ?? 0) + 1);
    const snapshot = db
      .prepare(
        `INSERT INTO versions (draft_id, doc, created, reason)
         SELECT ?1, ?2, ?3, 'save' WHERE EXISTS (SELECT 1 FROM drafts WHERE id = ?1 AND updated = ?4)
           AND (SELECT COALESCE(MAX(created), 0) FROM versions WHERE draft_id = ?1) < ?5`,
      )
      .bind(id, doc, now, updated, now - SNAPSHOT_EVERY_MS);
    const statements: D1Statement[] = [];
    if (existing) {
      if (force && existing.doc !== doc) {
        statements.push(
          db
            .prepare(
              `INSERT INTO versions (draft_id, doc, created, reason)
               SELECT id, doc, ?3, 'overwritten' FROM drafts WHERE id = ?1 AND updated = ?2`,
            )
            .bind(id, existing.updated, now),
        );
      }
      const at = statements.length;
      statements.push(
        db
          .prepare("UPDATE drafts SET doc = ?, title = ?, updated = ? WHERE id = ? AND updated = ?")
          .bind(doc, title, updated, id, existing.updated),
      );
      statements.push(snapshot, pruneVersions(db, id));
      const results = await db.batch(statements);
      if (!results[at].meta.changes) continue;
    } else {
      statements.push(
        db
          .prepare("INSERT INTO drafts (id, doc, title, updated, created) VALUES (?, ?, ?, ?, ?) ON CONFLICT (id) DO NOTHING")
          .bind(id, doc, title, updated, now),
        snapshot,
        pruneVersions(db, id),
      );
      const results = await db.batch(statements);
      if (!results[0].meta.changes) continue;
    }
    return json({ updated });
  }
  const current = await loadDraft(db, id);
  throw fail(409, "conflict", { draft: current });
}

/** DELETE /drafts/<id> — a post that's on the blog has to be hidden first. Pictures are left in KV. */
export async function remove({ db }: Ctx, [id]: string[]): Promise<Response> {
  checkId(id);
  const draft = await loadDraft(db, id);
  if (draft?.published && !draft.published.hidden) throw fail(409, "published");
  if (!draft) return empty(204);
  // Every statement holds off if the post was shown again since it was read.
  const free = "NOT EXISTS (SELECT 1 FROM posts WHERE draft_id = ?1 AND visible = 1)";
  await db.batch([
    db
      .prepare(`UPDATE meta SET value = CAST(value AS INTEGER) + 1 WHERE key = 'gen' AND EXISTS (SELECT 1 FROM posts WHERE draft_id = ?1) AND ${free}`)
      .bind(id),
    db.prepare("DELETE FROM posts WHERE draft_id = ?1 AND visible = 0").bind(id),
    db.prepare(`DELETE FROM post_media WHERE draft_id = ?1 AND ${free}`).bind(id),
    db.prepare(`DELETE FROM versions WHERE draft_id = ?1 AND ${free}`).bind(id),
    db.prepare(`DELETE FROM drafts WHERE id = ?1 AND ${free}`).bind(id),
  ]);
  return empty(204);
}

async function requireDraft(db: D1, id: string): Promise<void> {
  const row = await db.prepare("SELECT 1 AS one FROM drafts WHERE id = ?").bind(checkId(id)).first();
  if (!row) throw fail(404, "not-found");
}

/** GET /drafts/<id>/versions — newest first, without their documents. */
export async function versions({ db }: Ctx, [id]: string[]): Promise<Response> {
  await requireDraft(db, id);
  const rows = await db
    .prepare("SELECT id, created, reason, doc FROM versions WHERE draft_id = ? ORDER BY id DESC LIMIT ?")
    .bind(id, KEEP_VERSIONS)
    .all<{ id: number; created: number; reason: string; doc: string }>();
  return json(
    rows.results.map((v) => ({
      id: v.id,
      created: v.created,
      reason: v.reason,
      title: titleOf(v.doc),
      words: wordCount(docToParts(v.doc).body),
    })),
  );
}

/** GET /drafts/<id>/versions/<vid> */
export async function version({ db }: Ctx, [id, vid]: string[]): Promise<Response> {
  checkId(id);
  const row = await db
    .prepare("SELECT id, created, reason, doc FROM versions WHERE id = ? AND draft_id = ?")
    .bind(checkVersionId(vid), id)
    .first();
  if (!row) throw fail(404, "not-found");
  return json(row);
}

/** POST /drafts/<id>/versions {doc} — keeps a text aside, as the editor does before taking another device's. */
export async function aside({ db, request }: Ctx, [id]: string[]): Promise<Response> {
  await requireDraft(db, id);
  const doc = readDoc(await readJson(request, MAX_DOC_BYTES + 4096));
  const [saved] = await db.batch([
    db.prepare("INSERT INTO versions (draft_id, doc, created, reason) VALUES (?, ?, ?, 'aside') RETURNING id").bind(id, doc, Date.now()),
    pruneVersions(db, id),
  ]);
  return json({ id: (saved.results[0] as { id: number }).id }, 201);
}

/** POST /drafts/<id>/restore/<vid> — the current text is kept as a version, then the chosen one becomes the draft. */
export async function restore({ db }: Ctx, [id, vid]: string[]): Promise<Response> {
  checkId(id);
  const draft = await loadDraft(db, id);
  const old = await db
    .prepare("SELECT doc FROM versions WHERE id = ? AND draft_id = ?")
    .bind(checkVersionId(vid), id)
    .first<{ doc: string }>();
  if (!draft || !old) throw fail(404, "not-found");
  const now = Date.now();
  const updated = Math.max(now, draft.updated + 1);
  const results = await db.batch([
    db
      .prepare("UPDATE drafts SET doc = ?, title = ?, updated = ? WHERE id = ? AND updated = ?")
      .bind(old.doc, titleOf(old.doc), updated, id, draft.updated),
    db
      .prepare(
        `INSERT INTO versions (draft_id, doc, created, reason)
         SELECT ?1, ?2, ?3, 'restore' WHERE EXISTS (SELECT 1 FROM drafts WHERE id = ?1 AND updated = ?4)`,
      )
      .bind(id, draft.doc, now, updated),
    pruneVersions(db, id),
  ]);
  // Saved on another device in the meantime: nothing was changed, and the editor is told what is there now.
  if (!results[0].meta.changes) throw fail(409, "conflict", { draft: await loadDraft(db, id) });
  return json({ draft: { ...draft, doc: old.doc, updated } });
}
