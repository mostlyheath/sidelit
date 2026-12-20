import type { SavedUnsent, Session } from "./api";
import { readOnly, type Documents } from "./documents";
import type { CloseApproval } from "./closing";
import type { FeedbackMessage } from "./inspection";
import { isRemote } from "./remote-id";

const bytes = (value: unknown) => new TextEncoder().encode(typeof value === "string" ? value : JSON.stringify(value) ?? "").length;

// JSON.stringify escapes lone surrogates, but Rust cannot decode them even to validate the optional request.
function malformed(value: unknown): boolean {
  if (typeof value === "string") return /[\uD800-\uDFFF]/u.test(value);
  return !!value && typeof value === "object" && Object.entries(value).some(([key, item]) => malformed(key) || malformed(item));
}

/** The request or note edit as a checkpoint keeps it, or nothing when it cannot go in one: it is about a document on
 * another machine, or a request about a document not in the checkpoint (read only, or discarded), or it is past what recovery.rs accepts,
 * which would refuse the whole checkpoint and with it the drafts. Never the draft's text it may carry. */
export function checkpointUnsent(unsent: SavedUnsent | undefined, saved: readonly string[]): SavedUnsent | undefined {
  if (!unsent) return undefined;
  const { unsavedChanges: _, ...document } = unsent.message.document;
  const message: FeedbackMessage = { ...unsent.message, document };
  // A note can be edited from Notes with its document closed; nothing is read from its path when it comes back.
  if (document.path ? !document.path.startsWith("/") || isRemote(document.path) || (unsent.kind === "request" && !saved.includes(document.path)) : !document.url) return undefined;
  if (malformed(message) || bytes(message.instruction) > 8000 || bytes(message.selection) > 16000 || bytes(document) > 20000) return undefined;
  return { kind: unsent.kind, message };
}

// A read-only document is never checkpointed or restored: it has no draft. A document on another machine's text
// belongs to that machine, and a code or other text file is read again from disk. The unsent request or note edit
// goes in only while it is not discarded: Quit leaves it out once the person has answered for it.
// Said at start, where a restore would have been offered, and in Session & Recovery. Rust refuses to write over the
// data, which stays until the person deletes it.
export const RECOVERY_LEFT_ALONE = "Recovery data saved by a newer Sidelit was left alone: this version cannot read it, so recovery stays off.";

export function sessionSnapshot(documents: Documents, workspace: string, active: string, approvals: CloseApproval[] = [], unsent?: SavedUnsent): Session {
  const discarded = new Set(approvals.filter((a) => a.discard).map((a) => a.path));
  const saved = documents.docs.filter((d) => !discarded.has(d.path) && !readOnly(d))
    .map(({ path, text, disk, mode, editorPending }) => ({ path, text, disk, mode: editorPending ? "rendered" as const : mode }));
  const kept = checkpointUnsent(unsent, saved.map((d) => d.path));
  return { documents: saved, workspace: workspace || null, active: saved.some((d) => d.path === active) ? active : saved.at(-1)?.path ?? null, ...(kept ? { unsent: kept } : {}) };
}

export class RecoveryWriter {
  private running = false;
  private pending?: Session;
  private timer?: ReturnType<typeof setTimeout>;
  private writes?: Promise<void>;
  constructor(private write: (session: Session) => Promise<void>, private report: (error: unknown) => void) {}
  start() { this.running = true; }
  queue(session: Session) {
    if (!this.running) return;
    this.pending = session;
    // A fixed interval also checkpoints continuous typing, not only idle drafts.
    if (!this.writes) this.timer ??= setTimeout(() => { void this.flush().catch(this.report); }, 500);
  }
  flush(session?: Session): Promise<void> {
    clearTimeout(this.timer);
    this.timer = undefined;
    if (session && this.running) this.pending = session;
    if (!this.writes && this.running && this.pending) {
      this.writes = Promise.resolve().then(async () => {
        while (this.running && this.pending) {
          const next = this.pending;
          this.pending = undefined;
          await this.write(next);
        }
      }).finally(() => {
        this.writes = undefined;
        if (this.pending && this.running) this.queue(this.pending);
      });
    }
    return this.writes ?? Promise.resolve();
  }
  async stop() {
    this.running = false;
    clearTimeout(this.timer);
    this.timer = undefined;
    this.pending = undefined;
    await this.writes?.catch(() => {});
  }
}
