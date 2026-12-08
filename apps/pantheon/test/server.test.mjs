/** Pantheon regression tests source that checks server behavior with disposable fixtures. */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import http from 'node:http';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { localProxyTarget, mountedApplication, validateRegistry } from '../src/shell.mjs';
import { appBase, appUrl } from '../workspaces/frige/base-path.js';
import { MAIN, turnPath, turnsPath } from '../workspaces/frige/sessions.js';

const appDirectory = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('the first conversation keeps the scope’s original thread routes and later ones use their own', () => {
  assert.equal(MAIN, 'main');
  assert.equal(turnsPath('book', MAIN), '/api/scopes/book/turns');
  assert.equal(turnPath('book', MAIN), '/api/scopes/book/turn');
  assert.equal(turnsPath('node-0123456789abcdef0123', 'c-0123456789abcdef'), '/api/scopes/node-0123456789abcdef0123/conversations/c-0123456789abcdef/turns');
  assert.equal(turnPath('book', 'c-0123456789abcdef'), '/api/scopes/book/conversations/c-0123456789abcdef/turn');
  assert.equal(appUrl(turnPath('book', 'c-0123456789abcdef'), 'http://127.0.0.1:4300/frige/'), '/frige/api/stex/publishing/v1/scopes/book/conversations/c-0123456789abcdef/turn');
});

test('publishing UI resolves versioned APIs without changing proof resources or mount selection', () => {
  assert.equal(appBase('http://127.0.0.1:4300/frige/?book=fixture'), '/frige');
  assert.equal(appUrl('/api/project/graph', 'http://127.0.0.1:4300/frige/'), '/frige/api/stex/publishing/v1/project/graph');
  assert.equal(appUrl('/vendor/pdfjs/pdf.min.mjs', 'http://127.0.0.1:4300/frige/'), '/frige/vendor/pdfjs/pdf.min.mjs');
  assert.throws(() => appUrl('api/project/graph'), /start with/);
});

/** Starts Pantheon with disposable roots and waits for readiness. */
async function startPantheon(root, port, context, environment = {}) {
  const child = spawn(process.execPath, ['server.mjs'], { cwd: appDirectory, env: { ...process.env, STEX_PANTHEON_PORT: String(port), STEX_FRIGE_BOOKS_DIR: root, STEX_PANTHEON_PICKER: '', ...environment } });
  context.after(async () => { child.kill(); await rm(root, { recursive: true, force: true }); });
  await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error('Pantheon server did not start.')), 5_000);
    child.stdout.on('data', (data) => { if (data.toString().includes('ready')) { clearTimeout(timeout); resolve(); } });
    child.on('error', reject);
  });
}

/** Starts Frige with disposable publishing state and fake inference. */
async function startFrige(root, port, context) {
  const local = await mkdtemp(path.join(os.tmpdir(), 'stex-frige-compat-'));
  const child = spawn(process.execPath, ['server.mjs'], { cwd: path.resolve(appDirectory, '../frige'), env: { ...process.env, STEX_FRIGE_PORT: String(port), STEX_FRIGE_BOOKS_DIR: root, STEX_FRIGE_PROJECT_DIR: local, STEX_FRIGE_BASE_PATH: '/frige', STEX_FRIGE_INFERENCE_MODE: 'fake' } });
  context.after(async () => { const exited = new Promise((resolve) => child.once('exit', resolve)); child.kill(); await exited; await rm(local, { recursive: true, force: true }); });
  await new Promise((resolve, reject) => { child.stdout.on('data', (data) => { if (data.toString().includes('ready')) resolve(); }); child.on('error', reject); child.on('exit', (code) => { if (code) reject(new Error('Frige startup failed.')); }); });
  return { STEX_FRIGE_URL: `http://127.0.0.1:${port}` };
}

test('defines stable shell routes and rejects non-loopback proxy targets', () => {
  assert.equal(mountedApplication('/frige/api/health')?.id, 'frige');
  assert.equal(mountedApplication('/woden/')?.state, 'deferred');
  assert.equal(mountedApplication('/igor/c/abc')?.id, 'igor');
  assert.equal(localProxyTarget('http://127.0.0.1:4310', 'http://localhost:1').port, '4310');
  assert.throws(() => localProxyTarget('https://example.test', 'http://localhost:1'), /loopback HTTP/);
  assert.throws(() => localProxyTarget('http://127.0.0.1:4310/base', 'http://localhost:1'), /loopback HTTP/);
});

test('loads the five application identities from the v2 registry', async () => {
  const registry = JSON.parse(await readFile(path.resolve(appDirectory, '..', '..', 'protocol', 'applications', 'registry.v2.json'), 'utf8'));
  const applications = validateRegistry(registry);
  assert.deepEqual(applications.map(({ id, kind, route, state }) => ({ id, kind, route, state })), [
    { id: 'frige', kind: 'studio', route: '/frige/', state: 'active' },
    { id: 'seaxneat', kind: 'studio', route: '/seaxneat/', state: 'active' },
    { id: 'eostre', kind: 'studio', route: '/eostre/', state: 'deferred' },
    { id: 'woden', kind: 'studio', route: '/woden/', state: 'deferred' },
    { id: 'igor', kind: 'application', route: '/igor/', state: 'active' },
  ]);
  assert.throws(() => validateRegistry({ ...registry, schemaVersion: 'stex.applications.registry.v1' }), /invalid/);
  assert.throws(() => validateRegistry({ ...registry, applications: registry.applications.map((entry) => entry.id === 'igor' ? { ...entry, kind: 'agent' } : entry) }), /invalid/);
  assert.throws(() => validateRegistry({ ...registry, applications: registry.applications.slice(0, 4) }), /invalid/);
});

