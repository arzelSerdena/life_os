"""Blocks: named durations, reusable block steps, block templates and their schedules."""

from collections.abc import Sequence
from datetime import date, timedelta
from typing import Annotated, Any
from uuid import UUID

from fastapi import APIRouter, Query, status
from sqlalchemy.orm import Session

from app import clock
from app.db import SessionDep
from app.models import BlockSchedule, BlockStep, BlockTemplate, BlockTemplateItem
from app.schemas.block import (
    BlockAttach,
    BlockDayChange,
    BlockDayItemUpdate,
    BlockDayMove,
    BlockDayRead,
    BlockDayUpdate,
    BlockHomeRef,
    BlockScheduleChange,
    BlockScheduleCreate,
    BlockScheduleRead,
    BlockScheduleUpdate,
    BlockStepChange,
    BlockStepCreate,
    BlockStepRead,
    BlockStepUpdate,
    BlockTemplateChange,
    BlockTemplateCreate,
    BlockTemplateItemCreate,
    BlockTemplateItemRead,
    BlockTemplateItemReorder,
    BlockTemplateItemUpdate,
    BlockTemplateRead,
    BlockTemplateRef,
    BlockTemplateUpdate,
    DurationPresetChange,
    DurationPresetCreate,
    DurationPresetRead,
    DurationPresetUpdate,
    EligibleEventRead,
    EligibleRead,
    EligibleTaskRead,
    Reorder,
)
from app.schemas.common import ErrorResponse
from app.schemas.event import OccurrenceRead
from app.schemas.task import TaskRead
from app.services import block_instances as days_service
from app.services import blocks as service

router = APIRouter(prefix="/api/blocks", tags=["blocks"])

NOT_FOUND: dict[int | str, dict[str, Any]] = {404: {"model": ErrorResponse}}
CONFLICT: dict[int | str, dict[str, Any]] = {409: {"model": ErrorResponse}}
INVALID: dict[int | str, dict[str, Any]] = {422: {"model": ErrorResponse}}
ALL_ERRORS = {**NOT_FOUND, **CONFLICT, **INVALID}


# ---------- Reads ----------


def _preset(preset: Any) -> DurationPresetRead:
    return DurationPresetRead.model_validate(preset)


def _steps(session: Session, steps: Sequence[BlockStep]) -> list[BlockStepRead]:
    counts = service.template_counts(session, [step.id for step in steps])
    reads: list[BlockStepRead] = []
    for step in steps:
        length = service.step_length(step)
        reads.append(
            BlockStepRead(
                id=step.id,
                title=step.title,
                notes=step.notes,
                duration_preset_id=step.duration_preset_id,
                default_minutes=step.default_minutes,
                minutes=length.minutes,
                duration_label=length.label,
                sort_order=step.sort_order,
                template_count=counts.get(step.id, 0),
                archived_at=step.archived_at,
                created_at=step.created_at,
                updated_at=step.updated_at,
            )
        )
    return reads


def _item(item: BlockTemplateItem, targets: service.Targets) -> BlockTemplateItemRead:
    length = service.item_length(item, targets.events)
    title, archived = _item_title(item, targets)
    event = targets.events.get(item.event_id) if item.event_id else None
    child = item.child_block_template
    return BlockTemplateItemRead(
        id=item.id,
        block_template_id=item.block_template_id,
        kind=item.kind,  # type: ignore[arg-type]
        block_step_id=item.block_step_id,
        child_block_template_id=item.child_block_template_id,
        task_template_id=item.task_template_id,
        event_id=item.event_id,
        slot_label=item.slot_label,
        duration_preset_id=item.duration_preset_id,
        duration_minutes=item.duration_minutes,
        sort_order=item.sort_order,
        title=title,
        minutes=length.minutes,
        duration_label=length.label,
        fixed_start_time=event.start_time if event else None,
        fixed_end_time=event.end_time if event else None,
        target_archived=archived,
        # One level only: a child's own items never carry children.
        children=[_item(sub, targets) for sub in child.items] if child is not None else [],
    )


def _item_title(item: BlockTemplateItem, targets: service.Targets) -> tuple[str, bool]:
    """What the item shows, and whether what it points at is archived."""
    if item.block_step is not None:
        return item.block_step.title, item.block_step.archived_at is not None
    if item.child_block_template is not None:
        child = item.child_block_template
        return child.title, child.archived_at is not None
    if item.task_template_id is not None and item.task_template_id in targets.task_templates:
        template = targets.task_templates[item.task_template_id]
        return template.title, template.archived_at is not None
    if item.event_id is not None and item.event_id in targets.events:
        event = targets.events[item.event_id]
        return event.title, event.archived_at is not None or event.cancelled_at is not None
    default = "Event slot" if item.kind == "event_slot" else "Task slot"
    return item.slot_label or default, False


