/**
 * Suite acceptance for the Igor-directed composable workspace (D-033 milestone 2).
 *
 * What it proves: on a disposable local stack of real processes (Frige, the Python platform API,
 * the stex-igor inference service on its deterministic fake transport, the Igor server and
 * Pantheon), a structured command carried in Igor's reply changes the rendered widget grid
 * through the platform's validated workspace owner, and:
 *   - the layout survives a page reload and a platform restart (persistence);
 *   - a reload does not resubmit Igor's batch (idempotency);
 *   - an invalid command (`lock` from Igor, unknown op) changes nothing;
 *   - a stale user write and a cross-origin write are refused;
 *   - Undo restores the previous revision (recovery);
 *   - a platform outage renders an honest unavailable state;
 *   - manuscript text keeps its exact lineation, read-only;
 *   - the page has no horizontal overflow at 390 px.
 *
 * Limits: the fake transport is not live Hermes: it shows the parser, validation and delivery
 * path, not that a real model writes good operations. Hosted sign-in and the D-028 actor are
 * covered by the platform and Pantheon unit tests, not here (local single-user mode). Data is
 * synthetic and lives in a temporary directory that is removed afterwards.
 *
 *   corepack pnpm verify:workspace [--out <directory>]
 */
import { spawn, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { launchBrowser, outDirectoryFromArgs, page } from './browser/devtools.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const python = path.join(root, '.venv', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python');
const outDirectory = outDirectoryFromArgs('stex-workspace-verification');
const secret = 'verify-workspace-shared-secret-0123456789';
// Synthetic poem: indentation, a blank stanza break and Unicode must survive exactly.
const poem = '# Verification Poem\n\nThe first line stands,\n    the second leans in —\n\nand Æthelflǣd closes the stanza.\n';

/** Reserves and releases an available loopback port. */
const freePort = () => new Promise((resolve, reject) => {
  const server = net.createServer().once('error', reject);
  server.listen(0, '127.0.0.1', () => { const { port } = server.address(); server.close(() => resolve(port)); });
});

/** Waits until `url` answers below 500, or throws when the child exits or 60 s pass. */
async function ready(url, child, name) {
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`${name} exited early (${child.exitCode}).`);
    try { if ((await fetch(url, { signal: AbortSignal.timeout(1_000) })).status < 500) return; } catch { /* not yet */ }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`${name} did not become ready at ${url}.`);
}

/** Stops a child process and waits for it to exit. */
const stop = (child) => new Promise((resolve) => { if (child.exitCode !== null) return resolve(); child.once('exit', resolve); child.kill(); });

