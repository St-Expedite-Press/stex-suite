# STEX protocol

This directory contains the shared contracts between Pantheon presentation,
capability engines, and Igor services. Product code must not use another product's private storage,
runtime memory or implementation modules as an integration API.

- `vault/` defines the user-wide knowledge-base boundary.
- `texgraph/` defines the existing, product-specific editorial turn contract.
- `hermes/` defines the product-neutral v1 remote-Hermes turn envelope, and
  the MVP retrieval brief, retrieval result and tooling selection (specified
  only, H1.1).
- `projects/` defines `stex.projects.summary.v1`, the read-only project
  summaries each studio serves for Pantheon's project lists.
- `applications/` holds the versioned application registry (v2 is current).
- `platform/` defines the platform API: the merged project list, the Suite project
  directory (first slice, H1.2), workspace routes and the platform actor.
- `igor/` defines `stex.igor.conversations.v1` and the renderer interface,
  including Pantheon's handoff and HTTP composition, and the MVP decision,
  association and job records (specified only, H1.1).
- `context/` defines engine source exports and explicit Igor context consent.
- `knowledge/` defines metadata observations and reconstructible projections,
  and the MVP ingestion event (specified only, H1.1).
- `seaxneat/` defines `stex.seaxneat.workspace.v1`, the composed website
  workspace's engine API.
- `frige/` specifies publishing v1 and the extracted legacy books v1 compatibility boundary.
- `workspace/` defines `stex.workspace.v1`: saved workspaces, their atomic
  operation batches, the widget registry and studio presets, and Igor's
  `stex-workspace` operation block (D-033).

Contracts are versioned before two products rely on them. They describe data
ownership and failure behavior; they do not grant authority.

The [resource model](../docs/architecture/resource-model.md) records current
record owners and candidate envelopes for knowledge, retrieval, connectors
and bounded runs. It identifies the proof needed before those interfaces
are added here.

The [platform transition](../docs/PLATFORM-TRANSITION.md) records the implemented
publishing, contextual Igor, and optional metadata knowledge boundaries.
Existing registry, project, Igor and Hermes versions keep their meaning.

Architecture authority remains [WHITEPAPER.md](../docs/WHITEPAPER.md).
STEX-owned application backends target Python/FastAPI and typed Python
contracts under the [migration plan](../docs/PLATFORM-TRANSITION.md#python-backend-migration).
The current Node implementations remain transitional; a language migration
does not authorize breaking a versioned contract or moving engine ownership.
Obsidian is the required direct human-facing knowledge integration under its
[future gate](../docs/PLATFORM-TRANSITION.md#direct-obsidian-integration).
Current metadata projections and the read-only vault boundary do not complete
actual-vault sync. Neither migration is implemented in this release.
