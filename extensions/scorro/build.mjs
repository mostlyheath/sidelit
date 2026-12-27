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

async function bundle(entry, { embedded = false, global } = {}) {
  const [result] = await build({
    configFile: false,
    logLevel: "warn",
    resolve: { conditions: ["worker", "module", "browser", "production"] },
    define: { "process.env.NODE_ENV": '"production"', "import.meta.env.SIDELIT_PLATFORM": '"embedded"' },
    plugins: [{
      name: "offline-parser",
      enforce: "pre",
      resolveId(id, importer) {
        if (embedded && importer === resolve("packages/engine/src/render-graphics.ts") &&
            id === "katex") {
          return resolve("extensions/scorro/bb-parts.ts");
        }
        if (embedded && id === "./syntax-tokens" && importer === resolve("packages/engine/src/render-code.ts")) {
          return resolve("extensions/scorro/bb-parts.ts");
        }
      },
      transform(source, id) {
        if (embedded && id === resolve("packages/engine/src/render-graphics.ts")) {
          // The math entry includes these styles with its own script.
          if (!source.includes('import("pele")')) throw Error("Check diagram packaging");
          return 'import { loadDiagram } from "../../../extensions/scorro/bb-parts";\n' +
            source.replace('import "katex/dist/katex.min.css";', "").replace('import("pele")', "loadDiagram()");
        }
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
        if (embedded) {
          const start = "const worker = takeWorker();";
          if (!source.includes(start)) throw Error("Check parser startup");
          return 'import { createParser, prepareParts } from "../../../extensions/scorro/bb-parts";\n' +
            source.replace(original, "createParser()").replace(start,
              `await prepareParts(input.text); if (signal.aborted) throw abort(); ${start}`);
        }
        return 'import Parser from "../../../extensions/scorro/parser.ts?worker&inline";\n' + source.replace(original, "new Parser()");
      },
    }],
    build: {
      target: "safari16", write: false, minify: "oxc",
      lib: { entry: "extensions/scorro/" + entry, formats: [global ? "iife" : "es"], name: global },
      rolldownOptions: { output: { codeSplitting: false } },
    },
  });
  const [main, ...others] = result.output.filter(file => file.type === "chunk");
  const assets = result.output.filter(file => file.type === "asset");
  if (others.length || assets.some(file => !file.fileName.endsWith(".css"))) throw Error("Unexpected reader dependency");
  return { code: main.code, css: assets.map(file => file.source).join("\n") };
}

// bb already has the bundle in memory. Keep megabytes of static assets
// out of the iframe attribute and HTML tokenizer. Only the parent sends
// assets, and the CSP pins every script, including deferred components.
function startReader(event) {
  if (parent === window || event.source !== parent || event.data?.type !== "scorro.reader.v2") return;
  removeEventListener("message", startReader);
  const snapshot = document.getElementById("snapshot");
  snapshot.refreshPort = event.data.refresh;
  const host = document.getElementById("reader");
  const { css, script: source } = event.data;
  host.components = event.data.components;
  function fail() {
    document.title = "Scorro · Failed";
    document.getElementById("reader").textContent = "Scorro couldn’t load this reader.";
  }
  const decoder = new TextDecoder();
  const style = document.createElement("style");
  style.textContent = decoder.decode(css);
  document.head.append(style);
  const script = document.createElement("script");
  script.type = "module";
  script.onerror = fail;
  script.textContent = decoder.decode(source);
  document.body.append(script);
}

function hash(script) {
  return "'sha256-" + createHash("sha256").update(script).digest("base64") + "'";
}

function woff2(styles) {
  // Both embedded browsers support WOFF2. Vite otherwise inlines three
  // copies of each KaTeX face in every snapshot, even for plain prose.
  return styles.replace(
    /@font-face\s*\{[^}]+\}/g, face => face.includes('format("woff2")')
      ? face.replace(/,url\(data:[^)]+\)format\("(?:woff|truetype)"\)/g, "") : face);
}

async function page(entry) {
  const { code, css: styles } = await bundle(entry);
  const css = entry === "ui.tsx" ? woff2(styles) : styles;
  const script = code.replace(/<\/script/gi, "<\\/script").replaceAll("\r\n", "\n");
  const bootstrap = `addEventListener("message", ${startReader});`;
  function html(embedded) {
    const policy = [hash(embedded ? embedded.script : script)];
    if (entry === "ui.tsx") policy.push("'wasm-unsafe-eval'");
    if (embedded) policy.push(hash(bootstrap), ...Object.values(embedded.parts).map(hash));
    return `<!doctype html><html lang="en"><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src ${policy.join(" ")}; style-src 'unsafe-inline'; worker-src blob:; font-src data:; img-src data:; base-uri 'none'; form-action 'none'">
<meta name="referrer" content="no-referrer">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Scorro</title><style>html,body,#reader{margin:0;height:100%;overflow:hidden}${embedded ? "" : css}</style>
<body>${entry === "ui.tsx" ? "<!--" + notices + "-->" : ""}<main id="reader">Opening Scorro…</main>
<script type="application/json" id="snapshot">__SCORRO_SNAPSHOT__</script>
${entry === "pdf.tsx" ? "__SCORRO_PDF__" : ""}
<script type="module">${embedded ? bootstrap : script}</script></body></html>`;
  }
  const standalone = html();
  if (entry !== "ui.tsx") return { standalone, bb: "export default " + JSON.stringify(standalone) + ";\n" };
  const reader = await bundle(entry, { embedded: true });
  const parser = await bundle("bb-parser.ts", { global: "ScorroParser" });
  const diagrams = await bundle("bb-diagrams.ts", { global: "ScorroDiagrams" });
  const math = await bundle("bb-math.ts", { global: "ScorroMath" });
  if (!math.css || reader.css.includes("KaTeX_Main")) throw Error("Check KaTeX style packaging");
  const syntax = await bundle("../../packages/engine/src/syntax-tokens.ts", { global: "ScorroSyntax" });
  const parts = {
    ScorroSyntax: syntax.code,
    ScorroParser: parser.code,
    ScorroDiagrams: diagrams.code,
    // Preserve the cascade. Reader overrides must still follow KaTeX.
    ScorroMath: math.code + `\n{const s=document.createElement("style");s.textContent=${JSON.stringify(woff2(math.css))};document.head.prepend(s)}`,
  };
  const assets = { css: woff2(reader.css), script: reader.code, ...parts };
  const bb = "export const assets = " + JSON.stringify(assets) +
    ";\nexport default " + JSON.stringify(html({ script: reader.code, parts })) + ";\n";
  return { standalone, bb };
}
async function emit(folder, file, contents) {
  const path = resolve("extensions", folder, "generated");
  await mkdir(path, { recursive: true });
  await writeFile(resolve(path, file), contents);
}
for (const [name, entry] of [["reader", "ui.tsx"], ["pdf", "pdf.tsx"]]) {
  const { standalone, bb } = await page(entry);
  await emit("bb-plugin-scorro", name + ".ts", bb);
  await emit("tern-scorro", name + ".html", standalone);
}
await emit("rex-scorro", "engine.js", (await bundle("terminal.ts", { global: "Scorro" })).code);
for (const target of ["rex-scorro", "tern-scorro"]) {
  await emit(target, "markdown.py", await readFile("extensions/scorro/markdown.py"));
}
