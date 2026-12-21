import { api } from "./api";
import { isClipboard } from "./clipboard-page";
import { isRemote } from "./remote-id";
import { Problem } from "./messages";
import type { AnnotationData, Annotations, ReadingMemory, ReadingQuestions } from "./scorro/memory";

type Backend = Pick<typeof api, "loadAnnotations" | "storeAnnotations">;
type State = { status: "loading"; memory?: undefined; reason?: undefined } |
  { status: "ready" | "failed" | "unavailable" | "newer"; memory: ReadingMemory; reason?: string };

const empty = (): AnnotationData => ({ version: 1, notes: [], highlights: [] });
const unsaved = () => new Problem("Reading annotations couldn’t be saved.",
  "Open the document’s notes to retry or discard your unsaved annotation changes.");

// One writer per open local document. Close and Quit drain the same queue,
// even after the reader has unmounted. No path or document text in the record.
export class AnnotationFile {
  private state: State = { status: "loading" };
  private listeners = new Set<() => void>();
  private token: string | null = null;
  private timer?: ReturnType<typeof setTimeout>;
  private writing?: Promise<void>;
  private pending?: AnnotationData | null;
  private questionsChanged = false;
  revision = 0;
  readonly session = crypto.randomUUID();

  constructor(private path: string, private backend: Backend) {
    // These tabs have no local file identity. Keep their marks across reader
    // visits, without opening a native record or sending marks to the host.
    if (path.startsWith("pdf:") || isRemote(path) || isClipboard(path)) {
      const memory: ReadingMemory = {
        id: this.session, temporary: true, highlights: [], notes: [],
        update: values => { Object.assign(memory, values); },
        saveBookmarks: bookmarks => { memory.bookmarks = bookmarks; },
      };
      this.state = { status: "ready", memory };
      return;
    }
    void this.load();
  }

  snapshot = () => this.state;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };
  private publish(state: State) {
    this.state = state;
    for (const listener of this.listeners) listener();
  }

  private async load() {
    const fallback = { id: this.session, ...empty() };
    try {
      const linking = links.get(this.path);
      if (linking) await linking.catch(() => {});
      const { id, token, data, newer } = await this.backend.loadAnnotations(this.path);
      if (newer) return this.publish({ status: "newer", memory: fallback });
      if (!id?.trim() || id.length > 4096 || (data === null ? token !== null : !token)) throw new Error();
      const saved = data === null ? null : (await import("./scorro/annotation-data")).decodeAnnotations(id, data);
      if (saved === "newer") return this.publish({ status: "newer", memory: fallback });
      if (saved === "invalid") throw new Error();
      this.token = token;
      const { highlights, notes, draft, bookmarks = [], ...extras } = saved ?? empty();
      const memory: ReadingMemory = { id, highlights, notes, draft, bookmarks };
      const persist = (q: Annotations["draft"]) => q?.text.trim() ? q : undefined;
      const queue = (immediate: boolean) => {
        const { notes, highlights, bookmarks = [] } = memory;
        const draft = persist(memory.draft);
        this.revision++;
        this.pending = notes.length || highlights.length || draft || bookmarks.length
          ? { ...extras, highlights, notes, draft, ...(bookmarks.length ? { bookmarks } : {}) }
          : null;
        clearTimeout(this.timer);
        if (immediate) this.start();
        else this.timer = setTimeout(() => this.start(), 350);
      };
      memory.saveBookmarks = next => {
        if (memory !== this.state.memory || memory.bookmarks === next) return;
        memory.bookmarks = next;
        queue(true);
      };
      memory.update = values => {
        if (memory !== this.state.memory) return;
        if (memory.notes !== values.notes) this.questionsChanged = true;
        const changed = memory.notes !== values.notes || memory.highlights !== values.highlights;
        const typed = persist(values.draft);
        const draftChanged = persist(memory.draft) !== typed;
        Object.assign(memory, values);
        if (!changed && !draftChanged) return;
        queue(changed || !typed);
      };
      this.publish({ status: "ready", memory });
    } catch {
      this.publish({ status: "unavailable", memory: fallback });
    }
  }

  get dirty() { return this.pending !== undefined || !!this.writing; }

  private start() {
    if (this.writing || this.pending === undefined || this.state.status !== "ready") return;
    this.writing = this.drain().finally(() => {
      this.writing = undefined;
      if (this.pending !== undefined) this.start();
    });
  }

  private async drain() {
    while (this.pending !== undefined) {
      const next = this.pending;
      try {
        this.token = await this.backend.storeAnnotations(this.path, this.token, next);
      } catch (error) {
        // Only expose known, content-free refusals from the native store.
        const reason = error === "The saved annotations changed. They were left alone."
          ? "Another copy changed. Reload it before making more changes."
          : error === "These annotations exceed the limit for one document."
            ? "Remove a mark or bookmark, or shorten a note, then retry." : undefined;
        this.publish({ status: "failed", memory: this.state.memory!, reason });
        return;
      }
      // A newer edit may have arrived while Rust synced this version.
      if (this.pending === next) {
        this.pending = undefined;
        // No library scan on a draft pause, bookmark or highlight.
        if (this.questionsChanged) {
          this.questionsChanged = false;
          invalidateQuestions();
        }
      }
    }
  }

  async flush() {
    clearTimeout(this.timer);
    this.start();
    while (this.writing) await this.writing;
    if (this.dirty) throw unsaved();
  }

  retry = () => {
    if (this.state.status === "unavailable") {
      this.publish({ status: "loading" });
      void this.load();
    } else if (this.state.status === "failed") {
      this.publish({ status: "ready", memory: this.state.memory });
      this.start();
    }
  };

  // An acknowledged write may have reached disk before a later one failed.
  // Re-read instead of guessing which snapshot to restore.
  discard = (revision: number) => {
    if (this.state.status !== "failed" || revision !== this.revision) return;
    clearTimeout(this.timer);
    this.pending = undefined;
    this.publish({ status: "loading" });
    void this.load();
  };
}

