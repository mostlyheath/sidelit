// Sidelit → Settings… (SID-29): the preferences of the View menu, Notify When a Document Arrives, and recovery in one
// dialog. Each control changes what its menu item changes, through the same setter, and the menu's check marks follow.
import type { Page } from "@playwright/test";
import { BASE, expect, test, type Mock } from "./fixtures";
import { SWITCHES, switchId } from "../src/shown";

const settings = (page: Page) => page.getByRole("dialog", { name: "Settings" });
const menu = (mock: Mock, action: string) => mock.emit("menu-action", action);
const checked = async (mock: Mock) => ((await mock.calls("set_menu_state")).at(-1)?.args.state as { checked: string[] }).checked;
const stored = (page: Page, key: string) => page.evaluate((k) => localStorage.getItem(k), key);
const root = (page: Page, name: string) => page.evaluate((n) => document.documentElement.dataset[n], name);
const open = async (page: Page, mock: Mock) => {
  await expect(page.locator(".app")).not.toHaveAttribute("inert", "");
  await menu(mock, "settings");
  await expect(settings(page)).toBeVisible();
};

test("opens from the menu action and from Command-comma, and Escape closes it and gives focus back", async ({ page, mock }) => {
  await open(page, mock);
  await expect(settings(page).getByRole("heading", { level: 3 })).toHaveText(["Appearance", "Show", "Arrivals", "Updates", "Recovery"]);
  await page.keyboard.press("Escape");
  await expect(settings(page)).toHaveCount(0);

  const button = page.getByRole("button", { name: "Request", exact: true });
  await button.focus();
  await page.keyboard.press("Control+,");
  await expect(settings(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(settings(page)).toHaveCount(0);
  await expect(button).toBeFocused();

  // Close does the same.
  await page.keyboard.press("Control+,");
  await settings(page).getByRole("button", { name: "Close" }).click();
  await expect(settings(page)).toHaveCount(0);
  await expect(button).toBeFocused();
});

test("theme, interface font, text size, and reading width change what their menu items change", async ({ page, mock }) => {
  await open(page, mock);
  const d = settings(page);
  await expect(d.getByLabel("Theme")).toHaveValue("stillwater-deep");
  expect(await d.getByLabel("Theme").locator("option").allTextContents()).toEqual(["System", "Stillwater Deep", "Stillwater Light", "Stillwater", "Fold Dark", "Fold Light"]);

  await d.getByLabel("Theme").selectOption("stillwater-light");
  expect(await root(page, "theme")).toBe("stillwater-light");
  expect(await stored(page, "themePreference")).toBe("stillwater-light");
  await expect.poll(() => checked(mock)).toContain("theme-stillwater-light");
  expect(await checked(mock)).not.toContain("theme-stillwater-deep");
  await d.getByLabel("Theme").selectOption("system");
  await expect.poll(() => checked(mock)).toContain("theme-system");

  await d.getByRole("radio", { name: "System" }).click();
  expect(await root(page, "interfaceFont")).toBe("system");
  expect(await stored(page, "interfaceFont")).toBe("system");
  await expect.poll(() => checked(mock)).toContain("font-system");
  await expect(d.getByRole("radio", { name: "System" })).toHaveAttribute("aria-checked", "true");

  await d.getByRole("button", { name: "Increase text size" }).click();
  await expect(d.getByLabel("Text size in pixels")).toHaveText("17px");
  expect(await stored(page, "fontSize")).toBe("17");
  expect(await page.evaluate(() => document.documentElement.style.getPropertyValue("--document-font-size"))).toBe("17px");
  await d.getByRole("button", { name: "Decrease text size" }).click();
  await d.getByRole("button", { name: "Decrease text size" }).click();
  expect(await stored(page, "fontSize")).toBe("15");

  await d.getByRole("radio", { name: "Full width" }).click();
  expect(await root(page, "readingWidth")).toBe("full");
  expect(await stored(page, "fullWidth")).toBe("true");
  await expect.poll(() => checked(mock)).toContain("full-width");
  await d.getByRole("radio", { name: "About 76 characters" }).click();
  expect(await root(page, "readingWidth")).toBe("capped");
  await expect.poll(() => checked(mock)).not.toContain("full-width");
});

test("the six Show switches and Notify change what View → Show and the Sidelit menu change", async ({ page, mock }) => {
  await open(page, mock);
  const d = settings(page);
  await expect(d.getByRole("checkbox")).toHaveCount(SWITCHES.length + 1);
  for (const s of SWITCHES) {
    await expect(d.getByRole("checkbox", { name: s.label, exact: true })).not.toBeChecked();
    await d.getByRole("checkbox", { name: s.label, exact: true }).check();
    await expect.poll(() => checked(mock)).toContain(switchId(s.name));
  }
  expect(JSON.parse((await stored(page, "shown"))!)).toEqual(Object.fromEntries(SWITCHES.map((s) => [s.name, true])));
  await d.getByRole("checkbox", { name: "Status Bar" }).uncheck();
  await expect.poll(() => checked(mock)).not.toContain("show-status-bar");

  const told = async () => (await mock.calls("set_notify")).map((call) => call.args);
  await expect(d.getByRole("checkbox", { name: "Notify When a Document Arrives" })).toBeChecked();
  await d.getByRole("checkbox", { name: "Notify When a Document Arrives" }).uncheck();
  await expect.poll(told).toEqual([{ on: true }, { on: false }]);
  expect(await stored(page, "notifyArrivals")).toBe("false");
  await expect.poll(() => checked(mock)).not.toContain("notify");
});

test("a value changed by the menu shows in the open dialog", async ({ page, mock }) => {
  await open(page, mock);
  const d = settings(page);
  await menu(mock, "theme-light");
  await expect(d.getByLabel("Theme")).toHaveValue("light");
  await menu(mock, "font-system");
  await expect(d.getByRole("radio", { name: "System" })).toHaveAttribute("aria-checked", "true");
  await menu(mock, "size-up");
  await expect(d.getByLabel("Text size in pixels")).toHaveText("17px");
  await menu(mock, "full-width");
  await expect(d.getByRole("radio", { name: "Full width" })).toHaveAttribute("aria-checked", "true");
  await menu(mock, "show-status-bar");
  await expect(d.getByRole("checkbox", { name: "Status Bar" })).toBeChecked();
  await menu(mock, "notify");
  await expect(d.getByRole("checkbox", { name: "Notify When a Document Arrives" })).not.toBeChecked();
  // The native menu keeps those items on while the dialog is open, and the rest off.
  const state = (await mock.calls("set_menu_state")).at(-1)!.args.state as { disabled: string[] };
  expect(state.disabled).not.toContain("theme-light");
  expect(state.disabled).not.toContain("notify");
  expect(state.disabled).toContain("save");
  // Another action still waits behind the dialog.
  await menu(mock, "session");
  await expect(page.getByRole("dialog", { name: "Session & Recovery" })).toHaveCount(0);
});

test("changing a setting changes no document and no editor", async ({ page, mock }) => {
  await open(page, mock);
  const d = settings(page);
  await d.getByLabel("Theme").selectOption("stillwater-light");
  await d.getByRole("button", { name: "Increase text size" }).click();
  await d.getByRole("radio", { name: "Full width" }).click();
  await d.getByRole("checkbox", { name: "Request Details" }).check();
  await d.getByRole("button", { name: "Close" }).click();
  expect(await mock.calls("save_document")).toEqual([]);
  expect(await mock.calls("save_session")).toEqual([]);
});

test.describe("recovery", () => {
  test.use({ config: { ...BASE, recovery: "on" } });
  test("is said in words, and turning it off goes through Session & Recovery, which asks with its one button", async ({ page, mock }) => {
    // A copy with recovery on offers a restore only when a session is saved; none is, so startup finishes.
    await open(page, mock);
    const d = settings(page);
    await expect(d.getByText("Recovery is on.", { exact: true })).toBeVisible();
    await d.getByRole("button", { name: "Session & Recovery…" }).click();
    await expect(settings(page)).toHaveCount(0);
    const session = page.getByRole("dialog", { name: "Session & Recovery" });
    await expect(session).toContainText("Recovery is on");
    // Nothing was turned off by reaching it.
    expect(await mock.calls("set_recovery")).toEqual([]);
    await session.getByRole("button", { name: "Turn off and delete saved session" }).click();
    await expect(session).toContainText("Recovery is off");
    expect((await mock.calls("set_recovery")).map((c) => c.args)).toEqual([{ enabled: false }]);
    await session.getByRole("button", { name: "Close" }).click();
    await menu(mock, "settings");
    await expect(settings(page).getByText("Recovery is off.", { exact: true })).toBeVisible();
  });
});
