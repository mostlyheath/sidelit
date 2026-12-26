// A public, deterministic stand-in for a report. Real files stay outside the repo.
export const LAST_REFERENCE = "Hawthorn observatory archive, leaf 938";
export const REPEATED = "The glass was clean when the observer returned.";
export const MOVED = "A brass shutter controls exposure independently of the clock.";
export const REMOVED = "Check the west pier before changing the lens.";
export const FINDINGS = "The interval was 73 seconds.";

export function scorroReport(chapters = 420, revised = false): string {
  const sections = Array.from({ length: chapters }, (_, i) => {
    const paragraphs = Array.from({ length: 6 }, (_, j) =>
      `Exposure ${i + 1}.${j + 1}. The plates were kept in the dark until the telescope reached the meridian. ` +
      "A line drawn on the frame helps the observer align the next image. " +
      "The **central star** provides a reference even when a thin cloud dims the rest of the field. " +
      `Compare the clock reading with [the catalogue][archive]. The recorded offset was ${(i * 7 + j) % 19} μs.`
    );
    return [
      `## Observation ${i + 1}`,
      ...paragraphs,
      "### Conditions",
      i === 0 ? REPEATED : "At dawn the observer sealed the plate in a paper envelope.",
      ...(i % 24 === 0 ? [
        "| Exposure | Interval |\n| --- | ---: |\n| First | 30 s |\n| Second | 45 s |",
        "$$\nI = \\sum_{i=1}^{n} w_i x_i\n$$",
        "```text\n# This is data, never a heading\n```",
      ] : []),
    ].join("\n\n");
  });
  const early = [MOVED, REMOVED, FINDINGS];
  return [
    "---\ntitle: Meridian observations\n---",
    "# Meridian observations",
    "The observatory logged each exposure in a ledger.[^ledger] A late reference gives the archive number.",
    ...(revised ? ["The interval was 37 seconds."] : early),
    ...sections,
    ...(revised ? [MOVED, REPEATED] : []),
    "## Sources",
    LAST_REFERENCE,
    "[archive]: https://example.org/observations",
    "[^ledger]: The paper ledger and the photographic plates were stored separately.",
  ].join("\n\n") + "\n";
}

// Include inline formatting, Unicode, code, lists and a table in every section.
export function stationSections(chapters: number): string {
  return Array.from({ length: chapters }, (_, i) => [
    "## Station " + i, "The **reading** for 東京 😀 is `" + i + "`. See [the map](map.md).",
    "- Check `station-" + i + "`.\n- Confirm *status*.",
    "```js\nconst station = " + i + ";\n```",
    "| Station | Result |\n| --- | --- |\n| " + i + " | `ready` |",
  ].join("\n\n")).join("\n\n");
}

export function scorroManual(chapters = 1280, revised = false): string {
  return [
    "# Station manual",
    "Check each station " + (revised ? "after" : "before") + " calibration.",
    stationSections(chapters),
    "## Sources",
    LAST_REFERENCE,
  ].join("\n\n") + "\n";
}
