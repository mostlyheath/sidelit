import { defaults, PaperChoices, ReadingSwitches, ReadingType, readingStyle, type ReadingPreferences } from "./scorro/Appearance";
import { memo, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import lightIcon from "../scripts/icon.svg";
import darkIcon from "../scripts/icon-dark.svg";
import { api, type RecoveryStatus, type RexPreference, type SystemFonts, type UpdateChannel } from "./api";
import Dialog from "./Dialog";
import Icon from "./Icon";
import { tabStep, useRoving } from "./roving";
import { MAX_FONT_SIZE, MIN_FONT_SIZE, MODES, LIGHT_THEMES, DARK_THEMES, THEME_NAMES, type Appearance } from "./appearance";
import { fontStack, quoteFamily, type FontChoice, type FontKey, type SavedFont } from "./fonts";
import { RECOVERY_LEFT_ALONE } from "./recovery";
import { SWITCHES, type Shown, type SwitchName } from "./shown";

// The Updates panel's words (SID-108). The channels' feeds are Rust's; changing one does not check for updates by
// itself.
const CHANNEL_WORDS = "Stable offers tested releases. Nightly includes the latest changes and may have problems.";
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

function RexSetting() {
  const id = useId();
  const [choice, setChoice] = useState<RexPreference>();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    let live = true;
    void api.rexPreference().then(value => { if (live) setChoice(value); },
      reason => { if (live) setError(String(reason)); });
    return () => { live = false; };
  }, []);
  async function change(enabled: boolean) {
    setSaving(true);
    setError("");
    try { setChoice(await api.rexPreference(enabled)); }
    catch (reason) { setError(String(reason)); }
    finally { setSaving(false); }
  }
  return <>
    <h3 className="settings-heading">Connections</h3>
    <label className="settings-check">
      <input type="checkbox" checked={choice?.enabled ?? false} disabled={!choice || saving}
        aria-describedby={id} onChange={event => void change(event.target.checked)} />Use Rex when available
    </label>
    <p className="settings-note" id={id} role={error ? "alert" : "status"}>
      {error || (choice && choice.active !== choice.enabled
        ? `Quit and reopen Sidelit to turn Rex ${choice.enabled ? "on" : "off"}. Current connections stay open.`
        : "Find machines and agent panes through Rex. SSH, Pi and Claude Code hooks work independently.")}
    </p>
  </>;
}

