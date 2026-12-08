"""H1.2 second increment: creating a Suite project, idempotent by the confirmed decision.

Proves ``POST /api/v1/directory/projects`` (``stex.platform.project-create.v1``):

* the authenticated actor becomes the owner of a new private project with no studio links, and the
  body can name no owner, audience, member or resource;
* the same request again returns the same project and writes nothing; anything else under that
  decision id is ``409 PROJECT_CONFLICT`` and writes nothing;
* the id depends only on the title and the decision, never on other people's projects;
* concurrent requests lose no project and create one per decision;
* a damaged store is never overwritten; a hosted account named ``local`` cannot create.

Every test runs over a disposable copy of the synthetic seed.
"""

from __future__ import annotations

import hashlib
import json
import shutil
import threading
from pathlib import Path
from typing import Any

import pytest
from conftest import PROTOCOL, local_client
from fastapi.testclient import TestClient
from test_project_directory import SECRET, actor, dump, validate

from stex.config import KnowledgeSettings, Settings
from stex.main import create_app
from stex.platform.projects.directory.errors import DirectoryError
from stex.platform.projects.directory.service import ProjectDirectory, project_id_for
from stex.platform.projects.directory.store import FILE_NAME, ProjectStore

SEED = PROTOCOL / "platform" / "fixtures" / "project-store.v1.seed.json"
DECISION = "6f1c2a3b-4d5e-4f60-8a71-92b3c4d5e6f7"
OTHER_DECISION = "0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d"


def request(decision: str = DECISION, title: str = "Night Ferry", **extra: Any) -> bytes:
    """A ``stex.platform.project-create.v1`` body."""
    body: dict[str, Any] = {
        "schemaVersion": "stex.platform.project-create.v1",
        "decisionId": decision,
        "title": title,
    }
    body.update(extra)
    return json.dumps(body).encode("utf-8")


def seeded(tmp_path: Path) -> Path:
    """A disposable project directory holding a copy of the synthetic seed."""
    directory = tmp_path / "projects"
    directory.mkdir()
    shutil.copyfile(SEED, directory / FILE_NAME)
    return directory


def stored(path: Path) -> dict[str, Any]:
    """The project document on disk."""
    document: dict[str, Any] = json.loads((path / FILE_NAME).read_text(encoding="utf-8"))
    return document


def test_the_actor_owns_a_new_private_project_and_the_seed_is_untouched(tmp_path: Path) -> None:
    path = seeded(tmp_path)
    directory = ProjectDirectory(ProjectStore(path))
    created, fresh = directory.create("ada", request(aliases=["the ferry poems"]))
    reply = dump(created)
    validate("stex.platform.project-directory.v1", reply)
    assert fresh and reply["replayed"] is False
    project = reply["project"]
    assert project["id"] == project_id_for("ada", "Night Ferry", DECISION)
    expected = hashlib.sha256(json.dumps(["ada", DECISION]).encode()).hexdigest()[:12]
    assert project["id"] == "night-ferry-" + expected
    assert (project["role"], project["resources"], project["aliases"]) == ("owner", [], ["the ferry poems"])
    document = stored(path)
    validate("stex.platform.project-store.v1", document)
    record = document["projects"][-1]
    assert (record["owner"], record["audience"], record["members"]) == ("ada", "private", [])
    assert record["creation"]["decisionId"] == DECISION
    assert document["projects"][:-1] == json.loads(SEED.read_text(encoding="utf-8"))["projects"]
    # Only its owner can find it.
    assert dump(directory.resolve("ada", "the ferry poems"))["outcome"] == "exact"
    assert dump(directory.resolve("byron", "Night Ferry"))["outcome"] == "none"


