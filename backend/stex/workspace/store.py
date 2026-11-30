"""One JSON document per actor, written atomically.

The file name is the SHA-256 hex digest of the actor id, never the id itself.
Callers serialize access (the service holds a lock). A document that cannot be
read or validated fails closed with ``WORKSPACE_STORE_CORRUPT``; it is never
replaced with an empty one, so user data is not silently reset. Writes go to a
temporary file in the same directory and ``os.replace`` into place.
"""

from __future__ import annotations

import contextlib
import hashlib
import json
import os
import threading
from pathlib import Path

from pydantic import ValidationError

from stex.workspace.errors import WorkspaceError
from stex.workspace.models import StoreDocument

MAX_FILE_BYTES = 2 * 1024 * 1024


class WorkspaceStore:
    """Reads and writes an actor's workspace document."""

    def __init__(self, directory: Path) -> None:
        """Remember the data directory; it is created on the first write."""
        self.directory = directory

    def path_for(self, actor_id: str) -> Path:
        """The actor's document path (digest of the id)."""
        return self.directory / f"{hashlib.sha256(actor_id.encode('utf-8')).hexdigest()}.json"

    def load(self, actor_id: str) -> StoreDocument:
        """The actor's document, empty when none exists. Raises ``WorkspaceError`` if corrupt."""
        path = self.path_for(actor_id)
        try:
            size = path.stat().st_size
        except FileNotFoundError:
            return StoreDocument(schemaVersion="stex.workspace.store.v1", workspaces={})
        corrupt = WorkspaceError(500, "WORKSPACE_STORE_CORRUPT", "The saved workspace could not be read.")
        if size > MAX_FILE_BYTES:
            raise corrupt
        try:
            return StoreDocument.model_validate(json.loads(path.read_bytes().decode("utf-8")))
        except (ValueError, ValidationError, RecursionError) as error:
            raise corrupt from error

    def save(self, actor_id: str, document: StoreDocument) -> None:
        """Atomically replace the actor's document. Raises 413 when it would exceed the bound."""
        payload = document.model_dump_json(by_alias=True).encode("utf-8")
        if len(payload) > MAX_FILE_BYTES:
            raise WorkspaceError(413, "WORKSPACE_TOO_LARGE", "The saved workspaces are too large.")
        self.directory.mkdir(parents=True, exist_ok=True)
        path = self.path_for(actor_id)
        temporary = path.with_name(f".{path.name}.{os.getpid()}.{threading.get_ident()}.tmp")
        try:
            with temporary.open("wb") as handle:
                handle.write(payload)
                handle.flush()
                os.fsync(handle.fileno())
            os.replace(temporary, path)
        finally:
            with contextlib.suppress(OSError):
                temporary.unlink()
