# D-032 production release and acceptance (2026-11-29)

**Status:** deployed and production-verified. The `igor`, `frige` and
`knowledge` Hermes gateways are online on the existing VM; `seaxneat` stays
parked. This record adds production evidence to the
[local D-032 evidence](agent-profiles-d032.md), which is kept as written.

Owner authorization (2026-11-29) covered: pushing and merging the candidates,
trusted CI, deployment, provisioning and activating the Frige and Knowledge
gateways, at most $2 of paid verification turns, and signed-in production
acceptance using a temporary account. It excluded infrastructure changes,
other runtime capabilities and unrestricted paid inference.

## Classification

| Item | State |
| --- | --- |
| Four-profile catalog, per-agent routing, Igor's bounded Knowledge consultation | Production-verified |
| `frige` gateway (own profile, port, key, acknowledgement) | Production-verified, active |
| `knowledge` gateway (own profile, port, key, acknowledgement) | Production-verified, active (one bounded consultation per eligible Igor turn) |
| `seaxneat` profile | Parked (defined, never provisioned) |
| Native delegation, tools, Knowledge sources or retrieval, profile memory | Deferred (all off) |
| VM size | Unchanged (2 vCPU, 8 GB) |

## Revisions and pull requests

| Repository | Change | Revision | Generation |
| --- | --- | --- | --- |
| stex-igor | D-032 candidate (PR 18), fast-forwarded | `3b9c1b1` | Igor 28 |
| stex-suite | D-032 decision and pin (PR 29), merged | `da7a52a` | Pantheon 5 (built from this commit) |
| stex-igor | Fix: gateway profile `.env` built from Igor's (PR 19) | `7cfc5ff` | Igor 29 |
| stex-igor | Fix: notice ends Igor's follow-up when Knowledge cannot answer (PR 20) | `a3789cd` | Igor 30 (active) |
| stex-suite | This record and the pin of `a3789cd` | this pull request | no Pantheon change |

Pantheon generation 5 differs from generation 4 only by D-031's Company link
wording; D-032 needed no Pantheon or Frige code. The pin update and these
documents change no Pantheon release content.

## Trusted CI

- **Suite PR 29** (run 46211012402) on the exact candidate (`85d2793`, Igor
  `3b9c1b1`): 25 checks passed, 0 failed, 0 skipped. Pins: Node 22.23.5,
  Python 3.12, pnpm 9.15.9. "Require release evidence": CURRENT. Igor's
  Linux-only backup test (`igor/test:deploy`) ran with no skip. The one skipped
  test is the known upstream auxiliary cross-check in `test:hermes`, which
  needs the runtime checkout.
- **Suite main** after the merge: CI passed on `da7a52a`, whose tree is
  identical to `85d2793`.
- **stex-igor**: CI passed on `3b9c1b1`, `7cfc5ff` and `a3789cd` before each
  merge. Every deploy workflow re-ran CI, installed the release, passed health
  checks and read back the exact installed commit.

## Production baseline and recovery

Recorded before any merge:

- **Releases:** Igor generation 27 (`a2f849c`) and Pantheon generation 4
  (`782585e`).
- **Hermes:** only the `igor` profile and gateway existed.
- **Health:** the inference service was healthy.
- **Resources:** 1.07 GB of 7.95 GB used, no swap, no OOM events, disk at
  12 of 49 GB.

Recovery measures:

- **Snapshot:** a disk snapshot was taken before the release.
- **Studio backup:** a fresh backup ran before the Pantheon install.
- **Previous releases:** both slots keep them on disk (Igor 27 to 29,
  Pantheon 4).
- **Inference environment:** `/etc/stex/inference.env` was backed up before
  each gateway step (provision and acknowledgement, for each gateway).
- **Rolling back a gateway:** remove its acknowledgement line and restart
  `stex-inference`. Frige then falls back to Igor's gateway and Igor stops
  consulting.
- **Rolling back a release:** use the established installer with
  `--allow-downgrade`.

## Gateway topology (active)

| Profile | Loopback port | Default model | Toolsets | Memory and background review | Acknowledged |
| --- | --- | --- | --- | --- | --- |
| `igor` | 8642 | `x-ai/grok-4.7` | empty | off | yes (since I2) |
| `frige` | 8643 | `x-ai/grok-4.7` | empty | off | yes, 2026-11-29 |
| `knowledge` | 8644 | `x-ai/grok-4.3` | empty | off | yes, 2026-11-29 |

Each gateway has the following properties:

- **Binding:** loopback only.
- **Key:** its own key, which differs from Igor's and matches the inference
  environment.
