from typing import Any
from uuid import UUID

from fastapi import APIRouter, status

from app.db import SessionDep
from app.schemas.common import ErrorResponse
from app.schemas.trash import (
    RestoreMode,
    TrashChange,
    TrashEmptied,
    TrashEntryRead,
    TrashKind,
    TrashParent,
    TrashRead,
)
from app.services import trash as service

router = APIRouter(prefix="/api/trash", tags=["trash"])

NOT_FOUND: dict[int | str, dict[str, Any]] = {404: {"model": ErrorResponse}}


@router.get("")
def list_trash(session: SessionDep, q: str | None = None) -> TrashRead:
    """Everything in the Trash, one entry per delete, newest first. `q` filters by title.
    Entries are deleted for good `expires_in_days` from now."""
    return TrashRead(
        entries=[
            TrashEntryRead(
                kind=entry.kind,  # type: ignore[arg-type]
                id=entry.item.id,
                title=entry.item.title,
                deleted_at=entry.deleted_at,
                expires_in_days=entry.expires_in_days,
                with_items=entry.with_items,
                parent=TrashParent(**vars(entry.parent)) if entry.parent else None,
            )
            for entry in service.list_trash(session, q)
        ],
        retention_days=service.RETENTION_DAYS,
    )


@router.post("/{kind}/{item_id}/restore", responses=NOT_FOUND)
def restore_from_trash(
    session: SessionDep,
    kind: TrashKind,
    item_id: UUID,
    mode: RestoreMode = "restore_with_parent",
) -> TrashChange:
    """Restore the item and everything deleted with it. When its parent is in the Trash,
    `restore_with_parent` restores the parent too and `restore_to_inbox` restores it alone
    with no owner. A parent purged already means it comes back into the Inbox."""
    return TrashChange(batch_id=service.restore(session, kind, item_id, mode).batch_id)


@router.delete("/{kind}/{item_id}", status_code=status.HTTP_204_NO_CONTENT, responses=NOT_FOUND)
def delete_forever(session: SessionDep, kind: TrashKind, item_id: UUID) -> None:
    """Delete the entry for good, with everything deleted with it. Can't be undone."""
    service.purge(session, kind, item_id)


@router.delete("")
def empty_trash(session: SessionDep) -> TrashEmptied:
    """Delete everything in the Trash for good. Can't be undone."""
    return TrashEmptied(deleted_items=service.empty(session))
