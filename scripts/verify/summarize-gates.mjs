/**
 * Summarize the canonical STEX gate report without running checks, opening
 * their logs, or verifying checkout freshness or release eligibility.
 */
import { closeSync, fstatSync, openSync, readSync, statSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { EXIT, REPORT_FORMAT, tally, verdictOf } from './gates/runner.mjs';

const MAX_REPORT_BYTES = 4 * 1024 * 1024;
const COMMIT = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
const isCommit = (value) => typeof value === 'string' && COMMIT.test(value);
const CHECK_ID = /^[A-Za-z0-9][A-Za-z0-9/.:_-]{0,127}$/;
const STATUSES = new Set(Object.keys(tally([])));

/** Read one bounded regular file. Reject special files and reports that grow beyond the limit. */
function readReport(file) {
  if (!statSync(file).isFile()) throw new Error('expected a regular report file');
  const fd = openSync(file, 'r');
  try {
    const info = fstatSync(fd);
    if (!info.isFile() || info.size > MAX_REPORT_BYTES) throw new Error('expected a regular report file of at most 4 MiB');
    const bytes = Buffer.alloc(info.size + 1);
    let length = 0;
    while (length < bytes.length) {
      const count = readSync(fd, bytes, length, bytes.length - length, null);
      if (!count) break;
      length += count;
    }
    if (length !== info.size) throw new Error('the report changed while it was read');
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, length)));
  } finally {
    closeSync(fd);
  }
}

/** Extract immutable revision data without copying roots, paths or content fingerprints. */
function revision(value) {
  if (value === null) return null;
  if (!isCommit(value?.head) || !isCommit(value?.tree) || typeof value.dirty !== 'boolean') throw new Error('invalid recorded repository revision');
  return { head: value.head, tree: value.tree, dirty: value.dirty };
}

/** Validate the reported per-check evidence fields this summary consumes. */
function checkSummary(check) {
  if (typeof check?.id !== 'string' || !CHECK_ID.test(check.id) || !STATUSES.has(check.status)
      || (check.exitCode !== null && (!Number.isSafeInteger(check.exitCode) || check.exitCode < 0))
      || (check.testSkips !== null && (!Number.isSafeInteger(check.testSkips) || check.testSkips < 0))
      || (check.status === 'passed' && (check.exitCode !== 0 || check.signal !== null))
      || (['skipped', 'unexecuted'].includes(check.status) && check.exitCode !== null)) {
    throw new Error('invalid recorded check status, exit code, or skip count');
  }
  return { id: check.id, status: check.status, exitCode: check.exitCode, testSkips: check.testSkips };
}

/**
 * Project the recorded gate data to a small JSON summary. Throws on invalid or
 * inconsistent evidence. File paths, commands, logs and free-text reasons are omitted.
 * @param {object} report Parsed stex.verification.run.v1 report.
 * @returns {object} Recorded revisions, check results and gate summary.
 */
export function summarize(report) {
  if (report?.format !== REPORT_FORMAT || !Array.isArray(report.checks) || !Array.isArray(report.contentChangedDuringRun)) {
    throw new Error(`expected a ${REPORT_FORMAT} report`);
  }
  const { gate } = report;
  if (!['suite', 'igor', 'all'].includes(gate?.scope) || typeof gate.custom !== 'boolean'
      || (gate.only !== null && !Array.isArray(gate.only))) throw new Error('invalid recorded gate selection');
  const igorPin = report.pins?.igorGitlink;
  if (igorPin !== null && !isCommit(igorPin)) throw new Error('invalid recorded Igor pin');
  const checks = report.checks.map(checkSummary);
  const counts = tally(checks);
  const driftCount = report.contentChangedDuringRun.length;
  const verdict = driftCount ? 'fail' : verdictOf(checks);
  if (report.verdict !== verdict || Object.keys(counts).some((status) => report.counts?.[status] !== counts[status])) {
    throw new Error('recorded verdict or counts disagree with the check results');
  }
  return {
    reportFormat: REPORT_FORMAT, verdict, scope: gate.scope, custom: gate.custom, selectedOnly: gate.only !== null,
    revisions: { suite: revision(report.repositories?.suite), igor: revision(report.repositories?.igor), igorPin },
    driftCount, counts, checks,
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    if (process.argv.length !== 3) throw new Error('usage: node scripts/verify/summarize-gates.mjs REPORT.json');
    process.stdout.write(`${JSON.stringify(summarize(readReport(process.argv[2])))}\n`);
  } catch (error) {
    // Parser and OS errors can quote report content or a private path.
    const reason = error instanceof SyntaxError || error.code || error instanceof TypeError ? 'cannot read a valid JSON report' : error.message;
    console.error(`summarize-gates: ${reason}`);
    process.exitCode = EXIT.usage;
  }
}
