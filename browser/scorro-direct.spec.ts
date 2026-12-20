import type { Page } from "@playwright/test";
import type { Place } from "../src/reading";
import { BASE, IDEAS, PLAN, PLAN_TEXT, ROOT, editor, expect, modeButton, tabButton, test, typeAtEnd } from "./fixtures";

const config = { ...BASE, open: [] };
const arrival = { path: PLAN, directory: false, source: false, stops: [], append: false };
const reader = (page: Page) => page.getByRole("dialog", { name: "Scorro Reader" });
const ready = (page: Page) => expect(page.locator("dialog .scorro-reader")).toHaveAttribute("data-state", "ready");
const modules = (page: Page) => page.evaluate(() => performance.getEntriesByType("resource")
  .map(entry => new URL(entry.name).pathname).filter(path => /\/src\/(Rich|Source)\.tsx$/.test(path)));

test("opt in without remounting the editor, then start in Scorro without either editor", async ({ page, mock }) => {
  const original = await editor(page).elementHandle();
  await mock.emit("menu-action", "settings");
  const setting = page.getByRole("checkbox", { name: "Open Local Markdown Files in Scorro Reader" });
  await expect(setting).not.toBeChecked();
  await setting.check();
  await page.keyboard.press("Escape");
  expect(await original!.evaluate(node => node.isConnected)).toBe(true);
  await page.reload();
  await ready(page);
  await expect(reader(page)).toContainText("The first paragraph");
  await expect(page.locator(".rich-editor, .monaco-editor")).toHaveCount(0);
  expect(await modules(page)).toEqual([]);
  await mock.emit("menu-action", "save");
  await mock.emit("menu-action", "mode-edit");
  await expect(reader(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(tabButton(page, "plan.md")).toBeFocused();
  await expect(editor(page)).toContainText("The first paragraph");
  await expect(modeButton(page, "Read")).toHaveAttribute("aria-pressed", "true");
  expect(await mock.documentWrites()).toEqual([]);
  expect(await mock.disk(PLAN)).toBe(PLAN_TEXT);
  await mock.emit("menu-action", "settings");
  await setting.uncheck();
  await page.keyboard.press("Escape");
  await page.reload();
  await expect(editor(page)).toBeVisible();
  await expect(reader(page)).toHaveCount(0);
});

test.describe("direct Scorro opens", () => {
  test.use({ config, editorFirst: false });

  test("a fresh window reads a local Markdown file by default and remembers opting out", async ({ page, mock }) => {
    expect(await page.evaluate(() => localStorage.getItem("openMarkdownInScorro"))).toBeNull();
    await mock.queue([{ ...arrival, chosen: true }]);
    await ready(page);
    expect(await modules(page)).toEqual([]);
    await page.keyboard.press("Escape");
    await expect(editor(page)).toContainText("The first paragraph");
    await mock.emit("menu-action", "settings");
    const setting = page.getByRole("checkbox", { name: "Open Local Markdown Files in Scorro Reader" });
    await expect(setting).toBeChecked();
    await setting.uncheck();
    await page.keyboard.press("Escape");
    await page.reload();
    await expect(page.locator(".app")).not.toHaveAttribute("inert", "");
    await mock.queue([{ ...arrival, chosen: true }]);
    await expect(editor(page)).toContainText("The first paragraph");
    await expect(reader(page)).toHaveCount(0);
    expect(await mock.documentWrites()).toEqual([]);
  });

  test("Quick Open starts a reader, while a search result still reveals its line in Read", async ({ page, mock }) => {
    await page.keyboard.press("Control+p");
    const quick = page.getByRole("dialog", { name: "Quick Open" });
    await quick.getByRole("combobox").fill("ideas");
    await quick.getByRole("option", { name: /ideas.md/ }).click();
    await ready(page);
    await expect(reader(page)).toContainText("A list of things");
    await expect(reader(page).getByRole("region", { name: "Reading pane" })).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(editor(page)).toContainText("A list of things");
    await mock.emit("menu-action", "search");
    const search = page.getByRole("dialog", { name: "Search in Files" });
    await search.getByRole("combobox").fill("first paragraph");
    await search.getByRole("option", { name: /plan.md/ }).click();
    await expect(editor(page)).toContainText("The first paragraph");
    await expect(reader(page)).toHaveCount(0);
    expect(await mock.documentWrites()).toEqual([]);
  });

  test("a remote page stays in its usual read-only view", async ({ page, mock }) => {
    await mock.fromHost("arthur", [{ ...arrival, path: "remote://arthur/home/me/notes.md" }]);
    await expect(editor(page)).toContainText("Notes on arthur");
    await expect(modeButton(page, "Edit")).toBeDisabled();
    await expect(reader(page)).toHaveCount(0);
    expect(await mock.calls("load_annotations")).toEqual([]);
  });

  test("a failed worker still leaves Escape and the normal editor available", async ({ page, mock }) => {
    await page.evaluate(() => {
      window.Worker = new Proxy(window.Worker, {
        construct() { throw new DOMException("Test worker unavailable", "SecurityError"); },
      });
    });
    await mock.queue([arrival]);
    await expect(reader(page).getByRole("alert")).toContainText("The source is unchanged.");
    expect(await modules(page)).toEqual([]);
    await page.keyboard.press("Escape");
    await expect(editor(page)).toContainText("The first paragraph");
    expect(await mock.documentWrites()).toEqual([]);
  });

  test("the latest disk revision passes through the normal fidelity gate on exit", async ({ page, mock }) => {
    await mock.queue([{ ...arrival, chosen: true }]);
    await ready(page);
    const updated = "# New edition\r\n\r\n```js title=example\r\nconst answer = 42;\r\n```\r\n";
    await mock.changeOnDisk(PLAN, updated);
    await expect(reader(page).getByRole("button", { name: "Read updated version" })).toBeVisible();
    await expect(reader(page)).toContainText("The first paragraph");
    expect(await modules(page)).toEqual([]);
    await reader(page).getByRole("button", { name: "Close reader" }).click();
    await expect(page.locator(".monaco-editor .view-lines")).toContainText("New edition");
    await expect(modeButton(page, "Read")).toBeDisabled();
    expect(await mock.documentWrites()).toEqual([]);
    expect(await mock.disk(PLAN)).toBe(updated);
  });

  test("background arrivals wait, chosen tabs get fresh readers, and Source can reveal a pending tab", async ({ page, mock }) => {
    await mock.queue([arrival, { ...arrival, path: IDEAS, handed: true }]);
    await ready(page);
    await expect(reader(page)).toContainText("The first paragraph");
    await expect(page.locator(".tab")).toHaveCount(2);
    await mock.queue([{ ...arrival, path: ROOT + "/docs/guide.md", chosen: true }]);
    await expect(reader(page)).toContainText("How to use the plan.");
    await expect(reader(page)).not.toContainText("The first paragraph");
    expect(await modules(page)).toEqual([]);
    await mock.queue([{ ...arrival, path: ROOT + "/docs/guide.md", chosen: true, source: true }]);
    await expect(page.locator(".monaco-editor .view-lines")).toContainText("Guide");
    await expect(reader(page)).toHaveCount(0);
    await tabButton(page, "plan.md").click();
    await expect(editor(page)).toContainText("The first paragraph");
    await tabButton(page, "ideas.md").click();
    await expect(editor(page)).toContainText("A list of things");
    expect(await mock.documentWrites()).toEqual([]);
  });

  test("foreground handoffs, reviews, explicit pointers and Source take precedence", async ({ page, mock }) => {
    await mock.queue([{ ...arrival, handed: true }]);
    await expect(editor(page)).toContainText("The first paragraph");
    await mock.queue([{ ...arrival, chosen: true, path: IDEAS, stops: [{ find: "things", note: "Start here" }] }]);
    await expect(page.getByText("Start here")).toBeVisible();
    await mock.queue([{ ...arrival, chosen: true, path: ROOT + "/docs/guide.md", source: true }]);
    await expect(page.locator(".monaco-editor .view-lines")).toContainText("Guide");
    await mock.queue([{ ...arrival, chosen: true, review: { id: "waiting" } }]);
    await expect(page.getByRole("region", { name: "Review bar" })).toBeVisible();
    expect(await mock.calls("load_annotations")).toEqual([]);
    expect(await mock.calls("verdict_send")).toEqual([]);
    expect(await mock.documentWrites()).toEqual([]);
  });

  test("a fresh tab from Files goes to Scorro and the prior draft retains Undo", async ({ page, mock }) => {
    await mock.queue([{ ...arrival, handed: true }]);
    await expect(editor(page)).toBeVisible();
    await modeButton(page, "Edit").click();
    await typeAtEnd(page, editor(page).getByText("The first paragraph"), " Unsaved.");
    await page.locator(".tree-row").filter({ hasText: "ideas.md" }).click();
    await ready(page);
    await expect(reader(page)).toContainText("A list of things");
    await page.keyboard.press("Escape");
    await tabButton(page, "plan.md").click();
    await expect(editor(page)).toContainText("Unsaved.");
    await modeButton(page, "Edit").click();
    await editor(page).focus();
    await page.keyboard.press("Control+z");
    await expect(editor(page)).not.toContainText("Unsaved.");
    expect(await mock.documentWrites()).toEqual([]);
  });
});

test.describe("reading time without an underlying editor", () => {
  test.use({ config, editorFirst: false, clock: true });
  test("only the displayed revision earns reading time", async ({ page, mock }) => {
    const lastSeen = async () => ((await mock.calls("store_reading")).at(-1)?.args.entries as Place[] | undefined)
      ?.find(p => p.path === PLAN)?.seen?.hash;
    await mock.queue([arrival]);
    await ready(page);
    await page.clock.runFor(2700);
    const original = await mock.hash(PLAN_TEXT);
    await expect.poll(lastSeen).toBe(original);
    const updated = "# A different document\n\nNew material.\n";
    await mock.changeOnDisk(PLAN, updated);
    const reload = reader(page).getByRole("button", { name: "Read updated version" });
    await expect(reload).toBeVisible();
    await page.clock.runFor(2700);
    expect(await lastSeen()).toBe(original);
    await reload.click();
    await expect(reader(page)).toContainText("New material.");
    await ready(page);
    await page.clock.runFor(2700);
    await expect.poll(lastSeen).toBe(await mock.hash(updated));
    expect(await mock.documentWrites()).toEqual([]);
  });
});

test.describe("Reading list", () => {
  const path = "/outside/approved.md";
  test.use({ editorFirst: false, config: { ...config, files: { ...config.files, [path]: PLAN_TEXT }, approveReading: true,
    reading: [{ path, updated: 1, seen: { at: 1, hash: "old" } }] } });
  test("an ordinary Reading row honors the preference only after approval", async ({ page, mock }) => {
    await mock.hold("open_reading");
    await page.getByRole("button", { name: "Reading", exact: true }).click();
    await page.locator(".tree-row").filter({ hasText: "approved.md" }).click();
    await mock.waitForCall("open_reading");
    expect(await mock.calls("load_annotations")).toEqual([]);
    await mock.release("open_reading");
    await ready(page);
    await expect(reader(page)).toContainText("The first paragraph");
    expect(await mock.calls("open_document")).toEqual([]);
    expect(await modules(page)).toEqual([]);
    expect(await mock.documentWrites()).toEqual([]);
  });
});
