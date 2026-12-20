// Set-up from inside the app (SID-28): Install Command Line Tool, Set Up Agents, the footer's notice when something
// setup installed is from an older Sidelit, and the welcome page's first-run offer. Rust chooses every path; the
// window passes none, and nothing is installed without the person choosing it.
import type { Page } from "@playwright/test";
import { BASE, expect, test, type Mock } from "./fixtures";
import type { MockConfig } from "./mock";

const menu = (mock: Mock, action: string) => mock.emit("menu-action", action);
const dialog = (page: Page, name: string) => page.getByRole("dialog", { name });
const footer = (page: Page) => page.getByRole("region", { name: "Status" });
const notice = (page: Page) => footer(page).getByRole("status").filter({ hasText: "older Sidelit" });
const places = (page: Page) => dialog(page, "Set Up Agents").getByRole("list", { name: "What setup installs" }).getByRole("listitem");
const INSTALLS = ["install_command_line", "install_agent_setup", "choose_agent_folder", "use_default_agent_folder", "set_claude_hook", "set_claude_requests"];
const plans = (page: Page) => dialog(page, "Set Up Agents").getByRole("region", { name: "Claude Code plans" });
async function installed(mock: Mock) {
  return (await mock.calls()).filter((call) => INSTALLS.includes(call.cmd));
}

test.describe("Install Command Line Tool", () => {
  test("says nothing is there, installs on Install, and then says there is nothing to do", async ({ page, mock }) => {
    await menu(mock, "command-line");
    const d = dialog(page, "Install Command Line Tool");
    await expect(d.getByRole("status").first()).toHaveText("Nothing is at ~/.local/bin/sidelit yet.");
    await expect(d.getByText('export PATH="$HOME/.local/bin:$PATH"')).toBeVisible();
    const install = d.getByRole("button", { name: "Install", exact: true });
    await expect(install).toBeFocused();
    expect(await installed(mock)).toEqual([]);
    await install.click();
    await expect(d.getByRole("status").first()).toHaveText("Installed. ~/.local/bin/sidelit links to this Sidelit, so there is nothing to do.");
    // The window named no path: Rust chose the link and the app.
    expect((await mock.calls("install_command_line")).map((call) => call.args)).toEqual([{ replacing: null }]);
    await expect(d.getByRole("button", { name: "Install", exact: true })).toHaveCount(0);
    await d.getByRole("button", { name: "Copy" }).click();
    await expect(d.getByText("Copied.")).toBeVisible();
    await d.getByRole("button", { name: "Close" }).click();
    await expect(d).toHaveCount(0);
  });

  test.describe("over a link to another Sidelit", () => {
    const OLD = "/Users/me/Downloads/Sidelit.app/Contents/MacOS/sidelit";
    test.use({ config: { ...BASE, setup: { commandLine: { state: "otherApp", existing: OLD } } } });
    test("names the old app and replaces only that link", async ({ page, mock }) => {
      await menu(mock, "command-line");
      const d = dialog(page, "Install Command Line Tool");
      await expect(d.getByRole("status").first()).toContainText(`links to another Sidelit: ${OLD}.`);
      await d.getByRole("button", { name: "Replace" }).click();
      await expect(d.getByRole("status").first()).toHaveText(/^Installed\./);
      expect((await mock.calls("install_command_line")).map((call) => call.args)).toEqual([{ replacing: OLD }]);
    });
  });

  test.describe("over something of the person's own", () => {
    test.use({ config: { ...BASE, setup: { commandLine: { state: "other", existing: "/opt/tools/sidelit" } } } });
    test("keeps it, says so, and offers nothing to install", async ({ page, mock }) => {
      await menu(mock, "command-line");
      const d = dialog(page, "Install Command Line Tool");
      await expect(d.getByRole("status").first()).toHaveText(/^Something else is at ~\/\.local\/bin\/sidelit, a link to \/opt\/tools\/sidelit\. Sidelit keeps it\. .*move it aside yourself/);
      await expect(d.getByRole("button", { name: /Install|Replace/ })).toHaveCount(0);
      await expect(d.getByRole("button", { name: "Close" })).toBeFocused();
      expect(await installed(mock)).toEqual([]);
    });
  });

  test.describe("in a test build", () => {
    test.use({ config: { ...BASE, setup: { commandLine: { refused: "This is a test build of Sidelit, so it does not install its command over a real one." } } } });
    test("refuses with a plain reason", async ({ page, mock }) => {
      await menu(mock, "command-line");
      const d = dialog(page, "Install Command Line Tool");
      await expect(d.getByRole("status").first()).toHaveText(/^This is a test build of Sidelit/);
      await expect(d.getByRole("button", { name: "Install", exact: true })).toHaveCount(0);
    });
  });

  test("is in the command palette", async ({ page, mock }) => {
    await menu(mock, "palette");
    const palette = page.getByRole("dialog", { name: "Command Palette" });
    await palette.getByRole("combobox").fill("command line");
    await palette.getByRole("option", { name: /Install Command Line Tool/ }).click();
    await expect(dialog(page, "Install Command Line Tool")).toBeVisible();
  });
});

