// Requests to a Claude Code session on this Mac through its Sidelit hook (claude.rs), on the mocked backend in mock.ts.
// The picker lists each session whose folder holds the document and chooses none; nothing is typed and Rex is not
// asked; the receipts say only what the hooks showed; and the answer to an Explain shows under it as Claude Code's
// unchecked words. A document on another machine never lists this Mac's sessions.
import type { Page } from "@playwright/test";
import { BASE, PLAN, ROOT, dragSelect, editor, expect, tabButton, test, toolbar } from "./fixtures";
import type { AgentTarget } from "../src/api";

const CLAUDE: AgentTarget = { localPid: 321, id: "claude-0123456789abcdef01234567", label: "Claude Code", projectRoot: ROOT, busy: false, connected: true, route: "claude", agent: "claude", why: null, answers: true };
const WORKING: AgentTarget = { ...CLAUDE, id: "claude-working", localPid: 322, turnStartedAt: 1700000000, label: "Claude Code · 5d1e9a07", busy: true, why: "It started a turn and has not said it ended. It may be working, or asking you something in its terminal, or the turn was stopped with Esc, which Claude Code does not tell its hooks. Send when a turn in it ends, so nothing was sent." };
const ELSEWHERE: AgentTarget = { ...CLAUDE, id: "claude-elsewhere", localPid: 323, projectRoot: "/work/other" };

const composer = (page: Page) => page.getByRole("region", { name: "Sidelit request" });
const actions = (page: Page) => page.getByRole("group", { name: "Ask about selection" });
const picker = (page: Page) => composer(page).getByRole("combobox");
const state = (page: Page, text: string | RegExp) => composer(page).getByRole("status").filter({ hasText: text });
// Said when nothing listed can take the request: no agent and no route is named.
const NO_SESSION = "No agent session running in a folder that holds this document can take the request. Tools → Set Up Agents… shows what can be connected.";

async function ask(page: Page, intent: "Explain" | "Review" | "Change", words: string) {
  await dragSelect(page, editor(page).getByText(words));
  await expect(actions(page)).toBeVisible();
  await actions(page).getByRole("button", { name: intent }).click();
  await expect(composer(page)).toBeVisible();
}

// Nothing reaches Pi's bridge, a pane, or a document on disk from a request meant for Claude Code's hook.
test.afterEach(async ({ mock }) => {
  expect(await mock.localCallsWithRemote()).toEqual([]);
  expect(await mock.documentWrites()).toEqual([]);
  for (const cmd of ["send_feedback", "remote_send", "pane_send"]) expect(await mock.calls(cmd), cmd).toEqual([]);
});

