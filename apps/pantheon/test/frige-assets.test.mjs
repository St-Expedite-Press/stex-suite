/**
 * Guards the Frige workstation's asset allowlist (apps/pantheon/server.mjs `publishingAssets`).
 *
 * Pantheon serves workstation files only when they are listed. A module the workstation imports but
 * the list omits is refused, and the browser then fails to load the whole workstation: verify:frige
 * caught exactly that when `import-pieces.js` arrived (D-036). This test reads the list from the
 * server source (importing server.mjs would start it) and walks the workstation's relative imports.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const workstation = path.join(here, '..', 'workspaces', 'frige');

/** The allowlisted file names, parsed from the server source. */
function allowlist() {
  const source = readFileSync(path.join(here, '..', 'server.mjs'), 'utf8');
  const match = /const publishingAssets = new Set\(\[([^\]]*)\]\)/.exec(source);
  assert.ok(match, 'server.mjs declares publishingAssets');
  return new Set([...match[1].matchAll(/'([^']+)'/g)].map((entry) => entry[1]));
}

/** Relative module imports (static and dynamic) of one workstation file. */
const importsOf = (file) => [...readFileSync(path.join(workstation, file), 'utf8').matchAll(/(?:from\s+|import\s*\(\s*)'\.\/([^']+)'/g)].map((entry) => entry[1]);

test('every module the Frige workstation imports is on the asset allowlist', () => {
  const allowed = allowlist();
  const seen = new Set(); const queue = ['app.js', 'lobby.js', 'workspace.js'];
  while (queue.length) {
    const file = queue.shift();
    if (seen.has(file)) continue;
    seen.add(file);
    assert.ok(allowed.has(file), `${file} is imported by the workstation but not served (add it to publishingAssets)`);
    queue.push(...importsOf(file));
  }
  assert.ok(seen.has('import-pieces.js'), 'the walk reaches the import dialog module');
});
