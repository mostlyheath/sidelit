import type { Page } from "@playwright/test";
import { BASE, PLAN, ROOT, expect, test, type Mock } from "./fixtures";
import { HOSTILE } from "./svg-cases";

const markdown = [
  "# Measurements",
  '![Phase portrait](phase.svg "Figure 1 · Three orbits")',
  "Compare ![Trace][detail] with the baseline.",
  "![Online](https://attacker.invalid/online.png) ![Absolute](/private/image.png)",
  "[![Linked](phase.svg)](report.md)",
  "| Value |\n| --- |\n| ![Cell](phase.svg) |",
  "![Missing](unknown.png)",
  "![Wrong type](wrong.png)",
  "![Not data](url.png)",
  "![Corrupt](corrupt.png)",
  "[detail]: trace.svg",
].join("\n\n");
const svg = (name: string) => ({
  url: "data:image/svg+xml;base64," + Buffer.from(HOSTILE[name]).toString("base64"),
  size: [120, 60] as [number, number],
});
const images = {
  [`${ROOT}/phase.svg`]: svg("remote"),
  [`${ROOT}/trace.svg`]: svg("script"),
  [`${ROOT}/wrong.png`]: "data:text/html;base64,SGVsbG8=",
  [`${ROOT}/url.png`]: "https://attacker.invalid/other.png",
  [`${ROOT}/corrupt.png`]: "data:image/png;base64,AAAA",
};
const files = { [PLAN]: markdown, ...Object.fromEntries(Object.keys(images).map(path => [path, ""])) };

// Start in Source so the normal Read editor doesn't request images of its own.
test.use({ config: { ...BASE, open: [], files, images } });

async function open(page: Page, mock: Mock) {
  await mock.queue([{ path: PLAN, directory: false, source: true, append: false, stops: [] }]);
  await expect(page.locator(".source-editor .view-lines")).toBeVisible();
  await mock.emit("menu-action", "scorro");
  await expect(page.locator("dialog .scorro-reader")).toHaveAttribute("data-state", "ready");
  return page.locator(".scorro-page");
}

test("only explicit local paragraph figures load, zoom and release their pixels", async ({ page, mock }) => {
  const requests: string[] = [];
  await page.route("https://attacker.invalid/**", route => { requests.push(route.request().url()); return route.abort(); });
  const article = await open(page, mock);
  const figure = article.getByRole("group", { name: "Phase portrait" });
  const original = await article.textContent();
  await expect(article.getByRole("button", { name: "Show figure" })).toHaveCount(6);
  await expect(article.locator("img")).toHaveCount(0);
  await figure.getByRole("button").evaluate((el: HTMLButtonElement) => el.click());
  expect(await mock.calls("image_data")).toEqual([]);
  await figure.getByRole("button", { name: "Show figure" }).press("Enter");
  const image = figure.locator("img");
  await expect(image).toHaveAttribute("alt", "Phase portrait");
  await expect(image).toHaveAttribute("src", /^data:image\/svg\+xml;base64,/);
  await expect(figure.locator("svg, script, iframe, object")).toHaveCount(0);
  const launch = figure.getByRole("button", { name: "Expand figure" });
  await launch.click();
  const dialog = page.getByRole("dialog", { name: "Expanded figure" });
  await expect(dialog).toContainText("Figure 1 · Three orbits");
  await expect(dialog.getByRole("button", { name: "Close figure" })).toBeFocused();
  await page.keyboard.press("=");
  await expect(dialog.locator("output")).toHaveText("200%");
  expect(await dialog.getByRole("region").evaluate(el => el.scrollWidth > el.clientWidth && el.scrollLeft > 0)).toBe(true);
  await page.keyboard.press("0");
  await expect(dialog.locator("output")).toHaveText("100%");
  await page.keyboard.press("Escape");
  await expect(launch).toBeFocused();
  expect(await article.textContent()).toBe(original);
  await figure.getByRole("button", { name: "Hide figure" }).click();
  await expect(image).toHaveCount(0);
  expect((await mock.calls("image_data")).map(call => call.args)).toEqual([{ document: PLAN, reference: "phase.svg" }]);
  expect(requests).toEqual([]);
  expect(await mock.documentWrites()).toEqual([]);
  expect(await mock.disk(PLAN)).toBe(markdown);
});

