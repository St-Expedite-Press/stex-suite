/**
 * Igor's Frige operations (`stex.frige.operations.v1`, D-034).
 *
 * Purpose: run the batch of operations Igor proposed in a reply (`revise`,
 * `proof`, `revert`, `import`) against one book, relayed by Pantheon's workspace page.
 *
 * Ownership: Frige. This module only sequences the store's own paths: a revise
 * creates an ordinary change contract through `createChangeSet` (the path a
 * scope turn uses) and accepts it through `decideChanges` only when an active
 * standing grant holds `revise-source` and the origin is not simulated. Stale
 * refusal, atomic acceptance, recovery, undo and the serialized write queue are
 * the store's and are unchanged. No operation touches layout or the table of
 * contents, and none touches grants (an author creates those in the interface).
 *
 * Failure behaviour: the first refusal stops the batch and the rest are
 * `skipped`. A malformed batch is `400 INVALID_OPERATIONS` before anything runs.
 * The last 256 operation ids are remembered per book with a digest of the
 * canonical body, so the same id and body return the original results
 * (`replayed: true`) and the same id with another body is `409 OPERATION_CONFLICT`.
 * An unreadable ledger fails closed (`503 GRANTS_UNAVAILABLE`).
 */
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { buildBook } from './book-assembler.mjs';
import { writeAtomic } from './project-store.mjs';
import { isAttachmentId, validatePieces } from './manuscript-import.mjs';

/** Most operation ids remembered per book. */
export const LEDGER_LIMIT = 256;
const SCHEMA = 'stex.frige.operations.v1';
const OPERATION_ID = /^[A-Za-z0-9_-]{8,96}$/;
const SHORT_ID = /^[A-Za-z0-9_-]{1,64}$/;
const NODE_ID = /^[a-z][a-z0-9-]{5,80}$/;
const HASH = /^[a-f0-9]{64}$/;
const CONTRACT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const MAX_TEXT = 20_000;

const failure = (status, code, message) => Object.assign(new Error(message), { status, code });
const invalid = (message) => failure(400, 'INVALID_OPERATIONS', message);

/**
 * Checks a request body strictly against `operations.v1.schema.json`
 * (hand-written; unknown fields are refused).
 *
 * @param {unknown} payload
 * @returns {{ operationId: string, origin: { kind: 'igor', conversation?: string, message?: string, simulated: boolean }, operations: Array<Record<string, any>> }}
 * @throws `400 INVALID_OPERATIONS` naming the first problem.
 */
