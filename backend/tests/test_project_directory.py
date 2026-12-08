"""H1.2 first slice: the Suite project directory (``stex.platform.project-directory.v1``).

Proves, over the synthetic seed ``protocol/platform/fixtures/project-store.v1.seed.json`` copied into
a disposable directory:

* each account lists only the projects it may access, and never sees other members;
* an exact name or approved alias resolves to one project; several exact matches, or partial
  matches alone, return a choice; nothing matching returns ``none``;
* an unknown project and an inaccessible one are indistinguishable, in the service and byte for
  byte over HTTP;
* a hosted platform requires a verified actor; a damaged store fails closed;
* every response and the seed validate against the published schemas.

No real book storage is read; the seed's accounts (``ada``, ``byron``) and projects are synthetic.
"""

from __future__ import annotations

import json
import shutil
from pathlib import Path
from typing import Any

import jsonschema
import pytest
from conftest import PROTOCOL, local_client
from fastapi.testclient import TestClient
from referencing import Registry, Resource

from stex.config import ConfigurationError, KnowledgeSettings, Settings
from stex.main import create_app
from stex.platform.projects.directory.errors import DirectoryError
from stex.platform.projects.directory.models import ProjectStoreDocument
from stex.platform.projects.directory.service import ProjectDirectory
from stex.platform.projects.directory.store import FILE_NAME, ProjectStore

SEED = PROTOCOL / "platform" / "fixtures" / "project-store.v1.seed.json"
SECRET = "directory-test-secret-0123456789abcdef"
IGOR_SECRET = "igor-directory-test-0123456789abcdef"
KNOWLEDGE_SECRET = "knowledge-igor-test-0123456789abcdef"
IGOR_TOKEN_HEADER = "x-stex-project-directory-token"
PLATFORM = PROTOCOL / "platform"


def seeded(tmp_path: Path) -> Path:
    """A disposable project directory holding a copy of the synthetic seed."""
    directory = tmp_path / "projects"
    directory.mkdir()
    shutil.copyfile(SEED, directory / FILE_NAME)
    return directory


def directory_over(path: Path) -> ProjectDirectory:
    """The service over a data directory."""
    return ProjectDirectory(ProjectStore(path))


def schemas() -> tuple[Registry, dict[str, Any]]:
    """The platform schemas by ``$id``, with cross-file references resolvable."""
    loaded = {
        document["$id"]: document
        for path in PLATFORM.glob("*.schema.json")
        if "$id" in (document := json.loads(path.read_text(encoding="utf-8")))
    }
    registry: Registry = Registry().with_resources(
        [(identifier, Resource.from_contents(document)) for identifier, document in loaded.items()]
    )
    return registry, loaded


def validate(schema_id: str, value: Any) -> None:
    """Validate ``value`` against one published platform schema."""
    registry, loaded = schemas()
    jsonschema.Draft202012Validator(
        loaded[schema_id], registry=registry, format_checker=jsonschema.FormatChecker()
    ).validate(value)


def dump(value: Any) -> Any:
    """A response model as the API serializes it."""
    return value.model_dump(mode="json", by_alias=True, exclude_none=True)


# --- Access ---------------------------------------------------------------------------------------


def test_each_account_lists_only_the_projects_it_may_access_and_never_sees_other_members(
    tmp_path: Path,
) -> None:
    directory = directory_over(seeded(tmp_path))
    ada = dump(directory.list("ada"))
    byron = dump(directory.list("byron"))
    assert [(p["id"], p["role"]) for p in ada["projects"]] == [
        ("field-notes", "owner"),
        ("fletcher", "owner"),
        ("fletcher-notes", "owner"),
        ("harbour-2025", "owner"),
        ("harbour-2026", "owner"),
    ]
    assert [(p["id"], p["role"]) for p in byron["projects"]] == [
        ("fletcher", "member"),
        ("harbour-2026", "member"),
        ("ledger", "owner"),
    ]
    assert dump(directory.list("carol")) == {
        "schemaVersion": "stex.platform.project-directory.v1",
        "projects": [],
    }
    for reply in (ada, byron):
        validate("stex.platform.project-directory.v1", reply)
        text = json.dumps(reply)
        assert '"members"' not in text and '"owner":' not in text and '"audience"' not in text
    assert "byron" not in json.dumps(ada), "ada never sees who else is a member"
    for other in ("Ada", "ADA", " ada"):
        assert dump(directory.list(other))["projects"] == [], "actor ids match exactly"
    assert ada["projects"][1]["reference"] == "stex://suite/project/fletcher"
    assert ada["projects"][1]["resources"] == [{"ref": "stex://frige/project/fletcher", "kind": "book"}]


