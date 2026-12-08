/**
 * The Frige workstation conversation shows a book-level design proposal as the settings it would
 * change, before → after, in words, with Apply as the decision (D-038). Pure rendering; a minimal
 * stand-in for `document` records the elements built.
 */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

/** A minimal element: class, text and children, enough for the list the diff builds. */
const fakeElement = (tag) => ({ tag, className: '', textContent: '', children: [], append(...nodes) { this.children.push(...nodes); } });
globalThis.document = { createElement: fakeElement };
const { bookLayoutDiff, bookSettingText } = await import('../workspaces/frige/thread.js');

test('a book design proposal lists only the settings it changes, in words', () => {
  const before = { trimSize: '6 × 9 in', margins: { top: '0.8in', bottom: '1in', inner: '0.9in', outer: '0.7in' }, fontSize: '11pt', leading: '14.3pt', runningHeads: false, folios: false, rectoOpeners: true, headTitle: '' };
  const after = { ...before, trimSize: '6.14 × 9.21 in', runningHeads: true, folios: true, movementOpening: 'title-recto-epigraph-verso' };
  const list = bookLayoutDiff({ level: 'book', before, after });
  const pairs = [];
  for (let index = 0; index < list.children.length; index += 2) pairs.push([list.children[index].textContent, list.children[index + 1].textContent]);
  assert.deepEqual(pairs, [
    ['Trim', '6 × 9 in → 6.14 × 9.21 in'],
    ['Running heads', 'off → on'],
    ['Page numbers', 'off → on'],
    ['Section openings', 'like any piece → title alone on a recto, epigraph on the facing verso'],
  ]);
  assert.equal(bookSettingText('margins', before.margins), 'top 0.8in · bottom 1in · inner 0.9in · outer 0.7in');
  assert.equal(bookSettingText('headTitle', ''), 'the book title');
});

test('every decision that writes is labelled Apply, imports included', async () => {
  const source = await readFile(new URL('../workspaces/frige/thread.js', import.meta.url), 'utf8');
  assert.match(source, /function changeCards\(changeSet, onDecide, applyLabel = 'Apply'\)/);
  assert.doesNotMatch(source, /button\('accept', 'Accept'/, 'no card hard-codes Accept');
});
