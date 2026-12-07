import { PLAN, PLAN_TEXT, editor, expect, tabs, test, toolbar } from "./fixtures";
import type { Page } from "@playwright/test";

// Another program rewrites two paragraphs of the clean document.
const CHANGED = PLAN_TEXT
  .replace("The first paragraph says what this plan is for and who reads it.", "The first paragraph now says something else.")
  .replace("The last paragraph is a short summary.", "The last paragraph is a longer summary of the plan.");

const bar = (page: Page) => page.getByRole("region", { name: "Changes bar" });

test.beforeEach(async ({ page, mock }) => {
  await mock.changeOnDisk(PLAN, CHANGED);
  await expect(editor(page)).toContainText("The first paragraph now says something else.");
  await expect(bar(page)).toBeVisible();
});

test("an external change to a clean document shows the Changes bar, and stepping moves between changes", async ({ page, mock }) => {
  await expect(bar(page).getByRole("status")).toContainText("2 changes since you last reviewed");
  await expect(bar(page).getByRole("status")).toContainText("1: The first paragraph now says something else.");
  await bar(page).getByRole("button", { name: "Next change" }).click();
  await expect(bar(page).getByRole("status")).toContainText("2: The last paragraph is a longer summary of the plan.");
  await bar(page).getByRole("button", { name: "Next change" }).click();
  await expect(bar(page).getByRole("status")).toContainText("1: The first paragraph now says something else.");
  await bar(page).getByRole("button", { name: "Previous change" }).click();
  await expect(bar(page).getByRole("status")).toContainText("2: The last paragraph");
  // The draft took the disk text; nothing was written back.
  await expect(tabs(page).getByRole("img", { name: "Unsaved changes" })).toHaveCount(0);
  expect(await mock.documentWrites()).toEqual([]);
});

test("Mark reviewed clears the bar and forgets the saved baseline", async ({ page, mock }) => {
  await bar(page).getByRole("button", { name: "Mark reviewed" }).click();
  await expect(bar(page)).toBeHidden();
  await expect(tabs(page).getByRole("img")).toHaveCount(0);
  // Invariant 17: the saved baseline is deleted on Mark reviewed.
  await expect.poll(async () => (await mock.calls("store_baseline")).at(-1)?.args).toEqual({ path: PLAN, text: null });
  expect(await mock.documentWrites()).toEqual([]);
});

test("reverting a change edits the draft only, and nothing is written until Save", async ({ page, mock }) => {
  await bar(page).getByRole("button", { name: "Revert this" }).click();
  await expect(editor(page)).toContainText("The first paragraph says what this plan is for and who reads it.");
  await expect(bar(page).getByRole("button", { name: "Undo revert" })).toBeVisible();
  await expect(tabs(page).getByRole("img", { name: "Unsaved changes" })).toBeVisible();
  expect(await mock.documentWrites()).toEqual([]);
  expect(await mock.disk(PLAN)).toBe(CHANGED);

  await toolbar(page).getByRole("button", { name: "Save", exact: true }).click();
  await expect(tabs(page).getByRole("img", { name: "Unsaved changes" })).toHaveCount(0);
  const expected = CHANGED.replace("The first paragraph now says something else.", "The first paragraph says what this plan is for and who reads it.");
  expect(await mock.writes()).toEqual([{ path: PLAN, text: expected }]);
});
