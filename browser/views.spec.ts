// "Checking a view", by machine: every view in views/views.ts, in each setting, through the checks in
// views/checks.ts. A finding fails the test unless views/known.ts lists it, and a listed finding that no longer
// occurs there fails it too. Settings outside the pull-request run are tagged @full; `pnpm test:views` runs them.
import { appendFileSync } from "node:fs";
import { BASE, expect, test } from "./fixtures";
import type { MockConfig } from "./mock";
import { boxes, checkContrast, checkEmpty, checkGaps, checkHover, checkIdle, checkKeyboard, checkSlow, checkTextSizes, prepare, type CheckName, type Finding } from "./views/checks";
import { compareToKnown } from "./views/known";
import { SETTINGS, VIEWS, type Setting, type View } from "./views/views";

// A file path: write every finding there, one JSON line each, instead of judging them. For building known.ts.
const RECORD = process.env.VIEW_CHECKS_RECORD;

const configFor = (view: View, setting: Setting, extra: Partial<MockConfig> = {}): MockConfig => ({
  ...BASE, ...view.config, ...extra,
  // The bundled interface font, so nothing depends on the host's system font.
  storage: { themePreference: setting.theme, interfaceFont: "plex", ...view.config?.storage },
});

function judge(findings: Finding[], view: View, setting: Setting, checks: CheckName[]) {
  if (RECORD) {
    for (const f of findings) appendFileSync(RECORD, JSON.stringify({ view: view.name, setting: setting.name, ...f }) + "\n");
    return;
  }
  const { unexpected, gone } = compareToKnown(findings, view.name, setting.name, checks);
  const show = (f: Finding) => `  ${f.check}: ${f.element}: ${f.measured} (expected ${f.expected})`;
  expect(unexpected.map(show).join("\n"), "new findings, not in browser/views/known.ts").toBe("");
  expect(gone.map((k) => `  ${k.check}: ${k.element}: ${k.measured}`).join("\n"), "listed in browser/views/known.ts and no longer found").toBe("");
}

for (const view of VIEWS) {
  for (const setting of SETTINGS) {
    const tag = setting.everyRun ? [] : ["@full"];
    test.describe(`${view.name} · ${setting.name}`, { tag }, () => {
      test.use({ viewport: setting.viewport, config: configFor(view, setting), clock: setting.idle });

      test("checks", async ({ page, mock }) => {
        await view.go?.(page, mock);
        await prepare(page);
        const checks: CheckName[] = ["text-size", "gap", "contrast"];
        const findings = [...await checkTextSizes(page), ...await checkGaps(page), ...await checkContrast(page)];
        if (view.empty) { checks.push("empty"); findings.push(...await checkEmpty(page, view.empty.region, view.empty.frame)); }
        if (setting.idle) { checks.push("idle"); findings.push(...await checkIdle(page)); }
        // These two move the pointer and focus, so they come last.
        checks.push("hover", "keyboard");
        findings.push(...await checkHover(page), ...await checkKeyboard(page));
        judge(findings, view, setting, checks);
      });
    });

    const slow = view.slow;
    if (!slow) continue;
    test.describe(`${view.name}, answer held · ${setting.name}`, { tag }, () => {
      test.use({ viewport: setting.viewport, config: configFor(view, setting, slow.atStart ? { hold: slow.hold } : {}) });

      test("slow", async ({ page, mock }) => {
        if (!slow.atStart) for (const cmd of slow.hold) await mock.hold(cmd);
        await (slow.go ?? view.go)?.(page, mock);
        await expect(slow.waiting(page)).toBeVisible();
        await prepare(page);
        const before = await boxes(page);
        for (const cmd of slow.hold) await mock.release(cmd);
        await expect(slow.arrived(page)).toBeVisible();
        judge(await checkSlow(page, before), view, setting, ["slow"]);
      });
    });
  }
}
