/**
 * Pantheon landing picker. Igor owns these authenticated reads. Links use fixed
 * same-origin routes, and returned titles are always rendered as inert text.
 */

const PROJECTS = '/igor/api/directory/v1/projects';
const CONVERSATIONS = '/igor/api/conversations';
const MAX_REPLY_BYTES = 4_000_000;
const RECENT_LIMIT = 8;
const PROJECT_ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
const BOOK_REF = /^stex:\/\/frige\/project\/([a-z0-9][a-z0-9-]{0,62})$/;
const CONVERSATION_ID = /^[a-z0-9]{12}$/;

/** @typedef {{ title: string, href?: string, books?: string[], note?: string }} PickerRow */

/**
 * Builds picker entries from Suite's authorized list. Only known Frige book
 * references become links, and Frige still authorizes access to each book.
 * @param {unknown} data The project-directory list reply.
 * @param {boolean} frigeActive Whether this Pantheon host mounts Frige.
 * @returns {PickerRow[]} Display entries in Suite's order.
 * @throws {Error} If the data needed by the picker is malformed.
 */
export function projectRows(data, frigeActive) {
  if (data?.schemaVersion !== 'stex.platform.project-directory.v1'
    || !Array.isArray(data.projects) || data.projects.length > 2_000) {
    throw new Error('Invalid directory reply.');
  }
  return data.projects.map((project) => {
    if (typeof project?.id !== 'string' || PROJECT_ID.exec(project.id)?.[0] !== project.id
      || project.reference !== `stex://suite/project/${project.id}`
      || !validTitle(project.title, 200) || !Array.isArray(project.resources) || project.resources.length > 16) {
      throw new Error('Invalid project.');
    }
    const books = new Set();
    for (const resource of project.resources) {
      if (resource?.kind !== 'book' || typeof resource.ref !== 'string') continue;
      const match = BOOK_REF.exec(resource.ref);
      if (match?.[0] === resource.ref) books.add(match[1]);
    }
    if (frigeActive && books.size === 1) {
      return { title: project.title, href: bookHref([...books][0]) };
    }
    if (frigeActive && books.size > 1) return { title: project.title, books: [...books] };
    return { title: project.title, note: books.size ? 'Frige is unavailable on this host.' : 'No linked Frige book.' };
  });
}

/**
 * Selects the newest active conversation summaries from Igor, in the order
 * Igor supplies. Archived conversations remain available in Igor.
 * @param {unknown} data Igor's conversation-list reply.
 * @returns {PickerRow[]} Up to eight conversation links.
 * @throws {Error} If a displayed summary is malformed.
 */
export function conversationRows(data) {
  if (!Array.isArray(data?.conversations) || data.conversations.some((entry) => typeof entry?.archived !== 'boolean')) {
    throw new Error('Invalid conversation list.');
  }
  return data.conversations.filter((conversation) => !conversation.archived).slice(0, RECENT_LIMIT)
    .map((conversation) => {
      if (typeof conversation.id !== 'string' || conversation.id.length !== 12 || !CONVERSATION_ID.test(conversation.id)
        || !validTitle(conversation.title, 120)) throw new Error('Invalid conversation.');
      return { title: conversation.title, href: `/igor/c/${conversation.id}` };
    });
}

/**
 * Validates a title before it is given to textContent.
 * @param {unknown} title The title from an owner response.
 * @param {number} max Maximum number of Unicode code points.
 * @returns {boolean} Whether the title is usable.
 */
function validTitle(title, max) {
  return typeof title === 'string' && title.trim().length > 0 && Array.from(title).length <= max;
}

/**
 * Builds Frige's stable workstation URL from a validated identifier.
 * @param {string} book Frige book ID.
 * @returns {string} Same-origin book route.
 */
function bookHref(book) {
  return `/frige/?book=${book}`;
}

/**
 * Reads one bounded answer from Igor. A redirect, timeout or error leaves the
 * panel in its retryable state.
 * @param {string} endpoint One of the fixed Igor routes.
 * @returns {Promise<unknown>} Decoded JSON.
 */
