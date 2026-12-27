import { randomBytes } from "node:crypto";
import { chromium, expect, webkit } from "@playwright/test";
import { openPlugin } from "./bb-test.mjs";
import { readFile, mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { fixtures, report } from "../../bench/pdf/fixtures.mjs";
import { paper } from "../../browser/pdf-fixture.ts";

const folder = await mkdtemp(join(tmpdir(), "scorro test "));
const title = "Reader $& <test>.md";
const text = "# Inside Scorro\n\nA **needle** for Find. $& 🙂\n\n" +
  "</script><script>document.body.textContent='escaped'</script>\n\n" +
  "![untrusted](https://example.invalid/leak)\n\n" + "Some more prose.\n\n".repeat(3200) + "## Second needle\n";
function observeComponents() {
  window.received = [];
  window.addEventListener("message", ({ data }) => {
    if (data?.type !== "scorro.reader.v2") return;
    data.components.addEventListener("message", event => window.received.push(event.data.name));
  });
}

async function check(engine) {
  const browser = await engine.launch(engine === webkit ? { executablePath: process.env.WEBKIT_BINARY } : {});
  try {
    const page = await browser.newPage();
    const requests = [];
    page.on("pageerror", error => console.error(error.message.slice(0, 130)));
    page.on("console", msg => { if (msg.type() === "error") console.error(msg.text().slice(0, 170)); });
    let permit, ranges, sessionOrigin;
    await page.route(/^https?:/, async route => {
      if (route.request().url() === permit) {
        permit = undefined;
        return route.continue();
      }
      const req = route.request();
      if (sessionOrigin && new URL(req.url()).origin === sessionOrigin && req.method() === "POST" &&
          /^\/[0-9a-f]{48}$/.test(new URL(req.url()).pathname) &&
          /^(check|refresh|select-[01]|close)$/.test(req.headers()["x-scorro"])) return route.continue();
      if (ranges && new URL(req.url()).origin === ranges.origin && req.resourceType() === "fetch" &&
          /^\/[0-9a-f]{48}$/.test(new URL(req.url()).pathname)) {
        const match = /^bytes=(\d+)-(\d+)$/.exec(req.headers().range);
        if (match && req.headers()["if-match"]) {
          const length = Number(match[2]) - Number(match[1]) + 1;
          ranges.bytes += length;
          if (ranges.fault && length > 65536) return route.fulfill({ status: 206, body: "short" });
          ranges.reads++;
          if (ranges.hold.some(offset => Number(match[1]) <= offset && Number(match[2]) >= offset)) {
            ranges.blocked = true;
            await ranges.gate;
          }
          return route.continue();
        }
      }
      requests.push(route.request().resourceType());
      return route.abort();
    });
    const code = await readFile("extensions/bb-plugin-scorro/dist/app.js", "utf8");
    await checkRefresh(browser, code);
    await page.addInitScript(observeComponents);
    await openPlugin(page, code, title, text);
    const frame = page.frameLocator("iframe");
    await expect(page.locator("iframe")).toHaveAttribute("sandbox", "allow-scripts");
    await exercise(frame);
    const refresh = frame.getByRole("button", { name: "Refresh document" });
    await frame.locator(".scorro-page").evaluate(el => { window.firstPage = el; });
    await refresh.click();
    await expect(frame.getByText("Up to date", { exact: true })).toHaveCount(1);
    expect(await frame.locator(".scorro-page").evaluate(el => window.firstPage === el)).toBe(true);
    await page.evaluate(() => {
      window.sdk.files.read = async () => ({ content: "# New version", contentEncoding: "utf8", sizeBytes: 13 });
    });
    await refresh.click();
    await expect(frame.locator(".scorro-page")).toContainText("New version");
    expect(await frame.locator(".scorro-page").evaluate(() => !!window.firstPage)).toBe(true);
    await page.evaluate(() => {
      window.sdk.files.read = async () => {
        window.sdk.environments.get = async () => ({ path: "/workspace", hostId: "other" });
        return { content: "# Wrong host", contentEncoding: "utf8", sizeBytes: 12 };
      };
    });
    await refresh.click();
    await expect(frame.getByRole("button", { name: /Refresh unavailable/ })).toBeDisabled();
    await expect(frame.locator(".scorro-page")).toContainText("New version");
    await page.evaluate(() => {
      window.sdk.environments.get = async () => ({ path: "/workspace", hostId: "host" });
    });
    await page.evaluate(() => window.mount(window.openerComponent, { ...window.props, path: "../escape.md" }));
    await expect(page.getByText("Original preview")).toBeVisible();
    await expect(page.locator("iframe")).toHaveCount(0);
    // A one-shot file has no refresh port. Plain prose needs neither a
    // worker nor a multi-megabyte reader bundle in the srcdoc attribute.
    await page.addInitScript(() => {
      window.workerStarts = 0;
      window.Worker = class extends Worker {
        constructor(...args) { window.workerStarts++; super(...args); }
      };
    });
    await page.evaluate(() => {
      const content = "# Report\n\n" + "This paragraph contains some ordinary words.\n\n".repeat(2000) + "## Last needle";
      window.sdk.files.read = async () => ({ content, contentEncoding: "utf8", sizeBytes: content.length });
      window.mount(window.openerComponent, { ...window.props, path: "/dev/shm/one-shot.md",
        source: { kind: "host", experimental_hostId: "arthur" } });
    });
    await expect(frame.locator(".scorro-page h2")).toHaveText("Last needle");
    await expect(frame.locator(".scorro-page p")).toHaveCount(2000);
    expect(await frame.locator(".scorro-page").evaluate(() => window.workerStarts)).toBe(0);
    expect(await frame.locator("#reader").evaluate(() => window.received)).toEqual([]);
    expect(await page.locator("iframe").evaluate(el => el.srcdoc.length)).toBeLessThan(110000);
    await expect(refresh).toHaveCount(0);
    await frame.getByRole("button", { name: "Find in document" }).click();
    await frame.getByRole("textbox").fill("needle");
    await expect(frame.locator(".sc-find [role=status]")).toHaveText("1 / 1");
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
    // A prose-only open must still support all four components on a later edit.
    const reader = frame.locator("#reader");
    expect(await reader.evaluate(() => window.received)).toEqual([]);
    await page.evaluate(() => {
      const content = "# From Marvin\n\nArea $x^2$.\n\n~~~mermaid\nflowchart LR\nA --> B\n~~~\n\n~~~ts\nconst x: number = 4;\n~~~";
      window.sdk.files.read = async () => ({ content, contentEncoding: "utf8", sizeBytes: content.length });
    });
    await refresh.click();
    await expect(frame.locator(".katex")).toBeVisible();
    await expect(frame.locator(".scorro-diagram > svg")).toBeVisible();
    await expect.poll(() => reader.evaluate(() => CSS.highlights.get("scorro-code-keyword")?.size)).toBeGreaterThan(0);
    expect(await reader.evaluate(() => window.received.sort())).toEqual([
      "ScorroDiagrams", "ScorroMath", "ScorroParser", "ScorroSyntax",
    ]);
    await page.evaluate(() => {
      const content = JSON.stringify({ v: 1, ticket: "a".repeat(48) });
      window.sdk.files.read = async () => ({ content, contentEncoding: "utf8", sizeBytes: content.length });
      let count = 0;
      window.sdk.plugins = { callRpc: async ({ method, pluginId, input }) => {
        if (pluginId !== "scorro" || method !== "redeem" || input.hostId !== "arthur" ||
            input.ticket !== "abc"[count].repeat(48) || Object.keys(input).length !== 2 || count >= 2) throw Error();
        count++;
        return { v: 1, ticket: "abc"[count].repeat(48), text: "# Host revision " + count };
      } };
      window.mount(window.openerComponent, { ...window.props, path: "/dev/shm/scorro-session-1234_abd/test.md",
        source: { kind: "host", experimental_hostId: "arthur" } });
    });
    await expect(frame.locator(".scorro-page")).toContainText("Host revision 1");
    const src = await page.locator("iframe").getAttribute("srcdoc");
    expect(src).not.toContain("a".repeat(48));
    expect(src).not.toContain("b".repeat(48));
    await refresh.click();
    await expect(frame.locator(".scorro-page")).toContainText("Host revision 2");
    await refresh.click();
    await expect(frame.getByRole("button", { name: /Refresh unavailable/ })).toBeDisabled();
    await expect(frame.locator(".scorro-page")).toContainText("Host revision 2");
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
    const plates = report(fixtures.plates);
    let reference;
    async function checkPlates(frame) {
      const digest = () => frame.locator(".pdf-page canvas").first().evaluate(async canvas => {
        const pixels = canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height);
        return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", pixels.data)));
      });
      const first = await digest();
      await exercisePdf(frame, "Station log");
      const seventh = await digest();
      expect(first).not.toEqual(seventh);
      if (reference) expect([first, seventh]).toEqual(reference);
      else reference = [first, seventh];
    }
    const large = paper(12, randomBytes(9 * 1048576)).buffer;
    for (const [name, content, test, mode] of [[title, text, exercise], ["Remote test.pdf", binary, exercisePdf],
      ["Large.pdf", large, exercisePdf, "ranges"], ["Broken.pdf", large, null, "fault"],
      ["Whole.pdf", plates, checkPlates], ["Plates.pdf", plates, checkPlates, "plates"]]) {
      const path = join(folder, name);
      await writeFile(path, content);
      const host = spawn("python3", ["-I", "-c", `import runpy,sys
from pathlib import Path
api = runpy.run_path("extensions/tern-scorro/scorro.py")
# Simulate Tern's forwarding check at the receiver. WebKit can omit
# cookies from Playwright's intercepted headers even when sent on the wire.
base = api["BaseHTTPRequestHandler"]
class Forwarded(base):
    def parse_request(self):
        if not super().parse_request():
            return False
        if "Range" in self.headers and "forwarded=test" not in self.headers.get("Cookie", ""):
            self.send_error(403)
            return False
        return True
api["handoff"].__wrapped__.__globals__["BaseHTTPRequestHandler"] = Forwarded
with api["handoff"](Path(sys.argv[1]), delivery=sys.argv[2]) as url:
    print(url, flush=True)
    input()`, path, mode ? "auto" : "snapshot"], { stdio: ["pipe", "pipe", "inherit"] });
      const exit = once(host, "exit");
      try {
        permit = await Promise.race([once(host.stdout, "data").then(([s]) => s.toString().trim()),
          exit.then(() => { throw Error("Tern handoff failed"); })]);
        const gate = Promise.withResolvers();
        if (mode) await page.context().addCookies([{ name: "forwarded", value: "test", url: new URL(permit).origin + "/" }]);
        if (mode) {
          // Each plate ends with its own page dictionary. The final block is short.
          const seeded = mode === "plates" ? 11 * 65536 + content.length % 65536 : 0;
          ranges = { origin: new URL(permit).origin, bytes: 65536 + seeded, reads: 0,
            hold: mode === "plates" ? [3500000, 4500000] : [2500000], blocked: false, gate: gate.promise, fault: mode === "fault" };
        }
        await page.goto(permit);
        if (mode === "fault") {
          await expect(page).toHaveTitle("Scorro · Failed", { timeout: 15000 });
          await expect(page.locator(".pdf-page canvas")).toHaveCount(0);
        } else {
          if (mode) {
            try {
              await expect(page).toHaveTitle("Scorro · Reading");
              await expect(page.locator(".pdf-page canvas")).toBeVisible();
              expect(ranges.bytes).toBeLessThan(content.length);
              if (mode === "plates") {
                // Pages four and five are still in flight. A jump must bypass that unrelated read.
                await expect.poll(() => ranges.blocked).toBe(true);
                const pageNumber = page.getByRole("textbox", { name: "Page number" });
                for (const number of ["7", "1"]) {
                  await pageNumber.fill(number);
                  await pageNumber.press("Enter");
                  await expect(page.locator(".pdf-text")).toContainText("Station log " + number);
                }
                await expect(page).toHaveTitle("Scorro · Reading");
              }
            } finally { gate.resolve(); }
          }
          await expect(page).toHaveTitle("Scorro · Ready", { timeout: 15000 });
          if (mode === "plates") expect(ranges.reads).toBe(12);
          if (mode) expect(ranges.bytes).toBe(content.length);
        }
      } finally {
        host.stdin.end("\n");
        await exit;
        ranges = undefined;
      }
      if (test) await test(page);
    }
    const session = spawn("python3", ["-I", "-c", `import runpy,sys
helper = runpy.run_path("extensions/scorro/test_bridge.py")
api = runpy.run_path("extensions/tern-scorro/scorro.py")
if not helper["BINARY"].exists():
    print("skip", flush=True)
    sys.exit()
with helper["isolated"]() as root:
    a, b = root / "one.md", root / "two.md"
    a.write_text("# First")
    b.write_text("# Second")
    with api["handoff"](a, True, session=api["Refresh"](a, [b])) as url:
        print(url, flush=True)
        for line in sys.stdin:
            a.write_text("# Revised first")
            b.write_text("# Revised second")`], { stdio: ["pipe", "pipe", "inherit"] });
    const finished = once(session, "exit");
    try {
      const url = await Promise.race([once(session.stdout, "data").then(([data]) => data.toString().trim()),
        finished.then(() => { throw Error("Session setup failed"); })]);
      if (url === "skip") console.warn("Build sidelit-host to test Markdown sessions");
      else {
        sessionOrigin = new URL(url).origin;
        permit = url;
        await page.goto(url);
        const choose = page.getByRole("combobox", { name: "Session document" });
        const heading = name => page.getByRole("heading", { name, exact: true }).first();
        await expect(heading("First")).toBeVisible();
        await choose.selectOption("1");
        await expect(heading("Second")).toBeVisible();
        session.stdin.write("edit\n");
        await expect(page.getByText("Update available", { exact: true }).first()).toBeAttached({ timeout: 14000 });
        await expect(heading("Second")).toBeVisible();
        await page.getByRole("button", { name: "Refresh document" }).click();
        await expect(heading("Revised second")).toBeVisible();
        await choose.selectOption("0");
        await expect(heading("Revised first")).toBeVisible();
      }
    } finally {
      session.stdin.end();
      expect((await finished)[0]).toBe(0);
    }
    expect(requests).toEqual([]);
    console.log(engine.name(), "embedded reader passed");
  } finally { await browser.close(); }
}
async function exercisePdf(frame, label = "Observation") {
  const input = frame.getByRole("textbox", { name: "Page number" });
  await expect(input).toHaveValue("1");
  await expect(frame.locator(".pdf-page canvas")).toBeVisible();
  await frame.getByRole("button", { name: "Next page" }).click();
  await expect(frame.locator(".pdf-text")).toContainText(label + " 2");
  await frame.getByRole("button", { name: "Find in PDF" }).click();
  await frame.getByRole("textbox", { name: "Find in PDF" }).fill(label + " 7");
  await expect(frame.locator(".pdf-find [role=status]")).toHaveText(/^1 of (1|11)$/);
  await expect(input).toHaveValue("7");
  await expect(frame.locator(".pdf-text")).toContainText(label + " 7");
  await frame.getByRole("button", { name: "Close Find" }).click();
}

