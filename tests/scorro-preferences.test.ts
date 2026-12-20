import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { defaults, loadPreferences, savePreferences } from "../src/scorro/preferences";

const key = "scorroAppearance";
const entries = new Map<string, string>();
beforeEach(() => {
  entries.clear();
  vi.stubGlobal("localStorage", {
    getItem: (name: string) => entries.get(name) ?? null,
    setItem: (name: string, value: string) => entries.set(name, value),
  });
});
afterEach(() => { vi.unstubAllGlobals(); });

test("reading uses responsive defaults until the first explicit change and stores only appearance", () => {
  expect(loadPreferences().prefs).toEqual({ ...defaults, size: null, progress: true });
  expect(entries.size).toBe(0);
  const custom = { ...defaults, theme: "deep" as const, size: 24, gap: 1.03, progress: false };
  const withExtra = { ...custom, path: "/private.md", selection: "a sentence" };
  expect(savePreferences(withExtra)).toBeUndefined();
  expect(entries.get("storageFormat")).toBe("1");
  expect(JSON.parse(entries.get(key)!)).toEqual({ v: 1, ...custom });
  expect(loadPreferences().prefs).toEqual(custom);
  savePreferences(defaults);
  expect(loadPreferences().prefs).toEqual(defaults);
});

test("invalid fields fall back independently and unrecognized fields stay on disk", () => {
  entries.set(key, JSON.stringify({
    v: 1, leading: 1.567, width: 900, gap: 0, size: "12", theme: "constructor",
    serif: false, justify: "true", progress: 0, extra: true,
  }));
  expect(loadPreferences().prefs).toEqual({ ...defaults, serif: false, leading: 1.57 });
  savePreferences(defaults);
  expect(JSON.parse(entries.get(key)!)).toEqual({ v: 1, ...defaults, extra: true });
});

test.each([
  ["storageFormat", "2"],
  [key, '{"v":2,"theme":"deep"}'],
])("rechecks %s before saving and reports newer data without replacing it", (name, value) => {
  const { prefs } = loadPreferences();
  entries.set(name, value);
  expect(savePreferences({ ...prefs, size: 28 })).toMatch(/newer version/);
  expect(loadPreferences()).toEqual({ prefs: defaults, notice: expect.stringMatching(/newer version/) });
  expect(Array.from(entries)).toEqual([[name, value]]);
});

test("unreadable records and unavailable storage leave settings usable for this session", () => {
  entries.set(key, "{");
  expect(loadPreferences().prefs).toEqual(defaults);
  expect(savePreferences(defaults)).toMatch(/session only/);
  expect(entries.get(key)).toBe("{");
  vi.stubGlobal("localStorage", undefined);
  expect(savePreferences(defaults)).toMatch(/session only/);
  vi.stubGlobal("localStorage", {
    getItem: () => null,
    setItem: () => { throw new Error("quota exceeded"); },
  });
  expect(savePreferences(defaults)).toMatch(/session only/);
});
