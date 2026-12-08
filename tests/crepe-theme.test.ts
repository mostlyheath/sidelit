import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";

// Rich.tsx imports Crepe's common theme file by file, with src/crepe-toolbar.css in place of its toolbar.css.
const resolve = createRequire(import.meta.url).resolve;
const theme = (name: string) => readFileSync(resolve(`@milkdown/crepe/theme/common/${name}`), "utf8");
const firstRule = (css: string) => css.slice(css.indexOf("{"), css.indexOf("}") + 1);
const afterFirstRule = (css: string) => css.slice(css.indexOf("}") + 1);

describe("Crepe's theme", () => {
  it("is imported in full and in Crepe's order, with the toolbar from crepe-toolbar.css", () => {
    const crepe = [...theme("style.css").matchAll(/@import '\.\/([\w-]+\.css)';/g)].map((m) => m[1]);
    expect(crepe).toContain("toolbar.css");
    const rich = [...readFileSync("src/Rich.tsx", "utf8").matchAll(/^import "(@milkdown\/crepe\/theme\/common\/[\w-]+\.css|\.\/crepe-toolbar\.css)";$/gm)]
      .map((m) => m[1].replace("@milkdown/crepe/theme/common/", "").replace("./crepe-toolbar.css", "toolbar.css"));
    expect(rich).toEqual(crepe);
  });

  it("keeps Crepe's toolbar rules but the first, which looks for the tooltips only among .milkdown's children", () => {
    const ours = readFileSync("src/crepe-toolbar.css", "utf8").replace(/^\/\*[\s\S]*?\*\/\n/, "");
    const crepe = theme("toolbar.css");
    expect(afterFirstRule(ours).trim()).toBe(afterFirstRule(crepe).trim());
    expect(firstRule(ours)).toBe(firstRule(crepe));
    expect(ours.slice(0, ours.indexOf("{")).replace(/\s+/g, " ").trim()).toBe(
      ".milkdown:has(> .milkdown-link-preview[data-show='true']) > .milkdown-toolbar, .milkdown:has(> .milkdown-link-edit[data-show='true']) > .milkdown-toolbar");
    expect(crepe.slice(0, crepe.indexOf("{")).replace(/\s+/g, " ").trim()).toBe(
      ".milkdown:has(.milkdown-link-preview[data-show='true']) .milkdown-toolbar, .milkdown:has(.milkdown-link-edit[data-show='true']) .milkdown-toolbar");
  });
});
