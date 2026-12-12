import type { DocumentFormat } from "./formats";

export type SelectionType = "text" | "element" | "document";
export type FeedbackIntent = 'explain' | 'review' | 'edit';
// What a person sees. The identifier stays `edit`: it is what Pi receives.
export const INTENT_LABEL: Record<FeedbackIntent, string> = { explain: 'Explain', review: 'Review', edit: 'Change' };
// A request counts as unsent once it has an instruction or a real selection. This one
// predicate decides it for the toolbar, for dropping a hidden request, and for Quit.
export const hasContent = (message: Pick<FeedbackMessage, 'instruction' | 'selection'>) =>
  message.instruction.trim() !== '' || message.selection.type !== 'document' || message.selection.text.trim() !== '';
export interface SelectionRect { x: number; y: number; width: number; height: number }

export interface SelectionContext {
  type: SelectionType;
  text: string;
  selector?: string;
  tag?: string;
  id?: string;
  classes?: string[];
  styles?: Record<string, string>;
  sourceLine?: number | null;
  // Local Source selection only. feedbackSelection deliberately leaves it out.
  sourceEndLine?: number;
  surrounding?: string;
  locatorConfidence?: "exact" | "inferred";
  truncated?: boolean;
  prefix?: string;
  suffix?: string;
  // DOM text has no visual paragraph separators. Keep a separate, bounded quote for reattachment.
  anchorText?: string;
  rect?: SelectionRect;
  pageUrl?: string;
}

export interface FeedbackDocument {
  path?: string;
  url?: string;
  format: DocumentFormat | "url";
  revision?: number;
  diskHash?: string;
  unsaved?: boolean;
  capturedAt?: string;
  unsavedChanges?: string;
}

export interface FeedbackMessage {
  id: string;
  source: "sidelit";
  projectRoot?: string;
  document: FeedbackDocument;
  selection: SelectionContext;
  instruction: string;
  intent?: FeedbackIntent;
}

export function parseRect(value: unknown): SelectionRect | undefined {
  if (!value || typeof value !== 'object') return;
  const v = value as SelectionRect;
  if (![v.x, v.y, v.width, v.height].every(n => typeof n === 'number' && Number.isFinite(n) && Math.abs(n) <= 100000)) return;
  if (v.width < 0 || v.height < 0) return;
  return { x: v.x, y: v.y, width: v.width, height: v.height };
}

// Offsets are UTF-16 units. Keep the bounds, leaving out a character cut at either edge.
function excerpt(value: string, start: number, end: number) {
  return value.slice(start, end).replace(/^[\uDC00-\uDFFF]|[\uD800-\uDBFF]$/g, "");
}

export function bounded(value: string, limit: number) {
  const clean = value.replace(/\s+/g, " ").trim();
  return clean.length > limit ? `${excerpt(clean, 0, limit - 1)}…` : clean;
}

export function lineForText(source: string, selected: string): number | null {
  const needle = selected.trim();
  if (!needle) return null;
  const offset = source.indexOf(needle);
  return offset < 0 || source.indexOf(needle, offset + 1) >= 0 ? null : source.slice(0, offset).split("\n").length;
}

function escapeSelector(value: string) {
  return value.replace(/[^a-zA-Z0-9_-]/gu, (char) => `\\${char}`);
}

export function selectorFor(element: Element) {
  const parts: string[] = [];
  let current: Element | null = element;
  let depth = 0;
  while (current && current.nodeType === Node.ELEMENT_NODE && depth < 5) {
    const tag = current.tagName.toLowerCase();
    if (current.id) {
      parts.unshift(`${tag}#${escapeSelector(current.id)}`);
      break;
    }
    const classes = [...current.classList].slice(0, 2).map(escapeSelector);
    let part = tag + classes.map((name) => `.${name}`).join("");
    const parent: Element | null = current.parentElement;
    if (parent) {
      const siblings = [...parent.children].filter(
        (child) => child.tagName === current!.tagName,
      );
      if (siblings.length > 1) part += `:nth-of-type(${siblings.indexOf(current) + 1})`;
    }
    parts.unshift(part);
    current = parent;
    depth += 1;
  }
  return parts.join(" > ");
}

export function elementContext(element: Element, source?: string): SelectionContext {
  const styles = getComputedStyle(element);
  const relevant = [
    "display", "position", "width", "height", "margin", "padding",
    "color", "background-color", "font-size", "font-weight",
  ];
  const computed: Record<string, string> = {};
  for (const property of relevant) computed[property] = styles.getPropertyValue(property);
  const text = bounded(element.textContent ?? "", 800);
  const sourceLine = source ? lineForText(source, text) : null;
  return {
    type: "element",
    text,
    selector: selectorFor(element),
    tag: element.tagName.toLowerCase(),
    id: element.id || undefined,
    classes: [...element.classList].slice(0, 8),
    styles: computed,
    sourceLine,
    surrounding: bounded(element.parentElement?.outerHTML ?? "", 1200),
    locatorConfidence: sourceLine ? "inferred" : undefined,
    rect: parseRect(element.getBoundingClientRect()),
  };
}

