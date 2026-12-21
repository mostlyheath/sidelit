// The Updates section of Settings (SID-108, in a window of four sections, SID-109): Stable or Nightly, saved by
// Rust, a nightly build on Stable told why no update was found, and a button that runs Sidelit → Check for
// Updates…. Changing the channel does not check for updates by itself.
import type { Page } from "@playwright/test";
import { BASE, editor, expect, modeButton, test, typeAtEnd, type Mock } from "./fixtures";

const settings = (page: Page) => page.getByRole("dialog", { name: "Settings" });
const menu = (mock: Mock, action: string) => mock.emit("menu-action", action);
const notice = (page: Page) => page.getByRole("region", { name: "Status" }).getByRole("status");
const CHANNEL_WORDS = "Stable offers tested releases. Nightly includes the latest changes and may have problems.";
const NIGHTLY_WORDS = "You have a nightly build. Stable will update you when its next release is newer.";

// The app checks for updates at startup. Wait until that check finished, so a manual one cannot be swallowed by the
// guard that holds one check at a time.
async function awaitStartupCheck(mock: Mock) {
  await expect.poll(async () => (await mock.calls("check_update")).filter((call) => call.result !== undefined).length).toBeGreaterThanOrEqual(1);
}

async function open(page: Page, mock: Mock) {
  await menu(mock, "settings");
  await expect(settings(page)).toBeVisible();
  await settings(page).getByRole("tab", { name: "Updates" }).click();
  await expect(settings(page).getByRole("tab", { name: "Updates", selected: true })).toBeFocused();
}

test("shows the channel, saves the choice, and Check for Updates… runs the menu's action", async ({ page, mock }) => {
  await awaitStartupCheck(mock);
  await open(page, mock);
  const d = settings(page);
  await expect(d.getByRole("tab", { name: "Updates", selected: true })).toBeVisible();
  await expect(d.getByText(CHANNEL_WORDS)).toBeVisible();
  await expect(d.getByRole("heading", { name: "Sidelit 0.0.0" })).toBeVisible();
  const segments = d.getByRole("radiogroup", { name: "Channel" });
  await expect(segments.getByRole("radio", { name: "Stable" })).toHaveAttribute("aria-checked", "true");
  await expect(segments.getByRole("radio", { name: "Nightly" })).toHaveAttribute("aria-checked", "false");

  await segments.getByRole("radio", { name: "Nightly" }).click();
  const saved = await mock.waitForCall("set_update_channel");
  expect(saved).toHaveLength(1);
  expect(saved[0].args).toEqual({ channel: "nightly" });
  await expect(segments.getByRole("radio", { name: "Nightly" })).toHaveAttribute("aria-checked", "true");

  // The change alone checks nothing; only a check passes the channel.
  expect((await mock.calls("check_update"))[0].args).toEqual({ channel: "stable" });

  // The button runs the same action as Sidelit → Check for Updates…, which stays live behind this dialog.
  await d.getByRole("button", { name: "Check for Updates…" }).click();
  const checks = await mock.waitForCall("check_update", 2);
  expect(checks[1].args).toEqual({ channel: "nightly" });
  await expect(notice(page)).toContainText("Sidelit is up to date.");
  await expect(d.getByRole("status")).toHaveText("Sidelit is up to date.");
  await segments.getByRole("radio", { name: "Stable" }).click();
  await expect(d.getByRole("status")).toBeEmpty();
  await segments.getByRole("radio", { name: "Nightly" }).click();
  await expect(d.getByRole("status")).toHaveText("Sidelit is up to date.");

  await d.getByRole("button", { name: "Close" }).click();
  await expect(settings(page)).toHaveCount(0);
  await menu(mock, "updates");
  const again = await mock.waitForCall("check_update", 3);
  expect(again[2].args).toEqual({ channel: "nightly" });
});

