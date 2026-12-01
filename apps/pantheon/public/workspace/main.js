/**
 * Workspace page controller (`/workspace/`): renders the actor's saved workspace "home".
 *
 * Purpose: load the validated stex.workspace.v1 record and widget registry from the platform API
 * (through Pantheon's relay), render registered widgets in a 12-column grid, and apply the user's
 * changes and Igor's operations as validated batches.
 * Ownership: Pantheon presentation. The platform API owns records, validation, revisions and
 * idempotency; engines own the data shown inside widgets.
 * Security boundary: only widgets in the renderer map are mounted, and only from the validated
 * record; DOM is built with createElement/textContent; all requests are same-origin and bounded.
 * Failure behaviour: an unreachable platform shows an honest unavailable state; a stale write
 * refetches and says so; every other refusal shows its error code; nothing is applied locally
 * before the owner accepts it.
 */
import { el, preserveFocus, showState } from './dom.js';
import { getRegistry, getRevisions, getWorkspace, postOperations, postRestore, WorkspaceError } from './api.js';
import { gridPlacement, isOperationId, isWorkspace, moveBy, newOperationId, operations, resizeBy, sameGeometry, stackedOrder, undoTarget, userBatch } from './model.js';
import { buildContext, changeForNode, frigeBookId, lastChangeOf, latestContractFor } from './model.js';
import { frige } from './frige-api.js';
import { createFrigeSession } from './frige-session.js';
import { createStore } from './store.js';
import { mountIgor } from './widget-igor.js';
import { mountManuscript } from './widget-manuscript.js';
import { mountProof } from './widget-proof.js';
import { mountProjects } from './widget-projects.js';
import { mountRevision } from './widget-revision.js';
import { loadAll } from '../projects.js';

const WORKSPACE_ID = 'home';

/** Widget renderer map: registry widget id to `mount(element, ctx) -> { update(ctx), destroy() }`. */
export const renderers = {
  'igor.conversation': mountIgor,
  'projects.navigator': mountProjects,
  'frige.manuscript': mountManuscript,
  'frige.revision': mountRevision,
  'frige.proof': mountProof,
};

const root = document.getElementById('workspace-root');

/**
 * Page-level shared state, explicit keys only: "grant" (active Frige grant state for a book, see
 * frige-session.js), "node" (the manuscript's loaded piece `{book, node, title, hash, source}`) and
 * "lastChange" (the revision widget's latest change `{book, contract, node, status}`). Widgets
 * ask each other to reload with shared.refresh(['manuscript' | 'revision' | 'proof']).
 */
const shared = createStore();
const frigeSession = createFrigeSession(shared);
/** Projects for the context envelope, loaded once on first use from the same loader as the navigator. */
let projectsPromise = null;
const loadProjects = () => { projectsPromise ||= loadAll().then((data) => data.projects || []).catch(() => { projectsPromise = null; return []; }); return projectsPromise; };

/** Resolves when the grant state for a book is no longer loading (at most 3 s, so a slow Frige never blocks a message). */
function grantSettled(book) {
  const done = () => { const grant = shared.get('grant'); return grant?.book === book && grant.status !== 'loading'; };
  if (done()) return Promise.resolve();
  return new Promise((resolve) => {
    const stop = shared.subscribe('grant', () => { if (done()) { stop(); clearTimeout(timer); resolve(); } });
    const timer = setTimeout(() => { stop(); resolve(); }, 3_000);
  });
}

/**
 * Assembles the context envelope for an Igor turn from owner responses on this page only.
 * @returns {Promise<{ envelope: object, passageOmitted: 'too-long' | 'too-large' | null }>}
 */
async function context() {
  const projects = await loadProjects();
  const book = frigeBookId(state.workspace.project);
  if (book) { frigeSession.ensure(book); await grantSettled(book); }
  const node = shared.get('node');
  return buildContext({ workspace: state.workspace, projects, grantState: shared.get('grant'), node, lastChange: await latestChange(book, node) });
}

/**
 * The focused node's latest change, read from Frige (the owner) when the turn is sent, so Igor can
 * compare or undo it whatever widgets are mounted. The live M3 acceptance found that a studio
 * without the revision widget left Igor no change to undo. Falls back to the revision widget's
 * copy only if Frige cannot answer; a failure omits the field rather than guessing.
 * @param {string | null} book  Frige book id of the workspace project.
 * @param {{ book?: string, node?: string } | null} node  The manuscript widget's loaded node.
 * @returns {Promise<object | null>} `{book, contract, node, status}` or null.
 */
