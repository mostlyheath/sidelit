use crate::files::Result;
use quick_xml::{
    events::Event,
    name::{Namespace, ResolveResult},
    reader::NsReader,
};

const SVG_NAMESPACE: &str = "http://www.w3.org/2000/svg";
const NOT_SVG: &str = "Not an SVG image";

/// Whether `bytes` are an SVG document: UTF-8, well-formed XML with no DTD, and one root element, `svg` in the SVG
/// namespace. The file's content is not otherwise judged or changed: it only ever draws as an `<img>`'s source,
/// where neither Chromium nor WebKit runs its script, loads what it names, or follows its links.
///
/// Returns the size of the root's `viewBox` when the root gives no width or height of its own, as a diagram scaled
/// to fit its container does; an image has no container to fit, and would otherwise draw at 300 by 150 or less.
pub fn check(bytes: &[u8]) -> Result<Option<(f64, f64)>> {
    let text = std::str::from_utf8(bytes).map_err(|_| NOT_SVG)?;
    let mut reader = NsReader::from_str(text.strip_prefix('\u{feff}').unwrap_or(text));
    reader.config_mut().enable_all_checks(true);
    let mut depth = 0usize;
    let mut root = false;
    let mut sized = false;
    let mut view_box = None;
    loop {
        let (namespace, event) = reader.read_resolved_event().map_err(|_| NOT_SVG)?;
        match event {
            // A DTD can define entities, and an external one names a file or URL; an SVG needs neither.
            Event::DocType(_) => return Err(NOT_SVG.into()),
            Event::Start(ref element) | Event::Empty(ref element) => {
                if depth == 0 {
                    let svg = matches!(namespace, ResolveResult::Bound(Namespace(n)) if n == SVG_NAMESPACE)
                        && element.local_name().as_ref() == "svg";
                    if root || !svg {
                        return Err(NOT_SVG.into());
                    }
                    root = true;
                }
                for attribute in element.attributes().with_checks(true) {
                    let attribute = attribute.map_err(|_| NOT_SVG)?;
                    let value = attribute
                        .normalized_value(quick_xml::XmlVersion::Implicit1_0)
                        .map_err(|_| NOT_SVG)?;
                    if depth == 0 {
                        match attribute.key.as_ref() {
                            "width" | "height"
                                if !value.trim().is_empty() && !value.contains('%') =>
                            {
                                sized = true
                            }
                            "viewBox" => view_box = view_box_size(&value),
                            _ => {}
                        }
                    }
                }
                if matches!(event, Event::Start(_)) {
                    depth += 1;
                }
            }
            Event::End(_) => depth = depth.checked_sub(1).ok_or(NOT_SVG)?,
            Event::GeneralRef(ref reference) => {
                let known = if reference.is_char_ref() {
                    matches!(reference.resolve_char_ref(), Ok(Some(_)))
                } else {
                    matches!(reference.as_ref(), "lt" | "gt" | "amp" | "apos" | "quot")
                };
                if depth == 0 || !known {
                    return Err(NOT_SVG.into());
                }
            }
            Event::Text(ref text) if depth == 0 => {
                if !text.chars().all(|c| matches!(c, ' ' | '\t' | '\r' | '\n')) {
                    return Err(NOT_SVG.into());
                }
            }
            Event::CData(_) if depth == 0 => return Err(NOT_SVG.into()),
            Event::Eof => {
                return if root && depth == 0 {
                    Ok(view_box.filter(|_| !sized))
                } else {
                    Err(NOT_SVG.into())
                }
            }
            _ => {}
        }
    }
}

