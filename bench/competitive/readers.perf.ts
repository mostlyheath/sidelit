import { chromium, test } from "@playwright/test";
import { readFile, writeFile } from "node:fs/promises";
import { cpus, loadavg, platform, release } from "node:os";
import { scorroReport } from "../scorro-report";
import { createHash } from "node:crypto";
import { READ_LIMIT } from "../../src/fidelity";

const cases = [80, 420, 1280];
const names = ["scorro", "remark", "markdown-it", "crepe"];
const startup = process.env.READER_STARTUP === "1";
const preload = process.env.READER_FONTS === "1";
const smallPair = startup || process.env.READER_SMALL_PAIR === "1";
const pair = preload || smallPair || process.env.READER_PAIR === "1";
const output = "test-results/reader-comparison/" + (startup ? "startup.json" :
  smallPair ? "small-pair.json" : preload ? "fonts.json" : pair ? "pair.json" : "results.json");

test("same Markdown through independent production renderers", async ({baseURL}) => {
  const smoke = !smallPair && process.env.READER_SMOKE === "1";
  if (preload && (smallPair || smoke)) throw Error("Run the font comparison separately");
  const data = {
    preload,
    started: new Date(), platform: platform(), kernel: release(), cpu: cpus()[0].model, cores: cpus().length,
    chromium: "", samples: [] as Record<string, unknown>[],
    fixtures: cases.map(n => {
      const text = scorroReport(n);
      return {chapters: n, bytes: Buffer.byteLength(text), sha256: createHash("sha256").update(text).digest("hex"),
        crepeEligible: text.length <= READ_LIMIT};
    }),
  };
  // Repeat the closest comparison with fresh processes only. Keep these
  // observations separate from the regular three-size run and its reopens.
  const rounds = smallPair ? 12 : pair ? 4 : names.length;
  for (let round = 0; round < (smoke ? 1 : rounds); round++) {
    for (const chapters of smoke || smallPair ? [80] : cases) {
      const eligible = data.fixtures.find(f => f.chapters === chapters)!.crepeEligible;
      const order = pair ? ["scorro", "markdown-it"] : names.filter(n => n !== "crepe" || eligible);
      if (!pair && round >= order.length) continue;
      const rotation = round % order.length;
      for (const name of order.slice(rotation).concat(order.slice(0, rotation))) {
        const browser = await chromium.launch();
        try {
          data.chromium = browser.version();
          const page = await browser.newPage({viewport: {width: 1280, height: 860}});
          const errors: Error[] = [];
          page.on("pageerror", error => errors.push(error));
          await page.goto(baseURL + "/?name=" + name + "&chapters=" + chapters + (startup ? "&startup" : ""));
          await page.waitForFunction(() => !!window.measure, null, { timeout: 10000 });
          if (preload) await page.evaluate(async () => {
            // Match the prose weights requested by prepareReader on both pages.
            for (const weight of [400, 500, 600]) {
              const faces = await document.fonts.load(weight + ' 20px "IBM Plex Serif"');
              if (!faces.length || faces.some(face => face.status !== "loaded")) throw Error("Missing prose font");
            }
          });
          const cdp = await browser.newBrowserCDPSession();
          async function memory() {
            if (platform() !== "linux") return null;
            const { processInfo } = await cdp.send("SystemInfo.getProcessInfo");
            const stats = await Promise.all(processInfo.filter(p => p.type === "renderer").map(async p => {
              const status = await readFile("/proc/" + p.id + "/status", "utf8");
              return Number(status.match(/^VmHWM:\s+(\d+) kB/m)![1]) / 1024;
            }));
            return Math.max(...stats);
          }
          const priorPeak = await memory();
          for (let i = 0; i < (smallPair ? 1 : smoke ? 2 : 3); i++) {
            const load = loadavg()[0];
            const result = await page.evaluate(() => window.measure!());
            if (errors.length) throw errors[0];
            const sample = {round, chapters, name, open: i + 1, load, priorPeak, peak: await memory(), ...result};
            data.samples.push(sample);
            console.log(JSON.stringify(sample));
            await writeFile(output, JSON.stringify(data, null, 2) + "\n");
          }
        } finally { await browser.close(); }
      }
    }
  }
});
