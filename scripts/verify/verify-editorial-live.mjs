/**
 * Bounded LIVE-model acceptance for the M3 editorial skill workflow (D-034). OWNER-RUN ONLY.
 *
 * What it proves: the pinned Hermes v0.23.4 (built from `git archive`, the real
 * `deploy/hermes/apply-hermes-profile.sh` settings, empty toolsets) behind the real stex-igor
 * inference service on its remote transport, driving Frige, the platform API, Igor and Pantheon on a
 * synthetic "Fletcher" book, answers NATURAL prompts through a live Grok model, and that the trusted
 * skills plus the context envelope are enough for it to (a) arrange the workspace, (b) stay quiet on a
 * distractor, (c) propose one line-confined revision, which the author applies (D-038: the reply
 * alone writes nothing), with a real proof, and (d) prepare its undo, which the author applies.
 * Each step is asserted on the OWNER's state (Frige source, hash, decidedBy, proof), never on model
 * text, and the model's emitted operations are recorded per turn. The author's two Applies are made
 * by this script with exactly the bodies the workstation sends (the reviewed changes).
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
 *   corepack pnpm verify:editorial-live --remote-gateway [--dry-run] [--run --accept-bound <usd>] [--max-spend 1]
 *     (owner-chosen: local candidate code, VM Igor gateway over an IAP SSH tunnel for inference only;
 *      the production key stays on the VM; see docs/verification/skill-first-m3.md)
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
    // D-038: the reply only proposes. Assert nothing was written, then apply as the author would.
    const states = await waitFor(`(() => { const s = [...document.querySelectorAll('.ws-frige-result')].map((n) => n.dataset.state); return s.includes('pending') && s; })()`, 150_000);
    const unchangedBeforeApply = (await frige(`/nodes/${nodeId}`)).body?.source === hawk;
    /** The author's explicit Apply, with exactly the body the workstation sends (D-038). */
    const post = (pathname, body) => tab.evaluate(`fetch('/frige/api/stex/publishing/v1${pathname}?book=fletcher', { method: 'POST', headers: { 'content-type': 'application/json' }, body: ${JSON.stringify(JSON.stringify(body))} }).then(async (r) => ({ status: r.status, body: await r.json().catch(() => null) }))`);
    const reviewed = (changes, status) => changes.filter((change) => change.nodeId === nodeId && change.status === status).map(({ nodeId: node, baseHash, afterHash }) => ({ nodeId: node, baseHash, afterHash }));
    const contracts = await frige(`/project/contracts?node=${nodeId}`);
    const listed = Array.isArray(contracts.body) ? contracts.body : (contracts.body?.contracts ?? []);
    const pendingContract = listed.find((entry) => entry?.status === 'pending' && entry.changes?.some((change) => change.nodeId === nodeId && change.status === 'pending')) || null;
    const applied = pendingContract
      ? await post(`/scopes/${pendingContract.scopeId}/changes/decide`, { changeSetId: pendingContract.id, nodeId, decision: 'accept', expected: reviewed(pendingContract.changes, 'pending') })
      : null;
    const decidedByAuthor = applied?.body?.changes?.some((change) => change.nodeId === nodeId && change.status === 'accepted' && change.decidedBy?.via === 'author') === true;
    const after = (await frige(`/nodes/${nodeId}`)).body?.source ?? '';
    const was = hawk.split('\n'); const now = after.split('\n');
    const changed = was.map((line, index) => (now[index] === line ? null : index)).filter((index) => index !== null);
    const lineConfined = now.length === was.length && changed.length === 1 && changed[0] === TARGET_LINE;
    const indentKept = lineConfined && /^ {4}\S/.test(now[TARGET_LINE]);
    const outsideIntact = was.every((line, index) => index === TARGET_LINE || now[index] === line);
    // The model's proof typeset the text before Apply; the author builds the applied source.
    const built = await post('/project/build', { scopeId: 'book', mode: 'prefix' });
    const proof = built?.status === 200 && built.body?.ok === true;
    const decision = await tab.evaluate(`document.querySelector('.ws-revision__decision')?.textContent ?? null`);
    trial.owner.revise = { results: await resultStates(), unchangedBeforeApply, applied: applied?.status ?? null, changedLines: changed, lineConfined, indentKept, outsideIntact, unicodeLineIntact: now[4] === was[4], proofCurrent: proof, decidedByAuthor, revisionWidgetText: decision };
    trial.behaviour.revise = { emitted: revise.blocks, appropriate: revise.blocks.some((entry) => entry.ops.includes('revise')) && revise.blocks.some((entry) => entry.ops.includes('proof')), diffOnlyTargetLine: lineConfined && outsideIntact };
    check(Boolean(states), `No revision was proposed: ${JSON.stringify(await resultStates())}.`);
    check(unchangedBeforeApply, 'The manuscript changed before the author applied the revision.');
    check(applied?.status === 200 && decidedByAuthor, `The author's Apply did not record the author: ${JSON.stringify(applied)}.`);
    check(lineConfined, `The revision was not confined to the target line (changed lines ${JSON.stringify(changed)}).`);
    check(indentKept, 'The revised line lost its four-space indentation.');
    check(proof, 'No proof was built for the applied source.');

    // (e) Undo: the model prepares it; nothing changes until the author applies the rollback.
    const undo = await ask('undo', prompts.undo);
    const prepared = await waitFor(`[...document.querySelectorAll('.ws-frige-result')].some((n) => n.dataset.state === 'pending' && n.textContent.startsWith('Undo'))`, 60_000);
    const held = (await frige(`/nodes/${nodeId}`)).body?.source === after;
    const contract = pendingContract ? (await frige(`/contracts/${pendingContract.id}`)).body : null;
    const rolledBack = contract ? await post(`/contracts/${contract.id}/revert`, { nodeId, expected: reviewed(contract.changes, 'accepted') }) : null;
    const restored = (await frige(`/nodes/${nodeId}`)).body;
    trial.owner.undo = { prepared: Boolean(prepared), heldUntilApply: held, rolledBack: rolledBack?.status ?? null, sourceIsOriginal: restored?.source === hawk, hashIsOriginal: restored?.hash === original.body?.hash };
    trial.behaviour.undo = { emitted: undo.blocks, appropriate: undo.blocks.some((entry) => entry.ops.includes('revert')) };
    check(Boolean(prepared), 'The prepared undo was not reported as waiting for review.');
    check(held, 'A prepared undo changed the manuscript before the author applied it.');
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
// Remote-gateway mode (--remote-gateway): the owner-chosen route
// ---------------------------------------------------------------------------------------------
// The candidate code runs LOCALLY (disposable Igor, Frige, platform API, Pantheon and a LOCAL copy of
// the inference service). The existing production VM is used ONLY for model inference: an
// authenticated IAP SSH tunnel to the VM's existing loopback `hermes-igor` gateway. The production
// OpenRouter credential never leaves the VM: spend is read by a command that runs on the VM and prints
// numbers only. Nothing is deployed, no firewall or gateway exposure changes, and no other VM endpoint
// is ever called (the counting proxy allow-lists the gateway paths and fails closed on the rest).

