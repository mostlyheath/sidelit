import { clipboardLink, isClipboard } from "./clipboard-page";
import type { Spot } from "./back";
import { followPage, useReadingTime, type Reading } from "./reading";
import { useEffect, useImperativeHandle, useRef, useState, type Ref } from "react";
import { Crepe } from "@milkdown/crepe";
import { editorStateOptionsCtx, editorViewCtx, parserCtx, prosePluginsCtx, schemaCtx, serializerCtx } from "@milkdown/kit/core";
import type { Ctx } from "@milkdown/kit/ctx";
import { $prose } from "@milkdown/kit/utils";
import { customInputRulesKey } from "@milkdown/kit/prose";
import { EditorState, NodeSelection, Plugin, TextSelection } from "@milkdown/kit/prose/state";
import type { EditorView } from "@milkdown/kit/prose/view";
import { Fragment, type Node as ProseNode } from "@milkdown/kit/prose/model";
import { Decoration, DecorationSet } from '@milkdown/kit/prose/view';
import { undo, redo } from "@milkdown/kit/prose/history";
import { HighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { tags } from "@lezer/highlight";
import { api } from "./api";
import { showCopied } from "./copied";
import { EXPAND_CLASS, renderDiagramPreview, renderMermaidBlock } from "./mermaid-block";
import { frontmatter, replaceBody } from "./fidelity";
import type { EditorHistory } from "./history";
import { hasHistory, historyOf, resume, type Left } from "./kept-history";
import { elementContext, textContext, type SelectionContext } from "./inspection";
import { findText, locateSelection, markSelection, markTarget } from './selection-dom';
import { blocksFit, type ChangeSet } from "./changes";
import { claimJump, claimReveal, type Jump } from "./jump";
import { displayMath, findInlineMath, mathSources, MAX_MATH_PER_DOCUMENT, MAX_MATH_SOURCE } from "./math";
import { findInDocument } from "./find";
import { editAddsUnsafeLink } from "./links";
import { configureLinks, linkEdits, linkSelection, typedLink } from "./edit-links";
import { isRemote, machineOf } from "./remote-id";
import { blockWriter, checkBeforeWrite, type BlockWriter } from "./markdown-blocks";
import { logError } from "./error-log";
import { drawEvidence } from "./evidence-draw";
import type { Drawing } from "./EvidenceBar";
import { drawGithub, keepGithubSyntax } from "./github-draw";
import { closedAround, disclosureAt, drawHtml, htmlLinkAt, htmlStructure } from "./html-draw";
// Crepe's theme/common/style.css, file by file, with its toolbar rules from ./crepe-toolbar.css (that file says why).
import "@milkdown/crepe/theme/common/prosemirror.css";
import "@milkdown/crepe/theme/common/reset.css";
import "@milkdown/crepe/theme/common/block-edit.css";
import "@milkdown/crepe/theme/common/code-mirror.css";
import "@milkdown/crepe/theme/common/cursor.css";
import "@milkdown/crepe/theme/common/image-block.css";
import "@milkdown/crepe/theme/common/link-tooltip.css";
import "@milkdown/crepe/theme/common/list-item.css";
import "@milkdown/crepe/theme/common/placeholder.css";
import "./crepe-toolbar.css";
import "@milkdown/crepe/theme/common/table.css";
import "@milkdown/crepe/theme/common/latex.css";
import "@milkdown/crepe/theme/common/top-bar.css";
import "@milkdown/crepe/theme/common/diff.css";
import "@milkdown/crepe/theme/common/ai.css";
import "@milkdown/crepe/theme/frame.css";

const codeHighlight = syntaxHighlighting(
  HighlightStyle.define([
    { tag: tags.keyword, color: "var(--syntax-keyword)" },
    { tag: [tags.string, tags.regexp], color: "var(--syntax-string)" },
    { tag: [tags.number, tags.bool, tags.null], color: "var(--syntax-number)" },
    { tag: tags.function(tags.variableName), color: "var(--syntax-function)" },
    { tag: [tags.typeName, tags.className], color: "var(--syntax-type)" },
    {
      tag: [tags.variableName, tags.propertyName],
      color: "var(--syntax-variable)",
    },
    { tag: tags.comment, color: "var(--muted)", fontStyle: "italic" },
  ]),
);
const positions = new Map<string, number>();
// Images arrive over IPC; reserving their last known size stops recreated views from collapsing and shifting the page.
const imageSizes = new Map<string, { width: number; height: number }>();
// An SVG that gives no size of its own draws at its viewBox's, as it would beside the diagram tool that made it, and
// the column still caps its width. Left alone it would draw at 300 by 150 or less, however large the diagram.
const MAX_SVG_SIDE = 4096;
const svgSize = ([width, height]: [number, number]) => {
  const scale = Math.min(1, MAX_SVG_SIDE / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
};
// Which disclosures drawn from `<details>` the reader opened or closed, by document; the document never holds it.
const disclosed = new Map<string, Map<string, boolean>>();
const disclosedIn = (path: string) => {
  let states = disclosed.get(path);
  if (!states) disclosed.set(path, states = new Map());
  return states;
};
let mathRenderer: Promise<typeof import("./math-render")> | undefined;
let renderMath: typeof import("./math-render").renderMath | undefined;
function mathWidget(source: string, display: boolean) {
  const dom = document.createElement(display ? "div" : "span");
  dom.className = display ? "math-drawn math-display" : "math-drawn";
  dom.dataset.sidelitOverlay = "";
  dom.contentEditable = "false";
  dom.innerHTML = renderMath!(source, display);
  return dom;
}
function removedWidget(text: string) {
  const dom = document.createElement("div");
  dom.className = "sidelit-removed";
  // An attribute, not a text node, so a removed passage cannot join a selection.
  const clean = text.replace(/\s+/g, " ").trim();
  dom.dataset.removed = clean.length > 240 ? clean.slice(0, 239) + "…" : clean;
  dom.contentEditable = "false";
  return dom;
}
const emptyEnd = (node: ProseNode) => node.lastChild?.type.name === "paragraph" && !node.lastChild.content.size;
/** Whether `doc` is `before` with only Crepe's automatic empty paragraph added at the end. An empty paragraph
 * after one already there is an edit: Markdown leaves out only the last. */
const trailingParagraph = (before: ProseNode, doc: ProseNode) =>
  doc.childCount === before.childCount + 1 && emptyEnd(doc) && !emptyEnd(before)
  && doc.cut(0, doc.content.size - doc.lastChild!.nodeSize).eq(before);
/**
 * Milkdown's `replaceAll(markdown, true)`: a new document in a new editor state, so Undo cannot reach the replaced text.
 * A block equal to one already in the editor keeps that one's node. ProseMirror's view keeps the node it drew a block
 * from when the new one is equal, and unless the document holds that same node it compares the block in full on every
 * later key press: after a reload, the whole document on each key.
 */
export const replaceText = (markdown: string) => (ctx: Ctx) => {
  const view = ctx.get(editorViewCtx);
  const parsed = ctx.get(parserCtx)(markdown);
  if (!parsed) return;
  // Old blocks by type and text, in order. Each is used at most once and in document order, and each new block is
  // compared with one of them only, so equal blocks stay separate nodes and many alike cost no more than a few.
  const old: ProseNode[] = [], kept = new Map<string, { at: number[]; next: number }>();
  const key = (node: ProseNode) => node.type.name + "\n" + node.textContent;
  view.state.doc.forEach((node) => {
    const same = kept.get(key(node));
    if (same) same.at.push(old.length); else kept.set(key(node), { at: [old.length], next: 0 });
    old.push(node);
  });
  const blocks: ProseNode[] = [];
  let after = 0;
  parsed.forEach((node) => {
    const same = kept.get(key(node));
    while (same && same.next < same.at.length && same.at[same.next] < after) same.next++;
    const at = same?.at[same.next];
    if (at !== undefined && old[at].eq(node)) { blocks.push(old[at]); same!.next++; after = at + 1; }
    else blocks.push(node);
  });
  const doc = parsed.copy(Fragment.from(blocks));
  view.updateState(EditorState.create(ctx.get(editorStateOptionsCtx)({ schema: ctx.get(schemaCtx), doc, plugins: ctx.get(prosePluginsCtx) })));
};
/**
 * A copy of the page drawn off screen for Export as HTML and Print (src/export-draw.tsx). It is never editable, keeps
 * no position, registers no check before Save, and tells the exporter when it is drawn and of each read it waits on.
 */
export interface DrawnCopy {
  drawn(view: EditorView): void;
  reading(read: Promise<unknown>): void;
}
// What a closed editor keeps so Undo survives a tab switch (SID-50), in memory only, by document: the text it showed when
// it was left, with the page that text was written from, its history, and the page it was loaded as with the bytes that
// came from it. Used only if the draft is that same text; dropped when the tab closes. At most KEPT_LIMIT documents keep
// one; the one kept longest ago goes first.
interface Kept extends Left { text: string; loadedText: string }
const kept = new Map<string, Kept>();
const KEPT_LIMIT = 12;
// Documents closed whose editor may still be unmounting: it leaves nothing, even if the file is opened again before
// disposeRich runs. The next editor for the path clears the mark as it starts.
const closed = new Set<string>();
export function closeRich(path: string) {
  kept.delete(path);
  if (!isClipboard(path)) closed.add(path);
}
export function disposeRich(path: string) {
  kept.delete(path);
  positions.delete(path);
  disclosed.delete(path);
}
export default function Rich({
  path,
  text,
  onChange,
  onError,
  history,
  editLink,
  inspect = false,
  onTextSelection,
  onElementInspect,
  refresh = 0,
  editable = false,
  attachment,
  reveal = 0,
  changes,
  changeNav,
  jump,
  onJumpMissed,
  onNote,
  onChangesUnmapped,
  search,
  onSearchCount,
  follow,
  onLink,
  onDiagram,
  reading,
  evidence,
  copy,
}: {
  path: string;
  text: string;
  onChange: (text: string) => void;
  onError: (e: unknown) => void;
  history: Ref<EditorHistory>;
  editLink?: Ref<() => boolean>;
  inspect?: boolean;
  onTextSelection?: (selection: SelectionContext | null) => void;
  onElementInspect?: (selection: SelectionContext) => void;
  refresh?: number;
  editable?: boolean;
  evidence?: Drawing[];
  attachment?: SelectionContext;
  reveal?: number;
  changes?: ChangeSet;
  changeNav?: { index: number; nonce: number };
  jump?: Jump;
  onNote?: (from: Spot) => void;
  onJumpMissed?: (jump: Jump) => void;
  onChangesUnmapped?: (unmapped: boolean) => void;
  search?: { query: string; index: number; nonce: number };
  onSearchCount?: (count: number) => void;
  // Find or a walkthrough is up: when the pane's height changes, a match or stop that was in view stays in view.
  follow?: boolean;
  // A link clicked in a document on another machine. The app resolves it there; local links go to Rust.
  onLink?: (href: string) => void;
  // Expand on a diagram: a copy of its drawing, for the app to show larger, and the button to come back to.
  onDiagram?: (diagram: { drawing: SVGSVGElement; from: HTMLElement }) => void;
  reading?: Reading;
  copy?: DrawnCopy;
}) {
  const root = useRef<HTMLDivElement>(null);
  const [ready, setReady] = useState(false);
  useReadingTime(ready ? reading : undefined, path, text);
  // A clipboard page or a document on another machine is never editable, whatever the mode says.
  const clipboard = isClipboard(path);
  const canEdit = useRef(false);
  canEdit.current = editable && !inspect && !clipboard && !isRemote(path) && !copy;
  const copied = useRef(copy);
  copied.current = copy;
  // A read the exporter waits for before it takes the page.
  const awaited = <T,>(read: Promise<T>) => { copied.current?.reading(read); return read; };
  const linkTo = useRef(onLink);
  linkTo.current = onLink;
  const diagramTo = useRef(onDiagram);
  // The code block Copy last pressed; Crepe tells of a finished copy without saying which.
  const copyPressed = useRef<Element>(undefined);
  diagramTo.current = onDiagram;
  const highlight = useRef<(() => void) | undefined>(undefined);
  // The passage a walkthrough last pointed at.
  const pointed = useRef<Element | null>(null);
  const instance = useRef<Crepe | null>(null);
  const excerpts = useRef<{ doc: ProseNode; items: Decoration[] } | undefined>(undefined);
  const marks = useRef({ changes, active: changeNav?.index ?? 0, nonce: changeNav?.nonce ?? 0, version: 0, search });
  const searched = useRef(onSearchCount);
  searched.current = onSearchCount;
  const unmapped = useRef(onChangesUnmapped);
  unmapped.current = onChangesUnmapped;
  const redraw = () => {
    marks.current.version++;
    // Carries no steps, so it cannot change the document or its history.
    instance.current?.editor.action((ctx) => {
      const view = ctx.get(editorViewCtx);
      view.dispatch(view.state.tr.setMeta("sidelit-redraw", true));
    });
  };
  const images = useRef(new Set<() => void>());
  useEffect(() => { images.current.forEach(reload => reload()); }, [refresh]);
  const callback = useRef(onChange);
  callback.current = onChange;
  const errors = useRef(onError);
  errors.current = onError;
  const inspection = useRef(inspect);
  inspection.current = inspect;
  const textSelection = useRef(onTextSelection);
  textSelection.current = onTextSelection;
  const elementInspection = useRef(onElementInspect);
  elementInspection.current = onElementInspect;
  const applied = useRef(text);
  const current = useRef(text);
  current.current = text;
  const changing = useRef(false);
  useEffect(() => {
    if (!inspect) root.current?.querySelectorAll('[data-sidelit-inspect-hover]').forEach(node => node.removeAttribute('data-sidelit-inspect-hover'));
  }, [inspect]);
  const captureText = () => {
    if (inspection.current) return;
    const selection = window.getSelection();
    const context = selection && textContext(selection, current.current, root.current?.querySelector('.ProseMirror') ?? undefined);
    textSelection.current?.(context ?? null);
  };
  useEffect(() => { instance.current?.setReadonly(!canEdit.current); }, [editable, inspect]);
  useEffect(() => {
    if (!attachment) return;
    let cleanup: (() => void) | undefined;
    const frame = requestAnimationFrame(() => {
      const node = root.current?.querySelector('.ProseMirror'); if (!node) return;
      const shouldReveal = claimReveal(reveal);
      if (shouldReveal && !locateSelection(node, attachment)) { errors.current('The captured selection could not be located. Select the current content again.'); return; }
      cleanup = markSelection(node, attachment, shouldReveal);
    });
    return () => { cancelAnimationFrame(frame); cleanup?.(); };
  }, [attachment, reveal, text, ready]);
  useImperativeHandle(editLink, () => () => canEdit.current && !!instance.current?.editor.action(linkSelection), []);
  useImperativeHandle(history, () => (action) => {
    if (!canEdit.current) return;
    instance.current?.editor.action((ctx) => {
      const view = ctx.get(editorViewCtx);
      (action === "undo" ? undo : redo)(view.state, view.dispatch);
      view.focus();
    });
  }, []);
  useEffect(() => {
    let stopped = false;
    closed.delete(path);
    let drawn: { doc: unknown; version: number; editing: boolean; set: DecorationSet } | undefined;
    const stepped = { find: "", change: "" };
    const previous = new Map<string, import("@milkdown/kit/prose/model").Node | null>();
    let blocks: BlockWriter | undefined;
    // The page the document loaded as, and the bytes it came from, as the plugin's view holds them.
    let baseline: { get(): { doc: ProseNode; text: string }; set(doc: ProseNode, text: string): void } | undefined;
    // The draft last written block by block, and the text it replaced the body of.
    let unchecked: { draft: string; original: string } | undefined;
    // Before Save, or when the editor goes, a draft written block by block is checked against a full write once.
    const check = () => {
      const last = unchecked;
      unchecked = undefined;
      if (!last || applied.current !== last.draft) return;
      const body = blocks?.verify();
      if (body === undefined) return;
      logError(new Error("Markdown written block by block differed from a full write; this editor now writes in full."), "rich editor");
      const next = replaceBody(last.original, body);
      applied.current = next;
      callback.current(next);
    };
    const unregister = copy ? () => {} : checkBeforeWrite(path, check);
    // An image in drawn HTML loads as a Markdown image does: through `image_data` (`remote_image` for a document on
    // another machine), which checks the path and returns a data: URL. The document's own `src` is never given to the
    // element.
    const htmlImage = (image: HTMLImageElement, source: string) => {
      const alt = image.alt;
      const authored = image.hasAttribute("width") || image.hasAttribute("height");
      const remote = isRemote(path);
      // Until it loads, and if it cannot, the words say where the image is, as for a Markdown image there.
      const there = `Image on ${machineOf(path)}${alt ? `: ${alt}` : ""}`;
      if (remote) {
        image.removeAttribute("src"); image.alt = there;
        // Bytes Rust passed that the page still cannot draw show the words too, not a broken image.
        image.addEventListener("error", () => { image.removeAttribute("src"); image.alt = there; });
      }
      let read = 0;
      const reload = () => {
        if (read && !image.isConnected) { images.current.delete(reload); return; }
        const token = ++read;
        void awaited((remote ? api.remoteImage : api.image)(path, source))
          .then(({ url, size }) => {
            if (token !== read) return;
            if (!authored) {
              if (size) { const drawn = svgSize(size); image.width = drawn.width; image.height = drawn.height; }
              else { image.removeAttribute("width"); image.removeAttribute("height"); }
            }
            image.src = url; image.alt = alt;
          })
          .catch(() => {
            if (token !== read || (remote && image.hasAttribute("src"))) return;
            image.removeAttribute("src"); image.alt = remote ? there : alt + " (image unavailable or outside allowed folders)";
          });
      };
      images.current.add(reload); reload();
    };
    const crepe = new Crepe({
      root: root.current!,
      defaultValue: frontmatter(text).body.replaceAll("\r\n", "\n"),
      // Crepe's block image stores its size in Markdown alt text; keep the standard image schema.
      features: {
        [Crepe.Feature.Latex]: false,
        [Crepe.Feature.ImageBlock]: false,
      },
      featureConfigs: {
        [Crepe.Feature.CodeMirror]: { theme: { extension: codeHighlight }, renderPreview: copied.current ? renderMermaidBlock : renderDiagramPreview,
          // Crepe calls this once the code is on the clipboard: the button that was pressed says so.
          onCopy: () => { const pressed = copyPressed.current; if (pressed?.isConnected) showCopied(pressed); } },
      },
    });
    crepe.setReadonly(!canEdit.current);
    crepe.editor.config(configureLinks).use(typedLink).use(linkEdits);
    crepe.editor.use(keepGithubSyntax);
    crepe.editor.use(
      $prose(
        (ctx) => (blocks = blockWriter(() => ctx.get(serializerCtx)),
          new Plugin({
            // Disk content may already hold such links, as at load; refusing it would leave
            // the editor showing stale text that the next edit writes back over the file.
            filterTransaction(tr) {
              if (!tr.docChanged || changing.current) return true;
              // Read changes nothing. A code block's own keymap (Backspace at its start, Mod-Enter) dispatches
              // even in a read-only page; only Crepe's automatic paragraph, which never reaches the draft, passes.
              if (!canEdit.current && !trailingParagraph(tr.before, tr.doc)) return false;
              return !editAddsUnsafeLink(tr.before, tr.doc);
            },
            // At the end, typing --- selects the divider before Crepe adds its trailing paragraph.
            // WebKit highlights everything above it. Move into that paragraph only for the input rule.
            appendTransaction(transactions, _before, state) {
              const { selection } = state;
              if (!(selection instanceof NodeSelection) || selection.node.type.name !== "hr") return;
              if (selection.$to.nodeAfter?.type.name !== "paragraph" || !transactions.some((tr) => tr.getMeta(customInputRulesKey))) return;
              return state.tr.setSelection(TextSelection.create(state.doc, selection.to + 1)).scrollIntoView();
            },
            view: (initial) => {
              // Returning to the loaded document must restore its original Markdown bytes.
              let baselineDoc = initial.state.doc;
              let baselineText = changing.current ? current.current : text;
              baseline = { get: () => ({ doc: baselineDoc, text: baselineText }), set: (doc, bytes) => { baselineDoc = doc; baselineText = bytes; } };
              return {
                update(view, previous) {
                  if (stopped) return;
                  if (changing.current) {
                    baselineDoc = view.state.doc;
                    baselineText = current.current;
                    return;
                  }
                  if (view.state.doc.eq(previous.doc)) return;
                  // Crepe's automatic paragraph after a final code block or table is not an edit. An empty paragraph
                  // after one already there is: Markdown leaves out only the last.
                  const { doc } = view.state;
                  if (trailingParagraph(previous.doc, doc)) {
                    if (previous.doc.eq(baselineDoc)) baselineDoc = doc;
                    return;
                  }
                  const loaded = view.state.doc.eq(baselineDoc);
                  const next = loaded
                    ? baselineText
                    : replaceBody(current.current, blocks!.write(view.state.doc));
                  unchecked = loaded || blocks!.full ? undefined : { draft: next, original: current.current };
                  applied.current = next;
                  callback.current(next);
                },
              };
            },
            props: {
              // Crepe changes view props; a decoration update also refreshes nested CodeMirror read-only state.
              decorations(state) {
                const editing = canEdit.current, { version, changes, active, nonce, search } = marks.current;
                if (drawn?.doc === state.doc && drawn.version === version && drawn.editing === editing) return drawn.set;
                const items: Decoration[] = !editing && excerpts.current?.doc === state.doc ? [...excerpts.current.items] : [];
                // Where Find's current match and the change just gone to are: a closed disclosure around either opens,
                // once for each step, so the reader can close it again.
                const opens: number[] = [];
                const step = (kind: "find" | "change", at: number, signature: string) => {
                  if (!editing && stepped[kind] !== signature) { stepped[kind] = signature; opens.push(at); }
                };
                let drawnMath = 0;
                const hidden: [number, number][] = [];
                let sources: ReturnType<typeof mathSources> | undefined;
                const inMarkdown = (text: string) => (sources ??= mathSources(frontmatter(current.current).body))(text);
                const math = (from: number, to: number, source: string, display: boolean, at: number) => {
                  if (source.length > MAX_MATH_SOURCE || ++drawnMath > MAX_MATH_PER_DOCUMENT) return;
                  hidden.push([from, to]);
                  items.push(Decoration.inline(from, to, { class: 'math-source' }));
                  items.push(Decoration.widget(at, () => mathWidget(source, display), { key: `math:${display}:${source}`, side: -1, ignoreSelection: true }));
                };
                // Alerts and footnotes are drawn over the text while reading, as math is (github-draw.ts).
                if (!editing) {
                  const github = drawGithub(state.doc);
                  // One at a time: a page may hold more than a call can take as arguments.
                  for (const item of github.items) items.push(item);
                  for (const range of github.hidden) hidden.push(range);
                }
                state.doc.descendants((node, pos, parent) => {
                  if (node.type.name === 'code_block') {
                    items.push(Decoration.node(pos, pos + node.nodeSize, { 'data-sidelit-editable': String(editing) }));
                    return false;
                  }
                  // Math is drawn over the text while reading; the document itself never holds it.
                  // While editing, only code blocks are drawn on, and none is inside a paragraph or heading.
                  if (editing || !renderMath) return !node.isTextblock;
                  if (node.type.name === 'paragraph' && node.childCount) {
                    let plain = true;
                    node.forEach(child => { if (child.marks.length || !(child.isText || child.type.name === 'hardbreak')) plain = false; });
                    const shown = plain ? displayMath(node.textBetween(0, node.content.size, '\n', '\n')) : undefined;
                    const source = shown && inMarkdown(shown);
                    if (source) { math(pos + 1, pos + node.nodeSize - 1, source, true, pos + 1); return false; }
                  }
                  if (node.isText && parent?.type.name !== 'code_block' && !node.marks.some(mark => mark.type.name === 'inlineCode')) {
                    for (const match of findInlineMath(node.text!)) {
                      const source = inMarkdown(match.source);
                      if (source) math(pos + match.from, pos + match.to, source, false, pos + match.from);
                    }
                  }
                });
                if (changes) {
                  const fits = blocksFit(changes.richCount, state.doc);
                  queueMicrotask(() => unmapped.current?.(!fits));
                  if (fits) {
                    const tops: { node: typeof state.doc; pos: number }[] = [];
                    state.doc.forEach((node, pos) => { tops.push({ node, pos }); });
                    changes.changes.forEach((change, index) => {
                      const className = 'sidelit-change' + (index === active ? ' active' : '');
                      if (index === active && nonce && tops[change.richFrom]) step("change", tops[change.richFrom].pos, `${index}\n${nonce}`);
                      for (let at = change.richFrom; at < change.richTo; at++) {
                        const { node, pos } = tops[at];
                        items.push(Decoration.node(pos, pos + node.nodeSize, { class: className, 'data-sidelit-change': String(index) }));
                      }
                      if (change.kind === 'removed') {
                        items.push(Decoration.widget(tops[change.richFrom]?.pos ?? state.doc.content.size, () => {
                          const dom = removedWidget(change.oldText);
                          dom.dataset.sidelitChange = String(index);
                          if (index === active) dom.classList.add('active');
                          return dom;
                        }, { key: `removed:${index}:${index === active}:${change.oldText.length}`, side: -1 }));
                      }
                      if (change.kind === 'changed' && change.richTo === change.richFrom + 1) {
                        const { node, pos } = tops[change.richFrom];
                        let old = previous.get(change.oldText);
                        if (old === undefined) {
                          try { old = ctx.get(parserCtx)(change.oldText).firstChild; } catch { old = null; }
                          previous.set(change.oldText, old ?? null);
                        }
                        if (old && node.isTextblock && old.type === node.type) {
                          const start = node.content.findDiffStart(old.content), end = node.content.findDiffEnd(old.content);
                          if (start !== null && end && end.a > start) items.push(Decoration.inline(pos + 1 + start, pos + 1 + end.a, { class: 'sidelit-change-text' }));
                        }
                      }
                    });
                  }
                }
                if (search?.query.trim()) {
                  const found = findInDocument(state.doc, search.query, hidden);
                  queueMicrotask(() => searched.current?.(found.length));
                  const focused = found[Math.min(search.index, found.length - 1)];
                  if (focused) step("find", focused.from, `${search.query}\n${search.index}\n${search.nonce}\n${focused.from}`);
                  const blocks = new Set<number>();
                  for (const match of found) {
                    if (!match.code) items.push(Decoration.inline(match.from, match.to, { class: 'sidelit-find' + (match === focused ? ' active' : '') }));
                    else if (match === focused) items.push(Decoration.node(match.code.from, match.code.to, { class: 'sidelit-find-block active', 'data-sidelit-find-nth': String(match.code.nth) }));
                    else if (!blocks.has(match.code.from) && match.code.from !== focused?.code?.from) { blocks.add(match.code.from); items.push(Decoration.node(match.code.from, match.code.to, { class: 'sidelit-find-block' })); }
                  }
                }
                // The allowed part of raw HTML is drawn over the text while reading (html-draw.ts, html-allow.ts).
                if (!editing) {
                  const html = htmlStructure(state.doc), states = disclosedIn(path);
                  const isOpen = (key: string, initial: boolean) => states.get(key) ?? initial;
                  for (const at of opens) for (const key of closedAround(html, at, isOpen)) states.set(key, true);
                  for (const item of drawHtml(html, { isOpen, image: htmlImage, clipboard })) items.push(item);
                }
                const set = DecorationSet.create(state.doc, items);
                drawn = { doc: state.doc, version, editing, set };
                return set;
              },
              markViews: clipboard ? {
                link(mark) {
                  const href = mark.attrs.href;
                  if (!clipboardLink(href)) return { dom: document.createElement("span") };
                  const dom = document.createElement("a");
                  dom.setAttribute("href", href);
                  return { dom };
                },
              } : undefined,
              nodeViews: {
                image(node) {
                  if (clipboard) {
                    const dom = document.createElement("span");
                    dom.textContent = node.attrs.alt ?? "";
                    return { dom };
                  }
                  // An image beside a document on another machine is read from there through Rust. Until it loads,
                  // and whenever it cannot (refused, missing, or a host too old to serve images), a quiet line says
                  // where it is.
                  if (isRemote(path)) {
                    const box = document.createElement("span");
                    const note = () => {
                      box.className = "remote-image";
                      box.replaceChildren(`Image on ${machineOf(path)}${node.attrs.alt ? `: ${node.attrs.alt}` : ""}`);
                    };
                    note();
                    let disposed = false, drawn = false;
                    let read = 0;
                    const reload = () => {
                      const token = ++read;
                      void awaited(api.remoteImage(path, node.attrs.src)).then(({ url, size }) => {
                        if (disposed || token !== read) return;
                        const image = document.createElement("img");
                        image.alt = node.attrs.alt ?? "";
                        image.title = node.attrs.title ?? "";
                        if (size) { const drawn = svgSize(size); image.width = drawn.width; image.height = drawn.height; }
                        // Shown only once it has drawn, so bytes the page cannot draw never replace what is shown.
                        image.addEventListener("load", () => {
                          if (disposed || token !== read) return;
                          box.className = "";
                          box.replaceChildren(image);
                          drawn = true;
                        }, { once: true });
                        image.addEventListener("error", () => { if (!disposed && token === read && !drawn) note(); }, { once: true });
                        image.src = url;
                      // A drawn image stays when a later read fails, as the page keeps what Sidelit last read.
                      }).catch(() => { if (!disposed && token === read && !drawn) note(); });
                    };
                    images.current.add(reload); reload();
                    return { dom: box, destroy: () => { disposed = true; images.current.delete(reload); } };
                  }
                  const image = document.createElement("img");
                  image.alt = node.attrs.alt ?? "";
                  image.title = node.attrs.title ?? "";
                  const sizeKey = `${path}\n${node.attrs.src}`;
                  const known = imageSizes.get(sizeKey);
                  if (known) { image.width = known.width; image.height = known.height; }
                  // Set when the size comes from an SVG's viewBox rather than the image's natural size.
                  let given = false;
                  image.addEventListener("load", () => {
                    if (given || !image.naturalWidth) return;
                    imageSizes.set(sizeKey, { width: image.naturalWidth, height: image.naturalHeight });
                    image.width = image.naturalWidth; image.height = image.naturalHeight;
                  });
                  let disposed = false;
                  let read = 0;
                  const reload = () => {
                    const token = ++read;
                    void awaited(api.image(path, node.attrs.src))
                    .then(({ url, size }) => {
                      if (disposed || token !== read) return;
                      given = !!size;
                      if (size) {
                        const drawn = svgSize(size);
                        imageSizes.set(sizeKey, drawn);
                        image.width = drawn.width; image.height = drawn.height;
                      }
                      image.src = url; image.alt = node.attrs.alt ?? '';
                    })
                    .catch(() => {
                      if (!disposed && token === read) { image.removeAttribute('src'); image.removeAttribute('width'); image.removeAttribute('height'); imageSizes.delete(sizeKey); image.alt = (node.attrs.alt ?? '') + " (image unavailable or outside allowed folders)"; }
                    });
                  };
                  images.current.add(reload); reload();
                  return {
                    dom: image,
                    destroy: () => {
                      disposed = true;
                      images.current.delete(reload);
                    },
                  };
                },
              },
            },
          })),
      ),
    );
    void crepe
      .create()
      .then(() => {
        if (stopped) {
          void crepe.destroy();
          return;
        }
        instance.current = crepe;
        crepe.setReadonly(!canEdit.current);
        setReady(true);
        if (copy) { crepe.editor.action((ctx) => copy.drawn(ctx.get(editorViewCtx))); return; }
        // The page and history of the editor this one replaces, when the draft is the text that one showed.
        const returning = kept.get(path);
        kept.delete(path);
        if (returning && returning.text === current.current && current.current === applied.current) {
          // Changes no text, so it is no edit to the plugin that writes the draft.
          changing.current = true;
          const loaded = crepe.editor.action((ctx) => resume(ctx, returning));
          if (loaded) baseline?.set(loaded, returning.loadedText);
          changing.current = false;
        }
        if (current.current !== applied.current) {
          changing.current = true;
          crepe.editor.action(
            replaceText(frontmatter(current.current).body.replaceAll("\r\n", "\n")),
          );
          changing.current = false;
          applied.current = current.current;
        }
        const position = positions.get(path);
        if (position !== undefined) {
          crepe.editor.action((ctx) => {
            const view = ctx.get(editorViewCtx);
            const at = Math.min(
              position,
              view.state.doc.content.size,
            );
            view.dispatch(
              view.state.tr.setSelection(
                TextSelection.near(view.state.doc.resolve(at)),
              ),
            );
          });
        }
      })
      .catch(errors.current);
    return () => {
      unregister();
      if (instance.current) check();
      blocks?.off();
      stopped = true;
      if (instance.current && copy) { void crepe.destroy(); instance.current = null; }
      if (instance.current) {
        crepe.editor.action((ctx) => {
          const { state } = ctx.get(editorViewCtx);
          kept.delete(path);
          if (baseline && !clipboard && !closed.has(path) && hasHistory(state)) {
            const loaded = baseline.get();
            kept.set(path, { text: applied.current, doc: state.doc.toJSON(), history: historyOf(state), loaded: loaded.doc.toJSON(), loadedText: loaded.text });
            if (kept.size > KEPT_LIMIT) kept.delete(kept.keys().next().value!);
          }
        });
        crepe.editor.action((ctx) =>
          positions.set(path, ctx.get(editorViewCtx).state.selection.anchor),
        );
        void crepe.destroy();
        instance.current = null;
      }
    };
  }, [path]);
  useEffect(() => {
    const pane = root.current, page = pane?.querySelector(".ProseMirror");
    if (!ready || !reading || !pane || !page) return;
    return followPage(pane, page, reading, path, editable ? "edit" : "read");
  }, [ready, reading, path, editable]);
  useEffect(() => {
    if (!ready || !changeNav?.nonce) return;
    const frame = requestAnimationFrame(() => root.current?.querySelector(`[data-sidelit-change="${changeNav.index}"]`)?.scrollIntoView({ block: "center" }));
    return () => cancelAnimationFrame(frame);
  }, [ready, changeNav?.nonce]);
  useEffect(() => {
    if (!ready || renderMath || !text.includes("$")) return;
    let live = true;
    void awaited((mathRenderer ??= import("./math-render")).then((module) => {
      renderMath = module.renderMath;
      if (live) redraw();
    })).catch(errors.current);
    return () => { live = false; };
  }, [ready, text]);
  useEffect(() => {
    if (!ready || !claimJump(jump, "rich")) return;
    const node = root.current?.querySelector(".ProseMirror");
    if (!node) return;
    if (jump.restore) { reading?.restore(jump.restore, "page"); jump.arrived?.(); return; }
    if (jump.heading) {
      node.querySelectorAll("h1,h2,h3,h4,h5,h6")[jump.heading.index]?.scrollIntoView({ block: "start" });
      jump.arrived?.();
      return;
    }
    const target = jump.text ? findText(node, jump.text) : null;
    if (!target) { if (jump.text) onJumpMissed?.(jump); jump.arrived?.(); return; }
    pointed.current = target instanceof Element ? target : target.startContainer.parentElement;
    const clear = markTarget(node, target, true);
    jump.arrived?.();
    const done = () => { clear(); document.removeEventListener("pointerdown", done, true); document.removeEventListener("keydown", done, true); };
    // Wait a beat, so the click or key that led here does not clear the mark at once.
    const timer = setTimeout(() => { document.addEventListener("pointerdown", done, true); document.addEventListener("keydown", done, true); }, 300);
    highlight.current?.();
    highlight.current = () => { clearTimeout(timer); done(); };
  }, [ready, jump?.nonce]);
  useEffect(() => () => highlight.current?.(), []);
  // A bar arriving or leaving changes the pane's height. Keep the current match or stop in view, but only
  // when it was in view before, so a person who scrolled elsewhere is left where they are.
  useEffect(() => {
    const pane = root.current;
    if (!pane || !follow || !ready) return;
    const target = () => pane.querySelector<HTMLElement>(".sidelit-find.active, .sidelit-find-block.active") ?? (pointed.current?.isConnected ? pointed.current : null);
    const visible = () => { const t = target()?.getBoundingClientRect(), p = pane.getBoundingClientRect(); return !!t && t.bottom > p.top && t.top < p.bottom; };
    let seen = visible(), height = pane.clientHeight;
    const scrolled = () => { seen = visible(); };
    const observer = new ResizeObserver(() => {
      if (pane.clientHeight === height) return;
      height = pane.clientHeight;
      if (seen && !visible()) target()?.scrollIntoView({ block: "center" });
      seen = visible();
    });
    observer.observe(pane);
    pane.addEventListener("scroll", scrolled, { passive: true });
    return () => { observer.disconnect(); pane.removeEventListener("scroll", scrolled); };
  }, [follow, ready]);
  useEffect(() => {
    if (instance.current && applied.current !== text) {
      const scroll = root.current!.scrollTop;
      changing.current = true;
      // Disk replacements start new history; Undo must not restore an obsolete version.
      instance.current.editor.action(replaceText(frontmatter(text).body.replaceAll("\r\n", "\n")));
      changing.current = false;
      applied.current = text;
      root.current!.scrollTop = scroll;
    }
  }, [text]);
  useEffect(() => {
    if (!ready || (!evidence && !excerpts.current)) return;
    instance.current?.editor.action(ctx => {
      const view = ctx.get(editorViewCtx);
      excerpts.current = evidence ? { doc: view.state.doc, items: drawEvidence(view, evidence) } : undefined;
    });
    redraw();
  }, [ready, evidence, text]);
  useEffect(() => {
    marks.current.changes = changes;
    marks.current.active = changeNav?.index ?? 0;
    marks.current.nonce = changeNav?.nonce ?? 0;
    if (!changes) unmapped.current?.(false);
    if (ready) redraw();
  }, [changes, changeNav?.index, changeNav?.nonce, ready]);
  useEffect(() => {
    marks.current.search = search;
    if (!ready) return;
    redraw();
    if (!search?.query.trim()) { searched.current?.(0); return; }
    let clear: (() => void) | undefined, timer: ReturnType<typeof setTimeout> | undefined;
    const frame = requestAnimationFrame(() => {
      const target = root.current?.querySelector<HTMLElement>('.sidelit-find.active, .sidelit-find-block.active');
      target?.scrollIntoView({ block: 'center' });
      if (target?.dataset.sidelitFindNth === undefined) return;
      // Decorations cannot reach inside a code block, and it may only now be mounting.
      timer = setTimeout(() => {
        const words = findText(target, search.query, Number(target.dataset.sidelitFindNth));
        if (words) { clear = markTarget(root.current!, words, false); }
      }, 150);
    });
    return () => { cancelAnimationFrame(frame); clearTimeout(timer); clear?.(); };
  }, [ready, search?.query, search?.index, search?.nonce]);
  // A footnote reference leads to its note, and a note's way back to the first reference to it. Both are drawn only while
  // reading (github-draw.ts), from numbers the page set, not from document text.
  const followNote = (target: Element) => {
    const reference = target.closest?.<HTMLElement>("[data-sidelit-note-ref]"), back = target.closest?.<HTMLElement>("[data-sidelit-note-back]");
    const page = root.current;
    if (!page || (!reference && !back)) return false;
    const to = reference
      ? page.querySelector<HTMLElement>(`[data-sidelit-note-back="${Number(reference.dataset.sidelitNoteRef)}"]`)
      : page.querySelector<HTMLElement>(`[data-sidelit-note-ref="${Number(back!.dataset.sidelitNoteBack)}"]`);
    if (!to) return false;
    const from = reading?.capture(path);
    to.scrollIntoView({ block: "center" });
    to.focus({ preventScroll: true });
    if (from) onNote?.(from);
    return true;
  };
  // A disclosure drawn from `<details>` opens and closes for the reader alone (html-draw.ts). It is a button, so Enter
  // and Space reach it as a click.
  const toggleDisclosure = (target: Element) => {
    const found = disclosureAt(target);
    if (!found) return false;
    const open = found.button.getAttribute("aria-expanded") !== "true";
    disclosedIn(path).set(found.key, open);
    found.button.setAttribute("aria-expanded", String(open));
    if (found.body) { found.body.hidden = !open; return true; }
    const focused = document.activeElement === found.button;
    redraw();
    if (focused) [...root.current?.querySelectorAll<HTMLElement>(".sidelit-disclosure") ?? []].find((button) => disclosureAt(button)?.key === found.key)?.focus();
    return true;
  };
  const followLink = (reference: string) => {
    if (clipboard && !clipboardLink(reference)) return;
    if (isRemote(path)) linkTo.current?.(reference);
    else void api.link(clipboard ? null : path, reference).catch(errors.current);
  };
  // A link drawn from HTML has no `href`; its target goes to the same command a Markdown link's does.
  const followHtmlLink = (target: Element) => {
    const reference = htmlLinkAt(target);
    if (reference === undefined) return false;
    followLink(reference);
    return true;
  };
  return (
    <div
      className={'rich-editor' + (!editable ? ' reading' : '')}
      ref={root}
      onMouseUp={captureText}
      onKeyUp={event => { if (event.shiftKey && event.key.startsWith('Arrow')) captureText(); }}
      onKeyDownCapture={event => {
        if ((event.key === "Enter" || event.key === " ") && !inspection.current && (followNote(event.target as Element) || followHtmlLink(event.target as Element))) { event.preventDefault(); event.stopPropagation(); }
      }}
      onPointerDownCapture={event => { if (inspection.current) event.preventDefault(); }}
      onMouseMove={(event) => {
        const target = (event.target as Element).closest?.(".ProseMirror > *, .ProseMirror > * *");
        if (!inspection.current || !target || !root.current?.contains(target)) {
          root.current?.querySelectorAll("[data-sidelit-inspect-hover]").forEach((node) => node.removeAttribute("data-sidelit-inspect-hover"));
          return;
        }
        root.current?.querySelectorAll("[data-sidelit-inspect-hover]").forEach((node) => {
          if (node !== target) node.removeAttribute("data-sidelit-inspect-hover");
        });
        target.setAttribute("data-sidelit-inspect-hover", "true");
      }}
      onMouseLeave={() => root.current?.querySelectorAll("[data-sidelit-inspect-hover]").forEach((node) => node.removeAttribute("data-sidelit-inspect-hover"))}
      onClickCapture={(event) => {
        if (inspection.current) {
          const target = (event.target as Element).closest?.(".ProseMirror > *, .ProseMirror > * *");
          if (target && root.current?.contains(target)) {
            event.preventDefault();
            event.stopPropagation();
            elementInspection.current?.(elementContext(target, current.current));
          }
          return;
        }
        if (followNote(event.target as Element) || toggleDisclosure(event.target as Element) || followHtmlLink(event.target as Element)) { event.preventDefault(); event.stopPropagation(); return; }
        const copy = (event.target as Element).closest?.(".milkdown-code-block .copy-button");
        if (copy) { copyPressed.current = copy; return; }
        const expand = (event.target as Element).closest?.("." + EXPAND_CLASS);
        if (expand) {
          event.preventDefault();
          event.stopPropagation();
          // The drawing beside the button, already sanitized on the page, copied node by node.
          const drawn = expand.parentElement?.querySelector(":scope > svg");
          if (drawn instanceof SVGSVGElement) diagramTo.current?.({ drawing: drawn.cloneNode(true) as SVGSVGElement, from: expand as HTMLElement });
          return;
        }
        const link = (event.target as Element).closest("a");
        if (!link) return;
        event.preventDefault();
        event.stopPropagation();
        followLink(link.getAttribute("href") ?? "");
      }}
    />
  );
}
