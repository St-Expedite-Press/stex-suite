"""Workspace owner: service rules first (no HTTP), then routes, isolation and contract drift.

Uses the real widget registry in ``protocol/workspace`` and disposable directories.
"""

from __future__ import annotations

import json
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any

import jsonschema
import pytest
from conftest import PROTOCOL, local_client
from fastapi.testclient import TestClient

from stex.config import KnowledgeSettings, Settings
from stex.main import create_app
from stex.workspace.errors import RegistryError, WorkspaceError
from stex.workspace.registry import load_widget_registry
from stex.workspace.service import WorkspaceService
from stex.workspace.store import WorkspaceStore

WIDGETS = PROTOCOL / "workspace" / "widgets.v1.json"
SECRET = "s" * 40
PROJECT = "stex://frige/project/field-notes"


class Ticks:
    """A deterministic clock that advances one second per call."""

    def __init__(self) -> None:
        """Start at a fixed instant."""
        self.now = datetime(2026, 11, 29, tzinfo=UTC)

    def __call__(self) -> datetime:
        """The next instant."""
        self.now += timedelta(seconds=1)
        return self.now


def service(tmp_path: Path) -> WorkspaceService:
    """A service over a disposable store."""
    return WorkspaceService(load_widget_registry(WIDGETS), WorkspaceStore(tmp_path / "ws"), Ticks())


def batch(operation_id: str, *operations: dict[str, Any], origin: str = "user", **extra: Any) -> bytes:
    """An operations body."""
    document = {
        "schemaVersion": "stex.workspace.operations.v1",
        "operationId": operation_id,
        "origin": {"kind": origin},
        "operations": list(operations),
        **extra,
    }
    return json.dumps(document).encode()


def run(svc: WorkspaceService, operation_id: str, *operations: dict[str, Any], **options: Any) -> Any:
    """Apply a batch for actor ``alice`` on workspace ``main``."""
    return svc.apply("alice", "main", batch(operation_id, *operations, **options))


def code_of(call: Any) -> tuple[int, str]:
    """The (status, code) of the refusal a callable raises."""
    with pytest.raises(WorkspaceError) as caught:
        call()
    return caught.value.status, caught.value.code


def instance(workspace: Any, name: str) -> Any:
    """One widget instance of a workspace by id."""
    return next(item for item in workspace.widgets if item.instance == name)


def files(svc: WorkspaceService) -> dict[str, bytes]:
    """The raw bytes of every document in the store."""
    directory = svc.store.directory
    return {p.name: p.read_bytes() for p in directory.iterdir()} if directory.exists() else {}


# --- registry ----------------------------------------------------------------


def test_the_published_registry_loads_and_is_served_verbatim(tmp_path: Path) -> None:
    """The registry validates and is served exactly as published."""
    svc = service(tmp_path)
    assert svc.widgets() == json.loads(WIDGETS.read_text(encoding="utf-8"))


@pytest.mark.parametrize(
    "mutate",
    [
        lambda d: d["widgets"].append(d["widgets"][0]),
        lambda d: d["studios"][1]["widgets"].append(d["studios"][1]["widgets"][0]),
        lambda d: d["studios"][0]["widgets"][1]["at"].update(x=0),
        lambda d: d["studios"][0]["widgets"][0].update(widget="nope.widget"),
        lambda d: d["widgets"][0]["size"]["min"].update(w=9),
        lambda d: d["widgets"][0].update(config=["secret"]),
        lambda d: d["studios"][0].update(id="other"),
    ],
)
def test_an_invalid_registry_stops_startup(tmp_path: Path, mutate: Any) -> None:
    """Duplicates, overlaps, unknown widgets or config keys and a missing conversation studio all fail."""
    document = json.loads(WIDGETS.read_text(encoding="utf-8"))
    mutate(document)
    bad = tmp_path / "widgets.json"
    bad.write_text(json.dumps(document), encoding="utf-8")
    with pytest.raises(RegistryError):
        load_widget_registry(bad)
    with pytest.raises(RegistryError):
        create_app(Settings(workspace_widgets_path=bad, workspace_directory=tmp_path / "ws"))


# --- reads -------------------------------------------------------------------


