# Workspace protocol (`stex.workspace.v1`)

A workspace is one actor's saved arrangement of registered widgets on a
12-column grid. Igor and the user both change it through validated operation
batches. It is presentation state: it references engine resources such as a
`stex://frige/project/<id>` book and a node id, and it never stores their
content. Decision: [D-033](../../docs/program/DECISIONS.md#d-033--stex-becomes-an-igor-directed-composable-environment).

| File | Contract |
| --- | --- |
| [`workspace.v1.schema.json`](workspace.v1.schema.json) | `stex.workspace.v1`: the stored workspace record |
| [`operations.v1.schema.json`](operations.v1.schema.json) | `stex.workspace.operations.v1`: an atomic, idempotent operation batch |
| [`widgets.v1.json`](widgets.v1.json) and [`widgets.v1.schema.json`](widgets.v1.schema.json) | `stex.workspace.widgets.v1`: the widget registry and studio presets |

## Ownership

| Concern | Owner |
| --- | --- |
| Workspace records, validation, revisions and restore | Platform API (`backend/stex/workspace`), keyed by the D-028 verified actor, or the local single user when no actor secret is configured |
| Rendering registered widgets from a validated record | Pantheon (`/workspace/`) |
| Composition decisions and operation proposals | Igor, through the inference service (see *Igor's operations*) |
| Data shown inside a widget | The application named by the widget's `owner`, through its own versioned API |

A workspace never executes generated code, holds engine content, or grants
access to the resources it references. Each widget fetches its data from its
owner, which checks access as usual. A locked Frige book, for example,
renders the widget's `locked-project` state.

## Routes

Pantheon relays these routes to the platform API with the D-028 actor
assertion. It strips any actor headers the client supplied, and it accepts
writes only from same-origin requests.

| Method and path | Body | Success | Errors |
| --- | --- | --- | --- |
| `GET /api/platform/v1/workspaces/widgets` | — | `200` registry (`stex.workspace.widgets.v1`) | — |
| `GET /api/platform/v1/workspaces/{id}` | — | `200` workspace. An unsaved id returns the `conversation` studio at revision `0` and writes nothing | `400 WORKSPACE_INVALID` (bad or reserved id: `widgets` names the registry route) |
| `POST /api/platform/v1/workspaces/{id}/operations` | `stex.workspace.operations.v1` | `200 {workspace, operation: {operationId, revision, replayed}}` | `400 WORKSPACE_INVALID`, `409 WORKSPACE_STALE`, `409 WORKSPACE_LOCKED`, `409 OPERATION_CONFLICT`, `413 WORKSPACE_TOO_LARGE`, `422 WORKSPACE_REJECTED`, `422 WORKSPACE_FULL` |
| `GET /api/platform/v1/workspaces/{id}/revisions` | — | `200 {revisions: [{revision, updatedAt, operationId, origin}]}`, newest first, at most 20 | `400 WORKSPACE_INVALID` |
| `POST /api/platform/v1/workspaces/{id}/restore` | `{operationId, revision, baseRevision?}` | `200` as for operations; the new revision's content equals the restored one | `404 WORKSPACE_NOT_FOUND` (revision no longer retained), plus the operation errors |

Errors use the platform API's envelope, `{"error": <message>, "code": <CODE>}`.
Bodies over 32 KiB are refused with `413`. Any route may also answer with
one of these:

| Status and code | Meaning |
| --- | --- |
| `401 SIGN_IN_REQUIRED` | The platform holds an actor secret and the request carries no verified D-028 actor |
| `503 WORKSPACE_MISCONFIGURED` | A hosted Pantheon relayed to a platform with no actor secret |
| `500 WORKSPACE_STORE_CORRUPT` | The actor's stored document cannot be read. It is never overwritten. Repair is an operator action: restore it from backup, or move aside the file named by the SHA-256 of the actor id. Both need the owner's authorization |
| `503 WORKSPACE_UNAVAILABLE` | The store could not be read or written |
| `503 PLATFORM_UNAVAILABLE` | From Pantheon's relay: the platform was unreachable or answered unusably |

An actor may keep at most 8 workspaces, a bound that keeps the worst-case
stored document inside its 2 MiB limit. The owner serializes writes with
a lock inside one process, so the platform API runs as a single worker.

Pantheon's relay accepts writes only with an `application/json` content
type. It also refuses them when `Sec-Fetch-Site` is `cross-site` or `Origin`
names another host. A request with no `Origin` header is accepted, because
the JSON content type already rules out a plain cross-site form post.

## Semantics

- **Atomic.** A batch is validated against a working copy and applied in
  full, or refused with nothing written. Each accepted batch or restore
  increments `revision` by one and records `{revision, updatedAt,
  operationId, origin}`. The owner keeps the last 20 revisions for restore.
  Explicit `null` is refused for every optional field, and a `node` is never
  `.` or `..`.
- **Idempotent.** The owner remembers the last 64 operation ids for each
  workspace. Resubmitting an id with the same body returns the original
  result with `replayed: true`. Resubmitting it with a different body is
  `409 OPERATION_CONFLICT`. Restores share this namespace. A replay whose
  revision is no longer retained returns the current workspace, with
  `operation.revision` still naming the original result, so clients do not
  render a replay's snapshot. Because only 64 ids are remembered, a client
  never resubmits a stored Igor batch on its own (see *Igor's operations*).
- **Stale writes.** When `baseRevision` is present and differs from the
  current revision, the batch gets `409 WORKSPACE_STALE`. Igor's batches omit
  it and apply to the current revision.
- **Geometry.** For every instance, `x + w <= 12` and `y + h <= 48`, with `w`
  and `h` at least the widget's `size.min`, and no two instances overlap.
- **Registry rules.**
  - `widget` must be registered.
  - `config` may use only the keys that widget lists.
  - The count of a widget never exceeds its `maxInstances`.
- **Instance ids.** When `open` names no instance, the owner assigns the
  widget id with `.` replaced by `-` (`frige.manuscript` becomes
  `frige-manuscript`), then adds `-2`, `-3` and so on. A deterministic id lets
  Igor address a widget that a studio opened.
- **Placement.** `open` without `at` scans rows from the top and columns from
  the left. It places the widget at the first position that fits its
  preferred size, then tries its minimum size. If neither fits, the batch
  gets `422 WORKSPACE_FULL`.
- **Locks.** `move`, `configure` and `close` on a locked instance are `409
  WORKSPACE_LOCKED`. `lock` and `unlock` are user-only: a batch whose
  `origin.kind` is `igor` and contains either gets `422 WORKSPACE_REJECTED`.
  Locks are a user constraint on composition, not a security boundary. The
  user can always change their own workspace.
- **`studio`** sets the workspace title to the studio's title and arranges
  the preset in four steps:
  1. For each preset widget, the first unlocked instance moves to the preset
     geometry. It keeps its instance id and config, so the conversation
     continues.
  2. Every other unlocked instance closes. That covers widgets not in the
     preset, surplus copies, and copies of a widget already represented by a
     locked instance.
  3. Preset widgets with no instance open with default ids.
  4. Locked instances stay where they are. A preset placement that would
     overlap one is placed as `open` without `at` would place it.
- **`configure`** replaces the instance's config. From `origin.kind`
  `igor` it is refused on `igor.conversation` (`422 WORKSPACE_REJECTED`),
  because replacing that config would drop the saved conversation id.
- **`project`** sets the active project. A widget that accepts `project` but
  has none in its config uses the workspace's project.
- **`focus`** must name an existing instance. Closing the focused instance
  clears `focus`.
- **Origin is provenance, not authority.** The browser asserts `origin`, and
  the owner records it as given. Every batch is authorized as the verified
  actor acting on their own workspace (class A).

## Context envelope (milestone 3)

> D-036 adds `attachments`: the outlines of the active Frige book's converted uploads that the author approved as context, read from Frige's `GET /project/attachments/<id>/outline`, bounded to 10 uploads of 200 lines (trimmed first when the 24 KiB envelope is full, after the passage).

[`stex.workspace.context.v1`](context.v1.schema.json) is the compact state
an Igor workspace turn receives. Pantheon's workspace page assembles it
from owner responses. It holds these fields:

- the workspace record's identity, revision, project, focus and widgets;
- up to 20 projects;
- the capabilities the actor's grants allow;
- under an active Frige grant with `read-source`, the focused piece's text
  (up to 12,000 characters) and hash;
- the focused node's latest change.

Igor receives it as untrusted turn context, never as instructions. Igor
retrieves nothing else on its own: the envelope is the whole state for that
turn.

The `frige.revision` widget compares the latest change on a node with its
base and offers Undo. The `frige.proof` widget shows the last build and
flags it `stale` when the node's hash has moved since. The `revision`
studio arranges the conversation, manuscript, revision and proof widgets.

## Igor's operations

Igor's reply proposes operations without any Hermes tool:

1. For a turn sent from the workspace, the inference service adds trusted
   instructions describing the block below, the registered widget ids,
   default instance ids and studio ids. Other turns are unchanged.
2. The model may end its reply with at most one fenced block, starting on
   its own line:

   ````text
   ```stex-workspace
   {"operations": [{"op": "studio", "studio": "editorial"}]}
   ```
   ````

3. The inference service parses the block. It drops it when the reply was
   cut short, when it is larger than 4 KiB, or when it fails this schema
   (`lock` and `unlock` are never allowed from Igor). It strips the block from
   the prose, appends a plain notice for anything set aside, and emits a
   `stex.hermes.turn.v1` `proposal` event with payload
   `{"kind": "stex.workspace.operations.v1", "operations": [...],
   "simulated": <bool>}`.
4. Igor re-validates the payload and stores it on the assistant message as
   `workspace: {operations, simulated}`, an additive field of
   `stex.igor.conversations.v1`. A retry clears it.
5. Pantheon's conversation widget submits the operations of a reply it saw
   arrive (pending, then complete) once, with `operationId`
   `igor-<messageId>` and `origin` `{kind: "igor", conversation, message,
   simulated}`. The owner's verdict is shown beside the message. A
   historical reply that has no verdict in this browser is never submitted
   automatically, because the owner remembers only recent ids and an old
   batch would rearrange the current layout. It offers an explicit
   **Apply** instead.

The deterministic fake transport recognizes a message of the form
`Simulate workspace: <json>` and emits that payload with `simulated: true`,
so local verification needs no paid inference. Simulated operations are
labelled as simulated. They change only presentation state, never canonical
engine state.

## Versioning

These contracts are v1. A breaking change needs a new version beside them,
and changes to the registry's widgets or studios are additive.
