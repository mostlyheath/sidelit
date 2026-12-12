// A code or other text file on another machine (SID-100), on the mocked machine in mock.ts: handed over by an agent
// there, taken from what waits there, or reached by a link from a document open from there. It opens in Source, read
// only, highlighted, and nothing is ever asked of this Mac about it: no request, note, checkpoint, or baseline.
import type { Page } from "@playwright/test";
import { BASE, editor, expect, modeButton, tabButton, tabs, test, toolbar, type Mock } from "./fixtures";
import type { MockConfig } from "./mock";

const REPORT = "remote://arthur/home/me/report.md";
const SERVER = "remote://arthur/home/me/src/server.rs";
const SETTINGS = "remote://arthur/home/me/settings.yaml";
const DEPLOY = "remote://arthur/home/other/deploy.sh";
const HIDDEN = "remote://arthur/home/me/.config/tool.toml";
const TOO_OLD = "The Sidelit host on that machine is too old to open code and text files. Run the install line there again, then sidelit-host stop there; Sidelit starts the new host when it reconnects.";
const REPORT_TEXT = `# Overnight report

The fault is in [the handler](src/server.rs#L42), set up by [the settings](settings.yaml).

It is started by [the deploy script](../other/deploy.sh), and drawn on [the status page](status.html).

Its key is named in [the tool settings](.config/tool.toml).
`;
// Forty-four lines, with the handler on line 42.
const SERVER_TEXT = "// # The server, not a heading\nuse std::net::TcpListener;\n\n"
  + Array.from({ length: 38 }, (_, i) => `const LIMIT_${i}: usize = ${i};\n`).join("")
  + "fn handle(stream: std::net::TcpStream) {\n    let greeting = \"hello\";\n}\n";
const PI = { id: "there-1", label: "Pi on arthur", projectRoot: "remote://arthur/home/me", busy: false, connected: true };
const REMOTE: MockConfig["remote"] = {
  machines: ["arthur", "zaphod"],
  files: { [REPORT]: REPORT_TEXT, [SERVER]: SERVER_TEXT, [SETTINGS]: "port: 8080\nworkers: 4\n", [DEPLOY]: "#!/bin/sh\nexec server\n", [HIDDEN]: "key = \"in the keychain\"\n" },
  // A Pi session there, which could take a request about the report.
  pi: { arthur: [PI] },
};
// Recovery on, so a checkpoint is written whenever there is something to write.
const CONFIG: MockConfig = { ...BASE, remote: REMOTE, recovery: "on", storage: { remoteMachines: JSON.stringify(["arthur"]) } };

const source = (page: Page) => page.locator(".monaco-editor");
const lines = (page: Page) => source(page).locator(".view-lines");
const footer = (page: Page) => page.getByRole("region", { name: "Status" });
const sidebar = (page: Page) => page.getByRole("complementary", { name: "Document sidebar" });
const section = (page: Page, name: string) => sidebar(page).getByRole("region", { name });
const thereTab = (page: Page, name: string) => tabs(page).getByRole("button", { name: `${name} on arthur` });
const LAZY = { timeout: 30_000 };

/** An agent on arthur runs `sidelit -- report.md`. */
async function reportOpen(page: Page, mock: Mock) {
  await mock.fromHost("arthur", [{ path: REPORT, directory: false, source: false, stops: [], append: false }]);
  await tabButton(page, "report.md").click();
  await expect(thereTab(page, "report.md")).toHaveAttribute("aria-current", "page");
  await expect(editor(page)).toContainText("The fault is in");
}

test.use({ config: CONFIG });

