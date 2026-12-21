// What the view checks measure in the page. `installProbe` runs in the page (Playwright serializes it), so it
// must not use anything from this module's scope; it puts its measures on `window.__probe`. The probe only
// measures. Judging a measure against the scale, the type sizes, or a contrast band happens in Node, in
// checks.ts, with the same numbers the stylesheet tests use.

export interface TextSample { element: string; size: number; previewSize?: number }
export interface GapSample { element: string; property: string; px: number }
/** `own` is the text's color as declared; `color` is as drawn, with its alpha and opacity laid over `ground`. `base` is the opaque fill under any translucent ones. */
export interface ContrastSample { element: string; text: string; own: string; color: string; ground: string; base: string; disabled: boolean }
export interface Box { key: number; parent: number | null; element: string; x: number; y: number; width: number; height: number }
export interface Action { key: number; element: string; roving: string | null; otherwise: boolean; tabindex: number }
export interface Focus { id: number | null; key: number | null; roving: string | null; element: string; editor: boolean }
export interface Running { element: string; name: string; iterations: number; remaining: number }
export interface EmptySample { blocks: string[]; primaries: string[] }

export interface Probe {
  /** The stylesheet's own value of a custom property on the root, in pixels. */
  px(name: string): number;
  /** The theme's role colors, as `#rrggbb`. */
  roles(names: string[]): Record<string, string>;
  textSizes(): TextSample[];
  gaps(): GapSample[];
  contrast(): ContrastSample[];
  /**
   * Elements whose hover may show something: those a `:hover` rule reveals from, and every control, but only two
   * rows of each kind in one list (tree rows, listbox options). Marks each with `data-vc-hover`, notes what is not
   * drawn now, and starts watching for added elements.
   */
  hoverTargets(): number;
  /** What has been drawn since `hoverTargets` or the last `rearm`: elements that were hidden, and elements added. */
  revealed(): number[];
  /** Notes again what is not drawn, and forgets what was added. */
  rearm(): void;
  describeSeen(key: number): string;
  describeHover(target: number): string;
  /** The keys of controls inside the given hover target, and of those inside the given element. */
  focusables(keys: number[], hover: number): number[];
  focusSeen(key: number): boolean;
  isShown(key: number): boolean;
  /** Ends transitions and finite animations at once, so a measure sees where they land. */
  settle(): void;
  /** Controls that should be reachable with the keyboard, marked with `data-vc-key`. */
  actions(): Action[];
  /** The focused element: `id` names it, `key` is set when it is (or is inside) one of `actions()`. */
  active(): Focus;
  /** Focuses the next control after the focused one, in document order: how the Tab walk steps over an editor that keeps Tab. */
  skipEditor(): boolean;
  empty(region: string, frame: string): EmptySample;
  boxes(): Box[];
  running(): Running[];
}

declare global {
  interface Window { __probe: Probe }
}

export interface ProbeOptions {
  /** Selectors for what is not chrome: the rendered page, the Source editor's content, preview frames. */
  notChrome: string;
  /** What the app makes one Tab stop (src/roving.ts): item selectors. */
  roving: string[];
  /** Controls the keyboard reaches another way than Tab. */
  otherwise: string[];
  /** The running mark's class. */
  runningMark: string;
  /** A text caret, whose blink is not motion (SID-85): animations on it are not counted. */
  caret: string;
}

