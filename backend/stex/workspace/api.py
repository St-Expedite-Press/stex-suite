"""HTTP transport for the workspace routes (``protocol/workspace/README.md``).

Pantheon relays ``/api/platform/v1/workspaces...`` here as ``/api/v1/workspaces...``
after its own same-origin check; this API is never browser-facing. Transport only:
bounded body, actor resolution and the error envelope ``{"error", "code"}`` that
the knowledge routes also use. Logic lives in ``service.py``.

Identity (D-028): with ``STEX_PLATFORM_ACTOR_SECRET`` set, only a verified
actor may use a route (otherwise ``401 SIGN_IN_REQUIRED``, as for knowledge);
without it, actor headers are ignored and the single user ``local`` is used.
"""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Request
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import JSONResponse

from stex.knowledge.actor import verified_actor
from stex.workspace.errors import WorkspaceError
from stex.workspace.models import ApplyResponse, RevisionList, Workspace
from stex.workspace.service import MAX_BODY_BYTES, WorkspaceService

LOCAL_ACTOR = "local"
# Set by a hosted Pantheon's relay; a platform without an actor secret refuses instead of sharing one record.
HOSTED_HEADER = "x-stex-knowledge-hosted"

router = APIRouter(prefix="/api/v1/workspaces", tags=["workspaces"])

_ERRORS: dict[int | str, dict[str, Any]] = {
    code: {"description": text}
    for code, text in {
        400: "WORKSPACE_INVALID",
        401: "SIGN_IN_REQUIRED",
        404: "WORKSPACE_NOT_FOUND",
        409: "WORKSPACE_STALE, WORKSPACE_LOCKED or OPERATION_CONFLICT",
        413: "WORKSPACE_TOO_LARGE",
        422: "WORKSPACE_REJECTED or WORKSPACE_FULL",
    }.items()
}
_JSON_BODY: dict[str, Any] = {
    "requestBody": {"required": True, "content": {"application/json": {"schema": {"type": "object"}}}}
}


def refusal(error: WorkspaceError) -> JSONResponse:
    """The error envelope."""
    return JSONResponse(
        status_code=error.status,
        content={"error": error.message, "code": error.code},
        headers={"cache-control": "no-store"},
    )


def actor_id(request: Request) -> str:
    """The acting identity: the verified actor, or ``local`` when no secret is configured."""
    secret: str | None = request.app.state.knowledge_secret
    if secret is None:
        if request.headers.get(HOSTED_HEADER) == "1":
            raise WorkspaceError(
                503, "WORKSPACE_MISCONFIGURED", "Workspaces are not configured for signed-in accounts."
            )
        return LOCAL_ACTOR
    actor = verified_actor(request.headers, secret)
    if actor is None:
        raise WorkspaceError(401, "SIGN_IN_REQUIRED", "Sign in to use workspaces.")
    return actor.id


async def body_of(request: Request) -> bytes:
    """The request body, refused past 32 KiB while streaming."""
    parts: list[bytes] = []
    size = 0
    async for part in request.stream():
        size += len(part)
        if size > MAX_BODY_BYTES:
            raise WorkspaceError(413, "WORKSPACE_TOO_LARGE", "Keep this request below 32 KiB.")
        parts.append(part)
    return b"".join(parts)


def _service(request: Request) -> WorkspaceService:
    service: WorkspaceService = request.app.state.workspace
    return service


@router.get("/widgets", response_model=dict[str, Any], responses=_ERRORS)
async def widgets(request: Request) -> Any:
    """The widget registry and studio presets (``stex.workspace.widgets.v1``)."""
    try:
        actor_id(request)
        return JSONResponse(_service(request).widgets(), headers={"cache-control": "no-store"})
    except WorkspaceError as error:
        return refusal(error)


@router.get("/{workspace_id}", response_model=Workspace, responses=_ERRORS)
async def read_workspace(request: Request, workspace_id: str) -> Any:
    """The actor's workspace; an unsaved id returns the conversation studio at revision 0."""
    try:
        who = actor_id(request)
        result = await run_in_threadpool(_service(request).get, who, workspace_id)
        return JSONResponse(result.model_dump(by_alias=True), headers={"cache-control": "no-store"})
    except WorkspaceError as error:
        return refusal(error)


@router.post(
    "/{workspace_id}/operations", response_model=ApplyResponse, responses=_ERRORS, openapi_extra=_JSON_BODY
)
async def apply_operations(request: Request, workspace_id: str) -> Any:
    """Apply an atomic, idempotent operation batch."""
    try:
        who = actor_id(request)
        body = await body_of(request)
        result = await run_in_threadpool(_service(request).apply, who, workspace_id, body)
        return JSONResponse(result.model_dump(by_alias=True), headers={"cache-control": "no-store"})
    except WorkspaceError as error:
        return refusal(error)


@router.get("/{workspace_id}/revisions", response_model=RevisionList, responses=_ERRORS)
async def list_revisions(request: Request, workspace_id: str) -> Any:
    """The last 20 revisions, newest first."""
    try:
        who = actor_id(request)
        result = await run_in_threadpool(_service(request).revisions, who, workspace_id)
        return JSONResponse(result.model_dump(by_alias=True), headers={"cache-control": "no-store"})
    except WorkspaceError as error:
        return refusal(error)


@router.post(
    "/{workspace_id}/restore", response_model=ApplyResponse, responses=_ERRORS, openapi_extra=_JSON_BODY
)
async def restore_revision(request: Request, workspace_id: str) -> Any:
    """Create a new revision equal to a retained one."""
    try:
        who = actor_id(request)
        body = await body_of(request)
        result = await run_in_threadpool(_service(request).restore, who, workspace_id, body)
        return JSONResponse(result.model_dump(by_alias=True), headers={"cache-control": "no-store"})
    except WorkspaceError as error:
        return refusal(error)
