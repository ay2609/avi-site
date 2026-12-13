/**
 * The visitors dashboard's data (the page is /visitors, worker/visitors/): signed-in only, like the rest of /api/log.
 * The list carries a few fields pulled out of each visitor's latest reading; one visitor's full reading and visits
 * come on their own. Readings are written by worker/visitors/, never here; this only reads and deletes.
 */

import { empty, fail, json, type Ctx } from "./http";

const FP_RE = /^[0-9a-f]{28}$/;

/** GET /api/log/visitors — the 500 most recently seen, newest first, each with every address it has used. */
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
         json_extract(data, '$.server.cf.asOrganization') AS network,
         json_extract(data, '$.server.cf.timezone') AS ip_tz,
         json_extract(data, '$.media.colorGamut') AS gamut,
         json_extract(data, '$.media.dynamicRange') AS hdr,
         json_extract(data, '$.mediaDevices.audioinput') || '/' || json_extract(data, '$.mediaDevices.videoinput') AS inputs,
         json_extract(data, '$.navigator.maxTouchPoints') AS touch_points
       FROM visitors ORDER BY last_seen DESC LIMIT 500`,
    )
    .all<{ fp: string; ip: string; ips?: string[] }>();
  // Every address each visitor has come from, so the dashboard can tie one machine's browsers together.
  const seen = await db
    .prepare("SELECT DISTINCT fp, ip FROM visits WHERE fp IN (SELECT fp FROM visitors ORDER BY last_seen DESC LIMIT 500)")
    .all<{ fp: string; ip: string }>();
  const ips = new Map<string, Set<string>>();
  for (const r of seen.results) (ips.get(r.fp) ?? ips.set(r.fp, new Set()).get(r.fp)!).add(r.ip);
  for (const v of results) v.ips = [...(ips.get(v.fp) ?? []), v.ip].filter((x, i, a) => a.indexOf(x) === i);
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
