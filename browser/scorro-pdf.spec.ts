import { paper, pdfFile } from "./pdf-fixture";
import type { Locator, Page } from "@playwright/test";
import { BASE, ROOT, test, expect, editor, tabButton, modeButton, typeAtEnd } from "./fixtures";

// An original short PDF. Distinct colors catch stale pixels even when
// the text and the page number have already advanced.
// Keep real research documents out of the fixture and the public build.
function example(first = "Introduction", color = "0 0 0.8", third = false, padding = 0) {
  const stream = (text: string, rgb: string) => {
    const draw = rgb + " rg 50 500 90 40 re f BT /F1 14 Tf 50 470 Td (" + text + ") Tj ET";
    return "<< /Length " + draw.length + " >>\nstream\n" + draw + "\nendstream";
  };
  const page = (content: number) => "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 480 600] /Resources << /Font << /F1 5 0 R >> >> /Contents " + content + " 0 R >>";
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    third ? "<< /Type /Pages /Kids [3 0 R 4 0 R 8 0 R] /Count 3 >>" : "<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>",
    page(6), page(7), "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>", stream(first, color), stream("Second timeline", "0 0.55 0.1"),
  ];
  if (third) objects.push(page(9), stream("Third timeline", "0.8 0 0"));
  if (padding) objects.push("<< /Length " + padding + " >>\nstream\n" + "x".repeat(padding) + "\nendstream");
  return pdfFile(objects);
}

async function expectPage(dialog: Locator, text: string, color: "red" | "green" | "blue") {
  const current = dialog.locator('.pdf-scroll:not(.pdf-continuous), .pdf-continuous [aria-current="page"]');
  const canvas = current.locator(".pdf-page canvas:visible");
  await expect(current.locator(".pdf-text:visible")).toHaveText([text]);
  await expect(canvas).toBeInViewport();
  await expect(canvas).toHaveCount(1);
  await expect.poll(() => canvas.evaluate((el: HTMLCanvasElement) => {
    const sample = document.createElement("canvas").getContext("2d")!;
    sample.drawImage(el, Math.floor(el.width / 6), Math.floor(el.height * 80 / 600), 1, 1, 0, 0, 1, 1);
    const [r, g, b] = sample.getImageData(0, 0, 1, 1).data;
    if (r > g && r > b) return "red";
    if (g > r && g > b) return "green";
    if (b > r && b > g) return "blue";
    return "blank";
  })).toBe(color);
}

async function selectPdfText(page: Page) {
  const line = page.locator(".pdf-text span").first();
  await expect(line).toHaveText("Introduction");
  await line.evaluate(el => document.getSelection()!.selectAllChildren(el));
}

