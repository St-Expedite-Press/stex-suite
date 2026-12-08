/**
 * Book design by conversation: a book conversation reads the book, may propose the book's own
 * settings (trim, type, heads, folios, recto openers and the movement composition), and the author
 * applies or undoes the proposal with a bound Apply (D-038). Also the composition the proposals can
 * set: a movement's title alone on a recto with its epigraph on the facing verso (or a blank verso),
 * a piece that opens on a verso, and the 6.14 x 9.21 in trim, proved with a real LuaLaTeX build.
 *
 * Every book here is synthetic, in a disposable directory.
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { ProjectStore } from '../src/project-store-vault.mjs';
import { assembleBook, buildBook } from '../src/book-assembler.mjs';
import { BOOK_LAYOUT_KEYS, MOVEMENT_OPENINGS, designHash, validateDesign } from '../src/design-settings.mjs';
import { TRIM_SIZES } from '../src/lualatex.mjs';
import { expectedOf } from '../src/change-contract.mjs';
import { violations } from './schema-check.mjs';

const contractSchema = async () => JSON.parse(await readFile(new URL('../../../protocol/frige/change-contract.v1.schema.json', import.meta.url), 'utf8'));

const hasLuaLaTeX = spawnSync('lualatex', ['--version'], { windowsHide: true }).status === 0;
const verse = (title, lines = 6) => `# ${title}\n\n${Array.from({ length: lines }, (_, line) => `Line ${line + 1} of ${title}.`).join('\n')}\n`;

/**
 * A synthetic book shaped like a movement-based collection: front matter (title page, epigraph,
 * preface), a movement whose section note carries an epigraph, and one whose note says it has none.
 */
async function movementBook(context) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'frige-book-design-'));
  context.after(() => rm(root, { recursive: true, force: true }));
  const files = {
    '00_Front_Matter/Title Page.md': '# The Synthetic Book\n',
    '00_Front_Matter/Epigraph.md': 'An epigraph line, for the verso.\n',
    '00_Front_Matter/Preface.md': verse('Preface', 4),
    '01_I_First/00_Section_Note.md': '# I. First Movement\n\nThe movement epigraph, first line.\nIts second line.\n',
    '01_I_First/Opening Poem.md': verse('Opening Poem'),
    '01_I_First/Second Poem.md': verse('Second Poem'),
    '02_II_Second/00_Section_Note.md': '# II. Second Movement\n\n*(no epigraph — see Programme)*\n',
    '02_II_Second/Closing Poem.md': verse('Closing Poem'),
  };
  for (const [relative, source] of Object.entries(files)) {
    await mkdir(path.join(root, 'manuscript', path.dirname(relative)), { recursive: true });
    await writeFile(path.join(root, 'manuscript', relative), source);
  }
  const links = Object.keys(files).map((relative) => `- [[${relative.slice(0, -3)}|${path.basename(relative, '.md')}]]`).join('\n');
  await writeFile(path.join(root, 'manuscript', 'Programme.md'), `# Programme\n\n${links}\n`);
  const store = new ProjectStore(root);
  const graph = await store.initialize();
  const id = (relative) => graph.nodes.find((node) => node.relativePath === relative)?.id;
  return { root, store, graph, id };
}

/** Proposes a book-level layout change through the same path a book conversation's reply takes. */
const proposeBook = async (store, set, summary = 'House style.') => store.createChangeSet('book', { commentary: 'Book design.', changes: [], layout: { set, summary } }, (await store.scopeContext('book')).sources);
/** The author's bound Apply on the book conversation's current contract. */
const applyBook = (store, record) => store.decideChanges('book', record.id, { decision: 'accept', approval: { actor: 'local', expected: expectedOf(record.changes.filter((change) => change.status === 'pending')) } });

test('a book conversation reads the book: its table of contents, then every piece in reading order', async (context) => {
  const { store, graph } = await movementBook(context);
  const { sources, withheld } = await store.scopeContext('book');
  assert.equal(sources[0].relativePath, 'Programme.md');
  assert.deepEqual(sources.slice(1).map((entry) => entry.nodeId), graph.readingOrder.filter((nodeId) => nodeId !== graph.book.tableOfContentsNodeId));
  assert.deepEqual(withheld, []);
  assert.ok(sources.every((entry) => typeof entry.source === 'string' && entry.hash), 'each piece carries its text and hash');
});

