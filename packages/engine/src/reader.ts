import { resolveAnchor, type Resolution, type ScorroAnchor } from "./anchors";
import { blockAt, blockCount, findMatches, readingInput, snapshot, validMatch, type ScorroDocument, type ScorroInput, type ScorroMatch } from "./document";
import { loadDocument } from "./loader";
import { finishBlocks, planEdit, simpleFragment } from "./incremental";
import { hasFigures } from "./render";
import { selectionAnchor, transferBlocks } from "./render-anchor";
import { blocksOf, matchRange, mountPage, observePosition, patchPage, place, prepareDestination, prepareReflow, reveal, scrollToMatch, type Place, type Stage } from "./surface";

export { blocksOf, matchRange, mountPage, observePosition, place, prepareDestination, prepareReflow, prepareFonts, prepareReader, reveal, scrollToMatch } from "./surface";
export type { Place, ReadingState, Stage } from "./surface";

type Identity = Pick<ScorroInput, "id" | "revision">;
export type ReaderMatch = Identity & ScorroMatch;
export type ReaderPlace = Identity & Place;
export type ReaderState = Identity & { stage: Stage; drawn: number; total?: number; navigable?: boolean };
export type ReaderLink = Identity & { href: string; label: string; block?: number };

export interface ReaderAppearance {
  theme?: "paper" | "white" | "dusk" | "deep";
  font?: "serif" | "sans";
  /** CSS pixels, ems and a unitless multiplier respectively. Null restores the default. */
  fontSize?: number | null;
  width?: number | null;
  lineHeight?: number | null;
}

export interface ReaderOptions extends ReaderAppearance {
  label?: string;
  onState?: (state: ReaderState) => void;
  /** The host decides whether to navigate. No URL is followed automatically. */
  onLink?: (link: ReaderLink) => void;
}

export interface ScorroReader {
  readonly document: ScorroDocument | undefined;
  /** Resolves after the final append. Pass a completed document to reuse its parse. A new open cancels a pending one. */
  open(input: ScorroInput | ScorroDocument, signal?: AbortSignal): Promise<ScorroDocument>;
  /** Replace the current snapshot. Verified local edits keep the mounted page. Other changes use open. */
  update(input: ScorroInput, signal?: AbortSignal): Promise<ScorroDocument>;
  find(query: string, limit?: number): { matches: ReaderMatch[]; truncated: boolean; tooLong?: boolean };
  selection(): ScorroAnchor | undefined;
  goTo(block: number): boolean;
  reveal(match: ReaderMatch): boolean;
  revealAnchor(anchor: ScorroAnchor): Resolution;
  location(): ReaderPlace | undefined;
  restore(location: ReaderPlace): boolean;
  setAppearance(options: ReaderAppearance): void;
  /** Release the current revision. The reader can open another. */
  close(): void;
  /** Cancel outstanding work and remove only this reader's DOM. */
  dispose(): void;
}

function appearance(view: HTMLElement, options: ReaderAppearance) {
  const values = [
    ["--sc-size", options.fontSize, "px"],
    ["--sc-width", options.width, "em"],
    ["--sc-leading", options.lineHeight, ""],
  ] as const;
  for (const [, value] of values) {
    if (value != null && (!Number.isFinite(value) || value <= 0)) throw new RangeError("Invalid reading dimension");
  }
  for (const [name, value, unit] of values) {
    if (value === null) view.style.removeProperty(name);
    else if (value !== undefined) view.style.setProperty(name, value + unit);
  }
  if (options.theme) view.dataset.paper = options.theme;
  if (options.font) view.style.setProperty("--sc-prose", options.font === "sans" ? "var(--sc-sans)" : "var(--sc-serif)");
}

/** Update a complete mounted page. An undefined result requires reopening.
 * For a deferred edit the caller must still own this revision when applying it. */
