// Requests typed into Claude Code or Codex in a Rex pane (panes.rs), on the mocked backend in mock.ts. The picker lists
// each pane by its program and folder and never chooses one for the person; the composer, the toolbar, and the Requests
// panel say only what Rex shows; a request that may already be in the pane is typed again only on the person's word;
// and a document here goes only to this Mac's panes, one there only to that machine's.
import type { Page } from "@playwright/test";
import { BASE, PI, PLAN, ROOT, dragSelect, editor, expect, tabButton, test, toolbar, type Mock } from "./fixtures";
import type { AgentTarget } from "../src/api";

const CLAUDE: AgentTarget = { id: "pane-claude", label: "Claude Code", projectRoot: ROOT, busy: false, connected: true, route: "pane", agent: "claude", why: null };
const CODEX_BUSY: AgentTarget = { id: "pane-codex", label: "Codex", projectRoot: ROOT, busy: true, connected: true, route: "pane", agent: "codex", why: "It is working on a turn, so nothing was typed. Wait for it to finish." };
const AIDER: AgentTarget = { id: "pane-aider", label: "aider", projectRoot: ROOT, busy: false, connected: false, route: "pane", agent: "other", why: "Sidelit can type only into Claude Code and Codex, whose input it can read, so nothing was typed. Copy as prompt works for any agent." };
const ELSEWHERE: AgentTarget = { ...CLAUDE, id: "pane-elsewhere", projectRoot: "/work/other" };
const NOTES = "remote://arthur/home/me/notes.md";
const THERE: AgentTarget = { ...CLAUDE, id: "pane-arthur", label: "Claude Code", projectRoot: "/home/me" };

const composer = (page: Page) => page.getByRole("region", { name: "Sidelit request" });
const actions = (page: Page) => page.getByRole("group", { name: "Ask about selection" });
const picker = (page: Page) => composer(page).getByRole("combobox");
const state = (page: Page, text: string | RegExp) => composer(page).getByRole("status").filter({ hasText: text });

async function ask(page: Page, intent: "Explain" | "Review" | "Change", words: string) {
  await dragSelect(page, editor(page).getByText(words));
  await expect(actions(page)).toBeVisible();
  await actions(page).getByRole("button", { name: intent }).click();
  await expect(composer(page)).toBeVisible();
}

async function choose(page: Page, label: string) {
  await expect(picker(page)).toBeVisible();
  await picker(page).selectOption({ label });
}

// Nothing reaches Pi's bridge or a document on disk from a request meant for a pane.
test.afterEach(async ({ mock }) => {
  expect(await mock.localCallsWithRemote()).toEqual([]);
  expect(await mock.documentWrites()).toEqual([]);
  for (const cmd of ["send_feedback", "remote_send"]) expect(await mock.calls(cmd), cmd).toEqual([]);
});

