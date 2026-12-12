// The machine switcher at the top of the sidebar (SID-102): which machine's documents the sidebar lists, following
// the active document, with each machine's state and what waits there in words, and the two choices kept on the
// device. Someone with one Mac sees nothing of it (remote.spec.ts, "someone who never connects…").
import type { Page } from "@playwright/test";
import { BASE, PLAN, editor, expect, tabButton, tabs, test, type Mock } from "./fixtures";
import type { MockConfig, MockWaiting } from "./mock";

const NOW = Math.floor(Date.now() / 1000);
const FINDINGS = "remote://arthur/home/me/findings.md";
const REPORT = "remote://arthur/home/me/import-report.md";
const LONG = "remote://arthur/home/me/reports/overnight.md";
const WAITING: MockWaiting[] = [
  { id: "a1", path: REPORT, at: NOW - 5 * 60, walk: false },
  { id: "b2", path: LONG, at: NOW - 2 * 3600, walk: true },
];
const SUMMARY: MockWaiting = { id: "c3", path: "remote://build/srv/ci/summary.md", at: NOW - 30 * 60, walk: false };
const REMOTE: MockConfig["remote"] = {
  machines: ["arthur", "zaphod", "build"],
  files: { [FINDINGS]: "# Findings\n\nThree things went wrong.\n", [REPORT]: "# Import report\n", [LONG]: "# Overnight\n", "remote://build/srv/ci/summary.md": "# CI\n" },
  waiting: { arthur: WAITING, build: [SUMMARY] },
  states: { zaphod: { machine: "zaphod", state: "notConnected", reason: "This Mac could not reach the Sidelit host." } },
};
const CONFIG: MockConfig = { ...BASE, remote: REMOTE, storage: { remoteMachines: JSON.stringify(["arthur", "zaphod", "build"]) } };

const sidebar = (page: Page) => page.getByRole("complementary", { name: "Document sidebar" });
const control = (page: Page) => sidebar(page).locator(".machine-control");
const menu = (page: Page) => page.getByRole("dialog", { name: "Machines" });
const section = (page: Page, name: string) => sidebar(page).getByRole("region", { name });
const findingsTab = (page: Page) => tabs(page).getByRole("button", { name: "findings.md on arthur" });

async function handOver(page: Page, mock: Mock) {
  await mock.fromHost("arthur", [{ path: FINDINGS, directory: false, source: false, stops: [], append: false }]);
  await tabButton(page, "findings.md").click();
  await expect(findingsTab(page)).toHaveAttribute("aria-current", "page");
  await expect(editor(page)).toContainText("Three things went wrong.");
}

test.use({ config: CONFIG });

test.afterEach(async ({ mock }) => {
  expect(await mock.localCallsWithRemote()).toEqual([]);
  expect(await mock.documentWrites()).toEqual([]);
});

test("the sidebar follows the active document between this Mac and arthur", async ({ page, mock }) => {
  await expect(control(page)).toContainText("This Mac");
  await expect(sidebar(page).locator(".workspace-heading")).toHaveCount(0);
  await handOver(page, mock);
  await expect(control(page)).toContainText("arthur");
  await expect(control(page)).toContainText("2 waiting");
  await expect(section(page, "Waiting").getByRole("button")).toHaveCount(2);
  await expect(section(page, "Waiting").getByRole("button").nth(0)).toContainText("import-report.md");
  await expect(section(page, "Open").getByRole("button", { name: "findings.md" })).toHaveAttribute("aria-current", "page");
  // This Mac's Changed view is not offered while the sidebar lists arthur.
  await expect(sidebar(page).getByRole("button", { name: "Changed" })).toHaveCount(0);
  // Nothing waiting was opened or taken by being listed.
  expect(await mock.calls("remote_take")).toEqual([]);
  await tabButton(page, "plan.md").click();
  await expect(control(page)).toContainText("This Mac");
  await expect(sidebar(page).getByRole("button", { name: "plan.md" })).toHaveAttribute("aria-current", "page");
  await findingsTab(page).click();
  await expect(control(page)).toContainText("arthur");
});

