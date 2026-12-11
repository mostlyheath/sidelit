import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import type { RecoveryStatus, UpdateChannel } from "./api";
import Dialog from "./Dialog";
import Icon from "./Icon";
import { tabStep, useRoving } from "./roving";
import {
  INTERFACE_FONTS, INTERFACE_FONT_NAMES, MAX_FONT_SIZE, MIN_FONT_SIZE, THEMES, THEME_NAMES,
  themePreference, interfaceFont, type InterfaceFont, type ThemePreference,
} from "./appearance";
import { RECOVERY_LEFT_ALONE } from "./recovery";
import { SWITCHES, type Shown, type SwitchName } from "./shown";

// The Updates panel's words (SID-108). The channels' feeds are Rust's; changing one does not check for updates by
// itself.
const CHANNEL_WORDS = "Stable gets tested releases; Nightly gets a build of the latest work each day, which may have problems.";
const CHANNEL_NEWER = "The channel was chosen by a newer Sidelit, so this Sidelit left the choice alone and checks Stable.";

// The four sections along the top of the Settings window, as the macOS System Settings-era app preference
// windows draw them: an icon above a short word, the chosen one marked (SID-109).
const SECTIONS = [
  { name: "general", title: "General", icon: "system" },
  { name: "appearance", title: "Appearance", icon: "sun" },
  { name: "fonts", title: "Fonts", icon: "type" },
  { name: "updates", title: "Updates", icon: "download" },
] as const;
type SectionName = (typeof SECTIONS)[number]["name"];

// The section that is open, remembered while the app runs. It is a place the person left off, not a preference:
// nothing is written, and a restart opens General.
let remembered: SectionName = "general";

