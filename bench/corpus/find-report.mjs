// Keep the existing report as the default. The long-paragraph control
// changes only paragraph boundaries within each set of observations.
import { scorroReport } from "../scorro-report.ts";

export const longParagraphs = process.env.SCORRO_LONG_PARAGRAPHS === "1";

export function findReport(chapters, revised = false) {
  const text = scorroReport(chapters, revised);
  return longParagraphs ? text.replace(/^(Exposure .*?)\n\n(?=Exposure)/gm, "$1 ") : text;
}
