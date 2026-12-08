/**
 * Workspace milestone 3 tests (D-034): context envelope, grant-derived capabilities, passage
 * rules, revision/proof state, Igor's Frige batch and the shared store and grant session.
 *
 * Proves: the assembled envelope validates against protocol/workspace/context.v1.schema.json
 * (checked by a small in-file JSON Schema subset validator, since no validator dependency is
 * installed); capabilities come only from an active grant for the same book; a passage is omitted,
 * never truncated; Frige batches use the documented operation id and origin; selection submits a
 * message once. Limits: DOM-free helpers only, and no browser, Frige or Igor is run here.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { createFrigeSession } from '../public/workspace/frige-session.js';
import { frigeUrl } from '../public/workspace/frige-api.js';
import {
  activeGrant, attachmentsFromOwner, buildContext, buildHashes, changeForNode, decisionText, deriveCapabilities, describeFrigeResult, designApplyBody, designSettingText, designUndoBody, frigeBatch, frigeOperationId,
  envelopeAttachments, frigeResultsChanged, grantAllows, lastChangeOf, latestChangeFromOwner, latestContractFor, MAX_ENVELOPE_BYTES, passageFor, proofState, selectFrigeSubmissions,
} from '../public/workspace/model.js';
import { createStore } from '../public/workspace/store.js';

const protocol = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'protocol', 'workspace');
const schemas = {
  'stex.workspace.context.v1': JSON.parse(readFileSync(path.join(protocol, 'context.v1.schema.json'), 'utf8')),
  'stex.workspace.v1': JSON.parse(readFileSync(path.join(protocol, 'workspace.v1.schema.json'), 'utf8')),
};

/**
 * Validates a value against the subset of JSON Schema 2020-12 the context schema uses; returns
 * a list of problems (empty when valid).
 */
function validate(value, schema, root, where = '$') {
  const problems = [];
  if (schema.$ref) {
    const [id, pointer] = schema.$ref.includes('#') ? schema.$ref.split('#') : [schema.$ref, ''];
    const target = (id ? schemas[id] : root);
    const resolved = pointer.split('/').filter(Boolean).reduce((node, key) => node[key], target);
    return validate(value, resolved, target, where);
  }
  if (schema.oneOf) {
    const passing = schema.oneOf.filter((option) => validate(value, option, root, where).length === 0).length;
    return passing === 1 ? [] : [`${where}: matches ${passing} oneOf branches`];
  }
  if ('const' in schema && value !== schema.const) problems.push(`${where}: not const`);
  if (schema.enum && !schema.enum.includes(value)) problems.push(`${where}: not in enum`);
  const type = { object: (v) => v && typeof v === 'object' && !Array.isArray(v), array: Array.isArray, string: (v) => typeof v === 'string', integer: Number.isInteger, null: (v) => v === null };
  if (schema.type && !type[schema.type](value)) return [`${where}: not ${schema.type}`];
  if (typeof value === 'string') {
    if (schema.pattern && !new RegExp(schema.pattern).test(value)) problems.push(`${where}: pattern ${schema.pattern}`);
    if (schema.maxLength !== undefined && value.length > schema.maxLength) problems.push(`${where}: too long`);
    if (schema.minLength !== undefined && value.length < schema.minLength) problems.push(`${where}: too short`);
  }
  if (Number.isInteger(value) && schema.minimum !== undefined && value < schema.minimum) problems.push(`${where}: below minimum`);
  if (Array.isArray(value)) {
    if (schema.maxItems !== undefined && value.length > schema.maxItems) problems.push(`${where}: too many items`);
    if (schema.uniqueItems && new Set(value.map((item) => JSON.stringify(item))).size !== value.length) problems.push(`${where}: duplicates`);
    if (schema.items) value.forEach((item, index) => problems.push(...validate(item, schema.items, root, `${where}[${index}]`)));
  }
  if (type.object(value) && schema.properties) {
    for (const key of schema.required || []) if (!(key in value)) problems.push(`${where}.${key}: required`);
    for (const [key, item] of Object.entries(value)) {
      if (schema.properties[key]) problems.push(...validate(item, schema.properties[key], root, `${where}.${key}`));
      else if (schema.additionalProperties === false) problems.push(`${where}.${key}: not allowed`);
    }
  }
  return problems;
}

