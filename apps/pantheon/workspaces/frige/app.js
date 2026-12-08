/** Pantheon publishing workspace source that coordinates editorial navigation, proposals, design and proof views. */
import { createProofViewer } from './proof-viewer.js';
import { element, renderThread } from './thread.js';
import { appBase, appUrl } from './base-path.js';
import { restoreEditorLineEndings } from './line-diff.js';
import { connectRevisionHistory } from './history.js';
import { MAIN, connectSessions, turnPath, turnsPath } from './sessions.js';
import { importBody, importErrorText, importPieces, newImportKey, outlineRows, pieceList, renderRows } from './import-pieces.js';

/** Selects the element with the supplied identifier. */
const $ = (selector) => document.querySelector(selector);
const query = new URLSearchParams(location.search);
const igorConversation = query.get('conversation');
let book = igorConversation === null ? query.get('book') : null;
// The studio bar keeps the way back to the library; the rest of the book's hand-offs sit in its More menu.
function addBookLinks() {
  const items = document.querySelector('.publishing-toolbar .settings-items');
  if (!items) return;
  if (igorConversation) {
    const link = element('a', '', 'Return to Igor conversation');
    link.href = `/igor/c/${igorConversation}`;
    items.append(link);
  }
  for (const [path, label] of [['/igor/new?project=', 'Discuss with Igor'], ['/graph/?project=', 'Project knowledge']]) {
    const link = document.createElement('a'); link.href = path + encodeURIComponent('stex://frige/project/' + book); link.textContent = label; items.append(link);
  }
}
// `pending` counts undecided proposals per piece across the book (from the engine's contract history);
const state = {
  graph: null, node: null, scope: null, filter: '', view: 'thread', pending: new Map(),
  threads: new Map(), changeSet: null, contracts: new Map(), sending: null,
  sourceDirty: false, sourceVersion: 0, attachments: [],
  design: null, designHash: null, defaultDesignHash: null, designDirty: false, designVersion: 0, trimSizes: [],
  pageMap: null, referenceMap: null, preflight: null, build: null, liveBuild: null,
};
/** Resolves the editor endpoint inside the current workspace mount. */
const apiUrl = (pathname) => {
  const query = new URLSearchParams({ book: book || '' });
  if (igorConversation) query.set('conversation', igorConversation);
  return `${appUrl(pathname)}${pathname.includes('?') ? '&' : '?'}${query}`;
};

/** Calls the selected publishing endpoint and reports failures to the editor. */
async function request(url, options = {}) {
  const response = await fetch(apiUrl(url), { headers: { 'content-type': 'application/json', ...(options.headers || {}) }, ...options });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw Object.assign(new Error(payload.error || 'Request failed.'), { status: response.status, code: payload.code || null, errors: Array.isArray(payload.errors) ? payload.errors : [] });
  return payload;
}

/** The selected conversation's browser state, including its unsent message and approved passage selection. */
function threadFor(scopeId = state.scope.id, conversationId = sessions.id()) {
  const path = turnsPath(scopeId, conversationId);
  if (!state.threads.has(path)) state.threads.set(path, { path, turns: [], version: 0, ready: false, message: '', unconfirmedMessage: null, passage: null, notice: '', optimistic: null, answers: new Map() });
  return state.threads.get(path);
}

/** Loads a thread without letting an older read replace a newer response. */
async function fetchThread(thread) {
  const version = ++thread.version;
  const turns = await request(thread.path);
  if (!Array.isArray(turns)) throw new Error('Frige returned an invalid conversation.');
  if (thread.version === version) { thread.turns = turns; thread.ready = true; }
}

/** Lists the available editorial scopes from the graph. */
function scopes() {
  const fallback = { id: 'book', kind: 'book', title: book?.replaceAll('-', ' ') || 'Book', nodeIds: state.graph.readingOrder, anchorNodeId: state.graph.readingOrder[0], buildThroughNodeId: state.graph.readingOrder.at(-1), sections: [] };
  const canonical = state.graph.book || fallback;
  return [canonical, ...(canonical.sections || [])];
}
/** Selects the requested editorial scope from the current graph. */
function scopeFor(id) {
  // A section is also found by an earlier id (its `legacyIds`), as the engine resolves it.
  const found = scopes().find((scope) => scope.id === id) || scopes().find((scope) => scope.legacyIds?.includes(id));
  if (found) return found;
  const node = state.graph.nodes.find((entry) => entry.id === id);
  return node ? { id: node.id, kind: 'node', title: node.title, anchorNodeId: node.id, nodeIds: [node.id], buildThroughNodeId: node.id } : null;
}

// Only a schema 3 page map carries pages reported by the compiler; older proofs are estimates.
/** Returns the available compiler-derived page map. */
const compiledMap = () => (state.pageMap?.schemaVersion >= 3 ? state.pageMap : null);
// Book page numbers: an isolated proof's map carries them; a book-order proof's pages are book pages.
/** Finds the first mapped book page. */
const bookFirst = (entry) => entry.firstBookPage ?? entry.firstPage;
/** Finds the last mapped book page. */
const bookLast = (entry) => entry.lastBookPage ?? entry.lastPage;
/** Formats the first and last relevant page as a readable range. */
const pageRange = (entry) => (bookFirst(entry) === bookLast(entry) ? `p. ${bookFirst(entry)}` : `pp. ${bookFirst(entry)}–${bookLast(entry)}`);
/** Retrieves the verified pages belonging to a source node. */
const nodePages = (id) => compiledMap()?.nodes.find((entry) => entry.nodeId === id && entry.firstPage) || null;

// Sections the author has opened in the book tree; the one holding the current selection always opens.
const expanded = new Set();
/** Selects the section data associated with the synthetic source. */
const sectionOf = (nodeId) => state.graph.book?.sections?.find((section) => section.nodeIds.includes(nodeId)) || null;

/** Selects singular or plural wording for a count. */
const plural = (count, noun) => `${count} ${noun}${count === 1 ? '' : 's'}`;

/**
 * One selectable row of the book tree. Its accessible name states what the
 * marks only show: pending proposals, unsaved edits and review flags.
 *
 * @param {string} className
 * @param {string} title
 * @param {string} pages  Verified page range, or empty.
 * @param {() => void} onClick
 * @param {{ active?: boolean, detail?: string, flagged?: string, treeId: string, pending?: number, unsaved?: boolean }} options
 * @returns {HTMLButtonElement}
 */
function treeButton(className, title, pages, onClick, { active = false, detail = '', flagged = '', treeId, pending = 0, unsaved = false }) {
  const button = element('button', `${className}${active ? ' active' : ''}`); button.type = 'button';
  button.dataset.treeId = treeId;
  if (active) button.setAttribute('aria-current', 'true');
  button.append(element('span', 'tree-title', title));
  if (unsaved) button.append(element('span', 'tree-mark tree-unsaved', '●'));
  if (pending) button.append(element('span', 'tree-mark tree-pending', String(pending)));
  if (flagged) button.append(element('span', 'tree-flag', '!'));
  button.append(element('span', 'tree-pages', pages));
  const states = [unsaved && 'unsaved edits', pending && `${plural(pending, 'proposal')} awaiting your decision`, flagged && 'review flag', pages && `pages ${pages}`].filter(Boolean);
  button.setAttribute('aria-label', states.length ? `${title}, ${states.join(', ')}` : title);
  button.title = [detail || title, flagged].filter(Boolean).join('\n');
  button.addEventListener('click', onClick);
  return button;
}

/** Whether a piece matches the navigator's filter, by title or by its file below `manuscript/`. */
const matchesFilter = (node, query) => !query || node.title.toLowerCase().includes(query) || node.relativePath.toLowerCase().includes(query);

// One tree for the book: the whole book, its sections in table-of-contents order, and their pieces.
// Page numbers come from the latest verified book-order proof, or else from the proof on screen.
// The tree is rebuilt from the engine's graph each time, so it never holds a hierarchy of its own;
// focus is restored to the row that had it, so keyboard navigation survives a rebuild.
/** Builds the navigable contents tree with revision and proposal markers. */
function renderNodes() {
  const graph = state.graph; const byId = new Map(graph.nodes.map((node) => [node.id, node]));
  const focused = document.activeElement?.closest?.('#book-tree [data-tree-id]')?.dataset.treeId || null;
  const source = state.referenceMap || compiledMap();
  const pages = new Map((source?.nodes || []).filter((entry) => entry.firstPage).map((entry) => [entry.nodeId, entry]));
  const flags = new Map(); for (const entry of graph.diagnostics) flags.set(entry.nodePath, [...(flags.get(entry.nodePath) || []), entry.message]);
  /** Renders the page range for a tree item. */
  const range = (ids) => {
    const entries = ids.map((id) => pages.get(id)).filter(Boolean); if (!entries.length) return '';
    const first = Math.min(...entries.map(bookFirst)); const last = Math.max(...entries.map(bookLast));
    return first === last ? `${first}` : `${first}–${last}`;
  };
  const query = state.filter.trim().toLowerCase();
  /** Determines whether a pending proposal maps to the shown scope. */
  const pendingIn = (ids) => ids.reduce((sum, id) => sum + (state.pending.get(id) || 0), 0);
  /** Determines whether the displayed source has unsaved text. */
  const unsavedHere = (id) => state.sourceDirty && state.node?.id === id;
  const open = state.scope?.kind === 'node' ? sectionOf(state.scope.id) : state.scope?.kind === 'book' ? null : state.scope;
  if (open) expanded.add(open.id);
  /** Builds the tree item for a single manuscript piece. */
  const piece = (node) => treeButton('tree-piece', node.title, range([node.id]), async () => { if (await loadNode(node.id, node.id) && nodePages(node.id)) showPdfPage(nodePages(node.id).firstPage); }, {
    treeId: node.id, active: state.scope?.id === node.id, detail: `manuscript/${node.relativePath}${node.changedOnDisk ? ' · changed on disk' : ''}`, flagged: (flags.get(node.relativePath) || []).join('\n'),
    pending: state.pending.get(node.id) || 0, unsaved: unsavedHere(node.id),
  });
  let shown = 0;
  /** Builds the heading and items for a manuscript group. */
  const group = (id, title, nodeIds, selectable) => {
    // While filtering, a section shows the pieces that match, or all of them when its own title matches.
    const titleMatches = Boolean(query) && title.toLowerCase().includes(query);
    const visible = nodeIds.map((nodeId) => byId.get(nodeId)).filter(Boolean).filter((node) => titleMatches || matchesFilter(node, query));
    if (query && !visible.length && !titleMatches) return null;
    shown += visible.length;
    const isOpen = query ? true : expanded.has(id); const wrap = element('div', `tree-section${isOpen ? ' open' : ''}`); const row = element('div', 'tree-row');
    // A selectable section opens and closes from its title row with the arrow keys, so its toggle is
    // left out of the Tab order; a static group has no such row and keeps its toggle reachable.
    const toggle = element('button', 'tree-toggle', isOpen ? '▾' : '▸'); toggle.type = 'button'; if (selectable) toggle.tabIndex = -1;
    toggle.setAttribute('aria-expanded', String(isOpen)); toggle.setAttribute('aria-label', `${isOpen ? 'Collapse' : 'Expand'} ${title}`);
    toggle.disabled = Boolean(query);
    toggle.addEventListener('click', () => { if (isOpen) expanded.delete(id); else expanded.add(id); renderNodes(); });
    const heading = selectable
      ? treeButton('tree-section-title', title, range(nodeIds), () => selectScope(id), { treeId: id, active: state.scope?.id === id, pending: pendingIn(nodeIds), unsaved: nodeIds.some(unsavedHere) })
      : element('span', 'tree-section-title tree-static', title);
    heading.dataset.section = id;
    row.append(toggle, heading);
    wrap.append(row);
    if (isOpen) { const children = element('div', 'tree-children'); children.append(...visible.map(piece)); wrap.append(children); }
    return wrap;
  };
  const unlisted = graph.nodes.filter((node) => !graph.readingOrder.includes(node.id) && node.kind !== 'programme').map((node) => node.id);
  const bookPages = source?.targetScope?.id === 'book' ? `${source.pagination.physicalPageCount} pp.` : '';
  const groups = [
    ...(graph.book?.sections || []).map((section) => group(section.id, section.title, section.nodeIds, true)),
    ...(unlisted.length ? [group('unlisted', 'Not in the table of contents', unlisted, false)] : []),
  ].filter(Boolean);
  $('#book-tree').replaceChildren(
    treeButton('tree-book', 'Whole book', bookPages, () => selectScope('book'), { treeId: 'book', active: state.scope?.kind === 'book', detail: 'The whole book, in table-of-contents order', pending: pendingIn(graph.readingOrder) }),
    ...groups,
    ...(query && !shown ? [element('p', 'tree-empty', `No piece matches “${state.filter.trim()}”.`)] : []),
  );
  const pieces = graph.readingOrder.length; const sections = graph.book?.sections?.length || 0;
  $('#book-summary').textContent = `${plural(pieces, 'piece')} · ${plural(sections, 'section')}`;
  $('#tree-count').textContent = query ? `${shown} of ${plural(pieces + unlisted.length, 'piece')}` : '';
  const count = graph.diagnostics.length;
  $('#diagnostics').textContent = count ? `${count} review flag${count === 1 ? '' : 's'}` : '';
  $('#diagnostics').title = graph.diagnostics.map((entry) => `${entry.nodePath}: ${entry.message}`).join('\n');
  if (focused) $(`#book-tree [data-tree-id="${CSS.escape(focused)}"]`)?.focus();
}

