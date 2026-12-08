import { BASE, PLAN, PLAN_TEXT, ROOT, editor, expect, modeButton, tabs, test, toolbar } from "./fixtures";

const KEYS = `${ROOT}/keys.md`;

// Invariant 1: mount, focus, mode switch, and no-op Save must not change canonical text or file bytes.
test("Read, Edit, Source, and back to Read leave a clean document clean", async ({ page, mock }) => {
  await expect(modeButton(page, "Read")).toHaveAttribute("aria-pressed", "true");
  await expect(editor(page)).toHaveAttribute("contenteditable", "false");

  await modeButton(page, "Edit").click();
  await expect(modeButton(page, "Edit")).toHaveAttribute("aria-pressed", "true");
  await expect(editor(page)).toHaveAttribute("contenteditable", "true");
  // Focus alone is not an edit.
  await editor(page).getByText("The first paragraph").click();

  await modeButton(page, "Source").click();
  await expect(modeButton(page, "Source")).toHaveAttribute("aria-pressed", "true");
  const source = page.locator(".monaco-editor");
  await expect(source.locator(".view-line").first()).toContainText("# Plan");
  await source.locator(".view-line").nth(2).click();

  await modeButton(page, "Read").click();
  await expect(modeButton(page, "Read")).toHaveAttribute("aria-pressed", "true");
  await expect(editor(page)).toContainText("The last paragraph is a short summary.");

  await expect(tabs(page).getByRole("img")).toHaveCount(0);
  // The Save button is there only when there is something to save.
  await expect(toolbar(page).getByRole("button", { name: /^Save/ })).toHaveCount(0);
  expect(await mock.documentWrites()).toEqual([]);
  expect(await mock.disk(PLAN)).toBe(PLAN_TEXT);
});

test("a no-op Save writes no bytes", async ({ page, mock }) => {
  await modeButton(page, "Edit").click();
  await editor(page).getByText("The first paragraph").click();
  await page.keyboard.press("Control+s");
  // The app still asks the backend to save; it sends the text it read, against the hash it read,
  // and files::save skips the write when the bytes match. The mock does the same.
  const [save] = await mock.waitForCall("save_document");
  const [opened] = await mock.calls("open_document");
  expect(save.args).toEqual({ path: PLAN, expected: (opened.result as { snapshot: { hash: string } }).snapshot.hash, text: PLAN_TEXT });
  expect(await mock.writes()).toEqual([]);
  await expect(tabs(page).getByRole("img")).toHaveCount(0);
  await expect(toolbar(page).getByRole("button", { name: /^Save/ })).toHaveCount(0);
});

// Read is the rich editor made read-only. Nothing a person does in it may reach the draft. Keys inside a code
// block go to that block's own editor, whose keymap changes the page, so they are tried there too.
const KEYS_TEXT = "# Keys\n\nA paragraph to click.\n\n```js\nx\n```\n\n* [ ] a task\n\n| a | b |\n| - | - |\n| c | d |\n";
test.describe("keys and clicks in Read", () => {
  test.use({ config: { ...BASE, files: { ...BASE.files, [KEYS]: KEYS_TEXT }, open: [KEYS] } });
  test("change neither the draft nor the file", async ({ page, mock }) => {
    await expect(modeButton(page, "Read")).toHaveAttribute("aria-pressed", "true");
    await editor(page).getByText("A paragraph to click.").click();
    for (const key of ["x", "Enter", "Backspace", "Delete", "Control+Enter", "Meta+Enter", "Tab"]) await page.keyboard.press(key);
    await page.locator(".rich-editor .cm-content").first().click();
    for (const key of ["Home", "Backspace", "End", "Control+Enter", "Meta+Enter", "Delete", "y", "Enter", "ArrowDown", "Backspace"]) await page.keyboard.press(key);
    await editor(page).getByText("c", { exact: true }).click();
    await page.keyboard.press("Backspace");
    await page.waitForTimeout(400);
    await expect(tabs(page).getByRole("img")).toHaveCount(0);
    await expect(toolbar(page).getByRole("button", { name: /^Save/ })).toHaveCount(0);
    expect(await mock.documentWrites()).toEqual([]);
    expect(await mock.disk(KEYS)).toBe(KEYS_TEXT);
  });
});
