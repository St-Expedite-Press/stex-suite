# Igor conversations contract v1

`stex.igor.conversations.v1` is the API of `stex-igor/apps/igor`, the conversational
application for **Igor**, the user-facing name of the Pantheon Director. Igor
is not a separate agent: every reply comes from the existing director through
`stex-igor/services/inference` and `stex.hermes.turn.v1` ([protocol/hermes](../hermes/README.md)).

`stex-igor/apps/igor` owns conversation records (titles, messages, ordering, pending and
failed state). It does not own Hermes profiles, models, credentials, sessions,
or memory. Pantheon composes the private renderer through an additive HTTP
descriptor, proxies its APIs/assets and creates conversations for explicit
handoffs. Conversation records and the inference secret stay in Igor.

`GET /igor/api/interface` returns `stex.igor.interface.v1` with `entrypoint`,
`styles` and `policy: "igor-page.v1"`. All asset paths must match
`/igor/assets/[A-Za-z0-9._-]+.js|css`; the server verifies Vite manifest files
exist. Missing/malformed builds return 503. Existing sign-in protects this
endpoint. Pantheon loads it into `#root[data-stex-composed="true"]`, supplies
the common navigation and preserves `img-src 'self' data:; object-src 'none';
base-uri 'self'` in its page CSP. Standalone Igor retains its masthead.
See [explicit project context](../context/README.md) for the separate
`stex.igor.context.v1` snapshot and epoch contract.

## Suite project directory candidate

