# Hermes turn contract v1

`stex.hermes.turn.v1` is the product-neutral, server-side contract for a turn
sent to a separately hosted Hermes service. It is not a provider contract and
does not grant Hermes filesystem, vault, shell, database, or canonical-state
authority.

The STEX inference service is the only application-facing client. Browsers
send requests to their product server; product servers call the authenticated
inference service; only that service may contact a remote Hermes host. The
default local transport is deterministic and never makes a network request.

## Request

The JSON request schema is in `schema.v1.json`; the response schema is in
`response.schema.v1.json`. A request has a stable `requestId`, a
lower-case product id, a bounded conversation, an operation (`conversation`,
`proposal`, `edit`, or `cancel`), untrusted structured context, and explicit
`budget.maxContextChars`, `budget.maxOutputChars`, and `budget.timeoutMs`.
The gateway refuses values above its local limits before choosing a transport.

Igor may send `context.projectBinding` for a conversation started from a
selected book. It contains the Suite `projectId`, association `revision`,
and the Frige `book.reference` and `book.title`. Igor obtains the metadata
after rechecking the signed-in account's current directory access. It is
untrusted context for reasoning. Source reads and operations still go through
the owner of the source or operation.

## Response and failures

Responses repeat the contract and request id, return `completed` or
`cancelled`, ordered events (`message`, `proposal`, or `status`), and usage
metadata. The gateway rejects malformed, unordered, or over-budget replies.

`UNAUTHORIZED`, `INVALID_REQUEST`, `UNKNOWN_CONTRACT`, and
`CONTEXT_TOO_LARGE` are local validation results. Remote failures are
classified as `UNCONFIGURED`, `CANCELLED`, `HERMES_TIMEOUT`, `HERMES_AUTH`,
`HERMES_UNREACHABLE`, `HERMES_UNAVAILABLE`, `HERMES_MALFORMED`, or
`HERMES_OUTPUT_TOO_LARGE`. No error includes an authentication token.

Knowledge is internal-only, and the route of a turn is never the caller's
choice. The service authenticates the caller, then resolves the agent, profile,
gateway, task and model itself from the endpoint, `product` and
`operation.kind`. A request's structured addressing is validated, not
inspected for words: the fields `agent`, `agentId`, `profile`, `gateway`,
`recipient`, `task` and `taskId` (top level or in `operation`) and the
`x-stex-agent`, `x-stex-profile` and `x-stex-task` headers must be absent or
name exactly the agent or task the request resolves to. Naming Knowledge there,
or sending `product: knowledge`, is refused with `403 KNOWLEDGE_INTERNAL_ONLY`;
naming any other agent or task is refused with `403 ROUTE_NOT_CALLER_CHOSEN`;
both before any upstream call. Message text, titles, context and payloads are
never examined, so users may discuss Knowledge or ask Igor to consult it. Only
Igor's bounded consultation, below, reaches Knowledge. The additions are
refusals and do not change the v1 request or reply shape.

The v1 contract does not replace TexGraph's versioned scope-turn contract.

