/**
 * Widget `frige.proof`: the book's last compiler build, its page map, and a Build proof button.
 *
 * Purpose: show whether the proof on file still matches the focused piece (a `historical` state,
 * D-038, when the build's source hash for that piece differs from the loaded piece's hash), preview the PDF
 * with Frige's own viewer (PDF.js, compiler page map) and build a new proof on the author's click.
 * Ownership: Frige owns builds, the PDF and the page map. This widget reads
 * `GET /project/build`, `/project/page-map` and `/project/preview` and writes only through the
 * author's click on `POST /project/build`. A proof is a preview, never a press-readiness claim.
 * Security boundary: build logs and labels are placed with textContent; the PDF is rendered by
 * PDF.js to canvases from the same-origin preview URL.
 * Failure behaviour: no build, unavailable, error and locked-project states are honest; a failed
 * build shows Frige's reason and the log; if PDF.js cannot load, a plain link to the PDF is
 * offered instead of a viewer.
 */
import { el, link, preserveFocus, showState } from './dom.js';
import { buildHashes, effectiveProject, frigeBookId, proofState } from './model.js';
import { FRIGE_API, frige, frigeUrl } from './frige-api.js';
import { createProofViewer } from '/frige/proof-viewer.js';

const VENDOR = '/frige/vendor/pdfjs';

/** Human text for each proof state of the focused piece. */
export const PROOF_TEXT = {
  none: 'No proof has been built yet.',
  unknown: 'Open a section in the manuscript to check whether the proof is current for it.',
  current: 'Current: this proof typeset the section as it is now.',
  historical: 'Historical: this proof typeset an earlier version of this section. Build a new proof to see it as it is now.',
  'not-included': 'This section is not part of the proof on file.',
};

/**
 * Mounts the proof widget.
 * @param {HTMLElement} root  The widget body.
 * @param {object} ctx  Widget context (see main.js).
 * @returns {{ update(next: object): void, destroy(): void }}
 */
