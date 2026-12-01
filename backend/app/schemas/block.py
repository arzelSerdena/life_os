"""Blocks: named durations, reusable block steps, block templates and their schedules."""

from datetime import date, time
from typing import TYPE_CHECKING, Annotated, Literal, Self
from uuid import UUID

from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    StringConstraints,
    field_validator,
    model_validator,
)

from app import rrules
from app.schemas.common import Notes, Title, UtcDatetime
from app.schemas.event import OccurrenceRead
from app.schemas.task import TaskRead

if TYPE_CHECKING:
    from app.services.block_instances import BlockDay

TemplateItemKind = Literal[
    "block_step", "child_block", "task_slot", "event_slot", "task_template", "event_series"
]
Minutes = Annotated[int, Field(ge=1, le=1440)]
PresetName = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=100)]
SortOrder = Annotated[int, Field(ge=0)]
IdList = Annotated[list[UUID], Field(min_length=1, max_length=500)]


def _reject_null(value: object) -> object:
    if value is None:
        raise ValueError("This field can't be null")
    return value


def _normalize_rule(value: str | None) -> str | None:
    return None if value is None else rrules.normalize(value)


def _one_duration(minutes: int | None, preset_id: UUID | None) -> None:
    if minutes is not None and preset_id is not None:
        raise ValueError("Give a named duration or a number of minutes, not both.")


# ---------- Named durations ----------


class DurationPresetRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    name: str
    minutes: int
    sort_order: int
    archived_at: UtcDatetime | None
    created_at: UtcDatetime
    updated_at: UtcDatetime


class DurationPresetCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: PresetName
    minutes: Minutes


class DurationPresetUpdate(BaseModel):
    """Only the fields sent are changed. Steps and items using it follow the new length."""

    model_config = ConfigDict(extra="forbid")

    name: PresetName | None = None
    minutes: Minutes | None = None
    sort_order: SortOrder | None = None

    _no_nulls = field_validator("name", "minutes", "sort_order", mode="before")(_reject_null)


class DurationPresetChange(BaseModel):
    duration_preset: DurationPresetRead
    batch_id: str | None


# ---------- Block steps ----------


class BlockStepRead(BaseModel):
    id: UUID
    title: str
    notes: str | None
    duration_preset_id: UUID | None
    default_minutes: int | None
    # The length the step brings to a block: its own minutes, else its named duration's.
    minutes: int | None
    duration_label: str | None
    sort_order: int
    # How many block templates use the step; a step in use can't be deleted.
    template_count: int
    archived_at: UtcDatetime | None
    created_at: UtcDatetime
    updated_at: UtcDatetime


class BlockStepCreate(BaseModel):
    """A reusable step. Its length is a named duration or a number of minutes (or neither)."""

    model_config = ConfigDict(extra="forbid")

    title: Title
    notes: Notes | None = None
    duration_preset_id: UUID | None = None
    default_minutes: Minutes | None = None

    @model_validator(mode="after")
    def _one_duration(self) -> Self:
        _one_duration(self.default_minutes, self.duration_preset_id)
        return self


class BlockStepUpdate(BaseModel):
    """Only the fields sent are changed. Setting a named duration clears the minutes, and
    the other way round."""

    model_config = ConfigDict(extra="forbid")

    title: Title | None = None
    notes: Notes | None = None
    duration_preset_id: UUID | None = None
    default_minutes: Minutes | None = None
    sort_order: SortOrder | None = None

    _no_nulls = field_validator("title", "sort_order", mode="before")(_reject_null)

    @model_validator(mode="after")
    def _one_duration(self) -> Self:
        _one_duration(self.default_minutes, self.duration_preset_id)
        return self


class BlockStepChange(BaseModel):
    block_step: BlockStepRead
    batch_id: str | None


# ---------- Block templates ----------


class BlockTemplateRef(BaseModel):
    id: UUID
    title: str


