import { storageNewer, windowStore } from "../storage";

export const papers = {
  paper: ["Paper", "#faf8f2", "#272824"],
  white: ["White", "#ffffff", "#191d21"],
  dusk: ["Dusk", "#272522", "#eae0cd"],
  deep: ["Deep", "#171a24", "#e0e3ef"],
} as const;

export interface Preferences {
  theme: keyof typeof papers;
  serif: boolean;
  size: number | null;
  width: number;
  leading: number;
  gap: number;
  medium: boolean;
  justify: boolean;
  progress: boolean;
  resume: boolean;
  margins: boolean;
}

export const defaults: Preferences = {
  theme: "paper", serif: true, size: null, width: 33, leading: 1.63, gap: .89,
  medium: false, justify: false, progress: true, resume: true, margins: true,
};

export const dimensions = {
  size: { label: "Text size", min: 14, max: 32, step: 1, unit: " px" },
  leading: { label: "Line spacing", min: 1.2, max: 2.1, step: .01, unit: "" },
  gap: { label: "Paragraph spacing", min: .2, max: 1.6, step: .01, unit: " em" },
  width: { label: "Maximum width", min: 21, max: 44, step: 1, unit: " em" },
} as const;

const key = "scorroAppearance";
const newer = "A newer version saved these settings. Changes apply to this reading session only.";
const unavailable = "Reading settings couldn’t be saved. Changes apply to this reading session only.";

function record(): { values: Record<string, unknown>; notice?: string } {
  try {
    if (storageNewer()) return { values: {}, notice: newer };
    const raw = windowStore.getItem(key);
    if (raw === null) return { values: {} };
    const values = JSON.parse(raw);
    if (!values || typeof values !== "object" || Array.isArray(values)) return { values: {}, notice: unavailable };
    if (values.v !== undefined && values.v !== 1) {
      return { values: {}, notice: typeof values.v === "number" && values.v > 1 ? newer : unavailable };
    }
    return { values };
  } catch { return { values: {}, notice: unavailable }; }
}

function validated(values: Record<string, unknown>): Preferences {
  const prefs = { ...defaults };
  if (typeof values.theme === "string" && Object.hasOwn(papers, values.theme))
    prefs.theme = values.theme as Preferences["theme"];
  for (const field of ["serif", "medium", "justify", "progress", "resume", "margins"] as const) {
    const value = values[field];
    if (typeof value === "boolean") prefs[field] = value;
  }
  for (const field of Object.keys(dimensions) as (keyof typeof dimensions)[]) {
    const value = values[field];
    const { min, max, step } = dimensions[field];
    if (typeof value === "number" && value >= min && value <= max)
      prefs[field] = Number((Math.round(value / step) * step).toFixed(2));
  }
  return prefs;
}

export function loadPreferences() {
  const { values, notice } = record();
  return { prefs: validated(values), notice };
}

export function savePreferences(prefs: Preferences): string | undefined {
  // Another window may have upgraded the record since this reader opened.
  const { values, notice } = record();
  if (notice) return notice;
  try {
    const raw = JSON.stringify({ ...values, v: 1, ...validated({ ...prefs }) });
    windowStore.setItem(key, raw);
    if (windowStore.getItem(key) !== raw) return unavailable;
  } catch { return unavailable; }
}
