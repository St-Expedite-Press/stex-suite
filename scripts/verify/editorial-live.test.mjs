/**
 * Tests for the suite's live-verifier launcher (scripts/verify/editorial-live.mjs, D-038, task H0.7).
 *
 * Proves: a checkout without the private verifier refuses with an actionable message and starts
 * nothing; a checkout with it runs it with the arguments passed through, `STEX_SUITE_DIR` set to the
 * suite, and its exit code forwarded. The "private verifier" here is a synthetic stand-in in a
 * temporary directory; no real verifier, network or model is involved.
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const launcher = path.join(path.dirname(fileURLToPath(import.meta.url)), 'editorial-live.mjs');
const suiteRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const run = (env, args = []) => spawnSync(process.execPath, [launcher, ...args], { encoding: 'utf8', env: { ...process.env, STEX_SUITE_DIR: '', ...env } });

test('a checkout without the private verifier refuses with the steps that fix it', async (context) => {
  const empty = await mkdtemp(path.join(os.tmpdir(), 'stex-live-launcher-'));
  context.after(() => rm(empty, { recursive: true, force: true }));
  const result = run({ STEX_IGOR_DIR: empty }, ['--remote-gateway', '--dry-run']);
  assert.equal(result.status, 2);
  assert.match(result.stderr, /REFUSED: the live-model editorial verifier is not available/);
  assert.match(result.stderr, /STEX_IGOR_DIR/);
  assert.match(result.stderr, /suite-verification-access\.md/);
  assert.equal(result.stdout, '', 'nothing was started');
});

test('a checkout with the private verifier runs it with the arguments, the suite root and its exit code', async (context) => {
  const igor = await mkdtemp(path.join(os.tmpdir(), 'stex-live-launcher-'));
  context.after(() => rm(igor, { recursive: true, force: true }));
  await mkdir(path.join(igor, 'scripts', 'verify'), { recursive: true });
  await writeFile(path.join(igor, 'scripts', 'verify', 'verify-editorial-live.mjs'),
    'console.log(JSON.stringify({ args: process.argv.slice(2), suite: process.env.STEX_SUITE_DIR })); process.exit(7);\n');
  const result = run({ STEX_IGOR_DIR: igor }, ['--remote-gateway', '--dry-run']);
  assert.equal(result.status, 7, 'the exit code is forwarded');
  assert.deepEqual(JSON.parse(result.stdout), { args: ['--remote-gateway', '--dry-run'], suite: suiteRoot });
});
