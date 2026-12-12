import type { Page } from "@playwright/test";
import { BASE, IDEAS, PLAN, PLAN_TEXT, ROOT, dragSelect, editor, expect, modeButton, tabButton, tabs, test, typeAtEnd } from "./fixtures";

const CODE = ROOT + "/search.ts";
const line = 'const limit = "<img src=x onerror=alert(1)>";';
const source = "// limits\n" + line + "\nreturn limit;\n";
const evidence = (page: Page) => editor(page).locator(".evidence");
const action = (page: Page, name: string) => page.locator(".selection-actions").getByRole("button", { name });
test.use({ config: { ...BASE, files: { ...BASE.files, [CODE]: source }, open: [PLAN, IDEAS, CODE] } });

async function start(page: Page) {
  await dragSelect(page, editor(page).getByText("The first paragraph says"));
  await action(page, "Show me…").click();
  await expect(page.getByText("Select the lines that support this, in another open tab.")).toBeVisible();
}

async function code(page: Page) {
  await tabButton(page, "search.ts").click();
  const row = page.locator(".view-lines .view-line").nth(1);
  await expect(row).toBeVisible({ timeout: 30_000 });
  await row.click();
  await page.keyboard.press("Home");
  await page.keyboard.press("Shift+End");
  await expect(page.locator(".selection-actions button")).toHaveText(["Use as evidence"]);
  await action(page, "Use as evidence").click();
  await expect(tabButton(page, "plan.md")).toHaveAttribute("aria-current", "page");
  await expect(evidence(page)).toContainText("Matches");
}

test("a pair follows a unique move, keeps the old lines on change and stops on close", async ({ page, mock }) => {
  await start(page);
  await code(page);
  const box = evidence(page);
  await expect(editor(page).locator("p + .evidence")).toContainText("search.ts · line 2");
  await expect(box.locator(".evidence-lines")).toHaveText(line);
  await expect(box.locator("img")).toHaveCount(0);
  await mock.changeOnDisk(CODE, "// new\n" + source);
  await expect(box).toContainText("Moved");
  await expect(box).toContainText("line 3");
  await mock.changeOnDisk(CODE, source.replace(line, "const limit = 3;"));
  await expect(box).toContainText("Changed");
  await expect(box).toContainText(line);
  await box.getByText("Find it again").click();
  await page.keyboard.press("Escape");
  await expect(box).toContainText(line);
  await box.getByText("Find it again").click();
  await code(page);
  await expect(box).toContainText("const limit = 3;");
  await tabButton(page, "search.ts").hover();
  await tabs(page).getByRole("button", { name: "Close search.ts" }).click();
  await expect(box).toContainText("Closed");
  await box.getByRole("button", { name: /search.ts/ }).click();
  await expect(box.locator(".evidence-lines")).toHaveCount(0);
  await box.getByRole("button", { name: /search.ts/ }).click();
  await expect(box).toContainText("const limit = 3;");
  await box.getByText("Remove").click();
  await expect(box).toHaveCount(0);
  expect(await mock.documentWrites()).toEqual([]);
});

test("Explain across the excerpt, Edit and Save see only the report", async ({ page, mock }) => {
  await start(page);
  await code(page);
  await editor(page).evaluate(root => {
    const [first, second] = root.querySelectorAll("p");
    const range = document.createRange();
    range.setStart(first.firstChild!, 0);
    range.setEnd(second.firstChild!, 15);
    const selection = getSelection()!;
    selection.removeAllRanges();
    selection.addRange(range);
    second.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
  });
  await action(page, "Explain").click();
  await page.getByRole("button", { name: "Send to Pi" }).click();
  const [sent] = await mock.waitForCall("send_feedback");
  expect(JSON.stringify(sent.args)).toContain("The second");
  expect(JSON.stringify(sent.args)).not.toMatch(/search\.ts|onerror|Matches|evidence/);
  await page.getByRole("button", { name: "Hide", exact: true }).click();
  await modeButton(page, "Edit").click();
  await expect(evidence(page)).toHaveCount(0);
  await typeAtEnd(page, editor(page).getByText("The last paragraph"), " Added.");
  await page.keyboard.press("Control+s");
  await expect.poll(() => mock.disk(PLAN)).toBe(PLAN_TEXT.trimEnd() + " Added.\n");
  await modeButton(page, "Read").click();
  await expect(evidence(page)).toContainText(line);
  await mock.changeOnDisk(PLAN, "# Plan\n\nOnly the summary remains.\n");
  await expect(evidence(page)).toContainText("The claim’s passage changed.");
  await expect(editor(page).locator("p:has-text('first paragraph') + .evidence")).toHaveCount(0);
});

