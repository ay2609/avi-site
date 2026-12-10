"use client";

import "./editor.css";

import { EditorView } from "@codemirror/view";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { HIT, LABEL } from "@/components/furniture";
import Post from "@/components/log/Post";
import { docToParts, formatDate, isValidSlug, today, wordCount } from "@/lib/log/format";
import { renderMarkdown } from "@/lib/log/markdown";

import { api } from "./api";
import { centerCaret, createState, placePicture, resolvePicture, setModes } from "./codemirror";
import { preparePicture } from "./images";
import Menu from "./Menu";
import { loadPosts } from "./posts";
import PublishPanel, { type Pub } from "./PublishPanel";
import {
  type Draft,
  type Listing,
  type Prefs,
  blankDraft,
  dekOf,
  getCurrent,
  isBlank,
  isEdited,
  listLocal,
  loadDraft,
  loadPrefs,
  removeDraft,
  saveDraft,
  savePrefs,
  setCurrent,
} from "./store";
import { type Snapshot, Sync } from "./sync";

/**
 * The editor at /log/write: a page with nothing on it but your words. The
 * writing is CodeMirror (codemirror.ts); everything else — the status line at
 * the bottom left, the Menu word at the top right — fades while you type and
 * comes back when the mouse moves, a finger lands or you pause. Esc opens the
 * menu (Menu.tsx), where drafts, preview, publishing and settings live.
 *
 * Every change is written to this device within a third of a second
 * (store.ts), so a reload, a crash or no network loses nothing; when signed in
 * it also goes to the server a moment after you stop (sync.ts).
 *
 * Shortcuts (⌘, or Ctrl): B bold, I italic, K link, S save now, P preview,
 * ⇧N new draft, Esc menu.
 */

const IDLE_MS = 3500;
const SAVE_LOCAL_MS = 300;
const POLL_FIRST_MS = 5000;
const POLL_MS = 10000;

const NO_SNAPSHOT: Snapshot = { link: "unknown", tail: "saved", theirs: null };
const NO_SERVER = "No server here. Saved on this device.";

interface Info {
  published: Draft["published"];
  dek: string;
  /** The published text differs from this one. */
  edited: boolean;
}

const infoOf = (d: Draft): Info => ({ published: d.published, dek: dekOf(d), edited: isEdited(d) });

/**
 * A published draft that's up to date with the site gets the text it matches
 * written down (`pubDoc`), so "unpublished changes" later means exactly that:
 * the words differ from what's live, and typing something back out clears it.
 */
function settle(d: Draft): Draft {
  if (!d.published || d.pubDoc !== undefined || isEdited(d)) return d;
  const next = { ...d, pubDoc: d.doc };
  saveDraft(next);
  return next;
}

