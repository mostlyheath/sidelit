import { blockAt, type ScorroDocument } from "./document";
import { transferBlocks } from "./render-anchor";

const samples = new WeakMap<HTMLElement, { code: HTMLElement; appended(code: HTMLElement): void }>();

// Keep the native text node (and live ranges in it) when only the end
// grows. The verified structural fragment already excludes diagrams.
export function appendCode(page: HTMLElement, previous: ScorroDocument, next: ScorroDocument,
  index: number, pre: HTMLElement) {
  const sample = samples.get(pre);
  if (!sample) return false;
  const before = blockAt(previous, index), after = blockAt(next, index);
  if (before.type !== "code" || after.type !== "code" || before.lang !== after.lang ||
      !before.value || after.value.length > 32768 || !after.value.startsWith(before.value)) return false;
  const { code } = sample;
  if (pre.firstChild !== code || code.nextSibling ||
      code.dataset.language !== (before.lang ?? undefined)) return false;
  const leaf = code.lastChild;
  if (!(leaf instanceof Text) || code.childNodes.length > 128 || code.textContent !== before.value ||
      Array.from(code.childNodes).some(node => !(node instanceof Text)) ||
      !transferBlocks(previous, next, page, pre, index)) return false;
  if (after.value.length > before.value.length) {
    // Editing a large text node can reshape the entire sample immediately.
    // Cap fragmentation on long streams. Keep surrogate pairs together
    // when a Unicode scalar arrives across successive snapshots.
    const extra = after.value.slice(before.value.length);
    if (code.childNodes.length >= 128 || /[\uD800-\uDBFF]$/.test(leaf.data)) leaf.appendData(extra);
    else code.append(extra);
    sample.appended(code);
  }
  return true;
}

// A document-wide registry can serve multiple panes. Each code block owns
// only its ranges. Static ranges leave the original text node and native
// selection intact and don't track edits elsewhere on the page.
function paint(leaf: Text, tokens: [number, number, string][]) {
  const groups = new Map<string, StaticRange[]>();
  let offset = 0, end = leaf.length;
  for (const [from, to, style] of tokens) {
    const name = "scorro-code-" + style;
    let ranges = groups.get(name);
    if (!ranges) groups.set(name, ranges = []);
    // Lezer emits non-overlapping spans in order. A token can cross
    // several appended text nodes, but each boundary is visited once.
    while (from >= end) {
      if (!(leaf.nextSibling instanceof Text)) return;
      leaf = leaf.nextSibling;
      offset = end;
      end += leaf.length;
    }
    const startContainer = leaf, startOffset = from - offset;
    while (to > end) {
      if (!(leaf.nextSibling instanceof Text)) return;
      leaf = leaf.nextSibling;
      offset = end;
      end += leaf.length;
    }
    ranges.push(new StaticRange({ startContainer, endContainer: leaf, startOffset, endOffset: to - offset }));
  }
  function clear() {
    for (const [name, ranges] of groups) {
      const layer = CSS.highlights.get(name);
      if (!layer) continue;
      for (const range of ranges) layer.delete(range);
      if (!layer.size) CSS.highlights.delete(name);
    }
  }
  try {
    for (const [name, ranges] of groups) {
      let layer = CSS.highlights.get(name);
      if (!layer) {
        layer = new Highlight();
        layer.priority = -1; // A host's Find and annotations take precedence.
        CSS.highlights.set(name, layer);
      }
      for (const range of ranges) layer.add(range);
    }
    return clear;
  } catch {
    clear();
  }
}

interface Job { clear?: () => void }

export function codePainter() {
  let observer: IntersectionObserver | undefined;
  const labels = new WeakMap<Element, string>();
  const active = new Map<Element, Job>();
  let closed = false;

  async function color(code: Element, job: Job, label: string) {
    const leaf = code.firstChild;
    if (!(leaf instanceof Text)) return;
    const text = code.textContent!;
    if (text.length > 32768 || code.childElementCount) return;
    const current = () => active.get(code) === job && code.isConnected &&
      code.firstChild === leaf && code.textContent === text && !code.childElementCount;
    try {
      const { tokenizer } = await import("./syntax-tokens");
      if (!current()) return;
      const parse = await tokenizer(label);
      if (!parse || !current()) return;
      await new Promise<void>(resolve => {
        if (typeof requestIdleCallback === "function") requestIdleCallback(() => resolve(), { timeout: 300 });
        else setTimeout(resolve, 0);
      });
      if (!current()) return;
      const tokens = parse(text);
      if (tokens?.length) job.clear = paint(leaf, tokens);
    } catch {
      // A missing grammar chunk or malformed sample must leave readable code.
    }
  }

  function refresh(code: Element) {
    const label = labels.get(code);
    if (!label || closed) return;
    active.get(code)?.clear?.();
    const job: Job = {};
    active.set(code, job);
    void color(code, job, label);
  }

  function visibility(entries: IntersectionObserverEntry[]) {
    if (closed) return;
    for (const { target, isIntersecting } of entries) {
      const previous = active.get(target);
      if (!isIntersecting || !target.isConnected) {
        previous?.clear?.();
        active.delete(target);
        if (!target.isConnected) observer?.unobserve(target);
      } else if (!previous) refresh(target);
    }
  }

  function observe(code: HTMLElement, language: string, size: number) {
    if (closed || !size || size > 32768 || language.length > 64 ||
        /^(?:text|plain|plaintext|txt|none)$/i.test(language) ||
        typeof Highlight !== "function" || typeof Highlight.prototype.add !== "function" ||
        typeof Highlight.prototype.delete !== "function" || typeof StaticRange !== "function" ||
        typeof IntersectionObserver !== "function" || typeof CSS === "undefined" || !CSS.highlights) return;
    labels.set(code, language.toLowerCase());
    observer ??= new IntersectionObserver(visibility, { rootMargin: "160px" });
    observer.observe(code);
  }

  function dispose() {
    closed = true;
    observer?.disconnect();
    for (const job of active.values()) job.clear?.();
    active.clear();
  }

  function appended(code: HTMLElement) {
    // Invalidate only a visible sample. Its new suffix can change the
    // grammar of earlier lines, even when their text is identical.
    if (active.has(code)) refresh(code);
  }
  function register(pre: HTMLElement, code: HTMLElement) {
    samples.set(pre, { code, appended });
  }

  return { observe, dispose, register };
}
