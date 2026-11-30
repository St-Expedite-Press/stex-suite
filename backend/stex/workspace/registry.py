"""Loader and structural validator for ``stex.workspace.widgets.v1``.

The registry declares which widgets exist and which studio presets arrange them.
It grants no data access. An invalid registry raises ``RegistryError`` at
startup, so the platform never serves or enforces a guessed registry. The raw
document is kept so ``GET /workspaces/widgets`` serves exactly what is published.
"""

from __future__ import annotations

import json
from dataclasses import dataclass
from pathlib import Path
from typing import Annotated, Any, Literal

from pydantic import BaseModel, ConfigDict, Field, ValidationError

from stex.workspace.errors import RegistryError
from stex.workspace.models import CONFIG_KEYS, Geometry, Slug, WidgetId


class _Loose(BaseModel):
    """Registry rows carry descriptive fields the owner does not enforce."""

    model_config = ConfigDict(extra="ignore")


class Size(_Loose):
    """A width and height in grid cells."""

    w: Annotated[int, Field(ge=1, le=12)]
    h: Annotated[int, Field(ge=1, le=24)]


class SizeRange(_Loose):
    """Minimum and preferred size of a widget."""

    min: Size
    preferred: Size


class WidgetSpec(_Loose):
    """One registered widget."""

    id: WidgetId
    version: Annotated[int, Field(ge=1)]
    config: tuple[str, ...]
    size: SizeRange
    max_instances: Annotated[int, Field(ge=1, le=12)] = Field(alias="maxInstances")


class Placement(_Loose):
    """A widget's place in a studio preset."""

    widget: WidgetId
    at: Geometry


class StudioSpec(_Loose):
    """A studio preset."""

    id: Slug
    title: str
    widgets: tuple[Placement, ...]


class Grid(_Loose):
    """The grid dimensions."""

    columns: Literal[12]
    rows: Literal[48]


class RegistryDocument(_Loose):
    """The registry file."""

    schema_version: Literal["stex.workspace.widgets.v1"] = Field(alias="schemaVersion")
    grid: Grid
    widgets: tuple[WidgetSpec, ...]
    studios: tuple[StudioSpec, ...]


def overlaps(a: Geometry, b: Geometry) -> bool:
    """Whether two rectangles share any cell."""
    return a.x < b.x + b.w and b.x < a.x + a.w and a.y < b.y + b.h and b.y < a.y + a.h


@dataclass(frozen=True)
class WidgetRegistry:
    """A validated registry: typed rows for enforcement and the raw document for serving."""

    raw: dict[str, Any]
    widgets: dict[str, WidgetSpec]
    studios: dict[str, StudioSpec]

    def widget_instance_prefix(self, widget: str) -> str:
        """The default instance id of a widget: dots become hyphens."""
        return widget.replace(".", "-")


def _check(document: RegistryDocument) -> tuple[dict[str, WidgetSpec], dict[str, StudioSpec]]:
    """Enforce uniqueness, size, config-key and preset rules the schema cannot express."""
    widgets: dict[str, WidgetSpec] = {}
    for spec in document.widgets:
        if spec.id in widgets:
            raise RegistryError(f"Duplicate widget id {spec.id}.")
        if not set(spec.config) <= CONFIG_KEYS or len(set(spec.config)) != len(spec.config):
            raise RegistryError(f"Widget {spec.id} lists an unknown or repeated config key.")
        low, high = spec.size.min, spec.size.preferred
        if low.w > high.w or low.h > high.h:
            raise RegistryError(f"Widget {spec.id} has a preferred size below its minimum.")
        if len(spec.id.replace(".", "-")) > 56:
            raise RegistryError(f"Widget {spec.id} is too long to derive instance ids.")
        widgets[spec.id] = spec
    studios: dict[str, StudioSpec] = {}
    for studio in document.studios:
        if studio.id in studios:
            raise RegistryError(f"Duplicate studio id {studio.id}.")
        placed: list[Geometry] = []
        counts: dict[str, int] = {}
        for item in studio.widgets:
            found = widgets.get(item.widget)
            if found is None:
                raise RegistryError(f"Studio {studio.id} names unregistered widget {item.widget}.")
            at = item.at
            if at.x + at.w > 12 or at.y + at.h > 48 or at.w < found.size.min.w or at.h < found.size.min.h:
                raise RegistryError(
                    f"Studio {studio.id} places {item.widget} outside the grid or below its minimum."
                )
            if any(overlaps(at, other) for other in placed):
                raise RegistryError(f"Studio {studio.id} has overlapping placements.")
            counts[item.widget] = counts.get(item.widget, 0) + 1
            if counts[item.widget] > 1:
                raise RegistryError(f"Studio {studio.id} places {item.widget} more than once.")
            placed.append(at)
        studios[studio.id] = studio
    if "conversation" not in studios:
        raise RegistryError("The registry must define the conversation studio.")
    return widgets, studios


def load_widget_registry(path: Path) -> WidgetRegistry:
    """Read and validate the registry; raise ``RegistryError`` for anything invalid."""
    try:
        raw = json.loads(path.read_bytes().decode("utf-8"))
        document = RegistryDocument.model_validate(raw)
    except (OSError, ValueError, ValidationError) as error:
        raise RegistryError(f"The workspace widget registry is invalid: {error}") from error
    widgets, studios = _check(document)
    return WidgetRegistry(raw=raw, widgets=widgets, studios=studios)
