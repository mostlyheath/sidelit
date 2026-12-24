// Build from the repository root. Nothing is fetched at reading time.
import { build } from "vite";
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";

async function bundle(entry) {
  const [result] = await build({
    configFile: false,
    logLevel: "warn",
    resolve: { conditions: ["worker", "module", "browser", "production"] },
    define: { "process.env.NODE_ENV": '"production"', "import.meta.env.SIDELIT_PLATFORM": '"embedded"' },
    plugins: [{
      name: "offline-parser",
      enforce: "pre",
      transform(source, id) {
        if (id !== resolve("packages/engine/src/loader.ts")) return;
        // Vite's default worker URL requires a separate server origin.
        const original = 'new Worker(new URL("./worker.ts", import.meta.url), { type: "module" })';
        if (!source.includes(original)) throw Error("Check Scorro worker packaging");
        return 'import Parser from "./worker.ts?worker&inline";\n' + source.replace(original, "new Parser()");
      },
    }],
    build: {
      target: "safari16", write: false, minify: true,
      lib: { entry: "extensions/scorro/" + entry, formats: ["iife"], name: "Scorro" },
      rolldownOptions: { output: { codeSplitting: false } },
    },
  });
  const [main, ...others] = result.output.filter(file => file.type === "chunk");
  const assets = result.output.filter(file => file.type === "asset");
  if (others.length || assets.some(file => !file.fileName.endsWith(".css"))) throw Error("Unexpected reader dependency");
  return { code: main.code, css: assets.map(file => file.source).join("\n") };
}

const { code, css } = await bundle("ui.tsx");
const script = code.replace(/<\/script/gi, "<\\/script").replaceAll("\r\n", "\n");
const hash = createHash("sha256").update(script).digest("base64");
const html = `<!doctype html><html lang="en"><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'sha256-${hash}'; style-src 'unsafe-inline'; worker-src blob:; font-src data:; img-src data:; base-uri 'none'; form-action 'none'">
<meta name="referrer" content="no-referrer">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Scorro</title><style>html,body,#reader{margin:0;height:100%;overflow:hidden}${css}</style>
<body><main id="reader">Opening Scorro…</main>
<script type="application/json" id="snapshot">__SCORRO_SNAPSHOT__</script>
<script>${script}</script></body></html>`;
async function emit(folder, file, contents) {
  const path = resolve("extensions", folder, "generated");
  await mkdir(path, { recursive: true });
  await writeFile(resolve(path, file), contents);
}
await emit("bb-plugin-scorro", "reader.ts", "export default " + JSON.stringify(html) + ";\n");
await emit("tern-scorro", "reader.html", html);
await emit("rex-scorro", "engine.js", (await bundle("terminal.ts")).code);
for (const target of ["rex-scorro", "tern-scorro"]) {
  await emit(target, "markdown.py", await readFile("extensions/scorro/markdown.py"));
}
