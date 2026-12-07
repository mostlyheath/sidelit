import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const css = readFileSync('src/style.css', 'utf8');
const rules = (selector: string) => [...css.matchAll(new RegExp(`(?:^|\\n)${selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} \\{([^}]*)\\}`, 'g'))].map(m => m[1]).join('\n');

describe('the request panel at its edges', () => {
  it('ends a long session name in an ellipsis inside the panel', () => {
    const line = rules('.feedback-session-line');
    expect(line).toMatch(/text-overflow:\s*ellipsis/);
    expect(line).toMatch(/white-space:\s*nowrap/);
    expect(line).toMatch(/overflow:\s*hidden/);
    // The line starts 8 left of the panel's content, so it may be 8 wider than it.
    expect(line).toMatch(/margin-left:\s*-8px/);
    expect(line).toMatch(/max-width:\s*calc\(100% \+ 8px\)/);
  });

  it("gives the scrolling box room for the session line's fill and a focus ring", () => {
    const box = rules('.feedback-delivery');
    expect(box).toMatch(/overflow:\s*auto/);
    expect(box).toMatch(/padding-inline:\s*8px/);
    expect(box).toMatch(/margin-inline:\s*-8px/);
  });
});
