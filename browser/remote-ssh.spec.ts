// A machine added over SSH (SID-33): added in the dialog with Rust's own question, listed beside Rex's with its route,
// opened from like any other, and forgotten. The window names only a destination Rust listed; Rust runs ssh.
import type { Page } from "@playwright/test";
import { BASE, editor, expect, test, type Mock } from "./fixtures";
import type { MockConfig } from "./mock";

const REPORT = "remote://me@box/srv/report.md";
const REMOTE: MockConfig["remote"] = { machines: ["arthur"], root: "/srv", files: { [REPORT]: "# Report on the server\n\nFound overnight.\n" } };

const dialog = (page: Page) => page.getByRole("dialog");
const menu = (mock: Mock, action: string) => mock.emit("menu-action", action);

test.use({ config: { ...BASE, remote: REMOTE } });

// However it goes, no local command is ever asked about a remote identity, and nothing is written there.
test.afterEach(async ({ mock }) => {
  expect(await mock.localCallsWithRemote()).toEqual([]);
  expect(await mock.documentWrites()).toEqual([]);
});

async function add(page: Page, destination: string) {
  await dialog(page).getByRole("button", { name: "Add a Machine over SSH…" }).click();
  const field = dialog(page).getByRole("textbox", { name: "Machine, as you give it to ssh" });
  await expect(field).toBeFocused();
  await field.fill(destination);
  await field.press("Enter");
}

test("adds a machine, opens a report from it, and forgets it", async ({ page, mock }) => {
  await menu(mock, "remote");
  await expect(dialog(page).getByRole("button", { name: /^arthur/ })).toBeVisible();
  await add(page, "  me@box ");
  // Rust asked the one question and remembered the destination; the dialog goes straight to the machine.
  expect((await mock.calls("remote_ssh_add")).map((call) => call.args)).toEqual([{ destination: "me@box" }]);
  await expect(dialog(page).getByText("Open on me@box")).toBeVisible();
  // The folder there is asked about once, in Rust's own dialog, then listed.
  const list = dialog(page).getByRole("list", { name: /Folders and documents in \/srv/ });
  await expect(list.getByRole("button", { name: /^report\.md/ })).toBeVisible();
  expect((await mock.calls("remote_connect")).at(-1)?.args).toEqual({ machine: "me@box" });
  expect((await mock.calls("remote_choose")).map((call) => call.args)).toEqual([{ id: "remote://me@box/srv", folder: true }]);
  await list.getByRole("button", { name: /^report\.md/ }).click();
  await expect(dialog(page)).toHaveCount(0);
  await expect(page.getByRole("button", { name: "report.md on me@box" })).toHaveAttribute("aria-current", "page");
  await expect(editor(page)).toContainText("Found overnight.");

  // Listed beside Rex's machines, marked with its route.
  await menu(mock, "remote");
  const machines = dialog(page).getByRole("list", { name: "Machines" });
  await expect(machines.getByRole("button", { name: /^arthur/ })).toContainText("Not connected");
  await expect(machines.getByRole("button", { name: /^me@box/ })).toContainText("Over SSH · Connected");
  await expect(machines.getByRole("button", { name: /^arthur/ })).not.toContainText("Over SSH");

  // Forgetting asks Rust to remember it no more and ends the link.
  await dialog(page).getByRole("button", { name: "Forget me@box" }).click();
  await expect(machines.getByRole("button", { name: /^me@box/ })).toHaveCount(0);
  expect((await mock.calls("remote_ssh_forget")).map((call) => call.args)).toEqual([{ machine: "me@box" }]);
  expect((await mock.calls("remote_disconnect")).map((call) => call.args)).toEqual([{ machine: "me@box" }]);
});

test("Rust's refusals are shown as they are, and nothing is added", async ({ page, mock }) => {
  await menu(mock, "remote");
  // A name Rex lists is Rex's.
  await add(page, "Arthur");
  await expect(dialog(page).getByRole("alert")).toContainText("Rex already reaches that machine.");
  // A name ssh would read as an option is held back in the window; Rust checks every name again (cargo tests).
  await dialog(page).getByRole("textbox", { name: "Machine, as you give it to ssh" }).fill("-oProxyCommand=x");
  await expect(dialog(page).getByRole("button", { name: "Add…" })).toHaveAttribute("aria-disabled", "true");
  await dialog(page).getByRole("button", { name: "Add…" }).click({ force: true });
  expect((await mock.calls("remote_ssh_add")).map((call) => call.args)).toEqual([{ destination: "Arthur" }]);
});

