use serde::Serialize;

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SystemFonts {
    version: u8,
    families: Vec<String>,
    fixed: Vec<String>,
}

#[cfg(any(test, all(target_os = "macos", not(feature = "desktop-test"))))]
fn family_names(names: impl Iterator<Item = String>) -> Vec<String> {
    let mut names: Vec<_> = names
        .filter(|name| {
            !name.trim().is_empty()
                && !name.starts_with('.')
                && !name.chars().any(char::is_control)
                && name.chars().count() <= 128
        })
        .map(|name| (name.to_lowercase(), name))
        .collect();
    // Break case ties by the original spelling so enumeration order cannot change the list.
    names.sort_unstable();
    names.dedup_by(|a, b| a.0 == b.0);
    names
        .into_iter()
        .take(2_000)
        .map(|(_, name)| name)
        .collect()
}

// Synchronous Tauri commands run on the main thread, as NSFontManager requires. Asking takes about a quarter of a
// second on a Mac, so the list is read once a run; a font installed later is listed after a restart.
#[tauri::command]
pub fn system_fonts() -> SystemFonts {
    static LISTED: std::sync::OnceLock<SystemFonts> = std::sync::OnceLock::new();
    LISTED.get_or_init(list).clone()
}

fn list() -> SystemFonts {
    #[cfg(all(target_os = "macos", not(feature = "desktop-test")))]
    let (families, fixed) = installed();
    #[cfg(any(not(target_os = "macos"), feature = "desktop-test"))]
    let (families, fixed) = (Vec::new(), Vec::new());
    SystemFonts {
        version: 1,
        families,
        fixed,
    }
}

#[cfg(all(target_os = "macos", not(feature = "desktop-test")))]
fn installed() -> (Vec<String>, Vec<String>) {
    use objc2::MainThreadMarker;
    use objc2_app_kit::{NSFontManager, NSFontTraitMask};
    use objc2_foundation::NSString;

    // Off the main thread the window offers only the default and System, rather than the app stopping.
    let Some(main_thread) = MainThreadMarker::new() else {
        return (Vec::new(), Vec::new());
    };
    let manager = NSFontManager::sharedFontManager(main_thread);
    let available = manager.availableFontFamilies();
    let families =
        family_names((0..available.count()).map(|i| available.objectAtIndex(i).to_string()));
    let regular = NSFontTraitMask::UnboldFontMask | NSFontTraitMask::UnitalicFontMask;
    let fixed = families
        .iter()
        .filter(|name| {
            // On NSFontManager's weight scale, 5 requests the normal or book face.
            manager
                .fontWithFamily_traits_weight_size(&NSString::from_str(name), regular, 5, 12.0)
                .is_some_and(|font| font.isFixedPitch())
        })
        .cloned()
        .collect();
    (families, fixed)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn filters_names_and_sorts_without_case() {
        let names = [
            "zeta",
            ".Hidden",
            "Ångström",
            "alpha",
            "",
            " ",
            "A\nB",
            "A\u{0085}B",
            "Printer's Serif",
            "ÅNGSTRÖM",
            "alpha",
            "Beta",
        ];
        assert_eq!(
            family_names(names.into_iter().map(str::to_owned)),
            ["alpha", "Beta", "Printer's Serif", "zeta", "ÅNGSTRÖM"]
        );
    }

    #[test]
    fn name_limit_counts_unicode_characters() {
        let allowed = "字".repeat(128);
        assert_eq!(
            family_names([allowed.clone(), "字".repeat(129)].into_iter()),
            [allowed]
        );
    }

    #[test]
    fn caps_unique_sorted_families() {
        let names = (0..2_001).rev().map(|i| format!("Family {i:04}"));
        let result = family_names(names.clone().chain(names));
        assert_eq!(result.len(), 2_000);
        assert_eq!(result.first().unwrap(), "Family 0000");
        assert_eq!(result.last().unwrap(), "Family 1999");
    }

    #[cfg(any(not(target_os = "macos"), feature = "desktop-test"))]
    #[test]
    fn command_returns_version_one_with_empty_lists() {
        assert_eq!(
            serde_json::to_value(system_fonts()).unwrap(),
            serde_json::json!({ "version": 1, "families": [], "fixed": [] })
        );
    }
}
