// Every action that has a menu item or a key, in one table. The key handler in App.tsx, the native menu's
// accelerators (src-tauri/src/menu.rs), the Help dialog, and docs/shortcuts.md are all read from or checked
// against it by tests/shortcuts.test.tsx, so they cannot drift.
import { SWITCHES, switchId } from "./shown";
import { INTERFACE_FONTS, INTERFACE_FONT_NAMES, MODES, LIGHT_THEMES, DARK_THEMES, THEME_NAMES } from "./appearance";

export interface Key {
  key: string;
  cmd?: boolean;
  shift?: boolean;
  alt?: boolean;
  // Control together with Command, for bindings that must not collide with an editor's own.
  ctrl?: boolean;
  // Control alone, without Command, as Plait's machine key is. `cmd` reads Control as Command (Ctrl-1 is Read).
  control?: boolean;
  // Other values of `event.key` that count as this key (Shift-= types a plus).
  also?: string[];
  // Shift may be down or not.
  anyShift?: boolean;
}

export interface Command {
  id: string;
  label: string;
  // The native menu it is in, written as the person reads it. Empty for a key that has no menu item.
  menu: string;
  // The first key is the one the native menu shows; the rest are second bindings.
  keys: Key[];
  // Still works while a request or Notes panel is open.
  composing?: boolean;
  // Depends on the page; when it does not apply the key is left to the editor.
  soft?: boolean;
  // A key a preview frame passes up, by its letter.
  frame?: boolean;
  // Where the key works when it is not the whole app.
  where?: string;
}

const cmd = (key: string, more: Partial<Key> = {}): Key => ({ key, cmd: true, ...more });
const plain = (key: string, more: Partial<Key> = {}): Key => ({ key, ...more });
const c = (id: string, label: string, menu: string, keys: Key[] = [], more: Partial<Command> = {}): Command => ({ id, label, menu, keys, ...more });
const arrows = (key: string, alt = false): Key => cmd(key, { ctrl: true, alt });