export function textContext(
  selection: globalThis.Selection,
  source?: string,
  root?: Element,
): SelectionContext | undefined {
  if (!selection.rangeCount) return;
  const range = selection.getRangeAt(0);
  if (root && !root.contains(range.commonAncestorContainer)) return;
  // A range can cross a reader widget even with user-select off. Never quote its text or its controls.
  const evidence = ".evidence[data-sidelit-overlay]";
  if ([range.startContainer, range.endContainer].some(n => (n instanceof Element ? n : n.parentElement)?.closest(evidence))) return;
  const crossing = root?.querySelector(evidence) ? range.cloneContents() : undefined;
  const widgets = crossing?.querySelectorAll(evidence);
  widgets?.forEach(node => node.remove());
  const raw = widgets?.length ? crossing!.textContent ?? "" : selection.toString();
  const text = excerpt(raw, 0, 1200);
  if (!text.trim()) return undefined;
  const element = selection.anchorNode?.parentElement;
  const before = range.cloneRange(); before.selectNodeContents(root ?? element ?? range.commonAncestorContainer); before.setEnd(range.startContainer, range.startOffset);
  // Drawn math and other overlays are not document text; reattachment skips them too.
  const plain = (node: Node) => {
    (node as Element).querySelectorAll?.('[data-sidelit-overlay]').forEach(overlay => overlay.remove());
    return node.textContent ?? '';
  };
  const offset = plain(before.cloneContents()).length, base = root ?? element, all = base ? plain(base.cloneNode(true)) : '';
  const anchor = widgets?.length ? raw : range.toString();
  const anchorText = excerpt(anchor, 0, 1200);
  const sourceLine = source ? lineForText(source, text) : null;
  return {
    type: "text",
    text,
    sourceLine,
    surrounding: element ? bounded(element.querySelector(evidence) ? plain(element.cloneNode(true)) : element.textContent ?? "", 1600) : undefined,
    locatorConfidence: sourceLine ? "inferred" : undefined,
    truncated: raw.length > 1200 || anchor.length > 1200,
    prefix: excerpt(all, Math.max(0, offset - 48), offset),
    suffix: excerpt(all, offset + anchorText.length, offset + anchorText.length + 48),
    anchorText,
    rect: parseRect(range.getBoundingClientRect()),
  };
}

export function sourceSelection(source: string, from: number, to: number, rect?: SelectionRect): SelectionContext | undefined {
  const raw = source.slice(from, to), text = excerpt(raw, 0, 1200);
  if (!text.trim()) return undefined;
  const sourceLine = source.slice(0, from).split("\n").length;
  let sourceEndLine = sourceLine;
  for (let i = from; i < to - 1; i++) if (source[i] === "\n") sourceEndLine++;
  return {
    type: "text",
    text,
    sourceLine, sourceEndLine,
    surrounding: bounded(excerpt(source, Math.max(0, from - 800), to + 800), 1600),
    locatorConfidence: "exact",
    truncated: raw.length > 1200,
    prefix: excerpt(source, Math.max(0, from - 48), from),
    suffix: excerpt(source, to, to + 48),
    anchorText: text,
    rect,
  };
}

export function selectionSummary(selection: SelectionContext) {
  if (selection.type === "element") return selection.selector ?? selection.tag ?? "element";
  if (selection.type === "document") return "current document";
  return `“${bounded(selection.text, 80)}”`;
}

export function feedbackSelection(value: SelectionContext): SelectionContext {
  const result = parseSelection(value) ?? { type: 'document', text: '' };
  delete result.anchorText;
  if (Number.isSafeInteger(value.sourceLine) && value.sourceLine! > 0) {
    result.sourceLine = value.sourceLine;
    result.locatorConfidence = 'inferred';
  }
  const bytes = () => new TextEncoder().encode(JSON.stringify(result)).length;
  if (bytes() > 7600) delete result.surrounding;
  if (bytes() > 7600) { result.text = excerpt(result.text, 0, 600); result.truncated = true; }
  if (bytes() > 7600) delete result.styles;
  return result;
}
// Preview messages are untrusted, including messages from a trusted project's scripts.
export function parseSelection(value: unknown): SelectionContext | undefined {
  if (!value || typeof value !== 'object') return;
  const v = value as Record<string, unknown>;
  if (!['text', 'element', 'document'].includes(String(v.type)) || typeof v.text !== 'string') return;
  const result: SelectionContext = { type: v.type as SelectionType, text: excerpt(v.text, 0, 1200), truncated: v.truncated === true || v.text.length > 1200 };
  if (typeof v.anchorText === 'string') result.anchorText = excerpt(v.anchorText, 0, 1200);
  for (const key of ['prefix', 'suffix'] as const) if (typeof v[key] === 'string') result[key] = excerpt(v[key], 0, 48);
  for (const [key, limit] of [['selector', 500], ['tag', 40], ['id', 120], ['surrounding', 1600]] as const) {
    if (typeof v[key] === 'string') result[key] = bounded(v[key] as string, limit);
  }
  if (Array.isArray(v.classes)) result.classes = v.classes.filter((s): s is string => typeof s === 'string').slice(0, 8).map(s => bounded(s, 80));
  if (v.styles && typeof v.styles === 'object') {
    result.styles = {};
    for (const name of ['display', 'position', 'width', 'height', 'margin', 'padding', 'color', 'background-color', 'font-size', 'font-weight']) {
      const style = (v.styles as Record<string, unknown>)[name];
      if (typeof style === 'string') result.styles[name] = bounded(style, 100);
    }
  }
  return result;
}
