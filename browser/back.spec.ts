import type { Page } from "@playwright/test";
import { BASE, IDEAS, PLAN, ROOT, editor, expect, modeButton, tabButton, test, typeAtEnd } from "./fixtures";

const gap = Array.from({ length: 50 }, (_, i) => `Paragraph ${i}.\n\n`).join("");
const plan = `# Plan\n\n[Skip ahead](#later) · [Plain link](ideas.md) · [Code](sample.ts#L90)\n\n${gap}## Later\n\n[Next paper](ideas.md#results)\n\n${gap}## End\n`;
const ideas = `# Ideas\n\n${gap}## Results\n\nOne discovery[^one].\n\n${gap}[^one]: The definition.\n`;
const files = { [PLAN]: plan, [IDEAS]: ideas, [ROOT + "/sample.ts"]: Array.from({ length: 200 }, (_, i) => `row${i + 1};`).join("\n") };
test.use({ config: { ...BASE, files, confirmLinks: true, open: [PLAN, IDEAS] } });

const back = (page: Page) => page.keyboard.press("Control+Meta+ArrowLeft");
const forward = (page: Page) => page.keyboard.press("Control+Meta+ArrowRight");
const top = (page: Page) => page.locator(".rich-editor").evaluate(el => el.scrollTop);
const heading = (page: Page, name: string) => editor(page).getByRole("heading", { name, exact: true });
const outline = async (page: Page, name: string) => {
  await page.getByRole("group", { name: "Sidebar view" }).getByText("Outline").click();
  await page.locator(".outline-list").getByText(name, { exact: true }).click();
};

// Read the actual store already loaded by Vite. No test API in the app.
const draft = (page: Page) => page.evaluate(async path => {
  const { documents } = await import("/src/open-documents.ts" as string) as typeof import("../src/open-documents");
  const { text, revision } = documents.get(path)!;
  return { text, revision };
}, PLAN);

test("links in Edit and Read retrace across open tabs without editing or replacing the page", async ({ page, mock }) => {
  await modeButton(page, "Edit").click();
  await typeAtEnd(page, editor(page).locator("h1"), " draft");
  const before = await draft(page);
  expect(before.revision).toBeGreaterThan(0);
  const original = await editor(page).elementHandle();
  await editor(page).getByText("Skip ahead").click();
  await expect(heading(page, "Later")).toBeInViewport();
  const later = await top(page);
  await back(page);
  await expect(heading(page, "Plan draft")).toBeInViewport();
  await forward(page);
  await expect.poll(() => top(page)).toBeCloseTo(later, -1);
  expect(await original!.evaluate(node => node.isConnected)).toBe(true);

  await editor(page).getByText("Next paper").click();
  await expect(heading(page, "Results")).toBeInViewport();
  const results = await top(page);
  // Forward must remember the arrival, even if we scroll before going back.
  await page.locator(".rich-editor").evaluate(el => { el.scrollTop = 0; });
  await back(page);
  await expect(heading(page, "Later")).toBeInViewport();
  await forward(page);
  await expect(heading(page, "Results")).toBeInViewport();
  await expect.poll(() => top(page)).toBeCloseTo(results, -1);
  await back(page);
  await expect(heading(page, "Later")).toBeInViewport();
  await back(page);
  await expect(heading(page, "Plan draft")).toBeInViewport();
  expect(await draft(page)).toEqual(before);
  expect(await mock.documentWrites()).toEqual([]);
});

test("both footnote directions are jumps, including by keyboard and mouse buttons", async ({ page, mock }) => {
  await editor(page).getByText("Next paper").click();
  const ref = page.getByRole("link", { name: "Note 1", exact: true });
  const again = page.getByRole("link", { name: "Back to the text of note 1" });
  await expect(ref).toBeInViewport();
  await ref.click();
  await expect(again).toBeInViewport();
  await again.press("Enter");
  await expect(ref).toBeInViewport();
  await editor(page).dispatchEvent("mouseup", { button: 3 });
  await expect(again).toBeInViewport();
  await editor(page).dispatchEvent("mouseup", { button: 4 });
  await expect(ref).toBeInViewport();
  await back(page);
  await expect(again).toBeInViewport();
  await back(page);
  await expect(ref).toBeInViewport();
  expect(await mock.documentWrites()).toEqual([]);
});

test("a new outline jump cuts off Forward after a search result", async ({ page, mock }) => {
  await page.locator(".rich-editor").evaluate(el => { el.scrollTop = 314; });
  await page.keyboard.press("Control+Shift+f");
  await page.getByRole("combobox").fill("discovery");
  await page.getByRole("option").click();
  await expect(editor(page).getByText(/One discovery/)).toBeInViewport();
  await mock.emit("menu-action", "back");
  await expect(heading(page, "Plan")).toBeAttached();
  await expect.poll(() => top(page)).toBeCloseTo(314, -1);
  await outline(page, "End");
  await expect(heading(page, "End")).toBeInViewport();
  await page.keyboard.press("Control+k");
  await page.getByRole("combobox").fill("forward");
  await expect(page.getByRole("option")).toContainText(/nothing to go forward/i);
  await page.keyboard.press("Escape");
  await back(page);
  await expect.poll(() => top(page)).toBeCloseTo(314, -1);
});

