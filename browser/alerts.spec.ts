// GitHub alerts and footnotes are drawn over the page while reading (src/github-draw.ts) and never enter the draft.
import { BASE, ROOT, editor, expect, modeButton, tabs, test, toolbar } from "./fixtures";
import { NOTES_SAMPLE } from "./views/views";

const NOTES = `${ROOT}/Notes.md`;
test.use({ config: { ...BASE, files: { ...BASE.files, [NOTES]: NOTES_SAMPLE }, open: [NOTES] } });

const clean = async (page: import("@playwright/test").Page, mock: import("./fixtures").Mock) => {
  await expect(tabs(page).getByRole("img")).toHaveCount(0);
  await expect(toolbar(page).getByRole("button", { name: /^Save/ })).toHaveCount(0);
  expect(await mock.documentWrites()).toEqual([]);
  expect(await mock.disk(NOTES)).toBe(NOTES_SAMPLE);
};

test("Read draws each alert's kind as a word, not its marker", async ({ page, mock }) => {
  await expect(modeButton(page, "Read")).toHaveAttribute("aria-pressed", "true");
  const page_ = editor(page);
  const titles = page_.locator(".sidelit-alert-title");
  await expect(titles).toHaveText(["Note", "Tip", "Important", "Warning", "Caution", "Tip", "Caution"]);
  // What is drawn, as the person sees it: no alert shows its marker.
  const shown = await page_.locator("blockquote.sidelit-alert").evaluateAll((quotes) => quotes.map((quote) => (quote as HTMLElement).innerText));
  expect(shown.map((text) => text.split("\n")[0])).toEqual(["Note", "Tip", "Important", "Warning", "Caution", "Tip", "Caution"]);
  for (const text of shown) expect(text).not.toContain("[!");
  // Each alert's body reads on the line after its word.
  const note = page_.locator('blockquote[data-sidelit-alert="note"]');
  const [title, body] = await note.evaluate((quote) => {
    const text = [...quote.querySelectorAll("p")].flatMap((p) => [...p.childNodes]).find((node) => node.nodeType === Node.TEXT_NODE && node.textContent!.startsWith("Useful"))!;
    const range = document.createRange(); range.selectNodeContents(text);
    return [quote.querySelector(".sidelit-alert-title")!.getBoundingClientRect().toJSON(), range.getBoundingClientRect().toJSON()];
  });
  expect(body.top).toBeGreaterThanOrEqual(title.bottom - 1);
  expect(body.left).toBe(title.left);
  // A plain quote, and quotes that only look like alerts, keep their text and draw no word.
  await expect(page_.locator("blockquote")).toHaveCount(11);
  await expect(page_.locator("blockquote.sidelit-alert")).toHaveCount(7);
  await expect(page_.getByText("[!NOTE] A marker with text on the same line is a plain quote.")).toBeVisible();
  await expect(page_.getByText("[!HINT]")).toBeVisible();
  // Edit shows the marker again, so it can be changed.
  await modeButton(page, "Edit").click();
  await expect(editor(page)).toHaveAttribute("contenteditable", "true");
  await expect(titles).toHaveCount(0);
  expect(await page_.locator("blockquote").nth(3).evaluate((quote) => (quote as HTMLElement).innerText)).toMatch(/^\[!WARNING\]\s/);
  await modeButton(page, "Read").click();
  await expect(titles).toHaveCount(7);
  await clean(page, mock);
});

test("a footnote reference is a number that leads to its note, and back", async ({ page, mock }) => {
  const page_ = editor(page);
  // Numbered by first reference: `how` is 1, `z` 2, `long-label` 3, `in-alert` 4; `how` is referred to twice.
  await expect(page_.locator(".sidelit-note-ref")).toHaveText(["1", "2", "1", "3", "4"]);
  await expect(page_.locator(".sidelit-note-number")).toHaveText(["1", "2", "3", "4"]);
  // The note nobody refers to keeps its label and has no number; the reference with no note stays as written.
  await expect(page_.locator(".sidelit-note.unreferenced dt")).toHaveText(["unused", "ab"]);
  // Every note's text starts at one edge, whether it shows a number, a short label beside it, or a long label above it.
  const edges = await page_.locator('dl[data-type="footnote_definition"] > dd > p:first-of-type, .label-above > dt').evaluateAll((paragraphs) => paragraphs.map((p) => {
    const range = document.createRange(); range.selectNodeContents(p);
    return Math.round(range.getClientRects()[0].left);
  }));
  expect(edges).toHaveLength(7);
  expect(edges.map((edge) => edge - edges[0])).toEqual([0, 0, 0, 0, 0, 0, 0]);
  // Only the first note of the run is set off by a rule.
  const rules = await page_.locator('dl[data-type="footnote_definition"]').evaluateAll((notes) => notes.map((note) => getComputedStyle(note, "::before").borderTopStyle));
  expect(rules).toEqual(["solid", "none", "none", "none", "none", "none"]);
  await expect(page_.locator(".sidelit-note-missing")).toHaveText("[^missing]");

  await page.setViewportSize({ width: 1003, height: 600 });
  const note = page_.locator('dl[data-sidelit-note="3"]');
  await expect(note).not.toBeInViewport();
  await page_.locator(".sidelit-note-ref", { hasText: "3" }).click();
  await expect(note).toBeInViewport();
  await expect(note.locator(".sidelit-note-back")).toBeFocused();
  // Back goes to the first reference, also by key.
  await page.keyboard.press("Enter");
  const first = page_.locator(".sidelit-note-ref", { hasText: "3" });
  await expect(first).toBeInViewport();
  await expect(first).toBeFocused();
  await page.keyboard.press(" ");
  await expect(note.locator(".sidelit-note-back")).toBeFocused();
  await clean(page, mock);
});

test("keys and clicks in Read change nothing", async ({ page, mock }) => {
  const page_ = editor(page);
  await page_.locator(".sidelit-alert-title").first().click();
  for (const key of ["x", "Enter", "Backspace", "Delete", "Tab"]) await page.keyboard.press(key);
  await page_.getByText("Useful information").click();
  await page.keyboard.press("Home");
  for (const key of ["Backspace", "Backspace", "[", "Enter"]) await page.keyboard.press(key);
  await page_.locator(".sidelit-note-ref").first().click();
  for (const key of ["Enter", "Backspace", "Delete", "y", " "]) await page.keyboard.press(key);
  await page_.getByText("Referred to from inside an alert.").click();
  for (const key of ["End", "Backspace", "Enter"]) await page.keyboard.press(key);
  await page.waitForTimeout(400);
  await clean(page, mock);
});