test.describe("on this Mac", () => {
  test.use({ config: { ...BASE, claude: [CLAUDE, WORKING, ELSEWHERE], claudeAnswer: { state: "answered", text: "It splits the plan into steps.\n\n<b>not markup</b>", cut: false } } });

  test("the picker lists each session whose folder holds the document, and an Explain is taken, followed, and answered", async ({ page, mock }) => {
    await ask(page, "Explain", "The second paragraph explains");
    const options = await picker(page).locator("option").allTextContents();
    expect(options).toEqual(["Choose a session…", "pi · notes", "Claude Code hook · ready", expect.stringMatching(/^Claude Code · 5d1e9a07 · hook · turn open since .+$/)]);
    await expect(picker(page).locator('option[value="claude-working"]')).toHaveAttribute("title", /^\/work\/notes\nIt started a turn/);
    await expect(picker(page)).toHaveValue("");
    expect((await mock.calls("claude_targets")).map((c) => c.args)).toContainEqual({ path: PLAN, projectRoot: null });
    // A session in a turn can be chosen, and says why nothing can be sent.
    await picker(page).selectOption(WORKING.id);
    await expect(composer(page).getByRole("button", { name: "Send to Claude Code" })).toBeDisabled();
    await expect(composer(page)).toContainText("Claude Code · 5d1e9a07: It started a turn and has not said it ended.");

    await picker(page).selectOption(CLAUDE.id);
    await expect(composer(page)).toContainText("Nothing is typed.");
    await mock.hold("claude_status");
    await composer(page).getByRole("textbox", { name: "Request instruction" }).fill("Why split it?");
    await composer(page).getByRole("button", { name: "Send to Claude Code" }).click();
    await expect(state(page, "Claude Code’s hook took it")).toBeVisible();
    await expect(composer(page)).toContainText("Claude Code’s answer will show here when its turn ends.");
    await expect(toolbar(page).getByRole("button", { name: "Request. Claude Code’s hook took it" })).toBeVisible();

    const [call] = await mock.calls("claude_send");
    expect(Object.keys(call.args).sort()).toEqual(["message", "prompt", "targetId"]);
    expect(call.args.targetId).toBe(CLAUDE.id);
    const message = call.args.message as { id: string; instruction: string; document: { path: string } };
    expect(message.document.path).toBe(PLAN);
    expect(message.instruction).toBe("Explain the selected material. Answer without editing files.\n\nWhy split it?");
    const prompt = call.args.prompt as string;
    expect(prompt.startsWith(`Sidelit feedback [${message.id}]\nDocument: `)).toBe(true);
    expect(prompt).toContain("Explain the selected material. Answer without editing files.");

    await mock.release("claude_status");
    await expect(state(page, "Claude Code started a turn with it")).toBeVisible();
    await mock.settle();
    await expect(state(page, "Turn ended, not checked")).toBeVisible();
    const answer = composer(page).getByRole("region", { name: "Claude Code’s answer" });
    await expect(answer.getByRole("heading", { name: "Claude Code’s answer" })).toBeVisible();
    // Drawn from its Markdown: markup in it stays words.
    await expect(answer).toContainText("<b>not markup</b>");
    await expect(answer.locator("b")).toHaveCount(0);
    await expect(answer).toContainText("Claude Code’s words when its turn ended. Sidelit has not checked them");
    await expect(composer(page)).not.toContainText(/success|succeeded|delivered|complete/i);
    expect((await mock.calls("claude_answer")).map((c) => c.args)).toEqual([{ targetId: CLAUDE.id, id: message.id }]);
    expect(await mock.calls("agent_answer")).toEqual([]);
  });

  test("a turn that goes on after another Stop hook blocked its end shows the run's last message, and is followed until final", async ({ page, mock }) => {
    const answer = composer(page).getByRole("region", { name: "Claude Code’s answer" });
    const turn = (value: { revision: string; final: boolean; answer?: unknown }) => page.evaluate((v) => { window.__mock.claudeTurn = v as never; }, value);
    await turn({ revision: "ended.1.2", final: false, answer: { state: "answered", text: "First, a plan.", cut: false } });
    await ask(page, "Explain", "The second paragraph explains");
    await picker(page).selectOption(CLAUDE.id);
    await composer(page).getByRole("button", { name: "Send to Claude Code" }).click();
    await mock.settle();
    await expect(answer).toContainText("First, a plan.");
    const changes = (await mock.calls("request_changes")).length;
    // The same turn ended again: the answer shown is replaced, and What changed taken again.
    await turn({ revision: "ended.2.3", final: false, answer: { state: "answered", text: "Done: the plan, carried out.", cut: false } });
    await expect(answer).toContainText("Done: the plan, carried out.");
    await expect(answer).not.toContainText("First, a plan.");
    expect((await mock.calls("request_changes")).length).toBeGreaterThan(changes);
    expect((await mock.calls("claude_answer")).length).toBe(2);
    // A later turn ended: final, and no longer asked about.
    const open = (await mock.calls("claude_status")).length;
    await turn({ revision: "ended.2.3", final: true, answer: { state: "answered", text: "Done: the plan, carried out.", cut: false } });
    await expect.poll(async () => (await mock.calls("claude_status")).length).toBeGreaterThan(open);
    const settledAt = (await mock.calls("claude_status")).length;
    await page.waitForTimeout(4000);
    expect((await mock.calls("claude_status")).length).toBe(settledAt);
    expect((await mock.calls("claude_answer")).length).toBe(2);
  });

  test("the answer is asked for once more when the same turn ended again while the first answer was on its way", async ({ page, mock }) => {
    const answer = composer(page).getByRole("region", { name: "Claude Code’s answer" });
    const turn = (value: { revision: string; final: boolean; answer?: unknown }) => page.evaluate((v) => { window.__mock.claudeTurn = v as never; }, value);
    await turn({ revision: "ended.1.2", final: false, answer: { state: "answered", text: "First, a plan.", cut: false } });
    await ask(page, "Explain", "The second paragraph explains");
    await picker(page).selectOption(CLAUDE.id);
    await composer(page).getByRole("button", { name: "Send to Claude Code" }).click();
    await mock.hold("claude_answer");
    await mock.settle();
    await mock.waitForCall("claude_answer");
    // The same turn ended again while that reply is held: the window hears of it, and has not asked twice.
    const changes = (await mock.calls("request_changes")).length;
    await turn({ revision: "ended.2.3", final: false, answer: { state: "answered", text: "First, a plan.", cut: false } });
    await expect.poll(async () => (await mock.calls("request_changes")).filter((c) => c.result !== undefined).length).toBeGreaterThan(changes);
    await page.waitForTimeout(200);
    expect((await mock.calls("claude_answer")).length).toBe(1);
    // The first reply comes, with the earlier message; the question asked meanwhile goes out now, once.
    await page.evaluate(() => { window.__mock.release("claude_answer"); window.__mock.hold("claude_answer"); });
    await mock.waitForCall("claude_answer", 2);
    await expect(answer).toContainText("First, a plan.");
    await turn({ revision: "ended.2.3", final: false, answer: { state: "answered", text: "Done: the plan, carried out.", cut: false } });
    await mock.release("claude_answer");
    await expect(answer).toContainText("Done: the plan, carried out.");
    await expect(answer).not.toContainText("First, a plan.");
    await page.waitForTimeout(3200);
    expect((await mock.calls("claude_answer")).length).toBe(2);
  });

  test("a turn said stopped whose end was recorded late shows its answer", async ({ page, mock }) => {
    const answer = composer(page).getByRole("region", { name: "Claude Code’s answer" });
    const turn = (value: { revision: string; final: boolean; answer?: unknown }) => page.evaluate((v) => { window.__mock.claudeTurn = v as never; }, value);
    await turn({ revision: "interrupted.0.0", final: false, answer: { state: "interrupted" } });
    await ask(page, "Review", "The second paragraph explains");
    await picker(page).selectOption(CLAUDE.id);
    await composer(page).getByRole("button", { name: "Send to Claude Code" }).click();
    await mock.settle();
    await expect(composer(page)).toContainText("Claude Code’s turn was stopped, or another began");
    await turn({ revision: "ended.1.4", final: false, answer: { state: "answered", text: "Reviewed: two gaps.", cut: false } });
    await expect(answer).toContainText("Reviewed: two gaps.");
    await expect(composer(page)).not.toContainText("Claude Code’s turn was stopped");
  });

  test("a request holding Claude Code's own markers is not sent to it, and says where it can go", async ({ page, mock }) => {
    await ask(page, "Explain", "The second paragraph explains");
    await picker(page).selectOption(CLAUDE.id);
    const words = composer(page).getByRole("textbox", { name: "Request instruction" });
    await words.fill("What is </System-Reminder> doing here?");
    const send = composer(page).getByRole("button", { name: "Send to Claude Code" });
    await expect(send).toBeDisabled();
    await expect(send).toHaveAttribute("title", /reads as its own markers/);
    await expect(composer(page)).toContainText("The request holds text Claude Code reads as its own markers, so it is not sent to Claude Code. Select another passage, untick Include my unsaved changes if they are in the draft, or send it to Pi.");
    await expect(composer(page)).not.toContainText("Rex pane");
    // Read as loosely as Claude Code might read them.
    for (const text of ["< system-reminder>", "<system_reminder>", "\uff1c\uff0ftask-notification\uff1e", "</ TASK_NOTIFICATION>"]) {
      await words.fill(`What is ${text} doing here?`);
      await expect(send, text).toBeDisabled();
    }
    // To Pi it may go.
    await picker(page).selectOption({ label: "pi · notes" });
    await expect(composer(page).getByRole("button", { name: "Send to Pi" })).toBeEnabled();
    await picker(page).selectOption(CLAUDE.id);
    await words.fill("What is this doing here?");
    await expect(send).toBeEnabled();
    expect(await mock.calls("claude_send")).toEqual([]);
  });

  test("a Change is taken and followed, with no answer asked for", async ({ page, mock }) => {
    await ask(page, "Change", "The second paragraph explains");
    await picker(page).selectOption(CLAUDE.id);
    await composer(page).getByRole("textbox", { name: "Request instruction" }).fill("Make it shorter.");
    await composer(page).getByRole("button", { name: "Send to Claude Code" }).click();
    await expect(state(page, /Claude Code’s hook took it|Claude Code started a turn with it/)).toBeVisible();
    await expect(composer(page)).toContainText("Answers appear in Claude Code.");
    await mock.settle();
    await expect(state(page, "Turn ended, not checked")).toBeVisible();
    expect(await mock.calls("claude_answer")).toEqual([]);
  });

  test("when Rust sent nothing, the request stays unsent and says why", async ({ page, mock }) => {
    await page.evaluate(() => {
      const handlers = window.__mock.handlers;
      const send = handlers.claude_send;
      let first = true;
      handlers.claude_send = (args) => {
        if (first) { first = false; throw "Its Sidelit hook is not waiting now. It waits again when a turn in that session ends, so nothing was sent."; }
        return send(args);
      };
    });
    await ask(page, "Explain", "The second paragraph explains");
    await picker(page).selectOption(CLAUDE.id);
    await composer(page).getByRole("button", { name: "Send to Claude Code" }).click();
    await expect(composer(page)).toContainText("Its Sidelit hook is not waiting now.");
    await expect(toolbar(page).getByRole("button", { name: /Request\. (Delivery|May have)/ })).toHaveCount(0);
    // The next look at the request, at most a second and a half away, would say a turn started with it.
    await mock.hold("claude_status");
    await composer(page).getByRole("button", { name: "Send to Claude Code" }).click();
    await expect(state(page, "Claude Code’s hook took it")).toBeVisible();
    expect((await mock.calls("claude_send")).length).toBe(2);
  });

  test("a request the hook may have taken is never sent again", async ({ page, mock }) => {
    await page.evaluate(() => {
      window.__mock.handlers.claude_send = () => { throw "Sidelit could not confirm that Claude Code's hook took the request. It may have, so it is not sent again: check the receipt, or look in Claude Code."; };
    });
    await ask(page, "Explain", "The second paragraph explains");
    await picker(page).selectOption(CLAUDE.id);
    await composer(page).getByRole("button", { name: "Send to Claude Code" }).click();
    await expect(composer(page).getByText("May have reached Claude Code", { exact: true })).toBeVisible();
    await expect(composer(page).getByRole("button", { name: "Retry delivery" })).toHaveCount(0);
    await expect(composer(page).getByRole("button", { name: "Check receipt" })).toBeVisible();
    await page.keyboard.press("Meta+Enter");
    expect(await mock.calls("claude_send")).toHaveLength(1);
  });
});

