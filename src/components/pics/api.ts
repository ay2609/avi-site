import { JSON_HEADERS, api, call } from "@/components/log/editor/api";

/**
 * The picture diary's calls on the Worker (worker/log/pics.ts), under the log's own `/api/log` and its session, in
 * the editor's way: every one comes back as a result, never a throw. Sign-in, the session check and uploads are the
 * log editor's (`api.session`, `api.signIn`, `api.media`).
 */

/** A picture of a set: the full image and the small one (`<id>.<ext>`), and the full one's size. */
export interface Pic {
  media: string;
  thumb: string;
  w: number;
  h: number;
}

/** What the editor sends for a set, and what the list answers with (plus the id and whether it's public). */
export interface SetBody {
  date: string;
  caption: string;
  rows: string;
  items: Pic[];
}

export interface Stored extends SetBody {
  id: string;
  visible: boolean;
}

export { api };

export const pics = {
  list: () => call<Stored[]>("GET", "/pics"),
  create: (set: SetBody) => call<{ id: string }>("POST", "/pics", JSON.stringify(set), JSON_HEADERS),
  replace: (id: string, set: SetBody) => call<{ id: string }>("PUT", `/pics/${id}`, JSON.stringify(set), JSON_HEADERS),
  visibility: (id: string, visible: boolean) =>
    call<{ id: string; visible: boolean }>("POST", `/pics/${id}/visibility`, JSON.stringify({ visible }), JSON_HEADERS),
  remove: (id: string) => call<void>("DELETE", `/pics/${id}`),
};
