// An agent hands a plan over with `sidelit review` and waits (SID-101). The person writes notes on passages and gives one
// verdict; Rust assembles the text. Notes live in memory only, and closing, quitting, or the agent going gives no verdict.
import type { Page } from "@playwright/test";
import { IDEAS, PLAN, PLAN_TEXT, dragSelect, editor, expect, modeButton, tabButton, test, typeAtEnd, type Mock } from "./fixtures";

const bar = (page: Page) => page.getByRole("region", { name: "Review bar" });
const notes = (page: Page) => page.getByRole("region", { name: "Review notes" });
const actions = (page: Page) => page.getByRole("group", { name: "Ask about selection" });

async function review(mock: Mock, path = PLAN, id = "r1", from: string | null = "Claude Code") {
  await mock.queue([{ path, directory: false, source: false, stops: [], append: false, review: { id, from } }]);
}

test.afterEach(async ({ mock }) => {
  expect(await mock.documentWrites()).toEqual([]);
  // Notes never reach Notes, a checkpoint, a baseline, or the log.
  for (const cmd of ["store_review", "save_session", "store_baseline", "log_error"]) {
    expect(JSON.stringify(await mock.calls(cmd))).not.toContain("Run it once");
  }
});

test("notes on passages and on the whole document go back with the verdict", async ({ page, mock }) => {
  await review(mock);
  await expect(bar(page)).toContainText("Claude Code is waiting for your review.");
  await expect(tabButton(page, "plan.md").getByRole("img", { name: "New arrival" })).toHaveCount(0);
  const sendBack = bar(page).getByRole("button", { name: "Send back with notes" });
  await expect(sendBack).toHaveAttribute("aria-disabled", "true");
  await expect(sendBack).toHaveAccessibleDescription("Write a note first");

  await dragSelect(page, editor(page).getByText("The second paragraph explains"), 4, 300);
  await actions(page).getByRole("button", { name: "Note" }).click();
  await expect(notes(page)).toBeVisible();
  const first = notes(page).getByRole("textbox", { name: "Note 1" });
  await expect(first).toBeFocused();
  await first.fill("Run it once.");
  await expect(notes(page).locator("blockquote")).toContainText("The second paragraph");

  await notes(page).getByRole("button", { name: "Note on the whole document" }).click();
  await notes(page).getByRole("textbox", { name: "Note 2" }).fill("Add a test for the empty case.");
  await expect(notes(page).getByText("On the whole document", { exact: true })).toBeVisible();

  // The quotes stay as captured when the file changes on disk.
  await mock.changeOnDisk(PLAN, "# Plan\n\nRewritten.\n");
  await expect(notes(page).locator("blockquote")).toContainText("The second paragraph");

  await sendBack.click();
  await expect(bar(page)).toContainText("Sent back with 2 notes. Claude Code has your verdict.");
  const [sent] = await mock.calls("verdict_send");
  expect(sent.args.id).toBe("r1");
  expect(sent.args.verdict).toBe("changes");
  const sentNotes = sent.args.notes as { quote: string; note: string }[];
  expect(sentNotes).toHaveLength(2);
  expect(sentNotes[0].quote).toContain("The second paragraph");
  expect(sentNotes[0].note).toBe("Run it once.");
  expect(sentNotes[1]).toEqual({ quote: "", note: "Add a test for the empty case." });
  // One verdict: nothing more to send.
  await expect(bar(page).getByRole("button", { name: "Approve" })).toHaveCount(0);
  await bar(page).getByRole("button", { name: "Done" }).click();
  await expect(bar(page)).toHaveCount(0);
  expect(await mock.calls("verdict_send")).toHaveLength(1);
});

