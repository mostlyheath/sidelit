// Documents on another machine, on the mocked machine in mock.ts: opened by an agent's request and from the dialog,
// read only, refreshed when they change there, and still readable when the link drops.
import type { Page } from "@playwright/test";
import { BASE, PLAN, dragSelect, editor, expect, modeButton, tabButton, tabs, test, toolbar, type Mock } from "./fixtures";
import type { MockConfig } from "./mock";

const NOTES = "remote://arthur/home/me/notes.md";
const PLAN_THERE = "remote://arthur/home/me/reports/plan.md";
const NOTES_TEXT = `# Notes on arthur

First finding, written overnight.

![chart of the run](chart.png)

See [the plan](reports/plan.md#next-steps), [the pull request](https://example.com/pr/1), and [a picture](chart.png).

Last finding.
`;
const PLAN_TEXT = "# Plan\n\n## Next steps\n\nRun it again.\n";
const REMOTE: MockConfig["remote"] = { machines: ["arthur", "zaphod"], files: { [NOTES]: NOTES_TEXT, [PLAN_THERE]: PLAN_TEXT } };
const CONFIG: MockConfig = { ...BASE, remote: REMOTE };

const footer = (page: Page) => page.getByRole("region", { name: "Status" });
const dialog = (page: Page) => page.getByRole("dialog");
const menu = (mock: Mock, action: string) => mock.emit("menu-action", action);
const READ_ONLY = "On arthur: read only";
/** The tab of a document on arthur; a local document may have the same name. */
const thereTab = (page: Page, name: string) => tabs(page).getByRole("button", { name: `${name} on arthur` });

/** An agent on arthur runs `sidelit --find … --note … -- notes.md`. */
async function handedOver(page: Page, mock: Mock, stops: { find: string; note?: string }[] = []) {
  await mock.fromHost("arthur", [{ path: NOTES, directory: false, source: false, stops, append: false }]);
  await tabButton(page, "notes.md").click();
  await expect(tabButton(page, "notes.md")).toHaveAttribute("aria-current", "page");
  await expect(editor(page)).toContainText("First finding, written overnight.");
}

test.use({ config: CONFIG });

// Whatever a test does, no local command is ever asked about a remote identity.
test.afterEach(async ({ mock }) => {
  expect(await mock.localCallsWithRemote()).toEqual([]);
  expect(await mock.documentWrites()).toEqual([]);
});

test("someone who never connects to a machine sees nothing of it", async ({ page, mock }) => {
  await expect(editor(page)).toContainText("The first paragraph");
  expect((await mock.calls()).filter((call) => call.cmd.startsWith("remote_"))).toEqual([]);
  await expect(page.getByText(/arthur/)).toHaveCount(0);
  await expect(footer(page)).toHaveCount(0);
  // The sidebar's heading is the folder's name, as it always was: no switcher, mark, glyph, menu, or "This Mac".
  const sidebar = page.getByRole("complementary", { name: "Document sidebar" });
  await expect(sidebar.locator(".workspace-heading")).toHaveText("notes");
  await expect(sidebar.locator(".machine-switcher, .machine-glyph, .mark")).toHaveCount(0);
  await expect(page.getByText("This Mac")).toHaveCount(0);
  await expect(sidebar.getByRole("button", { name: "Changed" })).toBeVisible();
  // Its key is left alone, and the palette lists no machine.
  await page.keyboard.press("Control+m");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.keyboard.press("Control+k");
  await page.keyboard.type("machine");
  await expect(page.getByRole("dialog").getByText(/Machine Menu|in the Sidebar/)).toHaveCount(0);
  await page.keyboard.press("Escape");
  // Help's list of keys has no machine key, under any heading.
  await mock.emit("menu-action", "shortcuts");
  const keys = page.getByRole("dialog", { name: "Keyboard shortcuts" });
  await expect(keys).toContainText("Send the request");
  await expect(keys).not.toContainText(/machine/i);
  expect((await mock.calls()).filter((call) => call.cmd.startsWith("remote_"))).toEqual([]);
});

