"""A block's days: schedules expanded onto days, with the tasks and events in them.

A day nobody has touched is expanded from the live template: steps, child blocks (one
level, flattened under their title), empty slots, and the recurring task or repeating
event a template points at when it falls on that day. The first change to a day (filling
a slot, shifting the time, checking a step off, cancelling it) stores it as a
`BlockInstance` with its items, so editing the template later never rewrites history.

Rules (docs/DOMAIN.md section 6a): a block shifts time within its own day only, and its
tasks follow (only that occurrence of a recurring task); fixed-time events keep their
times and the block spans around them; a task, or an event occurrence, belongs to at
most one block's day; a block only takes open tasks that are unscheduled or on its day.
"""

from collections.abc import Iterable, Sequence
from dataclasses import dataclass, field
from datetime import date, time
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from app import clock
from app.errors import ConflictError, NotFoundError, UnprocessableError
from app.models import (
    BlockInstance,
    BlockInstanceItem,
    BlockSchedule,
    BlockTemplate,
    BlockTemplateItem,
    Task,
)
from app.models.base import utc_now
from app.services import blocks, tasks
from app.services.block_membership import empty_item, membership
from app.services.events import Occurrence, OccurrenceFilters, list_occurrences
from app.services.task_rules import next_position
from app.services.visibility import in_live_area

DEFAULT_TITLES = {"task_slot": "Task", "event_slot": "Event"}
_MINUTES_IN_DAY = 24 * 60


@dataclass
class DayItem:
    """One entry of a block's day, stored (`id`) or expanded from the template."""

    position: int
    id: UUID | None
    template_item_id: UUID | None
    group: str | None  # the child block it came from
    kind: str  # block_step, task, event, task_slot or event_slot
    title: str
    minutes: int | None
    duration_label: str | None
    status: str  # todo, done or skipped
    task: Task | None = None
    event: Occurrence | None = None
    rolled_out: bool = False
    start_time: time | None = None
    end_time: time | None = None
    fixed_time: bool = False  # an event's own times, which the block doesn't move
    actual_seconds: int = 0  # time the block timer spent on it


@dataclass
class BlockDay:
    schedule: BlockSchedule
    template: BlockTemplate
    day: date
    instance: BlockInstance | None
    items: list[DayItem]
    start_time: time | None = None
    end_time: time | None = None
    total_minutes: int = 0

    @property
    def is_cancelled(self) -> bool:
        return self.instance is not None and self.instance.is_cancelled

    @property
    def scheduled_start(self) -> time | None:
        if self.instance is not None and self.instance.start_time_override is not None:
            return self.instance.start_time_override
        return self.schedule.start_time


@dataclass
class Eligible:
    """What can go in a block on a day, with the block each already belongs to."""

    tasks: list[tuple[Task, BlockDay | None]] = field(default_factory=list)
    events: list[tuple[Occurrence, BlockDay | None]] = field(default_factory=list)


@dataclass
class _Context:
    """Everything the expansion of a run of days looks up, loaded once."""

    occurrences: dict[tuple[UUID, date], Occurrence]  # by (event, occurrence date)
    starting: dict[tuple[UUID, date], Occurrence]  # by (event, start date)
    recurring: dict[tuple[UUID, date], Task]  # by (task template, occurrence date)
    tasks: dict[UUID, Task]
    taken_tasks: set[UUID]
    taken_events: set[tuple[UUID, date]]


# ---------- Reading ----------


def blocks_for_days(
    session: Session, days: Sequence[date], *, include_cancelled: bool = False
) -> dict[date, list[BlockDay]]:
    """Each day's blocks, by start time (blocks without one first). Paused days and
    archived blocks or schedules have none."""
    found: dict[date, list[BlockDay]] = {day: [] for day in days}
    if not days:
        return found
    first, last = min(days), max(days)
    schedules = _active_schedules(session)
    pairs = [
        (schedule, day)
        for schedule in schedules
        for day in blocks.schedule_days(schedule, first, last)
        if day in found
    ]
    if not pairs:
        return found
    instances = _instances(session, [schedule.id for schedule in schedules], first, last)
    context = _context(session, [s.block_template for s in schedules], instances, first, last)
    for schedule, day in pairs:
        block_day = _build(schedule, day, instances.get((schedule.id, day)), context)
        if include_cancelled or not block_day.is_cancelled:
            found[day].append(block_day)
    for day_blocks in found.values():
        day_blocks.sort(key=_order)
    return found


