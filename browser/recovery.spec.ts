// Recovery on by default (SID-30). `page.reload()` stands for the app being killed and started again: the mock keeps
// what recovery.rs would have on disk, and nothing in the page survives.
import { BASE, PLAN, dragSelect, editor, expect, modeButton, test, typeAtEnd } from "./fixtures";
import type { CheckpointInput } from "../src/api";
import type { Page } from "@playwright/test";

const composer = (page: Page) => page.getByRole("region", { name: "Sidelit request" });
const footer = (page: Page) => page.getByRole("region", { name: "Status" });
const NOTICE = "Recovery is on, so unsaved work comes back after a crash.";
const FIRST = "The first paragraph says what this plan is for and who reads it.";
const offer = (page: Page) => page.getByRole("dialog", { name: "Restore your last session?" });
// The startup dialog sits in the window, which stays inert until startup finishes. A modal dialog there still takes a
// real mouse click in Chromium; Playwright's own check for an inert ancestor refuses to try, so the click is forced.
async function restoreSession(page: Page) {
  await offer(page).getByRole("button", { name: "Restore session" }).click({ force: true });
  await expect(page.locator(".app")).not.toHaveAttribute("inert", "");
}

test.describe("a copy that never chose", () => {
  test.use({ config: { ...BASE, recovery: "default" } });

  test("has recovery on and says so once in the footer", async ({ page, mock }) => {
    await expect(footer(page)).toContainText(NOTICE);
    expect((await mock.calls("recovery_status"))[0].result).toMatchObject({ enabled: true, byDefault: true });
    await footer(page).getByRole("button", { name: "Dismiss the recovery notice" }).click();
    await expect(page.getByText(NOTICE)).toHaveCount(0);
    // Once the first checkpoint is written Rust can no longer tell, so the window remembers that it was said.
    await mock.waitForCall("save_session");
    await page.reload();
    await restoreSession(page);
    await expect(editor(page)).toBeVisible();
    expect((await mock.calls("recovery_status"))[0].result).toMatchObject({ enabled: true, byDefault: false });
    await expect(page.getByText(NOTICE)).toHaveCount(0);
  });

  test("the notice opens Session & Recovery, which turns it off for good", async ({ page, mock }) => {
    await footer(page).getByRole("button", { name: "Session & Recovery…" }).click();
    const dialog = page.getByRole("dialog", { name: "Session & Recovery" });
    await expect(dialog).toContainText("Recovery is on");
    await dialog.getByRole("button", { name: "Turn off and delete saved session" }).click();
    await expect(dialog).toContainText("Recovery is off");
    expect(await page.evaluate(() => window.__mock.handlers.recovery_stored({}))).toBe(false);
    await dialog.getByRole("button", { name: "Close" }).click();

    await page.reload();
    await expect(page.locator(".app")).not.toHaveAttribute("inert", "");
    await expect(editor(page)).toBeVisible();
    expect((await mock.calls("recovery_status"))[0].result).toMatchObject({ enabled: false, byDefault: false });
    await expect(page.getByText(NOTICE)).toHaveCount(0);
    // Typing writes no checkpoint.
    await modeButton(page, "Edit").click();
    await typeAtEnd(page, editor(page).getByText(FIRST), " Typed.");
    await page.waitForTimeout(800);
    expect(await mock.calls("save_session")).toEqual([]);
  });

  test("an unsaved draft and a half-written request come back after a kill, and nothing is sent", async ({ page, mock }) => {
    await modeButton(page, "Edit").click();
    await typeAtEnd(page, editor(page).getByText(FIRST), " Draft line.");
    await modeButton(page, "Read").click();
    await dragSelect(page, editor(page).getByText("The second paragraph explains"), 4, 300);
    await page.getByRole("group", { name: "Ask about selection" }).getByRole("button", { name: "Change" }).click();
    await composer(page).getByRole("textbox", { name: "Request instruction" }).fill("Make this one sent");
    // Wait for a checkpoint that holds both, as the 500 ms writer would have written before a crash.
    await expect.poll(async () => {
      const calls = await mock.calls("save_session");
      const last = calls.at(-1)?.args.session as CheckpointInput | undefined;
      return typeof last?.documents[0]?.text === "string" && last.documents[0].text.includes("Draft line.") &&
        last.unsent?.message.instruction === "Make this one sent";
    }).toBe(true);

    await page.reload();
    await expect(offer(page)).toContainText("1 open tab, including 1 unsaved draft, and a request you had not sent.");
    await restoreSession(page);

    await expect(editor(page)).toContainText("Draft line.");
    await expect(composer(page)).toBeVisible();
    await expect(composer(page).getByRole("textbox", { name: "Request instruction" })).toHaveValue("Make this one sent");
    await expect(composer(page).getByRole("group", { name: "Request intent" }).getByRole("button", { name: "Change" })).toHaveAttribute("aria-pressed", "true");
    // The capture is from the run that crashed: it is sent only once the person says so.
    const send = composer(page).getByRole("button", { name: "Send to Pi" });
    await expect(send).toBeDisabled();
    await expect(composer(page).getByRole("checkbox", { name: "Send the captured version" })).not.toBeChecked();
    expect(await mock.calls("send_feedback")).toEqual([]);
    expect(await mock.calls("store_review")).toEqual([]);
    expect(await mock.documentWrites()).toEqual([]);
    expect(await mock.disk(PLAN)).not.toContain("Draft line.");
    await composer(page).getByRole("checkbox", { name: "Send the captured version" }).check();
    await expect(send).toBeEnabled();
    // Before it goes, a checkpoint without it is written, so a crash during delivery cannot bring it back as unsent.
    await send.click();
    await mock.waitForCall("send_feedback");
    const calls = await mock.calls();
    const sent = calls.findIndex((c) => c.cmd === "send_feedback");
    const before = calls.slice(0, sent).filter((c) => c.cmd === "save_session").at(-1)?.args.session as { unsent?: unknown; documents: unknown[] };
    expect(before.documents).toHaveLength(1);
    expect(before.unsent).toBeUndefined();
  });
});

