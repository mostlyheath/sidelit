import { BASE, dragSelect, editor, expect, modeButton, tabs, test, toolbar } from "./fixtures";

const answer = [
  "# Private answer", "", "The result is $x^2$.", "",
  "| Task | Result |", "| --- | --- |", "| Build | Passed |", "",
  "```sh", "pnpm check", "```", "",
  "```mermaid", "flowchart LR", "  A --> B", "```", "",
].join("\n");
const config = { ...BASE, root: "", open: [], clipboard: answer };
test.use({ config });

test.afterEach(async ({ mock }) => {
  const calls = await mock.calls();
  expect(calls.filter(c => /^(save_|store_|load_baseline|export_html|print_page|image_data|read_document|close_document|open_document|git_|link_targets|reveal_in_finder|agent_targets|pane_|claude_targets|claude_send|send_|log_error)/.test(c.cmd))).toEqual([]);
  expect(JSON.stringify(calls.map(c => c.args))).not.toMatch(/clipboard:\/\/|Private answer/);
});

test("the palette opens a temporary Read tab with Find and Outline", async ({ page, mock }) => {
  await page.keyboard.press("Meta+k");
  const palette = page.getByRole("dialog", { name: "Command Palette" });
  await palette.getByRole("combobox").fill("clipboard");
  await palette.getByRole("option", { name: /Read Markdown from Clipboard/ }).click();
  await expect(tabs(page).getByRole("button", { name: "Clipboard", exact: true })).toHaveAttribute("aria-current", "page");
  await expect(modeButton(page, "Read")).toHaveAttribute("aria-pressed", "true");
  await expect(editor(page).getByRole("table")).toContainText("Passed");
  await expect(editor(page).locator(".milkdown-code-block").first()).toContainText("pnpm check");
  await expect(editor(page).locator(".katex").first()).toBeVisible();
  await expect(editor(page).locator("svg.pele")).toBeVisible();
  await expect(modeButton(page, "Edit")).toHaveAttribute("aria-disabled", "true");
  await expect(modeButton(page, "Edit")).toHaveAccessibleDescription("Clipboard pages are for reading only");
  await expect(toolbar(page).getByRole("button", { name: "Request" })).toHaveCount(0);
  await page.keyboard.press("Control+k");
  for (const label of ["Edit", "Save", "Save As…", "Request…", "Notes", "Check Links…", "Compare with Commit…"]) {
    const item = palette.getByRole("option").filter({ has: page.locator(".palette-label").filter({ hasText: new RegExp("^" + label + "$") }) });
    await expect(item).toHaveAttribute("aria-disabled", "true");
    await expect(item).toContainText("Clipboard pages are for reading only");
  }
  await page.keyboard.press("Escape");
  await mock.emit("disk-changed");
  await page.keyboard.press("Control+s");
  await page.keyboard.press("Control+Shift+a");
  await dragSelect(page, editor(page).locator("h1"), 4, 90);
  await expect(page.getByRole("button", { name: "Explain" })).toHaveCount(0);
  await page.keyboard.press("Control+f");
  await page.getByRole("textbox", { name: "Find in document" }).fill("Passed");
  await expect(page.locator(".find-count")).toHaveText("1 of 1");
  await page.keyboard.press("Escape");
  const views = page.getByRole("group", { name: "Sidebar view" });
  if (!(await views.isVisible())) await mock.emit("menu-action", "sidebar");
  await views.getByText("Outline").click();
  await expect(page.locator(".outline-list")).toContainText("Private answer");
  await page.locator(".outline-list").getByText("Private answer").click();
  await page.evaluate(() => { window.__mock.clipboard = "# Another answer"; });
  await mock.emit("menu-action", "clipboard");
  await expect(editor(page)).toContainText("Another answer");
  await tabs(page).getByRole("button", { name: "Close Clipboard 2" }).click();
  await expect(editor(page)).toContainText("Private answer");
  await tabs(page).getByRole("button", { name: "Close Clipboard" }).click();
  await expect(tabs(page)).toHaveCount(0);
  await expect(editor(page)).toHaveCount(0);
});

test("empty text leaves no tab", async ({ page, mock }) => {
  await page.evaluate(() => { window.__mock.clipboard = ""; });
  await mock.emit("menu-action", "clipboard");
  await expect(page.getByText("The clipboard holds no text.")).toBeVisible();
  await expect(tabs(page)).toHaveCount(0);
});

test("only absolute web and mail links open, without a document or image read", async ({ page, mock }) => {
  await page.evaluate(() => {
    window.__mock.clipboard = [
      "[Local](plan.md) ![Sketch](image.png) [Web](https://example.org) [Mail](mailto:a@example.org)", "",
      '<p><a href="plan.md">Relative</a> <img src="a.png" alt="Picture"> <a href="http://example.org">Site</a></p>',
    ].join("\n");
  });
  await mock.emit("menu-action", "clipboard");
  const rich = editor(page);
  await expect(rich).toContainText("Local Sketch");
  await expect(rich.locator(".sidelit-html")).toContainText("Relative Picture");
  await expect(rich.locator("img:not(.ProseMirror-separator)")).toHaveCount(0);
  await expect(rich.getByRole("link")).toHaveCount(3);
  for (const name of ["Web", "Mail", "Site"]) await rich.getByRole("link", { name }).click();
  expect((await mock.calls("open_link")).map(c => c.args)).toEqual(
    ["https://example.org", "mailto:a@example.org", "http://example.org"].map(reference => ({ document: null, reference })));
});

test("the fidelity gate opens read-only Source", async ({ page, mock }) => {
  await page.evaluate(() => { window.__mock.clipboard = "---\nPrivate answer"; });
  await mock.emit("menu-action", "clipboard");
  await expect(modeButton(page, "Source")).toHaveAttribute("aria-pressed", "true");
  const lines = page.locator(".monaco-editor .view-lines");
  await expect(lines).toContainText("Private answer", { timeout: 25_000 });
  await lines.locator(".view-line").last().click();
  await page.keyboard.type("extra");
  await expect(lines).not.toContainText("extra");
});

test.describe("with recovery on", () => {
  test.use({ clock: true, config: { ...config, recovery: "on" } });
  test("neither timer writes a page", async ({ page, mock }) => {
    // Let the startup checkpoint finish before measuring what the tab does.
    await page.clock.runFor(600);
    await page.evaluate(() => { window.__mock.calls.length = 0; });
    await mock.emit("menu-action", "clipboard");
    await expect(editor(page)).toContainText("Private answer");
    await page.clock.runFor(3000);
    await page.keyboard.press("Control+w");
    await expect(tabs(page)).toHaveCount(0);
    await page.clock.runFor(600);
  });
});
