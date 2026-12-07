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
