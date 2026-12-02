# Pantheon

The common STEX web environment: public splash, command center, workspace
presentation, and same-origin engine proxies. Pantheon owns no engine state.
The [transition plan](../../docs/PLATFORM-TRANSITION.md) defines the staged
destination. Seaxneat and Frige have platform-owned workspaces. Igor's private
renderer is composed in the same shell through a versioned HTTP descriptor;
its conversation service remains the record owner. An optional local knowledge
journal supplies the Graph view without taking ownership of engine state.
React/TypeScript remains the frontend stack. Current Node application-backend
logic is transitional under the
[Python/FastAPI migration plan](../../docs/PLATFORM-TRANSITION.md#python-backend-migration);
the release preserves the existing implementation and presentation.

| Route | Behaviour |
| --- | --- |
| `/` | Public splash (`public/index.html`) |
| `/home/` | Command center by default. With `STEX_PANTHEON_PICKER=1`, opens the project and conversation picker |
| `/command-center/` | Command center while the picker is enabled |
| `/workspace/` | Opt-in composable workspace: renders the actor's saved workspace `home` (`stex.workspace.v1`) as a 12-column grid of registered widgets (`projects.navigator`, `igor.conversation`, `frige.manuscript`); stacked below 900 px. Direct preview route. Honest unavailable state when the platform API is down. Code: `public/workspace/` (plain ES modules), `src/workspace-relay.mjs` |
| `/api/platform/v1/workspaces/…` | Relay to the platform API (`/api/v1/workspaces/…`): `GET` for `widgets`, `{id}`, `{id}/revisions`; `POST` only for `{id}/operations` and `{id}/restore` (same-origin JSON, 32 KiB). Client actor headers are dropped; the admitted D-028 actor is asserted (hosted). Other methods `405`, other paths `404`. Contract: [protocol/workspace](../../protocol/workspace/README.md) |
| `/projects/` | Every project in the active studios, newest first |
| `/studios/` | The four studios with their registered state and project counts |
| `/graph/` | Optional source/provenance and user-context projections; honest disabled state by default |
| `/activity/` | Honest "not built yet" page |
| `/home`, `/projects`, … | `308` to the trailing-slash route |
| `/frige/` | Platform-owned publishing library, or workstation for `?book=…`; `/frige/api/…` proxies the engine |
| `/workspaces/seaxneat/` | Pantheon-owned website workspace, using the versioned Seaxneat API |
| `/seaxneat/` | `308` to `/workspaces/seaxneat/`; query preserved; `/seaxneat/api/…` remains the engine proxy |
| `/igor/`, `/igor/new`, `/igor/c/<id>` | Shared-shell Director view; private Igor renderer, API, assets and session remain served over the loopback proxy |
| `/eostre/`, `/woden/` | Deferred studio pages in the same shell |
| `/texgraph/`, `/screenlab/`, `/novelgraph/` | `308` compatibility redirects |
| `/design-system/…` | `@stex/design-system` `src`, `fonts`, `brand`, `icons`, `specimen` folders only |
| `/media/…` | Splash, masthead, and studio-emblem derivatives (Git LFS); byte ranges supported |
| `POST /api/igor/turn` | Retired: `404`. Igor turns belong to `stex-igor/apps/igor` |
| `/api/applications` | The versioned application registry |
| `/api/books…` | Compatibility proxy to Frige's `/api/stex/legacy-books/v1…`; no local storage access |
| `/api/knowledge/v1…` | Optional knowledge view, source acceptance, relationships, withdrawal, export and erasure |

```powershell
corepack pnpm dev:pantheon          # http://127.0.0.1:4300/ (STEX_PANTHEON_PORT)
corepack pnpm run test:pantheon
corepack pnpm build:pantheon        # TypeScript + workspace production bundle
corepack pnpm verify:platform       # real dev:alpha and disposable Next.js workflow
corepack pnpm verify:splash         # browser checks; need Chrome or Edge
corepack pnpm verify:home
corepack pnpm verify:igor           # handoff into Igor; needs `corepack pnpm build:igor`
node scripts/verify/verify-project-directory.mjs --igor-root <checkout> --editorial-out <directory>
corepack pnpm verify:knowledge      # disposable knowledge lifecycle and four Chrome viewports
```

Design rules are in [docs/DESIGN-SYSTEM.md](../../docs/DESIGN-SYSTEM.md);
assets and their focal regions are in [assets/README.md](../../assets/README.md).

## Splash

The ceremonial entrance: the P10 loop over the P01 still, with a live HTML
panel (emblem, "St. Expedite Press Presents:", wordmark, laurel rule,
tagline, **Sign in**).

- **Sign in is not authentication.** It links to `/home/` and creates no
  session or stored credential; the panel says *Local workspace · single
  user*. Real accounts need an authorised identity milestone.
- **Composition.** There are three layouts:
  - **Overlay** (landscape with room, at least 900 × 640 and aspect ≥ 5:4). The
    art covers the viewport and the panel sits in a region computed from the
    artwork's cover geometry: at or below artwork y 0.52 and right of x 0.42.
    That keeps both figures, the reaching hand, and the gaze between them
    visible on any screen shape. When the region is short (wide laptop browser
    windows), the panel drops the emblem, then the laurel rule. The wordmark
    and Sign in always stay.
  - **Split** (short landscape, such as phones turned sideways or small
    windows). The art sits beside the panel.
  - **Stacked** (portrait). The art is a 16:10 band above the panel.

  In every layout, Sign in is visible without scrolling.

## Project and conversation picker

Set `STEX_PANTHEON_PICKER=1` for Pantheon and open `/home/` in a paired
local stack with Igor's Suite directory bridge enabled. **New conversation**
opens Igor's blank composer. The two lists load and retry independently.
Projects come from `GET /igor/api/directory/v1/projects` using the
[Suite directory contract](../../protocol/platform/README.md#project-directory-v1).
Recent conversations come from Igor's existing
[conversation list](../../protocol/igor/README.md#endpoints) and show up to eight
unarchived entries. Select a linked book to open it in Frige, which checks
its own access. **Start with Igor** opens a conversation for that book through
`POST /igor/api/directory/v1/start`. Igor checks the project and records the
association. A retry uses the same request key for the selected book.

In hosted mode the existing Igor password sign-in returns to `/home/` through
the fixed `/igor/picker` route. **Command center** opens `/command-center/`.
Unset the flag to return Home and hosted sign-in navigation to their defaults.

## Command center

The editorial pages share one shell (`src/pages.mjs`, `public/shell.css`): a
masthead playing P11 over the P02 still, then the tabs Home, Projects, Studios,
Igor, Graph, and Activity. Instrumental workspaces use a compact header.

- **Masthead.** At 1100 px and wider, the art fades out under the brand, so
  the wordmark never sits on visible art. Light text over this art fails
  contrast everywhere except its outer edges. Narrower screens put the brand
  on its own row above the art. The art takes at most 20% of the viewport
  height. Desktop widths show a 6.7:1 stripe around the face, arm, and sun;
  phones show a 4:1 window.
- **Projects** come from each active studio's `stex.projects.summary.v1`
  endpoint ([protocol/projects](../../protocol/projects/README.md)). The
  browser (`public/projects.js`) first asks the Python platform API for the
  merged list ([protocol/platform](../../protocol/platform/README.md)) through
  Pantheon's read-only `/api/platform/v1/projects` route; if that fails or
  answers anything unexpected, it polls each studio through the proxy as
  before. `<html data-projects-source>` records which path rendered. Pantheon
  stores nothing. A studio that does not answer within 2 seconds is named as
  not responding; the others still show. With no projects, the page offers to start one in
  Frige or Seaxneat.
- **Igor** is the user-facing name of the STEX assistant, the Pantheon
  Director (Hermes internally). Its conversations live in the Igor application
  ([apps/igor](../../stex-igor/apps/igor/README.md)). Pantheon composes its
  renderer at `/igor/` and proxies its API/assets/session. The
  home composer hands a message off: `public/igor.js` posts it to
  `/igor/api/conversations` with one idempotency key per message text, then
  navigates to the returned route at once, before Igor has answered. A
  failed handoff stays on `/home/` and says why. Messages are limited to
  6,000 characters. Pantheon holds no inference secret, stores no
  conversation, and never calls the inference service itself
  ([protocol/igor](../../protocol/igor/README.md)).

## Motion and serving

- **Motion.** Pages load only still images. `motion.js` starts a loop unless
  the visitor prefers reduced motion, has data saver on, or paused motion
  earlier. One choice, `stex.pantheon.motion` in `localStorage`, covers the
  splash and the masthead. Loops pause when the tab is hidden or the art is
  off-screen. **Pause motion / Play motion** is always available. Without
  JavaScript the stills, links, and tabs still work.
- **Video sources** declare the exact codec strings the build recorded in
  `assets/manifest.json`; a test fails if a page drifts from them.
- **Serving.** Static files revalidate by ETag, honour single byte ranges
  (Safari needs them to play video), and send `nosniff`.

## Browser verification

Both scripts drive an installed Chrome or Edge over the DevTools protocol with
no extra dependencies (`scripts/verify/browser/devtools.mjs`), and write screenshots
and `report.json` to the system temp folder, or to `--out <dir>`.

- `verify:splash` covers 15 viewports from 320×568 to 2560×1080, including
  real browser windows such as 1366×657. It checks the panel against the focal
  regions, font loading, the Sign in target and its visibility, overflow, loop
  playback and wrap, keyboard order and focus, pausing and its memory, zero
  video under reduced motion, and the no-JavaScript fallback.
- `verify:home` starts an isolated stack with disposable data: real Frige
  with a synthetic book, a labelled Seaxneat stub, and no Igor. Across 9
  viewports it checks overflow, the masthead's share of the
  viewport, the face, fingertips, and sun staying visible, the brand never on
  visible art, and stray "null" text. It also checks project order, status
  text and links, studio counts, the Projects table, a studio that is down,
  the Igor handoff when Igor is not running, keyboard order, and motion.
  `verify:igor` covers the full handoff and the Igor application.
- `verify:frige` uses a synthetic manuscript, a local inference stub and
  LuaLaTeX. Its workflow covers source, design and conversation conflicts,
  recovery controls, and a compiler-derived proof across five viewports.
  [Workstation stabilization evidence](../../docs/verification/frige-workstation-stabilization.md)

## Settings

| Variable | Purpose |
| --- | --- |
| `STEX_PANTHEON_PORT` | Port (default 4300) |
| `STEX_FRIGE_URL`, `STEX_SEAXNEAT_URL`, `STEX_IGOR_URL` | Application origins to proxy (loopback HTTP only; Igor defaults to `http://127.0.0.1:4330`) |
| `STEX_PLATFORM_URL` | Python platform API origin for `/api/platform/v1/projects` (loopback HTTP only; default `http://127.0.0.1:4340`). Only listed read-only paths are forwarded, with no browser headers. Only a `200` JSON answer is relayed; any other status, redirect, compressed or over-4 MB body, timeout (5 s) or connection failure answers `502` |
| `STEX_KNOWLEDGE_DATA_DIR` | Opt-in knowledge metadata journal directory; unset means disabled. Use an ignored path such as `services/knowledge/.local-data` resolved from the repository root |
| `STEX_PANTHEON_PICKER` | Set to `1` to preview the project and conversation picker on Home |
| `STEX_IGOR_BOOK_SESSION_SECRET` | Separate shared secret for the opt-in book conversation relay. Set the same value in Pantheon and Igor, with at least 32 characters. The hosted gate and platform actor secret are also required. |
| `STEX_PANTHEON_PUBLIC_ORIGIN` | Hosted mode (see below); unset means local only |
| `STEX_PANTHEON_DEFERRED` | Comma-separated studio ids this host shows as deferred and never proxies (for example `seaxneat`); Igor cannot be deferred |

Use `STEX_PANTHEON_PORT` to select the local shell port. Books-directory configuration
belongs to Frige, including its `STEX_BOOKS_DIR` compatibility fallback;
Pantheon ignores these filesystem settings.
`corepack pnpm dev:alpha` sets the ports and application origins for the local
stack and inherits an explicitly selected knowledge directory.

Knowledge remains disabled unless `STEX_KNOWLEDGE_DATA_DIR` is explicitly set.
For a portable PowerShell example, see the [developer guide](../../docs/DEVELOPER-GUIDE.md).

### Hosted mode

With `STEX_PANTHEON_PUBLIC_ORIGIN` set to an https origin, Pantheon also
answers requests for that host (it still listens on loopback, behind a
tunnel). Pantheon holds no accounts: Igor's password sign-in is the only
sign-in ([D-023](../../docs/program/DECISIONS.md#d-023--hosted-pantheon-uses-igors-accounts-as-its-sign-in)).

- A public request is admitted only when Igor, asked over loopback at
  `STEX_IGOR_URL`, confirms a password-mode session for its cookie
  (`src/hosted.mjs`). Pages without one redirect to Igor's sign-in; other
  requests get `401`. If Igor cannot answer, or is not in password mode,
  the answer is `503`.
- Only sign-in requests pass without a session: `/igor/login`,
  `/igor/api/session`, and the files the sign-in page loads.
- Requests from another site or naming another `Origin` are refused.
  Admitted requests are rewritten to Pantheon's loopback address, so Igor
  and the engines keep their loopback-only checks. Igor's session cookie is
  removed before any request reaches a non-Igor application.
- Loopback requests without proxy headers (health checks) keep local
  behaviour.
- **Actor ([`stex.platform.actor.v1`](../../protocol/platform/README.md#platform-actor-v1)).**
  Pantheon deletes `x-stex-actor`, `x-stex-actor-role` and
  `x-stex-platform-token` from every incoming request in every mode. With
  `STEX_PLATFORM_ACTOR_SECRET` set (at least 32 characters; a shorter value
  refuses startup in any mode), it sets all three on requests proxied to
  Frige (including the legacy `/api/books` proxy and the knowledge
  `/accept` engine fetches) for the signed-in user. Pantheon uses the
  username directly when it is visible ASCII, 1 to 128 characters, and
  outside the reserved digest format. Other valid usernames use a stable
  digest. A role other than `owner` becomes `member`. Hosted with the secret
  unset, Pantheon logs one startup warning and omits the actor headers.
  Local mode sends nothing. The actor grants no access.
- **Knowledge is personal.** Hosted, each username has its own journal at
  `STEX_KNOWLEDGE_DATA_DIR/people/<username digest>/`,
  opened on first use. At most 32 journals stay open (idle ones are
  closed, releasing their lock; a request that would need a 33rd while all
  are in use gets `503`). A journal that cannot open fails for that person
  only. A hosted request with no signed-in user gets `401`. A journal that
  existed in the root of that directory before this change is never moved,
  rewritten or deleted: set `STEX_KNOWLEDGE_LEGACY_OWNER` to a username to
  give it to that person, otherwise nobody reaches it and
  `GET /api/knowledge/v1` adds `legacyJournal: "unassigned"`. Local mode is
  unchanged (one journal, in place).

`corepack pnpm release:pantheon` builds the self-contained release (Pantheon
and Frige, no manuscripts or local state). The private stex-igor repository
holds the VM installer, units and runbook. See the
[hosted evidence](../../docs/verification/hosted-pantheon.md).

## Composed Igor and project knowledge

`public/igor-interface.js` reads `GET /igor/api/interface`
(`stex.igor.interface.v1`), validates the descriptor and loads its same-origin
JavaScript/CSS assets. No private renderer source is copied into the public
suite. The shared shell supplies navigation; Igor supplies a compact toolbar,
conversation UI and approved project-context selection. Page CSP preserves
Igor's prohibition on remote Markdown images. A missing/malformed build shows
an explicit unavailable state. Standalone Igor retains its own masthead and
hosted sign-in behavior.

Graph uses `services/knowledge` through `src/knowledge-api.mjs`. Explicitly
accepted engine events update source metadata/provenance and user-context
views in one durable journal. Assertions and inferred relationships remain
distinct; inferences need evidence and confidence and can be corrected or
rejected. Project choices come from real engine summaries, while relationship
subjects are chosen from accepted projects. **Project knowledge** links in
Frige and Seaxneat open `/graph/?project=<reference>` with that project selected.
Owner access/revision checks run before sources are marked current:
at most 40 checks, four concurrently, under a six-second deadline. Failed or
unchecked references remain unavailable. The graph stores no source text,
transcripts, credentials or engine operational state.

Users can withdraw consent, renew it after fresh checks, export the journal,
or erase it. Accepted relationships with current evidence can be previewed
and explicitly sent to Igor as the exact normal user message shown. Source
access is rechecked before that handoff. No automatic graph inference,
transcript mining, engine writes or runtime tools are enabled. See the
[knowledge contract](../../protocol/knowledge/README.md). These workflows are
tested locally; current merge and deployment evidence
belongs in [the release report](../../docs/verification/platform-release.md).
Obsidian is the required direct human-facing knowledge integration. The
metadata Graph does not implement actual-vault synchronization; that remains
the [separate required gate](../../docs/PLATFORM-TRANSITION.md#direct-obsidian-integration).

## Website workspace

Presentation lives in `workspaces/seaxneat`; `build:pantheon` produces the
ignored `dist/workspaces/seaxneat.js` and `.css`, served through the explicit
`/workspace-assets/` allowlist. The common shell retains navigation and motion
controls. The client holds transient selection and display state only. It
calls [`stex.seaxneat.workspace.v1`](../../protocol/seaxneat/README.md) through
`/seaxneat/api/stex/workspace/v1`, never imports the engine store, and handles
failed initial builds with no validated revision. Pending proposals survive
reload and dismissal is saved by the engine. Generated preview frames allow
scripts but have opaque origins; their HTTP responses also carry sandbox CSP.

## Environmental canvas

Editorial pages (home, projects, studios, graph, activity, deferred studios, the
Seaxneat workspace surround) opt in to the design system's `.stex-canvas` (P12) on
`<body>`; cards, lists, forms and the Seaxneat work region stay on opaque surface
tokens. The splash, masthead and instrumental pages never use it. Instrumental
pages (Igor, Frige workstation) share one brand-and-navigation row.