test.describe("an edit to a saved note", () => {
  const NOTE = {
    id: "note-1", source: "sidelit" as const, projectRoot: BASE.root, intent: "edit" as const, instruction: "Say who reads it first.",
    document: { path: PLAN, format: "markdown" as const, revision: 0, diskHash: "x" }, selection: { type: "text" as const, text: FIRST },
  };
  test.use({ config: { ...BASE, recovery: "default", review: { version: 1, notes: [NOTE] } } });

  test("comes back as an unsaved edit of that note, and the note itself is not changed", async ({ page, mock }) => {
    await mock.emit("menu-action", "notes");
    await page.locator(".review-panel").getByRole("button", { name: "Edit note" }).click();
    await composer(page).getByRole("textbox", { name: "Request instruction" }).fill("Say who reads it, then why.");
    await expect.poll(async () => {
      const last = (await mock.calls("save_session")).at(-1)?.args.session as { unsent?: { kind: string; message: { id: string; instruction: string } } } | undefined;
      return last?.unsent?.kind === "note" && last.unsent.message.id === "note-1" && last.unsent.message.instruction === "Say who reads it, then why.";
    }).toBe(true);

    await page.reload();
    await expect(offer(page)).toContainText("and an edit to a saved note you had not saved.");
    await restoreSession(page);
    await expect(composer(page).getByRole("textbox", { name: "Request instruction" })).toHaveValue("Say who reads it, then why.");
    await expect(composer(page).getByRole("button", { name: "Save note" })).toBeVisible();
    expect(await mock.calls("store_review")).toEqual([]);
    expect(await mock.calls("send_feedback")).toEqual([]);
  });
});

test.describe("a copy that turned recovery on and then off", () => {
  test.use({ config: { ...BASE, recovery: "on" } });

  test("stays off across a restart and never says the notice", async ({ page, mock }) => {
    await expect(page.getByText(NOTICE)).toHaveCount(0);
    await mock.emit("menu-action", "session");
    const dialog = page.getByRole("dialog", { name: "Session & Recovery" });
    await dialog.getByRole("button", { name: "Turn off and delete saved session" }).click();
    await expect(dialog).toContainText("Recovery is off");
    await dialog.getByRole("button", { name: "Close" }).click();
    await page.reload();
    await expect(page.locator(".app")).not.toHaveAttribute("inert", "");
    await expect(editor(page)).toBeVisible();
    expect((await mock.calls("recovery_status"))[0].result).toMatchObject({ enabled: false });
    await expect(page.getByText(NOTICE)).toHaveCount(0);
  });
});
