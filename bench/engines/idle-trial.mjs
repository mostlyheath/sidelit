// Experimental WebKit policy, built separately from the production control.
// Run pnpm bench:scorro:engines first on the same checkout.
import { build, preview } from "vite";
import { webkit } from "@playwright/test";
import { resolve } from "node:path";

const candidate = resolve("test-results/scorro-engines/experiment");
const control = resolve("test-results/scorro-engines/native");
let applied = false;
await build({
  configFile: "bench/competitive/vite.config.ts", logLevel: "error", build: { outDir: candidate },
  plugins: [{
    name: "experiment-without-idle", enforce: "pre",
    transform(code, id) {
      if (!id.endsWith("packages/engine/src/surface.ts")) return;
      // Allow desktop layout even without idle time. Keep post-layout
      // observation but only request idle work if the browser has that API.
      const check = 'typeof requestIdleCallback === "function" && ';
      const guard = "if (!idle && !timer &&";
      if (!code.includes(check) || !code.includes(guard)) throw Error("Review the layout policy before repeating");
      applied = true;
      return code.replace(check, "").replace(guard, "if (" + check + "!idle && !timer &&");
    },
  }],
});
if (!applied) throw Error("Missing experimental change");

for (const chapters of [420, 1280]) {
  for (const outDir of [control, candidate, candidate, control]) {
    const server = await preview({ configFile: false, build: { outDir }, preview: { host: "127.0.0.1", port: 0 } });
    const browser = await webkit.launch();
    try {
      const page = await browser.newPage({ viewport: { width: 1280, height: 860 } });
      const errors = [];
      page.on("pageerror", error => errors.push(error));
      await page.goto("http://127.0.0.1:" + server.httpServer.address().port + "/?name=scorro&chapters=" + chapters);
      await page.waitForFunction(() => !!window.measure);
      for (let open = 1; open <= 2; open++) {
        const timings = await page.evaluate(() => window.measure());
        if (errors.length) throw errors[0];
        const state = await page.evaluate(() => document.querySelector("article").className);
        console.log(JSON.stringify({ version: browser.version(), chapters,
          variant: outDir === control ? "original" : "experiment", open, state, ...timings }));
      }
    } finally {
      await browser.close();
      await server.close();
    }
  }
}
