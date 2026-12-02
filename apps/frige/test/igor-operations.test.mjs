/**
 * Standing grants and Igor's operations (D-034, D-038): the grant record and the
 * operations route. Since D-038 nothing Igor sends is accepted: a revise is a
 * pending proposal and a revert is a prepared undo, both waiting for the
 * author's explicit Apply (covered end to end in explicit-apply.test.mjs).
 *
 * Every test builds a synthetic book in a temporary directory. No test reads or
 * writes a real manuscript. The HTTP tests start Frige on its own port with
 * disposable state; the rest drive the store and operations module directly.
 */
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { ProjectStore, sourceHash } from '../src/project-store-vault.mjs';
import { LOCAL_ACTOR } from '../src/actor.mjs';
import { LEDGER_LIMIT, parseOperations, runOperations } from '../src/igor-operations.mjs';
import { openProjectAccess } from '../src/project-access.mjs';
import { violations } from './schema-check.mjs';
import { approve } from './approval.mjs';

const appDirectory = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const hasLuaLaTeX = spawnSync('lualatex', ['--version'], { windowsHide: true }).status === 0;
const SECRET = 's'.repeat(40);
const FIRST = '# First\n\nOne line,\n  one indented — with Unicode.\n';
const SECOND = '# Second\n\nTwo.\n';
const PUBLISHING = '/api/stex/publishing/v1';

const read = async (name) => JSON.parse(await readFile(path.join(appDirectory, '..', '..', 'protocol', 'frige', name), 'utf8'));

/** Writes a two-piece synthetic book under `booksDirectory/<id>`. */
async function writeBook(booksDirectory, id) {
  const root = path.join(booksDirectory, id);
  await mkdir(path.join(root, 'manuscript', '01'), { recursive: true });
  await mkdir(path.join(root, 'manuscript', '02'), { recursive: true });
  await writeFile(path.join(root, 'manuscript', 'Programme.md'), '# Programme\n\n- [First](01/First.md)\n- [Second](02/Second.md)\n');
  await writeFile(path.join(root, 'manuscript', '01', 'First.md'), FIRST);
  await writeFile(path.join(root, 'manuscript', '02', 'Second.md'), SECOND);
  return root;
}

/** A synthetic book with an initialized store; removed when the test ends. */
async function syntheticBook(context) {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'frige-igor-'));
  context.after(() => rm(directory, { recursive: true, force: true }));
  const root = await writeBook(directory, 'fixture-book');
  const store = new ProjectStore(root);
  const graph = await store.initialize();
  const [first, second] = graph.readingOrder;
  return { root, store, first, second, firstFile: path.join(root, 'manuscript', '01', 'First.md'), tableOfContents: graph.book.tableOfContentsNodeId };
}

/** The author accepts a pending Igor proposal with explicit Apply, as the workstation would. */
async function authorAccepts(store, node, contract, actor = 'local') {
  return store.decideChanges(node, contract, await approve(store, node, contract, { nodeId: node, decision: 'accept' }, actor));
}

/** Gives the book an active grant holding the named operations. */
async function grant(store, operations = ['read-source', 'revise-source'], key = 'grant-key-0001', actor = 'local') {
  const { grant: created } = await store.exclusive(() => store.grants.create({ operations: [...operations].sort(), idempotencyKey: key }, actor));
  return created;
}

let counter = 0;
/** One Igor batch with a fresh operation id. */
const batch = (operations, { simulated = false, id = `op-${String(++counter).padStart(6, '0')}-fixture` } = {}) => ({ schemaVersion: 'stex.frige.operations.v1', operationId: id, origin: { kind: 'igor', conversation: 'c1', message: 'm1', simulated }, operations });
const revise = (node, baseHash, find = 'One line,', replace = 'Two lines,') => ({ op: 'revise', node, baseHash, edits: [{ find, replace }] });

