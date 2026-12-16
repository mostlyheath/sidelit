---
name: Sidelit
description: A visual work surface beside Rex.
colors:
  accent: "#74cde2"
  paper: "#171a24"
  chrome: "#11131b"
  panel: "#1f2330"
  hover: "#ffffff0a"
  rule: "#252a38"
  strong: "#e9ecf4"
  text: "#c6ccda"
  muted: "#9099b1"
  hint: "#7a8297"
  faint: "#545c73"
  raised: "#272c3b"
  line: "#363d52"
  selected: "#464d66"
  row-selected: "#3a3e4d"
  warning: "#3c3937"
  error: "#f38a7f"
  syntax-keyword: "#ec8ac7"
  syntax-string: "#70d689"
  syntax-number: "#eec96e"
  syntax-function: "#8994e5"
  syntax-variable: "#c6ccda"
  syntax-type: "#74cde2"
  light-accent: "#126171"
  light-paper: "#f4f5fb"
  light-chrome: "#eaedf6"
  light-panel: "#fbfbfe"
  light-hover: "#1b20340a"
  light-rule: "#dfe3ee"
  light-strong: "#1b2034"
  light-text: "#242a3e"
  light-muted: "#4d5973"
  light-hint: "#616c84"
  light-faint: "#a3aac0"
  light-raised: "#ffffff"
  light-line: "#cbd1e2"
  light-selected: "#d5dcee"
  light-row-selected: "#cacfdd"
  light-warning: "#f3ecdc"
  light-error: "#a4392c"
  light-syntax-keyword: "#852261"
  light-syntax-string: "#124428"
  light-syntax-number: "#76510b"
  light-syntax-function: "#2a276e"
  light-syntax-variable: "#242a3e"
  light-syntax-type: "#126171"
typography:
  title:
    fontFamily: '"IBM Plex Sans Variable", sans-serif'
    fontSize: "14px"
    fontWeight: 600
  row:
    fontFamily: '"IBM Plex Sans Variable", sans-serif'
    fontSize: "13.5px"
  label:
    fontFamily: '"IBM Plex Sans Variable", sans-serif'
    fontSize: "12px"
    fontWeight: 500
  status:
    fontFamily: '"IBM Plex Sans Variable", sans-serif'
    fontSize: "11px"
  body:
    fontFamily: '"IBM Plex Sans Variable", sans-serif'
    fontSize: "16px"
    lineHeight: 1.5
  code:
    fontFamily: '"Inconsolata Variable", monospace'
    fontSize: "16px"
    lineHeight: 1.5
  heading-1:
    fontFamily: '"IBM Plex Sans Variable", sans-serif'
    fontSize: "2em"
    fontWeight: 650
    lineHeight: 1.2
    letterSpacing: "-0.025em"
  heading-2:
    fontFamily: '"IBM Plex Sans Variable", sans-serif'
    fontSize: "1.4375em"
    fontWeight: 600
    lineHeight: 1.35
    letterSpacing: "-0.015em"
  heading-3:
    fontFamily: '"IBM Plex Sans Variable", sans-serif'
    fontSize: "1.125em"
    fontWeight: 600
    lineHeight: 1.4
rounded:
  chip: "6px"
  control: "7px"
  surface: "12px"
  palette: "14px"
spacing:
  space-1: "4px"
  space-2: "8px"
  space-3: "12px"
  space-4: "16px"
  space-5: "24px"
  space-6: "32px"
components:
  button-primary:
    backgroundColor: "{colors.strong}"
    textColor: "{colors.paper}"
    rounded: "{rounded.control}"
    height: "28px"
    padding: "6px 12px"
  button-standard:
    backgroundColor: "{colors.raised}"
    textColor: "{colors.text}"
    rounded: "{rounded.control}"
    height: "28px"
    padding: "6px 12px"
  button-quiet:
    textColor: "{colors.muted}"
    rounded: "{rounded.control}"
    height: "28px"
    padding: "6px 12px"
  tab-active:
    backgroundColor: "{colors.row-selected}"
    textColor: "{colors.strong}"
    rounded: "{rounded.control}"
  mode-switch:
    backgroundColor: "{colors.panel}"
    rounded: "{rounded.control}"
    padding: "2px"
  field:
    backgroundColor: "{colors.paper}"
    textColor: "{colors.text}"
    rounded: "{rounded.control}"
    height: "28px"
    padding: "4px 8px"
  mdx-badge:
    padding: "2px 6px"
  mdx-card:
    padding: "12px 16px"
---

# Design System: Sidelit

## Overview

**Creative North Star: "A visual work surface beside Rex"**

Sidelit keeps the Rex-inspired structure: blue-charcoal layers, quiet outline icons, soft tabs, and inset panes. In the Fold themes the Fold icon supplies the warm amber and burnt-orange accents. These are Sidelit colors, not official Rex tokens. No Rex logos, proprietary fonts, or artwork are copied.

The interface stays compact around the document. Preserve the folder tree, tabs, Read, Edit, and Source modes, explicit saves, and contextual feedback to Pi. Stillwater Deep is the new-install default; a saved theme stays as it was. HTML and development-server pages retain their own visual identity.

**Key Characteristics:**

- Tonal layers and restrained borders keep the document prominent.
- In the Fold themes, warm amber and burnt orange distinguish intentional actions, focus, inspection, and unsaved state. In the Stillwater themes, which are the default, the primary button is neutral, frost is focus and links, and sand marks what waits for the person.
- Bundled prose and monospace fonts support offline reading and editing.

Source of truth: `src/style.css`, `src/App.tsx`, `src/Rich.tsx`, `src/SelectionActions.tsx`, `src/FeedbackComposer.tsx`, and the isolated stylesheet in `src/preview-html.ts`. Existing packaged captures are in `test-results/polish/rex/` (1180×790, 720×630, and minimum 720×480), with `test-results/companion-mdx.png` and `companion-mdx-light.png` for standalone MDX. These are reference artifacts, not a claim of new testing in this documentation pass.

## How to read this page

