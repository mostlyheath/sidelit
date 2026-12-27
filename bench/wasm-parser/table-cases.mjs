// Mix independently optional outer pipes, padding, surplus cells and
// Markdown constructs that may interrupt or precede a table.
export function* tableCases() {
  for (const header of ["a | b", "| a | b |", "a|b|", "|a|b", "| a |", "a"]) {
    for (const marker of ["---|---", "| :- | -: |", "- | -", "-|-", ":-: | ---:", "|---|", ":-:"]) {
      for (const row of ["ab", "a | b", "| a | b |", "a|b|", "|a|b", "a | b | ab", "|a|b|c|d|",
        "|ab|", "|", "||", "||b|", "| a ||", "| a |  ", "ab|cd|**e**", "  a|b ", "    a|b",
        "a\\|b|c", "a|b|a\\|b", "a|`x\\|ab`", "a|**ab**", "a|東京 😀", "a|b|&amp;", "a|b|a@b.com",
        "a|[ab](first\\\\|second)", "<a>", "----"]) {
        const text = header + "\n" + marker + "\n" + row;
        yield text;
        yield text.replaceAll("\n", "\r\n");
        yield "Intro\n" + text;
        yield "> " + text.replaceAll("\n", "\n> ");
        yield "- Item\n\n  " + text.replaceAll("\n", "\n  ");
      }
    }
  }
}