def _schedule(schedule: BlockSchedule, template: BlockTemplate, minutes: int) -> BlockScheduleRead:
    return BlockScheduleRead(
        id=schedule.id,
        block_template_id=schedule.block_template_id,
        block_template_title=template.title,
        starts_on=schedule.starts_on,
        ends_on=schedule.ends_on,
        rrule=schedule.rrule,
        start_time=schedule.start_time,
        end_time=service.end_time(schedule.start_time, minutes),
        alarm_enabled=schedule.alarm_enabled,
        is_paused=service.is_paused(schedule),
        paused_since=service.paused_since(schedule),
        next_on=service.next_on(schedule),
        archived_at=schedule.archived_at,
        created_at=schedule.created_at,
        updated_at=schedule.updated_at,
    )


def _templates(session: Session, templates: Sequence[BlockTemplate]) -> list[BlockTemplateRead]:
    targets = service.load_targets(session, templates)
    parents = service.parents_of(session, [template.id for template in templates])
    reads: list[BlockTemplateRead] = []
    for template in templates:
        minutes = service.template_minutes(template, targets.events)
        reads.append(
            BlockTemplateRead(
                id=template.id,
                title=template.title,
                sort_order=template.sort_order,
                archived_at=template.archived_at,
                created_at=template.created_at,
                updated_at=template.updated_at,
                items=[_item(item, targets) for item in template.items],
                total_minutes=minutes,
                is_parent=service.is_parent(template),
                used_in=[BlockTemplateRef(id=p.id, title=p.title) for p in parents[template.id]],
                schedules=[_schedule(row, template, minutes) for row in template.schedules],
            )
        )
    return reads


def _template(session: Session, template: BlockTemplate) -> BlockTemplateRead:
    return _templates(session, [template])[0]


def _schedule_read(session: Session, schedule: BlockSchedule) -> BlockScheduleRead:
    template = service.get_template(session, schedule.block_template_id)
    targets = service.load_targets(session, [template])
    return _schedule(schedule, template, service.template_minutes(template, targets.events))


# ---------- Named durations ----------


@router.get("/durations")
def list_duration_presets(
    session: SessionDep, include_archived: bool = False
) -> list[DurationPresetRead]:
    """Named durations in their order, such as "Deep focus · 50m"."""
    return [_preset(p) for p in service.list_presets(session, include_archived=include_archived)]


@router.post("/durations", status_code=status.HTTP_201_CREATED)
def create_duration_preset(session: SessionDep, data: DurationPresetCreate) -> DurationPresetRead:
    return _preset(service.create_preset(session, data))


@router.post("/durations/reorder", responses=NOT_FOUND)
def reorder_duration_presets(session: SessionDep, data: Reorder) -> list[DurationPresetRead]:
    return [_preset(p) for p in service.reorder_presets(session, data.ids)]


@router.patch("/durations/{preset_id}", responses=NOT_FOUND)
def update_duration_preset(
    session: SessionDep, preset_id: UUID, data: DurationPresetUpdate
) -> DurationPresetRead:
    """Steps and items that use it follow the new length."""
    return _preset(service.update_preset(session, preset_id, data))


@router.post("/durations/{preset_id}/archive", responses=NOT_FOUND)
def archive_duration_preset(session: SessionDep, preset_id: UUID) -> DurationPresetChange:
    """Hidden from pickers; steps and items using it keep its length. Recorded for undo."""
    preset, batch_id = service.archive_preset(session, preset_id)
    return DurationPresetChange(duration_preset=_preset(preset), batch_id=batch_id)


@router.post("/durations/{preset_id}/unarchive", responses=NOT_FOUND)
def unarchive_duration_preset(session: SessionDep, preset_id: UUID) -> DurationPresetChange:
    preset, batch_id = service.unarchive_preset(session, preset_id)
    return DurationPresetChange(duration_preset=_preset(preset), batch_id=batch_id)


@router.delete(
    "/durations/{preset_id}", status_code=status.HTTP_204_NO_CONTENT, responses=NOT_FOUND
)
def delete_duration_preset(session: SessionDep, preset_id: UUID) -> None:
    """Steps and items that used it lose that length; archive it to keep it."""
    service.delete_preset(session, preset_id)


# ---------- Block steps ----------


@router.get("/steps")
def list_block_steps(session: SessionDep, include_archived: bool = False) -> list[BlockStepRead]:
    """Reusable block steps in their order, with the length each brings to a block."""
    return _steps(session, service.list_steps(session, include_archived=include_archived))