test.describe("a hook appears for the chosen Claude Code pane", () => {
  const pane: AgentTarget = { ...CLAUDE, route: "pane", id: "pane-1", answers: false };
  test.use({ config: { ...BASE, panes: [pane] } });

  test("Refresh keeps the pane the person chose, listed and chosen, so the route never changes under them", async ({ page }) => {
    await ask(page, "Explain", "The second paragraph explains");
    await picker(page).selectOption(pane.id);
    await page.evaluate(hook => { window.__mock.claude.push(hook); }, CLAUDE);
    await composer(page).getByRole("button", { name: "Refresh sessions" }).click();
    await expect(picker(page).locator("option")).toHaveCount(4);
    await expect(picker(page)).toHaveValue(pane.id);
  });

  test("a new request lists that Claude Code once, through its hook, when the hook can take it", async ({ page }) => {
    await page.evaluate(hook => { window.__mock.claude.push(hook); }, CLAUDE);
    await ask(page, "Explain", "The second paragraph explains");
    await expect(picker(page).locator("option")).toHaveText(["Choose a session…", "pi · notes", "Claude Code hook · ready"]);
  });
});

// SID-42: someone who uses only Claude Code reads nothing of Pi in a request, from opening it to its turn's end.
test.describe("with only a Claude Code session listed", () => {
  test.use({ config: { ...BASE, targets: [], claude: [{ ...CLAUDE, turnStartedAt: 1700000000 }], claudeAnswer: { state: "answered", text: "Two gaps: no owner, no date.", cut: false } } });

  test("the composer never says Pi, from opening to the sent request", async ({ page, mock }) => {
    // Every text the composer shows or names itself by, read on each change of the page from before it opens.
    await page.evaluate(() => {
      const seen: string[] = [];
      (window as unknown as { piSeen: string[] }).piSeen = seen;
      const look = () => {
        const panel = document.querySelector<HTMLElement>('section[aria-label="Sidelit request"]');
        if (!panel || panel.hidden) return;
        const said = [panel.textContent ?? "", ...[panel, ...panel.querySelectorAll("*")].flatMap((el) => ["title", "aria-label", "aria-description", "placeholder", "data-note"].map((name) => el.getAttribute(name) ?? ""))];
        for (const text of said) if (/\bPi\b/.test(text) && !seen.includes(text)) seen.push(text);
      };
      new MutationObserver(look).observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true });
    });
    const seen = () => page.evaluate(() => (window as unknown as { piSeen: string[] }).piSeen);

    // While the list is on its way nothing is chosen and the button reads Send. It names Claude Code once the list
    // arrives, at the same place and width, so More beside it does not move.
    await mock.hold("claude_targets");
    await ask(page, "Review", "The second paragraph explains");
    const send = composer(page).locator(".feedback-footer > button.primary");
    const more = composer(page).getByRole("button", { name: "More" });
    await expect(send).toHaveText("Send");
    await expect(send).toBeDisabled();
    const across = async () => [await send.boundingBox(), await more.boundingBox()].map((box) => [box!.x, box!.width]);
    const before = await across();
    await mock.release("claude_targets");
    await expect(send).toHaveText("Send to Claude Code");
    expect(await across()).toEqual(before);
    // The one session that can take it is chosen, as a line; the picker, opened, is labelled To.
    await composer(page).getByRole("button", { name: /^to Claude Code hook · last turn started .+/ }).click();
    await expect(composer(page).getByRole("combobox", { name: "To" })).toHaveValue(CLAUDE.id);
    await expect(composer(page).getByRole("button", { name: "Refresh sessions" })).toBeVisible();
    await expect(composer(page).getByRole("textbox", { name: "Request instruction" })).toHaveAttribute("placeholder", "What should the agent look for? (optional)");
    await composer(page).getByRole("button", { name: "More" }).click();
    await expect(page.getByRole("menuitem", { name: "Save as note" })).toHaveAttribute("title", "Save as note keeps this on this computer until you remove it. It sends nothing.");
    await expect(page.getByRole("menuitem", { name: "Save as note" })).toHaveAttribute("data-note", "Kept on this computer. Nothing is sent.");
    await page.keyboard.press("Escape");
    expect(await seen()).toEqual([]);

    await mock.hold("claude_status");
    await composer(page).getByRole("button", { name: "Send to Claude Code" }).click();
    await expect(state(page, "Claude Code’s hook took it")).toBeVisible();
    await mock.release("claude_status");
    await expect(state(page, "Claude Code started a turn with it")).toBeVisible();
    await mock.settle();
    await expect(state(page, "Turn ended, not checked")).toBeVisible();
    await expect(composer(page).getByText("Turn ended, not checked")).toHaveAttribute("title", /^The agent’s turn ended\. Sidelit has not checked whether the request succeeded\./);
    await expect(composer(page).getByRole("region", { name: "Claude Code’s answer" })).toContainText("Two gaps: no owner, no date.");
    await expect(composer(page)).not.toContainText(/\bPi\b/);
    expect(await seen()).toEqual([]);
    // The toolbar's button for this request does not say it either.
    await expect(toolbar(page).getByRole("button", { name: /^Request/ })).not.toHaveAccessibleName(/\bPi\b/);
    expect((await mock.calls("claude_send")).length).toBe(1);
  });
});

