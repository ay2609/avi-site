import { markWriter } from "@/lib/log/writer";

import { KEEPALIVE_MAX, api, type ServerDraft } from "./api";
import { type Draft, type Listing, fingerprint, listLocal, loadDraft, saveDraft } from "./store";

/**
 * Keeps the open draft in step with the server, quietly. The editor writes
 * every change to this device first (store.ts) and calls `touch()`; a pause of
 * SAVE_AFTER_MS later the draft goes up with `PUT`, carrying the server's last
 * `updated` as `base`. What the writer sees is one word of `Tail`:
 *
 *   saved     the server has this text
 *   pending   an edit is waiting for its turn, or on its way up
 *   local     nobody's signed in (or the session ran out): this device only
 *   offline   there's no API to reach: this device only
 *   conflict  another device saved in between; `theirs` holds its version
 *
 * Nothing here ever throws or blocks typing; the device's copy is the truth
 * until the server has it, and nothing here ever drops it: a draft that's
 * dirty stays dirty until a save is answered, a failure is retried (2 s, 5 s,
 * then every 15 s), and when the page goes away mid-edit the draft goes up one
 * last time on a keepalive request if it's small enough to ride one. Before
 * another device's text replaces ours, ours is put aside in the draft's
 * history on the server, where Versions can bring it back.
 */

/** A pause this long after the last keystroke sends the draft up. The device's own copy is saved within 300 ms. */
const SAVE_AFTER_MS = 700;
/** After a save fails: wait this long, then this, then this for every try after. */
const RETRY_MS = [2000, 5000, 15000];
/** A save the page can still send while it's going away (a keepalive request) has to fit in about 64 KB. */
const LEAVE_MAX_BYTES = KEEPALIVE_MAX;

/** What we know of the API: not yet, none, there but signed out, or signed in. */
export type Link = "unknown" | "offline" | "out" | "in";
export type Tail = "saved" | "pending" | "saving" | "conflict";

export interface Snapshot {
  link: Link;
  tail: Tail;
  /** The server's version of the open draft when it won't take ours. */
  theirs: ServerDraft | null;
}

export class Sync {
  private link: Link = "unknown";
  private tail: Tail = "saved";
  private theirs: ServerDraft | null = null;
  private id = "";
  private timer: ReturnType<typeof setTimeout> | undefined;
  private running: Promise<void> | null = null;
  private again = false;
  private dead = false;
  /** Saves that failed in a row, for the backoff. */
  private fails = 0;

  constructor(private emit: (s: Snapshot) => void) {}

  /** Asks the API who we are; call once on open, and again whenever the network is back. */
  async probe(): Promise<void> {
    const was = this.link;
    const r = await api.session();
    this.setLink(r.ok ? "in" : r.kind === "signed-out" ? "out" : "offline");
    if (this.link === "in" && was !== "in") void this.pushAll();
  }

  async signIn(passphrase: string): Promise<"ok" | "wrong" | "rate" | "offline"> {
    const r = await api.signIn(passphrase);
    if (r.ok) {
      this.setLink("in");
      void this.pushAll();
      return "ok";
    }
    if (r.kind === "offline") this.setLink("offline");
    return r.kind === "rate" ? "rate" : r.kind === "offline" ? "offline" : "wrong";
  }

  async signOut(): Promise<void> {
    await api.signOut();
    markWriter(false);
    this.setLink("out");
  }

  /** Ends the session on every device, this one too. True once it's done. */
  async signOutEverywhere(): Promise<boolean> {
    const r = await api.signOutEverywhere();
    if (!r.ok && r.kind !== "signed-out") {
      this.fail(r.kind);
      return false;
    }
    markWriter(false);
    this.setLink("out");
    return true;
  }

  /** How many devices are signed in, or null if we can't ask. */
  async devices(): Promise<number | null> {
    const r = await api.session();
    if (r.ok) return typeof r.data?.devices === "number" ? r.data.devices : null;
    this.fail(r.kind);
    return null;
  }

  /** Points at the draft that's open now. */
  attach(id: string): void {
    this.id = id;
    this.theirs = null;
    clearTimeout(this.timer);
    const d = loadDraft(id);
    this.tail = d?.dirty ? "pending" : "saved";
    if (d?.dirty) this.schedule(SAVE_AFTER_MS);
    this.publish();
  }