test("the palette starts pairing, Cancel drops it, and closing the report forgets its pairs", async ({ page, mock }) => {
  await dragSelect(page, editor(page).getByText("The first paragraph"));
  await page.keyboard.press("Control+k");
  await page.keyboard.type("Show me");
  await page.keyboard.press("Enter");
  await page.locator(".evidence-bar").getByText("Cancel").click();
  await expect(evidence(page)).toHaveCount(0);
  await start(page);
  await tabButton(page, "ideas.md").click();
  await dragSelect(page, editor(page).getByText("A list of things"));
  await action(page, "Use as evidence").click();
  await expect(evidence(page)).toContainText("ideas.md · line 3");
  await mock.changeOnDisk(IDEAS, "# Ideas\n\nA list of things to try later.\n\nA list of things to try later.\n");
  await expect(evidence(page)).toContainText("Changed");
  await tabs(page).getByRole("button", { name: "Close plan.md" }).click();
  await expect(tabButton(page, "plan.md")).toHaveCount(0);
  await mock.queue([{ path: PLAN, source: false, directory: false, stops: [], append: false }]);
  await tabButton(page, "plan.md").click();
  await expect(editor(page)).toContainText("The first paragraph");
  await expect(evidence(page)).toHaveCount(0);
});

test.afterEach(async ({ mock }) => {
  for (const cmd of ["store_history", "store_review", "save_session", "store_baseline", "log_error"]) {
    expect(JSON.stringify(await mock.calls(cmd)), cmd).not.toMatch(/onerror|privateExcerpt|search\.ts/);
  }
});

test.describe("a long selection in Source", () => {
  const rows = Array.from({ length: 15 }, (_, i) => `privateExcerpt(${i});`);
  test.use({ config: { ...BASE, recovery: "on", files: { ...BASE.files, [CODE]: rows.join("\n") + "\n" }, open: [PLAN, CODE] } });

  test("draws twelve lines, checks all fifteen, and scrubs the excerpt even after close", async ({ page, mock }) => {
    await start(page);
    await tabButton(page, "search.ts").click();
    await page.locator(".view-line").first().click();
    await page.keyboard.press("Control+a");
    await action(page, "Use as evidence").click();
    const box = evidence(page);
    await expect(box).toContainText("lines 1–15");
    await expect(box.locator(".evidence-lines")).toHaveText(rows.slice(0, 12).join("\n"));
    await expect(box).toContainText("3 more lines");
    await mock.changeOnDisk(CODE, rows.slice(0, 14).join("\n"));
    await expect(box).toContainText("Changed");
    await tabButton(page, "search.ts").hover();
    await tabs(page).getByRole("button", { name: "Close search.ts" }).click();
    await expect(box).toContainText("Closed");
    const reads = (await mock.calls("read_document")).length;
    await mock.changeOnDisk(CODE, "other text");
    const calls = await mock.waitForCall("read_document", reads + 1);
    expect(calls.slice(reads).map(call => call.args.path)).toEqual([PLAN]);
    await page.evaluate(() => window.dispatchEvent(new ErrorEvent("error", { error: new Error("privateExcerpt search.ts") })));
    const [entry] = await mock.waitForCall("log_error");
    expect(JSON.stringify(entry.args)).not.toMatch(/privateExcerpt|search/);
  });
});