async function latestChange(book, node) {
  if (!book || !node?.node || node.book !== book) return null;
  try {
    const latest = latestContractFor(await frige('/project/contracts', book, { query: { node: node.node }, timeout: 5_000 }), node.node);
    if (!latest) return null;
    const contract = await frige(`/contracts/${encodeURIComponent(latest.id)}`, book, { timeout: 5_000 });
    const change = changeForNode(contract, node.node) ? lastChangeOf(contract, node.node) : null;
    return change ? { book, ...change } : null;
  } catch {
    const published = shared.get('lastChange');
    return published && published.book === book && published.node === node.node ? published : null;
  }
}

/** Page state. */
const state = { workspace: null, registry: null, undoRevision: null, notice: '' };
/** Mounted widgets by instance id. */
const mounted = new Map();
let grid = null;
let noticeNode = null;
let undoButton = null;
let studioSelect = null;
let chain = Promise.resolve();

/** Runs tasks one at a time so every batch sees the revision the previous one produced. */
function enqueue(task) {
  const run = chain.then(task);
  chain = run.catch(() => {});
  return run;
}

/** Shows a short notice in the live region. */
function notify(text) {
  state.notice = text;
  if (noticeNode) noticeNode.textContent = text;
}

/** Describes a failure for the notice. */
const describe = (error) => (error.unavailable ? `The workspace service is not available (${error.code}).` : `Not applied: ${error.code}${error.message ? ` — ${error.message}` : ''}`);

/** Registry entry for a widget id, or null. */
const registered = (id) => state.registry?.widgets.find((widget) => widget.id === id) || null;

/** Refreshes which retained revision Undo would restore. */
async function refreshRevisions() {
  try {
    const { revisions } = await getRevisions(WORKSPACE_ID);
    state.undoRevision = Array.isArray(revisions) ? undoTarget(revisions, state.workspace.revision) : null;
  } catch { state.undoRevision = null; }
  if (undoButton) undoButton.disabled = state.undoRevision === null;
}

/** Takes a workspace from the owner, validates it, and renders. */
function adoptWorkspace(workspace) {
  if (!isWorkspace(workspace)) throw new WorkspaceError(502, 'WORKSPACE_INVALID', 'The platform returned an invalid workspace.');
  state.workspace = workspace;
  render();
}

/**
 * Submits a user batch against the current revision.
 * @param {object[]} ops  Operations.
 * @returns {Promise<{ ok: boolean, code?: string }>}
 */
function submit(ops) {
  return enqueue(async () => {
    try {
      const result = await postOperations(WORKSPACE_ID, userBatch(ops, state.workspace.revision));
      adoptWorkspace(result.workspace);
      notify('');
      await refreshRevisions();
      return { ok: true };
    } catch (error) {
      if (!(error instanceof WorkspaceError)) { notify('The workspace could not be updated.'); return { ok: false, code: 'ERROR' }; }
      if (error.code === 'WORKSPACE_STALE') {
        try { adoptWorkspace(await getWorkspace(WORKSPACE_ID)); await refreshRevisions(); } catch { /* the notice below still tells the truth */ }
        notify('The workspace changed since you loaded it, so your change was not applied. Review it and try again.');
      } else notify(describe(error));
      return { ok: false, code: error.code, unavailable: error.unavailable };
    }
  });
}

/**
 * Submits an Igor batch (no baseRevision). An idempotent replay returns the first answer's
 * snapshot, which may predate later changes, so it is never rendered.
 * @param {object} batch  From igorBatch().
 * @returns {Promise<{ ok: boolean, code?: string, replayed?: boolean, unavailable?: boolean }>}
 */
function submitIgor(batch) {
  return enqueue(async () => {
    try {
      const result = await postOperations(WORKSPACE_ID, batch);
      const replayed = result.operation?.replayed === true;
      if (!replayed) { adoptWorkspace(result.workspace); await refreshRevisions(); }
      return { ok: true, replayed };
    } catch (error) {
      if (!(error instanceof WorkspaceError)) return { ok: false, code: 'ERROR' };
      return { ok: false, code: error.code, unavailable: error.unavailable };
    }
  });
}