# --- Resolution -----------------------------------------------------------------------------------


def test_an_exact_approved_alias_resolves_to_one_project_after_normalization(tmp_path: Path) -> None:
    directory = directory_over(seeded(tmp_path))
    # The third spelling is full-width letters, which NFKC folds to ASCII.
    full_width = "".join(chr(ord(letter) + 0xFEE0) if letter != " " else " " for letter in "the notebook")
    for spelling in ("the notebook", "  The   NOTEBOOK ", full_width):
        reply = dump(directory.resolve("ada", spelling))
        validate("stex.platform.project-directory.v1", reply)
        assert reply["outcome"] == "exact", spelling
        assert reply["project"]["id"] == "field-notes"
        assert reply["matched"] == {"kind": "alias", "text": "the notebook"}
        assert reply["candidates"] == [] and reply["truncated"] is False


def test_an_exact_name_resolves_and_partial_matches_come_back_only_as_suggestions(tmp_path: Path) -> None:
    reply = dump(directory_over(seeded(tmp_path)).resolve("ada", "Fletcher"))
    validate("stex.platform.project-directory.v1", reply)
    assert reply["outcome"] == "exact"
    assert reply["project"]["id"] == "fletcher"
    assert reply["matched"] == {"kind": "name", "text": "Fletcher"}
    assert reply["candidates"] == [
        {
            "projectId": "stex://suite/project/fletcher-notes",
            "title": "Fletcher Notes",
            "match": "suggestion",
            "why": "The name partly matches.",
        }
    ]


def test_several_exact_matches_return_a_choice_and_access_decides_what_is_ambiguous(tmp_path: Path) -> None:
    directory = directory_over(seeded(tmp_path))
    ada = dump(directory.resolve("ada", "harbour"))
    validate("stex.platform.project-directory.v1", ada)
    assert ada["outcome"] == "choice"
    assert "project" not in ada and "matched" not in ada, "a choice never names a project to associate"
    assert [(c["projectId"], c["match"]) for c in ada["candidates"]] == [
        ("stex://suite/project/harbour-2025", "exact-name"),
        ("stex://suite/project/harbour-2026", "exact-name"),
    ]
    # byron can access only one Harbour, so for him the same name is exact.
    byron = dump(directory.resolve("byron", "harbour"))
    assert byron["outcome"] == "exact" and byron["project"]["id"] == "harbour-2026"
    assert byron["project"]["role"] == "member"


def test_partial_matches_alone_are_a_choice_never_an_association(tmp_path: Path) -> None:
    directory = directory_over(seeded(tmp_path))
    reply = dump(directory.resolve("ada", "notes"))
    validate("stex.platform.project-directory.v1", reply)
    assert reply["outcome"] == "choice"
    assert [(c["projectId"], c["match"]) for c in reply["candidates"]] == [
        ("stex://suite/project/field-notes", "suggestion"),
        ("stex://suite/project/fletcher-notes", "suggestion"),
    ]
    alias = dump(directory.resolve("ada", "the poems again"))
    assert alias["outcome"] == "choice"
    assert [(c["projectId"], c["why"]) for c in alias["candidates"]] == [
        ("stex://suite/project/fletcher", "The approved alias “the poems” partly matches.")
    ]
    # Too little to suggest anything: two characters, or only stop words (review finding 1).
    for bare in ("no", "the", "The ", "my book", "the of"):
        assert dump(directory.resolve("ada", bare))["outcome"] == "none", bare


