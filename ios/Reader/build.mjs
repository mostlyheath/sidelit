// Run with pnpm exec node ios/Reader/build.mjs at the repository root.
// WKWebView's file origin must not depend on module fetches or a local server.
import { createHash } from "node:crypto";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { build } from "vite";

const [result] = await build({
  configFile: false, logLevel: "warn",
  resolve: { conditions: ["worker", "module", "browser", "production"] },
  define: { "process.env.NODE_ENV": '"production"' },
  plugins: [{
    name: "scorro-local-worker",
    enforce: "pre",
    transform(source, id) {
      if (id !== resolve("packages/engine/src/loader.ts")) return;
      const constructor = 'new Worker(new URL("./worker.ts", import.meta.url), { type: "module" })';
      if (!source.includes(constructor)) throw Error("Check Scorro parser packaging");
      return 'import Parser from "./worker.ts?worker&inline";\n' + source.replace(constructor, "new Parser()");
    },
  }],
  build: {
    target: "safari17", minify: "oxc", write: false,
    lib: { entry: "ios/Reader/index.ts", formats: ["iife"], name: "Sidelit" },
    rolldownOptions: { output: { codeSplitting: false } },
  },
});
const [main, ...rest] = result.output.filter(file => file.type === "chunk");
const assets = result.output.filter(file => file.type === "asset");
if (rest.length || !assets.length || assets.some(file => !file.fileName.endsWith(".css")))
  throw Error("Unexpected reader dependencies");
const script = main.code.replace(/<\/script/gi, "<\\/script").replaceAll("\r\n", "\n");
const hash = createHash("sha256").update(script).digest("base64");
const css = assets.map(file => file.source).join("\n").replace(/@font-face\s*\{[^}]+\}/g,
  face => face.includes('format("woff2")') ? face.replace(/,url\(data:[^)]+\)format\("(?:woff|truetype)"\)/g, "") : face);
const licenses = "packages/engine/licenses";
const notices = await Promise.all(["packages/engine/LICENSE", ...(await readdir(licenses))
  .sort().map(name => resolve(licenses, name))].map(file => readFile(file, "utf8")));
const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'sha256-${hash}'; style-src 'unsafe-inline'; worker-src blob:; font-src data:; base-uri 'none'; form-action 'none'">
<meta name="referrer" content="no-referrer">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Sidelit</title>
<style>${css}</style></head>
<body><main id="reader"></main><script>${script}</script>
<!--${notices.join("\n").replaceAll("-->", "-- >")}-->
</body></html>`;
await mkdir("ios/Reader/dist", { recursive: true });
// Xcode copies this folder wholesale. Fail closed on unexpected resources.
for (const entry of await readdir("ios/Reader/dist", { withFileTypes: true })) {
  if (entry.name !== "index.html" || !entry.isFile()) throw Error("Unexpected file in reader resources");
}
await writeFile("ios/Reader/dist/index.html", html);
