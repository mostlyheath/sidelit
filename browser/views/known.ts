// Real violations the view checks find in the app today. Each is to fix, or says why it stays. The suite fails
// on a finding that is not here, and on an entry here that no longer occurs in a view and setting it names, so
// this list cannot rot. Add to it only what is true of the app, never to quiet a check that measures wrong.
import type { CheckName, Finding } from "./checks";

export interface Known {
  check: CheckName;
  /** The element as the finding names it. */
  element: string;
  /** What was measured, exactly or as a pattern. */
  measured: string | RegExp;
  /** The views it occurs in. */
  views: string[];
  /** The settings it occurs in, by name; all of them when left out. */
  settings?: string[];
  reason: string;
}

const ARRIVED = /^moved from \d+,\d+ \d+ wide to \d+,\d+ \d+ wide when the content arrived$/;

export const KNOWN: Known[] = [
  // Gaps
  {
    check: "gap", element: 'dialog.prompt p "Your unsaved changes will be los"', measured: /^margin-(top|bottom) 13\.5px$/,
    views: ["close with unsaved changes"],
    reason: "A dialog's paragraph keeps the browser's 1em margin; nothing in style.css sets it.",
  },
  {
    check: "gap", element: 'dialog.prompt.session-dialog p "Recovery is off. Turn it on and "', measured: /^margin-(top|bottom) 13\.5px$/,
    views: ["Session & Recovery"],
    reason: "As in the close prompt: the browser's 1em paragraph margin.",
  },
  {
    check: "gap", element: 'dialog.prompt.server-dialog p "Show a page from a development s"', measured: /^margin-(top|bottom) 13\.5px$/,
    views: ["Dev Server"],
    reason: "As in the close prompt: the browser's 1em paragraph margin.",
  },
  {
    check: "gap", element: "div.preview-actions label input[type=checkbox]", measured: /^margin-(top|right|bottom) 3px$/,
    views: ["HTML preview"],
    reason: "The browser's 3px checkbox margin; style.css does not reset it. WebKit's is different, so the Mac may differ.",
  },
  {
    check: "gap", element: 'label.review-note-choice input[type=checkbox] "Select note #"', measured: /^margin-(top|right|bottom) 3px$/,
    views: ["Notes", "Notes, all shown"],
    reason: "The browser's 3px checkbox margin, as in the preview's Details.",
  },
  {
    check: "gap", element: 'ul.tree-list button.tree-row "guide.md"', measured: "padding-left 28px",
    views: ["sidebar Files"],
    reason: "Tree indent is 12px plus 16px a level, set inline in Sidebar.tsx; a nested row lands off the scale.",
  },
  // Empty
  {
    check: "empty", element: "main.main", measured: /^3 text blocks: /,
    views: ["welcome"],
    reason: "Welcome says its sentence, then a label and a command line for opening from the terminal.",
  },
  // Slow
  {
    check: "slow", element: "div.app dialog.prompt.quick-open", measured: ARRIVED,
    views: ["Quick Open", "Search in Files"],
    reason: "The dialog is centred in the window, so it moves up when results make it taller.",
  },
  {
    check: "slow", element: 'dialog.prompt.quick-open div.dialog-actions "Close"', measured: ARRIVED,
    views: ["Quick Open", "Search in Files"],
    reason: "Close sits below the results, so it moves down as they arrive.",
  },
  {
    check: "slow", element: "div.app dialog.prompt.tool-dialog", measured: ARRIVED,
    views: ["Check Links"],
    reason: "Centred like Quick Open, it moves when the list of links that need attention arrives.",
  },
  {
    check: "slow", element: 'dialog.prompt.tool-dialog p.search-status "Checks this document as it is no"', measured: ARRIVED,
    views: ["Check Links"],
    reason: "The note under the list moves down when the list arrives.",
  },
  {
    check: "slow", element: 'dialog.prompt.tool-dialog div.dialog-actions "Close"', measured: ARRIVED,
    views: ["Check Links"],
    reason: "Close moves down with the note.",
  },
  {
    check: "slow", element: "div.feedback-delivery div.feedback-footer", measured: ARRIVED,
    views: ["composer, whole document"],
    reason: "The footer moves 5px when the Pi sessions arrive and the session control above it changes height.",
  },
  // Left alone
  {
    check: "idle", element: "div.ProseMirror.virtual-cursor-enabled div.prosemirror-virtual-cursor.prosemirror-virtual-cursor-animation",
    measured: "prosemirror-virtual-cursor-blink repeats forever",
    views: ["changed on disk"],
    reason: "The rich editor has focus here, and its drawn caret blinks for as long as it does. Whether a caret counts as motion is for a person to say.",
  },
];

const matches = (k: Known, f: Finding) =>
  k.check === f.check && k.element === f.element && (typeof k.measured === "string" ? k.measured === f.measured : k.measured.test(f.measured));

/** What a run of `checks` in one view and setting found that the list does not have, and what the list has that it did not find. */
export function compareToKnown(findings: Finding[], view: string, setting: string, checks: CheckName[], known = KNOWN) {
  const expected = known.filter((k) => checks.includes(k.check) && k.views.includes(view) && (!k.settings || k.settings.includes(setting)));
  return {
    unexpected: findings.filter((f) => !expected.some((k) => matches(k, f))),
    gone: expected.filter((k) => !findings.some((f) => matches(k, f))),
  };
}
