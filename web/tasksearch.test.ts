import { test } from 'node:test';
import assert from 'node:assert/strict';
import { foundInArchive } from './tasksearch.ts';

test('an archived task shows for the search the service found it for, and only for that one', () => {
  const found = { q: 'zebra', ids: new Set(['a1']) };
  assert.equal(foundInArchive({ id: 'a1', status: 'archived' }, 'zebra ', found), true);
  assert.equal(foundInArchive({ id: 'a1', status: 'archived' }, 'payment', found), false);
  assert.equal(foundInArchive({ id: 'a1', status: 'input' }, 'zebra', found), false);
});