test("with Changed chosen, a machine without one marks Files pressed, and This Mac brings Changed back", async ({ page, mock }) => {
  const views = sidebar(page).getByRole("group", { name: "Sidebar view" });
  await views.getByRole("button", { name: "Changed" }).click();
  await expect(views.getByRole("button", { name: "Changed" })).toHaveAttribute("aria-pressed", "true");
  await handOver(page, mock);
  await expect(views.getByRole("button", { name: "Changed" })).toHaveCount(0);
  await expect(views.getByRole("button", { name: "Files" })).toHaveAttribute("aria-pressed", "true");
  await expect(section(page, "Waiting")).toBeVisible();
  await tabButton(page, "plan.md").click();
  await expect(views.getByRole("button", { name: "Changed" })).toHaveAttribute("aria-pressed", "true");
  await expect(views.getByRole("button", { name: "Files" })).toHaveAttribute("aria-pressed", "false");
});

test("this Mac's folder keeps its open folders through a switch to arthur and back, without listing them again", async ({ page, mock }) => {
  const docs = sidebar(page).getByRole("button", { name: "docs" });
  await docs.click();
  await expect(sidebar(page).getByRole("button", { name: "guide.md" })).toBeVisible();
  const listed = (await mock.calls("list_directory")).length;
  await control(page).click();
  await menu(page).getByRole("button", { name: /^arthur/ }).click();
  await expect(section(page, "Waiting")).toBeVisible();
  await expect(sidebar(page).getByRole("button", { name: "guide.md" })).toBeHidden();
  await control(page).click();
  await menu(page).getByRole("radio", { name: "All machines" }).click();
  await menu(page).getByRole("button", { name: /^This Mac/ }).click();
  await expect(sidebar(page).getByRole("button", { name: "guide.md" })).toBeVisible();
  await expect(docs).toHaveAttribute("aria-expanded", "true");
  expect((await mock.calls("list_directory")).length).toBe(listed);
});

test("Tab reaches arthur's rows, the arrows move through Waiting, Open, and Folder, and This Mac's stop comes back", async ({ page, mock }) => {
  await handOver(page, mock);
  // Its folder, granted in the dialog, so all three lists have rows.
  await mock.emit("menu-action", "remote");
  const dialog = page.getByRole("dialog", { name: /Open on/ });
  await dialog.getByRole("button", { name: /^arthur/ }).click();
  await dialog.getByRole("button", { name: "List the Folders" }).click();
  await expect(dialog.getByRole("list", { name: /Folders and documents in \/home\/me/ })).toBeVisible();
  await dialog.getByRole("button", { name: "Close" }).click();
  // A document on this Mac active, then arthur chosen in the menu: this Mac's tree is hidden, and must not hold the stop.
  await tabButton(page, "plan.md").click();
  await expect(control(page)).toContainText("This Mac");
  await control(page).click();
  await menu(page).getByRole("button", { name: /^arthur/ }).click();
  await expect(section(page, "Folder")).toContainText("/home/me");
  await control(page).focus();
  for (let i = 0; i < 6; i++) {
    await page.keyboard.press("Tab");
    if (await page.evaluate(() => document.activeElement?.classList.contains("tree-row"))) break;
  }
  const focused = () => page.evaluate(() => document.activeElement?.textContent ?? "");
  expect(await focused()).toContain("import-report.md");
  await page.keyboard.press("ArrowDown");
  expect(await focused()).toContain("overnight.md");
  await page.keyboard.press("ArrowDown");
  expect(await focused()).toContain("findings.md");
  await page.keyboard.press("ArrowDown");
  await expect(section(page, "Folder").locator(".tree-row:focus")).toHaveCount(1);
  await page.keyboard.press("End");
  await expect(section(page, "Folder").locator(".tree-row:focus")).toHaveCount(1);
  await expect(section(page, "Folder").locator(".tree-row:focus")).toBeVisible();
  // Back on This Mac, the stop is this Mac's open row again.
  await control(page).click();
  await menu(page).getByRole("button", { name: /^This Mac/ }).click();
  await expect(control(page)).toContainText("This Mac");
  await expect(sidebar(page).getByRole("button", { name: "plan.md" })).toHaveAttribute("tabindex", "0");
  await expect(sidebar(page).locator('.tree-row[tabindex="0"]')).toHaveCount(1);
});

