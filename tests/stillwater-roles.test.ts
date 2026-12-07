import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { apply, exported, KEPT, STILLWATER_THEMES, VARIABLES } from '../scripts/stillwater-roles.ts';
import { ownRoles } from '../src/themes';

const shell = readFileSync('src/style.css', 'utf8');
const roles = (theme: string) => exported(readFileSync(`src/stillwater/${theme}.css`, 'utf8'));
const changedLines = (before: string, after: string) => {
  const was = before.split('\n');
  return after.split('\n').flatMap((line, at) => line === was[at] ? [] : [line.trim()]);
};

describe.each(STILLWATER_THEMES)('%s', (theme) => {
  it('holds the roles exported from palette.js', () => {
    expect(apply(shell, theme, roles(theme))).toBe(shell);
  });

  it('maps every exported role, and nothing that is not exported', () => {
    expect(Object.keys(roles(theme)).sort()).toEqual(Object.keys(VARIABLES).sort());
  });

  it('changes only its own block, and only the variables of the role that changed', () => {
    const changed = apply(shell, theme, { ...roles(theme), navigation: '#010203', mint: '#040506' });
    expect(changedLines(shell, changed).sort()).toEqual([
      '--chrome: #010203;', '--diff-inserted: #040506;', '--inline-code: #040506;', '--mint: #040506;',
      '--sidebar: #010203;', '--syntax-string: #040506;',
    ]);
    expect(changed.length).toBe(shell.length);
    const block = (text: string) => text.slice(text.indexOf(`:root[data-theme="${theme}"] {`)).split('\n}')[0];
    expect(changed.replace(block(changed), block(shell))).toBe(shell);
  });

  it('keeps a value of its own only where it still differs from the export, with a reason', () => {
    const own = ownRoles(theme);
    const shared = roles(theme);
    for (const [variable, kept] of Object.entries(KEPT[theme])) {
      const role = Object.keys(VARIABLES).find(name => VARIABLES[name].includes(variable))!;
      expect(own[variable], variable).toBe(kept.value);
      expect(kept.value, `${variable}: the export now agrees, so drop the exception`).not.toBe(shared[role]);
      expect(kept.why.length).toBeGreaterThan(20);
    }
  });
});

describe('the copies of the export', () => {
  it('are whole: twenty-one roles each, as six or eight hex digits', () => {
    for (const theme of STILLWATER_THEMES) {
      const text = readFileSync(`src/stillwater/${theme}.css`, 'utf8');
      expect(text).toMatch(/^\/\* .*Written by scripts\/export-themes\.cjs from palette\.js\. \*\/\n:root \{\n/);
      expect(text.match(/--stillwater-/g)).toHaveLength(21);
      expect(Object.keys(exported(text))).toHaveLength(21);
    }
  });

  it('refuses a block that is missing a variable, or an export that is missing a role', () => {
    expect(() => apply(shell.replace('--row-selected: #3a3e4d;', ''), 'stillwater-deep', roles('stillwater-deep'))).toThrow(/row-selected/);
    const { frost: _, ...rest } = roles('stillwater');
    expect(() => apply(shell, 'stillwater', rest)).toThrow(/frost/);
  });
});
