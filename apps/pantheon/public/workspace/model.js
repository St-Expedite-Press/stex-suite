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

// ---------------------------------------------------------------------------------------------
// Milestone 3: Frige grant, context envelope, revision/proof state and Igor's Frige operations.
// Every helper is DOM-free and builds requests or view states from owner responses only.
// ---------------------------------------------------------------------------------------------

export const MAX_PASSAGE_CHARS = 12_000;
export const MAX_ENVELOPE_BYTES = 24 * 1024;
const NODE_ID = /^[a-z][a-z0-9-]{5,80}$/;
const HASH = /^[a-f0-9]{64}$/;
const CONTRACT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const GRANT_ID = /^grant_[A-Za-z0-9_-]{8,40}$/;
const CHANGE_STATUSES = ['accepted', 'pending', 'rejected', 'reverted', 'stale', 'superseded'];
const MESSAGE_ID = /^[A-Za-z0-9_-]{8,80}$/;
const SLUG_ID = /^[A-Za-z0-9_-]{1,64}$/;

/**
 * The active grant of a book: the newest one that is not revoked and has a valid id.
 * @param {unknown} grants  Frige's list, newest first.
 * @returns {{ id: string, operations: string[], createdAt?: string } | null}
 */
export function activeGrant(grants) {
  if (!Array.isArray(grants)) return null;
  return grants.find((grant) => grant && grant.revokedAt === null && GRANT_ID.test(String(grant.id)) && Array.isArray(grant.operations)) || null;
}

/** True when a grant lists the operation. @param {{ operations?: string[] } | null} grant @param {string} operation */
export const grantAllows = (grant, operation) => Boolean(grant) && Array.isArray(grant.operations) && grant.operations.includes(operation);

/**
 * The capabilities the page can honestly claim: compose always; proof for any Frige project;
 * read and revise only from an active grant that belongs to that project's book.
 * @param {string | null} project  Workspace project reference.
 * @param {{ book?: string, grant?: object | null } | null} grantState  Shared grant state.
 * @returns {string[]}
 */
export function deriveCapabilities(project, grantState) {
  const capabilities = ['workspace.compose'];
  const book = frigeBookId(project);
  if (!book) return capabilities;
  capabilities.push('frige.proof');
  if (grantState?.book === book && grantState.grant) {
    if (grantAllows(grantState.grant, 'read-source')) capabilities.push('frige.read');
    if (grantAllows(grantState.grant, 'revise-source')) capabilities.push('frige.revise');
  }
  return capabilities;
}

/**
 * The passage section of the envelope, or why it is absent. Source is never truncated: a piece
 * longer than the limit is omitted whole, so Igor can never revise text it was only half shown.
 * @param {string | null} project @param {{ book?: string, grant?: object | null } | null} grantState
 * @param {{ book?: string, node?: string, title?: string, hash?: string, source?: string } | null} node  Loaded node.
 * @returns {{ passage: object | null, omitted: 'too-long' | null }}
 */
export function passageFor(project, grantState, node) {
  const book = frigeBookId(project);
  const grant = grantState?.grant;
  if (!book || grantState?.book !== book || !grantAllows(grant, 'read-source') || !node || node.book !== book) return { passage: null, omitted: null };
  if (!NODE_ID.test(String(node.node)) || !HASH.test(String(node.hash)) || typeof node.source !== 'string' || !GRANT_ID.test(String(grant.id))) return { passage: null, omitted: null };
  if (node.source.length > MAX_PASSAGE_CHARS) return { passage: null, omitted: 'too-long' };
  return { passage: { project, node: node.node, title: String(node.title || '').slice(0, 200), hash: node.hash, source: node.source, grant: grant.id }, omitted: null };
}

/**
 * Converts a listed project to an envelope entry, or null when it does not fit the schema.
 * @param {{ reference?: string, studio?: string, id?: string, title?: string, kind?: string }} project
 * @returns {{ reference: string, title: string, kind: string } | null}
 */