test.describe("Set Up Agents", () => {
  test.use({ config: { ...BASE, setup: { claude: true, places: { pi: "missing", skill: "older", claude: "yours" } } } });

  test("lists each place with its state, installs what is missing or older, keeps what is the person's, and says what to do in Pi", async ({ page, mock }) => {
    await menu(mock, "agents");
    const d = dialog(page, "Set Up Agents");
    await expect(places(page)).toHaveCount(3);
    await expect(places(page).nth(0)).toContainText("Pi extension~/.pi/agent/extensions/sidelitNot installed");
    await expect(places(page).nth(1)).toContainText("Skill for Codex and Pi~/.agents/skills/sidelitFrom an older Sidelit. Install updates it.");
    await expect(places(page).nth(2)).toContainText("Skill for Claude Code~/.claude/skills/sidelitYours. Setup keeps it");
    await expect(d.getByRole("region", { name: "Pi agent folder" })).toContainText("~/.pi/agentThe default.");
    await expect(d.getByRole("button", { name: "Use the Default" })).toHaveCount(0);
    expect(await installed(mock)).toEqual([]);
    await d.getByRole("button", { name: "Install and Update" }).click();
    await expect(places(page).nth(0)).toContainText("Installed.");
    await expect(places(page).nth(1)).toContainText("Updated.");
    await expect(places(page).nth(2)).toContainText("Yours. Setup keeps it");
    await expect(d.getByText("In your Pi session, run /reload, then /sidelit-status.")).toBeVisible();
    await expect(d.getByRole("button", { name: /Install|Update/ })).toHaveCount(0);
    // The window names the folder it showed, only so Rust can refuse if that changed.
    expect((await mock.calls("install_agent_setup")).map((call) => call.args)).toEqual([{ folder: "~/.pi/agent" }]);
  });

  test("chooses Pi's agent folder in Rust's dialog, and goes back to the default", async ({ page, mock }) => {
    await page.evaluate(() => { (window.__mock.handlers as any).choose_agent_folder = () => null; });
    await menu(mock, "agents");
    const d = dialog(page, "Set Up Agents");
    // Declined: nothing changes.
    await d.getByRole("button", { name: "Choose Another Folder…" }).click();
    await expect(d.getByRole("region", { name: "Pi agent folder" })).toContainText("~/.pi/agentThe default.");
    await page.evaluate(() => {
      (window.__mock.handlers as any).choose_agent_folder = () => ({
        version: "0.0.0", claude: false,
        hook: { path: "~/.claude/settings.json", state: "missing", reason: null, outcome: null, error: null, refused: null },
        folder: { path: "~/Library/Application Support/Work/.pi/agent", from: "remembered", missing: null },
        places: [
          { id: "pi", path: "~/Library/Application Support/Work/.pi/agent/extensions/sidelit", state: "missing", outcome: null, error: null },
          { id: "skill", path: "~/.agents/skills/sidelit", state: "current", outcome: null, error: null },
        ],
      });
    });
    await d.getByRole("button", { name: "Choose Another Folder…" }).click();
    await expect(d.getByRole("region", { name: "Pi agent folder" })).toContainText("~/Library/Application Support/Work/.pi/agentChosen here or with sidelit setup --agent-dir.");
    await expect(places(page).nth(0)).toContainText("Work/.pi/agent/extensions/sidelit");
    // Whatever it chose, the window passed no folder.
    expect((await mock.calls("choose_agent_folder")).every((call) => Object.keys(call.args).length === 0)).toBe(true);
    await d.getByRole("button", { name: "Use the Default" }).click();
    await expect(d.getByRole("region", { name: "Pi agent folder" })).toContainText("~/.pi/agentThe default.");
    await expect(d.getByRole("button", { name: "Use the Default" })).toHaveCount(0);
  });
});

