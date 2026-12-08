/**
 * Importing pieces from a converted upload (D-036): outline extraction, the split
 * plan, the engine's all-or-nothing accept and revert, the author's route, Igor's
 * `import` operation under a grant, and a scope turn's pending import.
 *
 * Every test builds a synthetic book in a temporary directory with a converted
 * upload written the way the conversion pipeline records one. No real manuscript
 * is read or written. The HTTP tests start Frige on its own port with fake or stub
 * inference.
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import http from 'node:http';
import { mkdtemp, mkdir, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { ProjectStore, sourceHash } from '../src/project-store-vault.mjs';
import { LOCAL_ACTOR } from '../src/actor.mjs';
import { parseOperations, runOperations } from '../src/igor-operations.mjs';
import { appendToProgramme, importFrom, outlineOf, parseImportRequest, planPieces } from '../src/manuscript-import.mjs';
import { violations } from './schema-check.mjs';
import { expectedOf } from '../src/change-contract.mjs';

// D-038 / H2.5: an import is always a proposal; only the author's Apply, bound to the plan, adds the pieces.
/** The author's bound Apply on a stored import contract. */
const applyImport = (store, record, actor = LOCAL_ACTOR) => store.decideChanges(record.scopeId || 'book', record.id, { decision: 'accept', approval: { actor: actor.id ?? actor, expected: expectedOf(record.changes.filter((change) => change.status === 'pending')) } });
/** Plans an import, then applies it as the author: the former apply-at-once path, now two explicit steps. */
async function planAndApply(store, payload, options = {}) {
  const planned = await store.importPieces(payload, options);
  if (planned.replayed) return planned;
  return { record: await applyImport(store, planned.record), replayed: false };
}
/** The author's bound rollback of an accepted import. */
const undoImport = (store, record, actor = LOCAL_ACTOR) => store.revertChanges(record.id, { approval: { actor: actor.id ?? actor, expected: expectedOf(record.changes.filter((change) => change.status === 'accepted')) } });

const appDirectory = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const protocol = async (name) => JSON.parse(await readFile(path.join(appDirectory, '..', '..', 'protocol', 'frige', name), 'utf8'));
const ATTACHMENT = '0123456789abcdef';

/** A converted document with Unicode, indentation, a CRLF section and a repeated heading. */
const DOCUMENT = [
  'Preface text before the first piece.', '',
  '# Night Watch', '', 'The lamp — “steady”,', '    and the indented line,', 'café, naïve, 日本語.', '',
  '# Morning', '', 'A line.\r\nA CRLF line.\r\n', '',
  '# Night Watch again', '', 'Last piece.', '',
].join('\n');

/** Writes a synthetic book whose Programme uses the style given, and one converted upload. */
async function syntheticBook(context, { programme = '# Programme\n\n- [[00_Front_Matter/Title Page|Title Page]]\n\n> [!todo] Add pieces.\n', document = DOCUMENT, state = 'pending-review' } = {}) {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'frige-import-'));
  context.after(() => rm(directory, { recursive: true, force: true }));
  const root = path.join(directory, 'import-book');
  await mkdir(path.join(root, 'manuscript', '00_Front_Matter'), { recursive: true });
  await mkdir(path.join(root, '.texgraph', 'extractions'), { recursive: true });
  await writeFile(path.join(root, 'manuscript', 'Programme.md'), programme);
  await writeFile(path.join(root, 'manuscript', '00_Front_Matter', 'Title Page.md'), '# Title\n');
  await writeFile(path.join(root, '.texgraph', 'extractions', `${ATTACHMENT}.txt`), document);
  const entry = { id: ATTACHMENT, name: 'draft.docx', storedAs: 'x-draft.docx', bytes: 10, uploadedAt: '2026-12-01T00:00:00.000Z', extraction: `extractions/${ATTACHMENT}.txt`, converter: 'markitdown-mcp', contextState: state };
  await writeFile(path.join(root, '.texgraph', 'documents.json'), JSON.stringify([entry]));
  const store = new ProjectStore(root);
  await store.initialize();
  /** Marks the upload approved at its current excerpt, as the review step does. */
  const approve = async () => {
    const manifest = JSON.parse(await readFile(path.join(root, '.texgraph', 'documents.json'), 'utf8'));
    const excerpt = await store.attachmentExcerpt(manifest[0]);
    Object.assign(manifest[0], { contextState: 'approved', approvalHash: excerpt.hash, reviewedAt: '2026-12-01T00:01:00.000Z' });
    await writeFile(path.join(root, '.texgraph', 'documents.json'), JSON.stringify(manifest));
  };
  return { root, store, approve, programmeFile: path.join(root, 'manuscript', 'Programme.md') };
}

/** Every file below a directory with its bytes, so a refusal can prove nothing changed. */
async function snapshot(directory, prefix = '') {
  const result = {};
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const relative = `${prefix}${entry.name}`;
    if (entry.isDirectory()) Object.assign(result, { [`${relative}/`]: null }, await snapshot(path.join(directory, entry.name), `${relative}/`));
    else result[relative] = (await readFile(path.join(directory, entry.name))).toString('hex');
  }
  return result;
}

