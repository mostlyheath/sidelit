// Every view the view checks visit, each a function that drives the app on the mock to that state.
// To add one: give it a name, the mock config it starts from (over BASE), and the steps that reach it.
// Mark it `empty` if it is a view with no content, and give it `slow` if a backend answer fills it.
import { readFileSync } from "node:fs";
import type { Locator, Page } from "@playwright/test";
import type { MockConfig } from "../mock";
import { BASE, IDEAS, IDEAS_TEXT, Mock, PI, PLAN, PLAN_TEXT, ROOT, dragSelect, editor, expect, modeButton, tabButton, tabs, toolbar, typeAtEnd } from "../fixtures";
import { SWITCHES } from "../../src/shown";
import type { FeedbackMessage } from "../../src/inspection";

export interface Setting {
  name: string;
  theme: "stillwater-deep" | "stillwater-light";
  viewport: { width: number; height: number };
  /** Run on every pull request (`pnpm test:browser`); the others only in the full matrix (`pnpm test:views`). */
  everyRun: boolean;
  /** Leave the view alone for ten seconds here. Once per view is enough: nothing a theme or width changes starts an animation. */
  idle: boolean;
}

// Both Stillwater themes, at a wide window and at the minimum window (DESIGN.md, Layout).
export const SETTINGS: Setting[] = [
  { name: "Deep 1280", theme: "stillwater-deep", viewport: { width: 1280, height: 800 }, everyRun: true, idle: true },
  { name: "Light 720", theme: "stillwater-light", viewport: { width: 720, height: 480 }, everyRun: true, idle: false },
  { name: "Deep 720", theme: "stillwater-deep", viewport: { width: 720, height: 480 }, everyRun: false, idle: false },
  { name: "Light 1280", theme: "stillwater-light", viewport: { width: 1280, height: 800 }, everyRun: false, idle: false },
];

// A flowchart too wide for the column, which is what Expand is for.
const DIAGRAM = `${ROOT}/flow.md`;
const DIAGRAM_TEXT = "# Flow\n\nHow a request moves.\n\n```mermaid\nflowchart LR\n"
  + ["Client", "Gateway", "Authorize", "Queue", "Worker", "Store", "Index", "Search", "Report", "Notify the owner", "Archive"]
    .map((step, at, steps) => at ? `  N${at - 1}[${steps[at - 1]}] --> N${at}[${step}]` : "").filter(Boolean).join("\n")
  + "\n```\n";

export interface View {
  name: string;
  /** Over BASE: the folder, the files, what is open, what the backend answers. */
  config?: Partial<MockConfig>;
  /** Steps from the started app to the view. */
  go?: (page: Page, mock: Mock) => Promise<void>;
  /** A view with no content: the region the empty check reads, and the frame around it that is not the view's to count (a title, a switcher). */
  empty?: { region: string; frame?: string };
  /**
   * A view a backend answer fills. `hold` is held once the app has started, or from the very start with
   * `atStart`; `go` drives to the waiting state (default: the view's own `go`), `waiting` is drawn while held,
   * and `arrived` once the answer is in.
   */
  slow?: { hold: string[]; atStart?: boolean; go?: (page: Page, mock: Mock) => Promise<void>; waiting: (page: Page) => Locator; arrived: (page: Page) => Locator };
}

const GUIDE = `${ROOT}/docs/guide.md`;
const LANDING = `${ROOT}/landing.html`;
const NOTES_MDX = `${ROOT}/notes.mdx`;
const BARE = `${ROOT}/bare.md`;
// Monaco and the MDX compiler load lazily. The first test to reach one after Vite starts waits for Vite to
// transform it, which on a loaded host takes longer than the default ten seconds.
const LAZY = { timeout: 30_000 };
const LINKS = `${ROOT}/links.md`;
const NOTES_MD = `${ROOT}/Notes.md`;
// The sample of GitHub alerts and footnotes, drawn while reading.
export const NOTES_SAMPLE = readFileSync(new URL("../../samples/Notes.md", import.meta.url), "utf8");
// A README as an agent writes one, with the raw HTML that is drawn while reading.
export const README_MD = `${ROOT}/Readme.md`;
export const README_SAMPLE = readFileSync(new URL("../../samples/Readme.md", import.meta.url), "utf8");
// The images the sample shows, as image_data would return them; the SVG gives only a viewBox, 560 by 120.
const README_IMAGE = `${ROOT}/assets/sidelit.png`;
const README_SVG = `${ROOT}/assets/flow.svg`;
export const README_CONFIG: MockConfig = {
  ...BASE,
  files: { ...BASE.files, [README_MD]: README_SAMPLE, [README_IMAGE]: "", [README_SVG]: "" },
  images: {
    [README_IMAGE]: "data:image/png;base64," + readFileSync(new URL("../../samples/assets/sidelit.png", import.meta.url)).toString("base64"),
    [README_SVG]: { url: "data:image/svg+xml;base64," + readFileSync(new URL("../../samples/assets/flow.svg", import.meta.url)).toString("base64"), size: [560, 120] },
  },
  open: [README_MD],
};
const LARGE = `${ROOT}/large.md`;
// Just over the size limit for Edit, in few long paragraphs, so it draws quickly.
const LARGE_TEXT = "# Large\n\n" + Array.from({ length: 260 }, (_, i) => `Paragraph ${i}. ${"A sentence of plain words. ".repeat(38)}\n\n`).join("");

