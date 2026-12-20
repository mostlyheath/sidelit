use serde::Deserialize;
use std::{collections::HashMap, sync::Mutex};
use tauri::{
    menu::{
        CheckMenuItem, IsMenuItem, Menu, MenuItem, PredefinedMenuItem, Submenu, SubmenuBuilder,
        HELP_SUBMENU_ID,
    },
    AppHandle, Emitter, Manager, State, Wry,
};

// The menu is data, so its ids, keys, and state can be tested without a window. A click emits the item's id as
// `menu-action`; `src/shortcuts.ts` is the other half of the table, and `tests/shortcuts.test.tsx` holds the two
// to each other. Native Undo and Redo are our own items: WebKit's undo manager does not own the editors' history.
pub struct Spec {
    pub id: &'static str,
    pub label: &'static str,
    pub accel: Option<&'static str>,
    pub check: bool,
}

pub enum Entry {
    Item(Spec),
    Separator,
    About,
    Cut,
    Copy,
    Paste,
    SelectAll,
    Sub(&'static str, &'static [Entry]),
}

pub struct Top {
    pub title: &'static str,
    pub entries: &'static [Entry],
}

const fn item(id: &'static str, label: &'static str, accel: Option<&'static str>) -> Entry {
    Entry::Item(Spec {
        id,
        label,
        accel,
        check: false,
    })
}

const fn check(id: &'static str, label: &'static str, accel: Option<&'static str>) -> Entry {
    Entry::Item(Spec {
        id,
        label,
        accel,
        check: true,
    })
}

