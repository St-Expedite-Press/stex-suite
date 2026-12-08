"""HTTP transport for the Suite project directory (``protocol/platform/README.md``).

Transport only: actor resolution, bounded inputs, the ``{"error", "code"}`` envelope and
``cache-control: no-store``. Logic lives in ``service.py``.

Identity (D-028, the workspace routes' rule): with ``STEX_PLATFORM_ACTOR_SECRET`` set, only a
verified actor may use a route (otherwise ``401 SIGN_IN_REQUIRED``); without it, actor headers are
ignored and the single user ``local`` is used, and a hosted relay is refused rather than served one
shared directory. Igor can assert its signed-in actor on the *read* routes with its separate
directory credential; an attempted Igor assertion always requires verification. Creating a project
accepts only the Pantheon-verified actor (Igor's credential is read-only), and in hosted mode no
account may create projects as ``local``, the local-mode owner (H1.2 review finding 4).
"""

from __future__ import annotations

from typing import Annotated, Any

from fastapi import APIRouter, Query, Request
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import JSONResponse

from stex.knowledge.actor import ACTOR_HEADER, ACTOR_ROLE_HEADER, Actor, verified_actor
from stex.platform.projects.directory.errors import DirectoryError
from stex.platform.projects.directory.models import ProjectCreated, ProjectList, ProjectReply, Resolution
from stex.platform.projects.directory.service import ProjectDirectory

LOCAL_ACTOR = "local"
# Set by a hosted Pantheon's relay; a platform without an actor secret refuses instead of sharing.
HOSTED_HEADER = "x-stex-knowledge-hosted"
IGOR_TOKEN_HEADER = "x-stex-project-directory-token"  # noqa: S105 - a header name, not a secret
_NO_STORE = {"cache-control": "no-store", "x-content-type-options": "nosniff"}
MAX_BODY_BYTES = 16_384

router = APIRouter(prefix="/api/v1/directory", tags=["directory"])

_DESCRIPTIONS: dict[int, str] = {
    400: "PROJECT_QUERY_INVALID or PROJECT_REQUEST_INVALID",
    401: "SIGN_IN_REQUIRED",
    403: "PROJECT_ACTOR_RESERVED",
    404: "PROJECT_NOT_FOUND (unknown and inaccessible projects are the same)",
    409: "PROJECT_CONFLICT",
    413: "PROJECT_REQUEST_TOO_LARGE",
    422: "PROJECT_STORE_FULL",
    500: "PROJECT_STORE_CORRUPT",
    503: "PROJECTS_MISCONFIGURED or PROJECT_STORE_UNAVAILABLE",
}


def _errors(*codes: int) -> dict[int | str, dict[str, Any]]:
    """The OpenAPI responses for the refusals one route can return."""
    return {code: {"description": _DESCRIPTIONS[code]} for code in codes}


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


def write_actor_id(request: Request) -> str:
    """The actor for creating a project: Pantheon's verified actor, or ``local`` without a secret.

    Igor's directory credential is read-only, so a request carrying it is refused here. In hosted
    mode the account ``local`` cannot create (``403 PROJECT_ACTOR_RESERVED``).
    """
    if IGOR_TOKEN_HEADER in request.headers:
        raise DirectoryError(401, "SIGN_IN_REQUIRED", "Sign in to create a project.")
    secret: str | None = request.app.state.knowledge_secret
    if secret is None:
        if request.headers.get(HOSTED_HEADER) == "1":
            raise DirectoryError(
                503, "PROJECTS_MISCONFIGURED", "Projects are not configured for signed-in accounts."
            )
        return LOCAL_ACTOR
    actor = verified_actor(request.headers, secret)
    if actor is None:
        raise DirectoryError(401, "SIGN_IN_REQUIRED", "Sign in to create a project.")
    if actor.id == LOCAL_ACTOR:
        raise DirectoryError(
            403, "PROJECT_ACTOR_RESERVED", "This account name is reserved; projects cannot be created."
        )
    return actor.id


def _directory(request: Request) -> ProjectDirectory:
    directory: ProjectDirectory = request.app.state.directory
    return directory


Reply = ProjectList | ProjectReply | Resolution | ProjectCreated


def _reply(value: Reply, status: int = 200) -> JSONResponse:
    return JSONResponse(
        value.model_dump(mode="json", by_alias=True, exclude_none=True), status_code=status, headers=_NO_STORE
    )


async def body_of(request: Request) -> bytes:
    """The request body, refused past 16 KiB while streaming."""
    parts: list[bytes] = []
    size = 0
    async for part in request.stream():
        size += len(part)
        if size > MAX_BODY_BYTES:
            raise DirectoryError(413, "PROJECT_REQUEST_TOO_LARGE", "Keep this request below 16 KiB.")
        parts.append(part)
    return b"".join(parts)


@router.get(
    "/projects",
    response_model=ProjectList,
    responses=_errors(401, 500, 503),
    openapi_extra=_IGOR_ASSERTION_OPENAPI,
)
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
    responses=_errors(401, 404, 500, 503),
    openapi_extra=_IGOR_ASSERTION_OPENAPI,
)
async def read_project(request: Request, project_id: str) -> Any:
    """One accessible project; any other id is ``404 PROJECT_NOT_FOUND``."""
    try:
        who = read_actor_id(request)
        return _reply(await run_in_threadpool(_directory(request).get, who, project_id))
    except DirectoryError as error:
        return refusal(error)


@router.get(
    "/resolve",
    response_model=Resolution,
    responses=_errors(400, 401, 500, 503),
    openapi_extra=_IGOR_ASSERTION_OPENAPI,
)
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


@router.post(
    "/projects",
    response_model=ProjectCreated,
    status_code=201,
    responses={
        **_errors(400, 401, 403, 409, 413, 422, 500, 503),
        200: {"description": "An identical retry: the project it created", "model": ProjectCreated},
    },
    openapi_extra={
        "requestBody": {
            "required": True,
            "content": {
                "application/json": {
                    "schema": {
                        "type": "object",
                        "description": "stex.platform.project-create.v1 (protocol/platform/project-create.v1"
                        ".schema.json)",
                    }
                }
            },
        }
    },
)
async def create_project(request: Request) -> Any:
    """Create the actor's private project for a confirmed decision (``stex.platform.project-create.v1``)."""
    try:
        who = write_actor_id(request)
        body = await body_of(request)
        result, created = await run_in_threadpool(_directory(request).create, who, body)
        return _reply(result, 201 if created else 200)
    except DirectoryError as error:
        return refusal(error)