const LANDING_TEXT = `<!doctype html><html><head><style>body{font:16px sans-serif;margin:48px;max-width:640px}</style></head>
<body><h1>Ship calmer reviews</h1><p>A page an agent is drafting.</p><button id="cta">Get started</button></body></html>
`;
const MDX_TEXT = `# Release notes

A short page with **bold** text and \`inline code\`.

> Saves stay deliberate.

| Check | Result |
| --- | --- |
| tests | passed |
`;
const OLDER_PLAN = PLAN_TEXT
  .replace("The first paragraph says what this plan is for and who reads it.", "The first paragraph says what this plan is for.")
  .replace("The last paragraph is a short summary.", "The last paragraph.");

const FILES: Record<string, string> = {
  ...BASE.files,
  [LANDING]: LANDING_TEXT,
  [NOTES_MDX]: MDX_TEXT,
  [BARE]: "A document with no headings, only this paragraph.\n",
  [LINKS]: "# Links\n\nSee [the guide](docs/guide.md), [the plan](plan.md), and [a page that is gone](gone.md).\n",
};

const note = (n: number, intent: "edit" | "review" | "explain", text: string, instruction: string): FeedbackMessage => ({
  id: `note-${n}`, source: "sidelit", projectRoot: ROOT, intent, instruction,
  document: { path: PLAN, format: "markdown", revision: 0, diskHash: "x", capturedAt: "2026-12-03T10:00:00Z" },
  selection: { type: "text", text },
} as FeedbackMessage);
const NOTES = [
  note(1, "edit", "The first paragraph says what this plan is for and who reads it.", "Say who reads it first."),
  note(2, "review", "The second paragraph explains how the work is split between people.", ""),
];

const menu = (mock: Mock, action: string) => mock.emit("menu-action", action);
/** Settings (SID-109): open the window and choose one of its four sections. */
const settingsSection = async (page: Page, mock: Mock, name: string) => {
  await menu(mock, "settings");
  const d = page.getByRole("dialog", { name: "Settings" });
  await expect(d).toBeVisible();
  await d.getByRole("tab", { name }).click();
  await expect(d.getByRole("tab", { name, selected: true })).toBeFocused();
};
const composer = (page: Page) => page.getByRole("region", { name: "Sidelit request" });
const selectionActions = (page: Page) => page.getByRole("group", { name: "Ask about selection" });
const sidebar = (page: Page) => page.getByRole("complementary", { name: "Document sidebar" });
/** A narrow window starts with the sidebar closed (src/layout.ts); a sidebar view opens it first. */
async function showSidebar(page: Page, mock: Mock) {
  if (!(await sidebar(page).isVisible())) await menu(mock, "sidebar");
  await expect(sidebar(page)).toBeVisible();
}
async function sidebarView(page: Page, mock: Mock, name: string) {
  await showSidebar(page, mock);
  await sidebar(page).getByRole("group", { name: "Sidebar view" }).getByRole("button", { name, exact: true }).click();
}
const waiting = (page: Page) => page.locator(".waiting");

async function select(page: Page) {
  await dragSelect(page, editor(page).getByText("The second paragraph explains"), 4, 300);
  await expect(selectionActions(page)).toBeVisible();
}
async function quote(page: Page, intent: "Explain" | "Review" | "Change" = "Change") {
  await select(page);
  await selectionActions(page).getByRole("button", { name: intent }).click();
  await expect(composer(page)).toBeVisible();
}
async function send(page: Page) {
  await quote(page);
  await composer(page).getByRole("textbox", { name: "Request instruction" }).fill("Make this one sentence.");
  await composer(page).getByRole("button", { name: "Send to Pi" }).click();
  // The mock accepts on the first poll; the view is the request Pi is working on.
  await expect(composer(page).getByRole("status").filter({ hasText: "Pi is working on it" })).toBeVisible();
}
// Pi's answer to an Explain, as an agent writes one: paragraphs, a list, a code span, and a long line.
export const ANSWER_TEXT = `The second paragraph splits the work by person rather than by task, so each owner carries one part from outline to review.

Read that way, the plan says three things:
  1. Each person writes the part they own.
  2. Someone else reviews it, so no part is reviewed by its writer.
  3. The summary is written last, after both reviews.

The split is clear about ownership but quiet about deadlines: nothing says when the outline review must finish, which is the step every later one waits on. A line such as \x60Review the outline by Friday\x60 would close that gap without changing the structure.`;
const ANSWERS = { targets: [{ ...PI, answers: true }], answer: { state: "answered" as const, text: ANSWER_TEXT } };
async function answered(page: Page, mock: Mock) {
  await quote(page, "Explain");
  await composer(page).getByRole("button", { name: "Send to Pi" }).click();
  await mock.settle();
  await expect(composer(page).getByRole("region", { name: "Pi’s answer" })).toBeVisible();
}
async function conflict(page: Page, mock: Mock) {
  await modeButton(page, "Edit").click();
  await typeAtEnd(page, editor(page).getByText("The first paragraph says"), " Mine.");
  await mock.changeOnDisk(PLAN, PLAN_TEXT.replace("The last paragraph is a short summary.", "The last paragraph was changed by another program."));
  await expect(page.getByRole("region", { name: "The file differs from your draft" })).toBeVisible();
}
async function openDocument(page: Page, mock: Mock, path: string) {
  await mock.queue([{ chosen: true, path, directory: false, source: false, stops: [], append: false }]);
  await expect(tabButton(page, path.split("/").pop()!)).toHaveAttribute("aria-current", "page");
}
const previewFrame = (page: Page) => page.frameLocator(".preview-frame");

