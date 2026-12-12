// Only a tab identity. It never names a file, a grant or a project.
const PREFIX = "clipboard://";
export const CLIPBOARD_ONLY = "Clipboard pages are for reading only";
export const isClipboard = (path?: string | null) => !!path && path.startsWith(PREFIX);
export const clipboardId = (number: number) => PREFIX + number;
export function clipboardTitle(path: string) {
  const number = path.slice(PREFIX.length);
  return number === "1" ? "Clipboard" : `Clipboard ${number}`;
}

// No base URL, so a relative reference (including a fragment) cannot resolve.
export function clipboardLink(reference: string): boolean {
  try {
    return ["http:", "https:", "mailto:"].includes(new URL(reference).protocol);
  } catch { return false; }
}
