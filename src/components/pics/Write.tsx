"use client";

import "@/app/(log)/pics.css";

import { useCallback, useEffect, useRef, useState, type DragEvent } from "react";

import { preparePicture } from "@/components/log/editor/images";
import { today } from "@/lib/log/format";
import { markWriter } from "@/lib/log/writer";
import { MAX_CAPTION, MAX_ITEMS, MAX_PER_ROW, defaultRows, rowsOf, toggleJoin, validRows, withPictures, withoutPicture } from "@/lib/pics/format";

import { api, pics, type Pic, type SetBody, type Stored } from "./api";

/**
 * The picture diary's editor (/pics/write), for the one person who has a session: the log's passphrase and cookie.
 * Phone first, one thing at a time, in plain words at a size a thumb can read:
 *
 * - Your posts: a big "New post", then every post (hidden ones too) as a row you tap to open.
 * - A post: Cancel, its name and Post in a bar along the top; the photos laid out as the page will lay them out, so
 *   what you see is the post; tap a photo and a bar along the bottom moves it, puts it beside the one before or on a
 *   row of its own, or takes it out. Then the words and the day. An old post also has Hide and Delete.
 *
 * A photo is prepared in the browser (a full image of at most 1600px and a small one of at most 480px, no metadata)
 * and both are uploaded as soon as it's picked; Post waits until they're all in. `rows` is null while the layout is
 * automatic (defaultRows) and digits once a photo has been moved to or off a row by hand.
 */

type Link = "checking" | "in" | "out" | "offline";

interface Item {
  key: string;
  /** Where the picture shows from: its own bytes while it's this session's, the editor's address once it's stored. */
  src: string;
  w: number;
  h: number;
  state: "prep" | "up" | "ok" | "fail";
  media?: string;
  thumb?: string;
}

interface Draft {
  /** The set being edited; null for a new one. */
  id: string | null;
  date: string;
  caption: string;
  items: Item[];
  rows: string | null;
  visible: boolean;
}

const FILE = "/api/log/media/";
const THUMB_SIDE = 480;

const blank = (): Draft => ({ id: null, date: today(), caption: "", items: [], rows: null, visible: true });

/** The reason a call failed, in words. */
function why(r: { kind: string; error?: string }, doing: string): string {
  if (r.kind === "signed-out") return "You were signed out. Sign in again.";
  if (r.kind === "offline") return "Couldn't reach the server. Check the connection.";
  if (r.kind === "too-big") return "That photo is too big.";
  if (r.kind === "rate") return "Too many tries. Wait a few minutes.";
  if (r.error === "has-metadata") return "That photo still carries camera or location data.";
  if (r.error === "missing-media") return "A photo didn't upload. Remove it and add it again.";
  if (r.error === "empty-set") return "Add a photo or a few words first.";
  if (r.error === "bad-date") return "That date isn't right.";
  return `Couldn't ${doing}. Try again.`;
}

const LONG_DATE = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
const longDate = (d: string) => {
  const t = new Date(`${d}T00:00:00Z`);
  return Number.isNaN(t.getTime()) ? d : LONG_DATE.format(t);
};

const photos = (n: number) => (n === 1 ? "1 photo" : `${n} photos`);

const filesOf = (list: FileList | null | undefined) => [...(list ?? [])].filter((f) => f.type.startsWith("image/"));