test('routes compatibility aliases, deferred applications, and mounted loopback applications', async (context) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'stex-books-'));
  const upstream = http.createServer((request, response) => {
    response.writeHead(200, { 'content-type': 'application/json' }); response.end(JSON.stringify({ path: request.url, prefix: request.headers['x-forwarded-prefix'] }));
  });
  await new Promise((resolve) => upstream.listen(4399, '127.0.0.1', resolve));
  context.after(() => upstream.close());
  await startPantheon(root, 4400, context, { STEX_FRIGE_URL: 'http://127.0.0.1:4399' });
  const alias = await fetch('http://127.0.0.1:4400/texgraph/?book=fixture', { redirect: 'manual' });
  assert.equal(alias.status, 308); assert.equal(alias.headers.get('location'), '/frige/?book=fixture');
  const deferred = await fetch('http://127.0.0.1:4400/eostre/');
  assert.equal(deferred.status, 200); assert.match(await deferred.text(), /Planned\. Not available yet\./);
  const proxied = await fetch('http://127.0.0.1:4400/frige/api/health?book=fixture');
  assert.deepEqual(await proxied.json(), { path: '/frige/api/health?book=fixture', prefix: '/frige' });
  const legacy = await fetch('http://127.0.0.1:4400/api/books');
  assert.deepEqual(await legacy.json(), { path: '/frige/api/stex/legacy-books/v1', prefix: '/frige' });
  const workspace = await fetch('http://127.0.0.1:4400/seaxneat/?project=fixture', { redirect: 'manual' });
  assert.equal(workspace.status, 308); assert.equal(workspace.headers.get('location'), '/workspaces/seaxneat/?project=fixture');
  const composed = await (await fetch('http://127.0.0.1:4400/workspaces/seaxneat/')).text();
  assert.match(composed, /id="development-workspace"/); assert.match(composed, /aria-label="Pantheon"/);
  assert.match(composed, /workspace-assets\/seaxneat.js/);
  const unsafe = await fetch('http://127.0.0.1:4400/frige/%2e%2e/secret');
  assert.equal(unsafe.status, 404);
});

test('owns the publishing library and workstation inside the platform shell even when the engine is unavailable', async (context) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'stex-platform-publishing-'));
  await startPantheon(root, 4493, context, { STEX_FRIGE_URL: 'http://127.0.0.1:4494' });
  const base = 'http://127.0.0.1:4493';
  const library = await (await fetch(base + '/frige/')).text();
  const workspace = await (await fetch(base + '/frige/?book=fixture')).text();
  for (const html of [library, workspace]) {
    assert.match(html, /aria-label="Pantheon"/);
    assert.equal((html.match(/<main /g) || []).length, 1);
    assert.equal((html.match(/<header class="masthead/g) || []).length, 1);
    assert.doesNotMatch(html, /masthead--full|masthead--compact|src=".*masthead\.js"/);
  }
  // Editorial conversations: the switcher, the actions menu and the two native dialogs ship in the workspace fragment.
  for (const id of ['session-bar', 'session-switcher', 'session-actions', 'session-name', 'session-summary', 'session-note']) assert.match(workspace, new RegExp('id="' + id + '"'), id);
  assert.match(workspace, /does not accept, reject or apply any proposal/);
  assert.match(library, /Book projects/); assert.match(workspace, /id="source"/); assert.match(workspace, /id="proof-viewer"/);
  for (const asset of ['app.js', 'base-path.js', 'lobby.js', 'style.css', 'proof-viewer.js', 'sessions.js', 'thread.js', 'workspace.js']) assert.equal((await fetch(base + '/frige/' + asset)).status, 200);
  // The More menu opens the shared Company screen filtered to Frige; the retired model dialog is gone.
  assert.match(workspace, /<details id="settings-menu" class="settings-menu"><summary aria-label="More Frige actions">More<\/summary><div class="settings-items"><a id="company-settings" href="\/igor\/team\?app=frige">Company &amp; models<\/a><\/div><\/details>/);
  assert.doesNotMatch(workspace, /configure-models|role="menu"/);
  const retiredDialog = await fetch(base + '/frige/model-settings.js');
  assert.notEqual(retiredDialog.status, 200, 'the retired dialog module is no longer served by Pantheon'); await retiredDialog.arrayBuffer();
  assert.doesNotMatch(await readFile(path.join(appDirectory, 'workspaces', 'frige', 'app.js'), 'utf8'), /model-settings|createModelSettings|configure-models/);
  // Seaxneat's workspace links the same screen, filtered to Seaxneat, as labelled utility navigation.
  assert.match(await readFile(path.join(appDirectory, 'workspaces', 'seaxneat', 'main.tsx'), 'utf8'), /const companyHref: string = '\/igor\/team\?app=seaxneat';[\s\S]*<nav className="workspace-utilities" aria-label="Workspace settings"><a className="workspace-link" href=\{companyHref\}>Company &amp; models<\/a><\/nav>/);
  const api = await fetch(base + '/frige/api/stex/publishing/v1/project/graph?book=fixture');
  assert.equal(api.status, 502);
});

test('Home stays the command center by default and the opt-in picker retains it separately', async (context) => {
  const regularRoot = await mkdtemp(path.join(os.tmpdir(), 'stex-regular-home-'));
  const pickerRoot = await mkdtemp(path.join(os.tmpdir(), 'stex-picker-home-'));
  await startPantheon(regularRoot, 4475, context);
  await startPantheon(pickerRoot, 4476, context, { STEX_PANTHEON_PICKER: '1' });
  const regular = 'http://127.0.0.1:4475';
  const optedIn = 'http://127.0.0.1:4476';
  assert.match(await (await fetch(regular + '/home/')).text(), /Continue working/);
  assert.equal((await fetch(regular + '/command-center/')).status, 404);
  const picker = await (await fetch(optedIn + '/home/')).text();
  assert.match(picker, /class="stex-button stex-button--primary" href="\/igor\/new">New conversation/);
  assert.match(picker, /href="\/command-center\/">Command center/);
  assert.match(picker, /data-picker-projects/);
  assert.match(picker, /data-picker-conversations/);
  assert.doesNotMatch(picker, /Continue working/);
  assert.match(await (await fetch(optedIn + '/command-center/')).text(), /Continue working/);
  assert.deepEqual(
    await (await fetch(optedIn + '/')).text(),
    await (await fetch(regular + '/')).text(),
    'the splash document stays identical with the picker opt-in',
  );
  const returned = await fetch(optedIn + '/igor/picker?next=https://example.test', { redirect: 'manual' });
  assert.equal(returned.status, 303);
  assert.equal(returned.headers.get('location'), '/home/');
});

test('serves the public splash with a real local entry and no counterfeit authentication', async (context) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'stex-books-'));
  await startPantheon(root, 4401, context);
  const response = await fetch('http://127.0.0.1:4401/');
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type'), /text\/html/);
  const html = await response.text();
  assert.match(html, /<html lang="en" data-stex-app="pantheon">/);
  assert.match(html, /<h1[^>]*id="splash-title"/);
  assert.match(html, /<a class="stex-button stex-button--primary splash-action" href="\/home\/" aria-describedby="splash-status">Sign in<\/a>/);
  assert.match(html, /id="splash-status">Local workspace · single user/);
  assert.doesNotMatch(html, /<form|type="password"|Create an account/i);
  assert.match(html, /<div class="splash-art" aria-hidden="true">/);
  assert.match(html, /<img class="splash-still" alt=""/);
  const video = /<video[^>]*>/.exec(html)[0];
  assert.doesNotMatch(video, /autoplay/);
  for (const attribute of ['muted', 'loop', 'playsinline', 'preload="none"']) assert.ok(video.includes(attribute), attribute);
  assert.match(html, /<button class="splash-motion-toggle" type="button" hidden>/);

  await assertReferences(html, 'http://127.0.0.1:4401');
});

