# Reconciliation and book design by conversation (2026-12-07)

**State:** implemented and tested locally on `program/reconcile` in both repositories. Independent
review round 1 ACCEPT WITH FIXES, round 2 ACCEPT (below). Not pushed, merged or deployed, and no pin
moved.

| Repository | Base | Reconcile branch |
| --- | --- | --- |
| Suite | `fd6192f` (`program/handbook-mvp`) | `program/reconcile` |
| Igor | `173a101` (release candidate) | `program/reconcile` |

## Part 1: reconciliation

The owner asked to reconcile the work in flight with these changes. Three lines on each side were
merged with merge commits, so every line keeps its history.

| Line | Suite | Igor |
| --- | --- | --- |
| H1.2 creation (this program) | `program/handbook-mvp` | release candidate `173a101` |
| Parallel H1.3–H2.1 work | `program/integration-delivery`, merged in `8239dd9` | `program/h1-3-python-projects`, merged in `16cb2dc` |
| The owner's house-style work (D-035–D-037) | `feat/tools-import-house-style`, merged in `606682c` | the owner's uncommitted edits, captured unmodified as `owner/house-style-wip` (`ae716e9`) and merged |

- **The owner's checkout is untouched.** The uncommitted Igor edits were captured from a patch and an
  archive of the new files into a separate worktree, and the snapshot was checked against the
  checkout's own diff (33 files plus 5 new, 171 deletions).
- **Merge decisions.**
  - The directory moved under `stex.platform.projects.directory` (parallel line).
  - Creating a project accepts only Pantheon's verified actor; Igor's directory credential stays
    read-only.
  - The Hermes source pin stays at the declared `8fc0374`. The snapshot had moved the gitlink to
    `e76fbd80` while the manifest still declared `8fc0374`; this is flagged for the owner.
- **H2.5 (imports under explicit Apply, R5 and R6 of the H2.3 map).**
  - Igor's import and the author's import route both store a pending contract.
  - The author's Apply binds to the plan: the Programme's base and result hashes plus `contentHash`
    over every new piece's path and text (`stex.frige.import.v1`).
  - The stored plan is re-verified before writing, and the undo is the author's bound rollback.
  - The import dialog previews, then Applies. The `frige-manuscript-import` skill (v2) no longer
    says imports apply at once.
- **Owner's tests.** The import tests now prove R5 and R6, including refusals of an unbound Apply and
  of one naming other pieces.

## Part 2: book design by conversation (D-039)

The owner asked to make book-wide changes "directly by talking to the agent", approved in the
conversation, with the Programme's composition rules, "most of this work … conversationally and not
through manual panels".

| Capability | Where |
| --- | --- |
| A book conversation reads the book: table of contents, then every piece in reading order, within 60,000 characters and 80 sources; the rest named | Frige `scopeContext` |
| A book conversation proposes the book's settings (trim, margins, type, heads, folios, recto openers, head title, movement opening) as a `set-layout` change at level `book` | Frige store; inference adapter (stex-igor `a372eb2`) |
| A piece conversation may place a piece on a verso (`opensVerso`) | design settings, assembler, adapter |
| Movement openings: title alone on a recto, epigraph on the facing verso, a blank verso without one (a lone `*(no epigraph …)*` line is an instruction, reported, not printed), the first piece on the next recto | assembler (`\tgverso`, `\tgblankpage`) |
| Trim 6.14 × 9.21 in | trim list; house margins follow it |
| Apply and Roll back in the conversation; the card lists the settings it changes, before → after; every decision says Apply | workstation conversation |

Existing books keep their design hash: `standard` is stored as absent.

**A defect found on `main` and fixed.** The approval parser accepted only 64-digit hashes, but a
layout change binds to the profile's 16-digit design hash. So since H2.3 (D-038), applying any
layout proposal over HTTP was refused with `400`. Store-level tests bypass the parser. Fixed in
`325b9fa`; the new conversational test fails without the fix.

## Tests and runs

