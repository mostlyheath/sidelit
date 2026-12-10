import { editorStateOptionsCtx, editorViewCtx, prosePluginsCtx, schemaCtx } from "@milkdown/kit/core";
import type { Ctx } from "@milkdown/kit/ctx";
import { redoDepth, undoDepth } from "@milkdown/kit/prose/history";
import { Node, type Schema } from "@milkdown/kit/prose/model";
import { EditorState, type Plugin } from "@milkdown/kit/prose/state";
import { Step } from "@milkdown/kit/prose/transform";

// Undo that survives a tab switch (SID-50). Switching tabs destroys the rich editor, and with it ProseMirror's history.
// A new editor has a new schema, so the old page and the old history's steps cannot be used as they are: each is written
// as JSON and read back in the new schema. prosemirror-history does not export its classes, so they are built from the
// old ones. tests/kept-history.test.ts runs this against the real editor, so a library change that breaks it fails there.
interface Item { map: unknown; step?: Step; selection?: unknown; mirrorOffset?: number }
interface Branch { items: { forEach(f: (item: Item) => void): void; constructor: { from(items: Item[]): unknown } }; eventCount: number }
interface HistoryState { done: Branch; undone: Branch }
type Made<T> = new (...args: unknown[]) => T;

/** What a closing editor leaves: the page it showed, its history, and the page it was loaded as. */
export interface Left { doc: unknown; history: unknown; loaded: unknown }

const plugin = (state: EditorState): Plugin | undefined => state.plugins.find((p) => (p as { key?: string }).key === "history$");

/** Whether the state holds anything to undo or redo. */
export const hasHistory = (state: EditorState) => undoDepth(state) > 0 || redoDepth(state) > 0;

/** The history of `state`, to be carried over by `resume`. */
export const historyOf = (state: EditorState): unknown => plugin(state)?.getState(state);

const carryBranch = (branch: Branch, schema: Schema): Branch => {
  const items: Item[] = [];
  branch.items.forEach((item) => {
    const Item = item.constructor as Made<Item>;
    items.push(new Item(item.map, item.step && Step.fromJSON(schema, item.step.toJSON()), item.selection, item.mirrorOffset));
  });
  const Branch = branch.constructor as Made<Branch>;
  return new Branch(branch.items.constructor.from(items), branch.eventCount);
};

/**
 * Gives the editor the page that was left and its history, in a new state, and returns the page it was loaded as, or
 * undefined (and leaves the editor as it is) when any of it cannot be read in this editor's schema. The caller holds
 * `changing` so no one takes this for an edit; it changes no text, since the page is the one the draft was written from.
 * The next edit starts a new step.
 */
export function resume(ctx: Ctx, left: Left): Node | undefined {
  try {
    const view = ctx.get(editorViewCtx), schema = ctx.get(schemaCtx);
    const doc = Node.fromJSON(schema, left.doc), loaded = Node.fromJSON(schema, left.loaded);
    doc.check(); loaded.check();
    const target = plugin(view.state);
    if (!target) return undefined;
    const from = left.history as HistoryState;
    const History = (target.getState(view.state) as object).constructor as Made<unknown>;
    const historyState = new History(carryBranch(from.done, schema), carryBranch(from.undone, schema), null, 0, -1);
    view.updateState(EditorState.create(ctx.get(editorStateOptionsCtx)({ schema, doc, plugins: ctx.get(prosePluginsCtx) })));
    view.dispatch(view.state.tr.setMeta(plugin(view.state)!, { historyState }).setMeta("addToHistory", false));
    return loaded;
  } catch { return undefined; }
}
