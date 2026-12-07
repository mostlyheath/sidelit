// The spacing scale (DESIGN.md, Layout). `spacing.test.ts` holds the stylesheet to it, and the browser suite's
// view checks hold what is drawn to it.

// Gaps, padding, and margins sit on one scale. 2 and 6 are for the inside of a control; both checks allow them everywhere.
export const SCALE = new Set([0, 2, 4, 6, 8, 12, 16, 24, 32]);

// What is not chrome, by the classes that hold it. Keep this narrow.
export const NOT_CHROME: { classes: string[]; reason: string }[] = [
  { classes: ['rich-editor', 'milkdown', 'ProseMirror', 'milkdown-host'], reason: 'the rendered Markdown page: page padding, gutters, and block margins belong to the reading text' },
  { classes: ['monaco-editor', 'source-editor'], reason: "Monaco's own content layout" },
];
