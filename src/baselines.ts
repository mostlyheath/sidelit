import type { SavedBaseline } from "./api";
import { readOnly, type Documents } from "./documents";

export interface BaselineStore {
  /** `{ newer }` when the saved baseline is a newer Sidelit's: it is not read, replaced, or deleted. */
  loadBaseline(path: string): Promise<SavedBaseline | null>;
  storeBaseline(path: string, text: string | null): Promise<void>;
}
const LOADING = Symbol("loading");
// Keeps "what you last reviewed" across closed tabs and restarts. Commit comparisons are not
// kept: the Changed list can always make them again, and HEAD may have moved by then.
export class Baselines {
  private known = new Map<string, string | null | typeof LOADING>();
  private writes: Promise<unknown> = Promise.resolve();
  constructor(private documents: Documents, private store: BaselineStore, private report: (error: unknown) => void,
    // Marks a newer Sidelit saved for this document, left alone; said once each time the document opens.
    private leftAlone: (path: string) => void = () => {}) {}
  sync() {
    const open = new Set<string>();
    for (const doc of this.documents.docs) {
      // A read-only document keeps its marks in memory only, for as long as its tab is open.
      if (readOnly(doc)) continue;
      open.add(doc.path);
      const known = this.known.get(doc.path);
      if (known === LOADING) continue;
      if (known === undefined) { this.load(doc.path); continue; }
      const wanted = doc.reviewFrom === "disk" ? doc.review ?? null : null;
      if ((wanted?.hash ?? null) === known) continue;
      this.known.set(doc.path, wanted?.hash ?? null);
      this.write(doc.path, wanted?.text ?? null);
    }
    // A closed tab keeps its saved marks; reopening it reads them again.
    for (const path of this.known.keys()) if (!open.has(path)) this.known.delete(path);
  }
  private load(path: string) {
    this.known.set(path, LOADING);
    void this.store.loadBaseline(path).then((saved) => {
      if (!this.known.has(path)) return;
      if (saved && "newer" in saved) {
        // Rust keeps it whatever the window asks, so later writes here change nothing on disk.
        this.known.set(path, null);
        if (this.documents.get(path)) this.leftAlone(path);
        this.sync();
        return;
      }
      this.known.set(path, saved?.hash ?? null);
      // A saved baseline is older than anything seen since this tab opened, so it wins.
      if (saved && this.documents.get(path)) this.documents.update(path, { review: saved, reviewFrom: "disk", reviewLabel: undefined });
      else this.sync();
    }).catch((error) => {
      this.known.set(path, null);
      this.report(error);
    });
  }
  private write(path: string, text: string | null) {
    this.writes = this.writes.then(() => this.store.storeBaseline(path, text)).catch((error) => {
      if (this.documents.get(path)) this.report(error);
    });
  }
  flush() { this.sync(); return this.writes; }
}
