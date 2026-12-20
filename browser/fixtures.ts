// The app on the mocked backend, and what a spec needs to drive it and ask what it did.
import { test as base, expect, type Locator, type Page } from "@playwright/test";
import type { AgentTarget, OpenRequest, RemoteStatus } from "../src/api";
import { PREVIEW_ORIGIN, installMock, type Call, type MockConfig, type MockWaiting } from "./mock";

export const ROOT = "/work/notes";
export const PLAN = `${ROOT}/plan.md`;
export const IDEAS = `${ROOT}/ideas.md`;

// Written as Crepe writes it (`*` bullets). A rich edit rewrites the whole document's syntax, so a
// `-` list would come back as `*` and the saved text would differ in more than the passage typed into.
export const PLAN_TEXT = `# Plan

The first paragraph says what this plan is for and who reads it.

The second paragraph explains how the work is split between people.

* Write the outline
* Review the outline

The last paragraph is a short summary.
`;

export const IDEAS_TEXT = `# Ideas

A list of things to try later.
`;

export const PI: AgentTarget = { id: "pi-1", label: "pi · notes", projectRoot: ROOT, busy: false, connected: true };

export const BASE: MockConfig = {
  root: ROOT,
  files: { [PLAN]: PLAN_TEXT, [IDEAS]: IDEAS_TEXT, [`${ROOT}/docs/guide.md`]: "# Guide\n\nHow to use the plan.\n" },
  open: [PLAN],
  targets: [PI],
};

// Commands that change a document on disk. `store_baseline`, `store_review`, and `save_session` keep private app state.
const DOCUMENT_WRITES = ["save_document", "save_copy"];

/** The page side of the mock, from Node. */
export class Mock {
  constructor(private page: Page) {}
  calls(cmd?: string): Promise<Call[]> {
    return this.page.evaluate((cmd) => window.__mock.calls.filter((call) => !cmd || call.cmd === cmd), cmd);
  }
  /** Calls that could change a document on disk, whether or not bytes were written. */
  async documentWrites(): Promise<Call[]> {
    return (await this.calls()).filter((call) => DOCUMENT_WRITES.includes(call.cmd));
  }
  /** Bytes that reached the fake disk. */
  writes(): Promise<{ path: string; text: string }[]> {
    return this.page.evaluate(() => window.__mock.writes);
  }
  disk(path: string): Promise<string> {
    return this.page.evaluate((path) => window.__mock.disk[path], path);
  }
  hash(text: string): Promise<string> {
    return this.page.evaluate((text) => window.__mock.hash(text), text);
  }
  /** Another program writes the file; the directory watcher reports it. */
  async changeOnDisk(path: string, text: string) {
    await this.page.evaluate(({ path, text }) => { window.__mock.disk[path] = text; window.__mock.emit("disk-changed"); }, { path, text });
  }
  emit(event: string, payload?: unknown) {
    return this.page.evaluate(({ event, payload }) => window.__mock.emit(event, payload), { event, payload });
  }
  queue(requests: OpenRequest[]) {
    return this.page.evaluate((requests) => window.__mock.queue(requests), requests);
  }
  /** An agent on another machine asks for documents to open: Rust grants each and queues the request, as remote/mod.rs does. */
  fromHost(machine: string, requests: Omit<OpenRequest, "machine">[]) {
    return this.page.evaluate(({ machine, requests }) => {
      const mock = window.__mock;
      if (mock.remote.states[machine]?.state !== "connected") mock.setRemote({ machine, state: "connected", version: "0.11.1" });
      for (const request of requests) mock.remote.grants.push(request.path);
      mock.queue(requests.map((request) => ({ ...request, machine })));
    }, { machine, requests });
  }
  /** Rust reports a machine's state; coming back, it reports each watched document that changed meanwhile. */
  setRemote(status: RemoteStatus) {
    return this.page.evaluate((status) => window.__mock.setRemote(status), status);
  }
  changeRemote(id: string, text: string) {
    return this.page.evaluate(({ id, text }) => window.__mock.changeRemote(id, text), { id, text });
  }
  /** The host's list of documents waiting changes: an agent there hands another over, or another Mac takes one. */
  setWaiting(machine: string, entries: MockWaiting[]) {
    return this.page.evaluate(({ machine, entries }) => window.__mock.setWaiting(machine, entries), { machine, entries });
  }
  replaceRemote(machine: string) {
    return this.page.evaluate((machine) => window.__mock.replaceRemote(machine), machine);
  }
  /** Whether the host that answers for a machine serves code and text files: an older one does not. */
  setTextFiles(machine: string, serves: boolean) {
    return this.page.evaluate(({ machine, serves }) => {
      const remote = window.__mock.remote;
      remote.noText = remote.noText.filter((m) => m !== machine).concat(serves ? [] : [machine]);
    }, { machine, serves });
  }
  /** Calls to a command that is not a remote one with a remote identity anywhere in their arguments. None may exist.
   * The pane commands take either, and panes.rs keeps them apart by the identity.
   * `store_history` keeps the request history, remote requests included, and opens no document. */
  async localCallsWithRemote(): Promise<Call[]> {
    return (await this.calls()).filter((call) => !call.cmd.startsWith("remote_") && !call.cmd.startsWith("pane_") && call.cmd !== "plugin:event|listen" && call.cmd !== "store_history" && JSON.stringify(call.args).includes("remote://"));
  }
  hold(cmd: string) {
    return this.page.evaluate((cmd) => window.__mock.hold(cmd), cmd);
  }
  release(cmd: string) {
    return this.page.evaluate((cmd) => window.__mock.release(cmd), cmd);
  }
  settle() {
    return this.page.evaluate(() => { window.__mock.settled = true; });
  }
  /** Waits until the app has invoked `cmd` at least `count` times, and returns those calls. */
  async waitForCall(cmd: string, count = 1): Promise<Call[]> {
    await expect.poll(async () => (await this.calls(cmd)).length).toBeGreaterThanOrEqual(count);
    return this.calls(cmd);
  }
}

