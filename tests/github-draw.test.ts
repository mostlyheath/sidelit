// @vitest-environment happy-dom
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Crepe } from '@milkdown/crepe';
import { parserCtx, serializerCtx } from '@milkdown/kit/core';
import type { Node } from '@milkdown/kit/prose/model';
import type { Decoration } from '@milkdown/kit/prose/view';
import { alertOf, drawGithub, keepGithubSyntax } from '../src/github-draw';
import { alertKind } from '../src/github-syntax';

// What a decoration carries, read the way ProseMirror reads it.
type Drawn = Decoration & { type: { attrs?: Record<string, string>; toDOM?: () => HTMLElement }; spec: { key?: string } };

describe('GitHub alerts and footnotes on the page', () => {
  let crepe: Crepe;
  let root: HTMLDivElement;
  beforeAll(async () => {
    root = document.createElement('div'); document.body.append(root);
    crepe = new Crepe({ root, defaultValue: '', features: { [Crepe.Feature.Latex]: false, [Crepe.Feature.ImageBlock]: false } });
    crepe.editor.use(keepGithubSyntax);
    await crepe.create();
  });
  afterAll(async () => { await crepe.destroy(); root.remove(); });
  const docOf = (markdown: string) => crepe.editor.action((ctx) => ctx.get(parserCtx)(markdown)) as Node;
  const write = (doc: Node) => crepe.editor.action((ctx) => ctx.get(serializerCtx)(doc));
  const drawn = (markdown: string) => drawGithub(docOf(markdown)).items as Drawn[];
  const widgets = (items: Drawn[]) => items.filter((item) => item.type.toDOM).map((item) => item.type.toDOM!());

  it('knows the five kinds in any case, and nothing else', () => {
    expect(['[!NOTE]', '[!tip]', '[!Important]', '[!WARNING]', '[!caution]'].map(alertKind)).toEqual(['note', 'tip', 'important', 'warning', 'caution']);
    for (const text of ['[!NOTE] x', '[!INFO]', '[NOTE]', ' [!NOTE]', '[!NOTE]]', '[! NOTE]']) expect(alertKind(text)).toBeUndefined();
  });

  it('draws a quote as an alert only when its first line is the marker alone and something follows', () => {
    const kinds = (markdown: string) => { const found: (string | undefined)[] = []; docOf(markdown).forEach((node) => { found.push(alertOf(node)?.kind); }); return found; };
    expect(kinds('> [!NOTE]\n> a\n\n> [!tip]\n> b\n\n> [!IMPORTANT]\n>\n> c\n\n> [!WARNING]  \n> d\n\n> [!CAUTION]\n> - e\n'))
      .toEqual(['note', 'tip', 'important', 'warning', 'caution']);
    expect(kinds('> [!NOTE] x\n\n> x\n> [!NOTE]\n\n> [!OTHER]\n> x\n\n> [!NOTE]\n\n> *[!NOTE]*\n> x\n\n[!NOTE]\nx\n'))
      .toEqual([undefined, undefined, undefined, undefined, undefined, undefined]);
    // Not inside a list, a note, or another quote: GitHub draws alerts only at the top level.
    expect(drawn('- > [!NOTE]\n  > x\n\n> > [!NOTE]\n> > x\n')).toEqual([]);
  });

  it('hides the marker and its break, and draws the kind as a word and an icon from fixed strings', () => {
    const items = drawn('> [!WARNING]\n> Careful <b>now</b>.\n');
    expect(items.map((item) => [item.from, item.to, item.type.attrs?.class])).toEqual([
      [0, 29, 'sidelit-alert'], [2, 12, 'alert-source'], [12, 13, 'alert-source'], [2, 2, undefined],
    ]);
    expect(items[0].type.attrs?.['data-sidelit-alert']).toBe('warning');
    const [title] = widgets(items);
    expect(title.textContent).toBe('Warning');
    expect(title.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
    expect(title.dataset.sidelitOverlay).toBe('');
    expect(drawGithub(docOf('> [!WARNING]\n> x\n')).hidden).toEqual([[2, 12]]);
  });

  it('numbers notes in the order they are first referred to, not by label, and links each back to its first reference', () => {
    const items = drawn('B[^b], A[^a], B again[^B].\n\n[^a]: A.\n\n[^b]: B.\n');
    expect(widgets(items).map((dom) => [dom.className, dom.textContent])).toEqual([
      ['sidelit-note-ref', '1'], ['sidelit-note-ref', '2'], ['sidelit-note-ref', '1'], ['sidelit-note-number', '2'], ['sidelit-note-number', '1'],
    ]);
    const notes = items.filter((item) => item.type.attrs?.class === 'sidelit-note');
    expect(notes.map((item) => item.type.attrs?.['data-sidelit-note'])).toEqual(['2', '1']);
    const [reference] = widgets(items);
    expect(reference.getAttribute('role')).toBe('link');
    expect(reference.tabIndex).toBe(0);
    expect(reference.getAttribute('aria-label')).toBe('Note 1');
    const back = widgets(items)[4].querySelector<HTMLElement>('[data-sidelit-note-back]')!;
    expect(back.dataset.sidelitNoteBack).toBe('1');
    expect(back.getAttribute('role')).toBe('link');
  });

  it('marks a reference with no note and a note nobody refers to, and keeps their text', () => {
    const items = drawn('Claim[^gone] and `[^code]`.\n\n[^orphan]: Alone.\n\n```\n[^fence]\n```\n');
    expect(items.map((item) => [item.type.attrs?.class, item.type.attrs?.title])).toEqual([
      ['sidelit-note-missing', 'No note has this label.'],
      ['sidelit-note unreferenced label-above', 'Nothing in the text refers to this note.'],
    ]);
    expect(items[0].from).toBe(6);
    expect(items[0].to).toBe(13);
  });

  it('matches labels as GFM does, and numbers a reference typed in Edit as the draft will read it', () => {
    // GFM folds case fully, so final sigma matches sigma.
    expect(widgets(drawn('A[^Σ].\n\n[^ς]: Note.\n')).map((dom) => dom.textContent)).toEqual(['1', '1']);
    // Typed text in a document with that note: the draft writes it bare, so it is the second reference here.
    const doc = docOf('A[^b] then B[^a].\n\n[^a]: A.\n\n[^b]: B.\n');
    const typed = doc.type.schema.text('Typed [^a] and [^none].');
    const edited = doc.copy(doc.content.replaceChild(0, doc.firstChild!.copy(doc.firstChild!.content.addToStart(typed))));
    const drawnEdited = drawGithub(edited);
    expect(widgets(drawnEdited.items as Drawn[]).filter((dom) => dom.className === 'sidelit-note-ref').map((dom) => dom.textContent)).toEqual(['1', '2', '1']);
    expect(drawnEdited.hidden).toEqual([[7, 11]]);
    expect(write(edited)).toBe('Typed [^a] and [^none].A[^b] then B[^a].\n\n[^a]: A.\n\n[^b]: B.\n');
  });

  it('draws without changing the document or what it writes', () => {
    const markdown = '> [!NOTE]\n> See[^a].\n\nText[^missing].\n\n[^a]: A note.\n';
    const doc = docOf(markdown), before = doc.toJSON();
    drawGithub(doc);
    expect(doc.toJSON()).toEqual(before);
    expect(write(doc)).toBe(markdown);
    // Drawn once for each document.
    expect(drawGithub(doc)).toBe(drawGithub(doc));
  });
});
