"""Workspace logic: validation, atomic batches, idempotency, revisions and restore.

Callable without HTTP. Ownership: the platform API owns workspace records
(presentation state only). Failure behaviour: every refusal is a
``WorkspaceError`` with a stable code, a failed batch writes nothing, a corrupt
document fails closed, and writes are serialized by one process-wide lock.
Rules follow ``protocol/workspace/README.md`` exactly.
"""

from __future__ import annotations

import hashlib
import json
import re
import threading
from collections.abc import Callable
from datetime import UTC, datetime
from typing import Any

from pydantic import BaseModel, ValidationError

from stex.workspace.errors import WorkspaceError
from stex.workspace.models import (
    ApplyResponse,
    CloseOp,
    Config,
    ConfigureOp,
    FocusOp,
    Geometry,
    LockOp,
    MoveOp,
    OpenOp,
    OperationBatch,
    OperationOutcome,
    OperationRecord,
    Origin,
    ProjectOp,
    RestoreRequest,
    RevisionList,
    RevisionRecord,
    RevisionSummary,
    StudioOp,
    UnlockOp,
    WidgetInstance,
    Workspace,
    WorkspaceEntry,
)
from stex.workspace.registry import WidgetRegistry, WidgetSpec, overlaps
from stex.workspace.store import WorkspaceStore

MAX_BODY_BYTES = 32 * 1024
MAX_REVISIONS = 20
MAX_OPERATIONS = 64
MAX_WIDGETS = 12
# Worst case per workspace: 21 snapshots of 12 widgets at maximum config (about 7.8 KB each) plus
# 64 operation records, about 180 KB; eight workspaces stay well inside the store's 2 MiB bound.
MAX_WORKSPACES = 8
# Workspace ids that name a route of their own.
RESERVED_IDS = frozenset({"widgets"})
COLUMNS = 12
ROWS = 48
_SLUG = r"^[a-z0-9][a-z0-9-]{0,63}$"
_EPOCH = "1970-01-01T00:00:00.000Z"

Clock = Callable[[], datetime]


def _now() -> datetime:
    return datetime.now(UTC)


def _stamp(moment: datetime) -> str:
    """RFC 3339 UTC with milliseconds."""
    return moment.astimezone(UTC).strftime("%Y-%m-%dT%H:%M:%S.") + f"{moment.microsecond // 1000:03d}Z"


def _rejected(message: str) -> WorkspaceError:
    return WorkspaceError(422, "WORKSPACE_REJECTED", message)


def _invalid(message: str) -> WorkspaceError:
    return WorkspaceError(400, "WORKSPACE_INVALID", message)


def _digest(kind: str, body: Any) -> str:
    """SHA-256 of the canonical request body, prefixed with its route kind."""
    canonical = json.dumps(body, sort_keys=True, separators=(",", ":"), ensure_ascii=False)
    return hashlib.sha256(f"{kind}:{canonical}".encode()).hexdigest()


def _parse[T: BaseModel](model: type[T], body: bytes) -> tuple[T, Any]:
    """Bound, decode and validate a request body. Returns the model and the raw JSON."""
    if len(body) > MAX_BODY_BYTES:
        raise WorkspaceError(413, "WORKSPACE_TOO_LARGE", "Keep this request below 32 KiB.")
    try:
        raw = json.loads(body.decode("utf-8"))
        return model.model_validate(raw), raw
    except (UnicodeDecodeError, ValueError, RecursionError, ValidationError) as error:
        # ValidationError subclasses ValueError; the message names no user content.
        raise _invalid("Send a valid stex.workspace.operations.v1 request.") from error