def get_block_day(session: Session, schedule_id: UUID, day: date) -> BlockDay:
    """One block's day; 404 when the schedule doesn't put its block on that day."""
    schedule = session.get(BlockSchedule, schedule_id)
    if schedule is None:
        raise NotFoundError(f"Block schedule {schedule_id} not found")
    block_days = blocks_for_days(session, [day], include_cancelled=True)[day]
    for block_day in block_days:
        if block_day.schedule.id == schedule_id:
            return block_day
    raise NotFoundError(f"This block isn't on {day.isoformat()}.")


def eligible(session: Session, day: date) -> Eligible:
    """Open tasks that are unscheduled or on `day`, and the event occurrences covering it.
    Each comes with the block's day it is already in, if any, so it can be moved."""
    open_tasks = session.scalars(
        select(Task)
        .where(
            Task.status == "todo",
            in_live_area(Task.life_area_id),
            (Task.placement_date.is_(None)) | (Task.placement_date == day),
        )
        .order_by(Task.placement_date.is_(None), Task.sort_order, Task.id)
    ).all()
    occurrences = [
        o
        for o in list_occurrences(session, day, day, OccurrenceFilters())
        if o.start_date <= day <= o.end_date
    ]
    homes = _homes(session, [task.id for task in open_tasks], occurrences)
    return Eligible(
        tasks=[(task, homes.get(("task", task.id))) for task in open_tasks],
        events=[
            (o, homes.get(("event", o.event.id, o.occurrence_date)))  # type: ignore[arg-type]
            for o in occurrences
        ],
    )


# ---------- Changing a day ----------


def update_day(
    session: Session,
    schedule_id: UUID,
    day: date,
    *,
    start_time: time | None = None,
    change_start: bool = False,
    is_cancelled: bool | None = None,
) -> BlockDay:
    """Shift the block's start within its day (None goes back to the schedule's time) or
    cancel and restore the day. Its open tasks follow the new times."""
    block_day = get_block_day(session, schedule_id, day)
    instance = _materialize(session, block_day)
    if change_start:
        instance.start_time_override = start_time
    if is_cancelled is not None:
        instance.is_cancelled = is_cancelled
    session.flush()
    return _commit_and_sync(session, schedule_id, day)


def attach(
    session: Session,
    schedule_id: UUID,
    day: date,
    *,
    task_id: UUID | None = None,
    event_id: UUID | None = None,
    event_occurrence_date: date | None = None,
    position: int | None = None,
    move: bool = False,
) -> BlockDay:
    """Put a task or an event occurrence in the block's day: in the empty slot at
    `position`, or at the end. It must be on that day (or, for a task, unscheduled), and
    already being in another block is refused unless `move`."""
    if (task_id is None) == (event_id is None):
        raise UnprocessableError("Give a task or an event.")
    block_day = get_block_day(session, schedule_id, day)
    _materialize(session, block_day)
    block_day = get_block_day(session, schedule_id, day)
    assert block_day.instance is not None
    slot = _slot_at(block_day, position, "task_slot" if task_id is not None else "event_slot")

    if task_id is not None:
        task = _attachable_task(session, task_id, day)
        current = membership(session, task.id)
        _release(session, current, block_day.instance, move, f'"{task.title}"')
        if task.scheduled_date != day:
            task.scheduled_date = day
            task.sort_order = next_position(session, day)
        target = _target_row(session, block_day, slot, "task", task.title)
        target.task_id = task.id
        target.rolled_out = False
        if slot is None and task.scheduled_time is not None and task.scheduled_end_time:
            target.duration_minutes = _span(task.scheduled_time, task.scheduled_end_time)
    else:
        assert event_id is not None
        occurrence_date = event_occurrence_date or day
        occurrence = _attachable_occurrence(session, event_id, occurrence_date, day)
        current = session.scalar(
            select(BlockInstanceItem).where(
                BlockInstanceItem.event_id == event_id,
                BlockInstanceItem.event_occurrence_date == occurrence_date,
            )
        )
        _release(session, current, block_day.instance, move, f'"{occurrence.title}"')
        target = _target_row(session, block_day, slot, "event", occurrence.title)
        target.event_id = event_id
        target.event_occurrence_date = occurrence_date
        target.rolled_out = False
    session.flush()
    return _commit_and_sync(session, schedule_id, day)