def test_unknown_and_inaccessible_projects_are_indistinguishable(tmp_path: Path) -> None:
    directory = directory_over(seeded(tmp_path))
    unknown = dump(directory.resolve("ada", "Nothing Like This"))
    for inaccessible in ("Ledger", "byron's accounts", "LEDGER"):
        assert dump(directory.resolve("ada", inaccessible)) == unknown, inaccessible
    assert unknown == {
        "schemaVersion": "stex.platform.project-directory.v1",
        "outcome": "none",
        "candidates": [],
        "truncated": False,
    }
    refusals = []
    for project_id in ("ledger", "no-such-project", "Not An Id!"):
        with pytest.raises(DirectoryError) as caught:
            directory.get("ada", project_id)
        refusals.append((caught.value.status, caught.value.code, caught.value.message))
    assert len(set(refusals)) == 1 and refusals[0][:2] == (404, "PROJECT_NOT_FOUND")
    assert dump(directory.get("byron", "ledger"))["project"]["role"] == "owner"


def test_candidates_are_capped_at_eight_and_counted_over_accessible_projects_only(tmp_path: Path) -> None:
    def record(index: int, owner: str) -> dict[str, Any]:
        return {
            "schemaVersion": "stex.platform.project.v1",
            "id": f"atlas-{owner}-{index}",
            "title": "Atlas",
            "aliases": [],
            "owner": owner,
            "audience": "private",
            "members": [],
            "resources": [],
            "revision": 1,
            "createdAt": "2026-12-01T09:00:00Z",
            "updatedAt": "2026-12-01T09:00:00Z",
        }

    path = tmp_path / "projects"
    path.mkdir()
    projects = [record(i, "ada") for i in range(10)] + [record(i, "byron") for i in range(9)]
    store = {"schemaVersion": "stex.platform.project-store.v1", "projects": projects}
    (path / FILE_NAME).write_text(json.dumps(store), encoding="utf-8")
    directory = directory_over(path)
    ada = dump(directory.resolve("ada", "Atlas"))
    validate("stex.platform.project-directory.v1", ada)
    assert ada["outcome"] == "choice" and len(ada["candidates"]) == 8 and ada["truncated"] is True
    assert all(c["projectId"].startswith("stex://suite/project/atlas-ada-") for c in ada["candidates"])
    carol = dump(directory.resolve("carol", "Atlas"))
    assert carol["truncated"] is False and carol["candidates"] == []


@pytest.mark.parametrize("query", ["", "   ", "x" * 201, "tab\there", "nul\x00"])
def test_a_query_must_be_one_bounded_name(tmp_path: Path, query: str) -> None:
    with pytest.raises(DirectoryError) as caught:
        directory_over(seeded(tmp_path)).resolve("ada", query)
    assert (caught.value.status, caught.value.code) == (400, "PROJECT_QUERY_INVALID")


# --- Store ----------------------------------------------------------------------------------------


def test_no_store_file_means_no_projects(tmp_path: Path) -> None:
    directory = directory_over(tmp_path / "absent")
    assert dump(directory.list("ada"))["projects"] == []
    assert not (tmp_path / "absent").exists(), "reading creates nothing"


def _seed() -> dict[str, Any]:
    document: dict[str, Any] = json.loads(SEED.read_text(encoding="utf-8"))
    return document


@pytest.mark.parametrize(
    ("why", "content"),
    [
        ("not JSON", b"{"),
        ("not UTF-8", b"\xff\xfe"),
        ("too large", b" " * (2 * 1024 * 1024 + 1)),
        ("unknown field", json.dumps({**_seed(), "extra": 1}).encode()),
        (
            "a repeated id",
            json.dumps({**_seed(), "projects": _seed()["projects"] + _seed()["projects"][:1]}).encode(),
        ),
        (
            "a private project with members",
            json.dumps({**_seed(), "projects": [{**_seed()["projects"][0], "members": ["byron"]}]}).encode(),
        ),
        (
            "the owner listed as a member",
            json.dumps({**_seed(), "projects": [{**_seed()["projects"][1], "members": ["ada"]}]}).encode(),
        ),
        (
            "a boolean revision",
            json.dumps({**_seed(), "projects": [{**_seed()["projects"][0], "revision": True}]}).encode(),
        ),
        (
            "a string revision",
            json.dumps({**_seed(), "projects": [{**_seed()["projects"][0], "revision": "1"}]}).encode(),
        ),
        (
            "a float revision",
            json.dumps({**_seed(), "projects": [{**_seed()["projects"][0], "revision": 1.0}]}).encode(),
        ),
        (
            "a time without an offset",
            json.dumps(
                {**_seed(), "projects": [{**_seed()["projects"][0], "updatedAt": "2026-12-01T09:00:00"}]}
            ).encode(),
        ),
    ],
)
def test_a_damaged_store_fails_closed_and_is_left_untouched(tmp_path: Path, why: str, content: bytes) -> None:
    path = tmp_path / "projects"
    path.mkdir()
    (path / FILE_NAME).write_bytes(content)
    with pytest.raises(DirectoryError) as caught:
        directory_over(path).list("ada")
    assert (caught.value.status, caught.value.code) == (500, "PROJECT_STORE_CORRUPT"), why
    assert (path / FILE_NAME).read_bytes() == content


