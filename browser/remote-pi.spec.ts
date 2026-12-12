// Requests about a document on another machine, to a Pi session on that machine through its Sidelit host, on the
// mocked machine in mock.ts. Nothing about one reaches a local command, and no local session is offered for it.
import type { Page } from "@playwright/test";
import { BASE, PI, dragSelect, editor, expect, tabButton, test, toolbar, type Mock } from "./fixtures";
import type { AgentTarget } from "../src/api";
import type { MockConfig } from "./mock";

const NOTES = "remote://arthur/home/me/notes.md";
const TEXT = "# Notes on arthur\n\nFirst finding, written overnight.\n\nLast finding.\n";
const THERE: AgentTarget = { id: "pi-arthur", label: "pi · me", projectRoot: "remote://arthur/home/me", busy: false, connected: true };
const ELSEWHERE: AgentTarget = { id: "pi-other", label: "pi · other", projectRoot: "remote://arthur/srv/other", busy: false, connected: true };
const ON_ZAPHOD: AgentTarget = { id: "pi-zaphod", label: "pi · zaphod", projectRoot: "remote://zaphod/home/me", busy: false, connected: true };
const remote = (more: Partial<NonNullable<MockConfig["remote"]>> = {}): MockConfig => ({
  ...BASE, targets: [PI],
  remote: { machines: ["arthur", "zaphod"], files: { [NOTES]: TEXT }, pi: { arthur: [THERE, ELSEWHERE], zaphod: [ON_ZAPHOD] }, ...more },
});

const composer = (page: Page) => page.getByRole("region", { name: "Sidelit request" });
const actions = (page: Page) => page.getByRole("group", { name: "Ask about selection" });
const footer = (page: Page) => page.getByRole("region", { name: "Status" });
const NO_PI = "No Pi session on arthur has this document's folder as its project.";
const TOO_OLD = "The Sidelit host on arthur is older than this needs. Run the install line there again, then sidelit-host stop there; Sidelit starts the new host when it reconnects.";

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

// Whatever a test does, no local command is asked about a remote identity, and no document is written.
// A test about a local document sends locally on purpose and marks itself so.
test.afterEach(async ({ mock }, testInfo) => {
  expect(await mock.localCallsWithRemote()).toEqual([]);
  expect(await mock.documentWrites()).toEqual([]);
  if (testInfo.annotations.some((a) => a.type === "local delivery")) return;
  for (const cmd of ["send_feedback", "send_review", "feedback_status", "store_review"]) expect(await mock.calls(cmd), cmd).toEqual([]);
});