test.describe("native PDF opens", () => {
  const path = ROOT + "/figure.PDF";
  const second = ROOT + "/second.pdf";
  test.use({ config: { ...BASE, files: {
    ...BASE.files, [path]: example().buffer.toString("latin1"),
    [second]: example("Replacement", "0.8 0 0").buffer.toString("latin1"),
  } } });

  test.describe("a fresh window", () => {
    test.use({ editorFirst: false });
    test("PDF notes, highlights and bookmarks survive zoom, tab switches and reopen without touching the paper", async ({ page, mock }) => {
      const open = () => mock.queue([{ path, directory: false, source: false, chosen: true, stops: [], append: false }]);
      const button = (name: string) => page.getByRole("button", { name, exact: true });
      await open();
      await selectPdfText(page);
      await button("Highlight").click();
      const mark = page.locator(".pdf-mark").first();
      await expect(mark).toBeVisible();
      await button("Zoom in").click();
      await expect(mark).toBeVisible();
      await selectPdfText(page);
      await button("Add note").click();
      const field = page.getByRole("textbox", { name: "Private note" });
      await field.fill("Compare observations");
      await field.press("End");
      await expect(page.getByLabel("Page number")).toHaveValue("1");
      await tabButton(page, "plan.md").click();
      await tabButton(page, "figure.PDF").click();
      await button("Highlights and notes").click();
      await expect(field).toHaveValue("Compare observations");
      await button("Save note").click();
      await button("Bookmark page 1").click();
      await button("Close figure.PDF").click();
      await expect(page.locator(".pdf-reader")).toHaveCount(0);
      await open();
      await expect(mark).toBeVisible();
      await button("Next page").click();
      await expect(mark).not.toBeInViewport();
      await button("Highlights and notes").click();
      await expect(page.locator(".pdf-notes")).toContainText("Bookmark · Page 1");
      await page.getByRole("button", { name: /Compare observations/ }).click();
      await expect(mark).toBeInViewport();
      await button("Close figure.PDF").click();
      await expect(page.locator(".pdf-reader")).toHaveCount(0);
      await mock.changeOnDisk(path, example("Introduction", "1 0 0").buffer.toString("latin1"));
      await open();
      await expectPage(page.locator(".pdf-reader"), "Introduction", "red");
      await button("Highlights and notes").click();
      await expect(page.getByRole("button", { name: /Compare observations/ })).toBeDisabled();
      await expect(mark).toHaveCount(0);
      expect(await mock.documentWrites()).toEqual([]);
    });

    test("PDF annotation failures block tab close and Quit until retry", async ({ page, mock }) => {
      await page.evaluate(() => { window.__mock.annotationWriteError = "private failure"; });
      await mock.queue([{ path, directory: false, source: false, chosen: true, stops: [], append: false }]);
      await selectPdfText(page);
      await page.getByRole("button", { name: "Highlight", exact: true }).click();
      const warning = page.getByRole("button", { name: /Notes unsaved/ });
      await expect(warning).toBeVisible();
      const close = page.getByRole("button", { name: "Close figure.PDF" });
      await close.click();
      await expect(page.locator(".messages-anchor")).toContainText(/annotation/i);
      await mock.emit("request-quit");
      await expect(warning).toBeVisible();
      expect(await mock.calls("quit")).toEqual([]);
      await page.evaluate(() => { window.__mock.annotationWriteError = null; });
      await warning.click();
      await page.locator(".pdf-notes").getByRole("button", { name: "Retry" }).click();
      await close.click();
      await expect(page.locator(".pdf-reader")).toHaveCount(0);
      expect(await page.evaluate(path => window.__mock.annotations[path], path)).toMatchObject({
        highlights: [{ quote: "Introduction" }],
      });
    });

    test("one strip and one actions menu follow the active document across modes", async ({ page, mock }) => {
      await mock.queue([{ path, directory: false, source: false, chosen: true, stops: [], append: false }]);
      const strip = page.locator(".app > .tabs");
      await expect(strip.locator(".tab")).toHaveCount(2);
      const original = await strip.elementHandle();
      const menu = page.getByRole("button", { name: "Document actions" });
      await menu.click();
      await expect(page.locator(".reading-actions")).toContainText("Open document");
      await expect(page.locator(".reading-actions")).not.toContainText("Edit");
      await page.keyboard.press("Escape");
      await tabButton(page, "plan.md").click();
      for (const name of ["Edit", "Source", "Read"]) {
        await menu.click();
        await page.locator(".reading-actions").getByRole("button", { name, exact: true }).click();
        await expect(strip.locator(".tab.active")).toContainText("plan.md");
        expect(await original!.evaluate(node => node.isConnected)).toBe(true);
      }
      await expect(page.locator(".sc-title")).not.toContainText("plan.md");
      await page.setViewportSize({ width: 390, height: 844 });
      await tabButton(page, "figure.PDF").click();
      const header = page.locator(".pdf-reader header");
      await expect(header.getByRole("button", { name: "Zoom in" })).toBeVisible();
      expect(await header.evaluate(el => el.clientHeight)).toBeLessThan(65);
      expect(await header.evaluate(el => el.scrollWidth - el.clientWidth)).toBe(0);
      await expect(page.getByRole("button", { name: "Close document" })).toHaveCount(0);
      expect(await mock.documentWrites()).toEqual([]);
    });

    test("Find follows text across PDF pages, zoom and cached returns, with no document writes", async ({ page, mock }) => {
      await mock.queue([{ path, directory: false, source: false, chosen: true, stops: [], append: false }]);
      const pdf = page.locator(".pdf-reader");
      await expectPage(pdf, "Introduction", "blue");
      await mock.emit("menu-action", "find");
      const input = pdf.getByRole("textbox", { name: "Find in PDF" });
      await expect(input).toBeFocused();
      await input.fill("Timeline");
      await input.fill("N");
      const counter = pdf.getByRole("search").getByRole("status");
      await expect(counter).toHaveText("1 of 4");
      await expect(pdf.locator(".pdf-hit").first()).toBeVisible();
      await input.press("Shift+Enter");
      await expect(counter).toHaveText("4 of 4");
      await expectPage(pdf, "Second timeline", "green");
      await pdf.getByRole("button", { name: "Zoom in" }).click();
      await expect(pdf.locator(".pdf-hit").first()).toBeVisible();
      await mock.emit("menu-action", "find-next");
      await expect(counter).toHaveText("1 of 4");
      await expectPage(pdf, "Introduction", "blue");
      await input.fill("missing");
      await expect(counter).toHaveText("No matches");
      await expect(pdf.locator(".pdf-hit")).toHaveCount(0);
      await input.press("Escape");
      await expect(pdf).toBeFocused();
      await page.keyboard.press("End");
      await expectPage(pdf, "Second timeline", "green");
      await page.keyboard.press("PageUp");
      await expectPage(pdf, "Introduction", "blue");
      await pdf.getByRole("button", { name: "PDF contents" }).click();
      await expect(pdf.getByRole("navigation")).toContainText("This PDF has no outline.");
      await page.keyboard.press("Escape");
      await expect(pdf.getByRole("navigation")).toHaveCount(0);
      expect(await mock.documentWrites()).toEqual([]);
    });

    test("choosing Continuous scrolling always lets the wheel cross page edges", async ({ page, mock }) => {
      await mock.queue([{ path, directory: false, source: false, chosen: true, stops: [], append: false }]);
      const pdf = page.getByRole("region", { name: "PDF reader" });
      const button = (name: string) => pdf.getByRole("button", { name, exact: true });
      const menu = button("Document actions");
      const scroll = pdf.locator(".pdf-scroll");
      await expectPage(pdf, "Introduction", "blue");
      await menu.click();
      await expect(button("Continuous scrolling")).toHaveAttribute("aria-pressed", "true");
      await button("Continuous scrolling").click();
      const height = await pdf.locator('[data-page="1"]').evaluate(el => Math.ceil(el.getBoundingClientRect().height));
      // A scrollTop write when the page number changes cuts a smooth scroll short.
      await scroll.evaluate((el, top) => el.scrollTo({ top, behavior: "smooth" }), height + 320);
      await expect.poll(() => scroll.evaluate(el => el.scrollTop)).toBeCloseTo(height + 320, -1);
      await expectPage(pdf, "Second timeline", "green");

      await menu.click();
      await button("Single page").click();
      await expect(pdf.locator(".pdf-page")).toHaveCount(1);
      await expectPage(pdf, "Second timeline", "green");
      await menu.click();
      await expect(button("Single page")).toHaveAttribute("aria-pressed", "true");
      await button("Continuous scrolling").click();
      await expectPage(pdf, "Second timeline", "green");
      await scroll.hover();
      await page.mouse.wheel(0, -height);
      await expectPage(pdf, "Introduction", "blue");
      await page.mouse.wheel(0, height + 100);
      await expectPage(pdf, "Second timeline", "green");
      expect(await mock.documentWrites()).toEqual([]);
    });

    test("phone PDF actions keep Find and continuous scrolling available across tab switches", async ({ page, mock }) => {
      await page.setViewportSize({ width: 390, height: 844 });
      await mock.queue([{ path, directory: false, source: false, chosen: true, stops: [], append: false }]);
      const pdf = page.locator(".pdf-reader");
      await expectPage(pdf, "Introduction", "blue");
      const menu = pdf.getByRole("button", { name: "Document actions" });
      const scroll = pdf.getByRole("button", { name: "Continuous scrolling", exact: true });
      await expect(pdf.locator(".pdf-page canvas")).toHaveCount(2);
      await menu.click();
      await expect(scroll).toHaveAttribute("aria-pressed", "true");
      await pdf.getByRole("button", { name: "Find in PDF" }).click();
      await pdf.getByRole("textbox", { name: "Find in PDF" }).fill("Second timeline");
      await expect(pdf.locator(".pdf-hit").first()).toBeInViewport();
      const number = pdf.getByRole("textbox", { name: "Page number" });
      await expect(number).toHaveValue("2");
      await page.keyboard.press("Escape");
      await tabButton(page, "plan.md").click();
      await tabButton(page, "figure.PDF").click();
      await expect(pdf.locator(".pdf-page canvas")).toHaveCount(2);
      await expect(number).toHaveValue("2");
      await pdf.locator(".pdf-scroll").evaluate(el => el.scrollTop = 0);
      await expect(number).toHaveValue("1");
      await menu.click();
      await expect(scroll).toHaveAttribute("aria-pressed", "true");
      await pdf.getByRole("button", { name: "Single page", exact: true }).click();
      await expect(pdf.locator(".pdf-continuous")).toHaveCount(0);
      await expectPage(pdf, "Introduction", "blue");
      await mock.queue([{ path: second, directory: false, source: false, chosen: true, stops: [], append: false }]);
      await expectPage(pdf, "Replacement", "red");
      await expect(pdf.locator(".pdf-continuous")).toHaveCount(0);
      await menu.click();
      await scroll.click();
      await expect(pdf.locator(".pdf-continuous")).toBeVisible();
      await tabButton(page, "figure.PDF").click();
      await expectPage(pdf, "Introduction", "blue");
      await expect(pdf.locator(".pdf-continuous")).toHaveCount(0);
      expect(await mock.documentWrites()).toEqual([]);
    });


    test("changing paper from Settings keeps the PDF on the same page", async ({ page, mock }) => {
      await mock.queue([{ path, directory: false, source: false, chosen: true, stops: [], append: false }]);
      const pdf = page.getByRole("region", { name: "PDF reader" });
      await pdf.getByRole("button", { name: "Next page" }).click();
      await expectPage(pdf, "Second timeline", "green");
      await mock.emit("menu-action", "settings");
      const dialog = page.getByRole("dialog", { name: "Settings" });
      await dialog.getByRole("tab", { name: "Appearance" }).click();
      await dialog.getByRole("button", { name: "Deep", exact: true }).click();
      await expect(dialog).toHaveCSS("color-scheme", "dark");
      await page.keyboard.press("Escape");
      await expect(pdf).toHaveCSS("color-scheme", "dark");
      await expectPage(pdf, "Second timeline", "green");
      expect(await mock.documentWrites()).toEqual([]);
    });

    test("a PDF tab between Read and Edit keeps the unsaved draft and its Undo history", async ({ page, mock }) => {
      const reader = page.locator(".reading-document .scorro-reader");
      const edit = async () => {
        await reader.getByRole("button", { name: "Document actions" }).click();
        await reader.getByRole("button", { name: "Edit", exact: true }).click();
      };
      await edit();
      await typeAtEnd(page, editor(page).getByText("The first paragraph"), " Still here.");
      await modeButton(page, "Read").click();
      await expect(reader).toContainText("Still here.");
      await mock.queue([{ path, directory: false, source: false, chosen: true, stops: [], append: false }]);
      const pdf = page.getByRole("region", { name: "PDF reader" });
      await expectPage(pdf, "Introduction", "blue");
      await page.getByRole("button", { name: "Close figure.PDF", exact: true }).click();
      await expect(reader).toContainText("Still here.");
      await edit();
      await expect(editor(page)).toContainText("Still here.");
      await editor(page).focus();
      await page.keyboard.press("Control+z");
      await expect(editor(page)).not.toContainText("Still here.");
      expect(await mock.documentWrites()).toEqual([]);
    });

    test("PDF and Markdown tabs switch without an editor, preserve page and zoom and close independently", async ({ page, mock }) => {
      const reader = page.locator(".reading-document .scorro-reader");
      await expect(reader).toHaveAttribute("data-state", "ready");
      const request = { path, directory: false, source: false, chosen: true, stops: [], append: false };
      await mock.queue([request]);
      const pdf = page.getByRole("region", { name: "PDF reader" });
      await expectPage(pdf, "Introduction", "blue");
      await pdf.getByRole("button", { name: "Next page" }).click();
      await expectPage(pdf, "Second timeline", "green");
      await pdf.getByRole("button", { name: "Zoom in" }).click();
      const zoom = pdf.getByRole("button", { name: "Fit to width" });
      await expect(zoom).not.toHaveText("Fit width");
      const level = await zoom.innerText();
      await page.keyboard.press("Escape");
      await expect(pdf).toBeVisible();
      await tabButton(page, "plan.md").click();
      await expect(reader).toHaveAttribute("data-state", "ready");
      await expect(pdf).toHaveCount(0);
      await tabButton(page, "figure.PDF").click();
      await expectPage(pdf, "Second timeline", "green");
      await expect(zoom).toHaveText(level);
      await mock.queue([{ ...request, path: second }]);
      await expectPage(pdf, "Replacement", "red");
      await mock.emit("menu-action", "close");
      await expectPage(pdf, "Second timeline", "green");
      await page.getByRole("button", { name: "Close figure.PDF", exact: true }).click();
      await expect(reader).toHaveAttribute("data-state", "ready");
      await expect(page.locator(".tabs, .rich-editor, .monaco-editor")).toHaveCount(0);
      expect(await mock.documentWrites()).toEqual([]);
    });
  });

  test.describe("reading position disabled", () => {
    test.use({ editorFirst: false, config: { ...BASE, open: [], storage: {
      scorroAppearance: JSON.stringify({ v: 1, resume: false }),
    }, files: { ...BASE.files, [path]: example().buffer.toString("latin1") } } });
    test("recent papers reopen without remembering page or zoom", async ({ page, mock }) => {
      await mock.queue([{ path, directory: false, source: false, chosen: true, stops: [], append: false }]);
      const pdf = page.getByRole("region", { name: "PDF reader" });
      await pdf.getByRole("button", { name: "Next page" }).click();
      await expectPage(pdf, "Second timeline", "green");
      await pdf.getByRole("button", { name: "Zoom in" }).click();
      await pdf.getByRole("button", { name: "Close PDF" }).click();
      const recent = page.locator(".recent-pages").getByRole("button", { name: /figure.PDF/ });
      await expect(recent).not.toContainText("Page");
      const stored = await mock.waitForCall("store_reading");
      expect(stored.at(-1)?.args.entries).toEqual([{ path, updated: expect.any(Number) }]);
      await recent.click();
      await expectPage(pdf, "Introduction", "blue");
      await expect(pdf.getByRole("button", { name: "Fit to width" })).toHaveText("Fit width");
    });
  });

  for (const approved of [false, true]) test.describe("saved PDF approval " + approved, () => {
    test.use({ editorFirst: false, config: { ...BASE, open: [], approveReading: approved,
      files: { ...BASE.files, [path]: example().buffer.toString("latin1") },
      reading: [{ path, updated: 1000, pdf: { page: 2, total: 2, level: 3 } }] } });
    test("Home reopens through the listed slot and respects the native decision", async ({ page, mock }) => {
      const recent = page.locator(".reading-home").getByRole("button", { name: /figure.PDF.*Page 2 of 2/ });
      await recent.click();
      await expect.poll(async () => (await mock.calls("open_reading_pdf")).length).toBe(1);
      if (approved) {
        const pdf = page.getByRole("region", { name: "PDF reader" });
        await expectPage(pdf, "Second timeline", "green");
        await pdf.getByRole("button", { name: "Previous page" }).click();
        await expectPage(pdf, "Introduction", "blue");
        await pdf.getByRole("button", { name: "Close PDF" }).click();
        await expect(page.locator(".continue-reading")).toContainText("Page 1 of 2");
        await page.getByRole("button", { name: "Library", exact: true }).click();
        await page.getByRole("button", { name: "Reading", exact: true }).click();
        await expect(page.locator(".reading-list")).toContainText("Page 1 of 2");
        await page.getByRole("button", { name: "Forget figure.PDF" }).click();
        await expect(page.locator(".reading-home")).not.toContainText("figure.PDF");
      } else {
        await expect(recent).toBeVisible();
        await expect(page.locator(".pdf-reader")).toHaveCount(0);
      }
      expect(await mock.calls("open_document")).toEqual([]);
      expect(await mock.documentWrites()).toEqual([]);
    });
  });

  test("Open uses the PDF reader without registering an editor or replacing the current draft", async ({ page, mock }) => {
    const original = await editor(page).elementHandle();
    const request = { path, directory: false, source: false, chosen: true, stops: [], append: false };
    await mock.queue([request]);
    const dialog = page.getByRole("dialog", { name: "PDF reader" });
    await expectPage(dialog, "Introduction", "blue");
    await mock.queue([{ ...request, path: second }]);
    await expectPage(dialog, "Replacement", "red");
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    expect(await original!.evaluate(node => node.isConnected)).toBe(true);
    expect((await mock.calls("open_pdf")).map(call => call.args)).toEqual([{ path }, { path: second }]);
    expect(await mock.calls("open_document")).toHaveLength(1);
    expect(await mock.documentWrites()).toEqual([]);
  });
});