// Every local file a page references (src, href, srcset) is served with its type and nosniff.
/** Verifies the linked assets, fragment targets or descriptors in a response. */
async function assertReferences(html, base) {
  const types = { '.webm': 'video/webm', '.mp4': 'video/mp4', '.webp': 'image/webp', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };
  const references = new Set([...html.matchAll(/(?:src|href)="(\/[^"]+)"/g)].map(([, reference]) => reference));
  for (const [, list] of html.matchAll(/srcset="([^"]+)"/g)) for (const candidate of list.split(',')) references.add(candidate.trim().split(/\s+/)[0]);
  // Page routes end in "/", except the Company screen (/igor/team), whose route is checked by the Igor composition test.
  for (const reference of [...references].filter((entry) => !entry.endsWith('/') && entry !== '/igor/team')) {
    const asset = await fetch(`${base}${reference}`, { method: 'HEAD' });
    assert.equal(asset.status, 200, reference);
    assert.equal(asset.headers.get('content-type'), types[path.extname(reference)], reference);
    assert.equal(asset.headers.get('x-content-type-options'), 'nosniff');
  }
}

test('serves the command-center pages with honest states and no mockup records', async (context) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'stex-books-'));
  await startPantheon(root, 4402, context);
  const base = 'http://127.0.0.1:4402';
  for (const tab of ['home', 'projects', 'studios', 'graph', 'activity']) {
    const bare = await fetch(`${base}/${tab}`, { redirect: 'manual' });
    assert.equal(bare.status, 308, tab); assert.equal(bare.headers.get('location'), `/${tab}/`);
    const page = await (await fetch(`${base}/${tab}/`)).text();
    assert.match(page, new RegExp(`<a href="/${tab}/" aria-current="page">`), tab);
    assert.equal((page.match(/aria-current="page"/g) || []).length, 1, tab);
    // The Company utility link is on every page, outside the tab list, and not current here.
    assert.match(page, /<\/ul><a class="utility-link" href="\/igor\/team">Company<span class="stex-visually-hidden"> — model configuration<\/span><\/a>/, tab);
    assert.doesNotMatch(page, /<li><a[^>]*href="\/igor\/team"/, tab);
    assert.doesNotMatch(/<video[^>]*>/.exec(page)[0], /autoplay/, tab);
    assert.doesNotMatch(page, /Marriage of Heaven|stexpedite\.press|Pantheon Interface|Build completed|undefined/, tab);
  }
  const home = await (await fetch(`${base}/home/`)).text();
  for (const [studio, state] of [['frige', 'Open'], ['seaxneat', 'Open'], ['eostre', 'Planned'], ['woden', 'Planned']]) {
    assert.match(home, new RegExp(`<li data-stex-app="${studio}"><a class="studio-card" href="/${studio}/">[\\s\\S]*?<span class="studio-state">${state}`), studio);
  }
  assert.match(home, /<h2 class="igor-name" id="igor-title">Igor<\/h2>/);
  assert.match(home, /<input class="igor-input"[^>]* disabled>/);
  assert.match(home, /<input class="igor-input"[^>]* maxlength="6000"/);
  // The Igor box is a handoff composer: it opens a conversation in Igor.
  assert.match(home, /<form class="igor-form" novalidate>/);
  assert.match(home, /<button class="stex-button stex-button--primary igor-send" type="submit" aria-label="Send to Igor" disabled>/);
  assert.doesNotMatch(home, /igor-note|Your message opens/);
  assert.match(home, /<a class="section-link" href="\/igor\/">All conversations <span aria-hidden="true">→<\/span><\/a>/);
  assert.doesNotMatch(home, /Nothing you ask is stored/);
  const script = await readFile(path.join(appDirectory, 'public', 'igor.js'), 'utf8');
  assert.match(script, /fetch\('\/igor\/api\/conversations'/); assert.match(script, /idempotencyKey/); assert.match(script, /location\.assign\(result\.route\)/);
  assert.doesNotMatch(script, /localStorage|\/api\/igor\/turn/);
  assert.match(await readFile(path.join(appDirectory, 'public', 'projects.js'), 'utf8'), /application\.kind === 'studio' && application\.state === 'active'/);
  assert.match(home, /data-projects="continue"/); assert.match(home, /data-projects="recent" data-limit="5"/);
  await assertReferences(home, base);
  assert.match(await (await fetch(`${base}/graph/`)).text(), /User Graph and sources/);
  assert.deepEqual(await (await fetch(`${base}/api/knowledge/v1`)).json(), { enabled: false });
  assert.match(await (await fetch(`${base}/activity/`)).text(), /Not available yet/);
  const deferred = await (await fetch(`${base}/eostre/`)).text();
  assert.match(deferred, /<html lang="en" data-stex-app="eostre">/);
  assert.match(deferred, /<h1 class="page-title">Ēostre<\/h1>/);
  assert.match(deferred, /Visual work and print production/);
  assert.doesNotMatch(deferred, /undefined/);
});