| Check | Result |
| --- | --- |
| `apps/frige/test/book-design.test.mjs` (8): reading, the turn bound, settings and hash stability, propose → Apply → Undo with schema conformance, refusals and staleness, the typeset document, **a real LuaLaTeX proof** (title recto, epigraph on the facing verso, blank verso, first poem recto, front-matter epigraph facing the preface, 442 × 663 bp page box), and **by conversation over HTTP** (a stub gateway's book turn, then Apply and Undo through the routes) | 8 pass |
| `apps/pantheon/test/frige-book-design.test.mjs` (2): the card's rows in words; Apply on every decision | 2 pass |
| `test:frige` | 268 (267 pass, 1 existing skip) |
| `test:pantheon` | 88: 87 pass; the splash test fails only because the owner's website dev server holds port 4401 (it passes on a free port) |
| `test:platform` | 250 passed, 1 existing skip |
| Igor `corepack pnpm test` | Igor 99, inference 146, Hermes 32 (1 skip), and the rest pass; the Python Igor backend passes ruff, mypy and pytest |
| `test:stex-igor-sync`, `test:instructions`, `test:gates`, `test:knowledge`, `test:seaxneat`, `test:setup`, `test:design-system`, `test:assets` | pass |
| `verify:editorial` on the reconciled tree | **PASS**, scripted gateway with real LuaLaTeX. Revise, undo, restore and the PDF checks passed, with no overflow. The tool check was fixed for Poppler on Windows (`cea0c61`), and MiKTeX's bin was put first on PATH for the run |

## Limits

- **Live-model verification is not run.** The scripted and stub gateways prove the boundaries, not
  a real model's proposals.
- **Igor's workspace conversation** proposes design through the additive `design` operation
  (Part 3).
- **Composition is lexical.** Movement openings apply to a section opened by a section note, and the
  only "no epigraph" instruction recognized is the `*(no epigraph …)*` line.
- **Released.** Parts 1 and 2 in Igor generation 35 and Pantheon generation 7; Part 3 in Igor
  generation 36 and Pantheon generation 8 (2026-12-08). See the
  [rollout ledger](production-rollout-ledger.md).

## Independent review

A separate, read-only reviewer agent was given the commits, the rules and the H2.3 map, and probed
temporary books.

**Round 1, at `5cd618a`: ACCEPT WITH FIXES.** It found no path that writes an import, a book design
change or a layout change without the author's bound Apply. Imports bind every piece through
`contentHash`. The widened approval hash cannot stand for a text change.

| Finding | Severity | Outcome |
| --- | --- | --- |
| 1. A movement opening could drop an editorial note on the heading, or a rest with only a break or notes, without a warning | Medium | Fixed in `0eaf2dd`: heading notes stay with the title, a non-printing rest stays on the title page, and only the reported `*(no epigraph …)*` line is left out |
| 2. Stale "applied at once" comments on imports | Low | Fixed |
| 3. Undo restored the design hash but left applied keys pinned in the stored profile | Low | Fixed: the Apply records `storedBefore`, and the undo restores it while it yields the bound hash |
| 4. A 16-digit approval hash is accepted for every kind (safe: exact comparison) | Low | Pinned by a test |
| 5. Test gaps | Low | Findings 1, 3 and 4 tested; the first two fail on the previous code |

**Round 2, at `0eaf2dd`: ACCEPT.** All findings are resolved, observed through five shapes of movement
note, the undo with and without saved section overrides, and a refusal after an outside edit. Two
Info notes: `storedBefore` is trusted like every stored `before`, guarded by the bound hash; and it
is recorded even on an Apply that then fails its hash check, which is harmless.

`test:frige` after the fixes: 271 (270 pass, 1 existing skip).

## Part 3: design from Igor's workspace conversation (2026-12-08)

The owner asked that design work happen wherever they talk to Igor. Igor's workspace conversation
(`/workspace/`) can now propose the same book settings with an additive `stex.frige.operations.v1`
operation, `{op: "design", set, summary?}`.

| Layer | What it does |
| --- | --- |
| Igor and the inference service (stex-igor `dc7316b`) | Accept the operation only with book settings and valid values, require `frige.revise`, and teach Igor to propose rather than send the author to a panel |
| Frige | Stores a pending book-level layout change and returns the settings it changes, before and after, with the profile hashes |
| Workspace Igor chat | Shows the settings in words with **Apply**; after Apply, **Undo**. Each sends the author's decision bound to the hashes shown. The D-038 guard test (R7) now checks that only those two click handlers decide or roll back, and nothing else in the relay does |

Tests: `book-design.test.mjs` (the operation: schema, parse refusals, pending even with a grant,
Apply and Undo with the result's hashes, a refused value), `workspace-m3.test.mjs` (R7 restated, and
the design body and wording), and the inference and Igor validator tests. Released 2026-12-08 in
Igor generation 36 (`f7b437b`) and Pantheon generation 8 (`9a27b0c`).
