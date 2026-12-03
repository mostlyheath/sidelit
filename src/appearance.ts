// "dark" and "light" are the amber Fold themes; their saved names predate Stillwater.
export const THEMES = [
  "stillwater-deep",
  "stillwater-light",
  "stillwater",
  "dark",
  "light",
] as const;
export type ResolvedTheme = (typeof THEMES)[number];
export type ThemePreference = "system" | ResolvedTheme;
export const DEFAULT_THEME: ResolvedTheme = "stillwater-deep";
export const THEME_NAMES: Record<ResolvedTheme, string> = {
  "stillwater-deep": "Stillwater Deep",
  "stillwater-light": "Stillwater Light",
  stillwater: "Stillwater",
  dark: "Fold Dark",
  light: "Fold Light",
};
export const DEFAULT_FONT_SIZE = 16;
export const MIN_FONT_SIZE = 12;
export const MAX_FONT_SIZE = 28;
export const MONOSPACE_FONT = '"Inconsolata Variable", monospace';

export function themePreference(value: string | null): ThemePreference {
  return value === "system" || THEMES.includes(value as ResolvedTheme)
    ? (value as ThemePreference)
    : DEFAULT_THEME;
}

export function isLightTheme(theme: ResolvedTheme) {
  return theme === "light" || theme === "stillwater-light";
}

export function isStillwater(theme: ResolvedTheme) {
  return theme.startsWith("stillwater");
}

export function resolvedTheme(
  preference: ThemePreference,
  systemDark: boolean,
): ResolvedTheme {
  if (preference !== "system") return preference;
  return systemDark ? "stillwater-deep" : "stillwater-light";
}

export function fontSize(value: number) {
  return Number.isFinite(value)
    ? Math.max(MIN_FONT_SIZE, Math.min(MAX_FONT_SIZE, Math.round(value)))
    : DEFAULT_FONT_SIZE;
}

export function savedFontSize(value: string | null) {
  return value?.trim() ? fontSize(Number(value)) : DEFAULT_FONT_SIZE;
}