export function envelopeProject(project) {
  const reference = projectReference(project);
  const title = String(project?.title || '').trim().slice(0, 200);
  if (!reference || !title) return null;
  return { reference, title, kind: /^[a-z][a-z-]{0,31}$/.test(String(project.kind)) ? project.kind : 'project' };
}

/**
 * The most recent change of a node as the envelope reports it, or null.
 * @param {{ contract?: string, node?: string, status?: string } | null} change
 */
export function envelopeChange(change) {
  if (!change || !CONTRACT_ID.test(String(change.contract)) || !NODE_ID.test(String(change.node)) || !CHANGE_STATUSES.includes(change.status)) return null;
  return { contract: change.contract, node: change.node, status: change.status };
}

const ATTACHMENT_ID = /^[a-f0-9]{16}$/;
export const MAX_ATTACHMENTS = 10;
export const MAX_OUTLINE_ENTRIES = 200;

/**
 * Converted uploads for the envelope's `attachments` (D-036), reduced to exactly the schema's
 * shape: at most ten uploads, each with at most 200 outline entries of 1 to 160 characters. Anything
 * that does not fit is left out, never repaired.
 * @param {unknown} list  Frige's outlines (`{ id, name, chars, outline }`).
 * @returns {Array<{ id: string, name: string, chars: number, outline: Array<{ text: string, offset: number }> }>}
 */
export function envelopeAttachments(list) {
  if (!Array.isArray(list)) return [];
  const result = [];
  for (const entry of list) {
    if (!entry || !ATTACHMENT_ID.test(String(entry.id)) || typeof entry.name !== 'string' || !entry.name || !Number.isInteger(entry.chars) || entry.chars < 0 || !Array.isArray(entry.outline)) continue;
    const outline = entry.outline.filter((line) => line && typeof line.text === 'string' && line.text.length >= 1 && line.text.length <= 160 && Number.isInteger(line.offset) && line.offset >= 0)
      .slice(0, MAX_OUTLINE_ENTRIES).map(({ text, offset }) => ({ text, offset }));
    result.push({ id: entry.id, name: entry.name.slice(0, 200), chars: entry.chars, outline });
    if (result.length === MAX_ATTACHMENTS) break;
  }
  return result;
}

/**
 * The outlines of the book's uploads that the author approved as context, read from Frige (the owner):
 * its list of uploads, then each approved, converted upload's outline. A failure leaves an upload out,
 * so the envelope never claims an outline it could not read.
 * @param {string | null} book  Frige book id.
 * @param {(path: string, book: string, options?: object) => Promise<any>} frigeFn  Frige client (same-origin).
 * @returns {Promise<Array<object>>} Entries for {@link envelopeAttachments}.
 */
export async function attachmentsFromOwner(book, frigeFn) {
  if (!book) return [];
  let listed;
  try { listed = await frigeFn('/project/attachments', book, { timeout: 5_000 }); } catch { return []; }
  if (!Array.isArray(listed)) return [];
  const approved = listed.filter((entry) => entry && entry.contextState === 'approved' && typeof entry.approvalHash === 'string' && entry.extraction && ATTACHMENT_ID.test(String(entry.id))).slice(0, MAX_ATTACHMENTS);
  const outlines = await Promise.all(approved.map((entry) => frigeFn('/project/attachments/' + entry.id + '/outline', book, { timeout: 5_000 }).catch(() => null)));
  return outlines.filter(Boolean);
}

/**
 * Assembles `stex.workspace.context.v1` from owner responses already on the page. Nothing is
 * fetched or invented: an absent grant, node or change simply leaves its section out. When the
 * result would exceed Igor's 24 KiB limit the passage is dropped first, then the upload outlines
 * (halved until they fit, then removed), then projects.
 * @param {{ workspace: Workspace, projects?: object[], grantState?: object | null, node?: object | null, lastChange?: object | null }} input
 * @returns {{ envelope: object, passageOmitted: 'too-long' | 'too-large' | null }}
 */