test("an agent's request opens the document read only, with its walkthrough, and says where it lives", async ({ page, mock }) => {
  await handedOver(page, mock, [{ find: "First finding", note: "Start here." }, { find: "Last finding", note: "Then this." }]);
  await expect(page.getByText("Stop 1 of 2")).toBeVisible();
  await expect(page.getByText("Start here.")).toBeVisible();
  await expect(tabButton(page, "notes.md")).toContainText("on arthur");
  await expect(tabButton(page, "notes.md")).toHaveAttribute("title", "/home/me/notes.md on arthur");
  await expect(footer(page)).toContainText("On arthur · read only");
  // It opens in Read; Edit is off with its reason, and the page cannot be typed into.
  await expect(modeButton(page, "Read")).toHaveAttribute("aria-pressed", "true");
  await expect(modeButton(page, "Edit")).toHaveAttribute("aria-disabled", "true");
  await expect(modeButton(page, "Edit")).toHaveAccessibleDescription(READ_ONLY);
  await expect(editor(page)).toHaveAttribute("contenteditable", "false");
  await page.keyboard.press("Control+2");
  await expect(editor(page)).toHaveAttribute("contenteditable", "false");
  // The image is not on that machine's disk: a quiet line says where it would be, and nothing local reads it.
  await expect(editor(page).getByText("Image on arthur: chart of the run")).toBeVisible();
  expect((await mock.calls("remote_image")).map((call) => call.args)).toContainEqual({ document: NOTES, reference: "chart.png" });
  expect(await mock.calls("image_data")).toEqual([]);
  await page.keyboard.press("F9");
  await expect(page.getByText("Stop 2 of 2")).toBeVisible();
  await expect(page.getByText("Then this.")).toBeVisible();
  // Rust granted it because the agent asked; the window opened and watched it without asking the person.
  expect(await mock.calls("remote_choose")).toEqual([]);
  expect((await mock.calls("remote_watch")).map((call) => call.args.id)).toContain(NOTES);
  // Its text is in memory only: not in a checkpoint, a saved baseline, or recovery.
  expect(await mock.calls("load_baseline")).not.toContainEqual(expect.objectContaining({ args: { path: NOTES } }));
});

test("Source shows it read only", async ({ page, mock }) => {
  await handedOver(page, mock);
  await modeButton(page, "Source").click();
  const source = page.locator(".monaco-editor");
  await expect(source.locator(".view-line").first()).toContainText("# Notes on arthur", { timeout: 30_000 });
  await source.locator(".view-line").nth(2).click();
  await page.keyboard.type("typed here");
  await page.keyboard.press("Enter");
  await expect(source).not.toContainText("typed here");
  await expect(tabs(page).getByRole("img")).toHaveCount(0);
  await expect(toolbar(page).getByRole("button", { name: /^Save/ })).toHaveCount(0);
});

test("a change there refreshes the page, marks it, and Mark reviewed clears the marks", async ({ page, mock }) => {
  await handedOver(page, mock);
  await mock.changeRemote(NOTES, NOTES_TEXT.replace("Last finding.", "Last finding, checked again."));
  await expect(editor(page)).toContainText("Last finding, checked again.");
  const bar = page.locator(".changes-summary");
  await expect(bar).toContainText("1 change since you last reviewed");
  await expect(bar).toContainText("Updated from arthur");
  await expect(page.getByRole("button", { name: "Revert this" })).toHaveCount(0);
  await page.getByRole("button", { name: "Mark reviewed" }).click();
  await expect(bar).toHaveCount(0);
  // The next change is marked against the text as it was marked reviewed.
  await mock.changeRemote(NOTES, NOTES_TEXT.replace("First finding, written overnight.", "First finding, rewritten."));
  await expect(bar).toContainText("2 changes since you last reviewed");
});