export function parseOperations(payload) {
  /** Refuses any field outside `allowed`. */
  const only = (value, allowed, where) => {
    const extra = Object.keys(value).find((key) => !allowed.includes(key));
    if (extra !== undefined) throw invalid(`${where} has no field ${extra.slice(0, 40)}.`);
  };
  const isObject = (value) => value && typeof value === 'object' && !Array.isArray(value);
  if (!isObject(payload)) throw invalid('A batch is a JSON object.');
  only(payload, ['schemaVersion', 'operationId', 'origin', 'operations'], 'The batch');
  if (payload.schemaVersion !== SCHEMA) throw invalid(`schemaVersion must be ${SCHEMA}.`);
  if (typeof payload.operationId !== 'string' || !OPERATION_ID.test(payload.operationId)) throw invalid('operationId must be 8 to 96 letters, digits, - or _.');
  const { origin } = payload;
  if (!isObject(origin)) throw invalid('origin is required.');
  only(origin, ['kind', 'conversation', 'message', 'simulated'], 'origin');
  if (origin.kind !== 'igor') throw invalid('origin.kind must be igor.');
  if (typeof origin.simulated !== 'boolean') throw invalid('origin.simulated must be true or false.');
  for (const field of ['conversation', 'message']) if (origin[field] !== undefined && (typeof origin[field] !== 'string' || !SHORT_ID.test(origin[field]))) throw invalid(`origin.${field} must be 1 to 64 letters, digits, - or _.`);
  const { operations } = payload;
  if (!Array.isArray(operations) || operations.length < 1 || operations.length > 4) throw invalid('A batch holds 1 to 4 operations.');
  operations.forEach((operation, index) => {
    const where = `Operation ${index + 1}`;
    if (!isObject(operation)) throw invalid(`${where} must be an object.`);
    if (operation.op === 'revise') {
      only(operation, ['op', 'node', 'baseHash', 'edits'], where);
      if (typeof operation.node !== 'string' || !NODE_ID.test(operation.node)) throw invalid(`${where}: node is not a valid piece id.`);
      if (typeof operation.baseHash !== 'string' || !HASH.test(operation.baseHash)) throw invalid(`${where}: baseHash must be a SHA-256 hex digest.`);
      if (!Array.isArray(operation.edits) || operation.edits.length < 1 || operation.edits.length > 40) throw invalid(`${where}: give 1 to 40 edits.`);
      for (const edit of operation.edits) {
        if (!isObject(edit)) throw invalid(`${where}: each edit is an object.`);
        only(edit, ['find', 'replace'], `${where} edit`);
        if (typeof edit.find !== 'string' || !edit.find.length || edit.find.length > MAX_TEXT) throw invalid(`${where}: each edit needs a find of 1 to ${MAX_TEXT} characters.`);
        if (typeof edit.replace !== 'string' || edit.replace.length > MAX_TEXT) throw invalid(`${where}: each edit needs a replace of at most ${MAX_TEXT} characters.`);
      }
    } else if (operation.op === 'proof') {
      only(operation, ['op'], where);
    } else if (operation.op === 'revert') {
      only(operation, ['op', 'contract'], where);
      if (typeof operation.contract !== 'string' || !CONTRACT_ID.test(operation.contract)) throw invalid(`${where}: contract is not a valid contract id.`);
    } else if (operation.op === 'import') {
      only(operation, ['op', 'attachment', 'pieces'], where);
      if (!isAttachmentId(operation.attachment)) throw invalid(`${where}: attachment must be an upload id (16 hex digits).`);
      try { validatePieces(operation.pieces); } catch (error) { throw invalid(`${where}: ${error.message}`); }
    } else throw invalid(`${where}: op must be revise, proof, revert or import.`);
  });
  return /** @type {any} */ (payload);
}

/** Canonical JSON: object keys sorted, so equal bodies hash equally whatever their key order. */
function canonical(value) {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`).join(',')}}`;
  return JSON.stringify(value);
}
const digestOf = (body) => createHash('sha256').update(canonical(body)).digest('hex');

/** Where a book remembers its operation ids (Frige-owned local state, beside the grants). */
const ledgerPath = (store) => path.join(store.stateDirectory, 'grants', 'operations.json');

/** Reads the ledger; absent is empty, anything unreadable or malformed fails closed. */
async function readLedger(store) {
  let raw;
  try { raw = await readFile(ledgerPath(store), 'utf8'); }
  catch (error) { if (error.code === 'ENOENT') return []; throw failure(503, 'GRANTS_UNAVAILABLE', 'The operation record could not be read.'); }
  try {
    const parsed = JSON.parse(raw);
    if (parsed?.schemaVersion !== 'stex.frige.operations.ledger.v1' || !Array.isArray(parsed.entries) || !parsed.entries.every((entry) => typeof entry?.id === 'string' && typeof entry.digest === 'string' && Array.isArray(entry.results))) throw new Error('shape');
    return parsed.entries;
  } catch { throw failure(503, 'GRANTS_UNAVAILABLE', 'The operation record could not be read.'); }
}

/** Remembers a finished batch, keeping the newest {@link LEDGER_LIMIT}. Runs inside the store lock. */
function remember(store, entry) {
  return store.exclusive(async () => {
    const entries = [...(await readLedger(store)), entry].slice(-LEDGER_LIMIT);
    await writeAtomic(ledgerPath(store), `${JSON.stringify({ schemaVersion: 'stex.frige.operations.ledger.v1', entries }, null, 2)}\n`);
  });
}

/** Batches in flight, keyed by book and operation id, so a concurrent resend waits for the first and then replays it. */
const inFlight = new Map();

/** One operation's refusal result. */
const refused = (op, code, message, extra = {}) => ({ op, status: 'refused', code, message: String(message).slice(0, 300), ...extra });

/** Turns an error from a store path into a refusal, keeping its stable code. */
const refusal = (op, error) => refused(op, typeof error?.code === 'string' && /^[A-Z][A-Z0-9_]*$/.test(error.code) ? error.code : 'OPERATION_FAILED', error?.message || 'The operation failed.');

