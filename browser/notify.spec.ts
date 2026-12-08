// SID-99: the switch for the notification when a document arrives. Rust decides when to post and what it says; the
// window only tells it the switch, which is on unless the person turned it off, and remembers it.
import { expect, test } from "./fixtures";

test("the switch is on by default, turns off from the menu, and stays off after a reload", async ({ page, mock }) => {
  const told = async () => (await mock.calls("set_notify")).map((call) => call.args);
  const checked = async () => ((await mock.calls("set_menu_state")).at(-1)?.args.state as { checked: string[] }).checked;

  await mock.waitForCall("set_notify");
  expect(await told()).toEqual([{ on: true }]);
  await expect.poll(checked).toContain("notify");

  await mock.emit("menu-action", "notify");
  await expect.poll(told).toEqual([{ on: true }, { on: false }]);
  await expect.poll(checked).not.toContain("notify");

  await page.reload();
  await mock.waitForCall("set_notify");
  expect(await told()).toEqual([{ on: false }]);
  await expect.poll(checked).not.toContain("notify");

  // The palette lists it with the menu's words, and runs it the same way, once startup has finished.
  await expect(page.locator(".app")).not.toHaveAttribute("inert", "");
  await page.keyboard.press("Control+k");
  await page.keyboard.type("Notify When a Document Arrives");
  await expect(page.getByRole("option", { name: /Notify When a Document Arrives/ })).toBeVisible();
  await page.keyboard.press("Enter");
  await expect.poll(told).toEqual([{ on: false }, { on: true }]);
});
