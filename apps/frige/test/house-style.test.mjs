/**
 * Frige regression tests for the St. Expedite Press house style (D-037): the
 * house file and its schema, inheritance and override precedence, proportional
 * geometry, font loading by path, front matter and colophon, and a real
 * LuaLaTeX proof of a synthetic book. Fixtures are synthetic and disposable.
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFile, mkdtemp, mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { assembleBook, buildBook } from '../src/book-assembler.mjs';
import { DESIGN_DEFAULTS, designDocument, designHash, designOverrides, normalizeDesign, validateDesign } from '../src/design-settings.mjs';
import { HOUSE, HOUSE_DIGEST, fontPath, houseLeading, houseMargins, verifiedIsbn } from '../src/house-style.mjs';
import { colophonTeX, editionMetadata } from '../src/house-matter.mjs';
import { ProjectStore } from '../src/project-store-vault.mjs';
import { violations } from './schema-check.mjs';

const hasLuaLaTeX = spawnSync('lualatex', ['--version'], { windowsHide: true }).status === 0;
const hasPdfTools = spawnSync('pdffonts', ['-v'], { windowsHide: true }).error === undefined && spawnSync('pdftotext', ['-v'], { windowsHide: true }).error === undefined;
const schema = JSON.parse(await readFile(new URL('../../../protocol/frige/house-style.v1.schema.json', import.meta.url), 'utf8'));

/** Creates a disposable synthetic book: a title ticket, a poem with indented and very long lines, and a piece with a note. */
async function syntheticBook(context, { ticket } = {}) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'texgraph-house-')); context.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(path.join(root, 'manuscript', '01_Poems'), { recursive: true }); await mkdir(path.join(root, 'texgraph'), { recursive: true });
  await writeFile(path.join(root, 'manuscript', '01_Poems', 'First.md'), '# First Poem\n\nA short opening line\n  an indented second line\nA third line that is far too long for the measure of this small page and so must take a hanging continuation instead of being broken by the machine\n\nA second stanza begins here\n');
  await writeFile(path.join(root, 'manuscript', '01_Poems', 'Second.md'), '# Second Poem\n\nThe only line of a very short poem\n');
  await writeFile(path.join(root, 'manuscript', 'Programme.md'), '- [First](01_Poems/First.md)\n- [Second](01_Poems/Second.md)\n');
  if (ticket) await writeFile(path.join(root, 'texgraph', 'settings.json'), JSON.stringify(ticket));
  const store = new ProjectStore(root); await store.initialize();
  return { root, store };
}

const TICKET = { identity: { title: 'A Synthetic Book', subtitle: 'Poems for Testing', author: 'Test Author', year: '2026', copyright: 'Copyright © 2026 Test Author', isbn: '978-0-306-40615-7' } };

test('the house file satisfies its schema and the schema rejects a tampered house', () => {
  assert.deepEqual(violations(schema, HOUSE), []);
  const tampered = structuredClone(HOUSE); tampered.orthography.appliedToAuthorialText = true; tampered.extra = 1; delete tampered.colophon;
  assert.ok(violations(schema, tampered).length >= 3, 'authorial orthography, an unknown key and a missing section are all refused');
  assert.equal(HOUSE.schemaVersion, 'stex.frige.house-style.v1');
  assert.equal(HOUSE.colophon.declaration.text, 'No algorithms were granted editorial authority.');
  assert.equal(HOUSE.institution.device.asset, null, 'no press device is vendored, so none is claimed');
});

