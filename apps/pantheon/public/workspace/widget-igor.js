/**
 * Widget `igor.conversation`: Igor's conversation inside the workspace, and the point where
 * Igor's proposed workspace operations are submitted.
 *
 * Purpose: send messages (surface "workspace") and show replies through
 * stex.igor.conversations.v1 (`/igor/api/conversations`, protocol/igor), keep the conversation
 * id in the instance config, send the stex.workspace.context.v1 envelope with every message, and
 * submit each completed assistant message's `workspace.operations` (to the platform) and
 * `frige.operations` (to Frige, workspace first) exactly once.
 * Ownership: Igor owns conversations and accounts; the platform API owns the workspace and
 * judges every batch; Frige enforces the author's grant and judges its operations. This widget
 * only relays Igor's proposals and shows each owner's verdict, per operation for Frige.
 * Security boundary: message text is inert (textContent, `white-space: pre-wrap`); operations are
 * forwarded unmodified to the owner for validation and never interpreted here. Same-origin
 * requests only, each bounded by a timeout.
 * Failure behaviour: 401 shows the signed-out state with a sign-in link; an unreachable Igor
 * shows unavailable; polling runs only while a reply is pending, once per second, up to a bound,
 * and stops on destroy. Only a reply this widget saw arrive (pending, then complete) is submitted
 * automatically, once (the `handled` set; stored verdicts where localStorage works). A historical
 * reply with no verdict here, for example on another device, is never replayed on its own: it
 * offers an explicit button, because the owner remembers only recent operation ids. Book changes
 * are only ever staged for review: Frige accepts none of them without the author's explicit Apply
 * in the revision view (D-038), so the button for them says "Send for review", not "Apply".
 */
import { el, link, preserveFocus, showState } from './dom.js';
import { DESIGN_SETTING_NAMES, describeFrigeResult, designApplyBody, designSettingText, designUndoBody, frigeBatch, frigeBookId, frigeResultsChanged, igorBatch, selectFrigeSubmissions, selectSubmissions } from './model.js';
import { frige, postFrigeOperations } from './frige-api.js';

const API = '/igor/api/conversations';
const POLL_MS = 1_000;
const MAX_POLLS = 300;
const VERDICT_KEY = 'stex.workspace.igor.verdicts.v1';
const FRIGE_VERDICT_KEY = 'stex.workspace.igor.frige-verdicts.v1';
// What the author did with each design proposal shown in the conversation (D-039).
const DESIGN_DECISION_KEY = 'stex.workspace.igor.design-decisions.v1';
const MAX_VERDICTS = 200;

/** Reads stored verdicts (message id to a small record); storage may be unavailable. */
function loadVerdicts(key = VERDICT_KEY) {
  try {
    const parsed = JSON.parse(localStorage.getItem(key) || '{}');
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? new Map(Object.entries(parsed)) : new Map();
  } catch { return new Map(); }
}