test.describe("on this Mac", () => {
  test.use({ config: { ...BASE, panes: [CLAUDE, CODEX_BUSY, AIDER, ELSEWHERE] } });

  test("the picker lists each pane by program and folder, chooses none, and the request is typed, then followed", async ({ page, mock }) => {
    await ask(page, "Explain", "The second paragraph explains");
    // Pi and three panes whose folder holds the document; not the pane in another folder. Nothing is chosen.
    const options = await picker(page).locator("option").allTextContents();
    expect(options).toEqual(["Choose a session…", "pi · notes", "Claude Code · Rex pane", "Codex · Rex pane · working", "aider · Rex pane · cannot type here"]);
    await expect(picker(page)).toHaveValue("");
    await expect(composer(page).getByRole("button", { name: "Send", exact: true })).toBeDisabled();
    expect((await mock.calls("pane_targets")).map((c) => c.args)).toContainEqual({ path: PLAN, projectRoot: null });
    // An agent other than Claude Code or Codex is listed but cannot be chosen.
    await expect(picker(page).locator("option", { hasText: "aider" })).toBeDisabled();
    // A busy pane can be chosen, and says why nothing can be typed.
    await choose(page, "Codex · Rex pane · working");
    await expect(composer(page).getByRole("button", { name: "Send to Codex" })).toBeDisabled();
    await expect(composer(page)).toContainText("Codex: It is working on a turn.");

    await choose(page, "Claude Code · Rex pane");
    await expect(composer(page)).toContainText("Sidelit pastes the request into the Claude Code pane and presses Enter, only while it is idle with nothing typed.");
    await mock.hold("pane_status");
    await composer(page).getByRole("textbox", { name: "Request instruction" }).fill("Why split it?");
    await composer(page).getByRole("button", { name: "Send to Claude Code" }).click();
    await expect(state(page, "Typed into the pane")).toBeVisible();
    await expect(composer(page)).toContainText("Answers appear in the pane. Rex cannot tie a turn there to this request.");
    await expect(toolbar(page).getByRole("button", { name: "Request. Typed into the pane" })).toBeVisible();

    const [call] = await mock.calls("pane_send");
    expect(call.args.targetId).toBe(CLAUDE.id);
    expect(call.args.again).toBe(false);
    const message = call.args.message as { id: string; instruction: string; document: { path: string } };
    expect(message.document.path).toBe(PLAN);
    expect(message.instruction).toBe("Explain the selected material. Answer without editing files.\n\nWhy split it?");
    // The prompt is Copy as prompt's, with the request's own ID and the no-edit words.
    const prompt = call.args.prompt as string;
    expect(prompt.startsWith(`Sidelit feedback [${message.id}]\nDocument: `)).toBe(true);
    expect(prompt).toContain("Explain the selected material. Answer without editing files.");

    await mock.release("pane_status");
    await expect(state(page, "A turn started in the pane")).toBeVisible();
    await mock.settle();
    await expect(state(page, "Turn ended, not checked")).toBeVisible();
    await expect(composer(page)).not.toContainText(/success|succeeded|delivered|complete/i);
    for (const status of await mock.calls("pane_status")) expect(status.args).toEqual({ targetId: CLAUDE.id, id: message.id });
    expect(await mock.calls("feedback_status")).toEqual([]);
    // Show in Rex is only ever the person's click.
    expect(await mock.calls("pane_focus")).toEqual([]);
  });

  test("a request that may be in the pane is typed again only after the person says it is not there", async ({ page, mock }) => {
    await page.evaluate(() => {
      const handlers = window.__mock.handlers;
      const send = handlers.pane_send;
      let first = true;
      handlers.pane_send = (args) => {
        if (first) { first = false; throw "Rex did not answer the paste, so the request may be in the pane's input."; }
        return send(args);
      };
    });
    await ask(page, "Review", "The second paragraph explains");
    await choose(page, "Claude Code · Rex pane");
    await composer(page).getByRole("button", { name: "Send to Claude Code" }).click();
    await expect(composer(page).getByText("May be in the pane", { exact: true })).toBeVisible();
    await expect(composer(page)).toContainText("Look at the pane: the request may already be in its input, or sent.");
    await expect(composer(page).getByRole("button", { name: "Retry delivery" })).toHaveCount(0);
    await expect(composer(page).getByRole("button", { name: "Check receipt" })).toHaveCount(0);
    const again = composer(page).getByRole("button", { name: "Type it again" });
    await expect(again).toBeDisabled();
    await page.keyboard.press("Control+Enter");
    expect(await mock.calls("pane_send")).toHaveLength(1);
    await composer(page).getByRole("checkbox", { name: "I looked at the pane; it is not there" }).check();
    // The next look at the pane, at most a second and a half away, would say a turn started.
    await mock.hold("pane_status");
    await again.click();
    await expect(composer(page).getByText("Typed into the pane")).toBeVisible();
    const [first, second] = await mock.calls("pane_send");
    expect([first.args.again, second.args.again]).toEqual([false, true]);
    expect(second.args.message).toEqual(first.args.message);
    expect(second.args.prompt).toEqual(first.args.prompt);
  });

  test("when Rust typed nothing, the request stays unsent and says why", async ({ page, mock }) => {
    await page.evaluate(() => {
      const handlers = window.__mock.handlers;
      const send = handlers.pane_send;
      let first = true;
      handlers.pane_send = (args) => {
        if (first) { first = false; throw "Something is typed in its input already, so nothing was typed. Send it or clear it in the pane first."; }
        return send(args);
      };
    });
    await ask(page, "Explain", "The second paragraph explains");
    await choose(page, "Claude Code · Rex pane");
    await composer(page).getByRole("button", { name: "Send to Claude Code" }).click();
    await expect(composer(page)).toContainText("Something is typed in its input already, so nothing was typed.");
    await expect(toolbar(page).getByRole("button", { name: /Request\. (Delivery|May be)/ })).toHaveCount(0);
    // As above: held so the look that follows does not move the state on first.
    await mock.hold("pane_status");
    await composer(page).getByRole("button", { name: "Send to Claude Code" }).click();
    await expect(state(page, "Typed into the pane")).toBeVisible();
    expect((await mock.calls("pane_send")).map((c) => c.args.again)).toEqual([false, false]);
  });
});

