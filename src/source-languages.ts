// Highlighting for code and other text files in Source. Each import only registers a language's name, extensions,
// and file names; its grammar is a chunk of the app's own bundle, loaded the first time a file needs it. A language
// Monaco has no grammar for here, such as JSON or TOML, shows as plain text.
import * as monaco from "monaco-editor/editor/editor.api.js";
import "monaco-editor/languages/definitions/markdown/register.js";
import "monaco-editor/languages/definitions/html/register.js";
import "monaco-editor/languages/definitions/bat/register.js";
import "monaco-editor/languages/definitions/cpp/register.js";
import "monaco-editor/languages/definitions/csharp/register.js";
import "monaco-editor/languages/definitions/css/register.js";
import "monaco-editor/languages/definitions/dockerfile/register.js";
import "monaco-editor/languages/definitions/go/register.js";
import "monaco-editor/languages/definitions/graphql/register.js";
import "monaco-editor/languages/definitions/hcl/register.js";
import "monaco-editor/languages/definitions/ini/register.js";
import "monaco-editor/languages/definitions/java/register.js";
import "monaco-editor/languages/definitions/javascript/register.js";
import "monaco-editor/languages/definitions/kotlin/register.js";
import "monaco-editor/languages/definitions/lua/register.js";
import "monaco-editor/languages/definitions/php/register.js";
import "monaco-editor/languages/definitions/powershell/register.js";
import "monaco-editor/languages/definitions/protobuf/register.js";
import "monaco-editor/languages/definitions/python/register.js";
import "monaco-editor/languages/definitions/ruby/register.js";
import "monaco-editor/languages/definitions/rust/register.js";
import "monaco-editor/languages/definitions/scss/register.js";
import "monaco-editor/languages/definitions/shell/register.js";
import "monaco-editor/languages/definitions/sql/register.js";
import "monaco-editor/languages/definitions/swift/register.js";
import "monaco-editor/languages/definitions/typescript/register.js";
import "monaco-editor/languages/definitions/xml/register.js";
import "monaco-editor/languages/definitions/yaml/register.js";
import { formatForPath } from "./formats";

/** The language Source highlights a file as: Markdown and HTML as before (MDX as Markdown), anything else by
 * the file names and extensions Monaco's languages list, or plain text. */
export function languageFor(path: string): string {
  const format = formatForPath(path);
  if (format === "html") return "html";
  if (format !== "text") return "markdown";
  const name = path.slice(path.lastIndexOf("/") + 1), lower = name.toLowerCase();
  const known = monaco.languages.getLanguages().find((language) =>
    language.filenames?.includes(name) || language.extensions?.some((extension) => lower.endsWith(extension.toLowerCase())));
  return known?.id ?? "plaintext";
}
