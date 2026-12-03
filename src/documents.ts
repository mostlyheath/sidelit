import type { Opened, Snapshot, SaveResult, SavedDocument } from "./api";
import { sourceReason } from "./fidelity";
import { formatForPath, type DocumentFormat } from "./formats";
import { Problem } from "./messages";
export type Mode = "rendered" | "source";
export interface Document {
  path: string;
  format: DocumentFormat;
  text: string;
  disk: Snapshot;
  revision: number;
  mode: Mode;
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
}
export const dirty = (doc: Document) => doc.text !== doc.disk.text;
// A conflict comparison shows a disk version that differs from the baseline. Without a pending
// version there is none to show or to save against.
// A closed conflict comparison may say the disk matches what the draft started from only when it does:
// the baseline is still the one the comparison opened on. A successful Save Merged moves the baseline.
export const returnedToBaseline = (opened: string, doc: Document) => !doc.pending && doc.disk.hash === opened;
export const comparisonStale = (kind: "conflict" | "review", doc: Document) => kind === "conflict" && !doc.pending;
function rendering(path: string, text: string, mode: Mode) {
  const reason = mode === "rendered" && formatForPath(path) === "markdown"
    ? sourceReason(text)
    : undefined;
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
  open(file: Opened, mode: Mode = "rendered") {
    if (this.get(file.path)) return;
    this.docs = [
      ...this.docs,
      {
        path: file.path,
        format: formatForPath(file.path) ?? "markdown",
        text: file.snapshot.text,
        disk: file.snapshot,
        revision: 0,
        ...rendering(file.path, file.snapshot.text, mode),
        saving: false,
        notice: "",
      },
    ];
    this.emit();
  }
  setMode(path: string, mode: Mode) {
    const doc = this.get(path);
    if (doc) this.update(path, rendering(path, doc.text, mode));
  }
  restore(saved: SavedDocument) {
    if (this.get(saved.path)) return;
    this.open({ path: saved.path, parent: "", snapshot: saved.disk }, "source");
    this.edit(saved.path, saved.text);
    this.setMode(saved.path, saved.mode);
    this.update(saved.path, { notice: "Restored session" });
  }
  edit(path: string, text: string) {
    const doc = this.get(path);
    if (!doc || doc.text === text) return;
    this.update(path, { text, revision: doc.revision + 1, notice: "", reason: undefined });
  }
  // Never replaces marks the person has not reviewed yet. Returns whether marks were set.
  compareWithCommit(path: string, committed: Snapshot, label?: string) {
    const doc = this.get(path);
    if (!doc || doc.review || committed.text === doc.text) return false;
    this.update(path, { review: committed, reviewFrom: "commit", reviewLabel: label });
    return true;
  }
  remove(path: string) {
    this.bump(path);
    this.docs = this.docs.filter((d) => d.path !== path);
    this.emit();
  }
  private bump(path: string) {
    const n = (this.reads.get(path) ?? 0) + 1;
    this.reads.set(path, n);
    return n;
  }
  async refresh(path: string, discard = false) {
    const before = this.get(path);
    if (!before) return;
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
          ...rendering(path, disk.text, doc.mode),
          ...(!discard && disk.hash !== doc.disk.hash
            ? { review: doc.review ?? doc.disk, reviewFrom: doc.review ? doc.reviewFrom : "disk" as const }
            : {}),
          pending: undefined,
          revision: doc.revision + (doc.text === disk.text ? 0 : 1),
          notice: disk.hash !== doc.disk.hash ? "Updated from disk" : "",
        });
      } else {
        this.update(path, {
          pending: { snapshot: disk, error: null, conflict: doc.pending?.conflict },
          notice: "",
        });
      }
    } catch (e) {
      if (token === this.reads.get(path) && this.get(path))
        this.update(path, {
          pending: {
            snapshot: this.get(path)?.pending?.snapshot ?? null,
            error: String(e),
            conflict: this.get(path)?.pending?.conflict,
          },
        });
      if (discard) throw e;
    }
  }
  async save(path: string, reviewed?: Snapshot): Promise<boolean> {
    const before = this.get(path);
    if (!before || before.saving) return false;
    this.bump(path);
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
      await this.refresh(path);
      const current = this.get(path);
      return !!current && !dirty(current) && !current.pending;
    } finally {
      if (this.get(path)) this.update(path, { saving: false });
    }
  }
}
