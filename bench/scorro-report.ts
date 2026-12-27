// A public, deterministic stand-in for a report. Real files stay outside the repo.
export const LAST_REFERENCE = "Hawthorn observatory archive, leaf 938";
export const REPEATED = "The glass was clean when the observer returned.";
export const MOVED = "A brass shutter controls exposure independently of the clock.";
export const REMOVED = "Check the west pier before changing the lens.";
export const FINDINGS = "The interval was 73 seconds.";

export function scorroReport(chapters = 420, revised = false): string {
  return observations(chapters, revised, false);
}

// A large research supplement. Mix citation groups and soft-wrapped prose
// with the same late definitions, tables, equations and fences as Meridian.
export function scorroPaper(chapters = 1280, revised = false): string {
  return observations(chapters, revised, true);
}

function observations(chapters: number, revised: boolean, paper: boolean) {
  const sections = Array.from({ length: chapters }, (_, i) => {
    const paragraphs = Array.from({ length: 6 }, (_, j) => {
      if (paper) {
        const n = 1 + (i * 31 + j * 7) % 920;
        const citation = [`[${n}]`, `[${n}, ${n + 7}]`, `[${n}–${n + 3}]`][j % 3];
        const lines = [
          `Exposure ${i + 1}.${j + 1}. The reduction followed the procedure of García et al. ${citation}.`,
          "We compared the **central star** against [the catalogue][archive].",
          `At a zenith angle of ${(i + j * 11) % 75}° the clock offset was ${(i * 7 + j) % 19} μs.`,
          `The uncertainty in the mean was ${(i + j) % 8 + 1} μs after rejection of ${n % 13} outliers.`,
        ];
        return lines.join(i % 4 === 1 ? "\n" : " ");
      }
      return (
        `Exposure ${i + 1}.${j + 1}. The plates were kept in the dark until the telescope reached the meridian. ` +
        "A line drawn on the frame helps the observer align the next image. " +
        "The **central star** provides a reference even when a thin cloud dims the rest of the field. " +
        `Compare the clock reading with [the catalogue][archive]. The recorded offset was ${(i * 7 + j) % 19} μs.`
      );
    });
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
