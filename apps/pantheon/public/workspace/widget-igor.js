/**
 * Widget `igor.conversation`: Igor's conversation inside the workspace, and the point where
 * Igor's proposed workspace operations are submitted.
 *
 * Purpose: send messages (surface "workspace") and show replies through
 * stex.igor.conversations.v1 (`/igor/api/conversations`, protocol/igor), keep the conversation
 * id in the instance config, and submit each completed assistant message's `workspace.operations`
 * exactly once.
 * Ownership: Igor owns conversations and accounts; the platform API owns the workspace and
 * judges every batch. This widget only relays Igor's proposal and shows the verdict.
 * Security boundary: message text is inert (textContent, `white-space: pre-wrap`); operations are
 * forwarded unmodified to the owner for validation and never interpreted here. Same-origin
 * requests only, each bounded by a timeout.
 * Failure behaviour: 401 shows the signed-out state with a sign-in link; an unreachable Igor
 * shows unavailable; polling runs only while a reply is pending, once per second, up to a bound,
 * and stops on destroy. Only a reply this widget saw arrive (pending, then complete) is submitted
 * automatically, once (the `handled` set; stored verdicts where localStorage works). A historical
 * reply with no verdict here, for example on another device, is never replayed on its own: it
 * offers an explicit Apply, because the owner remembers only recent operation ids.
 */
import { el, link, preserveFocus, showState } from './dom.js';
import { igorBatch, selectSubmissions } from './model.js';

const API = '/igor/api/conversations';
const POLL_MS = 1_000;
const MAX_POLLS = 300;
const VERDICT_KEY = 'stex.workspace.igor.verdicts.v1';
const MAX_VERDICTS = 200;

/** Reads the stored verdicts (message id to `{ ok, code }`); storage may be unavailable. */
function loadVerdicts() {
  try {
    const parsed = JSON.parse(localStorage.getItem(VERDICT_KEY) || '{}');
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? new Map(Object.entries(parsed)) : new Map();
  } catch { return new Map(); }
}

/** Persists the newest verdicts, bounded. */
function saveVerdicts(map) {
  try { localStorage.setItem(VERDICT_KEY, JSON.stringify(Object.fromEntries([...map].slice(-MAX_VERDICTS)))); } catch { /* storage unavailable: idempotency still protects accepted batches */ }
}

/** A new idempotency key for one submission. */
const newKey = () => (typeof crypto.randomUUID === 'function' ? crypto.randomUUID() : Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, '0')).join(''));

/**
 * Calls Igor's API.
 * @param {string} path  Path under /igor/api/conversations (may be empty).
 * @param {{ method?: string, body?: object }} [options]
 * @returns {Promise<{ status: number, body: any }>}  status 0 when Igor cannot be reached.
 */
