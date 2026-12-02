/** Paired HTTP acceptance for Pantheon → Igor Node → Igor Python → Suite Projects. */
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { copyFile, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { launchBrowser, page } from './browser/devtools.mjs';

const suite = fileURLToPath(new URL('../..', import.meta.url));
const { values } = parseArgs({ options: { 'igor-root': { type: 'string' }, picker: { type: 'boolean' } } });
assert.ok(values['igor-root'], 'Pass --igor-root with the Igor Python candidate checkout.');
const igor = path.resolve(values['igor-root']);
const python = (root) => path.join(root, '.venv', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python');
const sha = (root) => {
  const result = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' });
  assert.equal(result.status, 0, 'Could not establish the tested revision.');
  return result.stdout.trim();
};
const isolated = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^STEX_/i.test(name)));
for (const root of [suite, igor]) {
  const sync = spawnSync('uv', ['sync', '--locked'], { cwd: root, env: isolated, stdio: 'inherit' });
  assert.equal(sync.status, 0, 'uv sync --locked failed.');
}

const freePort = () => new Promise((resolve, reject) => {
  const socket = net.createServer().once('error', reject);
  socket.listen(0, '127.0.0.1', () => {
    const { port } = socket.address();
    socket.close(() => resolve(port));
  });
});
const ports = Object.fromEntries(await Promise.all(
  ['platform', 'python', 'node', 'pantheon', 'inference'].map(async (name) => [name, await freePort()]),
));
const address = (name) => `http://127.0.0.1:${ports[name]}`;
const server = 'https://pantheon.example.test';
const token = () => randomBytes(32).toString('hex');
const actorToken = token();
const directoryToken = token();
const bridgeToken = token();
const directoryApi = '/igor/api/directory/v1';
const projectId = 'stex://suite/project/fletcher';
const bookRef = 'stex://frige/project/fletcher';
const checks = [];
const children = [];
const scratch = await mkdtemp(path.join(os.tmpdir(), 'stex-project-directory-'));

async function request(url, options = {}) {
  return fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(10_000), ...options });
}

async function start(name, executable, args, cwd, environment, probe, expected = 200) {
  const child = spawn(executable, args, { cwd, stdio: 'inherit', env: { ...isolated, ...environment } });
  children.push(child);
  let spawnError;
  child.once('error', (error) => { spawnError = error; });
  const deadline = Date.now() + 15_000;
  while (Date.now() < deadline) {
    if (spawnError) throw spawnError;
    assert.equal(child.exitCode, null, `${name} exited during startup.`);
    const result = await request(`${address(name)}${probe}`, { signal: AbortSignal.timeout(1_000) }).catch(() => null);
    if (result) await result.body?.cancel();
    if (result?.status === expected) return child;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`${name} did not become ready.`);
}

function stop(child) {
  if (!child.pid || child.exitCode !== null || child.signalCode !== null) return Promise.resolve();
  return new Promise((resolve) => {
    child.once('exit', resolve);
    child.kill();
  });
}

const startPlatform = () => start('platform', python(suite), ['-m', 'stex'], suite, {
  STEX_PLATFORM_PORT: String(ports.platform), STEX_PLATFORM_ACTOR_SECRET: actorToken,
  STEX_PROJECT_DIRECTORY_IGOR_SECRET: directoryToken, STEX_PROJECTS_DATA_DIR: scratch,
  STEX_KNOWLEDGE_DATA_DIR: path.join(scratch, 'knowledge'), STEX_WORKSPACE_DATA_DIR: path.join(scratch, 'workspace'),
}, '/health');
const startNode = (environment = {}) => start('node', process.execPath, ['server.mjs'], path.join(igor, 'apps', 'igor'), {
  STEX_IGOR_PORT: String(ports.node), STEX_IGOR_PUBLIC_ORIGIN: server, STEX_IGOR_AUTH: 'password',
  STEX_IGOR_USERS_FILE: path.join(scratch, 'users.json'), STEX_IGOR_SESSION_SECRET: sessionToken,
  STEX_IGOR_DATA_DIR: path.join(scratch, 'igor'), STEX_INFERENCE_URL: address('inference'),
  STEX_INFERENCE_SHARED_SECRET: inferenceToken, ...environment,
}, '/igor/api/session', 401);
function publicRequest(route, { method = 'GET', headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const outgoing = http.request(`${address('pantheon')}${route}`, {
      method, agent: false, signal: AbortSignal.timeout(10_000),
      headers: { host: new URL(server).host, 'cf-connecting-ip': '192.0.2.10', ...headers },
    }, async (incoming) => {
      try {
        const parts = [];
        for await (const part of incoming) parts.push(part);
        const bytes = parts.length ? Buffer.concat(parts) : null;
        resolve(new Response(bytes, { status: incoming.statusCode, headers: incoming.headers }));
      } catch (error) { reject(error); }
    });
    outgoing.once('error', reject);
    outgoing.end(body);
  });
}
const sessionToken = token();
const inferenceToken = token();