test("a fifth figure needs an explicit collapse, then a fresh request", async ({ page, mock }) => {
  const article = await open(page, mock);
  const sequence = Array.from({ length: 5 }, (_, i) => `![Plot ${i}](trace.svg)`).join("\n\n");
  await mock.changeOnDisk(PLAN, sequence);
  await page.getByRole("button", { name: "Read updated version" }).click();
  const plot = (i: number) => article.getByRole("group", { name: "Plot " + i });
  for (let i = 0; i < 4; i++) {
    await plot(i).getByRole("button", { name: "Show figure" }).click();
    await expect(plot(i).locator("img")).toBeVisible();
  }
  await plot(4).getByRole("button", { name: "Show figure" }).click();
  await expect(plot(4).getByRole("button", { name: "Hide another figure first" })).toBeVisible();
  expect(await mock.calls("image_data")).toHaveLength(4);
  await plot(0).getByRole("button", { name: "Hide figure" }).click();
  await plot(4).getByRole("button", { name: "Show figure" }).click();
  await expect(plot(4).locator("img")).toBeVisible();
  await expect(article.locator("img")).toHaveCount(4);
  expect(await mock.calls("image_data")).toHaveLength(5);
});

test("copy and annotate across a visible figure without control labels or image data", async ({ page, mock }) => {
  const article = await open(page, mock);
  const paragraph = article.locator("p").filter({ hasText: "Compare" });
  await paragraph.getByRole("button", { name: "Show figure" }).click();
  await expect(paragraph.locator("img")).toBeVisible();
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await paragraph.evaluate(el => document.getSelection()!.selectAllChildren(el));
  await page.keyboard.press("ControlOrMeta+c");
  const quote = "Compare Trace with the baseline.";
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(quote);
  expect(await page.evaluate(async () => (await navigator.clipboard.read()).flatMap(item => item.types))).toEqual(["text/plain"]);
  await page.getByRole("button", { name: "Question", exact: true }).click();
  await expect(page.locator(".question-sheet blockquote")).toContainText(quote);
  expect(await page.evaluate(() => "__pwned" in window)).toBe(false);
  expect(await mock.documentWrites()).toEqual([]);
});

test("loading is serial and a held reply cannot populate a newer revision", async ({ page, mock }) => {
  const article = await open(page, mock);
  await mock.hold("image_data");
  await article.getByRole("group", { name: "Phase portrait" }).getByRole("button").click();
  await mock.waitForCall("image_data");
  await article.getByRole("group", { name: "Trace" }).getByRole("button").click();
  await mock.changeOnDisk(PLAN, markdown.replace("Measurements", "Revised"));
  await page.getByRole("button", { name: "Read updated version" }).click();
  await expect(article.getByRole("heading", { name: "Revised" })).toBeVisible();
  await mock.release("image_data");
  await article.getByRole("group", { name: "Trace" }).getByRole("button").click();
  await expect(article.locator("img")).toHaveAttribute("alt", "Trace");
  expect((await mock.calls("image_data")).map(call => call.args.reference)).toEqual(["phase.svg", "trace.svg"]);
  expect(await mock.documentWrites()).toEqual([]);
});

test("missing, malformed and non-image replies fail privately and retry only on request", async ({ page, mock }) => {
  const requests: string[] = [];
  await page.route("https://attacker.invalid/**", route => { requests.push(route.request().url()); return route.abort(); });
  const article = await open(page, mock);
  for (const name of ["Missing", "Wrong type", "Not data", "Corrupt"]) {
    const figure = article.getByRole("group", { name });
    await figure.getByRole("button", { name: "Show figure" }).click();
    await expect(figure.getByRole("button", { name: /Retry/ })).toBeVisible();
  }
  await article.getByRole("group", { name: "Missing" }).getByRole("button", { name: /Retry/ }).click();
  await mock.waitForCall("image_data", 5);
  await expect(article.locator("img")).toHaveCount(0);
  await expect(article).not.toContainText(ROOT);
  expect(requests).toEqual([]);
  expect(await mock.documentWrites()).toEqual([]);
});

test.describe("narrow touch viewport", () => {
  test.use({ hasTouch: true, viewport: { width: 320, height: 650 } });
  test("the article keeps its measure and zoom controls stay in reach", async ({ page, mock }) => {
    const article = await open(page, mock);
    const figure = article.getByRole("group", { name: "Phase portrait" });
    await figure.getByRole("button", { name: "Show figure" }).tap();
    await figure.getByRole("button", { name: "Expand figure" }).tap();
    const dialog = page.getByRole("dialog", { name: "Expanded figure" });
    await dialog.getByRole("button", { name: "Zoom in" }).tap();
    await expect(dialog.locator("output")).toHaveText("200%");
    await dialog.getByRole("button", { name: "Zoom out" }).tap();
    await dialog.getByRole("button", { name: "Close figure" }).tap();
    await expect(dialog).toHaveCount(0);
    expect(await page.locator(".sc-scroll").evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    await figure.getByRole("button", { name: "Hide figure" }).tap();
    await expect(article.locator("img")).toHaveCount(0);
  });
});
