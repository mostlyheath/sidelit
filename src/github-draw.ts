// GitHub alerts and footnotes drawn over the page while reading, as math is: decorations and widgets built from fixed
// strings, never part of the document. While editing nothing here is drawn, as with math: the marker shows as text and
// can be edited, and footnotes show their labels as Crepe draws them (Crepe cannot edit a label; Source can).
import type { Node as ProseNode } from "@milkdown/kit/prose/model";
import { Decoration } from "@milkdown/kit/prose/view";
import { $remark } from "@milkdown/kit/utils";
import { ALERT_WORDS, alertKind, bareBrackets, keepSyntax, noteKey, type AlertKind } from "./github-syntax";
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

// A label of up to three characters fits the number column; a longer one goes on its own line above the note's text.
const unnumbered = (node: ProseNode) => "sidelit-note unreferenced " + (String(node.attrs.label).length <= 3 ? "label-fits" : "label-above");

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
  // `[^x]` as text is a reference too when a note has that label: it was typed in Edit, and the draft writes it bare.
  const notes = new Map<string, { pos: number; node: ProseNode; number?: number }>();
  const references: { from: number; to: number; key: string; text: boolean }[] = [];
  doc.descendants((node, pos, parent) => {
    const name = node.type.name;
    if (name === "code_block") return false;
    if (name === "footnote_definition") {
      const key = noteKey(String(node.attrs.label));
      if (!notes.has(key)) notes.set(key, { pos, node });
      else items.push(Decoration.node(pos, pos + node.nodeSize, { class: unnumbered(node), title: "An earlier note has the same label." }));
    } else if (name === "footnote_reference") {
      references.push({ from: pos, to: pos + 1, key: noteKey(String(node.attrs.label)), text: false });
    } else if (node.isText && parent?.type.name !== "code_block" && !node.marks.some((mark) => mark.type.name === "inlineCode")) {
      for (const text of bareBrackets(node.text!)) if (text.note) references.push({ from: pos + text.from, to: pos + text.to, key: noteKey(text.label), text: true });
    }
    return true;
  });
  let count = 0;
  for (const { from, to, key, text } of references) {
    const note = notes.get(key);
    if (!note) {
      // A reference that leads nowhere keeps what it shows, marked.
      items.push(text ? Decoration.inline(from, to, { class: "sidelit-note-missing", title: "No note has this label." })
        : Decoration.node(from, to, { class: "sidelit-note-missing", title: "No note has this label." }));
      continue;
    }
    note.number ??= ++count;
    const number = note.number;
    items.push(text ? Decoration.inline(from, to, { class: "sidelit-note-source" }) : Decoration.node(from, to, { class: "sidelit-note-source" }));
    if (text) hidden.push([from, to]);
    items.push(Decoration.widget(from, () => noteReference(number), { key: `note-ref:${number}`, side: -1, ignoreSelection: true }));
  }
  for (const note of notes.values()) {
    const { pos, node, number } = note;
    if (number === undefined) {
      items.push(Decoration.node(pos, pos + node.nodeSize, { class: unnumbered(node), title: "Nothing in the text refers to this note." }));
      continue;
    }
    items.push(Decoration.node(pos, pos + node.nodeSize, { class: "sidelit-note", "data-sidelit-note": String(number) }));
    items.push(Decoration.widget(pos + 1, () => noteNumber(number), { key: `note:${number}`, side: -1, ignoreSelection: true }));
  }
  const drawn = { items, hidden };
  drawnFor.set(doc, drawn);
  return drawn;
}
