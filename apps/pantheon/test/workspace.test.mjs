/**
 * Pantheon workspace page tests (stex.workspace.v1, D-033 milestone 2.2).
 *
 * Proves, with disposable stubs and no network beyond loopback: the opt-in /workspace/ page and
 * its assets are served and /home/ is unchanged; the platform relay forwards workspace reads and
 * exactly two same-origin writes, drops client actor headers, asserts the admitted actor, and
 * enforces the 32 KiB body limit; and the DOM-free model helpers behave as specified.
 * Limits: no browser is run here, so rendering, focus and layout are not covered by this file.
 * Ports 4620-4621.
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import http from 'node:http';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { MAX_WRITE_BYTES, isWorkspacePath, workspaceRelay, workspaceRoute } from '../src/workspace-relay.mjs';
import {
  gridPlacement, igorBatch, igorOperationId, isOperationId, isWorkspace, moveBy, newOperationId, operations, parseProjectReference, frigeBookId,
  projectReference, resizeBy, selectSubmissions, stackedOrder, undoTarget, userBatch,
} from '../public/workspace/model.js';

const appDirectory = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FORGED = { 'x-stex-actor': 'mallory', 'x-stex-actor-role': 'owner', 'x-stex-platform-token': 'forged-token' };
const batch = { schemaVersion: 'stex.workspace.operations.v1', operationId: 'user-abcdefgh', baseRevision: 0, origin: { kind: 'user' }, operations: [{ op: 'studio', studio: 'editorial' }] };

/** Starts a real Pantheon process and waits for readiness. */
async function startPantheon(port, context, environment = {}) {
  const child = spawn(process.execPath, ['server.mjs'], { cwd: appDirectory, env: { ...process.env, STEX_PANTHEON_PORT: String(port), ...environment } });
  context.after(() => child.kill());
  await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error('Pantheon server did not start.')), 8_000);
    child.stdout.on('data', (data) => { if (data.toString().includes('ready')) { clearTimeout(timeout); resolve(); } });
    child.on('error', reject);
  });
}

