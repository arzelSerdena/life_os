"""Which block's day each task is in, for views that list tasks rather than days.

Tasks > All, project boards and the area and project agendas list tasks, so they can't
read a block's day the way Home or the Calendar do. Each task they list gets a light
`block_ref` (the block's title, day and times) instead, worked out in one pass.

A task is in a block's day when a stored day holds it, or when an untouched day slots
in its recurring task (docs/DOMAIN.md section 6a). Both come from expanding the days in
question once, so a cancelled day, a paused schedule or an archived block reads the same
here as everywhere else.
"""

from collections.abc import Iterable, Sequence
from dataclasses import dataclass
from datetime import date, time
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import BlockInstance, BlockInstanceItem, BlockTemplateItem, Task
from app.services.block_instances import BlockDay, blocks_for_days

# Days further apart than this are expanded separately, so a task from months ago doesn't
# expand every event in between.
_GAP_DAYS = 14


@dataclass(frozen=True)
class BlockRef:
    schedule_id: UUID
    occurrence_date: date
    block_title: str
    start_time: time | None
    end_time: time | None
    item_count: int  # the block's items on that day, rolled-out ghosts left out


def attach(session: Session, tasks: Iterable[Task]) -> None:
    """Set `block_ref` on each task (None when it isn't in a block's day). It isn't a
    column; `TaskRead` reads it like one."""
    listed = list(tasks)
    refs = block_refs(session, listed)
    for task in listed:
        setattr(task, "block_ref", refs.get(task.id))  # noqa: B010 - not a mapped column


def block_refs(session: Session, tasks: Sequence[Task]) -> dict[UUID, BlockRef]:
    """The block's day each task is in, by task id."""
    days = _candidate_days(session, tasks)
    if not days:
        return {}
    wanted = {task.id for task in tasks}
    found: dict[UUID, BlockRef] = {}
    for run in _runs(sorted(days)):
        for day_blocks in blocks_for_days(session, run).values():
            for block_day in day_blocks:
                ref = _ref(block_day)
                for item in block_day.items:
                    if item.task is not None and item.task.id in wanted:
                        found.setdefault(item.task.id, ref)
    return found


def _candidate_days(session: Session, tasks: Sequence[Task]) -> set[date]:
    """Days a block might hold one of the tasks: the stored days that do, and the days of
    recurring tasks a block template slots in."""
    ids = [task.id for task in tasks]
    if not ids:
        return set()
    days = set(
        session.scalars(
            select(BlockInstance.occurrence_date)
            .join(BlockInstanceItem, BlockInstanceItem.block_instance_id == BlockInstance.id)
            .where(BlockInstanceItem.task_id.in_(ids))
        )
    )
    recurring = [t for t in tasks if t.template_id is not None and t.occurrence_date is not None]
    if recurring:
        bound = set(
            session.scalars(
                select(BlockTemplateItem.task_template_id).where(
                    BlockTemplateItem.task_template_id.in_({t.template_id for t in recurring})
                )
            )
        )
        days.update(t.occurrence_date for t in recurring if t.template_id in bound)  # type: ignore[misc]
    return days


def _runs(days: list[date]) -> list[list[date]]:
    """Sorted days split where they are more than `_GAP_DAYS` apart."""
    runs: list[list[date]] = []
    for day in days:
        if runs and (day - runs[-1][-1]).days <= _GAP_DAYS:
            runs[-1].append(day)
        else:
            runs.append([day])
    return runs


def _ref(block_day: BlockDay) -> BlockRef:
    return BlockRef(
        schedule_id=block_day.schedule.id,
        occurrence_date=block_day.day,
        block_title=block_day.template.title,
        start_time=block_day.start_time,
        end_time=block_day.end_time,
        item_count=sum(1 for item in block_day.items if not item.rolled_out),
    )