// App owns the preferences. Where a menu item offers the same choice, it calls the same setter.
export default function SettingsDialog({
  readingPreferences: [prefs, apply, notice], appearance, onAppearance, fonts, installed, onFontsOpen, onFont, size, onSize, fullWidth, onFullWidth, caret, onCaret, shown, onShown, notify, onNotify,
  openScorro, onOpenScorro, version, updateNotice, channel, channelNewer, onChannel, onUpdates, recovery, onRecovery, close,
}: {
  version?: string;
  updateNotice: string;
  channel: UpdateChannel;
  // The choice a newer Sidelit saved, which this version left alone; null when the choice is this one's.
  channelNewer: number | null;
  onChannel: (channel: UpdateChannel) => void;
  // Runs Sidelit → Check for Updates…, the action table's `updates` action, which stays live behind this dialog.
  onUpdates: () => void;
  readingPreferences: ReadingPreferences;
  appearance: Appearance;
  onAppearance: (change: Partial<Appearance>) => void;
  fonts: Record<FontKey, SavedFont>;
  installed?: SystemFonts;
  onFontsOpen: () => void;
  onFont: (key: FontKey, choice: FontChoice) => void;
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
  openScorro: boolean;
  onOpenScorro: (on: boolean) => void;
  recovery: RecoveryStatus;
  // Closes Settings and opens Session & Recovery, which holds the choice and its question.
  onRecovery: () => void;
  close: () => void;
}) {
  const id = useId();
  const [open, setOpen] = useState(remembered);
  const body = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => { body.current?.scrollTo(0, 0); }, [open]);
  const [compact, setCompact] = useState(() => innerWidth < 560);
  useLayoutEffect(() => {
    const pane = document.querySelector(".scorro-reader .sc-scroll") ?? document.documentElement;
    const measure = () => setCompact(pane.clientWidth < 560);
    const observer = new ResizeObserver(measure);
    observer.observe(pane);
    measure();
    return () => observer.disconnect();
  }, []);
  useEffect(() => { if (open === "fonts") onFontsOpen(); }, [open, onFontsOpen]);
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
        onClick={e => e.currentTarget.focus()}
      ><Icon type={s.icon} /><span>{s.title}</span></button>)}
    </div>
    {/* All four panels stay in the layout, the ones not open unseen, so the window keeps one size — the tallest —
        and does not jump when the person moves between sections. */}
    <div className="settings-body" ref={body}>
      <div role="tabpanel" className={panel(open === "general")} id={`${id}-panel-general`} aria-labelledby={`${id}-tab-general`}>
        <div className="settings-columns">
          <div>
            <h3 className="settings-heading">Opening documents</h3>
            <label className="settings-check">
              <input type="checkbox" checked={openScorro} onChange={(e) => onOpenScorro(e.target.checked)} />Open Markdown in Reading View
            </label>
            <label className="settings-check">
              <input type="checkbox" checked={notify} onChange={(e) => onNotify(e.target.checked)} />Notify When a Document Arrives
            </label>
            <RexSetting />
          </div>
          <div>
            <h3 className="settings-heading">While reading</h3>
            <ReadingSwitches prefs={prefs} apply={apply} history />
            <p className="settings-note">Sidelit forgets positions for remote documents when you quit.</p>
          </div>
        </div>
        <div className="settings-row settings-recovery">
          <span>{recovery.newer ? RECOVERY_LEFT_ALONE : recovery.enabled ? "Recovery is on." : "Recovery is off."}</span>
          <button className="standard" onClick={onRecovery}>Session &amp; Recovery…</button>
        </div>
      </div>
      <div role="tabpanel" className={panel(open === "appearance")} id={`${id}-panel-appearance`} aria-labelledby={`${id}-tab-appearance`}>
        <div className="settings-themes">
          <h3 className="settings-heading">Reading paper</h3>
          <PaperChoices prefs={prefs} apply={apply} />
          <h3 className="settings-heading">Editor</h3>
          <div className="settings-row">
            <span id={`${id}-mode`}>Appearance</span>
            <Segments labelledBy={`${id}-mode`} value={appearance.mode} options={MODES} onChange={mode => onAppearance({ mode })} />
          </div>
          <div className="settings-row">
            <label htmlFor={`${id}-light`}>Light theme</label>
            <select id={`${id}-light`} className="field" value={appearance.light} onChange={e => onAppearance({ light: LIGHT_THEMES[e.target.selectedIndex] })}>
              {LIGHT_THEMES.map(name => <option key={name} value={name}>{THEME_NAMES[name]}</option>)}
            </select>
          </div>
          <div className="settings-row">
            <label htmlFor={`${id}-dark`}>Dark theme</label>
            <select id={`${id}-dark`} className="field" value={appearance.dark} onChange={e => onAppearance({ dark: DARK_THEMES[e.target.selectedIndex] })}>
              {DARK_THEMES.map(name => <option key={name} value={name}>{THEME_NAMES[name]}</option>)}
            </select>
          </div>
          <div className="settings-row">
            <span id={`${id}-width`}>Editor width</span>
            <Segments labelledBy={`${id}-width`} value={fullWidth ? "full" : "capped"} onChange={(value) => onFullWidth(value === "full")}
              options={[{ value: "capped", label: "About 76 characters" }, { value: "full", label: "Full width" }]} />
          </div>
          <label className="settings-check">
            <input type="checkbox" checked={caret} onChange={(e) => onCaret(e.target.checked)} />Blinking caret
          </label>
        </div>
        <section className="settings-group" aria-labelledby={`${id}-show`}>
          <h3 className="settings-heading" id={`${id}-show`}>Show in editor</h3>
          <div className="settings-show">
            {SWITCHES.map((s) => <label key={s.name} className="settings-check">
              <input type="checkbox" checked={shown[s.name]} onChange={(e) => onShown(s.name, e.target.checked)} />{s.label}
            </label>)}
          </div>
        </section>
      </div>
      <div role="tabpanel" className={panel(open === "fonts")} id={`${id}-panel-fonts`} aria-labelledby={`${id}-tab-fonts`}>
        <div className="settings-columns settings-fonts">
          <section aria-labelledby={`${id}-reading`}>
            <h3 id={`${id}-reading`} className="settings-heading">Reading View</h3>
            <div className="scorro settings-sample" data-paper={prefs.theme} style={{ ...readingStyle(prefs), fontSize: prefs.size ?? (compact ? 18 : 20) }}>
              <span>Two waves<span>, one recording</span>.</span>
            </div>
            <ReadingType prefs={prefs} compact={compact} apply={apply} />
          </section>
          <section aria-labelledby={`${id}-editing`}>
            <h3 id={`${id}-editing`} className="settings-heading">Editor and interface</h3>
            <div className="settings-row">
              <span id={`${id}-size`}>Editor size</span>
              <div className="settings-stepper" role="group" aria-labelledby={`${id}-size`}>
                <button className="standard" aria-label="Decrease text size" disabled={size <= MIN_FONT_SIZE} onClick={() => onSize(-1)}>−</button>
                <output aria-label="Text size in pixels">{size}px</output>
                <button className="standard" aria-label="Increase text size" disabled={size >= MAX_FONT_SIZE} onClick={() => onSize(1)}>+</button>
              </div>
            </div>
            <FontSelect label="Editor font" name="readingFont" font={fonts.readingFont} families={installed?.families} onFont={onFont} />
            <FontSelect label="Code font" name="codeFont" font={fonts.codeFont} families={installed?.fixed} onFont={onFont} />
            <FontSelect label="Interface font" name="uiFont" font={fonts.uiFont} families={installed?.families} onFont={onFont} />
            <p className="settings-note">Exported pages and printing use Sidelit's own fonts.</p>
          </section>
        </div>
      </div>
      <div role="tabpanel" className={panel(open === "updates")} id={`${id}-panel-updates`} aria-labelledby={`${id}-tab-updates`}>
        <div className="settings-updates">
          <img src={prefs.theme === "deep" || prefs.theme === "dusk" ? darkIcon : lightIcon} alt="" width="48" height="48" />
          <h3 className="settings-heading">Sidelit{version && ` ${version}`}</h3>
          <div className="settings-row">
            <span id={`${id}-channel`}>Channel</span>
            <Segments labelledBy={`${id}-channel`} value={channel} onChange={onChannel}
              options={[{ value: "stable", label: "Stable" }, { value: "nightly", label: "Nightly" }]} />
          </div>
          <p className="settings-note">{channelNewer ? CHANNEL_NEWER : CHANNEL_WORDS}</p>
          <button className="standard" onClick={onUpdates}>Check for Updates…</button>
          <p className="settings-note" role="status">{updateNotice}</p>
        </div>
      </div>
    </div>
    <div className="dialog-actions">
      {open === "fonts" && <button className="settings-reset" onClick={() => apply({
        ...defaults, theme: prefs.theme, progress: prefs.progress, margins: prefs.margins, resume: prefs.resume,
      })}>Reset reading type</button>}
      {open !== "updates" && notice && <span className="settings-note" role="status">{notice}</span>}
      {open === "appearance" && appearance.newer && <span className="settings-note">A newer Sidelit saved Appearance. Changes last until you quit.</span>}
      <button onClick={close}>Close</button>
    </div>
  </Dialog>;
}