- **Environment file:** a profile `.env` with mode 600, owned by `hermes`.
- **Profile:** an air-gapped Docker terminal, no fallback providers, and its
  own Hermes home and `state.db`.

`/health` and an authenticated probe report
`{igor: igor, frige: frige, knowledge: knowledge}`, with every gateway
reachable. Across all three stores, Hermes recorded 0 tool calls.

## Production acceptance

The checks used a temporary member account and a disposable Frige book. Both
were removed afterwards, and the users file was restored byte-identical
(its sha256 matches the baseline).

| Check | Result |
| --- | --- |
| Signed-out gates on both public hostnames | Login 200; API 401; pages 303 to sign-in |
| Sign-in on both hostnames | 200, member role |
| Ordinary Igor conversation (free mode) | Answered in 6.9 s; the follow-up recalled the earlier turn (2.5 s); the list returned the conversation |
| Working sessions | Create; draft; save revision 1; stale save `409 STALE_SUMMARY`; pause; continue (new active session with `continuedFrom` and `priorSummary`; the source is unchanged) |
| Frige before activation (Igor's gateway, Frige's identity) | "I am Frige"; it refused to invent text outside the offered scope |
| Frige proposal and decision | Pending `replace-node-source` with base hash and visible diff; accept changed the source; a later proposal on the new hash was rejected and left the source unchanged |
| Proof generation | LuaLaTeX build OK in 1.8 s; the PDF was served through Pantheon |
| Frige tool-negative turn (direct to port) | `NO-TOOLS`, `finish_reason: stop`, no `tool_calls`, 0 tool calls stored (after the provisioning fix below) |
| Frige routing after acknowledgement | The turn's session is in Frige's store, not Igor's; "I am Frige"; the proposal stays under Frige's validation and decision contract |
| Frige gateway stopped (still acknowledged) | `availability: unavailable`, `HERMES_UNREACHABLE` in 0.4 s; message saved; nothing changed; no proposal; no paid call |
| Knowledge tool-negative turn | `NO-TOOLS`, `finish_reason: stop`, no `tool_calls`, 0 tool calls stored |
| Igor turn that consults Knowledge (continued session, paid model) | Answered in 14.1 s. One fresh `stex-knowledge-…` session, three upstream calls (two Igor and one Knowledge), findings attributed to the Knowledge agent, `consulted: {agent: knowledge, outcome: answered}` stored |
| Knowledge gateway stopped | No Knowledge call on Igor's gateway (0 Knowledge sessions in Igor's store). Before fix 2 the turn failed (`HERMES_MALFORMED`); after it, Igor answered alone in 4.6 s, said Knowledge was unavailable, and stored `outcome: unavailable` |
| Free mode | The free model answered; no `consulted` field; no Knowledge session |

Timeout and size limits for the consultation (60 s and 6,000 characters for
Knowledge, a 1,200-character question) are covered by trusted-CI tests. Every
production consultation finished well inside them. The consulted indicator's
rendering is covered by CI client tests. In production the stored
`consulted` field was checked, not the browser rendering.

## Defects found during activation and fixed

1. **Provisioning built the profile `.env` from Hermes's template** (stex-igor
   PR 19).
   - **Symptom:** at the runtime pin, `hermes profile create` writes a
     template `.env` with no provider key. `provision-gateway.sh` used that
     template, so `hermes-frige` had no OpenRouter key and every turn failed
     with "No LLM provider configured" (`agent_incomplete`, 0 tokens, no
     cost).
   - **Impact:** none. The gateway was never acknowledged, so no production
     turn reached it.
   - **Fix:** the script now always derives the profile `.env` from Igor's.
     It is idempotent and repairs a profile left in that state. A regression
     test simulates the template and fails on the old script.
   - **Applied:** the fixed script repaired `frige` and provisioned
     `knowledge` correctly the first time.
2. **Igor repeated the consultation line when Knowledge was unreachable**
   (stex-igor PR 20).
   - **Symptom:** the follow-up ended with the user's own "please consult"
     message, so Igor asked again and the turn failed closed.
   - **Fix:** a service-written notice now ends that follow-up, as the
     findings do in the answered case. The tests fail on the old code.

Both fixes had an independent review (no blocking or important findings) and
passed trusted CI before merge. They were then re-verified in production.

## Paid verification

The ceiling was $2.00. OpenRouter reports **$0.069** for the day through the
end of acceptance, starting from $0 at the beginning of the session; the
figure includes Hermes's auxiliary calls. Per-turn figures are Hermes's
estimates; token counts are provider-reported where the product returns them.