export default function Editor() {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const sync = useRef<Sync | null>(null);
  const id = useRef("");
  const doc = useRef("# ");
  const prefsRef = useRef<Prefs>({ typewriter: true, focus: false });
  const snapRef = useRef<Snapshot>(NO_SNAPSHOT);
  const timers = useRef<{ save?: number; idle?: number; flash?: number; poll?: number }>({});
  const uploads = useRef(new Set<string>());
  const onDoc = useRef<() => void>(() => {});
  const onFiles = useRef<(files: File[], at: number | null) => boolean>(() => false);
  const onSnap = useRef<(s: Snapshot) => void>(() => {});
  const openPostRef = useRef<(slug: string) => Promise<string | null>>(async () => null);
  /** A post to open the moment we're signed in (from ?edit=, or a click in the menu while signed out). */
  const wantSlug = useRef<string | null>(null);
  const latest = useRef({ menu: false, panel: false, mode: "write" as "write" | "preview" });

  const [ready, setReady] = useState(false);
  const [quiet, setQuiet] = useState(false);
  const [menu, setMenu] = useState(false);
  const [panel, setPanel] = useState(false);
  const [mode, setMode] = useState<"write" | "preview">("write");
  const [prefs, setPrefs] = useState<Prefs>(prefsRef.current);
  const [snap, setSnap] = useState<Snapshot>(NO_SNAPSHOT);
  const [words, setWords] = useState(0);
  const [title, setTitle] = useState("");
  const [info, setInfo] = useState<Info>({ published: null, dek: "", edited: false });
  const [note, setNote] = useState<string | null>(null);
  const [wantTitle, setWantTitle] = useState<string | null>(null);
  const [pub, setPub] = useState<Pub>({ phase: "idle" });
  const [mac, setMac] = useState(true);
  const [previewDoc, setPreviewDoc] = useState("");

  useEffect(() => {
    latest.current = { menu, panel, mode };
  });

  // --- Small helpers, all stable: they touch refs and setters only ------------------------------------------------

  const flash = useCallback((text: string, ms = 3500) => {
    setNote(text);
    window.clearTimeout(timers.current.flash);
    if (ms > 0) timers.current.flash = window.setTimeout(() => setNote(null), ms);
  }, []);

  const lookAt = useCallback((d: Draft) => {
    doc.current = d.doc;
    setWords(wordCount(d.doc));
    setTitle(docToParts(d.doc).title);
    setInfo(infoOf(d));
  }, []);

  /** Writes what's on the page to this device and tells the syncer. */
  const persist = useCallback(() => {
    window.clearTimeout(timers.current.save);
    const v = view.current;
    if (!v || !id.current) return;
    const text = v.state.doc.toString();
    const caret = v.state.selection.main.head;
    const old = loadDraft(id.current);
    if (!old && isBlank(text)) return;
    if (old && old.doc === text) {
      if (old.caret !== caret) saveDraft({ ...old, caret });
      return;
    }
    const d: Draft = { ...(old ?? blankDraft(id.current)), doc: text, updated: Date.now(), dirty: true, caret };
    saveDraft(d);
    sync.current?.touch();
    setInfo(infoOf(d));
  }, []);

  const persistSoon = useCallback(() => {
    window.clearTimeout(timers.current.save);
    timers.current.save = window.setTimeout(persist, SAVE_LOCAL_MS);
  }, [persist]);

  /** The chrome steps aside as soon as a key is pressed, and returns after a pause. */
  const hush = useCallback(() => {
    setQuiet(true);
    window.clearTimeout(timers.current.idle);
    timers.current.idle = window.setTimeout(() => setQuiet(false), IDLE_MS);
  }, []);

  const unhush = useCallback(() => {
    window.clearTimeout(timers.current.idle);
    setQuiet(false);
  }, []);

  /** An unwritten draft that never left this device isn't worth keeping. */
  const leave = useCallback(() => {
    persist();
    const d = loadDraft(id.current);
    if (d && isBlank(d.doc) && d.base === 0 && !d.published) removeDraft(d.id);
  }, [persist]);

  const focusWriting = useCallback(() => {
    requestAnimationFrame(() => view.current?.focus());
  }, []);

  // --- Opening and starting drafts ------------------------------------------------------------------------------------

  const open = useCallback(
    (d0: Draft) => {
      const v = view.current;
      if (!v) return;
      const d = settle(d0);
      id.current = d.id;
      setCurrent(d.id);
      v.setState(
        createState(d.doc, d.caret, prefsRef.current, {
          onDoc: () => onDoc.current(),
          onFiles: (files, at) => onFiles.current(files, at),
        }),
      );
      lookAt(d);
      setPub({ phase: "idle" });
      window.clearTimeout(timers.current.poll);
      sync.current?.attach(d.id);
      requestAnimationFrame(() => {
        v.scrollDOM.scrollTop = 0;
        centerCaret(v, prefsRef.current.typewriter);
      });
    },
    [lookAt],
  );
  const newDraft = useCallback(() => {
    leave();
    setMenu(false);
    setMode("write");
    if (!isBlank(doc.current)) open(blankDraft());
    focusWriting();
  }, [leave, open, focusWriting]);

  const openListing = useCallback(
    async (l: Listing) => {
      setMenu(false);
      setMode("write");
      focusWriting();
      if (l.id === id.current) return;
      leave();
      let d = loadDraft(l.id);
      if (!d || (!d.dirty && l.updated > d.base && l.updated > d.updated)) {
        const theirs = await sync.current?.fetch(l.id);
        if (theirs) {
          d = { ...(d ?? blankDraft(l.id)), doc: theirs.doc, updated: theirs.updated, base: theirs.updated, dirty: false, published: theirs.published };
          saveDraft(d);
        }
      }
      if (!d) return flash("Couldn't open that draft.");
      open(d);
    },
    [leave, open, flash, focusWriting],
  );

  /**
   * Opens a post that's on the site: its draft if this device or the server has one, else one made from the file in
   * the repo (the server reads it back). Resolves null once it's open; "sign-in" when it needs a session, or a line
   * to show.
   */
  const openPost = useCallback(
    async (slug: string): Promise<string | null> => {
      const mine = listLocal().find((l) => l.published?.slug === slug);
      if (mine) {
        await openListing(mine);
        return null;
      }
      const link = snapRef.current.link;
      if (link === "out") return "sign-in";
      if (link === "offline") return NO_SERVER;
      const r = await api.importPost(slug);
      if (!r.ok) {
        return r.kind === "signed-out" ? "sign-in"
          : r.kind === "offline" ? NO_SERVER
          : r.status === 404 ? "That post isn't in the repo any more."
          : "Couldn't open that post.";
      }
      const t = r.data.draft;
      leave();
      const had = loadDraft(t.id);
      const keep = had && (had.dirty || had.base >= t.updated);
      const d: Draft = keep
        ? { ...had, published: t.published }
        : {
            id: t.id,
            doc: t.doc,
            updated: t.updated,
            base: t.updated,
            dirty: false,
            published: t.published,
            // A post you've come to change opens from the top, the caret at the end of its title.
            caret: Math.max(2, t.doc.indexOf("\n")),
          };
      saveDraft(d);
      setMenu(false);
      setMode("write");
      open(d);
      focusWriting();
      return null;
    },
    [openListing, leave, open, focusWriting],
  );
  useEffect(() => {
    openPostRef.current = openPost;
  }, [openPost]);

  /** The menu's click on a post with no draft here; signed out, it waits for the sign-in and says so. */
  const editPost = useCallback(
    async (slug: string, title: string): Promise<string | null> => {
      const msg = await openPost(slug);
      if (msg === "sign-in") {
        wantSlug.current = slug;
        setWantTitle(title);
        return null;
      }
      return msg;
    },
    [openPost],
  );

  const deleteCurrent = useCallback(async () => {
    const was = id.current;
    if (snapRef.current.link === "in") {
      const r = await api.remove(was);
      if (!r.ok && r.kind === "conflict") return flash("Unpublish it first.");
    }
    removeDraft(was);
    const next = listLocal()[0];
    setMenu(false);
    open((next && loadDraft(next.id)) || blankDraft());
    focusWriting();
  }, [open, flash, focusWriting]);

  // --- Pictures -----------------------------------------------------------------------------------------------------------

  useEffect(() => {
    onFiles.current = (files, at) => {
      const v = view.current;
      if (!v) return false;
      if (snapRef.current.link !== "in") {
        flash("Sign in to add pictures");
        return true;
      }
      void (async () => {
        for (const file of files) {
          let n = 1;
          while (uploads.current.has(`![Uploading${n > 1 ? ` ${n}` : ""}…]()`)) n++;
          const holder = `![Uploading${n > 1 ? ` ${n}` : ""}…]()`;
          uploads.current.add(holder);
          placePicture(v, holder, at);
          flash("Uploading…", 0);
          try {
            const r = await api.media(await preparePicture(file));
            if (r.ok) {
              resolvePicture(v, holder, `![](${r.data.url})`);
              flash("Picture added");
            } else {
              resolvePicture(v, holder, "");
              flash(
                r.kind === "signed-out" ? "Signed out. Sign in to add pictures."
                : r.kind === "too-big" ? "That picture is too big."
                : r.kind === "offline" ? "Couldn't reach the server."
                : "Couldn't add that picture.",
              );
            }
          } catch {
            resolvePicture(v, holder, "");
            flash("Couldn't read that picture.");
          }
          uploads.current.delete(holder);
          at = null;
        }
      })();
      return true;
    };
  }, [flash]);

  // --- Publishing ------------------------------------------------------------------------------------------------------------

  const watchBuild = useCallback((sha: string, slug: string) => {
    window.clearTimeout(timers.current.poll);
    let tries = 0;
    const tick = async () => {
      const r = await api.deploy(sha);
      if (r.ok && r.data.state === "live") return setPub({ phase: "live", slug });
      if (r.ok && r.data.state === "failed") return setPub({ phase: "failed", slug });
      if (++tries < 90) timers.current.poll = window.setTimeout(tick, POLL_MS);
    };
    timers.current.poll = window.setTimeout(tick, POLL_FIRST_MS);
  }, []);

  const publish = useCallback(
    async (post: { slug: string; date: string; dek: string }) => {
      const s = sync.current;
      if (!s) return;
      setPub({ phase: "publishing" });
      persist();
      const saved = await s.flush();
      if (!saved) {
        const { link, tail } = snapRef.current;
        return setPub({
          phase: "error",
          message:
            tail === "conflict" ? "Another device changed this draft. Choose a side first."
            : link === "out" ? "Signed out. Sign in from the menu, then publish."
            : link === "offline" ? "No server to publish to from here. The draft is safe on this device."
            : "Couldn't save the draft to the server. Try again.",
        });
      }
      const r = await api.publish(id.current, { slug: post.slug, date: post.date, ...(post.dek ? { dek: post.dek } : {}) });
      if (!r.ok) {
        return setPub({
          phase: "error",
          message:
            r.error === "slug-taken" ? "That address belongs to another post."
            : r.error === "empty-title" ? "Give it a title first."
            : r.error === "bad-slug" ? "That address isn't allowed."
            : r.error === "missing-media" ? `A picture is missing from the server (${r.detail ?? "unknown"}).`
            : r.kind === "signed-out" ? "Signed out. Sign in from the menu."
            : r.kind === "offline" ? "Couldn't reach the server."
            : `The server said no${r.detail ? `: ${r.detail}` : r.error ? ` (${r.error})` : ""}.`,
        });
      }
      const d = loadDraft(id.current);
      if (d) {
        const next: Draft = {
          ...d,
          dek: post.dek,
          pubDoc: d.doc,
          published: { slug: post.slug, date: post.date, dek: post.dek, commit: r.data.commit, at: Date.now() },
        };
        saveDraft(next);
        lookAt(next);
      }
      await s.refresh(id.current);
      setPub({ phase: "committed", slug: post.slug });
      watchBuild(r.data.commit, post.slug);
    },
    [persist, lookAt, watchBuild],
  );

  const unpublish = useCallback(async () => {
    const r = await api.unpublish(id.current);
    if (!r.ok) return flash(r.kind === "offline" ? "Couldn't reach the server." : "Couldn't take it down.");
    const d = loadDraft(id.current);
    if (d) {
      const next: Draft = { ...d, published: null, pubDoc: undefined };
      saveDraft(next);
      lookAt(next);
    }
    await sync.current?.refresh(id.current);
    setMenu(false);
    flash("Taken down. The log rebuilds in a minute.");
  }, [flash, lookAt]);

  // --- Sign in, conflicts, settings --------------------------------------------------------------------------------------

  const signIn = useCallback(async (passphrase: string): Promise<string | null> => {
    const r = await sync.current?.signIn(passphrase);
    return r === "ok" ? null
      : r === "rate" ? "Too many tries. Wait a while."
      : r === "offline" ? "No server here. Saved on this device."
      : "That isn't it.";
  }, []);

  const loadServerList = useCallback(() => sync.current?.list() ?? Promise.resolve(null), []);

  const takeTheirs = useCallback(() => {
    const t = sync.current?.takeTheirs();
    const d = t && loadDraft(t.id);
    if (d) open(d);
    focusWriting();
  }, [open, focusWriting]);

  const keepMine = useCallback(() => {
    sync.current?.keepMine();
    focusWriting();
  }, [focusWriting]);

  const changePrefs = useCallback((next: Prefs) => {
    prefsRef.current = next;
    setPrefs(next);
    savePrefs(next);
    if (view.current) setModes(view.current, next);
  }, []);

  const toggleMenu = useCallback((to?: boolean) => {
    const on = to ?? !latest.current.menu;
    setMenu(on);
    if (!on) {
      wantSlug.current = null;
      setWantTitle(null);
    }
    if (on) setPanel(false);
    else if (latest.current.mode === "write") focusWriting();
  }, [focusWriting]);

  const togglePreview = useCallback(() => {
    persist();
    setMenu(false);
    setPanel(false);
    const next = latest.current.mode === "write" ? "preview" : "write";
    if (next === "preview") setPreviewDoc(doc.current);
    setMode(next);
    if (next === "write") focusWriting();
  }, [persist, focusWriting]);

  // --- Start up ----------------------------------------------------------------------------------------------------------------

  useEffect(() => {
    const el = host.current;
    if (!el) return;
    document.documentElement.classList.add("ed-lock");
    setMac(/Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent));

    const prefs0 = loadPrefs();
    prefsRef.current = prefs0;
    setPrefs(prefs0);

    // Signed in while a post was waiting: open it. (From /log/write?edit=<slug>, or a click in the menu signed out.)
    onSnap.current = (next) => {
      const slug = wantSlug.current;
      if (next.link !== "in" || !slug) return;
      wantSlug.current = null;
      setWantTitle(null);
      void openPostRef.current(slug).then((msg) => msg && msg !== "sign-in" && flash(msg));
    };

    onDoc.current = () => {
      const v = view.current;
      if (!v) return;
      const text = v.state.doc.toString();
      doc.current = text;
      setWords(wordCount(text));
      setTitle(docToParts(text).title);
      setPub((p) => (p.phase === "idle" || p.phase === "publishing" || p.phase === "committed" ? p : { phase: "idle" }));
      hush();
      persistSoon();
    };

    const s = new Sync((next) => {
      snapRef.current = next;
      setSnap(next);
      onSnap.current(next);
    });
    sync.current = s;

    const saved = getCurrent();
    const start0 =
      (saved && loadDraft(saved)) || (() => {
        const latest0 = listLocal()[0];
        return (latest0 && loadDraft(latest0.id)) || null;
      })() || blankDraft();
    const start = settle(start0);

    // /log/write?edit=<slug> is how the log's own pages send the writer to a post.
    const asked = new URLSearchParams(window.location.search).get("edit");
    const editSlug = asked && isValidSlug(asked) ? asked : null;
    if (editSlug) wantSlug.current = editSlug;
    let gone = false;
    const v = new EditorView({
      parent: el,
      state: createState(start.doc, start.caret, prefs0, {
        onDoc: () => onDoc.current(),
        onFiles: (files, at) => onFiles.current(files, at),
      }),
    });
    view.current = v;
    id.current = start.id;
    setCurrent(start.id);
    lookAt(start);
    s.attach(start.id);
    if (asked === null) void s.probe();
    else {
      void Promise.all([s.probe(), editSlug ? loadPosts() : Promise.resolve([])]).then(([, rows]) => {
        if (gone) return;
        window.history.replaceState(null, "", window.location.pathname);
        if (!editSlug) return;
        const link = snapRef.current.link;
        if (link === "in") return; // signing in already started opening it
        if (link === "out") {
          setWantTitle(rows.find((r) => r.slug === editSlug)?.title ?? editSlug);
          setMenu(true);
        } else {
          wantSlug.current = null;
          flash(NO_SERVER);
        }
      });
    }
    requestAnimationFrame(() => {
      centerCaret(v, prefs0.typewriter);
      v.focus();
      setReady(true);
    });

    // The window itself: shortcuts, and the chrome's coming and going.
    const onKey = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;
      const key = e.key.toLowerCase();
      if (e.key === "Escape") {
        e.preventDefault();
        if (latest.current.panel) setPanel(false);
        else toggleMenu();
      } else if (mod && !e.altKey && key === "p" && !e.shiftKey) {
        e.preventDefault();
        togglePreview();
      } else if (mod && !e.altKey && key === "s" && !e.shiftKey) {
        e.preventDefault();
        persist();
        void s.flush();
        flash("Saved");
      } else if (mod && e.shiftKey && key === "n") {
        e.preventDefault();
        newDraft();
      }
    };
    const onMove = (e: MouseEvent) => {
      if (e.movementX || e.movementY) unhush();
    };
    const onPoint = () => unhush();
    const away = () => {
      if (document.visibilityState === "hidden") persist();
    };
    const online = () => void s.probe();
    const vv = window.visualViewport;
    const frame = el.closest<HTMLElement>(".ed");
    const fit = () => {
      if (!vv || !frame) return;
      frame.style.setProperty("--vvh", `${vv.height}px`);
      frame.style.setProperty("--vvt", `${vv.offsetTop}px`);
      if (document.activeElement && el.contains(document.activeElement)) centerCaret(v, prefsRef.current.typewriter);
    };
    fit();

    // A long press on the log's "Log" label opens this page while the finger is still down; letting go then clicks
    // whatever sits under it here (a menu row, say). A click that no touch began on this page, in the first moments,
    // is that one: let it fall.
    const opened = performance.now();
    let pressedHere = false;
    const onPressed = () => {
      pressedHere = true;
    };
    const onStray = (e: MouseEvent) => {
      if (!pressedHere && e.detail > 0 && performance.now() - opened < 2500) {
        e.preventDefault();
        e.stopPropagation();
      }
      pressedHere = false;
    };

    window.addEventListener("pointerdown", onPressed, { capture: true, passive: true });
    window.addEventListener("click", onStray, true);
    window.addEventListener("keydown", onKey);
    window.addEventListener("mousemove", onMove, { passive: true });
    window.addEventListener("pointerdown", onPoint, { passive: true });
    window.addEventListener("touchstart", onPoint, { passive: true });
    window.addEventListener("pagehide", persist);
    window.addEventListener("online", online);
    document.addEventListener("visibilitychange", away);
    vv?.addEventListener("resize", fit);
    vv?.addEventListener("scroll", fit);

    const t = timers.current;
    return () => {
      gone = true;
      persist();
      s.forget();
      window.removeEventListener("pointerdown", onPressed, true);
      window.removeEventListener("click", onStray, true);
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("pointerdown", onPoint);
      window.removeEventListener("touchstart", onPoint);
      window.removeEventListener("pagehide", persist);
      window.removeEventListener("online", online);
      document.removeEventListener("visibilitychange", away);
      vv?.removeEventListener("resize", fit);
      vv?.removeEventListener("scroll", fit);
      Object.values(t).forEach((x) => window.clearTimeout(x));
      v.destroy();
      view.current = null;
      document.documentElement.classList.remove("ed-lock");
    };
    // Set up once; everything it calls is a ref or a stable callback.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // --- What's shown ---------------------------------------------------------------------------------------------------------------

  const conflict = snap.tail === "conflict";
  const over = menu || panel;
  const showChrome = !quiet || over || conflict || !!note;

  // "Published Dec 10", with the year only once it isn't this one's; "· unpublished changes" once the text has moved on.
  const head = info.published
    ? `Published ${formatDate(info.published.date).replace(`, ${new Date().getFullYear()}`, "")}${info.edited ? " · unpublished changes" : ""}`
    : "Draft";

  let tail: React.ReactNode;
  if (note) tail = note;
  else if (pub.phase === "publishing") tail = "Publishing…";
  else if (pub.phase === "committed") tail = "Committed — building…";
  else if (pub.phase === "live") {
    tail = (
      <>
        <span className="text-bone">Live ●</span>{" "}
        <a href={`/log/${pub.slug}`} target="_blank" rel="noopener noreferrer" className="text-bone underline decoration-dashed decoration-dim underline-offset-[0.22em] hover:decoration-bone">
          /log/{pub.slug}
        </a>
      </>
    );
  } else if (pub.phase === "failed") tail = "Build failed";
  else if (conflict) {
    tail = (
      <>
        Changed on another device —{" "}
        <button type="button" onClick={takeTheirs} className={`${HIT} cursor-pointer text-bone underline decoration-dashed decoration-dim underline-offset-[0.22em] hover:decoration-bone`}>
          Load theirs
        </button>
        {" · "}
        <button type="button" onClick={keepMine} className={`${HIT} cursor-pointer text-bone underline decoration-dashed decoration-dim underline-offset-[0.22em] hover:decoration-bone`}>
          Keep mine
        </button>
      </>
    );
  } else if (snap.link === "in") tail = snap.tail === "saved" ? "Saved" : "Saving…";
  else if (snap.link === "offline") tail = "Offline — saved on this device";
  else tail = "Saved on this device";

  const parts = useMemo(() => docToParts(previewDoc), [previewDoc]);
  const html = useMemo(() => renderMarkdown(parts.body, { endMark: true }), [parts]);

  return (
    <div className="ed" data-quiet={ready && !showChrome} data-over={over}>
      <div className="ed-stage" style={mode === "preview" ? { visibility: "hidden" } : undefined}>
        <div ref={host} className="h-full" />
      </div>

      {mode === "preview" && (
        <div className="ed-sheet" tabIndex={-1} aria-label="Preview" style={over ? { visibility: "hidden" } : undefined}>
          <div className="ed-column">
            <Post
              slug="preview"
              meta={{ title: parts.title || "Untitled", date: info.published?.date ?? today(), ...(info.dek ? { dek: info.dek } : {}) }}
              html={html}
            />
          </div>
        </div>
      )}

      {menu && (
        <Menu
          current={id.current}
          published={info.published}
          previewing={mode === "preview"}
          hasTitle={!!title}
          prefs={prefs}
          link={snap.link}
          mac={mac}
          want={wantTitle}
          loadServerList={loadServerList}
          onNew={newDraft}
          onOpen={openListing}
          onEditPost={editPost}
          onPreview={togglePreview}
          onPublish={() => {
            setMenu(false);
            setPanel(true);
            // A finished publish is over; opening the panel again (to move the post, say) starts a new one.
            if (pub.phase === "error" || pub.phase === "live") setPub({ phase: "idle" });
          }}
          onUnpublish={unpublish}
          onDelete={deleteCurrent}
          onPrefs={changePrefs}
          onSignIn={signIn}
          onSignOut={() => void sync.current?.signOut()}
        />
      )}

      {panel && (
        <PublishPanel
          title={title}
          published={info.published}
          dek={info.dek}
          pub={pub}
          onSubmit={publish}
          onClose={() => {
            setPanel(false);
            if (pub.phase === "error" || pub.phase === "failed") setPub({ phase: "idle" });
            if (mode === "write") focusWriting();
          }}
        />
      )}

      <div className={`ed-chrome ed-status ${LABEL}`} style={ready ? undefined : { opacity: 0 }}>
        {head} <span aria-hidden>·</span> {words} {words === 1 ? "word" : "words"} <span aria-hidden>·</span> {tail}
      </div>

      <div className="ed-chrome ed-top" style={ready ? undefined : { opacity: 0 }}>
        <button
          type="button"
          onClick={() => toggleMenu()}
          aria-expanded={menu}
          className={`${LABEL} ${HIT} cursor-pointer transition-colors hover:text-bone`}
        >
          {menu ? "Close" : "Menu"} <span className="ed-key opacity-60 pointer-coarse:hidden">Esc</span>
        </button>
      </div>
    </div>
  );
}
