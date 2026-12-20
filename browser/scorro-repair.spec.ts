import type { Page, Locator } from "@playwright/test";
import type { AnnotationData } from "../src/scorro/memory";
import { expect, test, PLAN, PLAN_TEXT, type Mock } from "./fixtures";

async function read(page: Page, mock: Mock) {
  const reader = page.getByRole("dialog", { name: "Scorro Reader" });
  const article = reader.locator(".scorro-page");
  const button = (name: string) => reader.getByRole("button", { name, exact: true });
  const record = () => page.evaluate(path => window.__mock.annotations[path] as unknown as AnnotationData, PLAN);
  await mock.emit("menu-action", "scorro");
  await expect(reader.locator(".scorro-reader")).toHaveAttribute("data-state", "ready");
  const replace = async (next: string) => {
    await mock.changeOnDisk(PLAN, next);
    await button("Read updated version").click();
    await expect(reader.locator(".scorro-reader")).toHaveAttribute("data-state", "ready");
  };
  return { reader, article, button, replace, record };
}

const select = (target: Locator) => target.evaluate(el => getSelection()!.selectAllChildren(el));

test("a changed highlight offers a comparison and waits for a decision, including after undo", async ({ page, mock }) => {
  const { article, button, reader, replace, record } = await read(page, mock);
  await select(article.getByText("The first paragraph"));
  await button("Highlight").click();
  await mock.waitForCall("store_annotations");
  const initial = await record();
  await replace(PLAN_TEXT.replace("says what", "explains what"));
  await button("Contents").click();
  await button("Reattach highlight…").click();
  const card = reader.getByRole("region", { name: "Reattach highlight" });
  await expect(card).toContainText("Possible match");
  await expect(card.locator("blockquote")).toHaveText([/says what/, /explains what/]);
  await page.keyboard.press("Escape");
  expect(await mock.calls("store_annotations")).toHaveLength(1);
  expect(await page.evaluate(() => CSS.highlights.has("scorro-highlights"))).toBe(false);
  await button("Reattach highlight…").click();
  await button("Reattach highlight").click();
  await expect.poll(record).toMatchObject({ highlights: [{ quote: expect.stringContaining("explains what") }] });
  await expect.poll(() => page.evaluate(() => [...CSS.highlights.get("scorro-highlights") ?? []].map(String)))
    .toEqual([await article.getByText("The first paragraph").textContent()]);
  await button("Undo").click();
  await expect.poll(record).toEqual(initial);
  await expect(button("Reattach highlight…")).toBeVisible();
  expect(await mock.documentWrites()).toEqual([]);
});

test("a missing answer and its question are repaired independently without touching a hidden draft", async ({ page, mock }) => {
  const { article, button, reader, replace, record } = await read(page, mock);
  const input = reader.getByRole("textbox");
  await select(article.getByText("The second paragraph"));
  await button("Question").click();
  await input.fill("Who reviews?");
  await button("Keep question").click();
  await select(article.getByText("The last paragraph"));
  await button("This answers…").click();
  await reader.getByRole("button", { name: /Who reviews/ }).click();
  await select(article.getByText("The first paragraph"));
  await button("Thought").click();
  await input.fill("Keep this unfinished thought.");
  await page.keyboard.press("Escape");
  await expect.poll(record).toMatchObject({ draft: { text: "Keep this unfinished thought." } });
  const initial = await record();
  const edited = "# New plan\n\nUse two reviewers.\n\nAda and Lin own the review.\n";
  await replace(edited);
  await button("Contents").click();
  await button("Reattach answer…").click();
  await expect(reader.locator(".sc-review")).toContainText("The last paragraph");
  await button("Choose passage").click();
  await expect(reader.getByRole("region", { name: "Reading pane" })).toBeFocused();
  await article.evaluate(el => {
    const [a, b] = el.querySelectorAll("p");
    getSelection()!.setBaseAndExtent(a, 0, b, 1);
  });
  await button("Compare passages").click();
  await expect(reader.getByRole("status")).toContainText("within one paragraph");
  await page.keyboard.press("Escape");
  await expect(reader).toBeVisible();
  await expect(button("Cancel")).toHaveCount(0);
  expect(await record()).toEqual(initial);
  for (const [kind, passage] of [["answer", "Ada and Lin own the review."], ["question", "Use two reviewers."]]) {
    await button("Contents").click();
    await button("Reattach " + kind + "…").click();
    await button("Choose passage").click();
    await select(article.getByText(passage));
    await button("Compare passages").click();
    await expect(reader.locator(".sc-review blockquote").last()).toContainText(passage);
    await button("Reattach " + kind).click();
    await expect(article.getByText(passage)).toHaveClass(/question-mark/);
    await expect.poll(record).toMatchObject({
      draft: initial.draft,
      notes: [{
        id: initial.notes[0].id, text: "Who reviews?", answer: { quote: "Ada and Lin own the review." },
        passage: kind === "answer" ? initial.notes[0].passage : { quote: "Use two reviewers." },
      }],
    });
  }
  await button("Resume thought").click();
  await expect(input).toHaveValue("Keep this unfinished thought.");
  expect(await mock.disk(PLAN)).toBe(edited);
  expect(await mock.documentWrites()).toEqual([]);
});

