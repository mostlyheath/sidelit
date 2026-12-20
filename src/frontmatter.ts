export function frontmatter(text: string) {
  const opening = /^(---|\+\+\+)[ \t]*\r?\n/.exec(text);
  if (!opening) return { prefix: "", body: text, unclosed: false };
  const closing = opening[1] === "---"
    ? /^(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/gm
    : /^\+\+\+[ \t]*(?:\r?\n|$)/gm;
  closing.lastIndex = opening[0].length;
  const end = closing.exec(text);
  if (!end) return { prefix: "", body: text, unclosed: true };
  let at = end.index + end[0].length;
  at += /^(?:[ \t]*\r?\n)*/.exec(text.slice(at))![0].length;
  return { prefix: text.slice(0, at), body: text.slice(at), unclosed: false };
}
