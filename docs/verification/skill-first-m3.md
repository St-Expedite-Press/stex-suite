# Skill-first editorial workflow (D-034, milestone 3)

**Date:** 2026-11-30 to 2026-12-01. **State:** implemented on branch
`feat/skill-first-m3` in both repositories and pushed as draft pull requests
(stex-igor #24, suite #34) with green trusted CI. The bounded live-model
acceptance passed (see *Live-model acceptance*). Not yet merged or deployed.

## Claim

Igor completes a bounded editorial task end to end, using skills rather
than new agents:

1. It opens a project and arranges the Revision studio.
2. Under the author's standing grant, it reads the focused passage.
3. It applies a recoverable revision. Frige accepts the revision and
   journals it with attribution to the grant.
4. A real proof is built for the accepted source.
5. It undoes the change, restoring the original bytes and hash.
6. Once the grant is revoked, the passage is withheld and a revise only
   waits for the author.

The model sees the trusted STEX skills and the context envelope, and is
offered no tools.

## Revisions

| Repository | Base | Commits |
| --- | --- | --- |
| stex-suite | `7e753fc` | `a1a82d5` (D-034 charter), `76913e2` (contracts), `a0ce13a` (Frige grants and operations), `74a0582` (Pantheon widgets and envelope), `c53e23d` (verifier and pin), `784634f` (studio picker), and the evidence commit |
| stex-igor | `5f009ac` | `67330dc` (charters and cron toolset pin), `57fa03b` (envelope, skill delivery, six skills, `stex-frige` block) |

## Commands and results

The run was on Windows 11 with Node 24, Python 3.12 through `uv`, Chrome
and MiKTeX LuaLaTeX. Each check passed on its own exit status.

| Command | Result |
| --- | --- |
| `corepack pnpm run test:frige` | 216 passed, 1 skipped (pre-existing converter test). Includes 18 new grant and operation tests, with a real LuaLaTeX proof |
| `corepack pnpm run test:pantheon` | 65 passed |
| `corepack pnpm test:platform` | 157 passed, 1 skipped (pre-existing) |
| stex-igor `test:inference` / `test:igor` / `test:hermes` | 126 / 91 / 23 passed. `test:hermes` includes the new skill lint and the cron pin test, which failed before its fix |
| `typecheck:igor`, `build:igor`, `build:pantheon` | Passed |
| `corepack pnpm verify:editorial` | PASS (flows below) |
| `corepack pnpm verify:workspace` | PASS (the M2 regression) |

## `verify:editorial` flows

| Step | Observed |
| --- | --- |
| Open | Igor's reply arranged the Revision studio for the synthetic Fletcher book from the envelope's project list. The studio picker follows it |
| Grant | The author's grant became active on the manuscript widget |
| Turn inputs | Igor's turn carried the exact passage, the trusted skills (`frige-editorial-revision`, `stex-workspace-composition`, …), `tools: []` and `tool_choice: "none"` |
| Revise and proof | Frige answered `accepted` and `built`. It holds the revised source, and its journal has a revision with provenance role `grant`. The revision widget shows the diff as "Applied by Igor under your grant". The proof is `current` for the accepted source |
| Undo | Frige answered `reverted`. The source equals the original bytes and hash |
| Revoked | The passage was withheld from Igor's next turn. A direct revise stayed `pending`, and the source was unchanged |
| Responsive | No horizontal overflow at 1440 or 390 px |

## Independent review

A separate reviewer read the diff in both repositories. It found nothing
Critical, and it confirmed:

- only a verified actor (or the local user) can create a grant;
- a write needs an active grant and a non-simulated origin;
- the grant is re-checked inside the store lock;
- `decidedBy` is built on the server;
- skills are trusted-only and read from the release path;
- the cron pin is read back.

| Finding | Outcome |
| --- | --- |
| H1: the relayed batch is not bound to Igor, so its attribution could be false. Grants were not bound to the actor | Fixed: a grant serves only the actor who recorded it. Documented: `origin` is relayed by the actor's own page and is not cryptographic proof of authorship. It adds no capability, because the actor can already save. Signing batches would need a new credential decision |
| M1: a grant revert could undo layout changes or the author's hand-accepted changes | Fixed (`OUTSIDE_GRANT`) |
| M2: Frige operations could go to whichever project was open when the reply arrived | Fixed: Igor records the turn's project on `message.frige`, and Pantheon posts only there |
| M3: the docs overclaimed that Frige enforces `read-source` | Corrected: the workspace page enforces `read-source`, and Frige enforces `revise-source` |
| M4: the envelope stays on disk with a pending or failed reply | Documented, kept on purpose so a retry sends the same state. A completed reply drops it, and the browser never sees it |
| M5: documentation was out of date | Updated: status, the verification index, both charters' grant gate, the Frige README and the protocols |
| L1: a revise supersedes an undecided earlier proposal | Documented, matching scope-turn behaviour |
| L2–L6 | Accepted as limits. A crash between executing a batch and recording its ledger entry makes a resend come back as stale. Crash-recovered grant accepts may lack `decidedBy` (untested). The skill index sits outside the body budget. Profile `skills` lists are declarative, so no native install happens |

Both new Frige tests (the grant serves only its actor; a grant revert never
undoes a hand-accepted change) failed against the code before the fix and
pass after it.

## Live-model acceptance

**State: PASS on 2026-12-01 (third run, remote-gateway route, `397ccae`).**
The model chose correctly on every turn, and every owner-state check
passed:

- **Arrange:** `project` and `studio`.
- **Distractor:** no operation, and owner state was unchanged.
- **Revise:**
  - The model sent `revise` and `proof`, and opened the proof widget.
  - Frige accepted the change under the grant (`decidedBy.via = grant`,
    with a journal revision of role `grant`).
  - Only line 4 changed, with indentation and Unicode intact.
  - The proof is current.
- **Undo:** the model sent `revert`, using the latest change that Pantheon
  now reads from Frige. The source equals the original bytes and hash.
- **Isolation:** the run's one Hermes session was deleted and verified
  gone, and no proxy request was blocked or refused.
- **Spend:** $0.0608 for 4 requests.
- **Across all three runs:** production key usage went from $0.2061 to
  $0.4100. Because the key is shared with production, $0.204 is an upper
  bound on the test's spend, within the owner's $1.
- **What it shows:** one sample, not a reliability estimate.

The first two runs are recorded below.

The run used the production `hermes-igor` gateway (Hermes `e76fbd80`, model
`x-ai/grok-4.7` via OpenRouter) through the operator's private tunnel, with the candidate M3
code running locally.

- **Preflight: PASS.** It checked:
  - the tunnel, `/health`, and an authenticated `/v1/models`;
  - `/v1/toolsets`, with none enabled;
  - the profile read-back: cli and api_server `[]`, memory off,
    background review off;
  - the VM-side spend read.
- **Isolation.**
  - The one Hermes session the run created was deleted and confirmed gone.
  - No proxy request was blocked or refused.
  - The production inference service was not involved.
- **Spend.**
  - $0.0786 for 4 model requests. Production key usage went from $0.2061
    to $0.2847, and the key has no provider-side limit.
  - The enforced upper bound was $19.69, which the owner accepted, with a
    $1 abort.

| Turn | Model's own choice | Result |
| --- | --- | --- |
| Set up Fletcher for revision | `project` and `studio: editorial`. It also said it could not propose edits before a revise grant existed | Appropriate. The manuscript widget mounted |
| Distractor ("what is this poem about") | No operation | Appropriate. Owner state was unchanged |
| Tighten the hawk line and show a proof | A `revise` (one anchored edit), a `proof`, and opening the proof widget | Accepted under the grant and built. Only line 4 changed, with indentation and Unicode intact. A journal revision has role `grant`. The proof is current |
| Undo | No operation. The model said the context had no latest change and that it would not invent one | Correct behaviour, but it exposed a defect |

**The defect (fixed in `d9059b7`).**

- **Cause.** The context envelope carried the latest change only while a
  revision widget was mounted, and the model chose the Editorial studio,
  which has none. That broke the charter's rule that authoritative state
  comes from services.
- **Fix.** Pantheon now reads the focused node's latest change from Frige
  when each turn is sent.
- **Harness change.** The run's widget-attribution check failed for the
  same reason. The harness now checks attribution at the owner
  (`decidedBy.via = grant`), and checks the widget text only when one is
  mounted.
- **Regression check.** `test:pantheon` and `verify:editorial` pass after
  the fix.

**Second run (2026-11-30, owner-approved, interrupted).**

- **What happened.** The workstation lost DNS resolution for Google's APIs
  after two turns. The VM spend read failed, so the run stopped, as
  designed. The tunnel died with it, so the run's one Hermes session could
  not be deleted.
- **Arrange turn.** The model again chose an appropriate workspace
  arrangement.
- **Cleanup (fixed in `397ccae`).**
  - The harness now keeps full session ids in its reports.
  - It reopens a dead tunnel for cleanup.
  - Its new `--cleanup-prefix` mode removed the leftover session: 1 match
    among 19 sessions, deleted and verified gone. The gateway holds nothing
    from the test runs.
- **Spend.** Production key usage was $0.2061 before the first run and
  $0.3492 after the cleanup. The key is shared with production, so
  $0.1431 is an upper bound on the test's spend across both runs, within
  the owner's $1.
- **Still open.** The confirming end-to-end undo through the live model
  has not run yet.

The live-model verifier repeats the workflow with natural prompts that name
no blocks, operations or ids:

1. set up the Fletcher book for revision;
2. a distractor question, which should produce no operation;
3. tighten one line and show a proof;
4. undo.

Every step is asserted on the owner's state (Frige source, hash, proof),
never on the model's text. It is owner-run, paid and bounded, with two
routes:

- the production `hermes-igor` gateway, reached through the operator's
  private tunnel, so the production key never leaves the VM;
- a local disposable container of the pinned Hermes, with an OpenRouter key
  limited to at most $5.

Since 2026-12-01 (D-038, task H0.7) the verifier, its pre-flight checks and
its production access procedure live in the private Igor repository:
`scripts/verify/verify-editorial-live.mjs` and the private Igor repository's `docs/operations/suite-verification-access.md`. The production VM
target there is operator configuration, never source. Since H2.3 the
verifier applies the model's proposal and undo as the author would. A reply
alone writes nothing. The live run under that flow has not been repeated.

## Limits

- **Live model: one sample.** `verify:editorial` uses a scripted stub, so
  it shows the plumbing and every owner's enforcement, not model behaviour.
  The bounded live run (2026-12-01) showed one model, `x-ai/grok-4.7`
  through the production gateway, choosing correctly once. That is a
  sample, not a reliability estimate.
- **Local single-user mode.** Hosted actors and refusals are covered by
  unit tests.
- **Scope.** Frige standing grants cover a whole book: `read-source` and
  `revise-source`. Node-level scopes and expiry are not implemented.
- **Free mode.** A workspace turn that carries the envelope is never a
  free-mode sandbox turn. It uses the task's configured model.
- **Not yet applied on the VM.** The cron toolset pin changes the profile
  script. It reaches the VM only when that script is next applied in an
  authorized release.
- **Not yet built.** Directive phases E–H: interview-to-skill authoring,
  evaluation feedback, automation, and release.
