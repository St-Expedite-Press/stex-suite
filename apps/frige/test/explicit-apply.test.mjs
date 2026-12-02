/**
 * Explicit Apply (D-038; MVP-40 to MVP-45; handbook program task H2.3).
 *
 * Proves, at Frige's write boundary, that a manuscript edit becomes canonical
 * only through the signed-in author's explicit Apply, bound to the actor, the
 * book, the target piece, its exact base revision and the hash of the exact
 * proposed text, and that neither an Igor reply nor a standing grant can change
 * manuscript bytes before that Apply. Each test names the regression id it
 * implements (R1-R4, R8-R13, and R10b) and the path from the H2.3 map it covers
 * (A1 Igor revise under a grant, A2 the automatic relay, A3 Igor revert under
 * a grant, B1 workstation acceptance, B2 author rollback). R5 and R6 cover
 * the import paths, which exist only on the unmerged house-style branch, and
 * R7 is Pantheon's (apps/pantheon/test/workspace-m3.test.mjs).
 *
 * Evidence is the bytes on disk: every check snapshots the SHA-256 of every
 * file under `manuscript/`. Synthetic books in temporary directories only; the
 * HTTP test starts Frige on its own port with disposable state and fake inference.
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { mkdtemp, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { ProjectStore, sourceHash } from '../src/project-store-vault.mjs';
import { LOCAL_ACTOR } from '../src/actor.mjs';
import { expectedOf } from '../src/change-contract.mjs';
import { runOperations } from '../src/igor-operations.mjs';

const appDirectory = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FIRST = '# First\n\nOne line,\n  one indented — with Unicode.\n';
const SECOND = '# Second\n\nTwo.\n';
const EDITED = FIRST.replace('One line,', 'Two lines,');
const ADA = { id: 'ada', role: 'member', verified: true };

/** Writes a two-piece synthetic book under `directory/<id>` and returns its root. */
async function writeBook(directory, id) {
  const root = path.join(directory, id);
  await mkdir(path.join(root, 'manuscript', '01'), { recursive: true });
  await mkdir(path.join(root, 'manuscript', '02'), { recursive: true });
  await writeFile(path.join(root, 'manuscript', 'Programme.md'), '# Programme\n\n- [First](01/First.md)\n- [Second](02/Second.md)\n');
  await writeFile(path.join(root, 'manuscript', '01', 'First.md'), FIRST);
  await writeFile(path.join(root, 'manuscript', '02', 'Second.md'), SECOND);
  return root;
}

/** An initialized synthetic book; removed when the test ends. */
async function syntheticBook(context, id = 'fixture-book') {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'frige-apply-'));
  context.after(() => rm(directory, { recursive: true, force: true }));
  const root = await writeBook(directory, id);
  const store = new ProjectStore(root);
  const graph = await store.initialize();
  const [first, second] = graph.readingOrder;
  return { root, store, first, second, firstFile: path.join(root, 'manuscript', '01', 'First.md') };
}

/** SHA-256 of every file under `manuscript/`, keyed by relative path: the canonical bytes. */
async function manuscriptBytes(root) {
  const base = path.join(root, 'manuscript');
  const out = {};
  const walk = async (directory) => {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const full = path.join(directory, entry.name);
      if (entry.isDirectory()) await walk(full);
      else out[path.relative(base, full).split(path.sep).join('/')] = createHash('sha256').update(await readFile(full)).digest('hex');
    }
  };
  await walk(base);
  return out;
}

/** Gives the book an active grant holding read-source and revise-source for `actor`. */
async function grant(store, actor = 'ada', key = 'grant-key-apply-1') {
  const { grant: created } = await store.exclusive(() => store.grants.create({ operations: ['read-source', 'revise-source'], idempotencyKey: key }, actor));
  return created;
}

