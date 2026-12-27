import type { Definition, Nodes, Parents, Table } from "mdast";
import { indexRichBlocks, visitParagraph, type ScorroDocument } from "./document";
import { diagramRenderer, mathRenderer } from "./render-graphics";
import { blockRegistry, registerCell } from "./render-anchor";
import { codePainter } from "./render-code";

export { expandMedia } from "./render-zoom";
export { installMathSelection } from "./render-selection";
export { selectionAnchor } from "./render-anchor";

export interface RendererOptions {
  signal?: AbortSignal;
  /** Share link listeners across blocks. Abort or create a new renderer on this element to detach. */
  container?: HTMLElement;
  /** An explicit activation only. The consumer authorizes the destination and performs navigation. */
  onLink?: (href: string, anchor: HTMLElement) => void;
}

export interface ScorroRenderer {
  /** Without a scheduler the block is complete on return. A scheduled slice
   * returns true while there are more rows to append to the same table. */
  renderBlock(index: number, deferRows?: (append: () => boolean) => void): HTMLElement;
  /** Resolve local destinations without mounting the entire document. Accepts a leading #. */
  targetBlock(fragment: string): number | undefined;
}

function element<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string) {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text) el.textContent = text;
  return el;
}

// No href, src, id or HTML is copied from Markdown into the host page.
function permitted(link: string) {
  if (!link || link !== link.trim() || /[\u0000-\u001f\u007f\\]/.test(link) || link.startsWith("//")) return false;
  return !/^[^/?#]*:/.test(link) || /^(https?:\/\/|mailto:)/i.test(link);
}

type LinkFactory = (url: string, title?: string | null) => HTMLElement;
type Painter = ReturnType<typeof codePainter>;
const bindings = new WeakMap<HTMLElement, { detach: () => void; link: LinkFactory; syntax: Painter }>();

export interface ImageSource {
  readonly reference: string;
  readonly title?: string;
}

// The element must belong to this renderer and revision. Never take a file
// reference from a DOM attribute. Retaining a detached element keeps no tree.
const figures = new WeakMap<ScorroDocument, WeakMap<Element, ImageSource>>();

export function hasFigures(doc: ScorroDocument) {
  return figures.has(doc);
}

/** Local figure metadata only. The host must authorize any read. */
export function imageSource(doc: ScorroDocument, element: Element): ImageSource | undefined {
  return figures.get(doc)?.get(element);
}

function registerImage(doc: ScorroDocument, image: HTMLElement, reference: string, title?: string | null) {
  if (doc.partial || reference.length > 4096 || !permitted(reference) || reference.startsWith("/") ||
      reference.includes(":") || !/\.(?:png|jpe?g|gif|webp|svg)$/i.test(reference)) return;
  let registry = figures.get(doc);
  if (!registry) figures.set(doc, registry = new WeakMap());
  registry.set(image, Object.freeze({ reference, ...(title && { title }) }));
}

function linkRenderer({ container, signal, onLink }: RendererOptions, syntax: Painter): LinkFactory {
  // Only original elements from this renderer can activate a destination. Never read it back from the DOM.
  const urls = new WeakMap<Element, string>();
  function activate(event: MouseEvent | KeyboardEvent) {
    if (!onLink || signal?.aborted || event.defaultPrevented) return;
    if (event instanceof KeyboardEvent) {
      if (event.key !== "Enter" || event.repeat || event.isComposing) return;
    } else if (event.button !== 0) return;
    const boundary = container ?? event.currentTarget;
    if (!(boundary instanceof HTMLElement) || !(event.target instanceof Node) || !boundary.contains(event.target)) return;
    let el = event.target instanceof Element ? event.target : event.target.parentElement;
    while (el) {
      if (el !== boundary && el instanceof HTMLElement && bindings.has(el)) return;
      if (el instanceof HTMLAnchorElement) {
        const url = urls.get(el);
        if (url) {
          event.preventDefault();
          onLink(url, el);
        }
        return;
      }
      if (el === boundary) return;
      el = el.parentElement;
    }
  }

  if (signal?.aborted) syntax.dispose();
  else if (container) {
    bindings.get(container)?.detach();
    const detach = () => {
      syntax.dispose();
      container.removeEventListener("click", activate);
      container.removeEventListener("keydown", activate);
      signal?.removeEventListener("abort", detach);
      bindings.delete(container);
    };
    bindings.set(container, { detach, link, syntax });
    signal?.addEventListener("abort", detach, { once: true });
    if (onLink) {
      container.addEventListener("click", activate);
      container.addEventListener("keydown", activate);
    }
  } else signal?.addEventListener("abort", syntax.dispose, { once: true });
  // The private shell never receives a destination, title, children or handlers.
  // A host can modify any live link without affecting the next one.
  let shell: HTMLAnchorElement | undefined;
  let lastAllowed: string | undefined;
  function link(url: string, title?: string | null) {
    if (!onLink || signal?.aborted) return element("span");
    if (!lastAllowed || url !== lastAllowed) {
      if (!permitted(url)) return element("span");
      lastAllowed = url;
    }
    if (!shell) {
      shell = element("a");
      shell.setAttribute("role", "link");
      shell.tabIndex = 0;
    }
    const a = shell.cloneNode(false) as HTMLAnchorElement;
    if (title) a.title = title;
    urls.set(a, url);
    if (!container) {
      a.onclick = activate;
      a.onkeydown = activate;
    }
    return a;
  }
  return link;
}

function destination(raw: string) {
  const fragment = raw.replace(/^#/, "");
  try { return decodeURIComponent(fragment).toLowerCase(); }
  catch { return fragment.toLowerCase(); }
}

interface Footnote {
  anchor: string;
  number?: number;
}

// Staged fragments must register new anchors with the mounted page's
// private URL map without replacing its listener or destination index.
export function createPatchRenderer(doc: ScorroDocument, page: HTMLElement): ScorroRenderer {
  const binding = bindings.get(page);
  return binding ? renderer(doc, {}, binding.link, binding.syntax) : createRenderer(doc);
}

export function createRenderer(doc: ScorroDocument, options: RendererOptions = {}): ScorroRenderer {
  const syntax = codePainter();
  return renderer(doc, options, linkRenderer(options, syntax), syntax);
}

function renderer(doc: ScorroDocument, options: RendererOptions, link: LinkFactory, syntax: Painter): ScorroRenderer {
  const blocks = doc.root.children;
  const targets = new Map<string, number>();
  const registerBlock = blockRegistry(doc, targets, options.container);
  const drawDiagram = diagramRenderer(options.signal);
  const headings = new Map<number, string>();
  for (const { block, id } of doc.headings) {
    headings.set(block, id);
    targets.set(id.toLowerCase(), block);
  }
  const definitions = new Map<string, Definition>();
  const footnotes = new Map<string, Footnote>();
  const references = new Set<string>();
  const prepareMath = mathRenderer();
  const equations = new Map<Nodes, () => Node | undefined>();

  // References can precede their definitions, even in sections that have yet to be drawn.
  function index(node: Nodes, block: number) {
    if (node.type === "definition" && !definitions.has(node.identifier)) {
      definitions.set(node.identifier, node);
    } else if (node.type === "footnoteDefinition" && !footnotes.has(node.identifier)) {
      let anchor = "fn-" + node.identifier.toLowerCase();
      while (targets.has(anchor)) anchor += "-";
      targets.set(anchor, block);
      footnotes.set(node.identifier, { anchor });
    } else if (node.type === "footnoteReference") {
      references.add(node.identifier);
    } else if ((node.type === "math" || node.type === "inlineMath") && node.value.length <= 4000 && equations.size < 500) {
      equations.set(node, prepareMath(node.value, node.type === "math"));
    }
    if ("children" in node) for (const child of node.children) index(child, block);
  }
  indexRichBlocks(doc, index);
  let number = 0;
  for (const id of references) {
    const note = footnotes.get(id);
    if (note) note.number = ++number;
  }

  function children(parent: HTMLElement, node: Parents) {
    // A lone text child needs no JS Text wrapper. Keep the explicit empty
    // node when present so selection offsets still map one-to-one.
    const first = node.children[0];
    if (node.children.length === 1 && first.type === "text" && first.value) parent.textContent = first.value;
    else for (const child of node.children) parent.appendChild(draw(child, node));
    return parent;
  }

  function table(node: Table, deferRows?: (append: () => boolean) => void) {
    const wrap = element("div", "scorro-table");
    const grid = element("table");
    const head = grid.createTHead(), body = grid.createTBody();
    wrap.append(grid);
    function makeRow(index: number) {
      const row = node.children[index];
      const tr = element("tr");
      row.children.forEach((cell, col) => {
        const td = element(index ? "td" : "th");
        if (!index) td.scope = "col";
        const align = node.align?.[col];
        if (align) td.style.textAlign = align;
        registerCell(td, wrap, index, col);
        tr.append(children(td, cell));
      });
      return tr;
    }

    let i = 0;
    let probe: HTMLTableRowElement | undefined;
    const last = node.children.length - 1;
    function append() {
      const fragment = document.createDocumentFragment();
      let cells = 0;
      while (i < node.children.length && !(probe && i === last)) {
        (i ? fragment : head).append(makeRow(i));
        cells += node.children[i++].children.length;
        if (deferRows && cells >= 768) break;
      }
      body.insertBefore(fragment, probe ?? null);
      if (probe && i === last) {
        probe.removeAttribute("style");
        probe.removeAttribute("inert");
        probe = undefined;
        i++;
      }
      return i < node.children.length;
    }
    if (append()) {
      grid.className = "scorro-large";
      // The last row often holds the widest ID. Let native table layout
      // size it before paint, keeping the actual row in order but collapsed
      // until its turn. Avoid drawing interactive or expensive content early.
      const row = node.children[last];
      const span = row.position && row.position.end.offset! - row.position.start.offset!;
      if (i < last && span && span <= 2048 && row.children.length <= 64 &&
          row.children.every(cell => cell.children.every(child =>
            child.type === "text" || ((child.type === "strong" || child.type === "emphasis") &&
              child.children.every(token => token.type === "text"))))) {
        probe = makeRow(last);
        probe.style.visibility = "collapse";
        probe.setAttribute("inert", "");
        body.append(probe);
      }
      deferRows!(append);
    }
    return wrap;
  }

  function raw(node: Nodes) {
    const from = node.position?.start.offset, to = node.position?.end.offset;
    return from !== undefined && to !== undefined ? doc.input.text.slice(from, to) : "";
  }

  function paragraph(node: Extract<Nodes, { type: "paragraph" }>) {
    const p = element("p");
    const compact = visitParagraph(node, doc.input.text, (kind, value, identifier, raw) => {
      // Let the DOM create each text node without allocating a JS wrapper.
      if (kind === "text") p.append(value);
      else if (kind === "linkReference") {
        const target = definitions.get(identifier!);
        if (!target) return p.append(raw!);
        const a = link(target.url, target.title);
        a.textContent = value;
        p.appendChild(a);
      } else p.appendChild(element(kind === "strong" ? "strong" : "em", undefined, value));
    });
    return compact ? p : children(p, node);
  }

  function draw(node: Nodes, parent?: Parents): HTMLElement | Text {
    switch (node.type) {
      case "text": return document.createTextNode(node.value);
      case "heading": return children(element(`h${node.depth}`), node);
      case "paragraph": return paragraph(node);
      case "strong": return children(element("strong"), node);
      case "emphasis": return children(element("em"), node);
      case "delete": return children(element("del"), node);
      case "blockquote": return children(element("blockquote"), node);
      case "thematicBreak": return element("hr");
      case "break": return element("br");
      case "inlineCode": return element("code", undefined, node.value);
      case "code": {
        const pre = element("pre"), code = element("code", undefined, node.value);
        if (node.lang) code.dataset.language = node.lang;
        pre.append(code);
        if (node.lang?.toLowerCase() === "mermaid") return drawDiagram(node.value, pre);
        if (!doc.partial && node === blocks.at(-1)) syntax.register(pre, code);
        if (node.lang && !doc.partial) syntax.observe(code, node.lang, node.value.length);
        return pre;
      }
      case "inlineMath":
      case "math": {
        const formula = equations.get(node)?.();
        if (formula instanceof HTMLElement) return formula;
        return element(node.type === "math" ? "pre" : "code", "scorro-source", raw(node));
      }
      case "link": return children(link(node.url, node.title), node);
      case "linkReference": {
        const target = definitions.get(node.identifier);
        return target ? children(link(target.url, target.title), node) : document.createTextNode(raw(node));
      }
      case "definition": {
        // A zero-height box still has a document position for block-based restoration.
        const placeholder = element("div");
        placeholder.setAttribute("aria-hidden", "true");
        return placeholder;
      }
      case "image":
      case "imageReference": {
        const image = element("span", "scorro-image", node.alt || "Image");
        image.setAttribute("role", "img");
        image.setAttribute("aria-label", node.alt || "Image unavailable");
        image.title = "Image not loaded";
        // An image inside a link must never become a second action.
        if (parent?.type === "paragraph") {
          const source = node.type === "image" ? node : definitions.get(node.identifier);
          if (source) registerImage(doc, image, source.url, source.title);
        }
        return image;
      }
      case "list": {
        if (!node.ordered) return children(element("ul"), node);
        const ol = element("ol");
        if (node.start != null) ol.start = node.start;
        return children(ol, node);
      }
      case "listItem": {
        const item = children(element("li"), node);
        if (node.checked != null) {
          const check = element("input", "scorro-task");
          check.type = "checkbox";
          check.checked = node.checked;
          check.disabled = true;
          const first = item.firstElementChild;
          (first?.localName === "p" ? first : item).prepend(check);
        }
        return item;
      }
      case "table": return table(node);
      case "footnoteReference": {
        const note = footnotes.get(node.identifier);
        if (!note) return document.createTextNode(raw(node));
        const sup = element("sup", "scorro-reference");
        const a = link("#" + encodeURIComponent(note.anchor));
        a.textContent = String(note.number ?? node.identifier);
        a.setAttribute("aria-label", "Footnote " + a.textContent);
        sup.append(a);
        return sup;
      }
      case "footnoteDefinition": {
        const note = footnotes.get(node.identifier);
        const aside = element("aside", "scorro-footnote");
        aside.setAttribute("role", "doc-footnote");
        if (note) {
          aside.dataset.anchor = note.anchor;
          aside.append(element("sup", "scorro-reference", String(note.number ?? node.identifier)));
        }
        return children(aside, node);
      }
      // Inline and block HTML are inert source. Never apply data.hName, data.hProperties or data.hChildren.
      case "html": return element("code", "scorro-source", node.value);
      default: return element("code", "scorro-source", raw(node));
    }
  }

  return {
    renderBlock(index, deferRows) {
      const block = blocks[index];
      if (!block) throw new RangeError("No block at this position");
      const drawn = block.type === "table" ? table(block, deferRows) : draw(block);
      const el = drawn instanceof Text ? element("p", undefined, drawn.data) : drawn;
      el.setAttribute("data-block", String(index));
      registerBlock?.(el, index);
      const heading = headings.get(index);
      if (heading !== undefined) el.setAttribute("data-anchor", heading);
      return el;
    },
    targetBlock: fragment => targets.get(destination(fragment)),
  };
}
