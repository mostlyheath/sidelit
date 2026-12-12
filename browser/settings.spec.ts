// Sidelit → Settings… (SID-29): the preferences of the View menu, Notify When a Document Arrives, and recovery in
// one window of four sections (SID-109): General, Appearance, Fonts, and Updates, as a row along the top, the
// chosen one marked, and one panel below it. Each control changes what its menu item changes, through the same
// setter, and the menu's check marks follow.
import type { Page } from "@playwright/test";
import { BASE, editor, expect, modeButton, test, type Mock } from "./fixtures";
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
/** Chooses one of the four sections. General is where the window opens the first time; a section stays chosen while
 * the app runs, so a test that wants one says so. */
const section = async (page: Page, mock: Mock, name: string) => {
  await open(page, mock);
  await settings(page).getByRole("tab", { name }).click();
  await expect(settings(page).getByRole("tab", { name, selected: true })).toBeFocused();
};

test("opens on General from the menu action and from Command-comma, and Escape closes it and gives focus back", async ({ page, mock }) => {
  await open(page, mock);
  const d = settings(page);
  // The four sections, along the top, as a tablist.
  await expect(d.getByRole("tab")).toHaveText(["General", "Appearance", "Fonts", "Updates"]);
  await expect(d.getByRole("tab", { name: "General", selected: true })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(d).toHaveCount(0);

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

test("the section row is one Tab stop, and the arrow keys choose", async ({ page, mock }) => {
  await open(page, mock);
  const d = settings(page);
  const tabs = d.getByRole("tab");
  await expect(tabs.and(page.locator('[tabindex="0"]'))).toHaveCount(1);
  await expect(tabs.and(page.locator('[tabindex="-1"]'))).toHaveCount(3);

  // The arrow keys move focus, and choosing follows focus.
  await page.keyboard.press("ArrowRight");
  await expect(tabs.filter({ hasText: "Appearance" })).toBeFocused();
  await expect(tabs.filter({ hasText: "Appearance" })).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("ArrowRight");
  await expect(tabs.filter({ hasText: "Fonts" })).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("ArrowRight");
  await expect(tabs.filter({ hasText: "Updates" })).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("ArrowLeft");
  await expect(tabs.filter({ hasText: "Fonts" })).toHaveAttribute("aria-selected", "true");
  // Home and End reach the ends.
  await page.keyboard.press("End");
  await expect(tabs.filter({ hasText: "Updates" })).toBeFocused();
  await page.keyboard.press("Home");
  await expect(tabs.filter({ hasText: "General" })).toBeFocused();
  await expect(tabs.filter({ hasText: "General" })).toHaveAttribute("aria-selected", "true");

  // Tab goes from the chosen tab into its panel, and back out again.
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight");
  await expect(tabs.filter({ hasText: "Updates" })).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("Tab");
  await expect(d.getByRole("radio", { name: "Stable" })).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(tabs.filter({ hasText: "Updates" })).toBeFocused();
});

test("which section is open is remembered while the app runs, and the first time it opens on General", async ({ page, mock }) => {
  await open(page, mock);
  await expect(settings(page).getByRole("tab", { name: "General", selected: true })).toBeVisible();
  // A section stays chosen after the window closes.
  await settings(page).getByRole("tab", { name: "Fonts" }).click();
  await settings(page).getByRole("button", { name: "Close" }).click();
  await open(page, mock);
  await expect(settings(page).getByRole("tab", { name: "Fonts", selected: true })).toBeFocused();
  await expect(settings(page).getByRole("combobox", { name: "Interface font" })).toBeVisible();
  // It is a place in the app, not a preference: a restart opens General again.
  await page.reload();
  await open(page, mock);
  await expect(settings(page).getByRole("tab", { name: "General", selected: true })).toBeVisible();
});

test("Appearance and the two theme menus each keep one check, including while System changes", async ({ page, mock }) => {
  await page.setViewportSize({ width: 720, height: 480 });
  await page.emulateMedia({ colorScheme: "light" });
  await section(page, mock, "Appearance");
  const d = settings(page);
  const light = d.getByLabel("Light theme"), dark = d.getByLabel("Dark theme");
  const marks = async (mode: string, day: string, night: string) => {
    await expect.poll(async () => (await checked(mock)).filter(id => /^(appearance|theme)-/.test(id)).sort())
      .toEqual([`appearance-${mode}`, `theme-${day}`, `theme-${night}`].sort());
    await expect(d.getByRole("radiogroup", { name: "Appearance" }).getByRole("radio", { checked: true })).toHaveText(mode, { ignoreCase: true });
    await expect(light).toHaveValue(day);
    await expect(dark).toHaveValue(night);
    await expect(light).toBeEnabled();
    await expect(dark).toBeEnabled();
  };
  await marks("dark", "stillwater-light", "stillwater-deep");
  await expect(light.locator("option")).toHaveText(["Stillwater Light", "Fold Light"]);
  await expect(dark.locator("option")).toHaveText(["Stillwater Deep", "Stillwater", "Fold Dark"]);
  expect(await stored(page, "appearance")).toBeNull();
  expect(await stored(page, "themePreference")).toBeNull();
  await light.selectOption("light");
  expect(await root(page, "theme")).toBe("stillwater-deep");
  await dark.selectOption("stillwater");
  expect(await root(page, "theme")).toBe("stillwater");
  await d.getByRole("radio", { name: "System" }).click();
  await marks("system", "light", "stillwater");
  expect(await root(page, "theme")).toBe("light");
  await menu(mock, "theme-dark");
  await marks("system", "light", "dark");
  expect(await root(page, "theme")).toBe("light");
  const saved = await stored(page, "appearance");
  expect(JSON.parse(saved!)).toEqual({ v: 1, mode: "system", light: "light", dark: "dark", legacy: "system" });
  await page.emulateMedia({ colorScheme: "dark" });
  await expect.poll(() => root(page, "theme")).toBe("dark");
  await page.emulateMedia({ colorScheme: "light" });
  await expect.poll(() => root(page, "theme")).toBe("light");
  expect(await stored(page, "appearance")).toBe(saved);
  expect(await stored(page, "themePreference")).toBe("system");
  await menu(mock, "appearance-dark");
  await marks("dark", "light", "dark");
  expect(await root(page, "theme")).toBe("dark");
  await menu(mock, "theme-stillwater-light");
  await menu(mock, "appearance-light");
  await marks("light", "stillwater-light", "dark");
  expect(await stored(page, "themePreference")).toBe("stillwater-light");
  await menu(mock, "appearance-system");
  await marks("system", "stillwater-light", "dark");
  await page.reload();
  await section(page, mock, "Appearance");
  await marks("system", "stillwater-light", "dark");
  expect(await mock.documentWrites()).toEqual([]);
});

test.describe("a newer appearance", () => {
  const storage = { appearance: '{"v":2}', themePreference: "light" };
  test.use({ config: { ...BASE, storage } });
  test("changes last for this session only", async ({ page, mock }) => {
    await page.setViewportSize({ width: 720, height: 480 });
    await section(page, mock, "Appearance");
    const d = settings(page);
    await expect(d).toContainText("A newer Sidelit saved Appearance. Changes last until you quit.");
    expect(await d.locator(".settings-body").evaluate(el => el.scrollHeight - el.clientHeight)).toBe(0);
    await d.getByRole("radio", { name: "Light" }).click();
    await menu(mock, "theme-light");
    await expect.poll(() => root(page, "theme")).toBe("light");
    for (const [key, value] of Object.entries(storage)) expect(await stored(page, key)).toBe(value);
    expect(await mock.calls("remember_frame")).toEqual([]);
  });
});

test("text size and reading width change what their menu items change", async ({ page, mock }) => {
  await section(page, mock, "Fonts");
  const d = settings(page);
  await d.getByRole("button", { name: "Increase text size" }).click();
  await expect(d.getByLabel("Text size in pixels")).toHaveText("17px");
  expect(await stored(page, "fontSize")).toBe("17");
  expect(await page.evaluate(() => document.documentElement.style.getPropertyValue("--document-font-size"))).toBe("17px");
  await d.getByRole("button", { name: "Decrease text size" }).click();
  await d.getByRole("button", { name: "Decrease text size" }).click();
  expect(await stored(page, "fontSize")).toBe("15");

  await d.getByRole("tab", { name: "Appearance" }).click();
  await d.getByRole("radio", { name: "Full width" }).click();
  expect(await root(page, "readingWidth")).toBe("full");
  expect(await stored(page, "fullWidth")).toBe("true");
  await expect.poll(() => checked(mock)).toContain("full-width");
  await d.getByRole("radio", { name: "About 76 characters" }).click();
  expect(await root(page, "readingWidth")).toBe("capped");
  await expect.poll(() => checked(mock)).not.toContain("full-width");
});

const font = (page: Page, name: string) => page.evaluate(n => getComputedStyle(document.documentElement).getPropertyValue(n).trim(), name);

test("named fonts apply independently, update the open Source editor in place, and return after reload", async ({ page, mock }) => {
  expect(await mock.calls("system_fonts")).toHaveLength(0);
  await modeButton(page, "Source").click();
  const lines = page.locator(".monaco-editor .view-lines");
  await expect(lines).toHaveCSS("font-family", /Inconsolata/);
  const before = await lines.elementHandle();
  await section(page, mock, "Fonts");
  const d = settings(page);
  const ui = d.getByLabel("Interface font"), reading = d.getByLabel("Reading font"), code = d.getByLabel("Code font");
  const serif = `Printer's "Serif"`;
  for (const select of [ui, reading]) {
    await expect(select.locator("option")).toHaveText(["Sidelit (IBM Plex Sans)", "System (San Francisco)", "Georgia", "Menlo", serif]);
    await expect(select).toHaveValue("sidelit");
  }
  await expect(code.locator("option")).toHaveText(["Sidelit (Inconsolata)", "System (SF Mono)", "Menlo"]);
  await reading.selectOption({ label: "Georgia" });
  expect(await font(page, "--font-prose")).toContain('"Georgia"');
  expect(await font(page, "--font-ui")).toContain("IBM Plex Sans");
  await ui.selectOption({ label: serif });
  expect(await font(page, "--font-ui")).toContain(String.raw`"Printer's \"Serif\""`);
  await expect.poll(() => checked(mock)).not.toContain("font-plex");
  await code.selectOption("system");
  expect(await font(page, "--font-mono")).toBe('ui-monospace, "SF Mono", Menlo, monospace');
  await expect(lines).toHaveCSS("font-family", /^ui-monospace/);
  await code.selectOption({ label: "Menlo" });
  expect(await font(page, "--font-mono")).toContain('"Menlo"');
  await expect(lines).toHaveCSS("font-family", /^"?Menlo/);
  expect(await before!.evaluate(el => el.isConnected)).toBe(true);
  expect(await mock.calls("system_fonts")).toHaveLength(1);
  expect(await mock.documentWrites()).toEqual([]);

  await page.reload();
  await expect(editor(page).locator("p").first()).toHaveCSS("font-family", /^"?Georgia/);
  await expect(page.locator("html")).toHaveCSS("font-family", /Printer's/);
  expect(await font(page, "--font-mono")).toContain('"Menlo"');
  await section(page, mock, "Fonts");
  await expect(ui.locator("option:checked")).toHaveText(serif);
  await expect(reading.locator("option:checked")).toHaveText("Georgia");
  await expect(code.locator("option:checked")).toHaveText("Menlo");
  expect(await mock.calls("system_fonts")).toHaveLength(1);
  await menu(mock, "font-plex");
  await expect(ui).toHaveValue("sidelit");
  expect(await stored(page, "interfaceFont")).toBe("plex");
});

test.describe("a missing family and a newer choice", () => {
  const missing = JSON.stringify({ v: 1, choice: { family: "Georgia" } });
  const newer = JSON.stringify({ v: 2, choice: "system" });
  test.use({ config: { ...BASE, hold: ["system_fonts"], storage: { codeFont: missing, readingFont: newer } } });
  test("the first paint can finish before the list and Code accepts only fixed-pitch families", async ({ page, mock }) => {
    await expect(editor(page)).toBeVisible();
    await mock.waitForCall("system_fonts", 1);
    // Before the list, the saved family is tried (CSS falls back) and the select still names it.
    expect(await font(page, "--font-mono")).toContain('"Georgia"');
    await section(page, mock, "Fonts");
    await expect(settings(page).getByLabel("Code font").locator("option:checked")).toHaveText("Georgia");
    await mock.release("system_fonts");
    const d = settings(page);
    await expect(d.getByText("Georgia is not installed, so Sidelit's font is used.")).toBeVisible();
    expect(await font(page, "--font-mono")).toContain("Inconsolata");
    expect(await stored(page, "codeFont")).toBe(missing);
    await expect(d.getByText(/A newer Sidelit saved/)).toBeVisible();
    await d.getByLabel("Reading font").selectOption("system");
    expect(await font(page, "--font-prose")).toContain("-apple-system");
    expect(await stored(page, "readingFont")).toBe(newer);
    expect(await mock.calls("system_fonts")).toHaveLength(1);
  });
});

test.describe("no installed families", () => {
  const saved = JSON.stringify({ v: 1, choice: { family: "Book Antiqua" } });
  test.use({ config: { ...BASE, fonts: { version: 1, families: [], fixed: [] }, storage: { uiFont: saved } } });
  test("keeps the missing choice and offers only Sidelit and System", async ({ page, mock }) => {
    await section(page, mock, "Fonts");
    const d = settings(page);
    await expect(d.getByText("Book Antiqua is not installed, so Sidelit's font is used.")).toBeVisible();
    await expect(d.getByLabel("Interface font").locator("option")).toHaveText([/^Sidelit /, /^System /, "Book Antiqua (not installed)"]);
    for (const name of ["Reading font", "Code font"])
      await expect(d.getByLabel(name).locator("option")).toHaveText([/^Sidelit /, /^System /]);
    expect(await font(page, "--font-ui")).toContain("IBM Plex Sans");
    expect(await stored(page, "uiFont")).toBe(saved);
    // Choosing Sidelit's own font forgets the missing family.
    await d.getByLabel("Interface font").selectOption("sidelit");
    await expect(d.getByText(/Book Antiqua is not installed/)).toHaveCount(0);
    expect(JSON.parse((await stored(page, "uiFont"))!)).toEqual({ v: 1, choice: "sidelit" });
  });
});

test("the interface font is in Fonts, and changes what View → Interface Font changes", async ({ page, mock }) => {
  await section(page, mock, "Fonts");
  const d = settings(page);
  await d.getByLabel("Interface font").selectOption("system");
  expect(await font(page, "--font-ui")).toContain("-apple-system");
  expect(await stored(page, "interfaceFont")).toBe("system");
  await expect.poll(() => checked(mock)).toContain("font-system");
  await expect(d.getByLabel("Interface font")).toHaveValue("system");
});

test("the six Show switches, in Appearance, and Notify, in General, change what View → Show and the Sidelit menu change", async ({ page, mock }) => {
  await section(page, mock, "Appearance");
  const d = settings(page);
  for (const s of SWITCHES) {
    await expect(d.getByRole("checkbox", { name: s.label, exact: true })).not.toBeChecked();
    await d.getByRole("checkbox", { name: s.label, exact: true }).check();
    await expect.poll(() => checked(mock)).toContain(switchId(s.name));
  }
  expect(JSON.parse((await stored(page, "shown"))!)).toEqual(Object.fromEntries(SWITCHES.map((s) => [s.name, true])));
  await d.getByRole("checkbox", { name: "Status Bar" }).uncheck();
  await expect.poll(() => checked(mock)).not.toContain("show-status-bar");

  await section(page, mock, "General");
  const told = async () => (await mock.calls("set_notify")).map((call) => call.args);
  await expect(d.getByRole("checkbox", { name: "Notify When a Document Arrives" })).toBeChecked();
  await d.getByRole("checkbox", { name: "Notify When a Document Arrives" }).uncheck();
  await expect.poll(told).toEqual([{ on: true }, { on: false }]);
  expect(await stored(page, "notifyArrivals")).toBe("false");
  await expect.poll(() => checked(mock)).not.toContain("notify");
});

test("the Blinking caret switch stops the rich editor's caret and Monaco's, is saved, and a restart keeps it", async ({ page, mock }) => {
  await section(page, mock, "Appearance");
  const d = settings(page);
  const caret = d.getByRole("checkbox", { name: "Blinking caret" });
  await expect(caret).toBeChecked();
  await caret.uncheck();
  expect(await stored(page, "caretBlink")).toBe("false");
  expect(await root(page, "caretBlink")).toBe("solid");

  // The rich editor: Crepe draws the caret itself, and the switch stops its animation.
  await d.getByRole("button", { name: "Close" }).click();
  await page.getByRole("group", { name: "Read, Edit, or Source" }).getByRole("button", { name: "Edit", exact: true }).click();
  await page.locator(".rich-editor .ProseMirror").getByText("The first paragraph says").click();
  const drawn = page.locator(".rich-editor .ProseMirror.virtual-cursor-enabled .prosemirror-virtual-cursor");
  await expect(drawn).toBeVisible();
  await expect.poll(async () => drawn.evaluate((el) => getComputedStyle(el).animationName)).toBe("none");

  // Monaco: its caret blinks by hiding itself about every half second; off, it never does.
  const caretHidden = async () => {
    for (let i = 0; i < 15; i++) {
      if (await page.evaluate(() => {
        const c = document.querySelector(".monaco-editor .cursors-layer .cursor");
        return !!c && getComputedStyle(c).visibility === "hidden";
      })) return true;
      await page.waitForTimeout(120);
    }
    return false;
  };
  await page.getByRole("group", { name: "Read, Edit, or Source" }).getByRole("button", { name: "Source", exact: true }).click();
  await page.locator(".monaco-editor .view-lines").first().click({ position: { x: 40, y: 12 } });
  await expect(page.locator(".monaco-editor .cursors-layer .cursor").first()).toBeVisible();
  expect(await caretHidden()).toBe(false);

  // Back on: the same editors take the option, through updateOptions, not new ones.
  await menu(mock, "settings");
  await settings(page).getByRole("tab", { name: "Appearance" }).click();
  await settings(page).getByRole("checkbox", { name: "Blinking caret" }).check();
  expect(await stored(page, "caretBlink")).toBe("true");
  await settings(page).getByRole("button", { name: "Close" }).click();
  await page.locator(".monaco-editor .view-lines").first().click({ position: { x: 40, y: 12 } });
  expect(await caretHidden()).toBe(true);
  await page.getByRole("group", { name: "Read, Edit, or Source" }).getByRole("button", { name: "Edit", exact: true }).click();
  await page.locator(".rich-editor .ProseMirror").getByText("The first paragraph says").click();
  await expect.poll(async () => drawn.evaluate((el) => getComputedStyle(el).animationName)).toContain("blink");

  // A restart keeps the choice; off is kept too, and a fresh page reads it back.
  await menu(mock, "settings");
  await settings(page).getByRole("checkbox", { name: "Blinking caret" }).uncheck();
  expect(await stored(page, "caretBlink")).toBe("false");
  await settings(page).getByRole("button", { name: "Close" }).click();
  await page.reload();
  expect(await root(page, "caretBlink")).toBe("solid");
  await open(page, mock);
  // The fresh page opens on General, and the saved choice shows again in Appearance.
  await settings(page).getByRole("tab", { name: "Appearance" }).click();
  await expect(settings(page).getByRole("tab", { name: "Appearance", selected: true })).toBeVisible();
  await expect(settings(page).getByRole("checkbox", { name: "Blinking caret" })).not.toBeChecked();
});

test("a value changed by the menu shows in the open dialog", async ({ page, mock }) => {
  await open(page, mock);
  const d = settings(page);
  await menu(mock, "theme-light");
  await d.getByRole("tab", { name: "Appearance" }).click();
  await expect(d.getByLabel("Light theme")).toHaveValue("light");
  await menu(mock, "font-system");
  await d.getByRole("tab", { name: "Fonts" }).click();
  await expect(d.getByLabel("Interface font")).toHaveValue("system");
  await menu(mock, "size-up");
  await expect(d.getByLabel("Text size in pixels")).toHaveText("17px");
  await d.getByRole("tab", { name: "Appearance" }).click();
  await menu(mock, "full-width");
  await expect(d.getByRole("radio", { name: "Full width" })).toHaveAttribute("aria-checked", "true");
  await menu(mock, "show-status-bar");
  await expect(d.getByRole("checkbox", { name: "Status Bar" })).toBeChecked();
  await menu(mock, "notify");
  await d.getByRole("tab", { name: "General" }).click();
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
  await d.getByRole("tab", { name: "Appearance" }).click();
  await d.getByRole("radio", { name: "Light" }).click();
  await d.getByRole("tab", { name: "Fonts" }).click();
  await d.getByRole("button", { name: "Increase text size" }).click();
  await d.getByRole("tab", { name: "Appearance" }).click();
  await d.getByRole("radio", { name: "Full width" }).click();
  await d.getByRole("checkbox", { name: "Request Details" }).check();
  await d.getByRole("button", { name: "Close" }).click();
  expect(await mock.calls("save_document")).toEqual([]);
  expect(await mock.calls("save_session")).toEqual([]);
});

test("no section scrolls, at the widths a tiled window takes on a 32-inch display", async ({ page, mock }) => {
  // DESIGN.md, Layout: 752 (a quarter), 1003 (a third), 1504 (a half); the height at the app's minimum.
  for (const width of [720, 752, 1003, 1504]) {
    await page.setViewportSize({ width, height: 480 });
    await open(page, mock);
    const height = await settings(page).evaluate(el => el.clientHeight);
    for (const name of ["General", "Appearance", "Fonts", "Updates"]) {
      await settings(page).getByRole("tab", { name }).click();
      // The window keeps one size, the tallest section's, and the body holds it without scrolling.
      expect(await settings(page).evaluate(el => el.clientHeight)).toBe(height);
      await expect.poll(async () => settings(page).locator(".settings-body")
        .evaluate((el) => el.scrollHeight - el.clientHeight)).toBe(0);
    }
    await settings(page).getByRole("button", { name: "Close" }).click();
  }
});

test.describe("recovery", () => {
  test.use({ config: { ...BASE, recovery: "on" } });
  test("is said in words in General, and turning it off goes through Session & Recovery, which asks with its one button", async ({ page, mock }) => {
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