let counter = 0;
/** One Igor batch with a fresh operation id. */
const batch = (operations, { simulated = false, id = `op-apply-${String(++counter).padStart(6, '0')}` } = {}) => ({ schemaVersion: 'stex.frige.operations.v1', operationId: id, origin: { kind: 'igor', conversation: 'c1', message: 'm1', simulated }, operations });
const revise = (node, baseHash, find = 'One line,', replace = 'Two lines,') => ({ op: 'revise', node, baseHash, edits: [{ find, replace }] });
/** The approval the workstation sends for the pending changes it shows. */
const approvalFor = (record, actor = 'ada', filter = () => true) => ({ actor, expected: expectedOf(record.changes.filter((change) => change.status === 'pending' && filter(change))) });

test('R1 (A1, A2): under an active grant, an Igor revise is a pending proposal and no manuscript byte changes', async (context) => {
  const { root, store, first } = await syntheticBook(context);
  await grant(store);
  const before = await manuscriptBytes(root);
  // The relay submits a reply's batch on arrival (A2); this is that submission, by the granting author.
  const { results } = await runOperations(store, batch([revise(first, sourceHash(FIRST))]), ADA);
  assert.deepEqual([results[0].status, typeof results[0].contract], ['pending', 'string']);
  assert.equal(results[0].afterHash, sourceHash(EDITED), 'the result names the exact proposed text');
  assert.deepEqual(await manuscriptBytes(root), before, 'no byte under manuscript/ changed');
  const record = await store.contract(results[0].contract);
  assert.equal(record.status, 'pending'); assert.equal(record.changes[0].decidedBy, undefined);
  assert.equal((await store.listRevisions(first)).entries.length, 0, 'nothing was journaled as written');
});

test('R2 (B1): the author\'s Apply on the reviewed diff commits once and records the author', async (context) => {
  const { root, store, first, firstFile } = await syntheticBook(context);
  await grant(store);
  const [proposed] = (await runOperations(store, batch([revise(first, sourceHash(FIRST))]), ADA)).results;
  const record = await store.contract(proposed.contract);
  const before = await manuscriptBytes(root);
  const decided = await store.decideChanges(first, record.id, { nodeId: first, decision: 'accept', approval: approvalFor(record) });
  assert.equal(decided.changes[0].status, 'accepted');
  assert.deepEqual(decided.changes[0].decidedBy, { actor: 'ada', via: 'author' });
  assert.equal(await readFile(firstFile, 'utf8'), EDITED);
  const after = await manuscriptBytes(root);
  assert.deepEqual(Object.keys(after).filter((key) => after[key] !== before[key]), ['01/First.md'], 'exactly the target piece changed');
  // The same Apply again writes nothing: the change is no longer pending.
  await assert.rejects(store.decideChanges(first, record.id, { nodeId: first, decision: 'accept', approval: approvalFor(record) }), /No pending change/);
  assert.deepEqual(await manuscriptBytes(root), after);
});

