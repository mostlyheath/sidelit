export class ReadError extends Error {}

// Keep offsets against the original input rather than the body passed to remark.
export function bodyOffset(text: string) {
  const bom = text.startsWith("\uFEFF") ? 1 : 0;
  const start = /^(---|\+\+\+)[ \t]*\r?\n/.exec(text.slice(bom));
  // A delimiter alone, with an optional final newline, is ordinary
  // Markdown. There is no metadata body to protect from a partial read.
  if (!start || start[0].length + bom === text.length) return bom;
  const close = start[1] === "---" ? /^(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/gm : /^\+\+\+[ \t]*(?:\r?\n|$)/gm;
  close.lastIndex = bom + start[0].length;
  if (!close.exec(text)) throw new ReadError("The frontmatter has no closing delimiter. Open in Source to check it.");
  return close.lastIndex;
}
