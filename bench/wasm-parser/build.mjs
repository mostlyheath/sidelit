// Produce the normal competitive and playground builds with no changes to
// the shipping configurations or security policies. Only the trial builds
// get the experimental plugins.
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { readFileSync, readdirSync } from "node:fs";
import { build } from "vite";
import { trial, router, split, lazy, delivery, opening, recordRoute, overlap } from "./plugin.mjs";

const trace = process.argv[2] === "--trace";
const packed = process.env.VITE_WASM_PACK === "1";
if (packed) assert.ok(lazy, "Packed transfer requires the lazy Wasm build");

for (const [name, configFile] of [
  ["competitive", "bench/competitive/vite.config.ts"],
  ["playground", "vite.scorro.config.ts"],
]) {
  if (trace && name !== "competitive") continue;
  let control;
  for (const candidate of [false, true]) {
    const outDir = resolve("test-results/wasm", name + (trace ? "-trace" : "") + (candidate ? "-trial" : "-base"));
    await build({ configFile, mode: trace ? "find-trace" : "production",
      plugins: candidate ? [router(), opening(), packed && delivery(), recordRoute("__scorroTrial"), overlap()] : [],
      logLevel: "error", build: { outDir },
      worker: { plugins: () => candidate ? [trial(), packed && delivery(), overlap()] : [] } });
    const assets = readdirSync(resolve(outDir, "assets"));
    const worker = assets.find(a => /^worker-.*\.js$/.test(a));
    const bytes = readFileSync(resolve(outDir, "assets", worker));
    if (!candidate) control = bytes;
    else if (split) {
      assert.ok(bytes.equals(control), "Ordinary worker changed");
      const technical = assets.find(a => /^technical-.*\.js$/.test(a));
      console.log(name, "identical JS worker", bytes.length, "technical worker",
        readFileSync(resolve(outDir, "assets", technical)).length);
    } else {
      assert.equal(assets.some(a => a.startsWith("technical-")), false);
      const adapter = assets.find(a => /^model-.*\.js$/.test(a));
      assert.equal(!!adapter, lazy);
      console.log(name, "base worker", control.length, "trial worker", bytes.length,
        "lazy adapter", adapter ? readFileSync(resolve(outDir, "assets", adapter)).length : 0);
    }
    assert.equal(assets.some(a => a.startsWith("scorro_wasm_trial-") && a.endsWith(".wasm")), candidate);
  }
}
