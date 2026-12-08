// Export as HTML and Print draw the page as Read does, in a copy of the reader off screen, and take what it drew
// (export-page.ts). The copy is never editable and changes nothing: it reads the draft as it stands and writes nothing
// back. A diagram and a code block are drawn here from the document's own text, through the same drawing Read uses,
// since Crepe draws a code block only once it scrolls into view.
import { createRoot } from "react-dom/client";
import { createRef } from "react";
import DOMPurify from "dompurify";
import { LanguageDescription } from "@codemirror/language";
import { languages } from "@codemirror/language-data";
import { classHighlighter, highlightTree } from "@lezer/highlight";
import type { EditorView } from "@milkdown/kit/prose/view";
import Rich, { type DrawnCopy } from "./Rich";
import { renderMermaidBlock } from "./mermaid-block";
import type { EditorHistory } from "./history";
import { Problem } from "./messages";
import { EXPORT_LIMIT, NOT_SAFE, TOO_LARGE_TO_EXPORT, buildPage, byteLength, exportFile, sanitizeExport, serialize, type CodeBlock } from "./export-page";
import { EXPORT_THEME, exportStyle } from "./export-style";
import { themeRoles } from "./themes";

/** How long the copy may take to draw, and to read its images, before the export gives up. */
const DRAW_TIME = 60_000;
// Highlighting is skipped for a code block longer than this, as it is drawn plain in Read until it is in view.
const HIGHLIGHT_LIMIT = 200_000;
const frame = () => new Promise<void>((done) => requestAnimationFrame(() => done()));

async function highlight(text: string, language: string): Promise<CodeBlock["spans"]> {
  const description = language ? LanguageDescription.matchLanguageName(languages, language, true) : null;
  if (!description || text.length > HIGHLIGHT_LIMIT) return undefined;
  try {
    const support = await description.load();
    const spans: [number, number, string][] = [];
    highlightTree(support.language.parser.parse(text), classHighlighter, (from, to, classes) => { spans.push([from, to, classes]); });
    return spans;
  } catch { return undefined; }
}

// As Crepe draws a diagram's preview: the same drawing, sanitized the same way.
const diagramPurifier = DOMPurify();
async function diagram(text: string): Promise<CodeBlock["diagram"]> {
  const drawn = await new Promise<string>((done) => { renderMermaidBlock("mermaid", text, (value) => done(value ?? "")); });
  const fragment = diagramPurifier.sanitize(drawn, { RETURN_DOM_FRAGMENT: true }) as DocumentFragment;
  const svg = fragment.querySelector("svg");
  if (svg) return { svg };
  return { status: fragment.textContent?.trim() || "Diagram unavailable. Check its source." };
}

async function codeBlocks(view: EditorView): Promise<CodeBlock[]> {
  const found: { text: string; language: string }[] = [];
  view.state.doc.descendants((node) => {
    if (node.type.name !== "code_block") return true;
    found.push({ text: node.textContent, language: String(node.attrs.language ?? "") });
    return false;
  });
  return Promise.all(found.map(async ({ text, language }) => language.toLowerCase() === "mermaid"
    ? { text, diagram: await diagram(text) }
    : { text, spans: await highlight(text, language) }));
}

