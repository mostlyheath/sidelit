import { readFileSync } from "node:fs";
import { LAST_REFERENCE, scorroReport } from "../bench/scorro-report";
import { BASE, expect, PLAN, test } from "./fixtures";

const probe = readFileSync("bench/engines/mac.js", "utf8");
test.use({ editorFirst: false, config: { ...BASE, open: [], files: { [PLAN]: scorroReport(80) } } });

test("packaged reader probe checks the final match, returns and can repeat after Close", async ({ page, mock }) => {
  for (const mode of ["indexed", "native"]) {
    await page.locator(".app:not([inert]) .home-bar").waitFor();
    await page.evaluate(probe + `\nwindow.result = measureReader(${JSON.stringify(LAST_REFERENCE)}, "${mode}"); void 0`);
    await mock.queue([{ path: PLAN, directory: false, chosen: true, source: false, stops: [], append: false }]);
    const sample = await page.evaluate("window.result") as {
      firstProse: number; ready: number; findThroughFrames: number; dispatch: number; scrollGap: number;
      panels: Record<string, { focus: number; frame: number }>;
    };
    expect(Object.keys(sample.panels)).toEqual(mode === "indexed" ? ["immediate", "settled", "shortcut"] : []);
    for (const { focus, frame } of Object.values(sample.panels)) {
      expect(focus).toBeGreaterThanOrEqual(0);
      expect(frame).toBeGreaterThanOrEqual(focus);
    }
    expect(sample.firstProse).toBeGreaterThan(0);
    expect(sample.ready).toBeGreaterThanOrEqual(sample.firstProse);
    expect(sample.findThroughFrames).toBeGreaterThanOrEqual(sample.dispatch);
    expect(sample.scrollGap).toBeGreaterThan(0);
    await page.locator('.sc-top [aria-label="Close document"]').click();
    await page.locator(".scorro-reader").waitFor({ state: "detached" });
  }
  expect(await mock.documentWrites()).toEqual([]);
});

test.describe("Mac partial layout", () => {
  test.use({ config: { ...BASE, open: [], files: { [PLAN]: scorroReport(180) } } });

  test("limits preparation to eligible Mac panes and keeps prepared groups laid out through promotion", async ({ page, mock }) => {
    // Match the desktop build target, including Vite's development default.
    const mac = (process.env.TAURI_ENV_PLATFORM ?? "darwin") === "darwin";
    for (const memory of [8, 4]) {
      await page.locator(".app:not([inert]) .home-bar").waitFor();
      await page.evaluate(memory => {
        Object.defineProperty(window, "requestIdleCallback", { configurable: true, value: undefined });
        Object.defineProperty(navigator, "deviceMemory", { configurable: true, value: memory });
      }, memory);
      await mock.queue([{ path: PLAN, directory: false, chosen: true, source: false, stops: [], append: false }]);
      const article = page.locator('.reading-document .scorro-reader[data-state="ready"] .scorro-page');
      await expect(article).toBeVisible();
      const prepared = article.locator(":scope > .sc-batch.sc-unread:nth-child(even)").nth(4);
      if (memory === 8 && mac) {
        await expect(prepared).toHaveCSS("content-visibility", "visible");
        await expect(article.locator(":scope > .sc-batch.sc-unread:nth-child(odd)").nth(4))
          .toHaveCSS("content-visibility", "auto");
        // Keep the original group after promotion removes sc-unread.
        const group = await prepared.elementHandle();
        await group!.evaluate(el => el.scrollIntoView({ block: "center" }));
        await expect.poll(() => group!.evaluate(el => getComputedStyle(el.querySelector("p")!)
          .getPropertyValue("text-wrap-style"))).toBe("pretty");
        expect(await group!.evaluate(el => getComputedStyle(el).contentVisibility)).toBe("visible");
      } else {
        await expect(article).not.toHaveClass(/sc-partial-layout/);
        if (memory === 4) await expect(article.locator(".sc-unread")).toHaveCount(0);
        else await expect(prepared).toHaveCSS("content-visibility", "auto");
      }
      await page.locator('.sc-top [aria-label="Close document"]').click();
      await expect(article).toHaveCount(0);
    }
    expect(await mock.documentWrites()).toEqual([]);
  });
});

for (const [kind, text] of [
  ["an oversized block", scorroReport(180) + "\n" + "A long line. ".repeat(640)],
  ["more than 16,384 blocks", ("## A section\n\n" + "Short paragraph.\n\n".repeat(19)).repeat(821)],
]) {
  test.describe(`Mac layout with ${kind}`, () => {
    test.use({ config: { ...BASE, open: [], files: { [PLAN]: text } } });
    test("leaves all distant groups deferred on a desktop", async ({ page, mock }) => {
      await page.locator(".app:not([inert]) .home-bar").waitFor();
      await page.evaluate(() => {
        Object.defineProperty(window, "requestIdleCallback", { value: undefined });
        Object.defineProperty(navigator, "deviceMemory", { value: 8 });
      });
      await mock.queue([{ path: PLAN, directory: false, chosen: true, source: false, stops: [], append: false }]);
      const article = page.locator('.reading-document .scorro-reader[data-state="ready"] .scorro-page');
      await expect(article.locator(":scope > .sc-batch.sc-unread:nth-child(even)").nth(4))
        .toHaveCSS("content-visibility", "auto");
      await expect(article).not.toHaveClass(/sc-partial-layout/);
      expect(await mock.documentWrites()).toEqual([]);
    });
  });
}

test.describe("Mac remote PDF probe", () => {
  const path = "remote://fixture/reports/atlas.pdf";
  test.use({ config: { ...BASE, open: [], remote: { machines: ["fixture"], files: { [path]: "" } } } });
  test("checks chart pixels and selectable heading on consecutive host visits", async ({ page, mock }) => {
    const module = "../bench/pdf/fixtures.mjs";
    const { fixtures, report } = await import(module);
    const source = readFileSync("bench/remote/mac_page.js", "utf8");
    for (const fixture of [fixtures.atlas, { ...fixtures.scans, pages: 1 }]) {
      await mock.changeRemote(path, report(fixture).toString("latin1"));
      await page.locator(".home-bar").waitFor();
      await page.evaluate(source + "\nwindow.result = measureRemotePage(); void 0");
      await mock.fromHost("fixture", [{ path, directory: false, source: false, stops: [], append: false }]);
      expect(await page.evaluate("window.result")).toBeGreaterThan(0);
      await page.locator(".pdf-reader").waitFor({ state: "detached" });
    }
    expect(await mock.documentWrites()).toEqual([]);
  });
});
