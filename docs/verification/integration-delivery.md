# STEX integration delivery sprint

The integration branches start at the landed Suite checkpoint `1631740` and
the Igor pin `37368dc`. The Suite branch is `program/integration-delivery`.
The separate Igor branch is `program/h1-3-python-projects`. All working
acceptance uses synthetic accounts, projects and verse. Production release
decisions remain with the owner.

## Reconciled baseline

| Component | Revision and ownership | Evidence | Next action |
| --- | --- | --- | --- |
| Suite checkpoint | `1631740`, Suite `main` | Gate and full CI passed. [Suite PR 35](https://github.com/St-Expedite-Press/stex-suite/pull/35) | Use as the integration base. Release remains separate. |
| Skill-first editorial Suite workflow | `5ad5fc5`, Suite `main` | Gate and full CI passed. D-038's explicit Apply subsequently superseded grant-based manuscript writes. [Suite PR 34](https://github.com/St-Expedite-Press/stex-suite/pull/34) | Use the explicit Apply path from PR 35. |
| Igor editorial integration and committed Suite pin | `37368dc`, Igor `origin/main` and the Suite gitlink | Both PR checks passed. [Igor PR 24](https://github.com/St-Expedite-Press/stex-igor/pull/24) | Preserve the pin for local verification. |
| Igor release candidate | `173a101`, local Igor `program/release-candidate` | Prior paired local tests and dry run. [H0.7 record](../program/HANDBOOK-PROGRAM.md#task-graph) | Use the owner-authorized release and exact-pin checks when eligible. |
| Import and house-style work | Suite `4102976`, local `feat/tools-import-house-style`; Igor owner checkout `37368dc`, 38 status entries including tracked changes and untracked work | Suite branch and dirty Igor work preserved. Apply paths A4 and A5 remain open. [H2.5 record](../program/HANDBOOK-PROGRAM.md#task-graph) | Pair the reviewed Igor change with staged Apply before integration. |
| Owner checkpoint record | `13343e0`, Suite `program/handbook-mvp` | Documentation-only delta from landed `main`. Carried into the isolated integration branch as `ab56023`. | Resume from the integration branches for this sprint. |

## Executed changes

- Suite `d6961ef` moves the directory handler into `backend/stex/platform/projects/directory/`.
  Suite `e10768b` adds a distinct directory-only Igor credential and retains the
  published routes and response schema. The platform suite passed 217 tests
  with one existing skip. Wheel inspection found both project packages at
  their expected paths and the import of the removed module was retired.
- Igor `e0ea229` adds a bounded FastAPI consumer of the three Suite directory
  reads. Ruff, formatter, strict mypy and 52 Python tests passed. Igor
  `911aff9` adds the signed-in Node bridge with a different loopback token.
  Igor `7620c74` normalizes CRLF in trusted skill bodies, which reproduced a
  Windows startup failure at the original pin. The focused loader and
  relay suites passed 10 tests. The relay bypasses the environment's HTTP
  proxy and refuses invalid response variants. Independent review found invalid
  reply admission and error-parity gaps. The fixes passed the re-review.
- Suite `c70cb89` adds the opt-in picker. The existing command center is
  available at `/command-center/` with the picker enabled. The app tests passed
  74 cases and the build passed. The scripted Chrome splash check passed all
  15 viewports, and the default command center check passed all nine viewports.
- The development inventory and gate summary tools have six fixture tests.
  An independent review reproduced configured Git clean filter execution and
  contradictory gate pass data. The tools disable configured filters and
  reject malformed revision hashes or a passed check with a terminating
  signal. Both skills passed their frontmatter and naming validator.

## Paired local verification

The final product and fixture checks used Suite `89d2926` and Igor `c1554db`.
Both browser verifiers passed with an intentionally unreachable environment
proxy. Igor's Node suites, renderer build, typecheck and 52 Python tests passed.
The final Frige suite passed 236 tests with one existing Unix-socket skip.

Run from the Suite integration checkout, with Node dependencies installed in
both worktrees. Build the Igor renderer in its checkout. The optional picker
check uses Chrome or Edge.

```powershell
corepack pnpm verify:project-directory --igor-root "<Igor candidate worktree>" --picker
```

The verifier starts real Pantheon, Igor Node, Igor Python and Suite FastAPI
processes with separate generated tokens. Two signed-in accounts demonstrated
exact title and alias resolution, different choices from the same title,
explicit lookup by stable project ID and identical unknown/private responses.
Forged actor headers and repeated name parameters were refused. The browser
rendered projects and recent conversations from the owner APIs at 1440 and
390 px without horizontal overflow. The picker opened a new book session
and the composed Igor page linked to its Frige book. A fake transport turn
completed in that session. Its book binding and blank source snapshot survived
restart, saved-summary continuation and an idempotent continuation retry.
Withdrawing the second account's directory membership blocked continuation.
The lookup recovered after the platform restarted. With the bridge disabled,
the existing conversation API remained available and scoped turns refused to
continue with unverified book access.

`corepack pnpm verify:editorial` exercised the local Frige workspace with
explicit Apply, undo, revision-bound restore, retry and a historical proof
indicator. The author then changed the font, size, leading and trim. Frige
produced and downloaded a four-page PDF whose bytes matched the compiler
digest. The record and source bytes remained identical across that design
change. Preflight verified the 5.5 × 8.5 in geometry, configured fonts,
embedding, glyph coverage, page count and exact source map. Independent
PDF text positioning confirmed verse line breaks, indentation, stanza
division, intentional space, a hanging long line and a poem continuing across
pages. The fixture printed its original Unicode text with Times New Roman on
Windows. The default and first alternate font exposed a missing glyph.

The full 25-check gate passed at Suite `e0f7755` with the pinned Igor `37368dc`,
and the report freshness check passed before the fixture follow-up. That gate
used Node 24.18.0 on Windows with LF skill files in the scratch pin checkout,
so the runner recorded local evidence. Release qualification requires the
pinned Node 22.23.5 and a clean release pair. The scratch pin checkout was
returned to its original line endings. For paired browser verification the
`--igor-root` option selected the Igor candidate with the CRLF fix.

An earlier gate exposed a Windows cleanup lock after LuaLaTeX timed out.
The isolated original preflight case passed. A new regression reproduced
cleanup starting before the killed compiler closed, then passed after the
fix. It also verifies that a persistent cleanup refusal keeps the timeout
classification. Independent review rechecked the compiler recovery and
fixture isolation.

## Scope still open

Current candidate evidence covers password accounts. The signed-in book
session still needs to carry into the Frige editorial workspace under an
owner-validated source selection. The full MVP needs the conversational
association decision loop and mediated Knowledge reads before tool selection.
A fresh-conversation recall must resolve the confirmed
editorial decision and its exact revision through Frige with current consent
and access. Frige's existing history reads are scoped to its own browser
session and book unlock. A service read needs an owner-authorized projection
with provenance, and the resulting evidence must exclude inaccessible books.

The private live-model harness at `173a101` refused missing settings (exit 2)
and completed a plan-only dry run with placeholders (exit 0). The plan used
a $1 ceiling and at most ten model turns. Running it requires separate owner
approval for the gateway target, credential access, the cap and cleanup of
the harness-created sessions. Local scripted results cover deterministic
behavior only.
