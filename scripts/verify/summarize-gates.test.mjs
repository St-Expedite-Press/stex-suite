/** Exercise projection of canonical gate evidence and rejection of misleading report data. */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { REPORT_FORMAT, tally, verdictOf } from './gates/runner.mjs';
import { summarize } from './summarize-gates.mjs';

const script = fileURLToPath(new URL('./summarize-gates.mjs', import.meta.url));

/** Model a v1 report with each status and deliberate private fields that must stay out. */
function fixture() {
  const results = [
    { id: 'suite/test:pantheon', status: 'passed', exitCode: 0, testSkips: 2 },
    { id: 'suite/test:frige', status: 'failed', exitCode: 9, testSkips: 0 },
    { id: 'suite/test:platform', status: 'skipped', exitCode: null, testSkips: null },
    { id: 'igor/test:igor', status: 'unexecuted', exitCode: null, testSkips: null },
  ];
  return {
    format: REPORT_FORMAT, gate: { scope: 'all', custom: false, only: null },
    verdict: verdictOf(results), counts: tally(results), contentChangedDuringRun: ['private drift text'],
    repositories: { suite: { head: 'a'.repeat(40), tree: 'b'.repeat(40), dirty: true, root: 'private root' }, igor: null },
    pins: { igorGitlink: 'c'.repeat(40) },
    checks: results.map((result) => ({ ...result, signal: null, log: 'private log', command: ['private command'], reason: 'private reason' })),
  };
}

test('the CLI preserves exit codes, unknown skips, and revision identity without reading logs', (context) => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'stex-gate-summary-'));
  context.after(() => rmSync(root, { force: true, recursive: true }));
  const file = path.join(root, 'report.json');
  writeFileSync(file, JSON.stringify(fixture()));
  const output = spawnSync(process.execPath, [script, file], { encoding: 'utf8' });
  assert.equal(output.status, 0, output.stderr);
  assert.doesNotMatch(output.stdout, /private/);
  const summary = JSON.parse(output.stdout);
  assert.equal(summary.verdict, 'fail');
  assert.equal(summary.driftCount, 1);
  assert.equal(summary.revisions.igorPin, 'c'.repeat(40));
  assert.deepEqual(summary.revisions.suite, { head: 'a'.repeat(40), tree: 'b'.repeat(40), dirty: true });
  assert.deepEqual(summary.counts, { passed: 1, failed: 1, skipped: 1, unexecuted: 1 });
  assert.deepEqual(summary.checks.map(({ exitCode, testSkips }) => [exitCode, testSkips]), [[0, 2], [9, 0], [null, null], [null, null]]);
});

test('reports a skipped run as incomplete and refuses inconsistent v1 results', () => {
  const report = fixture();
  report.checks = report.checks.filter((check) => check.status !== 'failed');
  report.counts = tally(report.checks);
  report.contentChangedDuringRun = [];
  report.verdict = 'incomplete';
  assert.equal(summarize(report).verdict, 'incomplete');
  assert.throws(() => summarize({ ...report, verdict: 'pass' }), /disagree/);
  report.checks[0].exitCode = 7;
  assert.throws(() => summarize(report), /invalid recorded check status/);
});

test('refuses array revisions and a pass that ended on a signal', () => {
  const report = fixture();
  report.pins.igorGitlink = [report.pins.igorGitlink];
  assert.throws(() => summarize(report), /invalid recorded Igor pin/);
  report.pins.igorGitlink = null;
  report.repositories.suite.head = [report.repositories.suite.head];
  assert.throws(() => summarize(report), /invalid recorded repository revision/);
  report.repositories.suite.head = report.repositories.suite.head[0];
  report.checks[0].signal = 'SIGKILL';
  assert.throws(() => summarize(report), /invalid recorded check status/);
});
