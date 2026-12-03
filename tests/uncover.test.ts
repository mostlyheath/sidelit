import { describe, expect, it } from "vitest";
import { scrollToClear } from "../src/uncover";

const panel = { x: 100, y: 300, width: 400, height: 170 };
describe("scrollToClear", () => {
  it("leaves a passage the panel does not cover", () => {
    expect(scrollToClear({ x: 120, y: 100, width: 200, height: 20 }, panel, { top: 80 })).toBe(0);
    expect(scrollToClear({ x: 520, y: 330, width: 50, height: 20 }, panel, { top: 80 })).toBe(0);
  });
  it("scrolls just enough to clear the panel's top edge", () => {
    expect(scrollToClear({ x: 120, y: 350, width: 200, height: 20 }, panel, { top: 80 })).toBe(370 - 288);
  });
  it("never pushes the passage's top out of the pane", () => {
    expect(scrollToClear({ x: 120, y: 350, width: 200, height: 200 }, panel, { top: 80 })).toBe(350 - 80 - 12);
  });
});
