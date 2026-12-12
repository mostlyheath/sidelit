// File → Export as HTML… and File → Print…: the page as Read draws it, made into one file that runs nothing and asks
// the network for nothing, and printed without the window around it.
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import type { Browser, Page } from "@playwright/test";
import { BASE, ROOT, editor, expect, modeButton, tabButton, test, typeAtEnd, type Mock } from "./fixtures";
import type { MockConfig } from "./mock";
import { HOSTILE } from "./svg-cases";
import { UNSAFE_DOCUMENT } from "../tests/html-cases";

const REPORT = `${ROOT}/Report.md`;
const REPORT_TEXT = readFileSync(new URL("../samples/Report.md", import.meta.url), "utf8");
const PNG = "data:image/png;base64," + readFileSync(new URL("../src-tauri/icons/32x32.png", import.meta.url)).toString("base64");
const CONFIG: MockConfig = { ...BASE, files: { ...BASE.files, [REPORT]: REPORT_TEXT, [`${ROOT}/assets/sidelit.png`]: "" }, images: { [`${ROOT}/assets/sidelit.png`]: PNG }, open: [REPORT] };

const menu = (mock: Mock, action: string) => mock.emit("menu-action", action);
async function exported(page: Page, mock: Mock, count = 1): Promise<{ name: string; html: string }> {
  await menu(mock, "export-html");
  await expect.poll(() => page.evaluate(() => window.__mock.exports.length), { timeout: 30_000 }).toBe(count);
  return page.evaluate((count) => window.__mock.exports[count - 1], count);
}

