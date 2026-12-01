"""Blocks: named durations, reusable block steps, block templates (one level of nesting)
and the schedules that put templates on days.

Blocks have no owner and no metrics. Lengths are never stored on a template: an item's
length resolves live (its own minutes, its named duration, then the step's own minutes or
named duration), and a block's end time is its start plus the total.
"""

from collections.abc import Sequence
from dataclasses import dataclass, field
from datetime import date, time, timedelta
from typing import Any
from uuid import UUID

from sqlalchemy import func, select
from sqlalchemy.orm import Session, selectinload

from app import clock, rrules
from app.errors import ConflictError, NotFoundError, UnprocessableError
from app.models import (
    BlockPause,
    BlockSchedule,
    BlockStep,
    BlockTemplate,
    BlockTemplateItem,
    DurationPreset,
    Event,
    Metric,
    TaskTemplate,
)
from app.models.base import Base, utc_now
from app.schemas.block import (
    BlockScheduleCreate,
    BlockScheduleUpdate,
    BlockStepCreate,
    BlockStepUpdate,
    BlockTemplateCreate,
    BlockTemplateItemCreate,
    BlockTemplateItemUpdate,
    BlockTemplateUpdate,
    DurationPresetCreate,
    DurationPresetUpdate,
    check_schedule,
)
from app.services.history import ChangeRecorder

# How far ahead to look for a schedule's next day: a year and a bit covers yearly rules.
_NEXT_ON_HORIZON = 400


# ---------- Lengths ----------


@dataclass(frozen=True)
class Length:
    minutes: int | None
    label: str | None  # the named duration's name, when one decided the length


def step_length(step: BlockStep) -> Length:
    """A step's own length: its minutes, else its named duration's."""
    if step.default_minutes is not None:
        return Length(step.default_minutes, None)
    if step.duration_preset is not None:
        return Length(step.duration_preset.minutes, step.duration_preset.name)
    return Length(None, None)


def item_length(item: BlockTemplateItem, events: dict[UUID, Event] | None = None) -> Length:
    """An item's length: its own minutes, its named duration, then its step's length. A
    child block's is the total of its items; a repeating event without either falls back
    to its own times when they are on one day."""
    if item.kind == "child_block":
        assert item.child_block_template is not None
        return Length(template_minutes(item.child_block_template, events), None)
    if item.duration_minutes is not None:
        return Length(item.duration_minutes, None)
    if item.duration_preset is not None:
        return Length(item.duration_preset.minutes, item.duration_preset.name)
    if item.block_step is not None:
        return step_length(item.block_step)
    if (
        item.kind == "event_series"
        and events is not None
        and item.event_id is not None
        and item.event_id in events
    ):
        return Length(event_minutes(events[item.event_id]), None)
    return Length(None, None)


def event_minutes(event: Event) -> int | None:
    """A timed event's length on its day, if it starts and ends on the same day."""
    if event.start_time is None or event.end_time is None:
        return None
    if event.end_date is not None and event.end_date != event.start_date:
        return None
    minutes = _minutes(event.end_time) - _minutes(event.start_time)
    return minutes if minutes > 0 else None


def template_minutes(template: BlockTemplate, events: dict[UUID, Event] | None = None) -> int:
    """The total length of a template's items; items without a length count as nothing."""
    return sum(item_length(item, events).minutes or 0 for item in template.items)


