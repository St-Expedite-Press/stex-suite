/**
 * Frige publishing v1 client for the workspace page (same-origin, `/frige/api/stex/publishing/v1`).
 *
 * Purpose: one bounded fetch helper for the Frige reads and writes the workspace widgets use
 * (nodes, grants, change contracts, build, Igor operations).
 * Ownership: Frige owns every resource; this module only transports and classifies failures.
 * Security boundary: same-origin paths with a validated book id, every request bounded by
 * AbortSignal.timeout, no credentials set here (Pantheon's server asserts the actor).
 * Failure behaviour: throws FrigeError with `status` (0 for network) and a stable `code`.
 */

export const FRIGE_API = '/frige/api/stex/publishing/v1';
const BOOK = /^[A-Za-z0-9._-]{1,128}$/;

/** A classified Frige failure. */
export class FrigeError extends Error {
  /** @param {number} status HTTP status or 0 @param {string} code Stable code @param {string} message Detail @param {any} [payload] Parsed body */
  constructor(status, code, message, payload = null) { super(message); this.status = status; this.code = code; this.payload = payload; }
  /** True when Frige could not be reached or failed upstream. */
  get unavailable() { return this.status === 0 || this.status >= 500; }
}

/**
 * Builds the URL of a publishing route.
 * @param {string} path  Path below the prefix, starting with "/".
 * @param {string} book  Book id.
 * @param {Record<string, string>} [query]  Extra query parameters.
 * @returns {string}
 * @throws {FrigeError} for an invalid book id or path.
 */
export function frigeUrl(path, book, query = {}) {
  if (!BOOK.test(String(book)) || typeof path !== 'string' || !path.startsWith('/') || path.includes('..')) throw new FrigeError(0, 'INVALID_REQUEST', 'Invalid Frige request.');
  const params = new URLSearchParams({ book, ...query });
  return `${FRIGE_API}${path}?${params}`;
}

/**
 * Performs one Frige request.
 * @param {string} path @param {string} book
 * @param {{ method?: string, body?: object, query?: Record<string, string>, acceptStatuses?: number[], timeout?: number }} [options]
 *   `acceptStatuses` lists non-2xx statuses whose JSON body is returned instead of thrown (a failed build is 422).
 * @returns {Promise<any>}
 * @throws {FrigeError}
 */
export async function frige(path, book, { method = 'GET', body, query, acceptStatuses = [], timeout = 8_000 } = {}) {
  let response;
  try {
    response = await fetch(frigeUrl(path, book, query), { method, headers: { accept: 'application/json', ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(timeout) });
  } catch (error) {
    if (error instanceof FrigeError) throw error;
    throw new FrigeError(0, 'UNAVAILABLE', 'Frige could not be reached.');
  }
  const payload = await response.json().catch(() => null);
  if (!response.ok && !acceptStatuses.includes(response.status)) {
    throw new FrigeError(response.status, typeof payload?.code === 'string' ? payload.code : `HTTP_${response.status}`, typeof payload?.error === 'string' ? payload.error : 'Frige refused the request.', payload);
  }
  return payload;
}

/** Reads the book's grants, newest first. @param {string} book @returns {Promise<any[]>} */
export async function getGrants(book) { const payload = await frige('/project/grants', book); return Array.isArray(payload?.grants) ? payload.grants : []; }
/** Creates the standing grant for Igor. @param {string} book @param {string} idempotencyKey @returns {Promise<any>} */
export const createGrant = (book, idempotencyKey) => frige('/project/grants', book, { method: 'POST', body: { operations: ['read-source', 'revise-source'], idempotencyKey } });
/** Revokes a grant. @param {string} book @param {string} id @returns {Promise<any>} */
export const revokeGrant = (book, id) => frige(`/project/grants/${encodeURIComponent(id)}/revoke`, book, { method: 'POST' });
/** Submits Igor's Frige operations. @param {string} book @param {object} batch @returns {Promise<any>} */
export const postFrigeOperations = (book, batch) => frige('/igor/operations', book, { method: 'POST', body: batch, timeout: 120_000 });
