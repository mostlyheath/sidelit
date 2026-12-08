// GitHub alerts and footnotes drawn over the page while reading, as math is: decorations and widgets built from fixed
// strings, never part of the document. While editing nothing here is drawn, so the marker and labels show as Crepe
// draws them and can be edited.
import type { Node as ProseNode } from "@milkdown/kit/prose/model";
import { Decoration } from "@milkdown/kit/prose/view";
import { $remark } from "@milkdown/kit/utils";
import { ALERT_WORDS, alertKind, bareBrackets, keepSyntax, type AlertKind } from "./github-syntax";
import { iconElement } from "./Icon";

/** Crepe's writer, told to keep alert markers and references with no note as they are written. */
export const keepGithubSyntax = $remark("sidelitKeepSyntax", () => keepSyntax as never);

function alertTitle(kind: AlertKind) {
  const dom = document.createElement("span");
  dom.className = "sidelit-alert-title";
  dom.dataset.sidelitOverlay = "";
  dom.contentEditable = "false";
  const word = document.createElement("span");
  word.textContent = ALERT_WORDS[kind];
  dom.append(iconElement(kind), word);
  return dom;
}
function noteReference(number: number) {
  const dom = document.createElement("sup");
  dom.className = "sidelit-note-ref";
  dom.dataset.sidelitOverlay = "";
  dom.dataset.sidelitNoteRef = String(number);
  dom.contentEditable = "false";
  dom.tabIndex = 0;
  dom.setAttribute("role", "link");
  dom.setAttribute("aria-label", `Note ${number}`);
  dom.textContent = String(number);
  return dom;
}
function noteNumber(number: number) {
  const dom = document.createElement("span");
  dom.className = "sidelit-note-number";
  dom.dataset.sidelitOverlay = "";
  dom.contentEditable = "false";
  const label = document.createElement("span");
  label.textContent = String(number);
  const back = document.createElement("span");
  back.className = "sidelit-note-back";
  back.dataset.sidelitNoteBack = String(number);
  back.tabIndex = 0;
  back.title = "Back to the text";
  back.setAttribute("role", "link");
  back.setAttribute("aria-label", `Back to the text of note ${number}`);
  back.append(iconElement("back"));
  dom.append(label, back);
  return dom;
}

/** Whether a top-level block is a GitHub alert: a quote whose first line is only a marker, with something after it. */
export function alertOf(node: ProseNode) {
  if (node.type.name !== "blockquote") return undefined;
  const paragraph = node.firstChild;
  if (paragraph?.type.name !== "paragraph") return undefined;
  const first = paragraph.firstChild;
  if (!first?.isText || first.marks.length) return undefined;
  const kind = alertKind(first.text!);
  if (!kind) return undefined;
  const second = paragraph.childCount > 1 ? paragraph.child(1) : null;
  if (second && second.type.name !== "hardbreak") return undefined;
  if (paragraph.childCount < 3 && node.childCount < 2) return undefined;
  return { kind, marker: first.nodeSize, hardbreak: !!second };
}

export interface Drawn { items: Decoration[]; hidden: [number, number][] }
const drawnFor = new WeakMap<ProseNode, Drawn>();

/** Decorations for alerts and footnotes in `doc`, while reading, and the text they hide from Find. */
export function drawGithub(doc: ProseNode): Drawn {
  const known = drawnFor.get(doc);
  if (known) return known;
  const items: Decoration[] = [], hidden: [number, number][] = [];
  doc.forEach((node, pos) => {
    const alert = alertOf(node);
    if (!alert) return;
    const from = pos + 2, to = from + alert.marker;
    items.push(Decoration.node(pos, pos + node.nodeSize, { class: "sidelit-alert", "data-sidelit-alert": alert.kind }));
    items.push(Decoration.inline(from, to, { class: "alert-source" }));
    if (alert.hardbreak) items.push(Decoration.node(to, to + 1, { class: "alert-source" }));
    items.push(Decoration.widget(from, () => alertTitle(alert.kind), { key: `alert:${alert.kind}`, side: -1, ignoreSelection: true }));
    hidden.push([from, to]);
  });

  // Notes are numbered in the order they are first referred to, as GitHub numbers them; the first note with a label wins.
  const notes = new Map<string, { pos: number; node: ProseNode; number?: number; first?: number }>();
  const references: { pos: number; label: string }[] = [], unmatched: [number, number][] = [];
  doc.descendants((node, pos, parent) => {
    const name = node.type.name;
    if (name === "code_block") return false;
    if (name === "footnote_definition") {
      const label = String(node.attrs.label).toLowerCase();
      if (!notes.has(label)) notes.set(label, { pos, node });
      else items.push(Decoration.node(pos, pos + node.nodeSize, { class: "sidelit-note unreferenced", title: "An earlier note has the same label." }));
    } else if (name === "footnote_reference") {
      references.push({ pos, label: String(node.attrs.label).toLowerCase() });
    } else if (node.isText && parent?.type.name !== "code_block" && !node.marks.some((mark) => mark.type.name === "inlineCode")) {
      // `[^x]` with no note is text; it stays text, marked as a reference that leads nowhere.
      for (const text of bareBrackets(node.text!)) if (text.note) unmatched.push([pos + text.from, pos + text.to]);
    }
    return true;
  });
  let count = 0;
  for (const { pos, label } of references) {
    const note = notes.get(label);
    if (!note) {
      items.push(Decoration.node(pos, pos + 1, { class: "sidelit-note-missing", title: "No note has this label." }));
      continue;
    }
    if (note.number === undefined) { note.number = ++count; note.first = pos; }
    const number = note.number;
    items.push(Decoration.node(pos, pos + 1, { class: "sidelit-note-source" }));
    items.push(Decoration.widget(pos, () => noteReference(number), { key: `note-ref:${number}`, side: -1, ignoreSelection: true }));
  }
  for (const note of notes.values()) {
    const { pos, node, number } = note;
    if (number === undefined) {
      items.push(Decoration.node(pos, pos + node.nodeSize, { class: "sidelit-note unreferenced", title: "Nothing in the text refers to this note." }));
      continue;
    }
    items.push(Decoration.node(pos, pos + node.nodeSize, { class: "sidelit-note", "data-sidelit-note": String(number) }));
    items.push(Decoration.widget(pos + 1, () => noteNumber(number), { key: `note:${number}`, side: -1, ignoreSelection: true }));
  }
  for (const [from, to] of unmatched) {
    const label = doc.textBetween(from + 2, to - 1).toLowerCase();
    if (!notes.has(label)) items.push(Decoration.inline(from, to, { class: "sidelit-note-missing", title: "No note has this label." }));
  }
  const drawn = { items, hidden };
  drawnFor.set(doc, drawn);
  return drawn;
}
