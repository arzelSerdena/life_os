from datetime import date, datetime
from typing import TYPE_CHECKING
from uuid import UUID

from sqlalchemy import (
    Boolean,
    CheckConstraint,
    Date,
    DateTime,
    Float,
    ForeignKey,
    Index,
    Text,
    false,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.models.base import Base, BaseMixin, SoftDeleteMixin
from app.models.ownership import project_owner_keys
from app.models.routine import Routine, RoutineStep

if TYPE_CHECKING:
    from app.models.block import BlockTemplate

# What unit means depends on format: a free-text suffix for a number ("km"), an ISO 4217
# code for currency, and nothing for percent or duration (stored in minutes).
UNIT_FOR_FORMAT = (
    "(format = 'number' AND (unit IS NULL OR length(unit) BETWEEN 1 AND 20))"
    " OR (format = 'currency' AND unit IS NOT NULL AND unit ~ '^[A-Z]{3}$')"
    " OR (format IN ('percent', 'duration') AND unit IS NULL)"
)
SOURCES = ("manual", "routine_step", "routine", "block_time", "task_count", "event_time")
AGGREGATIONS = ("sum", "average", "latest", "count")
PERIODS = ("day", "week", "month", "quarter", "year")
# A derived metric's format and unit follow from its source and aggregation: a count is
# days with something; routine sources count days done (sum) or a completion rate
# (average); block and event time are durations; task counts are tasks.
DERIVED_DISPLAY = (
    "source = 'manual'"
    " OR (aggregation = 'count' AND format = 'number' AND unit = 'days')"
    " OR (source IN ('routine_step', 'routine') AND ("
    "(aggregation = 'sum' AND format = 'number' AND unit = 'days')"
    " OR (aggregation = 'average' AND format = 'percent')))"
    " OR (source IN ('block_time', 'event_time') AND aggregation <> 'count'"
    " AND format = 'duration')"
    " OR (source = 'task_count' AND aggregation <> 'count' AND format = 'number'"
    " AND unit = 'tasks')"
)


def _values(column: str, values: tuple[str, ...]) -> str:
    return f"{column} IN ({', '.join(f"'{value}'" for value in values)})"


class Metric(SoftDeleteMixin, BaseMixin, Base):
    """Something measured over time, owned by a life area.

    aggregation says how a period's entries combine ('sum' for distance, 'average' for
    sleep, 'latest' for body weight, 'count' for how many entries have a value);
    direction says whether higher or lower is better. format and unit say how values
    are shown; the screen formats them.

    source 'manual' takes typed entries. Every other source derives its entries on read
    and stores none: 'routine_step' and 'routine' from routine logs, 'block_time' from
    time spent in blocks (one block, or every block), 'task_count' from tasks completed
    and 'event_time' from time in events, both within the metric's owner. The source
    can change later; typed entries are kept while a derived source is in use.
    """

    __tablename__ = "metrics"
    __table_args__ = (
        CheckConstraint("length(title) BETWEEN 1 AND 200", name="title_length"),
        CheckConstraint("notes IS NULL OR length(notes) <= 50000", name="notes_length"),
        CheckConstraint(
            "format IN ('number', 'currency', 'percent', 'duration')", name="format_values"
        ),
        CheckConstraint(UNIT_FOR_FORMAT, name="unit_for_format"),
        CheckConstraint(_values("aggregation", AGGREGATIONS), name="aggregation_values"),
        CheckConstraint("direction IN ('higher', 'lower')", name="direction_values"),
        CheckConstraint(_values("source", SOURCES), name="source_values"),
        CheckConstraint(
            "(source = 'routine_step') = (routine_step_id IS NOT NULL)", name="step_for_source"
        ),
        CheckConstraint(
            "(source = 'routine') = (routine_id IS NOT NULL)", name="routine_for_source"
        ),
        CheckConstraint(
            "source = 'block_time' OR block_template_id IS NULL", name="block_for_source"
        ),
        CheckConstraint(DERIVED_DISPLAY, name="derived_display"),
        *project_owner_keys("metrics"),
        Index("idx_metrics_life_area", "life_area_id"),
        Index("idx_metrics_project", "project_id", "life_area_id"),
        Index("idx_metrics_routine_step", "routine_step_id"),
        Index("idx_metrics_routine", "routine_id"),
        Index("idx_metrics_block_template", "block_template_id"),
    )

    life_area_id: Mapped[UUID] = mapped_column(ForeignKey("life_areas.id"))
    project_id: Mapped[UUID | None]
    title: Mapped[str] = mapped_column(Text)
    notes: Mapped[str | None] = mapped_column(Text)
    format: Mapped[str] = mapped_column(Text, default="number", server_default="number")
    unit: Mapped[str | None] = mapped_column(Text)
    source: Mapped[str] = mapped_column(Text, default="manual", server_default="manual")
    # Deleting a step, routine or block is refused while a metric uses it.
    routine_step_id: Mapped[UUID | None] = mapped_column(ForeignKey("routine_steps.id"))
    routine_id: Mapped[UUID | None] = mapped_column(ForeignKey("routines.id"))
    # NULL on a block_time metric: time in every block.
    block_template_id: Mapped[UUID | None] = mapped_column(ForeignKey("block_templates.id"))
    aggregation: Mapped[str] = mapped_column(Text)
    direction: Mapped[str] = mapped_column(Text, default="higher", server_default="higher")
    # Listed in Home's Log today even without a per-day or per-week target.
    show_in_log_today: Mapped[bool] = mapped_column(Boolean, default=False, server_default=false())
    sort_order: Mapped[int] = mapped_column(default=0, server_default="0")
    archived_at: Mapped[datetime | None] = mapped_column(DateTime)

    routine_step: Mapped[RoutineStep | None] = relationship()
    routine: Mapped[Routine | None] = relationship()
    block_template: Mapped[BlockTemplate | None] = relationship()
    entries: Mapped[list[MetricEntry]] = relationship(
        order_by="(MetricEntry.date, MetricEntry.id)",
        cascade="all, delete-orphan",
        passive_deletes=True,
    )
    targets: Mapped[list[MetricTarget]] = relationship(
        order_by="(MetricTarget.start_date, MetricTarget.id)",
        cascade="all, delete-orphan",
        passive_deletes=True,
    )


class MetricEntry(BaseMixin, Base):
    """One logged value. Several per day are allowed."""

    __tablename__ = "metric_entries"
    __table_args__ = (
        CheckConstraint("note IS NULL OR length(note) <= 500", name="note_length"),
        Index("idx_metric_entries_metric_date", "metric_id", "date"),
    )

    metric_id: Mapped[UUID] = mapped_column(ForeignKey("metrics.id", ondelete="CASCADE"))
    date: Mapped[date] = mapped_column(Date)
    value: Mapped[float] = mapped_column(Float)
    note: Mapped[str | None] = mapped_column(Text)


class MetricTarget(BaseMixin, Base):
    """What a metric aims for.

    'reach_by': reach target_value by end_date ("70 kg by June 1"), from start_value when
    one is given (the baseline progress is measured from).
    'per_period': reach target_value every day, week, month, quarter or year ("20 km per
    week"); end_date NULL means ongoing.
    target_max makes it a range: met while the value is between target_value and
    target_max, whatever the direction. paused_on stops the target from that day on: no
    period from then is judged until it is resumed. Met or missed is calculated, never
    stored.
    """

    __tablename__ = "metric_targets"
    __table_args__ = (
        CheckConstraint("kind IN ('reach_by', 'per_period')", name="kind_values"),
        CheckConstraint(_values("period", PERIODS), name="period_values"),
        CheckConstraint("end_date IS NULL OR end_date >= start_date", name="ends_after_start"),
        CheckConstraint("(kind = 'per_period') = (period IS NOT NULL)", name="period_for_kind"),
        CheckConstraint("kind <> 'reach_by' OR end_date IS NOT NULL", name="deadline_for_kind"),
        CheckConstraint("target_max IS NULL OR target_max >= target_value", name="range_in_order"),
        CheckConstraint("kind = 'reach_by' OR start_value IS NULL", name="start_value_for_kind"),
        CheckConstraint("paused_on IS NULL OR paused_on >= start_date", name="paused_after_start"),
        Index("idx_metric_targets_metric", "metric_id"),
    )

    metric_id: Mapped[UUID] = mapped_column(ForeignKey("metrics.id", ondelete="CASCADE"))
    kind: Mapped[str] = mapped_column(Text)
    target_value: Mapped[float] = mapped_column(Float)
    target_max: Mapped[float | None] = mapped_column(Float)
    start_value: Mapped[float | None] = mapped_column(Float)
    period: Mapped[str | None] = mapped_column(Text)
    start_date: Mapped[date] = mapped_column(Date)
    end_date: Mapped[date | None] = mapped_column(Date)
    paused_on: Mapped[date | None] = mapped_column(Date)