**Director proposals in a scope turn** (program Wave 4,
[D-017](../../docs/program/DECISIONS.md)). The inference service's
scope-turn adapter sends trusted instructions, before the untrusted
context, telling the director how to propose: one fenced `stex-proposal`
block of JSON at the end of its prose reply. The adapter reads that block
into the v3 reply's existing `changes` and `layout` fields, keeping only the
pieces the turn offered, and a layout change only in a section or piece
conversation. It removes the block from the prose and says in the reply what
it set aside. Frige validates both fields as before, and nothing changes
until the author accepts. A reply cut short at its output limit proposes
nothing, and neither does a simulated reply. A remote reply's `meta.model`
names the model the turn requested (the task's configured model), and
`meta.taskId` names its model-configuration task. A simulated reply keeps
its `stex.hermes.fake` label. No field was removed or retyped.

## Approved-document turns

The opt-in `POST /v1/hermes/document-turn` uses the v1 turn and reply
envelopes. Igor's server may call it after a signed-in account approves an
exact project snapshot through [the context API](../context/README.md).
The route requires the inference secret and a per-attempt `X-STEX-Document-Grant`
credential. It accepts an Igor conversation with an epoch-specific id and
`context.approvedDocuments` containing `project` and `approvalDigest`. Igor
binds the grant to the owned pending reply and the SHA-256 of the complete
serialized turn. Inference verifies that request and digest with Igor over
a private Unix socket before dispatch. Source bytes travel only through the
broker's tool replies. The credential never reaches browsers or model
messages.

The isolated MCP client offers `search_approved_excerpts({query})` and
`read_approved_excerpt({reference,revision})`. Both resolve the current
grant on Igor's broker. Search returns exact reference and revision pairs.
Read returns the selected UTF-8 excerpt with provenance and an untrusted
source label. The broker verifies the approval and source hashes, allows up
to eight calls and 24,000 cumulative UTF-8 JSON result bytes, and closes
the grant at completion, cancellation or timeout. A context withdrawal
advances the epoch and closes access for subsequent turns.

The route requires a separately isolated streaming worker and fails closed
when it is unavailable. The existing conversational route and TexGraph
adapters continue to use their current transports. PDF and DOCX approval
and conversion are outside this text-snapshot route.

## Model configuration v1

`stex.hermes.model-config.v1` ([schema](model-config.v1.schema.json);
[D-031](../../docs/program/DECISIONS.md)) is the one place the owner chooses
which models STEX uses: a default model for each of the four application
agents, and, for any task, its own model instead. Agents are fixed facts:
there is no persona, voice, skill loadout or agent creation. The STEX
inference service owns it, on the hosted VM, and stores it under
`STEX_INFERENCE_STATE_DIR`. Product servers relay it with the shared secret
and report the signed-in principal as the actor. Browsers never call the
inference service. Pantheon reaches it only through Igor's same-origin
routes (`/igor/api/model-config…`).

| Method | Path (inference service) | Purpose |
| --- | --- | --- |
| GET | `/v1/model-config` | The configuration document, with its `revision` |
| PUT | `/v1/model-config` | A partial update, or `reset: true`; must carry `baseRevision` |
| GET | `/v1/model-config/catalog` | OpenRouter's public model list, filtered and cached (`stex.hermes.model-catalog.v1`, unchanged) |
| GET | `/v1/model-config/history` | Recent changes, newest first (`stex.hermes.model-config-history.v1`) |

Agents:

| Agent | Stack default | Tasks |
| --- | --- | --- |
| `igor` | `high` | `igor.conversation`, `hermes.delegation`; it also owns Hermes's `hermes.compression` and `hermes.title`, which follow fixed tiers |
| `frige` | `high` | `frige.book`, `frige.section`, `frige.piece` |
| `seaxneat` | `high` | none yet |
| `knowledge` | `medium` | `knowledge.consultation` (added with D-032) |

Tasks (ids unchanged from agent-config.v1):

| Task | App | Application | Default |
| --- | --- | --- | --- |
| `igor.conversation` | Igor | per-request | Igor's default |
| `knowledge.consultation` (D-032; app `igor`) | Igor | per-request | Knowledge's default |
| `frige.book`, `frige.section`, `frige.piece` | Frige | per-request | Frige's default |
| `hermes.compression` | Hermes | profile-sync | `long` |
| `hermes.title` | Hermes | profile-sync | `medium` |
| `hermes.delegation` | Hermes | profile-sync | Igor's default |

Rules:

- **A task's model** is its override if one is saved, otherwise its default:
  its agent's default model (`defaultFrom: "agent"`), or a fixed stack tier
  for Hermes's compression and titles, so a costly agent model never silently
  becomes the summarizer. A task update with `model: null` clears the
  override. The document reports `defaultFrom`, `defaultModel`, `override`
  and the effective `model` for every task.
- **An agent's default** must report every capability required by the tasks
  that follow it (`MODEL_UNAVAILABLE` otherwise). Choosing an agent's stack
  default stores nothing, so a later stack change reaches it.
- **Grok by default.** The default stack is `high` = `x-ai/grok-4.7`,
  `medium` = `x-ai/grok-4.3` and `long` = `x-ai/grok-4.20`. The owner may
  choose any catalog model, except Anthropic and Claude models and routers
  that choose a model for themselves (the `openrouter/` vendor, an id or name
  containing `route`, `router` or `routing`, or `auto` as a word or `:auto`
  variant), since a router may pick Claude. These are refused everywhere
  (`MODEL_REFUSED`), even if the catalog lists them.
- **Catalog** and **free mode** are unchanged from agent-config.v1 (below):
  the same keyless OpenRouter list, refresh and last-good-copy rules,
  `description` and `free` fields, and Igor's free mode (D-022) for Igor's
  own conversation sandbox only, with a free model refused for every task and
  agent default and re-checked on every turn.
- **Fixed identities.** Each turn opens with a fixed identity line for its
  task's agent, followed by the fixed STEX boundaries (the document's
  `boundaries`). Neither is configurable. Each agent's `hermesProfile` says
  where its turns run now (D-032): its own profile once its gateway is
  online, `igor` while Frige falls back to Igor's gateway, `unavailable`
  (Knowledge offline), or `simulated` (fake transport). Configuration never
  adds an agent, activates a parked profile, grants a toolset or widens a
  budget.