def test_an_unsaved_workspace_is_the_conversation_studio_and_writes_nothing(tmp_path: Path) -> None:
    """GET of an unsaved id returns revision 0 with default ids and creates no file."""
    svc = service(tmp_path)
    workspace = svc.get("alice", "main")
    assert workspace.revision == 0
    assert [w.instance for w in workspace.widgets] == ["igor-conversation", "projects-navigator"]
    assert svc.revisions("alice", "main").revisions == []
    assert not (tmp_path / "ws").exists()
    assert code_of(lambda: svc.get("alice", "Bad Id")) == (400, "WORKSPACE_INVALID")


# --- operations ----------------------------------------------------------------


def test_open_assigns_deterministic_ids_and_places_at_preferred_size(tmp_path: Path) -> None:
    """The first free cells, ids frige-manuscript then -2, and maxInstances."""
    svc = service(tmp_path)
    first = run(
        svc, "op-00000001", {"op": "open", "widget": "frige.manuscript", "config": {"project": PROJECT}}
    )
    workspace = first.workspace
    manuscript = instance(workspace, "frige-manuscript")
    assert (manuscript.at.x, manuscript.at.y, manuscript.at.w, manuscript.at.h) == (0, 12, 5, 12)
    assert manuscript.version == 1 and manuscript.locked is False
    assert first.operation.revision == 1 and first.operation.replayed is False
    second = run(svc, "op-00000002", {"op": "open", "widget": "frige.manuscript"})
    assert instance(second.workspace, "frige-manuscript-2")
    assert code_of(lambda: run(svc, "op-00000003", {"op": "open", "widget": "frige.manuscript"})) == (
        422,
        "WORKSPACE_REJECTED",
    )


def test_open_rejects_unregistered_widgets_bad_config_keys_and_bad_geometry(tmp_path: Path) -> None:
    """Registry rules and geometry: bounds, minimum size, overlap, unknown instance, duplicate id."""
    svc = service(tmp_path)
    rejected = (422, "WORKSPACE_REJECTED")
    assert code_of(lambda: run(svc, "op-00000001", {"op": "open", "widget": "x.unknown"})) == rejected
    # projects.navigator accepts no config keys at all.
    bad_config = {"op": "open", "widget": "frige.manuscript", "config": {"conversation": "abc"}}
    assert code_of(lambda: run(svc, "op-00000002", bad_config)) == rejected
    outside = {"op": "open", "widget": "frige.manuscript", "at": {"x": 9, "y": 0, "w": 5, "h": 4}}
    assert code_of(lambda: run(svc, "op-00000003", outside)) == rejected
    small = {"op": "open", "widget": "frige.manuscript", "at": {"x": 0, "y": 30, "w": 3, "h": 4}}
    assert code_of(lambda: run(svc, "op-00000004", small)) == rejected
    overlap = {"op": "open", "widget": "frige.manuscript", "at": {"x": 0, "y": 0, "w": 5, "h": 5}}
    assert code_of(lambda: run(svc, "op-00000005", overlap)) == rejected
    assert code_of(lambda: run(svc, "op-00000006", {"op": "focus", "instance": "ghost"})) == rejected
    dup = {"op": "open", "widget": "frige.manuscript", "instance": "igor-conversation"}
    assert code_of(lambda: run(svc, "op-00000007", dup)) == rejected
    assert files(svc) == {}


def test_placement_falls_back_to_the_minimum_size_and_reports_full(tmp_path: Path) -> None:
    """Preferred size first, then minimum; WORKSPACE_FULL when neither fits."""
    svc = service(tmp_path)
    run(
        svc,
        "op-00000001",
        {"op": "move", "instance": "projects-navigator", "at": {"x": 0, "y": 24, "w": 12, "h": 20}},
        {"op": "move", "instance": "igor-conversation", "at": {"x": 0, "y": 0, "w": 12, "h": 24}},
    )
    placed = run(svc, "op-00000002", {"op": "open", "widget": "frige.manuscript"}).workspace
    assert instance(placed, "frige-manuscript").at.model_dump() == {"x": 0, "y": 44, "w": 4, "h": 4}
    run(
        svc,
        "op-00000003",
        {"op": "close", "instance": "frige-manuscript"},
        {"op": "move", "instance": "projects-navigator", "at": {"x": 0, "y": 24, "w": 12, "h": 24}},
    )
    assert code_of(lambda: run(svc, "op-00000004", {"op": "open", "widget": "frige.manuscript"})) == (
        422,
        "WORKSPACE_FULL",
    )