test('a grant is created once per key, revoked by its successor and revoked by id, with at most one active', async (context) => {
  const { store } = await syntheticBook(context);
  const schema = await read('grant.v1.schema.json');
  const create = (operations, key, actor) => store.exclusive(() => store.grants.create({ operations, idempotencyKey: key }, actor));

  const one = await create(['read-source'], 'key-aaaaaaaa', 'local');
  assert.equal(one.replayed, false);
  assert.deepEqual(violations(schema, one.grant), []);
  assert.equal(one.grant.createdBy, 'local'); assert.equal(one.grant.revokedAt, null); assert.equal(one.grant.book, 'fixture-book');
  const replay = await create(['read-source'], 'key-aaaaaaaa', 'someone-else');
  assert.equal(replay.replayed, true); assert.deepEqual(replay.grant, one.grant);
  await assert.rejects(create(['revise-source'], 'key-aaaaaaaa', 'local'), { code: 'IDEMPOTENCY_CONFLICT', status: 409 });

  const two = await create(['read-source', 'revise-source'], 'key-bbbbbbbb', 'ada');
  assert.equal(two.grant.createdBy, 'ada');
  const listed = await store.grants.list();
  assert.deepEqual(listed.map((entry) => entry.id), [two.grant.id, one.grant.id], 'newest first, revoked included');
  assert.equal(listed.filter((entry) => entry.revokedAt === null).length, 1, 'at most one active grant');
  assert.equal(listed[1].revokedBy, 'ada', 'the successor revoked the earlier grant');
  for (const entry of listed) assert.deepEqual(violations(schema, entry), []);
  assert.equal((await store.grants.active()).id, two.grant.id);

  const revoked = await store.exclusive(() => store.grants.revoke(two.grant.id, 'bob'));
  assert.equal(revoked.revokedBy, 'bob');
  assert.equal(await store.grants.active(), null);
  assert.deepEqual(await store.exclusive(() => store.grants.revoke(two.grant.id, 'carol')), revoked, 'revoking again changes nothing');
  await assert.rejects(store.exclusive(() => store.grants.revoke('grant_doesnotexist01', 'bob')), { code: 'GRANT_NOT_FOUND', status: 404 });
  assert.equal((await create(['read-source'], 'key-aaaaaaaa', 'local')).replayed, true, 'a replay survives later revocations');
});

test('an unreadable grant record fails closed instead of reporting no grant', async (context) => {
  const { store, root } = await syntheticBook(context);
  await grant(store);
  const journal = path.join(root, '.texgraph', 'grants', 'journal.jsonl');
  await writeFile(journal, '{"seq":1,not json}\n');
  for (const attempt of [() => store.grants.active(), () => store.grants.list(), () => store.grants.create({ operations: ['read-source'], idempotencyKey: 'key-cccccccc' }, 'local')]) {
    await assert.rejects(attempt(), { code: 'GRANTS_UNAVAILABLE', status: 503 });
  }
  // An operation that consults the grant fails closed. A revise needs no grant: it only proposes (D-038).
  const node = (await store.graph()).readingOrder[0];
  const [undo] = (await runOperations(store, batch([{ op: 'revert', contract: '00000000-0000-4000-8000-000000000000' }]), LOCAL_ACTOR)).results;
  assert.deepEqual([undo.status, undo.code], ['refused', 'GRANTS_UNAVAILABLE']);
  const [proposed] = (await runOperations(store, batch([revise(node, sourceHash(FIRST))]), LOCAL_ACTOR)).results;
  assert.equal(proposed.status, 'pending');
  assert.equal(await readFile(path.join(root, 'manuscript', '01', 'First.md'), 'utf8'), FIRST);
});

