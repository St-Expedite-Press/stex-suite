/**
 * Frige standing grants (`stex.frige.grant.v1`, D-034).
 *
 * Purpose: keep an author's recorded, revocable permission for Igor to read a
 * book's source and to prepare revisions and undos. Since D-038 a grant never
 * accepts or rolls back: only the author's explicit Apply does.
 *
 * Ownership: Frige owns the grant and enforces it; Pantheon and Igor never
 * write this state. A grant reaches no further than its book and operations.
 *
 * Storage (inside the book's `.texgraph/`, which is local state, never source):
 *   grants/journal.jsonl  append-only, one event per line (`create` or `revoke`),
 *                         each carrying the full grant after the event. Authoritative.
 *   grants/index.json     the replayed state, written atomically after each append
 *                         so readers and tools need not replay. Derived: a missing
 *                         or lagging index is rebuilt by the next write.
 *
 * Failure behaviour: fails closed. A journal or index that cannot be read or
 * does not validate throws `503 GRANTS_UNAVAILABLE`, so no grant is ever assumed
 * active when the record is in doubt. Callers run every mutation inside the
 * project store's `exclusive` queue; this module does no locking of its own.
 */
import { createHash, randomUUID } from 'node:crypto';
import { appendFile, mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { writeAtomic } from './project-store.mjs';

/** The record schema's `$id`. */
export const GRANT_SCHEMA = 'stex.frige.grant.v1';
/** Operations a grant may hold (`grant.v1.schema.json`). */
export const GRANT_OPERATIONS = Object.freeze(['read-source', 'revise-source']);
const INDEX_SCHEMA = 'stex.frige.grants.index.v1';
const GRANT_ID = /^grant_[A-Za-z0-9_-]{8,40}$/;
const BOOK_ID = /^[A-Za-z0-9._-]{1,128}$/;
const ACTOR_ID = /^[\x21-\x7e]{1,128}$/;
const IDEMPOTENCY_KEY = /^[A-Za-z0-9_-]{8,96}$/;

/** Builds a classified error the HTTP layer maps by `status`. */
const grantError = (status, code, message) => Object.assign(new Error(message), { status, code });
const unavailable = () => grantError(503, 'GRANTS_UNAVAILABLE', 'Standing grants could not be read, so none can be relied on.');
const isDate = (value) => typeof value === 'string' && Number.isFinite(Date.parse(value));

/**
 * Checks a grant record against `grant.v1.schema.json` (hand-written; no dependency).
 *
 * @param {unknown} record
 * @returns {boolean}
 */
export function isGrantRecord(record) {
  if (!record || typeof record !== 'object' || Array.isArray(record)) return false;
  const keys = ['schemaVersion', 'id', 'book', 'grantee', 'operations', 'createdAt', 'createdBy', 'revokedAt', 'revokedBy'];
  if (Object.keys(record).length !== keys.length || !keys.every((key) => Object.hasOwn(record, key))) return false;
  const { operations } = record;
  return record.schemaVersion === GRANT_SCHEMA && GRANT_ID.test(record.id) && typeof record.book === 'string' && BOOK_ID.test(record.book)
    && record.grantee === 'igor'
    && Array.isArray(operations) && operations.length >= 1 && new Set(operations).size === operations.length && operations.every((name) => GRANT_OPERATIONS.includes(name))
    && isDate(record.createdAt) && typeof record.createdBy === 'string' && ACTOR_ID.test(record.createdBy)
    && (record.revokedAt === null ? record.revokedBy === null : isDate(record.revokedAt) && typeof record.revokedBy === 'string' && ACTOR_ID.test(record.revokedBy));
}

/**
 * Validates a grant request body.
 *
 * @param {unknown} payload  `{ operations, idempotencyKey }`.
 * @returns {{ operations: string[], idempotencyKey: string }}  Operations sorted, so equal requests compare equal.
 * @throws `400 INVALID_GRANT` for anything else, including unknown fields.
 */
export function parseGrantRequest(payload) {
  const invalid = (message) => grantError(400, 'INVALID_GRANT', message);
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw invalid('A grant request is a JSON object.');
  const extra = Object.keys(payload).filter((key) => !['operations', 'idempotencyKey'].includes(key));
  if (extra.length) throw invalid(`A grant request has no field ${extra[0].slice(0, 40)}.`);
  const { operations, idempotencyKey } = payload;
  if (!Array.isArray(operations) || !operations.length || operations.length > GRANT_OPERATIONS.length || !operations.every((name) => GRANT_OPERATIONS.includes(name)) || new Set(operations).size !== operations.length) {
    throw invalid(`A grant holds one or both of: ${GRANT_OPERATIONS.join(', ')}, each once.`);
  }
  if (typeof idempotencyKey !== 'string' || !IDEMPOTENCY_KEY.test(idempotencyKey)) throw invalid('A grant request needs an idempotencyKey of 8 to 96 letters, digits, - or _.');
  return { operations: [...operations].sort(), idempotencyKey };
}

/** One book's standing grants. */
export class GrantStore {
  /**
   * @param {string} stateDirectory  The book's `.texgraph/` directory.
   */
  constructor(stateDirectory) {
    this.book = path.basename(path.dirname(stateDirectory));
    this.directory = path.join(stateDirectory, 'grants');
    this.journalFile = path.join(this.directory, 'journal.jsonl');
    this.indexFile = path.join(this.directory, 'index.json');
  }

  /**
   * Replays the journal and checks the index against it.
   *
   * @returns {Promise<{ events: number, grants: Map<string, object>, keys: Map<string, { grantId: string, digest: string }>, indexCurrent: boolean }>}
   * @throws `503 GRANTS_UNAVAILABLE` when either file is unreadable, malformed or inconsistent.
   */
  async #load() {
    let raw = '';
    try { raw = await readFile(this.journalFile, 'utf8'); }
    catch (error) { if (error.code !== 'ENOENT') throw unavailable(); }
    const grants = new Map(); const keys = new Map(); let events = 0;
    for (const line of raw.split('\n')) {
      if (!line) continue;
      let entry;
      try { entry = JSON.parse(line); } catch { throw unavailable(); }
      events += 1;
      const known = entry && entry.seq === events && isDate(entry.at) && isGrantRecord(entry.grant);
      if (!known) throw unavailable();
      const { grant } = entry;
      if (entry.event === 'create') {
        if (grants.has(grant.id) || grant.revokedAt !== null || grant.book !== this.book) throw unavailable();
        if (entry.idempotencyKey !== undefined) {
          if (typeof entry.idempotencyKey !== 'string' || !IDEMPOTENCY_KEY.test(entry.idempotencyKey) || keys.has(entry.idempotencyKey)) throw unavailable();
          keys.set(entry.idempotencyKey, { grantId: grant.id, digest: digestOf(grant.operations) });
        }
      } else if (entry.event === 'revoke') {
        if (!grants.has(grant.id) || grant.revokedAt === null) throw unavailable();
      } else throw unavailable();
      grants.set(grant.id, grant);
    }
    if ([...grants.values()].filter((grant) => grant.revokedAt === null).length > 1) throw unavailable();
    return { events, grants, keys, indexCurrent: await this.#indexCurrent(events, grants) };
  }

  /** Whether an index file exists and equals the replayed state; a damaged index is `GRANTS_UNAVAILABLE`, a lagging one is stale. */
  async #indexCurrent(events, grants) {
    let raw;
    try { raw = await readFile(this.indexFile, 'utf8'); }
    catch (error) { if (error.code === 'ENOENT') return events === 0; throw unavailable(); }
    let index;
    try { index = JSON.parse(raw); } catch { throw unavailable(); }
    if (index?.schemaVersion !== INDEX_SCHEMA || !Number.isInteger(index.seq) || !Array.isArray(index.grants) || !index.grants.every(isGrantRecord)) throw unavailable();
    if (index.seq > events) throw unavailable();
    return index.seq === events && JSON.stringify(index.grants) === JSON.stringify([...grants.values()]);
  }

  /** Appends events in one write, then rewrites the index atomically. */
  async #append(state, entries) {
    await mkdir(this.directory, { recursive: true });
    let seq = state.events;
    const lines = entries.map((entry) => `${JSON.stringify({ seq: ++seq, at: entry.grant.revokedAt ?? entry.grant.createdAt, ...entry })}\n`);
    try {
      await appendFile(this.journalFile, lines.join(''), 'utf8');
      for (const entry of entries) state.grants.set(entry.grant.id, entry.grant);
      await this.#writeIndex(seq, state.grants);
    } catch (error) {
      if (error.code === 'GRANTS_UNAVAILABLE') throw error;
      throw unavailable();
    }
  }

  async #writeIndex(seq, grants) {
    await writeAtomic(this.indexFile, `${JSON.stringify({ schemaVersion: INDEX_SCHEMA, seq, grants: [...grants.values()] }, null, 2)}\n`);
  }

  /**
   * Lists every grant for the book, newest first, revoked ones included.
   *
   * @returns {Promise<object[]>}
   */
  async list() {
    const { grants } = await this.#load();
    return [...grants.values()].reverse();
  }

  /**
   * The book's active grant, if any (at most one exists).
   *
   * @returns {Promise<object | null>}
   */
  async active() {
    const { grants } = await this.#load();
    return [...grants.values()].find((grant) => grant.revokedAt === null) ?? null;
  }

  /**
   * Creates a grant, revoking any active one first so at most one is active.
   * The same idempotency key and operations return the original grant.
   *
   * @param {{ operations: string[], idempotencyKey: string }} request  From {@link parseGrantRequest}.
   * @param {string} actorId  The verified actor, or `local`.
   * @returns {Promise<{ grant: object, replayed: boolean }>}
   * @throws `409 IDEMPOTENCY_CONFLICT` when the key was used for different operations; `503 GRANTS_UNAVAILABLE`.
   */
  async create({ operations, idempotencyKey }, actorId) {
    const state = await this.#load();
    const earlier = state.keys.get(idempotencyKey);
    if (earlier) {
      if (earlier.digest !== digestOf(operations)) throw grantError(409, 'IDEMPOTENCY_CONFLICT', 'This idempotency key was used for a different grant.');
      return { grant: state.grants.get(earlier.grantId), replayed: true };
    }
    const at = new Date().toISOString();
    const entries = [];
    for (const grant of state.grants.values()) if (grant.revokedAt === null) entries.push({ event: 'revoke', grant: { ...grant, revokedAt: at, revokedBy: actorId } });
    const grant = { schemaVersion: GRANT_SCHEMA, id: `grant_${randomUUID().replaceAll('-', '').slice(0, 20)}`, book: this.book, grantee: 'igor', operations, createdAt: at, createdBy: actorId, revokedAt: null, revokedBy: null };
    entries.push({ event: 'create', idempotencyKey, grant });
    await this.#append(state, entries);
    return { grant, replayed: false };
  }

  /**
   * Revokes a grant. Revoking a revoked grant returns it unchanged.
   *
   * @param {string} id
   * @param {string} actorId  The verified actor, or `local`.
   * @returns {Promise<object>}
   * @throws `404 GRANT_NOT_FOUND`; `503 GRANTS_UNAVAILABLE`.
   */
  async revoke(id, actorId) {
    const state = await this.#load();
    const grant = GRANT_ID.test(id) ? state.grants.get(id) : undefined;
    if (!grant) throw grantError(404, 'GRANT_NOT_FOUND', 'Grant not found.');
    if (grant.revokedAt !== null) return grant;
    const revoked = { ...grant, revokedAt: new Date().toISOString(), revokedBy: actorId };
    await this.#append(state, [{ event: 'revoke', grant: revoked }]);
    return revoked;
  }

  /**
   * Builds the authority one decision borrows from the active grant.
   *
   * @param {string} operation  The grant operation the decision needs (`revise-source`).
   * @param {string} actorId
   * @returns {Promise<{ actor: string, grantId: string, assertActive: () => Promise<void> } | null>}  `null` when no active grant
   *   holds the operation. Since D-038 it only lets Igor prepare (read the source, prepare an undo); it never decides a change.
   */
  async authority(operation, actorId) {
    const grant = await this.active();
    // A grant is the granting author's own standing permission: another signed-in actor's request never
    // borrows it (in local mode both sides are `local`).
    if (!grant?.operations.includes(operation) || grant.createdBy !== actorId) return null;
    const grantId = grant.id;
    return {
      actor: actorId, grantId,
      assertActive: async () => {
        const current = await this.active();
        if (current?.id !== grantId || !current.operations.includes(operation)) throw grantError(409, 'GRANT_REVOKED', 'The grant was revoked before it could be used.');
      },
    };
  }
}

/** Equal operation sets give equal digests, whatever their order. */
function digestOf(operations) {
  return createHash('sha256').update([...operations].sort().join(',')).digest('hex');
}
