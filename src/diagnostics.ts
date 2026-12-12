// Help → Copy Diagnostics: plain text for a bug report. Counts and settings only. It holds no document text, no
// draft, no selection, and no names or paths of the person's documents; Rust gives home directories as `~`.
import { api, type NativeDiagnostics } from "./api";
import { dirty, type Document } from "./documents";
import { legacyFont, readFonts } from "./fonts";
import { savedFontSize, savedFullWidth, readAppearance, availableAppearance, legacyTheme, READING_WIDTH_KEY } from "./appearance";
import { SWITCHES, readShown, type Shown } from "./shown";
import { documents } from "./open-documents";
import { copyText } from "./prompt";
import { storageNewer, windowStore } from "./storage";

export interface AppFacts {
  theme: string;
  resolved: string;
  font: string;
  size: number;
  fullWidth: boolean;
  shown: Shown;
  open: number;
  unsaved: number;
  formats: Record<string, number>;
  recovery?: boolean;
  /** The window's storage is a newer Sidelit's, of this format, and was left alone. */
  storageNewer?: number;
  appearanceNewer?: number;
  fontsNewer?: string[];
}

type Store = Pick<Storage, "getItem">;

/** What the window knows about itself, read from where it is kept, so the error screen can give it too. */
export function appFacts(docs: readonly Document[], store: Store = windowStore, root: HTMLElement = document.documentElement): AppFacts {
  const formats: Record<string, number> = {};
  for (const d of docs) formats[d.format] = (formats[d.format] ?? 0) + 1;
  const read = (key: string) => { try { return store.getItem(key); } catch { return null; } };
  const appearance = availableAppearance(readAppearance({ getItem: read }));
  const fonts = readFonts({ getItem: read });
  return {
    theme: legacyTheme(appearance),
    appearanceNewer: appearance.newer,
    resolved: root.dataset.theme ?? "",
    font: legacyFont(fonts.uiFont.choice) ?? "custom",
    fontsNewer: Object.entries(fonts).flatMap(([key, font]) => font.newer ? [`${key} (format ${font.newer})`] : []),
    size: savedFontSize(read("fontSize")),
    fullWidth: savedFullWidth(read(READING_WIDTH_KEY)),
    shown: readShown(store as Pick<Storage, "getItem" | "setItem">),
    open: docs.length,
    unsaved: docs.filter(dirty).length,
    formats,
    storageNewer: storageNewer(),
  };
}

const yes = (value: boolean, on: string, off: string) => (value ? on : off);
const integration = (name: string, state: NativeDiagnostics["pi"]) =>
  `${name}: ${!state ? "unknown" : !state.installed ? "not installed" : state.current ? "installed, current" : "installed, not current"}`;

export function diagnosticsText(native: NativeDiagnostics | null, app: AppFacts, nativeError?: string): string {
  const formats = Object.entries(app.formats).sort(([a], [b]) => a.localeCompare(b)).map(([format, count]) => `${format} ${count}`).join(", ");
  const lines = ["Sidelit diagnostics"];
  if (native) {
    lines.push(
      `Version: ${native.version} (build ${native.buildId}${native.desktopTest ? ", desktop test" : ""})`,
      `System: ${native.os}${native.osVersion ? ` ${native.osVersion}` : ""}, ${native.arch}`,
    );
  } else lines.push(`Version: unknown (${nativeError ?? "not available"})`);
  lines.push(
    `Theme: ${app.theme}${app.resolved ? ` (showing ${app.resolved})` : ""}; interface font: ${app.font}; text size: ${app.size}px; full width: ${yes(app.fullWidth, "on", "off")}`,
    `Show: ${SWITCHES.map((s) => `${s.name} ${yes(app.shown[s.name], "on", "off")}`).join(", ")}`,
    `Documents: ${app.open} open, ${app.unsaved} unsaved${formats ? ` (${formats})` : ""}`,
  );
  if (app.recovery !== undefined) lines.push(`Recovery: ${yes(app.recovery, "on", "off")}`);
  // What a newer Sidelit saved and this one left alone: which, and its format. Never a path or any of its text.
  const left = [
    native?.newer?.notes && `notes (format ${native.newer.notes})`,
    native?.newer?.history && `request history (format ${native.newer.history})`,
    native?.newer?.recovery && `recovery data (format ${native.newer.recovery})`,
    native?.newer?.marks && `marks for ${native.newer.marks} ${native.newer.marks === 1 ? "document" : "documents"}`,
    native?.newer?.frame && `launch frame (format ${native.newer.frame})`,
    app.storageNewer && `window preferences (format ${app.storageNewer})`,
    app.appearanceNewer && `appearance (format ${app.appearanceNewer}, changes last until you quit)`,
    ...(app.fontsNewer ?? []),
  ].filter(Boolean);
  if (left.length) lines.push(`Left alone, saved by a newer Sidelit: ${left.join(", ")}`);
  if (native) {
    lines.push(`${integration("Pi extension", native.pi)}; ${integration("agent skill", native.skill)}; Rex: ${yes(native.rex, "found", "not found")}`);
    const folder = native.agentFolder;
    if (folder) lines.push(`Pi agent folder: ${folder.from}${folder.rememberedMissing ? " (the remembered folder is gone)" : ""}`);
    if (native.log) {
      lines.push(`Log: ${native.log.path}`);
      lines.push(native.log.entries.length ? "Last log entries:" : "Last log entries: none");
      for (const entry of native.log.entries) lines.push(...entry.split("\n").map((line) => `  ${line}`));
    }
  }
  return lines.join("\n") + "\n";
}

/** Builds the text and puts it on the clipboard. */
export async function copyDiagnostics(docs: readonly Document[] = documents.docs): Promise<string> {
  let native: NativeDiagnostics | null = null;
  let nativeError: string | undefined;
  try { native = await api.diagnostics(); } catch { nativeError = "Sidelit could not read its build and log"; }
  const app = appFacts(docs);
  try { app.recovery = (await api.recoveryStatus()).enabled; } catch { /* Left out when it cannot be read. */ }
  const text = diagnosticsText(native, app, nativeError);
  await copyPlain(text);
  return text;
}

/** Rust's pasteboard first: WKWebView lets the page write the clipboard only inside a click, and a native menu
 * item is not one, nor is a click after an await. Then the page's own ways. */
export async function copyPlain(text: string) {
  try { await api.copyText(text); } catch { await copyText(text); }
}