// A machine Rex lists, with the Sidelit host serving a report an agent wrote there.
const THERE = "remote://arthur/home/me/report.md";
const THERE_TEXT = `# Overnight report

First finding, written by an agent on arthur.

![chart of the run](chart.png)

Last finding.
`;
const REMOTE: MockConfig["remote"] = { machines: ["arthur", "zaphod"], files: { [THERE]: THERE_TEXT, "remote://arthur/home/me/reports/plan.md": "# Plan\n" } };
/** The agent on arthur hands the report over; Rust grants it and queues the request. */
async function openThere(page: Page, mock: Mock) {
  await mock.fromHost("arthur", [{ path: THERE, directory: false, source: false, stops: [], append: false }]);
  await tabButton(page, "report.md").click();
  await expect(tabs(page).getByRole("button", { name: "report.md on arthur" })).toHaveAttribute("aria-current", "page");
  await expect(editor(page)).toContainText("First finding");
}

// The machine switcher (SID-102): arthur with documents waiting, zaphod not reachable. A narrow window closes the
// sidebar, so each view opens it.
const MACHINES: Partial<MockConfig> = {
  storage: { remoteMachines: JSON.stringify(["arthur", "zaphod"]) },
  remote: {
    ...REMOTE,
    states: { zaphod: { machine: "zaphod", state: "notConnected", reason: "This Mac could not reach the Sidelit host." } },
    waiting: {
      arthur: [
        { id: "a1", path: "remote://arthur/home/me/reports/plan.md", at: Math.floor(Date.now() / 1000) - 7 * 60, walk: true },
        { id: "b2", path: "remote://arthur/home/me/reports/2026-12-07-a-long-name-for-an-overnight-run.md", at: Math.floor(Date.now() / 1000) - 3 * 3600, walk: false },
        { id: "c3", path: "remote://arthur/home/me/reports/notes.md", at: Math.floor(Date.now() / 1000) - 2 * 86400, walk: false },
      ],
    },
  },
};
const machineControl = (page: Page) => page.locator(".machine-control");
async function sidebarOpen(page: Page) {
  if (!(await page.locator("aside.sidebar").count())) await toolbar(page).getByRole("button", { name: "Toggle sidebar" }).click();
  await expect(machineControl(page)).toBeVisible();
}

// An agent on arthur handed three documents over while Sidelit was away; arthur is a machine the person uses.
const HANDED_AT = Math.floor(Date.now() / 1000);
const HANDED: Partial<MockConfig> = {
  storage: { remoteMachines: JSON.stringify(["arthur"]) },
  remote: {
    ...REMOTE,
    waiting: {
      arthur: [
        { id: "a1", path: THERE, at: HANDED_AT - 7 * 60, walk: true },
        { id: "b2", path: "remote://arthur/home/me/reports/plan.md", at: HANDED_AT - 3 * 3600, walk: false },
        { id: "c3", path: "remote://arthur/home/me/reports/2026-12-07-a-long-name-for-an-overnight-run.md", at: HANDED_AT - 2 * 86400, walk: false },
      ],
    },
  },
};
const waitingNotice = (page: Page) => page.getByRole("region", { name: "Status" }).getByRole("status").filter({ hasText: "waiting" });

/** All six Show switches on. */
export const ALL_SHOWN = JSON.stringify(Object.fromEntries(SWITCHES.map((s) => [s.name, true])));