def detach(session: Session, schedule_id: UUID, day: date, position: int) -> BlockDay:
    """Take the task or event at `position` out of the block: a slot goes back to empty,
    an item added on its own goes. A task keeps its day but drops the block's times."""
    block_day = get_block_day(session, schedule_id, day)
    _materialize(session, block_day)
    block_day = get_block_day(session, schedule_id, day)
    item = _item_at(block_day, position)
    if item.task is None and item.event is None:
        raise UnprocessableError("There's nothing in this item to take out.")
    if item.task is not None and item.task.status == "todo" and block_day.start_time is not None:
        item.task.scheduled_time = None
        item.task.scheduled_end_time = None
    assert item.id is not None
    row = session.get(BlockInstanceItem, item.id)
    assert row is not None
    empty_item(session, row)
    session.flush()
    return _commit_and_sync(session, schedule_id, day)


def set_item_status(
    session: Session, schedule_id: UUID, day: date, position: int, status: str
) -> tuple[BlockDay, str | None]:
    """Check a step off (done, skipped, or back to to-do). A task is completed, cancelled or
    reopened through the tasks service, so it is recorded for undo as anywhere else."""
    block_day = get_block_day(session, schedule_id, day)
    item = _item_at(block_day, position)
    batch_id: str | None = None
    if item.task is not None:
        if item.status == status:
            return block_day, None
        if status == "done":
            batch_id = tasks.complete_task(session, item.task.id).batch_id
        elif status == "skipped":
            batch_id = tasks.cancel_task(session, item.task.id).batch_id
        else:
            batch_id = tasks.reopen_task(session, item.task.id).batch_id
        return get_block_day(session, schedule_id, day), batch_id
    if item.kind != "block_step":
        raise UnprocessableError("Only steps and tasks can be checked off.")
    _materialize(session, block_day)
    block_day = get_block_day(session, schedule_id, day)
    item = _item_at(block_day, position)
    assert item.id is not None
    row = session.get(BlockInstanceItem, item.id)
    assert row is not None
    row.status = status
    row.completed_at = utc_now() if status == "done" else None
    session.commit()
    return get_block_day(session, schedule_id, day), batch_id


def record_time(
    session: Session, schedule_id: UUID, day: date, position: int, seconds: int
) -> BlockDay:
    """Add the seconds the block timer spent on a step, task or event. Stores the day if it
    wasn't yet; an empty slot or a rolled-over ghost takes no time (422)."""
    if seconds <= 0:
        raise UnprocessableError("The time spent must be at least a second.")
    block_day = get_block_day(session, schedule_id, day)
    item = _item_at(block_day, position)
    if item.rolled_out or _is_empty_slot(item):
        raise UnprocessableError("Only steps, tasks and events take time.")
    _materialize(session, block_day)
    block_day = get_block_day(session, schedule_id, day)
    item = _item_at(block_day, position)
    assert item.id is not None
    row = session.get(BlockInstanceItem, item.id)
    assert row is not None
    row.actual_seconds_spent += seconds
    session.commit()
    return get_block_day(session, schedule_id, day)


def move_unfinished(session: Session, schedule_id: UUID, day: date) -> tuple[BlockDay, int]:
    """Move the block day's open tasks to today, out of the block: each lands as an
    all-day task at the end of today's list and leaves a dimmed ghost in the block, as
    rollover does. For a block that ended earlier today, its tasks stay on today and only
    leave the block. Nothing is recorded for undo. Returns the day and how many moved."""
    today = clock.today()
    if day > today:
        raise UnprocessableError("A block that hasn't happened yet has nothing to move.")
    block_day = get_block_day(session, schedule_id, day)
    if not any(_is_open_task(item) for item in block_day.items):
        return block_day, 0
    _materialize(session, block_day)
    block_day = get_block_day(session, schedule_id, day)
    position = next_position(session, today)
    moved = 0
    for item in block_day.items:
        task = item.task
        if task is None or not _is_open_task(item) or item.id is None:
            continue
        row = session.get(BlockInstanceItem, item.id)
        assert row is not None
        row.title = task.title[:200]
        empty_item(session, row, rolled_out=True)
        task.scheduled_time = None
        task.scheduled_end_time = None
        if task.scheduled_date != today:
            task.scheduled_date = today
            task.sort_order = position
            position += 1
        moved += 1
    session.commit()
    return get_block_day(session, schedule_id, day), moved


