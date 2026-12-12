// Requests about a document on another machine, to a Claude Code session running on that machine through its Sidelit
// hook and the Sidelit host there (SID-107), on the mocked machine in mock.ts. Nothing is typed, Rex is not asked, and no
// local command is ever called with the remote identity.
import type { Page } from "@playwright/test";
import { BASE, PI, dragSelect, editor, expect, tabButton, test, toolbar, type Mock } from "./fixtures";
import type { AgentTarget } from "../src/api";
import type { MockConfig } from "./mock";
import { cannotAsk, claudeHostOld, claudeThere, hostTooOld, noPiOn } from "../src/remote-id";

const NOTES = "remote://arthur/home/me/notes.md";
const TEXT = "# Notes on arthur\n\nFirst finding, written overnight.\n\nLast finding.\n";
const CLAUDE: AgentTarget = { id: "claude-0123456789abcdef01234567", label: "Claude Code", projectRoot: "remote://arthur/home/me", busy: false, connected: true, route: "claude", agent: "claude", why: null, answers: true };
const WORKING: AgentTarget = { ...CLAUDE, id: "claude-working", label: "Claude Code · 5d1e9a07", busy: true, why: "It started a turn and has not said it ended. It may be working, or asking you something in its terminal. Send when a turn in it ends, so nothing was sent." };
const ELSEWHERE: AgentTarget = { ...CLAUDE, id: "claude-elsewhere", projectRoot: "remote://arthur/srv/other" };
const PI_THERE: AgentTarget = { id: "pi-arthur", label: "pi · me", projectRoot: "remote://arthur/home/me", busy: false, connected: true };
const remote = (more: Partial<NonNullable<MockConfig["remote"]>> = {}, config: Partial<MockConfig> = {}): MockConfig => ({
  ...BASE, targets: [PI],
  remote: { machines: ["arthur"], files: { [NOTES]: TEXT }, claude: { arthur: [CLAUDE, WORKING, ELSEWHERE] }, ...more },
  ...config,
});

const composer = (page: Page) => page.getByRole("region", { name: "Sidelit request" });
const actions = (page: Page) => page.getByRole("group", { name: "Ask about selection" });
const picker = (page: Page) => composer(page).getByRole("combobox");
const state = (page: Page, text: string | RegExp) => composer(page).getByRole("status").filter({ hasText: text });
const LOCAL = ["claude_targets", "claude_send", "claude_status", "claude_answer", "claude_note_targets", "claude_send_notes", "send_feedback", "agent_targets", "agent_answer", "feedback_status", "pane_send", "send_review"];

async function handedOver(page: Page, mock: Mock) {
  await mock.fromHost("arthur", [{ path: NOTES, directory: false, source: false, stops: [], append: false }]);
  await tabButton(page, "notes.md").click();
  await expect(tabButton(page, "notes.md")).toHaveAttribute("aria-current", "page");
  await expect(editor(page)).toContainText("First finding, written overnight.");
}

async function ask(page: Page, intent: "Explain" | "Review" | "Change") {
  await dragSelect(page, editor(page).getByText("First finding, written overnight."));
  await expect(actions(page)).toBeVisible();
  await actions(page).getByRole("button", { name: intent }).click();
  await expect(composer(page)).toBeVisible();
}

// Whatever a test does, no local command is asked about a remote identity, and nothing local carries the request.
test.afterEach(async ({ mock }, testInfo) => {
  expect(await mock.localCallsWithRemote()).toEqual([]);
  expect(await mock.documentWrites()).toEqual([]);
  // Notes list this Mac's sessions, for notes that are never about a document there.
  const notes = testInfo.annotations.some((a) => a.type === "notes");
  for (const cmd of notes ? LOCAL.filter((c) => c !== "agent_targets" && c !== "claude_note_targets") : LOCAL) expect(await mock.calls(cmd), cmd).toEqual([]);
});