export default function Write() {
  const [link, setLink] = useState<Link>("checking");
  const [sets, setSets] = useState<Stored[] | null>(null);
  const [view, setView] = useState<"list" | "post">("list");
  const [draft, setDraft] = useState<Draft>(blank);
  const [saved, setSaved] = useState("");
  const [picked, setPicked] = useState<string | null>(null);
  const [note, setNote] = useState<{ text: string; href?: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState(false);
  const [pass, setPass] = useState("");
  const [dragging, setDragging] = useState(false);
  const counter = useRef(0);
  const queue = useRef<Promise<void>>(Promise.resolve());
  const want = useRef<string | null>(null);
  const noteTimer = useRef<number | undefined>(undefined);

  const say = useCallback((text: string, href?: string, stay = false) => {
    window.clearTimeout(noteTimer.current);
    setNote({ text, href });
    if (!stay) noteTimer.current = window.setTimeout(() => setNote(null), 5000);
  }, []);

  const reload = useCallback(async (): Promise<Stored[] | null> => {
    const r = await pics.list();
    if (r.ok) {
      setSets(r.data);
      return r.data;
    }
    say(why(r, "load your posts"), undefined, true);
    if (r.kind === "signed-out") setLink("out");
    return null;
  }, [say]);

  const fingerprint = (d: Draft) => JSON.stringify([d.date, d.caption.trim(), d.rows, d.items.map((i) => i.key)]);

  const open = useCallback((s: Stored) => {
    const d: Draft = {
      id: s.id,
      date: s.date,
      caption: s.caption,
      rows: validRows(s.rows, s.items.length) && s.rows !== defaultRows(s.items.length) ? s.rows : null,
      visible: s.visible,
      items: s.items.map((p) => ({ key: `s${counter.current++}`, src: FILE + p.media, w: p.w, h: p.h, state: "ok", media: p.media, thumb: p.thumb })),
    };
    setDraft(d);
    setSaved(fingerprint(d));
    setPicked(null);
    setAsking(false);
    setNote(null);
    setView("post");
    window.scrollTo({ top: 0 });
  }, []);

  // Signed in already? Then the list, and the set `?edit=` names, open.
  const enter = useCallback(async () => {
    markWriter(true);
    setLink("in");
    const all = await reload();
    const id = want.current;
    want.current = null;
    if (id && all) {
      const s = all.find((x) => x.id === id);
      if (s) open(s);
      else say("That post isn't there any more.");
    }
  }, [reload, open, say]);

  useEffect(() => {
    want.current = new URLSearchParams(window.location.search).get("edit");
    let live = true;
    void api.session().then((r) => {
      if (!live) return;
      if (r.ok) void enter();
      else setLink(r.kind === "offline" ? "offline" : "out");
    });
    return () => {
      live = false;
    };
  }, [enter]);

  const signIn = async () => {
    if (!pass || busy) return;
    setBusy(true);
    const r = await api.signIn(pass);
    setBusy(false);
    setPass("");
    if (r.ok) {
      setNote(null);
      void enter();
    } else {
      say(
        r.kind === "rate" ? "Too many tries. Wait a few minutes."
        : r.kind === "offline" ? "Couldn't reach the server."
        : "That's not the password.",
        undefined,
        true,
      );
    }
  };

  // --- The photos -------------------------------------------------------------------------------------------------------

  const patch = (key: string, next: Partial<Item>) =>
    setDraft((d) => ({ ...d, items: d.items.map((i) => (i.key === key ? { ...i, ...next } : i)) }));

  /** One photo, start to finish: scaled and stripped, measured, its small version made, both uploaded. */
  const work = async (key: string, file: File) => {
    try {
      const full = await preparePicture(file);
      const bmp = await createImageBitmap(full);
      const { width: w, height: h } = bmp;
      bmp.close();
      patch(key, { src: URL.createObjectURL(full), w, h, state: "up" });
      const small = await preparePicture(full, THUMB_SIDE);
      const [a, b] = await Promise.all([api.media(full), api.media(small)]);
      const bad = !a.ok ? a : !b.ok ? b : null;
      if (bad) {
        say(why(bad, "upload that photo"), undefined, true);
        if (bad.kind === "signed-out") setLink("out");
        patch(key, { state: "fail" });
        return;
      }
      if (!a.ok || !b.ok) return;
      patch(key, { state: "ok", media: `${a.data.id}.${a.data.ext}`, thumb: `${b.data.id}.${b.data.ext}` });
    } catch {
      say("Couldn't read that photo.", undefined, true);
      patch(key, { state: "fail" });
    }
  };

  /** Adds photos to the end of the post; `have` is how many it holds now. */
  const add = (files: File[], have: number) => {
    if (!files.length) return;
    const room = MAX_ITEMS - have;
    if (files.length > room) say(`A post holds ${MAX_ITEMS} photos at most.`);
    const take = files.slice(0, Math.max(0, room));
    if (!take.length) return;
    const fresh = take.map((file) => ({ key: `n${counter.current++}`, file }));
    setDraft((d) => ({
      ...d,
      rows: d.rows === null ? null : withPictures(d.rows, d.items.length, fresh.length),
      items: [...d.items, ...fresh.map(({ key }): Item => ({ key, src: "", w: 0, h: 0, state: "prep" }))],
    }));
    // One at a time: a roll of photos is a lot of pixels to hold at once.
    for (const { key, file } of fresh) queue.current = queue.current.then(() => work(key, file));
  };

  const newPost = (files: File[] = []) => {
    const d = blank();
    setDraft(d);
    setSaved(fingerprint(d));
    setPicked(null);
    setAsking(false);
    setNote(null);
    setView("post");
    window.scrollTo({ top: 0 });
    add(files, 0);
  };

  const n = draft.items.length;
  const sizes = rowsOf(draft.rows ?? "", n);
  const at = picked === null ? -1 : draft.items.findIndex((i) => i.key === picked);

  const move = (i: number, by: -1 | 1) =>
    setDraft((d) => {
      const j = i + by;
      if (j < 0 || j >= d.items.length) return d;
      const items = d.items.slice();
      [items[i], items[j]] = [items[j], items[i]];
      return { ...d, items };
    });

  const drop = (i: number) => {
    setPicked(null);
    setDraft((d) => {
      const gone = d.items[i];
      if (gone?.src.startsWith("blob:")) URL.revokeObjectURL(gone.src);
      return {
        ...d,
        rows: d.rows === null ? null : withoutPicture(d.rows, d.items.length, i) || null,
        items: d.items.filter((_, k) => k !== i),
      };
    });
  };

  /** Where photo `i` sits: its row, whether it shares that row with the one before, and the row's size. */
  const place = (i: number) => {
    let start = 0;
    for (const size of sizes) {
      if (i < start + size) return { first: i === start, size };
      start += size;
    }
    return { first: true, size: 1 };
  };

  /** Flips the seam before photo `i`: beside the one before, or on a row of its own. Back to auto when it matches. */
  const seam = (i: number) =>
    setDraft((d) => {
      const cur = rowsOf(d.rows ?? "", d.items.length).join("");
      const next = toggleJoin(cur, d.items.length, i - 1);
      return next === cur ? d : { ...d, rows: next === defaultRows(d.items.length) ? null : next };
    });

  /** Whether photo `i` (starting a row) could join the row before: that row and this one together fit three. */
  const canJoin = (i: number) => {
    let start = 0;
    for (let r = 0; r < sizes.length; r++) {
      if (start === i) return r > 0 && sizes[r - 1] + sizes[r] <= MAX_PER_ROW;
      start += sizes[r];
    }
    return false;
  };

  // --- Post, hide, delete ------------------------------------------------------------------------------------------------

  const waiting = draft.items.filter((i) => i.state === "prep" || i.state === "up").length;
  const failed = draft.items.some((i) => i.state === "fail");
  const caption = draft.caption.replace(/\r\n?/g, "\n").trim();
  const dirty = fingerprint(draft) !== saved;
  const ready =
    link === "in" && !busy && !waiting && !failed && (n > 0 || caption.length > 0) && caption.length <= MAX_CAPTION && (!draft.id || dirty);

  const post = async () => {
    if (!ready) return;
    setBusy(true);
    const items: Pic[] = draft.items.map((i) => ({ media: i.media!, thumb: i.thumb!, w: i.w, h: i.h }));
    const body: SetBody = { date: draft.date, caption, rows: draft.rows ?? defaultRows(n), items };
    const r = draft.id ? await pics.replace(draft.id, body) : await pics.create(body);
    setBusy(false);
    if (!r.ok) {
      say(why(r, draft.id ? "save it" : "post it"), undefined, true);
      if (r.kind === "signed-out") setLink("out");
      return;
    }
    say(draft.id ? "Saved." : "Posted.", draft.visible ? `/pics/${r.data.id}` : undefined);
    setView("list");
    setDraft(blank());
    window.scrollTo({ top: 0 });
    void reload();
  };

  const cancel = () => {
    if (dirty && !window.confirm(draft.id ? "Throw away your changes?" : "Throw away this post?")) return;
    setView("list");
    setDraft(blank());
    setNote(null);
    window.scrollTo({ top: 0 });
  };

  const toggleShown = async () => {
    if (!draft.id) return;
    const r = await pics.visibility(draft.id, !draft.visible);
    if (!r.ok) {
      say(why(r, "change that"), undefined, true);
      if (r.kind === "signed-out") setLink("out");
      return;
    }
    const visible = !draft.visible;
    setDraft((d) => ({ ...d, visible }));
    setSets((all) => all && all.map((x) => (x.id === draft.id ? { ...x, visible } : x)));
    say(visible ? "It's on the page again." : "Hidden. Only you can see it here.");
  };

  const remove = async () => {
    if (!draft.id) return;
    const r = await pics.remove(draft.id);
    if (!r.ok) {
      say(why(r, "delete it"), undefined, true);
      return;
    }
    setSets((all) => all && all.filter((x) => x.id !== draft.id));
    setView("list");
    setDraft(blank());
    window.scrollTo({ top: 0 });
    say("Deleted.");
  };

  const signOut = async () => {
    await api.signOut();
    markWriter(false);
    setLink("out");
    setSets(null);
    setDraft(blank());
    setView("list");
    setNote(null);
  };

  // Keys: Escape lets go of a photo, ⌘/Ctrl-Enter posts.
  useEffect(() => {
    if (view !== "post") return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setPicked(null);
      if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        void post();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  // Photos dropped anywhere on the page: onto a post being made, or into a new one.
  const dragProps = {
    onDragOver: (e: DragEvent) => {
      if (link !== "in" || !e.dataTransfer.types.includes("Files")) return;
      e.preventDefault();
      setDragging(true);
    },
    onDragLeave: (e: DragEvent) => {
      if (e.relatedTarget === null) setDragging(false);
    },
    onDrop: (e: DragEvent) => {
      if (link !== "in") return;
      e.preventDefault();
      setDragging(false);
      const files = filesOf(e.dataTransfer.files);
      if (view === "post") add(files, n);
      else newPost(files);
    },
  };

  const toast = note && (
    <p className="pw-note" role="status" aria-live="polite">
      {note.text}
      {note.href && (
        <>
          {" "}
          <a href={note.href}>See it</a>
        </>
      )}
    </p>
  );

  // --- Signed out --------------------------------------------------------------------------------------------------------

  if (link !== "in") {
    return (
      <main className="pw pw-gate">
        <h1 className="pw-title font-serif-ui">Pictures</h1>
        {link === "checking" && <p className="pw-quiet">One moment…</p>}
        {link === "offline" && <p className="pw-quiet">There’s no server to sign in to here.</p>}
        {link === "out" && (
          <form
            className="pw-gate-form"
            onSubmit={(e) => {
              e.preventDefault();
              void signIn();
            }}
          >
            <label className="pw-label" htmlFor="pics-pass">
              Password
            </label>
            <input
              id="pics-pass"
              className="pw-input"
              type="password"
              autoComplete="current-password"
              autoFocus
              value={pass}
              onChange={(e) => setPass(e.target.value)}
            />
            <button type="submit" className="pw-primary pw-wide" disabled={!pass || busy}>
              {busy ? "Signing in…" : "Sign in"}
            </button>
          </form>
        )}
        {toast}
      </main>
    );
  }

  // --- Your posts --------------------------------------------------------------------------------------------------------

  if (view === "list") {
    return (
      <main className={`pw${dragging ? " is-dragging" : ""}`} {...dragProps}>
        <header className="pw-head">
          <h1 className="pw-title font-serif-ui">Pictures</h1>
          <a className="pw-quiet-link" href="/pics">
            View page <span aria-hidden>↗</span>
          </a>
        </header>
        <label className="pw-primary pw-wide pw-new">
          <span aria-hidden>+</span> New post
          <input
            type="file"
            accept="image/*"
            multiple
            className="sr-only"
            onClick={(e) => {
              // Pick photos straight away; a post of words only starts from the empty post's own button.
              e.currentTarget.value = "";
            }}
            onChange={(e) => newPost(filesOf(e.target.files))}
          />
        </label>
        <button type="button" className="pw-text-btn pw-words-only" onClick={() => newPost()}>
          or write words only
        </button>
        {toast}
        <section aria-label="Your posts" className="pw-list">
          {sets === null && <p className="pw-quiet">Loading…</p>}
          {sets?.length === 0 && <p className="pw-quiet">No posts yet.</p>}
          {sets?.map((s) => (
            <button key={s.id} type="button" className={`pw-row${s.visible ? "" : " is-hidden"}`} onClick={() => open(s)}>
              <span className="pw-row-thumb" aria-hidden>
                {s.items[0] ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={FILE + s.items[0].thumb} alt="" loading="lazy" />
                ) : (
                  <span>Aa</span>
                )}
              </span>
              <span className="pw-row-text">
                <span className={`pw-row-words${s.caption ? "" : " is-empty"}`}>{s.caption || "No words"}</span>
                <span className="pw-row-meta">
                  {longDate(s.date)}
                  {s.items.length > 0 && <> · {photos(s.items.length)}</>}
                  {!s.visible && <span className="pw-tag">Hidden</span>}
                </span>
              </span>
              <span className="pw-row-go" aria-hidden>
                ›
              </span>
            </button>
          ))}
        </section>
        <button type="button" className="pw-text-btn pw-signout" onClick={() => void signOut()}>
          Sign out
        </button>
      </main>
    );
  }

  // --- A post ------------------------------------------------------------------------------------------------------------

  const status = waiting ? `Uploading ${n - waiting} of ${n}…` : failed ? "A photo didn't upload" : "";
  const sel = at >= 0 ? draft.items[at] : null;
  const where = at >= 0 ? place(at) : null;
  /** Where each row starts, by photo. */
  const starts = sizes.map((_, r) => sizes.slice(0, r).reduce((a, b) => a + b, 0));

  return (
    <main className={`pw pw-post${sel ? " has-bar" : ""}${dragging ? " is-dragging" : ""}`} {...dragProps}>
      <header className="pw-bar">
        <button type="button" className="pw-text-btn" onClick={cancel}>
          Cancel
        </button>
        <p className="pw-bar-title">
          {draft.id ? "Edit post" : "New post"}
          {status && <span className="pw-bar-status">{status}</span>}
        </p>
        <button type="button" className="pw-primary pw-small" disabled={!ready} onClick={() => void post()}>
          {busy ? (draft.id ? "Saving…" : "Posting…") : draft.id ? "Save" : "Post"}
        </button>
      </header>
      {toast}

      {n === 0 ? (
        <label className="pw-drop">
          <span className="pw-drop-big">Add photos</span>
          <span className="pw-drop-small">Choose from your library, or drop them here</span>
          <input type="file" accept="image/*" multiple className="sr-only" onChange={(e) => add(filesOf(e.target.files), n)} />
        </label>
      ) : (
        <>
          <div className="pw-grid" onClick={(e) => e.target === e.currentTarget && setPicked(null)}>
            {sizes.map((size, r) => {
              const first = starts[r];
              const row = draft.items.slice(first, first + size);
              return (
                <div key={r} className="pw-grid-row">
                  {row.map((p, k) => {
                    const i = first + k;
                    const w = p.w || 4;
                    const h = p.h || 3;
                    return (
                      <button
                        key={p.key}
                        type="button"
                        className={`pw-cell${p.key === picked ? " is-picked" : ""} is-${p.state}`}
                        style={{ flexGrow: Math.max(1, Math.round((w / h) * 1000)) }}
                        aria-label={`Photo ${i + 1}`}
                        aria-pressed={p.key === picked}
                        onClick={() => setPicked(p.key === picked ? null : p.key)}
                      >
                        {p.src ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img src={p.src} alt="" style={{ aspectRatio: `${w}/${h}` }} />
                        ) : (
                          <span className="pw-cell-wait" style={{ aspectRatio: `${w}/${h}` }} />
                        )}
                        <span className="pw-cell-n">{i + 1}</span>
                        {(p.state === "prep" || p.state === "up") && <span className="pw-cell-state">Uploading…</span>}
                        {p.state === "fail" && <span className="pw-cell-state">Didn’t upload. Tap, then Remove.</span>}
                      </button>
                    );
                  })}
                </div>
              );
            })}
          </div>
          <p className="pw-hint">Tap a photo to move it, change its row, or remove it.</p>
          <label className="pw-secondary pw-wide">
            <span aria-hidden>+</span> Add more photos
            <input type="file" accept="image/*" multiple className="sr-only" onChange={(e) => add(filesOf(e.target.files), n)} />
          </label>
        </>
      )}

      <div className="pw-field">
        <label className="pw-label" htmlFor="pics-caption">
          Words <span className="pw-label-aside">optional</span>
        </label>
        <textarea
          id="pics-caption"
          className="pw-input pw-text"
          rows={2}
          maxLength={MAX_CAPTION}
          placeholder="A line about it"
          value={draft.caption}
          onChange={(e) => setDraft((d) => ({ ...d, caption: e.target.value }))}
        />
      </div>

      <div className="pw-field">
        <label className="pw-label" htmlFor="pics-date">
          Date <span className="pw-label-aside">newest is on top</span>
        </label>
        <input
          id="pics-date"
          className="pw-input"
          type="date"
          value={draft.date}
          onChange={(e) => e.target.value && setDraft((d) => ({ ...d, date: e.target.value }))}
        />
      </div>

      {draft.id && (
        <section className="pw-danger" aria-label="This post">
          <div className="pw-danger-row">
            <span>
              {draft.visible ? "On the page." : "Hidden from the page."}
              <span className="pw-quiet-inline">{draft.visible ? " Anyone with the address can see it." : " Only you can see it here."}</span>
            </span>
            <button type="button" className="pw-secondary" onClick={() => void toggleShown()}>
              {draft.visible ? "Hide" : "Show"}
            </button>
          </div>
          <div className="pw-danger-row">
            {asking ? (
              <>
                <span>Delete this post for good?</span>
                <span className="pw-pair">
                  <button type="button" className="pw-secondary" onClick={() => setAsking(false)}>
                    Keep
                  </button>
                  <button type="button" className="pw-primary pw-small" onClick={() => void remove()}>
                    Delete
                  </button>
                </span>
              </>
            ) : (
              <>
                <span>Delete post</span>
                <button type="button" className="pw-secondary" onClick={() => setAsking(true)}>
                  Delete…
                </button>
              </>
            )}
          </div>
        </section>
      )}

      {sel && where && (
        <div className="pw-tools" role="toolbar" aria-label={`Photo ${at + 1} of ${n}`}>
          <p className="pw-tools-title">
            Photo {at + 1} of {n}
            <button type="button" className="pw-text-btn" onClick={() => setPicked(null)}>
              Done
            </button>
          </p>
          <div className="pw-tools-row">
            <button type="button" className="pw-tool" disabled={at === 0} onClick={() => move(at, -1)}>
              <span aria-hidden>←</span> Earlier
            </button>
            <button type="button" className="pw-tool" disabled={at === n - 1} onClick={() => move(at, 1)}>
              Later <span aria-hidden>→</span>
            </button>
            {at > 0 && (
              <button
                type="button"
                className="pw-tool"
                disabled={where.first && !canJoin(at)}
                onClick={() => seam(at)}
                title={where.first && !canJoin(at) ? "That row is full (3 at most)" : undefined}
              >
                {where.first ? "Beside previous" : "Start new row"}
              </button>
            )}
            <button type="button" className="pw-tool pw-tool-out" onClick={() => drop(at)}>
              Remove
            </button>
          </div>
        </div>
      )}
    </main>
  );
}