def _is_open_task(item: DayItem) -> bool:
    return item.task is not None and item.task.status == "todo" and not item.rolled_out


def _is_empty_slot(item: DayItem) -> bool:
    return item.kind in ("task_slot", "event_slot") and item.task is None and item.event is None


# ---------- Expansion ----------


def _active_schedules(session: Session) -> list[BlockSchedule]:
    schedules = session.scalars(
        select(BlockSchedule)
        .join(BlockTemplate, BlockTemplate.id == BlockSchedule.block_template_id)
        .where(BlockSchedule.archived_at.is_(None), BlockTemplate.archived_at.is_(None))
        .options(selectinload(BlockSchedule.pauses))
        .order_by(BlockSchedule.id)
    ).all()
    template_ids = {schedule.block_template_id for schedule in schedules}
    if template_ids:
        # Load the templates with their items (one level of children) in one go.
        list(
            session.scalars(
                select(BlockTemplate)
                .options(*blocks.template_options())
                .where(BlockTemplate.id.in_(template_ids))
            )
        )
    return list(schedules)


def _instances(
    session: Session, schedule_ids: list[UUID], first: date, last: date
) -> dict[tuple[UUID, date], BlockInstance]:
    rows = session.scalars(
        select(BlockInstance)
        .options(selectinload(BlockInstance.items))
        .where(
            BlockInstance.block_schedule_id.in_(schedule_ids),
            BlockInstance.occurrence_date.between(first, last),
        )
        .execution_options(populate_existing=True)
    ).all()
    return {(row.block_schedule_id, row.occurrence_date): row for row in rows}


def _template_items(templates: Iterable[BlockTemplate]) -> list[BlockTemplateItem]:
    return [
        item
        for template in templates
        for top in template.items
        for item in [top, *(top.child_block_template.items if top.child_block_template else [])]
    ]


def _context(
    session: Session,
    templates: list[BlockTemplate],
    instances: dict[tuple[UUID, date], BlockInstance],
    first: date,
    last: date,
) -> _Context:
    items = _template_items(templates)
    task_template_ids = {item.task_template_id for item in items if item.task_template_id}
    recurring = session.scalars(
        select(Task).where(
            Task.template_id.in_(task_template_ids),
            Task.occurrence_date.between(first, last),
            in_live_area(Task.life_area_id),
        )
    ).all()
    stored = [item for instance in instances.values() for item in instance.items]
    task_ids = {item.task_id for item in stored if item.task_id is not None}
    by_id = {
        task.id: task
        for task in session.scalars(
            select(Task).where(Task.id.in_(task_ids), in_live_area(Task.life_area_id))
        )
    }
    occurrences = list_occurrences(session, first, last, OccurrenceFilters())
    taken_tasks = {
        task_id
        for task_id in session.scalars(
            select(BlockInstanceItem.task_id).where(
                BlockInstanceItem.task_id.in_([task.id for task in recurring])
            )
        )
        if task_id is not None
    }
    event_ids = {o.event.id for o in occurrences}
    taken_events = {
        (event_id, occurrence_date)
        for event_id, occurrence_date in session.execute(
            select(BlockInstanceItem.event_id, BlockInstanceItem.event_occurrence_date).where(
                BlockInstanceItem.event_id.in_(event_ids)
            )
        )
        if event_id is not None and occurrence_date is not None
    }
    return _Context(
        occurrences={(o.event.id, o.occurrence_date): o for o in occurrences},
        starting={(o.event.id, o.start_date): o for o in occurrences},
        recurring={
            (task.template_id, task.occurrence_date): task
            for task in recurring
            if task.template_id is not None and task.occurrence_date is not None
        },
        tasks=by_id,
        taken_tasks=taken_tasks,
        taken_events=taken_events,
    )