test("approve sends no notes, and a failed send is retried only by a click", async ({ page, mock }) => {
  await page.evaluate(() => { window.__mock.verdictError = "The verdict could not be sent. Try again."; });
  await review(mock, PLAN, "r2", null);
  await expect(bar(page)).toContainText("An agent is waiting for your review.");
  await bar(page).getByRole("button", { name: "Approve" }).click();
  await expect(bar(page)).toContainText("The verdict was not sent.");
  await page.waitForTimeout(300);
  expect(await mock.calls("verdict_send")).toHaveLength(1);
  await page.evaluate(() => { window.__mock.verdictError = null; });
  await bar(page).getByRole("button", { name: "Approve" }).click();
  await expect(bar(page)).toContainText("Approved. An agent has your verdict.");
  const calls = await mock.calls("verdict_send");
  expect(calls.map((c) => [c.args.verdict, c.args.notes])).toEqual([["approved", []], ["approved", []]]);
});

test("dismiss gives no verdict, and the agent stopping or the machine going says so", async ({ page, mock }) => {
  await review(mock, PLAN, "r3");
  await expect(bar(page).getByRole("button", { name: "Dismiss" })).toHaveAttribute("title", /no verdict and asks in its own terminal/);
  await bar(page).getByRole("button", { name: "Dismiss" }).click();
  await expect(bar(page)).toContainText("Dismissed.");
  expect((await mock.calls("verdict_dismiss")).map((c) => c.args)).toEqual([{ id: "r3", why: "dismissed" }]);
  await bar(page).getByRole("button", { name: "Done" }).click();

  await review(mock, PLAN, "r4");
  await expect(bar(page)).toContainText("is waiting");
  await mock.emit("review-ended", { id: "r4", why: "withdrawn" });
  await expect(bar(page)).toContainText("Claude Code stopped waiting. No verdict was sent.");
  expect(await mock.calls("verdict_send")).toEqual([]);
});

test("closing the tab asks once and gives no verdict", async ({ page, mock }) => {
  await review(mock, IDEAS, "r5", "Codex");
  await tabButton(page, "ideas.md").click();
  await expect(bar(page)).toContainText("Codex is waiting for your review.");
  const tab = tabButton(page, "ideas.md");
  await tab.hover();
  await page.getByRole("button", { name: "Close ideas.md" }).click();
  const dialog = page.getByRole("dialog", { name: "Close without a verdict?" });
  await expect(dialog).toContainText("Codex is waiting for your review of ideas.md.");
  // A modal dialog inside an inert element was tested in WebKitGTK: it can be hit and focused there, so the person can
  // click it in WebKit. Chromium refuses the pointer click, which is why the spec dispatches.
  await dialog.getByRole("button", { name: "Cancel" }).dispatchEvent("click");
  await expect(bar(page)).toBeVisible();
  await page.getByRole("button", { name: "Close ideas.md" }).click();
  await dialog.getByRole("button", { name: "Close Without Verdict" }).dispatchEvent("click");
  await expect(tab).toHaveCount(0);
  expect((await mock.calls("verdict_dismiss")).map((c) => c.args)).toEqual([{ id: "r5", why: "closed" }]);
});

test("a review on another machine takes notes the same way, and losing the link gives no verdict", async ({ page, mock }) => {
  const there = "remote://arthur/home/me/notes.md";
  await mock.fromHost("arthur", [{ path: there, directory: false, source: false, stops: [], append: false, review: { id: "h1", from: "Claude Code" } }]);
  await tabButton(page, "notes.md").click();
  await expect(bar(page)).toContainText("Claude Code on arthur is waiting for your review.");
  await dragSelect(page, editor(page).getByText("Notes on arthur"), 2, 120);
  // No Pi session there. Only Note is available, and Show me says why it is off.
  await expect(actions(page).getByRole("button")).toHaveText(["Note", "Show me…"]);
  const show = actions(page).getByRole("button", { name: "Show me…" });
  await expect(show).toHaveAttribute("aria-disabled", "true");
  await expect(show).toHaveAccessibleDescription("Not for a document on arthur");
  await actions(page).getByRole("button", { name: "Note" }).click();
  await notes(page).getByRole("textbox", { name: "Note 1" }).fill("Say which machine.");
  await mock.emit("review-ended", { id: "h1", why: "lost" });
  await expect(bar(page)).toContainText("The connection to arthur was lost, so Claude Code on arthur is no longer waiting. No verdict was sent.");
  await expect(notes(page).getByRole("textbox", { name: "Note 1" })).toHaveAttribute("readonly", "");
  expect(await mock.calls("verdict_send")).toEqual([]);
  expect(await mock.localCallsWithRemote()).toEqual([]);
});

