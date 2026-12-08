/**
 * Suite acceptance for the first skill-first editorial workflow (D-034 milestone 3, M3-D).
 *
 * What it proves, on disposable real processes: Frige, the Python platform API, the stex-igor
 * inference service on its REMOTE transport, the Igor server and Pantheon, with a synthetic
 * "Fletcher" book in a temporary directory:
 *   1. Igor opens the project and arranges the Revision studio from its reply (stex-workspace).
 *   2. The author grants Igor read and revise on the book (Frige standing grant).
 *   3. Igor's turn receives the focused passage in its context envelope and the trusted STEX
 *      skills in its instructions, and is offered no tools.
 *   4. Igor's reply revises the passage and asks for a proof (stex-frige). Under D-038 the revise
 *      is only a pending proposal: the manuscript bytes are unchanged until the author clicks
 *      Apply on the diff in the revision widget, which Frige records as `decidedBy` the author.
 *      The author then builds a proof, by real LuaLaTeX, of the applied source.
 *   5. Igor's undo is only prepared (pending, APPLY_REQUIRED) and writes nothing; the author's
 *      Undo in the revision widget returns the source to the original bytes and hash.
 *   6. After the author revokes the grant, the passage is withheld from Igor and a revise is left
 *      pending, never applied.
 *   7. Piece-history restore (D-038, H2.4) in the Frige workstation: after an author save and a real
 *      proof, the History dialog shows the exact comparison with the bytes unchanged; Restore is an
 *      explicit Apply that writes the exact earlier bytes, records a receipt (journal revision of kind
 *      restore naming the prior revision, the actor and the operation id), and an identical retry
 *      returns that receipt without a second write. The proof of the replaced text reads Historical.
 *   8. The author changes the book's type size, leading and trim in the Design panel,
 *      regenerates the whole-book proof and downloads the exact PDF shown. Its compiler
 *      mapping, typography, verse layout, trim, page count and font embedding are checked.
 *
 * Limits — read before citing: the "Hermes" here is a scripted local stub gateway that answers
 * from the request's context; it proves the inference service's remote path, parsing, skill
 * delivery and every owner's enforcement, NOT that a live model writes good operations. The
 * remote-transport acknowledgements (isolation verified, conversational-only) are set only for
 * this loopback stub. Local single-user mode; hosted actors are covered by unit tests. Simulated
 * (fake-transport) revisions staying pending is covered by Frige's unit tests.
 *
 *   corepack pnpm verify:editorial [--igor-root <checkout>] [--out <directory>]
 */
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import http from 'node:http';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { launchBrowser, page } from './browser/devtools.mjs';
import { fixtureEnv, fixtureRequest, fixtureRevision, requireDirectFixtureProcess } from './local-fixture.mjs';