test('declares exactly the encoded codec string for every video source', async () => {
  const manifest = JSON.parse(await readFile(path.resolve(appDirectory, '..', '..', 'assets', 'manifest.json'), 'utf8'));
  const recorded = new Map(manifest.assets.flatMap((asset) => asset.derivatives || []).filter((entry) => entry.codecs).map((entry) => [entry.path, entry.codecs]));
  const { homePage } = await import('../src/pages.mjs');
  const pages = [await readFile(path.join(appDirectory, 'public', 'index.html'), 'utf8'), homePage([])];
  let checked = 0;
  for (const html of pages) {
    for (const [, src, codec] of html.matchAll(/<source[^>]*src="([^"]+)"[^>]*codecs="([^"]+)"/g)) {
      assert.equal(codec, recorded.get(`apps/pantheon/public${src}`), src); checked += 1;
    }
  }
  assert.equal(checked, 12);
});

test('keeps studio and assistant text out of innerHTML', async () => {
  for (const file of ['projects.js', 'igor.js', 'motion.js']) assert.doesNotMatch(await readFile(path.join(appDirectory, 'public', file), 'utf8'), /innerHTML|insertAdjacentHTML|outerHTML/, file);
});

test('proxies Igor, publishes the v2 registry, and no longer relays turns itself', async (context) => {
  const seen = [];
  const igor = http.createServer(async (request, response) => {
    let raw = ''; for await (const part of request) raw += part;
    seen.push({ method: request.method, path: request.url, host: request.headers.host, forwardedHost: request.headers['x-forwarded-host'], body: raw });
    response.writeHead(request.method === 'POST' ? 201 : 200, { 'content-type': 'application/json' }); response.end(JSON.stringify({ path: request.url, prefix: request.headers['x-forwarded-prefix'] }));
  });
  await new Promise((resolve) => igor.listen(4409, '127.0.0.1', resolve));
  context.after(() => igor.close());
  await startPantheon(await mkdtemp(path.join(os.tmpdir(), 'stex-books-')), 4410, context, { STEX_IGOR_URL: 'http://127.0.0.1:4409' });
  const base = 'http://127.0.0.1:4410';
  const composed = await fetch(`${base}/igor/c/abc123def456`);
  assert.match(await composed.text(), /data-stex-composed="true"/);
  assert.match(composed.headers.get('content-security-policy'), /img-src 'self' data:/);
  assert.deepEqual(await (await fetch(`${base}/igor/api/interface`)).json(), { path: '/igor/api/interface', prefix: '/igor' });
  // The Company screen is composed like the other Igor pages, with or without a trailing
  // slash and an app filter; the Company link, not the Igor tab, is the current location.
  for (const route of ['/igor/team', '/igor/team/', '/igor/team?app=frige', '/igor/team/?app=seaxneat']) {
    const before = seen.length;
    const team = await fetch(`${base}${route}`);
    assert.equal(team.status, 200, route);
    assert.match(team.headers.get('content-security-policy'), /frame-ancestors 'self'/, route);
    const html = await team.text();
    assert.match(html, /data-stex-composed="true"/, route); assert.match(html, /<script type="module" src="\/igor-interface.js">/, route);
    assert.match(html, /<a class="utility-link" href="\/igor\/team" aria-current="page">Company/, route);
    assert.match(html, /<a href="\/igor\/">Igor<\/a>/, route);
    assert.equal((html.match(/aria-current="page"/g) || []).length, 1, route);
    assert.equal(seen.length, before, `${route} is composed by Pantheon, not proxied`);
  }
  assert.match(await (await fetch(`${base}/igor/`)).text(), /<a href="\/igor\/" aria-current="page">Igor<\/a>[\s\S]*<a class="utility-link" href="\/igor\/team">Company/);
  // Instrumental pages carry the phone menu button, hidden until shell-menu.js enhances it; it names the
  // current destination and never adds a second aria-current. Editorial pages have neither button nor script.
  const igorPage = await (await fetch(`${base}/igor/`)).text();
  assert.match(igorPage, /<button class="tabs-menu" type="button" hidden aria-expanded="false" aria-controls="pantheon-menu"><span class="stex-visually-hidden">Pantheon menu: <\/span><span class="tabs-menu__current">Igor<\/span><\/button><ul id="pantheon-menu">/);
  assert.match(igorPage, /<script type="module" src="\/shell-menu.js">/);
  assert.equal((igorPage.match(/aria-current="page"/g) || []).length, 1);
  assert.match(await (await fetch(`${base}/igor/team`)).text(), /tabs-menu__current">Company</);
  const homeHtml = await (await fetch(`${base}/home/`)).text();
  assert.doesNotMatch(homeHtml, /tabs-menu|shell-menu/);
  const teamWrite = await fetch(`${base}/igor/team`, { method: 'POST' });
  assert.equal(teamWrite.status, 405); await teamWrite.arrayBuffer();
  // Only the exact page route is composed; neighbouring paths still reach Igor.
  assert.deepEqual(await (await fetch(`${base}/igor/teams`)).json(), { path: '/igor/teams', prefix: '/igor' });
  const created = await fetch(`${base}/igor/api/conversations`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ idempotencyKey: 'handoff-key', message: 'Hello' }) });
  assert.equal(created.status, 201); await created.arrayBuffer();
  assert.deepEqual(seen.at(-1), { method: 'POST', path: '/igor/api/conversations', host: '127.0.0.1:4409', forwardedHost: '127.0.0.1:4410', body: JSON.stringify({ idempotencyKey: 'handoff-key', message: 'Hello' }) });

  const registry = await (await fetch(`${base}/api/applications`)).json();
  assert.equal(registry.schemaVersion, 'stex.applications.registry.v2');
  assert.deepEqual(registry.applications.find((entry) => entry.id === 'igor'), { id: 'igor', name: 'Igor', kind: 'application', route: '/igor/', state: 'active', referenceKinds: ['conversation'] });
  // A DNS-rebound page reaches Pantheon with a foreign Host; nothing is proxied.
  const before = seen.length;
  const rebound = await new Promise((resolve, reject) => http.get({ host: '127.0.0.1', port: 4410, path: '/igor/api/conversations', headers: { host: 'attacker.test:4410' } }, (response) => { response.resume(); resolve(response.statusCode); }).once('error', reject));
  assert.equal(rebound, 403); assert.equal(seen.length, before);
  const retired = await fetch(`${base}/api/igor/turn`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ message: 'Hello' }) });
  assert.equal(retired.status, 404); await retired.arrayBuffer();
});

