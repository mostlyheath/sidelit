// The allowed part of raw HTML (src/html-allow.ts), drawn over the page while reading, as math is: decorations and widgets,
// never part of the document. While editing nothing here is drawn: each tag shows as the source text Crepe keeps.
//
// Three kinds. An inline pair, `<kbd>` … `</kbd>` in one paragraph, hides its two tags and wraps the text between in that
// element by a decoration. A `<details>` … `</details>` whose tags stand alone as blocks, with Markdown between, hides
// its tags and draws a disclosure that shows or hides the blocks between; whether it is open is the reader's, held
// outside the document. A block of HTML complete in itself is drawn from its sanitized copy as a widget over its hidden
// source. Each is checked before it is drawn; whatever fails stays as text.
import type { Node as ProseNode } from "@milkdown/kit/prose/model";
import { Decoration } from "@milkdown/kit/prose/view";
import {
  describedText, inlineTag, sanitizeHtml, summaryOf, MAX_HTML_PER_DOCUMENT, MAX_HTML_PER_DOCUMENT_SOURCE, MAX_HTML_SOURCE, MAX_HTML_IMAGES, type Described,
} from "./html-allow";
import { clipboardLink } from "./clipboard-page";
import { iconElement } from "./Icon";

interface Place { pos: number; size: number }
interface Pair { open: number; close: number; tag: string }
interface Block extends Place { html: number; source: string; tree: Described[]; disclosures: Disclosure[] }
interface Disclosure { key: string; initial: boolean }
interface Body { places: Place[]; start: number; end: number }
/** The blocks a section holds, for tests. */
export const bodyOf = (section: Section) => section.body.places.slice(section.body.start, section.body.end);
interface Section {
  kind: "details" | "div";
  opening: Place & { html: number };
  hidden: Place[];
  /** The blocks it holds: `places[start..end)`, an array shared by every section in one container, so nesting costs nothing. */
  body: Body;
  align?: string;
  disclosure?: Disclosure & { summary: Described[] };
}
export interface HtmlStructure { pairs: Pair[]; breaks: number[]; softBreaks: number[]; blocks: Block[]; sections: Section[] }