async function checkRefresh(browser, code) {
  const section = "## Detail\n\n- **item** with `code`\n- second entry with an escaped ampersand &amp; a star ⭐\n\n";
  const prefix = "# Read me\n\nFirst needle here.\n\n";
  const lf = prefix + "Second needle.\n\n" + section.repeat(400) + "## End";
  for (const [blocked, source] of [[false, lf], [true, lf], [false, lf.replaceAll("\n", "\r\n")]]) {
    const page = await browser.newPage();
    try {
      // Observe the actual return value inside the opaque frame's blob
      // worker. No diagnostics or test hooks are shipped with the reader.
      let accepted = false;
      page.on("console", msg => { if (msg.text() === "region accepted") accepted = true; });
      await page.addInitScript(observeComponents);
      await page.addInitScript(blocked => {
        window.packed = 0;
        window.Worker = class extends Worker {
          constructor(...args) {
            super(...args);
            this.addEventListener("message", ({ data }) => {
              if (data.type === "blocks" && data.rich?.words instanceof Uint32Array) window.packed++;
            });
          }
        };
        const probe = blocked ? "self.WebAssembly = undefined;" : `
          const Native = WebAssembly.Instance;
          WebAssembly.Instance = class {
            constructor(module) {
              const { exports } = new Native(module);
              this.exports = { ...exports, parse_region(size) {
                const count = exports.parse_region(size);
                if (count) console.log("region accepted");
                return count;
              }};
            }
          };`;
        const Blob = window.Blob;
        window.Blob = class extends Blob {
          constructor(parts, options) {
            super(parts?.some(p => typeof p === "string" && p.includes("parse_region")) ? [probe, ...parts] : parts, options);
          }
        };
      }, blocked);
      await page.route(/^https?:/, route => route.abort());
      await openPlugin(page, code, title, source);
      const frame = page.frameLocator("iframe");
      await expect(frame.locator(".scorro-reader")).toHaveAttribute("data-state", "ready");
      await expect(frame.locator(".scorro-page li")).toHaveCount(800);
      await expect(frame.locator(".scorro-page li").last()).toHaveText("second entry with an escaped ampersand & a star ⭐");
      expect(await frame.locator("#reader").evaluate(() => window.packed)).toBeGreaterThan(1);
      expect(accepted).toBe(!blocked);
      expect(await frame.locator("#reader").evaluate(() => [
        typeof window.ScorroParser?.create, !!window.ScorroMath, !!window.ScorroDiagrams,
        window.received, [...document.fonts].some(face => face.family.includes("KaTeX")),
      ])).toEqual(["function", false, false, ["ScorroParser"], false]);
      const first = frame.locator(".scorro-page h1").first();
      await first.evaluate(el => { window.kept = el; });
      await frame.getByRole("button", { name: "Find in document" }).click();
      await frame.getByRole("textbox").fill("needle");
      const status = frame.locator(".sc-find [role=status]");
      await expect(status).toHaveText("1 / 2");
      await frame.getByRole("button", { name: "Next match" }).click();
      const refresh = async content => {
        await page.evaluate(content => {
          const sizeBytes = new TextEncoder().encode(content).length;
          window.sdk.files.read = async () => ({ content, contentEncoding: "utf8", sizeBytes });
        }, content);
        await frame.getByRole("button", { name: "Refresh document" }).click();
      };
      await refresh(source.replace("Second needle.", "Changed paragraph."));
      await expect(status).toHaveText("1 / 1");
      expect(await first.evaluate(el => window.kept === el)).toBe(true);
      await refresh(source.replace("Second needle.", "> New **needle** here."));
      await expect(status).toHaveText("1 / 2");
      await expect(frame.locator("blockquote strong")).toHaveText("needle");
      expect(await first.evaluate(el => window.kept === el)).toBe(true);
      if (source !== lf) continue; // The remaining cases replace the entire input.
      await refresh("# Other content\n\n[needle][key] and $x^2$\n\n[key]: /path");
      await expect(status).toHaveText("1 / 1");
      await expect(first).toHaveText("Other content");
      expect(await first.evaluate(el => window.kept === el)).toBe(false);
      await expect(frame.locator(".katex")).toBeVisible();
      expect(await first.evaluate(async () => (await document.fonts.load("16px KaTeX_Main")).length)).toBeGreaterThan(0);
      expect(await first.evaluate(() => !!window.ScorroDiagrams)).toBe(false);
      await refresh("# Map\n\n~~~mermaid\nflowchart LR\nA[Alpha] --> B[Beta]\n~~~\n\n$y^2$ needle");
      await expect(frame.locator(".scorro-diagram > svg")).toBeVisible();
      await expect(frame.locator(".katex")).toBeVisible();
      await expect(status).toHaveText("1 / 1");
      expect(await first.evaluate(() => window.received)).toEqual(["ScorroParser", "ScorroMath", "ScorroDiagrams"]);
      // Prose, inline code and math must all work without compiling grammars.
      expect(await first.evaluate(() => "ScorroSyntax" in window)).toBe(false);
      if (blocked) {
        await frame.locator("#reader").evaluate(host => {
          document.addEventListener("securitypolicyviolation", event => {
            if (event.violatedDirective.startsWith("script-src")) window.rejectedGrammar = true;
          });
          host.components.addEventListener("message", ({ data }) => {
            if (data.name === "ScorroSyntax") data.buffer = new TextEncoder().encode("window.changedGrammar = true").buffer;
          });
        });
      }
      await refresh("# Code\n\n```ts\nconst needle: number = 42;\n```");
      const codeBlock = frame.locator("pre code");
      await expect(codeBlock).toContainText("const needle: number = 42;");
      await expect(status).toHaveText("1 / 1");
      if (blocked) {
        await expect.poll(() => codeBlock.evaluate(() => window.rejectedGrammar)).toBe(true);
        expect(await codeBlock.evaluate(() => window.changedGrammar || window.ScorroSyntax)).toBeUndefined();
      } else {
        const keywords = () => codeBlock.evaluate(() => CSS.highlights.get("scorro-code-keyword")?.size ?? 0);
        await expect.poll(keywords).toBeGreaterThan(0);
        await first.evaluate(() => { window.previousSyntax = window.ScorroSyntax; });
        expect(await first.evaluate(() => typeof window.previousSyntax?.tokenizer)).toBe("function");
        await refresh("# Code\n\n```python\ndef needle(): return 42\n```");
        await expect(codeBlock).toContainText("def needle()");
        await expect.poll(keywords).toBeGreaterThan(0);
        expect(await first.evaluate(() => window.previousSyntax === window.ScorroSyntax)).toBe(true);
        expect(await first.evaluate(() => window.received)).toEqual(["ScorroParser", "ScorroMath", "ScorroDiagrams", "ScorroSyntax"]);
      }
    } finally { await page.close(); }
  }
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