async function signIn(username, password) {
  const response = await publicRequest('/igor/api/session', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username, password }),
  });
  assert.equal(response.status, 200, `Fixture sign-in failed for ${username}.`);
  await response.body?.cancel();
  const cookie = response.headers.get('set-cookie')?.split(';', 1)[0];
  assert.ok(cookie, 'Igor did not issue a session.');
  return cookie;
}

async function read(cookie, route, status = 200, headers = {}) {
  const response = await publicRequest(`${directoryApi}${route}`, { headers: { cookie, ...headers } });
  assert.equal(response.status, status, `Unexpected directory status for ${route}.`);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  return response.json();
}

async function waitFor(tab, expression) {
  const deadline = Date.now() + 15_000;
  while (Date.now() < deadline) {
    const value = await tab.evaluate(expression).catch(() => false);
    if (value) return value;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`The browser did not show the expected picker state: ${expression}`);
}

async function verifyPicker(cookie) {
  const unsigned = await publicRequest('/home/');
  assert.equal(unsigned.status, 303);
  assert.equal(unsigned.headers.get('location'), '/igor/login?next=%2Figor%2Fpicker');
  const admitted = await publicRequest('/igor/picker', { headers: { cookie } });
  assert.equal(admitted.headers.get('location'), '/home/');
  const created = await publicRequest('/igor/api/conversations', {
    method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify({ idempotencyKey: token() }),
  });
  assert.equal(created.status, 201);
  const recent = (await created.json()).route;
  const browser = await launchBrowser();
  let tab;
  let boundRoute;
  try {
    tab = await page(browser.devtools);
    const [name, value] = cookie.split('=', 2);
    const set = await tab.send('Network.setCookie', { name, value, url: address('pantheon'), path: '/', secure: true, httpOnly: true });
    assert.ok(set.success, 'Could not load Ada’s disposable browser session.');
    for (const width of [1440, 390]) {
      await tab.send('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: width < 600 });
      await tab.go(`${address('pantheon')}/home/`);
      await waitFor(tab, `document.querySelector('[data-picker-projects] a[href="/frige/?book=fletcher"]') !== null`);
      await waitFor(tab, `document.querySelector('[data-picker-conversations] a[href="${recent}"]') !== null`);
      assert.equal(await tab.evaluate(`document.querySelector('.picker-actions .stex-button--primary')?.getAttribute('href')`), '/igor/new');
      assert.ok(await tab.evaluate('document.documentElement.scrollWidth <= window.innerWidth'), `Picker overflow at ${width} px.`);
    }
    await tab.evaluate(`document.querySelector('[data-picker-projects] a[href="/frige/?book=fletcher"]').closest('li').querySelector('.picker-start button').click()`);
    boundRoute = await waitFor(tab, String.raw`/^\/igor\/c\/[a-z0-9]{12}$/.test(location.pathname) && location.pathname`);
    await waitFor(tab, `Boolean(document.querySelector('.igor-context a[href="/frige/?book=fletcher"]'))`);
    assert.equal(await tab.evaluate(`document.querySelector('.igor-context [aria-label="Context project"]')`), null);
  } finally {
    await tab?.close();
    await browser.close();
  }
  checks.push('opt-in landing and signed-in picker show real project and conversation links at 1440 and 390 px');
  return boundRoute;
}

async function session(cookie, route, { method = 'GET', body, status = 200 } = {}) {
  assert.match(route, /^\/igor\/c\/[a-z0-9]{12}(?:\/(?:summary|continue|messages))?$/);
  const response = await publicRequest(`/igor/api/conversations/${route.slice('/igor/c/'.length)}`, {
    method, headers: { cookie, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined,
  });
  assert.equal(response.status, status, `Unexpected session status for ${route}.`);
  return response.json();
}

function assertBook(conversation) {
  assert.equal(conversation.association.schemaVersion, 'stex.igor.association.v1');
  assert.equal(conversation.association.conversationId, conversation.id);
  assert.equal(conversation.association.projectId, projectId);
  assert.equal(conversation.context.project.reference, bookRef);
  assert.equal(conversation.context.snapshot, null);
}

try {
  const { hashPassword } = await import(pathToFileURL(path.join(igor, 'apps/igor/server/auth.mjs')).href);
  const password = token();
  const passwordHash = await hashPassword(password, 100_000);
  await writeFile(path.join(scratch, 'users.json'), JSON.stringify({ users: [
    { username: 'ada', passwordHash, role: 'owner' }, { username: 'byron', passwordHash, role: 'member' },
  ] }));
  const seed = path.join(suite, 'protocol/platform/fixtures/project-store.v1.seed.json');
  const projectFile = path.join(scratch, 'projects.json');
  await copyFile(seed, projectFile);

  let platform = await startPlatform();
  if (values.picker) await start('inference', process.execPath, ['server.mjs'], path.join(igor, 'services/inference'), {
    STEX_INFERENCE_PORT: String(ports.inference), STEX_INFERENCE_SHARED_SECRET: inferenceToken,
    STEX_INFERENCE_STATE_DIR: path.join(scratch, 'inference'), STEX_INFERENCE_CATALOG_URL: 'off', STEX_HERMES_TRANSPORT: 'fake',
  }, '/v1/hermes/health');
  await start('python', python(igor), ['-m', 'uvicorn', 'stex_igor.main:create_app', '--factory', '--host', '127.0.0.1',
    '--port', String(ports.python), '--no-access-log'], igor, {
    STEX_IGOR_PYTHON_SECRET: bridgeToken, STEX_PROJECT_DIRECTORY_URL: address('platform'),
    STEX_PROJECT_DIRECTORY_IGOR_SECRET: directoryToken,
  }, '/health');
  const bridgeEnvironment = { STEX_IGOR_PYTHON_URL: address('python'), STEX_IGOR_PYTHON_SECRET: bridgeToken };
  let node = await startNode(bridgeEnvironment);
  let scopedRoute;
  await start('pantheon', process.execPath, ['server.mjs'], path.join(suite, 'apps/pantheon'), {
    STEX_PANTHEON_PORT: String(ports.pantheon), STEX_PANTHEON_PUBLIC_ORIGIN: server, STEX_IGOR_URL: address('node'),
    STEX_PLATFORM_URL: address('platform'), STEX_PLATFORM_ACTOR_SECRET: actorToken,
    STEX_KNOWLEDGE_DATA_DIR: path.join(scratch, 'pantheon-knowledge'),
    STEX_PANTHEON_PICKER: values.picker ? '1' : '0',
  }, '/');

  const forged = { 'x-stex-actor': 'ada', 'x-stex-actor-role': 'owner', 'x-stex-platform-token': actorToken };
  await read('', '/projects', 401, forged);
  const ada = await signIn('ada', password);
  const byron = await signIn('byron', password);
  const alias = await read(ada, '/resolve?name=the%20notebook');
  assert.equal(alias.outcome, 'exact');
  assert.equal(alias.project.reference, 'stex://suite/project/field-notes');
  assert.deepEqual(alias.matched, { kind: 'alias', text: 'the notebook' });
  assert.equal((await read(ada, '/resolve?name=Fletcher')).matched.kind, 'name');
  checks.push('password sign-in, exact title and approved alias');

  const options = await read(ada, '/resolve?name=Harbour');
  assert.equal(options.outcome, 'choice');
  assert.equal(Object.hasOwn(options, 'project'), false);
  assert.deepEqual(options.candidates.map((candidate) => candidate.projectId), [
    'stex://suite/project/harbour-2025', 'stex://suite/project/harbour-2026',
  ]);
  assert.equal((await read(ada, '/projects/harbour-2025')).project.id, 'harbour-2025');
  assert.equal((await read(byron, '/resolve?name=Harbour')).project.id, 'harbour-2026');
  checks.push('ambiguity remains a choice, explicit id lookup is scoped');

  const ids = (await read(byron, '/projects', 200, forged)).projects.map((project) => project.id);
  assert.deepEqual(ids, ['fletcher', 'harbour-2026', 'ledger']);
  assert.deepEqual(await read(byron, '/projects/field-notes', 404), await read(byron, '/projects/unknown', 404));
  assert.deepEqual(await read(byron, '/resolve?name=the%20notebook'), await read(byron, '/resolve?name=unknown'));
  assert.equal((await read(ada, '/resolve?name=A&name=B', 400)).code, 'PROJECT_QUERY_INVALID');
  const direct = await request(`${address('python')}/api/v1/directory/projects`, { headers: forged });
  assert.equal(direct.status, 401);
  await direct.body?.cancel();
  checks.push('two-account isolation, forged headers refused, malformed queries refused');

  if (values.picker) {
    const route = scopedRoute = await verifyPicker(ada);
    const saved = (await session(ada, route)).conversation;
    assertBook(saved);
    assert.deepEqual(saved.messages, []);
    await session(byron, route, { status: 404 });
    await session(ada, `${route}/messages`, { method: 'POST', status: 202, body: {
      idempotencyKey: token(), content: 'Which book are we working on?',
    } });
    const deadline = Date.now() + 10_000;
    let answer;
    do {
      answer = (await session(ada, route)).conversation.messages.at(-1);
      if (answer.status !== 'pending') break;
      await new Promise((resolve) => setTimeout(resolve, 100));
    } while (Date.now() < deadline);
    assert.equal(answer.status, 'complete');
    assert.equal(answer.transport, 'fake');
    await session(ada, `${route}/summary`, { method: 'PUT', body: { baseRevision: 0, text: 'Synthetic summary.' } });
    await stop(node);
    node = await startNode(bridgeEnvironment);
    assertBook((await session(ada, route)).conversation);
    const continuation = { method: 'POST', body: { idempotencyKey: token() } };
    const continued = (await session(ada, `${route}/continue`, { ...continuation, status: 201 })).conversation;
    assertBook(continued);
    assert.equal((await session(ada, `${route}/continue`, continuation)).conversation.id, continued.id);

    const otherStart = { idempotencyKey: token(), projectId: 'fletcher', bookRef };
    const other = await publicRequest(`${directoryApi}/start`, {
      method: 'POST', headers: { cookie: byron, 'content-type': 'application/json' }, body: JSON.stringify(otherStart),
    });
    assert.equal(other.status, 201);
    const otherRoute = (await other.json()).route;
    await session(byron, `${otherRoute}/summary`, { method: 'PUT', body: { baseRevision: 0, text: 'Synthetic summary.' } });
    const reduced = JSON.parse(await readFile(seed, 'utf8'));
    reduced.projects.find((entry) => entry.id === 'fletcher').members = [];
    await writeFile(projectFile, JSON.stringify(reduced));
    assert.equal((await session(byron, `${otherRoute}/continue`, { ...continuation, status: 404 })).code, 'PROJECT_NOT_FOUND');
    await copyFile(seed, projectFile);
    checks.push('picker starts a bound session and completes a fake-transport turn, with restart, continuation, idempotent replay and live access recheck');
  }

  await stop(platform);
  assert.equal((await read(ada, '/resolve?name=Fletcher', 503)).code, 'PROJECTS_UNAVAILABLE');
  platform = await startPlatform();
  assert.equal((await read(ada, '/resolve?name=Fletcher')).project.id, 'fletcher');
  checks.push('read outage is distinct from no match, restart recovers from the same store');

  await stop(node);
  await startNode();
  const disabled = await publicRequest(`${directoryApi}/projects`, { headers: { cookie: ada } });
  assert.equal(disabled.status, 404);
  await disabled.body?.cancel();
  assert.equal((await publicRequest('/igor/api/conversations', { headers: { cookie: ada } })).status, 200);
  if (scopedRoute) {
    assertBook((await session(ada, scopedRoute)).conversation);
    const refused = await session(ada, `${scopedRoute}/messages`, { method: 'POST', status: 503, body: {
      idempotencyKey: token(), content: 'Try to continue the scoped session.',
    } });
    assert.equal(refused.code, 'PROJECTS_UNAVAILABLE');
  }
  checks.push('opt-in rollback preserves the Node conversation entry point');

  console.log(JSON.stringify({ result: 'PASS', suite: sha(suite), igor: sha(igor), checks }, null, 2));
} finally {
  await Promise.all(children.map(stop));
  await rm(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
