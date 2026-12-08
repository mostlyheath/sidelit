import { describe, expect, it } from "vitest";
import {
  DEFAULT_FONT_SIZE,
  fontSize,
  savedFontSize,
  themePreference,
  resolvedTheme,
  isLightTheme,
  THEMES,
  interfaceFont,
  INTERFACE_FONTS,
  savedFullWidth,
  savedNotify,
  readingWidthName,
} from "../src/appearance";

describe("appearance preferences", () => {
  it("defaults to Stillwater Deep and preserves an explicit System preference", () => {
    expect(themePreference(null)).toBe("stillwater-deep");
    expect(themePreference("obsolete")).toBe("stillwater-deep");
    expect(themePreference('system')).toBe('system');
    expect(resolvedTheme("system", false)).toBe("stillwater-light");
    expect(resolvedTheme("system", true)).toBe("stillwater-deep");
  });
  it("keeps a saved theme, whatever the OS and the default are", () => {
    for (const name of ["light", "dark", "stillwater", "stillwater-deep", "stillwater-light"] as const) {
      expect(resolvedTheme(themePreference(name), true)).toBe(name);
      expect(resolvedTheme(themePreference(name), false)).toBe(name);
    }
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
