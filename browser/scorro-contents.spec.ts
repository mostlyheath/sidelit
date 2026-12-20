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
