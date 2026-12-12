// A code or other text file: it opens in Source, read only, from an agent's --find, a link, or a request, and a
// change on disk shows at once. Nothing ever writes it.
import type { Page } from "@playwright/test";
import { BASE, ROOT, editor, expect, modeButton, tabButton, tabs, test, toolbar } from "./fixtures";

const MAIN = `${ROOT}/src/main.rs`;
const CONFIG = `${ROOT}/config.yaml`;
const REPORT = `${ROOT}/report.md`;
const MAIN_TEXT = `// # A comment, not a heading
use std::env;

fn main() {
    let name = env::args().nth(1).unwrap_or_default();
    println!("hello, {name}");
}
`;
const REPORT_TEXT = `# Report

The entry point is [the main function](src/main.rs#L4), and the settings are in [the config](config.yaml).
`;

test.use({ config: { ...BASE, files: { ...BASE.files, [MAIN]: MAIN_TEXT, [CONFIG]: "name: plan\nsteps: 3\n", [REPORT]: REPORT_TEXT }, open: [REPORT], confirmLinks: true } });

const source = (page: Page) => page.locator(".monaco-editor");
const lines = (page: Page) => source(page).locator(".view-lines");

test.afterEach(async ({ mock }) => {
  expect(await mock.documentWrites()).toEqual([]);
  expect(await mock.writes()).toEqual([]);
});

/** An agent runs `sidelit --find 'fn main' -- src/main.rs`. */
async function found(page: Page, mock: import("./fixtures").Mock) {
  await mock.queue([{ path: MAIN, directory: false, source: false, stops: [{ find: "fn main" }], append: false }]);
  await tabButton(page, "main.rs").click();
  await expect(tabButton(page, "main.rs")).toHaveAttribute("aria-current", "page");
  await expect(lines(page)).toContainText("println!", { timeout: 30_000 });
}

test("--find opens a .rs file in Source, read only, with the passage selected", async ({ page, mock }) => {
  await found(page, mock);
  await expect(modeButton(page, "Source")).toHaveAttribute("aria-pressed", "true");
  await expect(source(page).locator(".selected-text").first()).toBeVisible();
  await expect(source(page).locator(".line-numbers.active-line-number")).toHaveText("4");
  // Read and Edit are off, each with its reason.
  await expect(modeButton(page, "Read")).toHaveAttribute("aria-disabled", "true");
  await expect(modeButton(page, "Read")).toHaveAccessibleDescription("Only Markdown opens in Read");
  await expect(modeButton(page, "Edit")).toHaveAttribute("aria-disabled", "true");
  await expect(modeButton(page, "Edit")).toHaveAccessibleDescription("This file is read only");
  await page.keyboard.press("Control+1");
  await page.keyboard.press("Control+2");
  await expect(modeButton(page, "Source")).toHaveAttribute("aria-pressed", "true");
  // Highlighted as Rust: keywords and strings take their own colors.
  await expect.poll(() => lines(page).locator("span[class^=mtk]").evaluateAll((spans) => new Set(spans.map((s) => s.className)).size)).toBeGreaterThan(2);
  // Typing and Save change nothing; no Request button, no outline.
  await source(page).locator(".view-line").nth(1).click();
  await page.keyboard.type("typed here");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Control+s");
  await expect(lines(page)).not.toContainText("typed here");
  await expect(tabs(page).getByRole("img")).toHaveCount(0);
  await expect(toolbar(page).getByRole("button", { name: /^Save/ })).toHaveCount(0);
  await expect(toolbar(page).getByRole("button", { name: "Request" })).toHaveCount(0);
  expect(await mock.calls("save_document")).toEqual([]);
  expect(await mock.disk(MAIN)).toBe(MAIN_TEXT);
});

test("a change on disk shows at once and is marked", async ({ page, mock }) => {
  await found(page, mock);
  await mock.changeOnDisk(MAIN, MAIN_TEXT.replace("hello", "goodbye"));
  await expect(lines(page)).toContainText("goodbye");
  const bar = page.locator(".changes-summary");
  await expect(bar).toContainText("1 change");
  await expect(page.getByRole("button", { name: "Revert this" })).toHaveCount(0);
  await page.getByRole("button", { name: "Mark reviewed" }).click();
  await expect(bar).toHaveCount(0);
  // Its marks are not kept on disk, and it is never checkpointed.
  expect(await mock.calls("load_baseline")).not.toContainEqual(expect.objectContaining({ args: { path: MAIN } }));
  expect(await mock.calls("store_baseline")).not.toContainEqual(expect.objectContaining({ args: expect.objectContaining({ path: MAIN }) }));
});

test("a link from a Markdown document opens it after Rust's confirmation, at the linked line", async ({ page, mock }) => {
  await expect(editor(page)).toContainText("The entry point is");
  await editor(page).getByRole("link", { name: "the main function" }).click();
  const [call] = await mock.waitForCall("open_link");
  expect(call.args).toEqual({ document: REPORT, reference: "src/main.rs#L4" });
  await expect(tabButton(page, "main.rs")).toHaveAttribute("aria-current", "page");
  await expect(lines(page)).toContainText("fn main()", { timeout: 30_000 });
  await expect(source(page).locator(".line-numbers.active-line-number")).toHaveText("4");
  await expect(modeButton(page, "Edit")).toHaveAttribute("aria-disabled", "true");

  // A YAML file the same way: text in Monaco, nothing more.
  await tabButton(page, "report.md").click();
  await editor(page).getByRole("link", { name: "the config" }).click();
  await expect(tabButton(page, "config.yaml")).toHaveAttribute("aria-current", "page");
  await expect(lines(page)).toContainText("steps: 3", { timeout: 30_000 });
  await expect(modeButton(page, "Read")).toHaveAccessibleDescription("Only Markdown opens in Read");
});