test('serves byte ranges, revalidation, and HEAD for media', async (context) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'stex-books-'));
  await startPantheon(root, 4403, context);
  const url = 'http://127.0.0.1:4403/media/splash/pantheon-splash-loop-960w.webm';
  const full = await fetch(url, { method: 'HEAD' });
  const size = Number(full.headers.get('content-length'));
  assert.equal(full.status, 200); assert.equal(full.headers.get('accept-ranges'), 'bytes'); assert.ok(size > 1000);
  assert.equal((await full.arrayBuffer()).byteLength, 0);
  const head = await fetch(url, { headers: { range: 'bytes=0-99' } });
  assert.equal(head.status, 206); assert.equal(head.headers.get('content-range'), `bytes 0-99/${size}`);
  assert.equal((await head.arrayBuffer()).byteLength, 100);
  const tail = await fetch(url, { headers: { range: 'bytes=-10' } });
  assert.equal(tail.status, 206); assert.equal(tail.headers.get('content-range'), `bytes ${size - 10}-${size - 1}/${size}`);
  assert.equal((await tail.arrayBuffer()).byteLength, 10);
  const open = await fetch(url, { headers: { range: `bytes=${size - 5}-` } });
  assert.equal(open.status, 206); assert.equal((await open.arrayBuffer()).byteLength, 5);
  const beyond = await fetch(url, { headers: { range: `bytes=${size}-` } });
  assert.equal(beyond.status, 416); assert.equal(beyond.headers.get('content-range'), `bytes */${size}`);
  const multiple = await fetch(url, { headers: { range: 'bytes=0-1,4-5' } });
  assert.equal(multiple.status, 200); await multiple.arrayBuffer();
  const reversed = await fetch(url, { headers: { range: 'bytes=5-3' } });
  assert.equal(reversed.status, 200); assert.equal((await reversed.arrayBuffer()).byteLength, size);
  // Aborting mid-stream must not take the server down.
  const aborted = new AbortController();
  const partial = await fetch(url, { signal: aborted.signal });
  aborted.abort(); await partial.body?.cancel().catch(() => {});
  assert.equal((await fetch(url, { method: 'HEAD' })).status, 200);
  const cached = await fetch(url, { headers: { 'if-none-match': full.headers.get('etag') } });
  assert.equal(cached.status, 304);
});

test('serves only the public folders of the shared design system', async (context) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'stex-books-'));
  await startPantheon(root, 4404, context);
  const css = await fetch('http://127.0.0.1:4404/design-system/src/stex.css');
  assert.equal(css.status, 200); assert.match(await css.text(), /@layer stex\.tokens, stex\.base, stex\.components;/);
  const specimen = await fetch('http://127.0.0.1:4404/design-system/specimen/');
  assert.equal(specimen.status, 200); assert.match(specimen.headers.get('content-type'), /text\/html/); await specimen.arrayBuffer();
  for (const blocked of ['/design-system/package.json', '/design-system/test/tokens.test.mjs', '/design-system/', '/design-system/brand/%2e%2e%2fpackage.json']) {
    const response = await fetch(`http://127.0.0.1:4404${blocked}`);
    assert.equal(response.status, 404, blocked); await response.arrayBuffer();
  }
});