/**
 * Arrow-key movement through the book tree's rows (Up, Down, Home, End);
 * Right opens a section and Left closes it, or moves from a piece to its
 * section. Enter and Space keep their native button behaviour. Rows are
 * ordinary buttons, so Tab still reaches the tree in page order.
 *
 * @param {KeyboardEvent} event
 */
function treeKeys(event) {
  const row = event.target.closest?.('[data-tree-id]'); if (!row) return;
  const rows = [...$('#book-tree').querySelectorAll('[data-tree-id]')];
  const index = rows.indexOf(row);
  /** Moves focus among the available tree rows. */
  const go = (target) => { if (target) { event.preventDefault(); target.focus(); } };
  if (event.key === 'ArrowDown') go(rows[index + 1]);
  else if (event.key === 'ArrowUp') go(rows[index - 1]);
  else if (event.key === 'Home') go(rows[0]);
  else if (event.key === 'End') go(rows.at(-1));
  else if ((event.key === 'ArrowRight' || event.key === 'ArrowLeft') && row.dataset.section) {
    const open = expanded.has(row.dataset.section); const wantOpen = event.key === 'ArrowRight';
    if (open !== wantOpen && !state.filter.trim()) { event.preventDefault(); if (wantOpen) expanded.add(row.dataset.section); else expanded.delete(row.dataset.section); renderNodes(); }
    else if (wantOpen && open) go(rows[index + 1]);
  } else if (event.key === 'ArrowLeft' && row.classList.contains('tree-piece')) {
    go(row.closest('.tree-section')?.querySelector('[data-section][data-tree-id]'));
  }
}

/**
 * Counts undecided proposals per piece across the book from the engine's
 * contract history, for the tree's marks. A failure leaves the last counts.
 */
async function refreshPending() {
  try {
    const pending = new Map();
    for (const contract of await request('/api/project/contracts')) {
      for (const change of contract.changes) if (change.status === 'pending' && change.nodeId) pending.set(change.nodeId, (pending.get(change.nodeId) || 0) + 1);
    }
    state.pending = pending; renderNodes();
  } catch { /* the marks keep their last counts */ }
}

// What a conversation with each kind of scope is about, in the author's terms.
/** Resolves the current scope target for an editorial turn. */
function scopeSubject(scope) {
  if (scope.kind === 'book') return { name: 'the whole book', short: 'Whole book', reach: 'Igor can suggest changes to the table of contents and discuss any part of the book.' };
  if (scope.kind === 'node') return { name: `“${scope.title}”`, short: scope.title, reach: 'Igor can suggest changes to this page.' };
  return { name: `the section “${scope.title}”`, short: scope.title, reach: `Igor can suggest changes to the ${scope.nodeIds.length} piece${scope.nodeIds.length === 1 ? '' : 's'} in this section.` };
}

/**
 * Whether the scope's pending proposal was made in the conversation on screen. A proposal is decided
 * in the conversation that made it (a contract from before conversations belongs to the first one);
 * another conversation shows a notice pointing to it instead of its cards.
 */
const ownsChangeSet = () => !state.changeSet || (state.changeSet.conversationId || MAIN) === sessions.id();

// Keeps the reader at the bottom of the thread unless they have scrolled up to reread.
/** Renders the current conversation turns and proposal actions. */
function renderTurns({ follow = false } = {}) {
  if (!state.scope) return;
  const thread = threadFor();
  const turns = thread.optimistic && !thread.turns.some((turn) => turn.role === 'user' && turn.message === thread.optimistic.message && !thread.optimistic.priorIds.has(turn.id))
    ? [...thread.turns, thread.optimistic.turn] : thread.turns;
  const box = $('#turns'); const atBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 80;
  const subject = scopeSubject(state.scope);
  const last = renderThread(box, {
    turns, thinking: state.sending === thread, notice: thread.notice, changeSet: ownsChangeSet() ? state.changeSet : null, contracts: state.contracts, drafts: thread.answers, onDecide: decide, onRevert: revert, onAnswer: sendAnswer,
    onConfirmEdit: igorConversation ? confirmEdit : undefined,
    /** Resolves the mounted URL for a linked conversation artifact. */
    artifactUrl: (id, { download = false } = {}) => apiUrl(`/api/artifacts/${id}/content${download ? '?download=1' : ''}`),
    empty: { title: `Talk with ${subject.name}`, text: subject.reach },
  });
  sessions.render();
  if (!last) return;
  // A new reply scrolls to its start so a long answer or its suggested changes read from the top.
  if (follow) box.scrollTop += last.getBoundingClientRect().top - box.getBoundingClientRect().top - 8;
  else if (atBottom) box.scrollTop = box.scrollHeight;
}

/** Activates the selected workspace pane. */
function setView(view) {
  state.view = view;
  $('#conversation').dataset.mode = view; $('.studio-shell').dataset.mode = view;
  if (state.scope) renderContext();
  // workspace.js follows this to keep its phone tabs in step.
  document.dispatchEvent(new CustomEvent('frige:mode', { detail: view }));
  $('#show-thread').setAttribute('aria-selected', String(view === 'thread')); $('#show-source').setAttribute('aria-selected', String(view === 'source'));
  $('#show-thread').tabIndex = view === 'thread' ? 0 : -1; $('#show-source').tabIndex = view === 'source' ? 0 : -1;
  $('#source-panel').classList.toggle('hidden', view !== 'source'); $('#turns').classList.toggle('hidden', view !== 'thread');
  // Returning to the source shows the attached passage selected again, while it still describes this text.
  const passage = state.scope ? threadFor().passage : null;
  if (view === 'source' && passage && passage.nodeId === state.node?.id && passage.baseHash === state.node.hash && !state.sourceDirty) $('#source').setSelectionRange(passage.start, passage.end);
  renderEditorState();
}

/**
 * The address of a scope: the book stays in `book`, the open book, section or
 * piece in `scope` (absent for the whole book), so a reload or a shared link
 * opens the same place.
 *
 * @param {string} scopeId
 * @returns {string}
 */
function scopeUrl(scopeId) {
  const params = new URLSearchParams(location.search);
  if (scopeId && scopeId !== 'book') params.set('scope', scopeId); else params.delete('scope');
  return `${location.pathname}?${params}${location.hash}`;
}

/** Uses one confirmation sheet with a safe default and returns focus to the opener. */
function confirmAction(title, message, action = title, cancel = 'Cancel') {
  const dialog = $('#confirm-action');
  if (dialog.open) return Promise.resolve(false);
  const opener = document.activeElement;
  $('#confirm-title').textContent = title;
  $('#confirm-description').textContent = message;
  $('#confirm-proceed').textContent = action;
  $('#confirm-cancel').textContent = cancel;
  dialog.returnValue = '';
  return new Promise((resolve) => {
    dialog.addEventListener('close', () => {
      if (opener?.isConnected) opener.focus();
      resolve(dialog.returnValue === 'proceed');
    }, { once: true });
    dialog.showModal();
  });
}

/** What an attachment without reviewable text shows, by its state. */
const ATTACHMENT_STATUS = {
  'awaiting-extraction': 'Not converted', 'conversion-unavailable': 'Converter unavailable', 'conversion-failed': 'Conversion failed',
  'no-text': 'No readable text', unreadable: 'Invalid text encoding',
};
const convertingAttachments = new Set();
const conversionErrors = new Map();

/** Renders the current attachment extraction and review state. */
function renderAttachments() {
  const box = $('#attachments');
  box.replaceChildren(...state.attachments.map((attachment) => {
    const item = element('span', `attachment ${attachment.contextState}`, attachment.name);
    if (attachment.extraction) {
      const preview = element('button', 'quiet-button', 'Review excerpt'); preview.type = 'button';
      preview.addEventListener('click', () => previewAttachment(attachment.id));
      item.append(' ', preview);
      if (attachment.contextState === 'approved' && attachment.approvalHash) item.append(element('small', '', ' Approved'));
      if (attachment.contextState === 'rejected') item.append(element('small', '', ' Rejected'));
      // Only converted text that has not been rejected can be cut into pieces (D-036).
      if (['pending-review', 'approved'].includes(attachment.contextState)) {
        const add = element('button', 'quiet-button', 'Add to manuscript…'); add.type = 'button';
        add.setAttribute('aria-label', `Add ${attachment.name} to the manuscript as pieces`);
        add.addEventListener('click', () => openImport(attachment.id));
        item.append(' ', add);
      }
    } else {
      const known = Object.hasOwn(ATTACHMENT_STATUS, attachment.contextState);
      const reason = attachment.contextState === 'conversion-failed' && attachment.conversionError ? ` (${attachment.conversionError})` : '';
      item.append(element('small', '', ` ${known ? ATTACHMENT_STATUS[attachment.contextState] : 'Excerpt unavailable'}${reason}`));
      if (known) {
        const convert = element('button', 'quiet-button', 'Convert to text'); convert.type = 'button';
        convert.setAttribute('aria-label', `Convert ${attachment.name} to text`);
        convert.disabled = convertingAttachments.has(attachment.id);
        convert.addEventListener('click', () => convertAttachments([attachment.id]));
        item.append(' ', convert);
      }
    }
    const error = conversionErrors.get(attachment.id);
    if (error) item.append(element('small', 'attachment-error', error));
    return item;
  }));
}

// A page or section typesets alone with the book's preamble; the book typesets in full.
/** Determines the compilation target from the selected scope. */
const buildPlan = (scope) => (scope.kind === 'book'
  ? { label: 'Typeset book', mode: 'prefix' }
  : { label: scope.kind === 'node' ? 'Typeset page' : 'Typeset section', mode: 'isolated' });

/** Names the open panel and the scope it concerns above the work. */
function renderContext() {
  const scope = state.scope; const kind = scope.kind === 'book' ? 'whole book' : scope.kind === 'node' ? 'page' : 'section';
  $('#conversation-context').textContent = `${state.view === 'source' ? 'Manuscript' : 'Conversation'} · ${kind}`;
}

