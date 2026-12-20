// pnpm exec node bench/competitive/fixtures.mjs NEW_DIRECTORY
import { mkdirSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { scorroReport } from "../scorro-report.ts";

const directory = process.argv[2];
if (!directory) throw Error("Please supply a new output directory");
mkdirSync(directory);
for (const [size, chapters] of Object.entries({small: 80, medium: 420, large: 1280})) {
  const text = scorroReport(chapters);
  writeFileSync(join(directory, size + ".md"), text, {flag: "wx"});
  console.log(size, Buffer.byteLength(text), createHash("sha256").update(text).digest("hex"));
}