test('discovers a manuscript graph without changing it', async (context) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'stex-books-'));
  const manuscript = path.join(root, 'existing-book', 'manuscript');
  await mkdir(manuscript, { recursive: true });
  await writeFile(path.join(root, 'existing-book', 'README.md'), '# Existing Book\n\nA preserved manuscript.\n');
  await writeFile(path.join(manuscript, 'Programme.md'), '# Programme\n');
  await writeFile(path.join(manuscript, 'Poem.md'), '# A poem\n');
  await startPantheon(root, 4397, context, await startFrige(root, 4497, context));
  const response = await fetch('http://127.0.0.1:4397/api/books');
  const [book] = await response.json();
  assert.equal(response.status, 200);
  assert.equal(book.title, 'Existing Book');
  assert.equal(book.state, 'manuscript-detected');
  assert.equal(book.manuscriptNodes, 2);
  assert.equal(await readFile(path.join(manuscript, 'Poem.md'), 'utf8'), '# A poem\n');
});

test('accepts an interview ticket and creates a structured project vault', async (context) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'stex-books-'));
  await startPantheon(root, 4398, context, await startFrige(root, 4498, context));
  const ticket = { title: 'Field Notes', author: 'A. Poet', editorialIntent: 'A book of observant lyric poems.', sourceMode: 'existing-markdown', bookType: 'poetry-collection', podProfile: 'cross-pod', trimSize: '6 × 9 in', interiorInk: 'black-white', paperStock: 'white', bleed: 'no-bleed', margins: '0.5 in', isbnPlan: 'own-isbn', proofPlan: 'order-proof', coverFinish: 'matte' };
  const response = await fetch('http://127.0.0.1:4398/api/books', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ticket, transcript: [{ role: 'assistant', message: 'What is the title?' }, { role: 'user', message: 'Field Notes' }] }) });
  assert.equal(response.status, 201);
  const book = await response.json();
  const denied = await fetch('http://127.0.0.1:4398/api/books', { method: 'POST', headers: { origin: 'null', 'content-type': 'text/plain' }, body: JSON.stringify({ ticket: { title: 'Forbidden preview write' } }) });
  assert.equal(denied.status, 403);
  const rootPath = path.join(root, book.id);
  const settings = JSON.parse(await readFile(path.join(rootPath, 'frige', 'settings.json'), 'utf8'));
  const markdown = await readFile(path.join(rootPath, 'frige', 'Global Settings Ticket.md'), 'utf8');
  assert.equal(settings.identity.title, 'Field Notes');
  assert.equal(settings.structure.programme, 'manuscript/Programme.md');
  assert.match(markdown, /# Global Settings Ticket/);
  assert.match(markdown, /\[\[\.\.\/manuscript\/Programme\|Programme\]\]/);
  assert.match(await readFile(path.join(rootPath, 'manuscript', 'Programme.md'), 'utf8'), /canonical reading sequence/);
  assert.equal((await readFile(path.join(rootPath, '.texgraph', 'interview.jsonl'), 'utf8')).split('\n').filter(Boolean).length, 2);
  const upload = await fetch(`http://127.0.0.1:4398/api/books/${book.id}/documents`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ documents: [{ name: 'context.md', mimeType: 'text/markdown', contentBase64: Buffer.from('# Context\n\nKeep this close.\n').toString('base64') }] }) });
  assert.equal(upload.status, 201);
  const [document] = await upload.json();
  assert.equal(document.contextState, 'pending-review');
  const review = await fetch(`http://127.0.0.1:4398/api/books/${book.id}/documents/${document.id}/review`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ approved: true }) });
  assert.equal((await review.json()).contextState, 'approved');
  const manifest = await fetch(`http://127.0.0.1:4398/api/books/${book.id}/documents`);
  assert.equal((await manifest.json()).length, 1);
  await assert.rejects(() => fetch(`http://127.0.0.1:4398/api/books/${book.id}/documents`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ documents: [{ name: '../../bad.md', contentBase64: 'eA==' }] }) }).then((result) => { if (!result.ok) throw new Error('Rejected unsafe filename.'); }), /Rejected unsafe filename/);
});

test('reviews a proposed change as a line diff that collapses distant unchanged lines', async () => {
  const { lineDiff } = await import('../workspaces/frige/line-diff.js');
  const before = ['# Poem', 'a', 'b', 'c', 'd', 'e', 'old line', 'f'].join('\n');
  const after = ['# Poem', 'a', 'b', 'c', 'd', 'e', 'new line', 'f', 'added'].join('\n');
  assert.deepEqual(lineDiff(before, after), [
    { type: 'skip', count: 4 }, { type: 'same', text: 'd', left: 5, right: 5 }, { type: 'same', text: 'e', left: 6, right: 6 },
    { type: 'del', text: 'old line', left: 7 }, { type: 'add', text: 'new line', right: 7 }, { type: 'same', text: 'f', left: 8, right: 8 }, { type: 'add', text: 'added', right: 9 },
  ]);
  assert.deepEqual(lineDiff('same', 'same'), [{ type: 'skip', count: 1 }]);
});

