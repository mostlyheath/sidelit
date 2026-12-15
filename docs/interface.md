# Interface in detail

[Guide](user-guide.md) · [Overview](../README.md)

What the toolbar, sidebar, tabs, menus, and View settings do.

## Windows, tabs, and View settings

- **File → Open File… / Open Folder…** use native dialogs. The welcome page has both as buttons.
- The toolbar holds the sidebar button, **Request**, the **Read · Edit · Source** switch, and a field that opens the command palette. Other buttons show when they apply: **Inspect** on HTML, MDX, and server pages, **Notes** once there are saved notes, and **Save** when there is something to save or a conflict to resolve. **Open File** and **Dev Server** are off the toolbar; their switches in **View → Show** bring them back. Every one of them is still in the menus and the palette: **File → Open File…**, **Tools → Dev Server…**, **Tools → Inspect Element**, **Tools → Notes**, **Tools → Search in Files…**, **Tools → Compare with Commit…**, and **Tools → Check Links…**. Appearance, text size, and the interface font are under **View**.
- **File → New File… / Save As…** use a native save dialog and require a new filename. New File creates an empty Markdown file. Save As opens a saved copy and keeps the original draft.
- **Quick Open** (`Cmd/Ctrl+P`) searches supported document filenames and paths within the current workspace. Use the arrow keys and Enter to open a match. Large searches report incomplete results; narrow the query.
- Click a file in the sidebar. Folders expand on demand. `.git`, `node_modules`, `target`, `dist`, `build`, `.next`, and `.cache` are excluded.
- The file tree is one Tab stop. Inside it, Up and Down move between rows, Right opens a folder or steps into it, Left closes it or goes to its parent, Home and End go to the first and last row, and Enter or Space opens the row. The tab strip is one Tab stop too: Left and Right move between tabs, Home and End go to the first and last, and Enter or Space opens the tab. Close a tab with `Cmd/Ctrl+W`. Tab leaves the list; it does not step through every row.
- Resize the sidebar by dragging its edge, or focus the edge and press the arrow keys. The toolbar button collapses it. In a window under 860 pixels wide the sidebar closes by itself; the toolbar button opens it again. It reopens by itself when the window widens, unless you had closed it.
- When there are more tabs than fit, the strip scrolls to the tab you switch to or open, and a clipped edge fades. Switching tabs never changes a document.
- Tabs keep their unsaved drafts. A sand dot marks an unsaved change, a hollow sand ring a file that changed on disk, a sand diamond a conflict, a coral diamond a file that is unavailable, and an accent dot a document that changed since you last reviewed it. The same mark shows beside the file in the sidebar. A conflict or a changed file says its words in the conflict bar at the bottom edge of the document. A tab's close button shows on the active tab, on hover, and when the tab has focus. Changed words in a changed passage are underlined with dots, Find matches are outlined, and the current match is filled.
- **Read** is a reading view for Markdown (choose **Edit** to enable Crepe editing) and an isolated preview for HTML/MDX. Markdown supports CommonMark/GFM headings, lists, tasks, tables, quotes, links, images, and code. HTML/MDX previews include text selection, element inspection, local image/CSS asset resolution, and viewport controls.
- During a **Compare** the editor shows source text, since a comparison is a diff of source. The Changes line in the bar shows the passage as plain text, without list, heading, or emphasis marks.
- **Source** is Monaco, with line numbers, wrapping, find/replace, and undo/redo. The strip at its right edge shows only while changes are marked. It loads only when Source or Compare first opens. In Source, Cmd/Ctrl+K opens the command palette, so the editor's own Cmd/Ctrl+K key combinations are not available.
- **Save** is explicit. The toolbar shows **Save**, filled, when there is something to save, and **Save Merged** while a conflict comparison is open. A file that changed on disk shows a plain **Save** until you compare. When the document is clean and unchanged on disk there is no Save button. Pressing Cmd/Ctrl+S on a clean document does nothing to the file. While a request or Notes is open the button is held, with the reason as its hover text, as the key and the menu item are. Optional recovery writes a separate checkpoint, never an automatic save over your Markdown files.
- **Help → Copy Diagnostics** copies a short plain-text report for a bug report. See [When Sidelit fails](safety.md#when-sidelit-fails) for what it holds and what it leaves out.
- **Check for Updates** is in the native Sidelit menu. An update offers **Install & Restart**; it never silently restarts an editor with a draft.
- **View → Appearance** offers **System** (follow your Mac), **Light**, and **Dark**. **Light Theme** offers Stillwater Light and Fold Light. **Dark Theme** offers Stillwater Deep, Stillwater, and Fold Dark. Changing a theme leaves the other theme and the appearance setting alone. New installations open in Dark with Stillwater Deep. The Stillwater themes match the [terminal themes of the same names](https://github.com/mostlyheath/stillwater): an indigo-slate ground, frost focus and links, and an orchid cursor. Fold Dark and Fold Light are the amber themes earlier versions called Dark and Light. A theme you already chose is kept. HTML/dev-server content retains its own styling.
- HTML/MDX refreshes keep your reading position using a visible content anchor with a pixel fallback, including up to eight separately scrolled containers. The bounded in-memory cache also survives switching tabs or Read/Source. Scroll restoration yields to your input; deleted/restructured anchors fall back to coordinates. Development-server reloads use the same behavior when the bridge is enabled and the route is unchanged. View state does not persist across app restarts.
- Rendered text uses **IBM Plex Sans**. Source, inline code, code blocks, and Compare use **Inconsolata**. Both fonts are bundled locally, including IBM Plex Sans italics; no network or font installation is needed.
- **View → Interface Font** chooses the font for menus, buttons, and labels: **IBM Plex Sans**, the default, or **System**. It is kept on this device like the theme, takes effect at once, and does not change the document's font, its text, or the open editors.
- **View → Full Width** removes the line-length limit. By default, paragraphs, headings, lists, and quotes in the rendered page share one centered page that grows with the window up to about 90 characters wide. A table or a code block is exactly as wide as that page, and one whose content is wider scrolls sideways inside it. The choice is kept on this device like the theme, takes effect at once, and does not change the document or the open editors. It applies to the MDX preview too.
- Use **View → Text Size** (**Increase**, **Decrease**, **Reset to 16px**) to set document text size from 12–28px. The setting is shared across editing modes and retained across launches; it does not change Markdown, undo history, or the shell's text size.

### The command palette and the Show switches

With words selected in **Edit**, Cmd/Ctrl+K and **View → Command Palette…** open the link field for those words. Click **Search commands** in the toolbar to open the palette while keeping the selection.

**View → Command Palette…** (Cmd/Ctrl+K) opens one text field over a list of the actions in the menus (not Command Palette itself). In an HTML, MDX, or server preview the key does not reach the app while the page has focus; use the menu or the toolbar field. Each row shows the action, the menu it is in, and its key. Type words from the name or the menu, in any order, to narrow the list. Up and Down move. Return runs the highlighted row. An action that would do nothing right now, such as Next Match with a single match, the last stop's Next, or Switch Between Read and Source on a page kept in Source, is greyed with its reason. Esc closes the palette and puts the cursor back where it was. It works in Read, Edit, and Source, and a request or Notes panel that is open stays as it was. It does not search documents; Quick Open does that.

An action that does not apply is listed dimmed, with the reason under it. Choosing it does nothing.

**View → Show** holds six switches, all off by default. Each is kept on this device. They change only what is drawn, never a document or an editor.

- **Status Bar**
- **Request Details**
- **Toolbar: Open File**
- **Toolbar: Dev Server**
- **Toolbar: Inspect**
- **Toolbar: Notes**

A switch brings back what the quiet default leaves out, in place:

- **Status Bar** shows the file path, the save state with its words, and the line endings all the time. Without it the bar is absent on a normal day. Typing never brings it: the Save button and the tab's dot say a draft is unsaved, and the conflict bar at the bottom edge says a file changed on disk. It appears, for as long as it applies, for an update, the frontmatter and fidelity notes, a file with CRLF line endings, an "Updated from disk" notice, and an unavailable file. With the Changes bar up, the "Updated from disk" notice is said in that bar's row instead, so there is no second row for it.
- **Toolbar: Open File** and **Toolbar: Dev Server** put those buttons back.
- **Toolbar: Inspect** shows Inspect on every page, not only HTML, MDX, and server pages.
- **Toolbar: Notes** shows the Notes button when there are no saved notes.
- **Request Details** shows, in place, how a selection was matched to the source, when it was captured, the document's full path, and the session's Rex id. Without it they are under **Attached context** and in a request's details.

In the palette each switch reads "Show …" or "Hide …". **Show Everything** turns all six on. **Show Less** turns all six off.