/** Restores the previous retained revision (Undo). */
function undo() {
  return enqueue(async () => {
    if (state.undoRevision === null) return;
    const operationId = newOperationId('undo');
    if (!isOperationId(operationId)) return;
    try {
      const result = await postRestore(WORKSPACE_ID, { operationId, revision: state.undoRevision, baseRevision: state.workspace.revision });
      adoptWorkspace(result.workspace);
      notify('Restored the previous arrangement.');
      await refreshRevisions();
    } catch (error) {
      if (error instanceof WorkspaceError && error.code === 'WORKSPACE_STALE') {
        try { adoptWorkspace(await getWorkspace(WORKSPACE_ID)); await refreshRevisions(); } catch { /* keep the notice */ }
        notify('The workspace changed since you loaded it, so Undo was not applied. Try again.');
      } else notify(error instanceof WorkspaceError ? describe(error) : 'Undo could not be applied.');
    }
  });
}

/** Builds a labelled control button that keeps its place through re-renders. */
function control(instance, key, label, accessible, onClick, disabled = false) {
  const button = el('button', { class: 'ws-button ws-button--quiet', type: 'button', 'aria-label': accessible, 'data-focus-key': `${instance}:${key}`, disabled: disabled ? '' : null }, label);
  button.addEventListener('click', onClick);
  return button;
}

/** Builds the arrange toolbar of one widget from its current record. */
function toolbar(entry, title) {
  const { instance, at, locked } = entry;
  const min = registered(entry.widget)?.size?.min || { w: 1, h: 1 };
  /** One move or resize button. */
  const step = (key, label, accessible, next) => control(instance, key, label, accessible, () => submit(operations.move(instance, next)), locked || sameGeometry(at, next));
  const move = (direction, label) => step(direction, `Move ${label}`, `Move ${title} ${label}`, moveBy(at, direction));
  const size = (direction, label) => step(direction, label, `Make ${title} ${label.toLowerCase()}`, resizeBy(at, direction, min));
  return [
    move('left', 'left'), move('right', 'right'), move('up', 'up'), move('down', 'down'),
    size('wider', 'Wider'), size('narrower', 'Narrower'), size('taller', 'Taller'), size('shorter', 'Shorter'),
    control(instance, 'lock', locked ? 'Unlock' : 'Lock', `${locked ? 'Unlock' : 'Lock'} ${title}`, () => submit(operations.lockToggle(instance, locked))),
    control(instance, 'close', 'Close', `Close ${title}`, () => submit(operations.close(instance)), locked),
  ];
}

/** Creates the persistent frame of one widget instance and mounts its renderer. */
function mountInstance(entry) {
  const id = `ws-title-${entry.instance}`;
  const definition = registered(entry.widget);
  const mount = definition ? renderers[entry.widget] : null;
  const title = el('h2', { class: 'ws-widget__title', id }, definition?.title || entry.widget);
  const badge = el('span', { class: 'ws-badge', hidden: '' }, 'Focus');
  const lockMark = el('span', { class: 'ws-badge', hidden: '' }, 'Locked');
  const toggle = el('button', { class: 'ws-button ws-button--quiet', type: 'button', 'aria-expanded': 'false', 'data-focus-key': `${entry.instance}:arrange` }, 'Arrange');
  const bar = el('div', { class: 'ws-toolbar', role: 'group', hidden: '' });
  const toolbarId = `ws-tools-${entry.instance}`;
  bar.id = toolbarId;
  toggle.setAttribute('aria-controls', toolbarId);
  const body = el('div', { class: 'ws-widget__body' });
  const frame = el('section', { class: 'ws-widget', 'aria-labelledby': id, 'data-widget': entry.widget }, el('header', { class: 'ws-widget__head' }, title, badge, lockMark, toggle), bar, body);
  const record = { widget: entry.widget, frame, title, badge, lockMark, toggle, bar, body, handle: null, open: false };
  toggle.addEventListener('click', () => { record.open = !record.open; toggle.setAttribute('aria-expanded', String(record.open)); bar.hidden = !record.open; });
  if (mount) record.handle = mount(body, contextFor(entry));
  else showState(body, `Unsupported widget: ${entry.widget}. It is in the saved workspace but this page cannot render it.`, 'unsupported');
  return record;
}

