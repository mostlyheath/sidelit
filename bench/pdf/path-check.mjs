// Verify the actual worker boundary separately from timing and pixel tests.
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { chromium } from "@playwright/test";
import { preview } from "vite";
import { installMock } from "../../browser/mock.ts";
import { fixtures, report } from "./fixtures.mjs";

async function read(outDir, points = fixtures.atlas.points) {
  const server = await preview({ configFile: false, build: { outDir: resolve(outDir) },
    preview: { host: "127.0.0.1", port: 0 } });
  try {
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage();
      await page.addInitScript(installMock, { root: "", files: {}, open: [], targets: [] });
      await page.addInitScript(() => {
        window.chunks = [];
        window.Worker = class extends Worker {
          postMessage(message, ...rest) {
            if (message.action === "AppendOperatorList") {
              const { fnArray, argsArray } = message.data;
              const buffers = new Set();
              const paths = [];
              for (let i = 0; i < fnArray.length; i++) {
                if (fnArray[i] !== 91) continue; // OPS.constructPath
                const [op, [coords], bounds] = argsArray[i];
                buffers.add(coords.buffer);
                buffers.add(bounds.buffer);
                paths.push([op, ...coords, ...bounds]);
              }
              const bytes = Array.from(buffers).reduce((n, buffer) => n + buffer.byteLength, 0);
              if (paths.length) window.chunks.push({ buffers: buffers.size, bytes, paths });
            }
            super.postMessage(message, ...rest);
          }
        };
      });
      await page.goto("http://127.0.0.1:" + server.httpServer.address().port);
      const chooser = page.waitForEvent("filechooser");
      await page.getByRole("button", { name: "Read PDF…", exact: true }).click();
      await (await chooser).setFiles({ name: "atlas.pdf", mimeType: "application/pdf",
        buffer: report({ ...fixtures.atlas, pages: 1, points }) });
      await page.locator(".pdf-page canvas").waitFor();
      return await page.evaluate(() => window.chunks);
    } finally { await browser.close(); }
  } finally { await server.close(); }
}

const stock = await read(process.argv[2] ?? "dist");
const batch = await read("test-results/pdf/path-worker");
assert.deepEqual(batch.map(c => c.paths), stock.map(c => c.paths));
const count = stock.reduce((n, c) => n + c.paths.length, 0);
assert.equal(count, fixtures.atlas.points + 1);
for (const chunk of stock) assert.equal(chunk.buffers, chunk.paths.length * 2);
for (const chunk of batch) assert.equal(chunk.buffers, 1);
console.log(count, "identical paths.", count * 2, "buffers reduced to", batch.length);
if (process.argv.includes("--direct")) {
  const direct = await read("test-results/pdf/path-direct");
  assert.deepEqual(direct.map(c => c.paths), stock.map(c => c.paths));
  for (const [i, chunk] of direct.entries()) {
    assert(chunk.buffers < stock[i].buffers);
    assert(chunk.bytes >= stock[i].bytes && chunk.bytes < stock[i].bytes + 18 * 1024);
  }
  for (const chunks of [stock, batch, direct]) {
    console.log(chunks.map(({ buffers, bytes }) => ({ buffers, bytes })));
  }
  const [single] = await read(process.argv[2] ?? "dist", 0);
  const [sparse] = await read("test-results/pdf/path-direct", 0);
  assert.equal(single.paths.length, 1);
  assert.deepEqual(sparse.paths, single.paths);
  assert.equal(sparse.buffers, 1);
  assert.equal(sparse.bytes, 512);
  console.log("Single rectangle, stock and direct bytes", single.bytes, sparse.bytes);
}