Sidelit and [Plait](https://github.com/mostlyheath/plait) share one design language, kept in [Stillwater for apps](https://github.com/mostlyheath/stillwater/blob/main/APPS.md). This page follows **version 4** of it. Version 2 added whole borders, one meaning for each effect, the spacing scale, lining up by eye, empty and waiting views, and the list for checking a view. Version 3 added the still frost dot for the parts of a task. Version 4 named the margin mark beside a changed passage, set field outlines at 3:1, and put the original Stillwater theme on two grounds. The shared rules for drawing, color roles, contrast bands, button kinds, marks, and words live there; change them there first. This page holds what is Sidelit's alone, [Where Sidelit differs](#where-sidelit-differs) lists where it is not yet in step, and [Built today, to be replaced](#built-today-to-be-replaced) lists the parts the build order still has to look at.

Each part of this page is one of four things:

- **Built**: in the app today. Keep it working. Every section is Built unless it says otherwise.
- **Planned**: presentation and wording only. It names the step of the [build order](#build-order) that builds it.
- **Needs agreement**: needs a product decision first. Do not build it, and do not show a placeholder for it.
- **Direction**: where Sidelit is heading. Not specified enough to build.

## What makes it Sidelit

Three things hold in every view. A change that breaks one is the wrong change.

1. **The page comes first.** Chrome is quieter than the document in every state. A notice, a bar, or a panel earns its space by being about the passage in front of the person, and gives the space back when it is not.
2. **Nothing you wrote is replaced without you.** Saves are explicit. A draft survives every outside change and every failed operation. An agent's change is shown, never silently applied over a draft.
3. **Say only what Sidelit knows.** Delivery is not completion. A file that changed during a request changed during it, not necessarily because of it. A line with no data is not drawn.

## Colors

Five themes, each a block of color roles in `src/style.css`. Unprefixed frontmatter tokens describe Stillwater Deep; `light-*` entries describe Stillwater Light.

- **Stillwater Deep** (the default dark theme) and **Stillwater Light** (the default light theme) take their values from [Stillwater for apps](https://github.com/mostlyheath/stillwater/blob/main/APPS.md), as Plait does. The chrome is the navigation ground, darker than the paper, so the document reads as a sheet lying on it. Frost serves actions, focus, and links; orchid is the cursor and syntax keywords.
- **Stillwater** is also dark. It matches the original terminal theme. It follows the two grounds, as Deep and Light do (D15): its chrome is darker than its paper. Its hint stays `#888fa7`: the shared value, `#82889f`, measures 3.4 on the raised fill, where the shared band asks 3.5.
- **Fold Dark** and **Fold Light** are the amber themes Sidelit shipped with, named for the icon that supplies their accents: blue-charcoal or cool pale surfaces, amber or burnt-orange actions. They are stored as `dark` and `light`, the names they had before.

Sidelit keeps its own variable names. Each shared role maps to one:

| Shared role | Variable |
| --- | --- |
| Navigation | `--chrome`, `--sidebar` |
| Background | `--paper` |
| Panel | `--panel` |
| Raised | `--raised` |
| Hairline | `--rule` |
| Control outline | `--line` |
| Field outline | `--outline` |
| Selection | `--row-selected` |
| Hover | `--hover` (a translucent wash) |
| Emphasis, Text, Secondary, Hint, Faint | `--strong`, `--text`, `--muted`, `--hint`, `--faint` |
| Frost (the accent) | `--accent` |
| Sand, Mint, Coral | `--sand`, `--mint`, `--error` |
| Orchid, Periwinkle, the cursor | `--syntax-keyword`, `--syntax-function`, `--cursor` |

`--selected` is the tint of selected text, which is not a shared role. In the two Fold themes, `--panel` holds the fill that `--hover` held before.

The three Stillwater themes are not copied by hand (D17). Stillwater's `palette.js` exports the roles; `src/stillwater/` holds a copy of that export, `scripts/stillwater-roles.ts` writes it into the three blocks and lists the two values Sidelit keeps as its own, and `tests/stillwater-roles.test.ts` fails when a block and the export differ. The Fold themes are Sidelit's own.

**Settings → Appearance** starts with System, Light, and Dark in a segmented control. Two enabled selects follow, Light theme and Dark theme. Changing either prepares that theme for the next time its appearance is in use. System follows macOS. Light and Dark stay pinned. View → Appearance checks one item in each of these three groups. The Dock icon and welcome artwork follow macOS independently.

Reading width, Blinking caret, and Show stay in Appearance. Text size sits with the fonts in Fonts. All four panels share one size and fit at 720 × 480 without scrolling.

A saved choice of theme is kept. The isolated preview stylesheet reads its colors from the same blocks through `src/themes.ts`, so there is one copy of each value.

**Text tones.** Every theme has emphasis (`--strong`), text, secondary (`--muted`), hint (`--hint`), and faint (`--faint`). `tests/palette.test.ts` holds each theme to the same bands: hint 4.5:1 or more on paper and chrome and 3.5:1 on panel and raised, secondary at least 1.3 times hint, text at least 1.3 times secondary, emphasis above text. The chrome sets every text to a tone: titles and the selected item to emphasis, reading text to text, labels and controls at rest to secondary, and paths, counts, times, key hints, and placeholders to hint. Faint colors disabled controls and nothing that carries information alone. Status and help text are secondary, never the accent.

### Primary

Accent colors serve links, focus rings, inspection outlines, the current Find match, changed words, and the running mark. Sand marks what waits for the person (an unsaved draft, a changed file, a conflict, an unsent request), mint a finished request, and coral a failure; each has a role (`--sand`, `--mint`, `--error`) and is held to 3:1 on paper, chrome, panel, raised, the selection fill, and hover laid over each ground. Coral is `#f38a7f` in Deep and Stillwater, not the shared `#ec7368`: as text on the warning fill it measures 3.9 and 3.7 where 4.5 is needed. The primary button is neutral (D8): it takes the emphasis fill with text in the paper color, so no theme has a separate action fill.

### Neutral

Paper is the work surface; chrome frames it and backs code blocks. Panel is a box resting on the sheet (a track, a chip, a well, a badge), and raised is a menu or picker above it. Hover is a wash: white at 4% in a dark theme, the emphasis color at 4% in a light one, so it shows on every ground. Selection (`--row-selected`) marks what is selected, current, or open, and a standard button's hover. Rule is the quiet separator; line bounds inputs and overlays. Text and muted distinguish document content from supporting labels. Selected is the muted warm text/inspection selection.

### Semantic colors

Warnings keep their muted surfaces and explicit labels; errors use the theme's red, distinct from its accent. `tests/palette.test.ts` checks text, links, selected text, errors, and syntax at a minimum 4.5:1 for its listed pairs in every theme, plus paper text on the emphasis and accent fills, focus contrast at 3:1, and the text-tone bands. It also checks that every preview color equals the shell's. This is not a blanket accessibility certification.

**The State Color Rule.** Use neutral fills for selected tabs and tree rows, frost for focus and links, sand for what waits for the person, and muted warning surfaces with explicit text for conflicts and preview warnings. Do not use brand color alone to indicate a warning.

## Typography

The interface is set in IBM Plex Sans, the same family as the prose, with `System` (the platform font) as a setting beside Appearance in the View menu, stored on the device. Four sizes carry the chrome, as tokens in `src/style.css`: 13.5 for rows and menus, 12 for buttons, tabs, and labels (buttons are medium weight), 11 for ages, counts, and state words, and 14 semibold for a view's title. `.app` sets 12, so nothing in the chrome inherits the document's 16. The font setting changes one variable, `--font-ui`; the document keeps its reading font, and nothing remounts or writes. Document text defaults to 16px and adjusts from 12–28px. Markdown uses 1.5 line height; its relative heading ramp is recorded above, with lower headings at 1em/600. There is no general display-font role.

Standalone MDX uses the same bundled fonts through `SidelitProse` and `SidelitMono` aliases, with 1.6 body line height, 1.25 for h1–h3, and code at 0.95em. It has its own document stylesheet rather than identical Crepe geometry. Fontsource variable WOFF2 files, including prose italics, and SIL OFL notices in `public/licenses/` remain bundled offline.

**The Stable Editor Rule.** Theme, text-size, and interface-font changes update appearance without remounting editors, replacing models, or changing canonical text.

## Layout

At launch the native window chooses between the two cached chrome colors using the saved appearance and the current macOS appearance. The native title bar is the frame color of the theme in use, with the window buttons and no title text, so the frame reads as one surface from the top of the window down. The shell fills the window: toolbar (48px), horizontal tabs (40px minimum), flexible work area, and status bar (28px). The explorer starts at 240px and resizes by pointer or keyboard within 170–440px. The main pane has an 8px horizontal/bottom inset. Gaps, padding, and margins are 4, 8, 12, 16, 24, or 32px; inside a control, 2 and 6px are also allowed, and `tests/spacing.test.ts` holds the chrome to this. The document's own page padding and gutters belong to the reading text and are not on the scale. Buttons and fields are 28px high, or 24px in a bar or list row; the status bar's buttons and the bar's switch are 24.

Markdown's horizontal gutters are `max(32px, 10%)`, with 40px top and 96px bottom padding. Headings have more space above than below; the first document block has no top margin, even after a cursor widget. Lists align markers to the first paragraph at every text size. Tables use compact cells and a neutral header.

At 1000px and below, toolbar action labels collapse to accessible icons, and the toolbar's request button keeps its width: its state is a mark in a slot that is always reserved, a dot at the button's corner when the label is hidden. At 900px and below, the toolbar and change notices wrap, Markdown vertical padding becomes 32px/80px, and status gaps narrow. The desktop minimum is 720×480; this is not a mobile navigation system.

A file-tree row indents 12px plus 16px a level, set inline, so the hover and selection fill stay full width and the icons keep their line; both numbers are on the spacing scale, a deep level cannot be (it ends at 32), and the view check allows this one indent and nothing else.

Layouts are checked at the widths a tiled window takes on a 32-inch 6K display: 752 (a quarter), 1003 (a third), 1504 (a half), and 3008 (all of it), as well as at 1180 and the 720 minimum. What a wide window changes is the empty margin around the page, not the page: the reading width stays capped, the sidebar keeps the width the person gave it, the request column stays 420 and Notes 480, the page is centered in the pane that is left beside a column, and the dialogs keep their widths and sit in the middle of the window, except the palette, Quick Open, and Check Links, which sit a fixed distance from the top (12% of the window, at most 96px) so a list that fills in grows downward only. The palette and Quick Open keep a fixed list height, empty or full, so nothing under the list moves; Check Links is only as tall as what it lists. In a standalone MDX preview a callout, a card, a stack, a table, a code block, and a diagram all share the page's width.

Standalone MDX uses 32px vertical padding and `max(24px, 8%)` horizontal gutters. The preview toolbar wraps its controls; fluid frames have no outer padding, while a fixed-width preview has 18px around it.

Selection actions sit above the captured text when there is room, and below it when there is not, near the top of the pane. They never cover the text. The compact request composer is a single column, 420px wide (Notes 480px). At 1000px or more it opens as a column at the right of the document pane, and the document reflows beside it; the column is never under 360px and never leaves the document under 420px. When the sidebar leaves no room for both, and below 1000px, it overlays the document instead: at 1000px or more it uses the captured selection anchor when there is room, otherwise it docks at the lower right above the status area, at most half the window high. Its height is bounded, with the intent/Hide header and the **To** picker, delivery actions, and status outside the scrolling context/instruction body. Preserve this split when attached context expands.

## Elevation & Depth

Ordinary chrome, tabs, and resting panes use tonal layering and thin borders without shadows. What floats takes the raised fill (`--raised`), the outline role, and the floating shadow (`--shadow-floating`): the `More` menu, the selection actions, the composer and Notes while they overlay the document (in the column they are a resting pane: the paper fill, a rule border, no shadow), Quick Open, and the dialogs. The dialog backdrop is `#0005`. Floating surfaces do not make every pane a floating card.

**The Inset Pane Rule.** Keep work inside the softly rounded inset pane; use tonal separation for ordinary chrome and give the floating shadow only to what floats.

No decorative transitions are defined. Scrolling is immediate; reduced-motion styling explicitly preserves automatic scroll behavior.

## App icon

A passage lifted off the page (2026-12-12): a page of text lines with a dashed gap, and the passage that filled it lifted toward the reader in frost. It is the gesture Sidelit is built around: select a passage, ask about it. The colours are Stillwater's. The dark artwork, a blue-charcoal tile, is the bundle's static icon, which Finder shows. The running app's Dock icon follows the system appearance at startup and on changes, independently of the editor preference, and is the light artwork, a pale tile, in Light. The welcome screen uses the same SVG artwork, with a 48px icon and native `prefers-color-scheme` selection. The editable sources are `scripts/icon.svg` (light) and `scripts/icon-dark.svg` (dark). See `src-tauri/icons/README.md` for how the sizes are made and native checks. It replaces “The Fold”, the amber icon pack from 0.4.

## Shapes

Four corners: 6 for chips and menu items, 7 for controls, rows, tabs, and fields, 12 for the sheet, menus, dialogs, and the composer, and 14 for a palette (the command palette and Quick Open). Close buttons and marks are circular, except the conflict and unavailable marks, which are diamonds. Outline SVG icons are generally 16px with a 1.6 stroke on a 24-unit viewBox; tab close icons are 12px. Icons retain their width beside truncated filenames.

**Kept as Sidelit's own.** A tab's close glyph is 12 inside a 22-point button, because it sits on a 30-point tab. A focus ring stays inside (`outline-offset: -1.5px`) on file-tree rows, Quick Open results, the Notes list, the request's text box, and the status bar's buttons, because each touches the edge of a scrolling or clipping box and would cut a ring drawn outside. Everything else follows the table.

## Components

- **Buttons:** three kinds, from [Stillwater for apps](https://github.com/mostlyheath/stillwater/blob/main/APPS.md). Primary: the emphasis fill with paper-colored text, 88% opacity on hover, 70% pressed. Standard: raised fill, control outline, text color; selection fill on hover, 70% pressed. Quiet: no fill, secondary text; hover fill and text, 60% pressed. A destructive action is quiet with coral text (`destructive`). A bare `button` is quiet; the standard kind is applied by class (`standard`) or by the bar, dialog, or panel it sits in. A disabled control is drawn in the faint tone and says why in its hover text. Each surface has at most one primary: Save (it reads Saved, and is quiet, when nothing is unsaved) in the toolbar, Compare in a conflict, Mark reviewed in the Changes bar, Send to Pi in the composer, Send selected to Pi in Notes, and the recommended choice in a dialog. While a conflict is open and the comparison is not, Save is standard, so Compare is the only primary; in the comparison, Save Merged is primary. Focus is a 1.5px accent outline, 1px outside the control; on a primary button it sits on the ground, not on the fill. Rows that touch a scrolling edge keep it inside (see Shapes).
- **Empty views:** an empty view says what belongs in it in one sentence ending in a period, and offers the one existing action that starts it, as the Files view does with `Open Folder…`; a view where nothing the person can do would fill it (Changed, a document's headings, Requests) is the sentence alone. A search with no match keeps one plain line, and a count's place takes a short label such as `No matches` with no period. A part of a full view that is empty is not drawn. With nothing open the sidebar draws no empty views; the welcome page offers the actions.
- **Fields:** one `field` class serves text inputs, selects, and the instruction box: 28px high, paper fill, control outline, 7px corners, placeholders in hint. The Find field uses it at 24px.
- **Navigation:** the file tree and the tab strip are each one Tab stop (`useRoving` in `src/roving.ts`): arrows move inside, Home and End go to the ends, Enter or Space opens, and in the tree Right and Left open, close, and step into or out of a folder. Focus keeps the shared accent ring and brings its tab into view. Soft active tabs, neutral selected tree rows, ellipsized filenames, horizontal tab overflow, and separate named close controls that are out of the Tab order: Delete or Backspace on a focused tab closes it, and focus passes to its neighbor. The sidebar's resize handle draws a 1px line and takes the pointer over 13px; its arrow keys resize it. When the active tab changes (a file opens, the keyboard or a click switches, a neighbor closes) the strip scrolls it into view, nearest edge and without smooth scrolling (`useTabStrip` in `src/tab-strip.ts`). A clipped edge of the strip fades, 28px, so it is clear there is more; switching tabs changes no document. The mode switch groups three pressed-state buttons, Read, Edit, and Source, which are alternatives. A fidelity-forced Source fallback stays selected until the user changes mode. During Compare the switch shows Source, since the comparison is a diff of source text (a conflict comparison being edited shows Edit).
- **More menu:** `Menu` in `src/Menu.tsx`, a quiet button with a small caret. Enter, Space, or an arrow opens it onto an item; arrows, Home, End, and Tab move inside; Escape closes it and returns focus to the button, and the panel under it stays. It opens upward when there is room and is fixed to the window, so the composer's clipping cannot cut it off. An item that is off stays focusable and says why on hover. The composer's `More` holds `Copy as prompt`.
- **Menus and fields:** the native menu bar is the home of everything that is not a document tool. File holds New, Open, Quick Open, Save, Save As, Close Tab, and Session & Recovery; Sidelit holds Check for Updates; View holds the sidebar, the Read, Edit, and Source modes, Find, Appearance, Text Size, Interface Font, and Refresh Preview; Tools holds Search in Files, Compare with Commit, Check Links, Inspect, Request, Notes, Dev Server, and stepping; Help holds Keyboard Shortcuts and Copy Diagnostics. An item with a state shows a check mark (appearance, each theme, the font, the sidebar, the mode, inspection) and one that does not apply is greyed. The toolbar has no Actions menu; the document tools (Search in Files, Compare with Commit, and Check Links) are in Tools and the palette. Quick Open is a labelled combobox with keyboard selection, bounded results, and loading/error states. Inputs use quiet line borders, muted placeholders, and visible focus.
- **Document safety:** frontmatter stays outside rendered prose with a Source note. Amber conflicts expose Compare, Reload from Disk, and Save Copy. Comparison identifies the read-only reviewed disk version and editable draft; change arrows remain labelled and keyboard-operable. Save Merged checks the reviewed hash. Clean external changes have a separate read-only review.
- **Reading and selection:** rendered Markdown starts read-only. One `Read · Edit · Source` switch in the toolbar chooses between reading, direct editing, and Source; a tab or mode change returns to Read. Edit is off, with hover text saying why, for HTML and MDX documents and for a Markdown document the fidelity gate holds in Source. Text selection exposes Explain, Review, and Change request actions above it, or below it near the top of the pane. They stay inside the pane that owns the selection (the editor, Source, or the preview); a selection that fills the pane gets them below its end, held inside the pane's bottom edge. Change asks Pi for a change; it is separate from the switch's Edit, which edits the page yourself.
- **Marks:** one component (`Mark` in `src/marks.tsx`) draws every state, and one table holds its word, color, and shape. A document is Unsaved changes (sand dot), Changed on disk (hollow sand dot), Conflict (sand diamond), File unavailable (coral diamond), or Changed since review (accent dot); it shows in its tab, its row in the file tree, and the status bar, which adds the word. A request is Unsent draft (hollow sand dot), Waiting for Pi (the running mark), Pi finished (mint dot until it has been read, then hollow), Delivery failed, or Delivery uncertain (coral); it shows in the Requests view with its word and in the toolbar's Request button as a mark only, the most urgent request's. Pi finished never says the request succeeded. The running mark is a ring three quarters closed in the accent, turning once in 0.9 seconds and still under Reduce Motion; nothing else moves on its own. Text selection keeps the `--selected` tint, changed words are underlined with dots, Find matches are outlined, and the current match is filled. A selected tree row, quick-open result, or palette entry is a deeper fill (`--row-selected`, a full step from the sidebar, raised, and hover fills, tested in every theme) with stronger text, and no edge; a tab or pressed segment is the same fill with emphasis text, and no line on one side. A border is whole: a box has one on all four sides or none, and one side never carries color or meaning. Fields use `--outline`, held to 3:1. In the amber themes sand and the accent are close in hue, so the mark's shape and word carry the difference there.
- **Waiting:** a view that is loading draws what it already knows at once, then one `Waiting` line (`src/marks.tsx`: the running mark and a word, in the muted label size) where the content will start: the top left of a pane, padded 24 above and 16 beside (24 is Monaco's own top padding; the left is from the scale), or the status line of Quick Open and Check Links, which keeps one line of height. It is never centred and never a grey stand-in, and a preview refresh keeps the last render until the new one is published.
- **Request composer:** its foot holds a quiet `Discard` at the left, then `More`, `Save as note`, and `Send` at the right. `Send` names the destination chosen (`Send to Pi`, `Send to Claude Code`) and keeps one width whatever it names, so nothing in the foot moves when the list of sessions arrives. It is the one primary and is always the last control in its row: the foot does not wrap, and a long session name shortens inside the selector. After delivery starts, `Discard` reads `New request` and `Send` reads `Retry delivery`. Help appears where it applies: what Save as note does shows beside that button while it is hovered or focused, and an amber notice appears only when its state is true. The title of a whole-document request is the document's name. One in-memory draft retains its intent, instruction, and captured context across tabs and Hide/Escape. After Send, a new selection action creates a fresh request with the selected intent and an empty instruction; the earlier delivery remains in session history. A request counts as unsent once it has an instruction or a real selection; hiding an empty whole-document request drops it, and Quit asks nothing about it. The toolbar action always reads Request; the request's state is a mark beside it (see Marks), including at narrow widths, where the mark sits at the button's corner. An uncertain receipt must not be called unsent. A new selection is offered through Use new selection before sending; it never silently replaces the attachment. The pressed intent uses the selected fill; the summary and document label lead a collapsible Attached context disclosure and one instruction field.
- **Context and highlight:** amber notices distinguish unsaved captures, changed file context, and live-page uncertainty. Stale file context requires Send the captured version before the first send. The attachment highlight uses a warm tint and outline independently of native text selection, while the composer is open or after an explicit Reveal selection. Hide/Escape clears the highlight without deleting the request. Reveal selection returns to the attached document and locates the capture; missing or ambiguous text, mismatched elements, and changed page routes fail closed. A closed file must be reopened first.
- **Pi delivery:** Explain and Review request answers in Pi without file edits and allow an optional instruction; Change requires an instruction. A remembered connected target, or the single connected session for the same project, may be preselected, and only until the person has chosen; a request or note with no project root gets no preselection. A session the person chose is never replaced: if it disconnects the picker says so and Send stays off, with the reason, until they choose again. The first send attempt freezes target, intent, instruction, and context; Retry delivery reuses the same message ID and payload. Received, queued, and accepted describe delivery only. Pi's answer to an Explain or Review shows under the request when its turn ends, as plain text, read only, with a quiet heading, Copy, and a line saying Sidelit has not checked it; before that, and for a Change or an older extension, the request says Answers appear in Pi. Show in Rex is available when the target has a Rex block. Discard clears an unsent draft. New request clears the composer but keeps the sent entry in history. Quick requests remain in memory. Save as note saves notes locally; the Notes toolbar action opens a compact, non-modal review list in the existing composer position. Its scrolling list has selection, Edit note, Reveal selection, and Remove controls, with the Pi destination and send controls outside the scroller. Each project is named once above its notes, not on every note; rows are tight, with the instruction and actions under the quote. `Copy`, `Export`, and `Delete all` sit under `More` beside `Send selected to Pi`, which is the last control in its row; `Delete all` is a destructive item and still asks first. The same preselection rule applies, by the same `chooseTarget`, `nextTarget`, and key the composer uses (`src/agent-targets.ts`). Selected notes form one bounded batch with an explicit target and exact payload disclosure. One immutable delivery record survives restart until explicitly removed; delivery is not completion.
- **Dialogs, recovery, updates:** native modal focus containment and focus return; close/quit use live draft approvals and block competing actions while validating. App exit and update/restart also protect unsent requests and unsaved note edits with Save to Notes / Discard / Cancel. Cancel receives focus after the dialog opens. Saved, unchanged notes need no prompt. Local save must finish before exit; errors leave the app open. Attempted delivery is never converted into a new unsent note. Session & Recovery says what recovery does in one sentence and keeps the limits (retention, size, privacy, what a crash can lose) under Details; it has one primary button, and Delete saved recovery data shows only when there is some. Recovery is on unless turned off, said once in the footer the first time it is on without a choice, requires native approval to restore, excludes discarded drafts, and waits for writes before off-and-delete. Updates use the quiet changes banner, explicit Install & Restart, safe draft approvals, and a modal progress state; failure returns to the draft. Background checks stay quiet.
- **When something fails:** a part of the window that fails alone (the toolbar, the sidebar, the document view, a bar, the request, Notes) is replaced by one muted line, `The sidebar stopped working.`, with what is still true (`Your draft is kept, and Save still works.`) and a standard `Try again`; the tabs, Save, and the menus stay. When the whole window fails it shows the error screen on paper: one title sentence in emphasis, `Sidelit ran into an error and cannot go on in this window.`; one line saying the unsaved changes are still here; one bordered row per unsaved document with its name and standard `Save` and `Save a copy…`, and the result under it; the error's name and message under `Details`, never a stack; then `Reload Window` and a quiet `Copy Diagnostics`. Reload Window is the primary only when nothing is unsaved. With drafts it asks in place, naming the count, with `Cancel` and a destructive `Discard and Reload`; Quit asks the same way. After Copy Diagnostics the app says `Diagnostics copied.`
- **Preview continuity:** HTML/MDX refresh retains a visible anchor and viewport offset, with pixel fallback and up to eight scrolled containers. Memory holds at most 32 document positions, never disk persistence. Restoration yields to user input; the opt-in development-server bridge never restores a different route. MDX appearance updates without remount; HTML/server page styles stay their own.
- **Changes:** The shared bar at the bottom edge of the document pane counts passages changed since the last review or commit, with the bar's Previous and Next, Revert this, Compare, and Mark reviewed. Changed blocks get a thin left bar in `--muted`, the active one in `--accent`; changed words are underlined with dots in `--accent`, because the tint belongs to the text selection; a removed passage shows struck through in `--muted` on a faint `--error` tint, and cannot be selected. Source uses the same colors by line.
- **Sidebar views:** Files, Outline, Changed, Reading, and Requests share the sidebar. The view buttons wrap at narrow widths. Reading lists documents newest first with a name and one line for Unread, Changed, or the date last read, and the machine where it applies. Requests shows the current document's sent quick requests, newest first, with intent, time, excerpt, and the request's mark and word. A native disclosure opens the original context, reveal/check/retry controls, and cached change report without replacing an unsent draft. Delivery tracking continues independently of the composer. History lasts only for this app session, with up to 100 entries across documents; pending or uncertain deliveries are never evicted. Finished-turn labels do not imply success. An opened entry shows Pi's answer to an Explain or Review under it, as the composer does. Git marks are small monospace letters, amber for modified and green for new; a folder holding changes gets a dot.
- **Walkthrough:** An agent's stops use the same bar as Changes: the stop and file in `--muted`, the agent's note as plain text. Passages use the existing selection highlight.
- **Find:** The same bar, with a compact field, the count, and Close. Matches use `--selected`; the current one uses `--accent` with paper text. A code block with a match gets an outline, `--accent` when it holds the current match.
- **Math:** While reading, math draws in the document's color and display math centers. Editing shows its source.
- **Markdown and MDX editing:** Markdown uses the Crepe view; Mermaid draws inside its code block, using the existing prose fonts and theme colors, and an invalid diagram shows an error without hiding the document. While reading, the allowed part of raw HTML is drawn (src/html-allow.ts): `<kbd>` as a key on the raised fill with a line edge, `<mark>` on the warning fill, `<details>` as a quiet row with a chevron that turns when it opens (no motion), and an HTML table as the Markdown tables are drawn; the rest shows as plain text, as all of it does in Edit, and comments stay hidden. MDX shows Monaco beside its isolated preview, stacked on narrow windows; a syntax error adds a note above the last good render. Appearance changes do not remount either editor or change the source.
- **Standalone MDX primitives:** cards/callouts use a thin border with 12px/16px padding; badges use 2px/6px padding; stacks use a 12px gap. Their borders use the line role and badges the hover role, from the same theme blocks as the shell.

## Do's and Don'ts

### Do:

- Do preserve the native folder tree, tabs, Read · Edit · Source switch, explicit Save, and contextual Pi composer.
- Do keep visible keyboard focus, accessible names on icon controls, native dialogs, and the active editor's Undo/Redo history; disk reloads clear editor history.
- Do preserve dirty drafts through external changes and failed operations. Reload needs explicit discard consent; Save Merged uses the explicitly reviewed disk hash.
- Do keep close, quit, and update approvals tied to live document revisions after awaits; retain bounded, private recovery separate from originals, on unless the person turned it off.
- Do preserve HTML/MDX reading position through the bounded bridge and yield restoration immediately to user input.
- Do show a caveat where it applies: beside the control when hovered or focused, when the state it warns about is true, or under Details. A warning about what leaves the computer or what a page's scripts can do stays next to its action and visible while that action is available.
- Do bundle the existing fonts and OFL notices; keep document list markers aligned throughout the supported text-size range.

### Don't:

- Don't let mount, focus, mode switches, appearance updates, or no-op Save alter canonical text or file bytes; only real editor transactions update drafts.
- Don't overwrite a disk conflict or replace newer edits with a save acknowledgment. Re-read and hash-check disk before an atomic save; update the baseline separately.
- Don't execute document HTML or MDX in the privileged webview. Keep local execution in the opaque-origin sandbox without native APIs, and require an explicitly opened development-server origin and opt-in inspection bridge.
- Don't bypass native path approval, filesystem grants, the Markdown fidelity gate, or frontmatter preservation.
- Don't install or restart silently, accept unsigned or version-mismatched updates, or treat Pi delivery acknowledgment as completed work.
- Don't add decorative motion, a permanent chat timeline, remote font dependencies, or Rex's terminal layout.

## Decisions

Recorded so a step can be built without asking again. Changing one changes only the steps named.

| # | Decision | Status | Changes |
| --- | --- | --- | --- |
| D1 | Where the shared design language lives | Agreed 2026-12-03: the Stillwater repository | This page's pointer |
| D2 | Default themes | Agreed 2026-12-03: Stillwater Deep in the dark and Stillwater Light by day, as in Plait. The amber themes stay as choices, and a saved choice is kept | Step 1 |
| D3 | Words | Agreed 2026-12-03: one `Read · Edit · Source` switch; `Explain`, `Review`, `Change`; `Notes` and `Save as note`; `Request` everywhere; `Mark reviewed`; `Open Folder…` | Step 3 |
| D4 | Where the composer and Notes sit | Agreed 2026-12-03: a column beside the document in a wide window, not over it | Step 10 |
| D5 | Reading width | Agreed 2026-12-03: capped by default, with full width as a setting | Step 11 |
| D6 | Documents in Plait and in Sidelit | Agreed 2026-12-03: Plait reads, asks, and edits source inside a thread. Sidelit keeps editing the rendered page, HTML, MDX, live pages, walkthroughs, and its own Pi delivery | [Direction](#direction) |
| D7 | Interface font | Assumed: IBM Plex Sans, with the system font as a setting | Step 2, which can leave the font alone |
| D8 | What the warm accent means | Assumed: the primary button is neutral, and sand or amber means something is waiting for the person (unsaved, a conflict, an unsent request) | Steps 2 and 4 |
| D9 | Text tones | Assumed: hint text is 4.5:1 or more on the paper and the chrome, with a step of 1.3 between tones, in every theme | Step 1 |
| D10 | How much is on screen | Agreed 2026-12-03: the eight rules under [How much to show](#how-much-to-show), and every change listed in steps 17 to 20 | Steps 16 to 22 |
| D11 | Who the default is for | Agreed 2026-12-03: a new person in their first minute. What is hidden comes back through named switches, each off by default and remembered, not through one switch for everything | Step 17 |
| D12 | How far the first pass goes | Agreed 2026-12-03: repeats and diagnostics go, and rare actions leave the surface. Toolbar buttons keep an icon and a word | Steps 18 to 20 |
| D13 | The top of the document never moves | Agreed 2026-12-03: a bar that arrives and goes (Changes, a walkthrough, Find, a changed-on-disk bar, the footer) sits at the bottom edge of the document pane, in the layout, in one fixed order with the footer last. A bar that lasts as long as its view (the preview bar) stays at the top. A person reading should not have the text jump because something happened elsewhere | Steps 6, 18, 20 |
| D14 | The bar beside a changed passage | Agreed 2026-12-07: it stays. It is a mark in the margin, not the side of a box (rule 11 of the shared page, version 4) | Nothing |
| D15 | The original Stillwater theme's grounds | Agreed 2026-12-07: it follows the two grounds, with the shared page's Stillwater column | SID-77 |
| D16 | Field outlines | Agreed 2026-12-07: they keep 3:1, and the shared page now asks this of both apps | Nothing |
| D17 | Where Stillwater theme values come from | Agreed 2026-12-07: Stillwater's `palette.js`. Built the same day: the export is copied into `src/stillwater/` and a test holds the three blocks to it | SID-72 |
| D18 | A third of the display with the sidebar open | Agreed 2026-12-07: the request and Notes float over the page there (“float is fine”). At 1003 wide there is no room for the sidebar, the document, and a column; with the sidebar closed they are a column | SID-81 |
| D19 | Bars in a very wide window | Agreed 2026-12-07, for now: a bar's controls stay at the two ends of the pane, as the toolbar's and the status bar's do | SID-81 |

## Where Sidelit differs

Each difference from the shared page, and the issue that removes it.

| Difference | Removed by |
| --- | --- |
| Coral is `#f38a7f` in Deep and Stillwater where the shared value is `#ec7368`, which measures under 4.5:1 as text on the warning fill (3.9 and 3.7) | Kept until the warning fill or the coral changes in the shared table |
| Hint is `#888fa7` in the original Stillwater theme where the shared value is `#82889f`, which measures 3.4 on the raised fill, under the shared band of 3.5 | Kept until the hint changes in the shared table |
| Stillwater theme values are copied by hand from the shared page | SID-72 |
| The document's own top and bottom padding and gutters are off the scale | Kept: they belong to the reading text, as its size does |

Two decisions of 2026-12-11 (SID-85) are differences in words, kept here because the shared page says otherwise. The welcome page keeps its terminal hint: the label `Or, from your terminal` and the command `sidelit path/to/notes.md` beside its sentence and its buttons. An empty view says one sentence, but this is the one place the app names how to open a document from a terminal, and the view check exempts it by name (`.cli-hint` in `check 9`), so anything else the view says is still named.

A text caret is not motion: a caret that blinks for as long as its editor holds focus is not decoration. The idle check exempts a caret's blink by name (`probe`'s `caret`), and the welcome rule above is the only other named exemption. A person who wants it still turns it off in **Settings → Appearance → Blinking caret** (SID-109), which draws both editors' carets solid.

The still frost dot (version 3) has nothing to apply to yet. A request is one task, and it has one running mark in each place it shows: the toolbar's Request button, the Requests tab, and the composer. Sidelit shows no agents or calls inside a request. The rule will apply when an agent's progress is shown. The Changed since review dot is also frost (`src/marks.tsx`), but it is a document state, not a part of a task.

## Built today, to be replaced

The app draws these until the named step lands.

| Part | Today | Replaced by |
| --- | --- | --- |
| The whole app, as drawn | Every step above has landed in code and none has been looked at on a Mac | Step 15, which inspects the packaged app and empties this table |

## Build order

Step 0 records the decisions. Step 1 is the change every later step stands on. The steps after it can be taken in any order unless one names another.

### How the steps are worked

- One step, one commit or one small pull request. A step does not restyle what another step owns.
- Every step is done when:
  - `pnpm check` and `pnpm test` pass, and the three `cargo` checks when Rust changed.
  - A new state has a test where one can be written, and a new fidelity or security case always has one.
  - Every new control has a visible focus state, an accessible name that contains its visible label, a keyboard path, and hover text when disabled.
  - The [safety invariants](docs/safety-invariants.md#10-appearance) hold. Appearance changes still do not remount an editor or change a document.
  - **The packaged app was built on a Mac and looked at**, in a wide window and at 720×480, in Stillwater Deep and Stillwater Light, with a pointer and with the keyboard. `VERIFICATION.md` says what was seen and what was not. Tests and browser captures do not replace this.
  - `docs/user-guide.md` and this page match the app.
- A step whose code has landed but has not been looked at on a Mac says so in its heading. It is not Built until it has been.

### 0. Record the decisions

Documentation only: this page's marks, [What makes it Sidelit](#what-makes-it-sidelit), the decisions, the table above, and these steps; `PRODUCT.md`; the roadmap.

### 1. Tokens and themes — code landed, not inspected on a Mac

Moves no layout.

- **Roles.** Add emphasis (`--strong`), hint (`--hint`), faint (`--faint`), raised (`--raised`), and the floating shadow (`--shadow-floating`) to every theme. `--muted` moves in the amber themes to make room for hint.
- **Themes.** Add Stillwater Deep and Stillwater Light with the values in Stillwater for apps. New installs open in Dark with Stillwater Deep. System follows the Mac between the chosen themes. The amber themes are named Fold Dark and Fold Light. A saved choice is kept.
- **One source.** The isolated preview stylesheet takes its colors from the theme blocks in `src/style.css` instead of holding a second copy.
- **Tests.** `tests/palette.test.ts` runs one set of bands over every theme: hint 4.5:1 or more on paper and chrome; secondary at least 1.3 times hint and text at least 1.3 times secondary; emphasis above text; the existing 4.5:1 and 3:1 pairs. A theme other than the amber pair defines every color role itself.
- **Done when** the bands hold for every theme, an install with a saved theme opens in that theme, and each theme has been looked at on a Mac in the rendered editor, Source, Compare, a diagram, and the MDX split.

### 2. Controls and tones — code landed, not inspected on a Mac

- Three button kinds from the shared language: primary, standard, quiet; a destructive action is quiet in the error color. Add the pressed style. Give every disabled control hover text that says why.
- One primary per surface: `Save` when there is something to save, `Send to Pi` in the composer, `Compare` in a conflict, `Mark reviewed` in Changes, the recommended choice in a dialog. `Save` reads `Saved` and is quiet when the document is clean; a no-op save stays safe.
- The primary button takes the emphasis fill (D8). The sidebar toggle becomes a neutral icon button.
- Set every chrome text to its tone: titles and the selected item to emphasis, labels to secondary, paths, counts, times, and placeholders to hint. Status and help text leave the accent.
- Type: 11, 12, and 13.5 as tokens, with nothing inheriting 16px. One input class, which the Find field uses. Corners of 6, 7, and 12.
- The interface font becomes IBM Plex Sans with `System` as a setting (D7). Skip this part if D7 is declined; nothing later depends on it.
- **Done when** no control is text that only looks like a label, each surface has at most one primary, and list markers still align at every text size.

### 3. Words — code landed, not inspected on a Mac

- One `Read · Edit · Source` switch replaces `Edit`, `Done editing`, and `Rendered / Source`. Reading stays the default, and a tab or mode change still returns to reading.
- The request actions are `Explain`, `Review`, and `Change`. The toolbar action is `Request`. `Add to review` becomes `Save as note`, and the list is `Notes`. Folders open with `Open Folder…` everywhere.
- The intent sent to Pi keeps its identifier. `tests/prompt.test.ts` still holds `src/prompt.ts` and `extensions/pi-sidelit/protocol.ts` identical.
- **Done when** no control uses `Edit` for a request or `Review` for a saved list, and the user guide, skill, and smoke scripts use the new words.

### 4. Marks — code landed, not inspected on a Mac

- A state is a mark and a word, the same wherever it shows. A request: draft, sent and waiting, Pi finished and unread, delivery failed or uncertain. A document: unsaved, changed on disk, conflict, changed since review. The request button keeps one width.
- Sand marks what waits for the person. The unsaved dot and the conflict leave the accent for it.
- Text selection keeps the tint. Changed words get a dotted underline. Find matches get an outline, and the current match a fill.
- A selected row is a deeper fill and stronger text, with no edge; a tab or pressed segment is the same fill and emphasis text, with no line on one side. Field outlines reach 3:1. A change bar that is not the current one uses secondary.
- A request waiting on Pi shows the running mark, still under Reduce Motion. One other thing moves, as an answer to the person's own action: when Copy has put text on the clipboard, the word **Copied** rises into the button, once, in 0.18 seconds, and not at all under Reduce Motion. Nothing else moves.
- **Done when** a changed word, a Find match, and a selection can be told apart with all three on screen, in every theme.

### 5. Composer and selection actions — code landed, not inspected on a Mac

- The composer uses the label sizes of step 2. Its foot holds a quiet `Discard` at the left, and `Save as note` then `Send to Pi` at the right; `Copy as prompt` moves under `More`. Help text uses the hint tone.
- The selection actions use the label size and sit above the selection when there is room.
- The Actions menu, the selection actions, Quick Open, and the composer while it overlays the document take the raised fill and the floating shadow.
- **Done when** `Send to Pi` is the last control in its row at every supported width.

### 6. One bar above the document — code landed, not inspected on a Mac

- Changes, Walkthrough, and Find share one bar with one Previous and Next. A switch at its left shows which is being stepped through.
- The update notice and the frontmatter note move to the status bar.
- A conflict is the one thing that waits for the person, so it is the heaviest thing in the window and takes the bar's place while it lasts. `Compare` is its primary action.
- The bar's space is kept while a document is open, so an arriving notice does not move the text.
- Built as `src/DocumentBar.tsx` (the bar, its switch, one Previous and Next, and the empty bar), with Changes, Walkthrough, and Find supplying their own text and actions (`changesBar`, `walkBar`, `findBar`) and `src/ConflictBar.tsx` for the conflict. The switch shows only when more than one is active. A kind that opens becomes the selected one, except Changes arriving beside another, which waits to be chosen. F8 and F9 step Changes and the walkthrough, and ⌘G and Enter in the field step Find, whichever the switch names, and choosing one with its key selects it; the buttons step the selected kind. Previous and Next are off, with the reason, when there is no other place to go, and so are their keys. The bar is one row at 720×480 for Changes, Find, and an empty bar (Changes folds Revert this, Compare, and All unreviewed under `More` below 860px); a walkthrough note, and Changes with Find, can take a second row there.
- The empty bar shows the document's name in the hint tone, not an empty strip: the bar's height is kept, and the name tells whose page this is when nothing else does.
- The update notice, the frontmatter note, and the reason the fidelity gate holds a page in Source are text in the status bar. The update notice keeps `Install & Restart` and `Dismiss` there; nothing installs without the person's choice. At 900px and below the status bar drops the path and the encoding to make room.
- A conflict leads the bar; an active walkthrough or Find stays below it as a second row, so Done and the Find field remain reachable. A conflict comparison closes, with a notice, when the disk returns to the version the draft started from. With one change, Next and F8 go to it.
- A conflict takes the bar's place. Its word is the mark's word: `Conflict` (a save was refused and the disk still differs), `Changed on disk`, or `File unavailable`; the system's text, when there is one, is under `Details`.
- **Done when** at most one bar shows above the document at 720×480, and every action the five strips had is still reachable.

### 7. Messages — code landed, not inspected on a Mac

- An error is a plain sentence and what to do next, with the system's text under `Details`. A neutral notice has its own look. When more than one waits, the bar says how many.
- Built as `src/messages.ts` (`explainError`, `Problem`, `notice`) and `src/MessageView.tsx`. `explainError` maps a known failure (permission, missing file, name taken, full disk, over the size limit, not UTF-8, a Pi session that is gone, and the like) to a sentence and a next step, and any other failure to "Sidelit could not …" with what it was doing, or "Something went wrong." The system's text is always under `Details`, except for a `Problem`, a sentence Sidelit wrote itself. It claims no cause it does not know.
- Every place that showed an error string uses it: the message bar, the dialogs, the composer and Notes, the Requests list, the folder tree, the preview, and the diagram fallback. A request's or note's stored error is a sentence plus `errorDetails`.
- Messages float above the status bar, so one arriving moves no text. An error has a coral mark and its words, an ordinary whole border, and is an alert; a notice (a missed find, a copy saved while the draft was kept, no before-version) has the control outline and a quiet ring, and is not. With more than one, the bar says `2 of 3`, steps with Previous and Next, and has Dismiss and Dismiss all. The newest is shown first. Up to 20 are kept.
- **Done when** no message shows a bare error string, and a notice that is not an error is not drawn as one.

### 8. Empty requests — code landed, not inspected on a Mac

- A request counts as unsent once it has an instruction or a real selection. Hiding an empty whole-document request drops it. Invariant 15 still holds for a request with content.
- **Done when** opening and hiding the composer leaves the toolbar as it was, and Quit asks nothing about it.

### 9. Menus and keys — code landed, not inspected on a Mac

- Native View (appearance, both themes, text size, sidebar, mode, Find, reading width) and Tools (Search in Files, Compare with Commit, Check Links) menus. The toolbar menu keeps the document tools only.
- Search in Files takes Cmd-Shift-F, and the request action moves to another key.
- The file tree and the tab strip are each one Tab stop with arrow keys inside. Stepping changes and stops has a second binding beside F8 and F9. Help lists the shortcuts.
- Built as `src-tauri/src/menu.rs` (the menus as data, with the state the window sends: `set_menu_state` takes the items to check and to grey, and the same call puts back a check item the click flipped), `src/shortcuts.ts` (one table of every action, its menu, and its keys: the key handler, the Help dialog, and the user guide are read from or checked against it, and `tests/menu-table.test.ts` holds it to the Rust menu), `src/availability.ts` (why an action does not apply, used by the toolbar and the native menu alike), and `src/roving.ts`.
- Choices made here. The request moved to `Cmd-Shift-A`: it is free in the app, in WebKit's text editing, and among the macOS system shortcuts. Reading, Editing, and Source take `Cmd-1`, `Cmd-2`, and `Cmd-3`, and `Cmd-\` still switches between Read and Source. The second binding for stepping changes and stops is `Cmd-Ctrl` with an arrow (Down and Up for changes, Right and Left for stops), which Monaco and macOS leave alone. Help is a native Help menu with `Keyboard Shortcuts`, which opens a dialog; it has no key of its own. Reading width is not in View yet; step 11 adds it.
- **Done when** every toolbar action is also in a native menu with its key.

### 10. A column beside the document — code landed, not inspected on a Mac

- At 1000 wide or more, the composer and Notes open as a column at the right of the pane, never narrower than 360 and never leaving the document under 420. Below that they overlay the document, at most half the window high.
- The sidebar closes by itself when the window is under 860 wide and keeps its toggle. It reopens by itself only if the window's narrowing closed it, never if the person did; the person's choice is what is kept (`src/layout.ts`). Opening a folder in a narrow window leaves the sidebar shut until the person opens it.
- Built as `src/layout.ts` (the column's width, and the sidebar's state), with the composer and Notes always rendered into one slot beside the document (`panel-slot` in `src/App.tsx`), so crossing 1000 never remounts them or loses the caret in the instruction. When the sidebar is open and the window is only a little over 1000, 360 for the column and 420 for the document do not both fit, so the request overlays the document as it does below 1000 rather than break either number. Monaco relays out through `automaticLayout`; the attachment highlight redraws on the editor's resize, and a passage that was in view and the reflow carried out of it is scrolled back.
- **Done when** the selection the request is about stays visible while the composer is open, at 1180×790.

### 11. Reading width — code landed, not inspected on a Mac

- One page (SID-94): everything shares one centred column that grows with the pane, between its gutters, up to about 90 characters, 54 times the text size (864 px at 16 px). A table or a code block is exactly that wide: a table wraps its cells, and one that still does not fit, or a long code line, scrolls inside the page. A diagram, an image, and drawn HTML stay within it. `Full width` in the View menu removes the cap, per device.
- Built in `src/style.css` (rendered editor), `src/preview-html.ts` and the bridge (MDX preview), `src/appearance.ts` (`savedFullWidth`, kept per device under `fullWidth`), and the `full-width` row of `src/shortcuts.ts`, `src-tauri/src/menu.rs`, and `src/availability.ts`. The cap is `--page`, 54 times the document text size (a length from the setting, not `ch`), and every top-level block of the page takes it, so left and right edges line up and the page is centered in the pane. A table fills it (`table-layout: auto`, and a word is never broken to fit); a code block fills it and CodeMirror scrolls a long line, so no width is counted from the text. `Full Width` is a checked View item with no key, always available; the page's `data-reading-width` attribute is the only thing it changes, so no editor remounts and no Markdown is written. The preview learns it through the bridge's appearance message.
- **Done when** list markers and change bars align at every text size with the cap on and off. Tables and code blocks joined the axis on 2026-12-07 (SID-80) and took the page's whole width in SID-94, checked in headless Chromium at 752, 1003, 1504, and 3008 wide; see `VERIFICATION.md`.

### 12. Tabs — code landed, not inspected on a Mac

- The active tab scrolls into view when it changes. A clipped edge of the strip fades.

### 13. Notes — code landed, not inspected on a Mac

- Tighter rows, the project named once above its notes, and `Copy`, `Export`, and `Delete all` under `More`. The only connected session is preselected, as in the composer.

### 14. Copy and small things — code landed, not inspected on a Mac

- Session & Recovery says what recovery does in one sentence, with limits under `Details`, and one primary button. `Delete saved recovery data` shows whenever a recovery file is on disk, including one that cannot be read.
- Standing help lines show when they apply.
- The mode switch shows the source diff as selected during Compare. The Changes label shows text, not Markdown syntax. `Hide` in the composer is named `Hide`. `Trust page scripts` says what it does. The welcome screen leads with its primary button and shows no empty sidebar views. A whole-document request is titled with the document's name. The sidebar's resize handle is easier to hit.
- Built in `src/SessionDialog.tsx`, `src/FeedbackComposer.tsx`, `src/ReviewPanel.tsx`, `src/DevServerDialog.tsx`, `src/Preview.tsx`, `src/ChangesBar.tsx` (`plainLabel`, a label only; `src/changes.ts` is untouched), `src/mode-switch.ts` (`shownChoice`), and `src/App.tsx`.
- Standing lines that moved: the composer's note line shows beside Save as note while it is hovered or focused (and is its hover text); the Notes panel's storage line is under `Details` and shows when there are notes; the dev-server dialog is one sentence about where the page runs, with the rest under `Details`. Kept in view because they guard a fact: the composer's notices about an unsaved draft going to Pi, a live page, and a stale capture; the Copy confirmation, which says Sidelit cannot see whether it was sent. `Trust page scripts` has a visible `What trusting a page allows` note (the page's scripts run in the preview without network, files, or native APIs, can still send the preview's own messages such as a shortcut key, and trust lasts until the tab is left or it is unticked), and shows that it is on beside the checkbox.
- With no folder, document, or server page open the sidebar shows only `Open Folder…`, not four empty views. The welcome screen's order is Open a document (primary), Open Folder…, New Markdown file.


### 15. Inspect and close out

- Build the packaged app and go through every part of this page in Stillwater Deep and Stillwater Light, wide and at 720×480, by pointer and by keyboard. Fix what it shows, each fix on its own.
- Replace the README picture, mark the parts of this page Built, and empty [Built today, to be replaced](#built-today-to-be-replaced).

## How much to show

Agreed on 2026-12-03 (D10 to D12), after a review that listed every element in every view. The rules are shared with Plait and are written in the Stillwater repository; they are repeated here because the steps below are judged against them.

1. **One main action per view.** It is the only control at full weight.
2. **Say each fact once**, in the place the eye already goes for it.
3. **Diagnostics appear when something is wrong or uncertain.** A normal day shows none.
4. **A control appears when its state exists.** The changes bar is the model.
5. **Decide by default.** Use the last answer, and show a picker only when there is a real choice.
6. **Weight follows importance.** A filled button, color, and red are for the main action and for danger about to happen.
7. **One name per thing.**
8. **A new feature gets no new permanent control.** It goes into the palette and the menus first, and earns a visible place by being used every session.

Nothing leaves the app in this pass except three sentences on the welcome page. What leaves the surface is reached in one of four ways:

- **The palette**, on ⌘K: every action in `src/shortcuts.ts` and every switch, by name.
- **The native menus**, which already hold nearly every action.
- **Hover and keyboard focus**, for buttons on a row. A control shown on hover is also shown on focus.
- **Switches**, each off by default and remembered. They are in **View → Show** and in the palette, and **Sidelit → Settings…** lists them.

| Switch | Brings back |
| --- | --- |
| Status Bar | The file path, the save state, and line endings, all the time |
| Request Details | How a selection was matched to the source, when it was captured, the full path, and the session's id |
| Toolbar: Open File | The button |
| Toolbar: Dev Server | The button |
| Toolbar: Inspect | The button on every page, not only where there are elements to pick |
| Toolbar: Notes | The button with no saved notes |

**Show Everything** and **Show Less** in the palette turn all of them on or off.

### 16. Record the decisions

Documentation only: D10 to D12, this section, the table of what is replaced, and the roadmap.

### 17. Switches and the palette — code landed, not inspected on a Mac

- The switches above: one bounded, remembered preference each, read in one place. Changing one does not remount an editor or touch a document (invariant 10).
- **View → Show**, with a check mark on each switch, from the same table as every other menu item.
- The palette: one field over a list. It lists every action in the table with its key, says why an action is off instead of hiding it, and lists the switches. Return runs, Escape closes and returns focus. It is not a second place for document search; Quick Open stays.
- ⌘K pressed inside an HTML or MDX preview reaches the app through the same fixed list of letters (`FRAME_KEYS`); the frame sends only the letter, and the page can neither read the palette nor receive anything back.
- Every action that so far existed only as a toolbar button gets a row in the table, so it has a menu item and a palette entry before step 18 takes the button away.

### 18. The frame — code landed, not inspected on a Mac

- **Toolbar:** the sidebar toggle, `Request`, the mode switch, and a field that opens the palette. `Open File`, `Dev Server`, and the `Actions` menu leave it. `Inspect` shows when the page has elements to pick: HTML, MDX, or a server page. `Notes` shows when there are saved notes. `Save` shows when there is something to save or a conflict to resolve, and the word “Saved” goes.
- **Footer:** absent on a normal day. It appears for an update, the frontmatter and fidelity notices, a CRLF file, the "Updated from disk" notice, and an unavailable file; never for plain unsaved, changed on disk, or a conflict, which the Save button, the tab's mark, and the bar under the tabs already say. The Status Bar switch keeps it always, with the path, the save state, and line endings. It sits in the layout and covers nothing; it appears only on outside events, so the first keystroke changes nothing below the toolbar except the tab's dot.
- **Under the tabs:** the line that repeats the file name goes. A tab's close button shows on hover, on focus, and on the active tab.
- **Sidebar:** the `Requests` tab appears once a request has been sent in this session. With nothing open, `Open Folder…` is on the welcome page only.
- **Welcome page:** the mark, one plain line, the three buttons, and the terminal hint. The two slogans and the feature sentence go.
- **Quick Open:** the switch names the search; the title above it goes.
- Built as `src/frame.ts` (`toolbarItems` and `statusBar`, pure, tested in `tests/frame.test.ts`) read by `src/App.tsx`. The field is a button that opens the palette; it shrinks to its icon at 900px and below. The empty bar and its file name are removed, so a Changes bar or Find arriving moves the text down (known; step 20 settles it). When the footer appears from an outside event the pane gets shorter from the bottom, and the scroll position and the first visible line stay where they were; the items that come and go sit after the steady ones, and the sidebar tabs keep their own width. With its switch on, the status bar keeps its path and its line endings at every width; a CRLF note stays at every width. The Save button is held, with a reason, while a request or Notes is open, as the key and the menu are. The Actions menu and its styles are removed; its three tools are in Tools and the palette.

### 19. Requests and notes — code landed, not inspected on a Mac

- **Where it goes:** with one connected session, a small line, “to pi · *project*”, that opens the picker. With several, the picker. `Refresh` is inside the picker.
- `Discard` is plain text, not red. `Save as note` moves into `More`, beside `Copy as prompt`.
- The second line that repeats the file name goes. With Request Details off, the panel shows the quote and `Reveal selection`; the match, the time, and the path are in `Attached context`.
- **After sending:** the request as text with its state, not the same controls greyed.
- **A settled turn** is named by one phrase that carries the caution, such as “Turn ended, not checked”, wherever that state shows. Invariant 16 still holds: nothing may read as success.
- The word is `Change` everywhere. The Requests tab stops saying “Edit”.
- **Requests tab:** its note about this session shows the first time the tab opens. A row's target is in its details.
- **Notes:** `Reveal` and `Remove` show on hover or focus of a note. The count is in the button: “Send 3 to Pi”. The project heading shows when notes come from more than one project. The session picker follows the rule above.
- Built as `src/request-view.ts` (pure, tested in `tests/request-view.test.ts`: the session line or picker, the context lines, a sent request's state, the Notes button's words) read by `FeedbackComposer.tsx`, `ReviewPanel.tsx`, and `RequestsPanel.tsx`. What is sent to Pi is unchanged.
- The line is used when one session is connected and chosen; several sessions, a choice that is gone, or a list still loading show the picker. With none connected the setup sentence stands alone. `Refresh` is in the picker. It is also beside the setup sentence when no session is connected, and stays with a sent request or a frozen Notes batch while delivery is unconfirmed, so a retry never waits on a stale list.
- A sent request keeps the heights the text box and the foot section had when it was sent (taken once, kept through retries; the text scrolls in its box), so sending changes the panel's size by nothing; focus moves to the state line when the controls it replaces go. `Retry delivery` and `Check receipt` stay while delivery is unconfirmed; `Show in Rex` and `New request` stay after.
- The one phrase is `Turn ended, not checked`, in the mark's word and in the composer, the Requests tab, and Notes. The longer sentence is the mark's hover text. Its mark is the muted tone, not the success color, whether filled or hollow. "Answers appear in Pi" shows once Pi has the request, not beside a failed or unconfirmed delivery. The line “Changed during this request, by Pi or anything else” stays under a finished turn.
- A note's `Edit note`, `Reveal`, and `Remove` are plain muted text, and `Remove` is not red (red is for danger about to happen; removing a note asks nothing). They sit in a column of their own beside the row's first lines, so they never cover the state; they keep their room and show on hover or on focus anywhere in the row, and a touch screen shows them. The Send button keeps one width for any count. The Requests tab's note shows the first time the tab opens in a run of the app.
- Request Details brings back, in place: the match, the capture time, and the path (otherwise under `Attached context`), and a session's Rex id (otherwise shown only when two sessions share a label).
- The file name line shows only when the request's document is not the one on screen, so it never repeats the tab. The one-session line says when that session is busy. `Save as note`'s explanation is a second, smaller line under the item in the `More` menu, and its accessible description and hover text; nothing outside the menu changes while it is open.
- Notes' heading is "Notes" and its count; the limit shows ("15/20") only within five of it. A note's "Captured version needs review" is a quiet muted line with a hollow mark, not a filled band; the acknowledgement checkbox band stays once.
- The sidebar's four tabs (Files, Outline, Changed with a two-digit count, Requests) fit in full on one row at the default width: their padding is 4px and the gap 1px.
- Left as it was: the footer's `Cancel changes` and `Save note` when a saved note is open, and the notices that guard a fact.

### 20. Bars — code landed, not inspected on a Mac

- **Changes bar:** the summary, the excerpt, two plain arrows, `Revert this`, and `Mark reviewed`. `Compare` is in a `More` menu at every width.
- **Preview bar:** no title. Width and height are in a details row with what trusting a page allows.
- **Source:** the strip at the right edge shows only while changes are marked.
- Help text in the two tool dialogs is one line each.
- **Where they sit (D13):** Changes, a walkthrough, Find, a conflict, and the footer are at the bottom edge of the pane, in that order with the footer last. Built as `barStack` in `src/bars.ts`, tested in `tests/bars.test.ts`. The pane gets shorter from the bottom, so scroll and the first visible line stay; a match or stop is scrolled in the shorter pane, so it is never behind a bar. The preview bar stays at the top.
- Built: Previous and Next are the up and down arrows (named Previous change, Next match, and so on). The Changes bar keeps `Revert this` and `Mark reviewed`, with `Compare` and `All unreviewed` under `More` at every width. A walkthrough's place and note share one line. The preview bar has a `Details` button, Refresh, and the trust and bridge ticks; Details holds the size fields, a server page's address, and what trusting a page allows. The Source strip (Monaco's overview ruler) is off until changes are marked. A conflict is a labelled region with its text a status; the footer is a labelled region.
- Left as it was: the empty-bar rule of step 6 is gone with the bar's kept height; the conflict comparison's help line stays at the top of its view; in the MDX split at 900px and below the preview sits under the source, so it moves when a bar shortens the pane.

### 21. Words — landed

- The README is one screen in a plain voice, with a current picture after step 22.
- The user guide keeps the tasks a person does. Reference material (every shortcut, limits, security, recovery) moves to its own pages.
- Done: the README is 150 words and the guide follows the tasks in the order a person meets them. Reference moved to `docs/install.md`, `requests.md`, `interface.md`, `reviewing.md`, `shortcuts.md`, `safety.md`, and `limits.md`. The README picture is unchanged until step 22.
- `tests/menu-table.test.ts` holds the key table, now in `docs/shortcuts.md`, to the code. The README's Mermaid diagram test reads the guide, where the diagram now is.

### 22. Inspect — not started

- Capture every view with the headless harness in Stillwater Deep and Light, wide and at 720×480, with every switch off and with every switch on.
- Look at the packaged app on a Mac, as step 15 does, and record it in `VERIFICATION.md`.

## Needs agreement

One question from the title bar (SID-63, 2026-12-07). Its default stands until it is answered.

- **The window's title.** The title bar is the frame color, and the word “Sidelit” is no longer drawn in it. macOS colors a title for the system's light or dark, not for the theme, so a light theme on a dark system would have a pale title on a pale bar. Default: no title text; the window keeps its name for Mission Control and the Window menu. The other choice is to make the whole app's appearance (menus and dialogs too) follow the theme, and draw the title.

## Direction

Decided on 2026-12-03 (D6), not specified enough to build.

- **Opened from Plait.** After 1.0 (moved on 2026-12-07, when Plait stepped back and Rex and Sidelit became the focus), Plait could hand a Markdown, HTML, or MDX file to Sidelit for editing the rendered page or previewing it.
- **A Plait thread as a destination.** After 1.0, a request could go to a thread in Plait as well as to a Pi session. Plait has not agreed to take messages from another app.
- **Files on another machine.** Sidelit opens files on this computer only. It will open them through its own helper, reached through Rex first and SSH second (ROADMAP 0.13), not through a Plait host.
