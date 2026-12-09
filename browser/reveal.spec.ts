// Reveal in Finder: a right-click, or Shift-F10, on a file or folder row in the sidebar opens Sidelit's own menu with
// that one item, and choosing it asks Rust to show the file (src/Sidebar.tsx, ContextMenu in src/Menu.tsx). The
// browser's own menu is held back on those rows only.
import type { Page } from "@playwright/test";
import { BASE, IDEAS, PLAN, ROOT, expect, test, type Mock } from "./fixtures";

const GUIDE = `${ROOT}/docs/guide.md`;
const sidebar = (page: Page) => page.getByRole("complementary", { name: "Document sidebar" });
const row = (page: Page, name: string | RegExp) => sidebar(page).getByRole("button", { name, exact: typeof name === "string" ? true : undefined });
const contextMenu = (page: Page) => page.locator(".menu-popup[role=menu]");

/**
 * What the app asked of the backend from `since` on, by command, leaving out event listeners and the Changed list's
 * own refresh, a read on a short timer that can land at any moment.
 */
async function asked(mock: Mock, since: number) {
  return (await mock.calls()).slice(since).map((call) => call.cmd)
    .filter((cmd) => !cmd.startsWith("plugin:event") && cmd !== "git_status");
}

/** Holds a contextmenu event the page did not cancel, as the browser's own menu would open for it. */
async function watchNative(page: Page) {
  await page.evaluate(() => {
    (window as unknown as { native: number }).native = 0;
    addEventListener("contextmenu", (event) => { if (!event.defaultPrevented) (window as unknown as { native: number }).native++; });
  });
}
const nativeMenus = (page: Page) => page.evaluate(() => (window as unknown as { native: number }).native);

test("a right-click on a file row opens one item, and choosing it reveals that file and writes nothing", async ({ page, mock }) => {
  await watchNative(page);
  await row(page, "ideas.md").click({ button: "right" });
  const menu = contextMenu(page);
  await expect(menu).toBeVisible();
  await expect(menu.getByRole("menuitem")).toHaveText(["Reveal in Finder"]);
  await expect(menu.getByRole("menuitem", { name: "Reveal in Finder" })).toBeFocused();
  expect(await nativeMenus(page)).toBe(0);
  const since = (await mock.calls()).length;
  await menu.getByRole("menuitem", { name: "Reveal in Finder" }).click();
  await expect(menu).toHaveCount(0);
  await expect.poll(() => mock.calls("reveal_in_finder")).toHaveLength(1);
  expect((await mock.calls("reveal_in_finder"))[0].args).toEqual({ path: IDEAS });
  expect(await asked(mock, since)).toEqual(["reveal_in_finder"]);
  expect(await mock.documentWrites()).toEqual([]);
  expect(await mock.writes()).toEqual([]);
  // Focus is back on the row the menu was for, and the open document stays the one it was.
  await expect(row(page, "ideas.md")).toBeFocused();
  await expect(row(page, "plan.md")).toHaveAttribute("aria-current", "page");
});

test("a folder row has the same menu, for the folder", async ({ page, mock }) => {
  await row(page, "docs").click({ button: "right" });
  await contextMenu(page).getByRole("menuitem", { name: "Reveal in Finder" }).click();
  await expect.poll(() => mock.calls("reveal_in_finder")).toHaveLength(1);
  expect((await mock.calls("reveal_in_finder"))[0].args).toEqual({ path: `${ROOT}/docs` });
  // The right-click neither opened nor closed the folder.
  await expect(row(page, "docs")).toHaveAttribute("aria-expanded", "false");
});

test.describe("the Changed list", () => {
  test.use({ config: { ...BASE, git: [{ path: PLAN, status: "modified" }, { path: GUIDE, status: "added" }] } });

  test("a changed file's row has the menu too", async ({ page, mock }) => {
    await sidebar(page).getByRole("group", { name: "Sidebar view" }).getByRole("button", { name: "Changed 2" }).click();
    await row(page, /docs\/guide\.md/).click({ button: "right" });
    await contextMenu(page).getByRole("menuitem", { name: "Reveal in Finder" }).click();
    await expect.poll(() => mock.calls("reveal_in_finder")).toHaveLength(1);
    expect((await mock.calls("reveal_in_finder"))[0].args).toEqual({ path: GUIDE });
    expect(await mock.documentWrites()).toEqual([]);
  });
});

