// A Pi session whose extension speaks no protocol this app can use (SID-24): nothing is sent or recorded, and the
// composer says which side to update.
import { BASE, PI, dragSelect, editor, expect, test } from "./fixtures";
import type { Page } from "@playwright/test";

const composer = (page: Page) => page.getByRole("region", { name: "Sidelit request" });

async function explain(page: Page) {
  await dragSelect(page, editor(page).getByText("The second paragraph explains"), 4, 300);
  await page.getByRole("group", { name: "Ask about selection" }).getByRole("button", { name: "Explain" }).click();
  await expect(composer(page)).toBeVisible();
}

test.describe("an older extension", () => {
  test.use({ config: { ...BASE, targets: [{ ...PI, protocolProblem: "older" }] } });
  test("is sent nothing, and the composer offers Set Up Agents", async ({ page, mock }) => {
    await explain(page);
    await expect(composer(page)).toContainText("older than this Sidelit can use, so nothing was sent");
    await expect(composer(page).getByRole("button", { name: "Send to Pi" })).toBeDisabled();
    await composer(page).getByRole("button", { name: "Set Up Agents…" }).click();
    await expect(page.getByRole("dialog", { name: "Set Up Agents" })).toBeVisible();
    expect(await mock.calls("send_feedback")).toEqual([]);
  });
});

test.describe("a newer extension", () => {
  test.use({ config: { ...BASE, targets: [{ ...PI, protocolProblem: "newer" }] } });
  test("is sent nothing, and the composer says to update Sidelit", async ({ page, mock }) => {
    await explain(page);
    await expect(composer(page)).toContainText("newer than this Sidelit can use, so nothing was sent");
    await expect(composer(page)).toContainText("Check for Updates");
    await expect(composer(page).getByRole("button", { name: "Set Up Agents…" })).toHaveCount(0);
    await expect(composer(page).getByRole("button", { name: "Send to Pi" })).toBeDisabled();
    expect(await mock.calls("send_feedback")).toEqual([]);
  });
});
