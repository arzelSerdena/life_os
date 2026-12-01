from typing import Any
from uuid import UUID

from fastapi import APIRouter, status

from app.db import SessionDep
from app.schemas.common import ErrorResponse
from app.schemas.tag import TagCreate, TagMerge, TagRead, TagSummary, TagUpdate
from app.services import tags as service

router = APIRouter(prefix="/api/tags", tags=["tags"])

NOT_FOUND: dict[int | str, dict[str, Any]] = {404: {"model": ErrorResponse}}
CONFLICT: dict[int | str, dict[str, Any]] = {409: {"model": ErrorResponse}}


@router.get("")
def list_tags(session: SessionDep) -> list[TagSummary]:
    """Every tag by name, with how many tasks and events carry it."""
    return [TagSummary(**summary.__dict__) for summary in service.list_tags(session)]


@router.post("", status_code=status.HTTP_201_CREATED, responses=CONFLICT)
def create_tag(session: SessionDep, data: TagCreate) -> TagRead:
    """409 when a tag of that name already exists, whatever its case."""
    return TagRead.model_validate(service.create_tag(session, data))


@router.patch("/{tag_id}", responses={**NOT_FOUND, **CONFLICT})
def update_tag(session: SessionDep, tag_id: UUID, data: TagUpdate) -> TagRead:
    """Rename or recolor. 409 when the new name is another tag's, whatever its case."""
    return TagRead.model_validate(service.update_tag(session, tag_id, data))


@router.delete("/{tag_id}", status_code=status.HTTP_204_NO_CONTENT, responses=NOT_FOUND)
def delete_tag(session: SessionDep, tag_id: UUID) -> None:
    """Take the tag off every item and delete it."""
    service.delete_tag(session, tag_id)


@router.post("/{tag_id}/merge", responses=NOT_FOUND)
def merge_tag(session: SessionDep, tag_id: UUID, data: TagMerge) -> TagRead:
    """Move this tag's items onto `into_tag_id`, then delete this tag. Returns the tag
    merged into."""
    return TagRead.model_validate(service.merge_tag(session, tag_id, data.into_tag_id))