test("read a PDF locally, zoom a vector figure and close back to the same editor", async ({ page, mock }) => {
  const original = await editor(page).elementHandle();
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  await button("Reading").click();
  expect(await page.evaluate(() => performance.getEntriesByType("resource").some(r => /pdfjs|pdf.worker/i.test(r.name)))).toBe(false);
  const chooser = page.waitForEvent("filechooser");
  await button("Read PDF…").click();
  await (await chooser).setFiles(example());
  const dialog = page.getByRole("dialog", { name: "PDF reader" });
  await expectPage(dialog, "Introduction", "blue");
  await expect(button("Scroll")).toHaveAttribute("aria-pressed", "true");
  const scroll = dialog.getByRole("region", { name: "Continuous pages" });
  await scroll.hover();
  await page.mouse.wheel(0, await scroll.evaluate(el => el.scrollHeight));
  await expectPage(dialog, "Second timeline", "green");
  const canvas = dialog.locator('[data-page="2"] canvas:visible');
  const width = await canvas.evaluate((el: HTMLCanvasElement) => el.width);
  await button("Zoom in").click();
  await expect.poll(() => canvas.evaluate((el: HTMLCanvasElement) => el.width)).toBeGreaterThan(width);
  await button("Fit to width").click();
  await page.getByLabel("Page number").fill("1");
  await page.keyboard.press("Enter");
  await expectPage(dialog, "Introduction", "blue");
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  expect(await original!.evaluate(el => el.isConnected)).toBe(true);
  expect(JSON.stringify(await mock.calls())).not.toContain("private.pdf");
  expect(await mock.documentWrites()).toEqual([]);
});

test("rapid page changes and a resize during zoom keep the last page and selection layer aligned", async ({ page }) => {
  await page.goto("/playground/");
  await page.locator("input[type=file]").setInputFiles(example());
  const dialog = page.getByRole("dialog", { name: "PDF reader" });
  await expectPage(dialog, "Introduction", "blue");
  // Send navigation commands without waiting for any intermediate render.
  for (const key of ["ArrowRight", "ArrowLeft", "ArrowRight", "ArrowLeft", "ArrowRight"]) {
    await page.keyboard.press(key);
  }
  await expect(dialog.getByLabel("Page number")).toHaveValue("2");
  await dialog.getByRole("button", { name: "Zoom in" }).click();
  await page.setViewportSize({ width: 390, height: 760 });
  const layout = () => dialog.locator(".pdf-scroll").evaluate(view => {
    const canvas = view.querySelector("canvas")?.getBoundingClientRect();
    const text = view.querySelector(".pdf-text span")?.getBoundingClientRect();
    if (!canvas || !text) return;
    const css = getComputedStyle(view);
    const available = view.clientWidth - parseFloat(css.paddingLeft) - parseFloat(css.paddingRight);
    // The fixture's text starts 50 points from the left of a 480-point page.
    return {
      overflow: view.scrollWidth > view.clientWidth,
      aligned: Math.abs(text.left - canvas.left - canvas.width * 50 / 480) < 2,
      zoom: Math.round(100 * canvas.width / available),
    };
  });
  await expect.poll(layout).toEqual({ overflow: true, aligned: true, zoom: 125 });
  await expectPage(dialog, "Second timeline", "green");
  await dialog.getByRole("button", { name: "Fit to width" }).click();
  await expect.poll(layout).toEqual({ overflow: false, aligned: true, zoom: 100 });
  await expectPage(dialog, "Second timeline", "green");
  await dialog.getByRole("button", { name: "Previous page" }).click();
  await expectPage(dialog, "Introduction", "blue");
});

async function clickOnDraw(page: Page, draw: number, label = "Close PDF") {
  // The first drawing command can run off-thread. Click when PDF.js starts
  // the page, before the raster can reach the document.
  await page.evaluate(({ target, label }) => {
    let count = 0;
    const Original = window.Worker;
    window.Worker = class extends Original {
      constructor(url: string | URL, options?: WorkerOptions) {
        super(url, options);
        this.addEventListener("message", event => {
          if (event.data?.action !== "StartRenderPage" || ++count !== target) return;
          window.Worker = Original;
          document.querySelector<HTMLButtonElement>('.pdf-reader [aria-label="' + label + '"]')?.click();
        });
      }
    };
  }, { target: draw, label });
}

test("closing during a PDF draw releases its worker and reopening the same name uses fresh bytes", async ({ page }) => {
  await page.goto("/playground/");
  const chooser = page.locator("input[type=file]");
  const dialog = page.getByRole("dialog", { name: "PDF reader" });
  await clickOnDraw(page, 1);
  const worker = page.waitForEvent("worker", item => item.url().includes("pdf.worker"));
  await chooser.setInputFiles(example());
  const previous = await worker;
  // An early-started worker can exist before the dialog mounts.
  await expect.poll(() => page.workers().includes(previous)).toBe(false);
  await expect(dialog).toHaveCount(0);
  await chooser.setInputFiles(example("Replacement document", "0.8 0 0"));
  await expectPage(dialog, "Replacement document", "red");
  await expect(dialog).not.toContainText("Introduction");
  await dialog.getByRole("button", { name: "Close PDF" }).click();
  await expect(dialog).toHaveCount(0);
  await expect.poll(() => page.workers().filter(item => /pdf\.(worker|renderer)/.test(item.url()))).toHaveLength(0);
});