/** `revise`: propose through the contract path, and accept only under an active revise-source grant for a real (not simulated) reply. */
async function revise(store, operation, { origin, actor, request }) {
  const graph = await store.graph();
  const node = graph.nodes.find((entry) => entry.id === operation.node);
  if (!node) return refused('revise', 'NODE_NOT_FOUND', 'No such piece in this book.', { node: operation.node });
  // The table of contents is layout and structure; Igor's route never edits it.
  if (node.kind === 'programme' || operation.node === graph.book.tableOfContentsNodeId) return refused('revise', 'PROGRAMME_PROTECTED', 'The table of contents is not revised through this route.', { node: operation.node });
  const context = await store.scopeContext(operation.node);
  const offered = context.sources.find((source) => source.nodeId === operation.node);
  if (!offered) return refused('revise', 'NODE_TOO_LARGE', 'This piece is too long to revise through this route.', { node: operation.node });
  if (offered.hash !== operation.baseHash) return refused('revise', 'STALE_SOURCE', 'This piece changed after Igor read it.', { node: operation.node });
  const provenance = { request: request.slice(0, 200), userTurnId: null, igor: origin };
  const { changeSet, dropped } = await store.createChangeSet(operation.node, { commentary: 'Proposed by Igor.', changes: [{ nodeId: operation.node, edits: operation.edits, summary: 'Igor’s revision.' }] }, context.sources, provenance);
  if (!changeSet) return refused('revise', 'EDITS_UNRESOLVED', dropped[0]?.reason || 'The edits did not resolve.', { node: operation.node });
  const proposed = changeSet.changes[0];
  const pending = (code) => ({ op: 'revise', status: 'pending', ...(code ? { code } : {}), contract: changeSet.id, node: operation.node, afterHash: proposed.afterHash });
  const via = origin.simulated ? null : await store.grants.authority('revise-source', actor.id);
  if (!via) return pending();
  try {
    const decided = await store.decideChanges(operation.node, changeSet.id, { nodeId: operation.node, decision: 'accept', via });
    const change = decided.changes.find((entry) => entry.nodeId === operation.node);
    if (change?.status === 'accepted') return { op: 'revise', status: 'accepted', contract: changeSet.id, node: operation.node, afterHash: change.afterHash, grant: via.grantId };
    return refused('revise', change?.status === 'stale' ? 'STALE_SOURCE' : 'ACCEPT_FAILED', change?.error || 'The change was not applied.', { contract: changeSet.id, node: operation.node });
  } catch (error) {
    // A grant revoked in the moment before acceptance leaves the contract pending for the author.
    if (error?.code === 'GRANT_REVOKED') return pending('GRANT_REVOKED');
    throw error;
  }
}

/**
 * `import` (D-036): copies the spans a split plan names from a converted upload into new pieces and the Programme.
 * Applied at once under an active revise-source grant for the same actor and a real (not simulated) reply;
 * otherwise a pending proposal for the author. The model names only titles and start text; Frige copies the bytes.
 */
async function importPieces(store, operation, { origin, actor, request }) {
  const provenance = { request: request.slice(0, 200), userTurnId: null, igor: origin };
  const input = { attachment: operation.attachment, pieces: operation.pieces, commentary: 'Proposed by Igor.' };
  const via = origin.simulated ? null : await store.grants.authority('revise-source', actor.id);
  /** The pending result, for no grant or one revoked in the moment before acceptance. */
  const proposeOnly = async (code) => {
    const { record } = await store.importPieces(input, { provenance });
    return { op: 'import', status: 'pending', ...(code ? { code } : {}), contract: record.id, pieces: record.changes[0].files.length };
  };
  if (!via) return proposeOnly();
  let stored;
  try { stored = await store.importPieces(input, { provenance, accept: { via } }); }
  catch (error) {
    if (error?.code === 'GRANT_REVOKED') return proposeOnly('GRANT_REVOKED');
    throw error;
  }
  const change = stored.record.changes[0];
  if (change.status === 'accepted') return { op: 'import', status: 'accepted', contract: stored.record.id, pieces: change.files.length, grant: via.grantId };
  return refused('import', change.status === 'stale' ? 'STALE_SOURCE' : 'IMPORT_FAILED', change.error || 'The import was not applied.', { contract: stored.record.id });
}

