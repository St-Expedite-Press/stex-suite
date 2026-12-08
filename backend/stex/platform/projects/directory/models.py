"""Typed records for the Suite project directory.

``ProjectRecord`` and ``ProjectStoreDocument`` mirror ``protocol/platform/project.v1`` and
``project-store.v1`` (closed records, validated on every load). The response models mirror
``project-directory.v1``. ``backend/tests/test_project_directory.py`` checks both against the
published schemas.
"""

from __future__ import annotations

import re
from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator
from pydantic.alias_generators import to_camel

RECORD_SCHEMA: Literal["stex.platform.project.v1"] = "stex.platform.project.v1"
STORE_SCHEMA: Literal["stex.platform.project-store.v1"] = "stex.platform.project-store.v1"
DIRECTORY_SCHEMA: Literal["stex.platform.project-directory.v1"] = "stex.platform.project-directory.v1"
CREATE_SCHEMA: Literal["stex.platform.project-create.v1"] = "stex.platform.project-create.v1"
# A lowercase UUID: the id of the confirmed Igor decision that created the project.
DECISION_ID = r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$"
DIGEST = r"^[0-9a-f]{64}$"
REFERENCE_PREFIX = "stex://suite/project/"
PROJECT_ID = r"^[a-z0-9][a-z0-9-]{0,63}$"
ACTOR_ID = r"^[\x21-\x7e]{1,128}$"
RESOURCE_REF = r"^stex://[a-z][a-z0-9-]{0,31}/[a-z][a-z0-9-]{0,31}/[A-Za-z0-9._-]{1,128}$"
RESOURCE_KIND = r"^[a-z][a-z0-9-]{0,31}$"
MAX_PROJECTS = 2000
MAX_NAME = 200
_CONTROL = re.compile(r"[\x00-\x1f\x7f]")
_RFC3339 = re.compile(r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,9})?(Z|[+-]\d{2}:\d{2})$")

Role = Literal["owner", "member"]
MatchKind = Literal["exact-name", "exact-alias", "suggestion"]


def valid_name(value: str) -> str:
    """A title or alias: 1 to 200 characters, no control characters, not only whitespace."""
    if not 0 < len(value) <= MAX_NAME or _CONTROL.search(value) or not value.strip():
        raise ValueError("a name has 1 to 200 characters, no control characters, and is not blank")
    return value


def valid_time(value: str) -> str:
    """An RFC 3339 time with an offset, kept exactly as written."""
    if _RFC3339.fullmatch(value) is None:
        raise ValueError("a time is RFC 3339 with an offset")
    datetime.fromisoformat(value.replace("Z", "+00:00"))
    return value


class _Record(BaseModel):
    # Strict: a stored `true`, `"1"` or `1.0` is never read as revision 1. Validate raw JSON (JSON mode).
    model_config = ConfigDict(
        frozen=True, alias_generator=to_camel, populate_by_name=True, extra="forbid", strict=True
    )


class Resource(_Record):
    """A link to a studio-native resource, resolved by its owner."""

    ref: str = Field(pattern=RESOURCE_REF)
    kind: str = Field(pattern=RESOURCE_KIND)


class Creation(_Record):
    """How a project was created: the confirmed decision and a digest of the request that used it."""

    decision_id: str = Field(pattern=DECISION_ID)
    request_digest: str = Field(pattern=DIGEST)


class ProjectRecord(_Record):
    """One stored ``stex.platform.project.v1`` record."""

    schema_version: Literal["stex.platform.project.v1"]
    id: str = Field(pattern=PROJECT_ID)
    title: str
    aliases: tuple[str, ...] = Field(max_length=16)
    owner: str = Field(pattern=ACTOR_ID)
    audience: Literal["private", "project"]
    members: tuple[str, ...] = Field(max_length=64)
    resources: tuple[Resource, ...] = Field(max_length=16)
    revision: int = Field(ge=1)
    created_at: str
    updated_at: str
    # Absent for records that predate creation through the API (for example the seed).
    creation: Creation | None = None

    @field_validator("title")
    @classmethod
    def _title(cls, value: str) -> str:
        """The title is a valid name."""
        return valid_name(value)

    @field_validator("created_at", "updated_at")
    @classmethod
    def _times(cls, value: str) -> str:
        """Times are RFC 3339 with an offset."""
        return valid_time(value)

    @field_validator("aliases")
    @classmethod
    def _aliases(cls, value: tuple[str, ...]) -> tuple[str, ...]:
        """Each alias is a valid name, and none repeats."""
        if len(set(value)) != len(value):
            raise ValueError("aliases are unique")
        return tuple(valid_name(alias) for alias in value)

    @field_validator("members")
    @classmethod
    def _members(cls, value: tuple[str, ...]) -> tuple[str, ...]:
        """Each member is an actor id, and none repeats."""
        if len(set(value)) != len(value) or any(re.fullmatch(ACTOR_ID, member) is None for member in value):
            raise ValueError("members are unique actor ids")
        return value

    @model_validator(mode="after")
    def _audience(self) -> ProjectRecord:
        """A private project has no members, and the owner is never also listed as a member."""
        if self.audience == "private" and self.members:
            raise ValueError("a private project has no members")
        if self.owner in self.members:
            raise ValueError("the owner is not also a member")
        return self

    def role_of(self, actor: str) -> Role | None:
        """The actor's relation to this project, or ``None`` when they may not discover it."""
        if actor == self.owner:
            return "owner"
        if self.audience == "project" and actor in self.members:
            return "member"
        return None