test("choosing a document waiting takes it off arthur's list and opens it", async ({ page, mock }) => {
  await handOver(page, mock);
  await section(page, "Waiting").getByRole("button", { name: /^import-report\.md/ }).click();
  expect((await mock.calls("remote_take")).map((call) => call.args)).toEqual([{ machine: "arthur", entry: "a1" }]);
  await expect(tabs(page).getByRole("button", { name: "import-report.md on arthur" })).toHaveAttribute("aria-current", "page");
  await expect(section(page, "Waiting").getByRole("button")).toHaveCount(1);
  await expect(section(page, "Open").getByRole("button")).toHaveCount(2);
});

test("Control-M opens the menu: every machine's state and what waits, in words, and a failure keeps its Retry", async ({ page, mock }) => {
  await expect(control(page)).toBeVisible();
  await page.keyboard.press("Control+m");
  await expect(menu(page)).toBeVisible();
  const row = (name: string) => menu(page).getByRole("button", { name: new RegExp(`^${name}`) });
  await expect(row("This Mac")).toContainText("notes");
  await expect(row("This Mac")).toBeFocused();
  await expect(row("arthur")).toContainText("2 waiting");
  await expect(row("build")).toContainText("1 waiting");
  await expect(row("zaphod")).toContainText("Not reachable");
  await expect(menu(page)).toContainText("This Mac could not reach the Sidelit host.");
  // One Tab stop: the arrows move through the rows and the Retry under zaphod's.
  await page.keyboard.press("ArrowDown");
  await expect(row("arthur")).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  await expect(menu(page).getByRole("button", { name: "Retry zaphod" })).toBeFocused();
  const before = (await mock.calls("remote_connect")).length;
  await page.keyboard.press("Enter");
  await expect.poll(async () => (await mock.calls("remote_connect")).length).toBe(before + 1);
  expect((await mock.calls("remote_connect")).at(-1)?.args).toEqual({ machine: "zaphod" });
  await page.keyboard.press("Escape");
  await expect(menu(page)).toHaveCount(0);
  await expect(control(page)).toBeFocused();
  // Choosing a machine changes what the sidebar lists, and opens nothing.
  await control(page).click();
  await row("build").click();
  await expect(control(page)).toContainText("build");
  await expect(section(page, "Waiting").getByRole("button", { name: /^summary\.md/ })).toBeVisible();
  expect(await mock.calls("remote_take")).toEqual([]);
  expect(await mock.calls("remote_open")).toEqual([]);
});

test("Tab past the end of the menu closes it; a press inside keeps it open", async ({ page }) => {
  await control(page).click();
  await expect(menu(page)).toBeVisible();
  await menu(page).locator(".machine-section-label, .field-label").first().click();
  await expect(menu(page)).toBeVisible();
  await menu(page).getByRole("button", { name: "Connect a machine…" }).focus();
  await page.keyboard.press("Tab");
  await expect(menu(page)).toHaveCount(0);
  // Shift-Tab out of the control's open menu, back before it, closes it too.
  await control(page).click();
  await expect(menu(page)).toBeVisible();
  await control(page).focus();
  await page.keyboard.press("Shift+Tab");
  await expect(menu(page)).toHaveCount(0);
});

test("Help lists the machine key under a heading of its own", async ({ page, mock }) => {
  await expect(control(page)).toBeVisible();
  await mock.emit("menu-action", "shortcuts");
  const keys = page.getByRole("dialog", { name: "Keyboard shortcuts" });
  await expect(keys.getByRole("region", { name: "With another machine" })).toContainText("Open the machine menu");
  await expect(keys.getByRole("region", { name: "In an editor or a request" })).not.toContainText("machine");
});

