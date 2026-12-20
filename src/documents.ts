import { CLIPBOARD_ONLY, clipboardId, isClipboard } from "./clipboard-page";
import type { Opened, Snapshot, SaveResult, SavedDocument } from "./api";
import { EDIT_LIMIT, forgetMarkdown, sourceReason } from "./fidelity";
import { READ_ONLY_TEXT, STAGED_PLAN, formatForPath, type DocumentFormat } from "./formats";
import { Problem } from "./messages";
import { checkDraft } from "./markdown-blocks";
import { isRemote, machineOf, readOnlyOn } from "./remote-id";
export type Mode = "rendered" | "source";
export interface Document {
  stagedPlan?: boolean;
  path: string;
  format: DocumentFormat;
  text: string;
  disk: Snapshot;
  revision: number;
  mode: Mode;
  // A new Scorro tab has no editor yet. Stay in Source until the first
  // editor needs the fidelity check, including across disk refreshes.
  editorPending?: boolean;
  reason?: string;
  // The version changes are marked against, kept until the person marks them reviewed.
  review?: Snapshot;
  reviewFrom?: "disk" | "commit";
  // The revision a commit comparison came from, when it is not the last commit.
  reviewLabel?: string;
  // conflict: a save was refused because the disk version differs from the one the draft started from.
  pending?: { snapshot: Snapshot | null; error: string | null; conflict?: boolean };
  saving: boolean;
  notice: string;
  arrival?: { find?: string; source: boolean; walk?: boolean };
}
export const dirty = (doc: Document) => doc.text !== doc.disk.text;
/** A read-only tab shows only what was read. It has no draft or saved baseline. */
export const readOnly = (doc: Pick<Document, "path" | "format" | "stagedPlan">) => !!doc.stagedPlan || isClipboard(doc.path) || isRemote(doc.path) || doc.format === "text";
/** How change marks, the outline, and the unsaved-changes text read a document. Markdown in Source over
 * EDIT_LIMIT is read as lines, so no Markdown parse follows typing there. Read parses: its marks need blocks. */
export const readAs = (doc: Pick<Document, "format" | "mode" | "text">): DocumentFormat | "lines" =>
  doc.format === "markdown" && doc.mode === "source" && doc.text.length > EDIT_LIMIT ? "lines" : doc.format;
// A conflict comparison shows a disk version that differs from the baseline. Without a pending
// version there is none to show or to save against.
// A closed conflict comparison may say the disk matches what the draft started from only when it does:
// the baseline is still the one the comparison opened on. A successful Save Merged moves the baseline.
export const returnedToBaseline = (opened: string, doc: Document) => !doc.pending && doc.disk.hash === opened;
export const comparisonStale = (kind: "conflict" | "review", doc: Document) => kind === "conflict" && !doc.pending;
// `read`: the person chose Read, or is reading already. Otherwise a document over EDIT_LIMIT opens in Source
// without being parsed. Whether Read is on offer then depends on its length alone (`sizeReason`).
function rendering(path: string, text: string, mode: Mode, read = false) {
  // A code or other text file is shown only in Source.
  if (formatForPath(path) === "text") return { mode: "source" as const, reason: undefined };
  if (mode !== "rendered" || formatForPath(path) !== "markdown") return { mode, reason: undefined };
  if (!read && text.length > EDIT_LIMIT) return { mode: "source" as const, reason: undefined };
  const reason = sourceReason(text);
  return { mode: reason ? "source" as const : mode, reason };
}
export interface Transport {
  read(path: string): Promise<Snapshot>;
  save(path: string, expected: string, text: string): Promise<SaveResult>;
}

