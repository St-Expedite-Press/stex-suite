---
name: stex-gate-evidence
description: Summarize an existing STEX gate report for verification evidence and review. Use when a canonical report.json already exists and check statuses or exact tested revisions are needed.
---

# STEX gate evidence

Run the summary command from a Suite checkout that contains it.

```text
node scripts/verify/summarize-gates.mjs "<path to report.json>"
```

The tool requires Node and a local `stex.verification.run.v1` report from the gate runner. It reads that report only. Record the verdict, recorded Suite and Igor HEADs, and affected check IDs and exit statuses. Preserve `null` test skips as unknown. Check-level `skipped` or `unexecuted` means that check supplies no execution evidence. With nonzero `driftCount`, record that content changed during the run.

Exit 0 means the summary succeeded. Exit 2 means the input could not be read or its recorded evidence is inconsistent. For a failed check, use its owning verifier and the relevant portion of the original local log. Confirm report freshness with `node scripts/verify/run-gates.mjs --check "<path to report.json>"` in the tested checkout. Release claims still require the trusted CI evidence described in the [repository charter](../../../AGENTS.md).