  /** The open draft just changed on this device. */
  touch(): void {
    if (this.tail === "conflict") return; // held until the writer picks a side
    this.tail = "pending";
    this.publish();
    this.schedule(SAVE_AFTER_MS);
  }

  /** Sends what's pending now, for publishing and signing out. True when the server has the open draft's text. */
  async flush(): Promise<boolean> {
    clearTimeout(this.timer);
    // An edit made while a save was on its way needs one more; three rounds is more than any typing outruns.
    for (let i = 0; i < 3; i++) {
      await this.run();
      if (this.tail !== "pending" && this.tail !== "saving") break;
    }
    return this.link === "in" && this.tail === "saved";
  }

  /**
   * The page is going away or hiding (tab closed, app switched): send the open draft now, on a request that outlives
   * the page, if it's small enough to ride one. A bigger one stays on this device and goes up the next time it's open.
   */
  leave(): void {
    clearTimeout(this.timer);
    const d = loadDraft(this.id);
    if (!d?.dirty || this.link !== "in" || this.tail === "conflict") return;
    if (new TextEncoder().encode(d.doc).length + 64 > LEAVE_MAX_BYTES) return;
    void this.run();
  }

  /** The server's drafts as a list, or null if we can't ask. */
  async list(): Promise<Listing[] | null> {
    if (this.link !== "in") return null;
    const r = await api.drafts();
    if (r.ok) return Array.isArray(r.data) ? r.data : null;
    this.fail(r.kind);
    return null;
  }

  /** The server's whole draft, to open one made on another device. */
  async fetch(id: string): Promise<ServerDraft | null> {
    if (this.link !== "in") return null;
    const r = await api.draft(id);
    if (r.ok) return r.data;
    this.fail(r.kind);
    return null;
  }

  /** After the server changed a draft without us (publishing sets `published`): take its record, keep our text. */
  async refresh(id: string): Promise<void> {
    const theirs = await this.fetch(id);
    const d = loadDraft(id);
    if (!theirs || !d) return;
    saveDraft({ ...d, published: theirs.published, base: d.dirty ? d.base : theirs.updated });
  }

  /**
   * Conflict, choice one: take the other device's text. Ours is put aside on the server first (Versions has it), and
   * if that can't be done we stay as we are, since taking theirs would cost the words. The caller puts it on screen;
   * null means nothing was taken.
   */
  async takeTheirs(): Promise<ServerDraft | null> {
    const theirs = this.theirs;
    const id = this.id;
    if (!theirs || !loadDraft(id)) return null;
    // Typing goes on while the aside is on its way: put aside whatever the draft says at the moment of swapping.
    let kept = "";
    for (let i = 0; i < 4; i++) {
      const d = loadDraft(id);
      if (!d) return null;
      if (d.doc === theirs.doc || d.doc === kept) break;
      const r = await api.aside(id, d.doc);
      if (!r.ok) {
        this.fail(r.kind);
        return null;
      }
      kept = d.doc;
    }
    const d = loadDraft(id);
    if (!d || id !== this.id) return null;
    if (d.doc !== theirs.doc && d.doc !== kept) return null; // changed again just now; the writer can choose again
    saveDraft({ ...d, doc: theirs.doc, base: theirs.updated, dirty: false, published: theirs.published, updated: Date.now() });
    this.theirs = null;
    this.tail = "saved";
    this.publish();
    return theirs;
  }

  /** Conflict, choice two: ours overwrites theirs. */
  keepMine(): void {
    const d = loadDraft(this.id);
    if (!d) return;
    if (this.theirs) saveDraft({ ...d, base: this.theirs.updated, dirty: true });
    this.theirs = null;
    this.tail = "pending";
    this.publish();
    void this.run(true);
  }

  forget(): void {
    this.dead = true;
    clearTimeout(this.timer);
  }

  // --- the work -------------------------------------------------------------