test('a revise with no grant stays a pending proposal the workstation shows', async (context) => {
  const { store, first, firstFile } = await syntheticBook(context);
  for (const held of [null, ['read-source']]) {
    if (held) await grant(store, held, 'key-readonly1');
    const [result] = (await runOperations(store, batch([revise(first, sourceHash(FIRST))]), LOCAL_ACTOR)).results;
    assert.equal(result.status, 'pending', String(held)); assert.equal(result.node, first);
    assert.equal(result.afterHash, sourceHash(FIRST.replace('One line,', 'Two lines,')));
    assert.equal(await readFile(firstFile, 'utf8'), FIRST, 'the source is untouched');
    const shown = await store.changeSet(first);
    assert.equal(shown.id, result.contract); assert.equal(shown.status, 'pending'); assert.equal(shown.changes[0].status, 'pending');
    assert.equal(shown.changes[0].decidedBy, undefined);
  }
});

test('a simulated revise stays pending even under a grant, and a simulated revert is refused', async (context) => {
  const { store, first, firstFile } = await syntheticBook(context);
  await grant(store);
  const [pending] = (await runOperations(store, batch([revise(first, sourceHash(FIRST))], { simulated: true }), LOCAL_ACTOR)).results;
  assert.equal(pending.status, 'pending');
  assert.equal(await readFile(firstFile, 'utf8'), FIRST);
  assert.equal((await store.contract(pending.contract)).origin.simulated, true);
  assert.equal((await store.listRevisions(first)).entries.length, 0, 'nothing was journaled');

  const [accepted] = (await runOperations(store, batch([revise(first, sourceHash(FIRST), 'Unicode', 'Latin')]), LOCAL_ACTOR)).results;
  assert.equal(accepted.status, 'pending', 'a real revise under a grant is still only a proposal');
  await authorAccepts(store, first, accepted.contract);
  const [refused] = (await runOperations(store, batch([{ op: 'revert', contract: accepted.contract }], { simulated: true }), LOCAL_ACTOR)).results;
  assert.deepEqual({ status: refused.status, code: refused.code }, { status: 'refused', code: 'SIMULATED_REFUSED' });
  assert.match(await readFile(firstFile, 'utf8'), /Latin/, 'the accepted change stays');
});

test('a stale base hash, unresolved edits, a missing piece and the table of contents are refused and stop the batch', async (context) => {
  const { store, first, second, firstFile, tableOfContents } = await syntheticBook(context);
  await grant(store);
  const proposals = async () => (await store.contracts()).length;

  const stale = await runOperations(store, batch([revise(first, sourceHash('something else')), { op: 'proof' }]), LOCAL_ACTOR);
  assert.deepEqual(stale.results.map((r) => [r.status, r.code]), [['refused', 'STALE_SOURCE'], ['skipped', undefined]], 'the rest of the batch is skipped');
  for (const [operation, code] of [
    [revise(first, sourceHash(FIRST), 'not in the piece', 'x'), 'EDITS_UNRESOLVED'],
    [revise(first, sourceHash(FIRST), 'e', 'E'), 'EDITS_UNRESOLVED'],
    [revise('node-00000000000000000000', sourceHash(FIRST)), 'NODE_NOT_FOUND'],
    [revise(tableOfContents, sourceHash('x')), 'PROGRAMME_PROTECTED'],
  ]) {
    const [result] = (await runOperations(store, batch([operation]), LOCAL_ACTOR)).results;
    assert.deepEqual([result.status, result.code], ['refused', code], JSON.stringify(operation.edits));
  }
  assert.equal(await proposals(), 0, 'no contract was made by a refusal');
  assert.equal(await readFile(firstFile, 'utf8'), FIRST);

  // A piece that moved after Igor read it is refused at acceptance too: the base hash decides.
  const moved = batch([revise(second, sourceHash(SECOND), 'Two.', 'Three.')]);
  await store.updateNode(second, 'Edited by the author.\n', sourceHash(SECOND));
  assert.equal((await runOperations(store, moved, LOCAL_ACTOR)).results[0].code, 'STALE_SOURCE');
});