test("a broken PDF leaves the playground sample intact", async ({ page }) => {
  await page.goto("/playground/");
  await page.locator("input[type=file]").setInputFiles({ ...example(), buffer: Buffer.from("broken") });
  await expect(page.getByRole("alert")).toContainText("Couldn’t open this PDF");
  await page.getByRole("button", { name: "Close PDF" }).click();
  await expect(page.locator("article h1")).toHaveText("Two waves, one recording");
});

test("repeated zooms keep the original fit canvas and release intermediate sizes", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/playground/");
  await page.locator("input[type=file]").setInputFiles(example());
  const dialog = page.getByRole("dialog", { name: "PDF reader" });
  const canvas = dialog.locator(".pdf-page canvas");
  const zoom = dialog.getByRole("button", { name: "Zoom in" });
  await expectPage(dialog, "Introduction", "blue");
  const original = (await canvas.elementHandle())!;
  let previous = original;
  for (let i = 0; i < 3; i++) {
    await zoom.click();
    await expect.poll(() => previous.evaluate(el => el.isConnected)).toBe(false);
    await expectPage(dialog, "Introduction", "blue");
    if (previous !== original) expect(await previous.evaluate(el => (el as HTMLCanvasElement).width)).toBe(0);
    previous = (await canvas.elementHandle())!;
  }
  await dialog.getByRole("button", { name: "Fit to width" }).click();
  await expect.poll(() => original.evaluate(el => el.isConnected)).toBe(true);
  await expectPage(dialog, "Introduction", "blue");
  await dialog.getByRole("button", { name: "Close PDF" }).click();
  for (const handle of [original, previous])
    await expect.poll(() => handle.evaluate(el => (el as HTMLCanvasElement).width)).toBe(0);
});

test("zoom transfers worker frames and keeps the same pixels if the WebView rejects transfer", async ({ page }) => {
  await page.goto("/playground/");
  await page.locator("input[type=file]").setInputFiles(example());
  const dialog = page.getByRole("dialog", { name: "PDF reader" });
  const canvas = dialog.locator(".pdf-page canvas");
  const zoom = dialog.getByRole("button", { name: "Zoom in" });
  await expectPage(dialog, "Introduction", "blue");
  const fit = (await canvas.elementHandle())!;
  await zoom.click();
  await expect.poll(() => fit.evaluate(el => el.isConnected)).toBe(false);
  await expectPage(dialog, "Introduction", "blue");
  const enlarged = (await canvas.elementHandle())!;
  expect(await enlarged.evaluate(el => !!(el as HTMLCanvasElement).getContext("bitmaprenderer"))).toBe(true);
  const rejected = await page.evaluateHandle(() => {
    const attempts = { rejected: 0, released: 0 };
    const transfer = ImageBitmapRenderingContext.prototype.transferFromImageBitmap;
    ImageBitmapRenderingContext.prototype.transferFromImageBitmap = function (frame) {
      if (!frame) {
        transfer.call(this, frame);
        attempts.released++;
        ImageBitmapRenderingContext.prototype.transferFromImageBitmap = transfer;
        return;
      }
      attempts.rejected++;
      throw new Error("Transfer unavailable");
    };
    return attempts;
  });
  await zoom.click();
  await expect.poll(() => enlarged.evaluate(el => el.isConnected)).toBe(false);
  await expectPage(dialog, "Introduction", "blue");
  expect(await rejected.jsonValue()).toEqual({ rejected: 1, released: 1 });
  expect(await canvas.evaluate(el => !!(el as HTMLCanvasElement).getContext("2d"))).toBe(true);
  await dialog.getByRole("button", { name: "Fit to width" }).click();
  await expect.poll(() => fit.evaluate(el => el.isConnected)).toBe(true);
  await dialog.getByRole("button", { name: "Next page" }).click();
  await expectPage(dialog, "Second timeline", "green");
  await zoom.click();
  await expect.poll(() => enlarged.evaluate(el => el.isConnected)).toBe(true);
  await expectPage(dialog, "Second timeline", "green");
});

test("returning to fit lets Chromium collect retired zoom canvases while the PDF stays open", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 860 });
  await page.goto("/playground/");
  await page.locator("input[type=file]").setInputFiles(example());
  const dialog = page.getByRole("dialog", { name: "PDF reader" });
  const zoom = dialog.getByRole("button", { name: "Zoom in" });
  await expectPage(dialog, "Introduction", "blue");
  const fit = (await dialog.locator(".pdf-page canvas").elementHandle())!;
  // Both zooms are larger than the finished-frame cache limit. Hold only
  // weak references so the test itself cannot keep the bitmap canvases alive.
  const retired = await page.evaluateHandle(() => [] as WeakRef<HTMLCanvasElement>[]);
  for (const scale of [1.25, 1.5]) {
    await zoom.click();
    await page.waitForFunction(({ fitCanvas, factor }) => {
      const canvas = document.querySelector<HTMLCanvasElement>(".pdf-page canvas");
      return canvas && Math.abs(canvas.width - (fitCanvas as HTMLCanvasElement).width * factor) < 2;
    }, { fitCanvas: fit, factor: scale });
    await retired.evaluate(refs => {
      const canvas = document.querySelector<HTMLCanvasElement>(".pdf-page canvas")!;
      if (!canvas.getContext("bitmaprenderer")) throw Error("Expected a transferred bitmap");
      refs.push(new WeakRef(canvas));
    });
  }
  await dialog.getByRole("button", { name: "Fit to width" }).click();
  await expect.poll(() => fit.evaluate(el => el.isConnected)).toBe(true);
  const session = await page.context().newCDPSession(page);
  try {
    await expect.poll(async () => {
      await session.send("HeapProfiler.collectGarbage");
      return retired.evaluate(refs => refs.every(ref => !ref.deref()));
    }).toBe(true);
  } finally {
    await session.detach();
  }
  await zoom.click();
  await expect.poll(() => fit.evaluate(el => el.isConnected)).toBe(false);
  await expectPage(dialog, "Introduction", "blue");
});

test("returning to a figure reuses its finished page and releases the history on close", async ({ page }) => {
  await page.goto("/playground/");
  const chooser = page.locator("input[type=file]");
  await chooser.setInputFiles(example());
  const dialog = page.getByRole("dialog", { name: "PDF reader" });
  const button = (name: string) => dialog.getByRole("button", { name, exact: true });
  await expectPage(dialog, "Introduction", "blue");
  const canvas = dialog.locator(".pdf-page canvas");
  const first = await canvas.elementHandle();
  await button("Next page").click();
  await expectPage(dialog, "Second timeline", "green");
  const second = await canvas.elementHandle();
  await button("Previous page").click();
  await expectPage(dialog, "Introduction", "blue");
  expect(await first!.evaluate(el => el.isConnected)).toBe(true);
  await button("Zoom in").click();
  await expect.poll(() => first!.evaluate(el => el.isConnected)).toBe(false);
  // At most one earlier frame. The second page should have been evicted.
  await expect.poll(() => second!.evaluate(el => (el as HTMLCanvasElement).width)).toBe(0);
  await button("Fit to width").click();
  await expectPage(dialog, "Introduction", "blue");
  expect(await first!.evaluate(el => el.isConnected)).toBe(true);
  await button("Close PDF").click();
  await expect.poll(() => first!.evaluate(el => (el as HTMLCanvasElement).width)).toBe(0);
  await chooser.setInputFiles(example("Different paper", "0.8 0 0"));
  await expectPage(dialog, "Different paper", "red");
});

test("cancelling while the PDF module loads terminates the early worker", async ({ page }) => {
  await page.goto("/playground/");
  let resume!: () => void;
  const delayed = new Promise<void>(resolve => { resume = resolve; });
  await page.route(/\/PdfReader(?:-[\w-]+)?\.(?:tsx|js)(?:\?.*)?$/, async route => {
    await delayed;
    await route.continue();
  });
  const worker = page.waitForEvent("worker", item => item.url().includes("pdf.worker"));
  try {
    await page.locator("input[type=file]").setInputFiles(example());
    const early = await worker;
    await page.getByRole("button", { name: "Cancel opening PDF" }).click();
    await expect.poll(() => page.workers().includes(early)).toBe(false);
  } finally {
    resume();
  }
  await expect(page.getByRole("dialog", { name: "PDF reader" })).toHaveCount(0);
  await expect(page.locator("article h1")).toHaveText("Two waves, one recording");
});

