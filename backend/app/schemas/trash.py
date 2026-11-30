from typing import Literal
from uuid import UUID

from pydantic import BaseModel

from app.schemas.common import UtcDatetime

TrashKind = Literal[
    "life_area",
    "project",
    "routine",
    "task_template",
    "event",
    "metric",
    "routine_step",
    "task",
]
DeleteMode = Literal["cascade", "unlink"]
RestoreMode = Literal["restore_with_parent", "restore_to_inbox"]


class TrashChange(BaseModel):
    """The batch to pass to undo (None if nothing changed)."""

    batch_id: str | None


class DeleteContents(BaseModel):
    """What a life area or project holds: the two-option delete dialog shows these counts.
    With nothing in it (`total` 0) it is simply moved to the Trash."""

    projects: int
    tasks: int
    events: int
    templates: int
    routine_steps: int
    metrics: int
    # Metrics that go to the Trash even when unlinking, since they'd have no owner.
    metrics_trashed_on_unlink: int
    total: int


class TrashParent(BaseModel):
    kind: TrashKind
    id: UUID
    title: str
    # When true, restoring asks: restore it with this parent, or into the Inbox.
    in_trash: bool


class TrashEntryRead(BaseModel):
    """One delete: the item deleted, and how many items went with it."""

    kind: TrashKind
    id: UUID
    title: str
    deleted_at: UtcDatetime
    expires_in_days: int
    with_items: int
    parent: TrashParent | None


class TrashRead(BaseModel):
    entries: list[TrashEntryRead]
    retention_days: int


class TrashEmptied(BaseModel):
    deleted_items: int