def test_the_seed_and_the_models_agree_with_the_published_schemas() -> None:
    seed = _seed()
    validate("stex.platform.project-store.v1", seed)
    for project in seed["projects"]:
        validate("stex.platform.project.v1", project)
    assert (
        ProjectStoreDocument.model_validate_json(SEED.read_bytes()).model_dump(
            mode="json", by_alias=True, exclude_none=True
        )
        == seed
    )
    registry, loaded = schemas()
    resolution = jsonschema.Draft202012Validator(
        loaded["stex.platform.project-directory.v1"], registry=registry
    )
    for refused in (
        {
            "schemaVersion": "stex.platform.project-directory.v1",
            "outcome": "exact",
            "candidates": [],
            "truncated": False,
        },
        {
            "schemaVersion": "stex.platform.project-directory.v1",
            "outcome": "choice",
            "candidates": [],
            "truncated": False,
        },
    ):
        assert list(resolution.iter_errors(refused)), refused


# --- HTTP -----------------------------------------------------------------------------------------


def client(tmp_path: Path, *, secret: str | None = SECRET) -> TestClient:
    """A platform over the seeded directory; hosted (a verified actor required) by default."""
    settings = Settings(knowledge=KnowledgeSettings(actor_secret=secret), projects_directory=seeded(tmp_path))
    return local_client(create_app(settings))


def actor(name: str, token: str = SECRET) -> dict[str, str]:
    """D-028 actor headers, as hosted Pantheon sends them."""
    return {"x-stex-actor": name, "x-stex-actor-role": "member", "x-stex-platform-token": token}


def test_hosted_routes_require_a_verified_actor(tmp_path: Path) -> None:
    with client(tmp_path) as api:
        for path in ("/api/v1/directory/projects", "/api/v1/directory/resolve?name=Fletcher"):
            for headers in ({}, actor("ada", token="x" * 40)):
                reply = api.get(path, headers=headers)
                assert reply.status_code == 401 and reply.json()["code"] == "SIGN_IN_REQUIRED"
        # A hosted Pantheon's relay marker is expected in hosted mode and changes nothing.
        listed = api.get(
            "/api/v1/directory/projects", headers={**actor("byron"), "x-stex-knowledge-hosted": "1"}
        )
        assert listed.status_code == 200 and listed.headers["cache-control"] == "no-store"
        validate("stex.platform.project-directory.v1", listed.json())
        assert [p["id"] for p in listed.json()["projects"]] == ["fletcher", "harbour-2026", "ledger"]


def test_over_http_unknown_and_inaccessible_projects_are_byte_identical(tmp_path: Path) -> None:
    with client(tmp_path) as api:
        ada = actor("ada")
        unknown = api.get("/api/v1/directory/projects/no-such-project", headers=ada)
        hidden = api.get("/api/v1/directory/projects/ledger", headers=ada)
        assert unknown.status_code == hidden.status_code == 404
        assert unknown.content == hidden.content and unknown.json()["code"] == "PROJECT_NOT_FOUND"
        assert dict(unknown.headers) == dict(hidden.headers)
        nothing = api.get("/api/v1/directory/resolve", params={"name": "No Such Book"}, headers=ada)
        ledger = api.get("/api/v1/directory/resolve", params={"name": "Ledger"}, headers=ada)
        assert nothing.status_code == ledger.status_code == 200 and nothing.content == ledger.content
        owned = api.get("/api/v1/directory/projects/ledger", headers=actor("byron"))
        assert owned.status_code == 200 and owned.json()["project"]["id"] == "ledger"
        validate("stex.platform.project-directory.v1", owned.json())