// The same preferences as the View menu, Sidelit → Notify When a Document Arrives, and Session & Recovery, in one
// window of four sections. Each control calls the setter its menu item runs (App's state, which is the one writer
// of the saved value), so a change here and a change there are the same change. Nothing here reaches an editor
// or a document.
export default function SettingsDialog({
  theme, onTheme, font, onFont, size, onSize, fullWidth, onFullWidth, caret, onCaret, shown, onShown, notify, onNotify,
  channel, channelNewer, onChannel, onUpdates, recovery, onRecovery, close,
}: {
  channel: UpdateChannel;
  // The choice a newer Sidelit saved, which this version left alone; null when the choice is this one's.
  channelNewer: number | null;
  onChannel: (channel: UpdateChannel) => void;
  // Runs Sidelit → Check for Updates…, the action table's `updates` action, which stays live behind this dialog.
  onUpdates: () => void;
  theme: ThemePreference;
  onTheme: (theme: ThemePreference) => void;
  font: InterfaceFont;
  onFont: (font: InterfaceFont) => void;
  size: number;
  onSize: (delta: number) => void;
  fullWidth: boolean;
  onFullWidth: (full: boolean) => void;
  caret: boolean;
  onCaret: (blink: boolean) => void;
  shown: Shown;
  onShown: (name: SwitchName, on: boolean) => void;
  notify: boolean;
  onNotify: (on: boolean) => void;
  recovery: RecoveryStatus;
  // Closes Settings and opens Session & Recovery, which holds the choice and its question.
  onRecovery: () => void;
  close: () => void;
}) {
  const id = useId();
  const [open, setOpen] = useState(remembered);
  const choose = (name: SectionName) => {
    remembered = name;
    setOpen(name);
  };
  // The section row is one Tab stop; the arrow keys move along it, and choosing follows focus.
  const tabs = useRef<HTMLDivElement>(null);
  useRoving(tabs, ".settings-tab", tabStep, '[aria-selected="true"]');
  // Where focus was when it opened. React removes the dialog before the browser could hand focus back, so it is done here.
  // The open section's tab takes focus once the dialog is open: left alone, the browser may choose the scrolling body.
  useEffect(() => {
    tabs.current?.querySelector<HTMLElement>('[aria-selected="true"]')?.focus();
  }, []);
  const [from] = useState(() => document.activeElement);
  useEffect(() => () => { if (from instanceof HTMLElement && from.isConnected && from !== document.body) from.focus({ preventScroll: true }); }, [from]);
  return <Dialog title="Settings" onClose={close} className="settings-dialog">
    <div className="settings-tabs" role="tablist" aria-label="Settings sections" ref={tabs}>
      {SECTIONS.map((s) => <button
        key={s.name} role="tab" className="settings-tab" id={`${id}-tab-${s.name}`}
        aria-selected={open === s.name} aria-controls={`${id}-panel-${s.name}`}
        onFocus={() => choose(s.name)}
      ><Icon type={s.icon} /><span>{s.title}</span></button>)}
    </div>
    {/* All four panels stay in the layout, the ones not open unseen, so the window keeps one size — the tallest —
        and does not jump when the person moves between sections. */}
    <div className="settings-body">
      <div role="tabpanel" className={panel(open === "general")} id={`${id}-panel-general`} aria-labelledby={`${id}-tab-general`}>
        <label className="settings-check">
          <input type="checkbox" checked={notify} onChange={(e) => onNotify(e.target.checked)} />Notify When a Document Arrives
        </label>
        <div className="settings-row">
          <span>{recovery.newer ? RECOVERY_LEFT_ALONE : recovery.enabled ? "Recovery is on." : "Recovery is off."}</span>
          <button className="standard" onClick={onRecovery}>Session &amp; Recovery…</button>
        </div>
      </div>
      <div role="tabpanel" className={panel(open === "appearance")} id={`${id}-panel-appearance`} aria-labelledby={`${id}-tab-appearance`}>
        <div className="settings-row">
          <label htmlFor={`${id}-theme`}>Theme</label>
          <select id={`${id}-theme`} className="field" value={theme} onChange={(e) => onTheme(themePreference(e.target.value))}>
            <option value="system">System</option>
            {THEMES.map((name) => <option key={name} value={name}>{THEME_NAMES[name]}</option>)}
          </select>
        </div>
        <div className="settings-row">
          <span id={`${id}-size`}>Text size</span>
          <div className="settings-stepper" role="group" aria-labelledby={`${id}-size`}>
            <button className="standard" aria-label="Decrease text size" disabled={size <= MIN_FONT_SIZE} onClick={() => onSize(-1)}>−</button>
            <output aria-label="Text size in pixels">{size}px</output>
            <button className="standard" aria-label="Increase text size" disabled={size >= MAX_FONT_SIZE} onClick={() => onSize(1)}>+</button>
          </div>
        </div>
        <div className="settings-row">
          <span id={`${id}-width`}>Reading width</span>
          <Segments labelledBy={`${id}-width`} value={fullWidth ? "full" : "capped"} onChange={(value) => onFullWidth(value === "full")}
            options={[{ value: "capped", label: "About 76 characters" }, { value: "full", label: "Full width" }]} />
        </div>
        <label className="settings-check">
          <input type="checkbox" checked={caret} onChange={(e) => onCaret(e.target.checked)} />Blinking caret
        </label>
        <Group id={`${id}-show`} title="Show">
          <div className="settings-show">
            {SWITCHES.map((s) => <label key={s.name} className="settings-check">
              <input type="checkbox" checked={shown[s.name]} onChange={(e) => onShown(s.name, e.target.checked)} />{s.label}
            </label>)}
          </div>
        </Group>
      </div>
      <div role="tabpanel" className={panel(open === "fonts")} id={`${id}-panel-fonts`} aria-labelledby={`${id}-tab-fonts`}>
        <div className="settings-row">
          <span id={`${id}-font`}>Interface font</span>
          <Segments labelledBy={`${id}-font`} value={font} onChange={(name) => onFont(interfaceFont(name))}
            options={INTERFACE_FONTS.map((name) => ({ value: name, label: INTERFACE_FONT_NAMES[name] }))} />
        </div>
      </div>
      <div role="tabpanel" className={panel(open === "updates")} id={`${id}-panel-updates`} aria-labelledby={`${id}-tab-updates`}>
        <div className="settings-row">
          <span id={`${id}-channel`}>Channel</span>
          <Segments labelledBy={`${id}-channel`} value={channel} onChange={onChannel}
            options={[{ value: "stable", label: "Stable" }, { value: "nightly", label: "Nightly" }]} />
        </div>
        <p className="settings-note">{channelNewer ? CHANNEL_NEWER : CHANNEL_WORDS}</p>
        <div className="settings-actions"><button className="standard" onClick={onUpdates}>Check for Updates…</button></div>
      </div>
    </div>
    <div className="dialog-actions"><button onClick={close}>Close</button></div>
  </Dialog>;
}

const panel = (shown: boolean) => `settings-panel${shown ? " open" : ""}`;

function Group({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return <section className="settings-group" aria-labelledby={id}>
    <h3 id={id}>{title}</h3>
    {children}
  </section>;
}

// One choice among a few, the way the machine menu draws it: a radio group of buttons.
function Segments<T extends string>({ labelledBy, value, onChange, options }: {
  labelledBy: string;
  value: T;
  onChange: (value: T) => void;
  options: { value: T; label: string }[];
}) {
  // A change from the menu moves the choice; focus inside the group follows it, so Space does not undo it.
  const group = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const active = document.activeElement;
    if (active && group.current?.contains(active) && active.getAttribute("aria-checked") !== "true") group.current.querySelector<HTMLElement>('[aria-checked="true"]')?.focus();
  }, [value]);
  // One Tab stop; the arrow keys move focus, and Space or Enter chooses.
  useRoving(group, ".settings-segment", tabStep, '[aria-checked="true"]');
  return <div className="settings-segments" role="radiogroup" aria-labelledby={labelledBy} ref={group}>
    {options.map((o) => <button key={o.value} role="radio" className="settings-segment" aria-checked={value === o.value} onClick={() => onChange(o.value)}>{o.label}</button>)}
  </div>;
}