test.describe("with a Pi session on that machine", () => {
  test.use({ config: remote() });

  test("a request goes to it, named by its path there, and its three receipts are said as on this Mac", async ({ page, mock }) => {
    await handedOver(page, mock);
    await expect(footer(page)).toContainText("On arthur · read only");
    await ask(page, "Explain");
    // Only that machine's session whose project holds the document: not this Mac's, not another project's or machine's.
    await expect(composer(page).getByRole("button", { name: /^to pi · me/ })).toBeVisible();
    expect(await mock.calls("agent_targets")).toEqual([]);
    expect((await mock.calls("remote_agent_targets")).map((call) => call.args)).toContainEqual({ id: NOTES });
    // A remote document has no draft to attach, and its request is not saved as a note.
    await expect(composer(page).getByText("Include my unsaved changes")).toHaveCount(0);
    await composer(page).getByRole("button", { name: "More" }).click();
    await expect(page.getByRole("menuitem", { name: "Save as note" })).toHaveCount(0);
    await page.keyboard.press("Escape");

    await mock.hold("remote_feedback_status");
    await composer(page).getByRole("textbox", { name: "Request instruction" }).fill("Why overnight?");
    await composer(page).getByRole("button", { name: "Send to Pi" }).click();
    await expect(composer(page).getByRole("status").filter({ hasText: "Received, waiting for Pi to accept" })).toBeVisible();
    const [call] = await mock.calls("remote_send");
    const message = call.args.message as { id: string; projectRoot?: string; intent: string; instruction: string; document: Record<string, unknown>; selection: { text: string } };
    expect(call.args.machine).toBe("arthur");
    expect(call.args.session).toBe(THERE.id);
    expect(message.document.path).toBe(NOTES);
    expect(message.document.unsaved).toBe(false);
    expect(message.projectRoot).toBeUndefined();
    expect(message.document.unsavedChanges).toBeUndefined();
    expect(message.intent).toBe("explain");
    expect(message.instruction).toBe("Explain the selected material. Answer without editing files.\n\nWhy overnight?");
    expect(message.selection.text).toContain("First finding");

    await mock.release("remote_feedback_status");
    await expect(composer(page).getByRole("status").filter({ hasText: "Pi is working on it" })).toBeVisible();
    await mock.settle();
    await expect(composer(page).getByRole("status").filter({ hasText: "Turn ended, not checked" })).toBeVisible();
    await expect(composer(page)).not.toContainText(/success|succeeded|done|complete/i);
    // What changed during it is asked of that machine, in the same words.
    await expect(composer(page)).toContainText("No documents open from arthur changed during this request.");
    expect(await mock.calls("remote_request_changes")).not.toEqual([]);
    expect(await mock.calls("request_changes")).toEqual([]);
    for (const status of await mock.calls("remote_feedback_status")) expect(status.args).toMatchObject({ machine: "arthur", session: THERE.id, id: message.id });
    // No Rex pane on this Mac to show.
    await expect(composer(page).getByRole("button", { name: "Show in Rex" })).toHaveCount(0);
  });

  test("a dropped connection leaves it uncertain, and Retry sends the same ID and payload", async ({ page, mock }) => {
    await handedOver(page, mock);
    await page.evaluate(() => {
      const handlers = window.__mock.handlers;
      const send = handlers.remote_send;
      let first = true;
      handlers.remote_send = (args) => {
        if (first) { first = false; throw "The connection to the Sidelit host on arthur ended before Pi's receipt came back, so the request may have reached Pi."; }
        return send(args);
      };
    });
    await ask(page, "Change");
    await composer(page).getByRole("textbox", { name: "Request instruction" }).fill("Say when.");
    await composer(page).getByRole("button", { name: "Send to Pi" }).click();
    await expect(composer(page).getByRole("status").filter({ hasText: "Delivery uncertain" })).toBeVisible();
    await expect(composer(page)).toContainText("may have reached Pi");
    // The next look at the receipt, at most a second and a half away, would say Pi is working on it.
    await mock.hold("remote_feedback_status");
    await composer(page).getByRole("button", { name: "Retry delivery" }).click();
    await expect(composer(page).getByRole("status").filter({ hasText: "Received, waiting for Pi to accept" })).toBeVisible();
    const [first, second] = await mock.calls("remote_send");
    expect(second.args).toEqual(first.args);
  });

  test("Request in the toolbar opens a request about the whole document", async ({ page, mock }) => {
    await handedOver(page, mock);
    await toolbar(page).getByRole("button", { name: /^Request/ }).click();
    await expect(composer(page)).toBeVisible();
    await expect(composer(page).getByRole("button", { name: /^to pi · me/ })).toBeVisible();
  });
});

