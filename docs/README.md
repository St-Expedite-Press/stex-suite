# STEX documentation index

This page lists where each current document lives and what it is the
authority for. A document's status is one of:

- **current:** true of the code today;
- **target:** the approved MVP destination;
- **history:** a past record, kept for provenance.

Where two documents seem to disagree, the authority column decides. The
engineering rules themselves live in the [root charter](../AGENTS.md).

## Start here

| Document | Authority for | Status |
| --- | --- | --- |
| [MVP specification](product/mvp.md) | What the first release must do, and the rules every task implements (D-038) | target |
| [Handbook program](program/HANDBOOK-PROGRAM.md) | Task graph, gap ledger, open owner questions and handoff for reaching the MVP | current |
| [Status](STATUS.md) | Capabilities and release claims as they stand | current |
| [Decisions](program/DECISIONS.md) | Decisions with lasting effect, D-001 onward | current |
| [Developer guide](DEVELOPER-GUIDE.md) | Prerequisites, commands, configuration and tests | current |
| [Verification index](verification/README.md) | Acceptance evidence, one report per increment | current |

## Product and architecture

| Document | Authority for | Status |
| --- | --- | --- |
| [Whitepaper](WHITEPAPER.md) | Directory map, ownership and deployment boundaries | current |
| [Platform transition](PLATFORM-TRANSITION.md) | The Python migration gate and the direct Obsidian integration gate | current |
| [Resource model](architecture/resource-model.md) | Cross-application references and the gates for new persistent stores | current |
| [Skill-first architecture](architecture/skill-first.md) | Agents, skills, tools and automations (D-034) | current |
| [Second-brain reference](architecture/second-brain-reference.md) | Knowledge and second-brain design reference | current |
| [Seaxneat assessment](architecture/seaxneat.md) | Seaxneat's local slice and isolation gate. Seaxneat is deferred in the MVP | current |
| [Frige editorial systems](program/frige-editorial-systems.md) | Frige editorial design notes | current |
| [Design system](DESIGN-SYSTEM.md) | Visual roles, tokens and components | current |
| [User manual](USER-MANUAL.md) | How the shipped interface is used | current |

## Contracts

Versioned contracts live under [`protocol/`](../protocol/README.md). Each
owner's README is the authority for its routes, payloads and error codes.

| Owner | Contract README |
| --- | --- |
| Applications registry | [protocol/applications](../protocol/applications/README.md) |
| Context envelope | [protocol/context](../protocol/context/README.md) |
| Frige | [protocol/frige](../protocol/frige/README.md) |
| Hermes and inference | [protocol/hermes](../protocol/hermes/README.md) |
| Igor | [protocol/igor](../protocol/igor/README.md) |
| Knowledge | [protocol/knowledge](../protocol/knowledge/README.md) |
| Platform API | [protocol/platform](../protocol/platform/README.md) |
| Projects | [protocol/projects](../protocol/projects/README.md) |
| Seaxneat | [protocol/seaxneat](../protocol/seaxneat/README.md) |
| TexGraph | [protocol/texgraph](../protocol/texgraph/README.md) |
| Vault | [protocol/vault](../protocol/vault/README.md) |
| Workspace | [protocol/workspace](../protocol/workspace/README.md) |

The MVP adds new contracts for decisions, retrieval, tooling selection, jobs
and receipt events (task H1.1). Until they land, the MVP specification
describes them.

## Program records

| Document | Authority for | Status |
| --- | --- | --- |
| [Handoff](program/HANDOFF.md) | Where to resume work | current |
| [Risks](program/RISKS.md) | Open risks | current |
| [Igor workspace program](program/IGOR-WORKSPACE.md) | Milestones M0–M3 of D-033 | history |
| [Master plan](program/MASTER-PLAN.md), [progress](program/PROGRESS.md), [integration ledger](program/INTEGRATION-LEDGER.md), [persistent workspaces](program/PERSISTENT-WORKSPACES.md) | Earlier program waves | history |

## Reference and archive

| Document | Authority for | Status |
| --- | --- | --- |
| [Code annotations](reference/CODE-ANNOTATIONS.md) | Annotation conventions | current |
| [Source and asset rights](SOURCE-RIGHTS.md) | Distribution scope, provenance and notices | current |
| [Naming archive](archive/naming/naming-inventory.md) | The naming consolidation and directory migration | history |

## Planned layout

The MVP target adds `docs/operations/` for verified runbooks and
delegation roles, and `docs/decisions/` for decisions with explicit
supersession. Documents move there through the migration ledger (task H0.2),
with links kept working. Until then, the paths above are authoritative.
