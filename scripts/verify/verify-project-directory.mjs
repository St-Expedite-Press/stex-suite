/** Paired HTTP acceptance for Pantheon → Igor Node → Igor Python → Suite Projects. */
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { launchBrowser, page } from './browser/devtools.mjs';
import { fixtureEnv, fixtureRequest, fixtureRevision, requireDirectFixtureProcess } from './local-fixture.mjs';

requireDirectFixtureProcess();

const suite = fileURLToPath(new URL('../..', import.meta.url));
const { values } = parseArgs({ options: { 'igor-root': { type: 'string' }, picker: { type: 'boolean' }, 'editorial-out': { type: 'string' } } });
const editorialOut = values['editorial-out'] ? path.resolve(values['editorial-out']) : null;
if (editorialOut) values.picker = true;
assert.ok(values['igor-root'], 'Pass --igor-root with the Igor Python candidate checkout.');
const igor = path.resolve(values['igor-root']);
const python = (root) => path.join(root, '.venv', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python');
const revisions = { suite: fixtureRevision(suite), igor: fixtureRevision(igor) };
assert.notEqual(revisions.suite, revisions.igor, 'Use separate Suite and Igor checkouts.');
function assertCleanPair() {
  for (const [name, root] of [['igor', igor], ['suite', suite]]) {
    const status = spawnSync('git', ['status', '--porcelain'], { cwd: root, env: fixtureEnv, encoding: 'utf8' });
    assert.equal(status.status, 0);
    assert.equal(status.stdout.trim(), '', `Use a clean ${name} checkout for revision-linked evidence.`);
    assert.equal(fixtureRevision(root), revisions[name], `The ${name} revision changed.`);
  }
}
if (editorialOut) assertCleanPair();
for (const root of [suite, igor]) {
  const sync = spawnSync('uv', ['sync', '--locked'], { cwd: root, stdio: 'inherit' });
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
  ['platform', 'python', 'node', 'pantheon', 'inference', 'frige', 'gateway', 'tunnel'].map(async (name) => [name, await freePort()]),
));
const address = (name) => `http://127.0.0.1:${ports[name]}`;
const server = 'https://pantheon.example.test';
const token = () => randomBytes(32).toString('hex');
const actorToken = token();
const directoryToken = token();
const bridgeToken = token();
const bookSessionToken = token();
const directoryApi = '/igor/api/directory/v1';
const projectId = 'stex://suite/project/fletcher';
const bookRef = 'stex://frige/project/fletcher';
const checks = [];
const children = [];
const scratch = await mkdtemp(path.join(os.tmpdir(), 'stex-project-directory-'));
const accessFile = path.join(scratch, 'book-access.json');
const bookPassword = token();
const originalPoem = '# The Hawk\n\nOver the barley field at noon\n    the hawk turned once above the barley\nand Æthelflǣd watched it go.\n';
const editedPoem = originalPoem.replace('hawk turned once', 'hawk wheeled once');
const decisionReason = 'Wheeled conveys the bird’s circular flight in a single verb.';
const sha256 = (data) => createHash('sha256').update(data).digest('hex');
const recordedTurns = [];
let gateway;
let tunnel;
let editorialReport;
const browserOrigin = () => address(editorialOut ? 'tunnel' : 'pantheon');

/** Reproduce the hosted request envelope on a disposable loopback browser origin. */
function browserTunnel() {
  return http.createServer((request, response) => {
    const headers = { ...request.headers, host: new URL(server).host, 'cf-connecting-ip': '192.0.2.10' };
    if (headers.origin === browserOrigin()) headers.origin = server;
    const target = http.request({ hostname: '127.0.0.1', port: ports.pantheon, path: request.url, method: request.method, headers }, (upstream) => {
      response.writeHead(upstream.statusCode, upstream.headers);
      upstream.pipe(response);
    });
    target.on('error', () => { response.writeHead(502); response.end(); });
    request.pipe(target);
  });
}