test.describe("when Pi on that machine cannot take one", () => {
  test.describe("no session there holds the document", () => {
    test.use({ config: remote({ pi: { arthur: [ELSEWHERE], zaphod: [ON_ZAPHOD] } }) });
    test("requests are off, with what to do", async ({ page, mock }) => {
      await handedOver(page, mock);
      await mock.waitForCall("remote_agent_targets");
      await dragSelect(page, editor(page).getByText("First finding, written overnight."));
      await expect(actions(page)).toHaveCount(0);
      await expect(toolbar(page).getByRole("button", { name: /^Request|^Inspect/ })).toHaveCount(0);
      await page.keyboard.press("Control+k");
      await page.keyboard.type("Request");
      await expect(page.getByRole("dialog").getByText(NO_PI).first()).toBeVisible();
      await page.keyboard.press("Escape");
      expect(await mock.calls("remote_send")).toEqual([]);
    });
  });

  test.describe("its host is from before requests to Pi", () => {
    test.use({ config: remote({ noPi: ["arthur"] }) });
    test("says so, offers the install line, and sends nothing", async ({ page, mock }) => {
      await handedOver(page, mock);
      await expect(footer(page)).toContainText(TOO_OLD);
      await expect(footer(page).getByRole("button", { name: "Copy Install Line" })).toBeVisible();
      await dragSelect(page, editor(page).getByText("First finding, written overnight."));
      await expect(actions(page)).toHaveCount(0);
      await page.keyboard.press("Control+k");
      await page.keyboard.type("Request");
      await expect(page.getByRole("dialog").getByText(TOO_OLD).first()).toBeVisible();
      await page.keyboard.press("Escape");
      expect(await mock.calls("remote_send")).toEqual([]);
    });
  });
});

// Pi's answer comes back the way the request went: through the host on that machine, never from a session here.
test.describe("Pi's answer from that machine", () => {
  const GIVES = { ...THERE, answers: true };
  test.describe("through a host that passes answers on", () => {
    test.use({ config: { ...remote({ pi: { arthur: [GIVES] } }), answer: { state: "answered", text: "Overnight means the batch job.\nIt runs at two." } } });
    test("shows under the request once the turn ends", async ({ page, mock }) => {
      await handedOver(page, mock);
      await ask(page, "Review");
      await composer(page).getByRole("button", { name: "Send to Pi" }).click();
      await expect(composer(page)).toContainText("Pi’s answer will show here when its turn ends.");
      await mock.settle();
      const answer = composer(page).getByRole("region", { name: "Pi’s answer" });
      await expect(answer.locator(".request-answer-text")).toHaveText("Overnight means the batch job.\nIt runs at two.", { useInnerText: true });
      const [call] = await mock.calls("remote_answer");
      expect(call.args).toEqual({ machine: "arthur", session: THERE.id, id: ((await mock.calls("remote_send"))[0].args.message as { id: string }).id });
      expect(await mock.calls("agent_answer")).toEqual([]);
    });
  });
  test.describe("through a host from before answers", () => {
    test.use({ config: { ...remote({ pi: { arthur: [THERE] }, noAnswers: ["arthur"] }), answer: { state: "answered", text: "Never shown" } } });
    test("says in plain words that the host there is too old to bring it, and shows no error", async ({ page, mock }) => {
      await handedOver(page, mock);
      await ask(page, "Explain");
      await composer(page).getByRole("button", { name: "Send to Pi" }).click();
      await expect(composer(page)).toContainText("Answers appear in Pi.");
      await mock.settle();
      await expect(composer(page)).toContainText("The Sidelit host on arthur is older than this needs to bring Pi’s answer here, so answers appear in Pi there.");
      await expect(composer(page)).not.toContainText("Never shown");
      await expect(composer(page).getByRole("alert")).toHaveCount(0);
    });
  });
});

test.describe("a local document", () => {
  test.use({ config: remote() });
  test("lists only this Mac's sessions", async ({ page, mock }) => {
    test.info().annotations.push({ type: "local delivery" });
    await expect(editor(page)).toContainText("The first paragraph");
    await dragSelect(page, editor(page).getByText("The second paragraph explains"), 4, 300);
    await actions(page).getByRole("button", { name: "Explain" }).click();
    await expect(composer(page).getByRole("button", { name: /^to pi · notes/ })).toBeVisible();
    expect(await mock.calls("remote_agent_targets")).toEqual([]);
    await composer(page).getByRole("button", { name: "Send to Pi" }).click();
    await expect(composer(page).getByRole("status").filter({ hasText: /Received|Pi is working/ })).toBeVisible();
    expect(await mock.calls("remote_send")).toEqual([]);
    expect((await mock.calls("send_feedback")).length).toBe(1);
  });
});