const plan = [
  { title: 'Night Watch', start: '# Night Watch\n\nThe lamp' },
  { title: 'Morning', start: '# Morning' },
  { title: 'Last', start: '# Night Watch again' },
];
const expectedSlices = () => {
  const at = plan.map((piece) => DOCUMENT.indexOf(piece.start));
  return at.map((start, index) => DOCUMENT.slice(start, at[index + 1] ?? DOCUMENT.length));
};
const input = (pieces = plan) => ({ attachment: ATTACHMENT, pieces });

test('the outline lists likely openings, each unique in the document and usable as a start', () => {
  const document = ['Contents', '', 'Chapter 1', 'Chapter 10', '', '# Title heading', '', 'CHAPTER ONE', '', 'Prose follows here.', '', 'II.', '', 'THE SEA', '', 'Chapter 1', '', 'Chapter 10', '', 'a plain sentence that is not a heading at all.', '', 'Epilogue'].join('\n');
  const outline = outlineOf(document);
  assert.ok(outline.length >= 5, JSON.stringify(outline));
  for (const { text, offset } of outline) {
    assert.ok(text.length >= 1 && text.length <= 160);
    assert.equal(document.indexOf(text), offset, `${JSON.stringify(text)} starts at its offset`);
    assert.equal(document.indexOf(text, offset + 1), -1, `${JSON.stringify(text)} occurs once`);
  }
  const texts = outline.map((entry) => entry.text);
  assert.ok(texts.includes('# Title heading') && texts.includes('CHAPTER ONE') && texts.includes('II.') && texts.includes('THE SEA') && texts.includes('Epilogue'));
  // A repeated or prefix-sharing line is extended with what follows it until it is unique.
  assert.ok(texts.some((text) => text.startsWith('Chapter 1\n')), JSON.stringify(texts));
  assert.ok(!texts.includes('a plain sentence that is not a heading at all.'));
  assert.deepEqual(outlineOf(''), []);
  // Bounded: 200 entries of at most 160 characters.
  const many = Array.from({ length: 500 }, (_, index) => `# Heading ${index}\n\nText.`).join('\n\n');
  const bounded = outlineOf(many);
  assert.equal(bounded.length, 200); assert.ok(bounded.every((entry) => entry.text.length <= 160));
});

test('planning cuts exact spans and refuses ambiguous, missing and out-of-order starts', () => {
  const pieces = planPieces(DOCUMENT, plan);
  assert.deepEqual(pieces.map((piece) => piece.source), expectedSlices(), 'spans are the exact slices');
  assert.ok(pieces[1].source.includes('A line.\r\nA CRLF line.\r\n'), 'CRLF kept');
  assert.ok(!pieces.map((piece) => piece.source).join('').includes('Preface'), 'text before the first start is not imported');
  assert.equal(pieces.map((piece) => piece.source).join(''), DOCUMENT.slice(DOCUMENT.indexOf(plan[0].start)));
  const refuse = (pieces, code) => assert.throws(() => planPieces(DOCUMENT, pieces), { code });
  refuse([{ title: 'T', start: '# Night Watch' }], 'START_AMBIGUOUS');
  refuse([{ title: 'T', start: '# Nowhere' }], 'START_NOT_FOUND');
  refuse([plan[1], plan[0]], 'START_OUT_OF_ORDER');
  refuse([plan[0], plan[0]], 'START_OUT_OF_ORDER');
  refuse([{ title: 'T', start: '# Night Watch\n\nThe lamp' }, { title: 'U', start: 'The lamp' }], 'START_OUT_OF_ORDER');
  refuse([], 'INVALID_IMPORT');
  refuse([{ title: '', start: 'x' }], 'INVALID_IMPORT');
  refuse([{ title: 'T', start: 'x', section: '../escape' }], 'INVALID_IMPORT');
  refuse([{ title: 'T', start: 'x', extra: 1 }], 'INVALID_IMPORT');
});

test('the Programme gets links in the style it already uses', () => {
  const entries = [{ title: 'One | Two', relativePath: 'Imported/01 One Two.md' }];
  assert.equal(appendToProgramme('# P\n\n- [[A/B|B]]\n\n> note\n', entries), '# P\n\n- [[A/B|B]]\n- [[Imported/01 One Two|One Two]]\n\n> note\n');
  assert.equal(appendToProgramme('# P\n\n- [B](A/B.md)\n', entries), '# P\n\n- [B](A/B.md)\n- [One Two](<Imported/01 One Two.md>)\n');
  assert.equal(appendToProgramme('# P\r\n\r\n- [[A/B|B]]\r\n', entries), '# P\r\n\r\n- [[A/B|B]]\r\n- [[Imported/01 One Two|One Two]]\r\n', 'CRLF kept');
  assert.equal(appendToProgramme('# P\n', entries), '# P\n\n- [[Imported/01 One Two|One Two]]\n');
});

