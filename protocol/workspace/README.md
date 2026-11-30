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
| `GET /api/platform/v1/workspaces/{id}` | — | `200` workspace. An unsaved id returns the `conversation` studio at revision `0` and writes nothing | `400 WORKSPACE_INVALID` (bad id) |
| `POST /api/platform/v1/workspaces/{id}/operations` | `stex.workspace.operations.v1` | `200 {workspace, operation: {operationId, revision, replayed}}` | `400 WORKSPACE_INVALID`, `409 WORKSPACE_STALE`, `409 WORKSPACE_LOCKED`, `409 OPERATION_CONFLICT`, `413 WORKSPACE_TOO_LARGE`, `422 WORKSPACE_REJECTED`, `422 WORKSPACE_FULL` |
| `GET /api/platform/v1/workspaces/{id}/revisions` | — | `200 {revisions: [{revision, updatedAt, operationId, origin}]}`, newest first, at most 20 | `400 WORKSPACE_INVALID` |
| `POST /api/platform/v1/workspaces/{id}/restore` | `{operationId, revision, baseRevision?}` | `200` as for operations; the new revision's content equals the restored one | `404 WORKSPACE_NOT_FOUND` (revision no longer retained), plus the operation errors |

Errors use the platform API's existing error envelope. Bodies over 32 KiB are
refused with `413`.

## Semantics

- **Atomic.** A batch is validated against a working copy and applied in
  full, or refused with nothing written. Each accepted batch or restore
  increments `revision` by one and records `{revision, updatedAt,
  operationId, origin}`. The owner keeps the last 20 revisions for restore.
- **Idempotent.** The owner remembers the last 64 operation ids for each
  workspace. Resubmitting an id with the same body returns the original
  result with `replayed: true`. Resubmitting it with a different body is
  `409 OPERATION_CONFLICT`.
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
- **`studio`** arranges a preset in four steps:
  1. Unlocked instances whose widget is in the preset move to the preset
     geometry and keep their instance id and config, so the conversation
     continues.
  2. Unlocked instances whose widget is not in the preset close.
  3. Preset widgets with no instance open with default ids.
  4. Locked instances stay where they are. A preset placement that would
     overlap one is placed as `open` without `at` would place it.
- **`project`** sets the active project. A widget that accepts `project` but
  has none in its config uses the workspace's project.
- **`focus`** must name an existing instance. Closing the focused instance
  clears `focus`.
- **Origin is provenance, not authority.** The browser asserts `origin`, and
  the owner records it as given. Every batch is authorized as the verified
  actor acting on their own workspace (class A).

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
5. Pantheon's conversation widget submits each completed message's
   operations once, with `operationId` `igor-<messageId>` and `origin`
   `{kind: "igor", conversation, message, simulated}`. Idempotency makes a
   reload or a repeated submission safe. The workspace owner's verdict is
   shown beside the message.

The deterministic fake transport recognizes a message of the form
`Simulate workspace: <json>` and emits that payload with `simulated: true`,
so local verification needs no paid inference. Simulated operations are
labelled as simulated. They change only presentation state, never canonical
engine state.

## Versioning

These contracts are v1. A breaking change needs a new version beside them,
and changes to the registry's widgets or studios are additive.
