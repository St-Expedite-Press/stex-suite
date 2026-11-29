# Four Hermes profiles, per-agent gateways and Igor's Knowledge consultation (D-032)

**Status:** release candidate, not merged, deployed or live-tested. It is on
branch `feat/agent-profiles` in both repositories: stex-igor `cc2769b` +
`3b9c1b1`, with the suite pinning `3b9c1b1`.

> **Later:** released and production-verified on 2026-11-29. See the
> [D-032 production record](agent-profiles-d032-production.md). This record
> is kept as written when the candidate was prepared.

## Classification

| Deliverable | State |
| --- | --- |
| Four-profile catalog (`stex.hermes.runtime-profiles.v3`); six specialists retired, skills reassigned | COMPLETE (local) |
| Per-agent gateway routing, explicit Frige fallback, Knowledge with no fallback | COMPLETE (local) |
| Igor's bounded Knowledge consultation and the `CONSULTED` event; Igor's `consulted` field and badge | COMPLETE (local) |
| `apply-hermes-profile.sh`, `provision-gateway.sh`, `hermes-frige` and `hermes-knowledge` units, installer allow-list | COMPLETE (local; shell runs against a stub `sudo`) |
| Independent review, round 1 (no blocking findings; 3 important, 7 minor) | COMPLETE: fixed, with regression tests |
| Independent review, round 2 (the fixes) | COMPLETE: all nine fixes verified; no new defect above low severity |
| Gate runner on the exact candidate (local, Node 24) | COMPLETE: 25 of 25 checks passed |
| CI on the exact candidate (Node 22.23.5, release evidence) | UNVERIFIED: the branches have not been pushed; see [Release readiness](#release-readiness) |
| Gateways on the VM (profiles, units, keys, tool-negative turns, acknowledgements) | DEFERRED: not authorized; only `igor` exists on the VM |
| Seaxneat profile | PARKED: defined, never provisioned |
| Native Hermes delegation, tools, Knowledge sources, profile memory | DEFERRED: all stay off |

## Routing, as implemented

| Path | Entry and authentication | Profile and gateway | Session | Model | On failure |
| --- | --- | --- | --- | --- | --- |
| Igor conversation | Igor `/igor/api/conversations…` (sign-in), then `POST /v1/hermes/turn` with the shared secret | `igor` (`STEX_HERMES_URL`) | `stex-igor-<hash(product, conversation)>` | `igor.conversation` (free mode only for the sandbox) | Classified error on the reply; the user message is kept |
| Frige scope turn | Frige (Igor sign-in via Pantheon and the project password), then `POST /v1/texgraph/scope-turn` with the shared secret | `frige` when its gateway is online; otherwise `igor`, reported by `/health` `gateways.frige` and by the Company screen | `stex-frige-<hash(…)>` | `frige.book`, `frige.section` or `frige.piece` | Proposal-free reply or classified error; Frige validates any proposal |
| Knowledge consultation | Inside an eligible Igor turn only | `knowledge`, own gateway only, with no fallback | One per consultation: `stex-knowledge-<hash(product, conversation, requestId)>` | `knowledge.consultation` | Igor answers alone; `outcome: unavailable` |

**Consultation bounds.**

- **Eligibility:** product `igor`, operation `conversation`, a paid model, no
  document tools, the streamed Chat Completions mode, a turn running on
  Igor's gateway, and Knowledge's gateway online.
- **Limits:** a question of at most 1,200 characters. Knowledge gets at most
  60 seconds, leaving 25 seconds for Igor, and 6,000 characters.
- **Isolation:** Knowledge receives only the question. Its findings return as
  one labelled message of untrusted data after the conversation, never in a
  system message.
- **Repeats:** a second consultation line fails the turn
  (`HERMES_MALFORMED`).
- **Cost:** at most three upstream calls per turn, recorded in the event's
  `upstreamCalls`. A failed composite turn is not cached, so a client retry
  repeats it.

## Isolation and security

- **A gateway is used only when it has all of the following:**
  - its own loopback URL and key, with a port and key that both differ from
    Igor's;
  - `STEX_HERMES_<AGENT>_ISOLATION=verified`;
  - the shared `STEX_HERMES_TOOL_POLICY=conversational-only`.
- **Running is not enough.** A running process is never eligible by itself.
  `provision-gateway.sh` never writes an acknowledgement and never prints a
  key.
- **Per-profile settings.** Every profile gets the same pinned settings:
  - Grok only, with no fallback providers or presets;
  - empty CLI and API toolsets and an air-gapped Docker terminal;
  - `memory.memory_enabled`, `memory.user_profile_enabled` and
    `auxiliary.background_review.enabled` all `false`.
  `test:hermes` fails if any of these regresses.
- **Separate stores.** Each profile has its own Hermes home directory, so
  sessions, `state.db` and memory files are separate.
- **Session separation.** Session ids are derived per product and
  conversation, so Igor and Frige never share one. Igor conversation ids are
  server-generated and owner-scoped, so no Knowledge session spans accounts.
- **Backups.** The daily backup already captures the new profiles'
  databases online and refuses any `.env`.

## Review

**Round 1** (independent reviewer, commit `cc2769b`): no blocking findings.

| Id | Severity | Finding | Fix | Regression test |
| --- | --- | --- | --- | --- |
| R-1 | Important | The service's CONSULTED event could push a fitting answer over the output budget after three paid calls | The event (exact shape, at most 300 bytes) is exempt from the model-output sum | `review D-032 regressions…` (a follow-up at budget − 20 is returned; a model reply over budget still fails) |
| R-2 | Important | Knowledge's findings sat in a system message | Findings are a labelled message after the conversation | `Igor consults Knowledge once…`, `the consultation line…` |
| R-3 | Important | The runtime check could never report a retired profile left on a host | Parse every name from `hermes profile list` | `review D-032 R-3…` |
| R-4 | Minor | `provision-gateway.sh`: a read error could truncate `inference.env`; non-atomic writes; lost inference lines not restored; no restart hint on rotate | Each fixed | Provisioning test (repair, rotate hint, no staged files, no key printed) |
| R-5–R-9 | Minor | Prototype lookup; a borrowed port or key; the probe when Igor's gateway is down; Knowledge session reuse; no cost attribution | Each fixed | `review D-032 regressions…` |
| R-10 | Minor | A turn budget under ~30 s never consults | Documented (Igor sends ≥ 60 s) | — |
| F-1 | Important (found while tracing routes) | Frige's system envelope called Frige "the Pantheon Director", contradicting its identity | The envelope names the turn's own agent | `end to end through the real handler…` |

**Round 2** (independent reviewer, commit `3b9c1b1`): R-1 to R-9 verified,
including hand runs of `provision-gateway.sh` against synthetic files. Two low
notes are kept as known limits:

- a description that wraps onto a continuation line beginning with a
  lowercase word would be reported as an unexpected profile (fails safe; no
  evidence the CLI wraps);
- if `install` or `mv` itself fails, `provision-gateway.sh` leaves its
  staged file (mode 600, owner set) beside the target. An existing profile key
  that is not 64 hex characters stops the script instead of being replaced.

## Verification (local, Windows, Node 24)

| Check | Result |
| --- | --- |
| stex-igor `corepack pnpm test` at `3b9c1b1` | Pass. Breakdown below |
| Suite `corepack pnpm test` with the candidate pinned | Pass, every suite |
| Gate runner `--repo all` (suite `scripts/verify/run-gates.mjs`) on the committed trees | 25 of 25 passed, including `typecheck:igor`, `build:igor`, `build:pantheon`, `test:platform` and `test:stex-igor-sync`; `--check` reports CURRENT. Not release evidence: the local runtime is Node 24, not the pinned 22.23.5, so CI must run it |

The stex-igor suite at `3b9c1b1`:

- Igor 70/70.
- Inference 90/90, including 11 gateway and consultation tests and the
  end-to-end routing test.
- Hermes 17 pass, 1 skip: the upstream auxiliary cross-check needs the runtime
  checkout.
- Backup: 1 skip (Linux-only).
- Design system 8/8.

All checks used fake or stub transports: no Hermes or OpenRouter call, and no
paid call. They prove routing, bounds and failure handling, not live model
behavior.

## Infrastructure (read-only measurement, 2026-11-29)

| Measure | Value |
| --- | --- |
| VM | `e2-standard-2`: 2 vCPU, 7.95 GB, no swap |
| Memory in use | 1.07 GB; 6.9 GB available; load average 0.00 |
| `hermes-igor`, idle | 228 MB (cgroup); 241 MB RSS |
| Other services | Inference 21 MB; Igor 24 MB; Pantheon 25 MB; Frige 43 MB; document relay 13 MB; worker 19 MB; Docker 69 MB |
| Disk | 12 GB of 49 GB; Hermes home 2.0 GB; runtime 1.7 GB |
| Hermes profiles on the VM | `default`, `igor` only |

**Assessment.**

- **Memory:** each Hermes gateway is a resident process of about 230 MB idle.
  Two more add roughly 0.5 GB, so about 1.6 GB of 8 GB would be in use.
- **CPU:** turns spend their time waiting on OpenRouter, so a single user's
  load stays light.
- **Lazy loading:** the pinned gateway cannot be socket-activated, so a gateway
  could only be started on demand by a supervisor, which this increment does
  not add.
- **Start latency:** unmeasured. The journal records no ready line, and the
  current runtime pin needs network egress at every start (A5 evidence).
- **VM size:** the current VM can carry the increment. A 4-vCPU, 16-GB VM is
  not justified by these measurements; revisit if measured peak memory under
  real turns exceeds about 60 percent.

## Release readiness

Required before release, each needing the owner's approval:

1. Push both branches and run CI on the exact candidate. Merging stex-igor
   deploys it.
2. On the VM, for `frige` then `knowledge`, follow "Bring an agent gateway
   online" in `stex-igor/docs/operations/hosted-igor.md`:
   1. `provision-gateway.sh`;
   2. `apply-hermes-profile.sh`;
   3. start the unit;
   4. run one paid tool-negative turn;
   5. add the acknowledgement.
3. A signed-in check of Frige and of an Igor turn that consults Knowledge.

Until step 2, a deployed candidate behaves as before. Frige runs on Igor's
gateway with Frige's identity, and Igor consults no one.