export function mountProof(root, ctx) {
  let current = ctx;
  let destroyed = false;
  let generation = 0;
  let building = false;
  let notice = '';
  let loadedKey = null;
  let viewer = null;
  let build = null;
  let pageMap = null;
  const body = el('div', { class: 'ws-proof' });
  root.replaceChildren(body);

  /** The book and focused node (configured, else the manuscript's loaded node). */
  const target = () => {
    const book = frigeBookId(effectiveProject(current.workspace, current.instance));
    const shared = current.shared?.get('node');
    const loaded = shared && shared.book === book && (!current.instance.config?.node || shared.node === current.instance.config.node) ? shared : null;
    return { book, node: current.instance.config?.node || loaded?.node || null, loaded };
  };

  /** The compiled page map, when Frige produced a verified (schema 3) one. */
  const compiled = () => (pageMap?.schemaVersion >= 3 && Array.isArray(pageMap.pages) ? pageMap : null);

  /** Describes one PDF page for the viewer from the compiler's map only. */
  const describePage = (number) => {
    const entry = compiled()?.pages[number - 1];
    if (!entry) return {};
    const nodeIds = Array.isArray(entry.nodeIds) ? entry.nodeIds : [];
    return { bookPage: entry.bookPage ?? number, blank: entry.blank, nodeId: null, label: entry.blank ? 'blank' : nodeIds.join(' / ') };
  };

  /** Highlights the focused piece's pages in the viewer. */
  function highlight() {
    const { node } = target();
    const mapped = node && compiled()?.nodes?.find((entry) => entry.nodeId === node && entry.firstPage);
    viewer?.highlight(mapped?.firstPage, mapped?.lastPage);
  }

  /** Draws the status line and controls (cheap; runs on every shared-state change). */
  function drawStatus() {
    const { book, loaded } = target();
    const hashes = buildHashes(build) || buildHashes(pageMap);
    const effective = build || pageMap ? proofState(hashes, loaded) : 'none';
    const press = el('button', { class: 'ws-button', type: 'button', 'data-action': 'build', 'data-focus-key': 'build', disabled: building ? '' : null }, building ? 'Building…' : 'Build proof');
    press.addEventListener('click', () => buildProof(book));
    const failed = build && build.ok === false;
    const target_ = build?.targetScope?.title || pageMap?.targetScope?.title;
    const lines = [
      el('p', { class: 'ws-proof__state', 'data-state': failed ? 'failed' : effective, role: 'status' }, failed ? `The last build failed${build.error ? `: ${build.error}` : ''}.` : PROOF_TEXT[effective]),
      ...(!failed && build && target_ ? [el('p', { class: 'ws-meta' }, `${pageMap?.mode === 'isolated' ? 'Built' : 'Built through'} ${target_}.`)] : []),
      ...(notice ? [el('p', { class: 'ws-meta', role: 'status' }, notice)] : []),
      ...(failed && build.log ? [el('pre', { class: 'ws-proof__log', tabindex: '0', 'aria-label': 'Build log' }, String(build.log).slice(-4000))] : []),
    ];
    body.dataset.proof = failed ? 'failed' : effective;
    preserveFocus(body, () => { status.replaceChildren(...lines, el('div', { class: 'ws-proof__actions' }, press)); });
  }

  const status = el('div', { class: 'ws-proof__status' });
  const stage = el('div', { class: 'ws-proof__viewer', hidden: '' });
  const openLine = el('p', { class: 'ws-meta', hidden: '' });
  body.append(status, stage, openLine);

  /** Opens the PDF in the viewer, or offers a plain link when PDF.js is unavailable. */
  async function showPdf(book, mine) {
    const url = `${frigeUrl('/project/preview', book, { at: String(Date.now()) })}`;
    stage.hidden = false;
    if (!viewer) viewer = await createProofViewer(stage, { describePage, onSelectPage: () => {}, vendorBase: VENDOR });
    if (mine !== generation || destroyed) return;
    if (!viewer) {
      stage.hidden = true; openLine.hidden = false;
      openLine.replaceChildren(link(`${FRIGE_API}/project/preview?book=${encodeURIComponent(book)}`, 'Open the proof PDF'));
      return;
    }
    openLine.hidden = true;
    try { await viewer.load(url, compiled()); highlight(); } catch { stage.hidden = true; openLine.hidden = false; openLine.textContent = 'The proof PDF could not be opened.'; }
  }

  /** Loads the build state and page map. */
  async function load() {
    const { book } = target();
    const mine = ++generation;
    if (!book) { build = null; pageMap = null; stage.hidden = true; showState(status, 'No Frige project is open.', 'empty'); return; }
    loadedKey = book;
    try {
      const [lastBuild, map] = await Promise.all([frige('/project/build', book), frige('/project/page-map', book).catch((error) => (error.status === 404 ? null : Promise.reject(error)))]);
      if (mine !== generation || destroyed) return;
      build = lastBuild && typeof lastBuild === 'object' ? lastBuild : null;
      pageMap = map && typeof map === 'object' ? map : null;
      drawStatus();
      if (build?.ok !== false && (build || pageMap)) await showPdf(book, mine); else stage.hidden = true;
    } catch (error) {
      if (mine !== generation || destroyed) return;
      stage.hidden = true;
      if (error.code === 'PROJECT_LOCKED') showState(status, 'This project is locked. Unlock it in the Frige workstation to see its proof here.', 'locked-project', el('p', { class: 'ws-meta' }, link(`/frige/?book=${encodeURIComponent(book)}`, 'Open in Frige workstation')));
      else showState(status, error.unavailable ? 'Frige is not available right now.' : `Frige could not provide the proof (${error.code}).`, error.unavailable ? 'unavailable' : 'error');
    }
  }

  /** Builds the whole book up to the end (a preview; the author's click only). */
  async function buildProof(book) {
    if (building || !book) return;
    building = true; notice = ''; drawStatus();
    try {
      const result = await frige('/project/build', book, { method: 'POST', body: { scopeId: 'book', mode: 'prefix' }, acceptStatuses: [422], timeout: 180_000 });
      notice = result?.ok === false ? '' : 'Proof built.';
    } catch (error) { notice = error.unavailable ? 'The proof could not be built: Frige is not available.' : `The proof could not be built (${error.code}).`; }
    building = false;
    if (!destroyed) await load();
  }

  const unsubscribe = [
    current.shared?.subscribe('node', () => { if (!destroyed && (build || pageMap)) { drawStatus(); highlight(); } }),
    current.shared?.onRefresh((targets) => { if (targets.includes('proof')) load(); }),
  ];
  load();
  return {
    update(next) { current = next; if (target().book !== loadedKey) load(); },
    destroy() { destroyed = true; generation += 1; for (const stop of unsubscribe) stop?.(); },
  };
}
