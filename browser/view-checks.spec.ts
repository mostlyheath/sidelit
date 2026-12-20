// Each view check fails when its rule is broken. A fault is put into a view from the test (a style, an element,
// a late arrival), and the check must name it. Without these, a check that measured nothing would always pass.
import type { Page } from "@playwright/test";
import { BASE, expect, test } from "./fixtures";
import { boxes, checkContrast, checkEmpty, checkGaps, checkHover, checkIdle, checkKeyboard, checkSlow, checkTextSizes, prepare, type Finding } from "./views/checks";
import { compareToKnown, type Known } from "./views/known";
import { VIEWS } from "./views/views";

test.use({ config: { ...BASE, storage: { themePreference: "stillwater-deep" } } });

const about = (findings: Finding[], element: string) => findings.filter((f) => f.element.includes(element));

async function add(page: Page, parent: string, html: string, css = "") {
  if (css) await page.addStyleTag({ content: css });
  await page.locator(parent).first().evaluate((el, html) => el.insertAdjacentHTML("beforeend", html), html);
}

test("text sizes: a size off the four is named, with the allowed ones", async ({ page }) => {
  await prepare(page);
  expect(about(await checkTextSizes(page), "palette-field")).toEqual([]);
  await page.addStyleTag({ content: ".toolbar .palette-field, .toolbar .palette-field * { font-size: 13px !important; }" });
  const [finding] = about(await checkTextSizes(page), "palette-field");
  expect(finding).toMatchObject({ check: "text-size", measured: "13px" });
  expect(finding.expected).toContain("11px, 12px, 13.5px, 14px, 16px");
});

test("gaps: a gap off the scale is named, and a negative margin is not a gap", async ({ page }) => {
  await prepare(page);
  expect(about(await checkGaps(page), "header.toolbar")).toEqual([]);
  await page.addStyleTag({ content: "header.toolbar { column-gap: 7px !important; } .toolbar .palette-field { margin-left: -5px !important; }" });
  const findings = await checkGaps(page);
  expect(about(findings, "header.toolbar")).toContainEqual(expect.objectContaining({ check: "gap", measured: "column-gap 7px" }));
  expect(about(findings, "palette-field")).toEqual([]);
});

test("gaps: a tree row's indent of base plus whole steps passes, and another is named", async ({ page, mock }) => {
  const view = VIEWS.find((v) => v.name === "sidebar Files")!;
  await view.go!(page, mock);
  await prepare(page);
  expect(about(await checkGaps(page), "button.tree-row")).toEqual([]);
  await page.addStyleTag({ content: "ul.tree-list ul.tree-list button.tree-row { padding-left: 30px !important; }" });
  expect(about(await checkGaps(page), "button.tree-row")).toContainEqual(expect.objectContaining({ check: "gap", measured: "padding-left 30px" }));
});