const NODE = 'poems-first-light';
const HASH = 'a'.repeat(64);
const CONTRACT = '0f3c9a52-1b7e-4d6a-9c80-5e2a7d41b6f3';
const GRANT = { id: 'grant_AbCdEf123456', book: 'field-notes', grantee: 'igor', operations: ['read-source', 'revise-source'], createdAt: '2026-11-30T10:00:00.000Z', revokedAt: null };
const workspace = {
  schemaVersion: 'stex.workspace.v1', id: 'home', title: 'Home', project: 'stex://frige/project/field-notes', revision: 4, updatedAt: '2026-11-30T10:00:00.000Z', focus: 'manuscript-a',
  widgets: [
    { instance: 'conversation-a', widget: 'igor.conversation', version: 1, at: { x: 0, y: 0, w: 3, h: 12 }, locked: false, config: {} },
    { instance: 'manuscript-a', widget: 'frige.manuscript', version: 1, at: { x: 3, y: 0, w: 5, h: 12 }, locked: false, config: { node: NODE } },
  ],
};
const projects = [
  { studio: 'frige', id: 'field-notes', title: 'Field Notes', kind: 'book' },
  { reference: 'stex://seaxneat/project/site', studio: 'seaxneat', id: 'site', title: 'Site', kind: 'website' },
  { studio: 'frige', id: '../bad', title: 'Skipped', kind: 'book' },
];
const grantState = { book: 'field-notes', status: 'ready', grant: GRANT };
const node = { book: 'field-notes', node: NODE, title: 'First light', hash: HASH, source: 'Line one\nLine two\n' };

test('the full envelope validates against the context schema', () => {
  const { envelope, passageOmitted } = buildContext({ workspace, projects, grantState, node, lastChange: { book: 'field-notes', contract: CONTRACT, node: NODE, status: 'accepted' } });
  assert.deepEqual(validate(envelope, schemas['stex.workspace.context.v1'], schemas['stex.workspace.context.v1']), []);
  assert.equal(passageOmitted, null);
  assert.deepEqual(envelope.capabilities, ['workspace.compose', 'frige.proof', 'frige.read', 'frige.revise']);
  assert.equal(envelope.projects.length, 2, 'a project without a valid reference is left out');
  assert.deepEqual(envelope.passage, { project: workspace.project, node: NODE, title: 'First light', hash: HASH, source: node.source, grant: GRANT.id });
  assert.deepEqual(envelope.lastChange, { contract: CONTRACT, node: NODE, status: 'accepted' });
  assert.ok(!('config' in envelope.workspace) && !('updatedAt' in envelope.workspace), 'only the documented workspace fields');
});

test('without a grant, a project or a node the envelope claims and sends less', () => {
  const none = buildContext({ workspace, projects, grantState: { book: 'field-notes', status: 'ready', grant: null }, node, lastChange: null });
  assert.deepEqual(none.envelope.capabilities, ['workspace.compose', 'frige.proof']);
  assert.ok(!('passage' in none.envelope) && !('lastChange' in none.envelope));
  assert.deepEqual(validate(none.envelope, schemas['stex.workspace.context.v1'], schemas['stex.workspace.context.v1']), []);
  const noProject = buildContext({ workspace: { ...workspace, project: null, focus: null }, projects: [], grantState: null, node: null });
  assert.deepEqual(noProject.envelope.capabilities, ['workspace.compose']);
  assert.deepEqual(validate(noProject.envelope, schemas['stex.workspace.context.v1'], schemas['stex.workspace.context.v1']), []);
  assert.deepEqual(deriveCapabilities('stex://seaxneat/project/site', grantState), ['workspace.compose'], 'a Frige grant never leaks to another product');
  assert.deepEqual(deriveCapabilities(workspace.project, { ...grantState, book: 'other-book' }), ['workspace.compose', 'frige.proof'], 'a grant for another book grants nothing here');
  assert.deepEqual(deriveCapabilities(workspace.project, { book: 'field-notes', grant: { ...GRANT, operations: ['read-source'] } }), ['workspace.compose', 'frige.proof', 'frige.read']);
  assert.equal(grantAllows(null, 'read-source'), false);
});