def test_move_configure_focus_project_and_closing_the_focused_instance(tmp_path: Path) -> None:
    """Remaining operation kinds and the focus rule."""
    svc = service(tmp_path)
    run(svc, "op-00000001", {"op": "open", "widget": "frige.manuscript"})
    result = run(
        svc,
        "op-00000002",
        {"op": "move", "instance": "frige-manuscript", "at": {"x": 4, "y": 12, "w": 6, "h": 6}},
        {
            "op": "configure",
            "instance": "frige-manuscript",
            "config": {"project": PROJECT, "node": "chapter-1"},
        },
        {"op": "focus", "instance": "frige-manuscript"},
        {"op": "project", "project": PROJECT},
    ).workspace
    item = instance(result, "frige-manuscript")
    assert item.at.model_dump() == {"x": 4, "y": 12, "w": 6, "h": 6}
    assert item.config.model_dump() == {"project": PROJECT, "node": "chapter-1"}
    assert result.focus == "frige-manuscript" and result.project == PROJECT
    closed = run(
        svc,
        "op-00000003",
        {"op": "close", "instance": "frige-manuscript"},
        {"op": "project", "project": None},
    )
    assert closed.workspace.focus is None and closed.workspace.project is None


def test_locks_block_changes_and_igor_cannot_lock_or_unlock(tmp_path: Path) -> None:
    """409 WORKSPACE_LOCKED for move, configure and close; igor lock/unlock is rejected."""
    svc = service(tmp_path)
    run(svc, "op-00000001", {"op": "lock", "instance": "igor-conversation"})
    locked = (409, "WORKSPACE_LOCKED")
    move = {"op": "move", "instance": "igor-conversation", "at": {"x": 0, "y": 20, "w": 4, "h": 12}}
    assert code_of(lambda: run(svc, "op-00000002", move)) == locked
    configure = {"op": "configure", "instance": "igor-conversation", "config": {"conversation": "abc"}}
    assert code_of(lambda: run(svc, "op-00000003", configure)) == locked
    assert (
        code_of(lambda: run(svc, "op-00000004", {"op": "close", "instance": "igor-conversation"})) == locked
    )
    rejected = (422, "WORKSPACE_REJECTED")
    lock = {"op": "lock", "instance": "projects-navigator"}
    assert code_of(lambda: run(svc, "op-00000005", lock, origin="igor")) == rejected
    unlock = {"op": "unlock", "instance": "igor-conversation"}
    assert code_of(lambda: run(svc, "op-00000006", unlock, origin="igor")) == rejected
    assert svc.get("alice", "main").revision == 1
    unlocked = run(svc, "op-00000007", unlock).workspace
    assert instance(unlocked, "igor-conversation").locked is False


def test_a_failed_batch_leaves_the_file_unchanged(tmp_path: Path) -> None:
    """Atomic: the first operation is valid, the second fails, nothing is written."""
    svc = service(tmp_path)
    run(svc, "op-00000001", {"op": "open", "widget": "frige.manuscript"})
    before = files(svc)
    assert code_of(
        lambda: run(
            svc,
            "op-00000002",
            {"op": "close", "instance": "frige-manuscript"},
            {"op": "focus", "instance": "ghost"},
        )
    ) == (422, "WORKSPACE_REJECTED")
    assert files(svc) == before
    assert instance(svc.get("alice", "main"), "frige-manuscript")


def test_stale_base_revision_is_refused_and_a_current_one_applies(tmp_path: Path) -> None:
    """409 WORKSPACE_STALE only when baseRevision differs."""
    svc = service(tmp_path)
    run(svc, "op-00000001", {"op": "focus", "instance": "igor-conversation"})
    focus = {"op": "focus", "instance": "projects-navigator"}
    assert code_of(lambda: run(svc, "op-00000002", focus, baseRevision=0)) == (409, "WORKSPACE_STALE")
    assert run(svc, "op-00000003", focus, baseRevision=1).operation.revision == 2