test('a revert is refused without an active revise-source grant, and after the piece moved', async (context) => {
  const { store, first, firstFile } = await syntheticBook(context);
  const active = await grant(store);
  const [accepted] = (await runOperations(store, batch([revise(first, sourceHash(FIRST))]), LOCAL_ACTOR)).results;
  await authorAccepts(store, first, accepted.contract);
  const edited = await readFile(firstFile, 'utf8');
  const revert = { op: 'revert', contract: accepted.contract };

  await store.exclusive(() => store.grants.revoke(active.id, 'local'));
  assert.deepEqual((await runOperations(store, batch([revert]), LOCAL_ACTOR)).results.map((r) => [r.status, r.code]), [['refused', 'GRANT_REQUIRED']]);
  await grant(store, ['read-source'], 'key-readonly2');
  assert.equal((await runOperations(store, batch([revert]), LOCAL_ACTOR)).results[0].code, 'GRANT_REQUIRED', 'read-source alone does not revert');
  assert.equal(await readFile(firstFile, 'utf8'), edited);

  await grant(store, ['revise-source'], 'key-revise-02');
  await store.updateNode(first, `${edited}\nAn author's later line.\n`, sourceHash(edited));
  assert.equal((await runOperations(store, batch([revert]), LOCAL_ACTOR)).results[0].code, 'STALE_SOURCE', 'a later edit is never overwritten');
});

test('a grant serves only the actor who recorded it: another signed-in actor cannot prepare an undo under it', async (context) => {
  const { store, first, firstFile } = await syntheticBook(context);
  await grant(store, undefined, 'key-ada-00001', 'ada');
  const bob = { id: 'bob', role: 'owner', verified: true };
  const [proposed] = (await runOperations(store, batch([revise(first, sourceHash(FIRST))], { id: 'op-bob-revise-1' }), bob)).results;
  assert.equal(proposed.status, 'pending');
  assert.equal(await readFile(firstFile, 'utf8'), FIRST);
  const [mine] = (await runOperations(store, batch([revise(first, sourceHash(FIRST))], { id: 'op-ada-revise-1' }), { id: 'ada', role: 'member', verified: true })).results;
  assert.equal(mine.status, 'pending', 'ada\'s own grant does not accept either');
  await authorAccepts(store, first, mine.contract, 'ada');
  const [refused] = (await runOperations(store, batch([{ op: 'revert', contract: mine.contract }], { id: 'op-bob-revert-1' }), bob)).results;
  assert.deepEqual([refused.status, refused.code], ['refused', 'GRANT_REQUIRED']);
  const [prepared] = (await runOperations(store, batch([{ op: 'revert', contract: mine.contract }], { id: 'op-ada-revert-1' }), { id: 'ada', role: 'member', verified: true })).results;
  assert.deepEqual([prepared.status, prepared.code], ['pending', 'APPLY_REQUIRED']);
});

test('under a grant, Igor\'s undo of an author-accepted change is only prepared, never written', async (context) => {
  const { store, first, firstFile } = await syntheticBook(context);
  const [proposed] = (await runOperations(store, batch([revise(first, sourceHash(FIRST))], { id: 'op-no-grant-01' }), LOCAL_ACTOR)).results;
  assert.equal(proposed.status, 'pending');
  await authorAccepts(store, first, proposed.contract);
  const accepted = await readFile(firstFile, 'utf8');
  assert.notEqual(accepted, FIRST, 'the author accepted it');
  await grant(store);
  const [prepared] = (await runOperations(store, batch([{ op: 'revert', contract: proposed.contract }], { id: 'op-outside-01' }), LOCAL_ACTOR)).results;
  assert.deepEqual([prepared.status, prepared.code], ['pending', 'APPLY_REQUIRED']);
  assert.equal(await readFile(firstFile, 'utf8'), accepted, 'nothing was written');
});

test('a proof operation builds the whole book with the real compiler', { skip: hasLuaLaTeX ? false : 'lualatex is not installed on this machine' }, async (context) => {
  const { store, first } = await syntheticBook(context);
  const { results } = await runOperations(store, batch([revise(first, sourceHash(FIRST)), { op: 'proof' }]), LOCAL_ACTOR);
  assert.equal(results[0].status, 'pending', 'no grant, so the proof is of the unchanged source');
  assert.equal(results[1].status, 'built');
  assert.equal(results[1].build.ok, true); assert.match(results[1].build.pdfSha256, /^[a-f0-9]{64}$/);
  assert.equal((await store.buildStatus()).ok, true, 'recorded like POST /project/build');
});