test('a book too large for one turn offers what fits and names the rest, never dropping a piece silently', async (context) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'frige-book-large-'));
  context.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(path.join(root, 'manuscript', '01_A'), { recursive: true });
  const names = Array.from({ length: 90 }, (_, index) => `Piece ${String(index + 1).padStart(2, '0')}`);
  for (const name of names) await writeFile(path.join(root, 'manuscript', '01_A', `${name}.md`), verse(name, 2));
  await writeFile(path.join(root, 'manuscript', 'Programme.md'), names.map((name) => `- [[01_A/${name}|${name}]]`).join('\n') + '\n');
  const store = new ProjectStore(root);
  const graph = await store.initialize();
  const { sources, withheld } = await store.scopeContext('book');
  assert.equal(sources.length, 80, 'the inference bound');
  assert.equal(sources[0].nodeId, graph.book.tableOfContentsNodeId, 'the table of contents comes first');
  assert.equal(sources.length + withheld.length, graph.readingOrder.length + 1, 'every piece is offered or named, plus the table of contents');
  assert.ok(withheld.every((entry) => entry.title), 'every piece left out is named');
});

test('the design settings: the new trim, movement openings and verso pieces validate, and an untouched book keeps its hash', () => {
  assert.deepEqual(TRIM_SIZES.get('6.14 × 9.21 in'), ['6.14in', '9.21in']);
  assert.deepEqual(MOVEMENT_OPENINGS, ['standard', 'title-recto-epigraph-verso']);
  assert.ok(BOOK_LAYOUT_KEYS.includes('movementOpening') && BOOK_LAYOUT_KEYS.includes('trimSize'));
  const { design } = validateDesign({ trimSize: '6.14 × 9.21 in', movementOpening: 'title-recto-epigraph-verso', nodes: { 'node-abcdef': { opensVerso: true } } });
  assert.equal(design.trimSize, '6.14 × 9.21 in');
  assert.equal(design.movementOpening, 'title-recto-epigraph-verso');
  assert.deepEqual(design.nodes, { 'node-abcdef': { opensVerso: true } });
  assert.ok(Number.parseFloat(design.margins.inner) > 0, 'house margins follow the new trim');
  assert.match(validateDesign({ movementOpening: 'sideways' }).errors.join(' '), /Movement opening must be one of/);
  assert.match(validateDesign({ nodes: { 'node-abcdef': { opensVerso: 'yes' } } }).errors.join(' '), /Opening on a verso must be on or off/);
  assert.match(validateDesign({ nodes: { 'node-abcdef': { opensRecto: true, opensVerso: true } } }).errors.join(' '), /cannot open on both/);
  assert.match(validateDesign({ sections: { '01_A': { opensVerso: true } } }).errors.join(' '), /opensVerso cannot be set for a section/);
  // `standard` is stored as absent, so books that never set it keep the hash their proofs were made with.
  assert.equal(designHash({ movementOpening: 'standard' }), designHash({}));
  assert.equal(validateDesign({}).design.movementOpening, undefined);
});