test('the workspace page is served with its script and style, and /home/ is unchanged', async (context) => {
  await startPantheon(4620, context, { STEX_PLATFORM_URL: 'http://127.0.0.1:4621' });
  const base = 'http://127.0.0.1:4620';
  const page = await fetch(`${base}/workspace/`);
  assert.equal(page.status, 200);
  const html = await page.text();
  assert.match(html, /<script type="module" src="\/workspace\/main\.js"><\/script>/);
  assert.match(html, /<link rel="stylesheet" href="\/workspace\/workspace\.css">/);
  assert.match(html, /id="workspace-root"/);
  const redirect = await fetch(`${base}/workspace`, { redirect: 'manual' });
  assert.equal(redirect.status, 308);
  assert.equal(redirect.headers.get('location'), '/workspace/');
  for (const asset of ['main.js', 'model.js', 'api.js', 'store.js', 'frige-api.js', 'frige-session.js', 'widget-revision.js', 'widget-proof.js', 'workspace.css']) {
    const response = await fetch(`${base}/workspace/${asset}`);
    assert.equal(response.status, 200, asset);
    assert.match(response.headers.get('content-type'), asset.endsWith('.css') ? /text\/css/ : /text\/javascript/);
    await response.arrayBuffer();
  }
  const home = await (await fetch(`${base}/home/`)).text();
  assert.ok(!home.includes('/workspace/'), '/home/ does not load the workspace assets');
  assert.match(home, /src="\/projects\.js"/);
  const projects = await (await fetch(`${base}/projects.js`)).text();
  assert.match(projects, /^export \{ loadAll/m);
});

test('the relay forwards workspace reads and only the two writes, same-origin, with no client actor headers', async (context) => {
  const seen = [];
  const platform = http.createServer(async (request, response) => {
    const chunks = []; for await (const chunk of request) chunks.push(chunk);
    seen.push({ method: request.method, path: request.url, actor: request.headers['x-stex-actor'], token: request.headers['x-stex-platform-token'], cookie: request.headers.cookie, type: request.headers['content-type'], body: Buffer.concat(chunks).toString() });
    response.writeHead(request.url.endsWith('/restore') ? 404 : 200, { 'content-type': 'application/json' });
    response.end(JSON.stringify(request.url.endsWith('/restore') ? { error: 'gone', code: 'WORKSPACE_NOT_FOUND' } : { ok: true }));
  });
  await new Promise((resolve) => platform.listen(4621, '127.0.0.1', resolve));
  context.after(() => platform.close());
  await startPantheon(4620, context, { STEX_PLATFORM_URL: 'http://127.0.0.1:4621' });
  const base = 'http://127.0.0.1:4620';
  const post = (route, body, headers = {}) => fetch(base + route, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body });

  assert.equal((await fetch(`${base}/api/platform/v1/workspaces/home`, { headers: FORGED })).status, 200);
  assert.equal((await fetch(`${base}/api/platform/v1/workspaces/widgets`)).status, 200);
  assert.equal((await fetch(`${base}/api/platform/v1/workspaces/home/revisions`)).status, 200);
  const written = await post('/api/platform/v1/workspaces/home/operations', JSON.stringify(batch), { ...FORGED, origin: base, cookie: 'session=secret' });
  assert.equal(written.status, 200); await written.arrayBuffer();
  const restored = await post('/api/platform/v1/workspaces/home/restore', JSON.stringify({ operationId: 'undo-abcdefgh', revision: 1 }), { origin: base });
  assert.equal(restored.status, 404);
  assert.equal((await restored.json()).code, 'WORKSPACE_NOT_FOUND', 'platform error codes pass through');
  assert.deepEqual(seen.map((entry) => [entry.method, entry.path]), [
    ['GET', '/api/v1/workspaces/home'], ['GET', '/api/v1/workspaces/widgets'], ['GET', '/api/v1/workspaces/home/revisions'],
    ['POST', '/api/v1/workspaces/home/operations'], ['POST', '/api/v1/workspaces/home/restore']]);
  for (const entry of seen) { assert.equal(entry.actor, undefined, 'client actor headers never reach the platform'); assert.equal(entry.token, undefined); assert.equal(entry.cookie, undefined); }
  assert.equal(JSON.parse(seen[3].body).operationId, 'user-abcdefgh');
  const count = seen.length;

  // Everything else stays read-only or unknown.
  for (const [method, route, status] of [
    ['POST', '/api/platform/v1/workspaces/home', 405], ['POST', '/api/platform/v1/workspaces/widgets', 405], ['POST', '/api/platform/v1/workspaces/home/revisions', 405],
    ['PUT', '/api/platform/v1/workspaces/home/operations', 405], ['DELETE', '/api/platform/v1/workspaces/home', 405], ['GET', '/api/platform/v1/workspaces/home/operations', 405],
    ['GET', '/api/platform/v1/workspaces/home/unknown', 404], ['GET', '/api/platform/v1/workspaces', 404], ['POST', '/api/platform/v1/projects', 405]]) {
    const response = await fetch(base + route, { method, headers: { 'content-type': 'application/json', origin: base }, body: method === 'POST' || method === 'PUT' ? '{}' : undefined });
    assert.equal(response.status, status, `${method} ${route}`); await response.arrayBuffer();
  }
  // Cross-origin, missing content type and oversized writes are refused before reaching the platform.
  assert.equal((await post('/api/platform/v1/workspaces/home/operations', JSON.stringify(batch), { origin: 'http://evil.example' })).status, 403);
  assert.equal((await post('/api/platform/v1/workspaces/home/operations', JSON.stringify(batch), { 'sec-fetch-site': 'cross-site' })).status, 403);
  assert.equal((await fetch(`${base}/api/platform/v1/workspaces/home/operations`, { method: 'POST', headers: { 'content-type': 'text/plain' }, body: '{}' })).status, 415);
  const big = await post('/api/platform/v1/workspaces/home/operations', 'x'.repeat(MAX_WRITE_BYTES + 1), { origin: base });
  assert.equal(big.status, 413);
  assert.equal((await big.json()).code, 'WORKSPACE_TOO_LARGE');
  assert.equal(seen.length, count, 'refused requests never reach the platform');
});