def end_time(start: time | None, minutes: int) -> time | None:
    """start + minutes on the same day, or None without a start or past midnight."""
    if start is None:
        return None
    total = _minutes(start) + minutes
    if total >= 24 * 60:
        return None
    return time(total // 60, total % 60)


def _minutes(value: time) -> int:
    return value.hour * 60 + value.minute


# ---------- Named durations ----------


def list_presets(session: Session, *, include_archived: bool = False) -> Sequence[DurationPreset]:
    query = select(DurationPreset)
    if not include_archived:
        query = query.where(DurationPreset.archived_at.is_(None))
    return session.scalars(query.order_by(DurationPreset.sort_order, DurationPreset.id)).all()


def get_preset(session: Session, preset_id: UUID) -> DurationPreset:
    preset = session.get(DurationPreset, preset_id)
    if preset is None:
        raise NotFoundError(f"Named duration {preset_id} not found")
    return preset


def create_preset(session: Session, data: DurationPresetCreate) -> DurationPreset:
    preset = DurationPreset(
        name=data.name, minutes=data.minutes, sort_order=_next_position(session, DurationPreset)
    )
    session.add(preset)
    return _save(session, preset)


def update_preset(session: Session, preset_id: UUID, data: DurationPresetUpdate) -> DurationPreset:
    preset = get_preset(session, preset_id)
    for name, value in data.model_dump(exclude_unset=True).items():
        setattr(preset, name, value)
    return _save(session, preset)


def reorder_presets(session: Session, ids: list[UUID]) -> Sequence[DurationPreset]:
    _reorder(session, DurationPreset, ids, "named duration")
    return list_presets(session)


def archive_preset(session: Session, preset_id: UUID) -> tuple[DurationPreset, str | None]:
    """Hidden from pickers; steps and items that use it keep its length."""
    preset = get_preset(session, preset_id)
    return _set_archived(session, preset, archived=True)


def unarchive_preset(session: Session, preset_id: UUID) -> tuple[DurationPreset, str | None]:
    preset = get_preset(session, preset_id)
    return _set_archived(session, preset, archived=False)


def delete_preset(session: Session, preset_id: UUID) -> None:
    """Delete it. Steps and items that used it lose that length (archive to keep it)."""
    session.delete(get_preset(session, preset_id))
    session.commit()


# ---------- Block steps ----------


def list_steps(session: Session, *, include_archived: bool = False) -> Sequence[BlockStep]:
    query = select(BlockStep).options(selectinload(BlockStep.duration_preset))
    if not include_archived:
        query = query.where(BlockStep.archived_at.is_(None))
    return session.scalars(query.order_by(BlockStep.sort_order, BlockStep.id)).all()


def get_step(session: Session, step_id: UUID) -> BlockStep:
    step = session.get(BlockStep, step_id)
    if step is None:
        raise NotFoundError(f"Block step {step_id} not found")
    return step


def template_counts(session: Session, step_ids: list[UUID]) -> dict[UUID, int]:
    """How many templates use each step."""
    rows = session.execute(
        select(
            BlockTemplateItem.block_step_id,
            func.count(func.distinct(BlockTemplateItem.block_template_id)),
        )
        .where(BlockTemplateItem.block_step_id.in_(step_ids))
        .group_by(BlockTemplateItem.block_step_id)
    ).all()
    return {step_id: count for step_id, count in rows if step_id is not None}


def create_step(session: Session, data: BlockStepCreate) -> BlockStep:
    if data.duration_preset_id is not None:
        _active_preset(session, data.duration_preset_id)
    step = BlockStep(
        title=data.title,
        notes=data.notes,
        duration_preset_id=data.duration_preset_id,
        default_minutes=data.default_minutes,
        sort_order=_next_position(session, BlockStep),
    )
    session.add(step)
    return _save(session, step)


def update_step(session: Session, step_id: UUID, data: BlockStepUpdate) -> BlockStep:
    step = get_step(session, step_id)
    changes = data.model_dump(exclude_unset=True)
    if changes.get("duration_preset_id") is not None:
        _active_preset(session, changes["duration_preset_id"])
        changes["default_minutes"] = None
    elif changes.get("default_minutes") is not None:
        changes["duration_preset_id"] = None
    for name, value in changes.items():
        setattr(step, name, value)
    return _save(session, step)


def reorder_steps(session: Session, ids: list[UUID]) -> Sequence[BlockStep]:
    _reorder(session, BlockStep, ids, "block step")
    return list_steps(session)


def archive_step(session: Session, step_id: UUID) -> tuple[BlockStep, str | None]:
    """Hidden from pickers; templates that use it keep it."""
    return _set_archived(session, get_step(session, step_id), archived=True)


def unarchive_step(session: Session, step_id: UUID) -> tuple[BlockStep, str | None]:
    return _set_archived(session, get_step(session, step_id), archived=False)


def delete_step(session: Session, step_id: UUID) -> None:
    """Delete the step. Refused while a template uses it; the message names them."""
    step = get_step(session, step_id)
    using = _templates_where(session, BlockTemplateItem.block_step_id == step.id)
    if using:
        raise ConflictError(
            f"{_names(using)} {'uses' if len(using) == 1 else 'use'} this step. "
            "Remove it there first, or archive the step."
        )
    session.delete(step)
    session.commit()


# ---------- Block templates ----------


def template_options() -> list[Any]:
    """Everything a template read needs, one level of child blocks included."""
    items = selectinload(BlockTemplate.items)
    child_items = items.selectinload(BlockTemplateItem.child_block_template).selectinload(
        BlockTemplate.items
    )
    return [
        items.selectinload(BlockTemplateItem.duration_preset),
        items.selectinload(BlockTemplateItem.block_step).selectinload(BlockStep.duration_preset),
        child_items.selectinload(BlockTemplateItem.duration_preset),
        child_items.selectinload(BlockTemplateItem.block_step).selectinload(
            BlockStep.duration_preset
        ),
        selectinload(BlockTemplate.schedules).selectinload(BlockSchedule.pauses),
    ]


def list_templates(session: Session, *, include_archived: bool = False) -> Sequence[BlockTemplate]:
    query = (
        select(BlockTemplate).options(*template_options()).execution_options(populate_existing=True)
    )
    if not include_archived:
        query = query.where(BlockTemplate.archived_at.is_(None))
    return session.scalars(query.order_by(BlockTemplate.sort_order, BlockTemplate.id)).all()


def get_template(session: Session, template_id: UUID) -> BlockTemplate:
    template = session.scalar(
        select(BlockTemplate)
        .options(*template_options())
        .where(BlockTemplate.id == template_id)
        .execution_options(populate_existing=True)
    )
    if template is None:
        raise NotFoundError(f"Block {template_id} not found")
    return template


def is_parent(template: BlockTemplate) -> bool:
    return any(item.kind == "child_block" for item in template.items)


def parents_of(session: Session, template_ids: list[UUID]) -> dict[UUID, list[BlockTemplate]]:
    """The templates that contain each of these as a child block."""
    rows = session.execute(
        select(BlockTemplateItem.child_block_template_id, BlockTemplate)
        .join(BlockTemplate, BlockTemplate.id == BlockTemplateItem.block_template_id)
        .where(BlockTemplateItem.child_block_template_id.in_(template_ids))
        .order_by(BlockTemplate.sort_order, BlockTemplate.id)
    ).all()
    found: dict[UUID, list[BlockTemplate]] = {template_id: [] for template_id in template_ids}
    for child_id, parent in rows:
        if child_id is not None and parent not in found[child_id]:
            found[child_id].append(parent)
    return found


@dataclass
class Targets:
    """The recurring tasks and events that template items point at, loaded once."""

    task_templates: dict[UUID, TaskTemplate] = field(default_factory=dict)
    events: dict[UUID, Event] = field(default_factory=dict)


def load_targets(session: Session, templates: Sequence[BlockTemplate]) -> Targets:
    items = [
        item
        for template in templates
        for top in template.items
        for item in [top, *(top.child_block_template.items if top.child_block_template else [])]
    ]
    task_template_ids = {item.task_template_id for item in items if item.task_template_id}
    event_ids = {item.event_id for item in items if item.event_id}
    return Targets(
        task_templates={
            row.id: row
            for row in session.scalars(
                select(TaskTemplate).where(TaskTemplate.id.in_(task_template_ids))
            )
        },
        events={
            row.id: row for row in session.scalars(select(Event).where(Event.id.in_(event_ids)))
        },
    )


def create_template(session: Session, data: BlockTemplateCreate) -> BlockTemplate:
    template = BlockTemplate(title=data.title, sort_order=_next_position(session, BlockTemplate))
    session.add(template)
    session.commit()
    return get_template(session, template.id)


def update_template(
    session: Session, template_id: UUID, data: BlockTemplateUpdate
) -> BlockTemplate:
    template = get_template(session, template_id)
    for name, value in data.model_dump(exclude_unset=True).items():
        setattr(template, name, value)
    session.commit()
    return get_template(session, template_id)


def reorder_templates(session: Session, ids: list[UUID]) -> Sequence[BlockTemplate]:
    """Set the order used by the Plan sidebar and the library, in one step."""
    _reorder(session, BlockTemplate, ids, "block")
    return list_templates(session)


def archive_template(session: Session, template_id: UUID) -> tuple[BlockTemplate, str | None]:
    """Hidden, and its schedules put nothing on days until it is restored."""
    template, batch_id = _set_archived(session, get_template(session, template_id), archived=True)
    return get_template(session, template.id), batch_id


def unarchive_template(session: Session, template_id: UUID) -> tuple[BlockTemplate, str | None]:
    template, batch_id = _set_archived(session, get_template(session, template_id), archived=False)
    return get_template(session, template.id), batch_id


def delete_template(session: Session, template_id: UUID) -> None:
    """Delete it with its items, schedules and stored days. Refused while another block
    contains it as a child block, or a metric counts time in it."""
    template = get_template(session, template_id)
    parents = parents_of(session, [template.id])[template.id]
    if parents:
        raise ConflictError(
            f"{_names(parents)} {'contains' if len(parents) == 1 else 'contain'} this block. "
            "Remove it there first, or archive it."
        )
    fed = session.scalars(
        select(Metric).where(Metric.block_template_id == template.id).order_by(Metric.id)
    ).all()
    if fed:
        names = ", ".join(f'"{metric.title}"' for metric in fed)
        raise ConflictError(
            f"The metric{'s' if len(fed) > 1 else ''} {names} "
            f"{'count' if len(fed) > 1 else 'counts'} time in this block. "
            "Delete or change the metric first, or archive the block."
        )
    session.delete(template)
    session.commit()


# ---------- Template items ----------


def get_item(session: Session, item_id: UUID) -> BlockTemplateItem:
    item = session.get(BlockTemplateItem, item_id)
    if item is None:
        raise NotFoundError(f"Block item {item_id} not found")
    return item


def add_item(session: Session, template_id: UUID, data: BlockTemplateItemCreate) -> BlockTemplate:
    """Add an item at the end of the template."""
    template = _active_template(session, template_id)
    if data.kind == "block_step":
        assert data.block_step_id is not None
        _active_step(session, data.block_step_id)
    elif data.kind == "child_block":
        assert data.child_block_template_id is not None
        _check_child(session, template, data.child_block_template_id)
    elif data.kind == "task_template":
        assert data.task_template_id is not None
        _check_recurring_task(session, data.task_template_id)
    elif data.kind == "event_series":
        assert data.event_id is not None
        _check_repeating_event(session, data.event_id)
    if data.duration_preset_id is not None:
        _active_preset(session, data.duration_preset_id)
    template.items.append(
        BlockTemplateItem(**data.model_dump(), sort_order=_next_item_position(template))
    )
    session.commit()
    return get_template(session, template_id)


def update_item(session: Session, item_id: UUID, data: BlockTemplateItemUpdate) -> BlockTemplate:
    item = get_item(session, item_id)
    _active_template(session, item.block_template_id)
    changes = data.model_dump(exclude_unset=True)
    if "slot_label" in changes and item.kind not in ("task_slot", "event_slot"):
        raise UnprocessableError("Only task and event slots have a label.")
    if item.kind == "child_block" and (
        changes.get("duration_minutes") is not None or changes.get("duration_preset_id") is not None
    ):
        raise UnprocessableError("A child block's length comes from its own items.")
    if changes.get("duration_preset_id") is not None:
        _active_preset(session, changes["duration_preset_id"])
        changes["duration_minutes"] = None
    elif changes.get("duration_minutes") is not None:
        changes["duration_preset_id"] = None
    for name, value in changes.items():
        setattr(item, name, value)
    session.commit()
    return get_template(session, item.block_template_id)


def delete_item(session: Session, item_id: UUID) -> BlockTemplate:
    """Remove the item from its template. Stored days keep their copy."""
    item = get_item(session, item_id)
    template_id = item.block_template_id
    template = _active_template(session, template_id)
    template.items.remove(item)
    session.commit()
    return get_template(session, template_id)


def reorder_items(session: Session, template_id: UUID, item_ids: list[UUID]) -> BlockTemplate:
    """Set the template's item order in one step. Items not listed follow, in order."""
    template = _active_template(session, template_id)
    if len(set(item_ids)) != len(item_ids):
        raise UnprocessableError("An item can only appear once in the new order.")
    by_id = {item.id: item for item in template.items}
    if missing := [item_id for item_id in item_ids if item_id not in by_id]:
        raise UnprocessableError(f"Item {missing[0]} isn't in this block.")
    listed = [by_id[item_id] for item_id in item_ids]
    others = [item for item in template.items if item.id not in set(item_ids)]
    for position, item in enumerate([*listed, *others]):
        item.sort_order = position
    session.commit()
    return get_template(session, template_id)


def _check_child(session: Session, parent: BlockTemplate, child_id: UUID) -> None:
    """Blocks nest one level: a parent's children have no children of their own."""
    if child_id == parent.id:
        raise UnprocessableError("A block can't contain itself.")
    child = get_template(session, child_id)
    if child.archived_at is not None:
        raise ConflictError(f'"{child.title}" is archived. Restore it first.')
    if is_parent(child):
        raise UnprocessableError(
            f'"{child.title}" contains child blocks itself, and blocks nest only one level.'
        )
    if parents := parents_of(session, [parent.id])[parent.id]:
        raise UnprocessableError(
            f'"{parent.title}" is a child block in {_names(parents)}, so it can\'t contain '
            "child blocks: blocks nest only one level."
        )


def _check_recurring_task(session: Session, task_template_id: UUID) -> None:
    template = session.get(TaskTemplate, task_template_id)
    if template is None:
        raise UnprocessableError(f"Task template {task_template_id} not found")
    if template.rrule is None:
        raise UnprocessableError(f'"{template.title}" doesn\'t repeat. Use a task slot instead.')
    if template.archived_at is not None:
        raise ConflictError(f'"{template.title}" is archived. Restore it first.')


def _check_repeating_event(session: Session, event_id: UUID) -> None:
    event = session.get(Event, event_id)
    if event is None:
        raise UnprocessableError(f"Event {event_id} not found")
    if event.rrule is None:
        raise UnprocessableError(f'"{event.title}" doesn\'t repeat. Use an event slot instead.')
    if event.archived_at is not None or event.cancelled_at is not None:
        raise ConflictError(f'"{event.title}" is cancelled or archived.')


def _next_item_position(template: BlockTemplate) -> int:
    return max((item.sort_order for item in template.items), default=-1) + 1


# ---------- Schedules ----------


def list_schedules(
    session: Session, *, block_template_id: UUID | None = None, include_archived: bool = False
) -> Sequence[BlockSchedule]:
    """Schedules of templates that aren't archived (all of them with include_archived),
    soonest start first."""
    query = (
        select(BlockSchedule)
        .join(BlockTemplate, BlockTemplate.id == BlockSchedule.block_template_id)
        .options(selectinload(BlockSchedule.pauses))
    )
    if block_template_id is not None:
        query = query.where(BlockSchedule.block_template_id == block_template_id)
    if not include_archived:
        query = query.where(
            BlockSchedule.archived_at.is_(None), BlockTemplate.archived_at.is_(None)
        )
    return session.scalars(query.order_by(BlockSchedule.starts_on, BlockSchedule.id)).all()


def get_schedule(session: Session, schedule_id: UUID) -> BlockSchedule:
    schedule = session.get(BlockSchedule, schedule_id)
    if schedule is None:
        raise NotFoundError(f"Block schedule {schedule_id} not found")
    return schedule


def create_schedule(session: Session, data: BlockScheduleCreate) -> BlockSchedule:
    _active_template(session, data.block_template_id)
    schedule = BlockSchedule(
        block_template_id=data.block_template_id,
        starts_on=data.starts_on or clock.today(),
        ends_on=data.ends_on,
        rrule=data.rrule,
        start_time=data.start_time,
        alarm_enabled=data.alarm_enabled,
    )
    try:
        check_schedule(
            schedule.starts_on,
            schedule.ends_on,
            schedule.rrule,
            schedule.start_time,
            data.alarm_enabled,
        )
    except ValueError as error:
        raise UnprocessableError(str(error)) from error
    session.add(schedule)
    return _save(session, schedule)


def update_schedule(
    session: Session, schedule_id: UUID, data: BlockScheduleUpdate
) -> BlockSchedule:
    """Change the schedule's days or time. Removing the rule makes it a one-off on its
    start date (and drops the end date); clearing the start time turns the alarm off."""
    schedule = _active_schedule(session, schedule_id)
    changes = data.model_dump(exclude_unset=True)
    if "rrule" in changes and changes["rrule"] is None:
        changes["ends_on"] = None
    if "start_time" in changes and changes["start_time"] is None:
        changes["alarm_enabled"] = False
    merged = {
        name: changes.get(name, getattr(schedule, name))
        for name in ("starts_on", "ends_on", "rrule", "start_time", "alarm_enabled")
    }
    try:
        check_schedule(**merged)
    except ValueError as error:
        raise UnprocessableError(str(error)) from error
    for name, value in changes.items():
        setattr(schedule, name, value)
    if schedule.rrule is None:
        _end_open_pause(schedule)
    return _save(session, schedule)


def pause_schedule(session: Session, schedule_id: UUID) -> BlockSchedule:
    """Pause a repeating schedule from today. Pausing twice changes nothing."""
    schedule = _active_schedule(session, schedule_id)
    if schedule.rrule is None:
        raise UnprocessableError("Only a repeating block can be paused.")
    if not is_paused(schedule):
        schedule.pauses.append(BlockPause(starts_on=clock.today()))
    return _save(session, schedule)


def resume_schedule(session: Session, schedule_id: UUID) -> BlockSchedule:
    """Resume from today."""
    schedule = _active_schedule(session, schedule_id)
    _end_open_pause(schedule)
    return _save(session, schedule)


def archive_schedule(session: Session, schedule_id: UUID) -> tuple[BlockSchedule, str | None]:
    return _set_archived(session, get_schedule(session, schedule_id), archived=True)


def unarchive_schedule(session: Session, schedule_id: UUID) -> tuple[BlockSchedule, str | None]:
    schedule = get_schedule(session, schedule_id)
    if schedule.archived_at is not None:
        _active_template(session, schedule.block_template_id)
    return _set_archived(session, schedule, archived=False)


def delete_schedule(session: Session, schedule_id: UUID) -> None:
    """Delete the schedule with its pauses and stored days."""
    session.delete(get_schedule(session, schedule_id))
    session.commit()


def is_paused(schedule: BlockSchedule) -> bool:
    return any(pause.ends_on is None for pause in schedule.pauses)


def paused_since(schedule: BlockSchedule) -> date | None:
    return next((pause.starts_on for pause in schedule.pauses if pause.ends_on is None), None)


def schedule_days(schedule: BlockSchedule, first: date, last: date) -> list[date]:
    """The days from first to last the schedule puts its block on, paused days left out."""
    if schedule.rrule is None:
        days = [schedule.starts_on] if first <= schedule.starts_on <= last else []
    else:
        days = rrules.dates_between(
            schedule.rrule, schedule.starts_on, schedule.ends_on, first, last
        )
    return [day for day in days if not schedule.is_paused_on(day)]


def next_on(schedule: BlockSchedule) -> date | None:
    """The first day from today on that the schedule runs, or None."""
    today = clock.today()
    for offset in range(0, _NEXT_ON_HORIZON, 31):
        first = today + timedelta(days=offset)
        if found := schedule_days(schedule, first, first + timedelta(days=30)):
            return found[0]
    return None


def _end_open_pause(schedule: BlockSchedule) -> None:
    for pause in schedule.pauses:
        if pause.ends_on is None:
            pause.ends_on = max(clock.today(), pause.starts_on)


# ---------- Helpers ----------


def _active_template(session: Session, template_id: UUID) -> BlockTemplate:
    template = get_template(session, template_id)
    if template.archived_at is not None:
        raise ConflictError(f'"{template.title}" is archived. Restore it first.')
    return template


def _active_schedule(session: Session, schedule_id: UUID) -> BlockSchedule:
    schedule = get_schedule(session, schedule_id)
    if schedule.archived_at is not None:
        raise ConflictError(f"Block schedule {schedule_id} is archived. Restore it first.")
    _active_template(session, schedule.block_template_id)
    return schedule


def _active_step(session: Session, step_id: UUID) -> BlockStep:
    step = session.get(BlockStep, step_id)
    if step is None:
        raise UnprocessableError(f"Block step {step_id} not found")
    if step.archived_at is not None:
        raise ConflictError(f'"{step.title}" is archived. Restore it first.')
    return step


def _active_preset(session: Session, preset_id: UUID) -> DurationPreset:
    preset = session.get(DurationPreset, preset_id)
    if preset is None:
        raise UnprocessableError(f"Named duration {preset_id} not found")
    if preset.archived_at is not None:
        raise ConflictError(f'"{preset.name}" is archived. Restore it first.')
    return preset


def _templates_where(session: Session, condition: Any) -> list[BlockTemplate]:
    return list(
        session.scalars(
            select(BlockTemplate)
            .where(
                BlockTemplate.id.in_(select(BlockTemplateItem.block_template_id).where(condition))
            )
            .order_by(BlockTemplate.sort_order, BlockTemplate.id)
        ).all()
    )


def _names(templates: Sequence[BlockTemplate]) -> str:
    return ", ".join(f'"{template.title}"' for template in templates)


def _next_position(
    session: Session, model: type[DurationPreset | BlockStep | BlockTemplate]
) -> int:
    last = session.scalar(select(func.max(model.sort_order)))
    return 0 if last is None else last + 1


def _reorder(
    session: Session,
    model: type[DurationPreset | BlockStep | BlockTemplate],
    ids: list[UUID],
    noun: str,
) -> None:
    """Listed rows first, in that order; the rest keep their order after them."""
    if len(set(ids)) != len(ids):
        raise UnprocessableError(f"A {noun} can only appear once in the new order.")
    listed = []
    for row_id in ids:
        row = session.get(model, row_id)
        if row is None:
            raise NotFoundError(f"{noun.capitalize()} {row_id} not found")
        listed.append(row)
    others = session.scalars(
        select(model).where(model.id.not_in(ids)).order_by(model.sort_order, model.id)
    ).all()
    for position, row in enumerate([*listed, *others]):
        row.sort_order = position
    session.commit()


def _set_archived[T: (DurationPreset, BlockStep, BlockTemplate, BlockSchedule)](
    session: Session, entity: T, *, archived: bool
) -> tuple[T, str | None]:
    """Archive or restore, recorded so it can be undone."""
    history = ChangeRecorder(session)
    if archived and entity.archived_at is None:
        history.set(entity, "archived_at", utc_now())
    elif not archived:
        history.set(entity, "archived_at", None)
    session.commit()
    session.refresh(entity)
    return entity, history.batch_id


def _save[T: Base](session: Session, entity: T) -> T:
    session.commit()
    session.refresh(entity)
    return entity