test('a passage is omitted whole when too long, never truncated, and needs read-source on the same book', () => {
  const long = { ...node, source: 'x'.repeat(12_001) };
  assert.deepEqual(passageFor(workspace.project, grantState, long), { passage: null, omitted: 'too-long' });
  const edge = { ...node, source: 'x'.repeat(12_000) };
  assert.equal(passageFor(workspace.project, grantState, edge).passage.source.length, 12_000);
  assert.equal(buildContext({ workspace, projects, grantState, node: long }).passageOmitted, 'too-long');
  assert.deepEqual(passageFor(workspace.project, { ...grantState, grant: { ...GRANT, operations: ['revise-source'] } }, node), { passage: null, omitted: null });
  assert.deepEqual(passageFor(workspace.project, grantState, { ...node, book: 'other-book' }), { passage: null, omitted: null });
  assert.deepEqual(passageFor(workspace.project, grantState, { ...node, hash: 'short' }), { passage: null, omitted: null });
});

test('an oversize envelope drops the passage before anything else and stays within 24 KiB', () => {
  const wide = { ...node, source: 'é'.repeat(12_000) };
  const result = buildContext({ workspace, projects, grantState, node: wide });
  assert.equal(result.passageOmitted, 'too-large');
  assert.ok(!('passage' in result.envelope));
  assert.ok(new TextEncoder().encode(JSON.stringify(result.envelope)).length <= MAX_ENVELOPE_BYTES);
});

test('the active grant is the newest unrevoked one; changes are read per node', () => {
  const revoked = { ...GRANT, id: 'grant_ZzZzZzZz1234', revokedAt: '2026-11-30T11:00:00.000Z' };
  assert.equal(activeGrant([revoked, GRANT]).id, GRANT.id);
  assert.equal(activeGrant([revoked]), null);
  assert.equal(activeGrant(null), null);
  const summary = { id: CONTRACT, changes: [{ nodeId: 'other-piece-here', status: 'pending' }, { nodeId: NODE, status: 'accepted' }] };
  assert.equal(changeForNode(summary, NODE).status, 'accepted');
  assert.equal(latestContractFor([{ id: 'nope', changes: [] }, summary], NODE), summary);
  assert.equal(latestContractFor({ contracts: [summary] }, NODE), summary);
  assert.equal(latestContractFor([], NODE), null);
  assert.deepEqual(lastChangeOf(summary, NODE), { contract: CONTRACT, node: NODE, status: 'accepted' });
  assert.equal(lastChangeOf({ id: CONTRACT, changes: [{ nodeId: NODE, status: 'failed' }] }, NODE), null, 'a status outside the envelope enum is not reported');
});

test('the latest change comes from Frige whatever widgets are mounted, and falls back only for the same node', async () => {
  const summary = { id: CONTRACT, changes: [{ nodeId: NODE, status: 'accepted' }] };
  const calls = [];
  const owner = async (pathname, book) => { calls.push([pathname, book]); return pathname === '/project/contracts' ? [summary] : summary; };
  const node = { book: 'fletcher', node: NODE };
  // No revision widget published anything: the owner still answers (the live M3 finding).
  assert.deepEqual(await latestChangeFromOwner('fletcher', node, owner, null), { book: 'fletcher', contract: CONTRACT, node: NODE, status: 'accepted' });
  assert.deepEqual(calls.map(([pathname]) => pathname), ['/project/contracts', `/contracts/${CONTRACT}`]);
  // A node from another book, or no node, asks nothing.
  assert.equal(await latestChangeFromOwner('fletcher', { book: 'other', node: NODE }, owner), null);
  assert.equal(await latestChangeFromOwner('fletcher', null, owner), null);
  // Frige unavailable: the widget's copy only when it is the same book and node.
  const down = async () => { throw new Error('unavailable'); };
  const published = { book: 'fletcher', contract: CONTRACT, node: NODE, status: 'accepted' };
  assert.deepEqual(await latestChangeFromOwner('fletcher', node, down, published), published);
  assert.equal(await latestChangeFromOwner('fletcher', node, down, { ...published, node: 'other-piece-here' }), null);
  assert.equal(await latestChangeFromOwner('fletcher', node, down, null), null);
});