test('an author import writes the exact bytes, extends the Programme, reads in order and is journaled', async (context) => {
  const { root, store, programmeFile } = await syntheticBook(context);
  const before = await readFile(programmeFile, 'utf8');
  const { record, replayed } = await planAndApply(store, { ...input(), commentary: 'x' }, { provenance: { request: 'import' } });
  assert.equal(replayed, false);
  const change = record.changes[0];
  assert.equal(change.status, 'accepted'); assert.equal(record.status, 'resolved'); assert.equal(record.applying, undefined);
  assert.deepEqual(change.files.map((file) => file.relativePath), ['Imported/01 Night Watch.md', 'Imported/02 Morning.md', 'Imported/03 Last.md']);
  const slices = expectedSlices();
  for (const [index, file] of change.files.entries()) {
    const bytes = await readFile(path.join(root, 'manuscript', file.relativePath));
    assert.ok(bytes.equals(Buffer.from(slices[index], 'utf8')), `${file.relativePath} holds the exact bytes`);
    assert.equal(file.hash, sourceHash(slices[index]));
  }
  const programme = await readFile(programmeFile, 'utf8');
  assert.equal(programme, before.replace('- [[00_Front_Matter/Title Page|Title Page]]\n', '- [[00_Front_Matter/Title Page|Title Page]]\n- [[Imported/01 Night Watch|Night Watch]]\n- [[Imported/02 Morning|Morning]]\n- [[Imported/03 Last|Last]]\n'));
  const graph = await store.graph();
  const order = graph.readingOrder.map((id) => graph.nodes.find((node) => node.id === id).relativePath);
  assert.deepEqual(order, ['00_Front_Matter/Title Page.md', 'Imported/01 Night Watch.md', 'Imported/02 Morning.md', 'Imported/03 Last.md']);
  assert.deepEqual(graph.diagnostics.filter((entry) => entry.code === 'unresolved-table-of-contents-link'), []);
  // The author's save is in each piece's history, after the empty baseline.
  const node = graph.nodes.find((entry) => entry.relativePath === 'Imported/02 Morning.md');
  const history = await store.listRevisions(node.id);
  assert.deepEqual(history.entries.map((entry) => [entry.kind, entry.provenance.role]), [['save', 'author'], ['baseline', 'unattributed']]);
  assert.equal((await store.readRevision(node.id, history.entries[0].id)).source, slices[1]);
  assert.deepEqual(violations(await protocol('change-contract.v1.schema.json'), record), [], 'the stored contract conforms');
  assert.deepEqual(violations(await protocol('change-contract.v1.schema.json'), await store.contract(record.id)), []);
  // The history listing carries no manuscript text.
  const [listed] = await store.contracts();
  assert.equal(listed.id, record.id); assert.ok(!JSON.stringify(listed).includes('lamp'));
  assert.equal(listed.changes[0].files.length, 3);
});

test('a refused plan writes nothing', async (context) => {
  const { root, store } = await syntheticBook(context);
  await mkdir(path.join(root, 'manuscript', 'Imported'));
  await writeFile(path.join(root, 'manuscript', 'Imported', '01 Night Watch.md'), 'mine');
  const before = await snapshot(root);
  const refuse = async (payload, code) => {
    await assert.rejects(planAndApply(store, payload), { code });
    assert.deepEqual(await snapshot(root), before, `${code} left every file as it was`);
  };
  await refuse(input([plan[0], { title: 'Bad', start: '# Nowhere' }]), 'START_NOT_FOUND');
  await refuse(input([{ title: 'A', start: '# Night Watch' }]), 'START_AMBIGUOUS');
  await refuse(input([plan[1], plan[0]]), 'START_OUT_OF_ORDER');
  await refuse({ attachment: 'ffffffffffffffff', pieces: plan }, 'ATTACHMENT_NOT_FOUND');
  // 01 is taken, so numbering continues at 02: no collision. Use a case-variant to force PIECE_EXISTS.
  await writeFile(path.join(root, 'manuscript', 'Imported', '02 morning.md'), 'mine too');
  const taken = { ...input(), pieces: [{ title: 'morning', start: '# Morning', section: 'Imported' }] };
  const second = await planAndApply(store, taken);
  assert.equal(second.record.changes[0].files[0].relativePath, 'Imported/03 morning.md', 'numbering follows the highest number in the folder');
});

