// Spellings where the source identifier, displayed label and decoded URL
// can all differ. Also exercise adjacent definitions and setext boundaries.
export function* linkCases() {
  for (const nl of ["\n", "\r\n"]) {
    for (const [key, label] of [["ΑΓΩ", "αγω"], ["東京", "東京"], ["a\\[b", "a\\[b"],
      ["a\\]b", "a\\]b"], ["a&amp;b", "A&amp;B"], ["A" + nl + "  B", "a b"],
      ["ab", " ab "], ["ẞ", "SS"], ["a\tb", "A B"]]) {
      for (const url of ["<a b>", "x\\(ab\\)", "/ab?x=&amp;y", "ab\\foo", "#p&#97;ge", "a\u00a0b", "ab\x7f"]) {
        for (const title of ["", ' "ab \\"&quot;"', nl + "  (a\\)b)", " 'a" + nl + "  b'"]) {
          const body = url + title;
          yield "[ab](" + body + ")";
          const definition = "[" + key + "]: " + body;
          yield definition + nl + nl + "[ab][" + label + "]";
          yield "[" + label + "][]" + nl + nl + definition;
          yield "[" + label + "]" + nl + nl + definition;
        }
      }
    }
    for (const prefix of ["", "# Heading" + nl, "[pre]: /path" + nl, "- List" + nl + nl + "  "]) {
      for (const suffix of ["[next]: /ab", "tail", "tail" + nl + "===", "---", "> end"]) {
        yield prefix + "[ab]:" + nl + "  /target  " + nl + suffix + nl + nl + "[ab]";
      }
    }
  }
}
