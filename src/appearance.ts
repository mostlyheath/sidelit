import { windowStore, type Store } from "./storage";

// "dark" and "light" are the amber Fold themes; their saved names predate Stillwater.
export const LIGHT_THEMES = ["stillwater-light", "light"] as const;
export const DARK_THEMES = ["stillwater-deep", "stillwater", "dark"] as const;
export const THEMES = [...DARK_THEMES, ...LIGHT_THEMES] as const;
export type ResolvedTheme = (typeof THEMES)[number];
export const DEFAULT_THEME = "stillwater-deep";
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
export const OPEN_SCORRO_KEY = "openMarkdownInScorro";
export const DEFAULT_FONT_SIZE = 16;
export const MIN_FONT_SIZE = 12;
export const MAX_FONT_SIZE = 28;
export const MONOSPACE_FONT = '"Inconsolata Variable", monospace';

export const MODES = [
  { value: "system", label: "System" },
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
] as const;

export interface Appearance {
  mode: (typeof MODES)[number]["value"];
  light: (typeof LIGHT_THEMES)[number];
  dark: (typeof DARK_THEMES)[number];
  newer?: number;
}

// Keep an unknown theme id until the person chooses a replacement for that slot.
// Only the known choices from availableAppearance reach the UI, CSS and diagnostics.
export interface SavedAppearance {
  mode: Appearance["mode"];
  light: string;
  dark: string;
  newer?: number;
}

export const DEFAULT_APPEARANCE: Appearance = { mode: "dark", light: "stillwater-light", dark: DEFAULT_THEME };

export function availableAppearance(saved: SavedAppearance): Appearance {
  return {
    ...saved,
    light: LIGHT_THEMES.find(t => t === saved.light) ?? DEFAULT_APPEARANCE.light,
    dark: DARK_THEMES.find(t => t === saved.dark) ?? DEFAULT_APPEARANCE.dark,
  };
}

export function appearanceChange(action: string): Partial<Appearance> | undefined {
  for (const { value } of MODES) if (action === `appearance-${value}`) return { mode: value };
  for (const light of LIGHT_THEMES) if (action === `theme-${light}`) return { light };
  for (const dark of DARK_THEMES) if (action === `theme-${dark}`) return { dark };
}

// Only the first migration seeds a matching Fold pair. On return from an older
// version its change wins, but it had no way to change the other slot.
function fromLegacy(old: string | null, saved?: SavedAppearance): SavedAppearance {
  const base = saved ?? (old === "light" || old === "dark"
    ? { ...DEFAULT_APPEARANCE, light: "light", dark: "dark" } : DEFAULT_APPEARANCE);
  if (old === "system") return { ...base, mode: "system" };
  if (old && LIGHT_THEMES.some(t => t === old)) return { ...base, mode: "light", light: old };
  if (old && DARK_THEMES.some(t => t === old)) return { ...base, mode: "dark", dark: old };
  return base;
}

export function readAppearance(store: Pick<Store, "getItem"> = windowStore): SavedAppearance {
  const old = store.getItem("themePreference");
  let record;
  try { record = JSON.parse(store.getItem("appearance") ?? "null"); } catch { return fromLegacy(old); }
  if (!record || typeof record !== "object") return fromLegacy(old);
  const { v = 1, mode, light, dark, legacy } = record;
  if (typeof v === "number" && v > 1) return { ...DEFAULT_APPEARANCE, newer: v };
  if (v !== 1 || !MODES.some(m => m.value === mode)) return fromLegacy(old);
  const saved = {
    mode,
    light: typeof light === "string" && light ? light : DEFAULT_APPEARANCE.light,
    dark: typeof dark === "string" && dark ? dark : DEFAULT_APPEARANCE.dark,
  };
  return old === legacy ? saved : fromLegacy(old, saved);
}

export function legacyTheme(choice: Appearance) {
  return choice.mode === "system" ? "system" : choice[choice.mode];
}

export function saveAppearance(choice: SavedAppearance, store: Store = windowStore) {
  if (choice.newer || readAppearance(store).newer) return;
  const { mode, light, dark } = choice;
  const legacy = legacyTheme(availableAppearance(choice));
  store.setItem("themePreference", legacy);
  store.setItem("appearance", JSON.stringify({ v: 1, mode, light, dark, legacy }));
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

export function resolvedTheme(choice: Appearance, systemDark: boolean): ResolvedTheme {
  const mode = choice.mode === "system" ? (systemDark ? "dark" : "light") : choice.mode;
  return choice[mode];
}

export function fontSize(value: number) {
  return Number.isFinite(value)
    ? Math.max(MIN_FONT_SIZE, Math.min(MAX_FONT_SIZE, Math.round(value)))
    : DEFAULT_FONT_SIZE;
}

export function savedFontSize(value: string | null) {
  return value?.trim() ? fontSize(Number(value)) : DEFAULT_FONT_SIZE;
}
