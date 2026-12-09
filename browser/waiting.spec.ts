// Documents an agent on another machine handed over while Sidelit was away (SID-92): the host kept them, the app
// learns the list when the machine connects, says how many wait, and opens one only when the person chooses it.
import type { Page } from "@playwright/test";
import { BASE, editor, expect, tabButton, tabs, test, type Mock } from "./fixtures";
import type { MockConfig, MockWaiting } from "./mock";

const NOW = Math.floor(Date.now() / 1000);
const REPORT = "remote://arthur/home/me/reports/overnight.md";
const NOTES = "remote://arthur/home/me/notes.md";
const PLAN = "remote://arthur/home/me/reports/plan.md";
const REPORT_TEXT = "# Overnight report\n\nFirst finding.\n\nLast finding.\n";
// Newest first, as the host lists them.
const WAITING: MockWaiting[] = [
  { id: "a1", path: NOTES, at: NOW - 5 * 60, walk: false },
  { id: "b2", path: REPORT, at: NOW - 2 * 3600, walk: true, stops: [{ find: "Last finding", note: "Check this first." }] },
  { id: "c3", path: PLAN, at: NOW - 2 * 86400, walk: false },
];
const FILES = { [REPORT]: REPORT_TEXT, [NOTES]: "# Notes\n", [PLAN]: "# Plan\n" };
const REMEMBERED = { remoteMachines: JSON.stringify(["arthur"]) };
const REMOTE: MockConfig["remote"] = { machines: ["arthur", "zaphod"], files: FILES, waiting: { arthur: WAITING } };
const CONFIG: MockConfig = { ...BASE, remote: REMOTE, storage: REMEMBERED };

const footer = (page: Page) => page.getByRole("region", { name: "Status" });
const notice = (page: Page) => footer(page).getByRole("status").filter({ hasText: "waiting" });
const dialog = (page: Page) => page.getByRole("dialog", { name: /Open on/ });
const list = (page: Page) => dialog(page).getByRole("list", { name: "Documents waiting on arthur" });
const row = (page: Page, name: string) => list(page).getByRole("button", { name: new RegExp("^" + name.replace(".", "\\.")) });
const thereTab = (page: Page, name: string) => tabs(page).getByRole("button", { name: `${name} on arthur` });
const sidebar = (page: Page) => page.getByRole("complementary", { name: "Document sidebar" });
const sidebarWaiting = (page: Page) => sidebar(page).getByRole("region", { name: "Waiting" });
/** File → Open on Another Machine, then arthur: the dialog's list of documents waiting there. */
async function openArthur(page: Page, mock: Mock) {
  await mock.emit("menu-action", "remote");
  await dialog(page).getByRole("button", { name: /^arthur/ }).click();
  await expect(list(page)).toBeVisible();
}
/** Nothing opened or was taken without the person choosing it. */
async function nothingOpened(mock: Mock) {
  expect(await mock.calls("remote_take")).toEqual([]);
  expect(await mock.calls("remote_open")).toEqual([]);
}

test.use({ config: CONFIG });

test.afterEach(async ({ mock }) => {
  expect(await mock.localCallsWithRemote()).toEqual([]);
  expect(await mock.documentWrites()).toEqual([]);
});

test.describe("someone who never used another machine", () => {
  test.use({ config: { ...CONFIG, storage: {} } });
  test("sees nothing, even when a host there has documents waiting", async ({ page, mock }) => {
    await expect(editor(page)).toContainText("The first paragraph");
    expect((await mock.calls()).filter((call) => call.cmd.startsWith("remote_"))).toEqual([]);
    await expect(footer(page)).toHaveCount(0);
  });
});

test("a machine in use says how many wait, and nothing opens by itself", async ({ page, mock }) => {
  await expect(notice(page)).toHaveText(/3 documents from arthur are waiting\./);
  await page.waitForTimeout(300);
  await nothingOpened(mock);
  await expect(thereTab(page, "overnight.md")).toHaveCount(0);
  await expect(editor(page)).toContainText("The first paragraph");
});

