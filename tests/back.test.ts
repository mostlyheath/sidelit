import { describe, expect, it } from "vitest";
import { Back, inView } from "../src/back";

const at = (block: number, path = "a") => ({ path, page: { block, offset: 125000 } });

describe("Back and Forward", () => {
  it("retraces the departures and returns to the arrivals, even after scrolling or switching tabs", () => {
    const history = new Back();
    expect(history.back()).toBeUndefined();
    expect(history.forward()).toBeUndefined();
    history.push(at(1), at(9));
    history.push(at(12), at(30, "b"));
    expect(history.back()).toEqual(at(12));
    expect(history.back()).toEqual(at(1));
    expect(history.canBack).toBe(false);
    expect(history.forward()).toEqual(at(9));
    expect(history.forward()).toEqual(at(30, "b"));
    expect(history.canForward).toBe(false);
  });

  it("ignores a jump that went nowhere, and a real jump cuts off Forward", () => {
    const history = new Back();
    history.push(at(1), at(2));
    history.back();
    history.push(at(1), at(1));
    expect(history.canForward).toBe(true);
    history.push(at(1), at(3));
    expect(history.forward()).toBeUndefined();
    expect(history.back()).toEqual(at(1));
    expect(history.forward()).toEqual(at(3));
  });

  it("drops both ends belonging to a closed tab but can still cross it in either direction", () => {
    const history = new Back();
    history.push(at(1), at(2, "b"));
    history.push(at(2, "b"), at(3, "b"));
    history.push(at(3, "b"), at(4, "c"));
    history.drop("b");
    expect(history.back()).toEqual(at(1));
    expect(history.forward()).toEqual(at(4, "c"));
    history.drop("a");
    expect(history.canBack).toBe(false);
    expect(history.back()).toBeUndefined();
  });

  it("keeps at most fifty jumps in all", () => {
    const history = new Back();
    for (let i = 0; i < 62; i++) history.push(at(i), at(i + 1));
    for (let i = 61; i >= 12; i--) expect(history.back()).toEqual(at(i));
    expect(history.back()).toBeUndefined();
    for (let i = 13; i <= 62; i++) expect(history.forward()).toEqual(at(i));
    expect(history.forward()).toBeUndefined();
  });
});

it("keeps both panes of a split page", () => {
  const history = new Back();
  const split = { ...at(3), source: { block: 81, offset: 0 } };
  history.push(split, at(3));
  expect(history.back()).toEqual(split);
});

it("maps blocks to lines only when Markdown has changed views, skipping frontmatter and link definitions", () => {
  const text = "---\ntitle: Sample\n---\n\n# Top\n\n[x]: example.md\n\n## Bottom\n";
  const page = { path: "a", page: { block: 1, offset: 0 } };
  const source = { path: "a", source: { block: 8, offset: 0 } };
  expect(inView(page, { text, mode: "source", format: "markdown" }).source).toEqual(source.source);
  expect(inView(source, { text, mode: "rendered", format: "markdown" }).page).toEqual(page.page);
});