/** Runs the acceptance workflow and exits non-zero on any failed check. */
async function main() {
  const sync = spawnSync('uv', ['sync', '--frozen'], { cwd: root, stdio: 'inherit' });
  if (sync.status !== 0 || !existsSync(python)) throw new Error('uv sync --frozen failed; the platform environment is unavailable.');
  await mkdir(outDirectory, { recursive: true });
  const data = await mkdtemp(path.join(os.tmpdir(), 'stex-verify-workspace-'));
  const book = path.join(data, 'books', 'verify-book');
  await mkdir(path.join(book, 'manuscript'), { recursive: true });
  await writeFile(path.join(book, 'README.md'), '# Verify Book (synthetic)\n');
  await writeFile(path.join(book, 'manuscript', 'Programme.md'), '# Programme\n\n- [Verification Poem](Poem.md)\n');
  await writeFile(path.join(book, 'manuscript', 'Poem.md'), poem);

  const ports = Object.fromEntries(await Promise.all(['pantheon', 'igor', 'inference', 'frige', 'platform', 'seaxneat'].map(async (name) => [name, await freePort()])));
  const origin = (name) => `http://127.0.0.1:${ports[name]}`;
  const quiet = { stdio: ['ignore', 'pipe', 'pipe'] };
  /** Starts a Node service from a directory with extra environment. */
  const node = (directory, env) => spawn(process.execPath, ['server.mjs'], { cwd: path.join(root, directory), ...quiet, env: { ...process.env, ...env } });
  /** Starts the platform API on its fixed port and disposable stores. */
  const platform = () => spawn(python, ['-m', 'stex'], { cwd: root, ...quiet, env: { ...process.env,
    STEX_PLATFORM_PORT: String(ports.platform), STEX_FRIGE_URL: origin('frige'), STEX_SEAXNEAT_URL: origin('seaxneat'),
    STEX_KNOWLEDGE_DATA_DIR: path.join(data, 'knowledge'), STEX_WORKSPACE_DATA_DIR: path.join(data, 'workspaces') } });
  const children = {
    frige: node('apps/frige', { STEX_FRIGE_PORT: String(ports.frige), STEX_FRIGE_BASE_PATH: '/frige', STEX_FRIGE_BOOKS_DIR: path.join(data, 'books'), STEX_FRIGE_PROJECT_DIR: path.join(data, 'default'), STEX_PANTHEON_URL: origin('pantheon') }),
    inference: node('stex-igor/services/inference', { STEX_INFERENCE_PORT: String(ports.inference), STEX_INFERENCE_SHARED_SECRET: secret, STEX_HERMES_TRANSPORT: 'fake', STEX_INFERENCE_STATE_DIR: path.join(data, 'inference') }),
    igor: node('stex-igor/apps/igor', { STEX_IGOR_PORT: String(ports.igor), STEX_IGOR_DATA_DIR: path.join(data, 'igor'), STEX_INFERENCE_URL: origin('inference'), STEX_INFERENCE_SHARED_SECRET: secret, STEX_FRIGE_URL: origin('frige') }),
    platform: platform(),
    pantheon: node('apps/pantheon', { STEX_PANTHEON_PORT: String(ports.pantheon), STEX_IGOR_URL: origin('igor'), STEX_FRIGE_URL: origin('frige'), STEX_SEAXNEAT_URL: origin('seaxneat'), STEX_PLATFORM_URL: origin('platform'), STEX_KNOWLEDGE_DATA_DIR: path.join(data, 'pantheon-knowledge') }),
  };
  const failures = [];
  const report = { flows: {}, viewports: [] };
  /** Records an acceptance assertion. */
  const check = (condition, message) => { if (!condition) failures.push(message); return condition; };
  const base = origin('pantheon');
  /** Reads the saved workspace straight from the platform (the authoritative owner). */
  const saved = async () => (await fetch(`${origin('platform')}/api/v1/workspaces/home`, { signal: AbortSignal.timeout(5_000) })).json();
  let browser;
  try {
    await Promise.all([
      ready(`${origin('frige')}/frige/api/stex/projects`, children.frige, 'Frige'),
      ready(`${origin('inference')}/v1/hermes/health`, children.inference, 'Inference'),
      ready(`${origin('igor')}/ready`, children.igor, 'Igor'),
      ready(`${origin('platform')}/health`, children.platform, 'Platform API'),
      ready(`${base}/`, children.pantheon, 'Pantheon'),
    ]);
    const projects = await (await fetch(`${origin('platform')}/api/v1/projects`)).json();
    const reference = (projects.projects || []).find((entry) => entry.id === 'verify-book')?.reference;
    if (!check(Boolean(reference), 'The synthetic Frige book was not listed by the platform.')) throw new Error('No project to open.');

    browser = await launchBrowser();
    report.browser = browser.browserPath;
    const tab = await page(browser.devtools);
    await tab.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    /** Polls a page expression until it is truthy. */
    const waitFor = async (expression, timeout = 10_000) => {
      const end = Date.now() + timeout;
      while (Date.now() < end) {
        const value = await tab.evaluate(`(() => { try { return (${expression}); } catch { return false; } })()`).catch(() => false);
        if (value) return value;
        await new Promise((resolve) => setTimeout(resolve, 150));
      }
      return false;
    };
    const widgets = () => tab.evaluate(`[...document.querySelectorAll('.ws-widget')].map((node) => node.dataset.widget)`);
    /** Sends a message through the Igor conversation widget. */
    const ask = async (text) => {
      await tab.evaluate(`(() => { const input = document.querySelector('.ws-widget[data-widget="igor.conversation"] .ws-input'); input.value = ${JSON.stringify(text)}; input.dispatchEvent(new Event('input', { bubbles: true })); input.closest('form').requestSubmit(); })()`);
    };

    // 1. Default workspace: the unsaved conversation studio at revision 0.
    await tab.go(`${base}/workspace/`);
    await waitFor(`document.querySelectorAll('.ws-widget').length >= 2`);
    const initial = await widgets();
    check(initial.includes('igor.conversation') && initial.includes('projects.navigator') && initial.length === 2, `Default workspace widgets were ${JSON.stringify(initial)}.`);
    check((await saved()).revision === 0, 'Loading the page wrote a workspace revision.');
    check(Boolean(await waitFor(`[...document.querySelectorAll('.ws-widget[data-widget="projects.navigator"] .ws-project-title')].some((node) => node.textContent.includes('Verify Book'))`)), 'The projects widget did not list the synthetic book.');

    // 2. Igor's structured command (fake transport) arranges the editorial studio for the book.
    const command = { operations: [{ op: 'project', project: reference }, { op: 'studio', studio: 'editorial' }, { op: 'focus', instance: 'frige-manuscript' }] };
    await ask(`Simulate workspace: ${JSON.stringify(command)}`);
    const verdict = await waitFor(`document.querySelector('.ws-verdict[data-ok="true"]')?.textContent`, 15_000);
    check(Boolean(verdict), 'Igor\'s workspace operations were not reported as applied.');
    await waitFor(`document.querySelector('.ws-widget[data-widget="frige.manuscript"]')`);
    const arranged = await saved();
    report.flows.igorCommand = { verdict, revision: arranged.revision, project: arranged.project, widgets: arranged.widgets.map((entry) => entry.widget), focus: arranged.focus };
    check(arranged.project === reference && arranged.focus === 'frige-manuscript' && arranged.widgets.length === 3, `The saved workspace did not match Igor's command: ${JSON.stringify(report.flows.igorCommand)}`);
    check((await widgets()).includes('frige.manuscript'), 'The rendered grid did not gain the manuscript widget.');
    const simulatedBadge = await tab.evaluate(`/simulated/i.test(document.querySelector('.ws-widget[data-widget="igor.conversation"]')?.textContent || '')`);
    check(simulatedBadge, 'Simulated operations were not labelled as simulated.');

    // 3. The manuscript widget reads Frige read-only and keeps exact lineation.
    const section = await waitFor(`[...document.querySelectorAll('.ws-sections button')].find((button) => /Verification Poem|Poem/.test(button.textContent)) && true`);
    if (check(Boolean(section), 'The manuscript widget listed no poem section.')) {
      await tab.evaluate(`[...document.querySelectorAll('.ws-sections button')].find((button) => /Verification Poem|Poem/.test(button.textContent)).click()`);
      const text = await waitFor(`document.querySelector('.ws-source')?.textContent`);
      report.flows.lineation = { matches: text === poem };
      check(text === poem, 'The manuscript text did not keep its exact lineation and Unicode.');
    }
    const afterSection = (await saved()).revision;

    // 4. Reload: layout persists and Igor's batch is not applied again.
    await tab.go(`${base}/workspace/`);
    await waitFor(`document.querySelector('.ws-widget[data-widget="frige.manuscript"]')`);
    await new Promise((resolve) => setTimeout(resolve, 1_500));
    const reloaded = await saved();
    report.flows.reload = { widgets: await widgets(), revisionBefore: afterSection, revisionAfter: reloaded.revision };
    check(reloaded.revision === afterSection, 'A reload changed the workspace revision (Igor\'s batch was applied again).');
    check((await widgets()).length === 3, 'The arranged layout did not survive a reload.');

    // 4b. Another device (fresh browser storage) never replays Igor's past batch on its own: it offers Apply.
    const other = await page(browser.devtools);
    await other.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    await other.go(`${base}/workspace/`);
    const offered = await (async () => { const end = Date.now() + 10_000; while (Date.now() < end) { if (await other.evaluate(`Boolean(document.querySelector('.ws-verdict[data-pending-apply="true"] button'))`).catch(() => false)) return true; await new Promise((resolve) => setTimeout(resolve, 150)); } return false; })();
    await new Promise((resolve) => setTimeout(resolve, 1_000));
    report.flows.otherDevice = { offeredApply: offered, revision: (await saved()).revision };
    check(offered && report.flows.otherDevice.revision === afterSection, `A fresh browser replayed or hid Igor's past batch: ${JSON.stringify(report.flows.otherDevice)}`);
    await other.close();

    // 5. Invalid commands from Igor change nothing: lock is user-only, unknown ops are refused.
    await ask(`Simulate workspace: ${JSON.stringify({ operations: [{ op: 'lock', instance: 'igor-conversation' }] })}`);
    await waitFor(`document.querySelectorAll('.ws-widget[data-widget="igor.conversation"] .ws-text').length >= 4`, 15_000);
    await ask(`Simulate workspace: ${JSON.stringify({ operations: [{ op: 'explode' }] })}`);
    await waitFor(`document.querySelectorAll('.ws-widget[data-widget="igor.conversation"] .ws-text').length >= 6`, 15_000);
    await new Promise((resolve) => setTimeout(resolve, 1_500));
    const afterInvalid = await saved();
    report.flows.invalid = { revision: afterInvalid.revision, locked: afterInvalid.widgets.filter((entry) => entry.locked).map((entry) => entry.instance) };
    check(afterInvalid.revision === afterSection && report.flows.invalid.locked.length === 0, `Invalid Igor commands changed the workspace: ${JSON.stringify(report.flows.invalid)}`);

    // 6. A stale user write and a cross-origin write are refused through Pantheon's relay.
    const stale = await tab.evaluate(`fetch('/api/platform/v1/workspaces/home/operations', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ schemaVersion: 'stex.workspace.operations.v1', operationId: 'verify-stale-0001', baseRevision: 0, origin: { kind: 'user' }, operations: [{ op: 'close', instance: 'projects-navigator' }] }) }).then(async (response) => ({ status: response.status, code: (await response.json()).code }))`);
    report.flows.stale = stale;
    check(stale.status === 409 && stale.code === 'WORKSPACE_STALE', `A stale write was not refused: ${JSON.stringify(stale)}`);
    const foreign = await fetch(`${base}/api/platform/v1/workspaces/home/operations`, { method: 'POST', headers: { 'content-type': 'application/json', origin: 'http://evil.example' }, body: JSON.stringify({ schemaVersion: 'stex.workspace.operations.v1', operationId: 'verify-foreign-01', origin: { kind: 'user' }, operations: [{ op: 'close', instance: 'projects-navigator' }] }) });
    report.flows.crossOrigin = foreign.status;
    check(foreign.status === 403, `A cross-origin write was not refused (${foreign.status}).`);

    // 7. Undo restores the previous revision as a new revision.
    const beforeUndo = await saved();
    await waitFor(`[...document.querySelectorAll('button')].find((button) => button.textContent === 'Undo last change' && !button.disabled)`);
    await tab.evaluate(`[...document.querySelectorAll('button')].find((button) => button.textContent === 'Undo last change').click()`);
    const undone = await (async () => { const end = Date.now() + 8_000; while (Date.now() < end) { const value = await saved(); if (value.revision === beforeUndo.revision + 1) return value; await new Promise((resolve) => setTimeout(resolve, 200)); } return null; })();
    report.flows.undo = { from: beforeUndo.revision, to: undone?.revision, node: undone?.widgets.find((entry) => entry.widget === 'frige.manuscript')?.config.node ?? null };
    check(Boolean(undone) && report.flows.undo.node === null, `Undo did not restore the revision before the section choice: ${JSON.stringify(report.flows.undo)}`);

    // 8. Outage and restart: honest unavailable state, then the saved layout returns.
    await stop(children.platform);
    await tab.go(`${base}/workspace/`);
    const outage = await waitFor(`document.querySelector('.ws-state[data-state="unavailable"]')?.textContent`);
    report.flows.outage = outage;
    check(Boolean(outage), 'A platform outage did not render an unavailable state.');
    children.platform = platform();
    await ready(`${origin('platform')}/health`, children.platform, 'Platform API (restart)');
    await tab.go(`${base}/workspace/`);
    await waitFor(`document.querySelector('.ws-widget[data-widget="frige.manuscript"]')`);
    const restarted = await saved();
    check(restarted.revision === undone?.revision && (await widgets()).length === 3, 'The saved layout did not survive a platform restart.');
    check(Boolean(await waitFor(`[...document.querySelectorAll('.ws-widget[data-widget="projects.navigator"] .ws-project-title')].some((node) => node.textContent.includes('Verify Book'))`)), 'The projects widget did not recover after the platform restart.');
    const linkColour = await tab.evaluate(`(() => { const link = document.querySelector('.ws-widget a'); return link ? getComputedStyle(link).color === getComputedStyle(document.body).color || getComputedStyle(link).color : 'none'; })()`);
    check(linkColour === true || linkColour === 'none', `An in-widget link does not use the shell's text colour (${linkColour}).`);

    // 9. Responsive: stacked, no horizontal overflow at phone width.
    for (const [width, height] of [[1440, 900], [1024, 768], [390, 844]]) {
      await tab.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width < 600 });
      await new Promise((resolve) => setTimeout(resolve, 300));
      const metrics = await tab.evaluate(`({ overflow: document.documentElement.scrollWidth > window.innerWidth + 1, columns: getComputedStyle(document.querySelector('.ws-grid')).gridTemplateColumns.split(' ').length })`);
      report.viewports.push({ width, height, ...metrics });
      check(!metrics.overflow, `Horizontal overflow at ${width}px.`);
      if (width === 390) check(metrics.columns === 1, `The grid did not stack at 390px (${metrics.columns} columns).`);
      await tab.send('Page.captureScreenshot', { format: 'png' }).then(({ data: png }) => writeFile(path.join(outDirectory, `workspace-${width}.png`), Buffer.from(png, 'base64')));
    }
    await tab.close();
  } finally {
    await browser?.close();
    await Promise.all(Object.values(children).map(stop));
    await rm(data, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => {});
  }
  report.failures = failures;
  report.result = failures.length ? 'FAIL' : 'PASS';
  await writeFile(path.join(outDirectory, 'report.json'), `${JSON.stringify(report, null, 2)}\n`);
  console.log(JSON.stringify(report, null, 2));
  if (failures.length) process.exitCode = 1;
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
