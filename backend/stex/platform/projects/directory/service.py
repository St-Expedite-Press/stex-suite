"""Directory logic: access, listing, lookup and name resolution, testable without HTTP.

Access is decided first, and everything else is computed over the actor's accessible projects only.
That is what makes an unknown project and an inaccessible one indistinguishable: an inaccessible
record contributes to no list, lookup, candidate, count or ``truncated`` flag.

Resolution (MVP-13, MVP-14). Names are compared after normalization: Unicode NFKC, case folding
and collapsed whitespace. An *exact* match is the normalized title or an approved alias equal to the
normalized query. A *suggestion* shares a contiguous run of words with the query (either contains the
other, at word boundaries, including at least one word of three or more characters that is not a
stop word such as "the"). Only one exact match yields ``exact``, the
one outcome a caller may use to associate a conversation without asking. Several exact matches, or
suggestions alone, yield ``choice``; nothing yields ``none``. At most eight candidates are returned.
"""

from __future__ import annotations

import re
import unicodedata
from dataclasses import dataclass

from stex.platform.projects.directory.errors import DirectoryError
from stex.platform.projects.directory.models import (
    MAX_NAME,
    Candidate,
    Matched,
    MatchKind,
    ProjectList,
    ProjectRecord,
    ProjectReply,
    ProjectView,
    Resolution,
    Role,
)
from stex.platform.projects.directory.store import ProjectStore

MAX_CANDIDATES = 8
MIN_SUGGESTION_CHARACTERS = 3
# Words that never make a suggestion on their own: a query like "the" or "my book" suggests nothing.
STOP_WORDS = frozenset(
    {"a", "an", "and", "at", "book", "by", "for", "in", "my", "of", "on", "or", "our", "the", "to", "with"}
)
_CONTROL = re.compile(r"[\x00-\x1f\x7f]")
_WORD = re.compile(r"\w+")
NOT_FOUND = DirectoryError(404, "PROJECT_NOT_FOUND", "No accessible project has that id.")


def normalize(text: str) -> str:
    """NFKC, case-folded, with whitespace collapsed to single spaces and trimmed."""
    return " ".join(unicodedata.normalize("NFKC", text).casefold().split())


def _words(normalized: str) -> tuple[str, ...]:
    return tuple(_WORD.findall(normalized))


def _contains(longer: tuple[str, ...], shorter: tuple[str, ...]) -> bool:
    """Whether ``shorter`` appears in ``longer`` as a contiguous run of words."""
    width = len(shorter)
    return 0 < width <= len(longer) and any(
        longer[start : start + width] == shorter for start in range(len(longer) - width + 1)
    )


def _overlaps(name: str, query: str) -> bool:
    """A suggestion: one side's words appear contiguously in the other's, with enough substance."""
    name_words, query_words = _words(name), _words(query)
    shorter = name_words if len(name_words) <= len(query_words) else query_words
    # The shared run must hold at least one substantive word: three characters or more, not a stop word.
    if not any(len(word) >= MIN_SUGGESTION_CHARACTERS and word not in STOP_WORDS for word in shorter):
        return False
    return _contains(name_words, query_words) or _contains(query_words, name_words)


def valid_query(name: str) -> str:
    """The normalized query. Raises 400 ``PROJECT_QUERY_INVALID`` when it is empty or too long."""
    if not 0 < len(name) <= MAX_NAME or _CONTROL.search(name):
        raise DirectoryError(
            400, "PROJECT_QUERY_INVALID", "Send one name of 1 to 200 characters without control characters."
        )
    normalized = normalize(name)
    if not normalized:
        raise DirectoryError(400, "PROJECT_QUERY_INVALID", "Send a name that is not blank.")
    return normalized


@dataclass(frozen=True)
class _Hit:
    record: ProjectRecord
    role: Role
    match: MatchKind
    alias: str | None

    def candidate(self) -> Candidate:
        if self.match == "exact-name":
            why = "The name matches exactly."
        elif self.match == "exact-alias":
            why = f"The approved alias “{self.alias}” matches exactly."
        elif self.alias is None:
            why = "The name partly matches."
        else:
            why = f"The approved alias “{self.alias}” partly matches."
        return Candidate(
            project_id=ProjectView.of(self.record, self.role).reference,
            title=self.record.title,
            match=self.match,
            why=why,
        )


def _hit(record: ProjectRecord, role: Role, query: str) -> _Hit | None:
    """The best way ``record`` matches: its name exactly, an alias exactly, or a suggestion."""
    if normalize(record.title) == query:
        return _Hit(record, role, "exact-name", None)
    for alias in record.aliases:
        if normalize(alias) == query:
            return _Hit(record, role, "exact-alias", alias)
    if _overlaps(normalize(record.title), query):
        return _Hit(record, role, "suggestion", None)
    for alias in record.aliases:
        if _overlaps(normalize(alias), query):
            return _Hit(record, role, "suggestion", alias)
    return None


def _order(hit: _Hit) -> tuple[str, str]:
    return (normalize(hit.record.title), hit.record.id)


class ProjectDirectory:
    """The actor-scoped directory over one project store."""

    def __init__(self, store: ProjectStore) -> None:
        """Read records through ``store`` on every call; nothing is cached."""
        self._store = store

    def _accessible(self, actor: str) -> list[tuple[ProjectRecord, Role]]:
        """The actor's projects with their role, ordered by normalized title then id."""
        visible = []
        for record in self._store.load().projects:
            role = record.role_of(actor)
            if role is not None:
                visible.append((record, role))
        visible.sort(key=lambda entry: (normalize(entry[0].title), entry[0].id))
        return visible

    def list(self, actor: str) -> ProjectList:
        """Every project ``actor`` may access."""
        return ProjectList(
            projects=tuple(ProjectView.of(record, role) for record, role in self._accessible(actor))
        )

    def get(self, actor: str, project_id: str) -> ProjectReply:
        """One accessible project. Unknown, inaccessible and malformed ids are the same 404."""
        for record, role in self._accessible(actor):
            if record.id == project_id:
                return ProjectReply(project=ProjectView.of(record, role))
        raise NOT_FOUND

    def resolve(self, actor: str, name: str) -> Resolution:
        """Resolve ``name`` over ``actor``'s accessible projects to ``exact``, ``choice`` or ``none``."""
        query = valid_query(name)
        hits = [hit for record, role in self._accessible(actor) if (hit := _hit(record, role, query))]
        exact = sorted((hit for hit in hits if hit.match != "suggestion"), key=_order)
        suggestions = sorted((hit for hit in hits if hit.match == "suggestion"), key=_order)
        if len(exact) == 1:
            only = exact[0]
            return Resolution(
                outcome="exact",
                project=ProjectView.of(only.record, only.role),
                matched=Matched(
                    kind="name" if only.alias is None else "alias",
                    text=only.record.title if only.alias is None else only.alias,
                ),
                candidates=tuple(hit.candidate() for hit in suggestions[:MAX_CANDIDATES]),
                truncated=len(suggestions) > MAX_CANDIDATES,
            )
        ranked = exact + suggestions
        if not ranked:
            return Resolution(outcome="none", candidates=(), truncated=False)
        return Resolution(
            outcome="choice",
            candidates=tuple(hit.candidate() for hit in ranked[:MAX_CANDIDATES]),
            truncated=len(ranked) > MAX_CANDIDATES,
        )
