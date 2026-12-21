// Use the same archived entry points a third-party Vite project gets.
import { chromium } from "@playwright/test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { copyFile, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { paper } from "../../../browser/pdf-fixture.ts";

const root = await mkdtemp(join(tmpdir(), "scorro-pdf-"));
const require = createRequire(import.meta.url);
const run = (...args) => execFileSync("pnpm", args, { cwd: root, stdio: "inherit" });
try {
  if (process.argv[2]) await copyFile(process.argv[2], join(root, "pdf.tgz"));
  else execFileSync("pnpm", ["pack", "--pack-destination", root], { stdio: "inherit" });
  const archive = (await readdir(root)).find(name => name.endsWith(".tgz"));
  await writeFile(join(root, "package.json"), JSON.stringify({
    private: true, type: "module", packageManager: require("../../../package.json").packageManager,
    dependencies: { "@sidelit/scorro-pdf": "file:" + archive },
    devDependencies: { vite: require("vite/package.json").version, typescript: require("typescript/package.json").version },
  }));
  await writeFile(join(root, "index.html"), '<!doctype html><script type="module" src="./main.ts"></script>');
  await writeFile(join(root, "main.ts"), `
    import { openPdf, renderPage } from "@sidelit/scorro-pdf";
    import "@sidelit/scorro-pdf/page.css";
    const file = new Blob([Uint8Array.from(atob("${paper(3).buffer.toString("base64")}"), c => c.charCodeAt(0))]);
    async function test() {
      const aborted = openPdf(file);
      aborted.dispose();
      await aborted.document.then(() => { throw Error("Ignored close"); }, e => {
        if (e.name !== "AbortError") throw e;
      });
      const session = openPdf(file);
      const pdf = await session.document;
      if (pdf.numPages !== 3) throw Error("Page count");
      const page = await renderPage(pdf, 2, 400);
      document.body.append(page.element);
      Object.assign(window, { closePdf() { page.dispose(); session.dispose(); } });
    }
    test().catch(error => document.body.dataset.failure = String(error));
  `);
  run("install", "--prefer-offline", "--ignore-scripts");
  run("exec", "tsc", "--strict", "--noEmit", "--target", "ES2022", "--module", "NodeNext", "main.ts");
  const consumer = createRequire(join(root, "package.json"));
  const vite = await import(pathToFileURL(consumer.resolve("vite")));
  const config = { root, configFile: false, logLevel: "warn" };
  const local = { host: "127.0.0.1", port: 0 };
  const browser = await chromium.launch();
  async function check(server) {
    const page = await browser.newPage();
    const origin = "http://127.0.0.1:" + server.httpServer.address().port;
    const errors = [];
    page.on("pageerror", e => errors.push(String(e)));
    page.on("response", r => { if (r.status() >= 400) errors.push(r.url()); });
    await page.route("**/*", route => {
      if (new URL(route.request().url()).origin === origin) return route.continue();
      errors.push("External request");
      return route.abort();
    });
    try {
      await page.goto(origin);
      await page.locator("body > div > canvas, body[data-failure]").first().waitFor({ state: "attached", timeout: 15000 });
      assert.equal(await page.locator("body").getAttribute("data-failure"), null);
      assert.match(await page.locator(".pdf-text").textContent(), /Observation 2/);
      assert.equal(await page.locator("body > div > canvas").evaluate(c => c.clientWidth), 400);
      await page.evaluate(() => window.closePdf());
      assert.equal(await page.locator("body > div > canvas, .pdf-text").count(), 0);
      assert.deepEqual(errors, []);
    } finally {
      if (errors.length) console.error(errors);
      await page.close();
      await server.close();
    }
  }
  try {
    await vite.build({ ...config, base: "./" });
    await check(await vite.preview({ ...config, preview: local }));
    console.log("PDF production smoke passed.");
    const dev = await vite.createServer({ ...config, server: local });
    await check(await dev.listen());
    console.log("PDF development smoke passed.");
  } finally { await browser.close(); }
} finally { await rm(root, { recursive: true, force: true }); }