class _Working:
    """A mutable working copy of one workspace that a batch changes before it is committed."""

    def __init__(self, registry: WidgetRegistry, workspace: Workspace, origin: Origin) -> None:
        """Copy ``workspace`` so a refused batch leaves the original untouched."""
        self.registry = registry
        self.workspace = workspace.model_copy(deep=True)
        self.origin = origin

    # -- lookup and geometry ------------------------------------------------

    def find(self, instance: str) -> WidgetInstance:
        """The named instance, or a 422 rejection."""
        for item in self.workspace.widgets:
            if item.instance == instance:
                return item
        raise _rejected(f"There is no widget instance {instance}.")

    def _check_geometry(self, widget: str, at: Geometry, ignore: str | None = None) -> None:
        """Bounds, minimum size and overlap for a proposed placement."""
        minimum = self.registry.widgets[widget].size.min
        if at.x + at.w > COLUMNS or at.y + at.h > ROWS:
            raise _rejected("The widget does not fit inside the grid.")
        if at.w < minimum.w or at.h < minimum.h:
            raise _rejected(f"{widget} cannot be smaller than {minimum.w} by {minimum.h} cells.")
        for other in self.workspace.widgets:
            if other.instance != ignore and overlaps(at, other.at):
                raise _rejected("The widget would overlap another widget.")

    def _free(self, at: Geometry, obstacles: list[Geometry]) -> bool:
        return at.x + at.w <= COLUMNS and at.y + at.h <= ROWS and not any(overlaps(at, o) for o in obstacles)

    def _scan(self, widget: str, obstacles: list[Geometry]) -> Geometry:
        """First free spot scanning rows top-down, columns left-right: preferred size, then minimum."""
        size = self.registry.widgets[widget].size
        for want in (size.preferred, size.min):
            for y in range(ROWS):
                for x in range(COLUMNS):
                    candidate = Geometry(x=x, y=y, w=want.w, h=want.h)
                    if self._free(candidate, obstacles):
                        return candidate
        raise WorkspaceError(422, "WORKSPACE_FULL", "There is no room left for this widget.")

    def _new_id(self, widget: str) -> str:
        """Deterministic instance id: the widget id with dots as hyphens, then -2, -3 and so on."""
        base = widget.replace(".", "-")
        taken = {item.instance for item in self.workspace.widgets}
        candidate, number = base, 1
        while candidate in taken:
            number += 1
            candidate = f"{base}-{number}"
        return candidate

    def _count(self, widget: str) -> int:
        return sum(1 for item in self.workspace.widgets if item.widget == widget)

    def _check_config(self, widget: str, config: Config) -> None:
        allowed = set(self.registry.widgets[widget].config)
        if not config.keys() <= allowed:
            raise _rejected(f"{widget} does not accept those config keys.")

    def _spec(self, widget: str) -> WidgetSpec:
        spec = self.registry.widgets.get(widget)
        if spec is None:
            raise _rejected(f"{widget} is not a registered widget.")
        return spec

    def _append(
        self, widget: str, at: Geometry, config: Config, instance: str | None = None
    ) -> WidgetInstance:
        spec = self._spec(widget)
        if self._count(widget) >= spec.max_instances:
            raise _rejected(f"{widget} allows at most {spec.max_instances} instance(s).")
        if len(self.workspace.widgets) >= MAX_WIDGETS:
            raise WorkspaceError(422, "WORKSPACE_FULL", "A workspace holds at most 12 widgets.")
        item = WidgetInstance(
            instance=instance or self._new_id(widget),
            widget=widget,
            version=spec.version,
            at=at,
            locked=False,
            config=config,
        )
        self.workspace.widgets.append(item)
        return item

    # -- operations ----------------------------------------------------------

    def open(self, op: OpenOp) -> None:
        """Open a registered widget, placing it when no geometry is given."""
        self._spec(op.widget)
        config = op.config or Config()
        self._check_config(op.widget, config)
        if op.instance is not None and any(i.instance == op.instance for i in self.workspace.widgets):
            raise _rejected(f"Widget instance {op.instance} already exists.")
        if self._count(op.widget) >= self.registry.widgets[op.widget].max_instances:
            raise _rejected(
                f"{op.widget} allows at most {self.registry.widgets[op.widget].max_instances} instance(s)."
            )
        if op.at is not None:
            self._check_geometry(op.widget, op.at)
            at = op.at
        else:
            if len(self.workspace.widgets) >= MAX_WIDGETS:
                raise WorkspaceError(422, "WORKSPACE_FULL", "A workspace holds at most 12 widgets.")
            at = self._scan(op.widget, [i.at for i in self.workspace.widgets])
        self._append(op.widget, at, config, op.instance)

    def _unlocked(self, instance: str) -> WidgetInstance:
        item = self.find(instance)
        if item.locked:
            raise WorkspaceError(409, "WORKSPACE_LOCKED", f"{instance} is locked.")
        return item

    def close(self, op: CloseOp) -> None:
        """Close an unlocked instance; closing the focused one clears focus."""
        item = self._unlocked(op.instance)
        self.workspace.widgets.remove(item)
        if self.workspace.focus == op.instance:
            self.workspace.focus = None

    def move(self, op: MoveOp) -> None:
        """Move and/or resize an unlocked instance."""
        item = self._unlocked(op.instance)
        self._check_geometry(item.widget, op.at, ignore=item.instance)
        item.at = op.at

    def configure(self, op: ConfigureOp) -> None:
        """Replace an unlocked instance's config."""
        item = self._unlocked(op.instance)
        if self.origin.kind == "igor" and item.widget == "igor.conversation":
            # Replacing this config would drop the saved conversation id; only the user's widget sets it.
            raise _rejected("Igor cannot reconfigure its own conversation widget.")
        self._check_config(item.widget, op.config)
        item.config = op.config

    def focus(self, op: FocusOp) -> None:
        """Focus an existing instance."""
        self.workspace.focus = self.find(op.instance).instance

    def project(self, op: ProjectOp) -> None:
        """Set or clear the active project."""
        self.workspace.project = op.project

    def lock(self, op: LockOp | UnlockOp) -> None:
        """Lock or unlock an instance (user-only, enforced before the batch runs)."""
        self.find(op.instance).locked = op.op == "lock"

    def studio(self, op: StudioOp) -> None:
        """Arrange a preset: reuse unlocked instances, close the rest, open the missing, keep locks."""
        preset = self.registry.studios.get(op.studio)
        if preset is None:
            raise _rejected(f"{op.studio} is not a registered studio.")
        wanted = [placement.widget for placement in preset.widgets]
        self.workspace.title = preset.title
        original = list(self.workspace.widgets)
        locked = [i for i in original if i.locked]
        kept: dict[str, WidgetInstance] = {}  # preset widget -> the unlocked instance that takes its place
        for item in original:
            if item.locked or item.widget not in wanted or item.widget in kept:
                continue
            if any(i.widget == item.widget for i in locked):
                continue  # a locked instance already represents this widget
            kept[item.widget] = item
        keep_ids = {i.instance for i in locked} | {i.instance for i in kept.values()}
        # Unlocked instances that are not in the preset (or are surplus copies) close.
        self.workspace.widgets = [i for i in original if i.instance in keep_ids]
        if self.workspace.focus not in keep_ids:
            self.workspace.focus = None
        obstacles = [i.at for i in locked]
        for placement in preset.widgets:
            if any(i.widget == placement.widget for i in locked):
                continue
            existing = kept.get(placement.widget)
            at = placement.at
            if not self._free(at, obstacles):
                at = self._scan(placement.widget, obstacles)
            obstacles.append(at)
            if existing is not None:
                existing.at = at
            else:
                self._append(placement.widget, at, Config())
        # Overlap against unplaced old geometry cannot occur: every survivor was re-placed above.