export const COMMANDS: Command[] = [
  c("settings", "Settings…", "Sidelit", [cmd(",")]),
  c("updates", "Check for Updates…", "Sidelit"),
  c("command-line", "Install Command Line Tool…", "Sidelit"),
  // A preference, not a dialog: it works while a request or Notes panel is open.
  c("notify", "Notify When a Document Arrives", "Sidelit", [], { composing: true }),
  c("quit", "Quit Sidelit", "Sidelit", [cmd("q")]),

  c("new", "New File…", "File", [cmd("n")]),
  c("open", "Open File…", "File", [cmd("o")]),
  c("folder", "Open Folder…", "File", [cmd("o", { shift: true })]),
  c("remote", "Open on Another Machine…", "File"),
  c("clipboard", "Read Markdown from Clipboard", "File"),
  c("quick", "Quick Open…", "File", [cmd("p")]),
  c("save", "Save", "File", [cmd("s")]),
  c("save-as", "Save As…", "File", [cmd("s", { shift: true })]),
  c("close", "Close Tab", "File", [cmd("w")]),
  c("session", "Session & Recovery…", "File"),
  c("export-html", "Export as HTML…", "File"),
  c("print", "Print…", "File", [cmd("p", { shift: true })]),

  c("undo", "Undo", "Edit", [cmd("z")], { composing: true }),
  c("redo", "Redo", "Edit", [cmd("z", { shift: true })], { composing: true }),

  c("palette", "Command Palette…", "View", [cmd("k")], { composing: true, frame: true }),
  c("sidebar", "Show Sidebar", "View", [cmd("e", { shift: true })], { composing: true, frame: true }),
  c("mode-read", "Read", "View", [cmd("1")]),
  c("mode-edit", "Edit", "View", [cmd("2")]),
  c("mode-source", "Source", "View", [cmd("3")]),
  c("mode-toggle", "Switch Between Read and Source", "View", [cmd("\\")]),
  c("scorro", "Open Reading View", "View"),
  c("find", "Find in Document…", "View", [cmd("f")], { soft: true }),
  c("find-next", "Find Next", "View", [cmd("g")], { soft: true }),
  c("find-prev", "Find Previous", "View", [cmd("g", { shift: true })], { soft: true }),
  ...MODES.map(({ value, label }) => c(`appearance-${value}`, label, "View → Appearance")),
  ...LIGHT_THEMES.map((name) => c(`theme-${name}`, THEME_NAMES[name], "View → Appearance → Light Theme")),
  ...DARK_THEMES.map((name) => c(`theme-${name}`, THEME_NAMES[name], "View → Appearance → Dark Theme")),
  c("size-up", "Increase", "View → Text Size", [cmd("=", { also: ["+"], anyShift: true })]),
  c("size-down", "Decrease", "View → Text Size", [cmd("-", { also: ["_"], anyShift: true })]),
  c("size-reset", "Reset to 16px", "View → Text Size", [cmd("0")]),
  ...INTERFACE_FONTS.map((name) => c(`font-${name}`, INTERFACE_FONT_NAMES[name], "View → Interface Font")),
  c("full-width", "Full Width", "View"),
  c("refresh", "Refresh Preview", "View", [cmd("r", { shift: true })], { composing: true, frame: true }),
  // Preferences about what is drawn: they work while a request or Notes panel is open, like the sidebar.
  ...SWITCHES.map((s) => c(switchId(s.name), s.label, "View → Show", [], { composing: true })),

  c("back", "Back", "Go", [arrows("ArrowLeft")]),
  c("forward", "Forward", "Go", [arrows("ArrowRight")]),

  c("search", "Search in Files…", "Tools", [cmd("f", { shift: true })], { composing: true, frame: true }),
  c("compare", "Compare with Commit…", "Tools"),
  c("links", "Check Links…", "Tools"),
  c("inspect", "Inspect Element", "Tools", [cmd("i", { shift: true })], { composing: true, frame: true }),
  c("request", "Request…", "Tools", [cmd("a", { shift: true })], { composing: true, frame: true }),
  c("notes", "Notes", "Tools"),
  c("clear-history", "Clear Request History…", "Tools"),
  c("server", "Dev Server…", "Tools"),
  c("change-next", "Next Change", "Tools", [plain("F8"), arrows("ArrowDown")], { soft: true }),
  c("change-prev", "Previous Change", "Tools", [plain("F8", { shift: true }), arrows("ArrowUp")], { soft: true }),
  c("stop-next", "Next Walkthrough Stop", "Tools", [plain("F9"), arrows("ArrowRight", true)], { soft: true }),
  c("stop-prev", "Previous Walkthrough Stop", "Tools", [plain("F9", { shift: true }), arrows("ArrowLeft", true)], { soft: true }),
  c("agents", "Set Up Agents…", "Tools"),

  c("shortcuts", "Keyboard Shortcuts", "Help"),
  // Copies text only; it works while a request or Notes is open.
  c("diagnostics", "Copy Diagnostics", "Help", [], { composing: true }),

  // Selection actions are also in the palette. They have no native menu item.
  c("show-me", "Show me…", ""),
  c("use-evidence", "Use as evidence", ""),

  // Keys that belong to an editor or a panel and have no menu item.
  c("send", "Send the request", "", [cmd("Enter")], { where: "In a request" }),
  c("target", "Choose where the request goes", "", [cmd("t", { shift: true })], { where: "In a request" }),
  c("dismiss", "Cancel Show me, dismiss inspection or a selection, hide the request, or close Find", "", [plain("Escape")]),
  c("tab-close", "Close the focused tab (Backspace too)", "", [plain("Delete")], { where: "On a tab" }),
  c("bold", "Bold", "", [cmd("b")], { where: "In rendered text" }),
  c("italic", "Italic", "", [cmd("i")], { where: "In rendered text" }),
  c("edit-link", "Add or edit a link", "", [cmd("k")], { where: "With text selected in Edit" }),
  c("find-source", "Find in Source", "", [cmd("f")], { where: "In Source" }),
  c("replace-source", "Replace in Source", "", [{ key: "f", cmd: true, alt: true }], { where: "In Source" }),
  // No menu item, so someone with one Mac sees nothing of other machines; the key handler takes it while the switcher is drawn.
  c("machines", "Open the machine menu", "", [{ key: "m", control: true }], { where: "Once another machine is in use" }),
];

export const BY_ID = new Map(COMMANDS.map((command) => [command.id, command]));