/** Displays the selected manuscript source and current revision. */
function renderNode({ replaceSource = true } = {}) {
  const scope = state.scope || scopeFor(state.node.id); const subject = scopeSubject(scope);
  renderContext();
  $('#conversation-title').textContent = scope.title;
  $('#composer-scope').textContent = `To ${subject.short}${sessions.suffix()}`;
  $('#message').placeholder = `Message ${subject.name}…`;
  if (replaceSource) $('#source').value = state.node.source;
  // The scope under discussion and the one file this editor saves are different things for books and sections.
  $('#source-label').textContent = scope.kind === 'node' ? 'Markdown' : `${scope.kind === 'book' ? 'Table of contents' : `First piece of ${scope.title}`} · select a piece to edit it`;
  $('#source-hash').textContent = state.node.hash.slice(0, 12);
  $('#save-state').textContent = state.sourceDirty ? 'Unsaved Markdown changes' : `manuscript/${state.node.relativePath}`;
  const plan = buildPlan(scope);
  if (!$('#build').disabled) $('#build').textContent = plan.label;
  $('#build-book').classList.toggle('hidden', scope.kind === 'book');
  // A passage attached for this piece no longer describes it once its text has changed.
  const thread = threadFor();
  if (thread.passage?.nodeId === state.node.id && thread.passage.baseHash !== state.node.hash) { thread.passage = null; renderPassageChip(); }
  renderNodes(); renderLiveBuild(); renderNodePages(); renderStatus(); renderEditorState();
}

/** Selects the requested page in the active proof viewer. */
function showPdfPage(page) {
  if (state.viewer) { state.viewer.showPage(page); return; }
  // A fresh view parameter makes the browser's PDF viewer honour the page fragment.
  $('#pdf').src = `${apiUrl(`/api/project/preview?at=${state.pdfStamp || Date.now()}&view=${Date.now()}`)}#page=${page}`;
  $('#pdf').classList.remove('hidden'); $('#empty-preview').classList.add('hidden');
}

/** Opens the available proof and its current page mapping. */
function showProof() {
  state.pdfStamp = Date.now(); const url = apiUrl(`/api/project/preview?at=${state.pdfStamp}`);
  $('#empty-preview').classList.add('hidden');
  if (!state.viewer) { $('#pdf').src = url; $('#pdf').classList.remove('hidden'); return; }
  $('#proof-viewer').classList.remove('hidden');
  state.viewer.load(url, compiledMap()).then(() => renderNodePages()).catch(() => { $('#build-state').textContent = 'The proof PDF could not be opened in the viewer.'; });
}

// Captions and click targets for the proof viewer come only from the compiler page map.
/** Displays the mapped source and compiler page information. */
function describePage(number) {
  const entry = compiledMap()?.pages[number - 1]; if (!entry) return {};
  const titles = new Map(state.graph.nodes.map((node) => [node.id, node.title]));
  return { bookPage: entry.bookPage ?? number, blank: entry.blank, nodeId: entry.nodeIds[0] || null, label: entry.blank ? 'blank' : entry.nodeIds.map((id) => titles.get(id) || id).join(' / ') };
}

/** Shows the verified page links for the active manuscript node. */
function renderNodePages() {
  const mapped = state.node && nodePages(state.node.id); const button = $('#node-pages');
  button.classList.toggle('hidden', !mapped);
  if (mapped) button.textContent = `Show ${pageRange(mapped)} in proof`;
  state.viewer?.highlight(mapped?.firstPage, mapped?.lastPage);
}

/** Shows the active proof build metadata and diagnostics. */
function renderBuild(build) {
  const ready = build?.ok === true;
  const target = build?.targetScope?.title;
  $('#build-state').textContent = ready ? `Built ${build.pageMap?.mode === 'isolated' ? target : `through ${target}`}` : build?.error || 'Not built';
  $('#build-log').textContent = build?.log || '';
  $('#build-log-section').open = build?.ok === false;
  if (ready || build?.lastSuccessful || state.pageMap) showProof();
  renderStatus();
}

// Compares the displayed proof with the graph: changed node sources, and a table of
// contents that now includes different nodes for the proof's scope. Null when no proof is shown.
/** Compares the proof markers with current source and profile state. */
function proofStaleness() {
  const map = state.pageMap; if (!map?.sourceHashes || !state.graph) return null;
  const current = new Map(state.graph.nodes.map((node) => [node.id, node.hash]));
  const changed = Object.entries(map.sourceHashes).filter(([id, hash]) => current.get(id) !== hash).length;
  const scope = scopeFor(map.targetScope?.id); const order = state.graph.readingOrder;
  const included = !scope ? [] : map.mode === 'isolated' ? order.slice(order.indexOf(scope.nodeIds[0]), order.indexOf(scope.buildThroughNodeId) + 1) : order.slice(0, order.indexOf(scope.buildThroughNodeId) + 1);
  // Proofs made before profiles existed used the default profile.
  const designChanged = Boolean(state.designHash) && (map.designHash ?? state.defaultDesignHash) !== state.designHash;
  return { changed, orderChanged: JSON.stringify(included) !== JSON.stringify(map.includedNodeIds || []), designChanged };
}
/** Checks whether this proof reflects an earlier revision. */
const isStale = (staleness) => Boolean(staleness && (staleness.changed || staleness.orderChanged || staleness.designChanged));

/** Checks source and configuration revision markers for the available proof. */
function proofIsCurrent() {
  const staleness = proofStaleness();
  return Boolean(state.build?.ok && scopeFor(state.build.targetScope?.id)?.id === state.scope?.id && compiledMap()?.mode !== 'isolated' && !state.sourceDirty && !state.graph.needsRefresh && staleness && !isStale(staleness) && compiledMap()?.pagination.verified);
}

/** Creates one row of the proof status display. */
function statusItem(name, value, tone = '', detail = '') {
  const item = element('span', `status-item ${tone}`); if (detail) item.title = detail;
  item.append(element('small', '', name), value); return item;
}

/** Formats the current page-map status for display. */
function paginationText(compiled) {
  if (!compiled) return ['estimated · legacy proof', 'warn'];
  if (!compiled.pagination.verified) return [`unverified · ${compiled.pagination.warnings.length} warning(s)`, 'warn'];
  if (compiled.mode !== 'isolated') return [`${compiled.pagination.physicalPageCount} pages · compiler-mapped`, 'good'];
  const first = compiled.numbering.startPage; const last = first + compiled.pagination.physicalPageCount - 1;
  const basis = { 'book-proof': 'numbered from the book proof', provisional: 'provisional numbers · earlier pages changed', unknown: 'numbered from 1 · no book proof yet' }[compiled.numbering.basis];
  return [`pp. ${first}–${last} alone · ${basis}`, compiled.numbering.basis === 'book-proof' ? 'good' : 'warn'];
}

// Production state, not editing state: each item is derived from recorded artifacts.
/** Updates revision, build and proof indicators. */
function renderStatus() {
  if (!state.graph) return;
  const map = state.pageMap; const compiled = compiledMap(); const stale = proofStaleness(); const flags = state.graph.diagnostics;
  const items = [];
  if (state.node) items.push(statusItem('Source', `${state.node.hash.slice(0, 8)}${state.sourceDirty ? ' · unsaved edits' : ''}`, state.sourceDirty ? 'warn' : ''));
  items.push(statusItem('Proof', map ? `${map.targetScope?.title || 'book'}${compiled?.mode === 'isolated' ? ' (alone)' : ''} · ${new Date(map.builtAt).toLocaleString()}` : 'none', map ? '' : 'warn'));
  const staleText = stale && [stale.changed && `${stale.changed} node${stale.changed === 1 ? '' : 's'} changed`, stale.orderChanged && 'contents changed', stale.designChanged && 'design changed'].filter(Boolean).join(' · ');
  const currency = state.graph.needsRefresh ? 'refresh contents to check the proof'
    : staleText ? `historical · ${staleText} since proof` : state.sourceDirty ? 'unsaved edits are not in the proof' : 'matches saved source';
  if (map) items.push(statusItem('Currency', currency, state.graph.needsRefresh || staleText || state.sourceDirty ? 'warn' : 'good'));
  if (map) { const [text, tone] = paginationText(compiled); items.push(statusItem('Pagination', text, tone, compiled?.pagination.warnings.join('\n'))); }
  if (state.build?.ok === false) items.push(statusItem('Last build', 'failed · showing previous proof', 'bad', state.build.error));
  items.push(statusItem('Review flags', String(flags.length), flags.length ? 'warn' : 'good', flags.map((entry) => `${entry.nodePath}: ${entry.message}`).join('\n')));
  const counts = preflightCounts();
  // A check that did not run is never reported as passing.
  if (counts) items.push(statusItem('Preflight', [counts.fail && `${counts.fail} failed`, counts.warn && `${counts.warn} warning(s)`, counts.unavailable && `${counts.unavailable} not checked`].filter(Boolean).join(' · ') || 'all checks pass', counts.fail ? 'bad' : counts.warn || counts.unavailable ? 'warn' : 'good'));
  items.push(statusItem('Press readiness', 'not assessed', 'warn'));
  $('#production-status').replaceChildren(...items);
}

/** Totals preflight findings by their displayed severity. */
const preflightCounts = () => state.preflight && state.preflight.checks.reduce((counts, entry) => ({ ...counts, [entry.status]: (counts[entry.status] || 0) + 1 }), { pass: 0, warn: 0, fail: 0, unavailable: 0 });

// Preflight describes the proof on screen; it is opened automatically when a check fails.
/** Displays the current preflight status and findings. */
function renderPreflight() {
  const counts = preflightCounts(); if (!counts) return;
  $('#preflight-state').textContent = `${counts.pass} pass · ${counts.warn} warn · ${counts.fail} fail${counts.unavailable ? ` · ${counts.unavailable} not checked` : ''}`;
  $('#preflight-list').replaceChildren(...state.preflight.checks.map((entry) => {
    const item = element('li', `preflight-${entry.status}`);
    // The outcome is written out, not only coloured.
    const outcome = element('strong', 'preflight-title'); outcome.append(element('span', 'preflight-badge', { pass: 'Pass', warn: 'Warning', fail: 'Fail', unavailable: 'Not checked' }[entry.status] || entry.status), ` ${entry.title}`);
    item.append(outcome, element('span', 'preflight-detail', entry.detail));
    if (entry.items?.length) { const list = element('ul'); list.append(...entry.items.slice(0, 12).map((text) => element('li', '', text))); item.append(list); }
    return item;
  }));
  if (counts.fail) $('#preflight-section').open = true;
  renderStatus();
}
/** Fetches new preflight evidence for the active scope. */
async function refreshPreflight() { try { state.preflight = await request('/api/project/preflight'); renderPreflight(); } catch { /* the status bar keeps the last report */ } }

// Each control is one saved profile setting; saving makes the current proof stale until it is typeset again.
/** Finds the form control for a supported publishing option. */
const designField = (form, name) => form.elements.namedItem(name);
/**
 * Where the selected scope's own settings are stored in the profile: a section
 * by its top-level folder, a piece by its node id. The whole book has no
 * override; its settings are the profile itself.
 *
 * @param {object | null} scope
 * @returns {{ field: 'sections' | 'nodes', key: string, label: string } | null}
 */
function overrideTarget(scope) {
  // Only a piece in the reading order is typeset, so only such a piece can have its own settings.
  if (scope?.kind === 'node') return state.graph.readingOrder.includes(scope.id) ? { field: 'nodes', key: scope.id, label: 'This piece' } : null;
  if (scope && scope.kind !== 'book' && scope.folder) return { field: 'sections', key: scope.folder, label: 'This section' };
  return null;
}

