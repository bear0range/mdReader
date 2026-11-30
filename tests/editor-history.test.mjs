import test from 'node:test';
import assert from 'node:assert/strict';
import { DocumentHistory } from '../src/editor/document-history.ts';
const cursor = (at, source = true) => ({ source, anchor: at, head: at });
test('U07 clean files, grouped IME edits, exact CRLF, redo branch invalidation', () => {
  const base = '头\r\n',
    h = new DocumentHistory(base);
  assert.equal(h.canUndo, false);
  assert.equal(h.canRedo, false);
  h.record(base + 'ni', cursor(2), cursor(4), 'ime:a');
  h.record(base + '你', cursor(4), cursor(3), 'ime:a');
  h.record(base + '**你**', cursor(3), cursor(5), 'ime:a');
  assert.equal(h.move(true).raw, base);
  assert.equal(h.canUndo, false);
  assert.equal(h.canRedo, true);
  assert.equal(h.move(false).raw, base + '**你**');
  assert.equal(h.canRedo, false);
  h.move(true);
  h.record(base + '新', cursor(2, false), cursor(3, false), 'rich-insert');
  assert.equal(h.canRedo, false);
  assert.deepEqual(h.move(true), { raw: base, cursor: cursor(2, false) });
});
test('U07 deletes, formatting, navigation and text edits are distinct history operations', () => {
  const h = new DocumentHistory('a');
  h.record('ab', cursor(1), cursor(2), 'type');
  h.record('abc', cursor(2), cursor(3), 'type');
  h.record('**abc**', cursor(1), cursor(3));
  h.record('**ab**', cursor(5), cursor(4), 'delete');
  assert.equal(h.move(true).raw, '**abc**');
  assert.equal(h.move(true).raw, 'abc');
  assert.equal(h.move(true).raw, 'a');
  assert.equal(h.move(true), null);
});
