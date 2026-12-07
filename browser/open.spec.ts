import { BASE, IDEAS, PLAN, ROOT, editor, expect, tabButton, tabs, test } from "./fixtures";

// Start with the folder only, so every document is opened by a person.
test.use({ config: { ...BASE, open: [] } });

test("opens a document from the sidebar tree and another from Quick Open", async ({ page, mock }) => {
  const sidebar = page.getByRole("complementary", { name: "Document sidebar" });
  await expect(sidebar.getByRole("button", { name: "plan.md" })).toBeVisible();
  await expect(tabs(page)).toHaveCount(0);

  await sidebar.getByRole("button", { name: "plan.md" }).click();
  await expect(tabButton(page, "plan.md")).toBeVisible();
  await expect(editor(page).getByRole("heading", { name: "Plan" })).toBeVisible();
  await expect(editor(page)).toContainText("The second paragraph explains");

  await page.keyboard.press("Control+p");
  const quick = page.getByRole("dialog", { name: "Quick Open" });
  await expect(quick).toBeVisible();
  await quick.getByRole("combobox").fill("ideas");
  await expect(quick.getByRole("option")).toHaveCount(1);
  await expect(quick.getByRole("option")).toContainText("ideas.md");
  await page.keyboard.press("Enter");
  await expect(quick).toBeHidden();

  await expect(tabs(page).getByRole("button", { name: /^Close / })).toHaveCount(2);
  await expect(tabButton(page, "ideas.md")).toHaveAttribute("aria-current", "page");
  await expect(editor(page).getByRole("heading", { name: "Ideas" })).toBeVisible();

  // Each document was read through the backend once it was asked for, and nothing was written.
  const opened = (await mock.calls("open_document")).map((call) => call.args.path);
  expect(opened).toEqual([PLAN, IDEAS]);
  expect((await mock.calls("search_documents")).at(-1)?.args).toEqual({ path: ROOT, query: "ideas" });
  expect(await mock.documentWrites()).toEqual([]);
  expect(await mock.writes()).toEqual([]);
});

test("switching tabs keeps each document's text", async ({ page, mock }) => {
  const sidebar = page.getByRole("complementary", { name: "Document sidebar" });
  await sidebar.getByRole("button", { name: "plan.md" }).click();
  await sidebar.getByRole("button", { name: "ideas.md" }).click();
  await expect(editor(page)).toContainText("A list of things to try later.");
  await tabButton(page, "plan.md").click();
  await expect(editor(page)).toContainText("The first paragraph says");
  await expect(tabs(page).getByRole("img", { name: "Unsaved changes" })).toHaveCount(0);
  expect(await mock.documentWrites()).toEqual([]);
});
