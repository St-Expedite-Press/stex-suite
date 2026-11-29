# Interface modernization and Knowledge internal-only enforcement

Classification: **CI-verified**, **deployed** and **production-verified**
(2026-11-29). See [Production release](#production-release-2026-11-29). The
sections before it record the local candidate as it was verified; their
local results were not release evidence.

## Objective and authorization

Make Pantheon, Frige, Seaxneat and Igor easier to use without changing the
approved visual identity (bold boxed controls, Cormorant and Inter, Abyssal
Ink palette), and make the Knowledge agent's internal-only status explicit at
the inference boundary. The owner authorized local work only: no push, no
deploy, no live model call. The coordinator commits.

## Base revisions

| Repository | Base | Candidate |
| --- | --- | --- |
| stex-suite (`feat/ui-modernization`) | `6b0ffde` (origin/main) | `99faa83` plus the documentation reconciliation |
| stex-igor | `a3789cd` | `7077c2b` |

The Frige stabilization merge (`c38f32f`) is context, not part of this
change. The suite pins the stex-igor candidate commit.

## P12 canvas registration

Owner-supplied 2026-11-29, recorded in the [asset book](../../assets/README.md).

| Item | Value |
| --- | --- |
| Id | P12 "Material canvas", environmental ground (not illustration) |
| Master | `assets/masters/pantheon/pantheon-material-canvas.png`, LFS, stored unaltered, sha256 `1604f7cc82262c3d21ccd50f627ce39358f35bdcf14fa726329fa73acc763d8e` |
| 1536w WebP | sha256 `cef0eb2b323f7333d500883b3c1a329d2fa6a2e0f9529272b7139998f8d7cbc2`; budget 100 KB, 71.5 KB built |
| 768w WebP | sha256 `d00ed1b13e707ccaaae080f83530f7228724d58c295f033924184fb499caa0a3`; budget 30 KB, 6.4 KB built |
| Location | `apps/pantheon/public/media/material/`; copies under stex-igor `apps/igor/public/media/material/` |

`assets:build` does not rebuild the derivatives; the manifest records the
FFmpeg commands. P01, P02, P10 and P11 are untouched; P09 stays reserved.

## Canvas treatment

One opt-in, static `.stex-canvas` rule (design-system `stex.components`
layer) is the only rule that references the texture: 768w by default, 1536w
above 1024 px, Abyssal Ink fallback, no gradient, transparency or fixed
attachment, and no image under `prefers-reduced-data`. `tokens.test.mjs` pins
the existing tokens, the registered paths and the single selector. Measured
text contrast against the brightest 24 px region passes AA (primary 11.9:1,
muted 6.3:1). See [the design system](../DESIGN-SYSTEM.md).

- **Used:** non-instrumental Pantheon pages (Home, Projects, Studios, Graph,
  Activity, deferred studio pages), the Frige library gutters, the Seaxneat
  surround, and Igor's `.igor-work-area` outside the transcript column.
- **Not used:** the Frige workstation, manuscript, source, diff and proof
  panels, Igor's message column, composer, sidebar and Company screen, dense
  tables, forms, dialogs, the splash and the masthead.

## Knowledge internal-only enforcement

- **Rule (final form, stex-igor `53614d0`):** the inference service
  authenticates the calling product server and resolves each turn's route
  from the endpoint, `product` and `operation`.
  - **Addressing fields and headers:** the fields are `agent`, `agentId`,
    `profile`, `gateway`, `recipient`, `task` and `taskId`, at the top level
    or in `operation`; the headers are `x-stex-agent`, `x-stex-profile` and
    `x-stex-task`. Each must be absent or exactly the resolved agent or task.
  - **Knowledge:** `product: knowledge`, or Knowledge named in an addressing
    field or header, gets `403 KNOWLEDGE_INTERNAL_ONLY`.
  - **Other agents:** any other foreign agent or task gets
    `403 ROUTE_NOT_CALLER_CHOSEN`.
  - **Message text is never inspected.** Users may discuss Knowledge or ask
    Igor to consult it.
  - **Second guard:** `turn` also refuses a route whose agent is Knowledge.
  - **Consultation:** Igor's bounded consultation is unchanged. No current
    Frige, Igor, Pantheon or Seaxneat caller sends an addressing field.
  - **First version:** an identifier-match heuristic (`bc9980a`, `4f121dc`),
    replaced by this rule.
- **Vectors audited (local evidence, not committed):** direct selection at
  the inference service (already route-safe; now explicit); the browser
  through Igor's `/igor/api/*` (already enforced, no recipient concept);
  gateway URL or key reaching a browser (already safe, regression test
  added); The Company (Knowledge is configurable, not conversational). The
  Frige and Pantheon relays were not audited beyond the inference contract.
- **Tests:** `services/inference/test/knowledge-boundary.test.mjs` (6) and
  `apps/igor/test/knowledge-boundary.test.mjs` (4) cover the following:
  - ordinary talk and requests to consult are answered;
  - structural addressing is refused with no gateway call;
  - client fields cannot change any product's route;
  - session ids come from the service;
  - consultation sessions cannot be listed, resumed or reached through
    conversation endpoints;
  - model configuration grants no conversational path;
  - Igor's consultation works end to end.

  The negative tests fail without the rule. Contract note:
  [Hermes protocol](../../protocol/hermes/README.md).

## Per-application improvements (before, then after)

| Area | Before | After |
| --- | --- | --- |
| Pantheon content start, instrumental pages (1440) | 168 px (Frige), 213 px (Igor) | 56 px |
| Content start at 390 px | 315 to 323 px | 101 px |
| Frige workstation at 390 px: transcript region | about 40 px | 409 px, one panel at a time through a tablist |
| Frige workstation bordered elements (1440) | about 95 | about 30 |
| Igor header | two Company controls | one, and project context only when relevant |
| Company on phone: save bar | three rows, about 160 px | one row, secondary actions in a menu |
| Company catalog on phone | clipped table | stacked list |
| Library, Eostre, Woden, Seaxneat copy | URIs, hashes, "Refresh vault", "not implemented yet" | one heading and line, details disclosed, "Planned", "Reload contents", practice-mode wording |

The simulated and outage labels are kept. Not re-measured: helper-text
contrast and full keyboard roving for the Company catalog.

## Protected-asset preservation

Gate evidence shows the suite diff against the base touches only three
files under protected paths, all additions: the P12 master and the two
derivatives. The splash, masthead, motion, existing artwork, tokens and the
application registry are not in the diff. In stex-igor the protected changes
are the two derivative copies and the synchronized design-system rule, charter
and token test; `test:stex-igor-sync` passes. No whole-file churn was found.

## Gate results (local Node 24.18.0, not release evidence)

CI pins Node 22.23.5, so these runs do not count as release evidence.
`corepack pnpm test` passed, with gates 25, assets 4, design-system 9,
Pantheon 43, Igor 71 and 92 (one Unix-only skip), Frige 199 (one skip),
inference and Seaxneat 34, Hermes 8, knowledge 29 (two skips), and the
platform pytest, ruff and mypy runs. `typecheck:igor`, `build:igor`,
`build:pantheon`, `test:design-system`, `test:assets`, `test:stex-igor-sync`
and `test:instructions` passed. `verify:splash`, `verify:home`,
`verify:frige`, `verify:igor` and `verify:igor-login` passed, and the gate
runner report checked as current. The 40 px Frige tree rows and session
buttons remain below the 44 px target; this milestone does not claim it.

## Independent review

No blocking findings. Three important findings: (1) the Graph page put its
forms directly on the canvas; (2) the Pantheon tab row has no spare width at
390 px and may clip at 375 and 360; (3) the Company phone save bar's menu
did not close on activation, Escape or outside tap. Minor findings include
off-scale literal pixel values, Company's catalog overflow at exactly 768 px,
a static Retry label, a dead Source/Conversation tab before the graph loads,
and the Eostre descriptor mismatch (documentation reconciled in the Pantheon
charter; `packages/design-system/AGENTS.md` still reads "Image and print
production" and is outside this documentation pass).

## Review fixes

The independent review found nothing blocking, three important findings and
several minor ones. One fix round closed all eight items:

| Finding | Fix |
| --- | --- |
| Graph headings, labels and forms on bare texture (important) | `.page` has an opaque `--stex-bg` surface, so every canvas page shows the texture only in its gutters. The canvas subsection of `DESIGN-SYSTEM.md` now agrees with itself |
| Pantheon tab row had no spare width below 390 px (important) | The tabs wrap instead of scrolling, with 8 px padding. At 390 and 375 px every tab and Company is visible; at 360 and 320 px they wrap; no page scrolls sideways |
| The Company's phone "More" menu (important) | Closes on an item, on Escape (focus returns) and on an outside press. The ledger revision is visible text, not a `title` |
| Off-scale values (minor) | The 7 px tab padding and the 3 px rule now use spacing tokens; literal `44px` is now `--stex-control-height`. No new tokens |
| Company catalog overflow at exactly 768 px (minor) | It stacks below 840 px; no overflow at 768 |
| Retry button's accessible name (minor) | Follows "Retrying…" |
| Frige phone tab inert before a scope loads (minor) | The tab follows the tap until Frige reports its mode |
| Frige 40 px controls (minor) | Tree rows, toggles, session buttons and inputs are 44 px |

Also fixed: the design-system charter's Ēostre descriptor now matches its
pages ("Visual work and print production"). The synced copy is in stex-igor.

**Re-run after the fixes:**

- suite: `test:pantheon` (43), `test:design-system` (9), `test:assets` (4),
  `test:stex-igor-sync`, `test:instructions`, `build:pantheon`,
  `verify:home`, `verify:frige` and `verify:igor`;
- stex-igor: `corepack pnpm test`, `typecheck:igor` and `build:igor`.

All passed. Captures after the fixes are in the local evidence folder (not
committed). A second review round was not needed: every finding came from
round one and is fixed, with its tier re-run.

## Final stabilization (owner brief, 2026-11-29)

- **Knowledge authorization:** made structural (see above).
- **Phone chrome:**
  - On instrumental pages at 599 px and below, Pantheon shows one 48 px bar
    with a "Pantheon menu". It opens every destination and Company as 44 px
    items: `aria-expanded`, `aria-current`, Escape restores focus, an outside
    press or focus moving away closes it. Without script the full list stays
    visible.
  - Composed Igor merges its header into one thread bar: drawer, title, new
    conversation and an options disclosure.
  - Chrome above the first message is **105 px** at 320, 360 and 390 px,
    down from about 206 to 249.
  - Standalone Igor is 137 px, its protected masthead unchanged.
  - Frige's phone panel tabs start at 93 px, down from 143 to 187.
- **Igor composer:** with the keyboard open the composer and last message
  stay visible. Long messages do not overflow, and a failed reply's Retry
  works. A suspected double-send was a test-harness artifact: the real
  composer sends one request per Enter or click.
- **Frige scenarios on a phone:** pass at 390 and 360 px. They covered no
  book open, a populated book, unsaved edits, a pending proposal, proofs
  before and after a real build and on failure, and a composer draft.
  - Fixed: a failed build request now opens its log.
- **Seaxneat:** a populated disposable project, run offline. It covered
  create, simulator proposals, three revisions, diff, preview start and stop,
  restore, and a broken build.
  - Fixed: Restore is disabled on the current revision, which previously
    surfaced a raw git error.
- **Pantheon density:** reviewed. Nothing useful was removed.
- **Second independent review and keyboard and accessibility audit:** no
  blocking findings; release-ready. The two important findings are fixed:
  - Frige's toolbar More menu now closes on Escape and returns focus;
  - the new chevron transitions respect reduced motion.

  Igor's Copy reply and Retry buttons reach 44 px on touch screens. These
  checks pass:
  - focus order, focus trapping and restoration in drawers and dialogs;
  - tab and menu ARIA states;
  - reduced motion on the splash and home;
  - P12 on 11 routes at three widths, with no text on bare canvas.
- **Merge of the owner's Frige stabilization branch** (`c38f32f`): complete.
  Two later deliberate edits are the "Markdown" label and the phone-aware
  verifier clicks.
- **Gates, all passing (local Node 24, not release evidence):**
  - suite `pnpm test`;
  - stex-igor test, typecheck and build;
  - Pantheon build;
  - design-system, assets, sync and instruction checks;
  - `verify:splash`, `verify:home`, `verify:frige`, `verify:igor` and
    `verify:igor-login`;
  - `run-gates --repo all` 25 of 25, report `CURRENT`;
  - protected assets unchanged;
  - release dry runs for both archives.

## Limitations

- **Local only:** synthetic data and a fake inference transport; no hosted
  run or live model yet.
- **Not exercised in the browser:** Igor Retry and the Frige proposal
  buttons, which the verifiers cover.
- **Small touch targets remain** at 40 px or less: Igor's options summary and
  "Make this a working session"; Company "Discard changes"; Frige's quiet
  buttons, Attach and dialog buttons; the motion toggle; the standalone
  Igor brand link.
- **Igor's working-session dialog** opens with focus on Cancel, not the
  objective field.

## Owner decisions (2026-11-29)

| Decision | Outcome |
| --- | --- |
| Canvas around the Frige library | Retain |
| Boxed desktop Company link | Retain |
| Seaxneat's opaque work region, canvas around it | Retain |
| Release | Merge and deploy after verification |

## Production release (2026-11-29)

The owner authorized merging and deploying after verification.

**Revisions and CI.**

- stex-igor PR 21 was fast-forwarded to `main` at `d56709a` and deployed as
  Igor generation 31.
- Suite PR 31 merged as `27cebea`, whose tree is identical to the
  CI-verified `7e9f511`. Pantheon generation 6 was built from it and
  installed by hand.
- Trusted CI on the PR (Node 22.23.5, exact Igor `d56709a`) passed 25 of 25
  checks, and "Require release evidence" reported `CURRENT`. stex-igor CI
  passed on the PR and again in the deploy workflow.

**Recovery.** A disk snapshot was taken before the release, and a fresh
studio backup before the Pantheon install. The previous releases (Igor
generation 30, Pantheon generation 5) remain on disk, and the installers
roll back with `--allow-downgrade`.

The first Pantheon install attempt stopped before changing anything. Its
deployment bundle had been archived with CRLF line endings because the
release worktree's submodule lacked `core.autocrlf=false`. The bundle was
rebuilt, checked free of CRs, and installed.

**Production checks.**

| Check | Result |
| --- | --- |
| Installed revisions | Igor generation 31 `d56709a`, Pantheon generation 6 `27cebea`; all ten services active, three gateways routed |
| Signed-out gates | Login 200; API 401; pages and assets 303 to sign-in |
| Data preserved | Users file hash, conversation count and both canonical manuscript tree hashes identical to the pre-release baseline |
| Knowledge direct access | `403 KNOWLEDGE_INTERNAL_ONLY` for a body field and for a header, with no model call |
| Signed-in navigation | Home, Projects, Studios, Graph and Activity render; Ēostre and Woden show "Planned"; the boxed Company link is present |
| P12 delivery | `200 image/webp` on Pantheon (`/media/material/…`) and Igor (`/igor/media/material/…`); content sits on opaque surfaces |
| Igor composed, 390 px | 105 px to the first message; the Pantheon menu and conversation options open and close (Escape); the composer stays visible at 390×420 |
| Igor standalone, 390 px | 137 px (protected masthead); the same conversation appears, so ownership holds |
| Igor reply | One free-mode turn answered over the remote transport |
| Frige, disposable book | Phone tabs show one panel at a time; a real proof was built and rendered; the More menu closes on Escape with focus restored |
| Seaxneat | Honest deferred state ("Not available yet.") |

The temporary account's conversation and its disposable book were deleted.
The users file was restored byte-identical.

**Limits.**

- No paid inference was run, so Frige turns, working-session turns and the
  Knowledge consultation were not exercised in this release. Trusted CI and
  D-032's production acceptance cover them.
- Remaining small touch targets and the working-session dialog's initial
  focus are listed under Limitations above.
