import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { mdxStyle } from '../src/preview-html';

const css = readFileSync('src/style.css', 'utf8');
const rule = (selector: string) => {
  const at = css.indexOf(selector + ' {');
  expect(at, selector).toBeGreaterThan(-1);
  return css.slice(at, css.indexOf('}', at));
};
const top = ':root:not([data-reading-width="full"]) .milkdown .ProseMirror >';

describe('one page', () => {
  it('caps every top-level block at 54 times the text size, centred, unless Full Width is on', () => {
    expect(css).toMatch(/\.milkdown \.ProseMirror \{ --page: calc\(var\(--document-font-size\) \* 54\)/);
    const body = rule(`${top} :not(.ProseMirror-gapcursor, .ProseMirror-separator, .ProseMirror-trailingBreak)`);
    expect(body).toMatch(/max-width:\s*var\(--page\)/);
    expect(body).toMatch(/margin-inline:\s*auto/);
  });

  it('makes a table and a code block exactly the page, never a width taken from their content', () => {
    const body = rule(`${top} :is(.milkdown-table-block, .milkdown-code-block)`);
    expect(body).toMatch(/width:\s*100%/);
    expect(body).not.toMatch(/fit-content|min-width/);
    expect(css).not.toContain('--code-columns');
    expect(readFileSync('src/Rich.tsx', 'utf8')).not.toContain('code-columns');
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

  it('applies the same page in the MDX preview, outside lists, quotes, and components', () => {
    expect(mdxStyle).toContain('#sidelit-root :is(p,h1,h2,h3,h4,h5,h6,ul,ol,blockquote,hr,.sidelit-callout,.sidelit-card,.sidelit-stack):not(');
    expect(mdxStyle).toContain('html:not([data-reading-width=full]) #sidelit-root :is(table,pre,.sidelit-diagram):not(:is(li,blockquote,table,.sidelit-callout,.sidelit-card,.sidelit-stack,.sidelit-diagram) *){width:100%;max-width:var(--page);margin-inline:auto;box-sizing:border-box}');
  });
});