test('an operation id replays its original results, and another body under that id is a conflict', async (context) => {
  const { store, first, firstFile } = await syntheticBook(context);
  await grant(store);
  const body = batch([revise(first, sourceHash(FIRST))], { id: 'op-replay-0001' });
  const original = await runOperations(store, body, LOCAL_ACTOR);
  assert.equal(original.replayed, false); assert.equal(original.results[0].status, 'pending');
  const afterFirst = await readFile(firstFile, 'utf8');
  const again = await runOperations(store, structuredClone(body), LOCAL_ACTOR);
  assert.equal(again.replayed, true); assert.deepEqual(again.results, original.results);
  assert.equal(await readFile(firstFile, 'utf8'), afterFirst, 'a replay applies nothing');
  assert.equal((await store.contracts()).length, 1);
  await assert.rejects(runOperations(store, { ...body, origin: { ...body.origin, simulated: true } }, LOCAL_ACTOR), { code: 'OPERATION_CONFLICT', status: 409 });

  // Concurrent resends of a new id run once.
  const fresh = batch([revise(first, sourceHash(afterFirst), 'Unicode', 'Latin')], { id: 'op-parallel-01' });
  const both = await Promise.all([runOperations(store, fresh, LOCAL_ACTOR), runOperations(store, fresh, LOCAL_ACTOR)]);
  assert.deepEqual(both.map((entry) => entry.replayed).sort(), [false, true]);
  assert.deepEqual(both[0].results, both[1].results);
});

test('only the last 256 operation ids are remembered', async (context) => {
  const { store, first } = await syntheticBook(context);
  const stale = (id) => batch([revise(first, sourceHash('x'))], { id });
  for (let index = 0; index <= LEDGER_LIMIT; index += 1) await runOperations(store, stale(`op-ledger-${String(index).padStart(4, '0')}`), LOCAL_ACTOR);
  assert.equal((await runOperations(store, stale('op-ledger-0000'), LOCAL_ACTOR)).replayed, false, 'the oldest id was forgotten');
  assert.equal((await runOperations(store, stale(`op-ledger-${String(LEDGER_LIMIT).padStart(4, '0')}`), LOCAL_ACTOR)).replayed, true);
});

test('a malformed batch is refused before anything runs', async () => {
  const good = batch([{ op: 'proof' }]);
  const cases = {
    'not an object': [], 'unknown field': { ...good, extra: 1 }, 'wrong version': { ...good, schemaVersion: 'x' }, 'short id': { ...good, operationId: 'short' },
    'no origin': { ...good, origin: undefined }, 'agent other than igor': { ...good, origin: { kind: 'hermes', simulated: false } }, 'simulated missing': { ...good, origin: { kind: 'igor' } },
    'empty batch': { ...good, operations: [] }, 'five operations': { ...good, operations: Array(5).fill({ op: 'proof' }) },
    'unknown op': { ...good, operations: [{ op: 'grant' }] }, 'proof with a field': { ...good, operations: [{ op: 'proof', node: 'x' }] },
    'revise without edits': { ...good, operations: [{ op: 'revise', node: 'node-aaaaaaaaaaaaaaaaaaaa', baseHash: 'a'.repeat(64), edits: [] }] },
    'revise with a bad hash': { ...good, operations: [revise('node-aaaaaaaaaaaaaaaaaaaa', 'zz')] },
    'empty find': { ...good, operations: [{ op: 'revise', node: 'node-aaaaaaaaaaaaaaaaaaaa', baseHash: 'a'.repeat(64), edits: [{ find: '', replace: 'x' }] }] },
    'revert with a bad contract': { ...good, operations: [{ op: 'revert', contract: 'nope' }] },
  };
  for (const [label, payload] of Object.entries(cases)) assert.throws(() => parseOperations(payload), { code: 'INVALID_OPERATIONS', status: 400 }, label);
  assert.doesNotThrow(() => parseOperations(good));
});

