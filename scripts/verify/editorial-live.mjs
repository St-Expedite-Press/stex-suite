/**
 * Suite entry for the owner-run live-model editorial verifier (D-038, task H0.7).
 *
 * What it does: the verifier itself is private. Since Igor `ddcc4c5` it lives in stex-igor at
 * `scripts/verify/verify-editorial-live.mjs`, because it carries production access steps. This
 * launcher finds it, either at `STEX_IGOR_DIR` or in this checkout's `stex-igor` submodule, and runs it
 * with every argument passed through and `STEX_SUITE_DIR` set to this suite. It forwards the exit
 * code unchanged.
 *
 * Failure behaviour: a public checkout, or a submodule pinned before the move, has no verifier.
 * The launcher then exits 2 with the exact steps that fix it, and starts nothing. It never makes a
 * network or model call itself; the private verifier enforces its own key, VM and spend checks.
 *
 *   corepack pnpm verify:editorial-live [verifier arguments]
 */
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const suiteRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const igorRoot = path.resolve(process.env.STEX_IGOR_DIR || path.join(suiteRoot, 'stex-igor'));
const verifier = path.join(igorRoot, 'scripts', 'verify', 'verify-editorial-live.mjs');

if (!existsSync(verifier)) {
  console.error([
    'REFUSED: the live-model editorial verifier is not available in this checkout.',
    `It is owner-run and lives in the private stex-igor repository (scripts/verify/verify-editorial-live.mjs); looked for ${verifier}.`,
    'To run it:',
    '  1. check out a stex-igor revision that includes it in the stex-igor submodule, or',
    '  2. set STEX_IGOR_DIR to a private stex-igor checkout that has it.',
    'Its settings (VM target, key file) are in stex-igor docs/operations/suite-verification-access.md.',
    'A public checkout cannot run it; the published results are in docs/verification/skill-first-m3.md.',
  ].join('\n'));
  process.exit(2);
}

const child = spawn(process.execPath, [verifier, ...process.argv.slice(2)], {
  stdio: 'inherit',
  env: { ...process.env, STEX_SUITE_DIR: process.env.STEX_SUITE_DIR || suiteRoot },
});
child.on('error', (error) => { console.error(`REFUSED: could not start the verifier: ${error.message}`); process.exit(2); });
child.on('exit', (code, signal) => process.exit(code ?? (signal ? 1 : 0)));