def test_an_identical_retry_returns_the_same_project_and_writes_nothing(tmp_path: Path) -> None:
    path = seeded(tmp_path)
    directory = ProjectDirectory(ProjectStore(path))
    first, _ = directory.create("ada", request())
    before = (path / FILE_NAME).read_bytes()
    again, fresh = ProjectDirectory(ProjectStore(path)).create("ada", request())
    assert not fresh and dump(again)["replayed"] is True
    assert dump(again)["project"] == dump(first)["project"]
    assert (path / FILE_NAME).read_bytes() == before


@pytest.mark.parametrize(
    ("who", "body"),
    [
        ("ada", request(title="Day Ferry")),
        ("ada", request(aliases=["another alias"])),
    ],
    ids=["another title", "other aliases"],
)
def test_anything_else_under_the_same_decision_is_a_conflict_that_writes_nothing(
    tmp_path: Path, who: str, body: bytes
) -> None:
    path = seeded(tmp_path)
    directory = ProjectDirectory(ProjectStore(path))
    directory.create("ada", request())
    before = (path / FILE_NAME).read_bytes()
    with pytest.raises(DirectoryError) as caught:
        directory.create(who, body)
    assert (caught.value.status, caught.value.code) == (409, "PROJECT_CONFLICT")
    assert "night" not in caught.value.message.lower(), "a conflict names no project"
    assert (path / FILE_NAME).read_bytes() == before


@pytest.mark.parametrize(
    ("why", "body"),
    [
        ("not JSON", b"{"),
        (
            "no decision",
            json.dumps({"schemaVersion": "stex.platform.project-create.v1", "title": "X"}).encode(),
        ),
        ("an uppercase decision id", request(decision=DECISION.upper())),
        ("the wrong schema", request(schemaVersion="stex.platform.project.v1")),
        ("an owner in the body", request(owner="mallory")),
        ("an actor in the body", request(actor="mallory")),
        ("an audience", request(audience="project")),
        ("members", request(members=["byron"])),
        ("resources", request(resources=[{"ref": "stex://frige/project/fletcher", "kind": "book"}])),
        ("a blank title", request(title="   ")),
        (
            "a numeric title",
            json.dumps(
                {"schemaVersion": "stex.platform.project-create.v1", "decisionId": DECISION, "title": 7}
            ).encode(),
        ),
        ("a repeated alias", request(aliases=["a", "a"])),
    ],
)
def test_an_invalid_request_is_refused_and_creates_nothing(tmp_path: Path, why: str, body: bytes) -> None:
    path = tmp_path / "empty"
    with pytest.raises(DirectoryError) as caught:
        ProjectDirectory(ProjectStore(path)).create("ada", body)
    assert (caught.value.status, caught.value.code) == (400, "PROJECT_REQUEST_INVALID"), why
    assert not path.exists(), "nothing is written"


def test_the_id_never_depends_on_other_peoples_projects(tmp_path: Path) -> None:
    # byron owns a project whose slug is `ledger`; ada creating "Ledger" gets the same id either way.
    with_seed = ProjectDirectory(ProjectStore(seeded(tmp_path)))
    empty = ProjectDirectory(ProjectStore(tmp_path / "empty"))
    assert (
        dump(with_seed.create("ada", request(title="Ledger"))[0])["project"]["id"]
        == dump(empty.create("ada", request(title="Ledger"))[0])["project"]["id"]
        == project_id_for("ada", "Ledger", DECISION)
    )
    assert project_id_for("ada", "詩集", DECISION).startswith("project-"), "a title with no ASCII letters"
    assert len(project_id_for("ada", "x" * 200, DECISION)) <= 64


def test_another_actors_request_never_meets_yours(tmp_path: Path) -> None:
    """Review finding 2: the same decision id from someone else is neither a conflict nor a replay."""
    path = seeded(tmp_path)
    directory = ProjectDirectory(ProjectStore(path))
    mine = dump(directory.create("ada", request())[0])["project"]
    theirs, fresh = directory.create("byron", request())
    assert fresh and dump(theirs)["project"]["id"] != mine["id"], "no oracle, no squatting, no shared id"
    assert dump(directory.get("ada", mine["id"]))["project"]["role"] == "owner"
    assert [p["id"] for p in dump(directory.list("byron"))["projects"]].count(mine["id"]) == 0