// SID-101: Claude Code's plan hook, off until the person turns it on, and never by Install.
test.describe("Claude Code plans in Set Up Agents", () => {
  test.use({ config: { ...BASE, setup: { claude: true, places: { pi: "missing", skill: "current", claude: "current" } } } });
  test("is off, stays off through Install, and turns on and off only by its own buttons, naming nothing", async ({ page, mock }) => {
    await menu(mock, "agents");
    const d = dialog(page, "Set Up Agents");
    await expect(plans(page)).toContainText("Claude Code plans~/.claude/settings.jsonOff.");
    await expect(plans(page)).toContainText("Approve lets Claude Code go ahead");
    await d.getByRole("button", { name: "Install", exact: true }).click();
    await expect(places(page).nth(0)).toContainText("Installed.");
    await expect(plans(page)).toContainText("Off.");
    expect(await mock.calls("set_claude_hook")).toEqual([]);
    await plans(page).getByRole("button", { name: "Turn On" }).click();
    await expect(plans(page).getByRole("status")).toHaveText("On.");
    await plans(page).getByRole("button", { name: "Turn Off" }).click();
    await expect(plans(page).getByRole("status")).toHaveText("Off. Sidelit took out its entry.");
    // The window says only on or off: Rust names the file and the command.
    expect((await mock.calls("set_claude_hook")).map((call) => call.args)).toEqual([{ on: true }, { on: false }]);
  });
});

test.describe("Claude Code requests in Set Up Agents", () => {
  const requests = (page: Page) => dialog(page, "Set Up Agents").getByRole("region", { name: "Claude Code requests" });
  test.use({ config: { ...BASE, setup: { claude: true, places: { pi: "missing", skill: "current", claude: "current" } } } });
  test("are a choice of their own: off, untouched by Install and by the plan hook, turned on and off only by their buttons", async ({ page, mock }) => {
    await menu(mock, "agents");
    const d = dialog(page, "Set Up Agents");
    await expect(requests(page)).toContainText("Claude Code requests~/.claude/settings.jsonOff.");
    await expect(requests(page)).toContainText("Nothing is typed");
    await d.getByRole("button", { name: "Install", exact: true }).click();
    await expect(places(page).nth(0)).toContainText("Installed.");
    await plans(page).getByRole("button", { name: "Turn On" }).click();
    await expect(requests(page).getByRole("status")).toHaveText("Off.");
    expect(await mock.calls("set_claude_requests")).toEqual([]);
    await requests(page).getByRole("button", { name: "Turn On" }).click();
    await expect(requests(page).getByRole("status")).toHaveText("On.");
    await requests(page).getByRole("button", { name: "Turn Off" }).click();
    await expect(requests(page).getByRole("status")).toHaveText("Off. Sidelit took out its entries.");
    await expect(plans(page).getByRole("status")).toHaveText("On.");
    expect((await mock.calls("set_claude_requests")).map((call) => call.args)).toEqual([{ on: true }, { on: false }]);
  });
});