test('a book conversation proposes book settings; nothing changes until the author applies it, and the undo restores the exact profile', async (context) => {
  const { store } = await movementBook(context);
  const before = await store.design();
  const beforeHash = designHash(before);
  const { changeSet, dropped } = await proposeBook(store, { trimSize: '6.14 × 9.21 in', movementOpening: 'title-recto-epigraph-verso', runningHeads: true, folios: true });
  assert.deepEqual(dropped, []);
  const [change] = changeSet.changes;
  assert.deepEqual([change.kind, change.level, change.target, change.status], ['set-layout', 'book', 'book', 'pending']);
  assert.equal(change.baseHash, beforeHash);
  assert.equal(change.after.trimSize, '6.14 × 9.21 in');
  assert.notDeepEqual(change.after.margins, change.before.margins, 'margins the book never saved follow the new trim');
  assert.equal(designHash(await store.design()), beforeHash, 'proposing writes nothing');
  assert.deepEqual(violations(await contractSchema(), changeSet), [], 'the pending contract conforms');

  // An Apply that names another profile is refused and writes nothing.
  await assert.rejects(store.decideChanges('book', changeSet.id, { decision: 'accept', approval: { actor: 'local', expected: [{ nodeId: null, baseHash: change.baseHash, afterHash: 'f'.repeat(16) }] } }), { code: 'REVIEW_REQUIRED' });
  assert.equal(designHash(await store.design()), beforeHash);

  const decided = await applyBook(store, changeSet);
  assert.equal(decided.changes[0].status, 'accepted');
  assert.deepEqual(decided.changes[0].decidedBy, { actor: 'local', via: 'author' });
  const applied = await store.design();
  assert.deepEqual([applied.trimSize, applied.movementOpening, applied.runningHeads, applied.folios], ['6.14 × 9.21 in', 'title-recto-epigraph-verso', true, true]);
  assert.equal(designHash(applied), change.afterHash);
  assert.deepEqual(violations(await contractSchema(), decided), [], 'the applied contract conforms');

  // Undo is the author's bound rollback and restores the profile exactly.
  await assert.rejects(store.revertChanges(decided.id), { code: 'REVIEW_REQUIRED' });
  await store.revertChanges(decided.id, { approval: { actor: 'local', expected: expectedOf(decided.changes) } });
  assert.equal(designHash(await store.design()), beforeHash);
  assert.deepEqual(await store.design(), before);
});

test('book proposals refuse unknown keys, invalid values and no-ops, and a profile changed since is stale', async (context) => {
  const { store } = await movementBook(context);
  for (const [set, reason] of [
    [{ opensRecto: true }, /not a book setting/],
    [{ nodes: {} }, /not a book setting/],
    [{ trimSize: 'A4' }, /Trim size must be one of/],
    [{ fontSize: '40pt' }, /Body size must be between/],
    [{ movementOpening: 'sideways' }, /Movement opening must be one of/],
    [{ folios: false }, /would change nothing/],
  ]) {
    const result = await proposeBook(store, set);
    assert.equal(result.changeSet, null, JSON.stringify(set));
    assert.match(result.dropped[0].reason, reason, JSON.stringify(set));
  }
  const { changeSet } = await proposeBook(store, { folios: true });
  await store.saveDesign({ runningHeads: true });
  const decided = await applyBook(store, changeSet);
  assert.equal(decided.changes[0].status, 'stale', 'a profile changed since the proposal is not overwritten');
  assert.equal((await store.design()).folios, false);
});

test('the movement opening composes title, epigraph and blank verso in the typeset document, and names the marker it did not print', async (context) => {
  const { store, id } = await movementBook(context);
  await store.saveDesign({ movementOpening: 'title-recto-epigraph-verso', nodes: { [id('00_Front_Matter/Epigraph.md')]: { opensVerso: true } } });
  const assembled = await assembleBook(store, { scopeId: 'book', mode: 'prefix' });
  const doc = assembled.document;
  const first = id('01_I_First/00_Section_Note.md');
  const second = id('02_II_Second/00_Section_Note.md');
  const block = (nodeId) => doc.slice(doc.indexOf(`% texgraph-node:${nodeId}`), doc.indexOf('\\clearpage', doc.indexOf(`\\tgmark{end}{${nodeId}}`)));
  assert.match(block(first), /\(movement opening\)\n\\tgrecto\n[\s\S]*First Movement[\s\S]*\\clearpage[\s\S]*epigraph, first line[\s\S]*\\tgmark\{end\}/);
  assert.match(block(second), /\\tgblankpage\n\\tgmark\{end\}/);
  assert.doesNotMatch(doc, /no epigraph/, 'the marker is not printed');
  assert.match(assembled.composition.warnings.join(' '), /02_II_Second\/00_Section_Note\.md: its .*composition instruction/);
  assert.match(doc, new RegExp(`% texgraph-node:${id('01_I_First/Opening Poem.md')}\\n\\\\tgrecto`), 'the first poem opens on the recto');
  assert.match(doc, new RegExp(`% texgraph-node:${id('00_Front_Matter/Epigraph.md')}\\n\\\\tgverso`), 'the epigraph opens on a verso');
  const unit = assembled.units.find((entry) => entry.nodeId === first);
  assert.deepEqual([unit.layout.composition, unit.layout.epigraph], ['title-recto-epigraph-verso', 'verso']);
  assert.equal(assembled.units.find((entry) => entry.nodeId === second).layout.epigraph, 'blank');
});

