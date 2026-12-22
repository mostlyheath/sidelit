import { expect, test, type Page } from "@playwright/test";
import { LAST_REFERENCE, scorroReport } from "../bench/scorro-report";

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const scroll = (page: Page) => page.locator(".sc-scroll").evaluate(el => el.scrollTop);

async function choose(page: Page, text: string, name = "report.md") {
  await page.locator("input[type=file]").setInputFiles({ name, mimeType: "text/markdown", buffer: Buffer.from(text) });
  await expect(page.locator(".sc-title")).toHaveText(name);
}

test.beforeEach(async ({ page }) => {
  await page.goto("/playground/?sample=experts");
  await expect(page.locator(".scorro-reader")).toHaveAttribute("data-state", "ready");
});

test("the file chooser starts one parser and releases it after the selected file", async ({ page }) => {
  const workers: string[] = [];
  page.on("worker", worker => workers.push(worker.url()));
  const [chooser, worker] = await Promise.all([
    page.waitForEvent("filechooser"),
    page.waitForEvent("worker"),
    button(page, "Open local file").click(),
  ]);
  await chooser.setFiles({ name: "one.md", mimeType: "text/markdown", buffer: Buffer.from("# One document") });
  await expect(page.getByRole("heading", { name: "One document" })).toBeVisible();
  await expect.poll(() => page.workers().includes(worker)).toBe(false);
  expect(workers).toEqual([worker.url()]);
});

test("Contents is a sidebar, and typography changes preserve the reading place and article", async ({ page }) => {
  await choose(page, scorroReport(12));
  const article = page.locator("article");
  const section = article.getByRole("heading", { name: "Observation 6", exact: true });
  await expect(article).toHaveCSS("font-size", "20px");
  await expect(article).toHaveCSS("font-family", /IBM Plex Serif/);
  await button(page, "Contents").click();
  await button(page, "Observation 6").click();
  await expect(page.getByRole("navigation")).toBeVisible();
  await expect(button(page, "Observation 6")).toHaveAttribute("aria-current", "location");
  const original = await section.elementHandle();
  const top = (await section.boundingBox())!.y;
  await button(page, "Bookmark this passage").click();
  await button(page, "Reading settings").click();
  await button(page, "Deep").click();
  await button(page, "Plex Sans").click();
  await page.getByRole("slider", { name: "Text size" }).press("End");
  await expect(article).toHaveCSS("font-size", "32px");
  await expect(article).toHaveCSS("font-family", /IBM Plex Sans/);
  await expect(page.locator(".scorro-reader")).toHaveAttribute("data-paper", "deep");
  await button(page, "Close settings").click();
  await button(page, "Contents").click();
  expect(await original!.evaluate(el => el.isConnected)).toBe(true);
  expect(Math.abs((await section.boundingBox())!.y - top)).toBeLessThan(3);
  await button(page, "Back").click();
  await expect.poll(() => scroll(page)).toBe(0);
  await button(page, "Forward").click();
  await expect(section).toBeInViewport();
  await button(page, "Remove bookmark").click();
  await button(page, "Focus mode").click();
  await expect(page.locator(".sc-top")).toBeHidden();
  await page.keyboard.press("Escape");
  await expect(page.locator(".sc-top")).toBeVisible();
  await expect(section).toBeInViewport();
  await choose(page, "# Second", "second.md");
  await expect(article).toHaveCSS("font-size", "32px");
  await expect(button(page, "Back")).toHaveCount(0);
  await button(page, "Reading settings").click();
  await button(page, "Restore reading defaults").click();
  await expect(article).toHaveCSS("font-size", "20px");
});