test('decisions are worded for the author', () => {
  assert.equal(decisionText({ status: 'accepted', decidedBy: { via: 'grant' } }), 'Applied by Igor under your grant');
  assert.equal(decisionText({ status: 'accepted' }), 'Accepted by you');
  assert.equal(decisionText({ status: 'reverted', decidedBy: { via: 'grant' } }), 'Undone by Igor under your grant');
  assert.equal(decisionText({ status: 'reverted', decidedBy: { via: 'grant' }, revertedBy: { actor: 'ada', via: 'author' } }), 'Undone by you', 'an author undo of a pre-D-038 grant acceptance names the author');
  assert.equal(decisionText({ status: 'pending' }), 'Waiting for your review: Apply writes it');
});

test('proof state compares the build hash with the loaded node', () => {
  assert.equal(proofState(null, node), 'none');
  assert.equal(proofState({ [NODE]: HASH }, null), 'unknown');
  assert.equal(proofState({ [NODE]: HASH }, node), 'current');
  assert.equal(proofState({ [NODE]: 'b'.repeat(64) }, node), 'historical', 'a proof of an earlier text is Historical (D-038)');
  assert.equal(proofState({ 'another-piece': HASH }, node), 'not-included');
  assert.deepEqual(buildHashes({ pageMap: { sourceHashes: { a: 'x' } } }), { a: 'x' });
  assert.deepEqual(buildHashes({ sourceHashes: { b: 'y' } }), { b: 'y' });
  assert.equal(buildHashes({}), null);
});

test('Frige batches carry the igor-f operation id and the message origin', () => {
  const message = { id: 'msg_abcdef12', role: 'assistant', status: 'complete', frige: { simulated: false, operations: [{ op: 'proof' }] } };
  assert.equal(frigeOperationId(message.id), 'igor-f-msg_abcdef12');
  assert.match(frigeOperationId(message.id), /^[A-Za-z0-9_-]{8,96}$/);
  assert.deepEqual(frigeBatch(message, 'c-0123456789abcdef'), {
    schemaVersion: 'stex.frige.operations.v1', operationId: 'igor-f-msg_abcdef12',
    origin: { kind: 'igor', conversation: 'c-0123456789abcdef', message: 'msg_abcdef12', simulated: false }, operations: [{ op: 'proof' }],
  });
  assert.equal(frigeBatch({ ...message, frige: { ...message.frige, simulated: true } }, null).origin.simulated, true);
  assert.ok(!('conversation' in frigeBatch(message, null).origin));
  assert.match(frigeOperationId('m'.repeat(80)), /^[A-Za-z0-9_-]{8,96}$/);
});

test('a message is selected for Frige once, only when complete with one to four operations', () => {
  const base = { role: 'assistant', status: 'complete', frige: { operations: [{ op: 'proof' }] } };
  const messages = [
    { ...base, id: 'msg_00000001' },
    { ...base, id: 'msg_00000002', status: 'pending' },
    { ...base, id: 'msg_00000003', role: 'user' },
    { ...base, id: 'msg_00000004', frige: { operations: [] } },
    { ...base, id: 'msg_00000005', frige: { operations: [1, 2, 3, 4, 5] } },
    { ...base, id: 'bad id' },
    { id: 'msg_00000006', role: 'assistant', status: 'complete' },
    { ...base, id: 'msg_00000007' },
  ];
  assert.deepEqual(selectFrigeSubmissions(messages, new Set()).map((m) => m.id), ['msg_00000001', 'msg_00000007']);
  assert.deepEqual(selectFrigeSubmissions(messages, new Set(['msg_00000001'])).map((m) => m.id), ['msg_00000007']);
});

test('every proof state has its label and style, and a proof of an earlier text is Historical, never Stale (H2.4 review finding 1)', () => {
  const workspace = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'public', 'workspace');
  const widget = readFileSync(path.join(workspace, 'widget-proof.js'), 'utf8');
  const css = readFileSync(path.join(workspace, 'workspace.css'), 'utf8');
  const labels = widget.slice(widget.indexOf('export const PROOF_TEXT'), widget.indexOf('};', widget.indexOf('export const PROOF_TEXT')));
  for (const state of ['none', 'unknown', 'current', 'historical', 'not-included']) assert.match(labels, new RegExp(`(^|[\\s{'])${state}'?:`), `PROOF_TEXT has ${state}`);
  assert.match(labels, /historical: 'Historical:/);
  assert.match(css, /\.ws-proof__state\[data-state="historical"\]/, 'Historical keeps the warning style');
  assert.doesNotMatch(labels + css.split('\n').filter((line) => line.includes('ws-proof')).join('\n'), /stale/i, 'no proof is labelled or styled as stale');
  const node = { node: 'node-aaaaaaaaaaaaaaaaaaaa', hash: 'a'.repeat(64) };
  assert.equal(proofState({ [node.node]: 'b'.repeat(64) }, node), 'historical');
  assert.equal(proofState({ [node.node]: node.hash }, node), 'current');
});