test('a real proof places the title on a recto, the epigraph on the facing verso, a blank verso without one, and the first poem on the recto, at 6.14 x 9.21 in', { skip: !hasLuaLaTeX && 'lualatex is not on PATH' }, async (context) => {
  const { store, id } = await movementBook(context);
  await store.saveDesign({ trimSize: '6.14 × 9.21 in', rectoOpeners: true, movementOpening: 'title-recto-epigraph-verso', nodes: { [id('00_Front_Matter/Epigraph.md')]: { opensVerso: true } } });
  const build = await store.recordBuild(await buildBook(store));
  assert.equal(build.ok, true, build.error || build.log);
  assert.equal(build.pageMap.pagination.verified, true, build.pageMap.pagination.warnings.join(' '));
  const pages = build.pageMap.pages;
  const node = (relative) => build.pageMap.nodes.find((entry) => entry.nodeId === id(relative));
  const side = (page) => pages.find((entry) => entry.bookPage === page)?.side;
  // Front matter: title page recto, epigraph on the facing verso, preface on the recto after it.
  const title = node('00_Front_Matter/Title Page.md'); const epigraph = node('00_Front_Matter/Epigraph.md'); const preface = node('00_Front_Matter/Preface.md');
  assert.equal(side(title.firstPage), 'recto');
  assert.deepEqual([side(epigraph.firstPage), epigraph.firstPage], ['verso', title.lastPage + 1], 'the epigraph faces what follows it');
  assert.deepEqual([side(preface.firstPage), preface.firstPage], ['recto', epigraph.lastPage + 1]);
  // Movement I: title recto, epigraph verso, first poem recto.
  const opening = node('01_I_First/00_Section_Note.md'); const poem = node('01_I_First/Opening Poem.md');
  assert.equal(side(opening.firstPage), 'recto');
  assert.deepEqual([opening.lastPage, side(opening.lastPage)], [opening.firstPage + 1, 'verso'], 'title alone, epigraph on the next page');
  assert.deepEqual([poem.firstPage, side(poem.firstPage)], [opening.lastPage + 1, 'recto']);
  // Movement II: title recto, a blank verso, its poem on the recto.
  const bare = node('02_II_Second/00_Section_Note.md'); const closing = node('02_II_Second/Closing Poem.md');
  assert.equal(side(bare.firstPage), 'recto');
  assert.equal(closing.firstPage, bare.firstPage + 2);
  assert.equal(side(closing.firstPage), 'recto');
  assert.match(build.pageMap.compositionWarnings.join(' '), /composition instruction/);
  // The trim: 6.14 x 9.21 in is 442.08 x 663.12 bp. Read through a PDF parser, as preflight does, because
  // TeX Live keeps page dictionaries in compressed object streams where a byte search cannot see them.
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const task = pdfjs.getDocument({ data: new Uint8Array(await readFile(store.previewPath())), isEvalSupported: false, verbosity: 0 });
  const pdf = await task.promise;
  try {
    for (let number = 1; number <= pdf.numPages; number += 1) {
      const [x0, y0, x1, y1] = (await pdf.getPage(number)).view;
      assert.ok(Math.abs(x1 - x0 - 442.08) < 1 && Math.abs(y1 - y0 - 663.12) < 1, `page ${number} is ${x1 - x0} x ${y1 - y0} bp`);
    }
  } finally { await task.destroy(); }
});

