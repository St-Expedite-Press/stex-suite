/**
 * Igor's Frige operations (`stex.frige.operations.v1`, D-034).
 *
 * Purpose: run the batch of operations Igor proposed in a reply (`revise`,
 * `proof`, `revert`, `import`) against one book, relayed by Pantheon's workspace page.
 *
 * Ownership: Frige. This module only sequences the store's own paths, and it
 * never changes manuscript text (D-038, explicit Apply):
 *   - `revise` creates an ordinary change contract through `createChangeSet`
 *     (the path a scope turn uses) and returns it `pending`. Only the signed-in
 *     author's explicit Apply on the reviewed diff accepts it, through
 *     `POST /scopes/<scope>/changes/decide`. A standing grant does not accept.
 *   - `revert` needs the requesting author's active `revise-source` grant and a
 *     real (not simulated) reply to *prepare* an undo: it checks that the
 *     contract can still be rolled back and returns it `pending` with code
 *     `APPLY_REQUIRED`. Only the author's explicit Apply on that rollback
 *     (`POST /contracts/<id>/revert` with the reviewed changes) restores text.
 *   - `proof` builds the book; it writes no manuscript text.
 * The store's `decideChanges` and `revertChanges` refuse any acceptance or
 * rollback without an author approval, so no path here can reach them with
 * authority. No operation touches layout or the table of contents, and none
 * touches grants (an author creates those in the interface).
 *
 * Failure behaviour: the first refusal stops the batch and the rest are
 * `skipped`. A malformed batch is `400 INVALID_OPERATIONS` before anything runs.
 * The last 256 operation ids are remembered per book with a digest of the
 * canonical body, so the same id and body return the original results
 * (`replayed: true`) and the same id with another body is `409 OPERATION_CONFLICT`.
 * An unreadable ledger fails closed (`503 GRANTS_UNAVAILABLE`).
 */
import { BOOK_LAYOUT_KEYS } from './design-settings.mjs';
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
    } else if (operation.op === 'design') {
      // The book's own settings (D-039); every value is validated again by the design rules when proposed.
      only(operation, ['op', 'set', 'summary'], where);
      if (!isObject(operation.set) || !Object.keys(operation.set).length || Object.keys(operation.set).length > BOOK_LAYOUT_KEYS.length) throw invalid(`${where}: set holds 1 to ${BOOK_LAYOUT_KEYS.length} book settings.`);
      for (const [key, value] of Object.entries(operation.set)) {
        if (!BOOK_LAYOUT_KEYS.includes(key)) throw invalid(`${where}: ${key.slice(0, 40)} is not a book setting.`);
        // The shape only (as Igor checks it); the design rules decide whether a value is allowed.
        const ok = value === null || typeof value === 'boolean' || (typeof value === 'string' && value.length <= 120)
          || (key === 'margins' && isObject(value) && Object.entries(value).every(([side, length]) => ['top', 'bottom', 'inner', 'outer'].includes(side) && typeof length === 'string' && length.length <= 20));
        if (!ok) throw invalid(`${where}: ${key} must be null, on or off, text of at most 120 characters, or the four margins.`);
      }
      if (operation.summary !== undefined && (typeof operation.summary !== 'string' || operation.summary.length > 500)) throw invalid(`${where}: summary is at most 500 characters.`);
    } else throw invalid(`${where}: op must be revise, proof, revert, import or design.`);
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

/** `revise`: proposes through the contract path and returns the contract pending for the author's explicit Apply (D-038). */
async function revise(store, operation, { origin, request }) {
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
  return { op: 'revise', status: 'pending', contract: changeSet.id, node: operation.node, afterHash: proposed.afterHash };
}

/**
 * `import`: proposes adding pieces from a converted upload (D-036). Always a pending contract,
 * with or without a grant (D-038, H2.5): only the author's Apply, bound to the plan digest, adds
 * the pieces. Returns `{ op: 'import', status: 'pending', code: 'APPLY_REQUIRED', contract, pieces }`.
 */
async function importPieces(store, operation, { origin, request }) {
  const provenance = { request: request.slice(0, 200), userTurnId: null, igor: origin };
  const input = { attachment: operation.attachment, pieces: operation.pieces, commentary: 'Proposed by Igor.' };
  // Always a proposal (D-038, H2.5): a grant only lets Igor prepare; the author's Apply adds the pieces.
  const { record } = await store.importPieces(input, { provenance });
  return { op: 'import', status: 'pending', code: 'APPLY_REQUIRED', contract: record.id, pieces: record.changes[0].files.length };
}