async function readJson(endpoint) {
  const response = await fetch(endpoint, {
    cache: 'no-store', credentials: 'same-origin', redirect: 'error',
    headers: { accept: 'application/json' }, signal: AbortSignal.timeout(5_000),
  });
  if (!response.ok || !response.body) throw new Error('Igor data unavailable.');
  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let bytes = 0;
  let json = '';
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.length;
      if (bytes > MAX_REPLY_BYTES) throw new Error('Igor data exceeds the picker limit.');
      json += decoder.decode(value, { stream: true });
    }
    return JSON.parse(json + decoder.decode());
  } finally {
    await reader.cancel().catch(() => {});
  }
}

/**
 * Builds one inert list entry. When a project has several books, the person
 * picks a link explicitly.
 * @param {Document} document The document that owns the panel.
 * @param {PickerRow} row A validated picker entry.
 * @returns {HTMLLIElement} The list item.
 */
function rowItem(document, row) {
  const item = document.createElement('li');
  const content = document.createElement(row.href ? 'a' : 'div');
  content.className = 'picker-row';
  if (row.href) content.href = row.href;
  const title = document.createElement('span');
  title.className = 'picker-row-title';
  title.textContent = row.title;
  content.append(title);
  if (row.note) {
    const note = document.createElement('span');
    note.className = 'stex-meta';
    note.textContent = row.note;
    content.append(note);
  }
  if (row.books) {
    const books = document.createElement('div');
    books.className = 'picker-book-links';
    for (const book of row.books) {
      const link = document.createElement('a');
      link.href = bookHref(book);
      link.textContent = `Open book ${book}`;
      books.append(link);
    }
    content.append(books);
  }
  item.append(content);
  return item;
}

/**
 * Starts a panel read and binds its private retry action. The panel keeps its
 * own pending state, so a retry cannot send an extra request or affect the
 * other panel. Focus returns to the heading if a successful retry hides the
 * focused button.
 * @param {Element} panel The panel containing the heading, live status, rows and retry.
 * @param {{ endpoint: string, rows: (value: unknown) => PickerRow[], loading: string, empty: string, error: string }} options Display configuration.
 * @param {(endpoint: string) => Promise<unknown>} request The owner read.
 * @returns {Promise<void>} Settles after the initial result is rendered.
 */
function loadPanel(panel, options, request) {
  const status = panel.querySelector('[data-picker-status]');
  const list = panel.querySelector('[data-picker-rows]');
  const retry = panel.querySelector('[data-picker-retry]');
  let pending = false;

  /** Replaces the state of just this panel after one read. */
  async function load() {
    if (pending) return;
    pending = true;
    retry.setAttribute('aria-disabled', 'true');
    status.textContent = options.loading;
    try {
      const rows = options.rows(await request(options.endpoint));
      list.replaceChildren(...rows.map((row) => rowItem(panel.ownerDocument, row)));
      list.hidden = rows.length === 0;
      status.textContent = rows.length ? '' : options.empty;
      if (panel.ownerDocument.activeElement === retry) panel.querySelector('h2').focus();
      retry.hidden = true;
    } catch {
      status.textContent = options.error;
      retry.hidden = false;
    } finally {
      retry.removeAttribute('aria-disabled');
      pending = false;
    }
  }

  retry.addEventListener('click', load);
  return load();
}

/**
 * Loads each list independently from the existing same-origin Igor proxy.
 * @param {Element} root The picker list container.
 * @param {(endpoint: string) => Promise<unknown>} [request] The owner read.
 * @returns {Promise<void[]>} Both panels settle independently.
 */
export function startPicker(root, request = readJson) {
  const frigeActive = root.dataset.frigeActive === 'true';
  return Promise.all([
    loadPanel(root.querySelector('[data-picker-projects]'), {
      endpoint: PROJECTS, rows: (data) => projectRows(data, frigeActive),
      loading: 'Loading projects?', empty: 'No accessible projects.', error: 'Projects could not be loaded.',
    }, request),
    loadPanel(root.querySelector('[data-picker-conversations]'), {
      endpoint: CONVERSATIONS, rows: conversationRows,
      loading: 'Loading recent conversations?', empty: 'No recent conversations.',
      error: 'Recent conversations could not be loaded.',
    }, request),
  ]);
}

const picker = globalThis.document?.querySelector('[data-picker]');
if (picker) void startPicker(picker);