export function buildContext({ workspace, projects = [], grantState = null, node = null, lastChange = null, attachments = [] }) {
  const title = String(workspace.title || '').trim().slice(0, 80) || 'Workspace';
  const envelope = {
    schemaVersion: 'stex.workspace.context.v1',
    workspace: {
      id: workspace.id, revision: workspace.revision, title, project: workspace.project ?? null, focus: workspace.focus ?? null,
      widgets: workspace.widgets.slice(0, 12).map((entry) => ({ instance: entry.instance, widget: entry.widget, config: entry.config })),
    },
    projects: projects.map(envelopeProject).filter(Boolean).slice(0, 20),
    capabilities: deriveCapabilities(workspace.project ?? null, grantState),
  };
  const { passage, omitted } = passageFor(workspace.project ?? null, grantState, node);
  let passageOmitted = omitted;
  if (passage) envelope.passage = passage;
  const change = envelopeChange(lastChange);
  if (change && frigeBookId(workspace.project ?? null)) envelope.lastChange = change;
  const outlines = frigeBookId(workspace.project ?? null) ? envelopeAttachments(attachments) : [];
  if (outlines.length) envelope.attachments = outlines;
  const size = () => new TextEncoder().encode(JSON.stringify(envelope)).length;
  if (envelope.passage && size() > MAX_ENVELOPE_BYTES) { delete envelope.passage; passageOmitted = 'too-large'; }
  while (envelope.attachments && size() > MAX_ENVELOPE_BYTES) {
    for (const entry of envelope.attachments) entry.outline = entry.outline.slice(0, Math.floor(entry.outline.length / 2));
    if (envelope.attachments.every((entry) => !entry.outline.length)) delete envelope.attachments;
  }
  while (size() > MAX_ENVELOPE_BYTES && envelope.projects.length) envelope.projects.pop();
  return { envelope, passageOmitted };
}

/**
 * The change of a node inside a contract (summary or full).
 * @param {{ changes?: Array<{ nodeId?: string, status?: string }> }} contract @param {string} node
 * @returns {object | null}
 */
export function changeForNode(contract, node) {
  return Array.isArray(contract?.changes) ? contract.changes.find((change) => change?.nodeId === node && (change.kind || 'replace-node-source') === 'replace-node-source') || null : null;
}

/**
 * Picks the latest contract that changed a node from Frige's list (newest first).
 * @param {unknown} list  Array of summaries, or `{ contracts }`. @param {string} node
 * @returns {{ id: string } | null}
 */
export function latestContractFor(list, node) {
  const items = Array.isArray(list) ? list : Array.isArray(list?.contracts) ? list.contracts : [];
  return items.find((item) => item && typeof item.id === 'string' && CONTRACT_ID.test(item.id) && changeForNode(item, node)) || null;
}

/**
 * Who decided a change, in the author's words.
 * @param {{ status?: string, decidedBy?: { via?: string } | null }} change
 * @returns {string}
 */
export function decisionText(change) {
  // A grant decided changes only before D-038; since then every acceptance and undo is the author's Apply.
  const grant = change?.decidedBy?.via === 'grant';
  if (change?.status === 'accepted') return grant ? 'Applied by Igor under your grant' : 'Accepted by you';
  if (change?.status === 'reverted') return change?.revertedBy?.via === 'author' || !grant ? 'Undone by you' : 'Undone by Igor under your grant';
  if (change?.status === 'pending') return 'Waiting for your review: Apply writes it';
  if (change?.status === 'rejected') return 'Declined';
  if (change?.status === 'stale') return 'Not applied: the text changed after it was proposed';
  if (change?.status === 'superseded') return 'Replaced by a newer proposal';
  return change?.status ? String(change.status) : '';
}

/**
 * The `{contract, node, status}` fact of a contract for the shared state, or null.
 * @param {{ contract?: string, id?: string, changes?: object[] }} contract @param {string} node
 */
export function lastChangeOf(contract, node) {
  const change = changeForNode(contract, node);
  return change ? envelopeChange({ contract: contract.id, node, status: change.status }) : null;
}