/**
 * `design`: proposes the book's own settings from Igor's workspace conversation (D-039), exactly as a
 * book conversation's layout proposal: a pending book-level layout change the author applies, or rolls
 * back, with a bound Apply (D-038). A grant never applies it. The result lists the settings it changes,
 * before and after, and the profile hashes the Apply binds to, so the conversation can show the Apply.
 *
 * @returns {Promise<object>}  `{ op: 'design', status: 'pending', code: 'APPLY_REQUIRED', contract, scope, baseHash, afterHash, settings }`, or a refusal.
 */
async function design(store, operation, { origin, request }) {
  const { sources } = await store.scopeContext('book');
  const provenance = { request: request.slice(0, 200), userTurnId: null, igor: origin };
  const summary = typeof operation.summary === 'string' ? operation.summary : '';
  const { changeSet, dropped } = await store.createChangeSet('book', { commentary: summary || 'Proposed by Igor.', changes: [], layout: { set: operation.set, summary } }, sources, provenance);
  if (!changeSet) return refused('design', 'DESIGN_REFUSED', dropped[0]?.reason || 'The design change was not valid.');
  const [change] = changeSet.changes;
  const keys = [...new Set([...Object.keys(change.before || {}), ...Object.keys(change.after || {})])];
  const settings = keys.filter((key) => JSON.stringify(change.before?.[key]) !== JSON.stringify(change.after?.[key]))
    .map((key) => ({ key, before: change.before?.[key] ?? null, after: change.after?.[key] ?? null }));
  return { op: 'design', status: 'pending', code: 'APPLY_REQUIRED', contract: changeSet.id, scope: changeSet.scopeId, baseHash: change.baseHash, afterHash: change.afterHash, settings };
}

/** `proof`: builds the whole book with the real compiler and records the build like `POST /project/build`. */
async function proof(store) {
  const record = await store.recordBuild(await buildBook(store, { scopeId: 'book', mode: 'prefix' }));
  const build = { ok: record.ok === true, ...(record.ok && record.pageMap?.pdfSha256 ? { pdfSha256: record.pageMap.pdfSha256 } : {}) };
  return build.ok ? { op: 'proof', status: 'built', build } : refused('proof', 'BUILD_FAILED', 'The proof did not build.', { build });
}

/**
 * `revert`: prepares an undo for the author's review. It needs the requesting author's active
 * revise-source grant and a real reply, checks that the contract can still be rolled back, and
 * returns it pending (`APPLY_REQUIRED`). It writes nothing: only the author's explicit Apply on the
 * rollback restores text (D-038).
 */
async function revert(store, operation, { origin, actor }) {
  if (origin.simulated) return refused('revert', 'SIMULATED_REFUSED', 'A simulated reply cannot revert a change.', { contract: operation.contract });
  const via = await store.grants.authority('revise-source', actor.id);
  if (!via) return refused('revert', 'GRANT_REQUIRED', 'Preparing an undo needs an active revise-source grant.', { contract: operation.contract });
  const record = await store.contract(operation.contract);
  if (!record) return refused('revert', 'CONTRACT_NOT_FOUND', 'No such change contract in this book.', { contract: operation.contract });
  const accepted = record.changes.filter((change) => change.status === 'accepted' && change.kind !== 'set-layout');
  if (!accepted.length) return refused('revert', 'NOTHING_TO_REVERT', 'This contract has no accepted text change to undo.', { contract: record.id });
  // An undo that would overwrite a later edit is refused now, as the rollback itself would refuse it.
  for (const change of accepted) {
    const node = await store.node(change.nodeId).catch(() => null);
    if (node?.hash !== change.afterHash) return refused('revert', 'STALE_SOURCE', 'This piece changed after the change was accepted.', { contract: record.id, node: change.nodeId });
  }
  return { op: 'revert', status: 'pending', code: 'APPLY_REQUIRED', contract: record.id, node: accepted[0].nodeId, grant: via.grantId };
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
      if (operation.op === 'revise') result = await revise(store, operation, { origin: batch.origin, request: `Igor revised a piece (${batch.operationId}).` });
      else if (operation.op === 'import') result = await importPieces(store, operation, { origin: batch.origin, request: `Igor proposed importing pieces (${batch.operationId}).` });
      else if (operation.op === 'design') result = await design(store, operation, { origin: batch.origin, request: `Igor proposed book design (${batch.operationId}).` });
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
