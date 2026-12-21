// Seven of the eleven checks in "Checking a view" (Stillwater for apps, APPS.md), made on what is drawn.
// Each takes the page and returns findings: the element, what was measured, and what was expected.
// The numbers come from the same places the stylesheet tests take them: the type sizes from `--text-*` in
// src/style.css, the spacing scale from tests/space.ts, and the contrast bands from tests/contrast.ts.
import { readFileSync } from "node:fs";
import type { Page } from "@playwright/test";
import { BANDS, contrast } from "../../tests/contrast";
import { NOT_CHROME, SCALE } from "../../tests/space";
import { installProbe, type Box, type ProbeOptions } from "./probe";

export type CheckName = "text-size" | "gap" | "contrast" | "hover" | "keyboard" | "empty" | "slow" | "idle";

export interface Finding {
  check: CheckName;
  element: string;
  measured: string;
  expected: string;
}

const css = readFileSync(new URL("../../src/style.css", import.meta.url), "utf8");
const app = readFileSync(new URL("../../src/App.tsx", import.meta.url), "utf8");
// The machine switcher's menu keeps its own one-stop lists.
const switcher = readFileSync(new URL("../../src/MachineSwitcher.tsx", import.meta.url), "utf8");
const settings = readFileSync(new URL("../../src/SettingsDialog.tsx", import.meta.url), "utf8");

/** The chrome's type sizes, by name: every `--text-*` on the root of the stylesheet. */
export const TEXT_TOKENS = [...new Set([...css.matchAll(/(--text-[a-z]+)\s*:/g)].map((m) => m[1]))];
/** The reading text's own size, which the chrome may also use (a quote of the document, say). */
export const READING_TOKEN = "--document-font-size";