test('an existing file or an unconverted upload is refused, and a stale Programme stops acceptance', async (context) => {
  const { root, store, programmeFile } = await syntheticBook(context);
  const { chooseFiles } = await import('../src/manuscript-import.mjs');
  assert.deepEqual(chooseFiles([{ title: 'A', section: 'S' }, { title: 'A', section: 'S' }], ['S/01 A.md']), ['S/02 A.md', 'S/03 A.md'], 'numbering continues after the highest number');
  // Not converted.
  await writeFile(path.join(root, '.texgraph', 'documents.json'), JSON.stringify([{ id: ATTACHMENT, name: 'draft.docx', contextState: 'awaiting-extraction' }]));
  await assert.rejects(planAndApply(store, input()), { code: 'ATTACHMENT_NOT_CONVERTED' });
  await assert.rejects(store.attachmentOutline(ATTACHMENT), { code: 'ATTACHMENT_NOT_CONVERTED' });
  // A pending import goes stale when the Programme changes before it is decided.
  await writeFile(path.join(root, '.texgraph', 'documents.json'), JSON.stringify([{ id: ATTACHMENT, name: 'draft.docx', extraction: `extractions/${ATTACHMENT}.txt`, contextState: 'pending-review' }]));
  const { record } = await store.importPieces(input(), {});
  assert.equal(record.status, 'pending');
  assert.deepEqual((await store.changeSet('book')).id, record.id);
  // A file that appears at a target before the decision is never overwritten.
  const target = path.join(root, 'manuscript', 'Imported', '01 Night Watch.md');
  await mkdir(path.dirname(target)); await writeFile(target, 'mine');
  const collided = await applyImport(store, await store.contract(record.id));
  assert.equal(collided.changes[0].status, 'stale'); assert.match(collided.changes[0].error, /already exists|now exists/);
  assert.equal(await readFile(target, 'utf8'), 'mine');
  await rm(path.dirname(target), { recursive: true });
  const { record: fresh } = await store.importPieces(input(), {});
  assert.equal(fresh.status, 'pending');
  await writeFile(programmeFile, `${await readFile(programmeFile, 'utf8')}\n- [[00_Front_Matter/Title Page|Again]]\n`);
  const decided = await applyImport(store, await store.contract(fresh.id));
  assert.equal(decided.changes[0].status, 'stale');
  await assert.rejects(stat(path.join(root, 'manuscript', 'Imported')), { code: 'ENOENT' }, 'nothing was written');
});

test('a pending import is accepted, rejected or superseded like any proposal', async (context) => {
  const { root, store } = await syntheticBook(context);
  const first = await store.importPieces(input(), {});
  const second = await store.importPieces(input([plan[1]]), {});
  assert.equal((await store.contract(first.record.id)).changes[0].status, 'superseded');
  assert.equal((await store.changeSet('book')).id, second.record.id);
  const decided = await applyImport(store, await store.contract(second.record.id));
  assert.equal(decided.changes[0].status, 'accepted');
  assert.ok((await readFile(path.join(root, 'manuscript', 'Imported', '01 Morning.md'), 'utf8')).startsWith('# Morning'));
  const rejected = await store.importPieces(input([plan[2]]), {});
  const none = await store.decideChanges('book', rejected.record.id, { decision: 'reject' });
  assert.equal(none.changes[0].status, 'rejected');
  await assert.rejects(stat(path.join(root, 'manuscript', 'Imported', '02 Last.md')), { code: 'ENOENT' });
});

test('a revert removes the created files and restores the Programme, and refuses when either changed', async (context) => {
  const { root, store, programmeFile } = await syntheticBook(context);
  const original = await snapshot(root);
  const { record } = await planAndApply(store, input());
  assert.notDeepEqual(await snapshot(root), original);
  // An edit after acceptance makes the revert refuse, and nothing is touched.
  const edited = path.join(root, 'manuscript', 'Imported', '02 Morning.md');
  const kept = await readFile(edited, 'utf8');
  await writeFile(edited, `${kept}edited\n`);
  const afterEdit = await snapshot(root);
  await assert.rejects(undoImport(store, await store.contract(record.id)), { code: 'STALE_SOURCE' });
  assert.deepEqual(await snapshot(root), afterEdit);
  await writeFile(edited, kept);
  const programme = await readFile(programmeFile, 'utf8');
  await writeFile(programmeFile, `${programme}extra\n`);
  await assert.rejects(undoImport(store, await store.contract(record.id)), { code: 'STALE_SOURCE' });
  await writeFile(programmeFile, programme);

  const reverted = await undoImport(store, await store.contract(record.id));
  assert.equal(reverted.changes[0].status, 'reverted');
  assert.deepEqual(await snapshot(root), { ...original, ...Object.fromEntries(Object.entries(await snapshot(root)).filter(([name]) => name.startsWith('.texgraph/'))) }, 'manuscript is as it was');
  assert.equal((await snapshot(path.join(root, 'manuscript')))['Programme.md'], original['manuscript/Programme.md']);
  await assert.rejects(stat(path.join(root, 'manuscript', 'Imported')), { code: 'ENOENT' }, 'the folder the import made is gone');
  assert.deepEqual((await store.graph()).readingOrder.length, 1);
  await assert.rejects(undoImport(store, await store.contract(record.id)), { code: 'NOTHING_TO_REVERT' });
});