function trackDrawings(page: Page) {
  return page.evaluateHandle(() => {
    const canvases: HTMLCanvasElement[] = [];
    const setAttribute = HTMLCanvasElement.prototype.setAttribute;
    HTMLCanvasElement.prototype.setAttribute = function (name, value) {
      if (name === "aria-hidden" && value === "true") canvases.push(this);
      setAttribute.call(this, name, value);
    };
    return canvases;
  });
}

test("reading ahead prepares only one detached page and reuses its raster on Next", async ({ page }) => {
  await page.goto("/playground/");
  const drawings = await trackDrawings(page);
  await page.locator("input[type=file]").setInputFiles(example());
  const dialog = page.getByRole("dialog", { name: "PDF reader" });
  await expectPage(dialog, "Introduction", "blue");
  await expect.poll(() => drawings.evaluate(canvases => {
    const next = canvases[1];
    if (!next?.width || next.isConnected) return false;
    const [r, g] = next.getContext("2d")!.getImageData(next.width / 6, next.height * 80 / 600, 1, 1).data;
    return g > r;
  })).toBe(true);
  await expect(dialog.getByLabel("Page number")).toHaveValue("1");
  await expect(dialog).not.toContainText("Second timeline");
  await dialog.getByRole("button", { name: "Next page" }).click();
  await expectPage(dialog, "Second timeline", "green");
  expect(await drawings.evaluate(list => list.length === 2 && list[1].isConnected)).toBe(true);
  await dialog.getByRole("button", { name: "Close PDF" }).click();
  await expect.poll(() => drawings.evaluate(list => list.every(c => !c.width))).toBe(true);
});

test("forward reading prepares another page without waiting for a pause", async ({ page }) => {
  await page.goto("/playground/");
  const drawings = await trackDrawings(page);
  await page.locator("input[type=file]").setInputFiles(example("Introduction", "0 0 0.8", true));
  const dialog = page.getByRole("dialog", { name: "PDF reader" });
  await expectPage(dialog, "Introduction", "blue");
  await expect.poll(() => drawings.evaluate(list => list.length)).toBe(2);
  await page.clock.install({ time: new Date("2026-01-01T10:00:00Z") });
  await page.clock.pauseAt(new Date("2026-01-01T10:00:05Z"));
  await dialog.getByRole("button", { name: "Next page" }).evaluate(el => (el as HTMLElement).click());
  await expect.poll(() => drawings.evaluate(list =>
    list.length === 3 && list[1].isConnected && !list[2].isConnected)).toBe(true);
  await page.clock.resume();
  await expectPage(dialog, "Second timeline", "green");
  await dialog.getByRole("button", { name: "Next page" }).click();
  await expectPage(dialog, "Third timeline", "red");
  expect(await drawings.evaluate(list => list.length === 3 && list[2].isConnected)).toBe(true);
});

test("closing during the next page render stops both PDF workers", async ({ page }) => {
  await page.goto("/playground/");
  await clickOnDraw(page, 2);
  const renderer = page.waitForEvent("worker", item => item.url().includes("pdf.renderer"));
  await page.locator("input[type=file]").setInputFiles(example());
  await renderer;
  await expect(page.getByRole("dialog", { name: "PDF reader" })).toHaveCount(0);
  await expect.poll(() => page.workers().filter(item => /pdf\.(worker|renderer)/.test(item.url()))).toHaveLength(0);
});

test("Next during preparation finishes the same canvas without starting a second draw", async ({ page }) => {
  await page.goto("/playground/");
  const drawings = await trackDrawings(page);
  await clickOnDraw(page, 2, "Next page");
  await page.locator("input[type=file]").setInputFiles(example());
  const dialog = page.getByRole("dialog", { name: "PDF reader" });
  await expectPage(dialog, "Second timeline", "green");
  expect(await drawings.evaluate(list => list.length === 2 && list[1].isConnected)).toBe(true);
  await page.keyboard.press("ArrowLeft");
  await expectPage(dialog, "Introduction", "blue");
});

test("reversing across an unfinished turn recovers the original drawing", async ({ page }) => {
  await page.goto("/playground/");
  const drawings = await trackDrawings(page);
  // React publishes the page number before painting. Reverse as soon as the
  // third page mounts, without depending on a real-time rendering deadline.
  const turns = await page.evaluateHandle(() => {
    const seen: string[] = [];
    const observer = new MutationObserver(() => {
      const region = document.querySelector(".pdf-scroll")?.getAttribute("aria-label");
      if (!region || seen.at(-1) === region) return;
      seen.push(region);
      if (seen.length === 2) document.querySelector<HTMLButtonElement>('[aria-label="Next page"]')?.click();
      if (seen.length === 3) {
        observer.disconnect();
        document.querySelector<HTMLButtonElement>('[aria-label="Previous page"]')?.click();
      }
    });
    observer.observe(document.body, { subtree: true, childList: true });
    return seen;
  });
  await clickOnDraw(page, 2, "Next page");
  await page.locator("input[type=file]").setInputFiles(example("Introduction", "0 0 0.8", true));
  await expectPage(page.getByRole("dialog", { name: "PDF reader" }), "Second timeline", "green");
  expect(await turns.jsonValue()).toEqual(["Page 1", "Page 2", "Page 3"]);
  expect(await drawings.evaluate(list => list[1].isConnected)).toBe(true);
});

test("the file read and parser start before viewer import, and a failed read stays private", async ({ page }) => {
  await page.goto("/playground/");
  let resume!: () => void;
  const delayed = new Promise<void>(resolve => { resume = resolve; });
  await page.route(/\/PdfReader(?:-[\w-]+)?\.(?:tsx|js)(?:\?.*)?$/, async route => {
    await delayed;
    await route.continue();
  });
  const reads = await page.evaluateHandle(() => {
    const calls = { count: 0 };
    File.prototype.arrayBuffer = async function () {
      calls.count++;
      throw new Error("private read failure");
    };
    return calls;
  });
  const worker = page.waitForEvent("worker", item => item.url().includes("pdf.worker"));
  try {
    await page.locator("input[type=file]").setInputFiles(example());
    await worker;
    expect(await reads.evaluate(r => r.count)).toBe(1);
    await expect(page.getByRole("button", { name: "Cancel opening PDF" })).toBeVisible();
  } finally {
    resume();
  }
  await expect(page.getByRole("alert")).toHaveText("Couldn’t open this PDF.");
  expect(await reads.evaluate(r => r.count)).toBe(1);
  await expect.poll(() => page.workers().filter(w => w.url().includes("pdf.worker"))).toHaveLength(0);
});

test("an oversized PDF never starts a file read", async ({ page }) => {
  await page.goto("/playground/");
  const reads = await page.evaluateHandle(() => {
    const calls = { count: 0 };
    Object.defineProperty(File.prototype, "size", { get: () => 64 * 1024 * 1024 + 1 });
    File.prototype.arrayBuffer = async () => { calls.count++; return new ArrayBuffer(0); };
    return calls;
  });
  await page.locator("input[type=file]").setInputFiles(example());
  await expect(page.getByRole("alert")).toHaveText("Choose a PDF of 64 MiB or less.");
  expect(await reads.evaluate(r => r.count)).toBe(0);
});

test("the PDF picker releases cancelled and expired workers and transfers a prepared worker once", async ({ page, mock }) => {
  await editor(page).waitFor();
  await page.getByRole("button", { name: "Reading", exact: true }).click();
  const workers = () => page.workers().filter(w => /pdf\.(worker|renderer)/.test(w.url()));
  const choose = async () => {
    const chooser = page.waitForEvent("filechooser");
    await page.getByRole("button", { name: "Read PDF…", exact: true }).click();
    await expect.poll(() => workers().length).toBe(2);
    return chooser;
  };
  expect(workers()).toHaveLength(0);
  await choose();
  await page.getByLabel("Choose a PDF").dispatchEvent("cancel");
  await expect.poll(() => workers().length).toBe(0);

  await page.clock.install();
  const slow = await choose();
  await page.clock.fastForward(31_000);
  await expect.poll(() => workers().length).toBe(0);
  await slow.setFiles(example());
  const dialog = page.getByRole("dialog", { name: "PDF reader" });
  await expectPage(dialog, "Introduction", "blue");
  await page.keyboard.press("Escape");
  await expect.poll(() => workers().length).toBe(0);

  const next = await choose();
  const prepared = workers();
  await next.setFiles(example("New paper"));
  await expectPage(dialog, "New paper", "blue");
  await page.clock.fastForward(31_000);
  expect(workers()).toHaveLength(2);
  for (const worker of prepared) expect(workers()).toContain(worker);
  await page.keyboard.press("Escape");
  await expect.poll(() => workers().length).toBe(0);
});

