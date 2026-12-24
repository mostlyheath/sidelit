import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "./fixtures";
import { NOT_MOCKED } from "./mock";

// Every command the frontend can invoke has a handler in the mock or a reason it has none,
// so a new command cannot go unmocked without someone deciding it should.
const src = fileURLToPath(new URL("../src/", import.meta.url));
const commands = readdirSync(src, { recursive: true, encoding: "utf8" })
  .filter(file => /\.tsx?$/.test(file))
  .flatMap(file => {
    const source = readFileSync(join(src, file), "utf8");
    return [...source.matchAll(/\binvoke(?:<.*?>)?\(\s*["']([^"']+)["']/g)].map(match => match[1]);
  });

test("every frontend command is mocked or listed as not mocked", async ({ page }) => {
  expect(commands.length).toBeGreaterThan(40);
  const handled = await page.evaluate(() => Object.keys(window.__mock.handlers));
  const missing = commands.filter((cmd) => !handled.includes(cmd) && !(cmd in NOT_MOCKED));
  expect(missing, "commands with neither a handler nor a reason in NOT_MOCKED").toEqual([]);
  const both = commands.filter((cmd) => handled.includes(cmd) && cmd in NOT_MOCKED);
  expect(both, "commands both mocked and listed as not mocked").toEqual([]);
  const stale = [...Object.keys(NOT_MOCKED), ...handled.filter((cmd) => !cmd.startsWith("plugin:"))].filter((cmd) => !commands.includes(cmd));
  expect(stale, "mock entries for commands the frontend no longer invokes").toEqual([]);
});