class BlockTemplateItemRead(BaseModel):
    id: UUID
    block_template_id: UUID
    kind: TemplateItemKind
    block_step_id: UUID | None
    child_block_template_id: UUID | None
    task_template_id: UUID | None
    event_id: UUID | None
    slot_label: str | None
    duration_preset_id: UUID | None
    duration_minutes: int | None
    sort_order: int
    # What the item shows: the step's, child block's, recurring task's or event's title,
    # or the slot's label.
    title: str
    # The resolved length: this item's minutes, its named duration, then the step's own
    # minutes or named duration. A child block's is the total of its items.
    minutes: int | None
    duration_label: str | None
    # A repeating event keeps its own times; the block anchors around them.
    fixed_start_time: time | None = None
    fixed_end_time: time | None = None
    # The step or child block it points at is archived.
    target_archived: bool = False
    # A child block's own items, one level only.
    children: list[BlockTemplateItemRead] = []


class BlockTemplateItemCreate(BaseModel):
    """One item added at the end of a template. `kind` says which target id it needs:
    block_step_id, child_block_template_id, task_template_id (a recurring task) or event_id
    (a repeating event); a task or event slot takes none, only an optional label."""

    model_config = ConfigDict(extra="forbid")

    kind: TemplateItemKind
    block_step_id: UUID | None = None
    child_block_template_id: UUID | None = None
    task_template_id: UUID | None = None
    event_id: UUID | None = None
    slot_label: Title | None = None
    duration_preset_id: UUID | None = None
    duration_minutes: Minutes | None = None

    @model_validator(mode="after")
    def _target_matches_kind(self) -> Self:
        targets = {
            "block_step": self.block_step_id,
            "child_block": self.child_block_template_id,
            "task_template": self.task_template_id,
            "event_series": self.event_id,
        }
        for kind, value in targets.items():
            if kind == self.kind and value is None:
                raise ValueError(f"A {self.kind.replace('_', ' ')} item needs its target id.")
            if kind != self.kind and value is not None:
                raise ValueError(f"A {self.kind.replace('_', ' ')} item can't have that id.")
        if self.slot_label is not None and self.kind not in ("task_slot", "event_slot"):
            raise ValueError("Only task and event slots have a label.")
        if self.kind == "child_block" and (
            self.duration_minutes is not None or self.duration_preset_id is not None
        ):
            raise ValueError("A child block's length comes from its own items.")
        _one_duration(self.duration_minutes, self.duration_preset_id)
        return self


class BlockTemplateItemUpdate(BaseModel):
    """Only the fields sent are changed. Setting a named duration clears the minutes, and
    the other way round; sending both as null goes back to the step's own length."""

    model_config = ConfigDict(extra="forbid")

    slot_label: Title | None = None
    duration_preset_id: UUID | None = None
    duration_minutes: Minutes | None = None

    @model_validator(mode="after")
    def _one_duration(self) -> Self:
        _one_duration(self.duration_minutes, self.duration_preset_id)
        return self


class BlockTemplateItemReorder(BaseModel):
    model_config = ConfigDict(extra="forbid")

    item_ids: IdList


class BlockScheduleRead(BaseModel):
    id: UUID
    block_template_id: UUID
    block_template_title: str
    starts_on: date
    ends_on: date | None
    rrule: str | None
    start_time: time | None
    # Derived from the template's total length; none without a start time, or when the
    # block would run past midnight.
    end_time: time | None
    alarm_enabled: bool
    is_paused: bool
    paused_since: date | None
    # The next day it runs, from today on, paused days left out.
    next_on: date | None
    archived_at: UtcDatetime | None
    created_at: UtcDatetime
    updated_at: UtcDatetime


class BlockTemplateRead(BaseModel):
    id: UUID
    title: str
    sort_order: int
    archived_at: UtcDatetime | None
    created_at: UtcDatetime
    updated_at: UtcDatetime
    items: list[BlockTemplateItemRead]
    total_minutes: int
    # It contains child blocks, so it can't be a child itself.
    is_parent: bool
    # Templates that contain it as a child block, so it can't contain child blocks.
    used_in: list[BlockTemplateRef]
    schedules: list[BlockScheduleRead]


class BlockTemplateCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    title: Title


class BlockTemplateUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    title: Title | None = None
    sort_order: SortOrder | None = None

    _no_nulls = field_validator("title", "sort_order", mode="before")(_reject_null)