def _build(
    schedule: BlockSchedule, day: date, instance: BlockInstance | None, context: _Context
) -> BlockDay:
    template = schedule.block_template
    items = (
        _stored_items(instance, context)
        if instance is not None
        else _expanded_items(template, day, context)
    )
    block_day = BlockDay(
        schedule=schedule, template=template, day=day, instance=instance, items=items
    )
    _lay_out(block_day)
    return block_day


def _expanded_items(template: BlockTemplate, day: date, context: _Context) -> list[DayItem]:
    """The template's items as they would be stored for `day`."""
    found: list[DayItem] = []
    for top in template.items:
        if top.kind == "child_block" and top.child_block_template is not None:
            child = top.child_block_template
            for item in child.items:
                if item.kind != "child_block":
                    _expand_item(item, child.title, day, context, found)
        else:
            _expand_item(top, None, day, context, found)
    return found


def _expand_item(
    item: BlockTemplateItem,
    group: str | None,
    day: date,
    context: _Context,
    found: list[DayItem],
) -> None:
    length = blocks.item_length(item)
    base = {
        "position": len(found),
        "id": None,
        "template_item_id": item.id,
        "group": group,
        "minutes": length.minutes,
        "duration_label": length.label,
        "status": "todo",
    }
    if item.kind == "block_step":
        assert item.block_step is not None
        found.append(DayItem(**base, kind="block_step", title=item.block_step.title))
    elif item.kind in DEFAULT_TITLES:
        title = item.slot_label or DEFAULT_TITLES[item.kind]
        found.append(DayItem(**base, kind=item.kind, title=title))
    elif item.kind == "task_template":
        assert item.task_template_id is not None
        task = context.recurring.get((item.task_template_id, day))
        if task is None or task.id in context.taken_tasks:
            return  # not due that day, or already in another block
        context.taken_tasks.add(task.id)
        base["status"] = _task_status(task)
        found.append(DayItem(**base, kind="task", title=task.title, task=task))
    elif item.kind == "event_series":
        assert item.event_id is not None
        occurrence = context.starting.get((item.event_id, day))
        if occurrence is None or occurrence.is_cancelled:
            return
        key = (item.event_id, occurrence.occurrence_date)
        if key in context.taken_events:
            return
        context.taken_events.add(key)
        if length.minutes is None:
            base["minutes"] = occurrence_minutes(occurrence)
        found.append(DayItem(**base, kind="event", title=occurrence.title, event=occurrence))


def _stored_items(instance: BlockInstance, context: _Context) -> list[DayItem]:
    found: list[DayItem] = []
    for row in instance.items:
        task = context.tasks.get(row.task_id) if row.task_id is not None else None
        occurrence = (
            context.occurrences.get((row.event_id, row.event_occurrence_date))
            if row.event_id is not None and row.event_occurrence_date is not None
            else None
        )
        if occurrence is not None and occurrence.is_cancelled:
            occurrence = None
        gone = row.kind in ("task", "event") and task is None and occurrence is None
        if gone and not row.rolled_out:
            continue  # its task was deleted or archived, or its event cancelled
        title = task.title if task else occurrence.title if occurrence else row.title
        minutes = row.duration_minutes
        if occurrence is not None:
            minutes = occurrence_minutes(occurrence) or minutes
        found.append(
            DayItem(
                position=len(found),
                id=row.id,
                template_item_id=row.template_item_id,
                group=row.parent_child_title,
                kind=row.kind,
                title=title,
                minutes=minutes,
                duration_label=row.duration_label,
                status=_task_status(task) if task is not None else row.status,
                task=task,
                event=occurrence,
                rolled_out=row.rolled_out,
                actual_seconds=row.actual_seconds_spent,
            )
        )
    return found