test.describe("Claude Code requests whose Sidelit is gone", () => {
  const requests = (page: Page) => dialog(page, "Set Up Agents").getByRole("region", { name: "Claude Code requests" });
  test.use({ config: { ...BASE, setup: { places: { pi: "current", skill: "current" }, requests: { state: "broken" } } } });
  test("Update mends the entries the person turned on", async ({ page, mock }) => {
    await menu(mock, "agents");
    const d = dialog(page, "Set Up Agents");
    await expect(requests(page)).toContainText("On, but some of its entries are missing");
    await d.getByRole("button", { name: "Update", exact: true }).click();
    await expect(requests(page).getByRole("status")).toHaveText("Updated.");
    expect(await mock.calls("set_claude_requests")).toEqual([]);
  });
});

test.describe("Claude Code requests for another copy of Sidelit", () => {
  const requests = (page: Page) => dialog(page, "Set Up Agents").getByRole("region", { name: "Claude Code requests" });
  const other = "/Applications/Sidelit Dev.app/Contents/MacOS/sidelit";
  test.use({ config: { ...BASE, setup: { places: { pi: "current", skill: "current" }, requests: { state: "another", reason: other } } } });
  test("are that copy's: Turn Off here takes nothing out and says whose they are, and only Turn On takes them over", async ({ page, mock }) => {
    await menu(mock, "agents");
    await requests(page).getByRole("button", { name: "Turn Off" }).click();
    await expect(requests(page).getByRole("status")).toHaveText(`Not changed: The entries for Claude Code requests in ~/.claude/settings.json run another copy of Sidelit, ${other}, so they are that copy's and nothing was changed. Take them out with that copy's own setup.`);
    await expect(requests(page).getByRole("button", { name: "Turn Off" })).toBeVisible();
    await requests(page).getByRole("button", { name: "Turn On" }).click();
    await expect(requests(page).getByRole("status")).toHaveText("Updated.");
    expect((await mock.calls("set_claude_requests")).map((call) => call.args)).toEqual([{ on: false }, { on: true }]);
  });
});

test.describe("Claude Code requests whose folder cannot be used", () => {
  const requests = (page: Page) => dialog(page, "Set Up Agents").getByRole("region", { name: "Claude Code requests" });
  const note = "Sidelit's folder for requests to Claude Code is not a private folder of yours, so no Claude Code session can take a request. Remove it, then start Claude Code again (/tmp/sidelit-claude-501)";
  test.use({ config: { ...BASE, setup: { places: { pi: "current", skill: "current" }, requests: { state: "current", note } } } });
  test("the row says so in Rust's words", async ({ page, mock }) => {
    await menu(mock, "agents");
    await expect(requests(page).getByRole("note")).toHaveText(`${note}.`);
    await expect(requests(page).getByRole("status")).toHaveText("On.");
  });
});

test.describe("Claude Code plans whose Sidelit is gone", () => {
  test.use({ config: { ...BASE, setup: { places: { pi: "current", skill: "current" }, hook: { state: "broken" } } } });
  test("Update points the hook the person turned on at this Sidelit, and the footer says so", async ({ page, mock }) => {
    await expect(notice(page)).toHaveCount(0);
    await expect(footer(page).getByRole("status").filter({ hasText: "plan hook runs a copy of Sidelit that is gone" })).toBeVisible();
    await menu(mock, "agents");
    const d = dialog(page, "Set Up Agents");
    await expect(plans(page)).toContainText("On, but the copy of Sidelit it runs is gone.");
    await d.getByRole("button", { name: "Update", exact: true }).click();
    await expect(plans(page).getByRole("status")).toHaveText("Updated.");
    expect(await mock.calls("set_claude_hook")).toEqual([]);
  });
});

