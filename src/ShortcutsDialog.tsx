import Dialog from "./Dialog";
import { MAX_FONT_SIZE, MIN_FONT_SIZE } from "./appearance";
import { COMMANDS, glyphs, words } from "./shortcuts";

const GROUPS = ["Sidelit", "File", "Edit", "View", "Tools", "Help"];

/** Keys that work only once another machine is in use: someone with one Mac is not shown them. */
const MACHINE_KEYS = new Set(["machines"]);

// Every key, read from the same table the key handler and the native menu use.
export default function ShortcutsDialog({ close, machines }: { close: () => void; machines: boolean }) {
  const keyed = COMMANDS.filter((command) => command.keys.length);
  const sections = [
    ...GROUPS.map((group) => ({ title: group, rows: keyed.filter((command) => command.menu === group || command.menu.startsWith(group + " →")) })),
    { title: "In an editor or a request", rows: keyed.filter((command) => !command.menu && !MACHINE_KEYS.has(command.id)) },
    { title: "With another machine", rows: machines ? keyed.filter((command) => MACHINE_KEYS.has(command.id)) : [] },
  ].filter((section) => section.rows.length);
  return <Dialog title="Keyboard shortcuts" onClose={close} className="shortcuts-dialog">
    <div className="shortcut-sections" tabIndex={0} role="region" aria-label="Shortcuts by menu">
      {sections.map((section) => <section key={section.title} aria-label={section.title}>
        <h3>{section.title}</h3>
        <dl>
          {section.rows.map((command) => <div key={command.id} className="shortcut-row">
            <dt>{command.label}{command.where ? <span className="shortcut-where"> · {command.where}</span> : null}</dt>
            <dd>{command.keys.map((key) => <kbd key={words(key)} title={words(key)}>{glyphs(key)}</kbd>)}</dd>
          </div>)}
        </dl>
      </section>)}
    </div>
    <p className="dialog-note">Text size runs from {MIN_FONT_SIZE} to {MAX_FONT_SIZE} px; Increase or Decrease is greyed out in the View menu at the limit. A tab closes with Delete or Backspace when it has focus.</p>
    <div className="dialog-actions"><button autoFocus onClick={close}>Close</button></div>
  </Dialog>;
}
