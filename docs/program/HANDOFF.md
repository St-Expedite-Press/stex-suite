# Program handoff

## Resume work

1. Read the [engineering charter](../../AGENTS.md) and the charter for the
   owning application.
2. Check [current product status](../STATUS.md), [program progress](PROGRESS.md)
   and the [integration ledger](INTEGRATION-LEDGER.md) before choosing a base.
3. Review [decisions](DECISIONS.md) and [risks](RISKS.md) for pending authority.
   The [baseline](../verification/program-baseline-2026-11-13.md) provides
   historical context for the program.

## Current work

**Since 2026-12-01 the repository is being reformed to the
Engineering Handbook, through its public digest, the [MVP specification](../product/mvp.md)
([D-038](DECISIONS.md#d-038--the-stex-engineering-handbook-is-the-target-plan)).**
Resume from the [handbook program](HANDBOOK-PROGRAM.md): its task graph,
open owner questions and handoff take precedence over the earlier
next-wave stages below. Those stages remain as history.

| As of 2026-12-07 | |
| --- | --- |
| Tested revisions | Suite `f5a9f9b` (H2.4 browser run), `30f0656` (Frige suite with R23) and `f7ec604` (platform suite and directory), on `program/handbook-mvp`. Igor `e8a5d4c` (`program/explicit-apply-skill`), `ddcc4c5` (`program/private-ops-move`) and the release candidate `173a101` (`program/release-candidate`, their merge), all from `37368dc` |
| Accepted | H0.1; H0.3 as the public MVP target (spec only); H2.3 for paths A1–A3 and B1–B2; H2.4 at `f5a9f9b` (locally verified, independently reviewed; scripted gateway with real LuaLaTeX); H1.1 at `53d7376` as the initial wire specification (runtime conformance open) |
| Implemented and tested locally, independent review passed, waiting for the owner | H1.2 first slice (`dea4ad8`, fixes `f7ec604`): the read-only Suite project directory. Round 1 ACCEPT WITH FIXES, round 2 ACCEPT |
| Backlog | H2.4 findings 4 and 6; H1.1 runtime conformance (BL-1 to BL-3 in the program) |
| In review | H0.7 (public and private split, local only). The suite would pin Igor `173a101`; the move is deferred to a release the owner authorizes |
| Current integration candidate | Suite implementation `89d2926` on `program/integration-delivery` and Igor `c1554db` on `program/h1-3-python-projects`. [Reconciliation, commands and evidence](../verification/integration-delivery.md). Being reconciled with the creation increment and the owner's house-style work on `program/reconcile` |
| Remaining gates | Live-model verification; the owner's acceptance of the H1.2 first slice; H2.5 (imports under Apply before the house-style branch merges); the H0.7 pin move and release proof |
| Merged | Suite PR 35: `program/handbook-mvp` into `main` as `1631740` (2026-12-02). CI was green on the pull request head `5693d33` (gate, and the full test job with private Igor verification) and green on `main` at `1631740`. Records PR 36 merged as `78657b6`. Not deployed; Igor pin unchanged |
| Released 2026-12-08 | Igor generation 35 (`cf04e1b`) and Pantheon generation 7 (`abaecc8`): suite PR 37 and stex-igor PR 25. Then design from Igor's workspace conversation: Igor generation 36 (`f7b437b`) and Pantheon generation 8 (`9a27b0c`), suite PR 39 and stex-igor PR 26. The suite pins `f7b437b` |
| Never without the owner | Push, merge, deploy, pin move, paid calls, touching `private/engineering-handbook` |
| Built, not pushed | H1.2 creation, idempotent by (actor, decision) (`POST /api/v1/directory/projects`): 33 tests, a mutation check, independent review ACCEPT after one round of fixes (`8b3109d`) |
| Reconciled, local | Suite and Igor `program/reconcile`: H1.2 creation, the H1.3–H2.1 line, the owner's house-style work with imports under Apply (H2.5), and book design by conversation (D-039). [Evidence](../verification/book-design-by-conversation.md) |
| Next integration dependency | Authorize an exact Frige decision/revision read and connect it through the mediated Knowledge phase before tool selection. Carry the scoped conversation into the approved Frige workspace. |

The next-wave program starts from the [reconciled baseline](../verification/next-wave-a-reconciliation.md)
and the [resource and knowledge model](../architecture/resource-model.md).
The earlier [persistent-workspaces plan](PERSISTENT-WORKSPACES.md) records
the A1, A2, S0, K0 and D2 implementation history. Igor generation 24 is
live. Suite PR 23 remains the candidate for Frige sessions and hosted actor
attribution. D-030 records the common-resource and knowledge design, with
activation and evidence gates in the architecture document.

| Next-wave stage | Current position |
| --- | --- |
| A — Reconciliation | Repository and VM baselines recorded. Igor shipped. Suite PR 23 awaits release authorization and hosted multi-user acceptance. Press remains an independent repository decision. |
| B — Architecture | Second Brain OS assessment, resource ownership, permission rules, and candidate envelopes recorded. D-029 remains the M3 migration gate. |
| C — Knowledge infrastructure | Frige original-byte identity and same-book duplicate advice form the first local slice. Passage indexing and permission-aware retrieval remain ahead. |
| D — Application integration | D-027 works in the existing session stores. Approved knowledge contributions and the full document library need the next knowledge contracts. |
| E — Interface | Current workflow and responsive evidence recorded. Coordinated navigation, mobile touch, and virtual keyboard work are future increments. |
| F — Second-brain connectivity | Proposed scoped connector boundary. One-way Obsidian acceptance comes before synchronization. |
| G — Application expansion | [Seaxneat assessment](../architecture/seaxneat.md) records the existing local vertical slice and isolation gate. Typography and preference extensions remain separate increments. |

The public source candidate is prepared for owner review. Its contents,
verification and publication gates are in the
[release preparation report](../verification/public-source-release.md).

The next-wave knowledge increment begins with original-byte identity in
Frige, followed by passage records and permission-aware retrieval. The
[work packages](PROGRESS.md#work-packages) preserve earlier editorial
milestones. Hosted follow-up checks and credential renewal are tracked in
the [risk register](RISKS.md) and private runbook.

Igor's approved-document tools have been active since Igor generation 20
([activation evidence](../verification/igor-document-runtime-activation.md)).
Generation 21 (stex-igor PR 11) restarts the document units on each release
and logs one outcome code per turn. Binary (PDF and DOCX) approval is the
next document increment.

If review was interrupted, resume from the original diff, verification
outputs and a self-contained review brief. For an older checkout, read the
[project directory migration](../archive/naming/project-directory-migration.md)
before starting the updated stack.

## Working boundaries

Stage named paths. Keep author files and ignored local state in place, and
use synthetic material in disposable directories. Press remains an
independent publishing and commercial boundary under [D-001](DECISIONS.md).
The baseline records the two Press repository identities separately. The
[developer guide](../DEVELOPER-GUIDE.md#integration-and-verification) owns
the current command list. Private Igor main triggers deployment and needs
separate release authorization.
