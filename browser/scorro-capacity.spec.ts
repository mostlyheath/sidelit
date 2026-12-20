import { scorroReport } from "../bench/scorro-report";
import { BASE, expect, PLAN, test } from "./fixtures";

// The same identifier occurs in both the quote and the surrounding words
// for half the marks. The other half have identical surrounding prose and
// many plausible edits. Only the first set can safely follow a new edition.
let index = 0;
const text = scorroReport().replace(/Exposure (\d+\.\d+)\. /g, (prefix, id) =>
  index++ % 8 < 4 ? prefix + "For observation " + id + ", " : prefix);
test.use({ config: { ...BASE, files: { ...BASE.files, [PLAN]: text }, open: [] } });

test("a full private record follows only unambiguous passages and mounts nearby margin controls", async ({ page, mock }) => {
  test.slow();
  const target = await page.evaluate(async ({ path, id, revision }) => {
    const { parseDocument, createAnchor, blockText } =
      await import("/packages/engine/src/core.ts" as string) as typeof import("@sidelit/scorro");
    const doc = parseDocument({ text: window.__mock.disk[path], id, revision });
    const items = doc.root.children.flatMap((n, block) =>
      n.type === "paragraph" && blockText(doc, block).startsWith("Exposure ") ? [block] : []).slice(0, 512);
    const anchors = items.map((block, i) => createAnchor(doc, { block, start: 0, end: i % 8 < 4 ? 18 : 28 })!);
    window.__mock.annotations[path] = {
      version: 1,
      notes: anchors.flatMap((passage, i) => i % 2 ? [{ passage, kind: "question", id: "q" + i, text: "Why " + i + "?" }] : []),
      bookmarks: anchors.flatMap((passage, i) => i % 4 === 0 ? [{ passage, offset: 0 }] : []),
      highlights: anchors.filter((_, i) => i % 4 === 2),
    };
    return items[481];
  }, { path: PLAN, id: (await mock.hash(PLAN)).slice(1).split("-")[0].padStart(64, "0"), revision: "disk:" + await mock.hash(text) });
  await page.getByRole("complementary", { name: "Document sidebar" }).getByRole("button", { name: "plan.md" }).click();
  await expect(page.locator(".monaco-editor")).toBeVisible();
  await mock.emit("menu-action", "scorro");
  const reader = page.locator("dialog .scorro-reader");
  const counts = () => page.evaluate(() => [CSS.highlights.get("scorro-notes")?.size, CSS.highlights.get("scorro-highlights")?.size]);
  await expect.poll(counts).toEqual([256, 128]);
  await reader.locator('article [data-block="' + target + '"]').evaluate(el => el.scrollIntoView({ block: "start" }));
  const pins = reader.locator(".sc-pin");
  await expect(pins.first()).toBeVisible();
  expect(await pins.count()).toBeLessThan(20);
  await mock.changeOnDisk(PLAN, text.replace("# Meridian observations", "# Meridian observations\n\nPreface added."));
  await page.getByRole("button", { name: "Read updated version" }).click();
  await expect.poll(counts).toEqual([128, 64]);
  await expect(reader.locator('article [data-block="' + (target + 1) + '"]')).toBeInViewport();
  await reader.locator('[aria-label="Contents"]').click();
  await expect(reader.locator(".sc-bookmark")).toHaveCount(128);
  await expect(reader.locator(".sc-bookmark button:disabled")).toHaveCount(64);
  await expect(reader.locator(".sc-reattach")).toHaveCount(192);
  expect(await mock.calls("store_annotations")).toEqual([]);
  expect(await mock.documentWrites()).toEqual([]);
});
