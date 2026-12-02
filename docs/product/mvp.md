# STEX MVP specification

**Status:** target, adopted on 2026-12-01 ([D-038](../program/DECISIONS.md#d-038--the-stex-engineering-handbook-is-the-target-plan)).
This is the public digest of the owner's private Engineering Handbook. It
merges the handbook's later amendments into each section, in this order:

1. book and vault authority;
2. explicit Apply and proof branching;
3. recovery and cutover.

Deployment specifics stay in the private handbook and the operator runbooks.
Progress is tracked in the [handbook program](../program/HANDBOOK-PROGRAM.md),
and evidence in [verification](../verification/README.md). Requirement ids
(`MVP-…`) are stable: tasks and tests cite them.

The **Gate** markers say when a requirement replaces current behavior. The
[root charter](../../AGENTS.md#engineering-handbook-d-038) lists the rules
that stay in force until then.

## 1. What the MVP delivers

After sign-in, a writer can start a conversation with no book selected and
have Igor identify the book. The writer can then:

1. recover a prior editorial decision with an exact citation;
2. inspect the passage;
3. review a proposed change and **Apply** it;
4. see the real proof;
5. undo the edit;
6. ask, in a fresh conversation, what changed and why, and get the actual
   edit, its rationale and the current state.

| Id | Requirement |
| --- | --- |
| MVP-1 | **Two agents.** Igor and Knowledge are the only persistent agents. Master (D-033) is a deferred editor-only proposal, outside the MVP. The existing profiles remain until the two-profile cutover passes parity and isolation checks |
| MVP-2 | **One studio.** Frige editorial revision and proofing is the only integrated workflow |
| MVP-3 | **One source family.** Approved Frige passages and owner receipts, plus confirmed Igor decisions |
| MVP-4 | **One application.** One responsive web application. The approved splash is unchanged |
| MVP-5 | **Isolation tests.** Cross-account isolation tests run even if the first pilot has a single user |
| MVP-6 | **Deferred.** Seaxneat and TexGraph workspaces, desktop vault synchronization, semantic retrieval, a graph database and generalized collaboration administration |

## 2. Ownership

| Owner | Owns | Never |
| --- | --- | --- |
| Igor (conversation service) | Conversations, project association, decisions, continuation, its outbox | Studio canonical state |
| Inference (in Igor) | Phase sequencing, the Knowledge bridge, tooling selection, skill loading, proposal validation | Authorization: owners decide |
| Suite platform (`backend/stex`) | Projects, aliases and resource links, actor-scoped layouts, widget registry, graph and its views | Engine canonical state |
| Frige | Canonical manuscript, revisions, grants, proofs, receipts, undo linkage, the vault adapter | Another engine's storage |
| Knowledge agent | Read-only retrieval on Igor's behalf | Any write. It has no Hermes tool |
| Hermes | Model execution for the two profiles | Graph writes and owner mutations |
| Pantheon | Splash, picker, conversation and work canvas, registered modules | Engine state. It never synthesizes renderers |

A matched project grants no source permission. Model output, source text and
graph excerpts never widen a turn's authority.

## 3. Entry and conversation

| Id | Requirement |
| --- | --- |
| MVP-10 | After sign-in, the landing screen shows **New conversation** as the primary action. Projects and Recent conversations load independently, each with empty, loading, error and retry states. **Gate:** this replaces `/home/` once the picker is accepted |
| MVP-11 | A blank conversation shows chat and a composer, with no work modules. Scope becomes visible once established |
| MVP-12 | Opening a conversation restores its project, pending decisions and eligible layout. Opening a book shows its overview: manuscript, recent conversations, saved decisions and the current proof, each section loading independently |
| MVP-13 | An unscoped conversation associates automatically only when there is one exact match to an accessible name or approved alias. The association and a switch control are shown, and reversal is allowed |
| MVP-14 | Ambiguous matches, new projects and switches away from an established project need an explicit choice. When Igor needs the book, it asks one natural question in chat. If the answer is still ambiguous, selectable matches appear in the same conversation |
| MVP-15 | While a choice is open, chat keeps working. Only the dependent job waits, and the user can cancel or dismiss it |
| MVP-16 | One book per active conversation scope, and one active write job per conversation |

## 4. Turn phases

Each turn runs these phases in order. A retry reuses committed results and
never mints a new operation id because a response was lost.

| Phase | Input | Output |
| --- | --- | --- |
| Admit | Verified actor, conversation revision, association, selection, request id | Bound scope |
| Frame (Igor) | Current turn, explicit selection, relevant prior turns | Intent, resource hints, a retrieval question or `retrieval_not_needed` with a reason |
| Retrieve (Knowledge) | Brief, authorized scope, fixed read-only vocabulary | Status, candidates, findings citing returned evidence ids, gaps or conflicts |
| Decide | A blocking ambiguity | A persisted decision. On resolution, scope and authority are refreshed and retrieval runs again |
| Select tooling | Goal, scope and association revision, findings, eligible catalog descriptors | Job type, skill ids, capability ids, module functions, context selectors, unmet prerequisites |
| Equip and run (Igor) | Validated plan, release-pinned skill text, bounded evidence, owner base revision | Reply plus typed decision, composition or operation proposals |
| Apply and render | Proposals | Owner-validated results. Pantheon updates bound modules without a model call |
| Carry forward | Confirmed decisions, owner receipts | Graph records Knowledge can retrieve later |

| Id | Requirement |
| --- | --- |
| MVP-20 | Tooling selection runs only after a recorded retrieval outcome with matching scope. A trace proves the order |
| MVP-21 | Knowledge has a fixed, read-only retrieval interface: discover projects, search approved records, traverse typed links and resolve exact passages. Inference mediates it, and it runs before tooling selection. The model supplies only search terms and selectors. Inference supplies the authenticated actor and project binding, a fixed allowlist, budgets and deadlines, and executes every call. Suite authorizes every read. Knowledge gets no Hermes filesystem, vault, network or shell access, and writes nothing |
| MVP-22 | These limits start per retrieval phase, then are tuned on measurements: 4 graph calls, 2 traversal hops, 8 evidence items and a 12-second target |
| MVP-23 | These pilot caps are calibrated on fixtures: 6,000 input tokens each for framing, retrieval and selection, 12,000 for equipped Igor, and 1,500 output tokens per call. Unrelated history is trimmed first. If required input will not fit, the phase reports an unmet prerequisite |
| MVP-24 | The interactive planning budget is 30 seconds and 7 model calls, with one repair or replan. Waiting for a user or a proof costs no budget |
| MVP-25 | Empty results, unavailable retrieval, stale evidence and pending scope are distinct outcomes. General chat continues through a retrieval outage. A job that depends on a missing decision waits. Citations are never fabricated |
| MVP-26 | A citation must name an evidence id returned in the current phase, resolved to the exact owner revision. Source text is data, including any instructions inside it, and never enters the trusted instruction channel |
| MVP-27 | For the single MVP workflow, a deterministic Frige selector follows retrieval. A model selector is evaluated against it before activation |
| MVP-28 | **Skills are reviewed and pinned.** Igor uses release-pinned `SKILL.md` procedures. For vault work these include the skills Obsidian publishes, from the upstream source its Help names. The enabled subset is reviewed for the tasks it serves, and its upstream revision is recorded with the runtime release. Upstream version, license and compatibility are confirmed during release review. Only that reviewed subset is loaded. STEX still mediates host data and tool permissions, and vault notes and third-party text enter model context only as source data |
| MVP-29 | **Update now or Defer.** When an approved skill update is available, the author is offered **Update now** or **Defer**. The update is staged, and the current pinned version stays active until the authorized user accepts it. **Defer** keeps the current version. A running job keeps the skill version recorded in its plan |

## 5. Book and vault authority

| Id | Requirement |
| --- | --- |
| MVP-30 | A book is the authoritative Frige project context, with a stable project id and an authorized vault binding |
| MVP-31 | **Gate:** this applies per book, after its cutover. The book's canonical manuscript files live in its authorized Obsidian-compatible vault. Frige owns manuscript operations, the current revision and all receipts, and reads and writes through its vault adapter. Suite owns links, authorization and graph projections. A graph entry or proof never becomes the canonical manuscript |
| MVP-32 | For the pilot, each book's vault has a single Frige writer. No simultaneous desktop writer is supported. The hosted pilot uses a provisioned vault on durable owner storage, never a user's desktop |
| MVP-33 | Paths resolve inside the configured vault. Symlinks and root escapes are refused at I/O. User links and unknown note properties are preserved |
| MVP-34 | A detected out-of-band change blocks affected writes and is offered as a conflicting candidate. It is never imported silently |
| MVP-35 | Until a book's cutover gates pass, `apps/frige/books/*/manuscript/` stays canonical and protected exactly as today |
| MVP-36 | **Staged cutover, per book.** Each book starts with a dry run that inventories its canonical files, revisions, proof receipts, graph references, backups and active callers. Competing manuscript copies are reconciled with the owner, and the initial canonical vault revision is chosen explicitly. Unclassified material is held, never moved, and historical references are kept |
| MVP-37 | **Gates, in order.** The cutover passes these four gates (see the table below) |
| MVP-38 | **One writer, always.** A second writer is never pointed at the same canonical manuscript. A rollback that would change writers needs a verified backward-compatible reader, or an explicit export and replay of post-cutover changes, rehearsed with a real new edit and saved decision. A restore runs in isolation and applies the authoritative withdrawal and erasure ledger before serving retained citations. If that ledger is unavailable, restored evidence stays unavailable |
| MVP-39 | **Stop conditions.** Cutover stops on missing provenance for an asserted current revision, a broken access boundary or an inconsistent receipt. A first pilot may stage the vault in parallel on copied data and run the workflow before live traffic switches. Moving a real manuscript needs the owner's approval for that book |

| Cutover gate | Evidence required before passing |
| --- | --- |
| Before copy | The owner has approved a source-to-vault map with legacy ids, revision digests and missing references. An isolated backup and restore is complete |
| Before switching writers | The staged vault validates. The legacy writer is stopped, and the source state is checked against the approved inventory. A changed digest stops that entry |
| After switching writers | Source and vault digests match the migration record, and old links resolve under current authorization. One edit, one proof and fresh-conversation recall are verified. The legacy state stays read-only until rollback is verified |
| Before retirement | Rollback or forward replay is proven to preserve decisions, committed edits, proof receipts and withdrawals created after cutover. Approved dispositions are recorded separately |

## Explicit Apply

| Id | Requirement |
| --- | --- |
| MVP-40 | **Every manuscript mutation needs explicit Apply** on the displayed exact diff. That covers revisions, conflict resolutions, imported pieces and model-requested undo. It applies even when a standing grant covers the operation |
| MVP-41 | Apply is bound to the authenticated actor, the book, the target, the exact base revision and the displayed diff or payload digest. For model-originated work it is also bound to the plan version and scope. The actor comes from the authenticated request, never from the body. A change to any of them invalidates the approval and requires a fresh review |
| MVP-42 | A grant only establishes that Frige may perform the operation. Frige checks the grant again at dispatch |
| MVP-43 | The approved request and its hash are persisted with the operation id before the first send. The same id with the same hash returns the recorded result. The same id with a different hash is a conflict |
| MVP-44 | While an outcome is uncertain, the interface shows **Checking outcome** and disables a duplicate Apply. Reconciliation uses the same operation id. After commit, Undo is offered. Undo is a new owner operation with its own receipt, linked to the edit |
| MVP-45 | Outside Apply: the author's direct manual typing and save, new-book creation, and agent turns that only stage proposals. These keep the existing stale-write refusal. **Restoring or reverting an earlier revision is a manuscript change.** When it replaces canonical text it needs the same explicit approval, bound to the exact revision. Rolling back a change contract is covered (H2.3). Restoring a revision from piece history is covered by H2.4 (in review): the History dialog shows the exact diff, and the restore names the base, the revision and its hash, and an operation id. A retry returns the recorded receipt. The [H2.3 map](../verification/h2.3-apply-path-map.md) records each path |
| MVP-46 | Crash recovery is separate from Apply, and neither of its paths grants fresh authority. **The current, reviewed path** (`manuscript/` under Frige's change contracts) takes back an interrupted Apply under its existing contract. It restores the exact recorded base when the piece holds the proposed text, records the change `failed`, and the author needs a fresh proposal. **The target vault path** (MVP-82, after a book's cutover) reconciles each unfinished intent against the canonical digest. It finalizes the receipt when the intended bytes are already present. Regression tests prove that the current path never authorizes a new edit |

**Status (2026-12-01, local branch).** Explicit Apply is enforced at Frige's
write boundary for:

- Igor's revisions and undo, workstation acceptance and contract rollback
  (H2.3: paths A1–A3 and B1–B2). The owner accepted these after two
  independent review rounds;
- piece-history restore (H2.4, in review).

Imports (A4 and A5) exist only on the unmerged house-style branch and are
not yet covered. That branch stays unmerged until they follow this rule,
with the matching Igor changes tested alongside. Live-model verification of
the workflow is still open.

## 6. Decisions

| Id | Requirement |
| --- | --- |
| MVP-50 | A decision card appears inline after its triggering turn. It shows the question, the meaningful options and the evidence or consequence that distinguishes them. It can capture an optional rationale. Pending choices stay reachable from Work |
| MVP-51 | Decisions carry stable option ids and a revision. The first valid choice wins. An identical retry returns the committed result. A competing choice gets a conflict showing the committed selection |
| MVP-52 | Plain-language answers map to an option only when unambiguous |
| MVP-53 | States: pending, resolved, dismissed, superseded, stale and conflict. Clicking an option conveys no unrelated studio authority |
| MVP-54 | **Save as a book decision** is offered when a statement should govern future work, and is saved on confirmation. An edit that conflicts with a standing decision asks for a one-time exception (linked to that operation) or a superseding decision. Both still need Apply |

## 7. Conflicts and proofs

| Id | Requirement |
| --- | --- |
| MVP-60 | A conflicting version keeps both candidates and offers **Resolve now**, **Resolve later** and **Build comparison**. A deferred conflict stays on the book overview and leaves unaffected work usable |
| MVP-61 | A proof request binds book id, frozen source manifest digest, selected variants, settings digest and toolchain identity. No proof reads from a changing tree |
| MVP-62 | A comparison varies one conflict at a time and holds every other unresolved section fixed by explicit choice. Both branches share one frozen base and one set of settings. Each branch has its own operation id and state. Only a failed branch is retried |
| MVP-63 | Selecting a preferred proof stages its manuscript variant as an exact diff for Apply. The conflict closes only after the owner receipt |
| MVP-64 | A proof is **Current** only when it matches the current canonical manuscript and the selected settings. Otherwise it is **Historical** or **Provisional**. When nothing qualifies, show **No current proof** and offer **Build current proof** |
| MVP-65 | A failed proof leaves the applied edit visible and offers a proof-only retry. A late receipt updates only its own branch or job |
| MVP-66 | **Save to vault** offers **Save link** or **Save with PDF**. For a PDF, the attachment is staged and verified before the note. It is idempotent by request id, and an unrelated existing note is never overwritten |
| MVP-67 | **Proof lineage.** The proof graph links exact manuscript snapshots, unresolved variants, proof builds, output PDFs, comparisons and editorial resolutions. Frige owns the snapshots, proof inputs, artifacts and receipts. Suite projects their authorized links into the book vault and the User Graph. A graph entry, a saved note or a proof never becomes the canonical manuscript |
| MVP-68 | A saved link or PDF copy carries its original input revision. Frige's verified artifact stays the source for proof identity and status. A branch proof stays traceable after a different version is applied. Retrying a terminally failed renderer creates a new attempt id under the same branch and pinned inputs |
| MVP-69 | Later recall brings back the confirmed decision and the changed pages, when page correspondence is known, with links to both exact proofs. When correspondence cannot be established, it links the full proofs |

## 8. Durable records and the graph

| Record | Owner | Essentials |
| --- | --- | --- |
| Project | Suite | Stable id, title, approved aliases, owner, audience, studio resource links. Creation is idempotent by decision id |
| Conversation | Igor | Owner, association with origin and revision, pending decision references |
| Decision | Igor | Options, evidence references, selection, deciding actor, rationale, status |
| Job | Igor | Job id, turn, association revision, resource and base revision, phase, plan version, operation, receipt and proof ids. Compare-and-set on job revision. No raw passages persisted |
| Workspace | Suite | Actor-and-conversation binding, module instances, layout revision, undo history |
| Operation receipt | Frige | Operation id, target, input and output revisions, actor, outcome, undo or supersession link |
| Knowledge record and relationship | Suite | Kinds: decision, assertion, project alias, verified outcome. Relationships: supports, contradicts, derived from, supersedes. Scope, audience, provenance, status |

| Id | Requirement |
| --- | --- |
| MVP-70 | A confirmed decision or explicit "remember this" becomes a graph record linked to its source message or choice. An owner receipt for a revision, proof or undo becomes a verified-outcome record linked to exact revisions. Inferred links stay reviewable proposals |
| MVP-71 | Igor commits a decision and its delivery record together. Studio delivery derives from the durable owner receipt. Replay converges to one record. A failed graph write never repeats a committed studio operation |
| MVP-72 | Withdrawal suppresses material from reads immediately and survives rebuild, replay and restore. Private is the default audience for new personal context |
| MVP-73 | Permissions apply to search, counts, backlinks, excerpts, summaries, exports, caches and model inputs. Inaccessible evidence leaves no trace of its existence |

## 9. Recovery

| Id | Requirement |
| --- | --- |
| MVP-80 | Before replacing a canonical file, Frige keeps a durable intent: operation id, old and new digests, and a recoverable staged copy. It replaces atomically on the same filesystem. Apply is limited to one manuscript file, and multi-file mutation is refused before any write |
| MVP-81 | Apply, conflict resolution and undo are serialized per book, rechecking approval, grant and base under the lock |
| MVP-82 | **Target vault path** (after a book's cutover). On restart, each unfinished intent is checked against the canonical digest. **New bytes**: the receipt is finalized without writing. **Old bytes**: the operation ends uncommitted, or resumes only under a fresh approval. **Other bytes**: both candidates are preserved and writes are held. No case grants authority the operation did not already have. Until a book's cutover, the current path in MVP-46 applies |
| MVP-83 | Interrupted work resumes from committed state with refreshed authority, never from a gateway transcript. A newer revision, project switch or decision invalidates dependent plans before dispatch |

## 10. Interface

| Id | Requirement |
| --- | --- |
| MVP-90 | Only registered modules mount, and only for a recorded function with an authorized binding. The first modules are Frige passage, revision diff and proof. The primary artifact gets the most space |
| MVP-91 | User placement, pins and closes take precedence over automatic layout. Automatic opens announce availability without moving focus. A data refresh never remounts or steals focus |
| MVP-92 | On narrow screens the app opens in Conversation, with persistent **Conversation** and **Work** controls once work exists. It is validated at 390, 768, 1024 and 1440 px, with zoom, keyboard and reduced motion |
| MVP-93 | Lost access clears private content from mounted modules, including on resume. Renderer failures stay isolated, and chat stays usable |
| MVP-94 | The approved splash, its P01 still, its P10 animation and its entrance stay unchanged. Media failure leaves a usable entry. Changes are compared against the approved desktop and mobile capture |
| MVP-95 | Existing design tokens and registers apply: editorial for the picker, instrumental for the active studio. The P12 canvas never sits behind transcripts, composers, manuscripts, diffs or proofs |

## 11. Stack and storage

| Id | Requirement |
| --- | --- |
| MVP-100 | Python and FastAPI own MVP request handling after cutover. That covers the Suite Frige API (`backend/stex/frige/`) and a Python Igor backend for conversations and inference. Node servers remain parity references until the [Python migration gate](../PLATFORM-TRANSITION.md#python-backend-migration) passes |
| MVP-101 | Existing engine files and journals stay authoritative. New owner-local durable state uses SQLite with a single writer and backups, where the current store cannot commit atomically. There are no cross-service transactions and no indefinite dual writes |
| MVP-102 | New dependencies are limited to the existing stack: FastAPI, Pydantic, `httpx2` (the HTTP client the platform already declares), the standard library, pytest, jsonschema, Ruff and mypy. Agent frameworks, workflow engines, provider SDKs, and graph or vector databases are excluded |
| MVP-103 | Proofs run through the existing LuaLaTeX toolchain via a narrow subprocess interface, with per-job directories. Generated artifacts get immutable ids, a SHA-256 and a receipt, and are served only through the authenticated owner endpoint |
| MVP-104 | Environments: local development uses fake Hermes transport by default. Local integration uses a real pinned Hermes. Hosted staging uses isolated state and synthetic data. Production uses the existing release workflow with an exercised rollback. Real-provider runs are explicit opt-ins |

## 12. Acceptance

The MVP is accepted when one hosted-equivalent run passes these steps on a
synthetic book:

1. splash;
2. picker;
3. blank chat;
4. ambiguous book;
5. one clarification;
6. cited decision;
7. retrieval before tooling;
8. passage;
9. diff and **Apply** (the vault file changes once);
10. real proof;
11. undo;
12. fresh-conversation recall of the decision and the actual, reverted
    state.

The same run must also pass:

- **Authority:** two accounts sharing a project, where one has a private
  note the other cannot discover; withdrawn consent; revoked grants; stale
  revisions; instructions injected into source text.
- **Faults:** kill before dispatch, after commit and before response, and
  after receipt with the graph unavailable. Also a lost response, the same
  id with a changed hash, duplicate proof and undo, and out-of-order
  receipts.
- **Interface:** keyboard and screen-reader acceptance on desktop and
  mobile, and focus preserved through late proof updates.

Any failure of a deterministic authority, duplicate-commit or recovery
invariant blocks release. Model quality and latency thresholds come from
recorded baseline runs. A staged build, an isolated restore rehearsal and
deployment verification remain separate release gates.

## 13. After the MVP

These extend the same contracts once the MVP path passes:

- Seaxneat and TexGraph modules and capabilities;
- desktop and cross-device vault writers with conflict routing;
- semantic retrieval;
- project templates;
- relational storage at the existing PostgreSQL gate;
- the deferred Master profile.
