// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import MessageBar, { ErrorText } from '../src/MessageView';
import { PANE_STATUS_UNREAD, Problem, deliveryError, dismissAt, errorPair, explainError, notice, sentence, type Queued } from '../src/messages';

let root: Root | undefined;
afterEach(async () => { await act(async () => root?.unmount()); document.body.replaceChildren(); root = undefined; });
async function mount(element: React.ReactElement) {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('div'); document.body.append(host); root = createRoot(host);
  await act(async () => root!.render(element));
  return host;
}
const queued = (...items: Parameters<typeof explainError>[]) => items.map(([raw], id): Queued => ({ ...explainError(raw, 'do it'), id }));

describe('mapping a failure to a sentence', () => {
  it('classifies on the system\'s message, not on a path that names a cause', () => {
    const missing = explainError('/work/Permission Denied/a.md: No such file or directory (os error 2)', 'open it');
    expect(missing.text).toBe('That file or folder could not be found.');
    expect(missing.details).toContain('/work/Permission Denied/a.md');
    expect(explainError('/work/No such file/a.md: Permission denied (os error 13)').text).toMatch(/not allowed/);
    expect(explainError('/work/read-only file system/a.md: kaboom').text).toBe('Something went wrong.');
  });
  it('words a known failure and keeps the system text under Details', () => {
    const message = explainError('Error: failed to create "/x/a.md": Permission denied (os error 13)', 'save the copy');
    expect(message.tone).toBe('error');
    expect(message.text).toBe('Sidelit is not allowed to use that file or folder.');
    expect(message.next).toMatch(/permissions/);
    expect(message.details).toContain('Permission denied (os error 13)');
  });
  it('falls back to a general sentence for an unknown failure, with the system text and no guess at the cause', () => {
    const message = explainError(new Error('kaboom 0x80'), 'save the copy');
    expect(message.text).toBe('Sidelit could not save the copy.');
    expect(message.details).toBe('kaboom 0x80');
    expect(sentence(message)).not.toMatch(/permission|network|disk/i);
    expect(explainError('x').text).toBe('Something went wrong.');
  });
  it('passes a sentence Sidelit worded itself through, without Details', () => {
    expect(explainError(new Problem('Select 1–20 notes.'))).toEqual({ tone: 'error', text: 'Select 1–20 notes.', next: undefined });
  });
  it('is a notice, not an error, when something happened and nothing failed', () => {
    expect(notice('Copy saved.', 'The original draft was kept.')).toEqual({ tone: 'notice', text: 'Copy saved.', next: 'The original draft was kept.' });
  });
  it('keeps the system text of a delivery failure and says it may be uncertain', () => {
    const pair = deliveryError('Error: Pi session disconnected', 'Delivery may be uncertain.', 'send the request to Pi');
    expect(pair.text).toBe('Delivery may be uncertain.');
    expect(pair.details).toMatch(/could not reach that Pi session/);
    expect(pair.details).toMatch(/Pi session disconnected/);
    expect(errorPair('boom', 'save the notes')).toMatchObject({ error: expect.stringContaining('Sidelit could not save the notes.'), errorDetails: 'boom' });
  });
  it("holds the pane's passing status failure to panes.rs's words", () => {
    expect(readFileSync('src-tauri/src/panes.rs', 'utf8')).toContain(JSON.stringify(PANE_STATUS_UNREAD));
  });
  // SID-42: each of these is Rust's own sentence (agents.rs, panes.rs, remote/rex.rs, remote/mod.rs).
  it('names Pi for Rex failing to show a Pi session, and for nothing else Rex could not do', () => {
    for (const pi of ['Rex could not focus that session. It may have closed.', 'This Pi session is not associated with Rex', 'Could not open Rex: Broken pipe (os error 32)'])
      expect(explainError(pi, 'finish that').text).toBe('Rex could not show that Pi session.');
    expect(explainError('Rex could not show that pane. It may have closed.', 'finish that')).toMatchObject({ text: 'Rex could not show that pane.', next: 'It may have closed. Refresh the list.' });
    for (const other of ['Rex could not show that pane. It may have closed.', 'Rex could not be started.', 'Rex could not do that.', 'Rex could not reach that machine.', 'Rex could not open a pane on that machine.', "Rex could not forward the Sidelit host's port.", "Rex could not make Sidelit's session."]) {
      const message = explainError(other, 'ask Rex for its machines');
      expect(sentence(message), other).not.toMatch(/\bPi\b/);
      expect(message.details).toBe(other);
    }
    expect(explainError('Rex could not be started.', 'ask Rex for its machines').text).toBe('Sidelit could not ask Rex for its machines.');
  });
});

describe('what a person sees', () => {
  it('shows no bare error string: a sentence, then Details with the system text', async () => {
    const host = await mount(<ErrorText error="Error: Not a directory" doing="read that folder" />);
    expect(host.querySelector('.message-sentence')!.textContent).toBe('Sidelit could not read that folder. Try again. If it keeps happening, the system\'s text is under Details.');
    expect(host.querySelector('summary')!.textContent).toBe('Details');
    expect(host.querySelector('pre')!.textContent).toBe('Not a directory');
  });
  it('draws an error as an alert and a notice as a status, never alike', async () => {
    const host = await mount(<MessageBar messages={[{ ...notice('Copy saved.'), id: 1 }]} onDismiss={() => {}} onDismissAll={() => {}} />);
    const bar = host.querySelector('section')!;
    expect(bar.getAttribute('role')).toBe('status');
    expect(bar.classList.contains('error-banner')).toBe(false);
    expect(bar.querySelector('.mark-coral')).toBeNull();
    expect(bar.querySelector('button')!.getAttribute('aria-label')).toBe('Dismiss notice');
    await act(async () => root!.render(<MessageBar messages={queued(['boom'])} onDismiss={() => {}} onDismissAll={() => {}} />));
    const error = host.querySelector('section')!;
    expect(error.getAttribute('role')).toBe('alert');
    expect(error.classList.contains('error-banner')).toBe(true);
    expect(error.querySelector('.mark-coral')).not.toBeNull();
  });
  it('says how many wait, and steps through and dismisses them', async () => {
    let list = queued(['one'], ['two'], ['three']);
    const dismissed: number[] = [];
    const host = await mount(<MessageBar messages={list} onDismiss={id => dismissed.push(id)} onDismissAll={() => dismissed.push(-1)} />);
    // The newest is the one to read.
    expect(host.querySelector('.message-count')!.textContent).toBe('3 of 3');
    expect(host.querySelector('pre')!.textContent).toBe('three');
    const button = (label: string) => host.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!;
    expect(button('Next message').getAttribute('aria-disabled')).toBe('true');
    await act(async () => button('Previous message').click());
    expect(host.querySelector('.message-count')!.textContent).toBe('2 of 3');
    await act(async () => button('Dismiss error').click());
    await act(async () => [...host.querySelectorAll('button')].find(b => b.textContent === 'Dismiss all')!.click());
    expect(dismissed).toEqual([1, -1]);
    expect(dismissAt(list, 1, 1)).toMatchObject({ at: 1, queue: [{ id: 0 }, { id: 2 }] });
    expect(dismissAt(list.slice(0, 1), 0, 0).queue).toEqual([]);
  });
  it('shows a single message without a count or stepping', async () => {
    const host = await mount(<MessageBar messages={queued(['boom'])} onDismiss={() => {}} onDismissAll={() => {}} />);
    expect(host.querySelector('.message-count')).toBeNull();
    expect([...host.querySelectorAll('button')].map(b => b.textContent)).toEqual(['Dismiss']);
  });
});