test("a drop keeps the page and says so; Reconnect catches up with what changed meanwhile", async ({ page, mock }) => {
  await handedOver(page, mock);
  await mock.setRemote({ machine: "arthur", state: "notConnected", reason: "The connection to the Sidelit host closed." });
  await expect(footer(page)).toContainText("Not connected to arthur. Showing what Sidelit last read.");
  await expect(editor(page)).toContainText("First finding, written overnight.");
  await expect(tabs(page).getByRole("img")).toHaveCount(0);
  await mock.changeRemote(NOTES, NOTES_TEXT.replace("Last finding.", "Written while away."));
  await expect(editor(page)).not.toContainText("Written while away.");
  await footer(page).getByRole("button", { name: "Reconnect" }).click();
  await expect(footer(page)).toContainText("On arthur · read only");
  expect((await mock.calls("remote_connect")).at(-1)?.args).toEqual({ machine: "arthur" });
  await expect(editor(page)).toContainText("Written while away.");
  await expect(page.locator(".changes-summary")).toContainText("1 change");
});

test("when the link comes back on its own, the document catches up", async ({ page, mock }) => {
  await handedOver(page, mock);
  await mock.setRemote({ machine: "arthur", state: "connecting" });
  await expect(footer(page)).toContainText("Connecting to arthur…");
  await mock.changeRemote(NOTES, NOTES_TEXT.replace("Last finding.", "Written while away."));
  await mock.setRemote({ machine: "arthur", state: "connected", version: "0.11.1" });
  await expect(editor(page)).toContainText("Written while away.");
});

test("a replaced host leaves its documents marked unavailable, and Open Again asks Rust", async ({ page, mock }) => {
  await handedOver(page, mock);
  await mock.setRemote({ machine: "arthur", state: "notConnected", reason: "The connection to the Sidelit host closed." });
  await mock.replaceRemote("arthur");
  await expect(footer(page)).toContainText("No longer available from arthur. Showing what Sidelit last read.");
  await expect(tabButton(page, "notes.md").getByRole("img", { name: "File unavailable" })).toBeVisible();
  await footer(page).getByRole("button", { name: "Open Again" }).click();
  await expect(footer(page)).toContainText("On arthur · read only");
  expect((await mock.calls("remote_choose")).map((call) => call.args)).toEqual([{ id: NOTES, folder: false }]);
  await expect(tabButton(page, "notes.md").getByRole("img")).toHaveCount(0);
});

test("Open Again shows what the new host serves, not what the old one did", async ({ page, mock }) => {
  await handedOver(page, mock);
  await mock.setRemote({ machine: "arthur", state: "notConnected", reason: "The connection to the Sidelit host closed." });
  await mock.replaceRemote("arthur");
  await expect(footer(page)).toContainText("No longer available from arthur.");
  // The new host serves other text, and Rust's watch reports nothing (its first report can be lost as it is armed).
  await page.evaluate((id) => {
    window.__mock.remote.disk[id] = "# Notes on the new arthur\n\nOther text.\n";
    window.__mock.handlers.remote_watch = () => undefined;
  }, NOTES);
  await footer(page).getByRole("button", { name: "Open Again" }).click();
  await expect(editor(page)).toContainText("Other text.");
  await expect(page.locator(".changes-summary")).toContainText("since you last reviewed");
});

test("a document deleted there is shown as no longer available", async ({ page, mock }) => {
  await handedOver(page, mock);
  await page.evaluate((id) => { delete window.__mock.remote.disk[id]; window.__mock.emit("remote-changed", { id }); }, NOTES);
  await expect(footer(page)).toContainText("No longer available from arthur. Showing what Sidelit last read.");
  await expect(editor(page)).toContainText("First finding, written overnight.");
});

test("a watch the drop kept from Rust is armed again when the machine returns", async ({ page, mock }) => {
  await page.evaluate(() => {
    const mock = window.__mock, real = mock.handlers.remote_watch;
    mock.handlers.remote_watch = () => { mock.handlers.remote_watch = real; throw "The Sidelit host on that machine is not connected."; };
  });
  await handedOver(page, mock);
  await mock.setRemote({ machine: "arthur", state: "notConnected", reason: "The connection to the Sidelit host closed." });
  await mock.setRemote({ machine: "arthur", state: "connected", version: "0.11.1" });
  await expect.poll(async () => (await mock.calls("remote_watch")).length).toBe(2);
  await mock.changeRemote(NOTES, NOTES_TEXT.replace("Last finding.", "Written after the return."));
  await expect(editor(page)).toContainText("Written after the return.");
});

