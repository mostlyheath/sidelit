import { describe, expect, it } from "vitest";
import {
  DEFAULT_FONT_SIZE,
  fontSize,
  savedFontSize,
  DEFAULT_APPEARANCE, availableAppearance, readAppearance, saveAppearance,
  resolvedTheme,
  isLightTheme,
  THEMES,
  interfaceFont,
  INTERFACE_FONTS,
  savedFullWidth,
  savedNotify,
  readingWidthName,
} from "../src/appearance";

function storage(legacy: string | null, record?: unknown) {
  const entries = new Map<string, string>();
  if (legacy !== null) entries.set("themePreference", legacy);
  if (record !== undefined) entries.set("appearance", JSON.stringify(record));
  return {
    entries,
    getItem: (k: string) => entries.get(k) ?? null,
    setItem: (k: string, value: string) => { entries.set(k, value); },
  };
}

describe("appearance preferences", () => {
  it.each([
    [null, "dark", "stillwater-light", "stillwater-deep"],
    ["invalid", "dark", "stillwater-light", "stillwater-deep"],
    ["system", "system", "stillwater-light", "stillwater-deep"],
    ["stillwater-deep", "dark", "stillwater-light", "stillwater-deep"],
    ["stillwater", "dark", "stillwater-light", "stillwater"],
    ["stillwater-light", "light", "stillwater-light", "stillwater-deep"],
    ["dark", "dark", "light", "dark"],
    ["light", "light", "light", "dark"],
  ])("migrates %s in memory only", (legacy, mode, light, dark) => {
    const store = storage(legacy);
    const before = new Map(store.entries);
    expect(readAppearance(store)).toEqual({ mode, light, dark });
    expect(store.entries).toEqual(before);
  });

  it("uses only the selected slot, following the Mac only for System", () => {
    const pair = { light: "light", dark: "stillwater" } as const;
    for (const systemDark of [true, false]) {
      expect(resolvedTheme({ ...pair, mode: "system" }, systemDark)).toBe(systemDark ? pair.dark : pair.light);
      for (const mode of ["light", "dark"] as const) {
        expect(resolvedTheme({ ...pair, mode }, systemDark)).toBe(pair[mode]);
      }
    }
  });

  it("honors an older app's later choice without reseeding the other slot", () => {
    const saved = { ...DEFAULT_APPEARANCE, dark: "stillwater" } as const;
    for (const [old, change] of [
      ["system", { mode: "system" }], ["light", { mode: "light", light: "light" }],
      ["dark", { mode: "dark", dark: "dark" }], ["invalid", {}],
    ] as const) {
      const store = storage(null);
      saveAppearance(saved, store);
      expect(store.getItem("themePreference")).toBe("stillwater");
      store.setItem("themePreference", old);
      const before = new Map(store.entries);
      const next = readAppearance(store);
      expect(next).toEqual({ ...saved, ...change });
      expect(store.entries).toEqual(before);
      saveAppearance(next, store);
      expect(readAppearance(store)).toEqual(next);
    }
  });

  it("leaves both keys alone for a newer record, even one written since the read", () => {
    const store = storage("light", { v: 2, mode: "light" });
    const before = new Map(store.entries);
    expect(readAppearance(store)).toEqual({ ...DEFAULT_APPEARANCE, newer: 2 });
    saveAppearance({ ...DEFAULT_APPEARANCE, mode: "system" }, store);
    expect(store.entries).toEqual(before);
  });

  it("counts any version past 1 as newer, not only a whole number", () => {
    const store = storage("light", { v: 2.5, mode: "light" });
    const before = new Map(store.entries);
    expect(readAppearance(store).newer).toBe(2.5);
    saveAppearance({ ...DEFAULT_APPEARANCE, mode: "system" }, store);
    expect(store.entries).toEqual(before);
  });

  it("keeps unknown ids through other choices and shows only themes it knows", () => {
    const pair = { mode: "system", light: "day", dark: "night" } as const;
    const store = storage("system", { ...pair, legacy: "system", extra: 3 });
    const saved = readAppearance(store);
    expect(saved).toEqual(pair);
    expect(availableAppearance(saved)).toEqual({ ...DEFAULT_APPEARANCE, mode: "system" });
    saveAppearance({ ...saved, mode: "dark" }, store);
    expect(store.getItem("themePreference")).toBe("stillwater-deep");
    expect(readAppearance(store)).toEqual({ ...pair, mode: "dark" });
    saveAppearance({ ...readAppearance(store), dark: "stillwater" }, store);
    expect(readAppearance(store)).toEqual({ ...pair, mode: "dark", dark: "stillwater" });
  });

  it("falls back safely for corrupt records and never uses a theme in the wrong slot", () => {
    const store = storage("light");
    store.setItem("appearance", "{");
    expect(readAppearance(store)).toEqual({ mode: "light", light: "light", dark: "dark" });
    expect(availableAppearance(readAppearance(storage(null, { mode: "dark", light: "dark", dark: "light" })))).toEqual(DEFAULT_APPEARANCE);
  });
  it("knows which themes are light", () => {
    expect(THEMES.filter(isLightTheme)).toEqual(["stillwater-light", "light"]);
  });
  it("keeps the interface font to the two known choices", () => {
    expect([...INTERFACE_FONTS]).toEqual(["plex", "system"]);
    expect(interfaceFont(null)).toBe("plex");
    expect(interfaceFont("")).toBe("plex");
    expect(interfaceFont("Comic Sans")).toBe("plex");
    expect(interfaceFont("system")).toBe("system");
    expect(interfaceFont("plex")).toBe("plex");
  });
  it("bounds font sizes and recovers from invalid stored values", () => {
    for (const value of [null, "", " ", "not a size", "Infinity"])
      expect(savedFontSize(value)).toBe(DEFAULT_FONT_SIZE);
    expect(savedFontSize("20")).toBe(20);
    expect(fontSize(20.3)).toBe(20);
    expect(fontSize(11)).toBe(12);
    expect(fontSize(29)).toBe(28);
    expect(fontSize(NaN)).toBe(DEFAULT_FONT_SIZE);
  });
  it("keeps the reading-width cap unless the saved choice is exactly true", () => {
    expect(savedFullWidth(null)).toBe(false);
    expect(savedFullWidth("")).toBe(false);
    expect(savedFullWidth("false")).toBe(false);
    expect(savedFullWidth("1")).toBe(false);
    expect(savedFullWidth("TRUE")).toBe(false);
    expect(savedFullWidth("true")).toBe(true);
    expect(readingWidthName(true)).toBe("full");
    expect(readingWidthName(false)).toBe("capped");
  });
  it("notifies when a document arrives unless the saved choice is exactly false", () => {
    expect(savedNotify(null)).toBe(true);
    expect(savedNotify("")).toBe(true);
    expect(savedNotify("true")).toBe(true);
    expect(savedNotify("0")).toBe(true);
    expect(savedNotify("FALSE")).toBe(true);
    expect(savedNotify("false")).toBe(false);
  });
});
