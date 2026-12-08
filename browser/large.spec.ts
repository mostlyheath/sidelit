// A Markdown document over the size limit for Edit: it opens in Source, Read draws it on request, and Edit stays
// off with its reason.
import { KIB, markdownDocument } from "../bench/document";
import { TOO_LARGE_TO_EDIT } from "../src/fidelity";
import { BASE, ROOT, editor, expect, modeButton, tabButton, tabs, test, toolbar } from "./fixtures";

const LARGE = `${ROOT}/large.md`;
const TEXT = markdownDocument(300 * KIB);
const FIRST = TEXT.split("\n\n").find((block) => /^[A-Z][^*_[\]`]{40}/.test(block))!.slice(0, 40);

test.use({ config: { ...BASE, files: { ...BASE.files, [LARGE]: TEXT }, open: [] } });

test("a 300 KiB document opens in Source, reads rendered, and says why Edit is off", async ({ page, mock }) => {
  expect(TEXT.length).toBeGreaterThan(256 * KIB);
  await page.getByRole("complementary", { name: "Document sidebar" }).getByRole("button", { name: "large.md" }).click();
  await expect(tabButton(page, "large.md")).toBeVisible();
  await expect(modeButton(page, "Source")).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".monaco-editor .view-line").first()).toBeVisible();

  const edit = modeButton(page, "Edit");
  await expect(edit).toHaveAttribute("aria-disabled", "true");
  await expect(edit).toHaveAccessibleDescription(TOO_LARGE_TO_EDIT);
  await edit.click({ force: true });
  await expect(modeButton(page, "Source")).toHaveAttribute("aria-pressed", "true");

  await modeButton(page, "Read").click();
  await expect(modeButton(page, "Read")).toHaveAttribute("aria-pressed", "true");
  await expect(editor(page)).toContainText(FIRST, { timeout: 20_000 });
  await expect(editor(page)).toHaveAttribute("contenteditable", "false");
  await expect(editor(page).locator("h2, h3").first()).toBeVisible();

  // The key for Edit does nothing either, and the palette lists Edit as off with the same words.
  await page.keyboard.press("Control+2");
  await expect(modeButton(page, "Read")).toHaveAttribute("aria-pressed", "true");
  await expect(edit).toHaveAccessibleDescription(TOO_LARGE_TO_EDIT);
  await page.keyboard.press("Control+k");
  await page.keyboard.type("Edit");
  await expect(page.getByRole("dialog").getByText(TOO_LARGE_TO_EDIT)).toBeVisible();
  await page.keyboard.press("Escape");

  await modeButton(page, "Source").click();
  await expect(modeButton(page, "Source")).toHaveAttribute("aria-pressed", "true");
  await expect(tabs(page).getByRole("img")).toHaveCount(0);
  await expect(toolbar(page).getByRole("button", { name: /^Save/ })).toHaveCount(0);
  expect(await mock.documentWrites()).toEqual([]);
  expect(await mock.disk(LARGE)).toBe(TEXT);
});