test("Approve refuses an unsaved draft and a pending version and leaves notes available", async ({ page, mock }) => {
  await review(mock);
  const approve = bar(page).getByRole("button", { name: "Approve" });
  await expect(approve).toBeVisible();
  await modeButton(page, "Edit").click();
  await typeAtEnd(page, editor(page).getByText("The first paragraph"), " Mine.");
  await approve.click();
  await expect(bar(page)).toContainText("unsaved changes");
  await mock.changeOnDisk(PLAN, "# New plan\n");
  await expect(page.getByRole("region", { name: "The file differs from your draft" })).toBeVisible();
  await approve.click();
  await expect(bar(page)).toContainText("newer version");
  expect(await mock.calls("verdict_send")).toEqual([]);
  await bar(page).getByRole("button", { name: "Notes", exact: true }).click();
  await notes(page).getByRole("button", { name: "Note on the whole document" }).click();
  await notes(page).getByRole("textbox", { name: "Note 1" }).fill("Please check.");
  await bar(page).getByRole("button", { name: "Send back with notes" }).click();
  await expect(bar(page)).toContainText("Sent back with 1 note.");
});

test("Approve sends the shown hash and a changed-file refusal keeps waiting", async ({ page, mock }) => {
  await review(mock);
  await expect(bar(page)).toContainText("is waiting");
  // The file changed after arrival but the watcher has yet to report it.
  await page.evaluate(path => { window.__mock.disk[path] = "# Changed\n"; }, PLAN);
  const approve = bar(page).getByRole("button", { name: "Approve" });
  await approve.click();
  const [attempt] = await mock.waitForCall("verdict_send");
  expect(attempt.args.shownHash).toBe(await mock.hash(PLAN_TEXT));
  await expect(bar(page)).toContainText("The document changed after it was handed over, so it cannot be approved. Send it back with notes, or ask the agent to hand it over again.");
  await expect(approve).toBeEnabled();
  expect(await mock.calls("verdict_send")).toHaveLength(1);
});

test("written notes make Send back primary and explain what approval leaves out", async ({ page, mock }) => {
  await review(mock);
  const approve = bar(page).getByRole("button", { name: "Approve" });
  const back = bar(page).getByRole("button", { name: "Send back with notes" });
  await bar(page).getByRole("button", { name: "Notes", exact: true }).click();
  await notes(page).getByRole("button", { name: "Note on the whole document" }).click();
  const words = notes(page).getByRole("textbox", { name: "Note 1" });
  await words.fill("   ");
  await expect(approve).toHaveClass(/primary/);
  await words.fill("Run it once.");
  await expect(back).toHaveClass(/primary/);
  await expect(approve).not.toHaveClass(/primary/);
  await expect(approve).toHaveAttribute("title", "Notes are not sent with an approval.");
  await approve.click();
  await expect(bar(page)).toContainText("Approved.");
  expect((await mock.calls("verdict_send")).map(call => call.args.notes)).toEqual([[]]);
});

