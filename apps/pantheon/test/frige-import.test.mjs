/**
 * Frige workstation "Add to manuscript" helpers (D-036): the editable rows, the request body Frige
 * receives, the author's error wording and the pieces an import contract lists. DOM-free helpers
 * only (the dialog's DOM is built from the same helpers); no browser or Frige is run here.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { importBody, importErrorText, importPieces, newImportKey, outlineRows, pieceTitle } from '../workspaces/frige/import-pieces.js';

const OUTLINE = [{ text: 'CHAPTER TWO', offset: 900 }, { text: '# Night Watch\n\nThe lamp', offset: 12 }, { text: '  II.', offset: 400 }];
const ID = '0123456789abcdef';

test('titles are proposed from the opening line without Markdown marks', () => {
  assert.equal(pieceTitle('# Night Watch\n\nThe lamp'), 'Night Watch');
  assert.equal(pieceTitle('###   Spaced   out  '), 'Spaced out');
  assert.equal(pieceTitle('\n\n  CHAPTER ONE'), 'CHAPTER ONE');
  assert.equal(pieceTitle('###'), 'Untitled');
  assert.equal(pieceTitle('x'.repeat(300)).length, 120);
});

test('rows follow document order and keep the exact start text', () => {
  const rows = outlineRows(OUTLINE);
  assert.deepEqual(rows.map((row) => row.offset), [12, 400, 900]);
  assert.equal(rows[0].start, '# Night Watch\n\nThe lamp', 'the start is sent exactly as Frige gave it');
  assert.ok(rows.every((row) => row.selected));
  assert.deepEqual(outlineRows([{ text: '', offset: 1 }, null, { text: 'a', offset: 1.5 }]), []);
  assert.deepEqual(outlineRows(null), []);
});

test('the import body holds the chosen lines, edited titles and one optional section, never any text', () => {
  const rows = outlineRows(OUTLINE);
  rows[1].selected = false; rows[2].title = '  Chapter Two  ';
  const body = importBody(rows, { attachment: ID, section: ' Part One ', key: 'import-key-0001' });
  assert.deepEqual(body, { attachment: ID, idempotencyKey: 'import-key-0001', pieces: [
    { title: 'Night Watch', start: '# Night Watch\n\nThe lamp', section: 'Part One' },
    { title: 'Chapter Two', start: 'CHAPTER TWO', section: 'Part One' },
  ] });
  assert.deepEqual(Object.keys(importBody(rows, { attachment: ID, key: 'import-key-0001' }).pieces[0]), ['title', 'start'], 'no section when none is named');
  assert.match(newImportKey(), /^import-[0-9a-f-]{36}$/);
});

test('an unusable plan is refused before anything is sent', () => {
  const rows = outlineRows(OUTLINE);
  assert.throws(() => importBody(rows.map((row) => ({ ...row, selected: false })), { attachment: ID, key: 'k-1234567' }), /at least one/);
  assert.throws(() => importBody([{ ...rows[0], title: '   ' }], { attachment: ID, key: 'k-1234567' }), /needs a title/);
  assert.throws(() => importBody([{ ...rows[0], title: 'x'.repeat(121) }], { attachment: ID, key: 'k-1234567' }), /longer than 120/);
  assert.throws(() => importBody(rows, { attachment: ID, section: '../escape', key: 'k-1234567' }), /plain folder name/);
  assert.throws(() => importBody(Array.from({ length: 61 }, () => ({ ...rows[0] })), { attachment: ID, key: 'k-1234567' }), /at most 60/);
});

test('refusals read in plain words and a contract lists its new pieces', () => {
  assert.match(importErrorText({ code: 'START_AMBIGUOUS' }), /more than once/);
  assert.equal(importErrorText({ code: 'UNKNOWN', message: 'Frige said no.' }), 'Frige said no.');
  assert.equal(importErrorText(null), 'The import failed.');
  const contract = { changes: [{ kind: 'import-pieces', files: [{ title: 'Night Watch', relativePath: 'Imported/01 Night Watch.md', lines: 7 }, { title: 'Morning', relativePath: 'Imported/02 Morning.md' }] }] };
  assert.deepEqual(importPieces(contract), [{ title: 'Night Watch', path: 'Imported/01 Night Watch.md', lines: 7 }, { title: 'Morning', path: 'Imported/02 Morning.md', lines: 0 }]);
  assert.deepEqual(importPieces({ changes: [{ kind: 'replace-node-source' }] }), []);
  assert.deepEqual(importPieces(undefined), []);
});