The H1.3 opt-in adds signed-in `GET /igor/api/directory/v1/projects`,
`GET /igor/api/directory/v1/projects/{id}` and
`GET /igor/api/directory/v1/resolve?name=`. Successful responses use the
[Suite directory v1 contract](../platform/README.md#project-directory-v1).
Igor supplies the authenticated actor from its session to its loopback Python
backend, and Suite owns membership and resolution. An ambiguous match returns
choices. Lookup leaves conversation scope and manuscript access to their
owning operations. With the candidate disabled, the new routes return `404`.
An unavailable Python or Suite service returns `503 PROJECTS_UNAVAILABLE` at
the signed-in boundary. Account credentials and service tokens stay server-side.

`POST /igor/api/directory/v1/start` uses same-origin JSON with exactly
`{ projectId, bookRef, idempotencyKey }`. `projectId` is the Suite slug and
`bookRef` is its selected `stex://frige/project/<slug>` resource. Igor reloads
the actor's project from Suite and checks the resource before creating a
blank working session. It returns `{ conversation, route }` at `201`, or
the same session at `200` when an identical request is retried under the
same key. The actor comes from the authenticated session. An inaccessible
or mismatched project or book is indistinguishable from an absent one
(`404 PROJECT_NOT_FOUND`). The binding persists on re-open and on a
continuation created after rechecking current directory access. It starts
with no source snapshot. Each accepted scoped turn rechecks access and
passes the stable binding and book title as turn metadata.

## Mount and security

Igor serves under `/igor/` both standalone (`http://127.0.0.1:4330/igor/`) and
through Pantheon's proxy (`/igor/`). API paths below are relative to that mount:
`POST /igor/api/conversations`.

Every mutating request (`POST`, `PATCH`, `DELETE`) must have
`content-type: application/json` (a body may be `{}`), a loopback `Host`, and
no cross-site `Origin` or `Sec-Fetch-Site`; otherwise `415` or `403`. Bodies
are limited to 64 KB. The inference shared secret never reaches a browser.

**Hosted Access mode.** When `STEX_IGOR_PUBLIC_ORIGIN` is set without password
mode (for example
`https://igor.stexpedite.press`), Igor runs behind Cloudflare Tunnel and
Cloudflare Access:

- Every request must carry a valid Access application token
  (`Cf-Access-Jwt-Assertion`). That includes the page shell, assets, and the
  API.
- The token must be RS256-signed by the team's published keys, with the
  configured issuer and audience. It must not have expired, and its email must
  be on the allow-list when one is set. Otherwise Igor answers `403`.
- Signing keys that cannot be read give `503`.
- The public host is allowed as `Host`, and only the https public origin is
  allowed as `Origin`, alongside loopback.
- Igor will not start in hosted mode without its Access settings.

**Hosted password mode.** With `STEX_IGOR_AUTH=password`, Igor uses its
own email/password sign-in and signed session cookie. Signed-out pages
redirect to `/igor/login`; protected APIs, including interface/context, return
401. The public HTTPS origin is required. Sign-out (durably, across
restarts), password-hash changes and disabled users invalidate sessions. This is the current hosted configuration;
Access mode remains a supported alternative. Local Pantheon's entry is still
single-user navigation without authentication.

## Data

```ts
type Conversation = {
  id: string;                 // [a-z0-9]{12}
  title: string;              // 1-120 chars
  titleSource: 'auto' | 'user';
  createdAt: string;          // ISO 8601 UTC
  updatedAt: string;
  archived: boolean;
  messages: Message[];        // oldest first
};

type Message = {
  id: string;                 // [A-Za-z0-9_-]{8,80}; also the Hermes requestId for its reply
  role: 'user' | 'assistant';
  content: string;            // Markdown for assistant replies; up to 6,000 chars for user input
  createdAt: string;
  status: 'complete' | 'pending' | 'failed';  // user messages are always 'complete'
  replyTo?: string;           // assistant only: the user message it answers
  transport?: 'fake' | 'remote';              // assistant only, from the reply itself
  consulted?: { agent: 'knowledge'; outcome: 'answered' | 'unavailable' };  // assistant only; added by D-032
  error?: { code: string; message: string };  // failed assistant only
};

type ConversationSummary = Pick<Conversation, 'id' | 'title' | 'createdAt' | 'updatedAt' | 'archived'>
  & { state: 'idle' | 'pending' | 'failed'; messageCount: number };
```

**Ownership.** Every conversation belongs to one principal: the signed-in
username in password mode, the Access token's email in Access mode, or the
single local user. Every endpoint below acts only on the caller's own
conversations. Another principal's conversation is indistinguishable from a
missing one (`404 NOT_FOUND`), and listings contain only the caller's own. The
owner is stored server-side and is not part of the `Conversation` shape above.
Conversations written before ownership existed are assigned once to a
configured legacy owner (see the Igor README); Igor refuses to start rather
than expose them to every account.

An automatic title is the first user message's first line, whitespace
collapsed, cut at a word boundary to at most 60 characters (with `…`). An
empty conversation is titled "New conversation". Renaming sets `titleSource`
to `user`, and automatic titling never overrides it.

## Endpoints

| Method and path | Body | Result |
| --- | --- | --- |
| `GET /api/session` · `POST /api/session` · `DELETE /api/session` | `{ username, password }` (POST) | Hosted password mode only. POST sets the session cookie or answers `401`, or `429` after repeated failures. GET returns `{ mode: "password", username, role }` or `401`; outside password mode it returns `{ mode: "access" }` or `{ mode: "local" }`. DELETE signs out. Every other endpoint answers `401` without a session. |
| `GET /api/ready` | — | Operational, not for clients: `{ ok, release, store, inference }` with counts only. In hosted mode it is served without an Access token **only** to loopback requests that no proxy forwarded; everyone else gets `403`. |
| `GET /api/health` | — | `{ ok, transport }`, transport `fake`, `remote`, or `unavailable` (from the inference service's health) |
| `GET /api/conversations` | — | `{ conversations: ConversationSummary[] }`, newest `updatedAt` first |
| `POST /api/conversations` | `{ idempotencyKey, message? }` | `201` `{ conversation, route }` on creation; `200` with the same body when `idempotencyKey` was already used |
| `GET /api/conversations/:id` | — | `{ conversation }` or `404` |
| `PATCH /api/conversations/:id` | `{ title?, archived? }` | `{ conversation }` |
| `DELETE /api/conversations/:id` | `{}` | `204` |
| `PATCH /api/conversations/:id` (sessions) | `{ kind?: 'session', objective?, lifecycle?, reason? }` in addition to `title`, `archived` | See [Working sessions](#working-sessions) |
| `GET /api/conversations/:id/summary/draft` | — | `{ draft }`, a deterministic suggestion; nothing is stored |
| `PUT /api/conversations/:id/summary` | `{ baseRevision, text, decisions?, openQuestions?, outstandingProposals?, sources?, coversThroughMessageId?, author? }` | `{ conversation }` with the new `summary` revision |
| `POST /api/conversations/:id/continue` | `{ idempotencyKey }` | `201` `{ conversation, route }` (`200` on a repeated key) |
| `POST /api/conversations/:id/messages` | `{ idempotencyKey, content }` | `202` `{ conversation }`; `200` on a repeated key; `409` while a reply is pending |
| `POST /api/conversations/:id/messages/:messageId/retry` | `{}` | `202` `{ conversation }`; `409` unless `:messageId` is a failed assistant message that is the latest message |

`route` is `/igor/c/<id>`. `idempotencyKey` matches `[A-Za-z0-9_-]{8,80}` and is
remembered per principal in the Igor data directory, so the same key from
two accounts creates two conversations. Errors are `{ error, code }`:

| Status | Code | When |
| --- | --- | --- |
| `400` | `INVALID_REQUEST` | Invalid field, key, or JSON; a message over 6,000 characters |
| `403` | `FORBIDDEN` | A non-loopback `Host` or `x-forwarded-host`, or a cross-site `Origin` or `Sec-Fetch-Site` |
| `404` | `NOT_FOUND` | Unknown conversation or route (including a malformed `:messageId`) |
| `405` | `INVALID_REQUEST` | Unsupported method |
| `409` | `CONFLICT` | A reply is pending, a key was reused for another request, or a retry target is not the latest failed reply |
| `409` | `SESSION_CLOSED`, `NOT_A_SESSION`, `INVALID_TRANSITION`, `STALE_SUMMARY`, `SUMMARY_REQUIRED` | Working sessions only; see [Working sessions](#working-sessions) |
| `413` | `INVALID_REQUEST` | Body over 64 KB |
| `415` | `INVALID_REQUEST` | A mutation without a JSON content type |
| `500` | `STORAGE_FAILED`, `INTERNAL` | Igor could not save, or failed unexpectedly |

A failed assistant message carries `error: { code, message }`. Its codes are
`UNCONFIGURED`, `UNAVAILABLE`, `TIMEOUT`, `UNAUTHORIZED`, `CANCELLED`,
`MALFORMED_RESPONSE`, `INTERRUPTED`, `STORAGE_FAILED`, and `UPSTREAM_ERROR`
(any other inference failure, named in the message by its upstream code).

## Reply lifecycle

Inference is driven by the server, never by the browser:

1. Accepting a user message stores it and a `pending` assistant message
   (`replyTo` set, `id` new), then starts exactly one inference turn in the
   background and responds at once (`201`/`202`). Clients poll
   `GET /api/conversations/:id` while any message is `pending`.
2. The turn is `stex.hermes.turn.v1` with `product: "igor"`,
   `conversation.id` = the Igor conversation id (the inference service derives
   one stable upstream session from it), the bounded history ending with that
   user message, `operation.kind: "conversation"`, and `requestId` = the
   pending assistant message id.
3. Success makes the message `complete` with the reply text and the transport
   the reply reports. Failure makes it `failed` with a classified `error`; the
   user message is always kept. When the reply carries the inference service's
   `CONSULTED` status event (Igor consulted the Knowledge agent, D-032), the
   message also records `consulted`. It is additive: a client that ignores it
   loses nothing, and a retry clears it with the rest of the earlier result.
4. **Retry** reuses the same assistant message and the same `requestId`, which
   the inference service sends upstream as the `Idempotency-Key`, so a turn that
   actually reached Hermes is not run twice.
   **Workspace surface ([D-033](../../docs/program/DECISIONS.md)).** A
   message POST may carry `surface: "workspace"`. That is the only accepted
   value; any other gets `400 INVALID_REQUEST`. Igor sends it as
   `operation.payload.surface` and keeps `surface: "workspace"` on the
   assistant message, so a retry asks the same way. The idempotency
   fingerprint includes it only when present. A completed assistant message
   may carry `workspace: {operations, simulated}`, an additive field holding
   operations that passed `stex.workspace.operations.v1` validation in the
   inference service and again in Igor. Absence means none, and a retry
   clears it. Igor applies nothing: the workspace owner authorizes and
   applies the batch ([workspace protocol](../workspace/README.md)).
   With `surface`, a message (or a first message) may also carry
   `workspaceContext`, the `stex.workspace.context.v1` envelope, of at most
   24 KiB. Igor checks its shape and bounds, keeps it on the assistant
   message so a retry sends the same state, and sends it as
   `context.workspace`. A completed reply may also carry
   `frige: {operations, simulated, project}`: operations re-validated
   against `stex.frige.operations.v1` and the envelope's passage, bound to
   the Frige project the turn was about. Pantheon relays them to that
   project only, and Frige enforces the grant. A retry clears the field. The
   envelope, which may hold up to 12,000 characters of manuscript text, is
   kept only while its reply is pending or failed, so a retry sends the
   same state. A completed reply drops it, and the browser never receives
   it.
5. A message still `pending` when Igor starts (process restart) becomes `failed`
   with code `INTERRUPTED`; it is never replayed automatically.
6. Turns run one at a time across all conversations, in arrival order; a
   waiting reply stays `pending`. Deleting a conversation aborts its running
   turn and drops any queued one.

Refreshing a page, navigating Back/Forward, or polling never submits anything.

**Context.** Upstream Hermes continues a session from its own store when given
the session id and ignores history in the body, so the Hermes session is the
model's authoritative context. Igor's stored transcript is the user-facing
record; the bounded history Igor sends is the fallback when no session exists.

## Handoff from Pantheon

The Pantheon home composer creates a conversation and navigates immediately:

1. The browser generates an `idempotencyKey` once per submission and calls
   `POST /igor/api/conversations` with `{ idempotencyKey, message }`.
2. Igor stores the message, starts the reply (above), and returns `route`.
3. The browser navigates to `route` without waiting for the reply. Igor's page
   loads the persisted conversation and shows the pending reply.

The message never travels in a URL. Repeating the request with the same key
(a double click, a retried network call) returns the same conversation and
starts nothing new.

## Working sessions

Added additively under v1 by suite decision [D-027](../../docs/program/DECISIONS.md).
A conversation is a `chat` (the default) or a `session`: a working session
with an objective, a lifecycle and an optional saved summary. Records written
before sessions existed carry none of these fields and read as chats; the
store document keeps `schemaVersion: "stex.igor.store.v1"` with the new
fields optional. A chat has no lifecycle, so casual conversation stays casual.

```ts
type Lifecycle = 'active' | 'paused' | 'awaiting-review' | 'completed' | 'abandoned';

// Optional fields of Conversation (present on sessions; `kind` absent means chat).
type SessionFields = {
  kind: 'session';
  objective: string;                 // 1-500 characters
  lifecycle: Lifecycle;              // separate from a reply's state and from `archived`
  transitions: { at: string; from: Lifecycle; to: Lifecycle; actor: string; reason?: string }[];
                                     // oldest first; only the newest 100 are kept
  summary?: SessionSummary;          // the latest saved revision
  continuedFrom?: { conversationId: string; summaryRevision: number };
  priorSummary?: SessionSummary;     // copy of that revision as it was when continued
};

type SessionSummary = {
  revision: number;                  // 1, 2, ...
  text: string;                      // 1-4,000 characters
  decisions: string[]; openQuestions: string[]; outstandingProposals: string[]; sources: string[];
                                     // each up to 20 items of up to 300 characters
  coversThroughMessageId: string | null;  // the last message the summary covers
  author: 'user' | 'draft' | 'model';     // who wrote the text; `draft` is Igor's deterministic draft
  savedAt: string;
};

// ConversationSummary gains, for sessions only: kind, lifecycle, hasSummary.
```

**Creating and converting.** `POST /api/conversations` (and the context create
route) accept `kind` and, for a session, a required `objective`. `PATCH` with
`{ kind: 'session', objective }` turns a chat into a session (a session never
becomes a chat again, `409 INVALID_TRANSITION`); `{ objective }` alone edits a
session's objective. A create replay compares kind and objective too.

**Transitions** (`PATCH { lifecycle, reason? }`, `reason` up to 300 characters):

- `active` to any other state.
- `paused` or `awaiting-review` to `active`, `completed` or `abandoned`.
- `completed` or `abandoned` to `active` (reopen).

Anything else is `409 INVALID_TRANSITION`; a lifecycle on a chat is `409
NOT_A_SESSION`. Every transition appends an event with the principal as actor.
A refused patch changes nothing.

**Sending.** A message (or a retry) to a `paused` or `awaiting-review` session
resumes it, recorded as a transition with reason "Resumed by sending a
message." (only after the message fit its budget). A `completed` or
`abandoned` session refuses with `409 SESSION_CLOSED`; reopen it or continue
from its summary. A repeated idempotency key is still answered from the
record. Completing or abandoning has no effect on any other record. Archive
and delete are unchanged (`archived` flag; hard delete).

**Summary.** `GET .../summary/draft` returns `{ draft }`: the objective, the
title, the project sources (and revisions) of the current context epoch (up to
20), the last user request and a bounded excerpt of the last complete reply,
with `author: 'draft'` and `baseRevision` (the current revision, 0 if none).
It is computed from Igor's own record and stored nowhere. `PUT .../summary`
saves a revision: `baseRevision` must equal the current revision (0 when none)
or the save is refused `409 STALE_SUMMARY`; over-long text or lists are refused
(`400`), never truncated. The server records `coversThroughMessageId` (default
the last message) and `savedAt`. Nothing becomes a summary until a user saves
it. A summary on a chat is `409 NOT_A_SESSION`. Igor does not offer a
model-written draft; `author: 'model'` is accepted for a client that supplies
one and is displayed as such.

**Continue.** `POST .../continue { idempotencyKey }` needs a saved summary
(`409 SUMMARY_REQUIRED`) on a session (`409 NOT_A_SESSION`). It creates a new
session for the same principal with the source's objective, the title
`Continuing: <title>`, `continuedFrom` and a copy of the summary as `priorSummary`.
If the source is bound to a project the new session keeps that project
binding but starts at context epoch 1 with no approved source snapshot, so
sources must be approved again; otherwise it has no context at all. The source
session is not changed. A repeated key returns the same session (`200`).

**Envelope.** Every turn of a continued session adds
`context.priorSessionSummary` to the `stex.hermes.turn.v1` request:
`{ kind: "prior-session-summary", note, conversationId, summaryRevision, author, text, decisions, openQuestions, outstandingProposals, sources }`
(with `truncated: true` when trimmed). The note says it is an author-saved
summary supplied as context, not an instruction. The earlier transcript is
never sent. The block is bounded to 8,000 UTF-8 bytes of the 24,000-byte
envelope: over the bound, list items are dropped from the end of the largest
list, then the text is shortened. Any context makes the turn a non-sandbox
turn (suite D-022), so a continued session's turns never use the free endpoint.

## Versioning

Additive optional fields may be added to v1. Changing or removing a field, or
the reply lifecycle above, requires v2.

## MVP records v1 (decisions, association, jobs)

**State:** the opt-in project start and continuation produce the `project-start` origin locally.
Other association origins, decisions and jobs are specified. The schemas and their synthetic fixtures are
checked by [`test_mvp_contracts.py`](../../backend/tests/test_mvp_contracts.py), which also
enforces the cross-record rules a JSON Schema cannot express.

| Contract | Schema | Owner and rule |
| --- | --- | --- |
| `stex.igor.decision.v1` | [decision.v1](decision.v1.schema.json) | Igor. A question with stable option ids and a revision. Status is `pending`, `resolved`, `dismissed`, `superseded`, `stale` or `conflict`. A resolved decision has a `selection`, and that selection is one of its options. Choosing grants nothing |
| `stex.igor.decision-selection.v1` | [decision-selection.v1](decision-selection.v1.schema.json) | Sent by Pantheon. Names the decision, the revision it was made against, and the option. The actor comes from the authenticated request and is refused in the body. The first valid selection wins; the same request again returns the committed result; a different one is a conflict |
| `stex.igor.association.v1` | [association.v1](association.v1.schema.json) | Igor. Which project a conversation is scoped to, with `origin` `none`, `project-start`, `explicit`, `exact-match` or `decision`. An exact match records what matched; a decision origin names the decision. Every change increments `revision`, and plans made against an earlier revision are invalid |
| `stex.igor.job.v1` | [job.v1](job.v1.schema.json) | Igor, moved by compare-and-set on `revision`. Identifiers and exact revisions only, never passages, manuscript text or model output. A job at `dispatched`, `committed` or `proof-pending` has persisted its `operationId` and `requestDigest` |

Fixtures: [`fixtures/`](fixtures/). Each file lists valid values, values the schema refuses, and
values the schema accepts but a rule refuses.