test('the relay asserts the admitted actor, builds headers from scratch, and fails closed when the platform is down', async () => {
  /** Runs the relay for one fake request and captures the result. */
  async function run({ method = 'GET', route = '/home', headers = {}, chunks = [], actor = null, fetchImpl }) {
    const calls = [];
    const relay = workspaceRelay({ target: new URL('http://127.0.0.1:4340'), fetchImpl: async (url, init) => { calls.push({ url: String(url), init }); return fetchImpl(url, init); } });
    const request = { method, headers: { host: '127.0.0.1:4300', ...headers }, async *[Symbol.asyncIterator]() { yield* chunks; } };
    let status; let body;
    await relay(request, { writeHead(code) { status = code; }, end(raw) { body = raw; } }, new URL(`http://127.0.0.1:4300/api/platform/v1/workspaces${route}`), { actor });
    return { status, body: body ? JSON.parse(body) : null, calls };
  }
  const ok = async () => new Response(JSON.stringify({ workspace: {} }), { status: 200, headers: { 'content-type': 'application/json' } });
  const actor = { 'x-stex-actor': 'sha256-' + 'a'.repeat(64), 'x-stex-actor-role': 'owner', 'x-stex-platform-token': 't'.repeat(40) };

  const asserted = await run({ method: 'POST', route: '/home/operations', headers: { 'content-type': 'application/json', origin: 'http://127.0.0.1:4300', ...FORGED, cookie: 'x=1' }, chunks: [Buffer.from('{}')], actor, fetchImpl: ok });
  assert.equal(asserted.status, 200);
  const sent = asserted.calls[0].init.headers;
  assert.equal(sent['x-stex-actor'], actor['x-stex-actor'], 'the admitted actor replaces the forged one');
  assert.equal(sent['x-stex-platform-token'], actor['x-stex-platform-token']);
  assert.equal(sent.cookie, undefined);
  assert.equal(asserted.calls[0].url, 'http://127.0.0.1:4340/api/v1/workspaces/home/operations');

  const hostedRun = workspaceRelay({ target: new URL('http://127.0.0.1:4340'), hosted: true, fetchImpl: async (_url, init) => { assert.equal(init.headers['x-stex-knowledge-hosted'], '1'); return ok(); } });
  await hostedRun({ method: 'GET', headers: { host: '127.0.0.1:4300' } }, { writeHead() {}, end() {} }, new URL('http://127.0.0.1:4300/api/platform/v1/workspaces/home'), {});
  const anonymous = await run({ headers: FORGED, fetchImpl: ok });
  assert.equal(anonymous.calls[0].init.headers['x-stex-actor'], undefined, 'with no admitted actor, nothing is asserted and nothing client-supplied is forwarded');

  for (const failing of [async () => { throw new Error('refused'); }, async () => new Response('<html>', { status: 200, headers: { 'content-type': 'text/html' } }), async () => new Response('{}', { status: 302, headers: { location: '/x', 'content-type': 'application/json' } })]) {
    const down = await run({ fetchImpl: failing });
    assert.equal(down.status, 503); assert.equal(down.body.code, 'PLATFORM_UNAVAILABLE');
  }
  const conflict = await run({ method: 'POST', route: '/home/operations', headers: { 'content-type': 'application/json' }, chunks: [Buffer.from('{}')], fetchImpl: async () => new Response(JSON.stringify({ code: 'WORKSPACE_STALE' }), { status: 409, headers: { 'content-type': 'application/json' } }) });
  assert.equal(conflict.status, 409); assert.equal(conflict.body.code, 'WORKSPACE_STALE');
});

