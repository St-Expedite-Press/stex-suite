/**
 * Workspace relay: Pantheon's side of `/api/platform/v1/workspaces` (stex.workspace.v1).
 *
 * Purpose: carry the browser's workspace reads and the two workspace writes (apply an
 * operation batch, restore a revision) to the Python platform API, which owns the records.
 * Ownership: Pantheon owns admission and presentation only; it stores nothing and never
 * interprets a batch. Validation, revisions and idempotency belong to the platform API.
 *
 * Security boundary: only five exact routes are forwarded. GET/HEAD reach `widgets`,
 * `{id}` and `{id}/revisions`; POST reaches `{id}/operations` and `{id}/restore` only.
 * Writes must be same-origin JSON no larger than 32 KiB. Nothing from the browser except
 * the method, a validated path, the JSON body and its content type is forwarded: cookies,
 * client actor headers and every other header are dropped. The D-028 actor headers come
 * from the admitted session (hosted, with the shared secret) and are never client-supplied.
 *
 * Failure behaviour: an unreachable, slow, redirecting, non-JSON, compressed or oversized
 * platform answer becomes 503 `PLATFORM_UNAVAILABLE`. Platform error answers (409, 422 ...)
 * pass through unchanged so the browser can show their codes.
 */

const PREFIX = '/api/platform/v1/workspaces';
const UPSTREAM = '/api/v1/workspaces';
/** Workspace ids are slugs (stex.workspace.v1 `slug`). */
const SLUG = '[a-z0-9][a-z0-9-]{0,63}';
const ROUTES = [
  { method: 'GET', pattern: /^\/widgets$/ },
  { method: 'GET', pattern: new RegExp(`^/${SLUG}$`) },
  { method: 'GET', pattern: new RegExp(`^/${SLUG}/revisions$`) },
  { method: 'POST', pattern: new RegExp(`^/${SLUG}/(?:operations|restore)$`) },
];
/** The contract's request body limit. */
export const MAX_WRITE_BYTES = 32 * 1024;
const MAX_RESPONSE_BYTES = 1_000_000;
const TIMEOUT_MS = 8_000;
/** Sent on every request from a hosted Pantheon, as the knowledge relay does; the platform then refuses (503 WORKSPACE_MISCONFIGURED) when it holds no actor secret. */
const HOSTED_HEADER = 'x-stex-knowledge-hosted';

/**
 * True when the pathname belongs to the workspace relay (whether or not it is allowed).
 * @param {string} pathname
 * @returns {boolean}
 */
export const isWorkspacePath = (pathname) => pathname === PREFIX || pathname.startsWith(`${PREFIX}/`);

/**
 * Classifies a request against the allowed routes.
 *
 * @param {string} method  HTTP method.
 * @param {string} pathname  URL pathname under `/api/platform/v1/workspaces`.
 * @returns {{ status: 200, upstream: string, write: boolean } | { status: 404 | 405 }}
 */
export function workspaceRoute(method, pathname) {
  if (!isWorkspacePath(pathname)) return { status: 404 };
  const rest = pathname.slice(PREFIX.length);
  const effective = method === 'HEAD' ? 'GET' : method;
  const matches = ROUTES.filter((route) => route.pattern.test(rest));
  if (!matches.length) return { status: 404 };
  if (!matches.some((route) => route.method === effective)) return { status: 405 };
  return { status: 200, upstream: `${UPSTREAM}${rest}`, write: effective === 'POST' };
}

/** Builds the relay failure value. */
const fail = (status, code, message) => Object.assign(new Error(message), { status, code });

/**
 * Reads a bounded request body.
 * @param {import('node:http').IncomingMessage} request
 * @returns {Promise<Buffer>}
 * @throws {Error} 413 WORKSPACE_TOO_LARGE past the limit.
 */
async function readBody(request) {
  const parts = []; let size = 0;
  for await (const part of request) {
    size += part.length;
    if (size > MAX_WRITE_BYTES) throw fail(413, 'WORKSPACE_TOO_LARGE', 'Keep this request below 32 KiB.');
    parts.push(part);
  }
  return Buffer.concat(parts);
}

/**
 * Creates the relay route.
 *
 * @param {object} options
 * @param {URL} options.target  The platform API origin (validated by the caller).
 * @param {boolean} [options.hosted]  Pantheon is hosted: every relayed request says so.
 * @param {typeof fetch} [options.fetchImpl]  Test seam.
 * @returns {(request: import('node:http').IncomingMessage, response: import('node:http').ServerResponse, url: URL, context?: { actor?: Record<string, string> | null }) => Promise<void>}
 */
export function workspaceRelay({ target, hosted = false, fetchImpl = fetch }) {
  return async (request, response, url, { actor = null } = {}) => {
    /** Sends a JSON answer with the platform routes' headers. */
    const send = (status, body) => {
      response.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
      response.end(request.method === 'HEAD' ? undefined : body);
    };
    try {
      const route = workspaceRoute(request.method, url.pathname);
      if (route.status === 404) throw fail(404, 'NOT_FOUND', 'Not found.');
      if (route.status === 405) throw fail(405, 'METHOD_NOT_ALLOWED', 'Method not allowed.');
      const headers = { accept: 'application/json', 'accept-encoding': 'identity', ...(hosted ? { [HOSTED_HEADER]: '1' } : {}) };
      let body;
      if (route.write) {
        const origin = request.headers.origin;
        if (request.headers['sec-fetch-site'] === 'cross-site' || (origin && origin !== `http://${request.headers.host}` && origin !== `https://${request.headers.host}`)) throw fail(403, 'FORBIDDEN', 'Foreign browser origin refused.');
        if (!/^application\/json\b/i.test(String(request.headers['content-type'] || ''))) throw fail(415, 'WORKSPACE_INVALID', 'Send application/json.');
        headers['content-type'] = 'application/json';
        body = await readBody(request);
      }
      if (actor) Object.assign(headers, actor);
      let reply;
      try { reply = await fetchImpl(new URL(route.upstream + (route.write ? '' : url.search), target), { method: route.write ? 'POST' : 'GET', headers, body, redirect: 'manual', signal: AbortSignal.timeout(TIMEOUT_MS) }); }
      catch { throw fail(503, 'PLATFORM_UNAVAILABLE', 'The platform API is not available.'); }
      /** Discards an unusable answer. */
      const refuse = async () => { await reply.body?.cancel().catch(() => {}); throw fail(503, 'PLATFORM_UNAVAILABLE', 'The platform API is not available.'); };
      if (reply.status >= 300 && reply.status < 400) return await refuse();
      if (!/^application\/json\b/i.test(reply.headers.get('content-type') || '')) return await refuse();
      if ((reply.headers.get('content-encoding') || 'identity').toLowerCase() !== 'identity') return await refuse();
      const chunks = []; let size = 0;
      try {
        for await (const chunk of reply.body) {
          size += chunk.length;
          if (size > MAX_RESPONSE_BYTES) return await refuse();
          chunks.push(chunk);
        }
      } catch (error) { if (error.status) throw error; throw fail(503, 'PLATFORM_UNAVAILABLE', 'The platform API is not available.'); }
      return send(reply.status, Buffer.concat(chunks));
    } catch (error) {
      return send(error.status || 400, JSON.stringify({ error: error.status ? error.message : 'The workspace request could not be applied.', code: error.code || 'WORKSPACE_INVALID' }));
    }
  };
}