def test_replay_returns_the_original_and_a_different_body_conflicts(tmp_path: Path) -> None:
    """Idempotency by operation id."""
    svc = service(tmp_path)
    first = run(svc, "op-00000001", {"op": "open", "widget": "frige.manuscript"})
    again = run(svc, "op-00000001", {"op": "open", "widget": "frige.manuscript"})
    assert again.operation.replayed is True and again.operation.revision == first.operation.revision
    assert svc.get("alice", "main").revision == 1
    different = {"op": "focus", "instance": "igor-conversation"}
    assert code_of(lambda: run(svc, "op-00000001", different)) == (409, "OPERATION_CONFLICT")


def test_studio_reuses_unlocked_instances_closes_others_and_opens_missing(tmp_path: Path) -> None:
    """Steps 1 to 3: the conversation instance keeps its id and config."""
    svc = service(tmp_path)
    run(
        svc,
        "op-00000001",
        {"op": "configure", "instance": "igor-conversation", "config": {"conversation": "talk-1"}},
    )
    editorial = run(svc, "op-00000002", {"op": "studio", "studio": "editorial"}).workspace
    assert {w.instance for w in editorial.widgets} == {
        "igor-conversation",
        "projects-navigator",
        "frige-manuscript",
    }
    igor = instance(editorial, "igor-conversation")
    assert igor.config.model_dump() == {"conversation": "talk-1"}
    assert igor.at.model_dump() == {"x": 8, "y": 0, "w": 4, "h": 12}
    run(
        svc,
        "op-00000003",
        {"op": "open", "widget": "frige.manuscript"},
        {"op": "focus", "instance": "frige-manuscript-2"},
    )
    back = run(svc, "op-00000004", {"op": "studio", "studio": "conversation"}).workspace
    assert [w.instance for w in back.widgets] == ["igor-conversation", "projects-navigator"]
    assert back.focus is None
    assert code_of(lambda: run(svc, "op-00000005", {"op": "studio", "studio": "nope"})) == (
        422,
        "WORKSPACE_REJECTED",
    )


def test_studio_keeps_a_locked_instance_in_place_and_avoids_overlap(tmp_path: Path) -> None:
    """Step 4: locked instances stay; displaced preset widgets are placed by scan."""
    svc = service(tmp_path)
    run(svc, "op-00000001", {"op": "lock", "instance": "projects-navigator"})
    locked_at = instance(svc.get("alice", "main"), "projects-navigator").at.model_dump()
    arranged = run(svc, "op-00000002", {"op": "studio", "studio": "editorial"}).workspace
    assert instance(arranged, "projects-navigator").at.model_dump() == locked_at
    assert instance(arranged, "projects-navigator").locked is True
    assert len(arranged.widgets) == 3
    boxes = [w.at for w in arranged.widgets]
    for index, a in enumerate(boxes):
        assert a.x + a.w <= 12 and a.y + a.h <= 48
        assert all(
            not (a.x < b.x + b.w and b.x < a.x + a.w and a.y < b.y + b.h and b.y < a.y + a.h)
            for b in boxes[index + 1 :]
        )


# --- revisions and restore -------------------------------------------------------


def test_revisions_are_capped_at_twenty_and_restore_creates_a_new_revision(tmp_path: Path) -> None:
    """Retention, newest-first listing, restore equality, restore idempotency and 404."""
    svc = service(tmp_path)
    run(svc, "op-00000000", {"op": "open", "widget": "frige.manuscript"})  # revision 1
    for number in range(1, 25):
        target = "frige-manuscript" if number % 2 else "igor-conversation"
        run(svc, f"op-{number:08d}", {"op": "focus", "instance": target})
    listing = svc.revisions("alice", "main").revisions
    assert len(listing) == 20
    assert [r.revision for r in listing] == list(range(25, 5, -1))
    body = json.dumps({"operationId": "restore-0001", "revision": 6}).encode()
    old = svc.store.load("alice").workspaces["main"].revisions[0].workspace
    restored = svc.restore("alice", "main", body)
    assert restored.operation.revision == 26 and restored.operation.replayed is False
    assert restored.workspace.focus == old.focus and restored.workspace.widgets == old.widgets
    replay = svc.restore("alice", "main", body)
    assert replay.operation.replayed is True and svc.get("alice", "main").revision == 26
    missing = json.dumps({"operationId": "restore-0002", "revision": 1}).encode()
    assert code_of(lambda: svc.restore("alice", "main", missing)) == (404, "WORKSPACE_NOT_FOUND")
    stale = json.dumps({"operationId": "restore-0003", "revision": 7, "baseRevision": 3}).encode()
    assert code_of(lambda: svc.restore("alice", "main", stale)) == (409, "WORKSPACE_STALE")
    other = json.dumps({"operationId": "restore-0001", "revision": 7}).encode()
    assert code_of(lambda: svc.restore("alice", "main", other)) == (409, "OPERATION_CONFLICT")


