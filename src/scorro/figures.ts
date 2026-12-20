import { useLayoutEffect } from "react";
import type { ScorroDocument } from "@sidelit/scorro";
import { expandMedia, imageSource } from "@sidelit/scorro/render";
import type { LocalImage } from "../api";
import "./figures.css";

// Readers can compare a few figures at a time. Never retain hidden images.
const MAX_SHOWN = 4;
const imageData = /^data:image\/(?:png|jpeg|gif|webp|svg\+xml);base64,/;

function control(label: string, className: string) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = className;
  button.setAttribute("aria-label", label);
  return button;
}

export interface BundledFigure { reference: string; image: LocalImage }

export function useFigures(doc: ScorroDocument | undefined, article: HTMLElement | null, load?: (reference: string) => Promise<LocalImage>, bundled?: BundledFigure) {
  useLayoutEffect(() => {
    if (!doc || doc.partial || !article || (!load && !bundled)) return;
    const session = new AbortController();
    const cleanup: (() => void)[] = [];
    const waiting = new Set<HTMLButtonElement>();
    let busy = false, shown = 0;

    function resetWaiting() {
      if (busy) return;
      for (const button of waiting) button.setAttribute("aria-label", "Show figure");
      waiting.clear();
    }

    for (const slot of article.querySelectorAll<HTMLElement>("p[data-block] > .scorro-image")) {
      const source = imageSource(doc, slot);
      if (!source) continue;
      const { reference, title } = source;
      const asset = bundled?.reference === reference ? bundled.image : undefined;
      if (!asset && !load) continue;
      const originalTitle = slot.title, originalLabel = slot.ariaLabel;
      const alt = slot.textContent!;
      const toggle = control("Show figure", "sc-figure-toggle");
      toggle.setAttribute("aria-expanded", "false");
      toggle.setAttribute("aria-description", alt);
      slot.setAttribute("role", "group");
      slot.ariaLabel = alt;
      slot.classList.toggle("sc-figure-block", slot.parentNode!.childNodes.length === 1);
      slot.title = title ?? "";
      // CSS draws the labels so controls add no text to the passage or its selection.
      slot.append(toggle);

      let launch: HTMLButtonElement | undefined;
      let image: HTMLImageElement | undefined;
      function clear() {
        if (launch) {
          launch.onclick = null;
          launch.remove();
          launch = undefined;
          slot.classList.remove("sc-figure-open");
          shown--;
          resetWaiting();
        }
        image?.removeAttribute("src");
        image = undefined;
        toggle.setAttribute("aria-expanded", "false");
        toggle.setAttribute("aria-label", "Show figure");
      }
      const current = () => !session.signal.aborted && toggle.isConnected &&
        toggle.parentNode === slot && article.contains(slot);
      const show = async () => {
        if (!current()) return;
        if (launch) return clear();
        if (toggle.hasAttribute("aria-busy")) return;
        if (busy || shown >= MAX_SHOWN) {
          toggle.setAttribute("aria-label", busy ? "Loading another figure…" : "Hide another figure first");
          waiting.add(toggle);
          return;
        }
        busy = true;
        toggle.setAttribute("aria-busy", "true");
        toggle.setAttribute("aria-label", "Loading…");
        try {
          const { url, size } = asset ?? await load!(reference);
          if (!current()) return;
          if (typeof url !== "string" || !imageData.test(url)) throw new Error();
          image = new Image();
          image.alt = alt;
          image.draggable = false;
          if (size) [image.width, image.height] = size;
          image.src = url;
          await image.decode();
          if (!current()) return clear();
          launch = control("Expand figure", "sc-figure-expand");
          launch.setAttribute("aria-haspopup", "dialog");
          if (title && title !== alt) launch.setAttribute("aria-description", title);
          launch.append(image);
          launch.onclick = () => {
            if (!current() || !launch) return;
            const copy = new Image();
            copy.alt = alt;
            copy.src = url;
            expandMedia(launch, copy, "figure", session.signal, title || alt);
          };
          shown++;
          slot.append(launch);
          slot.classList.add("sc-figure-open");
          toggle.setAttribute("aria-expanded", "true");
          toggle.setAttribute("aria-label", "Hide figure");
        } catch {
          clear();
          if (current()) toggle.setAttribute("aria-label", "Figure unavailable · Retry");
        } finally {
          busy = false;
          toggle.removeAttribute("aria-busy");
          resetWaiting();
        }
      };
      toggle.onclick = event => { if (event.isTrusted) void show(); };
      // Only caller-provided bytes can appear without a user gesture.
      if (asset) void show();
      cleanup.push(() => {
        clear();
        toggle.onclick = null;
        toggle.remove();
        slot.classList.remove("sc-figure-block");
        slot.setAttribute("role", "img");
        slot.ariaLabel = originalLabel;
        slot.title = originalTitle;
      });
    }
    return () => {
      session.abort();
      for (const dispose of cleanup) dispose();
    };
  }, [doc, article, load, bundled]);
}
