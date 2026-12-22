import { expect, test, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";

async function report(page: Page, text: string) {
  await page.goto("/playground/");
  await page.locator("input[type=file]").setInputFiles({
    name: "Evidence.md", mimeType: "text/markdown", buffer: Buffer.from("# Evidence\n\n" + text),
  });
  await expect(page.locator(".scorro-page h1").first()).toHaveText("Evidence");
  await expect(page.locator(".scorro-reader")).toHaveAttribute("data-state", "ready");
  await page.evaluate(() => document.fonts.ready);
  return page.getByRole("region", { name: "Reference" });
}

const filler = "Each observation has its own uncertainty. ".repeat(10) + "\n\n";
const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

for (const width of [320, 1280]) {
  test("return to the exact citation, even after Forward and reflow at " + width, async ({ page }) => {
    await page.setViewportSize({ width, height: 720 });
    const panel = await report(page, "First reference.[^r]\n\n" + filler.repeat(4) +
      "The other claim.[^r]\n\n" + filler.repeat(6) +
      "[^r]: **Independent** trials with $p_i$ and `n`.\n\n    A second paragraph.\n\n" + filler.repeat(3));
    const link = page.getByRole("link", { name: "Footnote 1" }).nth(1);
    await link.evaluate(el => el.scrollIntoView({ block: "center" }));
    const y = () => link.evaluate(el => el.getBoundingClientRect().top);
    const before = await y();
    await link.press("Enter");
    await expect(panel).toContainText("A second paragraph.");
    await expect(panel.locator("strong")).toHaveText("Independent");
    await expect(panel.locator("code")).toHaveText("n");
    await expect(panel.locator(".katex")).toHaveCount(1);
    await expect(button(page, "Close reference")).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(link).toBeFocused();
    expect(Math.abs(await y() - before)).toBeLessThan(2);
    await expect(button(page, "Back")).toHaveCount(0);
    await link.click();
    await button(page, "Go to passage").click();
    const back = button(page, "Back to citation");
    await expect(back).toBeInViewport();
    await back.click();
    await expect(link).toBeFocused();
    expect(Math.abs(await y() - before)).toBeLessThan(2);
    await button(page, "Forward").click();
    await expect(back).toBeInViewport();
    await page.setViewportSize({ width: width === 320 ? 900 : 380, height: 720 });
    await expect(page.locator(".scorro-page")).toHaveCSS("font-size", width === 320 ? "20px" : "18px");
    await button(page, "Back").click();
    await expect(link).toBeFocused();
    expect(Math.abs(await y() - before)).toBeLessThan(3);
    await expect(back).toHaveCount(0);
  });
}

test("section previews have bounded, inert prose and never borrow the next section", async ({ page }) => {
  const panel = await report(page, "[Results](#results) [Empty](#empty) [Broken](#missing)\n\n## Empty\n\n## Results\n\n" +
    "*Observed* at $x_i$ by [a source](https://example.invalid) with ![plot](plot.png). " + "more ".repeat(400) + "END");
  await page.getByRole("link", { name: "Results" }).click();
  await expect(panel.locator("em")).toHaveText("Observed");
  await expect(panel.locator(".katex")).toHaveCount(1);
  await expect(panel).toContainText("a source with plot.");
  await expect(panel).not.toContainText("END");
  await expect(panel.locator("a, img, [src], [href]")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await page.getByRole("link", { name: "Empty" }).click();
  await expect(panel).not.toContainText("Observed");
  await page.keyboard.press("Escape");
  await page.getByRole("link", { name: "Broken" }).click();
  await expect(panel).toContainText("Section unavailable");
  await expect(button(page, "Go to passage")).toHaveCount(0);
});

test("a reference-style link shows its title and copies only the destination without fetching it", async ({ page }) => {
  const attempted: string[] = [];
  page.on("request", request => { if (request.url().includes("example.invalid")) attempted.push(request.url()); });
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  const url = "https://example.invalid/paper?x=1&y=2#results";
  const panel = await report(page, '[Study][s]\n\n[s]: ' + url + ' "Replication report"');
  const link = page.getByRole("link", { name: "Study" });
  await link.click();
  await expect(panel).toContainText("Replication report");
  await expect(panel).toContainText(url);
  await expect(button(page, "Open link")).toBeVisible();
  await button(page, "Copy link").click();
  await expect(button(page, "Copied")).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(url);
  await page.keyboard.press("Escape");
  await expect(link).toBeFocused();
  expect(attempted).toEqual([]);
});

test("Find paints the precise words inside a footnote with inline math", async ({ page }) => {
  await report(page, "Method.[^m]\n\n" + filler.repeat(6) + "[^m]: Given $x_i$, use the **weighted mean**.");
  const paint = (name: string) => page.locator(".scorro-footnote strong").evaluate((el, name) =>
    getComputedStyle(el, "::highlight(" + name + ")").backgroundColor, name);
  const empty = await paint("scorro-found");
  await button(page, "Find in document").click();
  await page.getByRole("textbox").fill("weighted mean");
  await expect.poll(() => page.evaluate(() => Array.from(CSS.highlights.get("scorro-found") ?? []).join(""))).toBe("weighted mean");
  await expect(page.locator(".scorro-footnote")).toBeInViewport();
  const found = await paint("scorro-found");
  expect(found).not.toBe(empty);
  await page.keyboard.press("Escape");
  await expect.poll(() => paint("scorro-found")).toBe(empty);
  await page.locator(".scorro-footnote strong").evaluate(el => document.getSelection()!.selectAllChildren(el));
  await button(page, "Highlight").click();
  await expect.poll(() => page.evaluate(() => Array.from(CSS.highlights.get("scorro-highlights") ?? []).join(""))).toBe("weighted mean");
  expect(await paint("scorro-highlights")).toBe(found);
  expect(await page.locator("article p").first().evaluate(el =>
    getComputedStyle(el, "::highlight(scorro-highlights)").backgroundColor)).toBe(empty);
});

test("the sampling report previews the equation introduced by the linked paragraph in the margin", async ({ page }) => {
  const panel = await report(page, readFileSync("samples/Aliasing.md", "utf8"));
  await expect(page.locator("article img")).toHaveCount(0);
  await expect(page.locator("article .scorro-math:not(.scorro-display)[data-tex^='2']")).not.toHaveCount(0);
  await page.getByRole("link", { name: "the phase calculation" }).click();
  await expect(panel.locator(".katex-display")).toHaveCount(1);
  const edge = await page.locator("article").evaluate(el => el.getBoundingClientRect().right);
  expect((await panel.boundingBox())!.x).toBeGreaterThan(edge);
});
