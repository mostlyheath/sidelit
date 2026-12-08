// Export as HTML and Print: the page as Read draws it, made into one file that runs nothing and asks the network for
// nothing (src/export-draw.tsx draws the page off screen and calls these).
//
// Three layers keep it inert. `buildPage` walks the drawn page and makes a new tree with createElement from the tables
// below, never from the page's own names: only these elements and attributes, each value checked, and document text
// only ever a text node or a checked attribute's value. `sanitizeExport` hands that tree's HTML to DOMPurify with the
// same tables, then `checkExport` reads DOMPurify's result node by node again; anything off the tables there refuses the
// export instead of leaving a part out. The file itself carries a Content-Security-Policy that allows only inline style,
// data: images, and data: fonts. Links stay links only to http, https, and mailto addresses, or to a place in the page.
// tests/export-page.test.ts and browser/export.spec.ts hold this.
import DOMPurify from "dompurify";

const XHTML = "http://www.w3.org/1999/xhtml";
const SVG = "http://www.w3.org/2000/svg";

/** The largest file an export writes: what Sidelit writes or reads for a document or one image (files.rs). */
export const EXPORT_LIMIT = 16 * 1024 * 1024;
export const TOO_LARGE_TO_EXPORT = "This page is too large to export: with its images inside, the file would pass 16 MiB.";
export const NOT_SAFE = "This page could not be exported safely, so nothing was written.";

type Check = (value: string) => boolean;
const NONE: Check = (value) => value === "";
const TEXT: Check = (value) => value.length <= 1000;
const COUNT: Check = (value) => /^-?\d{1,6}$/.test(value);
const SPAN: Check = (value) => /^[1-9]\d?$/.test(value);
const PIXELS: Check = (value) => /^\d{1,5}$/.test(value);
const TRUE: Check = (value) => value === "true";
const REL: Check = (value) => value === "noreferrer noopener";
const CLASSES: Check = (value) => value.length <= 1000 && value.split(" ").every((name) => /^[A-Za-z][\w-]{0,63}$/.test(name));
const ID: Check = (value) => /^[\p{L}\p{N}_.:-]{1,200}$/u.test(value);
const FRAGMENT = /^#[\p{L}\p{N}_.:-]{1,200}$/u;