/**
 * The focused node's latest change, read from Frige (the owner) when a turn is sent, so Igor can
 * compare or undo it whatever widgets are mounted. The live M3 acceptance found that a studio
 * without the revision widget left Igor no change to undo. Falls back to the revision widget's
 * published copy only when Frige cannot answer, and only for the same book and node; otherwise null.
 * @param {string | null} book  Frige book id of the workspace project.
 * @param {{ book?: string, node?: string } | null} node  The manuscript widget's loaded node.
 * @param {(path: string, book: string, options?: object) => Promise<any>} frigeFn  Frige client (same-origin).
 * @param {{ book?: string, node?: string } | null} [published]  The revision widget's copy, if any.
 * @returns {Promise<object | null>} `{book, contract, node, status}` or null.
 */
export async function latestChangeFromOwner(book, node, frigeFn, published = null) {
  if (!book || !node?.node || node.book !== book) return null;
  try {
    const latest = latestContractFor(await frigeFn('/project/contracts', book, { query: { node: node.node }, timeout: 5_000 }), node.node);
    if (!latest) return null;
    const contract = await frigeFn(`/contracts/${encodeURIComponent(latest.id)}`, book, { timeout: 5_000 });
    const change = lastChangeOf(contract, node.node);
    return change ? { book, ...change } : null;
  } catch {
    return published && published.book === book && published.node === node.node ? published : null;
  }
}

/**
 * Whether the shown build is current for the focused node.
 * @param {Record<string, string> | null} hashes  Hashes the build typeset (see buildHashes).
 * @param {{ node?: string, hash?: string } | null} node  The focused loaded node.
 * A proof that no longer matches the current text is Historical, never current (D-038).
 * @returns {'none' | 'unknown' | 'current' | 'historical' | 'not-included'}
 */
export function proofState(hashes, node) {
  if (!hashes) return 'none';
  if (!node?.node || !node.hash) return 'unknown';
  if (!(node.node in hashes)) return 'not-included';
  return hashes[node.node] === node.hash ? 'current' : 'historical';
}

/** The source hashes of a build record, wherever Frige put them. @param {any} build @returns {Record<string, string> | null} */
export function buildHashes(build) {
  const found = build?.sourceHashes || build?.pageMap?.sourceHashes || build?.lastSuccessful?.sourceHashes || build?.lastSuccessful?.pageMap?.sourceHashes;
  return found && typeof found === 'object' ? found : null;
}

/** The operation id of Igor's Frige operations on one message. @param {string} messageId @returns {string} */
export const frigeOperationId = (messageId) => `igor-f-${messageId}`;

/**
 * Builds the `stex.frige.operations.v1` batch for an Igor message.
 * @param {{ id: string, frige: { operations: object[], simulated?: boolean } }} message @param {string | null} conversation
 * @returns {object}
 */
export function frigeBatch(message, conversation) {
  const origin = { kind: 'igor', ...((typeof conversation === 'string' && SLUG_ID.test(conversation)) ? { conversation } : {}), ...(SLUG_ID.test(message.id) ? { message: message.id } : {}), simulated: message.frige.simulated === true };
  return { schemaVersion: 'stex.frige.operations.v1', operationId: frigeOperationId(message.id), origin, operations: message.frige.operations };
}

/**
 * Completed assistant messages whose Frige operations are not yet handled (1 to 4 operations).
 * @param {Array<object>} messages @param {{ has(id: string): boolean }} handled
 * @returns {Array<object>}
 */
export function selectFrigeSubmissions(messages, handled) {
  return messages.filter((message) => message?.role === 'assistant' && message.status === 'complete' && typeof message.id === 'string' && MESSAGE_ID.test(message.id)
    && Array.isArray(message.frige?.operations) && message.frige.operations.length > 0 && message.frige.operations.length <= 4 && !handled.has(message.id));
}

/**
 * One result line for the author.
 * @param {{ op?: string, status?: string, code?: string }} result
 * @returns {{ state: string, text: string }}
 */
