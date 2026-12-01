import datetime as dt
from typing import Annotated, Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, StringConstraints, field_validator

from app.schemas.common import Notes, Title, UtcDatetime

Aggregation = Literal["sum", "average", "latest", "count"]
Format = Literal["number", "currency", "percent", "duration"]
Source = Literal["manual", "routine_step", "routine", "block_time", "task_count", "event_time"]
Direction = Literal["higher", "lower"]
TargetKind = Literal["reach_by", "per_period"]
Period = Literal["day", "week", "month", "quarter", "year"]
TargetStateName = Literal["upcoming", "in_progress", "met", "missed", "paused", "ended"]
PeriodStatus = Literal["in_progress", "met", "missed"]
Unit = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=20)]
EntryNote = Annotated[str, StringConstraints(max_length=500)]
Value = Annotated[float, Field(allow_inf_nan=False)]


def _reject_null(value: object) -> object:
    if value is None:
        raise ValueError("This field can't be null")
    return value


class PeriodRead(BaseModel):
    start: dt.date
    end: dt.date
    value: float | None
    status: PeriodStatus


class TargetRead(BaseModel):
    """A target and how it's going, calculated from the entries."""

    id: UUID
    metric_id: UUID
    kind: TargetKind
    target_value: float
    target_max: float | None
    start_value: float | None
    period: Period | None
    start_date: dt.date
    end_date: dt.date | None
    paused_on: dt.date | None
    state: TargetStateName
    value: float | None
    current_period: PeriodRead | None
    recent_periods: list[PeriodRead]
    met_periods: int
    missed_periods: int


class MetricRead(BaseModel):
    """Values are raw numbers; the screen formats them by format and unit. A duration is
    in minutes, a percent from 0 to 100, and a currency's unit is its ISO 4217 code."""

    id: UUID
    life_area_id: UUID
    project_id: UUID | None
    title: str
    notes: str | None
    format: Format
    unit: str | None
    source: Source
    routine_step_id: UUID | None
    routine_id: UUID | None
    block_template_id: UUID | None
    aggregation: Aggregation
    direction: Direction
    show_in_log_today: bool
    sort_order: int
    archived_at: UtcDatetime | None
    created_at: UtcDatetime
    updated_at: UtcDatetime
    targets: list[TargetRead]


class MetricCreate(BaseModel):
    """A metric in a life area.

    unit depends on format: an optional suffix for a number ("km"), an ISO 4217 code for
    currency (default PHP), and none for percent or duration.

    Any source but 'manual' derives its entries instead of taking typed ones, and its
    format and unit follow from the source and aggregation ('count' is always days with
    a value):
    - 'routine_step' (needs routine_step_id) and 'routine' (needs routine_id) count days
      done ('sum') or a completion rate ('average'); the owners may differ.
    - 'block_time' is minutes spent in the block block_template_id, or in every block
      when it is left out.
    - 'task_count' counts tasks completed in the metric's owner; 'event_time' is minutes
      of timed events in it.

    current_value (manual only) logs the first entry, dated today. show_in_log_today
    lists a manual metric in Home's Log today even without a per-day or per-week target.
    """

    model_config = ConfigDict(extra="forbid")

    title: Title
    notes: Notes | None = None
    format: Format = "number"
    unit: Unit | None = None
    aggregation: Aggregation
    direction: Direction = "higher"
    source: Source = "manual"
    routine_step_id: UUID | None = None
    routine_id: UUID | None = None
    block_template_id: UUID | None = None
    show_in_log_today: bool = False
    current_value: Value | None = None
    life_area_id: UUID | None = None
    project_id: UUID | None = None


class MetricUpdate(BaseModel):
    """Changing format without a unit resets the unit to the new format's default.

    Stored values are converted only with convert_values, and only between units that
    convert (km and mi, kg and lb, g and kg, ml and L, m and km): every entry and target
    value is multiplied by the factor in the same transaction.

    The source can change, with the fields it needs (routine_step_id, routine_id,
    block_template_id); typed entries are kept while a derived source is in use and come
    back when it switches back to 'manual'.
    """

    model_config = ConfigDict(extra="forbid")

    title: Title | None = None
    notes: Notes | None = None
    format: Format | None = None
    unit: Unit | None = None
    aggregation: Aggregation | None = None
    direction: Direction | None = None
    source: Source | None = None
    routine_step_id: UUID | None = None
    routine_id: UUID | None = None
    block_template_id: UUID | None = None
    show_in_log_today: bool | None = None
    convert_values: bool = False
    sort_order: Annotated[int, Field(ge=0)] | None = None

    _no_nulls = field_validator(
        "title",
        "format",
        "aggregation",
        "direction",
        "source",
        "show_in_log_today",
        "sort_order",
        mode="before",
    )(_reject_null)


class MetricMove(BaseModel):
    """The metric's new owner: a project, or a life area."""

    model_config = ConfigDict(extra="forbid")

    life_area_id: UUID | None = None
    project_id: UUID | None = None


class MetricChange(BaseModel):
    metric: MetricRead
    batch_id: str | None


class EntryRead(BaseModel):
    """A routine-step metric's entries are derived from the step's days: they have no
    id, note or timestamps, and can't be changed."""

    model_config = ConfigDict(from_attributes=True)

    id: UUID | None
    metric_id: UUID
    date: dt.date
    value: float
    note: str | None
    created_at: UtcDatetime | None
    updated_at: UtcDatetime | None


class EntryChange(BaseModel):
    """The logged entry, and the batch to pass to undo (which removes it)."""

    entry: EntryRead
    batch_id: str | None


class EntryCreate(BaseModel):
    """A value for a day up to today (default: today)."""

    model_config = ConfigDict(extra="forbid")

    value: Value
    date: dt.date | None = None
    note: EntryNote | None = None


class EntryUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    value: Value | None = None
    date: dt.date | None = None
    note: EntryNote | None = None

    _no_nulls = field_validator("value", "date", mode="before")(_reject_null)


class TargetCreate(BaseModel):
    """'reach_by' needs end_date (the deadline) and may take start_value, the baseline
    progress is measured from. 'per_period' needs period; without end_date it is
    ongoing. target_max makes a range: met between target_value and target_max.
    start_date defaults to today."""

    model_config = ConfigDict(extra="forbid")

    kind: TargetKind
    target_value: Value
    target_max: Value | None = None
    start_value: Value | None = None
    period: Period | None = None
    start_date: dt.date | None = None
    end_date: dt.date | None = None


class TargetReplace(BaseModel):
    """Change a target: the current one ends yesterday and a new one starts today, so its
    history stays. Fields left out keep the current values."""

    model_config = ConfigDict(extra="forbid")

    target_value: Value | None = None
    target_max: Value | None = None
    start_value: Value | None = None
    period: Period | None = None
    end_date: dt.date | None = None

    _no_nulls = field_validator("target_value", "period", mode="before")(_reject_null)
