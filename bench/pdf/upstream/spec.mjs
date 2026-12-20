// Load the upstream Jasmine runner and limit its imports to the image suites.
import { chromium, webkit } from "@playwright/test";
import assert from "node:assert/strict";
import { readFileSync, realpathSync } from "node:fs";
import { resolve, sep } from "node:path";

const root = realpathSync(process.argv[2]);
const suites = ["image", "image_resizer", "image_utils", "colorspace"];
for (const engine of [chromium, webkit]) {
  const browser = await engine.launch({
    executablePath: engine === webkit ? process.env.WEBKIT_EXECUTABLE : undefined,
  });
  try {
    const page = await browser.newPage();
    page.on("pageerror", e => console.error(e.message));
    await page.route("**/*", route => {
      const url = new URL(route.request().url());
      if (url.origin !== "http://localhost") return route.abort();
      let path;
      try {
        path = realpathSync(resolve(root, "." + url.pathname));
      } catch {
        return route.fulfill({ status: 404 });
      }
      if (!path.startsWith(root + sep)) return route.abort();
      if (url.pathname !== "/test/unit/jasmine-boot.js") return route.fulfill({ path });
      const body = readFileSync(path, "utf8")
        .replace(/"pdfjs-test\/unit\/(\w+)_spec.js",/g,
          (line, suite) => suites.includes(suite) ? line : "")
        .replace("env.addReporter(htmlReporter);", `
          const specs = [];
          env.addReporter({
            specDone({ fullName, status, failedExpectations }) {
              specs.push({ fullName, status, errors: failedExpectations.map(e => e.message) });
            },
            jasmineDone({ overallStatus }) { window.report = { specs, overallStatus }; }
          });`);
      return route.fulfill({ contentType: "text/javascript", body });
    });
    await page.goto("http://localhost/test/unit/unit_test.html");
    await page.waitForFunction(() => window.report);
    const { specs, overallStatus } = await page.evaluate(() => window.report);
    const passed = specs.filter(s => s.status === "passed");
    console.log(engine.name(), browser.version(), passed.length, "passed of", specs.length);
    for (const spec of specs.filter(s => s.status !== "passed")) console.log(spec.status, spec.fullName);
    assert.deepEqual(specs.filter(s => s.status === "failed"), []);
    assert.equal(overallStatus, "passed");
    assert.equal(passed.filter(s => s.fullName.includes("PDFImage createImageData")).length, 4);
  } finally {
    await browser.close();
  }
}
