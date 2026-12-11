// The Updates group of Settings (SID-108): Stable or Nightly, saved by Rust, and a nightly build on Stable told why
// no update was found. Changing the channel does not check for updates by itself.
import type { Page } from "@playwright/test";
import { BASE, expect, test, type Mock } from "./fixtures";

const settings = (page: Page) => page.getByRole("dialog", { name: "Settings" });
const menu = (mock: Mock, action: string) => mock.emit("menu-action", action);
const notice = (page: Page) => page.getByRole("region", { name: "Status" }).getByRole("status");
const CHANNEL_WORDS = "Stable gets tested releases; Nightly gets a build of the latest work each day, which may have problems.";
const NIGHTLY_WORDS = "You have a nightly build. Stable will update you when its next release is newer.";

async function open(page: Page, mock: Mock) {
  await menu(mock, "settings");
  await expect(settings(page)).toBeVisible();
}

// The app checks for updates at startup. Wait until that check finished, so a manual one cannot be swallowed by the
// guard that holds one check at a time.
async function awaitStartupCheck(mock: Mock) {
  await expect.poll(async () => (await mock.calls("check_update")).filter((call) => call.result !== undefined).length).toBeGreaterThanOrEqual(1);
}

test("shows the channel, saves the choice, and changing it does not check by itself", async ({ page, mock }) => {
  await awaitStartupCheck(mock);
  await open(page, mock);
  const d = settings(page);
  await expect(d.getByRole("heading", { level: 3, name: "Updates" })).toBeVisible();
  await expect(d.getByText(CHANNEL_WORDS)).toBeVisible();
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
  await d.getByRole("button", { name: "Close" }).click();
  await expect(settings(page)).toHaveCount(0);
  await menu(mock, "updates");
  const checks = await mock.waitForCall("check_update", 2);
  expect(checks[1].args).toEqual({ channel: "nightly" });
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
