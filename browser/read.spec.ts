import { BASE, PLAN, PLAN_TEXT, ROOT, editor, expect, dragSelect, modeButton, tabs, test, toolbar, typeAtEnd } from "./fixtures";

const KEYS = `${ROOT}/keys.md`;

// Invariant 1: mount, focus, mode switch, and no-op Save must not change canonical text or file bytes.
test("Read, Edit, Source, and back to Read leave a clean document clean", async ({ page, mock }) => {
  await expect(modeButton(page, "Read")).toHaveAttribute("aria-pressed", "true");
  await expect(editor(page)).toHaveAttribute("contenteditable", "false");

  await modeButton(page, "Edit").click();
  await expect(modeButton(page, "Edit")).toHaveAttribute("aria-pressed", "true");
  await expect(editor(page)).toHaveAttribute("contenteditable", "true");
  // Focus alone is not an edit.
  await editor(page).getByText("The first paragraph").click();

  await modeButton(page, "Source").click();
  await expect(modeButton(page, "Source")).toHaveAttribute("aria-pressed", "true");
  const source = page.locator(".monaco-editor");
  await expect(source.locator(".view-line").first()).toContainText("# Plan");
  await source.locator(".view-line").nth(2).click();

  await modeButton(page, "Read").click();
  await expect(modeButton(page, "Read")).toHaveAttribute("aria-pressed", "true");
  await expect(editor(page)).toContainText("The last paragraph is a short summary.");

  await expect(tabs(page).getByRole("img")).toHaveCount(0);
  // The Save button is there only when there is something to save.
  await expect(toolbar(page).getByRole("button", { name: /^Save/ })).toHaveCount(0);
  expect(await mock.documentWrites()).toEqual([]);
  expect(await mock.disk(PLAN)).toBe(PLAN_TEXT);
});

test("a no-op Save writes no bytes", async ({ page, mock }) => {
  await modeButton(page, "Edit").click();
  await editor(page).getByText("The first paragraph").click();
  await page.keyboard.press("Control+s");
  // The app still asks the backend to save; it sends the text it read, against the hash it read,
  // and files::save skips the write when the bytes match. The mock does the same.
  const [save] = await mock.waitForCall("save_document");
  const [opened] = await mock.calls("open_document");
  expect(save.args).toEqual({ path: PLAN, expected: (opened.result as { snapshot: { hash: string } }).snapshot.hash, text: PLAN_TEXT });
  expect(await mock.writes()).toEqual([]);
  await expect(tabs(page).getByRole("img")).toHaveCount(0);
  await expect(toolbar(page).getByRole("button", { name: /^Save/ })).toHaveCount(0);
});

// Read is the rich editor made read-only. Nothing a person does in it may reach the draft. Keys inside a code
// block go to that block's own editor, whose keymap changes the page, so they are tried there too.
const KEYS_TEXT = "# Keys\n\nA paragraph to click.\n\n```js\nx\n```\n\n* [ ] a task\n\n| a | b |\n| - | - |\n| c | d |\n";
test.describe("keys and clicks in Read", () => {
  test.use({ config: { ...BASE, files: { ...BASE.files, [KEYS]: KEYS_TEXT }, open: [KEYS] } });
  test("change neither the draft nor the file", async ({ page, mock }) => {
    await expect(modeButton(page, "Read")).toHaveAttribute("aria-pressed", "true");
    await editor(page).getByText("A paragraph to click.").click();
    for (const key of ["x", "Enter", "Backspace", "Delete", "Control+Enter", "Meta+Enter", "Tab"]) await page.keyboard.press(key);
    await page.locator(".rich-editor .cm-content").first().click();
    for (const key of ["Home", "Backspace", "End", "Control+Enter", "Meta+Enter", "Delete", "y", "Enter", "ArrowDown", "Backspace"]) await page.keyboard.press(key);
    await editor(page).getByText("c", { exact: true }).click();
    await page.keyboard.press("Backspace");
    await page.waitForTimeout(400);
    await expect(tabs(page).getByRole("img")).toHaveCount(0);
    await expect(toolbar(page).getByRole("button", { name: /^Save/ })).toHaveCount(0);
    expect(await mock.documentWrites()).toEqual([]);
    expect(await mock.disk(KEYS)).toBe(KEYS_TEXT);
  });
});

