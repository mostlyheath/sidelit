import { chromium, expect, webkit } from "@playwright/test";
import { build } from "vite";
import { readFile, mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { execFileSync } from "node:child_process";

const folder = await mkdtemp(join(tmpdir(), "scorro test "));
const title = "Reader $& <test>.md";
const text = "# Inside Scorro\n\nA **needle** for Find. $& 🙂\n\n" +
  "</script><script>document.body.textContent='escaped'</script>\n\n" +
  "![untrusted](https://example.invalid/leak)\n\n" + "Some more prose.\n\n".repeat(3200) + "## Second needle\n";
const [{ output }] = await build({
  configFile: false, logLevel: "silent",
  define: { "process.env.NODE_ENV": '"production"' },
  plugins: [{ name: "host-test",
    resolveId: id => id.endsWith("/host-test") ? id : null,
    load: id => id.endsWith("/host-test") ? `
      import * as react from "react";
      import * as jsxRuntime from "react/jsx-runtime";
      import { createRoot } from "react-dom/client";
      const root = createRoot(document.body.appendChild(document.createElement("div")));
      window.__bbPluginRuntime = { react, jsxRuntime, pluginSdkApp: {
        definePluginApp: setup => setup, useSdk: () => window.sdk,
      }};
      window.mount = (component, props) => root.render(react.createElement(component, props));
    ` : null }],
  build: { lib: { entry: "host-test", name: "host", formats: ["iife"] }, write: false },
});
async function check(engine) {
  const browser = await engine.launch(engine === webkit ? { executablePath: process.env.WEBKIT_BINARY } : {});
  try {
    const page = await browser.newPage();
    const requests = [];
    page.on("pageerror", error => console.error(error.message.slice(0, 130)));
    page.on("console", msg => { if (msg.type() === "error") console.error(msg.text().slice(0, 170)); });
    await page.route(/^https?:/, route => { requests.push(route.request().url()); return route.abort(); });
    await page.setContent("<style>body,body>div {height:100vh;margin:0}</style>");
    await page.addScriptTag({ content: output[0].code });
    const code = await readFile("extensions/bb-plugin-scorro/dist/app.js", "utf8");
    await page.evaluate(async ({ code, title, text }) => {
      const plugin = await import(URL.createObjectURL(new Blob([code], { type: "text/javascript" })));
      plugin.default({ slots: { fileOpener: opener => window.openerComponent = opener.component } });
      window.sdk = {
        environments: { get: async () => ({ path: "/workspace", hostId: "host" }) },
        files: { read: async ({ rootPath, path, hostId }) => {
          if (rootPath !== "/workspace" || path !== rootPath + "/" + title || hostId !== "host") throw Error();
          return { contentEncoding: "utf8", sizeBytes: text.length, content: text };
        } },
      };
      window.props = { source: { kind: "workspace", environmentId: "test" }, path: title, Original: () => "Original preview" };
      window.mount(window.openerComponent, window.props);
    }, { code, title, text });
    const frame = page.frameLocator("iframe");
    await expect(page.locator("iframe")).toHaveAttribute("sandbox", "allow-scripts");
    await exercise(frame);
    await page.evaluate(() => window.mount(window.openerComponent, { ...window.props, path: "../escape.md" }));
    await expect(page.getByText("Original preview")).toBeVisible();
    await expect(page.locator("iframe")).toHaveCount(0);
    {
      await writeFile(join(folder, title), text);
      execFileSync("python3", ["-c", `import runpy,sys
from pathlib import Path
api = runpy.run_path("extensions/tern-scorro/scorro.py")
Path(sys.argv[2]).write_text(api["render"](Path(sys.argv[1])))`, join(folder, title), join(folder, "reader.html")]);
      await page.goto(pathToFileURL(join(folder, "reader.html")).href);
      await exercise(page);
      expect(await page.title()).toBe("Scorro · Ready");
    }
    expect(requests).toEqual([]);
    console.log(engine.name(), "embedded reader passed");
  } finally { await browser.close(); }
}
async function exercise(frame) {
  await expect(frame.locator(".scorro-page")).toContainText("Inside Scorro");
  await expect(frame.locator(".scorro-page")).toContainText("$& 🙂");
  await frame.getByRole("button", { name: "Find in document" }).click();
  await frame.getByRole("textbox").fill("needle");
  await expect(frame.locator(".sc-find [role=status]")).toHaveText("1 / 2");
  await frame.getByRole("button", { name: "Next match" }).click();
  await expect(frame.locator(".sc-find [role=status]")).toHaveText("2 / 2");
  await frame.getByRole("button", { name: "Close search" }).click();
  await frame.getByRole("button", { name: "Reading settings" }).click();
  await expect(frame.locator(".sc-settings")).toBeVisible();
}
try { await check(chromium); await check(webkit); }
finally { await rm(folder, { recursive: true, force: true }); }