/** Shows the selected scope's own settings, with the book's values as the placeholders they fall back to. */
function fillOverride() {
  state.panelScope = state.scope;
  const form = $('#design-panel'); const target = overrideTarget(state.panelScope); const box = $('#scope-override');
  box.hidden = !target; if (!target) return;
  const own = state.design[target.field]?.[target.key] || {};
  $('#override-legend').textContent = `${target.label} · ${state.scope.title}`;
  $('#override-head').hidden = target.field !== 'sections';
  designField(form, 'override.fontSize').value = own.fontSize || ''; designField(form, 'override.fontSize').placeholder = state.design.fontSize;
  designField(form, 'override.leading').value = own.leading || ''; designField(form, 'override.leading').placeholder = state.design.leading;
  designField(form, 'override.opensRecto').value = own.opensRecto === undefined ? '' : String(own.opensRecto);
  // The blank choice follows the level above: a piece's section, or a section's book rule.
  designField(form, 'override.opensRecto').options[0].textContent = target.field === 'nodes' ? 'As its section' : 'As the book';
  designField(form, 'override.headText').value = own.headText || ''; designField(form, 'override.headText').placeholder = state.scope.title;
  $('#override-note').textContent = target.field === 'nodes'
    ? 'Blank fields follow this piece’s section, then the book. Size and leading are set together.'
    : 'Blank fields follow the book. A piece’s own settings take precedence. Size and leading are set together.';
}

/**
 * The selected scope's override as the profile API takes it: the values set
 * replace its override, and nothing set clears it (`null`).
 *
 * @returns {object}  `{}` for the whole book.
 */
function readOverride() {
  const target = overrideTarget(state.panelScope); if (!target) return {};
  const form = $('#design-panel'); /** Reads the selected override value from its form control. */ const value = (name) => designField(form, `override.${name}`).value.trim();
  const override = {};
  if (value('fontSize') || value('leading')) { override.fontSize = value('fontSize'); override.leading = value('leading'); }
  if (value('opensRecto')) override.opensRecto = value('opensRecto') === 'true';
  if (target.field === 'sections' && value('headText')) override.headText = value('headText');
  return { [target.field]: { [target.key]: Object.keys(override).length ? override : null } };
}

/** Populates the design controls from the current settings and overrides. */
function fillDesign() {
  const form = $('#design-panel'); const design = state.design;
  designField(form, 'trimSize').replaceChildren(...state.trimSizes.map((size) => new Option(size, size)));
  for (const name of ['trimSize', 'bodyFont', 'fontSize', 'leading', 'headTitle', 'printing']) designField(form, name).value = design[name] ?? '';
  for (const side of ['top', 'bottom', 'inner', 'outer']) designField(form, `margins.${side}`).value = design.margins[side];
  for (const name of ['runningHeads', 'folios', 'rectoOpeners', 'frontMatter', 'colophonDeclaration']) designField(form, name).checked = Boolean(design[name]);
  $('#design-restore').hidden = !state.canRestorePrevious;
  fillOverride();
  // The panel now shows the saved profile; any edit after this is unsaved.
  state.designDirty = false;
  $('#design-discard').hidden = true;
  // The profile this form shows; a save names it, so the engine refuses it if the profile has moved on.
  state.panelDesignHash = state.designHash;
}
/** Collects the publishing settings from the form. */
function readDesign() {
  const form = $('#design-panel');
  return {
    ...Object.fromEntries(['trimSize', 'bodyFont', 'fontSize', 'leading', 'headTitle', 'printing'].map((name) => [name, designField(form, name).value.trim()])),
    margins: Object.fromEntries(['top', 'bottom', 'inner', 'outer'].map((side) => [side, designField(form, `margins.${side}`).value.trim()])),
    ...Object.fromEntries(['runningHeads', 'folios', 'rectoOpeners', 'frontMatter', 'colophonDeclaration'].map((name) => [name, designField(form, name).checked])),
    ...readOverride(),
  };
}

/** The publishing profile's revision is required on every save from this workstation. */
const isDesignHash = (hash) => typeof hash === 'string' && /^[a-f0-9]{16}$/.test(hash);

/** Refuses a malformed profile receipt before it can replace the form or its save baseline. */
async function requestDesign(options) {
  const profile = await request('/api/project/design', options);
  if (!isDesignHash(profile?.hash) || !profile.design?.margins) throw new Error('Frige returned an invalid publication profile.');
  return profile;
}
/** Shows or hides the design controls for the selected mode. */
function toggleDesign(open = $('#design-panel').classList.contains('hidden')) {
  if (open && !state.designDirty) { fillDesign(); $('#design-state').textContent = ''; }
  $('#design-panel').classList.toggle('hidden', !open); $('#open-design').setAttribute('aria-expanded', String(open));
}

/** Lets the author return to the latest profile after a stale or abandoned edit. */
async function discardDesign() {
  const save = $('#design-panel button[type="submit"]');
  const discard = $('#design-discard');
  const version = state.designVersion;
  if (save.disabled || !state.designDirty
    || !await confirmAction('Discard unsaved design edits?', 'The panel will open the latest saved publication profile.', 'Discard edits', 'Keep editing')) return;
  if (save.disabled || state.designVersion !== version) return;
  save.disabled = true; discard.disabled = true;
  try {
    const profile = await requestDesign();
    if (state.designVersion !== version) return;
    state.design = profile.design; state.designHash = profile.hash;
    fillDesign();
    $('#design-state').textContent = 'Saved profile loaded.';
    renderStatus(); renderLiveBuild();
  } catch (error) { $('#design-state').textContent = error.message; }
  finally { save.disabled = false; discard.disabled = false; }
}
/**
 * Reloads the publication profile after a decision or rollback changed it, so
 * the Design panel, the status bar and the proof's currency show what is saved.
 */
async function refreshDesign() {
  try {
    const profile = await requestDesign();
    state.design = profile.design; state.designHash = profile.hash; state.canRestorePrevious = Boolean(profile.canRestorePrevious);
    const open = !$('#design-panel').classList.contains('hidden');
    // Unsaved edits in the open panel are never overwritten; the author is told the saved profile moved.
    if (state.designDirty && profile.hash !== state.panelDesignHash) $('#design-state').textContent = 'The saved profile changed while you were editing. Copy your edits before reloading the profile.';
    else if (open && !state.designDirty) fillDesign();
    renderStatus(); renderLiveBuild();
  } catch (error) { $('#design-state').textContent = `The profile could not be reloaded: ${error.message}`; }
}

/** Submits the modified publishing profile and refreshes its status. */
async function saveDesign(event) {
  event.preventDefault();
  const button = event.submitter || $('#design-panel button[type="submit"]');
  if (button.disabled) return;
  const discard = $('#design-discard');
  button.disabled = true; discard.disabled = true;
  const version = state.designVersion;
  try {
    if (!isDesignHash(state.panelDesignHash)) throw new Error('Reload the saved profile before saving.');
    const saved = await requestDesign({ method: 'PUT', body: JSON.stringify({ ...readDesign(), baseHash: state.panelDesignHash }) });
    state.design = saved.design; state.designHash = saved.hash;
    if (version === state.designVersion) { fillDesign(); $('#design-state').textContent = 'Saved.'; }
    else { state.panelDesignHash = saved.hash; $('#design-state').textContent = 'Profile saved. Later edits are unsaved.'; }
    renderStatus(); renderLiveBuild(); refreshPreflight();
  } catch (error) {
    $('#design-state').textContent = error.code === 'STALE_DESIGN' ? 'The saved profile changed. Copy your edits, then use Discard edits to load the latest profile.' : error.message;
  }
  finally { button.disabled = false; discard.disabled = false; }
}

/**
 * Applies the St. Expedite Press house style, or restores the profile saved
 * before it, only after the author confirms. The engine keeps the previous
 * profile, so applying is recoverable; unsaved panel edits are replaced.
 *
 * @param {'house' | 'restore'} kind
 */
async function changeHouseStyle(kind) {
  const apply = kind === 'house';
  const confirmed = await confirmAction(
    apply ? 'Apply the house style?' : 'Restore the previous profile?',
    apply ? 'This clears the book’s own page, type and book settings so it follows the St. Expedite Press house style. Section and piece settings stay. The previous profile is kept and can be restored. Unsaved edits in this panel are replaced.' : 'The profile saved before the house style was applied returns and replaces the current one.',
    apply ? 'Apply house style' : 'Restore profile', 'Cancel');
  if (!confirmed) return;
  const buttons = [$('#design-house'), $('#design-restore')]; buttons.forEach((button) => { button.disabled = true; });
  try {
    const result = await request(apply ? '/api/project/design/house' : '/api/project/design/restore', { method: 'POST', body: '{}' });
    if (!isDesignHash(result?.hash) || !result.design?.margins) throw new Error('Frige returned an invalid publication profile.');
    state.design = result.design; state.designHash = result.hash; state.canRestorePrevious = Boolean(result.canRestorePrevious);
    state.designVersion += 1; fillDesign();
    $('#design-state').textContent = apply ? 'House style applied. The previous profile can be restored.' : 'Previous profile restored.';
    renderStatus(); renderLiveBuild(); refreshPreflight();
  } catch (error) { $('#design-state').textContent = error.code === 'NO_PREVIOUS_DESIGN' ? 'There is no earlier profile to restore.' : error.message; }
  finally { buttons.forEach((button) => { button.disabled = false; }); }
}

/** Shows the live proof build progress for the selected project. */
function renderLiveBuild() {
  const button = $('#send-live-build');
  if (!button) return;
  const matchingHandoff = scopeFor(state.liveBuild?.targetScope?.id)?.id === state.scope?.id ? state.liveBuild : null;
  // Staging needs a current whole-book proof; without one the control is absent and the line below says why.
  button.hidden = !proofIsCurrent();
  if (matchingHandoff?.status === 'queued-locally') {
    $('#live-build-state').textContent = `Staged locally at ${new Date(matchingHandoff.queuedAt).toLocaleTimeString()}; not sent to a remote build.`;
  } else if (proofIsCurrent()) {
    $('#live-build-state').textContent = '';
  } else if (compiledMap()?.mode === 'isolated') {
    $('#live-build-state').textContent = 'Typeset the whole book to send it to the live build.';
  } else {
    $('#live-build-state').textContent = '';
  }
}

/**
 * The change contracts proposed in one conversation, by contract id. The
 * thread uses them to show which accepted changes can still be rolled back.
 * An engine without contract history yields an empty map: the thread still
 * renders, without rollback controls.
 *
 * @param {string} scopeId
 * @returns {Promise<Map<string, object>>}
 */
async function contractsFor(scopeId) {
  try { return new Map((await request(`/api/project/contracts?scope=${encodeURIComponent(scopeId)}`)).map((entry) => [entry.id, entry])); }
  catch { return new Map(); }
}

/**
 * A comparable summary of which contracts have a recorded proof, and when.
 *
 * @param {Map<string, object>} contracts
 * @returns {string}
 */
const proofsOf = (contracts) => JSON.stringify([...contracts.values()].map((entry) => [entry.id, entry.proof?.completedAt || null]));

/**
 * Opens a piece in the editor and a scope's conversation. Opening another
 * scope records it in the address (`history: 'push'` by default, `'replace'`
 * to correct the address, `'none'` when the browser's own history moved),
 * opens a piece on its source and a book or section on its conversation, and
 * lets go of a passage selected elsewhere.
 *
 * @param {string} id  The piece the editor shows.
 * @param {string} [scopeId]  The conversation's scope; the piece itself by default.
 * @param {{ history?: 'push' | 'replace' | 'none' }} [options]
 * @returns {Promise<boolean>}  `false` when the author kept unsaved edits instead.
 */
