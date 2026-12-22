import type { Page } from "@playwright/test";
import type { Place } from "../src/reading";
import { BASE, IDEAS, PLAN, editor, expect, tabButton, test, type Mock } from "./fixtures";

const text = "# Notebook\n\n" + Array.from({ length: 42 }, (_, i) =>
  "## Study " + i + "\n\nFindings from experiment " + i + ".\n\n").join("");
const config = { ...BASE, persistReading: true, files: { ...BASE.files, [PLAN]: text } };
const reader = (page: Page) => page.getByRole("dialog", { name: "Reading View" });
const button = (page: Page, name: string) => reader(page).getByRole("button", { name, exact: true });
const pane = (page: Page) => reader(page).getByRole("region", { name: "Reading pane" });
const list = (page: Page) => page.getByRole("region", { name: "New since you read it" });
const ready = (page: Page) => expect(page.locator("dialog .scorro-reader")).toHaveAttribute("data-state", "ready");
const load = async (page: Page, mock: Mock) => { await mock.emit("menu-action", "scorro"); await ready(page); };
const saved = async (mock: Mock) => ((await mock.calls("store_reading")).at(-1)?.args.entries as Place[] | undefined)
  ?.find(p => p.path === PLAN)?.scorro;
async function study(page: Page) {
  await button(page, "Contents").click();
  await button(page, "Study 26").click();
  await expect(button(page, "Study 26")).toHaveAttribute("aria-current", "location");
  await button(page, "Contents").click();
}
async function restart(page: Page) {
  await page.reload();
  await expect(page.locator(".app")).not.toHaveAttribute("inert", "");
  await expect(editor(page)).toBeVisible();
}
const destination = (page: Page) => reader(page).getByRole("heading", { name: "Study 26" });

test.describe("reading position", () => {
  test.use({ config });
  test("Quit drains the final movement, restart at phone width restores it without adding a jump", async ({ page, mock }) => {
    await load(page, mock);
    await study(page);
    await mock.emit("request-quit");
    await mock.waitForCall("quit");
    expect(await saved(mock)).toMatchObject({ block: 53, unique: true, fingerprint: expect.stringMatching(/^[0-9a-f]{16}$/) });
    expect(JSON.stringify(await mock.calls("store_reading"))).not.toContain("Study");
    expect(await mock.calls("store_annotations")).toEqual([]);
    await restart(page);
    await page.setViewportSize({ width: 390, height: 780 });
    await load(page, mock);
    await expect(destination(page)).toBeInViewport();
    await expect(button(page, "Back")).toHaveCount(0);
    await pane(page).evaluate(p => { p.scrollTop = 0; });
    await button(page, "Close reader").click();
    await load(page, mock);
    await expect(reader(page).getByRole("heading", { name: "Notebook" })).toBeInViewport();
    expect(await mock.documentWrites()).toEqual([]);
  });

  test("accepting a new revision captures an unreported scroll and ignores a stationary preview", async ({ page, mock }) => {
    await load(page, mock);
    await mock.changeOnDisk(PLAN, "## Preface\n\n" + "New material.\n\n".repeat(50) + text);
    await button(page, "Read updated version").evaluate(button => {
      const dialog = button.closest("dialog")!;
      const old = dialog.querySelector(".sc-scroll")!;
      const observer = new MutationObserver(() => {
        const pane = dialog.querySelector(".sc-scroll");
        if (!pane || pane === old) return;
        observer.disconnect();
        pane.dispatchEvent(new Event("scroll"));
      });
      observer.observe(dialog, { childList: true, subtree: true });
      old.querySelector('[data-block="53"]')!.scrollIntoView({ block: "start" });
      (button as HTMLButtonElement).click();
    });
    await expect(reader(page).locator("article")).toContainText("Preface");
    await ready(page);
    await expect(destination(page)).toBeInViewport();
  });

  test("an edit above a saved section follows the heading, then ambiguity pauses restoration", async ({ page, mock }) => {
    await load(page, mock);
    await study(page);
    const inserted = "## New introduction\n\n" + "Extra material.\n\n".repeat(20) + text;
    await mock.changeOnDisk(PLAN, inserted);
    await button(page, "Read updated version").click();
    await expect(reader(page).locator("article")).toContainText("New introduction");
    await expect(destination(page)).toBeInViewport();
    await mock.changeOnDisk(PLAN, inserted + "\n\n## Study 26\n\nDuplicate.");
    await button(page, "Read updated version").click();
    await expect(reader(page).getByText(/last passage couldn’t be located/)).toBeVisible();
    await expect(reader(page).getByRole("heading", { name: "New introduction" })).toBeInViewport();
    await expect.poll(() => pane(page).evaluate(p => p.scrollTop)).toBe(0);
    expect(await mock.documentWrites()).toEqual([]);
  });

  test("remembering position can be disabled without losing explicit bookmarks", async ({ page, mock }) => {
    await load(page, mock);
    await button(page, "Reading settings").click();
    await reader(page).getByRole("switch", { name: "Remember reading position" }).click();
    await button(page, "Close settings").click();
    await study(page);
    await button(page, "Bookmark this passage").click();
    await button(page, "Close reader").click();
    await load(page, mock);
    await expect(reader(page).getByRole("heading", { name: "Notebook" })).toBeInViewport();
    await button(page, "Contents").click();
    await reader(page).getByRole("button", { name: /Go to bookmark/ }).click();
    await expect(destination(page)).toBeInViewport();
    await mock.emit("request-quit");
    await mock.waitForCall("quit");
    expect(await saved(mock)).toBeUndefined();
    expect(await mock.calls("store_annotations")).toHaveLength(1);
  });

  test("last page survives a resize without following appended material to a new end", async ({ page, mock }) => {
    await load(page, mock);
    await pane(page).evaluate(el => { el.scrollTop = el.scrollHeight; });
    await button(page, "Close reader").click();
    await expect.poll(() => saved(mock)).toMatchObject({ end: true });
    await page.setViewportSize({ width: 420, height: 630 });
    await load(page, mock);
    await expect(reader(page).getByText("Findings from experiment 41.")).toBeInViewport();
    await expect.poll(() => pane(page).evaluate(el => el.scrollHeight - el.scrollTop - el.clientHeight)).toBeLessThan(2);
    await mock.changeOnDisk(PLAN, text + "New appendix.\n\n".repeat(36) + "Last addition.");
    await button(page, "Read updated version").click();
    await expect(reader(page).getByText("Last addition.")).not.toBeInViewport();
    await expect.poll(() => pane(page).evaluate(el => el.scrollTop)).toBeGreaterThan(2000);
  });

  test("manual navigation interrupts restoration even when fonts arrive late", async ({ page, mock }) => {
    await load(page, mock);
    await study(page);
    await button(page, "Close reader").click();
    await expect.poll(() => saved(mock)).toMatchObject({ block: 53 });
    let release!: () => void;
    const wait = new Promise<void>(resolve => { release = resolve; });
    await page.route(/plex-serif.*woff/, async route => { await wait; await route.continue(); });
    await restart(page);
    await load(page, mock);
    await expect(destination(page)).toBeInViewport();
    await pane(page).press("Home");
    await expect.poll(() => pane(page).evaluate(el => el.scrollTop)).toBe(0);
    release();
    await page.evaluate(() => document.fonts.ready);
    await expect(reader(page).getByRole("heading", { name: "Notebook" })).toBeInViewport();
    await expect.poll(async () => (await saved(mock))?.block).toBeUndefined();
    await button(page, "Close reader").click();
    await load(page, mock);
    await expect.poll(() => pane(page).evaluate(el => el.scrollTop)).toBe(0);
  });
});