/** A stub inference gateway: every scope turn gets `reply(requestBody)`, and each request body is recorded. */
async function stubGateway(context, reply) {
  const http = await import('node:http');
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

test('by conversation: a book turn reads the pieces, its design proposal waits in the conversation, and Apply and Undo over HTTP change and restore the book', async (context) => {
  const { spawn } = await import('node:child_process');
  const proposal = { trimSize: '6.14 × 9.21 in', movementOpening: 'title-recto-epigraph-verso', folios: true };
  const gateway = await stubGateway(context, () => ({ commentary: 'Here is the house style as book settings.', parts: [], changes: [], layout: { set: proposal, summary: 'The Programme print note.' }, meta: { model: 'stub' } }));
  const root = await mkdtemp(path.join(os.tmpdir(), 'frige-book-design-http-'));
  const appDirectory = new URL('..', import.meta.url);
  const child = spawn(process.execPath, ['server.mjs'], { cwd: appDirectory, env: {
    ...process.env, STEX_FRIGE_PORT: '4471', STEX_FRIGE_PROJECT_DIR: root, STEX_FRIGE_BOOKS_DIR: path.join(root, 'books'),
    STEX_FRIGE_BASE_PATH: '/frige', STEX_FRIGE_SHELL_URL: '/', STEX_FRIGE_INFERENCE_MODE: '', STEX_INFERENCE_URL: gateway.url, STEX_FRIGE_CONVERTER_SOCKET: '',
  } });
  context.after(async () => { const exited = new Promise((resolve) => child.once('exit', resolve)); child.kill(); await exited; await rm(root, { recursive: true, force: true }); });
  await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error('Frige server did not start.')), 5_000);
    child.stdout.on('data', (data) => { if (data.toString().includes('ready')) { clearTimeout(timeout); resolve(); } });
    child.on('error', reject);
  });
  const base = 'http://127.0.0.1:4471/frige/api/stex/publishing/v1';
  const json = { 'content-type': 'application/json' };
  const book = await (await fetch(`${base}/books`, { method: 'POST', headers: json, body: JSON.stringify({ title: 'Conversation Fixture', author: 'A. Author' }) })).json();
  const route = (suffix) => `${base}${suffix}${suffix.includes('?') ? '&' : '?'}book=${book.id}`;
  const post = (suffix, body) => fetch(route(suffix), { method: 'POST', headers: json, body: JSON.stringify(body) });
  const design = async () => (await fetch(route('/project/design'))).json();
  const before = await design();

  const turn = await post('/scopes/book/turn', { message: 'Apply the house style from the Programme print note.' });
  const reply = await turn.json();
  assert.equal(turn.status, 200, JSON.stringify(reply).slice(0, 300));
  const sent = gateway.seen.at(-1);
  assert.equal(sent.scope.kind, 'book');
  assert.ok(sent.scopeSources.length >= 2, 'the book turn carries the table of contents and the pieces');
  const [change] = reply.changeSet.changes;
  assert.deepEqual([change.kind, change.level, change.status], ['set-layout', 'book', 'pending']);
  assert.equal((await design()).hash, before.hash, 'the reply changes nothing');

  const applied = await post('/scopes/book/changes/decide', { changeSetId: reply.changeSet.id, decision: 'accept', expected: expectedOf(reply.changeSet.changes) });
  assert.equal(applied.status, 200);
  const after = await design();
  assert.deepEqual([after.design.trimSize, after.design.movementOpening, after.design.folios], ['6.14 × 9.21 in', 'title-recto-epigraph-verso', true]);
  assert.equal(after.hash, change.afterHash);

  const decided = await applied.json();
  const undone = await post(`/contracts/${decided.id}/revert`, { expected: expectedOf(decided.changes) });
  assert.equal(undone.status, 200);
  assert.equal((await design()).hash, before.hash, 'Undo restores the book');
});

