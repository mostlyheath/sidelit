import { isClipboard } from "./clipboard-page";
import { useEffect } from "react";
import type { Spot } from "./back";
import type { Snapshot } from "./api";
import { isRemote } from "./remote-id";

export type View = "read" | "edit" | "source";
export interface Anchor { block: number; offset: number }
export interface ReaderPlace extends Anchor {
  total?: number;
  revision: string;
  fingerprint?: string;
  unique?: boolean;
  character?: number;
  end?: boolean;
}
export interface ReaderHistory {
  load(): ReaderPlace | undefined;
  save(place?: ReaderPlace): void;
  track(capture: () => void): () => void;
}
export interface Place extends Partial<Record<View, Anchor>> {
  path: string;
  updated: number;
  seen?: { at: number; hash: string };
  handed?: number;
  scorro?: ReaderPlace;
  pdf?: { page: number; total: number; level: number };
}
interface Backend {
  loadReading(): Promise<{ entries: Place[]; newer?: number }>;
  storeReading(entries: Place[]): Promise<void>;
}

const LIMIT = 500;
export const PAUSE = 450;
const NEWER = "A newer Sidelit saved the reading places. They were left alone.";

export class Reading {
  private places = new Map<string, Place>();
  private indices = new Map<string, number>();
  private listeners = new Set<() => void>();
  private list: Place[] = [];
  private watching?: { path: string; reset: (stop: boolean) => void };
  private forgotten = new Set<string>();
  private timer?: ReturnType<typeof setTimeout>;
  private writing = Promise.resolve();
  private writable = false;
  private changed = false;
  private warned = false;
  constructor(private backend: Backend, private say: (message: string) => void,
    private disk: (path: string) => Snapshot | undefined) {}

  async load() {
    try {
      const loaded = await this.backend.loadReading();
      if (loaded.newer) { this.say(NEWER); return; }
      loaded.entries.forEach((place, index) => {
        if (isClipboard(place.path)) return;
        this.indices.set(place.path, index);
        this.places.set(place.path, place);
      });
      this.publish();
      this.writable = true;
    } catch { this.say("Sidelit could not load the reading places. The saved file was left alone."); }
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };
  snapshot = () => this.list;
  private publish() {
    this.list = [...this.places.values()];
    this.listeners.forEach(listener => listener());
  }

  has(path: string) { return this.places.has(path); }
  index(path: string) { return this.indices.get(path); }

  watch(path: string, reset: (stop: boolean) => void) {
    this.watching = { path, reset };
    return () => { if (this.watching?.reset === reset) this.watching = undefined; };
  }

  pdf(path: string) { return this.places.get(path)?.pdf; }

  recordPdf(path: string, pdf: Place["pdf"], first: boolean) {
    if (first) this.forgotten.delete(path);
    // A recent document can exist without remembering its position.
    if (!first && !pdf && !this.pdf(path)) return;
    if (!this.forgotten.has(path)) this.update(path, { pdf, handed: undefined });
  }

  handoff(path: string) {
    this.forgotten.delete(path);
    this.update(path, { handed: Date.now() });
    if (this.watching?.path === path) this.watching.reset(false);
  }

  forget(path?: string) {
    if (isClipboard(path)) return this.writing;
    if (this.watching && (!path || path === this.watching.path)) this.watching.reset(true);
    const local = path ? !isRemote(path) : [...this.places.keys()].some(name => !isRemote(name));
    // An open tab keeps moving; what was forgotten stays forgotten until the person reads it again.
    for (const name of path ? [path] : this.places.keys()) this.forgotten.add(name);
    if (path) { this.places.delete(path); this.indices.delete(path); }
    else { this.places.clear(); this.indices.clear(); }
    this.publish();
    if (local) this.changed = true;
    return this.flush();
  }

  // Ask the live pane directly. A scroll event can still be queued, and a
  // clipboard page (or a forgotten place) has no entry in the saved list.
  private panes = new Map<"source" | "page", { path: string; capture: () => Anchor; restore: (a: Anchor) => void }>();
  track(path: string, kind: "source" | "page", capture: () => Anchor, restore: (a: Anchor) => void) {
    const pane = { path, capture, restore };
    this.panes.set(kind, pane);
    return () => { if (this.panes.get(kind) === pane) this.panes.delete(kind); };
  }

  capture(path: string): Spot | undefined {
    const spot: Spot = { path };
    for (const [kind, pane] of this.panes) if (pane.path === path) spot[kind] = pane.capture();
    if (spot.page || spot.source) return spot;
  }

  restore(spot: Spot, kind: "source" | "page") {
    const pane = this.panes.get(kind), anchor = spot[kind];
    if (anchor && pane?.path === spot.path) pane.restore(anchor);
  }

  anchor(path: string, view: View) { return this.places.get(path)?.[view]; }

  // Scorro can sit on top of either editor. Keep the underlying view's
  // coordinates intact. Forget and the existing history bounds apply to both.
  private captureReader?: () => void;
  scorro(path: string): ReaderHistory {
    return {
      load: () => this.places.get(path)?.scorro,
      save: scorro => {
        // Like the other remote positions, these stay in memory. flush filters them out.
        if (this.forgotten.has(path) || isClipboard(path)) return;
        if (!scorro && !this.places.get(path)?.scorro) return;
        this.update(path, { scorro });
      },
      track: capture => {
        this.captureReader = capture;
        return () => { if (this.captureReader === capture) this.captureReader = undefined; };
      },
    };
  }
  rememberReader() { this.captureReader?.(); }

  move(path: string, view: View, anchor: Anchor) {
    if (this.forgotten.has(path)) return;
    const before = this.anchor(path, view);
    if (before?.block === anchor.block && before.offset === anchor.offset) return;
    this.update(path, { [view]: anchor });
  }

