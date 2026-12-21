// Package both libraries independently. Keep the example archive free of local files.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFile, copyFile, mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";

const dir = resolve("test-results/scorro-site/downloads");
await mkdir(dir, { recursive: true });
const version = "0.1.0";
for (const name of ["engine", "pdf"]) {
  const cwd = "packages/" + name;
  execFileSync("pnpm", ["pack", "--pack-destination", dir], { cwd, stdio: "inherit" });
  const archive = dir + "/sidelit-scorro" + (name === "pdf" ? "-pdf" : "") + "-" + version + ".tgz";
  const manifest = JSON.parse(execFileSync("tar", ["-xOzf", archive, "package/package.json"]));
  assert.equal(manifest.version, version);
  assert.equal(manifest.private, undefined);
  assert.equal(manifest.publishConfig?.access, "public");
  assert.equal(manifest.exports["."].default, manifest.main);
  assert(manifest.main.startsWith("./dist/"));
}
for (const file of ["packages/engine/LICENSE", "packages/engine/dist/worker-licenses.md"]) {
  await appendFile(resolve(dir, "../third-party.md"), "\n" + await readFile(file, "utf8"));
}
const files = ["README.md", "node/main.mjs", "node/package.json"];
for (const name of ["vanilla", "pdf", "react"]) {
  files.push(name + "/package.json", name + "/index.html", name + "/main." + (name === "react" ? "jsx" : "js"));
}
execFileSync("zip", ["-X", "-q", dir + "/scorro-examples-" + version + ".zip", ...files], { cwd: "examples/scorro" });
await copyFile("bench/competitive/results/scorro-" + version + ".json", dir + "/scorro-" + version + ".json");
const sums = [];
for (const file of (await readdir(dir)).sort()) {
  if (file !== "SHA256SUMS.txt") sums.push(createHash("sha256").update(await readFile(dir + "/" + file)).digest("hex") + "  " + file);
}
await writeFile(dir + "/SHA256SUMS.txt", sums.join("\n") + "\n");