test("Show switches the sidebar to arthur, newest first; choosing one opens it with its walkthrough and takes it off the list", async ({ page, mock }) => {
  const show = notice(page).getByRole("button", { name: "Show" });
  await show.focus();
  await page.keyboard.press("Enter");
  await expect(sidebar(page).locator(".machine-control")).toContainText("arthur");
  await expect(dialog(page)).toHaveCount(0);
  const rows = sidebarWaiting(page).getByRole("button");
  await expect(rows).toHaveCount(3);
  await expect(rows.nth(0)).toContainText("notes.md");
  await expect(rows.nth(0)).toContainText("/home/me · 5 minutes ago");
  await expect(rows.nth(1)).toContainText("/home/me/reports · 2 hours ago · Walkthrough");
  await expect(rows.nth(2)).toContainText("plan.md");
  // The list is why the person came: it has the focus, and the arrow keys move through it.
  await expect(rows.nth(0)).toBeFocused();
  // Seen: the notice has said what it had to.
  await expect(notice(page)).toHaveCount(0);
  await nothingOpened(mock);
  await page.keyboard.press("ArrowDown");
  await expect(rows.nth(1)).toBeFocused();
  await page.keyboard.press("Enter");
  expect((await mock.calls("remote_take")).map((call) => call.args)).toEqual([{ machine: "arthur", entry: "b2" }]);
  await expect(thereTab(page, "overnight.md")).toHaveAttribute("aria-current", "page");
  await expect(editor(page)).toContainText("First finding.");
  await expect(page.getByText("Stop 1 of 1")).toBeVisible();
  await expect(page.getByText("Check this first.")).toBeVisible();
  // Rust granted it when it was taken: no second question.
  expect(await mock.calls("remote_choose")).toEqual([]);
  await mock.emit("menu-action", "remote");
  await dialog(page).getByRole("button", { name: /^arthur/ }).click();
  await expect(list(page).locator("button.remote-row")).toHaveCount(2);
  await expect(row(page, "overnight.md")).toHaveCount(0);
  // The sidebar followed the document to arthur, where two still wait.
  await dialog(page).getByRole("button", { name: "Close" }).click();
  await expect(sidebarWaiting(page).getByRole("button")).toHaveCount(2);
});

test("each waiting document says Open, and the button opens it as choosing its row does", async ({ page, mock }) => {
  await openArthur(page, mock);
  await expect(list(page).getByRole("button", { name: /^Open / })).toHaveCount(3);
  await nothingOpened(mock);
  await list(page).getByRole("button", { name: "Open overnight.md" }).click();
  await expect(dialog(page)).toHaveCount(0);
  expect((await mock.calls("remote_take")).map((call) => call.args)).toEqual([{ machine: "arthur", entry: "b2" }]);
  await expect(thereTab(page, "overnight.md")).toHaveAttribute("aria-current", "page");
});

test("Dismiss takes one off; Dismiss All asks first, and Cancel keeps them", async ({ page, mock }) => {
  await openArthur(page, mock);
  await list(page).getByRole("button", { name: "Dismiss notes.md" }).click();
  await expect(list(page).locator("button.remote-row")).toHaveCount(2);
  expect((await mock.calls("remote_dismiss")).map((call) => call.args)).toEqual([{ machine: "arthur", entries: ["a1"] }]);

  await dialog(page).getByRole("button", { name: "Dismiss All…" }).click();
  const ask = page.getByRole("dialog", { name: "Dismiss all 2 documents waiting from arthur?" });
  await expect(ask).toContainText("The documents themselves are not changed.");
  await ask.getByRole("button", { name: "Cancel" }).click();
  await expect(list(page).locator("button.remote-row")).toHaveCount(2);
  expect(await mock.calls("remote_dismiss")).toHaveLength(1);

  await dialog(page).getByRole("button", { name: "Dismiss All…" }).click();
  await page.getByRole("dialog", { name: /Dismiss all 2/ }).getByRole("button", { name: "Dismiss All" }).click();
  await expect(dialog(page).getByRole("heading", { name: "Handed over while Sidelit was away" })).toHaveCount(0);
  expect((await mock.calls("remote_dismiss")).at(-1)?.args).toEqual({ machine: "arthur", entries: ["b2", "c3"] });
  await nothingOpened(mock);
  // The folders were not asked about while documents waited; they are one choice away.
  expect(await mock.calls("remote_choose")).toEqual([]);
  await dialog(page).getByRole("button", { name: "List the Folders" }).click();
  await expect(dialog(page).getByRole("list", { name: /Folders and documents in \/home\/me/ })).toBeVisible();
  await dialog(page).getByRole("button", { name: "Close" }).click();
  await expect(notice(page)).toHaveCount(0);
});