pub const MENUS: &[Top] = &[
    Top {
        title: "Sidelit",
        entries: &[
            Entry::About,
            item("settings", "Settings…", Some("CmdOrCtrl+,")),
            item("updates", "Check for Updates…", None),
            item("command-line", "Install Command Line Tool…", None),
            check("notify", "Notify When a Document Arrives", None),
            item("quit", "Quit Sidelit", Some("CmdOrCtrl+Q")),
        ],
    },
    Top {
        title: "File",
        entries: &[
            item("new", "New File…", Some("CmdOrCtrl+N")),
            item("open", "Open File…", Some("CmdOrCtrl+O")),
            item("folder", "Open Folder…", Some("CmdOrCtrl+Shift+O")),
            item("remote", "Open on Another Machine…", None),
            item("clipboard", "Read Markdown from Clipboard", None),
            item("quick", "Quick Open…", Some("CmdOrCtrl+P")),
            item("save", "Save", Some("CmdOrCtrl+S")),
            item("save-as", "Save As…", Some("CmdOrCtrl+Shift+S")),
            item("close", "Close Tab", Some("CmdOrCtrl+W")),
            item("session", "Session & Recovery…", None),
            Entry::Separator,
            item("export-html", "Export as HTML…", None),
            item("print", "Print…", Some("CmdOrCtrl+Shift+P")),
        ],
    },
    Top {
        title: "Edit",
        entries: &[
            item("undo", "Undo", Some("CmdOrCtrl+Z")),
            item("redo", "Redo", Some("CmdOrCtrl+Shift+Z")),
            Entry::Separator,
            Entry::Cut,
            Entry::Copy,
            Entry::Paste,
            Entry::SelectAll,
        ],
    },
    Top {
        title: "View",
        entries: &[
            item("palette", "Command Palette…", Some("CmdOrCtrl+K")),
            Entry::Separator,
            check("sidebar", "Show Sidebar", Some("CmdOrCtrl+Shift+E")),
            Entry::Separator,
            check("mode-read", "Read", Some("CmdOrCtrl+1")),
            check("mode-edit", "Edit", Some("CmdOrCtrl+2")),
            check("mode-source", "Source", Some("CmdOrCtrl+3")),
            item(
                "mode-toggle",
                "Switch Between Read and Source",
                Some("CmdOrCtrl+\\"),
            ),
            item("scorro", "Open Scorro Reader", None),
            Entry::Separator,
            item("find", "Find in Document…", Some("CmdOrCtrl+F")),
            item("find-next", "Find Next", Some("CmdOrCtrl+G")),
            item("find-prev", "Find Previous", Some("CmdOrCtrl+Shift+G")),
            Entry::Separator,
            Entry::Sub(
                "Appearance",
                &[
                    check("appearance-system", "System", None),
                    check("appearance-light", "Light", None),
                    check("appearance-dark", "Dark", None),
                    Entry::Separator,
                    Entry::Sub(
                        "Light Theme",
                        &[
                            check("theme-stillwater-light", "Stillwater Light", None),
                            check("theme-light", "Fold Light", None),
                        ],
                    ),
                    Entry::Sub(
                        "Dark Theme",
                        &[
                            check("theme-stillwater-deep", "Stillwater Deep", None),
                            check("theme-stillwater", "Stillwater", None),
                            check("theme-dark", "Fold Dark", None),
                        ],
                    ),
                ],
            ),
            Entry::Sub(
                "Text Size",
                &[
                    item("size-up", "Increase", Some("CmdOrCtrl+=")),
                    item("size-down", "Decrease", Some("CmdOrCtrl+-")),
                    item("size-reset", "Reset to 16px", Some("CmdOrCtrl+0")),
                ],
            ),
            Entry::Sub(
                "Interface Font",
                &[
                    check("font-plex", "IBM Plex Sans", None),
                    check("font-system", "System", None),
                ],
            ),
            Entry::Separator,
            check("full-width", "Full Width", None),
            item("refresh", "Refresh Preview", Some("CmdOrCtrl+Shift+R")),
            Entry::Separator,
            Entry::Sub(
                "Show",
                &[
                    check("show-status-bar", "Status Bar", None),
                    check("show-request-details", "Request Details", None),
                    Entry::Separator,
                    check("show-toolbar-open-file", "Toolbar: Open File", None),
                    check("show-toolbar-dev-server", "Toolbar: Dev Server", None),
                    check("show-toolbar-inspect", "Toolbar: Inspect", None),
                    check("show-toolbar-notes", "Toolbar: Notes", None),
                ],
            ),
        ],
    },
    Top {
        title: "Go",
        entries: &[
            item("back", "Back", Some("Cmd+Ctrl+Left")),
            item("forward", "Forward", Some("Cmd+Ctrl+Right")),
        ],
    },
    Top {
        title: "Tools",
        entries: &[
            item("search", "Search in Files…", Some("CmdOrCtrl+Shift+F")),
            item("compare", "Compare with Commit…", None),
            item("links", "Check Links…", None),
            Entry::Separator,
            check("inspect", "Inspect Element", Some("CmdOrCtrl+Shift+I")),
            item("request", "Request…", Some("CmdOrCtrl+Shift+A")),
            item("notes", "Notes", None),
            item("clear-history", "Clear Request History…", None),
            item("server", "Dev Server…", None),
            Entry::Separator,
            item("change-next", "Next Change", Some("F8")),
            item("change-prev", "Previous Change", Some("Shift+F8")),
            item("stop-next", "Next Walkthrough Stop", Some("F9")),
            item("stop-prev", "Previous Walkthrough Stop", Some("Shift+F9")),
            Entry::Separator,
            item("agents", "Set Up Agents…", None),
        ],
    },
    Top {
        title: "Help",
        entries: &[
            item("shortcuts", "Keyboard Shortcuts", None),
            item("diagnostics", "Copy Diagnostics", None),
        ],
    },
];

/// Every item the menu can emit, in menu order.
pub fn specs() -> Vec<&'static Spec> {
    fn walk(entries: &'static [Entry], out: &mut Vec<&'static Spec>) {
        for entry in entries {
            match entry {
                Entry::Item(spec) => out.push(spec),
                Entry::Sub(_, inner) => walk(inner, out),
                _ => {}
            }
        }
    }
    let mut out = Vec::new();
    for top in MENUS {
        walk(top.entries, &mut out);
    }
    out
}

/// What the window says about itself: which items are off and which check marks are on.
#[derive(Clone, Default, Deserialize)]
pub struct MenuState {
    #[serde(default)]
    pub checked: Vec<String>,
    #[serde(default)]
    pub disabled: Vec<String>,
}

#[derive(Debug, PartialEq, Eq)]
pub struct Update {
    pub id: &'static str,
    pub enabled: bool,
    // None for an item that has no check mark.
    pub checked: Option<bool>,
}

/// The state of every item for a given window state. Items the window does not name are on and unchecked.
pub fn plan(state: &MenuState) -> Vec<Update> {
    specs()
        .into_iter()
        .map(|spec| Update {
            id: spec.id,
            enabled: !state.disabled.iter().any(|id| id == spec.id),
            checked: spec
                .check
                .then(|| state.checked.iter().any(|id| id == spec.id)),
        })
        .collect()
}

