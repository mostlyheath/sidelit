import { chromium, expect, webkit } from "@playwright/test";
import { build } from "vite";
import { readFile, mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { paper } from "../../browser/pdf-fixture.ts";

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
    let permit;
    await page.route(/^https?:/, route => {
      if (route.request().url() === permit) {
        permit = undefined;
        return route.continue();
      }
      requests.push(route.request().resourceType());
      return route.abort();
    });
    await page.setContent("<style>body,body>div {height:100vh;margin:0}</style>");
    await page.addScriptTag({ content: output[0].code });
    const code = await readFile("extensions/bb-plugin-scorro/dist/app.js", "utf8");
    await page.evaluate(async ({ code, title, text }) => {
      const plugin = await import(URL.createObjectURL(new Blob([code], { type: "text/javascript" })));
      plugin.default({ slots: { fileOpener: opener => {
        if (!opener.extensions.includes("pdf")) throw Error("Missing PDF registration");
        window.openerComponent = opener.component;
      } } });
      window.sdk = {
        environments: { get: async () => ({ path: "/workspace", hostId: "host" }) },
        files: { read: async ({ rootPath, path, hostId }) => {
          if (rootPath !== "/workspace" || path !== rootPath + "/" + title || hostId !== "host") throw Error();
          return { contentEncoding: "utf8", sizeBytes: new TextEncoder().encode(text).length, content: text };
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
    await page.evaluate(() => {
      window.sdk.projects = { get: async () => ({ sources: [
        { hostId: "arthur", path: "/home/arthur", isDefault: true },
        { hostId: "marvin", path: "/home/marvin", isDefault: false },
      ] }) };
      window.sdk.files.read = async ({ hostId, path }) => {
        if (hostId !== "marvin" || path !== "/home/marvin/same.md") throw Error();
        return { content: "# From Marvin", contentEncoding: "utf8", sizeBytes: 13 };
      };
      window.mount(window.openerComponent, { ...window.props, path: "same.md",
        source: { kind: "workspace", projectId: "shared", experimental_hostId: "marvin" } });
    });
    await expect(frame.locator(".scorro-page")).toContainText("From Marvin");
    for (const [path, content, contentEncoding, sizeBytes] of [
      ["short.md", "# incomplete", "utf8", 16],
      ["wrong.md", "🙂", "utf8", 2],
      ["short.pdf", "%PDF-1", "utf8", 5],
      ["padding.pdf", "JVBERi0=", "base64", 6],
      ["encoding.pdf", "%PDF-1", "unknown", 6],
    ]) {
      await page.evaluate(({ path, content, contentEncoding, sizeBytes }) => {
        window.sdk.files.read = async () => ({ content, contentEncoding, sizeBytes });
        window.mount(window.openerComponent, { ...window.props, path, Original: () => "Fallback " + path });
      }, { path, content, contentEncoding, sizeBytes });
      await expect(page.getByText("Fallback " + path)).toBeVisible();
      await expect(page.locator("iframe")).toHaveCount(0);
    }
    await page.evaluate(() => window.mount(window.openerComponent, { ...window.props,
      source: { kind: "workspace", environmentId: "test", experimental_hostId: "wrong" } }));
    await expect(page.getByText("Original preview")).toBeVisible();
    // Exercise both SDK encodings, including an exact host target and a multi-chunk PDF.
    const pdf = paper(12).buffer;
    const binary = Buffer.concat([paper(550).buffer, Buffer.from([37, 255, 128, 10])]);
    for (const encoding of ["utf8", "base64"]) {
      const bytes = encoding === "utf8" ? pdf : binary;
      await page.evaluate(({ content, contentEncoding, sizeBytes }) => {
        const path = "/reports/" + contentEncoding + ".pdf";
        window.sdk.files.read = async args => {
          if (args.path !== path || args.hostId !== "marvin") throw Error();
          return { content, contentEncoding, sizeBytes };
        };
        window.mount(window.openerComponent, { ...window.props, path,
          source: { kind: "host", experimental_hostId: "marvin" } });
      }, { content: bytes.toString(encoding), contentEncoding: encoding, sizeBytes: bytes.length });
      console.log(engine.name(), "bb PDF", encoding);
      await exercisePdf(frame);
    }
    for (const [name, content, test] of [[title, text, exercise], ["Remote test.pdf", binary, exercisePdf]]) {
      const path = join(folder, name);
      await writeFile(path, content);
      const host = spawn("python3", ["-I", "-c", `import runpy,sys
from pathlib import Path
api = runpy.run_path("extensions/tern-scorro/scorro.py")
with api["handoff"](Path(sys.argv[1])) as url:
    print(url, flush=True)
    input()`, path], { stdio: ["pipe", "pipe", "inherit"] });
      const exit = once(host, "exit");
      try {
        permit = await Promise.race([once(host.stdout, "data").then(([s]) => s.toString().trim()),
          exit.then(() => { throw Error("Tern handoff failed"); })]);
        await page.goto(permit);
        await test(page);
        await expect(page).toHaveTitle("Scorro · Ready");
      } finally {
        host.stdin.end("\n");
        await exit;
      }
    }
    expect(requests).toEqual([]);
    console.log(engine.name(), "embedded reader passed");
  } finally { await browser.close(); }
}
async function exercisePdf(frame) {
  const input = frame.getByRole("textbox", { name: "Page number" });
  await expect(input).toHaveValue("1");
  await expect(frame.locator(".pdf-page canvas")).toBeVisible();
  await frame.getByRole("button", { name: "Next page" }).click();
  await expect(frame.locator(".pdf-text")).toContainText("Observation 2");
  await frame.getByRole("button", { name: "Find in PDF" }).click();
  await frame.getByRole("textbox", { name: "Find in PDF" }).fill("Observation 7");
  await expect(frame.locator(".pdf-find [role=status]")).toHaveText(/^1 of (1|11)$/);
  await expect(input).toHaveValue("7");
  await expect(frame.locator(".pdf-text")).toContainText("Observation 7");
  await frame.getByRole("button", { name: "Close Find" }).click();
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
