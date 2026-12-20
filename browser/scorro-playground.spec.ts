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