test("closing the tab releases its watch", async ({ page, mock }) => {
  await handedOver(page, mock);
  await page.keyboard.press("Control+w");
  await expect(tabButton(page, "notes.md")).toHaveCount(0);
  expect((await mock.calls("remote_close")).map((call) => call.args)).toEqual([{ id: NOTES }]);
  expect(await page.evaluate(() => window.__mock.remote.watched)).toEqual([]);
  expect(await mock.calls("close_document")).toEqual([]);
});

test.describe("what is off", () => {
  test.use({ config: { ...CONFIG, copyTo: "/work/notes/notes-from-arthur.md" } });
  test("is refused by key, menu, and palette, with its reason; Save As keeps a copy on this Mac", async ({ page, mock }) => {
    await handedOver(page, mock);
    for (const action of ["save", "mode-edit", "compare", "links", "inspect", "request"]) await menu(mock, action);
    await page.keyboard.press("Control+s");
    await page.keyboard.press("Control+Shift+a");
    await expect(dialog(page)).toHaveCount(0);
    await expect(editor(page)).toHaveAttribute("contenteditable", "false");
    for (const cmd of ["save_document", "git_references", "link_targets", "agent_targets", "request_baseline"]) expect(await mock.calls(cmd), cmd).toEqual([]);
    await expect(toolbar(page).getByRole("button", { name: /^Request|^Inspect/ })).toHaveCount(0);
    // Selecting text offers no Explain, Review, or Change.
    await dragSelect(page, editor(page).getByText("First finding, written overnight."));
    await expect(page.getByRole("group", { name: "Ask about selection" })).toHaveCount(0);
    await page.keyboard.press("Control+k");
    await page.keyboard.type("Save");
    await expect(dialog(page).getByText(READ_ONLY)).toBeVisible();
    await page.keyboard.press("Escape");
    await page.keyboard.press("Control+k");
    await page.keyboard.type("Compare with");
    await expect(dialog(page).getByText("Not for a document on arthur")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dialog(page)).toHaveCount(0);

    // Save As goes through the native Save dialog with only a file name suggested.
    await page.keyboard.press("Control+Shift+s");
    await expect(tabButton(page, "notes-from-arthur.md")).toHaveAttribute("aria-current", "page");
    expect((await mock.calls("save_copy")).map((call) => call.args)).toEqual([{ path: null, text: NOTES_TEXT, name: "notes.md" }]);
    await expect(page.getByText("Saved a copy on this Mac.")).toBeVisible();
    await expect(tabButton(page, "notes-from-arthur.md")).not.toContainText("on arthur");
    await expect(tabButton(page, "notes.md")).toContainText("on arthur");
    // That write is the person's copy, through the native dialog; nothing reached arthur.
    expect(await mock.writes()).toEqual([{ path: "/work/notes/notes-from-arthur.md", text: NOTES_TEXT }]);
    await page.evaluate(() => { window.__mock.calls = window.__mock.calls.filter((call) => call.cmd !== "save_copy"); window.__mock.writes = []; });
  });
});

test("links: Markdown there opens there, a web address goes to the browser, and a file that cannot open says so", async ({ page, mock }) => {
  await handedOver(page, mock);
  await editor(page).getByRole("link", { name: "the pull request" }).click();
  await expect.poll(async () => (await mock.calls("open_web_link")).map((call) => call.args)).toEqual([{ url: "https://example.com/pr/1" }]);
  // Any other file is Rust's to open, as a code or text file (remote-text.spec.ts); a picture is not one.
  await editor(page).getByRole("link", { name: "a picture" }).click();
  await expect(page.getByText("Sidelit could not open that file on arthur.")).toBeVisible();
  expect((await mock.calls("remote_linked")).map((call) => call.args)).toEqual([{ document: NOTES, reference: "chart.png" }]);
  await expect(tabs(page).getByRole("button", { name: /chart\.png/ })).toHaveCount(0);
  await editor(page).getByRole("link", { name: "the plan" }).click();
  await expect(thereTab(page, "plan.md")).toHaveAttribute("aria-current", "page");
  await expect(thereTab(page, "plan.md")).toContainText("on arthur");
  await expect(editor(page)).toContainText("Run it again.");
  // Not granted yet: Rust's own dialog asked, once.
  expect((await mock.calls("remote_choose")).map((call) => call.args)).toEqual([{ id: PLAN_THERE, folder: false }]);
  expect(await mock.calls("open_link")).toEqual([]);
});

