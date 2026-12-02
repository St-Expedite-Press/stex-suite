---
name: stex-gate-evidence
description: Summarize STEX gate reports and capture paired browser evidence for the signed-in Frige workflow. Use for check statuses, tested revisions, editorial receipts and proof PDF lineage.
---

# STEX gate evidence

Run the summary command from a Suite checkout that contains it.

```text
node scripts/verify/summarize-gates.mjs "<path to report.json>"
```

The tool requires Node and a local `stex.verification.run.v1` report from the gate runner. It reads that report only. Record the verdict, recorded Suite and Igor HEADs, and affected check IDs and exit statuses. Preserve `null` test skips as unknown. Check-level `skipped` or `unexecuted` means that check supplies no execution evidence. With nonzero `driftCount`, record that content changed during the run.

Exit 0 means the summary succeeded. Exit 2 means the input could not be read or its recorded evidence is inconsistent. For a failed check, use its owning verifier and the relevant portion of the original local log. Confirm report freshness with `node scripts/verify/run-gates.mjs --check "<path to report.json>"` in the tested checkout. Release claims still require the trusted CI evidence described in the [repository charter](../../../AGENTS.md).

## Paired browser evidence

Use clean Suite and Igor checkouts with Suite's pinned Node version, a built
Igor renderer, Chrome or Edge, LuaLaTeX, and `pdftotext`. Build Igor with
`corepack pnpm build:igor` from the Igor checkout, then run from Suite.

```text
node scripts/verify/verify-project-directory.mjs --igor-root "<Igor checkout>" --editorial-out "<artifact directory>"
```

The verifier creates its own users, credentials, book and services, and
records a scripted provider turn. Keep its `report.json` and browser-downloaded
`fletcher-proof.pdf` together. Cite both tested HEADs and the report's exact
revision ID and PDF digest. The paired browser report has its own format.
Use the canonical gate summary command only for reports from the gate runner.