class ProjectStoreDocument(_Record):
    """The stored document: unique ids, and at most one project per owner and decision."""

    schema_version: Literal["stex.platform.project-store.v1"]
    projects: tuple[ProjectRecord, ...] = Field(max_length=MAX_PROJECTS)

    @model_validator(mode="after")
    def _unique(self) -> ProjectStoreDocument:
        """Project ids are unique across the document."""
        ids = [project.id for project in self.projects]
        if len(set(ids)) != len(ids):
            raise ValueError("project ids are unique")
        decisions = [
            (project.owner, project.creation.decision_id) for project in self.projects if project.creation
        ]
        if len(set(decisions)) != len(decisions):
            raise ValueError("one decision creates at most one project per owner")
        return self


class _Reply(BaseModel):
    model_config = ConfigDict(frozen=True, alias_generator=to_camel, populate_by_name=True)


class ProjectView(_Reply):
    """A project as one of its members sees it; other members' ids are never included."""

    id: str
    reference: str
    title: str
    aliases: tuple[str, ...]
    role: Role
    resources: tuple[Resource, ...]
    revision: int
    updated_at: str

    @classmethod
    def of(cls, record: ProjectRecord, role: Role) -> ProjectView:
        """The member's view of ``record``."""
        return cls(
            id=record.id,
            reference=REFERENCE_PREFIX + record.id,
            title=record.title,
            aliases=record.aliases,
            role=role,
            resources=record.resources,
            revision=record.revision,
            updated_at=record.updated_at,
        )


class ProjectList(_Reply):
    """The caller's accessible projects."""

    schema_version: Literal["stex.platform.project-directory.v1"] = Field(default=DIRECTORY_SCHEMA)
    projects: tuple[ProjectView, ...]


class ProjectReply(_Reply):
    """One accessible project."""

    schema_version: Literal["stex.platform.project-directory.v1"] = Field(default=DIRECTORY_SCHEMA)
    project: ProjectView


class CreateProject(_Record):
    """``stex.platform.project-create.v1``: what the person confirmed. The owner is never in the body."""

    schema_version: Literal["stex.platform.project-create.v1"]
    decision_id: str = Field(pattern=DECISION_ID)
    title: str
    aliases: tuple[str, ...] = Field(default=(), max_length=16)

    @field_validator("title")
    @classmethod
    def _title(cls, value: str) -> str:
        """The title is a valid name."""
        return valid_name(value)

    @field_validator("aliases")
    @classmethod
    def _aliases(cls, value: tuple[str, ...]) -> tuple[str, ...]:
        """Each alias is a valid name, and none repeats."""
        if len(set(value)) != len(value):
            raise ValueError("aliases are unique")
        return tuple(valid_name(alias) for alias in value)


class ProjectCreated(_Reply):
    """A created project, or the one an identical retry already created (``replayed``)."""

    schema_version: Literal["stex.platform.project-directory.v1"] = Field(default=DIRECTORY_SCHEMA)
    project: ProjectView
    replayed: bool


class Matched(_Reply):
    """What matched exactly: the stored title or approved alias (``stex.igor.association.v1``)."""

    kind: Literal["name", "alias"]
    text: str


class Candidate(_Reply):
    """A project the person may choose (the ``stex.hermes.retrieval-result.v1`` candidate shape)."""

    project_id: str
    title: str
    match: MatchKind
    why: str


class Resolution(_Reply):
    """The resolution of one name over the caller's accessible projects."""

    schema_version: Literal["stex.platform.project-directory.v1"] = Field(default=DIRECTORY_SCHEMA)
    outcome: Literal["exact", "choice", "none"]
    project: ProjectView | None = None
    matched: Matched | None = None
    candidates: tuple[Candidate, ...]
    truncated: bool
