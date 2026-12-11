import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import type { RecoveryStatus, UpdateChannel } from "./api";
import Dialog from "./Dialog";
import { tabStep, useRoving } from "./roving";
import {
  INTERFACE_FONTS, INTERFACE_FONT_NAMES, MAX_FONT_SIZE, MIN_FONT_SIZE, THEMES, THEME_NAMES,
  themePreference, interfaceFont, type InterfaceFont, type ThemePreference,
} from "./appearance";
import { RECOVERY_LEFT_ALONE } from "./recovery";
import { SWITCHES, type Shown, type SwitchName } from "./shown";

// The Updates group's words (SID-108). The channels' feeds are Rust's; changing one does not check for updates by
// itself.
const CHANNEL_WORDS = "Stable gets tested releases; Nightly gets a build of the latest work each day, which may have problems.";
const CHANNEL_NEWER = "The channel was chosen by a newer Sidelit, so this Sidelit left the choice alone and checks Stable.";

// The same preferences as the View menu, Sidelit → Notify When a Document Arrives, and Session & Recovery, in one
// place. Each control calls the setter its menu item runs (App's state, which is the one writer of the saved value),
// so a change here and a change there are the same change. Nothing here reaches an editor or a document.
export default function SettingsDialog({
  theme, onTheme, font, onFont, size, onSize, fullWidth, onFullWidth, shown, onShown, notify, onNotify,
  channel, channelNewer, onChannel, recovery, onRecovery, close,
}: {
  channel: UpdateChannel;
  // The choice a newer Sidelit saved, which this version left alone; null when the choice is this one's.
  channelNewer: number | null;
  onChannel: (channel: UpdateChannel) => void;
  theme: ThemePreference;
  onTheme: (theme: ThemePreference) => void;
  font: InterfaceFont;
  onFont: (font: InterfaceFont) => void;
  size: number;
  onSize: (delta: number) => void;
  fullWidth: boolean;
  onFullWidth: (full: boolean) => void;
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
  // Where focus was when it opened. React removes the dialog before the browser could hand focus back, so it is done here.
  // The first control takes focus once the dialog is open: left alone, the browser may choose the scrolling body.
  const first = useRef<HTMLSelectElement>(null);
  useEffect(() => { first.current?.focus(); }, []);
  const [from] = useState(() => document.activeElement);
  useEffect(() => () => { if (from instanceof HTMLElement && from.isConnected && from !== document.body) from.focus({ preventScroll: true }); }, [from]);
  return <Dialog title="Settings" onClose={close} className="settings-dialog">
    <div className="settings-body">
      <Group id={`${id}-appearance`} title="Appearance">
        <div className="settings-row">
          <label htmlFor={`${id}-theme`}>Theme</label>
          <select id={`${id}-theme`} className="field" ref={first} value={theme} onChange={(e) => onTheme(themePreference(e.target.value))}>
            <option value="system">System</option>
            {THEMES.map((name) => <option key={name} value={name}>{THEME_NAMES[name]}</option>)}
          </select>
        </div>
        <div className="settings-row">
          <span id={`${id}-font`}>Interface font</span>
          <Segments labelledBy={`${id}-font`} value={font} onChange={(name) => onFont(interfaceFont(name))}
            options={INTERFACE_FONTS.map((name) => ({ value: name, label: INTERFACE_FONT_NAMES[name] }))} />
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
      </Group>
      <Group id={`${id}-show`} title="Show">
        {SWITCHES.map((s) => <label key={s.name} className="settings-check">
          <input type="checkbox" checked={shown[s.name]} onChange={(e) => onShown(s.name, e.target.checked)} />{s.label}
        </label>)}
      </Group>
      <Group id={`${id}-arrivals`} title="Arrivals">
        <label className="settings-check">
          <input type="checkbox" checked={notify} onChange={(e) => onNotify(e.target.checked)} />Notify When a Document Arrives
        </label>
      </Group>
      <Group id={`${id}-updates`} title="Updates">
        <div className="settings-row">
          <span id={`${id}-channel`}>Channel</span>
          <Segments labelledBy={`${id}-channel`} value={channel} onChange={onChannel}
            options={[{ value: "stable", label: "Stable" }, { value: "nightly", label: "Nightly" }]} />
        </div>
        <p className="settings-note">{channelNewer ? CHANNEL_NEWER : CHANNEL_WORDS}</p>
      </Group>
      <Group id={`${id}-recovery`} title="Recovery">
        <div className="settings-row">
          <span>{recovery.newer ? RECOVERY_LEFT_ALONE : recovery.enabled ? "Recovery is on." : "Recovery is off."}</span>
          <button className="standard" onClick={onRecovery}>Session &amp; Recovery…</button>
        </div>
      </Group>
    </div>
    <div className="dialog-actions"><button onClick={close}>Close</button></div>
  </Dialog>;
}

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