test('R5 (A4, H2.5): Igor imports stay pending with or without a grant; only the author\'s Apply adds them', async (context) => {
  const { root, store, approve } = await syntheticBook(context);
  await approve();
  const operation = (pieces = plan) => ({ op: 'import', attachment: ATTACHMENT, pieces });
  let counter = 0;
  const batch = (operations, simulated = false) => ({ schemaVersion: 'stex.frige.operations.v1', operationId: `import-op-${String(++counter).padStart(4, '0')}`, origin: { kind: 'igor', conversation: 'c1', message: 'm1', simulated }, operations });
  const schema = await protocol('operations.v1.schema.json');
  assert.deepEqual(violations(schema, batch([operation()])), []);
  assert.throws(() => parseOperations(batch([{ op: 'import', attachment: 'nope', pieces: plan }])), { code: 'INVALID_OPERATIONS' });
  assert.throws(() => parseOperations(batch([{ op: 'import', attachment: ATTACHMENT, pieces: plan, extra: 1 }])), { code: 'INVALID_OPERATIONS' });

  // No grant: a pending proposal, nothing written.
  const [pending] = (await runOperations(store, batch([operation()]), LOCAL_ACTOR)).results;
  assert.equal(pending.status, 'pending'); assert.equal(pending.pieces, 3);
  await assert.rejects(stat(path.join(root, 'manuscript', 'Imported')), { code: 'ENOENT' });
  assert.equal((await store.contract(pending.contract)).origin.agent, 'igor');

  // A grant with revise-source does not apply it either (D-038): it stays a proposal, and nothing is written.
  await store.exclusive(() => store.grants.create({ operations: ['read-source', 'revise-source'], idempotencyKey: 'grant-key-0001' }, 'local'));
  const [simulated] = (await runOperations(store, batch([operation()], true), LOCAL_ACTOR)).results;
  assert.equal(simulated.status, 'pending');
  await assert.rejects(stat(path.join(root, 'manuscript', 'Imported')), { code: 'ENOENT' });
  const [proposed] = (await runOperations(store, batch([operation()]), LOCAL_ACTOR)).results;
  assert.deepEqual([proposed.status, proposed.code, proposed.pieces, proposed.grant], ['pending', 'APPLY_REQUIRED', 3, undefined]);
  await assert.rejects(stat(path.join(root, 'manuscript', 'Imported')), { code: 'ENOENT' }, 'a grant writes nothing');
  // An Apply that does not name the exact plan writes nothing either.
  const stored = await store.contract(proposed.contract);
  await assert.rejects(store.decideChanges('book', stored.id, { decision: 'accept', approval: { actor: 'local', expected: expectedOf(stored.changes).map(({ contentHash, ...rest }) => (void contentHash, rest)) } }), { code: 'REVIEW_REQUIRED' });
  await assert.rejects(stat(path.join(root, 'manuscript', 'Imported')), { code: 'ENOENT' });
  const contract = await applyImport(store, stored);
  const applied = { contract: contract.id };
  assert.equal(contract.changes[0].status, 'accepted');
  assert.deepEqual(contract.changes[0].decidedBy, { actor: 'local', via: 'author' });
  assert.equal(contract.origin.simulated, false);
  const graph = await store.graph();
  const node = graph.nodes.find((entry) => entry.relativePath === 'Imported/01 Night Watch.md');
  assert.deepEqual((await store.listRevisions(node.id)).entries[0].provenance, { role: 'author', actor: 'local' }, 'the journal names the author');
  assert.deepEqual(violations(await protocol('change-contract.v1.schema.json'), contract), []);

  // A refused plan stops the batch and writes nothing more.
  const results = (await runOperations(store, batch([operation([{ title: 'X', start: '# Nowhere' }]), { op: 'proof' }]), LOCAL_ACTOR)).results;
  assert.deepEqual(results.map((entry) => [entry.status, entry.code]), [['refused', 'START_NOT_FOUND'], ['skipped', undefined]]);

  // Igor can only prepare an undo of an accepted import; the author's bound rollback removes it.
  const [undone] = (await runOperations(store, batch([{ op: 'revert', contract: applied.contract }]), LOCAL_ACTOR)).results;
  assert.notEqual(undone.status, 'reverted', 'Igor never rolls back');
  assert.equal((await stat(path.join(root, 'manuscript', 'Imported'))).isDirectory(), true);
  await undoImport(store, await store.contract(applied.contract));
  await assert.rejects(stat(path.join(root, 'manuscript', 'Imported')), { code: 'ENOENT' });
});

test('only approved uploads are outlined for the model, and only while their approved text is current', async (context) => {
  const { store, approve, root } = await syntheticBook(context);
  assert.deepEqual(await store.approvedAttachmentOutlines(), [], 'a converted but unapproved upload is not offered');
  const own = await store.attachmentOutline(ATTACHMENT);
  assert.equal(own.chars, DOCUMENT.length); assert.ok(own.outline.length >= 3);
  await approve();
  const [offered] = await store.approvedAttachmentOutlines();
  assert.deepEqual(offered, own);
  const schema = (await protocol('../workspace/context.v1.schema.json').catch(async () => JSON.parse(await readFile(path.join(appDirectory, '..', '..', 'protocol', 'workspace', 'context.v1.schema.json'), 'utf8'))));
  assert.deepEqual(violations(schema.properties.attachments, [offered], schema), []);
  // Changing the converted text after approval withdraws it.
  await writeFile(path.join(root, '.texgraph', 'extractions', `${ATTACHMENT}.txt`), `${DOCUMENT}changed`);
  assert.deepEqual(await store.approvedAttachmentOutlines(), []);
});

