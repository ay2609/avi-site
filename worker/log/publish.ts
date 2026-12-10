/**
 * Publishing is one commit to the site's repo: the post as content/log/<slug>.md,
 * its pictures as public/log/img/<id>.<ext>, and — when the slug changed — the
 * old file gone. Pushing to main is what deploys the site, so the commit is the
 * whole publish; /api/log/deploy/<sha> then watches the build. Unpublishing
 * removes the post file (the pictures stay: they cost nothing and a republish
 * brings the post back). The draft remembers where it went in `published`.
 */

import { docToParts, draftMediaRefs, isValidSlug, publishMediaRefs, serializePost } from "../../src/lib/log/format";
import { checkId, listDrafts, loadDraft, saveDraft, type Published } from "./drafts";
import { commitFiles, fileExists, repoOf, type Change } from "./github";
import { fail, json, readJson, type Ctx } from "./http";
import { loadMedia } from "./media";

const postPath = (slug: string) => `content/log/${slug}.md`;

export function validDate(date: unknown): date is string {
  if (typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
  const d = new Date(`${date}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === date;
}

export async function publish({ env, kv, request }: Ctx, id: string): Promise<Response> {
  checkId(id);
  const body = await readJson(request, 8192);
  const slug = typeof body.slug === "string" ? body.slug : "";
  if (!isValidSlug(slug)) throw fail(400, "bad-slug");
  if (!validDate(body.date)) throw fail(400, "bad-date");
  const dek = typeof body.dek === "string" ? body.dek.replace(/\s+/g, " ").trim() : "";
  if (dek.length > 300) throw fail(400, "dek-too-long");

  const draft = await loadDraft(kv, id);
  if (!draft) throw fail(404, "not-found");
  const { title, body: text } = docToParts(draft.doc);
  if (!title) throw fail(400, "empty-title");
  const gh = repoOf(env);

  // The slug may already be another draft's, or a post that was committed by hand.
  const taken = (await listDrafts(kv)).some((d) => d.id !== id && d.published?.slug === slug);
  if (taken) throw fail(409, "slug-taken");
  if (draft.published?.slug !== slug && (await fileExists(gh, postPath(slug)))) throw fail(409, "slug-taken");

  const changes: Change[] = [];
  for (const ref of draftMediaRefs(text)) {
    const media = await loadMedia(kv, ref);
    if (!media) throw fail(400, "missing-media", { detail: ref });
    changes.push({ path: `public/log/img/${ref}`, content: new Uint8Array(media.bytes) });
  }
  changes.push({
    path: postPath(slug),
    content: serializePost({ title, date: body.date, ...(dek ? { dek } : {}) }, publishMediaRefs(text)),
  });
  if (draft.published && draft.published.slug !== slug) changes.push({ path: postPath(draft.published.slug), content: null });

  const commit = await commitFiles(gh, `Log: ${title}.`, changes);
  const published = { slug, date: body.date, dek, commit, at: Date.now() };
  await markPublished(kv, id, published, draft.doc);
  return json({ commit, url: `/log/${slug}`, published });
}

export async function unpublish({ env, kv }: Ctx, id: string): Promise<Response> {
  const draft = await loadDraft(kv, checkId(id));
  if (!draft) throw fail(404, "not-found");
  if (!draft.published) throw fail(409, "not-published");
  const title = docToParts(draft.doc).title || draft.published.slug;
  const commit = await commitFiles(repoOf(env), `Log: took down ${title}.`, [
    { path: postPath(draft.published.slug), content: null },
  ]);
  await markPublished(kv, id, null, draft.doc);
  return json({ commit });
}

/**
 * Records (or clears) `published` on the draft as it is now: a save that landed
 * while GitHub was busy keeps its text, and `updated` is left alone so the
 * editor's next save doesn't conflict with this one.
 */
async function markPublished(kv: Ctx["kv"], id: string, published: Published | null, fallbackDoc: string) {
  const latest = (await loadDraft(kv, id)) ?? { id, doc: fallbackDoc, updated: Date.now(), published: null };
  await saveDraft(kv, { ...latest, published });
}