async function loadNode(id, scopeId = id, { history: record = 'push' } = {}) {
  const scope = scopeFor(scopeId) || scopeFor(id);
  if (!scope) { $('#navigation-status').textContent = 'This selection is no longer available. Refresh the contents.'; return false; }
  // The last navigation wins: a load overtaken by a later one is dropped when it arrives.
  const ticket = ++loadTicket;
  $('#navigation-status').textContent = '';
  const original = state.node;
  const version = state.sourceVersion;
  try {
    if (state.sourceDirty && !await confirmAction('Discard unsaved Markdown?', 'The editor will open the saved version. Your unsaved Markdown will be lost.', 'Discard edits', 'Keep editing')) return ticket === loadTicket ? false : null;
    if (ticket !== loadTicket) return null;
    const changedScope = state.scope?.id !== scope.id;
    const thread = threadFor(scope.id, changedScope ? MAIN : sessions.id());
    const [node, changeSet, contracts, conversations] = await Promise.all([
      request(`/api/nodes/${id}`), request(`/api/scopes/${scope.id}/changes`), contractsFor(scope.id),
      changedScope ? sessions.fetchFor(scope.id) : null, fetchThread(thread),
    ]);
    if (ticket !== loadTicket) return null;
    // Consent to discard the old buffer never covers text entered while the load was pending.
    if (state.sourceDirty && state.sourceVersion !== version) {
      $('#save-state').textContent = 'You edited the Markdown while opening this selection. Your edits are still here.';
      return false;
    }
    if (state.node !== original && state.node?.id === node.id) {
      $('#save-state').textContent = 'Markdown changed while opening this selection. Open it again to reload.';
      return false;
    }
    if (conversations) sessions.adopt(scope.id, conversations);
    state.node = node; state.scope = scope; state.changeSet = changeSet; state.contracts = contracts; state.sourceDirty = false;
    if (changedScope) {
      // Each entry records its position, so a refused Back or Forward can return without adding one.
      const address = scopeUrl(scope.id);
      if (record === 'push') {
        if (Number.isInteger(history.state?.index)) shownIndex = history.state.index;
        if (address !== `${location.pathname}${location.search}${location.hash}`) { shownIndex += 1; history.pushState({ scope: scope.id, index: shownIndex }, '', address); }
      }
      else if (record === 'replace') history.replaceState({ scope: scope.id, index: shownIndex }, '', address);
    }
    renderNode(); renderTurns(); renderComposer();
    if (changedScope) {
      $('#turns').scrollTop = $('#turns').scrollHeight;
      setView(scope.kind === 'node' ? 'source' : 'thread');
      if (!state.designDirty && !$('#design-panel').classList.contains('hidden')) fillOverride();
    }
    return true;
  } catch (error) {
    if (ticket !== loadTicket) return null;
    if (!state.node) throw error;
    $('#navigation-status').textContent = `Could not open ${scope.title}: ${error.message}`;
    return false;
  }
}

/** Opens a scope after handling pending input and navigation state. */
async function selectScope(scopeId, options = {}) {
  const scope = scopeFor(scopeId);
  if (!scope?.anchorNodeId) return false;
  return loadNode(scope.anchorNodeId, scope.id, options);
}

/** Position of the history entry on screen, the last load started, and a popstate this page caused itself. */
let shownIndex = 0; let loadTicket = 0; let ignoreNextPop = false;

/**
 * Follows the browser's Back and Forward through scopes. Unsaved edits are
 * guarded as for a click. If the author keeps them, the browser is stepped
 * back to the entry still on screen (`history.go`), so no entry is added and
 * no forward history is lost. A Back or Forward made while another scope is
 * still loading is compared with that scope, so the last one wins.
 *
 * @param {PopStateEvent} event
 */
async function followHistory(event) {
  if (ignoreNextPop) { ignoreNextPop = false; return; }
  const arrived = Number.isInteger(event.state?.index) ? event.state.index : null;
  const wanted = scopeFor(new URLSearchParams(location.search).get('scope') || 'book') || scopeFor('book');
  if (!wanted) return;
  if (wanted.id === state.scope?.id) {
    loadTicket += 1;
    if (arrived !== null) shownIndex = arrived;
    return;
  }
  // Back or Forward owns its outcome, including when a click is already loading the same scope.
  const opened = await selectScope(wanted.id, { history: 'none' });
  if (opened === false) {
    // Back is one step, Forward minus one; an entry without a position is treated as one step Back.
    ignoreNextPop = true; history.go(arrived === null || arrived === shownIndex ? 1 : shownIndex - arrived);
  } else if (opened && arrived !== null) shownIndex = arrived;
}

// --- Selected passages -------------------------------------------------------
// The editor's text uses one `\n` per line ending (a browser text field reports
// its value that way); the engine maps a selection in these coordinates to the
// canonical bytes and refuses it if the piece changed or the text differs.

/** What each passage action is called, and the message it starts with; the author can change the message. */
const PASSAGE_ACTIONS = {
  ask: { label: 'Ask Igor', prompt: '' },
  revise: { label: 'Revise', prompt: 'Revise the selected passage.' },
  explain: { label: 'Explain', prompt: 'Explain how the selected passage works.' },
  alternatives: { label: 'Alternatives', prompt: 'Suggest alternative readings of the selected passage.' },
  compare: { label: 'Compare', prompt: 'Compare readings of the selected passage.' },
};
/** The engine's limit on a passage, in editor characters. */
const MAX_PASSAGE = 12_000;

/** Formats the exact source lines covered by an editor selection. */
const linesLabel = ({ startLine, endLine }) => (startLine === endLine ? `line ${startLine}` : `lines ${startLine}–${endLine}`);

/**
 * The editor's selection in editor coordinates, with the lines it covers.
 *
 * @returns {{ start: number, end: number, text: string, startLine: number, endLine: number, line: number, column: number }}
 */
function editorSelection() {
  const area = $('#source'); const { selectionStart: start, selectionEnd: end, value } = area;
  /** Converts a text offset to the editor's visible line number. */
  const lineAt = (offset) => value.slice(0, offset).split('\n').length;
  return { start, end, text: value.slice(start, end), startLine: lineAt(start), endLine: lineAt(Math.max(start, end - 1)), line: lineAt(end), column: end - value.lastIndexOf('\n', end - 1) };
}

/** Whether the editor shows a piece this conversation offers to Igor, so a passage of it can be sent. */
const passageEligible = () => Boolean(state.scope && state.scope.kind !== 'book' && state.node && state.node.kind !== 'programme' && (state.scope.nodeIds || []).includes(state.node.id));

/** The cursor position and, for a selection, the passage bar and its actions. */
function renderEditorState() {
  if (!state.node) return;
  const selection = editorSelection(); const selected = selection.end > selection.start;
  $('#source-position').textContent = selected ? `${linesLabel(selection)} selected · ${plural(selection.text.length, 'character')}` : `Ln ${selection.line}, Col ${selection.column}`;
  const bar = $('#passage-bar'); bar.hidden = !(selected && passageEligible());
  if (bar.hidden) return;
  const reason = state.sourceDirty ? 'Save your edits to act on a passage.' : selection.text.length > MAX_PASSAGE ? `A passage can be at most ${MAX_PASSAGE.toLocaleString()} characters.` : state.sending === threadFor() ? 'Igor is answering.' : '';
  $('#passage-label').textContent = reason || `${linesLabel(selection)} of “${state.node.title}”`;
  bar.querySelectorAll('button').forEach((button) => { button.disabled = Boolean(reason); });
}

/**
 * Attaches the editor's selection to the next message with an action, and
 * moves to the composer with that action's message. Nothing is sent yet: the
 * author can read the exact passage in the chip, change the message, and send.
 *
 * @param {keyof typeof PASSAGE_ACTIONS} action
 */
function choosePassageAction(action) {
  const selection = editorSelection();
  if (selection.end <= selection.start || state.sourceDirty || !passageEligible()) return;
  const thread = threadFor();
  thread.passage = { nodeId: state.node.id, title: state.node.title, baseHash: state.node.hash, start: selection.start, end: selection.end, text: selection.text, startLine: selection.startLine, endLine: selection.endLine, action };
  const input = $('#message'); const current = input.value.trim();
  // A message the author wrote is kept; one an earlier action filled in is replaced.
  if (!current || Object.values(PASSAGE_ACTIONS).some((entry) => entry.prompt === current)) input.value = PASSAGE_ACTIONS[action].prompt;
  thread.message = input.value;
  renderPassageChip(); sizeComposer();
  // On a phone the composer lives in the Conversation tab: the passage goes with the author there.
  if (matchMedia('(max-width: 639.98px)').matches) setView('thread');
  input.focus(); input.setSelectionRange(input.value.length, input.value.length);
}

/** The passage attached to the next message: what will be sent, and a way to remove it. */
function renderPassageChip() {
  const thread = threadFor();
  if (thread.passage?.nodeId === state.node.id && thread.passage.baseHash !== state.node.hash) thread.passage = null;
  const chip = $('#passage-chip'); const passage = thread.passage;
  chip.hidden = !passage;
  if (!passage) { chip.replaceChildren(); return; }
  const preview = element('details', 'passage-preview');
  preview.append(
    element('summary', '', `${PASSAGE_ACTIONS[passage.action].label} · ${linesLabel(passage)} of “${passage.title}”`),
    element('pre', 'passage-text', passage.text),
    element('p', 'passage-note', passage.action === 'ask'
      ? 'Sent to Igor as context for your question, exactly as shown.'
      : 'Sent to Igor exactly as shown. Igor may propose changes to this passage only, and nothing changes until you accept.'),
  );
  const remove = element('button', 'quiet-button passage-remove', 'Remove'); remove.type = 'button';
  remove.setAttribute('aria-label', 'Remove the selected passage from this message');
  remove.addEventListener('click', () => { thread.passage = null; renderPassageChip(); $('#message').focus(); });
  chip.replaceChildren(preview, remove);
}

/** Publishes the engine's saved node and refreshes project-wide proof currency. */
async function applySourceWrite(previous, saved, { draft } = {}) {
  const updateEditor = state.node === previous && draft === undefined && !state.sourceDirty;
  if (state.node === previous && (draft !== undefined || updateEditor)) {
    state.node = saved;
    state.sourceDirty = draft !== undefined && $('#source').value !== draft;
  }
  if (saved.hash === previous.hash) { renderNode({ replaceSource: updateEditor }); return; }
  state.build = null;
  const pendingGraph = { ...state.graph, needsRefresh: true };
  state.graph = pendingGraph;
  renderNode({ replaceSource: updateEditor });
  renderBuild(null);
  try {
    const graph = await request('/api/project/graph');
    if (state.graph !== pendingGraph) return;
    state.graph = graph;
    renderNode({ replaceSource: false });
  } catch {
    if (state.node === saved) $('#save-state').textContent = state.sourceDirty
      ? 'Unsaved Markdown changes. The previous save succeeded. Contents could not be refreshed.'
      : 'Markdown saved. Contents could not be refreshed.';
  }
}

/** Sends the source and its base revision for a guarded save. */
async function saveSource() {
  const button = $('#save-source');
  if (button.disabled || !state.node) return;
  const editor = $('#source');
  const node = state.node;
  const draft = editor.value;
  button.disabled = true;
  try {
    const source = restoreEditorLineEndings(node.source, draft);
    const saved = await request(`/api/nodes/${node.id}`, { method: 'PUT', body: JSON.stringify({ source, baseHash: node.hash }) });
    if (saved.source !== source) throw new Error('The saved source changed. Reload it before saving again.');
    // Keep the current editor buffer and undo stack, including later typing.
    await applySourceWrite(node, saved, { draft });
  } catch (error) {
    if (state.node === node) $('#save-state').textContent = error.message;
  } finally {
    button.disabled = false;
  }
}

