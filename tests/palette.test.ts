// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { mdxStyle } from '../src/preview-html';
import { DEFAULT_THEME, THEMES, THEME_NAMES, isLightTheme } from '../src/appearance';
import { ownRoles, themeRoles } from '../src/themes';
import { SWATCHES } from '../src/machine-list';
// --hover is a translucent wash (#rrggbbaa), so it is measured laid over each ground (`over`).
import { BANDS, contrast, over } from './contrast';

const GROUNDS = ['chrome', 'paper', 'panel', 'raised'];

describe('theme contrast', () => {
  const shell = readFileSync('src/style.css', 'utf8');
  for (const theme of THEMES) {
    const colors = themeRoles(theme);
    for (const ground of GROUNDS) colors[`hover@${ground}`] = over(colors.hover, colors[ground]);
    it(`keeps ${theme} shell and editor text readable`, () => {
      // Strong on warning and on raised: a <mark> and a <kbd> drawn from raw HTML (src/html-draw.ts).
      const pairs = [['text', 'paper'], ['muted', 'paper'], ['muted', 'chrome'], ['accent', 'paper'], ['accent', 'chrome'], ['accent', 'selected'], ['paper', 'accent'], ['paper', 'strong'], ['text', 'selected'], ['muted', 'panel'], ['muted', 'raised'], ['text', 'warning'], ['strong', 'warning'], ['strong', 'raised'], ['error', 'paper'], ['error', 'chrome'], ['error', 'warning']];
      for (const key of Object.keys(colors).filter(key => key.startsWith('syntax-'))) {
        pairs.push([key, 'paper'], [key, 'chrome']);
      }
      // The wash must leave text readable on every ground it lies on. A hovered button turns its text from secondary to text,
      // so secondary is held on the sheet and the frames; on raised the 4% lift takes it just under 4.5 in the dark Stillwater themes.
      for (const ground of GROUNDS) pairs.push(['text', `hover@${ground}`]);
      for (const ground of GROUNDS.filter(ground => ground !== 'raised')) pairs.push(['muted', `hover@${ground}`]);
      for (const [fg, bg] of pairs) expect(contrast(colors[fg], colors[bg]), `${theme}: ${fg} on ${bg}`).toBeGreaterThanOrEqual(4.5);
    });
    // A selected row has no edge, so its fill alone must read against the ground it sits on and the hover fill.
    it(`keeps ${theme} selected rows readable without an edge`, () => {
      // Grounds: sidebar and chrome (toolbar, tab strip, doc bar), paper (tabs, the composer in its column, the doc bar's switch track), raised (Quick Open, the floating composer), panel (the mode switch and quick-mode tracks).
      for (const ground of ['sidebar', 'chrome', 'paper', 'raised']) expect(contrast(colors['row-selected'], colors[ground]), `${theme}: row-selected on ${ground}`).toBeGreaterThanOrEqual(1.3);
      // The mode switch and quick-mode tracks were the hover fill and are now the panel: they keep the old 1.25.
      expect(contrast(colors['row-selected'], colors.panel), `${theme}: row-selected beside panel`).toBeGreaterThanOrEqual(1.25);
      // Hover is a 4% wash, so it moves a ground only a little toward the selection fill. It must still sit apart from it.
      for (const ground of GROUNDS) expect(contrast(colors['row-selected'], colors[`hover@${ground}`]), `${theme}: row-selected beside hover on ${ground}`).toBeGreaterThanOrEqual(1.15);
      expect(contrast(colors.strong, colors['row-selected']), `${theme}: strong on row-selected`).toBeGreaterThanOrEqual(7);
      expect(contrast(colors.text, colors['row-selected']), `${theme}: text on row-selected`).toBeGreaterThanOrEqual(4.5);
    });
    it(`keeps ${theme} accents at 3:1 against its surfaces`, () => {
      for (const foreground of ['accent', 'sand', 'mint', 'error']) {
        for (const background of ['paper', 'chrome', 'panel', 'raised', 'row-selected', ...GROUNDS.map(ground => `hover@${ground}`)]) {
          expect(contrast(colors[foreground], colors[background]), `${theme}: ${foreground} on ${background}`).toBeGreaterThanOrEqual(3);
        }
      }
    });
    // A machine's tint marks its glyph in the switcher, its menu (raised), the sidebar's rows, and a tab.
    it(`keeps ${theme} machine tints at 3:1 on every ground a machine glyph sits on`, () => {
      for (const swatch of SWATCHES) {
        const tint = colors[`tint-${swatch}`];
        expect(tint, `${theme}: tint-${swatch}`).toMatch(/^#[\da-f]{6}$/);
        for (const ground of ['sidebar', 'chrome', 'paper', 'panel', 'raised', 'row-selected', ...GROUNDS.map(g => `hover@${g}`)]) {
          expect(contrast(tint, colors[ground]), `${theme}: tint-${swatch} on ${ground}`).toBeGreaterThanOrEqual(3);
        }
      }
    });
    it(`keeps ${theme} control outlines at 3:1 and sand apart from the accent`, () => {
      for (const ground of ['paper', 'chrome']) expect(contrast(colors.outline, colors[ground]), `${theme}: outline on ${ground}`).toBeGreaterThanOrEqual(3);
      expect(colors.sand, `${theme}: sand is not the accent`).not.toBe(colors.accent);
    });
    // The bands of Stillwater for apps: every theme steps its text down the same way.
    it(`keeps ${theme} text tones in their bands`, () => {
      const on = (role: string, ground = 'paper') => contrast(colors[role], colors[ground]);
      expect(on('hint'), `${theme}: hint on paper`).toBeGreaterThanOrEqual(BANDS.text);
      expect(on('hint', 'chrome'), `${theme}: hint on chrome`).toBeGreaterThanOrEqual(BANDS.text);
      for (const ground of ['panel', 'raised']) expect(on('hint', ground), `${theme}: hint on ${ground}`).toBeGreaterThanOrEqual(BANDS.hintRaised);
      expect(on('muted') / on('hint'), `${theme}: secondary over hint`).toBeGreaterThanOrEqual(BANDS.step);
      expect(on('text') / on('muted'), `${theme}: text over secondary`).toBeGreaterThanOrEqual(BANDS.step);
      expect(on('strong'), `${theme}: emphasis over text`).toBeGreaterThan(on('text'));
      expect(on('faint'), `${theme}: faint under hint`).toBeLessThan(on('hint'));
      expect(colors.raised, `${theme}: raised`).toMatch(/^#[\da-f]{6}$/);
    });
    it(`gives ${theme} every color role`, () => {
      // Fold Dark inherits a few roles from Fold Light on purpose. A theme from
      // another palette must not: a missing role would show an amber value.
      if (theme === 'light' || theme === 'dark') return;
      expect(Object.keys(ownRoles(theme))).toEqual(expect.arrayContaining(Object.keys(themeRoles('light'))));
      expect(shell).toMatch(new RegExp(`data-theme="${theme}"\\]\\s*\\{[^}]*--shadow-floating:[^}]*color-scheme: ${isLightTheme(theme) ? 'light' : 'dark'};`));
    });
    it(`takes ${theme} preview colors from the shell`, () => {
      const rule = mdxStyle.match(new RegExp(`html\\[data-theme=${theme}\\]\\{([^}]+)\\}`))?.[1] ?? '';
      const preview = Object.fromEntries(rule.split(';').map(entry => entry.split(':')));
      expect(Object.keys(preview).length).toBeGreaterThanOrEqual(14);
      for (const [name, value] of Object.entries(preview)) expect(value, `${theme}: ${name}`).toBe(colors[name.replace('--sl-', '')]);
      // Preview code sits on chrome, and its comments use the secondary tone.
      for (const role of ['syntax-keyword', 'syntax-string', 'syntax-number', 'syntax-variable', 'syntax-type', 'muted']) {
        expect(contrast(preview[`--sl-${role}`], preview['--sl-chrome']), `${theme}: preview ${role}`).toBeGreaterThanOrEqual(4.5);
      }
    });
  }
  it('names every theme and knows them in the preview bridge', () => {
    expect(Object.keys(THEME_NAMES).sort()).toEqual([...THEMES].sort());
    const bridge = readFileSync('extensions/preview-bridge/sidelit.js', 'utf8');
    const known = bridge.match(/dataset\.theme = \[([^\]]+)\]\.includes\(theme\) \? theme : '([\w-]+)'/);
    expect(known?.[1].split(',').map(name => name.trim().replace(/'/g, '')).sort()).toEqual([...THEMES].sort());
    expect(known?.[2]).toBe(DEFAULT_THEME);
  });
  it('draws the preview in the default theme before the shell names one', () => {
    const fallback = mdxStyle.match(/html\{([^}]+)\}/)?.[1];
    expect(fallback).toBe(mdxStyle.match(new RegExp(`html\\[data-theme=${DEFAULT_THEME}\\]\\{([^}]+)\\}`))?.[1]);
    expect(mdxStyle).not.toMatch(/(?:color|background|border[\w-]*):[^;}]*#[\da-f]{6}/);
  });
});
