"""The directory's classified refusal: an HTTP status, a stable code and a person-readable message."""

from __future__ import annotations


class DirectoryError(Exception):
    """A refusal the API returns as ``{"error", "code"}``."""

    def __init__(self, status: int, code: str, message: str) -> None:
        """Keep the status, stable code and message."""
        super().__init__(message)
        self.status = status
        self.code = code
        self.message = message