// Rich.tsx's copy of Crepe's toolbar rules (src/crepe-toolbar.css) looks for the link tooltips only among .milkdown's children.
test("the selection toolbar hides while a link's tooltip shows", async ({ page }) => {
  await modeButton(page, "Edit").click();
  await editor(page).getByText("The first paragraph").dblclick();
  const milkdown = page.locator(".rich-editor .milkdown");
  const toolbarShown = () => milkdown.locator(":scope > .milkdown-toolbar").evaluate((el) => getComputedStyle(el).display);
  await expect.poll(toolbarShown).not.toBe("none");
  // Set and read in one step: the tooltip's own delayed update may set the attribute back in between.
  const toolbarWhen = (tooltip: string, show: boolean) => milkdown.evaluate((root, [name, value]) => {
    root.querySelector(`:scope > .${name}`)!.setAttribute("data-show", value);
    return getComputedStyle(root.querySelector(":scope > .milkdown-toolbar")!).display;
  }, [tooltip, String(show)] as const);
  for (const tooltip of ["milkdown-link-preview", "milkdown-link-edit"]) {
    expect(await toolbarWhen(tooltip, true)).toBe("none");
    expect(await toolbarWhen(tooltip, false)).not.toBe("none");
  }
});

test("the first block has no top margin, also when a widget comes before it", async ({ page, mock }) => {
  const firstMargin = () => editor(page).evaluate((root) => {
    const at = [...root.children].findIndex((el) => !el.matches(".ProseMirror-widget, .prosemirror-virtual-cursor"));
    return { first: root.children[at].tagName, margin: getComputedStyle(root.children[at]).marginTop, removedBefore: [...root.children].slice(0, at).some((el) => el.matches(".sidelit-removed")) };
  });
  expect(await firstMargin()).toEqual({ first: "H1", margin: "0px", removedBefore: false });
  // Another program removes the heading: its mark, a widget, now comes before the first paragraph, with Crepe's own.
  await mock.changeOnDisk(PLAN, PLAN_TEXT.replace("# Plan\n\n", ""));
  await expect(editor(page).locator(".sidelit-removed")).toHaveCount(1);
  expect(await firstMargin()).toEqual({ first: "P", margin: "0px", removedBefore: true });
  // The rule is for the first block only.
  expect(await editor(page).locator("h1, p").nth(1).evaluate((el) => getComputedStyle(el).marginTop)).not.toBe("0px");
});

test.describe("code blocks while editing", () => {
  const TEXT = "# Code\n\nA paragraph to type into.\n\n```js\nshort\n```\n\n* An item\n\n  ```\n  a longer line in a list\n  ```\n";
  test.use({ config: { ...BASE, files: { ...BASE.files, [PLAN]: TEXT } } });

  test("keep the page's width and their editing marks, also in a list, as the text around them changes", async ({ page }) => {
    const marks = () => editor(page).locator(".milkdown-code-block").evaluateAll((blocks) =>
      blocks.map((block) => [block.getAttribute("data-sidelit-editable"), Math.round(block.getBoundingClientRect().width)]));
    const [[, page_]] = await marks();
    expect(await marks()).toEqual([["false", page_], ["false", expect.any(Number)]]);
    await modeButton(page, "Edit").click();
    await expect.poll(marks).toEqual([["true", page_], ["true", expect.any(Number)]]);
    await typeAtEnd(page, editor(page).getByText("A paragraph to type into."), " More");
    expect(await marks()).toEqual([["true", page_], ["true", expect.any(Number)]]);
  });
});

