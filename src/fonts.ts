import { MONOSPACE_FONT, interfaceFont, type InterfaceFont } from "./appearance";
import { windowStore, type Store } from "./storage";

export type FontChoice = "sidelit" | "system" | { family: string };
export type FontKey = "uiFont" | "readingFont" | "codeFont";
export interface SavedFont {
  choice: FontChoice;
  newer?: number;
  // For uiFont: the old key's word when this record was written, so a later change by an older Sidelit wins.
  legacy?: string;
}

// Font family names are CSS strings, including when they contain a comma or a quote.
export function quoteFamily(name: string): string | undefined {
  if (/\p{Cc}/u.test(name)) return undefined;
  return '"' + name.replace(/["\\]/g, '\\$&') + '"';
}

export function savedFont(raw: string | null, legacy: string | null = null): SavedFont {
  const fallback: SavedFont = { choice: "sidelit" };
  if (raw === null) return { choice: interfaceFont(legacy) === "system" ? "system" : "sidelit" };
  let record;
  try { record = JSON.parse(raw); } catch { return fallback; }
  if (!record || typeof record !== "object") return fallback;
  const { v = 1, choice } = record;
  if (Number.isInteger(v) && v > 1) return { ...fallback, newer: v };
  if (v !== 1) return fallback;
  if (choice === "sidelit" || choice === "system") return { choice };
  const kept = typeof record.legacy === "string" ? record.legacy : undefined;
  const name = choice?.family;
  // The same bound as fonts.rs, in Unicode characters.
  if (typeof name !== "string" || name.length > 256 || [...name].length > 128 ||
      !name.trim() || name.startsWith(".") || !quoteFamily(name)) return fallback;
  return kept === undefined ? { choice: { family: name } } : { choice: { family: name }, legacy: kept };
}

// The old key is the interface font an older Sidelit sets. It wins for the two choices both know,
// and over a named family once it no longer holds the word it held when the family was chosen.
export function interfaceChoice(raw: string | null, legacy: string | null): SavedFont {
  const saved = savedFont(raw, legacy);
  if (saved.newer || legacy === null) return saved;
  const old: FontChoice = interfaceFont(legacy) === "system" ? "system" : "sidelit";
  if (typeof saved.choice !== "object") return { choice: old };
  return saved.legacy === undefined || saved.legacy === legacy ? saved : { choice: old };
}

export function readFonts(store: Pick<Store, "getItem"> = windowStore): Record<FontKey, SavedFont> {
  return {
    uiFont: interfaceChoice(store.getItem("uiFont"), store.getItem("interfaceFont")),
    readingFont: savedFont(store.getItem("readingFont")),
    codeFont: savedFont(store.getItem("codeFont")),
  };
}

// The View menu and the old preference key know the same two choices.
export function legacyFont(choice: FontChoice): InterfaceFont | undefined {
  if (typeof choice === "object") return undefined;
  return choice === "system" ? "system" : "plex";
}

// Write only a deliberate choice. Older versions see only their two familiar words.
export function saveFont(key: FontKey, choice: FontChoice, store: Store = windowStore) {
  if (savedFont(store.getItem(key)).newer) return;
  const legacy = legacyFont(choice);
  if (key === "uiFont" && legacy) store.setItem("interfaceFont", legacy);
  const old = key === "uiFont" && !legacy ? store.getItem("interfaceFont") : null;
  store.setItem(key, JSON.stringify(old === null ? { v: 1, choice } : { v: 1, choice, legacy: old }));
}

const SYSTEM_MONO = 'ui-monospace, "SF Mono", Menlo, monospace';

export function fontStack(choice: FontChoice, available: string[] | undefined, code = false): string {
  if (choice === "system") return code ? SYSTEM_MONO : "var(--font-system)";
  const fallback = code ? MONOSPACE_FONT : "var(--font-plex)";
  // Before the list arrives, try the saved family: CSS falls back to Sidelit's font if it is gone.
  if (choice === "sidelit" || (available && !available.includes(choice.family))) return fallback;
  const quoted = quoteFamily(choice.family);
  return quoted ? `${quoted}, ${fallback}` : fallback;
}