export const test = base.extend<{ config: MockConfig; editorFirst: boolean; clock: boolean; mock: Mock }>({
  config: [BASE, { option: true }],
  // The editor fixture starts on Read. Reader tests exercise a fresh preference store.
  editorFirst: [true, { option: true }],
  // Fake timers that run at real speed until a test moves them on (`page.clock.runFor`).
  clock: [false, { option: true }],
  // Automatic, so every test starts on the running app whether or not it asks for the mock.
  mock: [async ({ page, config, editorFirst, clock }, use) => {
    const errors: string[] = [];
    page.on("pageerror", (error) => { errors.push(String(error)); });
    if (clock) await page.clock.install();
    if (editorFirst) await page.addInitScript(() => {
      if (window === window.top && localStorage.getItem("openMarkdownInScorro") === null)
        localStorage.setItem("openMarkdownInScorro", "false");
    });
    await page.addInitScript(installMock, config);
    // Published previews, served from the mock's memory. The frame's sandbox gives the page an opaque origin, as the app's own scheme does.
    await page.route(`${PREVIEW_ORIGIN}/**`, async (route) => {
      const id = new URL(route.request().url()).pathname.slice(1);
      const html = await page.evaluate((id) => window.__mock.previews[id], id).catch(() => undefined);
      await (html === undefined ? route.fulfill({ status: 404, body: "" }) : route.fulfill({ contentType: "text/html; charset=utf-8", body: html }));
    });
    await page.goto("/");
    // The app is inert until startup has drained the open requests.
    await expect(page.locator(".app")).not.toHaveAttribute("inert", "");
    const last = config.open?.at(-1);
    if (last && editorFirst) {
      await expect(tabButton(page, last.split("/").pop()!)).toBeVisible();
      if (/\.(md|markdown)$/.test(last)) await expect(editor(page)).toBeVisible();
    }
    const mock = new Mock(page);
    await use(mock);
    expect(errors, "uncaught errors in the page").toEqual([]);
    expect(await page.evaluate(() => window.__mock.unhandled), "commands the mock does not handle").toEqual([]);
  }, { auto: true }],
});
export { expect };

export const tabs = (page: Page) => page.getByRole("navigation", { name: "Open documents" });
/** A tab's own button. Its name starts with the file name and ends with the tab's mark, if any. */
export const tabButton = (page: Page, name: string) => tabs(page).getByRole("button", { name: new RegExp("^" + name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")) });
export const editor = (page: Page) => page.locator(".rich-editor .ProseMirror");
export const toolbar = (page: Page) => page.locator("header.toolbar");
export const modeButton = (page: Page, name: "Read" | "Edit" | "Source") =>
  page.getByRole("group", { name: "Read, Edit, or Source" }).getByRole("button", { name, exact: true });

/** Drags across the text of a block in the rich editor, as a person selects with the mouse. */
export async function dragSelect(page: Page, block: Locator, from = 4, to = 240) {
  await block.scrollIntoViewIfNeeded();
  const box = (await block.boundingBox())!;
  const y = box.y + Math.min(12, box.height / 2);
  await page.mouse.move(box.x + from, y);
  await page.mouse.down();
  await page.mouse.move(box.x + Math.min(to, box.width - 2), y, { steps: 8 });
  await page.mouse.up();
}

/** Puts the caret at the end of a block in Edit mode and types there. */
export async function typeAtEnd(page: Page, block: Locator, text: string) {
  await expect(editor(page)).toHaveAttribute("contenteditable", "true");
  const before = (await block.textContent())!;
  // Click just past the last character. Clicking and then pressing End races ProseMirror's own selection update.
  // A picture, diagram, or formula drawn above the block can move it between the measurement and the click, so
  // the click is tried again until the caret is at the end of this block; typing follows the caret, not the layout.
  await expect(async () => {
    await block.scrollIntoViewIfNeeded();
    const end = await block.evaluate((el) => {
      const range = document.createRange();
      range.selectNodeContents(el);
      const last = [...range.getClientRects()].at(-1)!;
      return { x: last.right + 2, y: last.top + last.height / 2 };
    });
    await page.mouse.click(end.x, end.y);
    expect(await block.evaluate((el) => {
      const selection = getSelection();
      if (!selection?.isCollapsed || !selection.anchorNode || !el.contains(selection.anchorNode)) return false;
      const rest = document.createRange();
      rest.selectNodeContents(el);
      rest.setStart(selection.anchorNode, selection.anchorOffset);
      return rest.toString() === "";
    })).toBe(true);
  }).toPass({ timeout: 10_000 });
  await page.keyboard.type(text);
  await expect(block).toHaveText(before + text);
}