- **Only the owner saves**, exactly as under agent-config.v1: the product
  server enforces it (`403 COMPANY_READ_ONLY`) and reports
  `x-stex-actor-role`, and the inference service refuses any save without
  `x-stex-actor-role: owner`.
- **Optimistic concurrency and history** are unchanged: every update names
  `baseRevision` (`409 STALE_CONFIG` when stale); each accepted change is
  stored with the configuration in one atomic write and appended to the
  history, which keeps the newest 1,000 entries.
- **What takes effect where.** `per-request` tasks take effect on the next
  turn: the inference service sends `provider: "openrouter"` and the task's
  model with every Hermes request. `profile-sync` tasks and Igor's default
  model (Hermes's `model.default`, used only by Hermes sessions outside STEX)
  take effect when the operator runs `deploy/hermes/apply-hermes-profile.sh`
  for each profile; each profile's `model.default` is its own agent's default.
- **Migration.** When `model-config.json` is absent and the agent-config.v1
  state exists, the service migrates its model choices once, so that no
  task's effective model changes: Igor's and Knowledge's defaults come from
  the v1 member defaults, Frige's from its book conversation's model, and any
  other task whose model would move gets an explicit override. Personas,
  voices and loadouts are retired. The v1 file is never modified, so a
  rollback still reads it; a v1 file that cannot be trusted makes the
  configuration unavailable (`503 CONFIG_UNAVAILABLE`) rather than reset.
  The migration is recorded in the history with the actor `migration`.
  A task v1 never had (`knowledge.consultation`) follows its agent's default.

Failures: `UNAUTHORIZED` (401), `INVALID_REQUEST` (400, with `issues`),
`COMPANY_READ_ONLY` (403), `STALE_CONFIG` (409), `CONTRACT_RETIRED` (410, any
`/v1/agent-config…` route, with a `replacement` path), `REQUEST_TOO_LARGE`
(413, updates over 64 KB), `MODEL_REFUSED` and `MODEL_UNAVAILABLE` (422), and
`CONFIG_UNAVAILABLE` (503). No failure includes a token. The retired
`/v1/settings/models` and `/v1/models/catalog` routes stay `410 Gone`.

## Igor's workspace operations

Added by [D-033](../../docs/program/DECISIONS.md), within
`stex.hermes.turn.v1` (no new contract version).

- **Selecting it.** `operation.payload.surface: "workspace"` on an `igor`
  conversation turn selects the service's trusted workspace instructions and
  reply parsing. It does not change routing, free mode or context.
- **The event.** A `proposal` event with payload
  `{kind: "stex.workspace.operations.v1", operations: [...], simulated}`
  carries the operations the service read from the reply's one fenced
  `stex-workspace` block.
- **When it is set aside.** The block is dropped, with a notice in the
  message text, when the reply was cut short, when the block is over 4096
  bytes or holds more than 8 operations, or when any operation fails
  `operations.v1`. `lock` and `unlock` are never accepted from Igor.
- **The fake transport.** It answers a last user message
  `Simulate workspace: <json>` with `simulated: true`.

Operations change only presentation state, through the workspace owner
([workspace protocol](../workspace/README.md)). No Hermes tool is involved.

**Milestone 3 (D-034).**

- **The context envelope.** A workspace turn may carry
  `context.workspace`, the `stex.workspace.context.v1` envelope. It is
  untrusted data inside the context JSON.
- **The `stex-frige` block.** When the envelope's capabilities include a
  `frige.*` capability, the service also accepts one fenced `stex-frige`
  block holding `{"operations": [...]}` in the
  [`stex.frige.operations.v1`](../frige/operations.v1.schema.json) shapes,
  at most 4.
  - A `revise` is kept only when it targets the envelope's `passage.node` at
    its `passage.hash`, and the capabilities include `frige.revise`.
  - A `revert` needs `frige.revise`. A `proof` needs `frige.proof`.
  - Anything else is set aside with a notice.
  - Kept operations travel as a `proposal` event with payload
    `{kind: "stex.frige.operations.v1", operations, simulated}`.
- **The fake transport.** It answers `Simulate frige: <json>` with
  `simulated: true`.
- **Skills.** The trusted instructions for a workspace turn also carry the
  trusted STEX skills from `hermes/skills`: an index, plus the bodies that
  match the active project's kind, within a fixed budget (D-034).

## Igor's Knowledge consultation

Added by [D-032](../../docs/program/DECISIONS.md), within
`stex.hermes.turn.v1` (no new contract version). Igor may consult the
Knowledge agent at most once per turn. The inference service runs it; native
Hermes delegation stays off.

- **Eligible turns:** `/v1/hermes/turn` with product `igor` and operation
  `conversation`, on a paid model, with no document tools. Never in free mode,
  never for Frige, and only when Knowledge's own gateway is online.
- **Protocol:** Igor is offered the consultation as a trusted instruction. A
  reply that is exactly one line `CONSULT KNOWLEDGE: <question>` (at most
  1,200 characters) is a request. Knowledge receives only the question, with
  its fixed identity and the `knowledge.consultation` model, and no tools. Igor
  is then asked again; the findings follow the conversation as one labelled
  message of untrusted data, never in a system message. Each consultation
  has its own Knowledge session.
- **Bounds:** one consultation, at most 60 seconds and 6,000 characters,
  leaving 25 seconds of the turn for Igor's answer. Any Knowledge failure, or
  too little time, means Igor answers alone and says so. A second
  consultation line fails the turn (`HERMES_MALFORMED`).
- **Reply:** a `status` event `{ code: "CONSULTED", agent: "knowledge",
  outcome: "answered" | "unavailable", upstreamCalls, model? }` after the
  message. `upstreamCalls` (3, or 2 when Knowledge was not called) attributes
  cost. This metadata does not count against the output budget. Products may
  show it; Igor stores it as the reply's `consulted` field.
- **Health:** `GET /health` reports `gateways` (where each agent runs). A
  gateway is used only after its own tool-negative turn passed and its
  `STEX_HERMES_<AGENT>_ISOLATION=verified` acknowledgement was added, and only
  when its port and key differ from Igor's.

## Agent configuration v1

**Retired on 2026-11-28 by [D-031](../../docs/program/DECISIONS.md)** and
replaced by [model configuration v1](#model-configuration-v1). The inference
service answers its routes with `410 CONTRACT_RETIRED`, and Igor's relay
answers `/igor/api/agent-config…` the same way. Its
[schema](agent-config.v1.schema.json) stays as the record of the state file
the migration reads.

`stex.hermes.agent-config.v1` configured the eight native Hermes profiles of the time (retired by D-032 for four)
personas (name, title, sigil, temperaments, voice), equipped skills and
default models, and each task's model. Its catalog and free-mode rules carry
over unchanged:

- **Catalog.** The catalog comes from OpenRouter's public, keyless model
  list. It is refreshed at most every six hours and kept as a last good copy.
  If no copy exists, only the default stack is offered (`source: defaults`).
  A chosen model must be in the catalog and must report the task's
  `requires` capabilities (`MODEL_UNAVAILABLE`).
  - Each catalog model carries `description`: OpenRouter's description,
    reduced to at most 280 characters of plain text, shown when its name is
    hovered or focused.
  - Each also carries `free`: a `:free` variant, or zero prompt and
    completion prices. Unknown prices are not free.
  - Claude's free variants, and OpenRouter's own `openrouter/free` router,
    are refused like any other Claude model or router.
- **Free mode** (added 2026-11-21, [D-022](../../docs/program/DECISIONS.md)).
  The owner may run **Igor's own conversation sandbox** on a free model.
  - Document: `freeMode: {task: "igor.conversation", scope: "igor-sandbox",
    enabled, model}`.
  - Update: `freeMode: {enabled?, model?}`. Fields left out keep their saved
    values, the model is kept when the mode is turned off, and a reset clears
    both.
  - It applies only to a generic turn (`/v1/hermes/turn`) that has all of
    these:
    - `product` `igor`;
    - an operation of exactly `{kind: "conversation"}`;
    - no context at all.

    Every other turn keeps its paid task model:
    - Frige's scope turns;
    - the legacy page and interview turns that use Igor's conversation task;
    - an Igor turn about a project;
    - a turn carrying any context or payload;
    - another product.
  - Turning the mode on needs a model the catalog marks `free`. A free model
    is refused (`MODEL_UNAVAILABLE`) for every task and default model.
  - The same rule is checked again on every turn, since OpenRouter may
    reprice a model after it was chosen:
    - a paid turn whose model the catalog now marks free fails closed
      (`MODEL_UNAVAILABLE`);
    - so does a free-mode turn whose model is no longer free, or cannot be
      confirmed free.
  - Catalog `free` flags are recomputed from ids and prices, never read back
    from a cache.
  - Hermes's own profile memory is outside this rule; see
    [R-15](../../docs/program/RISKS.md).
  - The Company screen warns that free endpoints are rate-limited and may log
    or train on what is sent.
  - Hermes's own side calls keep their pinned Grok models.

## Retrieval and tooling selection v1 (MVP)

**State: specified only (handbook program H1.1).** The schemas and their synthetic fixtures are
checked by [`test_mvp_contracts.py`](../../backend/tests/test_mvp_contracts.py), which also
enforces the cross-record rules a JSON Schema cannot express. No producer or consumer implements
them yet; each implementing task (H1.2 onward) adds its own tests.

Knowledge runs before tooling selection, through a fixed read-only interface the inference service
mediates. These records carry that order.

| Contract | Schema | Rule |
| --- | --- | --- |
| `stex.hermes.retrieval-brief.v1` | [retrieval-brief.v1](retrieval-brief.v1.schema.json) | What Igor's framing asks Knowledge to establish. Intent is `discover-project`, `recall-decision`, `find-passage`, `verify-outcome` or `not-needed`. A not-needed brief gives a reason; any other has a query. The actor and permissions are bound separately by the inference service and never travel in the brief. Budget limits per phase: 4 calls, 2 hops, 8 evidence items, 12 s |
| `stex.hermes.retrieval-result.v1` | [retrieval-result.v1](retrieval-result.v1.schema.json) | Status is `supported`, `empty`, `not-needed`, `unavailable` or `needs-choice`, kept distinct. Every finding cites evidence ids returned in the same result. Evidence names the owner's exact revision and carries no text. Withdrawn evidence is omitted |
| `stex.hermes.selection.v1` | [selection.v1](selection.v1.schema.json) | The tooling phase's result. It names the retrieval phase it follows (`retrievalPhaseId`), so a trace proves the order, and the catalog revision its ids are checked against. It grants nothing; the owner rechecks every operation |

Fixtures: [`fixtures/`](fixtures/).