def test_over_http_an_alias_is_exact_and_a_shared_name_is_a_choice(tmp_path: Path) -> None:
    with client(tmp_path) as api:
        exact = api.get("/api/v1/directory/resolve", params={"name": "The Poems"}, headers=actor("byron"))
        assert exact.json()["outcome"] == "exact" and exact.json()["matched"] == {
            "kind": "alias",
            "text": "the poems",
        }
        choice = api.get("/api/v1/directory/resolve", params={"name": "Harbour"}, headers=actor("ada"))
        assert choice.json()["outcome"] == "choice" and len(choice.json()["candidates"]) == 2
        for reply in (exact, choice):
            validate("stex.platform.project-directory.v1", reply.json())
        missing = api.get("/api/v1/directory/resolve", headers=actor("ada"))
        repeated = api.get("/api/v1/directory/resolve?name=a&name=b", headers=actor("ada"))
        for refused in (missing, repeated):
            assert refused.status_code == 400 and refused.json()["code"] == "PROJECT_QUERY_INVALID"


def test_local_mode_is_the_single_user_and_a_hosted_relay_is_refused(tmp_path: Path) -> None:
    with client(tmp_path, secret=None) as api:
        # The seed has no project for `local`, and actor headers cannot pose as ada.
        assert api.get("/api/v1/directory/projects", headers=actor("ada")).json()["projects"] == []
        relayed = api.get("/api/v1/directory/projects", headers={"x-stex-knowledge-hosted": "1"})
        assert relayed.status_code == 503 and relayed.json()["code"] == "PROJECTS_MISCONFIGURED"


def igor_client(tmp_path: Path) -> TestClient:
    """Build a hosted platform with independently scoped read credentials and disposable data."""
    settings = Settings.from_environment(
        {
            "STEX_PROJECTS_DATA_DIR": str(seeded(tmp_path)),
            "STEX_PLATFORM_ACTOR_SECRET": SECRET,
            "STEX_PROJECT_DIRECTORY_IGOR_SECRET": IGOR_SECRET,
            "STEX_KNOWLEDGE_IGOR_SECRET": KNOWLEDGE_SECRET,
            "STEX_KNOWLEDGE_HOSTED": "1",
            "STEX_KNOWLEDGE_DATA_DIR": str(tmp_path / "knowledge"),
        }
    )
    return local_client(create_app(settings))


def igor_actor(name: str, token: str = IGOR_SECRET) -> dict[str, str]:
    """Assert an authenticated Igor actor with the directory credential."""
    return {"x-stex-actor": name, "x-stex-actor-role": "member", IGOR_TOKEN_HEADER: token}


def test_igor_directory_access_uses_the_signed_in_actor(tmp_path: Path) -> None:
    with igor_client(tmp_path) as api:
        ada, byron = igor_actor("ada"), igor_actor("byron")
        prefix = "/api/v1/directory"
        listed = api.get(f"{prefix}/projects", headers=byron)
        assert listed.status_code == 200 and listed.headers["cache-control"] == "no-store"
        assert [project["id"] for project in listed.json()["projects"]] == [
            "fletcher",
            "harbour-2026",
            "ledger",
        ]
        alias = api.get(f"{prefix}/resolve", params={"name": "the poems"}, headers=byron)
        assert alias.status_code == 200 and alias.json()["project"]["id"] == "fletcher"
        for headers, outcome in ((ada, "choice"), (byron, "exact")):
            resolved = api.get(f"{prefix}/resolve", params={"name": "Harbour"}, headers=headers)
            assert resolved.status_code == 200 and resolved.json()["outcome"] == outcome
            validate("stex.platform.project-directory.v1", resolved.json())
        hidden = api.get(f"{prefix}/projects/ledger", headers=ada)
        unknown = api.get(f"{prefix}/projects/no-such-project", headers=ada)
        owned = api.get(f"{prefix}/projects/ledger", headers=byron)
        assert hidden.status_code == unknown.status_code == 404 and hidden.content == unknown.content
        assert owned.status_code == 200 and owned.json()["project"]["id"] == "ledger"


