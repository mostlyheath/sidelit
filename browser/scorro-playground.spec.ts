import { expect, test } from "@playwright/test";

for (const width of [320, 1280]) test("playground opens the video example, switches samples, then reads a private drop at " + width, async ({ page }) => {
  await page.setViewportSize({ width, height: 790 });
  const external: string[] = [];
  page.on("request", r => { if (r.url().includes("invalid.example")) external.push(r.url()); });
  await page.goto("/playground/");
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  await expect(page.locator("article h1")).toHaveText("Two waves, one recording");
  await expect(button("Expand figure")).toBeVisible();
  expect(await page.locator(".sc-top").evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  await button("Expand figure").click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.keyboard.press("Escape");
  await button("About Scorro and sample documents").click();
  await button("Why tokens travel").click();
  await expect(page.locator("article h1")).toHaveText("Why tokens travel");
  await page.evaluate(() => {
    const dataTransfer = new DataTransfer();
    dataTransfer.items.add(new File(["# Private\n\n![Wave](assets/aliasing.svg)\n\n![Web](https://invalid.example/pixel)"], "Aliasing.md"));
    window.dispatchEvent(new DragEvent("drop", { dataTransfer }));
  });
  await expect(page.locator("article h1")).toHaveText("Private");
  await expect(page.locator("article img, .sc-figure-toggle")).toHaveCount(0);
  await page.locator("input[type=file]").setInputFiles({ name: "bad.md", mimeType: "text/plain", buffer: Buffer.from([0, 255]) });
  await expect(page.getByRole("alert")).toContainText("UTF-8");
  await expect(page.locator("article h1")).toHaveText("Private");
  expect(external).toEqual([]);
});

test("only dragging one identified PDF prepares the parser, and leaving releases it", async ({ page }) => {
  await page.goto("/playground/");
  await expect(page.locator("article h1")).toBeVisible();
  const workers = () => page.workers().filter(w => /pdf\.(worker|renderer)/.test(w.url()));
  const drag = (...types: string[]) => page.evaluate(types => {
    const dataTransfer = new DataTransfer();
    for (const type of types) dataTransfer.items.add(new File([], "unopened", { type }));
    window.dispatchEvent(new DragEvent("dragover", { dataTransfer }));
  }, types);
  await drag("text/markdown");
  await drag("application/pdf", "application/pdf");
  expect(workers()).toHaveLength(0);
  await drag("application/pdf");
  await expect.poll(() => workers().length).toBe(2);
  const prepared = workers();
  await drag("application/pdf");
  expect(workers()).toHaveLength(2);
  for (const worker of prepared) expect(workers()).toContain(worker);
  await page.evaluate(() => window.dispatchEvent(new DragEvent("dragleave")));
  await expect.poll(() => workers().length).toBe(0);
});