test.describe("with Claude Code on that machine", () => {
  test.use({ config: remote({ pi: { arthur: [PI_THERE] } }, { claudeAnswer: { state: "answered", text: "It was the batch job.\n\n<b>not markup</b>", cut: false } }) });

  test("the picker lists it beside Pi there, and an Explain is taken, followed, and answered as Claude Code's unchecked words", async ({ page, mock }) => {
    await handedOver(page, mock);
    await ask(page, "Explain");
    // Only a session there whose folder holds the document; this Mac's Pi and this Mac's Claude Code are not offered.
    expect(await picker(page).locator("option").allTextContents()).toEqual(["Choose a session…", "pi · me", "Claude Code on arthur · Claude Code hook", "Claude Code · 5d1e9a07 on arthur · Claude Code hook · working"]);
    await expect(picker(page)).toHaveValue("");
    expect((await mock.calls("remote_claude_targets")).map((call) => call.args)).toContainEqual({ id: NOTES });
    // A remote document has no draft to attach.
    await expect(composer(page).getByText("Include my unsaved changes")).toHaveCount(0);

    // A session in a turn can be chosen, and says why nothing can be sent.
    await picker(page).selectOption({ label: "Claude Code · 5d1e9a07 on arthur · Claude Code hook · working" });
    await expect(composer(page).getByRole("button", { name: "Send to Claude Code" })).toBeDisabled();
    await expect(composer(page)).toContainText("Claude Code · 5d1e9a07: It started a turn and has not said it ended.");

    await picker(page).selectOption({ label: "Claude Code on arthur · Claude Code hook" });
    await expect(composer(page)).toContainText("Sidelit hands the request to the session's Sidelit hook on arthur, which gives it to Claude Code while no turn runs there. Nothing is typed.");
    await mock.hold("remote_claude_status");
    await composer(page).getByRole("textbox", { name: "Request instruction" }).fill("Why overnight?");
    await composer(page).getByRole("button", { name: "Send to Claude Code" }).click();
    await expect(state(page, "Claude Code’s hook took it")).toBeVisible();
    await expect(composer(page)).toContainText("Claude Code’s answer will show here when its turn ends.");

    const [call] = await mock.calls("remote_claude_send");
    expect(Object.keys(call.args).sort()).toEqual(["machine", "message", "prompt", "targetId"]);
    expect(call.args.machine).toBe("arthur");
    expect(call.args.targetId).toBe(CLAUDE.id);
    const message = call.args.message as { id: string; instruction: string; projectRoot?: string; document: { path: string; unsavedChanges?: string } };
    expect(message.document.path).toBe(NOTES);
    expect(message.projectRoot).toBeUndefined();
    expect(message.document.unsavedChanges).toBeUndefined();
    expect(message.instruction).toBe("Explain the selected material. Answer without editing files.\n\nWhy overnight?");
    // The document is named by its path there, never by its identity here.
    const prompt = call.args.prompt as string;
    expect(prompt).toContain("/home/me/notes.md");
    expect(prompt).not.toContain("remote://");

    await mock.release("remote_claude_status");
    await expect(state(page, "Claude Code started a turn with it")).toBeVisible();
    await mock.settle();
    await expect(state(page, "Turn ended, not checked")).toBeVisible();
    const answer = composer(page).getByRole("region", { name: "Claude Code’s answer" });
    await expect(answer).toContainText("<b>not markup</b>");
    await expect(answer.locator("b")).toHaveCount(0);
    await expect(answer).toContainText("Claude Code’s words when its turn ended. Sidelit has not checked them");
    await expect(composer(page)).not.toContainText(/success|succeeded|delivered|complete/i);
    for (const status of await mock.calls("remote_claude_status")) expect(status.args).toEqual({ machine: "arthur", targetId: CLAUDE.id, id: message.id });
    expect((await mock.calls("remote_claude_answer")).map((c) => c.args)).toEqual([{ machine: "arthur", targetId: CLAUDE.id, id: message.id }]);
    // What changed is asked of that machine.
    expect(await mock.calls("remote_request_changes")).not.toEqual([]);
    expect(await mock.calls("request_changes")).toEqual([]);
    for (const cmd of ["remote_send", "remote_feedback_status", "remote_answer", "pane_targets"]) expect((await mock.calls(cmd)).filter((c) => JSON.stringify(c.args).includes(CLAUDE.id)), cmd).toEqual([]);
  });

  test("Notes offer no Claude Code session on another machine", async ({ page, mock }) => {
    test.info().annotations.push({ type: "notes" });
    await handedOver(page, mock);
    await mock.emit("menu-action", "notes");
    await expect(page.locator(".review-panel")).toBeVisible();
    await expect(page.locator(".review-panel").getByText(/Claude Code/)).toHaveCount(0);
    expect((await mock.calls("remote_claude_send")).length).toBe(0);
    for (const call of await mock.calls("claude_note_targets")) expect(JSON.stringify(call.args)).not.toContain("remote://");
  });
});