test('R3 (B1): an Apply that is absent, a grant\'s authority, or not exactly the reviewed change writes nothing', async (context) => {
  const { root, store, first, second } = await syntheticBook(context);
  await grant(store);
  const [proposed] = (await runOperations(store, batch([revise(first, sourceHash(FIRST))]), ADA)).results;
  const record = await store.contract(proposed.contract);
  const before = await manuscriptBytes(root);
  const [change] = record.changes;
  const authority = await store.grants.authority('revise-source', 'ada');
  const refusals = {
    'no approval': { decision: 'accept' },
    'a grant authority only': { decision: 'accept', via: authority },
    'another proposed text (diff digest)': { decision: 'accept', approval: { actor: 'ada', expected: [{ ...expectedOf([change])[0], afterHash: sourceHash('Something else.\n') }] } },
    'another base revision': { decision: 'accept', approval: { actor: 'ada', expected: [{ ...expectedOf([change])[0], baseHash: sourceHash(SECOND) }] } },
    'another piece': { decision: 'accept', approval: { actor: 'ada', expected: [{ ...expectedOf([change])[0], nodeId: second }] } },
    'more than was reviewed': { decision: 'accept', approval: { actor: 'ada', expected: [...expectedOf([change]), { nodeId: second, baseHash: sourceHash(SECOND), afterHash: sourceHash('x') }] } },
    'no actor': { decision: 'accept', approval: { actor: '', expected: expectedOf([change]) } },
  };
  for (const [label, choice] of Object.entries(refusals)) {
    await assert.rejects(store.decideChanges(first, record.id, { nodeId: first, ...choice }), (error) => ['REVIEW_REQUIRED', 'ACTOR_REQUIRED'].includes(error.code), label);
    assert.deepEqual(await manuscriptBytes(root), before, `${label}: nothing written`);
  }
  assert.equal((await store.contract(record.id)).changes[0].status, 'pending', 'the proposal waits for a correct review');

  // Another book: an approval built from this book's record cannot apply anything in another one.
  const other = await syntheticBook(context, 'other-book');
  const otherBefore = await manuscriptBytes(other.root);
  await assert.rejects(other.store.decideChanges(other.first, record.id, { nodeId: other.first, decision: 'accept', approval: approvalFor(record) }), /no longer current|not found/i);
  assert.deepEqual(await manuscriptBytes(other.root), otherBefore);

  // The base moved after review: the approval still names the reviewed base, so nothing is written
  // and the change is marked stale, which asks for a fresh proposal and review.
  await store.updateNode(first, `${FIRST}An author's own line.\n`, sourceHash(FIRST));
  const moved = await manuscriptBytes(root);
  const decided = await store.decideChanges(first, record.id, { nodeId: first, decision: 'accept', approval: approvalFor(record) });
  assert.equal(decided.changes[0].status, 'stale');
  assert.deepEqual(await manuscriptBytes(root), moved);
});

test('R4 (A3, B2): Igor\'s revert under a grant is only prepared; the author\'s bound rollback restores the exact bytes', async (context) => {
  const { root, store, first, firstFile } = await syntheticBook(context);
  await grant(store);
  const original = await manuscriptBytes(root);
  const [proposed] = (await runOperations(store, batch([revise(first, sourceHash(FIRST))]), ADA)).results;
  await store.decideChanges(first, proposed.contract, { nodeId: first, decision: 'accept', approval: approvalFor(await store.contract(proposed.contract)) });
  const applied = await manuscriptBytes(root);

  const [prepared] = (await runOperations(store, batch([{ op: 'revert', contract: proposed.contract }]), ADA)).results;
  assert.deepEqual([prepared.status, prepared.code, prepared.contract], ['pending', 'APPLY_REQUIRED', proposed.contract]);
  assert.deepEqual(await manuscriptBytes(root), applied, 'a prepared undo changes no byte');

  const record = await store.contract(proposed.contract);
  const accepted = expectedOf(record.changes.filter((change) => change.status === 'accepted'));
  for (const approval of [null, { actor: 'ada', expected: [{ ...accepted[0], afterHash: sourceHash('x') }] }]) {
    await assert.rejects(store.revertChanges(record.id, { approval }), { code: 'REVIEW_REQUIRED' });
    assert.deepEqual(await manuscriptBytes(root), applied);
  }
  const reverted = await store.revertChanges(record.id, { approval: { actor: 'ada', expected: accepted } });
  assert.equal(reverted.changes[0].status, 'reverted');
  assert.deepEqual(reverted.changes[0].revertedBy, { actor: 'ada', via: 'author' });
  assert.equal(await readFile(firstFile, 'utf8'), FIRST);
  assert.deepEqual(await manuscriptBytes(root), original, 'the exact original bytes are back');
});

