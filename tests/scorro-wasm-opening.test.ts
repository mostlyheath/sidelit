import { expect, it } from "vitest";
import { opening } from "../bench/wasm-parser/opening";
import { LAST_REFERENCE, scorroManual } from "../bench/scorro-report";
import { parseTree } from "../packages/engine/src/parse";

it("previews only complete leading blocks with the same source positions as the whole document", () => {
  for (const text of [
    scorroManual(8),
    "\uFEFF+++\r\nkey = 1\r\n+++\r\n# Météo\r\n\r\nRead **this** 😀.\r\n\r\n- List",
    "Start.\n\nAnother *word*.\n\nSee [the map][id].\n\n[id]: /later",
    "# Map\n\nCheck each station.\n\n" + "Long line ".repeat(300),
  ]) {
    const preview = opening(text)!;
    expect(preview.children.length).toBeGreaterThanOrEqual(2);
    expect(preview.children).toStrictEqual(parseTree(text).children.slice(0, preview.children.length));
    expect(preview.position?.end).toEqual(preview.children.at(-1)?.position?.end);
    expect(preview.position?.end.offset).toBeLessThan(1024);
  }
});

it("leaves uncertain, reference-dependent and unbounded openings to the ordinary worker", () => {
  for (const text of [
    "---\nkey: 1\n\n# Title\n\nWords\n\nMore",
    "# Title\n\nSee [map][id].\n\n[id]: /target",
    "# Title\n\nSecond line\nstill continuing\n\nLong",
    "Only one.\n\n- List", "# Heading\n\n## More\n\n...", "A\n\n".repeat(32),
  ]) expect(opening(text)).toBeUndefined();
});

it("keeps both manual revisions comparable with a single final search target", () => {
  const initial = scorroManual();
  const revised = scorroManual(1280, true);
  expect(revised).not.toEqual(initial);
  for (const text of [initial, revised]) {
    expect(text.match(/^## Station /gm)).toHaveLength(1280);
    expect(text.split(LAST_REFERENCE)).toHaveLength(2);
    expect(text.endsWith(LAST_REFERENCE + "\n")).toBe(true);
  }
});
