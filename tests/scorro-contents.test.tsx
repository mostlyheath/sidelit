// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { parseDocument } from "@sidelit/scorro";
import { Contents } from "../src/scorro/Contents";

let root: Root;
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
  const bookmarks = [0];
  const go = vi.fn();
  const move = (current: number) => act(async () => root.render(
    <Contents id="outline" stage="ready" doc={doc} current={current} bookmarks={bookmarks} go={go} />,
  ));
  await move(0);
  const nav = host.querySelector("nav")!;
  const buttons = nav.querySelectorAll("button");
  expect(buttons).toHaveLength(1025);
  expect(nav.querySelector("[aria-current]")).toBeNull();
  buttons[20].focus();
  nav.scrollTop = 300;
  titles = probes = 0;
  for (const [block, heading] of [[1, 0], [2, 0], [1026, 512], [2048, 1023], [3, 1]]) {
    await move(block);
    expect([...nav.querySelectorAll('[aria-current="location"]')]).toEqual([buttons[heading]]);
  }
  expect(probes).toBeLessThanOrEqual(5 * 11);
  expect(titles).toBe(0);
  expect(document.activeElement).toBe(buttons[20]);
  expect(nav.scrollTop).toBe(300);
  buttons[20].click();
  buttons[1024].click();
  expect(go.mock.calls).toEqual([[41], [0]]);
});

it("keeps the marker and live navigation when a preview finishes or the pane changes width", async () => {
  const host = mount();
  const doc = parseDocument({ id: "doc", revision: "1", text: "# Start\n\nBody" });
  const go = vi.fn(), compact = vi.fn();
  await act(async () => root.render(<Contents id="outline" stage="preview" doc={doc} current={0} bookmarks={[]} go={go} />));
  const item = host.querySelector("button")!;
  expect(item.disabled).toBe(true);
  await act(async () => root.render(<Contents id="outline" stage="ready" doc={doc} current={0} bookmarks={[1]} go={compact} />));
  expect(host.querySelector('[aria-current="location"]')).toBe(item);
  expect(item.disabled).toBe(false);
  item.click();
  host.querySelectorAll("button")[1].click();
  expect(compact.mock.calls).toEqual([[0], [1]]);
  expect(go).not.toHaveBeenCalled();
});