test("Shift-F10 on a focused row opens the menu at the row; Enter chooses; Escape closes and gives focus back", async ({ page, mock }) => {
  await row(page, "ideas.md").focus();
  await page.keyboard.press("Shift+F10");
  const menu = contextMenu(page);
  await expect(menu).toBeVisible();
  const at = (await row(page, "ideas.md").boundingBox())!;
  const box = (await menu.boundingBox())!;
  expect(box.y).toBeGreaterThanOrEqual(at.y + at.height - 1);
  expect(box.x).toBeGreaterThanOrEqual(at.x);
  await expect(menu.getByRole("menuitem", { name: "Reveal in Finder" })).toBeFocused();
  // The arrows stay on the one item.
  await page.keyboard.press("ArrowDown");
  await expect(menu.getByRole("menuitem", { name: "Reveal in Finder" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
  await expect(row(page, "ideas.md")).toBeFocused();
  expect(await mock.calls("reveal_in_finder")).toEqual([]);
  // The menu key does the same, and Enter chooses the item.
  await page.keyboard.press("ContextMenu");
  await expect(menu).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(menu).toHaveCount(0);
  await expect.poll(() => mock.calls("reveal_in_finder")).toHaveLength(1);
  expect((await mock.calls("reveal_in_finder"))[0].args).toEqual({ path: IDEAS });
  await expect(row(page, "ideas.md")).toBeFocused();
  // Escape on the menu reached only the menu: the document is still open and nothing else closed.
  await expect(row(page, "plan.md")).toHaveAttribute("aria-current", "page");
});

test("a click elsewhere closes the menu and chooses nothing", async ({ page, mock }) => {
  await row(page, "ideas.md").click({ button: "right" });
  await expect(contextMenu(page)).toBeVisible();
  await page.locator(".workspace-heading").click();
  await expect(contextMenu(page)).toHaveCount(0);
  expect(await mock.calls("reveal_in_finder")).toEqual([]);
  // A right-click on another row moves the menu to that row (one above: the menu opens below the pointer).
  await row(page, "ideas.md").click({ button: "right" });
  await row(page, "docs").click({ button: "right" });
  await expect(contextMenu(page)).toHaveCount(1);
  await contextMenu(page).getByRole("menuitem").click();
  await expect.poll(() => mock.calls("reveal_in_finder")).toHaveLength(1);
  expect((await mock.calls("reveal_in_finder"))[0].args).toEqual({ path: `${ROOT}/docs` });
});

test("a right-click anywhere but a file or folder row opens no Sidelit menu and keeps the browser's", async ({ page }) => {
  await watchNative(page);
  for (const target of [page.locator(".workspace-heading"), sidebar(page).getByRole("group", { name: "Sidebar view" }), page.locator(".rich-editor .ProseMirror"), page.locator("header.toolbar")]) {
    await target.click({ button: "right" });
    await expect(contextMenu(page)).toHaveCount(0);
  }
  expect(await nativeMenus(page)).toBe(4);
  // Nor on the Outline's rows.
  await sidebar(page).getByRole("group", { name: "Sidebar view" }).getByRole("button", { name: "Outline", exact: true }).click();
  await sidebar(page).getByRole("button", { name: "Plan" }).click({ button: "right" });
  await expect(contextMenu(page)).toHaveCount(0);
});

test.describe("near the window's edges", () => {
  test.use({ viewport: { width: 900, height: 480 } });

  test("the menu stays inside the window", async ({ page }) => {
    const size = page.viewportSize()!;
    for (const [x, y] of [[size.width - 3, size.height - 3], [size.width - 3, 3], [3, size.height - 3]]) {
      // Dispatched on the row, at a point at the window's edge, as a right-click there would come.
      await row(page, "ideas.md").dispatchEvent("contextmenu", { clientX: x, clientY: y, bubbles: true, cancelable: true });
      const box = (await contextMenu(page).boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.y).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(size.width);
      expect(box.y + box.height).toBeLessThanOrEqual(size.height);
      await page.keyboard.press("Escape");
      await expect(contextMenu(page)).toHaveCount(0);
    }
  });
});

test.describe("when the system cannot show it", () => {
  test.use({ config: { ...BASE, revealError: "Reveal in Finder works only on a Mac." } });

  test("the window says so in its usual place, without the file's path", async ({ page, mock }) => {
    await row(page, "ideas.md").click({ button: "right" });
    await contextMenu(page).getByRole("menuitem", { name: "Reveal in Finder" }).click();
    await expect(page.getByText("Reveal in Finder works only on a Mac.")).toBeVisible();
    await expect(page.getByText(IDEAS)).toHaveCount(0);
    expect(await mock.calls("log_error")).toEqual([]);
  });
});
