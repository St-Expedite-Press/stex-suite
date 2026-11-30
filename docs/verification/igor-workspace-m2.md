# Igor-directed workspace: first vertical slice (D-033 milestones 0–2)

**Date:** 2026-11-29. **State:** implemented and tested locally, then merged
with the owner's authorization on 2026-11-30 (see *Release*).

## Claim

Igor issues a structured workspace command in its reply. The platform API
validates the command, authorizes it and saves it. Pantheon renders the
resulting widget grid. The layout survives a reload and a platform restart.
Invalid, stale and cross-origin writes change nothing, and Undo restores the
previous revision.

## Revisions

| Repository | Base | Commits |
| --- | --- | --- |
| stex-suite | `4cf20a2` | `5216013` (charter), `e08dfcf` (protocol), `7d84070` (platform), `a580e34` (Pantheon), and the integration commit that records this report |
| stex-igor | `d56709a` | `11493a6` (charter), `add879d` (turn reply operations), `5a8862b` (first-message surface fix), `74d366a` (review fixes) |

## Commands and results

Each command passed on its own exit status on Windows 11 with Node 22, Python
3.12 through `uv`, and Chrome.

| Command | Result |
| --- | --- |
| `corepack pnpm test:instructions` | PASS (8 suite and 7 Igor charters, links resolve) |
| `corepack pnpm test:platform` | ruff, ruff format, mypy strict and pytest: 157 passed, 1 skipped (pre-existing, not workspace) |
| `corepack pnpm run test:pantheon` | 52 passed |
| `corepack pnpm run test:inference` (stex-igor) | 110 passed |
| `corepack pnpm run test:igor` (stex-igor) | 83 passed |
| `corepack pnpm run typecheck:igor`, `build:igor`, `build:pantheon` | Passed |
| `corepack pnpm verify:workspace` | PASS: every flow below |
| `corepack pnpm verify:home`, `corepack pnpm verify:igor` | PASS (regression checks for the changed `projects.js` and Igor server) |

## `verify:workspace` flows

The stack is disposable real processes: Frige, the platform API, the
stex-igor inference service on its fake transport, the Igor server and
Pantheon, all with synthetic data in a temporary directory.

| Flow | Observed |
| --- | --- |
| Default workspace | The Conversation studio, with revision 0. Loading the page wrote nothing |
| Igor command | `Simulate workspace:` with `project`, `studio: editorial` and `focus`. The verdict reads "Igor arranged the workspace". The saved record shows the project, three widgets and `frige-manuscript` focused. The reply is labelled simulated |
| Read-only manuscript | The synthetic poem's text matches its source byte for byte: indentation, the stanza break and Unicode |
| Reload | The layout persists. The revision is unchanged, so Igor's batch was not applied again |
| Another device | Fresh browser storage offers **Apply** for Igor's past batch and never replays it automatically. The revision is unchanged |
| Invalid Igor commands | `lock` from Igor and an unknown op are both set aside with a notice. The revision is unchanged and nothing is locked |
| Stale write | `409 WORKSPACE_STALE` |
| Cross-origin write | `403` |
| Undo | Restores the revision before the section choice as a new revision |
| Platform outage | An honest unavailable state appears |
| Restart | The layout and revision return, and the projects list recovers |
| Responsive | 12 columns at 1440 and 1024 px, one column at 390 px, and no horizontal overflow |

The first run failed. A conversation created together with its first
message dropped the `surface` flag, so Igor's operations were never parsed.
Stex-igor `5a8862b` fixed this, and its new unit test fails without the fix.
The screenshots also showed default-blue links in widgets, which the
workspace stylesheet now corrects and the verifier now checks.

## Independent review

A separate reviewer agent read the code on both sides against the contract.
It found no Critical issues. It confirmed the following:

- There is no HTML or attribute injection.
- There is no route escape or path traversal.
- No caller can supply instructions to Hermes.
- `lock` and `unlock` from Igor are refused in all three places.
- Actor headers are handled like the knowledge relay's.

| Finding | Outcome |
| --- | --- |
| H1: historical Igor batches were resubmitted on a browser without stored verdicts. Beyond the owner's 64-id memory they would rearrange the layout again | Fixed. Only replies seen arriving are submitted, and older ones offer **Apply**. Covered by the new *Another device* flow |
| M1: studio closes surplus and locked-represented copies, which the README did not say | Documented in the contract |
| M2: Python accepted explicit `null` where the schema refuses it | Fixed. A schema-versus-Python agreement test covers it |
| M3: a failed save of a new conversation id left it orphaned silently | Fixed. One retry after a stale refusal, then an honest status |
| M4: the worst-case store could exceed 2 MiB, with no repair route documented | Fixed. At most 8 workspaces, a worst-case size test, and an operator repair step in the contract |
| L1: the id `widgets` collides with the registry route | Fixed (reserved) |
| L2, L5, L6, L8: undocumented codes, replay, relay origin rule, single worker | Documented |
| L3: `.` and `..` were valid node ids | Fixed in the schema, both JS validators and Python |
| L4: an Igor `configure` could drop the conversation id | Fixed. The platform refuses it, and the instructions say so |
| L7: the title never followed the studio | Fixed |
| L9: message id lengths differ between the widget and the schema | Not changed. Igor ids are 22 characters, so it is harmless today |

## Release (2026-11-30)

The owner authorized merging both branches. Stex-igor PR 22 passed CI and
merged as `5f009ac`. Its deploy workflow (run 46477273323) built, installed
and health-checked the release as Igor generation 32. It then verified that
generation 32 at `5f009ac` is the VM's active release.

Production behaviour changes only for turns that carry
`surface: "workspace"`. Hosted Pantheon does not send that flag, because its
`/workspace/` page and the platform API are not deployed. No signed-in
production workflow or live model turn was run.

The suite then pins `5f009ac` through its own pull request and trusted CI.
Merging the suite deploys nothing: Pantheon ships through its separate
hosted release.

## Limits

- **Fake transport only.** The run proves the parser, validation, delivery
  and persistence path. It does not prove that a live model writes good
  operations, and no paid or remote Hermes call was made.
- **Local single-user mode.** Hosted sign-in, the D-028 actor and the
  `401 SIGN_IN_REQUIRED` refusal are covered by the platform and Pantheon unit
  tests, not by a hosted browser run.
- **Not yet built:**
  - Igor's private renderer still cannot mount into a widget, so the slice's
    conversation widget is a Pantheon view over `stex.igor.conversations.v1`.
  - The manuscript widget is read-only.
  - Igor is not told the project list or the current layout, so a live model
    can address only the default instance ids and the projects the user
    names.
- **Hosting.** The platform API is not deployed, so `/workspace/` is
  local-only until its production install path exists.
