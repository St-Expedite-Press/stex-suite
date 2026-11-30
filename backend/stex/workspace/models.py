"""Typed mirrors of the ``protocol/workspace`` JSON Schemas, plus the stored document.

Every model forbids additional fields and runs in strict mode, so a malformed
body is refused rather than coerced. Wire names are camelCase aliases; code uses
snake_case. The schemas in ``protocol/workspace`` remain the contract; these
models are tested against them.
"""

from __future__ import annotations

from typing import Annotated, Any, Literal

from pydantic import AfterValidator, BaseModel, ConfigDict, Field, model_serializer, model_validator

SLUG = r"^[a-z0-9][a-z0-9-]{0,63}$"
WIDGET_ID = r"^[a-z][a-z0-9-]{0,31}\.[a-z][a-z0-9-]{0,31}$"
PROJECT_REFERENCE = r"^stex://[a-z][a-z0-9-]*/project/[A-Za-z0-9._-]{1,128}$"
NODE_ID = r"^[A-Za-z0-9._:-]{1,128}$"


def _not_dot_segment(value: str) -> str:
    """Refuse "." and "..": a node id must never become a path segment that climbs.

    The schema states this with a lookahead, which pydantic's regex engine lacks.
    """
    if value in {".", ".."}:
        raise ValueError("A node id cannot be . or ..")
    return value


NodeId = Annotated[str, Field(pattern=NODE_ID), AfterValidator(_not_dot_segment)]
IDENTIFIER = r"^[A-Za-z0-9_-]{1,64}$"
OPERATION_ID = r"^[A-Za-z0-9_-]{8,96}$"
CONFIG_KEYS = frozenset({"project", "node", "conversation"})

Slug = Annotated[str, Field(pattern=SLUG)]
WidgetId = Annotated[str, Field(pattern=WIDGET_ID)]
ProjectReference = Annotated[str, Field(pattern=PROJECT_REFERENCE, max_length=200)]
OperationId = Annotated[str, Field(pattern=OPERATION_ID)]


class Strict(BaseModel):
    """Base: unknown fields and type coercion are refused."""

    model_config = ConfigDict(extra="forbid", strict=True, populate_by_name=True)

    @model_validator(mode="before")
    @classmethod
    def _no_explicit_null(cls, data: Any) -> Any:
        """Refuse an explicit null for an optional field: the JSON Schemas allow it absent, never null."""
        if isinstance(data, dict):
            for name, info in cls.model_fields.items():
                if info.is_required() or info.default is not None:
                    continue
                for key in {name, info.alias or name}:
                    if key in data and data[key] is None:
                        raise ValueError(f"{key} must be omitted rather than null.")
        return data


class Geometry(Strict):
    """A rectangle in grid cells. Bounds beyond the schema's are the owner's checks."""

    x: Annotated[int, Field(ge=0, le=11)]
    y: Annotated[int, Field(ge=0, le=47)]
    w: Annotated[int, Field(ge=1, le=12)]
    h: Annotated[int, Field(ge=1, le=24)]


class Config(Strict):
    """Resource selections of one widget instance."""

    project: ProjectReference | None = None
    node: NodeId | None = None
    conversation: Annotated[str, Field(pattern=IDENTIFIER)] | None = None

    @model_serializer(mode="wrap")
    def _drop_unset(self, handler: Any) -> dict[str, Any]:
        """Omit absent keys so a stored config lists only what was chosen."""
        data: dict[str, Any] = handler(self)
        return {key: value for key, value in data.items() if value is not None}

    def keys(self) -> frozenset[str]:
        """The names of the keys that carry a value."""
        return frozenset(key for key in CONFIG_KEYS if getattr(self, key) is not None)


class Origin(Strict):
    """Provenance of a batch, recorded as the browser gave it."""

    kind: Literal["user", "igor"]
    conversation: Annotated[str, Field(pattern=IDENTIFIER)] | None = None
    message: Annotated[str, Field(pattern=IDENTIFIER)] | None = None
    simulated: bool | None = None

    @model_serializer(mode="wrap")
    def _drop_unset(self, handler: Any) -> dict[str, Any]:
        """Omit absent provenance fields."""
        data: dict[str, Any] = handler(self)
        return {key: value for key, value in data.items() if value is not None}


