import { markWriter } from "@/lib/log/writer";

import { api, type ServerDraft } from "./api";
import { type Draft, type Listing, listLocal, loadDraft, saveDraft } from "./store";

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
 * until the server has it.
 */

/**
 * Every save is a KV write, and a Workers account's free tier allows 1,000 a day; at a 5 s pause an evening's
 * writing stays in the low hundreds. The device's own copy is saved within 300 ms regardless.
 */
const SAVE_AFTER_MS = 5000;
const RETRY_MS = 15000;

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

  constructor(private emit: (s: Snapshot) => void) {}

  /** Asks the API who we are; call once on open, and again whenever the network is back. */
  async probe(): Promise<void> {
    const r = await api.session();
    this.setLink(r.ok ? "in" : r.kind === "signed-out" ? "out" : "offline");
    if (this.link === "in") void this.pushAll();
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
    await this.run();
    return this.link === "in" && this.tail === "saved";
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

  /** Conflict, choice one: take the other device's text. The caller puts it on screen. */
  takeTheirs(): ServerDraft | null {
    const theirs = this.theirs;
    const d = loadDraft(this.id);
    if (!theirs || !d) return null;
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

  private schedule(ms: number): void {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.run(), ms);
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
      const now = loadDraft(id);
      this.tail = now?.dirty ? "pending" : "saved";
      if (now?.dirty) this.again = true;
    } else if (outcome === "conflict") {
      this.tail = "conflict";
    } else {
      this.tail = "pending";
      if (this.link === "in") this.schedule(RETRY_MS);
    }
    this.publish();
  }

  /** One PUT. On success the draft's `base` moves to the server's new `updated`. */
  private async send(d: Draft, force: boolean): Promise<"ok" | "conflict" | "fail"> {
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
    if (link === "in") markWriter(true);
    if (link === "in" && this.tail === "saved") this.tail = loadDraft(this.id)?.dirty ? "pending" : "saved";
    this.publish();
  }

  private publish(): void {
    if (!this.dead) this.emit({ link: this.link, tail: this.tail, theirs: this.theirs });
  }
}