class BlockTemplateChange(BaseModel):
    block_template: BlockTemplateRead
    batch_id: str | None


class Reorder(BaseModel):
    """The new order. Items not listed keep their order, after these."""

    model_config = ConfigDict(extra="forbid")

    ids: IdList


# ---------- Schedules ----------


class BlockScheduleCreate(BaseModel):
    """Put a template on days: once on starts_on (default: today) without a rule, or by a
    repeat rule from starts_on until ends_on. The alarm needs a start time."""

    model_config = ConfigDict(extra="forbid")

    block_template_id: UUID
    starts_on: date | None = None
    ends_on: date | None = None
    rrule: str | None = None
    start_time: time | None = None
    alarm_enabled: bool = False

    _rule = field_validator("rrule")(_normalize_rule)

    @model_validator(mode="after")
    def _consistent(self) -> Self:
        check_schedule(
            self.starts_on, self.ends_on, self.rrule, self.start_time, self.alarm_enabled
        )
        return self


class BlockScheduleUpdate(BaseModel):
    """Only the fields sent are changed. Clearing the start time turns the alarm off."""

    model_config = ConfigDict(extra="forbid")

    starts_on: date | None = None
    ends_on: date | None = None
    rrule: str | None = None
    start_time: time | None = None
    alarm_enabled: bool | None = None

    _rule = field_validator("rrule")(_normalize_rule)
    _no_nulls = field_validator("starts_on", "alarm_enabled", mode="before")(_reject_null)


class BlockScheduleChange(BaseModel):
    block_schedule: BlockScheduleRead
    batch_id: str | None


def check_schedule(
    starts_on: date | None,
    ends_on: date | None,
    rrule: str | None,
    start_time: time | None,
    alarm_enabled: bool,
) -> None:
    """The rules a schedule's fields follow together. Raises ValueError."""
    if ends_on is not None and rrule is None:
        raise ValueError("Only a repeating block has an end date.")
    if ends_on is not None and starts_on is not None and ends_on < starts_on:
        raise ValueError("The end date can't be before the start date.")
    if alarm_enabled and start_time is None:
        raise ValueError("The alarm needs a start time.")


# ---------- A block's days ----------

DayItemKind = Literal["block_step", "task", "event", "task_slot", "event_slot"]
ItemStatus = Literal["todo", "done", "skipped"]


class BlockDayItemRead(BaseModel):
    """One entry of a block's day. `position` addresses it in the day's endpoints."""

    position: int
    # The stored row, once the day is stored; none while it still follows the template.
    id: UUID | None
    template_item_id: UUID | None
    # The child block it came from, for a group header.
    group: str | None
    # A slot filled with a task or event keeps its slot kind; `task` or `event` is set.
    kind: DayItemKind
    title: str
    minutes: int | None
    duration_label: str | None
    # One after another from the block's start; an event keeps its own times (fixed_time).
    start_time: time | None
    end_time: time | None
    fixed_time: bool
    # A task's status follows the task: done, skipped (cancelled) or to-do.
    status: ItemStatus
    task: TaskRead | None
    event: OccurrenceRead | None
    # Rollover moved its task to a later day; shown dimmed.
    rolled_out: bool
    # Time the block timer spent on it.
    actual_seconds: int