const tabs = new Map<string, AnnotationFile>();
const links = new Map<string, Promise<string>>();
const subscribers = new Set<() => void>();
const indexes = new Set<ReadingQuestions>();
function invalidateQuestions() {
  for (const listener of subscribers) listener();
}
export const annotations = {
  watchQuestions(listener: () => void) {
    subscribers.add(listener);
    return () => { subscribers.delete(listener); };
  },
  redact(index: ReadingQuestions) {
    indexes.add(index);
    return () => { indexes.delete(index); };
  },
  // The other reader is unmounted. Evict its clean cache and make any
  // concurrent reopen wait for the native compare-and-swap to settle.
  async link(path: string, ...args: Parameters<typeof api.linkReadingAnswer>) {
    if (tabs.get(path)?.dirty || links.has(path)) return;
    tabs.delete(path);
    const write = api.linkReadingAnswer(...args);
    links.set(path, write);
    try { return await write; }
    catch { return; }
    finally { links.delete(path); invalidateQuestions(); }
  },
  open(path: string) {
    const file = tabs.get(path) ?? new AnnotationFile(path, api);
    tabs.set(path, file);
    return file;
  },
  forget(path: string) { tabs.delete(path); },
  dirty(path?: string) {
    if (path === undefined ? links.size : links.has(path)) return true;
    return path === undefined ? [...tabs.values()].some(file => file.dirty) : !!tabs.get(path)?.dirty;
  },
  async flush(path?: string) {
    if (links.size) await Promise.allSettled(path === undefined ? [...links.values()] : [links.get(path)]);
    if (path !== undefined) await tabs.get(path)?.flush();
    else {
      const results = await Promise.allSettled([...tabs.values()].map(file => file.flush()));
      if (results.some(result => result.status === "rejected")) throw unsaved();
    }
  },
  retryFailed() {
    for (const file of tabs.values()) if (file.snapshot().status === "failed") file.retry();
  },
  // Used by the error log's redaction pass only.
  texts() {
    const values: string[] = [];
    for (const index of indexes) for (const doc of index.documents) {
      values.push(doc.path, doc.id, doc.token ?? "");
      for (const question of doc.questions) values.push(question.text, question.id, question.linkedId ?? "");
    }
    for (const file of tabs.values()) {
      const memory = file.snapshot().memory;
      if (!memory) continue;
      const marks = [...memory.highlights];
      for (const b of memory.bookmarks ?? []) marks.push(b.passage);
      for (const q of [...memory.notes, memory.draft]) {
        if (!q) continue;
        values.push(q.text);
        marks.push(q.passage);
        if (q.answer) marks.push(q.answer);
        if (q.linkedAnswer) marks.push(q.linkedAnswer);
      }
      for (const a of marks) values.push(a.quote, a.source, a.before, a.after, ...a.path);
    }
    return values;
  },
};
