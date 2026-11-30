"""Which block's day a task belongs to, and letting go of it.

Kept apart from `block_instances` so the tasks service and rollover can use it without
importing the blocks services (which import them).
"""

from uuid import UUID

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import BlockInstance, BlockInstanceItem, Task

SLOT_KINDS = {"task": "task_slot", "event": "event_slot"}


def membership(session: Session, task_id: UUID) -> BlockInstanceItem | None:
    """The block day item holding the task, if any (a task is in at most one)."""
    return session.scalar(select(BlockInstanceItem).where(BlockInstanceItem.task_id == task_id))


def empty_item(session: Session, item: BlockInstanceItem, *, rolled_out: bool = False) -> None:
    """Take the task or event out of the item: a filled slot goes back to empty, an item
    added on its own goes. Rolled out, the item stays as a dimmed ghost with the title."""
    if rolled_out:
        item.task_id = None
        item.event_id = None
        item.event_occurrence_date = None
        item.rolled_out = True
        return
    if item.kind in SLOT_KINDS.values():
        item.task_id = None
        item.event_id = None
        item.event_occurrence_date = None
        return
    session.delete(item)


def release_moved_task(
    session: Session, task: Task, *, rolled_out: bool = False, clear_times: bool = True
) -> None:
    """A task that left its block's day leaves the block too, and drops the times the
    block gave it (unless `clear_times` is off, as when the edit set new ones). Rollover
    leaves a ghost behind (`rolled_out`)."""
    item = membership(session, task.id)
    if item is None:
        return
    day = session.scalar(
        select(BlockInstance.occurrence_date).where(BlockInstance.id == item.block_instance_id)
    )
    if day == task.placement_date:
        return
    if rolled_out:
        item.title = task.title
    empty_item(session, item, rolled_out=rolled_out)
    if clear_times:
        task.scheduled_time = None
        task.scheduled_end_time = None
