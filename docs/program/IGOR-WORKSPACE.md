# Program: the Igor-directed composable workspace (D-033)

**State:** authorized by the owner on 2026-11-29 for local development on
branches ([D-033](DECISIONS.md#d-033--stex-becomes-an-igor-directed-composable-environment)).
Pushes, merges, deployment, paid calls, credential changes and production
data migration each still need the owner's authorization. The governing rules
are in the [root charter](../../AGENTS.md#the-igor-directed-destination-d-033).
This file holds the task graph and the handoff. Evidence goes in
`docs/verification/`.

## Baseline

| Repository | Branch | Base | Dirty state at start |
| --- | --- | --- | --- |
| stex-suite | `feat/igor-composable-workspace` | `4cf20a2` (`main`) | Clean |
| stex-igor | `feat/igor-composable-workspace` | `d56709a` (suite pin, generation 31) | Nested `runtime/hermes-agent` checked out at `e76fbd8`, but the pin is `8fc0374`. The owner's state, preserved |

## Current state (read in code, 2026-11-29)

- **Signed-in landing:** Pantheon `/home/` builds pages on the server
  (`apps/pantheon/src/pages.mjs`). Its "Ask Igor" box creates a conversation
  and navigates away to it.
- **Igor renderer:** composed full-page through `stex.igor.interface.v1`. It
  hard-codes `#root`, owns the window history and `document.title`, and
  cannot mount into a container without a private-renderer change.
- **Frige workstation:** `apps/pantheon/workspaces/frige/app.js` is one
  monolithic module whose state is keyed off `location.search`. It does have
  separable parts:
  - `proof-viewer.js` (`createProofViewer(root, …)`);
  - `thread.js`;
  - `history.js` (injected callbacks, fixed element ids);
  - `line-diff.js`.
- **Seaxneat:** one React `Workspace` component.
- **Projects:** `apps/pantheon/public/projects.js` reads the platform
  projects list, or each studio's `stex.projects.summary.v1` as a fallback.
- **Persistence:** Pantheon stores nothing, apart from one motion preference
  in browser storage. The platform API owns its own records. Engines own
  theirs.

## Design of the first vertical slice

1. **Contract:** `protocol/workspace/` (`stex.workspace.v1`) holds three
   things:
   - a workspace specification: project reference, widget instances, grid
     geometry, configuration, locks, focus and revision;
   - workspace operations: `open`, `close`, `move`, `focus`, `lock`,
     `unlock`, `reset`;
   - a widget registry with each widget's declared contract.
2. **Owner:** the platform API stores workspace records for each verified
   actor and project. It validates every operation against the schema, the
   registry, the grid bounds, locks and the base revision. Operations are
   idempotent by operation id. It keeps a bounded revision history with
   restore.
3. **Rendering:** a Pantheon workspace page renders the validated
   specification from registered widgets. No generated code is executed.
4. **Igor's command path** (settled by the M0.4 audit): the inference
   service parses one fenced `stex-workspace` block into the existing
   turn.v1 `proposal` event. Igor re-validates the block and stores it on the
   message. Pantheon's conversation widget submits it to the platform
   idempotently. No Hermes tool is involved. Igor's private renderer cannot
   yet mount into a container, so the slice's conversation widget is a
   Pantheon view over `stex.igor.conversations.v1`.

## Task graph

Statuses: `BLOCKED`, `READY`, `ACTIVE`, `REVIEW`, `ACCEPTED`, `FAILED`.

| Id | Task | Depends on | Owner role | Status |
| --- | --- | --- | --- | --- |
| M0.1 | Inspect both repositories; record baseline | — | coordinator | ACCEPTED |
| M0.2 | Reconcile both root charters; record D-033 (suite `5216013`, Igor `11493a6`) | M0.1 | coordinator | ACCEPTED |
| M0.3 | Frontend widget inventory | M0.1 | explorer | ACCEPTED |
| M0.4 | Igor turn and command-transport audit | M0.1 | explorer | ACCEPTED |
| M1.1 | `protocol/workspace/` v1 contract and widget registry (`e08dfcf`) | M0.2–M0.4 | coordinator | ACCEPTED |
| M2.1 | Platform workspace service, routes and tests (`7d84070`) | M1.1 | backend | ACCEPTED |
| M2.2 | Pantheon workspace page and grid renderer (`a580e34`) | M1.1 | frontend | ACCEPTED |
| M2.3 | Igor command path (reply → validated operation → grid) (Igor `add879d`, `5a8862b`, `74d366a`) | M1.1, M0.4 | Hermes integration | ACCEPTED |
| M2.4 | Verification: valid, invalid, unauthorized, repeated, interrupted and reload (`verify:workspace` PASS) | M2.1–M2.3 | coordinator | ACCEPTED |
| M3.A | Skill-first charters, D-034, native capability audit, inventory (suite `a1a82d5`, Igor `67330dc`) | M2 | coordinator | ACCEPTED |
| M3.B | Contracts: context envelope, Frige grant and operations, revision and proof widgets (`76913e2`) | M3.A | coordinator | ACCEPTED |
| M3.C | Frige standing grants and Igor's operations (`a0ce13a`, review fixes) | M3.B | backend | ACCEPTED |
| M3.D | Context envelope, trusted skill delivery, six M3 skills, `stex-frige` block (Igor `57fa03b`, review fixes) | M3.B | Hermes integration | ACCEPTED |
| M3.E | Revision and proof widgets, grant control, envelope assembly (`74a0582`, `784634f`, review fixes) | M3.B | frontend | ACCEPTED |
| M3.F | `verify:editorial` (M3-D acceptance) PASS (`c53e23d`) | M3.C–E | coordinator | ACCEPTED |
| M3.G | Interview-to-skill authoring, skill evaluation feedback, automation (directive phases E–G) | M3 | — | READY |
| M4 | Seaxneat widgets; several saved workspaces per project | M3 | — | BLOCKED |
| M5 | Knowledge retrieval; profile consolidation; editor-only Master | M2 | — | BLOCKED |
| M6 | Release readiness | M3–M5 | — | BLOCKED |

## Open questions for the owner

Answered on 2026-11-30 and recorded in
[D-033](DECISIONS.md#d-033--stex-becomes-an-igor-directed-composable-environment):
"NOUS" is Nous Research, the upstream Hermes author, and needs no agent.
Master is the editor-only profile.

## Handoff

- **Merged (2026-11-30):** both branches, with the owner's authorization.
  Igor generation 32 (`5f009ac`) is live on the VM. Hosted Pantheon is
  unchanged, and `/workspace/` and the platform API stay local-only.
- **Accepted:** milestones 0–2, after one independent review round with its
  findings fixed. See the evidence report.
- **M3 (2026-11-30, local on `feat/skill-first-m3`):** the skill-first
  architecture (D-034) and the first editorial skill workflow. These pass
  `verify:editorial` with a real proof. Nothing is pushed.
- **Next ready task:** interview-to-skill authoring (phase E). Also needed:
  a live-model check of the M3 skills, which needs a paid-call
  authorization.
- **Evidence:** [first-slice report](../verification/igor-workspace-m2.md).