def test_reads_during_writes_neither_fail_nor_lose_a_project(tmp_path: Path) -> None:
    """Review finding 1: readers share the writers' lock, so no read sees a half-replaced document."""
    path = seeded(tmp_path)
    directory = ProjectDirectory(ProjectStore(path))
    errors: list[str] = []
    stop = threading.Event()

    def read() -> None:
        while not stop.is_set():
            try:
                directory.list("ada")
                directory.resolve("ada", "Atlas")
            except DirectoryError as error:
                errors.append(error.code)

    readers = [threading.Thread(target=read) for _ in range(3)]
    for reader in readers:
        reader.start()
    try:
        for index in range(40):
            decision = f"00000000-0000-4000-8000-{index:012x}"
            directory.create("ada", request(decision=decision, title=f"Atlas {index}"))
    finally:
        stop.set()
        for reader in readers:
            reader.join()
    assert errors == []
    assert len([p for p in stored(path)["projects"] if "creation" in p]) == 40


def test_an_operating_system_failure_is_unavailable_and_keeps_the_document(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Review finding 1: a refused replace is 503, retried first, and the old document stays."""
    path = seeded(tmp_path)
    before = (path / FILE_NAME).read_bytes()
    attempts: list[int] = []

    def refuse(*_args: Any) -> None:
        attempts.append(1)
        raise PermissionError("held open by another program")

    monkeypatch.setattr("stex.platform.projects.directory.store.os.replace", refuse)
    monkeypatch.setattr("stex.platform.projects.directory.store.time.sleep", lambda _seconds: None)
    with pytest.raises(DirectoryError) as caught:
        ProjectDirectory(ProjectStore(path)).create("ada", request())
    assert (caught.value.status, caught.value.code) == (503, "PROJECT_STORE_UNAVAILABLE")
    assert len(attempts) == 5
    assert (path / FILE_NAME).read_bytes() == before
    assert sorted(entry.name for entry in path.iterdir()) == [FILE_NAME]
    monkeypatch.undo()

    def unreadable(*_args: Any) -> bytes:
        raise PermissionError("locked")

    monkeypatch.setattr("pathlib.Path.read_bytes", unreadable)
    with pytest.raises(DirectoryError) as caught:
        ProjectDirectory(ProjectStore(path)).list("ada")
    assert caught.value.code == "PROJECT_STORE_UNAVAILABLE", "a refused read is not corruption"


@pytest.mark.parametrize(
    "title",
    ["\ufeff", "\u0085", "\u00a0", "\u2028", "\u3000", "a\u0085b", "\u200b", "x"],
)
def test_the_schema_and_the_model_agree_on_edge_names(tmp_path: Path, title: str) -> None:
    """Review finding 3: under Python, the published schema and the model accept the same titles."""
    import jsonschema

    body = json.loads(request(title=title))
    try:
        validate("stex.platform.project-create.v1", body)
        schema_accepts = True
    except jsonschema.ValidationError:
        schema_accepts = False
    try:
        ProjectDirectory(ProjectStore(tmp_path / "p")).create("ada", json.dumps(body).encode())
        model_accepts = True
    except DirectoryError as error:
        assert error.code == "PROJECT_REQUEST_INVALID"
        model_accepts = False
    assert schema_accepts == model_accepts, repr(title)


def test_a_damaged_store_is_never_overwritten(tmp_path: Path) -> None:
    path = tmp_path / "projects"
    path.mkdir()
    (path / FILE_NAME).write_bytes(b"{")
    with pytest.raises(DirectoryError) as caught:
        ProjectDirectory(ProjectStore(path)).create("ada", request())
    assert caught.value.code == "PROJECT_STORE_CORRUPT"
    assert (path / FILE_NAME).read_bytes() == b"{"
    assert sorted(entry.name for entry in path.iterdir()) == [FILE_NAME], "no temporary file remains"


def test_concurrent_requests_lose_no_project_and_create_one_per_decision(tmp_path: Path) -> None:
    path = seeded(tmp_path)
    directory = ProjectDirectory(ProjectStore(path))
    decisions = [f"00000000-0000-4000-8000-{index:012x}" for index in range(8)]
    outcomes: list[bool] = []

    def run(body: bytes) -> None:
        outcomes.append(directory.create("ada", body)[1])

    threads = [
        threading.Thread(target=run, args=(request(decision=d, title=f"Atlas {i}"),))
        for i, d in enumerate(decisions)
    ]
    threads += [threading.Thread(target=run, args=(request(decision=OTHER_DECISION),)) for _ in range(6)]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join()
    document = stored(path)
    created = [p for p in document["projects"] if "creation" in p]
    assert len(created) == 9, "eight distinct decisions and one repeated decision"
    assert outcomes.count(True) == 9 and outcomes.count(False) == 5
    assert sorted(entry.name for entry in path.iterdir()) == [FILE_NAME]


# --- HTTP -----------------------------------------------------------------------------------------


def client(tmp_path: Path, *, secret: str | None = SECRET) -> TestClient:
    """A platform over the seeded directory; hosted by default."""
    settings = Settings(knowledge=KnowledgeSettings(actor_secret=secret), projects_directory=seeded(tmp_path))
    return local_client(create_app(settings))


def test_over_http_creation_is_201_then_200_and_needs_a_verified_actor(tmp_path: Path) -> None:
    route = "/api/v1/directory/projects"
    with client(tmp_path) as api:
        refused = api.post(route, content=request())
        assert refused.status_code == 401 and refused.json()["code"] == "SIGN_IN_REQUIRED"
        created = api.post(route, content=request(), headers=actor("ada"))
        assert created.status_code == 201 and created.headers["cache-control"] == "no-store"
        validate("stex.platform.project-directory.v1", created.json())
        replay = api.post(route, content=request(), headers=actor("ada"))
        assert replay.status_code == 200 and replay.json()["replayed"] is True
        assert replay.json()["project"] == created.json()["project"]
        conflict = api.post(route, content=request(title="Another"), headers=actor("ada"))
        assert conflict.status_code == 409 and set(conflict.json()) == {"error", "code"}
        theirs = api.post(route, content=request(), headers=actor("byron"))
        assert theirs.status_code == 201, "another actor's request never meets ada's"
        assert (
            api.get(f"{route}/{created.json()['project']['id']}", headers=actor("byron")).status_code == 404
        )
        reserved = api.post(route, content=request(decision=OTHER_DECISION), headers=actor("local"))
        assert reserved.status_code == 403 and reserved.json()["code"] == "PROJECT_ACTOR_RESERVED"
        large = api.post(route, content=b" " * 16_385, headers=actor("ada"))
        assert large.status_code == 413 and large.json()["code"] == "PROJECT_REQUEST_TOO_LARGE"


def test_local_mode_creates_for_the_single_user(tmp_path: Path) -> None:
    with client(tmp_path, secret=None) as api:
        created = api.post("/api/v1/directory/projects", content=request())
        assert created.status_code == 201 and created.json()["project"]["role"] == "owner"
        listed = api.get("/api/v1/directory/projects").json()["projects"]
        assert [project["title"] for project in listed] == ["Night Ferry"]


def test_the_request_schema_accepts_a_valid_body_and_refuses_an_owner() -> None:
    validate("stex.platform.project-create.v1", json.loads(request(aliases=["night crossing"])))
    with pytest.raises(Exception, match="Additional properties"):
        validate("stex.platform.project-create.v1", json.loads(request(owner="mallory")))