/** Persists the newest verdicts, bounded. */
function saveVerdicts(map, key = VERDICT_KEY) {
  try { localStorage.setItem(key, JSON.stringify(Object.fromEntries([...map].slice(-MAX_VERDICTS)))); } catch { /* storage unavailable: idempotency still protects accepted batches */ }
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
  /** Frige verdicts: message id to `{ results, simulated }` or `{ error }`, stored like the workspace ones. */
  const frigeVerdicts = loadVerdicts(FRIGE_VERDICT_KEY);
  /** Display-only verdicts for messages that could not be submitted (never stored, so a reload retries). */
  const unsent = new Map();
  const frigeUnsent = new Map();
  /** Message ids already submitted (or answered from storage) in this widget's life. */
  const handled = new Set(verdicts.keys());
  const frigeHandled = new Set(frigeVerdicts.keys());
  /** Assistant message ids seen pending in this widget's life: only these are submitted without asking. */
  const arrived = new Set();
  const log = el('ol', { class: 'ws-log', 'aria-live': 'polite', 'aria-label': 'Conversation' });
  const status = el('p', { class: 'ws-meta', role: 'status' });
  const input = el('textarea', { class: 'ws-input', rows: '3', maxlength: '6000', 'aria-label': 'Message to Igor', placeholder: 'Ask Igor, or ask it to arrange your workspace…' });
  const send = el('button', { class: 'stex-button stex-button--primary', type: 'submit' }, 'Send');
  const form = el('form', { class: 'ws-form', novalidate: '' }, input, send);
  const contextNote = el('p', { class: 'ws-meta', 'data-role': 'context-note', hidden: '' });
  const stage = el('div', { class: 'ws-igor' }, log, status, contextNote, form);
  root.replaceChildren(stage);

  /** Replaces the whole widget with a terminal state. */
  const halt = (text, state, ...extra) => { stopPolling(); showState(root, text, state, ...extra); };

  /** Sets the busy state of the composer. */
  const setBusy = (value) => { busy = value; send.disabled = value || messages.some((message) => message.status === 'pending'); input.disabled = false; };

  /** True when the message carries operations of a kind (`workspace` or `frige`). */
  const hasOperations = (message, kind) => Array.isArray(message[kind]?.operations) && message[kind].operations.length > 0;

  /**
   * What the author did with each design proposal shown here, by message and position: `{ phase, error }`,
   * where `phase` is `applied` or `undone` (absent while pending). Persisted like the verdicts, so a reload
   * shows Undo for an applied proposal instead of a dead Apply; an error never changes the phase.
   */
  const designDecisions = loadVerdicts(DESIGN_DECISION_KEY);

  /**
   * A design proposal in the conversation (D-039): the settings it changes, before → after, with Apply and,
   * once applied, Undo. Each sends the author's explicit decision bound to the hashes shown (D-038).
   */
  function designItem(message, result, index, line) {
    const key = `${message.id}:${index}`;
    const book = frigeBookId(message.frige?.project);
    const stored = designDecisions.get(key);
    const decided = stored && typeof stored === 'object' ? stored : {};
    const phase = decided.phase === 'applied' || decided.phase === 'undone' ? decided.phase : 'pending';
    const settings = el('dl', { class: 'ws-design-settings' });
    for (const setting of result.settings) {
      const name = Object.hasOwn(DESIGN_SETTING_NAMES, setting.key) ? DESIGN_SETTING_NAMES[setting.key] : String(setting.key);
      settings.append(el('dt', {}, name), el('dd', {}, `${designSettingText(setting.key, setting.before)} → ${designSettingText(setting.key, setting.after)}`));
    }
    const said = phase === 'applied' ? 'Applied to the book.' : phase === 'undone' ? 'Undone. The book is back to its earlier settings.' : '';
    const status = el('p', { class: 'ws-meta', role: 'status' }, [said, typeof decided.error === 'string' ? decided.error : ''].filter(Boolean).join(' '));
    const title = phase === 'applied' ? 'Book design: applied' : phase === 'undone' ? 'Book design: undone' : line.text;
    const item = el('li', { class: 'ws-frige-result', 'data-state': phase === 'applied' ? 'accepted' : phase === 'undone' ? 'reverted' : line.state }, title, settings, status);
    if (phase === 'undone') return item;
    const button = phase === 'applied'
      ? el('button', { class: 'ws-button', type: 'button', 'data-focus-key': `design-undo:${key}`, 'aria-label': 'Undo this book design change' }, 'Undo')
      : el('button', { class: 'ws-button', type: 'button', 'data-focus-key': `design-apply:${key}`, 'aria-label': 'Apply this book design change' }, 'Apply');
    /** Records the outcome of a click and redraws. */
    const record = (next) => { designDecisions.set(key, next); saveVerdicts(designDecisions, DESIGN_DECISION_KEY); renderLog(); };
    button.addEventListener('click', async () => {
      button.disabled = true;
      try {
        if (phase === 'applied') {
          await frige(`/contracts/${encodeURIComponent(result.contract)}/revert`, book, { method: 'POST', body: designUndoBody(result) });
          record({ phase: 'undone' });
        } else {
          const outcome = await frige(`/scopes/${encodeURIComponent(result.scope || 'book')}/changes/decide`, book, { method: 'POST', body: designApplyBody(result) });
          const change = outcome?.changes?.[0];
          if (change?.status === 'accepted') record({ phase: 'applied' });
          else record({ error: change?.status === 'stale' ? 'The book\u2019s settings changed since this was proposed, so nothing was applied. Ask Igor again.' : 'It was not applied.' });
        }
        current.shared?.refresh(['manuscript', 'revision', 'proof']);
      } catch (error) {
        // A failed click keeps its phase: a failed Undo still offers Undo, a failed Apply still offers Apply.
        record({ ...(phase === 'applied' ? { phase } : {}), error: `Not done: ${error?.message || error?.code || 'the request failed'}.` });
      }
    });
    item.append(button);
    return item;
  }

  /** Draws the Frige result lines (one per operation) for an assistant message. */
  function frigeLine(message, badge) {
    const verdict = frigeVerdicts.get(message.id) || frigeUnsent.get(message.id);
    if (!verdict) return el('p', { class: 'ws-verdict', 'data-ok': 'false', 'data-kind': 'frige' }, 'Submitting book changes…', badge);
    if (verdict.error) return el('p', { class: 'ws-verdict', 'data-ok': 'false', 'data-kind': 'frige' }, `Book changes not applied: ${verdict.error}`, badge);
    const lines = (verdict.results || []).map((result, index) => {
      const line = describeFrigeResult(result);
      if (result?.op === 'design' && result.status === 'pending' && Array.isArray(result.settings)) return designItem(message, result, index, line);
      return el('li', { class: 'ws-frige-result', 'data-state': line.state }, line.text);
    });
    return el('div', { class: 'ws-verdict ws-frige', 'data-kind': 'frige', 'data-ok': lines.length && lines.every((item) => ['accepted', 'pending', 'built', 'reverted'].includes(item.dataset.state)) ? 'true' : 'false' },
      el('ul', { class: 'ws-frige-results', 'aria-label': 'Igor’s changes to the book' }, ...lines), badge);
  }

  /** Draws the verdict lines for an assistant message: workspace first, then Frige. */
  function verdictLines(message) {
    const hasWorkspace = hasOperations(message, 'workspace');
    const hasFrige = hasOperations(message, 'frige');
    if (!hasWorkspace && !hasFrige) return [];
    const simulated = (message.workspace?.simulated || message.frige?.simulated) ? el('span', { class: 'ws-badge', 'data-badge': 'simulated' }, 'Simulated') : null;
    const settled = (kind) => (kind === 'workspace' ? verdicts.has(message.id) || unsent.has(message.id) || handled.has(message.id) : frigeVerdicts.has(message.id) || frigeUnsent.has(message.id) || frigeHandled.has(message.id));
    const pending = (hasWorkspace && !settled('workspace')) || (hasFrige && !settled('frige'));
    if (!arrived.has(message.id) && pending) {
      // Layout operations are applied; book changes are only staged for the author's review (D-038).
      const label = hasFrige ? (hasWorkspace ? 'Apply layout, send changes for review' : 'Send for review') : 'Apply';
      const apply = el('button', { class: 'ws-button', type: 'button', 'data-focus-key': `apply:${message.id}` }, label);
      apply.addEventListener('click', () => { submitMessage(message); });
      const what = hasWorkspace && hasFrige ? 'workspace and book changes' : hasFrige ? 'changes to the book' : 'a workspace change';
      return [el('p', { class: 'ws-verdict', 'data-ok': 'false', 'data-pending-apply': 'true' }, `Igor proposed ${what} that were not ${hasFrige ? 'sent for review' : 'applied'} here. `, apply, simulated)];
    }
    const lines = [];
    if (hasWorkspace) {
      const verdict = verdicts.get(message.id) || unsent.get(message.id);
      const text = !verdict ? 'Submitting workspace change…' : verdict.ok ? 'Igor arranged the workspace' : `Workspace change not applied: ${verdict.code}`;
      lines.push(el('p', { class: 'ws-verdict', 'data-ok': verdict?.ok ? 'true' : 'false', 'data-kind': 'workspace' }, text, hasFrige ? null : simulated));
    }
    if (hasFrige) lines.push(frigeLine(message, simulated));
    return lines;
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
        return el('li', { class: `ws-message ws-message--${mine ? 'user' : 'igor'}` }, el('span', { class: 'ws-who' }, mine ? 'You' : 'Igor'), content, ...(mine ? [] : verdictLines(message)));
      }));
      log.lastElementChild?.scrollIntoView?.({ block: 'nearest' });
    });
    setBusy(busy);
  }

  /** Says plainly when the open piece was left out of Igor's context. */
  function showContextNote(omitted) {
    contextNote.hidden = !omitted;
    contextNote.textContent = omitted === 'too-long' ? 'This section is longer than 12,000 characters, so Igor was not shown its text and cannot revise it.'
      : omitted === 'too-large' ? 'This section is too large to send with the rest of the workspace state, so Igor was not shown its text.' : '';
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

  /**
   * Submits one message's Frige operations once. Frige enforces the grant and judges each
   * operation; this records its per-operation results and asks the other widgets to reload.
   */
  async function submitFrige(message) {
    if (frigeHandled.has(message.id)) return;
    frigeHandled.add(message.id);
    renderLog();
    // Igor records the book the turn was about; never fall back to whatever project is open now.
    const book = frigeBookId(message.frige?.project);
    if (!book) { frigeUnsent.set(message.id, { error: 'NO_FRIGE_PROJECT' }); renderLog(); return; }
    try {
      const answer = await postFrigeOperations(book, frigeBatch(message, conversationId));
      if (destroyed) return;
      const results = Array.isArray(answer?.results) ? answer.results : [];
      frigeVerdicts.set(message.id, { results, simulated: message.frige.simulated === true });
      saveVerdicts(frigeVerdicts, FRIGE_VERDICT_KEY);
      renderLog();
      if (frigeResultsChanged(results)) current.shared?.refresh(['manuscript', 'revision', 'proof']);
    } catch (error) {
      if (destroyed) return;
      // Frige being unreachable is not a verdict: keep it unrecorded so a reload can offer Apply again.
      if (error.unavailable) frigeUnsent.set(message.id, { error: 'FRIGE_UNAVAILABLE' });
      else { frigeVerdicts.set(message.id, { error: error.code || 'ERROR' }); saveVerdicts(frigeVerdicts, FRIGE_VERDICT_KEY); }
      renderLog();
    }
  }

  /** Submits a message's operations: workspace first, then Frige (each only if not already handled). */
  async function submitMessage(message) {
    if (hasOperations(message, 'workspace')) await submitOne(message);
    if (destroyed) return;
    if (hasOperations(message, 'frige')) await submitFrige(message);
  }

  /** Submits, one at a time, the operations of replies that arrived while this widget was open. */
  async function submitOperations() {
    const workspaceSet = new Set(selectSubmissions(messages, handled));
    const frigeSet = new Set(selectFrigeSubmissions(messages, frigeHandled));
    for (const message of messages.filter((candidate) => arrived.has(candidate.id) && (workspaceSet.has(candidate) || frigeSet.has(candidate)))) {
      if (workspaceSet.has(message)) await submitOne(message);
      if (destroyed) return;
      if (frigeSet.has(message)) await submitFrige(message);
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
    // The envelope is assembled from owner responses on this page at send time; Igor treats it as untrusted context.
    let workspaceContext;
    try {
      const assembled = await current.context();
      workspaceContext = assembled.envelope;
      showContextNote(assembled.passageOmitted);
    } catch { workspaceContext = undefined; }
    if (destroyed) return;
    const created = !conversationId;
    const result = created
      ? await igor('', { method: 'POST', body: { idempotencyKey: submission.key, message: content, surface: 'workspace', ...(workspaceContext ? { workspaceContext } : {}) } })
      : await igor(`/${encodeURIComponent(conversationId)}/messages`, { method: 'POST', body: { idempotencyKey: submission.key, content, surface: 'workspace', ...(workspaceContext ? { workspaceContext } : {}) } });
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
