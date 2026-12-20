import DOMPurify from "dompurify";
import katex from "katex";
import "katex/dist/katex.min.css";
import { zoomButton } from "./render-zoom";

// Only generated KaTeX and Pele output enters this path. Keep it narrower than a general SVG profile.
const tags = [
  "span", "svg", "g", "path", "rect", "circle", "ellipse", "line", "polyline", "polygon", "text", "tspan",
  "title", "desc", "defs", "marker", "clippath", "lineargradient", "radialgradient", "stop",
];
const attributes = [
  "class", "style", "id", "d", "x", "y", "x1", "y1", "x2", "y2", "cx", "cy", "r", "rx", "ry", "width", "height",
  "points", "transform", "fill", "fill-opacity", "fill-rule", "stroke", "stroke-width", "stroke-dasharray",
  "stroke-dashoffset", "stroke-linecap", "stroke-linejoin", "stroke-miterlimit", "stroke-opacity", "opacity",
  "font-size", "font-weight", "font-family", "font-style", "text-anchor", "alignment-baseline", "dominant-baseline",
  "baseline-shift", "dx", "dy", "viewbox", "preserveaspectratio", "role", "gradientunits", "gradienttransform",
  "offset", "stop-color", "stop-opacity", "refx", "refy", "markerwidth", "markerheight", "orient", "markerunits",
  "marker-start", "marker-mid", "marker-end", "clip-path", "clippathunits", "letter-spacing", "text-decoration",
  "visibility", "display", "vector-effect", "paint-order",
];
const safeCalls = new Set(["", "var", "calc", "rgb", "rgba", "hsl", "hsla", "scale", "rotate", "matrix", "translate"]);
function localValue(value: string, prefix: string) {
  if (/[\\'"@<>]|\/\*/.test(value)) return false;
  if (!value.includes("(")) return true;
  const plain = value.replace(/url\(#([\w.:-]{1,200})\)/g, (ref, id: string) => id.startsWith(prefix) ? "" : ref);
  for (const call of plain.matchAll(/(?<![\w-])([\w-]*)\(/g)) {
    if (!safeCalls.has(call[1].toLowerCase())) return false;
  }
  return true;
}

function drawing(markup: string, prefix: string) {
  if (markup.length > 1_000_000) return;
  // Keep the drawing under a disposable root even on DOMs that return only the root's children.
  const fragment = DOMPurify.sanitize(`<span>${markup}</span>`, {
    ALLOWED_TAGS: tags, ALLOWED_ATTR: attributes, ALLOW_DATA_ATTR: false, RETURN_DOM_FRAGMENT: true,
  });
  if (!(fragment instanceof DocumentFragment)) return;
  for (const el of fragment.querySelectorAll("*")) {
    if (!tags.includes(el.localName.toLowerCase())) return;
    for (const attr of [...el.attributes]) {
      const key = attr.name.toLowerCase();
      if (key.startsWith("aria-")) continue;
      if (!attributes.includes(key) || (key === "id" && !attr.value.startsWith(prefix)) || !localValue(attr.value, prefix))
        el.removeAttribute(attr.name);
    }
  }
  return fragment;
}

function drawMath(tex: string, display: boolean) {
  try {
    const html = katex.renderToString(tex, {
      displayMode: display, throwOnError: true, trust: false, strict: "ignore",
      maxExpand: 500, maxSize: 50, output: "html",
    });
    const glyphs = drawing(html, "scorro-math-")?.querySelector(display ? ".katex-display" : ".katex");
    if (!glyphs) return;
    const formula = document.createElement("span");
    formula.className = display ? "scorro-math scorro-display" : "scorro-math";
    formula.dataset.tex = tex;
    formula.setAttribute("role", "math");
    formula.setAttribute("aria-label", tex);
    formula.append(glyphs);
    return { formula, size: html.length };
  } catch {
    // Keep the source visible for unsupported math. Parser errors can contain private excerpts.
    return;
  }
}

/** Count duplicates during the document index pass. Keep a bounded, private template
 * only for repeated expressions. A live selection must never change a future copy. */
export function mathRenderer() {
  let remaining = 256 * 1024;
  const expressions = new Map<string, { repeated: boolean; draw: () => Node | undefined }>();
  return (tex: string, display: boolean) => {
    const key = (display ? "d" : "i") + tex;
    const known = expressions.get(key);
    if (known) {
      known.repeated = true;
      return known.draw;
    }
    let template: HTMLElement | null | undefined;
    const entry = {
      repeated: false,
      draw(): Node | undefined {
        if (template !== undefined) return template?.cloneNode(true);
        const result = drawMath(tex, display);
        if (!result) {
          template = null;
          return;
        }
        if (!entry.repeated || result.size > remaining) return result.formula;
        remaining -= result.size;
        template = result.formula;
        return template.cloneNode(true);
      },
    };
    expressions.set(key, entry);
    return entry.draw;
  };
}

// Match the app's bounded synchronous Pele layout policy (src/mermaid-options.ts).
function tooDeep(source: string) {
  const open: string[] = [];
  const statements = source.replace(/%%[^\n]*/g, "").replace(/"[^"\n]*"/g, '""');
  for (const part of statements.split(/[\n;]/)) {
    const line = part.trim();
    if (/^(subgraph|block)(\s|:|$)/.test(line)) open.push("end");
    else if (line.endsWith("{")) open.push("}");
    else if (line === "end" || line === "}") {
      const at = open.lastIndexOf(line);
      if (at >= 0) open.length = at;
    }
    if (open.length > 8) return true;
  }
  return false;
}

let nextDiagram = 0;

// Imports settle together. Limit synchronous layout and sanitization to one
// diagram per frame and drop the queue when its revision is no longer visible.
export function diagramRenderer(signal?: AbortSignal) {
  const jobs = new Set<() => void>();
  let frame = 0;
  function drawNext() {
    frame = 0;
    const job = jobs.values().next().value;
    if (!job || signal?.aborted) return;
    jobs.delete(job);
    job();
    if (jobs.size) frame = requestAnimationFrame(drawNext);
  }
  signal?.addEventListener("abort", () => {
    jobs.clear();
    cancelAnimationFrame(frame);
  }, { once: true });
  return (source: string, pre: HTMLElement) => drawDiagram(source, pre, job => {
    if (signal?.aborted) return;
    jobs.add(job);
    if (!frame) frame = requestAnimationFrame(drawNext);
  }, signal);
}

function drawDiagram(source: string, pre: HTMLElement, schedule: (job: () => void) => void, signal?: AbortSignal) {
  const figure = document.createElement("figure");
  figure.className = "scorro-diagram";
  const caption = document.createElement("figcaption");
  figure.append(caption, pre);
  if (source.length > 20_000 || tooDeep(source)) {
    caption.textContent = "Diagram too large. Showing source.";
    return figure;
  }
  caption.textContent = "Drawing diagram…";
  const failed = () => {
    if (!signal?.aborted) caption.textContent = "Diagram unavailable. Showing source.";
  };
  void import("pele").then(({ render }) => schedule(() => {
    try {
      const idPrefix = "scorro-diagram-" + ++nextDiagram + "-";
      const output = render(source, {
        links: false, images: false, limit: 20_000, outputLimit: 1_000_000, maxEdges: 500, idPrefix,
      });
      const svg = drawing(output.svg, idPrefix)?.querySelector("svg");
      if (!svg) throw new Error("Diagram unavailable");
      const details = document.createElement("details"), summary = document.createElement("summary");
      summary.textContent = "Diagram source";
      details.append(summary, pre);
      figure.replaceChildren(svg, details);
      if (typeof HTMLDialogElement !== "undefined" && typeof HTMLDialogElement.prototype.showModal === "function") {
        svg.after(zoomButton(svg, idPrefix, signal));
      }
    } catch { failed(); }
  }), failed);
  return figure;
}
