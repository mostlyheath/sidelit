// SID-50: Undo survives a tab switch, in Edit (ProseMirror) and in Source (Monaco), and is dropped whenever the text
// is not what the editor last showed or the tab closes.
import type { Page } from "@playwright/test";
import { BASE, IDEAS, PLAN, editor, expect, modeButton, tabButton, tabs, test, typeAtEnd } from "./fixtures";

test.use({ config: { ...BASE, open: [PLAN, IDEAS] } });

const FIRST = "The first paragraph says what this plan is for and who reads it.";
const unsaved = (page: Page) => tabs(page).getByRole("img", { name: "Unsaved changes" });
const source = (page: Page) => page.locator(".source-editor .view-lines");
const undo = (page: Page) => page.keyboard.press("Control+z");
const redo = (page: Page) => page.keyboard.press("Control+Shift+z");
const away = async (page: Page) => { await tabButton(page, "ideas.md").click(); await expect(tabButton(page, "ideas.md")).toHaveAttribute("aria-current", "page"); };
const back = async (page: Page, mode?: "Edit" | "Source") => { await tabButton(page, "plan.md").click(); await expect(tabButton(page, "plan.md")).toHaveAttribute("aria-current", "page"); if (mode) await modeButton(page, mode).click(); };
// Calls that could write something, as a name list; coming back to a tab makes none.
const writing = async (mock: { calls(): Promise<{ cmd: string }[]> }) => (await mock.calls()).map((call) => call.cmd).filter((cmd) => /^(save|store|write|clear|close)/.test(cmd));

test.beforeEach(async ({ page }) => { await tabButton(page, "plan.md").click(); });

test.describe("Edit", () => {
  const type = async (page: Page) => {
    await modeButton(page, "Edit").click();
    await typeAtEnd(page, editor(page).getByText(FIRST), " One");
    await page.waitForTimeout(700);
    await page.keyboard.type(" Two");
    await expect(editor(page)).toContainText(FIRST + " One Two");
  };

  test("Undo and Redo work step by step after a tab switch, and coming back changes nothing", async ({ page, mock }) => {
    await type(page);
    await away(page);
    const before = await writing(mock);
    await back(page, "Edit");
    await expect(editor(page)).toContainText(FIRST + " One Two");
    await expect(unsaved(page)).toBeVisible();
    expect(await writing(mock)).toEqual(before);
    await editor(page).click();
    await undo(page);
    await expect(editor(page)).toContainText(FIRST + " One");
    await expect(editor(page)).not.toContainText("One Two");
    await undo(page);
    await expect(editor(page)).toContainText(FIRST);
    await expect(editor(page)).not.toContainText("One");
    await expect(unsaved(page)).toHaveCount(0);
    await redo(page);
    await expect(editor(page)).toContainText(FIRST + " One");
    await redo(page);
    await expect(editor(page)).toContainText(FIRST + " One Two");
    await expect(unsaved(page)).toBeVisible();
    expect(await mock.documentWrites()).toEqual([]);
  });

  test("a document left untouched stays clean and has nothing to undo", async ({ page, mock }) => {
    await modeButton(page, "Edit").click();
    await expect(editor(page)).toHaveAttribute("contenteditable", "true");
    await away(page);
    await back(page, "Edit");
    await expect(unsaved(page)).toHaveCount(0);
    await editor(page).click();
    await undo(page);
    await expect(unsaved(page)).toHaveCount(0);
    expect(await mock.documentWrites()).toEqual([]);
  });

  test("a change on disk while away drops the history", async ({ page, mock }) => {
    await type(page);
    await page.keyboard.press("Control+s");
    await expect(unsaved(page)).toHaveCount(0);
    await away(page);
    await mock.changeOnDisk(PLAN, (await mock.disk(PLAN)).replace("The last paragraph is a short summary.", "The last paragraph was changed by another program."));
    await back(page, "Edit");
    await expect(editor(page)).toContainText("changed by another program");
    await expect(unsaved(page)).toHaveCount(0);
    await editor(page).click();
    await undo(page);
    await expect(editor(page)).toContainText(FIRST + " One Two");
    await expect(editor(page)).toContainText("changed by another program");
    await expect(unsaved(page)).toHaveCount(0);
  });

  test("an edit made in Source while away drops the history", async ({ page }) => {
    await type(page);
    await modeButton(page, "Source").click();
    await expect(source(page)).toContainText("One Two");
    await page.locator(".source-editor").click();
    await page.keyboard.press("Control+End");
    await page.keyboard.type("Added in source.");
    await modeButton(page, "Edit").click();
    await expect(editor(page)).toContainText("Added in source.");
    await editor(page).click();
    await undo(page);
    await expect(editor(page)).toContainText("Added in source.");
    await expect(editor(page)).toContainText(FIRST + " One Two");
  });

  test("closing the tab and opening it again starts without history", async ({ page, mock }) => {
    await type(page);
    await page.keyboard.press("Control+s");
    await expect(unsaved(page)).toHaveCount(0);
    await page.getByRole("button", { name: "Close plan.md" }).click();
    await expect(tabButton(page, "plan.md")).toHaveCount(0);
    await page.getByRole("complementary", { name: "Document sidebar" }).getByRole("button", { name: "plan.md" }).click();
    await modeButton(page, "Edit").click();
    await expect(editor(page)).toContainText(FIRST + " One Two");
    await editor(page).click();
    await undo(page);
    await expect(editor(page)).toContainText(FIRST + " One Two");
    await expect(unsaved(page)).toHaveCount(0);
    expect(await mock.writes()).toHaveLength(1);
  });
});

