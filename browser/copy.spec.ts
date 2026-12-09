// Copy on a code block says so once the code is on the clipboard, in the button's own box, and never before
// (src/copied.ts). It is drawn from an attribute on the button: nothing reaches the document.
import { BASE, ROOT, editor, expect, tabs, test } from "./fixtures";
import { COPIED_MS } from "../src/copied";

const SETUP = `${ROOT}/setup.md`;
const LINE = "curl -fsSL https://example.com/install.sh | sh";
const TEXT = `# Setup\n\nInstall it with one line.\n\n\`\`\`sh\n${LINE}\n\`\`\`\n\nThen run it.\n`;

test.describe("a document with a code block", () => {
  test.use({ config: { ...BASE, files: { ...BASE.files, [SETUP]: TEXT }, open: [SETUP] } });

  test("Copy puts the code on the clipboard and says Copied in place, for a moment", async ({ page, mock }) => {
    await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
    const block = editor(page).locator(".milkdown-code-block");
    const copy = block.locator(".copy-button");
    await block.hover();
    await expect(copy).toHaveCSS("opacity", "1");
    const before = (await copy.boundingBox())!;
    await copy.click();
    await expect(copy).toHaveAttribute("data-copied", "true");
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(LINE);
    // The word is drawn over the button's own, which keeps its place and its size, and is said for a screen reader.
    expect(await copy.evaluate((button) => getComputedStyle(button, "::after").content)).toBe('"Copied"');
    expect(await copy.evaluate((button) => getComputedStyle(button).color)).toBe("rgba(0, 0, 0, 0)");
    expect(await copy.boundingBox()).toEqual(before);
    await expect(page.locator("body > .visually-hidden[role=status]")).toHaveText("Copied");
    // It stays shown with the pointer away, then goes back to Copy.
    await page.mouse.move(5, 5);
    await expect(copy).toHaveCSS("opacity", "1");
    await expect(copy).not.toHaveAttribute("data-copied", "true", { timeout: COPIED_MS + 2000 });
    expect(await copy.evaluate((button) => getComputedStyle(button, "::after").content)).toBe("none");
    // A second copy says it again.
    await block.hover();
    await copy.click();
    await expect(copy).toHaveAttribute("data-copied", "true");

    await expect(tabs(page).getByRole("img")).toHaveCount(0);
    expect(await mock.documentWrites()).toEqual([]);
    expect(await mock.disk(SETUP)).toBe(TEXT);
  });

  test("a copy that fails says nothing", async ({ page }) => {
    await page.evaluate(() => { navigator.clipboard.writeText = () => Promise.reject(new Error("refused")); });
    const block = editor(page).locator(".milkdown-code-block");
    const copy = block.locator(".copy-button");
    await block.hover();
    await copy.click();
    await page.waitForTimeout(400);
    await expect(copy).not.toHaveAttribute("data-copied", "true");
    await expect(page.locator("body > .visually-hidden[role=status]")).toHaveCount(0);
  });
});
