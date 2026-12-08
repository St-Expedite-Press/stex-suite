"""The Suite project store: one JSON document, read and validated on every request.

``projects.json`` in ``STEX_PROJECTS_DATA_DIR`` holds every ``stex.platform.project.v1`` record.
A missing file means no projects yet. A file that is too large, is not UTF-8 JSON, or breaks the
schema or the store rules (unique ids, a private project has no members) fails closed with
``PROJECT_STORE_CORRUPT``. Records are validated strictly (no type coercion), so the model refuses
what the published schema refuses; the directory never guesses or serves a partial list, and never
overwrites a document it could not read. Writes go to a temporary file in the same directory, are
flushed to disk, and replace the document with ``os.replace``, as the workspace store does. The
directory serializes every read and write in a process with one lock; one platform process owns a
data directory. On Windows another program holding the file open can still make the replace fail,
so it is retried briefly. An operating-system failure to read or write is ``503
PROJECT_STORE_UNAVAILABLE``, never reported as corruption, and leaves the document as it was.
"""

from __future__ import annotations

import contextlib
import os
import threading
import time
from pathlib import Path

from pydantic import ValidationError

from stex.platform.projects.directory.errors import DirectoryError
from stex.platform.projects.directory.models import STORE_SCHEMA, ProjectStoreDocument

MAX_FILE_BYTES = 2 * 1024 * 1024
# os.replace attempts on a transient PermissionError (Windows sharing), 50 ms apart.
REPLACE_ATTEMPTS = 5


def unavailable() -> DirectoryError:
    """The classified refusal for a read or write the operating system did not allow."""
    return DirectoryError(503, "PROJECT_STORE_UNAVAILABLE", "The project directory is busy. Try again.")


FILE_NAME = "projects.json"


class ProjectStore:
    """Reads the platform's project document."""

    def __init__(self, directory: Path) -> None:
        """Remember the data directory. Nothing is created until the first project is."""
        self.directory = directory
        self.path = directory / FILE_NAME

    def load(self) -> ProjectStoreDocument:
        """Every stored project. Raises 500 ``PROJECT_STORE_CORRUPT`` for an unusable document and 503
        ``PROJECT_STORE_UNAVAILABLE`` when the operating system refuses the read."""
        corrupt = DirectoryError(500, "PROJECT_STORE_CORRUPT", "The project directory could not be read.")
        try:
            size = self.path.stat().st_size
        except FileNotFoundError:
            return ProjectStoreDocument(schema_version=STORE_SCHEMA, projects=())
        except OSError as error:
            raise unavailable() from error
        if size > MAX_FILE_BYTES:
            raise corrupt
        try:
            content = self.path.read_bytes()
        except FileNotFoundError:
            return ProjectStoreDocument(schema_version=STORE_SCHEMA, projects=())
        except OSError as error:
            raise unavailable() from error
        try:
            # Strict JSON validation: invalid UTF-8, malformed JSON and wrong types are all refused here.
            return ProjectStoreDocument.model_validate_json(content)
        except (ValueError, ValidationError, RecursionError) as error:
            raise corrupt from error

    def save(self, document: ProjectStoreDocument) -> None:
        """Atomically replace the document. Raises 422 ``PROJECT_STORE_FULL`` past the size bound and 503
        ``PROJECT_STORE_UNAVAILABLE`` when the operating system refuses the write; the old document stays."""
        payload = document.model_dump_json(by_alias=True, exclude_none=True, indent=2).encode("utf-8") + b"\n"
        if len(payload) > MAX_FILE_BYTES:
            raise DirectoryError(422, "PROJECT_STORE_FULL", "The project directory is full.")
        temporary = self.path.with_name(f".{FILE_NAME}.{os.getpid()}.{threading.get_ident()}.tmp")
        try:
            self.directory.mkdir(parents=True, exist_ok=True)
            with temporary.open("wb") as handle:
                handle.write(payload)
                handle.flush()
                os.fsync(handle.fileno())
            for attempt in range(REPLACE_ATTEMPTS):
                try:
                    os.replace(temporary, self.path)
                    break
                except PermissionError:
                    if attempt == REPLACE_ATTEMPTS - 1:
                        raise
                    time.sleep(0.05)
        except OSError as error:
            raise unavailable() from error
        finally:
            with contextlib.suppress(OSError):
                temporary.unlink()
