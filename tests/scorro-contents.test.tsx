// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { parseDocument, type ScorroDocument } from "@sidelit/scorro";
import { captureBookmark, locateBookmarks } from "../src/scorro/bookmarks";
import { Contents } from "../src/scorro/Contents";

let root: Root;
function saved(doc: ScorroDocument, block: number) {
  const item = captureBookmark(doc, { block, fraction: .4 })!;
  return { bookmarks: locateBookmarks(doc, [item]), goBookmark: vi.fn(), removeBookmark: vi.fn(), lifetime: "saved" as const };
}
function mount() {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  return host;
}
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

it("moves the current section without walking or rebuilding a long list", async () => {
  const host = mount();
  const text = "Introduction\n\n" + Array.from({ length: 1024 }, (_, i) => `## Heading ${i}\n\nBody\n\n`).join("");
  const parsed = parseDocument({ id: "report", revision: "1", text });
  // Count work rather than timing a shared CI machine.
  let probes = 0, titles = 0;
  const doc = { ...parsed, headings: parsed.headings.map(h => ({
    ...h,
    get block() { probes++; return h.block; },
    get title() { titles++; return h.title; },
  })) };
  const props = saved(doc, 0);
  const go = vi.fn();
  const move = (current: number) => act(async () => root.render(
    <Contents id="outline" stage="ready" doc={doc} current={current} {...props} go={go}
      marks={<h3>Highlights</h3>} />,
  ));
  await move(0);
  const nav = host.querySelector("nav")!;
  const buttons = nav.querySelectorAll("button");
  expect(buttons).toHaveLength(1026);
  expect(nav.querySelector("[aria-current]")).toBeNull();
  buttons[20].focus();
  nav.scrollTop = 300;
  const outline = nav.querySelector<HTMLElement>(".sc-outline")!;
  outline.scrollTop = 840;
  titles = probes = 0;
  for (const [block, heading] of [[1, 0], [2, 0], [1026, 512], [2048, 1023], [3, 1]]) {
    await move(block);
    expect([...nav.querySelectorAll('[aria-current="location"]')]).toEqual([buttons[heading]]);
  }
  expect(probes).toBeLessThanOrEqual(5 * 11);
  expect(titles).toBe(0);
  expect(document.activeElement).toBe(buttons[20]);
  expect(nav.scrollTop).toBe(300);
  expect(outline.scrollTop).toBe(840);
  buttons[20].click();
  buttons[1024].click();
  expect(go.mock.calls).toEqual([[41]]);
  expect(props.goBookmark.mock.calls).toEqual([[{ block: 0, fraction: .4 }]]);
});

it("numbers repeated headings by position and parent, keeping saved passages separate", async () => {
  const host = mount();
  const text = "## First\n\n#### Results\n\n## Second\n\n### Results\n\nBody";
  const doc = parseDocument({ id: "report", revision: "1", text });
  const go = vi.fn();
  const props = saved(doc, 4);
  await act(async () => root.render(<Contents id="outline" stage="ready" doc={doc} current={4} {...props}
    go={go} marks={<h3>Highlights and notes</h3>} />));
  const numbers = host.querySelectorAll('.sc-outline [aria-hidden="true"]');
  expect([...numbers].map(n => n.textContent)).toEqual(["01", "02", "03", "04"]);
  const buttons = host.querySelectorAll<HTMLButtonElement>(".sc-outline button");
  expect(buttons[1].getAttribute("aria-description")).toBe("Section 2 in First");
  expect(buttons[3].getAttribute("aria-description")).toBe("Section 4 in Second");
  expect(buttons[1].style.paddingInlineStart).toBe(buttons[3].style.paddingInlineStart);
  expect(buttons[1].style.paddingInlineStart).not.toBe(buttons[0].style.paddingInlineStart);
  expect(buttons[3].getAttribute("aria-current")).toBe("location");
  expect([...host.querySelectorAll(".sc-saved h3")].map(h => h.textContent)).toEqual(["Bookmarks", "Highlights and notes"]);
  buttons[1].click();
  buttons[3].click();
  host.querySelector<HTMLButtonElement>('[aria-label="Bookmarks"] button')!.click();
  expect(go.mock.calls).toEqual([[1], [3]]);
  expect(props.goBookmark.mock.calls).toEqual([[{ block: 4, fraction: .4 }]]);
  host.querySelector<HTMLButtonElement>('[aria-label^="Remove bookmark"]')!.click();
  expect(props.removeBookmark.mock.calls).toEqual([[props.bookmarks[0].item]]);
  expect(document.activeElement).toBe(host.querySelector("h2"));
});

it("keeps the marker and live navigation when a preview finishes or the pane changes width", async () => {
  const host = mount();
  const doc = parseDocument({ id: "doc", revision: "1", text: "# Start\n\nBody" });
  const go = vi.fn(), compact = vi.fn();
  const props = saved(doc, 1);
  await act(async () => root.render(<Contents id="outline" stage="preview" doc={doc} current={0} {...props} bookmarks={[]} go={go} />));
  const item = host.querySelector("button")!;
  expect(item.disabled).toBe(true);
  await act(async () => root.render(<Contents id="outline" stage="ready" doc={doc} current={0} {...props} go={compact} />));
  expect(host.querySelector('[aria-current="location"]')).toBe(item);
  expect(item.disabled).toBe(false);
  item.click();
  host.querySelectorAll("button")[1].click();
  expect(compact.mock.calls).toEqual([[0]]);
  expect(props.goBookmark.mock.calls).toEqual([[{ block: 1, fraction: .4 }]]);
  expect(go).not.toHaveBeenCalled();
});
