import { Decoration, type EditorView } from "@milkdown/kit/prose/view";
import { locateSelection } from "./selection-dom";
import type { Drawing } from "./EvidenceBar";

function button(label: string, act: () => void) {
  const node = document.createElement("button");
  node.type = "button";
  node.textContent = label;
  node.onclick = act;
  return node;
}

function widget(item: Drawing, detached: boolean) {
  const box = document.createElement("div");
  box.className = "evidence";
  box.dataset.sidelitOverlay = "";
  const header = document.createElement("div");
  header.className = "evidence-header";
  const lines = item.excerpt.text.split("\n"), last = item.line + lines.length - 1;
  const name = item.excerpt.path.split("/").pop();
  const place = last === item.line ? `line ${item.line}` : `lines ${item.line}–${last}`;
  const toggle = button(`${name} · ${place}`, item.fold);
  toggle.setAttribute("aria-expanded", String(!item.folded));
  const status = document.createElement("span");
  status.className = "evidence-state";
  status.textContent = item.state;
  status.setAttribute("role", "status");
  header.append(toggle, status);
  if (item.state === "Changed") {
    status.classList.add("changed");
    if (!detached && item.again) header.append(button("Find it again", item.again));
  }
  header.append(button("Remove", item.remove));
  box.append(header);
  if (detached) {
    const note = document.createElement("div");
    note.className = "evidence-missing";
    note.textContent = "The claim’s passage changed.";
    box.append(note);
  }
  if (!item.folded) {
    const code = document.createElement("div");
    code.className = "evidence-lines";
    code.textContent = lines.slice(0, 12).join("\n");
    box.append(code);
    if (lines.length > 12) {
      const more = document.createElement("div");
      more.textContent = lines.length === 13 ? "1 more line" : `${lines.length - 12} more lines`;
      box.append(more);
    }
  }
  if (item.reveal()) requestAnimationFrame(() => { if (box.isConnected) box.scrollIntoView({ block: "center" }); });
  return box;
}

// Run after the page is drawn, so the quote is checked against the same DOM it came from. A missing or
// ambiguous passage goes at the end, explicitly detached, never at a line inferred from the old version.
export function drawEvidence(view: EditorView, drawings: Drawing[]) {
  return drawings.map(item => {
    const target = locateSelection(view.dom, item.quote);
    const end = target instanceof Range ? view.state.doc.resolve(view.posAtDOM(target.endContainer, target.endOffset)) : undefined;
    const at = end?.depth ? end.after(end.depth) : view.state.doc.content.size;
    const detached = !end?.depth;
    // Keyed by what it draws, so an unrelated update keeps the same DOM (and a press in flight on it). Its
    // callbacks find the pair by id, so a kept widget's are still right.
    const key = `evidence:${item.id}:${item.state}:${item.line}:${item.folded}:${detached}:${!!item.again}:${item.excerpt.path}:${item.excerpt.text}`;
    return Decoration.widget(at, () => widget(item, detached), {
      key, side: -1, ignoreSelection: true, stopEvent: () => true,
    });
  });
}