def test_the_last_sixty_four_operation_ids_are_remembered(tmp_path: Path) -> None:
    """Older ids fall out of the replay window."""
    svc = service(tmp_path)
    for number in range(70):
        run(svc, f"op-{number:08d}", {"op": "focus", "instance": "igor-conversation"})
    ids = [o.operation_id for o in svc.store.load("alice").workspaces["main"].operations]
    assert len(ids) == 64 and ids[0] == "op-00000006" and ids[-1] == "op-00000069"
    assert (
        run(svc, "op-00000069", {"op": "focus", "instance": "igor-conversation"}).operation.replayed is True
    )
    assert (
        run(svc, "op-00000000", {"op": "focus", "instance": "igor-conversation"}).operation.replayed is False
    )


# --- bounds, store and isolation --------------------------------------------------


def test_oversized_and_malformed_bodies_are_refused(tmp_path: Path) -> None:
    """413 over 32 KiB; 400 for bad JSON, unknown fields, wrong types and unknown operations."""
    svc = service(tmp_path)
    assert code_of(lambda: svc.apply("alice", "main", b" " * (32 * 1024 + 1))) == (413, "WORKSPACE_TOO_LARGE")
    invalid = (400, "WORKSPACE_INVALID")
    assert code_of(lambda: svc.apply("alice", "main", b"{nope")) == invalid
    assert code_of(lambda: svc.apply("alice", "main", batch("op-00000001", {"op": "explode"}))) == invalid
    assert (
        code_of(
            lambda: svc.apply(
                "alice", "main", batch("op-00000001", {"op": "focus", "instance": "x"}, extra=1)
            )
        )
        == invalid
    )
    assert (
        code_of(lambda: svc.apply("alice", "main", batch("short", {"op": "focus", "instance": "x"})))
        == invalid
    )
    assert (
        code_of(
            lambda: svc.apply(
                "alice", "main", batch("op-00000001", {"op": "focus", "instance": "x"}, baseRevision="1")
            )
        )
        == invalid
    )
    assert code_of(lambda: svc.apply("alice", "main", batch("op-00000001"))) == invalid
    assert files(svc) == {}


def test_actors_are_isolated_and_files_are_named_by_digest(tmp_path: Path) -> None:
    """One document per actor; no raw id on disk."""
    svc = service(tmp_path)
    svc.apply("alice", "main", batch("op-00000001", {"op": "open", "widget": "frige.manuscript"}))
    assert svc.get("bob", "main").revision == 0
    svc.apply("bob", "main", batch("op-00000001", {"op": "focus", "instance": "igor-conversation"}))
    assert svc.get("alice", "main").focus is None and svc.get("bob", "main").focus == "igor-conversation"
    names = sorted(files(svc))
    assert len(names) == 2 and all(len(n) == 69 and n.endswith(".json") for n in names)
    assert not any("alice" in n or "bob" in n for n in names)


def test_a_corrupt_store_fails_closed_and_is_not_overwritten(tmp_path: Path) -> None:
    """Never silently reset user data."""
    svc = service(tmp_path)
    run(svc, "op-00000001", {"op": "open", "widget": "frige.manuscript"})
    path = svc.store.path_for("alice")
    path.write_bytes(b'{"schemaVersion": "stex.workspace.store.v1", "workspaces": {"main": 4}}')
    corrupt = (500, "WORKSPACE_STORE_CORRUPT")
    assert code_of(lambda: svc.get("alice", "main")) == corrupt
    assert (
        code_of(lambda: run(svc, "op-00000002", {"op": "focus", "instance": "igor-conversation"})) == corrupt
    )
    assert path.read_bytes().startswith(b'{"schemaVersion"')
    path.write_bytes(b"not json")
    assert code_of(lambda: svc.revisions("alice", "main")) == corrupt