test('R7 (A2, D-038): an arriving reply only queues a pending proposal; Pantheon never applies or rolls back on its own', () => {
  // The relay may submit a reply's Frige batch on arrival, but only to the operations route, which Frige
  // answers with pending proposals and prepared undos (apps/frige/test/explicit-apply.test.mjs R1, R11).
  const workspace = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'public', 'workspace');
  const strip = (text) => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
  const relay = strip(readFileSync(path.join(workspace, 'widget-igor.js'), 'utf8'));
  assert.match(relay, /postFrigeOperations\(/, 'the relay posts to the operations route');
  // A design proposal (D-039) is applied or undone in the conversation, but only by the author's click on
  // it, naming the two hashes shown. Everything else in the relay never accepts or rolls back.
  const start = relay.indexOf('function designItem(');
  const end = relay.indexOf('function frigeLine(');
  assert.ok(start > 0 && end > start, 'the design item is one function');
  const designItem = relay.slice(start, end);
  assert.doesNotMatch(relay.slice(0, start) + relay.slice(end), /changes\/decide|\/revert|decision:/, 'outside the design item, the relay never accepts or rolls back');
  for (const route of ['changes/decide', '/revert']) {
    const calls = designItem.split(String.fromCharCode(10)).filter((line) => line.includes(route));
    assert.equal(calls.length, 1, `${route} once, in the design item`);
    assert.match(calls[0], /designApplyBody\(result\)|designUndoBody\(result\)/, `${route} names the reviewed change`);
  }
  assert.ok(designItem.indexOf("addEventListener('click'") < designItem.indexOf('changes/decide'), 'only inside the click handler');
  assert.match(relay, /'Send for review'/, 'a historical reply\'s book changes are sent for review, not "applied"');
  // Only the author's click in the revision widget applies or undoes, naming exactly the change it shows.
  const revision = strip(readFileSync(path.join(workspace, 'widget-revision.js'), 'utf8'));
  for (const route of ['changes/decide', '/revert']) {
    const calls = revision.split('\n').filter((line) => line.includes(route));
    assert.ok(calls.length, `${route} is called by an author click`);
    assert.ok(calls.every((line) => /applyBody|expected/.test(line)), `${route} names the reviewed change`);
  }
  assert.equal(describeFrigeResult({ op: 'revise', status: 'pending' }).text, 'Revision: waiting for your Apply in the revision view');
  assert.equal(describeFrigeResult({ op: 'revert', status: 'pending', code: 'APPLY_REQUIRED' }).text, 'Undo: waiting for your Apply in the revision view');
});

test('each Frige result gets an honest line', () => {
  assert.deepEqual(describeFrigeResult({ op: 'revise', status: 'pending' }), { state: 'pending', text: 'Revision: waiting for your Apply in the revision view' });
  assert.equal(describeFrigeResult({ op: 'revise', status: 'accepted' }).text, 'Revision: accepted');
  assert.equal(describeFrigeResult({ op: 'proof', status: 'built' }).text, 'Proof: built');
  assert.equal(describeFrigeResult({ op: 'revert', status: 'reverted' }).text, 'Undo: reverted');
  assert.equal(describeFrigeResult({ op: 'revert', status: 'refused', code: 'GRANT_REQUIRED' }).text, 'Undo: refused GRANT_REQUIRED');
  assert.equal(describeFrigeResult({ op: 'proof', status: 'skipped' }).state, 'skipped');
  assert.equal(frigeResultsChanged([{ status: 'refused' }, { status: 'skipped' }]), false);
  assert.equal(frigeResultsChanged([{ status: 'refused' }, { status: 'built' }]), true);
});

