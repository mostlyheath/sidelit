import { expect, test } from "@playwright/test";
import { scorroReport } from "../bench/scorro-report";

test("reopening Contents reveals a deep section beside its page and keeps bookmarks reachable", async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 720 });
  await page.goto("/playground/");
  const reader = page.locator(".scorro-reader");
  await expect(reader).toHaveAttribute("data-state", "ready");
  await page.locator("input[type=file]").setInputFiles({
    name: "observations.md", mimeType: "text/markdown", buffer: Buffer.from(scorroReport(48)),
  });
  await expect(reader.locator(".sc-title")).toHaveText("observations.md");
  await expect(reader).toHaveAttribute("data-state", "ready");

  const toggle = reader.getByRole("button", { name: "Contents", exact: true });
  const nav = reader.getByRole("navigation", { name: "Contents" });
  const section = nav.locator(".sc-outline").getByRole("button", { name: "Observation 37", exact: true });
  const heading = reader.getByRole("heading", { name: "Observation 37", exact: true });
  await toggle.click();
  await section.click();
  await expect(section).toHaveAttribute("aria-current", "location");
  await toggle.click();
  await expect(heading).toBeInViewport();
  await reader.getByRole("button", { name: "Bookmark this passage" }).click();

  await toggle.click();
  await expect(section).toHaveAttribute("aria-current", "location");
  await expect(section).toBeInViewport({ ratio: 0.99 });
  await expect(heading).toBeInViewport();
  const saved = nav.getByRole("region", { name: "Bookmarks" });
  const bookmark = saved.getByRole("button", { name: /Go to bookmark/ });
  await expect(saved).toContainText("until you switch files or close this page");
  await expect(bookmark).toBeInViewport();
  await nav.getByRole("button", { name: "Observation 1", exact: true }).click();
  await expect(heading).not.toBeInViewport();
  await bookmark.click();
  await expect(heading).toBeInViewport();
});

test("a long outline keeps keyboard destinations while offscreen groups finish layout", async ({ page }) => {
  await page.goto("/playground/");
  const reader = page.locator(".scorro-reader");
  await expect(reader).toHaveAttribute("data-state", "ready");
  await page.evaluate(() => Object.defineProperty(navigator, "deviceMemory", { value: 8 }));
  await page.locator("input[type=file]").setInputFiles({
    name: "outline.md", mimeType: "text/markdown", buffer: Buffer.from(scorroReport(180)),
  });
  await expect(reader.locator(".sc-title")).toHaveText("outline.md");
  await reader.getByRole("button", { name: "Contents", exact: true }).click();
  const outline = reader.locator(".sc-outline");
  const first = outline.getByRole("button", { name: "Meridian observations", exact: true });
  const last = outline.getByRole("button", { name: "Sources", exact: true });
  await expect(first).toBeEnabled();
  await first.focus();
  await page.keyboard.press("End");
  await expect(last).toBeFocused();
  await expect(last).toBeInViewport();
  await expect(outline.locator(".sc-sections").last()).toHaveCSS("content-visibility", "visible");
  await expect(last).toBeInViewport();
  await page.keyboard.press("Enter");
  await expect(reader.locator('[data-anchor="sources"]')).toBeInViewport();
  await expect(reader).toHaveAttribute("data-state", "ready");
  await expect(outline.getByRole("button")).toHaveCount(362);
});