def test_no_temporary_file_remains_after_writes(tmp_path: Path) -> None:
    """Atomic replace cleans up."""
    svc = service(tmp_path)
    run(svc, "op-00000001", {"op": "open", "widget": "frige.manuscript"})
    assert all(not name.endswith(".tmp") for name in files(svc))


# --- HTTP ---------------------------------------------------------------------


def client(tmp_path: Path, *, secret: str | None = None) -> TestClient:
    """A test client over a disposable data directory."""
    knowledge = KnowledgeSettings(actor_secret=secret)
    settings = Settings(knowledge=knowledge, workspace_directory=tmp_path / "ws")
    return local_client(create_app(settings))


def actor(name: str, token: str = SECRET) -> dict[str, str]:
    """D-028 actor headers."""
    return {"x-stex-actor": name, "x-stex-actor-role": "member", "x-stex-platform-token": token}


def test_routes_serve_registry_workspace_operations_revisions_and_restore(tmp_path: Path) -> None:
    """The documented routes, status codes and error envelope in local mode."""
    with client(tmp_path) as api:
        registry = api.get("/api/v1/workspaces/widgets")
        assert registry.status_code == 200 and registry.json()["schemaVersion"] == "stex.workspace.widgets.v1"
        unsaved = api.get("/api/v1/workspaces/main")
        assert unsaved.status_code == 200 and unsaved.json()["revision"] == 0
        assert api.get("/api/v1/workspaces/BAD").json() == {
            "error": "Choose a valid workspace id.",
            "code": "WORKSPACE_INVALID",
        }
        body = batch("op-00000001", {"op": "open", "widget": "frige.manuscript"})
        applied = api.post("/api/v1/workspaces/main/operations", content=body)
        assert applied.status_code == 200
        reply = applied.json()
        assert reply["operation"] == {"operationId": "op-00000001", "revision": 1, "replayed": False}
        assert reply["workspace"]["schemaVersion"] == "stex.workspace.v1"
        assert (
            api.post("/api/v1/workspaces/main/operations", content=body).json()["operation"]["replayed"]
            is True
        )
        listing = api.get("/api/v1/workspaces/main/revisions").json()
        assert [r["revision"] for r in listing["revisions"]] == [1]
        restore = api.post(
            "/api/v1/workspaces/main/restore",
            content=json.dumps({"operationId": "restore-0001", "revision": 1}),
        )
        assert restore.status_code == 200 and restore.json()["operation"]["revision"] == 2
        gone = api.post(
            "/api/v1/workspaces/main/restore",
            content=json.dumps({"operationId": "restore-0002", "revision": 0}),
        )
        assert gone.status_code == 404 and gone.json()["code"] == "WORKSPACE_NOT_FOUND"
        big = api.post("/api/v1/workspaces/main/operations", content=b"x" * (32 * 1024 + 1))
        assert big.status_code == 413 and big.json()["code"] == "WORKSPACE_TOO_LARGE"
        stale = api.post(
            "/api/v1/workspaces/main/operations",
            content=batch("op-00000009", {"op": "focus", "instance": "igor-conversation"}, baseRevision=0),
        )
        assert stale.status_code == 409 and stale.json()["code"] == "WORKSPACE_STALE"


def test_hosted_mode_refuses_without_a_verified_actor_and_isolates_actors(tmp_path: Path) -> None:
    """A secret makes the actor mandatory; each verified actor has a separate record."""
    path = "/api/v1/workspaces/main"
    with client(tmp_path, secret=SECRET) as api:
        for headers in ({}, actor("alice", "x" * 40), {"x-stex-actor": "alice"}):
            for response in (
                api.get(path),
                api.get("/api/v1/workspaces/widgets"),
                api.post(path + "/operations", headers=headers, content=b"{}"),
            ):
                assert response.status_code == 401 and response.json()["code"] == "SIGN_IN_REQUIRED"
        assert not (tmp_path / "ws").exists()
        body = batch("op-00000001", {"op": "open", "widget": "frige.manuscript"})
        assert api.post(path + "/operations", headers=actor("alice"), content=body).status_code == 200
        assert api.get(path, headers=actor("alice")).json()["revision"] == 1
        assert api.get(path, headers=actor("bob")).json()["revision"] == 0


