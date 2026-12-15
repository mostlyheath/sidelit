import { linkTooltipAPI, linkTooltipState } from "@milkdown/kit/component/link-tooltip";
import { editorViewCtx, editorViewOptionsCtx } from "@milkdown/kit/core";
import type { Ctx } from "@milkdown/kit/ctx";
import { linkSchema, sanitizeLinkHref } from "@milkdown/kit/preset/commonmark";
import { InputRule } from "@milkdown/kit/prose/inputrules";
import type { Slice } from "@milkdown/kit/prose/model";
import { Plugin, TextSelection } from "@milkdown/kit/prose/state";
import { AddMarkStep } from "@milkdown/kit/prose/transform";
import { $inputRule, $prose } from "@milkdown/kit/utils";
import { parser } from "./fidelity";

// Browsers may put the link's label in text/plain and its destination only in HTML.
function singleLink(slice: Slice) {
  const root = slice.content;
  const content = root.childCount === 1 && root.firstChild?.isTextblock ? root.firstChild.content : root;
  const link = content.firstChild?.marks.find((mark) => mark.type.name === "link");
  return link && content.content.every((node) => node.isText && link.isInSet(node.marks));
}

export function configureLinks(ctx: Ctx) {
  // Text typed at either edge of a link belongs to the surrounding paragraph.
  ctx.update(linkSchema.key, (schema) => (ctx) => ({ ...schema(ctx), inclusive: false }));
  // Crepe parses plain text as GFM on paste, turning even a single URL into a link.
  // Take the plain address before its clipboard plugin, even if HTML came with it.
  ctx.update(editorViewOptionsCtx, (options) => ({
    ...options,
    handlePaste(view, event, slice) {
      const text = event.clipboardData?.getData("text/plain");
      if (!view.editable || !text || /[\r\n]/.test(text)) return false;
      if (!/^(?:[a-z][a-z0-9+.-]*:\/\/|mailto:|www\.)\S+$/i.test(text.trim()) && !singleLink(slice)) return false;
      const { state } = view;
      const marks = state.schema.marks.link.removeFromSet(state.storedMarks ?? state.selection.$from.marks());
      const tr = state.tr.replaceSelectionWith(state.schema.text(text, marks), false);
      view.dispatch(tr.setMeta("paste", true).setMeta("uiEvent", "paste").scrollIntoView());
      return true;
    },
  }));
}

// Milkdown passes only the last 500 characters to an input rule. On a closing
// parenthesis look back farther for long pasted URLs, within the same block.
export const typedLink = $inputRule(() => new InputRule(
  /\)$/,
  (state, _, at, end) => {
    if (at > end || !state.selection.empty) return null;
    const { doc, schema } = state;
    const { parent, parentOffset } = doc.resolve(at);
    const before = parent.textBetween(Math.max(0, parentOffset - 8192), parentOffset, "", "\uFFFC");
    const middle = before.lastIndexOf("](");
    if (middle < 0) return null;
    const open = before.lastIndexOf("[", middle);
    if (open < 0 || before[open - 1] === "!" || before[open - 1] === "\\") return null;
    const source = before.slice(open) + ")";
    if (source.includes("\uFFFC") || source.includes("\n")) return null;
    const start = at - (before.length - open);
    const { link, inlineCode } = schema.marks;
    if (doc.rangeHasMark(start, end, inlineCode) || doc.rangeHasMark(start, end, link)) return null;
    // Let Markdown decide about balanced parentheses, titles and escapes.
    const paragraph = parser.parse(source).children[0];
    if (paragraph?.type !== "paragraph" || paragraph.children.length !== 1) return null;
    const node = paragraph.children[0];
    if (node.type !== "link" || !sanitizeLinkHref(node.url)) return null;
    // Keep the label's existing formatting, removing only the syntax around it.
    const to = start + middle - open - 1;
    if (to <= start) return null;
    const tr = state.tr.delete(to + 1, end).delete(start, start + 1)
      .addMark(start, to, link.create({ href: node.url, title: node.title }));
    return tr.setSelection(TextSelection.create(tr.doc, to)).setStoredMarks([]);
  },
));

export function linkSelection(ctx: Ctx) {
  const view = ctx.get(editorViewCtx);
  const { selection, doc } = view.state;
  if (!view.editable || !view.hasFocus() || !(selection instanceof TextSelection) || selection.empty) return false;
  const { from, to, $from } = selection;
  if ($from.parent.type.spec.code || !doc.textBetween(from, to).trim()) return false;
  const tooltip = ctx.get(linkTooltipAPI.key);
  const existing = linkSchema.type(ctx).isInSet($from.nodeAfter?.marks ?? []);
  if (existing && existing.isInSet(selection.$to.nodeBefore?.marks ?? [])) tooltip.editLink(existing, from, to);
  else tooltip.addLink(from, to);
  return true;
}

export const linkEdits = $prose((ctx) => new Plugin({
  // Crepe replaces a disallowed URL with an empty href. Leave the selection
  // unchanged instead, including when editing a link that already exists.
  filterTransaction(tr) {
    return !tr.docChanged || ctx.get(linkTooltipState.key).mode !== "edit" ||
      !tr.steps.some((step) => step instanceof AddMarkStep && step.mark.type.name === "link" && !step.mark.attrs.href);
  },
  // Confirming the tooltip leaves the words selected. Continue typing after them.
  appendTransaction(transactions, _, state) {
    if (state.selection.empty || ctx.get(linkTooltipState.key).mode !== "edit") return;
    if (!transactions.some((tr) => tr.steps.some((step) => step instanceof AddMarkStep && step.mark.type.name === "link"))) return;
    return state.tr.setSelection(TextSelection.create(state.doc, state.selection.to));
  },
}));