/** A loopback recording gateway covers production parsing without a live provider. */
function recordingGateway() {
  return http.createServer(async (request, response) => {
    try {
      const parts = [];
      for await (const part of request) parts.push(part);
      const body = JSON.parse(Buffer.concat(parts).toString('utf8'));
      const system = body.messages.filter((message) => message.role === 'system').map((message) => message.content).join('\n');
      const frame = JSON.parse(system.split('\n').find((line) => line.startsWith('{"product"')));
      const user = body.messages.filter((message) => message.role === 'user').at(-1).content;
      recordedTurns.push({ frame, user, tools: body.tools ?? null });
      let content = 'This is the Fletcher book session.';
      if (frame.product === 'frige') {
        const source = frame.context.legacy.scopeSources.find((entry) => entry.source.includes('hawk turned once'));
        if (source) content = 'Here is a more precise motion verb.\n\n' + '\x60\x60\x60stex-proposal\n' + JSON.stringify({
          changes: [{ nodeId: source.nodeId, edits: [{ find: 'hawk turned once', replace: 'hawk wheeled once' }], summary: 'Use a more precise motion verb.' }],
        }) + '\n\x60\x60\x60';
      } else if (user.includes('What changed')) {
        const evidence = frame.context.editorialEvidence;
        content = evidence
          ? `“hawk turned once” became “hawk wheeled once.” ${evidence.reason} ${evidence.citation}`
          : 'I found no confirmed editorial decision available to this conversation.';
      }
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ choices: [{ message: { content }, finish_reason: 'stop' }] }));
    } catch {
      response.writeHead(400);
      response.end();
    }
  });
}