@router.post("/steps", status_code=status.HTTP_201_CREATED, responses=ALL_ERRORS)
def create_block_step(session: SessionDep, data: BlockStepCreate) -> BlockStepRead:
    return _steps(session, [service.create_step(session, data)])[0]


@router.post("/steps/reorder", responses=NOT_FOUND)
def reorder_block_steps(session: SessionDep, data: Reorder) -> list[BlockStepRead]:
    return _steps(session, service.reorder_steps(session, data.ids))


@router.patch("/steps/{step_id}", responses=ALL_ERRORS)
def update_block_step(session: SessionDep, step_id: UUID, data: BlockStepUpdate) -> BlockStepRead:
    """Every block using the step shows the change."""
    return _steps(session, [service.update_step(session, step_id, data)])[0]


@router.post("/steps/{step_id}/archive", responses=NOT_FOUND)
def archive_block_step(session: SessionDep, step_id: UUID) -> BlockStepChange:
    """Hidden from pickers; blocks that use it keep it. Recorded for undo."""
    step, batch_id = service.archive_step(session, step_id)
    return BlockStepChange(block_step=_steps(session, [step])[0], batch_id=batch_id)


@router.post("/steps/{step_id}/unarchive", responses=NOT_FOUND)
def unarchive_block_step(session: SessionDep, step_id: UUID) -> BlockStepChange:
    step, batch_id = service.unarchive_step(session, step_id)
    return BlockStepChange(block_step=_steps(session, [step])[0], batch_id=batch_id)


@router.delete(
    "/steps/{step_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    responses={**NOT_FOUND, **CONFLICT},
)
def delete_block_step(session: SessionDep, step_id: UUID) -> None:
    """Refused (409) while a block uses the step; the message names them."""
    service.delete_step(session, step_id)


# ---------- Block templates ----------


@router.get("/templates")
def list_block_templates(
    session: SessionDep, include_archived: bool = False
) -> list[BlockTemplateRead]:
    """Block templates in their order, with items (child blocks shown inline, one level),
    total length and schedules."""
    return _templates(session, service.list_templates(session, include_archived=include_archived))


@router.post("/templates", status_code=status.HTTP_201_CREATED)
def create_block_template(session: SessionDep, data: BlockTemplateCreate) -> BlockTemplateRead:
    return _template(session, service.create_template(session, data))


@router.post("/templates/reorder", responses=NOT_FOUND)
def reorder_block_templates(session: SessionDep, data: Reorder) -> list[BlockTemplateRead]:
    """Set the blocks' order (the Plan sidebar's); returns the active blocks in order."""
    return _templates(session, service.reorder_templates(session, data.ids))


@router.get("/templates/{template_id}", responses=NOT_FOUND)
def get_block_template(session: SessionDep, template_id: UUID) -> BlockTemplateRead:
    return _template(session, service.get_template(session, template_id))


@router.patch("/templates/{template_id}", responses=NOT_FOUND)
def update_block_template(
    session: SessionDep, template_id: UUID, data: BlockTemplateUpdate
) -> BlockTemplateRead:
    return _template(session, service.update_template(session, template_id, data))


@router.post("/templates/{template_id}/archive", responses=NOT_FOUND)
def archive_block_template(session: SessionDep, template_id: UUID) -> BlockTemplateChange:
    """Hidden, and its schedules put nothing on days until it is restored. Recorded for
    undo."""
    template, batch_id = service.archive_template(session, template_id)
    return BlockTemplateChange(block_template=_template(session, template), batch_id=batch_id)


@router.post("/templates/{template_id}/unarchive", responses=NOT_FOUND)
def unarchive_block_template(session: SessionDep, template_id: UUID) -> BlockTemplateChange:
    template, batch_id = service.unarchive_template(session, template_id)
    return BlockTemplateChange(block_template=_template(session, template), batch_id=batch_id)


@router.delete(
    "/templates/{template_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    responses={**NOT_FOUND, **CONFLICT},
)
def delete_block_template(session: SessionDep, template_id: UUID) -> None:
    """Deletes it with its items, schedules and stored days. Refused (409) while another
    block contains it as a child block."""
    service.delete_template(session, template_id)


@router.post(
    "/templates/{template_id}/items",
    status_code=status.HTTP_201_CREATED,
    responses=ALL_ERRORS,
)
def add_block_template_item(
    session: SessionDep, template_id: UUID, data: BlockTemplateItemCreate
) -> BlockTemplateRead:
    """Add an item at the end; returns the whole template. Blocks nest one level: a child
    block can't contain child blocks, and a block used as a child can't add one (422)."""
    return _template(session, service.add_item(session, template_id, data))


