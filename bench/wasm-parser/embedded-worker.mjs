// Compare the two shipping worker entries on the same standalone surface.
// Both builds retain the regular worker lifetime and module URL. The embedded
// entry includes its offline Wasm bytes, as in the bb and Tern builds.
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { resolve } from "node:path";
import { build } from "vite";

for (const variant of ["standalone", "embedded"]) {
  const outDir = resolve("test-results/scorro-workers", variant);
  await build({
    configFile: "bench/competitive/vite.config.ts",
    logLevel: "error",
    build: { outDir },
    plugins: variant === "standalone" ? [] : [{
      name: "embedded-parser",
      enforce: "pre",
      transform(source, id) {
        if (id !== resolve("packages/engine/src/loader.ts")) return;
        const url = 'new URL("./worker.ts", import.meta.url)';
        assert.ok(source.includes(url));
        return source.replace(url, 'new URL("../../../extensions/scorro/parser.ts", import.meta.url)');
      },
    }],
  });
  const assets = resolve(outDir, "assets");
  const workers = (await readdir(assets)).filter(name => /^(parser|worker)-.*\.js$/.test(name));
  assert.equal(workers.length, 1);
  const worker = await readFile(resolve(assets, workers[0]));
  assert.equal(worker.includes("parse_region"), variant === "embedded");
  console.log(variant, workers[0], worker.length);
}