for (const width of [320, 390]) {
  test("phone contents, citation preview and return at " + width, async ({ page }) => {
    await page.setViewportSize({ width, height: 740 });
    await expect(page.locator("article")).toHaveCSS("font-size", "18px");
    await expect(page.locator("svg.pele")).toBeVisible();
    await button(page, "Contents").click();
    await button(page, "Further reading").click();
    await expect(page.getByRole("navigation")).toBeHidden();
    const start = await scroll(page);
    await page.getByRole("link", { name: "the calculation" }).click();
    await expect(page.locator(".sc-cite")).toContainText("Counting the bytes");
    expect(await scroll(page)).toBe(start);
    await button(page, "Go to passage").click();
    await expect(page.getByRole("heading", { name: "Counting the bytes" })).toBeInViewport();
    await button(page, "Back").click();
    expect(Math.abs(await scroll(page) - start)).toBeLessThan(2);
    expect(await page.locator(".sc-top").evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    await page.keyboard.press("ControlOrMeta+f");
    const find = page.getByRole("textbox");
    await find.fill("hidden state");
    await find.press("Enter");
    await expect(page.getByRole("status")).toHaveText(/^2 \/ /);
    await find.press("Shift+Enter");
    await expect(page.getByRole("status")).toHaveText(/^1 \/ /);
    await page.keyboard.press("Escape");
    await expect(find).toHaveCount(0);
    await button(page, "Back").click();
    expect(Math.abs(await scroll(page) - start)).toBeLessThan(2);
  });
}

test("the full report is searchable through its last reference, with one trip back", async ({ page }) => {
  test.setTimeout(90_000);
  // Select in the same turn as the preview. The worker can finish between
  // Playwright resolving the heading and evaluating on a detached element.
  const preview = await page.evaluateHandle(() => {
    const observer = new MutationObserver(() => {
      const text = document.querySelector('.scorro-reader[data-state="preview"] article h1')?.firstChild;
      if (!text) return;
      observer.disconnect();
      getSelection()!.setBaseAndExtent(text, 8, text, 0);
      state.selected = getSelection()!.toString();
    });
    const state = { selected: "" };
    observer.observe(document.body, { subtree: true, attributes: true, attributeFilter: ["data-state"] });
    return state;
  });
  await choose(page, scorroReport());
  await expect(page.locator(".scorro-reader")).toHaveAttribute("data-state", "ready", { timeout: 60_000 });
  expect(await preview.evaluate(x => x.selected)).toBe("Meridian");
  expect(await page.evaluate(() => [getSelection()!.toString(), getSelection()!.anchorOffset])).toEqual(["Meridian", 8]);
  await page.evaluate(() => getSelection()!.removeAllRanges());
  await page.keyboard.press("ControlOrMeta+f");
  const input = page.getByRole("textbox");
  await input.fill("absolutely absent");
  await expect(page.getByRole("status")).toHaveText("No matches");
  await input.fill(LAST_REFERENCE);
  await expect(page.getByRole("status")).toHaveText("1 / 1");
  await expect(page.getByText(LAST_REFERENCE, { exact: true })).toBeInViewport();
  await page.keyboard.press("Escape");
  await button(page, "Back").click();
  await expect.poll(() => scroll(page)).toBe(0);
  await expect(page.getByRole("heading", { name: "Meridian observations" })).toBeInViewport();
});

test("idle layout is bounded, canceled on replacement and skipped on constrained screens", async ({ page }) => {
  const idle = await page.evaluateHandle(() => {
    const callbacks = new Map<number, IdleRequestCallback>();
    let id = 0;
    window.requestIdleCallback = fn => { callbacks.set(++id, fn); return id; };
    window.cancelIdleCallback = handle => { callbacks.delete(handle); };
    Object.defineProperty(navigator, "deviceMemory", { value: 8, configurable: true });
    return {
      pending: () => callbacks.size,
      run(ms: number, exhaustAfter = Infinity) {
        // Observe only geometry reads inside the idle task. A measurement
        // should never change the visibility or selection of the paragraph.
        const measured: string[] = [];
        const rect = Element.prototype.getBoundingClientRect;
        Element.prototype.getBoundingClientRect = function () {
          if (this.matches(".sc-batch > [data-block]")) measured.push(this.getAttribute("data-block")!);
          return rect.call(this);
        };
        try {
          for (const [key, callback] of [...callbacks]) {
            callbacks.delete(key);
            callback({ didTimeout: false, timeRemaining: () => measured.length >= exhaustAfter ? 0 : ms });
          }
        } finally {
          Element.prototype.getBoundingClientRect = rect;
        }
        return measured;
      },
    };
  });
  const ready = page.locator('.scorro-reader[data-state="ready"]');
  // A single oversized block keeps this report on the deferred path even
  // on desktop. Exercise both budget exhaustion and the device gates there.
  const report = scorroReport(98) + "\n" + "Long passage. ".repeat(700);
  await choose(page, report);
  await expect(ready).toBeAttached();
  expect(await idle.evaluate(x => x.pending())).toBe(1);
  expect(await idle.evaluate(x => x.run(1))).toEqual([]);
  const first = await idle.evaluate(x => x.run(50, 1));
  expect(first).toHaveLength(1);
  const next = await idle.evaluate(x => x.run(50));
  expect(next.length).toBeGreaterThan(0);
  expect(next.length).toBeLessThanOrEqual(6);
  expect(next).not.toContain(first[0]);
  await expect(page.locator(".sc-batch").first()).toHaveCSS("content-visibility", "auto");
  expect(await idle.evaluate(x => x.pending())).toBe(1);
  await choose(page, "# Another document", "short.md");
  await expect(ready).toBeAttached();
  expect(await idle.evaluate(x => x.pending())).toBe(0);

  await choose(page, report, "narrow-pane.md");
  await expect(ready).toBeAttached();
  await page.locator(".sc-scroll").evaluate(view => { view.style.maxWidth = "480px"; });
  expect(await idle.evaluate(x => x.run(50))).toEqual([]);
  expect(await idle.evaluate(x => x.pending())).toBe(0);
  await page.locator(".sc-scroll").evaluate(view => { view.style.removeProperty("max-width"); });

  await page.setViewportSize({ width: 390, height: 800 });
  await choose(page, scorroReport(98), "phone.md");
  await expect(ready).toBeAttached();
  await expect(page.locator(".sc-batch").first()).toHaveCSS("content-visibility", "auto");
  expect(await idle.evaluate(x => x.pending())).toBe(0);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.evaluate(() => { Object.defineProperty(navigator, "deviceMemory", { value: 4 }); });
  await choose(page, scorroReport(98), "low-memory.md");
  await expect(ready).toBeAttached();
  await expect(page.locator(".sc-batch").first()).toHaveCSS("content-visibility", "auto");
  expect(await idle.evaluate(x => x.pending())).toBe(0);
  await idle.dispose();
});

test("quick replacements defer the next report until the reader resumes continuous scrolling", async ({ page }) => {
  await page.evaluate(() => Object.defineProperty(navigator, "deviceMemory", { value: 8 }));
  const text = scorroReport(260);
  const ready = page.locator('.scorro-reader[data-state="ready"]');
  const group = page.locator(".sc-batch").first();
  await choose(page, text, "first.md");
  await expect(ready).toBeAttached();
  await expect(group).toHaveCSS("content-visibility", "visible");
  // The React session replaces its entire scroll pane for each file.
  await choose(page, text, "second.md");
  await expect(ready).toBeAttached();
  await expect(group).toHaveCSS("content-visibility", "auto");
  await page.locator(".sc-scroll").evaluate(view => {
    view.scrollTop = 100;
    view.dispatchEvent(new Event("scroll"));
  });
  await choose(page, text, "third.md");
  await expect(ready).toBeAttached();
  await expect(group).toHaveCSS("content-visibility", "visible");
});

test("browser search can land on the final reference before the first reader jump", async ({ page }) => {
  await page.evaluate(() => Object.defineProperty(navigator, "deviceMemory", { value: 4 }));
  await choose(page, scorroReport());
  await expect(page.locator(".scorro-reader")).toHaveAttribute("data-state", "ready", { timeout: 20_000 });
  const visible = await page.locator(".sc-scroll").evaluate(async (view, reference) => {
    if (!window.find(reference)) return false;
    const range = getSelection()!.getRangeAt(0);
    range.startContainer.parentElement!.scrollIntoView({ block: "center" });
    const viewport = view.getBoundingClientRect();
    for (let i = 0; i < 6; i++) {
      await new Promise(requestAnimationFrame);
      const r = range.getBoundingClientRect();
      if (!r.height || r.bottom <= viewport.top || r.top >= viewport.bottom) return false;
    }
    return range.toString() === reference;
  }, LAST_REFERENCE);
  expect(visible).toBe(true);
});

for (const width of [390, 1280]) {
  test("long reports keep distant jumps and native selection stable at " + width, async ({ page }) => {
    await page.evaluate(() => Object.defineProperty(navigator, "deviceMemory", { value: 8 }));
    await page.setViewportSize({ width, height: 800 });
    await choose(page, scorroReport(98));
    await expect(page.locator(".scorro-reader")).toHaveAttribute("data-state", "ready");
    const article = page.locator("article");
    const early = article.locator("p").first();
    await expect(early).toHaveCSS("content-visibility", width === 390 ? "auto" : "visible");
    const section = article.locator('[data-anchor="observation-74"]');
    const result = article.locator("p[data-block]").filter({ hasText: /^Exposure 87\.3\./ });
    await expect(result.locator("..")).toHaveClass(/sc-batch/);
    await expect(article.getByRole("heading", { name: "Observation 74", exact: true, level: 2 })).toHaveCount(1);
    await expect(result.getByRole("link", { name: "the catalogue" })).toHaveCount(1);
    const toolbar = page.locator(".sc-top");
    await toolbar.getByLabel("Contents").click();
    await page.locator("nav").getByRole("button", { name: "Observation 74", exact: true }).click();

    // Check the actual position, since a result can shift several lines while
    // still passing a visibility assertion when nearby paragraphs materialize.
    const settledTop = (target: typeof section) => target.evaluate(async node => {
      for (let i = 0; i < 6; i++) await new Promise(requestAnimationFrame);
      return node.getBoundingClientRect().top - node.closest(".sc-scroll")!.getBoundingClientRect().top;
    });
    expect(Math.abs(await settledTop(section) - 24)).toBeLessThan(2);
    await toolbar.getByLabel("Find in document").click();
    const field = page.locator(".sc-find input");
    await field.fill("Exposure 87.3.");
    await expect(page.locator(".sc-find [role=status]")).toHaveText("1 / 1");
    expect(Math.abs(await settledTop(result) - 140)).toBeLessThan(6);
    await toolbar.getByLabel("Back").click();
    expect(Math.abs(await settledTop(section) - 24)).toBeLessThan(2);
    const selection = await section.evaluate(node => {
      const paragraph = node.closest("article")!.querySelector(`[data-block="${Number(node.getAttribute("data-block")) + 1}"]`)!;
      getSelection()!.setBaseAndExtent(node.firstChild!, 0, paragraph.firstChild!, 13);
      return getSelection()!.toString().replace(/\s+/g, " ");
    });
    expect(selection).toBe("Observation 74 Exposure 74.1");
    // Moving up through unread paragraphs replaces estimated heights above
    // the viewport. A visible line must move only by the requested distance.
    const drift = await article.evaluate(async page => {
      getSelection()!.removeAllRanges();
      const pane = page.parentElement!;
      pane.scrollTop = pane.scrollHeight * .45;
      for (let i = 0; i < 6; i++) await new Promise(requestAnimationFrame);
      const rect = pane.getBoundingClientRect();
      const distances: number[] = [];
      for (let i = 0; i < 32; i++) {
        const target = document.elementFromPoint(rect.left + rect.width / 2, rect.top + 300)?.closest("[data-block]");
        const y = target?.getBoundingClientRect().top;
        pane.scrollBy(0, -100);
        await new Promise(requestAnimationFrame);
        if (target && y !== undefined) distances.push(Math.abs(target.getBoundingClientRect().top - y - 100));
      }
      return distances;
    });
    expect(drift.length).toBeGreaterThan(8);
    expect(Math.max(...drift)).toBeLessThan(3);
    await choose(page, "# Brief\n\nOne paragraph.", "brief.md");
    await expect(early).toHaveText("One paragraph.");
    await expect(early).toHaveCSS("content-visibility", "visible");
  });
}

test("replacing a preview cancels pending work, and a failed read leaves a usable file picker", async ({ page }) => {
  // Hold one real worker at its first backpressure pause. On fast machines
  // the full parse can otherwise finish between two Playwright polls.
  await page.evaluate(() => {
    const send = Worker.prototype.postMessage;
    Worker.prototype.postMessage = new Proxy(send, {
      apply(target, worker, args) {
        if (args[0]?.type !== "resume") return Reflect.apply(target, worker, args);
        Worker.prototype.postMessage = send;
      },
    });
  });
  await choose(page, scorroReport());
  await expect(page.locator(".scorro-reader")).toHaveAttribute("data-state", "preview");
  const [pending] = page.workers();
  expect(pending).toBeDefined();
  // The preview is provisional. Let the reader type without returning
  // matches or creating a history entry for a different revision.
  await button(page, "Find in document").click();
  await page.locator(".sc-find input").fill("Meridian");
  await expect(page.locator(".sc-find [role=status]")).toHaveText("Indexing…");
  await expect(button(page, "Back")).toHaveCount(0);
  await choose(page, "# Next file", "next.md");
  await expect(page.getByRole("heading", { name: "Next file" })).toBeVisible();
  await expect(page.locator(".sc-find")).toHaveCount(0);
  await expect(button(page, "Back")).toHaveCount(0);
  await expect.poll(() => page.workers().includes(pending)).toBe(false);
  await choose(page, "---\ntitle: incomplete\n", "bad.md");
  await expect(page.getByRole("alert")).toContainText("source is unchanged");
  await choose(page, "", "empty.md");
  await expect(page.getByText("This document is empty.")).toBeVisible();
  await expect(page.locator("article")).toBeEmpty();
});

test("resizing from laptop to phone retains the section and Escape unwinds Find inside Focus", async ({ page }) => {
  await choose(page, scorroReport(15));
  await button(page, "Contents").click();
  await button(page, "Observation 10").click();
  const section = page.getByRole("heading", { name: "Observation 10" });
  await expect(section).toBeInViewport();
  await page.setViewportSize({ width: 720, height: 480 });
  await button(page, "Reading settings").click();
  await expect(button(page, "Close settings")).toBeFocused();
  await expect(page.getByRole("slider", { name: "Text size" })).toHaveValue("18");
  await page.keyboard.press("Escape");
  await expect(section).toBeInViewport();
  await button(page, "Contents").click();
  await expect(section).toBeInViewport();
  await page.setViewportSize({ width: 390, height: 730 });
  await expect(section).toBeInViewport();
  await button(page, "Focus mode").click();
  await page.keyboard.press("ControlOrMeta+f");
  await expect(page.getByRole("textbox")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page.locator(".sc-scroll")).toBeFocused();
  await expect(page.locator(".sc-top")).toBeHidden();
  await page.keyboard.press("Escape");
  await expect(page.locator(".sc-top")).toBeVisible();
  await expect(section).toBeInViewport();
});

test("paper and progress survive a reload and can return to reading defaults", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 804 });
  const progress = page.getByRole("switch", { name: "Reading progress" });
  await button(page, "Reading settings").click();
  await button(page, "Dusk").click();
  await progress.click();
  await page.reload();
  await expect(page.locator(".scorro-reader")).toHaveAttribute("data-paper", "dusk");
  await expect(page.locator(".scorro-reader")).toHaveAttribute("data-state", "ready");
  // At the top a visible bar also has zero width.
  await page.locator(".sc-scroll").evaluate(el => { el.scrollTop = 500; });
  await expect.poll(() => scroll(page)).toBeGreaterThan(0);
  await expect(page.locator(".sc-progress")).toBeHidden();
  await button(page, "Reading settings").click();
  await expect(progress).toHaveAttribute("aria-checked", "false");
  await button(page, "Restore reading defaults").click();
  await expect(page.locator(".sc-progress")).toBeVisible();
  await expect(page.locator(".scorro-reader")).toHaveAttribute("data-paper", "paper");
});