test('workspaceRoute allows exactly the five documented routes', () => {
  assert.equal(isWorkspacePath('/api/platform/v1/workspaces/home'), true);
  assert.equal(isWorkspacePath('/api/platform/v1/workspacesx'), false);
  assert.deepEqual(workspaceRoute('GET', '/api/platform/v1/workspaces/widgets'), { status: 200, upstream: '/api/v1/workspaces/widgets', write: false });
  assert.deepEqual(workspaceRoute('HEAD', '/api/platform/v1/workspaces/home'), { status: 200, upstream: '/api/v1/workspaces/home', write: false });
  assert.deepEqual(workspaceRoute('POST', '/api/platform/v1/workspaces/home/restore'), { status: 200, upstream: '/api/v1/workspaces/home/restore', write: true });
  assert.equal(workspaceRoute('POST', '/api/platform/v1/workspaces/widgets').status, 405);
  assert.equal(workspaceRoute('GET', '/api/platform/v1/workspaces/Bad_Id').status, 404);
  assert.equal(workspaceRoute('GET', '/api/platform/v1/workspaces/home/../x').status, 404);
});

test('geometry maps to grid lines, and narrow layouts stack in (y, x) order', () => {
  assert.deepEqual(gridPlacement({ x: 8, y: 0, w: 4, h: 12 }), { column: '9 / span 4', row: '1 / span 12' });
  const widgets = [
    { instance: 'c', at: { x: 8, y: 0, w: 4, h: 12 } }, { instance: 'b', at: { x: 0, y: 12, w: 4, h: 4 } },
    { instance: 'a', at: { x: 0, y: 0, w: 8, h: 12 } }, { instance: 'd', at: { x: 4, y: 12, w: 4, h: 4 } },
  ];
  assert.deepEqual(stackedOrder(widgets).map((entry) => entry.instance), ['a', 'c', 'b', 'd']);
  assert.deepEqual(widgets.map((entry) => entry.instance), ['c', 'b', 'a', 'd'], 'the input is not mutated');
});

test('move and resize are one cell, clamped to the grid, the minimum size and the height limit', () => {
  const at = { x: 0, y: 0, w: 4, h: 4 };
  assert.deepEqual(moveBy(at, 'left'), at);
  assert.deepEqual(moveBy(at, 'right'), { x: 1, y: 0, w: 4, h: 4 });
  assert.deepEqual(moveBy({ x: 8, y: 0, w: 4, h: 4 }, 'right'), { x: 8, y: 0, w: 4, h: 4 });
  assert.deepEqual(moveBy({ x: 0, y: 44, w: 4, h: 4 }, 'down'), { x: 0, y: 44, w: 4, h: 4 });
  assert.deepEqual(resizeBy(at, 'wider'), { x: 0, y: 0, w: 5, h: 4 });
  assert.deepEqual(resizeBy({ x: 8, y: 0, w: 4, h: 4 }, 'wider'), { x: 8, y: 0, w: 4, h: 4 });
  assert.deepEqual(resizeBy(at, 'narrower', { w: 4, h: 4 }), at);
  assert.deepEqual(resizeBy(at, 'shorter', { w: 3, h: 4 }), at);
  assert.equal(resizeBy({ x: 0, y: 0, w: 4, h: 24 }, 'taller').h, 24);
  assert.equal(resizeBy({ x: 0, y: 40, w: 4, h: 8 }, 'taller').h, 8);
});

