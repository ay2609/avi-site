/**
 * The visitors dashboard's data (the page is /visitors, worker/visitors/): signed-in only, like the rest of /api/log.
 * The list carries a few fields pulled out of each visitor's latest reading; one visitor's full reading and visits
 * come on their own. Readings are written by worker/visitors/, never here; this only reads and deletes.
 */

import { empty, fail, json, type Ctx } from "./http";

const FP_RE = /^[0-9a-f]{28}$/;

/** GET /api/log/visitors — the 500 most recently seen, newest first. */
export async function list({ db }: Ctx): Promise<Response> {
  const { results } = await db
    .prepare(
      `SELECT fp, first_seen, last_seen, visits, hits, ip, place, last_path,
         json_extract(data, '$.navigator.platform') AS platform,
         json_extract(data, '$.navigator.userAgent') AS ua,
         json_extract(data, '$.webgl.renderer') AS gpu,
         json_extract(data, '$.screen.width') || 'x' || json_extract(data, '$.screen.height') || ' @' ||
           json_extract(data, '$.screen.pixelRatio') AS screen,
         json_extract(data, '$.locale.timeZone') AS tz,
         json_extract(data, '$.lsid') AS lsid,
         json_extract(data, '$.server.cf.asOrganization') AS network
       FROM visitors ORDER BY last_seen DESC LIMIT 500`,
    )
    .all();
  const totals = await db
    .prepare("SELECT COUNT(*) AS visitors, COALESCE(SUM(visits), 0) AS visits FROM visitors")
    .first<{ visitors: number; visits: number }>();
  return json({ totals, visitors: results });
}

/** GET /api/log/visitors/<fp> — the latest full reading and the last 100 visits. */
export async function get({ db }: Ctx, [fp]: string[]): Promise<Response> {
  if (!FP_RE.test(fp)) throw fail(404, "not-found");
  const row = await db.prepare("SELECT data FROM visitors WHERE fp = ?").bind(fp).first<{ data: string }>();
  if (!row) throw fail(404, "not-found");
  const { results } = await db
    .prepare("SELECT at, path, referrer, ip, place FROM visits WHERE fp = ? ORDER BY at DESC LIMIT 100")
    .bind(fp)
    .all();
  return json({ data: JSON.parse(row.data), visits: results });
}

/** DELETE /api/log/visitors/<fp> — forget one visitor and their visits. */
export async function remove({ db }: Ctx, [fp]: string[]): Promise<Response> {
  if (!FP_RE.test(fp)) throw fail(404, "not-found");
  await db.batch([
    db.prepare("DELETE FROM visits WHERE fp = ?").bind(fp),
    db.prepare("DELETE FROM visitors WHERE fp = ?").bind(fp),
  ]);
  return empty(204);
}
