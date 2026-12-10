/** One post on the live site, as /log/posts.json lists it (written at build by the posts.json route). */
export interface PostRow {
  slug: string;
  title: string;
  date: string;
  dek?: string;
}

/** What's on the site as of the last deploy, newest first; an empty list when the file can't be had (no build yet, offline). */
export async function loadPosts(): Promise<PostRow[]> {
  try {
    const res = await fetch("/log/posts.json", { cache: "no-store" });
    if (!res.ok || !(res.headers.get("content-type") ?? "").includes("json")) return [];
    const rows = (await res.json()) as unknown;
    return Array.isArray(rows)
      ? rows.filter((r): r is PostRow => !!r && typeof r.slug === "string" && typeof r.title === "string")
      : [];
  } catch {
    return [];
  }
}
