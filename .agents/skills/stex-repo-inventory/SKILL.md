---
name: stex-repo-inventory
description: Capture the paired Suite and Igor Git checkpoint for STEX orientation, worktree planning, or a discrepancy after integration. Use explicit local Git roots.
---

# STEX repository inventory

Run the inventory command from a Suite checkout that contains it.

```text
node scripts/dev/repo-inventory.mjs --suite "<Suite worktree root>" --igor "<Igor worktree root>"
```

Use the actual Git roots. Igor may be a sibling checkout or an initialized submodule. The tool requires local Git and Node on PATH. It reads HEAD, the committed Igor gitlink, local `main` ancestry, and Git status summaries for registered worktrees. It ignores inherited Git overrides and disables configured clean filters. Status can conservatively report a filtered file as changed when its cached stat differs. Worktree counts exclude nested submodule edits, and `changedEntries` counts Git porcelain entries, including collapsed untracked directories.

Record the two HEADs, the Igor pin, and any dirty or `unavailable` worktrees in the integration evidence. A detached branch is `null`. A missing status is unknown, and a shallow or missing commit can leave the relationship `unknown`. Use a narrowly scoped local Git query if more detail is needed. Check the remote PR separately if the task requires a landed revision. Follow the [repository charter](../../../AGENTS.md) before worktree changes.