// Raw HTML drawn while reading meets the same rules as Markdown there: nothing local is asked about the document.
test.describe("raw HTML in a document there", () => {
  const HTML_TEXT = "# Report\n\n<p align=\"center\"><img src=\"chart.png\" alt=\"chart in HTML\"> See <a href=\"reports/plan.md\">the plan in HTML</a> and <a href=\"https://example.com/pr/2\">the second pull request</a>.</p>\n";
  test.use({ config: { ...CONFIG, remote: { ...REMOTE, files: { ...REMOTE!.files, [NOTES]: HTML_TEXT } } } });

  test("an image it cannot read says where it is, and links open as Markdown links there do", async ({ page, mock }) => {
    await mock.fromHost("arthur", [{ path: NOTES, directory: false, source: false, stops: [], append: false }]);
    await tabButton(page, "notes.md").click();
    const drawn = (text: string) => page.locator(".sidelit-html [data-sidelit-href]", { hasText: text });
    await expect(page.locator(".sidelit-html img")).toHaveAttribute("alt", "Image on arthur: chart in HTML");
    expect(await page.locator(".sidelit-html img").getAttribute("src")).toBeNull();
    await drawn("the second pull request").click();
    await expect.poll(async () => (await mock.calls("open_web_link")).map((call) => call.args)).toEqual([{ url: "https://example.com/pr/2" }]);
    await drawn("the plan in HTML").click();
    await expect(thereTab(page, "plan.md")).toHaveAttribute("aria-current", "page");
    await expect(editor(page)).toContainText("Run it again.");
    for (const cmd of ["image_data", "open_link"]) expect(await mock.calls(cmd), cmd).toEqual([]);
  });
});

