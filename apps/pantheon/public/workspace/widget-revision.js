/**
 * Widget `frige.revision`: the latest change on the focused manuscript piece, with its before and
 * after text, who decided it, Apply for a pending change and Undo for an accepted one.
 *
 * Purpose: compare a change contract's `before` and `source` (Frige's line diff, shared with the
 * Frige workstation), let the author apply a pending change, and undo an accepted one.
 * Ownership: Frige owns contracts, acceptance and the revert. This widget reads
 * `GET /project/contracts?node=` and `GET /contracts/<id>`. Apply and Undo are the author's own
 * clicks, each an explicit Apply (D-038) naming exactly the change on screen (piece, base hash,
 * proposed-text hash): `POST /scopes/<scope>/changes/decide` and `POST /contracts/<id>/revert`.
 * Frige refuses either with `409 REVIEW_REQUIRED` if the change is no longer the one shown, and a
 * standing grant never stands in for these clicks. It publishes `{book, contract, node, status}`
 * as the shared "lastChange" for Igor's context.
 * Security boundary: manuscript text is placed only with textContent in white-space: pre-wrap
 * cells; nothing is parsed as markup.
 * Failure behaviour: loading, empty, unavailable, error and locked-project states are honest;
 * a refused Undo (for example 409 STALE_SOURCE, the text moved on) is shown with its code and
 * nothing is assumed to have been written.
 */
import { el, link, preserveFocus, showState } from './dom.js';
import { changeForNode, decisionText, effectiveProject, frigeBookId, lastChangeOf, latestContractFor } from './model.js';
import { frige } from './frige-api.js';
import { diffRows, collapse, diffHunks, lineEndingsDiffer } from '/frige/line-diff.js';

const MAX_DIFF_ROWS = 600;

/**
 * Plain-language refusal for an Undo.
 * @param {{ code?: string, status?: number }} error
 * @returns {string}
 */
export function undoRefusal(error) {
  if (error.code === 'STALE_SOURCE') return 'Not undone: the text has changed since this change (STALE_SOURCE). Nothing was written.';
  if (error.code === 'NOTHING_TO_REVERT') return 'Not undone: there is nothing left to undo (NOTHING_TO_REVERT).';
  if (error.code === 'REVIEW_REQUIRED') return 'Not undone: this change is no longer the one shown here (REVIEW_REQUIRED). Review it again, then undo.';
  return error.status === 0 || error.status >= 500 ? 'Not undone: Frige is not available right now.' : `Not undone: ${error.code || 'ERROR'}.`;
}

/**
 * Plain-language refusal for an Apply.
 * @param {{ code?: string, status?: number, message?: string }} error
 * @returns {string}
 */
export function applyRefusal(error) {
  if (error.code === 'REVIEW_REQUIRED') return 'Not applied: this change is no longer the one shown here (REVIEW_REQUIRED). Review it again, then apply.';
  if (error.code === 'STALE_SOURCE') return 'Not applied: the text has changed since this change was proposed (STALE_SOURCE). Nothing was written.';
  return error.status === 0 || error.status >= 500 ? 'Not applied: Frige is not available right now.' : `Not applied: ${error.code || 'ERROR'}. Nothing was written.`;
}

/**
 * The explicit Apply a widget sends for one displayed change (D-038).
 * @param {{ id: string }} contract
 * @param {{ nodeId?: string | null, baseHash: string, afterHash: string }} change
 * @returns {{ changeSetId: string, nodeId: string | null, decision: 'accept', expected: Array<{ nodeId: string | null, baseHash: string, afterHash: string }> }}
 */
export const applyBody = (contract, change) => ({
  changeSetId: contract.id, nodeId: change.nodeId ?? null, decision: 'accept',
  expected: [{ nodeId: change.nodeId ?? null, baseHash: change.baseHash, afterHash: change.afterHash }],
});

/**
 * Builds the inert diff list of a change.
 * @param {string} before
 * @param {string} after
 * @returns {HTMLElement}
 */
