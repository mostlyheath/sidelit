// How many columns a code block needs, so its width can be set from its text and not from what CodeMirror
// has drawn: it draws only the lines near the window, so a width taken from the page would change while scrolling.

export const MAX_CODE_COLUMNS = 1000;
const TAB = 4;
// Combining marks, joiners, and variation selectors take no column of their own.
const JOINED = /^[\p{M}\u200b-\u200d\ufe00-\ufe0f]$/u;

/** The longest line, with tabs expanded and wide characters counted twice, plus the line-number gutter's digits. */
export function codeColumns(text: string): number {
  let longest = 0, lines = 1, column = 0;
  for (const char of text) {
    if (char === "\n") { lines += 1; column = 0; continue; }
    if (char === "\t") column += TAB - (column % TAB);
    else if (!JOINED.test(char)) column += wide(char.codePointAt(0)!) ? 2 : 1;
    if (column > longest) longest = column;
    if (longest >= MAX_CODE_COLUMNS) return MAX_CODE_COLUMNS;
  }
  return Math.min(MAX_CODE_COLUMNS, longest + String(lines).length);
}

// East Asian wide and fullwidth forms, and emoji, take two columns in a monospaced font.
function wide(code: number): boolean {
  return (code >= 0x1100 && code <= 0x115f) || (code >= 0x2e80 && code <= 0xa4cf) || (code >= 0xac00 && code <= 0xd7a3)
    || (code >= 0xf900 && code <= 0xfaff) || (code >= 0xfe30 && code <= 0xfe4f) || (code >= 0xff00 && code <= 0xff60)
    || (code >= 0xffe0 && code <= 0xffe6) || (code >= 0x1f300 && code <= 0x1faff) || (code >= 0x20000 && code <= 0x3fffd);
}
