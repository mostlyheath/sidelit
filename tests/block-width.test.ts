import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { codeColumns, MAX_CODE_COLUMNS } from '../src/block-width';
import { mdxStyle } from '../src/preview-html';

const css = readFileSync('src/style.css', 'utf8');
const rule = (selector: string) => {
  const at = css.indexOf(selector + ' {');
  expect(at, selector).toBeGreaterThan(-1);
  return css.slice(at, css.indexOf('}', at));
};

describe('code block columns', () => {
  it('counts the longest line and the digits of the line count', () => {
    expect(codeColumns('')).toBe(1);
    expect(codeColumns('abc')).toBe(4);
    expect(codeColumns('ab\nabcdef\nabc')).toBe(7);
    expect(codeColumns(Array.from({ length: 100 }, () => 'x').join('\n'))).toBe(4);
  });

  it('expands tabs to the next stop and counts wide characters twice', () => {
    expect(codeColumns('\tx')).toBe(6);
    expect(codeColumns('ab\tx')).toBe(6);
    expect(codeColumns('日本')).toBe(5);
    expect(codeColumns('😀')).toBe(3);
    // A letter with a combining accent is one column, as the same letter precomposed is.
    expect(codeColumns('e\u0301'.repeat(10))).toBe(codeColumns('\u00e9'.repeat(10)));
  });

  it('is bounded', () => {
    expect(codeColumns('x'.repeat(5000))).toBe(MAX_CODE_COLUMNS);
    expect(codeColumns('x'.repeat(MAX_CODE_COLUMNS - 1))).toBe(MAX_CODE_COLUMNS);
  });
});

describe('tables and code blocks on the prose axis', () => {
  const blocks = ':root:not([data-reading-width="full"]) .milkdown .ProseMirror > :is(.milkdown-table-block, .milkdown-code-block)';

  it('holds each to at least the measure, centers it, and stops it at the gutters, unless Full Width is on', () => {
    const body = rule(blocks);
    expect(body).toMatch(/min-width:\s*min\(var\(--measure\), 100%\)/);
    expect(body).toMatch(/max-width:\s*100%/);
    expect(body).toMatch(/margin-inline:\s*auto/);
    expect(body).toMatch(/width:\s*fit-content/);
  });

  it("sets a code block's width from its text, not from the lines CodeMirror has drawn", () => {
    const body = rule(':root:not([data-reading-width="full"]) .milkdown .ProseMirror > .milkdown-code-block');
    expect(body).toMatch(/width:\s*calc\(var\(--code-columns, 0\) \* var\(--document-font-size\) \* 0\.5 \+ 72px\)/);
    const rich = readFileSync('src/Rich.tsx', 'utf8');
    // A node decoration carries the count, so it never enters the document.
    expect(rich).toMatch(/Decoration\.node\([^)]*\{[^}]*style: `--code-columns: \$\{columnsOf\(node\)\}`/);
    expect(rich).toMatch(/columns\.set\(node, count = codeColumns\(node\.textContent\)\)/);
  });

  it('lets columns follow their content, never breaks a word to fit, and scrolls a table that is too wide', () => {
    expect(rule('.milkdown .ProseMirror table')).toMatch(/table-layout:\s*auto/);
    const cells = rule('.milkdown .ProseMirror :is(th, td)');
    expect(cells).toMatch(/overflow-wrap:\s*break-word/);
    expect(cells).not.toMatch(/anywhere|break-all/);
    // The scrolling box holds Crepe's handles too, and is their containing block, so they scroll with the table.
    const box = rule('.milkdown .milkdown-table-block > div');
    expect(box).toMatch(/overflow:\s*auto hidden/);
    expect(box).toMatch(/position:\s*relative/);
  });

  it('applies the same rule in the MDX preview, outside lists, quotes, and components', () => {
    // A callout, a card, and a stack are held like prose, so everything in the preview shares one left edge.
    expect(mdxStyle).toContain('#sidelit-root :is(p,h1,h2,h3,h4,h5,h6,ul,ol,blockquote,hr,.sidelit-callout,.sidelit-card,.sidelit-stack):not(');
    expect(mdxStyle).toContain('html:not([data-reading-width=full]) #sidelit-root :is(table,pre,.sidelit-diagram):not(:is(li,blockquote,table,.sidelit-callout,.sidelit-card,.sidelit-stack,.sidelit-diagram) *){width:fit-content;min-width:min(var(--measure),100%);max-width:100%;margin-inline:auto;box-sizing:border-box}');
  });
});
