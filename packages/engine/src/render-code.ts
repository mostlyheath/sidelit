// A document-wide registry can serve multiple panes. Each code block owns
// only its ranges. Static ranges leave the original text node and native
// selection intact and don't track edits elsewhere on the page.
function paint(leaf: Text, tokens: [number, number, string][]) {
  const groups = new Map<string, StaticRange[]>();
  for (const [from, to, style] of tokens) {
    const name = "scorro-code-" + style;
    let ranges = groups.get(name);
    if (!ranges) groups.set(name, ranges = []);
    ranges.push(new StaticRange({ startContainer: leaf, endContainer: leaf, startOffset: from, endOffset: to }));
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
    const text = leaf.data;
    const current = () => active.get(code) === job && code.isConnected &&
      code.firstChild === leaf && leaf.data === text;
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

  function visibility(entries: IntersectionObserverEntry[]) {
    if (closed) return;
    for (const { target, isIntersecting } of entries) {
      const previous = active.get(target);
      if (!isIntersecting || !target.isConnected) {
        previous?.clear?.();
        active.delete(target);
        if (!target.isConnected) observer?.unobserve(target);
      } else if (!previous) {
        const label = labels.get(target);
        if (!label) continue;
        const job: Job = {};
        active.set(target, job);
        void color(target, job, label);
      }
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

  return { observe, dispose };
}