requireDirectFixtureProcess();

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const { values } = parseArgs({ options: { out: { type: 'string' }, 'igor-root': { type: 'string' } } });
const igorRoot = path.resolve(values['igor-root'] ?? path.join(root, 'stex-igor'));
const python = path.join(root, '.venv', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python');
const outDirectory = path.resolve(values.out ?? path.join(os.tmpdir(), 'stex-editorial-verification'));
const secret = 'verify-editorial-shared-secret-0123456789';
const hawk = '# The Hawk\n\nOver the barley field at noon\n    the hawk turned once above the barley\nand Æthelflǣd watched it go.\n';
const field = [
  '# Second Field', '', '*The field has a memory.*', '',
  'First verse stays on its own line.', '    Second verse has deliberate indent.', '',
  'Third verse begins another stanza.', '', '---', '',
  'Then the road bends beyond the wall.',
  `Long verse opens ${'and the river turns as the wind blows '.repeat(7)}to this far bank.`,
  'Next verse starts at the measure.', '',
  ...Array.from({ length: 54 }, (_, index) => `At field marker ${index + 1} the water moves.`),
  '', 'Final verse returns to the river.', '',
].join('\n');
const programme = '# Programme\n\n- [The Hawk](The_Hawk.md)\n- [Second Field](Second_Field.md)\n';
const trim = '5.5 × 8.5 in';
const bodyFont = process.env.STEX_VERIFY_PROOF_FONT || (process.platform === 'win32' ? 'Times New Roman' : 'DejaVu Serif');
const SHA256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

/** Reads text placement independently of the compiler page map from the downloaded PDF. */
function printedLines(file) {
  const output = spawnSync('pdftotext', ['-bbox-layout', '-enc', 'UTF-8', file, '-'], {
    encoding: 'utf8', timeout: 10_000, maxBuffer: 1024 * 1024, windowsHide: true,
  });
  if (output.status !== 0) throw new Error('pdftotext could not read the downloaded proof.');
  return [...output.stdout.matchAll(/<page\b[^>]*>([\s\S]*?)<\/page>/g)].flatMap((page, index) =>
    [...page[1].matchAll(/<line\b[^>]*xMin="([^"]+)"[^>]*yMin="([^"]+)"[^>]*>([\s\S]*?)<\/line>/g)].map((line) => ({
      page: index + 1, x: Number(line[1]), y: Number(line[2]),
      text: [...line[3].matchAll(/<word\b[^>]*>([^<]+)<\/word>/g)].map((word) => word[1]).join(' '),
    })));
}

/** Checks the fixture's visible line boundaries, indents and pagination. */
function verseEvidence(lines, printed) {
  const at = (phrase) => lines.find((line) => line.text.includes(phrase));
  const [first, second, third, afterSpace, long, continuation, reset, final] = [
    'First verse stays', 'Second verse has', 'Third verse begins', 'Then the road bends',
    'Long verse opens', 'far bank.', 'Next verse starts', 'Final verse returns',
  ].map(at);
  const consecutive = first && second && first.page === second.page && second.y > first.y;
  const lineStep = consecutive ? second.y - first.y : 0;
  return {
    unicode: Boolean(at('Æthelflǣd')),
    titleAndEpigraph: at('Second Field')?.page === printed.firstPage
      && at('The field has a memory.')?.page === printed.firstPage,
    consecutiveLines: Boolean(consecutive && lineStep > 8),
    indentation: Boolean(consecutive && second.x > first.x + 12),
    stanzaGap: Boolean(consecutive && third?.page === second.page && third.y - second.y > lineStep + 4),
    intentionalSpace: Boolean(third && afterSpace?.page === third.page && afterSpace.y - third.y > lineStep + 4),
    longContinuation: Boolean(long && continuation?.page === long.page && continuation.y > long.y
      && continuation.x > long.x + 12 && reset?.page === long.page && reset.y > continuation.y
      && Math.abs(reset.x - long.x) < 1),
    spansPages: Boolean(first?.page === printed.firstPage && final?.page === printed.lastPage
      && printed.lastPage > printed.firstPage),
  };
}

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
    try { if ((await fixtureRequest(url, { signal: AbortSignal.timeout(1_000) })).status < 500) return; } catch { /* not yet */ }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`${name} did not become ready at ${url}.`);
}

/** Stops a child process and waits for it to exit. */
const stop = (child) => new Promise((resolve) => { if (child.exitCode !== null) return resolve(); child.once('exit', resolve); child.kill(); });

/**
 * A scripted stand-in for the Hermes API server: reads the turn's context envelope from the
 * system messages and answers with the block a model following the skills would write.
 * @param {object[]} seen  Receives one record per turn for assertions.
 */
function stubGateway(seen) {
  return http.createServer(async (request, response) => {
    const json = (status, value) => { response.writeHead(status, { 'content-type': 'application/json' }); response.end(JSON.stringify(value)); };
    if (request.method !== 'POST') return json(200, { status: 'ok', data: [] });
    let raw = ''; for await (const part of request) raw += part;
    const body = JSON.parse(raw);
    const system = body.messages.filter((message) => message.role === 'system').map((message) => String(message.content)).join('\n');
    const line = system.split('\n').reverse().find((text) => text.startsWith('{"product"'));
    const envelope = line ? JSON.parse(line).context?.workspace ?? null : null;
    const user = String(body.messages.filter((message) => message.role === 'user').at(-1)?.content ?? '');
    seen.push({ user, envelope, skills: /frige-editorial-revision/.test(system) && /stex-workspace-composition/.test(system), tools: body.tools ?? null, toolChoice: body.tool_choice ?? null });
    const block = (fence, value) => `\n\n\`\`\`${fence}\n${JSON.stringify(value)}\n\`\`\``;
    let content = 'Understood.';
    if (/open .*fletcher/i.test(user)) {
      const project = envelope?.projects?.find((entry) => /fletcher/i.test(entry.title))?.reference;
      content = project ? `Opening Fletcher in the Revision studio.${block('stex-workspace', { operations: [{ op: 'project', project }, { op: 'studio', studio: 'revision' }] })}` : 'I cannot find that project.';
    } else if (/revise/i.test(user)) {
      const passage = envelope?.passage;
      content = passage
        ? `I will tighten the hawk's line and build a proof.${block('stex-frige', { operations: [{ op: 'revise', node: passage.node, baseHash: passage.hash, edits: [{ find: 'the hawk turned once', replace: 'the hawk wheeled once' }] }, { op: 'proof' }] })}`
        : 'I cannot see the passage: there is no read grant for this book.';
    } else if (/undo/i.test(user)) {
      const contract = envelope?.lastChange?.contract;
      content = contract ? `Undoing that change.${block('stex-frige', { operations: [{ op: 'revert', contract }] })}` : 'There is no change to undo.';
    }
    json(200, { id: `stub-${seen.length}`, object: 'chat.completion', model: body.model || 'stub', choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } });
  });
}

