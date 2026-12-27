import { expect, test, type Page } from "@playwright/test";
import { BASE, PLAN, test as desktop } from "./fixtures";

async function openTable(page: Page, text: string) {
  await page.goto("/playground/");
  await page.locator("input[type=file]").setInputFiles({
    name: "Measurements.md", mimeType: "text/markdown",
    buffer: Buffer.from("# Measurements\n\n" + text),
  });
  await expect(page.getByRole("heading", { name: "Measurements" })).toBeVisible();
  await expect(page.locator(".scorro-reader")).toHaveAttribute("data-state", "ready");
  return page.locator(".scorro-table");
}

const data = [
  "| Trial | Group | Change | Weight | Score | Variance | Region |",
  "| --- | --- | ---: | ---: | ---: | ---: | --- |",
  "| Trial | Matched | $x_i$ | 0.0241 | 1234 | 0.081 | [Results](#measurements) |",
].join("\n");

test("small tables size columns from their contents and draw one rule per row", async ({ page }) => {
  const wrap = await openTable(page, [
    "| ID | Observation |",
    "| ---: | --- |",
    "| 12 | The observatory reported a clear sky at sunrise. |",
    "| 15 | Clear |",
  ].join("\n"));
  const result = await wrap.evaluate(async el => {
    await document.fonts.ready;
    const grid = el.querySelector("table")!;
    const [head, first, second] = grid.rows;
    const edges = [...grid.rows].map(row => {
      const style = getComputedStyle(row.cells[0]);
      return [style.borderTopWidth, style.borderBottomWidth];
    });
    const gap = (a: Element, b: Element) => b.getBoundingClientRect().top - a.getBoundingClientRect().bottom;
    const color = (node: Element) => getComputedStyle(node).scrollbarColor;
    return { collapse: getComputedStyle(grid).borderCollapse, edges, gaps: [gap(head, first), gap(first, second)],
      aligned: first.cells[1].offsetLeft === head.cells[1].offsetLeft,
      proportional: first.cells[1].offsetWidth > 2 * first.cells[0].offsetWidth,
      right: getComputedStyle(first.cells[0]).textAlign,
      themed: color(el) !== "auto" && color(el) === color(el.closest(".sc-scroll")!) };
  });
  expect(result).toEqual({ collapse: "collapse", edges: [["1px", "1px"], ["1px", "1px"], ["1px", "1px"]],
    gaps: [0, 0], aligned: true, proportional: true, right: "right", themed: true });
});

test("Find moves the highlight from a nested list mark to a table cell", async ({ page }) => {
  const wrap = await openTable(page, "- Check **Meridian**\n- Next\n\n| Site |\n| --- |\n| *Meridian* |");
  const list = page.locator(".scorro-page li strong");
  const cell = wrap.locator("td em");
  const color = (node: typeof list) => node.evaluate(el => getComputedStyle(el, "::highlight(scorro-found)").backgroundColor);
  const empty = await color(list);
  await page.getByRole("button", { name: "Find in document" }).click();
  await page.getByRole("textbox").fill("Meridian");
  await expect.poll(() => color(list)).not.toBe(empty);
  const active = await color(list);
  expect(await color(cell)).toBe(empty);
  await page.getByRole("button", { name: "Next match" }).click();
  await expect.poll(() => color(cell)).toBe(active);
  expect(await color(list)).toBe(empty);
  await page.keyboard.press("Escape");
  await expect.poll(() => color(cell)).toBe(empty);
});

test("only overflowing tables gain a control as the pane narrows", async ({ page }) => {
  const wrap = await openTable(page, data);
  const expand = page.getByRole("button", { name: "Expand table" });
  await expect(wrap).toBeVisible();
  await expect(expand).toHaveCount(0);
  await page.setViewportSize({ width: 360, height: 740 });
  await expect(expand).toBeVisible();
  await page.setViewportSize({ width: 1280, height: 860 });
  await expect(expand).toHaveCount(0);
  await expect(wrap).not.toHaveAttribute("tabindex");
});

