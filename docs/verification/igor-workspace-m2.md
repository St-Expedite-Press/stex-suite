# Igor-directed workspace: first vertical slice (D-033 milestones 0–2)

**Date:** 2026-11-29. **State:** implemented and tested locally on branch
`feat/igor-composable-workspace` in both repositories. Not pushed, merged or
deployed.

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
| stex-igor | `d56709a` | `11493a6` (charter), `add879d` (turn reply operations), `5a8862b` (first-message surface fix) |

## Commands and results

Each command passed on its own exit status on Windows 11 with Node 22, Python
3.12 through `uv`, and Chrome.

| Command | Result |
| --- | --- |
| `corepack pnpm test:instructions` | PASS (8 suite and 7 Igor charters, links resolve) |
| `corepack pnpm test:platform` | ruff, ruff format, mypy strict and pytest: 146 passed, 1 skipped (pre-existing, not workspace) |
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
