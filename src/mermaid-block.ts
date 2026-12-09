import { TOO_LARGE, mermaidOptions, pastLimit, tooLarge } from './mermaid-options';

let diagrams = 0;
const status = (text: string) => `<p role="status">${text}</p>`;

// Runs in the main window: links and images are off, Crepe sanitizes the SVG, and the app's CSP blocks scripts.
// The code block above the drawing keeps the source, so a diagram past the limit shows a sentence instead.
export function renderMermaidBlock(language: string, content: string, apply: (value: string | null) => void) {
  if (language.toLowerCase() !== 'mermaid') return null;
  // Separate IDs stop markers in one diagram resolving to another on the same page.
  const idPrefix = `sidelit-mermaid-${++diagrams}`;
  void import('pele').then(({ render }) => {
    if (tooLarge(content)) { apply(status(TOO_LARGE)); return; }
    try { apply(render(content, { ...mermaidOptions, idPrefix }).svg); }
    catch (error) { apply(status(pastLimit(error) ? TOO_LARGE : 'Diagram unavailable. Check its source.')); }
  }).catch(() => apply(status('Diagram unavailable. Check its source.')));
}

// The button Read shows on a drawing; Rich opens a copy of the drawing beside it, larger (src/DiagramView.tsx).
// Fixed words around a drawing only: a sentence shown in a diagram's place has nothing to expand. The box is tall
// enough that the button, at its foot, stays clear of the block's own tools at its head.
export const EXPAND_CLASS = 'sidelit-diagram-expand';
const expand = `<button type="button" class="${EXPAND_CLASS}" title="Open this diagram larger">Expand</button>`;
export function renderDiagramPreview(language: string, content: string, apply: (value: string | null) => void) {
  return renderMermaidBlock(language, content, value =>
    apply(value?.startsWith('<svg') ? `<div class="sidelit-diagram-drawn">${value}${expand}</div>` : value));
}