/** What no exported file may hold, read from the file as a browser parses it: hostile markup kept as text is only text. */
async function inert(browser: Browser, html: string): Promise<string[]> {
  const context = await browser.newContext({ javaScriptEnabled: false });
  await context.route("**/*", (route) => route.abort());
  const page = await context.newPage();
  await page.setContent(html, { waitUntil: "load" });
  // Run as a page script would; the file itself runs none.
  const found = await page.evaluate(() => {
    const found: string[] = [];
    const ACTIVE = ["script", "iframe", "frame", "object", "embed", "portal", "form", "input", "button", "base", "link", "template", "noscript", "foreignobject", "use", "image", "animate", "set", "math"];
    for (const element of document.querySelectorAll("*")) {
      const tag = element.localName.toLowerCase();
      if (ACTIVE.includes(tag)) found.push(`<${tag}>`);
      if (tag === "meta" && element.hasAttribute("http-equiv") && element.getAttribute("http-equiv")!.toLowerCase() !== "content-security-policy") found.push("meta http-equiv");
      for (const { name, value } of element.attributes) {
        if (name.startsWith("on")) found.push(`${tag}@${name}`);
        if (["srcset", "srcdoc", "action", "formaction", "xlink:href", "background", "poster", "data", "ping"].includes(name)) found.push(`${tag}@${name}`);
        if (name === "src" && !/^data:image\/(png|jpeg|gif|webp|svg\+xml);base64,/.test(value)) found.push(`${tag}@src ${value.slice(0, 40)}`);
        if (name === "href" && !(tag === "a" && /^(https?:\/\/|mailto:|#)/.test(value))) found.push(`${tag}@href ${value.slice(0, 40)}`);
        if (/javascript:|vbscript:|data:text|url\((?!#|data:font\/woff2)/i.test(value)) found.push(`${tag}@${name} ${value.slice(0, 40)}`);
        // A web link may name any address: it is followed only when clicked. Nothing else may.
        if (/attacker\.invalid/.test(value) && !(tag === "a" && name === "href")) found.push(`${tag}@${name} ${value.slice(0, 40)}`);
      }
    }
    for (const style of document.querySelectorAll("style"))
      for (const match of style.textContent!.matchAll(/url\(([^)]*)\)|@import/g))
        if (!match[1]?.startsWith("data:font/woff2;base64,")) found.push(`style ${match[0].slice(0, 40)}`);
    return found;
  });
  await context.close();
  return found;
}

/** Opens the file as a person would, from disk with no network: every request it makes is counted and refused. */
async function opened(browser: Browser, html: string) {
  const file = join(mkdtempSync(join(tmpdir(), "sidelit-export-")), "page.html");
  writeFileSync(file, html);
  const url = pathToFileURL(file).href;
  const context = await browser.newContext({ offline: true, javaScriptEnabled: true });
  const requests: string[] = [], errors: string[] = [];
  await context.route((target) => target.protocol !== "file:", (route) => { requests.push(route.request().url()); return route.abort(); });
  const page = await context.newPage();
  // Any console error fails, a refusal by the file's own policy among them: nothing in it should try to load.
  page.on("console", (message) => { if (message.type() === "error") errors.push(message.text()); });
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("request", (request) => { if (!request.url().startsWith("data:") && request.url() !== url) requests.push(request.url()); });
  await page.goto(url, { waitUntil: "load" });
  await page.evaluate(() => document.fonts.ready);
  return { page, requests, errors, close: () => context.close() };
}

test.describe("a report", () => {
  test.use({ config: CONFIG });

  test("exports as one file that draws the page offline, with nothing that runs or loads", async ({ page, mock, browser }) => {
    await expect(editor(page).locator(".katex").first()).toBeVisible();
    const { name, html } = await exported(page, mock);
    expect(name).toBe("Report.md");
    await expect(page.getByText("Exported the page as HTML.")).toBeVisible();
    expect(await inert(browser, html)).toEqual([]);
    expect(html).toContain(`<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; font-src data:`);
    expect(html.length).toBeLessThan(1024 * 1024);

    const file = await opened(browser, html);
    const shown = file.page.locator("main.sidelit-export");
    await expect(shown.getByRole("heading", { level: 1 })).toHaveText("Cache rollout report");
    await expect(shown.locator("table tr")).toHaveCount(4);
    await expect(shown.locator("pre.sidelit-code .tok-keyword").first()).toHaveText("export");
    await expect(shown.locator("figure.sidelit-diagram svg.pele")).toBeVisible();
    // The page's Expand button is Read's own, and no part of the exported page.
    await expect(editor(page).getByRole("button", { name: "Expand" })).toHaveCount(1);
    await expect(shown.locator("button")).toHaveCount(0);
    expect(html).not.toContain("sidelit-diagram-expand");
    await expect(shown.locator(".katex")).toHaveCount(3);
    await expect(shown.locator(".sidelit-alert-note")).toContainText("Note");
    await expect(shown.locator("sup.sidelit-note-ref a")).toHaveAttribute("href", "#sidelit-note-1");
    await expect(shown.locator("details summary kbd")).toHaveText("not");
    await expect(shown.locator(".sidelit-image-missing")).toContainText("A chart on the web");
    for (const image of await shown.locator("img").all())
      expect(await image.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0)).toBe(true);
    await expect(shown.locator("img")).toHaveCount(2);
    // A relative file link reads as its words; a web link stays.
    await expect(shown.getByRole("link", { name: "the dashboard" })).toHaveAttribute("href", "https://example.com/dashboard");
    await expect(shown.getByText("the plan", { exact: true })).not.toHaveAttribute("href");
    // The page's own fonts and KaTeX's draw, from inside the file.
    expect(await file.page.evaluate(() => document.fonts.check("16px SidelitProse") && document.fonts.check("16px KaTeX_Main"))).toBe(true);
    expect(await file.page.evaluate(() => [...document.fonts].filter((font) => font.status === "loaded").map((font) => font.family))).toEqual(expect.arrayContaining(["SidelitProse", "KaTeX_Main"]));
    expect(file.requests).toEqual([]);
    expect(file.errors).toEqual([]);
    await file.close();
  });

  test("exports the draft as it stands from Edit, and changes neither the draft nor the file", async ({ page, mock }) => {
    await modeButton(page, "Edit").click();
    await typeAtEnd(page, editor(page).getByText("Cold starts, and requests during a deploy."), " Typed, not saved.");
    const { html } = await exported(page, mock);
    expect(html).toContain("Typed, not saved.");
    await expect(editor(page)).toContainText("Typed, not saved.");
    await expect(editor(page)).toHaveAttribute("contenteditable", "true");
    expect(await mock.documentWrites()).toEqual([]);
    expect(await mock.disk(REPORT)).toBe(REPORT_TEXT);
    // Nothing of the copy stays in the window.
    await expect(page.locator(".export-copy")).toHaveCount(0);
    await expect(page.locator(".rich-editor .ProseMirror")).toHaveCount(1);
  });

  test("prints the same page without the window around it", async ({ page, mock }) => {
    await expect(editor(page).locator(".katex").first()).toBeVisible();
    await menu(mock, "theme-stillwater-deep");
    await menu(mock, "settings");
    const settings = page.getByRole("dialog", { name: "Settings" });
    await settings.getByRole("tab", { name: "Fonts" }).click();
    await settings.getByLabel("Reading font").selectOption({ label: "Georgia" });
    await settings.getByLabel("Code font").selectOption({ label: "Menlo" });
    await settings.getByRole("button", { name: "Close" }).click();
    await menu(mock, "print");
    await mock.waitForCall("print_page", 1);
    const printed = page.locator("#sidelit-print main.sidelit-export");
    await expect(printed.locator("svg.pele")).toHaveCount(1);
    await expect(page.locator("#sidelit-print")).toBeHidden();
    await page.emulateMedia({ media: "print" });
    await expect(printed).toBeVisible();
    await expect(printed).toHaveCSS("font-family", /^SidelitProse/);
    await expect(printed.locator("pre code").first()).toHaveCSS("font-family", /^SidelitMono/);
    await expect(page.locator(".app")).toBeHidden();
    // Light whatever the window's theme, and no break inside code, a table row, a diagram, or a picture.
    const light = await printed.evaluate((main) => {
      const channels = (value: string) => value.match(/\d+(\.\d+)?/g)!.slice(0, 3).map(Number);
      const ink = channels(getComputedStyle(main).color), paper = channels(getComputedStyle(document.body).backgroundColor);
      return { ink: ink.every((c) => c < 110), paper: paper.every((c) => c > 240), width: main.getBoundingClientRect().width, html: getComputedStyle(document.documentElement).overflow };
    });
    expect(light).toMatchObject({ ink: true, paper: true, html: "visible" });
    for (const selector of ["pre", "tr", "figure", "img"])
      expect(await printed.locator(selector).first().evaluate((element) => getComputedStyle(element).breakInside), selector).toBe("avoid");
    const pdf = await page.pdf({ format: "A4" });
    expect(pdf.length).toBeGreaterThan(10_000);
    await page.emulateMedia({ media: "screen" });
    await expect(page.locator(".app")).toBeVisible();
    expect(await mock.documentWrites()).toEqual([]);
  });

});

test.describe("a cancelled export", () => {
  test.use({ config: { ...CONFIG, cancelExport: true } });
  test("says nothing and writes nothing", async ({ page, mock }) => {
    await expect(editor(page).locator(".katex").first()).toBeVisible();
    await menu(mock, "export-html");
    await mock.waitForCall("export_html", 1);
    await page.waitForTimeout(200);
    await expect(page.getByText("Exported the page as HTML.")).toHaveCount(0);
    expect(await page.evaluate(() => window.__mock.exports.length)).toBe(0);
  });
});

test.describe("hostile documents", () => {
  const DOC = `${ROOT}/hostile.md`;
  const NAMES = Object.keys(HOSTILE);
  const TEXT = `${UNSAFE_DOCUMENT}\n\n${NAMES.map((name) => `![${name}](hostile/${name}.svg)`).join("\n\n")}\n\n<p><img src="hostile/link.svg" alt="html link"></p>\n\nThe last line.\n`;
  const images = Object.fromEntries(NAMES.map((name) => [`${ROOT}/hostile/${name}.svg`, { url: "data:image/svg+xml;base64," + Buffer.from(HOSTILE[name]).toString("base64"), size: [120, 60] as [number, number] }]));
  const files = Object.fromEntries(NAMES.map((name) => [`${ROOT}/hostile/${name}.svg`, ""]));
  test.use({ config: { ...BASE, files: { ...BASE.files, ...files, [DOC]: TEXT, [`${ROOT}/a.png`]: "" }, images, open: [DOC] } });

  test("export inert: hostile HTML stays text or is left out, and a hostile SVG stays an image", async ({ page, mock, browser }) => {
    await expect(editor(page).getByText("The last line.")).toBeVisible();
    const { html } = await exported(page, mock);
    expect(await inert(browser, html)).toEqual([]);
    const body = html.slice(html.indexOf("<body>"));
    expect(body.match(/<img src="data:image\/svg\+xml;base64,/g)).toHaveLength(NAMES.length + 1);
    const file = await opened(browser, html);
    await expect(file.page.getByText("The last line.")).toBeVisible();
    expect(await file.page.evaluate(() => (window as unknown as { __pwned?: string }).__pwned)).toBeUndefined();
    for (const image of await file.page.locator("img").all()) {
      await image.click({ force: true });
      await image.hover({ force: true });
    }
    expect(file.requests).toEqual([]);
    expect(file.errors).toEqual([]);
    expect(file.page.url()).toMatch(/^file:.*page\.html$/);
    await file.close();
  });
});

test.describe("a page whose images pass the limit", () => {
  const DOC = `${ROOT}/large.md`;
  // A short page naming one 2 MiB image nine times: the file would be over 18 MiB.
  const LARGE = "data:image/png;base64," + "A".repeat(2 * 1024 * 1024);
  const TEXT = "# Large\n\n" + Array.from({ length: 9 }, (_, i) => `![copy ${i}](big.png)`).join("\n\n") + "\n";
  test.use({ config: { ...BASE, files: { ...BASE.files, [DOC]: TEXT, [`${ROOT}/big.png`]: "" }, images: { [`${ROOT}/big.png`]: LARGE }, open: [DOC] } });

  test("is refused in one sentence before anything is built or the Save dialog opens", async ({ page, mock }) => {
    await expect(editor(page).getByRole("heading", { name: "Large" })).toBeVisible();
    await menu(mock, "export-html");
    await expect(page.getByText("This page is too large to export: with its images inside, the file would pass 16 MiB.")).toBeVisible({ timeout: 30_000 });
    expect(await mock.calls("export_html")).toEqual([]);
    await expect(page.locator(".export-copy")).toHaveCount(0);
    // Print has no file to bound, so it prints the page.
    await menu(mock, "print");
    await mock.waitForCall("print_page", 1);
  });
});

test.describe("what cannot be exported or printed", () => {
  test.use({ config: { ...BASE, files: { ...BASE.files, [`${ROOT}/page.html`]: "<h1>Page</h1>", [`${ROOT}/tool.py`]: "print(1)\n" }, open: [`${ROOT}/page.html`] } });

  test("says why in the palette, and the menu does nothing", async ({ page, mock }) => {
    const dialog = page.getByRole("dialog");
    for (const [label, words] of [["Export as HTML", "Only a Markdown page exports or prints"], ["Print", "Only a Markdown page exports or prints"]]) {
      await page.keyboard.press("Control+k");
      await page.keyboard.type(label);
      await expect(dialog.getByText(words).first()).toBeVisible();
      await page.keyboard.press("Escape");
    }
    await menu(mock, "export-html");
    await menu(mock, "print");
    await page.keyboard.press("Control+Shift+p");
    await page.waitForTimeout(300);
    expect(await mock.calls("export_html")).toEqual([]);
    expect(await mock.calls("print_page")).toEqual([]);
  });
});

test.describe("a document on another machine", () => {
  const NOTES = "remote://arthur/home/me/notes.md";
  const TEXT = "# Charts\n\n![the run](charts/run.png)\n\n![a secret](../secret/key.png)\n\nThe end.\n";
  test.use({ config: { ...BASE, remote: { machines: ["arthur"], files: { [NOTES]: TEXT }, images: { "remote://arthur/home/me/charts/run.png": PNG } } } });

  test("exports with its images read from there", async ({ page, mock, browser }) => {
    await mock.fromHost("arthur", [{ path: NOTES, directory: false, source: false, stops: [], append: false }]);
    await tabButton(page, "notes.md").click();
    await expect(editor(page)).toContainText("The end.");
    const { name, html } = await exported(page, mock);
    expect(name).toBe("notes.md");
    expect(await inert(browser, html)).toEqual([]);
    expect(html).toContain(`<img src="${PNG}" alt="the run"`);
    expect(html).toContain('<span class="sidelit-image-missing">Image on arthur: a secret</span>');
    expect(await mock.calls("image_data")).toEqual([]);
    // The pane commands take either kind of path; panes.rs keeps them apart by the identity.
    for (const call of await mock.calls()) expect(JSON.stringify(call.args ?? {}).includes("remote://") && !call.cmd.startsWith("remote_") && !call.cmd.startsWith("pane_"), call.cmd).toBe(false);
  });
});