test("the folder the person let Sidelit list there is listed under arthur, and only after Rust's confirmation", async ({ page, mock }) => {
  await control(page).click();
  await menu(page).getByRole("button", { name: /^arthur/ }).click();
  await expect(section(page, "Folder")).toHaveCount(0);
  await mock.emit("menu-action", "remote");
  const dialog = page.getByRole("dialog", { name: /Open on/ });
  await dialog.getByRole("button", { name: /^arthur/ }).click();
  await dialog.getByRole("button", { name: "List the Folders" }).click();
  await expect(dialog.getByRole("list", { name: /Folders and documents in \/home\/me/ })).toBeVisible();
  expect((await mock.calls("remote_choose")).map((call) => call.args)).toEqual([{ id: "remote://arthur/home/me", folder: true }]);
  await dialog.getByRole("button", { name: "Close" }).click();
  await expect(section(page, "Folder")).toContainText("/home/me");
  await section(page, "Folder").getByRole("button", { name: /^findings\.md/ }).click();
  await expect(findingsTab(page)).toHaveAttribute("aria-current", "page");
  // Granted with the folder: no second question.
  expect(await mock.calls("remote_choose")).toHaveLength(1);
});

test("a machine that goes away says so and keeps its open documents listed", async ({ page, mock }) => {
  await handOver(page, mock);
  await mock.setRemote({ machine: "arthur", state: "notConnected", reason: "The connection to the Sidelit host was lost." });
  await expect(control(page)).toContainText("Not reachable");
  await expect(sidebar(page)).toContainText("Not reachable: The connection to the Sidelit host was lost.");
  await expect(section(page, "Open").getByRole("button", { name: "findings.md" })).toBeVisible();
  // What waited there is still listed, greyed, its state in words, and cannot be chosen until arthur answers.
  const kept = section(page, "Waiting").getByRole("button");
  await expect(kept).toHaveCount(2);
  await expect(kept.nth(0)).toContainText("Not reachable · /home/me · 5 minutes ago");
  await expect(kept.nth(0)).toBeDisabled();
  await expect(kept.nth(0)).toHaveAttribute("title", /Not reachable: it can be opened when arthur answers again\./);
  // All machines lists it too, the same way.
  await control(page).click();
  await menu(page).getByRole("radio", { name: "All machines" }).click();
  await page.keyboard.press("Escape");
  const everywhere = section(page, "Waiting on every machine").getByRole("button");
  await expect(everywhere.filter({ hasText: "arthur · Not reachable" })).toHaveCount(2);
  await expect(everywhere.filter({ hasText: "build · 30 minutes ago" })).toBeEnabled();
  expect(await mock.calls("remote_take")).toEqual([]);
  // Back, it lists what its host gives now, and that can be chosen again.
  await mock.setWaiting("arthur", [WAITING[0]]);
  await mock.setRemote({ machine: "arthur", state: "connected", version: "0.12.13" });
  await expect(everywhere.filter({ hasText: "arthur" })).toHaveCount(1);
  await expect(everywhere.filter({ hasText: "arthur" })).toBeEnabled();
});

test("the menu opens on the machine shown, so Return at once keeps it", async ({ page, mock }) => {
  await handOver(page, mock);
  await expect(control(page)).toContainText("arthur");
  await page.keyboard.press("Control+m");
  await expect(menu(page)).toBeVisible();
  const row = menu(page).getByRole("button", { name: /^arthur/ });
  await expect(row).toBeFocused();
  await expect(row).toHaveAttribute("tabindex", "0");
  await expect(menu(page).locator('.machine-row[tabindex="0"]')).toHaveCount(1);
  await page.keyboard.press("Enter");
  await expect(menu(page)).toHaveCount(0);
  await expect(control(page)).toContainText("arthur");
  await expect(section(page, "Open")).toContainText("findings.md");
});

