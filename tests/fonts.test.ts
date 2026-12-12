import { expect, it } from "vitest";
import { MONOSPACE_FONT } from "../src/appearance";
import { fontStack, interfaceChoice, quoteFamily, readFonts, savedFont, saveFont } from "../src/fonts";

it("quotes one CSS string and refuses control characters", () => {
  expect(quoteFamily(`Printer's "A", B\\C`)).toBe(String.raw`"Printer's \"A\", B\\C"`);
  for (const c of ["\0", "\n", "\r", "\t", "\x1f", "\x7f", "\x85", "\x9f"])
    expect(quoteFamily("A" + c + "B")).toBeUndefined();
});

it("reads the two older interface choices and a bounded family, ignoring unknown fields", () => {
  expect(savedFont(null, "plex").choice).toBe("sidelit");
  expect(savedFont(null, "system").choice).toBe("system");
  expect(savedFont(null, "junk").choice).toBe("sidelit");
  const choice = { family: "字".repeat(128) };
  expect(savedFont(JSON.stringify({ v: 1, choice, extra: true }), "system")).toEqual({ choice });
  expect(savedFont('{"choice":"system"}')).toEqual({ choice: "system" });
});

it("defaults on junk and distinguishes a newer record", () => {
  for (const raw of [null, "junk", "null", "[]", "{}", '{"v":"1","choice":"system"}',
    ...["junk", 12, ...["", " ", ".hidden", "A\nB", "字".repeat(129), false].map(family => ({ family }))]
      .map(choice => JSON.stringify({ v: 1, choice }))])
    expect(savedFont(raw)).toEqual({ choice: "sidelit" });
  expect(savedFont('{"v":2,"choice":"system"}', "system")).toEqual({ choice: "sidelit", newer: 2 });
});

it("keeps the old key readable and leaves newer choices alone, including their old key", () => {
  const values = new Map<string, string>();
  const store = { getItem: (key: string) => values.get(key) ?? null, setItem: (k: string, v: string) => values.set(k, v) };
  saveFont("uiFont", "system", store);
  expect(values.get("interfaceFont")).toBe("system");
  saveFont("uiFont", { family: "Georgia" }, store);
  expect(values.get("interfaceFont")).toBe("system");
  expect(readFonts(store).uiFont.choice).toEqual({ family: "Georgia" });
  saveFont("uiFont", "sidelit", store);
  expect(values.get("interfaceFont")).toBe("plex");
  values.set("uiFont", '{"v":2}');
  saveFont("uiFont", "system", store);
  expect(values.get("uiFont")).toBe('{"v":2}');
  expect(values.get("interfaceFont")).toBe("plex");
});

it("uses a family only in the current list for that choice", () => {
  const choice = { family: "Menlo" };
  expect(fontStack(choice, undefined, true)).toBe(`"Menlo", ${MONOSPACE_FONT}`);
  expect(fontStack(choice, [], true)).toBe(MONOSPACE_FONT);
  expect(fontStack(choice, ["Menlo"], true)).toBe(`"Menlo", ${MONOSPACE_FONT}`);
});

it("takes the old key's word when an older Sidelit changed it after this one saved", () => {
  const values = new Map<string, string>();
  const store = { getItem: (key: string) => values.get(key) ?? null, setItem: (k: string, v: string) => values.set(k, v) };
  saveFont("uiFont", "sidelit", store);
  values.set("interfaceFont", "system"); // an older Sidelit chose System
  expect(readFonts(store).uiFont.choice).toBe("system");
  saveFont("uiFont", { family: "Georgia" }, store);
  expect(readFonts(store).uiFont.choice).toEqual({ family: "Georgia" });
  values.set("interfaceFont", "plex"); // an older Sidelit chose Plex after the family
  expect(readFonts(store).uiFont.choice).toBe("sidelit");
  // A family saved before the old key existed stands until the old key changes.
  expect(interfaceChoice(JSON.stringify({ v: 1, choice: { family: "Georgia" } }), null).choice).toEqual({ family: "Georgia" });
  expect(interfaceChoice('{"v":2,"choice":"system"}', "plex").newer).toBe(2);
});