test.describe("a nightly build", () => {
  test.use({ config: { ...BASE, update: { version: "0.12.31-nightly.20261212" } } });
  test("on Stable is told why no update was found", async ({ page, mock }) => {
    await awaitStartupCheck(mock);
    // The startup check sets no notice; a manual one says the words.
    await menu(mock, "updates");
    await expect(notice(page)).toContainText(NIGHTLY_WORDS);
    await expect(notice(page)).not.toContainText("Sidelit is up to date.");
  });
});

test.describe("a nightly build on Nightly", () => {
  test.use({ config: { ...BASE, update: { version: "0.12.31-nightly.20261212", channel: "nightly" } } });
  test("is up to date", async ({ page, mock }) => {
    await awaitStartupCheck(mock);
    await menu(mock, "updates");
    await expect(notice(page)).toContainText("Sidelit is up to date.");
    expect((await mock.calls("check_update"))[0].args).toEqual({ channel: "nightly" });
  });
});

test.describe("a Nightly replaced while the app was open", () => {
  const older = "1.0.5-nightly.20261217";
  const newer = "1.0.5-nightly.20261220";
  test.use({ config: { ...BASE, update: { channel: "nightly", nightlies: [older, newer, newer] } } });

  test("requires fresh consent before asking about a dirty draft", async ({ page, mock }) => {
    await expect(notice(page)).toContainText(older);
    await modeButton(page, "Edit").click();
    await typeAtEnd(page, editor(page).getByText("The first paragraph"), " Keep this draft.");
    const install = page.getByRole("button", { name: "Install & Restart" });
    const save = page.getByText("Save changes to plan.md?");
    await install.click();
    await expect(notice(page)).toContainText(newer);
    await expect(save).toHaveCount(0);
    await install.click();
    await expect(save).toBeVisible();
    await expect(page.getByRole("button", { name: "Cancel", exact: true })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(save).toHaveCount(0);
    await expect(editor(page)).toContainText("Keep this draft.");
    expect(await mock.calls("check_update")).toHaveLength(3);
    expect(await mock.documentWrites()).toEqual([]);
    expect(await mock.calls("install_update")).toEqual([]);
    expect(await mock.calls("restart_after_update")).toEqual([]);
  });

  test("withdraws a stale offer when the refreshed feed has no update", async ({ page, mock }) => {
    await expect(notice(page)).toContainText(older);
    await open(page, mock);
    await settings(page).getByRole("radio", { name: "Stable" }).click();
    await expect(settings(page).getByRole("radio", { name: "Stable" })).toHaveAttribute("aria-checked", "true");
    await settings(page).getByRole("button", { name: "Close" }).click();
    const install = page.getByRole("button", { name: "Install & Restart" });
    await install.click();
    await expect(install).toHaveCount(0);
    await expect(notice(page)).toContainText("Sidelit is up to date.");
    expect((await mock.calls("check_update")).at(-1)?.args).toEqual({ channel: "stable" });
    expect(await mock.calls("install_update")).toEqual([]);
  });
});

test.describe("a newer Sidelit's choice", () => {
  test.use({ config: { ...BASE, update: { newer: 2 } } });
  test("is left alone and said, and Stable is checked", async ({ page, mock }) => {
    await awaitStartupCheck(mock);
    expect((await mock.calls("check_update"))[0].args).toEqual({ channel: "stable" });
    await open(page, mock);
    const d = settings(page);
    await expect(d.getByText("The channel was chosen by a newer Sidelit, so this Sidelit left the choice alone and checks Stable.")).toBeVisible();
    const segments = d.getByRole("radiogroup", { name: "Channel" });
    await expect(segments.getByRole("radio", { name: "Stable" })).toHaveAttribute("aria-checked", "true");
    // The choice was refused, so it stays as it was: nothing was saved over the newer Sidelit's file.
    await segments.getByRole("radio", { name: "Nightly" }).click();
    const saved = await mock.waitForCall("set_update_channel");
    expect(saved[0].error).toBeTruthy();
    await expect(page.getByRole("alert")).toContainText("Sidelit could not save the update channel.");
    await expect(segments.getByRole("radio", { name: "Stable" })).toHaveAttribute("aria-checked", "true");
  });
});
