// Mix resolved and unresolved labels, escapes and decoded characters
// across syntax boundaries instead of testing only isolated constructs.
export function* inlineCases() {
  for (const alt of ["", "ab", "a *b*", "**a**b", "ab *test*", "![foo](ab)", "[abc](ab)",
    "\x60a\x60", "a\\*b\\*", "a &amp; b", "a <i>ab</i> b", "a  \nb", "a\nb", "a  \r\nb",
    "a\n  b", "ab \\|", "a [ab][A]", "a ![foo][A]", "a[foo]", "東京😀", "a **b _ab_**"]) {
    for (const target of ["ab", '<a b> "title"', "ab (ab)", "", "a(b)c", "a\\*", "a&amp;b"])
      for (const prefix of ["", "- ", "> ", "Use ", "# "])
        for (const ending of ["](" + target + ")", "][A]\n\n[a]: " + target,
          "][]\n\n[" + alt + "]: " + target, "]\n\n[" + alt + "]: " + target])
          yield prefix + "![" + alt + ending;
  }

  for (const prefix of ["", "Try ", "- ", "> ", "# ", "**", "[", "a\\", "\x60"]) {
    for (const body of ["[ab]", "[a\\]b]", "\\[a]", "a\\\\", "\\!", "\\#", "\\&amp;", "&#0;", "&#128;",
      "&#x80;", "&#x1f600;", "&#xD800;", "&#xFFFF;", "&#x110000;", "&#97;", "&HilbertSpace;",
      "&ngE;", "&NotEqualTilde;", "&amp;", "&copy;", "&unknown;", "a ~~~b~~~", "\x60ab", "ab\x60",
      "\x60\x60a", "<ab>", "<ab b=>", "<i>", "ab<br/>", "<i\nb>", ">", "<", "[", "]", "[]", "a[]",
      "[ab](a\\\n  \"a\n> b\")", "[a](a", "[ab][ref]", "![ab]", "[ab](ab)", "\\*", "\\\\*ab*"]) {
      for (const end of ["", " ab", " \x60", "\nab", "\n  ab", "**", "]", "](/ab)", "\n\n[ab]: ab", "\n\n[ref]: ab"])
        yield prefix + body + end;
    }
  }
}