def _lay_out(block_day: BlockDay) -> None:
    """Give items their times: one after another from the block's start; an event with
    its own times on this day keeps them, and the block runs on after it."""
    start = block_day.scheduled_start
    cursor = _to_minutes(start) if start is not None else None
    first_fixed: int | None = None
    last_end = cursor
    total = 0
    for item in block_day.items:
        total += item.minutes or 0
        fixed = _fixed_times(item, block_day.day)
        if fixed is not None:
            item.start_time, item.end_time = fixed
            item.fixed_time = True
            fixed_start, fixed_end = _to_minutes(fixed[0]), _to_minutes(fixed[1])
            first_fixed = fixed_start if first_fixed is None else min(first_fixed, fixed_start)
            if cursor is not None:
                cursor = max(cursor, fixed_end)
            last_end = fixed_end if last_end is None else max(last_end, fixed_end)
            continue
        if cursor is None or cursor >= _MINUTES_IN_DAY:
            continue
        item.start_time = _to_time(cursor)
        if item.minutes:
            cursor += item.minutes
            item.end_time = _to_time(cursor) if cursor < _MINUTES_IN_DAY else None
        last_end = cursor if last_end is None else max(last_end, cursor)
    block_day.total_minutes = total
    if start is not None:
        starts = [_to_minutes(start)] + ([first_fixed] if first_fixed is not None else [])
        block_day.start_time = _to_time(min(starts))
        end = last_end if last_end is not None else _to_minutes(start)
        block_day.end_time = _to_time(end) if end < _MINUTES_IN_DAY else None


def _fixed_times(item: DayItem, day: date) -> tuple[time, time] | None:
    occurrence = item.event
    if occurrence is None or occurrence.start_time is None or occurrence.end_time is None:
        return None
    if occurrence.start_date != day or occurrence.end_date != day:
        return None
    if occurrence.end_time <= occurrence.start_time:
        return None
    return occurrence.start_time, occurrence.end_time


def _order(block_day: BlockDay) -> tuple[bool, time, int, UUID]:
    start = block_day.start_time
    return (
        start is not None,
        start or time(0),
        block_day.template.sort_order,
        block_day.schedule.id,
    )


def _task_status(task: Task) -> str:
    return {"done": "done", "cancelled": "skipped"}.get(task.status, "todo")


# ---------- Storing and syncing ----------


def _materialize(session: Session, block_day: BlockDay) -> BlockInstance:
    """Store the day as it reads now, if it isn't stored yet."""
    if block_day.instance is not None:
        return block_day.instance
    instance = BlockInstance(block_schedule_id=block_day.schedule.id, occurrence_date=block_day.day)
    for item in block_day.items:
        instance.items.append(
            BlockInstanceItem(
                template_item_id=item.template_item_id,
                parent_child_title=item.group,
                kind=item.kind,
                title=item.title[:200],
                duration_minutes=item.minutes if not item.fixed_time else None,
                duration_label=item.duration_label,
                task_id=item.task.id if item.task is not None else None,
                event_id=item.event.event.id if item.event is not None else None,
                event_occurrence_date=item.event.occurrence_date if item.event else None,
                sort_order=item.position,
            )
        )
    session.add(instance)
    session.flush()
    block_day.instance = instance
    return instance


def _commit_and_sync(session: Session, schedule_id: UUID, day: date) -> BlockDay:
    """Give the day's open tasks the times the block lays out, then save."""
    session.flush()
    block_day = get_block_day(session, schedule_id, day)
    if block_day.start_time is not None and not block_day.is_cancelled:
        for item in block_day.items:
            task = item.task
            if task is None or task.status != "todo" or item.start_time is None:
                continue
            if task.scheduled_date != day:
                task.scheduled_date = day
                task.sort_order = next_position(session, day)
            task.scheduled_time = item.start_time
            task.scheduled_end_time = item.end_time
    session.commit()
    return get_block_day(session, schedule_id, day)


def _slot_at(block_day: BlockDay, position: int | None, kind: str) -> DayItem | None:
    if position is None:
        return None
    item = _item_at(block_day, position)
    if item.kind != kind:
        noun = "task" if kind == "task_slot" else "event"
        raise UnprocessableError(f"That item isn't a {noun} slot.")
    return item


def _item_at(block_day: BlockDay, position: int) -> DayItem:
    if not 0 <= position < len(block_day.items):
        raise NotFoundError(f"This block has no item {position}.")
    return block_day.items[position]


def _target_row(
    session: Session, block_day: BlockDay, slot: DayItem | None, kind: str, title: str
) -> BlockInstanceItem:
    """The slot's row, emptied first, or a new row at the end."""
    assert block_day.instance is not None
    if slot is not None:
        assert slot.id is not None
        row = session.get(BlockInstanceItem, slot.id)
        assert row is not None
        if row.task_id is not None or row.event_id is not None:
            empty_item(session, row)
            session.flush()
        return row
    row = BlockInstanceItem(
        kind=kind,
        title=title[:200],
        sort_order=max((i.sort_order for i in block_day.instance.items), default=-1) + 1,
    )
    block_day.instance.items.append(row)
    return row