test('the journal refuses grant provenance that is not exactly actor, grant and contract', async (context) => {
  // Since D-038 no grant writes a revision, but journals written before it hold grant provenance.
  // That history stays readable, and strictly checked.
  const { store, first, root } = await syntheticBook(context);
  await store.updateNode(first, `${FIRST}A saved line.\n`, sourceHash(FIRST));
  const file = path.join(root, '.texgraph', 'editorial', 'journal.json');
  const journal = JSON.parse(await readFile(file, 'utf8'));
  journal.pieces[first].revisions.at(-1).provenance = { role: 'grant', actor: 'ada', grantId: 'grant_abcdefgh1234', contractId: '00000000-0000-4000-8000-000000000000' };
  await writeFile(file, `${JSON.stringify(journal)}\n`);
  assert.equal((await store.listRevisions(first)).entries[0].provenance.role, 'grant', 'earlier grant history is still readable');
  journal.pieces[first].revisions.at(-1).provenance.extra = 'x';
  await writeFile(file, `${JSON.stringify(journal)}\n`);
  await assert.rejects(store.listRevisions(first), { code: 'EDITORIAL_UNAVAILABLE' });
});

test('the change-contract schema accepts decidedBy and Igor origin fields and refuses malformed ones', async () => {
  const schema = await read('change-contract.v1.schema.json');
  const change = schema.properties.changes.items.oneOf[0];
  const sample = { kind: 'replace-node-source', nodeId: 'node-aaaaaaaaaaaaaaaaaaaa', relativePath: 'a.md', title: 'A', baseHash: 'a'.repeat(64), afterHash: 'b'.repeat(64), before: 'x', source: 'y', summary: 's', lines: { before: 1, after: 1, added: 1, removed: 1 }, status: 'accepted' };
  const decidedBy = { actor: 'ada', via: 'grant', grantId: 'grant_abcdefgh1234' };
  assert.deepEqual(violations(change, { ...sample, decidedBy }), [], 'a pre-D-038 grant decision stays valid');
  const author = { actor: 'ada', via: 'author' };
  assert.deepEqual(violations(change, { ...sample, decidedBy: author }), [], 'D-038: the author\'s explicit Apply');
  assert.deepEqual(violations(change, { ...sample, status: 'reverted', decidedBy: author, revertedBy: author }), []);
  for (const bad of [{ ...decidedBy, via: 'author' }, { ...decidedBy, grantId: 'g' }, { actor: 'ada', via: 'grant' }, { ...decidedBy, extra: 1 }, { via: 'author' }, { ...author, extra: 1 }]) assert.notDeepEqual(violations(change, { ...sample, decidedBy: bad }), [], JSON.stringify(bad));
  assert.notDeepEqual(violations(change, { ...sample, revertedBy: decidedBy }), [], 'only an author reverts');
  const origin = schema.properties.origin;
  assert.deepEqual(violations(origin, { userTurnId: null, model: null, transport: null, agent: 'igor', conversation: 'c1', message: 'm1', simulated: false }), []);
  assert.notDeepEqual(violations(origin, { userTurnId: null, model: null, transport: null, agent: 'hermes' }), []);
});

/**
 * Starts Frige with one synthetic book and disposable state.
 *
 * @returns {Promise<{ base: string, bookId: string, root: string }>}
 */