test("Show takes focus once: a sidebar hidden and shown again leaves it where the person is typing", async ({ page, mock }) => {
  await notice(page).getByRole("button", { name: "Show" }).click();
  await expect(sidebarWaiting(page).getByRole("button").nth(0)).toBeFocused();
  await tabButton(page, "plan.md").click();
  await mock.emit("menu-action", "mode-edit");
  await editor(page).click();
  await page.keyboard.type("x");
  await expect(editor(page)).toBeFocused();
  await mock.emit("menu-action", "sidebar");
  await expect(sidebar(page)).toHaveCount(0);
  await mock.emit("menu-action", "sidebar");
  await expect(sidebar(page)).toBeVisible();
  await page.waitForTimeout(200);
  await expect(editor(page)).toBeFocused();
});

test.describe("two machines, one chosen in the menu", () => {
  const zaphod: MockWaiting = { id: "z1", path: "remote://zaphod/home/me/z.md", at: NOW, walk: false };
  test.use({ config: { ...CONFIG, remote: { ...REMOTE, waiting: { arthur: WAITING, zaphod: [zaphod] } }, storage: { remoteMachines: JSON.stringify(["arthur", "zaphod"]) } } });
  test("marks only that machine's documents seen", async ({ page }) => {
    await expect(notice(page)).toHaveText(/4 documents from 2 machines are waiting\./);
    await sidebar(page).locator(".machine-control").click();
    await page.getByRole("dialog", { name: "Machines" }).getByRole("button", { name: /^arthur/ }).click();
    await expect(sidebarWaiting(page).getByRole("button")).toHaveCount(3);
    // zaphod's is still news; arthur's is on screen.
    await expect(notice(page)).toBeVisible();
    await sidebar(page).locator(".machine-control").click();
    await page.getByRole("dialog", { name: "Machines" }).getByRole("button", { name: /^zaphod/ }).click();
    await expect(sidebarWaiting(page).getByRole("button")).toHaveCount(1);
    await expect(notice(page)).toHaveCount(0);
  });
});

test("choosing the machine in the menu counts as seeing its list", async ({ page }) => {
  await expect(notice(page)).toBeVisible();
  await sidebar(page).locator(".machine-control").click();
  await page.getByRole("dialog", { name: "Machines" }).getByRole("button", { name: /^arthur/ }).click();
  await expect(sidebarWaiting(page).getByRole("button")).toHaveCount(3);
  await expect(notice(page)).toHaveCount(0);
});

test("closing the notice keeps it away until something new is handed over", async ({ page, mock }) => {
  await notice(page).getByRole("button", { name: "Dismiss" }).click();
  await expect(notice(page)).toHaveCount(0);
  // The same list again, as after a reconnect: nothing new, so nothing said.
  await mock.setWaiting("arthur", WAITING);
  await page.waitForTimeout(200);
  await expect(notice(page)).toHaveCount(0);
  const later: MockWaiting = { id: "d4", path: "remote://arthur/home/me/later.md", at: NOW, walk: false };
  await mock.setWaiting("arthur", [later, ...WAITING]);
  await expect(notice(page)).toHaveText(/4 documents from arthur are waiting\./);
  // Taken from another Mac: the list empties, and so does the notice.
  await mock.setWaiting("arthur", []);
  await expect(notice(page)).toHaveCount(0);
  await nothingOpened(mock);
});