export function installProbe(options: ProbeOptions) {
  const NOT_CHROME = options.notChrome;
  const STATE_CLASSES = new Set(["active", "selected", "expanded", "is-column", "reading", "open", "is-crlf"]);
  const ACTION = 'button, a[href], input:not([type="hidden"]), select, textarea, summary, [role="tab"], [role="button"], [role="menuitem"], [role="option"], [tabindex="0"], [role="separator"][tabindex]';

  const own = (e: Element) => {
    let s = e.tagName.toLowerCase();
    if (e instanceof HTMLInputElement) s += `[type=${e.type}]`;
    const classes = [...e.classList].filter((c) => !STATE_CLASSES.has(c) && !/^(mark-|vc-)/.test(c)).slice(0, 2);
    if (classes.length) s += "." + classes.join(".");
    return s;
  };
  const label = (e: Element) => {
    const text = (e.getAttribute("aria-label") || (e.childElementCount < 4 ? e.textContent : "") || "").replace(/\s+/g, " ").trim();
    return text.replace(/\d+/g, "#").slice(0, 32);
  };
  /** A short, stable name: the element and enough of its ancestors to reach one with a class, and its words. */
  const describe = (e: Element) => {
    const parts = [own(e)];
    let p = e.parentElement;
    while (p && p !== document.body && parts.length < 4 && !/\./.test(parts[parts.length - 1].replace(/\[.*?\]/g, ""))) {
      parts.push(own(p));
      p = p.parentElement;
    }
    if (p && p !== document.body && parts.length < 4 && parts.length === 1) {
      // One classed ancestor more, so a bare `button.quiet` says where it is.
      let q: Element | null = e.parentElement;
      while (q && q !== document.body && !q.classList.length) q = q.parentElement;
      if (q && q !== document.body) parts.push(own(q));
    }
    const words = label(e);
    return parts.reverse().join(" ") + (words ? ` "${words}"` : "");
  };
  const chrome = (e: Element) => !e.closest(NOT_CHROME);
  // Hidden from sight though in the layout: `.visually-hidden` is a 1px box that clips its text.
  const clipped = (e: Element) => {
    for (let p: Element | null = e, i = 0; p && i < 4; p = p.parentElement, i++) {
      const r = p.getBoundingClientRect();
      if (r.width <= 1 && r.height <= 1 && getComputedStyle(p).overflow !== "visible") return true;
    }
    return false;
  };
  const drawn = (e: Element) => {
    if (!e.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return false;
    const r = e.getBoundingClientRect();
    return r.width > 1 && r.height > 1 && !clipped(e);
  };
  // Inside a modal dialog, only the dialog is in front; the rest is behind its backdrop and inert.
  const front = () => document.querySelector("dialog:modal") ?? document.body;
  const textNodes = (root: Element) => {
    const out: Text[] = [];
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const range = document.createRange();
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const parent = n.parentElement;
      if (!parent || !n.textContent?.trim() || !chrome(parent)) continue;
      if (parent.closest("script, style, noscript, template, title")) continue;
      if (!parent.checkVisibility({ opacityProperty: true, visibilityProperty: true }) || clipped(parent)) continue;
      range.selectNodeContents(n);
      if (![...range.getClientRects()].some((r) => r.width > 1 && r.height > 1)) continue;
      out.push(n as Text);
    }
    return out;
  };

  // A computed color as sRGB 0–255 with alpha. Chromium computes `rgb()`/`rgba()`, and `color(srgb …)` for a
  // color-mix(); anything else is drawn on a canvas over black and over white, which gives both color and alpha.
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 1;
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  const paint = (css: string, under: string) => {
    ctx.fillStyle = under;
    ctx.fillRect(0, 0, 1, 1);
    ctx.fillStyle = css;
    ctx.fillRect(0, 0, 1, 1);
    return [...ctx.getImageData(0, 0, 1, 1).data].slice(0, 3);
  };
  const rgba = (css: string): [number, number, number, number] => {
    const rgb = /^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/.exec(css);
    if (rgb) return [Number(rgb[1]), Number(rgb[2]), Number(rgb[3]), rgb[4] === undefined ? 1 : rgb[4].endsWith("%") ? parseFloat(rgb[4]) / 100 : Number(rgb[4])];
    const srgb = /^color\(srgb\s+([\d.e-]+)\s+([\d.e-]+)\s+([\d.e-]+)(?:\s*\/\s*([\d.]+%?))?\s*\)$/.exec(css);
    if (srgb) return [Number(srgb[1]) * 255, Number(srgb[2]) * 255, Number(srgb[3]) * 255, srgb[4] === undefined ? 1 : srgb[4].endsWith("%") ? parseFloat(srgb[4]) / 100 : Number(srgb[4])];
    const black = paint(css, "#000"), white = paint(css, "#fff");
    const alpha = 1 - (white[0] - black[0]) / 255;
    if (alpha <= 0.001) return [0, 0, 0, 0];
    return [black[0] / alpha, black[1] / alpha, black[2] / alpha, alpha];
  };
  const hex = ([r, g, b]: number[]) => "#" + [r, g, b].map((v) => Math.round(v).toString(16).padStart(2, "0")).join("");
  const blend = (top: [number, number, number, number], ground: number[]) => [0, 1, 2].map((i) => top[i] * top[3] + ground[i] * (1 - top[3]));

  /** What a text is drawn on: the nearest opaque fill above it in the tree, with every translucent fill between laid over it. */
  const groundOf = (e: Element) => {
    const layers: [number, number, number, number][] = [];
    let base: number[] | undefined;
    for (let p: Element | null = e; p; p = p.parentElement) {
      const fill = rgba(getComputedStyle(p).backgroundColor);
      if (fill[3] >= 0.999) { base = fill.slice(0, 3); break; }
      if (fill[3] > 0) layers.push(fill);
    }
    // Nothing opaque above it: the canvas, which is white unless the root says otherwise.
    base ??= [255, 255, 255];
    let ground = base;
    for (const layer of layers.reverse()) ground = blend(layer, ground);
    return { base: hex(base), ground: hex(ground), groundRgb: ground };
  };
  const opacityOf = (e: Element) => {
    let o = 1;
    for (let p: Element | null = e; p; p = p.parentElement) o *= Number(getComputedStyle(p).opacity);
    return o;
  };

  let seenKey = 0;
  const seenEls = new Map<number, Element>();
  const keyOf = (e: Element, attr: string, map: Map<number, Element>) => {
    const old = e.getAttribute(attr);
    if (old) return Number(old);
    const key = ++seenKey;
    e.setAttribute(attr, String(key));
    map.set(key, e);
    return key;
  };

  // For the hover check: what was not drawn when last noted, and elements added since.
  let hidden: Element[] = [];
  const added = new Set<Node>();
  const watcher = new MutationObserver((records) => { for (const r of records) r.addedNodes.forEach((n) => added.add(n)); });

  const probe: Probe = {
    px(name) {
      return parseFloat(getComputedStyle(document.documentElement).getPropertyValue(name));
    },
    roles(names) {
      const style = getComputedStyle(document.documentElement);
      return Object.fromEntries(names.map((name) => [name, hex(rgba(style.getPropertyValue(`--${name}`).trim()))]));
    },
    textSizes() {
      return textNodes(document.body).map((n) => {
        const parent = n.parentElement!;
        const preview = parent.closest(".settings-sample");
        const slider = preview?.parentElement?.querySelector<HTMLInputElement>('input[type="range"][aria-label="Text size"]');
        return { element: describe(parent), size: parseFloat(getComputedStyle(parent).fontSize), previewSize: slider?.valueAsNumber };
      });
    },
    gaps() {
      const out: GapSample[] = [];
      const sides = ["top", "right", "bottom", "left"];
      for (const e of document.body.querySelectorAll("*")) {
        if (!chrome(e) || !drawn(e) || e.closest("svg")) continue;
        const map = e.computedStyleMap();
        const style = getComputedStyle(e);
        const props = [...sides.map((s) => `padding-${s}`), ...sides.map((s) => `margin-${s}`)];
        if (/flex|grid/.test(style.display)) props.push("row-gap", "column-gap");
        for (const property of props) {
          const value = map.get(property);
          let px: number | undefined;
          if (value instanceof CSSUnitValue) {
            if (value.unit === "px") px = value.value;
            else if (value.unit === "percent") continue;
            else px = parseFloat(style.getPropertyValue(property));
          } else if (value instanceof CSSKeywordValue) continue;
          else px = parseFloat(style.getPropertyValue(property));
          // A negative margin pulls an element over another rather than leaving a gap; tests/spacing.test.ts skips them too.
          if (px === undefined || Number.isNaN(px) || px < 0) continue;
          out.push({ element: describe(e), property, px: Math.round(px * 100) / 100 });
        }
      }
      return out;
    },
    contrast() {
      return textNodes(front()).map((n) => {
        const e = n.parentElement!;
        const { base, ground, groundRgb } = groundOf(e);
        const color = rgba(getComputedStyle(e).color);
        const alpha = color[3] * opacityOf(e);
        const drawnColor = hex(blend([color[0], color[1], color[2], alpha], groundRgb));
        return {
          element: describe(e), text: n.textContent!.trim().slice(0, 40), own: hex(color), color: drawnColor, ground, base,
          disabled: !!e.closest(':disabled, [aria-disabled="true"]'),
        };
      });
    },
    hoverTargets() {
      const selectors = new Set<string>();
      const walk = (rules: CSSRuleList) => {
        for (const rule of rules) {
          if (rule instanceof CSSStyleRule) {
            const reveals = ["opacity", "visibility", "display"].some((p) => rule.style.getPropertyValue(p));
            if (reveals && rule.selectorText.includes(":hover")) {
              for (const selector of splitList(rule.selectorText)) {
                const target = hoverSubject(selector);
                if (target) selectors.add(target);
              }
            }
          }
          if ("cssRules" in rule && (rule as CSSGroupingRule).cssRules) walk((rule as CSSGroupingRule).cssRules);
        }
      };
      for (const sheet of document.styleSheets) {
        try { walk(sheet.cssRules); } catch { /* A sheet from another origin cannot be read; the app has none. */ }
      }
      const targets = new Set<Element>();
      for (const selector of selectors) {
        try { document.querySelectorAll(selector).forEach((e) => targets.add(e)); } catch { /* Not a selector once :hover is gone. */ }
      }
      front().querySelectorAll(ACTION).forEach((e) => targets.add(e));
      let count = 0;
      const kinds = new Map<string, Map<Element, number>>();
      for (const e of targets) {
        if (!chrome(e) || e.closest("[inert]") || !front().contains(e)) continue;
        // A target that is not drawn yet may be one hover reveals; hovering where it will be finds it.
        const r = e.getBoundingClientRect();
        if (r.width < 2 || r.height < 2 || !e.checkVisibility({ visibilityProperty: false, opacityProperty: false })) continue;
        // Rows of one list are one kind: hovering two of them says what hovering any says.
        const list = e.closest('ul, ol, table, [role="listbox"], [role="list"], [role="tree"], [role="grid"]');
        if (list) {
          const kind = describe(e).replace(/ ".*"$/, "");
          const lists = kinds.get(kind) ?? new Map<Element, number>();
          kinds.set(kind, lists);
          if ((lists.get(list) ?? 0) >= 2) continue;
          lists.set(list, (lists.get(list) ?? 0) + 1);
        }
        e.setAttribute("data-vc-hover", String(++count));
      }
      added.clear();
      watcher.disconnect();
      watcher.observe(document.body, { childList: true, subtree: true });
      probe.rearm();
      return count;
    },
    revealed() {
      probe.settle();
      const out = new Set<Element>();
      for (const e of hidden) if (e.isConnected && drawn(e)) out.add(e);
      for (const node of added) {
        if (!(node instanceof Element) || !node.isConnected || !chrome(node)) continue;
        for (const e of [node, ...node.querySelectorAll("*")]) if (drawn(e) && !e.closest("svg")) out.add(e);
      }
      added.clear();
      const els = [...out];
      return els.filter((e) => !els.some((other) => other !== e && other.contains(e))).map((e) => keyOf(e, "data-vc-seen", seenEls));
    },
    rearm() {
      hidden = [...front().querySelectorAll("*")].filter((e) => chrome(e) && !e.closest("svg") && !drawn(e));
      added.clear();
    },
    describeSeen(key) {
      const e = seenEls.get(key);
      return e ? describe(e) : "(gone)";
    },
    describeHover(target) {
      const e = document.querySelector(`[data-vc-hover="${target}"]`);
      return e ? describe(e) : "(gone)";
    },
    focusables(keys, hover) {
      const target = document.querySelector(`[data-vc-hover="${hover}"]`);
      const out = new Set<Element>();
      const add = (root: Element | null | undefined) => {
        if (!root) return;
        if (root.matches(ACTION) || root.hasAttribute("tabindex")) out.add(root);
        root.querySelectorAll(`${ACTION}, [tabindex]`).forEach((e) => out.add(e));
      };
      add(target);
      for (const key of keys) add(seenEls.get(key));
      return [...out].filter((e) => !e.matches(":disabled") && !e.closest("[inert]")).map((e) => keyOf(e, "data-vc-seen", seenEls));
    },
    focusSeen(key) {
      const e = seenEls.get(key) as HTMLElement | undefined;
      if (!e?.isConnected) return false;
      e.focus();
      return document.activeElement === e;
    },
    isShown(key) {
      const e = seenEls.get(key);
      return !!e?.isConnected && drawn(e);
    },
    settle() {
      for (const animation of document.getAnimations()) {
        const timing = animation.effect?.getComputedTiming();
        if (timing && timing.iterations !== Infinity) animation.finish();
      }
    },
    actions() {
      const out: Action[] = [];
      for (const e of front().querySelectorAll(ACTION)) {
        if (!chrome(e) || !drawn(e) || e.matches(":disabled") || e.closest("[inert], fieldset:disabled")) continue;
        if (e.matches("summary") && !e.parentElement?.matches("details")) continue;
        // A control inside another counts once, as the outer one.
        if (e.parentElement?.closest(ACTION) && !e.matches("summary")) continue;
        const roving = options.roving.find((selector) => e.matches(selector)) ?? null;
        const otherwise = options.otherwise.some((selector) => e.matches(selector));
        out.push({ key: keyOf(e, "data-vc-key", seenEls), element: describe(e), roving, otherwise, tabindex: (e as HTMLElement).tabIndex });
      }
      return out;
    },
    active() {
      let e: Element | null = document.activeElement;
      while (e?.shadowRoot?.activeElement) e = e.shadowRoot.activeElement;
      if (!e || e === document.body) return { id: null, key: null, roving: null, element: "(none)", editor: false };
      // Inside the page, the Source editor, or a preview frame: content, which may keep Tab for itself.
      const editor = !chrome(e);
      const marked = e.closest("[data-vc-key]");
      const roving = options.roving.find((selector) => e!.matches(selector)) ?? null;
      return { id: keyOf(e, "data-vc-seen", seenEls), key: marked ? Number(marked.getAttribute("data-vc-key")) : null, roving, element: describe(e), editor };
    },
    skipEditor() {
      const from = document.activeElement;
      if (!from) return false;
      const all = [...front().querySelectorAll<HTMLElement>(`${ACTION}, [tabindex]`)].filter((e) => e.tabIndex >= 0 && chrome(e) && drawn(e) && !e.matches(":disabled") && !e.closest("[inert]"));
      const next = all.find((e) => from.compareDocumentPosition(e) & Node.DOCUMENT_POSITION_FOLLOWING && !from.contains(e));
      (next ?? all[0])?.focus();
      return !!(next ?? all[0]);
    },
    empty(region, frame) {
      const root = document.querySelector(region);
      if (!root) return { blocks: [`(no ${region})`], primaries: [] };
      const blocks = new Map<Element, string>();
      for (const n of textNodes(root)) {
        const parent = n.parentElement!;
        if (frame && parent.closest(frame)) continue;
        if (parent.closest('button, a, input, select, textarea, summary, label, [role="button"], [role="status"] .mark')) continue;
        let block: Element = parent;
        while (block !== root && getComputedStyle(block).display.startsWith("inline")) block = block.parentElement!;
        blocks.set(block, ((blocks.get(block) ?? "") + " " + n.textContent).replace(/\s+/g, " ").trim());
      }
      const primaries = [...root.querySelectorAll(".primary")].filter((e) => drawn(e) && !(frame && e.closest(frame))).map(describe);
      return { blocks: [...blocks.values()], primaries };
    },
    boxes() {
      const out: Box[] = [];
      for (const e of document.body.querySelectorAll("*")) {
        // The running mark turns, so its box changes as it does; it is the one thing allowed to move.
        if (!chrome(e) || !drawn(e) || e.closest(`svg, .${options.runningMark}`)) continue;
        const r = e.getBoundingClientRect();
        const key = keyOf(e, "data-vc-seen", seenEls);
        const parent = e.parentElement?.closest("[data-vc-seen]");
        out.push({ key, parent: parent ? Number(parent.getAttribute("data-vc-seen")) : null, element: describe(e), x: r.x, y: r.y, width: r.width, height: r.height });
      }
      return out;
    },
    running() {
      return document.getAnimations().filter((a) => a.playState === "running" || a.pending).flatMap((a) => {
        const effect = a.effect as KeyframeEffect | null;
        const target = effect?.target;
        if (target && (target as Element).closest?.(`.${options.runningMark}`)) return [];
        // A text caret blinks for as long as its editor holds focus; that is not motion (SID-85).
        if (target && (target as Element).closest?.(options.caret)) return [];
        const timing = effect?.getComputedTiming();
        const name = a instanceof CSSAnimation ? a.animationName : a instanceof CSSTransition ? `transition of ${a.transitionProperty}` : a.id || "script animation";
        const remaining = timing ? Number(timing.endTime) - Number(timing.localTime ?? 0) : Infinity;
        return [{ element: target ? describe(target as Element) : "(no target)", name, iterations: timing?.iterations ?? 1, remaining }];
      });
    },
  };

  /** A selector list split at its top-level commas. */
  function splitList(list: string) {
    const out: string[] = [];
    let depth = 0, start = 0;
    for (let i = 0; i < list.length; i++) {
      const c = list[i];
      if (c === "(" || c === "[") depth++;
      else if (c === ")" || c === "]") depth--;
      else if (c === "," && depth === 0) { out.push(list.slice(start, i).trim()); start = i + 1; }
    }
    out.push(list.slice(start).trim());
    return out;
  }
  /** The element a selector's `:hover` is on, as a selector: everything up to the end of that compound, with `:hover` matching anything. */
  function hoverSubject(selector: string) {
    const at = selector.indexOf(":hover");
    if (at < 0) return undefined;
    let depth = 0;
    for (let i = 0; i < at; i++) {
      if (selector[i] === "(" || selector[i] === "[") depth++;
      else if (selector[i] === ")" || selector[i] === "]") depth--;
    }
    let end = at;
    for (; end < selector.length; end++) {
      const c = selector[end];
      if (c === "(" || c === "[") depth++;
      else if (c === ")" || c === "]") depth--;
      else if (depth === 0 && /[\s>+~]/.test(c)) break;
    }
    return selector.slice(0, end).replaceAll(":hover", ":where(*)").trim();
  }

  window.__probe = probe;
}
