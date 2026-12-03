import Dialog from "./Dialog";
import { COMMANDS, glyphs, words } from "./shortcuts";

const GROUPS = ["Sidelit", "File", "Edit", "View", "Tools", "Help"];

// Every key, read from the same table the key handler and the native menu use.
export default function ShortcutsDialog({ close }: { close: () => void }) {
  const keyed = COMMANDS.filter((command) => command.keys.length);
  const sections = [
    ...GROUPS.map((group) => ({ title: group, rows: keyed.filter((command) => command.menu === group || command.menu.startsWith(group + " →")) })),
    { title: "In an editor or a request", rows: keyed.filter((command) => !command.menu) },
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
    <div className="dialog-actions"><button onClick={close}>Close</button></div>
  </Dialog>;
}
