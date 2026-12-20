import type { Page } from "@playwright/test";
import { LAST_REFERENCE, scorroReport } from "../bench/scorro-report";
import { BASE, IDEAS, PLAN, PLAN_TEXT, ROOT, dragSelect, editor, expect, modeButton, tabButton, test, typeAtEnd, type Mock } from "./fixtures";

const reader = (page: Page) => page.getByRole("dialog", { name: "Scorro Reader" });
const article = (page: Page) => reader(page).locator(".scorro-page");

async function openFromMenu(page: Page, mock: Mock) {
  await mock.emit("menu-action", "scorro");
  // Poll just the surface while it grows. Resolving roles across the entire
  // report on each frame competes with the work this assertion waits for.
  await expect(page.locator("dialog .scorro-reader")).toHaveAttribute("data-state", "ready");
}

test("the palette opens a read-only page and Escape returns to the same editor without a write", async ({ page, mock }) => {
  const original = await editor(page).elementHandle();
  await page.keyboard.press("Control+k");
  await page.keyboard.type("Scorro");
  await page.getByRole("dialog").getByText("Try Scorro Reader").click();
  await expect(article(page)).toContainText("The first paragraph says");
  await expect(article(page).locator("[contenteditable=true]")).toHaveCount(0);
  // showModal keeps the background mounted but inert, including programmatic focus.
  await modeButton(page, "Edit").focus();
  await expect(reader(page).getByRole("region", { name: "Reading pane" })).toBeFocused();
  await page.keyboard.press("Control+f");
  await expect(reader(page).locator(".sc-find input")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(reader(page).locator(".sc-find")).toHaveCount(0);
  await mock.emit("menu-action", "mode-source");
  await page.keyboard.press("Escape");
  await expect(reader(page)).toHaveCount(0);
  await expect(modeButton(page, "Read")).toHaveAttribute("aria-pressed", "true");
  expect(await original!.evaluate(node => node.isConnected)).toBe(true);
  expect(await mock.documentWrites()).toEqual([]);
  await page.keyboard.press("Control+s");
  const [save] = await mock.waitForCall("save_document");
  expect(save.args).toEqual({ path: PLAN, text: PLAN_TEXT, expected: await mock.hash(PLAN_TEXT) });
  expect(await mock.writes()).toEqual([]);
  expect(await mock.disk(PLAN)).toBe(PLAN_TEXT);
});

test("the unsaved rich draft is readable, with focus and undo preserved on return", async ({ page, mock }) => {
  await modeButton(page, "Edit").click();
  const paragraph = editor(page).getByText("The first paragraph");
  await typeAtEnd(page, paragraph, " Private draft.");
  await openFromMenu(page, mock);
  await expect(article(page)).toContainText("Private draft.");
  await mock.emit("menu-action", "save");
  await mock.emit("menu-action", "undo");
  await page.keyboard.press("Control+3");
  await reader(page).getByRole("button", { name: "Close reader" }).click();
  await expect(editor(page)).toBeFocused();
  await expect(paragraph).toContainText("Private draft.");
  // On subsequent opens the reader module is already cached.
  await openFromMenu(page, mock);
  await expect(reader(page).getByRole("region", { name: "Reading pane" })).toBeFocused();
  await page.keyboard.press("Escape");
  await page.keyboard.press("Control+z");
  await expect(paragraph).not.toContainText("Private draft.");
  expect(await mock.documentWrites()).toEqual([]);
});

for (const command of ["menu", "palette"]) {
  test(`a Read selection survives a separate selection in Scorro opened from the ${command}`, async ({ page, mock }) => {
    await dragSelect(page, editor(page).getByText("The first paragraph"), 200, 4);
    const picked = () => page.evaluate(() => {
      const s = window.getSelection()!;
      return { text: s.toString(), anchor: s.anchorOffset, focus: s.focusOffset };
    });
    const original = await picked();
    expect(original.text).toContain("first paragraph");
    await expect(page.getByRole("group", { name: "Ask about selection" })).toBeVisible();
    if (command === "menu") await openFromMenu(page, mock);
    else {
      await page.keyboard.press("Control+k");
      await page.keyboard.type("Scorro");
      await page.keyboard.press("Enter");
    }
    await article(page).getByText("The second paragraph").click();
    await dragSelect(page, article(page).getByText("The second paragraph"));
    expect((await picked()).text).toContain("second paragraph");
    await page.keyboard.press("Escape");
    await expect(reader(page)).toHaveCount(0);
    expect(await picked()).toEqual(original);
    await expect(page.getByRole("group", { name: "Ask about selection" })).toBeVisible();
    expect(await mock.documentWrites()).toEqual([]);
  });
}

test("a newer Read revision never inherits the previous selection", async ({ page, mock }) => {
  await dragSelect(page, editor(page).getByText("The first paragraph"));
  await expect(page.getByRole("group", { name: "Ask about selection" })).toBeVisible();
  await openFromMenu(page, mock);
  await dragSelect(page, article(page).getByText("The second paragraph"));
  await mock.changeOnDisk(PLAN, PLAN_TEXT + "\nAn additional passage.\n");
  await reader(page).getByRole("button", { name: "Read updated version" }).click();
  await expect(article(page)).toContainText("An additional passage.");
  await page.keyboard.press("Escape");
  await expect(reader(page)).toHaveCount(0);
  await expect(page.getByRole("group", { name: "Ask about selection" })).toHaveCount(0);
  expect(await page.evaluate(() => window.getSelection()?.toString())).toBe("");
  expect(await mock.documentWrites()).toEqual([]);
});

test("a watcher update leaves the page alone until the reader chooses the newer version", async ({ page, mock }) => {
  await openFromMenu(page, mock);
  const updated = "# A different plan\n\nThe new text from disk.\n";
  await mock.changeOnDisk(PLAN, updated);
  const refresh = reader(page).getByRole("button", { name: "Read updated version" });
  await expect(refresh).toBeVisible();
  await expect(article(page)).toContainText("The first paragraph says");
  await refresh.click();
  await expect(article(page)).toContainText("The new text from disk.");
  await expect(refresh).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(editor(page)).toContainText("The new text from disk.");
  expect(await mock.documentWrites()).toEqual([]);
});

test("a blocked worker leaves the original draft available and the next open can retry", async ({ page, mock }) => {
  await modeButton(page, "Edit").click();
  await typeAtEnd(page, editor(page).getByText("The first paragraph"), " Keep this draft.");
  // Keep workers unavailable through both speculative startup and the actual load.
  const restoreWorker = await page.evaluateHandle(() => {
    const original = window.Worker;
    window.Worker = new Proxy(original, {
      construct() {
        throw new DOMException("Test worker unavailable", "SecurityError");
      },
    });
    return () => { window.Worker = original; };
  });
  await mock.emit("menu-action", "scorro");
  await expect(reader(page).getByRole("alert")).toContainText("The source is unchanged.");
  await restoreWorker.evaluate(restore => restore());
  await page.keyboard.press("Escape");
  await expect(editor(page)).toBeFocused();
  await expect(editor(page)).toContainText("Keep this draft.");
  await openFromMenu(page, mock);
  await expect(article(page)).toContainText("Keep this draft.");
  expect(await mock.documentWrites()).toEqual([]);
});

test("a conflicting disk change and Quit still protect the unsaved draft", async ({ page, mock }) => {
  await modeButton(page, "Edit").click();
  await typeAtEnd(page, editor(page).getByText("The first paragraph"), " Keep this edit.");
  await openFromMenu(page, mock);
  await mock.changeOnDisk(PLAN, "# Someone else's edit\n");
  await expect(reader(page).getByText("The file changed on disk.")).toBeVisible();
  await expect(article(page)).toContainText("Keep this edit.");
  await mock.emit("request-quit");
  await expect(reader(page)).toHaveCount(0);
  await expect(page.getByText("Save changes to plan.md?")).toBeVisible();
  await expect(page.getByRole("button", { name: "Cancel", exact: true })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByText("Save changes to plan.md?")).toHaveCount(0);
  await expect(editor(page)).toContainText("Keep this edit.");
  expect(await mock.calls("quit")).toEqual([]);
  expect(await mock.documentWrites()).toEqual([]);
  expect(await mock.disk(PLAN)).toBe("# Someone else's edit\n");
});

test.describe("local Markdown links", () => {
  test.use({ config: { ...BASE, confirmLinks: true, files: { ...BASE.files, [PLAN]: "# Plan\n\n[Read ideas](ideas.md) or [return here](plan.md#plan)\n" } } });
  test("a confirmed link goes through the native grant path and leaves the old reader behind", async ({ page, mock }) => {
    await openFromMenu(page, mock);
    // A background arrival cannot displace the reader. Explicit navigation can.
    await mock.queue([{ path: IDEAS, directory: false, source: false, append: false, stops: [] }]);
    await expect(tabButton(page, "ideas.md")).toBeAttached();
    await expect(article(page)).toContainText("Read ideas");
    expect(await mock.calls("open_link")).toEqual([]);
    await article(page).getByRole("link", { name: "Read ideas" }).click();
    expect(await mock.calls("open_link")).toEqual([]);
    await reader(page).getByRole("button", { name: "Open link" }).click();
    expect((await mock.waitForCall("open_link"))[0].args).toEqual({ document: PLAN, reference: "ideas.md" });
    await expect(reader(page)).toHaveCount(0);
    await expect(editor(page)).toContainText("A list of things to try later.");
    await expect(tabButton(page, "ideas.md")).toBeFocused();
    await tabButton(page, "plan.md").click();
    await expect(reader(page)).toHaveCount(0);
    await expect(editor(page)).toContainText("Read ideas");
    await openFromMenu(page, mock);
    await article(page).getByRole("link", { name: "return here" }).click();
    await reader(page).getByRole("button", { name: "Open link" }).click();
    await expect(reader(page)).toHaveCount(0);
    await expect(tabButton(page, "plan.md")).toHaveAttribute("aria-current", "page");
    expect(await mock.documentWrites()).toEqual([]);
  });
});

test.describe("Markdown that stays in Source", () => {
  const text = "# Notes\n\n<button>Plain text</button>\n\n[Unsupported](file:///notes.md)\n";
  test.use({ config: { ...BASE, files: { ...BASE.files, [PLAN]: text }, open: [] } });
  test("raw markup and unsupported links stay inert, and the fidelity gate remains in force", async ({ page, mock }) => {
    await page.getByRole("complementary", { name: "Document sidebar" }).getByRole("button", { name: "plan.md" }).click();
    await expect(modeButton(page, "Source")).toHaveAttribute("aria-pressed", "true");
    await expect(modeButton(page, "Read")).toHaveAttribute("aria-disabled", "true");
    await openFromMenu(page, mock);
    await expect(article(page)).toContainText("<button>Plain text</button>");
    await expect(article(page)).toContainText("Unsupported");
    await expect(article(page).locator("button, a, [href]")).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(modeButton(page, "Source")).toHaveAttribute("aria-pressed", "true");
    await expect(modeButton(page, "Read")).toHaveAttribute("aria-disabled", "true");
    expect(await mock.calls("open_link")).toEqual([]);
    expect(await mock.documentWrites()).toEqual([]);
    expect(await mock.disk(PLAN)).toBe(text);
  });
});

test.describe("a report beyond both Crepe limits", () => {
  const path = ROOT + "/observations.md";
  const report = scorroReport();
  test.use({ config: { ...BASE, files: { ...BASE.files, [path]: report }, open: [] } });
  test("the separate reader leaves Source mounted at the same position with the same limits", async ({ page, mock }) => {
    await page.getByRole("complementary", { name: "Document sidebar" }).getByRole("button", { name: "observations.md" }).click();
    await expect(modeButton(page, "Source")).toHaveAttribute("aria-pressed", "true");
    const source = page.locator(".monaco-editor");
    await source.locator(".view-line").first().click();
    await page.keyboard.press("Control+End");
    await expect(source.locator(".view-lines")).toContainText(LAST_REFERENCE);
    const original = await source.elementHandle();
    await mock.emit("menu-action", "scorro");
    // Check the opening screen and completion separately, as in the playground.
    await expect(article(page).locator("h1")).toHaveText("Meridian observations");
    await expect(page.locator("dialog .scorro-reader")).toHaveAttribute("data-state", "ready");
    await expect(article(page).locator("p[data-block]").last()).toHaveText(LAST_REFERENCE);
    await page.keyboard.press("Escape");
    await expect(modeButton(page, "Source")).toHaveAttribute("aria-pressed", "true");
    for (const mode of ["Read", "Edit"] as const) await expect(modeButton(page, mode)).toHaveAttribute("aria-disabled", "true");
    expect(await original!.evaluate(node => node.isConnected)).toBe(true);
    await expect(source.locator(".view-lines")).toContainText(LAST_REFERENCE);
    expect(await mock.documentWrites()).toEqual([]);
    expect(await mock.disk(path)).toBe(report);
  });
});

test("marks and a draft belong to one open tab and never write the Markdown", async ({ page, mock }) => {
  const button = (name: string) => reader(page).getByRole("button", { name, exact: true });
  await openFromMenu(page, mock);
  const first = article(page).getByText("The first paragraph");
  const second = article(page).getByText("The second paragraph");
  await first.evaluate(el => document.getSelection()!.selectAllChildren(el));
  await button("Highlight").click();
  await second.evaluate(el => document.getSelection()!.selectAllChildren(el));
  await button("Question").click();
  const input = reader(page).getByRole("textbox", { name: "Your question" });
  await input.fill("Who owns the outline?");
  await button("Close reader").click();
  await openFromMenu(page, mock);
  await button("Resume question").click();
  await expect(input).toHaveValue("Who owns the outline?");
  await button("Keep question").click();
  await expect(second).toHaveClass(/question-mark/);
  const markedText = () => page.evaluate(() => [...CSS.highlights.get("scorro-highlights") ?? []].map(String));
  await expect.poll(markedText).toEqual([await first.textContent()]);
  const last = article(page).getByText("The last paragraph");
  await last.evaluate(el => document.getSelection()!.selectAllChildren(el));
  await button("This answers…").click();
  await reader(page).getByRole("button", { name: /Who owns the outline/ }).click();
  await button("Close reader").click();
  await openFromMenu(page, mock);
  await button("Questions · 1").click();
  await expect(button("Go to answer")).toContainText("The last paragraph");
  await button("Remove").click();
  await expect(last).not.toHaveClass(/question-mark/);
  await button("Undo").click();
  await expect(last).toHaveClass(/question-mark/);
  await button("Close reader").click();
  await expect.poll(markedText).toEqual([]);
  await expect(editor(page)).toContainText("The first paragraph");
  expect(await mock.disk(PLAN)).toBe(PLAN_TEXT);
  await page.getByRole("button", { name: "Close plan.md" }).click();
  await expect(editor(page)).toHaveCount(0);
  await mock.queue([{ path: PLAN, directory: false, source: false, append: false, stops: [] }]);
  await expect(editor(page)).toContainText("The first paragraph");
  await openFromMenu(page, mock);
  await expect(button("Questions · 1")).toHaveCount(0);
  await button("Contents").click();
  await expect(button("Remove highlight")).toHaveCount(0);
  expect(await mock.documentWrites()).toEqual([]);
});

test("a verified highlight follows its passage and a missing one keeps only its original quote", async ({ page, mock }) => {
  await openFromMenu(page, mock);
  const button = (name: string) => reader(page).getByRole("button", { name, exact: true });
  const first = article(page).getByText("The first paragraph");
  await first.evaluate(el => document.getSelection()!.selectAllChildren(el));
  await button("Highlight").click();
  await mock.changeOnDisk(PLAN, PLAN_TEXT.replace("# Plan", "# Plan\n\nA new opening."));
  await button("Read updated version").click();
  await expect(article(page)).toContainText("A new opening.");
  await expect.poll(() => first.evaluate(el => {
    const range = [...CSS.highlights.get("scorro-highlights") ?? []][0];
    return range && el.contains(range.startContainer);
  })).toBe(true);
  await mock.changeOnDisk(PLAN, "# Replacement\n\nNew content.\n");
  await button("Read updated version").click();
  await expect(article(page)).toContainText("New content.");
  await button("Contents").click();
  const quote = reader(page).getByRole("button", { name: /Check original passage.*The first paragraph/ });
  await expect(quote).toBeDisabled();
  expect(await page.evaluate(() => CSS.highlights.has("scorro-highlights"))).toBe(false);
  await button("Remove highlight").click();
  await expect(quote).toHaveCount(0);
  await button("Undo").click();
  await expect(quote).toBeDisabled();
  expect(await mock.documentWrites()).toEqual([]);
});

test.describe("same revision resume", () => {
  const text = Array.from({ length: 36 }, (_, i) => "## Part " + i + "\n\nThis is paragraph " + i + ".\n\n").join("");
  test.use({ config: { ...BASE, files: { ...BASE.files, [PLAN]: text } } });
  test("reopening Scorro restores the bookmarked section without adding a Back entry", async ({ page, mock }) => {
    const button = (name: string) => reader(page).getByRole("button", { name, exact: true });
    await openFromMenu(page, mock);
    await button("Contents").click();
    await button("Part 24").click();
    await expect(button("Part 24")).toHaveAttribute("aria-current", "location");
    await button("Bookmark this passage").click();
    await button("Close reader").click();
    await openFromMenu(page, mock);
    await expect(article(page).getByRole("heading", { name: "Part 24" })).toBeInViewport();
    await expect(button("Remove bookmark")).toBeVisible();
    await expect(button("Back")).toHaveCount(0);
  });
});
