"""Blocks: named durations, reusable block steps, block templates and their schedules."""

from datetime import date, time
from typing import Annotated, Literal, Self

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

TemplateItemKind = Literal[
    "block_step", "child_block", "task_slot", "event_slot", "task_template", "event_series"
]
Minutes = Annotated[int, Field(ge=1, le=1440)]
PresetName = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=100)]
SortOrder = Annotated[int, Field(ge=0)]
IdList = Annotated[list[int], Field(min_length=1, max_length=500)]


def _reject_null(value: object) -> object:
    if value is None:
        raise ValueError("This field can't be null")
    return value


def _normalize_rule(value: str | None) -> str | None:
    return None if value is None else rrules.normalize(value)


def _one_duration(minutes: int | None, preset_id: int | None) -> None:
    if minutes is not None and preset_id is not None:
        raise ValueError("Give a named duration or a number of minutes, not both.")


# ---------- Named durations ----------


class DurationPresetRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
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
    id: int
    title: str
    notes: str | None
    duration_preset_id: int | None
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
    duration_preset_id: int | None = None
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
    duration_preset_id: int | None = None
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
    id: int
    title: str


class BlockTemplateItemRead(BaseModel):
    id: int
    block_template_id: int
    kind: TemplateItemKind
    block_step_id: int | None
    child_block_template_id: int | None
    task_template_id: int | None
    event_id: int | None
    slot_label: str | None
    duration_preset_id: int | None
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
    block_step_id: int | None = None
    child_block_template_id: int | None = None
    task_template_id: int | None = None
    event_id: int | None = None
    slot_label: Title | None = None
    duration_preset_id: int | None = None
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
    duration_preset_id: int | None = None
    duration_minutes: Minutes | None = None

    @model_validator(mode="after")
    def _one_duration(self) -> Self:
        _one_duration(self.duration_minutes, self.duration_preset_id)
        return self


class BlockTemplateItemReorder(BaseModel):
    model_config = ConfigDict(extra="forbid")

    item_ids: IdList


class BlockScheduleRead(BaseModel):
    id: int
    block_template_id: int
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
    id: int
    title: str
    notes: str | None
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
    notes: Notes | None = None


class BlockTemplateUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    title: Title | None = None
    notes: Notes | None = None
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

    block_template_id: int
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