// Whatever a test does: no local command is asked about a remote identity (a checkpoint, a baseline, a note, and a
// request to this Mac's Pi are each one), nothing is written, and nothing is asked of Pi or a pane about the code file.
test.afterEach(async ({ mock }) => {
  expect(await mock.localCallsWithRemote()).toEqual([]);
  expect(await mock.documentWrites()).toEqual([]);
  const about = (await mock.calls()).filter((call) => ["remote_agent_targets", "pane_targets", "remote_send", "pane_send", "remote_request_baseline"].includes(call.cmd))
    .filter((call) => /\.(rs|yaml|sh|toml)"/.test(JSON.stringify(call.args)));
  expect(about).toEqual([]);
});

test("a code file an agent hands over opens in Source, read only, highlighted, at the passage", async ({ page, mock }) => {
  await mock.fromHost("arthur", [{ path: SERVER, directory: false, source: false, stops: [{ find: "fn handle" }], append: false }]);
  await tabButton(page, "server.rs").click();
  await expect(thereTab(page, "server.rs")).toHaveAttribute("aria-current", "page");
  await expect(lines(page)).toContainText("fn handle", LAZY);
  await expect(source(page).locator(".line-numbers.active-line-number")).toHaveText("42");
  await expect(thereTab(page, "server.rs")).toHaveAttribute("title", "/home/me/src/server.rs on arthur");
  await expect(footer(page)).toContainText("On arthur · read only");
  // Source only: Read and Edit are off, each with its reason, by button and by key.
  await expect(modeButton(page, "Source")).toHaveAttribute("aria-pressed", "true");
  await expect(modeButton(page, "Read")).toHaveAttribute("aria-disabled", "true");
  await expect(modeButton(page, "Read")).toHaveAccessibleDescription("Only Markdown opens in Read");
  await expect(modeButton(page, "Edit")).toHaveAttribute("aria-disabled", "true");
  await expect(modeButton(page, "Edit")).toHaveAccessibleDescription("On arthur: read only");
  await page.keyboard.press("Control+1");
  await page.keyboard.press("Control+2");
  await expect(modeButton(page, "Source")).toHaveAttribute("aria-pressed", "true");
  // Highlighted as Rust: keywords and strings take their own colors.
  await expect.poll(() => lines(page).locator("span[class^=mtk]").evaluateAll((spans) => new Set(spans.map((s) => s.className)).size)).toBeGreaterThan(2);
  // Typing, Save, Save As, and every way to a request change and send nothing.
  await source(page).locator(".view-line").last().click();
  await page.keyboard.type("typed here");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Control+s");
  await page.keyboard.press("Control+Shift+s");
  await page.keyboard.press("Control+Shift+a");
  for (const action of ["save", "save-as", "mode-edit", "mode-read", "compare", "links", "inspect", "request", "notes"]) await mock.emit("menu-action", action);
  await expect(lines(page)).not.toContainText("typed here");
  await expect(tabs(page).getByRole("img")).toHaveCount(0);
  await expect(toolbar(page).getByRole("button", { name: /^Save|^Request|^Inspect/ })).toHaveCount(0);
  await expect(page.getByRole("group", { name: "Ask about selection" })).toHaveCount(0);
  await expect(page.getByRole("region", { name: "Sidelit request" })).toHaveCount(0);
  await page.keyboard.press("Control+k");
  await page.keyboard.type("Request");
  await expect(page.getByRole("dialog").getByText("Not for a code or text file").first()).toBeVisible();
  await page.keyboard.press("Escape");
  // Rust granted it because the agent asked; the window opened and watched it without asking the person.
  expect(await mock.calls("remote_choose")).toEqual([]);
  expect((await mock.calls("remote_watch")).map((call) => call.args.id)).toContain(SERVER);
  for (const cmd of ["save_document", "save_copy", "remote_agent_targets", "remote_send", "store_review", "send_review", "store_baseline"]) expect(await mock.calls(cmd), cmd).toEqual([]);
  expect(await page.evaluate((id) => window.__mock.remote.disk[id], SERVER)).toBe(SERVER_TEXT);
});

test("it follows a change there, marked in memory only", async ({ page, mock }) => {
  await mock.fromHost("arthur", [{ path: SETTINGS, directory: false, source: false, stops: [], append: false }]);
  await tabButton(page, "settings.yaml").click();
  await expect(lines(page)).toContainText("workers: 4", LAZY);
  await mock.changeRemote(SETTINGS, "port: 8080\nworkers: 8\n");
  await expect(lines(page)).toContainText("workers: 8");
  await expect(page.locator(".changes-summary")).toContainText("1 change");
  await expect(page.getByRole("button", { name: "Revert this" })).toHaveCount(0);
  await page.getByRole("button", { name: "Mark reviewed" }).click();
  await expect(page.locator(".changes-summary")).toHaveCount(0);
  for (const cmd of ["store_baseline", "load_baseline"]) expect((await mock.calls(cmd)).filter((call) => JSON.stringify(call.args).includes("settings.yaml")), cmd).toEqual([]);
});

test("a link from a report there opens the code file at its line, by Rust's rule and without a question", async ({ page, mock }) => {
  await reportOpen(page, mock);
  await editor(page).getByRole("link", { name: "the handler" }).click();
  await expect(thereTab(page, "server.rs")).toHaveAttribute("aria-current", "page");
  await expect(lines(page)).toContainText("fn handle", LAZY);
  await expect(source(page).locator(".line-numbers.active-line-number")).toHaveText("42");
  await expect(modeButton(page, "Edit")).toHaveAttribute("aria-disabled", "true");
  // The window gave Rust the open document and the link as written, and opened only the identity Rust returned.
  expect((await mock.calls("remote_linked")).map((call) => call.args)).toEqual([{ document: REPORT, reference: "src/server.rs#L42" }]);
  expect((await mock.calls("remote_open")).map((call) => call.args.id)).toEqual([REPORT, SERVER]);
  expect(await mock.calls("remote_choose")).toEqual([]);
  expect(await mock.calls("open_link")).toEqual([]);
  // The report could go to Pi there; the code file cannot, and was never asked about.
  expect((await mock.calls("remote_agent_targets")).map((call) => call.args.id)).toEqual([REPORT]);

  // A YAML file beside the report the same way.
  await thereTab(page, "report.md").click();
  await editor(page).getByRole("link", { name: "the settings" }).click();
  await expect(thereTab(page, "settings.yaml")).toHaveAttribute("aria-current", "page");
  await expect(lines(page)).toContainText("workers: 4", LAZY);
});

test("a link to a file outside the report's folder says so and opens nothing", async ({ page, mock }) => {
  await reportOpen(page, mock);
  await editor(page).getByRole("link", { name: "the deploy script" }).click();
  await expect(page.getByText("That file is outside this document's folder and the folders Sidelit may read on that machine.")).toBeVisible();
  await expect(tabs(page).getByRole("button", { name: /deploy\.sh/ })).toHaveCount(0);
  expect((await mock.calls("remote_linked")).map((call) => call.args)).toEqual([{ document: REPORT, reference: "../other/deploy.sh" }]);
  expect((await mock.calls("remote_open")).map((call) => call.args.id)).toEqual([REPORT]);
  expect(await mock.calls("remote_choose")).toEqual([]);
  expect(await page.evaluate(() => window.__mock.remote.grants)).toEqual([REPORT]);
});

test("a link to a page there is refused in the window, and Rust is not asked", async ({ page, mock }) => {
  await reportOpen(page, mock);
  await editor(page).getByRole("link", { name: "the status page" }).click();
  await expect(page.getByText("HTML and MDX pages do not open from arthur. Markdown, code, and text files there do.")).toBeVisible();
  for (const cmd of ["remote_linked", "remote_choose", "open_link"]) expect(await mock.calls(cmd), cmd).toEqual([]);
});

test.describe("a host from before code and text files", () => {
  test.use({ config: { ...CONFIG, remote: { ...REMOTE, noText: ["arthur"] } } });

  test("is asked for nothing new, and the link says how to update it", async ({ page, mock }) => {
    await reportOpen(page, mock);
    await editor(page).getByRole("link", { name: "the handler" }).click();
    await expect(page.getByText(TOO_OLD)).toBeVisible();
    await expect(tabs(page).getByRole("button", { name: /server\.rs/ })).toHaveCount(0);
    expect((await mock.calls("remote_open")).map((call) => call.args.id)).toEqual([REPORT]);
    // Markdown there is as before.
    await expect(editor(page)).toContainText("The fault is in");
    await expect(modeButton(page, "Read")).toHaveAttribute("aria-pressed", "true");
  });
});

test("a link to a hidden file opens once the person allows it in Rust's own dialog", async ({ page, mock }) => {
  await reportOpen(page, mock);
  await editor(page).getByRole("link", { name: "the tool settings" }).click();
  await expect(thereTab(page, "tool.toml")).toHaveAttribute("aria-current", "page");
  await expect(lines(page)).toContainText("in the keychain", LAZY);
  // The window asked as for any link: the question is Rust's, and the window has no part in it.
  expect((await mock.calls("remote_linked")).map((call) => call.args)).toEqual([{ document: REPORT, reference: ".config/tool.toml" }]);
  expect(await mock.calls("remote_choose")).toEqual([]);
});

test.describe("the person says no to a hidden file", () => {
  test.use({ config: { ...CONFIG, remote: { ...REMOTE, decline: true } } });

  test("and nothing opens, and nothing more is said", async ({ page, mock }) => {
    await reportOpen(page, mock);
    await editor(page).getByRole("link", { name: "the tool settings" }).click();
    await expect.poll(async () => (await mock.calls("remote_linked")).length).toBe(1);
    // A link to a file that is not hidden still opens, so by then the answer about the hidden one has been dealt with.
    await editor(page).getByRole("link", { name: "the settings", exact: true }).click();
    await expect(thereTab(page, "settings.yaml")).toHaveAttribute("aria-current", "page");
    await expect(tabs(page).getByRole("button", { name: /tool\.toml/ })).toHaveCount(0);
    await expect(page.getByText(/could not open that file|Something went wrong|outside this document/)).toHaveCount(0);
    expect((await mock.calls("remote_open")).map((call) => call.args.id)).toEqual([REPORT, SETTINGS]);
    expect(await page.evaluate(() => window.__mock.remote.grants)).toEqual([REPORT, SETTINGS]);
  });
});

test("a code file open when its machine comes back as an older host keeps its text, says why, and follows again after the update", async ({ page, mock }) => {
  await mock.fromHost("arthur", [{ path: SETTINGS, directory: false, source: false, stops: [], append: false }]);
  await tabButton(page, "settings.yaml").click();
  await expect(lines(page)).toContainText("workers: 4", LAZY);
  await expect(footer(page)).toContainText("On arthur · read only");
  // The host there is replaced by an older one of the same machine and folder: Rust asks it nothing about this file.
  await mock.setRemote({ machine: "arthur", state: "notConnected", reason: "The connection to the Sidelit host was lost." });
  await mock.setTextFiles("arthur", false);
  await mock.changeRemote(SETTINGS, "port: 8080\nworkers: 16\n");
  await mock.setRemote({ machine: "arthur", state: "connected", version: "0.12.20" });
  await expect(footer(page)).toContainText("The Sidelit host on arthur is too old to read this file. Showing what Sidelit last read.");
  await expect(footer(page).getByRole("button", { name: "Copy Install Line" })).toBeVisible();
  await expect(footer(page).locator(".status-text")).toHaveAttribute("title", new RegExp(`^${TOO_OLD.replace(/[.;]/g, "\\$&")} curl `));
  await expect(lines(page)).toContainText("workers: 4");
  await expect(footer(page).getByRole("button", { name: "Open Again" })).toHaveCount(0);
  // Updated and stopped there, the new host answers, and the tab follows the file again by itself.
  await mock.setRemote({ machine: "arthur", state: "notConnected", reason: "The connection to the Sidelit host was lost." });
  await mock.setTextFiles("arthur", true);
  await mock.setRemote({ machine: "arthur", state: "connected", version: "0.12.21" });
  await expect(lines(page)).toContainText("workers: 16");
  await expect(footer(page)).not.toContainText("too old");
  await expect(footer(page)).toContainText("On arthur · read only");
  await mock.changeRemote(SETTINGS, "port: 8080\nworkers: 32\n");
  await expect(lines(page)).toContainText("workers: 32");
});

test.describe("a code file waiting on arthur", () => {
  const WAITING = [{ id: "a1", path: SERVER, at: Math.floor(Date.now() / 1000) - 5 * 60, walk: false, stops: [{ find: "fn handle" }] }];
  test.use({ config: { ...CONFIG, remote: { ...REMOTE, waiting: { arthur: WAITING } } } });

  test("is listed like any document, opens from the list in Source, and is then listed as open", async ({ page, mock }) => {
    await reportOpen(page, mock);
    const row = section(page, "Waiting").getByRole("button", { name: /^server\.rs/ });
    await expect(row).toBeVisible();
    await row.click();
    expect((await mock.calls("remote_take")).map((call) => call.args)).toEqual([{ machine: "arthur", entry: "a1" }]);
    await expect(thereTab(page, "server.rs")).toHaveAttribute("aria-current", "page");
    await expect(lines(page)).toContainText("fn handle", LAZY);
    await expect(modeButton(page, "Source")).toHaveAttribute("aria-pressed", "true");
    await expect(section(page, "Open").getByRole("button", { name: "server.rs" })).toHaveAttribute("aria-current", "page");
    await expect(section(page, "Open").getByRole("button")).toHaveCount(2);
    await expect(section(page, "Waiting")).toHaveCount(0);
  });
});