test.describe("the person says no", () => {
  test.use({ config: { ...BASE, remote: { ...REMOTE, decline: true } } });
  test("nothing is remembered, and nothing runs", async ({ page, mock }) => {
    await menu(mock, "remote");
    await add(page, "me@box");
    await expect(dialog(page).getByRole("textbox", { name: "Machine, as you give it to ssh" })).toBeVisible();
    expect((await mock.calls("remote_ssh_add")).map((call) => call.args)).toEqual([{ destination: "me@box" }]);
    expect(await mock.calls("remote_connect")).toEqual([]);
    await expect(dialog(page).getByRole("button", { name: /^me@box/ })).toHaveCount(0);
  });
});

test.describe("a machine added before", () => {
  test.use({ config: { ...BASE, remote: { ...REMOTE, ssh: ["me@box", "arthur"] }, storage: { remoteMachines: JSON.stringify(["me@box"]) } } });
  test("is reconnected at start, marked in the switcher, and Rex wins a label it lists too", async ({ page, mock }) => {
    await expect(editor(page)).toContainText("The first paragraph");
    expect((await mock.waitForCall("remote_connect")).map((call) => call.args)).toEqual([{ machine: "me@box" }]);
    await menu(mock, "remote");
    const machines = dialog(page).getByRole("list", { name: "Machines" });
    await expect(machines.getByRole("button", { name: /^me@box/ })).toContainText("Over SSH");
    await expect(machines.getByRole("button", { name: /^arthur/ })).not.toContainText("Over SSH");
    await expect(dialog(page).getByText("Rex also lists arthur, so Sidelit reaches it through Rex.")).toBeVisible();
    await dialog(page).getByRole("button", { name: "Close" }).click();
    await page.locator(".machine-control").click();
    await expect(page.locator(".machine-row", { hasText: "me@box" })).toHaveAttribute("title", /me@box, reached over SSH/);
  });
});

test.describe("optional Rex integration", () => {
  const remembered = ["arthur", "me@box"];
  test.use({ config: { ...BASE, remote: { ...REMOTE, ssh: ["me@box"] }, storage: { remoteMachines: JSON.stringify(remembered) } } });
  test("the next launch uses only approved SSH machines and turning Rex back on restores discovery", async ({ page, mock }) => {
    const toggle = page.getByRole("checkbox", { name: "Use Rex when available" });
    const openMachines = async () => {
      await menu(mock, "remote");
      await expect(dialog(page).getByRole("button", { name: /^me@box/ })).toContainText("Over SSH");
    };
    const arthur = dialog(page).getByRole("button", { name: /^arthur/ });
    await menu(mock, "settings");
    await expect(toggle).toBeChecked();
    await toggle.uncheck();
    await expect(dialog(page).getByText(/Quit and reopen Sidelit to turn Rex off/)).toBeVisible();
    await page.keyboard.press("Escape");
    await openMachines();
    await expect(arthur).toBeVisible();
    await page.reload();
    await expect(editor(page)).toBeVisible();
    await openMachines();
    await expect(arthur).toHaveCount(0);
    expect((await mock.calls("remote_connect")).map(c => c.args)).toEqual([{ machine: "me@box" }]);
    expect(await page.evaluate(() => localStorage.getItem("remoteMachines"))).toBe(JSON.stringify(remembered));
    await page.keyboard.press("Escape");
    await menu(mock, "settings");
    await expect(toggle).toBeEnabled();
    await expect(toggle).not.toBeChecked();
    await toggle.check();
    await expect(dialog(page).getByText(/Quit and reopen Sidelit to turn Rex on/)).toBeVisible();
    await page.reload();
    await expect(editor(page)).toBeVisible();
    await openMachines();
    await expect(arthur).toBeVisible();
    expect((await mock.calls("remote_connect")).map(c => c.args)).toEqual(remembered.map(machine => ({ machine })));
    expect(await mock.calls("remote_ssh_add")).toEqual([]);
  });
});

test.describe("no Rex on this Mac", () => {
  test.use({ config: { ...BASE, remote: { ...REMOTE, rex: false, ssh: ["me@box"] } } });
  test("an added machine is the whole list, and Rex is not mentioned as missing", async ({ page, mock }) => {
    await menu(mock, "remote");
    await expect(dialog(page).getByRole("button", { name: /^me@box/ })).toContainText("Over SSH");
    await expect(dialog(page).getByText(/could not find Rex/)).toHaveCount(0);
  });
});
