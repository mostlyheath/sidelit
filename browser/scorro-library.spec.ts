import { BASE, expect, IDEAS, PLAN, test } from "./fixtures";
import type { Locator } from "@playwright/test";

const question = "Who benefits from this plan?";
const select = (p: Locator) => p.evaluate(el => getSelection()!.selectAllChildren(el));
const reading = [PLAN, IDEAS].map(path => ({ path, updated: 123, seen: { at: 123, hash: "previous" } }));
test.use({ config: { ...BASE, reading } });

test("link evidence to a closed question, undo, revisit both passages and reopen without editing a document", async ({ page, mock }) => {
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  const openReader = async () => {
    await mock.emit("menu-action", "scorro");
    await expect(page.locator("dialog .scorro-reader")).toHaveAttribute("data-state", "ready");
  };
  await openReader();
  await select(page.locator("article p").first());
  await button("Question").click();
  await page.getByRole("textbox", { name: "Your question" }).fill(question);
  await button("Keep question").click();
  await button("Close reader").click();
  await button("Close plan.md").click();
  await button("Reading").click();
  const pending = page.locator(".reading-question").filter({ hasText: question });
  await expect(pending).toBeVisible();
  await expect(page.getByText("1 across 1 document")).toBeVisible();
  await page.locator(".reading-list .tree-row").filter({ hasText: "ideas.md" }).click();
  await expect(page.locator(".ProseMirror")).toContainText("A list of things");
  await openReader();
  const link = async () => {
    await select(page.locator("article p").first());
    await button("This answers…").click();
    const choice = page.locator(".question-choice").filter({ hasText: question });
    await expect(choice).toContainText("plan.md");
    await choice.click();
  };
  await page.evaluate(() => { window.__mock.annotationWriteError = "conflict"; });
  await link();
  await expect(page.locator(".question-sheet blockquote")).toContainText("A list of things");
  await page.evaluate(() => { window.__mock.annotationWriteError = null; });
  await page.locator(".question-choice").filter({ hasText: question }).click();
  await button("Undo").click();
  await expect(pending).toBeAttached();
  await link();
  await expect(page.getByText("Answer linked")).toBeVisible();
  await expect(pending).toHaveCount(0);
  expect(await mock.calls("open_reading")).toHaveLength(1);
  await button("Close reader").click();
  await page.locator(".reading-list .tree-row").filter({ hasText: "plan.md" }).click();
  await expect(page.locator(".ProseMirror")).toContainText("The first paragraph");
  await openReader();
  await button("Questions · 1").click();
  await button("Go to linked answer").click();
  await expect(page.locator("dialog article")).toContainText("A list of things");
  await expect.poll(() => page.evaluate(() => CSS.highlights.get("scorro-found")?.size)).toBe(1);
  await button("← Back to question").click();
  await expect(page.locator(".question-entry strong")).toBeFocused();
  await button("Reopen").click();
  await button("Close reader").click();
  await pending.click();
  await expect(page.locator(".question-entry")).toContainText(question);
  await expect(button("Go to linked answer")).toHaveCount(0);
  expect(await mock.documentWrites()).toEqual([]);
});

test.describe("reading progress", () => {
  test.use({ config: { ...BASE, open: [], reading: [
    { path: "/outside/paper.md", updated: 123, seen: { at: 123, hash: "previous" },
      scorro: { revision: "disk:previous", block: 2, offset: 500000, total: 4 } },
    { path: IDEAS, updated: 120, seen: { at: 120, hash: "changed" },
      scorro: { revision: "disk:changed", block: 1, offset: 0, total: 2 } },
  ] } });
  test("groups unfinished and changed documents, showing progress only on the saved revision", async ({ page }) => {
    await page.getByRole("button", { name: "Reading", exact: true }).click();
    const list = page.locator(".reading-list");
    await expect(list).toContainText("Recently changed");
    await expect(list).not.toContainText("50%");
    await expect(list).toContainText("Continue reading");
    await expect(list).toContainText("63%");
  });
});