fn view_box_size(value: &str) -> Option<(f64, f64)> {
    let numbers: Vec<f64> = value
        .split(|c: char| c == ',' || c.is_ascii_whitespace())
        .filter(|part| !part.is_empty())
        .map(str::parse)
        .collect::<std::result::Result<_, _>>()
        .ok()?;
    match numbers[..] {
        [_, _, width, height]
            if width.is_finite() && height.is_finite() && width > 0.0 && height > 0.0 =>
        {
            Some((width, height))
        }
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::check;

    #[test]
    fn a_view_box_sizes_only_an_svg_without_a_size_of_its_own() {
        let size = |svg: &str| check(svg.as_bytes()).unwrap();
        let ns = r#"xmlns="http://www.w3.org/2000/svg""#;
        assert_eq!(
            size(&format!(r#"<svg {ns} viewBox="0 0 812.5 300"/>"#)),
            Some((812.5, 300.0))
        );
        assert_eq!(
            size(&format!(r#"<svg {ns} width="100%" viewBox="0,0,40,20"/>"#)),
            Some((40.0, 20.0))
        );
        assert_eq!(
            size(&format!(r#"<svg {ns} width="80" viewBox="0 0 40 20"/>"#)),
            None
        );
        assert_eq!(
            size(&format!(r#"<svg {ns} height="10" viewBox="0 0 40 20"/>"#)),
            None
        );
        assert_eq!(size(&format!("<svg {ns}/>")), None);
        for bad in [
            "0 0 0 20",
            "0 0 -4 20",
            "0 0 40",
            "a b c d",
            "0 0 inf 20",
            "0 0 NaN 20",
        ] {
            assert_eq!(
                size(&format!(r#"<svg {ns} viewBox="{bad}"/>"#)),
                None,
                "{bad}"
            );
        }
    }

    #[test]
    fn accepts_svg_documents() {
        for svg in [
            r#"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10"/></svg>"#,
            "\u{feff}<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<!-- made by a tool -->\n<svg xmlns=\"http://www.w3.org/2000/svg\"/>\n",
            r#"<svg:svg xmlns:svg="http://www.w3.org/2000/svg"><svg:text>a &amp; b &#x263A;</svg:text></svg:svg>"#,
            // Content an image context makes inert is not judged here.
            r#"<svg xmlns="http://www.w3.org/2000/svg" onload="x()"><script>x()</script><foreignObject><p xmlns="http://www.w3.org/1999/xhtml">x</p></foreignObject></svg>"#,
        ] {
            assert!(check(svg.as_bytes()).is_ok(), "{svg}");
        }
    }

    #[test]
    fn refuses_anything_else() {
        for bad in [
            &b"\x89PNG\r\n\x1a\n"[..],
            b"",
            b"not xml",
            b"<svg viewBox=\"0 0 1 1\"/>",
            b"<html xmlns=\"http://www.w3.org/2000/svg\"/>",
            b"<svg xmlns=\"http://www.w3.org/1999/xhtml\"/>",
            b"<svg xmlns=\"http://www.w3.org/2000/svg\">",
            b"<svg xmlns=\"http://www.w3.org/2000/svg\"><g></svg>",
            b"<svg xmlns=\"http://www.w3.org/2000/svg\"/><svg xmlns=\"http://www.w3.org/2000/svg\"/>",
            b"<svg xmlns=\"http://www.w3.org/2000/svg\"/>trailing",
            b"<svg xmlns=\"http://www.w3.org/2000/svg\" a=\"1\" a=\"2\"/>",
            b"<svg xmlns=\"http://www.w3.org/2000/svg\">&custom;</svg>",
            b"<svg xmlns=\"http://www.w3.org/2000/svg\" a=\"&custom;\"/>",
            b"<!DOCTYPE svg [<!ENTITY a \"aaaa\">]><svg xmlns=\"http://www.w3.org/2000/svg\">&a;</svg>",
            b"<!DOCTYPE svg SYSTEM \"http://attacker.invalid/x.dtd\"><svg xmlns=\"http://www.w3.org/2000/svg\"/>",
            b"<svg xmlns=\"http://www.w3.org/2000/svg\">\xff</svg>",
        ] {
            assert!(check(bad).is_err(), "{}", String::from_utf8_lossy(bad));
        }
    }
}
