import { expect, it } from "vitest";
import { tokenizer } from "../packages/engine/src/syntax-tokens";

it.each([
  ["rust", "fn greet() {}", "fn", "keyword"],
  ["tsx", "const view = <button />", "const", "keyword"],
  ["py", "def answer(): return 42", "def", "keyword"],
  ["sql", "SELECT 42", "SELECT", "keyword"],
  ["json", '{"active":true}', '"active"', "name"],
  ["bash", 'echo "$USER" # shell', "# shell", "comment"],
  ["html", "<main>Hi</main>", "main", "type"],
  ["go", "package main", "package", "keyword"],
  ["css", "p { color: red; }", "color", "name"],
])("uses the %s grammar for fenced code", async (label, text, word, kind) => {
  const parse = await tokenizer(label);
  expect(parse?.(text)?.map(([start, end, style]) => [text.slice(start, end), style])).toContainEqual([word, kind]);
});

it("only loads known grammars and leaves token-heavy blocks plain", async () => {
  expect(await tokenizer("../../app")).toBeUndefined();
  expect(await tokenizer("not-a-language")).toBeUndefined();
  const parse = await tokenizer("json");
  expect(parse?.("[" + "42,".repeat(4200) + "0]")).toBeUndefined();
});
