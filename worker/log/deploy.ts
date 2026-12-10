/**
 * Whether a commit's build has gone live: Workers Builds reports itself to
 * GitHub as a check run named "Workers Builds: avi-site". Queued or running is
 * `building`, finished well is `live`, finished any other way is `failed`, and
 * no run yet (GitHub is a few seconds behind a push) is `pending`.
 */

import { checkRuns, repoOf } from "./github";
import { fail, json, type Ctx } from "./http";

const CHECK_NAME = "Workers Builds: avi-site";

export async function status({ env }: Ctx, sha: string): Promise<Response> {
  if (!/^[0-9a-f]{7,40}$/.test(sha)) throw fail(400, "bad-sha");
  const run = (await checkRuns(repoOf(env), sha)).find((c) => c.name === CHECK_NAME);
  if (!run) return json({ state: "pending" });
  const state = run.status !== "completed" ? "building" : run.conclusion === "success" ? "live" : "failed";
  return json(run.html_url ? { state, checkUrl: run.html_url } : { state });
}
