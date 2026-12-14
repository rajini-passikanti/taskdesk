import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDraft, readWaiting, saveDraft, saveWaiting } from './newdraft.ts';

test('a failed start waits across a reopen and further edits to another draft', () => {
  saveDraft('Write the release notes', 'Docs');
  saveWaiting([{ text: 'Check the totals', project: 'Reports', error: 'Offline' }]);
  assert.deepEqual(openDraft(readWaiting()), { text: 'Write the release notes', project: 'Docs' });
  saveDraft('Write the release notes for Friday', 'Docs');
  assert.equal(openDraft(readWaiting()).text, 'Write the release notes for Friday');
  saveDraft();
  assert.deepEqual(openDraft(readWaiting()), { text: 'Check the totals', project: 'Reports' });
});