test('request and reply shapes are checked at the boundary', () => {
  assert.throws(() => parseImportRequest({ attachment: ATTACHMENT, pieces: plan }), { code: 'INVALID_IMPORT' }, 'a key is required');
  assert.throws(() => parseImportRequest({ attachment: ATTACHMENT, pieces: plan, idempotencyKey: 'short' }), { code: 'INVALID_IMPORT' });
  assert.throws(() => parseImportRequest({ attachment: ATTACHMENT, pieces: plan, idempotencyKey: 'key-0000001', more: true }), { code: 'INVALID_IMPORT' });
  const one = parseImportRequest({ attachment: ATTACHMENT, pieces: plan, idempotencyKey: 'key-0000001' });
  const two = parseImportRequest({ attachment: ATTACHMENT, pieces: [plan[0]], idempotencyKey: 'key-0000001' });
  assert.notEqual(one.idempotency.digest, two.idempotency.digest);
  assert.deepEqual(importFrom({ attachment: ATTACHMENT, pieces: [{ title: 'A', start: 'a', section: 'S', junk: 1 }] }), { attachment: ATTACHMENT, pieces: [{ title: 'A', start: 'a', section: 'S' }] });
  for (const bad of [null, [], { attachment: 'x', pieces: plan }, { attachment: ATTACHMENT, pieces: [] }, { attachment: ATTACHMENT, pieces: [{ title: 1, start: 'a' }] }]) assert.equal(importFrom(bad), null);
});

// ---------------------------------------------------------------------------------------------
// HTTP: the author's route, idempotency, the outline route and a scope turn's pending import.
// ---------------------------------------------------------------------------------------------

/** Starts Frige with fake or stub inference and resolves its base URL and a synthetic book with one upload. */
async function startServer(context, port, extra = {}) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'stex-frige-import-http-'));
  const child = spawn(process.execPath, ['server.mjs'], { cwd: appDirectory, env: {
    ...process.env, STEX_FRIGE_PORT: String(port), STEX_FRIGE_PROJECT_DIR: root, STEX_FRIGE_BOOKS_DIR: path.join(root, 'books'),
    STEX_FRIGE_BASE_PATH: '/frige', STEX_FRIGE_SHELL_URL: '/', STEX_FRIGE_INFERENCE_MODE: 'fake', STEX_FRIGE_CONVERTER_SOCKET: '', ...extra,
  } });
  context.after(async () => { const exited = new Promise((resolve) => child.once('exit', resolve)); child.kill(); await exited; await rm(root, { recursive: true, force: true }); });
  await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error('Frige server did not start.')), 5_000);
    child.stdout.on('data', (data) => { if (data.toString().includes('ready')) { clearTimeout(timeout); resolve(); } });
    child.on('error', reject);
  });
  const base = `http://127.0.0.1:${port}/frige/api/stex/publishing/v1`;
  const json = { 'content-type': 'application/json' };
  const created = await fetch(`${base}/books`, { method: 'POST', headers: json, body: JSON.stringify({ title: 'Import Fixture', author: 'A. Author' }) });
  const book = await created.json();
  const route = (suffix) => `${base}${suffix}${suffix.includes('?') ? '&' : '?'}book=${book.id}`;
  // A text upload is decoded by the existing pipeline when no converter is configured.
  const uploaded = await fetch(route('/project/attachments'), { method: 'POST', headers: json, body: JSON.stringify({ attachments: [{ name: 'draft.md', contentBase64: Buffer.from(DOCUMENT).toString('base64') }] }) });
  assert.equal(uploaded.status, 201);
  const [attachment] = await uploaded.json();
  return { route, json, book, attachment, root, post: (suffix, body) => fetch(route(suffix), { method: 'POST', headers: json, body: JSON.stringify(body) }) };
}

