# Pantheon presentation charter

**Scope:** this application, including platform-owned Frige and Seaxneat
workspaces. Supplements the [root charter](../../AGENTS.md). Read the
[application README](README.md), [visual charter](../../packages/design-system/AGENTS.md)
and contracts crossed by a change.

Pantheon owns the common user environment, navigation, workspace composition
and presentation state. Engines retain canonical source, Git history,
operations and validation. Use versioned HTTP APIs; never import private engine
modules or open engine files. Igor's private renderer is composed over HTTP,
not copied into this public repository. The optional knowledge journal is
owned by its service, not a replacement project store.

Hosted identity comes from Igor's password session. Pantheon removes
untrusted actor headers before routing and supplies a D-028 assertion
only to an engine that verifies it. Keep project access checks with the
engine. The admitted account selects its own knowledge journal through
the knowledge service.

The opt-in project and conversation picker inherits Igor's session gate.
Read Suite projects through Igor's scoped directory route and conversation
summaries through Igor's existing list. Render owner text inertly, construct
links from validated IDs, and keep Frige's book access with Frige. Starting
with Igor sends an explicit project and book choice to Igor's owner route.
Retry that choice with the same key and navigate only to the verified
conversation route. The command center is the default Home pending picker
acceptance.

Preserve the approved Blakean splash and byte-identical artwork, responsive
composition, masthead/motion behavior, Romantic Instrumentalism, typography
and shared design tokens. Do not regenerate art, add account flows, or redesign
approved navigation during integration. Local Sign in remains credential-free;
hosted Igor's authentication is a separate boundary. Deferred studios stay
honestly deferred; never invent data or operations.

TypeScript/React is appropriate for frontend work; Frige's existing plain
JavaScript workstation remains supported. Its presentation must also preserve
the [Frige invariants](../frige/AGENTS.md): source bytes, visible proposals,
explicit acceptance, stale-write refusal and real compiler-derived proofs.
Python/FastAPI is the future backend target in the root plan, not a release
rewrite. Obsidian is the first-class future knowledge interface; do not build
sync or move engine state into a vault as part of presentation work.

The company (agent configuration) is shared and owned on the VM by the
inference service. Pantheon only links to Igor's Company screen: the shell's
global "Company" utility link, and each workspace's menu entry with its
`?app=` filter. It never stores, proxies with a secret, or duplicates model or
persona settings.

The P12 environmental canvas is opt-in through the design system's single
`.stex-canvas` rule and is limited to editorial surrounds: non-instrumental
Pantheon pages, studio entrances, empty gutters and Igor's conversational
surround outside the message column. Never place it behind manuscripts,
source, code, proofs, generated sites, dense tables, forms, composers,
dialogs, the splash or the masthead; cards and controls stay opaque. Do not
add a second rule that references the texture. Deferred studio descriptors
are one source: Ēostre reads "Visual work and print production" and each
deferred page says "Planned. Not available yet."

Keep generated previews opaque/sandboxed, Markdown inert, credentials
server-side, API paths bounded and foreign origins refused. Preserve unsaved
draft protection, global navigation, focus restoration, keyboard operation,
reduced motion and honest unavailable states.

From the suite root run `corepack pnpm test:pantheon` and
`corepack pnpm build:pantheon`; follow with affected disposable browser checks
(`verify:splash`, `verify:home`, `verify:frige`, `verify:platform`, `verify:igor`
or `verify:knowledge`) and the root integration gates. Report actual results
and limits; a screenshot alone is not workflow evidence.
