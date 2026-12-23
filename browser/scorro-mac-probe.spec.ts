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