export const VIEWS: View[] = [
  {
    name: "welcome",
    config: { root: "", open: [] },
    go: async (page) => { await expect(page.getByRole("heading", { name: "Open a Markdown, PDF, HTML, or MDX document." })).toBeVisible(); },
    empty: { region: "main.main" },
  },
  {
    name: "clipboard in Read",
    config: { root: "", open: [], clipboard: "# Terminal output\n\n| Task | Result |\n| --- | --- |\n| Build | Passed |\n\n```sh\npnpm check\n```\n" },
    go: async (page, mock) => {
      await menu(mock, "clipboard");
      await expect(editor(page).getByRole("table")).toContainText("Passed");
    },
  },
  {
    name: "document in Read",
    // A second document opens while the first is on screen.
    slow: {
      hold: ["open_document"],
      go: async (page, mock) => { await mock.queue([{ chosen: true, path: IDEAS, directory: false, source: false, stops: [], append: false }]); },
      waiting: (page) => editor(page).getByRole("heading", { name: "Plan" }),
      arrived: (page) => editor(page).getByRole("heading", { name: "Ideas" }),
    },
  },
  {
    name: "document in Read, all shown",
    config: { storage: { shown: ALL_SHOWN } },
  },
  {
    name: "alerts and footnotes in Read",
    config: { files: { ...BASE.files, [NOTES_MD]: NOTES_SAMPLE }, open: [NOTES_MD] },
    go: async (page) => { await expect(editor(page).locator(".sidelit-alert-title").first()).toBeVisible(); },
  },
  {
    name: "a README with raw HTML in Read",
    config: README_CONFIG,
    go: async (page) => { await expect(editor(page).locator(".sidelit-disclosure").first()).toBeVisible(); },
  },
  { name: "document in Edit", go: async (page) => { await modeButton(page, "Edit").click(); await expect(editor(page)).toHaveAttribute("contenteditable", "true"); } },
  {
    name: "document in Source",
    go: async (page) => { await modeButton(page, "Source").click(); await expect(page.locator(".monaco-editor .view-line").first()).toContainText("# Plan", LAZY); },
  },
  {
    // A code file: Source only, read only, highlighted; Read and Edit are off with their reasons.
    name: "code file in Source",
    config: { files: { ...BASE.files, [`${ROOT}/src/main.rs`]: "use std::env;\n\nfn main() {\n    let name = env::args().nth(1).unwrap_or_default();\n    println!(\"hello, {name}\");\n}\n" } },
    go: async (page, mock) => {
      await mock.queue([{ chosen: true, path: `${ROOT}/src/main.rs`, directory: false, source: false, stops: [{ find: "fn main" }], append: false }]);
      await expect(tabButton(page, "main.rs")).toHaveAttribute("aria-current", "page");
      await expect(page.locator(".monaco-editor .view-lines")).toContainText("println!", LAZY);
      await expect(modeButton(page, "Edit")).toHaveAttribute("aria-disabled", "true");
    },
  },
  {
    // Over 256 KiB: it opens in Source, Read draws it on request, and Edit is off with its reason.
    name: "document over 256 KiB in Read",
    config: { files: { ...BASE.files, [LARGE]: LARGE_TEXT } },
    go: async (page, mock) => {
      await mock.queue([{ chosen: true, path: LARGE, directory: false, source: false, stops: [], append: false }]);
      await expect(tabButton(page, "large.md")).toBeVisible();
      await expect(modeButton(page, "Source")).toHaveAttribute("aria-pressed", "true", LAZY);
      await modeButton(page, "Read").click();
      await expect(editor(page).getByRole("heading", { name: "Large" })).toBeVisible(LAZY);
      await expect(modeButton(page, "Edit")).toHaveAttribute("aria-disabled", "true");
    },
  },
  {
    name: "sidebar Files",
    go: async (page, mock) => {
      await showSidebar(page, mock);
      await sidebar(page).getByRole("button", { name: "docs" }).click();
      await expect(sidebar(page).getByRole("button", { name: "guide.md" })).toBeVisible();
    },
    slow: {
      hold: ["list_directory"],
      atStart: true,
      go: showSidebar,
      waiting: (page) => sidebar(page),
      arrived: (page) => sidebar(page).getByRole("button", { name: "plan.md" }),
    },
  },
  {
    name: "sidebar Files, a row's menu",
    go: async (page, mock) => {
      await showSidebar(page, mock);
      await sidebar(page).getByRole("button", { name: "ideas.md" }).click({ button: "right" });
      await expect(page.getByRole("menu", { name: "ideas.md" }).getByRole("menuitem", { name: "Reveal in Finder" })).toBeFocused();
    },
  },
  {
    name: "sidebar Files, empty folder",
    config: { files: {}, open: [] },
    go: async (page, mock) => { await showSidebar(page, mock); await expect(sidebar(page).getByText("No previewable documents in this folder.")).toBeVisible(); },
    empty: { region: "aside.sidebar", frame: ".workspace-heading, .sidebar-views" },
  },
  {
    name: "sidebar Outline",
    go: async (page, mock) => { await sidebarView(page, mock, "Outline"); await expect(sidebar(page).getByRole("button", { name: "Plan" })).toBeVisible(); },
  },
  {
    name: "sidebar Outline, no headings",
    config: { files: FILES, open: [BARE] },
    go: async (page, mock) => { await sidebarView(page, mock, "Outline"); await expect(sidebar(page).getByText("No headings in this document.")).toBeVisible(); },
    empty: { region: "aside.sidebar", frame: ".workspace-heading, .sidebar-views" },
  },
  {
    name: "sidebar Changed",
    config: { git: [{ path: PLAN, status: "modified" }, { path: GUIDE, status: "added" }] },
    go: async (page, mock) => { await sidebarView(page, mock, "Changed 2"); await expect(sidebar(page).getByRole("button", { name: /docs\/guide\.md/ })).toBeVisible(); },
  },
  {
    name: "sidebar Changed, nothing changed",
    go: async (page, mock) => { await sidebarView(page, mock, "Changed"); await expect(sidebar(page).getByText("No documents have changed since the last commit.")).toBeVisible(); },
    empty: { region: "aside.sidebar", frame: ".workspace-heading, .sidebar-views" },
  },
  {
    name: "sidebar Reading",
    config: { open: [], reading: [
      { path: PLAN, updated: 2, handed: 2 },
      { path: "/elsewhere/notes.md", updated: 1, seen: { at: 1, hash: "before" } },
    ] },
    go: async (page, mock) => { await sidebarView(page, mock, "Reading"); await expect(sidebar(page).getByRole("heading", { name: "Unread" })).toBeVisible(); },
  },
  {
    name: "sidebar Reading, empty",
    config: { open: [] },
    go: async (page, mock) => { await sidebarView(page, mock, "Reading"); await expect(sidebar(page).getByText("Documents you read or receive will appear here.")).toBeVisible(); },
    empty: { region: "aside.sidebar", frame: ".workspace-heading, .sidebar-views" },
  },
  {
    name: "sidebar Requests",
    go: async (page, mock) => {
      await send(page);
      await composer(page).getByRole("button", { name: "Hide" }).click();
      await sidebarView(page, mock, "Requests");
      await expect(sidebar(page).getByText("Make this one sentence.")).toBeVisible();
    },
  },
  {
    name: "sidebar Requests, all shown",
    config: { storage: { shown: ALL_SHOWN } },
    go: async (page, mock) => {
      await send(page);
      await composer(page).getByRole("button", { name: "Hide" }).click();
      await sidebarView(page, mock, "Requests");
      await expect(sidebar(page).getByText("Make this one sentence.")).toBeVisible();
    },
  },
  {
    name: "Quick Open",
    go: async (page) => {
      await page.keyboard.press("Control+p");
      await page.getByRole("dialog", { name: "Quick Open" }).getByRole("combobox").fill("md");
      await expect(page.getByRole("dialog", { name: "Quick Open" }).getByRole("option")).toHaveCount(3);
    },
    slow: {
      hold: ["search_documents"],
      waiting: (page) => page.getByRole("dialog", { name: "Quick Open" }).locator(".waiting"),
      arrived: (page) => page.getByRole("dialog", { name: "Quick Open" }).getByRole("option").first(),
      go: async (page) => {
        await page.keyboard.press("Control+p");
        await page.getByRole("dialog", { name: "Quick Open" }).getByRole("combobox").fill("md");
      },
    },
  },
  {
    name: "Quick Open, no match",
    go: async (page) => {
      await page.keyboard.press("Control+p");
      await page.getByRole("dialog", { name: "Quick Open" }).getByRole("combobox").fill("nothing like this");
      await expect(page.getByRole("dialog", { name: "Quick Open" }).getByText("No matching documents.")).toBeVisible();
    },
    empty: { region: "dialog.quick-open", frame: ".quick-mode, .quick-open label" },
  },
  {
    name: "Search in Files",
    go: async (page, mock) => {
      await menu(mock, "search");
      await page.getByRole("dialog", { name: "Search in Files" }).getByRole("combobox").fill("paragraph");
      await expect(page.getByRole("dialog", { name: "Search in Files" }).getByRole("option").first()).toBeVisible();
    },
    slow: {
      hold: ["search_contents"],
      go: async (page, mock) => {
        await menu(mock, "search");
        await page.getByRole("dialog", { name: "Search in Files" }).getByRole("combobox").fill("paragraph");
      },
      waiting: (page) => page.getByRole("dialog", { name: "Search in Files" }).locator(".waiting"),
      arrived: (page) => page.getByRole("dialog", { name: "Search in Files" }).getByRole("option").first(),
    },
  },
  {
    name: "Command Palette",
    go: async (page, mock) => { await menu(mock, "palette"); await expect(page.getByRole("dialog", { name: "Command Palette" }).getByRole("option").first()).toBeVisible(); },
  },
  { name: "selection actions", go: select },
  ...["Matches", "Moved", "Changed", "Closed"].map((state): View => ({
    name: "Show me " + state,
    config: { open: [PLAN, IDEAS] },
    go: async (page, mock) => {
      await select(page);
      await selectionActions(page).getByText("Show me…").click();
      await tabButton(page, "ideas.md").click();
      await dragSelect(page, editor(page).getByText("A list of things"));
      await selectionActions(page).getByText("Use as evidence").click();
      const word = editor(page).locator(".evidence-state");
      await expect(word).toHaveText("Matches");
      if (state === "Moved") await mock.changeOnDisk(IDEAS, "# More\n\n" + IDEAS_TEXT);
      if (state === "Changed") await mock.changeOnDisk(IDEAS, "# Ideas\n");
      if (state === "Closed") {
        await tabButton(page, "ideas.md").hover();
        await tabs(page).getByRole("button", { name: "Close ideas.md" }).click();
      }
      await expect(word).toHaveText(state);
    },
  })),
  {
    name: "composer, whole document",
    go: async (page) => { await toolbar(page).getByRole("button", { name: /^Request/ }).click(); await expect(composer(page)).toBeVisible(); },
    slow: {
      hold: ["agent_targets"],
      go: async (page) => { await toolbar(page).getByRole("button", { name: /^Request/ }).click(); },
      waiting: (page) => composer(page).getByRole("combobox", { name: "To" }),
      arrived: (page) => composer(page).getByRole("button", { name: /^to pi · notes/ }),
    },
  },
  { name: "composer with a quote", go: (page) => quote(page) },
  { name: "composer with a quote, all shown", config: { storage: { shown: ALL_SHOWN } }, go: (page) => quote(page) },
  { name: "composer, sent", go: send },
  {
    name: "composer, settled",
    go: async (page, mock) => {
      await send(page);
      await mock.settle();
      await expect(composer(page).getByRole("status").filter({ hasText: "Turn ended, not checked" })).toBeVisible();
    },
  },
  { name: "composer, answered", config: ANSWERS, go: answered },
  {
    // An Explain sent to a Claude Code session through its Sidelit hook, answered: Claude Code's words under it.
    name: "request to Claude Code, answered",
    config: { claude: [{ id: "claude-0123456789abcdef01234567", label: "Claude Code", projectRoot: ROOT, busy: false, connected: true, route: "claude", agent: "claude", why: null, answers: true }], claudeAnswer: { state: "answered", text: ANSWER_TEXT } },
    go: async (page, mock) => {
      await quote(page, "Explain");
      await composer(page).getByRole("combobox").selectOption({ label: "Claude Code hook · ready" });
      await composer(page).getByRole("button", { name: "Send to Claude Code" }).click();
      await mock.settle();
      await expect(composer(page).getByRole("region", { name: "Claude Code’s answer" })).toBeVisible();
    },
  },
  {
    name: "sidebar Requests, answered",
    config: ANSWERS,
    go: async (page, mock) => {
      await answered(page, mock);
      await composer(page).getByRole("button", { name: "Hide" }).click();
      await sidebarView(page, mock, "Requests");
      await sidebar(page).locator(".request-history summary").first().click();
      await expect(sidebar(page).getByRole("region", { name: "Pi’s answer" })).toBeVisible();
    },
  },
  {
    name: "Notes",
    config: { review: { version: 1, notes: NOTES } },
    go: async (page, mock) => { await menu(mock, "notes"); await expect(page.locator(".review-panel").getByText("Say who reads it first.")).toBeVisible(); },
    slow: {
      hold: ["load_review"],
      go: async (page, mock) => { await menu(mock, "notes"); },
      waiting: (page) => page.locator(".review-panel"),
      arrived: (page) => page.locator(".review-panel").getByText("Say who reads it first."),
    },
  },
  {
    name: "Notes, all shown",
    config: { review: { version: 1, notes: NOTES }, storage: { shown: ALL_SHOWN } },
    go: async (page, mock) => { await menu(mock, "notes"); await expect(page.locator(".review-panel").getByText("Say who reads it first.")).toBeVisible(); },
  },
  {
    name: "Notes, sent to Claude Code",
    config: { review: { version: 1, notes: NOTES }, claude: [{ id: "claude-0123456789abcdef01234567", label: "Claude Code", projectRoot: ROOT, busy: false, connected: true, route: "claude", agent: "claude", why: null, answers: false }], report: { files: [{ path: PLAN, status: "modified" }], incomplete: false } },
    go: async (page, mock) => {
      await menu(mock, "notes");
      const panel = page.locator(".review-panel");
      await panel.getByRole("checkbox", { name: "Select note 1" }).check();
      await panel.getByRole("checkbox", { name: /Send the captured versions/ }).check();
      await panel.getByRole("combobox", { name: "Session for notes" }).selectOption({ label: "Claude Code hook · ready" });
      await panel.getByRole("button", { name: "Send 1 to Claude Code" }).click();
      await mock.settle();
      await expect(panel.getByRole("status").filter({ hasText: "Turn ended, not checked." })).toBeVisible();
    },
  },
  {
    name: "Notes, none",
    go: async (page, mock) => { await menu(mock, "notes"); await expect(page.locator(".review-panel").getByText("Select text, then choose")).toBeVisible(); },
    empty: { region: ".review-panel", frame: ".feedback-heading, .feedback-footer, .feedback-status, .feedback-target-row" },
  },
  {
    name: "Changes bar",
    config: { baselines: { [PLAN]: OLDER_PLAN } },
    go: async (page) => { await expect(page.getByRole("region", { name: "Changes bar" })).toBeVisible(); },
  },
  {
    name: "Find",
    go: async (page) => {
      await page.keyboard.press("Control+f");
      await page.getByRole("textbox", { name: "Find in document" }).fill("paragraph");
      await expect(page.getByRole("search", { name: "Find bar" }).getByRole("status")).toHaveText("1 of 3");
    },
  },
  { name: "changed on disk", go: conflict },
  {
    name: "comparison",
    go: async (page, mock) => {
      await conflict(page, mock);
      await page.getByRole("region", { name: "The file differs from your draft" }).getByRole("button", { name: "Compare" }).click();
      await expect(page.locator(".monaco-diff-editor .line-insert").first()).toBeVisible(LAZY);
    },
  },
  {
    name: "HTML preview",
    config: { files: FILES },
    go: async (page, mock) => {
      await openDocument(page, mock, LANDING);
      await expect(previewFrame(page).getByRole("heading", { name: "Ship calmer reviews" })).toBeVisible();
    },
    slow: {
      hold: ["publish_preview"],
      go: async (page, mock) => { await mock.queue([{ chosen: true, path: LANDING, directory: false, source: false, stops: [], append: false }]); },
      waiting: (page) => waiting(page),
      arrived: (page) => previewFrame(page).getByRole("heading", { name: "Ship calmer reviews" }),
    },
  },
  {
    name: "MDX split",
    config: { files: FILES },
    go: async (page, mock) => {
      await openDocument(page, mock, NOTES_MDX);
      await expect(previewFrame(page).getByRole("heading", { name: "Release notes" })).toBeVisible(LAZY);
      await expect(page.locator(".monaco-editor .view-line").first()).toContainText("# Release notes", LAZY);
    },
  },
  {
    name: "close with unsaved changes",
    go: async (page, mock) => {
      await modeButton(page, "Edit").click();
      await typeAtEnd(page, editor(page).getByText("The first paragraph says"), " Mine.");
      await menu(mock, "close");
      await expect(page.getByRole("dialog")).toBeVisible();
    },
  },
  {
    name: "Session & Recovery",
    go: async (page, mock) => { await menu(mock, "session"); await expect(page.getByRole("dialog", { name: "Session & Recovery" })).toBeVisible(); },
  },
  {
    // Settings (SID-29) is a window of four sections (SID-109), each with its own view so the checks run on all
    // four. General is where the window opens; the others are reached by their tab.
    name: "Settings, General",
    go: async (page, mock) => {
      await menu(mock, "settings");
      const d = page.getByRole("dialog", { name: "Settings" });
      await expect(d).toBeVisible();
      await expect(d.getByRole("tab", { name: "General", selected: true })).toBeVisible();
      await expect(d.getByRole("checkbox", { name: "Notify When a Document Arrives" })).toBeVisible();
    },
  },
  {
    name: "Settings, Appearance",
    go: async (page, mock) => {
      await settingsSection(page, mock, "Appearance");
      await expect(page.getByRole("dialog", { name: "Settings" }).getByLabel("Light theme")).toBeVisible();
    },
  },
  {
    name: "Settings, Fonts",
    go: async (page, mock) => {
      await settingsSection(page, mock, "Fonts");
      const d = page.getByRole("dialog", { name: "Settings" });
      for (const label of ["Interface font", "Reading font", "Code font"]) {
        const select = d.getByRole("combobox", { name: label });
        await expect(select).toBeVisible();
        await expect(select.locator("option").filter({ hasText: "Menlo" })).toHaveCount(1);
      }
      await expect(d.getByText("Exported pages and printing use Sidelit's own fonts.")).toBeVisible();
    },
  },
  {
    name: "Settings, Updates",
    go: async (page, mock) => {
      // The Updates section (SID-108) is part of the same window, so its switch is measured with the rest.
      await settingsSection(page, mock, "Updates");
      await expect(page.getByRole("dialog", { name: "Settings" }).getByRole("radiogroup", { name: "Channel" })).toBeVisible();
    },
  },
  {
    name: "a diagram opened larger",
    config: { files: { ...BASE.files, [DIAGRAM]: DIAGRAM_TEXT }, open: [DIAGRAM] },
    go: async (page) => {
      await editor(page).getByRole("button", { name: "Expand" }).click();
      await expect(page.getByRole("dialog", { name: "Diagram" }).locator("svg.pele")).toBeVisible();
    },
  },
  {
    name: "Keyboard Shortcuts",
    go: async (page, mock) => { await menu(mock, "shortcuts"); await expect(page.getByRole("dialog", { name: "Keyboard shortcuts" })).toBeVisible(); },
  },
  {
    name: "walkthrough",
    go: async (page, mock) => {
      await mock.queue([{ chosen: true, path: PLAN, directory: false, source: false, append: false, stops: [
        { find: "The second paragraph explains", note: "Start here: how the work is split." },
        { find: "The last paragraph", note: "Then the summary." },
      ] }]);
      await expect(page.getByText("Start here: how the work is split.")).toBeVisible();
    },
  },
  {
    name: "review waiting",
    go: async (page, mock) => {
      await mock.queue([{ path: PLAN, directory: false, source: false, stops: [], append: false, review: { id: "r1", from: "Claude Code" } }]);
      await expect(page.getByRole("region", { name: "Review bar" })).toContainText("Claude Code is waiting for your review.");
    },
  },
  {
    name: "review notes",
    go: async (page, mock) => {
      await mock.queue([{ path: PLAN, directory: false, source: false, stops: [], append: false, review: { id: "r1", from: "Claude Code" } }]);
      await expect(page.getByRole("region", { name: "Review bar" })).toBeVisible();
      await select(page);
      await selectionActions(page).getByRole("button", { name: "Note" }).click();
      const notes = page.getByRole("region", { name: "Review notes" });
      await notes.getByRole("textbox", { name: "Note 1" }).fill("Say who splits it, and when.");
      await notes.getByRole("button", { name: "Note on the whole document" }).click();
      await notes.getByRole("textbox", { name: "Note 2" }).fill("Add a date for each step.");
    },
  },
  {
    name: "Check Links",
    config: { files: FILES, open: [LINKS] },
    go: async (page, mock) => {
      await menu(mock, "links");
      await expect(page.getByRole("dialog", { name: "Check Links" }).getByText("1 of 3 local links need attention.")).toBeVisible();
    },
    slow: {
      hold: ["link_targets"],
      go: async (page, mock) => { await menu(mock, "links"); },
      waiting: (page) => page.getByRole("dialog", { name: "Check Links" }).locator(".waiting"),
      arrived: (page) => page.getByRole("dialog", { name: "Check Links" }).getByText("1 of 3 local links need attention."),
    },
  },
  {
    name: "Compare with Commit",
    go: async (page, mock) => { await menu(mock, "compare"); await expect(page.getByRole("dialog", { name: "Compare with a Commit" })).toBeVisible(); },
  },
  {
    name: "Dev Server",
    go: async (page, mock) => { await menu(mock, "server"); await expect(page.getByRole("dialog", { name: "Open development server" })).toBeVisible(); },
  },
  {
    name: "status footer",
    config: { storage: { shown: JSON.stringify({ "status-bar": true }) } },
    go: async (page) => { await expect(page.getByRole("region", { name: "Status" })).toBeVisible(); },
  },
  {
    name: "Open on Another Machine, machines",
    config: { remote: REMOTE },
    go: async (page, mock) => {
      await menu(mock, "remote");
      await expect(page.getByRole("dialog").getByRole("button", { name: /^arthur/ })).toBeVisible();
    },
    slow: {
      hold: ["remote_machines"],
      go: async (page, mock) => { await menu(mock, "remote"); },
      waiting: (page) => page.getByRole("dialog").locator(".waiting"),
      arrived: (page) => page.getByRole("dialog").getByRole("button", { name: /^arthur/ }),
    },
  },
  {
    name: "Open on Another Machine, host not installed",
    config: { remote: { ...REMOTE, states: { arthur: { machine: "arthur", state: "notInstalled" } } } },
    go: async (page, mock) => {
      await menu(mock, "remote");
      await page.getByRole("dialog").getByRole("button", { name: /^arthur/ }).click();
      await expect(page.getByRole("dialog").getByText("The Sidelit host is not installed on arthur.")).toBeVisible();
    },
  },
  {
    name: "Open on Another Machine, folder",
    config: { remote: REMOTE },
    go: async (page, mock) => {
      await menu(mock, "remote");
      await page.getByRole("dialog").getByRole("button", { name: /^arthur/ }).click();
      await expect(page.getByRole("dialog").getByRole("button", { name: /^report\.md/ })).toBeVisible();
    },
  },
  {
    name: "document on another machine",
    config: { remote: REMOTE },
    go: openThere,
  },
  {
    // A code file an agent there handed over: Source only, read only, and the footer says where it lives.
    name: "code file on another machine",
    config: { remote: { ...REMOTE, files: { ...REMOTE!.files, "remote://arthur/home/me/src/server.rs": "use std::net::TcpListener;\n\nfn serve() {\n    let listener = TcpListener::bind(\"127.0.0.1:0\");\n    println!(\"listening\");\n}\n" } } },
    go: async (page, mock) => {
      await mock.fromHost("arthur", [{ path: "remote://arthur/home/me/src/server.rs", directory: false, source: false, stops: [{ find: "fn serve" }], append: false }]);
      await tabButton(page, "server.rs").click();
      await expect(tabs(page).getByRole("button", { name: "server.rs on arthur" })).toHaveAttribute("aria-current", "page");
      await expect(page.locator(".monaco-editor .view-lines")).toContainText("println!", LAZY);
      await expect(modeButton(page, "Edit")).toHaveAttribute("aria-disabled", "true");
    },
  },
  {
    name: "documents waiting, notice",
    config: HANDED,
    go: async (page) => { await expect(waitingNotice(page)).toContainText("3 documents from arthur are waiting."); },
  },
  {
    name: "machine switcher, a machine chosen",
    config: MACHINES,
    go: async (page, mock) => { await openThere(page, mock); await sidebarOpen(page); await expect(machineControl(page)).toContainText("3 waiting"); },
  },
  {
    name: "machine switcher, menu with a machine not reachable",
    config: MACHINES,
    go: async (page, mock) => {
      await openThere(page, mock);
      await sidebarOpen(page);
      await machineControl(page).click();
      await expect(page.getByRole("dialog", { name: "Machines" })).toContainText("This Mac could not reach the Sidelit host.");
    },
  },
  {
    name: "machine switcher, all machines",
    config: { ...MACHINES, storage: { ...MACHINES.storage, remoteMachineLooks: JSON.stringify({ v: 1, tints: {}, shows: "all" }) } },
    go: async (page) => {
      await sidebarOpen(page);
      await expect(page.getByRole("region", { name: "Waiting on every machine" }).getByRole("button")).toHaveCount(3);
    },
  },
  {
    name: "machine switcher, tinted",
    config: { ...MACHINES, storage: { ...MACHINES.storage, remoteMachineLooks: JSON.stringify({ v: 1, tints: { arthur: "teal", zaphod: "purple" }, shows: "this" }) } },
    go: async (page, mock) => {
      await openThere(page, mock);
      await sidebarOpen(page);
      await machineControl(page).click();
      await expect(page.getByRole("dialog", { name: "Machines" })).toContainText("Tint for arthur: Teal");
    },
  },
  {
    name: "Install Command Line Tool",
    go: async (page, mock) => {
      await menu(mock, "command-line");
      await expect(page.getByRole("dialog", { name: "Install Command Line Tool" }).getByRole("button", { name: "Install", exact: true })).toBeVisible();
    },
  },
  {
    name: "Install Command Line Tool, another Sidelit there",
    config: { setup: { commandLine: { state: "otherApp", existing: "/Users/me/Downloads/Sidelit.app/Contents/MacOS/sidelit" } } },
    go: async (page, mock) => {
      await menu(mock, "command-line");
      await expect(page.getByRole("dialog", { name: "Install Command Line Tool" }).getByRole("button", { name: "Replace" })).toBeVisible();
    },
  },
  {
    name: "Set Up Agents",
    config: { setup: { claude: true, places: { pi: "missing", skill: "older", claude: "yours" } } },
    go: async (page, mock) => {
      await menu(mock, "agents");
      await expect(page.getByRole("dialog", { name: "Set Up Agents" }).getByRole("button", { name: "Install and Update" })).toBeVisible();
    },
  },
  {
    name: "Set Up Agents, installed",
    config: { setup: { places: { pi: "missing", skill: "older" } } },
    go: async (page, mock) => {
      await menu(mock, "agents");
      const dialog = page.getByRole("dialog", { name: "Set Up Agents" });
      await dialog.getByRole("button", { name: "Install and Update" }).click();
      await expect(dialog.getByText("In your Pi session, run /reload")).toBeVisible();
    },
  },
  {
    name: "Open on Another Machine, documents waiting",
    config: HANDED,
    go: async (page, mock) => {
      await menu(mock, "remote");
      await page.getByRole("dialog").getByRole("button", { name: /^arthur/ }).click();
      await expect(page.getByRole("dialog").getByRole("list", { name: "Documents waiting on arthur" }).locator("button.remote-row")).toHaveCount(3);
      await expect(page.getByRole("dialog").getByRole("button", { name: "List the Folders" })).toBeVisible();
    },
  },
  {
    name: "document on another machine, changed",
    config: { remote: REMOTE },
    go: async (page, mock) => {
      await openThere(page, mock);
      await mock.changeRemote(THERE, THERE_TEXT.replace("Last finding.", "Last finding, checked again."));
      await expect(page.locator(".changes-summary")).toContainText("1 change");
    },
  },
  {
    name: "document on another machine, not connected",
    config: { remote: REMOTE },
    go: async (page, mock) => {
      await openThere(page, mock);
      await mock.setRemote({ machine: "arthur", state: "notConnected", reason: "The connection to the Sidelit host closed." });
      await expect(page.getByRole("region", { name: "Status" }).getByRole("button", { name: "Reconnect" })).toBeVisible();
    },
  },
];

