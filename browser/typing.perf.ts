// `pnpm bench:browser`: opening a 256 KiB document in the rich editor, and typing in it, in headless Chromium.
// Not part of `pnpm test:browser`. Prints medians; docs/performance.md has the budgets and the recorded numbers.
// Only a budget met today fails, and only on a wide miss, several times over: timing on a shared machine is noisy.
// Opening and typing in 256 KiB miss their budgets today (docs/performance.md), so they record numbers only.
import type { Page } from "@playwright/test";
import { KIB, markdownDocument } from "../bench/document";
import { READ_LIMIT } from "../src/fidelity";
import { BASE, PLAN, ROOT, editor, expect, modeButton, tabButton, test } from "./fixtures";

const LARGE = `${ROOT}/large.md`;
// 1 KiB under the limit for Edit, so the change from disk and the letters typed below keep it within Edit.
const TEXT = markdownDocument(256 * KIB - KIB);
// Paragraphs whose opening words have no inline marks, so the drawn text holds them as written.
const PLAIN = TEXT.split("\n\n").filter((block) => /^[A-Z][^*_[\]`]{40}/.test(block)).map((block) => block.slice(0, 40));
// The first such paragraph is on screen once the document is drawn.
const FIRST = PLAIN[0];
const WIDE = 5;

const median = (values: number[]) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];
const report = (measure: string, values: number[], budget: number) =>
  console.log(`| ${measure} | ${median(values).toFixed(0)} ms | ${Math.min(...values).toFixed(0)} ms | ${budget} ms | ${values.length} runs: ${values.map((v) => v.toFixed(0)).join(", ")} |`);

test.describe("opening", () => {
  test.use({ config: { ...BASE, files: { ...BASE.files, [LARGE]: TEXT }, open: [] } });

  test("a 256 KiB document, from a click in the tree to the first frame with its text in the rich editor", async ({ page }) => {
    test.slow();
    const times: number[] = [];
    for (let run = 0; run < 5; run++) {
      if (run) {
        await page.reload();
        await expect(page.locator(".app")).not.toHaveAttribute("inert", "");
      }
      const sidebar = page.getByRole("complementary", { name: "Document sidebar" });
      await expect(sidebar.getByRole("button", { name: "large.md" })).toBeVisible();
      // Each animation frame looks for the text, so the time is that of the first frame that draws it.
      await page.evaluate((first) => {
        const w = window as unknown as { __opened?: number; __clicked?: number };
        delete w.__opened;
        addEventListener("click", () => { w.__clicked = performance.now(); }, { capture: true, once: true });
        // The time now, not the frame's own timestamp, which is when the frame was due: before any long task that delayed it.
        const look = () => {
          if (document.querySelector(".rich-editor .ProseMirror")?.textContent?.includes(first)) w.__opened = performance.now() - w.__clicked!;
          else requestAnimationFrame(look);
        };
        requestAnimationFrame(look);
      }, FIRST);
      await sidebar.getByRole("button", { name: "large.md" }).click();
      const opened = await page.waitForFunction(() => (window as unknown as { __opened?: number }).__opened, undefined, { timeout: 120_000 });
      times.push((await opened.jsonValue()) as number);
      await expect(tabButton(page, "large.md")).toBeVisible();
      // It opened in the rich editor, not in Source.
      await expect(editor(page)).toContainText(FIRST);
    }
    report("Open 256 KiB in the rich editor, click to first frame with its text", times, 1000);
  });
});

// Records, for each key press, the time from the event to just after the next frame was drawn.
async function watchKeys(page: Page) {
  await page.evaluate(() => {
    const w = window as unknown as { __keys: number[]; __long: number[] };
    w.__keys = [];
    w.__long = [];
    addEventListener("keydown", (event) => {
      const start = event.timeStamp;
      requestAnimationFrame(() => {
        const after = new MessageChannel();
        after.port1.onmessage = () => w.__keys.push(performance.now() - start);
        after.port2.postMessage(0);
      });
    }, { capture: true });
    new PerformanceObserver((list) => { for (const entry of list.getEntries()) w.__long.push(entry.duration); }).observe({ type: "longtask" });
  });
}

type Watched = { __keys: number[]; __long: number[] };
const reset = (page: Page) => page.evaluate(() => { (window as unknown as Watched).__keys = []; (window as unknown as Watched).__long = []; });

// Types `count` letters, each once the last was drawn and 50 ms later: faster than the pause (SETTLE_MS) after
// which work on the whole document runs, so that work is not timed with a key.
async function typeLetters(page: Page, count: number) {
  await reset(page);
  for (let i = 0; i < count; i++) {
    await page.keyboard.press("x");
    await page.waitForFunction((n) => (window as unknown as Watched).__keys.length > n, i, { timeout: 60_000 });
    await page.waitForTimeout(50);
  }
  return page.evaluate(() => (window as unknown as Watched).__keys);
}

async function startTyping(page: Page, block: string) {
  await modeButton(page, "Edit").click();
  await expect(editor(page)).toHaveAttribute("contenteditable", "true");
  const paragraph = editor(page).locator("p", { hasText: block }).first();
  await paragraph.scrollIntoViewIfNeeded();
  await paragraph.click();
  await page.keyboard.press("End");
}

test.describe("typing in Edit mode", () => {
  test.use({ config: { ...BASE, files: { ...BASE.files, [LARGE]: TEXT }, open: [PLAN, LARGE] } });

  test("key press to the next drawn frame, in a small document and in a 256 KiB one with changes marked", async ({ page, mock }) => {
    test.slow();
    await tabButton(page, "plan.md").click();
    await expect(editor(page)).toContainText("The first paragraph");
    await watchKeys(page);
    await startTyping(page, "The second paragraph");
    const small = await typeLetters(page, 20);
    report("Key press to next frame, small document", small, 33);

    // Another program changes the large document, so its changes are marked while the person types.
    await tabButton(page, "large.md").click();
    await expect(editor(page)).toContainText(FIRST);
    const target = PLAIN[Math.floor(PLAIN.length / 2)], typed = PLAIN[Math.floor(PLAIN.length / 2) + 20];
    await mock.changeOnDisk(LARGE, TEXT.replace(target, "Changed by another program. " + target));
    await expect(page.getByRole("region", { name: "Changes bar" })).toBeVisible();
    await startTyping(page, typed);
    // The first key starts a second change. Once it is drawn, the only work left is the changes, after the pause.
    const status = page.getByRole("region", { name: "Changes bar" }).getByRole("status");
    const pauses: number[] = [];
    for (let run = 0; run < 3; run++) {
      await typeLetters(page, 1);
      await reset(page);
      await expect(status).toContainText("2 changes", { timeout: 60_000 });
      // The work has run; the observer reports its long task a little later. Work under 50 ms is not a long task and
      // is never reported, so after a short wait it counts as 0 ms, within the budget.
      await page.waitForFunction(() => (window as unknown as Watched).__long.length > 0, undefined, { timeout: 2_000 }).catch(() => undefined);
      pauses.push(await page.evaluate(() => Math.max(0, ...(window as unknown as Watched).__long)));
    }
    report("Changes worked out after typing pauses, 256 KiB (its long task)", pauses, 100);
    const large = await typeLetters(page, 20);
    report("Key press to next frame, 256 KiB with changes marked", large, 33);
    // Still editing: past the limit for Edit, keys would land in Read and time nothing.
    await expect(editor(page)).toHaveAttribute("contenteditable", "true");
    expect(median(small)).toBeLessThan(33 * WIDE);
  });
});

// Over the size limit for Edit (256 KiB) a document opens in Source, and marks its changes by lines.
for (const size of [1024, 8192]) {
  const path = `${ROOT}/source-${size}.md`, name = `source-${size}.md`, label = size >= 1024 ? `${size / 1024} MiB` : `${size} KiB`;
  const text = markdownDocument(size * KIB, size);
  const lines = text.split("\n");
  test.describe(`a ${label} document in Source`, () => {
    test.use({ config: { ...BASE, files: { ...BASE.files, [path]: text }, open: [] } });

    test(`opens, takes keys, and marks changes after a pause`, async ({ page, mock }) => {
      test.slow();
      const source = page.locator(".monaco-editor .view-lines");
      const opening: number[] = [];
      for (let run = 0; run < 5; run++) {
        if (run) {
          await page.reload();
          await expect(page.locator(".app")).not.toHaveAttribute("inert", "");
        }
        const sidebar = page.getByRole("complementary", { name: "Document sidebar" });
        await expect(sidebar.getByRole("button", { name })).toBeVisible();
        await page.evaluate((first) => {
          const w = window as unknown as { __opened?: number; __clicked?: number };
          delete w.__opened;
          addEventListener("click", () => { w.__clicked = performance.now(); }, { capture: true, once: true });
          const look = () => {
            if (document.querySelector(".monaco-editor .view-lines")?.textContent?.replaceAll("\u00a0", " ").includes(first)) w.__opened = performance.now() - w.__clicked!;
            else requestAnimationFrame(look);
          };
          requestAnimationFrame(look);
        }, lines[0].slice(3));
        await sidebar.getByRole("button", { name }).click();
        const opened = await page.waitForFunction(() => (window as unknown as { __opened?: number }).__opened, undefined, { timeout: 120_000 });
        opening.push((await opened.jsonValue()) as number);
      }
      await expect(modeButton(page, "Source")).toHaveAttribute("aria-pressed", "true");
      report(`Open ${label} in Source, click to first frame with its text`, opening, 1000);

      // Another program changes a paragraph near the top; the person types a few lines below it.
      const changed = lines.findIndex((line) => /^[A-Z]/.test(line));
      await mock.changeOnDisk(path, text.replace(lines[changed], "Changed by another program. " + lines[changed]));
      const status = page.getByRole("region", { name: "Changes bar" }).getByRole("status");
      await expect(status).toContainText("1 change");
      await watchKeys(page);
      await source.click();
      await page.keyboard.press("Control+Home");
      for (let i = 0; i < changed + 6; i++) await page.keyboard.press("ArrowDown");
      await page.keyboard.press("End");
      const pauses: number[] = [];
      for (let run = 0; run < 3; run++) {
        await typeLetters(page, 1);
        await reset(page);
        await expect(status).toContainText("2 changes", { timeout: 60_000 });
        await page.waitForFunction(() => (window as unknown as Watched).__long.length > 0, undefined, { timeout: 2_000 }).catch(() => undefined);
        pauses.push(await page.evaluate(() => Math.max(0, ...(window as unknown as Watched).__long)));
      }
      report(`Changes worked out after typing pauses, ${label} in Source (its long task)`, pauses, 100);
      const keys = await typeLetters(page, 20);
      report(`Key press to next frame, ${label} in Source with changes marked`, keys, 33);
      expect(await mock.documentWrites()).toEqual([]);
    });
  });
}

// Read draws a document too large to edit only when asked. How long that takes sets the limit for Read.
for (const size of [300, READ_LIMIT / KIB]) {
  const path = `${ROOT}/read-${size}.md`, name = `read-${size}.md`, label = size >= 1024 ? `${size / 1024} MiB` : `${size} KiB`;
  const text = markdownDocument(size * KIB, size);
  const first = text.split("\n\n").filter((block) => /^[A-Z][^*_[\]`]{40}/.test(block))[0].slice(0, 40);
  test.describe(`Read of a ${label} document`, () => {
    test.use({ config: { ...BASE, files: { ...BASE.files, [path]: text }, open: [] } });

    test(`from a click on Read to the first frame with its text`, async ({ page }) => {
      test.slow();
      const times: number[] = [];
      for (let run = 0; run < 3; run++) {
        if (run) {
          await page.reload();
          await expect(page.locator(".app")).not.toHaveAttribute("inert", "");
        }
        await page.getByRole("complementary", { name: "Document sidebar" }).getByRole("button", { name }).click();
        await expect(modeButton(page, "Source")).toHaveAttribute("aria-pressed", "true");
        await expect(page.locator(".monaco-editor .view-lines")).toBeVisible();
        await page.evaluate((first) => {
          const w = window as unknown as { __opened?: number; __clicked?: number };
          delete w.__opened;
          addEventListener("click", () => { w.__clicked = performance.now(); }, { capture: true, once: true });
          const look = () => {
            if (document.querySelector(".rich-editor .ProseMirror")?.textContent?.includes(first)) w.__opened = performance.now() - w.__clicked!;
            else requestAnimationFrame(look);
          };
          requestAnimationFrame(look);
        }, first);
        await modeButton(page, "Read").click();
        const opened = await page.waitForFunction(() => (window as unknown as { __opened?: number }).__opened, undefined, { timeout: 120_000 });
        times.push((await opened.jsonValue()) as number);
        await expect(editor(page)).toHaveAttribute("contenteditable", "false");
      }
      report(`Read ${label}, click to first frame with its text`, times, 5000);
    });
  });
}