test("on phones a single table pans by keyboard, preserves TeX copy and returns to its place", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  const wrap = await openTable(page, "Introduction.\n\n".repeat(50) + data + "\n\nConclusion.\n\n".repeat(16));
  const pane = page.getByRole("region", { name: "Reading pane" });
  const expand = page.getByRole("button", { name: "Expand table" });
  await expect(expand).toHaveCount(0);
  await wrap.scrollIntoViewIfNeeded();
  await expect(expand).toBeVisible();
  await expand.focus();
  const top = await pane.evaluate(el => el.scrollTop);
  const left = await wrap.evaluate(el => (el.scrollLeft = 30));
  const original = await wrap.locator("table").elementHandle();
  const contents = await wrap.textContent();
  await page.keyboard.press("Enter");
  const dialog = page.getByRole("dialog", { name: "Expanded table" });
  const pan = dialog.getByRole("region", { name: "Table contents" });
  await expect(pan).toBeFocused();
  expect(await wrap.textContent()).toBe(contents);
  await expect(wrap.locator("table")).toHaveCount(1);
  expect(await dialog.evaluate((el, table) => el.contains(table), original)).toBe(true);
  const rowLabel = dialog.getByRole("cell", { name: "Trial" });
  const x = (await rowLabel.boundingBox())!.x;
  await page.keyboard.press("ArrowRight");
  await expect.poll(() => pan.evaluate(el => el.scrollLeft)).toBeGreaterThan(left);
  expect((await rowLabel.boundingBox())!.x).toBeCloseTo(x, 0);
  const formula = dialog.locator(".scorro-math");
  await formula.locator(".mord").first().evaluate(el => getSelection()!.selectAllChildren(el));
  await page.keyboard.press("ControlOrMeta+c");
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("x_i");
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(expand).toBeFocused();
  expect(await pane.evaluate(el => el.scrollTop)).toBe(top);
  expect(await wrap.evaluate(el => el.scrollLeft)).toBe(left);
  expect(await wrap.locator("table").evaluate(el => el.contains(getSelection()?.anchorNode ?? null))).toBe(true);
  expect(await pane.evaluate(el => el.scrollWidth - el.clientWidth)).toBe(0);
});

test("tall tables keep headers in view and close without exiting focus mode", async ({ page }) => {
  const wrap = await openTable(page, "| Series | Value |\n| --- | ---: |\n" + "| Control | 12 |\n".repeat(100));
  await page.getByRole("button", { name: "Focus mode", exact: true }).click();
  const expand = wrap.getByRole("button", { name: "Expand table" });
  await expand.click();
  const dialog = page.getByRole("dialog", { name: "Expanded table" });
  const header = dialog.getByRole("columnheader", { name: "Series" });
  const initial = (await header.boundingBox())!.y;
  const pan = dialog.getByRole("region", { name: "Table contents" });
  await page.keyboard.press("PageDown");
  await expect.poll(() => pan.evaluate(el => el.scrollTop)).toBeGreaterThan(100);
  expect((await header.boundingBox())!.y).toBeCloseTo(initial, 0);
  await dialog.getByRole("button", { name: "Close table" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(expand).toBeFocused();
  await expect(page.getByRole("button", { name: "Exit focus mode" })).toBeVisible();
});

test("an expanded cell link opens the reader's reference panel", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  const wrap = await openTable(page, data);
  await wrap.getByRole("button", { name: "Expand table" }).click();
  const dialog = page.getByRole("dialog", { name: "Expanded table" });
  await dialog.getByRole("link", { name: "Results" }).press("Enter");
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Go to passage" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Close reference" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(wrap.getByRole("link", { name: "Results" })).toBeFocused();
  await expect(wrap.getByRole("link", { name: "Results" })).toBeInViewport();
});

desktop.describe("inside the desktop reader", () => {
  const report = "# Measurements\n\n| Trial | Value |\n| --- | ---: |\n" + "| Control | 12 |\n".repeat(40);
  desktop.use({ config: { ...BASE, files: { ...BASE.files, [PLAN]: report } } });
  desktop("Escape and native cancel dismiss only the table", async ({ page, mock }) => {
    await mock.emit("menu-action", "scorro");
    const reader = page.getByRole("dialog", { name: "Reading View" });
    const expand = reader.getByRole("button", { name: "Expand table" });
    await expand.click();
    await page.keyboard.press("Escape");
    await expect(expand).toBeFocused();
    await expand.click();
    await page.getByRole("dialog", { name: "Expanded table" }).evaluate(el => (el as HTMLDialogElement).requestClose());
    await expect(expand).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(reader).toHaveCount(0);
    expect(await mock.documentWrites()).toEqual([]);
  });
});