test("a link without a fragment counts and closing the intermediate tab skips it", async ({ page }) => {
  await editor(page).getByText("Skip ahead").click();
  await expect(heading(page, "Later")).toBeInViewport();
  await editor(page).getByText("Plain link").click();
  await expect(heading(page, "Ideas")).toBeInViewport();
  await outline(page, "Results");
  await expect(heading(page, "Results")).toBeInViewport();
  await page.getByRole("button", { name: "Close ideas.md" }).click();
  await expect(tabButton(page, "plan.md")).toHaveAttribute("aria-current", "page");
  await page.locator(".rich-editor").evaluate(el => { el.scrollTop = 1000; });
  await back(page);
  await expect(heading(page, "Plan")).toBeInViewport();
  await back(page);
  await forward(page);
  await expect(heading(page, "Later")).toBeInViewport();
  await expect(tabButton(page, "ideas.md")).toHaveCount(0);
});

test("Forward restores the line in a text file over Monaco's last scroll", async ({ page }) => {
  await editor(page).getByText("Code").click();
  const lines = page.locator(".source-editor .view-lines");
  await expect(lines).toContainText("row90;", { timeout: 30_000 });
  await lines.getByText("row90;", { exact: true }).click();
  await page.keyboard.press("Control+Home");
  await expect(lines).not.toContainText("row90;");
  await back(page);
  await expect(heading(page, "Plan")).toBeInViewport();
  await forward(page);
  await expect(lines).toContainText("row90;");
});

test("a tab click, a handoff pointer and Find leave Back empty", async ({ page, mock }) => {
  await tabButton(page, "ideas.md").click();
  await mock.queue([{ path: IDEAS, handed: true, directory: false, source: false, append: false, stops: [{ find: "discovery" }] }]);
  await expect(heading(page, "Results")).toBeInViewport();
  await page.keyboard.press("Control+f");
  await page.getByRole("textbox", { name: "Find in document" }).fill("definition");
  await expect(editor(page).getByText(/The definition/)).toBeInViewport();
  await page.keyboard.press("Escape");
  await page.keyboard.press("Control+k");
  await page.getByRole("combobox").fill("go back");
  await expect(page.getByRole("option")).toContainText(/nothing to go back/i);
});

test("a clipboard page can retrace an outline jump without saving a place", async ({ page, mock }) => {
  await page.evaluate(text => { window.__mock.clipboard = text; }, plan);
  await mock.emit("menu-action", "clipboard");
  await expect(tabButton(page, "Clipboard")).toHaveAttribute("aria-current", "page");
  await outline(page, "Later");
  await expect(heading(page, "Later")).toBeInViewport();
  await back(page);
  await expect(heading(page, "Plan")).toBeInViewport();
  await forward(page);
  await expect(heading(page, "Later")).toBeInViewport();
  expect(JSON.stringify(await mock.calls("store_reading"))).not.toContain("clipboard://");
});

test.describe("remote links", () => {
  const report = "remote://arthur/home/me/report.md";
  test.use({ config: { ...BASE, remote: { machines: ["arthur"], files: { [report]: plan, "remote://arthur/home/me/ideas.md": ideas } } } });
  test("Back and Forward only visit the open tabs", async ({ page, mock }) => {
    await mock.fromHost("arthur", [{ path: report, directory: false, source: false, append: false, stops: [] }]);
    await tabButton(page, "report.md").click();
    await editor(page).getByText("Skip ahead").click();
    await expect(heading(page, "Later")).toBeInViewport();
    await editor(page).getByText("Next paper").click();
    await expect(heading(page, "Results")).toBeInViewport();
    const opened = await mock.calls("remote_open");
    await back(page);
    await expect(heading(page, "Later")).toBeInViewport();
    await forward(page);
    await expect(heading(page, "Results")).toBeInViewport();
    expect(await mock.calls("remote_open")).toEqual(opened);
    expect(await mock.localCallsWithRemote()).toEqual([]);
  });
});

test.describe("an HTML preview", () => {
  const html = ROOT + "/web.html";
  const long = "<p>One paragraph on this page</p>".repeat(80);
  test.use({ config: { ...BASE, files: { ...files, [html]: `<h1>Page</h1>${long}<h2>Appendix</h2>${long}` } } });
  test("the outline and Back scroll the existing frame", async ({ page }) => {
    // The isolated frame accepts messages from the desktop dev server. Here its parent is Playwright's Vite server.
    await page.route("http://preview.invalid/**", async route => {
      const id = new URL(route.request().url()).pathname.slice(1);
      const body = await page.evaluate(key => window.__mock.previews[key].replace("http://127.0.0.1:1420", location.origin), id);
      await route.fulfill({ contentType: "text/html", body });
    });
    await page.getByRole("complementary").getByText("web.html").click();
    const frame = page.frameLocator(".preview-frame");
    await expect(frame.getByText("Page", { exact: true })).toBeInViewport();
    await outline(page, "Appendix");
    await expect(frame.getByText("Appendix")).toBeInViewport();
    await back(page);
    await expect(frame.getByText("Page", { exact: true })).toBeInViewport();
    await forward(page);
    await expect(frame.getByText("Appendix")).toBeInViewport();
  });
});

test("after a mode change Back and Forward keep the current editor mounted", async ({ page }) => {
  await editor(page).getByText("Skip ahead").click();
  await expect(heading(page, "Later")).toBeInViewport();
  await modeButton(page, "Source").click();
  const lines = page.locator(".source-editor .view-lines");
  await expect(lines).toContainText("Plan", { timeout: 30_000 });
  const original = await lines.elementHandle();
  await back(page);
  await expect(lines).toContainText("Plan");
  await forward(page);
  await expect(lines).toContainText("Later");
  expect(await original!.evaluate(node => node.isConnected)).toBe(true);
});