// Images beside a document there are read through Rust's `remote_image`; anything it refuses keeps the quiet line.
test.describe("images in a document there", () => {
  const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";
  const SVG = `data:image/svg+xml;base64,${Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 30"/>').toString("base64")}`;
  const TEXT = `# Charts

![the run](charts/run.png)

![the diagram](./diagram.svg)

![a secret](../secret/key.png)

![a web chart](https://example.com/chart.png)

![a broken chart](broken.png)

<p><img src="charts/run.png" alt="the run in HTML"> and <img src="../secret/key.png" alt="a secret in HTML"></p>
`;
  const images = {
    "remote://arthur/home/me/charts/run.png": PNG,
    "remote://arthur/home/me/diagram.svg": { url: SVG, size: [40, 30] as [number, number] },
    "remote://arthur/home/secret/key.png": PNG,
    // Passed by Rust, but the page cannot draw it.
    "remote://arthur/home/me/broken.png": "data:image/png;base64,iVBORw0KGgoAAAA",
  };
  const at = (page: Page, alt: string) => editor(page).getByRole("img", { name: alt, exact: true });
  const handedOver = async (page: Page, mock: Mock) => {
    await mock.fromHost("arthur", [{ path: NOTES, directory: false, source: false, stops: [], append: false }]);
    await tabButton(page, "notes.md").click();
    await expect(tabButton(page, "notes.md")).toHaveAttribute("aria-current", "page");
    await expect(editor(page)).toContainText("Charts");
  };

  test.describe("a current host", () => {
    test.use({ config: { ...CONFIG, remote: { ...REMOTE, files: { ...REMOTE!.files, [NOTES]: TEXT }, images } } });
    test("draws a relative PNG and an SVG; one outside the allowed folders, or on the web, keeps the line", async ({ page, mock }) => {
      await handedOver(page, mock);
      await expect(at(page, "the run")).toHaveAttribute("src", PNG);
      await expect(at(page, "the diagram")).toHaveAttribute("src", SVG);
      await expect(page.locator(".sidelit-html img[alt='the run in HTML']")).toHaveAttribute("src", PNG);
      await expect(editor(page).getByText("Image on arthur: a secret", { exact: true })).toBeVisible();
      await expect(editor(page).getByText("Image on arthur: a web chart")).toBeVisible();
      await expect(editor(page).getByText("Image on arthur: a broken chart")).toBeVisible();
      await expect(at(page, "a broken chart")).toHaveCount(0);
      await expect(page.locator(".sidelit-html img[alt='Image on arthur: a secret in HTML']")).toHaveCount(1);
      expect(await page.locator(".sidelit-html img[alt='Image on arthur: a secret in HTML']").getAttribute("src")).toBeNull();
      expect(await mock.calls("image_data")).toEqual([]);
      // Read again when the document is: nothing watches an image there.
      const before = (await mock.calls("remote_image")).length;
      await mock.changeRemote(NOTES, TEXT.replace("# Charts", "# Charts, again"));
      await expect(editor(page)).toContainText("Charts, again");
      await expect.poll(async () => (await mock.calls("remote_image")).length).toBeGreaterThan(before);
      await expect(at(page, "the run")).toHaveAttribute("src", PNG);
    });
  });

  test.describe("a host from before images", () => {
    test.use({ config: { ...CONFIG, remote: { ...REMOTE, files: { ...REMOTE!.files, [NOTES]: TEXT }, images, noImages: ["arthur"] } } });
    test("keeps the line for every image", async ({ page, mock }) => {
      await handedOver(page, mock);
      await expect.poll(async () => (await mock.calls("remote_image")).length).toBeGreaterThanOrEqual(5);
      for (const alt of ["the run", "the diagram", "a secret"]) await expect(editor(page).getByText(`Image on arthur: ${alt}`, { exact: true })).toBeVisible();
      await expect(page.locator(".sidelit-html img[alt='Image on arthur: the run in HTML']")).toHaveCount(1);
      await expect(editor(page).locator("img[src]")).toHaveCount(0);
    });
  });
});

test.describe("a remembered machine", () => {
  test.use({ config: { ...CONFIG, storage: { remoteMachines: JSON.stringify(["arthur"]) } } });
  test("is reconnected at start without holding up the window, and can be forgotten", async ({ page, mock }) => {
    await expect(editor(page)).toContainText("The first paragraph");
    expect((await mock.waitForCall("remote_connect")).map((call) => call.args)).toEqual([{ machine: "arthur" }]);
    // Ready for an agent there: its request opens at once.
    await handedOver(page, mock);
    await menu(mock, "remote");
    await expect(dialog(page).getByRole("button", { name: /^arthur/ })).toContainText("Connected");
    await dialog(page).getByRole("button", { name: "Forget arthur" }).click();
    await expect(dialog(page).getByRole("button", { name: "Forget arthur" })).toHaveCount(0);
    expect((await mock.calls("remote_disconnect")).map((call) => call.args)).toEqual([{ machine: "arthur" }]);
    expect(await page.evaluate(() => localStorage.getItem("remoteMachines"))).toBe("[]");
    await dialog(page).getByRole("button", { name: "Close" }).click();
    // Disconnected: the open document says so, and keeps its page.
    await expect(footer(page)).toContainText("Not connected to arthur. Showing what Sidelit last read.");
    await expect(editor(page)).toContainText("First finding, written overnight.");
  });
});

test.describe("held at start", () => {
  test.use({ config: { ...CONFIG, storage: { remoteMachines: JSON.stringify(["arthur"]) }, hold: ["remote_connect"] } });
  test("a slow machine does not hold up anything local", async ({ page, mock }) => {
    await expect(editor(page)).toContainText("The first paragraph");
    await mock.waitForCall("remote_connect");
    await tabButton(page, "plan.md").click();
    await modeButton(page, "Edit").click();
    await expect(editor(page)).toHaveAttribute("contenteditable", "true");
    await mock.release("remote_connect");
  });
});

