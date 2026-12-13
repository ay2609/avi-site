/**
 * What the public picture diary may read from D1. As in data.ts, every query names `visible = 1` itself and takes
 * its values through `bind`: a hidden set, or a picture only a hidden set uses, has no query here that could
 * return it. The generation is data.ts's `generation`, bumped by the editor's API with each change to what is public.
 */

import type { D1, KV } from "../log/http";
import { MAX_ITEMS } from "../../src/lib/pics/format";
import type { PicItem, PicSet } from "../../src/lib/pics/render";
import { MEDIA_TYPES } from "./data";

interface SetRow {
  id: string;
  date: string;
  caption: string;
  rows: string;
}

interface ItemRow extends PicItem {
  set_id: string;
}

/** The sets with their pictures in position order; one read, so the two lists agree. */
function withItems(sets: SetRow[], items: ItemRow[]): PicSet[] {
  const by = new Map<string, PicItem[]>();
  for (const { set_id, ...p } of items) {
    const at = by.get(set_id);
    if (at) at.push(p);
    else by.set(set_id, [p]);
  }
  return sets.map((s) => ({ ...s, items: (by.get(s.id) ?? []).slice(0, MAX_ITEMS) }));
}

/** The newest visible sets, whole: `limit` of them. */
export async function newest(db: D1, limit: number): Promise<PicSet[]> {
  const [sets, items] = await db.batch<SetRow & ItemRow>([
    db
      .prepare("SELECT id, date, caption, rows FROM pic_sets WHERE visible = 1 ORDER BY date DESC, created DESC LIMIT ?")
      .bind(limit),
    db
      .prepare(
        `SELECT i.set_id, i.media, i.thumb, i.w, i.h FROM pic_items i
         WHERE i.set_id IN (SELECT id FROM pic_sets WHERE visible = 1 ORDER BY date DESC, created DESC LIMIT ?)
         ORDER BY i.set_id, i.pos`,
      )
      .bind(limit),
  ]);
  return withItems(sets.results, items.results);
}

/**
 * A picture's bytes if it is public: its `media` row has this extension, and some visible set uses it, as a
 * picture or as the small one. Anything else, including a picture only a hidden set points at, is null.
 */
export async function publicMedia(db: D1, kv: KV, id: string, ext: string): Promise<{ bytes: ArrayBuffer; type: string } | null> {
  const row = await db
    .prepare(
      "SELECT m.type AS type FROM media m WHERE m.id = ?1 AND m.ext = ?2 AND EXISTS " +
        "(SELECT 1 FROM pic_items i JOIN pic_sets s ON s.id = i.set_id WHERE s.visible = 1 AND (i.media = ?3 OR i.thumb = ?3))",
    )
    .bind(id, ext, `${id}.${ext}`)
    .first<{ type: string }>();
  if (!row || !MEDIA_TYPES.has(row.type)) return null;
  const { value } = await kv.getWithMetadata<unknown>(`media:${id}`, "arrayBuffer");
  return value ? { bytes: value, type: row.type } : null;
}
