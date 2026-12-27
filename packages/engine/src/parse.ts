import { parseSources } from "./sources";
import { finishBlocks, planEdit, simpleFragment } from "./incremental";
import type { Nodes, Root } from "mdast";
import { unified } from "unified";
import remarkParse from "remark-parse";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import { parseDataTable } from "./table";
import { leadingProse, proseRun, type ParsedBlock } from "./prose";
import { bodyOffset } from "./frontmatter";
import { assemble, collectBlocks, freezeTree, requireComplete, snapshot, type ScorroDocument, type ScorroInput } from "./document";

export { ReadError } from "./frontmatter";

interface Labels {
  links: Set<string>;
  notes: Set<string>;
}

// The GFM postprocessor only matches decoded text outside links. URLs in
// destinations or links already recognized by the tokenizer need no second pass.
function mayHaveLiteral(node: Nodes): boolean {
  if (node.type === "text") return /@|https?:\/\/|www\./i.test(node.value);
  return node.type !== "link" && node.type !== "linkReference" &&
    "children" in node && node.children.some(mayHaveLiteral);
}

function parseBody(body: string, labels?: Labels) {
  if (labels && body.length >= 8192 && body.includes("|")) {
    const root = parseDataTable(body, masked => parseMarkdown(masked, labels));
    if (root) return root;
  }
  return parseMarkdown(body, labels);
}

