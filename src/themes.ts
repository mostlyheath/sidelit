import shell from './style.css?raw';
import { DEFAULT_THEME, THEMES, type ResolvedTheme } from './appearance';

// The theme blocks in style.css are the one place a color is written. The
// isolated preview cannot read the shell's variables, so it gets them from here.
const roles = (block = '') => Object.fromEntries([...block.matchAll(/--([\w-]+):\s*(#[\da-f]{6}(?:[\da-f]{2})?);/g)].map(match => [match[1], match[2]]));
const base = roles(shell.match(/:root\s*\{([^}]+)\}/)?.[1]);

/** A theme's own color roles, without what it inherits from Fold Light. */
export const ownRoles = (theme: ResolvedTheme): Record<string, string> =>
  roles(shell.match(new RegExp(`:root\\[data-theme="${theme}"\\]\\s*\\{([^}]+)\\}`))?.[1]);

export const themeRoles = (theme: ResolvedTheme): Record<string, string> => ({ ...base, ...ownRoles(theme) });

const PREVIEW_ROLES = ['paper', 'chrome', 'panel', 'line', 'text', 'muted', 'accent', 'selected', 'error', 'syntax-keyword', 'syntax-string', 'syntax-number', 'syntax-variable', 'syntax-type'];
const declarations = (theme: ResolvedTheme) => {
  const colors = themeRoles(theme);
  return PREVIEW_ROLES.map(role => `--sl-${role}:${colors[role]}`).join(';');
};

/** Color variables for the preview document: the default, then one rule per theme. */
export const previewThemeStyle = `html{${declarations(DEFAULT_THEME)}}` + THEMES.map(theme => `html[data-theme=${theme}]{${declarations(theme)}}`).join('');
