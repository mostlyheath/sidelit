import { execFileSync } from "node:child_process";
import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
await mkdir("dist", { recursive: true });
execFileSync("pnpm", ["exec", "tsc", "-p", "tsconfig.build.json"], { stdio: "inherit" });
await copyFile("src/page.css", "dist/page.css");
await writeFile("dist/page.css.d.ts", "export {};\n");
// Resolve workers relative to the installed package, including with pnpm's isolated layout.
let src = await readFile("dist/workers.js", "utf8");
for (const file of ["pdf.worker.min.mjs", "pdf.renderer.min.mjs"]) {
  const id = "pdfjs-dist/legacy/build/" + file;
  if (!src.includes(id)) throw new Error("Missing PDF.js worker URL");
  await copyFile(require.resolve(id), "dist/" + file);
  src = src.replace(id, "./" + file);
}
await writeFile("dist/workers.js", src);
