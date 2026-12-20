// Exercise the public reader through its independent consumer, with no desktop bridge or fixture backend.
import { expect, test, type Page } from "@playwright/test";

async function openReport(page: Page, text: string) {
  await page.goto("/playground/");
  await page.locator("input[type=file]").setInputFiles({
    name: "Example.md", mimeType: "text/markdown", buffer: Buffer.from("# Technical example\n\n" + text),
  });
  const article = page.locator(".scorro-page");
  await expect(article.getByRole("heading", { name: "Technical example" })).toBeVisible();
  await expect(page.locator(".scorro-reader")).toHaveAttribute("data-state", "ready");
  return article;
}

test("a glyph selection highlights the whole expression and copies its TeX once", async ({ page }) => {
  const tex = String.raw`y = \sum_{i \in S} w_i E_i(x)`;
  const article = await openReport(page, "For $x_i$, see above.\n\n$$\n" + tex + "\n$$");
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  const formula = article.locator(".scorro-display");
  await expect(formula).toHaveAttribute("aria-label", tex);
  await formula.locator(".mord").first().evaluate(el => {
    const range = document.createRange();
    range.selectNodeContents(el);
    getSelection()!.removeAllRanges();
    getSelection()!.addRange(range);
  });
  await expect(article.locator(".scorro-selected")).toHaveCount(1);
  await expect(formula).toHaveClass(/scorro-selected/);
  await expect(formula).not.toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
  await page.keyboard.press("ControlOrMeta+c");
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(tex);

  await article.locator("p").first().evaluate(el => getSelection()!.selectAllChildren(el));
  await expect(formula).not.toHaveClass(/scorro-selected/);
  await page.keyboard.press("ControlOrMeta+c");
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("For $x_i$, see above.");
});

test("a question can span a note marker and mixed math copy omits collapsed source", async ({ page }) => {
  const article = await openReport(page, [
    "Here $x$ matters.[^note] Then read.",
    "~~~mermaid\nflowchart LR\nA --> B\n~~~",
    "Continue here.",
    "[^note]: The definition.",
  ].join("\n\n"));
  await expect(article.locator("details > summary")).toBeVisible();
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await article.evaluate(el => {
    const [first, second] = el.querySelectorAll(":scope > p");
    document.getSelection()!.setBaseAndExtent(first, 0, second, second.childNodes.length);
  });
  await page.keyboard.press("ControlOrMeta+c");
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("Here $x$ matters. Then read.\nContinue here.");

  await article.locator("p").first().evaluate(el => document.getSelection()!.selectAllChildren(el));
  await page.getByRole("button", { name: "Question", exact: true }).click();
  await expect(page.locator(".question-sheet blockquote")).toContainText("Here x matters. Then read.");
});

test("phone geometry confines a wide table and preserves access to diagrams and footnotes", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 650 });
  const article = await openReport(page, [
    "Table and figure.[^source]",
    "| Left | Middle | Right |\n| --- | --- | ---: |\n| x | " + "Value".repeat(32) + " | 2 |",
    "```mermaid\nflowchart LR\nA[Alpha] --> B[Beta]\n```",
    "```mermaid\nno such diagram\n```",
    "[^source]: Evidence lives here.",
  ].join("\n\n"));
  await expect(article.locator("svg.pele")).toBeVisible();
  await expect(article.locator("svg.pele")).toContainText("Alpha");
  await expect(article.getByText("Diagram unavailable. Showing source.")).toBeVisible();
  await article.getByText("Diagram source").click();
  await expect(article.locator("details pre")).toContainText("-->");
  expect(await article.locator(".scorro-table").evaluate(el => el.scrollWidth > el.clientWidth)).toBe(true);
  expect(await page.locator(".sc-scroll").evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  await article.getByRole("link", { name: "Footnote 1" }).press("Enter");
  await expect(page.locator(".sc-cite")).toContainText("Evidence lives here.");
  await page.getByRole("button", { name: "Go to passage" }).click();
  await expect(article.locator(".scorro-footnote")).toBeInViewport();
});

test("authored HTML and unsafe links stay inert and no drawing loads an external asset", async ({ page }) => {
  const attempted: string[] = [];
  await page.route("https://external.invalid/**", route => {
    attempted.push(route.request().url());
    return route.abort();
  });
  const article = await openReport(page, [
    '<iframe src="https://external.invalid/frame"></iframe>',
    "![alt](https://external.invalid/image) [unsafe](javascript:bad) [reference][id]",
    "[id]: file:///unavailable",
    "$\\includegraphics{https://external.invalid/formula}$",
    '```mermaid\nflowchart LR\nA --> B\nclick A "https://external.invalid/node"\n```',
  ].join("\n\n"));
  await expect(article.locator("figure")).not.toContainText("Drawing diagram…");
  await expect(article.locator("iframe,img,script,style,foreignObject,[src],[href],[onload],[onclick]")).toHaveCount(0);
  await expect(article.getByRole("link")).toHaveCount(0);
  await expect(article).toContainText('<iframe src="https://external.invalid/frame">');
  expect(attempted).toEqual([]);
});