test("a machine forgotten under All machines leaves nothing of its list behind", async ({ page, mock }) => {
  await control(page).click();
  await menu(page).getByRole("radio", { name: "All machines" }).click();
  await page.keyboard.press("Escape");
  const rows = section(page, "Waiting on every machine").getByRole("button");
  await expect(rows).toHaveCount(3);
  await mock.emit("menu-action", "remote");
  const dialog = page.getByRole("dialog", { name: /Open on/ });
  await dialog.getByRole("button", { name: "Forget arthur" }).click();
  await expect.poll(async () => (await mock.calls("remote_disconnect")).length).toBe(1);
  await dialog.getByRole("button", { name: "Close" }).click();
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText("build · 30 minutes ago");
  await expect(section(page, "Waiting on every machine")).not.toContainText("arthur");
  await page.waitForTimeout(300);
  await expect(rows).toHaveCount(1);
});

test("All machines lists what waits everywhere first, newest first, and is remembered with a tint", async ({ page }) => {
  await control(page).click();
  await menu(page).getByRole("radio", { name: "All machines" }).click();
  await expect(control(page)).toContainText("All machines");
  const rows = section(page, "Waiting on every machine").getByRole("button");
  await expect(rows).toHaveCount(3);
  await expect(rows.nth(0)).toContainText("arthur · 5 minutes ago");
  await expect(rows.nth(1)).toContainText("build · 30 minutes ago");
  await expect(rows.nth(2)).toContainText("arthur · 2 hours ago");
  await expect(section(page, "Folder").getByRole("button", { name: "plan.md" })).toBeVisible();
  // A tint for the machine the sidebar shows.
  await menu(page).getByRole("button", { name: /^arthur/ }).click();
  await control(page).click();
  await menu(page).getByRole("radio", { name: "Teal" }).click();
  await expect(menu(page)).toContainText("Tint for arthur: Teal");
  await expect(control(page).locator(".machine-glyph")).toHaveAttribute("data-tint", "teal");
  await expect(rows.nth(0).locator(".machine-glyph")).toHaveAttribute("data-tint", "teal");
  expect(JSON.parse((await page.evaluate(() => localStorage.getItem("remoteMachineLooks")))!)).toEqual({ v: 1, tints: { arthur: "teal" }, shows: "all" });
  // The list of machines an older Sidelit reads is untouched.
  expect(JSON.parse((await page.evaluate(() => localStorage.getItem("remoteMachines")))!)).toEqual(["arthur", "zaphod", "build"]);
});

/** Counts contextmenu events the page did not cancel: the browser's own menu would open for each. */
async function watchNative(page: Page) {
  await page.evaluate(() => {
    (window as unknown as { native: number }).native = 0;
    addEventListener("contextmenu", (event) => { if (!event.defaultPrevented) (window as unknown as { native: number }).native++; });
  });
}
const nativeMenus = (page: Page) => page.evaluate(() => (window as unknown as { native: number }).native);
const contextMenu = (page: Page) => page.locator(".menu-popup[role=menu]");

