import { chromium } from "@playwright/test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { copyFile, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const require = createRequire(import.meta.url);
const root = await mkdtemp(join(tmpdir(), "scorro-consumer-"));
const run = (command, ...args) => execFileSync(command, args, { cwd: root, stdio: "inherit" });

async function install() {
  // No workspace resolution, aliases, lifecycle scripts or network on a cached install.
  if (process.argv[2]) await copyFile(process.argv[2], join(root, "scorro.tgz"));
  else execFileSync("pnpm", ["pack", "--pack-destination", root], { stdio: "inherit" });
  const [archive] = (await readdir(root)).filter(file => file.endsWith(".tgz"));
  await writeFile(join(root, "package.json"), JSON.stringify({
    private: true,
    type: "module",
    packageManager: require("../../../package.json").packageManager,
    dependencies: { "@sidelit/scorro": "file:" + archive },
    devDependencies: {
      typescript: require("typescript/package.json").version,
      vite: require("vite/package.json").version,
    },
  }));
  await copyFile("scripts/consumer.ts", join(root, "main.ts"));
  await writeFile(join(root, "index.html"),
    '<!doctype html><main style="height:600px"></main><script type="module" src="./main.ts"></script>');
  run("pnpm", "install", process.env.CI ? "--prefer-offline" : "--offline", "--ignore-scripts");

  const pkg = join(root, "node_modules/@sidelit/scorro");
  assert(!(await readdir(pkg)).includes("src"));
  const notices = (await readdir("licenses")).map(name => "licenses/" + name);
  for (const notice of ["LICENSE", ...notices]) {
    assert.deepEqual(await readFile(join(pkg, notice)), await readFile(notice));
  }
  assert.match(await readFile(join(pkg, "dist/worker-licenses.md"), "utf8"), /remark-parse/);
  run("pnpm", "exec", "tsc", "--strict", "--noEmit", "--target", "ES2022", "--module", "NodeNext", "main.ts");
  run(process.execPath, "--input-type=module", "-e", `
    import { parseDocument, updateDocument, createAnchor, readAnchor, resolveAnchors, inspectAnchor } from "@sidelit/scorro";
    const doc = parseDocument({ id: "node", revision: "1", text: "# Example" });
    if (doc.headings[0]?.title !== "Example") throw Error("DOM-free parse failed");
    const saved = createAnchor(doc, { block: 0, start: 0, end: 7 });
    const decoded = readAnchor(JSON.parse(JSON.stringify(saved)));
    if (decoded.status !== "ok") throw Error("Anchor failed to round-trip");
    const next = parseDocument({ id: "node", revision: "2", text: "Introduction.\\n\\n# Example" });
    const revised = updateDocument(next, { id: "node", revision: "3", text: "Revised introduction.\\n\\n# Example" });
    if (revised.headings !== next.headings) throw Error("DOM-free incremental update failed");
    const [result] = resolveAnchors(next, [decoded.anchor]);
    if (result.status !== "moved" || result.match.block !== 1 ||
        inspectAnchor(next, decoded.anchor).resolution.status !== "moved") throw Error("Passage moved");
  `);
}

async function check(browser, server) {
  const origin = "http://127.0.0.1:" + server.httpServer.address().port;
  const page = await browser.newPage({ serviceWorkers: "block" });
  const errors = [], workers = [];
  try {
    page.setDefaultTimeout(10000);
    page.on("worker", worker => workers.push(worker.url()));
    page.on("pageerror", error => errors.push(error.message));
    page.on("response", response => {
      if (response.status() >= 400) errors.push(response.status() + " " + response.url());
    });
    await page.route("**/*", route => {
      const url = route.request().url();
      if (new URL(url).origin === origin) return route.continue();
      errors.push("External request " + url);
      return route.abort();
    });
    await page.goto(origin + "/");
    await page.waitForFunction(async () => {
      if (!window.ready) throw Error("Consumer failed to start");
      await window.ready;
      return true;
    });
    await page.locator(".katex").first().waitFor();
    await page.locator(".scorro-diagram svg").first().waitFor();
    await page.waitForFunction(() => CSS.highlights.get("scorro-code-keyword")?.size);
    assert.equal(await page.locator("code[data-language=ts]").textContent(), "const count: number = 42;");
    assert.equal(await page.locator("h1").textContent(), "Inputs & outputs");
    assert.equal(workers.length, 1);
    const fonts = await page.evaluate(async () => {
      await document.fonts.ready;
      return [...document.fonts].filter(face => face.status === "loaded").map(face => face.family);
    });
    assert(fonts.some(name => name.includes("IBM Plex Serif")), "Missing Plex Serif");
    assert(fonts.some(name => name.includes("KaTeX")), "Missing KaTeX");
    await page.evaluate(() => window.reader.dispose());
    assert.equal(await page.evaluate(() => CSS.highlights.has("scorro-code-keyword")), false);
    assert.equal(await page.locator("main > *").count(), 0);
    assert.deepEqual(errors, []);
  } catch (error) {
    console.error(errors);
    throw error;
  } finally {
    await page.close();
    await server.close();
  }
}

try {
  await install();
  const consumer = createRequire(join(root, "package.json"));
  const vite = await import(pathToFileURL(consumer.resolve("vite")));
  const config = { root, configFile: false, logLevel: "warn" };
  const local = { host: "127.0.0.1", port: 0 };
  const browser = await chromium.launch();
  try {
    const { output } = await vite.build({ ...config, base: "./" });
    // The reader should leave parsing in the worker and fetch Pele on demand.
    const chunks = output.filter(file => file.type === "chunk");
    const modules = chunks.flatMap(chunk => chunk.moduleIds);
    assert(!modules.some(id => id.includes("/remark-parse/")), "Parser included on the main thread");
    const pele = chunks.find(chunk => chunk.moduleIds.some(id => id.includes("/pele/")));
    assert(pele?.isDynamicEntry, "Diagram renderer is no longer lazy");
    const syntax = chunks.find(chunk => chunk.moduleIds.some(id => id.endsWith("/syntax-tokens.js")));
    assert(syntax?.isDynamicEntry, "Syntax highlighting is no longer lazy");
    await check(browser, await vite.preview({ ...config, preview: local }));
    console.log("Scorro archive passed production smoke.");
    const dev = await vite.createServer({ ...config, server: local });
    await check(browser, await dev.listen());
    console.log("Scorro archive passed development smoke.");
  } finally {
    await browser.close();
  }
} finally {
  await rm(root, { recursive: true, force: true });
}