const SPACE = new Set(["\t", "\n", "\f", "\r", " "]);
/** `value` without HTML's whitespace at either end, in linear time. */
function strip(value: string) {
  let from = 0, to = value.length;
  while (from < to && SPACE.has(value[from])) from++;
  while (to > from && SPACE.has(value[to - 1])) to--;
  return value.slice(from, to);
}
const DETAILS_OPEN = /^<details([\t\n\f\r ]+open(?:[\t\n\f\r ]*=[\t\n\f\r ]*(?:"[^"]*"|'[^']*'|[^\t\n\f\r "'=<>`]+))?)?[\t\n\f\r ]*>(?:[\t\n\f\r ]*<summary>([\s\S]*)<\/summary>)?$/i;
const SUMMARY = /^<summary>([\s\S]*)<\/summary>$/i;
const DETAILS_CLOSE = /^<\/details[\t\n\f\r ]*>$/i;
const DIV_OPEN = /^<div(?:[\t\n\f\r ]+align[\t\n\f\r ]*=[\t\n\f\r ]*(?:"(left|center|right)"|'(left|center|right)'|(left|center|right)))?[\t\n\f\r ]*>$/i;
const DIV_CLOSE = /^<\/div[\t\n\f\r ]*>$/i;
const ALIGNS = new Map(["left", "center", "right", "justify"].map((align) => [align, align]));

/** The HTML of a paragraph that holds nothing else, as Crepe keeps an HTML block. */
function soleHtml(node: ProseNode) {
  if (node.type.name !== "paragraph" || node.childCount !== 1 || node.firstChild!.type.name !== "html") return undefined;
  return String(node.firstChild!.attrs.value);
}

const structures = new WeakMap<ProseNode, HtmlStructure>();
/** What of the raw HTML in `doc` can be drawn. Read once for each document, and only while reading. */
export function htmlStructure(doc: ProseNode): HtmlStructure {
  const known = structures.get(doc);
  if (known) return known;
  const found: HtmlStructure = { pairs: [], breaks: [], softBreaks: [], blocks: [], sections: [] };
  let drawn = 0, sanitized = 0, images = 0;
  const room = () => drawn < MAX_HTML_PER_DOCUMENT;
  // A disclosure is known by its summary's text and how many before it share that text, so it stays open or closed
  // when the document is read again from disk.
  const seen = new Map<string, number>();
  const disclosure = (summary: string, initial: boolean): Disclosure => {
    const nth = seen.get(summary) ?? 0;
    seen.set(summary, nth + 1);
    return { key: `${summary}\n${nth}`, initial };
  };
  const sanitize = (source: string) => {
    if (sanitized + source.length > MAX_HTML_PER_DOCUMENT_SOURCE) return undefined;
    sanitized += source.length;
    return sanitizeHtml(source);
  };

  const inline = (block: ProseNode, start: number) => {
    let open: { tag: string; at: number }[] = [];
    block.forEach((child, offset, index) => {
      if (child.type.name !== "html") return;
      const tag = inlineTag(String(child.attrs.value)), at = start + offset;
      if (!tag) return;
      if (tag.tag === "br") {
        if (!room()) return;
        drawn++;
        found.breaks.push(at);
        // `<br>` at the end of a line: the line's own end is a space in HTML, so it is not drawn as a second break or a space.
        const next = index + 1 < block.childCount ? block.child(index + 1) : undefined;
        if (next?.type.name === "hardbreak" && next.attrs.isInline) found.softBreaks.push(at + 1);
        return;
      }
      if (!tag.close) { open.push({ tag: tag.tag, at }); return; }
      const top = open.at(-1);
      // A closing tag that does not close the last one opened leaves every open tag as text.
      if (top?.tag !== tag.tag) { open = []; return; }
      open.pop();
      if (at > top.at + 1 && room()) { drawn++; found.pairs.push({ open: top.at, close: at, tag: tag.tag }); }
    });
  };

  const block = (source: string, node: ProseNode, pos: number) => {
    if (source.trimStart().startsWith("<!--") || !room()) return;
    const checked = sanitize(source);
    if (!checked?.length) return;
    drawn++;
    // Past the image limit, an image is its description: each one is a file read and a decode.
    const within = (nodes: Described[]): Described[] => nodes.map((item) => {
      if ("text" in item) return item;
      if (item.tag === "img" && images++ >= MAX_HTML_IMAGES) return { text: item.attributes.find(([name]) => name === "alt")?.[1] ?? "" };
      return { ...item, children: within(item.children) };
    });
    const tree = within(checked);
    const disclosures: Disclosure[] = [];
    // In the order `build` meets them; a summary is drawn on its own, so what is in one is not counted.
    const visit = (nodes: Described[]) => nodes.forEach((item) => {
      if ("text" in item || item.tag === "summary") return;
      if (item.tag === "details") {
        const summary = item.children.find((child) => "tag" in child && child.tag === "summary");
        disclosures.push(disclosure(summary ? describedText([summary]) : "", item.attributes.some(([name]) => name === "open")));
      }
      visit(item.children);
    });
    visit(tree);
    found.blocks.push({ pos, size: node.nodeSize, html: pos + 1, source, tree, disclosures });
  };

  interface Open { kind: "details" | "div"; at: number; skip: number; align?: string; disclosure?: Section["disclosure"]; drawable: boolean }
  const container = (parent: ProseNode, start: number) => {
    const children: { node: ProseNode; pos: number }[] = [];
    parent.forEach((node, offset) => { children.push({ node, pos: start + offset }); });
    const places = children.map(({ node, pos }): Place => ({ pos, size: node.nodeSize }));
    let open: Open[] = [];
    for (let i = 0; i < children.length; i++) {
      const { node, pos } = children[i];
      const value = soleHtml(node);
      if (value === undefined) {
        if (node.isTextblock) inline(node, pos + 1);
        else if (!node.isLeaf && node.type.name !== "code_block") container(node, pos + 1);
        continue;
      }
      // A source past the limit stays text before any pattern is tried.
      if (value.length > MAX_HTML_SOURCE) continue;
      const source = strip(value);
      let match: RegExpExecArray | null;
      if ((match = DETAILS_OPEN.exec(source))) {
        let summary = match[2], skip = 0;
        const next = summary === undefined && i + 1 < children.length ? soleHtml(children[i + 1].node) : undefined;
        const own = next === undefined || next.length > MAX_HTML_SOURCE ? null : SUMMARY.exec(strip(next));
        if (own) { summary = own[1]; skip = 1; }
        const tree = summary === undefined ? [] : summaryOf(summary);
        open.push({
          kind: "details", at: i, skip, drawable: !!tree,
          disclosure: tree && { ...disclosure(describedText(tree), !!match[1]), summary: tree },
        });
        i += skip;
      } else if ((match = DIV_OPEN.exec(source))) {
        const align = (match[1] ?? match[2] ?? match[3])?.toLowerCase();
        open.push({ kind: "div", at: i, skip: 0, drawable: true, align: align && ALIGNS.get(align) });
      } else if (DETAILS_CLOSE.test(source) || DIV_CLOSE.test(source)) {
        const kind = DETAILS_CLOSE.test(source) ? "details" : "div", top = open.at(-1);
        // Unclosed or misnested: what is open stays as text, and so does this tag.
        if (top?.kind !== kind) { open = []; continue; }
        open.pop();
        if (!top.drawable || !room()) continue;
        drawn++;
        const place = (at: number) => places[at];
        const opening = children[top.at];
        found.sections.push({
          kind,
          opening: { pos: opening.pos, size: opening.node.nodeSize, html: opening.pos + 1 },
          hidden: [...(top.skip ? [place(top.at + 1)] : []), place(i)],
          body: { places, start: top.at + 1 + top.skip, end: i },
          align: top.align,
          disclosure: top.disclosure,
        });
      } else block(value, node, pos);
    }
  };
  container(doc, 0);
  structures.set(doc, found);
  return found;
}

/** The disclosures, closed now, that hold `pos` in the blocks they show, outermost first. */
export function closedAround(structure: HtmlStructure, pos: number, isOpen: (key: string, initial: boolean) => boolean): string[] {
  const keys: string[] = [];
  for (const section of structure.sections) {
    const { places, start, end } = section.body;
    const first = places[start], last = places[end - 1];
    if (!section.disclosure || start >= end || pos < first.pos || pos >= last.pos + last.size) continue;
    if (!isOpen(section.disclosure.key, section.disclosure.initial)) keys.push(section.disclosure.key);
  }
  return keys;
}

export interface HtmlView {
  clipboard?: boolean;
  isOpen(key: string, initial: boolean): boolean;
  /** Loads an image through the same command a Markdown image uses. */
  image(element: HTMLImageElement, source: string): void;
}

const disclosures = new WeakMap<HTMLElement, { key: string; body?: HTMLElement }>();
/** The disclosure control `target` is in, if it is one this page drew. */
export function disclosureAt(target: Element) {
  const button = target.closest?.<HTMLElement>(".sidelit-disclosure");
  const found = button && disclosures.get(button);
  return found && button ? { button, ...found } : undefined;
}

function disclosureButton(summary: Described[], key: string, open: boolean, view: HtmlView, body?: HTMLElement) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "sidelit-disclosure";
  button.setAttribute("aria-expanded", String(open));
  const label = document.createElement("span");
  label.className = "sidelit-summary";
  label.append(...(summary.length ? build(summary, view, []) : [document.createTextNode("Details")]));
  button.append(iconElement("chevron"), label);
  disclosures.set(button, { key, body });
  return button;
}

/** Live elements for a described tree, made with createElement from the allow-list's own names. */
function build(nodes: Described[], view: HtmlView, keys: Disclosure[]): Node[] {
  return nodes.map((node) => {
    if ("text" in node) return document.createTextNode(node.text);
    const value = (name: string) => node.attributes.find(([known]) => known === name)?.[1];
    if (node.tag === "details") {
      const { key, initial } = keys.shift() ?? { key: "", initial: false };
      const open = view.isOpen(key, initial);
      const dom = document.createElement("div");
      dom.className = "sidelit-details";
      const body = document.createElement("div");
      body.className = "sidelit-details-body";
      body.hidden = !open;
      const summary = node.children.find((child) => "tag" in child && child.tag === "summary");
      body.append(...build(node.children.filter((child) => child !== summary), view, keys));
      dom.append(disclosureButton(summary && "tag" in summary ? summary.children : [], key, open, view, body), body);
      return dom;
    }
    if (view.clipboard && node.tag === "img") return document.createTextNode(value("alt") ?? "");
    if (view.clipboard && node.tag === "a" && !clipboardLink(value("href") ?? "")) {
      const words = document.createElement("span");
      words.append(...build(node.children, view, keys));
      return words;
    }
    // A link whose target was refused is drawn as its text.
    const dom = document.createElement(node.tag === "a" && value("href") === undefined ? "span" : node.tag);
    if (node.tag === "a" && dom.localName === "a") {
      // No `href`, so nothing the webview does with a link can reach it: a click or key goes to `followHtmlLink`.
      dom.dataset.sidelitHref = value("href") ?? "";
      if (value("title")) dom.title = value("title")!;
      dom.setAttribute("role", "link");
      dom.tabIndex = 0;
    } else if (node.tag === "img") {
      const image = dom as HTMLImageElement;
      image.alt = value("alt") ?? "";
      if (value("title")) image.title = value("title")!;
      for (const side of ["width", "height"] as const) if (value(side)) image[side] = parseInt(value(side)!, 10);
      const source = value("src");
      if (source) view.image(image, source);
    } else {
      for (const [name, text] of node.attributes) {
        if (name === "align") dom.classList.add(`sidelit-align-${ALIGNS.get(text.toLowerCase())}`);
        else if (name !== "open") dom.setAttribute(name, text);
      }
    }
    dom.append(...build(node.children, view, node.tag === "summary" ? [] : keys));
    return dom;
  });
}

function blockWidget(block: Block, view: HtmlView) {
  const dom = document.createElement("div");
  dom.className = "sidelit-html";
  dom.dataset.sidelitOverlay = "";
  dom.contentEditable = "false";
  const tables = block.tree.some((node) => "tag" in node && node.tag === "table");
  dom.append(...build(block.tree, view, [...block.disclosures]));
  if (tables) dom.classList.add("has-table");
  return dom;
}

function lineBreak() {
  const dom = document.createElement("br");
  dom.dataset.sidelitOverlay = "";
  return dom;
}

const hide = (from: number, to: number, name = "sidelit-html-source") => Decoration.node(from, to, { class: name });
// Widgets that hold controls take their own events, so a click or key there never moves the editor's selection.
const own = { side: -1, ignoreSelection: true, stopEvent: () => true };

/** Decorations that draw `structure` while reading. */
export function drawHtml(structure: HtmlStructure, view: HtmlView): Decoration[] {
  const items: Decoration[] = [];
  for (const { open, close, tag } of structure.pairs) {
    items.push(hide(open, open + 1), hide(close, close + 1));
    items.push(Decoration.inline(open + 1, close, { nodeName: tag, class: "sidelit-html-inline" }));
  }
  for (const at of structure.breaks) {
    items.push(hide(at, at + 1));
    items.push(Decoration.widget(at, lineBreak, { key: "html-br", side: -1, ignoreSelection: true }));
  }
  for (const at of structure.softBreaks) items.push(hide(at, at + 1));
  for (const block of structure.blocks) {
    items.push(hide(block.pos, block.pos + block.size, "sidelit-html-block"), hide(block.html, block.html + 1));
    items.push(Decoration.widget(block.html, () => blockWidget(block, view), { ...own, key: `html:${block.source}` }));
  }
  const aligned: Spanned[] = [], closed: Spanned[] = [];
  for (const section of structure.sections) {
    const { opening, disclosure } = section;
    for (const place of section.hidden) {
      // The closing tag of a disclosure is marked, so Export as HTML can tell where the disclosure ends (export-page.ts).
      const end = disclosure && place === section.hidden.at(-1);
      items.push(end ? Decoration.node(place.pos, place.pos + place.size, { class: "sidelit-html-hidden", "data-sidelit-details-end": "" }) : hide(place.pos, place.pos + place.size, "sidelit-html-hidden"));
    }
    if (!disclosure) {
      items.push(hide(opening.pos, opening.pos + opening.size, "sidelit-html-hidden"));
      if (section.align) aligned.push({ body: section.body, value: `sidelit-align-${section.align}` });
      continue;
    }
    const open = view.isOpen(disclosure.key, disclosure.initial);
    items.push(hide(opening.pos, opening.pos + opening.size, "sidelit-details-summary"), hide(opening.html, opening.html + 1));
    // The control is drawn again when it opens or closes, so its state is never stale; Rich.tsx keeps focus on it.
    items.push(Decoration.widget(opening.html, () => disclosureButton(disclosure.summary, disclosure.key, open, view), { ...own, key: `details:${open}:${disclosure.key}` }));
    if (!open) closed.push({ body: section.body, value: "sidelit-details-closed" });
  }
  for (const list of [aligned, closed]) innermost(list, (place, value) => items.push(hide(place.pos, place.pos + place.size, value)));
  return items;
}

interface Spanned { body: Body; value: string }
/**
 * Calls `each` once for every block that sections hold, with the value of the innermost section holding it, so nested
 * sections cost the blocks they hold once, not once for each level. Sections in one container nest properly.
 */
function innermost(list: Spanned[], each: (place: Place, value: string) => void) {
  const groups = new Map<Place[], Spanned[]>();
  for (const item of list) {
    const group = groups.get(item.body.places);
    if (group) group.push(item); else groups.set(item.body.places, [item]);
  }
  for (const [places, group] of groups) {
    group.sort((a, b) => a.body.start - b.body.start || b.body.end - a.body.end);
    const stack: Spanned[] = [];
    let next = 0;
    for (let at = 0; ; at++) {
      while (stack.length && stack.at(-1)!.body.end <= at) stack.pop();
      if (!stack.length) {
        if (next >= group.length) break;
        at = Math.max(at, group[next].body.start);
      }
      while (next < group.length && group[next].body.start <= at) stack.push(group[next++]);
      while (stack.length && stack.at(-1)!.body.end <= at) stack.pop();
      if (stack.length) each(places[at], stack.at(-1)!.value);
    }
  }
}

/** The document's own link target for a link drawn from HTML, if `target` is in one. */
export function htmlLinkAt(target: Element) {
  const link = target.closest?.<HTMLElement>("[data-sidelit-href]");
  return link?.closest(".sidelit-html") ? link.dataset.sidelitHref ?? "" : undefined;
}
