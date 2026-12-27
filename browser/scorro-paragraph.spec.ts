import { expect, test, type Page } from "@playwright/test";

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const pane = (page: Page) => page.getByRole("region", { name: "Reading pane" });

test.beforeEach(async ({ page }) => {
  await page.goto("/playground/?sample=experts");
  await expect(page.locator(".scorro-reader")).toHaveAttribute("data-state", "ready");
  await page.evaluate(() => document.fonts.ready);
});

test("a paragraph action leaves prose intact and a second paragraph can answer the first", async ({ page }) => {
  const start = page.locator("article p").filter({ hasText: "Imagine a model" });
  const later = page.locator("article p").filter({ hasText: "Suppose two" });
  const select = button(page, "Select paragraph");
  const before = await start.innerHTML();
  await start.hover();
  await expect(select).toBeVisible();
  expect((await select.boundingBox())!.x + 44).toBeLessThanOrEqual((await start.boundingBox())!.x);
  await select.click();
  await expect(button(page, "Question")).toBeVisible();
  expect(await page.evaluate(() => getSelection()!.toString())).toBe(await start.textContent());
  expect(await start.innerHTML()).toBe(before);
  await button(page, "Question").click();
  await page.getByRole("textbox").fill("Does the token travel?");
  await button(page, "Keep question").click();
  await later.scrollIntoViewIfNeeded();
  await later.hover();
  await select.click();
  await button(page, "This answers…").click();
  await page.getByRole("button", { name: /Does the token travel/ }).click();
  await expect(later).toHaveClass(/question-mark/);
  await expect(later).toBeInViewport();
});

test("Find suspends the same paragraph control and restores it on dismissal", async ({ page }) => {
  const paragraph = page.locator("article p").filter({ hasText: "Imagine a model" });
  const control = page.locator(".sc-paragraph-action");
  await paragraph.hover();
  await expect(control).toBeVisible();
  const original = await control.elementHandle();
  await page.keyboard.press("Control+f");
  await expect(page.getByRole("textbox", { name: "Find in document" })).toBeFocused();
  await expect(control).toBeHidden();
  await expect(control).toBeDisabled();
  await page.mouse.move(0, 0);
  await paragraph.hover();
  await expect(control).toBeHidden();
  await page.keyboard.press("Escape");
  await expect(button(page, "Find in document")).toBeFocused();
  await page.mouse.move(0, 0);
  await paragraph.hover();
  await expect(control).toBeVisible();
  expect(await original!.evaluate(el => el.isConnected)).toBe(true);
  await control.click();
  await expect(button(page, "Highlight")).toBeVisible();
});

test("Shift+F10 focuses paragraph actions and Escape returns to reading", async ({ page }) => {
  await pane(page).focus();
  await page.keyboard.press("Shift+F10");
  await expect(button(page, "Highlight")).toBeFocused();
  expect(await page.evaluate(() => getSelection()!.toString())).toMatch(/^Imagine a model/);
  await page.keyboard.press("Escape");
  await expect(pane(page)).toBeFocused();
  await expect(button(page, "Highlight")).toHaveCount(0);
  const later = page.locator("article p").filter({ hasText: "Suppose two" });
  await later.scrollIntoViewIfNeeded();
  await later.evaluate(p => getSelection()!.collapse(p.firstChild, 6));
  await page.keyboard.press("Shift+F10");
  await expect(button(page, "Highlight")).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(button(page, "Question")).toBeFocused();
  expect(await page.evaluate(() => getSelection()!.toString())).toBe(await later.textContent());
  await page.keyboard.press("Enter");
  await expect(page.getByRole("textbox", { name: "Your question" })).toBeFocused();
  await expect(page.locator(".question-sheet blockquote")).toContainText("Suppose two");
});

test.describe("phone paragraph actions", () => {
  test.use({ hasTouch: true, viewport: { width: 390, height: 844 } });
  test("plain taps in the prose stay quiet, the gutter selects the paragraph", async ({ page }) => {
    const paragraph = page.locator("article p").filter({ hasText: "Imagine a model" });
    await paragraph.tap();
    expect(await page.evaluate(() => getSelection()!.isCollapsed)).toBe(true);
    const box = (await paragraph.boundingBox())!;
    await page.touchscreen.tap(Math.floor(box.x / 2), Math.floor(box.y + box.height / 2));
    await expect(button(page, "Highlight")).toBeVisible();
    await button(page, "Highlight").tap();
    await button(page, "Contents").tap();
    await expect(page.locator(".sc-excerpt")).toContainText("Imagine a model");
  });
});

test("a late resize keeps the paragraph action beside the paragraph under the pointer", async ({ page }) => {
  const start = page.locator("article p").filter({ hasText: "Imagine a model" });
  const action = button(page, "Select paragraph");
  await start.hover();
  await expect(action).toBeVisible();
  // A figure or font further down can resize the article after pointerover.
  await start.evaluate(async p => {
    const article = p.closest("article")!;
    article.style.minHeight = article.offsetHeight + 80 + "px";
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  });
  await expect(action).toBeVisible();
  await action.click();
  expect(await page.evaluate(() => getSelection()!.toString())).toBe(await start.textContent());
});

test("a queued scroll notification keeps the action until the reading pane moves", async ({ page }) => {
  const start = page.locator("article p").filter({ hasText: "Imagine a model" });
  const action = page.locator(".sc-paragraph-action");
  await start.hover();
  await expect(action).toBeVisible();
  await pane(page).evaluate(view => view.dispatchEvent(new Event("scroll")));
  await expect(action).toBeVisible();
  await pane(page).evaluate(view => { view.scrollTop += 12; });
  await expect(action).toBeHidden();
});
