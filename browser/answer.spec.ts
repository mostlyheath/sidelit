// Pi's answer to an Explain or Review, shown under its request once Pi's turn ends (SID-46), on the mocked backend in
// mock.ts. It is one reply to one request, read only: nothing in it takes input, and nothing of it is written to disk,
// to a recovery checkpoint, to notes, or to the error log. An extension from before answers, a Change, and a pane keep
// what they said before.
import type { Locator, Page } from "@playwright/test";
import { BASE, PI, ROOT, dragSelect, editor, expect, test, type Mock } from "./fixtures";
import type { AgentTarget, AgentAnswer } from "../src/api";
import type { SavedRequest } from "../src/request-history";

const composer = (page: Page) => page.getByRole("region", { name: "Sidelit request" });
const actions = (page: Page) => page.getByRole("group", { name: "Ask about selection" });
const answer = (page: Page) => composer(page).getByRole("region", { name: "Pi’s answer" });
const GIVES: AgentTarget = { ...PI, answers: true };
// Agent text is untrusted: its Markdown is drawn, and markup in it must stay text.
const TEXT = "The split is by person, not by task.\n\nThat means <img src=x onerror=\"window.__pwned=1\"> each owner\n  - writes one part\n  - reviews another\n\n**Bold** is drawn bold, and `code` as code.";
const DRAWN = "The split is by person, not by task.\n\nThat means <img src=x onerror=\"window.__pwned=1\"> each owner\n\nwrites one part\nreviews another\n\nBold is drawn bold, and code as code.";
async function drawnAsMarkdown(text: Locator) {
  await expect(text.locator("p").first()).toHaveText("The split is by person, not by task.");
  await expect(text.locator("li")).toHaveText(["writes one part", "reviews another"]);
  await expect(text.locator("strong")).toHaveText("Bold");
  await expect(text.locator("code")).toHaveText("code");
  // Markup in it is words on the page.
  await expect(text).toContainText('That means <img src=x onerror="window.__pwned=1"> each owner');
  expect((await text.innerText()).replace(/\n+/g, "\n")).toBe(DRAWN.replace(/\n+/g, "\n"));
}
const ANSWERED: AgentAnswer = { state: "answered", text: TEXT, cut: false };

async function ask(page: Page, intent: "Explain" | "Review" | "Change", instruction = "") {
  await dragSelect(page, editor(page).getByText("The second paragraph explains"), 4, 300);
  await expect(actions(page)).toBeVisible();
  await actions(page).getByRole("button", { name: intent }).click();
  await expect(composer(page)).toBeVisible();
  if (instruction) await composer(page).getByRole("textbox", { name: "Request instruction" }).fill(instruction);
}

async function sendAndSettle(page: Page, mock: Mock, label = "Send to Pi") {
  await composer(page).getByRole("button", { name: label }).click();
  // Sent and followed, at whichever state the next look has reached: for a pane as for Pi, there are two.
  await expect(composer(page).getByRole("status").filter({ hasText: /Pi is working on it|Received|Queued|Typed into the pane|A turn started in the pane/ })).toBeVisible();
  await mock.settle();
  await expect(composer(page).getByRole("status").filter({ hasText: "Turn ended, not checked" })).toBeVisible();
}

/** Every argument the app passed to Rust, as text: where the answer must never go but the answer's own command. */
async function sentAnywhere(mock: Mock, except: string[]) {
  return (await mock.calls()).filter((call) => !except.includes(call.cmd)).map((call) => JSON.stringify(call.args)).join("\n");
}

