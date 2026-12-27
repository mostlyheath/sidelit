// Synthetic inputs only. This temporary build must never become a distribution.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { resolve } from "node:path";
import { build } from "vite";

const base = resolve("test-results/scorro-capacity");
await mkdir(base, { recursive: true });
const dir = await mkdtemp(base + "/play-");
try {
  await build({
    configFile: resolve("vite.scorro.config.ts"), logLevel: "error",
    build: { outDir: dir },
    plugins: [{
      name: "synthetic-document-capacity",
      enforce: "pre",
      transform(code, id) {
        if (id !== resolve("packages/engine/src/document.ts")) return;
        assert(code.includes("SCORRO_LIMIT = 4 *"));
        return code.replace("SCORRO_LIMIT = 4 *", "SCORRO_LIMIT = 8 *");
      },
    }],
  });
  // Rotate order across three fresh browsers per input size.
  const sizes = [2400, 3600, 4780];
  for (let i = 0; i < sizes.length; i++) {
    for (const chapters of sizes) {
      execFileSync(process.execPath, ["bench/corpus/reopen.mjs", dir, "", "native"], {
        env: { ...process.env, SCORRO_PAPER: "1", SCORRO_DISK_INPUT: "1",
          SCORRO_CAPACITY: "1", SCORRO_CHAPTERS: String(chapters) },
        stdio: "inherit",
      });
    }
    sizes.push(sizes.shift());
  }
} finally { await rm(dir, { recursive: true, force: true }); }
