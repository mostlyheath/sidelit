import { execFileSync } from "node:child_process";
import { copyFile, readFile, readdir, writeFile } from "node:fs/promises";
import ts from "typescript";
import { build } from "vite";

// Resolve micromark's DOM-free character decoder here. Consumers don't need a
// custom worker resolution condition or a second copy of the parser on the page.
await build({
  configFile: false,
  publicDir: false,
  resolve: { conditions: ["worker", "module", "production"] },
  build: {
    target: "safari16",
    license: { fileName: "worker-licenses.md" },
    modulePreload: false,
    rolldownOptions: { input: "src/worker.ts", output: { entryFileNames: "worker.js" } },
  },
});

execFileSync("pnpm", ["exec", "tsc", "-p", "tsconfig.build.json"], { stdio: "inherit" });
for (const name of await readdir("src")) {
  if (name.endsWith(".css")) await copyFile("src/" + name, "dist/" + name);
}
await writeFile("dist/page.css.d.ts", "export {};\n");

// The workspace resolves extensionless imports. The archived ESM and its
// declarations use explicit .js specifiers for NodeNext and browser bundlers.
for (const name of await readdir("dist")) {
  if (name === "worker.js" || !/\.(?:d\.ts|js)$/.test(name)) continue;
  const path = "dist/" + name;
  let output = await readFile(path, "utf8");
  const imports = ts.preProcessFile(output).importedFiles;
  for (const { fileName, end } of imports.reverse()) {
    if (/^\.\.?\/[\w/-]+$/.test(fileName)) {
      output = output.slice(0, end + 1) + ".js" + output.slice(end + 1);
    }
  }
  if (name === "loader.js") {
    output = output.replace('new URL("./worker.ts",', 'new URL("./worker.js",');
    if (!output.includes('new URL("./worker.js",')) throw Error("Missing Scorro worker URL");
  }
  // Preserve mdast's math node augmentation when the parse implementation is elided.
  if (name === "document.d.ts") output = 'import "remark-math";\n' + output;
  await writeFile(path, output);
}
