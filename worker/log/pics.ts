/**
 * The picture diary's API (the owner's /pics, shown by worker/site/pics.ts). A set is a row of `pic_sets` and its
 * pictures are rows of `pic_items`, each pointing at two `media` rows the editor uploaded through /media: the full
 * image and a small one for the archive. Every write is one batch in D1 that ends with the bump of the public
 * generation, so /pics shows the change on its next request; a hidden set (`visible = 0`) has no public page and
 * none of its pictures can be fetched, since the public side serves a picture only while a visible set uses it.
 * Nothing here is public: the router (index.ts) has checked the session by the time a handler runs.
 */

import { MAX_CAPTION, MAX_ITEMS, MAX_SIDE, REF_RE, validRows } from "../../src/lib/pics/format";
import { empty, fail, json, newId, readJson, ID_RE, type Ctx, type D1 } from "./http";
import { BUMP_GEN, validDate } from "./publish";

/** A set's whole body: thirty pictures are about 4 KB, and a caption of 1000 characters at most 4 KB more. */
const MAX_BODY = 32 * 1024;

interface Item {
  media: string;
  thumb: string;
  w: number;
  h: number;
}

interface Parsed {
  date: string;
  caption: string;
  rows: string;
  items: Item[];
}

interface SetRow {
  id: string;
  date: string;
  caption: string;
  rows: string;
  visible: number;
}

const checkId = (id: string): string => {
  if (!ID_RE.test(id)) throw fail(400, "bad-id");
  return id;
};

const side = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v >= 1 && v <= MAX_SIDE;

/** A set from a request body, or the 400 that says what's wrong with it. Only the fields below are ever kept. */
async function parse(db: D1, body: Record<string, unknown>): Promise<Parsed> {
  if (!validDate(body.date)) throw fail(400, "bad-date");
  if (body.caption !== undefined && typeof body.caption !== "string") throw fail(400, "bad-caption");
  const caption = ((body.caption as string | undefined) ?? "").replace(/\r\n?/g, "\n").trim();
  if (caption.length > MAX_CAPTION) throw fail(400, "caption-too-long");

  if (!Array.isArray(body.items)) throw fail(400, "bad-items");
  if (body.items.length > MAX_ITEMS) throw fail(400, "too-many-items");
  const items: Item[] = body.items.map((raw: unknown) => {
    const o = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
    const { media, thumb, w, h } = o;
    if (typeof media !== "string" || !REF_RE.test(media) || typeof thumb !== "string" || !REF_RE.test(thumb)) {
      throw fail(400, "bad-item");
    }
    if (!side(w) || !side(h)) throw fail(400, "bad-item");
    return { media, thumb, w, h };
  });
  const rows = typeof body.rows === "string" ? body.rows : null;
  if (rows === null || !validRows(rows, items.length)) throw fail(400, "bad-rows");
  if (!items.length && !caption) throw fail(400, "empty-set");

  // Every picture must be one this editor uploaded.
  if (items.length) {
    const refs = [...new Set(items.flatMap((p) => [p.media, p.thumb]))];
    const missing = await db
      .prepare(
        `SELECT j.value AS ref FROM json_each(?) j
         WHERE NOT EXISTS (SELECT 1 FROM media m WHERE m.id || '.' || m.ext = j.value) LIMIT 1`,
      )
      .bind(JSON.stringify(refs))
      .first();
    if (missing) throw fail(400, "missing-media");
  }
  return { date: body.date, caption, rows, items };
}

/** Writes a set's pictures (position = index), but only while the set's row exists. */
const putItems = (db: D1, id: string, items: Item[]) =>
  db
    .prepare(
      `INSERT INTO pic_items (set_id, pos, media, thumb, w, h)
       SELECT ?1, CAST(j.key AS INTEGER), json_extract(j.value, '$.media'), json_extract(j.value, '$.thumb'),
         json_extract(j.value, '$.w'), json_extract(j.value, '$.h')
       FROM json_each(?2) j WHERE EXISTS (SELECT 1 FROM pic_sets WHERE id = ?1)`,
    )
    .bind(id, JSON.stringify(items));