test('geometry follows the house proportions of the trim, mirrored, at the reference and another trim', () => {
  assert.deepEqual(DESIGN_DEFAULTS.margins, { top: '0.85in', bottom: '1.0965in', inner: '0.902in', outer: '0.748in' });
  assert.equal(DESIGN_DEFAULTS.trimSize, '5.5 × 8.5 in');
  assert.deepEqual(houseMargins(6, 9), { top: '0.9in', bottom: '1.161in', inner: '0.984in', outer: '0.816in' });
  assert.deepEqual(normalizeDesign({ trimSize: '6 × 9 in' }).margins, { top: '0.9in', bottom: '1.161in', inner: '0.984in', outer: '0.816in' }, 'a trim chosen by the book re-proportions the margins it did not set');
  const [reference] = [normalizeDesign({})]; const text = 5.5 - 0.902 - 0.748; const height = 8.5 - 0.85 - 1.0965;
  assert.equal(Number(text.toFixed(2)), 3.85); assert.equal(Number(height.toFixed(2)), 6.55, 'the text block is 3.85 x 6.55 in');
  assert.ok(Number.parseFloat(reference.margins.bottom) > Number.parseFloat(reference.margins.top), 'the lower margin exceeds the upper');
  assert.equal(houseLeading(11), '14.3pt'); assert.equal(houseLeading(10), '13pt');
  assert.equal(normalizeDesign({ fontSize: '10pt' }).leading, '13pt', 'leading follows the edition base size when the book did not set it');
});

test('effective design: house defaults, then the book’s explicit overrides, and explicit values always win', () => {
  const house = normalizeDesign({});
  assert.deepEqual([house.bodyFont, house.fontSize, house.rectoOpeners, house.frontMatter, house.colophonDeclaration], ['Source Serif 4', '11pt', true, true, false]);
  const edition = normalizeDesign({ trimSize: '5 × 8 in', fontSize: '12pt', bodyFont: 'Crimson Pro', margins: { inner: '0.7in' } });
  assert.deepEqual([edition.trimSize, edition.fontSize, edition.bodyFont, edition.margins.inner], ['5 × 8 in', '12pt', 'Crimson Pro', '0.7in']);
  assert.equal(edition.margins.outer, houseMargins(5, 8).outer, 'a margin the book left out follows the house for its trim');
  assert.equal(edition.leading, '15.6pt');
  // A legacy profile saved before the house existed keeps every value it saved.
  const legacy = normalizeDesign({ trimSize: '6 × 9 in', margins: { top: '0.5in', bottom: '0.5in', inner: '0.5in', outer: '0.5in' }, bodyFont: 'Latin Modern Roman', fontSize: '11pt', leading: '13.6pt', runningHeads: false, folios: false, rectoOpeners: true, headTitle: '' });
  assert.deepEqual([legacy.trimSize, legacy.margins.inner, legacy.bodyFont, legacy.leading], ['6 × 9 in', '0.5in', 'Latin Modern Roman', '13.6pt']);
  assert.equal(validateDesign({ printing: 'x'.repeat(121) }).errors.length, 1);
  assert.notEqual(designHash({}), designHash({ trimSize: '5 × 8 in' }));
  assert.equal(designHash({}), designHash(DESIGN_DEFAULTS));
});

test('only overrides are stored; a stored value is kept, an author can apply the house style and restore the earlier profile', async (context) => {
  const { root, store } = await syntheticBook(context);
  const stored = async () => JSON.parse(await readFile(path.join(root, '.texgraph', 'design.json'), 'utf8'));
  await store.saveDesign({ folios: true, trimSize: '6 × 9 in', baseHash: undefined });
  assert.deepEqual(await stored(), { trimSize: '6 × 9 in', folios: true }, 'values equal to the house are not copied into the book');
  assert.equal((await store.design()).margins.inner, '0.984in');
  // A legacy full profile stays as written until the author saves, and then keeps every value it had.
  const legacy = { trimSize: '6 × 9 in', margins: { top: '0.5in', bottom: '0.5in', inner: '0.5in', outer: '0.5in' }, bodyFont: 'Latin Modern Roman', fontSize: '11pt', leading: '13.6pt', runningHeads: false, folios: false, rectoOpeners: true, headTitle: '' };
  await writeFile(path.join(root, '.texgraph', 'design.json'), `${JSON.stringify(legacy, null, 2)}\n`);
  assert.equal((await store.design()).bodyFont, 'Latin Modern Roman', 'the existing book is not restyled by reading it');
  await store.saveDesign({ folios: true });
  assert.deepEqual(await stored(), { ...legacy, folios: true }, 'a save keeps the values the book had saved');
  const before = await stored();
  const applied = await store.applyHouseStyle();
  assert.equal(applied.restorable, true); assert.deepEqual(await stored(), {}, 'every book-level override is cleared');
  assert.deepEqual([applied.design.bodyFont, applied.design.trimSize, applied.design.margins.inner], ['Source Serif 4', '5.5 × 8.5 in', '0.902in']);
  assert.equal(await store.hasPreviousDesign(), true);
  await store.restorePreviousDesign();
  assert.deepEqual(await stored(), before, 'the previous profile returns byte for byte in content');
  await assert.rejects(() => store.restorePreviousDesign(), { code: 'NO_PREVIOUS_DESIGN' });
  assert.deepEqual(designOverrides(validateDesign({}).design, null), {}, 'a pure house design stores nothing');
});

