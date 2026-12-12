import { IDEAS, PLAN, tabButton, PLAN_TEXT, editor, expect, modeButton, tabs, test, toolbar, typeAtEnd } from "./fixtures";
import type { Page } from "@playwright/test";

const FIRST = "The first paragraph says what this plan is for and who reads it.";
const DRAFT = PLAN_TEXT.replace(FIRST, FIRST + " Mine.");
const THEIRS = PLAN_TEXT.replace("The last paragraph is a short summary.", "The last paragraph was changed by another program.");
const LATER = THEIRS.replace("The second paragraph", "A later paragraph");

const conflictBar = (page: Page) => page.getByRole("region", { name: "The file differs from your draft" });
const saveButton = (page: Page) => toolbar(page).getByRole("button", { name: /^Sav/ });
const comparison = (page: Page) => page.locator(".comparison-help");

test.beforeEach(async ({ page, mock }) => {
  await modeButton(page, "Edit").click();
  await typeAtEnd(page, editor(page).getByText(FIRST), " Mine.");
  await expect(tabs(page).getByRole("img", { name: "Unsaved changes" })).toBeVisible();
  await mock.changeOnDisk(PLAN, THEIRS);
  await expect(conflictBar(page)).toBeVisible();
});

test("an external change does not replace a dirty draft", async ({ page, mock }) => {
  // Invariant 3: the draft survives; the disk version waits behind the bar.
  await expect(conflictBar(page).getByRole("status")).toContainText("Changed on disk");
  await expect(conflictBar(page).getByRole("status")).toContainText("Your draft is safe.");
  await expect(editor(page)).toContainText(FIRST + " Mine.");
  await expect(editor(page)).toContainText("The last paragraph is a short summary.");
  await expect(editor(page)).not.toContainText("changed by another program");
  expect(await mock.documentWrites()).toEqual([]);
  expect(await mock.disk(PLAN)).toBe(THEIRS);
});

test("Save without comparing is refused and writes nothing", async ({ page, mock }) => {
  await page.keyboard.press("Control+s");
  const [save] = await mock.waitForCall("save_document");
  // Invariant 4: the save still names the version the draft started from, so the backend refuses it.
  expect(save.args.expected).toBe(await mock.hash(PLAN_TEXT));
  expect(save.result).toMatchObject({ kind: "conflict" });
  await expect(conflictBar(page).getByRole("status")).toContainText("Conflict");
  await expect(conflictBar(page).getByRole("status")).toContainText("A save was refused");
  expect(await mock.writes()).toEqual([]);
  expect(await mock.disk(PLAN)).toBe(THEIRS);
  await expect(editor(page)).toContainText(FIRST + " Mine.");
});

test("Compare shows both versions, and Save Merged keeps the draft against the reviewed disk hash", async ({ page, mock }) => {
  await conflictBar(page).getByRole("button", { name: "Compare" }).click();
  await expect(comparison(page)).toContainText("Save Merged checks the disk again before writing.");
  await expect(page.getByText("Reviewed disk version · read only")).toBeVisible();
  await expect(page.getByText("Your draft · editable")).toBeVisible();
  // The diff is drawn: both changed lines are marked.
  await expect(page.locator(".monaco-diff-editor .line-insert")).not.toHaveCount(0);
  await expect(page.locator(".monaco-diff-editor .line-delete")).not.toHaveCount(0);
  await expect(saveButton(page)).toHaveText("Save Merged");
  expect(await mock.documentWrites()).toEqual([]);

  await saveButton(page).click();
  await expect(conflictBar(page)).toBeHidden();
  await expect(comparison(page)).toBeHidden();
  await expect(tabs(page).getByRole("img")).toHaveCount(0);

  // Invariant 11: Save Merged names the disk version the person reviewed.
  const [save] = await mock.calls("save_document");
  expect(save.args).toEqual({ path: PLAN, expected: await mock.hash(THEIRS), text: DRAFT });
  expect(await mock.writes()).toEqual([{ path: PLAN, text: DRAFT }]);
});

test("Save Merged does not overwrite a disk version that arrived after the comparison opened", async ({ page, mock }) => {
  await conflictBar(page).getByRole("button", { name: "Compare" }).click();
  await expect(saveButton(page)).toHaveText("Save Merged");
  await mock.changeOnDisk(PLAN, LATER);
  await expect(comparison(page).getByRole("button", { name: "Refresh disk pane" })).toBeVisible();

  await saveButton(page).click();
  const [save] = await mock.waitForCall("save_document");
  expect(save.args.expected).toBe(await mock.hash(THEIRS));
  expect(save.result).toMatchObject({ kind: "conflict" });
  await expect(conflictBar(page).getByRole("status")).toContainText("A save was refused");
  expect(await mock.writes()).toEqual([]);
  expect(await mock.disk(PLAN)).toBe(LATER);
});

test("Reload from Disk takes the disk version only after the person discards the draft", async ({ page, mock }) => {
  const prompt = page.getByRole("dialog", { name: "Discard this draft and reload?" });
  await conflictBar(page).getByRole("button", { name: "Reload from Disk" }).click();
  await prompt.getByRole("button", { name: "Cancel" }).click();
  await expect(prompt).toBeHidden();
  await expect(editor(page)).toContainText(FIRST + " Mine.");
  await expect(conflictBar(page)).toBeVisible();

  await conflictBar(page).getByRole("button", { name: "Reload from Disk" }).click();
  await prompt.getByRole("button", { name: "Discard and Reload" }).click();
  await expect(conflictBar(page)).toBeHidden();
  await expect(editor(page)).toContainText("The last paragraph was changed by another program.");
  await expect(editor(page)).not.toContainText("Mine.");
  await expect(tabs(page).getByRole("img")).toHaveCount(0);
  expect(await mock.documentWrites()).toEqual([]);
  expect(await mock.disk(PLAN)).toBe(THEIRS);
});

// Monaco's diff worker answered "no diff result available" for a model disposed while a diff was computed, which
// surfaced as an unhandled rejection. Source keeps the compared model rather than disposing it.
test("closing the comparison after Save Merged raises no uncaught error", async ({ page, mock }) => {
  // Five rounds of compare and save: slow on a busy machine, and a slow round is not what this test is about.
  test.slow();
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(String(error)));
  for (let round = 0; round < 5; round++) {
    if (round) {
      await typeAtEnd(page, editor(page).locator("p").first(), " More.");
      await mock.changeOnDisk(PLAN, (await mock.disk(PLAN)) + `\nRound ${round}.\n`);
      await expect(conflictBar(page)).toBeVisible();
    }
    await conflictBar(page).getByRole("button", { name: "Compare" }).click();
    await expect(saveButton(page)).toHaveText("Save Merged");
    await saveButton(page).click();
    await expect(comparison(page)).toBeHidden();
    await modeButton(page, "Edit").click();
  }
  expect(errors).toEqual([]);
});

test("an arrival leaves Compare open", async ({ page, mock }) => {
  await conflictBar(page).getByRole("button", { name: "Compare" }).click();
  await expect(comparison(page)).toBeVisible();
  await mock.queue([{ path: IDEAS, directory: false, source: false, stops: [], append: false }]);
  await expect(tabButton(page, "ideas.md")).toBeVisible();
  await expect(comparison(page)).toBeVisible();
});