test('review: a movement note loses nothing: heading notes stay with the title, and a note with nothing to print stays on the title page', async (context) => {
  const { store, root, id } = await movementBook(context);
  // Movement I: an editorial note on its heading, then its epigraph. Movement II: only a break and a note after the title.
  await writeFile(path.join(root, 'manuscript', '01_I_First', '00_Section_Note.md'), '# I. First Movement\n\n## Editorial note\n\n> On the title.\n\nThe movement epigraph, first line.\n');
  await writeFile(path.join(root, 'manuscript', '02_II_Second', '00_Section_Note.md'), '# II. Second Movement\n\n---\n\n## Editorial note\n\n> Kept with the title.\n');
  await store.graph({ refresh: true });
  await store.saveDesign({ movementOpening: 'title-recto-epigraph-verso' });
  const assembled = await assembleBook(store, { scopeId: 'book', mode: 'prefix' });
  const doc = assembled.document;
  const block = (nodeId) => doc.slice(doc.indexOf(`% texgraph-node:${nodeId}`), doc.indexOf('\\clearpage', doc.indexOf(`\\tgmark{end}{${nodeId}}`)));
  const first = block(id('01_I_First/00_Section_Note.md'));
  const titlePage = first.slice(0, first.indexOf('\\clearpage'));
  assert.match(titlePage, /First Movement[\s\S]*On the title\./, 'the heading note prints with the title');
  assert.match(first.slice(first.indexOf('\\clearpage')), /movement epigraph/, 'the epigraph is on the verso');
  const second = block(id('02_II_Second/00_Section_Note.md'));
  assert.match(second, /Kept with the title\./, 'a note with nothing else to print is not dropped');
  assert.match(second, /\\tgblankpage/);
});

test('review: undo restores the stored profile the Apply replaced, so unsaved settings follow the house again', async (context) => {
  const { store } = await movementBook(context);
  const stored = async () => JSON.parse(await readFile(path.join(store.stateDirectory, 'design.json'), 'utf8').catch(() => '{}'));
  const before = await stored();
  const { changeSet } = await proposeBook(store, { trimSize: '6.14 × 9.21 in', folios: true, movementOpening: 'title-recto-epigraph-verso' });
  const decided = await applyBook(store, changeSet);
  assert.equal((await stored()).trimSize, '6.14 × 9.21 in');
  await store.revertChanges(decided.id, { approval: { actor: 'local', expected: expectedOf(decided.changes) } });
  assert.deepEqual(await stored(), before, 'nothing the Apply wrote stays pinned');
});

test('review: a 16-digit hash never stands for a text change', async (context) => {
  const { store, id } = await movementBook(context);
  const nodeId = id('01_I_First/Opening Poem.md');
  const node = await store.node(nodeId);
  const { changeSet } = await store.createChangeSet(nodeId, { commentary: 'x', changes: [{ nodeId, source: `${node.source}One more line.\n` }] }, (await store.scopeContext(nodeId)).sources);
  const [change] = changeSet.changes;
  for (const expected of [[{ nodeId, baseHash: change.baseHash.slice(0, 16), afterHash: change.afterHash }], [{ nodeId, baseHash: change.baseHash, afterHash: change.afterHash.slice(0, 16) }]]) {
    await assert.rejects(store.decideChanges(nodeId, changeSet.id, { decision: 'accept', approval: { actor: 'local', expected } }), { code: 'REVIEW_REQUIRED' });
  }
  assert.equal((await store.node(nodeId)).hash, node.hash, 'nothing written');
});