test.describe("from a session whose extension gives answers", () => {
  test.use({ config: { ...BASE, targets: [GIVES], answer: ANSWERED, recovery: "on" } });

  test("the answer shows under the settled request, as text, read only, and goes nowhere else", async ({ page, mock }) => {
    await ask(page, "Explain", "Why split it this way?");
    await composer(page).getByRole("button", { name: "Send to Pi" }).click();
    // Until the turn ends, the panel says where the answer will be, and nothing is asked.
    await expect(composer(page)).toContainText("Pi’s answer will show here when its turn ends.");
    expect(await mock.calls("agent_answer")).toEqual([]);
    await mock.settle();
    await expect(answer(page)).toBeVisible();
    const [sent] = await mock.calls("send_feedback");
    const [call] = await mock.calls("agent_answer");
    // Only the session Rust listed and the request's id.
    expect(call.args).toEqual({ targetId: PI.id, id: (sent.args.message as { id: string }).id });

    // Its Markdown drawn, every word there; markup in it is text, and nothing in the answer takes input.
    const text = answer(page).locator(".request-answer-text");
    await drawnAsMarkdown(text);
    await expect(answer(page).getByRole("heading", { name: "Pi’s answer" })).toBeVisible();
    await expect(answer(page).locator("img, script, a, [onerror], [style*='url']")).toHaveCount(0);
    await expect(answer(page).locator("input, textarea, select, [contenteditable]:not([contenteditable='false'])")).toHaveCount(0);
    await expect(answer(page).getByRole("textbox")).toHaveCount(0);
    expect(await answer(page).getByRole("button").allTextContents()).toEqual(["Copy"]);
    expect(await page.evaluate(() => (window as unknown as { __pwned?: number }).__pwned)).toBeUndefined();
    // Not a conversation, and not a check.
    await expect(answer(page)).toContainText("Sidelit has not checked them");
    await expect(answer(page)).toContainText("To ask more, start a new request.");
    await expect(composer(page)).not.toContainText(/Reply|Answer back|Follow up/i);
    await expect(composer(page)).not.toContainText(/success|succeeded|correct/i);
    // The passage it is about is one click away.
    await expect(composer(page).getByRole("button", { name: "Reveal selection" })).toBeVisible();

    // Selectable: a triple click selects a line of it, and it can be copied whole.
    expect(await text.evaluate((el) => getComputedStyle(el).userSelect)).not.toBe("none");
    await text.click({ clickCount: 3 });
    const selected = await page.evaluate(() => window.getSelection()!.toString().trim());
    expect(selected.length).toBeGreaterThan(3);
    expect(DRAWN).toContain(selected);

    // The Requests tab shows the same answer under the request.
    await page.getByRole("button", { name: "Requests", exact: true }).click();
    const history = page.getByRole("region", { name: "Requests for current document" });
    await history.locator("summary").first().click();
    await drawnAsMarkdown(history.getByRole("region", { name: "Pi’s answer" }).locator(".request-answer-text"));

    // Asked once; nothing of it written to a document, a checkpoint, notes, or the log.
    await page.waitForTimeout(2000);
    expect(await mock.calls("agent_answer")).toHaveLength(1);
    expect(await mock.documentWrites()).toEqual([]);
    expect(await mock.calls("save_session")).not.toEqual([]);
    const elsewhere = await sentAnywhere(mock, ["agent_answer", "store_history"]);
    for (const words of ["The split is by person", "reviews another", "Bold** is"]) expect(elsewhere).not.toContain(words);
    // It is kept with the request in the history on this Mac (SID-45), and only there.
    const kept = async () => ((await mock.calls("store_history")).at(-1)?.args as { entries: SavedRequest[] } | undefined)?.entries[0];
    await expect.poll(async () => (await kept())?.answer?.text).toBe(TEXT);
    expect(await kept()).toMatchObject({ intent: "explain", state: "settled" });
  });

  test("an answer from a turn that was stopped says so", async ({ page, mock }) => {
    await page.evaluate(() => { (window.__mock.handlers as Record<string, unknown>).agent_answer = () => ({ state: "answered", text: "It looks fine, except", stopped: true }); });
    await ask(page, "Review");
    await sendAndSettle(page, mock);
    await expect(answer(page)).toContainText("It looks fine, except");
    await expect(answer(page)).toContainText("Pi’s turn stopped before it finished. This is the last thing it said.");
  });

  test("a cut answer says so and that the whole answer is in Pi", async ({ page, mock }) => {
    await page.evaluate(() => { (window.__mock.handlers as Record<string, unknown>).agent_answer = () => ({ state: "answered", text: "Long answer, cut here", cut: true }); });
    await ask(page, "Review");
    await sendAndSettle(page, mock);
    await expect(answer(page)).toContainText("Long answer, cut here");
    await expect(answer(page)).toContainText("Cut at 64 KiB. The whole answer is in Pi.");
  });

  test("an answer that is not ready yet can be asked for again, only by the person", async ({ page, mock }) => {
    await page.evaluate(() => {
      let asked = 0;
      (window.__mock.handlers as Record<string, unknown>).agent_answer = () => (++asked === 1 ? { state: "waiting" } : { state: "answered", text: "Now it is here." });
    });
    await ask(page, "Explain");
    await sendAndSettle(page, mock);
    await expect(composer(page)).toContainText("Pi’s answer is not ready yet.");
    await page.waitForTimeout(2000);
    expect(await mock.calls("agent_answer")).toHaveLength(1);
    await composer(page).getByRole("button", { name: "Ask again" }).click();
    await expect(answer(page)).toContainText("Now it is here.");
    expect(await mock.calls("agent_answer")).toHaveLength(2);
  });

  test("a Change has no answer to show, and none is asked for", async ({ page, mock }) => {
    await ask(page, "Change", "Make this one sentence.");
    await sendAndSettle(page, mock);
    await expect(composer(page)).toContainText("Answers appear in Pi.");
    await expect(answer(page)).toHaveCount(0);
    expect(await mock.calls("agent_answer")).toEqual([]);
  });
});

test.describe("from a session whose extension is from before answers", () => {
  test.use({ config: { ...BASE, targets: [PI], answer: ANSWERED } });

  test("an Explain says what it said before, with no answer and no error", async ({ page, mock }) => {
    await ask(page, "Explain");
    await composer(page).getByRole("button", { name: "Send to Pi" }).click();
    await expect(composer(page)).toContainText("Answers appear in Pi.");
    await mock.settle();
    await expect(composer(page).getByRole("status").filter({ hasText: "Turn ended, not checked" })).toBeVisible();
    await expect(composer(page)).toContainText("Answers appear in Pi.");
    await expect(answer(page)).toHaveCount(0);
    await expect(composer(page).getByRole("alert")).toHaveCount(0);
    await expect(composer(page)).not.toContainText("could not get");
  });
});

test.describe("from a Rex pane", () => {
  const CLAUDE: AgentTarget = { id: "pane-claude", label: "Claude Code", projectRoot: ROOT, busy: false, connected: true, route: "pane", agent: "claude", why: null, answers: true };
  // Pi beside it gives answers, so only the route keeps one from being asked for.
  test.use({ config: { ...BASE, targets: [GIVES], panes: [CLAUDE], answer: ANSWERED } });

  test("a request typed into a pane never shows an answer, and none is asked for", async ({ page, mock }) => {
    await ask(page, "Explain");
    await composer(page).getByRole("combobox").selectOption({ label: "Claude Code · Rex pane" });
    await sendAndSettle(page, mock, "Send to Claude Code");
    await expect(composer(page)).toContainText("Answers appear in the pane. Rex cannot tie a turn there to this request.");
    await expect(answer(page)).toHaveCount(0);
    for (const cmd of ["agent_answer", "remote_answer"]) expect(await mock.calls(cmd), cmd).toEqual([]);
    expect(await mock.documentWrites()).toEqual([]);
  });
});
