import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import type { ScorroDocument, plainText } from "@sidelit/scorro";
import { blocksOf } from "./surface";
import { Icon } from "./Icon";
import "./reference.css";

export interface Reference {
  href: string;
  label: string;
  block?: number;
  origin: HTMLElement;
}

export interface Citation {
  origin: HTMLElement;
  target: number;
  position: number;
}

export function CitationReturn({ page, citation, back }: { page: HTMLElement; citation: Citation; back: () => void }) {
  const marker = blocksOf(page)[citation.target]?.querySelector(":scope.scorro-footnote > sup.scorro-reference");
  // Keep the rendered number and every passage offset intact. The button's
  // accessible name doubles as its visible label via CSS.
  return marker ? createPortal(<button className="sc-cite-back" aria-label="Back to citation" onClick={back} />, marker) : null;
}

function Equation({ glyphs, tex }: { glyphs: Element; tex: string }) {
  const host = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => { host.current!.replaceChildren(glyphs.cloneNode(true)); }, [glyphs]);
  return <span ref={host} role="math" aria-label={tex} />;
}

// Read the author's words from the tree. Reuse only matching, already
// sanitized KaTeX layouts. No interactive descendants or resource requests.
function excerpt(doc: ScorroDocument, page: HTMLElement, block: number) {
  let remaining = 600, nodes = 100, clipped = false;
  function text(value: string) {
    const edge = Math.min(remaining, value.length);
    const piece = value.slice(0, edge < value.length && /[\uD800-\uDBFF]/.test(value[edge - 1]) ? edge - 1 : edge);
    remaining -= piece.length;
    if (piece.length < value.length) clipped = true;
    return piece;
  }
  function draw(node: Parameters<typeof plainText>[0], el?: Node): ReactNode {
    if (--nodes < 0 || !remaining) { clipped = true; return; }
    const key = nodes;
    switch (node.type) {
      case "inlineMath":
      case "math": {
        const glyphs = el instanceof HTMLElement && el.matches(".scorro-math") && el.dataset.tex === node.value && el.firstElementChild;
        const tex = text(node.value);
        return glyphs && !clipped ? <Equation key={key} glyphs={glyphs} tex={tex} /> : <code key={key}>{tex}</code>;
      }
      case "image":
      case "imageReference": return text(node.alt ?? "");
      case "inlineCode":
      case "code": return <code key={key}>{text(node.value)}</code>;
      case "text":
      case "html": return text(node.value);
      case "break": return <br key={key} />;
      case "footnoteReference": return <sup key={key}>{el?.textContent}</sup>;
      case "table": return <p key={key}>[…]</p>;
    }
    if (!("children" in node)) return;
    const children: ReactNode[] = [];
    const skip = node.type === "footnoteDefinition" ? 1 : 0;
    for (const [i, child] of node.children.entries()) {
      children.push(draw(child, el?.childNodes[i + skip]));
      if (clipped) break;
    }
    switch (node.type) {
      case "strong": return <strong key={key}>{children}</strong>;
      case "emphasis": return <em key={key}>{children}</em>;
      case "delete": return <del key={key}>{children}</del>;
      case "heading": return <div key={key} className="sc-cite-title">{children}</div>;
      case "paragraph": return <p key={key}>{children}</p>;
      default: return children;
    }
  }
  const blocks = blocksOf(page);
  const target = doc.root.children[block];
  const body = [draw(target, blocks[block])];
  if (target.type === "heading") {
    for (let i = block + 1; i <= block + 5 && !clipped; i++) {
      const node = doc.root.children[i];
      if (!node || node.type === "heading" || node.type === "footnoteDefinition") break;
      if (node.type === "paragraph" || node.type === "blockquote" || node.type === "math") {
        body.push(draw(node, blocks[i]));
        // A paragraph introducing a displayed equation is often half a sentence.
        const next = doc.root.children[i + 1];
        if (!clipped && node.type === "paragraph" && next?.type === "math") body.push(draw(next, blocks[i + 1]));
        break;
      }
    }
  }
  return <>{body}{clipped && "…"}</>;
}

export function ReferencePanel({ link, doc, page, ready, close, go, open }: {
  link: Reference; doc?: ScorroDocument; page: HTMLElement; ready: boolean; close: () => void;
  go: (target: number) => void; open?: (href: string) => void;
}) {
  const { origin, label, href, block } = link;
  const [copied, setCopied] = useState<"done" | "manual">();
  const panel = useRef<HTMLElement>(null);
  const address = useRef<HTMLElement>(null);
  const dismiss = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    const card = panel.current!;
    // Prefer the empty margin. Otherwise keep the source line visible
    // by placing the preview on the side with more room.
    const pane = page.parentElement!;
    const position = () => {
      const line = origin.getBoundingClientRect();
      const view = pane.getBoundingClientRect();
      const margin = view.right - page.getBoundingClientRect().right - 32;
      const beside = margin >= 260;
      const above = line.top - view.top, below = view.bottom - line.bottom;
      card.toggleAttribute("data-above", above > below);
      card.style.width = beside ? Math.min(margin, 456) + "px" : "";
      const space = beside ? view.height : Math.max(164, Math.max(above, below) - 25);
      card.style.maxHeight = Math.min(540, space, view.height - 24) + "px";
    };
    const resize = new ResizeObserver(position);
    resize.observe(pane);
    position();
    origin.classList.add("sc-citing");
    dismiss.current?.focus({ preventScroll: true });
    setCopied(undefined);
    return () => { resize.disconnect(); origin.classList.remove("sc-citing"); };
  }, [link, origin, page]);
  const local = href.startsWith("#");
  const title = origin.title;
  const heading = origin.closest("sup.scorro-reference") ? "Footnote " + label :
    local ? "In this document" : /^https?:/i.test(href) ? "External link" : /^mailto:/i.test(href) ? "Email" : "Document link";
  async function copy() {
    const source = address.current;
    try {
      await navigator.clipboard.writeText(href);
      if (source === address.current) setCopied("done");
    } catch {
      if (!source || source !== address.current) return;
      window.getSelection()?.selectAllChildren(source);
      setCopied("manual");
    }
  }
  return <section ref={panel} className="sc-panel sc-cite" aria-label="Reference">
    <header>{heading}<button ref={dismiss} aria-label="Close reference" onClick={close}><Icon name="close" /></button></header>
    <div key={href} className="sc-cite-body">
      {local ? block === undefined || !doc ? <p>{ready ? "Section unavailable" : "Still indexing this document"}</p> :
        excerpt(doc, page, block) :
        <>
          <div className="sc-cite-title">{title || (label !== href ? label : "")}</div>
          {title && label !== title && label !== href && <p>{label}</p>}
          <bdi dir="ltr" ref={address}>{href}</bdi>
        </>}
    </div>
    {local ? block !== undefined && <footer><button className="sc-follow" disabled={!ready}
      onClick={() => go(block)}>Go to passage</button></footer> : <footer>
      <button onClick={copy} aria-live="polite">{copied === "done" ? "Copied" : copied === "manual" ? "Copy selected text" : "Copy link"}</button>
      {open && <button className="sc-follow" aria-label="Open link" onClick={() => { close(); open(href); }}>Open link ↗</button>}
    </footer>}
  </section>;
}