test.describe("phone repair", () => {
  test.use({ hasTouch: true, viewport: { width: 390, height: 844 } });
  test("ambiguous copies require a choice and an explicit confirmation", async ({ page, mock }) => {
    const { article, button, reader, replace, record } = await read(page, mock);
    await select(article.getByText("The last paragraph"));
    await button("Thought").tap();
    await reader.getByRole("textbox").fill("Which summary?");
    await button("Keep thought").tap();
    await mock.waitForCall("store_annotations");
    await replace(PLAN_TEXT + "\nThe last paragraph is a short summary.\n");
    await button("Thoughts · 1").tap();
    await expect(reader.locator(".question-sheet")).toContainText("Needs review");
    await button("Reattach thought…").tap();
    await expect(reader.locator(".sc-review")).not.toContainText("Possible match");
    await button("Choose passage").tap();
    const copies = article.getByText("The last paragraph");
    await select(copies.last());
    await button("Compare passages").tap();
    await expect(reader.locator(".sc-review blockquote small")).toHaveText(["Plan · Passage 5", "Plan · Passage 6"]);
    await expect(copies.last()).not.toHaveClass(/question-mark/);
    await button("Reattach thought").tap();
    await expect(copies.last()).toHaveClass(/question-mark/);
    await expect(copies.first()).not.toHaveClass(/question-mark/);
    await expect.poll(record).toMatchObject({ notes: [{
      text: "Which summary?", passage: { match: { block: Number(await copies.last().getAttribute("data-block")) } },
    }] });
    await button("Undo").tap();
    await expect(copies.last()).not.toHaveClass(/question-mark/);
    await button("Contents").tap();
    await button("Reattach thought…").tap();
    await button("Choose passage").tap();
    await button("Cancel").tap();
    await expect(reader.getByRole("region", { name: "Reading pane" })).toBeFocused();
    expect(await mock.documentWrites()).toEqual([]);
  });
});

test("a draft keeps its text and identity while reattaching and a new revision cancels an unconfirmed comparison", async ({ page, mock }) => {
  const { reader, article, button, replace, record } = await read(page, mock);
  const input = reader.getByRole("textbox");
  await article.getByText("The second paragraph").evaluate(el => {
    const node = el.firstChild!;
    const from = node.textContent!.indexOf("work");
    getSelection()!.setBaseAndExtent(node, from, node, from + 4);
  });
  await button("Question").click();
  await input.fill("What work?");
  await page.keyboard.press("Escape");
  await expect.poll(record).toMatchObject({ draft: { text: "What work?" } });
  const initial = await record();
  const updated = PLAN_TEXT.replace("work is split", "work is divided");
  await replace(updated);
  await button("Resume question").click();
  await button("Reattach draft…").click();
  const comparison = reader.locator(".sc-review blockquote");
  await expect(comparison).toHaveText([/work is split/, /work is divided/]);
  await expect(comparison.locator("mark")).toHaveText(["work", "work"]);
  await replace(updated.replace("divided", "distributed"));
  await expect(button("Reattach draft")).toHaveCount(0);
  expect(await record()).toEqual(initial);
  await button("Resume question").click();
  await button("Reattach draft…").click();
  await expect(comparison.last()).toContainText("distributed");
  await button("Reattach draft").click();
  await expect.poll(record).toMatchObject({
    notes: [], draft: { id: initial.draft!.id, text: "What work?", passage: { quote: "work", after: expect.stringContaining("distributed") } },
  });
  await expect(article.locator(".question-mark")).toHaveCount(0);
  await button("Undo").click();
  await expect.poll(record).toEqual(initial);
  await button("Resume question").click();
  await expect(input).toHaveValue("What work?");
  await expect(button("Reattach draft…")).toBeVisible();
  expect(await mock.documentWrites()).toEqual([]);
});
