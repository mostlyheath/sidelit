// Build from the repository root. Nothing is fetched at reading time.
import { execFileSync } from "node:child_process";
import { build } from "vite";
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";

const crate = "packages/engine/wasm";
execFileSync("cargo", ["build", "--locked", "--release", "--target", "wasm32-unknown-unknown",
  "--manifest-path", crate + "/Cargo.toml", "--target-dir", crate + "/target"], { stdio: "inherit" });
const notices = await readFile(crate + "/NOTICES.txt", "utf8");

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
        if (id === resolve("packages/pdf/src/workers.ts")) {
          // A sandboxed srcdoc has an opaque origin. Use classic inline
          // workers here so no module request has to cross that boundary.
          const code = source
            .replace('new URL("pdfjs-dist/legacy/build/pdf.renderer.min.mjs", import.meta.url).href', '""')
            .replace('new Worker(rendererUrl(), { type: "module" })', 'new Renderer()')
            .replace('const url = new URL("pdfjs-dist/legacy/build/pdf.worker.min.mjs", import.meta.url);', '')
            .replace('new Worker(url, { type: "module" })', 'new Parser()');
          if (code.includes("new Worker(") || code.includes("import.meta.url")) throw Error("Check PDF worker packaging");
          return `import Parser from "pdfjs-dist/legacy/build/pdf.worker.min.mjs?worker&inline";
                  import Renderer from "pdfjs-dist/legacy/build/pdf.renderer.min.mjs?worker&inline";
                  ${code}`;
        }
        if (id !== resolve("packages/engine/src/loader.ts")) return;
        // Vite's default worker URL requires a separate server origin.
        const original = 'new Worker(new URL("./worker.ts", import.meta.url), { type: "module" })';
        if (!source.includes(original)) throw Error("Check Scorro worker packaging");
        return 'import Parser from "../../../extensions/scorro/parser.ts?worker&inline";\n' + source.replace(original, "new Parser()");
      },
    }],
    build: {
      target: "safari16", write: false, minify: "oxc",
      lib: { entry: "extensions/scorro/" + entry, formats: [entry === "terminal.ts" ? "iife" : "es"], name: "Scorro" },
      rolldownOptions: { output: { codeSplitting: false } },
    },
  });
  const [main, ...others] = result.output.filter(file => file.type === "chunk");
  const assets = result.output.filter(file => file.type === "asset");
  if (others.length || assets.some(file => !file.fileName.endsWith(".css"))) throw Error("Unexpected reader dependency");
  return { code: main.code, css: assets.map(file => file.source).join("\n") };
}

async function page(entry) {
  const { code, css: styles } = await bundle(entry);
  // Both embedded browsers support WOFF2. Vite otherwise inlines three
  // copies of each KaTeX face in every snapshot, even for plain prose.
  const css = entry !== "ui.tsx" ? styles : styles.replace(
    /@font-face\s*\{[^}]+\}/g, face => face.includes('format("woff2")')
      ? face.replace(/,url\(data:[^)]+\)format\("(?:woff|truetype)"\)/g, "") : face);
  const script = code.replace(/<\/script/gi, "<\\/script").replaceAll("\r\n", "\n");
  const hash = createHash("sha256").update(script).digest("base64");
  return `<!doctype html><html lang="en"><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'sha256-${hash}'${entry === "ui.tsx" ? " 'wasm-unsafe-eval'" : ""}; style-src 'unsafe-inline'; worker-src blob:; font-src data:; img-src data:; base-uri 'none'; form-action 'none'">
<meta name="referrer" content="no-referrer">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Scorro</title><style>html,body,#reader{margin:0;height:100%;overflow:hidden}${css}</style>
<body>${entry === "ui.tsx" ? "<!--" + notices + "-->" : ""}<main id="reader">Opening Scorro…</main>
<script type="application/json" id="snapshot">__SCORRO_SNAPSHOT__</script>
${entry === "pdf.tsx" ? "__SCORRO_PDF__" : ""}
<script type="module">${script}</script></body></html>`;
}
async function emit(folder, file, contents) {
  const path = resolve("extensions", folder, "generated");
  await mkdir(path, { recursive: true });
  await writeFile(resolve(path, file), contents);
}
for (const [name, entry] of [["reader", "ui.tsx"], ["pdf", "pdf.tsx"]]) {
  const html = await page(entry);
  await emit("bb-plugin-scorro", name + ".ts", "export default " + JSON.stringify(html) + ";\n");
  await emit("tern-scorro", name + ".html", html);
}
await emit("rex-scorro", "engine.js", (await bundle("terminal.ts")).code);
for (const target of ["rex-scorro", "tern-scorro"]) {
  await emit(target, "markdown.py", await readFile("extensions/scorro/markdown.py"));
}
