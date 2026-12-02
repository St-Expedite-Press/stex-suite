"""The Suite project store: one JSON document, read and validated on every request.

``projects.json`` in ``STEX_PROJECTS_DATA_DIR`` holds every ``stex.platform.project.v1`` record.
A missing file means no projects yet. A file that is too large, is not UTF-8 JSON, or breaks the
schema or the store rules (unique ids, a private project has no members) fails closed with
``PROJECT_STORE_CORRUPT``. Records are validated strictly (no type coercion), so the model refuses
what the published schema refuses; the directory never guesses or serves a partial list. This slice only
reads: creating a project (idempotent by decision id) is the next H1.2 increment, which will write
through a temporary file and ``os.replace``, as the workspace store does.
"""

from __future__ import annotations

from pathlib import Path

from pydantic import ValidationError

from stex.platform.projects.directory.errors import DirectoryError
from stex.platform.projects.directory.models import STORE_SCHEMA, ProjectStoreDocument

MAX_FILE_BYTES = 2 * 1024 * 1024
FILE_NAME = "projects.json"


class ProjectStore:
    """Reads the platform's project document."""

    def __init__(self, directory: Path) -> None:
        """Remember the data directory. Nothing is created until a writer exists."""
        self.path = directory / FILE_NAME

    def load(self) -> ProjectStoreDocument:
        """Every stored project. Raises ``DirectoryError`` (500) when the document is unusable."""
        corrupt = DirectoryError(500, "PROJECT_STORE_CORRUPT", "The project directory could not be read.")
        try:
            size = self.path.stat().st_size
        except FileNotFoundError:
            return ProjectStoreDocument(schema_version=STORE_SCHEMA, projects=())
        except OSError as error:
            raise corrupt from error
        if size > MAX_FILE_BYTES:
            raise corrupt
        try:
            # Strict JSON validation: invalid UTF-8, malformed JSON and wrong types are all refused here.
            return ProjectStoreDocument.model_validate_json(self.path.read_bytes())
        except (OSError, ValueError, ValidationError, RecursionError) as error:
            raise corrupt from error
