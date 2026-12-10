/**
 * Editing what's already on the site. A post that was published from the
 * editor has its draft; one that wasn't (the first, written by hand into
 * content/log/) doesn't, and neither does any post whose draft was deleted.
 * Importing reads the file back from the branch and makes a draft of it whose
 * `published` points at that file, so Update rewrites the same file with the
 * date and the line under the title it already had. Asking again for a post
 * that has a draft returns that draft instead of making a second.
 */

import { isValidSlug, parsePost, partsToDoc, today } from "../../src/lib/log/format";
import { listDrafts, loadDraft, saveDraft, type Draft } from "./drafts";
import { readFile, repoOf } from "./github";
import { fail, json, newId, type Ctx } from "./http";
import { validDate } from "./publish";

export async function importPost({ env, kv }: Ctx, slug: string): Promise<Response> {
  if (!isValidSlug(slug)) throw fail(400, "bad-slug");

  const have = (await listDrafts(kv)).find((d) => d.published?.slug === slug);
  const existing = have && (await loadDraft(kv, have.id));
  if (existing) return json({ draft: existing });

  const file = await readFile(repoOf(env), `content/log/${slug}.md`);
  if (!file) throw fail(404, "not-found");
  const { meta, body } = parsePost(file.text);

  // `updated` and `at` are one moment, so the draft starts out matching what's live.
  const now = Date.now();
  const draft: Draft = {
    id: newId(),
    doc: partsToDoc(meta.title, body),
    updated: now,
    published: {
      slug,
      date: validDate(meta.date) ? meta.date : today(new Date(now)),
      dek: meta.dek ?? "",
      commit: file.sha || null,
      at: now,
    },
  };
  await saveDraft(kv, draft);
  return json({ draft }, 201);
}