async function startFrige(context, port, extra = {}) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'stex-frige-igor-'));
  const booksDirectory = path.join(root, 'books');
  await writeBook(booksDirectory, 'fixture-book');
  const child = spawn(process.execPath, ['server.mjs'], { cwd: appDirectory, env: {
    ...process.env, STEX_FRIGE_PORT: String(port), STEX_FRIGE_PROJECT_DIR: root, STEX_FRIGE_BOOKS_DIR: booksDirectory, STEX_FRIGE_BASE_PATH: '/frige',
    STEX_FRIGE_SHELL_URL: '/', STEX_FRIGE_INFERENCE_MODE: 'fake', STEX_PLATFORM_ACTOR_SECRET: '', STEX_FRIGE_ACCESS_FILE: '', ...extra,
  } });
  context.after(async () => { const exited = new Promise((resolve) => child.once('exit', resolve)); child.kill(); await exited; await rm(root, { recursive: true, force: true }); });
  await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error('Frige server did not start.')), 8_000);
    child.stdout.on('data', (data) => { if (data.toString().includes('ready')) { clearTimeout(timeout); resolve(); } });
    child.on('error', reject);
  });
  return { base: `http://127.0.0.1:${port}/frige${PUBLISHING}`, bookId: 'fixture-book', root };
}
const post = (url, body, headers = {}) => fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });

test('the grant and operations routes work end to end for a local author', async (context) => {
  const { base, bookId, root } = await startFrige(context, 4471);
  const book = `?book=${bookId}`;
  const graph = await (await fetch(`${base}/project/graph${book}`)).json();
  const [first] = graph.readingOrder;

  assert.deepEqual(await (await fetch(`${base}/project/grants${book}`)).json(), { grants: [] });
  // Without a grant a revise is a pending proposal.
  const pending = await post(`${base}/igor/operations${book}`, batch([revise(first, sourceHash(FIRST))]));
  assert.equal(pending.status, 200);
  assert.equal((await pending.json()).results[0].status, 'pending');

  assert.equal((await post(`${base}/project/grants${book}`, { operations: ['nonsense'], idempotencyKey: 'key-http-0001' })).status, 400);
  const created = await post(`${base}/project/grants${book}`, { operations: ['read-source', 'revise-source'], idempotencyKey: 'key-http-0001' });
  assert.equal(created.status, 201);
  const active = await created.json();
  assert.equal(active.createdBy, 'local');
  assert.equal((await post(`${base}/project/grants${book}`, { operations: ['revise-source', 'read-source'], idempotencyKey: 'key-http-0001' })).status, 200, 'a replay is 200');
  assert.equal((await post(`${base}/project/grants${book}`, { operations: ['read-source'], idempotencyKey: 'key-http-0001' })).status, 409);

  // Under the grant, Igor's revise is still only a proposal; the author's Apply writes it (D-038).
  const firstFile = path.join(root, 'books', bookId, 'manuscript', '01', 'First.md');
  const proposed = await (await post(`${base}/igor/operations${book}`, batch([revise(first, sourceHash(FIRST))]))).json();
  assert.equal(proposed.results[0].status, 'pending');
  assert.equal(await readFile(firstFile, 'utf8'), FIRST);
  const shown = await (await fetch(`${base}/contracts/${proposed.results[0].contract}${book}`)).json();
  const expected = shown.changes.map(({ nodeId, baseHash, afterHash }) => ({ nodeId, baseHash, afterHash }));
  const applied = await post(`${base}/scopes/${first}/changes/decide${book}`, { changeSetId: shown.id, nodeId: first, decision: 'accept', expected });
  assert.equal(applied.status, 200);
  assert.deepEqual((await applied.json()).changes[0].decidedBy, { actor: 'local', via: 'author' });
  assert.equal(await readFile(firstFile, 'utf8'), FIRST.replace('One line,', 'Two lines,'));

  const batchId = batch([{ op: 'revert', contract: shown.id }]);
  const prepared = (await (await post(`${base}/igor/operations${book}`, batchId)).json()).results[0];
  assert.deepEqual([prepared.status, prepared.code, prepared.grant], ['pending', 'APPLY_REQUIRED', active.id]);
  assert.equal(await readFile(firstFile, 'utf8'), FIRST.replace('One line,', 'Two lines,'), 'a prepared undo writes nothing');
  assert.equal((await post(`${base}/igor/operations${book}`, { ...batchId, operations: [{ op: 'proof' }] })).status, 409, 'same id, other body');
  assert.equal((await post(`${base}/igor/operations${book}`, { nonsense: true })).status, 400);
  assert.equal((await fetch(`${base}/igor/operations${book}`)).status, 405);

  const revoked = await post(`${base}/project/grants/${active.id}/revoke${book}`, {});
  assert.equal(revoked.status, 200); assert.notEqual((await revoked.json()).revokedAt, null);
  assert.equal((await post(`${base}/project/grants/grant_doesnotexist01/revoke${book}`, {})).status, 404);
  // The prepared undo wrote nothing, so the piece still holds the applied text: propose against that.
  const applied2 = FIRST.replace('One line,', 'Two lines,');
  const noGrant = await (await post(`${base}/igor/operations${book}`, batch([revise(first, sourceHash(applied2), 'Two lines,', 'Three lines,')]))).json();
  assert.equal(noGrant.results[0].status, 'pending', 'revoked grants approve nothing');
  assert.equal(await readFile(firstFile, 'utf8'), applied2);
  assert.equal((await post(`${base}/igor/operations`, batch([{ op: 'proof' }]))).status, 404, 'the route needs a book');
});