  private schedule(ms: number, retry = false): void {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => (retry ? this.retry() : void this.run()), ms);
  }

  /** The backoff's timer: while the API is out of reach, ask it again, else send again. */
  private retry(): void {
    if (this.link === "offline") void this.probe();
    else void this.run();
  }

  private run(force = false): Promise<void> {
    if (this.running) {
      this.again = true;
      return this.running;
    }
    this.running = this.pushOne(force).finally(() => {
      this.running = null;
      if (this.again && !this.dead) {
        this.again = false;
        this.schedule(300);
      }
    });
    return this.running;
  }

  private async pushOne(force: boolean): Promise<void> {
    const id = this.id;
    const d = loadDraft(id);
    if (!d || (!d.dirty && !force)) {
      if (this.tail !== "conflict") this.tail = "saved";
      this.publish();
      return;
    }
    if (this.link !== "in") {
      this.tail = "pending";
      this.publish();
      return;
    }
    this.tail = "saving";
    this.publish();
    const outcome = await this.send(d, force);
    if (id !== this.id) return;
    if (outcome === "ok") {
      this.fails = 0;
      const now = loadDraft(id);
      this.tail = now?.dirty ? "pending" : "saved";
      if (now?.dirty) this.again = true;
    } else if (outcome === "conflict") {
      this.tail = "conflict";
    } else if (outcome === "again") {
      this.tail = "pending";
      this.again = true;
    } else {
      this.tail = "pending";
      // In or out of reach, a failed save is tried again; being offline only changes what the retry does first.
      if ((this.link as Link) !== "out") this.schedule(RETRY_MS[Math.min(this.fails++, RETRY_MS.length - 1)], true);
    }
    this.publish();
  }

  /** One PUT. On success the draft's `base` moves to the server's new `updated`. */
  private async send(d: Draft, force: boolean): Promise<"ok" | "conflict" | "again" | "fail"> {
    // Written down before it goes: if the answer never comes back (the page closed), the next save can tell that a
    // newer text on the server is our own earlier one and not another device's.
    saveDraft({ ...(loadDraft(d.id) ?? d), sent: fingerprint(d.doc) });
    const r = await api.save(d.id, d.doc, d.base, force);
    if (r.ok) {
      const fresh = loadDraft(d.id) ?? d;
      saveDraft({ ...fresh, base: r.data.updated, dirty: fresh.doc !== d.doc });
      return "ok";
    }
    if (r.kind === "conflict" && r.draft) {
      if (r.draft.doc === d.doc) {
        // Same words, different stamp: nothing to choose between.
        const fresh = loadDraft(d.id) ?? d;
        saveDraft({ ...fresh, base: r.draft.updated, dirty: fresh.doc !== d.doc, published: r.draft.published ?? fresh.published });
        return "ok";
      }
      if (d.sent && fingerprint(r.draft.doc) === d.sent) {
        // Our own earlier save, whose answer got lost: take its stamp and send what's new.
        const fresh = loadDraft(d.id) ?? d;
        saveDraft({ ...fresh, base: r.draft.updated, dirty: fresh.doc !== r.draft.doc, published: r.draft.published ?? fresh.published });
        return fresh.doc === r.draft.doc ? "ok" : "again";
      }
      if (d.id === this.id) this.theirs = r.draft;
      return "conflict";
    }
    this.fail(r.kind);
    return "fail";
  }

  /** Every other draft on this device waiting to go up (after signing in). The open one goes through the usual path. */
  private async pushAll(): Promise<void> {
    for (const l of listLocal()) {
      if (l.id === this.id) continue;
      const d = loadDraft(l.id);
      if (d?.dirty && this.link === "in") await this.send(d, false);
    }
    if (this.id) {
      this.touch();
      void this.run();
    }
  }

  private fail(kind: string): void {
    if (kind === "offline") this.setLink("offline");
    else if (kind === "signed-out") this.setLink("out");
  }

  private setLink(link: Link): void {
    if (link === this.link) return;
    this.link = link;
    if (link === "in") {
      markWriter(true);
      this.fails = 0;
    }
    if (link === "in" && this.tail === "saved") this.tail = loadDraft(this.id)?.dirty ? "pending" : "saved";
    this.publish();
  }

  private publish(): void {
    if (!this.dead) this.emit({ link: this.link, tail: this.tail, theirs: this.theirs });
  }
}