test("a failed drawing worker during file choice falls back to normal startup", async ({ page, mock }) => {
  await editor(page).waitFor();
  await page.getByRole("button", { name: "Reading", exact: true }).click();
  const trigger = await page.evaluateHandle(() => {
    let prepared: Worker | undefined;
    window.Worker = class extends Worker {
      constructor(url: string | URL, options?: WorkerOptions) {
        super(url, options);
        if (String(url).includes("pdf.renderer")) prepared ??= this;
      }
    };
    return () => prepared!.dispatchEvent(new Event("error"));
  });
  const chooser = page.waitForEvent("filechooser");
  const drawing = () => page.workers().filter(w => w.url().includes("pdf.renderer"));
  await page.getByRole("button", { name: "Read PDF…", exact: true }).click();
  await expect.poll(() => drawing().length).toBe(1);
  await trigger.evaluate(fail => fail());
  await expect.poll(() => drawing().length).toBe(0);
  await (await chooser).setFiles(example());
  await expectPage(page.getByRole("dialog", { name: "PDF reader" }), "Introduction", "blue");
  expect(drawing()).toHaveLength(1);
  await page.keyboard.press("Escape");
  await expect.poll(() => drawing().length).toBe(0);
});

test("selecting a large file releases the speculative renderer before the read finishes", async ({ page, mock }) => {
  await editor(page).waitFor();
  await page.getByRole("button", { name: "Reading", exact: true }).click();
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Read PDF…", exact: true }).click();
  const workers = () => page.workers().filter(w => /pdf\.(worker|renderer)/.test(w.url()));
  await expect.poll(() => workers().length).toBe(2);
  const resume = await page.evaluateHandle(() => {
    const read = File.prototype.arrayBuffer;
    Object.defineProperty(File.prototype, "size", { get: () => 8 * 1024 * 1024 + 1 });
    let done!: () => void;
    const waiting = new Promise<void>(resolve => { done = resolve; });
    File.prototype.arrayBuffer = async function () {
      await waiting;
      return read.call(this);
    };
    return done;
  });
  await (await chooser).setFiles(example());
  await expect.poll(() => workers().length).toBe(1);
  expect(workers()[0].url()).toContain("pdf.worker");
  await resume.evaluate(finish => finish());
  await expectPage(page.getByRole("dialog", { name: "PDF reader" }), "Introduction", "blue");
  expect(workers()).toHaveLength(1);
  await page.keyboard.press("Escape");
  await expect.poll(() => workers().length).toBe(0);
});

test("grayscale scans preserve every shade, inverted decode and transparency", async ({ page }) => {
  await page.setViewportSize({ width: 1056, height: 780 });
  await page.goto("/playground/");
  // Four device pixels per sample. Compare the center to avoid edge interpolation.
  const shades = Array.from({ length: 256 }, (_, i) => i);
  const ramp = String.fromCharCode(...shades);
  const stream = (attrs: string, data: string) =>
    `<< ${attrs} /Length ${data.length} >>\nstream\n${data}\nendstream`;
  const image = (attrs = "", data = ramp) =>
    stream("/Type /XObject /Subtype /Image /Width 256 /Height 1 /ColorSpace /DeviceGray /BitsPerComponent 8 " + attrs, data);
  const input = pdfFile([
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 256 96] /Resources << /XObject << /A 5 0 R /B 6 0 R /C 7 0 R >> >> /Contents 4 0 R >>",
    stream("", "q 256 0 0 32 0 64 cm /A Do Q q 256 0 0 32 0 32 cm /B Do Q q 256 0 0 32 0 0 cm /C Do Q"),
    image(), image("/Decode [1 0]"), image("/SMask 8 0 R", "\0".repeat(256)), image(),
  ]);
  await page.locator("input[type=file]").setInputFiles(input);
  const rows = await page.locator(".pdf-page canvas").evaluate((canvas: HTMLCanvasElement) => {
    const ctx = canvas.getContext("2d")!;
    return [1, 3, 5].map(row => {
      const pixels = ctx.getImageData(0, canvas.height * row / 6, canvas.width, 1).data;
      return Array.from({ length: 256 }, (_, i) => {
        const offset = Math.floor((i + .5) * canvas.width / 256) * 4;
        const [r, g, b, alpha] = pixels.subarray(offset, offset + 4);
        return r === g && r === b && alpha === 255 ? r : -1;
      });
    });
  });
  expect(rows[0]).toEqual(shades);
  expect(rows[1]).toEqual([...shades].reverse());
  expect(rows[2]).toEqual([...shades].reverse());
});

