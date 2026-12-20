import type { Page } from "@playwright/test";
import { BASE, PLAN, editor, expect, test, type Mock } from "./fixtures";

const paragraph = Array.from({ length: 520 }, (_, i) => "Source" + i).join(" ") + ".";
const report = "# Field notes\n\n" + paragraph + "\n\n" +
  Array.from({ length: 35 }, (_, i) => "## Stop " + i + "\n\nResearch station " + i + ".\n\n").join("");
test.use({ config: { ...BASE, files: { ...BASE.files, [PLAN]: report } } });

const reader = (page: Page) => page.getByRole("dialog", { name: "Scorro Reader" });
const button = (page: Page, name: string) => reader(page).getByRole("button", { name, exact: true });
const saved = (page: Page) => reader(page).getByRole("region", { name: "Bookmarks" });

async function open(page: Page, mock: Mock) {
  await mock.emit("menu-action", "scorro");
  await expect(page.locator("dialog .scorro-reader")).toHaveAttribute("data-state", "ready");
}

test("a bookmark retains its place inside a long paragraph after restart and a change to phone width", async ({ page, mock }) => {
  await open(page, mock);
  const body = reader(page).locator("article p").first();
  await body.evaluate(el => {
    const pane = el.closest(".sc-scroll")!;
    const rect = el.getBoundingClientRect();
    pane.scrollTop += rect.top - pane.getBoundingClientRect().top + rect.height * .57;
  });
  await button(page, "Bookmark this passage").click();
  await expect(button(page, "Remove bookmark")).toBeVisible();
  await button(page, "Close reader").click();
  await mock.waitForCall("store_annotations");
  const record = await page.evaluate(path => window.__mock.annotations[path], PLAN);
  expect(record).toMatchObject({ version: 1, bookmarks: [{ passage: { quote: expect.stringMatching(/Source\d+/) },
    offset: expect.any(Number) }] });
  expect(JSON.stringify(record)).not.toContain(PLAN);
  expect(await mock.documentWrites()).toEqual([]);
  await page.reload();
  await expect(page.locator(".app")).not.toHaveAttribute("inert", "");
  await expect(editor(page)).toBeVisible();
  await page.evaluate(({ path, record }) => { window.__mock.annotations[path] = record; }, { path: PLAN, record });
  await page.setViewportSize({ width: 390, height: 760 });
  await open(page, mock);
  await button(page, "Contents").click();
  const jump = saved(page).getByRole("button", { name: /Go to bookmark/ });
  await expect(jump).toBeInViewport();
  await jump.click();
  await expect(saved(page)).toBeHidden();
  await expect(button(page, "Remove bookmark")).toBeVisible();
  await expect.poll(() => body.evaluate(el => {
    const pane = el.closest(".sc-scroll")!;
    const rect = el.getBoundingClientRect();
    return (pane.getBoundingClientRect().top - rect.top) / rect.height;
  })).toBeCloseTo(.57, 1);
  await button(page, "Back").click();
  await expect(reader(page).getByRole("heading", { name: "Field notes" })).toBeInViewport();
  expect(await mock.calls("store_annotations")).toEqual([]);
  await button(page, "Contents").click();
  await saved(page).getByRole("button", { name: /Remove bookmark/ }).click();
  await expect(saved(page)).toHaveCount(0);
  await expect.poll(async () => (await mock.calls("store_annotations")).at(-1)?.result).toBeNull();
  expect(await mock.disk(PLAN)).toBe(report);
});

test("only verified bookmarks navigate across revisions and removing a lost one keeps the other marks", async ({ page, mock }) => {
  await open(page, mock);
  await button(page, "Contents").click();
  for (const name of ["Stop 17", "Stop 23"]) {
    await button(page, name).click();
    await expect(button(page, name)).toHaveAttribute("aria-current", "location");
    await button(page, "Bookmark this passage").click();
  }
  await button(page, "Close reader").click();
  const changed = report.replace("# Field notes", "# Field notes\n\nAn earlier discovery.").replace("Stop 23", "New title");
  await mock.changeOnDisk(PLAN, changed);
  await expect(editor(page)).toContainText("An earlier discovery.");
  await open(page, mock);
  await button(page, "Contents").click();
  await expect(saved(page).getByRole("button", { name: /Needs review.*Stop 23/ })).toBeDisabled();
  await saved(page).getByRole("button", { name: /Go to bookmark.*Stop 17/ }).click();
  await expect(reader(page).getByRole("heading", { name: "Stop 17" })).toBeInViewport();
  await expect(button(page, "Remove bookmark")).toBeVisible();
  const remove = saved(page).getByRole("button", { name: /Remove bookmark.*Stop 23/ });
  await remove.press("Enter");
  await expect(remove).toHaveCount(0);
  await expect(saved(page).getByRole("button", { name: /Remove bookmark.*Stop 17/ })).toBeFocused();
  await expect.poll(() => page.evaluate(path => window.__mock.annotations[path].bookmarks, PLAN))
    .toMatchObject([{ passage: { quote: "Stop 17" } }]);
  await button(page, "Remove bookmark").click();
  await expect.poll(async () => (await mock.calls("store_annotations")).at(-1)?.result).toBeNull();
  expect(await mock.disk(PLAN)).toBe(changed);
  expect(await mock.documentWrites()).toEqual([]);
});

test("unsupported bookmark evidence stays read-only without overwriting private data", async ({ page, mock }) => {
  const record = { version: 1, highlights: [], notes: [], bookmarks: [{ passage: { version: 2 }, offset: 0 }] };
  await page.evaluate(({ path, record }) => { window.__mock.annotations[path] = record; }, { path: PLAN, record });
  await open(page, mock);
  await expect(reader(page).getByRole("alert")).toContainText("newer version");
  await expect(button(page, "Bookmark this passage")).toBeDisabled();
  await expect(reader(page).locator("article p").first()).toContainText("Source519");
  await button(page, "Close reader").click();
  expect(await mock.calls("store_annotations")).toEqual([]);
  expect(await page.evaluate(path => window.__mock.annotations[path], PLAN)).toEqual(record);
});
