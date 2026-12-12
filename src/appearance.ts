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
// The two View menu items and the original interfaceFont preference. Settings also lists installed families (fonts.ts).
export const INTERFACE_FONTS = ["plex", "system"] as const;
export type InterfaceFont = (typeof INTERFACE_FONTS)[number];
export const DEFAULT_INTERFACE_FONT: InterfaceFont = "plex";
export const INTERFACE_FONT_NAMES: Record<InterfaceFont, string> = {
  plex: "IBM Plex Sans",
  system: "System",
};
// Prose is held to about 76 characters a line; Full Width removes the cap. Kept per device, like the theme.
export const READING_WIDTH_KEY = "fullWidth";
export const readingWidthName = (full: boolean) => (full ? "full" : "capped");
/** Only the saved word "true" turns the cap off; anything else, or nothing, keeps it. */
export function savedFullWidth(value: string | null): boolean {
  return value === "true";
}
// The text caret blinks while it waits for the next key. Off, the rich editor's drawn caret and Source's caret
// stay solid. Kept per device, like the theme (SID-109).
export const CARET_KEY = "caretBlink";
/** Only the saved word "false" turns the blink off; anything else, or nothing, keeps it. */
export function savedCaretBlink(value: string | null): boolean {
  return value !== "false";
}
// A system notification when an agent hands over a document while the window is not focused. On unless turned off;
// Rust posts it and decides when, and the window only tells it this switch (`setNotify`).
export const NOTIFY_KEY = "notifyArrivals";
/** Only the saved word "false" turns notifications off; anything else, or nothing, keeps them on. */
export function savedNotify(value: string | null): boolean {
  return value !== "false";
}
export const DEFAULT_FONT_SIZE = 16;
export const MIN_FONT_SIZE = 12;
export const MAX_FONT_SIZE = 28;
export const MONOSPACE_FONT = '"Inconsolata Variable", monospace';

export function themePreference(value: string | null): ThemePreference {
  return value === "system" || THEMES.includes(value as ResolvedTheme)
    ? (value as ThemePreference)
    : DEFAULT_THEME;
}

export function interfaceFont(value: string | null): InterfaceFont {
  return INTERFACE_FONTS.includes(value as InterfaceFont)
    ? (value as InterfaceFont)
    : DEFAULT_INTERFACE_FONT;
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
