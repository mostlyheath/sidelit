// `text`: any other file, such as code or configuration. It opens in Source, read only, and is never written.
export type DocumentFormat = "markdown" | "html" | "mdx" | "text";
export const READ_ONLY_TEXT = "This file is read only";
/** Why Save As, Check Links, Inspect, and requests are off for such a file. */
export const NOT_TEXT = "Not for a code or text file";

export function formatForPath(path: string): DocumentFormat {
  // As Rust's `Path::extension`: a name that only starts with a dot, such as `.html`, has none.
  const name = path.slice(path.lastIndexOf("/") + 1), dot = name.lastIndexOf(".");
  const extension = dot > 0 ? name.slice(dot + 1).toLowerCase() : "";
  if (extension === "md" || extension === "markdown") return "markdown";
  if (extension === "html" || extension === "htm") return "html";
  if (extension === "mdx") return "mdx";
  return "text";
}
