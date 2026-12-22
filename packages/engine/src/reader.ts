import { resolveAnchor, type Resolution, type ScorroAnchor } from "./anchors";
import { blockText, findMatches, snapshot, type ScorroDocument, type ScorroInput, type ScorroMatch } from "./document";
import { selectionAnchor } from "./render-anchor";
import { blocksOf, matchRange, mountPage, observePosition, place, prepareDestination, prepareReflow, reveal, scrollToMatch, type Place, type Stage } from "./surface";

export { blocksOf, matchRange, mountPage, observePosition, place, prepareDestination, prepareReflow, prepareReader, reveal, scrollToMatch } from "./surface";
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
  /** Resolves after the final append. A new open cancels a pending one. */
  open(input: ScorroInput, signal?: AbortSignal): Promise<ScorroDocument>;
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
  let release: (() => void) | undefined;
  const current = (key: Identity) => doc && key.id === doc.input.id && key.revision === doc.input.revision;
  const canceled = () => new DOMException("Reading was canceled.", "AbortError");
  function close() {
    generation++;
    release?.();
    release = undefined;
    doc = undefined;
    complete = false;
    view.scrollTop = 0;
    view.removeAttribute("aria-busy");
  }

  async function open(source: ScorroInput, signal?: AbortSignal) {
    if (disposed) throw new Error("Reader has been disposed");
    if (signal?.aborted) throw canceled();
    const input = snapshot(source);
    const { id, revision } = input;
    if ([id, revision].some(s => typeof s !== "string" || !s.trim() || s.length > 4096) || typeof input.text !== "string")
      throw new TypeError("A document needs a nonempty ID and revision, and Markdown text");
    if (current(input) && doc!.input.text !== input.text) throw new Error("Changed text requires a new revision");
    close();
    const request = generation;
    view.setAttribute("aria-busy", "true");
    function notify(stage: Stage, total?: number, navigable?: boolean) {
      if (!options.onState) return;
      const drawn = blocksOf(page).length;
      // Host callbacks may replace or dispose the reader. Keep them outside
      // the rendering transaction and suppress superseded notifications.
      queueMicrotask(() => {
        if (request === generation) options.onState?.({ id, revision, stage, drawn, total, navigable });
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
      const stop = mountPage(page, view, input, state => {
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
        if (request === generation && doc) options.onLink?.({ id, revision, href, label, block });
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
    if (!doc?.root.children.length) return;
    return { id: doc.input.id, revision: doc.input.revision, ...place(view, page) };
  }
  function jump(target: Place) {
    if (!doc || !Number.isInteger(target.block) || !doc.root.children[target.block] || !Number.isFinite(target.fraction)) return false;
    prepareDestination(page, target.block);
    reveal(view, page, target);
    return true;
  }
  function showMatch(match: ScorroMatch) {
    const { block, start, end } = match;
    if (!doc || !Number.isInteger(block) || !doc.root.children[block]) return false;
    const text = blockText(doc, block);
    if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end <= start || end > text.length) return false;
    prepareDestination(page, block);
    const element = blocksOf(page)[block];
    scrollToMatch(view, element, matchRange(doc, match, element));
    return true;
  }

  return {
    get document() { return complete ? doc : undefined; },
    open,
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