/** Updates the composer height to fit its current content. */
function sizeComposer() { const input = $('#message'); input.style.height = 'auto'; input.style.height = `${Math.min(input.scrollHeight, 220)}px`; }

// The Igor pill reports the gateway's own health: model, key and reachability.
/** Refreshes the displayed assistant availability. */
async function refreshIgor() {
  const pill = $('#gateway-state');
  try {
    const health = await request('/api/inference/health');
    const text = { ready: `Igor · ${health.model}`, simulated: 'Igor · simulated', unconfigured: 'Igor not configured', 'key-rejected': 'Igor key rejected', 'provider-unreachable': 'Igor unreachable', 'gateway-unreachable': 'Gateway not running' }[health.state] || 'Igor status unknown';
    pill.textContent = text; pill.title = health.detail || ''; pill.className = `status-pill ${health.state === 'ready' ? 'available' : 'unavailable'}`;
  } catch { pill.textContent = 'Igor status unknown'; pill.className = 'status-pill unavailable'; }
}

// Answering a choice or form is a turn: the store validates it against the prompt and
// Igor replies. Until Igor has the answer it is kept as a draft, so a failure or a
// re-render leaves the form filled in and sendable again.
/** Submits the user's approved answer for the selected prompt. */
async function sendAnswer(promptId, values) {
  if (!state.scope || state.sending || sessions.closed()) return;
  const thread = threadFor();
  if (!thread.ready) return;
  thread.answers.set(promptId, values);
  await submitTurn({ answer: { promptId, values } });
}

/** Submits the current scoped request and its approved source selection. */
async function sendTurn(event) {
  event?.preventDefault();
  if (!state.scope || state.sending || sessions.closed()) return;
  const thread = threadFor();
  const draft = thread.message;
  const message = draft.trim();
  if (!message || !thread.ready) return;
  if (thread.unconfirmedMessage === message
    && !await confirmAction('Send this message again?', 'The earlier send could not be confirmed. Check the conversation before sending another copy.', 'Send again')) return;
  if (thread !== threadFor() || state.sending || sessions.closed() || thread.message !== draft) return;
  thread.unconfirmedMessage = null;
  // The engine checks the passage against the piece as it is now; the browser's copy is only a request.
  const passage = thread.passage;
  const selection = passage ? { nodeId: passage.nodeId, baseHash: passage.baseHash, start: passage.start, end: passage.end, text: passage.text, action: passage.action } : undefined;
  thread.optimistic = {
    message, priorIds: new Set(thread.turns.map((turn) => turn.id)),
    turn: { role: 'user', message, at: new Date().toISOString(), ...(passage ? { passage } : {}) },
  };
  thread.message = ''; thread.passage = null;
  setView('thread');
  await submitTurn({ message, ...(selection ? { selection } : {}) }, { draft, passage });
}

/** Sends one turn and reconciles its own thread even if the author leaves it open in the background. */
async function submitTurn(payload, retry = null) {
  const scopeId = state.scope.id;
  const conversationId = sessions.id();
  const thread = threadFor(scopeId, conversationId);
  const here = () => state.scope?.id === scopeId && sessions.id() === conversationId;
  state.sending = thread; thread.notice = '';
  renderComposer(); renderTurns({ follow: true });
  let result;
  let failure;
  try {
    const response = await request(turnPath(scopeId, conversationId), { method: 'POST', body: JSON.stringify(payload) });
    if (typeof response?.userTurn?.id !== 'string' || typeof response?.assistantTurn?.id !== 'string') throw new Error('Frige returned an invalid turn receipt.');
    result = response;
    if (payload.answer) thread.answers.delete(payload.answer.promptId);
    if (result.availability !== 'available') refreshIgor();
    // A confirmed POST stays visible even if the follow-up read fails.
    thread.version += 1;
    const turns = [result.userTurn, result.assistantTurn];
    const received = new Set(turns.map((turn) => turn.id));
    thread.turns = [...thread.turns.filter((turn) => !received.has(turn.id)), ...turns];
  } catch (error) {
    failure = error;
    if (error.status === 503) refreshIgor();
  }
  const rejected = failure && ['PASSAGE_STALE', 'INVALID_PASSAGE', 'SESSION_CLOSED', 'CONVERSATION_NOT_FOUND', 'ACTOR_REQUIRED', 'PROJECT_LOCKED', 'ALREADY_ANSWERED'].includes(failure.code);
  try {
    if (result || !rejected || failure.code === 'ALREADY_ANSWERED') {
      const [changeSet, contracts] = await Promise.all([
        request(`/api/scopes/${scopeId}/changes`), contractsFor(scopeId), fetchThread(thread),
      ]);
      if (state.scope?.id === scopeId) { state.changeSet = changeSet; state.contracts = contracts; }
    }
  } catch (error) {
    if (result) thread.notice = `Sent, but the conversation could not be refreshed: ${error.message}`;
  } finally {
    if (failure) {
      if (retry && !thread.message) {
        thread.message = retry.draft;
        if (failure.code !== 'PASSAGE_STALE' && failure.code !== 'INVALID_PASSAGE') thread.passage = retry.passage;
        if (!rejected) thread.unconfirmedMessage = payload.message;
      }
      thread.notice = `${!rejected ? 'Send could not be confirmed' : retry ? 'Not sent' : 'Answer not sent'}: ${failure.message}`;
    }
    thread.optimistic = null; state.sending = null;
    renderComposer(); renderEditorState();
    if (state.scope?.id === scopeId) renderTurns({ follow: here() });
    refreshPending(); sessions.refresh();
  }
}

// Accepting writes the manuscript, refreshes the workspace from it, and typesets
// the scope again so the change is visible on the page.
/**
 * The reviewed changes an explicit Apply names (D-038): which piece, from which exact base, to which exact text.
 * Frige refuses the Apply (`REVIEW_REQUIRED`) unless these are exactly the changes it would write.
 * @param {Array<{ nodeId?: string | null, baseHash: string, afterHash: string }>} changes
 * @returns {Array<{ nodeId: string | null, baseHash: string, afterHash: string }>}
 */
// An import also names `contentHash`, the digest of its exact pieces (H2.5).
const reviewedChanges = (changes) => changes.map((change) => ({ nodeId: change.nodeId ?? null, baseHash: change.baseHash, afterHash: change.afterHash, ...(change.contentHash ? { contentHash: change.contentHash } : {}) }));

async function confirmEdit(contractId, node, baseHash, reason) {
  const path = `/api/nodes/${node}`;
  const revision = await request(`${path}/revisions`);
  if (revision.currentHash !== baseHash) throw new Error('The manuscript has changed since this edit was applied.');
  return request(`${path}/decisions`, {
    method: 'POST', body: JSON.stringify({ contractId, baseHash, baseRevisionId: revision.currentRevisionId, reason }),
  });
}

/** Sends the author's decision on a pending editorial change. */
async function decide(nodeId, decision) {
  const scope = state.scope; const changeSet = state.changeSet;
  const thread = threadFor();
  const original = state.node;
  const version = state.sourceVersion;
  // Only a text change rewrites the open piece; a layout change leaves its source alone.
  const touchesOpen = changeSet.changes.some((change) => change.kind !== 'set-layout' && change.status === 'pending' && change.nodeId === original.id && (!nodeId || nodeId === change.nodeId));
  if (decision === 'accept' && touchesOpen && state.sourceDirty
    && !await confirmAction('Accept the proposed change?', 'The accepted text will replace your current unsaved Markdown.', 'Accept change', 'Keep editing')) return;
  if (thread !== threadFor() || state.changeSet !== changeSet || state.sourceVersion !== version) return;
  $('#turns').querySelectorAll('.changes button').forEach((button) => { button.disabled = true; });
  try {
    // Explicit Apply (D-038): an acceptance names exactly the changes on screen, from their base, to their text.
    const expected = decision === 'accept' ? reviewedChanges(changeSet.changes.filter((change) => change.status === 'pending' && (!nodeId || change.nodeId === nodeId))) : undefined;
    const decided = await request(`/api/scopes/${scope.id}/changes/decide`, { method: 'POST', body: JSON.stringify({ changeSetId: changeSet.id, nodeId, decision, ...(expected ? { expected } : {}) }) });
    const accepted = (change) => change.status === 'accepted' && (!nodeId || change.nodeId === nodeId);
    // Reload the open page only when its own change was written; a stale one leaves the author's text alone.
    const openAccepted = touchesOpen && decided.changes.some((change) => change.nodeId === original.id && accepted(change));
    state.graph = await request('/api/project/graph');
    if (decided.changes.some((change) => change.kind === 'set-layout' && accepted(change))) await refreshDesign();
    if (openAccepted) await reloadChangedSource(original, version);
    const [contracts] = await Promise.all([contractsFor(scope.id), fetchThread(thread)]);
    if (state.scope?.id === scope.id) { state.changeSet = decided; state.contracts = contracts; }
    thread.notice = '';
    refreshPending();
    renderNode({ replaceSource: false });
    renderTurns();
    if (state.scope?.id === scope.id && decided.changes.some(accepted)) await build();
  } catch (error) { thread.notice = error.message; if (thread === threadFor()) renderTurns(); }
}

/** Updates the editor after an explicit decision if the original buffer is still on screen. */
async function reloadChangedSource(original, version) {
  if (state.node !== original || state.sourceVersion !== version) return;
  const node = await request(`/api/nodes/${original.id}`);
  if (state.node !== original || state.sourceVersion !== version) return;
  state.node = node; state.sourceDirty = false;
  renderNode();
}

/**
 * Rolls back a contract's accepted change through the engine, which refuses if
 * what it changed has changed since. The workspace then reloads and typesets
 * the scope again, so the proof on screen matches what was restored.
 *
 * @param {string} contractId
 * @param {string | null} nodeId  The piece whose change is rolled back; `null` for a section's layout change.
 * @param {{ layout?: boolean }} [options]  `layout` when the change was to the publication profile.
 */
async function revert(contractId, nodeId, { layout = false } = {}) {
  // Rolling back a layout change restores the profile, not the open piece's text.
  const scope = state.scope; const thread = threadFor(); const original = state.node;
  const version = state.sourceVersion;
  const touchesOpen = !layout && original?.id === nodeId;
  if (touchesOpen && state.sourceDirty
    && !await confirmAction('Restore the previous text?', 'The restored text will replace your current unsaved Markdown.', 'Restore text', 'Keep editing')) return;
  if (thread !== threadFor() || state.sourceVersion !== version) return;
  $('#turns').querySelectorAll('.decision-revert').forEach((button) => { button.disabled = true; });
  try {
    // A rollback replaces canonical text, so it is explicit Apply on the accepted changes this history lists (D-038).
    const listed = state.contracts?.get(contractId);
    const expected = reviewedChanges((listed?.changes || []).filter((change) => change.status === 'accepted' && (!nodeId || change.nodeId === nodeId)));
    await request(`/api/contracts/${contractId}/revert`, { method: 'POST', body: JSON.stringify({ nodeId, expected }) });
    state.graph = await request('/api/project/graph');
    if (layout) await refreshDesign();
    if (touchesOpen) await reloadChangedSource(original, version);
    const [contracts] = await Promise.all([contractsFor(scope.id), fetchThread(thread)]);
    if (state.scope?.id === scope.id) state.contracts = contracts;
    thread.notice = '';
    renderNode({ replaceSource: false });
    renderTurns(); refreshPending();
    if (state.scope?.id === scope.id) await build();
  } catch (error) { thread.notice = error.message; if (thread === threadFor()) renderTurns(); }
}

