import { BASE, editor, expect, modeButton, tabButton, test } from "./fixtures";

const path = "/Users/me/Library/Caches/Sidelit/plans/plan-abcdef/named.md";
const copy = "/work/notes/kept.md";
const text = "# Plan\n\nCheck the change.\n";
test.use({ config: { ...BASE, files: { ...BASE.files, [path]: text }, copyTo: copy } });

test("a temporary Claude plan is read only and Save As survives review cleanup", async ({ page, mock }) => {
  await page.evaluate(() => {
    const open = window.__mock.handlers.open_document;
    window.__mock.handlers.open_document = args => ({ ...open(args) as object, stagedPlan: true });
  });
  await mock.queue([{ path, directory: false, source: false, stops: [], append: false, review: { id: "r1", from: "Claude Code" } }]);
  const tab = tabButton(page, "named.md");
  await tab.click();
  await expect(modeButton(page, "Edit")).toHaveAccessibleDescription("This temporary Claude Code plan is read only. Use Save As to keep a copy.");
  await modeButton(page, "Edit").dispatchEvent("click");
  await expect(editor(page)).toHaveAttribute("contenteditable", "false");
  await mock.emit("menu-action", "save");
  await mock.emit("menu-action", "save-as");
  await expect(tabButton(page, "kept.md")).toHaveAttribute("aria-current", "page");
  await expect(modeButton(page, "Edit")).not.toHaveAttribute("aria-disabled", "true");
  await tab.click();
  await page.getByRole("button", { name: "Close named.md" }).click();
  await page.getByRole("button", { name: "Close Without Verdict" }).dispatchEvent("click");
  await mock.waitForCall("verdict_dismiss");
  await expect(tab).toHaveCount(0);
  await page.evaluate(path => { delete window.__mock.disk[path]; }, path);
  expect(await mock.calls("save_document")).toEqual([]);
  expect(await mock.disk(copy)).toBe(text);
});
