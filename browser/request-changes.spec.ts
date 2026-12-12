import type { Page } from "@playwright/test";
import { BASE, PLAN, PLAN_TEXT, dragSelect, editor, expect, modeButton, test, typeAtEnd, type Mock } from "./fixtures";

test.use({ config: { ...BASE, report: { files: [{ path: PLAN, status: "modified" }], incomplete: false } } });

async function send(page: Page, mock: Mock, before: string) {
  await page.evaluate(text => {
    window.__mock.handlers.request_baseline = () => ({ text, hash: window.__mock.hash(text) });
  }, before);
  await dragSelect(page, editor(page).getByText("The second paragraph explains"));
  await page.getByRole("group", { name: "Ask about selection" }).getByRole("button", { name: "Change" }).click();
  await page.getByRole("textbox", { name: "Request instruction" }).fill("Shorten the summary.");
  await page.getByRole("button", { name: "Send to Pi" }).click();
  await mock.waitForCall("send_feedback");
  await mock.changeOnDisk(PLAN, before.replace("a short summary", "short"));
  await expect(editor(page)).toContainText("The last paragraph is short.");
  await mock.settle();
  await expect(page.locator(".request-file")).toBeVisible();
}

test("the request compares disk versions and excludes the unsaved draft", async ({ page, mock }) => {
  await send(page, mock, PLAN_TEXT);
  await modeButton(page, "Edit").click();
  await typeAtEnd(page, editor(page).getByText("The first paragraph"), " My draft.");
  await page.locator(".request-file").click();
  const bar = page.locator(".changes-summary");
  await expect(bar).toContainText("1 change since this request was sent");
  await expect(bar).toContainText("by the agent or anything else");
  await expect(bar).toContainText("Unsaved changes excluded");
  await expect(page.getByRole("button", { name: "Revert this" })).toHaveCount(0);
  await expect(editor(page)).toContainText("My draft.");
  await page.locator(".changes-bar").getByRole("button", { name: "More" }).click();
  await page.getByRole("menuitem", { name: "Compare" }).click();
  const panes = page.locator(".monaco-diff-editor");
  await expect(panes).toContainText("short", { timeout: 20000 });
  await expect(panes).not.toContainText("My draft.");
  expect(await mock.documentWrites()).toEqual([]);
});

test("Mark reviewed reveals the older marks before it clears the saved baseline", async ({ page, mock }) => {
  const before = PLAN_TEXT.replace("The first paragraph", "The introduction");
  await mock.changeOnDisk(PLAN, before);
  await expect(editor(page)).toContainText("The introduction");
  await mock.waitForCall("store_baseline");
  await send(page, mock, before);
  await page.locator(".request-file").click();
  const bar = page.locator(".changes-summary");
  await expect(bar).toContainText(/1 change .*request/);
  const done = page.getByRole("button", { name: "Mark reviewed" });
  await done.click();
  await expect(bar).toContainText("2 changes since you last reviewed");
  await expect(bar).toContainText("The introduction");
  expect((await mock.calls("store_baseline")).map(c => c.args.text)).toEqual([PLAN_TEXT]);
  await done.click();
  await expect(bar).toHaveCount(0);
  expect((await mock.waitForCall("store_baseline", 2)).map(c => c.args.text)).toEqual([PLAN_TEXT, null]);
  expect(await mock.documentWrites()).toEqual([]);
});