test("contrast: text too dim for its ground is named with both colors", async ({ page }) => {
  await prepare(page);
  expect(about(await checkContrast(page), "palette-field")).toEqual([]);
  await page.addStyleTag({ content: ".toolbar .palette-field, .toolbar .palette-field * { color: color-mix(in srgb, var(--hint) 45%, var(--chrome)) !important; }" });
  const [finding] = about(await checkContrast(page), "palette-field");
  expect(finding).toMatchObject({ check: "contrast", expected: "4.5:1 or more" });
  expect(finding.measured).toMatch(/^[\d.]+:1, #[\da-f]{6} on #[\da-f]{6}$/);
});

test("contrast: a translucent fill is laid over the ground before measuring", async ({ page }) => {
  await prepare(page);
  // Hint text passes on the chrome; a dark wash over the toolbar takes it under 4.5.
  await page.addStyleTag({ content: "header.toolbar { background: color-mix(in srgb, var(--strong) 40%, transparent) !important; } .toolbar .palette-field, .toolbar .palette-field * { background: transparent !important; }" });
  expect(about(await checkContrast(page), "palette-field").length).toBeGreaterThan(0);
});

test("hover: a control shown only on hover is named, and one also shown on focus is not", async ({ page }) => {
  await prepare(page);
  await add(page, ".workspace-heading", '<button class="selftest-hover-only">Hover only</button><button class="selftest-hover-focus">Hover and focus</button>',
    ".selftest-hover-only, .selftest-hover-focus { opacity: 0; } .workspace-heading:hover .selftest-hover-only { opacity: 1; } .workspace-heading:is(:hover, :focus-within) .selftest-hover-focus { opacity: 1; }");
  const findings = await checkHover(page);
  expect(about(findings, "selftest-hover-only")).toEqual([expect.objectContaining({ check: "hover", measured: expect.stringContaining("workspace-heading"), expected: "also shown on keyboard focus" })]);
  expect(about(findings, "selftest-hover-focus")).toEqual([]);
});

test("keyboard: a control Tab cannot reach is named", async ({ page }) => {
  await prepare(page);
  await add(page, "header.toolbar", '<button class="selftest-unreachable" tabindex="-1">Unreachable</button><span class="selftest-reachable" role="button" tabindex="0">Reachable</span>');
  const findings = await checkKeyboard(page);
  expect(about(findings, "selftest-unreachable")).toEqual([expect.objectContaining({ check: "keyboard", measured: "not reached by Tab (tabindex -1)" })]);
  expect(about(findings, "selftest-reachable")).toEqual([]);
});

test("empty: a second sentence and a second primary button are named", async ({ page, mock }) => {
  const view = VIEWS.find((v) => v.name === "sidebar Changed, nothing changed")!;
  await view.go!(page, mock);
  await prepare(page);
  expect(await checkEmpty(page, view.empty!.region, view.empty!.frame)).toEqual([]);
  await add(page, "aside.sidebar", '<p>And another sentence.</p><button class="primary">One</button><button class="primary">Two</button>');
  const findings = await checkEmpty(page, view.empty!.region, view.empty!.frame);
  expect(findings).toEqual([
    expect.objectContaining({ check: "empty", measured: '2 text blocks: "No documents have changed since the last commit." | "And another sentence."' }),
    expect.objectContaining({ check: "empty", measured: expect.stringMatching(/^2 primary buttons/) }),
  ]);
});

test("empty: the welcome page's terminal hint is exempt, and another block is named", async ({ page, mock }) => {
  // The hint (`sidelit path/to/notes.md`) stays on the welcome page (SID-85), so the check exempts it by name
  // in itself, not in known.ts; anything else the view says is still named.
  await mock.emit("menu-action", "close");
  await expect(page.getByRole("heading", { name: "Open a Markdown, PDF, HTML, or MDX document." })).toBeVisible();
  await prepare(page);
  const view = VIEWS.find((v) => v.name === "welcome")!;
  expect(await checkEmpty(page, view.empty!.region, view.empty!.frame)).toEqual([]);
  await add(page, "main.main", '<p>And another sentence.</p>');
  const findings = await checkEmpty(page, view.empty!.region, view.empty!.frame);
  expect(findings).toEqual([expect.objectContaining({ check: "empty", measured: expect.stringMatching(/^2 text blocks/) })]);
});

test("slow: content that pushes what was drawn is named", async ({ page, mock }) => {
  await mock.hold("search_documents");
  await page.keyboard.press("Control+p");
  const dialog = page.getByRole("dialog", { name: "Quick Open" });
  await dialog.getByRole("combobox").fill("md");
  await expect(dialog.locator(".waiting")).toBeVisible();
  await prepare(page);
  // Nothing in the sidebar waits on the search, so with no fault nothing there moves.
  let before = await boxes(page);
  await mock.release("search_documents");
  await expect(dialog.getByRole("option").first()).toBeVisible();
  // The file tree is named by the box around it, this Mac's folder, which moves with it.
  expect(about(await checkSlow(page, before), "local-folder")).toEqual([]);
  // A late banner above the file tree pushes it down.
  before = await boxes(page);
  await add(page, ".sidebar-views", '<div style="height: 40px">Late</div>');
  expect(about(await checkSlow(page, before), "local-folder")).toEqual([expect.objectContaining({ check: "slow", measured: expect.stringMatching(/^moved from .* when the content arrived$/) })]);
});

test.describe("idle", () => {
  test.use({ clock: true });
  test("idle: something still turning after ten seconds is named, and the running mark is not", async ({ page }) => {
    await prepare(page);
    await add(page, "header.toolbar", '<span class="selftest-spin">*</span><span class="mark mark-running"></span>',
      "@keyframes selftest-spin { to { transform: rotate(1turn); } } .selftest-spin { display: inline-block; animation: selftest-spin 1s linear infinite; }");
    const findings = await checkIdle(page);
    expect(findings).toEqual([expect.objectContaining({ check: "idle", element: expect.stringContaining("selftest-spin"), measured: "selftest-spin repeats forever" })]);
  });

  test("idle: a text caret's blink is not motion, and a spinner beside it is named", async ({ page }) => {
    // The check exempts a caret's blink by name, in itself (SID-85), not in known.ts.
    await prepare(page);
    await add(page, "main.main",
      '<span class="prosemirror-virtual-cursor selftest-caret-blink">|</span><span class="selftest-spin-2">*</span>',
      "@keyframes selftest-caret-blink { 50% { opacity: 0; } } .selftest-caret-blink { display: inline-block; animation: selftest-caret-blink 1s infinite; }"
        + " @keyframes selftest-spin-2 { to { transform: rotate(1turn); } } .selftest-spin-2 { display: inline-block; animation: selftest-spin-2 1s linear infinite; }");
    const findings = await checkIdle(page);
    expect(findings).toEqual([expect.objectContaining({ check: "idle", element: expect.stringContaining("selftest-spin-2"), measured: "selftest-spin-2 repeats forever" })]);
  });
});

test("known findings: an unlisted finding is new, and a listed one that did not occur is gone", async () => {
  const listed: Known[] = [
    { check: "gap", element: "a", measured: "margin-top 3px", views: ["v"], reason: "to fix" },
    { check: "gap", element: "b", measured: /^padding/, views: ["v"], settings: ["Deep 1280"], reason: "to fix" },
    { check: "gap", element: "c", measured: "margin-top 3px", views: ["other"], reason: "to fix" },
  ];
  const found: Finding[] = [
    { check: "gap", element: "a", measured: "margin-top 3px", expected: "" },
    { check: "gap", element: "d", measured: "margin-top 3px", expected: "" },
  ];
  const { unexpected, gone } = compareToKnown(found, "v", "Deep 1280", ["gap"], listed);
  expect(unexpected.map((f) => f.element)).toEqual(["d"]);
  expect(gone.map((k) => k.element)).toEqual(["b"]);
  // A check that did not run in this view expects nothing.
  expect(compareToKnown([], "v", "Deep 1280", ["contrast"], listed).gone).toEqual([]);
});
