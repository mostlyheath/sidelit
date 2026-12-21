import { BASE, PLAN, expect, test } from "./fixtures";

const report = Array.from({ length: 12 }, (_, i) => "# Station " + i + "\n\n" + "A stretch of the river.\n\n".repeat(12)).join("");
test.use({
  editorFirst: false, hasTouch: true, viewport: { width: 320, height: 650 },
  config: { ...BASE, open: [], files: { ...BASE.files, [PLAN]: report } },
});
test.beforeEach(async ({ page, mock }) => {
  await mock.queue([{ path: PLAN, directory: false, source: false, stops: [], append: false }]);
  await expect(page.locator(".reading-document .scorro-reader")).toHaveAttribute("data-state", "ready");
});

test("the title, active note and both history directions fit on a phone without shrinking touch targets", async ({ page, mock }) => {
  const bar = page.locator(".sc-top");
  const button = (name: string) => bar.getByRole("button", { name, exact: true });
  await page.locator("article p").first().evaluate(p => getSelection()!.selectAllChildren(p));
  await page.getByRole("button", { name: "Question", exact: true }).click();
  await page.getByRole("textbox", { name: "Your question" }).fill("Does the river freeze?");
  await page.keyboard.press("Escape");
  await expect(button("Resume question")).toBeVisible();
  for (const station of [3, 8]) {
    await button("Contents").tap();
    const nav = page.getByRole("navigation", { name: "Contents" });
    await nav.getByRole("button", { name: "Station " + station, exact: true }).tap();
    await expect(nav).toBeHidden();
  }
  await button("Back").tap();
  await expect(button("Forward")).toBeVisible();
  const pane = page.getByRole("region", { name: "Reading pane" });
  const original = await pane.elementHandle();
  for (const width of [320, 390, 520, 521, 720, 800]) {
    await page.setViewportSize({ width, height: 720 });
    await expect(bar.locator(".sc-title")).toHaveText("plan.md");
    await expect.poll(() => bar.evaluate(el => {
      const title = el.querySelector(".sc-title")!.getBoundingClientRect();
      return title.width >= 70 && el.scrollWidth <= el.clientWidth &&
        Array.from(el.querySelectorAll("button")).every(button => {
          const r = button.getBoundingClientRect();
          return r.width >= 44 && r.height >= 44 &&
            (r.right <= title.left || r.left >= title.right || r.bottom <= title.top || r.top >= title.bottom);
        });
    })).toBe(true);
  }
  await page.setViewportSize({ width: 390, height: 720 });
  await button("Forward").tap();
  await expect(page.getByRole("heading", { name: "Station 8" })).toBeInViewport();
  await button("Resume question").tap();
  await expect(page.getByRole("textbox", { name: "Your question" })).toHaveValue("Does the river freeze?");
  expect(await original!.evaluate(p => p.isConnected)).toBe(true);
  expect(await mock.documentWrites()).toEqual([]);
});

test("keyboard controls Contents and Document actions, with predictable focus after dismissal", async ({ page, mock }) => {
  const bar = page.locator(".sc-top");
  const button = (name: string) => bar.getByRole("button", { name, exact: true });
  const contents = button("Contents");
  await contents.press("Enter");
  const nav = page.getByRole("navigation", { name: "Contents" });
  await expect(nav.getByRole("button").first()).toBeFocused();
  await page.keyboard.press("End");
  await page.keyboard.press("ArrowUp");
  const stop = nav.getByRole("button", { name: "Station 10" });
  await expect(stop).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { name: "Station 10" })).toBeInViewport();
  await contents.press("Enter");
  await expect(stop).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(contents).toBeFocused();
  const actions = button("Document actions");
  await actions.press("ArrowUp");
  await expect(button("Settings…")).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(button("Open document…")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(actions).toBeFocused();
  await actions.tap();
  await button("Bookmark this passage").tap();
  await expect(actions).toHaveAttribute("aria-expanded", "false");
  await actions.tap();
  await expect(button("Remove bookmark")).toHaveAttribute("aria-pressed", "true");
  await button("Focus mode").tap();
  await expect(bar).toBeHidden();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("region", { name: "Reading pane" })).toBeFocused();
  await button("Find in document").tap();
  await expect(page.getByRole("textbox", { name: "Find in document" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(button("Find in document")).toBeFocused();
  await button("Library").tap();
  const sidebar = page.getByRole("complementary", { name: "Document sidebar" });
  await expect(sidebar).toBeVisible();
  const rect = (await bar.boundingBox())!;
  expect((await sidebar.boundingBox())!.y).toBeGreaterThanOrEqual(rect.y + rect.height);
  await button("Reading settings").tap();
  await expect(sidebar).toBeHidden();
  await expect(page.locator(".sc-settings")).toBeVisible();
  await actions.tap();
  await expect(page.locator(".sc-settings")).toBeHidden();
  await expect(button("Remove bookmark")).toBeVisible();
  expect(await mock.documentWrites()).toEqual([]);
});