async function start(name, executable, args, cwd, environment, probe, expected = 200) {
  const child = spawn(executable, args, { cwd, stdio: 'inherit', env: { ...fixtureEnv, ...environment } });
  children.push(child);
  let spawnError;
  child.once('error', (error) => { spawnError = error; });
  const deadline = Date.now() + 15_000;
  while (Date.now() < deadline) {
    if (spawnError) throw spawnError;
    assert.equal(child.exitCode, null, `${name} exited during startup.`);
    const result = await fixtureRequest(`${address(name)}${probe}`, { signal: AbortSignal.timeout(1_000) }).catch(() => null);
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
  STEX_FRIGE_URL: address('frige'),
  STEX_KNOWLEDGE_DATA_DIR: path.join(scratch, 'knowledge'), STEX_WORKSPACE_DATA_DIR: path.join(scratch, 'workspace'),
}, '/health');
const startNode = (environment = {}) => start('node', process.execPath, ['server.mjs'], path.join(igor, 'apps', 'igor'), {
  STEX_IGOR_PORT: String(ports.node), STEX_IGOR_PUBLIC_ORIGIN: server, STEX_IGOR_AUTH: 'password',
  STEX_IGOR_USERS_FILE: path.join(scratch, 'users.json'), STEX_IGOR_SESSION_SECRET: sessionToken,
  STEX_IGOR_DATA_DIR: path.join(scratch, 'igor'), STEX_INFERENCE_URL: address('inference'),
  STEX_INFERENCE_SHARED_SECRET: inferenceToken, ...environment,
  STEX_IGOR_BOOK_SESSION_SECRET: bookSessionToken,
}, '/igor/api/session', 401);
function publicRequest(route, { method = 'GET', headers = {}, body } = {}) {
  return fixtureRequest(`${address('pantheon')}${route}`, {
    method, body, headers: { host: new URL(server).host, 'cf-connecting-ip': '192.0.2.10', ...headers },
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

async function unlockBook(cookie) {
  const reply = await publicRequest('/frige/api/stex/access/v1/unlock', {
    method: 'POST', headers: { cookie, 'content-type': 'application/json' },
    body: JSON.stringify({ kind: 'book', id: 'fletcher', password: bookPassword }),
  });
  assert.equal(reply.status, 200);
  const unlock = reply.headers.get('set-cookie').split(';', 1)[0];
  await reply.body?.cancel();
  return `${cookie}; ${unlock}`;
}

const handoffRoute = (route) => `/frige/api/stex/book-session/v1/${route.split('/').at(-1)}`;

async function assertHandoff(cookie, route, status) {
  const response = await publicRequest(handoffRoute(route), { headers: { cookie } });
  assert.equal(response.status, status);
  return response.json();
}

async function read(cookie, route, status = 200, headers = {}) {
  const response = await publicRequest(`${directoryApi}${route}`, { headers: { cookie, ...headers } });
  assert.equal(response.status, status, `Unexpected directory status for ${route}.`);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  return response.json();
}

async function waitFor(tab, expression, timeout = 15_000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const value = await tab.evaluate(expression).catch(() => false);
    if (value) return value;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  const state = await tab.evaluate(`({ url: location.href, recovery: document.querySelector('#recovery-status')?.textContent, confirmation: document.querySelector('.decision-confirmation [role=status]')?.textContent, body: document.body?.innerText.slice(-300) })`).catch(() => null);
  throw new Error(`The browser did not show the expected state: ${expression}\n${JSON.stringify(state)}`);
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
    const set = await tab.send('Network.setCookie', { name, value, url: browserOrigin(), path: '/', secure: true, httpOnly: true });
    assert.ok(set.success, 'Could not load Ada’s disposable browser session.');
    for (const width of [1440, 390]) {
      await tab.send('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: width < 600 });
      await tab.go(`${browserOrigin()}/home/`);
      await waitFor(tab, `document.querySelector('[data-picker-projects] a[href="/frige/?book=fletcher"]') !== null`);
      await waitFor(tab, `document.querySelector('[data-picker-conversations] a[href="${recent}"]') !== null`);
      assert.equal(await tab.evaluate(`document.querySelector('.picker-actions .stex-button--primary')?.getAttribute('href')`), '/igor/new');
      assert.ok(await tab.evaluate('document.documentElement.scrollWidth <= window.innerWidth'), `Picker overflow at ${width} px.`);
    }
    await tab.evaluate(`document.querySelector('[data-picker-projects] a[href="/frige/?book=fletcher"]').closest('li').querySelector('.picker-start button').click()`);
    boundRoute = await waitFor(tab, String.raw`/^\/igor\/c\/[a-z0-9]{12}$/.test(location.pathname) && location.pathname`);
    const handoff = `/frige/?conversation=${boundRoute.split('/').at(-1)}`;
    await waitFor(tab, `Boolean(document.querySelector('.igor-context a[href="${handoff}"]'))`);
    assert.equal(await tab.evaluate(`document.querySelector('.igor-context [aria-label="Context project"]')`), null);
    if (editorialOut) await verifyEditorial(tab, boundRoute, handoff);
  } finally {
    await tab?.close();
    await browser.close();
  }
  checks.push('opt-in landing and signed-in picker show real project and conversation links at 1440 and 390 px');
  return boundRoute;
}

async function verifyEditorial(tab, route, handoff) {
  const output = path.join(editorialOut, 'fletcher-proof.pdf');
  await mkdir(editorialOut, { recursive: true });
  await assert.rejects(readFile(output), { code: 'ENOENT' }, 'Choose a fresh artifact directory.');
  await tab.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  await tab.evaluate(`document.querySelector('.igor-context').open = true; document.querySelector('a[href="${handoff}"]').click()`);
  await waitFor(tab, 'Boolean(document.querySelector("#project-password"))');
  await tab.evaluate(`document.querySelector('#project-password').value = ${JSON.stringify(bookPassword)}; document.querySelector('.unlock-panel').requestSubmit()`);
  await waitFor(tab, `Boolean(document.querySelector('#book-tree .tree-book')) && Boolean(document.querySelector('#source')?.value)`);
  assert.equal(await tab.evaluate('location.search'), `?conversation=${route.split('/').at(-1)}`);
  const nodeId = await tab.evaluate(`(async () => (await (await fetch('/frige/api/stex/publishing/v1/project/graph?book=fletcher')).json()).nodes.find((node) => node.title === 'The Hawk').id)()`);
  const manuscriptApi = `/frige/api/stex/publishing/v1/nodes/${nodeId}?book=fletcher`;
  const readNode = () => tab.evaluate(`(async () => (await fetch(${JSON.stringify(manuscriptApi)})).json())()`);
  assert.equal((await readNode()).source, originalPoem);
  await tab.evaluate(`if (!document.querySelector('#book-tree [data-tree-id="${nodeId}"]')) {
    const filter = document.querySelector('#tree-filter');
    filter.value = 'The Hawk';
    filter.dispatchEvent(new Event('input', { bubbles: true }));
  }`);
  await waitFor(tab, `Boolean(document.querySelector('#book-tree [data-tree-id="${nodeId}"]'))`);
  await tab.evaluate(`document.querySelector('#book-tree [data-tree-id="${nodeId}"]').click()`);
  await waitFor(tab, `document.querySelector('#source')?.value.includes('hawk turned once')`);
  await tab.evaluate(`document.querySelector('#show-thread').click()`);
  await waitFor(tab, `document.querySelector('#turn-form [type=submit]')?.disabled === false`);
  await tab.evaluate(`const message = document.querySelector('#message'); message.value = 'Revise the hawk’s motion verb.'; message.dispatchEvent(new Event('input', { bubbles: true })); document.querySelector('#turn-form').requestSubmit()`);
  await waitFor(tab, `document.querySelector('.change-card .accept')?.textContent === 'Apply' && document.querySelector('.diff-add')?.textContent.includes('hawk wheeled once')`);
  const proposal = recordedTurns.find((entry) => entry.frame.product === 'frige');
  assert.equal(proposal.frame.context.legacy.scopeSources.find((entry) => entry.nodeId === nodeId).sourceHash, sha256(originalPoem));
  assert.equal((await readNode()).source, originalPoem);
  await tab.evaluate(`document.querySelector('.change-card .accept').click()`);
  await waitFor(tab, 'Boolean(document.querySelector(".decision-confirmation textarea"))');
  assert.equal((await readNode()).source, editedPoem);
  await tab.send('Page.setDownloadBehavior', { behavior: 'allow', downloadPath: editorialOut });
  await tab.evaluate(`document.querySelector('#build').click()`);
  await waitFor(tab, `document.querySelector('.proof-download')?.hidden === false`, 90_000);
  await tab.evaluate(`document.querySelector('.proof-download').click()`);
  let pdf;
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    pdf = await readFile(output).catch(() => null);
    if (pdf?.length) break;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  assert.ok(pdf?.subarray(0, 5).equals(Buffer.from('%PDF-')), 'The browser must download a PDF.');
  const compileHash = await tab.evaluate(`(async () => (await (await fetch('/frige/api/stex/publishing/v1/project/page-map?book=fletcher')).json()).pdfSha256)()`);
  assert.equal(sha256(pdf), compileHash);
  const text = spawnSync('pdftotext', [output, '-'], { encoding: 'utf8', windowsHide: true });
  assert.equal(text.status, 0);
  assert.match(text.stdout, /hawk wheeled once/);
  await tab.evaluate(`const field = document.querySelector('.decision-confirmation textarea'); field.value = ${JSON.stringify(decisionReason)}; field.form.requestSubmit()`);
  const revisionId = await waitFor(tab, `document.querySelector('.decision-confirmation [role=status]')?.textContent.match(/Decision recorded for revision ([a-f0-9-]+)\\./)?.[1]`);
  const revision = await tab.evaluate(`(async () => (await fetch('/frige/api/stex/publishing/v1/nodes/${nodeId}/revisions/${revisionId}?book=fletcher')).json())()`);
  assert.equal(revision.hash, sha256(editedPoem));
  await tab.go(`${browserOrigin()}/home/`);
  await waitFor(tab, `Boolean(document.querySelector('[data-picker-projects] a[href="/frige/?book=fletcher"]'))`);
  await tab.evaluate(`document.querySelector('[data-picker-projects] a[href="/frige/?book=fletcher"]').closest('li').querySelector('.picker-start button').click()`);
  const fresh = await waitFor(tab, String.raw`/^\/igor\/c\/[a-z0-9]{12}$/.test(location.pathname) && location.pathname`);
  assert.notEqual(fresh, route);
  await waitFor(tab, "Boolean(document.querySelector('#igor-composer-input'))");
  await tab.evaluate("document.querySelector('#igor-composer-input').focus()");
  await tab.send('Input.insertText', { text: 'What changed in The Hawk and why?' });
  await waitFor(tab, "document.querySelector('.igor-send')?.disabled === false");
  await tab.evaluate("document.querySelector('.igor-send').click()");
  const citation = `stex://frige/revision/${revisionId}`;
  const answer = await waitFor(tab, `(async () => {
    const response = await fetch('/igor/api/conversations/' + location.pathname.split('/').at(-1));
    const latest = (await response.json()).conversation?.messages.at(-1);
    return latest?.status === 'complete' && latest.content;
  })()`);
  assert.ok(answer.includes(decisionReason) && answer.includes('hawk wheeled once') && answer.includes(citation));
  await waitFor(tab, `document.body.innerText.includes(${JSON.stringify(citation)})`);
  const recall = recordedTurns.find((entry) => entry.user.includes('What changed'));
  assert.equal(recall.frame.context.editorialEvidence.citation, citation);
  assert.equal(recall.frame.context.editorialEvidence.revisionHash, revision.hash);
  assert.deepEqual(recall.frame.operation, { kind: 'conversation' });
  assert.deepEqual(recall.tools, []);
  editorialReport = { initialConversation: route, freshConversation: fresh, nodeId, revisionId, citation,
    contractId: recall.frame.context.editorialEvidence.contractId, decisionId: recall.frame.context.editorialEvidence.decisionId,
    beforeSha256: sha256(originalPoem), afterSha256: revision.hash, pdfSha256: compileHash, pdfBytes: pdf.length };
  checks.push('same-account browser handoff, Frige unlock, exact-source proposal, explicit Apply, compiler-matched download, confirmed decision and cited fresh recall');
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

  if (editorialOut) {
    const manuscripts = path.join(scratch, 'books', 'fletcher', 'manuscript');
    await mkdir(path.join(manuscripts, '01_Field'), { recursive: true });
    await writeFile(path.join(manuscripts, 'Programme.md'), '# Programme\n\n- [The Hawk](01_Field/The_Hawk.md)\n');
    await writeFile(path.join(manuscripts, '01_Field', 'The_Hawk.md'), originalPoem);
    const { openProjectAccess } = await import('../../apps/frige/src/project-access.mjs');
    await openProjectAccess({ file: accessFile }).setPassword('book', 'fletcher', bookPassword);
    gateway = recordingGateway();
    await new Promise((resolve, reject) => gateway.once('error', reject).listen(ports.gateway, '127.0.0.1', resolve));
    await start('frige', process.execPath, ['server.mjs'], path.join(suite, 'apps/frige'), {
      STEX_FRIGE_PORT: String(ports.frige), STEX_FRIGE_BASE_PATH: '/frige', STEX_FRIGE_BOOKS_DIR: path.join(scratch, 'books'),
      STEX_FRIGE_PROJECT_DIR: path.join(scratch, 'frige'), STEX_FRIGE_ACCESS_FILE: accessFile, STEX_PLATFORM_ACTOR_SECRET: actorToken,
      STEX_INFERENCE_URL: address('inference'), STEX_INFERENCE_SHARED_SECRET: inferenceToken, STEX_PANTHEON_URL: address('pantheon'),
    }, '/frige/api/stex/projects');
  }
  let platform = await startPlatform();
  if (values.picker) await start('inference', process.execPath, ['server.mjs'], path.join(igor, 'services/inference'), {
    STEX_INFERENCE_PORT: String(ports.inference), STEX_INFERENCE_SHARED_SECRET: inferenceToken,
    STEX_INFERENCE_STATE_DIR: path.join(scratch, 'inference'), STEX_INFERENCE_CATALOG_URL: 'off', STEX_HERMES_TRANSPORT: 'fake',
    ...(editorialOut && {
      STEX_HERMES_TRANSPORT: 'remote', STEX_HERMES_URL: address('gateway'), STEX_HERMES_API_KEY: token(),
      STEX_HERMES_ISOLATION: 'verified', STEX_HERMES_TOOL_POLICY: 'conversational-only',
      STEX_HERMES_FRIGE_URL: address('gateway'), STEX_HERMES_FRIGE_API_KEY: token(), STEX_HERMES_FRIGE_ISOLATION: 'verified',
    }),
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
    STEX_FRIGE_URL: address('frige'), STEX_IGOR_BOOK_SESSION_SECRET: bookSessionToken,
    STEX_KNOWLEDGE_DATA_DIR: path.join(scratch, 'pantheon-knowledge'),
    STEX_PANTHEON_PICKER: values.picker ? '1' : '0',
  }, '/');
  if (editorialOut) {
    tunnel = browserTunnel();
    await new Promise((resolve, reject) => tunnel.once('error', reject).listen(ports.tunnel, '127.0.0.1', resolve));
  }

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
  const direct = await fixtureRequest(`${address('python')}/api/v1/directory/projects`, { headers: forged });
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
    assert.equal(answer.transport, editorialOut ? 'remote' : 'fake');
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
    if (editorialOut) {
      const adaUnlocked = await unlockBook(ada);
      const byronUnlocked = await unlockBook(byron);
      assert.equal((await assertHandoff(adaUnlocked, route, 200)).book, 'fletcher');
      assert.equal((await assertHandoff(adaUnlocked, `/igor/c/${continued.id}`, 200)).book, 'fletcher');
      await assertHandoff(byronUnlocked, route, 404);
      await assertHandoff(byronUnlocked, otherRoute, 200);
      const message = 'What changed in The Hawk? Check this second account.';
      const ask = await publicRequest(`${handoffRoute(otherRoute)}/messages`, {
        method: 'POST', headers: { cookie: byronUnlocked, 'content-type': 'application/json' },
        body: JSON.stringify({ idempotencyKey: token(), content: message }),
      });
      assert.equal(ask.status, 202);
      await ask.body?.cancel();
      const deadline = Date.now() + 10_000;
      let reply;
      do {
        reply = (await session(byron, otherRoute)).conversation.messages.at(-1);
        if (reply?.status !== 'pending') break;
        await new Promise((resolve) => setTimeout(resolve, 100));
      } while (Date.now() < deadline);
      assert.equal(reply?.status, 'complete');
      assert.equal(reply.content, 'I found no confirmed editorial decision available to this conversation.');
      assert.equal(recordedTurns.find((entry) => entry.user === message)?.frame.context.editorialEvidence, undefined);
      const { openProjectAccess } = await import('../../apps/frige/src/project-access.mjs');
      await openProjectAccess({ file: accessFile }).setPassword('book', 'fletcher', token());
      assert.equal((await assertHandoff(adaUnlocked, route, 403)).code, 'PROJECT_LOCKED');
      const locked = await publicRequest(`${handoffRoute(route)}/messages`, {
        method: 'POST', headers: { cookie: adaUnlocked, 'content-type': 'application/json' },
        body: JSON.stringify({ idempotencyKey: token(), content: 'What changed after Frige access was revoked?' }),
      });
      assert.equal(locked.status, 403);
      await locked.body?.cancel();
      checks.push('book handoff survives Igor restart and continuation, and Frige lock rotation immediately refuses access');
      checks.push('second account with the same book access cannot open the first conversation or retrieve its confirmed evidence');
    }
    await session(byron, `${otherRoute}/summary`, { method: 'PUT', body: { baseRevision: 0, text: 'Synthetic summary.' } });
    const reduced = JSON.parse(await readFile(seed, 'utf8'));
    reduced.projects.find((entry) => entry.id === 'fletcher').members = [];
    await writeFile(projectFile, JSON.stringify(reduced));
    assert.equal((await session(byron, `${otherRoute}/continue`, { ...continuation, status: 404 })).code, 'PROJECT_NOT_FOUND');
    if (editorialOut) await assertHandoff(byron, otherRoute, 404);
    await copyFile(seed, projectFile);
    checks.push('picker starts a bound session and completes a local test turn, with restart, continuation, idempotent replay and live access recheck');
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

  const report = { result: 'PASS', ...revisions, node: process.version, checks, ...(editorialReport && { editorial: editorialReport }) };
  if (editorialOut) {
    assertCleanPair();
    await writeFile(path.join(editorialOut, 'report.json'), JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
  }
  console.log(JSON.stringify(report, null, 2));
} finally {
  await Promise.all(children.map(stop));
  if (gateway) await new Promise((resolve) => gateway.close(resolve));
  if (tunnel) await new Promise((resolve) => tunnel.close(resolve));
  await rm(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