enum Handle {
    Plain(MenuItem<Wry>),
    Check(CheckMenuItem<Wry>),
}

pub struct Menus {
    items: HashMap<&'static str, Handle>,
    last: Mutex<MenuState>,
}

impl Menus {
    fn apply(&self, state: &MenuState) -> tauri::Result<()> {
        for update in plan(state) {
            match self.items.get(update.id) {
                Some(Handle::Plain(item)) => item.set_enabled(update.enabled)?,
                Some(Handle::Check(item)) => {
                    item.set_enabled(update.enabled)?;
                    item.set_checked(update.checked.unwrap_or(false))?;
                }
                None => {}
            }
        }
        Ok(())
    }
}

fn build(
    app: &AppHandle,
    entries: &'static [Entry],
    handles: &mut HashMap<&'static str, Handle>,
) -> tauri::Result<Vec<Box<dyn IsMenuItem<Wry>>>> {
    let mut out: Vec<Box<dyn IsMenuItem<Wry>>> = Vec::new();
    for entry in entries {
        match entry {
            Entry::Item(spec) if spec.check => {
                let item =
                    CheckMenuItem::with_id(app, spec.id, spec.label, true, false, spec.accel)?;
                handles.insert(spec.id, Handle::Check(item.clone()));
                out.push(Box::new(item));
            }
            Entry::Item(spec) => {
                let item = MenuItem::with_id(app, spec.id, spec.label, true, spec.accel)?;
                handles.insert(spec.id, Handle::Plain(item.clone()));
                out.push(Box::new(item));
            }
            Entry::Separator => out.push(Box::new(PredefinedMenuItem::separator(app)?)),
            Entry::About => out.push(Box::new(PredefinedMenuItem::about(
                app,
                Some("About Sidelit"),
                None,
            )?)),
            Entry::Cut => out.push(Box::new(PredefinedMenuItem::cut(app, None)?)),
            Entry::Copy => out.push(Box::new(PredefinedMenuItem::copy(app, None)?)),
            Entry::Paste => out.push(Box::new(PredefinedMenuItem::paste(app, None)?)),
            Entry::SelectAll => out.push(Box::new(PredefinedMenuItem::select_all(app, None)?)),
            Entry::Sub(title, inner) => {
                let children = build(app, inner, handles)?;
                let refs: Vec<&dyn IsMenuItem<Wry>> = children.iter().map(|c| c.as_ref()).collect();
                out.push(Box::new(Submenu::with_items(app, *title, true, &refs)?));
            }
        }
    }
    Ok(out)
}

pub fn install(app: &AppHandle) -> tauri::Result<()> {
    let mut handles = HashMap::new();
    let mut tops: Vec<Submenu<Wry>> = Vec::new();
    for top in MENUS {
        let children = build(app, top.entries, &mut handles)?;
        let refs: Vec<&dyn IsMenuItem<Wry>> = children.iter().map(|c| c.as_ref()).collect();
        // Tauri registers the submenu with this id as macOS's Help menu once the menu is installed app-wide.
        // Doing it here, before the menu is the app's main menu, finds nothing to register.
        let submenu = if top.title == "Help" {
            SubmenuBuilder::with_id(app, HELP_SUBMENU_ID, top.title).build()?
        } else {
            SubmenuBuilder::new(app, top.title).build()?
        };
        for item in refs {
            submenu.append(item)?;
        }
        tops.push(submenu);
    }
    let refs: Vec<&dyn IsMenuItem<Wry>> = tops.iter().map(|t| t as &dyn IsMenuItem<Wry>).collect();
    app.set_menu(Menu::with_items(app, &refs)?)?;
    app.manage(Menus {
        items: handles,
        last: Mutex::new(MenuState::default()),
    });
    app.on_menu_event(|app, event| {
        let _ = app.emit("menu-action", event.id().as_ref());
        // A check item flips itself when clicked; the window decides what is checked, so put it back.
        if let Some(menus) = app.try_state::<Menus>() {
            if let Ok(last) = menus.last.lock() {
                let _ = menus.apply(&last);
            }
        }
    });
    Ok(())
}

