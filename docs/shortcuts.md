# Menus and keys

[Guide](user-guide.md) · [Overview](../README.md)

The test suite checks this table against the code.

Every action is in a native menu, with its key where it has one. **Show me…** and **Use as evidence** appear beside a selection and in the ⌘K palette. The menu bar shows the appearance, both themes, font, and document mode with a check mark, and greys out what does not apply (while a dialog is open, most items; while a request or Notes is open, everything except the few that serve the panel, so Save, Save As, and Close Tab wait until it is closed, and so does the toolbar's Save button): a tool that needs a document while none is open, **Edit** for an HTML page or a Markdown document over 256 KiB, **Export as HTML** and **Print** for anything but a Markdown page Read can draw, **Find Next** while Find is closed. This list is also in **Help → Keyboard Shortcuts**.

| Action | Menu | Key |
| --- | --- | --- |
| Settings… | Sidelit | Cmd/Ctrl+, |
| Check for Updates… | Sidelit | None |
| Install Command Line Tool… | Sidelit | None |
| Notify When a Document Arrives | Sidelit | None |
| Quit Sidelit | Sidelit | Cmd/Ctrl+Q |
| New File… | File | Cmd/Ctrl+N |
| Open File… | File | Cmd/Ctrl+O |
| Open Folder… | File | Cmd/Ctrl+Shift+O |
| Open on Another Machine… | File | None |
| Read Markdown from Clipboard | File | None |
| Quick Open… | File | Cmd/Ctrl+P |
| Save | File | Cmd/Ctrl+S |
| Save As… | File | Cmd/Ctrl+Shift+S |
| Close Tab | File | Cmd/Ctrl+W |
| Session & Recovery… | File | None |
| Export as HTML… | File | None |
| Print… | File | Cmd/Ctrl+Shift+P |
| Undo | Edit | Cmd/Ctrl+Z |
| Redo | Edit | Cmd/Ctrl+Shift+Z |
| Command Palette… | View | Cmd/Ctrl+K |
| Show Sidebar | View | Cmd/Ctrl+Shift+E |
| Read | View | Cmd/Ctrl+1 |
| Edit | View | Cmd/Ctrl+2 |
| Source | View | Cmd/Ctrl+3 |
| Switch Between Read and Source | View | Cmd/Ctrl+Backslash |
| Open Scorro Reader | View | None |
| Find in Document… | View | Cmd/Ctrl+F |
| Find Next | View | Cmd/Ctrl+G |
| Find Previous | View | Cmd/Ctrl+Shift+G |
| System | View → Appearance | None |
| Light | View → Appearance | None |
| Dark | View → Appearance | None |
| Stillwater Light | View → Appearance → Light Theme | None |
| Fold Light | View → Appearance → Light Theme | None |
| Stillwater Deep | View → Appearance → Dark Theme | None |
| Stillwater | View → Appearance → Dark Theme | None |
| Fold Dark | View → Appearance → Dark Theme | None |
| Increase | View → Text Size | Cmd/Ctrl+Plus |
| Decrease | View → Text Size | Cmd/Ctrl+Minus |
| Reset to 16px | View → Text Size | Cmd/Ctrl+0 |
| IBM Plex Sans | View → Interface Font | None |
| System | View → Interface Font | None |
| Full Width | View | None |
| Refresh Preview | View | Cmd/Ctrl+Shift+R |
| Status Bar | View → Show | None |
| Request Details | View → Show | None |
| Toolbar: Open File | View → Show | None |
| Toolbar: Dev Server | View → Show | None |
| Toolbar: Inspect | View → Show | None |
| Toolbar: Notes | View → Show | None |
| Back | Go | Cmd+Ctrl+Left |
| Forward | Go | Cmd+Ctrl+Right |
| Search in Files… | Tools | Cmd/Ctrl+Shift+F |
| Compare with Commit… | Tools | None |
| Check Links… | Tools | None |
| Inspect Element | Tools | Cmd/Ctrl+Shift+I |
| Request… | Tools | Cmd/Ctrl+Shift+A |
| Notes | Tools | None |
| Clear Request History… | Tools | None |
| Dev Server… | Tools | None |
| Next Change | Tools | F8 or Cmd+Ctrl+Down |
| Previous Change | Tools | Shift+F8 or Cmd+Ctrl+Up |
| Next Walkthrough Stop | Tools | F9 or Cmd+Ctrl+Alt+Right |
| Previous Walkthrough Stop | Tools | Shift+F9 or Cmd+Ctrl+Alt+Left |
| Set Up Agents… | Tools | None |
| Keyboard Shortcuts | Help | None |
| Copy Diagnostics | Help | None |
| Send the request | In a request | Cmd/Ctrl+Enter |
| Choose where the request goes | In a request | Cmd/Ctrl+Shift+T |
| Cancel Show me, dismiss inspection or a selection, hide the request, or close Find | Any editor or panel | Esc |
| Close the focused tab (Backspace too) | On a tab | Delete |
| Bold | In rendered text | Cmd/Ctrl+B |
| Italic | In rendered text | Cmd/Ctrl+I |
| Add or edit a link | With text selected in Edit | Cmd/Ctrl+K |
| Find in Source | In Source | Cmd/Ctrl+F |
| Replace in Source | In Source | Cmd/Ctrl+Alt+F |

Markdown opens in Scorro by default, including plain host and CLI handoffs. **Read** (⌘1) opens the current Markdown buffer in Scorro. To use the classic reader, turn off **Settings → General → Use Scorro for Markdown Reading**. From an editor tab, choose **View → Open Scorro Reader** or search for “Scorro” in the command palette. The reader shows the current draft. Use **Close reader** to return to the original view. **Esc** dismisses any open reader controls first, then closes the reader. Edit and Source keep their usual behavior outside the reader.

Over a document, the back and forward buttons on a mouse also run **Back** and **Forward**.

With another machine in use, Control+M opens the machine menu at the top of the sidebar. With one Mac there is no machine menu, and Help does not list the key.

One sidebar workspace is active at a time. Opening the first file uses its parent folder. Files outside that root become standalone tabs. Explicit Open Folder replaces only the sidebar root, not the open drafts.
