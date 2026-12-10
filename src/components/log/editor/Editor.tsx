"use client";

import "./editor.css";

import { EditorView } from "@codemirror/view";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { HIT, LABEL } from "@/components/furniture";
import Post from "@/components/log/Post";
import { docToParts, formatDate, isValidSlug, serializePost, today, wordCount } from "@/lib/log/format";
import { renderMarkdown } from "@/lib/log/markdown";

import { api } from "./api";
import { centerCaret, createState, placePicture, resolvePicture, setModes } from "./codemirror";
import { preparePicture } from "./images";
import Menu, { type Flight } from "./Menu";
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
import { type ZipFile, zip } from "./zip";

/**
 * The editor at /log/write: a page with nothing on it but your words. The
 * writing is CodeMirror (codemirror.ts); everything else — the status line at
 * the bottom left, the Menu word at the top right — fades while you type and
 * comes back when the mouse moves, a finger lands or you pause. Esc opens the
 * menu (Menu.tsx), where drafts, preview, publishing and settings live.
 *
 * Every change is written to this device within a third of a second
 * (store.ts), so a reload, a crash or no network loses nothing; when signed in
 * it also goes to the server under a second after you stop (sync.ts), and
 * publishing, hiding and showing take effect on the log as the server answers.
 *
 * Shortcuts (⌘, or Ctrl): B bold, I italic, K link, S save now, P preview,
 * ⇧N new draft, Esc menu.
 */