test("a row from another machine has no Sidelit menu, and this Mac's rows keep Reveal in Finder under All machines", async ({ page, mock }) => {
  await watchNative(page);
  await handOver(page, mock);
  // arthur's rows: waiting, open, and greyed once it is away. The browser's own menu is left to them.
  const remoteRows = [
    section(page, "Waiting").getByRole("button", { name: /^import-report\.md/ }),
    section(page, "Open").getByRole("button", { name: "findings.md" }),
  ];
  for (const remoteRow of remoteRows) {
    await remoteRow.click({ button: "right" });
    await expect(contextMenu(page)).toHaveCount(0);
    await remoteRow.focus();
    await page.keyboard.press("Shift+F10");
    await expect(contextMenu(page)).toHaveCount(0);
  }
  // Each right-click, and each Shift-F10, which Chromium turns into one too, was left to the browser.
  expect(await nativeMenus(page)).toBe(4);
  // All machines: what waits everywhere has no menu either; this Mac's own folder, drawn under it, does.
  await control(page).click();
  await menu(page).getByRole("radio", { name: "All machines" }).click();
  await menu(page).getByRole("button", { name: /^This Mac/ }).click();
  const everywhere = section(page, "Waiting on every machine").getByRole("button");
  await everywhere.first().click({ button: "right" });
  await expect(contextMenu(page)).toHaveCount(0);
  await section(page, "Folder").getByRole("button", { name: "plan.md" }).click({ button: "right" });
  await contextMenu(page).getByRole("menuitem", { name: "Reveal in Finder" }).click();
  await expect.poll(() => mock.calls("reveal_in_finder")).toHaveLength(1);
  expect((await mock.calls("reveal_in_finder"))[0].args).toEqual({ path: PLAN });
  // Greyed rows of a machine that went away have none either.
  await mock.setRemote({ machine: "arthur", state: "notConnected", reason: "The connection to the Sidelit host was lost." });
  const greyed = everywhere.filter({ hasText: "arthur · Not reachable" }).first();
  await expect(greyed).toBeDisabled();
  await greyed.dispatchEvent("contextmenu");
  await expect(contextMenu(page)).toHaveCount(0);
  expect(await mock.calls("reveal_in_finder")).toHaveLength(1);
});

test.describe("a tinted machine", () => {
  test.use({ config: { ...CONFIG, storage: { ...CONFIG.storage, remoteMachineLooks: JSON.stringify({ v: 1, tints: { arthur: "purple" }, shows: "this" }) } } });
  test("marks its tab's label, and the palette lists each machine by name", async ({ page, mock }) => {
    await handOver(page, mock);
    await expect(findingsTab(page).locator(".tab-machine .machine-glyph")).toHaveAttribute("data-tint", "purple");
    await expect(tabButton(page, "plan.md").locator(".machine-glyph")).toHaveCount(0);
    await page.keyboard.press("Control+k");
    await page.keyboard.type("Show build in the Sidebar");
    await page.keyboard.press("Enter");
    await expect(control(page)).toContainText("build");
  });
});

test.describe("a machine connected but no longer remembered", () => {
  const EIGHT = ["arthur", "m2", "m3", "m4", "m5", "m6", "m7", "m8"];
  test.use({ config: { ...CONFIG, remote: { ...REMOTE, machines: [...EIGHT, "zaphod"], states: {} }, storage: { remoteMachines: JSON.stringify(EIGHT) } } });
  test("offers no tint, and says why", async ({ page, mock }) => {
    await expect(control(page)).toBeVisible();
    await mock.emit("menu-action", "remote");
    const dialog = page.getByRole("dialog", { name: /Open on/ });
    await dialog.getByRole("button", { name: /^zaphod/ }).click();
    await expect.poll(async () => JSON.parse((await page.evaluate(() => localStorage.getItem("remoteMachines")))!)).not.toContain("arthur");
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await control(page).click();
    await menu(page).getByRole("button", { name: /^arthur/ }).click();
    await control(page).click();
    await expect(menu(page)).toContainText("Sidelit remembers the last 8 machines you connected to and keeps a tint only for those. arthur is not among them now.");
    await expect(menu(page).getByRole("radiogroup", { name: /Tint for/ })).toHaveCount(0);
    await menu(page).getByRole("button", { name: /^zaphod/ }).click();
    await control(page).click();
    await expect(menu(page).getByRole("radiogroup", { name: /Tint for zaphod/ })).toBeVisible();
  });
});

test.describe("a newer Sidelit's choices", () => {
  const NEWER = JSON.stringify({ v: 2, tints: { arthur: "teal" }, shows: "all" });
  test.use({ config: { ...CONFIG, storage: { ...CONFIG.storage, remoteMachineLooks: NEWER } } });
  test("are left as they are, and the menu says so", async ({ page }) => {
    await control(page).click();
    await expect(menu(page)).toContainText("A newer Sidelit saved these choices.");
    await menu(page).getByRole("radio", { name: "All machines" }).click();
    expect(await page.evaluate(() => localStorage.getItem("remoteMachineLooks"))).toBe(NEWER);
  });
});