test.describe("Source", () => {
  const type = async (page: Page) => {
    await modeButton(page, "Source").click();
    await expect(source(page)).toContainText("The first paragraph");
    await page.locator(".source-editor").click();
    await page.keyboard.press("Control+End");
    await page.keyboard.type(" One");
    await page.waitForTimeout(700);
    await page.keyboard.press("ArrowLeft");
    await page.keyboard.press("ArrowRight");
    await page.keyboard.type(" Two");
    await expect(source(page)).toContainText("One Two");
  };

  test("Undo and Redo work step by step after a tab switch, and coming back changes nothing", async ({ page, mock }) => {
    await type(page);
    await away(page);
    const before = await writing(mock);
    await back(page);
    await expect(source(page)).toContainText("One Two");
    await expect(unsaved(page)).toBeVisible();
    expect(await writing(mock)).toEqual(before);
    await page.locator(".source-editor").click();
    await undo(page);
    await expect(source(page)).toContainText("One");
    await expect(source(page)).not.toContainText("One Two");
    await undo(page);
    await expect(source(page)).not.toContainText("One");
    await expect(unsaved(page)).toHaveCount(0);
    await redo(page);
    await redo(page);
    await expect(source(page)).toContainText("One Two");
    expect(await mock.documentWrites()).toEqual([]);
  });

  test("a change on disk while away drops the history", async ({ page, mock }) => {
    await type(page);
    await page.keyboard.press("Control+s");
    await expect(unsaved(page)).toHaveCount(0);
    await away(page);
    await mock.changeOnDisk(PLAN, (await mock.disk(PLAN)).replace("The last paragraph is a short summary.", "The last paragraph was changed by another program."));
    await back(page);
    await expect(source(page)).toContainText("changed by another program");
    await page.locator(".source-editor").click();
    await undo(page);
    await expect(source(page)).toContainText("changed by another program");
    await expect(unsaved(page)).toHaveCount(0);
  });

  test("an edit made in Edit while away drops the history", async ({ page }) => {
    await type(page);
    await modeButton(page, "Edit").click();
    await typeAtEnd(page, editor(page).getByText(FIRST), " Rich");
    await modeButton(page, "Source").click();
    await expect(source(page)).toContainText("Rich");
    await page.locator(".source-editor").click();
    await undo(page);
    await expect(source(page)).toContainText("Rich");
    await expect(source(page)).toContainText("One Two");
  });

  test("closing the tab and opening it again starts without history", async ({ page }) => {
    await type(page);
    await page.keyboard.press("Control+s");
    await expect(unsaved(page)).toHaveCount(0);
    await page.getByRole("button", { name: "Close plan.md" }).click();
    await expect(tabButton(page, "plan.md")).toHaveCount(0);
    await page.getByRole("complementary", { name: "Document sidebar" }).getByRole("button", { name: "plan.md" }).click();
    await modeButton(page, "Source").click();
    await expect(source(page)).toContainText("One Two");
    await page.locator(".source-editor").click();
    await undo(page);
    await expect(source(page)).toContainText("One Two");
    await expect(unsaved(page)).toHaveCount(0);
  });
});
