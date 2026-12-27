import "@sidelit/scorro/page.css";
import "./index.css";
import { readAnchor, resolveAnchor, type ScorroDocument, type ScorroInput, type ScorroMatch } from "@sidelit/scorro";
import { loadDocument, proseDocument } from "@sidelit/scorro/loader";
import {
  blocksOf, createReader, createSectionView, matchRange, place, prepareReader,
  type ReaderAppearance, type ReaderLink, type ReaderMatch, type ReaderPlace,
  type ScorroReader, type SectionView,
} from "@sidelit/scorro/reader";

type Settings = ReaderAppearance & { margin?: number };
type Open = ScorroInput & {
  type: "open"; settings?: Settings; position?: string; find?: string; marks?: string[]; sections?: boolean;
};
type Command = Open | { type: "find"; query: string } | { type: "jump"; block: number }
  | { type: "next" | "previous" | "nextSection" | "previousSection" | "back" | "flush" | "clearSelection" }
  | { type: "settings"; settings: Settings } | { type: "restore"; position: string }
  | { type: "marks"; marks: string[] } | { type: "reveal"; anchor: string };

declare global {
  interface Window {
    sidelit: (message: Command) => void;
    webkit: { messageHandlers: { reader: { postMessage(data: object): void } } };
  }
}

const host = document.querySelector<HTMLElement>("#reader")!;

const scroller = () => host.querySelector<HTMLElement>(".scorro")!;
const article = () => host.querySelector<HTMLElement>(".scorro-page")!;
function decode(value: string) {
  try { return JSON.parse(value); } catch { return undefined; }
}

class Session {
  constructor(private id: string, private revision: string) {}

  send(type: string, fields?: object) {
    if (this.active) window.webkit.messageHandlers.reader.postMessage({
      v: 1, type, id: this.id, revision: this.revision, ...fields,
    });
  }

  private controller = new AbortController();
  private full?: ScorroReader;
  private section?: SectionView;
  private doc?: ScorroDocument;
  private settings: Settings = {};
  private marks: string[] = [];
  private painted = new Map<Range, string>();
  private history: ReaderPlace[] = [];
  private results: ReaderMatch[] = [];
  private truncated = false;
  private current = 0;
  private sequence = 0;
  private timeout = 0;
  private start = performance.now();
  private first?: Promise<number>;
  private pending?: string;
  private mounted = false;

  private get view() { return this.full ?? this.section; }
  private get active() { return !this.controller.signal.aborted; }
  private elapsed() { return Math.round(performance.now() - this.start); }

  dispose() {
    clearTimeout(this.timeout);
    this.controller.abort();
    this.view?.dispose();
    CSS.highlights?.delete("sidelit-find");
    CSS.highlights?.delete("sidelit-mark");
  }

  // Count the first frame opportunity after a nonempty mount. The app
  // separately measures cold WebKit startup and native snapshot loading.
  private readable() {
    this.first ??= new Promise<number>(resolve => {
      requestAnimationFrame(() => requestAnimationFrame(() => resolve(this.elapsed())));
    });
    return this.first;
  }

