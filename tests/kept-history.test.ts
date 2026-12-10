// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { Crepe } from '@milkdown/crepe';
import { editorViewCtx, serializerCtx } from '@milkdown/kit/core';
import { redo, undo, redoDepth, undoDepth } from '@milkdown/kit/prose/history';
import { hasHistory, historyOf, resume, type Left } from '../src/kept-history';

// A closed editor's page and history are given to a new editor (SID-50), through the real Crepe.
const open = async (markdown: string) => {
  const root = document.createElement('div'); document.body.append(root);
  const crepe = new Crepe({ root, defaultValue: markdown, features: { [Crepe.Feature.Latex]: false, [Crepe.Feature.ImageBlock]: false } });
  await crepe.create();
  const view = crepe.editor.action(ctx => ctx.get(editorViewCtx));
  const text = () => crepe.editor.action(ctx => ctx.get(serializerCtx)(ctx.get(editorViewCtx).state.doc));
  return { crepe, view, text, close: async () => { await crepe.destroy(); root.remove(); } };
};
type Editor = Awaited<ReturnType<typeof open>>;
const leave = (editor: Editor): Left => ({ doc: editor.view.state.doc.toJSON(), history: historyOf(editor.view.state), loaded: editor.view.state.doc.toJSON() });
const back = (editor: Editor, left: Left) => editor.crepe.editor.action(ctx => resume(ctx, left));

describe('kept history', () => {
  // A list is parsed as a loose one after it was written, so a page left is not always what its text parses to.
  const markdown = '# Plan\n\nFirst paragraph.\n\n* One\n* Two\n\nLast paragraph.\n';
  it('undoes and redoes step by step in a new editor, and a new edit goes on top', async () => {
    const first = await open(markdown);
    const loaded = first.view.state.doc.toJSON();
    // Two typing steps, far enough apart in time not to be one.
    first.view.dispatch(first.view.state.tr.insertText('One ', 10).setTime(1000));
    first.view.dispatch(first.view.state.tr.insertText('Two ', 10).setTime(5000));
    const typed = first.text();
    expect(hasHistory(first.view.state)).toBe(true);
    const left = { ...leave(first), loaded };
    await first.close();

    const second = await open(typed);
    expect(hasHistory(second.view.state)).toBe(false);
    const doc = back(second, left);
    expect(doc?.toJSON()).toEqual(loaded);
    expect(second.text()).toBe(typed);
    expect(undoDepth(second.view.state)).toBe(2);
    undo(second.view.state, second.view.dispatch);
    expect(second.text()).toBe(typed.replace('Two ', ''));
    undo(second.view.state, second.view.dispatch);
    expect(second.text()).toBe(markdown);
    expect(undoDepth(second.view.state)).toBe(0);
    expect(redoDepth(second.view.state)).toBe(2);
    redo(second.view.state, second.view.dispatch);
    redo(second.view.state, second.view.dispatch);
    expect(second.text()).toBe(typed);
    second.view.dispatch(second.view.state.tr.insertText('Three ', 10).setTime(10000));
    undo(second.view.state, second.view.dispatch);
    expect(second.text()).toBe(typed);
    await second.close();
  });

  it('leaves the editor as it is when what was kept cannot be read', async () => {
    const editor = await open(markdown);
    const before = editor.view.state;
    expect(back(editor, { doc: { type: 'nothing' }, history: undefined, loaded: { type: 'nothing' } })).toBeUndefined();
    expect(editor.view.state).toBe(before);
    await editor.close();
  });
});
