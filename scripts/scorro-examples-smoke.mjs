import { chromium } from "@playwright/test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, rm, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve, basename } from "node:path";
import { preview } from "vite";
import { paper } from "../browser/pdf-fixture.ts";

// Test the exact examples zip away from workspace dependency resolution.
// After deployment --live uses the unchanged public download URLs.
const downloads = resolve("test-results/scorro-site/downloads");
const dir = await mkdtemp(join(tmpdir(), "scorro-examples-"));
const browser = await chromium.launch();
try {
  execFileSync("unzip", ["-q", join(downloads, "scorro-examples-0.1.0.zip")], { cwd: dir });
  for (const name of ["node","react","vanilla","pdf"]) {
    const cwd = join(dir, name);
    const run = (...args) => execFileSync("pnpm", args, { cwd, encoding: "utf8" });
    if (!process.argv.includes("--live")) {
      const path = join(cwd, "package.json");
      const pkg = JSON.parse(await readFile(path, "utf8"));
      for (const [key, url] of Object.entries(pkg.dependencies)) {
        if (key.startsWith("@sidelit/")) pkg.dependencies[key] = "file:" + join(downloads, basename(url));
      }
      await writeFile(path, JSON.stringify(pkg));
    }
    run("install", "--ignore-scripts", "--prefer-offline");
    if (name === "node") {
      assert.match(run("start"), /moved.*block: 1/);
    } else {
      run("build");
      const server = await preview({ root: cwd, configFile: false, preview: { host: "127.0.0.1", port: 0 } });
      const page = await browser.newPage();
      const errors = [];
      page.on("pageerror", e => errors.push(String(e)));
      try {
        await page.goto("http://127.0.0.1:" + server.httpServer.address().port);
        if (name === "pdf") {
          await page.locator("input").setInputFiles(paper(3));
          await page.locator("main canvas").waitFor();
          assert.match(await page.locator(".pdf-text").textContent(), /Observation 1/);
        } else {
          await page.locator("main strong").waitFor();
          assert.equal(await page.locator("main strong").textContent(), "four");
          if (name === "vanilla") await page.locator(".katex").first().waitFor();
        }
        assert.deepEqual(errors, []);
      } finally { await page.close(); await server.close(); }
    }
    console.log(name + " example passed.");
  }
} finally {
  await browser.close();
  await rm(dir, { recursive: true, force: true });
}
