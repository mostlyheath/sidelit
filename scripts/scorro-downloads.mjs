// Package both libraries independently. Keep the example archive free of local files.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFile, copyFile, mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";

const dir = resolve("test-results/scorro-site/downloads");
await mkdir(dir, { recursive: true });
const version = "0.1.0";
// The workspace may already contain unreleased API changes under the same version.
// Restore the exact public tarballs from the archived release commit before deploying.
const release = process.argv.includes("--release");
const published = "85b83e5dae57d9504691cc78312b117c1d21d540";
if (release) {
  const blob = file => execFileSync("git", ["show", published + ":scorro/downloads/" + file]);
  for (const line of blob("SHA256SUMS.txt").toString().trim().split("\n")) {
    const [hash, file] = line.split("  ");
    if (!file.endsWith(".tgz")) continue;
    const bytes = blob(file);
    assert.equal(createHash("sha256").update(bytes).digest("hex"), hash);
    await writeFile(resolve(dir, file), bytes);
  }
} else {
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
  for (const file of ["scorro-" + version + ".json", "scorro-7c40476.json"]) {
    await copyFile("bench/competitive/results/" + file, resolve(dir, file));
  }
}
const sums = [];
for (const file of (await readdir(dir)).sort()) {
  if (file !== "SHA256SUMS.txt" && file !== "index.html") sums.push(createHash("sha256").update(await readFile(dir + "/" + file)).digest("hex") + "  " + file);
}
await writeFile(dir + "/SHA256SUMS.txt", sums.join("\n") + "\n");
