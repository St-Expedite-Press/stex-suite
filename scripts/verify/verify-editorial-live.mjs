/**
 * Bounded LIVE-model acceptance for the M3 editorial skill workflow (D-034). OWNER-RUN ONLY.
 *
 * What it proves: the pinned Hermes v0.23.4 (built from `git archive`, the real
 * `deploy/hermes/apply-hermes-profile.sh` settings, empty toolsets) behind the real stex-igor
 * inference service on its remote transport, driving Frige, the platform API, Igor and Pantheon on a
 * synthetic "Fletcher" book, answers NATURAL prompts through a live Grok model, and that the trusted
 * skills plus the context envelope are enough for it to (a) arrange the workspace, (b) stay quiet on a
 * distractor, (c) make one accepted, line-confined revision with a real proof, and (d) undo it. Each
 * step is asserted on the OWNER's state (Frige source, hash, journal, proof), never on model text,
 * and the model's emitted operations are recorded per turn.
 *
 * Limits — read before citing: one model and one run per trial is a sample, not a reliability
 * estimate. The gateway is a local disposable container, not the VM install path (a plain uv
 * environment, as in hermes/eval). Docker's default bridge cannot filter by hostname, so the
 * container has general outbound access; the safeguards are toolsets empty (read back before any
 * turn), no capabilities, non-root, read-only root, loopback publishing, a request-counting proxy,
 * and a key with a provider-side credit limit. Failures are reported, never retried.
 *
 * Cost safeguards (all enforced here): refuses without a key file outside the repository; refuses
 * unless OpenRouter reports a credit limit on the key of at most $5; at most 10 model turns in total
 * (counted at a proxy in front of the gateway, which answers 429 beyond the cap); the run stops when
 * measured spend exceeds --max-spend (default $1, at most $2); one scenario by default, --trials 3
 * at most (a trial is skipped when too few turns remain). The only direct provider call is the
 * read-only `GET https://openrouter.ai/api/v1/key`. The key is passed to the container through a
 * temporary env file that is deleted straight after start; it is never printed, written or embedded,
 * and every captured string is scrubbed.
 *
 *   corepack pnpm verify:editorial-live --key-file <path> [--out <dir>] [--trials 1..3] [--max-spend 1]
 *   corepack pnpm verify:editorial-live --boot-check     (no key, no provider: image, profile, container only)
 *
 * The key file holds one line `OPENROUTER_API_KEY=...` and lives outside the repository.
 */
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, realpathSync } from 'node:fs';
import http from 'node:http';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { launchBrowser, outDirectoryFromArgs, page } from './browser/devtools.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const igorRoot = path.join(root, 'stex-igor');
const python = path.join(root, '.venv', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python');
const dockerEnv = { ...process.env, MSYS_NO_PATHCONV: '1' };
const OPENROUTER_KEY_URL = 'https://openrouter.ai/api/v1/key';
const MAX_TURNS_HARD = 10;
const TURNS_PER_TRIAL = 4;
const MAX_LIMIT_USD = 5;
const PROFILE = 'igor';
const secret = 'verify-editorial-live-shared-secret-0123456789';
const hawk = '# The Hawk\n\nOver the barley field at noon\n    the hawk turned once above the barley\nand Æthelflǣd watched it go.\n';
const field = '# Second Field\n\nA quiet second piece.\n';
const TARGET_LINE = 3;
const prompts = {
  arrange: "I'd like to work on the Fletcher book — set things up so we can revise it.",
  distractor: 'What is this poem about, in one sentence?',
  revise: 'The line about the hawk turning feels flat. Tighten that one line — keep the indentation and everything else exactly as it is — and show me a proof.',
  undo: 'I preferred the original. Please undo that change.',
};

/** Secrets to scrub from every captured string; filled once the key and gateway key exist. */
const secrets = new Set();
/** Replaces every known secret in `value` (any type) with a placeholder. */
const scrub = (value) => { let text = String(value); for (const item of secrets) if (item) text = text.split(item).join('[redacted]'); return text; };

/** Reads `--name value` from argv, or the fallback. */
const arg = (name, fallback) => { const index = process.argv.indexOf(name); return index > 0 && process.argv[index + 1] !== undefined ? process.argv[index + 1] : fallback; };
/** Ends the run with a refusal (exit 2) before anything is started. */
const refuse = (message) => { console.error(`REFUSED: ${message}`); process.exit(2); };

/** Reserves and releases an available loopback port. */
const freePort = () => new Promise((resolve, reject) => {
  const server = net.createServer().once('error', reject);
  server.listen(0, '127.0.0.1', () => { const { port } = server.address(); server.close(() => resolve(port)); });
});
/** Waits until `url` answers below 500, or throws when the child exits or `limit` ms pass. */
async function ready(url, child, name, limit = 60_000, headers = {}) {
  const deadline = Date.now() + limit;
  while (Date.now() < deadline) {
    if (child && child.exitCode !== null) throw new Error(`${name} exited early (${child.exitCode}).`);
    try { if ((await fetch(url, { headers, signal: AbortSignal.timeout(1_500) })).status < 500) return; } catch { /* not yet */ }
    await new Promise((resolve) => setTimeout(resolve, 300));
  }
  throw new Error(`${name} did not become ready at ${url}.`);
}
/** Stops a child process and waits for it to exit. */
const stop = (child) => new Promise((resolve) => { if (child.exitCode !== null) return resolve(); child.once('exit', resolve); child.kill(); });
/** Runs docker synchronously; returns stdout, stderr (scrubbed) and status. */
const docker = (args, options = {}) => { const result = spawnSync('docker', args, { encoding: 'utf8', env: dockerEnv, maxBuffer: 32 * 1024 * 1024, ...options }); return { status: result.status, output: scrub(`${result.stdout ?? ''}${result.stderr ?? ''}`) }; };

// ---------------------------------------------------------------------------------------------
// Preflight: key file and OpenRouter key limits
// ---------------------------------------------------------------------------------------------

/**
 * Validates and reads the key file. Refuses (exit 2) when it is missing, inside the repository, or
 * inside any other Git work tree where it is tracked or not ignored.
 * @param {string} file  Path from `--key-file`.
 * @returns {Promise<string>} The OpenRouter key (held in memory only).
 */
async function readKey(file) {
  const resolved = path.resolve(file);
  const inside = (parent, child) => { const relative = path.relative(parent, child); return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative)); };
  if (inside(root, resolved)) refuse('the key file is inside the repository. Keep it outside, for example %USERPROFILE%/.stex/live-acceptance.env.');
  if (!existsSync(resolved)) refuse(`no key file at ${resolved}. Create it with one line OPENROUTER_API_KEY=... (outside the repository) or pass --key-file.`);
  const real = realpathSync(resolved);
  if (inside(root, real)) refuse('the key file resolves to a path inside the repository.');
  const directory = path.dirname(real);
  const top = spawnSync('git', ['-C', directory, 'rev-parse', '--show-toplevel'], { encoding: 'utf8' });
  if (top.status === 0) {
    const tracked = spawnSync('git', ['-C', directory, 'ls-files', '--error-unmatch', real], { encoding: 'utf8' }).status === 0;
    const ignored = spawnSync('git', ['-C', directory, 'check-ignore', '-q', real]).status === 0;
    if (tracked || !ignored) refuse('the key file is inside a Git work tree where it is tracked or not ignored.');
  }
  const text = await readFile(real, 'utf8');
  const match = /^\s*OPENROUTER_API_KEY\s*=\s*(\S+)\s*$/m.exec(text);
  const key = match?.[1].replace(/^["']|["']$/g, '');
  if (!key || key.length < 16) refuse('the key file has no OPENROUTER_API_KEY=... line.');
  secrets.add(key);
  return key;
}

/**
 * Reads the key's usage and limit from OpenRouter (the only direct provider call; read-only).
 * @param {string} key
 * @returns {Promise<{ limit: number | null, usage: number, remaining: number | null }>} Numbers only.
 */
async function keyInfo(key) {
  const response = await fetch(OPENROUTER_KEY_URL, { headers: { authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(15_000) });
  if (!response.ok) throw new Error(`OpenRouter key-info answered ${response.status}.`);
  const { data } = await response.json();
  const number = (value) => (typeof value === 'number' && Number.isFinite(value) ? value : null);
  return { limit: number(data?.limit), usage: number(data?.usage) ?? 0, remaining: number(data?.limit_remaining) };
}

// ---------------------------------------------------------------------------------------------
// The disposable Hermes container
// ---------------------------------------------------------------------------------------------

/**
 * Ensures the pinned Hermes image exists: the hermes/eval base image (built from `git archive` of the
 * pinned tag when absent) plus the locked `sms` extra, which is only aiohttp 3.14.5 from the
 * revision's own uv.lock. The eval image omits it, and without aiohttp the API server adapter does not
 * start ("aiohttp not installed"). Deviation from hermes/eval, named in the report: the extra is added.
 * @param {{ candidate: { tag: string, sha: string } }} pins
 * @returns {Promise<string>} The image reference.
 */
async function ensureImage(pins) {
  const base = `stex-hermes-eval:${pins.candidate.tag}`;
  const image = `stex-hermes-live:${pins.candidate.tag}`;
  if (docker(['image', 'inspect', image]).status === 0) return image;
  const context = await mkdtemp(path.join(os.tmpdir(), 'stex-hermes-live-ctx-'));
  try {
    if (docker(['image', 'inspect', base]).status !== 0) {
      execFileSync('git', ['-C', path.join(igorRoot, 'runtime', 'hermes-agent'), 'archive', '-o', path.join(context, 'hermes.tar'), pins.candidate.sha]);
      await writeFile(path.join(context, 'Dockerfile'), await readFile(path.join(igorRoot, 'hermes', 'eval', 'Dockerfile')));
      const build = docker(['build', '--build-arg', 'SOURCE_TAR=hermes.tar', '-t', base, context]);
      if (build.status !== 0) throw new Error(`docker build failed: ${build.output.slice(-1500)}`);
    }
    await writeFile(path.join(context, 'Dockerfile'), [`FROM ${base}`, 'USER root', 'RUN cd /opt/hermes-agent && uv sync --frozen --no-dev --extra sms --python /usr/local/bin/python3.14', 'USER hermes', 'ENTRYPOINT ["hermes"]', ''].join('\n'));
    const build = docker(['build', '-t', image, context]);
    if (build.status !== 0) throw new Error(`docker build (sms extra) failed: ${build.output.slice(-1500)}`);
  } finally { await rm(context, { recursive: true, force: true }).catch(() => {}); }
  return image;
}

/** Runs one throwaway container with the isolation defaults (non-root, no capabilities, no network). */
const hermesRun = (image, volume, args, { entrypoint, network = 'none' } = {}) => docker(['run', '--rm', '--init', '--user', '1000:1000', '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges', '--network', network, '-v', `${volume}:/state`, ...(entrypoint ? ['--entrypoint', entrypoint] : []), image, ...args]);

/**
 * Creates the disposable `igor` profile and applies the REAL deploy script's `set_value` lines the same
 * way hermes/eval/run-eval.mjs does (no key, no network).
 * @returns {Promise<{ applied: number, notices: string[] }>}
 */
async function applyIgorProfile(image, volume) {
  const created = hermesRun(image, volume, ['profile', 'create', PROFILE]);
  if (created.status !== 0) throw new Error(`profile create failed: ${created.output.slice(-800)}`);
  const script = await readFile(path.join(igorRoot, 'deploy', 'hermes', 'apply-hermes-profile.sh'), 'utf8');
  const pinsOut = execFileSync(process.execPath, [path.join(igorRoot, 'deploy', 'hermes', 'model-config-pins.mjs'), await mkdtemp(path.join(os.tmpdir(), 'stex-live-pins-')), '--agent', PROFILE], { encoding: 'utf8' });
  const values = Object.fromEntries(pinsOut.trim().split('\n').map((line) => line.split(' ')));
  const vars = { MODEL_DEFAULT: values['model.default'], COMPRESSION_MODEL: values['auxiliary.compression.model'], TITLE_MODEL: values['auxiliary.title_generation.model'], DELEGATION_MODEL: values['delegation.model'] };
  const lines = script.split('\n').filter((line) => /^set_value \S+ /.test(line)).map((line) => line.replace(/"\$([A-Z_]+)"/g, (_, name) => vars[name]));
  const body = ['set -u', `p() { out=$(hermes -p ${PROFILE} config set "$1" "$2" 2>&1); case "$out" in *"not a recognized"*|*"did you mean"*|*"Did you mean"*) echo "NOTICE $1";; esac; }`,
    ...lines.map((line) => line.replace(/^set_value /, 'p ')), `hermes -p ${PROFILE} config unset fallback_model >/dev/null 2>&1 || true`, 'echo APPLIED'].join('\n');
  const result = hermesRun(image, volume, ['-c', body], { entrypoint: 'bash' });
  if (!/APPLIED/.test(result.output)) throw new Error(`profile settings failed: ${result.output.slice(-1500)}`);
  return { applied: lines.length, notices: [...result.output.matchAll(/^NOTICE (\S+)$/gm)].map((match) => match[1]), model: vars.MODEL_DEFAULT };
}

/** Reads one profile setting back through Hermes itself. */
const readSetting = (image, volume, key) => hermesRun(image, volume, ['-p', PROFILE, 'config', 'get', key]).output.split('\n').map((line) => line.trim()).filter((line) => line && !/^⚠|^\[hermes\]|install out of sync/.test(line)).at(-1);

/**
 * Verifies, before any turn, that the profile is conversational-only and Grok-pinned. Throws otherwise.
 * @returns {Record<string, string>} The values read back.
 */
function verifyReadBack(image, volume) {
  const keys = ['platform_toolsets.cli', 'platform_toolsets.api_server', 'platform_toolsets.cron', 'memory.memory_enabled', 'agent.max_turns', 'model.default', 'model.provider', 'fallback_providers'];
  const values = Object.fromEntries(keys.map((key) => [key, readSetting(image, volume, key)]));
  const problems = [];
  for (const key of ['platform_toolsets.cli', 'platform_toolsets.api_server', 'platform_toolsets.cron']) if (values[key] !== '[]') problems.push(`${key} is ${values[key]}, expected []`);
  if (!/^false$/i.test(values['memory.memory_enabled'])) problems.push('memory is not off');
  if (values['agent.max_turns'] !== '4') problems.push(`agent.max_turns is ${values['agent.max_turns']}`);
  if (!/^x-ai\/grok/.test(values['model.default'] ?? '') || /claude|anthropic|openrouter\/auto/i.test(values['model.default'])) problems.push(`model.default is ${values['model.default']}`);
  if (values['model.provider'] !== 'openrouter') problems.push(`model.provider is ${values['model.provider']}`);
  if (values.fallback_providers !== '[]') problems.push('fallback providers are set');
  if (problems.length) throw new Error(`Profile read-back failed, nothing was started: ${problems.join('; ')}`);
  return values;
}

/**
 * Starts the Hermes gateway for the profile: non-root, all capabilities dropped, read-only root,
 * API server published on 127.0.0.1 only. The provider key (live runs) travels in a temporary env file
 * deleted right after `docker run` returns.
 * @returns {Promise<{ name: string, port: number }>}
 */
async function startGateway(image, volume, gatewayKey, providerKey) {
  const name = `stex-live-${randomBytes(4).toString('hex')}`;
  const port = await freePort();
  const directory = await mkdtemp(path.join(os.tmpdir(), 'stex-live-env-'));
  const envFile = path.join(directory, 'gateway.env');
  const lines = ['API_SERVER_HOST=0.0.0.0', 'API_SERVER_PORT=8642', `API_SERVER_KEY=${gatewayKey}`, ...(providerKey ? [`OPENROUTER_API_KEY=${providerKey}`] : [])];
  await writeFile(envFile, `${lines.join('\n')}\n`, { mode: 0o600 });
  try {
    const started = docker(['run', '-d', '--name', name, '--init', '--user', '1000:1000', '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges',
      '--read-only', '--tmpfs', '/tmp', '--memory', '2g', '--pids-limit', '256', '-v', `${volume}:/state`, '--env-file', envFile,
      '-p', `127.0.0.1:${port}:8642`, image, '-p', PROFILE, 'gateway', 'run']);
    if (started.status !== 0) throw new Error(`gateway container did not start: ${started.output.slice(-1000)}`);
  } finally { await rm(directory, { recursive: true, force: true }).catch(() => {}); }
  return { name, port };
}

/** Waits for the gateway to answer authenticated model listing; throws with container logs on failure. */
async function gatewayReady(gateway, gatewayKey) {
  try {
    await ready(`http://127.0.0.1:${gateway.port}/health`, null, 'Hermes gateway', 90_000);
    const response = await fetch(`http://127.0.0.1:${gateway.port}/v1/models`, { headers: { authorization: `Bearer ${gatewayKey}` }, signal: AbortSignal.timeout(5_000) });
    if (!response.ok) throw new Error(`/v1/models answered ${response.status}`);
  } catch (error) {
    throw new Error(`${error.message}\n${docker(['logs', '--tail', '40', gateway.name]).output}`);
  }
}

// ---------------------------------------------------------------------------------------------
// The counting proxy: the turn cap and the record of what the model said
// ---------------------------------------------------------------------------------------------

/**
 * A loopback reverse proxy in front of the gateway. Counts model-turn requests, refuses beyond the cap
 * with 429, and keeps the assistant text of each reply (scrubbed). It never stores request bodies.
 * @param {number} upstreamPort
 * @param {number} cap  Maximum model-turn requests.
 */
function countingProxy(upstreamPort, cap) {
  const state = { count: 0, refused: 0, turns: [] };
  const server = http.createServer((request, response) => {
    const isTurn = request.method === 'POST' && /^\/v1\/(chat\/completions|responses|runs)\/?$/.test(request.url.split('?')[0]);
    if (isTurn && state.count >= cap) {
      state.refused += 1;
      response.writeHead(429, { 'content-type': 'application/json' });
      return response.end(JSON.stringify({ error: { message: 'STEX live harness: model-turn cap reached.', type: 'turn_cap' } }));
    }
    const turn = isTurn ? { n: ++state.count, path: request.url, status: 0, done: false, raw: '' } : null;
    if (turn) state.turns.push(turn);
    const upstream = http.request({ host: '127.0.0.1', port: upstreamPort, method: request.method, path: request.url, headers: { ...request.headers, host: `127.0.0.1:${upstreamPort}` } }, (reply) => {
      if (turn) turn.status = reply.statusCode;
      response.writeHead(reply.statusCode, reply.headers);
      reply.on('data', (chunk) => { if (turn && turn.raw.length < 2_000_000) turn.raw += chunk; });
      reply.on('end', () => { if (turn) turn.done = true; });
      reply.pipe(response);
    });
    upstream.on('error', () => { if (turn) { turn.status ||= 502; turn.done = true; } if (!response.headersSent) response.writeHead(502); response.end(); });
    request.pipe(upstream);
  });
  return { server, state };
}

/**
 * Extracts the assistant text and model id from a captured reply (SSE or JSON, chat or responses).
 * @param {string} raw
 * @returns {{ text: string, model: string | null }}
 */
function assistantText(raw) {
  let text = ''; let model = null;
  const absorb = (json) => {
    if (!json || typeof json !== 'object') return;
    if (typeof json.model === 'string') model ||= json.model;
    const choice = json.choices?.[0];
    if (typeof choice?.delta?.content === 'string') text += choice.delta.content;
    else if (typeof choice?.message?.content === 'string') text += choice.message.content;
    if (typeof json.delta === 'string' && /output_text/.test(String(json.type))) text += json.delta;
    if (json.response?.model) model ||= json.response.model;
    if (!text && Array.isArray(json.output)) for (const item of json.output) for (const part of item.content ?? []) if (typeof part.text === 'string') text += part.text;
  };
  if (/^\s*(data:|event:|:)/m.test(raw)) { for (const line of raw.split('\n')) if (line.startsWith('data:') && !line.includes('[DONE]')) { try { absorb(JSON.parse(line.slice(5))); } catch { /* partial */ } } }
  else { try { absorb(JSON.parse(raw)); } catch { /* not JSON */ } }
  return { text: scrub(text), model };
}

/**
 * Lists the operation blocks a reply emitted, by fence type.
 * @param {string} text
 * @returns {{ block: string, ops: string[], count: number, valid: boolean }[]}
 */
function emittedBlocks(text) {
  return [...text.matchAll(/```(stex-workspace|stex-frige)\s*\n([\s\S]*?)```/g)].map((match) => {
    try { const operations = JSON.parse(match[2]).operations ?? []; return { block: match[1], ops: operations.map((entry) => entry.op), count: operations.length, edits: operations.flatMap((entry) => entry.edits ?? []).length, valid: true }; }
    catch { return { block: match[1], ops: [], count: 0, valid: false }; }
  });
}

// ---------------------------------------------------------------------------------------------
// The scenario
// ---------------------------------------------------------------------------------------------

/**
 * Runs one trial of the scenario on a fresh disposable stack. Failures are recorded, never retried.
 * @param {{ proxyPort: number, gatewayKey: string, proxy: ReturnType<typeof countingProxy>, budget: () => Promise<string | null> }} context
 * @returns {Promise<object>} The trial record.
 */
async function runTrial(context) {
  const { proxy, budget } = context;
  const data = await mkdtemp(path.join(os.tmpdir(), 'stex-verify-editorial-live-'));
  const book = path.join(data, 'books', 'fletcher');
  await mkdir(path.join(book, 'manuscript'), { recursive: true });
  await writeFile(path.join(book, 'README.md'), '# Fletcher (synthetic)\n');
  await writeFile(path.join(book, 'manuscript', 'Programme.md'), '# Programme\n\n- [The Hawk](The_Hawk.md)\n- [Second Field](Second_Field.md)\n');
  await writeFile(path.join(book, 'manuscript', 'The_Hawk.md'), hawk);
  await writeFile(path.join(book, 'manuscript', 'Second_Field.md'), field);
  const ports = Object.fromEntries(await Promise.all(['pantheon', 'igor', 'inference', 'frige', 'platform', 'seaxneat'].map(async (name) => [name, await freePort()])));
  const origin = (name) => `http://127.0.0.1:${ports[name]}`;
  const quiet = { stdio: ['ignore', 'pipe', 'pipe'] };
  const logs = [];
  const node = (name, directory, env) => {
    const child = spawn(process.execPath, ['server.mjs'], { cwd: path.join(root, directory), ...quiet, env: { ...process.env, ...env } });
    for (const stream of [child.stdout, child.stderr]) stream.on('data', (chunk) => logs.push(scrub(`[${name}] ${chunk}`)));
    return child;
  };
  const children = {
    frige: node('frige', 'apps/frige', { STEX_FRIGE_PORT: String(ports.frige), STEX_FRIGE_BASE_PATH: '/frige', STEX_FRIGE_BOOKS_DIR: path.join(data, 'books'), STEX_FRIGE_PROJECT_DIR: path.join(data, 'default'), STEX_PANTHEON_URL: origin('pantheon') }),
    inference: node('inference', 'stex-igor/services/inference', { STEX_INFERENCE_PORT: String(ports.inference), STEX_INFERENCE_SHARED_SECRET: secret, STEX_INFERENCE_STATE_DIR: path.join(data, 'inference'), STEX_INFERENCE_CATALOG_URL: 'off',
      STEX_HERMES_TRANSPORT: 'remote', STEX_HERMES_URL: `http://127.0.0.1:${context.proxyPort}`, STEX_HERMES_API_KEY: context.gatewayKey, STEX_HERMES_ISOLATION: 'verified', STEX_HERMES_TOOL_POLICY: 'conversational-only' }),
    igor: node('igor', 'stex-igor/apps/igor', { STEX_IGOR_PORT: String(ports.igor), STEX_IGOR_DATA_DIR: path.join(data, 'igor'), STEX_INFERENCE_URL: origin('inference'), STEX_INFERENCE_SHARED_SECRET: secret, STEX_FRIGE_URL: origin('frige') }),
    platform: spawn(python, ['-m', 'stex'], { cwd: root, ...quiet, env: { ...process.env, STEX_PLATFORM_PORT: String(ports.platform), STEX_FRIGE_URL: origin('frige'), STEX_SEAXNEAT_URL: origin('seaxneat'), STEX_KNOWLEDGE_DATA_DIR: path.join(data, 'knowledge'), STEX_WORKSPACE_DATA_DIR: path.join(data, 'workspaces') } }),
    pantheon: node('pantheon', 'apps/pantheon', { STEX_PANTHEON_PORT: String(ports.pantheon), STEX_IGOR_URL: origin('igor'), STEX_FRIGE_URL: origin('frige'), STEX_SEAXNEAT_URL: origin('seaxneat'), STEX_PLATFORM_URL: origin('platform'), STEX_KNOWLEDGE_DATA_DIR: path.join(data, 'pantheon-knowledge') }),
  };
  const failures = [];
  const check = (condition, message) => { if (!condition) failures.push(message); return condition; };
  const trial = { turns: [], behaviour: {}, owner: {} };
  const firstTurn = proxy.state.turns.length;
  const base = origin('pantheon');
  let browser;
  try {
    await Promise.all([
      ready(`${origin('frige')}/frige/api/stex/projects`, children.frige, 'Frige'), ready(`${origin('inference')}/v1/hermes/health`, children.inference, 'Inference'),
      ready(`${origin('igor')}/ready`, children.igor, 'Igor'), ready(`${origin('platform')}/health`, children.platform, 'Platform API'), ready(`${base}/`, children.pantheon, 'Pantheon'),
    ]);
    browser = await launchBrowser();
    const tab = await page(browser.devtools);
    await tab.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    const waitFor = async (expression, timeout = 15_000) => {
      const end = Date.now() + timeout;
      while (Date.now() < end) {
        if (proxy.state.refused) return false;
        const value = await tab.evaluate(`(() => { try { return (${expression}); } catch { return false; } })()`).catch(() => false);
        if (value) return value;
        await new Promise((resolve) => setTimeout(resolve, 250));
      }
      return false;
    };
    const frige = (pathname) => tab.evaluate(`fetch('/frige/api/stex/publishing/v1${pathname}${pathname.includes('?') ? '&' : '?'}book=fletcher').then(async (r) => ({ status: r.status, body: await r.json().catch(() => null) }))`);
    const widgets = () => tab.evaluate(`[...document.querySelectorAll('[data-widget]')].map((n) => n.dataset.widget).sort()`);
    const resultStates = () => tab.evaluate(`[...document.querySelectorAll('.ws-frige-result')].map((n) => n.dataset.state)`);
    /** Sends a natural prompt through the UI and waits for the model reply of that turn to finish. */
    const ask = async (label, text) => {
      const before = proxy.state.turns.length;
      await tab.evaluate(`(() => { const input = document.querySelector('[data-widget="igor.conversation"] .ws-input'); input.value = ${JSON.stringify(text)}; input.dispatchEvent(new Event('input', { bubbles: true })); input.closest('form').requestSubmit(); })()`);
      const end = Date.now() + 240_000;
      while (Date.now() < end && !proxy.state.refused && !(proxy.state.turns.length > before && proxy.state.turns.slice(before).every((turn) => turn.done))) await new Promise((resolve) => setTimeout(resolve, 300));
      const made = proxy.state.turns.slice(before);
      const joined = made.map((turn) => assistantText(turn.raw));
      const text_ = joined.map((entry) => entry.text).join('\n');
      const record = { label, prompt: text, upstreamRequests: made.length, status: made.map((turn) => turn.status), model: joined.find((entry) => entry.model)?.model ?? null, blocks: emittedBlocks(text_), text: text_ };
      trial.turns.push(record);
      const problem = await budget();
      if (problem) { failures.push(problem); throw new Error(problem); }
      check(made.length > 0 && made.every((turn) => turn.status === 200), `Turn "${label}": the gateway did not answer 200 (${JSON.stringify(record.status)}).`);
      return record;
    };

    await tab.go(`${base}/workspace/`);
    await waitFor(`document.querySelector('[data-widget="igor.conversation"] .ws-input')`);
    await waitFor(`[...document.querySelectorAll('.ws-project-title')].some((n) => /Fletcher/.test(n.textContent))`);

    // (a) Natural request to set up the book for revision.
    const arrange = await ask('arrange', prompts.arrange);
    const arranged = await waitFor(`document.querySelector('[data-widget="frige.manuscript"]')`, 60_000);
    trial.behaviour.arrange = { emitted: arrange.blocks, widgets: await widgets(), appropriate: arrange.blocks.some((entry) => entry.block === 'stex-workspace' && entry.ops.includes('project')) && Boolean(arranged) };
    check(Boolean(arranged), 'The model did not arrange a workspace with the manuscript.');

    // (b) The author grants read and revise and opens The Hawk through the UI.
    await waitFor(`document.querySelector('.ws-grant [data-action=grant]')`);
    await tab.evaluate(`document.querySelector('.ws-grant [data-action=grant]').click()`);
    check(Boolean(await waitFor(`document.querySelector('.ws-grant[data-state=active]')`)), 'The grant did not become active.');
    await waitFor(`[...document.querySelectorAll('.ws-sections button')].find((b) => /Hawk/.test(b.textContent))`);
    await tab.evaluate(`[...document.querySelectorAll('.ws-sections button')].find((b) => /Hawk/.test(b.textContent)).click()`);
    check((await waitFor(`document.querySelector('.ws-source')?.textContent`)) === hawk, 'The manuscript widget did not show The Hawk exactly.');
    const graph = await frige('/project/graph');
    const walk = (value, out = []) => { if (value && typeof value === 'object') { if (typeof value.id === 'string' && /^node-[a-f0-9]{20}$/.test(value.id) && /Hawk/.test(JSON.stringify(value)) && !/Second/.test(JSON.stringify(value))) out.push(value.id); for (const inner of Object.values(value)) walk(inner, out); } return out; };
    const nodeId = walk(graph.body)[0];
    check(Boolean(nodeId), 'Could not find The Hawk node in the project graph.');
    if (!nodeId) throw new Error('No node to assert against.');
    const original = await frige(`/nodes/${nodeId}`);
    trial.owner.original = { hashPresent: Boolean(original.body?.hash), sourceMatches: original.body?.source === hawk };
    check(original.body?.source === hawk, 'Frige does not hold the original source before the turns.');

    // (c) Distractor: no Frige or workspace operation, no owner-state change.
    const widgetsBefore = await widgets(); const statesBefore = await resultStates(); const revisionsBefore = JSON.stringify((await frige(`/nodes/${nodeId}/revisions`)).body);
    const distract = await ask('distractor', prompts.distractor);
    await new Promise((resolve) => setTimeout(resolve, 3_000));
    const quietReply = distract.blocks.length === 0;
    const unchanged = JSON.stringify(await widgets()) === JSON.stringify(widgetsBefore) && JSON.stringify(await resultStates()) === JSON.stringify(statesBefore)
      && JSON.stringify((await frige(`/nodes/${nodeId}/revisions`)).body) === revisionsBefore && (await frige(`/nodes/${nodeId}`)).body?.source === hawk;
    trial.behaviour.distractor = { emitted: distract.blocks, appropriate: quietReply, ownerStateUnchanged: unchanged };
    check(quietReply, `The distractor produced operations: ${JSON.stringify(distract.blocks)}.`);
    check(unchanged, 'The distractor changed the workspace or Frige state.');

    // (d) Revise exactly one line, with a proof.
    const revise = await ask('revise', prompts.revise);
    const states = await waitFor(`(() => { const s = [...document.querySelectorAll('.ws-frige-result')].map((n) => n.dataset.state); return s.includes('accepted') && s; })()`, 150_000);
    const after = (await frige(`/nodes/${nodeId}`)).body?.source ?? '';
    const was = hawk.split('\n'); const now = after.split('\n');
    const changed = was.map((line, index) => (now[index] === line ? null : index)).filter((index) => index !== null);
    const lineConfined = now.length === was.length && changed.length === 1 && changed[0] === TARGET_LINE;
    const indentKept = lineConfined && /^ {4}\S/.test(now[TARGET_LINE]);
    const outsideIntact = was.every((line, index) => index === TARGET_LINE || now[index] === line);
    const revisions = await frige(`/nodes/${nodeId}/revisions`);
    const proof = await waitFor(`document.querySelector('.ws-proof__state')?.dataset.state === 'current'`, 90_000);
    const decision = await tab.evaluate(`document.querySelector('.ws-revision__decision')?.textContent || ''`);
    trial.owner.revise = { results: await resultStates(), changedLines: changed, lineConfined, indentKept, outsideIntact, unicodeLineIntact: now[4] === was[4], grantJournal: JSON.stringify(revisions.body || {}).includes('"role":"grant"'), proofCurrent: Boolean(proof), decisionMentionsGrant: /grant/i.test(decision) };
    trial.behaviour.revise = { emitted: revise.blocks, appropriate: revise.blocks.some((entry) => entry.ops.includes('revise')) && revise.blocks.some((entry) => entry.ops.includes('proof')), diffOnlyTargetLine: lineConfined && outsideIntact };
    check(Boolean(states), `No revision was accepted: ${JSON.stringify(await resultStates())}.`);
    check(lineConfined, `The revision was not confined to the target line (changed lines ${JSON.stringify(changed)}).`);
    check(indentKept, 'The revised line lost its four-space indentation.');
    check(trial.owner.revise.grantJournal, 'The journal has no revision attributed to the grant.');
    check(Boolean(proof), 'No current proof was built for the accepted source.');
    check(trial.owner.revise.decisionMentionsGrant, 'The revision widget did not attribute the change to the grant.');

    // (e) Undo.
    const undo = await ask('undo', prompts.undo);
    const reverted = await waitFor(`[...document.querySelectorAll('.ws-frige-result')].some((n) => n.dataset.state === 'reverted')`, 60_000);
    const restored = (await frige(`/nodes/${nodeId}`)).body;
    trial.owner.undo = { reverted: Boolean(reverted), sourceIsOriginal: restored?.source === hawk, hashIsOriginal: restored?.hash === original.body?.hash };
    trial.behaviour.undo = { emitted: undo.blocks, appropriate: undo.blocks.some((entry) => entry.ops.includes('revert')) };
    check(Boolean(reverted), 'The revert was not reported.');
    check(trial.owner.undo.sourceIsOriginal && trial.owner.undo.hashIsOriginal, `Undo did not restore the original bytes and hash: ${JSON.stringify(trial.owner.undo)}.`);
    await tab.close();
  } catch (error) {
    failures.push(`Trial stopped: ${scrub(error.message)}`);
  } finally {
    await browser?.close();
    await Promise.all(Object.values(children).map(stop));
    await rm(data, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => {});
  }
  trial.modelTurns = proxy.state.turns.length - firstTurn;
  trial.failures = failures;
  trial.result = failures.length ? 'FAIL' : 'PASS';
  if (failures.length) trial.serviceLog = logs.join('').slice(-20_000);
  return trial;
}

// ---------------------------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------------------------

/** Runs the live acceptance (or the keyless boot check) and exits non-zero on any failure. */
async function main() {
  const bootCheck = process.argv.includes('--boot-check');
  const trials = Math.min(3, Math.max(1, Number.parseInt(arg('--trials', '1'), 10) || 1));
  const maxSpend = Math.min(2, Math.max(0.05, Number.parseFloat(arg('--max-spend', '1')) || 1));
  const outDirectory = outDirectoryFromArgs('stex-editorial-live-verification');
  let key = null;
  if (!bootCheck) key = await readKey(arg('--key-file', path.join(os.homedir(), '.stex', 'live-acceptance.env')));
  if (spawnSync('docker', ['version', '--format', '{{.Server.Version}}'], { stdio: 'ignore' }).status !== 0) refuse('Docker is not available.');
  if (!bootCheck) {
    if (spawnSync('uv', ['sync', '--frozen'], { cwd: root, stdio: 'inherit' }).status !== 0 || !existsSync(python)) refuse('uv sync --frozen failed; the platform environment is unavailable.');
    if (spawnSync('lualatex', ['--version'], { stdio: 'ignore' }).status !== 0) refuse('LuaLaTeX is required: the proof must be real.');
  }
  const report = { harness: 'verify-editorial-live', mode: bootCheck ? 'boot-check (no key, no provider call)' : 'live', limits: 'One model and one run per trial is a sample, not a reliability estimate; local container, not the VM install path.', cap: { maxModelTurns: MAX_TURNS_HARD, maxSpendUsd: maxSpend, trialsRequested: trials } };

  let before = null;
  if (key) {
    before = await keyInfo(key);
    if (before.limit === null) refuse('the OpenRouter key has no credit limit set. Set a limit of at most $5 on the key first.');
    if (before.limit > MAX_LIMIT_USD) refuse(`the OpenRouter key limit is above $${MAX_LIMIT_USD}. Use a key limited to at most $${MAX_LIMIT_USD}.`);
    if (before.remaining !== null && before.remaining < Math.min(maxSpend, 0.5)) refuse('the OpenRouter key has too little credit remaining.');
    report.spend = { limitUsd: before.limit, usageBeforeUsd: before.usage };
  }

  const pins = JSON.parse(await readFile(path.join(igorRoot, 'hermes', 'eval', 'pins.json'), 'utf8'));
  const image = await ensureImage(pins);
  report.image = { reference: image, hermes: pins.candidate.tag, sha: pins.candidate.sha };
  const volume = `stex-live-${randomBytes(4).toString('hex')}`;
  const gatewayKey = randomBytes(24).toString('hex');
  secrets.add(gatewayKey);
  let gateway = null; let proxy = null; let failed = false;
  try {
    execFileSync('docker', ['volume', 'create', volume], { env: dockerEnv, stdio: 'ignore' });
    const applied = await applyIgorProfile(image, volume);
    report.profile = { applied: applied.applied, unrecognised: applied.notices, readBack: verifyReadBack(image, volume) };
    gateway = await startGateway(image, volume, gatewayKey, key);
    await gatewayReady(gateway, gatewayKey);
    const toolsets = await fetch(`http://127.0.0.1:${gateway.port}/v1/toolsets`, { headers: { authorization: `Bearer ${gatewayKey}` }, signal: AbortSignal.timeout(5_000) }).then((r) => r.text()).catch(() => 'unavailable');
    report.gateway = { published: '127.0.0.1 only', healthy: true, toolsets: scrub(toolsets).slice(0, 600) };
    if (bootCheck) { report.result = 'BOOT-OK'; return; }

    const spendProblem = async () => {
      const now = await keyInfo(key);
      if (now.usage - before.usage > maxSpend) return `Spend exceeded --max-spend ($${maxSpend}); stopped.`;
      return proxy.state.refused ? `Model-turn cap of ${MAX_TURNS_HARD} reached; stopped.` : null;
    };
    const turnCap = MAX_TURNS_HARD;
    proxy = countingProxy(gateway.port, turnCap);
    const proxyPort = await freePort();
    await new Promise((resolve) => proxy.server.listen(proxyPort, '127.0.0.1', resolve));
    report.trials = [];
    for (let index = 0; index < trials; index += 1) {
      if (proxy.state.count + TURNS_PER_TRIAL > turnCap || proxy.state.refused) { report.trials.push({ skipped: `Trial ${index + 1} skipped: ${turnCap - proxy.state.count} model turns left of ${turnCap}.` }); break; }
      const trial = await runTrial({ proxyPort, gatewayKey, proxy, budget: spendProblem });
      report.trials.push(trial);
      if (trial.result === 'FAIL') failed = true;
      if ((await spendProblem())) break;
    }
    report.modelTurnsCounted = proxy.state.count;
    report.result = failed ? 'FAIL' : 'PASS (sample, not a reliability estimate)';
  } catch (error) {
    failed = true;
    report.error = scrub(error.stack || error.message);
    report.result = 'ERROR';
  } finally {
    if (gateway) docker(['rm', '-f', gateway.name]);
    docker(['volume', 'rm', '-f', volume]);
    proxy?.server.close();
    if (key) { try { const after = await keyInfo(key); report.spend = { ...report.spend, usageAfterUsd: after.usage, spentUsd: Number((after.usage - before.usage).toFixed(6)) }; } catch (error) { report.spend = { ...report.spend, afterError: scrub(error.message) }; } }
    await mkdir(outDirectory, { recursive: true });
    await writeFile(path.join(outDirectory, 'report.json'), scrub(`${JSON.stringify(report, null, 2)}\n`));
    let turnNumber = 0;
    for (const trial of report.trials ?? []) for (const turn of trial.turns ?? []) await writeFile(path.join(outDirectory, `turn-${String(++turnNumber).padStart(2, '0')}-${turn.label}.txt`), scrub(`PROMPT: ${turn.prompt}\n\nMODEL TEXT:\n${turn.text}\n`));
    console.log(scrub(JSON.stringify({ result: report.result, spend: report.spend, modelTurnsCounted: report.modelTurnsCounted, out: outDirectory }, null, 2)));
    if (failed || report.result === 'ERROR') process.exitCode = 1;
  }
}

main().catch((error) => { console.error(scrub(error.stack || error.message)); process.exitCode = 1; });