/** Uploads the author-selected files to the current project. */
async function uploadAttachments(files) {
  if (!files.length) return; $('#attachment-state').textContent = 'Uploading…';
  try {
    const attachments = await Promise.all(files.map(async (file) => ({ name: file.name, contentBase64: (await new Promise((resolve, reject) => { const reader = new FileReader(); reader.onerror = reject; reader.onload = () => resolve(String(reader.result).split(',', 2)[1]); reader.readAsDataURL(file); })) })));
    const created = await request('/api/project/attachments', { method: 'POST', body: JSON.stringify({ attachments }) });
    const duplicates = created.filter((record) => record.duplicateOf).length;
    let notice = '';
    if (duplicates === 1) notice = 'One file matches an earlier upload in this book.';
    if (duplicates > 1) notice = `${duplicates} files match earlier uploads in this book.`;
    state.attachments = await request('/api/project/attachments');
    renderAttachments();
    $('#attachment-state').textContent = notice;
    // With the converter configured, new uploads wait to be converted; convert them now, one at a time.
    const waiting = created.filter((record) => record.contextState === 'awaiting-extraction').map((record) => record.id);
    if (waiting.length) await convertAttachments(waiting, notice);
  } catch (error) { $('#attachment-state').textContent = error.message; } finally { $('#attachment-input').value = ''; }
}

/** Converts stored attachments one at a time; each result still needs the author's review. */
async function convertAttachments(ids, notice = '') {
  ids = ids.filter((id) => !convertingAttachments.has(id));
  if (!ids.length) return;
  ids.forEach((id) => { convertingAttachments.add(id); conversionErrors.delete(id); });
  renderAttachments();
  let failures = 0;
  for (const [index, id] of ids.entries()) {
    $('#attachment-state').textContent = ids.length > 1 ? `Converting ${index + 1} of ${ids.length}…` : 'Converting…';
    try { await request(`/api/project/attachments/${id}/convert`, { method: 'POST' }); }
    catch (error) { failures += 1; conversionErrors.set(id, error.message); }
  }
  let refreshError = '';
  try { state.attachments = await request('/api/project/attachments'); }
  catch (error) { refreshError = `Attachments could not be refreshed: ${error.message}`; }
  ids.forEach((id) => convertingAttachments.delete(id));
  renderAttachments();
  const summary = failures ? `${plural(failures, 'file')} could not be converted. See the file list.` : '';
  $('#attachment-state').textContent = [summary, refreshError, notice].filter(Boolean).join(' ');
}

/** Previews the exact bytes and binds the next approval to their hash. */
async function previewAttachment(id) {
  const dialog = $('#attachment-review');
  const status = $('#attachment-review-status');
  const approve = $('#approve-excerpt');
  const text = $('#attachment-excerpt');
  const ticket = Symbol();
  dialog.previewTicket = ticket;
  $('#attachment-title').textContent = 'Review document excerpt';
  approve.disabled = true;
  approve.textContent = 'Use this excerpt in chat';
  text.textContent = '';
  status.textContent = 'Loading excerpt…';
  if (!dialog.open) dialog.showModal();
  try {
    const preview = await request(`/api/project/attachments/${id}/excerpt`);
    if (!dialog.open || dialog.previewTicket !== ticket) return;
    $('#attachment-title').textContent = preview.name;
    text.textContent = preview.excerpt;
    status.textContent = '';
    approve.disabled = false;
    approve.onclick = async () => {
      approve.disabled = true;
      status.textContent = 'Approving excerpt…';
      try {
        await request(`/api/project/attachments/${id}/approve`, { method: 'POST', body: JSON.stringify({ hash: preview.hash }) });
        state.attachments = await request('/api/project/attachments');
        if (dialog.open && dialog.previewTicket === ticket) dialog.close();
        renderAttachments();
      } catch (error) {
        if (dialog.open && dialog.previewTicket === ticket) {
          status.textContent = error.message;
          if (error.code === 'STALE_SOURCE') {
            approve.textContent = 'Reload excerpt';
            approve.onclick = () => previewAttachment(id);
          }
          approve.disabled = false;
        }
      }
    };
  } catch (error) {
    if (dialog.open && dialog.previewTicket === ticket) status.textContent = error.message;
  }
}

/**
 * Opens the "Add to manuscript" dialog for a converted upload (D-036). Frige computes the outline
 * of likely piece openings; the author picks the lines where pieces start, edits titles and an
 * optional section, and Frige copies each span of the document verbatim into new pieces, applied
 * at once with one-step undo.
 *
 * @param {string} id  The attachment id.
 */
async function openImport(id) {
  const dialog = $('#import-dialog'); const status = $('#import-status'); const list = $('#import-rows');
  const submit = $('#import-submit'); const section = $('#import-section');
  const ticket = Symbol(); dialog.importTicket = ticket;
  $('#import-title').textContent = 'Add to manuscript';
  list.replaceChildren(); status.textContent = 'Finding where pieces start…'; submit.disabled = true; submit.hidden = false; submit.textContent = 'Add pieces';
  $('#import-undo').hidden = true;
  if (!dialog.open) dialog.showModal();
  try {
    const outline = await request(`/api/project/attachments/${id}/outline`);
    if (!dialog.open || dialog.importTicket !== ticket) return;
    $('#import-title').textContent = `Add “${outline.name}” to the manuscript`;
    const rows = outlineRows(outline.outline);
    if (!rows.length) { status.textContent = 'No likely piece openings were found in this document.'; return; }
    const key = newImportKey();
    renderRows(document, list, rows, (count) => { submit.disabled = count === 0; status.textContent = `${plural(count, 'piece')} will be added.`; });
    submit.onclick = async () => {
      let body;
      try { body = importBody(rows, { attachment: id, section: section.value, key }); } catch (error) { status.textContent = error.message; return; }
      submit.disabled = true; status.textContent = 'Preparing the import…';
      try {
        // The plan is stored as a pending contract (D-038, H2.5): nothing is added until the author applies it.
        const contract = await request('/api/project/import', { method: 'POST', body: JSON.stringify(body) });
        const pieces = importPieces(contract);
        const change = contract.changes.find((entry) => entry.kind === 'import-pieces');
        status.textContent = `Review: ${plural(pieces.length, 'piece')} will be added to the manuscript and the table of contents. Nothing changes until you apply it.`;
        list.replaceChildren(pieceList(document, pieces));
        submit.textContent = 'Apply'; submit.disabled = false;
        submit.onclick = async () => {
          submit.disabled = true; status.textContent = 'Adding pieces…';
          try {
            // Explicit Apply, bound to this plan: the Programme's hashes and the digest of the pieces shown.
            const decided = await request(`/api/scopes/${encodeURIComponent(contract.scopeId || 'book')}/changes/decide`, { method: 'POST', body: JSON.stringify({ changeSetId: contract.id, decision: 'accept', expected: reviewedChanges([change]) }) });
            const applied = decided.changes.find((entry) => entry.kind === 'import-pieces');
            if (applied?.status !== 'accepted') { status.textContent = applied?.error || 'The import was not applied.'; submit.hidden = true; await afterImport(); return; }
            status.textContent = `Added ${plural(pieces.length, 'piece')} to the manuscript and the table of contents.`;
            submit.hidden = true;
            const undo = $('#import-undo'); undo.hidden = false; undo.disabled = false;
            undo.onclick = async () => {
              undo.disabled = true; status.textContent = 'Undoing the import…';
              // An undo is explicit Apply on the accepted import (D-038).
              try { await request(`/api/contracts/${contract.id}/revert`, { method: 'POST', body: JSON.stringify({ expected: reviewedChanges([applied]) }) }); status.textContent = 'The import was undone.'; undo.hidden = true; await afterImport(); }
              catch (error) { status.textContent = importErrorText(error); undo.disabled = false; }
            };
            await afterImport();
          } catch (error) { status.textContent = importErrorText(error); submit.disabled = false; }
        };
      } catch (error) { status.textContent = importErrorText(error); submit.disabled = false; }
    };
  } catch (error) { if (dialog.open && dialog.importTicket === ticket) status.textContent = importErrorText(error); }
}

/** Reloads the book, the tree and the book conversation after an import or its undo. */
async function afterImport() {
  try {
    state.graph = await request('/api/project/graph');
    renderNodes(); refreshPending();
    if (state.scope?.id === 'book') {
      const thread = threadFor();
      const [contracts, changeSet] = await Promise.all([contractsFor('book'), request('/api/scopes/book/changes'), fetchThread(thread)]);
      if (state.scope?.id === 'book') { state.contracts = contracts; state.changeSet = changeSet; renderTurns(); }
    }
  } catch (error) { $('#attachment-state').textContent = `The book could not be refreshed: ${error.message}`; }
}

// Typesetting only reads the manuscript, so it needs no confirmation.
/** Creates or compiles the build used in the current workflow. */
async function build({ wholeBook = false } = {}) {
  const scope = wholeBook ? scopeFor('book') : state.scope || scopeFor('book'); const plan = buildPlan(scope);
  const buttons = [$('#build'), $('#build-book')]; buttons.forEach((button) => { button.disabled = true; });
  (wholeBook ? $('#build-book') : $('#build')).textContent = 'Typesetting…';
  try {
    state.build = await request('/api/project/build', { method: 'POST', body: JSON.stringify({ scopeId: scope.id, mode: plan.mode }) });
    [state.pageMap, state.referenceMap] = await Promise.all([request('/api/project/page-map'), request('/api/project/reference-map')]);
    renderBuild(state.build); renderNodes(); renderNodePages(); renderLiveBuild(); refreshPreflight();
    // A successful proof is recorded on the contracts it typeset; show that beside the accepted change.
    // Re-render the thread only if a proof record changed, so a proof finishing does not
    // discard an answer the author is typing, and never into a conversation opened meanwhile.
    const shown = state.scope; const contracts = shown ? await contractsFor(shown.id) : null;
    if (contracts && state.scope?.id === shown.id && proofsOf(contracts) !== proofsOf(state.contracts)) { state.contracts = contracts; renderTurns(); }
  } catch (error) {
    // A failed request is shown open, as a failed compile is, so the reason is not hidden behind a collapsed row.
    $('#build-state').textContent = error.message; $('#build-log').textContent = 'Showing the previous proof.'; $('#build-log-section').open = true;
  } finally {
    buttons.forEach((button) => { button.disabled = false; });
    $('#build').textContent = buildPlan(state.scope || scopeFor('book')).label; $('#build-book').textContent = 'Whole book';
  }
}

/** Requests a new proof for the current project and updates its display. */
async function sendLiveBuild() {
  const scope = state.scope || scopeFor('book');
  if (!proofIsCurrent()) return;
  if (!await confirmAction('Stage this proof?', `Stage the proof for “${scope.title}” for the live build.`, 'Stage proof')) return;
  if (state.scope?.id !== scope.id || !proofIsCurrent()) return;
  const button = $('#send-live-build'); button.disabled = true; button.textContent = 'Staging…';
  try { state.liveBuild = await request('/api/project/live-build', { method: 'POST', body: JSON.stringify({ scopeId: scope.id }) }); renderLiveBuild(); }
  catch (error) { $('#live-build-state').textContent = error.message; }
  finally { button.textContent = 'Stage for live build'; renderLiveBuild(); }
}

/** Refreshes the current view or project data from its owner. */
async function refresh() {
  const priorScope = state.scope?.id || 'book';
  state.graph = await request('/api/project/refresh', { method: 'POST', body: '{}' }); renderNodes();
  const scope = scopeFor(priorScope) || scopeFor('book');
  if (scope?.anchorNodeId) await loadNode(scope.anchorNodeId, scope.id);
}