/** The context handed to a widget for one instance. */
function contextFor(entry) {
  return { instance: entry, workspace: state.workspace, project: entry.config?.project || state.workspace.project || null, submit, submitIgor, shared, frige: frigeSession, context };
}

/** Reconciles the grid with the current workspace. */
function render() {
  if (!grid) return;
  preserveFocus(root, () => {
    const { workspace } = state;
    const live = new Map(workspace.widgets.map((entry) => [entry.instance, entry]));
    for (const [instance, record] of mounted) {
      if (!live.has(instance) || live.get(instance).widget !== record.widget) { record.handle?.destroy(); record.frame.remove(); mounted.delete(instance); }
    }
    const ordered = stackedOrder(workspace.widgets);
    ordered.forEach((entry, index) => {
      const record = mounted.get(entry.instance) || (() => { const created = mountInstance(entry); mounted.set(entry.instance, created); return created; })();
      const place = gridPlacement(entry.at);
      record.frame.style.setProperty('--ws-column', place.column);
      record.frame.style.setProperty('--ws-row', place.row);
      record.frame.style.setProperty('--ws-h', String(entry.at.h));
      record.frame.dataset.focused = workspace.focus === entry.instance ? 'true' : 'false';
      record.frame.dataset.locked = entry.locked ? 'true' : 'false';
      record.badge.hidden = workspace.focus !== entry.instance;
      record.lockMark.hidden = !entry.locked;
      record.bar.replaceChildren(...toolbar(entry, record.title.textContent));
      record.handle?.update(contextFor(entry));
      if (grid.children[index] !== record.frame) grid.insertBefore(record.frame, grid.children[index] || null);
    });
    grid.dataset.empty = ordered.length ? 'false' : 'true';
    emptyNode.hidden = ordered.length > 0;
  });
  if (studioSelect) {
    studioSelect.disabled = false;
    // The owner retitles a workspace after the studio it arranged, so the picker follows the record.
    const current = state.registry?.studios.find((studio) => studio.title === state.workspace.title);
    if (current && document.activeElement !== studioSelect) studioSelect.value = current.id;
  }
}

let emptyNode = null;

/** Builds the page chrome once the first workspace has loaded. */
function build() {
  studioSelect = el('select', { class: 'ws-select', id: 'ws-studio' }, ...state.registry.studios.map((studio) => el('option', { value: studio.id }, studio.title)));
  const apply = el('button', { class: 'stex-button stex-button--secondary', type: 'button' }, 'Arrange studio');
  apply.addEventListener('click', () => submit(operations.studio(studioSelect.value)));
  undoButton = el('button', { class: 'stex-button stex-button--secondary', type: 'button', disabled: '' }, 'Undo last change');
  undoButton.addEventListener('click', undo);
  noticeNode = el('p', { class: 'ws-notice', role: 'status', 'aria-live': 'polite' }, state.notice);
  grid = el('div', { class: 'ws-grid' });
  emptyNode = el('p', { class: 'ws-state', 'data-state': 'empty', role: 'status', hidden: '' }, 'No widgets are open. Choose a studio to arrange the workspace.');
  root.replaceChildren(
    el('div', { class: 'ws-controls' }, el('label', { for: 'ws-studio' }, 'Studio'), studioSelect, apply, undoButton),
    noticeNode, emptyNode, grid);
}

/** Loads everything and renders, or shows the honest failure state. */
async function start() {
  showState(root, 'Loading workspace…', 'loading');
  try {
    const [registry, workspace] = await Promise.all([getRegistry(), getWorkspace(WORKSPACE_ID)]);
    if (registry?.schemaVersion !== 'stex.workspace.widgets.v1' || !Array.isArray(registry.widgets) || !Array.isArray(registry.studios)) throw new WorkspaceError(502, 'WORKSPACE_INVALID', 'The platform returned an invalid widget registry.');
    state.registry = registry;
    build();
    adoptWorkspace(workspace);
    await refreshRevisions();
  } catch (error) {
    if (error instanceof WorkspaceError && error.unavailable) showState(root, 'The workspace service is not available right now. Nothing was changed; reload to try again.', 'unavailable');
    else showState(root, `The workspace could not be loaded${error instanceof WorkspaceError ? ` (${error.code})` : ''}.`, 'error');
  }
}

if (root) start();