test('operation ids match the contract pattern and batches carry the right origin', () => {
  for (let i = 0; i < 20; i++) assert.ok(isOperationId(newOperationId('user')));
  assert.ok(isOperationId(newOperationId('ws', {})), 'a fallback works without crypto.randomUUID');
  assert.equal(isOperationId('short'), false);
  assert.equal(isOperationId('bad id with spaces'), false);
  const user = userBatch(operations.close('igor-conversation'), 7);
  assert.equal(user.schemaVersion, 'stex.workspace.operations.v1');
  assert.deepEqual(user.origin, { kind: 'user' });
  assert.equal(user.baseRevision, 7);
  assert.ok(isOperationId(user.operationId));
  assert.deepEqual(operations.projectInEditorial('stex://frige/project/book'), [{ op: 'project', project: 'stex://frige/project/book' }, { op: 'studio', studio: 'editorial' }]);
  assert.deepEqual(operations.lockToggle('w', false), [{ op: 'lock', instance: 'w' }]);
  assert.deepEqual(operations.lockToggle('w', true), [{ op: 'unlock', instance: 'w' }]);
  const message = { id: 'msg_12345678', workspace: { operations: [{ op: 'studio', studio: 'editorial' }], simulated: true } };
  const igor = igorBatch(message, 'abcdef123456');
  assert.equal(igor.operationId, 'igor-msg_12345678');
  assert.equal(igor.operationId, igorOperationId('msg_12345678'));
  assert.ok(isOperationId(igor.operationId));
  assert.equal('baseRevision' in igor, false, 'Igor batches omit baseRevision');
  assert.deepEqual(igor.origin, { kind: 'igor', conversation: 'abcdef123456', message: 'msg_12345678', simulated: true });
});

test('only completed, unhandled assistant messages with operations are selected for submission', () => {
  const operationsList = [{ op: 'focus', instance: 'projects-navigator' }];
  const complete = { id: 'aaaaaaaa1', role: 'assistant', status: 'complete', workspace: { operations: operationsList } };
  const messages = [
    { id: 'user00001', role: 'user', status: 'complete', workspace: { operations: operationsList } },
    { id: 'pending01', role: 'assistant', status: 'pending', workspace: { operations: operationsList } },
    { id: 'failed001', role: 'assistant', status: 'failed', workspace: { operations: operationsList } },
    { id: 'plain0001', role: 'assistant', status: 'complete' },
    { id: 'empty0001', role: 'assistant', status: 'complete', workspace: { operations: [] } },
    { id: 'long00001', role: 'assistant', status: 'complete', workspace: { operations: new Array(9).fill(operationsList[0]) } },
    { id: 'bad id!!!', role: 'assistant', status: 'complete', workspace: { operations: operationsList } },
    complete,
  ];
  const handled = new Set();
  assert.deepEqual(selectSubmissions(messages, handled), [complete]);
  handled.add(complete.id);
  assert.deepEqual(selectSubmissions(messages, handled), [], 'a message already submitted is never selected again');
  assert.deepEqual(selectSubmissions(messages, new Set(['aaaaaaaa1'])), [], 'a stored verdict also prevents resubmission after a reload');
});

test('project references, workspace validation and undo targets', () => {
  assert.deepEqual(parseProjectReference('stex://frige/project/field-notes'), { product: 'frige', id: 'field-notes' });
  assert.equal(parseProjectReference('stex://frige/book/x'), null);
  assert.equal(parseProjectReference('javascript:alert(1)'), null);
  assert.equal(frigeBookId('stex://seaxneat/project/site'), null);
  assert.equal(frigeBookId('stex://frige/project/field-notes'), 'field-notes');
  assert.equal(projectReference({ reference: 'stex://frige/project/a', studio: 'frige', id: 'a' }), 'stex://frige/project/a');
  assert.equal(projectReference({ studio: 'frige', id: 'b' }), 'stex://frige/project/b');
  assert.equal(projectReference({ studio: 'frige', id: '../x' }), null);
  const good = { schemaVersion: 'stex.workspace.v1', revision: 0, widgets: [{ instance: 'a', widget: 'igor.conversation', locked: false, config: {}, at: { x: 0, y: 0, w: 8, h: 12 } }] };
  assert.equal(isWorkspace(good), true);
  assert.equal(isWorkspace({ ...good, widgets: [{ ...good.widgets[0], at: { x: 8, y: 0, w: 8, h: 12 } }] }), false, 'a widget off the grid is invalid');
  assert.equal(isWorkspace({ ...good, schemaVersion: 'other' }), false);
  assert.equal(undoTarget([{ revision: 5 }, { revision: 4 }, { revision: 3 }], 5), 4);
  assert.equal(undoTarget([{ revision: 0 }], 0), null);
  assert.equal(undoTarget([], 3), null);
});
