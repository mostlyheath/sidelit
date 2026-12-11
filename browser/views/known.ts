// Real violations the view checks find in the app today. Each is to fix, or says why it stays. The suite fails
// on a finding that is not here, and on an entry here that no longer occurs in a view and setting it names, so
// this list cannot rot. Add to it only what is true of the app, never to quiet a check that measures wrong.
// Two exemptions are named in the checks themselves instead of here (SID-85): the welcome page's terminal hint
// (check 9, `.cli-hint`) and a text caret's blink (check 11, probe's `caret`), so the suite still fails on any
// other extra block or motion.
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
  // Slow
  {
    check: "slow", element: 'dialog.prompt.tool-dialog p.search-status "Checks this document as it is no"', measured: ARRIVED,
    views: ["Check Links"],
    reason: "The note under the list moves down when links that need attention arrive. Keeping an empty list's room would leave a blank box when every link works.",
  },
  {
    check: "slow", element: 'dialog.prompt.tool-dialog div.dialog-actions "Close"', measured: ARRIVED,
    views: ["Check Links"],
    reason: "Close moves down with the note.",
  },
  // Left alone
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
