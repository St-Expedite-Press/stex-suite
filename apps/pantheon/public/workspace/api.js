/**
 * Workspace page API client: same-origin requests to Pantheon's relay routes.
 *
 * Purpose: read the workspace, registry and revisions and submit the two writes (operations,
 * restore) through `/api/platform/v1/workspaces`, classifying every failure.
 * Ownership: Pantheon presentation; the platform API owns the data.
 * Security boundary: same-origin paths only, every request bounded by AbortSignal.timeout,
 * no credentials or actor headers set here (Pantheon's server asserts the actor).
 * Failure behaviour: throws WorkspaceError with `status` and a stable `code`;
 * `unavailable` is true for network errors, 502/503 and an unknown route (404 without a
 * WORKSPACE_ code), so the page can show an honest unavailable state.
 */

const BASE = '/api/platform/v1/workspaces';
const TIMEOUT_MS = 8_000;

/** A classified workspace API failure. */
export class WorkspaceError extends Error {
  /**
   * @param {number} status  HTTP status, or 0 for a network failure.
   * @param {string} code  Stable error code.
   * @param {string} message  Human-readable detail.
   */
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }

  /** True when the platform could not be reached or does not serve this route. */
  get unavailable() {
    return this.status === 0 || this.status === 502 || this.status === 503 || (this.status === 404 && !String(this.code).startsWith('WORKSPACE_'));
  }
}

/**
 * Performs one request and parses its JSON answer.
 * @param {string} path  Path below the workspaces base.
 * @param {{ method?: string, body?: object }} [options]
 * @returns {Promise<any>}
 * @throws {WorkspaceError}
 */
async function call(path, { method = 'GET', body } = {}) {
  let response;
  try {
    response = await fetch(`${BASE}${path}`, {
      method,
      headers: { accept: 'application/json', ...(body ? { 'content-type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    throw new WorkspaceError(0, 'PLATFORM_UNAVAILABLE', 'The platform API could not be reached.');
  }
  const payload = await response.json().catch(() => null);
  if (!response.ok) {
    const detail = payload?.error ?? payload?.detail;
    throw new WorkspaceError(response.status, typeof payload?.code === 'string' ? payload.code : `HTTP_${response.status}`, typeof detail === 'string' ? detail : 'The request was refused.');
  }
  if (payload === null || typeof payload !== 'object') throw new WorkspaceError(502, 'PLATFORM_UNAVAILABLE', 'The platform API answered without JSON.');
  return payload;
}

/** Reads the widget registry (stex.workspace.widgets.v1). @returns {Promise<any>} */
export const getRegistry = () => call('/widgets');
/** Reads a workspace; an unsaved id returns the default at revision 0. @param {string} id @returns {Promise<any>} */
export const getWorkspace = (id) => call(`/${encodeURIComponent(id)}`);
/** Lists retained revisions, newest first. @param {string} id @returns {Promise<{ revisions: Array<{ revision: number }> }>} */
export const getRevisions = (id) => call(`/${encodeURIComponent(id)}/revisions`);
/** Applies an operation batch. @param {string} id @param {object} batch @returns {Promise<{ workspace: any, operation: { operationId: string, revision: number, replayed: boolean } }>} */
export const postOperations = (id, batch) => call(`/${encodeURIComponent(id)}/operations`, { method: 'POST', body: batch });
/** Restores a retained revision. @param {string} id @param {{ operationId: string, revision: number, baseRevision?: number }} body @returns {Promise<{ workspace: any, operation: object }>} */
export const postRestore = (id, body) => call(`/${encodeURIComponent(id)}/restore`, { method: 'POST', body });