export function updatePage(page: HTMLElement, view: HTMLElement, doc: ScorroDocument, source: ScorroInput) {
  // Local image grants and metadata belong to the original renderer.
  if (hasFigures(doc) || doc.input.revision === source.revision) return;
  const input = snapshot(source);
  const edit = planEdit(doc, input);
  if (!edit) return;
  if ("source" in edit) {
    const apply = (fragment: ScorroDocument) => {
      if (fragment.partial || fragment.input.text !== edit.source.text) return;
      const result = finishBlocks(doc, input, edit, fragment);
      if (result && patchPage(page, view, doc, result.doc, result.edit)) return result.doc;
    };
    const fragment = simpleFragment(doc, edit);
    return fragment ? apply(fragment) : { source: edit.source, apply };
  }
  const elements = blocksOf(page);
  const paragraph = elements[edit.block];
  const leaf = paragraph?.childNodes[edit.child];
  if (!(paragraph instanceof HTMLParagraphElement) || !page.contains(paragraph) ||
      !(leaf instanceof Text) || leaf.data !== edit.before || !transferBlocks(doc, edit.doc, page, paragraph, edit.block))
    return;

  // Keep native ranges in the unchanged prefix and suffix of this leaf.
  const { before, after } = edit;
  const length = Math.min(before.length, after.length);
  let start = 0, tail = 0;
  while (start < length && before[start] === after[start]) start++;
  while (tail < length - start && before.at(-1 - tail) === after.at(-1 - tail)) tail++;
  leaf.replaceData(start, before.length - start - tail, after.slice(start, after.length - tail));
  return edit.doc;
}