def test_local_mode_ignores_actor_headers_and_refuses_a_hosted_relay(tmp_path: Path) -> None:
    """Without a secret everyone is `local`; a hosted Pantheon in front is refused, not merged."""
    with client(tmp_path) as api:
        body = batch("op-00000001", {"op": "open", "widget": "frige.manuscript"})
        assert (
            api.post("/api/v1/workspaces/main/operations", headers=actor("alice"), content=body).status_code
            == 200
        )
        assert api.get("/api/v1/workspaces/main", headers=actor("bob")).json()["revision"] == 1
        hosted = api.get("/api/v1/workspaces/main", headers={"x-stex-knowledge-hosted": "1"})
        assert hosted.status_code == 503 and hosted.json()["code"] == "WORKSPACE_MISCONFIGURED"


def test_environment_selects_the_data_directory(tmp_path: Path) -> None:
    """STEX_WORKSPACE_DATA_DIR, with an ignored default."""
    chosen = Settings.from_environment({"STEX_WORKSPACE_DATA_DIR": str(tmp_path)})
    assert chosen.workspace_directory == tmp_path.resolve()
    default = Settings.from_environment({})
    assert default.workspace_directory.parts[-3:] == ("backend", ".local-data", "workspaces")


def test_models_agree_with_the_published_schemas(tmp_path: Path) -> None:
    """A stored workspace and an accepted batch validate against protocol/workspace schemas."""
    registry = {
        path.name: json.loads(path.read_text(encoding="utf-8"))
        for path in (PROTOCOL / "workspace").glob("*.json")
    }
    from referencing import Registry, Resource

    resources = Registry().with_resources(
        [
            (registry[name]["$id"], Resource.from_contents(registry[name]))
            for name in registry
            if "$id" in registry[name]
        ]
    )
    svc = service(tmp_path)
    op = {"op": "open", "widget": "frige.manuscript", "config": {"project": PROJECT, "node": "n1"}}
    body = batch(
        "op-00000001",
        op,
        {"op": "studio", "studio": "editorial"},
        {"op": "lock", "instance": "frige-manuscript"},
    )
    jsonschema.Draft202012Validator(registry["operations.v1.schema.json"], registry=resources).validate(
        json.loads(body)
    )
    result = svc.apply("alice", "main", body)
    jsonschema.Draft202012Validator(registry["workspace.v1.schema.json"], registry=resources).validate(
        result.workspace.model_dump(by_alias=True)
    )
    jsonschema.Draft202012Validator(registry["widgets.v1.schema.json"], registry=resources).validate(
        svc.widgets()
    )


# --- review fixes (D-033 slice review) -----------------------------------------


def _schema_validator() -> jsonschema.Draft202012Validator:
    """The published operations schema with its cross-file references resolved."""
    from referencing import Registry, Resource

    documents = [
        json.loads(p.read_text(encoding="utf-8")) for p in (PROTOCOL / "workspace").glob("*.schema.json")
    ]
    resources = Registry().with_resources([(d["$id"], Resource.from_contents(d)) for d in documents])
    operations = next(d for d in documents if d["$id"] == "stex.workspace.operations.v1")
    return jsonschema.Draft202012Validator(operations, registry=resources)


@pytest.mark.parametrize(
    ("label", "document"),
    [
        (
            "null config key",
            {"operations": [{"op": "open", "widget": "frige.manuscript", "config": {"project": None}}]},
        ),
        ("null open config", {"operations": [{"op": "open", "widget": "frige.manuscript", "config": None}]}),
        (
            "null open instance",
            {"operations": [{"op": "open", "widget": "frige.manuscript", "instance": None}]},
        ),
        ("null origin message", {"origin": {"kind": "igor", "message": None}}),
        ("null base revision", {"baseRevision": None}),
        (
            "dot node",
            {"operations": [{"op": "open", "widget": "frige.manuscript", "config": {"node": ".."}}]},
        ),
        ("valid", {}),
    ],
)
def test_python_and_the_schema_agree_on_nulls_and_node_ids(
    tmp_path: Path, label: str, document: dict[str, Any]
) -> None:
    """Explicit nulls on optional fields and dot-only node ids are refused by both, as the schema requires."""
    body: dict[str, Any] = {
        "schemaVersion": "stex.workspace.operations.v1",
        "operationId": "op-agree-0001",
        "origin": {"kind": "user"},
        "operations": [{"op": "focus", "instance": "igor-conversation"}],
        **document,
    }
    schema_ok = _schema_validator().is_valid(body)
    try:
        service(tmp_path).apply("alice", "main", json.dumps(body).encode())
        python_ok = True
    except WorkspaceError as error:
        assert error.code == "WORKSPACE_INVALID", (label, error.code)
        python_ok = False
    assert schema_ok == python_ok == (label == "valid"), label