test.describe("the dialog", () => {
  test("lists the machines, connects, and opens a document from the folder the host serves, by keyboard", async ({ page, mock }) => {
    await menu(mock, "remote");
    const machines = dialog(page).getByRole("list", { name: "Machines" });
    await expect(machines.getByRole("button", { name: /^arthur/ })).toContainText("Not connected");
    await expect(machines.getByRole("button", { name: /^zaphod/ })).toBeVisible();
    await expect(machines.getByRole("button", { name: /^arthur/ })).toBeFocused();
    await page.keyboard.press("Enter");
    // Rust's native dialog asks once to list the folder; then the list is there, the first row focused.
    const list = dialog(page).getByRole("list", { name: /Folders and documents in \/home\/me/ });
    await expect(list.getByRole("button", { name: /^notes\.md/ })).toBeVisible();
    expect((await mock.calls("remote_choose")).map((call) => call.args)).toEqual([{ id: "remote://arthur/home/me", folder: true }]);
    await expect(list.getByRole("button").first()).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await expect(list.getByRole("button", { name: /^reports\// })).toBeFocused();
    await page.keyboard.press("Enter");
    const inner = dialog(page).getByRole("list", { name: /in \/home\/me\/reports/ });
    await expect(inner.getByRole("button", { name: /^plan\.md/ })).toBeVisible();
    await page.keyboard.press("ArrowDown");
    await expect(inner.getByRole("button", { name: /^plan\.md/ })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(dialog(page)).toHaveCount(0);
    await expect(thereTab(page, "plan.md")).toHaveAttribute("aria-current", "page");
    await expect(thereTab(page, "plan.md")).toContainText("on arthur");
    await expect(editor(page)).toContainText("Run it again.");
    // The folder's grant covers it: no second question.
    expect(await mock.calls("remote_choose")).toHaveLength(1);
    expect(await page.evaluate(() => localStorage.getItem("remoteMachines"))).toBe(JSON.stringify(["arthur"]));
  });

  test("opens a pasted path", async ({ page, mock }) => {
    await menu(mock, "remote");
    await dialog(page).getByRole("button", { name: /^arthur/ }).click();
    await expect(dialog(page).getByRole("button", { name: /^notes\.md/ })).toBeVisible();
    const field = dialog(page).getByRole("textbox", { name: "Or open a path on arthur" });
    await field.fill("reports/paper.pdf");
    await field.press("Enter");
    await expect(field).toHaveAccessibleDescription(/Send the PDF from arthur.*sidelit -- paper.pdf/);
    expect(await mock.calls("remote_pdf")).toEqual([]);
    expect(await mock.calls("remote_open")).toEqual([]);
    await field.fill("reports/../reports/plan.md");
    await field.press("Enter");
    await expect(thereTab(page, "plan.md")).toHaveAttribute("aria-current", "page");
    expect((await mock.calls("remote_open")).at(-1)?.args).toEqual({ id: PLAN_THERE });
  });

  test("says when the person declines to let Sidelit list the folder", async ({ page, mock }) => {
    await page.evaluate(() => { window.__mock.handlers.remote_choose = () => null; });
    await menu(mock, "remote");
    await dialog(page).getByRole("button", { name: /^arthur/ }).click();
    await expect(dialog(page).getByText("Sidelit was not allowed to list this folder on arthur.")).toBeVisible();
    await expect(dialog(page).getByRole("button", { name: "Ask Again" })).toBeVisible();
  });
});

test.describe("the dialog's states", () => {
  // With no Rex and no machine added, the plain next step is the host's install line and adding a machine as it is
  // given to ssh. Someone with Rex and no machines is told the same.
  const nothing: [string, MockConfig["remote"]][] = [["Rex not found", { ...REMOTE, rex: false }], ["no machines", { ...REMOTE, machines: [] }]];
  for (const [name, remote] of nothing) {
    test.describe(name, () => {
      test.use({ config: { ...CONFIG, remote } });
      test("says so, with what to do next", async ({ page, mock }) => {
        await menu(mock, "remote");
        await expect(dialog(page).getByText("No machine is added yet.")).toBeVisible();
        await expect(dialog(page).getByText(/install the Sidelit host there with this line, then add the server below as you give it to/)).toBeVisible();
        await expect(dialog(page).locator(".remote-install code")).toHaveText(/install-host\.sh \| sh$/);
        await expect(dialog(page).getByRole("button", { name: "Add a Machine over SSH…" })).toBeVisible();
      });
    });
  }

  const machineStates: [string, NonNullable<MockConfig["remote"]>["states"], RegExp, RegExp, boolean][] = [
    ["the host not installed", { arthur: { machine: "arthur", state: "notInstalled" } }, /The Sidelit host is not installed on arthur/, /Run this on arthur as your own user/, true],
    ["the host too old", { arthur: { machine: "arthur", state: "tooOld", version: "0.10.0" } }, /too old for this Sidelit \(it is 0\.10\.0\)/, /Run this on arthur to update it/, true],
    ["the host newer", { arthur: { machine: "arthur", state: "tooNew", version: "9.0.0" } }, /newer than this Sidelit \(it is 9\.0\.0\)/, /Check for Updates/, false],
    ["not connected", { arthur: { machine: "arthur", state: "notConnected", reason: "Rex could not reach that machine." } }, /Not connected to arthur/, /Rex could not reach that machine/, false],
  ];
  for (const [name, outcome, said, next, install] of machineStates) {
    test.describe(name, () => {
      test.use({ config: { ...CONFIG, remote: { ...REMOTE, states: outcome } } });
      test("says so, with what to do next", async ({ page, mock }) => {
        await menu(mock, "remote");
        await dialog(page).getByRole("button", { name: /^arthur/ }).click();
        await expect(dialog(page).getByText(said)).toBeVisible();
        await expect(dialog(page).getByText(next)).toBeVisible();
        const copy = dialog(page).getByRole("button", { name: "Copy" });
        if (install) {
          await expect(dialog(page).locator("code")).toHaveText(/install-host\.sh \| sh$/);
          await copy.click();
          await expect(dialog(page).getByText("Copied.")).toBeVisible();
          expect((await mock.calls("copy_text")).map((call) => call.args.text)).toEqual([expect.stringContaining("install-host.sh")]);
        } else await expect(copy).toHaveCount(0);
        // The app runs nothing on that machine; Try Again asks Rust to connect again.
        if (name !== "the host newer") {
          await dialog(page).getByRole("button", { name: "Try Again" }).click();
          await expect.poll(async () => (await mock.calls("remote_connect")).length).toBe(2);
        }
      });
    });
  }

  test.describe("connecting", () => {
    test.use({ config: { ...CONFIG, remote: { ...REMOTE, states: { arthur: { machine: "arthur", state: "connecting" } } } } });
    test("waits, then lists the folder once connected", async ({ page, mock }) => {
      await menu(mock, "remote");
      await dialog(page).getByRole("button", { name: /^arthur/ }).click();
      await expect(dialog(page).getByText("Connecting to arthur…")).toBeVisible();
      await mock.setRemote({ machine: "arthur", state: "connected", version: "0.11.1" });
      await expect(dialog(page).getByRole("button", { name: /^notes\.md/ })).toBeVisible();
    });
  });
});

test("Read, the outline, Find, and appearance work on a document there", async ({ page, mock }) => {
  await handedOver(page, mock);
  await page.keyboard.press("Control+f");
  await page.keyboard.type("finding");
  await expect(page.locator(".find-count, .document-bar").first()).toContainText(/2/);
  await page.keyboard.press("Escape");
  await menu(mock, "appearance-light");
  await menu(mock, "size-up");
  await expect(editor(page)).toContainText("First finding, written overnight.");
  await expect(tabButton(page, PLAN.split("/").pop()!)).toBeVisible();
});