/** `proof`: builds the whole book with the real compiler and records the build like `POST /project/build`. */
async function proof(store) {
  const record = await store.recordBuild(await buildBook(store, { scopeId: 'book', mode: 'prefix' }));
  const build = { ok: record.ok === true, ...(record.ok && record.pageMap?.pdfSha256 ? { pdfSha256: record.pageMap.pdfSha256 } : {}) };
  return build.ok ? { op: 'proof', status: 'built', build } : refused('proof', 'BUILD_FAILED', 'The proof did not build.', { build });
}

/** `revert`: undoes an accepted contract through the existing revert path, under an active revise-source grant, for a real reply. */
async function revert(store, operation, { origin, actor }) {
  if (origin.simulated) return refused('revert', 'SIMULATED_REFUSED', 'A simulated reply cannot revert a change.', { contract: operation.contract });
  const via = await store.grants.authority('revise-source', actor.id);
  if (!via) return refused('revert', 'GRANT_REQUIRED', 'Reverting needs an active revise-source grant.', { contract: operation.contract });
  try {
    const record = await store.revertChanges(operation.contract, { via });
    const change = record.changes.find((entry) => entry.status === 'reverted' && entry.decidedBy?.grantId === via.grantId) || record.changes.find((entry) => entry.status === 'reverted');
    return { op: 'revert', status: 'reverted', contract: record.id, ...(change ? { node: change.nodeId, afterHash: change.baseHash } : {}), grant: via.grantId };
  } catch (error) {
    if (error?.code === 'GRANT_REVOKED') return refused('revert', 'GRANT_REQUIRED', 'The grant was revoked before the revert.', { contract: operation.contract });
    throw error;
  }
}

/**
 * Runs a validated batch in order, stopping at the first refusal.
 *
 * @param {import('./project-store-vault.mjs').ProjectStore} store
 * @param {ReturnType<typeof parseOperations>} batch
 * @param {{ id: string }} actor  The verified actor, or the local actor.
 * @returns {Promise<object[]>}  One result per operation.
 */
async function execute(store, batch, actor) {
  const results = [];
  let stopped = false;
  for (const operation of batch.operations) {
    if (stopped) { results.push({ op: operation.op, status: 'skipped' }); continue; }
    let result;
    try {
      if (operation.op === 'revise') result = await revise(store, operation, { origin: batch.origin, actor, request: `Igor revised a piece (${batch.operationId}).` });
      else if (operation.op === 'import') result = await importPieces(store, operation, { origin: batch.origin, actor, request: `Igor proposed importing pieces (${batch.operationId}).` });
      else if (operation.op === 'proof') result = await proof(store);
      else result = await revert(store, operation, { origin: batch.origin, actor });
    } catch (error) { result = refusal(operation.op, error); }
    results.push(result);
    if (result.status === 'refused') stopped = true;
  }
  return results;
}

/**
 * Handles `POST /igor/operations` for one book.
 *
 * @param {import('./project-store-vault.mjs').ProjectStore} store
 * @param {unknown} payload  The untrusted request body.
 * @param {{ id: string }} actor  The admitted actor (the server has already required a verified one in hosted mode).
 * @returns {Promise<{ operationId: string, replayed: boolean, results: object[] }>}
 * @throws `400 INVALID_OPERATIONS`, `409 OPERATION_CONFLICT`, `503 GRANTS_UNAVAILABLE`.
 */
export async function runOperations(store, payload, actor) {
  const batch = parseOperations(payload);
  const digest = digestOf(batch);
  const key = `${store.root}\n${batch.operationId}`;
  const previous = inFlight.get(key);
  const run = (async () => {
    if (previous) await previous.catch(() => {});
    const earlier = (await readLedger(store)).find((entry) => entry.id === batch.operationId);
    if (earlier) {
      if (earlier.digest !== digest) throw failure(409, 'OPERATION_CONFLICT', 'This operation id was used for a different batch.');
      return { operationId: batch.operationId, replayed: true, results: earlier.results };
    }
    const results = await execute(store, batch, actor);
    await remember(store, { id: batch.operationId, digest, at: new Date().toISOString(), results });
    return { operationId: batch.operationId, replayed: false, results };
  })();
  inFlight.set(key, run);
  try { return await run; } finally { if (inFlight.get(key) === run) inFlight.delete(key); }
}