test('from Igor\'s workspace: a design operation is a pending proposal with the settings it changes; only the bound Apply writes it, even with a grant', async (context) => {
  const { parseOperations, runOperations } = await import('../src/igor-operations.mjs');
  const { LOCAL_ACTOR } = await import('../src/actor.mjs');
  const { store } = await movementBook(context);
  const schema = JSON.parse(await readFile(new URL('../../../protocol/frige/operations.v1.schema.json', import.meta.url), 'utf8'));
  const batch = (operations, id = 'design-op-000001') => ({ schemaVersion: 'stex.frige.operations.v1', operationId: id, origin: { kind: 'igor', conversation: 'c1', message: 'm1', simulated: false }, operations });
  const operation = { op: 'design', set: { trimSize: '6.14 × 9.21 in', movementOpening: 'title-recto-epigraph-verso' }, summary: 'The Programme print note.' };
  assert.deepEqual(violations(schema, batch([operation])), []);
  assert.throws(() => parseOperations(batch([{ op: 'design', set: { opensRecto: true } }])), { code: 'INVALID_OPERATIONS' });
  assert.throws(() => parseOperations(batch([{ op: 'design', set: {} }])), { code: 'INVALID_OPERATIONS' });
  assert.ok(violations(schema, batch([{ op: 'design', set: { trimSize: '6 × 9 in', extra: 1 } }])).length, 'the schema refuses an unknown setting');

  await store.exclusive(() => store.grants.create({ operations: ['read-source', 'revise-source'], idempotencyKey: 'grant-key-design1' }, 'local'));
  const before = designHash(await store.design());
  const [result] = (await runOperations(store, batch([operation]), LOCAL_ACTOR)).results;
  assert.deepEqual([result.op, result.status, result.code], ['design', 'pending', 'APPLY_REQUIRED']);
  assert.deepEqual(result.settings.map((entry) => entry.key).sort(), ['margins', 'movementOpening', 'trimSize']);
  assert.equal(designHash(await store.design()), before, 'a grant writes nothing');

  // What the conversation's Apply sends: the contract and the two hashes it showed.
  const decided = await store.decideChanges(result.scope, result.contract, { decision: 'accept', approval: { actor: 'local', expected: [{ nodeId: null, baseHash: result.baseHash, afterHash: result.afterHash }] } });
  assert.equal(decided.changes[0].status, 'accepted');
  assert.equal((await store.design()).trimSize, '6.14 × 9.21 in');
  await store.revertChanges(decided.id, { approval: { actor: 'local', expected: [{ nodeId: null, baseHash: result.baseHash, afterHash: result.afterHash }] } });
  assert.equal(designHash(await store.design()), before);

  const [refused] = (await runOperations(store, batch([{ op: 'design', set: { trimSize: 'A4' } }], 'design-op-000002'), LOCAL_ACTOR)).results;
  assert.deepEqual([refused.status, refused.code], ['refused', 'DESIGN_REFUSED']);
  assert.match(refused.message || refused.error || JSON.stringify(refused), /Trim size must be one of/);
});

test('review: a design op refuses a value of the wrong shape, a stale profile fails closed, and a newer proposal supersedes an older one', async (context) => {
  const { parseOperations, runOperations } = await import('../src/igor-operations.mjs');
  const { LOCAL_ACTOR } = await import('../src/actor.mjs');
  const batch = (operations, id) => ({ schemaVersion: 'stex.frige.operations.v1', operationId: id, origin: { kind: 'igor', conversation: 'c1', message: 'm1', simulated: false }, operations });
  for (const set of [{ trimSize: 7 }, { margins: { gutter: '1in' } }, { headTitle: 'x'.repeat(121) }]) {
    assert.throws(() => parseOperations(batch([{ op: 'design', set }], 'design-shape-01')), { code: 'INVALID_OPERATIONS' }, JSON.stringify(set));
  }
  {
    const { store } = await movementBook(context);
    const apply = (result) => store.decideChanges(result.scope, result.contract, { decision: 'accept', approval: { actor: 'local', expected: [{ nodeId: null, baseHash: result.baseHash, afterHash: result.afterHash }] } });
    // Stale: the profile changes between the proposal and the Apply.
    const [stale] = (await runOperations(store, batch([{ op: 'design', set: { folios: true } }], 'design-stale-001'), LOCAL_ACTOR)).results;
    await store.saveDesign({ runningHeads: true });
    const before = designHash(await store.design());
    assert.equal((await apply(stale)).changes[0].status, 'stale');
    assert.equal(designHash(await store.design()), before, 'a stale Apply writes nothing');
    // Superseded: a newer proposal replaces the older one, whose Apply then fails closed.
    const [older] = (await runOperations(store, batch([{ op: 'design', set: { folios: true } }], 'design-older-001'), LOCAL_ACTOR)).results;
    const [newer] = (await runOperations(store, batch([{ op: 'design', set: { rectoOpeners: false } }], 'design-newer-001'), LOCAL_ACTOR)).results;
    await assert.rejects(apply(older));
    assert.equal(designHash(await store.design()), before, 'the superseded proposal wrote nothing');
    assert.equal((await apply(newer)).changes[0].status, 'accepted');
  }
});