export function renderDiff(before, after) {
  const rows = diffRows(before, after);
  const hunks = diffHunks(collapse(rows, 2));
  let budget = MAX_DIFF_ROWS;
  const list = el('div', { class: 'ws-diff', role: 'group', 'aria-label': 'Before and after' });
  for (const hunk of hunks) {
    if (hunk.type === 'skip') { list.append(el('p', { class: 'ws-diff__skip' }, `${hunk.count} unchanged ${hunk.count === 1 ? 'line' : 'lines'}`)); continue; }
    if (budget <= 0) break;
    const lines = el('ol', { class: 'ws-diff__rows' });
    for (const row of hunk.rows) {
      if (budget-- <= 0) break;
      const marker = row.type === 'add' ? '+' : row.type === 'del' ? '−' : ' ';
      const label = row.type === 'add' ? 'Added' : row.type === 'del' ? 'Removed' : 'Unchanged';
      lines.append(el('li', { class: 'ws-diff__row', 'data-type': row.type },
        el('span', { class: 'ws-diff__no', 'aria-hidden': 'true' }, String(row.left ?? row.right ?? '')),
        el('span', { class: 'ws-diff__mark', 'aria-label': label }, marker),
        el('span', { class: 'ws-diff__text' }, row.text)));
    }
    list.append(el('p', { class: 'ws-diff__label' }, hunk.label), lines);
  }
  if (!hunks.some((hunk) => hunk.type === 'hunk')) list.append(el('p', { class: 'ws-meta' }, 'The text is the same on every line.'));
  if (budget <= 0) list.append(el('p', { class: 'ws-meta' }, `Showing the first ${MAX_DIFF_ROWS} lines of the difference.`));
  if (lineEndingsDiffer(before, after, rows)) list.append(el('p', { class: 'ws-meta' }, 'Line endings also differ; a line diff cannot show that.'));
  return list;
}

/**
 * Mounts the revision widget.
 * @param {HTMLElement} root  The widget body.
 * @param {object} ctx  Widget context (see main.js).
 * @returns {{ update(next: object): void, destroy(): void }}
 */