/// Refuse a state that names an item the menu does not have, or more entries than it has items.
pub fn validate(state: &MenuState) -> Result<(), String> {
    let known: Vec<&str> = specs().iter().map(|s| s.id).collect();
    if state.checked.len() > known.len() || state.disabled.len() > known.len() {
        return Err("The menu state names more items than the menu has.".into());
    }
    for id in state.checked.iter().chain(&state.disabled) {
        if !known.contains(&id.as_str()) {
            return Err("The menu state names an item the menu does not have.".into());
        }
    }
    Ok(())
}

#[tauri::command]
pub fn set_menu_state(menus: State<Menus>, state: MenuState) -> Result<(), String> {
    validate(&state)?;
    menus.apply(&state).map_err(|e| e.to_string())?;
    *menus.last.lock().map_err(|e| e.to_string())? = state;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashSet;

    #[test]
    fn ids_are_unique_and_every_label_is_filled() {
        let specs = specs();
        let ids: HashSet<_> = specs.iter().map(|s| s.id).collect();
        assert_eq!(ids.len(), specs.len());
        assert!(specs
            .iter()
            .all(|s| !s.label.is_empty() && !s.id.is_empty()));
    }

    // muda drops an accelerator it cannot parse without saying so, so check the grammar here.
    #[test]
    fn accelerators_use_words_the_menu_library_knows_and_no_two_items_share_one() {
        let mods = ["CmdOrCtrl", "Cmd", "Ctrl", "Alt", "Shift"];
        let named = ["F8", "F9", "Left", "Right", "\\", "=", "-", ","];
        let mut seen = HashSet::new();
        for spec in specs() {
            let Some(accel) = spec.accel else { continue };
            assert!(seen.insert(accel), "{accel} is on two items");
            let parts: Vec<&str> = accel.split('+').collect();
            // "CmdOrCtrl+=" and "CmdOrCtrl+-" end in a symbol, so split on the first plus after the modifiers.
            let (key, rest) = parts.split_last().unwrap();
            assert!(rest.iter().all(|m| mods.contains(m)), "{accel}");
            assert!(
                (key.len() == 1
                    && key
                        .chars()
                        .all(|c| c.is_ascii_uppercase() || c.is_ascii_digit()))
                    || named.contains(key),
                "{accel}"
            );
        }
    }

    #[test]
    fn the_window_state_decides_every_item() {
        let state = MenuState {
            checked: vec!["theme-dark".into(), "sidebar".into(), "save".into()],
            disabled: vec!["find".into(), "compare".into(), "scorro".into()],
        };
        let plan = plan(&state);
        let by = |id: &str| plan.iter().find(|u| u.id == id).unwrap();
        assert_eq!(by("theme-dark").checked, Some(true));
        assert_eq!(by("theme-light").checked, Some(false));
        assert_eq!(by("sidebar").checked, Some(true));
        // Only check items carry a mark, whatever the window says.
        assert_eq!(by("save").checked, None);
        assert!(!by("find").enabled && !by("compare").enabled);
        // The opt-in reader can be off without disabling Read or changing its check mark.
        assert!(!by("scorro").enabled && by("mode-read").enabled);
        assert_eq!(by("scorro").checked, None);
        assert!(by("undo").enabled && by("quit").enabled);
        assert_eq!(plan.len(), specs().len());
    }

    #[test]
    fn a_state_that_names_an_unknown_item_is_refused_and_not_kept() {
        let bad = |checked: &[&str], disabled: &[&str]| MenuState {
            checked: checked.iter().map(|s| s.to_string()).collect(),
            disabled: disabled.iter().map(|s| s.to_string()).collect(),
        };
        assert!(validate(&bad(&[], &["typo"])).is_err());
        assert!(validate(&bad(&["nope"], &[])).is_err());
        let many = vec!["find"; specs().len() + 1];
        assert!(validate(&bad(&[], &many)).is_err());
        assert!(validate(&bad(&["sidebar", "theme-dark"], &["find", "compare"])).is_ok());
        assert!(validate(&MenuState::default()).is_ok());
    }

    #[test]
    fn an_empty_state_leaves_everything_on_and_nothing_checked() {
        for update in plan(&MenuState::default()) {
            assert!(update.enabled);
            assert_ne!(update.checked, Some(true));
        }
    }

    #[test]
    fn the_menus_the_design_names_exist() {
        let titles: Vec<_> = MENUS.iter().map(|m| m.title).collect();
        assert_eq!(
            titles,
            ["Sidelit", "File", "Edit", "View", "Go", "Tools", "Help"]
        );
    }
}