test('R6 (A5, H2.5): the author route previews a pending plan, Apply bound to its digest adds it, replays by key and serves the outline', async (context) => {
  const { route, post, attachment, book, root } = await startServer(context, 4461);
  assert.equal(attachment.contextState, 'pending-review', 'the existing pipeline converted the upload');
  const outline = await (await fetch(route(`/project/attachments/${attachment.id}/outline`))).json();
  assert.deepEqual([outline.id, outline.name, typeof outline.chars], [attachment.id, 'draft.md', 'number']);
  assert.ok(outline.outline.length >= 3);
  assert.equal((await fetch(route('/project/attachments/ffffffffffffffff/outline'))).status, 404);

  const body = { attachment: attachment.id, pieces: plan, idempotencyKey: 'import-key-0001' };
  const imported = await post('/project/import', body);
  assert.equal(imported.status, 201);
  const planned = await imported.json();
  assert.equal(planned.changes[0].status, 'pending'); assert.equal(planned.changes[0].files.length, 3);
  assert.match(planned.changes[0].contentHash, /^[a-f0-9]{64}$/);
  const file = path.join(root, 'books', book.id, 'manuscript', 'Imported', '02 Morning.md');
  await assert.rejects(stat(file), { code: 'ENOENT' }, 'previewing writes nothing');
  const unbound = await post(`/scopes/${planned.scopeId}/changes/decide`, { changeSetId: planned.id, decision: 'accept' });
  assert.deepEqual([unbound.status, (await unbound.json()).code], [409, 'REVIEW_REQUIRED']);
  const wrongPieces = await post(`/scopes/${planned.scopeId}/changes/decide`, { changeSetId: planned.id, decision: 'accept', expected: [{ ...expectedOf(planned.changes)[0], contentHash: 'f'.repeat(64) }] });
  assert.deepEqual([wrongPieces.status, (await wrongPieces.json()).code], [409, 'REVIEW_REQUIRED']);
  await assert.rejects(stat(file), { code: 'ENOENT' }, 'an Apply naming other pieces writes nothing');
  const appliedResponse = await post(`/scopes/${planned.scopeId}/changes/decide`, { changeSetId: planned.id, decision: 'accept', expected: expectedOf(planned.changes) });
  assert.equal(appliedResponse.status, 200);
  const contract = await appliedResponse.json();
  assert.equal(contract.changes[0].status, 'accepted');
  assert.equal(await readFile(file, 'utf8'), expectedSlices()[1]);
  const replay = await post('/project/import', body);
  assert.deepEqual([replay.status, (await replay.json()).id], [200, contract.id], 'the same key returns the stored contract and writes nothing twice');
  /** Plans and applies through the routes, as the dialog does. */
  const planApply = async (payload) => {
    const response = await post('/project/import', payload);
    const record = await response.json();
    if (response.status >= 300) return { response, record };
    const decided = await post(`/scopes/${record.scopeId}/changes/decide`, { changeSetId: record.id, decision: 'accept', expected: expectedOf(record.changes) });
    return { response: decided, record: await decided.json() };
  };
  const conflict = await post('/project/import', { ...body, pieces: [plan[0]] });
  assert.deepEqual([conflict.status, (await conflict.json()).code], [409, 'IDEMPOTENCY_CONFLICT']);
  const { response: again, record: second } = await planApply({ ...body, idempotencyKey: 'import-key-0002' });
  assert.equal(again.status, 200);
  assert.equal(second.changes[0].files[0].relativePath, 'Imported/04 Night Watch.md', 'a new key is a new import, numbered after the first');
  assert.deepEqual([(await post(`/contracts/${second.id}/revert`, {})).status], [409], 'an undo that names nothing is refused');
  assert.equal((await post(`/contracts/${second.id}/revert`, { expected: expectedOf(second.changes) })).status, 200, 'the later import is undone first');
  const ambiguous = await post('/project/import', { attachment: attachment.id, pieces: [{ title: 'A', start: '# Night' }], idempotencyKey: 'import-key-0003' });
  assert.deepEqual([ambiguous.status, (await ambiguous.json()).code], [422, 'START_AMBIGUOUS']);
  const invalid = await post('/project/import', { attachment: attachment.id, pieces: plan });
  assert.deepEqual([invalid.status, (await invalid.json()).code], [400, 'INVALID_IMPORT']);
  const undone = await post(`/contracts/${contract.id}/revert`, { expected: expectedOf(contract.changes) });
  assert.equal(undone.status, 200); assert.equal((await undone.json()).changes[0].status, 'reverted');
  await assert.rejects(stat(file), { code: 'ENOENT' });
  assert.equal((await fetch(`${route('/project/import')}`)).status, 405);
});

