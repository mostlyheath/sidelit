// SID-45: the request history kept across a restart, on the mocked backend in mock.ts. A request read back is shown as
// from before the restart: nothing follows it, asks for its answer, or sends it again, and its answer is text only.
import type { Page } from "@playwright/test";
import { BASE, PLAN, expect, test } from "./fixtures";
import type { SavedRequest } from "../src/request-history";

const kept = (id: string, more: Partial<SavedRequest> = {}): SavedRequest => ({
  id, intent: "explain", instruction: `Explain ${id}`, quote: { type: "text", text: `Quote of ${id}` },
  document: { path: PLAN, format: "markdown", unsaved: false, changes: false },
  target: { label: "Claude Code", route: "claude", agent: "claude" }, sent: Date.now() - 86_400_000, state: "settled", ...more,
});
const WORDS = "It is <img src=x onerror=\"window.__pwned=1\"> a plan.\nSecond line.";
const tab = (page: Page) => page.getByRole("region", { name: "Requests for current document" });

test.describe("a history from before the restart", () => {
  test.use({ config: { ...BASE, history: [
    kept("done", { answer: { state: "answered", text: WORDS, cut: true } }),
    kept("going", { state: "waiting" }),
    kept("none"),
    kept("changed", { intent: "edit", document: { path: PLAN, format: "markdown", unsaved: false, changes: true } }),
  ] } });

  test("shows each entry as it was, follows none, and draws the answer as text", async ({ page, mock }) => {
    await page.getByRole("button", { name: "Requests", exact: true }).click();
    await expect(tab(page).locator("li")).toHaveCount(4);
    await expect(tab(page)).toContainText("kept on this Mac until you clear it");
    const rows = tab(page).locator("li");
    for (let n = 0; n < 4; n++) await rows.nth(n).locator("summary").click();

    const done = rows.nth(0);
    await expect(done.getByRole("region", { name: "Claude Code’s answer" }).locator(".request-answer-text")).toHaveText(WORDS, { useInnerText: true });
    await expect(done.locator("img, script, a, textarea, input")).toHaveCount(0);
    await expect(done).toContainText("Sidelit has not checked them");
    await expect(done).toContainText("Cut at 64 KiB");
    expect(await page.evaluate(() => (window as unknown as { __pwned?: number }).__pwned)).toBeUndefined();

    await expect(rows.nth(1)).toContainText("Closed before it ended");
    await expect(rows.nth(1)).toContainText("Sidelit was closed before this turn ended, so it cannot follow it now. The answer, if any, is in the agent’s terminal.");
    await expect(rows.nth(2)).toContainText("Sidelit has no answer saved for this request.");
    await expect(rows.nth(3)).toContainText("Unsaved changes were included.");

    // Nothing to check, retry, reveal, or change-list, and nothing asked of any agent.
    for (const name of ["Check receipt", "Retry delivery", "Reveal selection", "Ask again", "Show in Rex"]) await expect(tab(page).getByRole("button", { name })).toHaveCount(0);
    await expect(tab(page).getByText("What changed")).toHaveCount(0);
    await page.waitForTimeout(4000);
    for (const cmd of ["feedback_status", "agent_answer", "claude_status", "claude_answer", "request_changes", "remote_request_changes", "send_feedback", "claude_send", "pane_send"]) expect(await mock.calls(cmd), cmd).toEqual([]);
    // What was read is not written back.
    expect(await mock.calls("store_history")).toEqual([]);
  });

  test("Clear History asks once, then clears; Cancel changes nothing", async ({ page, mock }) => {
    await page.getByRole("button", { name: "Requests", exact: true }).click();
    await tab(page).getByRole("button", { name: "Clear History…" }).click();
    const dialog = page.getByRole("dialog", { name: "Clear the request history?" });
    await expect(dialog).toContainText("A request still waiting for its turn stays in the list until it ends, and is not kept.");
    await dialog.getByRole("button", { name: "Cancel" }).click();
    expect(await mock.calls("clear_history")).toEqual([]);
    await expect(tab(page).locator("li")).toHaveCount(4);
    // The same action from the palette.
    await expect(page.locator(".app")).not.toHaveAttribute("inert", "");
    await page.keyboard.press("Control+k");
    await page.keyboard.type("Clear Request History");
    await page.keyboard.press("Enter");
    await page.getByRole("dialog", { name: "Clear the request history?" }).getByRole("button", { name: "Clear History" }).click();
    await expect.poll(async () => (await mock.calls("clear_history")).length).toBe(1);
    await expect(page.getByRole("button", { name: "Requests", exact: true })).toHaveCount(0);
  });

  test("goes nowhere else: not a checkpoint, notes, or the log", async ({ page, mock }) => {
    await page.waitForTimeout(2500);
    for (const call of await mock.calls()) {
      if (call.cmd === "load_history") continue;
      expect(JSON.stringify(call.args), call.cmd).not.toContain("Quote of done");
    }
  });
});

test.describe("a history from a newer Sidelit", () => {
  test.use({ config: { ...BASE, historyNewer: 2 } });
  test("is left alone and said in one sentence", async ({ page, mock }) => {
    await expect(page.getByRole("status").filter({ hasText: "The request history saved by a newer Sidelit was left alone" })).toHaveCount(1);
    await page.waitForTimeout(2500);
    expect(await mock.calls("store_history")).toEqual([]);
  });
});

test.describe("with nothing kept", () => {
  test("the action is off, with its reason", async ({ page }) => {
    await expect(page.locator(".app")).not.toHaveAttribute("inert", "");
    await page.keyboard.press("Control+k");
    await page.keyboard.type("Clear Request History");
    await expect(page.getByRole("option", { name: /Clear Request History/ })).toContainText("There is no request history to clear");
  });
});
