// A diagram drawn on the page opens larger, to zoom and pan (src/DiagramView.tsx). What opens is a copy of the drawing
// already on the page: reader state that never reaches the draft, the disk, or a selection.
import type { Page } from "@playwright/test";
import { BASE, ROOT, editor, expect, modeButton, tabs, test, toolbar } from "./fixtures";

const FLOW = `${ROOT}/flow.md`;
const STEPS = ["Client", "Gateway", "Authorize", "Queue", "Worker", "Store", "Index", "Search", "Report", "Notify the owner", "Archive", "Audit", "Export", "Done"];
const TEXT = `# Flow

How a request moves.

\`\`\`mermaid
flowchart LR
${STEPS.slice(1).map((step, at) => `  N${at}[${STEPS[at]}] --> N${at + 1}[${step}]`).join("\n")}
\`\`\`

A diagram with a mistake in it.

\`\`\`mermaid
not a diagram
\`\`\`
`;

const view = (page: Page) => page.getByRole("dialog", { name: "Diagram" });
const zoom = async (page: Page) => parseInt(await view(page).getByRole("status").innerText(), 10);
const width = (page: Page) => view(page).locator("svg.pele").evaluate((svg) => svg.getBoundingClientRect().width);
const expand = (page: Page) => editor(page).getByRole("button", { name: "Expand" });

test.describe("a document with a wide diagram", () => {
  test.use({ config: { ...BASE, files: { ...BASE.files, [FLOW]: TEXT }, open: [FLOW] } });

  test("Expand opens the drawing larger, the controls and keys zoom it, and Escape closes it with nothing changed", async ({ page, mock }) => {
    const onPage = editor(page).locator(".preview svg.pele");
    await expect(onPage).toHaveCount(1);
    // One button, on the drawing; the diagram that could not be drawn has a sentence and nothing to expand.
    await expect(expand(page)).toHaveCount(1);
    await expect(editor(page).getByText("Diagram unavailable. Check its source.")).toBeVisible();
    const natural = await onPage.evaluate((svg) => (svg as SVGSVGElement).viewBox.baseVal.width);
    const shrunk = await onPage.evaluate((svg) => svg.getBoundingClientRect().width);
    expect(shrunk).toBeLessThan(natural);

    await onPage.hover();
    await expect(expand(page)).toHaveCSS("opacity", "1");
    await expand(page).click();
    await expect(view(page).locator("svg.pele")).toBeVisible();
    // It opens with the whole drawing in the pane, larger than the column allowed, and the page's own is still there.
    const pane = view(page).getByRole("region", { name: "Diagram" });
    const room = await pane.evaluate((box) => ({ width: box.clientWidth, scroll: box.scrollWidth }));
    const fitted = await width(page);
    expect(fitted).toBeGreaterThan(shrunk);
    expect(room.scroll).toBe(room.width);
    expect(await zoom(page)).toBe(Math.round((fitted / natural) * 100));
    await expect(onPage).toHaveCount(1);
    await expect(pane).toBeFocused();

    await view(page).getByRole("button", { name: "Actual size" }).click();
    expect(await width(page)).toBeCloseTo(natural, 0);
    expect(await zoom(page)).toBe(100);
    await view(page).getByRole("button", { name: "Zoom in" }).click();
    expect(await width(page)).toBeCloseTo(natural * 1.25, 0);
    expect(await zoom(page)).toBe(125);
    await view(page).getByRole("button", { name: "Zoom out" }).click();
    expect(await zoom(page)).toBe(100);
    await page.keyboard.press("+");
    await page.keyboard.press("=");
    expect(await width(page)).toBeCloseTo(natural * 1.25 * 1.25, 0);
    await page.keyboard.press("-");
    expect(await zoom(page)).toBe(125);
    await page.keyboard.press("0");
    expect(await width(page)).toBeCloseTo(fitted, 0);
    await page.keyboard.press("1");
    expect(await zoom(page)).toBe(100);
    // Zoom stops at its ends, and says so on the buttons.
    for (let press = 0; press < 12; press++) await page.keyboard.press("+");
    expect(await zoom(page)).toBe(800);
    await expect(view(page).getByRole("button", { name: "Zoom in" })).toBeDisabled();
    for (let press = 0; press < 24; press++) await page.keyboard.press("-");
    expect(await zoom(page)).toBe(10);
    await expect(view(page).getByRole("button", { name: "Zoom out" })).toBeDisabled();

    await page.keyboard.press("Escape");
    await expect(view(page)).toHaveCount(0);
    await expect(expand(page)).toBeFocused();
    // Nothing of it reached the document.
    await expect(tabs(page).getByRole("img")).toHaveCount(0);
    await expect(toolbar(page).getByRole("button", { name: /^Save/ })).toHaveCount(0);
    expect(await mock.documentWrites()).toEqual([]);
    expect(await mock.disk(FLOW)).toBe(TEXT);
    // The button's word is not part of what a selection of the page reads as.
    expect(await editor(page).evaluate((root) => { getSelection()!.selectAllChildren(root); return getSelection()!.toString(); })).not.toContain("Expand");
  });

  test("Control-scroll zooms about the pointer, a drag pans, and the arrow keys scroll", async ({ page }) => {
    await expand(page).click();
    const pane = view(page).getByRole("region", { name: "Diagram" });
    await view(page).getByRole("button", { name: "Actual size" }).click();
    for (let press = 0; press < 3; press++) await page.keyboard.press("+");
    const box = (await pane.boundingBox())!;
    const pointer = { x: box.x + box.width / 3, y: box.y + box.height / 2 };
    // Where the pointer is across the drawing, as a share of its width: the same before and after.
    const share = () => view(page).locator("svg.pele").evaluate((svg, x) => { const rect = svg.getBoundingClientRect(); return (x - rect.left) / rect.width; }, pointer.x);
    await page.mouse.move(pointer.x, pointer.y);
    // A plain scroll pans, as in any pane.
    const start = await pane.evaluate((el) => el.scrollLeft);
    await page.mouse.wheel(-300, 0);
    await expect.poll(() => pane.evaluate((el) => el.scrollLeft)).toBe(start - 300);
    const before = { share: await share(), zoom: await zoom(page), width: await width(page) };
    await page.keyboard.down("Control");
    await page.mouse.wheel(0, -40);
    await page.keyboard.up("Control");
    await expect.poll(() => zoom(page)).toBeGreaterThan(before.zoom);
    expect(await width(page)).toBeGreaterThan(before.width);
    expect(await share()).toBeCloseTo(before.share, 2);

    const left = await pane.evaluate((el) => el.scrollLeft);
    await page.mouse.down();
    await page.mouse.move(pointer.x - 120, pointer.y, { steps: 4 });
    await page.mouse.up();
    expect(await pane.evaluate((el) => el.scrollLeft)).toBe(left + 120);
    await page.keyboard.press("ArrowRight");
    await expect.poll(() => pane.evaluate((el) => el.scrollLeft)).toBe(left + 200);
    await view(page).getByRole("button", { name: "Close" }).click();
    await expect(view(page)).toHaveCount(0);
  });

  test("Expand is there while editing too, and opening it does not edit", async ({ page, mock }) => {
    await modeButton(page, "Edit").click();
    await expect(editor(page)).toHaveAttribute("contenteditable", "true");
    await expect(expand(page)).toHaveCount(1);
    await expand(page).focus();
    await page.keyboard.press("Enter");
    await expect(view(page).locator("svg.pele")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(view(page)).toHaveCount(0);
    await expect(tabs(page).getByRole("img")).toHaveCount(0);
    expect(await mock.documentWrites()).toEqual([]);
  });
});