test.describe("a hook appears after sending to the only pane", () => {
  const pane = { ...CLAUDE, localPid: 321 };
  test.use({ config: { ...BASE, targets: [], panes: [pane] } });

  test("Refresh keeps the automatically chosen pane available for Type it again", async ({ page, mock }) => {
    await page.evaluate(() => {
      const handlers = window.__mock.handlers;
      const send = handlers.pane_send;
      handlers.pane_send = args => {
        handlers.pane_send = send;
        throw "Rex did not answer the paste.";
      };
    });
    await ask(page, "Explain", "The second paragraph explains");
    await composer(page).getByRole("button", { name: "Send to Claude Code" }).click();
    await expect(state(page, "May be in the pane")).toBeVisible();
    await page.evaluate(pane => { window.__mock.claude.push({ ...pane, id: "hook", route: "claude" }); }, pane);
    await composer(page).getByRole("button", { name: "Refresh sessions" }).click();
    await composer(page).getByRole("checkbox", { name: "I looked at the pane; it is not there" }).check();
    const again = composer(page).getByRole("button", { name: "Type it again" });
    await expect(again).toBeEnabled();
    await again.click();
    expect((await mock.calls("pane_send")).map(call => call.args.targetId)).toEqual([pane.id, pane.id]);
    expect(await mock.calls("claude_send")).toEqual([]);
  });
});

test.describe("for a document on another machine", () => {
  test.use({ config: { ...BASE, targets: [PI], panes: [{ ...CLAUDE, projectRoot: "/" }], remote: { machines: ["arthur"], files: { [NOTES]: "# Notes on arthur\n\nFirst finding, written overnight.\n" }, panes: { arthur: [THERE] } } } });

  async function handedOver(page: Page, mock: Mock) {
    await mock.fromHost("arthur", [{ path: NOTES, directory: false, source: false, stops: [], append: false }]);
    await tabButton(page, "notes.md").click();
    await expect(tabButton(page, "notes.md")).toHaveAttribute("aria-current", "page");
  }

  test("only that machine's panes are offered, and the prompt names the document by its path there", async ({ page, mock }) => {
    await handedOver(page, mock);
    await ask(page, "Explain", "First finding, written overnight.");
    // The lone pane there is the only destination, so its line stands for it.
    await expect(composer(page).getByRole("button", { name: /^to Claude Code/ })).toBeVisible();
    expect((await mock.calls("pane_targets")).map((c) => c.args)).toContainEqual({ path: NOTES, projectRoot: null });
    expect(await mock.calls("agent_targets")).toEqual([]);
    await composer(page).getByRole("button", { name: "Send to Claude Code" }).click();
    await expect(state(page, /Typed into the pane|A turn started/)).toBeVisible();
    const [call] = await mock.calls("pane_send");
    expect(call.args.targetId).toBe(THERE.id);
    expect((call.args.message as { document: { path: string } }).document.path).toBe(NOTES);
    const prompt = call.args.prompt as string;
    expect(prompt).toContain('"path":"/home/me/notes.md"');
    expect(prompt).not.toContain("remote://");
  });

  test("a pane on this Mac is never offered for it, nor one there for a document here", async ({ page, mock }) => {
    await handedOver(page, mock);
    await ask(page, "Explain", "First finding, written overnight.");
    await expect(composer(page).getByRole("button", { name: /^to Claude Code/ })).toBeVisible();
    await composer(page).getByRole("button", { name: "Discard" }).click();
    await tabButton(page, "plan.md").click();
    await ask(page, "Explain", "The second paragraph explains");
    const options = await picker(page).locator("option").allTextContents();
    expect(options).toEqual(["Choose a session…", "pi · notes", "Claude Code · Rex pane"]);
    await choose(page, "Claude Code · Rex pane");
    await composer(page).getByRole("button", { name: "Send to Claude Code" }).click();
    await expect(state(page, /Typed into the pane|A turn started/)).toBeVisible();
    const sent = await mock.calls("pane_send");
    expect(sent.at(-1)!.args.targetId).toBe(CLAUDE.id);
    expect(JSON.stringify(sent.at(-1)!.args)).not.toContain("remote://");
  });
});