export function mountRevision(root, ctx) {
  let current = ctx;
  let destroyed = false;
  let generation = 0;
  let result = '';
  let paintResult = () => {};
  const body = el('div', { class: 'ws-revision' });
  root.replaceChildren(body);

  /** Book and node this instance shows: configured, else the manuscript's focused node. */
  const target = () => {
    const book = frigeBookId(effectiveProject(current.workspace, current.instance));
    const shared = current.shared?.get('node');
    const node = current.instance.config?.node || (shared && shared.book === book ? shared.node : null);
    return { book, node };
  };

  /** Publishes the latest change of a node (or none) for Igor's context. */
  const publish = (book, change) => current.shared?.set('lastChange', change ? { book, ...change } : null);

  /** Draws a loaded change. */
  function draw(book, node, contract) {
    const change = changeForNode(contract, node);
    const status = change.status;
    const undo = el('button', { class: 'ws-button', type: 'button', 'data-action': 'undo', 'data-focus-key': 'undo', disabled: status === 'accepted' ? null : '', 'aria-label': 'Undo this change' }, 'Undo');
    const text = el('p', { class: 'ws-meta ws-revision__result', role: 'status' }, result);
    paintResult = () => { text.textContent = result; };
    // A pending change is applied only by this explicit click on the diff below (D-038).
    const apply = status === 'pending'
      ? el('button', { class: 'ws-button', type: 'button', 'data-action': 'apply', 'data-focus-key': 'apply', 'aria-label': 'Apply this change to the manuscript' }, 'Apply')
      : null;
    apply?.addEventListener('click', async () => {
      apply.disabled = true; result = 'Applying…'; paintResult();
      try {
        const decided = await frige(`/scopes/${encodeURIComponent(contract.scopeId)}/changes/decide`, book, { method: 'POST', body: applyBody(contract, change) });
        const outcome = changeForNode(decided, node);
        if (outcome?.status === 'accepted') result = 'Applied. The manuscript now holds the text shown.';
        else { result = applyRefusal({ code: outcome?.status === 'stale' ? 'STALE_SOURCE' : 'NOT_APPLIED', status: 409 }); apply.disabled = false; }
        paintResult();
        current.shared?.refresh(['manuscript', 'revision', 'proof']);
      } catch (error) { result = applyRefusal(error); apply.disabled = false; paintResult(); }
    });
    undo.addEventListener('click', async () => {
      undo.disabled = true; result = 'Undoing…'; paintResult();
      try {
        // Explicit Apply on the rollback shown here (D-038): this piece, from the accepted text, back to its base.
        const expected = contract.changes.filter((entry) => entry.status === 'accepted' && entry.nodeId === node)
          .map((entry) => ({ nodeId: entry.nodeId ?? null, baseHash: entry.baseHash, afterHash: entry.afterHash }));
        await frige(`/contracts/${encodeURIComponent(contract.id)}/revert`, book, { method: 'POST', body: { nodeId: node, expected } });
        result = 'Undone. The text is back to what it was before this change.';
        current.shared?.refresh(['manuscript', 'revision', 'proof']);
      } catch (error) { result = undoRefusal(error); undo.disabled = false; paintResult(); }
    });
    preserveFocus(body, () => body.replaceChildren(
      el('div', { class: 'ws-revision__head' },
        el('span', { class: 'ws-badge ws-revision__status', 'data-status': status }, status),
        el('span', { class: 'ws-revision__decision' }, decisionText(change))),
      ...(change.summary ? [el('p', { class: 'ws-text' }, String(change.summary))] : []),
      typeof change.before === 'string' && typeof change.source === 'string'
        ? renderDiff(change.before, change.source)
        : el('p', { class: 'ws-state', 'data-state': 'empty', role: 'status' }, 'This change has no text comparison.'),
      el('div', { class: 'ws-revision__actions' }, ...(apply ? [apply] : []), undo), text));
  }

  /** Reports a failure with the right state. */
  function fail(error, book) {
    if (error.code === 'PROJECT_LOCKED') showState(body, 'This project is locked. Unlock it in the Frige workstation to compare changes here.', 'locked-project', el('p', { class: 'ws-meta' }, link(`/frige/?book=${encodeURIComponent(book)}`, 'Open in Frige workstation')));
    else showState(body, error.unavailable ? 'Frige is not available right now.' : `Frige could not provide this change (${error.code}).`, error.unavailable ? 'unavailable' : 'error');
  }

  /** Loads the latest change of the focused node. */
  async function load({ quiet = false } = {}) {
    const { book, node } = target();
    const mine = ++generation;
    if (!book) { publish(null, null); showState(body, 'No Frige project is open.', 'empty'); return; }
    if (!node) { publish(book, null); showState(body, 'Open a section in the manuscript to see its latest change.', 'empty'); return; }
    if (!quiet) showState(body, 'Loading the latest change…', 'loading');
    try {
      const listed = await frige('/project/contracts', book, { query: { node } });
      if (mine !== generation || destroyed) return;
      const latest = latestContractFor(listed, node);
      if (!latest) { publish(book, null); showState(body, 'No change has been proposed for this section yet.', 'empty'); return; }
      const contract = await frige(`/contracts/${encodeURIComponent(latest.id)}`, book);
      if (mine !== generation || destroyed) return;
      if (!changeForNode(contract, node)) { publish(book, null); showState(body, 'No change has been proposed for this section yet.', 'empty'); return; }
      publish(book, lastChangeOf(contract, node));
      draw(book, node, contract);
    } catch (error) {
      if (mine !== generation || destroyed) return;
      publish(book, null);
      fail(error, book);
    }
  }

  const identity = () => { const { book, node } = target(); return `${book}|${node}`; };
  let shown = identity();
  const unsubscribe = [
    current.shared?.subscribe('node', () => { if (identity() !== shown) { shown = identity(); result = ''; load(); } }),
    current.shared?.onRefresh((targets) => { if (targets.includes('revision')) load({ quiet: true }); }),
  ];
  load();
  return {
    update(next) { current = next; if (identity() !== shown) { shown = identity(); result = ''; load(); } },
    destroy() { destroyed = true; generation += 1; for (const stop of unsubscribe) stop?.(); current.shared?.set('lastChange', null); },
  };
}