def test_an_invalid_igor_assertion_never_falls_back_to_another_identity(tmp_path: Path) -> None:
    with igor_client(tmp_path) as api:
        path = "/api/v1/directory/projects"
        invalid = (
            {IGOR_TOKEN_HEADER: IGOR_SECRET},
            igor_actor("ada", token=""),
            igor_actor("ada", token=SECRET),
            igor_actor("ada", token=KNOWLEDGE_SECRET),
            {**actor("ada"), IGOR_TOKEN_HEADER: "wrong"},
            {**igor_actor("ada"), "x-stex-actor-role": "admin"},
            {**igor_actor("ada"), "x-stex-actor": "invalid actor"},
        )
        for headers in invalid:
            reply = api.get(path, headers=headers)
            assert reply.status_code == 401 and reply.json()["code"] == "SIGN_IN_REQUIRED"
        for header in (IGOR_TOKEN_HEADER, "x-stex-actor", "x-stex-actor-role"):
            valid = igor_actor("ada")
            reply = api.get(path, headers=[*valid.items(), (header, valid[header])])
            assert reply.status_code == 401 and reply.json()["code"] == "SIGN_IN_REQUIRED"
        assert api.get(path, headers=actor("ada")).status_code == 200


def test_igor_directory_credential_cannot_authorize_workspaces_or_knowledge(tmp_path: Path) -> None:
    with igor_client(tmp_path) as api:
        headers = igor_actor("ada")
        workspace = api.get("/api/v1/workspaces/widgets", headers=headers)
        assert workspace.status_code == 401 and workspace.json()["code"] == "SIGN_IN_REQUIRED"
        knowledge = api.post("/api/knowledge/v1/contributions/resolve", headers=headers, json={})
        assert knowledge.status_code == 401 and knowledge.json()["code"] == "SIGN_IN_REQUIRED"
        knowledge_headers = {**headers, "x-stex-knowledge-token": KNOWLEDGE_SECRET}
        del knowledge_headers[IGOR_TOKEN_HEADER]
        directory = api.get("/api/v1/directory/projects", headers=knowledge_headers)
        assert directory.status_code == 401 and directory.json()["code"] == "SIGN_IN_REQUIRED"
        # The Igor credential is read-only: creating a project with it is refused, and writes nothing.
        created = api.post("/api/v1/directory/projects", headers=headers, json={})
        assert created.status_code == 401 and created.json()["code"] == "SIGN_IN_REQUIRED"


def test_igor_assertion_is_refused_by_a_local_or_unconfigured_directory(tmp_path: Path) -> None:
    for label, secret in (("local", None), ("hosted", SECRET)):
        scratch = tmp_path / label
        scratch.mkdir()
        with client(scratch, secret=secret) as api:
            refused = api.get("/api/v1/directory/projects", headers=igor_actor("ada"))
            assert refused.status_code == 401 and refused.json()["code"] == "SIGN_IN_REQUIRED"


@pytest.mark.parametrize(
    "actor_secret, igor_secret, expected_error",
    [
        ("", IGOR_SECRET, "requires STEX_PLATFORM_ACTOR_SECRET"),
        (SECRET, "short", "must be at least 32 characters"),
        (SECRET, SECRET, "must differ"),
        (SECRET, KNOWLEDGE_SECRET, "must differ"),
    ],
)
def test_igor_directory_credential_must_be_separate_and_hosted(
    actor_secret: str, igor_secret: str, expected_error: str
) -> None:
    with pytest.raises(ConfigurationError, match=expected_error):
        Settings.from_environment(
            {
                "STEX_PLATFORM_ACTOR_SECRET": actor_secret,
                "STEX_PROJECT_DIRECTORY_IGOR_SECRET": igor_secret,
                "STEX_KNOWLEDGE_IGOR_SECRET": KNOWLEDGE_SECRET,
            }
        )


def test_environment_selects_the_projects_directory(tmp_path: Path) -> None:
    chosen = Settings.from_environment({"STEX_PROJECTS_DATA_DIR": str(tmp_path)})
    assert chosen.projects_directory == tmp_path.resolve()
    default = Settings.from_environment({})
    assert default.projects_directory.parts[-3:] == ("backend", ".local-data", "projects")
