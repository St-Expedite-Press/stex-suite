"""HTTP transport for the Suite project directory (``protocol/platform/README.md``).

Transport only: actor resolution, one bounded query parameter, the ``{"error", "code"}`` envelope and
``cache-control: no-store``. Logic lives in ``service.py``.

Identity (D-028, the workspace routes' rule): with ``STEX_PLATFORM_ACTOR_SECRET`` set, only a
verified actor may use a route (otherwise ``401 SIGN_IN_REQUIRED``); without it, actor headers are
ignored and the single user ``local`` is used, and a hosted relay is refused rather than served one
shared directory. Igor can assert its signed-in actor on these read routes with its separate
directory credential. An attempted Igor assertion always requires verification.
"""

from __future__ import annotations

from typing import Annotated, Any

from fastapi import APIRouter, Query, Request
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import JSONResponse

from stex.knowledge.actor import ACTOR_HEADER, ACTOR_ROLE_HEADER, Actor, verified_actor
from stex.platform.projects.directory.errors import DirectoryError
from stex.platform.projects.directory.models import ProjectList, ProjectReply, Resolution
from stex.platform.projects.directory.service import ProjectDirectory

LOCAL_ACTOR = "local"
# Set by a hosted Pantheon's relay; a platform without an actor secret refuses instead of sharing.
HOSTED_HEADER = "x-stex-knowledge-hosted"
IGOR_TOKEN_HEADER = "x-stex-project-directory-token"  # noqa: S105 - a header name, not a secret
_NO_STORE = {"cache-control": "no-store", "x-content-type-options": "nosniff"}

router = APIRouter(prefix="/api/v1/directory", tags=["directory"])

_ERRORS: dict[int | str, dict[str, Any]] = {
    code: {"description": text}
    for code, text in {
        400: "PROJECT_QUERY_INVALID",
        401: "SIGN_IN_REQUIRED",
        404: "PROJECT_NOT_FOUND (unknown and inaccessible projects are the same)",
        500: "PROJECT_STORE_CORRUPT",
        503: "PROJECTS_MISCONFIGURED",
    }.items()
}


_IGOR_ASSERTION_OPENAPI = {
    "parameters": [
        {
            "name": IGOR_TOKEN_HEADER,
            "in": "header",
            "schema": {"type": "string"},
            "description": (
                "Igor directory read credential for server-to-server requests. "
                "Send with the signed-in actor's x-stex-actor and x-stex-actor-role."
            ),
        },
    ],
}


def refusal(error: DirectoryError) -> JSONResponse:
    """The error envelope."""
    return JSONResponse(
        status_code=error.status, content={"error": error.message, "code": error.code}, headers=_NO_STORE
    )


def _igor_actor(request: Request, *, hosted: bool) -> Actor | None:
    """Verify exactly one credential and one identity on a hosted directory read."""
    headers = request.headers
    if not hosted or any(
        len(headers.getlist(name)) != 1 for name in (IGOR_TOKEN_HEADER, ACTOR_HEADER, ACTOR_ROLE_HEADER)
    ):
        return None
    secret: str | None = request.app.state.project_directory_igor_secret
    return verified_actor(headers, secret, token_header=IGOR_TOKEN_HEADER)


def read_actor_id(request: Request) -> str:
    """Return the actor for a directory read or raise a classified admission error."""
    headers = request.headers
    secret: str | None = request.app.state.knowledge_secret
    igor_assertion = IGOR_TOKEN_HEADER in headers
    if secret is None:
        if headers.get(HOSTED_HEADER) == "1":
            raise DirectoryError(
                503, "PROJECTS_MISCONFIGURED", "Projects are not configured for signed-in accounts."
            )
        if not igor_assertion:
            return LOCAL_ACTOR
    # An explicit Igor assertion must pass its own check even if other credentials are present.
    actor = (
        _igor_actor(request, hosted=secret is not None) if igor_assertion else verified_actor(headers, secret)
    )
    if actor is None:
        raise DirectoryError(401, "SIGN_IN_REQUIRED", "Sign in to see your projects.")
    return actor.id


def _directory(request: Request) -> ProjectDirectory:
    directory: ProjectDirectory = request.app.state.directory
    return directory


def _reply(value: ProjectList | ProjectReply | Resolution) -> JSONResponse:
    return JSONResponse(value.model_dump(mode="json", by_alias=True, exclude_none=True), headers=_NO_STORE)


@router.get("/projects", response_model=ProjectList, responses=_ERRORS, openapi_extra=_IGOR_ASSERTION_OPENAPI)
async def list_projects(request: Request) -> Any:
    """The projects the actor may access, by title."""
    try:
        who = read_actor_id(request)
        return _reply(await run_in_threadpool(_directory(request).list, who))
    except DirectoryError as error:
        return refusal(error)


@router.get(
    "/projects/{project_id}",
    response_model=ProjectReply,
    responses=_ERRORS,
    openapi_extra=_IGOR_ASSERTION_OPENAPI,
)
async def read_project(request: Request, project_id: str) -> Any:
    """One accessible project; any other id is ``404 PROJECT_NOT_FOUND``."""
    try:
        who = read_actor_id(request)
        return _reply(await run_in_threadpool(_directory(request).get, who, project_id))
    except DirectoryError as error:
        return refusal(error)


@router.get("/resolve", response_model=Resolution, responses=_ERRORS, openapi_extra=_IGOR_ASSERTION_OPENAPI)
async def resolve(
    request: Request,
    name: Annotated[
        str | None, Query(description="The name or alias to resolve (1 to 200 characters).")
    ] = None,
) -> Any:
    """Resolve the ``name`` query parameter to ``exact``, ``choice`` or ``none``."""
    try:
        who = read_actor_id(request)
        # Read the raw list, so a repeated parameter is refused rather than silently reduced to one.
        names = request.query_params.getlist("name")
        del name
        if len(names) != 1:
            raise DirectoryError(400, "PROJECT_QUERY_INVALID", "Send exactly one name.")
        return _reply(await run_in_threadpool(_directory(request).resolve, who, names[0]))
    except DirectoryError as error:
        return refusal(error)
