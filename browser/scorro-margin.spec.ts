import type { Locator, Page } from "@playwright/test";
import { PLAN, PLAN_TEXT, expect, test, type Mock } from "./fixtures";

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const select = (el: Locator) => el.evaluate(p => document.getSelection()!.selectAllChildren(p));

async function setup(page: Page, mock: Mock) {
  await mock.emit("menu-action", "scorro");
  await expect(page.locator(".scorro-reader")).toHaveAttribute("data-state", "ready");
  const article = page.locator("dialog article");
  const keep = async (kind: "Question" | "Thought", target: Locator, text: string) => {
    await select(target);
    await button(page, kind).click();
    await page.getByRole("textbox", { name: "Your " + kind.toLowerCase() }).fill(text);
    await button(page, "Keep " + kind.toLowerCase()).click();
  };
  return { article, keep, first: article.getByText("The first paragraph"), last: article.getByText("The last paragraph"),
    second: article.getByText("The second paragraph"), sheet: page.locator(".question-sheet") };
}

test("margin marks group nearby notes and preserve a hidden draft while browsing the collection", async ({ page, mock }) => {
  const { article, keep, first, last, second, sheet } = await setup(page, mock);
  const original = await article.textContent();
  await keep("Question", first, "Who will read this?");
  await keep("Thought", first, "Ask the author about scope.");
  await keep("Thought", last, "Move this summary up.");
  await select(second);
  await button(page, "Question").click();
  const draft = page.getByRole("textbox", { name: "Your question" });
  await draft.fill("What happens next?");
  await page.keyboard.press("Escape");
  const group = button(page, "Open 2 notes in margin");
  await group.focus();
  await page.keyboard.press("Enter");
  await expect(sheet).toContainText("Who will read this?");
  await expect(sheet).toContainText("Ask the author about scope.");
  await expect(sheet).not.toContainText("Move this summary up.");
  await button(page, "All notes · 3").click();
  await expect(sheet).toContainText("Move this summary up.");
  await page.keyboard.press("Escape");
  await button(page, "Resume question").click();
  await expect(draft).toHaveValue("What happens next?");
  await page.keyboard.press("Escape");
  await button(page, "Focus mode").click();
  await expect(group).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(group).toBeVisible();
  await button(page, "Reading settings").click();
  await page.getByRole("switch", { name: "Margin marks" }).click();
  await button(page, "Close settings").click();
  await expect(group).toHaveCount(0);
  await expect(article.locator(".question-mark").first()).toHaveCSS("box-shadow", "none");
  expect(await article.textContent()).toBe(original);
  expect(await mock.documentWrites()).toEqual([]);
  expect(await mock.disk(PLAN)).toBe(PLAN_TEXT);
});

test.describe("narrow margins", () => {
  test.use({ viewport: { width: 390, height: 780 }, hasTouch: true });
  test("a mark beside an answer opens the right question and leaves paragraph text selectable", async ({ page, mock }) => {
    const { article, keep, first, last, sheet } = await setup(page, mock);
    await keep("Question", first, "Where is the summary?");
    await select(last);
    await button(page, "This answers…").tap();
    await page.getByRole("button", { name: /Where is the summary/ }).tap();
    const pin = button(page, "Open linked answer in margin");
    await expect(pin).toBeInViewport();
    const bounds = await pin.boundingBox();
    const text = await last.boundingBox();
    expect(bounds!.x).toBeGreaterThanOrEqual(text!.x + text!.width - .5);
    expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(390);
    expect(bounds!.height).toBeGreaterThanOrEqual(44);
    await pin.tap();
    await expect(sheet).toContainText("Where is the summary?");
    await expect(sheet).toContainText("Answered");
    await button(page, "Go to question").tap();
    await expect(first).toBeInViewport();
    await select(last);
    await expect(button(page, "Highlight")).toBeVisible();
    await expect(pin).toHaveCount(0);
    expect(await article.locator("button.sc-pin").count()).toBe(0);
    expect(await mock.documentWrites()).toEqual([]);
  });
});