test('a localized edit to a long piece is reviewed as that passage, headed by its lines', async () => {
  const { diffHunks, hunkLabel, lineDiff } = await import('../workspaces/frige/line-diff.js');
  // 3,000 lines: beyond the size at which the whole piece used to be shown as removed and re-added.
  const lines = Array.from({ length: 3000 }, (_, index) => `line ${index + 1}`);
  const edited = lines.map((line, index) => (index === 1499 ? 'line 1500, revised' : line));
  const rows = lineDiff(lines.join('\n'), edited.join('\n'));
  assert.deepEqual(rows.filter((row) => row.type === 'del'), [{ type: 'del', text: 'line 1500', left: 1500 }]);
  assert.deepEqual(rows.filter((row) => row.type === 'add'), [{ type: 'add', text: 'line 1500, revised', right: 1500 }]);
  assert.deepEqual(rows.filter((row) => row.type === 'skip'), [{ type: 'skip', count: 1497 }, { type: 'skip', count: 1498 }]);
  const hunks = diffHunks(rows);
  assert.deepEqual(hunks.map((entry) => entry.type === 'hunk' ? entry.label : entry.count), [1497, 'Lines 1498–1502', 1498]);

  // A changed region too large to compare line by line is still shown, as removed then added.
  const left = Array.from({ length: 2100 }, (_, index) => `a${index}`); const right = Array.from({ length: 2100 }, (_, index) => `b${index}`);
  const wholesale = lineDiff(left.join('\n'), right.join('\n'));
  assert.equal(wholesale.filter((row) => row.type === 'del').length, 2100);
  assert.equal(wholesale.filter((row) => row.type === 'add').length, 2100);

  // Edits near both ends of a 20,000-line piece stay two passages (review finding 2), not 39,962 rows under one heading.
  const long = Array.from({ length: 20_000 }, (_, index) => `verse ${index + 1}`);
  const ends = long.map((line, index) => (index === 10 || index === 19_990 ? `${line}, revised` : line));
  const distant = diffHunks(lineDiff(long.join('\n'), ends.join('\n'))).filter((entry) => entry.type === 'hunk');
  assert.deepEqual(distant.map((entry) => entry.label), ['Lines 9–13', 'Lines 19989–19993']);
  assert.equal(distant.flatMap((entry) => entry.rows).filter((row) => row.type !== 'same').length, 4);

  assert.equal(hunkLabel([{ type: 'same', text: 'x', left: 4, right: 4 }, { type: 'add', text: 'y', right: 5 }]), 'Line 4, becoming 4–5');
  assert.equal(hunkLabel([{ type: 'add', text: 'y', right: 1 }]), 'New line 1');
  assert.equal(hunkLabel([{ type: 'del', text: 'y', left: 2 }, { type: 'del', text: 'z', left: 3 }]), 'Lines 2–3, removed');
});

test('diff rows always rebuild both texts with true line numbers, and every change survives collapsing', async () => {
  const { collapse, diffRows } = await import('../workspaces/frige/line-diff.js');
  // A seeded generator, so a failure names a reproducible case.
  let seed = 20261120;
  /** Generates deterministic variation for property-style assertions. */
  const random = (limit) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % limit; };
  const vocabulary = ['a', 'b', 'c', '', '  d', 'e — é', '𝔉'];
  /** Returns a string value in the form expected by this boundary. */
  const text = (length) => Array.from({ length }, () => vocabulary[random(vocabulary.length)]).join('\n');
  for (let index = 0; index < 400; index += 1) {
    const before = text(random(30)); const after = random(4) === 0 ? text(random(30)) : before.split('\n').map((line) => (random(6) === 0 ? vocabulary[random(vocabulary.length)] : line)).join('\n');
    const rows = diffRows(before, after);
    const label = `case ${index}: ${JSON.stringify([before, after])}`;
    assert.equal(rows.filter((row) => row.type !== 'add').map((row) => row.text).join('\n'), before, label);
    assert.equal(rows.filter((row) => row.type !== 'del').map((row) => row.text).join('\n'), after, label);
    assert.deepEqual(rows.filter((row) => row.type !== 'add').map((row) => row.left), before.split('\n').map((_, k) => k + 1), label);
    assert.deepEqual(rows.filter((row) => row.type !== 'del').map((row) => row.right), after.split('\n').map((_, k) => k + 1), label);
    const shown = collapse(rows);
    assert.equal(shown.filter((row) => row.type === 'add' || row.type === 'del').length, rows.filter((row) => row.type !== 'same').length, label);
    assert.equal(shown.reduce((sum, row) => sum + (row.type === 'skip' ? row.count : 1), 0), rows.length, label);
  }
});

test('editor serialization retains line endings without losing stanza breaks or other characters', async () => {
  const { restoreEditorLineEndings } = await import('../workspaces/frige/line-diff.js');
  const mixed = '\uFEFFone\r\n  two\rthree\nfour';
  assert.equal(restoreEditorLineEndings(mixed, '\uFEFFone\n  two\nthree\nfour'), mixed);
  assert.equal(restoreEditorLineEndings(mixed, '\uFEFFone\n  deuxième\nthree\nfour'), '\uFEFFone\r\n  deuxième\rthree\nfour');
  assert.equal(restoreEditorLineEndings('one\r\ntwo', 'one\ntwo\n'), 'one\r\ntwo\r\n');
  assert.equal(restoreEditorLineEndings('one\rtwo\nthree', 'one\n\nthree'), 'one\r\r\nthree');
});