| Turn | Profile and model | Upstream calls | Tokens (in / out) | Est. cost | Outcome |
| --- | --- | --- | --- | --- | --- |
| Frige, book scope (before activation) | igor gateway, `grok-4.7` | 1 | 3,173 / 1,135 | $0.011 | Correct refusal |
| Frige, node proposal (before activation) | igor gateway, `grok-4.7` | 1 | 3,160 / 395 | $0.007 | Proposal |
| Frige tool-negative, attempts 1 and 2 | frige | 0 (failed before the model) | 0 / 0 | $0 | Provisioning defect |
| Frige tool-negative, attempt 3 | frige, `grok-4.7` | 1 | 2,046 / 3 | $0.002 | Pass |
| Frige proposal (after activation) | frige, `grok-4.7` | 1 | 3,331 / 551 | $0.008 | Proposal, rejected |
| Knowledge tool-negative | knowledge, `grok-4.3` | 1 | 889 / 911 | $0.003 | Pass |
| Igor with consultation | igor `grok-4.7` + knowledge `grok-4.3` | 3 | 2,917 / 377 (Igor) + 963 / 608 (Knowledge) | $0.012 | Answered |
| Igor, Knowledge stopped (before fix 2) | igor, `grok-4.7` | 2 | about 1,800 / 330 | $0.008 | Failed closed |
| Igor, Knowledge stopped (after fix 2) | igor, `grok-4.7` | 2 | about 850 / 260 | $0.006 | Answered alone |
| Measurement: Frige turn | frige, `grok-4.7` | 1 | 3,909 / 98 | $0.008 | Answered |
| Measurement: Igor with consultation | igor + knowledge | 3 | — | about $0.012 | Answered |
| Ordinary and free-mode Igor turns | igor, free model | 1 each | — | $0 | Answered |

## Resources (existing `e2-standard-2`: 2 vCPU, 7.95 GB, no swap)

Sampled every 2 seconds during a proof build, a Frige turn and an Igor turn
with consultation.

| Condition | System memory used | Gateway resident memory (cgroup) | CPU |
| --- | --- | --- | --- |
| Baseline (gen 27, `igor` only) | 1,065 MB | igor 228 MB | load 0.0 |
| Three gateways idle | 1,553 MB | igor 315, frige 215, knowledge 197 MB | 2–5 % |
| Frige turn | peak 1,597 MB | frige peak 269 MB | peak 56 % (one sample) |
| Igor turn with consultation | peak 1,675 MB (21 %) | knowledge peak 252 MB | peak 62 % (one sample) |
| Proof compilation | +103 MB briefly | Frige service peak 151 MB | 44 % (one sample) |

- **Latency:**
  - a gateway restart is healthy after 9 to 13 seconds;
  - Frige turns take 5.1 to 14.5 seconds, an Igor turn with consultation
    14.1 to 15.8 seconds, and Igor with Knowledge unavailable 4.6 seconds;
  - proofs take 1.8 to 2.2 seconds.
- **Disk:** unchanged at 12 of 49 GB. Each new profile is about 6 MB, and the
  Hermes home is 3.8 GB.
- **Stability:** no memory pressure, no OOM kill and no service restart.
  At least 6.27 GB was available throughout.
- **Assessment:** expected single-user operation uses about a fifth of
  memory, and CPU load is brief and modest. No resize is warranted. Revisit
  only if peak memory under real use passes about 60 percent.

## Limitations and risks

- **Knowledge is a bounded second-model opinion.** It has no retrieval, no
  ingestion and no graph access, and profiles have no persistent memory.
- **The fix-2 degradation still depends on the model obeying the notice.** If
  a model repeats the consultation line anyway, the turn fails closed with
  `HERMES_MALFORMED` after two Igor calls, rather than looping. Falling back
  to Igor's first answer would be sturdier; that is a design change.
- **Minor gaps found in review and recorded:**
  - the too-little-time consultation path has no separate assertion of the
    notice, although it uses the same code;
  - `provision-gateway.sh` does not ask for a `stex-inference` restart when
    only the inference environment was repaired;
  - an existing gateway key that is not 64 hex characters stops the script.
- **Frige's unreachable message names the wrong agent.** It says "Igor did
  not reply" on a Frige turn.
- **Operator files are copied by hand.** The release archive does not ship
  `deploy/hermes`, so operator copies are installed after a sha256 check.
- **Hermes still needs egress to start.** The pinned runtime needs network
  egress at every start (A5), and that now applies to three gateways.
- **The test account leaves replay records.** Its idempotency records remain
  in Igor's bounded replay list (1,000 entries, oldest first). They hold no
  conversation content and age out.
- **The resource figures are limited.** They come from a short, single-user
  window.
