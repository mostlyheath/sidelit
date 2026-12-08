// Documents the Crepe tests run through the real editor: tests/crepe-roundtrip.test.ts and tests/markdown-blocks.test.ts.
import { readFileSync } from 'node:fs';

/** Each form of raw HTML that is drawn while reading, as agents write it. */
export const HTML_CASES: [string, string][] = [
    ['inline HTML tags', 'Press <kbd>Ctrl</kbd>+<kbd>C</kbd>, H<sub>2</sub>O, x<sup>2</sup>, <mark>m</mark>, <u>u</u>, <ins>i</ins>, <del>d</del>, <s>s</s>, <small>sm</small>, <b>b</b>, <i>i</i>, <em>e</em>, <strong>st</strong>, <code>c</code>.\n'],
    ['inline HTML around Markdown', '<b>bold *em* and `code`</b> and <kbd>**K**</kbd>, <KBD>upper</KBD>, <b><i>nested</i></b>.\n'],
    ['line breaks in HTML', 'One<br>two<br/>\nthree<br />four\n'],
    ['line break in a table cell', '| a      | b            |\n| ------ | ------------ |\n| x<br>y | <kbd>K</kbd> |\n'],
    ['details around Markdown', '<details>\n<summary>More <kbd>K</kbd></summary>\n\nBody **text**.\n\n* a\n* b\n\n</details>\n\nAfter.\n'],
    ['details open, with its summary in a block of its own', '<details open>\n\n<summary>Open</summary>\n\nShown.\n\n</details>\n'],
    ['nested details', '<details>\n<summary>Outer</summary>\n\n<details>\n<summary>Inner</summary>\n\nDeep.\n\n</details>\n\n</details>\n'],
    ['details in a list', '* Item:\n\n  <details>\n  <summary>Steps</summary>\n\n  1. One\n\n  </details>\n'],
    ['details in one block', '<details><summary>One</summary>A short answer.</details>\n'],
    ['HTML table', '<table>\n  <tr><th align="left">A</th><th>B</th></tr>\n  <tr><td colspan="2">wide</td></tr>\n</table>\n'],
    ['centered paragraph with an image and links', '<p align="center">\n  <img src="assets/sidelit.png" alt="Logo" width="96">\n  <br>\n  <a href="https://example.com">Site</a> · <a href="#top">Top</a>\n</p>\n'],
    ['definition list', '<dl>\n  <dt>Term</dt>\n  <dd>Meaning.</dd>\n</dl>\n'],
    ['centered Markdown', '<div align="center">\n\n# Title\n\nText.\n\n</div>\n'],
];

export const BLOCK_CASES: [string, string][] = [
    ['ordinary', '# T\n\nText.\n\n- a\n- b\n\n> q\n\n```js\nx\n```\n\n---\n\n| a |\n| - |\n| b |\n'],
    ['raw HTML and comments', 'A\n\n<details>\n\nB\n\n</details>\n\n<!-- c -->\n\nD <!-- e --> f\n'],
    ['footnotes', 'Claim[^1]\n\n[^1]: Note\n\nAfter\n'],
    ['reference definitions', 'See [a][d].\n\n[d]: https://a.b\n\nAfter\n'],
    ['Mermaid and math', '```mermaid\ngraph LR\n```\n\n$$\nx\n$$\n\nEnd\n'],
    ['two lists', '- a\n\n* b\n'],
    ['alert and footnotes', '> [!NOTE]\n> Read this[^a].\n\nText[^b] and[^a].\n\n[^a]: First.\n\n[^b]: Second.\n'],
];
export const EXACT_CASES: [string, string][] = [
    ['dollars', 'Budget is $500 and $HOME, from $5 to $10.\n'],
    ['math', 'Energy $$E=mc^2$$ here.\n'],
    ['inline math', 'Energy $E=mc^2$ and $\\alpha$ here.\n'],
    ['display math', '$$\nE=mc^2\n$$\n'],
    ['lone dollar', 'Price $5 only.\n'],
    ['line break HTML', 'one<br>two\n'],
    ['block HTML', '<details><summary>More</summary>\n\nHidden **text**\n\n</details>\n'],
    ['HTML attributes', '<aside data-x="1">Raw</aside>\n'],
    ['comments', '# T\n\n<!-- keep me -->\n\nRead <!-- inline -->this.\n'],
    ['script text', '<script>inert()</script>\n'],
    ['footnotes', 'Claim[^1]\n\n[^1]: Source note\n'],
    ['extension blocks', ':::note\nHi\n:::\n'],
    ['Mermaid', '```mermaid\ngraph LR\n A --> B\n```\n'],
    // A local SVG draws as image data; the Markdown that names it is held to its bytes.
    ['SVG images', '![Flow](assets/flow.svg)\n\nA badge ![build](badges/build.svg "Build status") inline, and <img src="assets/flow.svg" alt="Flow" width="280">.\n'],
    // GitHub alerts and footnotes (src/github-syntax.ts keeps the marker and unmatched references bare).
    ['alerts', '> [!NOTE]\n> Useful information.\n\n> [!TIP]\n> Helpful advice.\n\n> [!IMPORTANT]\n> Key information.\n\n> [!WARNING]\n> Urgent info.\n\n> [!CAUTION]\n> Risks.\n'],
    ['alert in lower case after a hard break', '> [!warning]  \n> Two spaces end the marker line.\n'],
    ['alert with a paragraph of its own', '> [!TIP]\n>\n> A paragraph of its own.\n>\n> * and a list\n'],
    ['empty alert', '> [!NOTE]\n'],
    ['footnotes used once and twice', 'One[^a], two[^b], and one again[^a].\n\n[^a]: First note.\n\n[^b]: Second note,\n    on two lines.\n\n    And a second paragraph.\n'],
    ['footnote reference with no note', 'Claim[^missing] stands alone, as does [^x].\n'],
    ['footnote nobody refers to', 'Text.\n\n[^orphan]: Nobody refers to this.\n'],
    ['samples/Notes.md', readFileSync('samples/Notes.md', 'utf8')],
    ['footnote in an alert', '> [!IMPORTANT]\n> See this[^n].\n\n[^n]: The note, with **strong** text.\n'],
    // Raw HTML drawn while reading (src/html-draw.ts); Crepe keeps each tag as a node holding its text.
    ...HTML_CASES,
    ['samples/Readme.md', readFileSync('samples/Readme.md', 'utf8')],
];
