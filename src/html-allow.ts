// The part of raw HTML in Markdown that Sidelit draws while reading, and nothing else (src/html-draw.ts draws it).
// Every tag and attribute name that reaches the page comes from the tables here, never from the document: a block is
// parsed by DOMPurify with these tables, checked again here node by node, and built anew with createElement from the
// tables' own strings. Inline pairs and a disclosure's summary are bare tags from INLINE_TAGS and text, read by the
// tag grammar below without a parser. Anything outside the tables, or past the limits, stays as its source text.
// tests/html-allow.test.ts and browser/html.spec.ts hold this.
import DOMPurify from "dompurify";
import { unsupportedScheme } from "./fidelity";

/** Inline tags drawn when an opening and a closing tag, each written bare, stand in one paragraph; `<br>` alone. */
export const INLINE_TAGS = new Map(["kbd", "sub", "sup", "mark", "u", "ins", "del", "s", "small", "b", "i", "em", "strong", "code"].map((tag) => [tag, tag]));

// An attribute's name, and what its value may be.
type Check = (value: string) => boolean;
const ALIGN: Check = (value) => /^(left|center|right|justify)$/i.test(value);
const SPAN: Check = (value) => /^[1-9]\d?$/.test(value);
const COUNT: Check = (value) => /^-?\d{1,6}$/.test(value);
const SIZE: Check = (value) => /^[1-9]\d{0,3}(px)?$/i.test(value);
const TEXT: Check = (value) => value.length <= 1000;
const PRESENT: Check = () => true;
/** Where a link or image points: a web or relative address, as a Markdown link or image may (`unsupportedScheme`). */
export const TARGET: Check = (value) => {
  // Browsers drop tabs and newlines inside a URL and spaces around it; anything else unseen is refused.
  if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/.test(value) || value.length > 2000) return false;
  const bare = value.replace(/[\t\n\r ]/g, "");
  // `//host/…` and `\\host\…` name another machine: on Windows, a file path there reaches the network.
  return !!bare && !unsupportedScheme(bare) && !/^[/\\]{2}/.test(bare);
};

/** Tags drawn in a block of HTML complete in itself, each with the attributes it may keep. */
export const BLOCK_TAGS = new Map<string, Map<string, Check>>([
  ...(["p", "div", "h1", "h2", "h3", "h4", "h5", "h6"] as const).map((tag) => [tag, new Map([["align", ALIGN]])] as const),
  ...(["span", "br", "hr", "blockquote", "pre", "ul", "li", "dl", "dt", "dd", "caption", "thead", "tbody", "tfoot", "summary"] as const).map((tag) => [tag, new Map<string, Check>()] as const),
  ...[...INLINE_TAGS.keys()].map((tag) => [tag, new Map<string, Check>()] as const),
  ["ol", new Map([["start", COUNT]])],
  ["table", new Map([["align", ALIGN]])],
  ["tr", new Map([["align", ALIGN]])],
  ["th", new Map([["align", ALIGN], ["colspan", SPAN], ["rowspan", SPAN]])],
  ["td", new Map([["align", ALIGN], ["colspan", SPAN], ["rowspan", SPAN]])],
  ["details", new Map([["open", PRESENT]])],
  ["abbr", new Map([["title", TEXT]])],
  // Followed only through the same command a Markdown link uses; never given an `href` (src/html-draw.ts).
  ["a", new Map([["href", TARGET], ["title", TEXT]])],
  // Loaded only through the same command a Markdown image uses; never given the document's `src`.
  ["img", new Map([["src", TARGET], ["alt", TEXT], ["title", TEXT], ["width", SIZE], ["height", SIZE]])],
]);
const VOID = new Set(["br", "hr", "img"]);

// Limits, checked on the source before anything is parsed, as math.ts and mermaid-options.ts do.
/** Characters in one block of HTML. */
export const MAX_HTML_SOURCE = 20_000;
/** Tags in one block, and how deeply they nest. */
export const MAX_HTML_ELEMENTS = 1_000;
export const MAX_HTML_DEPTH = 24;
/** Inline pairs, line breaks, blocks, and disclosures drawn in one document; past it, the rest stays source. */
export const MAX_HTML_PER_DOCUMENT = 500;
/** Images drawn from HTML blocks in one document; past it, an image shows its description. */
export const MAX_HTML_IMAGES = 20;
/** Characters of HTML blocks handed to the sanitizer in one document. */
export const MAX_HTML_PER_DOCUMENT_SOURCE = 200_000;