/** Commands a native menu item carries. */
export const NATIVE = COMMANDS.filter((command) => command.menu);

/** Commands the app's key handler acts on. The rest belong to an editor or a panel. */
export const HANDLED = COMMANDS.filter((command) => command.menu && command.keys.length);

/** The letter a preview frame sends for each command it passes up (with Command, and Shift except for the palette's K). */
export const FRAME_KEYS: Record<string, string> = Object.fromEntries(
  COMMANDS.filter((command) => command.frame).map((command) => [command.keys[0].key, command.id]),
);

export function matches(key: Key, event: Pick<KeyboardEvent, "key" | "metaKey" | "ctrlKey" | "altKey" | "shiftKey">): boolean {
  if (key.control) { if (!event.ctrlKey || event.metaKey) return false; }
  else {
    const primary = key.ctrl ? event.metaKey && event.ctrlKey : event.metaKey || event.ctrlKey;
    if (!!key.cmd !== primary) return false;
  }
  if (!!key.alt !== event.altKey) return false;
  if (!key.anyShift && !!key.shift !== event.shiftKey) return false;
  const pressed = event.key.toLowerCase();
  return pressed === key.key.toLowerCase() || !!key.also?.includes(event.key);
}

/** The command a key press asks for, among those the app handles. */
export function commandFor(event: Parameters<typeof matches>[1]): Command | undefined {
  return HANDLED.find((command) => command.keys.some((key) => matches(key, event)));
}

const GLYPH: Record<string, string> = { ArrowUp: "↑", ArrowDown: "↓", ArrowLeft: "←", ArrowRight: "→", Enter: "↩", Escape: "Esc" };

type Desktop = "darwin" | "windows" | "linux";
const target = import.meta.env.SIDELIT_PLATFORM;
const desktop: Desktop = target === "windows" || target === "linux" ? target : "darwin";

/** Format the existing binding without changing editor or menu dispatch. */
export function glyphs(key: Key, platform: Desktop = desktop): string {
  if (platform !== "darwin") {
    const meta = platform === "windows" ? "Win" : "Super";
    const mods = [key.cmd || key.control ? "Ctrl" : "", key.ctrl ? meta : "",
      key.alt ? "Alt" : "", key.shift ? "Shift" : ""];
    const label = key.key === "Escape" ? "Esc" : key.key.length === 1 ? key.key.toUpperCase() : key.key.replace(/^Arrow/, "");
    return [...mods.filter(Boolean), label].join("+");
  }
  const mods = (key.ctrl || key.control ? "⌃" : "") + (key.alt ? "⌥" : "") + (key.shift ? "⇧" : "") + (key.cmd ? "⌘" : "");
  return mods + (GLYPH[key.key] ?? key.key.toUpperCase());
}

const NAME: Record<string, string> = { Escape: "Esc", "=": "Plus", "-": "Minus", "\\": "Backslash", ArrowUp: "Up", ArrowDown: "Down", ArrowLeft: "Left", ArrowRight: "Right" };

/** The key as the user guide writes it: Cmd/Ctrl+Shift+F. */
export function words(key: Key): string {
  const parts = [key.cmd && key.ctrl ? "Cmd+Ctrl" : key.cmd ? "Cmd/Ctrl" : key.control ? "Control" : "", key.alt ? "Alt" : "", key.shift ? "Shift" : ""].filter(Boolean);
  parts.push(NAME[key.key] ?? (key.key.length === 1 ? key.key.toUpperCase() : key.key));
  return parts.join("+");
}

/** The native menu's accelerator string for a key (the first key of a command). */
export function accelerator(key: Key): string {
  const parts = [key.cmd && key.ctrl ? "Cmd+Ctrl" : key.cmd ? "CmdOrCtrl" : "", key.alt ? "Alt" : "", key.shift ? "Shift" : ""].filter(Boolean);
  parts.push(NAME[key.key] && key.key.length > 1 ? key.key.replace("Arrow", "") : key.key.length === 1 ? key.key.toUpperCase() : key.key);
  return parts.join("+");
}

/** What a button's hover text says of its key: " (⇧⌘F)", or nothing. */
export function hint(id: string): string {
  const key = BY_ID.get(id)?.keys[0];
  return key ? ` (${glyphs(key)})` : "";
}