test.describe("a refusal before anything reached the session", () => {
  test.use({ config: remote({ claudeRefuse: "Claude Code on arthur started a turn just now, so nothing was sent." }) });
  test("leaves the request unsent", async ({ page, mock }) => {
    await handedOver(page, mock);
    await ask(page, "Explain");
    await picker(page).selectOption({ label: "Claude Code on arthur · Claude Code hook" });
    await composer(page).getByRole("button", { name: "Send to Claude Code" }).click();
    await expect(composer(page).getByRole("alert")).toContainText("so nothing was sent.");
    await expect(composer(page).getByRole("status").filter({ hasText: /took it|Delivery uncertain/ })).toHaveCount(0);
    await expect(composer(page).getByRole("button", { name: "Send to Claude Code" })).toBeEnabled();
    expect((await mock.calls("remote_claude_send")).length).toBe(1);
  });
});

test.describe("a session that cannot take one now", () => {
  test.use({ config: remote({ claude: { arthur: [WORKING] } }) });
  test("says why, and nothing is sent", async ({ page, mock }) => {
    await handedOver(page, mock);
    await ask(page, "Explain");
    await expect(composer(page).getByRole("button", { name: /^to Claude Code · 5d1e9a07 on arthur/ })).toBeVisible();
    await expect(composer(page)).toContainText("Claude Code · 5d1e9a07: It started a turn and has not said it ended.");
    await expect(composer(page).getByRole("button", { name: "Send to Claude Code" })).toBeDisabled();
    expect(await mock.calls("remote_claude_send")).toEqual([]);
  });
});

test.describe("with nothing there to take one", () => {
  for (const [why, config] of [
    ["requests are off there, so the host lists no session", remote({ claude: { arthur: [] } })],
    ["its host is from before requests to Claude Code", remote({ claude: { arthur: [CLAUDE] }, noClaude: ["arthur"] })],
  ] as const) {
    test.describe(why, () => {
      test.use({ config: { ...config, remote: { ...config.remote!, pi: { arthur: [PI_THERE] } } } });
      test("shows nothing new: Pi there is the only choice", async ({ page, mock }) => {
        await handedOver(page, mock);
        await ask(page, "Explain");
        await expect(composer(page).getByRole("button", { name: /^to pi · me/ })).toBeVisible();
        await expect(composer(page).getByRole("combobox")).toHaveCount(0);
        await expect(composer(page)).not.toContainText("Claude Code");
        await expect(composer(page).getByRole("alert")).toHaveCount(0);
      });
    });
  }

  test.describe("and nothing else either", () => {
    test.use({ config: remote({ claude: { arthur: [ELSEWHERE] } }) });
    test("says how Claude Code there can take one", async ({ page, mock }) => {
      await handedOver(page, mock);
      await mock.waitForCall("remote_claude_targets");
      await dragSelect(page, editor(page).getByText("First finding, written overnight."));
      await expect(actions(page)).toHaveCount(0);
      await page.keyboard.press("Control+k");
      await page.keyboard.type("Request");
      await expect(page.getByRole("dialog").getByText(noPiOn("arthur")).first()).toBeVisible();
      await page.keyboard.press("Escape");
    });
  });
});

