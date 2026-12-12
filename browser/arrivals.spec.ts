import { BASE, IDEAS, PLAN, dragSelect, editor, expect, modeButton, tabButton, test } from "./fixtures";

const arrival = { path: IDEAS, directory: false, source: false, stops: [], append: false };

test.describe("with no active document", () => {
  test.use({ config: { ...BASE, root: "", open: [] } });

  test("only the first arrival in a batch comes forward", async ({ page, mock }) => {
    await mock.queue([arrival, { ...arrival, path: PLAN }]);
    await expect(tabButton(page, "plan.md")).toBeVisible();
    await expect(tabButton(page, "ideas.md")).toHaveAttribute("aria-current", "page");
  });

  test("after closing the server a background tab alone does not keep the next arrival back", async ({ page, mock }) => {
    await page.route("http://localhost:3000/**", route => route.fulfill({ contentType: "text/html", body: "<p>Server page</p>" }));
    await mock.emit("menu-action", "server");
    await page.getByRole("button", { name: "Open preview" }).click();
    await mock.queue([arrival]);
    await expect(tabButton(page, "ideas.md")).toBeVisible();
    await page.getByRole("button", { name: "Close server preview" }).click();
    await mock.queue([{ ...arrival, path: PLAN }]);
    await expect(tabButton(page, "plan.md")).toHaveAttribute("aria-current", "page");
  });
});

test("an arrival leaves the selection in Edit and marks the tab until visited", async ({ page, mock }) => {
  await modeButton(page, "Edit").click();
  await dragSelect(page, editor(page).getByText("The second paragraph explains"), 4, 300);
  const selected = () => page.evaluate(() => window.getSelection()?.toString());
  const passage = await selected();
  expect(passage).toContain("second");
  await mock.queue([arrival]);
  const tab = tabButton(page, "ideas.md");
  await expect(tab).toBeVisible();
  await expect(tabButton(page, "plan.md")).toHaveAttribute("aria-current", "page");
  await expect(modeButton(page, "Edit")).toHaveAttribute("aria-pressed", "true");
  expect(await selected()).toBe(passage);
  const mark = tab.getByRole("img", { name: "New arrival" });
  await expect(mark).toBeVisible();
  await expect(page.getByRole("region", { name: "Status" })).toContainText("ideas.md arrived.");
  await tab.click();
  await expect(mark).toHaveCount(0);
});

test("a walkthrough waits for its tab and keeps appended stops", async ({ page, mock }) => {
  await mock.queue([
    { ...arrival, stops: [{ find: "things", note: "Begin here." }] },
    { ...arrival, path: PLAN, append: true, stops: [{ find: "summary" }] },
  ]);
  const tab = tabButton(page, "ideas.md");
  await expect(tab).toBeVisible();
  await expect(page.getByText("Begin here.")).toHaveCount(0);
  await tab.click();
  await expect(page.getByText("Stop 1 of 2")).toBeVisible();
  await expect(page.getByText("Begin here.")).toBeVisible();
  await page.keyboard.press("F9");
  await expect(tabButton(page, "plan.md")).toHaveAttribute("aria-current", "page");
});

test("a walkthrough for the tab already in front starts at once, with no mark", async ({ page, mock }) => {
  await mock.queue([{ ...arrival, path: PLAN, stops: [{ find: "summary", note: "Look here." }] }]);
  await expect(page.getByText("Look here.")).toBeVisible();
  const tab = tabButton(page, "plan.md");
  await expect(tab).toHaveAttribute("aria-current", "page");
  await expect(tab.getByRole("img", { name: "New arrival" })).toHaveCount(0);
});

test("a review waits on its own tab", async ({ page, mock }) => {
  await mock.queue([{ ...arrival, review: { id: "waiting" } }]);
  const tab = tabButton(page, "ideas.md");
  await expect(tab).toBeVisible();
  const bar = page.getByRole("region", { name: "Review bar" });
  await expect(bar).toHaveCount(0);
  await tab.click();
  await expect(bar).toContainText("An agent is waiting");
  expect(await mock.calls("verdict_send")).toEqual([]);
});

test("a new walkthrough replaces one whose tab has not been visited", async ({ page, mock }) => {
  await mock.queue([
    { ...arrival, stops: [{ find: "things", note: "Old stop." }] },
    { ...arrival, path: "/work/notes/docs/guide.md", stops: [{ find: "plan", note: "New stop." }] },
  ]);
  await expect(tabButton(page, "guide.md")).toBeVisible();
  await tabButton(page, "ideas.md").click();
  await expect(editor(page)).toContainText("A list of things");
  await expect(page.locator(".walk-stop")).toHaveCount(0);
  await tabButton(page, "guide.md").click();
  await expect(page.locator(".walk-stop")).toContainText("New stop.");
});

test("a request in progress stays on its passage", async ({ page, mock }) => {
  await dragSelect(page, editor(page).getByText("The second paragraph explains"));
  await page.getByRole("group", { name: "Ask about selection" }).getByRole("button", { name: "Change" }).click();
  const words = page.getByRole("textbox", { name: "Request instruction" });
  await words.fill("Keep the first sentence.");
  await mock.queue([arrival]);
  await expect(tabButton(page, "ideas.md")).toBeVisible();
  await expect(words).toBeFocused();
  await expect(words).toHaveValue("Keep the first sentence.");
  await expect(tabButton(page, "plan.md")).toHaveAttribute("aria-current", "page");
});

test("a dev-server page stays open", async ({ page, mock }) => {
  await page.route("http://localhost:3000/**", route => route.fulfill({ contentType: "text/html", body: "<p>Server page</p>" }));
  await mock.emit("menu-action", "server");
  await page.getByRole("button", { name: "Open preview" }).click();
  const preview = page.frameLocator(".preview-frame").getByText("Server page");
  await expect(preview).toBeVisible();
  await mock.queue([arrival]);
  await expect(tabButton(page, "ideas.md")).toBeVisible();
  await expect(preview).toBeVisible();
});

test("a late walkthrough stop cannot take the tab or highlight from the next stop", async ({ page, mock }) => {
  await mock.queue([{ ...arrival, path: PLAN, stops: [{ find: "first", note: "Start" }] }]);
  await mock.fromHost("arthur", [{ ...arrival, path: "remote://arthur/home/me/notes.md", stops: [{ find: "Notes" }], append: true }]);
  await mock.queue([{ ...arrival, stops: [{ find: "things" }], append: true }]);
  await expect(page.locator(".walk-stop")).toContainText("1 of 3");
  await mock.hold("remote_open");
  await page.keyboard.press("F9");
  await mock.waitForCall("remote_open");
  await page.keyboard.press("F9");
  await expect(tabButton(page, "ideas.md")).toHaveAttribute("aria-current", "page");
  await expect(page.locator(".selection-highlight i")).toBeVisible();
  await mock.release("remote_open");
  await mock.waitForCall("remote_watch");
  await expect(page.locator(".walk-stop")).toContainText("3 of 3");
  await expect(tabButton(page, "ideas.md")).toHaveAttribute("aria-current", "page");
  await expect(page.locator(".selection-highlight i")).toBeVisible();
});
