# Phase I production rollout: public summary

The full stage ledger records infrastructure identifiers, host paths, access
steps and backup-key custody. It moved to the private Igor repository on
2026-12-01 (D-038, task H0.7): `docs/operations/production-rollout-ledger.md`
there. Its earlier text remains in this repository's history. This page
keeps the verdicts.

The owner authorized the staged rollout on 2026-11-28, with stop conditions.
Any failed security, persistence, authentication or recovery invariant halts
every later stage.

| Stage | Verdict |
| --- | --- |
| 0. Recovery preconditions and backup key custody | Met before any release |
| 2. Igor release, generation 26 (`b19e5b7`) | **Accepted.** Health, authentication and backup checks passed, and the manuscripts were byte-identical to the baseline |
| 3. Pantheon and Frige release, generation 4 (`782585e`) | **Accepted** |
| 4. Platform API | **Held.** No production install path exists yet |
| Protection actions | A daily disk snapshot schedule, and off-host, write-only backup retention with a monthly budget alert |
| D-032 application profiles (2026-11-29) | Released: Igor generations 28–30 and Pantheon generation 5. See the [D-032 production record](agent-profiles-d032-production.md) |
| Igor generations 32–33 (2026-11-30) | Released. The cron toolset pin takes effect only after the owner re-applies the Hermes profile script on the VM |
| Igor generation 35 and Pantheon generation 7 (2026-12-08, coordinated) | Released with the owner's authorization after green CI on suite PR 37 and stex-igor PR 25: explicit Apply (D-038, H2.3, H2.4), imports under Apply (H2.5), the house style (D-037), H1.2–H2.1 (opt-in picker and book sessions) and book design by conversation (D-039). Post-deploy: all ten services active, every loopback health check 200, both public hosts answer, no errors logged. The Pantheon bundle was first built with CRLF scripts and refused safely; rebuilt with LF and installed. Live-model verification remains open. [Evidence](book-design-by-conversation.md) |
| Igor generation 36 and Pantheon generation 8 (2026-12-08, coordinated) | Released with the owner's authorization after green CI on suite PR 39 and stex-igor PR 26: design from Igor's workspace conversation (the additive operations.v1 `design` operation, with Apply and Undo in the conversation under D-038). Post-deploy: all ten services active, every loopback health check 200, both public hosts answer, no errors logged. The Pantheon bundle was built with LF scripts and installed on the first attempt. Live-model verification remains open. [Evidence](book-design-by-conversation.md) |
| Igor generation 34 (2026-12-01, D-034 milestone 3) | Released after the live-model acceptance, an independent review and green CI. It is inert until hosted Pantheon sends the workspace surface |

Operational detail (snapshot and bucket identities, regions, service
accounts, host paths, rollback commands and key custody) is in the private
ledger.