test("a host review without the original version can only go back with notes", async ({ page, mock }) => {
  const path = "remote://arthur/home/me/notes.md";
  await mock.fromHost("arthur", [{ path, directory: false, source: false, stops: [], append: false, review: { id: "remote" } }]);
  await tabButton(page, "notes.md").click();
  const approve = bar(page).getByRole("button", { name: "Approve" });
  await expect(approve).toHaveAttribute("aria-disabled", "true");
  await expect(bar(page).getByRole("status")).toContainText("Sidelit cannot verify which version was handed over");
  await approve.dispatchEvent("click");
  expect(await mock.calls("verdict_send")).toEqual([]);
  await bar(page).getByText("Notes", { exact: true }).click();
  await notes(page).getByText("Note on the whole document").click();
  await notes(page).getByRole("textbox").fill("Run it once.");
  await bar(page).getByText("Send back with notes").click();
  await expect(bar(page)).toContainText("Sent back with 1 note.");
});

test("closing during a failed send keeps the tab and the unsent note", async ({ page, mock }) => {
  await review(mock);
  await bar(page).getByText("Notes", { exact: true }).click();
  await notes(page).getByText("Note on the whole document").click();
  await notes(page).getByRole("textbox").fill("Run it once.");
  await mock.hold("verdict_send");
  await page.evaluate(() => { window.__mock.verdictError = "The verdict could not be sent. Try again."; });
  await bar(page).getByText("Send back with notes").click();
  await mock.waitForCall("verdict_send");
  await page.getByRole("button", { name: "Close plan.md" }).click();
  await mock.release("verdict_send");
  await expect(bar(page)).toContainText("The verdict was not sent.");
  await expect(notes(page).getByRole("textbox")).toHaveValue("Run it once.");
  expect(await mock.calls("close_document")).toEqual([]);
  expect(await mock.calls("verdict_dismiss")).toEqual([]);
});

test("a replacement during dismissal needs its own close confirmation", async ({ page, mock }) => {
  await review(mock);
  await expect(bar(page)).toContainText("Claude Code is waiting");
  await mock.hold("verdict_dismiss");
  const close = page.getByRole("button", { name: "Close plan.md" });
  await close.click();
  await page.getByRole("button", { name: "Close Without Verdict" }).dispatchEvent("click");
  await mock.waitForCall("verdict_dismiss");
  await review(mock, PLAN, "r2", "Codex");
  await expect(bar(page)).toContainText("Codex is waiting");
  await mock.release("verdict_dismiss");
  await close.click();
  await expect(page.getByRole("dialog")).toContainText("Codex is waiting");
  expect((await mock.calls("verdict_dismiss")).map(call => call.args.id)).toEqual(["r1"]);
  expect(await mock.calls("close_document")).toEqual([]);
});

test("withdrawal during open leaves no actionable review", async ({ page, mock }) => {
  await mock.hold("open_document");
  await review(mock, IDEAS);
  await mock.waitForCall("open_document", 2);
  await mock.emit("review-ended", { id: "r1", why: "withdrawn" });
  await mock.release("open_document");
  await tabButton(page, "ideas.md").click();
  await expect(bar(page)).toContainText("Claude Code stopped waiting.");
  await expect(bar(page).getByText("Approve")).toHaveCount(0);
});

test("closing during remote watch ends the review before its tab goes", async ({ page, mock }) => {
  const path = "remote://arthur/home/me/notes.md";
  await mock.hold("remote_watch");
  await mock.fromHost("arthur", [{ path, directory: false, source: false, stops: [], append: false, review: { id: "remote" } }]);
  await mock.waitForCall("remote_watch");
  await tabButton(page, "notes.md").click();
  await page.getByRole("button", { name: "Close notes.md" }).click();
  await page.getByRole("button", { name: "Close Without Verdict" }).dispatchEvent("click");
  await mock.waitForCall("remote_close");
  await mock.release("remote_watch");
  await mock.queue([{ path: IDEAS, directory: false, source: false, stops: [], append: false }]);
  await expect(tabButton(page, "ideas.md")).toBeVisible();
  await mock.emit("request-quit");
  await mock.waitForCall("quit");
  expect((await mock.calls("verdict_dismiss")).map(call => call.args)).toEqual([{ id: "remote", why: "closed" }]);
});