  async seen(path: string, text: string, current: () => boolean) {
    if (isClipboard(path)) return;
    const disk = this.disk(path);
    if (!disk) return;
    const at = Date.now();
    // Reuse Rust's exact hash unless a draft is on screen.
    const hash = text === disk.text ? disk.hash : Array.from(
      new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text))),
      b => b.toString(16).padStart(2, "0")).join("");
    if (!current()) return;
    this.forgotten.delete(path);
    this.update(path, { seen: { at, hash }, handed: undefined });
  }

  private update(path: string, change: Partial<Place>) {
    if (isClipboard(path)) return;
    const old = this.places.get(path);
    this.places.delete(path);
    this.places.set(path, { ...old, path, updated: Date.now(), ...change });
    // Publish new private identifiers for the error log's redaction pass,
    // but keep small movements inside the same block off the React path.
    let notify = "seen" in change || "handed" in change || ("scorro" in change &&
      (old?.scorro?.revision !== change.scorro?.revision || old?.scorro?.fingerprint !== change.scorro?.fingerprint ||
       old?.scorro?.end !== change.scorro?.end || old?.scorro?.total !== change.scorro?.total));
    if (this.places.size > LIMIT) {
      const entries = [...this.places.values()].filter(p => isRemote(p.path) === isRemote(path));
      if (entries.length > LIMIT) {
        const oldest = entries.reduce((a, b) => a.updated <= b.updated ? a : b);
        this.places.delete(oldest.path);
        this.indices.delete(oldest.path);
        notify = true;
      }
    }
    if (notify) this.publish();
    if (!isRemote(path) && this.writable) {
      this.changed = true;
      clearTimeout(this.timer);
      this.timer = setTimeout(() => void this.flush(), PAUSE);
    }
  }

  flush(final = false) {
    if (final) this.rememberReader();
    clearTimeout(this.timer);
    if (!this.writable || (!this.changed && !final)) return this.writing;
    const entries = [...this.places.values()].filter(p => !isRemote(p.path)).sort((a, b) => b.updated - a.updated);
    if (!this.changed && !entries.length) return this.writing;
    this.changed = false;
    this.writing = this.writing.then(() => this.backend.storeReading(entries)).catch((error) => {
      if (!this.warned) this.say(error === NEWER ? NEWER : "Sidelit could not save the reading places.");
      this.warned = true;
      this.changed = true;
    });
    return this.writing;
  }
}

// Count only time with this version drawn in the active tab and the window in front.
export function useReadingTime(reading: Reading | undefined, path: string | undefined, text: string) {
  useEffect(() => {
    if (!reading || !path || isClipboard(path)) return;
    let timer: ReturnType<typeof setTimeout>;
    let live = true, stopped = false, epoch = 0;
    const visible = () => live && !stopped && !document.hidden && document.hasFocus();
    const start = () => {
      clearTimeout(timer);
      const started = ++epoch;
      if (visible()) timer = setTimeout(() => {
        if (visible()) void reading.seen(path, text, () => started === epoch && visible()).catch(() => {});
      }, 2000);
    };
    const unwatch = reading.watch(path, stop => { stopped = stop; start(); });
    start();
    window.addEventListener("focus", start);
    window.addEventListener("blur", start);
    document.addEventListener("visibilitychange", start);
    return () => {
      live = false;
      unwatch();
      clearTimeout(timer);
      window.removeEventListener("focus", start);
      window.removeEventListener("blur", start);
      document.removeEventListener("visibilitychange", start);
    };
  }, [reading, path, text]);
}

// Offset is in millionths of the distance to the next block (including the gap).
export function anchorAt(block: number, into: number, height: number): Anchor {
  return { block, offset: Math.round(1e6 * Math.max(0, Math.min(1, into / Math.max(1, height)))) };
}

export function followPage(pane: HTMLElement, page: Element, reading: Reading, path: string, view: View) {
  // Crepe inserts its caret and decorations between the document blocks.
  const drawn = () => page.querySelectorAll(":scope > :not(.ProseMirror-widget, .prosemirror-virtual-cursor)");
  let blocks = drawn();
  let stale = false;
  const observer = new MutationObserver(() => { stale = true; });
  observer.observe(page, { childList: true });
  const top = (i: number) => blocks[i].getBoundingClientRect().top - pane.getBoundingClientRect().top + pane.scrollTop;
  const size = (i: number) => i + 1 < blocks.length ? top(i + 1) - top(i) : blocks[i].getBoundingClientRect().height;
  const refresh = () => { if (stale) { blocks = drawn(); stale = false; } };
  const restore = (anchor: Anchor) => {
    refresh();
    const i = anchor.block;
    pane.scrollTop = i < blocks.length && (i || anchor.offset) ? top(i) + size(i) * anchor.offset / 1e6 : 0;
  };
  const anchor = reading.anchor(path, view);
  if (anchor) restore(anchor);
  const capture = () => {
    refresh();
    if (!blocks.length || !pane.isConnected) return { block: 0, offset: 0 };
    let first = 0, end = blocks.length;
    while (first + 1 < end) {
      const mid = (first + end) >>> 1;
      if (top(mid) <= pane.scrollTop) first = mid;
      else end = mid;
    }
    return anchorAt(first, pane.scrollTop - top(first), size(first));
  };
  const untrack = reading.track(path, "page", capture, restore);
  const scroll = () => { if (pane.isConnected && page.childElementCount) reading.move(path, view, capture()); };
  pane.addEventListener("scroll", scroll, { passive: true });
  return () => { untrack(); observer.disconnect(); pane.removeEventListener("scroll", scroll); };
}