@router.post("/templates/{template_id}/items/reorder", responses=ALL_ERRORS)
def reorder_block_template_items(
    session: SessionDep, template_id: UUID, data: BlockTemplateItemReorder
) -> BlockTemplateRead:
    return _template(session, service.reorder_items(session, template_id, data.item_ids))


@router.patch("/templates/items/{item_id}", responses=ALL_ERRORS)
def update_block_template_item(
    session: SessionDep, item_id: UUID, data: BlockTemplateItemUpdate
) -> BlockTemplateRead:
    """Change a slot's label or an item's length; returns the whole template."""
    return _template(session, service.update_item(session, item_id, data))


@router.delete("/templates/items/{item_id}", responses={**NOT_FOUND, **CONFLICT})
def delete_block_template_item(session: SessionDep, item_id: UUID) -> BlockTemplateRead:
    """Remove the item; returns the whole template."""
    return _template(session, service.delete_item(session, item_id))


# ---------- Schedules ----------


@router.get("/schedules")
def list_block_schedules(
    session: SessionDep, block_template_id: UUID | None = None, include_archived: bool = False
) -> list[BlockScheduleRead]:
    """Schedules of active blocks (one block's with block_template_id), soonest start first."""
    schedules = service.list_schedules(
        session, block_template_id=block_template_id, include_archived=include_archived
    )
    templates = {t.id: t for t in service.list_templates(session, include_archived=True)}
    targets = service.load_targets(session, list(templates.values()))
    return [
        _schedule(
            row,
            templates[row.block_template_id],
            service.template_minutes(templates[row.block_template_id], targets.events),
        )
        for row in schedules
    ]


@router.post("/schedules", status_code=status.HTTP_201_CREATED, responses=ALL_ERRORS)
def create_block_schedule(session: SessionDep, data: BlockScheduleCreate) -> BlockScheduleRead:
    """Put a block on one day (no rule) or on repeating days, optionally at a start time."""
    return _schedule_read(session, service.create_schedule(session, data))


@router.patch("/schedules/{schedule_id}", responses=ALL_ERRORS)
def update_block_schedule(
    session: SessionDep, schedule_id: UUID, data: BlockScheduleUpdate
) -> BlockScheduleRead:
    return _schedule_read(session, service.update_schedule(session, schedule_id, data))


@router.post("/schedules/{schedule_id}/pause", responses=ALL_ERRORS)
def pause_block_schedule(session: SessionDep, schedule_id: UUID) -> BlockScheduleRead:
    """Pause a repeating schedule from today; a one-off can't be paused (422)."""
    return _schedule_read(session, service.pause_schedule(session, schedule_id))


@router.post("/schedules/{schedule_id}/resume", responses={**NOT_FOUND, **CONFLICT})
def resume_block_schedule(session: SessionDep, schedule_id: UUID) -> BlockScheduleRead:
    return _schedule_read(session, service.resume_schedule(session, schedule_id))


@router.post("/schedules/{schedule_id}/archive", responses=NOT_FOUND)
def archive_block_schedule(session: SessionDep, schedule_id: UUID) -> BlockScheduleChange:
    schedule, batch_id = service.archive_schedule(session, schedule_id)
    return BlockScheduleChange(block_schedule=_schedule_read(session, schedule), batch_id=batch_id)


@router.post("/schedules/{schedule_id}/unarchive", responses={**NOT_FOUND, **CONFLICT})
def unarchive_block_schedule(session: SessionDep, schedule_id: UUID) -> BlockScheduleChange:
    schedule, batch_id = service.unarchive_schedule(session, schedule_id)
    return BlockScheduleChange(block_schedule=_schedule_read(session, schedule), batch_id=batch_id)


@router.delete(
    "/schedules/{schedule_id}", status_code=status.HTTP_204_NO_CONTENT, responses=NOT_FOUND
)
def delete_block_schedule(session: SessionDep, schedule_id: UUID) -> None:
    """Deletes the schedule with its pauses and stored days."""
    service.delete_schedule(session, schedule_id)


# ---------- A block's days ----------


@router.get("/days")
def list_block_days(
    session: SessionDep,
    start: date | None = None,
    count: Annotated[int, Query(ge=1, le=62)] = 1,
    include_cancelled: bool = False,
) -> list[BlockDayRead]:
    """Every block on `count` days from `start` (default: today), by day, then start time
    (blocks without one first). Days nobody touched follow the live template."""
    first = start or clock.today()
    days = [first + timedelta(days=offset) for offset in range(count)]
    found = days_service.blocks_for_days(session, days, include_cancelled=include_cancelled)
    return [BlockDayRead.from_block_day(block) for day in days for block in found[day]]


