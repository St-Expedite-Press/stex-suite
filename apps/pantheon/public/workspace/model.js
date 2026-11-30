/**
 * Workspace page model: DOM-free pure helpers (stex.workspace.v1).
 *
 * Purpose: geometry-to-grid placement, stacked order, operation-batch builders, operation
 * ids and the selection of Igor messages whose operations still need submitting.
 * Ownership: Pantheon presentation. The platform API owns validation; these helpers only
 * build requests and layouts, and clamp what the user can ask for before sending it.
 * Failure behaviour: helpers never throw on well-typed input; malformed records or
 * messages are reported as invalid or skipped, never repaired.
 *
 * @typedef {{ x: number, y: number, w: number, h: number }} Geometry
 * @typedef {{ instance: string, widget: string, version: number, at: Geometry, locked: boolean, config: Record<string, string> }} WidgetInstance
 * @typedef {{ schemaVersion: string, id: string, title: string, project: string | null, revision: number, updatedAt: string, widgets: WidgetInstance[], focus: string | null }} Workspace
 * @typedef {{ op: string, [key: string]: unknown }} Operation
 */

export const GRID_COLUMNS = 12;
export const GRID_ROWS = 48;
export const MAX_HEIGHT = 24;
const OPERATION_ID = /^[A-Za-z0-9_-]{8,96}$/;
const PROJECT_REFERENCE = /^stex:\/\/([a-z][a-z0-9-]*)\/project\/([A-Za-z0-9._-]{1,128})$/;

const isInt = (value) => Number.isInteger(value);

/**
 * Checks the parts of a stex.workspace.v1 record the renderer relies on.
 * @param {unknown} value
 * @returns {value is Workspace}
 */
export function isWorkspace(value) {
  if (!value || typeof value !== 'object' || value.schemaVersion !== 'stex.workspace.v1' || !Array.isArray(value.widgets) || !isInt(value.revision)) return false;
  return value.widgets.every((entry) => entry && typeof entry.instance === 'string' && typeof entry.widget === 'string' && typeof entry.locked === 'boolean'
    && entry.config && typeof entry.config === 'object' && validGeometry(entry.at));
}

/**
 * True for an in-grid geometry of integers.
 * @param {unknown} at
 * @returns {boolean}
 */
export function validGeometry(at) {
  return Boolean(at) && [at.x, at.y, at.w, at.h].every(isInt) && at.x >= 0 && at.y >= 0 && at.w >= 1 && at.h >= 1 && at.x + at.w <= GRID_COLUMNS && at.y + at.h <= GRID_ROWS;
}

/**
 * Converts geometry to CSS grid lines for the wide layout (1-based, span form).
 * @param {Geometry} at
 * @returns {{ column: string, row: string }}
 */
export function gridPlacement(at) {
  return { column: `${at.x + 1} / span ${at.w}`, row: `${at.y + 1} / span ${at.h}` };
}

/**
 * Orders instances for the narrow single-column layout and for DOM/tab order: by y, then x,
 * then instance id so equal positions are deterministic.
 * @param {WidgetInstance[]} widgets
 * @returns {WidgetInstance[]}
 */
export function stackedOrder(widgets) {
  return [...widgets].sort((a, b) => a.at.y - b.at.y || a.at.x - b.at.x || a.instance.localeCompare(b.instance));
}

/**
 * A fresh operation id, `<prefix>-<uuid without dashes>`, matching the contract pattern.
 * @param {string} [prefix]
 * @param {{ randomUUID?: () => string }} [source]  Test seam for the crypto object.
 * @returns {string}
 */
export function newOperationId(prefix = 'ws', source = globalThis.crypto) {
  const random = typeof source?.randomUUID === 'function' ? source.randomUUID() : `${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`;
  return `${prefix}-${random.replaceAll('-', '')}`;
}

/**
 * True when the value matches `stex.workspace.operations.v1` operationId.
 * @param {unknown} value
 * @returns {boolean}
 */
export const isOperationId = (value) => typeof value === 'string' && OPERATION_ID.test(value);

/**
 * Builds a user batch against the revision the user is looking at.
 * @param {Operation[]} operations
 * @param {number} baseRevision
 * @param {string} [operationId]
 * @returns {object} stex.workspace.operations.v1 body.
 */
export function userBatch(operations, baseRevision, operationId = newOperationId('user')) {
  return { schemaVersion: 'stex.workspace.operations.v1', operationId, baseRevision, origin: { kind: 'user' }, operations };
}

/**
 * The operation id for Igor's operations on one assistant message (idempotent per message).
 * @param {string} messageId
 * @returns {string}
 */
export const igorOperationId = (messageId) => `igor-${messageId}`;

/**
 * Builds the batch for an Igor message. It carries no baseRevision, so it applies to the
 * current revision (contract: Igor's batches omit it).
 * @param {{ id: string, workspace: { operations: Operation[], simulated?: boolean } }} message
 * @param {string} conversation
 * @returns {object}
 */
export function igorBatch(message, conversation) {
  return {
    schemaVersion: 'stex.workspace.operations.v1',
    operationId: igorOperationId(message.id),
    origin: { kind: 'igor', conversation, message: message.id, simulated: message.workspace.simulated === true },
    operations: message.workspace.operations,
  };
}

