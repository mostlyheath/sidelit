import { isClipboard } from "./clipboard-page";
// `text`: any other file, such as code or configuration. It opens in Source, read only, and is never written.
export type DocumentFormat = "markdown" | "html" | "mdx" | "text";
export const READ_ONLY_TEXT = "This file is read only";
export const STAGED_PLAN = "This temporary Claude Code plan is read only. Use Save As to keep a copy.";
/** Why Save As, Check Links, Inspect, and requests are off for such a file. */
export const NOT_TEXT = "Not for a code or text file";

/** Lower case for ASCII letters only, as Rust's `eq_ignore_ascii_case` compares. `toLowerCase` also turns the Kelvin
 * sign into `k`, so the window would call a name Markdown that Rust calls text. */
export const asciiLower = (text: string) => text.replace(/[A-Z]/g, (letter) => String.fromCharCode(letter.charCodeAt(0) + 32));

// PDF snapshots stay outside the text document and editor model.
export const pdfPath = (path: string) => /[^/]\.pdf$/i.test(path);

export function formatForPath(path: string): DocumentFormat {
  if (isClipboard(path)) return "markdown";
  // As Rust's `Path::extension`: a name that only starts with a dot, such as `.html`, has none.
  const name = path.slice(path.lastIndexOf("/") + 1), dot = name.lastIndexOf(".");
  const extension = dot > 0 ? asciiLower(name.slice(dot + 1)) : "";
  if (extension === "md" || extension === "markdown") return "markdown";
  if (extension === "html" || extension === "htm") return "html";
  if (extension === "mdx") return "mdx";
  return "text";
}
