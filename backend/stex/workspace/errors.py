"""Stable workspace failures: an HTTP status, a code from the contract, a message."""

from __future__ import annotations


class WorkspaceError(Exception):
    """A refusal carrying the status and stable code named in protocol/workspace/README.md."""

    def __init__(self, status: int, code: str, message: str) -> None:
        """Record the status, code and user-facing message."""
        super().__init__(message)
        self.status = status
        self.code = code
        self.message = message


class RegistryError(ValueError):
    """The widget registry is structurally invalid; startup stops."""