/** An address a reader may follow from the file: http, https, or mailto, written out in full. Undefined for any other. */
export function webLink(value: string): string | undefined {
  if (!value || value.length > 2000 || /[\u0000-\u0020\u007f-\u009f"'<>\\`]/.test(value)) return undefined;
  let url: URL;
  try { url = new URL(value); } catch { return undefined; }
  if (url.protocol !== "http:" && url.protocol !== "https:" && url.protocol !== "mailto:") return undefined;
  if (url.protocol !== "mailto:" && !url.hostname) return undefined;
  return url.href.length <= 2000 && !/[\u0000-\u0020"'<>\\`]/.test(url.href) ? url.href : undefined;
}
const LINK: Check = (value) => webLink(value) === value || FRAGMENT.test(value);
/** An image as Rust hands it to the page: one of the kinds Sidelit reads, as base64. An SVG stays an image. */
export const IMAGE_DATA = /^data:image\/(?:png|jpeg|gif|webp|svg\+xml);base64,[A-Za-z0-9+/]*={0,2}$/;
const IMAGE: Check = (value) => IMAGE_DATA.test(value);

// CSS functions a style may call. None of them loads anything; `url`, `image-set`, and the like are not here, and
// quotes, backslashes, and at-rules cannot be written at all.
const STYLE_FUNCTIONS = new Set(["", "var", "calc", "min", "max", "clamp", "rgb", "rgba", "hsl", "hsla", "translate", "translatex", "translatey", "rotate", "scale"]);
/** A style attribute as KaTeX and Pele write them: declarations of plain values, nothing that can load. */
export function safeStyle(value: string): boolean {
  if (value.length > 4000 || !/^[\w\s.,%#()+\-*/:;]*$/.test(value)) return false;
  for (const declaration of value.split(";")) {
    if (!declaration.trim()) continue;
    const at = declaration.indexOf(":");
    const name = declaration.slice(0, at).trim(), body = declaration.slice(at + 1);
    if (at < 0 || !/^(?:--[\w-]+|-?[a-z][a-z-]*)$/i.test(name) || body.includes(":")) return false;
    for (const call of body.matchAll(/([\w-]*)\(/g)) if (!STYLE_FUNCTIONS.has(call[1].toLowerCase())) return false;
  }
  return true;
}
const STYLE: Check = safeStyle;
/** An SVG attribute's value: a reference to an element of the same drawing, but never to a file, page, or script. */
const SVG_VALUE: Check = (value) => value.length <= 200_000
  && !/[<>"\\]|javascript|data:|@import|expression|image|attr\(/i.test(value)
  && !/url/i.test(value.replace(/url\(#[\w.:-]{1,200}\)/g, ""));

const attributes = (...pairs: [string, Check][]) => new Map<string, Check>([["class", CLASSES], ...pairs]);
/** HTML elements in an exported page, each with the attributes it may keep. */
export const HTML_TAGS = new Map<string, Map<string, Check>>([
  ...["p", "div", "br", "hr", "blockquote", "pre", "code", "ul", "li", "dt", "dd", "caption", "thead", "tbody", "tfoot", "tr", "summary", "figure", "main",
    "kbd", "sub", "mark", "u", "ins", "del", "s", "small", "b", "i", "em", "strong"].map((tag) => [tag, attributes()] as const),
  ...["h1", "h2", "h3", "h4", "h5", "h6", "dl"].map((tag) => [tag, attributes(["id", ID])] as const),
  ["sup", attributes(["id", ID])],
  ["span", attributes(["style", STYLE], ["aria-hidden", TRUE])],
  ["ol", attributes(["start", COUNT])],
  ["table", attributes()],
  ["th", attributes(["colspan", SPAN], ["rowspan", SPAN])],
  ["td", attributes(["colspan", SPAN], ["rowspan", SPAN])],
  ["details", attributes(["open", NONE])],
  ["abbr", attributes(["title", TEXT])],
  ["a", attributes(["href", LINK], ["title", TEXT], ["id", ID], ["rel", REL], ["aria-label", TEXT])],
  ["img", attributes(["src", IMAGE], ["alt", TEXT], ["title", TEXT], ["width", PIXELS], ["height", PIXELS])],
]);
/** SVG elements: what Pele, KaTeX, and Sidelit's own icons draw. Nothing that links, loads, embeds HTML, or animates. */
export const SVG_TAGS = new Set(["svg", "g", "path", "rect", "circle", "ellipse", "line", "polyline", "polygon", "text", "tspan", "title", "desc", "defs",
  "marker", "clipPath", "linearGradient", "radialGradient", "stop"]);
/** SVG attributes, each value checked; no `href` of any kind. */
export const SVG_ATTRIBUTES = new Map<string, Check>([
  ["class", CLASSES], ["style", STYLE], ["id", ID],
  ...["d", "x", "y", "x1", "x2", "y1", "y2", "cx", "cy", "r", "rx", "ry", "width", "height", "points", "transform", "fill", "fill-opacity", "fill-rule",
    "stroke", "stroke-width", "stroke-dasharray", "stroke-dashoffset", "stroke-linecap", "stroke-linejoin", "stroke-miterlimit", "stroke-opacity", "opacity",
    "font-size", "font-weight", "font-family", "font-style", "text-anchor", "dominant-baseline", "alignment-baseline", "baseline-shift", "dx", "dy",
    "viewBox", "preserveAspectRatio", "role", "aria-roledescription", "aria-label", "aria-hidden", "gradientUnits", "gradientTransform", "offset",
    "stop-color", "stop-opacity", "refX", "refY", "markerWidth", "markerHeight", "orient", "markerUnits", "marker-start", "marker-mid", "marker-end",
    "clip-path", "clipPathUnits", "letter-spacing", "text-decoration", "visibility", "display", "vector-effect", "paint-order"].map((name) => [name, SVG_VALUE] as const),
]);
const SVG_BY_LOWER = new Map([...SVG_ATTRIBUTES].map(([name, check]) => [name.toLowerCase(), check]));
const SVG_TAG_BY_LOWER = new Map([...SVG_TAGS].map((name) => [name.toLowerCase(), name]));

/** The attributes `element` may keep, by its namespace and name; undefined for an element off the tables. */
function allowed(element: Element): Map<string, Check> | undefined {
  if (element.namespaceURI === XHTML) return HTML_TAGS.get(element.localName);
  if (element.namespaceURI === SVG && SVG_TAGS.has(element.localName)) return SVG_ATTRIBUTES;
  return undefined;
}

/** A code block as the document holds it: its text and how Read draws it. */
export interface CodeBlock {
  text: string;
  /** Spans of highlighted text and their classes, from the same grammars Read uses. */
  spans?: [number, number, string][];
  /** A diagram's drawing, sanitized as Read's is; or the sentence Read shows instead. */
  diagram?: { svg: Element } | { status: string };
}

export interface PageParts {
  code: CodeBlock[];
  /** Images whose bytes the page could not draw: they read as their description, as in Read. */
  broken?: Set<Element>;
}

const ALERTS = new Set(["note", "tip", "important", "warning", "caution"]);
const ALIGNS = new Set(["left", "center", "right", "justify"]);
const INLINE = new Set(["strong", "b", "em", "i", "code", "del", "s", "kbd", "sub", "sup", "mark", "u", "ins", "small", "abbr"]);
// Copied as they are, with no attributes but the ones handled below.
const PLAIN = new Set(["p", "h1", "h2", "h3", "h4", "h5", "h6", "blockquote", "pre", "ul", "ol", "li", "dl", "dt", "dd", "hr", "br", "caption",
  "thead", "tbody", "tfoot", "tr", "th", "td", "summary", ...INLINE]);
// Parts of the drawn page that are not what it reads as: hidden source, Crepe's and Sidelit's controls, and caret helpers.
const SKIPPED = [
  ".math-source", ".alert-source", ".sidelit-note-source", ".sidelit-html-source", ".sidelit-html-hidden", ".sidelit-removed",
  ".ProseMirror-separator", ".ProseMirror-trailingBreak", ".ProseMirror-gapcursor", ".prosemirror-virtual-cursor", ".label-wrapper",
  ".tools", ".handle", ".button-group", ".drag-preview", ".codemirror-host", ".preview-panel", "button",
].join(",");
/** The text under `node`, gathered without recursion, however deeply it nests. */
function wordsOf(node: Node): string {
  let words = "";
  const stack: Node[] = [node];
  while (stack.length) {
    const next = stack.pop()!;
    if (next.nodeType === 3) words += next.nodeValue ?? "";
    else for (let child = next.lastChild; child; child = child.previousSibling) stack.push(child);
  }
  return words;
}
/** How deeply the new tree nests, at most; `checkExport` allows twice as deep, for KaTeX's and Pele's own nesting. */
const MAX_DEPTH = 200;
const NUMBER = (value: string | undefined) => { const n = Number(value); return Number.isInteger(n) && n > 0 && n < 100_000 ? n : undefined; };

/**
 * A new tree for the page drawn in `root` (the editor's `.ProseMirror`), in `out`, made only of the tables' elements and
 * attributes. Code blocks come from `parts.code` in the order the page holds them.
 */
export function buildPage(root: Element, parts: PageParts, out: Document): DocumentFragment {
  const make = <K extends keyof HTMLElementTagNameMap>(tag: K, className?: string) => {
    const element = out.createElement(tag);
    if (className) element.className = className;
    return element;
  };
  const text = (value: string) => out.createTextNode(value);
  let code = 0;
  const referred = new Set<number>();
  const icon = (svg: Element | null): Node[] => (svg ? [drawing(svg)].filter((node): node is Element => !!node) : []);

  /** An SVG element and what it holds, through the SVG tables. */
  const drawing = (element: Element): Element | undefined => {
    const tag = element.namespaceURI === SVG ? SVG_TAG_BY_LOWER.get(element.localName.toLowerCase()) : undefined;
    if (!tag) return undefined;
    const copy = out.createElementNS(SVG, tag);
    for (const attribute of element.attributes) {
      if (attribute.namespaceURI !== null) continue;
      const name = [...SVG_ATTRIBUTES.keys()].find((known) => known.toLowerCase() === attribute.name.toLowerCase());
      if (name && SVG_ATTRIBUTES.get(name)!(attribute.value)) copy.setAttribute(name, attribute.value);
    }
    for (const child of element.childNodes) {
      if (child.nodeType === 3) copy.append(text(child.nodeValue ?? ""));
      else if (child.nodeType === 1) { const inner = drawing(child as Element); if (inner) copy.append(inner); }
    }
    return copy;
  };

  /** KaTeX's drawing: spans with its classes and checked styles, and the SVG it draws some symbols with. */
  const math = (element: Element): Node[] => [...element.childNodes].flatMap((child): Node[] => {
    if (child.nodeType === 3) return [text(child.nodeValue ?? "")];
    if (child.nodeType !== 1) return [];
    const node = child as Element;
    if (node.namespaceURI === SVG) { const svg = drawing(node); return svg ? [svg] : []; }
    if (node.namespaceURI !== XHTML || node.localName !== "span") return [];
    const span = make("span");
    const className = node.getAttribute("class"), style = node.getAttribute("style");
    if (className && CLASSES(className)) span.className = className;
    if (style && STYLE(style)) span.setAttribute("style", style);
    if (node.getAttribute("aria-hidden") === "true") span.setAttribute("aria-hidden", "true");
    span.append(...math(node));
    return [span];
  });

  const link = (target: string, children: Node[]): Node[] => {
    const web = webLink(target.trim());
    // A link to a file beside the document would lead nowhere from the file, so it reads as its words.
    if (!web && !FRAGMENT.test(target)) { const span = make("span"); span.append(...children); return [span]; }
    const a = make("a");
    a.setAttribute("href", web ?? target);
    if (web) a.setAttribute("rel", "noreferrer noopener");
    a.append(...children);
    return [a];
  };

  const alignOf = (element: Element) => {
    const fromClass = [...element.classList].find((name) => name.startsWith("sidelit-align-"))?.slice(14);
    const fromStyle = (element as HTMLElement).style?.textAlign;
    const align = fromClass ?? fromStyle;
    return align && ALIGNS.has(align) ? `sidelit-align-${align}` : undefined;
  };

  const codeBlock = (): Node[] => {
    const block = parts.code[code++];
    if (!block) return [];
    const pre = make("pre", "sidelit-code"), inner = make("code");
    let at = 0;
    for (const [from, to, classes] of block.spans ?? []) {
      if (from < at || to > block.text.length || !CLASSES(classes)) continue;
      if (from > at) inner.append(text(block.text.slice(at, from)));
      const span = make("span", classes);
      span.append(text(block.text.slice(from, to)));
      inner.append(span);
      at = to;
    }
    if (at < block.text.length) inner.append(text(block.text.slice(at)));
    pre.append(inner);
    if (!block.diagram) return [pre];
    const figure = make("figure", "sidelit-diagram");
    if ("svg" in block.diagram) {
      const svg = drawing(block.diagram.svg);
      if (svg) { figure.append(svg); return [figure]; }
      figure.append(Object.assign(make("p", "sidelit-diagram-status"), { textContent: "Diagram unavailable. Check its source." }));
    } else figure.append(Object.assign(make("p", "sidelit-diagram-status"), { textContent: block.diagram.status }));
    return [figure, pre];
  };

  const image = (element: HTMLImageElement): Node[] => {
    const source = element.getAttribute("src") ?? "", alt = element.getAttribute("alt") ?? "";
    if (IMAGE_DATA.test(source) && !parts.broken?.has(element)) {
      const img = make("img");
      img.setAttribute("src", source);
      img.setAttribute("alt", alt.slice(0, 1000));
      const title = element.getAttribute("title");
      if (title && TEXT(title)) img.setAttribute("title", title);
      for (const side of ["width", "height"]) { const value = element.getAttribute(side); if (value && PIXELS(value)) img.setAttribute(side, value); }
      return [img];
    }
    // As Read shows an image it could not read: its description.
    return alt ? [Object.assign(make("span", "sidelit-image-missing"), { textContent: alt })] : [];
  };

  /** A disclosure from `<details>` inside a drawn HTML block: the control Read draws becomes the element itself. */
  const details = (button: Element | null, open: boolean, body: Node[]): Node[] => {
    const element = make("details");
    if (open) element.setAttribute("open", "");
    const summary = make("summary");
    const label = button?.querySelector(".sidelit-summary");
    summary.append(...(label ? nodes(label) : [text("Details")]));
    element.append(summary, ...body);
    return [element];
  };

  let depth = 0;
  /** What a drawn element reads as, as new nodes; none for what Read does not show. */
  const element = (node: Element): Node[] => {
    if (node.namespaceURI !== XHTML) return [];
    // Past any depth Read's own drawing reaches, what is nested deeper is kept as its words.
    if (depth > MAX_DEPTH) return [text(wordsOf(node))];
    depth++;
    try { return drawnElement(node); } finally { depth--; }
  };
  const drawnElement = (node: Element): Node[] => {
    const tag = node.localName;
    if (node.classList.contains("milkdown-code-block")) return codeBlock();
    if (node.classList.contains("math-drawn")) {
      const display = node.classList.contains("math-display");
      const wrap = make(display ? "div" : "span", display ? "math-drawn math-display" : "math-drawn");
      wrap.append(...math(node));
      return [wrap];
    }
    if (node.matches(SKIPPED)) return [];
    if (node.getAttribute("data-type") === "html") return (node.getAttribute("data-value") ?? "").startsWith("<!--") ? [] : [text(node.textContent ?? "")];
    if (node.getAttribute("data-type") === "hardbreak") return node.getAttribute("data-is-inline") === "true" ? [text(" ")] : [make("br")];
    // A paragraph that only carries a drawn block, or display math, is not a paragraph on the page.
    if (tag === "p" && (node.classList.contains("sidelit-html-block") || node.querySelector(":scope > .math-display"))) return nodes(node);
    if (node.classList.contains("sidelit-html")) {
      const wrap = make("div", "sidelit-html");
      wrap.append(...nodes(node));
      return [wrap];
    }
    if (node.classList.contains("sidelit-details")) {
      const button = node.querySelector(":scope > .sidelit-disclosure"), body = node.querySelector(":scope > .sidelit-details-body");
      return details(button, button?.getAttribute("aria-expanded") === "true", body ? nodes(body) : []);
    }
    if (node.classList.contains("sidelit-alert-title")) {
      const title = make("span", "sidelit-alert-title");
      const word = node.querySelector(":scope > span");
      title.append(...icon(node.querySelector(":scope > svg")), make("span"));
      title.lastChild!.textContent = word?.textContent ?? "";
      return [title];
    }
    if (node.classList.contains("sidelit-note-ref")) {
      const n = NUMBER(node.getAttribute("data-sidelit-note-ref") ?? undefined);
      if (!n) return [];
      const sup = make("sup", "sidelit-note-ref"), a = make("a");
      a.setAttribute("href", `#sidelit-note-${n}`);
      if (!referred.has(n)) { referred.add(n); a.id = `sidelit-ref-${n}`; }
      a.textContent = String(n);
      sup.append(a);
      return [sup];
    }
    if (node.classList.contains("sidelit-note-number")) {
      const n = NUMBER(node.querySelector("[data-sidelit-note-back]")?.getAttribute("data-sidelit-note-back") ?? undefined);
      if (!n) return [];
      const number = make("span", "sidelit-note-number"), back = make("a", "sidelit-note-back");
      back.setAttribute("href", `#sidelit-ref-${n}`);
      back.setAttribute("aria-label", "Back to the text");
      back.textContent = "↩";
      number.append(text(String(n)), back);
      return [number];
    }
    if (node.classList.contains("remote-image")) return [Object.assign(make("span", "sidelit-image-missing"), { textContent: node.textContent ?? "" })];
    if (node.classList.contains("ProseMirror-widget")) return [];
    if (tag === "img") return image(node as HTMLImageElement);
    if (tag === "a") return link(node.getAttribute("data-sidelit-href") ?? node.getAttribute("href") ?? "", nodes(node));
    if (tag === "blockquote" && node.classList.contains("sidelit-alert")) {
      const kind = node.getAttribute("data-sidelit-alert") ?? "";
      const quote = make("blockquote", ALERTS.has(kind) ? `sidelit-alert sidelit-alert-${kind}` : undefined);
      quote.append(...nodes(node));
      return [quote];
    }
    if (tag === "dl" && node.classList.contains("sidelit-note")) {
      const n = NUMBER(node.getAttribute("data-sidelit-note") ?? undefined);
      const dl = make("dl", "sidelit-note" + (n ? " sidelit-numbered" : ""));
      if (n) dl.id = `sidelit-note-${n}`;
      for (const child of node.children) {
        if (child.localName === "dt" && n) continue;
        dl.append(...element(child));
      }
      return [dl];
    }
    if (tag === "li" && node.classList.contains("list-item")) {
      const label = node.querySelector(":scope > .label-wrapper .label");
      const li = make("li", label?.classList.contains("checked") ? "sidelit-task sidelit-task-done" : label?.classList.contains("unchecked") ? "sidelit-task" : undefined);
      li.append(...nodes(node));
      return [li];
    }
    if (tag === "table") {
      const wrap = make("div", "sidelit-table"), table = make("table", alignOf(node));
      table.append(...nodes(node));
      wrap.append(table);
      return [wrap];
    }
    if (PLAIN.has(tag)) {
      const copy = out.createElement(tag);
      const align = alignOf(node);
      if (align) copy.className = align;
      if (/^h[1-6]$/.test(tag)) { const id = node.getAttribute("id"); if (id && ID(id)) copy.id = id; }
      if (tag === "ol") { const start = node.getAttribute("start"); if (start && COUNT(start) && start !== "1") copy.setAttribute("start", start); }
      if (tag === "td" || tag === "th") for (const name of ["colspan", "rowspan"]) { const value = node.getAttribute(name); if (value && SPAN(value)) copy.setAttribute(name, value); }
      if (tag === "abbr") { const title = node.getAttribute("title"); if (title && TEXT(title)) copy.setAttribute("title", title); }
      copy.append(...nodes(node));
      // Crepe's empty paragraph after a last table or code block is not part of the page.
      if (tag === "p" && !copy.childNodes.length) return [];
      return [copy];
    }
    // Crepe's and Sidelit's wrappers carry what is inside them; any other element is left out with all it holds.
    if (tag === "div" || tag === "span") {
      const align = alignOf(node);
      if (tag === "div" && align) { const div = make("div", align); div.append(...nodes(node)); return [div]; }
      return nodes(node);
    }
    return [];
  };

  /** The children of `parent` as new nodes. A disclosure drawn from `<details>` around Markdown holds the blocks up to its end. */
  const nodes = (parent: Element): Node[] => {
    const top: Node[] = [];
    const open: HTMLElement[] = [];
    const into = (made: Node[]) => { const target = open.at(-1); if (target) target.append(...made); else top.push(...made); };
    for (const child of parent.childNodes) {
      if (child.nodeType === 3) { into([text(child.nodeValue ?? "")]); continue; }
      if (child.nodeType !== 1) continue;
      const node = child as Element;
      const control = node.classList.contains("sidelit-details-summary") ? node.querySelector(":scope > .sidelit-disclosure") : null;
      if (control) {
        const [disclosure] = details(control, control.getAttribute("aria-expanded") === "true", []) as HTMLElement[];
        into([disclosure]);
        open.push(disclosure);
        continue;
      }
      if (node.matches("[data-sidelit-details-end]")) { open.pop(); continue; }
      into(element(node));
    }
    return top;
  };

  const fragment = out.createDocumentFragment();
  fragment.append(...nodes(root));
  // A link to a place in the page stays a link only when the page has that place.
  const ids = new Set([...fragment.querySelectorAll("[id]")].map((node) => node.id));
  for (const a of fragment.querySelectorAll("a[href^='#']")) {
    if (ids.has(a.getAttribute("href")!.slice(1))) continue;
    const span = make("span");
    span.append(...a.childNodes);
    a.replaceWith(span);
  }
  return fragment;
}

/** Whether every node in `root` is on the tables, with every attribute's value checked. */
export function checkExport(root: ParentNode): boolean {
  const walk = (parent: ParentNode, depth: number): boolean => {
    if (depth > 400) return false;
    for (const child of parent.childNodes) {
      if (child.nodeType === 3) continue;
      if (child.nodeType !== 1) return false;
      const node = child as Element;
      const table = allowed(node);
      if (!table) return false;
      for (const attribute of node.attributes) {
        const check = attribute.namespaceURI === null ? table.get(attribute.name) : undefined;
        if (!check || !check(attribute.value)) return false;
      }
      if (!walk(node, depth + 1)) return false;
    }
    return true;
  };
  return walk(root, 0);
}

let purifier: ReturnType<typeof DOMPurify> | undefined;
function sanitizer() {
  if (purifier) return purifier;
  purifier = DOMPurify(window);
  // DOMPurify's list of attributes is one for all elements; these are per element, each value checked.
  purifier.addHook("uponSanitizeAttribute", (node, data) => {
    const element = node as Element;
    const check = element.namespaceURI === SVG ? SVG_BY_LOWER.get(data.attrName.toLowerCase()) : allowed(element)?.get(data.attrName);
    if (!check || !check(data.attrValue)) data.keepAttr = false;
  });
  return purifier;
}

/**
 * The page's HTML once more through DOMPurify with the same tables, then read again by `checkExport`. Undefined when
 * either finds what the tree should not hold; the export then stops.
 */
export function sanitizeExport(html: string): DocumentFragment | undefined {
  const purify = sanitizer();
  if (!purify.isSupported) return undefined;
  const names = new Set<string>(["#text", ...HTML_TAGS.keys(), ...[...SVG_TAGS].flatMap((name) => [name, name.toLowerCase()])]);
  const attributeNames = new Set<string>([...[...HTML_TAGS.values()].flatMap((table) => [...table.keys()]), ...[...SVG_ATTRIBUTES.keys()].flatMap((name) => [name, name.toLowerCase()])]);
  try {
    const fragment = purify.sanitize(html, {
      ALLOWED_TAGS: [...names],
      ALLOWED_ATTR: [...attributeNames],
      ALLOW_DATA_ATTR: false,
      ALLOW_ARIA_ATTR: false,
      ALLOW_UNKNOWN_PROTOCOLS: false,
      ALLOW_SELF_CLOSE_IN_ATTR: false,
      KEEP_CONTENT: false,
      SAFE_FOR_XML: true,
      RETURN_DOM_FRAGMENT: true,
    }) as DocumentFragment;
    return checkExport(fragment) ? fragment : undefined;
  } catch {
    return undefined;
  }
}

/** HTML for `fragment`, serialized by an inert document. */
export function serialize(fragment: DocumentFragment): string {
  const holder = document.implementation.createHTMLDocument("").createElement("div");
  holder.append(holder.ownerDocument.importNode(fragment, true));
  return holder.innerHTML;
}

const escape = (value: string) => value.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
/** What the file allows: inline style, images and fonts inside it, and nothing else. */
export const EXPORT_CSP = "default-src 'none'; img-src data:; style-src 'unsafe-inline'; font-src data:; base-uri 'none'; form-action 'none'";

/** The whole file. `body` is `serialize`'s checked HTML; `style` is Sidelit's own stylesheet. */
export function exportFile(body: string, title: string, style: string, paper: string): string {
  return '<!DOCTYPE html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n'
    + `<meta http-equiv="Content-Security-Policy" content="${EXPORT_CSP}">\n`
    + '<meta name="viewport" content="width=device-width, initial-scale=1">\n<meta name="generator" content="Sidelit">\n'
    + `<title>${escape(title.replace(/\s+/g, " ").trim().slice(0, 200))}</title>\n`
    + `<style>html{background:${/^#[\da-f]{6}$/i.test(paper) ? paper : "#fff"}}body{margin:0}${style}</style>\n</head>\n<body>\n<main class="sidelit-export">${body}</main>\n</body>\n</html>\n`;
}

/** The file's size in bytes as UTF-8. */
export const byteLength = (value: string) => new TextEncoder().encode(value).length;
