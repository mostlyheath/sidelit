import { expect, test, type Locator } from "@playwright/test";
import { scorroReport } from "../bench/scorro-report";

async function select(passage: Locator) {
  await passage.scrollIntoViewIfNeeded();
  await passage.evaluate(el => document.getSelection()!.selectAllChildren(el));
}

for (const width of [390, 1280]) {
  test("keep a private question, answer it from a later passage and return at " + width, async ({ page }) => {
    await page.setViewportSize({ width, height: 790 });
    await page.goto("/playground/?sample=experts");
    const button = (name: string) => page.getByRole("button", { name, exact: true });
    const article = page.locator("article");
    const start = article.getByText("Imagine a model", { exact: false });
    const later = article.getByText("Suppose two of your experts", { exact: false });
    const question = "Why aren't there eight copies on the wire?";
    const input = page.getByRole("textbox", { name: "Your question" });
    await select(start);
    await button("Question").click();
    await input.fill(question);
    await page.keyboard.press("Escape");
    await select(later);
    await button("Resume question").click();
    await expect(input).toHaveValue(question);
    await expect(page.locator(".question-sheet blockquote")).toContainText("Imagine a model");
    await button("Keep question").click();
    const chooseEvidence = async () => {
      await select(later);
      const position = await page.locator(".sc-scroll").evaluate(el => el.scrollTop);
      await button("This answers…").click();
      await expect(page.locator(".question-sheet blockquote")).toContainText("Suppose two");
      await page.getByRole("button", { name: /eight copies/ }).click();
      expect(await page.locator(".sc-scroll").evaluate(el => el.scrollTop)).toBe(position);
      await expect(later).toHaveClass(/question-mark/);
    };
    await chooseEvidence();
    await button("Undo").click();
    await expect(later).not.toHaveClass(/question-mark/);
    await chooseEvidence();
    await button("Questions · 1").click();
    await button("Go to question").click();
    await expect(start).toBeInViewport();
    await button("Back").click();
    await expect(later).toBeInViewport();
    await button("Questions · 1").click();
    await button("Reopen").click();
    await expect(button("Go to answer")).toHaveCount(0);
    await expect(page.locator(".question-entry")).toContainText(question);
    await button("Close questions").click();
    const replace = () => page.locator("input[type=file]").setInputFiles({
      name: "next.md", mimeType: "text/markdown", buffer: Buffer.from("# Next document"),
    });
    page.once("dialog", dialog => dialog.dismiss());
    await replace();
    await expect(start).toBeAttached();
    await expect(button("Questions · 1")).toBeVisible();
    page.once("dialog", dialog => dialog.accept());
    await replace();
    await expect(article).toContainText("Next document");
    await expect(button("Questions · 1")).toHaveCount(0);
    expect(await page.evaluate(() => localStorage.length + sessionStorage.length)).toBe(0);
  });
}

test("return to selected words deep inside a long paragraph", async ({ page }) => {
  await page.goto("/playground/?sample=experts");
  const text = "A long passage continues. ".repeat(450) + "**Selected words** " + "It continues. ".repeat(300);
  await page.locator("input[type=file]").setInputFiles({ name: "report.md", mimeType: "text/markdown", buffer: Buffer.from(text) });
  const selected = page.locator("article strong", { hasText: "Selected words" });
  await select(selected);
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  await button("Question").click();
  await page.getByRole("textbox").fill("Which words?");
  await button("Keep question").click();
  await page.locator(".sc-scroll").evaluate(el => { el.scrollTop = 0; });
  await expect(selected).not.toBeInViewport();
  await button("Questions · 1").click();
  await button("Go to question").click();
  await expect(selected).toBeInViewport();
});

test("a question in an offscreen group returns to its exact block", async ({ page }) => {
  await page.goto("/playground/?sample=experts");
  await page.locator("input[type=file]").setInputFiles({
    name: "observations.md", mimeType: "text/markdown", buffer: Buffer.from(scorroReport(98)),
  });
  const paragraph = page.locator("article .sc-batch p[data-block]").filter({ hasText: /^Exposure 87\.3\./ });
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  await expect(paragraph).toBeAttached();
  await expect(page.locator(".scorro-reader")).toHaveAttribute("data-state", "ready");
  await select(paragraph);
  await button("Question").click();
  await expect(page.locator(".question-sheet blockquote")).toContainText("Exposure 87.3.");
  await page.getByRole("textbox").fill("Is the offset stable?");
  await button("Keep question").click();
  await expect(paragraph).toHaveClass(/question-mark/);
  await page.locator(".sc-scroll").evaluate(el => { el.scrollTop = 0; });
  await expect(paragraph).not.toBeInViewport();
  await button("Questions · 1").click();
  await button("Go to question").click();
  await expect(paragraph).toBeInViewport();
  await button("Back").click();
  await expect(page.locator("article h1")).toBeInViewport();
});