test.describe("PDFs handed over by connected Sidelit hosts", () => {
  const a = "remote://arthur/home/me/paper.pdf";
  const b = "remote://marvin/home/me/paper.pdf";
  const arrival = (path: string) => ({ path, directory: false, source: false, stops: [], append: false });
  const remote = { machines: ["arthur", "marvin"], files: {
    [a]: example().buffer.toString("latin1"),
    [b]: example("Other paper", "0.8 0 0").buffer.toString("latin1"),
  } };
  test.use({ editorFirst: false, config: { ...BASE, open: [], remote, storage: { remoteMachines: JSON.stringify(["arthur", "marvin"]) } } });

  test("large remote PDF scrolls while background reads are held and finishes each block once", async ({ page, mock }) => {
    const block = 1024 * 1024;
    const gate = "remote_pdf_chunk:" + block;
    await mock.changeRemote(a, example("Introduction", "0 0 0.8", false, 9 * block).buffer.toString("latin1"));
    await mock.hold(gate);
    await mock.fromHost("arthur", [arrival(a)]);
    const pdf = page.locator(".pdf-reader");
    await expectPage(pdf, "Introduction", "blue");
    await pdf.locator(".pdf-continuous").evaluate(view => view.scrollTop = view.scrollHeight);
    await expectPage(pdf, "Second timeline", "green");
    await mock.release(gate);
    const offsets = async () => (await mock.calls("remote_pdf_chunk")).map(c => c.args.offset);
    await expect.poll(offsets).toHaveLength(9);
    expect(new Set(await offsets()).size).toBe(9);
    await expectPage(pdf, "Second timeline", "green");
  });

  for (const action of ["complete", "replace", "close"]) {
    test("progressive remote PDF paints before the middle arrives then handles " + action, async ({ page, mock }) => {
      const block = 1024 * 1024;
      const gate = "remote_pdf_chunk:" + block;
      await mock.changeRemote(a, example("Introduction", "0 0 0.8", false, 3 * block).buffer.toString("latin1"));
      await mock.hold(gate);
      await mock.fromHost("arthur", [arrival(a)]);
      const pdf = page.locator(".pdf-reader");
      await expectPage(pdf, "Introduction", "blue");
      const offsets = async () => (await mock.calls("remote_pdf_chunk")).map(c => c.args.offset);
      await expect.poll(offsets).toContain(block);
      expect(await offsets()).toContain(3 * block);
      if (action === "complete") {
        await selectPdfText(page);
        await page.getByRole("button", { name: "Highlight", exact: true }).click();
        await expect(pdf.locator(".pdf-mark").first()).toBeVisible();
      }
      if (action === "replace") await mock.changeRemote(a, remote.files[b]);
      if (action === "close") {
        await page.getByRole("button", { name: "Close PDF", exact: true }).click();
        await expect.poll(async () => (await mock.calls("remote_pdf_cancel")).length).toBe(1);
      }
      await mock.release(gate);
      if (action === "replace") {
        await expect(pdf.getByRole("alert")).toBeVisible();
        await expect(pdf.locator("canvas")).toHaveCount(0);
      } else if (action === "complete") {
        await expect.poll(offsets).toHaveLength(3);
        await expectPage(pdf, "Introduction", "blue");
        await expect(pdf.locator(".pdf-mark").first()).toBeVisible();
        expect(await mock.calls("store_annotations")).toHaveLength(0);
        expect(await mock.calls("remote_pdf_cancel")).toHaveLength(0);
      } else await expect(pdf).toHaveCount(0);
    });
  }

  test("remote PDF marks stay in one tab and never reach native storage", async ({ page, mock }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await mock.fromHost("arthur", [arrival(a)]);
    await selectPdfText(page);
    await expect(page.locator(".pdf-selection")).toContainText("This tab only");
    await page.getByRole("button", { name: "Highlight", exact: true }).click();
    await expect(page.locator(".pdf-mark").first()).toBeVisible();
    await page.getByRole("button", { name: "Document actions" }).click();
    await page.getByRole("button", { name: "Highlights and notes" }).click();
    await expect(page.locator(".pdf-notes")).toContainText("Closing it clears your marks");
    await page.getByRole("button", { name: "Close notes" }).click();
    await mock.fromHost("marvin", [arrival(b)]);
    await page.locator(".tabs .tab button").filter({ hasText: "on marvin" }).click();
    await expectPage(page.locator(".pdf-reader"), "Other paper", "red");
    await expect(page.locator(".pdf-mark")).toHaveCount(0);
    await page.getByTitle("Close paper.pdf on marvin").click();
    await expect(page.locator(".pdf-mark").first()).toBeVisible();
    expect(await mock.calls("load_annotations")).toEqual([]);
    expect(await mock.calls("store_annotations")).toEqual([]);
    expect(await mock.localCallsWithRemote()).toEqual([]);
  });

  test("a remote PDF scrolls past page boundaries by default and keeps its offset across tabs", async ({ page, mock }) => {
    await mock.fromHost("arthur", [arrival(a)]);
    const pdf = page.locator(".pdf-reader");
    const scroll = pdf.locator(".pdf-scroll");
    await expect(pdf.locator(".pdf-continuous")).toBeVisible();
    await expectPage(pdf, "Introduction", "blue");
    await expect(pdf.locator(".pdf-page canvas")).toHaveCount(2);
    const height = await pdf.locator(".pdf-page").first().evaluate(el => el.getBoundingClientRect().height);
    await scroll.hover();
    await page.mouse.wheel(0, Math.ceil(height) + 225);
    await expectPage(pdf, "Second timeline", "green");
    const top = await scroll.evaluate(el => el.scrollTop);
    expect(top).toBeGreaterThan(height + 100);
    await mock.fromHost("marvin", [arrival(b)]);
    await page.locator(".tabs .tab button").filter({ hasText: "on marvin" }).click();
    await expectPage(pdf, "Other paper", "red");
    await page.getByTitle("Close paper.pdf on marvin").click();
    await expectPage(pdf, "Second timeline", "green");
    await expect.poll(() => scroll.evaluate(el => el.scrollTop)).toBeCloseTo(top, -1);
    await scroll.hover();
    await page.mouse.wheel(0, -450);
    await expectPage(pdf, "Introduction", "blue");
  });

  test("a background handoff waits for activation and distinguishes transfer from rendering", async ({ page, mock }) => {
    await mock.queue([arrival(ROOT + "/plan.md")]);
    await expect(page.locator(".scorro-reader")).toHaveAttribute("data-state", "ready");
    await mock.hold("remote_pdf");
    await mock.fromHost("arthur", [arrival(a)]);
    const tab = tabButton(page, "paper.pdf");
    await expect(tab).toBeVisible();
    expect(await mock.calls("remote_pdf")).toHaveLength(0);
    await tab.click();
    const pdf = page.locator(".pdf-reader");
    await expect(pdf.getByRole("status")).toHaveText("Receiving PDF from arthur…");
    await mock.release("remote_pdf");
    await expectPage(pdf, "Introduction", "blue");
    await expect(pdf.getByRole("status")).toHaveCount(0);
    expect(await mock.calls("remote_pdf")).toHaveLength(1);
  });

  test("closing before native reservation returns never starts the PDF transfer", async ({ page, mock }) => {
    await mock.hold("remote_pdf_start");
    await mock.fromHost("arthur", [arrival(a)]);
    await expect.poll(async () => (await mock.calls("remote_pdf_start")).length).toBe(1);
    await page.getByRole("button", { name: "Close PDF", exact: true }).click();
    await expect(page.locator(".pdf-reader")).toHaveCount(0);
    await mock.release("remote_pdf_start");
    await expect.poll(async () => (await mock.calls("remote_pdf_cancel")).length).toBe(1);
    expect(await mock.calls("remote_pdf")).toHaveLength(0);
  });

  test("switching hosts cancels only the pending PDF and ignores its late bytes", async ({ page, mock }) => {
    await mock.hold("remote_pdf");
    await mock.fromHost("arthur", [arrival(a)]);
    await expect.poll(async () => (await mock.calls("remote_pdf")).length).toBe(1);
    const first = (await mock.calls("remote_pdf"))[0].args.transfer;
    await mock.fromHost("marvin", [arrival(b)]);
    await page.locator(".tabs .tab button").filter({ hasText: "on marvin" }).click();
    await expect.poll(async () => (await mock.calls("remote_pdf_cancel")).map(c => c.args.transfer)).toEqual([first]);
    await expect.poll(async () => (await mock.calls("remote_pdf")).length).toBe(2);
    expect((await mock.calls("remote_pdf"))[1].args.transfer).not.toBe(first);
    await mock.release("remote_pdf");
    const pdf = page.locator(".pdf-reader");
    await expectPage(pdf, "Other paper", "red");
    await page.getByTitle("Close paper.pdf on marvin").click();
    await expectPage(pdf, "Introduction", "blue");
    expect((await mock.calls("remote_pdf_cancel")).map(c => c.args.transfer)).toEqual([first]);
    expect((await mock.calls("remote_pdf")).map(c => c.args.id)).toEqual([a, b, a]);
  });

  test("one client keeps same-name papers separate and reads only the active tab", async ({ page, mock }) => {
    const pdf = page.getByRole("region", { name: "PDF reader" });
    await mock.fromHost("arthur", [arrival(a)]);
    await expectPage(pdf, "Introduction", "blue");
    await pdf.getByRole("button", { name: "Next page" }).click();
    await expectPage(pdf, "Second timeline", "green");
    await mock.fromHost("marvin", [arrival(b), arrival(b)]);
    await expect(page.locator(".tabs .tab")).toHaveCount(2);
    await expect(pdf).toContainText("on arthur");
    expect(await mock.calls("remote_pdf")).toHaveLength(1);
    await page.locator(".tabs .tab button").filter({ hasText: "on marvin" }).click();
    await expectPage(pdf, "Other paper", "red");
    const close = page.getByTitle("Close paper.pdf on marvin");
    await expect(close).toHaveAccessibleDescription("On marvin");
    await close.click();
    await expectPage(pdf, "Second timeline", "green");
    expect((await mock.calls("remote_pdf")).map(c => c.args.id)).toEqual([a, b, a]);
    expect(await mock.calls("remote_open")).toEqual([]);
    expect(await mock.localCallsWithRemote()).toEqual([]);
    expect(await mock.documentWrites()).toEqual([]);
  });

  test("Home reopens a remote PDF in memory and refuses an offline host", async ({ page, mock }) => {
    await mock.fromHost("arthur", [arrival(a)]);
    const pdf = page.getByRole("region", { name: "PDF reader" });
    await expectPage(pdf, "Introduction", "blue");
    await pdf.getByRole("button", { name: "Next page" }).click();
    await expectPage(pdf, "Second timeline", "green");
    await pdf.getByRole("button", { name: "Close PDF" }).click();
    const row = page.locator(".reading-home").getByRole("button", { name: /paper.pdf.*on arthur/ });
    await expect(row).toContainText("Page 2 of 2");
    await row.click();
    await expectPage(pdf, "Second timeline", "green");
    await pdf.getByRole("button", { name: "Close PDF" }).click();
    await mock.setRemote({ machine: "arthur", state: "notConnected", reason: "Offline" });
    await expect(row).toHaveAttribute("aria-disabled", "true");
    await expect(row).toContainText("Not reachable");
    expect((await mock.calls("remote_pdf")).map(c => c.args.id)).toEqual([a, a]);
    expect(await mock.localCallsWithRemote()).toEqual([]);
  });

  test("a failed host read can be retried without losing a Markdown tab", async ({ page, mock }) => {
    await mock.queue([arrival(ROOT + "/plan.md")]);
    const reader = page.locator(".reading-document .scorro-reader");
    await expect(reader).toHaveAttribute("data-state", "ready");
    const missing = "remote://arthur/home/me/retry.pdf";
    await mock.fromHost("arthur", [arrival(missing)]);
    const button = tabButton(page, "retry.pdf");
    await expect(button).toBeVisible();
    await expect(reader).toBeVisible();
    await button.click();
    const pdf = page.getByRole("region", { name: "PDF reader" });
    await expect(pdf.getByRole("alert")).toBeVisible();
    await mock.changeRemote(missing, remote.files[a]);
    await pdf.getByRole("button", { name: "Retry" }).click();
    await expectPage(pdf, "Introduction", "blue");
    await page.getByRole("button", { name: "Close retry.pdf", exact: true }).click();
    await expect(reader).toHaveAttribute("data-state", "ready");
    expect(await mock.documentWrites()).toEqual([]);
  });
});

test("PDF outline limits navigation to pages and scrolling keeps a bounded window of mixed sizes", async ({ page }) => {
  await page.goto("/playground/");
  await page.locator("input[type=file]").setInputFiles(paper());
  const pdf = page.locator(".pdf-reader");
  const button = (name: string) => pdf.getByRole("button", { name, exact: true });
  const current = pdf.getByRole("textbox", { name: "Page number" });
  await button("PDF contents").click();
  await expect(button("External file")).toBeDisabled();
  await button("Observation two").click();
  await expect(current).toHaveValue("2");
  await button("Scroll").click();
  await expect(pdf.locator(".pdf-page canvas")).toHaveCount(5);
  const released = await pdf.locator(".pdf-page canvas").first().elementHandle();
  await button("PDF contents").click();
  await button("Archive").click();
  await expect(current).toHaveValue("32");
  await expect(pdf.locator(".pdf-page canvas")).toHaveCount(2);
  await expect.poll(() => released!.evaluate(canvas => (canvas as HTMLCanvasElement).width)).toBe(0);
  await page.keyboard.press("Home");
  await expect(current).toHaveValue("1");
  await expect(pdf.locator(".pdf-page canvas")).toHaveCount(4);
  await button("Find in PDF").click();
  await pdf.getByRole("textbox", { name: "Find in PDF" }).fill("Observation 28 star");
  await expect(current).toHaveValue("28");
  await expect(pdf.locator(".pdf-hit").first()).toBeInViewport();
  await expect(pdf.locator(".pdf-page canvas")).toHaveCount(5);
  await button("Zoom in").click();
  await expect(pdf.locator(".pdf-hit").first()).toBeInViewport();
  await button("Scroll").click();
  await expect(pdf.locator(".pdf-page canvas")).toHaveCount(1);
  await expect(pdf.locator(".pdf-text")).toContainText("Observation 28");
});

