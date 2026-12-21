---
name: Sidelit
description: A quiet page for reading, questioning and revisiting technical documents.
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
  reading:
    fontFamily: '"IBM Plex Serif", Georgia, serif'
    fontSize: "20px"
    lineHeight: 1.63
  reading-compact:
    fontFamily: '"IBM Plex Serif", Georgia, serif'
    fontSize: "18px"
    lineHeight: 1.63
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

# Sidelit design guide

**The first thing to judge is a page with no marks on it.** Read three paragraphs before touching a setting. Can you settle into the text? Can you find the next section, inspect a citation and pick up the sentence you left?

Sidelit owns the reading experience, from typography and navigation to annotations and the window itself. [Scorro](docs/document-engine.md) supplies the Markdown page and passage locations.

A single document has one toolbar and no tab strip. Library opens the workspace sidebar. Contents opens the current document’s outline and marks. When a second document arrives, show the tabs in opening order above the toolbar in every mode. Give each document one close button. Use the space below the tabs for the current section or page controls. Keep Document actions at the right and omit editing commands for PDFs. On Home and in Reading, show the source machine, unavailable state and saved PDF page alongside the title. Escape dismisses a control or exits focus mode. Closing the last document returns to Home. Match the surrounding controls to the reader’s chosen paper. The [desktop conventions](#desktop-conventions) still govern the existing app. The three images come from interactive design studies with an adapted technical passage. They show intent. The actual report, ordinary files and real devices determine whether the defaults work.

## The page

Open directly into the document. Give a new reader a small running title, Contents at the left and **Aa**, Bookmark and Focus at the right. Start with the sidebar closed. Let headings, paragraphs and figures do most of the work. An unmarked page has no empty margin boxes, agent prompts or suggested questions.

In narrow Markdown panes, move Bookmark and Focus to Document actions. On phones, place the title between Library and Close above the reading controls. Keep Contents, Find and **Aa** within a tap, with room for Back, Forward and a note draft at the same time.

### Typography

| Role | Starting value | How to judge it |
| --- | --- | --- |
| Prose | IBM Plex Serif, regular, 20px on a laptop and 18px on a phone | Comfortable through a long section, including real italics, symbols and numbers |
| Measure | Up to 33em, 660px at 20px | Roughly 65–75 characters in ordinary English where space permits. Narrow screens get shorter lines |
| Rhythm | Line height 1.63, paragraph gap 0.89em, flush left | Enough space to find the next line and distinguish a paragraph break |
| Headings | Plex Serif medium, title 1.75–2.52em, section 1.57em | Titles wrap naturally. More space above a heading than below it |
| Interface and captions | IBM Plex Sans, typically 14–15px | Legible without competing with the prose. Use tabular numbers in data columns |
| Code | Inconsolata, about 0.9em | Preserve whitespace. Allow a block to scroll sideways inside its own bounds |

Bundle the fonts, italics and license notices for offline use. Keep meaningful fallback fonts for other scripts and missing glyphs. Set prose, code and interface fonts independently. Honor text scaling and reader overrides even when they shorten the measure or change the layout.

### Colors

Start new reader profiles on Paper. Home, Markdown Reading View and PDF tabs share that paper across the title bar, Library, tabs, menus and dialogs. Leave the PDF page itself in its original colors. Use the same panel, text, selection and focus colors for a command whether it opens from the toolbar, keyboard or a context menu.

Settings → Appearance and the reader’s **Aa** panel share the same paper choice. Edit and Source keep their independent interface theme, including the option to follow system appearance. Check each light paper against a dark editor and each dark paper against a light editor. A common palette on both sides can hide a misplaced menu.

| Reading theme | Paper | Ink | Links and focus | Highlight |
| --- | --- | --- | --- | --- |
| Paper | `#FAF8F2` | `#272824` | `#1A655E` | `#F6E4AE` |
| White | `#FFFFFF` | `#191D21` | `#1A655E` | `#F6E4AE` |
| Dusk | `#272522` | `#EAE0CD` | `#A0D2BF` | `#5C4B22` |
| Deep | `#171A24` | `#E0E3EF` | `#83D8D1` | `#51462E` |

Use a quiet underline and question mark for a question, a check and text for an answer. Keep the reader's marks distinct from unsaved edits, search hits, revisions and review decisions. Check contrast in combinations, including selected highlighted text.

### Personalization

**Aa** opens beside the text on a wide screen and within reach of a thumb on a phone. Show theme, font and size first. Offer weight, line spacing, paragraph spacing, measure and alignment. Preview changes on the actual page without tinting the paper behind the controls. Keep the same passage visible. Provide **Restore reading defaults** without clearing marks, the reading position or editor preferences.

Offer independent controls for visible navigation, progress, margin marks and focus behavior. Default to continuous vertical scrolling. Try pagination only if reading sessions reveal a reason. A new choice needs a good default, a way to find it and a way to undo it.

## Navigation

![Contents stays beside the readable page and the equation has one rectangular highlight](docs/images/reader-contents.png)

- **Contents opens a sidebar.** On a wide screen it stays beside a usable, undimmed document. Track the current section as the person scrolls. On a phone slide in from the left and close after a choice. Preserve the current passage across reflow.
- Build an outline from the document hierarchy. Distinguish repeated titles by section and position. Keep bookmarks, open questions, answered questions and notes reachable without mixing them into the heading list.
- **Back returns to where the reader left.** Remember the passage and its position in the viewport at departure. Support nested trips through links, citations, figures and search. Let intentional scrolling interrupt restoration. Never replay an old jump on remount.
- **Focus** hides persistent controls and margin furniture. Leave a discoverable keyboard and touch exit. A tap to restore controls must not also create a mark. Preserve selections and unfinished writing.

## Reading technical material

Math belongs to the line it explains. Give display equations breathing room and keep numbers clear of the expression. Draw one even selection or highlight across the expression, including tall operators and their limits. Keep the underlying source available to copy. Avoid selecting the equation number or duplicate accessibility text by accident.

Align tables, prose, figures and code to the same column. Let wide content expand deliberately without widening the page. Keep captions with figures. Reserve space for late images and diagrams. Provide text alternatives, keyboard controls and a way to zoom back out. Leave unsupported material visible as source with an explanation.

A citation opens a small source preview with the reference, enough context to judge it and an explicit action to follow it. A source name or URL alone is useful when offline. Never invent a quotation. Returning closes the detour at the original sentence.

## The margins

![A laptop reader keeps a question and a linked passage alongside the original sentence](docs/images/reader-question.png)

| Intent | Laptop | Phone |
| --- | --- | --- |
| Work with a paragraph | Click it or focus it with the keyboard | Tap once |
| Pick exact words | Native selection | Native selection with handles |
| Leave a mark | Compact actions near the selection, out of the way | Actions within thumb reach, clear of native controls |
| Open a question | Margin mark or Contents | Same mark or Contents, opening a bottom sheet |
| Follow evidence | Go to the passage, then Back | Go to the passage, then **Back to question** |
| Resume reading | Escape or close | Close or dismiss the sheet |

Choose layouts by the width left **after** the sidebar. Only show full margin notes if there is room for the text and the notes. In a narrow laptop pane or tablet split view use a compact mark. Group nearby marks when they would collide. Keep the target passage visible or show its quote in the sheet. Allow scrolling when the software keyboard is open.

### This answers…

![A phone reader choosing which earlier question a paragraph answers](docs/images/reader-answer.png)

1. **Question** records the selected passage and the reader's words privately. The reader can close it and keep going. A plain highlight needs no explanation.
2. When a question is open, **This answers…** on a later passage offers that question with its original section and wording. Selecting the question connects both ends, marks it answered and leaves the new evidence under the reader's eye. Offer undo.
3. A reader can also link related material without resolving anything. Support adding a thought, reopening a question and visiting either end. Keep the return trip available even when one end is far away.
4. A changed or missing passage shows the previous quote and what could be located. Ask before adopting an uncertain match. Preserve the earlier answer and the reader's decision separately from the state of its supporting evidence.

Keep the common actions short. Explore contradictions and prerequisites after seeing how people use answers. Hide provider actions until configured. Asking a private question never sends it anywhere.

## Accessibility and verification

Every control needs an accessible name and visible focus. Use semantic headings, native selection, meaningful links and a sensible reading order. Support reduced motion and larger type. Aim for 44px touch targets. Avoid hover-only actions. Test VoiceOver and a real software keyboard. Keep draft text through a dismissal and restore focus to the originating passage.

The studies use H, N and Q on a selection. Resolve conflicts against the [shortcut table](docs/shortcuts.md) before adopting them. Let people disable single-key shortcuts. Never intercept typing in a field, editor or input method.

Check the [reading trial](docs/reading-trial.md) in both light and dark themes. A screenshot can catch a clipped equation. It cannot establish that a return jump feels right.

## Desktop conventions

The frontmatter retains the Stillwater Deep and Light roles and the existing desktop component sizes. The new `reading` roles describe the proposed reader. In 1.0.4 Markdown still defaults to Plex Sans at 16px with 1.5 line height. Keep existing settings, themes and window behavior intact during the trial.

- **Colors.** Use the roles in `src/style.css` and the [Stillwater design language](https://github.com/mostlyheath/stillwater/blob/main/APPS.md). Preserve Stillwater, Deep, Light and the two Fold themes. Reserve shadows for floating controls. Keep warnings about disclosure or execution beside the action.
- **Layout.** The desktop minimum is 720×480. Keep the chrome spacing scale of 4, 8, 12, 16, 24 and 32px, plus 2 and 6 inside controls. The page owns its gutters. Cap line length even in a full-width window. Test tiled widths of 752, 1003 and 1504px as well as 1180 and 3008px.
- **Navigation.** Preserve the shared action table for menus, shortcuts and Help. A focused tab closes with Delete or Backspace and still goes through the usual draft checks. Keep the request destination, unsent words and delivery status available when a panel collapses.
- **Stability.** Font and appearance changes keep the editor mounts, models, drafts and selections. Keep waiting controls in place as results appear. Respect the [safety invariants](docs/safety-invariants.md) in every view, including error and recovery screens.

See the [1.0.4 design record](https://github.com/mostlyheath/sidelit/blob/v1.0.4/DESIGN.md) for the original shell specifications, component decisions and rebuild history. [Architecture](docs/architecture.md) describes the implementation.