export function describeFrigeResult(result) {
  const name = { revise: 'Revision', proof: 'Proof', revert: 'Undo', import: 'Import', design: 'Book design' }[result?.op] || 'Operation';
  // An import says how many pieces it adds (D-036).
  const pieces = result?.op === 'import' && Number.isInteger(result.pieces) ? ` ${result.pieces} piece${result.pieces === 1 ? '' : 's'}` : '';
  switch (result?.status) {
    case 'accepted': return { state: 'accepted', text: result?.op === 'import' ? `${name}: added${pieces || ' pieces'} to the book` : `${name}: accepted` };
    // Since D-038 nothing Igor sends is applied: the author applies (or undoes) in the revision view.
    case 'pending': return { state: 'pending', text: result?.op === 'design' ? `${name}: waiting for your Apply here` : `${name}: waiting for your Apply in the revision view${pieces ? ` (${pieces.trim()})` : ''}` };
    case 'built': return { state: 'built', text: `${name}: built` };
    case 'reverted': return { state: 'reverted', text: `${name}: reverted` };
    case 'refused': return { state: 'refused', text: `${name}: refused ${result.code || 'UNKNOWN'}` };
    case 'skipped': return { state: 'skipped', text: `${name}: skipped (an earlier operation was refused)` };
    default: return { state: 'unknown', text: `${name}: ${result?.status || 'no result'}` };
  }
}

/** True when a Frige batch changed what the other widgets show. @param {Array<{ status?: string }>} results */
export const frigeResultsChanged = (results) => Array.isArray(results) && results.some((result) => ['accepted', 'pending', 'built', 'reverted'].includes(result?.status));

/** Plain names for the book settings a design proposal may change (D-039). */
export const DESIGN_SETTING_NAMES = Object.freeze({
  trimSize: 'Trim', margins: 'Margins', bodyFont: 'Body font', fontSize: 'Body size', leading: 'Leading',
  runningHeads: 'Running heads', folios: 'Page numbers', rectoOpeners: 'Openers on a recto', headTitle: 'Verso running head',
  movementOpening: 'Section openings',
});

/**
 * A book setting's value in words, for a design proposal shown in the conversation.
 * @param {string} key
 * @param {unknown} value
 * @returns {string}
 */
export function designSettingText(key, value) {
  if (!Object.hasOwn(DESIGN_SETTING_NAMES, key)) return typeof value === 'string' ? value : JSON.stringify(value ?? null);
  if (key === 'movementOpening') return value === 'title-recto-epigraph-verso' ? 'title alone on a recto, epigraph on the facing verso' : 'like any piece';
  if (key === 'margins' && value && typeof value === 'object') return ['top', 'bottom', 'inner', 'outer'].filter((side) => value[side]).map((side) => `${side} ${value[side]}`).join(' · ');
  if (typeof value === 'boolean') return value ? 'on' : 'off';
  if (value === undefined || value === null || value === '') return key === 'headTitle' ? 'the book title' : 'not set';
  return String(value);
}

/**
 * The explicit Apply a pending design proposal sends from the conversation (D-038): its contract and the
 * two profile hashes the author was shown.
 * @param {{ contract: string, baseHash: string, afterHash: string }} result
 * @returns {{ changeSetId: string, nodeId: null, decision: 'accept', expected: Array<{ nodeId: null, baseHash: string, afterHash: string }> }}
 */
export const designApplyBody = (result) => ({ changeSetId: result.contract, nodeId: null, decision: 'accept', expected: [{ nodeId: null, baseHash: result.baseHash, afterHash: result.afterHash }] });

/**
 * The bound rollback of an applied design proposal (D-038).
 * @param {{ baseHash: string, afterHash: string }} result
 * @returns {{ expected: Array<{ nodeId: null, baseHash: string, afterHash: string }> }}
 */
export const designUndoBody = (result) => ({ expected: [{ nodeId: null, baseHash: result.baseHash, afterHash: result.afterHash }] });
