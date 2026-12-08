// The stylesheet of an exported page: its fonts and KaTeX's inside the file as data: URLs, so it asks the network for
// nothing, and Stillwater Light's colors whatever theme the window is in.
import page from "./export.css?raw";
import katex from "katex/dist/katex.min.css?raw";
import proseFont from "@fontsource-variable/ibm-plex-sans/files/ibm-plex-sans-latin-wght-normal.woff2?inline";
import italicFont from "@fontsource-variable/ibm-plex-sans/files/ibm-plex-sans-latin-wght-italic.woff2?inline";
import monoFont from "@fontsource-variable/inconsolata/files/inconsolata-latin-wght-normal.woff2?inline";
import { themeRoles } from "./themes";

/** The theme every export and printout is in. */
export const EXPORT_THEME = "stillwater-light";

// KaTeX's fonts, by file name. Only those of the families a page's math uses go into its file.
const katexFonts = Object.fromEntries(
  Object.entries(import.meta.glob<string>("/node_modules/katex/dist/fonts/*.woff2", { query: "?inline", import: "default", eager: true }))
    .map(([path, url]) => [path.slice(path.lastIndexOf("/") + 1), url]),
);

// The Latin part of each font: other scripts fall back to the reader's system fonts, as the MDX preview's do.
const fonts = `@font-face{font-family:SidelitProse;src:url(${proseFont}) format("woff2");font-weight:100 900}`
  + `@font-face{font-family:SidelitProse;src:url(${italicFont}) format("woff2");font-weight:100 900;font-style:italic}`
  + `@font-face{font-family:SidelitMono;src:url(${monoFont}) format("woff2");font-weight:200 900}`;

const colors = `.sidelit-export{${Object.entries(themeRoles(EXPORT_THEME)).map(([role, value]) => `--${role}:${value}`).join(";")};color-scheme:light}`;

/** KaTeX's stylesheet with each font it keeps as a woff2 data: URL; `families` null keeps every one. */
export function katexStyle(families: Set<string> | null): string {
  return katex.replace(/@font-face\{[^}]*\}/g, (rule) => {
    const family = /font-family:"?(KaTeX_\w+)/.exec(rule)?.[1];
    const file = /url\(fonts\/([\w-]+\.woff2)\)/.exec(rule)?.[1];
    const data = file ? katexFonts[file] : undefined;
    if (!family || !data || (families && !families.has(family))) return "";
    return rule.replace(/src:[^;}]*/, `src:url(${data}) format("woff2")`);
  });
}

/**
 * The whole stylesheet. `math`: false when the page has none, else the KaTeX font families it uses, or null when they
 * could not be told, which keeps them all.
 */
export function exportStyle(math: false | Set<string> | null): string {
  return fonts + colors + page + (math === false ? "" : katexStyle(math));
}
