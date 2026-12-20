// Linux desktop comparison. Run only on the synthetic Meridian fixtures.
// pnpm exec node bench/competitive/vscode.mjs /path/to/VSCode-linux-x64/code /path/to/fixtures
import { chromium } from "@playwright/test";
import { spawn } from "node:child_process";
import { readFileSync, mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { loadavg, tmpdir } from "node:os";
import assert from "node:assert/strict";
import { scorroReport, LAST_REFERENCE } from "../scorro-report.ts";

const code = resolve(process.argv[2]);
const inputs = resolve(process.argv[3]);
const version = JSON.parse(readFileSync(resolve(dirname(code), "resources/app/package.json"), "utf8")).version;
const rounds = Number(process.env.VSCODE_ROUNDS ?? 3);
const opens = Number(process.env.VSCODE_OPENS ?? 3);
const fixtures = { small: 80, medium: 420, large: 1280 };

// Same Linux high-water mark as the browser test. The preview can use a
// different renderer from the workbench, so this is a maximum, never a sum.
async function peakRendererMiB(cdp) {
  const { processInfo } = await cdp.send("SystemInfo.getProcessInfo");
  const values = processInfo.filter(p => p.type === "renderer").map(({id}) => {
    try {
      const stat = readFileSync('/proc/' + id + '/status', 'utf8');
      return Number(stat.match(/^VmHWM:\s+(\d+)/m)?.[1] ?? 0) / 1024;
    } catch { return 0; }
  });
  const peak = Math.max(...values);
  assert.ok(peak > 0);
  return peak;
}

async function preview(page, cdp, chapters) {
  const before = await peakRendererMiB(cdp);
  await page.evaluate(() => {
    window.previewStart = 0;
    const key = e => {
      if (e.code !== "KeyV") return;
      window.previewStart = performance.timeOrigin + performance.now();
      document.removeEventListener("keydown", key, true);
    };
    document.addEventListener("keydown", key, true);
  });
  const navigation = page.waitForEvent("framenavigated", {
    predicate: frame => frame.url().includes("/fake."), timeout: 20000
  });
  await page.keyboard.press('Control+Shift+v');
  const start = await page.evaluate(() => window.previewStart);
  assert.ok(start);
  // VS Code can briefly create an empty webview before replacing its inner frame.
  // Keep the original start time when the placeholder detaches.
  let frame = await navigation;
  const observe = () => frame.evaluate(async ({ target }) => {
    const when = () => performance.timeOrigin + performance.now();
    const tick = () => new Promise(resolve => requestAnimationFrame(resolve));
    await tick();
    const limit = performance.now() + 12000;
    while (!document.querySelector('p[data-line="6"]') && performance.now() < limit) await tick();
    const first = document.querySelector('p[data-line="6"]');
    if (!first?.textContent.startsWith("The observatory logged")) throw Error("Opening paragraph missing");
    const visible = el => el.getBoundingClientRect().top < innerHeight && el.getBoundingClientRect().bottom > 0;
    if (!visible(first)) throw Error("Preview did not start at the beginning");
    const firstSeen = when();
    while (!document.querySelector("h2#sources + p") && performance.now() < limit) await tick();
    const end = document.querySelector("h2#sources + p");
    if (end?.textContent.trim() !== target) throw Error("Final reference missing");
    const ready = when();
    return { firstSeen, ready, width: innerWidth, height: innerHeight,
      sections: document.querySelectorAll("h2").length - 1, math: document.querySelectorAll(".katex").length,
      exposureTables: [...document.querySelectorAll("table")].filter(t => t.textContent.includes("Exposure")).length,
      links: document.querySelectorAll('a[href="https://example.org/observations"]').length,
      literalFootnote: first.textContent.includes("[^ledger]") };
  }, { target: LAST_REFERENCE });
  let times;
  for (;;) {
    try { times = await observe(); break; }
    catch (error) {
      if (!frame.isDetached() || Date.now() - start > 30000) throw error;
      const next = f => f.url().includes("/fake.") && !f.isDetached();
      frame = page.frames().find(next) ?? await page.waitForEvent("framenavigated", { predicate: next, timeout: 10000 });
    }
  }
  const peak = await peakRendererMiB(cdp);
  assert.equal(times.sections, chapters);
  assert.equal(times.links, chapters * 6);
  assert.equal(times.math, Math.ceil(chapters / 24));
  assert.equal(times.exposureTables, Math.ceil(chapters / 24));
  const { firstSeen, ready, ...coverage } = times;
  await frame.evaluate(() => document.fonts.ready.then(() => true));
  const scroll = await frame.evaluate(async () => {
    const tick = () => new Promise(resolve => requestAnimationFrame(resolve));
    const delay = [];
    let prev = await tick();
    for (let n = 0; n < 48; n++) {
      scrollBy(0, 180);
      const next = await tick();
      delay.push(next - prev);
      prev = next;
    }
    const moved = scrollY;
    scrollTo(0, 0);
    await tick();
    return { moved, worstFrameMs: Math.max(...delay), gapsOver50: delay.filter(n => n >= 50).length };
  });
  assert.ok(scroll.moved >= 8000);
  await page.keyboard.press('Control+f');
  const field = page.locator('input[aria-label="Find"]:visible').last();
  await field.waitFor({ timeout: 5000 });
  await page.keyboard.press('Control+a');
  await page.keyboard.press('Backspace');
  await frame.evaluate(() => scrollTo(0, 0));
  await frame.waitForFunction(() => scrollY === 0);
  await field.evaluate(el => {
    window.findStart = 0;
    el.addEventListener('input', () => { window.findStart = performance.timeOrigin + performance.now(); }, { once: true });
  });
  await page.keyboard.insertText(LAST_REFERENCE);
  const findStart = await page.evaluate(() => window.findStart);
  assert.ok(findStart);
  const findEnd = await frame.evaluate(async () => {
    const last = document.querySelector("h2#sources + p");
    const deadline = performance.now() + 7000;
    do {
      await new Promise(resolve => requestAnimationFrame(resolve));
      const rect = last.getBoundingClientRect();
      if (rect.top < innerHeight && rect.bottom > 0) return performance.timeOrigin + performance.now();
    } while (performance.now() < deadline);
    throw Error("Find did not reveal the last reference");
  });
  await page.keyboard.press("Escape");
  await frame.evaluate(() => scrollTo(0, 0));
  return { ...coverage, firstProseMs: firstSeen - start, fullMs: ready - start, findMs: findEnd - findStart, ...scroll,
    baselineMiB: before, peakMiB: peak };
}

async function measure(size, round) {
  const text = scorroReport(fixtures[size]);
  assert.ok(readFileSync(resolve(inputs, size + ".md"), "utf8") === text, "Expected a generated Meridian report");
  const root = mkdtempSync(resolve(tmpdir(), 'sid-vscode-'));
  const file = resolve(root, size + ".md");
  writeFileSync(file, text);
  mkdirSync(resolve(root, 'profile/User'), { recursive: true });
  writeFileSync(resolve(root, 'profile/User/settings.json'), JSON.stringify({
    "telemetry.telemetryLevel":"off", "workbench.startupEditor":"none", "update.mode":"none",
    "extensions.autoUpdate":false, "extensions.autoCheckUpdates":false, "workbench.enableExperiments":false,
    "workbench.secondarySideBar.defaultVisibility":"hidden", "chat.disableAIFeatures":true,
  }));
  const child = spawn(code, ['--user-data-dir=' + root + '/profile', '--extensions-dir=' + root + '/ext',
    '--disable-telemetry', '--disable-updates', '--disable-gpu', '--ozone-platform=headless',
    ...(process.env.VSCODE_OUTER_SANDBOX === "1" ? ['--no-sandbox'] : []),
    '--disable-background-networking', '--disable-component-update', '--proxy-server=127.0.0.1:9',
    '--remote-debugging-port=0', file], { cwd: root, env: {
      HOME: root, XDG_RUNTIME_DIR: root, TMPDIR: root, PATH: process.env.PATH, LANG: 'en_US.UTF-8',
    }, stdio: ['ignore', 'ignore', 'pipe'] });
  let browser;
  try {
    const socket = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(Error('No debugger URL')), 10000);
      child.on('error', reject);
      child.stderr.on('data', buf => {
        const url = buf.toString().match(/DevTools listening on (ws:\/\/127\.0\.0\.1:\d+\/devtools\/browser\/[^\s]+)/)?.[1];
        if (url) { clearTimeout(timer); resolve(url); }
      });
    });
    browser = await chromium.connectOverCDP(socket);
    const cdp = await browser.newBrowserCDPSession();
    const context = browser.contexts()[0];
    const page = context.pages()[0] ?? await context.waitForEvent('page');
    page.setDefaultTimeout(12000);
    await page.setViewportSize({ width: 1280, height: 860 });
    const skip = page.getByText("Continue without Signing In");
    await skip.or(page.locator(".monaco-editor .view-lines").first()).first().waitFor({state:"visible"});
    if (await skip.isVisible()) {
      await skip.click();
      await page.getByText("Get Started", { exact:true }).last().click();
    }
    await sleep(600);
    await page.keyboard.press("Escape");
    for (let pass = 1; pass <= opens; pass++) {
      await page.waitForFunction(() => !!document.activeElement?.closest('.monaco-editor'));
      await page.keyboard.press("Control+Home");
      await sleep(450);
      const result = await preview(page, cdp, fixtures[size]);
      console.log(JSON.stringify({ version, chromium: browser.version(), size, round, pass, ...result, load: loadavg()[0] }));
      if (pass < opens) {
        await sleep(220);
        await page.keyboard.press("Control+Shift+v");
        await sleep(350);
      }
    }
  } finally {
    if (browser) {
      const cdp = await browser.newBrowserCDPSession();
      await cdp.send('Browser.close').catch(() => {});
      await browser.close();
    }
    if (child.exitCode === null) child.kill();
    await sleep(300);
    rmSync(root, { recursive: true, force: true, maxRetries: 3 });
  }
}

for (let round = 1; round <= rounds; round++) {
  const order = process.argv.slice(4).length ? process.argv.slice(4) : Object.keys(fixtures);
  const rotation = (round - 1) % order.length;
  for (const size of order.slice(rotation).concat(order.slice(0, rotation))) {
    assert.ok(Object.hasOwn(fixtures, size));
    await measure(size, round);
  }
}