test('the emitted preamble loads both vendored faces by path and never asks TeX to synthesize a style', async () => {
  const document = designDocument({ runningHeads: true, folios: true }, { title: 'T' });
  const directory = fontPath();
  for (const file of ['SourceSerif4-Regular.otf', 'SourceSerif4-It.otf', 'SourceSerif4-Bold.otf', 'SourceSerif4-BoldIt.otf', 'SourceSerif4-Semibold.otf', 'IMFellEnglishSC-Regular.ttf']) {
    assert.ok(document.includes(file), `${file} is named in the preamble`);
    await stat(path.join(directory, file));
  }
  assert.match(document, /Path=\{[^}]+house\/fonts\/\}/);
  assert.doesNotMatch(document, /FakeSlant|FakeBold|FakeSmallCaps|AutoFake|\\scshape|\\textsc/, 'no artificial small capitals, slant or weight');
  assert.doesNotMatch(document, /IfFontExistsTF/, 'the house faces are never looked up on the system');
  const third = designDocument({ bodyFont: 'Crimson Pro' });
  assert.match(third, /\\IfFontExistsTF\{Crimson Pro\}/); assert.match(third, /TEXGRAPH-FONT-FALLBACK: Crimson Pro/, 'a missing edition font keeps its fallback trace');
  assert.match(third, /IMFellEnglishSC-Regular\.ttf/, 'the display face stays the house face');
  assert.match(document, /\\setlength\\parindent\{1em\}/); assert.match(document, /\\widowpenalty=10000/); assert.match(document, /\\def\\ps@tgopen/);
});

test('the colophon is generated from the edition and the declaration prints only when configured', () => {
  const plain = colophonTeX(normalizeDesign({}));
  assert.match(plain, /set in \\tgbodyfontname\{\}, with headings in IM Fell English SC/);
  assert.match(plain, /5\.5 by 8\.5 inches/); assert.match(plain, /typeset in LuaLaTeX/);
  assert.doesNotMatch(plain, /algorithms/); assert.doesNotMatch(plain, /Printed and bound/, 'no printing location is invented');
  const stated = colophonTeX(normalizeDesign({ trimSize: '6 × 9 in', printing: 'the United States', colophonDeclaration: true }));
  assert.match(stated, /6 by 9 inches/); assert.match(stated, /Printed and bound in the United States\./); assert.match(stated, /No algorithms were granted editorial authority\./);
  assert.equal(verifiedIsbn('978-0-306-40615-7'), '9780306406157'); assert.equal(verifiedIsbn('978-0-306-40615-8'), null); assert.equal(verifiedIsbn('0-306-40615-2'), '0306406152');
  assert.deepEqual([editionMetadata({ identity: { title: 'T', author: 'A', isbn: '123' } }).isbnRejected, editionMetadata({}).title], [true, '']);
});