test('a proposal card says when line endings change, which a line diff cannot show', async () => {
  const { diffRows, lineEndingsDiffer } = await import('../workspaces/frige/line-diff.js');
  /** Produces the changed text used by the diff reconstruction test. */
  const differ = (before, after) => lineEndingsDiffer(before, after, diffRows(before, after));
  const mixed = 'one\r\ntwo\nthree\r\n';
  assert.equal(differ(mixed, 'one\r\nTWO\nthree\r\n'), false, 'an edit that keeps a mixed piece’s endings is not flagged');
  assert.equal(differ(mixed, 'one\r\ntwo\r\nthree\r\n\r\nadded\r\n'), true, 'converting a lone LF to CRLF is flagged');
  assert.equal(differ('a\nb\n', 'a\nb\nc\n'), false, 'an added line in the piece’s own convention is not flagged');
  assert.equal(differ('a\nb\n', 'a\nb'), true, 'removing the final newline is flagged');
});

test('forwards only the read-only platform routes, without browser headers, and fails closed', async (context) => {
  const seen = [];
  const merged = { schemaVersion: 'stex.platform.projects.v1', studios: [{ id: 'frige', state: 'available' }, { id: 'seaxneat', state: 'unavailable' }], projects: [] };
  /** Supplies a test upstream response from the local fixture. */
  let reply = (response) => { response.writeHead(200, { 'content-type': 'application/json' }); response.end(JSON.stringify(merged)); };
  const platform = http.createServer((request, response) => { seen.push({ method: request.method, path: request.url, cookie: request.headers.cookie, origin: request.headers.origin }); reply(response); });
  await new Promise((resolve) => platform.listen(4415, '127.0.0.1', resolve));
  context.after(() => platform.close());
  await startPantheon(await mkdtemp(path.join(os.tmpdir(), 'stex-books-')), 4416, context, { STEX_PLATFORM_URL: 'http://127.0.0.1:4415' });
  const base = 'http://127.0.0.1:4416';

  const ok = await fetch(`${base}/api/platform/v1/projects?ignored=1`, { headers: { cookie: 'session=secret', origin: 'http://127.0.0.1:4416' } });
  assert.equal(ok.status, 200);
  assert.equal(ok.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await ok.json(), merged);
  assert.deepEqual(seen, [{ method: 'GET', path: '/api/v1/projects', cookie: undefined, origin: undefined }]);

  for (const [method, route, status] of [['POST', '/api/platform/v1/projects', 405], ['DELETE', '/api/platform/v1/projects', 405], ['GET', '/api/platform/v1/health', 404], ['GET', '/api/platform/v1', 404]]) {
    const response = await fetch(base + route, { method });
    assert.equal(response.status, status, `${method} ${route}`); await response.arrayBuffer();
  }
  assert.equal(seen.length, 1, 'refused requests never reach the platform');
  // A raw (un-normalized) dot-segment path and a HEAD request.
  const raw = await new Promise((resolve, reject) => http.get({ host: '127.0.0.1', port: 4416, path: '/api/platform/v1/x/../projects' }, (response) => { response.resume(); resolve(response.statusCode); }).once('error', reject));
  assert.equal(raw, 200, 'dot segments resolve to the listed path only');
  const head = await fetch(`${base}/api/platform/v1/projects`, { method: 'HEAD' });
  assert.equal(head.status, 200); assert.equal((await head.arrayBuffer()).byteLength, 0);
  assert.deepEqual(seen.slice(1).map((entry) => [entry.method, entry.path]), [['GET', '/api/v1/projects'], ['GET', '/api/v1/projects']], 'HEAD is answered from a GET to the platform');
  seen.length = 1;

  reply = (response) => { response.writeHead(200, { 'content-type': 'text/html' }); response.end('<script>alert(1)</script>'); };
  const html = await fetch(`${base}/api/platform/v1/projects`);
  assert.equal(html.status, 502); assert.match((await html.json()).error, /not available/);
  reply = (response) => { response.writeHead(302, { location: 'http://example.com/', 'content-type': 'application/json' }); response.end('{}'); };
  const redirected = await fetch(`${base}/api/platform/v1/projects`, { redirect: 'manual' });
  assert.equal(redirected.status, 502, 'a platform redirect is neither followed nor relayed');
  assert.equal(redirected.headers.get('location'), null); await redirected.arrayBuffer();
  assert.equal(seen.length, 3);

  for (const [label, write] of [
    ['non-200 status', (response) => { response.writeHead(422, { 'content-type': 'application/json' }); response.end('{"detail":[]}'); }],
    ['compressed body', (response) => { response.writeHead(200, { 'content-type': 'application/json', 'content-encoding': 'gzip' }); response.end(Buffer.from([0x1f, 0x8b])); }],
    ['oversized chunked body', (response) => { response.writeHead(200, { 'content-type': 'application/json' }); const chunk = Buffer.alloc(1 << 20, 32); let sent = 0; /** Forwards response chunks during the streaming fixture. */ const pump = () => { while (sent < 6 && response.write(chunk)) sent += 1; if (sent < 6) response.once('drain', () => { sent += 1; pump(); }); else response.end('{}'); }; pump(); }],
  ]) {
    reply = write;
    const refused = await fetch(`${base}/api/platform/v1/projects`);
    assert.equal(refused.status, 502, label); assert.match((await refused.json()).error, /not available/, label);
  }
});

test('reports an unreachable platform API as unavailable', async (context) => {
  await startPantheon(await mkdtemp(path.join(os.tmpdir(), 'stex-books-')), 4418, context, { STEX_PLATFORM_URL: 'http://127.0.0.1:4417' });
  const response = await fetch('http://127.0.0.1:4418/api/platform/v1/projects');
  assert.equal(response.status, 502);
  assert.deepEqual(await response.json(), { error: 'The platform API is not available locally.' });
  assert.throws(() => localProxyTarget('http://10.0.0.2:4340'), /loopback/);
});