class BlockDayRead(BaseModel):
    """A block on one day, expanded from its schedule. Its start is the day's shifted
    time, else the schedule's; its span covers any fixed-time events in it."""

    schedule_id: UUID
    block_template_id: UUID
    title: str
    day: date
    # Stored once something about the day changed.
    instance_id: UUID | None
    start_time: time | None
    end_time: time | None
    # The schedule's own start, and this day's shifted one (none when not shifted).
    schedule_start_time: time | None
    start_time_override: time | None
    total_minutes: int
    is_cancelled: bool
    is_repeating: bool
    alarm_enabled: bool
    # Steps and tasks checked off, of those that can be.
    done: int
    total: int
    items: list[BlockDayItemRead]

    @classmethod
    def from_block_day(cls, block_day: BlockDay) -> Self:
        items = [
            BlockDayItemRead(
                position=item.position,
                id=item.id,
                template_item_id=item.template_item_id,
                group=item.group,
                kind=item.kind,  # type: ignore[arg-type]
                title=item.title,
                minutes=item.minutes,
                duration_label=item.duration_label,
                start_time=item.start_time,
                end_time=item.end_time,
                fixed_time=item.fixed_time,
                status=item.status,  # type: ignore[arg-type]
                task=TaskRead.model_validate(item.task) if item.task is not None else None,
                event=OccurrenceRead.from_occurrence(item.event) if item.event else None,
                rolled_out=item.rolled_out,
                actual_seconds=item.actual_seconds,
            )
            for item in block_day.items
        ]
        checkable = [
            item
            for item in block_day.items
            if not item.rolled_out and (item.kind == "block_step" or item.task is not None)
        ]
        return cls(
            schedule_id=block_day.schedule.id,
            block_template_id=block_day.template.id,
            title=block_day.template.title,
            day=block_day.day,
            instance_id=block_day.instance.id if block_day.instance else None,
            start_time=block_day.start_time,
            end_time=block_day.end_time,
            schedule_start_time=block_day.schedule.start_time,
            start_time_override=(
                block_day.instance.start_time_override if block_day.instance else None
            ),
            total_minutes=block_day.total_minutes,
            is_cancelled=block_day.is_cancelled,
            is_repeating=block_day.schedule.rrule is not None,
            alarm_enabled=block_day.schedule.alarm_enabled,
            done=sum(1 for item in checkable if item.status == "done"),
            total=len(checkable),
            items=items,
        )


class BlockDayChange(BaseModel):
    block_day: BlockDayRead
    batch_id: str | None


class BlockDayMove(BaseModel):
    """The block day after its open tasks moved to today, and how many moved."""

    block_day: BlockDayRead
    moved: int


class BlockDayUpdate(BaseModel):
    """Shift the block within its day (null goes back to the schedule's time), or cancel
    and restore this day."""

    model_config = ConfigDict(extra="forbid")

    start_time: time | None = None
    is_cancelled: bool | None = None

    _no_nulls = field_validator("is_cancelled", mode="before")(_reject_null)


class BlockAttach(BaseModel):
    """Put a task, or an event occurrence, in the block's day: in the empty slot at
    `position`, or at the end. Already in another block's day: 409, unless `move`."""

    model_config = ConfigDict(extra="forbid")

    task_id: UUID | None = None
    event_id: UUID | None = None
    # The occurrence's original date (default: the block's day).
    event_occurrence_date: date | None = None
    position: Annotated[int, Field(ge=0)] | None = None
    move: bool = False

    @model_validator(mode="after")
    def _one_target(self) -> Self:
        if (self.task_id is None) == (self.event_id is None):
            raise ValueError("Give a task or an event.")
        if self.event_occurrence_date is not None and self.event_id is None:
            raise ValueError("Only an event has an occurrence date.")
        return self


class BlockDayItemUpdate(BaseModel):
    """Check an item off, and/or add the seconds a timer spent on it (recorded first)."""

    model_config = ConfigDict(extra="forbid")

    status: ItemStatus | None = None
    add_seconds: Annotated[int, Field(ge=1, le=86_400)] | None = None

    _no_nulls = field_validator("status", "add_seconds", mode="before")(_reject_null)

    @model_validator(mode="after")
    def _something(self) -> Self:
        if self.status is None and self.add_seconds is None:
            raise ValueError("Give a status or seconds to add.")
        return self


class BlockHomeRef(BaseModel):
    """The block's day an item is already in."""

    schedule_id: UUID
    day: date
    title: str


class EligibleTaskRead(BaseModel):
    task: TaskRead
    current_block: BlockHomeRef | None


class EligibleEventRead(BaseModel):
    event: OccurrenceRead
    current_block: BlockHomeRef | None


class EligibleRead(BaseModel):
    """What a block on `day` can take: open tasks that are unscheduled or on that day
    (the day's first), and the event occurrences covering it."""

    day: date
    tasks: list[EligibleTaskRead]
    events: list[EligibleEventRead]