test.describe("precise resume", () => {
  const paragraph = Array.from({ length: 1000 }, (_, i) => "word" + i).join(" ");
  test.use({ config: { ...config, files: { ...config.files, [PLAN]: "# Long paragraph\n\n" + paragraph } } });
  test("the original line inside a multi-screen paragraph stays in sight after rewrapping", async ({ page, mock }) => {
    await load(page, mock);
    await pane(page).evaluate(el => { el.scrollTop = el.scrollHeight * .64; });
    await button(page, "Close reader").click();
    await expect.poll(async () => (await saved(mock))?.character).toBeGreaterThan(2000);
    const offset = (await saved(mock))!.character!;
    let release!: () => void;
    const fonts = new Promise<void>(resolve => { release = resolve; });
    await page.route(/plex-serif.*woff/, async route => { await fonts; await route.continue(); });
    await restart(page);
    await page.setViewportSize({ width: 390, height: 700 });
    await load(page, mock);
    release();
    await page.evaluate(() => document.fonts.ready);
    const distance = () => reader(page).locator("article p").evaluate((el, start) => {
      const line = document.createRange();
      line.setStart(el.firstChild!, start);
      line.setEnd(el.firstChild!, start + 1);
      return Math.abs(line.getBoundingClientRect().top - el.closest(".sc-scroll")!.getBoundingClientRect().top - 24);
    }, offset);
    await expect.poll(distance).toBeLessThan(6);
    // Simulate changed line metrics without changing the observed article height.
    const paragraph = reader(page).locator("article p");
    await paragraph.evaluate(el => { el.style.position = "relative"; el.style.top = "22px"; });
    expect(await distance()).toBeGreaterThan(15);
    await page.evaluate(() => document.fonts.dispatchEvent(new Event("loadingdone")));
    await expect.poll(distance).toBeLessThan(6);
    await paragraph.evaluate(el => { el.style.top = "0"; document.fonts.dispatchEvent(new Event("loadingdone")); });
    await button(page, "Contents").click();
    await button(page, "Long paragraph").click();
    await expect.poll(() => pane(page).evaluate(el => el.scrollTop)).toBe(0);
    await page.evaluate(() => document.fonts.dispatchEvent(new Event("loadingdone")));
    expect(await pane(page).evaluate(el => el.scrollTop)).toBe(0);
    await page.setViewportSize({ width: 1180, height: 760 });
    await button(page, "Back").click();
    await expect.poll(distance).toBeLessThan(40);
    expect(await mock.calls("store_annotations")).toEqual([]);
  });
});