/** Runs the acceptance workflow and exits non-zero on any failed check. */
async function main() {
  const revisions = { suite: fixtureRevision(root), igor: fixtureRevision(igorRoot) };
  if (revisions.suite === revisions.igor) throw new Error('Use separate Suite and Igor checkouts.');
  const sync = spawnSync('uv', ['sync', '--frozen'], { cwd: root, stdio: 'inherit' });
  if (sync.status !== 0 || !existsSync(python)) throw new Error('uv sync --frozen failed; the platform environment is unavailable.');
  if (spawnSync('lualatex', ['--version'], { stdio: 'ignore' }).status !== 0) throw new Error('LuaLaTeX is required: the proof must be real.');
  // Poppler prints its version and exits 0 on Linux but 99 on Windows builds, so a run is judged by its
  // output; the page inspection also needs Poppler's -bbox-layout, which Xpdf's pdftotext lacks.
  for (const tool of ['pdftotext', 'pdffonts']) {
    const probe = spawnSync(tool, ['-v'], { encoding: 'utf8', windowsHide: true, timeout: 5_000 });
    if (probe.error || ![0, 99].includes(probe.status) || !/version/i.test(`${probe.stdout}${probe.stderr}`)) {
      throw new Error(`${tool} is required to inspect the exported PDF.`);
    }
  }
  const help = spawnSync('pdftotext', ['-h'], { encoding: 'utf8', windowsHide: true, timeout: 5_000 });
  if (!`${help.stdout}${help.stderr}`.includes('-bbox-layout')) throw new Error('pdftotext must be the Poppler build (with -bbox-layout) to inspect the exported PDF.');
  await mkdir(outDirectory, { recursive: true });
  const data = await mkdtemp(path.join(os.tmpdir(), 'stex-verify-editorial-'));
  const book = path.join(data, 'books', 'fletcher');
  await mkdir(path.join(book, 'manuscript'), { recursive: true });
  await writeFile(path.join(book, 'README.md'), '# Fletcher (synthetic)\n');
  await writeFile(path.join(book, 'manuscript', 'Programme.md'), programme);
  await writeFile(path.join(book, 'manuscript', 'The_Hawk.md'), hawk);
  await writeFile(path.join(book, 'manuscript', 'Second_Field.md'), field);

  const seen = [];
  const gateway = stubGateway(seen);
  const ports = Object.fromEntries(await Promise.all(['pantheon', 'igor', 'inference', 'frige', 'platform', 'seaxneat', 'gateway'].map(async (name) => [name, await freePort()])));
  const origin = (name) => `http://127.0.0.1:${ports[name]}`;
  await new Promise((resolve) => gateway.listen(ports.gateway, '127.0.0.1', resolve));
  const quiet = { stdio: ['ignore', 'pipe', 'pipe'] };
  const logs = [];
  /** Starts a Node service from a directory with extra environment, keeping its output for diagnosis. */
  const node = (name, directory, env) => {
    const child = spawn(process.execPath, ['server.mjs'], { cwd: path.resolve(root, directory), ...quiet, env: { ...fixtureEnv, ...env } });
    for (const stream of [child.stdout, child.stderr]) stream.on('data', (chunk) => logs.push(`[${name}] ${chunk}`));
    return child;
  };
  const children = {
    frige: node('frige', 'apps/frige', { STEX_FRIGE_PORT: String(ports.frige), STEX_FRIGE_BASE_PATH: '/frige', STEX_FRIGE_BOOKS_DIR: path.join(data, 'books'), STEX_FRIGE_PROJECT_DIR: path.join(data, 'default'), STEX_PANTHEON_URL: origin('pantheon') }),
    inference: node('inference', path.join(igorRoot, 'services/inference'), { STEX_INFERENCE_PORT: String(ports.inference), STEX_INFERENCE_SHARED_SECRET: secret, STEX_INFERENCE_STATE_DIR: path.join(data, 'inference'), STEX_INFERENCE_CATALOG_URL: 'off',
      STEX_HERMES_TRANSPORT: 'remote', STEX_HERMES_URL: origin('gateway'), STEX_HERMES_API_KEY: 'verify-stub-gateway-key', STEX_HERMES_ISOLATION: 'verified', STEX_HERMES_TOOL_POLICY: 'conversational-only' }),
    igor: node('igor', path.join(igorRoot, 'apps/igor'), { STEX_IGOR_PORT: String(ports.igor), STEX_IGOR_DATA_DIR: path.join(data, 'igor'), STEX_INFERENCE_URL: origin('inference'), STEX_INFERENCE_SHARED_SECRET: secret, STEX_FRIGE_URL: origin('frige') }),
    platform: spawn(python, ['-m', 'stex'], { cwd: root, ...quiet, env: { ...fixtureEnv, STEX_PLATFORM_PORT: String(ports.platform), STEX_FRIGE_URL: origin('frige'), STEX_SEAXNEAT_URL: origin('seaxneat'), STEX_KNOWLEDGE_DATA_DIR: path.join(data, 'knowledge'), STEX_WORKSPACE_DATA_DIR: path.join(data, 'workspaces'), STEX_PROJECTS_DATA_DIR: path.join(data, 'projects') } }),
    pantheon: node('pantheon', 'apps/pantheon', { STEX_PANTHEON_PORT: String(ports.pantheon), STEX_IGOR_URL: origin('igor'), STEX_FRIGE_URL: origin('frige'), STEX_SEAXNEAT_URL: origin('seaxneat'), STEX_PLATFORM_URL: origin('platform'), STEX_KNOWLEDGE_DATA_DIR: path.join(data, 'pantheon-knowledge') }),
  };
  const failures = [];
  const report = { revisions, flows: {}, viewports: [] };
  const check = (condition, message) => { if (!condition) failures.push(message); return condition; };
  const base = origin('pantheon');
  let browser;
  try {
    await Promise.all([
      ready(`${origin('frige')}/frige/api/stex/projects`, children.frige, 'Frige'),
      ready(`${origin('inference')}/v1/hermes/health`, children.inference, 'Inference'),
      ready(`${origin('igor')}/ready`, children.igor, 'Igor'),
      ready(`${origin('platform')}/health`, children.platform, 'Platform API'),
      ready(`${base}/`, children.pantheon, 'Pantheon'),
    ]);
    browser = await launchBrowser();
    report.browser = browser.browserPath;
    const tab = await page(browser.devtools);
    await tab.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    const waitFor = async (expression, timeout = 15_000) => {
      const end = Date.now() + timeout;
      while (Date.now() < end) {
        const value = await tab.evaluate(`(() => { try { return (${expression}); } catch { return false; } })()`).catch(() => false);
        if (value) return value;
        await new Promise((resolve) => setTimeout(resolve, 200));
      }
      return false;
    };
    const frige = (pathname) => tab.evaluate(`fetch('/frige/api/stex/publishing/v1${pathname}${pathname.includes('?') ? '&' : '?'}book=fletcher').then(async (r) => ({ status: r.status, body: await r.json().catch(() => null) }))`);
    const results = () => tab.evaluate(`[...document.querySelectorAll('.ws-frige-result')].map((n) => n.dataset.state)`);
    const ask = async (text) => {
      const turns = seen.length;
      await tab.evaluate(`(() => { const input = document.querySelector('[data-widget="igor.conversation"] .ws-input'); input.value = ${JSON.stringify(text)}; input.dispatchEvent(new Event('input', { bubbles: true })); input.closest('form').requestSubmit(); })()`);
      const end = Date.now() + 20_000;
      while (seen.length === turns && Date.now() < end) await new Promise((resolve) => setTimeout(resolve, 150));
      return seen.at(-1);
    };

    // 1. Igor opens the project and arranges the Revision studio.
    await tab.go(`${base}/workspace/`);
    await waitFor(`document.querySelector('[data-widget="igor.conversation"] .ws-input')`);
    await waitFor(`[...document.querySelectorAll('.ws-project-title')].some((n) => /Fletcher/.test(n.textContent))`);
    const open = await ask('Igor, open the Fletcher book for revision.');
    check(open?.envelope?.projects?.some((entry) => /fletcher/i.test(entry.title)), 'The context envelope did not list the Fletcher project.');
    const arranged = await waitFor(`['frige.manuscript','frige.revision','frige.proof'].every((id) => document.querySelector('[data-widget="' + id + '"]'))`, 20_000);
    check(Boolean(arranged), 'Igor did not arrange the Revision studio.');
    check(Boolean(await waitFor(`document.querySelector('#ws-studio')?.value === 'revision'`)), 'The studio picker does not show the arranged Revision studio.');

    // 2. The author grants Igor read and revise on the book, then reads the passage.
    await waitFor(`document.querySelector('.ws-grant [data-action=grant]')`);
    await tab.evaluate(`document.querySelector('.ws-grant [data-action=grant]').click()`);
    check(Boolean(await waitFor(`document.querySelector('.ws-grant[data-state=active]')`)), 'The grant did not become active.');
    await waitFor(`[...document.querySelectorAll('.ws-sections button')].find((b) => /Hawk/.test(b.textContent))`);
    await tab.evaluate(`[...document.querySelectorAll('.ws-sections button')].find((b) => /Hawk/.test(b.textContent)).click()`);
    check((await waitFor(`document.querySelector('.ws-source')?.textContent`)) === hawk, 'The manuscript widget did not show the passage exactly.');

    // 3–4. Igor revises under the grant and asks for a proof.
    const revise = await ask('Please revise the hawk line and give me a proof.');
    const passage = revise?.envelope?.passage;
    report.flows.revise = { passage: Boolean(passage), skills: revise?.skills, tools: revise?.tools, toolChoice: revise?.toolChoice };
    check(Boolean(passage) && passage.source === hawk, 'Igor\'s turn did not receive the passage under the read grant.');
    check(revise?.skills === true, 'Igor\'s turn did not carry the trusted STEX skills.');
    check(!revise?.tools || (Array.isArray(revise.tools) && revise.tools.length === 0), 'Igor\'s turn was offered tools.');
    const states = await waitFor(`(() => { const s = [...document.querySelectorAll('.ws-frige-result')].map((n) => n.dataset.state); return s.includes('pending') && s.includes('built') && s; })()`, 150_000);
    report.flows.revise.results = states || await results();
    check(Boolean(states), `The revise was not staged for review and the proof not built: ${JSON.stringify(report.flows.revise.results)}`);
    if (passage) {
      // D-038: receiving the reply under a grant changed nothing; the author's Apply does.
      const before = await frige(`/nodes/${passage.node}`);
      report.flows.revise.unchangedBeforeApply = before.body?.source === hawk && before.body?.hash === passage.hash;
      check(report.flows.revise.unchangedBeforeApply, 'The manuscript changed before the author applied the revision.');
      const offered = await waitFor(`Boolean(document.querySelector('.ws-revision [data-action=apply]') && document.querySelector('.ws-diff__row[data-type=add]') && document.querySelector('.ws-diff__row[data-type=del]'))`);
      check(Boolean(offered), 'The revision widget did not offer Apply on the pending diff.');
      await tab.evaluate(`document.querySelector('.ws-revision [data-action=apply]').click()`);
      check(Boolean(await waitFor(`(document.querySelector('.ws-revision__result')?.textContent || '').startsWith('Applied')`, 30_000)), 'The author\'s Apply did not succeed.');
      const after = await frige(`/nodes/${passage.node}`);
      report.flows.revise.applied = after.body?.source === hawk.replace('the hawk turned once', 'the hawk wheeled once');
      check(report.flows.revise.applied, 'Frige does not hold the revised source after Apply.');
      const listed = await frige(`/project/contracts?node=${passage.node}`);
      const latest = Array.isArray(listed.body) ? listed.body.at(-1) : null;
      const contract = latest ? await frige(`/contracts/${latest.id}`) : null;
      report.flows.revise.decidedBy = contract?.body?.changes?.find((change) => change.nodeId === passage.node)?.decidedBy || null;
      check(report.flows.revise.decidedBy?.via === 'author', `Frige does not record the author's Apply: ${JSON.stringify(report.flows.revise.decidedBy)}`);
      const decision = await waitFor(`document.querySelector('.ws-revision__decision')?.textContent === 'Accepted by you' && document.querySelector('.ws-revision__decision').textContent`);
      report.flows.revise.decision = decision;
      check(Boolean(decision), 'The revision widget did not show the change as accepted by the author.');
      // Igor's proof typeset the text before Apply; the author builds the applied source.
      await waitFor(`Boolean(document.querySelector('.ws-proof [data-action=build]:not([disabled])'))`, 30_000);
      await tab.evaluate(`document.querySelector('.ws-proof [data-action=build]').click()`);
      const proof = await waitFor(`document.querySelector('.ws-proof__state')?.dataset.state === 'current'`, 180_000);
      check(Boolean(proof), 'The proof was not shown as current for the applied source.');
    }

    // 5. Igor's undo is only prepared; the author's Undo restores the original bytes.
    const undo = await ask('Undo that change, please.');
    check(Boolean(undo?.envelope?.lastChange?.contract), 'Igor\'s turn did not receive the latest change to undo.');
    const prepared = await waitFor(`[...document.querySelectorAll('.ws-frige-result')].some((n) => n.dataset.state === 'pending' && n.textContent.startsWith('Undo'))`, 30_000);
    check(Boolean(prepared), 'Igor\'s undo was not reported as waiting for review.');
    if (passage) {
      const held = await frige(`/nodes/${passage.node}`);
      report.flows.undo = { preparedOnly: held.body?.source === hawk.replace('the hawk turned once', 'the hawk wheeled once') };
      check(report.flows.undo.preparedOnly, 'A prepared undo changed the manuscript before the author applied it.');
      await waitFor(`Boolean(document.querySelector('.ws-revision [data-action=undo]:not([disabled])'))`);
      await tab.evaluate(`document.querySelector('.ws-revision [data-action=undo]').click()`);
      check(Boolean(await waitFor(`(document.querySelector('.ws-revision__result')?.textContent || '').startsWith('Undone')`, 30_000)), 'The author\'s Undo did not succeed.');
      const restored = await frige(`/nodes/${passage.node}`);
      Object.assign(report.flows.undo, { source: restored.body?.source === hawk, hash: restored.body?.hash === passage.hash });
      check(report.flows.undo.source && report.flows.undo.hash, `Undo did not restore the canonical source: ${JSON.stringify(report.flows.undo)}`);
    }

    // 6. After revocation the passage is withheld and a direct revise stays pending.
    await tab.evaluate(`document.querySelector('.ws-grant [data-action=revoke]').click()`);
    check(Boolean(await waitFor(`document.querySelector('.ws-grant[data-state=none]')`)), 'The grant was not revoked.');
    const withheld = await ask('Please revise the hawk line again.');
    check(!withheld?.envelope?.passage, 'The passage still reached Igor after the grant was revoked.');
    if (passage) {
      const direct = await tab.evaluate(`fetch('/frige/api/stex/publishing/v1/igor/operations?book=fletcher', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ schemaVersion: 'stex.frige.operations.v1', operationId: 'verify-revoked-0001', origin: { kind: 'igor', simulated: false }, operations: [{ op: 'revise', node: ${JSON.stringify(passage.node)}, baseHash: ${JSON.stringify(passage.hash)}, edits: [{ find: 'the hawk turned once', replace: 'the hawk wheeled once' }] }] }) }).then((r) => r.json())`);
      const unchanged = await frige(`/nodes/${passage.node}`);
      report.flows.revoked = { status: direct.results?.[0]?.status, unchanged: unchanged.body?.source === hawk };
      check(report.flows.revoked.status === 'pending' && report.flows.revoked.unchanged, `A revise without a grant was applied: ${JSON.stringify(report.flows.revoked)}`);
    }

    // 7. Piece-history restore is an explicit, revision-bound Apply (H2.4).
    if (passage) {
      const send = (method, pathname, body) => tab.evaluate(`fetch('/frige/api/stex/publishing/v1${pathname}?book=fletcher', { method: ${JSON.stringify(method)}, headers: { 'content-type': 'application/json' }, body: ${JSON.stringify(JSON.stringify(body))} }).then(async (r) => ({ status: r.status, body: await r.json().catch(() => null) }))`);
      const start = await frige(`/nodes/${passage.node}`);
      const savedText = `${start.body?.source ?? ''}An author's later line.\n`;
      const saved = await send('PUT', `/nodes/${passage.node}`, { source: savedText, baseHash: start.body?.hash });
      const built = await send('POST', '/project/build', { scopeId: 'book', mode: 'prefix' });
      check(saved.status === 200 && built.status === 200, `Setting up the restore failed: save ${saved.status}, build ${built.status}.`);
      const history = await frige(`/nodes/${passage.node}/revisions`);
      const target = history.body?.entries?.find((entry) => entry.hash === passage.hash);
      check(Boolean(target), 'The history has no revision holding the original text.');
      await tab.go(`${base}/frige/?book=fletcher&scope=${encodeURIComponent(passage.node)}`);
      check(Boolean(await waitFor(`document.querySelector('#show-history') && !document.querySelector('#show-history').disabled && document.querySelector('#production-status')?.textContent`, 30_000)), 'The workstation did not open the piece.');
      await tab.evaluate(`document.querySelector('#show-history').click()`);
      check(Boolean(await waitFor(`document.querySelector('#history-revisions [data-revision-id=${JSON.stringify(target?.id ?? '')}]')`)), 'The History dialog did not list the original revision.');
      await tab.evaluate(`document.querySelector('#history-revisions [data-revision-id=${JSON.stringify(target?.id ?? '')}]').click()`);
      const staged = await waitFor(`!document.querySelector('#history-review').hidden && !document.querySelector('#history-restore').disabled && document.querySelector('#history-diff .diff-del') && document.querySelector('#history-diff').textContent`);
      const held = await frige(`/nodes/${passage.node}`);
      report.flows.restore = { comparisonShown: Boolean(staged), unchangedBeforeApply: held.body?.source === savedText };
      check(report.flows.restore.comparisonShown, 'The History dialog did not show the exact comparison before Restore.');
      check(report.flows.restore.unchangedBeforeApply, 'The manuscript changed before the author applied the restore.');
      await tab.evaluate(`document.querySelector('#history-restore').click()`);
      check(Boolean(await waitFor(`!document.querySelector('#source-history').open`, 30_000)), 'The restore did not complete.');
      const restored = await frige(`/nodes/${passage.node}`);
      const [latest] = (await frige(`/nodes/${passage.node}/revisions`)).body?.entries ?? [];
      Object.assign(report.flows.restore, {
        exactBytes: restored.body?.source === hawk && restored.body?.hash === passage.hash,
        receipt: latest ? { kind: latest.kind, restoredFrom: latest.restoredFrom === target?.id, priorIsSave: history.body?.entries?.[0]?.id === latest.parentId, actor: latest.provenance?.actor, operationId: Boolean(latest.provenance?.operationId) } : null,
      });
      check(report.flows.restore.exactBytes, 'The restore did not write back the exact earlier text.');
      check(latest?.kind === 'restore' && latest.restoredFrom === target?.id && latest.parentId === history.body?.entries?.[0]?.id && latest.provenance?.actor === 'local' && Boolean(latest.provenance?.operationId), `The restore receipt is incomplete: ${JSON.stringify(report.flows.restore.receipt)}`);
      // An identical retry (as after a lost response) returns the receipt and writes nothing.
      const replay = latest ? await send('POST', `/nodes/${passage.node}/revisions/${target?.id}/restore`, { baseHash: history.body?.currentHash, baseRevisionId: history.body?.currentRevisionId, afterHash: target?.hash, operationId: latest.provenance?.operationId }) : null;
      const afterReplay = await frige(`/nodes/${passage.node}/revisions`);
      report.flows.restore.replay = { status: replay?.status, replayed: replay?.body?.replayed === true, noSecondRevision: afterReplay.body?.entries?.[0]?.id === latest?.id };
      check(report.flows.restore.replay.replayed && report.flows.restore.replay.noSecondRevision, `An identical retry wrote again or failed: ${JSON.stringify(report.flows.restore.replay)}`);
      const currency = await waitFor(`(() => { const text = document.querySelector('#production-status')?.textContent || ''; return /historical/.test(text) && text; })()`, 15_000);
      report.flows.restore.proofHistorical = Boolean(currency);
      check(report.flows.restore.proofHistorical, 'The proof of the replaced text was not shown as Historical.');

      // 8. A book-wide profile change affects the proof and leaves every reviewed source intact.
      const beforeDesign = await frige('/project/design');
      const priorMap = await frige('/project/page-map');
      const listedContracts = (await frige(`/project/contracts?node=${passage.node}`)).body;
      const contractIds = Array.isArray(listedContracts) ? listedContracts.map(({ id }) => id) : [];
      const readContracts = () => Promise.all(contractIds.map((id) => frige(`/contracts/${id}`)));
      const contracts = await readContracts();
      await tab.go(`${base}/frige/?book=fletcher&scope=book`);
      check(Boolean(await waitFor(`document.querySelector('#build')?.textContent === 'Typeset book'`)), 'The whole-book design and proof workstation did not open.');
      await tab.evaluate(`document.querySelector('#open-design').click()`);
      await tab.evaluate(`(() => {
        const form = document.querySelector('#design-panel');
        for (const [name, value] of Object.entries(${JSON.stringify({ fontSize: '13pt', leading: '17pt', trimSize: trim, bodyFont })})) {
          const control = form.elements.namedItem(name);
          control.value = value;
          control.dispatchEvent(new Event('input', { bubbles: true }));
        }
        form.requestSubmit();
      })()`);
      const savedProfile = await waitFor(`document.querySelector('#design-state')?.textContent === 'Saved.'`);
      const design = (await frige('/project/design')).body;
      const historical = (await frige('/project/preflight')).body?.checks?.find((entry) => entry.id === 'freshness');
      const production = report.flows.production = {
        profileSaved: Boolean(savedProfile && design?.hash && beforeDesign.body?.hash !== design.hash
          && design.design.fontSize === '13pt' && design.design.leading === '17pt' && design.design.trimSize === trim && design.design.bodyFont === bodyFont),
        oldProofHistorical: historical?.status === 'warn' && /design profile changed/.test(historical.detail),
      };
      check(production.profileSaved && production.oldProofHistorical, 'Saving the book profile did not make the previous proof historical.');
      await tab.evaluate(`document.querySelector('#design-cancel').click(); document.querySelector('#build').click()`);
      const proofState = await waitFor(`(() => {
        if (document.querySelector('#build')?.disabled) return false;
        const status = document.querySelector('#production-status')?.textContent ?? '';
        if (status.includes('failed · showing previous proof')) return 'failed';
        return status.includes('matches saved source') && document.querySelector('#proof-viewer .proof-sheet canvas') && 'current';
      })()`, 120_000);
      const readyProof = proofState === 'current';
      const pageMap = (await frige('/project/page-map')).body;
      const printed = pageMap?.nodes?.find((entry) => entry.sourcePath === 'manuscript/Second_Field.md');
      const checks = (await frige('/project/preflight')).body?.checks ?? [];
      const checkById = (id) => checks.find((entry) => entry.id === id);
      const sourceFiles = [['The_Hawk.md', hawk], ['Second_Field.md', field], ['Programme.md', programme]];
      const sourcesUnchanged = await Promise.all(sourceFiles.map(async ([name, expected]) =>
        (await readFile(path.join(book, 'manuscript', name))).equals(Buffer.from(expected))));
      const postDesignHistory = await frige(`/nodes/${passage.node}/revisions`);
      const finalContracts = await readContracts();
      Object.assign(production, {
        currentRenderedProof: Boolean(readyProof && pageMap?.pagination?.verified && pageMap.designHash === design?.hash
          && pageMap.designHash !== priorMap.body?.designHash && pageMap.targetScope?.id === 'book'
          && pageMap.sourceHashes?.[passage.node] === passage.hash
          && printed && pageMap.sourceHashes?.[printed.nodeId] === SHA256(field)),
        bookTypography: printed?.layout,
        bodyFont: pageMap?.design?.bodyFont,
        exactSources: sourcesUnchanged.every(Boolean),
        unchangedRevisionAndContracts: Boolean(postDesignHistory.body?.currentRevisionId === latest?.id
          && contractIds.length
          && contracts.every((result) => result.status === 200)
          && JSON.stringify(contracts) === JSON.stringify(finalContracts)),
        preflight: Object.fromEntries(['freshness', 'source-map', 'page-count', 'geometry', 'embedding', 'fonts', 'glyphs', 'overfull']
          .map((id) => [id, checkById(id)?.status ?? 'missing'])),
        physicalPages: pageMap?.pagination?.physicalPageCount,
      });
      check(production.currentRenderedProof && production.bodyFont === bodyFont && production.bookTypography?.sizeFrom === 'book'
        && production.bookTypography.fontSize === '13pt' && production.bookTypography.leading === '17pt',
      'The proof viewer did not show a current whole-book PDF with the saved typography.');
      check(production.exactSources && production.unchangedRevisionAndContracts, 'Typesetting after a design change affected the manuscript, revision or recorded diff.');
      check(Object.values(production.preflight).every((status) => status === 'pass')
        && /All [1-9]\d* fonts are embedded/.test(checkById('embedding')?.detail ?? '')
        && checkById('geometry')?.detail?.includes(trim), 'The proof did not pass exact PDF geometry, embedding, readability and layout preflight.');

      const download = '#proof-viewer button.proof-download:not([hidden]):not([disabled])';
      const offeredDownload = await waitFor(`Boolean(document.querySelector(${JSON.stringify(download)}))`, 4000);
      production.downloadOffered = Boolean(offeredDownload);
      check(production.downloadOffered, 'The proof viewer did not offer the verified PDF download.');
      if (offeredDownload) {
        check(await tab.evaluate('document.querySelector(' + JSON.stringify(download) + ').getBoundingClientRect().height >= 44'), 'The PDF download control is shorter than 44 px.');
        const downloads = path.join(data, 'download');
        await mkdir(downloads);
        await tab.send('Page.setDownloadBehavior', { behavior: 'allow', downloadPath: downloads });
        await tab.evaluate(`document.querySelector(${JSON.stringify(download)}).click()`);
        const file = path.join(downloads, 'fletcher-proof.pdf');
        let pdf = null;
        const deadline = Date.now() + 10_000;
        while (!pdf && Date.now() < deadline) {
          pdf = await readFile(file).catch(() => null);
          if (!pdf) await new Promise((resolve) => setTimeout(resolve, 200));
        }
        production.downloadMatchesProof = Boolean(pdf && pdf.subarray(0, 5).toString() === '%PDF-'
          && SHA256(pdf) === pageMap?.pdfSha256);
        check(production.downloadMatchesProof, 'The downloaded PDF did not match the verified compiler artifact.');
        if (production.downloadMatchesProof && printed) {
          production.verse = verseEvidence(printedLines(file), printed);
          check(Object.values(production.verse).every(Boolean), `Verse changed in the rendered proof: ${JSON.stringify(production.verse)}`);
          await writeFile(path.join(outDirectory, 'fletcher-proof.pdf'), pdf);
        }
      }
      await tab.go(`${base}/workspace/`);
      await waitFor(`document.querySelector('[data-widget="igor.conversation"] .ws-input')`);
    }

    // Responsive checks and evidence screenshots.
    for (const [width, height] of [[1440, 900], [390, 844]]) {
      await tab.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width < 600 });
      await new Promise((resolve) => setTimeout(resolve, 400));
      const overflow = await tab.evaluate(`document.documentElement.scrollWidth > window.innerWidth + 1`);
      report.viewports.push({ width, overflow });
      check(!overflow, `Horizontal overflow at ${width}px.`);
      await tab.send('Page.captureScreenshot', { format: 'png' }).then(({ data: png }) => writeFile(path.join(outDirectory, `editorial-${width}.png`), Buffer.from(png, 'base64')));
    }
    await tab.close();
  } finally {
    await browser?.close();
    await Promise.all(Object.values(children).map(stop));
    gateway.close();
    await rm(data, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => {});
  }
  report.turns = seen.map(({ user, skills, tools }) => ({ user, skills, tools }));
  report.failures = failures;
  report.result = failures.length ? 'FAIL' : 'PASS';
  await writeFile(path.join(outDirectory, 'report.json'), `${JSON.stringify(report, null, 2)}\n`);
  if (failures.length) await writeFile(path.join(outDirectory, 'services.log'), logs.join(''));
  console.log(JSON.stringify(report, null, 2));
  if (failures.length) process.exitCode = 1;
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
