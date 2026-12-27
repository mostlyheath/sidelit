import { languages } from "@codemirror/language-data";
import { highlightTree, tagHighlighter, tags as t } from "@lezer/highlight";

// Only match registered names, aliases and extensions. Markdown never
// supplies a module path, and an unknown fence is never guessed.
const aliases = new Map([["golang", "go"], ["python3", "python"], ["shellscript", "shell"],
  ["csharp", "c#"], ["postgres", "postgresql"], ["ps1", "powershell"]]);

const palette = tagHighlighter([
  { tag: [t.keyword, t.modifier, t.deleted], class: "keyword" },
  { tag: [t.typeName, t.className, t.namespace, t.tagName], class: "type" },
  { tag: [t.definition(t.variableName), t.function(t.variableName), t.propertyName, t.macroName, t.heading], class: "name" },
  { tag: [t.string, t.character, t.regexp, t.inserted, t.link], class: "string" },
  { tag: [t.literal, t.bool, t.atom, t.null, t.meta, t.escape], class: "literal" },
  { tag: t.comment, class: "comment" },
]);

export async function tokenizer(label: string) {
  const name = aliases.get(label) ?? label;
  const language = languages.find(l => l.alias.includes(name)) ?? languages.find(l => l.extensions.includes(name));
  if (!language) return;
  const { parser } = (await language.load()).language;
  return (text: string) => {
    const tokens: [number, number, string][] = [];
    highlightTree(parser.parse(text), palette, (from, to, style) => {
      if (tokens.length < 4096) tokens.push([from, to, style.split(" ")[0]]);
    });
    if (tokens.length < 4096) return tokens;
  };
}
