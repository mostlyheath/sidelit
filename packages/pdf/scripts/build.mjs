import { execFileSync } from "node:child_process";
import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { build } from "vite";
const require = createRequire(import.meta.url);
await mkdir("dist", { recursive: true });
execFileSync("pnpm", ["exec", "tsc", "-p", "tsconfig.build.json"], { stdio: "inherit" });
await copyFile("src/page.css", "dist/page.css");
await writeFile("dist/page.css.d.ts", "export {};\n");
// Resolve workers relative to the installed package, including with pnpm's isolated layout.
let src = await readFile("dist/workers.js", "utf8");
const parser = "pdfjs-dist/legacy/build/pdf.worker.mjs";
const renderer = "pdfjs-dist/legacy/build/pdf.renderer.min.mjs";
if (!src.includes(parser) || !src.includes(renderer)) throw new Error("Missing PDF.js worker URL");
// Consumers install stock pdfjs-dist. Ship the same minified, patched parser
// used in the app, without requiring consumers to patch their dependencies.
const { output } = await build({
  configFile: false, publicDir: false, worker: { format: "es" },
  build: { write: false, target: "safari16", rolldownOptions: { input: require.resolve(parser) + "?worker&url" } },
});
const assets = output.filter(file => file.type === "asset");
if (assets.length !== 1 || !assets[0].source.includes("mozilla/pdf.js#22865"))
  throw new Error("Check the PDF.js worker backport before packing Scorro PDF");
await writeFile("dist/pdf.worker.min.mjs", assets[0].source);
await copyFile(require.resolve(renderer), "dist/pdf.renderer.min.mjs");
src = src.replace(parser, "./pdf.worker.min.mjs").replace(renderer, "./pdf.renderer.min.mjs");
await writeFile("dist/workers.js", src);