test("diagram zoom uses an isolated SVG, traps Escape and restores focus on a phone", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 590 });
  const article = await openReport(page, "```mermaid\nflowchart LR\nA[Alpha] --> B[Beta]\n```");
  const expand = article.getByRole("button", { name: "Expand diagram" });
  await expand.press("Enter");
  const dialog = article.getByRole("dialog", { name: "Expanded diagram" });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Close diagram" })).toBeFocused();
  await expect(dialog.locator("svg")).toContainText("Alpha");
  const ids = await article.locator("svg [id]").evaluateAll(els => els.map(el => el.id));
  expect(new Set(ids).size).toBe(ids.length);
  const view = dialog.getByRole("region");
  await expect(dialog.getByRole("button", { name: "Zoom out" })).toBeDisabled();
  await dialog.getByRole("button", { name: "Zoom in" }).click();
  await expect(dialog.locator("output")).toHaveText("200%");
  expect(await view.evaluate(el => el.scrollWidth > el.clientWidth && el.scrollLeft > 0)).toBe(true);
  await view.focus();
  await page.keyboard.press("0");
  await expect(dialog.locator("output")).toHaveText("100%");
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(expand).toBeFocused();
  await expand.click();
  await dialog.getByRole("button", { name: "Close diagram" }).click();
  await expect(expand).toBeFocused();
});

test("backward native selections use the original paragraph, source offsets and whole formula", async ({ page }) => {
  await page.goto("/playground/");
  const result = await page.evaluate(async () => {
    const { createRenderer, selectionAnchor } = await import("/packages/engine/src/render.ts" as string) as typeof import("@sidelit/scorro/render");
    const { parseDocument } = await import("/packages/engine/src/core.ts" as string) as typeof import("@sidelit/scorro");
    const line = "😀 *Read* $x_i$ and [check](private.md).";
    const doc = parseDocument({ id: "test", revision: "r1", text: line + "\n\n" + line });
    const page = document.createElement("article");
    document.body.append(page);
    const renderer = createRenderer(doc);
    page.append(renderer.renderBlock(0), renderer.renderBlock(1));
    const p = page.lastElementChild!;
    const selection = document.getSelection()!;
    selection.setBaseAndExtent(p.querySelector(":scope > span:last-of-type")!.firstChild!, 3, p.querySelector("em")!.firstChild!, 1);
    const backward = selectionAnchor(page, doc);
    selection.selectAllChildren(p.querySelector(".mord")!);
    const formula = selectionAnchor(page, doc);
    selection.selectAllChildren(page);
    const cross = selectionAnchor(page, doc);
    page.remove();
    return { backward, formula, cross };
  });
  expect(result.backward).toMatchObject({ quote: "ead x_i and che", source: "ead $x_i$ and che", match: { block: 1, start: 4 }, repeated: true });
  expect(result.formula).toMatchObject({ quote: "x_i", source: "$x_i$", match: { block: 1 } });
  expect(result.cross).toBeUndefined();
});

test("two independent pages can use different paper and fonts without sharing selection state", async ({ page }) => {
  await page.goto("/playground/");
  await expect(page.locator(".scorro-reader")).toHaveAttribute("data-state", "ready");
  const sample = await page.evaluate(async () => {
    const { createRenderer, installMathSelection, selectionAnchor } = await import("/packages/engine/src/render.ts" as string) as typeof import("@sidelit/scorro/render");
    const { parseDocument } = await import("/packages/engine/src/core.ts" as string) as typeof import("@sidelit/scorro");
    const doc = parseDocument({ id: "other", revision: "one", text: "# Another reader\n\nA separate selection." });
    const host = document.createElement("div"), article = document.createElement("article");
    host.className = "scorro";
    host.dataset.paper = "deep";
    host.style.setProperty("--sc-size", "26px");
    article.className = "scorro-page";
    host.append(article);
    document.body.append(host);
    const renderer = createRenderer(doc);
    article.append(renderer.renderBlock(0), renderer.renderBlock(1));
    const dispose = installMathSelection(article);
    document.getSelection()!.selectAllChildren(article.lastElementChild!);
    const first = document.querySelector("article")!;
    const result = {
      size: getComputedStyle(article).fontSize,
      otherSize: getComputedStyle(first).fontSize,
      independent: getComputedStyle(article).color !== getComputedStyle(first).color,
      quote: selectionAnchor(article, doc)?.quote,
      foreign: selectionAnchor(first, doc),
    };
    dispose();
    host.remove();
    return result;
  });
  expect(sample).toEqual({ size: "26px", otherSize: "20px", independent: true, quote: "A separate selection.", foreign: undefined });
});