test.describe("Claude Code plans for another copy of Sidelit", () => {
  const other = "/Applications/Sidelit Dev.app/Contents/MacOS/sidelit";
  test.use({ config: { ...BASE, setup: { places: { pi: "current", skill: "current" }, hook: { state: "another", reason: other } } } });
  test("is that copy's: named, never updated by Install or mentioned by the footer, taken over only by Turn On", async ({ page, mock }) => {
    await menu(mock, "agents");
    const d = dialog(page, "Set Up Agents");
    await expect(plans(page).getByRole("status")).toHaveText(`On, for the copy of Sidelit at ${other}. Turn On points it at this one.`);
    await expect(d.getByRole("button", { name: /Update|Install/ })).toHaveCount(0);
    await expect(footer(page).getByRole("status").filter({ hasText: "plan hook" })).toHaveCount(0);
    await plans(page).getByRole("button", { name: "Turn On" }).click();
    await expect(plans(page).getByRole("status")).toHaveText("Updated.");
    expect((await mock.calls("set_claude_hook")).map((call) => call.args)).toEqual([{ on: true }]);
  });
});

test.describe("Claude Code plans that settings.json allows outright", () => {
  const note = "settings.json allows ExitPlanMode in permissions.allow, so Claude Code approves plans without asking and the hook never runs";
  test.use({ config: { ...BASE, setup: { places: { pi: "current", skill: "current" }, hook: { state: "current", note } } } });
  test("says so in one sentence beside the state", async ({ page, mock }) => {
    await menu(mock, "agents");
    await expect(plans(page).getByRole("status")).toHaveText("On.");
    await expect(plans(page).getByRole("note")).toHaveText(`${note}.`);
  });
});

test.describe("Claude Code plans that Sidelit cannot change", () => {
  test.use({ config: { ...BASE, setup: { places: { pi: "current", skill: "current" }, hook: { state: "unreadable", reason: "settings.json is not plain JSON" } } } });
  test("says why and offers nothing", async ({ page, mock }) => {
    await menu(mock, "agents");
    await expect(plans(page).getByRole("status")).toHaveText("Sidelit could not read this file, so it leaves it alone. settings.json is not plain JSON.");
    await expect(plans(page).getByRole("button")).toHaveCount(0);
    expect(await installed(mock)).toEqual([]);
  });
});

test.describe("Set Up Agents with nothing to do", () => {
  test.use({ config: { ...BASE, setup: { places: { pi: "current", skill: "yours" }, folder: { path: "~/.pi/agent", from: "default", missing: "~/gone/.pi/agent" } } } });
  test("says so, offers no install, and says a remembered folder is gone", async ({ page, mock }) => {
    await menu(mock, "agents");
    const d = dialog(page, "Set Up Agents");
    await expect(d.getByText("Claude Code is not set up on this Mac, so it gets no skill.")).toBeVisible();
    await expect(d.getByText("Nothing to install. What is yours stays as it is.")).toBeVisible();
    await expect(d.getByText("The folder Sidelit remembered, ~/gone/.pi/agent, is gone, so setup uses the default.")).toBeVisible();
    await expect(d.getByRole("button", { name: "Use the Default" })).toBeVisible();
    await expect(d.getByRole("button", { name: /^(Install|Update)/ })).toHaveCount(0);
    await expect(d.getByRole("button", { name: "Close" })).toBeFocused();
  });
});

