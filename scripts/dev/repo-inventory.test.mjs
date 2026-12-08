/** Exercise read-only inventory against disposable Git repositories and linked worktrees. */
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { inventory } from './repo-inventory.mjs';

const script = fileURLToPath(new URL('./repo-inventory.mjs', import.meta.url));

/** Supply test identity without reading personal Git settings or signing commits. */
function git(cwd, ...args) {
  return execFileSync('git', ['-c', 'user.name=STEX Test', '-c', 'user.email=stex-test@example.invalid',
    '-c', 'core.hooksPath=/dev/null', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8' }).trim();
}

/** Initialize two committed fixtures with a real gitlink and linked Igor worktree. */
function fixture(context) {
  const root = mkdtempSync(path.join(os.tmpdir(), 'stex-inventory-'));
  context.after(() => rmSync(root, { force: true, recursive: true }));
  const suite = path.join(root, 'suite worktree');
  const igor = path.join(suite, 'stex-igor');
  const topic = path.join(root, 'linked worktree');
  for (const repo of [suite, igor]) {
    mkdirSync(repo);
    git(repo, 'init', '--quiet', '--initial-branch=main');
    git(repo, 'commit', '--quiet', '--allow-empty', '-m', 'Fixture baseline');
  }
  const pin = git(igor, 'rev-parse', 'HEAD');
  git(suite, 'update-index', '--add', '--cacheinfo', `160000,${pin},stex-igor`);
  git(suite, 'commit', '--quiet', '-m', 'Record fixture pin');
  git(igor, 'worktree', 'add', '--quiet', '--detach', topic, pin);
  return { suite, igor, topic, pin };
}

test('shows worktree state, detached HEAD, and the committed pin without disclosing filenames', (context) => {
  const { suite, igor, topic, pin } = fixture(context);
  git(igor, 'commit', '--quiet', '--allow-empty', '-m', 'Advance main');
  git(topic, 'commit', '--quiet', '--allow-empty', '-m', 'Detached fixture');
  writeFileSync(path.join(topic, 'private-filename.txt'), 'private fixture content');
  const summary = inventory(suite, topic);
  assert.equal(summary.igorPin, pin);
  assert.equal(summary.igorRelationToPin, 'ahead');
  assert.equal(summary.igor.relationToLocalMain, 'diverged');
  assert.equal(summary.igor.branch, null);
  assert.equal(summary.igor.changedEntries, 1);
  assert.equal(summary.igor.dirty, true);
  assert.deepEqual(summary.igor.worktrees, { total: 2, clean: 1, dirty: 1, unavailable: 0 });
  assert.equal(summary.suite.changedEntries, 1); // Its checked-out module advanced, but its gitlink did not.
  assert.doesNotMatch(JSON.stringify(summary), /private-filename|private fixture content|linked worktree/);
  assert.equal(git(topic, 'status', '--porcelain'), '?? private-filename.txt');
});

test('rejects a nested root and ignores Git environment overrides', (context) => {
  const { suite, igor, pin } = fixture(context);
  const nested = path.join(suite, 'nested');
  mkdirSync(nested);
  assert.throws(() => inventory(nested, igor), /distinct, readable Git worktree roots/);
  const output = spawnSync(process.execPath, [script, '--suite', suite, '--igor', igor], {
    encoding: 'utf8', env: { ...process.env, GIT_DIR: path.join(suite, 'incorrect') },
  });
  assert.equal(output.status, 0, output.stderr);
  assert.equal(JSON.parse(output.stdout).igorPin, pin);
  assert.equal(JSON.parse(output.stdout).igorRelationToPin, 'same');
  assert.equal(JSON.parse(output.stdout).suite.dirty, false);
});

test('inventory does not execute configured clean filters when Git checks tracked files', (context) => {
  const { suite, igor } = fixture(context);
  const affected = path.join(igor, 'sample.fixture');
  const marker = path.join(igor, 'filter-ran');
  writeFileSync(affected, 'synthetic data');
  writeFileSync(path.join(igor, '.gitattributes'), '*.fixture filter=probe\n');
  git(igor, 'add', '.gitattributes', 'sample.fixture');
  git(igor, 'commit', '--quiet', '-m', 'Add filtered fixture');
  git(igor, 'config', 'filter.probe.clean', 'printf ran > filter-ran; cat');
  const later = new Date(Date.now() + 5_000);
  utimesSync(affected, later, later);
  assert.equal(inventory(suite, igor).igor.changedEntries, 0);
  assert.equal(existsSync(marker), false);
});