test("a machine that goes away takes its list with it, and brings it back on return", async ({ page, mock }) => {
  await expect(notice(page)).toBeVisible();
  await mock.setRemote({ machine: "arthur", state: "notConnected", reason: "The connection to the Sidelit host was lost." });
  await expect(notice(page)).toHaveCount(0);
  await mock.setRemote({ machine: "arthur", state: "connected", version: "0.11.1" });
  await expect(notice(page)).toHaveText(/3 documents from arthur are waiting\./);
});

test.describe("two machines", () => {
  const zaphod: MockWaiting = { id: "z1", path: "remote://zaphod/home/me/z.md", at: NOW, walk: false };
  test.use({ config: { ...CONFIG, remote: { ...REMOTE, waiting: { arthur: WAITING, zaphod: [zaphod] } }, storage: { remoteMachines: JSON.stringify(["arthur", "zaphod"]) } } });
  test("are counted together; Show lists what waits on both, and the switcher counts each", async ({ page, mock }) => {
    await expect(notice(page)).toHaveText(/4 documents from 2 machines are waiting\./);
    await notice(page).getByRole("button", { name: "Show" }).click();
    await expect(sidebar(page).locator(".machine-control")).toContainText("All machines");
    const everywhere = sidebar(page).getByRole("region", { name: "Waiting on every machine" }).getByRole("button");
    await expect(everywhere).toHaveCount(4);
    await expect(everywhere.nth(0)).toContainText("z.md");
    await expect(everywhere.nth(0)).toBeFocused();
    // Every list the notice counted is on screen, so it has said what it had to.
    await expect(notice(page)).toHaveCount(0);
    await sidebar(page).locator(".machine-control").click();
    const menu = page.getByRole("dialog", { name: "Machines" });
    await expect(menu.getByRole("button", { name: /^arthur/ })).toContainText("3 waiting");
    await expect(menu.getByRole("button", { name: /^zaphod/ })).toContainText("1 waiting");
    await mock.emit("menu-action", "remote");
    await expect(dialog(page).getByRole("button", { name: /^arthur/ })).toContainText("Connected · 3 waiting");
  });
});

test.describe("an older host", () => {
  test.use({ config: { ...CONFIG, remote: { ...REMOTE, older: ["arthur"] } } });
  test("has no list, and nothing is said of one", async ({ page, mock }) => {
    await mock.waitForCall("remote_waiting");
    await page.waitForTimeout(200);
    await expect(footer(page)).toHaveCount(0);
    await mock.emit("menu-action", "remote");
    await expect(dialog(page).getByRole("button", { name: /^arthur/ })).toHaveText(/Connected$/);
    await dialog(page).getByRole("button", { name: /^arthur/ }).click();
    await expect(dialog(page).getByRole("list", { name: /Folders and documents/ })).toBeVisible();
    await expect(dialog(page).getByRole("heading", { name: "Handed over while Sidelit was away" })).toHaveCount(0);
  });
});

test.describe("the host not installed", () => {
  test.use({ config: { ...CONFIG, storage: {}, remote: { ...REMOTE, states: { arthur: { machine: "arthur", state: "notInstalled" } } } } });
  test("puts Copy and Try Again on one row, Copy first", async ({ page, mock }) => {
    await mock.emit("menu-action", "remote");
    await dialog(page).getByRole("button", { name: /^arthur/ }).click();
    const copy = await dialog(page).getByRole("button", { name: "Copy" }).boundingBox();
    const retry = await dialog(page).getByRole("button", { name: "Try Again" }).boundingBox();
    expect(copy && retry).toBeTruthy();
    expect(Math.abs(copy!.y - retry!.y)).toBeLessThan(2);
    expect(copy!.x).toBeLessThan(retry!.x);
  });
});
