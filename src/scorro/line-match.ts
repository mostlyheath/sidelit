import { matchSourceText, type ScorroDocument, type ScorroMatch } from "@sidelit/scorro";

// Workspace search returns the first source hit on each line. Visible text
// alone can't distinguish repeated lines, or a URL from the link's label.
export function lineMatch(doc: ScorroDocument, result: { text: string; line: number }): ScorroMatch | undefined {
  const { text, line } = result;
  if (!text || !Number.isSafeInteger(line) || line < 1 || doc.partial) return;
  const source = doc.input.text;
  let start = 0;
  for (let i = 1; i < line; i++) {
    start = source.indexOf("\n", start) + 1;
    if (!start) return;
  }
  const end = source.indexOf("\n", start);
  const offset = source.slice(start, end < 0 ? undefined : end).indexOf(text);
  if (offset < 0) return;
  const at = start + offset;
  return matchSourceText(doc, { start: at, end: at + text.length });
}