const panel = (shown: boolean) => `settings-panel${shown ? " open" : ""}`;

// Each list can hold up to 2,000 families. Keep the options through unrelated window updates.
const FontSelect = memo(function FontSelect({ name, label, font, families, onFont }: {
  name: FontKey;
  label: string;
  font: SavedFont;
  families?: string[];
  onFont: (key: FontKey, choice: FontChoice) => void;
}) {
  const id = useId();
  const code = name === "codeFont";
  const { choice } = font;
  const missing = typeof choice === "object" && families && !families.includes(choice.family);
  const value = typeof choice === "string" ? choice : `family:${choice.family}`;
  const note = font.newer ? "A newer Sidelit saved this choice. Changes last until you quit."
    : missing ? `${choice.family} is not installed, so Sidelit's font is used.` : undefined;
  return <div className="settings-font">
    <div className="settings-row">
      <label htmlFor={id}>{label}</label>
      <select id={id} className="field" value={value} aria-describedby={note ? `${id}-note` : undefined}
        onChange={e => {
          const next = e.target.value;
          onFont(name, next === "sidelit" || next === "system" ? next : { family: next.slice("family:".length) });
        }}>
        <option value="sidelit" style={{ fontFamily: fontStack("sidelit", undefined, code) }}>
          {code ? "Sidelit (Inconsolata)" : "Sidelit (IBM Plex Sans)"}
        </option>
        <option value="system" style={{ fontFamily: fontStack("system", undefined, code) }}>
          {code ? "System (SF Mono)" : "System (San Francisco)"}
        </option>
        {missing && <option value={value} disabled>{`${choice.family} (not installed)`}</option>}
        {typeof choice === "object" && !families && <option value={value}>{choice.family}</option>}
        {!!families?.length && <hr />}
        {families?.map(family => <option key={family} value={`family:${family}`} style={{ fontFamily: quoteFamily(family) }}>{family}</option>)}
      </select>
    </div>
    {note && <p id={`${id}-note`} className="settings-note">{note}</p>}
  </div>;
});

// One choice among a few, the way the machine menu draws it: a radio group of buttons.
function Segments<T extends string>({ labelledBy, value, onChange, options }: {
  labelledBy: string;
  value: T;
  onChange: (value: T) => void;
  options: readonly { value: T; label: string }[];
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
