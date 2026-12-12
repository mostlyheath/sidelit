import { BASE, PLAN, ROOT, editor, expect, modeButton, tabs, test } from "./fixtures";
import type { Place } from "../src/reading";

const long = Array.from({ length: 160 }, (_, i) => `Section ${i} of the report.\n\n`).join("");
const files = { ...BASE.files, [PLAN]: long };
const place: Place = { path: PLAN, updated: 10, read: { block: 60, offset: 250000 }, edit: { block: 90, offset: 0 }, source: { block: 100, offset: 0 } };
const config = { ...BASE, files, reading: [place] };
const again = { path: PLAN, directory: false, source: false, append: false, stops: [] };

test.describe("Reading places", () => {
  test.use({ config });
  test("a restart restores each view by scrolling alone, then close and reopen remember the new place", async ({ page, mock }) => {
    const pane = page.locator(".rich-editor");
    const section = (i: number) => editor(page).getByText(`Section ${i} of`);
    await expect(section(60)).toBeInViewport();
    await expect(section(59)).not.toBeInViewport();
    await modeButton(page, "Edit").click();
    await expect(section(90)).toBeInViewport();
    await expect(section(89)).not.toBeInViewport();
    await modeButton(page, "Source").click();
    await expect(page.locator(".view-lines")).toContainText("Section 50 of");
    await modeButton(page, "Read").click();
    await expect(section(60)).toBeInViewport();
    await pane.evaluate(e => { e.scrollTop = 1250; });
    await expect.poll(async () => ((await mock.calls("store_reading")).at(-1)?.args.entries as Place[] | undefined)?.[0].read?.block).toBeLessThan(60);
    await page.getByRole("button", { name: "Close plan.md" }).click();
    await expect(pane).toHaveCount(0);
    await mock.queue([again]);
    await expect.poll(() => pane.evaluate(e => e.scrollTop)).toBeCloseTo(1250, -1);
    await expect(tabs(page).getByRole("img")).toHaveCount(0);
    expect(await mock.documentWrites()).toEqual([]);
    expect(await mock.disk(PLAN)).toBe(long);
    await mock.emit("request-quit");
    await mock.waitForCall("quit");
    const calls = await mock.calls("store_reading");
    expect(calls.length).toBeGreaterThanOrEqual(2);
    expect(JSON.stringify(calls)).not.toContain("Section");
  });
  test("a find jump wins after reopening", async ({ page, mock }) => {
    await page.getByRole("button", { name: "Close plan.md" }).click();
    await mock.queue([{ ...again, stops: [{ find: "Section 125 of" }] }]);
    await expect(editor(page).getByText("Section 125 of")).toBeInViewport();
    await expect(editor(page).getByText("Section 60 of")).not.toBeInViewport();
  });
});

test.describe("line anchor", () => {
  const path = ROOT + "/report.rs";
  test.use({ config: { ...config, files: { ...files, [path]: long }, open: [path], reading: [{ ...place, path }] } });
  test("local code restores and remembers a line in Source", async ({ page, mock }) => {
    const lines = page.locator(".source-editor .view-lines");
    await expect(lines).toContainText("Section 50 of");
    await lines.hover();
    await page.mouse.wheel(0, 1100);
    await expect.poll(async () => ((await mock.calls("store_reading")).at(-1)?.args.entries as Place[] | undefined)?.[0].source?.block).toBeGreaterThan(100);
  });
});

test.describe("missing block", () => {
  test.use({ config: { ...BASE, reading: [place] } });
  test("a shorter document starts at the top", async ({ page }) => {
    await expect.poll(() => page.locator(".rich-editor").evaluate(e => e.scrollTop)).toBe(0);
  });
});

test.describe("newer file", () => {
  test.use({ config: { ...config, readingNewer: 2 } });
  test("says so once and leaves it alone even at Quit", async ({ page, mock }) => {
    await expect(page.getByText(/A newer Sidelit saved the reading places/)).toHaveCount(1);
    await page.locator(".rich-editor").evaluate(e => { e.scrollTop = 1000; });
    await mock.emit("request-quit");
    await mock.waitForCall("quit");
    expect(await mock.calls("store_reading")).toEqual([]);
  });
});

test.describe("a link to a heading", () => {
  test.use({ config: { ...config, open: [], files: { ...files, [PLAN]: long + "## Conclusions\n\nDone.\n" } } });
  test("the heading wins over the saved block", async ({ page, mock }) => {
    await mock.queue([{ ...again, anchor: "conclusions" }]);
    await expect(editor(page).getByText("Conclusions")).toBeInViewport();
    await expect(editor(page).getByText("Section 60 of")).not.toBeInViewport();
    expect(await mock.documentWrites()).toEqual([]);
  });
});
