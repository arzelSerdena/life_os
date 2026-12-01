from typing import Annotated

from fastapi import APIRouter, Query

from app.db import SessionDep
from app.rate_limit import rate_limit
from app.schemas.search import SearchHitRead
from app.services import search as service

router = APIRouter(prefix="/api", tags=["search"])


@router.get("/search", dependencies=[rate_limit("search", 120)])
def search(
    session: SessionDep,
    q: Annotated[str, Query(max_length=200)],
    limit: Annotated[int, Query(ge=1, le=20)] = 5,
) -> list[SearchHitRead]:
    """Life areas, projects, routines and tasks, up to `limit` of each, in that order.

    Titles match when they contain `q` (ignoring case and accents); projects and tasks also
    match by full-text search on every word of `q` in their notes, and tasks in a subtask or
    a tag. `#name` finds tasks by tag. Title matches come first. Archived items and
    cancelled tasks are left out. A blank `q` finds nothing."""
    return [SearchHitRead.of(hit) for hit in service.search(session, q, limit)]
