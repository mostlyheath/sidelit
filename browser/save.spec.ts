import { PLAN, PLAN_TEXT, editor, expect, modeButton, tabs, test, toolbar, typeAtEnd } from "./fixtures";
import type { Page } from "@playwright/test";

const saveButton = (page: Page) => toolbar(page).getByRole("button", { name: /^Sav/ });
const unsaved = (page: Page) => tabs(page).getByRole("img", { name: "Unsaved changes" });
const FIRST = "The first paragraph says what this plan is for and who reads it.";

test.beforeEach(async ({ page }) => {
  await modeButton(page, "Edit").click();
  await expect(editor(page)).toHaveAttribute("contenteditable", "true");
});

test("typing marks the tab dirty, and Save sends the baseline hash and clears it", async ({ page, mock }) => {
  await expect(saveButton(page)).toHaveCount(0);
  await typeAtEnd(page, editor(page).getByText(FIRST), " Added.");
  await expect(unsaved(page)).toBeVisible();
  await expect(saveButton(page)).toHaveText("Save");
  expect(await mock.documentWrites()).toEqual([]);

  await saveButton(page).click();
  await expect(unsaved(page)).toHaveCount(0);
  await expect(saveButton(page)).toHaveCount(0);

  // Invariant 4: the save names the hash of the version the draft was read from.
  const [opened] = await mock.calls("open_document");
  const [save] = await mock.calls("save_document");
  const expectedText = PLAN_TEXT.replace(FIRST, FIRST + " Added.");
  expect(save.args).toEqual({ path: PLAN, expected: (opened.result as { snapshot: { hash: string } }).snapshot.hash, text: expectedText });
  expect(await mock.writes()).toEqual([{ path: PLAN, text: expectedText }]);
});

// Crepe draws the caret as an element. The native caret stays hidden while it does, or two carets show.
test("the editor shows one caret, in the theme's cursor color", async ({ page }) => {
  await typeAtEnd(page, editor(page).getByText(FIRST), " x");
  const caret = editor(page).locator(".prosemirror-virtual-cursor");
  await expect(caret).toHaveCount(1);
  const seen = await editor(page).evaluate((root) => {
    const probe = document.createElement("span");
    probe.style.color = "var(--cursor)";
    root.ownerDocument.body.append(probe);
    const cursor = getComputedStyle(probe).color;
    probe.remove();
    const drawn = root.querySelector(".prosemirror-virtual-cursor")!;
    return { native: getComputedStyle(root).caretColor, drawn: getComputedStyle(drawn).borderLeftColor, cursor };
  });
  expect(seen.native).toBe("rgba(0, 0, 0, 0)");
  expect(seen.drawn).toBe(seen.cursor);
});

test("two empty lines typed at the end are saved, though one alone writes nothing", async ({ page, mock }) => {
  const last = "The last paragraph is a short summary.";
  await typeAtEnd(page, editor(page).getByText(last), " Done.");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  await expect(editor(page).locator("p")).toHaveCount(7);
  await page.keyboard.press("Control+s");
  await expect(unsaved(page)).toHaveCount(0);
  expect(await mock.disk(PLAN)).toBe(PLAN_TEXT.replace(last, `${last} Done.\n\n<br />`));
});

test("typing --- at the end leaves the caret below the divider", async ({ page, mock }) => {
  const last = "The last paragraph is a short summary.";
  await typeAtEnd(page, editor(page).getByText(last), " Done.");
  await page.keyboard.press("Enter");
  await page.keyboard.type("---");
  const below = editor(page).locator("hr + p");
  await expect(below).toHaveCount(1);
  expect(await below.evaluate((p) => {
    const selection = getSelection();
    return selection?.isCollapsed && p.contains(selection.anchorNode);
  })).toBe(true);
  await page.keyboard.type("Next section");
  await expect(below).toHaveText("Next section");
  await page.keyboard.press("Control+s");
  await expect(unsaved(page)).toHaveCount(0);
  expect(await mock.disk(PLAN)).toBe(PLAN_TEXT.trimEnd() + " Done.\n\n***\n\nNext section\n");
});

test("an edit made while Save is in flight stays dirty", async ({ page, mock }) => {
  await typeAtEnd(page, editor(page).getByText(FIRST), " One.");
  await mock.hold("save_document");
  await page.keyboard.press("Control+s");
  await mock.waitForCall("save_document");
  await expect(saveButton(page)).toHaveText("Saving…");

  await page.keyboard.type(" Two.");
  await mock.release("save_document");

  // Invariant 5: the acknowledgment moves the baseline, not the buffer.
  await expect(saveButton(page)).toHaveText("Save");
  await expect(unsaved(page)).toBeVisible();
  await expect(editor(page)).toContainText(FIRST + " One. Two.");
  expect(await mock.writes()).toEqual([{ path: PLAN, text: PLAN_TEXT.replace(FIRST, FIRST + " One.") }]);

  // The next save sends the newer text against the hash of what was just written.
  await page.keyboard.press("Control+s");
  await expect(unsaved(page)).toHaveCount(0);
  const saves = await mock.calls("save_document");
  expect(saves).toHaveLength(2);
  expect(saves[1].args.expected).toBe(await mock.hash(PLAN_TEXT.replace(FIRST, FIRST + " One.")));
  expect(await mock.disk(PLAN)).toBe(PLAN_TEXT.replace(FIRST, FIRST + " One. Two."));
});