// The field to find a machine shows once the menu's list holds nine entries or more, This Mac among them.
const many = (count: number): MockConfig => {
  const names = ["arthur", "zaphod", "build", "ford", "trillian", "marvin", "eddie", "deep"].slice(0, count);
  return { ...BASE, remote: { machines: names, files: {} }, storage: { remoteMachines: JSON.stringify(names) } };
};

test.describe("with seven other machines, eight entries", () => {
  test.use({ config: many(7) });
  test("the menu has no field to find one", async ({ page }) => {
    await control(page).click();
    await expect(menu(page).locator(".machine-row")).toHaveCount(8);
    await expect(menu(page).getByRole("textbox", { name: "Find a machine" })).toHaveCount(0);
  });
});

test.describe("with eight other machines, nine entries", () => {
  test.use({ config: many(8) });
  test("the menu opens on a field that narrows the rows, and the keys still choose", async ({ page }) => {
    await control(page).click();
    const field = menu(page).getByRole("textbox", { name: "Find a machine" });
    await expect(field).toBeFocused();
    await expect(menu(page).locator(".machine-row")).toHaveCount(9);
    await field.fill("ar");
    // arthur, marvin: every word must be in the name.
    await expect(menu(page).locator(".machine-row")).toHaveCount(2);
    await field.fill("tri");
    await expect(menu(page).locator(".machine-row")).toHaveCount(1);
    await page.keyboard.press("ArrowDown");
    await expect(menu(page).getByRole("button", { name: /^trillian/ })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(menu(page)).toHaveCount(0);
    await expect(control(page)).toContainText("trillian");
    // Return in the field takes the first row left.
    await page.keyboard.press("Control+m");
    await expect(field).toBeFocused();
    await field.fill("mar");
    await page.keyboard.press("Enter");
    await expect(control(page)).toContainText("marvin");
  });
});

test("the Reveal menu closes when the sidebar turns to another machine, and focus stays where it can be seen", async ({ page, mock }) => {
  const row = sidebar(page).locator(".local-folder .tree-row", { hasText: "plan.md" });
  const visibleFocus = () => page.evaluate(() => {
    const at = document.activeElement as HTMLElement | null;
    return !!at && at !== document.body && !at.closest("[hidden]") && at.getClientRects().length > 0;
  });
  // A handoff from arthur leaves the menu alone. Choosing the same document turns the sidebar to it.
  await row.click({ button: "right" });
  await expect(contextMenu(page).getByRole("menuitem", { name: "Reveal in Finder" })).toBeFocused();
  const request = { path: FINDINGS, directory: false, source: false, stops: [], append: false };
  await mock.fromHost("arthur", [request]);
  await expect(findingsTab(page)).toBeVisible();
  await expect(control(page)).toContainText("This Mac");
  await expect(contextMenu(page).getByRole("menuitem", { name: "Reveal in Finder" })).toBeFocused();
  await mock.fromHost("arthur", [{ ...request, chosen: true }]);
  await expect(control(page)).toContainText("arthur");
  await expect(contextMenu(page)).toHaveCount(0);
  await expect(control(page)).toBeFocused();
  expect(await visibleFocus()).toBe(true);
  // Control-M chooses arthur from the menu while it is open on a row of this Mac.
  await control(page).click();
  await menu(page).getByRole("button", { name: /^This Mac/ }).click();
  await row.focus();
  await page.keyboard.press("Shift+F10");
  await expect(contextMenu(page).getByRole("menuitem", { name: "Reveal in Finder" })).toBeFocused();
  await page.keyboard.press("Control+m");
  await menu(page).getByRole("button", { name: /^arthur/ }).click();
  await expect(control(page)).toContainText("arthur");
  await expect(contextMenu(page)).toHaveCount(0);
  expect(await visibleFocus()).toBe(true);
  expect(await mock.calls("reveal_in_finder")).toHaveLength(0);
});