test.describe("after an update", () => {
  const OLDER: MockConfig = { ...BASE, setup: { version: "0.13.0", places: { pi: "older", skill: "current" } } };
  test.use({ config: OLDER });

  test("the footer says so once, and Update opens Set Up Agents without installing anything", async ({ page, mock }) => {
    await expect(notice(page)).toHaveText(/The Pi extension is from an older Sidelit\./);
    expect(await installed(mock)).toEqual([]);
    await notice(page).getByRole("button", { name: "Update…" }).click();
    await expect(dialog(page, "Set Up Agents")).toBeVisible();
    await expect(notice(page)).toHaveCount(0);
    expect(await installed(mock)).toEqual([]);
    await dialog(page, "Set Up Agents").getByRole("button", { name: "Update" }).click();
    await expect(places(page).nth(0)).toContainText("Updated.");
    await dialog(page, "Set Up Agents").getByRole("button", { name: "Close" }).click();
    await expect(notice(page)).toHaveCount(0);
    // Gone for this version, after a restart too.
    await page.reload();
    await expect(page.locator(".app")).not.toHaveAttribute("inert", "");
    await page.waitForTimeout(300);
    await expect(notice(page)).toHaveCount(0);
  });

  test("Dismiss lets it go for this version, and it comes back for the next", async ({ page, mock }) => {
    await notice(page).getByRole("button", { name: "Dismiss the agent setup notice" }).click();
    await expect(notice(page)).toHaveCount(0);
    expect(await page.evaluate(() => localStorage.getItem("setupNoticeSeen"))).toBe("0.13.0");
    await page.reload();
    await expect(page.locator(".app")).not.toHaveAttribute("inert", "");
    await page.waitForTimeout(300);
    await expect(notice(page)).toHaveCount(0);
    expect(await installed(mock)).toEqual([]);
  });

  test.describe("on the next version", () => {
    test.use({ config: { ...OLDER, storage: { setupNoticeSeen: "0.12.1" } } });
    test("it is said again", async ({ page }) => {
      await expect(notice(page)).toBeVisible();
    });
  });
});

test.describe("first run", () => {
  test.use({ config: { ...BASE, open: [], root: "" } });
  const offer = (page: Page) => page.getByRole("group", { name: "Set up" });

  test("the welcome page offers both, and either one lets the offer go", async ({ page }) => {
    await expect(offer(page)).toBeVisible();
    await offer(page).getByRole("button", { name: "Set Up Agents…" }).click();
    await expect(dialog(page, "Set Up Agents")).toBeVisible();
    await dialog(page, "Set Up Agents").getByRole("button", { name: "Close" }).click();
    await expect(offer(page)).toHaveCount(0);
    await page.reload();
    await expect(page.locator(".app")).not.toHaveAttribute("inert", "");
    await expect(page.getByRole("heading", { name: "Open a Markdown, PDF, HTML, or MDX document." })).toBeVisible();
    await expect(offer(page)).toHaveCount(0);
  });

  test("the welcome tile follows the chosen theme, not the system's appearance", async ({ page }) => {
    const tile = page.locator(".empty-mark");
    await page.emulateMedia({ colorScheme: "dark" });
    await page.evaluate(() => localStorage.setItem("appearance", JSON.stringify({ v: 1, mode: "light", light: "light", dark: "dark" })));
    await page.reload();
    await expect(tile).toHaveAttribute("src", /fbfcfe/); // the light tile
    await page.emulateMedia({ colorScheme: "light" });
    await page.evaluate(() => localStorage.setItem("appearance", JSON.stringify({ v: 1, mode: "dark", light: "light", dark: "dark" })));
    await page.reload();
    await expect(tile).toHaveAttribute("src", /2a3040/); // the dark tile
  });

  test("Install Command Line Tool opens its dialog", async ({ page }) => {
    await offer(page).getByRole("button", { name: "Install Command Line Tool…" }).click();
    await expect(dialog(page, "Install Command Line Tool")).toBeVisible();
  });

  test("Not Now lets it go without opening anything", async ({ page, mock }) => {
    await offer(page).getByRole("button", { name: "Dismiss the set-up offer" }).click();
    await expect(offer(page)).toHaveCount(0);
    await expect(page.getByRole("dialog")).toHaveCount(0);
    expect(await installed(mock)).toEqual([]);
  });
});