def test_the_widgets_id_is_reserved_for_the_registry_route(tmp_path: Path) -> None:
    """A workspace named `widgets` could never be read back, so it is refused."""
    svc = service(tmp_path)
    assert code_of(
        lambda: svc.apply(
            "alice", "widgets", batch("op-reserved-1", {"op": "focus", "instance": "igor-conversation"})
        )
    ) == (400, "WORKSPACE_INVALID")
    assert code_of(lambda: svc.get("alice", "widgets")) == (400, "WORKSPACE_INVALID")


def test_igor_cannot_reconfigure_its_own_conversation_widget(tmp_path: Path) -> None:
    """Replacing that config would drop the saved conversation id; the user's widget may still set it."""
    svc = service(tmp_path)
    configure = {"op": "configure", "instance": "igor-conversation", "config": {}}
    assert code_of(lambda: run(svc, "op-igorconf-1", configure, origin="igor")) == (422, "WORKSPACE_REJECTED")
    saved = run(svc, "op-userconf-1", {**configure, "config": {"conversation": "c1"}}).workspace
    assert instance(saved, "igor-conversation").config.conversation == "c1"


def test_a_studio_names_the_workspace_after_itself(tmp_path: Path) -> None:
    """Arranging Editorial retitles the record, so it never claims to be the Conversation studio."""
    svc = service(tmp_path)
    assert svc.get("alice", "main").title == "Conversation"
    assert run(svc, "op-title-0001", {"op": "studio", "studio": "editorial"}).workspace.title == "Editorial"


def test_the_workspace_limit_keeps_the_worst_case_store_inside_its_bound(tmp_path: Path) -> None:
    """MAX_WORKSPACES full workspaces of maximal widgets, revisions and ids still fit MAX_FILE_BYTES."""
    from stex.workspace import service as service_module
    from stex.workspace import store as store_module
    from stex.workspace.models import StoreDocument

    widget = {
        "instance": "i" * 64,
        "widget": "frige.manuscript",
        "version": 1,
        "at": {"x": 11, "y": 47, "w": 12, "h": 24},
        "locked": False,
        "config": {
            "project": "stex://frige/project/" + "p" * 128,
            "node": "n" * 128,
            "conversation": "c" * 64,
        },
    }
    workspace = {
        "schemaVersion": "stex.workspace.v1",
        "id": "w" * 64,
        "title": "t" * 80,
        "project": "stex://frige/project/" + "p" * 128,
        "revision": 999_999,
        "updatedAt": "2026-11-29T00:00:00.000Z",
        "widgets": [widget] * service_module.MAX_WIDGETS,
        "focus": "i" * 64,
    }
    origin = {"kind": "igor", "conversation": "c" * 64, "message": "m" * 64, "simulated": True}
    entry = {
        "workspace": workspace,
        "revisions": [
            {
                "revision": 1,
                "updatedAt": workspace["updatedAt"],
                "operationId": "o" * 96,
                "origin": origin,
                "workspace": workspace,
            }
        ]
        * service_module.MAX_REVISIONS,
        "operations": [{"operationId": "o" * 96, "digest": "0" * 64, "revision": 1}]
        * service_module.MAX_OPERATIONS,
    }
    document = StoreDocument.model_validate(
        {
            "schemaVersion": "stex.workspace.store.v1",
            "workspaces": {f"w{i}": entry for i in range(service_module.MAX_WORKSPACES)},
        }
    )
    assert len(document.model_dump_json(by_alias=True).encode()) < store_module.MAX_FILE_BYTES
