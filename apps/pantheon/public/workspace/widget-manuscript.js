/**
 * Widget `frige.manuscript`: a read-only view of one Frige book node.
 *
 * Purpose: show a compact section list and the selected node's source exactly as Frige holds it,
 * publish the loaded node to the page's shared state, and offer the author's explicit control to
 * let Igor read and revise the book (Frige's standing grant, D-034).
 * Ownership: Frige owns the text and the grant; this widget reads text through the versioned
 * publishing API (`/frige/api/stex/publishing/v1`, `?book=<id>`) and never writes it. Grant
 * changes happen only on the author's click, through the page's Frige session. The workspace
 * stores only the project reference and node id.
 * Security boundary: text is placed with textContent in a `white-space: pre-wrap` element, so
 * lineation, stanza breaks and indentation are preserved byte for byte and nothing is parsed.
 * Failure behaviour: a book that needs unlocking shows the `locked-project` state with a link to
 * the Frige workstation (where the unlock happens); other failures show unavailable or error.
 */
import { el, link, preserveFocus, showState } from './dom.js';
import { effectiveProject, frigeBookId, operations } from './model.js';
import { frige } from './frige-api.js';

const MAX_SECTIONS = 300;

/**
 * Reads one Frige JSON resource (errors carry `status` and `code`).
 * @param {string} path  Path below the publishing prefix, without query.
 * @param {string} book  Book id.
 * @returns {Promise<any>}
 */
const read = (path, book) => frige(path, book);

/**
 * Mounts the manuscript widget.
 * @param {HTMLElement} root  The widget body.
 * @param {object} ctx  Widget context (see main.js).
 * @returns {{ update(next: object): void, destroy(): void }}
 */