test('the store notifies subscribers, isolates failures and routes refresh requests', () => {
  const store = createStore();
  const seen = [];
  const stop = store.subscribe('node', (value) => seen.push(value));
  store.subscribe('node', () => { throw new Error('a widget failed'); });
  store.set('node', 1); store.set('node', 2);
  stop(); store.set('node', 3);
  assert.deepEqual(seen, [1, 2]);
  assert.equal(store.get('node'), 3);
  assert.equal(store.get('missing'), null);
  const asked = [];
  store.onRefresh((targets) => asked.push(targets));
  store.refresh(['manuscript', 'proof']);
  assert.deepEqual(asked, [['manuscript', 'proof']]);
});

test('the grant session mirrors Frige and creates a grant only on an explicit call, reusing its key on retry', async () => {
  const store = createStore();
  const calls = [];
  let fail = true;
  const api = {
    getGrants: async () => (calls.push('list'), []),
    createGrant: async (book, key) => { calls.push(`create:${key}`); if (fail) throw Object.assign(new Error('x'), { code: 'ACTOR_REQUIRED', status: 401 }); return { ...GRANT, book }; },
    revokeGrant: async (book, id) => { calls.push(`revoke:${id}`); return { ...GRANT, revokedAt: 'now' }; },
  };
  const session = createFrigeSession(store, api);
  session.ensure('field-notes');
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(calls, ['list']);
  assert.equal(store.get('grant').grant, null);
  session.ensure('field-notes');
  assert.deepEqual(calls, ['list'], 'ensure loads once per book and never creates a grant');
  await session.grant('field-notes');
  assert.equal(store.get('grant').code, 'ACTOR_REQUIRED');
  fail = false;
  await session.grant('field-notes');
  assert.equal(calls[1], calls[2], 'the retry reuses the idempotency key');
  assert.equal(store.get('grant').grant.id, GRANT.id);
  api.getGrants = async () => (calls.push('list2'), []);
  await session.revoke('field-notes');
  assert.ok(calls.includes(`revoke:${GRANT.id}`));
  assert.equal(store.get('grant').grant, null);
});

test('Frige URLs are bounded to a valid book id and the publishing prefix', () => {
  assert.equal(frigeUrl('/project/grants', 'field-notes'), '/frige/api/stex/publishing/v1/project/grants?book=field-notes');
  assert.equal(frigeUrl('/project/contracts', 'field-notes', { node: NODE }), `/frige/api/stex/publishing/v1/project/contracts?book=field-notes&node=${NODE}`);
  assert.throws(() => frigeUrl('/project/grants', '../x'), { code: 'INVALID_REQUEST' });
  assert.throws(() => frigeUrl('/../escape', 'field-notes'), { code: 'INVALID_REQUEST' });
});

// ---------------------------------------------------------------------------------------------
// D-036: converted-upload outlines in the envelope, and import results in Igor's widget.
// ---------------------------------------------------------------------------------------------

const UPLOAD = { id: '0123456789abcdef', name: 'draft.docx', chars: 4200, outline: [{ text: '# Night Watch', offset: 12 }, { text: 'CHAPTER TWO', offset: 900 }] };

test('the envelope carries outlines of the approved uploads of the active Frige book and validates', () => {
  const { envelope } = buildContext({ workspace, projects, grantState, node, attachments: [UPLOAD, { ...UPLOAD, id: 'bad' }, { ...UPLOAD, id: 'fedcba9876543210', outline: [{ text: '', offset: 1 }, { text: 'x'.repeat(161), offset: 2 }, { text: 'ok', offset: -1 }, { text: 'kept', offset: 3 }] }] });
  assert.deepEqual(envelope.attachments.map((entry) => entry.id), [UPLOAD.id, 'fedcba9876543210'], 'an entry that does not fit the schema is left out');
  assert.deepEqual(envelope.attachments[1].outline, [{ text: 'kept', offset: 3 }], 'only valid outline lines are kept');
  assert.deepEqual(validate(envelope, schemas['stex.workspace.context.v1'], schemas['stex.workspace.context.v1']), []);
  // Not a Frige book, or nothing converted: no field.
  assert.ok(!('attachments' in buildContext({ workspace: { ...workspace, project: null, focus: null }, projects: [], attachments: [UPLOAD] }).envelope));
  assert.ok(!('attachments' in buildContext({ workspace, projects, grantState, node, attachments: [] }).envelope));
  // Bounded: ten uploads of 200 lines.
  const many = Array.from({ length: 14 }, (_, index) => ({ ...UPLOAD, id: String(index).padStart(16, 'a'), outline: Array.from({ length: 300 }, (_, line) => ({ text: `line ${line}`, offset: line })) }));
  const bounded = envelopeAttachments(many);
  assert.equal(bounded.length, 10); assert.ok(bounded.every((entry) => entry.outline.length === 200));
});