test('R9: only the author routes reach acceptance and rollback, and every client call names what it shows', async () => {
  const repository = path.resolve(appDirectory, '..', '..');
  const sources = [];
  const collect = async (directory) => {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const full = path.join(directory, entry.name);
      if (entry.isDirectory()) { if (!['node_modules', 'test', 'books', 'dist'].includes(entry.name)) await collect(full); }
      else if (/\.(mjs|js)$/.test(entry.name)) sources.push(full);
    }
  };
  await collect(path.join(appDirectory, 'src'));
  sources.push(path.join(appDirectory, 'server.mjs'));
  const strip = (text) => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
  const callers = [];
  for (const file of sources) {
    const code = strip(await readFile(file, 'utf8'));
    for (const match of code.matchAll(/\.(decideChanges|revertChanges)\(/g)) callers.push(`${path.relative(appDirectory, file).split(path.sep).join('/')}:${match[1]}`);
    assert.doesNotMatch(code, /\bvia:\s*(authority|via|await)/, `${file}: no grant authority is passed to a decision`);
  }
  assert.deepEqual(callers.sort(), ['server.mjs:decideChanges', 'server.mjs:revertChanges'], 'only the author routes call acceptance and rollback');
  const server = strip(await readFile(path.join(appDirectory, 'server.mjs'), 'utf8'));
  assert.match(server, /decideChanges\([^;]*approval: payload\.decision === 'accept' \? parseApproval\(payload, request\.actor \?\? LOCAL_ACTOR\)/, 'the decide route binds the admitted actor');
  assert.match(server, /revertChanges\([^;]*approval: parseApproval\(payload, request\.actor \?\? LOCAL_ACTOR\)/, 'the rollback route binds the admitted actor');

  // Pantheon's callers of the two routes always send the reviewed changes.
  for (const relative of ['apps/pantheon/workspaces/frige/app.js', 'apps/pantheon/public/workspace/widget-revision.js']) {
    const code = strip(await readFile(path.join(repository, relative), 'utf8'));
    const calls = [...code.matchAll(/(changes\/decide|\/revert`)[^\n]*\n?/g)].map((match) => match[0]);
    assert.ok(calls.length > 0, `${relative}: has a call`);
    for (const call of calls) assert.match(call, /expected|applyBody/, `${relative}: ${call.trim()} names the reviewed changes`);
  }
});

test('R10: crash recovery can settle an interrupted Apply, never authorize a new edit', async (context) => {
  const { root, store, first, firstFile } = await syntheticBook(context);
  await grant(store);
  const [proposed] = (await runOperations(store, batch([revise(first, sourceHash(FIRST))], { id: 'op-recovery-0001' }), ADA)).results;
  const before = await manuscriptBytes(root);
  // A forged or leftover `applying` marker on a contract the author never applied.
  const file = path.join(root, '.texgraph', 'contracts', `${proposed.contract}.json`);
  const record = JSON.parse(await readFile(file, 'utf8'));
  record.applying = { startedAt: '2026-01-01T00:00:00.000Z', nodeIds: [first] };
  await writeFile(file, JSON.stringify(record));
  const restarted = new ProjectStore(root); await restarted.initialize();
  await restarted.contracts();
  assert.deepEqual(await manuscriptBytes(root), before, 'recovery wrote no proposed text');
  assert.notEqual(await readFile(firstFile, 'utf8'), EDITED);
  const recovered = await restarted.contract(proposed.contract);
  assert.notEqual(recovered.changes[0].status, 'accepted', 'recovery never accepts');

  // Replaying the same operation id and payload returns the recorded result and writes nothing;
  // the same id with another payload is a conflict.
  const replay = await runOperations(restarted, batch([revise(first, sourceHash(FIRST))], { id: 'op-recovery-0001' }), ADA);
  assert.equal(replay.replayed, true); assert.equal(replay.results[0].status, 'pending');
  await assert.rejects(runOperations(restarted, batch([revise(first, sourceHash(FIRST), 'Unicode', 'Latin')], { id: 'op-recovery-0001' }), ADA), { code: 'OPERATION_CONFLICT' });
  assert.deepEqual(await manuscriptBytes(root), before);
});

/** Starts Frige on `port` with one synthetic book, disposable state and fake inference. */
async function startFrige(context, port, extra = {}) {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'stex-frige-apply-'));
  const booksDirectory = path.join(directory, 'books');
  const root = await writeBook(booksDirectory, 'fixture-book');
  const child = spawn(process.execPath, ['server.mjs'], { cwd: appDirectory, env: {
    ...process.env, STEX_FRIGE_PORT: String(port), STEX_FRIGE_PROJECT_DIR: directory, STEX_FRIGE_BOOKS_DIR: booksDirectory, STEX_FRIGE_BASE_PATH: '/frige',
    STEX_FRIGE_SHELL_URL: '/', STEX_FRIGE_INFERENCE_MODE: 'fake', STEX_PLATFORM_ACTOR_SECRET: '', STEX_FRIGE_ACCESS_FILE: '', ...extra,
  } });
  context.after(async () => { const exited = new Promise((resolve) => child.once('exit', resolve)); child.kill(); await exited; await rm(directory, { recursive: true, force: true }); });
  await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error('Frige server did not start.')), 8_000);
    child.stdout.on('data', (data) => { if (data.toString().includes('ready')) { clearTimeout(timeout); resolve(); } });
    child.on('error', reject);
  });
  return { base: `http://127.0.0.1:${port}/frige/api/stex/publishing/v1`, root, book: '?book=fixture-book' };
}

test('R8, R11 (A1-A3, B1, B2 over HTTP): receiving an Igor reply or holding a grant changes no byte before the author\'s Apply', async (context) => {
  const { base, root, book } = await startFrige(context, 4486);
  const post = async (route, body) => { const response = await fetch(`${base}${route}${book}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }); return { status: response.status, body: await response.json() }; };
  const first = (await (await fetch(`${base}/project/graph${book}`)).json()).readingOrder[0];
  assert.equal((await post('/project/grants', { operations: ['read-source', 'revise-source'], idempotencyKey: 'key-http-apply-1' })).status, 201);
  const original = await manuscriptBytes(root);

  // The reply's batch arrives through the operations route, under the active grant.
  const reply = await post('/igor/operations', batch([revise(first, sourceHash(FIRST))]));
  assert.equal(reply.status, 200); assert.equal(reply.body.results[0].status, 'pending');
  assert.deepEqual(await manuscriptBytes(root), original, 'after the reply, under a grant: unchanged');
  const contract = await (await fetch(`${base}/contracts/${reply.body.results[0].contract}${book}`)).json();
  const expected = expectedOf(contract.changes.filter((change) => change.status === 'pending'));

  // R8: the decide route refuses an Apply that names nothing, is malformed, or names other text.
  const decide = (extra) => post(`/scopes/${first}/changes/decide`, { changeSetId: contract.id, nodeId: first, decision: 'accept', ...extra });
  assert.deepEqual([(await decide({})).body.code, (await decide({ expected: 'all' })).body.code, (await decide({ expected: [{ ...expected[0], afterHash: sourceHash('x') }] })).body.code],
    ['REVIEW_REQUIRED', 'INVALID_APPROVAL', 'REVIEW_REQUIRED']);
  assert.deepEqual(await manuscriptBytes(root), original, 'refused Applies wrote nothing');

  const applied = await decide({ expected });
  assert.equal(applied.status, 200);
  assert.deepEqual(applied.body.changes[0].decidedBy, { actor: LOCAL_ACTOR.id, via: 'author' });
  const after = await manuscriptBytes(root);
  assert.deepEqual(Object.keys(after).filter((key) => after[key] !== original[key]), ['01/First.md']);

  // Igor's undo under the grant is prepared, not written; the author's bound rollback restores.
  const undo = await post('/igor/operations', batch([{ op: 'revert', contract: contract.id }]));
  assert.deepEqual([undo.body.results[0].status, undo.body.results[0].code], ['pending', 'APPLY_REQUIRED']);
  assert.deepEqual(await manuscriptBytes(root), after);
  assert.equal((await post(`/contracts/${contract.id}/revert`, {})).body.code, 'REVIEW_REQUIRED');
  assert.deepEqual(await manuscriptBytes(root), after);
  const rolledBack = await post(`/contracts/${contract.id}/revert`, { expected });
  assert.equal(rolledBack.status, 200); assert.deepEqual(rolledBack.body.changes[0].revertedBy, { actor: LOCAL_ACTOR.id, via: 'author' });
  assert.deepEqual(await manuscriptBytes(root), original, 'the exact original bytes are back');
});

/** Reads, edits and rewrites a stored contract file, as a corrupted or forged state directory would. */
async function tamper(root, contractId, edit) {
  const file = path.join(root, '.texgraph', 'contracts', `${contractId}.json`);
  const record = JSON.parse(await readFile(file, 'utf8'));
  edit(record);
  await writeFile(file, JSON.stringify(record));
}

test('R12 (review finding 1): a stored change whose text no longer matches its reviewed hashes is never written', async (context) => {
  const { root, store, first } = await syntheticBook(context);
  await grant(store);
  const [proposed] = (await runOperations(store, batch([revise(first, sourceHash(FIRST))]), ADA)).results;
  const reviewed = await store.contract(proposed.contract);
  const approval = approvalFor(reviewed);
  const before = await manuscriptBytes(root);
  // The proposed text is swapped after review, its afterHash left as the reviewed one.
  await tamper(root, reviewed.id, (record) => { record.changes[0].source = 'TAMPERED\n'; });
  await assert.rejects(store.decideChanges(first, reviewed.id, { nodeId: first, decision: 'accept', approval }), { code: 'CONTRACT_INTEGRITY' });
  assert.deepEqual(await manuscriptBytes(root), before, 'the tampered text was not written');
  assert.equal((await store.contract(reviewed.id)).changes[0].status, 'pending');

  // A genuine change is applied, then its recorded earlier text is swapped: the rollback refuses.
  await tamper(root, reviewed.id, (record) => { record.changes[0].source = reviewed.changes[0].source; });
  await store.decideChanges(first, reviewed.id, { nodeId: first, decision: 'accept', approval });
  const applied = await manuscriptBytes(root);
  await tamper(root, reviewed.id, (record) => { record.changes[0].before = 'TAMPERED BASE\n'; });
  await assert.rejects(store.revertChanges(reviewed.id, { approval: { actor: 'ada', expected: expectedOf(reviewed.changes) } }), { code: 'CONTRACT_INTEGRITY' });
  assert.deepEqual(await manuscriptBytes(root), applied, 'the tampered base was not restored');
});

test('R10b (review finding 2): a genuine interrupted Apply is reconciled exactly once, and its approval cannot be replayed', async (context) => {
  const { root, store, first, firstFile } = await syntheticBook(context);
  await grant(store);
  const [proposed] = (await runOperations(store, batch([revise(first, sourceHash(FIRST))]), ADA)).results;
  const record = await store.contract(proposed.contract);
  const approval = approvalFor(record);
  const before = await manuscriptBytes(root);

  // A real stop: the author's Apply records its intent and writes the piece, then the process dies
  // before it can save the outcome. The derived refresh that follows the write never returns.
  const refresh = store.refreshGraph.bind(store);
  store.refreshGraph = async (...args) => ((await readFile(firstFile, 'utf8')) === EDITED ? new Promise(() => {}) : refresh(...args));
  void store.decideChanges(first, record.id, { nodeId: first, decision: 'accept', approval });
  const deadline = Date.now() + 10_000;
  while ((await readFile(firstFile, 'utf8')) !== EDITED) {
    assert.ok(Date.now() < deadline, 'the interrupted Apply never reached the file');
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  const crashed = JSON.parse(await readFile(path.join(root, '.texgraph', 'contracts', `${record.id}.json`), 'utf8'));
  assert.ok(crashed.applying, 'the stop left the intent on disk');
  assert.equal(crashed.changes[0].status, 'pending');

  /** A fresh process on the same book: recovery runs on start. */
  const restart = async () => { const next = new ProjectStore(root); await next.initialize(); await next.contracts(); return next; };
  const decidedTurns = async (next) => (await next.turns(first)).filter((turn) => turn.kind === 'changes-decided' && turn.changeSetId === record.id).length;

  const once = await restart();
  assert.deepEqual(await manuscriptBytes(root), before, 'reconciled: the interrupted write is taken back');
  const settled = await once.contract(record.id);
  assert.equal(settled.changes[0].status, 'failed'); assert.equal('applying' in settled, false);
  assert.equal(await decidedTurns(once), 1, 'the outcome is recorded once');

  const twice = await restart();
  assert.deepEqual(await manuscriptBytes(root), before, 'a second restart changes nothing');
  assert.deepEqual(await twice.contract(record.id), settled, 'and leaves the record as it was');
  assert.equal(await decidedTurns(twice), 1, 'and records nothing again');
  await assert.rejects(twice.decideChanges(first, record.id, { nodeId: first, decision: 'accept', approval }), /No pending change/, 'the old approval cannot be replayed');
  assert.deepEqual(await manuscriptBytes(root), before);

  // A forged marker on an unapplied proposal whose piece happens to hold the proposed text: recovery
  // only ever restores the recorded base, never writes or accepts the proposal.
  const [again] = (await runOperations(twice, batch([revise(first, sourceHash(FIRST))]), ADA)).results;
  await writeFile(firstFile, EDITED);
  await tamper(root, again.contract, (forged) => { forged.applying = { startedAt: '2026-01-01T00:00:00.000Z', nodeIds: [first] }; });
  const third = await restart();
  assert.equal(await readFile(firstFile, 'utf8'), FIRST, 'only the recorded base was written');
  assert.notEqual((await third.contract(again.contract)).changes[0].status, 'accepted');
});

test('R13 (review finding 4): in hosted mode Apply needs a verified actor, and the actor in a body is ignored', async (context) => {
  const SECRET = 's'.repeat(40);
  const { base, root, book } = await startFrige(context, 4487, { STEX_PLATFORM_ACTOR_SECRET: SECRET });
  const verified = { 'x-stex-actor': 'ada', 'x-stex-actor-role': 'member', 'x-stex-platform-token': SECRET };
  const post = async (route, body, headers = {}) => { const response = await fetch(`${base}${route}${book}`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) }); return { status: response.status, body: await response.json() }; };
  const first = (await (await fetch(`${base}/project/graph${book}`)).json()).readingOrder[0];
  assert.equal((await post('/project/grants', { operations: ['read-source', 'revise-source'], idempotencyKey: 'key-hosted-apply' }, verified)).status, 201);
  const proposed = (await post('/igor/operations', batch([revise(first, sourceHash(FIRST))]), verified)).body.results[0];
  assert.equal(proposed.status, 'pending');
  const contract = await (await fetch(`${base}/contracts/${proposed.contract}${book}`)).json();
  const expected = expectedOf(contract.changes);
  const original = await manuscriptBytes(root);

  const decide = (headers, extra = {}) => post(`/scopes/${first}/changes/decide`, { changeSetId: contract.id, nodeId: first, decision: 'accept', expected, ...extra }, headers);
  for (const headers of [{}, { ...verified, 'x-stex-platform-token': 'f'.repeat(40) }, { 'x-stex-actor': 'mallory', 'x-stex-actor-role': 'owner' }]) {
    const refused = await decide(headers);
    assert.deepEqual([refused.status, refused.body.code], [401, 'ACTOR_REQUIRED']);
  }
  assert.equal((await decide(verified, { expected: [{ ...expected[0], actor: 'mallory' }] })).body.code, 'INVALID_APPROVAL', 'an actor inside the reviewed changes is malformed');
  assert.deepEqual(await manuscriptBytes(root), original, 'no refused Apply wrote');

  const applied = await decide(verified, { actor: 'mallory', approval: { actor: 'mallory' } });
  assert.equal(applied.status, 200);
  assert.deepEqual(applied.body.changes[0].decidedBy, { actor: 'ada', via: 'author' }, 'the verified actor is recorded, not the body\'s');

  assert.deepEqual([(await post(`/contracts/${contract.id}/revert`, { expected })).status], [401], 'an unsigned rollback is refused');
  const rolledBack = await post(`/contracts/${contract.id}/revert`, { expected, actor: 'mallory' }, verified);
  assert.equal(rolledBack.status, 200);
  assert.deepEqual(rolledBack.body.changes[0].revertedBy, { actor: 'ada', via: 'author' });
  assert.deepEqual(await manuscriptBytes(root), original);
});
