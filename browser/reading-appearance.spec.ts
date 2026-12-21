import { BASE, expect, PLAN, PLAN_TEXT, test } from "./fixtures";
import { checkContrast, prepare } from "./views/checks";

test.use({ editorFirst: false });
const arrival = { path: PLAN, directory: false, source: false, stops: [], append: false, chosen: true };

// Opposing preferences expose any menu that inherits the editor's colors.
for (const theme of ["paper", "white", "dusk", "deep"]) {
  const dark = theme === "dusk" || theme === "deep";
  test.describe(theme, () => {
    test.use({ config: { ...BASE, open: [], remote: { machines: ["arthur"], files: {} }, storage: {
      remoteMachines: JSON.stringify(["arthur"]),
      themePreference: dark ? "stillwater-light" : "stillwater-deep",
      scorroAppearance: JSON.stringify({ v: 1, theme }),
    } } });

    test("Home, Library and reading dialogs follow the paper", async ({ page, mock }) => {
      const app = page.locator(".app");
      await expect(app).toHaveAttribute("data-paper", theme);
      await expect(app).toHaveCSS("color-scheme", dark ? "dark" : "light");
      await prepare(page);
      const dialog = page.locator("dialog.prompt[open]");
      const settings = async () => {
        await mock.emit("menu-action", "settings");
        await expect(dialog).toBeVisible();
        return dialog.evaluate(el => getComputedStyle(el).backgroundColor);
      };
      const homePanel = await settings();
      await page.keyboard.press("Escape");
      await mock.queue([arrival]);
      await expect(page.locator(".scorro-reader")).toHaveAttribute("data-state", "ready");
      await page.getByRole("button", { name: "Document actions" }).click();
      await expect(page.locator(".reading-actions")).toHaveCSS("background-color", homePanel);
      await page.keyboard.press("Escape");
      for (const command of ["palette", "settings", "shortcuts", "remote"]) {
        await mock.emit("menu-action", command);
        await expect(dialog).toHaveCSS("background-color", homePanel);
        await expect(dialog).toHaveCSS("color-scheme", dark ? "dark" : "light");
        if (command === "settings") await dialog.getByRole("tab", { name: "Appearance" }).click();
        expect(await checkContrast(page), command).toEqual([]);
        await page.keyboard.press("Escape");
        await expect(dialog).toHaveCount(0);
      }
      await page.getByRole("button", { name: "Library" }).click();
      const buttons = page.locator(".sidebar-views button:visible");
      await expect(buttons.first()).toBeVisible();
      const rows = await buttons.evaluateAll(items => items.map(item => item.getBoundingClientRect().top));
      expect(rows.length).toBeGreaterThan(1);
      expect(rows[0]).toBe(rows[1]);
      await page.locator(".machine-control").click();
      await expect(page.getByRole("dialog", { name: "Machines" })).toHaveCSS("background-color", homePanel);
      expect(await checkContrast(page), "machine switcher").toEqual([]);
      await page.keyboard.press("Escape");
      await page.locator(".sidebar .tree-row").filter({ hasText: "plan.md" }).first().click({ button: "right" });
      await expect(page.locator(".context-menu")).toHaveCSS("background-color", homePanel);
      expect(await mock.documentWrites()).toEqual([]);
    });
  });
}

test.describe("reading preferences", () => {
  test.use({ config: { ...BASE, files: { [PLAN]: PLAN_TEXT.repeat(20) } } });
  test("Settings and Aa share a paper without replacing the reading pane or the editor theme", async ({ page, mock }) => {
    const pane = page.locator(".sc-scroll");
    await expect(page.locator(".scorro-reader")).toHaveAttribute("data-state", "ready");
    const original = await pane.elementHandle();
    await pane.evaluate(el => { el.scrollTop = 600; });
    const editorTheme = await page.locator("html").getAttribute("data-theme");
    await mock.emit("menu-action", "settings");
    const dialog = page.locator(".settings-dialog");
    await dialog.getByRole("tab", { name: "Appearance" }).click();
    await dialog.getByRole("button", { name: "Dusk" }).click();
    await expect(dialog).toHaveCSS("color-scheme", "dark");
    await page.keyboard.press("Escape");
    await expect(page.locator(".scorro-reader")).toHaveAttribute("data-paper", "dusk");
    expect(await original!.evaluate(el => el.isConnected && el.scrollTop)).toBe(600);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByRole("button", { name: "Reading settings" }).click();
    await expect(page.getByRole("button", { name: "Dusk", pressed: true })).toBeVisible();
    const spacing = page.locator(".sc-value").filter({ hasText: "0.89 em" });
    expect(await spacing.evaluate(el => el.clientHeight)).toBeLessThan(28);
    await page.getByRole("button", { name: "White" }).click();
    await page.keyboard.press("Escape");
    await mock.emit("menu-action", "settings");
    await dialog.getByRole("tab", { name: "Appearance" }).click();
    await expect(dialog.getByRole("button", { name: "White", pressed: true })).toBeVisible();
    await expect(dialog).toHaveCSS("color-scheme", "light");
    expect(await page.locator("html").getAttribute("data-theme")).toEqual(editorTheme);
    expect(await mock.documentWrites()).toEqual([]);
  });
});