class WidgetInstance(Strict):
    """One placed widget."""

    instance: Slug
    widget: WidgetId
    version: Annotated[int, Field(ge=1)]
    at: Geometry
    locked: bool
    config: Config


class Workspace(Strict):
    """``stex.workspace.v1``: the stored record."""

    schema_version: Literal["stex.workspace.v1"] = Field(alias="schemaVersion")
    id: Slug
    title: Annotated[str, Field(min_length=1, max_length=80)]
    project: ProjectReference | None
    revision: Annotated[int, Field(ge=0)]
    updated_at: str = Field(alias="updatedAt", max_length=40)
    widgets: Annotated[list[WidgetInstance], Field(max_length=12)]
    focus: Slug | None


class OpenOp(Strict):
    """Open a registered widget."""

    op: Literal["open"]
    widget: WidgetId
    instance: Slug | None = None
    at: Geometry | None = None
    config: Config | None = None


class CloseOp(Strict):
    """Close an instance."""

    op: Literal["close"]
    instance: Slug


class MoveOp(Strict):
    """Move and/or resize an instance."""

    op: Literal["move"]
    instance: Slug
    at: Geometry


class ConfigureOp(Strict):
    """Replace an instance's resource selection."""

    op: Literal["configure"]
    instance: Slug
    config: Config


class FocusOp(Strict):
    """Focus an existing instance."""

    op: Literal["focus"]
    instance: Slug


class ProjectOp(Strict):
    """Set or clear the active project."""

    op: Literal["project"]
    project: ProjectReference | None


class StudioOp(Strict):
    """Arrange a registered studio preset."""

    op: Literal["studio"]
    studio: Slug


class LockOp(Strict):
    """User-only: lock an instance."""

    op: Literal["lock"]
    instance: Slug


class UnlockOp(Strict):
    """User-only: unlock an instance."""

    op: Literal["unlock"]
    instance: Slug


Operation = Annotated[
    OpenOp | CloseOp | MoveOp | ConfigureOp | FocusOp | ProjectOp | StudioOp | LockOp | UnlockOp,
    Field(discriminator="op"),
]


class OperationBatch(Strict):
    """``stex.workspace.operations.v1``."""

    schema_version: Literal["stex.workspace.operations.v1"] = Field(alias="schemaVersion")
    operation_id: OperationId = Field(alias="operationId")
    base_revision: Annotated[int, Field(ge=0)] | None = Field(default=None, alias="baseRevision")
    origin: Origin
    operations: Annotated[list[Operation], Field(min_length=1, max_length=8)]


class RestoreRequest(Strict):
    """Body of the restore route."""

    operation_id: OperationId = Field(alias="operationId")
    revision: Annotated[int, Field(ge=0)]
    base_revision: Annotated[int, Field(ge=0)] | None = Field(default=None, alias="baseRevision")


class OperationOutcome(Strict):
    """What happened to a submitted batch."""

    operation_id: str = Field(alias="operationId")
    revision: int
    replayed: bool


class ApplyResponse(Strict):
    """Success body of the operation and restore routes."""

    workspace: Workspace
    operation: OperationOutcome


class RevisionSummary(Strict):
    """One retained revision, without its content."""

    revision: int
    updated_at: str = Field(alias="updatedAt")
    operation_id: str = Field(alias="operationId")
    origin: Origin


class RevisionList(Strict):
    """Success body of the revisions route, newest first."""

    revisions: list[RevisionSummary]


class RevisionRecord(Strict):
    """A retained revision with full content, for restore."""

    revision: int
    updated_at: str = Field(alias="updatedAt")
    operation_id: str = Field(alias="operationId")
    origin: Origin
    workspace: Workspace


class OperationRecord(Strict):
    """A remembered operation id: the digest of its request and its result revision."""

    operation_id: str = Field(alias="operationId")
    digest: Annotated[str, Field(pattern=r"^[0-9a-f]{64}$")]
    revision: int


class WorkspaceEntry(Strict):
    """Everything stored for one workspace id."""

    workspace: Workspace
    revisions: Annotated[list[RevisionRecord], Field(max_length=20)]
    operations: Annotated[list[OperationRecord], Field(max_length=64)]


class StoreDocument(Strict):
    """The one JSON document kept per actor."""

    schema_version: Literal["stex.workspace.store.v1"] = Field(alias="schemaVersion")
    workspaces: dict[str, WorkspaceEntry]
