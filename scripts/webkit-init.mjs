// Writes the browser specs' mocked backend (browser/mock.ts) as a plain script, with the given Markdown files on its
// fake disk and the last one open, for scripts/webkit-shot.py to load before the app. Node 22.18 or later, which
// reads TypeScript.
//   node scripts/webkit-init.mjs OUT.js FILE.md [FILE.md …]
import { readFileSync, writeFileSync } from "node:fs";
import { basename } from "node:path";

const [out, ...documents] = process.argv.slice(2);
if (!out || !documents.length) {
  console.error("usage: node scripts/webkit-init.mjs OUT.js FILE.md [FILE.md …]");
  process.exit(2);
}
const { installMock } = await import(new URL("../browser/mock.ts", import.meta.url).href);
const root = "/work/notes";
const files = Object.fromEntries(documents.map((file) => [`${root}/${basename(file)}`, readFileSync(file, "utf8")]));
const config = { root, files, open: [Object.keys(files).at(-1)], targets: [] };
writeFileSync(out, `(${installMock.toString()})(${JSON.stringify(config)});\n`);
