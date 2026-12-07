import { readFileSync } from "node:fs";
import { expect, test } from "./fixtures";
import { NOT_MOCKED } from "./mock";

// Every command the frontend can invoke has a handler in the mock or a reason it has none,
// so a new command cannot go unmocked without someone deciding it should.
const source = readFileSync(new URL("../src/api.ts", import.meta.url), "utf8");
const commands = [...source.matchAll(/invoke(?:<.*?>)?\(\s*["']([^"']+)["']/g)].map((match) => match[1]);

test("every command in src/api.ts is mocked or listed as not mocked", async ({ page }) => {
  expect(commands.length).toBeGreaterThan(40);
  const handled = await page.evaluate(() => Object.keys(window.__mock.handlers));
  const missing = commands.filter((cmd) => !handled.includes(cmd) && !(cmd in NOT_MOCKED));
  expect(missing, "commands with neither a handler nor a reason in NOT_MOCKED").toEqual([]);
  const both = commands.filter((cmd) => handled.includes(cmd) && cmd in NOT_MOCKED);
  expect(both, "commands both mocked and listed as not mocked").toEqual([]);
  const stale = [...Object.keys(NOT_MOCKED), ...handled.filter((cmd) => !cmd.startsWith("plugin:"))].filter((cmd) => !commands.includes(cmd));
  expect(stale, "mock entries for commands src/api.ts no longer has").toEqual([]);
});