test("a display equation gets a single highlight and Contents returns to it on a phone", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 804 });
  const formula = page.locator("article .scorro-display").first();
  await formula.scrollIntoViewIfNeeded();
  await formula.evaluate(el => document.getSelection()!.selectAllChildren(el.querySelector(".katex")!));
  await button(page, "Highlight").click();
  await expect(formula).toHaveClass(/sc-marked-formula/);
  await expect(formula.locator(".sc-marked-formula")).toHaveCount(0);
  await expect(formula).toHaveCSS("background-color", "rgb(246, 228, 174)");
  await page.locator(".sc-scroll").evaluate(el => { el.scrollTop = 0; });
  await button(page, "Contents").click();
  const saved = page.locator(".sc-excerpt button").first();
  await expect(saved.locator(".katex")).toHaveCount(1);
  await expect(saved.locator("[data-block]")).toHaveCount(0);
  await saved.click();
  await expect(page.getByRole("navigation")).toBeHidden();
  await expect(formula).toBeInViewport();
  await button(page, "Back").click();
  await expect.poll(() => scroll(page)).toBe(0);
  await button(page, "Contents").click();
  await button(page, "Remove highlight").click();
  await expect(formula).not.toHaveClass(/sc-marked-formula/);
});

test("a query typed during indexing reveals the final match before drawing finishes and Back returns once", async ({ page }) => {
  const early = await page.evaluateHandle(() => {
    Object.defineProperty(navigator, "deviceMemory", { value: 8 });
    const send = Worker.prototype.postMessage;
    let resume: () => void;
    Worker.prototype.postMessage = new Proxy(send, {
      apply(target, worker, args) {
        if (args[0]?.type !== "resume") return Reflect.apply(target, worker, args);
        Worker.prototype.postMessage = send;
        resume = () => Reflect.apply(target, worker, args);
      },
    });
    const state = { resume: () => resume(), visible: false, blocked: () => !!resume };
    const observer = new MutationObserver(() => {
      const root = document.querySelector('.scorro-reader[data-state="drawing"]');
      if (!root || !root.querySelector("[data-pending]") || root.querySelector(".sc-find [role=status]")?.textContent !== "1 / 1") return;
      const hit = [...root.querySelectorAll("article p[data-block]")].at(-1)!;
      const pane = root.querySelector(".sc-scroll")!.getBoundingClientRect();
      const box = hit.getBoundingClientRect();
      state.visible = box.bottom > pane.top && box.top < pane.bottom;
      observer.disconnect();
    });
    observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["data-state"] });
    return state;
  });
  await choose(page, scorroReport(500));
  await expect.poll(() => early.evaluate(s => s.blocked())).toBe(true);
  await page.keyboard.press("ControlOrMeta+f");
  await page.locator(".sc-find input").fill(LAST_REFERENCE);
  await expect(page.locator(".sc-find [role=status]")).toHaveText("Indexing…");
  await early.evaluate(s => s.resume());
  await expect(page.locator(".scorro-reader")).toHaveAttribute("data-state", "ready");
  expect(await early.evaluate(s => s.visible)).toBe(true);
  await expect(page.getByText(LAST_REFERENCE, { exact: true })).toBeInViewport();
  await button(page, "Back").click();
  await expect.poll(() => scroll(page)).toBe(0);
  await expect(button(page, "Back")).toHaveCount(0);
});
