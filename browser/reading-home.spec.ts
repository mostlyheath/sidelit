import { BASE, expect, test } from "./fixtures";

const report = "/outside/2026-09-02-waves-and-sampling.md";
const reading = [
  { path: report, updated: 400, seen: { at: 400, hash: "first" },
    scorro: { revision: "disk:first", block: 2, offset: 500000, total: 4 } },
  { path: "/outside/2401.12345.pdf", updated: 300, pdf: { page: 7, total: 19, level: 1 } },
  { path: "/outside/how-it-works.md", updated: 200, seen: { at: 200, hash: "later" },
    scorro: { revision: "disk:earlier", block: 1, offset: 0, total: 4 } },
];
const config = { ...BASE, open: [], reading };
test.use({ editorFirst: false, config });

test("Home and Library show the same position without reading files or using a previous revision", async ({ page, mock }) => {
  const home = page.locator(".reading-home");
  const current = home.getByRole("button", { name: /Waves and sampling.*2026-09-02-waves-and-sampling.md/ });
  await expect(current).toHaveAttribute("title", report);
  await expect(current).toContainText("63%");
  await expect(current.locator("progress")).toHaveJSProperty("value", 63);
  await expect(home.getByRole("button", { name: /2401.12345.pdf/ })).toContainText("Page 7 of 19");
  await expect(home.getByRole("button", { name: /How it works/ }).locator("progress")).toHaveCount(0);
  await page.getByRole("button", { name: "Library" }).click();
  await page.getByRole("button", { name: "Reading", exact: true }).click();
  const list = page.locator(".reading-list");
  await expect(list.locator(".tree-name bdi").first()).toHaveText("Waves and sampling");
  await expect(list.locator("progress").first()).toHaveJSProperty("value", 63);
  await expect(list).not.toContainText("25%");
  expect(await mock.calls("open_reading")).toEqual([]);
  expect(await mock.calls("open_reading_pdf")).toEqual([]);
  expect(await mock.documentWrites()).toEqual([]);
});

test.describe("narrow Home", () => {
  const path = "remote://marvin/home/me/benchmark_results.pdf";
  test.use({ viewport: { width: 390, height: 844 }, config: {
    ...config, storage: { remoteMachines: JSON.stringify(["marvin"]), scorroAppearance: JSON.stringify({ v: 1, theme: "dusk" }) },
    remote: { machines: ["marvin"], waiting: { marvin: [{ id: "q", path, walk: false, at: 1 }] } },
  } });
  test("an offline host stays identifiable and cannot be taken with the keyboard", async ({ page, mock }) => {
    const home = page.locator(".reading-home");
    const waiting = home.getByRole("button", { name: /Benchmark results.*on marvin/ });
    await expect(waiting).toBeVisible();
    await mock.setRemote({ machine: "marvin", state: "notConnected", reason: "Offline" });
    await expect(waiting).toBeDisabled();
    await expect(waiting).toContainText("Not reachable");
    expect(await waiting.locator("small").evaluate(el => el.clientWidth)).toBeGreaterThan(200);
    await waiting.press("Enter");
    expect(await mock.calls("remote_take")).toEqual([]);
    expect(await home.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    expect(await home.locator("button").evaluateAll(rows => rows.every(row => row.clientHeight >= 44))).toBe(true);
  });
});

for (const key of ["progress", "resume"]) {
  test.describe(`disabled ${key}`, () => {
    test.use({ config: { ...config, storage: { scorroAppearance: JSON.stringify({ v: 1, [key]: false }) } } });
    test("respects the current reading preferences", async ({ page }) => {
      await expect(page.locator(".reading-home")).toContainText("2401.12345.pdf");
      await expect(page.locator(".continue-reading")).toHaveCount(key === "resume" ? 0 : 1);
      await expect(page.locator(".reading-home progress, .home-position")).toHaveCount(0);
    });
  });
}
