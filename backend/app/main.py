from typing import Literal

from fastapi import APIRouter, Depends, FastAPI, Request, status
from fastapi.responses import JSONResponse
from fastapi.routing import APIRoute
from pydantic import BaseModel
from sqlalchemy import text
from starlette.concurrency import run_in_threadpool

from app import clock, log_scrub, monitoring
from app.config import get_settings
from app.db import SessionDep
from app.errors import ConflictError, NotFoundError, TooLargeError, UnprocessableError
from app.frontend import add_frontend_route
from app.routers import (
    account,
    app_settings,
    archive,
    attachments,
    blocks,
    calendar_sync,
    data,
    events,
    home,
    internal_cron,
    life_areas,
    local_storage,
    metrics,
    portability,
    projects,
    routines,
    search,
    tags,
    task_templates,
    tasks,
    trash,
    undo,
    week,
)
from app.security import add_http_middleware
from app.services.app_settings import apply_user_settings
from app.storage import StorageError

log_scrub.install()
monitoring.install(get_settings())


def _operation_id(route: APIRoute) -> str:
    """Use the function name, so the generated client gets names like `listLifeAreas`."""
    return route.name


async def _apply_settings(request: Request, session: SessionDep) -> None:
    """Every request reads "today" and "now" in its user's time zone and `day_ends_at`,
    and a user's first request makes their settings row.

    Async on purpose: a ContextVar set here, in the request's own context, is seen by the
    endpoint, which runs in a copy of it. Set inside a sync dependency's worker thread, it
    would be lost. The database work still runs in the thread pool.
    """
    timezone, day_ends_at, week_starts_on = await run_in_threadpool(
        apply_user_settings, session, request.headers.get("x-timezone")
    )
    clock.use_settings(timezone=timezone, day_ends_at=day_ends_at, week_starts_on=week_starts_on)


app = FastAPI(title="Life OS API", generate_unique_id_function=_operation_id)

# The signed-in user's API: every route here reads the user's settings first.
user_api = APIRouter(dependencies=[Depends(_apply_settings)])
for module in (
    account,
    app_settings,
    attachments,
    archive,
    blocks,
    calendar_sync,
    data,
    home,
    life_areas,
    projects,
    metrics,
    portability,
    tasks,
    task_templates,
    events,
    week,
    routines,
    search,
    tags,
    trash,
    undo,
):
    user_api.include_router(module.router)
app.include_router(user_api)
# Outside it, with their own checks: the cron secret, signed storage URLs, and the
# calendar feed's secret token.
app.include_router(internal_cron.router)
app.include_router(local_storage.router)
app.include_router(calendar_sync.public_router)

add_http_middleware(app, get_settings())


@app.exception_handler(NotFoundError)
def handle_not_found(_request: Request, error: NotFoundError) -> JSONResponse:
    return JSONResponse(status_code=status.HTTP_404_NOT_FOUND, content={"detail": str(error)})


@app.exception_handler(ConflictError)
def handle_conflict(_request: Request, error: ConflictError) -> JSONResponse:
    return JSONResponse(status_code=status.HTTP_409_CONFLICT, content={"detail": str(error)})


@app.exception_handler(UnprocessableError)
def handle_unprocessable(_request: Request, error: UnprocessableError) -> JSONResponse:
    return JSONResponse(
        status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, content={"detail": str(error)}
    )


@app.exception_handler(TooLargeError)
def handle_too_large(_request: Request, error: TooLargeError) -> JSONResponse:
    return JSONResponse(
        status_code=status.HTTP_413_CONTENT_TOO_LARGE, content={"detail": str(error)}
    )


@app.exception_handler(StorageError)
def handle_storage_error(_request: Request, _error: StorageError) -> JSONResponse:
    return JSONResponse(
        status_code=status.HTTP_502_BAD_GATEWAY,
        content={"detail": "File storage couldn't be reached. Try again."},
    )


class HealthResponse(BaseModel):
    status: Literal["ok"]


@app.get("/api/health", dependencies=[Depends(_apply_settings)])
def health(session: SessionDep) -> HealthResponse:
    session.execute(text("SELECT 1"))
    return HealthResponse(status="ok")


# Last, so it never shadows an API route.
add_frontend_route(app)
