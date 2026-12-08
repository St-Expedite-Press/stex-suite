/**
 * Report paired STEX Git metadata without changing the checkout or reading diffs.
 * The caller names each worktree root. Git may inspect status metadata there and
 * in linked worktrees. Output excludes file paths, file contents and remotes.
 */
import { spawnSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const COMMIT = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
const STATUS_ARGS = ['status', '--porcelain=v1', '-z', '--no-renames', '--ignore-submodules=dirty'];
const USAGE = 'node scripts/dev/repo-inventory.mjs --suite SUITE_ROOT --igor IGOR_ROOT';
// Keep process discovery and per-user settings available without inheriting
// Git overrides or unrelated provider credentials.
const env = { GIT_OPTIONAL_LOCKS: '0', GIT_NO_LAZY_FETCH: '1', GIT_ALLOW_PROTOCOL: '' };
for (const name of ['PATH', 'PATHEXT', 'SYSTEMROOT', 'WINDIR', 'HOME', 'USERPROFILE', 'XDG_CONFIG_HOME', 'TEMP', 'TMP', 'TMPDIR']) {
  if (process.env[name] !== undefined) env[name] = process.env[name];
}

/** Run one local Git query with bounded time and output and without fsmonitor hooks. */
function git(root, ...args) {
  return spawnSync('git', ['-c', 'core.fsmonitor=false', ...args], {
    cwd: root, env, windowsHide: true, encoding: 'utf8', timeout: 5000, maxBuffer: 4 * 1024 * 1024,
  });
}

/** Get a one-line metadata value without disclosing error output. */
function value(root, ...args) {
  const result = git(root, ...args);
  return result.status === 0 ? result.stdout.replace(/\r?\n$/, '') : null;
}

/** Ensure the explicit root is a worktree root, not a nested folder discovered by Git. */
function verifiedRoot(raw) {
  try {
    const root = realpathSync(path.resolve(raw));
    const top = value(root, 'rev-parse', '--show-toplevel');
    return top && realpathSync(top) === root ? root : null;
  } catch {
    return null;
  }
}

/** Count status records with untracked directories collapsed and nested submodule edits excluded. */
function changedEntries(root) {
  const filters = git(root, 'config', '--null', '--name-only', '--get-regexp', '^filter\\..*\\.(clean|process|required)$');
  if (![0, 1].includes(filters.status)) return null;
  const overrides = filters.stdout.split('\0').filter(Boolean)
    .flatMap((key) => ['-c', `${key}=${key.endsWith('.required') ? 'false' : ''}`]);
  const result = git(root, ...overrides, ...STATUS_ARGS);
  return result.status === 0 ? result.stdout.split('\0').filter(Boolean).length : null;
}

/** Compare two local commits. A missing object or indeterminate history remains unknown. */
function relation(root, head, reference) {
  if (!COMMIT.test(reference ?? '')) return 'unknown';
  if (head === reference) return 'same';
  const behind = git(root, 'merge-base', '--is-ancestor', head, reference).status;
  const ahead = git(root, 'merge-base', '--is-ancestor', reference, head).status;
  if (behind === 0) return 'behind';
  if (ahead === 0) return 'ahead';
  if (behind !== 1 || ahead !== 1 || value(root, 'rev-parse', '--is-shallow-repository') !== 'false') return 'unknown';
  return 'diverged';
}

/** Summarize registered worktrees and mark unavailable entries without printing their paths. */
function worktreeCounts(root, selectedChanges) {
  const listed = git(root, 'worktree', 'list', '--porcelain', '-z');
  if (listed.status !== 0) return null;
  const entries = listed.stdout.split('\0\0').filter(Boolean);
  const counts = { total: entries.length, clean: 0, dirty: 0, unavailable: 0 };
  const gitDir = value(root, 'rev-parse', '--absolute-git-dir');
  const commonDir = value(root, 'rev-parse', '--path-format=absolute', '--git-common-dir');
  // Git can list the module Git directory as the primary worktree. Reuse the
  // explicit root only if it is that primary worktree.
  const primaryAlias = gitDir === commonDir && commonDir ? path.normalize(commonDir) : null;
  const deadline = Date.now() + 30_000;
  for (const entry of entries) {
    const [first, ...properties] = entry.split('\0');
    const listedRoot = first.startsWith('worktree ') ? path.normalize(first.slice(9)) : null;
    if (!listedRoot || properties.includes('bare') || properties.some((item) => item.startsWith('prunable')) || Date.now() >= deadline) {
      counts.unavailable += 1;
      continue;
    }
    const worktree = listedRoot === primaryAlias ? root : verifiedRoot(listedRoot);
    const changes = worktree === root ? selectedChanges : worktree ? changedEntries(worktree) : null;
    counts[changes === null ? 'unavailable' : changes === 0 ? 'clean' : 'dirty'] += 1;
  }
  return counts;
}

/** Collect a selected worktree's commit, branch, status and relation to local main. */
function describe(root) {
  const head = value(root, 'rev-parse', '--verify', 'HEAD');
  if (!COMMIT.test(head ?? '')) throw new Error('a selected worktree has no readable HEAD commit');
  const branchRef = value(root, 'symbolic-ref', '--quiet', 'HEAD');
  const branch = branchRef?.replace(/^refs\/heads\//, '') ?? null;
  const localMain = value(root, 'rev-parse', '--verify', 'refs/heads/main');
  const changes = changedEntries(root);
  return { head, branch, dirty: changes === null ? null : changes > 0, changedEntries: changes,
    localMain, relationToLocalMain: relation(root, head, localMain), worktrees: worktreeCounts(root, changes) };
}

/**
 * Read a paired checkpoint. Throws on invalid or repeated roots.
 * @param {string} suitePath Suite worktree root.
 * @param {string} igorPath Igor worktree root.
 * @returns {object} Git metadata with unknown states represented explicitly.
 */
export function inventory(suitePath, igorPath) {
  const suiteRoot = verifiedRoot(suitePath);
  const igorRoot = verifiedRoot(igorPath);
  if (!suiteRoot || !igorRoot || suiteRoot === igorRoot) throw new Error('supply two distinct, readable Git worktree roots');
  const pinEntry = value(suiteRoot, 'ls-tree', 'HEAD', '--', 'stex-igor');
  const igorPin = /^160000 commit ([0-9a-f]{40}|[0-9a-f]{64})\tstex-igor$/.exec(pinEntry ?? '')?.[1] ?? null;
  const suite = describe(suiteRoot);
  const igor = describe(igorRoot);
  return { suite, igor, igorPin, igorRelationToPin: relation(igorRoot, igor.head, igorPin) };
}

/** Parse explicit, non-repeated root flags. */
function roots(args) {
  if (args.length !== 4 || !['--suite', '--igor'].includes(args[0]) || !['--suite', '--igor'].includes(args[2]) || args[0] === args[2]) throw new Error(`usage: ${USAGE}`);
  const options = new Map([[args[0], args[1]], [args[2], args[3]]]);
  return [options.get('--suite'), options.get('--igor')];
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    process.stdout.write(`${JSON.stringify(inventory(...roots(process.argv.slice(2))))}\n`);
  } catch (error) {
    console.error(`repo-inventory: ${error.message}`);
    process.exitCode = 2;
  }
}