def _apply_ops(working: _Working, batch: OperationBatch) -> None:
    """Run each operation of the batch against the working copy."""
    for op in batch.operations:
        match op:
            case OpenOp():
                working.open(op)
            case CloseOp():
                working.close(op)
            case MoveOp():
                working.move(op)
            case ConfigureOp():
                working.configure(op)
            case FocusOp():
                working.focus(op)
            case ProjectOp():
                working.project(op)
            case StudioOp():
                working.studio(op)
            case LockOp() | UnlockOp():
                working.lock(op)


class WorkspaceService:
    """Per-actor workspace records over a store, validated against a widget registry."""

    def __init__(self, registry: WidgetRegistry, store: WorkspaceStore, clock: Clock = _now) -> None:
        """Bind the registry, store and clock (a test seam)."""
        self.registry = registry
        self.store = store
        self.clock = clock
        self._lock = threading.Lock()

    def widgets(self) -> dict[str, Any]:
        """The published registry document."""
        return self.registry.raw

    def default(self, workspace_id: str) -> Workspace:
        """The unsaved workspace: the conversation studio at revision 0. Nothing is written."""
        studio = self.registry.studios["conversation"]
        widgets = [
            WidgetInstance(
                instance=placement.widget.replace(".", "-"),
                widget=placement.widget,
                version=self.registry.widgets[placement.widget].version,
                at=placement.at,
                locked=False,
                config=Config(),
            )
            for placement in studio.widgets
        ]
        return Workspace(
            schemaVersion="stex.workspace.v1",
            id=workspace_id,
            title=studio.title,
            project=None,
            revision=0,
            updatedAt=_EPOCH,
            widgets=widgets,
            focus=None,
        )

    def _check_id(self, workspace_id: str) -> None:
        if re.fullmatch(_SLUG, workspace_id) is None or workspace_id in RESERVED_IDS:
            raise _invalid("Choose a valid workspace id.")

    def _entry(self, actor_id: str, workspace_id: str) -> WorkspaceEntry | None:
        """Read one stored workspace; storage faults become 503, corruption stays 500."""
        try:
            with self._lock:
                return self.store.load(actor_id).workspaces.get(workspace_id)
        except OSError as error:
            raise WorkspaceError(
                503, "WORKSPACE_UNAVAILABLE", "Workspace storage failed; try again."
            ) from error

    def get(self, actor_id: str, workspace_id: str) -> Workspace:
        """The actor's workspace, or the unsaved default."""
        self._check_id(workspace_id)
        entry = self._entry(actor_id, workspace_id)
        return entry.workspace if entry else self.default(workspace_id)

    def revisions(self, actor_id: str, workspace_id: str) -> RevisionList:
        """Retained revisions, newest first (without content)."""
        self._check_id(workspace_id)
        entry = self._entry(actor_id, workspace_id)
        records = list(reversed(entry.revisions)) if entry else []
        return RevisionList(
            revisions=[
                RevisionSummary(
                    revision=r.revision, updatedAt=r.updated_at, operationId=r.operation_id, origin=r.origin
                )
                for r in records
            ]
        )

    def apply(self, actor_id: str, workspace_id: str, body: bytes) -> ApplyResponse:
        """Apply a ``stex.workspace.operations.v1`` batch atomically and idempotently."""
        self._check_id(workspace_id)
        batch, raw = _parse(OperationBatch, body)
        return self._commit(
            actor_id,
            workspace_id,
            operation_id=batch.operation_id,
            digest=_digest("operations", raw),
            base_revision=batch.base_revision,
            origin=batch.origin,
            build=lambda current: self._build_batch(current, batch),
        )

    def restore(self, actor_id: str, workspace_id: str, body: bytes) -> ApplyResponse:
        """Create a new revision equal to a retained one."""
        self._check_id(workspace_id)
        request, raw = _parse(RestoreRequest, body)
        holder: dict[str, WorkspaceEntry | None] = {}

        def build(current: Workspace) -> Workspace:
            entry = holder["entry"]
            for record in entry.revisions if entry else []:
                if record.revision == request.revision:
                    return record.workspace.model_copy(deep=True)
            raise WorkspaceError(404, "WORKSPACE_NOT_FOUND", "That revision is no longer retained.")

        return self._commit(
            actor_id,
            workspace_id,
            operation_id=request.operation_id,
            digest=_digest("restore", raw),
            base_revision=request.base_revision,
            origin=Origin(kind="user"),
            build=build,
            holder=holder,
        )

    def _build_batch(self, current: Workspace, batch: OperationBatch) -> Workspace:
        if batch.origin.kind == "igor" and any(isinstance(op, LockOp | UnlockOp) for op in batch.operations):
            raise _rejected("Only the user can lock or unlock a widget.")
        working = _Working(self.registry, current, batch.origin)
        _apply_ops(working, batch)
        return working.workspace

    def _commit(
        self,
        actor_id: str,
        workspace_id: str,
        *,
        operation_id: str,
        digest: str,
        base_revision: int | None,
        origin: Origin,
        build: Callable[[Workspace], Workspace],
        holder: dict[str, WorkspaceEntry | None] | None = None,
    ) -> ApplyResponse:
        """Shared transaction: replay check, stale check, build, record, write."""
        try:
            with self._lock:
                document = self.store.load(actor_id)
                entry = document.workspaces.get(workspace_id)
                if holder is not None:
                    holder["entry"] = entry
                current = entry.workspace if entry else self.default(workspace_id)
                prior = (
                    next((o for o in entry.operations if o.operation_id == operation_id), None)
                    if entry
                    else None
                )
                if prior is not None:
                    if prior.digest != digest:
                        raise WorkspaceError(
                            409,
                            "OPERATION_CONFLICT",
                            "That operation id was already used for a different request.",
                        )
                    return self._replay(entry, current, prior)
                if base_revision is not None and base_revision != current.revision:
                    raise WorkspaceError(
                        409, "WORKSPACE_STALE", "The workspace changed; reload and try again."
                    )
                if entry is None and len(document.workspaces) >= MAX_WORKSPACES:
                    raise WorkspaceError(422, "WORKSPACE_FULL", "Too many saved workspaces.")
                result = build(current)
                moment = _stamp(self.clock())
                result.revision = current.revision + 1
                result.updated_at = moment
                result = Workspace.model_validate(result.model_dump(by_alias=True))
                record = RevisionRecord(
                    revision=result.revision,
                    updatedAt=moment,
                    operationId=operation_id,
                    origin=origin,
                    workspace=result,
                )
                revisions = ([*entry.revisions] if entry else []) + [record]
                operations = ([*entry.operations] if entry else []) + [
                    OperationRecord(operationId=operation_id, digest=digest, revision=result.revision)
                ]
                document.workspaces[workspace_id] = WorkspaceEntry(
                    workspace=result,
                    revisions=revisions[-MAX_REVISIONS:],
                    operations=operations[-MAX_OPERATIONS:],
                )
                self.store.save(actor_id, document)
                return ApplyResponse(
                    workspace=result,
                    operation=OperationOutcome(
                        operationId=operation_id, revision=result.revision, replayed=False
                    ),
                )
        except OSError as error:
            raise WorkspaceError(
                503, "WORKSPACE_UNAVAILABLE", "Workspace storage failed; try again."
            ) from error

    def _replay(
        self, entry: WorkspaceEntry | None, current: Workspace, prior: OperationRecord
    ) -> ApplyResponse:
        """The original result: the retained revision when still held, else the current workspace."""
        retained = (
            next((r.workspace for r in entry.revisions if r.revision == prior.revision), None)
            if entry
            else None
        )
        return ApplyResponse(
            workspace=retained or current,
            operation=OperationOutcome(
                operationId=prior.operation_id, revision=prior.revision, replayed=True
            ),
        )


__all__ = ["MAX_BODY_BYTES", "WorkspaceService"]