/** A stub inference gateway: `reply(requestBody)` is the scope-turn reply, and every request body is recorded. */
async function stubGateway(context, reply) {
  const seen = [];
  const server = http.createServer((request, response) => {
    const chunks = [];
    request.on('data', (chunk) => chunks.push(chunk));
    request.on('end', () => {
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
      seen.push(body);
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(JSON.stringify(reply(body)));
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  context.after(() => new Promise((resolve) => { server.close(resolve); server.closeAllConnections?.(); }));
  return { url: `http://127.0.0.1:${server.address().port}`, seen };
}

test('a scope turn sends approved outlines and turns an import reply into a pending contract', async (context) => {
  const holder = { pieces: plan };
  const gateway = await stubGateway(context, () => ({ commentary: 'Here is a split.', parts: [], changes: [], import: { attachment: holder.id, pieces: holder.pieces }, meta: { model: 'stub' } }));
  const { route, post, attachment, book, root } = await startServer(context, 4462, { STEX_FRIGE_INFERENCE_MODE: '', STEX_INFERENCE_URL: gateway.url });
  holder.id = attachment.id;
  const imported = path.join(root, 'books', book.id, 'manuscript', 'Imported');
  const turn = async (message) => { const response = await post('/scopes/book/turn', { message }); assert.equal(response.status, 200); return response.json(); };

  const first = await turn('hello');
  assert.equal(gateway.seen.at(-1).attachments, undefined, 'an unapproved upload is not offered to the model');
  assert.equal(first.changeSet?.changes[0].kind, 'import-pieces', 'the reply still carries an import, which Frige validates');
  const preview = await (await fetch(route(`/project/attachments/${attachment.id}/excerpt`))).json();
  assert.equal((await post(`/project/attachments/${attachment.id}/approve`, { hash: preview.hash })).status, 200);

  const second = await turn('split it');
  const sent = gateway.seen.at(-1).attachments;
  assert.equal(sent.length, 1); assert.equal(sent[0].id, attachment.id);
  assert.ok(sent[0].outline.length >= 3 && sent[0].outline.every((entry) => entry.text.length <= 160 && Number.isInteger(entry.offset)));
  const contract = second.changeSet;
  assert.equal(contract.status, 'pending'); assert.equal(contract.changes[0].status, 'pending');
  assert.equal(second.assistantTurn.changeSetId, contract.id);
  await assert.rejects(stat(imported), { code: 'ENOENT' }, 'a proposal writes nothing');
  assert.equal((await (await fetch(route('/scopes/book/changes'))).json()).id, contract.id, 'it is the scope\'s current proposal');

  // The author decides it with the ordinary decision route.
  const accepted = await post('/scopes/book/changes/decide', { changeSetId: contract.id, decision: 'accept', expected: expectedOf(contract.changes) });
  assert.equal(accepted.status, 200);
  assert.equal((await accepted.json()).changes[0].status, 'accepted');
  assert.equal(await readFile(path.join(imported, '01 Night Watch.md'), 'utf8'), expectedSlices()[0]);

  // A plan Frige cannot place is set aside and reported, never applied.
  holder.pieces = [{ title: 'Nowhere', start: '# Not in the document' }];
  const refused = await turn('again');
  assert.equal(refused.changeSet, null);
  assert.match(refused.assistantTurn.droppedChanges[0].reason, /not in the document/);
});

test('a failure part-way takes back every file written and leaves the Programme as it was', async (context) => {
  const { root, store } = await syntheticBook(context);
  const original = await snapshot(path.join(root, 'manuscript'));
  // The second piece's history cannot be recorded, as when the editorial journal becomes unavailable.
  const prepare = store.editorial.prepare.bind(store.editorial);
  let calls = 0;
  store.editorial.prepare = (...args) => { if (++calls === 2) throw Object.assign(new Error('The editorial journal is unavailable.'), { code: 'EDITORIAL_UNAVAILABLE' }); return prepare(...args); };
  const { record } = await planAndApply(store, input());
  assert.equal(record.changes[0].status, 'failed'); assert.match(record.changes[0].error, /editorial journal is unavailable/);
  assert.equal(record.applying, undefined);
  assert.deepEqual(await snapshot(path.join(root, 'manuscript')), original, 'the manuscript is exactly as it was');
  assert.equal((await store.graph()).readingOrder.length, 1);
  // A section folder that is not a folder is refused before anything is written.
  store.editorial.prepare = prepare;
  await writeFile(path.join(root, 'manuscript', 'Blocked'), 'not a folder');
  const blocked = input([{ ...plan[0], section: 'Imported' }, { ...plan[1], section: 'Blocked' }]);
  await assert.rejects(planAndApply(store, blocked), { code: 'PATH_UNSAFE' });
  assert.deepEqual(Object.keys(await snapshot(path.join(root, 'manuscript'))).filter((name) => name.startsWith('Imported')), []);
});

test('an import interrupted before it finished is taken back when the book is next used', async (context) => {
  const { root, store, programmeFile } = await syntheticBook(context);
  const original = await snapshot(path.join(root, 'manuscript'));
  const { record } = await store.importPieces(input(), {});
  const change = record.changes[0];
  // Reproduce a stop after the first file and the Programme were written, with the intent recorded.
  await mkdir(path.join(root, 'manuscript', 'Imported'));
  await writeFile(path.join(root, 'manuscript', change.files[0].relativePath), change.files[0].source);
  await writeFile(programmeFile, change.programme.source);
  const stored = JSON.parse(await readFile(path.join(root, '.texgraph', 'contracts', `${record.id}.json`), 'utf8'));
  stored.applying = { startedAt: new Date().toISOString(), nodeIds: [] };
  await writeFile(path.join(root, '.texgraph', 'contracts', `${record.id}.json`), JSON.stringify(stored));
  const restarted = new ProjectStore(root);
  await restarted.initialize();
  const settled = await restarted.contract(record.id);
  assert.equal(settled.changes[0].status, 'failed'); assert.match(settled.changes[0].error, /interrupted/); assert.equal(settled.applying, undefined);
  assert.deepEqual(Object.keys(await snapshot(path.join(root, 'manuscript'))).filter((name) => name.endsWith('.md')), Object.keys(original).filter((name) => name.endsWith('.md')));
  assert.equal(await readFile(programmeFile, 'utf8'), change.programme.before);
});