/** An inline tag as Crepe holds it, one node per tag: `<kbd>`, `</kbd>`, or `<br>`, with no attributes. */
export function inlineTag(value: string): { tag: string; close: boolean } | undefined {
  const match = /^<(\/?)([a-z]+)[\t\n\f\r ]*(\/?)>$/i.exec(value);
  if (!match) return undefined;
  const name = match[2].toLowerCase();
  if (name === "br") return match[1] ? undefined : { tag: "br", close: false };
  const tag = INLINE_TAGS.get(name);
  if (!tag || match[3]) return undefined;
  return { tag, close: !!match[1] };
}

// CommonMark's tag grammar: a name, then attributes, each with an optional unquoted, single-, or double-quoted value.
const TAG = /<(\/?)([A-Za-z][A-Za-z0-9-]*)((?:[\t\n\f\r ]+[A-Za-z_:][A-Za-z0-9_.:-]*(?:[\t\n\f\r ]*=[\t\n\f\r ]*(?:[^\t\n\f\r "'=<>`]+|'[^']*'|"[^"]*"))?)*)[\t\n\f\r ]*(\/?)>/y;
interface Tag { at: number; end: number; close: boolean; name: string; attributes: string; selfClosing: boolean }
/**
 * Each tag in `source`, in order, or undefined if any `<` before a letter or `/` does not start a well-formed tag, or a
 * comment, declaration, or processing instruction appears. A `<` before anything else is text.
 */
function* tags(source: string): Generator<Tag | undefined> {
  for (let at = source.indexOf("<"); at >= 0; at = source.indexOf("<", at + 1)) {
    const next = source[at + 1];
    if (next === "!" || next === "?") { yield undefined; return; }
    if (!next || !/[A-Za-z/]/.test(next)) continue;
    TAG.lastIndex = at;
    const match = TAG.exec(source);
    if (!match) { yield undefined; return; }
    yield { at, end: at + match[0].length, close: !!match[1], name: match[2].toLowerCase(), attributes: match[3], selfClosing: !!match[4] };
    at += match[0].length - 1;
  }
}

/**
 * Whether `source` is HTML complete in itself, built only of allowed tags: every tag well formed, every element closed
 * in the order it opened. This only decides what is attempted; what is drawn is what DOMPurify returns and
 * `checkSanitized` accepts.
 */
export function complete(source: string): boolean {
  const open: string[] = [];
  let count = 0;
  for (const tag of tags(source)) {
    if (!tag || !BLOCK_TAGS.has(tag.name) || ++count > MAX_HTML_ELEMENTS) return false;
    if (tag.close) {
      if (tag.attributes || tag.selfClosing || VOID.has(tag.name) || open.pop() !== tag.name) return false;
    } else if (!VOID.has(tag.name)) {
      if (tag.selfClosing) return false;
      open.push(tag.name);
      if (open.length > MAX_HTML_DEPTH) return false;
    }
  }
  return open.length === 0;
}

/** A sanitized element or text, with names taken from the tables above. */
export type Described = { text: string } | { tag: string; attributes: [string, string][]; children: Described[] };

const XHTML = "http://www.w3.org/1999/xhtml";
/** The sanitized tree, read again: undefined if any node is not an allowed element or text, or is past the limits. */
function describe(nodes: NodeListOf<ChildNode>, depth: number, count: { elements: number }): Described[] | undefined {
  const out: Described[] = [];
  for (const node of nodes) {
    if (node.nodeType === 3) { out.push({ text: node.nodeValue ?? "" }); continue; }
    if (node.nodeType !== 1) return undefined;
    const element = node as Element;
    const allowed = element.namespaceURI === XHTML ? BLOCK_TAGS.get(element.localName) : undefined;
    if (!allowed || depth >= MAX_HTML_DEPTH || ++count.elements > MAX_HTML_ELEMENTS) return undefined;
    // The table's own string for the tag, never the element's.
    const tag = [...BLOCK_TAGS.keys()].find((name) => name === element.localName)!;
    const attributes: [string, string][] = [];
    for (const attribute of element.attributes) {
      const name = attribute.namespaceURI === null ? [...allowed.keys()].find((known) => known === attribute.name) : undefined;
      if (!name || !allowed.get(name)!(attribute.value)) return undefined;
      attributes.push([name, attribute.value]);
    }
    const children = describe(element.childNodes, depth + 1, count);
    if (!children) return undefined;
    out.push({ tag, attributes, children });
  }
  return out;
}

/** What the sanitizer returned, read again on its own terms: undefined unless every node is on the list. */
export const checkSanitized = (fragment: DocumentFragment) => describe(fragment.childNodes, 0, { elements: 0 });

let purifier: ReturnType<typeof DOMPurify> | undefined;
function sanitizer() {
  if (purifier) return purifier;
  purifier = DOMPurify(window);
  // DOMPurify's list of attributes is one for all tags; these are per tag, with a check on each value.
  purifier.addHook("uponSanitizeAttribute", (node, data) => {
    const check = BLOCK_TAGS.get((node as Element).localName)?.get(data.attrName);
    if (!check || !check(data.attrValue)) data.keepAttr = false;
  });
  return purifier;
}

/**
 * A block of HTML as it may be drawn, or undefined to show its source. Bounded before parsing; parsed by DOMPurify
 * into an inert document with an explicit list of tags and attributes, then checked node by node by `checkSanitized`.
 */
export function sanitizeHtml(source: string): Described[] | undefined {
  if (source.length > MAX_HTML_SOURCE || !complete(source)) return undefined;
  const purify = sanitizer();
  if (!purify.isSupported) return undefined;
  try {
    const fragment = purify.sanitize(source, {
      // Text is a node DOMPurify drops unless it is listed.
      ALLOWED_TAGS: ["#text", ...BLOCK_TAGS.keys()],
      ALLOWED_ATTR: [...new Set([...BLOCK_TAGS.values()].flatMap((names) => [...names.keys()]))],
      ALLOW_DATA_ATTR: false,
      ALLOW_ARIA_ATTR: false,
      ALLOW_UNKNOWN_PROTOCOLS: false,
      ALLOW_SELF_CLOSE_IN_ATTR: false,
      KEEP_CONTENT: false,
      SAFE_FOR_XML: true,
      RETURN_DOM_FRAGMENT: true,
    }) as DocumentFragment;
    return checkSanitized(fragment);
  } catch {
    return undefined;
  }
}

const NAMED = new Map([["amp", "&"], ["lt", "<"], ["gt", ">"], ["quot", '"'], ["apos", "'"], ["nbsp", " "]]);
/** Character references in text: numeric ones, and the few named ones agents write. Any other stays as written. */
export function decodeText(text: string) {
  return text.replace(/&(?:#(\d{1,7})|#[xX]([\da-fA-F]{1,6})|([a-z]+));/g, (whole, decimal?: string, hex?: string, name?: string) => {
    if (name) return NAMED.get(name) ?? whole;
    const code = decimal ? parseInt(decimal, 10) : parseInt(hex!, 16);
    return code > 0 && code <= 0x10ffff && (code < 0xd800 || code > 0xdfff) ? String.fromCodePoint(code) : "�";
  });
}

/**
 * A disclosure's summary, which may be text and bare inline tags only, as the inline pairs are: those in INLINE_TAGS,
 * and `<br>`, with no attributes. Read by the tag grammar above, with no parser; text becomes a text node. Undefined
 * for anything else, which leaves the whole disclosure as text.
 */
export function summaryOf(source: string): Described[] | undefined {
  if (source.length > MAX_HTML_SOURCE) return undefined;
  const root: Described[] = [], open: { tag: string; children: Described[] }[] = [];
  const into = () => open.at(-1)?.children ?? root;
  let from = 0, count = 0;
  const text = (to: number) => { if (to > from) into().push({ text: decodeText(source.slice(from, to)) }); };
  for (const tag of tags(source)) {
    if (!tag || tag.attributes || tag.selfClosing && tag.name !== "br" || ++count > MAX_HTML_ELEMENTS) return undefined;
    const name = tag.name === "br" ? "br" : INLINE_TAGS.get(tag.name);
    if (!name) return undefined;
    text(tag.at);
    from = tag.end;
    if (name === "br") {
      if (tag.close) return undefined;
      into().push({ tag: name, attributes: [], children: [] });
    } else if (!tag.close) {
      const element = { tag: name, attributes: [] as [string, string][], children: [] as Described[] };
      into().push(element);
      open.push(element);
      if (open.length > MAX_HTML_DEPTH) return undefined;
    } else if (open.pop()?.tag !== name) return undefined;
  }
  text(source.length);
  return open.length ? undefined : root;
}

/** The text a described tree reads as, with runs of space as one. */
export function describedText(nodes: Described[]): string {
  const text = (node: Described): string => "text" in node ? node.text : node.tag === "br" ? " " : node.children.map(text).join("");
  return nodes.map(text).join("").replace(/\s+/g, " ").trim();
}