test('with the actor secret set, grants and operations need a verified actor and record it', async (context) => {
  const { base, bookId } = await startFrige(context, 4472, { STEX_PLATFORM_ACTOR_SECRET: SECRET });
  const book = `?book=${bookId}`;
  const verified = { 'x-stex-actor': 'ada', 'x-stex-actor-role': 'member', 'x-stex-platform-token': SECRET };
  const first = (await (await fetch(`${base}/project/graph${book}`)).json()).readingOrder[0];
  const requests = [
    [`${base}/project/grants${book}`, { operations: ['read-source'], idempotencyKey: 'key-actor-001' }],
    [`${base}/igor/operations${book}`, batch([revise(first, sourceHash(FIRST))])],
    [`${base}/project/grants/grant_doesnotexist01/revoke${book}`, {}],
  ];
  for (const [url, body] of requests) {
    for (const headers of [{}, { ...verified, 'x-stex-platform-token': 'f'.repeat(40) }, { 'x-stex-actor': 'ada', 'x-stex-actor-role': 'owner' }]) {
      const refusal = await post(url, body, headers);
      assert.equal(refusal.status, 401, url); assert.equal((await refusal.json()).code, 'ACTOR_REQUIRED');
    }
  }
  const created = await post(requests[0][0], requests[0][1], verified);
  assert.equal(created.status, 201); assert.equal((await created.json()).createdBy, 'ada');
  assert.equal((await fetch(`${base}/project/grants${book}`)).status, 200, 'reads need no actor');
  assert.equal((await post(requests[1][0], requests[1][1], verified)).status, 200);
});

test('a password-protected book refuses grants and operations until it is unlocked', async (context) => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'stex-frige-igor-access-'));
  context.after(() => rm(directory, { recursive: true, force: true }));
  const accessFile = path.join(directory, 'access.json');
  const access = openProjectAccess({ file: accessFile });
  await access.initialize();
  await access.setPassword('book', 'fixture-book', 'fixture-passphrase');
  const { base, bookId } = await startFrige(context, 4473, { STEX_FRIGE_ACCESS_FILE: accessFile });
  const book = `?book=${bookId}`;
  for (const request of [
    fetch(`${base}/project/grants${book}`),
    post(`${base}/project/grants${book}`, { operations: ['read-source'], idempotencyKey: 'key-locked-01' }),
    post(`${base}/project/grants/grant_doesnotexist01/revoke${book}`, {}),
    post(`${base}/igor/operations${book}`, batch([{ op: 'proof' }])),
  ]) {
    const refusal = await request;
    assert.equal(refusal.status, 403); assert.equal((await refusal.json()).code, 'PROJECT_LOCKED');
  }
});