/** Disables the composer while the open conversation is completed or abandoned. */
function renderComposer() {
  if (!state.scope) return;
  const thread = threadFor();
  const input = $('#message');
  const closed = sessions.closed();
  input.disabled = closed; $('#attach').disabled = closed;
  input.readOnly = state.sending === thread && Boolean(thread.optimistic);
  if (input.value !== thread.message) input.value = thread.message;
  input.placeholder = closed ? 'This conversation is closed. Reopen it to keep talking.' : 'Message…';
  $('#turn-form [type="submit"]').disabled = closed || !thread.ready || Boolean(state.sending);
  renderPassageChip(); sizeComposer();
  // The composer names the conversation too, so a message never goes to an unseen one.
  if (state.scope) $('#composer-scope').textContent = `To ${scopeSubject(state.scope).short}${sessions.suffix()}`;
}

// A scope's named conversations (D-027): the switcher, actions and sheets live in sessions.js. Switching
// reloads only the thread, so the open scope, the source editor and its unsaved text are untouched.
const sessions = connectSessions({
  request,
  getChangeSet: () => state.changeSet,
  /** Loads the chosen conversation's thread; a result that arrives after the author moved on is dropped. */
  onSwitch: async (conversationId) => {
    const scope = state.scope;
    const thread = threadFor(scope.id, conversationId);
    renderComposer(); renderTurns(); renderEditorState();
    await fetchThread(thread);
    if (state.scope?.id !== scope.id || sessions.id() !== conversationId) return;
    renderTurns();
  },
  onChange: renderComposer,
  onSwitchError: () => { renderComposer(); renderTurns(); renderEditorState(); },
});

/** Initializes the workspace with its selected source and controls. */
async function bootstrap() {
  if (igorConversation !== null) {
    if (/^[a-z0-9]{12}$/.exec(igorConversation)?.[0] !== igorConversation || query.has('book') || query.has('project')) {
      throw new Error('Open this workspace from its Igor conversation.');
    }
    const reply = await fetch(`${appBase()}/api/stex/book-session/v1/${igorConversation}`, { cache: 'no-store' });
    const scope = await reply.json();
    if (reply.status === 403 && scope.code === 'PROJECT_LOCKED') book = scope.book;
    if (!reply.ok) throw Object.assign(new Error(scope.error || 'The book session is unavailable.'), { code: scope.code });
    if (scope.schemaVersion !== 'stex.workspace.book-session.v1' || scope.conversationId !== igorConversation) throw new Error('The book session is unavailable.');
    book = scope.book;
  }
  if (!book) { location.replace('/frige/'); return; }
  addBookLinks();
  const [graph, attachments, buildState, liveBuild, pageMap, referenceMap] = await Promise.all([
    request('/api/project/graph'),
    request('/api/project/attachments').catch((error) => { $('#attachment-state').textContent = error.message; return []; }),
    ...['/api/project/build', '/api/project/live-build', '/api/project/page-map', '/api/project/reference-map'].map((url) => request(url)),
  ]);
  Object.assign(state, { graph, attachments, build: buildState, liveBuild, pageMap, referenceMap });
  const design = await requestDesign();
  Object.assign(state, { design: design.design, designHash: design.hash, defaultDesignHash: design.defaultHash, trimSizes: design.trimSizes, canRestorePrevious: Boolean(design.canRestorePrevious) });
  $('#book-title').textContent = state.graph.book?.title || book.replaceAll('-', ' ');
  renderNodes(); renderAttachments();
  state.viewer = await createProofViewer($('#proof-viewer'), { describePage, /** Handles proof navigation for a selected page. */ onSelectPage: (number, nodeId) => loadNode(nodeId, nodeId) });
  // The address names the open scope; an unknown or retired one opens the whole book, and the address is corrected.
  const initial = scopeFor(new URLSearchParams(location.search).get('scope') || 'book') || scopeFor('book');
  // A reload keeps the entry's position, so Back and Forward still line up with it.
  shownIndex = Number.isInteger(history.state?.index) ? history.state.index : 0;
  if (initial?.anchorNodeId) await loadNode(initial.anchorNodeId, initial.id, { history: 'replace' });
  renderBuild(state.build); renderLiveBuild(); refreshPreflight(); refreshIgor(); refreshPending();
  addEventListener('popstate', (event) => { followHistory(event).catch((error) => { $('#navigation-status').textContent = error.message; }); });
  // Touch selection handles fire no key or mouse events; the document's selection change covers them.
  document.addEventListener('selectionchange', () => { if (document.activeElement === $('#source')) renderEditorState(); });
  // Navigator: filter by title or file; Enter opens the first match; Escape clears.
  $('#tree-filter').addEventListener('input', () => { state.filter = $('#tree-filter').value; renderNodes(); });
  $('#tree-filter').addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && state.filter) { event.preventDefault(); $('#tree-filter').value = ''; state.filter = ''; renderNodes(); }
    if (event.key === 'Enter') { event.preventDefault(); $('#book-tree .tree-piece')?.click(); }
  });
  $('#book-tree').addEventListener('keydown', treeKeys);
  // Editor: the position and the passage bar follow the selection; Ctrl or Cmd + S saves. No other key is taken from text editing.
  for (const type of ['select', 'keyup', 'mouseup', 'focus']) $('#source').addEventListener(type, renderEditorState);
  $('#source').addEventListener('keydown', (event) => {
    if ((event.ctrlKey || event.metaKey) && !event.shiftKey && !event.altKey && event.key.toLowerCase() === 's') { event.preventDefault(); if (state.sourceDirty) saveSource(); }
  });
  $('#passage-bar').addEventListener('click', (event) => { const action = event.target.closest('button[data-action]')?.dataset.action; if (action) choosePassageAction(action); });
  $('#open-design').addEventListener('click', () => toggleDesign()); $('#design-cancel').addEventListener('click', () => toggleDesign(false)); $('#design-panel').addEventListener('submit', saveDesign);
  $('#design-discard').addEventListener('click', discardDesign);
  $('#design-house').addEventListener('click', () => changeHouseStyle('house')); $('#design-restore').addEventListener('click', () => changeHouseStyle('restore'));
  $('#design-panel').addEventListener('input', () => { state.designVersion += 1; state.designDirty = true; $('#design-discard').hidden = false; });
  $('#turn-form').addEventListener('submit', sendTurn);
  // Settings is a disclosure holding one link, to the shared Company screen
  // (/igor/team?app=frige, served by Igor); a click anywhere else closes it.
  document.addEventListener('click', (event) => { if (!$('#settings-menu').contains(event.target)) $('#settings-menu').open = false; });
  // Escape closes it with focus back on its summary, like the session menus.
  $('#settings-menu').addEventListener('keydown', (event) => { if (event.key === 'Escape' && $('#settings-menu').open) { event.stopPropagation(); $('#settings-menu').open = false; $('#settings-menu > summary').focus(); } });
  // Enter sends; Shift+Enter starts a new line; the box grows with its text.
  $('#message').addEventListener('keydown', (event) => { if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) { event.preventDefault(); sendTurn(); } });
  $('#message').addEventListener('input', (event) => { threadFor().message = event.target.value; sizeComposer(); });
  $('#show-thread').addEventListener('click', () => setView('thread')); $('#show-source').addEventListener('click', () => setView('source'));
  // The phone tabs (workspace.js) choose the same two modes.
  document.addEventListener('frige:set-mode', (event) => { if (state.scope && (event.detail === 'thread' || event.detail === 'source')) setView(event.detail); });
  // The segmented switch is a tablist: arrow keys move between its two tabs.
  $('.view-switch').addEventListener('keydown', (event) => {
    const keys = { ArrowLeft: 'source', ArrowUp: 'source', Home: 'source', ArrowRight: 'thread', ArrowDown: 'thread', End: 'thread' };
    if (!(event.key in keys) || event.altKey || event.ctrlKey || event.metaKey) return;
    event.preventDefault(); setView(keys[event.key]); $(`#show-${keys[event.key]}`).focus();
  });
  $('#save-source').addEventListener('click', saveSource); $('#build').addEventListener('click', () => build()); $('#build-book').addEventListener('click', () => build({ wholeBook: true }));
  connectRevisionHistory({
    request,
    getNode: () => state.node,
    canChange: (node) => node === state.node && !state.sourceDirty && !$('#save-source').disabled,
    onRestore: applySourceWrite,
  });
  $('#send-live-build').addEventListener('click', sendLiveBuild); $('#refresh').addEventListener('click', refresh);
  $('#attach').addEventListener('click', () => $('#attachment-input').click()); $('#attachment-input').addEventListener('change', () => uploadAttachments([...$('#attachment-input').files]));
  $('#source').addEventListener('input', () => {
    state.sourceVersion += 1;
    const first = !state.sourceDirty; state.sourceDirty = true;
    if ($('#save-state').textContent !== 'Unsaved Markdown changes') $('#save-state').textContent = 'Unsaved Markdown changes';
    renderLiveBuild(); renderStatus(); renderEditorState();
    // The tree marks the piece with unsaved edits; it is rebuilt only when that first becomes true.
    if (first) renderNodes();
  });
  $('#node-pages').addEventListener('click', () => { const mapped = nodePages(state.node.id); if (mapped) showPdfPage(mapped.firstPage); });
}

/**
 * Replaces the workstation with a password prompt for a protected project.
 * Frige checks the password and sets an unlock cookie; the page then reloads
 * and opens normally. Nothing of the project is loaded before that.
 */
function renderUnlock() {
  const form = document.createElement('form');
  form.className = 'unlock-panel';
  form.innerHTML = `<p class="eyebrow">Password protected</p><h1></h1>
    <p>This project has its own password. Enter it to open the manuscript, proofs and editorial threads.</p>
    <label for="project-password">Project password</label>
    <input id="project-password" name="password" type="password" autocomplete="current-password" required maxlength="1024">
    <div class="unlock-actions"><button class="quiet-button" type="submit">Open project</button><a class="quiet-button" href="${appBase()}/">Book projects</a></div>
    <p class="unlock-state" role="status" aria-live="polite"></p>`;
  form.querySelector('h1').textContent = (book || 'Project').replaceAll('-', ' ');
  const input = form.querySelector('input'); const button = form.querySelector('button'); const status = form.querySelector('.unlock-state');
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    button.disabled = true; status.textContent = 'Checking…'; status.classList.remove('failed');
    try {
      const response = await fetch(`${appBase()}/api/stex/access/v1/unlock`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ kind: 'book', id: book, password: input.value }) });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload.error || 'The project could not be unlocked.');
      status.textContent = 'Opening…'; location.reload();
    } catch (error) {
      status.textContent = error.message; status.classList.add('failed');
      button.disabled = false; input.select();
    }
  });
  document.querySelector('main').replaceChildren(form);
  input.focus();
}

bootstrap().catch((error) => {
  if (error.code === 'PROJECT_LOCKED') { renderUnlock(); return; }
  // The server reads these files fresh from disk, so a server started before an update serves a page it cannot answer.
  const stale = error.message === 'Unknown API route.';
  $('.studio-shell').classList.add('hidden');
  $('.workspace-views').classList.add('hidden');
  $('#recovery-status').textContent = stale ? 'Restart the local Frige server, then retry opening the book.' : error.message;
  $('#workstation-recovery').classList.remove('hidden');
  $('#retry-workstation').addEventListener('click', () => location.reload(), { once: true });
  $('#retry-workstation').focus();
});

// Protect both editable parts of the workstation when leaving the page.
addEventListener('beforeunload', (event) => {
  if (state.sourceDirty || state.designDirty || state.sending || [...state.threads.values()].some((thread) => thread.message || thread.passage || thread.answers.size)) {
    event.preventDefault(); event.returnValue = '';
  }
});
