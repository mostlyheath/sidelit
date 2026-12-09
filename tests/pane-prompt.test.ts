// The prompt typed into a Rex pane is the one Copy as prompt gives. panes.rs checks it against the request by reading
// this same fixture (`rule_6_*` in src-tauri/src/panes/tests.rs), so the two sides cannot drift apart unseen.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { promptFor } from '../src/prompt';
import { intentInstruction } from '../src/review';

const dir = new URL('./fixtures/pane-prompt/', import.meta.url);

describe('the prompt typed into a pane', () => {
  it('is what Copy as prompt gives for the fixture panes.rs checks', () => {
    const message = JSON.parse(readFileSync(new URL('message.json', dir), 'utf8'));
    expect(promptFor(message)).toBe(readFileSync(new URL('prompt.txt', dir), 'utf8'));
  });

  it('keeps the words that say not to edit, which panes.rs requires for Explain and Review', () => {
    expect(intentInstruction('explain')).toBe('Explain the selected material. Answer without editing files.');
    expect(intentInstruction('review')).toBe('Review the selected material. Report findings and suggestions without editing files.');
  });
});
