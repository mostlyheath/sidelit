import type { Page } from "@playwright/test";
import { BASE, PLAN, editor, expect, modeButton, test, typeAtEnd } from "./fixtures";

const URL = "https://example.com";
const paragraph = (page: Page) => editor(page).locator("p").first();
const field = (page: Page) => page.locator(".milkdown-link-edit input");
const palette = (page: Page) => page.getByRole("dialog", { name: "Command Palette" });

test.use({ config: { ...BASE, files: { [PLAN]: "Start here.\n" } } });

async function paste(page: Page, text: string, html?: string) {
  await editor(page).evaluate((el, { text, html }) => {
    const data = new DataTransfer();
    data.setData("text/plain", text);
    if (html) data.setData("text/html", html);
    el.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
  }, { text, html });
}

test.beforeEach(async ({ page }) => {
  await modeButton(page, "Edit").click();
  await expect(editor(page)).toHaveAttribute("contenteditable", "true");
});

test("a pasted URL stays plain, including when the clipboard also holds HTML", async ({ page, mock }) => {
  await typeAtEnd(page, paragraph(page), " ");
  await paste(page, URL);
  await page.keyboard.type(" with ");
  await paste(page, URL, `<a href="${URL}">${URL}</a>`);
  await page.keyboard.type(" next");
  await expect(paragraph(page)).toHaveText(`Start here. ${URL} with ${URL} next`);
  await expect(editor(page).locator("a")).toHaveCount(0);
  await page.keyboard.press("Control+s");
  await mock.waitForCall("save_document");
  // The GFM writer escapes the colon so reopening the file keeps a bare URL plain.
  expect(await mock.disk(PLAN)).toBe("Start here. https\\://example.com with https\\://example.com next\n");
});

test("closing a typed Markdown link links only its label, including after pasting the destination", async ({ page, mock }) => {
  await typeAtEnd(page, paragraph(page), " [this](https://example.com");
  await page.keyboard.type(") with ");
  await expect(editor(page).locator("a")).toHaveText("this");
  await page.keyboard.type("[**bold**](");
  await paste(page, "https://example.com/a_(b)");
  await page.keyboard.type(") next");
  const links = editor(page).locator("a");
  await expect(links).toHaveText(["this", "bold"]);
  await expect(links.first()).toHaveAttribute("href", URL);
  await expect(links.last()).toHaveAttribute("href", URL + "/a_(b)");
  await expect(paragraph(page).locator("strong")).toHaveText("bold");
  await expect(paragraph(page)).toHaveText("Start here. this with bold next");
  await page.keyboard.press("Control+s");
  await mock.waitForCall("save_document");
  expect(await mock.disk(PLAN)).toBe("Start here. [this](https://example.com) with **[bold](https://example.com/a_\\(b\\))** next\n");
});

test("pasting a whole Markdown link keeps its label, and typing continues outside it", async ({ page }) => {
  await typeAtEnd(page, paragraph(page), " ");
  await paste(page, "[this](https://example.com)");
  await page.keyboard.type(" next");
  await expect(editor(page).locator("a")).toHaveText("this");
  await expect(paragraph(page)).toHaveText("Start here. this next");
});

test("pasting a single HTML link takes just the clipboard text", async ({ page }) => {
  await typeAtEnd(page, paragraph(page), " ");
  await paste(page, "Example", `<a href="${URL}">Example</a>`);
  await page.keyboard.type(" next");
  await expect(paragraph(page)).toHaveText("Start here. Example next");
  await expect(editor(page).locator("a")).toHaveCount(0);
});

test("a long pasted destination works after literal brackets in the same paragraph", async ({ page }) => {
  const url = URL + "/" + "a".repeat(600);
  await typeAtEnd(page, paragraph(page), " [unclosed]( then [this](");
  await paste(page, url);
  await page.keyboard.type(") next");
  await expect(editor(page).locator("a")).toHaveAttribute("href", url);
  await expect(paragraph(page)).toHaveText("Start here. [unclosed]( then this next");
});

test("image syntax, escaped brackets and unsafe destinations stay literal", async ({ page }) => {
  await typeAtEnd(page, paragraph(page), " ![image](local.png) \\[literal](docs.md) [bad](javascript:alert(1))");
  await expect(editor(page).locator("a")).toHaveCount(0);
});

test("Command-K links just the selected words and returns the caret after them", async ({ page, mock }) => {
  await typeAtEnd(page, paragraph(page), " two words");
  for (let i = 0; i < "two words".length; i++) await page.keyboard.press("Shift+ArrowLeft");
  await page.keyboard.press("Meta+k");
  await expect(field(page)).toBeFocused();
  await expect(palette(page)).toHaveCount(0);
  await field(page).fill(URL);
  await field(page).press("Enter");
  await expect(editor(page)).toBeFocused();
  await page.keyboard.type(" afterwards");
  await expect(editor(page).locator("a")).toHaveText("two words");
  await expect(paragraph(page)).toHaveText("Start here. two words afterwards");
  await page.keyboard.press("Control+s");
  await mock.waitForCall("save_document");
  expect(await mock.disk(PLAN)).toBe("Start here. [two words](https://example.com) afterwards\n");
  await page.keyboard.press("Control+k");
  await expect(palette(page)).toBeVisible();
});

test("the native shortcut opens the same field, and Escape changes nothing", async ({ page, mock }) => {
  await paragraph(page).dblclick();
  await mock.emit("menu-action", "palette");
  await expect(field(page)).toBeFocused();
  await field(page).fill(URL);
  await field(page).press("Escape");
  await expect(field(page)).toBeHidden();
  await expect(editor(page)).toBeFocused();
  await expect(editor(page).locator("a")).toHaveCount(0);
  await expect(page.getByRole("img", { name: "Unsaved changes" })).toHaveCount(0);
});

test("Ctrl-K edits an existing link and an unsafe destination leaves it intact", async ({ page }) => {
  await typeAtEnd(page, paragraph(page), " [here](guide.md");
  await page.keyboard.type(")");
  for (let i = 0; i < 4; i++) await page.keyboard.press("Shift+ArrowLeft");
  await page.keyboard.press("Control+k");
  await expect(field(page)).toHaveValue("guide.md");
  await field(page).fill("javascript:alert(1)");
  await field(page).press("Enter");
  await expect(editor(page)).toBeFocused();
  await expect(editor(page).locator("a")).toHaveAttribute("href", "guide.md");
  await page.keyboard.press("Control+k");
  await expect(field(page)).toBeFocused();
  await field(page).fill(URL);
  await field(page).press("Enter");
  await expect(editor(page).locator("a")).toHaveAttribute("href", URL);
  await expect(editor(page).locator("a")).toHaveText("here");
});

test("the toolbar still opens command search with text selected in Edit", async ({ page }) => {
  await paragraph(page).dblclick();
  await page.getByRole("button", { name: "Search commands" }).click();
  await expect(palette(page)).toBeVisible();
});

test("Read keeps the command palette even with text selected", async ({ page }) => {
  await modeButton(page, "Read").click();
  await paragraph(page).dblclick();
  await page.keyboard.press("Meta+k");
  await expect(palette(page)).toBeVisible();
});