test.describe("a connected Claude Code session there alone", () => {
  test.use({ config: remote({}) });
  test("makes a request possible, and the empty picker's new sentence is not shown", async ({ page, mock }) => {
    await handedOver(page, mock);
    await ask(page, "Review");
    await expect(composer(page).getByRole("combobox")).toBeVisible();
    await expect(composer(page)).not.toContainText(claudeThere("arthur"));
    await expect(toolbar(page).getByRole("button", { name: /^Request/ })).toBeVisible();
  });
});

test.describe("Pi there cannot be asked, and a Claude Code session there can take a request", () => {
  // The host answers for Pi as one too old to pass a request on, and lists Claude Code all the same.
  test.use({ config: remote({ noPi: ["arthur"], claude: { arthur: [CLAUDE, WORKING] } }) });
  test("the session is offered and takes the request, with why Pi cannot be asked beside it and never in its place", async ({ page, mock }) => {
    await handedOver(page, mock);
    // Why Pi cannot be asked is said where it was, in the footer, and stands in the way of nothing.
    await expect(page.getByRole("region", { name: "Status" })).toContainText(hostTooOld("arthur"));
    await expect(toolbar(page).getByRole("button", { name: /^Request/ })).toBeEnabled();
    await ask(page, "Explain");
    expect(await picker(page).locator("option").allTextContents()).toEqual(["Choose a session…", "Claude Code on arthur · Claude Code hook", "Claude Code · 5d1e9a07 on arthur · Claude Code hook · working"]);
    await expect(composer(page).getByRole("alert")).toHaveCount(0);
    await expect(composer(page)).not.toContainText("older than this needs");
    await picker(page).selectOption({ label: "Claude Code on arthur · Claude Code hook" });
    await composer(page).getByRole("button", { name: "Send to Claude Code" }).click();
    await expect(state(page, /Claude Code’s hook took it|Claude Code started a turn with it/)).toBeVisible();
    expect((await mock.calls("remote_claude_send")).map((call) => call.args.targetId)).toEqual([CLAUDE.id]);
    expect(await mock.calls("remote_send")).toEqual([]);
  });
});

test.describe("a turn there that ends again while its answer is on its way", () => {
  test.use({ config: remote({ claude: { arthur: [CLAUDE] } }) });
  test("has its answer asked for once more, and the last message is the one shown", async ({ page, mock }) => {
    test.setTimeout(60_000);
    const answer = composer(page).getByRole("region", { name: "Claude Code’s answer" });
    const turn = (value: { revision: string; final: boolean; answer?: unknown }) => page.evaluate((v) => { window.__mock.claudeTurn = v as never; }, value);
    await turn({ revision: "ended.1.2", final: false, answer: { state: "answered", text: "First, a plan.", cut: false } });
    await handedOver(page, mock);
    await ask(page, "Explain");
    await composer(page).getByRole("button", { name: "Send to Claude Code" }).click();
    await mock.hold("remote_claude_answer");
    await mock.settle();
    await mock.waitForCall("remote_claude_answer");
    const changes = (await mock.calls("remote_request_changes")).length;
    await turn({ revision: "ended.2.3", final: false, answer: { state: "answered", text: "First, a plan.", cut: false } });
    // A settled request there is looked at every 6 seconds.
    await expect.poll(async () => (await mock.calls("remote_request_changes")).filter((c) => c.result !== undefined).length, { timeout: 20_000 }).toBeGreaterThan(changes);
    await page.waitForTimeout(200);
    expect((await mock.calls("remote_claude_answer")).length).toBe(1);
    await page.evaluate(() => { window.__mock.release("remote_claude_answer"); window.__mock.hold("remote_claude_answer"); });
    await mock.waitForCall("remote_claude_answer", 2);
    await expect(answer).toContainText("First, a plan.");
    await turn({ revision: "ended.2.3", final: false, answer: { state: "answered", text: "Done: the plan, carried out.", cut: false } });
    await mock.release("remote_claude_answer");
    await expect(answer).toContainText("Done: the plan, carried out.");
    await expect(answer).not.toContainText("First, a plan.");
    expect((await mock.calls("remote_claude_answer")).length).toBe(2);
    expect(await mock.calls("claude_answer")).toEqual([]);
  });
});