@router.get("/eligible")
def list_block_eligible(session: SessionDep, day: date) -> EligibleRead:
    """What a block on `day` can take: open tasks unscheduled or on that day, and the
    event occurrences covering it, each with the block's day it is already in."""
    found = days_service.eligible(session, day)
    return EligibleRead(
        day=day,
        tasks=[
            EligibleTaskRead(task=TaskRead.model_validate(task), current_block=_home(home))
            for task, home in found.tasks
        ],
        events=[
            EligibleEventRead(event=OccurrenceRead.from_occurrence(o), current_block=_home(home))
            for o, home in found.events
        ],
    )


@router.get("/days/{schedule_id}/{day}", responses=NOT_FOUND)
def get_block_day(session: SessionDep, schedule_id: UUID, day: date) -> BlockDayRead:
    """One block's day, cancelled or not; 404 when the schedule doesn't put it there."""
    return BlockDayRead.from_block_day(days_service.get_block_day(session, schedule_id, day))


@router.patch("/days/{schedule_id}/{day}", responses=ALL_ERRORS)
def update_block_day(
    session: SessionDep, schedule_id: UUID, day: date, data: BlockDayUpdate
) -> BlockDayRead:
    """Shift the block's start within its day (its open tasks follow), or cancel and restore
    the day. Stores the day if it wasn't yet."""
    block_day = days_service.update_day(
        session,
        schedule_id,
        day,
        start_time=data.start_time,
        change_start="start_time" in data.model_fields_set,
        is_cancelled=data.is_cancelled,
    )
    return BlockDayRead.from_block_day(block_day)


@router.post("/days/{schedule_id}/{day}/attach", responses=ALL_ERRORS)
def attach_to_block_day(
    session: SessionDep, schedule_id: UUID, day: date, data: BlockAttach
) -> BlockDayRead:
    """Put a task or an event occurrence in the block's day. It must be on that day (an
    unscheduled task lands on it), else 422; in another block's day, 409 unless `move`."""
    block_day = days_service.attach(
        session,
        schedule_id,
        day,
        task_id=data.task_id,
        event_id=data.event_id,
        event_occurrence_date=data.event_occurrence_date,
        position=data.position,
        move=data.move,
    )
    return BlockDayRead.from_block_day(block_day)


@router.post("/days/{schedule_id}/{day}/move-unfinished", responses=ALL_ERRORS)
def move_unfinished_from_block_day(
    session: SessionDep, schedule_id: UUID, day: date
) -> BlockDayMove:
    """Move the day's open tasks to today, out of the block, as all-day tasks; the block
    keeps a dimmed ghost of each. 422 for a day after today. Not undoable."""
    block_day, moved = days_service.move_unfinished(session, schedule_id, day)
    return BlockDayMove(block_day=BlockDayRead.from_block_day(block_day), moved=moved)


@router.post("/days/{schedule_id}/{day}/items/{position}/detach", responses=ALL_ERRORS)
def detach_from_block_day(
    session: SessionDep, schedule_id: UUID, day: date, position: int
) -> BlockDayRead:
    """Take the task or event at `position` out: a slot goes back to empty. A task keeps
    its day and drops the block's times."""
    return BlockDayRead.from_block_day(days_service.detach(session, schedule_id, day, position))


@router.patch("/days/{schedule_id}/{day}/items/{position}", responses=ALL_ERRORS)
def update_block_day_item(
    session: SessionDep, schedule_id: UUID, day: date, position: int, data: BlockDayItemUpdate
) -> BlockDayChange:
    """Check a step or task off, skip it, or set it back to to-do, and/or add the seconds
    the block timer spent on it (recorded first; an empty slot takes none, 422). A task
    changes through the tasks service, so batch_id undoes it."""
    block_day = None
    batch_id: str | None = None
    if data.add_seconds is not None:
        block_day = days_service.record_time(session, schedule_id, day, position, data.add_seconds)
    if data.status is not None:
        block_day, batch_id = days_service.set_item_status(
            session, schedule_id, day, position, data.status
        )
    assert block_day is not None
    return BlockDayChange(block_day=BlockDayRead.from_block_day(block_day), batch_id=batch_id)


def _home(home: days_service.BlockDay | None) -> BlockHomeRef | None:
    if home is None:
        return None
    return BlockHomeRef(schedule_id=home.schedule.id, day=home.day, title=home.template.title)
