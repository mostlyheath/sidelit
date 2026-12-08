// Documents the Crepe tests run through the real editor: tests/crepe-roundtrip.test.ts and tests/markdown-blocks.test.ts.
import { readFileSync } from 'node:fs';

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
];