function parseMarkdown(body: string, labels?: Labels) {
  const parser = unified().use(remarkParse).use(remarkGfm);
  if (labels) parser.use(function () {
    // A GFM delimiter row needs a pipe or an alignment marker, even in
    // a single-column table. Avoid probing every line as a possible header.
    if (!/\||:-|-:/.test(body)) {
      for (const extension of this.data("micromarkExtensions") ?? []) {
        const flow = extension.flow?.null;
        if (Array.isArray(flow)) extension.flow = { ...extension.flow, null: flow.filter(entry => entry.name !== "table") };
      }
    }
    for (const group of this.data("fromMarkdownExtensions") ?? []) {
      if (!Array.isArray(group)) continue;
      for (const extension of group) {
        if (!extension.enter?.literalAutolink || extension.transforms?.length !== 1) continue;
        const transform = extension.transforms[0];
        extension.transforms = [(tree: Root) => mayHaveLiteral(tree) ? transform(tree) : tree];
      }
    }
    // GFM tries the email tokenizer at almost every word. A section without
    // an @ cannot contain a literal email. Don't mutate shared constructs.
    if (body.includes("@")) return;
    const hasUrl = /http|www/i.test(body);
    for (const extension of this.data("micromarkExtensions") ?? []) {
      if (!extension.text) continue;
      const copy = { ...extension.text };
      for (const key of Object.keys(copy)) {
        const code = Number(key);
        const entries = copy[code];
        if (!Array.isArray(entries)) continue;
        const remaining = entries.filter(entry => entry.name !== "emailAutolink" &&
          (hasUrl || (entry.name !== "wwwAutolink" && entry.name !== "protocolAutolink")));
        if (remaining.length) copy[code] = remaining;
        else delete copy[code];
      }
      extension.text = copy;
    }
  });
  if (labels && (labels.links.size || labels.notes.size)) {
    parser.use(function () {
      // Each section has a verified ATX heading. Seed the same name tables
      // micromark uses before it resolves inline references, leaving the
      // heading and every reference to the ordinary Markdown tokenizers.
      let seeded = false;
      this.data("micromarkExtensions")!.push({ flow: {
        35: { tokenize(_, _ok, nok) {
          if (!seeded) {
            seeded = true;
            this.parser.defined.push(...labels.links);
            (this.parser.gfmFootnotes ??= []).push(...labels.notes);
          }
          return nok;
        } },
      } });
    });
  }
  if (!body.includes("$")) return parser.parse(body);
  // Guard the opening token *before* parsing. Otherwise "$5 and $x$" consumes the
  // valid opening dollar as the end of the price, and loses intervening Markdown.
  const inline = /(?<![\\$\w])\$(?=[^\s$])[^$\r\n]{1,1000}?(?<=[^\s\\])\$(?![\w$])/y;
  // A numeric opener needs evidence of an expression immediately after
  // its coefficient. Don't let a price consume the next TeX command.
  const expression = /^\d+(?:\.\d+)?(?:[a-zA-Z](?![a-zA-Z])|[ \t]*(?:\\[a-zA-Z]|[+*/^_=<>(-]\s*[\w({\\+-]))/;
  parser.use(remarkMath).use(function () {
    for (const extension of this.data("micromarkExtensions") ?? []) {
      const token = extension.text?.[36]; // $
      if (!token || Array.isArray(token) || token.name !== "mathText") continue;
      const original = token.tokenize;
      token.tokenize = function (effects, ok, nok) {
        const start = this.now().offset + 1;
        if (body[start] !== "$") {
          inline.lastIndex = start - 1;
          if (!inline.test(body)) return nok;
          if (body[start] >= "0" && body[start] <= "9" &&
              !expression.test(body.slice(start, inline.lastIndex - 1))) return nok;
        }
        return original.call(this, effects, ok, nok);
      };
    }
  });
  return parser.parse(body);
}

export function parseTree(text: string, optimize = false, region?: RegionParser): Root {
  const offset = bodyOffset(text);
  const lines = text.slice(0, offset).split("\n").length - 1;
  const labels = optimize ? { links: new Set<string>(), notes: new Set<string>() } : undefined;
  const body = text.slice(offset);
  return normalize(region?.(body) ?? parseBody(body, labels), text, offset, lines);
}

const sectionSize = 16 * 1024;

// A reference can depend on a definition anywhere in the file. Try simple
// labels as hints only. No result escapes until all hints have been verified
// against the parsed definitions (including those inside other blocks).
function labelHints(body: string): Labels | undefined {
  const links = new Set<string>(), notes = new Set<string>();
  for (const match of body.matchAll(/^ {0,3}\[(\^?)([\w.-]+)\]:/gm)) {
    (match[1] ? notes : links).add(match[2].toUpperCase());
    if (notes.size + links.size > 1024) return;
  }
  return { links, notes };
}

function sameNames(expected: Set<string>, actual: Set<string>) {
  if (expected.size !== actual.size) return false;
  for (const name of expected) if (!actual.has(name)) return false;
  return true;
}

export type RegionParser = (body: string) => Root | undefined;

// A shortcut label can resolve against a definition in another section.
// Keep any such section with the seeded Markdown parser.
function parseRegion(body: string, labels: Labels, region?: RegionParser, verifyLabels = false) {
  if (region && (!(labels.links.size || labels.notes.size) || !body.includes("["))) {
    const root = region(body);
    if (root) return root;
  }
  // A numeric label can be a shortcut reference. Only skip its inline
  // parse when the caller will verify the absence of definitions at EOF.
  if (verifyLabels && !labels.links.size && body.length >= 8192 && body.includes("   URL: http")) {
    const root = parseSources(body, masked => parseMarkdown(masked, labels));
    if (root) return root;
  }
  return parseBody(body, labels);
}

// Only a top-level ATX heading after a blank line can start a new section
// here. Parse through the candidate's whole physical line. If a fence, math
// block or HTML swallowed it, retry with a geometrically larger region.
export function* sectionBlocks(text: string, region?: RegionParser): Generator<ParsedBlock[], Root | undefined> {
  const offset = bodyOffset(text);
  let lines = text.slice(0, offset).split("\n").length - 1;
  const next = /\n\r?\n(#{1,6}[ \t][^\r\n]*(?:\r\n?|\n|$))/g;
  const labels = labelHints(text.slice(offset));
  if (!labels) return;
  const actual: Labels = { links: new Set(), notes: new Set() };
  let root: Root | undefined;
  // One short, repeated section per parse. Remember only its source
  // until the second occurrence pays for an independent template.
  let previous: string | undefined;
  let template: Root | undefined;
  // Check early for a run of prose after the opening or an interruption.
  // Use larger regions when consecutive sections require the full parser.
  const probeSize = 1024;
  let start = offset, target = 0, span = target;
  for (;;) {
    if (root && span === target) {
      const prose = proseRun(text, start, lines, labels.links, sectionSize);
      if (prose) {
        yield prose.children;
        // After sustained prose, stop at the very next heading. A short
        // table or fence needn't pull a whole chapter into the slow path.
        target = prose.end - start >= probeSize ? 0 : probeSize;
        span = target;
        start = prose.end;
        lines = prose.lines;
        continue;
      }
    }
    next.lastIndex = start + span;
    const match = next.exec(text);
    if (!match && !root) return;
    const end = match ? next.lastIndex - match[1].length : text.length;
    // Reuse only a previously verified boundary before an ordinary ATX
    // title with no inline syntax, autolinks or parser feature switches.
    // The next section parses its actual title. EOF always parses normally.
    const key = root && match && typeof structuredClone === "function" && span === target && next.lastIndex - start < 8192 &&
      /^#{1,6} [\p{L}\p{N} ]+(?:\r\n?|\n|$)/u.test(match[1]) && !/http|www/i.test(match[1])
      ? text.slice(start, end) : undefined;
    const repeated = key !== undefined && key === previous;
    const part = repeated && template ? structuredClone(template) :
      parseRegion(text.slice(start, match ? next.lastIndex : end), labels, region, true);
    if (!repeated) template = undefined;
    previous = key;
    const previousLines = lines;
    if (match) {
      const heading = part.children.at(-1);
      if (heading?.type !== "heading" || heading.position?.start.offset !== end - start || heading.position.start.column !== 1) {
        span = 2 * (next.lastIndex - start);
        continue;
      }
      if (repeated && !template) template = structuredClone(part);
      part.children.pop();
      lines += heading.position.start.line - 1;
    }
    normalize(part, text, start, previousLines, actual);
    if (!root) root = { ...part, children: [] };
    else if (!match) root.position!.end = part.position!.end;
    yield part.children;
    if (!match) break;
    start = end;
    target = Math.min(sectionSize, Math.max(probeSize, target * 2));
    span = target;
  }
  if (sameNames(labels.links, actual.links) && sameNames(labels.notes, actual.notes)) return root;
}

// Only the return value commits the pending blocks. If a late definition
// contradicts the hints, discard them before starting the whole-file parse.
export function* reportBlocks(text: string, region?: RegionParser): Generator<ParsedBlock[] | null, Root> {
  // Structured notes can benefit from section parsing even when they're
  // short enough to skip the separate opening preview.
  if (text.length >= sectionSize) {
    const root = yield* sectionBlocks(text, region);
    if (root) return root;
    yield null;
  }
  // Without verified sections, retain only the independent opening prose.
  // Keep the entire uncertain suffix together for definitions and nesting.
  const offset = bodyOffset(text);
  const lines = text.slice(0, offset).split("\n").length - 1;
  const tail = text.length >= sectionSize ? yield* leadingProse(text, offset, lines) : { offset, lines };
  const root = parseRegion(text.slice(tail.offset), { links: new Set(), notes: new Set() }, region);
  normalize(root, text, tail.offset, tail.lines);
  if (tail.offset > offset) root.position!.start = { line: lines + 1, column: 1, offset };
  yield root.children;
  return { ...root, children: [] };
}

function normalize(root: Root, text: string, offset: number, lines: number, actual?: Labels) {
  function visit(node: Nodes) {
    if (node.type === "definition") actual?.links.add(node.identifier.toUpperCase());
    if (node.type === "footnoteDefinition") actual?.notes.add(node.identifier.toUpperCase());
    const position = node.position;
    if (offset && position) {
      for (const point of [position.start, position.end]) {
        point.line += lines;
        if (point.offset !== undefined) point.offset += offset;
      }
    }
    // remark-math's custom HTML hints aren't part of the inert renderer contract.
    if (node.type === "math" || node.type === "inlineMath") delete node.data;
    if ("children" in node) {
      node.children.forEach(visit);
      // A single $$…$$ paragraph is a display equation in the Sidelit reader.
      for (let i = 0; i < node.children.length; i++) {
        const child = node.children[i];
        if (child.type === "paragraph" && child.children.length === 1 && child.children[0].type === "inlineMath" &&
            text.startsWith("$$", child.position!.start.offset)) {
          node.children[i] = { type: "math", value: child.children[0].value, position: child.position };
        } else if (child.type === "math") {
          const source = text.slice(child.position!.start.offset, child.position!.end.offset);
          if (child.meta || !/\n[^\r\n$]*\${2,}[ \t]*$/.test(source)) {
            node.children[i] = { type: "code", value: source, position: child.position };
          }
        }
      }
    }
  }
  visit(root);
  return root;
}

/** Synchronous, DOM-free parse. Use loadDocument to keep large parses off the UI thread. */
export function parseDocument(source: ScorroInput): ScorroDocument {
  const input = snapshot(source);
  if (input.text.length < sectionSize) {
    const root = parseTree(input.text);
    freezeTree(root);
    return assemble(input, root);
  }
  const blocks = collectBlocks(input);
  const parts = reportBlocks(input.text);
  for (;;) {
    const part = parts.next();
    if (part.done) return blocks.finish(part.value);
    if (part.value === null) blocks.reset();
    else blocks.append(part.value);
  }
}

/** Parse a replacement snapshot, reusing verified unchanged blocks where possible. */
export function updateDocument(previous: ScorroDocument, source: ScorroInput): ScorroDocument {
  requireComplete(previous);
  const input = snapshot(source);
  if (previous.input.id === input.id && previous.input.revision === input.revision) {
    if (previous.input.text !== input.text) throw new Error("Changed text requires a new revision");
    return previous;
  }
  const plan = planEdit(previous, input);
  if (plan && "doc" in plan) return plan.doc;
  if (plan) {
    const result = finishBlocks(previous, input, plan, simpleFragment(previous, plan) ?? parseDocument(plan.source));
    if (result) return result.doc;
  }
  return parseDocument(input);
}
