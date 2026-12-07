// Sidelit's three Stillwater themes take their color roles from `palette.js` in the Stillwater repository.
//
//   node scripts/stillwater-roles.ts ../stillwater
//
// copies that repository's exported roles (`themes/apps/*.css`) into `src/stillwater/` and writes them into
// the theme blocks of `src/style.css`. With no argument it writes from the copies already here. Nothing is
// fetched at build time; `tests/stillwater-roles.test.ts` fails when a block and its copy differ.
import { copyFileSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

export const STILLWATER_THEMES = ['stillwater-deep', 'stillwater', 'stillwater-light'] as const;
export type StillwaterTheme = (typeof STILLWATER_THEMES)[number];

/** Each shared role, and the variables in `src/style.css` that hold it (`DESIGN.md`, Colors). */
export const VARIABLES: Record<string, string[]> = {
  navigation: ['chrome', 'sidebar'],
  background: ['paper'],
  panel: ['panel'],
  raised: ['raised'],
  hairline: ['rule'],
  'control-outline': ['line'],
  'field-outline': ['outline'],
  selection: ['row-selected'],
  hover: ['hover'],
  emphasis: ['strong'],
  text: ['text', 'syntax-variable'],
  secondary: ['muted'],
  hint: ['hint'],
  faint: ['faint'],
  mint: ['mint', 'syntax-string', 'inline-code', 'diff-inserted'],
  frost: ['accent', 'syntax-type'],
  orchid: ['syntax-keyword'],
  sand: ['sand', 'syntax-number'],
  coral: ['error', 'diff-removed'],
  periwinkle: ['syntax-function'],
  cursor: ['cursor'],
};

/** Where Sidelit keeps a value of its own, and why (`APPS.md`, Open). */
export const KEPT: Record<StillwaterTheme, Record<string, { value: string; why: string }>> = {
  'stillwater-deep': {
    error: { value: '#f38a7f', why: 'Coral measures 3.9:1 on the warning fill, where error text needs 4.5.' },
  },
  stillwater: {
    hint: { value: '#888fa7', why: 'The shared hint measures 3.4:1 on the raised fill, where the band asks 3.5.' },
    error: { value: '#f38a7f', why: 'Coral measures 3.7:1 on the warning fill, where error text needs 4.5.' },
  },
  'stillwater-light': {},
};

/** The roles in one exported file. */
export function exported(css: string): Record<string, string> {
  return Object.fromEntries([...css.matchAll(/--stillwater-([\w-]+):\s*(#[\da-f]{6}(?:[\da-f]{2})?);/g)].map(match => [match[1], match[2]]));
}

/** The stylesheet with one theme's block holding the exported roles. Every other character is left as it was. */
export function apply(shell: string, theme: StillwaterTheme, roles: Record<string, string>): string {
  const head = `:root[data-theme="${theme}"] {`;
  const start = shell.indexOf(head);
  const end = shell.indexOf('\n}', start);
  if (start < 0 || end < 0) throw new Error(`No block for ${theme}`);
  let block = shell.slice(start, end);
  for (const [role, variables] of Object.entries(VARIABLES)) {
    if (!roles[role]) throw new Error(`${theme}: the export has no ${role}`);
    for (const variable of variables) {
      const line = new RegExp(`(\\n  --${variable}: )#[\\da-f]{6,8};`, 'g');
      if ((block.match(line) ?? []).length !== 1) throw new Error(`${theme}: --${variable} is not set exactly once`);
      block = block.replace(line, `$1${KEPT[theme][variable]?.value ?? roles[role]};`);
    }
  }
  return shell.slice(0, start) + block + shell.slice(end);
}

const copy = (theme: StillwaterTheme) => `src/stillwater/${theme}.css`;

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const source = process.argv[2];
  if (source) for (const theme of STILLWATER_THEMES) copyFileSync(join(source, 'themes', 'apps', `${theme}.css`), copy(theme));
  const before = readFileSync('src/style.css', 'utf8');
  const after = STILLWATER_THEMES.reduce((shell, theme) => apply(shell, theme, exported(readFileSync(copy(theme), 'utf8'))), before);
  if (after !== before) writeFileSync('src/style.css', after);
  console.log(after === before ? 'src/style.css already holds the exported roles.' : 'Wrote the exported roles into src/style.css.');
}
