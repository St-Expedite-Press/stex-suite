/**
 * Pantheon landing picker. Igor owns these authenticated reads. Links use fixed
 * same-origin routes, and returned titles are always rendered as inert text.
 */

const PROJECTS = '/igor/api/directory/v1/projects';
const CONVERSATIONS = '/igor/api/conversations';
const START = '/igor/api/directory/v1/start';
const MAX_REPLY_BYTES = 4_000_000;
const RECENT_LIMIT = 8;
const PROJECT_ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
const BOOK_REF = /^stex:\/\/frige\/project\/([a-z0-9][a-z0-9-]{0,62})$/;
const CONVERSATION_ID = /^[a-z0-9]{12}$/;

/** @typedef {{ title: string, href?: string, projectId?: string, books?: string[], note?: string }} PickerRow */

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
    if (frigeActive && books.size) {
      const selected = [...books];
      return {
        title: project.title, projectId: project.id, books: selected,
        ...(selected.length === 1 ? { href: bookHref(selected[0]) } : {}),
      };
    }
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
      const href = conversationHref(conversation.id);
      if (!href || !validTitle(conversation.title, 120)) throw new Error('Invalid conversation.');
      return { title: conversation.title, href };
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
 * Builds Igor's conversation URL from a validated identifier.
 * @param {unknown} id Igor conversation ID from an owner reply.
 * @returns {string | null} Same-origin conversation route or a refusal.
 */
function conversationHref(id) {
  return typeof id === 'string' && id.length === 12 && CONVERSATION_ID.test(id) ? `/igor/c/${id}` : null;
}

/**
 * Requests one bounded answer from Igor. A redirect, timeout or error leaves
 * the initiating control retryable.
 * @param {string} endpoint One of the fixed Igor routes.
 * @param {object} [body] The explicit project conversation start, when supplied.
 * @returns {Promise<unknown>} Decoded JSON.
 */
async function requestJson(endpoint, body) {
  const headers = { accept: 'application/json' };
  const options = { cache: 'no-store', credentials: 'same-origin', redirect: 'error', signal: AbortSignal.timeout(5_000), headers };
  if (body) {
    headers['content-type'] = 'application/json';
    options.method = 'POST';
    options.body = JSON.stringify(body);
  }
  const response = await fetch(endpoint, options);
  if (!response.ok || !response.body || (body && ![200, 201].includes(response.status))) {
    throw new Error('Igor data unavailable.');
  }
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
 * Adds a per-book conversation entry. Losing the answer can occur after Igor
 * saved it, so retries reuse the key only for this exact selection.
 * @param {Document} document The document that owns the controls.
 * @param {string} projectId The Suite project ID.
 * @param {string} book The selected Frige book ID.
 * @param {string} title The project title for the accessible action name.
 * @param {(endpoint: string, body?: object) => Promise<unknown>} request The Igor request.
 * @param {(route: string) => void} navigate Opens a verified response route.
 * @returns {HTMLDivElement} The action and its live status.
 */
function startWithIgor(document, projectId, book, title, request, navigate) {
  const action = document.createElement('div');
  action.className = 'picker-start';
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'stex-button stex-button--secondary';
  button.textContent = 'Start with Igor';
  button.setAttribute('aria-label', `Start with Igor on ${title}`);
  const status = document.createElement('span');
  status.className = 'stex-meta';
  status.setAttribute('role', 'status');
  action.append(button, status);

  let idempotencyKey;
  let pending = false;
  button.addEventListener('click', async () => {
    if (pending) return;
    pending = true;
    button.setAttribute('aria-disabled', 'true');
    status.textContent = 'Opening conversation?';
    try {
      idempotencyKey ??= globalThis.crypto.randomUUID();
      const reply = await request(START, { projectId, bookRef: `stex://frige/project/${book}`, idempotencyKey });
      const route = conversationHref(reply?.conversation?.id);
      if (!route || route !== reply.route) throw new Error('Invalid conversation route.');
      navigate(route);
    } catch {
      status.textContent = 'Conversation could not be opened. Try again.';
      button.textContent = 'Retry with Igor';
      button.setAttribute('aria-label', `Retry with Igor on ${title}`);
      button.removeAttribute('aria-disabled');
      pending = false;
    }
  });
  return action;
}

/**
 * Builds one inert list entry. When a project has several books, the person
 * picks an action for a specific book.
 * @param {Document} document The document that owns the panel.
 * @param {PickerRow} row A validated picker entry.
 * @param {(endpoint: string, body?: object) => Promise<unknown>} request The Igor request.
 * @param {(route: string) => void} navigate Opens a verified response route.
 * @returns {HTMLLIElement} The list item.
 */
function rowItem(document, row, request, navigate) {
  const item = document.createElement('li');
  const content = document.createElement(row.href && !row.books ? 'a' : 'div');
  content.className = 'picker-row';
  if (row.href && !row.books) content.href = row.href;
  const title = document.createElement(row.href && row.books ? 'a' : 'span');
  if (row.href && row.books) title.href = row.href;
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
      if (!row.href) {
        const link = document.createElement('a');
        link.href = bookHref(book);
        link.textContent = `Open book ${book}`;
        books.append(link);
      }
      const actionTitle = row.books.length === 1 ? row.title : `${row.title}, open ${book}`;
      books.append(startWithIgor(document, row.projectId, book, actionTitle, request, navigate));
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
 * @param {(endpoint: string, body?: object) => Promise<unknown>} request The Igor request.
 * @param {(route: string) => void} navigate Opens a verified response route.
 * @returns {Promise<void>} Settles after the initial result is rendered.
 */
function loadPanel(panel, options, request, navigate) {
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
      list.replaceChildren(...rows.map((row) => rowItem(panel.ownerDocument, row, request, navigate)));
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
 * @param {(endpoint: string, body?: object) => Promise<unknown>} [request] The Igor request.
 * @param {(route: string) => void} [navigate] Opens a verified response route.
 * @returns {Promise<void[]>} Both panels settle independently.
 */
export function startPicker(root, request = requestJson, navigate = (route) => globalThis.location.assign(route)) {
  const frigeActive = root.dataset.frigeActive === 'true';
  return Promise.all([
    loadPanel(root.querySelector('[data-picker-projects]'), {
      endpoint: PROJECTS, rows: (data) => projectRows(data, frigeActive),
      loading: 'Loading projects?', empty: 'No accessible projects.', error: 'Projects could not be loaded.',
    }, request, navigate),
    loadPanel(root.querySelector('[data-picker-conversations]'), {
      endpoint: CONVERSATIONS, rows: conversationRows,
      loading: 'Loading recent conversations?', empty: 'No recent conversations.',
      error: 'Recent conversations could not be loaded.',
    }, request, navigate),
  ]);
}

const picker = globalThis.document?.querySelector('[data-picker]');
if (picker) void startPicker(picker);