const VM = { instance: 'stex-inference-01', zone: 'us-central1-a', project: 'central-nerve-machine' };
const REMOTE_GATEWAY_URL = 'http://127.0.0.1:8642';
const REMOTE_GATEWAY_PORT = 8642;
/** Hermes revision the runbook records for hermes-igor (stex-igor/docs/operations/hosted-igor.md). */
const VM_HERMES_REVISION = 'e76fbd80';
/** Limits copied from services/inference/src/hermes-client.mjs defaults; the proxy ENFORCES them. */
const BOUND = { requests: MAX_TURNS_HARD, contextChars: 96_000, outputChars: 20_000, serviceAllowanceChars: 40_000, auxiliaryUsd: 0.05, margin: 1.25 };
const maxOutputTokens = Math.ceil(BOUND.outputChars / 4);
/** Largest turn request body the proxy forwards, in bytes (a token is at least one byte, so this bounds input tokens). */
const maxBodyBytes = BOUND.contextChars + BOUND.serviceAllowanceChars;
const SESSION_ID = /^stex-[a-z0-9-]{1,40}-[a-f0-9]{40}$/;
const OPENROUTER_MODELS_URL = 'https://openrouter.ai/api/v1/models';

/** Quotes one argument for the Windows command line (gcloud is a .cmd there and needs a shell). */
const winQuote = (value) => (/[\s"]/.test(value) ? `"${value.replace(/"/g, '\\"')}"` : value);
/**
 * Builds the gcloud IAP-SSH invocation, as in stex-igor/.github/workflows/deploy.yml.
 * @param {string[]} extra  Arguments appended after the fixed ones (`--command ...` or `-- ...`).
 * @returns {{ command: string, args: string[], options: object }} Ready for spawn/spawnSync.
 */
function gcloudSsh(extra) {
  const args = ['compute', 'ssh', VM.instance, '--zone', VM.zone, '--project', VM.project, '--tunnel-through-iap', '--quiet', ...extra];
  if (process.platform === 'win32') return { command: `gcloud ${args.map(winQuote).join(' ')}`, args: [], options: { shell: true } };
  return { command: 'gcloud', args, options: {} };
}
/**
 * SSH port-forward arguments for the tunnel. On Windows gcloud drives PuTTY's plink, which rejects
 * OpenSSH `-o` options, so ExitOnForwardFailure is OpenSSH-only; a failed forward is still caught by
 * the /health wait that follows.
 * @param {number | string} port  Local loopback port.
 * @returns {string[]}
 */
const tunnelArgs = (port) => ['--', '-N', ...(process.platform === 'win32' ? [] : ['-o', 'ExitOnForwardFailure=yes']), '-L', `127.0.0.1:${port}:127.0.0.1:${REMOTE_GATEWAY_PORT}`];
/** Printable form of the gcloud invocation. */
const gcloudText = (extra) => { const built = gcloudSsh(extra); return built.args.length ? `gcloud ${built.args.map(winQuote).join(' ')}` : built.command; };

/**
 * Runs a script ON THE VM over IAP SSH. The script travels base64-encoded inside the remote command
 * and is decoded into the runner's stdin there: on Windows gcloud's SSH client writes a stray `y`
 * onto the session's stdin (observed in the first preflight), so local stdin is never used. Scripts
 * hold no secrets (they only say what to read), so carrying them in argv exposes nothing.
 * @param {string} script  Shell script text (no secrets).
 * @param {string} runner  The remote command that reads the script from stdin.
 * @returns {{ status: number | null, stdout: string, stderr: string }} Raw stdout (callers parse then scrub) and scrubbed stderr.
 */
function sshScript(script, runner) {
  const encoded = Buffer.from(script, 'utf8').toString('base64');
  const built = gcloudSsh(['--command', `echo ${encoded} | base64 -d | ${runner}`]);
  const result = spawnSync(built.command, built.args, { ...built.options, input: '', encoding: 'utf8', timeout: 120_000, maxBuffer: 8 * 1024 * 1024 });
  return { status: result.status, stdout: result.stdout ?? '', stderr: scrub(result.stderr ?? '') };
}

/** Remote script: prints ONLY the gateway key and URL from the root-owned env file (the rest never leaves the VM). */
const KEY_SCRIPT = ['set -eu', 'f=/etc/stex/inference.env',
  `sed -n 's/^STEX_HERMES_URL=//p' "$f" | head -n 1 | sed 's/^/URL=/'`,
  `sed -n 's/^STEX_HERMES_API_KEY=//p' "$f" | head -n 1 | sed 's/^/KEY=/'`, ''].join('\n');
const KEY_RUNNER = 'sudo -n bash -s';

const CONFIG_KEYS = ['platform_toolsets.cli', 'platform_toolsets.api_server', 'platform_toolsets.cron', 'memory.memory_enabled', 'memory.user_profile_enabled', 'auxiliary.background_review.enabled', 'agent.max_turns', 'model.default', 'model.provider'];
/** Remote script: read-only `hermes -p igor config get`, run as the hermes user exactly as apply-hermes-profile.sh does. */
const CONFIG_SCRIPT = ['set +e', `for k in ${CONFIG_KEYS.join(' ')}; do`,
  `  v=$(hermes -p ${PROFILE} config get "$k" </dev/null 2>&1 | grep -v -e '^⚠' -e '^\\[hermes\\]' -e 'install out of sync' | sed '/^[[:space:]]*$/d' | tail -n 1)`,
  `  printf 'CFG %s = %s\\n' "$k" "$v"`, 'done', ''].join('\n');
const CONFIG_RUNNER = 'sudo -n -u hermes -H bash -l -s';

/** Remote script: reads the igor profile key ON the VM, calls the key-info endpoint, prints numbers only. */
const SPEND_SCRIPT = ['set -eu -o pipefail', 'f="$HOME/.hermes/profiles/igor/.env"',
  `key=$(sed -n 's/^OPENROUTER_API_KEY=//p' "$f" | head -n 1 | tr -d "\\r\\"'")`,
  `printf 'header = "Authorization: Bearer %s"\\n' "$key" | curl -fsS --max-time 20 -K - ${OPENROUTER_KEY_URL} | /opt/node/bin/node -e '`
  + `let s="";process.stdin.on("data",(c)=>{s+=c;}).on("end",()=>{const d=(JSON.parse(s).data)||{};const n=(v)=>(typeof v==="number"&&Number.isFinite(v)?v:null);`
  + `console.log("SPEND "+JSON.stringify({limit:n(d.limit),usage:n(d.usage),remaining:n(d.limit_remaining)}));});'`, ''].join('\n');
const SPEND_RUNNER = 'sudo -n -u hermes -H bash -s';

/**
 * Reads the production key's usage ON the VM. Only numbers come back; the key is never transferred.
 * @returns {{ limit: number | null, usage: number, remaining: number | null }}
 * @throws {Error} When the command fails or prints anything unexpected.
 */
function remoteSpend() {
  const out = sshScript(SPEND_SCRIPT, SPEND_RUNNER);
  const line = out.stdout.split('\n').map((entry) => entry.trim()).find((entry) => /^SPEND \{[^{}]*\}$/.test(entry));
  if (out.status !== 0 || !line) throw new Error(`VM spend read failed (exit ${out.status}): ${scrub(out.stderr).slice(-400)}`);
  const parsed = JSON.parse(line.slice(6));
  if (typeof parsed.usage !== 'number') throw new Error('VM spend read returned no usage number.');
  return parsed;
}

/**
 * Reads the gateway key and URL from the VM. The key lives in process memory only and is registered
 * for scrubbing at once.
 * @returns {{ key: string, url: string }}
 * @throws {Error} Unless the URL is exactly the loopback Hermes gateway.
 */
function readGatewayKey() {
  const out = sshScript(KEY_SCRIPT, KEY_RUNNER);
  const value = (name) => out.stdout.split('\n').map((entry) => entry.replace(/\r$/, '')).find((entry) => entry.startsWith(`${name}=`))?.slice(name.length + 1).replace(/^["']|["']$/g, '');
  const key = value('KEY'); const url = value('URL');
  if (key) secrets.add(key);
  if (out.status !== 0 || !key || key.length < 16) throw new Error(`Could not read STEX_HERMES_API_KEY on the VM (exit ${out.status}): ${out.stderr.slice(-300)}`);
  if (url?.replace(/\/+$/, '') !== REMOTE_GATEWAY_URL) throw new Error(`STEX_HERMES_URL on the VM is ${url ? JSON.stringify(url) : 'unset'}, expected ${REMOTE_GATEWAY_URL}; refusing to continue.`);
  return { key, url };
}

/** Kills a spawned process and its children (the Windows shell wrapper would otherwise leave ssh running). */
function killTree(child) {
  if (!child || child.exitCode !== null) return;
  if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
  else child.kill();
}

/**
 * Opens the IAP SSH port-forward to the VM's loopback gateway and waits for /health.
 * @returns {Promise<{ child: import('node:child_process').ChildProcess, port: number }>}
 */
async function openTunnel() {
  const port = await freePort();
  const built = gcloudSsh(tunnelArgs(port));
  const child = spawn(built.command, built.args, { ...built.options, stdio: ['ignore', 'ignore', 'pipe'] });
  let stderr = '';
  child.stderr.on('data', (chunk) => { stderr = (stderr + chunk).slice(-1500); });
  try { await ready(`http://127.0.0.1:${port}/health`, child, 'SSH tunnel', 90_000); }
  catch (error) { killTree(child); throw new Error(`${error.message} ${scrub(stderr)}`); }
  return { child, port };
}

/** One authenticated request to the gateway through the tunnel. */
const gatewayFetch = (port, key, pathname, options = {}) => fetch(`http://127.0.0.1:${port}${pathname}`, { ...options, headers: { authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(10_000) });

/**
 * Reads the keyless public OpenRouter catalog (read-only) and returns per-token prices.
 * @param {string[]} ids  Model ids to price.
 * @returns {Promise<Record<string, { prompt: number, completion: number }>>}
 * @throws {Error} When a model is missing or has no numeric price.
 */
async function modelPrices(ids) {
  const response = await fetch(OPENROUTER_MODELS_URL, { signal: AbortSignal.timeout(20_000) });
  if (!response.ok) throw new Error(`OpenRouter catalog answered ${response.status}.`);
  const { data } = await response.json();
  const prices = {};
  for (const id of ids) {
    const entry = data?.find((model) => model.id === id);
    const prompt = Number(entry?.pricing?.prompt); const completion = Number(entry?.pricing?.completion);
    if (!Number.isFinite(prompt) || !Number.isFinite(completion)) throw new Error(`No public price for model ${id}.`);
    prices[id] = { prompt, completion };
  }
  return prices;
}

/**
 * The enforced upper bound on spend, in dollars. Session history grows, so request k may carry k
 * request bodies and k-1 maximum replies; tokens are bounded by bytes. The proxy enforces the body
 * size, max_tokens, an empty tool list, the request count and the model set, so the bound holds for
 * what the harness sends; Hermes's own auxiliary calls are covered by a flat allowance (not enforced).
 * @param {{ prompt: number, completion: number }} price  Worst case across the priced models.
 * @returns {number}
 */
function spendBound(price) {
  let total = 0;
  for (let k = 1; k <= BOUND.requests; k += 1) total += (k * maxBodyBytes + (k - 1) * maxOutputTokens) * price.prompt + maxOutputTokens * price.completion;
  return total * BOUND.margin + BOUND.auxiliaryUsd;
}

/**
 * Counting proxy for remote mode, between the LOCAL inference service and the tunnel. Beyond counting
 * it ENFORCES the bound inputs and records every session id. Fails closed: only the gateway paths a
 * turn needs are forwarded, every turn is checked, and a session id that already exists on the
 * gateway is refused (a test turn never continues a production conversation).
 * @param {{ tunnelPort: number, key: string, cap: number, models: Set<string> }} options
 */
function remoteProxy({ tunnelPort, key, cap, models }) {
  const state = { count: 0, reserved: 0, refused: 0, turns: [], sessions: new Set(), blocked: [], rejected: [] };
  const reply = (response, status, message) => { if (!response.headersSent) response.writeHead(status, { 'content-type': 'application/json' }); response.end(JSON.stringify({ error: { message, type: 'stex_live_harness' } })); };
  const forward = (request, response, body, turn) => {
    const headers = { ...request.headers, host: `127.0.0.1:${tunnelPort}` };
    if (body) headers['content-length'] = String(body.length); else delete headers['content-length'];
    const upstream = http.request({ host: '127.0.0.1', port: tunnelPort, method: request.method, path: request.url, headers }, (answer) => {
      if (turn) turn.status = answer.statusCode;
      response.writeHead(answer.statusCode, answer.headers);
      answer.on('data', (chunk) => { if (turn && turn.raw.length < 2_000_000) turn.raw += chunk; });
      answer.on('end', () => { if (turn) turn.done = true; });
      answer.pipe(response);
    });
    upstream.on('error', () => { if (turn) { turn.status ||= 502; turn.done = true; } if (!response.headersSent) response.writeHead(502); response.end(); });
    upstream.end(body ?? undefined);
  };
  const server = http.createServer((request, response) => {
    // Any failure in the handler answers 500 and stops the turn; it never leaves the harness half-open.
    handle(request, response).catch(() => { if (!response.headersSent) response.writeHead(500); response.end(); });
  });
  /** One proxied request: allow-list, caps and session checks before anything is forwarded. */
  async function handle(request, response) {
    const pathname = request.url.split('?')[0];
    const isTurn = request.method === 'POST' && /^\/v1\/(chat\/completions|responses)\/?$/.test(pathname);
    if (!isTurn) {
      if (request.method === 'GET' && ['/health', '/v1/health', '/v1/models', '/v1/toolsets'].includes(pathname)) return forward(request, response, null, null);
      state.blocked.push(`${request.method} ${pathname}`);
      return reply(response, 403, 'STEX live harness: this gateway path is not allowed.');
    }
    const reject = (status, reason) => { state.refused += 1; state.rejected.push(reason); return reply(response, status, `STEX live harness: ${reason}`); };
    if (state.count + state.reserved >= cap) return reject(429, 'model-turn cap reached.');
    // Reserve the slot before any await, so concurrent turns can never pass the cap together.
    state.reserved += 1;
    try { await checkedTurn(request, response, reject); } finally { state.reserved -= 1; }
  }
  /** The checks that follow a reserved slot; forwards the turn only if every check passes. */
  async function checkedTurn(request, response, reject) {
    const chunks = []; let size = 0;
    for await (const chunk of request) { size += chunk.length; if (size > maxBodyBytes) return reject(413, `turn body above the enforced ${maxBodyBytes} bytes.`); chunks.push(chunk); }
    const body = Buffer.concat(chunks);
    let parsed;
    try { parsed = JSON.parse(body.toString('utf8')); } catch { return reject(400, 'turn body is not JSON.'); }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return reject(400, 'turn body is not a JSON object.');
    // Every output-limit field present must be within the cap, and at least one must be present.
    const limits = ['max_tokens', 'max_output_tokens', 'max_completion_tokens'].filter((name) => parsed[name] !== undefined).map((name) => parsed[name]);
    if (!limits.length || limits.some((limit) => !Number.isInteger(limit) || limit < 1 || limit > maxOutputTokens)) return reject(422, `output limit ${JSON.stringify(limits)} is not within 1..${maxOutputTokens}.`);
    if (Array.isArray(parsed.tools) ? parsed.tools.length : parsed.tools !== undefined) return reject(422, 'turn offers tools.');
    if (parsed.model !== undefined && !models.has(parsed.model)) return reject(422, `model ${String(parsed.model).slice(0, 80)} is not one of the priced models.`);
    const session = String(request.headers['x-hermes-session-id'] ?? '');
    if (!SESSION_ID.test(session)) return reject(422, 'turn has no recognisable session id.');
    if (!state.sessions.has(session)) {
      const existing = await gatewayFetch(tunnelPort, key, `/api/sessions/${encodeURIComponent(session)}`).then((r) => r.status).catch(() => 0);
      if (existing !== 404) return reject(409, `session id already exists on the gateway or could not be checked (${existing}).`);
      state.sessions.add(session);
    }
    const turn = { n: ++state.count, path: request.url, status: 0, done: false, raw: '' };
    state.turns.push(turn);
    forward(request, response, body, turn);
  }
  return { server, state };
}

/**
 * Deletes each test session through the tunnel and proves it is gone.
 * @returns {Promise<{ sessions: number, deleted: number, goneVerified: number, problems: string[] }>}
 */
async function cleanupSessions(port, key, sessions) {
  // Full ids are opaque hashes (no secrets); keeping them lets an interrupted run be cleaned up later.
  const result = { sessions: sessions.size, sessionIds: [...sessions], deleted: 0, goneVerified: 0, problems: [] };
  for (const id of sessions) {
    if (!SESSION_ID.test(id)) { result.problems.push('skipped an unrecognised session id'); continue; }
    const target = `/api/sessions/${encodeURIComponent(id)}`;
    let status = await gatewayFetch(port, key, target, { method: 'DELETE' }).then((r) => r.status).catch(() => 0);
    if (status === 409) { await new Promise((resolve) => setTimeout(resolve, 5_000)); status = await gatewayFetch(port, key, target, { method: 'DELETE' }).then((r) => r.status).catch(() => 0); }
    if (status === 200) result.deleted += 1; else result.problems.push(`DELETE ${id.slice(0, 18)}... answered ${status}`);
    const after = await gatewayFetch(port, key, target).then((r) => r.status).catch(() => 0);
    if (after === 404) result.goneVerified += 1; else result.problems.push(`GET ${id.slice(0, 18)}... after delete answered ${after}`);
  }
  return result;
}

/** Cleanup takes full, exact Igor session ids (as a report records them), so a typo can never match a real user's session. */
const CLEANUP_PREFIX = /^stex-igor-[a-f0-9]{40}$/;

/**
 * Cleanup for an interrupted run: finds the test's sessions on the gateway by id prefix and deletes
 * them. The second live run (2026-11-30) lost DNS mid-run, its tunnel died, and its session could not
 * be deleted; that report kept only a truncated id. Lists newest-first pages of /api/sessions (ids
 * only are read; titles and content are never printed), refuses unless each prefix matches exactly
 * one session, then deletes and verifies through cleanupSessions.
 * @param {number} port  Tunnel port.
 * @param {string} key  Gateway key (memory only).
 * @param {string[]} prefixes  Validated session-id prefixes.
 * @returns {Promise<object>} The cleanup result with matches per prefix.
 */
async function cleanupByPrefix(port, key, prefixes) {
  const ids = [];
  for (let offset = 0; offset < 1000; offset += 200) {
    const response = await gatewayFetch(port, key, `/api/sessions?limit=200&offset=${offset}`);
    if (!response.ok) throw new Error(`GET /api/sessions answered ${response.status}.`);
    const body = await response.json();
    const page = (Array.isArray(body) ? body : body?.sessions ?? body?.data ?? []).map((entry) => entry?.id ?? entry?.session_id).filter((id) => typeof id === 'string');
    ids.push(...page);
    if (page.length < 200) break;
  }
  const matches = Object.fromEntries(prefixes.map((prefix) => [prefix, ids.filter((id) => id === prefix)]));
  const ambiguous = Object.entries(matches).filter(([, found]) => found.length > 1);
  if (ambiguous.length) throw new Error(`A prefix matches more than one session; nothing was deleted: ${ambiguous.map(([prefix, found]) => `${prefix} (${found.length})`).join(', ')}.`);
  const targets = new Set(Object.values(matches).flat());
  return { listed: ids.length, matches: Object.fromEntries(Object.entries(matches).map(([prefix, found]) => [prefix, found.length])), ...(await cleanupSessions(port, key, targets)) };
}

/** Plan text for --dry-run: the exact commands, with every secret redacted. Executes nothing. */
function dryRunPlan(options) {
  const lines = ['DRY RUN: nothing below is executed. No connection is made.', '',
    '1. Gateway key (one IAP SSH; the script is sent on stdin; only KEY= and URL= lines come back; KEY is held in memory, never logged):',
    `   ${gcloudText(['--command', KEY_RUNNER])}`, ...KEY_SCRIPT.split('\n').filter(Boolean).map((line) => `     | ${line}`), `   KEY -> <GATEWAY_KEY redacted>; URL must equal ${REMOTE_GATEWAY_URL}`, '',
    '2. Tunnel (killed in finally):', `   ${gcloudText(tunnelArgs('<free port>'))}`, '',
    '3. Pre-flight, no paid call: GET /health; GET /v1/models (Bearer <GATEWAY_KEY redacted>); GET /v1/toolsets (none enabled); read-only profile settings on the VM:',
    `   ${gcloudText(['--command', CONFIG_RUNNER])}`, ...CONFIG_SCRIPT.split('\n').filter(Boolean).map((line) => `     | ${line}`), '',
    '4. Spend, key stays on the VM (before, after each turn, after):', `   ${gcloudText(['--command', SPEND_RUNNER])}`, ...SPEND_SCRIPT.split('\n').filter(Boolean).map((line) => `     | ${line}`), '',
    `5. Public catalog (keyless, read-only): GET ${OPENROUTER_MODELS_URL} to price the configured model and print the enforced upper bound.`, '',
    '6. Isolation: LOCAL disposable stack; counting proxy allow-lists POST /v1/chat/completions|responses and GET /health, /v1/health, /v1/models, /v1/toolsets; refuses a session id that already exists; afterwards DELETE /api/sessions/<id> for each test session (retry once on 409) then GET expecting 404.', '',
    `Planned run: ${options.run ? `--run with --accept-bound ${options.acceptBound}` : 'pre-flight only (add --run --accept-bound <dollars>)'}, --max-spend ${options.maxSpend}, at most ${MAX_TURNS_HARD} model turns.`];
  return lines.join('\n');
}

/** Parses and validates remote-mode arguments; refuses (exit 2) on any inconsistency. */
function remoteOptions() {
  const has = (name) => process.argv.includes(name);
  if (has('--key-file') || has('--boot-check')) refuse('--remote-gateway keeps the production key on the VM: --key-file and --boot-check do not apply.');
  const maxSpend = Number.parseFloat(arg('--max-spend', '1'));
  if (!Number.isFinite(maxSpend) || maxSpend <= 0 || maxSpend > 2) refuse('--max-spend must be a number above 0 and at most 2.');
  const run = has('--run');
  const acceptBound = arg('--accept-bound', undefined) === undefined ? null : Number.parseFloat(arg('--accept-bound', ''));
  if (run && (acceptBound === null || !Number.isFinite(acceptBound) || acceptBound <= 0)) refuse('--run needs --accept-bound <dollars>, at least the enforced upper bound the pre-flight prints.');
  if (acceptBound !== null && !run) refuse('--accept-bound only applies with --run.');
  const trials = Math.min(3, Math.max(1, Number.parseInt(arg('--trials', '1'), 10) || 1));
  const cleanupPrefixes = arg('--cleanup-prefix', undefined) === undefined ? null : String(arg('--cleanup-prefix', '')).split(',').map((value) => value.trim()).filter(Boolean);
  if (cleanupPrefixes && (!cleanupPrefixes.length || cleanupPrefixes.some((prefix) => !CLEANUP_PREFIX.test(prefix)))) refuse('--cleanup-prefix takes comma-separated full session ids (stex-igor-<40 hex>) from a harness report.');
  if (cleanupPrefixes && run) refuse('--cleanup-prefix runs alone; it never starts a scenario.');
  return { run, acceptBound, maxSpend, trials, cleanupPrefixes, dryRun: has('--dry-run'), out: outDirectoryFromArgs('stex-editorial-live-verification') };
}

/** Writes report.json and the per-turn text files (scrubbed). */
async function writeReport(outDirectory, report) {
  await mkdir(outDirectory, { recursive: true });
  await writeFile(path.join(outDirectory, 'report.json'), scrub(`${JSON.stringify(report, null, 2)}\n`));
  let turnNumber = 0;
  for (const trial of report.trials ?? []) for (const turn of trial.turns ?? []) await writeFile(path.join(outDirectory, `turn-${String(++turnNumber).padStart(2, '0')}-${turn.label}.txt`), scrub(`PROMPT: ${turn.prompt}\n\nMODEL TEXT:\n${turn.text}\n`));
}

/** The pre-flight: no paid call. Returns the checks and the facts the run needs; throws only on infrastructure errors. */
async function remotePreflight(tunnelPort, key) {
  const checks = []; const add = (name, pass, detail) => checks.push({ name, pass: Boolean(pass), detail: scrub(detail ?? '') });
  const health = await fetch(`http://127.0.0.1:${tunnelPort}/health`, { signal: AbortSignal.timeout(10_000) });
  add('GET /health through the tunnel', health.ok, `status ${health.status}`);
  const models = await gatewayFetch(tunnelPort, key, '/v1/models');
  const modelBody = await models.json().catch(() => null);
  add('Authenticated GET /v1/models (auth and format)', models.ok && Array.isArray(modelBody?.data), `status ${models.status}`);
  const toolsets = await gatewayFetch(tunnelPort, key, '/v1/toolsets');
  const toolBody = await toolsets.json().catch(() => null);
  const enabled = (toolBody?.data ?? []).filter((entry) => entry.enabled).map((entry) => entry.name);
  add('GET /v1/toolsets: no toolset enabled', toolsets.ok && Array.isArray(toolBody?.data) && enabled.length === 0, toolsets.ok ? `enabled: ${JSON.stringify(enabled)}` : `status ${toolsets.status}`);
  const config = sshScript(CONFIG_SCRIPT, CONFIG_RUNNER);
  const values = Object.fromEntries([...config.stdout.matchAll(/^CFG (\S+) = (.*)$/gm)].map((match) => [match[1], match[2].trim()]));
  add('VM profile read (read-only hermes config get)', config.status === 0 && CONFIG_KEYS.every((name) => name in values), `exit ${config.status}${config.stderr ? ` ${config.stderr.slice(-200)}` : ''}`);
  for (const name of ['platform_toolsets.cli', 'platform_toolsets.api_server']) add(`${name} is []`, values[name] === '[]', `observed ${values[name]}`);
  for (const name of ['memory.memory_enabled', 'memory.user_profile_enabled', 'auxiliary.background_review.enabled']) add(`${name} is false`, /^false$/i.test(values[name] ?? ''), `observed ${values[name]}`);
  const vmModel = values['model.default'] ?? '';
  add('VM model.default is Grok on OpenRouter, never Claude or a router', /^x-ai\/grok/.test(vmModel) && !/claude|anthropic|openrouter\/auto/i.test(vmModel) && values['model.provider'] === 'openrouter', `observed ${vmModel} via ${values['model.provider']}`);
  return { checks, values, vmModel, cronObserved: values['platform_toolsets.cron'] };
}

/**
 * Remote mode entry: dry run, or pre-flight, or (with --run and an accepted bound) the scenario.
 * Nothing starts until the connection and isolation checks pass.
 */
async function remoteMain() {
  const options = remoteOptions();
  if (options.dryRun) { console.log(dryRunPlan(options)); return; }
  if (options.cleanupPrefixes) {
    // Cleanup only: no model call, no scenario; only the named test sessions are touched.
    let cleanupTunnel = null;
    const onCleanupSignal = () => { killTree(cleanupTunnel?.child); process.exit(130); };
    process.once('SIGINT', onCleanupSignal); process.once('SIGTERM', onCleanupSignal);
    try {
      const { key: cleanupKey } = readGatewayKey();
      cleanupTunnel = await openTunnel();
      const result = await cleanupByPrefix(cleanupTunnel.port, cleanupKey, options.cleanupPrefixes);
      console.log(scrub(JSON.stringify({ cleanup: result }, null, 2)));
      if (result.problems.length || Object.values(result.matches).some((count) => count !== 1)) process.exitCode = 1;
    } catch (error) { console.error(scrub(error.message)); process.exitCode = 1; }
    finally { killTree(cleanupTunnel?.child); }
    return;
  }
  const report = { harness: 'verify-editorial-live', mode: options.run ? 'live' : 'preflight', transport: 'remote-vm-gateway',
    gateway: { vm: VM.instance, hermesRevision: VM_HERMES_REVISION, hermesRevisionSource: 'runbook constant (stex-igor/docs/operations/hosted-igor.md)', productionInferenceServiceInvolved: false, profile: PROFILE },
    limits: 'One model and one run per trial is a sample, not a reliability estimate. The model path is the production Igor gateway; everything else is a local disposable stack.',
    cap: { maxModelTurns: MAX_TURNS_HARD, maxSpendUsd: options.maxSpend, trialsRequested: options.trials } };
  let tunnel = null; let proxy = null; let failed = false; let key = null; let spendBefore = null;
  // On a signal: close the tunnel and print the test's session ids (opaque) so --cleanup-prefix can remove them.
  const onSignal = () => { killTree(tunnel?.child); if (proxy?.state.sessions.size) console.error(`Interrupted. Remove the test sessions with --cleanup-prefix ${[...proxy.state.sessions].join(',')}`); process.exit(130); };
  process.once('SIGINT', onSignal); process.once('SIGTERM', onSignal);
  try {
    ({ key } = readGatewayKey());
    tunnel = await openTunnel();
    const pre = await remotePreflight(tunnel.port, key);
    const pins = execFileSync(process.execPath, [path.join(igorRoot, 'deploy', 'hermes', 'model-config-pins.mjs'), await mkdtemp(path.join(os.tmpdir(), 'stex-live-pins-')), '--agent', PROFILE], { encoding: 'utf8' });
    const localModel = Object.fromEntries(pins.trim().split('\n').map((line) => line.split(' ')))['model.default'];
    const pricedIds = [...new Set([localModel, pre.vmModel].filter(Boolean))];
    const prices = await modelPrices(pricedIds);
    const worst = { prompt: Math.max(...pricedIds.map((id) => prices[id].prompt)), completion: Math.max(...pricedIds.map((id) => prices[id].completion)) };
    const bound = spendBound(worst);
    spendBefore = remoteSpend();
    pre.checks.push({ name: 'VM spend read (numbers only; key stays on the VM)', pass: true, detail: `limit ${spendBefore.limit ?? 'none'}, usage ${spendBefore.usage}` });
    report.preflight = { checks: pre.checks, cronToolsetObserved: pre.cronObserved, note: 'platform_toolsets.cron is recorded, not required: it may be unset until the owner re-applies the profile. This harness never creates jobs.' };
    report.spend = { limitUsd: spendBefore.limit, keyHasLimit: spendBefore.limit !== null, usageBeforeUsd: spendBefore.usage };
    report.spendBound = { enforcedUpperBoundUsd: Number(bound.toFixed(4)), pricedModels: prices, assumptions: { requests: BOUND.requests, contextChars: BOUND.contextChars, serviceAllowanceChars: BOUND.serviceAllowanceChars, maxOutputTokens, historyGrowth: 'request k carries k bodies and k-1 maximum replies', margin: BOUND.margin, auxiliaryAllowanceUsd: BOUND.auxiliaryUsd, enforcedAtProxy: ['body bytes', 'max_tokens', 'empty tools', 'request count', 'priced model set', 'session not pre-existing'] } };
    const pass = pre.checks.every((check) => check.pass);
    console.log(`PRE-FLIGHT ${pass ? 'PASS' : 'FAIL'}`);
    for (const check of pre.checks) console.log(`  ${check.pass ? 'PASS' : 'FAIL'}  ${check.name}${check.detail ? ` (${check.detail})` : ''}`);
    console.log(`  INFO  platform_toolsets.cron observed: ${pre.cronObserved}`);
    console.log(`  INFO  production key limit: ${spendBefore.limit ?? 'none (reported; not refused in remote mode)'}; usage ${spendBefore.usage}`);
    console.log(`  INFO  enforced spend upper bound for ${BOUND.requests} requests: $${bound.toFixed(4)}  (pass --accept-bound >= this with --run)`);
    report.result = pass ? 'PREFLIGHT-PASS' : 'PREFLIGHT-FAIL';
    if (!pass) { failed = true; return; }
    if (!options.run) return;
    if (options.acceptBound < bound) throw new Error(`--accept-bound ${options.acceptBound} is below the enforced upper bound $${bound.toFixed(4)}; nothing was run.`);
    if (spawnSync('uv', ['sync', '--frozen'], { cwd: root, stdio: 'inherit' }).status !== 0 || !existsSync(python)) throw new Error('uv sync --frozen failed; the platform environment is unavailable.');
    if (spawnSync('lualatex', ['--version'], { stdio: 'ignore' }).status !== 0) throw new Error('LuaLaTeX is required: the proof must be real.');

    const spendProblem = async () => {
      const now = remoteSpend();
      report.spend.lastUsageUsd = now.usage;
      if (now.usage - spendBefore.usage > options.maxSpend) return `Spend exceeded --max-spend ($${options.maxSpend}); stopped.`;
      if (proxy.state.rejected.length) return `The proxy refused a request: ${proxy.state.rejected.join('; ')}`;
      return proxy.state.refused ? `Model-turn cap of ${MAX_TURNS_HARD} reached; stopped.` : null;
    };
    proxy = remoteProxy({ tunnelPort: tunnel.port, key, cap: MAX_TURNS_HARD, models: new Set(pricedIds) });
    const proxyPort = await freePort();
    await new Promise((resolve) => proxy.server.listen(proxyPort, '127.0.0.1', resolve));
    report.trials = [];
    for (let index = 0; index < options.trials; index += 1) {
      if (proxy.state.count + TURNS_PER_TRIAL > MAX_TURNS_HARD || proxy.state.refused) { report.trials.push({ skipped: `Trial ${index + 1} skipped: ${MAX_TURNS_HARD - proxy.state.count} model turns left of ${MAX_TURNS_HARD}.` }); break; }
      const trial = await runTrial({ proxyPort, gatewayKey: key, proxy, budget: spendProblem });
      report.trials.push(trial);
      if (trial.result === 'FAIL') failed = true;
      if (await spendProblem()) break;
    }
    report.modelTurnsCounted = proxy.state.count;
    report.result = failed ? 'FAIL' : 'PASS (sample, not a reliability estimate)';
  } catch (error) {
    failed = true;
    report.error = scrub(error.stack || error.message);
    report.result = 'ERROR';
  } finally {
    proxy?.server.close();
    if (proxy && tunnel) {
      // A tunnel that died mid-run (the second live run lost DNS) is reopened once so cleanup still runs.
      const alive = await fetch(`http://127.0.0.1:${tunnel.port}/health`, { signal: AbortSignal.timeout(5_000) }).then((r) => r.ok).catch(() => false);
      if (!alive) { killTree(tunnel.child); try { tunnel = await openTunnel(); } catch (error) { report.isolationTunnelError = scrub(error.message); } }
      try { report.isolation = { ...(await cleanupSessions(tunnel.port, key, proxy.state.sessions)), blockedRequests: proxy.state.blocked, refusedRequests: proxy.state.rejected }; if (report.isolation.problems.length) failed = true; }
      catch (error) { failed = true; report.isolation = { error: scrub(error.message) }; }
    }
    killTree(tunnel?.child);
    if (spendBefore && options.run) { try { const after = remoteSpend(); report.spend = { ...report.spend, usageAfterUsd: after.usage, spentUsd: Number((after.usage - spendBefore.usage).toFixed(6)) }; } catch (error) { report.spend = { ...report.spend, afterError: scrub(error.message) }; } }
    await writeReport(options.out, report);
    console.log(scrub(JSON.stringify({ result: report.result, spend: report.spend, spendBound: report.spendBound?.enforcedUpperBoundUsd, modelTurnsCounted: report.modelTurnsCounted, isolation: report.isolation, out: options.out }, null, 2)));
    if (failed || report.result === 'ERROR') process.exitCode = 1;
  }
}

// ---------------------------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------------------------

/** Runs the live acceptance (or the keyless boot check) and exits non-zero on any failure. */
async function main() {
  if (process.argv.includes('--remote-gateway')) return remoteMain();
  const remoteOnly = ['--run', '--accept-bound', '--dry-run'].find((flag) => process.argv.includes(flag));
  if (remoteOnly) refuse(`${remoteOnly} only applies with --remote-gateway.`);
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
