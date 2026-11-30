/**
 * Widget `frige.manuscript`: a read-only view of one Frige book node.
 *
 * Purpose: show a compact section list and the selected node's source exactly as Frige holds it.
 * Ownership: Frige owns the text; this widget only reads it through the versioned publishing API
 * (`/frige/api/stex/publishing/v1`, `?book=<id>`) and never writes. The workspace stores only the
 * project reference and node id.
 * Security boundary: text is placed with textContent in a `white-space: pre-wrap` element, so
 * lineation, stanza breaks and indentation are preserved byte for byte and nothing is parsed.
 * Failure behaviour: a book that needs unlocking shows the `locked-project` state with a link to
 * the Frige workstation (where the unlock happens); other failures show unavailable or error.
 */
import { el, link, preserveFocus, showState } from './dom.js';
import { effectiveProject, frigeBookId, operations } from './model.js';

const API = '/frige/api/stex/publishing/v1';
const MAX_SECTIONS = 300;

/**
 * Reads one Frige JSON resource.
 * @param {string} path  Path below the publishing prefix, without query.
 * @param {string} book  Book id (validated by the reference pattern).
 * @returns {Promise<any>}
 * @throws {Error} with `status` and `code`.
 */
async function read(path, book) {
  let response;
  try { response = await fetch(`${API}${path}?book=${encodeURIComponent(book)}`, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(8_000) }); }
  catch { throw Object.assign(new Error('Frige could not be reached.'), { status: 0, code: 'UNAVAILABLE' }); }
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw Object.assign(new Error(typeof payload.error === 'string' ? payload.error : 'Frige refused the request.'), { status: response.status, code: payload.code || `HTTP_${response.status}` });
  return payload;
}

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
  const body = el('div', { class: 'ws-manuscript' });
  root.replaceChildren(body);

  /** The reference, book id and node this instance currently points at. */
  const target = () => {
    const reference = effectiveProject(current.workspace, current.instance);
    return { reference, book: frigeBookId(reference), node: current.instance.config?.node || null };
  };

  /** Builds the Open-in-Frige link (always offered when a book is known). */
  const openLink = (book) => (book ? el('p', { class: 'ws-meta' }, link(`/frige/?book=${encodeURIComponent(book)}`, 'Open in Frige workstation')) : null);

  /** Shows a failure with the right state. */
  function fail(error, book) {
    if (destroyed) return;
    if (error.code === 'PROJECT_LOCKED') showState(body, 'This project is locked. Unlock it in the Frige workstation to read it here.', 'locked-project', openLink(book));
    else showState(body, error.status === 0 || error.status >= 500 ? 'Frige is not available right now.' : `Frige could not provide this manuscript (${error.code}).`, error.status === 0 || error.status >= 500 ? 'unavailable' : 'error', openLink(book));
  }

  /** Renders the section list and the selected node text. */
  function render(nodeData) { preserveFocus(body, () => draw(nodeData)); }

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
  async function load() {
    const { reference, book, node } = target();
    const mine = ++generation;
    if (!reference) { showState(body, 'No project is open. Pick a Frige project to read its manuscript.', 'empty'); return; }
    if (!book) { showState(body, 'This widget shows Frige books only.', 'empty'); return; }
    try {
      if (loadedBook !== book) { showState(body, 'Loading manuscript…', 'loading', openLink(book)); graph = null; loadedNode = null; graph = await read('/project/graph', book); if (mine !== generation || destroyed) return; loadedBook = book; }
      if (!node) { render(null); return; }
      if (loadedNode?.id === node && loadedNode.book === book) { render(loadedNode.data); return; }
      render(null);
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
  load();
  return {
    update(next) {
      current = next;
      if (key() === shown) return;
      shown = key();
      load();
    },
    destroy() { destroyed = true; generation += 1; },
  };
}
