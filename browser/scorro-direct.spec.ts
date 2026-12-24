import { readFileSync } from "node:fs";
import type { Page } from "@playwright/test";
import type { Place } from "../src/reading";
import { BASE, IDEAS, PLAN, PLAN_TEXT, ROOT, editor, expect, modeButton, tabButton, test, typeAtEnd } from "./fixtures";

const config = { ...BASE, open: [] };
const arrival = { path: PLAN, directory: false, source: false, stops: [], append: false };
const reader = (page: Page) => page.getByRole("region", { name: "Reading view" });
const ready = (page: Page) => expect(page.locator(".reading-document .scorro-reader")).toHaveAttribute("data-state", "ready");
const actions = (page: Page) => reader(page).getByRole("button", { name: "Document actions" }).click();
async function choose(page: Page, label: string) {
  await actions(page);
  await reader(page).getByRole("button", { name: label, exact: true }).click();
}
const modules = (page: Page) => page.evaluate(() => performance.getEntriesByType("resource")
  .map(entry => new URL(entry.name).pathname).filter(path => /\/src\/(Rich|Source)\.tsx$/.test(path)));

test("opt in without remounting the editor, then start in Scorro without either editor", async ({ page, mock }) => {
  const original = await editor(page).elementHandle();
  await mock.emit("menu-action", "settings");
  const setting = page.getByRole("checkbox", { name: "Open Markdown in Reading View" });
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
  await expect(reader(page)).toHaveCount(0);
  await expect(editor(page)).toContainText("The first paragraph");
  await expect(modeButton(page, "Edit")).toHaveAttribute("aria-pressed", "true");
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

  test("Mac Home can load reader code without starting a parser or opening a document", async ({ page, mock }) => {
    const mac = (process.env.TAURI_ENV_PLATFORM ?? "darwin") === "darwin";
    const requests: string[] = [];
    page.on("framenavigated", frame => { if (frame === page.mainFrame()) requests.length = 0; });
    page.on("request", req => {
      if (new URL(req.url()).pathname.endsWith("/src/scorro/Reader.tsx")) requests.push("reader");
    });
    page.on("worker", () => requests.push("worker"));
    await page.addInitScript(() => {
      Object.defineProperty(navigator, "deviceMemory", { value: Number(sessionStorage.getItem("test-memory")) });
    });
    for (const memory of [4, 8]) {
      await page.evaluate(value => sessionStorage.setItem("test-memory", String(value)), memory);
      await page.reload();
      await page.locator(".app:not([inert]) .home-bar").waitFor();
      await page.evaluate(() => new Promise<void>(done => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
      if (mac && memory === 8) await expect.poll(() => requests).toEqual(["reader"]);
      else expect(requests).toEqual([]);
      expect(await mock.calls("open_document")).toEqual([]);
      await expect(reader(page)).toHaveCount(0);
    }
    await mock.queue([arrival]);
    await ready(page);
    expect(requests).toContain("worker");
    expect(await mock.documentWrites()).toEqual([]);
  });

  test("paper follows the reader into the title bar and Home, while Source uses the editor theme", async ({ page, mock }) => {
    const frame = async () => (await mock.calls("set_frame_color")).at(-1)?.args.color;
    await mock.queue([arrival]);
    await ready(page);
    const pane = await reader(page).locator(".sc-scroll").elementHandle();
    await reader(page).getByRole("button", { name: "Reading settings" }).click();
    for (const [name, color] of [["White", "#ffffff"], ["Deep", "#171a24"], ["Paper", "#faf8f2"], ["Dusk", "#272522"]]) {
      await reader(page).getByRole("button", { name, exact: true }).click();
      await expect.poll(frame).toBe(color);
      await expect.poll(async () => (await mock.calls("remember_frame")).at(-1)?.args).toMatchObject({ light: color, dark: color });
    }
    await reader(page).getByRole("button", { name: "Close settings" }).click();
    expect(await pane!.evaluate(node => node.isConnected)).toBe(true);
    await choose(page, "Source");
    await expect(page.locator(".monaco-editor").first()).toBeVisible();
    const editorColor = await page.locator(".app").evaluate(node => getComputedStyle(node).getPropertyValue("--chrome").trim());
    await expect.poll(frame).toBe(editorColor);
    await modeButton(page, "Read").click();
    await ready(page);
    await reader(page).getByRole("button", { name: "Close document" }).click();
    const open = page.getByRole("button", { name: "Open a document", exact: true });
    await expect(open).toHaveCSS("background-color", "rgb(234, 224, 205)");
    await open.hover();
    await expect(open).toHaveCSS("color", "rgb(39, 37, 34)");
    await expect.poll(frame).toBe("#272522");
    expect(await mock.documentWrites()).toEqual([]);
  });

  test("a fresh window reads a local Markdown file by default and remembers opting out", async ({ page, mock }) => {
    expect(await page.evaluate(() => localStorage.getItem("openMarkdownInScorro"))).toBeNull();
    await mock.queue([{ ...arrival, chosen: true }]);
    await ready(page);
    expect(await modules(page)).toEqual([]);
    await page.keyboard.press("Escape");
    await expect(reader(page)).toBeVisible();
    await choose(page, "Settings…");
    const setting = page.getByRole("checkbox", { name: "Open Markdown in Reading View" });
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

  test("the reader is the document, Escape dismisses layers and Close returns home", async ({ page, mock }) => {
    await mock.queue([arrival]);
    await ready(page);
    await expect(page.locator("dialog[open]")).toHaveCount(0);
    await expect(page.locator(".tabs, .toolbar")).toHaveCount(0);
    const pane = reader(page).getByRole("region", { name: "Reading pane" });
    const original = await pane.elementHandle();
    await page.getByRole("button", { name: "Library", exact: true }).click();
    await expect(page.getByRole("complementary", { name: "Document sidebar" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.locator(".sidebar")).toHaveCount(0);
    await page.keyboard.press("Control+f");
    await expect(reader(page).locator(".sc-find input")).toBeFocused();
    await page.keyboard.press("Escape");
    await page.keyboard.press("Control+k");
    await expect(page.locator("dialog[open]")).toBeVisible();
    await page.keyboard.press("Escape");
    await reader(page).getByRole("button", { name: "Focus mode" }).click();
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    expect(await original!.evaluate(node => node.isConnected)).toBe(true);
    await reader(page).getByRole("button", { name: "Close document" }).click();
    await expect(page.getByRole("heading", { name: "Sidelit" })).toBeVisible();
    await expect(reader(page)).toHaveCount(0);
    expect(await modules(page)).toEqual([]);
    expect(await mock.documentWrites()).toEqual([]);
  });

  test("Close from Reading View checks the dirty draft and Cancel stays on the same page", async ({ page, mock }) => {
    await mock.queue([arrival]);
    await ready(page);
    await choose(page, "Edit");
    await typeAtEnd(page, editor(page).getByText("The first paragraph"), " Still here.");
    await modeButton(page, "Read").click();
    await ready(page);
    await expect(reader(page)).toContainText("Still here.");
    await actions(page);
    await expect(reader(page).getByRole("button", { name: "Save", exact: true })).toBeVisible();
    await page.keyboard.press("Escape");
    await reader(page).getByRole("button", { name: "Close document" }).click();
    await expect(page.getByText("Save changes to plan.md?")).toBeVisible();
    await expect(page.getByRole("button", { name: "Cancel", exact: true })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.getByText("Save changes to plan.md?")).toHaveCount(0);
    await expect(reader(page)).toContainText("Still here.");
    await expect(page.locator(".rich-editor, .monaco-editor")).toHaveCount(0);
    await choose(page, "Edit");
    await expect(editor(page)).toContainText("Still here.");
    await editor(page).focus();
    await page.keyboard.press("Control+z");
    await expect(editor(page)).not.toContainText("Still here.");
    expect(await mock.documentWrites()).toEqual([]);
  });

  test("Quick Open and Search in Files share the reader and Back returns to the previous passage", async ({ page, mock }) => {
    await page.keyboard.press("Control+p");
    const quick = page.getByRole("dialog", { name: "Quick Open" });
    await quick.getByRole("combobox").fill("ideas");
    await quick.getByRole("option", { name: /ideas.md/ }).click();
    await ready(page);
    await expect(reader(page)).toContainText("A list of things");
    await expect(reader(page).getByRole("region", { name: "Reading pane" })).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(reader(page)).toContainText("A list of things");
    await mock.emit("menu-action", "search");
    const search = page.getByRole("dialog", { name: "Search in Files" });
    await search.getByRole("combobox").fill("first paragraph");
    await search.getByRole("option", { name: /plan.md/ }).click();
    await ready(page);
    await expect(reader(page)).toContainText("The first paragraph");
    await expect.poll(() => page.evaluate(() => [...(CSS.highlights.get("scorro-found") ?? [])].map(String))).toEqual(["first paragraph"]);
    await reader(page).getByRole("button", { name: "Back", exact: true }).click();
    await expect(reader(page)).toContainText("A list of things");
    expect(await modules(page)).toEqual([]);
    expect(await mock.documentWrites()).toEqual([]);
  });

  test("search verifies repeated lines, then offers Source for a hidden link destination", async ({ page, mock }) => {
    const body = Array.from({ length: 100 }, (_, i) => "Paragraph " + i + ".").join("\n\n");
    await mock.changeOnDisk(PLAN, "# Start\n\n" + body);
    await mock.changeOnDisk(IDEAS, "First repeatable phrase.\n\n" + body + "\n\nSecond repeatable phrase.\n\n[Read more](hidden-target)\n");
    await mock.queue([arrival]);
    await ready(page);
    const search = async (query: string, label: RegExp) => {
      await mock.emit("menu-action", "search");
      const dialog = page.getByRole("dialog", { name: "Search in Files" });
      await dialog.getByRole("combobox").fill(query);
      await dialog.getByRole("option", { name: label }).click();
      await ready(page);
    };
    const marker = reader(page).getByText("Paragraph 51.", { exact: true });
    // Opening a second document adds the tab strip above the reading pane.
    const top = () => marker.evaluate(node =>
      node.getBoundingClientRect().top - node.closest(".sc-scroll")!.getBoundingClientRect().top);
    await marker.evaluate(node => node.scrollIntoView({ block: "center" }));
    const before = await top();
    await search("REPEATABLE", /Second repeatable/);
    await expect(reader(page).getByText("Second repeatable phrase.")).toBeInViewport();
    await expect(reader(page).getByText("First repeatable phrase.")).not.toBeInViewport();
    await reader(page).getByRole("button", { name: "Back", exact: true }).click();
    await ready(page);
    await expect(reader(page)).toContainText("Start");
    await expect.poll(async () => Math.abs(await top() - before)).toBeLessThan(3);
    await search("hidden-target", /ideas.md/);
    expect(await modules(page)).toEqual([]);
    await reader(page).getByRole("button", { name: "Open Source at line 205" }).click();
    await expect(page.locator(".monaco-editor .view-lines")).toContainText("hidden-target");
    expect(await mock.documentWrites()).toEqual([]);
  });

  test("a handoff from arthur opens Scorro without loading an editor or touching local files", async ({ page, mock }) => {
    const path = "remote://arthur/home/me/notes.md";
    await mock.fromHost("arthur", [{ ...arrival, path }]);
    await ready(page);
    await expect(reader(page)).toContainText("Notes on arthur");
    await expect(reader(page)).toContainText("on arthur · read only");
    expect(await modules(page)).toEqual([]);
    await reader(page).getByRole("button", { name: "Bookmark this passage" }).click();
    await actions(page);
    await expect(reader(page).getByRole("button", { name: "Edit", exact: true })).toBeDisabled();
    await expect(reader(page).getByRole("button", { name: /^Saved?$/ })).toHaveCount(0);
    await page.keyboard.press("Escape");
    await choose(page, "Source");
    await modeButton(page, "Read").click();
    await ready(page);
    await expect(reader(page).getByRole("button", { name: "Remove bookmark" })).toBeVisible();
    await reader(page).getByRole("button", { name: "Contents", exact: true }).click();
    await expect(reader(page)).toContainText("Bookmarks last until you close the document tab.");
    for (const cmd of ["load_annotations", "store_annotations", "reading_questions", "open_document", "store_reading"])
      expect(await mock.calls(cmd)).toEqual([]);
    expect(await mock.documentWrites()).toEqual([]);
  });

  test("a failed worker offers the unmodified source", async ({ page, mock }) => {
    await page.evaluate(() => {
      window.Worker = new Proxy(window.Worker, {
        construct() { throw new DOMException("Test worker unavailable", "SecurityError"); },
      });
    });
    await mock.queue([arrival]);
    await expect(reader(page).getByRole("alert")).toContainText("The source is unchanged.");
    expect(await modules(page)).toEqual([]);
    await reader(page).getByRole("button", { name: "Open Source" }).click();
    await expect(page.locator(".monaco-editor .view-lines")).toContainText("The first paragraph");
    expect(await mock.documentWrites()).toEqual([]);
  });

  test("the latest disk revision passes through the normal fidelity gate on Edit", async ({ page, mock }) => {
    await mock.queue([{ ...arrival, chosen: true }]);
    await ready(page);
    const updated = "# New edition\r\n\r\n```js title=example\r\nconst answer = 42;\r\n```\r\n";
    await mock.changeOnDisk(PLAN, updated);
    await expect(reader(page).getByRole("button", { name: "Read updated version" })).toBeVisible();
    await expect(reader(page)).toContainText("The first paragraph");
    expect(await modules(page)).toEqual([]);
    await choose(page, "Edit");
    await expect(page.locator(".monaco-editor .view-lines")).toContainText("New edition");
    await expect(modeButton(page, "Edit")).toBeDisabled();
    await modeButton(page, "Read").click();
    await ready(page);
    await expect(reader(page)).toContainText("New edition");
    await choose(page, "Source");
    await expect(page.locator(".monaco-editor .view-lines")).toContainText("New edition");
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
    await expect(reader(page)).toContainText("The first paragraph");
    await page.keyboard.press("Escape");
    await tabButton(page, "ideas.md").click();
    await expect(reader(page)).toContainText("A list of things");
    expect(await mock.documentWrites()).toEqual([]);
  });

  test("plain CLI handoffs use Scorro while reviews, explicit pointers and Source take precedence", async ({ page, mock }) => {
    await mock.queue([{ ...arrival, handed: true }]);
    await ready(page);
    await expect(reader(page)).toContainText("The first paragraph");
    await mock.queue([{ ...arrival, chosen: true, path: IDEAS, stops: [{ find: "things", note: "Start here" }] }]);
    await expect(page.getByText("Start here")).toBeVisible();
    await mock.queue([{ ...arrival, chosen: true, path: ROOT + "/docs/guide.md", source: true }]);
    await expect(page.locator(".monaco-editor .view-lines")).toContainText("Guide");
    await mock.queue([{ ...arrival, chosen: true, review: { id: "waiting" } }]);
    await expect(page.getByRole("region", { name: "Review bar" })).toBeVisible();
    expect((await mock.calls("load_annotations")).map(call => call.args.path)).toEqual([PLAN]);
    expect(await mock.calls("verdict_send")).toEqual([]);
    expect(await mock.documentWrites()).toEqual([]);
  });

  test("a fresh tab from Files goes to Scorro and the prior draft retains Undo", async ({ page, mock }) => {
    await mock.queue([{ ...arrival, handed: true }]);
    await ready(page);
    await choose(page, "Edit");
    await expect(editor(page)).toBeVisible();
    await typeAtEnd(page, editor(page).getByText("The first paragraph"), " Unsaved.");
    await page.locator(".tree-row").filter({ hasText: "ideas.md" }).click();
    await ready(page);
    await expect(reader(page)).toContainText("A list of things");
    await page.keyboard.press("Escape");
    await tabButton(page, "plan.md").click();
    await expect(reader(page)).toContainText("Unsaved.");
    await choose(page, "Edit");
    await expect(editor(page)).toContainText("Unsaved.");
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
  test("recent documents wait for native approval before a single tab opens", async ({ page, mock }) => {
    await mock.hold("open_reading");
    await page.getByRole("button", { name: /approved.md/ }).click();
    await mock.waitForCall("open_reading");
    expect(await mock.calls("load_annotations")).toEqual([]);
    await mock.release("open_reading");
    await ready(page);
    await expect(page.locator(".tabs, .toolbar")).toHaveCount(0);
    expect(await modules(page)).toEqual([]);
    expect(await mock.documentWrites()).toEqual([]);
  });
  test("an ordinary Reading row honors the preference only after approval", async ({ page, mock }) => {
    await mock.hold("open_reading");
    await page.getByRole("button", { name: "Library", exact: true }).click();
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

test.describe("the remote Aliasing sample", () => {
  const root = "remote://arthur/home/me/samples";
  const path = root + "/Aliasing.md";
  const svg = readFileSync(new URL("../samples/assets/aliasing.svg", import.meta.url));
  const sample = readFileSync(new URL("../samples/Aliasing.md", import.meta.url), "utf8");
  test.use({ editorFirst: false, config: { ...config, remote: {
    files: { [path]: sample, [root + "/other.md"]: "# Other paper\n\n[Read waves](Aliasing.md)\n\n[Web](https://example.org/)" },
    images: { [root + "/assets/aliasing.svg"]: "data:image/svg+xml;base64," + svg.toString("base64") },
  } } });

  test("closing the current tab reveals a waiting remote handoff in Scorro", async ({ page, mock }) => {
    await mock.queue([{ ...arrival, source: true }]);
    await expect(page.locator(".monaco-editor .view-lines")).toContainText("The first paragraph");
    await mock.fromHost("arthur", [{ ...arrival, path }]);
    await expect(tabButton(page, "Aliasing.md")).toBeVisible();
    await expect(reader(page)).toHaveCount(0);
    await page.getByRole("button", { name: "Close plan.md" }).click();
    await ready(page);
    await expect(reader(page)).toContainText("Two waves, one recording");
    expect(await mock.documentWrites()).toEqual([]);
  });

  test("Scorro draws inline math and fetches a figure only from its original host on request", async ({ page, mock }) => {
    await mock.fromHost("arthur", [{ ...arrival, path }]);
    await ready(page);
    const article = reader(page).locator("article");
    await expect(article.getByRole("heading", { name: "Two waves, one recording" })).toBeVisible();
    await expect(article.locator(".scorro-math:not(.scorro-display)[data-tex^='2'] .katex")).toBeVisible();
    await expect(article.locator(".scorro-math[data-tex='1/8'] .katex")).toHaveCount(1);
    expect(await mock.calls("remote_image")).toEqual([]);
    await article.getByRole("button", { name: "Show figure" }).click();
    await expect(article.getByRole("button", { name: "Expand figure" })).toBeVisible();
    expect((await mock.calls("remote_image")).map(c => c.args)).toEqual([{ document: path, reference: "assets/aliasing.svg" }]);
    expect(await mock.calls("image_data")).toEqual([]);
    expect(await mock.calls("load_annotations")).toEqual([]);
    expect(await mock.documentWrites()).toEqual([]);
  });

  test("remote links use the web and remote grants, never a local path", async ({ page, mock }) => {
    await mock.fromHost("arthur", [{ ...arrival, path: root + "/other.md" }]);
    await ready(page);
    await reader(page).getByText("Web", { exact: true }).click();
    await reader(page).getByRole("button", { name: "Open link" }).click();
    await mock.waitForCall("open_web_link");
    await reader(page).getByText("Read waves", { exact: true }).click();
    await reader(page).getByRole("button", { name: "Open link" }).click();
    await expect(reader(page)).toContainText("Two waves, one recording");
    expect(await mock.calls("open_link")).toEqual([]);
    expect(await mock.calls("open_document")).toEqual([]);
  });
});

test.describe("restoring the reading workspace", () => {
  test.use({ editorFirst: false, config: { ...config, recovery: "on" } });
  test("restored Read tabs use Scorro and explicit Source stays in Source", async ({ page, mock }) => {
    await mock.queue([arrival]);
    await ready(page);
    await mock.waitForCall("save_session");
    const restore = async () => {
      await page.reload();
      await page.getByRole("button", { name: "Restore session" }).click({ force: true });
      await expect(page.locator(".app")).not.toHaveAttribute("inert", "");
    };
    await restore();
    await ready(page);
    expect(await modules(page)).toEqual([]);
    await expect(reader(page)).toContainText("The first paragraph");
    await choose(page, "Source");
    await expect(page.locator(".monaco-editor .view-lines")).toContainText("# Plan");
    await expect.poll(async () => JSON.stringify((await mock.calls("save_session")).at(-1)?.args)).toContain('"mode":"source"');
    await restore();
    await expect(page.locator(".monaco-editor .view-lines")).toContainText("# Plan");
    await expect(reader(page)).toHaveCount(0);
    await mock.emit("menu-action", "mode-read");
    await ready(page);
    expect(await mock.documentWrites()).toEqual([]);
  });
});

test.describe("read-only and directed arrivals", () => {
  test.use({ editorFirst: false, config: { ...config, clipboard: "# Clipboard test\n\n![Private](local.svg)" } });
  test("clipboard Markdown reads without file access or a private record", async ({ page, mock }) => {
    await mock.emit("menu-action", "clipboard");
    await ready(page);
    await expect(reader(page)).toContainText("Clipboard test");
    await expect(reader(page).getByRole("button", { name: "Show figure" })).toHaveCount(0);
    await actions(page);
    await expect(reader(page).getByRole("button", { name: "Edit", exact: true })).toBeDisabled();
    await page.keyboard.press("Escape");
    for (const cmd of ["image_data", "remote_image", "load_annotations", "store_annotations", "open_document"])
      expect(await mock.calls(cmd)).toEqual([]);
  });
  test("a deferred walkthrough keeps its instructions when the tab is chosen", async ({ page, mock }) => {
    await mock.queue([arrival]);
    await ready(page);
    await mock.queue([{ ...arrival, path: IDEAS, handed: true, stops: [{ find: "things", note: "Start with the list" }] }]);
    await expect(page.locator(".tab")).toHaveCount(2);
    await page.keyboard.press("Escape");
    await tabButton(page, "ideas.md").click();
    await expect(page.getByText("Start with the list")).toBeVisible();
    await expect(reader(page)).toHaveCount(0);
    expect(await mock.documentWrites()).toEqual([]);
  });
});

test.describe("Mac Text View", () => {
  test.use({ config, editorFirst: false });
  test("uses the tab snapshot, dismisses for overlays, replaces and releases on return", async ({ page, mock }) => {
    test.skip((process.env.TAURI_ENV_PLATFORM ?? "darwin") !== "darwin");
    const requests = async () => (await mock.calls("mac_reader")).map(c => JSON.parse(c.args.payload as string));
    await mock.queue([arrival]);
    await ready(page);
    await choose(page, "Mac Text View");
    await expect(page.locator(".mac-text")).toHaveAttribute("data-state", "ready");
    await expect(page.locator(".mac-pane")).toHaveCount(1);
    await expect(page.locator(".scorro-page")).toHaveCount(0);
    await expect.poll(async () => (await requests()).at(-1)?.op).toBe("place");
    const first = (await requests()).find(r => r.op === "show" && r.complete);
    expect(first.text).toContain("The first paragraph");
    await mock.emit("menu-action", "settings");
    await expect.poll(async () => (await requests()).at(-1)?.op).toBe("hide");
    await page.keyboard.press("Escape");
    await expect.poll(async () => (await requests()).at(-1)?.op).toBe("place");
    await mock.emit("menu-action", "find");
    await page.getByRole("search").getByRole("textbox").fill("first");
    await expect.poll(async () => (await requests()).some(r => r.op === "find" && r.query === "first")).toBe(true);
    await mock.queue([{ ...arrival, path: IDEAS, chosen: true }]);
    await expect.poll(async () => (await requests()).some(r => r.op === "close" && r.session === first.session)).toBe(true);
    await expect(page.locator(".mac-text")).toHaveAttribute("data-state", "ready");
    const second = (await requests()).filter(r => r.op === "show" && r.complete).at(-1);
    expect(second.session).not.toBe(first.session);
    await page.getByRole("button", { name: "Full Reader", exact: true }).click();
    await expect(page.locator(".scorro-page")).toHaveCount(1);
    await expect.poll(async () => (await requests()).at(-1)?.op).toBe("close");
    expect(await mock.documentWrites()).toEqual([]);
    expect(await mock.disk(PLAN)).toBe(PLAN_TEXT);
  });
});