const IDLE_MS = 3500;
const SAVE_LOCAL_MS = 300;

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
  const timers = useRef<{ save?: number; idle?: number; flash?: number }>({});
  const uploads = useRef(new Set<string>());
  /** Posts whose box is on its way to the server, by address. */
  const rowBusy = useRef(new Set<string>());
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
  const [flights, setFlights] = useState<Record<string, Flight>>({});
  const [listVersion, setListVersion] = useState(0);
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
      // Hiding or showing a post changes nothing in its text: what the server says of it wins.
      if (l.published && d.published) {
        const published = { ...d.published, ...l.published };
        if (!l.published.hidden) delete published.hidden;
        d = { ...d, published };
        saveDraft(d);
      }
      open(d);
    },
    [leave, open, flash, focusWriting],
  );

  /**
   * Opens a post that's on the site: its draft, from this device or the server's list. Resolves null once it's open;
   * "sign-in" when it needs a session, or a line to show.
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
      const all = await sync.current?.list();
      if (!all) return snapRef.current.link === "out" ? "sign-in" : NO_SERVER;
      const found = all.find((l) => l.published?.slug === slug);
      if (!found) return "That post isn't here any more.";
      await openListing(found);
      return null;
    },
    [openListing],
  );
  useEffect(() => {
    openPostRef.current = openPost;
  }, [openPost]);

  const deleteCurrent = useCallback(async () => {
    const was = id.current;
    if (snapRef.current.link === "in") {
      const r = await api.remove(was);
      if (!r.ok && r.kind === "conflict") return flash("Hide it first.");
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
      // Every placeholder goes in at once, in order, so the page shows where each picture will be; the uploads then
      // run side by side and each swaps its own placeholder for the address the server gives.
      const jobs = files.map((file) => {
        let n = 1;
        while (uploads.current.has(`![Uploading${n > 1 ? ` ${n}` : ""}…]()`)) n++;
        const holder = `![Uploading${n > 1 ? ` ${n}` : ""}…]()`;
        uploads.current.add(holder);
        placePicture(v, holder, at);
        at = null;
        return { file, holder };
      });
      flash("Uploading…", 0);
      void Promise.all(
        jobs.map(async ({ file, holder }): Promise<string | null> => {
          let problem: string | null = null;
          try {
            const r = await api.media(await preparePicture(file));
            if (r.ok) {
              resolvePicture(v, holder, `![](${r.data.url})`);
              uploads.current.delete(holder);
              return null;
            }
            problem =
              r.error === "has-metadata" ? "That picture still carries camera or location data, so it wasn't added."
              : r.kind === "signed-out" ? "Signed out. Sign in to add pictures."
              : r.kind === "too-big" ? "That picture is too big."
              : r.kind === "offline" ? "Couldn't reach the server, so a picture wasn't added."
              : "Couldn't add that picture.";
          } catch {
            problem = "Couldn't read that picture.";
          }
          resolvePicture(v, holder, "");
          uploads.current.delete(holder);
          return problem;
        }),
      ).then((problems) => {
        const bad = problems.find((x) => x);
        if (bad) flash(bad, 9000);
        else flash(files.length > 1 ? "Pictures added" : "Picture added");
      });
      return true;
    };
  }, [flash]);

  // --- Publishing ------------------------------------------------------------------------------------------------------------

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
            : r.error === "missing-media" ? "A picture in the text isn't on the server. Take it out or add it again."
            : r.kind === "signed-out" ? "Signed out. Sign in from the menu."
            : r.kind === "offline" ? "Couldn't reach the server."
            : `The server said no${r.error ? ` (${r.error})` : ""}.`,
        });
      }
      const d = loadDraft(id.current);
      if (d) {
        const next: Draft = {
          ...d,
          dek: post.dek,
          pubDoc: d.doc,
          published: r.data.published ?? { slug: post.slug, date: post.date, dek: post.dek, at: Date.now() },
        };
        saveDraft(next);
        lookAt(next);
      }
      await s.refresh(id.current);
      setListVersion((v) => v + 1);
      setPub({ phase: "live", slug: post.slug });
    },
    [persist, lookAt],
  );

  /** A post's box while its tick is on its way to the server. */
  const setFlight = useCallback((slug: string, flight: Flight | null) => {
    setFlights((all) => {
      const next = { ...all };
      if (flight) next[slug] = flight;
      else delete next[slug];
      return next;
    });
  }, []);

  /**
   * The box beside a post on the log: hide it or show it again. It's live as the server answers. Resolves null
   * once it's done, or a line for the menu to show.
   */
  const setVisible = useCallback(
    async (slug: string, title: string, draftId: string, visible: boolean): Promise<string | null> => {
      if (rowBusy.current.has(slug)) return null;
      const link = snapRef.current.link;
      if (link === "out") return "Sign in to hide or show posts.";
      if (link === "offline") return NO_SERVER;
      const verb = visible ? "show" : "hide";
      // Taken before the first await, so a second tick can't get in while the first is on its way.
      rowBusy.current.add(slug);
      setFlight(slug, { visible });
      const r = await api.visibility(draftId, visible);
      rowBusy.current.delete(slug);
      setFlight(slug, null);
      if (!r.ok) {
        if (r.error === "already-hidden" || r.error === "already-visible") setListVersion((v) => v + 1);
        return (
          r.error === "already-hidden" ? "It was already hidden."
          : r.error === "already-visible" ? "It was already on the log."
          : r.error === "slug-taken" ? "That address belongs to another post now."
          : r.kind === "signed-out" ? "Signed out. Sign in from the menu."
          : r.kind === "offline" ? "Couldn't reach the server."
          : `Couldn't ${verb} ${title}.`
        );
      }

      // This device's copy of the draft, if it has one, follows; so does the status line when it's the open one.
      const d = loadDraft(draftId);
      if (d?.published) {
        const published = { ...d.published };
        if (visible) delete published.hidden;
        else published.hidden = true;
        const next: Draft = { ...d, published };
        saveDraft(next);
        if (draftId === id.current) lookAt(next);
      }
      setListVersion((v) => v + 1);
      return null;
    },
    [setFlight, lookAt],
  );

  // --- Sign in, conflicts, settings --------------------------------------------------------------------------------------

  const signIn = useCallback(async (passphrase: string): Promise<string | null> => {
    const r = await sync.current?.signIn(passphrase);
    return r === "ok" ? null
      : r === "rate" ? "Too many tries. Wait a while."
      : r === "offline" ? "No server here. Saved on this device."
      : "That isn't it.";
  }, []);

  const loadServerList = useCallback(() => sync.current?.list() ?? Promise.resolve(null), []);

  const takeTheirs = useCallback(async () => {
    const t = await sync.current?.takeTheirs();
    const d = t && loadDraft(t.id);
    if (d) {
      open(d);
      flash("Your text is kept in Versions");
    } else flash("Couldn't set your text aside, so nothing was changed. Try again.");
    focusWriting();
  }, [open, focusWriting, flash]);

  const keepMine = useCallback(() => {
    sync.current?.keepMine();
    focusWriting();
  }, [focusWriting]);

  const loadVersions = useCallback(async () => {
    const r = await api.versions(id.current);
    return r.ok ? r.data : r.status === 404 ? [] : null;
  }, []);

  const loadDevices = useCallback(() => sync.current?.devices() ?? Promise.resolve(null), []);

  /** Brings an old version back as the open draft; the text it replaces is kept as a version by the server. */
  const restore = useCallback(
    async (version: number): Promise<string | null> => {
      persist();
      if (!(await sync.current?.flush())) return "Couldn't save the draft first, so nothing was restored.";
      const r = await api.restore(id.current, version);
      if (!r.ok) return "Couldn't restore that version.";
      const t = r.data.draft;
      const d: Draft = {
        ...(loadDraft(id.current) ?? blankDraft(id.current)),
        doc: t.doc,
        updated: Date.now(),
        base: t.updated,
        dirty: false,
        published: t.published,
        caret: Math.max(2, t.doc.indexOf("\n")),
      };
      saveDraft(d);
      setMenu(false);
      setMode("write");
      open(d);
      focusWriting();
      flash("Restored. The text it replaced is in Versions");
      return null;
    },
    [persist, open, flash, focusWriting],
  );

  /** Everything on the server as one zip, built here: the posts, the drafts, every version, the pictures, log.json. */
  const exportAll = useCallback(async (): Promise<string | null> => {
    const r = await api.everything();
    if (!r.ok) return r.kind === "signed-out" ? "Signed out. Sign in from the menu." : "Couldn't reach the server.";
    const all = r.data;
    const text = new TextEncoder();
    const files: ZipFile[] = [];
    for (const p of all.posts) {
      const meta = { title: p.title, date: p.date, ...(p.dek ? { dek: p.dek } : {}) };
      files.push({ name: `posts/${p.slug}.md`, data: text.encode(serializePost(meta, p.body)) });
    }
    for (const d of all.drafts) files.push({ name: `drafts/${d.id}.md`, data: text.encode(d.doc), time: d.updated });
    const seen = new Set<string>();
    for (const v of all.versions) {
      let name = `versions/${v.draft_id}/${v.created}-${v.reason}.md`;
      if (seen.has(name)) name = `versions/${v.draft_id}/${v.created}-${v.reason}-${v.id}.md`;
      seen.add(name);
      files.push({ name, data: text.encode(v.doc), time: v.created });
    }
    let missed = 0;
    const queue = [...all.media];
    await Promise.all(
      Array.from({ length: 6 }, async () => {
        for (let m = queue.shift(); m; m = queue.shift()) {
          try {
            const res = await fetch(`/api/log/media/${m.id}.${m.ext}`, { credentials: "same-origin" });
            if (!res.ok) throw new Error();
            files.push({ name: `img/${m.id}.${m.ext}`, data: new Uint8Array(await res.arrayBuffer()), time: m.created });
          } catch {
            missed++;
          }
        }
      }),
    );
    files.push({ name: "log.json", data: text.encode(JSON.stringify(all, null, 2)) });
    const url = URL.createObjectURL(zip(files));
    const a = document.createElement("a");
    a.href = url;
    a.download = `log-${today()}.zip`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 60000);
    return missed ? `Exported, but ${missed} ${missed === 1 ? "picture" : "pictures"} couldn't be fetched.` : null;
  }, []);

  const signOutEverywhere = useCallback(async (): Promise<string | null> => {
    const ok = await sync.current?.signOutEverywhere();
    return ok ? null : "Couldn't sign out. Try again.";
  }, []);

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
      setPub((p) => (p.phase === "idle" || p.phase === "publishing" ? p : { phase: "idle" }));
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
      void s.probe().then(() => {
        if (gone) return;
        window.history.replaceState(null, "", window.location.pathname);
        if (!editSlug) return;
        const link = snapRef.current.link;
        if (link === "in") return; // signing in already started opening it
        if (link === "out") {
          setWantTitle(editSlug);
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
    // Hiding or leaving the page: this device first, then one last save to the server that outlives the page.
    const goingAway = () => {
      persist();
      s.leave();
    };
    const away = () => {
      if (document.visibilityState === "hidden") goingAway();
      else void s.probe(); // back: still signed in? (another device may have signed everything out)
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
      // A label hands its click on to its box as a second click: that one belongs to the click just let through.
      if (e.target instanceof HTMLInputElement) return;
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
    window.addEventListener("pagehide", goingAway);
    window.addEventListener("online", online);
    document.addEventListener("visibilitychange", away);
    vv?.addEventListener("resize", fit);
    vv?.addEventListener("scroll", fit);

    const t = timers.current;
    return () => {
      gone = true;
      goingAway();
      s.forget();
      window.removeEventListener("pointerdown", onPressed, true);
      window.removeEventListener("click", onStray, true);
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("pointerdown", onPoint);
      window.removeEventListener("touchstart", onPoint);
      window.removeEventListener("pagehide", goingAway);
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
  // A hidden post says so first: "Hidden · published Dec 10".
  const head = info.published
    ? `${info.published.hidden ? "Hidden · published" : "Published"} ${formatDate(info.published.date).replace(`, ${new Date().getFullYear()}`, "")}${info.edited ? " · unpublished changes" : ""}`
    : "Draft";

  let tail: React.ReactNode;
  if (note) tail = note;
  else if (pub.phase === "publishing") tail = "Publishing…";
  else if (pub.phase === "live") {
    tail = (
      <>
        <span className="text-bone">Live ●</span>{" "}
        <a href={`/log/${pub.slug}`} target="_blank" rel="noopener noreferrer" className="text-bone underline decoration-dashed decoration-dim underline-offset-[0.22em] hover:decoration-bone">
          /log/{pub.slug}
        </a>
      </>
    );
  } else if (conflict) {
    tail = (
      <>
        Changed on another device —{" "}
        <button type="button" onClick={() => void takeTheirs()} className={`${HIT} cursor-pointer text-bone underline decoration-dashed decoration-dim underline-offset-[0.22em] hover:decoration-bone`}>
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
          flights={flights}
          listVersion={listVersion}
          loadVersions={loadVersions}
          loadDevices={loadDevices}
          onNew={newDraft}
          onOpen={openListing}
          onPreview={togglePreview}
          onPublish={() => {
            setMenu(false);
            setPanel(true);
            // A finished publish is over; opening the panel again (to move the post, say) starts a new one.
            if (pub.phase === "error" || pub.phase === "live") setPub({ phase: "idle" });
          }}
          onVisible={setVisible}
          onRestore={restore}
          onExport={exportAll}
          onDelete={deleteCurrent}
          onPrefs={changePrefs}
          onSignIn={signIn}
          onSignOut={() => void sync.current?.signOut()}
          onSignOutEverywhere={signOutEverywhere}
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
            if (pub.phase === "error") setPub({ phase: "idle" });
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