/**
 * Selects completed assistant messages whose workspace operations have not been submitted.
 * A message already in `handled` is never selected, so a poll, re-render or reload within
 * a session never resubmits it.
 * @param {Array<{ id?: string, role?: string, status?: string, workspace?: { operations?: unknown[] } }>} messages
 * @param {{ has(id: string): boolean }} handled  Ids already submitted or given a verdict.
 * @returns {Array<object>}
 */
export function selectSubmissions(messages, handled) {
  return messages.filter((message) => message?.role === 'assistant' && message.status === 'complete' && typeof message.id === 'string'
    && /^[A-Za-z0-9_-]{8,80}$/.test(message.id) && Array.isArray(message.workspace?.operations) && message.workspace.operations.length > 0
    && message.workspace.operations.length <= 8 && !handled.has(message.id));
}

/**
 * Moves an instance by one cell, clamped to the grid.
 * @param {Geometry} at
 * @param {'left' | 'right' | 'up' | 'down'} direction
 * @returns {Geometry}
 */
export function moveBy(at, direction) {
  const next = { ...at };
  if (direction === 'left') next.x = Math.max(0, at.x - 1);
  if (direction === 'right') next.x = Math.min(GRID_COLUMNS - at.w, at.x + 1);
  if (direction === 'up') next.y = Math.max(0, at.y - 1);
  if (direction === 'down') next.y = Math.min(GRID_ROWS - at.h, at.y + 1);
  return next;
}

/**
 * Resizes an instance by one cell (right and bottom edges move), clamped to the grid, the
 * widget's minimum size and the height limit.
 * @param {Geometry} at
 * @param {'wider' | 'narrower' | 'taller' | 'shorter'} direction
 * @param {{ w: number, h: number }} [min]
 * @returns {Geometry}
 */
export function resizeBy(at, direction, min = { w: 1, h: 1 }) {
  const next = { ...at };
  if (direction === 'wider') next.w = Math.min(GRID_COLUMNS - at.x, at.w + 1);
  if (direction === 'narrower') next.w = Math.max(min.w, at.w - 1);
  if (direction === 'taller') next.h = Math.min(MAX_HEIGHT, GRID_ROWS - at.y, at.h + 1);
  if (direction === 'shorter') next.h = Math.max(min.h, at.h - 1);
  return next;
}

/** True when two geometries are equal. */
export const sameGeometry = (a, b) => a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h;

/**
 * Operation builders for the workspace controls. Each returns the operations array of one batch.
 */
export const operations = {
  /** @param {string} studio */ studio: (studio) => [{ op: 'studio', studio }],
  /** @param {string} instance */ close: (instance) => [{ op: 'close', instance }],
  /** @param {string} instance @param {boolean} locked Current state; the batch toggles it. */
  lockToggle: (instance, locked) => [{ op: locked ? 'unlock' : 'lock', instance }],
  /** @param {string} instance @param {Geometry} at */ move: (instance, at) => [{ op: 'move', instance, at: { x: at.x, y: at.y, w: at.w, h: at.h } }],
  /** @param {string | null} project */ project: (project) => [{ op: 'project', project }],
  /** Selecting a project, then arranging the editorial studio, in one atomic batch. @param {string} project */
  projectInEditorial: (project) => [{ op: 'project', project }, { op: 'studio', studio: 'editorial' }],
  /** @param {string} instance @param {Record<string, string>} config */ configure: (instance, config) => [{ op: 'configure', instance, config }],
};

/**
 * Extracts `{ product, id }` from a `stex://<product>/project/<id>` reference.
 * @param {unknown} reference
 * @returns {{ product: string, id: string } | null}
 */
export function parseProjectReference(reference) {
  const match = typeof reference === 'string' ? PROJECT_REFERENCE.exec(reference) : null;
  return match ? { product: match[1], id: match[2] } : null;
}

/**
 * The Frige book id of a project reference, or null for another product or a bad reference.
 * @param {unknown} reference
 * @returns {string | null}
 */
export function frigeBookId(reference) {
  const parsed = parseProjectReference(reference);
  return parsed?.product === 'frige' ? parsed.id : null;
}

/**
 * The `stex://` reference of a listed project: the studio's own `reference` when it is a valid
 * one, otherwise composed from the studio id and project id. Null when neither is valid.
 * @param {{ reference?: string, studio?: string, id?: string }} project
 * @returns {string | null}
 */
export function projectReference(project) {
  if (parseProjectReference(project?.reference)) return project.reference;
  const composed = `stex://${project?.studio}/project/${project?.id}`;
  return parseProjectReference(composed) ? composed : null;
}

/**
 * The project a widget instance uses: its own config, else the workspace's.
 * @param {Workspace} workspace
 * @param {WidgetInstance} instance
 * @returns {string | null}
 */
export const effectiveProject = (workspace, instance) => instance.config?.project || workspace.project || null;

/**
 * Chooses the previous retained revision to restore for Undo.
 * @param {Array<{ revision: number }>} revisions  Newest first, as the platform lists them.
 * @param {number} current  The current revision.
 * @returns {number | null}
 */
export function undoTarget(revisions, current) {
  const previous = revisions.find((entry) => isInt(entry?.revision) && entry.revision < current);
  return previous ? previous.revision : null;
}
