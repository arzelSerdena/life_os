"""Blocks: reusable, time-boxed execution containers with no owner and no metrics.

A block template is a list of items: reusable block steps, child blocks (one level only),
task and event slots, and bindings to a recurring task or a repeating event. Schedules put
a template on days; instances are the days that have been touched, so history never changes
when the template is edited later.
"""

from datetime import date, datetime, time

from sqlalchemy import (
    Boolean,
    CheckConstraint,
    Date,
    DateTime,
    ForeignKey,
    Index,
    Text,
    Time,
    false,
    text,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.models.base import AUTOINCREMENT, Base, BaseMixin

TEMPLATE_ITEM_KINDS = (
    "block_step",
    "child_block",
    "task_slot",
    "event_slot",
    "task_template",
    "event_series",
)
INSTANCE_ITEM_KINDS = ("block_step", "task", "event", "task_slot", "event_slot")
INSTANCE_STATUSES = ("todo", "in_progress", "done", "skipped")
ITEM_STATUSES = ("todo", "done", "skipped")

# A minute count stored anywhere in blocks: at least a minute, at most a day.
MINUTES_RANGE = "BETWEEN 1 AND 1440"


def _values(column: str, values: tuple[str, ...]) -> str:
    return f"{column} IN (" + ", ".join(f"'{value}'" for value in values) + ")"


def _target(kind: str, column: str | None) -> str:
    """kind = '<kind>' needs exactly its own target column; the others stay empty."""
    targets = ("block_step_id", "child_block_template_id", "task_template_id", "event_id")
    parts = [f"{name} IS NOT NULL" if name == column else f"{name} IS NULL" for name in targets]
    return f"(kind = '{kind}' AND " + " AND ".join(parts) + ")"


class DurationPreset(BaseMixin, Base):
    """A named length of time, such as "Deep focus · 50m", shared by steps and items."""

    __tablename__ = "duration_presets"
    __table_args__ = (
        CheckConstraint("length(name) BETWEEN 1 AND 100", name="name_length"),
        CheckConstraint(f"minutes {MINUTES_RANGE}", name="minutes_range"),
        AUTOINCREMENT,
    )

    name: Mapped[str] = mapped_column(Text)
    minutes: Mapped[int]
    sort_order: Mapped[int] = mapped_column(default=0, server_default="0")
    archived_at: Mapped[datetime | None] = mapped_column(DateTime)


class BlockStep(BaseMixin, Base):
    """A reusable step, such as "Recall · 5m". Templates link to it, so edits show everywhere."""

    __tablename__ = "block_steps"
    __table_args__ = (
        CheckConstraint("length(title) BETWEEN 1 AND 200", name="title_length"),
        CheckConstraint("notes IS NULL OR length(notes) <= 50000", name="notes_length"),
        CheckConstraint(
            f"default_minutes IS NULL OR default_minutes {MINUTES_RANGE}",
            name="default_minutes_range",
        ),
        Index("idx_block_steps_preset", "duration_preset_id"),
        AUTOINCREMENT,
    )

    title: Mapped[str] = mapped_column(Text)
    notes: Mapped[str | None] = mapped_column(Text)
    duration_preset_id: Mapped[int | None] = mapped_column(
        ForeignKey("duration_presets.id", ondelete="SET NULL")
    )
    default_minutes: Mapped[int | None]
    sort_order: Mapped[int] = mapped_column(default=0, server_default="0")
    archived_at: Mapped[datetime | None] = mapped_column(DateTime)

    duration_preset: Mapped[DurationPreset | None] = relationship()


class BlockTemplate(BaseMixin, Base):
    """A reusable block. Has no life area, no project and no metrics."""

    __tablename__ = "block_templates"
    __table_args__ = (
        CheckConstraint("length(title) BETWEEN 1 AND 200", name="title_length"),
        CheckConstraint("notes IS NULL OR length(notes) <= 50000", name="notes_length"),
        AUTOINCREMENT,
    )

    title: Mapped[str] = mapped_column(Text)
    notes: Mapped[str | None] = mapped_column(Text)
    sort_order: Mapped[int] = mapped_column(default=0, server_default="0")
    archived_at: Mapped[datetime | None] = mapped_column(DateTime)

    items: Mapped[list[BlockTemplateItem]] = relationship(
        back_populates="block_template",
        foreign_keys="BlockTemplateItem.block_template_id",
        order_by="(BlockTemplateItem.sort_order, BlockTemplateItem.id)",
        cascade="all, delete-orphan",
        passive_deletes=True,
    )
    schedules: Mapped[list[BlockSchedule]] = relationship(
        back_populates="block_template",
        order_by="(BlockSchedule.starts_on, BlockSchedule.id)",
        cascade="all, delete-orphan",
        passive_deletes=True,
    )


class BlockTemplateItem(BaseMixin, Base):
    """One entry in a block template. `kind` says which target column it uses:

    - block_step: a reusable step (live link; duration can be overridden here)
    - child_block: another template, shown inline; one level only, no grandchildren
    - task_slot / event_slot: an empty place filled with a task or event per day
    - task_template: a recurring task, slotted in on the days it has an occurrence
    - event_series: a repeating event, slotted in on the days it occurs

    A child block's length comes from its own items, so it takes no duration here.
    """

    __tablename__ = "block_template_items"
    __table_args__ = (
        CheckConstraint(_values("kind", TEMPLATE_ITEM_KINDS), name="kind_values"),
        CheckConstraint(
            " OR ".join(
                [
                    _target("block_step", "block_step_id"),
                    _target("child_block", "child_block_template_id"),
                    _target("task_slot", None),
                    _target("event_slot", None),
                    _target("task_template", "task_template_id"),
                    _target("event_series", "event_id"),
                ]
            ),
            name="target_matches_kind",
        ),
        CheckConstraint(
            "child_block_template_id IS NULL OR child_block_template_id <> block_template_id",
            name="no_self_child",
        ),
        CheckConstraint(
            f"duration_minutes IS NULL OR duration_minutes {MINUTES_RANGE}",
            name="duration_minutes_range",
        ),
        CheckConstraint(
            "kind <> 'child_block' OR (duration_minutes IS NULL AND duration_preset_id IS NULL)",
            name="child_block_has_no_duration",
        ),
        CheckConstraint(
            "slot_label IS NULL OR length(slot_label) BETWEEN 1 AND 200", name="slot_label_length"
        ),
        Index("idx_block_template_items_template", "block_template_id"),
        Index("idx_block_template_items_step", "block_step_id"),
        Index("idx_block_template_items_child", "child_block_template_id"),
        Index("idx_block_template_items_task_template", "task_template_id"),
        Index("idx_block_template_items_event", "event_id"),
        Index("idx_block_template_items_preset", "duration_preset_id"),
        AUTOINCREMENT,
    )

    block_template_id: Mapped[int] = mapped_column(
        ForeignKey("block_templates.id", ondelete="CASCADE")
    )
    kind: Mapped[str] = mapped_column(Text)
    # No ON DELETE: the service refuses to delete a step or child template still in use.
    block_step_id: Mapped[int | None] = mapped_column(ForeignKey("block_steps.id"))
    child_block_template_id: Mapped[int | None] = mapped_column(ForeignKey("block_templates.id"))
    # Deleting the recurring task or event removes its binding from the template.
    task_template_id: Mapped[int | None] = mapped_column(
        ForeignKey("task_templates.id", ondelete="CASCADE")
    )
    event_id: Mapped[int | None] = mapped_column(ForeignKey("events.id", ondelete="CASCADE"))
    slot_label: Mapped[str | None] = mapped_column(Text)
    duration_preset_id: Mapped[int | None] = mapped_column(
        ForeignKey("duration_presets.id", ondelete="SET NULL")
    )
    duration_minutes: Mapped[int | None]
    sort_order: Mapped[int] = mapped_column(default=0, server_default="0")

    block_template: Mapped[BlockTemplate] = relationship(
        back_populates="items", foreign_keys=[block_template_id]
    )
    child_block_template: Mapped[BlockTemplate | None] = relationship(
        foreign_keys=[child_block_template_id]
    )
    block_step: Mapped[BlockStep | None] = relationship()
    duration_preset: Mapped[DurationPreset | None] = relationship()


class BlockSchedule(BaseMixin, Base):
    """Puts a template on days: once on starts_on (no rrule), or by a repeat rule from
    starts_on to ends_on. `start_time` is when the block begins; its end comes from the
    length of its items, never stored."""

    __tablename__ = "block_schedules"
    __table_args__ = (
        CheckConstraint("ends_on IS NULL OR ends_on >= starts_on", name="ends_after_start"),
        CheckConstraint("ends_on IS NULL OR rrule IS NOT NULL", name="ends_on_needs_rrule"),
        CheckConstraint("alarm_enabled = 0 OR start_time IS NOT NULL", name="alarm_needs_time"),
        Index("idx_block_schedules_template", "block_template_id"),
        AUTOINCREMENT,
    )

    block_template_id: Mapped[int] = mapped_column(
        ForeignKey("block_templates.id", ondelete="CASCADE")
    )
    starts_on: Mapped[date] = mapped_column(Date)
    ends_on: Mapped[date | None] = mapped_column(Date)
    rrule: Mapped[str | None] = mapped_column(Text)
    start_time: Mapped[time | None] = mapped_column(Time)
    alarm_enabled: Mapped[bool] = mapped_column(Boolean, default=False, server_default=false())
    archived_at: Mapped[datetime | None] = mapped_column(DateTime)

    block_template: Mapped[BlockTemplate] = relationship(back_populates="schedules")
    pauses: Mapped[list[BlockPause]] = relationship(
        order_by="BlockPause.starts_on", cascade="all, delete-orphan", passive_deletes=True
    )

    def is_paused_on(self, day: date) -> bool:
        return any(pause.covers(day) for pause in self.pauses)


class BlockPause(BaseMixin, Base):
    """A paused stretch of a repeating schedule: starts_on up to, not including, ends_on.

    ends_on NULL means still paused. Paused days have no block.
    """

    __tablename__ = "block_pauses"
    __table_args__ = (
        CheckConstraint("ends_on IS NULL OR ends_on >= starts_on", name="ends_after_start"),
        Index("idx_block_pauses_schedule", "block_schedule_id"),
        # At most one open pause per schedule
        Index(
            "uq_block_pauses_open_schedule",
            "block_schedule_id",
            unique=True,
            sqlite_where=text("ends_on IS NULL"),
        ),
        AUTOINCREMENT,
    )

    block_schedule_id: Mapped[int] = mapped_column(
        ForeignKey("block_schedules.id", ondelete="CASCADE")
    )
    starts_on: Mapped[date] = mapped_column(Date)
    ends_on: Mapped[date | None] = mapped_column(Date)

    def covers(self, day: date) -> bool:
        return self.starts_on <= day and (self.ends_on is None or day < self.ends_on)


class BlockInstance(BaseMixin, Base):
    """One day of a schedule, stored once something about that day changes (a slot is
    filled, the time shifts, a step is checked off, the day is cancelled or a timer runs).
    Days never touched are expanded from the live template instead."""

    __tablename__ = "block_instances"
    __table_args__ = (
        CheckConstraint(_values("status", INSTANCE_STATUSES), name="status_values"),
        CheckConstraint(
            "(status = 'done') = (completed_at IS NOT NULL)", name="completed_at_matches_status"
        ),
        Index(
            "uq_block_instances_schedule_date",
            "block_schedule_id",
            "occurrence_date",
            unique=True,
        ),
        AUTOINCREMENT,
    )

    block_schedule_id: Mapped[int] = mapped_column(
        ForeignKey("block_schedules.id", ondelete="CASCADE")
    )
    occurrence_date: Mapped[date] = mapped_column(Date)
    # Same day only: shifting never changes occurrence_date.
    start_time_override: Mapped[time | None] = mapped_column(Time)
    is_cancelled: Mapped[bool] = mapped_column(Boolean, default=False, server_default=false())
    status: Mapped[str] = mapped_column(Text, default="todo", server_default="todo")
    completed_at: Mapped[datetime | None] = mapped_column(DateTime)

    items: Mapped[list[BlockInstanceItem]] = relationship(
        back_populates="block_instance",
        order_by="(BlockInstanceItem.sort_order, BlockInstanceItem.id)",
        cascade="all, delete-orphan",
        passive_deletes=True,
    )


class BlockInstanceItem(BaseMixin, Base):
    """One concrete entry of an instance, copied from the template when the day was stored.

    A task or an (event, occurrence date) belongs to at most one block. When rollover moves
    an unfinished task off a past block, task_id is cleared and rolled_out is set, leaving a
    dimmed ghost on that day.
    """

    __tablename__ = "block_instance_items"
    __table_args__ = (
        CheckConstraint(_values("kind", INSTANCE_ITEM_KINDS), name="kind_values"),
        CheckConstraint(_values("status", ITEM_STATUSES), name="status_values"),
        CheckConstraint(
            "(status = 'done') = (completed_at IS NOT NULL)", name="completed_at_matches_status"
        ),
        CheckConstraint("length(title) BETWEEN 1 AND 200", name="title_length"),
        CheckConstraint(
            f"duration_minutes IS NULL OR duration_minutes {MINUTES_RANGE}",
            name="duration_minutes_range",
        ),
        CheckConstraint("actual_seconds_spent >= 0", name="actual_seconds_not_negative"),
        CheckConstraint(
            "event_id IS NULL OR event_occurrence_date IS NOT NULL",
            name="event_needs_occurrence_date",
        ),
        Index("idx_block_instance_items_instance", "block_instance_id"),
        Index("idx_block_instance_items_template_item", "template_item_id"),
        # Single membership: a task, or one occurrence of an event, is in at most one block.
        Index(
            "uq_block_instance_items_task",
            "task_id",
            unique=True,
            sqlite_where=text("task_id IS NOT NULL"),
        ),
        Index(
            "uq_block_instance_items_event_occurrence",
            "event_id",
            "event_occurrence_date",
            unique=True,
            sqlite_where=text("event_id IS NOT NULL"),
        ),
        AUTOINCREMENT,
    )

    block_instance_id: Mapped[int] = mapped_column(
        ForeignKey("block_instances.id", ondelete="CASCADE")
    )
    template_item_id: Mapped[int | None] = mapped_column(
        ForeignKey("block_template_items.id", ondelete="SET NULL")
    )
    # The child block's title when the item came from one, for its group header.
    parent_child_title: Mapped[str | None] = mapped_column(Text)
    kind: Mapped[str] = mapped_column(Text)
    title: Mapped[str] = mapped_column(Text)
    duration_minutes: Mapped[int | None]
    duration_label: Mapped[str | None] = mapped_column(Text)
    task_id: Mapped[int | None] = mapped_column(ForeignKey("tasks.id", ondelete="SET NULL"))
    event_id: Mapped[int | None] = mapped_column(ForeignKey("events.id", ondelete="SET NULL"))
    event_occurrence_date: Mapped[date | None] = mapped_column(Date)
    status: Mapped[str] = mapped_column(Text, default="todo", server_default="todo")
    completed_at: Mapped[datetime | None] = mapped_column(DateTime)
    rolled_out: Mapped[bool] = mapped_column(Boolean, default=False, server_default=false())
    actual_seconds_spent: Mapped[int] = mapped_column(default=0, server_default="0")
    sort_order: Mapped[int] = mapped_column(default=0, server_default="0")

    block_instance: Mapped[BlockInstance] = relationship(back_populates="items")