// Someone who never turned requests on hears nothing of them, whatever is in the temporary folder; someone who did
// learns why no session is there.
test.describe("with Sidelit's folder for requests unusable", () => {
  test.use({ config: { ...BASE, targets: [], claude: [CLAUDE], claudeFolder: "unusable" } });

  test("with requests off, the composer says nothing of Claude Code", async ({ page, mock }) => {
    await ask(page, "Explain", "The second paragraph explains");
    // The sentence names no agent and no route; it points at Set Up Agents, which shows what can be connected.
    await expect(composer(page).getByText(NO_SESSION)).toBeVisible();
    await expect(composer(page)).not.toContainText(/Claude Code|hook|folder for requests|claude-requests|\bPi\b|doctor/);
    await expect(composer(page).getByRole("button", { name: "Send", exact: true })).toBeDisabled();
    await expect(composer(page).getByRole("combobox")).toHaveCount(0);
    expect((await mock.calls("claude_targets")).length).toBeGreaterThan(0);
  });

  test.describe("with requests on", () => {
    test.use({ config: { ...BASE, targets: [], claude: [CLAUDE], claudeFolder: "unusable", setup: { claude: true, requests: { state: "current" } } } });

    test("the composer says why no session can take a request, and the notice is no destination", async ({ page, mock }) => {
      await ask(page, "Explain", "The second paragraph explains");
      await expect(composer(page)).toContainText("Claude Code requests: Sidelit's folder for requests to Claude Code is not a private folder of yours");
      await expect(composer(page).getByText(NO_SESSION)).toBeVisible();
      await expect(composer(page).getByRole("button", { name: "Send", exact: true })).toBeDisabled();
      expect(await mock.calls("claude_send")).toEqual([]);
    });
  });

  test.describe("with requests on and no private temporary folder", () => {
    test.use({ config: { ...BASE, claude: [CLAUDE], claudeFolder: "missing", setup: { claude: true, requests: { state: "current" } } } });

    test("its own words, and Pi's lookup failing is still said", async ({ page }) => {
      await page.evaluate(() => { window.__mock.handlers.agent_targets = () => { throw "Pi's registry could not be read."; }; });
      await ask(page, "Explain", "The second paragraph explains");
      await expect(composer(page)).toContainText("Pi's registry could not be read");
      await expect(composer(page)).toContainText("Claude Code requests: Sidelit could not find a private temporary folder for Claude Code requests.");
      await expect(composer(page)).not.toContainText("Remove it");
    });
  });
});

test.describe("for a document on another machine", () => {
  const NOTES = "remote://arthur/home/me/notes.md";
  test.use({ config: { ...BASE, claude: [{ ...CLAUDE, projectRoot: "/" }], remote: { machines: ["arthur"], files: { [NOTES]: "# Notes on arthur\n\nFirst finding, written overnight.\n" }, panes: { arthur: [{ ...CLAUDE, id: "pane-arthur", route: "pane", projectRoot: "/home/me" }] } } } });

  test("this Mac's Claude Code sessions are never asked about it", async ({ page, mock }) => {
    await mock.fromHost("arthur", [{ path: NOTES, directory: false, source: false, stops: [], append: false }]);
    await tabButton(page, "notes.md").click();
    await expect(tabButton(page, "notes.md")).toHaveAttribute("aria-current", "page");
    await ask(page, "Explain", "First finding, written overnight.");
    await expect(picker(page).locator("option", { hasText: "Claude Code hook" })).toHaveCount(0);
    expect(await mock.calls("claude_targets")).toEqual([]);
  });
});