// A code block being read is not an editor: no stripe for a caret that is not there, no fold arrow, and no empty
// band above the code where its language and Copy wait for the pointer. Editing keeps all three.
test.describe("code blocks while reading", () => {
  const TEXT = "# Code\n\nA paragraph.\n\n```js\nfunction first() {\n  return 1;\n}\n```\n";
  test.use({ config: { ...BASE, files: { ...BASE.files, [PLAN]: TEXT } } });

  test("show the code alone, and the editor's marks only in Edit", async ({ page }) => {
    const block = editor(page).locator(".milkdown-code-block");
    await expect(block.locator(".cm-line").first()).toHaveText("function first() {");
    const drawn = () => block.evaluate((el) => {
      const top = (name: string) => el.querySelector(name)!.getBoundingClientRect().top - el.getBoundingClientRect().top;
      const style = (name: string) => getComputedStyle(el.querySelector(name)!);
      return {
        stripe: style(".cm-activeLine").backgroundColor !== "rgba(0, 0, 0, 0)",
        fold: style(".cm-foldGutter").visibility === "visible",
        band: Math.round(top(".cm-content") - top(".tools")) >= 24,
        language: style(".language-button").pointerEvents !== "none",
      };
    });
    expect(await drawn()).toEqual({ stripe: false, fold: false, band: false, language: false });
    await block.hover();
    await expect(block.getByRole("button", { name: "Copy" })).toHaveCSS("opacity", "1");
    await modeButton(page, "Edit").click();
    await expect.poll(drawn).toEqual({ stripe: true, fold: true, band: true, language: true });
  });
});

// WebKit fills the gaps beside and between selected blocks out to the pane's edges; the editor's selection is drawn
// over its text alone instead (`src/selection-paint.ts`). It is paint: nothing enters the document.
test("the editor's selection is drawn as a highlight over its text, and the native fill is clear", async ({ page, mock }) => {
  await expect(page.locator(":root")).toHaveAttribute("data-selection", "drawn");
  const drawn = () => page.evaluate(() => {
    const highlight = CSS.highlights.get("sidelit-selection");
    return highlight ? [...highlight].map((range) => (range as Range).toString()).join("|") : null;
  });
  expect(await drawn()).toBeNull();
  // The page without the editor's own passing widgets, which come and go with the selection.
  const drawnPage = () => editor(page).evaluate((el) => {
    const copy = el.cloneNode(true) as HTMLElement;
    copy.querySelectorAll(".ProseMirror-widget").forEach((widget) => widget.remove());
    return copy.innerHTML;
  });
  const before = await drawnPage();

  const first = editor(page).getByText("The first paragraph");
  await dragSelect(page, first);
  const picked = await page.evaluate(() => getSelection()!.toString());
  expect(picked.length).toBeGreaterThan(3);
  await expect.poll(drawn).toBe(picked);
  // The native selection is still there, for copying and for Explain, Review, and Change; only its fill is clear.
  expect(await first.evaluate((el) => getComputedStyle(el, "::selection").backgroundColor)).toBe("rgba(0, 0, 0, 0)");
  // The highlight takes the theme's own colors.
  const rule = await page.evaluate(() => document.adoptedStyleSheets.map((sheet) => sheet.cssRules[0]?.cssText ?? "").find((text) => text.includes("sidelit-selection")));
  const selected = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--selected").trim());
  expect(selected).not.toBe("");
  expect(rule).toContain("::highlight(sidelit-selection)");

  // Nothing was added to the page, and nothing was written.
  expect(await drawnPage()).toBe(before);
  expect(await mock.documentWrites()).toEqual([]);

  // A selection that ends takes the highlight with it, and one outside the editor is not drawn.
  await page.evaluate(() => getSelection()!.removeAllRanges());
  await expect.poll(drawn).toBeNull();
  await page.evaluate(() => {
    const range = document.createRange();
    range.selectNodeContents(document.querySelector("header.toolbar")!);
    getSelection()!.removeAllRanges(); getSelection()!.addRange(range);
  });
  await expect.poll(drawn).toBeNull();
});