test('front matter is composed only from edition metadata, and an isolated proof has none', async (context) => {
  const without = await syntheticBook(context);
  assert.doesNotMatch((await assembleBook(without.store)).document, /house front matter/, 'a book with no title and author in its ticket gets no invented title page');
  const { store } = await syntheticBook(context, { ticket: { identity: { ...TICKET.identity, isbn: '978-0-306-40615-8' } } });
  const assembled = await assembleBook(store);
  assert.equal(assembled.houseMatter.composed, true); assert.equal(assembled.houseMatter.colophon, true);
  assert.match(assembled.houseMatter.warnings.join(' '), /check digit/);
  assert.doesNotMatch(assembled.document, /ISBN /, 'an ISBN that fails its check digit is withheld');
  assert.match(assembled.document, /Nouvelle-Orléans/); assert.match(assembled.document, /A Synthetic Book/); assert.doesNotMatch(assembled.document, /Orleans, Louisiana\\par\\vskip/);
  assert.match(assembled.document, /\\thispagestyle\{tgopen\}/, 'poem openings carry no running head');
  assert.match(assembled.document, /\\raggedright\\hyphenpenalty=10000/, 'verse is ragged and unhyphenated');
  const section = (await store.graph()).book.sections[0];
  assert.ok(section, 'the synthetic book has a section');
  assert.doesNotMatch((await assembleBook(store, { scopeId: section.id, mode: 'isolated' })).document, /house front matter|house colophon/, 'an isolated proof continues the book and carries neither');
});

test('a real LuaLaTeX proof embeds both house faces, keeps verse lineation and composes front matter and colophon', { skip: !hasLuaLaTeX && 'lualatex is not on PATH' }, async (context) => {
  const { store } = await syntheticBook(context, { ticket: TICKET });
  await store.saveDesign({ runningHeads: true, folios: true, printing: 'the United States', colophonDeclaration: true });
  const result = await buildBook(store); assert.equal(result.ok, true, result.error);
  assert.doesNotMatch(result.log, /TEXGRAPH-FONT-FALLBACK/, 'no font was replaced');
  assert.equal(result.pageMap.pagination.verified, true, result.pageMap.pagination.warnings.join(' '));
  assert.equal(result.pageMap.nodes[0].firstPage, 3, 'the title page and copyright verso precede the first piece, which opens on a recto');
  const last = result.pageMap.pages.at(-1); assert.equal(last.blank, true, 'the colophon page belongs to no piece');
  assert.ok(result.pageMap.pages.slice(0, 2).every((page) => page.blank));
  assert.equal(result.pageMap.nodes.at(-1).lastPage, result.pageMap.pagination.physicalPageCount - 1, 'the colophon is not attributed to the last piece');
  if (process.env.STEX_HOUSE_PROOF_DIR) { await mkdir(process.env.STEX_HOUSE_PROOF_DIR, { recursive: true }); await copyFile(store.previewPath(), path.join(process.env.STEX_HOUSE_PROOF_DIR, 'house-style-proof.pdf')); }
  if (!hasPdfTools) return;
  const fonts = spawnSync('pdffonts', [store.previewPath()], { encoding: 'utf8' }).stdout;
  assert.match(fonts, /SourceSerif4-Regular/); assert.match(fonts, /IM_FELL_English_SC|IMFELL/i);
  for (const line of fonts.split(/\r?\n/).slice(2).filter(Boolean)) assert.match(line, /\syes\s+yes\s/, `embedded and subset: ${line}`);
  const text = spawnSync('pdftotext', ['-layout', '-enc', 'UTF-8', store.previewPath(), '-'], { encoding: 'utf8' }).stdout;
  const flat = text.replace(/\s+/g, ' ');
  for (const expected of ['A Synthetic Book', 'Poems for Testing', 'Test Author', 'Nouvelle-Orléans', 'ISBN 9780306406157', 'No algorithms were granted editorial authority.', '5.5 by 8.5 inches', 'set in Source Serif 4, with headings in IM Fell English SC']) assert.ok(flat.includes(expected), `the proof prints: ${expected}`);
  const lines = text.split(/\r?\n/).map((line) => line.trim());
  const at = (needle) => lines.findIndex((line) => line.includes(needle));
  assert.ok(at('A short opening line') >= 0 && at('an indented second line') === at('A short opening line') + 1, 'verse lines stay on their own lines in order');
  assert.ok(at('A third line that is far too long') >= 0 && at('machine') > at('A third line that is far too long'), 'a long line continues instead of being cut');
  assert.ok(/^\s{2,}an indented second line/.test(text.split(/\r?\n/).find((line) => line.includes('an indented second line'))), 'indentation is preserved');
});
