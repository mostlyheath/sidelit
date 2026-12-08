import { readFileSync } from "node:fs";
import type { Page } from "@playwright/test";
import { BASE, ROOT, editor, expect, modeButton, test } from "./fixtures";

// SID-94: everything shares one page. In a wide window the prose, a wide table, a narrow table, and a code
// block start and end at the same x.
const SKILL = `${ROOT}/Skill.md`;
const WIDE = `# Page

A paragraph of prose long enough to run to the end of the page, so that its right edge can be compared with the blocks below it on the same page and not only its left one.

| Area | Owner | Status | Risk | Started | Due | Reviewer | Notes | Budget | Region | Channel | Priority | Follow-up |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Remote helper protocol | Someone Longname | In progress | Medium to high | 2026-11-03 | 2026-12-19 | Another Person | Waiting on the grant design | 12,000 | North America | Direct message | Highest | Next Tuesday afternoon |

| Mode | Best for |
| --- | --- |
| Rendered | Reading |

\`\`\`sh
short
\`\`\`

\`\`\`sh
cargo run --manifest-path src-tauri/Cargo.toml --locked --example update-manifest -- src-tauri/target/universal-apple-darwin/release/bundle --verbose --and-a-very-long-flag=with-a-very-long-value-that-keeps-going-and-going-and-going
\`\`\`
`;

const edges = (page: Page) => editor(page).evaluate((root) => {
  const pick = (el: Element) => { const r = el.getBoundingClientRect(); return { name: el.className || el.tagName, left: Math.round(r.left), right: Math.round(r.right) }; };
  const kids = [...root.children].filter((el) => el.matches("p, .milkdown-table-block, .milkdown-code-block, h1, h2, ul, ol, blockquote"));
  return { page: parseFloat(getComputedStyle(root).getPropertyValue("--page")) || 0, rows: kids.map(pick), size: parseFloat(getComputedStyle(root).fontSize) };
});

for (const [name, width] of [["752", 752], ["1003", 1003], ["1504", 1504], ["3008", 3008]] as const) {
  test.describe(`at ${name} wide`, () => {
    test.use({ config: { ...BASE, files: { ...BASE.files, [SKILL]: readFileSync("samples/Skill.md", "utf8"), [`${ROOT}/wide.md`]: WIDE }, open: [`${ROOT}/wide.md`] }, viewport: { width, height: 1000 } });

    for (const mode of ["Read", "Edit"] as const) {
      test(`${mode}: prose, tables, and code blocks share one left and one right edge`, async ({ page }) => {
        if (mode === "Edit") await modeButton(page, "Edit").click();
        await expect(editor(page).locator(".milkdown-table-block")).toHaveCount(2);
        await expect(editor(page).locator(".milkdown-code-block")).toHaveCount(2);
        const { rows } = await edges(page);
        const paragraph = rows.find((row) => row.name === "" || /^P$/.test(String(row.name)))!;
        const blocks = rows.filter((row) => /milkdown-(table|code)-block/.test(row.name));
        expect(blocks).toHaveLength(4);
        for (const block of blocks) {
          expect(block.left, block.name).toBe(blocks[0].left);
          expect(block.right, block.name).toBe(blocks[0].right);
        }
        // Prose and blocks fill the same page; the prose's own right edge is its box, which is the page too.
        expect(paragraph.left).toBe(blocks[0].left);
        expect(paragraph.right).toBe(blocks[0].right);
      });
    }
  });
}

test.describe("the page's width", () => {
  test.use({ config: { ...BASE, files: { ...BASE.files, [`${ROOT}/wide.md`]: WIDE }, open: [`${ROOT}/wide.md`] }, viewport: { width: 3008, height: 1000 } });

  test("is 54 times the text size, and Full Width removes the limit", async ({ page, mock }) => {
    const width = () => editor(page).locator("p").first().evaluate((p) => Math.round(p.getBoundingClientRect().width));
    const size = await editor(page).evaluate((root) => parseFloat(getComputedStyle(root).getPropertyValue("--document-font-size")) || parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--document-font-size")));
    expect(await width()).toBe(Math.round(size * 54));
    await mock.emit("menu-action", "full-width");
    await expect(page.locator(":root")).toHaveAttribute("data-reading-width", "full");
    expect(await width()).toBeGreaterThan(size * 54 * 2);
  });
});