async function igor(path, { method = 'GET', body } = {}) {
  try {
    const response = await fetch(`${API}${path}`, { method, headers: { accept: 'application/json', ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(10_000) });
    return { status: response.status, body: await response.json().catch(() => null) };
  } catch { return { status: 0, body: null }; }
}

/**
 * Mounts the conversation widget.
 * @param {HTMLElement} root  The widget body.
 * @param {object} ctx  Widget context (see main.js).
 * @returns {{ update(next: object): void, destroy(): void }}
 */
export function mountIgor(root, ctx) {
  let current = ctx;
  let destroyed = false;
  let conversationId = ctx.instance.config?.conversation || null;
  let messages = [];
  let pollTimer = null;
  let polls = 0;
  let busy = false;
  let submission = null;
  const verdicts = loadVerdicts();
  /** Display-only verdicts for messages that could not be submitted (never stored, so a reload retries). */
  const unsent = new Map();
  /** Message ids already submitted (or answered from storage) in this widget's life. */
  const handled = new Set(verdicts.keys());
  /** Assistant message ids seen pending in this widget's life: only these are submitted without asking. */
  const arrived = new Set();
  const log = el('ol', { class: 'ws-log', 'aria-live': 'polite', 'aria-label': 'Conversation' });
  const status = el('p', { class: 'ws-meta', role: 'status' });
  const input = el('textarea', { class: 'ws-input', rows: '3', maxlength: '6000', 'aria-label': 'Message to Igor', placeholder: 'Ask Igor, or ask it to arrange your workspace…' });
  const send = el('button', { class: 'stex-button stex-button--primary', type: 'submit' }, 'Send');
  const form = el('form', { class: 'ws-form', novalidate: '' }, input, send);
  const stage = el('div', { class: 'ws-igor' }, log, status, form);
  root.replaceChildren(stage);

  /** Replaces the whole widget with a terminal state. */
  const halt = (text, state, ...extra) => { stopPolling(); showState(root, text, state, ...extra); };

  /** Sets the busy state of the composer. */
  const setBusy = (value) => { busy = value; send.disabled = value || messages.some((message) => message.status === 'pending'); input.disabled = false; };

  /** Draws the verdict line for an assistant message. */
  function verdictLine(message) {
    if (!message.workspace?.operations?.length) return null;
    const verdict = verdicts.get(message.id) || unsent.get(message.id);
    const badge = message.workspace.simulated ? el('span', { class: 'ws-badge' }, 'Simulated') : null;
    if (!verdict && !arrived.has(message.id) && !handled.has(message.id)) {
      const apply = el('button', { class: 'ws-button', type: 'button', 'data-focus-key': `apply:${message.id}` }, 'Apply');
      apply.addEventListener('click', () => { submitOne(message); });
      return el('p', { class: 'ws-verdict', 'data-ok': 'false', 'data-pending-apply': 'true' }, 'Igor proposed a workspace change that was not applied here. ', apply, badge);
    }
    const text = !verdict ? 'Submitting workspace change…' : verdict.ok ? 'Igor arranged the workspace' : `Workspace change not applied: ${verdict.code}`;
    return el('p', { class: 'ws-verdict', 'data-ok': verdict?.ok ? 'true' : 'false' }, text, badge);
  }

  /** Renders the message log. */
  function renderLog() {
    preserveFocus(stage, () => {
      log.replaceChildren(...messages.map((message) => {
        const mine = message.role === 'user';
        let content;
        if (message.status === 'pending') content = el('p', { class: 'ws-meta' }, 'Igor is thinking…');
        else if (message.status === 'failed') content = el('p', { class: 'ws-meta', role: 'alert' }, `Igor could not answer (${message.error?.code || 'UNKNOWN'}).`);
        else content = el('p', { class: 'ws-text' }, String(message.content ?? ''));
        return el('li', { class: `ws-message ws-message--${mine ? 'user' : 'igor'}` }, el('span', { class: 'ws-who' }, mine ? 'You' : 'Igor'), content, mine ? null : verdictLine(message));
      }));
      log.lastElementChild?.scrollIntoView?.({ block: 'nearest' });
    });
    setBusy(busy);
  }

  /** Stops the poll timer. */
  function stopPolling() { clearTimeout(pollTimer); pollTimer = null; }

  /** Polls while a reply is pending, once per second, up to MAX_POLLS. */
  function schedulePoll() {
    stopPolling();
    if (destroyed || !conversationId || !messages.some((message) => message.status === 'pending')) return;
    if (polls >= MAX_POLLS) { status.textContent = 'Still waiting for Igor. Reload to check again.'; return; }
    pollTimer = setTimeout(async () => {
      polls += 1;
      const result = await igor(`/${encodeURIComponent(conversationId)}`);
      if (destroyed) return;
      if (result.status === 200 && result.body?.conversation) adopt(result.body.conversation);
      else if (result.status === 401) halt('Sign in to Igor to use this conversation.', 'signed-out', el('p', {}, link('/igor/login', 'Sign in to Igor')));
      else schedulePoll();
    }, POLL_MS);
  }

  /** Takes a conversation snapshot: renders it, submits new operations, keeps polling if needed. */
  function adopt(conversation) {
    messages = Array.isArray(conversation.messages) ? conversation.messages : [];
    for (const message of messages) if (message?.role === 'assistant' && message.status === 'pending' && typeof message.id === 'string') arrived.add(message.id);
    if (!messages.some((message) => message.status === 'pending')) polls = 0;
    renderLog();
    submitOperations();
    schedulePoll();
  }

  /** Submits one message's operations once and records the owner's verdict. */
  async function submitOne(message) {
    if (handled.has(message.id)) return;
    handled.add(message.id);
    renderLog();
    const result = await current.submitIgor(igorBatch(message, conversationId));
    if (destroyed) return;
    // A platform outage is not a verdict: leave the message unrecorded so a reload can retry.
    if (result.unavailable) { unsent.set(message.id, { ok: false, code: 'PLATFORM_UNAVAILABLE' }); renderLog(); return; }
    verdicts.set(message.id, { ok: result.ok, code: result.code || '' });
    saveVerdicts(verdicts);
    renderLog();
  }

  /** Submits, one at a time, the operations of replies that arrived while this widget was open. */
  async function submitOperations() {
    for (const message of selectSubmissions(messages, handled).filter((candidate) => arrived.has(candidate.id))) {
      await submitOne(message);
      if (destroyed) return;
    }
  }

  /** Loads the saved conversation, if any. */
  async function load() {
    if (!conversationId) { status.textContent = ''; renderLog(); return; }
    const result = await igor(`/${encodeURIComponent(conversationId)}`);
    if (destroyed) return;
    if (result.status === 200 && result.body?.conversation) { adopt(result.body.conversation); return; }
    if (result.status === 401) { halt('Sign in to Igor to use this conversation.', 'signed-out', el('p', {}, link('/igor/login', 'Sign in to Igor'))); return; }
    if (result.status === 404) { conversationId = null; status.textContent = 'The saved conversation is no longer available. Send a message to start a new one.'; renderLog(); return; }
    halt('Igor is not available right now.', 'unavailable');
  }

  form.addEventListener('keydown', (event) => { if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) { event.preventDefault(); form.requestSubmit(); } });
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const content = input.value.trim();
    if (!content || busy) { if (!content) input.focus(); return; }
    // One key per distinct text, so a retry after a failure reuses it and cannot duplicate the message.
    if (submission?.content !== content) submission = { content, key: newKey() };
    setBusy(true); status.textContent = '';
    const created = !conversationId;
    const result = created
      ? await igor('', { method: 'POST', body: { idempotencyKey: submission.key, message: content, surface: 'workspace' } })
      : await igor(`/${encodeURIComponent(conversationId)}/messages`, { method: 'POST', body: { idempotencyKey: submission.key, content, surface: 'workspace' } });
    if (destroyed) return;
    if ((result.status === 200 || result.status === 201 || result.status === 202) && result.body?.conversation) {
      input.value = ''; submission = null; polls = 0;
      conversationId = result.body.conversation.id;
      if (created) {
        // Keep the new conversation in the workspace; a stale revision is refetched by submit, so retry once.
        const save = () => current.submit([{ op: 'configure', instance: current.instance.instance, config: { ...current.instance.config, conversation: conversationId } }]);
        let saved = await save();
        if (!destroyed && !saved.ok && saved.code === 'WORKSPACE_STALE') saved = await save();
        if (!destroyed && !saved.ok) status.textContent = `This conversation is not saved in the workspace (${saved.code || 'ERROR'}). After a reload, find it in Igor.`;
      }
      if (destroyed) return;
      setBusy(false); adopt(result.body.conversation); input.focus();
      return;
    }
    setBusy(false);
    if (result.status === 401) { halt('Sign in to Igor to use this conversation.', 'signed-out', el('p', {}, link('/igor/login', 'Sign in to Igor'))); return; }
    if (result.status === 409) { status.textContent = 'Igor is still answering. Wait for the reply, then send again.'; polls = 0; load(); return; }
    status.textContent = result.status === 0 ? 'Igor could not be reached. Try again.' : `Igor could not take this message${result.body?.code ? ` (${result.body.code})` : ''}.`;
    input.focus();
  });

  load();
  return {
    update(next) {
      current = next;
      const saved = next.instance.config?.conversation || null;
      // A different saved conversation (another studio or Igor changed it) replaces the displayed one; our own save matches.
      if (saved && saved !== conversationId) { conversationId = saved; messages = []; polls = 0; load(); }
    },
    destroy() { destroyed = true; stopPolling(); },
  };
}