  async open(input: Open) {
    this.settings = { font: "sans", ...input.settings };
    this.marks = input.marks ?? [];
    this.pending = input.position ? undefined : input.find;
    const { signal } = this.controller;
    host.style.setProperty("--margin", (this.settings.margin ?? 22) + "px");
    const initial = this.settings;
    const options = { ...initial, onLink: this.follow };
    const model = proseDocument(input);
    if (input.sections) {
      this.doc = model ?? await loadDocument(input, signal);
      if (!this.active) return;
      this.section = createSectionView(host, this.doc, options);
    } else {
      this.full = createReader(host, { ...options, onState: state => {
        if (state.drawn) this.readable();
      } });
      this.doc = await this.full.open(model ?? input, signal);
      if (!this.active) return;
    }
    const first = this.readable();
    // A saved position near the end can clamp to an incorrect bottom when
    // measured before local text and math fonts have finished loading.
    await new Promise(requestAnimationFrame);
    await document.fonts.ready;
    if (!this.active) return;
    host.addEventListener("scroll", () => {
      if (!this.timeout) this.timeout = window.setTimeout(() => this.report(), 160);
    }, { signal, passive: true, capture: true });
    document.addEventListener("selectionchange", () => {
      const anchor = this.view?.selection();
      this.send("selection", { anchor: anchor ? JSON.stringify(anchor) : "", text: anchor?.quote ?? "" });
    }, { signal });
    host.addEventListener("click", event => {
      if (event.defaultPrevented || !getSelection()?.isCollapsed || !(event.target instanceof Element) ||
          event.target.closest("a, button, input, details, dialog")) return;
      // Use the live rects so taps follow reflow, zoom and horizontal scrolling.
      for (const [range, anchor] of this.painted) {
        if (!range.intersectsNode(event.target)) continue;
        for (const rect of range.getClientRects()) {
          if (event.clientX >= rect.left && event.clientX <= rect.right &&
              event.clientY >= rect.top && event.clientY <= rect.bottom) {
            this.send("highlight", { anchor });
            return;
          }
        }
      }
      this.send("tap");
    }, { signal });

    this.mounted = true;
    if (this.settings !== initial) this.appearance();
    if (input.position) this.restore(decode(input.position));
    this.paintMarks();
    if (this.pending) this.find(this.pending);
    this.report();
    const firstMs = await first;
    if (!this.active) return;
    this.send("ready", {
      headings: this.doc.headings.map(({ title, block, depth }) => ({ text: title.slice(0, 240), block, depth })),
      firstMs, readyMs: this.elapsed(),
    });
  }

  private appearance() {
    const { margin = 22, ...style } = this.settings;
    const spot = this.location();
    host.style.setProperty("--margin", margin + "px");
    if (this.section && this.doc) {
      // SectionView does not have setAppearance. Avoid replacing its DOM,
      // since a native text selection may be active.
      const view = scroller();
      if (style.theme) view.dataset.paper = style.theme;
      if (style.font) view.style.setProperty("--sc-prose", "var(--sc-" + style.font + ")");
      if (style.fontSize) view.style.setProperty("--sc-size", style.fontSize + "px");
      if (style.lineHeight) view.style.setProperty("--sc-leading", String(style.lineHeight));
    } else this.full?.setAppearance(style);
    if (spot) this.restore(spot);
  }

  private location(): ReaderPlace | undefined {
    if (!this.section || !this.doc) return this.full?.location();
    const { id, revision } = this.doc.input;
    if (scroller().scrollTop < 1) return { id, revision, block: this.section.range.start, fraction: 0 };
    return { id, revision, ...place(scroller(), article()) };
  }

  private report() {
    clearTimeout(this.timeout);
    this.timeout = 0;
    const spot = this.location();
    if (!this.doc || !spot) return;
    const { block } = spot;
    const total = this.doc.root.children.length;
    const { start, end } = this.section?.range ?? { start: 0, end: total };
    const view = scroller();
    const ratio = view.scrollTop / Math.max(1, view.scrollHeight - view.clientHeight);
    const progress = (start + (end - start) * Math.min(1, Math.max(ratio, 0))) / Math.max(1, total);
    const title = this.doc.headings.findLast(h => h.block <= block)?.title.slice(0, 160) ?? "";
    this.send("position", { position: JSON.stringify({ v: 1, ...spot }), progress, block, title,
      hasPrevious: start > 0, hasNext: end < total });
  }

  private element(block: number) {
    return this.section ? article().querySelector<HTMLElement>(`[data-block="${block}"]`) : blocksOf(article())[block];
  }

  private restore(spot?: ReaderPlace & { v?: number }) {
    if (!spot || (spot.v !== undefined && spot.v !== 1) || spot.id !== this.doc?.input.id || spot.revision !== this.doc.input.revision ||
        !Number.isFinite(spot.fraction) || !Number.isInteger(spot.block)) return;
    if (this.full) this.full.restore(spot);
    else if (this.section?.goTo(spot.block)) {
      const rect = this.element(spot.block)?.getBoundingClientRect();
      if (!spot.fraction && spot.block === this.section.range.start) scroller().scrollTop = 0;
      else if (rect) scroller().scrollTop += rect.top - scroller().getBoundingClientRect().top - 24 + rect.height * spot.fraction;
    }
    this.arrived();
  }

  private arrived() {
    if (this.section) {
      this.paintMarks();
      this.paintSearch();
    }
    this.report();
  }

