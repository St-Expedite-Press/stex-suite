# Program: reform the repository to the Engineering Handbook (D-038)

**State:** adopted by the owner on 2026-12-01
([D-038](DECISIONS.md#d-038--the-stex-engineering-handbook-is-the-target-plan)).

Local development on branches is authorized. Each of these needs the
owner's authorization for the named operation:

- pushes, pull requests and merges;
- deployment and VM inspection;
- paid calls;
- credential changes;
- production data migration;
- deletion of canonical material.

An automatic task loop may run only already-authorized local work.

- **Requirements:** the [MVP specification](../product/mvp.md) (`MVP-…` ids).
  The full handbook is private and kept locally (see the
  [charter](../../AGENTS.md#engineering-handbook-d-038)). Tasks cite it as
  "handbook Part N" only where the specification has no requirement id.
- **This file** holds the baseline, the integration path, the gap ledger,
  the task graph and the handoff. Evidence goes in `docs/verification/`.

## How to continue

Each session runs one increment of the charter's work loop.

1. **Orient.** Read the charter, this file and the specification sections
   the task cites. Check `git status` in both repositories, and preserve
   anything uncommitted.
2. **Pick a task.** Take the first `READY` task whose dependencies are
   `ACCEPTED`. If none is ready, report the blocking decision.
3. **Do the increment.** Make the smallest change with a check that can
   fail. Verify it narrowest first, update the owning documents, and get an
   independent review for meaningful changes.
4. **Record it.** Move the task's status here, note its commit, and add
   evidence under `docs/verification/`. Update the handoff.
5. **Stop when you must.** Stop and ask when the next step needs an
   authorization listed in D-038 or crosses a gate in the charter's table.

**Igor tasks** proceed from a committed Igor revision in a separate
worktree. Record its base SHA here. Run `git worktree list` first, and never
run `git submodule update` in a suite worktree. The owner's uncommitted
edits in the `stex-igor` submodule stay untouched. A task is `BLOCKED` on
them only when it needs what they contain.

Statuses: `BLOCKED`, `READY`, `ACTIVE`, `REVIEW`, `ACCEPTED`, `FAILED`.

## Baseline (2026-12-01)

| Repository | Branch | Base | Notes |
| --- | --- | --- | --- |
| stex-suite | `program/handbook-mvp` | `main` (`5ad5fc5`) | The clean line for this program. `private/engineering-handbook` (`8ecc382`) is kept locally only: it commits the full handbook and must never be pushed |
| stex-igor (main checkout) | detached at the suite pin | `37368dc` (same pin on `main` and on the house-style branch) | The owner's uncommitted edits in 33 files. They include the Igor half of D-036 (the `import` operation validator and upload outlines in `apps/igor/server/frige-operations.mjs` and `workspace-context.mjs`) and a D-035 tool budget in `inference.mjs`. Preserved, never touched |

## Integration path (the owner's question 4, audited 2026-12-01)

**H0.1 stands on its own.** Rebuilt on `main`, it needs nothing from
`feat/tools-import-house-style`:

- **Text:** applying the H0.1 diff to `main` conflicts only in
  `DECISIONS.md`, where D-038 was appended right after D-037.
- **Code:** H0.1 changes no code.
- **References:** its mentions of D-035–D-037 were wording, and are now
  removed.

The branch itself has two technical dependencies that decide the merge
order:

1. **Its Igor half is uncommitted.** The suite side of D-036 (the Frige
   `import` operation) needs Igor's validator to accept `import` and the
   context envelope's `attachments`. Today those exist only as the owner's
   uncommitted stex-igor edits. The branch cannot integrate end to end until
   they are committed in stex-igor and the suite pin moves.
2. **It adds two auto-apply paths** (A4 and A5 in the
   [H2.3 map](../verification/h2.3-apply-path-map.md)).

Either merge order works, with one consequence each:

- **Branch first:** H2.3 then covers A4 and A5 in the same change.
- **H2.3 first:** the branch must be brought under Apply before it merges.

**D-038 numbering:** D-038 sits after D-034 here. When the branch merges,
place its D-035–D-037 entries before D-038. That is a one-hunk conflict.

**Before any public push:** verify the pushed branch's entire history with
`git log --all-match -p` or `git rev-list` plus `git ls-tree` over every
commit. It must hold neither handbook file and no newly private material.
H0.7 (local, 2026-12-01) removed the VM, project, bucket and region
identifiers, the host paths and the access steps from the 7 files that
named them. The rollout ledger and the live verifier moved to the private
Igor repository (Igor `ddcc4c5`). Public entry URLs stay. **Earlier
commits still hold that text, and history is kept as decided.** A public
push therefore publishes it unless the owner decides otherwise. Eleven other
verification reports and the developer guide still mention IAP access or
host paths. They are outside H0.7's scope and listed for review.

## Gap ledger: target against the current tree

This is a first pass. Task H0.2 refines it into a per-path migration ledger.

| Area | Target (spec id) | Current state | Task |
| --- | --- | --- | --- |
| Docs index and MVP spec | `docs/README.md`, `docs/product/mvp.md` | Added | H0.3 |
| Development roles | Canonical roles in `docs/operations/`; thin `.claude/agents/` and `.codex/agents/` | `.codex/agents/` has explorer and reviewer only | H0.4 |
| Workspace and commands | `STEX.code-workspace` template, `.vscode/`, `doctor`, `bootstrap`, `up`, `down`, `check`, `verify mvp` | `scripts/dev/` prerequisite checks and `dev-alpha.mjs` | H0.5 |
| Wire contracts | Decision, association, retrieval, selection, job, receipt event | Specified with fixtures (H1.1, `53d7376`); no producer or consumer yet | H1.1 |
| Suite projects | MVP-13, MVP-14, project record | Directory on `main`: accessible list, exact resolve, choice on ambiguity. Creation idempotent by decision id on the branch. No sharing, studio links or consumer yet | H1.2 |
| Igor Python backend | MVP-100 | Igor and inference are Node | H1.3 |
| Picker landing | MVP-10–MVP-12 | `/home/` command center | H1.4 |
| Decisions and continuation | MVP-50–MVP-54, Job | None | H2.1, H2.2 |
| Explicit Apply | MVP-40–MVP-46 | Enforced at Frige's write boundary for A1–A3, B1–B2 (`ac8f96a`). Piece-history restore and the branch's import paths remain | H2.4, H2.5 |
| Knowledge retrieval | MVP-20–MVP-27 | Tool-free consultation | H3.x |
| Frige Python API | MVP-80–MVP-83, MVP-100, MVP-103 | Frige is Node | H4.x |
| Composition | MVP-90–MVP-93 | `stex.workspace.v1` without pin or bind | H4.3 |
| Graph loop | MVP-70–MVP-73 | Metadata-only journal and contributions | H5.x |
| Book vault | MVP-30–MVP-35, MVP-60–MVP-66 | `manuscript/` canonical; `protocol/vault` v0 | H6.x |
| Profiles | MVP-1 | Four profiles | H7.1 |

### H0.2 path migration ledger, current slice

| Source | Destination and owner | Active callers and compatibility | Verification and retirement |
| --- | --- | --- | --- |
| `backend/stex/platform/directory/` | `backend/stex/platform/projects/directory/`, Suite Projects | FastAPI startup and `backend/tests/test_project_directory.py` now import the new path. The existing project-summary API stays in `platform/projects/`. Directory routes and response contract are stable. | `d6961ef`, clean wheel, strict mypy, tests and OpenAPI comparison. The old private module had no supported callers. |
| Igor's signed-in Node API | `backend/stex_igor/`, Igor, for the opted-in directory consumer | Node authenticates the session and owns the existing conversations and P3 context. Its explicit directory reads relay to Python, which calls Suite. Unsetting the two Node settings removes the relay. | Paired lookup/recovery/rollback and 52 Python cases. The existing Node server remains until conversation and inference parity and release gates pass. [Evidence](../verification/integration-delivery.md) |

## Task graph

| Id | Task | Spec | Depends on | Status |
| --- | --- | --- | --- | --- |
| H0.1 | Handbook adopted (D-038), charter supersession table, this program. Rebuilt public-safe on `program/handbook-mvp` | — | — | ACCEPTED (owner, 2026-12-01, as the local planning baseline) |
| H0.2 | Per-path migration ledger for both repositories | — | H0.1 | READY |
| H0.3 | `docs/README.md` index and consolidated `docs/product/mvp.md`. Corrected twice after owner review: first staged cutover, proof lineage, Apply binding and recovery (`431e0f1`); then skills with Update now / Defer, the Knowledge interface, `httpx2`, the Apply status and the two recovery paths (`db7dbf9`). **Accepted as the public MVP target.** Spec acceptance says nothing about implementation or release status, which each task records separately | all | H0.1 | ACCEPTED (owner, 2026-12-01) |
| H0.4 | Canonical delegation roles; thin `.claude/agents/` and `.codex/agents/`; `test:instructions` covers both | — | H0.1 | READY |
| H0.5 | Workspace template, `.vscode/` tasks, `doctor` and `bootstrap`, synthetic `up` and `down` | MVP-104 | H0.1 | READY |
| H0.6 | Reconcile the Igor charter (two MVP profiles, Python, sibling checkout) | MVP-1, MVP-100 | H0.1. **Blocked:** `stex-igor/AGENTS.md` and `hermes/AGENTS.md` carry the owner's uncommitted edits | BLOCKED |
| H1.1 | Wire contracts: decision, association, retrieval, selection, job, receipt event, with fixtures. Suite `53d7376`: eight schemas under `protocol/{igor,hermes,knowledge}/` with synthetic fixtures, checked with their cross-record rules by `backend/tests/test_mvp_contracts.py`. Specified only: nothing produces or consumes them yet. Runtime conformance stays open (backlog BL-3) | §4, §6, §8 | H0.3 | ACCEPTED (owner, 2026-12-01, as the initial wire specification) |
| H1.2 | Suite projects: aliases, resource links, discovery and resolve, idempotent creation. **First slice** (`dea4ad8`, review fixes `f7ec604`): `stex.platform.project-directory.v1` lists the actor's accessible projects, resolves an exact name or approved alias, and returns a choice when several match or only partial matches exist; unknown and inaccessible are byte-identical. 30 tests over a synthetic seed, a real-server check, independent review round 1 ACCEPT WITH FIXES and round 2 ACCEPT ([evidence](../verification/h1.2-suite-projects.md)). On `main` since PR 35. **Second increment:** creation idempotent by (actor, decision) (private, no links; 33 tests, three mutations caught; independent review round 1 ACCEPT WITH FIXES at `7615ea8`, fixed in `8b3109d`, round 2 ACCEPT), on the branch, not pushed. Next: Igor's admission with H1.3; sharing and studio links later | MVP-13, MVP-14 | H1.1 (accepted) | IN PROGRESS (first slice waiting for the owner; creation in review) |
| H1.3 | Python Igor backend scaffold and real Suite directory consumer from `37368dc`. Authenticated Node bridge, dedicated credentials, response validation, outage and rollback verified. [Evidence](../verification/integration-delivery.md) | MVP-100 | H1.1 (accepted), H1.2 first slice | REVIEW (local directory slice) |
| H1.4 | Opt-in picker with projects, recent conversations and primary New conversation. Existing command center reachable, splash checked on desktop and mobile. [Evidence](../verification/integration-delivery.md) | MVP-10, MVP-94 | H1.2 | REVIEW (local picker) |
| H2.1 | Durable association, decisions and continuation. The opt-in project-start slice stores a stable Suite book binding in Igor and rechecks access on continuation and turn dispatch. [Evidence](../verification/integration-delivery.md) | MVP-50, MVP-51, Job | H1.3 | REVIEW (project start and continuation). Decision and job loop open |
| H2.2 | Decision cards, active project, switch control | MVP-50–MVP-53 | H2.1, H1.4 | BLOCKED |
| H2.3 | Explicit Apply for A1–A3 and B1–B2. Suite `ac8f96a`, `bc050cc`, `7d6f6e1` and `84355db`; Igor skills `e8a5d4c`. Two independent review rounds (ACCEPT WITH FIXES, then ACCEPT). The browser run used a scripted gateway with real LuaLaTeX ([evidence](../verification/h2.3-apply-path-map.md#independent-review-round-2-2026-12-01)). Live-model verification is open. The Igor pin does not move | MVP-40–MVP-46 | — | ACCEPTED (owner, 2026-12-01, A1–A3 and B1–B2 only) |
| H2.4 | Piece-history restore as an explicit, revision-bound Apply, with a receipt, idempotent retry and Historical proofs. Suite `7ccdd5b`, tested at `b488a51`. R14 and R17–R19 fail before; R15 and R16 are coverage. The browser run used a scripted gateway with real LuaLaTeX ([evidence](../verification/h2.4-history-restore.md)). Independent review: round 1 ACCEPT WITH FIXES, fixed in `f5a9f9b` (R20 fails before; R21 and R22 are coverage), and round 2 ACCEPT. Two items stay open: a safe `STALE_SOURCE` on one retry path (Low) and operation-id uniqueness (Info). Browser run re-passed at `f5a9f9b` | MVP-45 | H2.3 | ACCEPTED (owner, 2026-12-01, at `f5a9f9b`; findings 4 and 6 in the backlog) |
| H2.5 | House-style branch: imports A4 and A5 under staged review and Apply (R5, R6), paired with Igor. Reconciled on `program/reconcile` (suite `606682c`, Igor `ae716e9` merged with `22565da`): every import is a pending contract and the author's Apply binds to its plan digest ([evidence](../verification/book-design-by-conversation.md)) | MVP-40 | H2.3 | REVIEW (local; the owner handed off the Igor edits on 2026-12-07) |
| H0.7 | Public and private split, with the direction approved by the owner (local only). The rollout ledger and live verifier are in private stex-igor (Igor `ddcc4c5`). Public reports keep verdicts and pointers. The suite launcher `scripts/verify/editorial-live.mjs` (`b488a51`) refuses with fix steps on a public checkout, and the paired invocation was proven with Igor `ddcc4c5` (dry run, no network). History kept. **Release candidate (not pinned):** Igor `173a101` (`program/release-candidate`), a merge of `e8a5d4c` and `ddcc4c5` from `37368dc`, is the commit the suite would pin. Against that exact pair: Igor tests 248 pass (2 skipped); the paired dry run refuses with fix steps without VM settings and exits 0 with placeholder settings; a public checkout without the private module refuses with fix steps; `test:stex-igor-sync` passes. The paid live verifier was not run. **2026-12-08:** the suite pins Igor `a372eb2` (the reconcile line, which contains `173a101`); against that exact pair the paired dry run refuses without VM settings (exit 2), plans with placeholders (exit 0, no network) and a public checkout refuses with fix steps (exit 2). **Gate before release (met):** the owner authorizes the pin move to `173a101`, then the paired invocation is re-proven at that pin | — | The owner's release decision and the pin move | RELEASING (owner, 2026-12-08: the coordinated release) |
| H3.1 | Suite graph reads: discover, search, traverse, resolve | MVP-21, MVP-73 | H1.2 | BLOCKED |
| H3.2 | Mediated Knowledge retrieval; trace of retrieval before selection. The signed-in editorial slice resolves a private Frige decision and exact revision before a conversation turn. The general graph retrieval path still depends on H3.1. [Evidence](../verification/signed-in-editorial.md) | MVP-20–MVP-26 | H3.1, H1.3 | PARTIAL (local) |
| H3.3 | Deterministic Frige tooling selector | MVP-27 | H3.2 | BLOCKED |
| H4.1 | `backend/stex/frige/`: reads, revise, undo, receipts, with Node parity | MVP-43, MVP-100 | H1.1, H2.3 (accepted) | BLOCKED |
| H4.2 | Proof runner bound to the exact revision | MVP-61, MVP-103 | H4.1 | BLOCKED |
| H4.3 | Conversation-bound composition: pin, bind, atomic batches. A local slice opens the existing Frige workstation under the verified Igor book binding. Saved workspace binding and atomic composition remain open. [Evidence](../verification/signed-in-editorial.md) | MVP-90, MVP-91 | H1.1 | PARTIAL (local) |
| H5.1 | Decision and receipt ingestion, outbox, replay | MVP-70, MVP-71 | H2.1, H4.1 | BLOCKED |
| H5.2 | Withdrawal, erasure, restore checks | MVP-72 | H5.1 | BLOCKED |
| H6.1 | Frige vault adapter on a fixture vault: intents, atomic replace, recovery | MVP-31–MVP-34, MVP-80–MVP-82 | H4.1 | BLOCKED |
| H6.2 | Conflicts, proof branches, comparison, save to vault | MVP-60–MVP-66 | H6.1, H4.2 | BLOCKED |
| H6.3 | Per-book cutover dry run, with the owner's approval per real book | MVP-35 | H6.2 | BLOCKED |
| H7.1 | Two-profile cutover after parity and isolation checks; Master stays deferred | MVP-1 | H3.3 | BLOCKED |
| H8.1 | Move and delete manifest; retire superseded Node routes and documents | — | H4–H7 | BLOCKED |
| H9 | Staging, restore rehearsal, Python cutover (needs the owner's authorization) | §12 | H1–H8 | BLOCKED |

## Backlog

| Id | Item | From |
| --- | --- | --- |
| BL-1 | A restore retry after a write that never reached disk can be `STALE_SOURCE` even with no intervening save. Safe (nothing is written); the author reviews again | H2.4 review finding 4 |
| BL-2 | Journal validation does not enforce unique operation ids per piece | H2.4 review finding 6 |
| BL-4 | The workspace store writes like the project store but without the read lock or the replace retry, so on Windows a concurrent read can make a save fail | H1.2 creation review finding 1 |
| BL-3 | H1.1 runtime conformance. When the first producer and consumer are wired, verify two boundaries. (a) Authority comes only from the authenticated context, while durable records (`job.v1`, `event.v1`, a decision's `selection`) keep the verified actor reference for receipts and audit. (b) Manuscript excerpts reach an authorized turn where the workflow needs them, through the owner's hydration of `selection.v1` `contextSelectors` and Knowledge's resolve call, while durable job and ingestion records carry references and digests only. As specified, no H1.1 schema or test blocks either. If wiring shows one does, change the contract and its fixtures together | H1.1 acceptance |

## Open questions for the owner

1. **H0.7:** the pin stays at `37368dc` until the owner authorizes a
   coordinated release. The candidate is Igor `173a101`. At release,
   re-run the public fallback and the private dry run against the exact
   pinned pair; the paid live-model run stays open.
2. **Merge order (decided 2026-12-01):** H2.3 lands on the clean line first.
   `feat/tools-import-house-style` stays unmerged until A4 and A5 use the
   same staged review and Apply, with the matching Igor changes committed
   and tested as a pair (H2.5).

## Handoff

- **2026-12-01:** the owner accepted H0.1 as the local planning baseline.
  It was rebuilt public-safe on `program/handbook-mvp`, with the full
  handbook kept local and excluded. H0.3 is drafted for review. The H2.3 map
  is delivered with its regression-test plan, and no behavior has changed.
  Nothing has been pushed.
- **2026-12-01, H2.3:** implemented locally after the owner approved the
  scope. The H0.3 specification was corrected and stays in review. The H0.7
  public-reference proposal is prepared, and no files changed. Verification
  used a disposable worktree, `stex-wt/h2-3-apply`, whose Igor is a linked
  worktree on `program/explicit-apply-skill` from `37368dc`. The owner's
  uncommitted Igor edits and the private handbook branch are untouched.
- **2026-12-01 (continued):**
  - The owner accepted H2.3 for A1–A3 and B1–B2.
  - H0.3 is amended (`db7dbf9`).
  - H2.4 is implemented (`7ccdd5b`).
  - The H0.7 launcher is in (`b488a51`), and the paired invocation was
    proven with Igor `ddcc4c5`.
  - Tested revisions: suite `b488a51`, Igor `e8a5d4c` (skills) and
    `ddcc4c5` (private operations).
  - The owner's uncommitted Igor edits and `private/engineering-handbook`
    (`8ecc382`) are untouched.
- **2026-12-01, review and contracts:**
  - The owner accepted H0.3 as the public MVP target (spec only;
    `18c62bd`).
  - H2.4's independent review: round 1 ACCEPT WITH FIXES at `b488a51`,
    fixed in `f5a9f9b`; round 2 ACCEPT. `5e72fe6` was confirmed
    records-only. The browser run re-passed at `f5a9f9b` (scripted gateway
    with real LuaLaTeX). H2.4 is implemented and tested locally, and waits
    for the owner's acceptance.
  - H1.1 is specified (`53d7376`), in a file scope separate from the
    review fixes.
  - The H0.7 candidate is Igor `173a101`, proven against the exact pair
    and not pinned. The suite still pins `37368dc`.
  - Tested revisions: suite `f5a9f9b` (browser) and `53d7376` (suites);
    Igor `e8a5d4c`, `ddcc4c5` and the candidate `173a101`.
  - The owner's uncommitted Igor edits and `private/engineering-handbook`
    are untouched.
- **2026-12-01, H1.2 first slice:**
  - The owner accepted H2.4 at `f5a9f9b` and H1.1 at `53d7376` as the
    initial wire specification (`30f0656`, with R23 and the backlog).
  - H1.2's first slice is `dea4ad8`, with review fixes in `f7ec604`:
    a read-only Suite project directory over a synthetic seed. Independent
    review: round 1 ACCEPT WITH FIXES, round 2 ACCEPT.
  - Igor's server-to-server admission to the directory is undecided. The
    H1.3 consumer needs it in hosted mode; local mode works today.
  - H0.7: the candidate stays Igor `173a101`, and the suite pin stays
    `37368dc`.
- **2026-12-02, checkpoint merged:**
  - The owner authorized pushing and merging this checkpoint. Before the
    push, a scan of every line the 20 commits added found no handbook file
    and no new deployment detail.
  - Suite PR 35 merged `program/handbook-mvp` (`5693d33`) into `main` as
    `1631740`, with a merge commit that keeps the history. CI was green on the pull request head `5693d33` (gate, and the full test job with private Igor verification) and green on `main` at `1631740`.
  - Not deployed. The Igor pin stays `37368dc`. The Igor branches
    (`e8a5d4c`, `ddcc4c5`, candidate `173a101`) stay local.
- **2026-12-07, records merged and creation built:**
  - Suite PR 36 (records only) merged as `78657b6` after green CI. Local
    `main` is at `78657b6`.
  - H1.2 creation, idempotent by decision id, was built on the branch and
    is not pushed. It persists through the workspace store's atomic JSON
    pattern, adding no database. The backend charter's PostgreSQL note and
    the handbook's SQLite proposal still need a decision.
- **2026-12-07, reconciliation and book design by conversation:**
  - The owner handed off the uncommitted Igor edits ("reconcile them all
    to the new changes"). They are preserved unmodified as
    `owner/house-style-wip` (`ae716e9`) and merged on Igor
    `program/reconcile`; the owner's checkout is untouched.
  - Suite `program/reconcile` merges H1.2 creation, the parallel
    H1.3–H2.1 line and the owner's house-style branch, with imports under
    Apply (H2.5).
  - Book design by conversation (D-039): book conversations read the book
    and propose the book's settings and composition, applied in the
    conversation. A layout-Apply defect on `main` was found and fixed.
  - `verify:editorial` passed on the reconciled tree (scripted gateway
    with real LuaLaTeX).
  - Flagged for the owner: the Hermes source pin in the handed-off edits.
- **Remaining gates:**
  - live-model verification of the workflow;
  - the owner's acceptance of H1.2's first slice and of creation;
  - the platform persistence decision (atomic JSON today; SQLite in the
    handbook; PostgreSQL in the backend charter);
  - H2.5 (imports A4 and A5 under Apply, paired with Igor, before the
    house-style branch merges);
  - the pin move and release proof for H0.7;
  - every push, merge, deployment and pin move needs the owner's
    authorization.
- **Integration sprint, 2026-12-02:** the [paired report](../verification/integration-delivery.md)
  records local H1.3 and H1.4 candidates, their verified bases and the first
  H0.2 path move. The H1.2 read-only slice has an authenticated consumer.
  Idempotent project creation and the remaining H0.2 and setup work stay open.