/** Mount a framework-independent reader inside an empty, sized host. */
export function createReader(host: HTMLElement, options: ReaderOptions = {}): ScorroReader {
  if (host.ownerDocument !== document || host.childNodes.length) throw new Error("Use an empty host in this document");
  const view = document.createElement("div");
  view.className = "scorro sc-scroll sc-embed";
  view.tabIndex = 0;
  view.setAttribute("role", "region");
  view.setAttribute("aria-label", options.label || "Reading pane");
  appearance(view, options);
  const page = document.createElement("article");
  page.className = "scorro-page";
  view.append(page);
  host.append(view);

  let disposed = false, generation = 0;
  let doc: ScorroDocument | undefined;
  let complete = false;
  let pending: AbortController | undefined;
  let release: (() => void) | undefined;
  const current = (key: Identity) => doc && key.id === doc.input.id && key.revision === doc.input.revision;
  const canceled = () => new DOMException("Reading was canceled.", "AbortError");
  function close() {
    pending?.abort();
    pending = undefined;
    generation++;
    release?.();
    release = undefined;
    doc = undefined;
    complete = false;
    view.scrollTop = 0;
    view.removeAttribute("aria-busy");
  }

  function checked(source: ScorroInput | ScorroDocument, signal?: AbortSignal) {
    if (disposed) throw new Error("Reader has been disposed");
    if (signal?.aborted) throw canceled();
    const { input: raw, prepared } = readingInput(source);
    const input = snapshot(raw);
    const { id, revision } = input;
    if ([id, revision].some(s => typeof s !== "string" || !s.trim() || s.length > 4096) || typeof input.text !== "string")
      throw new TypeError("A document needs a nonempty ID and revision, and Markdown text");
    if (current(input) && doc!.input.text !== input.text) throw new Error("Changed text requires a new revision");
    return { input, prepared };
  }

  async function update(source: ScorroInput, signal?: AbortSignal) {
    const { input } = checked(source, signal);
    pending?.abort();
    pending = undefined;
    if (!complete || !doc) return open(input, signal);
    if (current(input)) return doc;
    const patch = updatePage(page, view, doc, input);
    if (!patch) return open(input, signal);
    if (!("apply" in patch)) return publish(patch);
    const previous = doc;
    // Keep the complete page interactive while a worker parses only
    // the bounded replacement. A later request always wins.
    const controller = pending = new AbortController();
    const abort = () => controller.abort();
    signal?.addEventListener("abort", abort, { once: true });
    try {
      const fragment = await loadDocument(patch.source, controller.signal);
      if (pending !== controller || controller.signal.aborted || doc !== previous) throw canceled();
      const next = patch.apply(fragment);
      if (next) return publish(next);
    } finally {
      signal?.removeEventListener("abort", abort);
      if (pending === controller) pending = undefined;
    }
    return open(input, signal);
  }

  function publish(next: ScorroDocument) {
    doc = next;
    const { id, revision } = next.input;
    const total = blockCount(doc);
    if (options.onState) queueMicrotask(() => {
      if (doc === next) options.onState?.({ id, revision, stage: "ready", drawn: total, total, navigable: true });
    });
    return doc;
  }

  async function open(source: ScorroInput | ScorroDocument, signal?: AbortSignal) {
    const { input, prepared } = checked(source, signal);
    const { id, revision } = input;
    close();
    const request = generation;
    view.setAttribute("aria-busy", "true");
    function notify(stage: Stage, total?: number, navigable?: boolean) {
      if (!options.onState) return;
      const drawn = blocksOf(page).length;
      // Host callbacks may replace or dispose the reader. Keep them outside
      // the rendering transaction and suppress superseded notifications.
      queueMicrotask(() => {
        if (request === generation && (!complete || current(input))) options.onState?.({ id, revision, stage, drawn, total, navigable });
      });
    }
    notify("loading");
    return new Promise<ScorroDocument>((resolve, reject) => {
      function abort() {
        if (request === generation) close();
      }
      function settled() {
        signal?.removeEventListener("abort", abort);
        view.removeAttribute("aria-busy");
      }
      let unobserve: (() => void) | undefined;
      const stop = mountPage(page, view, prepared ?? input, state => {
        if (request !== generation) return;
        const navigable = state.stage === "ready" || state.navigable;
        if (navigable && state.doc) {
          doc = state.doc;
          unobserve ??= observePosition(view, page);
        }
        notify(state.stage, state.doc?.partial ? undefined : state.doc?.root.children.length, navigable);
        if (state.stage === "ready" && state.doc) {
          complete = true;
          settled();
          resolve(state.doc);
        } else if (state.stage === "failed") {
          doc = undefined;
          unobserve?.();
          settled();
          stop();
          release = undefined;
          reject(new Error(state.error));
        }
      }, !options.onLink ? undefined : (href, label, block) => {
        if (request === generation && doc) options.onLink?.({ id: doc.input.id, revision: doc.input.revision, href, label, block });
      });
      release = () => {
        settled();
        unobserve?.();
        stop();
        if (!complete) reject(canceled());
      };
      signal?.addEventListener("abort", abort, { once: true });
    });
  }

  function location(): ReaderPlace | undefined {
    if (!doc || !blockCount(doc)) return;
    return { id: doc.input.id, revision: doc.input.revision, ...place(view, page) };
  }
  function jump(target: Place) {
    if (!doc || !Number.isInteger(target.block) || !blockAt(doc, target.block) || !Number.isFinite(target.fraction)) return false;
    prepareDestination(page, target.block);
    reveal(view, page, target);
    return true;
  }
  function showMatch(match: ScorroMatch) {
    if (!doc || !validMatch(doc, match)) return false;
    const { block } = match;
    prepareDestination(page, block);
    const element = blocksOf(page)[block];
    scrollToMatch(view, element, matchRange(doc, match, element));
    return true;
  }

  return {
    get document() { return complete ? doc : undefined; },
    open, update,
    find(query, limit) {
      if (!doc) return { matches: [], truncated: true };
      if (limit !== undefined && (!Number.isSafeInteger(limit) || limit < 0)) throw new RangeError("Invalid match limit");
      const { id, revision } = doc.input;
      const result = findMatches(doc, query, limit);
      return { ...result, matches: result.matches.map(m => ({ id, revision, ...m })) };
    },
    selection: () => complete && doc ? selectionAnchor(page, doc) : undefined,
    goTo: block => jump({ block, fraction: 0 }),
    reveal: match => !!current(match) && showMatch(match),
    revealAnchor(anchor) {
      const resolution = resolveAnchor(doc, anchor);
      if (resolution.status === "unchanged" || resolution.status === "moved") showMatch(resolution.match);
      return resolution;
    },
    location,
    restore: target => !!current(target) && jump(target),
    setAppearance(next) {
      if (disposed) throw new Error("Reader has been disposed");
      const from = location();
      const type = view.style.cssText;
      appearance(view, next);
      if (from) {
        if (type !== view.style.cssText) prepareReflow(page, from.block);
        jump(from);
      }
    },
    close,
    dispose() {
      if (disposed) return;
      disposed = true;
      close();
      view.remove();
    },
  };
}