  private follow = ({ href, block }: ReaderLink) => {
    if (block === undefined) {
      if (href.length <= 4096 && /^https?:\/\//i.test(href)) this.send("link", { url: href });
      return;
    }
    const spot = this.location();
    if (!this.view?.goTo(block)) return;
    if (spot) {
      this.history.push(spot);
      if (this.history.length > 64) this.history.shift();
      this.send("history", { canGoBack: true });
    }
    this.arrived();
  };

  // Never use an offset or quote on its own to attach a private note.
  private verified(value: string) {
    const result = readAnchor(decode(value));
    if (result.status !== "ok" || result.anchor.revision !== this.revision) return;
    const resolution = resolveAnchor(this.doc, result.anchor);
    if (resolution.status === "unchanged") return resolution.match;
  }

  private range(match: ScorroMatch) {
    const el = this.element(match.block);
    if (el && this.doc) return matchRange(this.doc, match, el);
  }

  private paintMarks() {
    this.painted.clear();
    if (!CSS.highlights) return;
    const layer = new Highlight();
    for (const value of this.marks) {
      const match = this.verified(value);
      const range = match && this.range(match);
      if (range) {
        layer.add(range);
        this.painted.set(range, value);
      }
    }
    CSS.highlights.set("sidelit-mark", layer);
  }

  private paintSearch() {
    if (!CSS.highlights) return;
    const match = this.results[this.current];
    const range = match && this.range(match);
    if (range) CSS.highlights.set("sidelit-find", new Highlight(range));
    else CSS.highlights.delete("sidelit-find");
  }

  private find(query: string) {
    const start = performance.now();
    const result = this.view!.find(query, 10000);
    this.results = result.matches;
    this.truncated = !!(result.truncated || result.tooLong);
    this.current = 0;
    this.show(start);
  }

  private show(start: number) {
    const sequence = ++this.sequence;
    const match = this.results[this.current];
    if (match && this.view?.reveal(match)) {
      this.arrived();
      requestAnimationFrame(() => requestAnimationFrame(() => {
        if (!this.active || this.sequence !== sequence) return;
        const rect = this.range(match)?.getBoundingClientRect();
        const pane = scroller().getBoundingClientRect();
        if (rect && rect.bottom > pane.top && rect.top < pane.bottom && rect.left < pane.right && rect.right > pane.left)
          this.send("visible", { visibleMs: this.elapsed(), block: match.block });
      }));
    }
    this.paintSearch();
    this.send("results", { index: match ? this.current + 1 : 0, count: this.results.length,
      truncated: this.truncated, searchMs: performance.now() - start });
  }

  run(message: Command) {
    if (message.type === "open") {
      this.open(message).catch(() => { if (this.active) this.send("error"); });
      return;
    }
    if (message.type === "settings") this.settings = message.settings;
    if (message.type === "marks") this.marks = message.marks;
    if (!this.mounted || !this.doc) {
      if (message.type === "find") this.pending = message.query;
      return;
    }
    switch (message.type) {
      case "settings": this.appearance(); return;
      case "clearSelection": getSelection()?.removeAllRanges(); return;
      case "flush": this.report(); return;
      case "restore": this.restore(decode(message.position)); return;
      case "back":
        this.restore(this.history.pop());
        this.send("history", { canGoBack: !!this.history.length });
        return;
      case "marks": this.paintMarks(); return;
      case "reveal": {
        const match = this.verified(message.anchor);
        const { id, revision } = this.doc.input;
        if (match && this.view?.reveal({ id, revision, ...match })) this.arrived();
        return;
      }
      case "find": this.find(message.query); return;
      case "next": case "previous":
        if (this.results.length) {
          this.current = (this.current + this.results.length + (message.type === "next" ? 1 : -1)) % this.results.length;
          this.show(performance.now());
        }
        return;
      case "jump":
        if (this.view?.goTo(message.block)) this.arrived();
        return;
      case "nextSection": case "previousSection":
        if (this.section) {
          const target = message.type === "nextSection" ? this.section.range.end : this.section.range.start - 1;
          if (this.section.goTo(target)) {
            scroller().scrollTop = 0;
            this.arrived();
          }
        }
        return;
    }
  }
}

let current: Session | undefined;
window.sidelit = message => {
  if (message.type === "open") {
    current?.dispose();
    current = new Session(message.id, message.revision);
  }
  try { current?.run(message); } catch { current?.send("error"); }
};
prepareReader();