/** GET /api/log/pics — every set, hidden ones too, newest first, each with its pictures. */
export async function list({ db }: Ctx): Promise<Response> {
  const [sets, items] = await db.batch<SetRow & Partial<Item> & { set_id: string }>([
    db.prepare("SELECT id, date, caption, rows, visible FROM pic_sets ORDER BY date DESC, created DESC"),
    db.prepare("SELECT set_id, media, thumb, w, h FROM pic_items ORDER BY set_id, pos"),
  ]);
  const by = new Map<string, Item[]>();
  for (const r of items.results) {
    const p = { media: r.media!, thumb: r.thumb!, w: r.w!, h: r.h! };
    const at = by.get(r.set_id);
    if (at) at.push(p);
    else by.set(r.set_id, [p]);
  }
  return json(sets.results.map((s) => ({ ...s, visible: s.visible === 1, items: by.get(s.id) ?? [] })));
}

/** POST /api/log/pics with `{date, caption, rows, items}`. */
export async function create({ db, request }: Ctx): Promise<Response> {
  const set = await parse(db, await readJson(request, MAX_BODY));
  const id = newId(10);
  const now = Date.now();
  await db.batch([
    db
      .prepare("INSERT INTO pic_sets (id, date, caption, rows, visible, created, updated) VALUES (?, ?, ?, ?, 1, ?, ?)")
      .bind(id, set.date, set.caption, set.rows, now, now),
    putItems(db, id, set.items),
    db.prepare(BUMP_GEN),
  ]);
  return json({ id }, 201);
}

/** PUT /api/log/pics/<id> with the same body: the set is replaced, its pictures rewritten. */
export async function replace({ db, request }: Ctx, [id]: string[]): Promise<Response> {
  checkId(id);
  const set = await parse(db, await readJson(request, MAX_BODY));
  if (!(await db.prepare("SELECT 1 AS one FROM pic_sets WHERE id = ?").bind(id).first())) throw fail(404, "not-found");
  const results = await db.batch([
    db
      .prepare("UPDATE pic_sets SET date = ?, caption = ?, rows = ?, updated = ? WHERE id = ?")
      .bind(set.date, set.caption, set.rows, Date.now(), id),
    db.prepare("DELETE FROM pic_items WHERE set_id = ?1 AND EXISTS (SELECT 1 FROM pic_sets WHERE id = ?1)").bind(id),
    putItems(db, id, set.items),
    db.prepare(BUMP_GEN),
  ]);
  // Deleted between the read and the write: nothing was kept.
  if (!results[0].meta.changes) throw fail(404, "not-found");
  return json({ id });
}

/** POST /api/log/pics/<id>/visibility with `{visible: boolean}`. */
export async function setVisibility({ db, request }: Ctx, [id]: string[]): Promise<Response> {
  checkId(id);
  const body = await readJson(request, 1024);
  if (typeof body.visible !== "boolean") throw fail(400, "bad-visible");
  const row = await db.prepare("SELECT visible FROM pic_sets WHERE id = ?").bind(id).first<{ visible: number }>();
  if (!row) throw fail(404, "not-found");
  const now = body.visible ? 1 : 0;
  if (row.visible === now) throw fail(409, now ? "already-visible" : "already-hidden");
  const results = await db.batch([
    db.prepare("UPDATE pic_sets SET visible = ? WHERE id = ? AND visible = ?").bind(now, id, row.visible),
    db.prepare(BUMP_GEN),
  ]);
  if (!results[0].meta.changes) throw fail(409, now ? "already-visible" : "already-hidden");
  return json({ id, visible: now === 1 });
}

/** DELETE /api/log/pics/<id> — the set and its pictures' links (the uploaded images stay in `media`, like the log's). */
export async function remove({ db }: Ctx, [id]: string[]): Promise<Response> {
  checkId(id);
  const row = await db.prepare("SELECT 1 AS one FROM pic_sets WHERE id = ?").bind(id).first();
  if (!row) return empty(204);
  await db.batch([
    db.prepare("DELETE FROM pic_items WHERE set_id = ?").bind(id),
    db.prepare("DELETE FROM pic_sets WHERE id = ?").bind(id),
    db.prepare(BUMP_GEN),
  ]);
  return empty(204);
}