export function mountManuscript(root, ctx) {
  let current = ctx;
  let destroyed = false;
  let generation = 0;
  let loadedBook = null;
  let graph = null;
  let loadedNode = null;
  const grantBox = el('div', { class: 'ws-grant', 'data-state': 'none', hidden: '' });
  const body = el('div', { class: 'ws-manuscript' });
  root.replaceChildren(el('div', { class: 'ws-manuscript-frame' }, grantBox, body));

  /** The reference, book id and node this instance currently points at. */
  const target = () => {
    const reference = effectiveProject(current.workspace, current.instance);
    return { reference, book: frigeBookId(reference), node: current.instance.config?.node || null };
  };

  /** Builds the Open-in-Frige link (always offered when a book is known). */
  const openLink = (book) => (book ? el('p', { class: 'ws-meta' }, link(`/frige/?book=${encodeURIComponent(book)}`, 'Open in Frige workstation')) : null);

  /** Publishes the loaded node (or nothing) for the other widgets and Igor's context. */
  function publishNode(book, data) {
    const shared = current.shared;
    if (!shared) return;
    if (!data) { if (shared.get('node')) shared.set('node', null); return; }
    shared.set('node', { book, node: String(data.id || target().node), title: String(data.title || ''), hash: String(data.hash || ''), source: typeof data.source === 'string' ? data.source : '' });
  }

  /** Draws the grant control from the shared grant state; it states only what Frige reported. */
  function drawGrant() {
    const { book } = target();
    const state = current.shared?.get('grant');
    grantBox.hidden = !book;
    if (!book) return;
    const mine = state?.book === book ? state : null;
    const act = (label, action, handler, quiet = false) => {
      const button = el('button', { class: `ws-button${quiet ? ' ws-button--quiet' : ''}`, type: 'button', 'data-action': action, 'data-focus-key': `grant:${action}`, disabled: mine?.busy ? '' : null }, label);
      button.addEventListener('click', handler);
      return button;
    };
    let kind = 'loading';
    let nodes;
    if (!mine || mine.status === 'loading') nodes = [el('p', { class: 'ws-meta', role: 'status' }, 'Checking whether Igor may read this book…')];
    else if (mine.status === 'locked') { kind = 'locked'; nodes = [el('p', { class: 'ws-meta', role: 'status' }, 'Igor cannot read this book while it is locked. Unlock it in the Frige workstation to manage access.')]; }
    else if (mine.status !== 'ready') { kind = 'error'; nodes = [el('p', { class: 'ws-meta', role: 'alert' }, `Igor's access to this book could not be checked (${mine.code || 'ERROR'}).`), act('Try again', 'retry', () => current.frige?.reload(book), true)]; }
    else if (mine.grant) {
      kind = 'active';
      const since = Date.parse(mine.grant.createdAt);
      nodes = [el('p', { class: 'ws-meta', role: 'status' }, `Igor may read this book and propose revisions${Number.isNaN(since) ? '' : ` (granted ${new Date(since).toLocaleDateString()})`}. Nothing changes until you apply it, and every change can be undone.`), act("Revoke Igor's access", 'revoke', () => current.frige?.revoke(book), true)];
    } else {
      kind = 'none';
      nodes = [el('p', { class: 'ws-meta', role: 'status' }, 'Igor cannot read or change this book. A grant lets Igor see the section you open and propose revisions. Nothing changes until you apply it, and you can revoke the grant at any time.'), act('Let Igor read and propose revisions', 'grant', () => current.frige?.grant(book))];
    }
    if (mine?.busy) nodes.push(el('p', { class: 'ws-meta', role: 'status' }, 'Working…'));
    else if (mine?.status === 'ready' && mine.code) nodes.push(el('p', { class: 'ws-meta', role: 'alert' }, `Not changed: ${mine.code}`));
    grantBox.dataset.state = kind;
    preserveFocus(grantBox, () => grantBox.replaceChildren(...nodes));
  }

  /** Shows a failure with the right state. */
  function fail(error, book) {
    if (destroyed) return;
    publishNode(book, null);
    if (error.code === 'PROJECT_LOCKED') showState(body, 'This project is locked. Unlock it in the Frige workstation to read it here.', 'locked-project', openLink(book));
    else showState(body, error.status === 0 || error.status >= 500 ? 'Frige is not available right now.' : `Frige could not provide this manuscript (${error.code}).`, error.status === 0 || error.status >= 500 ? 'unavailable' : 'error', openLink(book));
  }

  /** Renders the section list and the selected node text. */
  function render(nodeData) { preserveFocus(body, () => draw(nodeData)); publishNode(target().book, nodeData); }

  /** Builds the section list and text. */
  function draw(nodeData) {
    const { book, node } = target();
    const nodes = Array.isArray(graph?.readingOrder) ? graph.readingOrder.map((id) => graph.nodes.find((entry) => entry.id === id)).filter(Boolean) : (graph?.nodes || []);
    const items = nodes.slice(0, MAX_SECTIONS).map((entry) => {
      const choose = el('button', { class: 'ws-button ws-button--quiet', type: 'button', 'data-focus-key': `node:${entry.id}`, 'aria-current': entry.id === node ? 'true' : null }, String(entry.title || entry.id));
      choose.addEventListener('click', () => current.submit(operations.configure(current.instance.instance, { ...current.instance.config, node: entry.id })));
      return el('li', {}, choose);
    });
    const text = nodeData
      ? el('pre', { class: 'ws-source', tabindex: '0', 'aria-label': `Text of ${nodeData.title || nodeData.id}` }, String(nodeData.source ?? ''))
      : el('p', { class: 'ws-state', 'data-state': 'empty', role: 'status' }, node ? 'Loading this section…' : 'Choose a section to read it here.');
    body.replaceChildren(
      el('div', { class: 'ws-manuscript__layout' }, el('ul', { class: 'ws-list ws-sections', 'aria-label': 'Sections' }, ...items), el('div', { class: 'ws-manuscript__text' }, text)),
      ...(nodes.length > MAX_SECTIONS ? [el('p', { class: 'ws-meta' }, `Showing the first ${MAX_SECTIONS} of ${nodes.length} sections.`)] : []),
      ...(openLink(book) ? [openLink(book)] : []));
  }

  /** Loads what the current target needs: the graph per book, the node per selection. */
  async function load({ quiet = false } = {}) {
    const { reference, book, node } = target();
    const mine = ++generation;
    drawGrant();
    if (book) current.frige?.ensure(book);
    if (!reference || !book) publishNode(book, null);
    if (!reference) { showState(body, 'No project is open. Pick a Frige project to read its manuscript.', 'empty'); return; }
    if (!book) { showState(body, 'This widget shows Frige books only.', 'empty'); return; }
    try {
      if (loadedBook !== book) { showState(body, 'Loading manuscript…', 'loading', openLink(book)); graph = null; loadedNode = null; graph = await read('/project/graph', book); if (mine !== generation || destroyed) return; loadedBook = book; }
      if (!node) { render(null); return; }
      if (loadedNode?.id === node && loadedNode.book === book) { render(loadedNode.data); return; }
      if (!quiet) render(null);
      const data = await read(`/nodes/${encodeURIComponent(node)}`, book);
      if (mine !== generation || destroyed) return;
      loadedNode = { id: node, book, data };
      render(data);
    } catch (error) {
      if (mine !== generation) return;
      loadedBook = null;
      fail(error, book);
    }
  }

  /** Identity of what is displayed: a change in it (and only that) reloads, so unrelated workspace updates do not re-render or steal focus. */
  const key = () => { const { reference, node } = target(); return `${reference}|${node}`; };
  let shown = key();
  const unsubscribe = [
    current.shared?.subscribe('grant', drawGrant),
    // After a Frige operation the text may have changed: reread the node without blanking it.
    current.shared?.onRefresh((targets) => { if (targets.includes('manuscript') && target().node) { loadedNode = null; load({ quiet: true }); } }),
  ];
  load();
  return {
    update(next) {
      current = next;
      if (key() === shown) return;
      shown = key();
      load();
    },
    destroy() { destroyed = true; generation += 1; for (const stop of unsubscribe) stop?.(); publishNode(null, null); },
  };
}