/** The KaTeX font families the drawn math uses, or null when the page cannot tell. */
function mathFamilies(root: Element): Set<string> | null {
  const families = new Set<string>();
  for (const node of root.querySelectorAll(".katex, .katex *")) {
    const family = getComputedStyle(node).fontFamily.split(",")[0]?.trim().replace(/^["']|["']$/g, "");
    if (family?.startsWith("KaTeX_")) families.add(family);
  }
  return families.size ? families : null;
}

export interface DrawnPage {
  /** The page's body, through every layer in export-page.ts. */
  fragment: DocumentFragment;
  /** The stylesheet it needs. */
  style: string;
  /** Its first heading, if it has one. */
  heading: string;
}

/** The length of the image a read brought, if it brought one: a data: URL, alone or with its size. */
function imageLength(value: unknown): number {
  const url = typeof value === "string" ? value : (value as { url?: unknown } | null)?.url;
  return typeof url === "string" && url.startsWith("data:") ? url.length : 0;
}

/**
 * Draws `text` as Read draws the document at `path`, off screen, and returns the checked page. With `bounded`, it
 * stops as soon as the images read so far would pass the export's limit, before building anything from them.
 */
export async function drawPage(path: string, text: string, bounded = false): Promise<DrawnPage> {
  const host = document.createElement("div");
  host.className = "export-copy";
  host.setAttribute("aria-hidden", "true");
  host.inert = true;
  document.body.append(host);
  const root = createRoot(host);
  const reads: Promise<unknown>[] = [];
  // One stop for every wait: the deadline, a failed drawing, or images past the limit. A read that never answers
  // cannot hold the export past the deadline.
  let stop!: (reason: Problem) => void;
  const stopped = new Promise<never>((_, failed) => { stop = failed; });
  stopped.catch(() => {});
  const timer = setTimeout(() => stop(new Problem("The page took too long to draw, so nothing was exported.")), DRAW_TIME);
  let imageBytes = 0;
  const reading = (read: Promise<unknown>) => {
    reads.push(read);
    if (bounded) void read.then((value) => {
      imageBytes += imageLength(value);
      if (imageBytes > EXPORT_LIMIT) stop(new Problem(TOO_LARGE_TO_EXPORT));
    }, () => {});
  };
  try {
    const view = await Promise.race([stopped, new Promise<EditorView>((done, failed) => {
      const copy: DrawnCopy = { drawn: done, reading };
      root.render(<Rich path={path} text={text} onChange={() => {}} onError={failed} history={createRef<EditorHistory>()} copy={copy} />);
    })]);
    // Images and math arrive after the page: wait for each read, and for any read that one leads to.
    for (;;) {
      await Promise.race([stopped, frame().then(frame)]);
      const waiting = reads.splice(0);
      if (!waiting.length) break;
      await Promise.race([stopped, Promise.allSettled(waiting)]);
    }
    const page = host.querySelector(".ProseMirror");
    if (!page) throw new Problem("The page could not be drawn, so nothing was exported.");
    const broken = new Set<Element>();
    await Promise.all([...page.querySelectorAll<HTMLImageElement>("img[src]")].map((image) => image.decode().catch(() => { broken.add(image); })));
    const code = await codeBlocks(view);
    const drawnBlocks = page.querySelectorAll(".milkdown-code-block").length;
    if (drawnBlocks !== code.length) throw new Problem(NOT_SAFE);
    const built = buildPage(page, { code, broken }, document.implementation.createHTMLDocument(""));
    const fragment = sanitizeExport(serialize(built));
    if (!fragment) throw new Problem(NOT_SAFE);
    const math = page.querySelector(".katex") ? mathFamilies(page) : false;
    return { fragment, style: exportStyle(math), heading: fragment.querySelector("h1")?.textContent?.trim() ?? "" };
  } finally {
    clearTimeout(timer);
    root.unmount();
    host.remove();
  }
}

/** The file Export as HTML writes for `text`, the draft of the document at `path`. */
export async function exportHtml(path: string, text: string, title: string): Promise<string> {
  const page = await drawPage(path, text, true);
  const html = exportFile(serialize(page.fragment), page.heading || title, page.style, themeRoles(EXPORT_THEME).paper);
  if (byteLength(html) > EXPORT_LIMIT) throw new Problem(TOO_LARGE_TO_EXPORT);
  return html;
}

const PRINT_ID = "sidelit-print";
/**
 * Puts the page in the one part of the window that prints (style.css hides everything else for print), in place of
 * any page printed before. The window's own content stays as it is.
 */
export async function preparePrint(path: string, text: string): Promise<void> {
  const page = await drawPage(path, text);
  const holder = document.createElement("div");
  holder.id = PRINT_ID;
  const style = document.createElement("style");
  style.textContent = page.style;
  const main = document.createElement("main");
  main.className = "sidelit-export";
  main.append(document.importNode(page.fragment, true));
  holder.append(style, main);
  document.getElementById(PRINT_ID)?.remove();
  document.body.append(holder);
}

/** Takes the printed page out of the window. */
export function clearPrint() {
  document.getElementById(PRINT_ID)?.remove();
}