test.describe("a machine that cannot be asked about a request it took", () => {
  test.use({ clock: true, config: remote({ claude: { arthur: [CLAUDE] } }) });
  test("is asked less often after about 20 seconds, the window says so, and one look that succeeds ends it", async ({ page, mock }) => {
    const ticks = async (count: number) => { for (let i = 0; i < count; i++) await page.clock.runFor(1500); };
    const away = (on: boolean) => page.evaluate((on) => { window.__mock.claudeAway = on; }, on);
    await handedOver(page, mock);
    await ask(page, "Explain");
    await mock.hold("remote_claude_status");
    await composer(page).getByRole("button", { name: "Send to Claude Code" }).click();
    await expect(state(page, "Claude Code’s hook took it")).toBeVisible();
    await away(true);
    await mock.release("remote_claude_status");
    await ticks(12);
    await expect(composer(page)).not.toContainText(cannotAsk("arthur"));
    await ticks(4);
    await expect(composer(page).getByText(cannotAsk("arthur"))).toBeVisible();
    // Only that: the request is as it was shown, and nothing says it was not taken or not sent.
    await expect(state(page, "Claude Code’s hook took it")).toBeVisible();
    await expect(composer(page)).not.toContainText(/nothing was sent|not sent|not taken|no longer follow/i);
    await expect(composer(page).getByRole("alert")).toHaveCount(0);
    const before = (await mock.calls("remote_claude_status")).length;
    await ticks(8);
    expect((await mock.calls("remote_claude_status")).length - before).toBe(2);
    // The machine is back.
    await away(false);
    await ticks(4);
    await expect(state(page, "Claude Code started a turn with it")).toBeVisible();
    await expect(composer(page)).not.toContainText(cannotAsk("arthur"));
    const back = (await mock.calls("remote_claude_status")).length;
    await ticks(4);
    expect((await mock.calls("remote_claude_status")).length - back).toBe(4);
  });
});

test.describe("the last session there gone when the request is opened", () => {
  test.use({ config: remote({ claude: { arthur: [CLAUDE] } }) });
  const none = (page: Page) => page.evaluate(() => { window.__mock.handlers.remote_claude_targets = () => []; });

  test("the composer names setup --claude-requests for a host that knows the command", async ({ page, mock }) => {
    await handedOver(page, mock);
    await dragSelect(page, editor(page).getByText("First finding, written overnight."));
    await expect(actions(page)).toBeVisible();
    await none(page);
    await actions(page).getByRole("button", { name: "Explain" }).click();
    await expect(composer(page)).toContainText(noPiOn("arthur"));
    await expect(composer(page)).toContainText(claudeThere("arthur"));
    await expect(composer(page)).not.toContainText("needs a newer Sidelit host");
  });

  test("and for a host from before requests to Claude Code says to install the newer one, never the command it would refuse", async ({ page, mock }) => {
    await handedOver(page, mock);
    await dragSelect(page, editor(page).getByText("First finding, written overnight."));
    await expect(actions(page)).toBeVisible();
    await none(page);
    // What Rust says with the state: this host listed no `claudeRequests`.
    await mock.setRemote({ machine: "arthur", state: "connected", version: "0.12.9", claudeRequests: false });
    await actions(page).getByRole("button", { name: "Explain" }).click();
    await expect(composer(page)).toContainText(noPiOn("arthur"));
    await expect(composer(page)).toContainText(claudeHostOld("arthur"));
    await expect(composer(page)).not.toContainText("--claude-requests");
  });
});