test.describe("Reading list", () => {
  const at = 1700000000000, hash = "before";
  const reading = [{ path: PLAN, updated: at, seen: { at, hash } }, { path: IDEAS, updated: at - 1, seen: { at: at - 1, hash } }];
  test.use({ config: { ...config, reading, approveReading: true } });
  test("Resume from a closed tab goes through the approved slot and Forget leaves marks alone", async ({ page, mock }) => {
    await load(page, mock);
    await study(page);
    await button(page, "Bookmark this passage").click();
    await button(page, "Close reader").click();
    await page.getByRole("button", { name: "Close plan.md" }).click();
    await page.getByRole("button", { name: "Reading", exact: true }).click();
    const resume = list(page).getByRole("button", { name: "Resume plan.md in Reading View" });
    const row = list(page).locator(".tree-row").filter({ hasText: "plan.md" });
    await row.press("ArrowRight");
    await expect(resume).toBeFocused();
    await resume.press("ArrowDown");
    await expect(list(page).locator(".tree-row").filter({ hasText: "ideas.md" })).toBeFocused();
    await resume.click();
    await ready(page);
    await expect(destination(page)).toBeInViewport();
    expect((await mock.calls("open_reading")).at(-1)?.args).toEqual({ index: 0 });
    await button(page, "Close reader").click();
    await list(page).getByRole("button", { name: "Forget plan.md" }).click();
    await expect(row).toHaveCount(0);
    await load(page, mock);
    await expect(reader(page).getByRole("heading", { name: "Notebook" })).toBeInViewport();
    await button(page, "Contents").click();
    await expect(reader(page).getByRole("button", { name: /Go to bookmark/ })).toBeVisible();
    expect(await mock.calls("store_annotations")).toHaveLength(1);
  });
});

test.describe("declined restoration", () => {
  const path = "/outside/private.md";
  test.use({ config: { ...config, open: [], reading: [{ path, updated: 1, seen: { at: 1, hash: "old" },
    scorro: { revision: "disk:old", block: 3, offset: 0 } }] } });
  test("declining native approval never opens a reader or requests private data", async ({ page, mock }) => {
    await page.getByRole("button", { name: "Reading", exact: true }).click();
    await list(page).getByRole("button", { name: "Resume private.md in Reading View" }).click();
    await mock.waitForCall("open_reading");
    await expect(tabButton(page, "private.md")).toHaveCount(0);
    await expect(reader(page)).toHaveCount(0);
    expect(await mock.calls("load_annotations")).toEqual([]);
  });
});

test.describe("early resume", () => {
  const large = "# Long notebook\n\n" + Array.from({ length: 2400 }, (_, i) =>
    "## Reading " + i + "\n\nObservations from study " + i + ".\n\n").join("");
  test.use({ config: { ...config, files: { ...config.files, [PLAN]: large } } });

  test("a distant saved section is restored while drawing and stays in view through completion", async ({ page, mock }) => {
    await page.evaluate(() => Object.defineProperty(navigator, "deviceMemory", { value: 8 }));
    await load(page, mock);
    const target = reader(page).locator('[data-anchor="reading-2187"]');
    await target.evaluate(el => el.scrollIntoView({ block: "start" }));
    const offset = () => target.evaluate(el =>
      el.getBoundingClientRect().top - el.closest(".sc-scroll")!.getBoundingClientRect().top);
    const savedTop = await offset();
    await button(page, "Close reader").click();
    await expect.poll(() => saved(mock)).toMatchObject({ block: 4375 });
    const seen = await page.evaluateHandle(() => {
      const state = { top: NaN, pending: false };
      const observer = new MutationObserver(() => {
        const el = document.querySelector('dialog .scorro-reader[data-state="drawing"] [data-anchor="reading-2187"]');
        if (!el) return;
        observer.disconnect();
        const pane = el.closest(".sc-scroll")!.getBoundingClientRect();
        const box = el.getBoundingClientRect();
        state.top = box.top - pane.top;
        state.pending = !!el.closest("article")!.querySelector("[data-pending]");
      });
      observer.observe(document.body, { attributes: true, attributeFilter: ["data-state"], subtree: true });
      return state;
    });
    await load(page, mock);
    const early = await seen.jsonValue();
    const finalTop = await offset();
    expect(early.pending).toBe(true);
    // Compare to the line actually saved. Both scrollTop assignments and
    // compensation for estimated group heights can round to a CSS pixel.
    expect(Math.abs(early.top - savedTop), JSON.stringify({ savedTop, early, finalTop })).toBeLessThan(3);
    expect(Math.abs(finalTop - savedTop)).toBeLessThan(3);
    await expect(target).toBeInViewport();
    await expect(button(page, "Back")).toHaveCount(0);
  });
});
