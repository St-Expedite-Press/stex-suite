# Model configuration for four application agents (D-031)

**Status:** released on 2026-11-28 as Igor generation 27 (`a2f849c`, stex-igor
PR #17; the same tree as the reviewed `9fae62c`). The production migration
was verified on the VM; see [Release](#release-2026-11-28).

## What changed

[`stex.hermes.model-config.v1`](../../protocol/hermes/README.md#model-configuration-v1)
replaces `stex.hermes.agent-config.v1` ([D-031](../program/DECISIONS.md)).

- **Agents.** Four fixed agents: Igor, Frige, Seaxneat and Knowledge. Each
  has a default model. Persona, voice, sigil, temperament and skill-loadout
  editing are removed, and no agent can be created.
- **Tasks.** Each task follows its agent's default or uses its own model.
  Hermes's compression and title tasks follow fixed stack tiers.
- **Igor's Company screen.** The screen has agent cards, an agent sheet (its
  default model, chosen from the catalog, and its tasks), the task board and
  the chronicle. The persona, loadout and tab components and their styles
  were deleted.
- **Migration.** The inference service migrates the v1 state once, keeping
  every effective model. It never modifies `agent-config.json`, and the v1
  routes answer `410 CONTRACT_RETIRED`.
- **Deploy tooling.**
  - The Hermes pin helper is renamed `deploy/hermes/model-config-pins.mjs`.
    It reads `model-config.json`, or the v1 file until migration.
  - The backup now includes `model-config.json` and its history.

## Evidence

| Check | Result |
| --- | --- |
| stex-igor `corepack pnpm test` | Pass: Igor 69/69; inference 79/79; Hermes pins 14 pass, 1 skipped (upstream runtime not checked out); document runtime pass (Unix-socket cases skipped on Windows); backup 1 skipped on Windows (runs in Linux CI); design system 8/8 |
| Suite `corepack pnpm test` | Pass, every suite in the chain |
| `typecheck:igor`, `build:igor` | Pass (the existing large-chunk warning is unchanged) |
| Pins equal before and after migration | A test migrates four v1 states with the service's `migrateLegacy` and checks the helper reads the same four Hermes pins from each side |
| Schema | `model-config.v1.schema.json` validated with Python `jsonschema` (Draft 2020-12) against real service output: an empty document, an update, the saved document and the history, each by definition and through `oneOf` |
| Real migration | A synthetic v1 state was migrated by the real service. Igor's default and Frige's piece override carried over, every task kept its model, the v1 file kept its SHA-256, and `/igor/api/agent-config` answered 410 |
| Browser | Headless Chrome drove `/igor/team` on a local fake-transport stack over the DevTools protocol, with a synthetic catalog and no network. 22 of 23 checks passed. The one failure was the browser logging the 409 that the stale-save check triggers on purpose. Details follow the table |

Browser checks covered:

- the four cards, with no persona or tab controls left;
- the migrated values and the chronicle's migration entry;
- Frige's default offers only structured-output models;
- an agent change moves only the tasks that follow it;
- a save of three changes, including clearing an override;
- a stale save keeps the edit and says why;
- no horizontal scroll at 1280 and 390 pixels.

## Production precondition (read only, 2026-11-28)

The VM's v1 state names no agent default and no task model. It has free mode
on with a free model, and no persona edits. Migration therefore writes no
model choices and carries free mode over unchanged, so no model changes.

## Review and CI

- **Independent review.** A separate reviewer agent read both commits and
  found no correctness defects.
  - It fuzzed 20,000 random v1 states. Every task kept its effective model,
    and the Hermes pins were identical before and after migration.
  - Three minor items are accepted as limits:
    - an agent's default must suit its following tasks even when all of
      them carry overrides;
    - an override equal to the current default is stored as an override;
    - a reset of an already-default configuration still records a history
      entry.
- **CI.**
  - stex-igor PR #17: `test` passed on both runs.
  - Suite PR #28: `gate` and `test` passed.

## Release (2026-11-28)

| Check | Result |
| --- | --- |
| Deploy | The merge to stex-igor `main` ran "Deploy to the Igor VM" (run 46165263051): build, ship over IAP, install with health check and rollback, and active-release verification all passed |
| Active release | `/opt/stex/current` → `stex-igor-a2f849cae962.20261128T162950Z`, generation 27. `stex-igor`, `stex-inference` and `hermes-igor` active. Generation 26 (`b19e5b7`) is kept as the rollback target |
| Migration | `model-config.json` written at 16:29:52Z: `agents: {}`, `tasks: {}`, free mode carried over unchanged, `migratedFrom` agent-config v1, one history entry by `migration`. `agent-config.json` and its history kept their Nov 21 size and timestamp |
| Health | `GET /health`: ok, transport remote, `agentConfig: ok` |
| Public, signed out | `/igor/api/model-config` and `/igor/api/agent-config` 401; `/igor/team` 303 to sign-in; `/team` 308 to `/igor/team` |

Not checked: a signed-in save on the production screen, and a live model turn.

## Limits

- **Hermes.** No Hermes profile or VM configuration changed. Every agent
  runs on the `igor` profile, so Frige turns now open with Frige's fixed
  identity line instead of Igor's persona text; the model each turn uses is
  unchanged.
- **Transports.** Fake and stub transports only; no live model turn.
- **Rollback.** A rollback to generation 26 reads the untouched v1 file.
  Choices saved after migration exist only in `model-config.json` and would
  not carry back.