test("the shipped PDF worker renders opaque, inverted, masked and short DeviceGray images", async ({ page }) => {
  const image = (bytes: number[], options = "") =>
    `<< /Type /XObject /Subtype /Image /Width 2 /Height 2 /BitsPerComponent 8 /ColorSpace /DeviceGray ${options} /Length ${bytes.length} >>\n` +
    "stream\n" + String.fromCharCode(...bytes) + "\nendstream";
  const draw = [0, 1, 2, 3].map(i => `q 100 0 0 100 ${100 * i} 0 cm /Im${i} Do Q`).join("\n");
  const samples = [42, 99, 173, 209];
  const file = pdfFile([
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 400 100] /Resources << /XObject << /Im0 5 0 R /Im1 6 0 R /Im2 7 0 R /Im3 8 0 R >> >> /Contents 4 0 R >>",
    `<< /Length ${draw.length} >>\nstream\n${draw}\nendstream`,
    image(samples), image(samples, "/Decode [1 0]"), image(samples, "/Mask [42 42]"), image([42, 99, 173]),
  ]);
  await page.goto("/playground/");
  const parser = page.waitForResponse(response => response.url().includes("pdf.worker"));
  await page.locator("input[type=file]").setInputFiles(file);
  // Guard against accidentally loading pdfjs-dist's untouched pre-minified worker.
  expect(await (await parser).text()).toContain("mozilla/pdf.js#22865");
  const pixels = await page.locator(".pdf-page canvas").evaluate((canvas: HTMLCanvasElement) => {
    const ctx = document.createElement("canvas").getContext("2d")!;
    return Array.from({ length: 4 }, (_, i) => [0, 1, 2, 3].map(j => {
      const x = (i * 2 + j % 2 + 0.5) * canvas.width / 8;
      const y = (Math.floor(j / 2) + 0.5) * canvas.height / 2;
      ctx.drawImage(canvas, Math.floor(x), Math.floor(y), 1, 1, 0, 0, 1, 1);
      return Array.from(ctx.getImageData(0, 0, 1, 1).data);
    }));
  });
  const expected = [samples, samples.map(v => 255 - v), [255, 99, 173, 209], [42, 99, 0, 0]];
  expect(pixels).toEqual(expected.map(row => row.map(v => [v, v, v, 255])));
});

test("continuous zoom paints the anchored page before warming offscreen sheets", async ({ page }) => {
  await page.goto("/playground/");
  await page.locator("input[type=file]").setInputFiles(paper());
  const pdf = page.locator(".pdf-reader");
  const current = pdf.getByRole("textbox", { name: "Page number" });
  await current.fill("3");
  await current.press("Enter");
  await pdf.getByRole("button", { name: "Scroll", exact: true }).click();
  const scroll = pdf.locator(".pdf-continuous");
  await expect(scroll.locator("canvas")).toHaveCount(5);
  const start = await scroll.evaluate(view => {
    view.scrollTop += 180;
    return view.scrollTop;
  });
  // Issue the next zoom as soon as the new layer arrives. Bitmap canvases
  // may be reused, so canvas identity doesn't distinguish these frames.
  const frames = await scroll.evaluateHandle(view => {
    const seen: string[][] = [];
    const layer = () => view.querySelector('[data-page="3"] .pdf-text');
    let last = layer();
    const observer = new MutationObserver(() => {
      const next = layer();
      if (!next || next === last) return;
      last = next;
      seen.push(Array.from(view.querySelectorAll<HTMLElement>("[data-page]"), el => el.dataset.page!));
      if (seen.length === 3) return observer.disconnect();
      const label = seen.length === 1 ? "Zoom in" : "Fit to width";
      document.querySelector<HTMLButtonElement>('[aria-label="' + label + '"]')!.click();
    });
    observer.observe(view, { subtree: true, childList: true });
    return seen;
  });
  await pdf.getByRole("button", { name: "Zoom in", exact: true }).click();
  await expect.poll(() => frames.jsonValue()).toEqual([["3"], ["3"], ["3"]]);
  await expect(scroll.locator("canvas")).toHaveCount(5);
  await expect(current).toHaveValue("3");
  expect(Math.abs(await scroll.evaluate(view => view.scrollTop) - start)).toBeLessThanOrEqual(2);
  await expect(scroll.locator('[data-page="3"] .pdf-text')).toContainText("Observation 3");
  await page.setViewportSize({ width: 390, height: 860 });
  const next = scroll.locator('[data-page="4"]');
  await expect(next.locator("canvas")).toBeInViewport();
  await next.evaluate(el => el.scrollIntoView({ block: "start" }));
  await expect(current).toHaveValue("4");
  await expect(next.locator(".pdf-text")).toContainText("Observation 4");
  await expect(scroll.locator("canvas")).toHaveCount(5);
});

for (const continuous of [false, true]) {
  test("PDF Find highlights Unicode matches " + (continuous ? "while scrolling" : "in paged mode"), async ({ page }) => {
    // Map ASCII bytes to glyph names so PDF.js extracts ΟΣ İstanbul from the text layer.
    const draw = "BT /F1 14 Tf 40 140 Td (AB Cstanbul) Tj ET";
    const file = pdfFile([
      "<< /Type /Catalog /Pages 2 0 R >>",
      "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
      "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 400 240] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>",
      "<< /Length " + draw.length + " >>\nstream\n" + draw + "\nendstream",
      "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding << /Type /Encoding /BaseEncoding /WinAnsiEncoding /Differences [65 /Omicron /Sigma /Idotaccent] >> >>",
    ]);
    await page.goto("/playground/");
    await page.locator("input[type=file]").setInputFiles(file);
    const pdf = page.locator(".pdf-reader");
    const button = (name: string) => pdf.getByRole("button", { name, exact: true });
    if (continuous) await button("Scroll").click();
    await expect(pdf.locator(".pdf-text")).toHaveText("ΟΣ İstanbul");
    await button("Find in PDF").click();
    const input = pdf.getByRole("textbox", { name: "Find in PDF" });
    for (const query of ["ΟΣ", "i"]) {
      await input.fill(query);
      await expect(pdf.getByRole("search").getByRole("status")).toHaveText("1 of 1");
      await expect(pdf.locator(".pdf-hit").first()).toBeInViewport();
      await input.clear();
      await expect(pdf.locator(".pdf-hit")).toHaveCount(0);
    }
  });

  test("Internal PDF citations preserve the exact return position " + (continuous ? "while scrolling" : "in paged mode"), async ({ page }) => {
    await page.goto("/playground/");
    await page.locator("input[type=file]").setInputFiles(paper());
    const pdf = page.locator(".pdf-reader");
    const button = (name: string) => pdf.getByRole("button", { name, exact: true });
    const current = pdf.getByRole("textbox", { name: "Page number" });
    if (continuous) await button("Scroll").click();
    const links = pdf.locator(".pdf-reference");
    await expect(links).toHaveCount(2);
    const view = pdf.locator(".pdf-scroll");
    const scrollTop = () => view.evaluate(el => el.scrollTop);
    await view.evaluate(el => { el.scrollTop = 370; });
    await expect(links.first()).toBeInViewport();
    const top = await scrollTop();
    await links.first().click();
    await expect(current).toHaveValue("32");
    await expect(pdf.locator('[data-page="32"] canvas')).toBeVisible();
    await button("Back to page 1").click();
    await expect(current).toHaveValue("1");
    await expect.poll(scrollTop).toBeCloseTo(top, 0);
    await links.last().click();
    await expect(current).toHaveValue("2");
    await expect(pdf.locator('[data-page="2"] canvas')).toBeVisible();
    await expect.poll(scrollTop).toBeGreaterThan(550);
    await page.keyboard.press("Alt+ArrowLeft");
    await expect(current).toHaveValue("1");
    await expect.poll(scrollTop).toBeCloseTo(top, 0);
    await expect(button("Back to page 1")).toHaveCount(0);
    expect(page.url()).toContain("/playground/");
  });
}