test('a large outline is trimmed so the envelope stays within 24 KiB', () => {
  const big = Array.from({ length: 10 }, (_, index) => ({ id: String(index).padStart(16, 'b'), name: 'n', chars: 9, outline: Array.from({ length: 200 }, (_, line) => ({ text: `${'w'.repeat(150)}${line}`, offset: line })) }));
  const { envelope } = buildContext({ workspace, projects, grantState, node, attachments: big });
  assert.ok(new TextEncoder().encode(JSON.stringify(envelope)).length <= MAX_ENVELOPE_BYTES);
  assert.ok(envelope.attachments?.length > 0, 'the outlines are shortened before they are dropped');
  assert.deepEqual(validate(envelope, schemas['stex.workspace.context.v1'], schemas['stex.workspace.context.v1']), []);
});

test('outlines are read from Frige: only approved, converted uploads, and a failed read leaves one out', async () => {
  const calls = [];
  const frigeFn = async (route) => {
    calls.push(route);
    if (route === '/project/attachments') return [
      { id: UPLOAD.id, contextState: 'approved', approvalHash: 'h', extraction: `extractions/${UPLOAD.id}.txt` },
      { id: 'fedcba9876543210', contextState: 'pending-review', extraction: 'x' },
      { id: 'aaaaaaaaaaaaaaaa', contextState: 'approved', approvalHash: 'h', extraction: 'x' },
    ];
    if (route.endsWith(`${UPLOAD.id}/outline`)) return UPLOAD;
    throw new Error('unavailable');
  };
  assert.deepEqual(await attachmentsFromOwner('field-notes', frigeFn), [UPLOAD]);
  assert.ok(!calls.some((route) => route.includes('fedcba9876543210')), 'an unapproved upload is never read for Igor');
  assert.deepEqual(await attachmentsFromOwner('field-notes', async () => { throw new Error('down'); }), []);
  assert.deepEqual(await attachmentsFromOwner(null, frigeFn), []);
});

test('the Igor widget describes import results', () => {
  assert.deepEqual(describeFrigeResult({ op: 'import', status: 'accepted', pieces: 3 }), { state: 'accepted', text: 'Import: added 3 pieces to the book' });
  assert.deepEqual(describeFrigeResult({ op: 'import', status: 'accepted', pieces: 1 }), { state: 'accepted', text: 'Import: added 1 piece to the book' });
  assert.deepEqual(describeFrigeResult({ op: 'import', status: 'pending', pieces: 2 }), { state: 'pending', text: 'Import: waiting for your Apply in the revision view (2 pieces)' });
  assert.deepEqual(describeFrigeResult({ op: 'import', status: 'refused', code: 'START_AMBIGUOUS' }), { state: 'refused', text: 'Import: refused START_AMBIGUOUS' });
  assert.equal(frigeResultsChanged([{ op: 'import', status: 'accepted' }]), true);
});

test('a design proposal in the conversation shows its settings in words and applies only what was shown (D-039)', () => {
  const result = { op: 'design', status: 'pending', contract: '6f1c2a3b-4d5e-4f60-8a71-92b3c4d5e6f7', scope: 'book', baseHash: 'a'.repeat(16), afterHash: 'b'.repeat(16) };
  assert.equal(describeFrigeResult(result).text, 'Book design: waiting for your Apply here');
  assert.deepEqual(designApplyBody(result), { changeSetId: result.contract, nodeId: null, decision: 'accept', expected: [{ nodeId: null, baseHash: result.baseHash, afterHash: result.afterHash }] });
  assert.deepEqual(designUndoBody(result), { expected: [{ nodeId: null, baseHash: result.baseHash, afterHash: result.afterHash }] });
  assert.equal(designSettingText('movementOpening', 'title-recto-epigraph-verso'), 'title alone on a recto, epigraph on the facing verso');
  assert.equal(designSettingText('folios', true), 'on');
  assert.equal(designSettingText('margins', { inner: '0.9in' }), 'inner 0.9in');
});

