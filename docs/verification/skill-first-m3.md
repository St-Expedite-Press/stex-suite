# Skill-first editorial workflow (D-034, milestone 3)

**Date:** 2026-11-30. **State:** implemented and tested locally on branch
`feat/skill-first-m3` in both repositories. Not pushed, merged or deployed.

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

**State: NOT YET RUN.** The harness is built and its refusals and keyless
container boot are checked; no provider call has been made. It needs the
owner's authorization for a paid call.

`scripts/verify/verify-editorial-live.mjs` repeats the workflow with natural
prompts that name no blocks, operations or ids: set up the Fletcher book for
revision, a distractor question (expecting no operation), tighten one line
and show a proof, then undo. It runs the pinned Hermes v0.23.4 (built from
`git archive`) in a non-root, capability-free, read-only container with the
real `apply-hermes-profile.sh` settings and empty toolsets, read back before
any turn, behind the real inference service. Assertions are on Frige's state:
the changed lines, indentation, journal grant role, current proof and the
restored bytes and hash. The model's emitted operations are recorded per
turn. Failures are reported, never retried.

Run it:

1. Create an OpenRouter key with a credit limit of at most $5. Save one line
   `OPENROUTER_API_KEY=...` in a file outside the repository, for example
   `%USERPROFILE%\.stex\live-acceptance.env`.
2. `corepack pnpm verify:editorial-live --key-file <path> --out <directory>`
   (`--trials` up to 3; `--max-spend` defaults to $1).
3. Read `report.json` and the `turn-NN-*.txt` files in the output directory.

Safeguards: it refuses a key file inside the repository, a key with no limit
or a limit above $5; it counts model turns at a proxy and stops at 10; it
stops when measured spend passes `--max-spend`; the only direct provider
call is the read-only OpenRouter key-info request. The key never appears in
output. Limits: one run is a sample, not a reliability estimate; the
container is local, not the VM; Docker's bridge cannot restrict egress by
hostname. Record the dated result here when it has run.

## Limits

- **No live model.** "Hermes" in the run is a scripted loopback stub that
  answers from the request's context. The run shows the inference
  service's remote path, parsing, skill delivery and every owner's
  enforcement. It does not show that a live model follows the skills.
  Checking that needs a paid model call, which needs the owner's
  authorization.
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