def _release(
    session: Session,
    current: BlockInstanceItem | None,
    instance: BlockInstance,
    move: bool,
    name: str,
) -> None:
    """Take the task or event out of the block's day it is in now; another block's day
    only when moving."""
    if current is None:
        return
    if current.block_instance_id != instance.id and not move:
        other = session.get(BlockInstance, current.block_instance_id)
        assert other is not None
        template = session.get(BlockSchedule, other.block_schedule_id)
        title = template.block_template.title if template else "another block"
        raise ConflictError(
            f'{name} is already in "{title}" on {other.occurrence_date.isoformat()}. '
            "Move it here instead?"
        )
    empty_item(session, current)
    session.flush()


def _attachable_task(session: Session, task_id: UUID, day: date) -> Task:
    task = session.get(Task, task_id)
    if task is None:
        raise UnprocessableError(f"Task {task_id} not found")
    if task.status != "todo":
        raise UnprocessableError(f'"{task.title}" isn\'t open.')
    if task.placement_date is not None and task.placement_date != day:
        raise UnprocessableError(
            f'"{task.title}" is on {task.placement_date.isoformat()}. A block only takes '
            "tasks from its own day, or unscheduled ones."
        )
    return task


def _attachable_occurrence(
    session: Session, event_id: UUID, occurrence_date: date, day: date
) -> Occurrence:
    for occurrence in list_occurrences(session, day, day, OccurrenceFilters()):
        if (
            occurrence.event.id == event_id
            and occurrence.occurrence_date == occurrence_date
            and occurrence.start_date <= day <= occurrence.end_date
        ):
            return occurrence
    raise UnprocessableError("That event isn't on this day. A block only takes its own day's.")


def _homes(
    session: Session, task_ids: list[UUID], occurrences: list[Occurrence]
) -> dict[tuple[object, ...], BlockDay]:
    """The stored block days the tasks and event occurrences are in."""
    rows = session.scalars(
        select(BlockInstanceItem).where(
            (BlockInstanceItem.task_id.in_(task_ids))
            | (BlockInstanceItem.event_id.in_([o.event.id for o in occurrences]))
        )
    ).all()
    wanted_events = {(o.event.id, o.occurrence_date) for o in occurrences}
    found: dict[tuple[object, ...], BlockDay] = {}
    cache: dict[UUID, BlockDay | None] = {}
    for row in rows:
        if row.block_instance_id not in cache:
            cache[row.block_instance_id] = _stored_block_day(session, row.block_instance_id)
        home = cache[row.block_instance_id]
        if home is None:
            continue
        if row.task_id is not None:
            found[("task", row.task_id)] = home
        if row.event_id is not None and (row.event_id, row.event_occurrence_date) in wanted_events:
            found[("event", row.event_id, row.event_occurrence_date)] = home
    return found


def _stored_block_day(session: Session, instance_id: UUID) -> BlockDay | None:
    instance = session.get(BlockInstance, instance_id)
    if instance is None:
        return None
    schedule = session.get(BlockSchedule, instance.block_schedule_id)
    if schedule is None:
        return None
    return BlockDay(
        schedule=schedule,
        template=schedule.block_template,
        day=instance.occurrence_date,
        instance=instance,
        items=[],
    )


def occurrence_minutes(occurrence: Occurrence) -> int | None:
    """A timed occurrence's length, when it starts and ends on one day."""
    if occurrence.start_time is None or occurrence.end_time is None:
        return None
    if occurrence.start_date != occurrence.end_date:
        return None
    return _span(occurrence.start_time, occurrence.end_time)


def _span(start: time, end: time) -> int | None:
    minutes = _to_minutes(end) - _to_minutes(start)
    return minutes if 1 <= minutes <= _MINUTES_IN_DAY else None


def _to_minutes(value: time) -> int:
    return value.hour * 60 + value.minute


def _to_time(minutes: int) -> time:
    return time(minutes // 60, minutes % 60)
