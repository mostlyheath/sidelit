import type { Page } from "@playwright/test";
import { BASE, IDEAS, PLAN, expect, tabButton, test } from "./fixtures";

const earlier = "/outside/earlier.md";
const saved = (path: string, at: number) => ({ path, updated: at, seen: { hash: "before", at } });
const reading = [saved(earlier, 1700000000000), saved(IDEAS, 1600000000000)];
const files = { ...BASE.files, [earlier]: "# Earlier\n" };
const show = (page: Page) => page.getByRole("button", { name: "Reading", exact: true }).click();
const list = (page: Page) => page.getByRole("region", { name: "New since you read it" });
const row = (page: Page, name: string) => list(page).locator(".tree-row").filter({ hasText: name });
const handoff = (path: string) => ({ path, directory: false, append: false, stops: [], source: false, handed: true });

test.describe("one Mac, no agent", () => {
  test.use({ config: { ...BASE, open: [], reading, files } });
  test("checks the granted folder alone and sends only an index for approval", async ({ page, mock }) => {
    await show(page);
    await expect(row(page, "ideas.md")).toContainText("Changed");
    await expect(row(page, "earlier.md")).toContainText("Read on");
    expect((await mock.calls("reading_changes"))[0].args).toEqual({});
    expect(await mock.calls("open_document")).toEqual([]);
    expect(await mock.calls("read_document")).toEqual([]);
    await row(page, "earlier.md").click();
    const [call] = await mock.waitForCall("open_reading");
    expect(call.args).toEqual({ index: 0 });
    await expect(tabButton(page, "earlier.md")).toHaveCount(0);
    expect(await mock.calls("remote_machines")).toEqual([]);
    expect(await mock.calls("remote_connect")).toEqual([]);
  });

  test("Forget drops a place, Clear asks once and Cancel keeps the rest", async ({ page, mock }) => {
    await show(page);
    await row(page, "earlier.md").press("ArrowRight");
    await expect(list(page).getByRole("button", { name: "Forget earlier.md" })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(list(page).locator("li")).toHaveCount(1);
    expect((await mock.waitForCall("store_reading"))[0].args.entries).toEqual([reading[1]]);
    const clear = list(page).getByRole("button", { name: "Clear List…" });
    await clear.click();
    const prompt = page.getByRole("dialog", { name: "Clear the reading list?" });
    await prompt.getByRole("button", { name: "Cancel" }).click();
    await expect(row(page, "ideas.md")).toBeVisible();
    await clear.click();
    await prompt.getByRole("button", { name: "Clear List" }).click();
    await expect(page.getByText("Documents you read or receive will appear here.")).toBeVisible();
    expect((await mock.waitForCall("store_reading", 2))[1].args.entries).toEqual([]);
    expect(await mock.documentWrites()).toEqual([]);
  });
});

test.describe("fresh launch without a folder", () => {
  test.use({ config: { root: "", files, reading, approveReading: true }, clock: true });
  test("approval opens the listed file and the change stays until it was read", async ({ page, mock }) => {
    await show(page);
    await page.clock.pauseAt(new Date(await page.evaluate(() => Date.now() + 1000)));
    await row(page, "earlier.md").click();
    await expect(tabButton(page, "earlier.md")).toBeVisible();
    await expect(row(page, "earlier.md")).toContainText("Changed");
    // Allow React to reveal the lazy editor while the page clock is paused.
    await page.clock.runFor(500);
    await expect(page.locator(".rich-editor .ProseMirror")).toBeVisible();
    await expect(row(page, "earlier.md")).toContainText("Changed");
    await page.clock.runFor(2700);
    await expect(row(page, "earlier.md")).toContainText("Read on");
    await page.getByRole("button", { name: "Close earlier.md" }).click();
    await expect(tabButton(page, "earlier.md")).toHaveCount(0);
    await mock.changeOnDisk(earlier, "A new version");
    await page.clock.runFor(1000);
    await expect(row(page, "earlier.md")).toContainText("Changed");
    expect(await mock.calls("open_document")).toEqual([]);
    expect(await mock.documentWrites()).toEqual([]);
  });
});

test.describe("local command", () => {
  test.use({ clock: true });
  test("only a foreground tab counts, and a second handoff starts its own two seconds", async ({ page, mock }) => {
    await show(page);
    await page.clock.pauseAt(new Date(await page.evaluate(() => Date.now() + 1000)));
    await mock.queue([handoff(PLAN), handoff(IDEAS)]);
    // A handoff arrives behind the tab in front; it counts only once the person brings it forward.
    await tabButton(page, "ideas.md").click();
    await expect(tabButton(page, "ideas.md")).toHaveAttribute("aria-current", "page");
    await expect(row(page, "plan.md")).toContainText("Unread");
    await expect(row(page, "ideas.md")).toContainText("Unread");
    await expect(page.locator(".rich-editor .ProseMirror")).toContainText("Ideas");
    await page.clock.runFor(2700);
    await expect(row(page, "plan.md")).toContainText("Unread");
    await expect(row(page, "ideas.md")).toContainText("Read on");
    await mock.queue([handoff(IDEAS)]);
    await expect(row(page, "ideas.md")).toContainText("Unread");
    await page.evaluate(() => {
      Object.defineProperty(document, "hasFocus", { value: () => false, configurable: true });
      window.dispatchEvent(new Event("blur"));
    });
    await page.clock.runFor(3000);
    await expect(row(page, "ideas.md")).toContainText("Unread");
    await page.evaluate(() => {
      Reflect.deleteProperty(document, "hasFocus");
      window.dispatchEvent(new Event("focus"));
    });
    await page.clock.runFor(1500);
    await expect(row(page, "ideas.md")).toContainText("Unread");
    await page.clock.runFor(700);
    await expect(row(page, "ideas.md")).toContainText("Read on");
  });
});

test.describe("another machine", () => {
  const path = "remote://arthur/home/me/overnight.md";
  const live = "remote://arthur/home/me/live.md";
  test.use({ clock: true, config: { ...BASE, storage: { remoteMachines: JSON.stringify(["arthur"]) },
    remote: { machines: ["arthur"], files: { [path]: "# Overnight\n", [live]: "# Live\n" },
      waiting: { arthur: [{ id: "a1", path, at: 1700000000, walk: false }] } },
  } });
  test("waiting and live handoffs count only in this run", async ({ page, mock }) => {
    await show(page);
    await expect(row(page, "overnight.md")).toContainText("Unread · arthur");
    expect(await mock.calls("remote_take")).toEqual([]);
    await page.clock.pauseAt(new Date(await page.evaluate(() => Date.now() + 1000)));
    await row(page, "overnight.md").click();
    expect((await mock.waitForCall("remote_take"))[0].args).toEqual({ machine: "arthur", entry: "a1" });
    const editor = page.locator(".rich-editor .ProseMirror");
    await expect(editor).toContainText("Overnight");
    await page.clock.runFor(2700);
    await expect(row(page, "overnight.md")).toContainText("Read on");
    await mock.fromHost("arthur", [{ path: live, directory: false, source: false, append: false, stops: [] }]);
    await expect(row(page, "live.md")).toContainText("Unread · arthur");
    await page.clock.runFor(2700);
    await expect(row(page, "live.md")).toContainText("Unread · arthur");
    await tabButton(page, "live.md").click();
    await expect(editor).toContainText("Live");
    await page.clock.runFor(2700);
    await expect(row(page, "live.md")).toContainText("Read on");
    expect(await mock.localCallsWithRemote()).toEqual([]);
    expect(await mock.documentWrites()).toEqual([]);
  });

  test("forgetting a waiting document leaves it on the host", async ({ page, mock }) => {
    await show(page);
    await list(page).getByRole("button", { name: "Forget overnight.md" }).click();
    await expect(row(page, "overnight.md")).toHaveCount(0);
    expect(await mock.calls("remote_take")).toEqual([]);
    expect(await mock.calls("remote_dismiss")).toEqual([]);
    expect(await mock.localCallsWithRemote()).toEqual([]);
  });
});

test.describe("private reading places", () => {
  const path = "/outside/confidentialdraft.md";
  const hash = "ab".repeat(32);
  const fingerprint = "0123456789abcdef";
  const revision = "disk:" + "cd".repeat(32);
  test.use({ config: { ...BASE, open: [], reading: [{ path, updated: 123, seen: { at: 123, hash },
    scorro: { revision, block: 44, offset: 0, fingerprint, unique: true } }] } });
  test("an earlier name and hash stay out of diagnostics, checkpoints, and the log", async ({ page, mock }) => {
    await show(page);
    await expect(row(page, "confidentialdraft.md")).toBeVisible();
    await mock.emit("menu-action", "diagnostics");
    await mock.waitForCall("copy_text");
    await page.evaluate(values => window.dispatchEvent(new ErrorEvent("error", {
      error: new Error("failure confidentialdraft.md " + values.join(" ")),
    })), [hash, fingerprint, revision]);
    await mock.waitForCall("log_error");
    for (const call of await mock.calls()) {
      const data = JSON.stringify(call.args);
      expect(data, call.cmd).not.toContain("confidentialdraft");
      expect(data, call.cmd).not.toContain(hash);
      expect(data, call.cmd).not.toContain(fingerprint);
      expect(data, call.cmd).not.toContain(revision.slice(5));
    }
  });
});

test.describe("a short earlier name", () => {
  const path = "/outside/tax.md";
  test.use({ config: { ...BASE, open: [], reading: [{ path, updated: 123, seen: { at: 123, hash: "cd".repeat(32) } }] } });
  test("stays out of the log at any length (SID-123)", async ({ page, mock }) => {
    await show(page);
    await expect(row(page, "tax.md")).toBeVisible();
    await page.evaluate(() => window.dispatchEvent(new ErrorEvent("error", { error: new Error("failure tax.md") })));
    await mock.waitForCall("log_error");
    for (const call of await mock.calls()) {
      if (call.cmd !== "log_error") continue;
      expect(JSON.stringify(call.args)).not.toContain("tax.md");
    }
  });
});

test.describe("what is not waiting to be read", () => {
  test("a local review, and a handoff whose file could not open, leave no Unread row", async ({ page, mock }) => {
    await show(page);
    await mock.queue([
      { ...handoff(IDEAS), review: { id: "r1", from: "Claude Code" } },
      handoff("/outside/gone.md"),
      handoff(PLAN),
    ]);
    await expect(row(page, "plan.md")).toContainText("Unread");
    await expect(row(page, "ideas.md")).toHaveCount(0);
    await expect(row(page, "gone.md")).toHaveCount(0);
  });
});