/** The lists the app makes one Tab stop, read from its `useRoving` calls: arrow keys move inside them. */
export const ROVING = [...app.matchAll(/useRoving\(\s*\w+,\s*'([^']+)'/g), ...switcher.matchAll(/useRoving\(\s*\w+,\s*"([^"]+)"/g), ...settings.matchAll(/useRoving\(\s*\w+,\s*"([^"]+)"/g)].map((m) => m[1]);

/** Controls the keyboard reaches another way than Tab, and how. Keep this narrow. */
export const REACHED_OTHERWISE: { selector: string; how: string }[] = [
  { selector: ".tab-close", how: "Delete or Backspace on the focused tab closes it (DESIGN.md, Navigation)" },
  { selector: '[role="listbox"] [role="option"]', how: "the arrow keys in the combobox that owns the list (Quick Open, Search in Files, the palette)" },
  // Tab leaves a menu and closes it, as a menu does; the walk starts on its first item, which it does not count.
  { selector: '.context-menu [role="menuitem"]', how: "Shift-F10 or the menu key on a sidebar row opens it on its first item, and the arrow keys move inside" },
];

// Not chrome: the rendered page, the Source editor's content, and a preview's content, which is in its own frame.
const NOT_CHROME_SELECTOR = [...NOT_CHROME.flatMap(({ classes }) => classes.map((name) => `.${name}`)), "iframe"].join(", ");

const PROBE: ProbeOptions = {
  notChrome: NOT_CHROME_SELECTOR,
  roving: ROVING,
  otherwise: REACHED_OTHERWISE.map((entry) => entry.selector),
  runningMark: "mark-running",
  // The rich editor's drawn caret (Crepe's virtual cursor). Its blink is a text caret, not motion (SID-85).
  caret: ".prosemirror-virtual-cursor",
};

/** Puts the probe in the page, once the bundled fonts have loaded. Call again after a navigation. */
export async function prepare(page: Page) {
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  await page.evaluate(installProbe, PROBE);
}

const unique = (findings: Finding[]) => {
  const seen = new Set<string>();
  return findings.filter((f) => {
    const key = `${f.check}|${f.element}|${f.measured}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
};
const near = (a: number, b: number, within = 0.01) => Math.abs(a - b) <= within;

/** Check 2. Every text in the chrome is drawn at one of the four sizes, or at the reading text's size. */
export async function checkTextSizes(page: Page): Promise<Finding[]> {
  const allowed = await page.evaluate((tokens) => tokens.map((name) => window.__probe.px(name)), [...TEXT_TOKENS, READING_TOKEN]);
  const samples = await page.evaluate(() => window.__probe.textSizes());
  const expected = `one of ${allowed.map((px) => `${px}px`).join(", ")} (${[...TEXT_TOKENS, READING_TOKEN].join(", ")})`;
  // The live reading sample must match the slider, including sizes outside the interface scale.
  return unique(samples.filter((s) => s.previewSize !== undefined ? !near(s.previewSize, s.size) : !allowed.some((px) => near(px, s.size)))
    .map((s) => ({ check: "text-size", element: s.element, measured: `${s.size}px`, expected: s.previewSize !== undefined ? `${s.previewSize}px` : expected })));
}

/**
 * A tree row's left padding is a base plus whole steps, one step a level (`Sidebar.tsx`). Base and step are on the
 * scale; a deep level cannot be, since the scale ends at 32. Nothing else gets this.
 */
export const TREE_INDENT = { base: 12, step: 16 };
const treeIndent = (s: { element: string; property: string; px: number }) =>
  /\bul\.tree-list button\.tree-row\b/.test(s.element) && s.property === "padding-left"
  && s.px >= TREE_INDENT.base && near(((s.px - TREE_INDENT.base) / TREE_INDENT.step) % 1, 0);

/** Check 3. Every gap, padding, and margin drawn in the chrome is on the spacing scale. */
export async function checkGaps(page: Page): Promise<Finding[]> {
  const samples = await page.evaluate(() => window.__probe.gaps());
  const expected = `on the scale: ${[...SCALE].join(", ")}`;
  return unique(samples.filter((s) => s.px > 0 && ![...SCALE].some((step) => near(step, s.px)) && !treeIndent(s)).map((s) => ({ check: "gap", element: s.element, measured: `${s.property} ${s.px}px`, expected })));
}

/**
 * Check 7. Each text in the chrome passes its contrast band on the ground it is drawn on. Hint text on a panel or
 * raised ground needs 3.5; every other text that carries information needs 4.5. Faint text and disabled controls
 * have no floor: the band says faint never carries information by itself.
 */
export async function checkContrast(page: Page): Promise<Finding[]> {
  const roles = await page.evaluate(() => window.__probe.roles(["hint", "faint", "panel", "raised"]));
  const samples = await page.evaluate(() => window.__probe.contrast());
  const findings: Finding[] = [];
  for (const s of samples) {
    if (s.disabled || s.own === roles.faint) continue;
    const raised = s.base === roles.panel || s.base === roles.raised;
    const floor = s.own === roles.hint && raised ? BANDS.hintRaised : BANDS.text;
    const ratio = contrast(s.color, s.ground);
    if (ratio + 0.005 < floor) {
      findings.push({ check: "contrast", element: s.element, measured: `${ratio.toFixed(2)}:1, ${s.color} on ${s.ground}`, expected: `${floor}:1 or more${floor === BANDS.hintRaised ? " (hint on a panel or raised ground)" : ""}` });
    }
  }
  return unique(findings);
}

/** Moves the pointer off the page, so nothing is hovered. */
const away = (page: Page) => page.mouse.move(-10, -10);

/**
 * Check 8, first half. Whatever hovering shows is also shown by keyboard focus. Each control, and each element a
 * `:hover` rule reveals from, is hovered with the pointer; anything that appears and goes again when the pointer
 * leaves must also appear when some control inside the hovered element, or inside what appeared, has keyboard focus.
 */
export async function checkHover(page: Page): Promise<Finding[]> {
  const findings: Finding[] = [];
  // A key press first, so focus() draws :focus-visible as a Tab would.
  await page.keyboard.press("Shift");
  await away(page);
  const count = await page.evaluate(() => window.__probe.hoverTargets());
  for (let target = 1; target <= count; target++) {
    // A menu closes when focus leaves it, as an earlier hover's focus may have made it: what went with it is skipped.
    const box = await page.locator(`[data-vc-hover="${target}"]`).boundingBox({ timeout: 1000 }).catch(() => null);
    if (!box) continue;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    const revealed = await page.evaluate(() => window.__probe.revealed());
    if (!revealed.length) continue;
    await away(page);
    await page.evaluate(() => window.__probe.settle());
    // What stays after the pointer leaves came from a change of state, not from hover.
    const still = await page.evaluate((keys) => keys.filter((key) => window.__probe.isShown(key)), revealed);
    const shownByHover = revealed.filter((key) => !still.includes(key));
    if (!shownByHover.length) { await page.evaluate(() => window.__probe.rearm()); continue; }
    const covered = new Set<number>();
    for (const control of await page.evaluate(({ keys, target }) => window.__probe.focusables(keys, target), { keys: shownByHover, target })) {
      if (!(await page.evaluate((key) => window.__probe.focusSeen(key), control))) continue;
      await page.evaluate(() => window.__probe.settle());
      for (const key of shownByHover) if (await page.evaluate((key) => window.__probe.isShown(key), key)) covered.add(key);
      if (covered.size === shownByHover.length) break;
    }
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    const hoverName = await page.evaluate((target) => window.__probe.describeHover(target), target);
    for (const key of shownByHover.filter((key) => !covered.has(key))) {
      const element = await page.evaluate((key) => window.__probe.describeSeen(key), key);
      // Named once, by the first hover that shows it: a row's hover and its parent's show the same thing.
      if (findings.some((f) => f.element === element)) continue;
      findings.push({ check: "hover", element, measured: `shown while the pointer is over ${hoverName}`, expected: "also shown on keyboard focus" });
    }
    await page.evaluate(() => window.__probe.rearm());
  }
  await away(page);
  return unique(findings);
}

/**
 * Check 8, second half. Every control in the view can be reached with Tab. A list the app makes one Tab stop
 * counts as reached when its stop is. When focus is in content (the rich editor, Monaco, a preview frame), Tab
 * is not pressed there: an editor would take it as text. The walk moves focus to the next control in document
 * order instead, as a person would with the editor's own escape; that is not counted against the view.
 */
export async function checkKeyboard(page: Page): Promise<Finding[]> {
  const required = await page.evaluate(() => window.__probe.actions());
  const reached = new Set<number>();
  const rovingReached = new Set<string>();
  let first: number | null = null;
  let now = await page.evaluate(() => window.__probe.active());
  for (let step = 0; step < 160; step++) {
    if (now.editor) await page.evaluate(() => window.__probe.skipEditor());
    else await page.keyboard.press("Tab");
    now = await page.evaluate(() => window.__probe.active());
    if (now.key !== null) reached.add(now.key);
    if (now.roving) rovingReached.add(now.roving);
    if (now.id === null) continue;
    if (first === null) first = now.id;
    else if (now.id === first) break;
    if (required.every((r) => reached.has(r.key) || (r.roving && rovingReached.has(r.roving)) || r.otherwise)) break;
  }
  return unique(required
    .filter((r) => !reached.has(r.key) && !(r.roving && rovingReached.has(r.roving)) && !r.otherwise)
    .map((r) => ({ check: "keyboard", element: r.element, measured: r.tabindex < 0 ? `not reached by Tab (tabindex ${r.tabindex})` : "not reached by Tab", expected: "reached by Tab, or by arrow keys inside a one-stop list" })));
}

/** Check 9. With no content, the view says one sentence, and offers at most one primary button. */
export async function checkEmpty(page: Page, region: string, frame = ""): Promise<Finding[]> {
  // What the view's own frame holds aside (a title, a switcher) is not the view's to count, and neither is the
  // welcome page's terminal hint, which stays (SID-85): `sidelit path/to/notes.md` beside its sentence.
  const EMPTY_FRAME = [frame, ".cli-hint"].filter(Boolean).join(", ");
  const { blocks, primaries } = await page.evaluate(({ region, frame }) => window.__probe.empty(region, frame), { region, frame: EMPTY_FRAME });
  const findings: Finding[] = [];
  const sentences = blocks.join(" ").split(/(?<=[.!?])\s+/).filter(Boolean);
  const oneSentence = blocks.length === 1 && sentences.length === 1 && /[.!?]$/.test(sentences[0]);
  if (!oneSentence) findings.push({ check: "empty", element: region, measured: `${blocks.length} text block${blocks.length === 1 ? "" : "s"}: ${blocks.map((b) => JSON.stringify(b)).join(" | ") || "none"}`, expected: "one sentence" });
  if (primaries.length > 1) findings.push({ check: "empty", element: region, measured: `${primaries.length} primary buttons: ${primaries.join(", ")}`, expected: "at most one primary button" });
  return findings;
}

/** Elements that moved between two sets of boxes, top-most only: a child that moved with its parent is not counted again. */
function moved(before: Box[], after: Box[]) {
  const was = new Map(before.map((b) => [b.key, b]));
  const now = new Map(after.map((b) => [b.key, b]));
  const delta = (b: Box) => {
    const old = was.get(b.key)!;
    return { dx: b.x - old.x, dy: b.y - old.y, dw: b.width - old.width };
  };
  const out: { box: Box; from: Box }[] = [];
  for (const b of after) {
    if (!was.has(b.key)) continue;
    const { dx, dy, dw } = delta(b);
    if (Math.abs(dx) <= 0.5 && Math.abs(dy) <= 0.5 && Math.abs(dw) <= 0.5) continue;
    const parent = b.parent === null ? undefined : now.get(b.parent);
    if (parent && was.has(parent.key)) {
      const p = delta(parent);
      if (near(p.dx, dx, 0.5) && near(p.dy, dy, 0.5) && (Math.abs(p.dx) > 0.5 || Math.abs(p.dy) > 0.5)) continue;
    }
    out.push({ box: b, from: was.get(b.key)! });
  }
  return out;
}
const where = (b: Box) => `${Math.round(b.x)},${Math.round(b.y)} ${Math.round(b.width)} wide`;

/** What is drawn now, with keys that survive until the next call. */
export const boxes = (page: Page) => page.evaluate(() => window.__probe.boxes());

/**
 * Check 10. Call with the boxes drawn while the backend's answer was held, after the answer has arrived.
 * Nothing that was drawn before has moved or changed width. What went away (the waiting line) is not counted.
 */
export async function checkSlow(page: Page, before: Box[]): Promise<Finding[]> {
  await page.evaluate(() => window.__probe.settle());
  const after = await boxes(page);
  return unique(moved(before, after).map(({ box, from }) => ({ check: "slow", element: box.element, measured: `moved from ${where(from)} to ${where(box)} when the content arrived`, expected: "stays where it was drawn" })));
}

/**
 * Check 11. Leave the view for ten seconds: the page's timers are moved on ten seconds at once (Playwright's
 * clock), and finite CSS animations, which run on real time, are given up to a second to end. Then only the
 * running mark may still be animating, and nothing drawn may have moved. Needs the `clock` fixture option.
 */
export async function checkIdle(page: Page): Promise<Finding[]> {
  const before = await boxes(page);
  await page.clock.runFor(10_000);
  await page.waitForFunction(() => window.__probe.running().every((a) => a.iterations === Infinity), null, { timeout: 1000, polling: 50 }).catch(() => undefined);
  const findings: Finding[] = (await page.evaluate(() => window.__probe.running())).map((a) => ({
    check: "idle", element: a.element,
    measured: a.iterations === Infinity ? `${a.name} repeats forever` : `${a.name} still running`,
    expected: "only the running mark moves after ten seconds",
  }));
  const after = await boxes(page);
  for (const { box, from } of moved(before, after)) {
    // Something still animating is already named; its box changing says nothing more.
    if (findings.some((f) => f.element === box.element)) continue;
    findings.push({ check: "idle", element: box.element, measured: `moved from ${where(from)} to ${where(box)} while left alone`, expected: "only the running mark moves after ten seconds" });
  }
  return unique(findings);
}
