import { invoke } from "@tauri-apps/api/core";
import { expect, it, vi } from "vitest";
import { api, type SystemFonts } from "../src/api";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

it("requests the font list without arguments and keeps the system's family names", async () => {
  const fonts: SystemFonts = { version: 1, families: ["Menlo", "Printer's Serif"], fixed: ["Menlo"] };
  vi.mocked(invoke).mockResolvedValue(fonts);
  expect(await api.systemFonts()).toEqual(fonts);
  expect(invoke).toHaveBeenCalledWith("system_fonts");
});