export class Documents {
  docs: Document[] = [];
  private listeners = new Set<() => void>();
  private reads = new Map<string, number>();
  // While Save or Discard and Reload owns a path, remember whether a watcher asked for another read.
  private deferredReads = new Map<string, boolean>();
  constructor(private transport: Transport) {}
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  snapshot = () => this.docs;
  get = (path: string) => this.docs.find((d) => d.path === path);
  private emit() {
    this.listeners.forEach((fn) => fn());
  }
  update(path: string, change: Partial<Document>) {
    this.docs = this.docs.map((d) =>
      d.path === path ? { ...d, ...change } : d,
    );
    this.emit();
  }
  private clipboardCount = 0;
  openClipboard(text: string, reader = false) {
    const path = clipboardId(++this.clipboardCount);
    this.open({ path, parent: "", snapshot: { text, hash: "" } }, reader ? "reader" : "rendered");
    return path;
  }
  open(file: Opened, mode: Mode | "reader" = "rendered") {
    if (this.get(file.path)) return;
    this.docs = [
      ...this.docs,
      {
        path: file.path,
        stagedPlan: file.stagedPlan,
        format: formatForPath(file.path),
        text: file.snapshot.text,
        disk: file.snapshot,
        revision: 0,
        ...(mode === "reader" ? { mode: "source" as const, editorPending: true }
          : rendering(file.path, file.snapshot.text, mode)),
        saving: false,
        notice: "",
      },
    ];
    this.emit();
  }
  // The reader owns the buffer until an explicit editor choice. Source is a
  // safe deferred mode: the rich fidelity gate runs only when entering Edit.
  enterReader(path: string) {
    const doc = this.get(path);
    if (doc && !doc.editorPending) this.update(path, { mode: "source", editorPending: true });
  }
  // `read`: from Read, which may draw a document too large to edit.
  setMode(path: string, mode: Mode, read = false) {
    const doc = this.get(path);
    if (doc) this.update(path, { ...rendering(path, doc.text, mode, read), editorPending: undefined });
  }
  restore(saved: SavedDocument, reader = false) {
    if (this.get(saved.path) || isClipboard(saved.path) || isRemote(saved.path) || formatForPath(saved.path) === "text") return;
    const defer = reader && saved.mode === "rendered" && formatForPath(saved.path) === "markdown";
    this.open({ path: saved.path, parent: "", snapshot: saved.disk }, defer ? "reader" : "source");
    this.edit(saved.path, saved.text);
    if (!defer) this.setMode(saved.path, saved.mode);
    this.update(saved.path, { notice: "Restored session" });
  }
  edit(path: string, text: string) {
    const doc = this.get(path);
    if (!doc || doc.text === text || readOnly(doc)) return;
    this.update(path, { text, revision: doc.revision + 1, notice: "", reason: undefined });
  }
  // Never replaces marks the person has not reviewed yet. Returns whether marks were set.
  compareWithCommit(path: string, committed: Snapshot, label?: string) {
    const doc = this.get(path);
    if (!doc || isClipboard(path) || doc.review || committed.text === doc.text) return false;
    this.update(path, { review: committed, reviewFrom: "commit", reviewLabel: label });
    return true;
  }
  // A request can show a narrower comparison than the one kept across restarts.
  markReviewed(path: string, shown: Snapshot) {
    if (this.get(path)?.review?.text !== shown.text) return;
    this.update(path, { review: undefined, reviewFrom: undefined, reviewLabel: undefined });
  }
  remove(path: string) {
    if (isClipboard(path)) forgetMarkdown(this.get(path)?.text ?? "");
    else this.bump(path);
    this.docs = this.docs.filter((d) => d.path !== path);
    this.emit();
  }
  private bump(path: string) {
    const n = (this.reads.get(path) ?? 0) + 1;
    this.reads.set(path, n);
    return n;
  }
  private resumeReads(path: string) {
    const needed = this.deferredReads.get(path);
    this.deferredReads.delete(path);
    if (needed) return this.refresh(path);
  }
  async refresh(path: string, discard = false) {
    const before = this.get(path);
    if (!before || isClipboard(path)) return;
    if (this.deferredReads.has(path)) {
      if (discard) throw new Problem("Wait for the save or reload to finish.");
      this.deferredReads.set(path, true);
      return;
    }
    if (discard) this.deferredReads.set(path, false);
    const token = this.bump(path);
    try {
      const disk = await this.transport.read(path);
      const doc = this.get(path);
      if (
        !doc ||
        token !== this.reads.get(path) ||
        doc.disk.hash !== before.disk.hash
      )
        return;
      if (discard && doc.revision !== before.revision)
        throw new Problem("The draft changed during reload. Try again.");
      // Disk is back at the version the draft started from: nothing differs, so nothing is pending
      // and a refused save no longer stands. A dirty draft stays dirty.
      if (disk.hash === doc.disk.hash && !discard) {
        if (doc.pending) this.update(path, { pending: undefined });
        return;
      }
      if (discard || !dirty(doc) || disk.text === doc.text) {
        this.update(path, {
          disk,
          text: disk.text,
          ...rendering(path, disk.text, doc.mode, doc.mode === "rendered"),
          ...(!discard && disk.hash !== doc.disk.hash
            ? { review: doc.review ?? doc.disk, reviewFrom: doc.review ? doc.reviewFrom : "disk" as const }
            : {}),
          pending: undefined,
          revision: doc.revision + (doc.text === disk.text ? 0 : 1),
          notice: disk.hash !== doc.disk.hash ? (isRemote(path) ? `Updated from ${machineOf(path)}` : "Updated from disk") : "",
        });
      } else {
        this.update(path, {
          pending: { snapshot: disk, error: null, conflict: doc.pending?.conflict },
          notice: "",
        });
      }
    } catch (e) {
      // A document on another machine keeps the page it last read; its machine's state says why it is not newer.
      // A later read decides it; this stale failure says nothing about the document now.
      if (isRemote(path)) { if (token === this.reads.get(path)) throw e; return; }
      if (token === this.reads.get(path) && this.get(path))
        this.update(path, {
          pending: {
            snapshot: this.get(path)?.pending?.snapshot ?? null,
            error: String(e),
            conflict: this.get(path)?.pending?.conflict,
          },
        });
      if (discard) throw e;
    } finally {
      if (discard) await this.resumeReads(path);
    }
  }
  async save(path: string, reviewed?: Snapshot): Promise<boolean> {
    if (this.get(path)?.stagedPlan) throw new Problem(STAGED_PLAN);
    if (isClipboard(path)) throw new Problem(CLIPBOARD_ONLY);
    if (isRemote(path)) throw new Problem(`${readOnlyOn(machineOf(path) ?? "another machine")}.`, "Use Save As to keep a copy on this Mac.");
    if (this.get(path)?.format === "text") throw new Problem(`${READ_ONLY_TEXT}.`, "Sidelit opens code and other text files for reading only.");
    if (!this.get(path) || this.get(path)!.saving) return false;
    if (this.deferredReads.has(path)) throw new Problem("Wait for the reload to finish.");
    // The rich editor's check can correct the draft, as an edit, before it is read for writing.
    checkDraft(path);
    const before = this.get(path)!;
    this.bump(path);
    this.deferredReads.set(path, false);
    this.update(path, { saving: true });
    try {
      const result = await this.transport.save(
        path,
        reviewed?.hash ?? before.disk.hash,
        before.text,
      );
      const doc = this.get(path);
      if (!doc) return false;
      this.bump(path);
      if (result.kind === "conflict") {
        this.update(path, {
          pending: {
            snapshot: result.snapshot ?? doc.pending?.snapshot ?? null,
            error: result.error,
            conflict: true,
          },
          notice: "",
        });
        return false;
      }
      this.update(path, {
        disk: result.snapshot,
        pending: undefined,
        notice:
          doc.text === before.text
            ? "Saved"
            : "Earlier revision saved; draft has newer edits",
      });
      // Always verify a successful save against its acknowledged baseline, even without a watcher event.
      this.deferredReads.set(path, true);
    } finally {
      await this.resumeReads(path);
      if (this.get(path)) this.update(path, { saving: false });
    }
    const current = this.get(path);
    return !!current && !dirty(current) && !current.pending;
  }
}
